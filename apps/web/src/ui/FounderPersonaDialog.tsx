import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FOUNDER_BRAINS, FOUNDER_MANNERS, MAX_FOUNDER_CUSTOM, MAX_FOUNDER_NAME } from '@agent-tycoon/shared';
import type {
  FounderAddress,
  FounderBrain,
  FounderManner,
  FounderPersona,
  World,
} from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { ChoiceCards } from './kit/ChoiceCards';
import { Dialog } from './kit/Dialog';
import { Disclosure } from './kit/Disclosure';
import { Segmented } from './kit/Segmented';
import { Switch } from './kit/Switch';
import { Icon } from './Icon';
import { Mannequin } from './Mannequin';

/** The persona fields that changed, as `set_founder` takes them; nothing when none did. */
export function personaChanges(
  before: FounderPersona,
  after: FounderPersona,
): Partial<FounderPersona> | null {
  const changed: Partial<FounderPersona> = {};
  for (const key of Object.keys(after) as (keyof FounderPersona)[])
    if (after[key] !== before[key]) Object.assign(changed, { [key]: after[key] });
  return Object.keys(changed).length > 0 ? changed : null;
}

/**
 * «Character» (milestone 26): who the founder is to the owner. Its name, the manner it speaks in
 * (four to pick from, or the owner's own words), whether it says «ты» or «вы», what it tells on
 * its own (everything, or only what waits; reminders), and which Claude answers for it. Saved
 * together with «Save»; nothing changes until then.
 */
export function FounderPersonaDialog({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const onServer = useGame((s) => s.backend === 'server');
  const close = () => useUi.getState().setPersonaOpen(false);
  const { founder } = world;
  const [name, setName] = useState(founder.name ?? '');
  const [persona, setPersona] = useState<FounderPersona>({ ...founder.persona });
  const [autoApprove, setAutoApprove] = useState(world.settings.agents.autoApprovePlans);
  const real = world.settings.mode === 'real';
  const patch = (change: Partial<FounderPersona>) => setPersona((p) => ({ ...p, ...change }));

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanName = name.trim().slice(0, MAX_FOUNDER_NAME) || null;
    const changes = personaChanges(founder.persona, persona);
    if (cleanName !== founder.name || changes)
      send({
        type: 'set_founder',
        ...(cleanName !== founder.name ? { name: cleanName } : {}),
        ...(changes ? { persona: changes } : {}),
      });
    // Plans approving themselves is the agents' setting (⚙ → Work); it is offered here because
    // it is the founder's habit the owner feels most.
    if (onServer && autoApprove !== world.settings.agents.autoApprovePlans)
      send({ type: 'configure', autoApprovePlans: autoApprove });
    close();
  };

  return (
    <Dialog
      title={t('persona.title')}
      subtitle={t('persona.subtitle')}
      size="m"
      onClose={close}
      onSubmit={save}
      testId="persona-dialog"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={close}>
            {t('persona.cancel')}
          </button>
          <button type="submit" className="btn btn--primary" data-testid="persona-save">
            {t('persona.save')}
          </button>
        </>
      }
    >
      <label className="field">
        {t('persona.name')}
        <input
          className="input"
          value={name}
          maxLength={MAX_FOUNDER_NAME}
          placeholder={t('founder.default_name')}
          onChange={(e) => setName(e.target.value)}
          data-testid="persona-name"
          autoFocus
        />
      </label>
      <div className="field">
        <span>{t('persona.look')}</span>
        <div className="persona__look">
          <span className="founder__avatar founder__avatar--big" aria-hidden="true">
            <Mannequin outfit={founder.look} frame="bust" scale={2} />
          </span>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => useUi.getState().setWardrobeOpen(true)}
            data-testid="persona-wardrobe"
          >
            <Icon name="wardrobe" /> {t('persona.wardrobe')}
          </button>
        </div>
      </div>
      <div className="field">
        <span>{t('persona.manner')}</span>
        <ChoiceCards<FounderManner>
          name="founder-manner"
          label={t('persona.manner')}
          options={FOUNDER_MANNERS.map((manner) => ({
            value: manner,
            title: t(`persona.manners.${manner}.title`),
            text: t(`persona.manners.${manner}.text`),
            testId: `persona-manner-${manner}`,
          }))}
          value={persona.manner}
          onChange={(manner) => patch({ manner })}
        />
        {persona.manner === 'custom' && (
          <textarea
            className="input persona__custom"
            rows={3}
            value={persona.custom}
            maxLength={MAX_FOUNDER_CUSTOM}
            placeholder={t('persona.customPlaceholder')}
            onChange={(e) => patch({ custom: e.target.value })}
            aria-label={t('persona.manners.custom.title')}
            data-testid="persona-custom"
          />
        )}
      </div>
      <div className="field">
        <span>{t('persona.address')}</span>
        <Segmented<FounderAddress>
          options={[
            { id: 'informal', label: t('persona.informal'), testId: 'persona-address-informal' },
            { id: 'formal', label: t('persona.formal'), testId: 'persona-address-formal' },
          ]}
          value={persona.address}
          onChange={(address) => patch({ address })}
          label={t('persona.address')}
        />
        <small className="hint hint--small">{t('persona.addressHint')}</small>
      </div>
      <div className="persona__switches">
        <Switch
          checked={persona.reportAll}
          onChange={(reportAll) => patch({ reportAll })}
          label={t('persona.reportAll')}
          hint={t('persona.reportAllHint')}
          testId="persona-report-all"
        />
        <Switch
          checked={persona.remind}
          onChange={(remind) => patch({ remind })}
          label={t('persona.remind')}
          hint={t('persona.remindHint')}
          testId="persona-remind"
        />
        {real && onServer && (
          <Switch
            checked={autoApprove}
            onChange={setAutoApprove}
            label={t('settings.autoApprove')}
            hint={t('persona.autoApproveHint')}
            testId="persona-auto-approve"
          />
        )}
      </div>
      <Disclosure
        title={t('persona.brain')}
        summary={t(`persona.brains.${persona.brain}.title`)}
        testId="persona-brain"
      >
        <ChoiceCards<FounderBrain>
          name="founder-brain"
          label={t('persona.brain')}
          options={FOUNDER_BRAINS.map((brain) => ({
            value: brain,
            title: t(`persona.brains.${brain}.title`),
            text: t(`persona.brains.${brain}.text`),
            icon: <Icon name={brain === 'haiku' ? 'feed' : 'star'} />,
            testId: `persona-brain-${brain}`,
          }))}
          value={persona.brain}
          onChange={(brain) => patch({ brain })}
          layout="grid"
        />
        <p className="hint hint--small">
          {real
            ? t('persona.brainCost', { cost: world.stats.founder.costUsd.toFixed(2) })
            : t('persona.brainDemo')}
        </p>
      </Disclosure>
    </Dialog>
  );
}
