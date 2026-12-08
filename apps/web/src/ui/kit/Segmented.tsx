import { Icon } from '../Icon';
import type { IconName } from '../Icon';

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: IconName;
  testId?: string;
}

/**
 * One of a few views, side by side: what a chart shows (money, tokens, runs) or over what time
 * (7, 30, 90 days). The choice applies at once; the pressed button is the current one.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Names the group for screen readers. */
  label: string;
  className?: string;
}) {
  return (
    <div
      className={`segmented segmented--small${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`btn btn--small ${value === option.id ? 'btn--active' : ''}`}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          data-testid={option.testId}
        >
          {option.icon && <Icon name={option.icon} />}
          {option.label}
        </button>
      ))}
    </div>
  );
}
