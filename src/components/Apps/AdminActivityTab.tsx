import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchAdminActivity, type ActivityFilters, type ActivityType } from '../../api/adminApi';
import { queryKeys } from '../../api/queryClient';
import { DESKTOP_APPS } from '../../data/desktopApps';

const labels: Record<ActivityType, string> = {
  sign_in: 'Signed in',
  app_opened: 'Opened app',
  sessions_revoked: 'Revoked sessions',
  account_disabled: 'Disabled account',
  account_enabled: 'Enabled account',
};
const names = new Map(DESKTOP_APPS.map(({ id, name }) => [id, name]));
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const inputClass = 'min-h-8 w-full rounded-sm border border-[#606060] bg-[#242424] px-2 text-white scheme-dark focus-visible:outline-2 focus-visible:outline-[#69bfff]';
const buttonClass = 'min-h-8 rounded-sm border border-[#606060] bg-[#303030] px-3 text-white hover:bg-[#404040] focus-visible:outline-2 focus-visible:outline-[#69bfff] disabled:opacity-60';

function dayBoundary(value: FormDataEntryValue | null, end = false) {
  if (typeof value !== 'string' || !value) return undefined;
  const date = new Date(`${value}T00:00:00`);
  if (end) date.setDate(date.getDate() + 1);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function AdminActivityTab() {
  const [filters, setFilters] = useState<ActivityFilters>({});
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const [filterError, setFilterError] = useState<string | null>(null);
  const cursor = pages.at(-1) ?? null;
  const query = useQuery({
    queryKey: [...queryKeys.adminActivity, filters, cursor],
    queryFn: ({ signal }) => fetchAdminActivity(filters, cursor, signal),
    staleTime: 0,
  });

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const from = dayBoundary(form.get('from'));
    const to = dayBoundary(form.get('to'), true);
    if (from && to && from >= to) {
      setFilterError('The end date must be on or after the start date.');
      return;
    }
    const username = String(form.get('username') ?? '').trim();
    const activityType = String(form.get('event') ?? '');
    setFilterError(null);
    setPages([null]);
    setFilters({ username: username || undefined, event: activityType ? activityType as ActivityType : undefined, from, to });
  }

  const rows = query.data?.logs ?? [];
  const nextCursor = query.data?.nextCursor;
  return (
    <section aria-label="Activity logs" className="flex-1 overflow-auto space-y-4 p-4 text-xs">
      <p className="text-white/80">Logs are kept for 3 days. Times are shown in your local time zone.</p>
      <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-36 flex-1 gap-1">
          Username
          <input name="username" maxLength={200} className={inputClass} />
        </label>
        <label className="grid min-w-36 flex-1 gap-1">
          Event
          <select name="event" className={inputClass}>
            <option value="">All events</option>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1">From<input name="from" type="date" className={inputClass} /></label>
        <label className="grid gap-1">Through<input name="to" type="date" className={inputClass} /></label>
        <button type="submit" className={buttonClass}>Apply filters</button>
      </form>
      {filterError && <p role="alert" className="text-red-200">{filterError}</p>}
      <div aria-busy={query.isFetching} className="overflow-auto border border-[#414141]">
        <table className="w-full min-w-[460px] border-collapse text-left">
          <thead className="bg-[#282828] text-white">
            <tr>{['Time', 'Account', 'Activity', 'Details'].map((header) => (
              <th key={header} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">{header}</th>
            ))}</tr>
          </thead>
          <tbody className="select-text">
            {rows.map((entry) => (
              <tr key={entry.id} className="border-t border-[#383838] even:bg-[#202020]">
                <td className="whitespace-nowrap px-3 py-2 tabular-nums"><time dateTime={entry.occurredAt}>{timeFormat.format(new Date(entry.occurredAt))}</time></td>
                <td className="break-all px-3 py-2">{entry.username}</td>
                <td className="whitespace-nowrap px-3 py-2">{labels[entry.event]}</td>
                <td className="break-all px-3 py-2 text-white/80">{entry.appId ? names.get(entry.appId) ?? entry.appId : entry.targetUsername ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-5 text-white/80">
                {query.isPending ? 'Loading activity…' : query.isError ? 'Could not load activity. Select Refresh to retry.' : 'No activity matches these filters.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {query.isError && rows.length > 0 && <p role="alert" className="text-red-200">Could not refresh activity.</p>}
      <nav aria-label="Activity pages" className="flex items-center justify-between gap-3">
        <button type="button" className={buttonClass} disabled={pages.length === 1 || query.isFetching}
          onClick={() => setPages((current) => current.slice(0, -1))}>Previous</button>
        <span>Page {pages.length}</span>
        <button type="button" className={buttonClass} disabled={!nextCursor || query.isFetching}
          onClick={() => { if (nextCursor) setPages((current) => [...current, nextCursor]); }}>Next</button>
      </nav>
    </section>
  );
}
