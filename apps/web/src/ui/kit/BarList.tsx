import type { ReactNode } from 'react';
import { ChartTip } from './ChartTip';
import type { TipRow } from './ChartTip';

/** One row of a bar list: who or what, how much, and what the tooltip adds. */
export interface BarRow {
  id: string;
  label: ReactNode;
  /** An icon, an avatar or a dot before the name. */
  lead?: ReactNode;
  value: number;
  /** The value as the row writes it. */
  shown: string;
  color: string;
  /** What hovering or focusing the row shows besides. */
  tip?: { title?: string; rows: readonly TipRow[] };
  /** Makes the row a button (open the task it is about). */
  onClick?: () => void;
  testId?: string;
}

/**
 * Categories compared by length: a row each with its name, a bar from a common start and the
 * value at the end. Rows keep the order they are given in (the caller decides whether that is
 * by size or by the team's own order). Hovering or focusing a row shows its tooltip.
 */
export function BarList({
  rows,
  label,
  max,
  testId,
}: {
  rows: readonly BarRow[];
  label: string;
  /** The value a full bar stands for; the largest row's when not given. */
  max?: number;
  testId?: string;
}) {
  const top = max ?? Math.max(0, ...rows.map((r) => r.value));
  return (
    <ul className="bars" aria-label={label} data-testid={testId}>
      {rows.map((row) => {
        const share = top > 0 ? Math.min(1, Math.max(0, row.value) / top) : 0;
        const body = (
          <>
            <span className="bars__lead">{row.lead}</span>
            <span className="bars__label">{row.label}</span>
            <span className="bars__track">
              <span
                className={`bars__fill${row.value > 0 ? '' : ' bars__fill--none'}`}
                style={{ width: `${(share * 100).toFixed(2)}%`, background: row.color }}
              />
            </span>
            <span className="bars__value num">{row.shown}</span>
          </>
        );
        return (
          <li key={row.id} className="bars__row" data-testid={row.testId}>
            {row.onClick ? (
              <button type="button" className="bars__main bars__main--button" onClick={row.onClick}>
                {body}
              </button>
            ) : (
              <div className="bars__main" tabIndex={row.tip ? 0 : undefined}>
                {body}
              </div>
            )}
            {row.tip && <ChartTip className="bars__tip" title={row.tip.title} rows={row.tip.rows} />}
          </li>
        );
      })}
    </ul>
  );
}
