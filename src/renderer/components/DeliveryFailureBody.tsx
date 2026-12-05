import { useState } from 'react';

interface OriginalHeaders {
  before: string;
  headers: string;
  after: string;
}

/** Only split recognisable, unquoted original headers in mail-daemon notices.
 * Anything ambiguous is left untouched and follows the normal display path. */
export function splitDeliveryFailureHeaders(fromAddress: string, body: string): OriginalHeaders | null {
  if (!/^(?:mailer-daemon|postmaster)@[^\s@]+$/i.test(fromAddress.trim())) return null;

  const text = body.replace(/\r\n?/g, '\n');
  const marker = /^[-]{2,}\s*original message\s*[-]{2,}[ \t]*$/im.exec(text);
  if (!marker) return null;

  // The separator may be followed by empty lines before the first header.
  const start = marker.index + marker[0].length;
  const prefix = /^\n(?:[ \t]*\n)*/.exec(text.slice(start));
  if (!prefix) return null;
  const headerStart = start + prefix[0].length;
  const lines = text.slice(headerStart).split('\n');
  const headerLine = /^[!-9;-~]+:[ \t]*.*$/;
  const names: string[] = [];
  let end = 0;
  for (const line of lines) {
    if (headerLine.test(line)) {
      names.push(line.slice(0, line.indexOf(':')).toLowerCase());
    } else if (!names.length || !/^[ \t]+\S/.test(line)) {
      break;
    }
    end += line.length + 1;
  }
  // Avoid hiding an ordinary message with a coincidental separator or a
  // couple of prose lines. Common transport headers establish the context.
  if (names.length < 2 || !names.some(name => /^(received|x-received|arc-seal|dkim-signature|authentication-results)$/.test(name))) {
    return null;
  }
  const headerEnd = Math.min(headerStart + end, text.length);
  return { before: text.slice(0, headerStart), headers: text.slice(headerStart, headerEnd), after: text.slice(headerEnd) };
}

const bodyClass = 'whitespace-pre-wrap text-[14px] leading-relaxed text-text';

export function DeliveryFailureBody({ parts, formattedMessage }: {
  parts: OriginalHeaders;
  formattedMessage?: React.ReactNode;
}) {
  const [showFormatted, setShowFormatted] = useState(false);
  return (
    <div className="mt-2">
      <div className={bodyClass}>{parts.before}</div>
      <details className="my-2 text-[13px] text-text-secondary">
        <summary className="cursor-pointer">Original message technical headers</summary>
        <pre className="mt-2 whitespace-pre-wrap break-all text-[12px]">{parts.headers}</pre>
      </details>
      {parts.after && <div className={bodyClass}>{parts.after}</div>}
      {formattedMessage && (
        <details className="mt-3 text-[13px] text-text-secondary" onToggle={(event) => setShowFormatted(event.currentTarget.open)}>
          <summary className="cursor-pointer">View original formatted message</summary>
          {showFormatted && formattedMessage}
        </details>
      )}
    </div>
  );
}
