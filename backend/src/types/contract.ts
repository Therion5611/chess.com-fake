/**
 * Shared TypeScript contract types mirroring docs/API_CONTRACT.md (Sections 3, 4, and 5).
 * Keep synchronized with frontend/src/types and docs/API_CONTRACT.md.
 */

export type Color = 'w' | 'b';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';
export type GameMode = 'local' | 'bot' | 'online';
export type GameStatus = 'waiting' | 'active' | 'finished';
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export type EndReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold_repetition'
  | 'insufficient_material'
  | 'fifty_move_rule'
  | 'timeout'
  | 'resignation'
  | 'draw_agreement'
  | 'abandoned';

export interface SideTimeControl {
  initialMs: number;    // 0 when unlimited (both sides 0); 1000..10800000 for custom
  incrementMs: number;  // 0..300000 ms, added after each legal move
}

export interface TimeControl {
  initialMs: number;    // Base initialMs (white.initialMs for symmetric/preset; 0 when unlimited)
  incrementMs: number;  // Base incrementMs (white.incrementMs for symmetric/preset; 0 when unlimited)
  label: string;        // e.g., "1+0", "3+2", "10+0", "Unlimited", or "Custom (0:10+1 / 0:30+5)"
  white?: SideTimeControl; // Optional per-side override for custom asymmetric games
  black?: SideTimeControl; // Optional per-side override for custom asymmetric games
}

export interface MoveInput {
  from: string;         // e.g., "e2"
  to: string;           // e.g., "e4"
  promotion?: PromotionPiece;
}

export interface MoveRecord {
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;          // e.g., "e2e4", "e7e8q"
  fenAfter: string;
  timestampMs: number;  // Server/local UTC ms
}

export interface ClockState {
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
  running: boolean;
  serverNowMs: number;  // Used by client to compensate latency/drift
}

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NOT_IN_ROOM'
  | 'NOT_YOUR_TURN'
  | 'INVALID_MOVE'
  | 'GAME_NOT_ACTIVE'
  | 'GAME_ALREADY_OVER'
  | 'INTERNAL_ERROR';

export interface ApiError {
  code: ApiErrorCode;
  message: string;
}

export interface ApiErrorResponse {
  error: ApiError;
}

export interface RoomPlayer {
  playerId: string;
  name: string;
  color: Color;
  connected: boolean;
}

export interface RoomSnapshot {
  roomCode: string;     // 6 uppercase alphanumeric chars (no ambiguous chars)
  status: GameStatus;
  fen: string;
  pgn: string;
  history: MoveRecord[];
  turn: Color;
  timeControl: TimeControl;
  clock: ClockState;
  players: {
    w: RoomPlayer | null;
    b: RoomPlayer | null;
  };
  result: GameResult;
  endReason: EndReason | null;
  drawOfferFrom: Color | null;
  savedGameId: string | null;
}

export interface SavedGameSummary {
  id: string;
  mode: GameMode;
  whiteName: string;
  blackName: string;
  result: GameResult;
  endReason: EndReason | null;
  timeControlLabel: string;
  moveCount: number;
  createdAt: string;    // ISO 8601
}

export interface SavedGameDetail extends SavedGameSummary {
  pgn: string;
  finalFen: string;
  timeControl: TimeControl;
  moves: MoveRecord[];
}

// --- Section 4: REST Endpoints (/api) ---

export type StorageBackend = 'sqlite' | 'json';

export interface HealthResponse {
  status: 'ok';
  storage: StorageBackend;
  timestamp: string;    // ISO 8601
}

export interface ListGamesQuery {
  mode?: GameMode;
  limit?: number;
  offset?: number;
}

export interface ListGamesResponse {
  games: SavedGameSummary[];
  total: number;
}

export interface CreateGameRequest {
  mode: GameMode;
  whiteName: string;
  blackName: string;
  result: GameResult;
  endReason: EndReason | null;
  timeControl: TimeControl;
  pgn: string;
  finalFen: string;
  moves: MoveRecord[];
}

// --- Section 5: Socket.IO Events ---

export type AckResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };

export type AckCallback<T> = (response: AckResponse<T>) => void;

export type EmptyAckData = Record<string, never>;

export interface RoomCreatePayload {
  playerId: string;
  name: string;
  preferredColor: Color | 'random';
  timeControl: TimeControl;
}

export interface RoomCreateAckData {
  room: RoomSnapshot;
  assignedColor: Color;
}

export interface RoomJoinPayload {
  roomCode: string;
  playerId: string;
  name: string;
}

export interface RoomJoinAckData {
  room: RoomSnapshot;
  assignedColor: Color;
}

export interface RoomLeavePayload {
  roomCode: string;
  playerId: string;
}

export interface GameMovePayload {
  roomCode: string;
  playerId: string;
  move: MoveInput;
}

export interface GameMoveAckData {
  move: MoveRecord;
  fen: string;
  clock: ClockState;
}

export interface GameResignPayload {
  roomCode: string;
  playerId: string;
}

export interface GameDrawOfferPayload {
  roomCode: string;
  playerId: string;
}

export interface GameDrawRespondPayload {
  roomCode: string;
  playerId: string;
  accept: boolean;
}

export interface GameRematchRequestPayload {
  roomCode: string;
  playerId: string;
}

export interface GameRematchAckData {
  room?: RoomSnapshot;
}

export interface GameMovedPayload {
  move: MoveRecord;
  fen: string;
  pgn: string;
  turn: Color;
  clock: ClockState;
}

export interface GameDrawOfferedPayload {
  from: Color;
}

export interface GameDrawDeclinedPayload {
  by: Color;
}

export interface GameOverPayload {
  result: GameResult;
  endReason: EndReason;
  fen: string;
  pgn: string;
  clock: ClockState;
  savedGameId: string | null;
}

export interface PlayerConnectionPayload {
  color: Color;
  connected: boolean;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: RoomCreatePayload,
    ack?: AckCallback<RoomCreateAckData>
  ) => void;
  'room:join': (
    payload: RoomJoinPayload,
    ack?: AckCallback<RoomJoinAckData>
  ) => void;
  'room:leave': (
    payload: RoomLeavePayload,
    ack?: AckCallback<EmptyAckData>
  ) => void;
  'game:move': (
    payload: GameMovePayload,
    ack?: AckCallback<GameMoveAckData>
  ) => void;
  'game:resign': (
    payload: GameResignPayload,
    ack?: AckCallback<EmptyAckData>
  ) => void;
  'game:draw:offer': (
    payload: GameDrawOfferPayload,
    ack?: AckCallback<EmptyAckData>
  ) => void;
  'game:draw:respond': (
    payload: GameDrawRespondPayload,
    ack?: AckCallback<EmptyAckData>
  ) => void;
  'game:rematch:request': (
    payload: GameRematchRequestPayload,
    ack?: AckCallback<GameRematchAckData>
  ) => void;
}

export interface ServerToClientEvents {
  'room:state': (payload: RoomSnapshot) => void;
  'game:moved': (payload: GameMovedPayload) => void;
  'game:clock:sync': (payload: ClockState) => void;
  'game:draw:offered': (payload: GameDrawOfferedPayload) => void;
  'game:draw:declined': (payload: GameDrawDeclinedPayload) => void;
  'game:over': (payload: GameOverPayload) => void;
  'player:connection': (payload: PlayerConnectionPayload) => void;
  'room:error': (payload: ApiError) => void;
}
