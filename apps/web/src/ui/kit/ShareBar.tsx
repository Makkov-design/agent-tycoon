import { useState } from 'react';
import type { ReactNode } from 'react';

/** One part of a whole. */
export interface SharePart {
  id: string;
  label: string;
  value: number;
  /** The value as the legend writes it. */
  shown: string;
  color: string;
  /** An icon before the name, when the part has one (a passed or a failed check). */
  icon?: ReactNode;
}

/** A share as a percentage, «<1%» for a sliver, a dash when there is no whole. */
export function percent(value: number, total: number): string {
  if (!(total > 0) || !(value > 0)) return total > 0 ? '0%' : '—';
  const p = (value / total) * 100;
  return p < 1 ? '<1%' : `${Math.round(p)}%`;
}

/**
 * Parts of a whole in one bar, split by surface gaps, with a legend under it that names each
 * part with its value and share. Pointing at a part or its legend line lights both and steps the
 * rest back. The legend carries every number, so nothing hides behind the pointer.
 */
export function ShareBar({
  parts,
  label,
  testId,
}: {
  parts: readonly SharePart[];
  label: string;
  testId?: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  const dim = (id: string) => (active !== null && active !== id ? ' is-dim' : '');
  const hover = (id: string) => ({
    onPointerEnter: () => setActive(id),
    onPointerLeave: () => setActive(null),
  });
  return (
    <div className="share" data-testid={testId}>
      <div className="share__bar" role="img" aria-label={label}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <span
              key={p.id}
              className={`share__seg${dim(p.id)}`}
              style={{ flexGrow: p.value, background: p.color }}
              {...hover(p.id)}
            />
          ))}
        {total === 0 && <span className="share__seg share__seg--empty" />}
      </div>
      <ul className="share__legend">
        {parts.map((p) => (
          <li
            key={p.id}
            className={`share__item${active === p.id ? ' is-on' : ''}${dim(p.id)}`}
            tabIndex={0}
            onFocus={() => setActive(p.id)}
            onBlur={() => setActive(null)}
            {...hover(p.id)}
          >
            <span className="share__swatch" style={{ background: p.color }} />
            {p.icon}
            <span className="share__label">{p.label}</span>
            <span className="share__value num">{p.shown}</span>
            <span className="share__pct num">{percent(p.value, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
