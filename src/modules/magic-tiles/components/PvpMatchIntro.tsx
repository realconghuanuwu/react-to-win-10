import { useEffect, useState, type CSSProperties } from 'react';
import type { MidiPianoSynth } from '../audio/MidiPianoSynth';
import type { MagicTilesSong } from '../types';

const ROLL_MS = 2800;
const REVEAL_MS = 700;
const WINNER_INDEX = 24;

interface PvpMatchIntroProps {
  song: MagicTilesSong;
  drawSongs: MagicTilesSong[];
  samplesReady: boolean;
  synth: MidiPianoSynth;
  onComplete: () => void;
}

export function PvpMatchIntro({ song, drawSongs, samplesReady, synth, onComplete }: PvpMatchIntroProps) {
  const [reel, setReel] = useState<'rolling' | 'landed' | 'done'>(drawSongs.length ? 'rolling' : 'done');
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (reel === 'done') return;
    const timer = window.setTimeout(
      () => setReel(reel === 'rolling' ? 'landed' : 'done'),
      reel === 'rolling' ? ROLL_MS : REVEAL_MS,
    );
    return () => window.clearTimeout(timer);
  }, [reel]);

  useEffect(() => {
    if (reel === 'done' && samplesReady) setCount(3);
  }, [reel, samplesReady]);

  useEffect(() => {
    if (count === null) return;
    synth.playCountdown(count);
    const timer = window.setTimeout(() => {
      if (count === 1) onComplete();
      else setCount(count - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [count, onComplete, synth]);

  const rolling = reel === 'rolling';
  const showReel = reel !== 'done';
  let status = 'Loading piano samples…';
  if (rolling) status = 'Drawing the match song…';
  if (reel === 'landed') status = 'Song drawn';
  if (count !== null) status = 'Get ready';

  let reelSongs: MagicTilesSong[] = [];
  if (showReel && drawSongs.length) {
    const winnerInPool = Math.max(0, drawSongs.findIndex((track) => track.id === song.id));
    const offset = winnerInPool + drawSongs.length - (WINNER_INDEX % drawSongs.length);
    reelSongs = Array.from({ length: WINNER_INDEX + 3 }, (_, index) =>
      index === WINNER_INDEX ? song : drawSongs[(index + offset) % drawSongs.length],
    );
  }

  return (
    <section
      aria-label="PvP match intro"
      className="relative z-30 flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-4 text-center text-white"
    >
      <div className="w-full max-w-sm">
        {showReel && (
          <div aria-hidden="true" className="mt-pvp-reel" data-spinning={rolling} style={{
            '--mt-reel-winner': WINNER_INDEX,
            '--mt-reel-duration': `${ROLL_MS}ms`,
          } as CSSProperties}>
            <div className="mt-pvp-reel-track">
              {reelSongs.map((track, index) => (
                <div key={index} className="mt-pvp-reel-card" data-winner={!rolling && index === WINNER_INDEX}>
                  <div className="mt-pvp-reel-cover" style={{
                    backgroundColor: track.coverTheme.gradientTo,
                    backgroundImage: `linear-gradient(145deg, ${track.coverTheme.gradientFrom}, ${track.coverTheme.gradientTo})`,
                  }}>
                    {track.coverImage && <img src={track.coverImage} alt="" draggable={false} />}
                  </div>
                  <span className="mt-pvp-reel-title">{track.title}</span>
                </div>
              ))}
            </div>
            <div className="mt-pvp-reel-marker" />
          </div>
        )}

        <div role="status" aria-atomic="true" className="mt-4">
          <p className="text-xs font-semibold text-purple-200">{status}</p>
          {!rolling && <h2 className="mt-1 break-words text-lg font-black text-white">{song.title}</h2>}
          {count !== null && (
            <div key={count} className="mt-pvp-count mt-3 text-7xl font-black tabular-nums text-cyan-100">
              {count}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
