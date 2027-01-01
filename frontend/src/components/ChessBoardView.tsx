import { useMemo, type CSSProperties } from 'react';
import { Chessboard, type ChessboardOptions } from 'react-chessboard';
import type { LastMoveSquares, LegalTargetInfo } from '../hooks/useLocalGame';
import type { Color } from '../types';

interface ChessBoardViewProps {
  fen: string;
  orientation: 'white' | 'black';
  turn: Color;
  disabled: boolean;
  lastMove: LastMoveSquares | null;
  selectedSquare: string | null;
  legalTargetSquares: Record<string, LegalTargetInfo>;
  kingInCheckSquare: string | null;
  onSquareClick: (square: string) => void;
  onPieceDrop: (sourceSquare: string, targetSquare: string | null) => boolean;
  onPieceDrag?: (square: string | null) => void;
}

const DARK_SQUARE_STYLE: CSSProperties = {
  backgroundColor: '#769656',
};

const LIGHT_SQUARE_STYLE: CSSProperties = {
  backgroundColor: '#eeeed2',
};

const BOARD_STYLE: CSSProperties = {
  borderRadius: '6px',
  boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
};

const LAST_MOVE_HIGHLIGHT = 'rgba(245, 246, 130, 0.48)';
const SELECTED_HIGHLIGHT = 'rgba(245, 246, 130, 0.68)';
const CHECK_GRADIENT =
  'radial-gradient(circle, rgba(235, 64, 52, 0.92) 0%, rgba(235, 64, 52, 0.56) 54%, rgba(235, 64, 52, 0) 76%)';
const QUIET_DOT_GRADIENT =
  'radial-gradient(circle, rgba(0, 0, 0, 0.24) 0%, rgba(0, 0, 0, 0.24) 22%, transparent 24%)';
const CAPTURE_RING_GRADIENT =
  'radial-gradient(circle, transparent 0%, transparent 60%, rgba(0, 0, 0, 0.28) 62%, rgba(0, 0, 0, 0.28) 79%, transparent 81%)';

/**
 * Responsive Chess.com-styled chessboard wrapper using react-chessboard v5 options API.
 */
export function ChessBoardView({
  fen,
  orientation,
  turn,
  disabled,
  lastMove,
  selectedSquare,
  legalTargetSquares,
  kingInCheckSquare,
  onSquareClick,
  onPieceDrop,
  onPieceDrag,
}: ChessBoardViewProps) {
  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};

    const mergeStyle = (square: string, nextStyle: CSSProperties) => {
      styles[square] = { ...styles[square], ...nextStyle };
    };

    if (lastMove) {
      mergeStyle(lastMove.from, { backgroundColor: LAST_MOVE_HIGHLIGHT });
      mergeStyle(lastMove.to, { backgroundColor: LAST_MOVE_HIGHLIGHT });
    }

    if (selectedSquare) {
      mergeStyle(selectedSquare, { backgroundColor: SELECTED_HIGHLIGHT });
    }

    if (kingInCheckSquare) {
      mergeStyle(kingInCheckSquare, { backgroundImage: CHECK_GRADIENT });
    }

    for (const [square, info] of Object.entries(legalTargetSquares)) {
      mergeStyle(square, {
        backgroundImage: info.isCapture ? CAPTURE_RING_GRADIENT : QUIET_DOT_GRADIENT,
      });
    }

    return styles;
  }, [kingInCheckSquare, lastMove, legalTargetSquares, selectedSquare]);

  const options = useMemo<ChessboardOptions>(
    () => ({
      id: 'local-chessboard',
      position: fen,
      boardOrientation: orientation,
      darkSquareStyle: DARK_SQUARE_STYLE,
      lightSquareStyle: LIGHT_SQUARE_STYLE,
      boardStyle: BOARD_STYLE,
      squareStyles,
      showNotation: true,
      animationDurationInMs: 160,
      allowDragging: !disabled,
      allowDragOffBoard: true,
      canDragPiece: ({ piece }) => !disabled && piece.pieceType.startsWith(turn),
      onPieceDrag: ({ isSparePiece, square }) => {
        if (!disabled && !isSparePiece && square) {
          onPieceDrag?.(square);
        }
      },
      onSquareClick: ({ square }) => {
        if (!disabled) {
          onSquareClick(square);
        }
      },
      onPieceDrop: ({ sourceSquare, targetSquare }) => {
        if (disabled) {
          return false;
        }
        return onPieceDrop(sourceSquare, targetSquare);
      },
    }),
    [
      disabled,
      fen,
      onPieceDrag,
      onPieceDrop,
      onSquareClick,
      orientation,
      squareStyles,
      turn,
    ],
  );

  return (
    <div className="board-frame">
      <Chessboard options={options} />
    </div>
  );
}
