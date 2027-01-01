import { useCallback, useEffect, useState } from 'react';
import { BotGameView, LocalGameView, OnlineGameView } from './components';
import { checkHealth } from './services/apiClient';
import type { HealthResponse } from './types';

type ActiveMode = 'local' | 'bot' | 'online';

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  data: HealthResponse | null;
  errorMessage: string | null;
}

interface NavItem {
  id: ActiveMode | 'replay';
  label: string;
  soon?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'local', label: 'Play Local' },
  { id: 'bot', label: 'Bot' },
  { id: 'online', label: 'Online' },
  { id: 'replay', label: 'Replay', soon: true },
];

export function App() {
  const [activeMode, setActiveMode] = useState<ActiveMode>('local');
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
      const message = err instanceof Error ? err.message : 'Offline';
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
    <div className="app-layout">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-icon" aria-hidden="true">
              &#9822;
            </div>
            <div className="brand-text">
              <h1 className="brand-title">Chess Clone</h1>
              <span className="brand-tag">
                {activeMode === 'online'
                  ? 'MS4 · Online'
                  : activeMode === 'bot'
                    ? 'MS3 · vs Bot'
                    : 'MS2 · Local'}
              </span>
            </div>
          </div>

          <nav className="nav-list">
            {NAV_ITEMS.map((item) => {
              const isSelected = item.id === activeMode;
              const isDisabled = Boolean(item.soon);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${isSelected ? 'is-active' : ''}`}
                  disabled={isDisabled}
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => {
                    if (
                      item.id === 'local' ||
                      item.id === 'bot' ||
                      item.id === 'online'
                    ) {
                      setActiveMode(item.id);
                    }
                  }}
                >
                  <span>{item.label}</span>
                  {item.soon && <span className="soon-pill">Soon</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          className="health-badge"
          onClick={() => void loadHealth()}
          disabled={health.status === 'loading'}
          title={
            health.status === 'ok' && health.data
              ? `Connected (${health.data.storage}) — click to refresh`
              : health.errorMessage ?? 'Checking backend health'
          }
        >
          <span className={`status-dot ${health.status}`} aria-hidden="true" />
          <span className="health-badge-text">
            {health.status === 'loading'
              ? 'API: Checking...'
              : health.status === 'ok' && health.data
                ? `API: ${health.data.storage}`
                : 'API: Offline'}
          </span>
        </button>
      </aside>

      {activeMode === 'online' ? (
        <OnlineGameView />
      ) : activeMode === 'bot' ? (
        <BotGameView />
      ) : (
        <LocalGameView />
      )}
    </div>
  );
}

export default App;
