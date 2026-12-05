import {
  fetchCompactFieldCareer,
  fetchCompactFieldHistory,
  saveCompactFieldMatch,
  type CompactFieldCareerSummary,
  type CompactFieldMatchRecord,
} from '../../../api/progressApi';
import { useAuthStore } from '../../../store/useAuthStore';
import {
  computeKdaRatio,
  computeMatchRrDelta,
  resolveValorantRank,
  type ResolvedRank,
} from './rankSystem';

const MAX_LOCAL_HISTORY = 120;

export interface MatchCompletionInput {
  mode: 'single' | 'multiplayer';
  faction: 'soviet' | 'germany';
  tankId: 't34' | 'is2' | 'bt7' | 'kv2' | 'pz4h' | 'tiger1' | 'puma' | 'bf109k4' | 'la11';
  result: 'victory' | 'defeat';
  kills: number;
  deaths: number;
  assists: number;
  damageDealt: number;
  sovietScore: number;
  germanyScore: number;
  durationSeconds: number;
}

export interface RecordedMatchOutcome {
  record: CompactFieldMatchRecord;
  prevRank: ResolvedRank;
  nextRank: ResolvedRank;
  promoted: boolean;
  demoted: boolean;
  placed: boolean;
}

interface StoredCareerData {
  matches: CompactFieldMatchRecord[];
  unsyncedIds: string[];
}

function getScopeId(): string {
  return useAuthStore.getState().user?.id ?? 'guest';
}

function canSyncWithBackend(): boolean {
  const state = useAuthStore.getState();
  return Boolean(state.token && state.user && state.roles.length > 0);
}

function storageKey(scope = getScopeId()): string {
  return `compact-field:career:v1:${scope}`;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function readLocalStore(scope = getScopeId()): StoredCareerData {
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    if (!raw) return { matches: [], unsyncedIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredCareerData>;
    const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const unsyncedIds = Array.isArray(parsed.unsyncedIds) ? parsed.unsyncedIds : [];
    return { matches, unsyncedIds };
  } catch {
    return { matches: [], unsyncedIds: [] };
  }
}

function writeLocalStore(data: StoredCareerData, scope = getScopeId()): void {
  try {
    const trimmed: StoredCareerData = {
      matches: data.matches.slice(0, MAX_LOCAL_HISTORY),
      unsyncedIds: data.unsyncedIds.filter((id) => data.matches.some((m) => m.id === id)),
    };
    window.localStorage.setItem(storageKey(scope), JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function computeCareerSummaryFromMatches(matches: ReadonlyArray<CompactFieldMatchRecord>): CompactFieldCareerSummary {
  const matchesPlayed = matches.length;
  let wins = 0;
  let losses = 0;
  let kills = 0;
  let deaths = 0;
  let assists = 0;
  let totalDamage = 0;
  let peakRating = 0;
  let t34Matches = 0;
  let tiger1Matches = 0;

  for (const m of matches) {
    if (m.result === 'victory') wins++;
    else losses++;
    kills += m.kills;
    deaths += m.deaths;
    assists += m.assists;
    totalDamage += m.damageDealt;
    peakRating = Math.max(peakRating, m.ratingAfter);
    if (m.tankId === 't34' || m.tankId === 'is2' || m.tankId === 'bt7' || m.tankId === 'kv2' || m.tankId === 'la11') t34Matches++;
    else tiger1Matches++;
  }

  const sortedNewest = [...matches].sort((a, b) => b.playedAt - a.playedAt);
  const rating = sortedNewest[0]?.ratingAfter ?? 0;
  peakRating = Math.max(peakRating, rating);

  return {
    rating,
    peakRating,
    matchesPlayed,
    wins,
    losses,
    winRate: matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 1000) / 10 : 0,
    kills,
    deaths,
    assists,
    kdaRatio: computeKdaRatio(kills, deaths, assists),
    totalDamage,
    avgDamage: matchesPlayed > 0 ? Math.round(totalDamage / matchesPlayed) : 0,
    t34Matches,
    tiger1Matches,
  };
}

export function loadLocalCareerState(): {
  summary: CompactFieldCareerSummary;
  matches: CompactFieldMatchRecord[];
} {
  const store = readLocalStore();
  const sorted = [...store.matches].sort((a, b) => b.playedAt - a.playedAt);
  return {
    summary: computeCareerSummaryFromMatches(sorted),
    matches: sorted,
  };
}

export async function syncCareerWithServer(signal: AbortSignal): Promise<{
  summary: CompactFieldCareerSummary;
  matches: CompactFieldMatchRecord[];
  nextCursor: string | null;
  syncedFromServer: boolean;
}> {
  const scope = getScopeId();
  const local = readLocalStore(scope);
  if (!canSyncWithBackend()) {
    const sorted = [...local.matches].sort((a, b) => b.playedAt - a.playedAt);
    return {
      summary: computeCareerSummaryFromMatches(sorted),
      matches: sorted,
      nextCursor: null,
      syncedFromServer: false,
    };
  }

  try {
    // Push any pending offline matches oldest-first so chronological RR stays accurate.
    if (local.unsyncedIds.length > 0) {
      const unsyncedSet = new Set(local.unsyncedIds);
      const pending = local.matches
        .filter((m) => unsyncedSet.has(m.id))
        .sort((a, b) => a.playedAt - b.playedAt);
      const remainingUnsynced = new Set(local.unsyncedIds);
      for (const match of pending) {
        if (signal.aborted) break;
        const { rrDelta: _r, ratingAfter: _a, ...payload } = match;
        await saveCompactFieldMatch(payload, signal);
        remainingUnsynced.delete(match.id);
      }
      writeLocalStore({ matches: local.matches, unsyncedIds: Array.from(remainingUnsynced) }, scope);
    }

    const [summary, page] = await Promise.all([
      fetchCompactFieldCareer(signal),
      fetchCompactFieldHistory(signal),
    ]);
    writeLocalStore({ matches: page.matches, unsyncedIds: [] }, scope);
    return {
      summary,
      matches: page.matches,
      nextCursor: page.nextCursor,
      syncedFromServer: true,
    };
  } catch {
    const sorted = [...local.matches].sort((a, b) => b.playedAt - a.playedAt);
    return {
      summary: computeCareerSummaryFromMatches(sorted),
      matches: sorted,
      nextCursor: null,
      syncedFromServer: false,
    };
  }
}

export function recordCompletedMatch(
  input: MatchCompletionInput,
  currentSummary: CompactFieldCareerSummary,
): RecordedMatchOutcome {
  const scope = getScopeId();
  const prevMatches = currentSummary.matchesPlayed;
  const prevRating = currentSummary.rating;
  const prevRank = resolveValorantRank(prevRating, prevMatches);

  const rrDelta = computeMatchRrDelta({
    result: input.result,
    mode: input.mode,
    kills: input.kills,
    deaths: input.deaths,
    assists: input.assists,
    sovietScore: input.sovietScore,
    germanyScore: input.germanyScore,
    faction: input.faction,
  });
  const ratingAfter = Math.max(0, prevRating + rrDelta);
  const nextRank = resolveValorantRank(ratingAfter, prevMatches + 1);

  const record: CompactFieldMatchRecord = {
    id: generateUuid(),
    playedAt: Date.now(),
    mode: input.mode,
    faction: input.faction,
    tankId: input.tankId,
    result: input.result,
    kills: Math.max(0, Math.round(input.kills)),
    deaths: Math.max(0, Math.round(input.deaths)),
    assists: Math.max(0, Math.round(input.assists)),
    damageDealt: Math.max(0, Math.round(input.damageDealt)),
    sovietScore: Math.max(0, Math.round(input.sovietScore)),
    germanyScore: Math.max(0, Math.round(input.germanyScore)),
    durationSeconds: Math.max(1, Math.round(input.durationSeconds)),
    rrDelta,
    ratingAfter,
  };

  const local = readLocalStore(scope);
  const nextMatches = [record, ...local.matches.filter((m) => m.id !== record.id)];
  const nextUnsynced = Array.from(new Set([...local.unsyncedIds, record.id]));
  writeLocalStore({ matches: nextMatches, unsyncedIds: nextUnsynced }, scope);

  if (canSyncWithBackend()) {
    const { rrDelta: _r, ratingAfter: _a, ...payload } = record;
    void saveCompactFieldMatch(payload).then((saved) => {
      const latestLocal = readLocalStore(scope);
      const updatedMatches = latestLocal.matches.map((m) =>
        m.id === saved.id ? { ...m, rrDelta: saved.rrDelta, ratingAfter: saved.ratingAfter } : m,
      );
      writeLocalStore(
        {
          matches: updatedMatches,
          unsyncedIds: latestLocal.unsyncedIds.filter((id) => id !== saved.id),
        },
        scope,
      );
    }).catch(() => {
      // Keep in unsyncedIds for next sync
    });
  }

  const placed = prevRank.isUnranked && !nextRank.isUnranked;
  const promoted = !prevRank.isUnranked && nextRank.tier.tierIndex > prevRank.tier.tierIndex;
  const demoted = !prevRank.isUnranked && nextRank.tier.tierIndex < prevRank.tier.tierIndex;

  return { record, prevRank, nextRank, promoted, demoted, placed };
}
