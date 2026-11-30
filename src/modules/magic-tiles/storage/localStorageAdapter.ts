import type {
  LeaderboardEntry,
  MagicTilesSong,
  MagicTilesStorageAdapter,
  PlayerProfileStats,
  SaveMatchResultInput,
  SongRecord,
} from '../types';

function emptyStats(): PlayerProfileStats {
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
    const prev = loadStats();
    const existing = prev.records[input.song.id] ?? {
      songId: input.song.id,
      shortBest: 0,
      fullBest: 0,
      stars: 0,
      crowns: 0,
      playCount: 0,
      bestCombo: 0,
      lastPlayedAt: 0,
    };

    const nextRecord: SongRecord = {
      songId: input.song.id,
      shortBest:
        input.mode === 'short'
          ? Math.max(existing.shortBest, input.score)
          : existing.shortBest,
      fullBest:
        input.mode === 'full' ? Math.max(existing.fullBest, input.score) : existing.fullBest,
      stars: Math.max(existing.stars, input.starsEarned),
      crowns: Math.max(existing.crowns, input.crownsEarned),
      playCount: existing.playCount + 1,
      bestCombo: Math.max(existing.bestCombo, input.maxCombo),
      lastPlayedAt: Date.now(),
    };

    const nextRecords = {
      ...prev.records,
      [input.song.id]: nextRecord,
    };

    const gainedXp = Math.max(15, Math.round(input.score * 0.15) + input.crownsEarned * 40);
    const nextStats = recomputeAggregates(
      nextRecords,
      prev.gamesPlayed + 1,
      prev.xp + gainedXp,
    );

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
