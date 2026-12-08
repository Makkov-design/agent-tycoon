import { useTranslation } from 'react-i18next';
import { SPEEDS, toGameDate, totalTokens, usageToday, usdLimitApplies } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { LOCALES, projectName, setLocale } from '../i18n';
import type { Locale } from '../i18n';
import { costSpent, costToday } from '../state/details';
import { useGame } from '../state/store';
import { useClock } from '../state/world';
import { useUi } from '../state/ui';
import { FounderButton } from './FounderPanel';
import { AudioMenu } from './AudioMenu';
import { QuotaChip } from './LimitBanner';
import { OfficeButton } from './OfficeInfo';
import { QueueButton } from './Queue';
import { openSettings } from './SettingsModal';
import { Icon } from './Icon';
import { Select } from './kit/Select';

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

/** The 48px bar over the office: company and project, clock and speed, counters, settings. */
export function TopBar({ world }: { world: World }) {
  const { t, i18n } = useTranslation();
  const openPanel = useGame((s) => s.openPanel);
  const setTour = useGame((s) => s.setTour);
  const backend = useGame((s) => s.backend);
  const connected = useGame((s) => s.connected);
  const theme = useUi((s) => s.theme);
  const toggleTheme = useUi((s) => s.toggleTheme);
  const openPalette = useUi((s) => s.setPaletteOpen);
  const { company, project, settings } = world;
  const real = settings.mode === 'real';
  const spent = costSpent(world);
  const today = costToday(world);
  // On the subscription a dollar limit holds nothing (no money is charged): the tokens are the limit.
  const usdLimit = usdLimitApplies(world) ? (world.budget?.dailyUsd ?? null) : null;
  const tokenLimit = world.budget?.dailyTokens ?? null;
  const tokensToday = tokenLimit !== null ? totalTokens(usageToday(world, Date.now())) : 0;

  return (
    <header className="topbar">
      <span className="logo">AT</span>
      <div className="brand">
        <div className="brand__name" data-testid="company-name">
          {company.name}
        </div>
        <div className="brand__sub">
          {/* A long project name gives way first: the phase stays readable. */}
          <span className="brand__project" title={projectName(project)}>
            {t('hud.project', { number: project.number })} · {projectName(project)} ·
          </span>
          <span className={`pill pill--phase phase--${project.phase}`}>{t(`phase.${project.phase}`)}</span>
        </div>
      </div>
      <button
        type="button"
        className={`pill pill--mode pill--${settings.mode}`}
        title={
          real
            ? `${t('hud.repo', { repo: settings.repoPath ?? settings.repoName ?? '' })} · ${t(`hud.runner.${settings.runner ?? 'sdk'}`)}`
            : t('topbar.demoHint')
        }
        onClick={() => openSettings('agents')}
        data-testid="mode-pill"
      >
        <Icon name={real ? 'robot' : 'demo'} />{' '}
        <span className="pill__label">{t(`hud.mode.${settings.mode}`)}</span>
        {real && settings.repoName ? <span className="pill__extra"> · {settings.repoName}</span> : null}
        {!real && <span className="pill__extra pill__link"> · {t('topbar.connect')}</span>}
      </button>

      <span className="topbar__spacer" />

      <ClockControls />

      <div className="topbar__group topbar__counters">
        {real && (
          <Counter
            title={[
              t('topbar.costHint', { total: spent.toFixed(2) }),
              t('topbar.costFounder', { cost: world.stats.founder.costUsd.toFixed(2) }),
              ...(tokenLimit !== null
                ? [
                    t('topbar.tokensToday', {
                      used: formatCount(tokensToday),
                      limit: formatCount(tokenLimit),
                    }),
                  ]
                : []),
            ].join('\n')}
            value={`$${today.toFixed(2)}`}
            label={
              usdLimit !== null
                ? t('topbar.costTodayLimit', { limit: formatMoney(usdLimit) })
                : tokenLimit !== null && !usdLimitApplies(world)
                  ? t('topbar.tokensTodayLimit', {
                      used: formatCount(tokensToday),
                      limit: formatCount(tokenLimit),
                    })
                  : t('topbar.costToday', { total: spent.toFixed(2) })
            }
            testId="cost-spent"
            warn={budgetShare(today, usdLimit, tokensToday, tokenLimit) >= 0.8}
          />
        )}
        {/* Design and tech points are the simulation's; a repository has real changes (decision 22). */}
        {!real && (
          <div className="counter num" title={t('topbar.points')} data-counter="points">
            <b>
              <span className="points__chip points__chip--design">
                <Icon name="design" /> {project.points.design}
              </span>{' '}
              <span className="points__chip points__chip--tech">
                <Icon name="tech" /> {project.points.tech}
              </span>{' '}
              <span className="points__chip points__chip--bugs">
                <Icon name="bug" /> {project.points.bugs}
              </span>
            </b>
            <span>{t('topbar.points')}</span>
          </div>
        )}
        <QuotaChip world={world} />
      </div>

      <span className="topbar__spacer" />

      <div className="topbar__group">
        <QueueButton world={world} />
        <FounderButton world={world} />
        <button
          type="button"
          className="btn btn--ghost topbar__palette"
          onClick={() => openPalette(true)}
          title={t('palette.title')}
          aria-label={t('palette.title')}
          data-testid="open-palette"
        >
          <kbd>Ctrl</kbd>
          <kbd>K</kbd>
        </button>
        <OfficeButton world={world} />
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          onClick={() => openPanel('stats')}
          title={t('stats.title')}
          aria-label={t('stats.title')}
          data-tour="stats"
        >
          <Icon name="stats" />
        </button>
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          onClick={toggleTheme}
          title={t(theme === 'dark' ? 'topbar.themeLight' : 'topbar.themeDark')}
          aria-label={t('topbar.theme')}
          data-testid="toggle-theme"
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <AudioMenu />
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          onClick={() => openSettings()}
          title={t('hud.settings')}
          aria-label={t('hud.settings')}
          data-testid="open-settings"
        >
          <Icon name="settings" />
        </button>
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          onClick={() => setTour(0)}
          title={t('hud.help')}
          aria-label={t('hud.help')}
          data-testid="open-help"
        >
          <Icon name="help" />
        </button>
        <span
          className={`dot ${connected ? 'dot--on' : ''}`}
          role="img"
          aria-label={connected ? t('app.connected') : t('app.disconnected')}
          title={`${connected ? t('app.connected') : t('app.disconnected')} · ${
            backend === 'local'
              ? t('app.offline')
              : backend === 'server'
                ? t('app.server')
                : t('app.connecting')
          }`}
        />
        <Select
          compact
          value={i18n.language as Locale}
          onChange={setLocale}
          label={t('hud.language')}
          options={LOCALES.map((l) => ({
            value: l,
            label: l.toUpperCase(),
            hint: l === 'ru' ? 'Русский' : 'English',
          }))}
          testId="language"
        />
      </div>
    </header>
  );
}

/** How much of today's budget is used: the larger share of the two limits, 0 without any. */
export function budgetShare(
  usd: number,
  usdLimit: number | null,
  tokens: number,
  tokenLimit: number | null,
): number {
  return Math.max(usdLimit ? usd / usdLimit : 0, tokenLimit ? tokens / tokenLimit : 0);
}

function formatMoney(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}

function Counter({
  title,
  value,
  label,
  testId,
  warn,
}: {
  title: string;
  value: string;
  label: string;
  testId?: string;
  warn?: boolean;
}) {
  return (
    <div className={`counter num ${warn ? 'counter--warn' : ''}`} title={title} data-testid={testId}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

/**
 * Pause, speed and the game date: the one part of the bar that changes on every tick, so it
 * reads the clock itself and the rest of the bar re-renders only when something else changes.
 */
function ClockControls() {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  // Real agents work in real time: speeding up only makes sense in the demo (decision 22).
  const real = useGame((s) => s.world?.settings.mode === 'real');
  const clock = useClock();
  if (!clock) return null;
  const date = toGameDate(clock.minutes);
  return (
    <div className="topbar__group" data-tour="clock">
      <button
        type="button"
        className={`btn btn--icon btn--ghost ${clock.paused ? 'is-on' : ''}`}
        onClick={() => send({ type: clock.paused ? 'resume' : 'pause' })}
        title={clock.paused ? t('hud.play') : t('hud.pause')}
        aria-label={clock.paused ? t('hud.play') : t('hud.pause')}
      >
        <Icon name={clock.paused ? 'play' : 'pause'} />
      </button>
      {!real &&
        SPEEDS.map((speed) => (
          <button
            key={speed}
            type="button"
            className={`btn btn--small btn--ghost ${!clock.paused && clock.speed === speed ? 'is-on' : ''}`}
            onClick={() => send({ type: 'speed', speed })}
            title={t('hud.speed', { speed })}
          >
            ×{speed}
          </button>
        ))}
      <div className="clock num">
        <span
          className="clock__date muted"
          title={`${t('hud.year', { year: date.year })} ${t('hud.month', { month: date.month })} ${t('hud.week', { week: date.week })}`}
        >
          {t('hud.day', { day: date.day })}
        </span>
        <span className="clock__time">
          {pad(date.hour)}:{pad(date.minute)}
        </span>
      </div>
    </div>
  );
}
