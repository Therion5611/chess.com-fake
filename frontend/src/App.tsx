import { useState } from 'react';
import { BotGameView, LocalGameView, OnlineGameView } from './components';
import { useSoundMuted } from './services/soundService';

type ActiveMode = 'local' | 'bot' | 'online';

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
  const { muted, toggleMuted } = useSoundMuted();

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

        <div className="sidebar-footer">
          <button
            type="button"
            className={`sound-toggle-btn ${muted ? 'is-muted' : ''}`}
            onClick={toggleMuted}
            aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
            aria-pressed={muted}
          >
            {muted ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="22" y1="9" x2="16" y2="15" />
                <line x1="16" y1="9" x2="22" y2="15" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
        </div>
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
