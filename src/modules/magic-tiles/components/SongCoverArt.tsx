import type { SongCoverTheme } from '../types';
import { SpeakerIcon } from './Icons';

interface SongCoverArtProps {
  title: string;
  coverImage?: string;
  theme: SongCoverTheme;
  isPreviewing: boolean;
  onTogglePreview: () => void;
}

export function SongCoverArt({
  title,
  coverImage,
  theme,
  isPreviewing,
  onTogglePreview,
}: SongCoverArtProps) {
  return (
    <div className="relative w-[94px] h-[82px] shrink-0 overflow-hidden mt-cover-slant">
      {coverImage ? (
        <img
          src={coverImage}
          alt={title}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      ) : (
        <>
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(145deg, ${theme.gradientFrom} 0%, ${theme.gradientVia} 52%, ${theme.gradientTo} 100%)`,
            }}
          />

          {/* Bespoke vector artwork motif */}
          <svg
            viewBox="0 0 100 90"
            className="absolute inset-0 w-full h-full opacity-90"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <circle cx="64" cy="24" r="18" fill={theme.accent} fillOpacity="0.28" />
            <circle cx="28" cy="20" r="10" fill="#ffffff" fillOpacity="0.18" />

            {theme.motif === 'aurora-girl' && (
              <>
                <path d="M0 72 Q35 45 78 68 L100 90 L0 90 Z" fill="#1e1b4b" fillOpacity="0.55" />
                <circle cx="48" cy="36" r="13" fill="#fff1f2" fillOpacity="0.92" />
                <path d="M32 66 C34 46 62 46 64 68 Z" fill="#f43f5e" fillOpacity="0.88" />
              </>
            )}
            {theme.motif === 'sunset-cherry' && (
              <>
                <circle cx="52" cy="40" r="19" fill="#fde047" fillOpacity="0.65" />
                <path d="M0 64 Q45 50 100 66 L100 90 L0 90 Z" fill="#1e1b4b" fillOpacity="0.65" />
                <circle cx="24" cy="26" r="3" fill="#fbcfe8" />
                <circle cx="72" cy="22" r="2.5" fill="#fbcfe8" />
              </>
            )}
            {theme.motif === 'night-city' && (
              <>
                <rect x="8" y="42" width="14" height="48" fill="#0f172a" fillOpacity="0.7" />
                <rect x="26" y="28" width="18" height="62" fill="#0f172a" fillOpacity="0.8" />
                <rect x="48" y="38" width="16" height="52" fill="#0f172a" fillOpacity="0.72" />
                <rect x="68" y="48" width="18" height="42" fill="#0f172a" fillOpacity="0.65" />
                <circle cx="35" cy="40" r="2" fill="#fde047" />
                <circle cx="55" cy="48" r="2" fill="#fde047" />
              </>
            )}
            {theme.motif === 'starry-bridge' && (
              <>
                <path d="M0 68 Q50 38 100 68 L100 90 L0 90 Z" fill="#0f172a" fillOpacity="0.72" />
                <path d="M10 62 Q50 42 90 62" stroke="#7dd3fc" strokeWidth="2.5" fill="none" />
                <circle cx="22" cy="18" r="2" fill="#ffffff" />
                <circle cx="76" cy="26" r="1.8" fill="#ffffff" />
              </>
            )}
            {theme.motif === 'neon-idol' && (
              <>
                <polygon points="48,14 68,54 28,54" fill="none" stroke="#fef08a" strokeWidth="3" />
                <circle cx="48" cy="44" r="16" fill="#ec4899" fillOpacity="0.4" />
                <path d="M0 70 L100 58 L100 90 L0 90 Z" fill="#1e1b4b" fillOpacity="0.65" />
              </>
            )}
            {theme.motif === 'cyber-stage' && (
              <>
                <path d="M0 56 L100 32 L100 90 L0 90 Z" fill="#0f172a" fillOpacity="0.58" />
                <circle cx="46" cy="40" r="15" stroke="#67e8f9" strokeWidth="2.5" fill="none" />
                <path d="M41 33 L55 40 L41 47 Z" fill="#ffffff" fillOpacity="0.88" />
              </>
            )}
            {theme.motif === 'grand-piano' && (
              <>
                <rect x="14" y="44" width="64" height="34" rx="4" fill="#ffffff" fillOpacity="0.92" />
                <rect x="21" y="44" width="6" height="20" rx="1" fill="#0f172a" />
                <rect x="31" y="44" width="6" height="20" rx="1" fill="#0f172a" />
                <rect x="45" y="44" width="6" height="20" rx="1" fill="#0f172a" />
                <rect x="55" y="44" width="6" height="20" rx="1" fill="#0f172a" />
                <rect x="65" y="44" width="6" height="20" rx="1" fill="#0f172a" />
              </>
            )}
          </svg>
        </>
      )}

      {/* Subtle dark gradient bottom-left so speaker button stays legible over bright covers */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/55 to-transparent" />

      {/* Bottom-left speaker preview toggle */}
      <button
        type="button"
        title={isPreviewing ? 'Stop preview' : 'Preview melody'}
        onClick={(e) => {
          e.stopPropagation();
          onTogglePreview();
        }}
        className={`absolute left-1.5 bottom-1.5 w-6 h-6 rounded-full flex items-center justify-center transition-all cursor-pointer ${
          isPreviewing
            ? 'bg-cyan-400 text-slate-950 shadow-[0_0_10px_rgba(34,211,238,0.85)] scale-105'
            : 'bg-black/55 text-white/95 hover:bg-black/80'
        }`}
      >
        <SpeakerIcon active={isPreviewing} className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
