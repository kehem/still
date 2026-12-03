/**
 * Sync against a scripted IMAP server over a real socket, with the real
 * ImapFlow client. These cover what a user sees when a sync fails and what
 * Still does with mail a healthy server sends.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIGRATIONS } from '../database/migrations';
import { EmailService, resolveImapSecurity } from './email-service';
import {
  imapEnvelope,
  rawMessage,
  startFakeImap,
  type FakeImapMessage,
  type FakeImapServer,
} from '../test/fake-imap-server';
import TestSQLite from '../test/sqlite-adapter';
import type { DatabaseService } from '../database/db';
import type { AccountRepository } from '../database/repositories';
import type { CredentialStore } from '../security/credentials';
import type { Account } from '../../shared/types';

const TS = '2026-01-01T10:00:00.000Z';

let db: TestSQLite;
let server: FakeImapServer | null = null;

/**
 * A throwaway self-signed certificate for 127.0.0.1, made with the OpenSSL
 * command line. Tests that need it are skipped where OpenSSL is not installed.
 */
const hasOpenssl = spawnSync('openssl', ['version']).status === 0;
let selfSigned: { key: string; cert: string } | null = null;
let certDir = '';

beforeAll(() => {
  if (!hasOpenssl) return;
  certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'still-imap-tls-'));
  const key = path.join(certDir, 'key.pem');
  const cert = path.join(certDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '2',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { stdio: 'ignore' });
  selfSigned = { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
});

afterAll(() => {
  if (certDir) fs.rmSync(certDir, { recursive: true, force: true });
});

beforeEach(() => {
  db = new TestSQLite(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS) db.exec(migration.sql);
  db.prepare(
    `INSERT INTO accounts(id, provider, display_name, email, imap_host, imap_secure, username, created_at, updated_at)
     VALUES('a', 'imap', 'Me', 'me@example.com', '127.0.0.1', 0, 'me@example.com', ?, ?)`,
  ).run(TS, TS);
});

afterEach(async () => {
  await server?.close();
  server = null;
  db.close();
});

function message(uid: number): FakeImapMessage {
  const headers = {
    From: 'Sender <sender@example.org>',
    To: 'me@example.com',
    Subject: `Subject ${uid}`,
    'Message-ID': `<m${uid}@example.org>`,
    Date: 'Mon, 01 Dec 2025 10:00:00 +0000',
    'Content-Type': 'text/plain; charset=utf-8',
  };
  return {
    uid,
    flags: [],
    envelope: imapEnvelope({
      date: headers.Date,
      subject: headers.Subject,
      from: [{ name: 'Sender', address: 'sender@example.org' }],
      to: [{ address: 'me@example.com' }],
      messageId: headers['Message-ID'],
    }),
    source: rawMessage(headers, `Body of message ${uid}.`),
  };
}

function accountFor(port: number, overrides: Partial<Account> = {}): Account {
  return {
    id: 'a',
    provider: 'imap',
    displayName: 'Me',
    email: 'me@example.com',
    color: null,
    imapHost: '127.0.0.1',
    imapPort: port,
    imapSecure: false,
    smtpHost: null,
    smtpPort: null,
    smtpSecure: true,
    username: 'me@example.com',
    syncEnabled: true,
    isDefaultSender: false,
    authStatus: 'connected',
    allowInsecureTls: false,
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

function serviceFor(account: Account, password: string | null = 'pw'): EmailService {
  return new EmailService(
    { db } as unknown as DatabaseService,
    { list: () => [account] } as unknown as AccountRepository,
    { get: () => password } as unknown as CredentialStore,
  );
}

function count(table: 'messages' | 'conversations'): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

it('stores new inbox mail and names the account it belongs to', async () => {
  server = await startFakeImap({ messages: [message(101)] });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result).toMatchObject({ accountId: 'a', email: 'me@example.com', syncedCount: 1, skippedCount: 0 });
  expect(result.error).toBeUndefined();
  expect(db.prepare('SELECT subject, from_address, body_text, direction, is_read FROM messages').get()).toMatchObject({
    subject: 'Subject 101',
    from_address: 'sender@example.org',
    body_text: expect.stringContaining('Body of message 101.'),
    direction: 'inbound',
    is_read: 0,
  });
  expect(db.prepare("SELECT status, last_error FROM sync_state WHERE account_id = 'a'").get()).toMatchObject({
    status: 'idle',
    last_error: null,
  });
});

it('does not store the same message twice', async () => {
  server = await startFakeImap({ messages: [message(101)] });
  const account = accountFor(server.port);
  const service = serviceFor(account);

  await service.syncAccount(account);
  const second = await service.syncAccount(account);

  expect(second.error).toBeUndefined();
  expect(count('messages')).toBe(1);
  expect(count('conversations')).toBe(1);
});

it('keeps syncing when a message has a Date header that cannot be parsed', async () => {
  const broken = message(102);
  broken.envelope = imapEnvelope({
    date: 'yesterday-ish',
    subject: 'Subject 102',
    from: [{ name: 'Sender', address: 'sender@example.org' }],
    to: [{ address: 'me@example.com' }],
    messageId: '<m102@example.org>',
  });
  server = await startFakeImap({ messages: [broken, message(103)] });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toBeUndefined();
  expect(result).toMatchObject({ syncedCount: 2, skippedCount: 0 });
  // The server's arrival time is used instead of an unusable Date header.
  expect(db.prepare("SELECT sent_at FROM messages WHERE subject = 'Subject 102'").get()).toMatchObject({
    sent_at: '2025-12-01T10:00:00.000Z',
  });
});

it('uses the arrival time when a message has no Date at all', async () => {
  const undated = message(104);
  undated.envelope = imapEnvelope({
    subject: 'Subject 104',
    from: [{ name: 'Sender', address: 'sender@example.org' }],
    to: [{ address: 'me@example.com' }],
    messageId: '<m104@example.org>',
  });
  server = await startFakeImap({ messages: [undated] });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toBeUndefined();
  expect(result.syncedCount).toBe(1);
  expect(db.prepare("SELECT sent_at FROM messages WHERE subject = 'Subject 104'").get()).toMatchObject({
    sent_at: '2025-12-01T10:00:00.000Z',
  });
});

it('skips a message it cannot store, keeps the rest, and leaves nothing half-written', async () => {
  db.exec(
    `CREATE TRIGGER refuse_one BEFORE INSERT ON messages WHEN new.subject = 'Subject 102'
     BEGIN SELECT RAISE(ABORT, 'disk full'); END;`,
  );
  server = await startFakeImap({ messages: [message(101), message(102), message(103)] });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toBeUndefined();
  expect(result).toMatchObject({ syncedCount: 2, skippedCount: 1 });
  expect(result.detail).toContain('disk full');
  expect(count('messages')).toBe(2);
  // The conversation of the skipped message was rolled back with it.
  expect(count('conversations')).toBe(2);
});

it('explains a rejected login instead of failing with "Command failed"', async () => {
  server = await startFakeImap({ rejectLogin: true, messages: [message(101)] });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.syncedCount).toBe(0);
  expect(result.error).toMatch(/rejected the login for “me@example.com”/);
  expect(result.detail).toContain('command: AUTHENTICATE');
  expect(result.detail).toContain('Authentication failed.');
  expect(db.prepare("SELECT status, last_error FROM sync_state WHERE account_id = 'a'").get()).toMatchObject({
    status: 'error',
  });
});

it('explains a server that will not open the inbox', async () => {
  server = await startFakeImap({ rejectSelect: true });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toMatch(/would not open the INBOX/);
  expect(result.error).toContain("Mailbox doesn't exist");
});

it('explains a refused connection', async () => {
  const closed = await startFakeImap();
  const port = closed.port;
  await closed.close();
  const account = accountFor(port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toMatch(/Nothing is accepting connections at 127\.0\.0\.1:/);
  expect(result.detail).toContain('ECONNREFUSED');
});

it('reports a missing password instead of connecting', async () => {
  server = await startFakeImap({ messages: [message(101)] });
  const account = accountFor(server.port);

  const result = await serviceFor(account, null).syncAccount(account);

  expect(result.error).toMatch(/No password stored for me@example\.com/);
  expect(server.commands).toEqual([]);
});

it('keeps the mail when the server hangs up during the goodbye', async () => {
  server = await startFakeImap({ messages: [message(101)], dropOnLogout: true });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toBeUndefined();
  expect(result.syncedCount).toBe(1);
  expect(count('messages')).toBe(1);
});

it('reports a server that hangs up mid-download and keeps what arrived', async () => {
  server = await startFakeImap({ messages: [message(101)], dropAfterFetch: true });
  const account = accountFor(server.port);

  const result = await serviceFor(account).syncAccount(account);

  expect(result.error).toMatch(/closed by the server before the sync finished/);
  expect(result.syncedCount).toBe(1);
  expect(count('messages')).toBe(1);
});

it('reports one account failure without stopping the others', async () => {
  server = await startFakeImap({ messages: [message(101)] });
  const good = accountFor(server.port);
  const locked = accountFor(1, { id: 'b', email: 'other@example.com' });
  db.prepare(
    `INSERT INTO accounts(id, provider, display_name, email, imap_host, imap_secure, username, created_at, updated_at)
     VALUES('b', 'imap', 'Other', 'other@example.com', '127.0.0.1', 0, 'other@example.com', ?, ?)`,
  ).run(TS, TS);
  const service = new EmailService(
    { db } as unknown as DatabaseService,
    { list: () => [good, locked] } as unknown as AccountRepository,
    {
      get: (id: string) => {
        if (id === 'b') throw new Error('Keychain is locked');
        return 'pw';
      },
    } as unknown as CredentialStore,
  );

  const result = await service.syncAllAccounts();

  expect(result.syncedCount).toBe(1);
  expect(result.results).toHaveLength(2);
  expect(result.results[0]).toMatchObject({ email: 'me@example.com', syncedCount: 1 });
  expect(result.results[1]).toMatchObject({ email: 'other@example.com', syncedCount: 0 });
  expect(result.results[1].error).toMatch(/Sync failed for other@example\.com/);
  expect(result.results[1].detail).toBe('Keychain is locked');
});

describe.skipIf(!hasOpenssl)('a certificate that cannot be verified', () => {
  beforeEach(async () => {
    server = await startFakeImap({ messages: [message(101)], tls: selfSigned! });
  });

  it('refuses to sync by default and says how to opt in', async () => {
    const account = accountFor(server!.port, { imapSecure: true });

    const result = await serviceFor(account).syncAccount(account);

    expect(result.syncedCount).toBe(0);
    expect(result.error).toMatch(/could not be verified/);
    expect(result.error).toContain('self-signed');
    expect(result.error).toContain('Trust this mail server’s certificate');
    expect(result.detail).toContain('DEPTH_ZERO_SELF_SIGNED_CERT');
    expect(count('messages')).toBe(0);
  });

  it('syncs once the account explicitly trusts the certificate', async () => {
    const account = accountFor(server!.port, { imapSecure: true, allowInsecureTls: true });

    const result = await serviceFor(account).syncAccount(account);

    expect(result.error).toBeUndefined();
    expect(result.syncedCount).toBe(1);
    expect(count('messages')).toBe(1);
  });

  it('refuses a connection test by default and passes it with the opt-in', async () => {
    const refused = await serviceFor(accountFor(server!.port)).testConnection({
      imapHost: '127.0.0.1',
      imapPort: server!.port,
      imapSecure: true,
      username: 'me@example.com',
      password: 'pw',
    });
    expect(refused).toMatchObject({ ok: false, stage: 'connect' });
    expect(refused.message).toMatch(/could not be verified/);

    const trusted = await serviceFor(accountFor(server!.port)).testConnection({
      imapHost: '127.0.0.1',
      imapPort: server!.port,
      imapSecure: true,
      username: 'me@example.com',
      password: 'pw',
      allowInsecureTls: true,
    });
    expect(trusted).toMatchObject({ ok: true, stage: 'done' });
  });
});

describe('connection test', () => {
  it('confirms a working login and reports the inbox size', async () => {
    server = await startFakeImap({ messages: [message(101), message(102)] });

    const result = await serviceFor(accountFor(server.port)).testConnection({
      imapHost: '127.0.0.1',
      imapPort: server.port,
      imapSecure: false,
      username: 'me@example.com',
      password: 'pw',
    });

    expect(result).toMatchObject({ ok: true, stage: 'done' });
    expect(result.message).toContain('Connected as me@example.com');
    expect(result.message).toContain('inbox holds 2 messages');
  });

  it('says where a rejected login stopped', async () => {
    server = await startFakeImap({ rejectLogin: true });

    const result = await serviceFor(accountFor(server.port)).testConnection({
      imapHost: '127.0.0.1',
      imapPort: server.port,
      imapSecure: false,
      username: 'me@example.com',
      password: 'wrong',
    });

    expect(result).toMatchObject({ ok: false, stage: 'login' });
    expect(result.message).toMatch(/rejected the login/);
    expect(result.detail).toContain('command: AUTHENTICATE');
  });

  it('uses the stored password when the form leaves the field empty', async () => {
    server = await startFakeImap({ messages: [] });

    const result = await serviceFor(accountFor(server.port)).testConnection({
      accountId: 'a',
      imapHost: '127.0.0.1',
      imapPort: server.port,
      imapSecure: false,
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain('inbox holds 0 messages');
  });

  it('asks for a password when the account has none stored', async () => {
    server = await startFakeImap();

    const result = await serviceFor(accountFor(server.port), null).testConnection({
      accountId: 'a',
      imapHost: '127.0.0.1',
      imapPort: server.port,
      imapSecure: false,
    });

    expect(result).toMatchObject({ ok: false, stage: 'login', message: 'Enter the password first.' });
    expect(server.commands).toEqual([]);
  });

  it('asks for a host before touching the network', async () => {
    server = await startFakeImap();

    const result = await serviceFor(accountFor(server.port)).testConnection({
      imapHost: '   ',
      username: 'me@example.com',
      password: 'pw',
    });

    expect(result).toMatchObject({ ok: false, stage: 'connect', message: 'Enter the IMAP host first.' });
    expect(server.commands).toEqual([]);
  });
});

describe('port and SSL defaults', () => {
  it('uses 993 with SSL and 143 without when no port is stored', () => {
    expect(resolveImapSecurity(null, true)).toEqual({ port: 993, secure: true });
    expect(resolveImapSecurity(undefined, false)).toEqual({ port: 143, secure: false });
  });

  it('trusts the port over the checkbox for the two standard ports', () => {
    expect(resolveImapSecurity(993, false)).toEqual({ port: 993, secure: true });
    expect(resolveImapSecurity(143, true)).toEqual({ port: 143, secure: false });
  });

  it('honours the checkbox on any other port', () => {
    expect(resolveImapSecurity(2096, true)).toEqual({ port: 2096, secure: true });
    expect(resolveImapSecurity(2143, false)).toEqual({ port: 2143, secure: false });
  });
});
