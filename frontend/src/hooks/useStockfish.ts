import { useCallback, useEffect, useRef, useState } from 'react';
import type { MoveInput } from '../types';
import { StockfishClient } from '../workers/stockfishService';

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'thinking' | 'error';

interface UseStockfishOptions {
  enabled: boolean;
}

export interface UseStockfishResult {
  status: EngineStatus;
  isInitialized: boolean;
  engineVersion: string | null;
  errorMessage: string | null;
  requestMove: (
    fen: string,
    elo: number,
    options?: { movetimeMs?: number },
  ) => Promise<MoveInput | null>;
  stopSearch: () => void;
  newEngineGame: () => void;
  retryInit: () => void;
}

/**
 * Manages a StockfishClient Web Worker lifecycle cleanly across React 19 StrictMode
 * and mode switches. Terminates the worker immediately when disabled or unmounted.
 */
export function useStockfish({ enabled }: UseStockfishOptions): UseStockfishResult {
  const clientRef = useRef<StockfishClient | null>(null);
  const searchTokenRef = useRef(0);

  const [initNonce, setInitNonce] = useState(0);
  const [status, setStatus] = useState<EngineStatus>(enabled ? 'loading' : 'idle');
  const [isInitialized, setIsInitialized] = useState(false);
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      clientRef.current?.dispose();
      clientRef.current = null;
      searchTokenRef.current += 1;
      setStatus('idle');
      setIsInitialized(false);
      setEngineVersion(null);
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    const client = new StockfishClient();
    clientRef.current = client;

    setStatus('loading');
    setIsInitialized(false);
    setErrorMessage(null);

    void client
      .init()
      .then(({ version }) => {
        if (cancelled) {
          return;
        }
        setEngineVersion(version);
        setIsInitialized(true);
        setStatus('ready');
        setErrorMessage(null);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to initialize Stockfish.';
        setIsInitialized(false);
        setStatus('error');
        setErrorMessage(message);
      });

    return () => {
      cancelled = true;
      searchTokenRef.current += 1;
      client.dispose();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [enabled, initNonce]);

  const stopSearch = useCallback(() => {
    searchTokenRef.current += 1;
    clientRef.current?.stop();
    setStatus((prev) => (prev === 'thinking' ? 'ready' : prev));
  }, []);

  const newEngineGame = useCallback(() => {
    searchTokenRef.current += 1;
    clientRef.current?.newGame();
    setStatus((prev) => (prev === 'thinking' ? 'ready' : prev));
  }, []);

  const requestMove = useCallback(
    async (
      fen: string,
      elo: number,
      options?: { movetimeMs?: number },
    ): Promise<MoveInput | null> => {
      const client = clientRef.current;
      if (!client || !client.isReady()) {
        return null;
      }

      const token = ++searchTokenRef.current;
      setStatus('thinking');
      setErrorMessage(null);

      try {
        const move = await client.findBestMove(fen, elo, options);
        if (token === searchTokenRef.current && clientRef.current === client) {
          setStatus('ready');
        }
        return move;
      } catch (err) {
        if (token === searchTokenRef.current && clientRef.current === client) {
          const message =
            err instanceof Error ? err.message : 'Stockfish failed to find a move.';
          setStatus('error');
          setErrorMessage(message);
        }
        return null;
      }
    },
    [],
  );

  const retryInit = useCallback(() => {
    if (!enabled) {
      return;
    }
    setInitNonce((n) => n + 1);
  }, [enabled]);

  return {
    status,
    isInitialized,
    engineVersion,
    errorMessage,
    requestMove,
    stopSearch,
    newEngineGame,
    retryInit,
  };
}
