import { create } from 'zustand';
import { isAxiosError } from 'axios';
import { apiClient } from '../api/http';
import { queryClient, queryKeys } from '../api/queryClient';
import {
  fetchDesktopProgress, fetchPianoHistory, fetchPianoProgress, saveDesktopProgress, savePianoRun,
  type DesktopSettings, type PianoHistoryPage, type PianoRun,
} from '../api/progressApi';
import { getAccountDb, type ProgressCache, type ProgressEntry } from '../db/win10Db';
import { applyDesktopSettings, watchDesktopSettings } from './desktopProgressSettings';
import { useAuthStore } from './useAuthStore';
import { watchAppLaunches } from './useDesktopStore';
import type { PlayerProfileStats } from '../modules/magic-tiles/types';
import { emptyStats } from '../modules/magic-tiles/storage/localStorageAdapter';

type SyncStatus = 'loading' | 'synced' | 'pending' | 'offline' | 'error' | 'disabled';
type AccountDb = NonNullable<Awaited<ReturnType<typeof getAccountDb>>>;

const syncLabels: Record<SyncStatus, string> = {
  loading: 'Checking for changes…',
  synced: 'Synced to your account',
  pending: 'Changes waiting to sync',
  offline: 'Offline. Changes will sync when you reconnect.',
  error: 'Sync failed. Your changes will be retried.',
  disabled: 'Sync requires an account role.',
};

export const useAccountProgress = create<{
  status: SyncStatus;
  piano: PlayerProfileStats;
  pianoVolume: number;
  history: PianoHistoryPage | null;
  pendingRuns: PianoRun[];
}>()(() => ({ status: 'loading', piano: emptyStats(), pianoVolume: 0.9, history: null, pendingRuns: [] }));

export function useAccountSyncLabel() {
  return useAccountProgress((state) => syncLabels[state.status]);
}

let syncActions: { queue: (entry: ProgressEntry) => void; refresh: () => void } | undefined;

export function queuePianoRun(result: Omit<PianoRun, 'id' | 'playedAt'>) {
  const id = crypto.randomUUID();
  const playedAt = Date.now();
  syncActions?.queue({ id, createdAt: playedAt, kind: 'piano', run: { ...result, id, playedAt } });
}

export function setPianoVolume(pianoVolume: number) {
  if (pianoVolume === useAccountProgress.getState().pianoVolume) return;
  useAccountProgress.setState({ pianoVolume });
  syncActions?.queue({ id: crypto.randomUUID(), createdAt: Date.now(), kind: 'desktop', patch: { pianoVolume } });
}

export function refreshAccountProgress() {
  syncActions?.refresh();
}

function combinePatches(entries: ProgressEntry[]): DesktopSettings {
  const patch: DesktopSettings = {};
  for (const entry of entries) if (entry.kind === 'desktop') Object.assign(patch, entry.patch);
  return patch;
}

function pianoEntries(entries: ProgressEntry[]) {
  return entries.filter((entry) => entry.kind === 'piano');
}

function applyDesktopCache(settings: DesktopSettings) {
  applyDesktopSettings(settings);
  if (typeof settings.pianoVolume === 'number') useAccountProgress.setState({ pianoVolume: settings.pianoVolume });
}

async function commit(db: AccountDb, cache: ProgressCache, acknowledged: ProgressEntry[] = []) {
  const tx = db.transaction(['progress_cache', 'progress_outbox'], 'readwrite');
  const store = tx.objectStore('progress_cache');
  const current = await store.get('latest');
  await Promise.all([
    store.put({ ...current, ...cache }, 'latest'),
    ...acknowledged.map((entry) => tx.objectStore('progress_outbox').delete(entry.id)),
    tx.done,
  ]);
}

export function startAccountProgress(accountId: string) {
  const controller = new AbortController();
  const { signal } = controller;
  const unsaved = new Map<string, ProgressEntry>();
  let nextTimestamp = 0;
  let db: AccountDb | null = null;
  let timer: number | undefined;
  let running = false;
  let rerun = false;
  let pull = false;
  let ready = false;
  const active = () => !signal.aborted && useAuthStore.getState().user?.id === accountId;
  const hasRole = () => useAuthStore.getState().roles.length > 0;
  const canPlay = () => useAuthStore.getState().allowedApps.includes('magic-tiles');

  async function outbox() {
    const entries = new Map((await db?.getAll('progress_outbox') ?? []).map((entry) => [entry.id, entry]));
    for (const entry of unsaved.values()) entries.set(entry.id, entry);
    return [...entries.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  async function persist(entry: ProgressEntry) {
    if (!db) return;
    await db.put('progress_outbox', entry);
    unsaved.delete(entry.id);
  }

  function showPending(entries: ProgressEntry[]) {
    if (!active()) return;
    useAccountProgress.setState({ pendingRuns: pianoEntries(entries).map((entry) => entry.run) });
  }

  async function syncDesktop(entries: ProgressEntry[], fresh: boolean) {
    const desktop = entries.filter((entry) => entry.kind === 'desktop');
    if (desktop.length === 0 && !fresh) return;
    const settings = desktop.length > 0
      ? await saveDesktopProgress(combinePatches(desktop), signal)
      : await fetchDesktopProgress(signal);
    if (!active()) return;
    await commit(db!, { desktop: settings }, desktop);
    const pending = await outbox();
    if (active()) applyDesktopCache({ ...settings, ...combinePatches(pending) });
  }

  async function syncPiano(entries: ProgressEntry[], fresh: boolean) {
    const runs = pianoEntries(entries);
    if (!canPlay() || (!fresh && runs.length === 0)) return;
    for (const entry of runs) await savePianoRun(entry.run, signal);
    const [piano, history] = await Promise.all([fetchPianoProgress(signal), fetchPianoHistory(signal)]);
    if (!active()) return;
    // Retain the outbox until the corresponding server totals can be cached atomically.
    await commit(db!, { piano, history }, runs);
    const pendingRuns = pianoEntries(await outbox()).map((entry) => entry.run);
    if (active()) {
      useAccountProgress.setState({ piano, history, pendingRuns });
      if (runs.length > 0) void queryClient.invalidateQueries({ queryKey: queryKeys.pianoLeaderboard });
    }
  }

  async function syncActivity(entries: ProgressEntry[]) {
    for (const entry of entries) {
      if (entry.kind !== 'app_opened') continue;
      if (!active()) return;
      try {
        await apiClient.post('/api/activity/app-open', {
          id: entry.id, appId: entry.appId, occurredAt: entry.occurredAt,
        }, { signal, timeout: 12_000 });
      } catch (err) {
        const status = isAxiosError(err) ? err.response?.status : undefined;
        if (status !== 400 && status !== 403) throw err;
      }
      if (active()) await db!.delete('progress_outbox', entry.id);
    }
  }

  async function syncOnce(fresh: boolean) {
    if (!active()) return;
    db ??= await getAccountDb();
    if (!db) throw new Error('Account storage is unavailable.');
    await Promise.all([...unsaved.values()].map(persist));
    const queued = await outbox();
    const cutoff = Date.now() - 72 * 60 * 60 * 1000;
    const expired = queued.filter((entry) => entry.kind === 'app_opened' && entry.occurredAt <= cutoff);
    await Promise.all(expired.map((entry) => db!.delete('progress_outbox', entry.id)));
    const expiredIds = new Set(expired.map((entry) => entry.id));
    const entries = expiredIds.size === 0 ? queued : queued.filter((entry) => !expiredIds.has(entry.id));
    showPending(entries);
    if (!active()) return;
    if (!hasRole()) {
      useAccountProgress.setState({ status: 'disabled' });
      if (navigator.onLine) await syncActivity(entries).catch(() => undefined);
      return;
    }
    if (!navigator.onLine) {
      useAccountProgress.setState({ status: 'offline' });
      return;
    }

    const [desktopResult, pianoResult] = await Promise.allSettled([
      syncDesktop(entries, fresh), syncPiano(entries, fresh), syncActivity(entries),
    ]);
    const results = [desktopResult, pianoResult];
    const pending = await outbox();
    if (!active()) return;
    showPending(pending);
    const failed = results.some((result) => result.status === 'rejected');
    if (results.some((result) => result.status === 'rejected' &&
      isAxiosError(result.reason) && result.reason.response?.status === 403)) {
      void useAuthStore.getState().refreshSession();
    }
    useAccountProgress.setState({
      status: failed ? (navigator.onLine ? 'error' : 'offline') :
        pending.some((entry) => entry.kind !== 'app_opened') ? 'pending' : 'synced',
    });
  }

  async function sync() {
    if (!ready || !active()) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    const fresh = pull;
    pull = false;
    try {
      if (navigator.locks) {
        await navigator.locks.request(`win10-progress:${accountId}`, { signal }, () => syncOnce(fresh));
      } else {
        await syncOnce(fresh);
      }
    } catch {
      if (active()) useAccountProgress.setState({ status: navigator.onLine ? 'error' : 'offline' });
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        schedule(false);
      }
    }
  }

  function schedule(fresh: boolean, delay = 0) {
    if (!active()) return;
    pull ||= fresh;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void sync(), delay);
  }

  function queue(entry: ProgressEntry) {
    if (!active() || !hasRole()) return;
    // Date.now can repeat while a slider is dragged. Outbox order must survive reloads.
    entry.createdAt = nextTimestamp = Math.max(entry.createdAt, nextTimestamp + 1);
    unsaved.set(entry.id, entry);
    if (entry.kind === 'piano') {
      useAccountProgress.setState((state) => ({ pendingRuns: [...state.pendingRuns, entry.run] }));
    }
    if (entry.kind !== 'app_opened') {
      useAccountProgress.setState({ status: navigator.onLine ? 'pending' : 'offline' });
    }
    void persist(entry).catch(() => {
      if (active() && entry.kind !== 'app_opened') useAccountProgress.setState({ status: 'error' });
    });
    schedule(false, 350);
  }

  const refresh = () => schedule(true);
  const visibilityChange = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  const offline = () => {
    if (active() && hasRole()) useAccountProgress.setState({ status: 'offline' });
  };

  const actions = { queue, refresh };
  syncActions = actions;
  const initialize = (async () => {
    try {
      db = await getAccountDb();
      const cached = await db?.get('progress_cache', 'latest');
      const pending = await outbox();
      if (!active()) return;
      for (const entry of pending) nextTimestamp = Math.max(nextTimestamp, entry.createdAt);
      applyDesktopCache({ ...cached?.desktop, ...combinePatches(pending) });
      useAccountProgress.setState({ piano: cached?.piano ?? emptyStats(), history: cached?.history ?? null });
      showPending(pending);
    } catch {
      if (active()) useAccountProgress.setState({ status: 'error' });
    }
    if (!active()) return;
    ready = true;
    refresh();
  })();
  const unsubscribe = watchDesktopSettings((patch) => {
    if (ready) queue({ id: crypto.randomUUID(), createdAt: Date.now(), kind: 'desktop', patch });
  });
  const unsubscribeLaunches = watchAppLaunches((appId) => {
    if (!ready) return;
    const occurredAt = Date.now();
    queue({ kind: 'app_opened', id: crypto.randomUUID(), appId, occurredAt, createdAt: occurredAt });
  });
  const interval = window.setInterval(visibilityChange, 30_000);
  document.addEventListener('visibilitychange', visibilityChange);
  window.addEventListener('online', refresh);
  window.addEventListener('offline', offline);
  window.addEventListener('focus', visibilityChange);

  return {
    ready: initialize,
    stop() {
      controller.abort();
      if (syncActions === actions) syncActions = undefined;
      unsubscribe();
      unsubscribeLaunches();
      window.clearInterval(interval);
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChange);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', visibilityChange);
    },
  };
}
