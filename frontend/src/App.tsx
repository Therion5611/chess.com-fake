import { useCallback, useEffect, useState } from 'react';
import { checkHealth } from './services/apiClient';
import type { HealthResponse } from './types';

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  data: HealthResponse | null;
  errorMessage: string | null;
}

interface MilestoneSection {
  id: string;
  milestone: string;
  title: string;
  description: string;
}

const UPCOMING_MODES: MilestoneSection[] = [
  {
    id: 'local',
    milestone: 'MS1 · Local',
    title: 'Local 2-Player Hotseat',
    description:
      'Play on one screen with legal-move highlights, promotion picker, board flip, move list, and local clocks.',
  },
  {
    id: 'bot',
    milestone: 'MS3 · Bot',
    title: 'Play vs Bot (Stockfish)',
    description:
      'Challenge an in-browser Stockfish WASM worker across Easy, Medium, and Hard difficulty presets.',
  },
  {
    id: 'online',
    milestone: 'MS4 · Online',
    title: 'Online Room Multiplayer',
    description:
      'Create or join 6-character rooms over Socket.IO with server-authoritative rules and synced clocks.',
  },
  {
    id: 'replay',
    milestone: 'MS5 · Replay',
    title: 'Saved Games & Replay',
    description:
      'Browse persisted games, step forward or backward through moves, and inspect full PGN records.',
  },
];

export function App() {
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    data: null,
    errorMessage: null,
  });

  const loadHealth = useCallback(async (signal?: AbortSignal) => {
    setHealth((prev) => ({
      ...prev,
      status: 'loading',
      errorMessage: null,
    }));

    try {
      const data = await checkHealth(signal);
      if (signal?.aborted) return;
      setHealth({
        status: 'ok',
        data,
        errorMessage: null,
      });
    } catch (err) {
      if (signal?.aborted) return;
      const message =
        err instanceof Error ? err.message : 'Unable to reach backend health endpoint.';
      setHealth({
        status: 'error',
        data: null,
        errorMessage: message,
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHealth(controller.signal);
    return () => controller.abort();
  }, [loadHealth]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">
            &#9822;
          </div>
          <div>
            <h1 className="brand-title">Chess Clone</h1>
            <p className="brand-subtitle">
              Local hotseat, Stockfish bot, online rooms &amp; game replay
            </p>
          </div>
        </div>
      </header>

      <section className="health-card" aria-live="polite">
        <div className="health-info">
          <div className="health-title-row">
            <span className={`status-dot ${health.status}`} aria-hidden="true" />
            <span>
              Backend Status:{' '}
              {health.status === 'loading'
                ? 'Checking...'
                : health.status === 'ok'
                  ? 'Connected'
                  : 'Offline'}
            </span>
          </div>
          <div className="health-meta">
            {health.status === 'loading' && 'Querying GET /api/health...'}
            {health.status === 'ok' && health.data && (
              <>
                Storage: <strong>{health.data.storage}</strong> &middot; Checked at{' '}
                {new Date(health.data.timestamp).toLocaleTimeString()}
              </>
            )}
            {health.status === 'error' && (
              <>Backend unreachable ({health.errorMessage}). Start backend on port 3001.</>
            )}
          </div>
        </div>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadHealth()}
          disabled={health.status === 'loading'}
        >
          {health.status === 'loading' ? 'Checking...' : 'Check Health'}
        </button>
      </section>

      <main>
        <h2 className="section-heading">Upcoming Game Modes</h2>
        <div className="mode-grid">
          {UPCOMING_MODES.map((mode) => (
            <article key={mode.id} className="mode-card">
              <span className="mode-badge">{mode.milestone}</span>
              <h3 className="mode-title">{mode.title}</h3>
              <p className="mode-desc">{mode.description}</p>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}

export default App;
