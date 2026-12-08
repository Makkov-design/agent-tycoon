import { useTranslation } from 'react-i18next';
import { EFFORTS } from '@agent-tycoon/shared';
import type { AgentProfile, Effort } from '@agent-tycoon/shared';
import { Select } from './kit/Select';

/** The longest notes the server accepts (`hire` and `set_profile`). */
export const NOTES_MAX = 2000;
/** The longest model name the server accepts. */
export const MODEL_MAX = 100;

/** A profile as the form holds it: empty model or effort means «as in the office». */
export interface ProfileDraft {
  model: string;
  effort: Effort | '';
  notes: string;
}

export const EMPTY_DRAFT: ProfileDraft = { model: '', effort: '', notes: '' };

export function draftOf(profile: AgentProfile): ProfileDraft {
  return { model: profile.model ?? '', effort: profile.effort ?? '', notes: profile.notes };
}

/**
 * The profile a draft stands for: empty fields go back to the office's setting (null). Model and
 * notes are trimmed, as the server stores them.
 */
export function profileOf(draft: ProfileDraft): AgentProfile {
  const model = draft.model.trim();
  return { model: model || null, effort: draft.effort || null, notes: draft.notes.trim() };
}

/** Only what the draft changes in `before`, ready for `set_profile`; empty when nothing changed. */
export function profileChange(before: AgentProfile, draft: ProfileDraft): Partial<AgentProfile> {
  const after = profileOf(draft);
  return {
    ...(after.model !== before.model ? { model: after.model } : {}),
    ...(after.effort !== before.effort ? { effort: after.effort } : {}),
    ...(after.notes !== before.notes ? { notes: after.notes } : {}),
  };
}

/** Ready-made profiles: the office's way, quick small changes, or careful work with tests. */
export const PRESETS = ['office', 'quick', 'careful'] as const;
export type Preset = (typeof PRESETS)[number];

const PRESET_EFFORT: Record<Preset, Effort | ''> = { office: '', quick: 'low', careful: 'high' };

/** The draft a preset gives; the model is left as it was (the office's unless one was typed). */
export function applyPreset(draft: ProfileDraft, preset: Preset, notes: string): ProfileDraft {
  return { ...draft, effort: PRESET_EFFORT[preset], notes: preset === 'office' ? '' : notes };
}

/**
 * Model, effort and notes of an agent, shared by the hiring dialog and the agent card. Empty model
 * and «as in the office» effort keep the office's settings, shown as the placeholder. The preset
 * buttons are left out where the presets are offered as cards of their own (`presets={false}`).
 */
export function ProfileFields({
  draft,
  onChange,
  office,
  compact = false,
  presets = true,
}: {
  draft: ProfileDraft;
  onChange: (draft: ProfileDraft) => void;
  office: { model: string; effort: Effort };
  compact?: boolean;
  presets?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={compact ? 'profile-fields profile-fields--compact' : 'profile-fields'}>
      {presets && (
        <div className="profile-fields__presets" role="group" aria-label={t('profile.presets')}>
          <span className="muted">{t('profile.presets')}</span>
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="btn btn--small btn--ghost"
              data-preset={preset}
              title={t(`profile.presetHint.${preset}`)}
              onClick={() => onChange(applyPreset(draft, preset, t(`profile.presetNotes.${preset}`)))}
            >
              {t(`profile.preset.${preset}`)}
            </button>
          ))}
        </div>
      )}
      <div className="settings__row">
        <label className="field">
          <span>{t('profile.model')}</span>
          <input
            className="input"
            value={draft.model}
            maxLength={MODEL_MAX}
            placeholder={t('profile.asOffice', { value: office.model })}
            onChange={(e) => onChange({ ...draft, model: e.target.value })}
            data-testid="profile-model"
          />
        </label>
        <label className="field">
          <span>{t('profile.effort')}</span>
          <Select<Effort | ''>
            value={draft.effort}
            onChange={(effort) => onChange({ ...draft, effort })}
            label={t('profile.effort')}
            options={[
              { value: '', label: t('profile.asOffice', { value: t(`effortLevel.${office.effort}`) }) },
              ...EFFORTS.map((level) => ({ value: level, label: t(`effortLevel.${level}`) })),
            ]}
            testId="profile-effort"
          />
        </label>
      </div>
      <label className="field">
        <span>{t('profile.notes')}</span>
        <textarea
          className="input"
          rows={compact ? 3 : 4}
          maxLength={NOTES_MAX}
          value={draft.notes}
          placeholder={t('profile.notesPlaceholder')}
          onChange={(e) => onChange({ ...draft, notes: e.target.value })}
          data-testid="profile-notes"
        />
        <small>{t('profile.notesHint', { count: draft.notes.length, max: NOTES_MAX })}</small>
      </label>
    </div>
  );
}
