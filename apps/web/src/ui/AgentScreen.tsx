import { useTranslation } from 'react-i18next';
import type { Agent, World } from '@agent-tycoon/shared';
import { agentScreen } from '../state/screen';
import type { ScreenAction, ScreenMode } from '../state/screen';
import { Icon } from './Icon';
import type { IconName } from './Icon';

/** The icon of each kind of work on a screen. */
export const SCREEN_ICON: Record<ScreenMode, IconName> = {
  code: 'roleDeveloper',
  read: 'read',
  terminal: 'terminal',
  tests: 'tests',
  web: 'fetch',
  plan: 'plan',
  review: 'review',
  think: 'thinking',
  design: 'design',
  waiting: 'question',
};

/** The longest detail (a path, a command, a thought) a line shows; the rest is in its title. */
const DETAIL_MAX = 60;

function short(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > DETAIL_MAX ? `${one.slice(0, DETAIL_MAX - 1)}…` : one;
}

/** One action in words: «Правит src/App.tsx», «Запускает проверку: pnpm test». */
export function useScreenText(): (action: ScreenAction) => string {
  const { t } = useTranslation();
  return (action) => t(`screen.action.${action.key}`, { detail: short(action.detail) });
}

/**
 * «Экран» in the agent card: what the agent is doing right now, in plain words, and what it did
 * just before, read from its real actions (the agent log of its task). Nothing shows while the
 * agent is not at work. The demo's people get only their kind of work, since nothing is real.
 */
export function AgentScreen({ agent, world }: { agent: Agent; world: World }) {
  const { t } = useTranslation();
  const text = useScreenText();
  const screen = agentScreen(world, agent);
  if (!screen) return null;
  const [now, ...before] = screen.recent;
  const headline = screen.mode === 'waiting' || !now ? t(`screen.mode.${screen.mode}`) : text(now);
  return (
    <section className="agent-screen" data-testid="agent-screen" data-mode={screen.mode} aria-live="polite">
      <div className="agent-screen__title">
        <Icon name="screen" /> {t('screen.title')}
      </div>
      <div className="agent-screen__now" title={now?.detail || undefined}>
        <Icon name={SCREEN_ICON[screen.mode]} />
        <span>{headline}</span>
      </div>
      {before.length > 0 && (
        <ol className="agent-screen__before" aria-label={t('screen.before')}>
          {before.map((action) => (
            <li key={action.id} title={action.detail || undefined}>
              <Icon name={SCREEN_ICON[action.mode]} />
              <span>{text(action)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
