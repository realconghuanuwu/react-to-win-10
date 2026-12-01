import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import type { MidiPianoSynth } from '../audio/MidiPianoSynth';
import type {
  ActiveTile,
  BackingNote,
  GamePhase,
  HitFeedback,
  HitRipple,
  MagicTilesPvpAdapter,
  MagicTilesSong,
  MidiTileNote,
  PlayMode,
} from '../types';
import { laneKeyLabel, normalizeLaneKey } from '../utils/laneKeys';
import {
  evaluateMilestones,
  formatTime,
  getActiveTileCount,
  getMilestoneThresholds,
} from '../utils/scoring';
import { CrownIcon, SpeakerIcon, StarIcon } from './Icons';
import { MilestoneBar } from './MilestoneBar';
import { StageBackdrop } from './StageBackdrop';

interface GameplayStageProps {
  song: MagicTilesSong;
  playMode: PlayMode;
  phase: Extract<GamePhase, 'ready' | 'playing' | 'gameover' | 'completed'>;
  isPvpMatch: boolean;
  pvpAdapter?: MagicTilesPvpAdapter;
  synth: MidiPianoSynth;
  bestScore: number;
  volume: number;
  laneKeys: readonly string[];
  debugAutoPlay?: boolean;
  onToggleDebugAutoPlay?: () => void;
  onChangeVolume: (vol: number) => void;
  onStartFromReady: () => void;
  onFinishRun: (result: {
    score: number;
    maxCombo: number;
    stars: number;
    crowns: number;
    completed: boolean;
  }) => void;
  onPlayAgain: () => void;
  onBackToLobby: () => void;
}

const BASE_SCROLL_SPEED = 670;
const FIXED_TAP_HEIGHT = 104;
const MIN_HOLD_HEIGHT = 104;
const MIN_HOLD_TAIL_GAP_PX = 5;
const MIN_APPROACH_GAP_PX = 16;
const HIT_CENTER_OFFSET = 36;
const HOLD_START_RING_OFFSET = 26;
const HOLD_CREST_RADIUS = 14;
const MAX_MISSES = 3;
const LEAD_IN_SEC = 1.45;
const START_INPUT_GRACE_SEC = 0.45;
const MIN_APPROACH_BOOST = 145;
const NOTE_APPROACH_EASE_SEC = 0.11;

function getTileHeight(tile: MidiTileNote, nextTile?: MidiTileNote) {
  if (!tile.isHold) return FIXED_TAP_HEIGHT;
  const availableHeight = nextTile
    ? Math.floor((nextTile.time - tile.time) * BASE_SCROLL_SPEED - MIN_HOLD_TAIL_GAP_PX)
    : Infinity;
  return Math.max(MIN_HOLD_HEIGHT, Math.min(Math.round(tile.duration * BASE_SCROLL_SPEED), availableHeight));
}

function approachCurve(seconds: number) {
  return seconds * seconds / (seconds + NOTE_APPROACH_EASE_SEC);
}

export function GameplayStage({
  song,
  playMode,
  phase,
  isPvpMatch,
  pvpAdapter,
  synth,
  bestScore,
  volume,
  laneKeys,
  debugAutoPlay = false,
  onToggleDebugAutoPlay,
  onChangeVolume,
  onStartFromReady,
  onFinishRun,
  onPlayAgain,
  onBackToLobby,
}: GameplayStageProps) {
  const [boardHeight, setBoardHeight] = useState(600);
  const [currentTime, setCurrentTime] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [misses, setMisses] = useState(0);
  const [counts, setCounts] = useState({ perfect: 0, great: 0, good: 0 });
  const [visibleTiles, setVisibleTiles] = useState<Array<ActiveTile & { y: number; height: number }>>([]);
  const [latestFeedback, setLatestFeedback] = useState<HitFeedback | null>(null);
  const [ripples, setRipples] = useState<HitRipple[]>([]);
  const [flashLanes, setFlashLanes] = useState<Record<number, string>>({});
  const [pressedLanes, setPressedLanes] = useState<Record<number, boolean>>({});
  const [failReason, setFailReason] = useState('');

  const boardRef = useRef<HTMLDivElement | null>(null);
  const pvpRef = useRef(pvpAdapter);
  pvpRef.current = pvpAdapter;
  const onFinishRunRef = useRef(onFinishRun);
  onFinishRunRef.current = onFinishRun;

  const activeNoteCount = useMemo(() => getActiveTileCount(song, playMode), [playMode, song]);
  const approachBoost = useMemo(() => {
    let boost = MIN_APPROACH_BOOST;
    for (let i = 1; i < song.tiles.length; i += 1) {
      const previous = song.tiles[i - 1];
      const current = song.tiles[i];
      const interval = current.time - previous.time;
      if (interval <= 0) continue;
      const extraDistance = getTileHeight(previous, current) + MIN_APPROACH_GAP_PX - interval * BASE_SCROLL_SPEED;
      boost = Math.max(boost, extraDistance / approachCurve(interval));
    }
    return boost;
  }, [song.tiles]);
  const thresholds = useMemo(() => getMilestoneThresholds(activeNoteCount), [activeNoteCount]);
  const milestoneState = useMemo(
    () => evaluateMilestones(score, thresholds),
    [score, thresholds],
  );

  const waterHeightPx = Math.max(108, Math.min(156, Math.round(boardHeight * 0.235)));

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientHeight > 0) setBoardHeight(el.clientHeight);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const gameRef = useRef({
    phase: 'ready' as GamePhase,
    targetDuration: song.shortDurationSec + LEAD_IN_SEC,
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

  // Reset engine state whenever entering 'ready' or starting a fresh 'playing' session
  const prepareRunState = useCallback(() => {
    const maxTime = playMode === 'short' ? song.shortDurationSec : song.durationSec;
    const rawTiles = song.tiles.filter((t) => t.time <= maxTime - 0.8);
    const firstTileTime = rawTiles[0]?.time ?? 0;
    const timeShift = song.preserveIntro ? LEAD_IN_SEC : LEAD_IN_SEC - firstTileTime;

    const tiles: ActiveTile[] = rawTiles.map((tile, index) => ({
      ...tile,
      time: tile.time + timeShift,
      id: index + 1,
      computedHeight: getTileHeight(tile, rawTiles[index + 1]),
      hit: false,
      holding: false,
      missed: false,
      holdTicks: 0,
      holdProgress: 0,
      holdCompleted: false,
    }));

    const backing: BackingNote[] = song.backingNotes
      .filter((b) => b.time <= maxTime - 0.5 && b.time + timeShift >= 0)
      .map((b) => ({
        ...b,
        time: b.time + timeShift,
      }));

    gameRef.current = {
      phase,
      targetDuration: Math.max(LEAD_IN_SEC + 2, maxTime + timeShift),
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

    setScore(0);
    setCombo(0);
    setMaxCombo(0);
    setMisses(0);
    setCounts({ perfect: 0, great: 0, good: 0 });
    setCurrentTime(0);
    setFailReason('');
    setLatestFeedback(null);
    setRipples([]);
    setVisibleTiles([]);
  }, [phase, playMode, song]);

  useEffect(() => {
    if (phase === 'ready') {
      prepareRunState();
    } else if (phase === 'playing') {
      prepareRunState();
      gameRef.current.phase = 'playing';
      gameRef.current.startMs = performance.now();
    }
  }, [phase, prepareRunState]);

  const spawnFeedback = useCallback((text: string, lane: number, subText?: string) => {
    const id = Date.now() + Math.random();
    setLatestFeedback({ id, text, lane, subText });
    window.setTimeout(() => {
      setLatestFeedback((prev) => (prev?.id === id ? null : prev));
    }, 540);
  }, []);

  const spawnRipple = useCallback((lane: number, color: string) => {
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev.slice(-5), { id, lane, color }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 360);
  }, []);

  const flashLane = useCallback((lane: number, color: string) => {
    setFlashLanes((prev) => ({ ...prev, [lane]: color }));
    window.setTimeout(() => {
      setFlashLanes((prev) => {
        const next = { ...prev };
        delete next[lane];
        return next;
      });
    }, 150);
  }, []);

  const endRun = useCallback(
    (completed: boolean, reason = '') => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;
      st.phase = completed ? 'completed' : 'gameover';
      if (!completed) {
        synth.playFail();
      }
      setFailReason(reason);

      const finalEval = evaluateMilestones(st.score, thresholds);
      if (isPvpMatch) {
        pvpRef.current?.sendScoreUpdate(
          {
            score: st.score,
            combo: st.combo,
            misses: st.misses,
            status: completed ? 'finished' : 'eliminated',
          },
          true,
        );
      }

      onFinishRunRef.current({
        score: st.score,
        maxCombo: st.maxCombo,
        stars: finalEval.stars,
        crowns: finalEval.crowns,
        completed,
      });
    },
    [isPvpMatch, synth, thresholds],
  );

  const registerMiss = useCallback(
    (lane: number, reason: string) => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;
      st.misses += 1;
      st.combo = 0;
      setMisses(st.misses);
      setCombo(0);
      flashLane(lane, 'rgba(244, 63, 94, 0.35)');
      spawnFeedback('MISS', lane);

      if (st.misses >= MAX_MISSES) {
        endRun(false, reason);
      } else {
        synth.playFail();
        if (isPvpMatch) {
          pvpRef.current?.sendScoreUpdate(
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
    [endRun, flashLane, isPvpMatch, spawnFeedback, synth],
  );

  const triggerReadyStart = useCallback(() => {
    if (phase !== 'ready') return;
    synth.ensureReady();
    onStartFromReady();
  }, [onStartFromReady, phase, synth]);

  const handleLanePress = useCallback(
    (lane: number) => {
      setPressedLanes((prev) => ({ ...prev, [lane]: true }));
      if (phase === 'ready') {
        if (lane === 1) {
          triggerReadyStart();
        }
        return;
      }

      const st = gameRef.current;
      if (st.phase !== 'playing') return;

      const tNow = st.songTime;
      // Grace period right after tapping START so stray double-clicks don't penalize
      if (tNow < START_INPUT_GRACE_SEC) return;

      const nextExpected = st.tiles.find((t) => !t.hit && !t.missed);
      if (!nextExpected) {
        return;
      }

      const candidate =
        nextExpected.lane === lane &&
        tNow >= nextExpected.time - 1.15 &&
        tNow <= nextExpected.time + 0.34
          ? nextExpected
          : undefined;

      // Ignore stray/misclicked taps; misses are only counted when a note passes its deadline unhit
      if (!candidate) {
        return;
      }

      candidate.hit = true;
      candidate.holding = candidate.isHold;
      if (candidate.isHold) {
        st.heldLane = lane;
      }

      const leadMidi = candidate.midis[candidate.midis.length - 1] ?? candidate.midis[0];
      if (leadMidi !== undefined) {
        synth.playNote(
          leadMidi,
          candidate.isHold ? Math.max(0.45, candidate.duration) : Math.max(0.32, candidate.duration),
          candidate.vel,
          false,
        );
      }

      const delta = Math.abs(tNow - candidate.time);
      let pts = 1;
      let label = 'GOOD';
      if (delta <= 0.11) {
        pts = 3;
        label = 'PERFECT';
        st.perfect += 1;
      } else if (delta <= 0.24) {
        pts = 2;
        label = 'GREAT';
        st.great += 1;
      } else {
        st.good += 1;
      }

      st.combo += 1;
      st.maxCombo = Math.max(st.maxCombo, st.combo);
      const mult = 1 + Math.floor(st.combo / 25) * 0.5;
      st.score += Math.round(pts * mult);

      flashLane(lane, 'rgba(56, 189, 248, 0.22)');
      spawnRipple(lane, '#67e8f9');
      spawnFeedback(label, lane, st.combo >= 5 ? `${st.combo}x COMBO` : undefined);

      setScore(st.score);
      setCombo(st.combo);
      setMaxCombo(st.maxCombo);
      setCounts({ perfect: st.perfect, great: st.great, good: st.good });
      if (isPvpMatch) {
        pvpRef.current?.sendScoreUpdate({
          score: st.score,
          combo: st.combo,
          misses: st.misses,
          status: 'playing',
        });
      }
    },
    [flashLane, isPvpMatch, phase, spawnFeedback, spawnRipple, synth, triggerReadyStart],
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
  const triggerReadyStartRef = useRef(triggerReadyStart);
  triggerReadyStartRef.current = triggerReadyStart;
  const debugAutoPlayRef = useRef(debugAutoPlay);
  debugAutoPlayRef.current = debugAutoPlay;
  const autoTimersRef = useRef<number[]>([]);
  const autoHeldLaneRef = useRef<number | null>(null);

  useEffect(() => {
    if (!debugAutoPlay && autoHeldLaneRef.current !== null) {
      const laneToRelease = autoHeldLaneRef.current;
      autoHeldLaneRef.current = null;
      handleLaneReleaseRef.current(laneToRelease);
    }
  }, [debugAutoPlay]);

  useEffect(() => {
    if (phase !== 'playing') {
      for (const id of autoTimersRef.current) {
        window.clearTimeout(id);
      }
      autoTimersRef.current = [];
      autoHeldLaneRef.current = null;
    }
    return () => {
      for (const id of autoTimersRef.current) {
        window.clearTimeout(id);
      }
      autoTimersRef.current = [];
    };
  }, [phase]);

  // The configured lane keys can also start a run, alongside Space and Enter.
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'ready') return;
    const downKeys = new Map<string, number>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const key = normalizeLaneKey(e.key);
      const lane = laneKeys.indexOf(key);
      if (phase === 'ready' && (key === ' ' || key === 'Enter' || lane !== -1)) {
        e.preventDefault();
        if (!e.repeat) triggerReadyStartRef.current();
        return;
      }
      if (lane === -1) return;
      e.preventDefault();
      const physicalKey = e.code || key;
      if (!e.repeat && !downKeys.has(physicalKey)) {
        downKeys.set(physicalKey, lane);
        handleLanePressRef.current(lane);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const physicalKey = e.code || normalizeLaneKey(e.key);
      const lane = downKeys.get(physicalKey);
      if (lane === undefined) return;
      downKeys.delete(physicalKey);
      handleLaneReleaseRef.current(lane);
    };

    const releaseKeys = () => {
      for (const lane of downKeys.values()) handleLaneReleaseRef.current(lane);
      downKeys.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseKeys);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseKeys);
    };
  }, [laneKeys, phase]);

  // 60fps Game Loop
  useEffect(() => {
    if (phase !== 'playing') return;
    let rafId = 0;

    const tick = (now: number) => {
      const st = gameRef.current;
      if (st.phase !== 'playing') return;

      const tNow = (now - st.startMs) / 1000;
      st.songTime = tNow;
      setCurrentTime(Math.max(0, tNow - LEAD_IN_SEC));

      while (
        st.backingIndex < st.backing.length &&
        st.backing[st.backingIndex].time <= tNow
      ) {
        const bn = st.backing[st.backingIndex];
        synth.playNote(bn.midi, bn.duration, bn.vel, true);
        st.backingIndex += 1;
      }

      const curBoardHeight = boardRef.current?.clientHeight ?? 600;
      const curWaterHeight = Math.max(108, Math.min(156, Math.round(curBoardHeight * 0.235)));
      const curHitLineY = curBoardHeight - curWaterHeight;
      const nextVisible: Array<ActiveTile & { y: number; height: number }> = [];

      for (const tile of st.tiles) {
        if (
          debugAutoPlayRef.current &&
          !tile.hit &&
          !tile.missed &&
          tNow >= tile.time &&
          tNow <= tile.time + 0.34
        ) {
          handleLanePressRef.current(tile.lane);
          if (tile.isHold) {
            autoHeldLaneRef.current = tile.lane;
          } else {
            const releaseLane = tile.lane;
            const tid = window.setTimeout(() => {
              if (gameRef.current.phase === 'playing') {
                handleLaneReleaseRef.current(releaseLane);
              }
            }, 75);
            autoTimersRef.current.push(tid);
          }
        }

        const height = tile.computedHeight;
        const timeFromHit = tNow - tile.time;
        // Both note types share the approach curve so they cannot overtake each other.
        const extraTravel = timeFromHit < 0
          ? -approachBoost * approachCurve(-timeFromHit)
          : tile.isHold ? 0 : approachBoost * approachCurve(timeFromHit);
        const y = curHitLineY + HIT_CENTER_OFFSET + timeFromHit * BASE_SCROLL_SPEED + extraTravel;
        const top = y - height;

        if (tile.holding && st.heldLane === tile.lane) {
          tile.holdTicks += 1;
          // The liquid rises at the same speed the tile falls, keeping its crest at the hit target.
          const fillHeight = HOLD_START_RING_OFFSET + Math.max(0, tNow - tile.time) * BASE_SCROLL_SPEED;
          tile.holdProgress = Math.max(tile.holdProgress, Math.min(fillHeight, height - HOLD_CREST_RADIUS) / height);

          if (tile.holdTicks % 5 === 0) {
            st.score += 1;
            setScore(st.score);
            if (isPvpMatch) {
              pvpRef.current?.sendScoreUpdate({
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
            if (debugAutoPlayRef.current && autoHeldLaneRef.current === tile.lane) {
              autoHeldLaneRef.current = null;
              handleLaneReleaseRef.current(tile.lane);
            }
            st.score += 8;
            setScore(st.score);
            spawnRipple(tile.lane, '#22d3ee');
            spawnFeedback('PERFECT', tile.lane, 'FULL HOLD +8');
            if (isPvpMatch) {
              pvpRef.current?.sendScoreUpdate({
                score: st.score,
                combo: st.combo,
                misses: st.misses,
                status: 'playing',
              });
            }
          }
        }

        if (!tile.hit && !tile.missed && tNow > tile.time + 0.34) {
          tile.missed = true;
          registerMiss(tile.lane, 'Missed 3 tiles!');
          if (st.phase !== 'playing') return;
        }

        if (y >= -40 && top <= curBoardHeight + 40) {
          nextVisible.push({ ...tile, y, height });
        }
      }

      setVisibleTiles(nextVisible);

      if (tNow >= st.targetDuration) {
        endRun(true);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [approachBoost, endRun, isPvpMatch, phase, registerMiss, spawnFeedback, spawnRipple, synth]);

  const activeDuration = playMode === 'short' ? song.shortDurationSec : song.durationSec;

  return (
    <div ref={boardRef} className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Scenic Sky, Clouds, Lotus / Sunset & Water Horizon */}
      <StageBackdrop
        isReadyScreen={phase === 'ready'}
        stars={milestoneState.stars}
        crowns={milestoneState.crowns}
        waterHeightPx={waterHeightPx}
      />

      {/* Top HUD Overlay (Milestone Bar + Score + Judgment + Subtle Actions) */}
      <div className="relative z-20 pointer-events-none flex flex-col items-center">
        <MilestoneBar
          stars={milestoneState.stars}
          crowns={milestoneState.crowns}
          progressPct={milestoneState.progressPct}
        />

        {/* Compact top-left lives / top-right exit & mute */}
        <div className="w-full px-3 flex items-center justify-between text-[11px] pointer-events-auto">
          <m.div
            key={misses}
            animate={misses > 0 ? { x: [0, -5, 5, -3, 3, 0] } : undefined}
            transition={{ duration: 0.3 }}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/20 backdrop-blur-sm"
          >
            {Array.from({ length: MAX_MISSES }).map((_, idx) => (
              <span
                key={idx}
                className={
                  idx < MAX_MISSES - misses
                    ? 'text-rose-400 drop-shadow-[0_0_4px_rgba(244,63,94,0.8)]'
                    : 'text-white/30'
                }
              >
                ♥
              </span>
            ))}
            <span className="ml-1 text-[9.5px] font-bold text-white/85">
              {formatTime(currentTime)}/{formatTime(activeDuration)}
            </span>
          </m.div>

          <div className="flex items-center gap-1.5">
            {onToggleDebugAutoPlay && (
              <button
                type="button"
                title="Dev Debug: Auto-tick all notes"
                onClick={onToggleDebugAutoPlay}
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border backdrop-blur-sm transition-colors cursor-pointer ${
                  debugAutoPlay
                    ? 'bg-emerald-500/90 text-white border-emerald-200 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                    : 'bg-black/30 hover:bg-black/45 text-amber-300 border-amber-400/40'
                }`}
              >
                {debugAutoPlay ? 'AUTO ON' : 'DEBUG AUTO'}
              </button>
            )}
            <button
              type="button"
              title={volume > 0 ? 'Mute' : 'Unmute'}
              onClick={() => onChangeVolume(volume > 0 ? 0 : 0.9)}
              className="w-6 h-6 rounded-full bg-black/20 hover:bg-black/35 text-white flex items-center justify-center backdrop-blur-sm cursor-pointer"
            >
              <SpeakerIcon active={volume > 0} className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (isPvpMatch && gameRef.current.phase === 'playing') {
                  const { score, combo, misses } = gameRef.current;
                  pvpRef.current?.sendScoreUpdate({ score, combo, misses, status: 'eliminated' }, true);
                }
                onBackToLobby();
              }}
              className="px-2 py-0.5 rounded-full bg-black/25 hover:bg-black/45 text-white text-[10px] font-bold backdrop-blur-sm cursor-pointer"
            >
              Lobby
            </button>
          </div>
        </div>

        <div className="mt-1.5 flex min-w-28 flex-col items-center px-3.5 py-1.5 text-center tabular-nums">
          <div className="text-[30px] leading-none font-extrabold text-[#e9e2f5] sm:text-[34px]">
            {score}
          </div>

          <AnimatePresence mode="popLayout">
            {latestFeedback ? (
              <m.div
                key={latestFeedback.id}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="mt-1"
              >
                <div
                  className={`text-[21px] leading-none font-bold tracking-wide sm:text-[24px] ${
                    latestFeedback.text === 'MISS' ? 'text-[#f2acb9]' : 'mt-judgment-gradient'
                  }`}
                >
                  {latestFeedback.text}
                </div>
                {latestFeedback.subText && (
                  <div className="mt-0.5 text-xs leading-tight font-semibold text-[#d5cbe4]">
                    {latestFeedback.subText}
                  </div>
                )}
              </m.div>
            ) : (
              combo >= 3 && (
                <div key="combo" className="mt-1 text-sm leading-tight font-semibold text-[#d5cbe4]">
                  x{combo}
                </div>
              )
            )}
          </AnimatePresence>
        </div>

        {/* PvP Live Opponent Strip */}
        {isPvpMatch && pvpAdapter && (
          <>
            <div className="max-w-[90%] truncate text-[11px] font-semibold text-purple-100">
              {song.title}
            </div>
            <div className="mt-1 flex max-w-[95%] flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 rounded-xl border border-white/20 bg-black/35 px-2.5 py-1 text-[10px] text-white backdrop-blur-sm">
              {pvpAdapter.players.map((p, idx) => (
                <span key={p.peerId} className="flex items-center gap-1 font-bold">
                  <span className="text-amber-300">#{idx + 1}</span>
                  <span className="max-w-[65px] truncate">{p.username}</span>
                  <span className="text-cyan-300">{p.score}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      {/* 4-Lane Interactive Playfield */}
      <div className="absolute inset-0 z-10 grid grid-cols-4 touch-none">
        {[0, 1, 2, 3].map((lane) => {
          const laneTiles = visibleTiles.filter((t) => t.lane === lane);
          const isPressed = Boolean(pressedLanes[lane]);

          return (
            <div
              key={lane}
              onPointerDown={() => handleLanePress(lane)}
              onPointerUp={() => handleLaneRelease(lane)}
              onPointerCancel={() => handleLaneRelease(lane)}
              onPointerLeave={() => handleLaneRelease(lane)}
              className="relative h-full border-r last:border-r-0 border-white/25 cursor-pointer"
              style={{
                backgroundColor:
                  flashLanes[lane] ?? (isPressed ? 'rgba(255,255,255,0.1)' : 'transparent'),
                transition: 'background-color 110ms ease-out',
              }}
            >
              {/* Pre-Start Glossy Black START Tile in Lane 1 (Image 2) */}
              {phase === 'ready' && lane === 1 && (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    triggerReadyStart();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                  className="absolute left-[1px] right-[1px] bg-black hover:bg-neutral-900 active:scale-[0.98] text-white font-black text-[22px] tracking-wider flex items-center justify-center shadow-[0_6px_22px_rgba(0,0,0,0.45)] transition-transform cursor-pointer"
                  style={{
                    bottom: `${waterHeightPx + 4}px`,
                    height: '132px',
                  }}
                >
                  START
                </button>
              )}

              {/* Falling Tiles */}
              {laneTiles.map((tile) => {
                const position = {
                  transform: `translateY(${tile.y - tile.height}px)`,
                  height: tile.height,
                };
                const isActivelyHolding = tile.isHold && tile.holding;
                const isDoneTile = tile.hit && !isActivelyHolding;

                if (tile.isHold) {
                  const progressPct = tile.holdProgress * 100;
                  return (
                    <div
                      key={tile.id}
                      className="pointer-events-none absolute inset-x-1 top-0 overflow-hidden rounded-md"
                      style={position}
                    >
                      <div
                        className={`relative w-full h-full transition-opacity duration-150 ${
                          tile.missed
                            ? 'bg-rose-600/90 border border-rose-200'
                            : isDoneTile && !tile.holdCompleted
                              ? 'mt-hold-tile opacity-60'
                              : tile.holdCompleted
                                ? 'mt-hold-tile opacity-70'
                                : 'mt-hold-tile'
                        }`}
                      >
                        {/* Center thin vertical guide line + top dot */}
                        <div className="absolute left-1/2 -translate-x-1/2 top-4 bottom-8 w-[1.5px] bg-cyan-300/45" />
                        <div className="absolute left-1/2 -translate-x-1/2 top-4 w-1.5 h-1.5 rounded-full bg-cyan-300" />
                        <div className="absolute left-1/2 -translate-x-1/2 top-[48%] w-1.5 h-1.5 rounded-full bg-cyan-300" />

                        {/* Rising Cyan Curved Dome Liquid Fill (Image 1) — flattens flush when completed */}
                        {tile.holdProgress > 0 && (
                          <div
                            className={`absolute bottom-0 left-0 right-0 mt-hold-liquid ${
                              tile.holdCompleted ? 'mt-hold-liquid-complete' : ''
                            }`}
                            style={{ height: `${progressPct}%` }}
                          >
                            {isActivelyHolding && (
                              <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 w-7 h-7 rounded-full border-2 border-white/85 flex items-center justify-center shadow-[0_0_12px_rgba(255,255,255,0.95)]">
                                <div className="w-4 h-4 rounded-full border border-cyan-100/90 flex items-center justify-center">
                                  <div className="w-2 h-2 rounded-full bg-white" />
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Bottom start ring before hit */}
                        {!tile.hit && (
                          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full border-2 border-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.65)]" />
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={tile.id}
                    className="pointer-events-none absolute inset-x-1 top-0"
                    style={position}
                  >
                    <div
                      className={`w-full h-full rounded-md transition-[opacity,transform] duration-150 ${
                        tile.missed
                          ? 'bg-rose-600/90 border border-rose-200 shadow-[0_0_18px_rgba(244,63,94,0.7)]'
                          : isDoneTile
                            ? 'mt-tap-tile opacity-0 scale-95'
                            : 'mt-tap-tile'
                      }`}
                    />
                  </div>
                );
              })}

              {/* Hit Ripples at Horizon */}
              {ripples
                .filter((r) => r.lane === lane)
                .map((r) => (
                  <div
                    key={r.id}
                    className="pointer-events-none absolute left-1/2 w-14 h-14 rounded-full border-2 mt-ripple-expand"
                    style={{
                      bottom: `${waterHeightPx - 28}px`,
                      borderColor: r.color,
                    }}
                  />
                ))}

              {/* Subtle Key Hints in Water Zone */}
              <div className="pointer-events-none absolute bottom-3 inset-x-0 z-20 flex justify-center">
                <span
                  className={`w-8 h-8 rounded-full border flex items-center justify-center text-[11.5px] font-black transition-transform ${
                    isPressed
                      ? 'bg-white/40 border-white text-slate-900 scale-95 shadow-[0_0_12px_rgba(255,255,255,0.8)]'
                      : 'bg-white/15 border-white/35 text-white/90'
                  }`}
                >
                  {laneKeyLabel(laneKeys[lane])}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Post-Match Result Modal */}
      <AnimatePresence>
        {(phase === 'gameover' || phase === 'completed') && (
          <m.div
            key="result-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 z-30 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
          >
            <m.div
              key="result-card"
              initial={{ opacity: 0, scale: 0.88, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 10 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              className="w-full max-w-[340px] rounded-2xl mt-cosmic-bg border border-fuchsia-300/35 p-5 text-center space-y-3.5 shadow-2xl text-white"
            >
              <div>
                <div
                  className={`text-[11px] uppercase tracking-widest font-black ${
                    phase === 'completed' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {phase === 'completed' ? 'Track Completed!' : failReason || 'Game Over'}
                </div>
                <h3 className="text-[19px] font-black mt-1 truncate">{song.title}</h3>
                <p className="text-[11.5px] text-purple-200/75 truncate">{song.artist}</p>
              </div>

              {/* Stars & Crowns Earned */}
              <div className="flex justify-center items-center gap-2 py-1">
                {[1, 2, 3].map((idx) => (
                  <m.div
                    key={`s-${idx}`}
                    initial={{ scale: 0, rotate: -25 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{
                      type: 'spring',
                      stiffness: 420,
                      damping: 20,
                      delay: idx * 0.08,
                    }}
                  >
                    <StarIcon
                      filled={idx <= milestoneState.stars}
                      variant={idx <= milestoneState.stars ? 'gold' : 'dark'}
                      className="w-7 h-7"
                    />
                  </m.div>
                ))}
                {milestoneState.crowns > 0 &&
                  [1, 2, 3].map((idx) => (
                    <m.div
                      key={`c-${idx}`}
                      initial={{ scale: 0, rotate: -20 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{
                        type: 'spring',
                        stiffness: 420,
                        damping: 20,
                        delay: 0.24 + idx * 0.08,
                      }}
                    >
                      <CrownIcon
                        filled={idx <= milestoneState.crowns}
                        variant={idx <= milestoneState.crowns ? 'gold' : 'dark'}
                        className="w-7 h-7"
                      />
                    </m.div>
                  ))}
              </div>

            <div className="grid grid-cols-3 gap-2 bg-black/35 rounded-xl p-2.5 border border-white/10">
              <div>
                <div className="text-purple-200/60 text-[10px]">Score</div>
                <div className="text-[17px] font-black text-cyan-300">{score}</div>
              </div>
              <div>
                <div className="text-purple-200/60 text-[10px]">Best</div>
                <div className="text-[17px] font-black text-amber-300">
                  {Math.max(bestScore, score)}
                </div>
              </div>
              <div>
                <div className="text-purple-200/60 text-[10px]">Max Combo</div>
                <div className="text-[17px] font-black text-fuchsia-300">{maxCombo}x</div>
              </div>
            </div>

            <div className="flex justify-around text-[10.5px] text-purple-100/80 bg-white/5 rounded-lg py-2">
              <span>
                Perf: <strong className="text-cyan-300">{counts.perfect}</strong>
              </span>
              <span>
                Great: <strong className="text-fuchsia-300">{counts.great}</strong>
              </span>
              <span>
                Good: <strong className="text-sky-300">{counts.good}</strong>
              </span>
              <span>
                Miss: <strong className="text-rose-400">{misses}/{MAX_MISSES}</strong>
              </span>
            </div>

            {isPvpMatch && pvpAdapter && (
              <div className="bg-black/35 border border-purple-400/25 rounded-xl p-2.5 text-left space-y-1">
                <div className="text-[10px] uppercase tracking-wider font-black text-purple-300">
                  PvP Standings
                </div>
                {pvpAdapter.players.map((p, idx) => (
                  <div
                    key={p.peerId}
                    className="flex items-center justify-between text-[11.5px] px-2 py-1 rounded bg-white/5"
                  >
                    <span className="truncate font-semibold">
                      #{idx + 1} {p.username}
                      {p.peerId === pvpAdapter.myPeerId ? ' (You)' : ''}
                    </span>
                    <span className="font-bold text-cyan-300">{p.score}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={onBackToLobby}
                className="flex-1 py-2.5 rounded-xl mt-plum-cta hover:brightness-125 text-[12.5px] font-bold cursor-pointer"
              >
                Lobby
              </button>
              {!isPvpMatch && (
                <button
                  type="button"
                  onClick={onPlayAgain}
                  className="flex-1 py-2.5 rounded-xl mt-cyan-cta hover:brightness-110 text-[12.5px] font-black uppercase cursor-pointer"
                >
                  Play Again
                </button>
              )}
            </div>
          </m.div>
        </m.div>
      )}
      </AnimatePresence>
    </div>
  );
}
