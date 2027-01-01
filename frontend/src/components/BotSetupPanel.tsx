import type { EngineStatus } from '../hooks/useStockfish';
import type { Color } from '../types';
import {
  BOT_ELO_STEP,
  MAX_BOT_ELO,
  MIN_BOT_ELO,
} from '../workers/stockfishService';

export type BotColorChoice = Color | 'random';

interface BotSetupPanelProps {
  colorChoice: BotColorChoice;
  elo: number;
  canChangeSetup: boolean;
  engineStatus: EngineStatus;
  onSelectColor: (choice: BotColorChoice) => void;
  onSelectElo: (elo: number) => void;
  onRetryEngine: () => void;
}

const COLOR_OPTIONS: Array<{ id: BotColorChoice; label: string }> = [
  { id: 'w', label: 'White' },
  { id: 'b', label: 'Black' },
  { id: 'random', label: 'Random' },
];

/**
 * Bot configuration card: side selection, Elo slider (100-2000), and error retry.
 */
export function BotSetupPanel({
  colorChoice,
  elo,
  canChangeSetup,
  engineStatus,
  onSelectColor,
  onSelectElo,
  onRetryEngine,
}: BotSetupPanelProps) {
  const isLocked = !canChangeSetup;

  return (
    <section className="panel-card bot-setup-card" aria-label="Bot settings">
      <div className="panel-card-header">
        <h2 className="panel-card-title">Play vs Bot</h2>
      </div>

      <div className="bot-setup-group">
        <span className="bot-setup-label">Your Side</span>
        <div className="bot-choice-row">
          {COLOR_OPTIONS.map((opt) => {
            const isSelected = colorChoice === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                className={`preset-pill ${isSelected ? 'is-selected' : ''}`}
                disabled={isLocked}
                aria-pressed={isSelected}
                onClick={() => onSelectColor(opt.id)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="bot-setup-group">
        <div className="bot-elo-header">
          <label className="bot-setup-label" htmlFor="bot-elo-slider">
            Bot Strength
          </label>
          <span className="bot-elo-value">Elo: {elo}</span>
        </div>
        <input
          id="bot-elo-slider"
          type="range"
          className="bot-elo-slider"
          min={MIN_BOT_ELO}
          max={MAX_BOT_ELO}
          step={BOT_ELO_STEP}
          value={elo}
          disabled={isLocked}
          onChange={(event) => onSelectElo(Number(event.target.value))}
        />
        <div className="bot-elo-scale" aria-hidden="true">
          <span>{MIN_BOT_ELO}</span>
          <span>{MAX_BOT_ELO}</span>
        </div>
      </div>

      {engineStatus === 'error' && (
        <div className="bot-error-alert" role="alert">
          <span>Could not load bot opponent. Please retry.</span>
          <button
            type="button"
            className="bot-retry-btn"
            onClick={onRetryEngine}
          >
            Retry
          </button>
        </div>
      )}
    </section>
  );
}
