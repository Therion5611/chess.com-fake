import type { Server as SocketIOServer, Socket } from 'socket.io';
import type { RoomManager } from '../rooms/roomManager.js';
import type {
  AckCallback,
  ApiError,
  ClientToServerEvents,
  ServerToClientEvents,
} from '../types/index.js';

type TypedServer = SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

function sendAckOk<T>(ack: AckCallback<T> | undefined, data: T): void {
  if (typeof ack === 'function') {
    ack({ ok: true, data });
  }
}

function sendError<T>(
  socket: TypedSocket,
  ack: AckCallback<T> | undefined,
  error: ApiError
): void {
  if (typeof ack === 'function') {
    ack({ ok: false, error });
  } else {
    socket.emit('room:error', error);
  }
}

function toInternalError(err: unknown): ApiError {
  return {
    code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : 'Unexpected server error.',
  };
}

/**
 * Registers authoritative Socket.IO event handlers and wires RoomManager
 * background callbacks (clock sync, timeout, disconnect forfeit).
 */
export function registerSocketHandlers(
  io: TypedServer,
  roomManager: RoomManager
): void {
  roomManager.setCallbacks({
    onClockSync: (roomCode, clock) => {
      io.to(roomCode).emit('game:clock:sync', clock);
    },
    onGameOver: (roomCode, gameOver) => {
      io.to(roomCode).emit('game:over', gameOver);
    },
    onRoomState: (roomCode, snapshot) => {
      io.to(roomCode).emit('room:state', snapshot);
    },
    onPlayerConnection: (roomCode, payload) => {
      io.to(roomCode).emit('player:connection', payload);
    },
  });

  io.on('connection', (socket: TypedSocket) => {
    socket.on('room:create', (payload, ack) => {
      try {
        const result = roomManager.createRoom(socket.id, payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        void socket.join(result.data.room.roomCode);
        sendAckOk(ack, result.data);
        io.to(result.data.room.roomCode).emit('room:state', result.data.room);
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('room:join', (payload, ack) => {
      try {
        const result = roomManager.joinRoom(socket.id, payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        const { room, assignedColor, rejoined } = result.data;
        void socket.join(room.roomCode);
        sendAckOk(ack, { room, assignedColor });

        if (rejoined) {
          socket.to(room.roomCode).emit('player:connection', {
            color: assignedColor,
            connected: true,
          });
        }
        io.to(room.roomCode).emit('room:state', room);
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('room:leave', (payload, ack) => {
      try {
        const result = roomManager.leaveRoom(payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        void socket.leave(result.data.roomCode);
        sendAckOk(ack, {});

        if (result.data.gameOver) {
          io.to(result.data.roomCode).emit('game:over', result.data.gameOver);
        }
        if (result.data.roomSnapshot) {
          io.to(result.data.roomCode).emit('room:state', result.data.roomSnapshot);
        }
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('game:move', (payload, ack) => {
      try {
        const result = roomManager.makeMove(payload);
        if (!result.ok) {
          if (result.roomCode && result.timedOutGameOver) {
            io.to(result.roomCode).emit('game:over', result.timedOutGameOver);
            if (result.roomSnapshot) {
              io.to(result.roomCode).emit('room:state', result.roomSnapshot);
            }
          }
          sendError(socket, ack, result.error);
          return;
        }

        const { roomCode, move, fen, pgn, turn, clock, gameOver, roomSnapshot } =
          result.data;
        sendAckOk(ack, { move, fen, clock });
        io.to(roomCode).emit('game:moved', { move, fen, pgn, turn, clock });

        if (gameOver) {
          io.to(roomCode).emit('game:over', gameOver);
          if (roomSnapshot) {
            io.to(roomCode).emit('room:state', roomSnapshot);
          }
        }
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('game:resign', (payload, ack) => {
      try {
        const result = roomManager.resign(payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        sendAckOk(ack, {});
        io.to(result.data.roomCode).emit('game:over', result.data.gameOver);
        io.to(result.data.roomCode).emit('room:state', result.data.roomSnapshot);
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('game:draw:offer', (payload, ack) => {
      try {
        const result = roomManager.offerDraw(payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        sendAckOk(ack, {});
        io.to(result.data.roomCode).emit('game:draw:offered', {
          from: result.data.from,
        });
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('game:draw:respond', (payload, ack) => {
      try {
        const result = roomManager.respondDraw(payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        sendAckOk(ack, {});
        if (result.data.accepted) {
          io.to(result.data.roomCode).emit('game:over', result.data.gameOver);
          io.to(result.data.roomCode).emit('room:state', result.data.roomSnapshot);
        } else {
          io.to(result.data.roomCode).emit('game:draw:declined', {
            by: result.data.by,
          });
        }
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('game:rematch:request', (payload, ack) => {
      try {
        const result = roomManager.requestRematch(payload);
        if (!result.ok) {
          sendError(socket, ack, result.error);
          return;
        }

        sendAckOk(ack, { room: result.data.room });
        if (result.data.rematched) {
          io.to(result.data.roomCode).emit('room:state', result.data.room);
        }
      } catch (err) {
        sendError(socket, ack, toInternalError(err));
      }
    });

    socket.on('disconnect', () => {
      roomManager.handleSocketDisconnect(socket.id);
    });
  });
}
