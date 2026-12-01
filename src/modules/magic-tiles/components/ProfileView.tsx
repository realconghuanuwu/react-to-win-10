import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PlayerProfileStats } from '../types';
import { BINDABLE_LANE_KEYS, DEFAULT_LANE_KEYS, laneKeyLabel, normalizeLaneKey } from '../utils/laneKeys';
import { CatAvatar, CrownIcon, StarIcon } from './Icons';

interface ProfileViewProps {
  username: string;
  avatarUrl?: string;
  stats: PlayerProfileStats;
  volume: number;
  onChangeVolume: (vol: number) => void;
  laneKeys: readonly string[];
  onChangeLaneKeys: (keys: readonly string[]) => void;
  children?: ReactNode;
}

export function ProfileView({
  username,
  avatarUrl,
  stats,
  volume,
  onChangeVolume,
  laneKeys,
  onChangeLaneKeys,
  children,
}: ProfileViewProps) {
  const xpIntoLevel = stats.xp % 250;
  const xpPct = Math.round((xpIntoLevel / 250) * 100);
  const [editingLane, setEditingLane] = useState<number | null>(null);
  const [bindingError, setBindingError] = useState('');
  const keyPickerId = useId();

  const selectLane = (lane: number | null) => {
    setEditingLane(lane);
    setBindingError('');
  };

  const bindKey = (lane: number, key: string) => {
    const existingLane = laneKeys.indexOf(key);
    if (existingLane !== -1 && existingLane !== lane) {
      setBindingError(`${laneKeyLabel(key)} is assigned to lane ${existingLane + 1}. Choose another key.`);
      return;
    }
    onChangeLaneKeys(laneKeys.map((current, index) => index === lane ? key : current));
    selectLane(null);
  };

  const captureKey = (event: KeyboardEvent<HTMLButtonElement>, lane: number) => {
    if (editingLane !== lane || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const key = normalizeLaneKey(event.key);
    if (key !== 'Escape' && !BINDABLE_LANE_KEYS.includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (key === 'Escape') selectLane(null);
    else bindKey(lane, key);
  };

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

      <div className="rounded-xl p-3.5 bg-[#1d0a3b]/80 border border-purple-400/20 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[12px] font-bold text-white">Desktop & Touch Controls</h2>
          <button
            type="button"
            disabled={laneKeys.every((key, lane) => key === DEFAULT_LANE_KEYS[lane])}
            onClick={() => {
              onChangeLaneKeys(DEFAULT_LANE_KEYS);
              selectLane(null);
            }}
            className="min-h-7 shrink-0 rounded text-[11px] text-purple-100 enabled:cursor-pointer enabled:hover:underline disabled:text-purple-200/50 focus-visible:outline-2 focus-visible:outline-fuchsia-300"
          >
            Reset keys
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-purple-100/80">Tap a lane to play or select a key to change it.</p>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Lane keys from left to right">
            {laneKeys.map((key, lane) => (
              <button
                type="button"
                key={lane}
                aria-label={`Change lane ${lane + 1} key (${key})`}
                aria-expanded={editingLane === lane}
                onClick={(event) => {
                  event.currentTarget.focus();
                  selectLane(editingLane === lane ? null : lane);
                }}
                onKeyDown={(event) => captureKey(event, lane)}
                className="size-9 rounded-md border border-fuchsia-300/40 bg-purple-950/90 font-mono text-[12px] font-bold text-white cursor-pointer hover:bg-purple-800 focus-visible:outline-2 focus-visible:outline-fuchsia-300 aria-expanded:border-fuchsia-300 aria-expanded:bg-purple-800"
              >
                {laneKeyLabel(key)}
              </button>
            ))}
          </div>
        </div>
        {editingLane !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-purple-400/20 pt-2">
            <label className="text-[11px] text-purple-100" htmlFor={keyPickerId}>
              Lane {editingLane + 1} · Press or choose a key
            </label>
            <select
              id={keyPickerId}
              value=""
              onChange={(event) => bindKey(editingLane, event.target.value)}
              className="min-h-9 rounded-md border border-fuchsia-300/40 bg-purple-950 px-2 text-base text-white focus-visible:outline-2 focus-visible:outline-fuchsia-300"
            >
              <option value="" disabled>Choose key</option>
              {BINDABLE_LANE_KEYS.map((key) => (
                <option key={key} value={key} disabled={laneKeys.includes(key) && key !== laneKeys[editingLane]}>
                  {laneKeyLabel(key)}
                </option>
              ))}
            </select>
          </div>
        )}
        <p role="status" className="empty:m-0 text-[11px] text-pink-200">{bindingError}</p>
      </div>
    </div>
  );
}
