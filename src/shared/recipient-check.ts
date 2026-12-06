import type { RecipientCheck } from './types';

/** SMTP acceptance allows sending, but never proves mailbox existence. */
export const recipientCanSend = (check?: RecipientCheck): boolean => Boolean(check && (check.status === 'valid' || check.status === 'catch_all') && (check.expiresAt === undefined || check.expiresAt > Date.now()));

/** SMTP replies that describe a temporary condition: retry later, do not record a verdict. */
export const transientSmtpReply = (detail: string): boolean => /^(?:4\d\d\b|SMTP check timed out|SMTP server closed the check|SMTP connection closed|SMTP server unavailable)/i.test(detail);

/**
 * Reasons a completed check could not reach a verdict. These describe the
 * probe or the network, not the mailbox: recording them as a failed mailbox
 * blocks a real address until a manual recheck.
 */
const INCONCLUSIVE_DETAIL =
  /^(?:SMTP check timed out|SMTP server closed the check|SMTP connection closed before verification completed|SMTP server unavailable|SMTP server declined verification|SMTP recipient check inconclusive|DNS check unavailable|Recipient check unavailable)/;

/**
 * A failed check is stored as unusable with an explanation. When the failure
 * was network, policy or provider throttling — not a mailbox rejection — the
 * message says so instead of implying the mailbox is invalid.
 */
export function describeUnusableCheck(result: Pick<RecipientCheck, 'detail'>): string {
  const prefix = transientSmtpReply(result.detail) || INCONCLUSIVE_DETAIL.test(result.detail)
    ? 'Could not verify this recipient: the receiving server deferred, throttled or blocked the check. That is not proof the mailbox is invalid, and some providers (Proton and Zoho are known) refuse third-party probes. Use Recheck to try again.'
    : 'Not verified for sending: the check did not complete successfully';
  return `Not verified for sending. ${prefix} Last result: ${result.detail}. Use Recheck to try again.`;
}
