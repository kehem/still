// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SyncAllResult } from '../shared/types';

/** What the next sync reports; the preview API has no mail server of its own. */
const syncResult: { value: SyncAllResult } = { value: { syncedCount: 0, results: [] } };

vi.mock('./services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services/api')>();
  return {
    ...actual,
    getAPI: () => {
      const api = actual.getAPI();
      api.syncEmails = async () => syncResult.value;
      return api;
    },
  };
});

async function renderApp() {
  vi.resetModules();
  const { App } = await import('./App');
  return render(<App />);
}

async function sync() {
  fireEvent.click(await screen.findByRole('button', { name: 'Sync email' }));
}

beforeEach(() => {
  localStorage.clear();
  syncResult.value = { syncedCount: 0, results: [] };
});

afterEach(() => {
  cleanup();
  vi.resetModules();
});

describe('sync outcome', () => {
  it('explains why an account failed to sync, and keeps the technical text one click away', async () => {
    syncResult.value = {
      syncedCount: 0,
      results: [
        {
          accountId: 'acc-personal',
          email: 'alex@example.com',
          syncedCount: 0,
          skippedCount: 0,
          error: 'The server rejected the login for “alex@example.com”.',
          detail: 'mail.example.com:993 (SSL) · command: LOGIN · Authentication failed.',
        },
      ],
    };
    await renderApp();

    await sync();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('alex@example.com');
    expect(alert.textContent).toContain('rejected the login');
    const details = screen.getByText('Technical details').closest('details');
    expect(details?.open).toBe(false);
    fireEvent.click(screen.getByText('Technical details'));
    expect(details?.open).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('command: LOGIN');
    const button = screen.getByRole('button', { name: 'Sync email' });
    expect(button.textContent).toBe('Sync error');
    expect(button.title).toContain('rejected the login');
  });

  it('lists every failing account, not just the first', async () => {
    syncResult.value = {
      syncedCount: 0,
      results: [
        { accountId: 'acc-personal', email: 'alex@example.com', syncedCount: 0, skippedCount: 0, error: 'First failure.' },
        { accountId: 'acc-work', email: 'alex@company.com', syncedCount: 0, skippedCount: 0, error: 'Second failure.' },
      ],
    };
    await renderApp();

    await sync();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('First failure.');
    expect(alert.textContent).toContain('Second failure.');
  });

  it('warns about skipped messages without calling the sync failed', async () => {
    syncResult.value = {
      syncedCount: 3,
      results: [
        {
          accountId: 'acc-work',
          email: 'alex@company.com',
          syncedCount: 3,
          skippedCount: 2,
          detail: 'disk full',
        },
      ],
    };
    await renderApp();

    await sync();

    expect(await screen.findByText(/2 messages could not be saved/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sync email' }).textContent).toBe('Synced');
  });

  it('says nothing when every account synced cleanly', async () => {
    syncResult.value = {
      syncedCount: 2,
      results: [{ accountId: 'acc-personal', email: 'alex@example.com', syncedCount: 2, skippedCount: 0 }],
    };
    await renderApp();

    await sync();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sync email' }).textContent).toBe('Synced'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets the user dismiss the explanation', async () => {
    syncResult.value = {
      syncedCount: 0,
      results: [
        { accountId: 'acc-personal', email: 'alex@example.com', syncedCount: 0, skippedCount: 0, error: 'Something went wrong.' },
      ],
    };
    await renderApp();
    await sync();
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss sync message' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
