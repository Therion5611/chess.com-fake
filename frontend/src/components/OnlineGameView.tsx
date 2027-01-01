import { useEffect, useRef, useState } from 'react';
import {
  fromContractTimeControl,
  isUnlimitedClockConfig,
} from '../hooks/useChessClock';
import { useOnlineGame } from '../hooks/useOnlineGame';
import type { Color } from '../types';
import { formatGameStatus } from '../utils/gameStatus';
import { ChessBoardView } from './ChessBoardView';
import { MoveList } from './MoveList';
import { PlayerBar } from './PlayerBar';
import { PromotionModal } from './PromotionModal';
import { RoomLobby } from './RoomLobby';

async function copyCodeToClipboard(code: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(code);
      return true;
    } catch {
      // Fallback below.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = code;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Online Socket.IO multiplayer view (MS4): lobby + authoritative room play.
 */
export function OnlineGameView() {
  const online = useOnlineGame();
  const [confirmingResign, setConfirmingResign] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!online.room || online.room.status !== 'active') {
      setConfirmingResign(false);
    }
  }, [online.room]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!online.room) {
    return (
      <RoomLobby
        playerName={online.playerName}
        isBusy={online.isBusy}
        errorMessage={online.errorMessage}
        onChangePlayerName={online.setPlayerName}
        onClearError={online.clearError}
        onCreateRoom={online.createRoom}
        onJoinRoom={online.joinRoom}
      />
    );
  }

  const { room, myColor } = online;
  const topColor: Color = online.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = online.orientation === 'white' ? 'w' : 'b';
  const clockConfig = fromContractTimeControl(room.timeControl);
  const isUnlimited = isUnlimitedClockConfig(clockConfig);
  const isBoardDisabled =
    room.status !== 'active' ||
    myColor === null ||
    room.turn !== myColor ||
    online.pendingPromotion !== null;

  const whiteName = room.players.w?.name ?? 'White';
  const blackName = room.players.b?.name ?? 'Black';

  const finishedBanner =
    room.status === 'finished'
      ? formatGameStatus(
          room.status,
          room.turn,
          online.isCheck,
          room.result,
          room.endReason,
          {
            whiteLabel: whiteName,
            blackLabel: blackName,
          },
        )
      : null;

  const hasIncomingDrawOffer =
    room.status === 'active' &&
    room.drawOfferFrom !== null &&
    myColor !== null &&
    room.drawOfferFrom !== myColor;

  const hasOutgoingDrawOffer =
    room.status === 'active' &&
    room.drawOfferFrom !== null &&
    myColor !== null &&
    room.drawOfferFrom === myColor;

  const handleCopyRoomCode = async () => {
    const ok = await copyCodeToClipboard(room.roomCode);
    if (!ok) {
      return;
    }
    setCodeCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCodeCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  const getPlayerProps = (color: Color) => {
    const seat = room.players[color];
    const isOpponent = myColor !== null && color !== myColor;
    const remainingMs = color === 'w' ? online.displayClock.whiteMs : online.displayClock.blackMs;
    const isClockActive =
      room.status === 'active' &&
      (room.clock.activeColor !== null
        ? room.clock.activeColor === color
        : room.turn === color && room.history.length === 0);

    const statusBadge =
      isOpponent && seat && !seat.connected ? 'Reconnecting...' : null;

    return {
      playerName: seat ? seat.name : 'Waiting...',
      statusBadge,
      isTurn: room.status === 'active' && room.turn === color,
      isFinished: room.status === 'finished',
      result: room.result,
      remainingMs,
      isUnlimited,
      isClockActive,
      isClockRunning: room.clock.running,
      isFlagged:
        room.status === 'finished' &&
        room.endReason === 'timeout' &&
        remainingMs <= 0,
    };
  };

  return (
    <>
      <main className="board-stage">
        <div className="board-column">
          <PlayerBar color={topColor} {...getPlayerProps(topColor)} />

          <ChessBoardView
            fen={online.boardFen}
            orientation={online.orientation}
            turn={room.turn}
            disabled={isBoardDisabled}
            lastMove={online.lastMove}
            selectedSquare={online.selectedSquare}
            legalTargetSquares={online.legalTargetSquares}
            kingInCheckSquare={online.kingInCheckSquare}
            onSquareClick={online.handleSquareClick}
            onPieceDrop={online.handlePieceDrop}
            onPieceDrag={online.handlePieceDrag}
          />

          <PlayerBar color={bottomColor} {...getPlayerProps(bottomColor)} />
        </div>
      </main>

      <aside className="side-panel" aria-label="Online room controls and status">
        <section className="panel-card room-code-card" aria-label="Room code">
          <div className="room-code-row">
            <div className="room-code-meta">
              <span className="room-code-label">Room Code</span>
              <span className="room-code-value">{room.roomCode}</span>
            </div>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void handleCopyRoomCode()}
            >
              {codeCopied ? 'Copied!' : 'Copy Code'}
            </button>
          </div>

          <div className="room-tc-row">
            <span className="room-tc-pill" title="Room time control">
              {room.timeControl.label}
            </span>
          </div>

          {room.status === 'waiting' && (
            <div className="waiting-badge" aria-live="polite">
              <span className="thinking-spinner" aria-hidden="true" />
              <span>Waiting for opponent...</span>
            </div>
          )}

          {online.connectionStatus === 'reconnecting' && (
            <div className="waiting-badge" aria-live="polite">
              <span className="thinking-spinner" aria-hidden="true" />
              <span>Reconnecting to server...</span>
            </div>
          )}
        </section>

        {finishedBanner && (
          <section className={`status-banner tone-${finishedBanner.tone}`} aria-live="polite">
            <div className="status-headline">{finishedBanner.headline}</div>
            <p className="status-detail">{finishedBanner.detail}</p>
          </section>
        )}

        {online.errorMessage && (
          <div className="inline-notice" role="alert">
            <span>{online.errorMessage}</span>
            <button
              type="button"
              className="notice-dismiss"
              onClick={online.clearError}
              aria-label="Dismiss notice"
            >
              &times;
            </button>
          </div>
        )}

        {hasIncomingDrawOffer && (
          <section className="panel-card draw-offer-card" aria-live="polite">
            <div className="draw-offer-text">Opponent offered a draw</div>
            <div className="draw-offer-actions">
              <button
                type="button"
                className="btn-primary btn-compact"
                onClick={() => void online.respondDraw(true)}
              >
                Accept
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => void online.respondDraw(false)}
              >
                Decline
              </button>
            </div>
          </section>
        )}

        <MoveList
          history={room.history}
          result={room.result}
          clockConfig={clockConfig}
          whiteName={whiteName}
          blackName={blackName}
          eventName={`Online Room ${room.roomCode}`}
          filePrefix={`chess-online-${room.roomCode.toLowerCase()}`}
        />

        <section className="online-actions">
          <div className="panel-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={online.flipBoard}
            >
              Flip Board
            </button>

            {room.status === 'active' && (
              <button
                type="button"
                className="btn-secondary"
                disabled={hasOutgoingDrawOffer || hasIncomingDrawOffer}
                onClick={() => void online.offerDraw()}
              >
                {hasOutgoingDrawOffer ? 'Draw Offered' : 'Offer Draw'}
              </button>
            )}

            {room.status === 'finished' && (
              <button
                type="button"
                className="btn-primary"
                disabled={online.rematchRequested}
                onClick={() => void online.requestRematch()}
              >
                {online.rematchRequested ? 'Rematch requested...' : 'Rematch'}
              </button>
            )}
          </div>

          {room.status === 'active' &&
            (confirmingResign ? (
              <div className="resign-confirm-row">
                <span className="resign-confirm-label">Resign game?</span>
                <div className="resign-confirm-buttons">
                  <button
                    type="button"
                    className="btn-danger btn-compact"
                    onClick={() => {
                      setConfirmingResign(false);
                      void online.resign();
                    }}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setConfirmingResign(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmingResign(true)}
              >
                Resign
              </button>
            ))}

          <button
            type="button"
            className="btn-ghost"
            onClick={() => void online.leaveRoom()}
          >
            Leave Room
          </button>
        </section>
      </aside>

      {online.pendingPromotion && (
        <PromotionModal
          color={online.pendingPromotion.color}
          onSelect={online.confirmPromotion}
          onCancel={online.cancelPromotion}
        />
      )}
    </>
  );
}
