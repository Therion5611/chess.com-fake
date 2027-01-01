import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { emitWithAck, getSocket } from '../services/socketClient';
import {
  cancelPendingGameEndSound,
  playGameEndSound,
  playMoveSound,
  playSound,
} from '../services/soundService';
import {
  fromContractTimeControl,
  isUnlimitedClockConfig,
} from './useChessClock';
import type {
  ApiError,
  ClockState,
  Color,
  GameDrawDeclinedEvent,
  GameDrawOfferedEvent,
  GameMoveAck,
  GameMovedEvent,
  GameOverEvent,
  MoveInput,
  MoveRecord,
  PlayerConnectionEvent,
  PromotionPiece,
  GameRematchRequestAck,
  RoomCreateAck,
  RoomJoinAck,
  RoomSnapshot,
  TimeControl,
} from '../types';
import type {
  LastMoveSquares,
  LegalTargetInfo,
  PendingPromotion,
} from './useLocalGame';

export const ONLINE_SESSION_STORAGE_KEY = 'chess-clone:online:session';

export interface OnlineSessionData {
  roomCode: string | null;
  playerId: string;
  name: string;
}

export type OnlineConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';

interface ClockAnchor extends ClockState {
  clockOffsetMs: number;
  receivedAtPerfMs: number;
}

function generatePlayerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `p-${timePart}-${randomPart}`;
}

function loadOnlineSession(): OnlineSessionData {
  const fallback: OnlineSessionData = {
    roomCode: null,
    playerId: generatePlayerId(),
    name: '',
  };

  if (typeof window === 'undefined' || !window.sessionStorage) {
    return fallback;
  }

  try {
    const raw = window.sessionStorage.getItem(ONLINE_SESSION_STORAGE_KEY);
    if (!raw) {
      window.sessionStorage.setItem(ONLINE_SESSION_STORAGE_KEY, JSON.stringify(fallback));
      return fallback;
    }

    const parsed = JSON.parse(raw) as Partial<OnlineSessionData>;
    const normalized: OnlineSessionData = {
      roomCode:
        typeof parsed.roomCode === 'string' && parsed.roomCode.trim().length === 6
          ? parsed.roomCode.trim().toUpperCase()
          : null,
      playerId:
        typeof parsed.playerId === 'string' && parsed.playerId.trim().length > 0
          ? parsed.playerId
          : generatePlayerId(),
      name: typeof parsed.name === 'string' ? parsed.name : '',
    };

    window.sessionStorage.setItem(ONLINE_SESSION_STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  } catch {
    return fallback;
  }
}

function saveOnlineSession(session: OnlineSessionData): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    window.sessionStorage.setItem(ONLINE_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota / security errors.
  }
}

function getLegalMovesFromSquare(game: Chess, square: string): Move[] {
  try {
    return game.moves({ square: square as Square, verbose: true });
  } catch {
    return [];
  }
}

function toLegalTargetMap(moves: Move[]): Record<string, LegalTargetInfo> {
  const targets: Record<string, LegalTargetInfo> = {};
  for (const move of moves) {
    const existing = targets[move.to];
    const isCapture = move.isCapture() || move.isEnPassant();
    targets[move.to] = {
      isCapture: Boolean(existing?.isCapture || isCapture),
    };
  }
  return targets;
}

function extractLastMove(history: MoveRecord[]): LastMoveSquares | null {
  const last = history[history.length - 1];
  if (!last || last.uci.length < 4) {
    return null;
  }
  return {
    from: last.uci.slice(0, 2),
    to: last.uci.slice(2, 4),
  };
}

function deriveCheckInfo(game: Chess): {
  isCheck: boolean;
  kingInCheckSquare: string | null;
} {
  const isCheck = game.isCheck();
  const kingInCheckSquare = isCheck
    ? (game.findPiece({ type: 'k', color: game.turn() })[0] ?? null)
    : null;
  return { isCheck, kingInCheckSquare };
}

function resolveAssignedColor(room: RoomSnapshot, playerId: string): Color | null {
  if (room.players.w?.playerId === playerId) {
    return 'w';
  }
  if (room.players.b?.playerId === playerId) {
    return 'b';
  }
  return null;
}

export interface CreateRoomParams {
  name: string;
  preferredColor: Color | 'random';
  timeControl: TimeControl;
}

export interface JoinRoomParams {
  roomCode: string;
  name: string;
}

export interface UseOnlineGameResult {
  room: RoomSnapshot | null;
  myColor: Color | null;
  playerId: string;
  playerName: string;
  orientation: 'white' | 'black';
  boardFen: string;
  lastMove: LastMoveSquares | null;
  selectedSquare: string | null;
  legalTargetSquares: Record<string, LegalTargetInfo>;
  kingInCheckSquare: string | null;
  isCheck: boolean;
  pendingPromotion: PendingPromotion | null;
  displayClock: { whiteMs: number; blackMs: number };
  connectionStatus: OnlineConnectionStatus;
  isBusy: boolean;
  rematchRequested: boolean;
  errorMessage: string | null;
  setPlayerName: (name: string) => void;
  clearError: () => void;
  createRoom: (params: CreateRoomParams) => Promise<boolean>;
  joinRoom: (params: JoinRoomParams) => Promise<boolean>;
  leaveRoom: () => Promise<void>;
  resign: () => Promise<void>;
  offerDraw: () => Promise<void>;
  respondDraw: (accept: boolean) => Promise<void>;
  requestRematch: () => Promise<void>;
  flipBoard: () => void;
  handleSquareClick: (square: string) => void;
  handlePieceDrag: (square: string | null) => void;
  handlePieceDrop: (sourceSquare: string, targetSquare: string | null) => boolean;
  confirmPromotion: (piece: PromotionPiece) => void;
  cancelPromotion: () => void;
}

/**
 * Manages Socket.IO multiplayer rooms, per-tab sessionStorage persistence,
 * drift-compensated 100ms clocks, and server-authoritative move sync.
 */
export function useOnlineGame(): UseOnlineGameResult {
  const initialSessionRef = useRef<OnlineSessionData | null>(null);
  if (initialSessionRef.current === null) {
    initialSessionRef.current = loadOnlineSession();
  }
  const initialSession = initialSessionRef.current;

  const [playerId] = useState<string>(initialSession.playerId);
  const [playerName, setPlayerNameState] = useState<string>(initialSession.name);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [myColor, setMyColor] = useState<Color | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  const chessRef = useRef<Chess>(new Chess());
  const [boardFen, setBoardFen] = useState<string>(() => chessRef.current.fen());
  const [lastMove, setLastMove] = useState<LastMoveSquares | null>(null);
  const [checkInfo, setCheckInfo] = useState<{
    isCheck: boolean;
    kingInCheckSquare: string | null;
  }>({ isCheck: false, kingInCheckSquare: null });

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [legalTargetSquares, setLegalTargetSquares] = useState<
    Record<string, LegalTargetInfo>
  >({});
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);

  const [displayClock, setDisplayClock] = useState<{ whiteMs: number; blackMs: number }>({
    whiteMs: 0,
    blackMs: 0,
  });
  const clockAnchorRef = useRef<ClockAnchor | null>(null);

  const [connectionStatus, setConnectionStatus] =
    useState<OnlineConnectionStatus>('connected');
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [rematchRequested, setRematchRequested] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const roomRef = useRef<RoomSnapshot | null>(null);
  roomRef.current = room;

  const myColorRef = useRef<Color | null>(null);
  myColorRef.current = myColor;

  const playerNameRef = useRef<string>(playerName);
  playerNameRef.current = playerName;

  const pendingMoveRef = useRef<boolean>(false);
  const activeSessionRoomRef = useRef<string | null>(initialSession.roomCode);
  const activeJoinInProgressRef = useRef<boolean>(false);
  const gameStartSoundPlayedRef = useRef<boolean>(false);
  const gameEndSoundPlayedRef = useRef<boolean>(false);
  const tenSecondsPlayedRef = useRef<boolean>(false);
  const lastSoundedMoveKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      cancelPendingGameEndSound();
    };
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedSquare(null);
    setLegalTargetSquares({});
  }, []);

  const syncChessFromFen = useCallback(
    (
      fen: string,
      history: MoveRecord[],
    ): { isCheck: boolean; isCheckmate: boolean } => {
      const nextGame = new Chess();
      try {
        nextGame.load(fen);
      } catch {
        // Retain default starting position if FEN is malformed.
      }
      chessRef.current = nextGame;
      setBoardFen(nextGame.fen());
      setLastMove(extractLastMove(history));
      const nextCheckInfo = deriveCheckInfo(nextGame);
      setCheckInfo(nextCheckInfo);
      return {
        isCheck: nextCheckInfo.isCheck,
        isCheckmate: nextGame.isCheckmate(),
      };
    },
    [],
  );

  const syncClockAnchor = useCallback((nextClock: ClockState, force = false) => {
    const prev = clockAnchorRef.current;
    if (!force && prev && nextClock.serverNowMs < prev.serverNowMs) {
      return;
    }

    clockAnchorRef.current = {
      ...nextClock,
      clockOffsetMs: nextClock.serverNowMs - Date.now(),
      receivedAtPerfMs: performance.now(),
    };

    setDisplayClock({
      whiteMs: Math.max(0, nextClock.whiteMs),
      blackMs: Math.max(0, nextClock.blackMs),
    });
  }, []);

  const applyRoomSnapshot = useCallback(
    (
      snapshot: RoomSnapshot,
      explicitColor?: Color,
      options?: { isReclaim?: boolean; isFreshJoin?: boolean },
    ) => {
      const prevRoom = roomRef.current;
      const prevColor = myColorRef.current;
      const resolvedColor =
        explicitColor ?? resolveAssignedColor(snapshot, playerId) ?? prevColor;

      const isDifferentRoom = !prevRoom || prevRoom.roomCode !== snapshot.roomCode;
      const isWaitingToActive =
        !isDifferentRoom &&
        prevRoom.status === 'waiting' &&
        snapshot.status === 'active';
      const isRematchToActive =
        !isDifferentRoom &&
        prevRoom.status === 'finished' &&
        snapshot.status === 'active';

      if (isDifferentRoom) {
        cancelPendingGameEndSound();
        gameStartSoundPlayedRef.current = false;
        gameEndSoundPlayedRef.current = snapshot.status === 'finished';
        tenSecondsPlayedRef.current = false;
        lastSoundedMoveKeyRef.current = null;
      }

      if (isRematchToActive) {
        cancelPendingGameEndSound();
        gameStartSoundPlayedRef.current = false;
        gameEndSoundPlayedRef.current = false;
        tenSecondsPlayedRef.current = false;
        lastSoundedMoveKeyRef.current = null;
      }

      if (isWaitingToActive || isRematchToActive) {
        if (!gameStartSoundPlayedRef.current) {
          gameStartSoundPlayedRef.current = true;
          playSound('game-start');
        }
      } else if (
        isDifferentRoom &&
        !options?.isReclaim &&
        (options?.isFreshJoin || activeJoinInProgressRef.current) &&
        snapshot.status === 'active' &&
        snapshot.history.length === 0
      ) {
        if (!gameStartSoundPlayedRef.current) {
          gameStartSoundPlayedRef.current = true;
          playSound('game-start');
        }
      } else if (options?.isReclaim && snapshot.status === 'active') {
        gameStartSoundPlayedRef.current = true;
      }

      roomRef.current = snapshot;
      setRoom(snapshot);

      if (resolvedColor) {
        myColorRef.current = resolvedColor;
        setMyColor(resolvedColor);
        if (!prevRoom || prevRoom.roomCode !== snapshot.roomCode || prevColor !== resolvedColor) {
          setOrientation(resolvedColor === 'w' ? 'white' : 'black');
        }
      }

      activeSessionRoomRef.current = snapshot.roomCode;
      saveOnlineSession({
        roomCode: snapshot.roomCode,
        playerId,
        name: playerNameRef.current,
      });

      syncChessFromFen(snapshot.fen, snapshot.history);
      syncClockAnchor(snapshot.clock, true);
      clearSelection();
      setPendingPromotion(null);

      if (snapshot.status !== 'finished') {
        setRematchRequested(false);
      }
    },
    [clearSelection, playerId, syncChessFromFen, syncClockAnchor],
  );

  const setPlayerName = useCallback(
    (nextName: string) => {
      setPlayerNameState(nextName);
      playerNameRef.current = nextName;
      saveOnlineSession({
        roomCode: activeSessionRoomRef.current,
        playerId,
        name: nextName,
      });
    },
    [playerId],
  );

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  // Drift-compensated 100ms clock display ticker (read-only over latest server anchor).
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const anchor = clockAnchorRef.current;
      const currentRoom = roomRef.current;
      if (
        !anchor ||
        !currentRoom ||
        isUnlimitedClockConfig(fromContractTimeControl(currentRoom.timeControl)) ||
        currentRoom.status !== 'active' ||
        !anchor.running ||
        anchor.activeColor === null
      ) {
        return;
      }

      const elapsed = Math.max(0, performance.now() - anchor.receivedAtPerfMs);
      const nextWhiteMs =
        anchor.activeColor === 'w'
          ? Math.max(0, anchor.whiteMs - elapsed)
          : Math.max(0, anchor.whiteMs);
      const nextBlackMs =
        anchor.activeColor === 'b'
          ? Math.max(0, anchor.blackMs - elapsed)
          : Math.max(0, anchor.blackMs);

      setDisplayClock({
        whiteMs: nextWhiteMs,
        blackMs: nextBlackMs,
      });

      const activeMyColor = myColorRef.current;
      if (activeMyColor !== null && anchor.activeColor === activeMyColor) {
        const myRemainingMs =
          activeMyColor === 'w' ? nextWhiteMs : nextBlackMs;
        if (
          !tenSecondsPlayedRef.current &&
          myRemainingMs > 0 &&
          myRemainingMs < 10_000
        ) {
          tenSecondsPlayedRef.current = true;
          playSound('tenseconds');
        }
      }
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  const attemptReclaimRoom = useCallback(
    async (roomCode: string) => {
      const cleanName = playerNameRef.current.trim() || 'Player';
      const res = await emitWithAck<'room:join', RoomJoinAck>('room:join', {
        roomCode,
        playerId,
        name: cleanName,
      });

      if (res.ok) {
        applyRoomSnapshot(res.data.room, res.data.assignedColor, {
          isReclaim: true,
        });
        setErrorMessage(null);
        return;
      }

      if (
        res.error.code === 'ROOM_NOT_FOUND' ||
        res.error.code === 'ROOM_FULL' ||
        res.error.code === 'VALIDATION_ERROR'
      ) {
        activeSessionRoomRef.current = null;
        roomRef.current = null;
        setRoom(null);
        setMyColor(null);
        saveOnlineSession({
          roomCode: null,
          playerId,
          name: playerNameRef.current,
        });
        setErrorMessage(res.error.message);
      }
    },
    [applyRoomSnapshot, playerId],
  );

  // Socket.IO connection & server-authoritative event subscriptions.
  useEffect(() => {
    const socket = getSocket();
    setConnectionStatus(socket.connected ? 'connected' : 'reconnecting');

    const handleConnect = () => {
      setConnectionStatus('connected');
      const codeToRejoin = roomRef.current?.roomCode ?? activeSessionRoomRef.current;
      if (codeToRejoin) {
        void attemptReclaimRoom(codeToRejoin);
      }
    };

    const handleDisconnect = () => {
      setConnectionStatus(roomRef.current ? 'reconnecting' : 'disconnected');
    };

    const handleConnectError = () => {
      if (roomRef.current) {
        setConnectionStatus('reconnecting');
      }
    };

    const handleRoomState = (snapshot: RoomSnapshot) => {
      applyRoomSnapshot(snapshot);
    };

    const handleGameMoved = (event: GameMovedEvent) => {
      const currentRoom = roomRef.current;
      if (!currentRoom) {
        return;
      }

      const tail = currentRoom.history[currentRoom.history.length - 1];
      const isDuplicate =
        tail !== undefined &&
        tail.uci === event.move.uci &&
        tail.fenAfter === event.move.fenAfter;
      const nextHistory = isDuplicate
        ? currentRoom.history
        : [...currentRoom.history, event.move];

      const updated: RoomSnapshot = {
        ...currentRoom,
        fen: event.fen,
        pgn: event.pgn,
        turn: event.turn,
        clock: event.clock,
        history: nextHistory,
        drawOfferFrom: null,
      };
      roomRef.current = updated;
      setRoom(updated);

      const positionFlags = syncChessFromFen(event.fen, nextHistory);
      syncClockAnchor(event.clock);
      clearSelection();
      setPendingPromotion(null);

      const moveKey = `${currentRoom.roomCode}:${event.move.moveNumber}:${event.move.color}:${event.move.uci}:${event.fen}`;
      if (!isDuplicate && lastSoundedMoveKeyRef.current !== moveKey) {
        lastSoundedMoveKeyRef.current = moveKey;
        const activeMyColor = myColorRef.current;
        const isOpponentMove =
          activeMyColor !== null && event.move.color !== activeMyColor;
        const playerWon =
          positionFlags.isCheckmate && activeMyColor !== null
            ? event.move.color === activeMyColor
            : undefined;
        const scheduledEnd = playMoveSound({
          san: event.move.san,
          uci: event.move.uci,
          isCheck: positionFlags.isCheck,
          isCheckmate: positionFlags.isCheckmate,
          isOpponentMove,
          playerWon,
        });
        if (scheduledEnd) {
          gameEndSoundPlayedRef.current = true;
        }
      }
    };

    const handleClockSync = (clock: ClockState) => {
      syncClockAnchor(clock);
      setRoom((prev) => {
        if (!prev) {
          return prev;
        }
        const updated = { ...prev, clock };
        roomRef.current = updated;
        return updated;
      });
    };

    const handleDrawOffered = (event: GameDrawOfferedEvent) => {
      if (myColorRef.current !== null && event.from !== myColorRef.current) {
        playSound('draw-offer');
      }
      setRoom((prev) => {
        if (!prev) {
          return prev;
        }
        const updated = { ...prev, drawOfferFrom: event.from };
        roomRef.current = updated;
        return updated;
      });
    };

    const handleDrawDeclined = (event: GameDrawDeclinedEvent) => {
      if (myColorRef.current !== null && event.by !== myColorRef.current) {
        playSound('decline');
      }
      setRoom((prev) => {
        if (!prev) {
          return prev;
        }
        const updated = { ...prev, drawOfferFrom: null };
        roomRef.current = updated;
        return updated;
      });
    };

    const handleGameOver = (event: GameOverEvent) => {
      const currentRoom = roomRef.current;
      if (!currentRoom) {
        return;
      }

      const updated: RoomSnapshot = {
        ...currentRoom,
        status: 'finished',
        result: event.result,
        endReason: event.endReason,
        fen: event.fen,
        pgn: event.pgn,
        clock: event.clock,
        savedGameId: event.savedGameId,
        drawOfferFrom: null,
      };
      roomRef.current = updated;
      setRoom(updated);

      syncChessFromFen(event.fen, currentRoom.history);
      syncClockAnchor(event.clock, true);
      clearSelection();
      setPendingPromotion(null);

      if (!gameEndSoundPlayedRef.current) {
        gameEndSoundPlayedRef.current = true;
        playGameEndSound({
          result: event.result,
          endReason: event.endReason,
          humanColor: myColorRef.current,
        });
      }
    };

    const handlePlayerConnection = (event: PlayerConnectionEvent) => {
      setRoom((prev) => {
        if (!prev) {
          return prev;
        }
        const targetPlayer = prev.players[event.color];
        if (!targetPlayer) {
          return prev;
        }
        const updated: RoomSnapshot = {
          ...prev,
          players: {
            ...prev.players,
            [event.color]: {
              ...targetPlayer,
              connected: event.connected,
            },
          },
        };
        roomRef.current = updated;
        return updated;
      });
    };

    const handleRoomError = (err: ApiError) => {
      if (err.code === 'INVALID_MOVE' || err.code === 'NOT_YOUR_TURN') {
        return;
      }
      setErrorMessage(err.message);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('room:state', handleRoomState);
    socket.on('game:moved', handleGameMoved);
    socket.on('game:clock:sync', handleClockSync);
    socket.on('game:draw:offered', handleDrawOffered);
    socket.on('game:draw:declined', handleDrawDeclined);
    socket.on('game:over', handleGameOver);
    socket.on('player:connection', handlePlayerConnection);
    socket.on('room:error', handleRoomError);

    if (socket.connected && activeSessionRoomRef.current && !roomRef.current) {
      void attemptReclaimRoom(activeSessionRoomRef.current);
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('room:state', handleRoomState);
      socket.off('game:moved', handleGameMoved);
      socket.off('game:clock:sync', handleClockSync);
      socket.off('game:draw:offered', handleDrawOffered);
      socket.off('game:draw:declined', handleDrawDeclined);
      socket.off('game:over', handleGameOver);
      socket.off('player:connection', handlePlayerConnection);
      socket.off('room:error', handleRoomError);
    };
  }, [
    applyRoomSnapshot,
    attemptReclaimRoom,
    clearSelection,
    syncChessFromFen,
    syncClockAnchor,
  ]);

  const createRoom = useCallback(
    async ({ name, preferredColor, timeControl }: CreateRoomParams): Promise<boolean> => {
      const cleanName = name.trim() || 'Player';
      setPlayerName(cleanName);
      setErrorMessage(null);
      setIsBusy(true);

      try {
        const res = await emitWithAck<'room:create', RoomCreateAck>('room:create', {
          playerId,
          name: cleanName,
          preferredColor,
          timeControl,
        });

        if (!res.ok) {
          setErrorMessage(res.error.message);
          return false;
        }

        applyRoomSnapshot(res.data.room, res.data.assignedColor);
        return true;
      } finally {
        setIsBusy(false);
      }
    },
    [applyRoomSnapshot, playerId, setPlayerName],
  );

  const joinRoom = useCallback(
    async ({ roomCode, name }: JoinRoomParams): Promise<boolean> => {
      const normalizedCode = roomCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(normalizedCode)) {
        setErrorMessage('Enter a valid 6-character room code.');
        return false;
      }

      const cleanName = name.trim() || 'Player';
      setPlayerName(cleanName);
      setErrorMessage(null);
      setIsBusy(true);
      activeJoinInProgressRef.current = true;

      try {
        const res = await emitWithAck<'room:join', RoomJoinAck>('room:join', {
          roomCode: normalizedCode,
          playerId,
          name: cleanName,
        });

        if (!res.ok) {
          setErrorMessage(res.error.message);
          return false;
        }

        applyRoomSnapshot(res.data.room, res.data.assignedColor, {
          isFreshJoin: true,
        });
        return true;
      } finally {
        activeJoinInProgressRef.current = false;
        setIsBusy(false);
      }
    },
    [applyRoomSnapshot, playerId, setPlayerName],
  );

  const leaveRoom = useCallback(async () => {
    cancelPendingGameEndSound();
    gameStartSoundPlayedRef.current = false;
    gameEndSoundPlayedRef.current = false;
    tenSecondsPlayedRef.current = false;
    lastSoundedMoveKeyRef.current = null;

    const currentRoom = roomRef.current;
    activeSessionRoomRef.current = null;
    saveOnlineSession({
      roomCode: null,
      playerId,
      name: playerNameRef.current,
    });

    roomRef.current = null;
    myColorRef.current = null;
    clockAnchorRef.current = null;
    setRoom(null);
    setMyColor(null);
    setOrientation('white');
    setRematchRequested(false);
    setPendingPromotion(null);
    clearSelection();
    setErrorMessage(null);
    syncChessFromFen(new Chess().fen(), []);

    if (currentRoom) {
      await emitWithAck('room:leave', {
        roomCode: currentRoom.roomCode,
        playerId,
      });
    }
  }, [clearSelection, playerId, syncChessFromFen]);

  const resign = useCallback(async () => {
    const currentRoom = roomRef.current;
    if (!currentRoom || currentRoom.status !== 'active') {
      return;
    }

    const res = await emitWithAck('game:resign', {
      roomCode: currentRoom.roomCode,
      playerId,
    });

    if (!res.ok) {
      setErrorMessage(res.error.message);
    }
  }, [playerId]);

  const offerDraw = useCallback(async () => {
    const currentRoom = roomRef.current;
    if (!currentRoom || currentRoom.status !== 'active') {
      return;
    }

    const res = await emitWithAck('game:draw:offer', {
      roomCode: currentRoom.roomCode,
      playerId,
    });

    if (!res.ok) {
      setErrorMessage(res.error.message);
    } else if (myColorRef.current) {
      setRoom((prev) => (prev ? { ...prev, drawOfferFrom: myColorRef.current } : prev));
    }
  }, [playerId]);

  const respondDraw = useCallback(
    async (accept: boolean) => {
      const currentRoom = roomRef.current;
      if (!currentRoom || currentRoom.status !== 'active') {
        return;
      }

      const res = await emitWithAck('game:draw:respond', {
        roomCode: currentRoom.roomCode,
        playerId,
        accept,
      });

      if (!res.ok) {
        setErrorMessage(res.error.message);
      } else {
        setRoom((prev) => (prev ? { ...prev, drawOfferFrom: null } : prev));
      }
    },
    [playerId],
  );

  const requestRematch = useCallback(async () => {
    const currentRoom = roomRef.current;
    if (!currentRoom || currentRoom.status !== 'finished' || rematchRequested) {
      return;
    }

    setRematchRequested(true);
    setErrorMessage(null);

    const res = await emitWithAck<'game:rematch:request', GameRematchRequestAck>(
      'game:rematch:request',
      {
        roomCode: currentRoom.roomCode,
        playerId,
      },
    );

    if (!res.ok) {
      setRematchRequested(false);
      setErrorMessage(res.error.message);
      return;
    }

    if (res.data.room) {
      applyRoomSnapshot(res.data.room);
    }
  }, [applyRoomSnapshot, playerId, rematchRequested]);

  const flipBoard = useCallback(() => {
    setOrientation((prev) => (prev === 'white' ? 'black' : 'white'));
  }, []);

  const submitMoveToServer = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): boolean => {
      const currentRoom = roomRef.current;
      const activeColor = myColorRef.current;
      if (
        !currentRoom ||
        currentRoom.status !== 'active' ||
        !activeColor ||
        currentRoom.turn !== activeColor ||
        pendingMoveRef.current
      ) {
        return false;
      }

      // Optimistic pre-check using local chess.js; revert to server FEN if rejected.
      const testGame = new Chess();
      try {
        testGame.load(currentRoom.fen);
        const moveInput: MoveInput = promotion ? { from, to, promotion } : { from, to };
        const result = testGame.move(moveInput);
        chessRef.current = testGame;
        setBoardFen(testGame.fen());
        setLastMove({ from: result.from, to: result.to });
        setCheckInfo(deriveCheckInfo(testGame));
      } catch {
        clearSelection();
        setPendingPromotion(null);
        return false;
      }

      clearSelection();
      setPendingPromotion(null);
      pendingMoveRef.current = true;

      const movePayload: MoveInput = promotion ? { from, to, promotion } : { from, to };
      void emitWithAck<'game:move', GameMoveAck>('game:move', {
        roomCode: currentRoom.roomCode,
        playerId,
        move: movePayload,
      }).then((res) => {
        pendingMoveRef.current = false;
        const latestRoom = roomRef.current;
        if (!latestRoom || latestRoom.roomCode !== currentRoom.roomCode) {
          return;
        }

        if (!res.ok) {
          // Revert cleanly to server-authoritative FEN; never show "Illegal move" alerts.
          syncChessFromFen(latestRoom.fen, latestRoom.history);
          if (res.error.code !== 'INVALID_MOVE' && res.error.code !== 'NOT_YOUR_TURN') {
            setErrorMessage(res.error.message);
          }
          return;
        }

        syncClockAnchor(res.data.clock);
      });

      return true;
    },
    [clearSelection, playerId, syncChessFromFen, syncClockAnchor],
  );

  const attemptLocalMove = useCallback(
    (from: string, to: string): boolean => {
      const currentRoom = roomRef.current;
      const activeColor = myColorRef.current;
      if (
        !currentRoom ||
        currentRoom.status !== 'active' ||
        !activeColor ||
        currentRoom.turn !== activeColor ||
        pendingMoveRef.current
      ) {
        clearSelection();
        return false;
      }

      const game = chessRef.current;
      const verboseMoves = getLegalMovesFromSquare(game, from);
      const matchingMoves = verboseMoves.filter((move) => move.to === to);

      if (matchingMoves.length === 0) {
        clearSelection();
        return false;
      }

      const requiresPromotion = matchingMoves.some(
        (move) => move.isPromotion() || move.flags.includes('p') || Boolean(move.promotion),
      );

      if (requiresPromotion) {
        setPendingPromotion({ from, to, color: activeColor });
        clearSelection();
        return false;
      }

      return submitMoveToServer(from, to);
    },
    [clearSelection, submitMoveToServer],
  );

  const canInteract = useCallback((): boolean => {
    const currentRoom = roomRef.current;
    const activeColor = myColorRef.current;
    return (
      currentRoom !== null &&
      currentRoom.status === 'active' &&
      activeColor !== null &&
      currentRoom.turn === activeColor &&
      pendingPromotion === null &&
      !pendingMoveRef.current
    );
  }, [pendingPromotion]);

  const selectPieceSquare = useCallback((square: string) => {
    const moves = getLegalMovesFromSquare(chessRef.current, square);
    setSelectedSquare(square);
    setLegalTargetSquares(toLegalTargetMap(moves));
  }, []);

  const handleSquareClick = useCallback(
    (square: string) => {
      if (!canInteract()) {
        return;
      }

      const game = chessRef.current;
      let clickedPiece: ReturnType<Chess['get']>;
      try {
        clickedPiece = game.get(square as Square);
      } catch {
        return;
      }

      if (selectedSquare === null) {
        if (clickedPiece && clickedPiece.color === game.turn()) {
          selectPieceSquare(square);
        }
        return;
      }

      if (square === selectedSquare) {
        clearSelection();
        return;
      }

      if (legalTargetSquares[square]) {
        attemptLocalMove(selectedSquare, square);
        return;
      }

      if (clickedPiece && clickedPiece.color === game.turn()) {
        selectPieceSquare(square);
        return;
      }

      clearSelection();
    },
    [
      attemptLocalMove,
      canInteract,
      clearSelection,
      legalTargetSquares,
      selectPieceSquare,
      selectedSquare,
    ],
  );

  const handlePieceDrag = useCallback(
    (square: string | null) => {
      if (!square || !canInteract()) {
        return;
      }

      try {
        const piece = chessRef.current.get(square as Square);
        if (piece && piece.color === chessRef.current.turn()) {
          selectPieceSquare(square);
        }
      } catch {
        // Ignore invalid square identifier.
      }
    },
    [canInteract, selectPieceSquare],
  );

  const handlePieceDrop = useCallback(
    (sourceSquare: string, targetSquare: string | null): boolean => {
      if (!canInteract()) {
        return false;
      }

      if (!targetSquare || targetSquare === sourceSquare) {
        clearSelection();
        return false;
      }

      return attemptLocalMove(sourceSquare, targetSquare);
    },
    [attemptLocalMove, canInteract, clearSelection],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pendingPromotion) {
        return;
      }
      submitMoveToServer(pendingPromotion.from, pendingPromotion.to, piece);
    },
    [pendingPromotion, submitMoveToServer],
  );

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    clearSelection();
  }, [clearSelection]);

  return {
    room,
    myColor,
    playerId,
    playerName,
    orientation,
    boardFen,
    lastMove,
    selectedSquare,
    legalTargetSquares,
    kingInCheckSquare: checkInfo.kingInCheckSquare,
    isCheck: checkInfo.isCheck,
    pendingPromotion,
    displayClock,
    connectionStatus,
    isBusy,
    rematchRequested,
    errorMessage,
    setPlayerName,
    clearError,
    createRoom,
    joinRoom,
    leaveRoom,
    resign,
    offerDraw,
    respondDraw,
    requestRematch,
    flipBoard,
    handleSquareClick,
    handlePieceDrag,
    handlePieceDrop,
    confirmPromotion,
    cancelPromotion,
  };
}
