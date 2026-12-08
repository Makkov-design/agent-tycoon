import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FOUNDER_MANNERS,
  MAX_FOUNDER_CUSTOM,
  MAX_FOUNDER_NAME,
  copyOutfit,
  sameOutfit,
} from '@agent-tycoon/shared';
import type { FounderAddress, FounderManner, FounderPersona, Outfit, World } from '@agent-tycoon/shared';
import { LOCALES, setLocale } from '../i18n';
import type { Locale } from '../i18n';
import { useReadiness } from '../state/readiness';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { personaChanges } from './FounderPersonaDialog';
import { ChoiceCards } from './kit/ChoiceCards';
import { Segmented } from './kit/Segmented';
import { Steps } from './kit/Steps';
import { Switch } from './kit/Switch';
import { StyleSwitch } from './LookSwitch';
import { Mannequin } from './Mannequin';
import { Modal, ModalTitle } from './Modal';
import { Icon, withIcons } from './Icon';
import { PRESETS, presetOutfit, randomLook } from './wardrobe';
import { WardrobeEditor } from './WardrobeEditor';

const REAL_MODE_SNIPPET = `AGENT_TYCOON_REPO=/path/to/your/repo pnpm dev`;

/** The three steps of «Create yourself»; only the first is needed to open the office. */
const STEPS = ['you', 'look', 'character'] as const;

/**
 * The first screen, «Create yourself» (milestone 27, plan §5.1): three short steps. «You»: one
 * sentence on what the office is for, the demo labelled as a simulation, the founder standing
 * there with a die to throw, the names, the language and the interface style. «Look»: the
 * wardrobe. «Character»: the founder's manner and habits. «Open the office» works from every step
 * and starts the guided first task; «Skip» goes straight to the office. The real agents' card opens
 * the «Readiness» screen (milestone 23) when the office runs on the server.
 */
export function StartScreen({ world }: { world: World }) {
  const { t, i18n } = useTranslation();
  const send = useGame((s) => s.send);
  const finish = useGame((s) => s.finishOnboarding);
  const startGuide = useUi((s) => s.startGuide);
  const [step, setStep] = useState(0);
  // The names, the look, the character and the habit of approving plans are the office's until the
  // owner touches them, so a world that arrives after the screen opened (the server's snapshot
  // replacing the browser's stand-in) shows its own founder, and leaving sends nothing of the
  // stand-in back over it.
  const [typedName, setName] = useState<string | null>(null);
  const [typedFounder, setFounder] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Outfit | null>(null);
  const [habits, setHabits] = useState<Partial<FounderPersona>>({});
  const [approving, setAutoApprove] = useState<boolean | null>(null);
  const name = typedName ?? world.company.name;
  const founder = typedFounder ?? world.founder.name ?? '';
  const look = chosen ?? world.founder.look;
  const persona: FounderPersona = { ...world.founder.persona, ...habits };
  const autoApprove = approving ?? world.settings.agents.autoApprovePlans;
  const setLook = (next: Outfit) => setChosen(copyOutfit(next));
  const [realHint, setRealHint] = useState(false);
  const real = world.settings.mode === 'real';
  // On the server the game connects real agents itself, on the «Readiness» screen; the office
  // running in the browser alone can only say how to start the server.
  const server = useGame((s) => s.backend === 'server');
  const patch = (change: Partial<FounderPersona>) => setHabits((h) => ({ ...h, ...change }));

  /** Sends what the owner chose: the company's name, and the founder's name, look and character in one. */
  const commit = () => {
    const clean = name.trim();
    if (clean && clean !== world.company.name) send({ type: 'rename_company', name: clean });
    const who = founder.trim().slice(0, MAX_FOUNDER_NAME) || null;
    const dressed = chosen !== null && !sameOutfit(chosen, world.founder.look);
    const changes = personaChanges(world.founder.persona, persona);
    if (who !== world.founder.name || dressed || changes)
      send({
        type: 'set_founder',
        ...(who !== world.founder.name ? { name: who } : {}),
        ...(dressed ? { look } : {}),
        ...(changes ? { persona: changes } : {}),
      });
    if (server && autoApprove !== world.settings.agents.autoApprovePlans)
      send({ type: 'configure', autoApprovePlans: autoApprove });
  };
  const close = (guide: boolean) => {
    commit();
    finish();
    if (guide) startGuide();
  };
  const connectReal = () => {
    if (!server) return setRealHint(true);
    close(false);
    useReadiness.getState().show();
  };

  return (
    // Not dismissible by Escape or the backdrop: the screen is left through its buttons, which save the choices.
    <Modal className="modal--start" cardClassName="modal__card--start">
      <div className="start__top">
        <span className="logo logo--big">AT</span>
        <div>
          <ModalTitle className="start__title">Agent Tycoon</ModalTitle>
          <div className="muted">{t('start.subtitle')}</div>
        </div>
      </div>
      <div className="start__steps">
        <Steps steps={STEPS.map((s) => t(`start.step.${s}`))} current={step} onStep={setStep} />
      </div>
      {step === 0 && (
        <div data-testid="start-step-you">
          <p className="start__pitch" data-testid="start-pitch">
            {t('start.pitchBefore')} <b>{t('start.pitchBold')}</b> {t('start.pitchAfter')}
          </p>
          <div className="modes">
            <div className={`mode ${real ? '' : 'is-on'}`} data-testid="mode-sim">
              <span className="mode__title">
                <Icon name="demo" /> {t('start.simTitle')}
              </span>
              <span className="mode__text">{t('start.simText')}</span>
              <span className="mode__note mode__note--sim">{t('start.simNote')}</span>
            </div>
            <button
              type="button"
              className={`mode ${real ? 'is-on' : ''}`}
              onClick={connectReal}
              data-testid="mode-real"
            >
              <span className="mode__title">
                <Icon name="robot" /> {t('start.realTitle')}
              </span>
              <span className="mode__text">{t('start.realText')}</span>
              <span className="mode__note">
                {real ? t('start.realNow') : t(server ? 'start.realConnect' : 'start.realNote')}
              </span>
              {realHint && !real && (
                <>
                  <span className="mode__text">{withIcons(t('start.realHint'))}</span>
                  <pre className="snippet">{REAL_MODE_SNIPPET}</pre>
                </>
              )}
            </button>
          </div>
          <div className="start__you">
            <div className="start__figure">
              <div className="podium podium--small" title={t('start.youHint')}>
                <Mannequin outfit={look} scale={3} blink testId="start-mannequin" />
              </div>
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => setLook(randomLook())}
                title={t('start.youHint')}
                data-testid="start-random"
              >
                <Icon name="dice" /> {t('start.random')}
              </button>
            </div>
            <div className="start__form">
              <label className="field">
                {t('start.company')}
                <input
                  className="input"
                  value={name}
                  maxLength={40}
                  placeholder={t('start.companyPlaceholder')}
                  onChange={(e) => setName(e.target.value)}
                  data-testid="start-company"
                  autoFocus
                />
              </label>
              <label className="field">
                {t('start.founder')}
                <input
                  className="input"
                  value={founder}
                  maxLength={MAX_FOUNDER_NAME}
                  placeholder={t('founder.default_name')}
                  onChange={(e) => setFounder(e.target.value)}
                  title={t('start.founderHint')}
                  data-testid="start-founder"
                />
              </label>
              <label className="field">
                {t('start.language')}
                <div className="segmented">
                  {LOCALES.map((l) => (
                    <button
                      key={l}
                      type="button"
                      className={`btn ${i18n.language === l ? 'btn--active' : ''}`}
                      onClick={() => setLocale(l as Locale)}
                    >
                      {l === 'ru' ? 'Русский' : 'English'}
                    </button>
                  ))}
                </div>
              </label>
              <div className="field">
                <span>{t('look.style')}</span>
                <StyleSwitch />
              </div>
            </div>
          </div>
          <p className="muted start__look">{withIcons(t('look.note'))}</p>
        </div>
      )}
      {step === 1 && (
        <div className="start__wardrobe" data-testid="start-step-look">
          <div className="wardrobe__side">
            <div className="podium">
              <Mannequin outfit={look} scale={4} blink testId="start-mannequin" />
            </div>
            <div className="presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="chip"
                  onClick={() => setLook(presetOutfit(preset, look))}
                  data-testid={`wardrobe-preset-${preset}`}
                >
                  {t(`wardrobe.preset.${preset}`)}
                </button>
              ))}
              <button
                type="button"
                className="chip"
                onClick={() => setLook(randomLook())}
                data-testid="wardrobe-random"
              >
                <Icon name="dice" /> {t('wardrobe.random')}
              </button>
            </div>
            <p className="hint hint--small">{t('start.lookHint')}</p>
          </div>
          <WardrobeEditor look={look} onChange={setLook} />
        </div>
      )}
      {step === 2 && (
        <div className="start__character" data-testid="start-step-character">
          <div className="field">
            <span>{t('persona.manner')}</span>
            <ChoiceCards<FounderManner>
              name="start-manner"
              label={t('persona.manner')}
              options={FOUNDER_MANNERS.map((manner) => ({
                value: manner,
                title: t(`persona.manners.${manner}.title`),
                text: t(`persona.manners.${manner}.text`),
                testId: `start-manner-${manner}`,
              }))}
              value={persona.manner}
              onChange={(manner) => patch({ manner })}
              layout="grid"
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
                data-testid="start-custom"
              />
            )}
          </div>
          <div className="start__habits">
            <div className="field">
              <span>{t('persona.address')}</span>
              <Segmented<FounderAddress>
                options={[
                  { id: 'informal', label: t('persona.informal'), testId: 'start-address-informal' },
                  { id: 'formal', label: t('persona.formal'), testId: 'start-address-formal' },
                ]}
                value={persona.address}
                onChange={(address) => patch({ address })}
                label={t('persona.address')}
              />
            </div>
            <div className="persona__switches">
              <Switch
                checked={persona.reportAll}
                onChange={(reportAll) => patch({ reportAll })}
                label={t('persona.reportAll')}
                hint={t('persona.reportAllHint')}
                testId="start-report-all"
              />
              <Switch
                checked={persona.remind}
                onChange={(remind) => patch({ remind })}
                label={t('persona.remind')}
                hint={t('persona.remindHint')}
                testId="start-remind"
              />
              {real && server && (
                <Switch
                  checked={autoApprove}
                  onChange={setAutoApprove}
                  label={t('settings.autoApprove')}
                  hint={t('persona.autoApproveHint')}
                  testId="start-auto-approve"
                />
              )}
            </div>
          </div>
          <p className="hint hint--small">{t('start.characterHint')}</p>
        </div>
      )}
      <div className="start__actions">
        <span className="muted start__note">
          {step === 0 ? (real ? t('start.noteReal') : t('start.noteSim')) : t('start.later')}
        </span>
        <div className="modal__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => close(false)}
            data-testid="start-skip"
          >
            {t('start.skip')}
          </button>
          {step > 0 && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setStep(step - 1)}
              data-testid="start-back"
            >
              <Icon name="arrowLeft" /> {t('start.back')}
            </button>
          )}
          {step < STEPS.length - 1 && (
            <button type="button" className="btn" onClick={() => setStep(step + 1)} data-testid="start-next">
              {t('start.next')} <Icon name="arrowRight" />
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => close(true)}
            data-testid="start-go"
          >
            {t('start.open')} <Icon name="arrowRight" />
          </button>
        </div>
      </div>
    </Modal>
  );
}
