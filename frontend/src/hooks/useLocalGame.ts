import { useCallback, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import type {
  Color,
  EndReason,
  GameResult,
  GameStatus,
  MoveRecord,
  PromotionPiece,
} from '../types';

export interface LegalTargetInfo {
  isCapture: boolean;
}

export interface LastMoveSquares {
  from: string;
  to: string;
}

export interface PendingPromotion {
  from: string;
  to: string;
  color: Color;
}

interface GameSnapshot {
  fen: string;
  pgn: string;
  turn: Color;
  history: MoveRecord[];
  status: GameStatus;
  result: GameResult;
  endReason: EndReason | null;
  isCheck: boolean;
  kingInCheckSquare: string | null;
  lastMove: LastMoveSquares | null;
}

export interface UseLocalGameResult extends GameSnapshot {
  orientation: 'white' | 'black';
  selectedSquare: string | null;
  legalTargetSquares: Record<string, LegalTargetInfo>;
  pendingPromotion: PendingPromotion | null;
  errorMessage: string | null;
  handleSquareClick: (square: string) => void;
  handlePieceDrag: (square: string | null) => void;
  handlePieceDrop: (sourceSquare: string, targetSquare: string | null) => boolean;
  confirmPromotion: (piece: PromotionPiece) => void;
  cancelPromotion: () => void;
  flipBoard: () => void;
  resetGame: () => void;
  clearError: () => void;
}

function evaluateOutcome(game: Chess): {
  status: GameStatus;
  result: GameResult;
  endReason: EndReason | null;
} {
  if (game.isCheckmate()) {
    return {
      status: 'finished',
      result: game.turn() === 'w' ? '0-1' : '1-0',
      endReason: 'checkmate',
    };
  }
  if (game.isStalemate()) {
    return { status: 'finished', result: '1/2-1/2', endReason: 'stalemate' };
  }
  if (game.isThreefoldRepetition()) {
    return {
      status: 'finished',
      result: '1/2-1/2',
      endReason: 'threefold_repetition',
    };
  }
  if (game.isInsufficientMaterial()) {
    return {
      status: 'finished',
      result: '1/2-1/2',
      endReason: 'insufficient_material',
    };
  }
  if (game.isDrawByFiftyMoves() || game.isDraw()) {
    return { status: 'finished', result: '1/2-1/2', endReason: 'fifty_move_rule' };
  }

  return { status: 'active', result: '*', endReason: null };
}

function buildSnapshot(
  game: Chess,
  history: MoveRecord[],
  lastMove: LastMoveSquares | null,
): GameSnapshot {
  const turn = game.turn();
  const isCheck = game.isCheck();
  const kingInCheckSquare = isCheck
    ? (game.findPiece({ type: 'k', color: turn })[0] ?? null)
    : null;
  const outcome = evaluateOutcome(game);

  return {
    fen: game.fen(),
    pgn: game.pgn(),
    turn,
    history,
    status: outcome.status,
    result: outcome.result,
    endReason: outcome.endReason,
    isCheck,
    kingInCheckSquare,
    lastMove,
  };
}

function getLegalMovesFromSquare(game: Chess, square: string): Move[] {
  try {
    return game.moves({ square: square as Square, verbose: true });
  } catch {
    return [];
  }
}

function toLegalTargetMap(moves: Move[]): Record<string, LegalTargetInfo> {
  const targets: Record<string, LegalTargetInfo> = {};
  for (const move of moves) {
    const existing = targets[move.to];
    const isCapture = move.isCapture() || move.isEnPassant();
    targets[move.to] = {
      isCapture: Boolean(existing?.isCapture || isCapture),
    };
  }
  return targets;
}

/**
 * Manages a local 2-player hotseat chess game backed by chess.js.
 */
export function useLocalGame(): UseLocalGameResult {
  const gameRef = useRef<Chess>(new Chess());

  const [snapshot, setSnapshot] = useState<GameSnapshot>(() =>
    buildSnapshot(gameRef.current, [], null),
  );
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [legalTargetSquares, setLegalTargetSquares] = useState<
    Record<string, LegalTargetInfo>
  >({});
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const selectPieceSquare = useCallback((square: string) => {
    const game = gameRef.current;
    const moves = getLegalMovesFromSquare(game, square);
    setSelectedSquare(square);
    setLegalTargetSquares(toLegalTargetMap(moves));
    setErrorMessage(null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedSquare(null);
    setLegalTargetSquares({});
  }, []);

  const executeMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): boolean => {
      const game = gameRef.current;
      const moveNumber = game.moveNumber();

      try {
        const moveResult = game.move(
          promotion ? { from, to, promotion } : { from, to },
        );
        const record: MoveRecord = {
          moveNumber,
          color: moveResult.color,
          san: moveResult.san,
          uci: `${moveResult.from}${moveResult.to}${moveResult.promotion ?? ''}`,
          fenAfter: moveResult.after,
          timestampMs: Date.now(),
        };

        setSnapshot((prev) =>
          buildSnapshot(game, [...prev.history, record], {
            from: moveResult.from,
            to: moveResult.to,
          }),
        );
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setPendingPromotion(null);
        setErrorMessage(null);
        return true;
      } catch {
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setPendingPromotion(null);
        setErrorMessage(`Illegal move: ${from} to ${to}.`);
        return false;
      }
    },
    [],
  );

  const attemptMove = useCallback(
    (from: string, to: string): boolean => {
      const game = gameRef.current;
      const verboseMoves = getLegalMovesFromSquare(game, from);
      const matchingMoves = verboseMoves.filter((move) => move.to === to);

      if (matchingMoves.length === 0) {
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setErrorMessage(`Illegal move: ${from} to ${to}.`);
        return false;
      }

      const requiresPromotion = matchingMoves.some(
        (move) => move.isPromotion() || move.flags.includes('p') || Boolean(move.promotion),
      );

      if (requiresPromotion) {
        setPendingPromotion({ from, to, color: game.turn() });
        setSelectedSquare(null);
        setLegalTargetSquares({});
        setErrorMessage(null);
        // Return false for drag-and-drop so the pawn awaits modal selection before snapping.
        return false;
      }

      return executeMove(from, to);
    },
    [executeMove],
  );

  const handleSquareClick = useCallback(
    (square: string) => {
      if (snapshot.status === 'finished' || pendingPromotion !== null) {
        return;
      }

      const game = gameRef.current;
      let clickedPiece: ReturnType<Chess['get']>;
      try {
        clickedPiece = game.get(square as Square);
      } catch {
        return;
      }

      if (selectedSquare === null) {
        if (clickedPiece && clickedPiece.color === game.turn()) {
          selectPieceSquare(square);
        } else {
          setErrorMessage(null);
        }
        return;
      }

      if (square === selectedSquare) {
        clearSelection();
        setErrorMessage(null);
        return;
      }

      if (legalTargetSquares[square]) {
        attemptMove(selectedSquare, square);
        return;
      }

      if (clickedPiece && clickedPiece.color === game.turn()) {
        selectPieceSquare(square);
        return;
      }

      setSelectedSquare(null);
      setLegalTargetSquares({});
      setErrorMessage(`Illegal move: ${selectedSquare} to ${square}.`);
    },
    [
      attemptMove,
      clearSelection,
      legalTargetSquares,
      pendingPromotion,
      selectPieceSquare,
      selectedSquare,
      snapshot.status,
    ],
  );

  const handlePieceDrag = useCallback(
    (square: string | null) => {
      if (!square || snapshot.status === 'finished' || pendingPromotion !== null) {
        return;
      }

      const game = gameRef.current;
      try {
        const piece = game.get(square as Square);
        if (piece && piece.color === game.turn()) {
          selectPieceSquare(square);
        }
      } catch {
        // Ignore invalid square identifier.
      }
    },
    [pendingPromotion, selectPieceSquare, snapshot.status],
  );

  const handlePieceDrop = useCallback(
    (sourceSquare: string, targetSquare: string | null): boolean => {
      if (snapshot.status === 'finished' || pendingPromotion !== null) {
        return false;
      }

      if (!targetSquare || targetSquare === sourceSquare) {
        clearSelection();
        return false;
      }

      return attemptMove(sourceSquare, targetSquare);
    },
    [attemptMove, clearSelection, pendingPromotion, snapshot.status],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pendingPromotion) {
        return;
      }
      executeMove(pendingPromotion.from, pendingPromotion.to, piece);
    },
    [executeMove, pendingPromotion],
  );

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    clearSelection();
  }, [clearSelection]);

  const flipBoard = useCallback(() => {
    setOrientation((prev) => (prev === 'white' ? 'black' : 'white'));
  }, []);

  const resetGame = useCallback(() => {
    const freshGame = new Chess();
    gameRef.current = freshGame;
    setSnapshot(buildSnapshot(freshGame, [], null));
    setSelectedSquare(null);
    setLegalTargetSquares({});
    setPendingPromotion(null);
    setErrorMessage(null);
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  return {
    ...snapshot,
    orientation,
    selectedSquare,
    legalTargetSquares,
    pendingPromotion,
    errorMessage,
    handleSquareClick,
    handlePieceDrag,
    handlePieceDrop,
    confirmPromotion,
    cancelPromotion,
    flipBoard,
    resetGame,
    clearError,
  };
}
