// Shared TypeScript schemas mirroring docs/API_CONTRACT.md (Sections 3, 4, and 5).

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
  initialMs: number;
  incrementMs: number;
}

export interface TimeControl {
  initialMs: number;
  incrementMs: number;
  label: string;
  white?: SideTimeControl;
  black?: SideTimeControl;
}

export interface MoveInput {
  from: string;
  to: string;
  promotion?: PromotionPiece;
}

export interface MoveRecord {
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  fenAfter: string;
  timestampMs: number;
}

export interface ClockState {
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
  running: boolean;
  serverNowMs: number;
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
  roomCode: string;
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
  createdAt: string;
}

export interface SavedGameDetail extends SavedGameSummary {
  pgn: string;
  finalFen: string;
  timeControl: TimeControl;
  moves: MoveRecord[];
}

// Section 4: REST Endpoints (/api)

export type StorageBackend = 'sqlite' | 'json';

export interface HealthResponse {
  status: 'ok';
  storage: StorageBackend;
  timestamp: string;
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

// Section 5: Socket.IO Events

export type AckResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };
export type EmptyAckData = Record<string, never>;

export interface RoomCreatePayload {
  playerId: string;
  name: string;
  preferredColor: Color | 'random';
  timeControl: TimeControl;
}

export interface RoomCreateAck {
  room: RoomSnapshot;
  assignedColor: Color;
}

export interface RoomJoinPayload {
  roomCode: string;
  playerId: string;
  name: string;
}

export interface RoomJoinAck {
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

export interface GameMoveAck {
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

export interface GameRematchRequestAck {
  room?: RoomSnapshot;
}

export interface GameMovedEvent {
  move: MoveRecord;
  fen: string;
  pgn: string;
  turn: Color;
  clock: ClockState;
}

export interface GameDrawOfferedEvent {
  from: Color;
}

export interface GameDrawDeclinedEvent {
  by: Color;
}

export interface GameOverEvent {
  result: GameResult;
  endReason: EndReason;
  fen: string;
  pgn: string;
  clock: ClockState;
  savedGameId: string | null;
}

export interface PlayerConnectionEvent {
  color: Color;
  connected: boolean;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: RoomCreatePayload,
    ack?: (res: AckResponse<RoomCreateAck>) => void,
  ) => void;
  'room:join': (
    payload: RoomJoinPayload,
    ack?: (res: AckResponse<RoomJoinAck>) => void,
  ) => void;
  'room:leave': (
    payload: RoomLeavePayload,
    ack?: (res: AckResponse<EmptyAckData>) => void,
  ) => void;
  'game:move': (
    payload: GameMovePayload,
    ack?: (res: AckResponse<GameMoveAck>) => void,
  ) => void;
  'game:resign': (
    payload: GameResignPayload,
    ack?: (res: AckResponse<EmptyAckData>) => void,
  ) => void;
  'game:draw:offer': (
    payload: GameDrawOfferPayload,
    ack?: (res: AckResponse<EmptyAckData>) => void,
  ) => void;
  'game:draw:respond': (
    payload: GameDrawRespondPayload,
    ack?: (res: AckResponse<EmptyAckData>) => void,
  ) => void;
  'game:rematch:request': (
    payload: GameRematchRequestPayload,
    ack?: (res: AckResponse<GameRematchRequestAck>) => void,
  ) => void;
}

export interface ServerToClientEvents {
  'room:state': (payload: RoomSnapshot) => void;
  'game:moved': (payload: GameMovedEvent) => void;
  'game:clock:sync': (payload: ClockState) => void;
  'game:draw:offered': (payload: GameDrawOfferedEvent) => void;
  'game:draw:declined': (payload: GameDrawDeclinedEvent) => void;
  'game:over': (payload: GameOverEvent) => void;
  'player:connection': (payload: PlayerConnectionEvent) => void;
  'room:error': (payload: ApiError) => void;
}
