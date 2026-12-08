import { useTranslation } from 'react-i18next';
import { OFFICE_LEVELS, officeLevel } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';
import { Popover } from './kit/Popover';

/** The room of each office level, as the scene draws it (garage → office → studio). */
const ROOMS = ['garage', 'office', 'studio'] as const;

function roomOf(level: number): (typeof ROOMS)[number] {
  return ROOMS[Math.max(0, Math.min(ROOMS.length, level) - 1)]!;
}

/**
 * The office level in the top bar; a click (or O, or the palette) drops down what the office
 * is (decision 33): its room, the desks taken and how it grows. Only the office: hiring and the
 * team have places of their own.
 */
export function OfficeButton({ world }: { world: World }) {
  const { t } = useTranslation();
  const open = useGame((s) => s.panel === 'office');
  const openPanel = useGame((s) => s.openPanel);
  const level = world.company.officeLevel;
  return (
    <Popover
      open={open}
      onClose={() => openPanel(null)}
      label={t('office.title')}
      className="office-info"
      testId="office-info"
      trigger={
        <button
          type="button"
          className={`btn btn--ghost topbar__level ${open ? 'is-on' : ''}`}
          onClick={() => openPanel(open ? null : 'office')}
          title={t('office.hint')}
          aria-expanded={open}
          data-tour="office"
          data-testid="office-button"
        >
          <Icon name="office" />{' '}
          <span className="muted topbar__level-text">{t('hud.officeLevel', { level })}</span>
        </button>
      }
    >
      <OfficeInfo world={world} />
    </Popover>
  );
}

export function OfficeInfo({ world }: { world: World }) {
  const { t } = useTranslation();
  const current = officeLevel(world.company.officeLevel);
  const next = OFFICE_LEVELS[current.level];
  const used = world.agents.length;
  const done = world.stats.tasksDone;
  return (
    <>
      <div className="office-info__head">
        <span className="office-info__title">{t(`office.room.${roomOf(current.level)}`)}</span>
        <span className="muted">
          {t('office.levelOf', { level: current.level, total: OFFICE_LEVELS.length })}
        </span>
      </div>

      <div className="office-info__row">
        <span className="office-info__label">{t('office.desksLabel')}</span>
        <span className="num" data-testid="office-team-size">
          {used > current.desks
            ? t('office.desksAll', { used })
            : t('office.desks', { used, total: current.desks })}
        </span>
      </div>
      {/* The top level has no next room: past its desks, the room sets one for everyone. */}
      <div className="office__desks" aria-hidden="true">
        {Array.from({ length: Math.max(current.desks, used) }, (_, i) => (
          <i key={i} className={i < used ? 'desk desk--used' : 'desk'} />
        ))}
      </div>

      {next && (
        <>
          <div className="office-info__row">
            <span className="office-info__label">
              {t('office.toNext', { room: t(`office.room.${roomOf(next.level)}`) })}
            </span>
            <span className="num">
              {t('office.tasksDone', { done: Math.min(done, next.tasksDone), total: next.tasksDone })}
            </span>
          </div>
          <div className="bar office-info__bar" aria-hidden="true">
            <div
              className="bar__fill"
              style={{ width: `${Math.min(100, (done / next.tasksDone) * 100)}%` }}
            />
          </div>
        </>
      )}

      {/* The three rooms in order: the ones passed ticked, this one marked. */}
      <ol className="office-ladder">
        {OFFICE_LEVELS.map((o) => {
          const state = o.level < current.level ? 'done' : o.level === current.level ? 'current' : 'next';
          return (
            <li key={o.level} className={`office-ladder__step office-ladder__step--${state}`}>
              <span className="office-ladder__name">
                {state === 'done' && <Icon name="check" />} {t(`office.room.${roomOf(o.level)}`)}
              </span>
              <span className="office-ladder__desks">
                {/* The last room sets more desks when the team outgrows it. */}
                {t(o.level === OFFICE_LEVELS.length ? 'office.desksFrom' : 'office.desksCount', {
                  count: o.desks,
                })}
              </span>
            </li>
          );
        })}
      </ol>

      <p className="office-info__note">
        {next ? t('office.grows', { tasks: next.tasksDone, desks: current.desks }) : t('office.maxLevel')}
      </p>
    </>
  );
}
