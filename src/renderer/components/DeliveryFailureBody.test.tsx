// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ConversationDetail, Message } from '../../shared/types';
import { splitDeliveryFailureHeaders } from './DeliveryFailureBody';
import { ReadingPane } from './ReadingPane';

vi.mock('../hooks/useDateFormatters', () => ({ useDateFormatters: () => ({ full: () => 'date', relative: () => 'date' }) }));
afterEach(cleanup);

const notice = 'Delivery failed.\n\n--- Original message ---\n\nX-Received: by mx.example\nARC-Seal: a=rsa-sha256;\n signature=abc\nFrom: sender@example.com\nTo: group@example.com\nSubject: Test\nContent-Type: text/plain\n\nOriginal message body.\n';

function renderMessage(overrides: Partial<Message> = {}) {
  const message = { id: 'm1', fromName: 'Mail Delivery Subsystem', fromAddress: 'mailer-daemon@example.com',
    bodyText: notice, bodyHtml: null, toAddresses: [], direction: 'inbound', sentAt: '2026-01-01T00:00:00Z',
    deletedAt: null, hasAttachments: false, ...overrides } as Message;
  const detail = { conversation: { id: 'c1', subject: 'Delivery failed', participants: ['sender@example.com'] }, messages: [message] } as ConversationDetail;
  return render(<ReadingPane detail={detail} account={null} followUp={null} onReply={vi.fn()} onEnableFollowUp={vi.fn()}
    onDisableFollowUp={vi.fn()} onReplyWithFollowUp={vi.fn()} onTrash={vi.fn()} onSendFollowUp={vi.fn()} />);
}

describe('delivery failure original headers', () => {
  it('splits folded headers while preserving the failure notice and original message', () => {
    const parts = splitDeliveryFailureHeaders('MAILER-DAEMON@example.com', notice)!;
    expect(parts.before).toContain('Delivery failed.');
    expect(parts.headers).toContain('ARC-Seal: a=rsa-sha256;\n signature=abc');
    expect(parts.headers).toContain('Content-Type: text/plain');
    expect(parts.after).toContain('Original message body.');
    expect(parts.before + parts.headers + parts.after).toBe(notice);
  });

  it('leaves normal messages, quoted separators, and ambiguous headers alone', () => {
    expect(splitDeliveryFailureHeaders('friend@example.com', notice)).toBeNull();
    expect(splitDeliveryFailureHeaders('postmaster@example.com', notice.replace('--- Original message ---', '> --- Original message ---'))).toBeNull();
    expect(splitDeliveryFailureHeaders('postmaster@example.com', 'Failure\n--- Original message ---\nFrom: sender\nSubject: hello\n\nBody')).toBeNull();
    expect(splitDeliveryFailureHeaders('postmaster@example.com', 'Failure\n--- Original message ---\nReceived: mx\n\nBody')).toBeNull();
  });

  it('shows the notice and original body, with headers collapsed and expandable', () => {
    renderMessage();
    expect(screen.getByText(/Delivery failed\./).textContent).toContain('Original message');
    expect(screen.getByText(/Original message body/)).toBeTruthy();
    const summary = screen.getByText('Original message technical headers');
    const details = summary.closest('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('Content-Type: text/plain');
    fireEvent.click(summary);
    expect(details.open).toBe(true);
  });

  it('keeps the formatted original accessible for recognised HTML notices', async () => {
    renderMessage({ bodyHtml: '<p>Formatted notice</p>' });
    expect(screen.queryByTitle('Message m1')).toBeNull();
    fireEvent.click(screen.getByText('View original formatted message'));
    await waitFor(() => expect(screen.getByTitle('Message m1').getAttribute('srcdoc')).toContain('Formatted notice'));
  });

  it('uses the normal HTML rendering for unrelated messages', () => {
    renderMessage({ fromAddress: 'person@example.com', bodyHtml: '<p>Original HTML</p>' });
    expect(screen.queryByText('Original message technical headers')).toBeNull();
    expect(screen.getByTitle('Message m1').getAttribute('srcdoc')).toContain('Original HTML');
  });
});
