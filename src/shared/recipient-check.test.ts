import { expect, it } from 'vitest';
import { describeUnusableCheck, recipientCanSend, transientSmtpReply } from './recipient-check';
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
it('separates temporary SMTP replies from permanent mailbox evidence', () => {
  expect(transientSmtpReply('451 4.7.1 greylisted')).toBe(true);
  expect(transientSmtpReply('421 4.7.0 throttled')).toBe(true);
  expect(transientSmtpReply('SMTP check timed out')).toBe(true);
  expect(transientSmtpReply('550 5.7.1 Policy rejected')).toBe(false);
  expect(transientSmtpReply('SMTP reports recipient mailbox does not exist')).toBe(false);
});
it('explains an inconclusive failure without claiming the mailbox is invalid', () => {
  const timedOut = describeUnusableCheck({ detail: 'SMTP check timed out' });
  expect(timedOut).toContain('not proof the mailbox is invalid');
  expect(timedOut).toContain('Proton and Zoho');
  expect(timedOut).toContain('SMTP check timed out');
  const blocked = describeUnusableCheck({ detail: 'SMTP server unavailable or port 25 blocked' });
  expect(blocked).toContain('not proof the mailbox is invalid');
  // A reply that is neither temporary nor a known inconclusive reason is still
  // reported as unverified rather than as a nonexistent mailbox.
  const declined = describeUnusableCheck({ detail: 'SMTP server declined verification' });
  expect(declined).toContain('not proof the mailbox is invalid');
  const odd = describeUnusableCheck({ detail: 'Unexpected SMTP response' });
  expect(odd).toContain('Not verified for sending');
  expect(odd).not.toMatch(/does not exist/i);
});
