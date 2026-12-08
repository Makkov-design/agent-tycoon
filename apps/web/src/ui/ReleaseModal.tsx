import { useTranslation } from 'react-i18next';
import type { ReleaseRecord } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Modal, ModalTitle } from './Modal';
import { Icon } from './Icon';

/** The classic "reviews are in" screen after a release. */
export function ReleaseModal({ release }: { release: ReleaseRecord }) {
  const { t } = useTranslation();
  const dismiss = useGame((s) => s.dismissRelease);
  const reviewers = t('release.reviewers', { returnObjects: true }) as string[];
  const name = release.nameKey ? t(release.nameKey) : release.name;
  return (
    <Modal onClose={dismiss} cardClassName="modal__card--release">
      <ModalTitle>
        <Icon name="trophy" /> {t('release.title', { project: name })}
      </ModalTitle>
      <ul className="reviews">
        {release.reviews.map((score, i) => (
          <li key={i} className="review">
            <span className="review__who">{reviewers[i] ?? `#${i + 1}`}</span>
            <span className="review__score">{score}</span>
          </li>
        ))}
      </ul>
      <div className="release__total">
        <strong>{t('release.score', { score: release.score.toFixed(1) })}</strong>
      </div>
      <div className="modal__actions">
        <button className="btn btn--primary" onClick={dismiss} autoFocus>
          {t('release.close')}
        </button>
      </div>
    </Modal>
  );
}
