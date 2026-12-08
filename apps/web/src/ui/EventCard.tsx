import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { OFFICE_LEVELS } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { useNotify } from '../state/notify';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { Modal, ModalTitle } from './Modal';
import { Icon } from './Icon';

/**
 * Shows a moment that deserves attention: a bigger office. The office grows by itself, so the
 * card never pauses it; a pause here would stop real agents until someone clicked Continue.
 */
export function EventCards({ world }: { world: World }) {
  const card = useNotify((s) => s.card);
  const openCard = useNotify((s) => s.openCard);
  const guide = useUi((s) => s.guide);

  useEffect(() => {
    return useGame.subscribe((next, prev) => {
      if (!next.world || next.lastEvents === prev.lastEvents) return;
      // One tick can carry several events (command events are batched with the simulation's):
      // every one gets a card, queued behind the one on screen.
      for (const event of next.lastEvents) {
        if (event.kind !== 'office_upgraded') continue;
        // Each event names its own level: two upgrades in one tick are two different cards.
        const level =
          typeof event.params?.level === 'number' ? event.params.level : next.world.company.officeLevel;
        openCard({ kind: 'office_upgraded', level });
      }
    });
  }, [openCard]);

  // Never over the guided first task: the card waits in its queue until the guide is done.
  if (!card || guide) return null;
  return <EventCardDialog world={world} />;
}

function EventCardDialog({ world }: { world: World }) {
  const { t } = useTranslation();
  const card = useNotify((s) => s.card)!;
  const closeCard = useNotify((s) => s.closeCard);
  const close = () => {
    closeCard();
  };
  const level = card.level ? OFFICE_LEVELS[card.level - 1] : undefined;
  return (
    <Modal onClose={close} cardClassName="modal__card--event">
      <div className={`event__art event__art--${card.kind}`} aria-hidden="true">
        <Icon name="build" />
      </div>
      <div className="event__body">
        <div className="event__eyebrow">{t('event.officeEyebrow')}</div>
        <ModalTitle>{t('office.level', { level: card.level ?? world.company.officeLevel })}</ModalTitle>
        <p className="muted">{t('event.officeText', { desks: level?.desks ?? 0 })}</p>
        <div className="modal__actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={close}
            autoFocus
            data-testid="event-continue"
          >
            {t('event.continue')} <Icon name="arrowRight" />
          </button>
        </div>
      </div>
    </Modal>
  );
}
