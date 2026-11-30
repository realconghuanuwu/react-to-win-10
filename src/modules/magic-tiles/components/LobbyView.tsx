import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { m } from 'motion/react';
import type {
  MagicTilesPvpAdapter,
  MagicTilesSong,
  PlayMode,
  PlayerProfileStats,
  SongCategory,
  SongDifficulty,
} from '../types';
import { formatMidnightCountdown, getSongOfTheDay } from '../songs/defaultSongs';
import { formatTime, getActiveTileCount } from '../utils/scoring';
import { CatAvatar, CrownIcon, StarIcon } from './Icons';
import { SongCoverArt } from './SongCoverArt';

const DIFFICULTIES: SongDifficulty[] = ['Easy', 'Medium', 'Hard', 'Super Hard'];

function normalizeSearch(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');
}

interface LobbyViewProps {
  songs: MagicTilesSong[];
  selectedSong: MagicTilesSong;
  playMode: PlayMode;
  stats: PlayerProfileStats;
  username: string;
  avatarUrl?: string;
  loadingSongId: string | null;
  pvpAdapter?: MagicTilesPvpAdapter;
  debugAutoPlay?: boolean;
  onToggleDebugAutoPlay?: () => void;
  onSelectSong: (song: MagicTilesSong) => void;
  onChangePlayMode: (mode: PlayMode) => void;
  onPlaySong: (song: MagicTilesSong) => void;
  onOpenPvp: () => void;
}

export function LobbyView({
  songs,
  selectedSong,
  playMode,
  stats,
  username,
  avatarUrl,
  loadingSongId,
  pvpAdapter,
  debugAutoPlay = false,
  onToggleDebugAutoPlay,
  onSelectSong,
  onChangePlayMode,
  onPlaySong,
  onOpenPvp,
}: LobbyViewProps) {
  const [activeCategory, setActiveCategory] = useState<SongCategory>('All');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState<SongDifficulty | ''>('');
  const [countdown, setCountdown] = useState(() => formatMidnightCountdown());
  const [showScrollTop, setShowScrollTop] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const filtersId = useId();

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdown(formatMidnightCountdown());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [activeCategory, difficulty, search]);

  const categories = useMemo<SongCategory[]>(() => {
    const unique = Array.from(new Set(songs.map((s) => s.category)));
    return ['All', ...unique];
  }, [songs]);

  const dailySong = useMemo(() => getSongOfTheDay(songs), [songs]);
  const hasFilters = Boolean(search.trim() || difficulty);
  const showDaily = activeCategory === 'All' && !hasFilters;

  const filteredSongs = useMemo(() => {
    const terms = normalizeSearch(search).trim().split(/\s+/).filter(Boolean);
    return songs.filter((song) => {
      if (activeCategory !== 'All' && song.category !== activeCategory) return false;
      if (difficulty && song.difficulty !== difficulty) return false;
      if (terms.length === 0) return true;
      const text = normalizeSearch(`${song.title} ${song.artist}`);
      return terms.every((term) => text.includes(term));
    });
  }, [activeCategory, difficulty, search, songs]);

  const songsWithoutDaily = showDaily ? filteredSongs.filter((song) => song.id !== dailySong.id) : filteredSongs;

  const renderSongCard = (song: MagicTilesSong) => {
    const rec = stats.records[song.id];
    const stars = rec?.stars ?? 0;
    const crowns = rec?.crowns ?? 0;
    const hasPlayed = (rec?.playCount ?? 0) > 0 || stars > 0 || crowns > 0;
    const isSelected = song.id === selectedSong.id;
    const isLoading = loadingSongId === song.id;
    const best = playMode === 'short' ? rec?.shortBest ?? 0 : rec?.fullBest ?? 0;
    const noteCount = getActiveTileCount(song, playMode);
    const dur = playMode === 'short' ? song.shortDurationSec : song.durationSec;

    return (
      <div
        key={song.id}
        className={`relative rounded-[6px] overflow-hidden flex items-center transition-[filter] ${
          isSelected ? 'mt-song-card-selected' : 'mt-song-card hover:brightness-110'
        }`}
      >
        <button
          type="button"
          aria-label={`Select ${song.title}`}
          aria-pressed={isSelected}
          onClick={() => onSelectSong(song)}
          className="absolute inset-0 z-10 rounded-[inherit] cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
        />
        {/* Top-right HOT / NEW / CLASSIC ribbon */}
        {song.badge && (
          <span
            className={`absolute top-0 right-0 px-2.5 py-0.5 text-[9.5px] font-extrabold tracking-wider uppercase rounded-bl-lg shadow ${
              song.badge === 'HOT'
                ? 'bg-[#fb3768] text-white'
                : song.badge === 'NEW'
                  ? 'bg-[#22c55e] text-white'
                  : 'bg-[#8b5cf6] text-white'
            }`}
          >
            {song.badge}
          </span>
        )}

        {/* Left slanted album cover */}
        <SongCoverArt
          title={song.title}
          coverImage={song.coverImage}
          theme={song.coverTheme}
        />

        {/* Center Song Info + Star/Crown Progress */}
        <div className="flex-1 min-w-0 px-2.5 py-2 flex flex-col justify-center">
          <div className="flex items-center gap-1.5 min-w-0 pr-1">
            {song.difficulty && (
              <span
                className={`px-1.5 py-[1px] rounded text-[9px] font-extrabold uppercase tracking-wide shrink-0 border ${
                    song.difficulty === 'Easy'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      : song.difficulty === 'Medium'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                        : song.difficulty === 'Hard'
                          ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                          : 'bg-fuchsia-600/35 text-pink-200 border-pink-400/70 shadow-[0_0_8px_rgba(236,72,153,0.55)]'
                }`}
              >
                {song.difficulty}
              </span>
            )}
            <span className="text-[13.5px] font-extrabold text-white leading-tight truncate">
              {song.title}
            </span>
          </div>
          <div className="text-[11px] text-purple-200/85 truncate mt-0.5">{song.artist}</div>

          <div className="flex items-center justify-between gap-2 mt-1.5">
            {/* 3 Crowns if any crown earned, else 3 Stars */}
            <div className="flex items-center gap-1">
              {crowns > 0
                ? [1, 2, 3].map((idx) => (
                    <CrownIcon
                      key={idx}
                      filled={idx <= crowns}
                      variant={idx <= crowns ? 'gold' : 'dark'}
                      className="w-[15px] h-[15px]"
                    />
                  ))
                : [1, 2, 3].map((idx) => (
                    <StarIcon
                      key={idx}
                      filled={idx <= stars}
                      variant={idx <= stars ? 'gold' : 'dark'}
                      className="w-[15px] h-[15px]"
                    />
                  ))}
              {best > 0 && (
                <span className="ml-1 text-[10px] font-bold text-amber-300/95">
                  {best}
                </span>
              )}
            </div>

            <span className="text-[9.5px] text-purple-200/55 font-medium hidden sm:inline">
              {formatTime(dur)} • {noteCount}n
            </span>
          </div>
        </div>

        {/* Right PLAY button */}
        <div className="relative pr-2.5 pt-2 shrink-0">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => {
              onSelectSong(song);
              onPlaySong(song);
            }}
            className={`relative z-20 w-[78px] h-[34px] rounded-[5px] text-[12px] font-extrabold tracking-wider uppercase text-white transition-transform active:scale-95 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-white ${
              hasPlayed ? 'mt-plum-cta hover:brightness-125' : 'mt-cyan-cta hover:brightness-110'
            }`}
          >
            {isLoading ? '...' : 'PLAY'}
          </button>
          {isSelected && (
            <span aria-hidden="true" className="absolute inset-x-0 top-full mt-0.5 pr-2.5 text-center text-[10px] font-bold text-cyan-200">
              Selected
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Top Header: Profile Pill + Orange PvP / Mode CTA */}
      <div className="px-2.5 pt-2.5 pb-2 flex items-center justify-between gap-2">
        {/* Profile Card */}
        <div className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg bg-[#1d0a3b]/80 border border-purple-400/25 shadow-inner">
          <div className="relative shrink-0">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={username}
                className="w-10 h-10 rounded-full object-cover border-2 border-fuchsia-300"
              />
            ) : (
              <CatAvatar className="w-10 h-10" />
            )}
            <span className="absolute -top-1 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-cyan-400 text-[#0c0521] text-[10px] font-black flex items-center justify-center border border-white shadow">
              {stats.level}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold text-white truncate">{username}</div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <span className="flex items-center gap-0.5 text-[11px] font-extrabold text-amber-300">
                <StarIcon filled variant="gold" className="w-3.5 h-3.5" />
                {stats.totalStars}
              </span>
              <span className="flex items-center gap-0.5 text-[11px] font-extrabold text-amber-300">
                <CrownIcon filled variant="gold" className="w-3.5 h-3.5" />
                {stats.totalCrowns}
              </span>
            </div>
          </div>
        </div>

        {/* Orange PvP Battle CTA matching Image 3 top-right */}
        <button
          type="button"
          onClick={onOpenPvp}
          className="relative shrink-0 h-[50px] px-3 rounded-lg mt-orange-cta text-white flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
        >
          <CrownIcon filled variant="gold" className="w-6 h-6 drop-shadow" />
          <div className="text-left leading-tight">
            <div className="text-[9.5px] font-extrabold tracking-wider uppercase text-amber-100">
              {pvpAdapter?.roomCode ? `ROOM ${pvpAdapter.roomCode}` : 'MULTIPLAYER'}
            </div>
            <div className="text-[11.5px] font-black tracking-wide uppercase">
              {pvpAdapter?.roomCode ? 'PVP READY' : 'PVP BATTLE'}
            </div>
          </div>
          {pvpAdapter?.roomCode && (
            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-400 border-2 border-white animate-pulse" />
          )}
        </button>
      </div>

      <div className="px-2.5 flex flex-wrap items-end justify-between gap-x-2 border-b border-purple-500/30">
        <div className="flex max-w-full items-center overflow-x-auto">
          {categories.map((cat) => {
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveCategory(cat)}
                className={`relative px-2 py-2 text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap rounded-t-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-200 ${
                  active ? 'text-white' : 'text-purple-300/70 hover:text-white'
                }`}
              >
                {active && (
                  <m.div
                    layoutId="mt-category-tab-bg"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="absolute inset-0 rounded-t-md mt-tab-active"
                  />
                )}
                <span className="relative z-10">{cat}</span>
              </button>
            );
          })}
        </div>

        {/* Dev-only Auto-Play Debug Toggle + Compact Short/Full pill */}
        <div className="mb-1 ml-auto flex shrink-0 items-center gap-1.5">
          {onToggleDebugAutoPlay && (
            <button
              type="button"
              title="Dev Debug: Auto-tick all notes"
              onClick={onToggleDebugAutoPlay}
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-extrabold uppercase border transition-colors cursor-pointer ${
                debugAutoPlay
                  ? 'bg-emerald-500 text-white border-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.6)]'
                  : 'bg-black/45 text-amber-300/85 border-amber-400/35 hover:text-amber-200'
              }`}
            >
              {debugAutoPlay ? 'AUTO ON' : 'DEBUG AUTO'}
            </button>
          )}
          <div className="flex items-center rounded-md bg-black/45 border border-purple-400/25 p-0.5">
          {(['short', 'full'] as const).map((mode) => {
            const isModeActive = playMode === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={isModeActive}
                onClick={() => onChangePlayMode(mode)}
                className={`relative px-1.5 py-1 rounded text-[9.5px] font-extrabold uppercase transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-200 ${
                  isModeActive ? 'text-white' : 'text-purple-200/65 hover:text-white'
                }`}
              >
                {isModeActive && (
                  <m.div
                    layoutId="mt-playmode-bg"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className={`absolute inset-0 rounded ${
                      mode === 'short' ? 'bg-cyan-500' : 'bg-fuchsia-500'
                    }`}
                  />
                )}
                <span className="relative z-10">{mode}</span>
              </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersOpen ? filtersId : undefined}
            onClick={() => setFiltersOpen((open) => !open)}
            className={`rounded-md border px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-200 ${
              hasFilters
                ? 'border-cyan-300 bg-cyan-950 text-cyan-100'
                : 'border-purple-400/40 bg-black/45 text-purple-100 hover:border-purple-200'
            }`}
          >
            Filters
          </button>
        </div>
        {filtersOpen && (
          <div id={filtersId} className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,8.5rem)] gap-2 pb-2">
            <input
              type="search"
              aria-label="Search songs and artists"
              placeholder="Song or artist"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              className="min-w-0 rounded-md border border-purple-400/40 bg-[#1d0a3b] px-2 py-1.5 text-xs text-white placeholder:text-purple-200 focus-visible:outline-2 focus-visible:outline-cyan-200"
            />
            <select
              aria-label="Difficulty"
              value={difficulty}
              onChange={(event) => setDifficulty(event.currentTarget.value as SongDifficulty | '')}
              className="min-w-0 rounded-md border border-purple-400/40 bg-[#1d0a3b] px-2 py-1.5 text-xs text-white focus-visible:outline-2 focus-visible:outline-cyan-200"
            >
              <option value="">All difficulties</option>
              {DIFFICULTIES.map((level) => <option key={level}>{level}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Scrollable Song Feed */}
      <div
        ref={listRef}
        onScroll={(e) => setShowScrollTop(e.currentTarget.scrollTop > 90)}
        className="relative flex-1 min-h-0 overflow-y-auto mt-scroll px-2 py-2 space-y-2"
      >
        {(showDaily ? songsWithoutDaily.slice(0, 2) : songsWithoutDaily).map(renderSongCard)}

        {showDaily && (
          <>
            <div className="mt-daily-banner rounded-[5px] px-3 py-1.5 flex items-center justify-between text-white">
              <span className="text-[11.5px] font-extrabold tracking-wide">
                Song of the day
              </span>
              <span className="text-[10.5px] font-bold text-amber-50">
                Refresh in {countdown}
              </span>
            </div>
            {renderSongCard(dailySong)}
            {songsWithoutDaily.slice(2).map(renderSongCard)}
          </>
        )}

        {filteredSongs.length === 0 && (
          <div className="px-3 py-7 text-center text-xs text-purple-100">
            <p role="status">No songs match these filters.</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDifficulty('');
              }}
              className="mt-2 rounded px-2 py-1 font-bold text-cyan-200 underline underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-200"
            >
              Clear filters
            </button>
          </div>
        )}

        {/* Floating Scroll-To-Top Chevron matching Image 3 */}
        {showScrollTop && (
          <button
            type="button"
            title="Scroll to top"
            onClick={() => listRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            className="sticky bottom-2 left-1/2 -translate-x-1/2 w-8 h-6 rounded-md bg-purple-950/90 border border-purple-400/35 text-white flex items-center justify-center shadow-lg hover:bg-purple-800 cursor-pointer"
          >
            <svg viewBox="0 0 20 20" className="w-4 h-4" fill="currentColor" aria-hidden="true">
              <path d="M10 6l-6 6 1.5 1.5L10 9l4.5 4.5L16 12l-6-6z" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
