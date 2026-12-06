import { expect, it } from 'vitest';
import { describeUnusableCheck, recipientCanSend } from './recipient-check';
it('allows SMTP acceptance and catch-all results without allowing unknown/invalid checks', () => {
  expect(recipientCanSend({ status: 'valid', detail: 'Accepted' })).toBe(true);
  expect(recipientCanSend({ status: 'catch_all', detail: 'Unverified mailbox' })).toBe(true);
  expect(recipientCanSend({ status: 'invalid', detail: 'No mailbox' })).toBe(false);
  expect(recipientCanSend({ status: 'unknown', detail: 'Timeout' })).toBe(false);
  expect(recipientCanSend()).toBe(false);
});
it('treats expired accepted and catch-all checks as not sendable', () => {
  expect(recipientCanSend({ status: 'valid', detail: 'Old acceptance', expiresAt: Date.now() - 1 })).toBe(false);
  expect(recipientCanSend({ status: 'catch_all', detail: 'Old catch-all', expiresAt: Date.now() - 1 })).toBe(false);
  expect(recipientCanSend({ status: 'valid', detail: 'Fresh', expiresAt: Date.now() + 300000 })).toBe(true);
});
it('keeps a failed check short so it fits the queue cell and tooltip', () => {
  for (const detail of ['SMTP check timed out', 'SMTP server unavailable or port 25 blocked', 'Unexpected SMTP response']) {
    const message = describeUnusableCheck({ detail });
    expect(message).toBe(`Verification failed: ${detail}. Recheck to try again.`);
    // One cell-sized sentence, not a paragraph, and never a claim of a bad mailbox.
    expect(message.length).toBeLessThanOrEqual(90);
    expect(message).not.toMatch(/does not exist|invalid/i);
  }
});
