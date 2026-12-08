import type { ReactNode } from 'react';

export interface Choice<T extends string> {
  value: T;
  title: ReactNode;
  /** One or two lines on what the choice means. */
  text?: ReactNode;
  /** A short fact on the right, e.g. how many there already are. */
  aside?: ReactNode;
  /** A mark before the title. */
  icon?: ReactNode;
  /** Extra class, e.g. `role--developer` for the role's colour. */
  className?: string;
  testId?: string;
}

/**
 * One choice out of a few, as cards: a radio group the keyboard walks with the arrows, where
 * each option says what it means. `list` stacks the cards, `grid` puts them side by side.
 */
export function ChoiceCards<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
  onConfirm,
  layout = 'list',
  disabled = false,
}: {
  /** The radio group's name, unique in the dialog. */
  name: string;
  /** What is being chosen, for screen readers. */
  label: string;
  options: readonly Choice<T>[];
  /** The chosen value; null when none of the cards matches (e.g. a hand-made setting). */
  value: T | null;
  onChange: (value: T) => void;
  /** A double click on a card: choose it and go on. */
  onConfirm?: (value: T) => void;
  layout?: 'list' | 'grid';
  disabled?: boolean;
}) {
  return (
    <div className={`choices choices--${layout}`} role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <label
            key={option.value}
            className={`choice${on ? ' is-on' : ''}${option.className ? ` ${option.className}` : ''}`}
            onDoubleClick={onConfirm && !disabled ? () => onConfirm(option.value) : undefined}
          >
            <input
              type="radio"
              className="choice__input"
              name={name}
              value={option.value}
              checked={on}
              disabled={disabled}
              onChange={() => onChange(option.value)}
              data-testid={option.testId}
            />
            {option.icon && <span className="choice__icon">{option.icon}</span>}
            <span className="choice__body">
              <span className="choice__title">{option.title}</span>
              {option.text && <span className="choice__text">{option.text}</span>}
            </span>
            {option.aside !== undefined && <span className="choice__aside">{option.aside}</span>}
          </label>
        );
      })}
    </div>
  );
}
