import { useCallback, useEffect, useRef, useState } from 'react';
import type { BotColorChoice } from '../components/BotSetupPanel';
import {
  cancelPendingGameEndSound,
  playGameEndSound,
  playMoveSound,
  playSound,
} from '../services/soundService';
import type { Color } from '../types';
import {
  DEFAULT_BOT_ELO,
  clampBotElo,
  getEloSearchParams,
} from '../workers/stockfishService';
import { isUnlimitedClockConfig, type LocalClockConfig } from './useChessClock';
import { useLocalGame, type UseLocalGameResult } from './useLocalGame';
import { useStockfish, type UseStockfishResult } from './useStockfish';

export type BotGamePhase = 'setup' | 'playing' | 'finished';

function resolveColorChoice(choice: BotColorChoice): Color {
  if (choice === 'random') {
    return Math.random() < 0.5 ? 'w' : 'b';
  }
  return choice;
}

export interface UseBotGameResult {
  game: UseLocalGameResult;
  engine: UseStockfishResult;
  phase: BotGamePhase;
  humanColor: Color;
  botColor: Color;
  selectedColorChoice: BotColorChoice;
  selectedElo: number;
  activeElo: number;
  botDisplayName: string;
  humanDisplayName: string;
  canChangeSetup: boolean;
  isBoardLocked: boolean;
  isBotThinking: boolean;
  botStatusBadge: string | null;
  selectColorChoice: (choice: BotColorChoice) => void;
  selectElo: (elo: number) => void;
  startGame: () => void;
  resetBotGame: () => void;
}

/**
 * Coordinates a local chess game against Stockfish lite-single WASM.
 * Enforces an explicit setup phase before starting, one-shot Random resolution,
 * low-time movetime capping, 2-ply undo, and immediate search cancellation on reset.
 */
export function useBotGame(): UseBotGameResult {
  const [phase, setPhase] = useState<BotGamePhase>('setup');
  const [selectedColorChoice, setSelectedColorChoice] = useState<BotColorChoice>('w');
  const [activeHumanColor, setActiveHumanColor] = useState<Color>('w');
  const [selectedElo, setSelectedElo] = useState<number>(DEFAULT_BOT_ELO);
  const [activeElo, setActiveElo] = useState<number>(DEFAULT_BOT_ELO);
  const [gameId, setGameId] = useState(1);

  const activeHumanColorRef = useRef<Color>(activeHumanColor);
  activeHumanColorRef.current = activeHumanColor;
  const gameStartPlayedRef = useRef(false);
  const gameEndPlayedRef = useRef(false);
  const tenSecondsPlayedRef = useRef(false);

  const engine = useStockfish({ enabled: true });

  const botColor: Color = activeHumanColor === 'w' ? 'b' : 'w';

  const stopSearchRef = useRef(engine.stopSearch);
  stopSearchRef.current = engine.stopSearch;

  const isSetupBoardLocked = phase === 'setup' && selectedColorChoice !== 'w';

  useEffect(() => {
    return () => {
      cancelPendingGameEndSound();
    };
  }, []);

  const game = useLocalGame({
    boardLocked:
      phase === 'finished' ||
      isSetupBoardLocked ||
      engine.status === 'thinking',
    allowedColor: activeHumanColor,
    undoPlies: 2,
    initialOrientation: 'white',
    onBeforeUndo: () => stopSearchRef.current(),
    onAfterUndo: ({ whiteMs, blackMs }) => {
      const human = activeHumanColorRef.current;
      const humanMs = human === 'w' ? whiteMs : blackMs;
      if (humanMs >= 10_000) {
        tenSecondsPlayedRef.current = false;
      }
    },
    onBeforeReset: () => stopSearchRef.current(),
    onMoveCommitted: ({
      move,
      flags,
      isCheck,
      isCheckmate,
      status,
      result,
      endReason,
    }) => {
      if (!gameStartPlayedRef.current) {
        gameStartPlayedRef.current = true;
        playSound('game-start');
      }

      const human = activeHumanColorRef.current;
      const isOpponentMove = move.color !== human;
      const playerWon = isCheckmate ? move.color === human : undefined;
      const scheduledEnd = playMoveSound({
        san: move.san,
        uci: move.uci,
        flags,
        isCheck,
        isCheckmate,
        isOpponentMove,
        playerWon,
      });

      if (scheduledEnd) {
        gameEndPlayedRef.current = true;
      } else if (status === 'finished' && !gameEndPlayedRef.current) {
        gameEndPlayedRef.current = true;
        playGameEndSound({ result, endReason, humanColor: human });
      }
    },
    onGameTimeout: ({ result, endReason }) => {
      if (!gameEndPlayedRef.current) {
        gameEndPlayedRef.current = true;
        playGameEndSound({
          result,
          endReason,
          humanColor: activeHumanColorRef.current,
        });
      }
    },
    onGameFinished: () => {
      stopSearchRef.current();
      setPhase('finished');
    },
  });

  // Transition setup -> playing automatically if human plays White's first move directly.
  useEffect(() => {
    if (phase === 'setup' && game.history.length > 0) {
      setActiveHumanColor('w');
      setActiveElo(selectedElo);
      setPhase(game.status === 'finished' ? 'finished' : 'playing');
    }
  }, [game.history.length, game.status, phase, selectedElo]);

  useEffect(() => {
    if (game.status === 'finished' && phase !== 'finished') {
      setPhase('finished');
    }
  }, [game.status, phase]);

  const isActiveUnlimited = isUnlimitedClockConfig(game.clock.activeClockConfig);
  useEffect(() => {
    if (
      phase !== 'playing' ||
      game.status === 'finished' ||
      isActiveUnlimited ||
      !game.clock.running ||
      game.clock.activeColor !== activeHumanColor
    ) {
      return;
    }

    const humanRemainingMs =
      activeHumanColor === 'w' ? game.clock.whiteMs : game.clock.blackMs;
    if (!tenSecondsPlayedRef.current && humanRemainingMs > 0 && humanRemainingMs < 10_000) {
      tenSecondsPlayedRef.current = true;
      playSound('tenseconds');
    }
  }, [
    activeHumanColor,
    game.clock.activeColor,
    game.clock.blackMs,
    game.clock.running,
    game.clock.whiteMs,
    game.status,
    isActiveUnlimited,
    phase,
  ]);

  const isBotTurn =
    phase === 'playing' && game.status !== 'finished' && game.turn === botColor;
  const isBotThinking = isBotTurn && engine.status === 'thinking';
  const isBotStarting =
    isBotTurn && !engine.isInitialized && engine.status !== 'error';
  const botStatusBadge = isBotThinking
    ? 'Thinking...'
    : isBotStarting
      ? 'Starting...'
      : null;

  const isBoardLocked =
    phase === 'finished' ||
    isSetupBoardLocked ||
    isBotTurn ||
    engine.status === 'thinking';

  const canUndoBot =
    phase === 'playing' &&
    game.status !== 'finished' &&
    game.turn === activeHumanColor &&
    game.history.length >= 2 &&
    engine.status !== 'thinking';

  const undoBotMove = useCallback(() => {
    if (!canUndoBot) {
      return;
    }
    game.undoMove();
  }, [canUndoBot, game]);

  const canChangeSetup = phase === 'setup';

  const selectBotClockConfig = useCallback(
    (config: LocalClockConfig) => {
      if (phase !== 'setup') {
        return;
      }
      game.selectClockConfig(config);
    },
    [game, phase],
  );

  // Keep latest clock values in a ref so the bot search effect does not cancel on 100ms ticks.
  const clockSnapshotRef = useRef({
    whiteMs: game.clock.whiteMs,
    blackMs: game.clock.blackMs,
    isUnlimited: isUnlimitedClockConfig(game.clock.activeClockConfig),
  });
  clockSnapshotRef.current = {
    whiteMs: game.clock.whiteMs,
    blackMs: game.clock.blackMs,
    isUnlimited: isUnlimitedClockConfig(game.clock.activeClockConfig),
  };

  const applyExternalMoveRef = useRef(game.applyExternalMove);
  applyExternalMoveRef.current = game.applyExternalMove;

  const requestMoveRef = useRef(engine.requestMove);
  requestMoveRef.current = engine.requestMove;

  // Trigger Stockfish only during active play on the bot's turn once initialized.
  useEffect(() => {
    if (
      phase !== 'playing' ||
      game.status === 'finished' ||
      game.turn !== botColor ||
      !engine.isInitialized
    ) {
      return;
    }

    const { whiteMs, blackMs, isUnlimited } = clockSnapshotRef.current;
    const botRemainingMs = botColor === 'w' ? whiteMs : blackMs;
    if (!isUnlimited && botRemainingMs <= 0) {
      return;
    }

    const baseMovetimeMs = getEloSearchParams(activeElo).movetimeMs;
    const movetimeMs =
      !isUnlimited && botRemainingMs < baseMovetimeMs * 2
        ? Math.max(50, Math.floor(botRemainingMs * 0.45))
        : baseMovetimeMs;

    let cancelled = false;

    void (async () => {
      const move = await requestMoveRef.current(game.fen, activeElo, {
        movetimeMs,
      });
      if (cancelled || !move) {
        return;
      }
      applyExternalMoveRef.current(move);
    })();

    return () => {
      cancelled = true;
      stopSearchRef.current();
    };
  }, [
    activeElo,
    botColor,
    engine.isInitialized,
    game.fen,
    game.status,
    game.turn,
    gameId,
    phase,
  ]);

  const selectColorChoice = useCallback(
    (choice: BotColorChoice) => {
      if (phase !== 'setup') {
        return;
      }

      setSelectedColorChoice(choice);

      if (choice === 'w') {
        activeHumanColorRef.current = 'w';
        setActiveHumanColor('w');
        game.setBoardOrientation('white');
      } else if (choice === 'b') {
        activeHumanColorRef.current = 'b';
        setActiveHumanColor('b');
        game.setBoardOrientation('black');
      } else {
        const nextColor = game.orientation === 'black' ? 'b' : 'w';
        activeHumanColorRef.current = nextColor;
        setActiveHumanColor(nextColor);
      }
    },
    [game, phase],
  );

  const selectElo = useCallback(
    (elo: number) => {
      if (phase !== 'setup') {
        return;
      }

      const clamped = clampBotElo(elo);
      setSelectedElo(clamped);
      setActiveElo(clamped);
    },
    [phase],
  );

  const startGame = useCallback(() => {
    if (phase !== 'setup') {
      return;
    }

    const resolved = resolveColorChoice(selectedColorChoice);
    activeHumanColorRef.current = resolved;
    setActiveHumanColor(resolved);
    setActiveElo(selectedElo);
    game.setBoardOrientation(resolved === 'w' ? 'white' : 'black');
    if (!gameStartPlayedRef.current) {
      gameStartPlayedRef.current = true;
      playSound('game-start');
    }
    setPhase('playing');
    setGameId((id) => id + 1);
  }, [game, phase, selectedColorChoice, selectedElo]);

  const resetBotGame = useCallback(() => {
    cancelPendingGameEndSound();
    gameStartPlayedRef.current = false;
    gameEndPlayedRef.current = false;
    tenSecondsPlayedRef.current = false;

    engine.newEngineGame();
    game.resetGame();
    setPhase('setup');
    setActiveElo(selectedElo);

    if (selectedColorChoice === 'w') {
      activeHumanColorRef.current = 'w';
      setActiveHumanColor('w');
      game.setBoardOrientation('white');
    } else if (selectedColorChoice === 'b') {
      activeHumanColorRef.current = 'b';
      setActiveHumanColor('b');
      game.setBoardOrientation('black');
    } else {
      const nextColor = game.orientation === 'black' ? 'b' : 'w';
      activeHumanColorRef.current = nextColor;
      setActiveHumanColor(nextColor);
    }

    setGameId((id) => id + 1);
  }, [engine, game, selectedColorChoice, selectedElo]);

  const displayElo = phase === 'setup' ? selectedElo : activeElo;
  const botDisplayName = `Stockfish (${displayElo})`;
  const humanDisplayName = 'You';

  return {
    game: {
      ...game,
      canUndo: canUndoBot && game.pendingPromotion === null,
      undoMove: undoBotMove,
      canChangeTimeControlNow: canChangeSetup,
      selectClockConfig: selectBotClockConfig,
    },
    engine,
    phase,
    humanColor: activeHumanColor,
    botColor,
    selectedColorChoice,
    selectedElo,
    activeElo,
    botDisplayName,
    humanDisplayName,
    canChangeSetup,
    isBoardLocked,
    isBotThinking,
    botStatusBadge,
    selectColorChoice,
    selectElo,
    startGame,
    resetBotGame,
  };
}
