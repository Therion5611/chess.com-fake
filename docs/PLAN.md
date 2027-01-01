# Project Plan: Chess Clone (Option 2)

**Selected Stack:** React + TypeScript + Vite | Node.js/Express + TypeScript + Socket.IO | `chess.js` | `react-chessboard` | `stockfish` (`lite-single` WASM) | `node:sqlite` (or JSON fallback)

**Contract:** `docs/API_CONTRACT.md` (single source of truth between `frontend/` and `backend/`). Do not change it without user approval.

---

## 1. Prerequisites (Windows Local Setup)
- **Node.js LTS** required (`node >= 22.5` or `v24+` recommended for built-in `node:sqlite`; `v20+` works with JSON file fallback `backend/data/games.json`).
- **Environment check note:** `node` and `npm` were not found in the current shell `PATH`. Confirm Node.js installation / `PATH` before starting MS0.
- No C++ Build Tools required (avoid `better-sqlite3` and `sqlite3` npm).

---

## 2. Target Folder Structure

```text
chess-clone/
├── docs/
│   ├── REQUIREMENTS.md
│   ├── RESEARCH.md
│   ├── PLAN.md
│   ├── API_CONTRACT.md
│   └── PROGRESS.md
├── frontend/                  # Owned by chess-frontend
│   └── src/
│       ├── components/        # ChessBoardView, Clock, MoveList, PromotionModal, ReplayControls, RoomLobby
│       ├── hooks/             # useLocalGame, useChessClock, useStockfish, useOnlineGame
│       ├── services/          # apiClient.ts, socketClient.ts
│       ├── workers/           # stockfishWorker.ts (lite-single WASM)
│       ├── types/             # Types mirroring docs/API_CONTRACT.md
│       └── App.tsx
└── backend/                   # Owned by chess-backend
    └── src/
        ├── routes/            # health.ts, games.ts
        ├── socket/            # roomHandlers.ts, roomManager.ts
        ├── game/              # gameSession.ts (chess.js + authoritative clock)
        ├── storage/           # gameRepository.ts (node:sqlite or JSON store)
        ├── types/             # Types mirroring docs/API_CONTRACT.md
        └── server.ts
```

---

## 3. Small-Milestone Roadmap (MVP First)

| Milestone | Scope / Owner | Deliverables | Done Criteria |
| :--- | :--- | :--- | :--- |
| **MS0: Scaffolding** | `frontend/` (`chess-frontend`) & `backend/` (`chess-backend`) | Verify Node/npm. Initialize Vite + React + TS in `frontend/` and Express + TS (`tsx`) + Socket.IO in `backend/` with `GET /api/health`. Shared TS types matching `API_CONTRACT.md`. | `npm run build` succeeds in both folders; `/api/health` returns `{ status: "ok" }`. |
| **MS1: Local 2-Player Hotseat** | `frontend/` (`chess-frontend`) | Interactive `react-chessboard` backed by `chess.js`. Drag-and-drop + click-to-move, legal-move highlights, promotion picker (Q/R/B/N), castling, en passant, board flip, new game, game-over status (checkmate, stalemate, draw). | Full game playable in 1 tab; illegal moves rejected gracefully (wrapped in `try/catch`); special moves work. |
| **MS2: Move History & Local Clock** | `frontend/` (`chess-frontend`) | Paired move list (`1. e4 e5`), SAN/PGN export + copy button, Blitz (`3+0`, `3+2`, `5+0`) & Rapid (`10+0`, `15+10`) + `No Clock` presets, 100ms ticker UI, timeout detection, optional local undo. | Clocks decrement active side, add increment after move, end game on timeout; PGN exports cleanly. |
| **MS3: Play vs Bot (Stockfish)** | `frontend/` (`chess-frontend`) | `stockfish` `lite-single` WASM inside a Web Worker using UCI (`uci`, `position fen`, `go depth`/`movetime`). Difficulty presets (Easy / Medium / Hard), side selection (White / Black / Random), thinking indicator, clean worker teardown on reset/unmount. | Bot makes legal moves reliably without freezing UI and without COOP/COEP headers. |
| **MS4: Online Room Multiplayer** | `backend/` (`chess-backend`) + `frontend/` (`chess-frontend`) | 6-char room code create/join/leave, server-authoritative `chess.js` validation, turn enforcement, hybrid clock sync (`whiteMs`, `blackMs`, `serverNow`), resign, draw offer/respond, rematch request, disconnect/rejoin grace window (60s). | 2 browser tabs or devices play a full timed game; illegal moves or out-of-turn events rejected by server; clock stays synced. |
| **MS5: Save & Replay Finished Games** | `backend/` (`chess-backend`) + `frontend/` (`chess-frontend`) | `GameRepository` (`node:sqlite` or JSON fallback) + REST endpoints (`GET/POST /api/games`, `GET/DELETE /api/games/:id`). Auto-save online games; save button/auto-save for local & bot games. Replay page (`|<`, `<`, `>`, `>|`, click any move) + PGN viewer. | Saved games persist across server restart; replay steps accurately forward/backward through castling, en passant, and promotion. |
| **MS6: Polish & Verification** | Both + Orchestrator | Targeted tests (rules edge cases, clock math, repository CRUD, socket room flow), clean error states, responsive layout check, short Windows setup/run `README.md`. | All checks pass; zero console/build errors; all MVP items in `docs/REQUIREMENTS.md` checked off. |

---

## 4. Delegation & Verification Rules
1. **Strict ownership:** `chess-frontend` edits only `frontend/`; `chess-backend` edits only `backend/`. Never edit the same file in parallel.
2. **Contract gate:** Any change to REST or Socket.IO schemas requires updating `docs/API_CONTRACT.md` first with user approval.
3. **Verification after each milestone:** Main Orchestrator inspects changed files, runs build/typecheck/tests, verifies contract alignment, logs to `docs/PROGRESS.md`, and reports in Vietnamese.

---

## 5. Key Risks & Mitigations
- **`chess.js` v1.x exceptions:** Always wrap `.move()` and `.loadPgn()` in `try/catch` and return structured errors.
- **Stockfish multi-thread COOP/COEP trap:** Use `stockfish` **`lite-single`** build only.
- **Windows `node-gyp` trap:** Use `node:sqlite` (Node >= 22.5) or JSON file repository behind `GameRepository` interface.
- **Background tab timer throttling:** Online mode computes remaining time on the server using UTC timestamps (`lastMoveAt`).

---

## 6. UI & UX Rules (Apply Across All Modes & Milestones MS4–MS6)
1. **Silent illegal moves:** Snap pieces back / ignore invalid board clicks or drags with **NO** `"Illegal move: ..."` banner. Reserve error alerts strictly for actionable system, network, or room errors (e.g., room not found/full, disconnect, engine load failure).
2. **Clean headers & empty states:**
   - **NO** `"Select before Play"` / `"Select before move 1"` helper labels on setup or time-control cards.
   - **NO** `"0 plies"` / ply counter on Move History.
   - **NO** `"No moves played yet."` placeholder text inside the empty move list box.
3. **Clean `PlayerBar` & `Clock`:**
   - **NO** `"Local Player"`, `"Playing White/Black"`, `"Stockfish WASM"`, `"Powered by..."`, `"Engine Ready"`, or `"Skill X"` labels in player-facing UI. (Keep GPL-3.0 attribution in code comments, `Copying.txt`, and `README.md`.)
   - **NO** technical backend status badges (such as `API: json` / `API: Offline`) in the user-facing UI (keep `GET /api/health` on the backend strictly for diagnostics).
   - **NO** `• Turn` / `Turn` pill badge on `PlayerBar` (rely solely on the active green border/highlight on the bar and clock box).
   - `Clock` displays **only time digits** (e.g., `02:33`, `0:09.4`) — **NO** `RUNNING`, `PAUSED`, or `READY` caption underneath; communicate active and low-time (`< 10s`) states via border/color styling.
   - **Hide the `∞ / UNLIMITED` clock box completely** whenever No Clock / Unlimited is active (render clocks only for timed games).
4. **Minimal status banners:**
   - **NO** ongoing-turn/mode banners (`"White to move"`, `"You to move"`, `"Local 2-player hotseat mode"`, `"Play vs Stockfish bot."`).
   - **NO** Check banner AND **NO** Check text badge on `PlayerBar` (keep **only** the red square highlight on the checked king).
   - Render status banners **only** on game-over results (`Checkmate`, `Draw`, `Stalemate`, `Timeout`, `Resignation`, `Abandoned`, etc.) or actionable system/room errors.
5. **Explicit setup & bot naming:**
   - Use an explicit `setup` -> `playing` -> `finished` flow (`Play` -> `New Game`) where applicable (allowing White to start directly on move 1 in Local/Bot).
   - Display bot name concisely as `Stockfish (<elo>)` with inline `Thinking...` / `Starting...` only while computing.
