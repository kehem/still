import { FollowUpRepository, SettingsRepository } from '../database/repositories';
import { describeImapFailure, type ImapStage } from './imap-errors';
import { replyHeaders } from './reply-headers';
import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import type { FetchMessageObject } from 'imapflow';
import type { DatabaseService } from '../database/db';
import type { AccountRepository } from '../database/repositories';
import type { CredentialStore } from '../security/credentials';
import type {
  Account,
  ImapConnectionTestInput,
  ImapConnectionTestResult,
  SyncAccountResult,
  SyncAllResult,
} from '../../shared/types';

export interface SendEmailInput {
  accountId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  inReplyTo?: string | null;
  conversationId?: string | null;
  draftId?: string | null;
}

export interface SendEmailResult {
  messageId: string;
  conversationId: string;
  sentAt: string;
  messageIdHeader: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * ISO timestamp for a value the server sent, or null when it is missing or
 * unreadable. ImapFlow hands back the raw string when a Date header cannot be
 * parsed, and `new Date('garbage').toISOString()` throws — which used to abort
 * the whole sync over one malformed message.
 */
function toIsoDate(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** 993 is implicit TLS and 143 is plain/STARTTLS; any other port honours the checkbox. */
export function resolveImapSecurity(
  port: number | null | undefined,
  secure: boolean,
): { port: number; secure: boolean } {
  const resolved = port ?? (secure ? 993 : 143);
  return { port: resolved, secure: resolved === 993 ? true : resolved === 143 ? false : secure };
}

/**
 * TLS options for an account's connections. Certificate verification stays on
 * unless the user explicitly turned it off for that account, so an expired,
 * self-signed or mismatched certificate is refused by default.
 */
function tlsOptions(allowInsecureTls: boolean | undefined): { rejectUnauthorized: false } | undefined {
  return allowInsecureTls ? { rejectUnauthorized: false } : undefined;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTextFromSource(raw: Buffer): { text: string; snippet: string } {
  const str = raw.toString('utf8');
  const headerEnd = str.indexOf('\r\n\r\n');
  const body = headerEnd !== -1 ? str.slice(headerEnd + 4) : str;
  const cleaned = body
    .replace(/=\r?\n/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    text: cleaned.slice(0, 50_000),
    snippet: cleaned.slice(0, 160),
  };
}

export class EmailService {
  constructor(
    private readonly db: DatabaseService,
    private readonly accounts: AccountRepository,
    private readonly credentials: CredentialStore,
  ) {}

  private ensureFolder(accountId: string, name: string, kind: string): string {
    const existing = this.db.db
      .prepare('SELECT id FROM folders WHERE account_id = ? AND kind = ? LIMIT 1')
      .get(accountId, kind) as { id: string } | undefined;
    if (existing) return existing.id;

    const byName = this.db.db
      .prepare('SELECT id FROM folders WHERE account_id = ? AND name = ? LIMIT 1')
      .get(accountId, name) as { id: string } | undefined;
    if (byName) return byName.id;

    const id = crypto.randomUUID();
    this.db.db
      .prepare(
        'INSERT INTO folders(id, account_id, name, kind, sync_enabled) VALUES(?, ?, ?, ?, 1)',
      )
      .run(id, accountId, name, kind);
    return id;
  }

  async sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const account = this.accounts.list().find((a) => a.id === input.accountId);
    if (!account) {
      throw new Error('Account not found.');
    }
    const password = this.credentials.get(account.id, 'password');
    if (!password) {
      throw new Error(
        `No password stored for ${account.email}. Please re-enter your password in Settings.`,
      );
    }
    if (!account.smtpHost) {
      throw new Error(`SMTP host is not configured for ${account.email}.`);
    }

    const smtpPort = account.smtpPort ?? (account.smtpSecure ? 465 : 587);
    const smtpSecure =
      smtpPort === 465
        ? true
        : smtpPort === 587 || smtpPort === 25
          ? false
          : account.smtpSecure;

    const fromHeader = account.displayName
      ? `"${account.displayName.replace(/"/g, '\\"')}" <${account.email}>`
      : account.email;

    const threading = replyHeaders(this.db, input);
    const mailOptions = {
      from: fromHeader,
      to: input.to.join(', '),
      cc: input.cc && input.cc.length > 0 ? input.cc.join(', ') : undefined,
      bcc: input.bcc && input.bcc.length > 0 ? input.bcc.join(', ') : undefined,
      subject: input.subject || '(no subject)',
      text: input.bodyText,
      inReplyTo: threading.inReplyTo,
      references: threading.references,
    };

    const sendWithSecure = async (secure: boolean) => {
      const tls = tlsOptions(account.allowInsecureTls);
      const transporter = nodemailer.createTransport({
        host: account.smtpHost!,
        port: smtpPort,
        secure,
        auth: {
          user: account.username ?? account.email,
          pass: password,
        },
        ...(tls ? { tls } : {}),
      });
      return transporter.sendMail(mailOptions);
    };

    let info;
    try {
      info = await sendWithSecure(smtpSecure);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('WRONG_VERSION_NUMBER') || msg.includes('SSL routines')) {
        info = await sendWithSecure(!smtpSecure);
      } else {
        throw err;
      }
    }

    const sentAt = nowIso();
    const sentFolderId = this.ensureFolder(account.id, 'Sent', 'sent');
    const conversationId = input.conversationId || crypto.randomUUID();

    const existingConv = this.db.db
      .prepare('SELECT id, participants FROM conversations WHERE id = ?')
      .get(conversationId) as { id: string; participants: string } | undefined;

    if (!existingConv) {
      const participants = Array.from(new Set([...input.to, ...(input.cc ?? [])]));
      this.db.db
        .prepare(
          `INSERT INTO conversations(
            id, account_id, subject, participants, last_message_at,
            unread_count, is_starred, created_at, updated_at
          ) VALUES(?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        )
        .run(
          conversationId,
          account.id,
          input.subject || '(no subject)',
          JSON.stringify(participants),
          sentAt,
          sentAt,
          sentAt,
        );
    } else {
      this.db.db
        .prepare('UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE id = ?')
        .run(sentAt, sentAt, conversationId);
    }

    const messageId = crypto.randomUUID();
    const snippet = input.bodyText.replace(/\s+/g, ' ').trim().slice(0, 160);
    this.db.db
      .prepare(
        `INSERT INTO messages(
          id, account_id, conversation_id, folder_id, provider_message_id,
          message_id_header, in_reply_to, references_header, subject, snippet, body_text,
          from_name, from_address, to_addresses, cc_addresses, bcc_addresses,
          sent_at, received_at, is_read, is_starred, direction, created_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'outbound', ?)`,
      )
      .run(
        messageId,
        account.id,
        conversationId,
        sentFolderId,
        info.messageId ?? null,
        info.messageId ?? null,
        threading.inReplyTo ?? null,
        threading.references?.join(' ') ?? null,
        input.subject || '(no subject)',
        snippet,
        input.bodyText,
        account.displayName || account.email,
        account.email,
        JSON.stringify(input.to),
        JSON.stringify(input.cc ?? []),
        JSON.stringify(input.bcc ?? []),
        sentAt,
        sentAt,
        sentAt,
      );

    if (input.draftId) {
      this.db.db.prepare('DELETE FROM drafts WHERE id = ?').run(input.draftId);
    }

    return {
      messageId,
      conversationId,
      sentAt,
      messageIdHeader: info.messageId ?? null,
    };
  }

  /**
   * Downloads the newest messages of one account into the local database.
   *
   * Never throws: a failure comes back as `error` (plain language) plus
   * `detail` (the original text), so the renderer can explain what happened
   * instead of showing a bare "Sync error".
   */
  async syncAccount(account: Account): Promise<SyncAccountResult> {
    const result: SyncAccountResult = {
      accountId: account.id,
      email: account.email,
      syncedCount: 0,
      skippedCount: 0,
    };
    if (!account.imapHost) {
      result.error = `IMAP host is not configured for ${account.email}.`;
      return result;
    }
    const password = this.credentials.get(account.id, 'password');
    if (!password) {
      result.error = `No password stored for ${account.email}. Re-enter it in Settings.`;
      return result;
    }

    this.db.db
      .prepare(
        `INSERT INTO sync_state(account_id, status, last_error)
         VALUES(?, 'syncing', NULL)
         ON CONFLICT(account_id) DO UPDATE SET status = 'syncing', last_error = NULL`,
      )
      .run(account.id);

    const { port, secure } = resolveImapSecurity(account.imapPort, account.imapSecure);
    const target = {
      host: account.imapHost,
      port,
      secure,
      username: account.username ?? account.email,
    };
    const client = new ImapFlow({
      host: target.host,
      port: target.port,
      secure: target.secure,
      auth: { user: target.username, pass: password },
      tls: tlsOptions(account.allowInsecureTls),
      logger: false,
    });

    let stage: ImapStage = 'connect';
    try {
      await client.connect();
      stage = 'mailbox';
      const lock = await client.getMailboxLock('INBOX');
      try {
        stage = 'fetch';
        const inboxFolderId = this.ensureFolder(account.id, 'Inbox', 'inbox');
        const total =
          typeof client.mailbox === 'object' && client.mailbox ? client.mailbox.exists : 0;
        if (total > 0) {
          const startSeq = Math.max(1, total - 49);
          const range = `${startSeq}:*`;

          for await (const msg of client.fetch(range, {
            uid: true,
            envelope: true,
            flags: true,
            internalDate: true,
            source: true,
          })) {
            try {
              if (await this.storeFetchedMessage(account, msg, inboxFolderId)) {
                result.syncedCount += 1;
              }
            } catch (err) {
              // One message Still cannot read or store must not block the rest
              // of the mailbox. It is not recorded, so the next sync retries it.
              result.skippedCount += 1;
              result.detail ??= err instanceof Error ? err.message : String(err);
            }
          }
        }
      } finally {
        lock.release();
      }

      // The mail is stored by now. A server that drops the connection during
      // the goodbye has not failed the sync.
      try {
        await client.logout();
      } catch {
        client.close();
      }

      this.db.db
        .prepare(
          `UPDATE sync_state SET last_sync_at = ?, status = 'idle', last_error = NULL WHERE account_id = ?`,
        )
        .run(nowIso(), account.id);

      return result;
    } catch (err) {
      const failure = describeImapFailure(err, target, stage);
      result.error = failure.message;
      result.detail = failure.detail;
      this.db.db
        .prepare(
          `UPDATE sync_state SET status = 'error', last_error = ? WHERE account_id = ?`,
        )
        .run(failure.message, account.id);
      try {
        client.close();
      } catch {
        // The connection is already gone.
      }
      return result;
    }
  }

  /**
   * Stores one fetched message and returns false when it was already stored
   * and nothing changed. Parsing happens first; every database write for the
   * message then runs in one transaction, so a failure cannot leave a
   * conversation without its message.
   */
  private async storeFetchedMessage(
    account: Account,
    msg: FetchMessageObject,
    inboxFolderId: string,
  ): Promise<boolean> {
    const providerId = String(msg.uid);
    const messageIdHeader = msg.envelope?.messageId ?? null;
    const subject = msg.envelope?.subject || '(no subject)';
    const fromEntry = msg.envelope?.from?.[0];
    const fromAddress = fromEntry?.address || 'unknown@example.com';
    const fromName = fromEntry?.name || fromAddress;
    const toAddresses = (msg.envelope?.to ?? [])
      .map((a) => a.address)
      .filter((a): a is string => Boolean(a));
    const ccAddresses = (msg.envelope?.cc ?? [])
      .map((a) => a.address)
      .filter((a): a is string => Boolean(a));
    const receivedAt = nowIso();
    // A malformed Date header falls back to the server's arrival time, never
    // to an exception that would abandon the rest of the mailbox.
    const sentAt =
      toIsoDate(msg.envelope?.date) ?? toIsoDate(msg.internalDate) ?? receivedAt;
    const isRead = msg.flags?.has('\\Seen') ? 1 : 0;
    const isStarred = msg.flags?.has('\\Flagged') ? 1 : 0;
    const parsedMail = msg.source ? await simpleParser(msg.source) : null;
    const inReplyTo = parsedMail?.inReplyTo ?? msg.envelope?.inReplyTo ?? null;
    const bodyHtml =
      parsedMail && typeof parsedMail.html === 'string' ? parsedMail.html : null;
    const rawText =
      parsedMail?.text ||
      (bodyHtml ? stripHtml(bodyHtml) : '') ||
      stripHtml(subject);
    const bodyText = rawText.slice(0, 50_000);
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 160);

    const write = this.db.db.transaction(() => {
      const existing = this.db.db
        .prepare(
          `SELECT id, folder_id, body_text, body_html FROM messages
           WHERE account_id = ? AND (provider_message_id = ? OR (message_id_header IS NOT NULL AND message_id_header = ?))
           LIMIT 1`,
        )
        .get(account.id, providerId, messageIdHeader) as
        | {
            id: string;
            folder_id: string | null;
            body_text: string | null;
            body_html: string | null;
          }
        | undefined;

      if (existing) {
        const needsReparse =
          existing.folder_id === inboxFolderId ||
          existing.body_html === null ||
          Boolean(existing.body_text?.includes('Content-Type:')) ||
          Boolean(existing.body_text?.includes('Content-Transfer-Encoding:')) ||
          Boolean(existing.body_text?.includes('=E2=80='));
        if (needsReparse) {
          this.db.db
            .prepare(
              'UPDATE messages SET folder_id = NULL, body_text = ?, body_html = ?, snippet = ? WHERE id = ?',
            )
            .run(bodyText, bodyHtml, snippet, existing.id);
          return true;
        }
        return false;
      }

      // Find or create conversation
      let conversationId: string | null = null;
      let linkedReply = false;
      if (inReplyTo) {
        const parent = this.db.db
          .prepare(
            'SELECT conversation_id FROM messages WHERE account_id = ? AND message_id_header = ? LIMIT 1',
          )
          .get(account.id, inReplyTo) as { conversation_id: string | null } | undefined;
        conversationId = parent?.conversation_id ?? null;
        linkedReply = Boolean(conversationId);
      }
      if (!conversationId) {
        const normalizedSubject = subject.replace(/^(re|fwd?):\s*/i, '').trim();
        const bySubject = this.db.db
          .prepare(
            'SELECT id FROM conversations WHERE account_id = ? AND subject = ? ORDER BY last_message_at DESC LIMIT 1',
          )
          .get(account.id, normalizedSubject) as { id: string } | undefined;
        conversationId = bySubject?.id ?? null;
      }
      if (!conversationId) {
        conversationId = crypto.randomUUID();
        const now = nowIso();
        this.db.db
          .prepare(
            `INSERT INTO conversations(
              id, account_id, subject, participants, last_message_at,
              unread_count, is_starred, created_at, updated_at
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            conversationId,
            account.id,
            subject.replace(/^(re|fwd?):\s*/i, '').trim() || '(no subject)',
            JSON.stringify([fromAddress, ...toAddresses]),
            sentAt,
            isRead ? 0 : 1,
            isStarred,
            now,
            now,
          );
      } else {
        this.db.db
          .prepare(
            `UPDATE conversations
             SET last_message_at = MAX(last_message_at, ?),
                 unread_count = unread_count + ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(sentAt, isRead ? 0 : 1, nowIso(), conversationId);
      }

      const messageId = crypto.randomUUID();
      this.db.db
        .prepare(
          `INSERT INTO messages(
            id, account_id, conversation_id, folder_id, provider_message_id,
            message_id_header, in_reply_to, references_header, subject, snippet, body_text, body_html,
            from_name, from_address, to_addresses, cc_addresses, bcc_addresses,
            sent_at, received_at, is_read, is_starred, direction, created_at
          ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, 'inbound', ?)`,
        )
        .run(
          messageId,
          account.id,
          conversationId,
          null,
          providerId,
          messageIdHeader,
          inReplyTo,
          Array.isArray(parsedMail?.references)
            ? parsedMail.references.join(' ')
            : parsedMail?.references ?? null,
          subject,
          snippet,
          bodyText,
          bodyHtml,
          fromName,
          fromAddress,
          JSON.stringify(toAddresses),
          JSON.stringify(ccAddresses),
          sentAt,
          receivedAt,
          isRead,
          isStarred,
          receivedAt,
        );
      // Only explicit reply linkage from a known recipient can stop tracking.
      // Subject-only grouping is insufficient proof (unrelated mail can share a subject).
      if (linkedReply && fromAddress.toLowerCase() !== account.email.toLowerCase()) {
        const senderWasRecipient = this.db.db
          .prepare(
            `SELECT 1 FROM messages m, json_each(m.to_addresses) recipient
             WHERE m.conversation_id = ? AND m.direction = 'outbound' AND lower(recipient.value) = lower(?) LIMIT 1`,
          )
          .get(conversationId, fromAddress);
        const settings = new SettingsRepository(this.db).getAll();
        const autoSubmitted = String(
          parsedMail?.headers.get('auto-submitted') ?? 'no',
        ).toLowerCase();
        const automatic =
          autoSubmitted !== 'no' ||
          parsedMail?.headers.has('x-autoreply') ||
          parsedMail?.headers.has('x-autorespond');
        if (
          senderWasRecipient &&
          settings.autoCompleteOnReply &&
          (!automatic || settings.autoReplyHandling === 'complete')
        ) {
          new FollowUpRepository(this.db).completeFromReply(conversationId);
        }
      }
      return true;
    });
    return write();
  }

  /**
   * Synchronizes every enabled account. An unexpected failure in one account
   * (for example a locked credential store) is reported for that account and
   * never stops the others.
   */
  async syncAllAccounts(): Promise<SyncAllResult> {
    const all = this.accounts.list().filter((a) => a.syncEnabled && a.imapHost);
    const results: SyncAccountResult[] = [];
    let syncedCount = 0;
    for (const account of all) {
      let res: SyncAccountResult;
      try {
        res = await this.syncAccount(account);
      } catch (err) {
        res = {
          accountId: account.id,
          email: account.email,
          syncedCount: 0,
          skippedCount: 0,
          error: `Sync failed for ${account.email}.`,
          detail: err instanceof Error ? err.message : String(err),
        };
      }
      results.push(res);
      syncedCount += res.syncedCount;
    }
    return { syncedCount, results };
  }

  /**
   * Connects, logs in and opens the INBOX with the given settings, then
   * reports where it got to. An unreachable or rejecting server is a result,
   * not a thrown error, so the account form can always show something.
   */
  async testConnection(input: ImapConnectionTestInput): Promise<ImapConnectionTestResult> {
    const host = input.imapHost.trim();
    if (!host) {
      return { ok: false, stage: 'connect', message: 'Enter the IMAP host first.' };
    }
    const account = input.accountId
      ? this.accounts.list().find((a) => a.id === input.accountId) ?? null
      : null;
    const username = input.username?.trim() || account?.username || account?.email || '';
    let password = input.password || null;
    if (!password && account) {
      try {
        password = this.credentials.get(account.id, 'password');
      } catch (err) {
        return {
          ok: false,
          stage: 'login',
          message: 'The stored password could not be read. Enter it again.',
          detail: err instanceof Error ? err.message : String(err),
        };
      }
    }
    if (!password) {
      return { ok: false, stage: 'login', message: 'Enter the password first.' };
    }

    const { port, secure } = resolveImapSecurity(input.imapPort, input.imapSecure ?? true);
    const target = { host, port, secure, username };
    const client = new ImapFlow({
      host,
      port,
      secure,
      auth: { user: username, pass: password },
      tls: tlsOptions(input.allowInsecureTls),
      logger: false,
      // A test must answer quickly; the defaults allow a minute and a half.
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
    });

    let stage: ImapStage = 'connect';
    try {
      await client.connect();
      stage = 'mailbox';
      const lock = await client.getMailboxLock('INBOX');
      const exists =
        typeof client.mailbox === 'object' && client.mailbox ? client.mailbox.exists : 0;
      lock.release();
      try {
        await client.logout();
      } catch {
        client.close();
      }
      return {
        ok: true,
        stage: 'done',
        message: `Connected as ${username}. The inbox holds ${exists} message${exists === 1 ? '' : 's'}.`,
      };
    } catch (err) {
      const failure = describeImapFailure(err, target, stage);
      try {
        client.close();
      } catch {
        // The connection is already gone.
      }
      return {
        ok: false,
        stage: failure.kind === 'auth' ? 'login' : stage,
        message: failure.message,
        detail: failure.detail,
      };
    }
  }
}
