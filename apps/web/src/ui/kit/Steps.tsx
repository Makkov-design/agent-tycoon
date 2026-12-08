import { useTranslation } from 'react-i18next';
import { Icon } from '../Icon';

/**
 * Where a flow of several screens is: the steps by name, the current one marked, the done ones
 * ticked. A done step can be a way back when `onStep` is given.
 */
export function Steps({
  steps,
  current,
  onStep,
}: {
  steps: readonly string[];
  /** Index of the step on screen. */
  current: number;
  /** Goes back to a done step. */
  onStep?: (index: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <ol className="steps" aria-label={t('dialog.steps', { n: current + 1, total: steps.length })}>
      {steps.map((label, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'next';
        const mark = state === 'done' ? <Icon name="check" /> : i + 1;
        return (
          <li
            key={label}
            className={`steps__item steps__item--${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {state === 'done' && onStep ? (
              <button type="button" className="steps__button" onClick={() => onStep(i)}>
                <span className="steps__mark">{mark}</span>
                {label}
              </button>
            ) : (
              <span className="steps__button">
                <span className="steps__mark">{mark}</span>
                {label}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
