/**
 * A scripted IMAP server for tests, so the real ImapFlow client is exercised
 * over a real socket instead of being mocked. It speaks only what a sync
 * needs: greeting, login, mailbox selection and a FETCH of raw messages.
 */
import net from 'node:net';
import tls from 'node:tls';

export interface FakeAddress {
  name?: string;
  address: string;
}

export interface FakeEnvelope {
  date?: string;
  subject?: string;
  from?: FakeAddress[];
  to?: FakeAddress[];
  inReplyTo?: string;
  messageId?: string;
}

export interface FakeImapMessage {
  uid: number;
  flags?: string[];
  /** Raw IMAP ENVELOPE list, built with `imapEnvelope()`. */
  envelope: string;
  /** Raw RFC 5322 message. */
  source: string;
}

export interface FakeImapOptions {
  /** Reply to LOGIN / AUTHENTICATE with a tagged NO instead of OK. */
  rejectLogin?: boolean;
  /** Reply to SELECT with a tagged NO instead of opening the mailbox. */
  rejectSelect?: boolean;
  messages?: FakeImapMessage[];
  /** Hang up right after answering FETCH, like a server dropping the session. */
  dropAfterFetch?: boolean;
  /** Hang up without answering LOGOUT. */
  dropOnLogout?: boolean;
  /** Serve IMAP over implicit TLS (port 993 style) with this key and certificate. */
  tls?: { key: string; cert: string };
}

export interface FakeImapServer {
  port: number;
  /** Every command line the client sent, in order. */
  commands: string[];
  close(): Promise<void>;
}

function quote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

function addressList(addresses: FakeAddress[] | undefined): string {
  if (!addresses || addresses.length === 0) return 'NIL';
  const entries = addresses.map(({ name, address }) => {
    const at = address.lastIndexOf('@');
    const mailbox = at === -1 ? address : address.slice(0, at);
    const host = at === -1 ? '' : address.slice(at + 1);
    return `(${name ? quote(name) : 'NIL'} NIL ${quote(mailbox)} ${quote(host)})`;
  });
  return `(${entries.join(' ')})`;
}

/** Builds the parenthesised ENVELOPE list of an IMAP FETCH response. */
export function imapEnvelope(env: FakeEnvelope): string {
  const from = addressList(env.from);
  return (
    '(' +
    [
      env.date ? quote(env.date) : 'NIL',
      env.subject ? quote(env.subject) : 'NIL',
      from,
      from,
      from,
      addressList(env.to),
      'NIL',
      'NIL',
      env.inReplyTo ? quote(env.inReplyTo) : 'NIL',
      env.messageId ? quote(env.messageId) : 'NIL',
    ].join(' ') +
    ')'
  );
}

/** A minimal plain-text RFC 5322 message. */
export function rawMessage(headers: Record<string, string>, body: string): string {
  const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}`);
  return [...lines, '', body, ''].join('\r\n');
}

export async function startFakeImap(options: FakeImapOptions = {}): Promise<FakeImapServer> {
  const messages = options.messages ?? [];
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();

  const onConnection = (socket: net.Socket): void => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    socket.write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] Fake IMAP ready\r\n');

    let buffer = Buffer.alloc(0);
    let pendingAuthTag: string | null = null;

    const handle = (line: string): void => {
      commands.push(line);
      const [tag, rawCommand, ...rest] = line.split(' ');
      const command = (rawCommand ?? '').toUpperCase();

      if (pendingAuthTag) {
        const authTag = pendingAuthTag;
        pendingAuthTag = null;
        socket.write(
          options.rejectLogin
            ? `${authTag} NO [AUTHENTICATIONFAILED] Authentication failed.\r\n`
            : `${authTag} OK [CAPABILITY IMAP4rev1] Logged in\r\n`,
        );
        return;
      }

      switch (command) {
        case 'CAPABILITY':
          socket.write('* CAPABILITY IMAP4rev1 AUTH=PLAIN UIDPLUS\r\n');
          socket.write(`${tag} OK CAPABILITY completed\r\n`);
          return;
        case 'ID':
          socket.write('* ID NIL\r\n');
          socket.write(`${tag} OK ID completed\r\n`);
          return;
        case 'AUTHENTICATE':
          pendingAuthTag = tag;
          socket.write('+ \r\n');
          return;
        case 'LOGIN':
          socket.write(
            options.rejectLogin
              ? `${tag} NO [AUTHENTICATIONFAILED] Authentication failed.\r\n`
              : `${tag} OK LOGIN completed\r\n`,
          );
          return;
        case 'ENABLE':
        case 'NOOP':
        case 'CLOSE':
          socket.write(`${tag} OK ${command} completed\r\n`);
          return;
        case 'NAMESPACE':
          socket.write('* NAMESPACE (("" "/")) NIL NIL\r\n');
          socket.write(`${tag} OK NAMESPACE completed\r\n`);
          return;
        case 'LIST':
        case 'LSUB':
          socket.write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
          socket.write(`${tag} OK ${command} completed\r\n`);
          return;
        case 'SELECT':
        case 'EXAMINE':
          if (options.rejectSelect) {
            socket.write(`${tag} NO Mailbox doesn't exist: INBOX\r\n`);
            return;
          }
          socket.write('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n');
          socket.write(`* ${messages.length} EXISTS\r\n`);
          socket.write('* 0 RECENT\r\n');
          socket.write('* OK [UIDVALIDITY 1] UIDs valid\r\n');
          socket.write(`* OK [UIDNEXT ${messages.length + 101}] Predicted next UID\r\n`);
          socket.write(
            '* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Flags permitted\r\n',
          );
          socket.write(`${tag} OK [READ-WRITE] ${command} completed\r\n`);
          return;
        case 'FETCH': {
          const range = rest[0] ?? '1:*';
          const from = Number.parseInt(range.split(':')[0], 10) || 1;
          messages.forEach((message, index) => {
            const seq = index + 1;
            if (seq < from) return;
            const source = Buffer.from(message.source, 'utf8');
            const flags = (message.flags ?? []).map((flag) => `\\${flag}`).join(' ');
            socket.write(
              `* ${seq} FETCH (UID ${message.uid} FLAGS (${flags}) ` +
                `INTERNALDATE "01-Dec-2025 10:00:00 +0000" ENVELOPE ${message.envelope} ` +
                `BODY[] {${source.length}}\r\n`,
            );
            socket.write(source);
            socket.write(')\r\n');
          });
          socket.write(`${tag} OK FETCH completed\r\n`);
          if (options.dropAfterFetch) {
            setTimeout(() => socket.destroy(), 25);
          }
          return;
        }
        case 'LOGOUT':
          if (options.dropOnLogout) {
            socket.destroy();
            return;
          }
          socket.write('* BYE Logging out\r\n');
          socket.write(`${tag} OK LOGOUT completed\r\n`);
          socket.end();
          return;
        default:
          socket.write(`${tag} BAD Unsupported command ${command}\r\n`);
      }
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      let end = buffer.indexOf('\r\n');
      while (end !== -1) {
        const line = buffer.subarray(0, end).toString('utf8');
        buffer = buffer.subarray(end + 2);
        handle(line);
        end = buffer.indexOf('\r\n');
      }
    });
  };
  const server = options.tls
    ? tls.createServer({ key: options.tls.key, cert: options.tls.cert }, onConnection)
    : net.createServer(onConnection);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as net.AddressInfo).port;

  return {
    port,
    commands,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
