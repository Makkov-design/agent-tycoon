import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../Icon';
import type { IconName } from '../Icon';
import { formatCount } from './format';

/**
 * One headline number: an icon in its own colour that says what kind of number it is (tasks,
 * money, tokens, checks), the label, the value and a line under it; optionally a small trend
 * line beside the value. A row of tiles is a `.tiles` grid.
 */
export function StatTile({
  icon,
  label,
  value,
  hint,
  color = 'var(--accent)',
  spark,
  testId,
}: {
  icon: IconName;
  label: string;
  value: number | string;
  hint?: ReactNode;
  /** The colour of the icon and the trend line: a CSS colour, usually a `--viz-*` token. */
  color?: string;
  /** Recent values, oldest first, for the trend line; none with fewer than two. */
  spark?: readonly number[];
  testId?: string;
}) {
  const { i18n } = useTranslation();
  return (
    <div className="tile" style={{ '--tile': color } as CSSProperties} data-testid={testId}>
      <div className="tile__head">
        <span className="tile__icon">
          <Icon name={icon} />
        </span>
        <span className="tile__label">{label}</span>
      </div>
      <div className="tile__row">
        <span className="tile__value">
          {typeof value === 'number' ? formatCount(value, i18n.language) : value}
        </span>
        {spark && spark.length > 1 && <Sparkline values={spark} />}
      </div>
      {hint && <div className="tile__hint">{hint}</div>}
    </div>
  );
}

/** A tile's trend: a line over the last values, the newest marked with a dot. */
export function Sparkline({
  values,
  width = 72,
  height = 26,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
}) {
  const pad = 3;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2);
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const last = values.length - 1;
  return (
    <svg className="spark" width={width} height={height} aria-hidden="true">
      <path
        className="spark__area"
        d={`${line}L${x(last).toFixed(1)},${height - pad}L${x(0).toFixed(1)},${height - pad}Z`}
      />
      <path className="spark__line" d={line} />
      <circle className="spark__dot" cx={x(last)} cy={y(values[last]!)} r={2.5} />
    </svg>
  );
}
