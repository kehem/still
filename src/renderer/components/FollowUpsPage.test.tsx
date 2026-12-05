// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FollowUpListItem } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/constants';
const mocks = vi.hoisted(() => ({ update: vi.fn(), schedule: vi.fn(), getImport: vi.fn() }));
vi.mock('../services/api', () => ({ getAPI: () => ({ listSchedules: async () => [{ id: 'quick', name: 'Quick', stages: [1, 2] }], getFollowUpImport: mocks.getImport, saveFollowUpImport: async (value: unknown) => value, updateFollowUpStatus: mocks.update, setFollowUpSchedule: mocks.schedule }) }));
mocks.getImport.mockResolvedValue({ fileName: '', sourceBase64: '', rows: [], stage: 0, selectedRows: [], rowStages: {}, bodySource: 'spreadsheet', customBodies: ['', '', ''] });
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: DEFAULT_SETTINGS }) }));
import { FollowUpsPage } from './FollowUpsPage';
function item(id: string, date: Date, status: FollowUpListItem['status'] = 'scheduled') {
  return { subject: id, recipient: `${id}@example.com`, status, lastSentAt: date.toISOString(), nextDueAt: date.toISOString(), currentStage: 0, stageCount: 3,
    account: { displayName: 'Personal', color: null }, sequence: { id, status, snoozedUntil: null } } as FollowUpListItem;
}
function page(items: FollowUpListItem[]) { return <FollowUpsPage items={items} onOpen={() => {}} onChanged={() => {}} onSendFollowUp={() => {}} />; }
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('only renders the selected date tab and separates past, current and future days', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 19, 12));
  await act(async () => { render(page([
    item('today-message', new Date(2026, 10, 19, 23)),
    item('past-message', new Date(2026, 10, 18, 23)),
    item('future-message', new Date(2026, 10, 20, 9)),
    item('finished-message', new Date(2026, 10, 19, 9), 'completed'),
  ])); });
  fireEvent.click(screen.getByRole('tab', { name: /^Today / }));
  expect(screen.getByText('today-message')).toBeTruthy();
  expect(screen.queryByText('past-message')).toBeNull();
  expect(screen.queryByText('future-message')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /^Due / }));
  expect(screen.getByText('past-message')).toBeTruthy();
  expect(screen.queryByText('today-message')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /^Upcoming / }));
  expect(screen.getByText('future-message')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: /^Completed / }));
  expect(screen.getByText('finished-message')).toBeTruthy();
});
it('moves today items into Due automatically after midnight while the page stays open', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 19, 23, 59, 45));
  await act(async () => { render(page([item('rolling-message', new Date(2026, 10, 19, 9))])); });
  fireEvent.click(screen.getByRole('tab', { name: /^Today / }));
  expect(screen.getByText('rolling-message')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(screen.queryByText('rolling-message')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /^Due / }));
  expect(screen.getByText('rolling-message')).toBeTruthy();
});
it('includes future and waiting conversations in All active without requiring a due date', async () => {
  const future = item('not-due', new Date(2099, 0, 1));
  const waiting = item('waiting-for-reply', new Date(2099, 0, 2), 'waiting');
  await act(async () => { render(page([future, waiting])); });
  fireEvent.click(screen.getByRole('tab', { name: /^All active / }));
  expect(screen.getByText('not-due')).toBeTruthy();
  expect(screen.getByText('waiting-for-reply')).toBeTruthy();
  expect(screen.getAllByTitle('Send follow-up')).toHaveLength(2);
});


it('keeps spreadsheet tools separate from the list and preserves the imported workspace when switching', async () => {
  mocks.getImport.mockResolvedValueOnce({ fileName: 'saved.csv', sourceBase64: '', rows: [{ row: 2, email: 'future@example.com', account: '', conversationId: '', subject: '', messages: ['Hello'] }], stage: 0, selectedRows: [], rowStages: {}, bodySource: 'custom', customBodies: ['Saved text', '', ''] });
  await act(async () => { render(page([item('future', new Date(2099, 0, 1))])); });
  expect(screen.queryByRole('button', { name: 'Import Excel / CSV' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Spreadsheet tools' }));
  expect(screen.getByRole('button', { name: 'Import Excel / CSV' })).toBeTruthy();
  expect(screen.queryByRole('tablist')).toBeNull();
  fireEvent.change(screen.getByLabelText('Follow-up 1 body'), { target: { value: 'Edited text' } });
  fireEvent.click(screen.getByRole('button', { name: 'Back to follow-ups' }));
  expect(screen.getByRole('tablist')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Spreadsheet tools' }));
  expect((screen.getByLabelText('Follow-up 1 body') as HTMLTextAreaElement).value).toBe('Edited text');
});

it('opens the conversation separately from preparing a follow-up and keeps more actions accessible', async () => {
  const tracked = item('today', new Date());
  const open = vi.fn(), send = vi.fn(), changed = vi.fn();
  mocks.update.mockResolvedValue(undefined);
  await act(async () => { render(<FollowUpsPage items={[tracked]} onOpen={open} onSendFollowUp={send} onChanged={changed} />); });
  fireEvent.click(screen.getByTitle('Open conversation'));
  expect(open).toHaveBeenCalledWith(tracked);
  fireEvent.click(screen.getByTitle('Send follow-up'));
  expect(send).toHaveBeenCalledWith(tracked);
  const more = screen.getByRole('button', { name: /More options for/ });
  expect(more.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(more);
  expect(more.getAttribute('aria-expanded')).toBe('true');
  fireEvent.change(screen.getByRole('combobox', { name: /Snooze/ }), { target: { value: '1' } });
  await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('today', 'snoozed', 1));
  await waitFor(() => expect(changed).toHaveBeenCalled());
});

it('lets keyboard users navigate the date tabs', async () => {
  await act(async () => { render(page([])); });
  const today = screen.getByRole('tab', { name: /^Today / });
  today.focus();
  fireEvent.keyDown(today, { key: 'ArrowRight' });
  const due = screen.getByRole('tab', { name: /^Due / });
  expect(document.activeElement).toBe(due);
  expect(due.getAttribute('aria-selected')).toBe('true');
});
