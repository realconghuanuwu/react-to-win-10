interface StageBackdropProps {
  isReadyScreen: boolean;
  stars: number;
  crowns: number;
  waterHeightPx: number;
}

const STAR_COORDS = [
  { x: '12%', y: '10%', size: 2.5, delay: '0s' },
  { x: '28%', y: '16%', size: 2, delay: '0.8s' },
  { x: '44%', y: '8%', size: 2.5, delay: '1.4s' },
  { x: '66%', y: '13%', size: 2, delay: '0.4s' },
  { x: '84%', y: '18%', size: 2.5, delay: '1.9s' },
  { x: '91%', y: '9%', size: 2, delay: '1.1s' },
  { x: '18%', y: '34%', size: 2, delay: '2.1s' },
  { x: '78%', y: '32%', size: 2, delay: '0.6s' },
] as const;

export function StageBackdrop({
  isReadyScreen,
  stars,
  crowns,
  waterHeightPx,
}: StageBackdropProps) {
  // Stage theme evolves from Image 2 aqua sky -> Image 1 pink/lavender sunset -> aurora night
  const useSunset = !isReadyScreen && (stars >= 2 || crowns >= 1);
  const useAurora = !isReadyScreen && crowns >= 2;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Base Aqua Sky (Image 2 & early song) */}
      <div
        className="absolute inset-0 transition-opacity duration-1000"
        style={{
          opacity: useSunset || useAurora ? 0 : 1,
          background:
            'linear-gradient(135deg, #25e0f5 0%, #48c9fa 36%, #7492f7 72%, #8be8ff 100%)',
        }}
      />

      {/* Pastel Pink-Lavender Sunset Sky (Image 1) */}
      <div
        className="absolute inset-0 transition-opacity duration-1000"
        style={{
          opacity: useSunset && !useAurora ? 1 : 0,
          background:
            'linear-gradient(135deg, #f8b4ff 0%, #e4b8ff 36%, #b5b8ff 72%, #d8e9ff 100%)',
        }}
      />

      {/* Deep Aurora Twilight (High Crown Mastery) */}
      <div
        className="absolute inset-0 transition-opacity duration-1000"
        style={{
          opacity: useAurora ? 1 : 0,
          background:
            'linear-gradient(145deg, #5b21b6 0%, #9333ea 38%, #0284c7 76%, #38bdf8 100%)',
        }}
      />

      {/* Twinkling Sky Stars */}
      {STAR_COORDS.map((s, idx) => (
        <span
          key={idx}
          className="absolute rounded-full bg-white mt-star"
          style={{
            left: s.x,
            top: s.y,
            width: `${s.size}px`,
            height: `${s.size}px`,
            animationDelay: s.delay,
          }}
        />
      ))}

      {/* Glowing Moon / Sun Orb */}
      {isReadyScreen ? (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-[20%] w-28 h-28 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.16) 65%, transparent 100%)',
          }}
        />
      ) : (
        <div
          className="absolute left-[64%] -translate-x-1/2 w-32 h-32 rounded-full transition-all duration-1000"
          style={{
            bottom: `${waterHeightPx - 44}px`,
            background:
              'radial-gradient(circle, rgba(255,255,255,0.82) 0%, rgba(255,255,255,0.35) 58%, transparent 100%)',
          }}
        />
      )}

      {/* Soft Layered Vector Clouds */}
      <svg
        viewBox="0 0 400 320"
        className="absolute inset-x-0 w-full opacity-45"
        style={{ bottom: `${waterHeightPx - 6}px` }}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M0 190 Q45 150 95 178 Q135 135 190 168 Q245 125 305 162 Q355 138 400 172 L400 320 L0 320 Z"
          fill="#ffffff"
          fillOpacity="0.45"
        />
        <path
          d="M0 245 Q55 215 115 240 Q180 202 245 236 Q315 205 400 238 L400 320 L0 320 Z"
          fill="#ffffff"
          fillOpacity="0.6"
        />
      </svg>

      {/* Crystalline Lotus / Opera Silhouette on Ready Screen (Image 2) */}
      {isReadyScreen && (
        <svg
          viewBox="0 0 400 180"
          className="absolute inset-x-0 w-full"
          style={{ bottom: `${waterHeightPx - 14}px` }}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="mt-lotus-light" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#7dd3fc" stopOpacity="0.55" />
            </linearGradient>
            <linearGradient id="mt-lotus-blue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0.9" />
            </linearGradient>
          </defs>
          <path d="M10 156 Q55 118 115 148 Z" fill="url(#mt-lotus-light)" />
          <path d="M55 152 Q95 92 155 142 Z" fill="url(#mt-lotus-light)" />
          <path d="M130 148 Q185 40 242 146 Z" fill="url(#mt-lotus-light)" />
          <path d="M210 146 Q268 78 332 148 Z" fill="url(#mt-lotus-light)" />
          <path d="M285 150 Q340 112 390 154 Z" fill="url(#mt-lotus-light)" />
          <path d="M228 152 Q285 95 352 152 Z" fill="url(#mt-lotus-blue)" />
          <path d="M155 156 Q205 102 258 156 Z" fill="url(#mt-lotus-blue)" />
          <rect x="0" y="150" width="400" height="8" fill="#0284c7" fillOpacity="0.7" />
        </svg>
      )}

      {/* Bottom Reflective Water Surface (~24% height matching Image 1) */}
      <div
        className="absolute left-0 right-0 bottom-0 border-t border-white/60"
        style={{
          height: `${waterHeightPx}px`,
          background: isReadyScreen
            ? 'linear-gradient(180deg, rgba(14,165,233,0.45) 0%, rgba(167,243,208,0.68) 100%)'
            : useAurora
              ? 'linear-gradient(180deg, rgba(30,27,75,0.82) 0%, rgba(56,189,248,0.52) 100%)'
              : 'linear-gradient(180deg, rgba(79,70,229,0.72) 0%, rgba(129,140,248,0.62) 48%, rgba(103,232,249,0.74) 100%)',
        }}
      >
        {/* Shimmering horizontal water streaks */}
        <div
          className="mt-water-streak absolute left-[18%] top-[18%] w-24 h-[2px] rounded-full bg-white/55"
          style={{ animationDelay: '0s' }}
        />
        <div
          className="mt-water-streak absolute left-[52%] top-[30%] w-28 h-[2px] rounded-full bg-white/50"
          style={{ animationDelay: '1.2s' }}
        />
        <div
          className="mt-water-streak absolute left-[32%] top-[52%] w-20 h-[1.5px] rounded-full bg-white/45"
          style={{ animationDelay: '2.1s' }}
        />
        <div
          className="mt-water-streak absolute left-[64%] top-[68%] w-24 h-[1.5px] rounded-full bg-white/40"
          style={{ animationDelay: '0.7s' }}
        />
      </div>
    </div>
  );
}
