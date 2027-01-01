import { useEffect, useMemo, useState } from 'react';
import {
  TIME_CONTROL_GROUPS,
  createSymmetricClockConfig,
  isSymmetricClockConfig,
  isUnlimitedClockConfig,
  type LocalClockConfig,
} from '../hooks/useChessClock';
import {
  CustomTimeControl,
  sideDraftFromTimeControl,
  validateCustomDrafts,
  type SideDraft,
} from './CustomTimeControl';

interface TimeControlPanelProps {
  selectedClockConfig: LocalClockConfig;
  canChangeTimeControlNow: boolean;
  onSelectClockConfig: (config: LocalClockConfig) => void;
  embedded?: boolean;
  onValidationChange?: (isValid: boolean) => void;
}

const DEFAULT_CUSTOM_DRAFT: SideDraft = { min: '5', sec: '0', inc: '0' };

/**
 * Time control selector with No Clock, Bullet, Blitz, Rapid presets and Custom mode.
 */
export function TimeControlPanel({
  selectedClockConfig,
  canChangeTimeControlNow,
  onSelectClockConfig,
  embedded = false,
  onValidationChange,
}: TimeControlPanelProps) {
  const [isCustomOpen, setIsCustomOpen] = useState(
    selectedClockConfig.mode === 'custom',
  );
  const [hasEditedCustom, setHasEditedCustom] = useState(false);
  const [sameForBoth, setSameForBoth] = useState(true);
  const [whiteDraft, setWhiteDraft] = useState<SideDraft>(DEFAULT_CUSTOM_DRAFT);
  const [blackDraft, setBlackDraft] = useState<SideDraft>(DEFAULT_CUSTOM_DRAFT);

  const showCustomPanel = isCustomOpen || selectedClockConfig.mode === 'custom';
  const isLocked = !canChangeTimeControlNow;

  const validation = useMemo(
    () => validateCustomDrafts(whiteDraft, blackDraft, sameForBoth),
    [whiteDraft, blackDraft, sameForBoth],
  );
  const isTimeControlValid = !showCustomPanel || validation.ok;

  useEffect(() => {
    onValidationChange?.(isTimeControlValid);
  }, [isTimeControlValid, onValidationChange]);

  const handlePresetClick = (
    preset: (typeof TIME_CONTROL_GROUPS)[number]['presets'][number],
  ) => {
    if (isLocked) {
      return;
    }
    setIsCustomOpen(false);
    onSelectClockConfig(createSymmetricClockConfig(preset));
  };

  const handleOpenCustom = () => {
    if (isLocked) {
      return;
    }

    let nextWhite = whiteDraft;
    let nextBlack = blackDraft;
    let nextSame = sameForBoth;

    if (!hasEditedCustom && !isUnlimitedClockConfig(selectedClockConfig)) {
      nextWhite = sideDraftFromTimeControl(selectedClockConfig.white);
      nextBlack = sideDraftFromTimeControl(selectedClockConfig.black);
      nextSame = isSymmetricClockConfig(selectedClockConfig);
      setWhiteDraft(nextWhite);
      setBlackDraft(nextBlack);
      setSameForBoth(nextSame);
    }

    setIsCustomOpen(true);

    const check = validateCustomDrafts(nextWhite, nextBlack, nextSame);
    if (check.ok) {
      onSelectClockConfig(check.config);
    }
  };

  const handleToggleSameForBoth = (checked: boolean) => {
    if (isLocked) {
      return;
    }
    setHasEditedCustom(true);
    setSameForBoth(checked);

    const nextBlack = checked ? { ...whiteDraft } : blackDraft;
    if (checked) {
      setBlackDraft(nextBlack);
    }

    const check = validateCustomDrafts(whiteDraft, nextBlack, checked);
    if (check.ok) {
      onSelectClockConfig(check.config);
    }
  };

  const handleSideFieldChange = (
    side: 'w' | 'b',
    field: keyof SideDraft,
    value: string,
  ) => {
    if (isLocked) {
      return;
    }
    setHasEditedCustom(true);

    let nextWhite = whiteDraft;
    let nextBlack = blackDraft;

    if (side === 'w') {
      nextWhite = { ...whiteDraft, [field]: value };
      setWhiteDraft(nextWhite);
      if (sameForBoth) {
        nextBlack = { ...nextWhite };
        setBlackDraft(nextBlack);
      }
    } else {
      nextBlack = { ...blackDraft, [field]: value };
      setBlackDraft(nextBlack);
    }

    const check = validateCustomDrafts(nextWhite, nextBlack, sameForBoth);
    if (check.ok) {
      onSelectClockConfig(check.config);
    }
  };

  const content = (
    <>
      {embedded ? (
        <span className="bot-setup-label">Time Control</span>
      ) : (
        <div className="panel-card-header">
          <h2 className="panel-card-title">Time Control</h2>
        </div>
      )}

      <div className="time-control-groups">
        {TIME_CONTROL_GROUPS.map((group) => (
          <div key={group.category} className="time-control-group">
            <span className="time-control-category">{group.category}</span>
            <div className="time-control-pills">
              {group.presets.map((preset) => {
                const isSelected =
                  !showCustomPanel &&
                  selectedClockConfig.mode !== 'custom' &&
                  selectedClockConfig.label === preset.label;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`preset-pill ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => handlePresetClick(preset)}
                    disabled={isLocked}
                    aria-pressed={isSelected}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        <div className="time-control-group">
          <span className="time-control-category">Custom</span>
          <div className="time-control-pills">
            <button
              type="button"
              className={`preset-pill ${showCustomPanel ? 'is-selected' : ''}`}
              onClick={handleOpenCustom}
              disabled={isLocked}
              aria-pressed={showCustomPanel}
            >
              Custom
            </button>
          </div>
        </div>
      </div>

      {showCustomPanel && (
        <CustomTimeControl
          sameForBoth={sameForBoth}
          whiteDraft={whiteDraft}
          blackDraft={blackDraft}
          validationError={validation.ok ? null : validation.error}
          disabled={isLocked}
          onToggleSameForBoth={handleToggleSameForBoth}
          onSideFieldChange={handleSideFieldChange}
        />
      )}
    </>
  );

  if (embedded) {
    return <div className="bot-setup-group time-control-embedded">{content}</div>;
  }

  return (
    <section className="panel-card time-control-card" aria-label="Time control">
      {content}
    </section>
  );
}
