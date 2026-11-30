import { CrownIcon, StarIcon } from './Icons';

interface MilestoneBarProps {
  stars: number;
  crowns: number;
  progressPct: number;
}

const MILESTONE_POSITIONS = [18, 34, 50, 66, 82, 96] as const;

export function MilestoneBar({ stars, crowns, progressPct }: MilestoneBarProps) {
  return (
    <div className="relative w-full px-3 pt-2.5 pb-1">
      <div className="relative h-6 flex items-center">
        {/* Track base */}
        <div className="relative w-full h-[5px] rounded-full bg-white/35 overflow-visible">
          {/* Glowing start dot */}
          <div className="absolute -left-1 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)]" />

          {/* Active golden-white progress fill */}
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#fef08a] via-[#fde047] to-[#ffffff] shadow-[0_0_12px_rgba(254,240,138,0.9)] transition-[width] duration-150"
            style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
          />
        </div>

        {/* 3 Stars + 3 Crowns along the track */}
        {MILESTONE_POSITIONS.map((pos, idx) => {
          const isCrown = idx >= 3;
          const lit = isCrown ? idx - 3 < crowns : idx < stars;

          return (
            <div
              key={pos}
              className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-transform duration-300 ${
                lit ? 'scale-110 drop-shadow-[0_0_6px_rgba(251,191,36,0.85)]' : 'scale-100 opacity-95'
              }`}
              style={{ left: `${pos}%` }}
            >
              {isCrown ? (
                <CrownIcon
                  filled={lit}
                  variant={lit ? 'gold' : 'white'}
                  className="w-[19px] h-[19px]"
                />
              ) : (
                <StarIcon
                  filled={lit}
                  variant={lit ? 'gold' : 'white'}
                  className="w-[19px] h-[19px]"
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
