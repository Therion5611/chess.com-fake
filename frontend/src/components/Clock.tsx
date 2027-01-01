import type { Color } from '../types';

interface ClockProps {
  color: Color;
  remainingMs: number;
  isUnlimited: boolean;
  isActive: boolean;
  isRunning: boolean;
  isFinished: boolean;
  isFlagged: boolean;
}

const LOW_TIME_THRESHOLD_MS = 10_000;

export function formatClockMs(ms: number): string {
  if (ms <= 0) {
    return '0:00.0';
  }

  if (ms < LOW_TIME_THRESHOLD_MS) {
    const tenths = Math.max(1, Math.floor(ms / 100));
    const secs = Math.floor(tenths / 10);
    const dec = tenths % 10;
    return `0:${String(secs).padStart(2, '0')}.${dec}`;
  }

  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Player clock display supporting unlimited mode, MM:SS, sub-10s tenths, and flag-fall state.
 */
export function Clock({
  color,
  remainingMs,
  isUnlimited,
  isActive,
  isRunning,
  isFinished,
  isFlagged,
}: ClockProps) {
  const playerLabel = color === 'w' ? 'White' : 'Black';

  if (isUnlimited) {
    return (
      <div className="clock-slot is-unlimited" aria-label={`${playerLabel} clock: Unlimited`}>
        <span className="clock-digits" aria-hidden="true">
          &infin;
        </span>
        <span className="clock-note">Unlimited</span>
      </div>
    );
  }

  const clampedMs = Math.max(0, remainingMs);
  const formatted = formatClockMs(clampedMs);
  const isTimedOut = isFlagged || clampedMs <= 0;
  const isLowTime = !isTimedOut && clampedMs < LOW_TIME_THRESHOLD_MS;
  const isTicking = isActive && isRunning && !isFinished && !isTimedOut;

  const classNames = ['clock-slot'];
  if (isTimedOut) {
    classNames.push('is-flagged');
  } else {
    if (isActive && !isFinished) {
      classNames.push('is-active');
    }
    if (isLowTime) {
      classNames.push('is-low-time');
      if (isTicking) {
        classNames.push('is-pulsing');
      }
    }
  }

  const statusNote = isTimedOut
    ? 'Time Out'
    : isTicking
      ? 'Running'
      : isActive && !isFinished
        ? 'Ready'
        : 'Paused';

  return (
    <div
      className={classNames.join(' ')}
      aria-label={`${playerLabel} clock: ${formatted}`}
    >
      <span className="clock-digits">{formatted}</span>
      <span className="clock-note">{statusNote}</span>
    </div>
  );
}
