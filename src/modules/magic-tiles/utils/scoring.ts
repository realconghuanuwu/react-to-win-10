import type { MagicTilesSong, PlayMode } from '../types';

export interface MilestoneThresholds {
  star1: number;
  star2: number;
  star3: number;
  crown1: number;
  crown2: number;
  crown3: number;
}

export function getActiveTileCount(song: MagicTilesSong, mode: PlayMode): number {
  if (mode === 'full') return song.tiles.length;
  return song.tiles.filter((t) => t.time <= song.shortDurationSec - 0.8).length;
}

export function getMilestoneThresholds(noteCount: number): MilestoneThresholds {
  const crown3 = Math.max(750, Math.round(Math.max(60, noteCount) * 5.2));
  return {
    star1: Math.round(crown3 * 0.14),
    star2: Math.round(crown3 * 0.3),
    star3: Math.round(crown3 * 0.48),
    crown1: Math.round(crown3 * 0.66),
    crown2: Math.round(crown3 * 0.83),
    crown3,
  };
}

export function evaluateMilestones(
  score: number,
  thresholds: MilestoneThresholds,
): {
  stars: number;
  crowns: number;
  progressPct: number;
} {
  const milestones = [
    thresholds.star1,
    thresholds.star2,
    thresholds.star3,
    thresholds.crown1,
    thresholds.crown2,
    thresholds.crown3,
  ];
  // Positions along the visual track: 6 milestones evenly spaced at 16.66%..95%
  const stops = [0, 18, 34, 50, 66, 82, 98];

  let passed = 0;
  for (const m of milestones) {
    if (score >= m) passed += 1;
  }

  let progressPct = 0;
  if (score <= 0) {
    progressPct = 0;
  } else if (passed >= milestones.length) {
    progressPct = 100;
  } else {
    const prevScore = passed === 0 ? 0 : milestones[passed - 1];
    const nextScore = milestones[passed];
    const span = Math.max(1, nextScore - prevScore);
    const frac = Math.max(0, Math.min(1, (score - prevScore) / span));
    progressPct = stops[passed] + frac * (stops[passed + 1] - stops[passed]);
  }

  const stars = Math.min(3, passed);
  const crowns = Math.max(0, passed - 3);
  return { stars, crowns, progressPct: Math.min(100, Math.max(0, progressPct)) };
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}
