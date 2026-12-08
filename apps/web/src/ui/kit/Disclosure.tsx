import type { ReactNode } from 'react';
import { Icon } from '../Icon';

/**
 * Settings most people never need, folded away under one line. The line names what is inside
 * and, in `summary`, what it is set to now, so nothing hidden is a surprise.
 */
export function Disclosure({
  title,
  summary,
  defaultOpen = false,
  testId,
  children,
}: {
  title: ReactNode;
  /** The current values in a few words, shown while folded. */
  summary?: ReactNode;
  defaultOpen?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <details className="disclosure" open={defaultOpen || undefined} data-testid={testId}>
      <summary className="disclosure__head">
        <Icon name="chevronDown" className="disclosure__chevron" />
        <span className="disclosure__title">{title}</span>
        {summary && <span className="disclosure__summary">{summary}</span>}
      </summary>
      <div className="disclosure__body">{children}</div>
    </details>
  );
}
