import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../Icon';
import type { IconName } from '../Icon';

/** A chart's numbers as a table: the heading of each column, then a row per point. */
export interface ChartTable {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
}

/**
 * A chart, or a list of numbers, in its own card: an icon in the colour of the data it is about,
 * a title and a line under it, the chart's own controls (`aside`) on the right. With a `table`,
 * a button turns the chart into its numbers and back, so every value can be read without a
 * pointer.
 */
export function ChartCard({
  icon,
  color = 'var(--accent)',
  title,
  subtitle,
  aside,
  table,
  testId,
  children,
}: {
  icon: IconName;
  color?: string;
  title: string;
  subtitle?: ReactNode;
  aside?: ReactNode;
  table?: ChartTable;
  testId?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="chart-card" style={{ '--tile': color } as CSSProperties} data-testid={testId}>
      <header className="chart-card__head">
        <span className="tile__icon">
          <Icon name={icon} />
        </span>
        <div className="chart-card__heading">
          <h4 className="chart-card__title">{title}</h4>
          {subtitle && <div className="chart-card__subtitle">{subtitle}</div>}
        </div>
        {aside && <div className="chart-card__aside">{aside}</div>}
        {table && (
          <button
            type="button"
            className="btn btn--icon btn--small btn--ghost chart-card__toggle"
            aria-pressed={asTable}
            onClick={() => setAsTable((on) => !on)}
            title={asTable ? t('chart.showChart') : t('chart.showTable')}
            aria-label={asTable ? t('chart.showChart') : t('chart.showTable')}
          >
            <Icon name={asTable ? 'stats' : 'table'} />
          </button>
        )}
      </header>
      {table && asTable ? (
        <div className="chart-table__wrap">
          <table className="chart-table">
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) =>
                    j === 0 ? (
                      <th key={j} scope="row">
                        {cell}
                      </th>
                    ) : (
                      <td key={j} className="num">
                        {cell}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </section>
  );
}
