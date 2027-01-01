import { io, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  ClientToServerEvents,
  ServerToClientEvents,
} from '../types';

export type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const SOCKET_URL = configuredApiUrl
  ? configuredApiUrl.replace(/\/$/, '')
  : import.meta.env.DEV
    ? undefined
    : 'http://localhost:3001';

let socketInstance: TypedSocket | null = null;

/**
 * Returns the shared typed Socket.IO client, connecting via Vite proxy in dev
 * or VITE_API_URL when configured.
 */
export function getSocket(): TypedSocket {
  if (!socketInstance) {
    socketInstance = io(SOCKET_URL, {
      path: '/socket.io',
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });
  } else if (socketInstance.disconnected) {
    socketInstance.connect();
  }

  return socketInstance;
}

/**
 * Disconnects and clears the shared Socket.IO client instance.
 */
export function disconnectSocket(): void {
  if (!socketInstance) {
    return;
  }
  socketInstance.disconnect();
  socketInstance = null;
}

/**
 * Emits a typed client-to-server event and awaits its AckResponse with a safe timeout fallback.
 */
export function emitWithAck<E extends keyof ClientToServerEvents, T>(
  event: E,
  payload: Parameters<ClientToServerEvents[E]>[0],
  timeoutMs = 8000,
): Promise<AckResponse<T>> {
  const socket = getSocket();

  return new Promise<AckResponse<T>>((resolve) => {
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Server request timed out. Please check your connection.',
        },
      });
    }, timeoutMs);

    const rawEmit = socket.emit as (
      ev: E,
      data: Parameters<ClientToServerEvents[E]>[0],
      ack: (res: AckResponse<T>) => void,
    ) => void;

    rawEmit.call(socket, event, payload, (response?: AckResponse<T>) => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timer);

      if (!response || typeof response !== 'object' || !('ok' in response)) {
        resolve({
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Received an invalid response from the server.',
          },
        });
        return;
      }

      resolve(response);
    });
  });
}
