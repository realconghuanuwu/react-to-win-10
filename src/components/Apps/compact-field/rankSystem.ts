export type ValorantRankSlug =
  | 'unranked'
  | 'iron-1' | 'iron-2' | 'iron-3'
  | 'bronze-1' | 'bronze-2' | 'bronze-3'
  | 'silver-1' | 'silver-2' | 'silver-3'
  | 'gold-1' | 'gold-2' | 'gold-3'
  | 'platinum-1' | 'platinum-2' | 'platinum-3'
  | 'diamond-1' | 'diamond-2' | 'diamond-3'
  | 'ascendant-1' | 'ascendant-2' | 'ascendant-3'
  | 'immortal-1' | 'immortal-2' | 'immortal-3'
  | 'radiant';

export type ValorantDivision =
  | 'Unranked'
  | 'Iron'
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Ascendant'
  | 'Immortal'
  | 'Radiant';

export interface ValorantRankTier {
  tierIndex: number; // -1 for Unranked, 0..24 for Iron 1..Radiant
  slug: ValorantRankSlug;
  name: string;
  division: ValorantDivision;
  minRating: number;
  color: string;
  glow: string;
}

export interface ResolvedRank {
  tier: ValorantRankTier;
  rating: number;
  rrInTier: number;
  rrMax: number;
  progressPct: number;
  iconUrl: string;
  isUnranked: boolean;
  isRadiant: boolean;
}

export const UNRANKED_TIER: ValorantRankTier = {
  tierIndex: -1,
  slug: 'unranked',
  name: 'Unranked',
  division: 'Unranked',
  minRating: 0,
  color: '#9aa4ae',
  glow: 'rgba(154, 164, 174, 0.28)',
};

const DIVISION_DEFS: ReadonlyArray<{ division: Exclude<ValorantDivision, 'Unranked' | 'Radiant'>; prefix: string; color: string; glow: string }> = [
  { division: 'Iron', prefix: 'iron', color: '#8f938f', glow: 'rgba(143, 147, 143, 0.35)' },
  { division: 'Bronze', prefix: 'bronze', color: '#b59267', glow: 'rgba(181, 146, 103, 0.38)' },
  { division: 'Silver', prefix: 'silver', color: '#c8d0d2', glow: 'rgba(200, 208, 210, 0.38)' },
  { division: 'Gold', prefix: 'gold', color: '#eccf56', glow: 'rgba(236, 207, 86, 0.42)' },
  { division: 'Platinum', prefix: 'platinum', color: '#59c1d1', glow: 'rgba(89, 193, 209, 0.42)' },
  { division: 'Diamond', prefix: 'diamond', color: '#c490db', glow: 'rgba(196, 144, 219, 0.44)' },
  { division: 'Ascendant', prefix: 'ascendant', color: '#6ae2af', glow: 'rgba(106, 226, 175, 0.44)' },
  { division: 'Immortal', prefix: 'immortal', color: '#e04e7a', glow: 'rgba(224, 78, 122, 0.46)' },
];

export const VALORANT_RANK_TIERS: readonly ValorantRankTier[] = [
  ...DIVISION_DEFS.flatMap((div, dIdx) =>
    ([1, 2, 3] as const).map((sub, sIdx) => {
      const tierIndex = dIdx * 3 + sIdx;
      return {
        tierIndex,
        slug: `${div.prefix}-${sub}` as ValorantRankSlug,
        name: `${div.division} ${sub}`,
        division: div.division,
        minRating: tierIndex * 100,
        color: div.color,
        glow: div.glow,
      };
    }),
  ),
  {
    tierIndex: 24,
    slug: 'radiant',
    name: 'Radiant',
    division: 'Radiant',
    minRating: 2400,
    color: '#fff6a6',
    glow: 'rgba(255, 244, 152, 0.56)',
  },
];

export const VALORANT_LADDER_GROUPS: ReadonlyArray<{ division: Exclude<ValorantDivision, 'Unranked'>; color: string; sampleSlug: ValorantRankSlug; minRating: number }> = [
  ...DIVISION_DEFS.map((div, dIdx) => ({
    division: div.division,
    color: div.color,
    sampleSlug: `${div.prefix}-3` as ValorantRankSlug,
    minRating: dIdx * 300,
  })),
  { division: 'Radiant', color: '#fff6a6', sampleSlug: 'radiant', minRating: 2400 },
];

export function rankIconUrl(slug: ValorantRankSlug): string {
  return `${import.meta.env.BASE_URL}assets/compact-field/ranks/${slug}.png`;
}

export function resolveValorantRank(rating: number, matchesPlayed: number): ResolvedRank {
  const safeRating = Math.max(0, Math.round(rating));
  if (matchesPlayed <= 0) {
    return {
      tier: UNRANKED_TIER,
      rating: 0,
      rrInTier: 0,
      rrMax: 100,
      progressPct: 0,
      iconUrl: rankIconUrl('unranked'),
      isUnranked: true,
      isRadiant: false,
    };
  }

  const tierIndex = Math.min(VALORANT_RANK_TIERS.length - 1, Math.floor(safeRating / 100));
  const tier = VALORANT_RANK_TIERS[tierIndex]!;
  const isRadiant = tier.slug === 'radiant';
  const rrInTier = isRadiant ? safeRating - 2400 : safeRating - tier.minRating;
  const rrMax = 100;
  const progressPct = isRadiant ? 100 : Math.max(0, Math.min(100, rrInTier));
  return {
    tier,
    rating: safeRating,
    rrInTier,
    rrMax,
    progressPct,
    iconUrl: rankIconUrl(tier.slug),
    isUnranked: false,
    isRadiant,
  };
}

export function computeKdaRatio(kills: number, deaths: number, assists: number): number {
  const value = (kills + assists * 0.5) / Math.max(1, deaths);
  return Math.round(value * 100) / 100;
}

export function formatKdaRatio(kills: number, deaths: number, assists: number): string {
  return computeKdaRatio(kills, deaths, assists).toFixed(2);
}

export interface MatchRrInput {
  result: 'victory' | 'defeat';
  mode: 'single' | 'multiplayer';
  kills: number;
  deaths: number;
  assists: number;
  sovietScore: number;
  germanyScore: number;
  faction: 'soviet' | 'germany';
}

/**
 * Deterministic Valorant-style RR gain/loss formula shared identically with backend.
 * Rewards match victory, score dominance, KDA performance bonus, and online competition.
 */
export function computeMatchRrDelta(input: MatchRrInput): number {
  const myScore = input.faction === 'soviet' ? input.sovietScore : input.germanyScore;
  const enemyScore = input.faction === 'soviet' ? input.germanyScore : input.sovietScore;
  const scoreDiffRatio = Math.max(-1, Math.min(1, (myScore - enemyScore) / 5000));
  const kda = computeKdaRatio(input.kills, input.deaths, input.assists);
  const perfBonus = Math.min(12, Math.round(Math.max(0, kda - 1) * 3.2 + Math.min(6, input.kills * 0.45)));
  const onlineBonus = input.mode === 'multiplayer' ? 4 : 0;

  if (input.result === 'victory') {
    const marginBonus = Math.round(Math.max(0, scoreDiffRatio) * 6);
    return Math.max(15, Math.min(44, 20 + marginBonus + perfBonus + onlineBonus));
  }

  const closenessOffset = Math.round(Math.max(0, 1 + scoreDiffRatio) * 3);
  const lossMitigation = Math.min(8, Math.round(perfBonus * 0.65));
  const rawLoss = -18 + closenessOffset + lossMitigation;
  return Math.max(-24, Math.min(-6, rawLoss));
}
