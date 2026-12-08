import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartTip } from './ChartTip';
import type { TipRow } from './ChartTip';
import { niceScale } from './format';
import { useWidth } from './useWidth';

/** One series of a chart: its name and its colour (a CSS colour, usually a `--viz-*` token). */
export interface ChartSeries {
  id: string;
  label: string;
  color: string;
}

/** One step along the time axis: a day, a week, a release. */
export interface ChartPoint {
  key: string;
  /** What the axis says under it, short: «11 окт», «Н12». */
  axis: string;
  /** The tooltip's heading: «11 октября», «Неделя 12». */
  title: string;
  /** A value per series, in the order of `series`. */
  values: number[];
}

const PAD_TOP = 10;
const AXIS = 24;
/** The surface gap between stacked segments, and the most a column is wide. */
const GAP = 2;
const MAX_BAR = 24;
const TEXT_W = 6.4;

/** A column with a rounded top and a square foot on the baseline. */
function columnPath(x: number, top: number, w: number, bottom: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, bottom - top) : 0;
  return `M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${bottom}Z`;
}

/** A column below zero: square on the baseline at its top, rounded at the bottom. */
function columnDownPath(x: number, top: number, w: number, bottom: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, bottom - top) : 0;
  return `M${x},${top}V${bottom - r}Q${x},${bottom} ${x + r},${bottom}H${x + w - r}Q${x + w},${bottom} ${x + w},${bottom - r}V${top}Z`;
}

/** The ticks from `bottom` to `top`, one `step` apart, with zero among them. */
function axisTicks(bottom: number, top: number, step: number): number[] {
  const count = Math.round((top - bottom) / step);
  return Array.from({ length: count + 1 }, (_, i) => Number((bottom + i * step).toPrecision(12)));
}

/**
 * Values over time as columns (stacked when there are several series) or, for one running
 * total, a line with a tinted area. The pointer or the arrow keys pick a point: its column is
 * lit, the others step back, and a tooltip lists every series there. The value axis is round
 * (0, 5, 10), its grid hairlines recessive, and the time axis names only a few points. An
 * optional `limit` draws a threshold line, such as a daily budget.
 */
export function ColumnChart({
  series,
  points,
  format,
  tick = format,
  kind = 'columns',
  limit = null,
  top: fixedTop,
  integer = false,
  details,
  height = 190,
  label,
  testId,
}: {
  series: readonly ChartSeries[];
  points: readonly ChartPoint[];
  /** How a value reads in the tooltip. */
  format: (value: number) => string;
  /** How a value reads on the axis; `format` when not given. */
  tick?: (value: number) => string;
  kind?: 'columns' | 'area';
  limit?: { value: number; label: string } | null;
  /** A fixed top for the value axis (a score out of ten). */
  top?: number;
  /** Counts: the axis steps stay whole. */
  integer?: boolean;
  /** More lines for a point's tooltip: what the columns do not show (the money of a day of runs). */
  details?: (index: number) => TipRow[];
  height?: number;
  /** Names the chart for screen readers. */
  label: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  const [box, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const focused = useRef(false);
  const n = points.length;
  const totals = points.map((p) => p.values.reduce((a, b) => a + b, 0));
  // Values below zero (a week when accepted work was reopened) hang under the zero line.
  const highs = points.map((p) => p.values.reduce((a, b) => a + Math.max(0, b), 0));
  const lows = points.map((p) => p.values.reduce((a, b) => a + Math.min(0, b), 0));
  const high = fixedTop ?? Math.max(0, ...highs, limit?.value ?? 0);
  const low = fixedTop !== undefined ? 0 : Math.min(0, ...lows);
  const scale = niceScale(high - low, { integer });
  const step = scale.ticks[1]! - scale.ticks[0]!;
  const bottom = low < 0 ? -Math.ceil(-low / step - 1e-9) * step : 0;
  const top = fixedTop ?? (low < 0 ? Math.max(step, Math.ceil(high / step - 1e-9) * step) : scale.top);
  const ticks = low < 0 ? axisTicks(bottom, top, step) : scale.ticks;
  const tickLabels = ticks.map((v) => tick(v));
  const gutter = Math.ceil(Math.max(...tickLabels.map((s) => s.length)) * TEXT_W) + 10;
  const plotW = Math.max(40, width - gutter - 6);
  const plotH = height - PAD_TOP - AXIS;
  const base = PAD_TOP + plotH;
  const band = plotW / Math.max(1, n);
  const cx = (i: number) => gutter + band * (i + 0.5);
  const y = (v: number) => base - ((Math.min(Math.max(bottom, v), top) - bottom) / (top - bottom)) * plotH;
  const zero = y(0);
  const barW = Math.max(1, Math.min(MAX_BAR, band * 0.72, band - GAP));

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    if (n === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - gutter) / band);
    setActive(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const at = active ?? n - 1;
    const to =
      e.key === 'ArrowLeft'
        ? at - 1
        : e.key === 'ArrowRight'
          ? at + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(n - 1, to)));
  };

  // The time axis names the first and last points and one in the middle, as they fit.
  const axisAt = n <= 1 ? [0] : n <= 6 ? points.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  const axisLabels: { i: number; x: number }[] = [];
  let right = -Infinity;
  for (const i of axisAt) {
    const w = (points[i]?.axis.length ?? 0) * TEXT_W;
    const x = Math.min(Math.max(cx(i), gutter + w / 2), width - w / 2 - 2);
    if (x - w / 2 < right + 10) continue;
    axisLabels.push({ i, x });
    right = x + w / 2;
  }

  const shown = active !== null ? points[active] : undefined;
  const rows: TipRow[] = shown
    ? series.map((s, j) => ({ label: s.label, value: format(shown.values[j] ?? 0), color: s.color }))
    : [];
  if (shown && series.length > 1)
    rows.push({ label: t('chart.total'), value: format(totals[active!] ?? 0), strong: true });
  if (shown && details) rows.push(...details(active!));
  const tipSide =
    active !== null && cx(active) > width / 2
      ? { right: width - cx(active) + band / 2 + 8 }
      : { left: (active !== null ? cx(active) : 0) + band / 2 + 8 };

  const color = series[0]?.color ?? 'var(--viz-1)';
  const line = points.map(
    (p, i) => `${i === 0 ? 'M' : 'L'}${cx(i).toFixed(1)},${y(p.values[0] ?? 0).toFixed(1)}`,
  );

  return (
    <div
      ref={box}
      className={`chart-box chart-box--${kind}`}
      tabIndex={0}
      role="group"
      aria-label={label}
      onKeyDown={onKey}
      onFocus={() => {
        focused.current = true;
        setActive((at) => at ?? (n > 0 ? n - 1 : null));
      }}
      onBlur={() => {
        focused.current = false;
        setActive(null);
      }}
      data-testid={testId}
    >
      <svg
        className="chart"
        width={width}
        height={height}
        aria-hidden="true"
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => {
          if (!focused.current) setActive(null);
        }}
      >
        {/* Colours come from the stylesheet and the series, so the chart follows the theme and the look. */}
        {ticks.map((v, i) => (
          <g key={v}>
            <line className="chart__grid" x1={gutter} x2={width - 2} y1={y(v)} y2={y(v)} />
            <text className="chart__tick" x={gutter - 8} y={y(v)} textAnchor="end" dominantBaseline="middle">
              {tickLabels[i]}
            </text>
          </g>
        ))}
        {active !== null &&
          (kind === 'columns' ? (
            <rect
              className="chart__hover"
              x={gutter + band * active}
              y={PAD_TOP}
              width={band}
              height={plotH}
              rx={Math.min(6, band / 2)}
            />
          ) : (
            <line className="chart__cross" x1={cx(active)} x2={cx(active)} y1={PAD_TOP} y2={base} />
          ))}
        {kind === 'columns' &&
          points.map((p, i) => {
            const ups = p.values.map((v, j) => (v > 0 ? j : -1)).filter((j) => j >= 0);
            const downs = p.values.map((v, j) => (v < 0 ? j : -1)).filter((j) => j >= 0);
            let acc = 0;
            let under = 0;
            return (
              <g key={p.key} className={active !== null && active !== i ? 'chart__col is-dim' : 'chart__col'}>
                {ups.map((j, k) => {
                  const v = p.values[j]!;
                  const foot = k === 0 ? y(acc) : y(acc) - GAP;
                  acc += v;
                  // A value too small to see still shows as a sliver.
                  const segTop = Math.min(y(acc), foot - (j === ups.at(-1) ? 2 : 0.5));
                  if (foot - segTop <= 0) return null;
                  return (
                    <path
                      key={j}
                      d={columnPath(cx(i) - barW / 2, segTop, barW, foot, j === ups.at(-1))}
                      style={{ fill: series[j]?.color }}
                    />
                  );
                })}
                {downs.map((j, k) => {
                  const v = p.values[j]!;
                  const head = k === 0 ? y(under) : y(under) + GAP;
                  under += v;
                  const segEnd = Math.max(y(under), head + (j === downs.at(-1) ? 2 : 0.5));
                  if (segEnd - head <= 0) return null;
                  return (
                    <path
                      key={`-${j}`}
                      d={columnDownPath(cx(i) - barW / 2, head, barW, segEnd, j === downs.at(-1))}
                      style={{ fill: series[j]?.color }}
                    />
                  );
                })}
              </g>
            );
          })}
        {kind === 'area' && n > 0 && (
          <>
            <path
              className="chart__area"
              d={`${line.join('')}L${cx(n - 1).toFixed(1)},${zero}L${cx(0).toFixed(1)},${zero}Z`}
              style={{ fill: color }}
            />
            <path className="chart__line" d={line.join('')} style={{ stroke: color }} />
            {[...new Set([n - 1, active ?? n - 1])].map((i) => (
              <circle
                key={i}
                className="chart__dot"
                cx={cx(i)}
                cy={y(points[i]!.values[0] ?? 0)}
                r={4}
                style={{ fill: color }}
              />
            ))}
          </>
        )}
        {limit && limit.value > 0 && (
          <g className="chart__limit">
            <line x1={gutter} x2={width - 2} y1={y(limit.value)} y2={y(limit.value)} />
            <text x={width - 4} y={y(limit.value) - 5} textAnchor="end">
              {limit.label}
            </text>
          </g>
        )}
        <line className="chart__base" x1={gutter} x2={width - 2} y1={zero} y2={zero} />
        {axisLabels.map(({ i, x }) => (
          <text key={i} className="chart__tick" x={x} y={base + 16} textAnchor="middle">
            {points[i]!.axis}
          </text>
        ))}
      </svg>
      {shown && <ChartTip title={shown.title} rows={rows} className="chart-box__tip" style={tipSide} />}
    </div>
  );
}
