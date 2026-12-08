import type { ReactNode } from 'react';

/**
 * Something that is on or off, as a switch: the label (and what it does, in a line under it)
 * on the left, the switch on the right. Every on/off setting uses it instead of a checkbox; a
 * checkbox is for picking items from a list. It is a native checkbox with `role="switch"`, so
 * Space and a click toggle it and a screen reader says «on» or «off».
 */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  icon,
  title,
  disabled = false,
  testId,
  className,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  /** What the switch does, written under the label rather than only in a tooltip. */
  hint?: ReactNode;
  /** A mark before the label. */
  icon?: ReactNode;
  title?: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
}) {
  return (
    <label className={`switch${className ? ` ${className}` : ''}`} title={title}>
      <span className="switch__text">
        <span className="switch__label">
          {icon}
          {label}
        </span>
        {hint && <small className="switch__hint">{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch__input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
      />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
    </label>
  );
}
