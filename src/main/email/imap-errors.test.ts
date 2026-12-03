import { describe, expect, it } from 'vitest';
import { describeImapFailure, type ImapTarget } from './imap-errors';

const target: ImapTarget = {
  host: 'mail.example.com',
  port: 993,
  secure: true,
  username: 'me@example.com',
};

function failure(code: string, extra: Record<string, unknown> = {}, message = 'socket hang up') {
  return describeImapFailure(Object.assign(new Error(message), { code, ...extra }), target, 'connect');
}

describe('certificate problems', () => {
  it('names the hosts a mismatched certificate is actually valid for', () => {
    const result = failure('ERR_TLS_CERT_ALTNAME_INVALID', {
      cert: { subjectaltname: 'DNS:mail.example.com, DNS:webmail.example.com' },
    });
    expect(result.kind).toBe('tls');
    expect(result.message).toContain('not valid for “mail.example.com”');
    expect(result.message).toContain('mail.example.com, webmail.example.com');
  });

  it('falls back to the common name when the certificate lists no alternative names', () => {
    const result = failure('ERR_TLS_CERT_ALTNAME_INVALID', {
      cert: { subject: { CN: 'server1.hosting.example' } },
    });
    expect(result.message).toContain('server1.hosting.example');
  });

  it('refuses a self-signed certificate and says why webmail is unaffected', () => {
    const result = failure('DEPTH_ZERO_SELF_SIGNED_CERT');
    expect(result.kind).toBe('tls');
    expect(result.message).toContain('self-signed');
    expect(result.message).toContain('will not send your password');
    expect(result.message).toContain('Roundcube');
    expect(result.message).toContain('Trust this mail server’s certificate');
    expect(result.detail).toContain('code: DEPTH_ZERO_SELF_SIGNED_CERT');
  });

  it('says an expired certificate belongs to the server, mentions the clock, and points at the opt-in', () => {
    const result = failure('CERT_HAS_EXPIRED');
    expect(result.kind).toBe('tls');
    expect(result.message).toContain('has expired');
    expect(result.message).toContain('belongs to the mail server');
    expect(result.message).toContain('Run AutoSSL');
    expect(result.message).toContain('date and time');
    expect(result.message).toContain('Roundcube');
    expect(result.message).toContain('Settings → Accounts');
  });

  it('explains a plain-text answer on an SSL port', () => {
    const result = describeImapFailure(
      Object.assign(new Error('write EPROTO'), { code: 'EPROTO' }),
      { ...target, port: 143, secure: false },
      'connect',
    );
    expect(result.kind).toBe('tls');
    expect(result.message).toContain('answered without SSL');
    expect(result.message).toContain('Tick SSL and use port 993.');
  });
});

describe('network problems', () => {
  it('explains an unknown host', () => {
    const result = failure('ENOTFOUND', {}, 'getaddrinfo ENOTFOUND mail.example.com');
    expect(result.kind).toBe('network');
    expect(result.message).toContain('“mail.example.com” could not be found');
  });

  it('explains a refused connection with the port to check', () => {
    const result = failure('ECONNREFUSED');
    expect(result.message).toContain('Nothing is accepting connections at mail.example.com:993');
    expect(result.message).toContain('993 with SSL ticked');
  });

  it('explains a timeout and that webmail can still work', () => {
    const result = failure('ETIMEDOUT');
    expect(result.kind).toBe('network');
    expect(result.message).toContain('timed out');
    expect(result.message).toContain('Roundcube');
  });

  it('explains a server that never sends a greeting', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Failed to receive greeting from server in required time'), {
        code: 'GREETING_TIMEOUT',
      }),
      { ...target, port: 143, secure: false },
      'connect',
    );
    expect(result.kind).toBe('protocol');
    expect(result.message).toContain('did not answer like an IMAP server');
    expect(result.message).toContain('tick SSL and use port 993');
  });
});

describe('login problems', () => {
  it('turns "Command failed" from a login into a credentials hint', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), {
        responseStatus: 'NO',
        responseText: '[AUTHENTICATIONFAILED] Authentication failed.',
        executedCommand: 'A1 LOGIN "me@example.com" "***"',
      }),
      target,
      'connect',
    );
    expect(result.kind).toBe('auth');
    expect(result.message).toContain('rejected the login for “me@example.com”');
    expect(result.message).toContain('full email address');
    expect(result.message).toContain('Authentication failed.');
    expect(result.detail).toContain('command: LOGIN');
  });

  it('recognises a failed AUTHENTICATE without a server response code', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), {
        responseStatus: 'NO',
        responseText: 'Login failed.',
        executedCommand: 'A2 AUTHENTICATE PLAIN',
      }),
      target,
      'connect',
    );
    expect(result.kind).toBe('auth');
  });

  it('asks for SSL when the server disables unencrypted login', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Login is disabled'), { authenticationFailed: true }),
      { ...target, port: 143, secure: false },
      'connect',
    );
    expect(result.kind).toBe('auth');
    expect(result.message).toContain('refuses unencrypted logins');
    expect(result.message).toContain('Tick SSL and use port 993.');
  });

  it('asks for SSL when the server requires STARTTLS before login', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), {
        responseStatus: 'NO',
        responseText: '[PRIVACYREQUIRED] Plaintext authentication disallowed on non-secure (SSL/TLS) connections.',
        executedCommand: 'A1 LOGIN "me@example.com" "***"',
      }),
      { ...target, port: 143, secure: false },
      'connect',
    );
    expect(result.message).toContain('requires an encrypted connection');
  });

  it('never repeats the password from the failed command line', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), {
        responseStatus: 'NO',
        responseText: 'Authentication failed.',
        executedCommand: 'A1 LOGIN "me@example.com" "hunter2"',
      }),
      target,
      'connect',
    );
    expect(result.message).not.toContain('hunter2');
    expect(result.detail).not.toContain('hunter2');
  });
});

describe('server and local problems', () => {
  it('does not mistake a failed SELECT for a login problem', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), {
        responseStatus: 'NO',
        responseText: "Mailbox doesn't exist: INBOX",
        executedCommand: 'A2 SELECT INBOX',
      }),
      target,
      'mailbox',
    );
    expect(result.kind).toBe('mailbox');
    expect(result.message).toContain('would not open the INBOX');
    expect(result.message).toContain("Mailbox doesn't exist");
  });

  it('recognises rate limiting', () => {
    expect(failure('ETHROTTLE').kind).toBe('throttled');
  });

  it('recognises a reply it cannot parse', () => {
    const result = failure('ParserError12');
    expect(result.kind).toBe('protocol');
    expect(result.message).toContain('ParserError12');
  });

  it('recognises a connection the server closed', () => {
    const result = failure('NoConnection', {}, 'Connection not available');
    expect(result.kind).toBe('protocol');
    expect(result.message).toContain('closed by the server');
  });

  it('recognises a local database failure', () => {
    const result = describeImapFailure(
      Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' }),
      target,
      'fetch',
    );
    expect(result.kind).toBe('local');
    expect(result.message).toContain('local database');
  });

  it('falls back to the stage and the server text for anything else', () => {
    const result = describeImapFailure(
      Object.assign(new Error('Command failed'), { responseStatus: 'BAD', responseText: 'Server too busy' }),
      target,
      'fetch',
    );
    expect(result.kind).toBe('unknown');
    expect(result.message).toContain('downloading mail');
    expect(result.message).toContain('Server too busy');
  });

  it('handles a thrown string', () => {
    expect(describeImapFailure('something broke', target, 'connect').message).toContain('something broke');
  });
});
