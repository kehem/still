/**
 * Turns a failed IMAP connection, login or command into something a person can
 * act on.
 *
 * The raw errors are unusable on their own: a rejected login is literally
 * "Command failed", and a certificate problem is a Node error code. The top bar
 * used to show only "Sync error", so the reason never reached the user. Every
 * failure now carries a plain-language `message` and the original `detail`.
 *
 * Nothing here ever includes the password: only the host, port, stage and the
 * server's own reply text are used.
 */

export type ImapStage = 'connect' | 'mailbox' | 'fetch';

export interface ImapTarget {
  host: string;
  port: number;
  secure: boolean;
  username: string;
}

export type ImapFailureKind =
  | 'network'
  | 'tls'
  | 'auth'
  | 'mailbox'
  | 'throttled'
  | 'protocol'
  | 'local'
  | 'unknown';

export interface ImapFailure {
  kind: ImapFailureKind;
  /** Plain-language reason, suitable for showing to the user. */
  message: string;
  /** Original technical text, for bug reports. */
  detail: string;
}

type ErrLike = {
  message?: unknown;
  code?: unknown;
  responseText?: unknown;
  responseStatus?: unknown;
  executedCommand?: unknown;
  authenticationFailed?: unknown;
  cert?: unknown;
};

const MAX_TEXT = 400;

function record(value: unknown): ErrLike | null {
  return typeof value === 'object' && value !== null ? (value as ErrLike) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '';
}

function codeOf(err: ErrLike | null): string {
  return text(err?.code);
}

function serverText(err: ErrLike | null): string {
  return text(err?.responseText);
}

/**
 * Name of the IMAP command that failed, e.g. `AUTHENTICATE`. ImapFlow records
 * the full command line with secrets masked; only the name is used here.
 */
function commandOf(err: ErrLike | null): string {
  return text(err?.executedCommand).split(/\s+/)[1]?.toUpperCase() ?? '';
}

/** True when the failure came from the login exchange rather than the socket. */
function isLoginFailure(err: ErrLike | null): boolean {
  if (err?.authenticationFailed === true) return true;
  if (commandOf(err) === 'LOGIN' || commandOf(err) === 'AUTHENTICATE') return true;
  return /AUTHENTICATIONFAILED|AUTHORIZATIONFAILED|invalid credentials|authentication failed|login failed/i.test(
    serverText(err),
  );
}

/** Host names the server certificate is actually valid for. */
function certificateNames(err: ErrLike | null): string[] {
  const cert =
    typeof err?.cert === 'object' && err.cert !== null
      ? (err.cert as Record<string, unknown>)
      : null;
  const alt = text(cert?.subjectaltname);
  const names = alt
    .split(',')
    .map((entry) => entry.trim().replace(/^(?:DNS|IP Address|IP):/, ''))
    .filter(Boolean);
  if (names.length === 0) {
    const subject =
      typeof cert?.subject === 'object' && cert.subject !== null
        ? (cert.subject as Record<string, unknown>)
        : null;
    const commonName = text(subject?.CN);
    if (commonName) names.push(commonName);
  }
  return [...new Set(names)].slice(0, 8);
}

const UNVERIFIABLE_CERT_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'INVALID_CA',
  'UNSUPPORTED_CERTIFICATE_PURPOSE',
]);

const NETWORK_TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EHOSTDOWN',
  'CONNECT_TIMEOUT',
]);

const PROTOCOL_CODES = new Set([
  'InvalidResponse',
  'UnexpectedTag',
  'MissingTag',
  'LineTooLarge',
  'LiteralTooLarge',
  'ResponseTooLarge',
  'TooManyTokens',
  'TooManyResponses',
  'MAX_IMAP_NESTING_REACHED',
  'BodyStructureTooLarge',
  'InvalidSearchResponse',
  'ResponseProcessingFailed',
  'STARTTLS_INJECTION',
  'COMPRESS_TRAILING_DATA',
]);

const CLOSED_CODES = new Set([
  'NoConnection',
  'EConnectionClosed',
  'ClosedAfterConnectText',
  'ClosedAfterConnectTLS',
  'StateLogout',
]);

function where(target: ImapTarget): string {
  return `${target.host}:${target.port}`;
}

function sslAdvice(target: ImapTarget): string {
  return target.secure
    ? `Untick SSL if ${target.port} is a plain IMAP port.`
    : 'Tick SSL and use port 993.';
}

/**
 * @param err   The rejected value from ImapFlow, Node's TLS stack or SQLite.
 * @param target Host, port and username the sync was using.
 * @param stage  What the sync was doing when it failed.
 */
export function describeImapFailure(err: unknown, target: ImapTarget, stage: ImapStage): ImapFailure {
  const e = record(err);
  const code = codeOf(e);
  const message = text(e?.message) || (typeof err === 'string' ? text(err) : '');
  const reply = serverText(e);
  const command = commandOf(e);
  const detail = [
    where(target) + (target.secure ? ' (SSL)' : ''),
    `stage: ${stage}`,
    command ? `command: ${command}` : '',
    code ? `code: ${code}` : '',
    reply || message,
  ]
    .filter(Boolean)
    .join(' · ');
  const server = reply ? ` The server said: “${reply}”.` : '';
  const webmail =
    ' Webmail such as Roundcube usually connects from the mail server itself, so it can work while outside connections fail.';
  const trustHint =
    ' To connect anyway, turn on “Trust this mail server’s certificate even when it cannot be verified” for this account in Settings → Accounts.';

  // ── TLS ────────────────────────────────────────────────────────────────────
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    const names = certificateNames(e);
    return {
      kind: 'tls',
      message:
        `The certificate on ${where(target)} is not valid for “${target.host}”.` +
        (names.length > 0
          ? ` It is valid for ${names.join(', ')}. Use one of those as the IMAP host in Settings.`
          : ' Use the host name the certificate was issued for, usually mail.yourdomain.com.') +
        trustHint,
      detail,
    };
  }
  if (code === 'CERT_HAS_EXPIRED') {
    return {
      kind: 'tls',
      message:
        `The certificate on ${where(target)} has expired, so Still cannot verify the server. ` +
        'It belongs to the mail server, not to Still: renew it there (in cPanel, SSL/TLS Status → Run AutoSSL) or ask your mail host. ' +
        'Also check that this computer’s date and time are right — a clock set ahead makes every certificate look expired.' +
        webmail +
        trustHint,
      detail,
    };
  }
  if (UNVERIFIABLE_CERT_CODES.has(code)) {
    return {
      kind: 'tls',
      message:
        `The certificate on ${where(target)} could not be verified (${code}): it is self-signed or issued by an unknown authority. ` +
        'Still will not send your password over a connection it cannot verify. ' +
        'Use the host name the certificate was issued for, or ask your mail host to install a valid certificate.' +
        webmail +
        trustHint,
      detail,
    };
  }
  if (code === 'EPROTO' || /wrong version number/i.test(message)) {
    return {
      kind: 'tls',
      message: `${where(target)} answered without SSL. ${sslAdvice(target)}`,
      detail,
    };
  }

  // ── Network ────────────────────────────────────────────────────────────────
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return {
      kind: 'network',
      message: `The server name “${target.host}” could not be found. Check the IMAP host in Settings; it is usually mail.yourdomain.com or the server name your mail host gives you.`,
      detail,
    };
  }
  if (code === 'ECONNREFUSED') {
    return {
      kind: 'network',
      message: `Nothing is accepting connections at ${where(target)}. Check the port: 993 with SSL ticked, or 143 with SSL unticked.`,
      detail,
    };
  }
  if (NETWORK_TIMEOUT_CODES.has(code)) {
    return {
      kind: 'network',
      message:
        `The connection to ${where(target)} timed out. A firewall on this computer, the network or the mail host may be blocking IMAP.` +
        webmail,
      detail,
    };
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return {
      kind: 'network',
      message: `The connection to ${where(target)} was cut off before the sync finished. This is usually a firewall or an unstable network.`,
      detail,
    };
  }
  if (code === 'GREETING_TIMEOUT') {
    return {
      kind: 'protocol',
      message:
        `${where(target)} accepted the connection but did not answer like an IMAP server.` +
        (target.secure
          ? ' Check that this port really serves IMAP over SSL.'
          : ' It probably expects SSL: tick SSL and use port 993.'),
      detail,
    };
  }

  // ── Login ──────────────────────────────────────────────────────────────────
  if (isLoginFailure(e)) {
    if (/login is disabled/i.test(message)) {
      return {
        kind: 'auth',
        message: `The server refuses unencrypted logins on ${where(target)}. ${sslAdvice(target)}`,
        detail,
      };
    }
    if (/PRIVACYREQUIRED|STARTTLS/i.test(reply)) {
      return {
        kind: 'auth',
        message: `The server requires an encrypted connection before it accepts a login. ${sslAdvice(target)}`,
        detail,
      };
    }
    if (/no matching authentication method/i.test(message)) {
      return {
        kind: 'auth',
        message: `The server on ${where(target)} offers no login method Still supports.`,
        detail,
      };
    }
    return {
      kind: 'auth',
      message:
        `The server rejected the login for “${target.username}”.` +
        ' Many hosts require the full email address as the username. Check the username and password in Settings, and whether the account needs a separate app password.' +
        server,
      detail,
    };
  }

  // ── Throttling ─────────────────────────────────────────────────────────────
  if (code === 'ETHROTTLE' || /throttl/i.test(reply)) {
    return {
      kind: 'throttled',
      message: 'The server is rate-limiting this account. Wait a few minutes, then sync again.',
      detail,
    };
  }

  // ── Mailbox ────────────────────────────────────────────────────────────────
  if (stage === 'mailbox') {
    return {
      kind: 'mailbox',
      message: `The server would not open the INBOX for “${target.username}”.${server}`,
      detail,
    };
  }

  // ── Protocol ───────────────────────────────────────────────────────────────
  if (code.startsWith('ParserError') || PROTOCOL_CODES.has(code)) {
    return {
      kind: 'protocol',
      message: `Still could not read the reply from ${where(target)} (${code}). This is a compatibility problem between Still and this server.`,
      detail,
    };
  }
  if (CLOSED_CODES.has(code) || code === 'ETIMEOUT') {
    return {
      kind: 'protocol',
      message: `The connection to ${where(target)} was closed by the server before the sync finished.${server}`,
      detail,
    };
  }

  // ── Local database ─────────────────────────────────────────────────────────
  if (code.startsWith('SQLITE_')) {
    return {
      kind: 'local',
      message: `Still could not write to its local database (${code}). Free some disk space or restart Still, then try again.`,
      detail,
    };
  }

  const stageLabel = stage === 'connect' ? 'connecting to the mail server' : 'downloading mail';
  return {
    kind: 'unknown',
    message: `Sync failed while ${stageLabel}.${server || (message ? ` ${message}` : '')}`,
    detail,
  };
}
