# API & Realtime Contract

**Status:** Draft for user approval (Phase 2)  
**Scope:** Shared contract between `frontend/` and `backend/`. Do not modify without user approval.

---

## 1. Local Dev Endpoints & CORS
- **Backend HTTP + Socket.IO:** `http://localhost:3001` (configurable via `PORT`)
- **Frontend Vite dev:** `http://localhost:5173`
- **CORS allowed origins:** `http://localhost:5173` (and local LAN IP if testing 2 devices)

---

## 2. Canonical Chess State (`chess.js` v1.x)
- **`fen`** (`string`): Full FEN string — canonical snapshot of board, active color, castling rights, en passant square, halfmove clock, fullmove number.
- **`pgn`** (`string`): Standard PGN string — canonical record for export, persistence, and replay.
- **`san`** (`string`): Standard Algebraic Notation for individual moves (e.g., `e4`, `O-O`, `exd6`, `e8=Q+`).
- **Initial FEN:** `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1`

---

## 3. Shared TypeScript Schemas

```ts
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

export interface ApiError {
  code:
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
```

---

## 4. REST Endpoints (`/api`)

### `GET /api/health`
Check backend availability.
- **200 OK:**
```json
{ "status": "ok", "storage": "sqlite | json", "timestamp": "2026-12-31T16:00:00.000Z" }
```

### `GET /api/games`
List saved games (newest first).
- **Query params (optional):** `mode=local|bot|online`, `limit=20` (max 100), `offset=0`
- **200 OK:**
```json
{ "games": [ /* SavedGameSummary[] */ ], "total": 12 }
```

### `POST /api/games`
Save a finished game (used by frontend for `local` / `bot` games; `online` games are auto-saved by backend).
- **Request Body:**
```json
{
  "mode": "bot",
  "whiteName": "Player",
  "blackName": "Stockfish (Medium)",
  "result": "1-0",
  "endReason": "checkmate",
  "timeControl": { "initialMs": 600000, "incrementMs": 0, "label": "10+0" },
  "pgn": "1. e4 e5 ...",
  "finalFen": "...",
  "moves": [ /* MoveRecord[] */ ]
}
```
- **201 Created:** `SavedGameDetail`
- **400 Bad Request:** `ApiErrorResponse` (`VALIDATION_ERROR`)

### `GET /api/games/:id`
Retrieve full game detail for replay.
- **200 OK:** `SavedGameDetail`
- **404 Not Found:** `ApiErrorResponse` (`NOT_FOUND`)

### `DELETE /api/games/:id`
Delete a saved game.
- **204 No Content**
- **404 Not Found:** `ApiErrorResponse` (`NOT_FOUND`)

---

## 5. Socket.IO Events (Online Room Multiplayer)

All client-to-server events accept an optional Socket.IO acknowledgment callback returning:
```ts
type AckResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };
```

### Client → Server

| Event | Payload | Ack `data` | Notes |
| :--- | :--- | :--- | :--- |
| `room:create` | `{ playerId: string; name: string; preferredColor: Color \| 'random'; timeControl: TimeControl }` | `{ room: RoomSnapshot; assignedColor: Color }` | Generates unique 6-char `roomCode`. |
| `room:join` | `{ roomCode: string; playerId: string; name: string }` | `{ room: RoomSnapshot; assignedColor: Color }` | Rejoins cleanly if `playerId` already owns a seat (within grace window). |
| `room:leave` | `{ roomCode: string; playerId: string }` | `{}` | Leaves waiting room or forfeits active game. |
| `game:move` | `{ roomCode: string; playerId: string; move: MoveInput }` | `{ move: MoveRecord; fen: string; clock: ClockState }` | Server validates turn, legality, and timeout via `chess.js`. |
| `game:resign` | `{ roomCode: string; playerId: string }` | `{}` | Ends game immediately with `endReason: 'resignation'`. |
| `game:draw:offer` | `{ roomCode: string; playerId: string }` | `{}` | Sets `drawOfferFrom` to caller's color. |
| `game:draw:respond` | `{ roomCode: string; playerId: string; accept: boolean }` | `{}` | Accepts -> `1/2-1/2` (`draw_agreement`); declines -> clears offer. |
| `game:rematch:request` | `{ roomCode: string; playerId: string }` | `{ room?: RoomSnapshot }` | Optional stretch after MS4; swaps colors when both agree. |

### Server → Client

| Event | Payload | Trigger |
| :--- | :--- | :--- |
| `room:state` | `RoomSnapshot` | Initial join, opponent joins, reconnect, or state reset. |
| `game:moved` | `{ move: MoveRecord; fen: string; pgn: string; turn: Color; clock: ClockState }` | Broadcast to room after a valid `game:move`. |
| `game:clock:sync` | `ClockState` | Periodic sync (e.g., every 1–2s while active) to prevent drift. |
| `game:draw:offered` | `{ from: Color }` | Opponent sends draw offer. |
| `game:draw:declined` | `{ by: Color }` | Opponent declines draw offer. |
| `game:over` | `{ result: GameResult; endReason: EndReason; fen: string; pgn: string; clock: ClockState; savedGameId: string \| null }` | Checkmate, stalemate, draw, resign, timeout, or abandon. |
| `player:connection` | `{ color: Color; connected: boolean }` | Opponent disconnects / reconnects (60s grace window). |
| `room:error` | `ApiError` | Non-ack error notification. |

---

## 6. Authoritative Clock Rules (Online Mode)
1. Clock starts after **White's first legal move** (or Black's response; standard: start running once first move is played, with active player = `turn`).
2. Backend tracks `lastTickAtMs` (UTC ms). On every valid move or timeout check:
   - `elapsed = now - lastTickAtMs`
   - Subtract `elapsed` from active side (`whiteMs` or `blackMs`).
   - If remaining `<= 0`, clamp to `0`, emit `game:over` with `endReason: 'timeout'`, and auto-save game.
   - Otherwise, add `timeControl.incrementMs` to the side that just moved and switch `activeColor`.
3. Client displays a smooth 100ms countdown between `game:moved` / `game:clock:sync` events, resetting whenever a newer `serverNowMs` snapshot arrives.
