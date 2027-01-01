/**
 * Browser Web Worker UCI wrapper for Stockfish lite-single WASM.
 *
 * Stockfish chess engine is licensed under GPL-3.0:
 * https://github.com/official-stockfish/Stockfish
 * https://github.com/nmrugg/stockfish.js
 */

import type { MoveInput, PromotionPiece } from '../types';

export const MIN_BOT_ELO = 100;
export const MAX_BOT_ELO = 2000;
export const BOT_ELO_STEP = 50;
export const DEFAULT_BOT_ELO = 1000;
export const UCI_NATIVE_ELO_MIN = 1320;

export interface EloSearchParams {
  elo: number;
  band: 'A' | 'B';
  useUciElo: boolean;
  uciLimitStrength: boolean;
  uciElo: number | null;
  skillLevel: number | null;
  multiPv: number;
  depth: number;
  movetimeMs: number;
}

export interface StockfishManifest {
  version: string;
  script: string;
  wasm: string;
}

interface PendingSearch {
  token: number;
  params: EloSearchParams;
  multiPvByDepth: Map<number, Map<number, string>>;
  resolve: (move: MoveInput | null) => void;
  reject: (error: Error) => void;
  timerId: number;
}

const INIT_TIMEOUT_MS = 15_000;
const IDLE_DRAIN_TIMEOUT_MS = 3_000;
const SEARCH_TIMEOUT_BUFFER_MS = 8_000;

/**
 * Clamps an Elo value to [100, 2000] and rounds to the nearest 50.
 */
export function clampBotElo(elo: number): number {
  if (!Number.isFinite(elo)) {
    return DEFAULT_BOT_ELO;
  }
  const clamped = Math.min(MAX_BOT_ELO, Math.max(MIN_BOT_ELO, elo));
  const steps = Math.round((clamped - MIN_BOT_ELO) / BOT_ELO_STEP);
  return Math.min(MAX_BOT_ELO, Math.max(MIN_BOT_ELO, MIN_BOT_ELO + steps * BOT_ELO_STEP));
}

function getBandASkillDepth(elo: number): number {
  if (elo <= 1450) return 12;
  if (elo <= 1600) return 13;
  if (elo <= 1750) return 14;
  if (elo <= 1900) return 15;
  return 16;
}

function getBandBSkillLevel(elo: number): number {
  if (elo <= 350) return 0;
  if (elo <= 650) return 1;
  if (elo <= 900) return 2;
  if (elo <= 1150) return 3;
  return 4;
}

function getBandBDepth(elo: number): number {
  if (elo <= 300) return 1;
  if (elo <= 550) return 2;
  if (elo <= 800) return 3;
  if (elo <= 1050) return 4;
  if (elo <= 1250) return 5;
  return 6;
}

function getBandBMultiPv(elo: number): number {
  if (elo <= 400) return 6;
  if (elo <= 700) return 5;
  if (elo <= 950) return 4;
  if (elo <= 1200) return 3;
  return 2;
}

/**
 * Returns calibrated two-band UCI search parameters for a target Elo rating:
 * - Band A (1320-2000): native Stockfish UCI_LimitStrength + UCI_Elo mode.
 * - Band B (100-1319): approachable low-skill + shallow-depth + MultiPV sampling mode.
 */
export function getEloSearchParams(elo: number): EloSearchParams {
  const normalized = Number.isFinite(elo)
    ? Math.min(MAX_BOT_ELO, Math.max(MIN_BOT_ELO, Math.round(elo)))
    : DEFAULT_BOT_ELO;

  if (normalized >= UCI_NATIVE_ELO_MIN) {
    const ratio = (normalized - UCI_NATIVE_ELO_MIN) / (MAX_BOT_ELO - UCI_NATIVE_ELO_MIN);
    const movetimeMs = Math.round(600 + ratio * 600);

    return {
      elo: normalized,
      band: 'A',
      useUciElo: true,
      uciLimitStrength: true,
      uciElo: normalized,
      skillLevel: null,
      multiPv: 1,
      depth: getBandASkillDepth(normalized),
      movetimeMs,
    };
  }

  const ratio = (normalized - MIN_BOT_ELO) / (UCI_NATIVE_ELO_MIN - 1 - MIN_BOT_ELO);
  const movetimeMs = Math.round(80 + ratio * (450 - 80));

  return {
    elo: normalized,
    band: 'B',
    useUciElo: false,
    uciLimitStrength: false,
    uciElo: null,
    skillLevel: getBandBSkillLevel(normalized),
    multiPv: getBandBMultiPv(normalized),
    depth: getBandBDepth(normalized),
    movetimeMs,
  };
}

/**
 * Parses a UCI move token (e.g. `e2e4`, `e7e8q`) into a MoveInput.
 */
export function parseUciMove(uciToken: string): MoveInput | null {
  const uci = uciToken.trim().toLowerCase();
  if (!uci || uci === '(none)' || uci === '0000') {
    return null;
  }

  const moveMatch = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!moveMatch) {
    return null;
  }

  const [, from, to, promo] = moveMatch;
  if (promo) {
    return {
      from,
      to,
      promotion: promo as PromotionPiece,
    };
  }

  return { from, to };
}

/**
 * Parses a UCI `bestmove` line (e.g. `bestmove e2e4`, `bestmove e7e8q ponder a7a6`)
 * into a structured move, returning `null` for `(none)` / `0000` or invalid lines.
 */
export function parseBestMove(line: string): MoveInput | null {
  const trimmed = line.trim();
  const match = /^bestmove\s+(\S+)/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return parseUciMove(match[1]);
}

function recordMultiPvInfo(
  line: string,
  multiPvByDepth: Map<number, Map<number, string>>,
): void {
  if (!line.startsWith('info ') || !line.includes(' multipv ') || !line.includes(' pv ')) {
    return;
  }

  const depthMatch = /\bdepth\s+(\d+)/.exec(line);
  const multiPvMatch = /\bmultipv\s+(\d+)/.exec(line);
  const pvMatch = /\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)\b/i.exec(line);

  if (!depthMatch || !multiPvMatch || !pvMatch) {
    return;
  }

  const depth = Number(depthMatch[1]);
  const multiPvIdx = Number(multiPvMatch[1]);
  const firstMoveUci = pvMatch[1].toLowerCase();

  if (!Number.isFinite(depth) || !Number.isFinite(multiPvIdx) || multiPvIdx < 1) {
    return;
  }

  let slots = multiPvByDepth.get(depth);
  if (!slots) {
    slots = new Map<number, string>();
    multiPvByDepth.set(depth, slots);
  }
  slots.set(multiPvIdx, firstMoveUci);
}

function pickBandBCandidate(
  multiPvByDepth: Map<number, Map<number, string>>,
  elo: number,
): MoveInput | null {
  if (multiPvByDepth.size === 0) {
    return null;
  }

  let maxSlotCount = 0;
  for (const slots of multiPvByDepth.values()) {
    if (slots.size > maxSlotCount) {
      maxSlotCount = slots.size;
    }
  }

  if (maxSlotCount === 0) {
    return null;
  }

  // Prefer the deepest completed depth that populated the full candidate list.
  const depthsDesc = [...multiPvByDepth.keys()].sort((a, b) => b - a);
  let chosenSlots: Map<number, string> | undefined;
  for (const depth of depthsDesc) {
    const slots = multiPvByDepth.get(depth);
    if (slots && slots.size >= maxSlotCount) {
      chosenSlots = slots;
      break;
    }
  }

  if (!chosenSlots) {
    chosenSlots = multiPvByDepth.get(depthsDesc[0]);
  }
  if (!chosenSlots || chosenSlots.size === 0) {
    return null;
  }

  const orderedMoves: MoveInput[] = [];
  const sortedIndices = [...chosenSlots.keys()].sort((a, b) => a - b);
  for (const idx of sortedIndices) {
    const uci = chosenSlots.get(idx);
    if (!uci) continue;
    const parsed = parseUciMove(uci);
    if (parsed) {
      orderedMoves.push(parsed);
    }
  }

  if (orderedMoves.length === 0) {
    return null;
  }
  if (orderedMoves.length === 1) {
    return orderedMoves[0];
  }

  const t = Math.min(
    1,
    Math.max(0, (elo - MIN_BOT_ELO) / (UCI_NATIVE_ELO_MIN - 1 - MIN_BOT_ELO)),
  );
  const decay = 0.15 + 1.85 * Math.pow(t, 1.35);
  const weights = orderedMoves.map((_, index) => Math.exp(-decay * index));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let roll = Math.random() * totalWeight;
  for (let i = 0; i < orderedMoves.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) {
      return orderedMoves[i];
    }
  }

  return orderedMoves[0];
}

/**
 * Stateful Web Worker client communicating with Stockfish via UCI.
 * Uses monotonically increasing generation tokens to discard stale searches cleanly.
 */
export class StockfishClient {
  private worker: Worker | null = null;
  private engineVersion: string | null = null;
  private disposed = false;
  private initialized = false;
  private initPromise: Promise<{ version: string }> | null = null;

  private generation = 0;
  private engineSearching = false;
  private pendingSearch: PendingSearch | null = null;
  private idleWaiters: Array<() => void> = [];
  private lineListeners = new Set<(line: string) => void>();

  /**
   * Loads `/stockfish/manifest.json`, spawns the Web Worker, and runs `uci` + `isready`.
   */
  init(): Promise<{ version: string }> {
    if (this.disposed) {
      return Promise.reject(new Error('Stockfish client has been disposed.'));
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.performInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  getVersion(): string | null {
    return this.engineVersion;
  }

  isReady(): boolean {
    return this.initialized && !this.disposed;
  }

  /**
   * Cancels any active search immediately by invalidating the generation token
   * and sending UCI `stop` if the worker is mid-search.
   */
  stop(): void {
    this.generation += 1;
    this.clearPendingSearchWithNull();

    if (this.engineSearching && this.worker) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // Ignore postMessage failure if worker is already terminating.
      }
    }
  }

  /**
   * Sends `ucinewgame` when resetting between matches.
   */
  newGame(): void {
    this.stop();
    if (this.worker && this.initialized && !this.disposed) {
      try {
        this.worker.postMessage('ucinewgame');
      } catch {
        // Ignore if worker is unavailable.
      }
    }
  }

  /**
   * Computes a move for the given FEN and Elo rating.
   * Returns `null` if cancelled/superseded or if the engine has no legal move.
   */
  async findBestMove(
    fen: string,
    elo: number,
    options?: { movetimeMs?: number },
  ): Promise<MoveInput | null> {
    if (this.disposed) {
      return null;
    }

    await this.init();
    if (this.disposed) {
      return null;
    }

    this.stop();
    const token = ++this.generation;

    if (this.engineSearching) {
      await this.waitForEngineIdle();
      if (this.disposed || token !== this.generation) {
        return null;
      }
    }

    const worker = this.worker;
    if (!worker || this.disposed || token !== this.generation) {
      return null;
    }

    const params = getEloSearchParams(elo);
    const movetimeMs = Math.max(50, options?.movetimeMs ?? params.movetimeMs);

    return new Promise<MoveInput | null>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (this.pendingSearch?.token === token) {
          this.pendingSearch = null;
          this.generation += 1;
          try {
            worker.postMessage('stop');
          } catch {
            // Ignore postMessage failure.
          }
          reject(new Error('Stockfish search timed out.'));
        }
      }, movetimeMs + SEARCH_TIMEOUT_BUFFER_MS);

      this.pendingSearch = {
        token,
        params,
        multiPvByDepth: new Map(),
        resolve,
        reject,
        timerId,
      };
      this.engineSearching = true;

      try {
        if (params.useUciElo) {
          worker.postMessage('setoption name UCI_LimitStrength value true');
          worker.postMessage(`setoption name UCI_Elo value ${params.uciElo}`);
          worker.postMessage('setoption name MultiPV value 1');
        } else {
          worker.postMessage('setoption name UCI_LimitStrength value false');
          worker.postMessage(`setoption name Skill Level value ${params.skillLevel}`);
          worker.postMessage(`setoption name MultiPV value ${params.multiPv}`);
        }
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go depth ${params.depth} movetime ${movetimeMs}`);
      } catch (err) {
        this.engineSearching = false;
        this.flushIdleWaiters();
        if (this.pendingSearch?.token === token) {
          window.clearTimeout(timerId);
          this.pendingSearch = null;
        }
        reject(
          err instanceof Error ? err : new Error('Failed to send command to Stockfish.'),
        );
      }
    });
  }

  /**
   * Terminates the worker and invalidates any pending promises.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.initialized = false;
    this.generation += 1;
    this.clearPendingSearchWithNull();
    this.engineSearching = false;
    this.flushIdleWaiters();
    this.lineListeners.clear();

    const worker = this.worker;
    this.worker = null;

    if (worker) {
      try {
        worker.postMessage('quit');
      } catch {
        // Ignore postMessage failure during teardown.
      }
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
  }

  private async performInit(): Promise<{ version: string }> {
    const manifestResponse = await fetch('/stockfish/manifest.json', {
      cache: 'no-store',
    });
    if (!manifestResponse.ok) {
      throw new Error(
        `Failed to load Stockfish manifest (HTTP ${manifestResponse.status}).`,
      );
    }

    const manifest = (await manifestResponse.json()) as Partial<StockfishManifest>;
    if (!manifest.script || !manifest.version || !manifest.wasm) {
      throw new Error('Invalid Stockfish manifest.json.');
    }

    if (this.disposed) {
      throw new Error('Stockfish client disposed before worker creation.');
    }

    const workerUrl = `/stockfish/${manifest.script}`;
    const worker = new Worker(workerUrl);
    this.worker = worker;
    this.engineVersion = manifest.version;

    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') {
        this.handleWorkerLine(event.data);
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      const message = event.message || 'Stockfish Web Worker encountered an error.';
      this.handleWorkerFailure(new Error(message));
    };

    worker.onmessageerror = () => {
      this.handleWorkerFailure(new Error('Stockfish Web Worker message error.'));
    };

    await this.waitForLine(
      'uciok',
      () => worker.postMessage('uci'),
      'Stockfish UCI handshake timed out.',
    );
    await this.waitForLine(
      'readyok',
      () => worker.postMessage('isready'),
      'Stockfish engine readiness timed out.',
    );

    if (this.disposed) {
      throw new Error('Stockfish client disposed during initialization.');
    }

    this.initialized = true;
    return { version: manifest.version };
  }

  private handleWorkerLine(rawLine: string): void {
    const line = rawLine.trim();
    if (!line) {
      return;
    }

    for (const listener of this.lineListeners) {
      listener(line);
    }

    if (
      this.pendingSearch &&
      !this.pendingSearch.params.useUciElo &&
      this.pendingSearch.token === this.generation &&
      line.startsWith('info ')
    ) {
      recordMultiPvInfo(line, this.pendingSearch.multiPvByDepth);
    }

    if (line.startsWith('bestmove')) {
      this.engineSearching = false;
      this.flushIdleWaiters();

      const pending = this.pendingSearch;
      if (!pending) {
        return;
      }

      this.pendingSearch = null;
      window.clearTimeout(pending.timerId);

      if (this.disposed || pending.token !== this.generation) {
        pending.resolve(null);
        return;
      }

      if (!pending.params.useUciElo) {
        const sampled = pickBandBCandidate(
          pending.multiPvByDepth,
          pending.params.elo,
        );
        if (sampled) {
          pending.resolve(sampled);
          return;
        }
      }

      pending.resolve(parseBestMove(line));
    }
  }

  private handleWorkerFailure(error: Error): void {
    this.engineSearching = false;
    this.flushIdleWaiters();

    const pending = this.pendingSearch;
    if (pending) {
      this.pendingSearch = null;
      window.clearTimeout(pending.timerId);
      pending.reject(error);
    }
  }

  private clearPendingSearchWithNull(): void {
    const pending = this.pendingSearch;
    if (!pending) {
      return;
    }
    this.pendingSearch = null;
    window.clearTimeout(pending.timerId);
    pending.resolve(null);
  }

  private waitForLine(
    expectedPrefix: string,
    sendCommand: () => void,
    timeoutMessage: string,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.disposed || !this.worker) {
        reject(new Error('Stockfish worker is unavailable.'));
        return;
      }

      let settled = false;
      const cleanup = () => {
        this.lineListeners.delete(onLine);
        window.clearTimeout(timerId);
      };

      const onLine = (line: string) => {
        if (line === expectedPrefix || line.startsWith(`${expectedPrefix} `)) {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        }
      };

      const timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(timeoutMessage));
      }, INIT_TIMEOUT_MS);

      this.lineListeners.add(onLine);

      try {
        sendCommand();
      } catch (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(timeoutMessage));
      }
    });
  }

  private waitForEngineIdle(): Promise<void> {
    if (!this.engineSearching) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timerId);
        resolve();
      };

      const timerId = window.setTimeout(() => {
        this.engineSearching = false;
        this.idleWaiters = this.idleWaiters.filter((fn) => fn !== finish);
        finish();
      }, IDLE_DRAIN_TIMEOUT_MS);

      this.idleWaiters.push(finish);
    });
  }

  private flushIdleWaiters(): void {
    if (this.idleWaiters.length === 0) {
      return;
    }
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }
}
