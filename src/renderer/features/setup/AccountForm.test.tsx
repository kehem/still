// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Account, ImapConnectionTestResult } from '../../../shared/types';
import { AccountForm } from './AccountForm';

const testImapConnection = vi.fn<(input: unknown) => Promise<ImapConnectionTestResult>>();
const addAccount = vi.fn<(input: unknown) => Promise<Account>>();

beforeEach(() => {
  testImapConnection.mockReset();
  addAccount.mockReset().mockImplementation(async (input) => ({ ...saved, ...(input as object) }));
  // The form talks to the bridge; only the connection test and saving are exercised here.
  (window as unknown as { still: unknown }).still = { testImapConnection, addAccount };
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { still?: unknown }).still;
});

function setField(label: string | RegExp, value: string, index = 0): void {
  fireEvent.change(screen.getAllByLabelText(label)[index], { target: { value } });
}

function fillIncomingServer(): void {
  setField(/Display name/, 'Me');
  setField(/Email address/, 'me@example.com');
  setField('Host', 'mail.example.com');
  setField('Port', '993');
  setField(/Password/, 'pw');
}

const saved: Account = {
  id: 'acc-1',
  provider: 'imap',
  displayName: 'Me',
  email: 'me@example.com',
  color: '#3E6FA3',
  imapHost: 'mail.example.com',
  imapPort: 993,
  imapSecure: true,
  smtpHost: 'mail.example.com',
  smtpPort: 465,
  smtpSecure: true,
  username: 'me@example.com',
  syncEnabled: true,
  isDefaultSender: false,
  authStatus: 'connected',
  allowInsecureTls: false,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
};

it('tests the incoming server with the values currently in the form', async () => {
  testImapConnection.mockResolvedValue({
    ok: true,
    stage: 'done',
    message: 'Connected as me@example.com. The inbox holds 3 messages.',
  });
  render(<AccountForm onSaved={() => undefined} onCancel={() => undefined} />);
  fillIncomingServer();

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

  expect(await screen.findByText('Connected as me@example.com. The inbox holds 3 messages.')).toBeTruthy();
  expect(testImapConnection).toHaveBeenCalledWith({
    accountId: null,
    imapHost: 'mail.example.com',
    imapPort: 993,
    imapSecure: true,
    username: 'me@example.com',
    password: 'pw',
    allowInsecureTls: false,
  });
});

it('uses the email address as the username when the field is left empty', async () => {
  testImapConnection.mockResolvedValue({ ok: true, stage: 'done', message: 'Connected.' });
  render(<AccountForm onSaved={() => undefined} onCancel={() => undefined} />);
  fillIncomingServer();

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

  await screen.findByText('Connected.');
  expect(testImapConnection.mock.calls[0][0]).toMatchObject({ username: 'me@example.com' });
});

it('shows the reason and the technical detail when the server rejects the login', async () => {
  testImapConnection.mockResolvedValue({
    ok: false,
    stage: 'login',
    message: 'The server rejected the login for “me@example.com”.',
    detail: 'mail.example.com:993 (SSL) · command: LOGIN · Authentication failed.',
  });
  render(<AccountForm onSaved={() => undefined} onCancel={() => undefined} />);
  fillIncomingServer();

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

  expect(await screen.findByText('The server rejected the login for “me@example.com”.')).toBeTruthy();
  expect(
    screen.getByText('mail.example.com:993 (SSL) · command: LOGIN · Authentication failed.'),
  ).toBeTruthy();
});

it('reuses the stored password of an existing account when the field is empty', async () => {
  testImapConnection.mockResolvedValue({ ok: true, stage: 'done', message: 'Connected.' });
  render(<AccountForm initial={saved} onSaved={() => undefined} onCancel={() => undefined} />);

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

  await screen.findByText('Connected.');
  expect(testImapConnection.mock.calls[0][0]).toMatchObject({ accountId: 'acc-1', password: null });
});

it('reports a test that could not run', async () => {
  testImapConnection.mockRejectedValue(new Error('The bridge is unavailable'));
  render(<AccountForm onSaved={() => undefined} onCancel={() => undefined} />);
  fillIncomingServer();

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

  expect(await screen.findByText('The bridge is unavailable')).toBeTruthy();
});

it('trusts an unverifiable certificate only after the user ticks the box', async () => {
  testImapConnection.mockResolvedValue({ ok: true, stage: 'done', message: 'Connected.' });
  render(<AccountForm onSaved={() => undefined} onCancel={() => undefined} />);
  fillIncomingServer();

  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
  await screen.findByText('Connected.');
  expect(testImapConnection.mock.calls[0][0]).toMatchObject({ allowInsecureTls: false });

  fireEvent.click(screen.getByRole('checkbox', { name: /Trust this mail server/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

  await waitFor(() => expect(addAccount).toHaveBeenCalled());
  expect(addAccount.mock.calls[0][0]).toMatchObject({ allowInsecureTls: true });
});

it('shows the stored opt-in of an existing account', () => {
  render(
    <AccountForm
      initial={{ ...saved, allowInsecureTls: true }}
      onSaved={() => undefined}
      onCancel={() => undefined}
    />,
  );

  expect(screen.getByRole('checkbox', { name: /Trust this mail server/ })).toHaveProperty(
    'checked',
    true,
  );
});
