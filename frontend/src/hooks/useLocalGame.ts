import { useCallback, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import type {
  Color,
  EndReason,
  GameResult,
  GameStatus,
  MoveInput,
  MoveRecord,
  PromotionPiece,
} from '../types';
import {
  DEFAULT_CLOCK_CONFIG,
  useChessClock,
  type ClockSnapshot,
  type LocalClockConfig,
} from './useChessClock';

export interface LegalTargetInfo {
  isCapture: boolean;
}

export interface LastMoveSquares {
  from: string;
  to: string;
}

export interface PendingPromotion {
  from: string;
  to: string;
  color: Color;
}

interface GameSnapshot {
  fen: string;
  pgn: string;
  turn: Color;
  history: MoveRecord[];
  status: GameStatus;
  result: GameResult;
  endReason: EndReason | null;
  isCheck: boolean;
  kingInCheckSquare: string | null;
  lastMove: LastMoveSquares | null;
}

export interface LocalClockView {
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
  running: boolean;
  flaggedColor: Color | null;
  activeClockConfig: LocalClockConfig;
  selectedClockConfig: LocalClockConfig;
}

export interface CommittedMoveInfo {
  move: MoveRecord;
  flags: string;
  isCheck: boolean;
  isCheckmate: boolean;
  status: GameStatus;
  result: GameResult;
  endReason: EndReason | null;
}

export interface GameTimeoutInfo {
  flaggedColor: Color;
  result: GameResult;
  endReason: EndReason;
}

export interface UseLocalGameOptions {
  /** Locks human board interaction (e.g. during bot's turn). */
  boardLocked?: boolean;
  /** Restricts board interaction to a single color (e.g. human side in Bot mode). */
  allowedColor?: Color | null;
  /** Number of plies popped per undo (1 in local hotseat, 2 in bot mode). */
  undoPlies?: number;
  /** Optional override for whether Undo is currently enabled. */
  canUndoOverride?: boolean;
  /** Initial board orientation. */
  initialOrientation?: 'white' | 'black';
  /** Invoked before undo executes (e.g. to stop an active bot search). */
  onBeforeUndo?: () => void;
  /** Invoked after undo completes with restored clock balances. */
  onAfterUndo?: (restoredClock: { whiteMs: number; blackMs: number }) => void;
  /** Invoked before reset executes (e.g. to stop an active bot search). */
  onBeforeReset?: () => void;
  /** Invoked immediately after a legal move is committed. */
  onMoveCommitted?: (info: CommittedMoveInfo) => void;
  /** Invoked when a game ends by timeout. */
  onGameTimeout?: (info: GameTimeoutInfo) => void;
  /** Invoked immediately when a game transitions to finished (including timeout). */
  onGameFinished?: () => void;
}

export interface UseLocalGameResult extends GameSnapshot {
  orientation: 'white' | 'black';
  selectedSquare: string | null;
  legalTargetSquares: Record<string, LegalTargetInfo>;
  pendingPromotion: PendingPromotion | null;
  errorMessage: string | null;
  clock: LocalClockView;
  canUndo: boolean;
  canChangeTimeControlNow: boolean;
  handleSquareClick: (square: string) => void;
  handlePieceDrag: (square: string | null) => void;
  handlePieceDrop: (sourceSquare: string, targetSquare: string | null) => boolean;
  applyExternalMove: (move: MoveInput) => boolean;
  confirmPromotion: (piece: PromotionPiece) => void;
  cancelPromotion: () => void;
  selectClockConfig: (config: LocalClockConfig) => void;
  undoMove: () => void;
  flipBoard: () => void;
  setBoardOrientation: (orientation: 'white' | 'black') => void;
  resetGame: () => void;
  clearError: () => void;
}

/**
 * Checks whether a single side has insufficient mating material on timeout.
 * Only King alone, King + single Bishop, or King + single Knight are insufficient.
 */
export function hasInsufficientMatingMaterial(game: Chess, color: Color): boolean {
  const nonKingPieces = game
    .board()
    .flat()
    .filter(
      (piece): piece is NonNullable<typeof piece> =>
        piece !== null && piece.color === color && piece.type !== 'k',
    );

  if (nonKingPieces.length === 0) {
    return true;
  }

  if (nonKingPieces.length === 1) {
    const onlyType = nonKingPieces[0].type;
    return onlyType === 'b' || onlyType === 'n';
  }

  return false;
}

function evaluateOutcome(game: Chess): {
  status: GameStatus;
  result: GameResult;
  endReason: EndReason | null;
} {
  if (game.isCheckmate()) {
    return {
      status: 'finished',
      result: game.turn() === 'w' ? '0-1' : '1-0',
      endReason: 'checkmate',
    };
  }
  if (game.isStalemate()) {
    return { status: 'finished', result: '1/2-1/2', endReason: 'stalemate' };
  }
  if (game.isThreefoldRepetition()) {
    return {
      status: 'finished',
      result: '1/2-1/2',
      endReason: 'threefold_repetition',
    };
  }
  if (game.isInsufficientMaterial()) {
    return {
      status: 'finished',
      result: '1/2-1/2',
      endReason: 'insufficient_material',
    };
  }
  if (game.isDrawByFiftyMoves() || game.isDraw()) {
    return { status: 'finished', result: '1/2-1/2', endReason: 'fifty_move_rule' };
  }

  return { status: 'active', result: '*', endReason: null };
}

function buildSnapshot(
  game: Chess,
  history: MoveRecord[],
  lastMove: LastMoveSquares | null,
): GameSnapshot {
  const turn = game.turn();
  const isCheck = game.isCheck();
  const kingInCheckSquare = isCheck
    ? (game.findPiece({ type: 'k', color: turn })[0] ?? null)
    : null;
  const outcome = evaluateOutcome(game);

  return {
    fen: game.fen(),
    pgn: game.pgn(),
    turn,
    history,
    status: outcome.status,
    result: outcome.result,
    endReason: outcome.endReason,
    isCheck,
    kingInCheckSquare,
    lastMove,
  };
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

/**
 * Manages a local chess game backed by chess.js and a local clock.
 * Supports both 2-player hotseat and external-opponent (Bot) modes via options.
 */
export function useLocalGame(options: UseLocalGameOptions = {}): UseLocalGameResult {
  const {
    boardLocked = false,
    allowedColor = null,
    undoPlies = 1,
    canUndoOverride,
    initialOrientation = 'white',
    onBeforeUndo,
    onAfterUndo,
    onBeforeReset,
    onMoveCommitted,
    onGameTimeout,
    onGameFinished,
  } = options;

  const onAfterUndoRef = useRef(onAfterUndo);
  onAfterUndoRef.current = onAfterUndo;
  const onMoveCommittedRef = useRef(onMoveCommitted);
  onMoveCommittedRef.current = onMoveCommitted;
  const onGameTimeoutRef = useRef(onGameTimeout);
  onGameTimeoutRef.current = onGameTimeout;
  const onGameFinishedRef = useRef(onGameFinished);
  onGameFinishedRef.current = onGameFinished;

  const gameRef = useRef<Chess>(new Chess());
  const historyRef = useRef<MoveRecord[]>([]);
  const clockSnapshotsRef = useRef<ClockSnapshot[]>([]);

  const [snapshot, setSnapshot] = useState<GameSnapshot>(() =>
    buildSnapshot(gameRef.current, [], null),
  );
  const statusRef = useRef<GameStatus>(snapshot.status);

  const [selectedClockConfig, setSelectedClockConfig] =
    useState<LocalClockConfig>(DEFAULT_CLOCK_CONFIG);
  const [activeClockConfig, setActiveClockConfig] =
    useState<LocalClockConfig>(DEFAULT_CLOCK_CONFIG);

  const [orientation, setOrientation] = useState<'white' | 'black'>(initialOrientation);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [legalTargetSquares, setLegalTargetSquares] = useState<
    Record<string, LegalTargetInfo>
  >({});
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleTimeout = useCallback((flaggedColor: Color) => {
    if (statusRef.current === 'finished') {
      return;
    }

    statusRef.current = 'finished';
    const game = gameRef.current;
    const opponentColor: Color = flaggedColor === 'w' ? 'b' : 'w';
    const opponentInsufficient = hasInsufficientMatingMaterial(game, opponentColor);
    const result: GameResult = opponentInsufficient
      ? '1/2-1/2'
      : flaggedColor === 'w'
        ? '0-1'
        : '1-0';

    setSelectedSquare(null);
    setLegalTargetSquares({});
    setPendingPromotion(null);
    setErrorMessage(null);
    setSnapshot((prev) => ({
      ...prev,
      status: 'finished',
      result,
      endReason: 'timeout',
    }));
    onGameTimeoutRef.current?.({
      flaggedColor,
      result,
      endReason: 'timeout',
    });
    onGameFinishedRef.current?.();
  }, []);

  const clock = useChessClock({
    initialConfig: DEFAULT_CLOCK_CONFIG,
    onTimeout: handleTimeout,
  });

  const selectPieceSquare = useCallback((square: string) => {
    const game = gameRef.current;
    const moves = getLegalMovesFromSquare(game, square);
    setSelectedSquare(square);
    setLegalTargetSquares(toLegalTargetMap(moves));
    setErrorMessage(null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedSquare(null);
    setLegalTargetSquares({});
  }, []);

  const executeMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): boolean => {
      if (statusRef.current === 'finished') {
        return false;
      }

      const game = gameRef.current;
      const turnBeforeMove = game.turn();
      const prepared = clock.prepareMove(turnBeforeMove);
      if (!prepared.ok) {
        handleTimeout(prepared.flaggedColor);
        return false;
      }

      const moveNumber = game.moveNumber();

      try {
        const moveResult = game.move(
          promotion ? { from, to, promotion } : { from, to },
        );
        const record: MoveRecord = {
          moveNumber,
          color: moveResult.color,
          san: moveResult.san,
          uci: `${moveResult.from}${moveResult.to}${moveResult.promotion ?? ''}`,
          fenAfter: moveResult.after,
          timestampMs: Date.now(),
        };

        const nextHistory = [...historyRef.current, record];
        historyRef.current = nextHistory;
        clockSnapshotsRef.current.push(prepared.snapshot);

        const nextSnapshot = buildSnapshot(game, nextHistory, {
          from: moveResult.from,
          to: moveResult.to,
        });
        statusRef.current = nextSnapshot.status;

        clock.commitMove(
          moveResult.color,
          prepared.snapshot,
          prepared.now,
          nextSnapshot.status === 'finished',
        );

        setSnapshot(nextSnapshot);
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setPendingPromotion(null);
        setErrorMessage(null);
        onMoveCommittedRef.current?.({
          move: record,
          flags: moveResult.flags,
          isCheck: nextSnapshot.isCheck,
          isCheckmate: nextSnapshot.endReason === 'checkmate',
          status: nextSnapshot.status,
          result: nextSnapshot.result,
          endReason: nextSnapshot.endReason,
        });
        if (nextSnapshot.status === 'finished') {
          onGameFinishedRef.current?.();
        }
        return true;
      } catch {
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setPendingPromotion(null);
        return false;
      }
    },
    [clock, handleTimeout],
  );

  const attemptMove = useCallback(
    (from: string, to: string): boolean => {
      if (statusRef.current === 'finished') {
        return false;
      }

      const game = gameRef.current;
      const prepared = clock.prepareMove(game.turn());
      if (!prepared.ok) {
        handleTimeout(prepared.flaggedColor);
        return false;
      }

      const verboseMoves = getLegalMovesFromSquare(game, from);
      const matchingMoves = verboseMoves.filter((move) => move.to === to);

      if (matchingMoves.length === 0) {
        setSelectedSquare(null);
        setLegalTargetSquares({});
        return false;
      }

      const requiresPromotion = matchingMoves.some(
        (move) => move.isPromotion() || move.flags.includes('p') || Boolean(move.promotion),
      );

      if (requiresPromotion) {
        setPendingPromotion({ from, to, color: game.turn() });
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setErrorMessage(null);
        // Return false for drag-and-drop so the pawn awaits modal selection before snapping.
        return false;
      }

      return executeMove(from, to);
    },
    [clock, executeMove, handleTimeout],
  );

  const handleSquareClick = useCallback(
    (square: string) => {
      if (
        boardLocked ||
        snapshot.status === 'finished' ||
        pendingPromotion !== null ||
        (allowedColor !== null && gameRef.current.turn() !== allowedColor)
      ) {
        return;
      }

      const game = gameRef.current;
      let clickedPiece: ReturnType<Chess['get']>;
      try {
        clickedPiece = game.get(square as Square);
      } catch {
        return;
      }

      if (selectedSquare === null) {
        if (clickedPiece && clickedPiece.color === game.turn()) {
          selectPieceSquare(square);
        } else {
          setErrorMessage(null);
        }
        return;
      }

      if (square === selectedSquare) {
        clearSelection();
        setErrorMessage(null);
        return;
      }

      if (legalTargetSquares[square]) {
        attemptMove(selectedSquare, square);
        return;
      }

      if (clickedPiece && clickedPiece.color === game.turn()) {
        selectPieceSquare(square);
        return;
      }

      setSelectedSquare(null);
      setLegalTargetSquares({});
    },
    [
      allowedColor,
      attemptMove,
      boardLocked,
      clearSelection,
      legalTargetSquares,
      pendingPromotion,
      selectPieceSquare,
      selectedSquare,
      snapshot.status,
    ],
  );

  const handlePieceDrag = useCallback(
    (square: string | null) => {
      if (
        !square ||
        boardLocked ||
        snapshot.status === 'finished' ||
        pendingPromotion !== null ||
        (allowedColor !== null && gameRef.current.turn() !== allowedColor)
      ) {
        return;
      }

      const game = gameRef.current;
      try {
        const piece = game.get(square as Square);
        if (piece && piece.color === game.turn()) {
          selectPieceSquare(square);
        }
      } catch {
        // Ignore invalid square identifier.
      }
    },
    [allowedColor, boardLocked, pendingPromotion, selectPieceSquare, snapshot.status],
  );

  const handlePieceDrop = useCallback(
    (sourceSquare: string, targetSquare: string | null): boolean => {
      if (
        boardLocked ||
        snapshot.status === 'finished' ||
        pendingPromotion !== null ||
        (allowedColor !== null && gameRef.current.turn() !== allowedColor)
      ) {
        return false;
      }

      if (!targetSquare || targetSquare === sourceSquare) {
        clearSelection();
        return false;
      }

      return attemptMove(sourceSquare, targetSquare);
    },
    [
      allowedColor,
      attemptMove,
      boardLocked,
      clearSelection,
      pendingPromotion,
      snapshot.status,
    ],
  );

  const applyExternalMove = useCallback(
    (move: MoveInput): boolean => {
      return executeMove(move.from, move.to, move.promotion);
    },
    [executeMove],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (boardLocked || !pendingPromotion) {
        return;
      }
      executeMove(pendingPromotion.from, pendingPromotion.to, piece);
    },
    [boardLocked, executeMove, pendingPromotion],
  );

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    clearSelection();
  }, [clearSelection]);

  const selectClockConfig = useCallback(
    (nextConfig: LocalClockConfig) => {
      const isInProgress =
        historyRef.current.length > 0 && statusRef.current !== 'finished';
      if (isInProgress) {
        return;
      }

      setSelectedClockConfig(nextConfig);
      if (historyRef.current.length === 0 && statusRef.current !== 'finished') {
        setActiveClockConfig(nextConfig);
        clock.resetClock(nextConfig);
      }
    },
    [clock],
  );

  const undoMove = useCallback(() => {
    const plies = Math.max(1, undoPlies);
    if (
      historyRef.current.length < plies ||
      statusRef.current === 'finished' ||
      pendingPromotion !== null
    ) {
      return;
    }

    onBeforeUndo?.();

    const game = gameRef.current;
    try {
      for (let i = 0; i < plies; i += 1) {
        const undone = game.undo();
        if (!undone) {
          return;
        }
      }
    } catch {
      return;
    }

    const nextHistory = historyRef.current.slice(0, -plies);
    historyRef.current = nextHistory;

    const prevRecord = nextHistory[nextHistory.length - 1];
    const nextLastMove: LastMoveSquares | null = prevRecord
      ? {
          from: prevRecord.uci.slice(0, 2),
          to: prevRecord.uci.slice(2, 4),
        }
      : null;

    const nextSnapshot = buildSnapshot(game, nextHistory, nextLastMove);
    statusRef.current = nextSnapshot.status;
    setSnapshot(nextSnapshot);
    setSelectedSquare(null);
    setLegalTargetSquares({});
    setPendingPromotion(null);
    setErrorMessage(null);

    let restoredClock: ClockSnapshot | undefined;
    for (let i = 0; i < plies; i += 1) {
      restoredClock = clockSnapshotsRef.current.pop();
    }
    if (restoredClock) {
      clock.restoreSnapshot(restoredClock);
    } else {
      clock.resetClock(activeClockConfig);
    }
    onAfterUndoRef.current?.({
      whiteMs: restoredClock ? restoredClock.whiteMs : activeClockConfig.white.initialMs,
      blackMs: restoredClock ? restoredClock.blackMs : activeClockConfig.black.initialMs,
    });
  }, [activeClockConfig, clock, onBeforeUndo, pendingPromotion, undoPlies]);

  const flipBoard = useCallback(() => {
    setOrientation((prev) => (prev === 'white' ? 'black' : 'white'));
  }, []);

  const setBoardOrientation = useCallback((nextOrientation: 'white' | 'black') => {
    setOrientation(nextOrientation);
  }, []);

  const resetGame = useCallback(() => {
    onBeforeReset?.();

    const freshGame = new Chess();
    gameRef.current = freshGame;
    historyRef.current = [];
    clockSnapshotsRef.current = [];

    const nextSnapshot = buildSnapshot(freshGame, [], null);
    statusRef.current = nextSnapshot.status;
    setSnapshot(nextSnapshot);
    setActiveClockConfig(selectedClockConfig);
    clock.resetClock(selectedClockConfig);
    setSelectedSquare(null);
    setLegalTargetSquares({});
    setPendingPromotion(null);
    setErrorMessage(null);
  }, [clock, onBeforeReset, selectedClockConfig]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const canUndo =
    canUndoOverride !== undefined
      ? canUndoOverride && pendingPromotion === null
      : snapshot.history.length >= Math.max(1, undoPlies) &&
        snapshot.status !== 'finished' &&
        pendingPromotion === null;

  const canChangeTimeControlNow =
    snapshot.history.length === 0 || snapshot.status === 'finished';

  return {
    ...snapshot,
    orientation,
    selectedSquare,
    legalTargetSquares,
    pendingPromotion,
    errorMessage,
    clock: {
      whiteMs: clock.whiteMs,
      blackMs: clock.blackMs,
      activeColor: clock.activeColor,
      running: clock.running,
      flaggedColor: clock.flaggedColor,
      activeClockConfig,
      selectedClockConfig,
    },
    canUndo,
    canChangeTimeControlNow,
    handleSquareClick,
    handlePieceDrag,
    handlePieceDrop,
    applyExternalMove,
    confirmPromotion,
    cancelPromotion,
    selectClockConfig,
    undoMove,
    flipBoard,
    setBoardOrientation,
    resetGame,
    clearError,
  };
}
