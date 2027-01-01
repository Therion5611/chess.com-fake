import type { Color, GameResult } from '../types';
import { Clock } from './Clock';

interface PlayerBarProps {
  color: Color;
  playerName?: string;
  isTurn: boolean;
  isThinking?: boolean;
  statusBadge?: string | null;
  isFinished: boolean;
  result: GameResult;
  remainingMs: number;
  isUnlimited: boolean;
  isClockActive: boolean;
  isClockRunning: boolean;
  isFlagged: boolean;
}

/**
 * Displays player identity, minimal inline status pill (bot/connection), and timed clock.
 */
export function PlayerBar({
  color,
  playerName,
  isTurn,
  isThinking = false,
  statusBadge = null,
  isFinished,
  result,
  remainingMs,
  isUnlimited,
  isClockActive,
  isClockRunning,
  isFlagged,
}: PlayerBarProps) {
  const label = playerName ?? (color === 'w' ? 'White' : 'Black');
  const isWinner =
    isFinished && ((color === 'w' && result === '1-0') || (color === 'b' && result === '0-1'));
  const isDraw = isFinished && result === '1/2-1/2';
  const activeStatusText = statusBadge ?? (isThinking ? 'Thinking...' : null);
  const showStatusBadge = !isFinished && Boolean(activeStatusText);
  const shouldRenderClock = !isUnlimited;

  return (
    <div className={`player-bar ${isTurn && !isFinished ? 'is-active' : ''}`}>
      <div className="player-identity">
        <div
          className={`player-avatar ${color === 'w' ? 'avatar-white' : 'avatar-black'}`}
          aria-hidden="true"
        >
          {color === 'w' ? '\u2654' : '\u265A'}
        </div>
        <div className="player-meta">
          <div className="player-name-row">
            <span className="player-name">{label}</span>
            {showStatusBadge && (
              <span className="thinking-pill" aria-live="polite">
                <span className="thinking-spinner" aria-hidden="true" />
                {activeStatusText}
              </span>
            )}
            {isWinner && <span className="result-badge win">Winner</span>}
            {isDraw && <span className="result-badge draw">Draw</span>}
          </div>
        </div>
      </div>

      {shouldRenderClock && (
        <Clock
          color={color}
          remainingMs={remainingMs}
          isUnlimited={false}
          isActive={isClockActive}
          isRunning={isClockRunning}
          isFinished={isFinished}
          isFlagged={isFlagged}
        />
      )}
    </div>
  );
}
