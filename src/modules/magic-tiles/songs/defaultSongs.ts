import type { MagicTilesSong, MidiBeatmap } from '../types';
import noiNayCoAnhData from '../data/noiNayCoAnhBeatmap.json';
import noiNayCoAnhCover from '../assets/noi-nay-co-anh-cover.webp';
import senbonzakuraData from '../data/senbonzakuraBeatmap.json';
import senbonzakuraCover from '../assets/senbonzakura-cover.webp';
import lanCuoiData from '../data/lanCuoiBeatmap.json';
import lanCuoiCover from '../assets/lan-cuoi-cover.webp';
import chacAiDoSeVeData from '../data/chacAiDoSeVeBeatmap.json';
import chacAiDoSeVeCover from '../assets/chac-ai-do-se-ve-cover.webp';
import emCuaNgayHomQuaData from '../data/emCuaNgayHomQuaBeatmap.json';
import emCuaNgayHomQuaCover from '../assets/em-cua-ngay-hom-qua-cover.webp';
import badAppleData from '../data/badAppleBeatmap.json';
import badAppleCover from '../assets/bad-apple-cover.webp';
import furEliseData from '../data/furEliseBeatmap.json';
import furEliseCover from '../assets/fur-elise-cover.webp';
import nightlowData from '../data/nightlowBeatmap.json';
import nightlowCover from '../assets/nightlow-cover.webp';
import janeDoeData from '../data/janeDoeBeatmap.json';
import janeDoeCover from '../assets/jane-doe-cover.webp';
import goiDauData from '../data/goiDauBeatmap.json';
import goiDauCover from '../assets/goi-dau-cover.webp';
import billieJeanData from '../data/billieJeanBeatmap.json';
import billieJeanCover from '../assets/billie-jean-cover.webp';
import beingLowAsDirtData from '../data/beingLowAsDirtBeatmap.json';
import beingLowAsDirtCover from '../assets/being-low-as-dirt-cover.webp';
import gettingOnTheBusData from '../data/gettingOnTheBusBeatmap.json';
import gettingOnTheBusCover from '../assets/getting-on-the-bus-cover.webp';
import shinySmilyStoryData from '../data/shinySmilyStoryBeatmap.json';
import shinySmilyStoryCover from '../assets/shiny-smily-story-cover.webp';
import irisOutData from '../data/irisOutBeatmap.json';
import irisOutCover from '../assets/iris-out-cover.webp';
import oneLastTimeData from '../data/oneLastTimeBeatmap.json';
import oneLastTimeCover from '../assets/one-last-time-cover.webp';
import kawaikuteGomenData from '../data/kawaikuteGomenBeatmap.json';
import kawaikuteGomenCover from '../assets/kawaikute-gomen-cover.webp';
import sixTrillionYearsData from '../data/sixTrillionYearsAndOvernightStoryBeatmap.json';
import sixTrillionYearsCover from '../assets/six-trillion-years-and-overnight-story-cover.webp';
import agitatoData from '../data/agitatoBeatmap.json';
import agitatoCover from '../assets/agitato-cover.webp';
import ganyuRadiantDreamsData from '../data/ganyuRadiantDreamsBeatmap.json';
import ganyuRadiantDreamsCover from '../assets/ganyu-radiant-dreams-cover.webp';
import oldDollData from '../data/oldDollBeatmap.json';
import oldDollCover from '../assets/old-doll-cover.webp';
import fiveNightsAtFreddys1SongData from '../data/fiveNightsAtFreddys1SongBeatmap.json';
import fiveNightsAtFreddys1SongCover from '../assets/five-nights-at-freddys-1-song-cover.webp';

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
  {
    ...(senbonzakuraData as MidiBeatmap),
    artist: 'Hatsune Miku',
    category: 'J-Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: senbonzakuraCover,
    coverTheme: {
      gradientFrom: '#f43f5e',
      gradientVia: '#db2777',
      gradientTo: '#3b0764',
      accent: '#fbcfe8',
      motif: 'sunset-cherry',
    },
  },
  {
    ...(lanCuoiData as MidiBeatmap),
    artist: 'Ngọt',
    category: 'V-Pop',
    difficulty: 'Easy',
    badge: 'NEW',
    isFeatured: false,
    coverImage: lanCuoiCover,
    coverTheme: {
      gradientFrom: '#f59e0b',
      gradientVia: '#b45309',
      gradientTo: '#1e1b4b',
      accent: '#fde68a',
      motif: 'night-city',
    },
  },
  {
    ...(chacAiDoSeVeData as MidiBeatmap),
    artist: 'Sơn Tùng M-TP',
    category: 'V-Pop',
    difficulty: 'Easy',
    badge: 'NEW',
    isFeatured: false,
    coverImage: chacAiDoSeVeCover,
    coverTheme: {
      gradientFrom: '#38bdf8',
      gradientVia: '#2563eb',
      gradientTo: '#0f172a',
      accent: '#bae6fd',
      motif: 'starry-bridge',
    },
  },
  {
    ...(emCuaNgayHomQuaData as MidiBeatmap),
    category: 'V-Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: emCuaNgayHomQuaCover,
    coverTheme: {
      gradientFrom: '#38bdf8',
      gradientVia: '#334155',
      gradientTo: '#0f172a',
      accent: '#7dd3fc',
      motif: 'night-city',
    },
  },
  {
    ...(badAppleData as MidiBeatmap),
    artist: 'Alstroemeria Records (feat. nomico)',
    category: 'OST',
    difficulty: 'Medium',
    badge: 'CLASSIC',
    isFeatured: false,
    coverImage: badAppleCover,
    coverTheme: {
      gradientFrom: '#334155',
      gradientVia: '#1e293b',
      gradientTo: '#020617',
      accent: '#f8fafc',
      motif: 'night-city',
    },
  },
  {
    ...(furEliseData as MidiBeatmap),
    artist: 'Beethoven',
    category: 'OST',
    difficulty: 'Easy',
    badge: 'CLASSIC',
    isFeatured: false,
    coverImage: furEliseCover,
    coverTheme: {
      gradientFrom: '#d97706',
      gradientVia: '#78350f',
      gradientTo: '#1e1b4b',
      accent: '#fde68a',
      motif: 'grand-piano',
    },
  },
  {
    ...(nightlowData as MidiBeatmap),
    artist: 'HoYoMix',
    category: 'OST',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: nightlowCover,
    coverTheme: {
      gradientFrom: '#ef4444',
      gradientVia: '#7c3aed',
      gradientTo: '#0f172a',
      accent: '#fca5a5',
      motif: 'neon-idol',
    },
  },
  {
    ...(janeDoeData as MidiBeatmap),
    artist: 'Kenshi Yonezu, Hikaru Utada',
    category: 'J-Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: janeDoeCover,
    coverTheme: {
      gradientFrom: '#64748b',
      gradientVia: '#334155',
      gradientTo: '#0f172a',
      accent: '#e2e8f0',
      motif: 'cyber-stage',
    },
  },
  {
    ...(goiDauData as MidiBeatmap),
    category: 'V-Pop',
    difficulty: 'Easy',
    badge: 'NEW',
    isFeatured: false,
    coverImage: goiDauCover,
    coverTheme: {
      gradientFrom: '#64748b',
      gradientVia: '#334155',
      gradientTo: '#0f172a',
      accent: '#e2e8f0',
      motif: 'grand-piano',
    },
  },
  {
    ...(billieJeanData as MidiBeatmap),
    category: 'Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: billieJeanCover,
    coverTheme: {
      gradientFrom: '#8b2734',
      gradientVia: '#312235',
      gradientTo: '#101016',
      accent: '#f9d7ad',
      motif: 'night-city',
    },
  },
  {
    ...(beingLowAsDirtData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: beingLowAsDirtCover,
    coverTheme: {
      gradientFrom: '#831843',
      gradientVia: '#4c1d95',
      gradientTo: '#18102f',
      accent: '#fbcfe8',
      motif: 'neon-idol',
    },
  },
  {
    ...(gettingOnTheBusData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: gettingOnTheBusCover,
    coverTheme: {
      gradientFrom: '#4c6887',
      gradientVia: '#334155',
      gradientTo: '#111827',
      accent: '#dbeafe',
      motif: 'night-city',
    },
  },
  {
    ...(shinySmilyStoryData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: shinySmilyStoryCover,
    coverTheme: {
      gradientFrom: '#67e8f9',
      gradientVia: '#6366f1',
      gradientTo: '#312e81',
      accent: '#fbcfe8',
      motif: 'neon-idol',
    },
  },
  {
    ...(irisOutData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: irisOutCover,
    coverTheme: {
      gradientFrom: '#b91c1c',
      gradientVia: '#312044',
      gradientTo: '#101016',
      accent: '#67e8f9',
      motif: 'cyber-stage',
    },
  },
  {
    ...(oneLastTimeData as MidiBeatmap),
    category: 'Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: oneLastTimeCover,
    coverTheme: {
      gradientFrom: '#ec7899',
      gradientVia: '#9d465d',
      gradientTo: '#39242b',
      accent: '#fff0d9',
      motif: 'grand-piano',
    },
  },
  {
    ...(kawaikuteGomenData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: kawaikuteGomenCover,
    coverTheme: {
      gradientFrom: '#f9a8d4',
      gradientVia: '#db2777',
      gradientTo: '#4a1641',
      accent: '#fce7f3',
      motif: 'neon-idol',
    },
  },
  {
    ...(sixTrillionYearsData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Super Hard',
    badge: 'NEW',
    isFeatured: false,
    coverImage: sixTrillionYearsCover,
    coverTheme: {
      gradientFrom: '#e8a0b7',
      gradientVia: '#712e53',
      gradientTo: '#251721',
      accent: '#ffe0ec',
      motif: 'starry-bridge',
    },
  },
  {
    ...(agitatoData as MidiBeatmap),
    category: 'J-Pop',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: agitatoCover,
    coverTheme: {
      gradientFrom: '#f7a1c5',
      gradientVia: '#9b2173',
      gradientTo: '#281825',
      accent: '#ffe2ef',
      motif: 'neon-idol',
    },
  },
  {
    ...(ganyuRadiantDreamsData as MidiBeatmap),
    category: 'OST',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: ganyuRadiantDreamsCover,
    coverTheme: {
      gradientFrom: '#60a5fa',
      gradientVia: '#4338ca',
      gradientTo: '#151b3d',
      accent: '#c7ebff',
      motif: 'starry-bridge',
    },
  },
  {
    ...(oldDollData as MidiBeatmap),
    category: 'OST',
    difficulty: 'Easy',
    badge: 'NEW',
    isFeatured: false,
    coverImage: oldDollCover,
    coverTheme: {
      gradientFrom: '#e9c9b5',
      gradientVia: '#842743',
      gradientTo: '#311927',
      accent: '#ffe0e1',
      motif: 'grand-piano',
    },
  },
  {
    ...(fiveNightsAtFreddys1SongData as MidiBeatmap),
    category: 'OST',
    difficulty: 'Medium',
    badge: 'NEW',
    isFeatured: false,
    coverImage: fiveNightsAtFreddys1SongCover,
    coverTheme: {
      gradientFrom: '#c68a55',
      gradientVia: '#65417c',
      gradientTo: '#21162f',
      accent: '#f5d3a8',
      motif: 'night-city',
    },
  },
];

const songTitleCollator = new Intl.Collator('en', { sensitivity: 'base', ignorePunctuation: true });

export function compareSongTitles(a: MagicTilesSong, b: MagicTilesSong): number {
  return songTitleCollator.compare(a.title, b.title);
}

export function getSongOfTheDay(songs: MagicTilesSong[], now = new Date()): MagicTilesSong | undefined {
  if (songs.length === 0) return undefined;
  const dayIndex = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  );
  return songs[dayIndex % songs.length];
}

export function getNextMidnight(now: Date): number {
  const nextMidnight = new Date(now);
  return nextMidnight.setHours(24, 0, 0, 0);
}

export function formatMidnightCountdown(now = new Date()): string {
  const diffSec = Math.max(0, Math.ceil((getNextMidnight(now) - now.getTime()) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')}`;
}
