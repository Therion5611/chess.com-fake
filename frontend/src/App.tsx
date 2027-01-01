import { useCallback, useEffect, useState } from 'react';
import {
  ChessBoardView,
  Clock,
  MoveList,
  PromotionModal,
  TimeControlPanel,
} from './components';
import { isUnlimitedClockConfig } from './hooks/useChessClock';
import { useLocalGame } from './hooks/useLocalGame';
import { checkHealth } from './services/apiClient';
import type { Color, EndReason, GameResult, HealthResponse } from './types';

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  data: HealthResponse | null;
  errorMessage: string | null;
}

interface NavItem {
  id: string;
  label: string;
  active?: boolean;
  soon?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'local', label: 'Play Local', active: true },
  { id: 'bot', label: 'Bot', soon: true },
  { id: 'online', label: 'Online', soon: true },
  { id: 'replay', label: 'Replay', soon: true },
];

function formatGameStatus(
  status: 'waiting' | 'active' | 'finished',
  turn: Color,
  isCheck: boolean,
  result: GameResult,
  endReason: EndReason | null,
): { headline: string; detail: string; tone: 'neutral' | 'check' | 'win' | 'draw' } {
  if (status !== 'finished') {
    const side = turn === 'w' ? 'White' : 'Black';
    if (isCheck) {
      return {
        headline: `${side} to move · Check!`,
        detail: `${side} king is under attack.`,
        tone: 'check',
      };
    }
    return {
      headline: `${side} to move`,
      detail: 'Local 2-player hotseat mode.',
      tone: 'neutral',
    };
  }

  const winner = result === '1-0' ? 'White' : result === '0-1' ? 'Black' : null;
  switch (endReason) {
    case 'checkmate':
      return {
        headline: `Checkmate — ${winner} wins (${result})`,
        detail: `${winner} delivered checkmate.`,
        tone: 'win',
      };
    case 'timeout':
      if (result === '1/2-1/2') {
        return {
          headline: 'Time Out — Draw (1/2-1/2)',
          detail: 'Time expired, and opponent lacks sufficient mating material.',
          tone: 'draw',
        };
      }
      return {
        headline: `Time Out — ${winner} wins (${result})`,
        detail: `${result === '1-0' ? 'Black' : 'White'} ran out of time.`,
        tone: 'win',
      };
    case 'stalemate':
      return {
        headline: 'Stalemate — Draw (1/2-1/2)',
        detail: 'No legal moves remain without check.',
        tone: 'draw',
      };
    case 'threefold_repetition':
      return {
        headline: 'Threefold Repetition — Draw (1/2-1/2)',
        detail: 'Same position occurred three times.',
        tone: 'draw',
      };
    case 'insufficient_material':
      return {
        headline: 'Insufficient Material — Draw (1/2-1/2)',
        detail: 'Neither side can force checkmate.',
        tone: 'draw',
      };
    case 'fifty_move_rule':
      return {
        headline: 'Fifty-Move Rule — Draw (1/2-1/2)',
        detail: '50 consecutive moves without capture or pawn advance.',
        tone: 'draw',
      };
    default:
      return {
        headline: `Game Over (${result})`,
        detail: 'Start a new game to play again.',
        tone: result === '1/2-1/2' ? 'draw' : 'win',
      };
  }
}

interface PlayerBarProps {
  color: Color;
  isTurn: boolean;
  isCheck: boolean;
  isFinished: boolean;
  result: GameResult;
  remainingMs: number;
  isUnlimited: boolean;
  isClockActive: boolean;
  isClockRunning: boolean;
  isFlagged: boolean;
}

function PlayerBar({
  color,
  isTurn,
  isCheck,
  isFinished,
  result,
  remainingMs,
  isUnlimited,
  isClockActive,
  isClockRunning,
  isFlagged,
}: PlayerBarProps) {
  const label = color === 'w' ? 'White' : 'Black';
  const isWinner =
    isFinished && ((color === 'w' && result === '1-0') || (color === 'b' && result === '0-1'));
  const isDraw = isFinished && result === '1/2-1/2';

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
            {!isFinished && isTurn && (
              <span className="turn-pill">
                <span className="turn-dot" aria-hidden="true" />
                Turn
              </span>
            )}
            {!isFinished && isTurn && isCheck && <span className="check-badge">Check</span>}
            {isWinner && <span className="result-badge win">Winner</span>}
            {isDraw && <span className="result-badge draw">Draw</span>}
          </div>
          <span className="player-sub">Local Player</span>
        </div>
      </div>

      <Clock
        color={color}
        remainingMs={remainingMs}
        isUnlimited={isUnlimited}
        isActive={isClockActive}
        isRunning={isClockRunning}
        isFinished={isFinished}
        isFlagged={isFlagged}
      />
    </div>
  );
}

export function App() {
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    data: null,
    errorMessage: null,
  });

  const game = useLocalGame();

  const loadHealth = useCallback(async (signal?: AbortSignal) => {
    setHealth((prev) => ({
      ...prev,
      status: 'loading',
      errorMessage: null,
    }));

    try {
      const data = await checkHealth(signal);
      if (signal?.aborted) return;
      setHealth({
        status: 'ok',
        data,
        errorMessage: null,
      });
    } catch (err) {
      if (signal?.aborted) return;
      const message = err instanceof Error ? err.message : 'Offline';
      setHealth({
        status: 'error',
        data: null,
        errorMessage: message,
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHealth(controller.signal);
    return () => controller.abort();
  }, [loadHealth]);

  const topColor: Color = game.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = game.orientation === 'white' ? 'w' : 'b';
  const isBoardDisabled = game.status === 'finished' || game.pendingPromotion !== null;
  const isUnlimited = isUnlimitedClockConfig(game.clock.activeClockConfig);
  const statusBanner = formatGameStatus(
    game.status,
    game.turn,
    game.isCheck,
    game.result,
    game.endReason,
  );

  const timeControlHint =
    game.status === 'finished'
      ? 'Applies on New Game'
      : game.history.length > 0
        ? 'Locked until New Game'
        : 'Select before move 1';

  const getPlayerClockProps = (color: Color) => {
    const remainingMs = color === 'w' ? game.clock.whiteMs : game.clock.blackMs;
    const isClockActive =
      game.clock.activeColor !== null
        ? game.clock.activeColor === color
        : game.turn === color && game.history.length === 0;

    return {
      remainingMs,
      isUnlimited,
      isClockActive,
      isClockRunning: game.clock.running,
      isFlagged: game.clock.flaggedColor === color,
    };
  };

  return (
    <div className="app-layout">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-icon" aria-hidden="true">
              &#9822;
            </div>
            <div className="brand-text">
              <h1 className="brand-title">Chess Clone</h1>
              <span className="brand-tag">MS2.1 · Local</span>
            </div>
          </div>

          <nav className="nav-list">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${item.active ? 'is-active' : ''}`}
                disabled={!item.active}
                aria-current={item.active ? 'page' : undefined}
              >
                <span>{item.label}</span>
                {item.soon && <span className="soon-pill">Soon</span>}
              </button>
            ))}
          </nav>
        </div>

        <button
          type="button"
          className="health-badge"
          onClick={() => void loadHealth()}
          disabled={health.status === 'loading'}
          title={
            health.status === 'ok' && health.data
              ? `Connected (${health.data.storage}) — click to refresh`
              : health.errorMessage ?? 'Checking backend health'
          }
        >
          <span className={`status-dot ${health.status}`} aria-hidden="true" />
          <span className="health-badge-text">
            {health.status === 'loading'
              ? 'API: Checking...'
              : health.status === 'ok' && health.data
                ? `API: ${health.data.storage}`
                : 'API: Offline'}
          </span>
        </button>
      </aside>

      <main className="board-stage">
        <div className="board-column">
          <PlayerBar
            color={topColor}
            isTurn={game.turn === topColor}
            isCheck={game.isCheck}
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
            isTurn={game.turn === bottomColor}
            isCheck={game.isCheck}
            isFinished={game.status === 'finished'}
            result={game.result}
            {...getPlayerClockProps(bottomColor)}
          />
        </div>
      </main>

      <aside className="side-panel" aria-label="Game controls and status">
        <section className={`status-banner tone-${statusBanner.tone}`} aria-live="polite">
          <div className="status-headline">{statusBanner.headline}</div>
          <p className="status-detail">{statusBanner.detail}</p>
        </section>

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
          canChangeTimeControlNow={game.canChangeTimeControlNow}
          hint={timeControlHint}
          onSelectClockConfig={game.selectClockConfig}
        />

        <MoveList
          history={game.history}
          result={game.result}
          clockConfig={game.clock.activeClockConfig}
        />

        <section className="panel-actions panel-actions-3">
          <button type="button" className="btn-primary" onClick={game.resetGame}>
            New Game
          </button>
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
    </div>
  );
}

export default App;
