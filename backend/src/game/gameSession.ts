import { Chess, type Move as ChessJsMove } from 'chess.js';
import type {
  ClockState,
  Color,
  CreateGameRequest,
  EndReason,
  GameOverPayload,
  GameResult,
  MoveInput,
  MoveRecord,
  SideTimeControl,
  TimeControl,
} from '../types/index.js';

export function resolveSideTimeControl(tc: TimeControl, color: Color): SideTimeControl {
  const side = color === 'w' ? tc.white : tc.black;
  return side
    ? { initialMs: side.initialMs, incrementMs: side.incrementMs }
    : { initialMs: tc.initialMs, incrementMs: tc.incrementMs };
}

export function isUnlimitedTimeControl(tc: TimeControl): boolean {
  return (
    resolveSideTimeControl(tc, 'w').initialMs <= 0 &&
    resolveSideTimeControl(tc, 'b').initialMs <= 0
  );
}

export interface MakeMoveSuccess {
  ok: true;
  move: MoveRecord;
  fen: string;
  pgn: string;
  turn: Color;
  clock: ClockState;
  gameOver: GameOverPayload | null;
}

export interface MakeMoveFailure {
  ok: false;
  code: 'INVALID_MOVE' | 'GAME_ALREADY_OVER' | 'NOT_YOUR_TURN' | 'VALIDATION_ERROR';
  message: string;
  timedOut?: boolean;
  gameOver?: GameOverPayload;
}

export type MakeMoveResult = MakeMoveSuccess | MakeMoveFailure;

/**
 * Checks whether `color` lacks sufficient mating material on the current board.
 * King alone, King + single Bishop, or King + single Knight cannot force mate.
 */
export function hasInsufficientMatingMaterial(game: Chess, color: Color): boolean {
  try {
    const board = game.board();
    const nonKingPieces: string[] = [];

    for (const row of board) {
      for (const square of row) {
        if (!square || square.color !== color) {
          continue;
        }
        if (square.type !== 'k') {
          nonKingPieces.push(square.type);
        }
      }
    }

    if (nonKingPieces.length === 0) {
      return true;
    }

    if (nonKingPieces.length === 1) {
      const piece = nonKingPieces[0];
      return piece === 'b' || piece === 'n';
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Server-authoritative chess game state and UTC timestamp clock.
 * All chess.js calls are wrapped in try/catch to handle invalid inputs safely.
 */
export class GameSession {
  private chess: Chess;
  private history: MoveRecord[] = [];
  private readonly timeControl: TimeControl;

  private whiteMs: number;
  private blackMs: number;
  private activeColor: Color | null = null;
  private running = false;
  private lastTickAtMs: number | null = null;

  private result: GameResult = '*';
  private endReason: EndReason | null = null;
  private drawOfferFrom: Color | null = null;
  private savedGameId: string | null = null;

  constructor(timeControl: TimeControl) {
    this.timeControl = {
      initialMs: timeControl.initialMs,
      incrementMs: timeControl.incrementMs,
      label: timeControl.label,
      ...(timeControl.white ? { white: { ...timeControl.white } } : {}),
      ...(timeControl.black ? { black: { ...timeControl.black } } : {}),
    };
    this.chess = new Chess();
    if (this.isTimed()) {
      this.whiteMs = resolveSideTimeControl(this.timeControl, 'w').initialMs;
      this.blackMs = resolveSideTimeControl(this.timeControl, 'b').initialMs;
    } else {
      this.whiteMs = 0;
      this.blackMs = 0;
    }
  }

  public isTimed(): boolean {
    return !isUnlimitedTimeControl(this.timeControl);
  }

  public isRunning(): boolean {
    return this.running;
  }

  public isFinished(): boolean {
    return this.endReason !== null;
  }

  public getTimeControl(): TimeControl {
    return {
      initialMs: this.timeControl.initialMs,
      incrementMs: this.timeControl.incrementMs,
      label: this.timeControl.label,
      ...(this.timeControl.white ? { white: { ...this.timeControl.white } } : {}),
      ...(this.timeControl.black ? { black: { ...this.timeControl.black } } : {}),
    };
  }

  public getTurn(): Color {
    try {
      return this.chess.turn();
    } catch {
      return 'w';
    }
  }

  public getFen(): string {
    try {
      return this.chess.fen();
    } catch {
      return '';
    }
  }

  public getPgn(): string {
    try {
      return this.chess.pgn();
    } catch {
      return '';
    }
  }

  public getHistory(): MoveRecord[] {
    return this.history.map((m) => ({ ...m }));
  }

  public getResult(): GameResult {
    return this.result;
  }

  public getEndReason(): EndReason | null {
    return this.endReason;
  }

  public getDrawOfferFrom(): Color | null {
    return this.drawOfferFrom;
  }

  public getSavedGameId(): string | null {
    return this.savedGameId;
  }

  public setSavedGameId(id: string | null): void {
    this.savedGameId = id;
  }

  /**
   * Returns a non-mutating live snapshot of the clock at `now`.
   */
  public getClockState(now: number = Date.now()): ClockState {
    let whiteMs = this.whiteMs;
    let blackMs = this.blackMs;

    if (this.running && this.isTimed() && this.activeColor !== null && this.lastTickAtMs !== null) {
      const elapsed = Math.max(0, now - this.lastTickAtMs);
      if (this.activeColor === 'w') {
        whiteMs = Math.max(0, whiteMs - elapsed);
      } else {
        blackMs = Math.max(0, blackMs - elapsed);
      }
    }

    return {
      whiteMs,
      blackMs,
      activeColor: this.activeColor,
      running: this.running,
      serverNowMs: now,
    };
  }

  /**
   * Checks whether the currently active player has run out of time at `now`.
   * Transitions the game to finished (`timeout`) if expired.
   */
  public checkTimeout(now: number = Date.now()): boolean {
    if (
      this.isFinished() ||
      !this.running ||
      !this.isTimed() ||
      this.activeColor === null ||
      this.lastTickAtMs === null
    ) {
      return false;
    }

    const elapsed = Math.max(0, now - this.lastTickAtMs);
    const currentMs = this.activeColor === 'w' ? this.whiteMs : this.blackMs;
    if (currentMs - elapsed > 0) {
      return false;
    }

    this.finishByTimeout(this.activeColor);
    return true;
  }

  /**
   * Validates turn, clock timeout, and move legality on the server.
   */
  public makeMove(playerColor: Color, moveInput: MoveInput, now: number = Date.now()): MakeMoveResult {
    if (this.isFinished()) {
      return {
        ok: false,
        code: 'GAME_ALREADY_OVER',
        message: 'Game is already finished.',
      };
    }

    const currentTurn = this.getTurn();
    if (playerColor !== currentTurn) {
      return {
        ok: false,
        code: 'NOT_YOUR_TURN',
        message: 'It is not your turn.',
      };
    }

    // Check timeout before applying the move so an expired clock cannot play
    if (this.checkTimeout(now)) {
      return {
        ok: false,
        code: 'GAME_ALREADY_OVER',
        message: 'Time expired before the move was received.',
        timedOut: true,
        gameOver: this.buildGameOverPayload(now),
      };
    }

    // Compute remaining time without mutating clock yet in case chess.move() fails
    let remainingAfterElapsed = playerColor === 'w' ? this.whiteMs : this.blackMs;
    if (this.running && this.isTimed() && this.lastTickAtMs !== null) {
      const elapsed = Math.max(0, now - this.lastTickAtMs);
      remainingAfterElapsed = remainingAfterElapsed - elapsed;
    }

    const movePayload: { from: string; to: string; promotion?: string } = {
      from: moveInput.from,
      to: moveInput.to,
    };
    if (moveInput.promotion !== undefined) {
      movePayload.promotion = moveInput.promotion;
    }

    let applied: ChessJsMove;
    try {
      applied = this.chess.move(movePayload);
    } catch {
      return {
        ok: false,
        code: 'INVALID_MOVE',
        message: 'Illegal chess move.',
      };
    }

    // Commit move record (fullmove number equals floor(ply / 2) + 1 before push)
    const moveNumber = Math.floor(this.history.length / 2) + 1;
    const fenAfter = this.getFen();
    const record: MoveRecord = {
      moveNumber,
      color: playerColor,
      san: applied.san,
      uci: `${applied.from}${applied.to}${applied.promotion ?? ''}`,
      fenAfter,
      timestampMs: now,
    };
    this.history.push(record);

    // Making a move clears any pending draw offer from the opponent
    this.drawOfferFrom = null;

    // Evaluate board ending conditions
    const naturalEnd = this.detectBoardEnding(playerColor);

    if (naturalEnd) {
      if (this.isTimed() && this.running) {
        this.setClockMs(playerColor, Math.max(0, remainingAfterElapsed));
      }
      this.result = naturalEnd.result;
      this.endReason = naturalEnd.endReason;
      this.stopClock();
    } else if (this.isTimed()) {
      // Apply the moving side's increment on every legal move (including White's move 1)
      const incrementMs = resolveSideTimeControl(this.timeControl, playerColor).incrementMs;
      const updatedMs = Math.max(0, remainingAfterElapsed) + incrementMs;
      this.setClockMs(playerColor, updatedMs);
      this.running = true;
      this.activeColor = this.getTurn();
      this.lastTickAtMs = now;
    }

    const clock = this.getClockState(now);
    const gameOver = this.isFinished() ? this.buildGameOverPayload(now) : null;

    return {
      ok: true,
      move: { ...record },
      fen: fenAfter,
      pgn: this.getPgn(),
      turn: this.getTurn(),
      clock,
      gameOver,
    };
  }

  public offerDraw(color: Color): void {
    if (this.isFinished()) {
      return;
    }
    this.drawOfferFrom = color;
  }

  public declineDraw(): void {
    this.drawOfferFrom = null;
  }

  public acceptDraw(now: number = Date.now()): GameOverPayload {
    this.syncClockBeforeStop(now);
    this.result = '1/2-1/2';
    this.endReason = 'draw_agreement';
    this.drawOfferFrom = null;
    this.stopClock();
    return this.buildGameOverPayload(now);
  }

  public resign(loserColor: Color, now: number = Date.now()): GameOverPayload {
    this.syncClockBeforeStop(now);
    this.result = loserColor === 'w' ? '0-1' : '1-0';
    this.endReason = 'resignation';
    this.drawOfferFrom = null;
    this.stopClock();
    return this.buildGameOverPayload(now);
  }

  public abandon(loserColor: Color, now: number = Date.now()): GameOverPayload {
    this.syncClockBeforeStop(now);
    this.result = loserColor === 'w' ? '0-1' : '1-0';
    this.endReason = 'abandoned';
    this.drawOfferFrom = null;
    this.stopClock();
    return this.buildGameOverPayload(now);
  }

  public resetForRematch(): void {
    this.chess = new Chess();
    this.history = [];
    if (this.isTimed()) {
      this.whiteMs = resolveSideTimeControl(this.timeControl, 'w').initialMs;
      this.blackMs = resolveSideTimeControl(this.timeControl, 'b').initialMs;
    } else {
      this.whiteMs = 0;
      this.blackMs = 0;
    }
    this.activeColor = null;
    this.running = false;
    this.lastTickAtMs = null;
    this.result = '*';
    this.endReason = null;
    this.drawOfferFrom = null;
    this.savedGameId = null;
  }

  public buildGameOverPayload(now: number = Date.now()): GameOverPayload {
    return {
      result: this.result,
      endReason: this.endReason ?? 'abandoned',
      fen: this.getFen(),
      pgn: this.getPgn(),
      clock: this.getClockState(now),
      savedGameId: this.savedGameId,
    };
  }

  /**
   * Builds a persistence-ready payload for MS5 GameRepository auto-save.
   */
  public buildFinishedGamePayload(whiteName: string, blackName: string): CreateGameRequest {
    return {
      mode: 'online',
      whiteName,
      blackName,
      result: this.result,
      endReason: this.endReason,
      timeControl: this.getTimeControl(),
      pgn: this.getPgn(),
      finalFen: this.getFen(),
      moves: this.getHistory(),
    };
  }

  private finishByTimeout(timedOutColor: Color): void {
    this.setClockMs(timedOutColor, 0);
    const opponent: Color = timedOutColor === 'w' ? 'b' : 'w';

    // FIDE/chess.com rule: timeout vs insufficient mating material is a draw
    if (hasInsufficientMatingMaterial(this.chess, opponent)) {
      this.result = '1/2-1/2';
    } else {
      this.result = opponent === 'w' ? '1-0' : '0-1';
    }

    this.endReason = 'timeout';
    this.drawOfferFrom = null;
    this.stopClock();
  }

  private detectBoardEnding(
    moverColor: Color
  ): { result: GameResult; endReason: EndReason } | null {
    try {
      if (this.chess.isCheckmate()) {
        return {
          result: moverColor === 'w' ? '1-0' : '0-1',
          endReason: 'checkmate',
        };
      }
      if (this.chess.isStalemate()) {
        return { result: '1/2-1/2', endReason: 'stalemate' };
      }
      if (this.chess.isInsufficientMaterial()) {
        return { result: '1/2-1/2', endReason: 'insufficient_material' };
      }
      if (this.chess.isThreefoldRepetition()) {
        return { result: '1/2-1/2', endReason: 'threefold_repetition' };
      }
      if (this.chess.isDrawByFiftyMoves() || this.chess.isDraw()) {
        return { result: '1/2-1/2', endReason: 'fifty_move_rule' };
      }
      return null;
    } catch {
      return null;
    }
  }

  private syncClockBeforeStop(now: number): void {
    if (!this.running || !this.isTimed() || this.activeColor === null || this.lastTickAtMs === null) {
      return;
    }
    const elapsed = Math.max(0, now - this.lastTickAtMs);
    const current = this.activeColor === 'w' ? this.whiteMs : this.blackMs;
    this.setClockMs(this.activeColor, Math.max(0, current - elapsed));
  }

  private setClockMs(color: Color, value: number): void {
    if (color === 'w') {
      this.whiteMs = value;
    } else {
      this.blackMs = value;
    }
  }

  private stopClock(): void {
    this.running = false;
    this.activeColor = null;
    this.lastTickAtMs = null;
  }
}
