import { useBotGame } from '../hooks/useBotGame';
import { isUnlimitedClockConfig } from '../hooks/useChessClock';
import type { Color } from '../types';
import { formatGameStatus } from '../utils/gameStatus';
import { BotSetupPanel } from './BotSetupPanel';
import { ChessBoardView } from './ChessBoardView';
import { MoveList } from './MoveList';
import { PlayerBar } from './PlayerBar';
import { PromotionModal } from './PromotionModal';
import { TimeControlPanel } from './TimeControlPanel';

/**
 * Single-player vs Stockfish lite-single WASM game view (MS3.1).
 * Unmounting terminates the Stockfish Web Worker cleanly.
 */
export function BotGameView() {
  const {
    game,
    engine,
    phase,
    humanColor,
    botColor,
    selectedColorChoice,
    selectedElo,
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
  } = useBotGame();

  const topColor: Color = game.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = game.orientation === 'white' ? 'w' : 'b';
  const isBoardDisabled = isBoardLocked || game.pendingPromotion !== null;
  const isUnlimited = isUnlimitedClockConfig(game.clock.activeClockConfig);

  const whiteName = humanColor === 'w' ? humanDisplayName : botDisplayName;
  const blackName = humanColor === 'b' ? humanDisplayName : botDisplayName;

  const finishedBanner =
    game.status === 'finished'
      ? formatGameStatus(
          game.status,
          game.turn,
          game.isCheck,
          game.result,
          game.endReason,
          {
            whiteLabel: whiteName,
            blackLabel: blackName,
          },
        )
      : null;

  const getPlayerProps = (color: Color) => {
    const isBot = color === botColor;
    const remainingMs = color === 'w' ? game.clock.whiteMs : game.clock.blackMs;
    const isClockActive =
      game.clock.activeColor !== null
        ? game.clock.activeColor === color
        : phase === 'playing' && game.turn === color && game.history.length === 0;

    return {
      playerName: isBot ? botDisplayName : humanDisplayName,
      isThinking: isBot && isBotThinking,
      statusBadge: isBot ? botStatusBadge : null,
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
            {...getPlayerProps(topColor)}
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
            {...getPlayerProps(bottomColor)}
          />
        </div>
      </main>

      <aside className="side-panel" aria-label="Bot controls and status">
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

        <BotSetupPanel
          colorChoice={selectedColorChoice}
          elo={selectedElo}
          canChangeSetup={canChangeSetup}
          engineStatus={engine.status}
          onSelectColor={selectColorChoice}
          onSelectElo={selectElo}
          onRetryEngine={engine.retryInit}
        />

        <TimeControlPanel
          selectedClockConfig={game.clock.selectedClockConfig}
          canChangeTimeControlNow={game.canChangeTimeControlNow}
          onSelectClockConfig={game.selectClockConfig}
        />

        <MoveList
          history={game.history}
          result={game.result}
          clockConfig={game.clock.activeClockConfig}
          whiteName={whiteName}
          blackName={blackName}
          eventName="Play vs Bot"
          filePrefix="chess-bot"
        />

        <section className="panel-actions panel-actions-3">
          {phase === 'setup' ? (
            <button type="button" className="btn-primary" onClick={startGame}>
              Play
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={resetBotGame}>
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
