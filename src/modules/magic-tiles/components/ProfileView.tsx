import type { ReactNode } from 'react';
import type { PlayerProfileStats } from '../types';
import { CatAvatar, CrownIcon, StarIcon } from './Icons';

interface ProfileViewProps {
  username: string;
  avatarUrl?: string;
  stats: PlayerProfileStats;
  volume: number;
  onChangeVolume: (vol: number) => void;
  children?: ReactNode;
}

const LANE_KEYS = ['D', 'F', 'J', 'K'] as const;

export function ProfileView({
  username,
  avatarUrl,
  stats,
  volume,
  onChangeVolume,
  children,
}: ProfileViewProps) {
  const xpIntoLevel = stats.xp % 250;
  const xpPct = Math.round((xpIntoLevel / 250) * 100);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto mt-scroll p-3 space-y-3">
      {/* Player Hero Card */}
      <div className="rounded-xl p-4 mt-song-card border border-purple-400/25 flex items-center gap-3.5">
        <div className="relative shrink-0">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={username}
              className="w-16 h-16 rounded-full object-cover border-2 border-fuchsia-300"
            />
          ) : (
            <CatAvatar className="w-16 h-16" />
          )}
          <span className="absolute -bottom-1 -right-1 px-1.5 py-0.5 rounded-full bg-cyan-400 text-[#0c0521] text-[10.5px] font-black border border-white shadow">
            Lv.{stats.level}
          </span>
        </div>

        <div className="flex-1 min-w-0">
          <div className="text-[16px] font-black text-white truncate">{username}</div>
          <div className="text-[11px] text-purple-200/75 mt-0.5">
            {stats.gamesPlayed} songs played • Best combo {stats.bestCombo}x
          </div>
          <div className="mt-2 h-2 rounded-full bg-black/40 overflow-hidden border border-white/10">
            <div
              className="h-full bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300 transition-all"
              style={{ width: `${xpPct}%` }}
            />
          </div>
          <div className="text-[9.5px] text-purple-200/60 mt-1">
            XP {xpIntoLevel} / 250 to next rank
          </div>
        </div>
      </div>

      {/* Career Stars & Crowns */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl p-3 bg-[#1d0a3b]/80 border border-purple-400/20 text-center">
          <div className="flex justify-center">
            <StarIcon filled variant="gold" className="w-6 h-6" />
          </div>
          <div className="text-[18px] font-black text-amber-300 mt-1">{stats.totalStars}</div>
          <div className="text-[10px] uppercase tracking-wider text-purple-200/65">Total Stars</div>
        </div>

        <div className="rounded-xl p-3 bg-[#1d0a3b]/80 border border-purple-400/20 text-center">
          <div className="flex justify-center">
            <CrownIcon filled variant="gold" className="w-6 h-6" />
          </div>
          <div className="text-[18px] font-black text-amber-300 mt-1">{stats.totalCrowns}</div>
          <div className="text-[10px] uppercase tracking-wider text-purple-200/65">Crowns</div>
        </div>

        <div className="rounded-xl p-3 bg-[#1d0a3b]/80 border border-purple-400/20 text-center">
          <div className="text-[20px] leading-6 font-black text-cyan-300">⚡</div>
          <div className="text-[18px] font-black text-cyan-300 mt-1">{stats.bestCombo}x</div>
          <div className="text-[10px] uppercase tracking-wider text-purple-200/65">Max Combo</div>
        </div>
      </div>

      {/* Audio Volume Settings */}
      <div className="rounded-xl p-3.5 bg-[#1d0a3b]/80 border border-purple-400/20 space-y-2">
        <div className="flex items-center justify-between text-[12px] font-bold text-white">
          <span>Piano Master Volume</span>
          <span className="text-cyan-300">{Math.round(volume * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => onChangeVolume(Number(e.target.value))}
          className="w-full accent-fuchsia-400 cursor-pointer"
        />
      </div>

      {children}

      {/* Controls Reference */}
      <div className="rounded-xl p-3.5 bg-[#1d0a3b]/80 border border-purple-400/20 flex items-center justify-between gap-2">
        <div>
          <div className="text-[12px] font-bold text-white">Desktop & Touch Controls</div>
          <div className="text-[10.5px] text-purple-200/65 mt-0.5">
            Tap lanes or press keys in time with the horizon
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {LANE_KEYS.map((k) => (
            <kbd
              key={k}
              className="w-7 h-7 rounded-md bg-purple-950/90 border border-fuchsia-300/40 flex items-center justify-center font-mono text-[12px] font-bold text-white shadow"
            >
              {k}
            </kbd>
          ))}
        </div>
      </div>
    </div>
  );
}
