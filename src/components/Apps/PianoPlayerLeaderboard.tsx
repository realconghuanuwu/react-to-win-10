import { Trophy20Filled } from '@fluentui/react-icons';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchPianoLeaderboard, type PianoLeaderboardSort } from '../../api/progressApi';
import { queryKeys } from '../../api/queryClient';

const sortOptions = [
  ['score', 'Total score'],
  ['songs', 'Songs played'],
] as const;
const numberFormat = new Intl.NumberFormat();
const podium = [
  { label: 'Gold', className: 'bg-amber-950 text-amber-300' },
  { label: 'Silver', className: 'bg-slate-800 text-slate-200' },
  { label: 'Bronze', className: 'bg-orange-950 text-orange-300' },
];

export function PianoPlayerLeaderboard({ viewerId }: { viewerId: string }) {
  const [sort, setSort] = useState<PianoLeaderboardSort>('score');
  const query = useQuery({
    queryKey: [...queryKeys.pianoLeaderboard, viewerId, sort],
    queryFn: ({ signal }) => fetchPianoLeaderboard(sort, signal),
  });

  return (
    <section aria-label="All players ranking" className="space-y-2.5">
      <div className="px-1">
        <h2 className="text-sm font-black text-white">Player rankings</h2>
        <p className="text-[11px] text-purple-100/80">Top 50 from synced plays. Each song counts once in Songs played.</p>
      </div>

      <div role="group" aria-label="Rank players by" className="flex flex-wrap gap-1.5 px-1">
        {sortOptions.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={sort === value}
            onClick={() => setSort(value)}
            className="min-h-9 rounded-md border border-purple-300/35 px-2.5 text-[11px] font-bold text-purple-100 hover:bg-purple-800/60 focus-visible:outline-2 focus-visible:outline-cyan-200 aria-pressed:border-cyan-300/60 aria-pressed:bg-cyan-950 aria-pressed:text-cyan-100 cursor-pointer"
          >
            {label}
          </button>
        ))}
      </div>

      {query.isPending && (
        <p role="status" className="rounded-xl border border-purple-400/20 bg-purple-950/70 p-3 text-xs text-purple-100">
          Loading player rankings…
        </p>
      )}
      {query.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-400/20 bg-purple-950/70 p-3">
          <p role="status" className="text-xs text-pink-200">Could not load player rankings.</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="min-h-8 rounded-md border border-purple-300/35 px-2.5 text-xs font-bold text-white hover:bg-purple-800 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-60"
          >
            Try again
          </button>
        </div>
      )}
      {query.isSuccess && query.data.length === 0 && (
        <p role="status" className="rounded-xl border border-purple-400/20 bg-purple-950/70 p-3 text-xs text-purple-100">
          No synced plays yet. Play a song to enter the rankings.
        </p>
      )}
      {query.data && query.data.length > 0 && (
        <div className="rounded-xl border border-purple-400/20 bg-purple-950/70 px-2">
          <table aria-label="Global player rankings" className="w-full table-fixed text-xs tabular-nums">
            <thead className="border-b border-purple-300/25 text-[10px] text-purple-100">
              <tr>
                <th scope="col" className="w-9 py-2 text-left">Rank</th>
                <th scope="col" className="py-2 pl-1 text-left">Player</th>
                <th scope="col" aria-sort={sort === 'songs' ? 'descending' : undefined} className="w-9 py-2 text-right sm:w-[18%]">Songs</th>
                <th scope="col" aria-sort={sort === 'score' ? 'descending' : undefined} className="w-[4.25rem] py-2 text-right sm:w-[32%]">Total score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-purple-300/15">
              {query.data.map((player, index) => (
                <tr key={player.username}>
                  <td className="py-2.5">
                    <span className={`inline-flex size-7 items-center justify-center rounded-md font-black ${podium[index]?.className ?? 'bg-purple-900 text-purple-100'}`}>
                      {podium[index] ? (
                        <>
                          <Trophy20Filled aria-hidden="true" />
                          <span className="sr-only">Rank {index + 1}, {podium[index].label} trophy</span>
                        </>
                      ) : index + 1}
                    </span>
                  </td>
                  <th scope="row" className="py-2.5 pl-1 pr-1 text-left sm:pr-2">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <div aria-hidden="true" className="relative grid size-6 shrink-0 place-items-center overflow-hidden rounded-full border border-purple-300/40 bg-purple-800 text-[10px] font-bold text-purple-100 sm:size-7">
                        {Array.from(player.username)[0]?.toUpperCase()}
                        {player.avatarUrl && (
                          <img
                            key={player.avatarUrl}
                            src={player.avatarUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.hidden = true; }}
                            className="absolute inset-0 size-full object-cover"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="block break-words font-bold text-white">{player.username}</span>
                        <span className="block text-[10px] font-normal text-purple-100/80">
                          {numberFormat.format(player.totalPlays)} {player.totalPlays === 1 ? 'play' : 'plays'}
                        </span>
                      </div>
                    </div>
                  </th>
                  <td className={`py-2.5 text-right ${sort === 'songs' ? 'font-black text-cyan-200' : 'text-purple-100'}`}>
                    {numberFormat.format(player.songsPlayed)}
                  </td>
                  <td className={`break-words py-2.5 pl-2 text-right ${sort === 'score' ? 'font-black text-cyan-200' : 'text-purple-100'}`}>
                    {numberFormat.format(player.totalScore)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
