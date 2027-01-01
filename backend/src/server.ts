import http from 'node:http';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { healthRouter } from './routes/health.js';
import { RoomManager } from './rooms/roomManager.js';
import { registerSocketHandlers } from './socket/socketHandler.js';
import { JsonGameRepository } from './storage/gameRepository.js';
import type {
  ApiErrorResponse,
  ClientToServerEvents,
  ServerToClientEvents,
} from './types/index.js';

const DEFAULT_PORT = 3001;
const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';

function parseCorsOrigin(rawOrigin: string | undefined): string | string[] {
  if (!rawOrigin || rawOrigin.trim() === '') {
    return DEFAULT_CORS_ORIGIN;
  }
  const origins = rawOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return origins.length <= 1 ? (origins[0] ?? DEFAULT_CORS_ORIGIN) : origins;
}

const port = Number(process.env.PORT) || DEFAULT_PORT;
const corsOrigin = parseCorsOrigin(process.env.CORS_ORIGIN);

// Initialize JSON repository so backend/data/games.json is ready on startup
const gameRepository = new JsonGameRepository();
await gameRepository.init();

const app = express();
app.use(cors({ origin: corsOrigin }));
app.use(express.json());

// REST routes
app.use('/api', healthRouter);

// 404 JSON fallback matching ApiErrorResponse
app.use((_req: Request, res: Response<ApiErrorResponse>) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Requested endpoint was not found.',
    },
  });
});

// Global error fallback matching ApiErrorResponse
app.use(
  (
    err: unknown,
    _req: Request,
    res: Response<ApiErrorResponse>,
    _next: NextFunction
  ) => {
    const message =
      err instanceof Error ? err.message : 'Unexpected internal server error.';
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message,
      },
    });
  }
);

const httpServer = http.createServer(app);

// Attach Socket.IO with matching CORS configuration
export const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(
  httpServer,
  {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
    },
  }
);

export const roomManager = new RoomManager();
registerSocketHandlers(io, roomManager);

httpServer.listen(port, () => {
  console.log(
    `Chess backend listening on http://localhost:${port} (storage: json)`
  );
});

function shutdown(): void {
  roomManager.dispose();
  io.close(() => {
    httpServer.close(() => {
      process.exit(0);
    });
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
