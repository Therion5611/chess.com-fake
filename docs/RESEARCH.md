# Technical Research: Chess Clone (Learning Stack)

Synthesized from `chess-researcher` based on `docs/REQUIREMENTS.md` (non-commercial, learning-focused, free/open-source, local Windows setup, clear `frontend/` vs `backend/` separation).

## 1. Core Chess Rules & Board UI Libraries

| Library | Role | Stack | License | Notes & Risks |
| :--- | :--- | :--- | :--- | :--- |
| **`chess.js`** | Headless rules engine (legal moves, castling, en passant, promotion, check/mate, FEN/PGN) | TS/JS (Node & Browser) | BSD-2-Clause | v1.x uses camelCase (`loadPgn`, `isCheckmate`) and throws on invalid moves/FEN; wrap calls in `try/catch`. |
| **`react-chessboard`** | React drag-and-drop & click-to-move board UI | React (TS/JS) | MIT | Supports React 18/19, promotion dialog, highlights, arrows. Best beginner DX with `chess.js`. |
| **`cm-chessboard`** | Zero-framework SVG chessboard UI | Vanilla JS / ES Modules | MIT | Lightweight with extension-based promotion/markers. Best without React. |
| **`chessground`** | High-performance board UI (Lichess) | TS (imperative DOM) | GPL-3.0-or-later | Smooth premoves/animations, but requires custom React wrapper and carries GPL-3.0 copyleft. |
| **`python-chess`** | Rules engine, PGN parser, UCI engine wrapper | Python 3 | GPL-3.0-or-later | Clean API + native UCI support for `stockfish.exe`, but GPL-3.0 and duplicates rules if frontend uses `chess.js`. |

## 2. Full-Stack Architecture Options (Easy -> Hard)

### Option 1: Vanilla TS/JS + Express + Native WebSockets (`ws`)
- **Stack:** Vite + Vanilla TS, `cm-chessboard`, `chess.js`, Node.js + Express, `ws`, JSON files or `node:sqlite`, browser `stockfish` (`lite-single` WASM Web Worker).
- **Pros:** Minimal abstraction; teaches raw WebSockets, DOM events, and ES modules cleanly.
- **Cons:** Manual DOM management becomes verbose across lobby, clock, move list, and replay UI; raw `ws` requires manual room tracking, heartbeats, and reconnect logic.
- **Learning Curve:** Low.
- **Windows Setup:** Node.js LTS only; no C++ build tools needed if using JSON or `node:sqlite`.

### Option 2: React + TypeScript + Node.js/Express + Socket.IO *(Recommended)*
- **Stack:** React 18/19 + TS + Vite, `react-chessboard`, `chess.js`, Node.js + Express + TS (`tsx`), `socket.io` / `socket.io-client`, `node:sqlite` (or JSON repository for Node < 22.5), browser `stockfish` (`lite-single` WASM Web Worker).
- **Pros:**
  - Single language (TypeScript) and single rules engine (`chess.js`) on both `frontend/` and `backend/` (no rule drift).
  - `react-chessboard` + `chess.js` simplifies highlights, promotion, board flip, and PGN replay stepping.
  - `socket.io` handles rooms, broadcasts, heartbeats, and auto-reconnect out of the box.
- **Cons:** Requires understanding React state/`useEffect` cleanup (timers/sockets) and separate TS configs for `frontend/` and `backend/`.
- **Learning Curve:** Low-Medium (best balance for learning full-stack architecture).
- **Windows Setup:** Node.js LTS only; avoid `better-sqlite3` (`node-gyp` / VS Build Tools).

### Option 3: React + TypeScript + Python FastAPI + Server Stockfish
- **Stack:** React + TS + Vite (`react-chessboard`, `chess.js`), Python 3.11+ + FastAPI + Uvicorn, FastAPI native WebSockets, Python stdlib `sqlite3`, server-side `stockfish.exe` via `python-chess`.
- **Pros:** Strong native multi-core Stockfish; Python stdlib `sqlite3` has zero C++ build friction; teaches polyglot REST/WS contracts and `asyncio` subprocess handling.
- **Cons:** Dual-language rules (`chess.js` + `python-chess`); two toolchains (`node` + Python `venv`); manual WS room manager; GPL-3.0 on `python-chess` & Stockfish if distributed.
- **Learning Curve:** Medium-High.
- **Windows Setup:** Requires Node.js, Python 3.11+, and downloading `stockfish.exe`.

## 3. Comparison Matrix

| Dimension | Option 1 (Vanilla + `ws`) | Option 2 (React + Socket.IO) | Option 3 (React + FastAPI) |
| :--- | :--- | :--- | :--- |
| **Frontend** | Vanilla TS + `cm-chessboard` | React + TS + `react-chessboard` | React + TS + `react-chessboard` |
| **Backend** | Express (TS/JS) | Express (TS) | FastAPI (Python) |
| **Realtime** | Native `ws` | Socket.IO | FastAPI WebSockets |
| **Bot** | Browser Stockfish WASM | Browser Stockfish WASM | Server `stockfish.exe` |
| **Storage** | JSON / `node:sqlite` | `node:sqlite` (or JSON) | Python `sqlite3` |
| **Learning Curve** | Low | Low-Medium | Medium-High |
| **License Profile** | Permissive + GPL-3.0 (Stockfish) | Permissive + GPL-3.0 (Stockfish) | Permissive + GPL-3.0 (`python-chess`, Stockfish) |

## 4. Key Technical Design Decisions

1. **Bot (Stockfish):** Use **`stockfish` `lite-single` WASM in a browser Web Worker**. Avoid multi-threaded WASM builds that require COOP/COEP (`SharedArrayBuffer`) headers. Zero Windows `.exe` setup and zero backend CPU load.
2. **Realtime:** **Socket.IO** removes boilerplate room registry/reconnect code so learners focus on game state and clock sync.
3. **Persistence:** **SQLite (`node:sqlite` on Node >= 22.5/24, or JSON store fallback)** behind a clean repository module. Avoid `better-sqlite3` and PostgreSQL for local Windows study.
4. **Game Clock (Blitz/Rapid):** **Hybrid** — smooth client-side 100ms ticker for display, backed by **authoritative server timestamps** (`whiteMs`, `blackMs`, `serverNow`) in Online mode to prevent tab-throttle drift.
5. **Rules Validation:** Share **`chess.js`** logic across `frontend/` (instant UX, hotseat, bot, replay) and `backend/` (authoritative validation for online rooms & PGN output).

## 5. Risks & Licensing Notes

- **GPL-3.0 (`stockfish`, `python-chess`, `chessground`):** Fine for non-commercial local learning; isolate Stockfish in a Web Worker or separate process if ever distributing publicly.
- **COOP/COEP Trap:** Stick to `stockfish` `lite-single` WASM (single-threaded) so Vite/Express need no cross-origin isolation headers.
- **Windows `node-gyp` Trap:** Avoid native C++ npm packages (`better-sqlite3`, `sqlite3` npm).

## 6. Recommendation & Suggested MVP Slices

**Recommended:** **Option 2 (React + TS + `react-chessboard` + `chess.js` | Node.js/Express + Socket.IO + `node:sqlite`/JSON + Stockfish `lite-single` WASM)**.

Suggested milestone order once approved:
1. **Slice 1 (`frontend/`):** Core board + Local 2-player hotseat, legal highlights, promotion, castling, en passant, PGN/SAN history, local Blitz/Rapid clock.
2. **Slice 2 (`frontend/`):** Play vs Bot via Stockfish `lite-single` Web Worker + difficulty presets.
3. **Slice 3 (`backend/` + `frontend/`):** REST API + SQLite/JSON storage to save finished games and replay move-by-move.
4. **Slice 4 (`backend/` + `frontend/`):** Online room multiplayer (Socket.IO, room code, server `chess.js` validation, authoritative clock sync, resign/draw/disconnect).

## References
- `chess.js`: https://github.com/jhlywa/chess.js
- `react-chessboard`: https://github.com/Clariity/react-chessboard
- `cm-chessboard`: https://github.com/shaack/cm-chessboard
- `chessground`: https://github.com/lichess-org/chessground
- `python-chess`: https://github.com/niklasf/python-chess
- `stockfish` npm WASM: https://www.npmjs.com/package/stockfish
- Node.js `node:sqlite`: https://nodejs.org/api/sqlite.html
