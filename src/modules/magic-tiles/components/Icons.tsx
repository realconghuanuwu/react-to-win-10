import type { SVGProps } from 'react';

export function StarIcon({
  filled = true,
  variant = 'gold',
  className = 'w-4 h-4',
}: {
  filled?: boolean;
  variant?: 'gold' | 'white' | 'dark';
  className?: string;
}) {
  const fill = !filled
    ? variant === 'white'
      ? '#ffffff'
      : 'rgba(18, 6, 40, 0.72)'
    : variant === 'white'
      ? '#ffffff'
      : 'url(#mt-gold-grad)';

  const stroke = !filled
    ? variant === 'white'
      ? 'rgba(255,255,255,0.8)'
      : 'rgba(255,255,255,0.12)'
    : variant === 'white'
      ? '#ffffff'
      : '#c2410c';

  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="mt-gold-grad" x1="0" y1="0" x2="0" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="45%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#ea580c" />
        </linearGradient>
      </defs>
      <path
        d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CrownIcon({
  filled = true,
  variant = 'gold',
  className = 'w-4 h-4',
}: {
  filled?: boolean;
  variant?: 'gold' | 'white' | 'dark';
  className?: string;
}) {
  const fill = !filled
    ? variant === 'white'
      ? '#ffffff'
      : 'rgba(18, 6, 40, 0.72)'
    : variant === 'white'
      ? '#ffffff'
      : 'url(#mt-crown-grad)';

  const stroke = !filled
    ? variant === 'white'
      ? 'rgba(255,255,255,0.85)'
      : 'rgba(255,255,255,0.12)'
    : variant === 'white'
      ? '#ffffff'
      : '#b45309';

  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="mt-crown-grad" x1="0" y1="2" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="50%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
      </defs>
      <path
        d="M3.2 8.2l4.4 4.1L12 5.2l4.4 7.1 4.4-4.1-1.7 9.6c-.1.7-.7 1.2-1.4 1.2H6.3c-.7 0-1.3-.5-1.4-1.2L3.2 8.2z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="3.2" cy="7.2" r="1.3" fill={fill} stroke={stroke} strokeWidth="0.9" />
      <circle cx="12" cy="4.4" r="1.4" fill={fill} stroke={stroke} strokeWidth="0.9" />
      <circle cx="20.8" cy="7.2" r="1.3" fill={fill} stroke={stroke} strokeWidth="0.9" />
    </svg>
  );
}

export function CatAvatar({ className = 'w-11 h-11' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="mt-cat-bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f472b6" />
          <stop offset="100%" stopColor="#9333ea" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="31" fill="url(#mt-cat-bg)" stroke="#f5d0fe" strokeWidth="2" />
      {/* Cat ears */}
      <path d="M16 32L14 14l14 10z" fill="#ffffff" />
      <path d="M48 32l2-18-14 10z" fill="#ffffff" />
      <path d="M17.5 27l-1-9 8 5.5z" fill="#f9a8d4" />
      <path d="M46.5 27l1-9-8 5.5z" fill="#f9a8d4" />
      {/* Cat head */}
      <ellipse cx="32" cy="38" rx="19" ry="16" fill="#ffffff" />
      {/* Cute eyes */}
      <circle cx="24.5" cy="36" r="2.7" fill="#1e1b4b" />
      <circle cx="39.5" cy="36" r="2.7" fill="#1e1b4b" />
      <circle cx="25.3" cy="35.1" r="0.9" fill="#ffffff" />
      <circle cx="40.3" cy="35.1" r="0.9" fill="#ffffff" />
      {/* Blushes */}
      <ellipse cx="19.5" cy="40.5" rx="3" ry="1.6" fill="#fbcfe8" />
      <ellipse cx="44.5" cy="40.5" rx="3" ry="1.6" fill="#fbcfe8" />
      {/* Nose & smile */}
      <polygon points="32,39.5 30,37.5 34,37.5" fill="#fb7185" />
      <path
        d="M28.5 41.5c1.2 1.4 2.5 1.4 3.5 0 1 1.4 2.3 1.4 3.5 0"
        stroke="#312e81"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SpeakerIcon({
  active = false,
  className = 'w-4 h-4',
}: {
  active?: boolean;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <path
        d="M4 9.5v5h4l5 4.2V5.3L8 9.5H4z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M16.5 8.5a5 5 0 010 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        opacity={active ? 1 : 0.75}
      />
      {active && (
        <path
          d="M19.2 6a8.5 8.5 0 010 12"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function HomeNavIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M12 3.2L3 10.7V20a1 1 0 001 1h5.5v-5.5a1 1 0 011-1h3a1 1 0 011 1V21H20a1 1 0 001-1v-9.3L12 3.2z" />
    </svg>
  );
}

export function ProfileNavIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9.2" />
      <circle cx="12" cy="9.2" r="3" fill="currentColor" stroke="none" />
      <path d="M6.8 18.2c1.2-2.6 3.1-3.8 5.2-3.8s4 1.2 5.2 3.8" strokeLinecap="round" />
    </svg>
  );
}

export function LeaderboardNavIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <rect x="3" y="11" width="5" height="9" rx="1" />
      <rect x="9.5" y="5" width="5" height="15" rx="1" />
      <rect x="16" y="8" width="5" height="12" rx="1" />
    </svg>
  );
}
