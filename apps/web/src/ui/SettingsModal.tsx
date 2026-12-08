import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LIMITS, API_KEY_PATTERN, AUTH_MODES, EFFORTS, withinLimit } from '@agent-tycoon/shared';
import type { ApiKeySource, AuthMode, Effort, World } from '@agent-tycoon/shared';
import { tError } from '../i18n';
import { newGame, useNewGameAvailable } from '../state/newGame';
import { useReadiness } from '../state/readiness';
import { useGame } from '../state/store';
import { SETTINGS_TABS, useUi } from '../state/ui';
import type { SettingsTab } from '../state/ui';
import { APP_VERSION } from '../state/whatsNew';
import { CursorSwitch, GraphicsSwitch, OfficeThemeSwitch, StyleSwitch, ThemeSwitch } from './LookSwitch';
import { ReadinessRow } from './ReadinessRow';
import { ResearchSection } from './ResearchSection';
import { SaveSection } from './SaveSection';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { confirmDialog } from './kit/Confirm';
import { Dialog, usePaneTop } from './kit/Dialog';
import { Disclosure } from './kit/Disclosure';
import { Select } from './kit/Select';
import { Switch } from './kit/Switch';
import { Tabs, tabPanel } from './kit/Tabs';
import { useMedia } from './kit/useMedia';

/** How the check before review is chosen: found in package.json, the owner's own, or none. */
type CheckMode = 'auto' | 'custom' | 'off';

function checkModeOf(command: string | null): CheckMode {
  return command === null ? 'auto' : command === '' ? 'off' : 'custom';
}

/**
 * Opens the settings dialog, on `tab` when given (an entry point for one thing lands where that
 * thing is: «Raise the budget» on «Budget»), else on the tab looked at last.
 */
export function openSettings(tab?: SettingsTab): void {
  if (tab) useUi.getState().setSettingsTab(tab);
  useGame.getState().openPanel('settings');
}

const TAB_ICON: Record<SettingsTab, IconName> = {
  agents: 'robot',
  budget: 'budget',
  work: 'pr',
  tools: 'research',
  look: 'palette',
  game: 'demo',
};

/**
 * The settings, one subject per tab (decision 34): the agents, the budget, code and review, the
 * tools, the look and the game. The first three need the server and are saved together with
 * «Save»; the rest act at once, as each tab says. Settings few people change are folded. Every
 * tab stays mounted while the dialog is open, so a half-typed field survives a look at another.
 */
export function SettingsModal({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const backend = useGame((s) => s.backend);
  const setHistoryOpen = useUi((s) => s.setHistoryOpen);
  const asked = useUi((s) => s.settingsTab);
  const setTab = useUi((s) => s.setSettingsTab);
  const close = () => useGame.getState().openPanel(null);
  const { settings } = world;
  const [repoPath, setRepoPath] = useState(settings.repoPath ?? '');
  const [runner, setRunner] = useState<'sdk' | 'fake'>(settings.runner ?? 'sdk');
  const [auth, setAuth] = useState<AuthMode>(settings.agents.auth);
  // A pasted API key on its way to the server: never filled from the world, which has no key.
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(settings.agents.model);
  const [effort, setEffort] = useState<Effort>(settings.agents.effort);
  const [budget, setBudget] = useState(settings.agents.maxBudgetUsd);
  const [parallel, setParallel] = useState(settings.agents.maxParallel);
  const [push, setPush] = useState(settings.agents.push);
  const [openPr, setOpenPr] = useState(settings.agents.openPr);
  const [autoApprove, setAutoApprove] = useState(settings.agents.autoApprovePlans);
  const [checkMode, setCheckMode] = useState<CheckMode>(checkModeOf(settings.agents.checkCommand));
  const [checkCommand, setCheckCommand] = useState(settings.agents.checkCommand ?? '');
  const [autoAccept, setAutoAccept] = useState(settings.agents.autoAccept);
  const [dailyUsd, setDailyUsd] = useState(limitText(world.budget?.dailyUsd));
  const [dailyTokens, setDailyTokens] = useState(limitText(world.budget?.dailyTokens));
  const [name, setName] = useState(world.company.name);
  // A refused new game (`busy`, `backup_failed`): the toast would be behind this dialog.
  const [newGameProblem, setNewGameProblem] = useState<string | null>(null);
  // While a new game is on its way the dialog sends nothing else, so an error is its refusal.
  const [starting, setStarting] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const refused = (code: string) => {
    if (!open.current) return false;
    setNewGameProblem(code);
    setStarting(false);
    return true;
  };
  const server = backend === 'server';
  const newGameOk = useNewGameAvailable();
  // An office on a server too old for `research` has no tools to switch.
  const hasTools = Boolean(settings.agents.tools as unknown);
  const tabs = SETTINGS_TABS.filter((id) => id !== 'tools' || hasTools);
  const tab = asked && tabs.includes(asked) ? asked : server ? 'agents' : 'look';
  const paneRef = usePaneTop(tab);
  // The same breakpoint as the settings rules in styles.css: below it the column becomes a row.
  const narrow = useMedia('(max-width: 640px)');
  // On the subscription no money is charged per token, so a dollar limit would hold nothing
  // (`usdLimitApplies`): only the token limit is shown, and the dollar one stays as it is for a key.
  const paid = auth !== 'subscription';
  const usdLimit = paid ? parseLimit(dailyUsd, false) : (world.budget?.dailyUsd ?? null);
  const tokenLimit = parseLimit(dailyTokens, true);
  const budgetValid = usdLimit !== undefined && tokenLimit !== undefined;
  const cleanName = name.trim();
  // A typed key that is not a key would be lost when the dialog closes: Save waits until it is fixed.
  const keyBad = auth === 'apiKey' && apiKey.trim() !== '' && !keyValid(apiKey);
  const checkValue =
    checkMode === 'off' ? '' : checkMode === 'custom' && checkCommand.trim() ? checkCommand.trim() : null;
  // What «Save» would change, tab by tab: the tabs mark it and closing asks before losing it.
  const changed: Record<'agents' | 'budget' | 'work', boolean> = {
    agents:
      repoPath.trim() !== (settings.repoPath ?? '') ||
      runner !== (settings.runner ?? 'sdk') ||
      auth !== settings.agents.auth ||
      apiKey.trim() !== '' ||
      model.trim() !== settings.agents.model ||
      effort !== settings.agents.effort ||
      parallel !== settings.agents.maxParallel,
    budget:
      budget !== settings.agents.maxBudgetUsd ||
      (!!world.budget && (usdLimit !== world.budget.dailyUsd || tokenLimit !== world.budget.dailyTokens)),
    work:
      push !== settings.agents.push ||
      openPr !== settings.agents.openPr ||
      autoApprove !== settings.agents.autoApprovePlans ||
      checkValue !== settings.agents.checkCommand ||
      autoAccept !== settings.agents.autoAccept,
  };
  const unsaved = server && (changed.agents || changed.budget || changed.work);
  const rename = () => {
    if (cleanName && cleanName !== world.company.name) send({ type: 'rename_company', name: cleanName });
  };

  /** Closes the dialog, then `next`; unsaved changes are given up only after a yes. */
  const leaveThen = (next?: () => void) => {
    const go = () => {
      close();
      next?.();
    };
    if (!unsaved) return go();
    void confirmDialog({
      title: t('settings.discardTitle'),
      text: t('settings.discardText'),
      confirm: t('settings.discard'),
      danger: true,
    }).then((yes) => {
      if (yes && open.current) go();
    });
  };
  const leave = () => leaveThen();

  const askNewGame = () => {
    void confirmDialog({
      title: t('settings.newGameConfirm'),
      text: server ? t('settings.newGameHintServer') : t('settings.newGameHint'),
      confirm: t('settings.newGameYes'),
      danger: true,
    }).then((yes) => {
      if (!yes || !open.current) return;
      setNewGameProblem(null);
      setStarting(true);
      newGame(undefined, refused);
    });
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (keyBad || !server || !budgetValid || starting) return;
    // The daily budget is its own command: only what changed, null lifts a limit. It goes first:
    // the server refuses other commands with `busy` while it checks the repository for `configure`.
    if (world.budget) {
      const change = {
        ...(usdLimit !== world.budget.dailyUsd ? { dailyUsd: usdLimit } : {}),
        ...(tokenLimit !== world.budget.dailyTokens ? { dailyTokens: tokenLimit } : {}),
      };
      if (Object.keys(change).length > 0) send({ type: 'set_budget', ...change });
    }
    // A key pasted but not saved with its own button goes with the form.
    if (auth === 'apiKey' && keyValid(apiKey)) send({ type: 'set_api_key', key: apiKey.trim() });
    send({
      type: 'configure',
      repoPath: repoPath.trim() || null,
      runner,
      auth,
      ...(model.trim() ? { model: model.trim() } : {}),
      effort,
      // The server refuses values outside AGENT_LIMITS (#60): bring them in rather than lose the form.
      ...(budget > 0
        ? { maxBudgetUsd: withinLimit(budget, AGENT_LIMITS.maxBudgetUsd, settings.agents.maxBudgetUsd) }
        : {}),
      maxParallel: withinLimit(Math.round(parallel), AGENT_LIMITS.maxParallel, settings.agents.maxParallel),
      push,
      openPr: push && openPr,
      autoApprovePlans: autoApprove,
      checkCommand: checkValue,
      autoAccept,
    });
    close();
  };

  const pane = (id: SettingsTab) => ({ ...tabPanel('settings', id, tab), className: 'settings-pane' });
  const head = (id: SettingsTab) => (
    <header className="settings-pane__head">
      <h3 className="settings-pane__title">{t(`settings.tab.${id}`)}</h3>
      <p className="settings-pane__intro">{t(id === 'tools' ? 'research.intro' : `settings.intro.${id}`)}</p>
      {!server && (id === 'agents' || id === 'budget' || id === 'work') && (
        <p className="notice settings-pane__server" role="note">
          <Icon name="help" className="notice__ico" />
          <span className="notice__text">{t('settings.needsServer')}</span>
        </p>
      )}
    </header>
  );
  const problem = keyBad ? t('settings.fixKey') : !budgetValid ? t('settings.fixBudget') : null;

  return (
    <Dialog
      title={t('settings.title')}
      size="l"
      height="fixed"
      split
      onClose={leave}
      onSubmit={submit}
      testId="settings"
      footerStart={
        problem ? (
          <span className="settings-dialog__note settings-dialog__note--bad" role="alert">
            <Icon name="warning" /> {problem}
          </span>
        ) : unsaved ? (
          <span className="settings-dialog__note" data-testid="settings-unsaved">
            <Icon name="edit" /> {t('settings.unsaved')}
          </span>
        ) : null
      }
      footer={
        // With nothing to save there is nothing to choose: one button closes. A change brings
        // «Cancel» and «Save».
        unsaved || problem ? (
          <>
            <button type="button" className="btn btn--ghost" onClick={leave} data-testid="settings-cancel">
              {t('settings.cancel')}
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!server || !budgetValid || keyBad || starting}
              data-testid="settings-save"
            >
              {t('settings.save')}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--primary" onClick={close} data-testid="settings-done">
            {t('settings.done')}
          </button>
        )
      }
    >
      <Tabs
        id="settings"
        orientation={narrow ? 'horizontal' : 'vertical'}
        label={t('settings.tabs')}
        current={tab}
        onChange={setTab}
        className="dialog__side"
        tabs={tabs.map((id) => ({
          id,
          label: t(`settings.tab.${id}`),
          icon: <Icon name={TAB_ICON[id]} />,
          mark:
            server && (id === 'agents' || id === 'budget' || id === 'work') && changed[id] ? (
              <span
                className="tab__dot"
                role="img"
                title={t('settings.changed')}
                aria-label={t('settings.changed')}
              />
            ) : undefined,
          testId: `settings-tab-${id}`,
        }))}
      />
      <div className="dialog__pane" ref={paneRef}>
        <section {...pane('agents')}>
          {head('agents')}
          {/* Git, the Claude sign-in and the project folder have their own screen (milestone 23). */}
          {server && <ReadinessRow onOpen={() => leaveThen(() => useReadiness.getState().show())} />}
          <fieldset className="settings" disabled={!server || starting}>
            <label className="field">
              <span>{t('settings.repo')}</span>
              <input
                className="input"
                value={repoPath}
                placeholder={t('settings.repoPlaceholder')}
                onChange={(e) => setRepoPath(e.target.value)}
                data-testid="settings-repo"
              />
              <small>{t('settings.repoHint')}</small>
            </label>
            <label className="field">
              <span>{t('settings.auth')}</span>
              <Select
                value={auth}
                onChange={setAuth}
                label={t('settings.auth')}
                options={AUTH_MODES.map((mode) => ({
                  value: mode,
                  label: t(mode === 'subscription' ? 'settings.authSubscription' : 'settings.authApiKey'),
                }))}
                testId="settings-auth"
              />
              {/* The server's own key cannot be pasted over, so no hint asks for one. */}
              {(auth === 'subscription' || settings.apiKeySource !== 'env') && (
                <small>{auth === 'subscription' ? t('settings.authHint') : t('settings.keyHint')}</small>
              )}
            </label>
            {auth === 'apiKey' && (
              <ApiKeyField source={settings.apiKeySource} value={apiKey} onChange={setApiKey} />
            )}
            <div className="settings__row">
              <label className="field">
                <span>{t('settings.model')}</span>
                <input className="input" value={model} onChange={(e) => setModel(e.target.value)} />
              </label>
              <label className="field">
                <span>{t('settings.effort')}</span>
                <Select
                  value={effort}
                  onChange={setEffort}
                  label={t('settings.effort')}
                  options={EFFORTS.map((level) => ({ value: level, label: t(`effortLevel.${level}`) }))}
                  testId="settings-effort"
                />
              </label>
            </div>
            <Disclosure
              title={t('settings.advanced')}
              summary={`${t(`hud.runner.${runner}`)} · ${t('settings.parallelCount', { count: parallel })}`}
              testId="settings-advanced"
            >
              <div className="settings__row">
                <label className="field">
                  <span>{t('settings.runner')}</span>
                  <Select<'sdk' | 'fake'>
                    value={runner}
                    onChange={setRunner}
                    label={t('settings.runner')}
                    options={[
                      { value: 'sdk', label: t('hud.runner.sdk') },
                      { value: 'fake', label: t('hud.runner.fake') },
                    ]}
                    testId="settings-runner"
                  />
                </label>
                <label className="field">
                  <span>{t('settings.parallel')}</span>
                  <input
                    className="input"
                    type="number"
                    min={AGENT_LIMITS.maxParallel.min}
                    max={AGENT_LIMITS.maxParallel.max}
                    step={1}
                    value={parallel}
                    onChange={(e) => setParallel(Number(e.target.value))}
                    data-testid="settings-parallel"
                  />
                </label>
              </div>
            </Disclosure>
            <small className="muted">{t('settings.restartHint')}</small>
          </fieldset>
        </section>

        <section {...pane('budget')}>
          {head('budget')}
          <fieldset className="settings" disabled={!server || starting}>
            {world.budget && (
              <div className="settings__row" data-testid="settings-daily">
                {paid && (
                  <label className="field">
                    <span>{t('settings.dailyUsd')}</span>
                    <input
                      className={`input ${usdLimit === undefined ? 'is-invalid' : ''}`}
                      inputMode="decimal"
                      placeholder={t('settings.noLimit')}
                      value={dailyUsd}
                      onChange={(e) => setDailyUsd(e.target.value)}
                      data-testid="settings-daily-usd"
                    />
                  </label>
                )}
                <label className="field">
                  <span>{t('settings.dailyTokens')}</span>
                  <input
                    className={`input ${tokenLimit === undefined ? 'is-invalid' : ''}`}
                    inputMode="numeric"
                    placeholder={t('settings.noLimit')}
                    value={dailyTokens}
                    onChange={(e) => setDailyTokens(e.target.value)}
                    data-testid="settings-daily-tokens"
                  />
                </label>
                {!paid && (
                  <small className="settings__note" data-testid="settings-daily-subscription">
                    {t('settings.dailySubscription')}
                  </small>
                )}
                <small className="settings__note">{t('settings.dailyHint')}</small>
              </div>
            )}
            <label className="field">
              <span>{t('settings.budget')}</span>
              <input
                className="input settings__narrow"
                type="number"
                min={AGENT_LIMITS.maxBudgetUsd.min}
                max={AGENT_LIMITS.maxBudgetUsd.max}
                step="any"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                data-testid="settings-budget"
              />
              <small>{t('settings.budgetHint')}</small>
            </label>
          </fieldset>
        </section>

        <section {...pane('work')}>
          {head('work')}
          <fieldset className="settings" disabled={!server || starting}>
            <div className="field">
              <span>{t('settings.check')}</span>
              <div className="settings__row">
                <Select<CheckMode>
                  value={checkMode}
                  onChange={setCheckMode}
                  label={t('settings.check')}
                  options={[
                    {
                      value: 'auto',
                      label: settings.checkDetected
                        ? t('settings.checkAutoFound', { command: settings.checkDetected })
                        : settings.repoPath
                          ? t('settings.checkAutoNone')
                          : t('settings.checkAuto'),
                    },
                    { value: 'custom', label: t('settings.checkCustom') },
                    { value: 'off', label: t('settings.checkOff') },
                  ]}
                  testId="settings-check-mode"
                />
                {checkMode === 'custom' && (
                  <input
                    className="input mono"
                    value={checkCommand}
                    maxLength={500}
                    placeholder={settings.checkDetected ?? t('settings.checkPlaceholder')}
                    onChange={(e) => setCheckCommand(e.target.value)}
                    aria-label={t('settings.checkCustom')}
                    data-testid="settings-check-command"
                  />
                )}
              </div>
              <small>{t('settings.checkHint')}</small>
            </div>
            <div className="settings__group">
              <span className="settings__label">{t('settings.branch')}</span>
              <Switch checked={push} onChange={setPush} label={t('settings.push')} />
              <Switch
                checked={push && openPr}
                disabled={!push}
                onChange={setOpenPr}
                label={t('settings.openPr')}
                hint={push ? undefined : t('settings.prNeedsPush')}
              />
            </div>
            <div className="settings__group">
              <span className="settings__label">{t('settings.alone')}</span>
              <Switch
                checked={autoApprove}
                onChange={setAutoApprove}
                label={t('settings.autoApprove')}
                hint={t('settings.autoApproveHint')}
                testId="settings-auto-approve"
              />
              <Switch
                checked={autoAccept}
                onChange={setAutoAccept}
                label={t('settings.autoAccept')}
                hint={t('settings.autoAcceptHint')}
                testId="settings-auto-accept"
              />
            </div>
          </fieldset>
        </section>

        {hasTools && (
          <section {...pane('tools')}>
            {head('tools')}
            <fieldset className="settings" disabled={starting}>
              <ResearchSection world={world} />
            </fieldset>
          </section>
        )}

        <section {...pane('look')}>
          {head('look')}
          {/* The look is this browser's own choice: it applies at once and needs no server or Save. */}
          <fieldset className="settings" data-testid="settings-look">
            <div className="field">
              <span>{t('look.style')}</span>
              <StyleSwitch />
            </div>
            <div className="field">
              <span>{t('look.theme')}</span>
              <ThemeSwitch />
            </div>
            <div className="field" data-testid="settings-office-theme">
              <span>{t('look.officeTheme')}</span>
              <OfficeThemeSwitch />
            </div>
            <div className="field" data-testid="settings-graphics">
              <span>{t('look.quality')}</span>
              <GraphicsSwitch />
            </div>
            <CursorSwitch />
          </fieldset>
        </section>

        <section {...pane('game')}>
          {head('game')}
          <fieldset className="settings" disabled={starting}>
            <label className="field">
              <span>{t('settings.company')}</span>
              <div className="settings__inline">
                <input
                  className="input"
                  value={name}
                  maxLength={40}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter renames: it is this field's own button, not the dialog's Save.
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      rename();
                    }
                  }}
                  data-testid="settings-company"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={!cleanName || cleanName === world.company.name}
                  onClick={rename}
                  data-testid="settings-rename"
                >
                  {t('settings.rename')}
                </button>
              </div>
            </label>
            <SaveSection onLoaded={close} />
            <div className="field">
              <span>{t('settings.newGame')}</span>
              <small>
                {!newGameOk
                  ? t('settings.newGameServer')
                  : server
                    ? t('settings.newGameHintServer')
                    : t('settings.newGameHint')}
              </small>
              <div>
                <button
                  type="button"
                  className="btn btn--danger"
                  disabled={!newGameOk}
                  onClick={askNewGame}
                  data-testid="new-game"
                >
                  <Icon name="newGame" /> {t('settings.newGame')}
                </button>
              </div>
              {starting && (
                <small className="muted" role="status" data-testid="new-game-starting">
                  {t('settings.newGameStarting')}
                </small>
              )}
              {newGameProblem && (
                <small className="save__problem" role="alert" data-testid="new-game-problem">
                  {tError(newGameProblem)}
                </small>
              )}
            </div>
          </fieldset>
          <div className="settings settings--about" data-testid="settings-about">
            <div className="section__title">{t('notes.about')}</div>
            <div className="settings__inline">
              <span>
                Agent Tycoon <strong>{APP_VERSION}</strong>
              </span>
              <button
                type="button"
                className="btn"
                onClick={() => setHistoryOpen(true)}
                data-testid="settings-history"
              >
                <Icon name="history" /> {t('notes.history')}
              </button>
            </div>
          </div>
        </section>
      </div>
    </Dialog>
  );
}

/** A limit as the input shows it: empty for none. */
function limitText(value: number | null | undefined): string {
  return typeof value === 'number' ? String(value) : '';
}

/**
 * A typed limit: null when empty (no limit), the number when it is one the server takes
 * (dollars positive up to 100 000, tokens a positive whole number up to a billion),
 * undefined when it is not.
 */
export function parseLimit(text: string, whole: boolean): number | null | undefined {
  const clean = text.trim().replace(/[\s_]/g, '').replace(',', '.');
  if (clean === '') return null;
  const value = Number(clean);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  if (whole) return Number.isInteger(value) && value <= 1_000_000_000 ? value : undefined;
  return value <= 100_000 ? value : undefined;
}

/** Whether pasted text looks like an Anthropic API key (the server refuses anything else). */
export function keyValid(text: string): boolean {
  return API_KEY_PATTERN.test(text.trim());
}

/**
 * The API key for signing in by key (decision 25). The key never comes back from the server, so
 * this shows only where it comes from: the server's ANTHROPIC_API_KEY (read-only), a key saved
 * here (it can be replaced or forgotten), or none yet (a box to paste one).
 */
function ApiKeyField({
  source,
  value,
  onChange,
}: {
  source: ApiKeySource;
  value: string;
  onChange: (key: string) => void;
}) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const [replacing, setReplacing] = useState(false);
  const typed = value.trim();
  const valid = keyValid(typed);
  const save = () => {
    if (!valid) return;
    send({ type: 'set_api_key', key: typed });
    onChange('');
    setReplacing(false);
  };

  if (source === 'env') {
    return (
      <p className="api-key api-key--env" data-testid="api-key-env">
        <Icon name="key" /> {t('settings.keyFromEnv')}
      </p>
    );
  }
  if (source === 'saved' && !replacing) {
    return (
      <div className="api-key" data-testid="api-key-saved">
        <span>
          <Icon name="key" /> {t('settings.keySaved')}
        </span>
        <button type="button" className="btn btn--small" onClick={() => setReplacing(true)}>
          {t('settings.keyReplace')}
        </button>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => send({ type: 'set_api_key', key: null })}
          data-testid="api-key-forget"
        >
          {t('settings.keyForget')}
        </button>
      </div>
    );
  }
  return (
    <label className="field">
      <span>{t('settings.key')}</span>
      <div className="api-key">
        <input
          className="input"
          type="password"
          // Browsers ignore "off" on password boxes; this keeps the key out of their password lists.
          autoComplete="new-password"
          data-1p-ignore
          data-lpignore="true"
          spellCheck={false}
          value={value}
          placeholder={t('settings.keyPlaceholder')}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter saves the key, not the whole dialog.
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
          aria-invalid={typed.length > 0 && !valid}
          data-testid="api-key-input"
        />
        <button
          type="button"
          className="btn btn--small btn--primary"
          disabled={!valid}
          onClick={save}
          data-testid="api-key-save"
        >
          {t('settings.keySave')}
        </button>
        {source === 'saved' && (
          <button
            type="button"
            className="btn btn--small btn--ghost"
            onClick={() => {
              onChange('');
              setReplacing(false);
            }}
          >
            {t('chat.cancel')}
          </button>
        )}
      </div>
      <small>
        {typed.length > 0 && !valid
          ? t('settings.keyInvalid')
          : source === null
            ? t('settings.keyMissing')
            : t('settings.keyStays')}
      </small>
    </label>
  );
}
