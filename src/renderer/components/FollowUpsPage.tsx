import { FollowUpSpreadsheet } from '../features/followups/FollowUpSpreadsheet';
import { FOLLOW_UP_TABS, followUpTab, followUpDate, type FollowUpTab } from '../../shared/followup/tabs';
import { useEffect, useState } from 'react';
import type { FollowUpListItem, FollowUpSchedule } from '../../shared/types';
import { getAPI } from '../services/api';
import { useDateFormatters } from '../hooks/useDateFormatters';
import { useSettings } from '../hooks/useSettings';
import { BellIcon, SendIcon } from './icons';

interface FollowUpsPageProps {
  items: FollowUpListItem[];
  onOpen: (item: FollowUpListItem) => void;
  onSendFollowUp: (item: FollowUpListItem, body?: string, subject?: string) => void;
  onChanged: () => void;
}

export function FollowUpsPage({ items, onOpen, onSendFollowUp, onChanged }: FollowUpsPageProps) {
  const tabs = [{ key: 'all', label: 'All active', heading: 'All active follow-ups' }, ...FOLLOW_UP_TABS] as const;
  const [tab, setTab] = useState<FollowUpTab | 'all'>('today');
  const [spreadsheetOpen, setSpreadsheetOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  const [schedules, setSchedules] = useState<FollowUpSchedule[]>([]);

  useEffect(() => {
    let active = true;
    void getAPI()
      .listSchedules()
      .then((list) => {
        if (active) setSchedules(list);
      })
      .catch(() => { if (active) setSchedules([]); });
    return () => {
      active = false;
    };
  }, []);

  const buckets = Object.fromEntries(tabs.map(t => [t.key,
    items.filter(item => t.key === 'all' ? !['completed', 'replied', 'cancelled'].includes(item.status) : followUpTab(item, now) === t.key).sort((a, b) =>
      (followUpDate(a) || a.lastSentAt).localeCompare(followUpDate(b) || b.lastSentAt)),
  ])) as Record<FollowUpTab | 'all', FollowUpListItem[]>;
  const selected = tabs.find(t => t.key === tab)!;

  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-3xl">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <h1 className="text-[22px] font-semibold">Follow-ups</h1>
            <p className="mt-1 text-[13px] text-text-secondary">
              {spreadsheetOpen ? 'Import and prepare follow-ups from a spreadsheet.' : 'A quiet place to keep track of conversations.'}
            </p>
          </div>
          <button type="button" onClick={() => setSpreadsheetOpen(value => !value)}
            aria-expanded={spreadsheetOpen} aria-controls="followup-spreadsheet-tools"
            className="rounded-md border border-border px-3 py-2 text-[12px] font-medium text-text-secondary transition-colors hover:border-border-strong hover:text-text">
            {spreadsheetOpen ? 'Back to follow-ups' : 'Spreadsheet tools'}
          </button>
        </header>

        <div id="followup-spreadsheet-tools" hidden={!spreadsheetOpen}>
          <FollowUpSpreadsheet items={items} onPrepare={onSendFollowUp} />
        </div>
        <div hidden={spreadsheetOpen}>
          <div role="tablist" aria-label="Follow-up dates" className="mt-2 flex gap-1 overflow-x-auto border-b border-border">
            {tabs.map((entry, index) => <button key={entry.key} type="button" role="tab"
              id={`followup-tab-${entry.key}`} aria-controls={`followup-panel-${entry.key}`}
              aria-selected={tab === entry.key} tabIndex={tab === entry.key ? 0 : -1}
              onClick={() => { setNow(new Date()); setTab(entry.key); }}
              onKeyDown={event => {
                let next = index;
                if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
                else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = tabs.length - 1;
                else return;
                event.preventDefault(); setNow(new Date()); setTab(tabs[next].key);
                document.getElementById(`followup-tab-${tabs[next].key}`)?.focus();
              }}
              className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-[12px] transition-colors ${tab === entry.key ? 'border-accent font-semibold text-text' : 'border-transparent text-text-secondary hover:text-text'}`}>
              {entry.label}<span className="text-[10px] tabular-nums text-text-tertiary">{buckets[entry.key].length}</span>
            </button>)}
          </div>
          <section role="tabpanel" id={`followup-panel-${tab}`} aria-labelledby={`followup-tab-${tab}`} className="mt-5" tabIndex={0}>
            {buckets[tab].length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-20 text-center">
                <BellIcon size={26} className="text-text-tertiary" />
                <p className="text-[13px] font-medium">{items.length === 0 ? 'No follow-ups yet' : `Nothing ${tab === 'today' ? 'due today' : tab === 'due' ? 'past due' : `in ${selected.label.toLowerCase()}`}`}</p>
                <p className="max-w-xs text-[12px] text-text-secondary">{items.length === 0 ? 'Enable follow-up when you send an email to track the conversation here.' : tab === 'today' ? 'Your follow-ups for today will appear here.' : 'Choose another tab to see more conversations.'}</p>
              </div>
            ) : <>
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">{selected.heading}</h2>
                <span className="text-[11px] text-text-tertiary">{buckets[tab].length} {buckets[tab].length === 1 ? 'conversation' : 'conversations'}</span>
              </div>
              {buckets[tab].map(item => <FollowUpRow key={item.sequence.id} item={item} schedules={schedules}
                onOpen={() => onOpen(item)} onSendFollowUp={() => onSendFollowUp(item)} onChanged={onChanged} />)}
            </>}
          </section>
        </div>
      </div>
    </main>
  );
}

function FollowUpRow({ item, schedules, onOpen, onSendFollowUp, onChanged }: {
  item: FollowUpListItem;
  schedules: FollowUpSchedule[];
  onOpen: () => void;
  onSendFollowUp: () => void;
  onChanged: () => void;
}) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { settings } = useSettings();
  const dates = useDateFormatters();
  const terminal = item.status === 'completed' || item.status === 'replied' || item.status === 'cancelled';
  const snoozeOptions = [settings.snoozeDefaultDays, 1, 3, 7]
    .filter((days, index, all) => days > 0 && all.indexOf(days) === index).slice(0, 4);

  const update = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setOptionsOpen(false);
      onChanged();
    } catch {
      setError('Could not update this follow-up. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const actionClass = 'rounded-md border border-border px-2.5 py-1.5 text-[12px] text-text-secondary transition-colors hover:border-border-strong hover:text-text';

  return (
    <div className="group border-b border-border py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <button type="button" onClick={onOpen} title="Open conversation" className="min-w-[180px] flex-1 text-left">
          <span className="block truncate text-[13px] font-semibold text-text">{item.recipient}</span>
          <span className="mt-0.5 block truncate text-[13px] text-text-secondary">{item.subject}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-text-tertiary">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.account.color ?? '#9a9a9a' }} />
            <span>{item.account.displayName}</span><span>·</span>
            <span>{terminal ? item.status.charAt(0).toUpperCase() + item.status.slice(1) : `Next: follow-up ${Math.max(item.sentFollowUpCount ?? 0, item.currentStage) + 1}`}</span><span>·</span>
            <span>Last sent {dates.relative(item.lastSentAt)}</span>
            {item.status === 'snoozed' && item.sequence.snoozedUntil
              ? <><span>·</span><span>Snoozed until {dates.relative(item.sequence.snoozedUntil)}</span></>
              : item.nextDueAt && !terminal ? <><span>·</span><span>Due {dates.relative(item.nextDueAt)}</span></> : null}
          </span>
        </button>
        {!terminal && <div className="flex items-center gap-2">
          <button type="button" title="Send follow-up" onClick={onSendFollowUp}
            className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[12px] font-medium text-text transition-colors hover:border-border-strong hover:bg-surface-hover">
            <SendIcon size={13} /> <span>Follow up</span>
          </button>
          <button type="button" aria-expanded={optionsOpen} aria-label={`More options for ${item.recipient}`} onClick={() => setOptionsOpen(value => !value)} className={actionClass}>More</button>
        </div>}
      </div>
      {optionsOpen && !terminal && <fieldset disabled={busy} className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 disabled:opacity-60">
        <label className="text-[12px] text-text-secondary">Snooze
          <select aria-label={`Snooze ${item.recipient}`} value="" onChange={event => { const days = Number(event.target.value); if (days) void update(() => getAPI().updateFollowUpStatus(item.sequence.id, 'snoozed', days)); }} className="ml-2 rounded-md border border-border bg-surface px-2 py-1.5 text-[12px] text-text">
            <option value="">Choose time</option>
            {snoozeOptions.map(days => <option key={days} value={days}>{snoozeLabel(days)}{days === settings.snoozeDefaultDays ? ' (default)' : ''}</option>)}
          </select>
        </label>
        <label className="text-[12px] text-text-secondary">Schedule
          <select aria-label={`Schedule for ${item.recipient}`} value="" onChange={event => { const id = event.target.value; if (id) void update(() => getAPI().setFollowUpSchedule(item.sequence.id, id)); }} className="ml-2 max-w-40 rounded-md border border-border bg-surface px-2 py-1.5 text-[12px] text-text" disabled={!schedules.length}>
            <option value="">{schedules.length ? 'Choose schedule' : 'No schedules available'}</option>
            {schedules.map(schedule => <option key={schedule.id} value={schedule.id}>{schedule.name} · {schedule.stages.join(', ')}d</option>)}
          </select>
        </label>
        <button type="button" className={actionClass} onClick={() => void update(() => getAPI().updateFollowUpStatus(item.sequence.id, 'completed'))}>Mark complete</button>
        <button type="button" className={actionClass} onClick={() => void update(() => getAPI().updateFollowUpStatus(item.sequence.id, 'cancelled'))}>Cancel tracking</button>
      </fieldset>}
      {error && <p role="alert" className="mt-2 text-[12px] text-red-500">{error}</p>}
    </div>
  );
}

function snoozeLabel(days: number): string {
  if (days === 1) return 'Tomorrow';
  if (days === 7) return 'Next week';
  return `In ${days} days`;
}
