import type { CSSProperties } from 'react';

/** One line of a chart's tooltip: a key in the series' colour, the value, then what it is. */
export interface TipRow {
  label: string;
  value: string;
  /** The series' colour; no key for a row that is not a series (a total, a note). */
  color?: string;
  strong?: boolean;
}

/**
 * The small card a chart shows for the point under the pointer or the keyboard: a heading (the
 * day, the week, the name) and a line per series. Values lead, labels follow: the reader knows
 * the series and wants the number.
 */
export function ChartTip({
  title,
  rows,
  className,
  style,
}: {
  title?: string;
  rows: readonly TipRow[];
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={`chart-tip${className ? ` ${className}` : ''}`} style={style} role="status">
      {title && <div className="chart-tip__title">{title}</div>}
      {rows.map((row, i) => (
        <div key={i} className={`chart-tip__row${row.strong ? ' chart-tip__row--strong' : ''}`}>
          {row.color ? (
            <span className="chart-tip__key" style={{ background: row.color }} />
          ) : (
            <span className="chart-tip__key chart-tip__key--none" />
          )}
          <span className="chart-tip__value num">{row.value}</span>
          <span className="chart-tip__label">{row.label}</span>
        </div>
      ))}
    </div>
  );
}
