// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FollowUpListItem } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/constants';
const mocks = vi.hoisted(() => ({ update: vi.fn(), schedule: vi.fn(), getImport: vi.fn(), saveImport: vi.fn() }));
vi.mock('../services/api', () => ({ isElectron: false, getAPI: () => ({ listSchedules: async () => [{ id: 'quick', name: 'Quick', stages: [1, 2] }], getFollowUpImport: mocks.getImport, saveFollowUpImport: mocks.saveImport, updateFollowUpStatus: mocks.update, setFollowUpSchedule: mocks.schedule }) }));
mocks.getImport.mockResolvedValue({ fileName: '', sourceBase64: '', rows: [], stage: 0, selectedRows: [], rowStages: {}, bodySource: 'spreadsheet', customBodies: ['', '', ''] });
mocks.saveImport.mockImplementation(async (value: unknown) => value);
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: DEFAULT_SETTINGS }) }));
// The spreadsheet panel resolves saved templates through getAPI() too.
vi.mock('../features/followups/spreadsheet', async original => {
  const actual = await original<typeof import('../features/followups/spreadsheet')>();
  return {
    ...actual,
    matchFollowUp: (row: Parameters<typeof actual.matchFollowUp>[0], list: Parameters<typeof actual.matchFollowUp>[1]) =>
      list.find(listItem => listItem.sequence.id === row.conversationId) ? { item: list.find(listItem => listItem.sequence.id === row.conversationId)! } : { error: 'No matching tracked conversation' },
  };
});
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


it('shows the imported spreadsheet only when Manage spreadsheet is open and saves edits', async () => {
  mocks.getImport.mockResolvedValueOnce({ fileName: 'saved.csv', sourceBase64: '', rows: [{ row: 2, email: 'future@example.com', account: '', conversationId: '', subject: '', messages: ['Hello'] }], stage: 0, selectedRows: [], rowStages: {}, bodySource: 'custom', customBodies: ['Saved text', '', ''] });
  await act(async () => { render(page([item('future', new Date(2099, 0, 1))])); });
  // Same pattern as Automation: the import panel starts hidden.
  expect(screen.queryByRole('button', { name: 'Download Excel template' })).toBeNull();
  expect(screen.queryByText('Upload follow-up spreadsheet')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Manage spreadsheet' }));
  expect(screen.getByRole('button', { name: 'Download Excel template' })).toBeTruthy();
  // The tracked-conversation list stays visible underneath, like Automation's queue.
  expect(screen.getByRole('tablist')).toBeTruthy();
  // The saved workspace loads asynchronously.
  fireEvent.change(await screen.findByLabelText('Follow-up 1 body'), { target: { value: 'Edited text' } });
  // Closing unmounts the panel (as Automation's import panel does), so the
  // edit is preserved by the saved workspace rather than component state.
  await waitFor(() => expect(mocks.saveImport).toHaveBeenCalledWith(expect.objectContaining({ customBodies: ['Edited text', '', ''] })));
  fireEvent.click(screen.getByRole('button', { name: 'Back to follow-ups' }));
  expect(screen.queryByRole('button', { name: 'Download Excel template' })).toBeNull();
  expect(screen.getByRole('tablist')).toBeTruthy();
});

it('keeps the imported row preview hidden until it is requested', async () => {
  mocks.getImport.mockResolvedValueOnce({ fileName: 'saved.csv', sourceBase64: '', rows: [{ row: 2, email: 'future@example.com', account: '', conversationId: 'future', subject: 'Hello', messages: ['One', 'Two', 'Three'] }], stage: 0, selectedRows: [], rowStages: {}, bodySource: 'spreadsheet', customBodies: ['', '', ''] });
  await act(async () => { render(page([item('future', new Date(2099, 0, 1))])); });
  fireEvent.click(screen.getByRole('button', { name: 'Manage spreadsheet' }));
  // Same summary line as Automation's queue: rows, matched, ready, selected.
  expect((await screen.findByText(/^1 row · /)).textContent).toContain('1 matched');
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview imported rows' }));
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.getByLabelText('Select follow-up row 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hide preview' }));
  expect(screen.queryByRole('table')).toBeNull();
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
