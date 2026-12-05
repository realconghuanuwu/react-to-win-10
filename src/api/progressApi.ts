import { apiClient } from './http';
import type { PlayerProfileStats, PlayMode } from '../modules/magic-tiles/types';

export type DesktopSettings = Record<string, unknown>;

export interface PianoRun {
  id: string;
  songId: string;
  mode: PlayMode;
  playedAt: number;
  score: number;
  maxCombo: number;
  stars: number;
  crowns: number;
  completed: boolean;
}

export interface PianoHistoryPage {
  runs: PianoRun[];
  nextCursor: string | null;
}

export type PianoLeaderboardSort = 'score' | 'songs';

export interface PianoLeaderboardPlayer {
  username: string;
  avatarUrl?: string | null;
  totalScore: number;
  songsPlayed: number;
  totalPlays: number;
}

export async function fetchPianoLeaderboard(sort: PianoLeaderboardSort, signal: AbortSignal) {
  const { data } = await apiClient.get<{ players: PianoLeaderboardPlayer[] }>('/api/progress/piano-tiles/leaderboard', {
    params: { sort }, signal, timeout: 12000,
  });
  return data.players;
}

export async function fetchDesktopProgress(signal: AbortSignal) {
  const { data } = await apiClient.get<{ settings: DesktopSettings }>('/api/progress/desktop', { signal, timeout: 12000 });
  return data.settings;
}

export async function saveDesktopProgress(patch: DesktopSettings, signal: AbortSignal) {
  const { data } = await apiClient.patch<{ settings: DesktopSettings }>('/api/progress/desktop', patch, { signal, timeout: 12000 });
  return data.settings;
}

export async function fetchPianoProgress(signal: AbortSignal) {
  const { data } = await apiClient.get<PlayerProfileStats>('/api/progress/piano-tiles', { signal, timeout: 12000 });
  return data;
}

export async function savePianoRun(run: PianoRun, signal: AbortSignal) {
  await apiClient.post('/api/progress/piano-tiles/runs', run, { signal, timeout: 12000 });
}

export async function fetchPianoHistory(signal: AbortSignal, cursor?: string) {
  const { data } = await apiClient.get<PianoHistoryPage>('/api/progress/piano-tiles/runs', {
    signal, params: { cursor }, timeout: 12000,
  });
  return data;
}

export interface CompactFieldMatchRecord {
  id: string;
  playedAt: number;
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
  rrDelta: number;
  ratingAfter: number;
}

export interface CompactFieldCareerSummary {
  rating: number;
  peakRating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  kills: number;
  deaths: number;
  assists: number;
  kdaRatio: number;
  totalDamage: number;
  avgDamage: number;
  t34Matches: number;
  tiger1Matches: number;
}

export interface CompactFieldMatchHistoryPage {
  matches: CompactFieldMatchRecord[];
  nextCursor: string | null;
}

export interface CompactFieldLeaderboardPlayer {
  username: string;
  avatarUrl?: string | null;
  rating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  kills: number;
  deaths: number;
  assists: number;
  kdaRatio: number;
}

export async function fetchCompactFieldCareer(signal: AbortSignal) {
  const { data } = await apiClient.get<CompactFieldCareerSummary>('/api/progress/compact-field', {
    signal, timeout: 12000,
  });
  return data;
}

export async function saveCompactFieldMatch(
  match: Omit<CompactFieldMatchRecord, 'rrDelta' | 'ratingAfter'>,
  signal?: AbortSignal,
) {
  const { data } = await apiClient.post<{ id: string; rrDelta: number; ratingAfter: number }>(
    '/api/progress/compact-field/matches',
    match,
    { signal, timeout: 12000 },
  );
  return data;
}

export async function fetchCompactFieldHistory(signal: AbortSignal, cursor?: string) {
  const { data } = await apiClient.get<CompactFieldMatchHistoryPage>('/api/progress/compact-field/matches', {
    signal, params: { cursor }, timeout: 12000,
  });
  return data;
}

export async function fetchCompactFieldLeaderboard(signal: AbortSignal) {
  const { data } = await apiClient.get<{ players: CompactFieldLeaderboardPlayer[] }>(
    '/api/progress/compact-field/leaderboard',
    { signal, timeout: 12000 },
  );
  return data.players;
}
