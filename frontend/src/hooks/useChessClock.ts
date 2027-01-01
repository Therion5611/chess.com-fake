import { useCallback, useEffect, useRef, useState } from 'react';
import type { Color, SideTimeControl, TimeControl } from '../types';

export type { SideTimeControl };

export interface LocalClockConfig {
  mode: 'unlimited' | 'preset' | 'custom';
  label: string;
  white: SideTimeControl;
  black: SideTimeControl;
}

export interface TimeControlGroup {
  category: 'No Clock' | 'Bullet' | 'Blitz' | 'Rapid';
  presets: TimeControl[];
}

export const UNLIMITED_TIME_CONTROL: TimeControl = {
  initialMs: 0,
  incrementMs: 0,
  label: 'Unlimited',
};

export const TIME_CONTROL_GROUPS: TimeControlGroup[] = [
  {
    category: 'No Clock',
    presets: [UNLIMITED_TIME_CONTROL],
  },
  {
    category: 'Bullet',
    presets: [
      { initialMs: 60_000, incrementMs: 0, label: '1+0' },
      { initialMs: 60_000, incrementMs: 1_000, label: '1+1' },
      { initialMs: 120_000, incrementMs: 1_000, label: '2+1' },
    ],
  },
  {
    category: 'Blitz',
    presets: [
      { initialMs: 180_000, incrementMs: 0, label: '3+0' },
      { initialMs: 180_000, incrementMs: 2_000, label: '3+2' },
      { initialMs: 300_000, incrementMs: 0, label: '5+0' },
    ],
  },
  {
    category: 'Rapid',
    presets: [
      { initialMs: 600_000, incrementMs: 0, label: '10+0' },
      { initialMs: 900_000, incrementMs: 10_000, label: '15+10' },
    ],
  },
];

export function createSymmetricClockConfig(
  tc: TimeControl,
  mode: 'unlimited' | 'preset' = tc.initialMs <= 0 ? 'unlimited' : 'preset',
): LocalClockConfig {
  return {
    mode,
    label: tc.label,
    white: {
      initialMs: tc.initialMs,
      incrementMs: tc.incrementMs,
    },
    black: {
      initialMs: tc.initialMs,
      incrementMs: tc.incrementMs,
    },
  };
}

export function isSymmetricClockConfig(config: LocalClockConfig): boolean {
  return (
    config.white.initialMs === config.black.initialMs &&
    config.white.incrementMs === config.black.incrementMs
  );
}

export function isUnlimitedClockConfig(config: LocalClockConfig): boolean {
  return config.white.initialMs <= 0 && config.black.initialMs <= 0;
}

export function toContractTimeControl(config: LocalClockConfig): TimeControl {
  if (isUnlimitedClockConfig(config)) {
    return {
      initialMs: 0,
      incrementMs: 0,
      label: 'Unlimited',
    };
  }

  if (isSymmetricClockConfig(config)) {
    return {
      initialMs: config.white.initialMs,
      incrementMs: config.white.incrementMs,
      label: config.label,
    };
  }

  return {
    initialMs: config.white.initialMs,
    incrementMs: config.white.incrementMs,
    label: config.label,
    white: { ...config.white },
    black: { ...config.black },
  };
}

export function fromContractTimeControl(tc: TimeControl): LocalClockConfig {
  const white: SideTimeControl = tc.white
    ? { initialMs: tc.white.initialMs, incrementMs: tc.white.incrementMs }
    : { initialMs: tc.initialMs, incrementMs: tc.incrementMs };
  const black: SideTimeControl = tc.black
    ? { initialMs: tc.black.initialMs, incrementMs: tc.black.incrementMs }
    : { initialMs: tc.initialMs, incrementMs: tc.incrementMs };

  if (white.initialMs <= 0 && black.initialMs <= 0) {
    return {
      mode: 'unlimited',
      label: tc.label || 'Unlimited',
      white: { initialMs: 0, incrementMs: 0 },
      black: { initialMs: 0, incrementMs: 0 },
    };
  }

  const isAsymmetric =
    white.initialMs !== black.initialMs || white.incrementMs !== black.incrementMs;

  return {
    mode: isAsymmetric ? 'custom' : 'preset',
    label: tc.label,
    white,
    black,
  };
}

export const DEFAULT_TIME_CONTROL: TimeControl = UNLIMITED_TIME_CONTROL;
export const DEFAULT_CLOCK_CONFIG: LocalClockConfig = createSymmetricClockConfig(
  UNLIMITED_TIME_CONTROL,
  'unlimited',
);

export interface ClockSnapshot {
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
  running: boolean;
}

export type PrepareMoveResult =
  | { ok: true; snapshot: ClockSnapshot; now: number }
  | { ok: false; flaggedColor: Color };

interface UseChessClockOptions {
  initialConfig: LocalClockConfig;
  onTimeout: (flaggedColor: Color) => void;
}

export interface UseChessClockResult {
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
  running: boolean;
  flaggedColor: Color | null;
  prepareMove: (expectedTurn: Color) => PrepareMoveResult;
  commitMove: (
    movedColor: Color,
    preMoveSnapshot: ClockSnapshot,
    moveTimestamp: number,
    gameEnded: boolean,
  ) => void;
  pauseClock: () => void;
  restoreSnapshot: (snapshot: ClockSnapshot) => void;
  resetClock: (nextConfig: LocalClockConfig) => void;
}

export function createInitialClockSnapshot(config: LocalClockConfig): ClockSnapshot {
  return {
    whiteMs: config.white.initialMs,
    blackMs: config.black.initialMs,
    activeColor: null,
    running: false,
  };
}

/**
 * Drift-free local chess clock with asymmetric White/Black support and 100ms ticker.
 */
export function useChessClock({
  initialConfig,
  onTimeout,
}: UseChessClockOptions): UseChessClockResult {
  const clockConfigRef = useRef<LocalClockConfig>(initialConfig);
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  const stateRef = useRef<ClockSnapshot>(createInitialClockSnapshot(initialConfig));
  const lastTickRef = useRef<number | null>(null);

  const [clockState, setClockState] = useState<ClockSnapshot>(stateRef.current);
  const [flaggedColor, setFlaggedColor] = useState<Color | null>(null);

  const applyClockState = useCallback((next: ClockSnapshot, nextFlagged: Color | null) => {
    stateRef.current = next;
    setClockState(next);
    setFlaggedColor(nextFlagged);
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const current = stateRef.current;
      if (
        isUnlimitedClockConfig(clockConfigRef.current) ||
        !current.running ||
        current.activeColor === null ||
        lastTickRef.current === null
      ) {
        return;
      }

      const now = performance.now();
      const elapsed = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;

      const active = current.activeColor;
      const prevRemaining = active === 'w' ? current.whiteMs : current.blackMs;
      const nextRemaining = Math.max(0, prevRemaining - elapsed);

      if (nextRemaining <= 0) {
        lastTickRef.current = null;
        const flaggedState: ClockSnapshot = {
          whiteMs: active === 'w' ? 0 : current.whiteMs,
          blackMs: active === 'b' ? 0 : current.blackMs,
          activeColor: null,
          running: false,
        };
        applyClockState(flaggedState, active);
        onTimeoutRef.current(active);
        return;
      }

      const updatedState: ClockSnapshot = {
        ...current,
        whiteMs: active === 'w' ? nextRemaining : current.whiteMs,
        blackMs: active === 'b' ? nextRemaining : current.blackMs,
      };
      stateRef.current = updatedState;
      setClockState(updatedState);
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [applyClockState]);

  const prepareMove = useCallback(
    (expectedTurn: Color): PrepareMoveResult => {
      const now = performance.now();
      const current = stateRef.current;

      if (isUnlimitedClockConfig(clockConfigRef.current)) {
        return {
          ok: true,
          snapshot: { ...current },
          now,
        };
      }

      if (
        current.running &&
        current.activeColor === expectedTurn &&
        lastTickRef.current !== null
      ) {
        const elapsed = Math.max(0, now - lastTickRef.current);
        const currentRemaining =
          expectedTurn === 'w' ? current.whiteMs : current.blackMs;
        const remaining = currentRemaining - elapsed;

        if (remaining <= 0) {
          lastTickRef.current = null;
          const flaggedState: ClockSnapshot = {
            whiteMs: expectedTurn === 'w' ? 0 : current.whiteMs,
            blackMs: expectedTurn === 'b' ? 0 : current.blackMs,
            activeColor: null,
            running: false,
          };
          applyClockState(flaggedState, expectedTurn);
          return { ok: false, flaggedColor: expectedTurn };
        }

        return {
          ok: true,
          snapshot: {
            whiteMs: expectedTurn === 'w' ? remaining : current.whiteMs,
            blackMs: expectedTurn === 'b' ? remaining : current.blackMs,
            activeColor: current.activeColor,
            running: current.running,
          },
          now,
        };
      }

      return {
        ok: true,
        snapshot: { ...current },
        now,
      };
    },
    [applyClockState],
  );

  const commitMove = useCallback(
    (
      movedColor: Color,
      preMoveSnapshot: ClockSnapshot,
      moveTimestamp: number,
      gameEnded: boolean,
    ) => {
      const config = clockConfigRef.current;
      if (isUnlimitedClockConfig(config)) {
        lastTickRef.current = null;
        applyClockState(
          {
            whiteMs: 0,
            blackMs: 0,
            activeColor: null,
            running: false,
          },
          null,
        );
        return;
      }

      const sideIncrement =
        movedColor === 'w' ? config.white.incrementMs : config.black.incrementMs;
      const increment = gameEnded ? 0 : sideIncrement;
      const whiteMs =
        movedColor === 'w'
          ? preMoveSnapshot.whiteMs + increment
          : preMoveSnapshot.whiteMs;
      const blackMs =
        movedColor === 'b'
          ? preMoveSnapshot.blackMs + increment
          : preMoveSnapshot.blackMs;

      if (gameEnded) {
        lastTickRef.current = null;
        applyClockState(
          {
            whiteMs,
            blackMs,
            activeColor: null,
            running: false,
          },
          null,
        );
        return;
      }

      const nextTurn: Color = movedColor === 'w' ? 'b' : 'w';
      lastTickRef.current = moveTimestamp;
      applyClockState(
        {
          whiteMs,
          blackMs,
          activeColor: nextTurn,
          running: true,
        },
        null,
      );
    },
    [applyClockState],
  );

  const pauseClock = useCallback(() => {
    const current = stateRef.current;
    if (!current.running) {
      lastTickRef.current = null;
      return;
    }

    let whiteMs = current.whiteMs;
    let blackMs = current.blackMs;
    if (
      !isUnlimitedClockConfig(clockConfigRef.current) &&
      current.activeColor !== null &&
      lastTickRef.current !== null
    ) {
      const elapsed = Math.max(0, performance.now() - lastTickRef.current);
      if (current.activeColor === 'w') {
        whiteMs = Math.max(0, whiteMs - elapsed);
      } else {
        blackMs = Math.max(0, blackMs - elapsed);
      }
    }

    lastTickRef.current = null;
    applyClockState(
      {
        whiteMs,
        blackMs,
        activeColor: null,
        running: false,
      },
      null,
    );
  }, [applyClockState]);

  const restoreSnapshot = useCallback(
    (snapshot: ClockSnapshot) => {
      lastTickRef.current = snapshot.running ? performance.now() : null;
      applyClockState({ ...snapshot }, null);
    },
    [applyClockState],
  );

  const resetClock = useCallback(
    (nextConfig: LocalClockConfig) => {
      clockConfigRef.current = nextConfig;
      lastTickRef.current = null;
      applyClockState(createInitialClockSnapshot(nextConfig), null);
    },
    [applyClockState],
  );

  return {
    whiteMs: clockState.whiteMs,
    blackMs: clockState.blackMs,
    activeColor: clockState.activeColor,
    running: clockState.running,
    flaggedColor,
    prepareMove,
    commitMove,
    pauseClock,
    restoreSnapshot,
    resetClock,
  };
}
