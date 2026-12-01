import { useState, type ReactNode } from 'react';
import type { LeaderboardEntry } from '../types';
import { CrownIcon, StarIcon } from './Icons';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  onPlaySongId: (songId: string) => void;
  globalContent?: ReactNode;
}

export function LeaderboardView({ entries, onPlaySongId, globalContent }: LeaderboardViewProps) {
  const [view, setView] = useState<'global' | 'personal'>('global');

  return (
    <div className="flex-1 min-h-0 overflow-y-auto mt-scroll p-3 space-y-2.5">
      {globalContent && (
        <div role="group" aria-label="Leaderboard scope" className="grid grid-cols-2 gap-1 rounded-lg border border-purple-400/25 bg-purple-950/70 p-1">
          {([
            ['global', 'All players'],
            ['personal', 'Personal bests'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className="min-h-9 rounded-md px-2 text-xs font-bold text-purple-100 hover:bg-purple-800/70 focus-visible:outline-2 focus-visible:outline-cyan-200 aria-pressed:bg-fuchsia-800 aria-pressed:text-white cursor-pointer"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {globalContent && view === 'global' ? globalContent : (
        <PersonalLeaderboard entries={entries} onPlaySongId={onPlaySongId} />
      )}
    </div>
  );
}

function PersonalLeaderboard({ entries, onPlaySongId }: Omit<LeaderboardViewProps, 'globalContent'>) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between px-1">
        <div>
          <div className="text-[14px] font-black text-white tracking-wide">
            Personal Best Rankings
          </div>
          <div className="text-[10.5px] text-purple-200/65">
            Highest scores & mastery across your song library
          </div>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-fuchsia-500/25 border border-fuchsia-300/35 text-[10px] font-bold text-fuchsia-200">
          {entries.length} Tracks
        </span>
      </div>

      <div className="space-y-2">
        {entries.map((entry, idx) => {
          const rankColor =
            idx === 0
              ? 'bg-amber-400 text-slate-950'
              : idx === 1
                ? 'bg-slate-200 text-slate-950'
                : idx === 2
                  ? 'bg-amber-600 text-white'
                  : 'bg-purple-900/90 text-purple-200';

          return (
            <div
              key={entry.songId}
              className="rounded-xl p-2.5 mt-song-card border border-purple-400/20 flex items-center gap-2.5"
            >
              <span
                className={`w-7 h-7 rounded-lg font-black text-[12px] flex items-center justify-center shrink-0 ${rankColor}`}
              >
                #{idx + 1}
              </span>

              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-extrabold text-white truncate">
                  {entry.songTitle}
                </div>
                <div className="flex items-center gap-2 text-[10px] text-purple-200/70 mt-0.5">
                  <span className="truncate">{entry.artist}</span>
                  <span>•</span>
                  <span>{entry.playCount} plays</span>
                </div>
              </div>

              <div className="text-right shrink-0 flex flex-col items-end">
                <div className="text-[14px] font-black text-cyan-300 leading-none">
                  {entry.bestScore}
                </div>
                <div className="flex items-center gap-0.5 mt-1">
                  {entry.crowns > 0
                    ? [1, 2, 3].map((i) => (
                        <CrownIcon
                          key={i}
                          filled={i <= entry.crowns}
                          variant={i <= entry.crowns ? 'gold' : 'dark'}
                          className="w-3 h-3"
                        />
                      ))
                    : [1, 2, 3].map((i) => (
                        <StarIcon
                          key={i}
                          filled={i <= entry.stars}
                          variant={i <= entry.stars ? 'gold' : 'dark'}
                          className="w-3 h-3"
                        />
                      ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onPlaySongId(entry.songId)}
                className="px-2.5 py-1.5 rounded-md mt-cyan-cta text-[10.5px] font-black uppercase text-white shrink-0 active:scale-95 cursor-pointer"
              >
                Play
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
