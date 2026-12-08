import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGame } from '../state/store';
import { useLayer } from './Modal';

/** Each stop of the tour points at an element marked with `data-tour`. */
export const TOUR_STEPS = ['scene', 'clock', 'team', 'tasks', 'feed', 'office', 'stats', 'sound'] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

function measure(step: TourStep): Box | null {
  const el = document.querySelector<HTMLElement>(`[data-tour="${step}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top - 6, left: r.left - 6, width: r.width + 12, height: r.height + 12 };
}

/** How tall the card is before it is measured. */
const CARD_HEIGHT = 200;
const GAP = 12;

/**
 * Where the card goes: below the element when it fits, else above it, else (an element as tall
 * as the screen, like the office) inside it near its top, never past the window's edges.
 */
export function cardTop(box: Box, height: number, viewport: number): number {
  const below = box.top + box.height + GAP;
  if (below + height + GAP <= viewport) return below;
  const above = box.top - GAP - height;
  if (above >= GAP) return above;
  return Math.max(GAP, Math.min(viewport - height - GAP, box.top + GAP));
}

/** Coach marks: dims the screen, cuts a window around the current element and explains it. */
export function Tour({ step }: { step: number }) {
  const { t } = useTranslation();
  const setTour = useGame((s) => s.setTour);
  const key = TOUR_STEPS[step] ?? TOUR_STEPS[0];
  const [box, setBox] = useState<Box | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(CARD_HEIGHT);
  useLayoutEffect(() => {
    if (card.current) setCardHeight(card.current.offsetHeight || CARD_HEIGHT);
  }, [key, box]);

  useLayoutEffect(() => {
    const update = () => setBox(measure(key));
    update();
    window.addEventListener('resize', update);
    const timer = setInterval(update, 500);
    return () => {
      window.removeEventListener('resize', update);
      clearInterval(timer);
    };
  }, [key]);

  const last = step >= TOUR_STEPS.length - 1;
  const next = useCallback(() => setTour(last ? null : step + 1), [last, step, setTour]);
  const prev = useCallback(() => setTour(Math.max(0, step - 1)), [step, setTour]);

  // A dialog that pops up over the tour (a release) gets the keys first.
  const layer = useLayer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!layer.isTop()) return;
      if (e.key === 'Escape') setTour(null);
      if (e.key === 'ArrowRight') next();
      // Enter on a focused tour button already clicks it: do not step twice.
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) next();
      if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, setTour, layer]);

  const cardStyle = box
    ? {
        top: cardTop(box, cardHeight, window.innerHeight),
        left: Math.max(12, Math.min(window.innerWidth - 332, box.left)),
      }
    : { top: '40%', left: 'calc(50% - 160px)' };

  return (
    <div className="tour" role="dialog" aria-label={t('tour.title')}>
      {box && (
        <div
          className="tour__spot"
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        />
      )}
      <div className="tour__card" style={cardStyle} ref={card} data-testid="tour-card">
        <div className="tour__step">{t('tour.step', { n: step + 1, total: TOUR_STEPS.length })}</div>
        <h4>{t(`tour.${key}.title`)}</h4>
        <p>{t(`tour.${key}.text`)}</p>
        <div className="modal__actions modal__actions--spread">
          <button type="button" className="btn btn--small" onClick={() => setTour(null)}>
            {t('tour.close')}
          </button>
          <div className="modal__actions">
            {step > 0 && (
              <button type="button" className="btn btn--small" onClick={prev}>
                {t('onboarding.back')}
              </button>
            )}
            {/* Focus leaves the "?" that opened the tour: Enter on it would restart the tour instead of paging. */}
            <button type="button" className="btn btn--small btn--primary" onClick={next} autoFocus>
              {last ? t('tour.finish') : t('onboarding.next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
