import type {
  LeaderboardEntry,
  MagicTilesSong,
  MagicTilesStorageAdapter,
  PlayerProfileStats,
  SaveMatchResultInput,
  SongRecord,
} from '../types';
import { DEFAULT_LANE_KEYS, isValidLaneKeys } from '../utils/laneKeys';

export function loadLaneKeys(storageKeyPrefix: string): readonly string[] {
  try {
    const raw = window.localStorage.getItem(`${storageKeyPrefix}:laneKeys`);
    if (raw) {
      const keys: unknown = JSON.parse(raw);
      if (isValidLaneKeys(keys)) return keys;
    }
  } catch {
    // Fall back to the default controls when storage is unavailable.
  }
  return DEFAULT_LANE_KEYS;
}

export function saveLaneKeys(storageKeyPrefix: string, keys: readonly string[]): void {
  try {
    window.localStorage.setItem(`${storageKeyPrefix}:laneKeys`, JSON.stringify(keys));
  } catch {
    // The updated controls still work for the current session.
  }
}

export function emptyStats(): PlayerProfileStats {
  return {
    totalStars: 0,
    totalCrowns: 0,
    level: 1,
    xp: 0,
    gamesPlayed: 0,
    bestCombo: 0,
    records: {},
  };
}

function recomputeAggregates(
  records: Record<string, SongRecord>,
  gamesPlayed: number,
  xp: number,
): PlayerProfileStats {
  let totalStars = 0;
  let totalCrowns = 0;
  let bestCombo = 0;

  for (const rec of Object.values(records)) {
    totalStars += rec.stars;
    totalCrowns += rec.crowns;
    bestCombo = Math.max(bestCombo, rec.bestCombo);
  }

  const level = Math.max(1, Math.floor(xp / 250) + 1 + totalStars + totalCrowns * 2);

  return {
    totalStars,
    totalCrowns,
    level,
    xp,
    gamesPlayed,
    bestCombo,
    records,
  };
}

export function addPianoResult(prev: PlayerProfileStats, run: {
  songId: string;
  mode: SaveMatchResultInput['mode'];
  score: number;
  maxCombo: number;
  stars: number;
  crowns: number;
  playedAt: number;
}): PlayerProfileStats {
  const existing = prev.records[run.songId];
  const shortBest = existing?.shortBest ?? 0;
  const fullBest = existing?.fullBest ?? 0;
  const nextRecord: SongRecord = {
    songId: run.songId,
    shortBest: run.mode === 'short' ? Math.max(shortBest, run.score) : shortBest,
    fullBest: run.mode === 'full' ? Math.max(fullBest, run.score) : fullBest,
    stars: Math.max(existing?.stars ?? 0, run.stars),
    crowns: Math.max(existing?.crowns ?? 0, run.crowns),
    playCount: (existing?.playCount ?? 0) + 1,
    bestCombo: Math.max(existing?.bestCombo ?? 0, run.maxCombo),
    lastPlayedAt: Math.max(existing?.lastPlayedAt ?? 0, run.playedAt),
  };
  const gainedXp = Math.max(15, Math.round(run.score * 0.15) + run.crowns * 40);
  return recomputeAggregates({ ...prev.records, [run.songId]: nextRecord }, prev.gamesPlayed + 1, prev.xp + gainedXp);
}

export function createLocalStorageAdapter(
  songs: MagicTilesSong[],
  storageKeyPrefix = 'magic_tiles_v1',
): MagicTilesStorageAdapter {
  const STATS_KEY = `${storageKeyPrefix}:stats`;
  const VOLUME_KEY = `${storageKeyPrefix}:volume`;
  const LEGACY_BEST_KEY = 'win10_magic_tiles_midi_best_v2';

  const loadStats = (): PlayerProfileStats => {
    if (typeof window === 'undefined') return emptyStats();
    try {
      const raw = window.localStorage.getItem(STATS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PlayerProfileStats>;
        const records = parsed.records ?? {};
        return recomputeAggregates(
          records,
          typeof parsed.gamesPlayed === 'number' ? parsed.gamesPlayed : 0,
          typeof parsed.xp === 'number' ? parsed.xp : 0,
        );
      }

      // Migrate legacy best scores if present
      const legacyRaw = window.localStorage.getItem(LEGACY_BEST_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as Record<
          string,
          { shortBest?: number; fullBest?: number }
        >;
        const migrated: Record<string, SongRecord> = {};
        for (const [songId, val] of Object.entries(legacy)) {
          const best = Math.max(val.shortBest ?? 0, val.fullBest ?? 0);
          const stars = best >= 700 ? 3 : best >= 350 ? 2 : best >= 120 ? 1 : 0;
          const crowns = best >= 1400 ? 3 : best >= 1100 ? 2 : best >= 850 ? 1 : 0;
          migrated[songId] = {
            songId,
            shortBest: val.shortBest ?? 0,
            fullBest: val.fullBest ?? 0,
            stars,
            crowns,
            playCount: best > 0 ? 1 : 0,
            bestCombo: 0,
            lastPlayedAt: Date.now(),
          };
        }
        const stats = recomputeAggregates(migrated, Object.keys(migrated).length, 150);
        window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
        return stats;
      }
    } catch {
      // Ignore storage errors
    }
    return emptyStats();
  };

  const saveMatchResult = (input: SaveMatchResultInput): PlayerProfileStats => {
    const nextStats = addPianoResult(loadStats(), {
      songId: input.song.id,
      mode: input.mode, score: input.score, maxCombo: input.maxCombo,
      stars: input.starsEarned, crowns: input.crownsEarned, playedAt: Date.now(),
    });

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STATS_KEY, JSON.stringify(nextStats));
      } catch {
        // Ignore storage errors
      }
    }
    return nextStats;
  };

  const getLeaderboard = (statsInput?: PlayerProfileStats): LeaderboardEntry[] => {
    const stats = statsInput ?? loadStats();
    return songs
      .map((song) => {
        const rec = stats.records[song.id];
        const bestScore = Math.max(rec?.shortBest ?? 0, rec?.fullBest ?? 0);
        return {
          songId: song.id,
          songTitle: song.title,
          artist: song.artist,
          bestScore,
          stars: rec?.stars ?? 0,
          crowns: rec?.crowns ?? 0,
          bestCombo: rec?.bestCombo ?? 0,
          playCount: rec?.playCount ?? 0,
        };
      })
      .sort((a, b) => b.bestScore - a.bestScore || b.crowns - a.crowns || b.stars - a.stars);
  };

  const loadVolume = (): number => {
    if (typeof window === 'undefined') return 0.9;
    try {
      const raw = window.localStorage.getItem(VOLUME_KEY);
      if (!raw) return 0.9;
      const num = Number(raw);
      return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0.9;
    } catch {
      return 0.9;
    }
  };

  const saveVolume = (volume: number): void => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(VOLUME_KEY, String(Math.max(0, Math.min(1, volume))));
    } catch {
      // Ignore storage errors
    }
  };

  return {
    loadStats,
    saveMatchResult,
    getLeaderboard,
    loadVolume,
    saveVolume,
  };
}
