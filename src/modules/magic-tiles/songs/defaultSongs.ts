import type { MagicTilesSong, MidiBeatmap } from '../types';
import noiNayCoAnhData from '../data/noiNayCoAnhBeatmap.json';
import noiNayCoAnhCover from '../assets/noi-nay-co-anh-cover.jpg';

export const DEFAULT_MAGIC_TILES_SONGS: MagicTilesSong[] = [
  {
    ...(noiNayCoAnhData as MidiBeatmap),
    artist: 'Sơn Tùng M-TP',
    category: 'V-Pop',
    difficulty: 'Easy',
    badge: 'HOT',
    isFeatured: true,
    coverImage: noiNayCoAnhCover,
    coverTheme: {
      gradientFrom: '#38bdf8',
      gradientVia: '#6366f1',
      gradientTo: '#1e1b4b',
      accent: '#f9a8d4',
      motif: 'sunset-cherry',
    },
  },
];

export function getSongOfTheDay(songs: MagicTilesSong[], now = new Date()): MagicTilesSong {
  if (songs.length === 0) {
    return DEFAULT_MAGIC_TILES_SONGS[0];
  }
  const dayIndex = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  );
  return songs[dayIndex % songs.length];
}

export function formatMidnightCountdown(now = new Date()): string {
  const nextMidnight = new Date(now);
  nextMidnight.setHours(24, 0, 0, 0);
  const diffSec = Math.max(0, Math.floor((nextMidnight.getTime() - now.getTime()) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')}`;
}
