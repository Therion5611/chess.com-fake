import { GameSession } from '../game/gameSession.js';
import type {
  ApiError,
  ClockState,
  Color,
  GameOverPayload,
  MoveInput,
  MoveRecord,
  PlayerConnectionPayload,
  PromotionPiece,
  RoomPlayer,
  RoomSnapshot,
  TimeControl,
} from '../types/index.js';

// Excludes ambiguous characters: 0, O, 1, I, L
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const MAX_PLAYER_NAME_LENGTH = 32;
const MAX_PLAYER_ID_LENGTH = 128;
const DEFAULT_DISCONNECT_GRACE_MS = 60_000;
const DEFAULT_CLOCK_SYNC_INTERVAL_MS = 1_000;
const SQUARE_REGEX = /^[a-h][1-8]$/;
const VALID_PROMOTIONS = new Set<PromotionPiece>(['q', 'r', 'b', 'n']);

export interface ManagedSeat {
  playerId: string;
  name: string;
  color: Color;
  connected: boolean;
  socketId: string | null;
  disconnectTimer: NodeJS.Timeout | null;
  left: boolean;
}

export interface ManagedRoom {
  roomCode: string;
  status: 'waiting' | 'active' | 'finished';
  session: GameSession;
  players: {
    w: ManagedSeat | null;
    b: ManagedSeat | null;
  };
  rematchRequests: Set<Color>;
  waitingCleanupTimer: NodeJS.Timeout | null;
}

export interface RoomManagerCallbacks {
  onClockSync?: (roomCode: string, clock: ClockState) => void;
  onGameOver?: (
    roomCode: string,
    gameOver: GameOverPayload,
    snapshot: RoomSnapshot
  ) => void;
  onRoomState?: (roomCode: string, snapshot: RoomSnapshot) => void;
  onPlayerConnection?: (
    roomCode: string,
    payload: PlayerConnectionPayload
  ) => void;
}

export interface RoomManagerOptions {
  disconnectGraceMs?: number;
  clockSyncIntervalMs?: number;
  autoStartClockTicker?: boolean;
  callbacks?: RoomManagerCallbacks;
}

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };

export interface CreateRoomResultData {
  room: RoomSnapshot;
  assignedColor: Color;
}

export interface JoinRoomResultData {
  room: RoomSnapshot;
  assignedColor: Color;
  rejoined: boolean;
  gameStarted: boolean;
}

export interface LeaveRoomResultData {
  roomCode: string;
  roomDeleted: boolean;
  gameOver: GameOverPayload | null;
  roomSnapshot: RoomSnapshot | null;
  disconnectedColor: Color | null;
}

export interface MakeMoveResultData {
  roomCode: string;
  move: MoveRecord;
  fen: string;
  pgn: string;
  turn: Color;
  clock: ClockState;
  gameOver: GameOverPayload | null;
  roomSnapshot: RoomSnapshot | null;
}

export type MakeMoveServiceResult =
  | { ok: true; data: MakeMoveResultData }
  | {
      ok: false;
      error: ApiError;
      roomCode?: string;
      timedOutGameOver?: GameOverPayload;
      roomSnapshot?: RoomSnapshot;
    };

export interface RematchResultData {
  roomCode: string;
  rematched: boolean;
  room: RoomSnapshot;
}

export function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase();
}

export function normalizePlayerName(name: unknown): string {
  if (typeof name !== 'string') {
    return 'Player';
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return 'Player';
  }
  return trimmed.slice(0, MAX_PLAYER_NAME_LENGTH);
}

function validatePlayerId(playerId: unknown): string | null {
  if (typeof playerId !== 'string') {
    return null;
  }
  const trimmed = playerId.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PLAYER_ID_LENGTH) {
    return null;
  }
  return trimmed;
}

function validateTimeControl(tc: unknown): TimeControl | null {
  if (!tc || typeof tc !== 'object') {
    return null;
  }
  const candidate = tc as Record<string, unknown>;
  const { initialMs, incrementMs, label } = candidate;

  if (
    typeof initialMs !== 'number' ||
    !Number.isFinite(initialMs) ||
    !Number.isInteger(initialMs) ||
    initialMs < 0
  ) {
    return null;
  }

  if (
    typeof incrementMs !== 'number' ||
    !Number.isFinite(incrementMs) ||
    !Number.isInteger(incrementMs) ||
    incrementMs < 0
  ) {
    return null;
  }

  if (typeof label !== 'string' || label.trim().length === 0 || label.trim().length > 32) {
    return null;
  }

  return {
    initialMs,
    incrementMs,
    label: label.trim(),
  };
}

function validateMoveInput(move: unknown): MoveInput | null {
  if (!move || typeof move !== 'object') {
    return null;
  }
  const candidate = move as Record<string, unknown>;
  if (
    typeof candidate.from !== 'string' ||
    typeof candidate.to !== 'string' ||
    !SQUARE_REGEX.test(candidate.from) ||
    !SQUARE_REGEX.test(candidate.to)
  ) {
    return null;
  }

  if (candidate.promotion !== undefined) {
    if (
      typeof candidate.promotion !== 'string' ||
      !VALID_PROMOTIONS.has(candidate.promotion as PromotionPiece)
    ) {
      return null;
    }
    return {
      from: candidate.from,
      to: candidate.to,
      promotion: candidate.promotion as PromotionPiece,
    };
  }

  return {
    from: candidate.from,
    to: candidate.to,
  };
}

function validationError(message: string): ApiError {
  return { code: 'VALIDATION_ERROR', message };
}

/**
 * In-memory manager for active online rooms, player seats, grace-window reconnects,
 * and periodic authoritative clock synchronization.
 */
export class RoomManager {
  private readonly rooms = new Map<string, ManagedRoom>();
  private readonly disconnectGraceMs: number;
  private readonly clockSyncIntervalMs: number;
  private callbacks: RoomManagerCallbacks;
  private clockInterval: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(options: RoomManagerOptions = {}) {
    this.disconnectGraceMs = options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
    this.clockSyncIntervalMs =
      options.clockSyncIntervalMs ?? DEFAULT_CLOCK_SYNC_INTERVAL_MS;
    this.callbacks = options.callbacks ?? {};

    if (options.autoStartClockTicker !== false) {
      this.startClockTicker();
    }
  }

  public setCallbacks(callbacks: RoomManagerCallbacks): void {
    this.callbacks = callbacks;
  }

  public startClockTicker(): void {
    if (this.clockInterval || this.disposed) {
      return;
    }
    this.clockInterval = setInterval(() => {
      this.tickClocks();
    }, this.clockSyncIntervalMs);
  }

  public tickClocks(now: number = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (
        room.status !== 'active' ||
        !room.session.isTimed() ||
        !room.session.isRunning()
      ) {
        continue;
      }

      if (room.session.checkTimeout(now)) {
        room.status = 'finished';
        const gameOver = room.session.buildGameOverPayload(now);
        const snapshot = this.toSnapshot(room, now);
        this.callbacks.onGameOver?.(room.roomCode, gameOver, snapshot);
        this.callbacks.onRoomState?.(room.roomCode, snapshot);
      } else {
        this.callbacks.onClockSync?.(room.roomCode, room.session.getClockState(now));
      }
    }
  }

  public getRoomSnapshot(roomCode: string): RoomSnapshot | null {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    return room ? this.toSnapshot(room) : null;
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public createRoom(
    socketId: string,
    payload: unknown
  ): ServiceResult<CreateRoomResultData> {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: validationError('Invalid room:create payload.') };
    }
    const raw = payload as Record<string, unknown>;

    const playerId = validatePlayerId(raw.playerId);
    if (!playerId) {
      return {
        ok: false,
        error: validationError('playerId must be a non-empty string.'),
      };
    }

    const preferredColor = raw.preferredColor;
    if (
      preferredColor !== 'w' &&
      preferredColor !== 'b' &&
      preferredColor !== 'random'
    ) {
      return {
        ok: false,
        error: validationError('preferredColor must be "w", "b", or "random".'),
      };
    }

    const timeControl = validateTimeControl(raw.timeControl);
    if (!timeControl) {
      return {
        ok: false,
        error: validationError('Invalid timeControl configuration.'),
      };
    }

    const assignedColor: Color =
      preferredColor === 'random'
        ? Math.random() < 0.5
          ? 'w'
          : 'b'
        : preferredColor;

    const roomCode = this.generateUniqueRoomCode();
    const room: ManagedRoom = {
      roomCode,
      status: 'waiting',
      session: new GameSession(timeControl),
      players: {
        w: null,
        b: null,
      },
      rematchRequests: new Set<Color>(),
      waitingCleanupTimer: null,
    };

    room.players[assignedColor] = {
      playerId,
      name: normalizePlayerName(raw.name),
      color: assignedColor,
      connected: true,
      socketId,
      disconnectTimer: null,
      left: false,
    };

    this.rooms.set(roomCode, room);

    return {
      ok: true,
      data: {
        room: this.toSnapshot(room),
        assignedColor,
      },
    };
  }

  public joinRoom(
    socketId: string,
    payload: unknown
  ): ServiceResult<JoinRoomResultData> {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: validationError('Invalid room:join payload.') };
    }
    const raw = payload as Record<string, unknown>;

    if (typeof raw.roomCode !== 'string' || raw.roomCode.trim().length === 0) {
      return { ok: false, error: validationError('roomCode is required.') };
    }
    const playerId = validatePlayerId(raw.playerId);
    if (!playerId) {
      return {
        ok: false,
        error: validationError('playerId must be a non-empty string.'),
      };
    }

    const roomCode = normalizeRoomCode(raw.roomCode);
    const room = this.rooms.get(roomCode);
    if (!room) {
      return {
        ok: false,
        error: { code: 'ROOM_NOT_FOUND', message: `Room ${roomCode} was not found.` },
      };
    }

    const existingSeat = this.findSeatByPlayerId(room, playerId);
    if (existingSeat) {
      // Reclaim seat cleanly and cancel any pending disconnect/waiting timers
      this.clearSeatDisconnectTimer(existingSeat);
      this.clearWaitingCleanupTimer(room);

      existingSeat.socketId = socketId;
      existingSeat.connected = true;
      existingSeat.left = false;
      if (typeof raw.name === 'string' && raw.name.trim().length > 0) {
        existingSeat.name = normalizePlayerName(raw.name);
      }

      return {
        ok: true,
        data: {
          room: this.toSnapshot(room),
          assignedColor: existingSeat.color,
          rejoined: true,
          gameStarted: false,
        },
      };
    }

    if (room.status === 'finished') {
      const bothOccupied = room.players.w !== null && room.players.b !== null;
      return {
        ok: false,
        error: bothOccupied
          ? { code: 'ROOM_FULL', message: `Room ${roomCode} is full.` }
          : { code: 'GAME_ALREADY_OVER', message: 'Game is already over.' },
      };
    }

    if (room.status !== 'waiting') {
      return {
        ok: false,
        error: { code: 'ROOM_FULL', message: `Room ${roomCode} is full.` },
      };
    }

    const openColor: Color | null =
      room.players.w === null ? 'w' : room.players.b === null ? 'b' : null;
    if (!openColor) {
      return {
        ok: false,
        error: { code: 'ROOM_FULL', message: `Room ${roomCode} is full.` },
      };
    }

    this.clearWaitingCleanupTimer(room);
    room.players[openColor] = {
      playerId,
      name: normalizePlayerName(raw.name),
      color: openColor,
      connected: true,
      socketId,
      disconnectTimer: null,
      left: false,
    };
    room.status = 'active';

    return {
      ok: true,
      data: {
        room: this.toSnapshot(room),
        assignedColor: openColor,
        rejoined: false,
        gameStarted: true,
      },
    };
  }

  public leaveRoom(
    payload: unknown,
    now: number = Date.now()
  ): ServiceResult<LeaveRoomResultData> {
    const context = this.resolvePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const { room, seat } = context.data;
    this.clearSeatDisconnectTimer(seat);
    seat.socketId = null;
    seat.connected = false;

    if (room.status === 'waiting') {
      room.players[seat.color] = null;
      const isEmpty = room.players.w === null && room.players.b === null;
      if (isEmpty) {
        this.deleteRoom(room.roomCode);
      }
      return {
        ok: true,
        data: {
          roomCode: room.roomCode,
          roomDeleted: isEmpty,
          gameOver: null,
          roomSnapshot: isEmpty ? null : this.toSnapshot(room, now),
          disconnectedColor: null,
        },
      };
    }

    if (room.status === 'active') {
      const gameOver = room.session.abandon(seat.color, now);
      room.status = 'finished';
      seat.left = true;
      return {
        ok: true,
        data: {
          roomCode: room.roomCode,
          roomDeleted: false,
          gameOver,
          roomSnapshot: this.toSnapshot(room, now),
          disconnectedColor: seat.color,
        },
      };
    }

    // Finished room: mark seat as left; delete room once both players leave
    seat.left = true;
    room.rematchRequests.delete(seat.color);
    const whiteDone = room.players.w === null || room.players.w.left;
    const blackDone = room.players.b === null || room.players.b.left;
    const roomDeleted = whiteDone && blackDone;

    if (roomDeleted) {
      this.deleteRoom(room.roomCode);
    }

    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        roomDeleted,
        gameOver: null,
        roomSnapshot: roomDeleted ? null : this.toSnapshot(room, now),
        disconnectedColor: seat.color,
      },
    };
  }

  public makeMove(payload: unknown, now: number = Date.now()): MakeMoveServiceResult {
    const context = this.resolvePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const raw = payload as Record<string, unknown>;
    const moveInput = validateMoveInput(raw.move);
    if (!moveInput) {
      return {
        ok: false,
        error: validationError('Invalid move coordinates or promotion piece.'),
      };
    }

    const { room, seat } = context.data;
    if (room.status === 'waiting') {
      return {
        ok: false,
        error: {
          code: 'GAME_NOT_ACTIVE',
          message: 'Waiting for opponent to join.',
        },
      };
    }
    if (room.status === 'finished') {
      return {
        ok: false,
        error: {
          code: 'GAME_ALREADY_OVER',
          message: 'Game is already finished.',
        },
      };
    }

    const moveResult = room.session.makeMove(seat.color, moveInput, now);
    if (!moveResult.ok) {
      if (moveResult.timedOut && moveResult.gameOver) {
        room.status = 'finished';
        return {
          ok: false,
          error: {
            code: moveResult.code,
            message: moveResult.message,
          },
          roomCode: room.roomCode,
          timedOutGameOver: moveResult.gameOver,
          roomSnapshot: this.toSnapshot(room, now),
        };
      }
      return {
        ok: false,
        error: {
          code: moveResult.code,
          message: moveResult.message,
        },
      };
    }

    if (moveResult.gameOver) {
      room.status = 'finished';
    }

    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        move: moveResult.move,
        fen: moveResult.fen,
        pgn: moveResult.pgn,
        turn: moveResult.turn,
        clock: moveResult.clock,
        gameOver: moveResult.gameOver,
        roomSnapshot: moveResult.gameOver ? this.toSnapshot(room, now) : null,
      },
    };
  }

  public resign(
    payload: unknown,
    now: number = Date.now()
  ): ServiceResult<{
    roomCode: string;
    gameOver: GameOverPayload;
    roomSnapshot: RoomSnapshot;
  }> {
    const context = this.resolveActivePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const { room, seat } = context.data;
    const gameOver = room.session.resign(seat.color, now);
    room.status = 'finished';

    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        gameOver,
        roomSnapshot: this.toSnapshot(room, now),
      },
    };
  }

  public offerDraw(
    payload: unknown
  ): ServiceResult<{ roomCode: string; from: Color }> {
    const context = this.resolveActivePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const { room, seat } = context.data;
    const existingOffer = room.session.getDrawOfferFrom();
    if (existingOffer === seat.color) {
      return {
        ok: false,
        error: validationError('Draw offer is already pending.'),
      };
    }
    if (existingOffer !== null) {
      return {
        ok: false,
        error: validationError("Respond to opponent's pending draw offer first."),
      };
    }

    room.session.offerDraw(seat.color);
    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        from: seat.color,
      },
    };
  }

  public respondDraw(
    payload: unknown,
    now: number = Date.now()
  ): ServiceResult<
    | {
        roomCode: string;
        accepted: true;
        by: Color;
        gameOver: GameOverPayload;
        roomSnapshot: RoomSnapshot;
      }
    | {
        roomCode: string;
        accepted: false;
        by: Color;
      }
  > {
    const context = this.resolveActivePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const raw = payload as Record<string, unknown>;
    if (typeof raw.accept !== 'boolean') {
      return {
        ok: false,
        error: validationError('accept must be a boolean.'),
      };
    }

    const { room, seat } = context.data;
    const offerFrom = room.session.getDrawOfferFrom();
    if (offerFrom === null) {
      return {
        ok: false,
        error: validationError('There is no pending draw offer.'),
      };
    }
    if (offerFrom === seat.color) {
      return {
        ok: false,
        error: validationError('You cannot respond to your own draw offer.'),
      };
    }

    if (raw.accept) {
      const gameOver = room.session.acceptDraw(now);
      room.status = 'finished';
      return {
        ok: true,
        data: {
          roomCode: room.roomCode,
          accepted: true,
          by: seat.color,
          gameOver,
          roomSnapshot: this.toSnapshot(room, now),
        },
      };
    }

    room.session.declineDraw();
    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        accepted: false,
        by: seat.color,
      },
    };
  }

  public requestRematch(payload: unknown): ServiceResult<RematchResultData> {
    const context = this.resolvePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const { room, seat } = context.data;
    if (room.status !== 'finished') {
      return {
        ok: false,
        error: validationError('Rematch is only available after the game ends.'),
      };
    }

    const white = room.players.w;
    const black = room.players.b;
    if (!white || !black || white.left || black.left) {
      return {
        ok: false,
        error: validationError('Both players must remain in the room for a rematch.'),
      };
    }

    room.rematchRequests.add(seat.color);
    if (room.rematchRequests.size < 2) {
      return {
        ok: true,
        data: {
          roomCode: room.roomCode,
          rematched: false,
          room: this.toSnapshot(room),
        },
      };
    }

    // Swap colors cleanly when both players agree to a rematch
    white.color = 'b';
    black.color = 'w';
    room.players = {
      w: black,
      b: white,
    };
    room.rematchRequests.clear();
    room.session.resetForRematch();
    room.status = 'active';

    return {
      ok: true,
      data: {
        roomCode: room.roomCode,
        rematched: true,
        room: this.toSnapshot(room),
      },
    };
  }

  /**
   * Handles Socket.IO disconnect with a 60s grace window before forfeit/cleanup.
   * Only acts if the disconnected socketId still matches the seat's active socket,
   * preventing stale disconnects from overriding a fast reconnect.
   */
  public handleSocketDisconnect(socketId: string): void {
    for (const room of this.rooms.values()) {
      for (const color of ['w', 'b'] as const) {
        const seat = room.players[color];
        if (!seat || seat.socketId !== socketId) {
          continue;
        }

        seat.socketId = null;
        seat.connected = false;
        this.callbacks.onPlayerConnection?.(room.roomCode, {
          color: seat.color,
          connected: false,
        });

        this.clearSeatDisconnectTimer(seat);

        if (room.status === 'active') {
          seat.disconnectTimer = setTimeout(() => {
            seat.disconnectTimer = null;
            const currentRoom = this.rooms.get(room.roomCode);
            if (!currentRoom || currentRoom.status !== 'active' || seat.connected) {
              return;
            }
            const now = Date.now();
            const gameOver = currentRoom.session.abandon(seat.color, now);
            currentRoom.status = 'finished';
            const snapshot = this.toSnapshot(currentRoom, now);
            this.callbacks.onGameOver?.(currentRoom.roomCode, gameOver, snapshot);
            this.callbacks.onRoomState?.(currentRoom.roomCode, snapshot);
          }, this.disconnectGraceMs);
        } else if (room.status === 'waiting') {
          this.clearWaitingCleanupTimer(room);
          room.waitingCleanupTimer = setTimeout(() => {
            room.waitingCleanupTimer = null;
            const currentRoom = this.rooms.get(room.roomCode);
            if (!currentRoom || currentRoom.status !== 'waiting') {
              return;
            }
            const anyConnected =
              Boolean(currentRoom.players.w?.connected) ||
              Boolean(currentRoom.players.b?.connected);
            if (!anyConnected) {
              this.deleteRoom(currentRoom.roomCode);
            }
          }, this.disconnectGraceMs);
        }
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.clockInterval) {
      clearInterval(this.clockInterval);
      this.clockInterval = null;
    }

    for (const room of this.rooms.values()) {
      this.clearWaitingCleanupTimer(room);
      if (room.players.w) {
        this.clearSeatDisconnectTimer(room.players.w);
      }
      if (room.players.b) {
        this.clearSeatDisconnectTimer(room.players.b);
      }
    }
    this.rooms.clear();
  }

  private resolveActivePlayerRoom(
    payload: unknown
  ): ServiceResult<{ room: ManagedRoom; seat: ManagedSeat }> {
    const context = this.resolvePlayerRoom(payload);
    if (!context.ok) {
      return context;
    }

    const { room } = context.data;
    if (room.status === 'waiting') {
      return {
        ok: false,
        error: {
          code: 'GAME_NOT_ACTIVE',
          message: 'Waiting for opponent to join.',
        },
      };
    }
    if (room.status === 'finished') {
      return {
        ok: false,
        error: {
          code: 'GAME_ALREADY_OVER',
          message: 'Game is already finished.',
        },
      };
    }

    return context;
  }

  private resolvePlayerRoom(
    payload: unknown
  ): ServiceResult<{ room: ManagedRoom; seat: ManagedSeat }> {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: validationError('Invalid event payload.') };
    }
    const raw = payload as Record<string, unknown>;

    if (typeof raw.roomCode !== 'string' || raw.roomCode.trim().length === 0) {
      return { ok: false, error: validationError('roomCode is required.') };
    }
    const playerId = validatePlayerId(raw.playerId);
    if (!playerId) {
      return {
        ok: false,
        error: validationError('playerId must be a non-empty string.'),
      };
    }

    const roomCode = normalizeRoomCode(raw.roomCode);
    const room = this.rooms.get(roomCode);
    if (!room) {
      return {
        ok: false,
        error: { code: 'ROOM_NOT_FOUND', message: `Room ${roomCode} was not found.` },
      };
    }

    const seat = this.findSeatByPlayerId(room, playerId);
    if (!seat) {
      return {
        ok: false,
        error: {
          code: 'NOT_IN_ROOM',
          message: 'You are not seated in this room.',
        },
      };
    }

    return { ok: true, data: { room, seat } };
  }

  private findSeatByPlayerId(room: ManagedRoom, playerId: string): ManagedSeat | null {
    if (room.players.w?.playerId === playerId) {
      return room.players.w;
    }
    if (room.players.b?.playerId === playerId) {
      return room.players.b;
    }
    return null;
  }

  private toSnapshot(room: ManagedRoom, now: number = Date.now()): RoomSnapshot {
    const toRoomPlayer = (seat: ManagedSeat | null): RoomPlayer | null =>
      seat
        ? {
            playerId: seat.playerId,
            name: seat.name,
            color: seat.color,
            connected: seat.connected,
          }
        : null;

    return {
      roomCode: room.roomCode,
      status: room.status,
      fen: room.session.getFen(),
      pgn: room.session.getPgn(),
      history: room.session.getHistory(),
      turn: room.session.getTurn(),
      timeControl: room.session.getTimeControl(),
      clock: room.session.getClockState(now),
      players: {
        w: toRoomPlayer(room.players.w),
        b: toRoomPlayer(room.players.b),
      },
      result: room.session.getResult(),
      endReason: room.session.getEndReason(),
      drawOfferFrom: room.session.getDrawOfferFrom(),
      savedGameId: room.session.getSavedGameId(),
    };
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        const index = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[index];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Failed to generate a unique room code.');
  }

  private clearSeatDisconnectTimer(seat: ManagedSeat): void {
    if (seat.disconnectTimer) {
      clearTimeout(seat.disconnectTimer);
      seat.disconnectTimer = null;
    }
  }

  private clearWaitingCleanupTimer(room: ManagedRoom): void {
    if (room.waitingCleanupTimer) {
      clearTimeout(room.waitingCleanupTimer);
      room.waitingCleanupTimer = null;
    }
  }

  private deleteRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) {
      return;
    }
    this.clearWaitingCleanupTimer(room);
    if (room.players.w) {
      this.clearSeatDisconnectTimer(room.players.w);
    }
    if (room.players.b) {
      this.clearSeatDisconnectTimer(room.players.b);
    }
    this.rooms.delete(roomCode);
  }
}
