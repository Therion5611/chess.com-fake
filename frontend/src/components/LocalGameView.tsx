import { useEffect, useRef, useState } from 'react';
import { isUnlimitedClockConfig } from '../hooks/useChessClock';
import { useLocalGame } from '../hooks/useLocalGame';
import {
  cancelPendingGameEndSound,
  playGameEndSound,
  playMoveSound,
  playSound,
} from '../services/soundService';
import type { Color } from '../types';
import { formatGameStatus } from '../utils/gameStatus';
import { ChessBoardView } from './ChessBoardView';
import { MoveList } from './MoveList';
import { PlayerBar } from './PlayerBar';
import { PromotionModal } from './PromotionModal';
import { TimeControlPanel } from './TimeControlPanel';

type LocalGamePhase = 'setup' | 'playing' | 'finished';

/**
 * Local 2-player hotseat game view (MS1 / MS2 / MS2.1).
 * Uses setup -> playing -> finished flow while allowing White to start directly on move 1.
 */
export function LocalGameView() {
  const gameStartPlayedRef = useRef(false);
  const gameEndPlayedRef = useRef(false);
  const tenSecondsPlayedRef = useRef(false);

  const game = useLocalGame({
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

      const scheduledEnd = playMoveSound({
        san: move.san,
        uci: move.uci,
        flags,
        isCheck,
        isCheckmate,
        isOpponentMove: false,
      });

      if (scheduledEnd) {
        gameEndPlayedRef.current = true;
      } else if (status === 'finished' && !gameEndPlayedRef.current) {
        gameEndPlayedRef.current = true;
        playGameEndSound({ result, endReason, humanColor: null });
      }
    },
    onGameTimeout: ({ result, endReason }) => {
      if (!gameEndPlayedRef.current) {
        gameEndPlayedRef.current = true;
        playGameEndSound({ result, endReason, humanColor: null });
      }
    },
    onAfterUndo: ({ whiteMs, blackMs }) => {
      if (whiteMs >= 10_000 && blackMs >= 10_000) {
        tenSecondsPlayedRef.current = false;
      }
    },
  });
  const [phase, setPhase] = useState<LocalGamePhase>('setup');

  useEffect(() => {
    return () => {
      cancelPendingGameEndSound();
    };
  }, []);

  useEffect(() => {
    if (game.status === 'finished') {
      setPhase('finished');
    } else if (phase === 'setup' && game.history.length > 0) {
      setPhase('playing');
    }
  }, [game.history.length, game.status, phase]);

  const topColor: Color = game.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = game.orientation === 'white' ? 'w' : 'b';
  const isBoardDisabled = game.status === 'finished' || game.pendingPromotion !== null;
  const isUnlimited = isUnlimitedClockConfig(game.clock.activeClockConfig);

  useEffect(() => {
    if (
      phase !== 'playing' ||
      game.status === 'finished' ||
      isUnlimited ||
      !game.clock.running ||
      game.clock.activeColor === null
    ) {
      return;
    }

    const activeRemainingMs =
      game.clock.activeColor === 'w' ? game.clock.whiteMs : game.clock.blackMs;
    if (!tenSecondsPlayedRef.current && activeRemainingMs > 0 && activeRemainingMs < 10_000) {
      tenSecondsPlayedRef.current = true;
      playSound('tenseconds');
    }
  }, [
    game.clock.activeColor,
    game.clock.blackMs,
    game.clock.running,
    game.clock.whiteMs,
    game.status,
    isUnlimited,
    phase,
  ]);

  const finishedBanner =
    game.status === 'finished'
      ? formatGameStatus(
          game.status,
          game.turn,
          game.isCheck,
          game.result,
          game.endReason,
        )
      : null;

  const canChangeTimeControlNow = phase === 'setup' && game.canChangeTimeControlNow;

  const handleStartGame = () => {
    if (phase === 'setup') {
      if (!gameStartPlayedRef.current) {
        gameStartPlayedRef.current = true;
        playSound('game-start');
      }
      setPhase('playing');
    }
  };

  const handleNewGame = () => {
    cancelPendingGameEndSound();
    gameStartPlayedRef.current = false;
    gameEndPlayedRef.current = false;
    tenSecondsPlayedRef.current = false;
    game.resetGame();
    setPhase('setup');
  };

  const getPlayerClockProps = (color: Color) => {
    const remainingMs = color === 'w' ? game.clock.whiteMs : game.clock.blackMs;
    const isClockActive =
      game.clock.activeColor !== null
        ? game.clock.activeColor === color
        : phase === 'playing' && game.turn === color && game.history.length === 0;

    return {
      remainingMs,
      isUnlimited,
      isClockActive,
      isClockRunning: game.clock.running,
      isFlagged: game.clock.flaggedColor === color,
    };
  };

  return (
    <>
      <main className="board-stage">
        <div className="board-column">
          <PlayerBar
            color={topColor}
            isTurn={phase === 'playing' && game.turn === topColor}
            isFinished={game.status === 'finished'}
            result={game.result}
            {...getPlayerClockProps(topColor)}
          />

          <ChessBoardView
            fen={game.fen}
            orientation={game.orientation}
            turn={game.turn}
            disabled={isBoardDisabled}
            lastMove={game.lastMove}
            selectedSquare={game.selectedSquare}
            legalTargetSquares={game.legalTargetSquares}
            kingInCheckSquare={game.kingInCheckSquare}
            onSquareClick={game.handleSquareClick}
            onPieceDrop={game.handlePieceDrop}
            onPieceDrag={game.handlePieceDrag}
          />

          <PlayerBar
            color={bottomColor}
            isTurn={phase === 'playing' && game.turn === bottomColor}
            isFinished={game.status === 'finished'}
            result={game.result}
            {...getPlayerClockProps(bottomColor)}
          />
        </div>
      </main>

      <aside className="side-panel" aria-label="Game controls and status">
        {finishedBanner && (
          <section className={`status-banner tone-${finishedBanner.tone}`} aria-live="polite">
            <div className="status-headline">{finishedBanner.headline}</div>
            <p className="status-detail">{finishedBanner.detail}</p>
          </section>
        )}

        {game.errorMessage && (
          <div className="inline-notice" role="alert">
            <span>{game.errorMessage}</span>
            <button
              type="button"
              className="notice-dismiss"
              onClick={game.clearError}
              aria-label="Dismiss notice"
            >
              &times;
            </button>
          </div>
        )}

        <TimeControlPanel
          selectedClockConfig={game.clock.selectedClockConfig}
          canChangeTimeControlNow={canChangeTimeControlNow}
          onSelectClockConfig={game.selectClockConfig}
        />

        <MoveList
          history={game.history}
          result={game.result}
          clockConfig={game.clock.activeClockConfig}
        />

        <section className="panel-actions panel-actions-3">
          {phase === 'setup' ? (
            <button type="button" className="btn-primary" onClick={handleStartGame}>
              Play
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={handleNewGame}>
              New Game
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={game.undoMove}
            disabled={!game.canUndo}
          >
            Undo
          </button>
          <button type="button" className="btn-secondary" onClick={game.flipBoard}>
            Flip Board
          </button>
        </section>
      </aside>

      {game.pendingPromotion && (
        <PromotionModal
          color={game.pendingPromotion.color}
          onSelect={game.confirmPromotion}
          onCancel={game.cancelPromotion}
        />
      )}
    </>
  );
}
