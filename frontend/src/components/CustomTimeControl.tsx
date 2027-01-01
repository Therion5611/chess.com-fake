import type { LocalClockConfig, SideTimeControl } from '../hooks/useChessClock';

export interface SideDraft {
  min: string;
  sec: string;
  inc: string;
}

export type CustomValidationResult =
  | { ok: true; config: LocalClockConfig }
  | { ok: false; error: string };

interface SideValidationResult {
  ok: true;
  side: SideTimeControl;
}

interface SideValidationError {
  ok: false;
  error: string;
}

export function sideDraftFromTimeControl(side: SideTimeControl): SideDraft {
  const totalSec = Math.max(0, Math.floor(side.initialMs / 1000));
  return {
    min: String(Math.floor(totalSec / 60)),
    sec: String(totalSec % 60),
    inc: String(Math.max(0, Math.floor(side.incrementMs / 1000))),
  };
}

function formatSideShort(side: SideTimeControl): string {
  const totalSec = Math.floor(side.initialMs / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const inc = Math.floor(side.incrementMs / 1000);
  const base = sec === 0 ? `${min}` : `${min}:${String(sec).padStart(2, '0')}`;
  return `${base}+${inc}`;
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

function validateSideDraft(
  draft: SideDraft,
  sideLabel: string,
): SideValidationResult | SideValidationError {
  const min = parseNonNegativeInt(draft.min);
  if (min === null) {
    return {
      ok: false,
      error: `${sideLabel} minutes must be a non-negative integer.`,
    };
  }

  const sec = parseNonNegativeInt(draft.sec);
  if (sec === null) {
    return {
      ok: false,
      error: `${sideLabel} seconds must be a non-negative integer.`,
    };
  }

  if (sec < 0 || sec > 59) {
    return {
      ok: false,
      error: `${sideLabel} seconds must be 0\u201359.`,
    };
  }

  const inc = parseNonNegativeInt(draft.inc);
  if (inc === null) {
    return {
      ok: false,
      error: `${sideLabel} increment must be a non-negative integer.`,
    };
  }

  const totalInitialSec = min * 60 + sec;
  if (totalInitialSec < 1) {
    return {
      ok: false,
      error: `${sideLabel} initial time must be at least 1 second.`,
    };
  }

  if (totalInitialSec > 10_800) {
    return {
      ok: false,
      error: `${sideLabel} initial time cannot exceed 180 minutes.`,
    };
  }

  if (inc > 300) {
    return {
      ok: false,
      error: `${sideLabel} increment cannot exceed 300 seconds.`,
    };
  }

  return {
    ok: true,
    side: {
      initialMs: totalInitialSec * 1000,
      incrementMs: inc * 1000,
    },
  };
}

export function validateCustomDrafts(
  whiteDraft: SideDraft,
  blackDraft: SideDraft,
  sameForBoth: boolean,
): CustomValidationResult {
  const whiteResult = validateSideDraft(whiteDraft, 'White');
  if (!whiteResult.ok) {
    return whiteResult;
  }

  const blackSide = sameForBoth
    ? { ...whiteResult.side }
    : (() => {
        const res = validateSideDraft(blackDraft, 'Black');
        return res;
      })();

  if (!sameForBoth && 'error' in blackSide) {
    return blackSide;
  }

  const resolvedBlack = sameForBoth
    ? whiteResult.side
    : (blackSide as SideValidationResult).side;

  const isSymmetric =
    whiteResult.side.initialMs === resolvedBlack.initialMs &&
    whiteResult.side.incrementMs === resolvedBlack.incrementMs;

  const label = isSymmetric
    ? formatSideShort(whiteResult.side)
    : `Custom (${formatSideShort(whiteResult.side)} / ${formatSideShort(resolvedBlack)})`;

  return {
    ok: true,
    config: {
      mode: 'custom',
      label,
      white: whiteResult.side,
      black: resolvedBlack,
    },
  };
}

interface CustomTimeControlProps {
  sameForBoth: boolean;
  whiteDraft: SideDraft;
  blackDraft: SideDraft;
  validationError: string | null;
  disabled: boolean;
  onToggleSameForBoth: (checked: boolean) => void;
  onSideFieldChange: (side: 'w' | 'b', field: keyof SideDraft, value: string) => void;
}

interface SideInputsRowProps {
  sideLabel: string;
  idPrefix: string;
  draft: SideDraft;
  disabled: boolean;
  mirroredNote?: boolean;
  onChange: (field: keyof SideDraft, value: string) => void;
}

function SideInputsRow({
  sideLabel,
  idPrefix,
  draft,
  disabled,
  mirroredNote,
  onChange,
}: SideInputsRowProps) {
  return (
    <div className={`custom-side-row ${mirroredNote ? 'is-mirrored' : ''}`}>
      <div className="custom-side-header">
        <span className="custom-side-label">{sideLabel}</span>
        {mirroredNote && <span className="custom-mirrored-tag">Synced</span>}
      </div>
      <div className="custom-fields-grid">
        <label className="custom-field" htmlFor={`${idPrefix}-min`}>
          <span className="custom-field-label">Min</span>
          <input
            id={`${idPrefix}-min`}
            type="text"
            inputMode="numeric"
            className="custom-input"
            value={draft.min}
            disabled={disabled}
            onChange={(e) => onChange('min', e.target.value)}
            aria-label={`${sideLabel} minutes`}
          />
        </label>
        <label className="custom-field" htmlFor={`${idPrefix}-sec`}>
          <span className="custom-field-label">Sec</span>
          <input
            id={`${idPrefix}-sec`}
            type="text"
            inputMode="numeric"
            className="custom-input"
            value={draft.sec}
            disabled={disabled}
            onChange={(e) => onChange('sec', e.target.value)}
            aria-label={`${sideLabel} seconds`}
          />
        </label>
        <label className="custom-field" htmlFor={`${idPrefix}-inc`}>
          <span className="custom-field-label">+Inc (s)</span>
          <input
            id={`${idPrefix}-inc`}
            type="text"
            inputMode="numeric"
            className="custom-input"
            value={draft.inc}
            disabled={disabled}
            onChange={(e) => onChange('inc', e.target.value)}
            aria-label={`${sideLabel} increment seconds`}
          />
        </label>
      </div>
    </div>
  );
}

/**
 * Custom asymmetric White/Black time control form with inline integer validation.
 */
export function CustomTimeControl({
  sameForBoth,
  whiteDraft,
  blackDraft,
  validationError,
  disabled,
  onToggleSameForBoth,
  onSideFieldChange,
}: CustomTimeControlProps) {
  return (
    <div className="custom-tc-panel">
      <label className="custom-sync-toggle">
        <input
          type="checkbox"
          checked={sameForBoth}
          disabled={disabled}
          onChange={(e) => onToggleSameForBoth(e.target.checked)}
        />
        <span>Same for both sides</span>
      </label>

      <SideInputsRow
        sideLabel="White"
        idPrefix="tc-white"
        draft={whiteDraft}
        disabled={disabled}
        onChange={(field, value) => onSideFieldChange('w', field, value)}
      />

      <SideInputsRow
        sideLabel="Black"
        idPrefix="tc-black"
        draft={sameForBoth ? whiteDraft : blackDraft}
        disabled={disabled || sameForBoth}
        mirroredNote={sameForBoth}
        onChange={(field, value) => onSideFieldChange('b', field, value)}
      />

      {validationError && (
        <p className="custom-tc-error" role="alert">
          {validationError}
        </p>
      )}
    </div>
  );
}
