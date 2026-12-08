import { useTranslation } from 'react-i18next';
import { AGENT_TOOLS } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';
import { Switch } from './kit/Switch';

const ICON = { webSearch: 'search', webFetch: 'fetch' } as const;

/**
 * Research = tools (decision 16): which optional tools the agents may use, the settings'
 * «Tools» tab (its head says what the tab is). Each switch sends `research` at once, outside
 * the settings form, and shows what the office holds; the demo remembers the choice for real
 * agents. Hidden for a server too old to know the command.
 */
export function ResearchSection({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const tools = world.settings.agents.tools as World['settings']['agents']['tools'] | undefined;
  if (!tools) return null;
  const real = world.settings.mode === 'real';
  return (
    <div className="settings" data-testid="research">
      {AGENT_TOOLS.map((tool) => (
        <Switch
          key={tool}
          checked={tools[tool]}
          onChange={(enabled) => send({ type: 'research', tool, enabled })}
          icon={<Icon name={ICON[tool]} />}
          label={t(`research.${tool}`)}
          hint={t(`research.${tool}Hint`)}
          testId={`research-${tool}`}
        />
      ))}
      <small className="muted">{t(real ? 'research.realHint' : 'research.demoHint')}</small>
      <small className="muted">{t('research.later')}</small>
    </div>
  );
}
