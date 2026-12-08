import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useLayer } from '../Modal';

export interface SelectOption<V extends string> {
  value: V;
  label: string;
  /** A second, quieter line in the list: what the option means. */
  hint?: string;
  disabled?: boolean;
}

/** How far the list keeps from the window's edges, and how tall it may grow. */
const EDGE = 8;
const GAP = 4;
const MAX_LIST = 320;
/** Typing a few letters within this many milliseconds finds an option by its start. */
const TYPEAHEAD_MS = 600;

/**
 * A drop-down to pick one value out of a list, drawn by the game rather than the browser, so its
 * list has the look and theme of the rest of the interface (decision 36). A button shows the
 * value; its list opens under it (or above, near the bottom of the window) over everything else
 * and scrolls when it is long. Keys work as in a native one: the arrows, Home and End move,
 * Enter or Space picks, Escape and Tab close, and typing a letter jumps to an option.
 *
 * Focus stays on the button while the list is open (`aria-activedescendant`), and the list is a
 * layer: a click outside only closes it, Escape closes only it, and the app's hotkeys wait.
 */
export function Select<V extends string>({
  value,
  options,
  onChange,
  label,
  labelledBy,
  disabled,
  compact,
  className,
  testId,
}: {
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  /** Names the field for screen readers; use `labelledBy` when a visible label says it. */
  label?: string;
  /** The id of the visible label. */
  labelledBy?: string;
  disabled?: boolean;
  /** The small one, for a toolbar (the language in the top bar). */
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  useLayer(open);

  const at = options.findIndex((option) => option.value === value);
  const current = options[at];
  const enabled = (i: number) => i >= 0 && i < options.length && !options[i]!.disabled;
  /** The next enabled option from `from` in direction `step`, or `from` when there is none. */
  const step = (from: number, by: 1 | -1) => {
    for (let i = from + by; i >= 0 && i < options.length; i += by) if (enabled(i)) return i;
    return from;
  };
  const first = () => step(-1, 1);
  const last = () => step(options.length, -1);
  const page = (from: number, by: 1 | -1) => {
    let i = from;
    for (let n = 0; n < 10; n++) i = step(i, by);
    return i;
  };

  const show = (index: number) => {
    if (disabled) return;
    setActive(enabled(index) ? index : first());
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    typed.current.text = '';
  };
  const pick = (index: number) => {
    if (!enabled(index)) return;
    close();
    if (options[index]!.value !== value) onChange(options[index]!.value);
  };

  /** Finds the option whose label starts with what was typed lately, looking on from `from`. */
  const typeahead = (key: string, from: number): number => {
    const now = Date.now();
    const memo = typed.current;
    memo.text = now - memo.at > TYPEAHEAD_MS ? key : memo.text + key;
    memo.at = now;
    const text = memo.text.toLocaleLowerCase();
    // The same letter again and again goes through the options starting with it; a word being
    // typed stays on the option it found while it still fits.
    const repeat = [...text].every((c) => c === text[0]);
    const needle = repeat ? text[0]! : text;
    const start = repeat ? from + 1 : Math.max(from, 0);
    for (let n = 0; n < options.length; n++) {
      const i = (start + n) % options.length;
      if (enabled(i) && options[i]!.label.toLocaleLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show(at);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        show(e.key === 'Home' ? first() : last());
      } else if (printable) {
        const found = typeahead(e.key, at);
        if (found >= 0) {
          e.preventDefault();
          show(found);
        }
      }
      return;
    }
    const move = (to: number) => {
      e.preventDefault();
      setActive(to);
    };
    switch (e.key) {
      case 'ArrowDown':
        return move(step(active, 1));
      case 'ArrowUp':
        return move(step(active, -1));
      case 'Home':
        return move(first());
      case 'End':
        return move(last());
      case 'PageDown':
        return move(page(active, 1));
      case 'PageUp':
        return move(page(active, -1));
      case 'Escape':
        // Only the list closes: the dialog around it stays.
        e.preventDefault();
        e.stopPropagation();
        return close();
      case 'Tab':
        return close();
      case 'Enter':
        e.preventDefault();
        return pick(active);
      case ' ':
        // A space inside a word being typed is part of it.
        if (typed.current.text && Date.now() - typed.current.at < TYPEAHEAD_MS) {
          const found = typeahead(' ', active);
          return found >= 0 ? move(found) : e.preventDefault();
        }
        e.preventDefault();
        return pick(active);
      default:
        if (printable) {
          const found = typeahead(e.key, active);
          if (found >= 0) move(found);
        }
    }
  };

  // Lay the list out against the button: under it, or above when there is more room there,
  // never past the window's edges.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = button.current?.getBoundingClientRect();
      const el = list.current;
      if (!anchor || !el) return;
      const below = window.innerHeight - anchor.bottom - GAP - EDGE;
      const above = anchor.top - GAP - EDGE;
      el.style.minWidth = `${anchor.width}px`;
      // The whole list's height, borders included, however much of it is shown now.
      const natural = Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, MAX_LIST);
      const down = natural <= below || below >= above;
      const room = Math.max(0, down ? below : above);
      const height = Math.min(natural, room);
      el.style.maxHeight = `${Math.min(MAX_LIST, room)}px`;
      el.style.top = `${down ? anchor.bottom + GAP : anchor.top - GAP - height}px`;
      const width = el.offsetWidth;
      el.style.left = `${Math.max(EDGE, Math.min(anchor.left, window.innerWidth - width - EDGE))}px`;
      el.dataset.side = down ? 'bottom' : 'top';
    };
    place();
    const onScroll = (e: Event) => {
      if (e.target !== list.current) place();
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  // The active option stays in sight as the arrows move through a long list (by hand: scrolling
  // it into view would scroll the window under the list too).
  useEffect(() => {
    const el = list.current;
    const option = open && active >= 0 ? (el?.children[active] as HTMLElement | undefined) : undefined;
    if (!el || !option) return;
    if (option.offsetTop < el.scrollTop) el.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = option.offsetTop + option.offsetHeight - el.clientHeight;
  }, [open, active]);

  // The list's clicks are its own: they must not reach the dialog or the panel under it.
  const own = (e: SyntheticEvent) => e.stopPropagation();
  const keepFocus = (e: SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        disabled={disabled}
        className={`select${compact ? ' select--compact' : ' input'}${open ? ' is-open' : ''}${
          className ? ` ${className}` : ''
        }`}
        onClick={() => (open ? close() : show(at))}
        onKeyDown={onKey}
        onBlur={() => open && close()}
        data-value={value}
        data-testid={testId}
      >
        <span className="select__value">{current?.label ?? ''}</span>
        <Icon name="chevronDown" className="select__chevron" />
      </button>
      {open &&
        createPortal(
          <div
            className="select-layer"
            onPointerDown={own}
            onMouseDown={keepFocus}
            onClick={(e) => {
              e.stopPropagation();
              close();
            }}
          >
            <div
              ref={list}
              id={listId}
              role="listbox"
              aria-label={label}
              aria-labelledby={labelledBy}
              className="select__list"
              onPointerDown={own}
              onClick={own}
              data-testid={testId ? `${testId}-list` : undefined}
            >
              {options.map((option, i) => {
                const chosen = i === at;
                return (
                  <div
                    key={option.value}
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={chosen}
                    aria-disabled={option.disabled || undefined}
                    className={`select__option${i === active ? ' is-active' : ''}${chosen ? ' is-chosen' : ''}`}
                    onPointerMove={() => enabled(i) && i !== active && setActive(i)}
                    onClick={() => pick(i)}
                    data-value={option.value}
                  >
                    <span className="select__text">
                      <span className="select__label">{option.label}</span>
                      {option.hint && <span className="select__hint">{option.hint}</span>}
                    </span>
                    {chosen && <Icon name="check" className="select__check" />}
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
