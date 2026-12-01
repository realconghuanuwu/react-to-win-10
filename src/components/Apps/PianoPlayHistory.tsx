import { useEffect, useRef, useState } from 'react';
import { fetchPianoHistory, type PianoHistoryPage } from '../../api/progressApi';
import { DEFAULT_MAGIC_TILES_SONGS } from '../../modules/magic-tiles';
import { useAccountProgress, useAccountSyncLabel } from '../../store/useAccountProgress';

const songNames = new Map(DEFAULT_MAGIC_TILES_SONGS.map((song) => [song.id, song.title]));
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function PianoPlayHistory() {
  const latest = useAccountProgress((state) => state.history);
  const pending = useAccountProgress((state) => state.pendingRuns);
  const syncLabel = useAccountSyncLabel();
  const [older, setOlder] = useState<PianoHistoryPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const confirmed = [...(older?.runs ?? []), ...(latest?.runs ?? [])];
  const syncedIds = new Set(confirmed.map((run) => run.id));
  const waiting = new Set(pending.filter((run) => !syncedIds.has(run.id)).map((run) => run.id));
  const runs = [...new Map([...pending, ...confirmed].map((run) => [run.id, run])).values()]
    .sort((a, b) => b.playedAt - a.playedAt || b.id.localeCompare(a.id));
  const cursor = older ? older.nextCursor : latest?.nextCursor;

  async function loadMore() {
    if (!cursor || loading) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(false);
    try {
      const page = await fetchPianoHistory(controller.signal, cursor);
      if (!controller.signal.aborted) {
        const merged = new Map([...confirmed, ...page.runs].map((run) => [run.id, run]));
        setOlder({ runs: [...merged.values()], nextCursor: page.nextCursor });
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <section aria-label="Play history" className="space-y-2.5 rounded-xl border border-purple-400/20 bg-black/35 p-3">
      <div>
        <h3 className="text-sm font-bold text-white">Play history</h3>
        <p role="status" className="text-[11px] text-purple-200">{syncLabel}</p>
      </div>
      {runs.length === 0 ? (
        <p className="text-xs text-purple-100">{latest ? 'No plays yet. Finish a song to start your history.' : 'Synced plays will appear here.'}</p>
      ) : (
        <ul className="divide-y divide-white/10">
          {runs.map((run) => (
            <li key={run.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-xs font-semibold text-white">{songNames.get(run.songId) ?? run.songId}</p>
                <p className="text-[11px] text-purple-200">
                  {run.mode === 'full' ? 'Full' : 'Short'} · {run.completed ? 'Completed' : 'Game over'}
                  {waiting.has(run.id) ? ' · Pending sync' : ''}
                </p>
                <time className="text-[11px] text-purple-200" dateTime={new Date(run.playedAt).toISOString()}>{dateFormat.format(run.playedAt)}</time>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p className="text-xs font-bold text-cyan-100">{run.score.toLocaleString()} pts</p>
                <p className="text-[11px] text-purple-200">{run.maxCombo}× combo</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-red-200">Could not load older plays. Try again.</p>}
      {cursor && (
        <button type="button" onClick={() => void loadMore()} disabled={loading} className="min-h-9 w-full rounded-md border border-purple-300/30 text-xs font-semibold text-purple-100 hover:bg-purple-500/20 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-60">
          {loading ? 'Loading…' : 'Load older plays'}
        </button>
      )}
    </section>
  );
}
