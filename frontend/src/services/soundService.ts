import { useCallback, useSyncExternalStore } from 'react';
import type { Color, EndReason, GameResult } from '../types';

export type SoundCue =
  | 'move-self'
  | 'move-opponent'
  | 'capture'
  | 'castle'
  | 'move-check'
  | 'promote'
  | 'game-start'
  | 'game-end'
  | 'game-draw'
  | 'game-lose'
  | 'tenseconds'
  | 'draw-offer'
  | 'decline';

export interface PlayMoveSoundParams {
  san: string;
  uci?: string;
  flags?: string;
  isCheck?: boolean;
  isCheckmate?: boolean;
  isOpponentMove?: boolean;
  /** Used on checkmate: true -> game-end, false -> game-lose, undefined -> game-end (Local). */
  playerWon?: boolean;
}

export interface PlayGameEndSoundParams {
  result: GameResult;
  endReason?: EndReason | null;
  humanColor: Color | null;
}

const SOUND_MUTE_STORAGE_KEY = 'chess-clone:sound:muted';
const CHECKMATE_END_DELAY_MS = 135;

const ALL_SOUND_CUES: readonly SoundCue[] = [
  'move-self',
  'move-opponent',
  'capture',
  'castle',
  'move-check',
  'promote',
  'game-start',
  'game-end',
  'game-draw',
  'game-lose',
  'tenseconds',
  'draw-offer',
  'decline',
];

const DRAW_REASONS = new Set<EndReason>([
  'stalemate',
  'threefold_repetition',
  'insufficient_material',
  'fifty_move_rule',
  'draw_agreement',
]);

interface WindowWithWebkitAudio extends Window {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

const decodedBuffers = new Map<SoundCue, AudioBuffer>();
const bufferLoadPromises = new Map<SoundCue, Promise<AudioBuffer | null>>();
const missingCues = new Set<SoundCue>();
const activeAudioElements = new Set<HTMLAudioElement>();
const muteListeners = new Set<() => void>();

const UNLOCK_EVENTS = [
  'pointerdown',
  'mousedown',
  'touchstart',
  'keydown',
  'click',
] as const;

let audioContext: AudioContext | null = null;
let preloaded = false;
let unlockListenersAttached = false;
let pendingEndTimer: number | null = null;
let mutedState = readMutedFromStorage();

function readMutedFromStorage(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(SOUND_MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeMutedToStorage(muted: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(SOUND_MUTE_STORAGE_KEY, String(muted));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  if (audioContext) {
    return audioContext;
  }

  const win = window as WindowWithWebkitAudio;
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }

  try {
    audioContext = new AudioCtx();
    return audioContext;
  } catch {
    return null;
  }
}

function removeUnlockListeners(): void {
  if (!unlockListenersAttached || typeof window === 'undefined') {
    return;
  }
  unlockListenersAttached = false;
  for (const eventName of UNLOCK_EVENTS) {
    window.removeEventListener(eventName, handleUserGestureUnlock, true);
  }
}

function handleUserGestureUnlock(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    removeUnlockListeners();
    return;
  }

  if (ctx.state === 'running') {
    removeUnlockListeners();
    return;
  }

  void ctx
    .resume()
    .then(() => {
      if (ctx.state === 'running') {
        removeUnlockListeners();
      }
    })
    .catch(() => undefined);
}

function ensureUnlockListeners(): void {
  if (unlockListenersAttached || typeof window === 'undefined') {
    return;
  }
  unlockListenersAttached = true;
  for (const eventName of UNLOCK_EVENTS) {
    window.addEventListener(eventName, handleUserGestureUnlock, {
      capture: true,
      passive: true,
    });
  }
}

function loadAudioBuffer(cue: SoundCue, ctx: AudioContext): Promise<AudioBuffer | null> {
  const cached = decodedBuffers.get(cue);
  if (cached) {
    return Promise.resolve(cached);
  }
  if (missingCues.has(cue)) {
    return Promise.resolve(null);
  }

  const inFlight = bufferLoadPromises.get(cue);
  if (inFlight) {
    return inFlight;
  }

  const promise = fetch(`/sounds/${cue}.mp3`)
    .then(async (response) => {
      if (!response.ok) {
        if (response.status === 404 || response.status === 410) {
          missingCues.add(cue);
        }
        return null;
      }
      const arrayBuffer = await response.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      decodedBuffers.set(cue, decoded);
      return decoded;
    })
    .catch(() => null)
    .finally(() => {
      bufferLoadPromises.delete(cue);
    });

  bufferLoadPromises.set(cue, promise);
  return promise;
}

function ensurePreloaded(): void {
  if (typeof window === 'undefined') {
    return;
  }
  ensureUnlockListeners();

  if (preloaded) {
    return;
  }
  preloaded = true;

  const ctx = getAudioContext();
  if (!ctx || typeof fetch === 'undefined') {
    return;
  }

  for (const cue of ALL_SOUND_CUES) {
    void loadAudioBuffer(cue, ctx);
  }
}

ensurePreloaded();

export function isMuted(): boolean {
  return mutedState;
}

export function setMuted(muted: boolean): void {
  if (mutedState === muted) {
    return;
  }
  mutedState = muted;
  writeMutedToStorage(muted);
  if (muted) {
    cancelPendingGameEndSound();
    for (const element of activeAudioElements) {
      try {
        element.pause();
      } catch {
        // Ignore pause errors on detached audio elements.
      }
    }
    activeAudioElements.clear();
  }
  for (const listener of muteListeners) {
    listener();
  }
}

export function toggleMuted(): boolean {
  const next = !mutedState;
  setMuted(next);
  return next;
}

export function subscribeMute(listener: () => void): () => void {
  muteListeners.add(listener);
  return () => {
    muteListeners.delete(listener);
  };
}

export function useSoundMuted(): { muted: boolean; toggleMuted: () => void } {
  const muted = useSyncExternalStore(subscribeMute, isMuted, () => false);
  const toggle = useCallback(() => {
    toggleMuted();
  }, []);
  return { muted, toggleMuted: toggle };
}

export function cancelPendingGameEndSound(): void {
  if (pendingEndTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingEndTimer);
    pendingEndTimer = null;
  }
}

function playDecodedBuffer(ctx: AudioContext, buffer: AudioBuffer): void {
  if (mutedState) {
    return;
  }
  try {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // Ignore playback errors cleanly.
  }
}

function playViaHtmlAudio(cue: SoundCue): void {
  if (mutedState || typeof Audio === 'undefined' || missingCues.has(cue)) {
    return;
  }

  try {
    const element = new Audio(`/sounds/${cue}.mp3`);
    element.preload = 'auto';
    activeAudioElements.add(element);

    const cleanup = () => {
      activeAudioElements.delete(element);
    };

    element.addEventListener('ended', cleanup, { once: true });
    element.addEventListener('error', cleanup, { once: true });

    const playPromise = element.play();
    if (playPromise !== undefined) {
      playPromise.catch(cleanup);
    }
  } catch {
    // Never surface audio playback errors to UI or console.
  }
}

export function playSound(cue: SoundCue): void {
  if (cue === 'game-start') {
    cancelPendingGameEndSound();
  }

  if (mutedState || typeof window === 'undefined' || missingCues.has(cue)) {
    return;
  }

  ensurePreloaded();

  const ctx = getAudioContext();
  if (ctx) {
    const buffer = decodedBuffers.get(cue);
    if (buffer) {
      if (ctx.state === 'running') {
        playDecodedBuffer(ctx, buffer);
        return;
      }

      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            removeUnlockListeners();
            playDecodedBuffer(ctx, buffer);
          } else {
            playViaHtmlAudio(cue);
          }
        })
        .catch(() => {
          playViaHtmlAudio(cue);
        });
      return;
    }

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            removeUnlockListeners();
          }
        })
        .catch(() => undefined);
    }
    void loadAudioBuffer(cue, ctx);
  }

  playViaHtmlAudio(cue);
}

/**
 * Plays the appropriate move sound by priority:
 * checkmate -> check -> castle -> promote -> capture -> move-self / move-opponent.
 * Returns true when a delayed checkmate ending cue was scheduled.
 */
export function playMoveSound({
  san,
  uci,
  flags,
  isCheck = false,
  isCheckmate = false,
  isOpponentMove = false,
  playerWon,
}: PlayMoveSoundParams): boolean {
  if (isCheckmate) {
    playSound('move-check');
    cancelPendingGameEndSound();
    if (typeof window !== 'undefined') {
      const endCue: SoundCue = playerWon === false ? 'game-lose' : 'game-end';
      pendingEndTimer = window.setTimeout(() => {
        pendingEndTimer = null;
        playSound(endCue);
      }, CHECKMATE_END_DELAY_MS);
    }
    return true;
  }

  if (isCheck) {
    playSound('move-check');
    return false;
  }

  const isCastle =
    san.startsWith('O-O') ||
    Boolean(flags && (flags.includes('k') || flags.includes('q')));
  if (isCastle) {
    playSound('castle');
    return false;
  }

  const isPromote =
    san.includes('=') ||
    (uci !== undefined && uci.length === 5) ||
    Boolean(flags && flags.includes('p'));
  if (isPromote) {
    playSound('promote');
    return false;
  }

  const isCapture =
    san.includes('x') ||
    Boolean(flags && (flags.includes('c') || flags.includes('e')));
  if (isCapture) {
    playSound('capture');
    return false;
  }

  playSound(isOpponentMove ? 'move-opponent' : 'move-self');
  return false;
}

export function playGameEndSound({
  result,
  endReason = null,
  humanColor,
}: PlayGameEndSoundParams): void {
  if (result === '1/2-1/2' || (endReason !== null && DRAW_REASONS.has(endReason))) {
    playSound('game-draw');
    return;
  }

  if (result !== '1-0' && result !== '0-1') {
    return;
  }

  if (humanColor === null) {
    playSound('game-end');
    return;
  }

  const humanWon =
    (humanColor === 'w' && result === '1-0') ||
    (humanColor === 'b' && result === '0-1');
  playSound(humanWon ? 'game-end' : 'game-lose');
}
