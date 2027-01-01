import { useState, type FormEvent } from 'react';
import { TIME_CONTROL_GROUPS } from '../hooks/useChessClock';
import type { Color, TimeControl } from '../types';

type PreferredColor = Color | 'random';

interface RoomLobbyProps {
  playerName: string;
  isBusy: boolean;
  errorMessage: string | null;
  onChangePlayerName: (name: string) => void;
  onClearError: () => void;
  onCreateRoom: (params: {
    name: string;
    preferredColor: PreferredColor;
    timeControl: TimeControl;
  }) => Promise<boolean>;
  onJoinRoom: (params: { roomCode: string; name: string }) => Promise<boolean>;
}

const COLOR_OPTIONS: Array<{ id: PreferredColor; label: string }> = [
  { id: 'w', label: 'White' },
  { id: 'b', label: 'Black' },
  { id: 'random', label: 'Random' },
];

const DEFAULT_ONLINE_TIME_CONTROL: TimeControl = {
  initialMs: 300_000,
  incrementMs: 0,
  label: '5+0',
};

/**
 * Online multiplayer lobby card for creating or joining a 6-character room.
 */
export function RoomLobby({
  playerName,
  isBusy,
  errorMessage,
  onChangePlayerName,
  onClearError,
  onCreateRoom,
  onJoinRoom,
}: RoomLobbyProps) {
  const [preferredColor, setPreferredColor] = useState<PreferredColor>('random');
  const [selectedTimeControl, setSelectedTimeControl] = useState<TimeControl>(
    DEFAULT_ONLINE_TIME_CONTROL,
  );
  const [roomCodeInput, setRoomCodeInput] = useState('');

  const handleCreateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    await onCreateRoom({
      name: playerName,
      preferredColor,
      timeControl: selectedTimeControl,
    });
  };

  const handleJoinSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    await onJoinRoom({
      roomCode: roomCodeInput,
      name: playerName,
    });
  };

  return (
    <main className="lobby-stage" aria-label="Online multiplayer lobby">
      <div className="lobby-container">
        <div className="lobby-header">
          <h2 className="lobby-title">Play Online</h2>
        </div>

        {errorMessage && (
          <div className="inline-notice" role="alert">
            <span>{errorMessage}</span>
            <button
              type="button"
              className="notice-dismiss"
              onClick={onClearError}
              aria-label="Dismiss notice"
            >
              &times;
            </button>
          </div>
        )}

        <section className="panel-card">
          <label className="lobby-field" htmlFor="online-player-name">
            <span className="bot-setup-label">Your Name</span>
            <input
              id="online-player-name"
              type="text"
              className="lobby-input"
              maxLength={24}
              placeholder="Player"
              value={playerName}
              disabled={isBusy}
              onChange={(event) => onChangePlayerName(event.target.value)}
            />
          </label>
        </section>

        <div className="lobby-grid">
          <form className="panel-card lobby-card" onSubmit={(e) => void handleCreateSubmit(e)}>
            <div className="panel-card-header">
              <h3 className="panel-card-title">Create Room</h3>
            </div>

            <div className="bot-setup-group">
              <span className="bot-setup-label">Side</span>
              <div className="bot-choice-row">
                {COLOR_OPTIONS.map((opt) => {
                  const isSelected = preferredColor === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`preset-pill ${isSelected ? 'is-selected' : ''}`}
                      disabled={isBusy}
                      aria-pressed={isSelected}
                      onClick={() => setPreferredColor(opt.id)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bot-setup-group">
              <span className="bot-setup-label">Time Control</span>
              <div className="time-control-groups">
                {TIME_CONTROL_GROUPS.map((group) => (
                  <div key={group.category} className="time-control-group">
                    <span className="time-control-category">{group.category}</span>
                    <div className="time-control-pills">
                      {group.presets.map((preset) => {
                        const isSelected = selectedTimeControl.label === preset.label;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`preset-pill ${isSelected ? 'is-selected' : ''}`}
                            disabled={isBusy}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedTimeControl(preset)}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="btn-primary lobby-submit-btn"
              disabled={isBusy}
            >
              {isBusy ? 'Connecting...' : 'Create Room'}
            </button>
          </form>

          <form className="panel-card lobby-card" onSubmit={(e) => void handleJoinSubmit(e)}>
            <div className="panel-card-header">
              <h3 className="panel-card-title">Join Room</h3>
            </div>

            <label className="lobby-field" htmlFor="online-room-code">
              <span className="bot-setup-label">Room Code</span>
              <input
                id="online-room-code"
                type="text"
                className="lobby-input lobby-code-input"
                maxLength={6}
                placeholder="6-CHAR CODE"
                autoComplete="off"
                spellCheck={false}
                value={roomCodeInput}
                disabled={isBusy}
                onChange={(event) => {
                  const next = event.target.value
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, '')
                    .slice(0, 6);
                  setRoomCodeInput(next);
                  if (errorMessage) {
                    onClearError();
                  }
                }}
              />
            </label>

            <button
              type="submit"
              className="btn-secondary lobby-submit-btn"
              disabled={isBusy || roomCodeInput.trim().length !== 6}
            >
              {isBusy ? 'Joining...' : 'Join Room'}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
