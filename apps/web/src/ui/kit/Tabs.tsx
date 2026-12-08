import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export interface Tab<T extends string> {
  id: T;
  label: string;
  /** A second, quieter line under the label in a column of tabs (a row shows the label alone). */
  hint?: string;
  icon?: ReactNode;
  /** A small mark after the label: unsaved changes, a count. */
  mark?: ReactNode;
  /** A class of this tab's own, for a list whose tabs are not all alike (a release and its updates). */
  className?: string;
  testId?: string;
}

/**
 * Sections of one screen, one shown at a time: a row of tabs, or a column down the side of a
 * dialog. The arrow keys, Home and End move between them. The consumer renders the sections
 * with `tabPanel()`, so a hidden one keeps its state (a half-typed field survives a look at
 * another tab).
 */
export function Tabs<T extends string>({
  id,
  tabs,
  current,
  onChange,
  label,
  orientation = 'horizontal',
  className,
}: {
  /** Ties the tabs to their panels (`tabPanel(id, …)`). */
  id: string;
  tabs: readonly Tab<T>[];
  current: T;
  onChange: (tab: T) => void;
  /** Names the set of tabs for screen readers. */
  label: string;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const back = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    const next = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    const at = tabs.findIndex((tab) => tab.id === current);
    const to =
      e.key === back
        ? (at - 1 + tabs.length) % tabs.length
        : e.key === next
          ? (at + 1) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to]!.id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      aria-orientation={orientation}
      className={`tabs tabs--${orientation}${className ? ` ${className}` : ''}`}
      onKeyDown={onKey}
    >
      {tabs.map((tab) => {
        const on = tab.id === current;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${id}-tab-${tab.id}`}
            aria-controls={`${id}-panel-${tab.id}`}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            className={`tab${tab.hint ? ' tab--hint' : ''}${tab.className ? ` ${tab.className}` : ''}${on ? ' is-on' : ''}`}
            onClick={() => onChange(tab.id)}
            data-testid={tab.testId}
          >
            {tab.icon && <span className="tab__icon">{tab.icon}</span>}
            {tab.hint ? (
              <span className="tab__text">
                <span className="tab__label">{tab.label}</span>
                <span className="tab__hint">{tab.hint}</span>
              </span>
            ) : (
              <span className="tab__label">{tab.label}</span>
            )}
            {tab.mark}
          </button>
        );
      })}
    </div>
  );
}

/** The props of one tab's panel: labelled by its tab, hidden while another is open. */
export function tabPanel<T extends string>(id: string, tab: T, current: T) {
  return {
    role: 'tabpanel' as const,
    id: `${id}-panel-${tab}`,
    'aria-labelledby': `${id}-tab-${tab}`,
    hidden: tab !== current,
  };
}
