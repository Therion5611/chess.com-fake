import { useEffect } from 'react';
import { defaultPieces } from 'react-chessboard';
import type { Color, PromotionPiece } from '../types';

interface PromotionModalProps {
  color: Color;
  onSelect: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

const PROMOTION_OPTIONS: { piece: PromotionPiece; label: string }[] = [
  { piece: 'q', label: 'Queen' },
  { piece: 'r', label: 'Rook' },
  { piece: 'b', label: 'Bishop' },
  { piece: 'n', label: 'Knight' },
];

/**
 * Modal dialog allowing the player to choose a pawn promotion piece.
 */
export function PromotionModal({ color, onSelect, onCancel }: PromotionModalProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel]);

  return (
    <div
      className="promotion-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        className="promotion-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="promotion-modal-title"
      >
        <div className="promotion-header">
          <h2 id="promotion-modal-title" className="promotion-title">
            Choose Promotion Piece
          </h2>
          <p className="promotion-subtitle">
            {color === 'w' ? 'White' : 'Black'} pawn reached the final rank
          </p>
        </div>

        <div className="promotion-grid">
          {PROMOTION_OPTIONS.map(({ piece, label }) => {
            const pieceKey = `${color}${piece.toUpperCase()}`;
            const renderPiece = defaultPieces[pieceKey];

            return (
              <button
                key={piece}
                type="button"
                className="promotion-choice"
                onClick={() => onSelect(piece)}
                autoFocus={piece === 'q'}
                aria-label={`Promote to ${label}`}
              >
                <span className="promotion-piece-icon" aria-hidden="true">
                  {renderPiece ? renderPiece() : label[0]}
                </span>
                <span className="promotion-piece-label">{label}</span>
              </button>
            );
          })}
        </div>

        <button type="button" className="promotion-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
