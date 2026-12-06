import type { RecipientCheck } from './types';

/** SMTP acceptance allows sending, but never proves mailbox existence. */
export const recipientCanSend = (check?: RecipientCheck): boolean => Boolean(check && (check.status === 'valid' || check.status === 'catch_all') && (check.expiresAt === undefined || check.expiresAt > Date.now()));

/**
 * A failed check keeps a short, scannable message: the queue shows it in a
 * narrow cell and in a tooltip, so the full diagnostic is not worth the space.
 * The statement stays honest — network or policy failures do not prove the
 * mailbox is invalid — and Recheck is the way to retry.
 */
export function describeUnusableCheck(result: Pick<RecipientCheck, 'detail'>): string {
  return `Verification failed: ${result.detail}. Recheck to try again.`;
}
