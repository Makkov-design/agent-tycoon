import { useTranslation } from 'react-i18next';
import { useUi } from '../state/ui';
import type { DockName } from '../state/ui';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { NotesButton } from './ReleaseNotes';

const DOCKS: { name: DockName; icon: IconName; key: string }[] = [
  { name: 'team', icon: 'team', key: 'T' },
  { name: 'tasks', icon: 'tasks', key: 'Z' },
  { name: 'feed', icon: 'feed', key: 'L' },
];

/**
 * The icon rail on the left edge: one button per dock, lit while the dock is open, and at the
 * bottom the installed version, which opens the history of versions.
 */
export function Rail({ attention }: { attention: Partial<Record<DockName, boolean>> }) {
  const { t } = useTranslation();
  const docks = useUi((s) => s.docks);
  const toggleDock = useUi((s) => s.toggleDock);
  return (
    <nav className="rail" aria-label={t('rail.title')}>
      {DOCKS.map(({ name, icon, key }) => (
        <button
          key={name}
          type="button"
          className={`rail__btn ${docks[name] ? 'is-on' : ''}`}
          onClick={() => toggleDock(name)}
          title={`${t(`dock.${name}`)} (${key})`}
          aria-label={t(`dock.${name}`)}
          aria-pressed={docks[name]}
          data-rail={name}
        >
          <Icon name={icon} />
          {attention[name] && <i className="rail__dot" />}
        </button>
      ))}
      <NotesButton />
    </nav>
  );
}
