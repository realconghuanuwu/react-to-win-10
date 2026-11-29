import { useCallback, useEffect, useRef, useState } from 'react';
import { usePvpWebRtc } from '../../hooks/usePvpWebRtc';
import { useAuthStore } from '../../store/useAuthStore';
import comparedChildData from '../../data/magicTilesBeatmap.json';
import noiNayCoAnhData from '../../data/noiNayCoAnhBeatmap.json';
import lanCuoiData from '../../data/lanCuoiBeatmap.json';
import kimiGaKuretaMonoData from '../../data/kimiGaKuretaMonoBeatmap.json';
import datteYuutouseiData from '../../data/datteYuutouseiBeatmap.json';
import iWannaBeAGirlData from '../../data/iWannaBeAGirlBeatmap.json';
import customScoreData from '../../data/customScoreBeatmap.json';

type GamePhase = 'menu' | 'playing' | 'gameover' | 'completed';
type PlayMode = 'short' | 'full';

interface MidiTileNote {
  time: number;
  lane: number;
  isHold: boolean;
  duration: number;
  midis: number[];
  vel: number;
}

interface BackingNote {
  time: number;
  duration: number;
  midi: number;
  vel: number;
}

interface MidiBeatmap {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  durationSec: number;
  shortDurationSec: number;
  tiles: MidiTileNote[];
  backingNotes: BackingNote[];
}

interface ActiveTile extends MidiTileNote {
  id: number;
  hit: boolean;
  holding: boolean;
  missed: boolean;
  holdTicks: number;
  holdProgress: number;
  holdCompleted: boolean;
}

interface HitFeedback {
  id: number;
  text: string;
  lane: number;
  color: string;
}

interface HitRipple {
  id: number;
  lane: number;
  color: string;
}

const SONGS: MidiBeatmap[] = [
  comparedChildData as MidiBeatmap,
  noiNayCoAnhData as MidiBeatmap,
  lanCuoiData as MidiBeatmap,
  kimiGaKuretaMonoData as MidiBeatmap,
  datteYuutouseiData as MidiBeatmap,
  iWannaBeAGirlData as MidiBeatmap,
  customScoreData as MidiBeatmap,
];
const LANE_KEYS = ['D', 'F', 'J', 'K'] as const;
const SCROLL_SPEED = 410; // px/sec for crisp readability
const HIT_ZONE_BOTTOM_OFFSET = 96;
const MAX_MISSES = 3;
const BEST_SCORE_KEY = 'win10_magic_tiles_midi_best_v2';

type BestStatsMap = Record<string, { shortBest: number; fullBest: number }>;

function loadBestStats(): BestStatsMap {
  try {
    const raw = window.localStorage.getItem(BEST_SCORE_KEY);
    return raw ? (JSON.parse(raw) as BestStatsMap) : {};
  } catch {
    return {};
  }
}

function saveBestStats(songId: string, mode: PlayMode, score: number): BestStatsMap {
  const prevMap = loadBestStats();
  const prev = prevMap[songId] ?? { shortBest: 0, fullBest: 0 };
  const next: BestStatsMap = {
    ...prevMap,
    [songId]: {
      shortBest: mode === 'short' ? Math.max(prev.shortBest, score) : prev.shortBest,
      fullBest: mode === 'full' ? Math.max(prev.fullBest, score) : prev.fullBest,
    },
  };
  try {
    window.localStorage.setItem(BEST_SCORE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

function midiToNoteName(midi: number): string {
  const clamped = Math.max(21, Math.min(108, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  const name = NOTE_NAMES[clamped % 12];
  return `${name}${octave}`;
}

class MidiPianoSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private loadingPromises = new Map<number, Promise<AudioBuffer | null>>();
  private volume = 0.95;

  setVolume(vol: number) {
    this.volume = vol;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(vol * 1.6, this.ctx.currentTime, 0.02);
    }
  }

  private buildRoomImpulse(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.15);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 3.0);
        data[i] = (Math.random() * 2 - 1) * decay * 0.45;
      }
    }
    return impulse;
  }

  private ensureContext(): { ctx: AudioContext; out: GainNode } | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-8, ctx.currentTime);
      compressor.knee.setValueAtTime(14, ctx.currentTime);
      compressor.ratio.setValueAtTime(3.0, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.16, ctx.currentTime);

      const master = ctx.createGain();
      master.gain.setValueAtTime(this.volume * 1.6, ctx.currentTime);

      const dry = ctx.createGain();
      dry.gain.setValueAtTime(1.35, ctx.currentTime);

      const wet = ctx.createGain();
      wet.gain.setValueAtTime(0.24, ctx.currentTime);

      const convolver = ctx.createConvolver();
      convolver.buffer = this.buildRoomImpulse(ctx);

      dry.connect(compressor);
      wet.connect(convolver);
      convolver.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.masterGain = master;
      this.dryGain = dry;
      this.wetGain = wet;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.dryGain ? { ctx: this.ctx, out: this.dryGain } : null;
  }

  private async loadSample(midi: number): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(midi);
    if (existing) return existing;

    const inFlight = this.loadingPromises.get(midi);
    if (inFlight) return inFlight;

    const audio = this.ensureContext();
    if (!audio) return null;
    const { ctx } = audio;

    const promise = (async () => {
      try {
        const noteName = midiToNoteName(midi);
        const res = await fetch(`/assets/piano-mp3/${noteName}.mp3`);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.buffers.set(midi, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(midi);
      }
    })();

    this.loadingPromises.set(midi, promise);
    return promise;
  }

  async preloadSongSamples(
    song: MidiBeatmap,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<void> {
    const uniqueMidis = new Set<number>();
    for (const t of song.tiles) {
      for (const m of t.midis) uniqueMidis.add(m);
    }
    for (const b of song.backingNotes) {
      uniqueMidis.add(b.midi);
    }

    const list = Array.from(uniqueMidis);
    let loaded = 0;
    onProgress?.(0, list.length);

    // Load in batches of 10 so browser stays responsive
    const BATCH = 10;
    for (let i = 0; i < list.length; i += BATCH) {
      const slice = list.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (m) => {
          await this.loadSample(m);
          loaded += 1;
          onProgress?.(loaded, list.length);
        }),
      );
    }
  }

  playNote(midi: number, durationSec: number, velocity = 0.8, isBacking = false) {
    const audio = this.ensureContext();
    if (!audio || !this.wetGain) return;
    const { ctx, out } = audio;

    const buffer = this.buffers.get(midi);
    if (!buffer) {
      void this.loadSample(midi);
      return;
    }

    const now = ctx.currentTime;
    const vel = Math.max(0.55, Math.min(1.0, velocity));
    const gainVal = (isBacking ? 0.5 : 1.45) * vel;
    const holdDur = Math.max(0.35, Math.min(durationSec * 1.6, 2.8));
    const fadeOut = 0.32;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainVal, now + 0.005);
    env.gain.setValueAtTime(gainVal, now + holdDur);
    env.gain.exponentialRampToValueAtTime(0.0001, now + holdDur + fadeOut);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(env);
    env.connect(out);
    env.connect(this.wetGain);

    src.start(now);
    src.stop(now + holdDur + fadeOut + 0.05);
  }

  playChord(midis: number[], durationSec: number, velocity = 0.85) {
    const scale = midis.length > 1 ? 1 / Math.sqrt(midis.length) : 1;
    for (const m of midis) {
      this.playNote(m, durationSec, velocity * scale, false);
    }
  }

  playFail() {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.28);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.32);
  }
}

export function MagicTilesApp() {
  const authUser = useAuthStore((s) => s.user);
  const playerName = authUser?.username || 'Player';

  const [lobbyTab, setLobbyTab] = useState<'solo' | 'pvp'>('solo');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [isPvpMatch, setIsPvpMatch] = useState(false);
  const [phase, setPhase] = useState<GamePhase>('menu');
  const [selectedSong, setSelectedSong] = useState<MidiBeatmap>(SONGS[0]);
  const [playMode, setPlayMode] = useState<PlayMode>('short');
  const [bestStatsMap, setBestStatsMap] = useState<BestStatsMap>(() => loadBestStats());
  const [volume, setVolume] = useState(0.95);
  const [sampleProgress, setSampleProgress] = useState<{ loaded: number; total: number } | null>(
    null,
  );
  const [currentTime, setCurrentTime] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [misses, setMisses] = useState(0);
  const [counts, setCounts] = useState({ perfect: 0, great: 0, good: 0 });
  const [visibleTiles, setVisibleTiles] = useState<Array<ActiveTile & { y: number; height: number }>>([]);
  const [feedbacks, setFeedbacks] = useState<HitFeedback[]>([]);
  const [ripples, setRipples] = useState<HitRipple[]>([]);
  const [flashLanes, setFlashLanes] = useState<Record<number, string>>({});
  const [pressedLanes, setPressedLanes] = useState<Record<number, boolean>>({});
  const [failReason, setFailReason] = useState('');

  const boardRef = useRef<HTMLDivElement | null>(null);
  const synthRef = useRef<MidiPianoSynth | null>(null);
  if (!synthRef.current) {
    synthRef.current = new MidiPianoSynth();
  }

  const targetDuration =
    playMode === 'short' ? selectedSong.shortDurationSec : selectedSong.durationSec;

  const gameRef = useRef({
    phase: 'menu' as GamePhase,
    songId: SONGS[0].id,
    mode: 'short' as PlayMode,
    targetDuration: SONGS[0].shortDurationSec,
    tiles: [] as ActiveTile[],
    backing: [] as BackingNote[],
    backingIndex: 0,
    startMs: 0,
    songTime: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    misses: 0,
    perfect: 0,
    great: 0,
    good: 0,
    heldLane: null as number | null,
  });

  useEffect(() => {
    synthRef.current?.setVolume(volume);
  }, [volume]);

  const spawnFeedback = useCallback((text: HitFeedback['text'], lane: number, color: string) => {
    const id = Date.now() + Math.random();
    setFeedbacks((prev) => [...prev.slice(-4), { id, text, lane, color }]);
    window.setTimeout(() => {
      setFeedbacks((prev) => prev.filter((f) => f.id !== id));
    }, 500);
  }, []);

  const spawnRipple = useCallback((lane: number, color: string) => {
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev.slice(-5), { id, lane, color }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 350);
  }, []);

  const flashLane = useCallback((lane: number, color: string) => {
    setFlashLanes((prev) => ({ ...prev, [lane]: color }));
    window.setTimeout(() => {
      setFlashLanes((prev) => {
        const next = { ...prev };
        delete next[lane];
        return next;
      });
    }, 140);
  }, []);

  const startGameRef = useRef<((song: MidiBeatmap, mode: PlayMode, pvp: boolean) => Promise<void>) | null>(null);

  const pvp = usePvpWebRtc({
    username: playerName,
    onRemoteConfig: (cfg) => {
      const found = SONGS.find((s) => s.id === cfg.songId);
      if (found) setSelectedSong(found);
      setPlayMode(cfg.playMode);
    },
    onMatchStart: (cfg) => {
      const found = SONGS.find((s) => s.id === cfg.songId) ?? SONGS[0];
      setSelectedSong(found);
      setPlayMode(cfg.playMode);
      void startGameRef.current?.(found, cfg.playMode, true);
    },
  });

  const endGame = useCallback(
    (nextPhase: 'gameover' | 'completed', reason = '') => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;
      st.phase = nextPhase;
      if (nextPhase === 'gameover') {
        synthRef.current?.playFail();
      }
      setFailReason(reason);
      setBestStatsMap(saveBestStats(st.songId, st.mode, st.score));
      setPhase(nextPhase);
      pvp.sendScoreUpdate(
        {
          score: st.score,
          combo: st.combo,
          misses: st.misses,
          status: nextPhase === 'completed' ? 'finished' : 'eliminated',
        },
        true,
      );
    },
    [pvp],
  );

  const startGame = useCallback(async (song: MidiBeatmap, mode: PlayMode, pvpFlag = false) => {
    setIsPvpMatch(pvpFlag);
    if (synthRef.current) {
      await synthRef.current.preloadSongSamples(song, (loaded, total) => {
        setSampleProgress(loaded < total ? { loaded, total } : null);
      });
    }
    setSampleProgress(null);

    const maxTime = mode === 'short' ? song.shortDurationSec : song.durationSec;
    const leadInSec = 1.1; // smooth 1.1s lead-in before first note hits line

    const tiles: ActiveTile[] = song.tiles
      .filter((t) => t.time <= maxTime - 0.8)
      .map((n, idx) => ({
        ...n,
        time: n.time + leadInSec,
        id: idx + 1,
        hit: false,
        holding: false,
        missed: false,
        holdTicks: 0,
        holdProgress: 0,
        holdCompleted: false,
      }));

    const backing: BackingNote[] = song.backingNotes
      .filter((b) => b.time <= maxTime - 0.5)
      .map((b) => ({
        ...b,
        time: b.time + leadInSec,
      }));

    gameRef.current = {
      phase: 'playing',
      songId: song.id,
      mode,
      targetDuration: maxTime + leadInSec,
      tiles,
      backing,
      backingIndex: 0,
      startMs: performance.now(),
      songTime: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      misses: 0,
      perfect: 0,
      great: 0,
      good: 0,
      heldLane: null,
    };

    setPlayMode(mode);
    setScore(0);
    setCombo(0);
    setMaxCombo(0);
    setMisses(0);
    setCounts({ perfect: 0, great: 0, good: 0 });
    setCurrentTime(0);
    setFailReason('');
    setFeedbacks([]);
    setRipples([]);
    setVisibleTiles([]);
    setPhase('playing');
  }, []);

  startGameRef.current = startGame;

  const backToMenu = useCallback(() => {
    gameRef.current.phase = 'menu';
    setIsPvpMatch(false);
    setPhase('menu');
  }, []);

  const registerMiss = useCallback(
    (lane: number, reason: string) => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;
      st.misses += 1;
      st.combo = 0;
      setMisses(st.misses);
      setCombo(0);
      flashLane(lane, 'rgba(239, 68, 68, 0.45)');
      spawnFeedback('MISS', lane, '#f87171');
      if (st.misses >= MAX_MISSES) {
        endGame('gameover', reason);
      } else {
        synthRef.current?.playFail();
        if (isPvpMatch) {
          pvp.sendScoreUpdate(
            {
              score: st.score,
              combo: 0,
              misses: st.misses,
              status: 'playing',
            },
            true,
          );
        }
      }
    },
    [endGame, flashLane, isPvpMatch, pvp, spawnFeedback],
  );

  const handleLanePress = useCallback(
    (lane: number) => {
      setPressedLanes((prev) => ({ ...prev, [lane]: true }));
      const st = gameRef.current;
      if (st.phase !== 'playing') return;

      const tNow = st.songTime;
      // Enforce strict chronological order: must hit the earliest unhit tile first
      const nextExpected = st.tiles.find((t) => !t.hit && !t.missed);
      const candidate =
        nextExpected &&
        nextExpected.lane === lane &&
        tNow >= nextExpected.time - 1.2 &&
        tNow <= nextExpected.time + 0.28
          ? nextExpected
          : undefined;

      if (!candidate) {
        registerMiss(lane, 'Wrong lane or tapped out of order 3 times!');
        return;
      }

      candidate.hit = true;
      candidate.holding = candidate.isHold;
      if (candidate.isHold) {
        st.heldLane = lane;
      }

      // Play the exact single lead melody note!
      const leadMidi = candidate.midis[candidate.midis.length - 1] ?? candidate.midis[0];
      if (leadMidi !== undefined) {
        synthRef.current?.playNote(
          leadMidi,
          candidate.isHold ? Math.max(0.45, candidate.duration) : Math.max(0.32, candidate.duration),
          candidate.vel,
          false,
        );
      }

      const delta = Math.abs(tNow - candidate.time);
      let pts = 1;
      let label: HitFeedback['text'] = 'GOOD';
      let color = '#60a5fa';
      if (delta <= 0.09) {
        pts = 3;
        label = 'PERFECT';
        color = '#38bdf8';
        st.perfect += 1;
      } else if (delta <= 0.2) {
        pts = 2;
        label = 'GREAT';
        color = '#c084fc';
        st.great += 1;
      } else {
        st.good += 1;
      }

      st.combo += 1;
      st.maxCombo = Math.max(st.maxCombo, st.combo);
      const mult = 1 + Math.floor(st.combo / 25) * 0.5;
      st.score += Math.round(pts * mult);

      flashLane(lane, 'rgba(56, 189, 248, 0.32)');
      spawnRipple(lane, color);
      spawnFeedback(label, lane, color);

      setScore(st.score);
      setCombo(st.combo);
      setMaxCombo(st.maxCombo);
      setCounts({ perfect: st.perfect, great: st.great, good: st.good });
      if (isPvpMatch) {
        pvp.sendScoreUpdate({
          score: st.score,
          combo: st.combo,
          misses: st.misses,
          status: 'playing',
        });
      }
    },
    [flashLane, isPvpMatch, pvp, registerMiss, spawnFeedback, spawnRipple],
  );

  const handleLaneRelease = useCallback((lane: number) => {
    setPressedLanes((prev) => ({ ...prev, [lane]: false }));
    const st = gameRef.current;
    if (st.heldLane === lane) {
      st.heldLane = null;
      for (const t of st.tiles) {
        if (t.lane === lane && t.holding) {
          t.holding = false;
        }
      }
    }
  }, []);

  const handleLanePressRef = useRef(handleLanePress);
  handleLanePressRef.current = handleLanePress;
  const handleLaneReleaseRef = useRef(handleLaneRelease);
  handleLaneReleaseRef.current = handleLaneRelease;

  // Keyboard D F J K
  useEffect(() => {
    if (phase !== 'playing') return;
    const keyMap: Record<string, number> = { d: 0, f: 1, j: 2, k: 3 };
    const downKeys = new Set<string>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k in keyMap && !downKeys.has(k)) {
        downKeys.add(k);
        handleLanePressRef.current(keyMap[k]);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k in keyMap) {
        downKeys.delete(k);
        handleLaneReleaseRef.current(keyMap[k]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [phase]);

  // 60fps MIDI-clock loop
  useEffect(() => {
    if (phase !== 'playing') return;
    let rafId = 0;

    const tick = (now: number) => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;

      const tNow = (now - st.startMs) / 1000;
      st.songTime = tNow;
      setCurrentTime(Math.max(0, tNow - 1.1));

      // Schedule left-hand backing notes in exact real time
      while (
        st.backingIndex < st.backing.length &&
        st.backing[st.backingIndex].time <= tNow
      ) {
        const bn = st.backing[st.backingIndex];
        synthRef.current?.playNote(bn.midi, bn.duration, bn.vel, true);
        st.backingIndex += 1;
      }

      const boardHeight = boardRef.current?.clientHeight ?? 540;
      const hitLineY = boardHeight - HIT_ZONE_BOTTOM_OFFSET;
      const nextVisible: Array<ActiveTile & { y: number; height: number }> = [];

      for (const tile of st.tiles) {
        const height = tile.isHold
          ? Math.max(108, Math.round(tile.duration * SCROLL_SPEED))
          : 86;
        const centerOffset = tile.isHold ? 34 : 43;
        const y = hitLineY + centerOffset + (tNow - tile.time) * SCROLL_SPEED;
        const top = y - height;

        if (tile.holding && st.heldLane === tile.lane) {
          tile.holdTicks += 1;
          const rawProgress = (tNow - tile.time) / Math.max(0.18, tile.duration);
          const visualProgress = Math.min(1, Math.max(0.24, rawProgress + 0.22));
          tile.holdProgress = Math.max(tile.holdProgress, visualProgress);

          if (tile.holdTicks % 5 === 0) {
            st.score += 1;
            setScore(st.score);
            if (isPvpMatch) {
              pvp.sendScoreUpdate({
                score: st.score,
                combo: st.combo,
                misses: st.misses,
                status: 'playing',
              });
            }
          }
          if (tNow >= tile.time + tile.duration && !tile.holdCompleted) {
            tile.holdCompleted = true;
            tile.holding = false;
            tile.holdProgress = 1;
            st.score += 8;
            setScore(st.score);
            spawnRipple(tile.lane, '#22d3ee');
            spawnFeedback('FULL HOLD +8', tile.lane, '#22d3ee');
            if (isPvpMatch) {
              pvp.sendScoreUpdate({
                score: st.score,
                combo: st.combo,
                misses: st.misses,
                status: 'playing',
              });
            }
          }
        }

        if (!tile.hit && !tile.missed && tNow > tile.time + 0.25) {
          tile.missed = true;
          registerMiss(tile.lane, 'Missed 3 tiles!');
          if (st.phase !== 'playing') {
            return;
          }
        }

        if (y >= -40 && top <= boardHeight + 40) {
          nextVisible.push({ ...tile, y, height });
        }
      }

      setVisibleTiles(nextVisible);

      if (tNow >= st.targetDuration) {
        endGame('completed');
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [phase, endGame, isPvpMatch, pvp, registerMiss, spawnFeedback, spawnRipple]);

  const activeDuration =
    playMode === 'short' ? selectedSong.shortDurationSec : selectedSong.durationSec;
  const progressPct = Math.min(100, (currentTime / Math.max(1, activeDuration)) * 100);
  const stars = score >= 1400 ? 3 : score >= 600 ? 2 : score >= 200 ? 1 : 0;
  const songBest = bestStatsMap[selectedSong.id] ?? { shortBest: 0, fullBest: 0 };
  const activeBest = playMode === 'short' ? songBest.shortBest : songBest.fullBest;
  const shortTileCount = selectedSong.tiles.filter(
    (t) => t.time <= selectedSong.shortDurationSec - 0.8,
  ).length;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#070913] text-white overflow-hidden select-none relative">
      {/* Ambient Stage Glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-65"
        style={{
          background:
            'radial-gradient(circle at 50% 18%, rgba(56,189,248,0.2), transparent 55%), radial-gradient(circle at 80% 85%, rgba(168,85,247,0.18), transparent 50%)',
        }}
      />

      {/* Top Glass Header */}
      <div className="relative z-20 flex items-center justify-between px-4 py-2.5 bg-black/45 backdrop-blur-md border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <img src="/assets/icons/magic-tiles.svg" alt="" className="w-7 h-7 shrink-0" />
          <div className="min-w-0">
            <div className="text-[13.5px] font-bold tracking-wide flex items-center gap-2">
              <span>Magic Tiles 3</span>
              <span className="px-1.5 py-0.5 text-[9.5px] rounded bg-purple-500/25 text-purple-300 border border-purple-400/30">
                MIDI PIANO
              </span>
            </div>
            <div className="text-[11px] text-white/60 truncate">
              {selectedSong.title} — {selectedSong.artist}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-white/65">
            <span>Vol</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              className="w-16 accent-sky-400 cursor-pointer"
            />
          </div>

          {phase !== 'menu' && (
            <>
              <div className="flex items-center gap-0.5 text-[15px]" title="Lives remaining">
                {Array.from({ length: MAX_MISSES }).map((_, idx) => (
                  <span
                    key={idx}
                    className={
                      idx < MAX_MISSES - misses
                        ? 'text-rose-400 drop-shadow-[0_0_6px_rgba(244,63,94,0.7)]'
                        : 'text-white/20'
                    }
                  >
                    ♥
                  </span>
                ))}
              </div>
              <div className="text-right">
                <div className="text-[9.5px] uppercase tracking-wider text-white/50">Score</div>
                <div className="text-[17px] font-extrabold leading-none text-sky-400">{score}</div>
              </div>
              <div className="text-right">
                <div className="text-[9.5px] uppercase tracking-wider text-white/50">Combo</div>
                <div className="text-[15px] font-extrabold leading-none text-purple-400">
                  {combo}x
                </div>
              </div>
              <button
                type="button"
                onClick={backToMenu}
                className="px-2.5 py-1 text-[11.5px] rounded bg-white/10 hover:bg-white/20 border border-white/15"
              >
                Lobby
              </button>
            </>
          )}
        </div>
      </div>

      {/* Song Progress Bar */}
      {phase !== 'menu' && (
        <div className="relative z-20 h-1.5 bg-white/10">
          <div
            className="h-full bg-gradient-to-r from-sky-400 via-purple-500 to-pink-500 transition-[width] duration-100"
            style={{ width: `${progressPct}%` }}
          />
          <div className="absolute right-3 top-2 text-[10px] font-mono text-white/55">
            {formatTime(currentTime)} / {formatTime(targetDuration - 1.1)}
          </div>
        </div>
      )}

      {/* Main View */}
      {phase === 'menu' ? (
        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 flex justify-center items-start">
          <div className="my-auto w-full max-w-[460px] rounded-2xl bg-white/[0.06] backdrop-blur-xl border border-white/15 p-4 sm:p-5 shadow-2xl space-y-3.5">
            {/* Solo / PvP Mode Switch */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-black/40 border border-white/10">
              <button
                type="button"
                onClick={() => setLobbyTab('solo')}
                className={`py-2 rounded-lg text-[12px] font-bold transition-colors ${
                  lobbyTab === 'solo'
                    ? 'bg-sky-500 text-white shadow'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                Solo Mode
              </button>
              <button
                type="button"
                onClick={() => setLobbyTab('pvp')}
                className={`py-2 rounded-lg text-[12px] font-bold transition-colors ${
                  lobbyTab === 'pvp'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-600 text-white shadow'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                PvP Multiplayer (WebRTC)
              </button>
            </div>

            {lobbyTab === 'pvp' && (
              <div className="p-3 rounded-xl bg-black/35 border border-purple-400/25 space-y-2.5">
                {!pvp.roomCode ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={pvp.isConnecting}
                        onClick={() => void pvp.createRoom({ songId: selectedSong.id, playMode })}
                        className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-purple-500 to-pink-600 hover:brightness-110 disabled:opacity-60 text-[12px] font-bold shrink-0"
                      >
                        {pvp.isConnecting ? 'Creating...' : 'Create Room'}
                      </button>
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          maxLength={6}
                          placeholder="Room code"
                          value={joinCodeInput}
                          onChange={(e) => {
                            pvp.clearError();
                            setJoinCodeInput(e.target.value.toUpperCase());
                          }}
                          className="w-full h-8 px-2.5 rounded-lg bg-black/50 border border-white/20 text-[12px] uppercase tracking-widest outline-none focus:border-purple-400"
                        />
                        <button
                          type="button"
                          disabled={pvp.isConnecting || !joinCodeInput.trim()}
                          onClick={() => void pvp.joinRoom(joinCodeInput)}
                          className="px-3 h-8 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-50 text-[12px] font-semibold shrink-0"
                        >
                          Join
                        </button>
                      </div>
                    </div>
                    {pvp.error && (
                      <div className="text-[11.5px] text-rose-400">{pvp.error}</div>
                    )}
                  </>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-white/60">ROOM:</span>
                        <span className="px-2 py-0.5 rounded bg-purple-500/25 border border-purple-400/40 font-mono font-bold text-[13px] tracking-widest text-purple-200">
                          {pvp.roomCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void navigator.clipboard?.writeText(pvp.roomCode ?? '')}
                          className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10.5px]"
                        >
                          Copy
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void pvp.leaveRoom()}
                        className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 text-[11px] font-medium"
                      >
                        Leave
                      </button>
                    </div>

                    <div className="space-y-1">
                      {pvp.players.map((p) => (
                        <div
                          key={p.peerId}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/5 text-[11.5px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold truncate">{p.username}</span>
                            {p.peerId === pvp.myPeerId && (
                              <span className="text-[10px] text-sky-300">(You)</span>
                            )}
                            {p.isHost && (
                              <span className="px-1 py-0.2 rounded bg-amber-400/20 text-amber-300 text-[9.5px] font-bold">
                                HOST
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[10.5px] font-medium ${
                              p.connected
                                ? 'text-emerald-400'
                                : p.iceState === 'failed'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {p.connected
                              ? 'Connected'
                              : p.iceState
                                ? `Connecting (${p.iceState})...`
                                : 'Connecting...'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Song Selector */}
            <div className="space-y-1.5">
              <div className="text-[11px] uppercase tracking-wider text-white/55 font-semibold">
                Select Song ({SONGS.length})
              </div>
              <div className="max-h-[180px] sm:max-h-[210px] overflow-y-auto pr-1 grid grid-cols-1 gap-1.5">
                {SONGS.map((song) => {
                  const isSel = song.id === selectedSong.id;
                  const b = bestStatsMap[song.id];
                  const bestVal = playMode === 'short' ? b?.shortBest ?? 0 : b?.fullBest ?? 0;
                  const lockedByGuest = lobbyTab === 'pvp' && Boolean(pvp.roomCode) && !pvp.isHost;
                  return (
                    <button
                      key={song.id}
                      type="button"
                      disabled={lockedByGuest}
                      onClick={() => {
                        setSelectedSong(song);
                        if (lobbyTab === 'pvp' && pvp.isHost) {
                          pvp.broadcastConfig({ songId: song.id, playMode });
                        }
                      }}
                      className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-3 disabled:opacity-75 ${
                        isSel
                          ? 'bg-sky-500/20 border-sky-400/70 shadow-[0_0_16px_rgba(56,189,248,0.2)]'
                          : 'bg-black/25 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold truncate">{song.title}</div>
                        <div className="text-[11.5px] text-white/60 truncate">
                          {song.artist} • {song.bpm} BPM
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[10px] text-white/50">Best</div>
                        <div className="text-[13px] font-bold text-amber-300">{bestVal}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mode Toggle: Short Cut vs Full Song */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-black/35 border border-white/10">
              <button
                type="button"
                disabled={lobbyTab === 'pvp' && Boolean(pvp.roomCode) && !pvp.isHost}
                onClick={() => {
                  setPlayMode('short');
                  if (lobbyTab === 'pvp' && pvp.isHost) {
                    pvp.broadcastConfig({ songId: selectedSong.id, playMode: 'short' });
                  }
                }}
                className={`py-2 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-75 ${
                  playMode === 'short'
                    ? 'bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                Short Cut ({formatTime(selectedSong.shortDurationSec)})
              </button>
              <button
                type="button"
                disabled={lobbyTab === 'pvp' && Boolean(pvp.roomCode) && !pvp.isHost}
                onClick={() => {
                  setPlayMode('full');
                  if (lobbyTab === 'pvp' && pvp.isHost) {
                    pvp.broadcastConfig({ songId: selectedSong.id, playMode: 'full' });
                  }
                }}
                className={`py-2 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-75 ${
                  playMode === 'full'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-600 text-white shadow'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                Full Sheet ({formatTime(selectedSong.durationSec)})
              </button>
            </div>

            {/* Track Stats */}
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <div className="text-[10px] uppercase tracking-wider text-white/50">Duration</div>
                <div className="text-[15px] font-bold text-white mt-0.5">
                  {formatTime(activeDuration)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <div className="text-[10px] uppercase tracking-wider text-white/50">Notes</div>
                <div className="text-[15px] font-bold text-sky-400 mt-0.5">
                  {playMode === 'short' ? shortTileCount : selectedSong.tiles.length}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
                <div className="text-[10px] uppercase tracking-wider text-white/50">Best Score</div>
                <div className="text-[15px] font-bold text-amber-300 mt-0.5">{activeBest}</div>
              </div>
            </div>

            {/* Controls Info */}
            <div className="p-3 rounded-xl bg-black/25 border border-white/10 flex items-center justify-between text-[12px] text-white/75">
              <span>Tap tiles to play melody (3 lives ♥♥♥)</span>
              <div className="flex items-center gap-1.5">
                {LANE_KEYS.map((k) => (
                  <kbd
                    key={k}
                    className="w-7 h-7 rounded-md bg-white/10 border border-white/25 flex items-center justify-center font-mono font-bold text-white text-[12px]"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>

            {lobbyTab === 'pvp' && pvp.roomCode ? (
              pvp.isHost ? (
                <button
                  type="button"
                  disabled={sampleProgress !== null || pvp.players.filter((p) => p.connected).length < 2}
                  onClick={() => pvp.startMatch({ songId: selectedSong.id, playMode })}
                  className="w-full py-3 rounded-xl font-bold text-[14px] tracking-wide bg-gradient-to-r from-purple-500 via-pink-500 to-rose-500 hover:brightness-110 disabled:opacity-60 active:scale-[0.99] transition-all shadow-[0_0_24px_rgba(236,72,153,0.35)]"
                >
                  {sampleProgress
                    ? `LOADING PIANO SAMPLES (${sampleProgress.loaded}/${sampleProgress.total})...`
                    : pvp.players.filter((p) => p.connected).length < 2
                      ? 'WAITING FOR OPPONENT TO CONNECT...'
                      : 'START PVP MATCH'}
                </button>
              ) : (
                <div className="w-full py-3 rounded-xl text-center font-semibold text-[13px] bg-white/10 border border-white/15 text-purple-200">
                  {sampleProgress
                    ? `LOADING PIANO SAMPLES (${sampleProgress.loaded}/${sampleProgress.total})...`
                    : 'Waiting for Host to start the match...'}
                </div>
              )
            ) : (
              <button
                type="button"
                disabled={sampleProgress !== null || lobbyTab === 'pvp'}
                onClick={() => void startGame(selectedSong, playMode, false)}
                className="w-full py-3 rounded-xl font-bold text-[14px] tracking-wide bg-gradient-to-r from-sky-500 via-indigo-500 to-purple-600 hover:brightness-110 disabled:opacity-60 active:scale-[0.99] transition-all shadow-[0_0_24px_rgba(56,189,248,0.35)]"
              >
                {sampleProgress
                  ? `LOADING PIANO SAMPLES (${sampleProgress.loaded}/${sampleProgress.total})...`
                  : lobbyTab === 'pvp'
                    ? 'CREATE OR JOIN A ROOM ABOVE'
                    : 'PLAY NOW'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex-1 min-h-0 flex justify-center overflow-hidden">
          {/* Left PvP Player Score Sidebar */}
          {isPvpMatch && (
            <aside className="w-[134px] sm:w-[164px] shrink-0 bg-black/50 backdrop-blur-md border-r border-white/15 p-2 flex flex-col gap-1.5 overflow-y-auto">
              <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-300">
                  PvP Live
                </span>
                {pvp.roomCode && (
                  <span className="text-[9.5px] font-mono text-white/55">{pvp.roomCode}</span>
                )}
              </div>
              {pvp.players.map((p, idx) => {
                const isMe = p.peerId === pvp.myPeerId;
                const rankColors = [
                  'bg-amber-400 text-black',
                  'bg-slate-300 text-black',
                  'bg-amber-700 text-white',
                  'bg-white/20 text-white',
                ];
                return (
                  <div
                    key={p.peerId}
                    className={`p-2 rounded-lg border text-[11px] transition-all ${
                      isMe
                        ? 'bg-sky-500/20 border-sky-400/60'
                        : 'bg-white/[0.04] border-white/10'
                    } ${p.status === 'eliminated' ? 'opacity-65' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-4 h-4 rounded text-[9.5px] font-extrabold flex items-center justify-center shrink-0 ${
                            rankColors[idx] ?? rankColors[3]
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span className="font-semibold truncate">{p.username}</span>
                      </div>
                      {p.status === 'eliminated' && (
                        <span className="text-[9px] font-bold text-rose-400 shrink-0">OUT</span>
                      )}
                      {p.status === 'finished' && (
                        <span className="text-[9px] font-bold text-emerald-400 shrink-0">DONE</span>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between mt-1">
                      <span className="text-[14px] font-extrabold text-sky-300 leading-none">
                        {p.score}
                      </span>
                      <span className="text-[10px] text-purple-300 font-semibold">
                        {p.combo}x
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-0.5 text-[10px]">
                      {Array.from({ length: MAX_MISSES }).map((_, hIdx) => (
                        <span
                          key={hIdx}
                          className={
                            hIdx < MAX_MISSES - p.misses ? 'text-rose-400' : 'text-white/20'
                          }
                        >
                          ♥
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </aside>
          )}

          <div
            ref={boardRef}
            className="relative flex-1 max-w-[460px] h-full grid grid-cols-4 bg-gradient-to-b from-[#0b1024]/90 via-[#0e132b]/95 to-[#060812] border-x border-white/15 shadow-[0_0_50px_rgba(0,0,0,0.7)] overflow-hidden"
          >
            {/* Glowing Hit Line */}
            <div
              className="pointer-events-none absolute left-0 right-0 z-10 h-[3px] bg-gradient-to-r from-sky-400 via-purple-400 to-pink-400 shadow-[0_0_16px_rgba(56,189,248,0.85)]"
              style={{ bottom: `${HIT_ZONE_BOTTOM_OFFSET}px` }}
            />

            {[0, 1, 2, 3].map((lane) => {
              const laneTiles = visibleTiles.filter((t) => t.lane === lane);
              const isPressed = Boolean(pressedLanes[lane]);
              return (
                <div
                  key={lane}
                  onPointerDown={() => handleLanePress(lane)}
                  onPointerUp={() => handleLaneRelease(lane)}
                  onPointerLeave={() => handleLaneRelease(lane)}
                  className="relative h-full border-r last:border-r-0 border-white/10 cursor-pointer"
                  style={{
                    backgroundColor:
                      flashLanes[lane] ?? (isPressed ? 'rgba(255,255,255,0.06)' : 'transparent'),
                    transition: 'background-color 110ms ease-out',
                  }}
                >
                  {laneTiles.map((tile) => {
                    const top = tile.y - tile.height;
                    const isActivelyHolding = tile.isHold && tile.holding;
                    const isDoneTile = tile.hit && !isActivelyHolding;

                    if (tile.isHold) {
                      return (
                        <div
                          key={tile.id}
                          className="pointer-events-none absolute left-1.5 right-1.5 flex flex-col items-center"
                          style={{
                            top: `${top}px`,
                            height: `${tile.height}px`,
                          }}
                        >
                          {/* Rounded-top Hold Pillar */}
                          <div
                            className={`relative w-full flex-1 rounded-t-[26px] rounded-b-lg overflow-hidden border transition-opacity ${
                              tile.missed
                                ? 'bg-red-700/85 border-red-300'
                                : isDoneTile && !tile.holdCompleted
                                  ? 'bg-[#082f49]/85 border-cyan-400/40 opacity-75'
                                  : tile.holdCompleted
                                    ? 'bg-[#083344] border-cyan-300 shadow-[0_0_22px_rgba(34,211,238,0.65)] opacity-75'
                                    : isActivelyHolding
                                      ? 'bg-[#082f49] border-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.7)]'
                                      : 'bg-gradient-to-b from-[#0c3554] to-[#06182c] border-cyan-400/50 shadow-[0_6px_18px_rgba(0,0,0,0.6)]'
                            }`}
                          >
                            {/* Rising Cyan Rounded-Top Fill */}
                            {tile.holdProgress > 0 && (
                              <div
                                className="absolute bottom-0 left-0 right-0 rounded-t-[24px] bg-gradient-to-t from-[#06b6d4] via-[#22d3ee] to-[#67e8f9] shadow-[0_0_18px_rgba(34,211,238,0.85)]"
                                style={{ height: `${Math.round(tile.holdProgress * 100)}%` }}
                              />
                            )}
                            {/* Center Circle Dot */}
                            {!tile.hit && (
                              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full border-2 border-cyan-300/80 bg-cyan-400/20" />
                            )}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={tile.id}
                        className={`pointer-events-none absolute left-1.5 right-1.5 rounded-lg flex flex-col items-center justify-end pb-2.5 overflow-hidden ${
                          tile.missed
                            ? 'bg-red-600/90 border border-red-300 shadow-[0_0_18px_rgba(239,68,68,0.65)]'
                            : isDoneTile
                              ? 'bg-sky-400/20 border border-sky-300/40 opacity-35 scale-[0.97]'
                              : 'bg-gradient-to-b from-[#232b4d] via-[#10152d] to-[#040611] border border-white/30 shadow-[0_6px_18px_rgba(0,0,0,0.6)]'
                        }`}
                        style={{
                          top: `${top}px`,
                          height: `${tile.height}px`,
                        }}
                      >
                        {!isDoneTile && (
                          <div className="w-7 h-1 rounded-full bg-sky-300/50" />
                        )}
                      </div>
                    );
                  })}

                  {ripples
                    .filter((r) => r.lane === lane)
                    .map((r) => (
                      <div
                        key={r.id}
                        className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-16 h-16 rounded-full border-2 animate-ping opacity-75"
                        style={{
                          bottom: `${HIT_ZONE_BOTTOM_OFFSET - 32}px`,
                          borderColor: r.color,
                        }}
                      />
                    ))}

                  <div className="pointer-events-none absolute bottom-4 inset-x-0 flex justify-center">
                    <span
                      className={`w-9 h-9 rounded-full border flex items-center justify-center text-[12.5px] font-bold transition-transform ${
                        isPressed
                          ? 'bg-sky-500/40 border-sky-300 text-white scale-95 shadow-[0_0_12px_rgba(56,189,248,0.6)]'
                          : 'bg-white/10 border-white/20 text-white/75'
                      }`}
                    >
                      {LANE_KEYS[lane]}
                    </span>
                  </div>
                </div>
              );
            })}

            {feedbacks.map((fb) => (
              <div
                key={fb.id}
                className="pointer-events-none absolute z-20 font-black text-[13.5px] tracking-wider drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] animate-bounce"
                style={{
                  bottom: `${HIT_ZONE_BOTTOM_OFFSET + 36}px`,
                  left: `${fb.lane * 25 + 12.5}%`,
                  transform: 'translateX(-50%)',
                  color: fb.color,
                }}
              >
                {fb.text}
              </div>
            ))}
          </div>

          {(phase === 'gameover' || phase === 'completed') && (
            <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
              <div className="w-full max-w-[350px] rounded-2xl bg-[#14172b] border border-white/20 p-6 text-center space-y-4 shadow-2xl">
                <div>
                  <div
                    className={`text-[11px] uppercase tracking-widest font-bold ${
                      phase === 'completed' ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {phase === 'completed' ? 'Track Completed!' : failReason || 'Game Over'}
                  </div>
                  <h3 className="text-[20px] font-extrabold mt-1">{selectedSong.title}</h3>
                  <p className="text-[12px] text-white/60">{selectedSong.artist}</p>
                </div>

                <div className="flex justify-center gap-2 text-[28px]">
                  {[1, 2, 3].map((idx) => (
                    <span
                      key={idx}
                      className={idx <= stars ? 'text-amber-400 drop-shadow' : 'text-white/15'}
                    >
                      ★
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 bg-black/35 rounded-xl p-3">
                  <div>
                    <div className="text-white/50 text-[10px]">Score</div>
                    <div className="text-[17px] font-extrabold text-sky-400">{score}</div>
                  </div>
                  <div>
                    <div className="text-white/50 text-[10px]">Best</div>
                    <div className="text-[17px] font-extrabold text-amber-300">{activeBest}</div>
                  </div>
                  <div>
                    <div className="text-white/50 text-[10px]">Max Combo</div>
                    <div className="text-[17px] font-extrabold text-purple-400">{maxCombo}x</div>
                  </div>
                </div>

                <div className="flex justify-around text-[11px] text-white/70 bg-white/5 rounded-lg py-2">
                  <span>
                    Perfect: <strong className="text-sky-300">{counts.perfect}</strong>
                  </span>
                  <span>
                    Great: <strong className="text-purple-300">{counts.great}</strong>
                  </span>
                  <span>
                    Good: <strong className="text-blue-300">{counts.good}</strong>
                  </span>
                  <span>
                    Miss: <strong className="text-rose-400">{misses}/{MAX_MISSES}</strong>
                  </span>
                </div>

                {isPvpMatch && (
                  <div className="bg-black/35 border border-purple-400/25 rounded-xl p-2.5 text-left space-y-1.5">
                    <div className="text-[10.5px] uppercase tracking-wider font-bold text-purple-300">
                      PvP Standings
                    </div>
                    {pvp.players.map((p, idx) => (
                      <div
                        key={p.peerId}
                        className="flex items-center justify-between text-[12px] px-2 py-1 rounded bg-white/5"
                      >
                        <span className="truncate font-medium">
                          #{idx + 1} {p.username}
                          {p.peerId === pvp.myPeerId ? ' (You)' : ''}
                        </span>
                        <span className="font-bold text-sky-300">{p.score}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={backToMenu}
                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-[13px] font-medium"
                  >
                    Lobby
                  </button>
                  {!isPvpMatch && (
                    <button
                      type="button"
                      onClick={() => void startGame(selectedSong, playMode, false)}
                      className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-purple-600 hover:brightness-110 text-[13px] font-bold"
                    >
                      Play Again
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
