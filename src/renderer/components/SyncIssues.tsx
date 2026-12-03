import { XIcon } from './icons';

/** One account's sync outcome worth telling the user about. */
export interface SyncIssue {
  accountId: string;
  email: string;
  severity: 'error' | 'warning';
  /** Plain-language reason, with what to do about it. */
  message: string;
  /** Original technical text, kept out of the way until asked for. */
  detail?: string;
}

/**
 * Explains the last sync. The top bar only has room for "Sync error", which
 * told the user nothing about why; every failure and every skipped message is
 * spelled out here, per account.
 */
export function SyncIssuesBanner({
  issues,
  onDismiss,
}: {
  issues: SyncIssue[];
  onDismiss: () => void;
}) {
  if (issues.length === 0) return null;
  return (
    <div
      role="alert"
      className="no-drag shrink-0 border-b border-border bg-bg-subtle px-4 py-2.5"
    >
      <div className="flex items-start gap-3">
        <ul className="min-w-0 flex-1 space-y-2">
          {issues.map((issue, index) => (
            <li key={`${issue.accountId}-${index}`} className="text-[12px] leading-relaxed">
              <span
                className={
                  issue.severity === 'error'
                    ? 'font-semibold text-danger'
                    : 'font-semibold text-text'
                }
              >
                {issue.email ? `${issue.email}: ` : ''}
              </span>
              <span className="text-text-secondary">{issue.message}</span>
              {issue.detail && (
                <details className="mt-0.5">
                  <summary className="cursor-pointer text-[11px] text-text-tertiary transition-colors hover:text-text-secondary">
                    Technical details
                  </summary>
                  <p className="mt-0.5 break-words text-[11px] text-text-tertiary">
                    {issue.detail}
                  </p>
                </details>
              )}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss sync message"
          className="mt-0.5 shrink-0 text-text-tertiary transition-colors hover:text-text"
        >
          <XIcon size={13} />
        </button>
      </div>
    </div>
  );
}
