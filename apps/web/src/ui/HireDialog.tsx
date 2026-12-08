import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE, ROLES } from '@agent-tycoon/shared';
import type { Role, World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { EMPTY_DRAFT, PRESETS, ProfileFields, applyPreset, profileOf } from './ProfileFields';
import type { Preset, ProfileDraft } from './ProfileFields';
import { ChoiceCards } from './kit/ChoiceCards';
import { Dialog } from './kit/Dialog';
import { Disclosure } from './kit/Disclosure';
import { Steps } from './kit/Steps';

/** The longest name the server accepts for a new agent. */
const NAME_MAX = 40;

/** Each role's mark, in the hiring dialog and wherever a role is shown as a card. */
export const ROLE_ICON: Record<Role, IconName> = {
  pm: 'rolePm',
  architect: 'roleArchitect',
  developer: 'roleDeveloper',
  qa: 'roleQa',
  designer: 'design',
};

const STEPS = ['role', 'profile'] as const;

/**
 * Hiring is creating an agent profile (decision 16), in two short steps (decision 33): first
 * who (the role, each saying what it does and how many the team has), then how (a name, a way
 * of working from three presets, and the model, effort and notes folded away). Only the role is
 * needed: everything else has a default. Once the new agent joins, the dialog closes and the
 * agent's card opens over the office.
 */
export function HireDialog({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const notice = useGame((s) => s.notice);
  const close = () => useGame.getState().openPanel(null);
  const [step, setStep] = useState(0);
  const [role, setRole] = useState<Role>('developer');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_DRAFT);
  const office = world.settings.agents;
  const count = world.agents.length;
  const full = count >= BALANCE.maxAgents;
  // The team as it was when «Hire» was pressed and the role asked for: a newcomer of that role is
  // the one just hired. While it is set a second press sends nothing; a refusal (shown as a
  // toast) clears it and keeps what was typed.
  const pending = useRef<{ team: Set<string>; role: Role } | null>(null);

  useEffect(() => {
    const asked = pending.current;
    if (!asked) return;
    const hired = world.agents.find((a) => !asked.team.has(a.id) && a.role === asked.role);
    if (!hired) return;
    pending.current = null;
    const game = useGame.getState();
    game.openPanel(null);
    game.selectAgent(hired.id);
  }, [world.agents]);

  useEffect(() => {
    if (notice) pending.current = null;
  }, [notice]);

  const hire = () => {
    if (full || pending.current) return;
    const profile = profileOf(draft);
    pending.current = { team: new Set(world.agents.map((a) => a.id)), role };
    // An older refusal still on screen would hide this one's: the answer to this hire is what counts.
    useGame.getState().dismissNotice();
    send({
      type: 'hire',
      role,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(profile.model ? { model: profile.model } : {}),
      ...(profile.effort ? { effort: profile.effort } : {}),
      ...(profile.notes ? { notes: profile.notes } : {}),
    });
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (step === 0) {
      if (!full) setStep(1);
    } else hire();
  };

  const presetNotes = (preset: Preset) => t(`profile.presetNotes.${preset}`);
  // The preset the fields still match; none once the effort or notes were changed by hand.
  const preset =
    PRESETS.find((p) => {
      const made = applyPreset(draft, p, presetNotes(p));
      return made.effort === draft.effort && made.notes === draft.notes;
    }) ?? null;
  const settings = [
    draft.model.trim() || office.model,
    t(`effortLevel.${draft.effort || office.effort}`),
    ...(draft.notes.trim() ? [t('hire.withNotes')] : []),
  ].join(' · ');

  return (
    <Dialog
      title={t('hire.title')}
      subtitle={<Steps steps={STEPS.map((s) => t(`hire.step.${s}`))} current={step} onStep={setStep} />}
      onClose={close}
      onSubmit={submit}
      className="hire"
      testId="hire-form"
      footerStart={
        step === 0 ? (
          <span className="muted" data-testid="hire-count">
            {t('hire.count', { count, max: BALANCE.maxAgents })}
          </span>
        ) : (
          <button type="button" className="btn btn--ghost" onClick={() => setStep(0)} data-testid="hire-back">
            <Icon name="arrowLeft" /> {t('hire.back')}
          </button>
        )
      }
      footer={
        step === 0 ? (
          <>
            <button type="button" className="btn btn--ghost" onClick={close}>
              {t('dialog.cancel')}
            </button>
            <button type="submit" className="btn btn--primary" disabled={full} data-testid="hire-next">
              {t('hire.next')} <Icon name="arrowRight" />
            </button>
          </>
        ) : (
          <button type="submit" className="btn btn--primary" disabled={full} data-testid="hire-submit">
            <Icon name="hire" /> {t('hire.submit')}
          </button>
        )
      }
    >
      {step === 0 ? (
        <>
          {full && (
            <div className="notice notice--warn" role="status">
              <Icon name="warning" className="notice__ico" />
              <span className="notice__text">{t('hire.teamFull', { max: BALANCE.maxAgents })}</span>
            </div>
          )}
          <ChoiceCards
            name="hire-role"
            label={t('hire.step.role')}
            value={role}
            onChange={setRole}
            onConfirm={(r) => {
              setRole(r);
              if (!full) setStep(1);
            }}
            disabled={full}
            options={ROLES.map((r) => {
              const inTeam = world.agents.filter((a) => a.role === r).length;
              return {
                value: r,
                title: t(`role.${r}`),
                text: t(`hire.about.${r}`),
                icon: <Icon name={ROLE_ICON[r]} />,
                aside: inTeam > 0 ? t('hire.inTeam', { count: inTeam }) : t('hire.inTeamNone'),
                className: `role--${r}`,
                testId: `hire-role-${r}`,
              };
            })}
          />
        </>
      ) : (
        <>
          <div className={`choice choice--static role--${role}`} data-testid="hire-who">
            <span className="choice__icon">
              <Icon name={ROLE_ICON[role]} />
            </span>
            <span className="choice__body">
              <span className="choice__title">{t(`role.${role}`)}</span>
              <span className="choice__text">{t(`hire.about.${role}`)}</span>
            </span>
          </div>
          <label className="field">
            <span>{t('hire.name')}</span>
            <input
              className="input"
              value={name}
              maxLength={NAME_MAX}
              placeholder={t('hire.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              data-testid="hire-name"
            />
          </label>
          <div className="field">
            <span>{t('hire.style')}</span>
            <ChoiceCards
              name="hire-style"
              label={t('hire.style')}
              layout="grid"
              value={preset}
              onChange={(p) => setDraft(applyPreset(draft, p, presetNotes(p)))}
              options={PRESETS.map((p) => ({
                value: p,
                title: t(`profile.preset.${p}`),
                text: t(`profile.presetHint.${p}`),
                testId: `hire-style-${p}`,
              }))}
            />
          </div>
          <Disclosure title={t('hire.advanced')} summary={settings} testId="hire-advanced">
            <ProfileFields draft={draft} onChange={setDraft} office={office} presets={false} />
          </Disclosure>
          {world.settings.mode !== 'real' && <p className="hint hint--small">{t('profile.simHint')}</p>}
        </>
      )}
    </Dialog>
  );
}
