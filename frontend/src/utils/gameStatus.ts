import type { Color, EndReason, GameResult, GameStatus } from '../types';

export interface FormattedGameStatus {
  headline: string;
  detail: string;
  tone: 'neutral' | 'check' | 'win' | 'draw';
}

export function formatGameStatus(
  status: GameStatus,
  turn: Color,
  isCheck: boolean,
  result: GameResult,
  endReason: EndReason | null,
  options: {
    modeLabel?: string;
    whiteLabel?: string;
    blackLabel?: string;
    isBotThinking?: boolean;
  } = {},
): FormattedGameStatus {
  const whiteLabel = options.whiteLabel ?? 'White';
  const blackLabel = options.blackLabel ?? 'Black';
  const modeLabel = options.modeLabel ?? 'Local 2-player hotseat mode.';

  if (status !== 'finished') {
    const side = turn === 'w' ? whiteLabel : blackLabel;
    if (options.isBotThinking) {
      return {
        headline: isCheck
          ? `${side} is thinking · Check!`
          : `${side} is thinking...`,
        detail: 'Calculating next move with Stockfish.',
        tone: isCheck ? 'check' : 'neutral',
      };
    }
    if (isCheck) {
      return {
        headline: `${side} to move · Check!`,
        detail: `${side} king is under attack.`,
        tone: 'check',
      };
    }
    return {
      headline: `${side} to move`,
      detail: modeLabel,
      tone: 'neutral',
    };
  }

  const winner = result === '1-0' ? whiteLabel : result === '0-1' ? blackLabel : null;
  const loser = result === '1-0' ? blackLabel : result === '0-1' ? whiteLabel : null;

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
        detail: `${loser} ran out of time.`,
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
    case 'resignation':
      return {
        headline: `Resignation — ${winner} wins (${result})`,
        detail: `${loser} resigned the game.`,
        tone: 'win',
      };
    case 'draw_agreement':
      return {
        headline: 'Draw by Agreement (1/2-1/2)',
        detail: 'Both players agreed to a draw.',
        tone: 'draw',
      };
    case 'abandoned':
      if (result === '1/2-1/2') {
        return {
          headline: 'Game Abandoned — Draw (1/2-1/2)',
          detail: 'Game ended due to abandonment.',
          tone: 'draw',
        };
      }
      return {
        headline: `Game Abandoned — ${winner} wins (${result})`,
        detail: `${loser} disconnected and did not return.`,
        tone: 'win',
      };
    default:
      return {
        headline: `Game Over (${result})`,
        detail: 'Start a new game to play again.',
        tone: result === '1/2-1/2' ? 'draw' : 'win',
      };
  }
}
