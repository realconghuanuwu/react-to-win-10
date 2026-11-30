import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LazyMotion, domAnimation, m } from 'motion/react';
import { MidiPianoSynth } from './audio/MidiPianoSynth';
import { GameplayStage } from './components/GameplayStage';
import { HomeNavIcon, LeaderboardNavIcon, ProfileNavIcon } from './components/Icons';
import { LeaderboardView } from './components/LeaderboardView';
import { LobbyView } from './components/LobbyView';
import { ProfileView } from './components/ProfileView';
import { PvpOverlay } from './components/PvpOverlay';
import { DEFAULT_MAGIC_TILES_SELECTED_SONG, DEFAULT_MAGIC_TILES_SONGS } from './songs/defaultSongs';
import { createLocalStorageAdapter } from './storage/localStorageAdapter';
import type {
  GamePhase,
  LobbyTab,
  MagicTilesGameProps,
  MagicTilesSong,
  PlayMode,
  PlayerProfileStats,
} from './types';
import './styles/magicTiles.css';

const FRAME_STARS = [
  { x: '6%', y: '14%', size: 2.5, delay: '0.2s' },
  { x: '18%', y: '6%', size: 2, delay: '1.1s' },
  { x: '82%', y: '8%', size: 2.5, delay: '0.6s' },
  { x: '93%', y: '22%', size: 2, delay: '1.7s' },
  { x: '7%', y: '76%', size: 2, delay: '0.9s' },
  { x: '91%', y: '72%', size: 2.5, delay: '1.4s' },
] as const;

export function MagicTilesGame({
  songs: customSongs,
  player,
  pvpAdapter,
  storageAdapter: customStorageAdapter,
  storageKeyPrefix = 'magic_tiles_v1',
  samplesBaseUrl = '/assets/piano-mp3',
  className = '',
  autoPreviewOnOpen = false,
  allowDebugMode = false,
  onMatchFinish,
}: MagicTilesGameProps) {
  const songs = useMemo(
    () => (customSongs && customSongs.length > 0 ? customSongs : DEFAULT_MAGIC_TILES_SONGS),
    [customSongs],
  );

  const storage = useMemo(
    () => customStorageAdapter ?? createLocalStorageAdapter(songs, storageKeyPrefix),
    [customStorageAdapter, songs, storageKeyPrefix],
  );

  const synthRef = useRef<MidiPianoSynth | null>(null);
  if (!synthRef.current) {
    synthRef.current = new MidiPianoSynth(samplesBaseUrl);
  }

  useEffect(() => {
    synthRef.current?.setSamplesBaseUrl(samplesBaseUrl);
  }, [samplesBaseUrl]);

  const [lobbyTab, setLobbyTab] = useState<LobbyTab>('home');
  const [phase, setPhase] = useState<GamePhase>('menu');
  const [selectedSong, setSelectedSong] = useState<MagicTilesSong>(() =>
    songs === DEFAULT_MAGIC_TILES_SONGS ? DEFAULT_MAGIC_TILES_SELECTED_SONG : songs[0],
  );
  const initialSong = useRef(selectedSong);
  const [playMode, setPlayMode] = useState<PlayMode>('short');
  const [stats, setStats] = useState<PlayerProfileStats>(() => storage.loadStats());
  const [volume, setVolume] = useState<number>(() => storage.loadVolume());
  const [previewingSongId, setPreviewingSongId] = useState<string | null>(null);
  const [loadingSongId, setLoadingSongId] = useState<string | null>(null);
  const [sampleProgress, setSampleProgress] = useState<{ loaded: number; total: number } | null>(
    null,
  );
  const [isPvpOpen, setIsPvpOpen] = useState(false);
  const [isPvpMatch, setIsPvpMatch] = useState(false);
  const [debugAutoPlay, setDebugAutoPlay] = useState(false);

  const isDevLocalhost =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);

  const canUseDebugMode = isDevLocalhost || allowDebugMode;

  const handleToggleDebugAutoPlay = useCallback(() => {
    if (!canUseDebugMode) return;
    setDebugAutoPlay((prev) => !prev);
  }, [canUseDebugMode]);

  const username = player?.username || 'Player';

  useEffect(() => {
    synthRef.current?.setVolume(volume);
    storage.saveVolume(volume);
  }, [storage, volume]);

  useEffect(() => {
    return () => {
      synthRef.current?.stopPreview();
    };
  }, []);

  const stopPreview = useCallback(() => {
    synthRef.current?.stopPreview();
    setPreviewingSongId(null);
  }, []);

  const startPreview = useCallback((song: MagicTilesSong) => {
    setPreviewingSongId(song.id);
    void synthRef.current?.previewSong(song, () => {
      setPreviewingSongId((current) => (current === song.id ? null : current));
    });
  }, []);

  useEffect(() => {
    if (autoPreviewOnOpen) startPreview(initialSong.current);
  }, [autoPreviewOnOpen, startPreview]);

  const resumePreviewAudio = () => {
    if (previewingSongId) synthRef.current?.ensureReady();
  };

  const prepareAndEnterStage = useCallback(
    async (song: MagicTilesSong, mode: PlayMode, pvpFlag: boolean) => {
      stopPreview();
      setSelectedSong(song);
      setPlayMode(mode);
      setIsPvpMatch(pvpFlag);
      setLoadingSongId(song.id);

      try {
        if (synthRef.current) {
          await synthRef.current.preloadSongSamples(song, (loaded, total) => {
            setSampleProgress(loaded < total ? { loaded, total } : null);
          });
        }
      } finally {
        setSampleProgress(null);
        setLoadingSongId(null);
      }

      setIsPvpOpen(false);
      // Solo starts at Image 2 READY ("START") tile screen; PvP starts synchronized immediately
      setPhase(pvpFlag ? 'playing' : 'ready');
    },
    [stopPreview],
  );

  // React to incoming PvP config updates from Host
  useEffect(() => {
    const incoming = pvpAdapter?.incomingConfig;
    if (!incoming) return;
    const found = songs.find((s) => s.id === incoming.config.songId);
    if (found) setSelectedSong(found);
    setPlayMode(incoming.config.playMode);
  }, [pvpAdapter?.incomingConfig, songs]);

  // React to incoming PvP match start
  useEffect(() => {
    const incoming = pvpAdapter?.incomingMatchStart;
    if (!incoming) return;
    const found = songs.find((s) => s.id === incoming.config.songId) ?? songs[0];
    void prepareAndEnterStage(found, incoming.config.playMode, true);
  }, [pvpAdapter?.incomingMatchStart, prepareAndEnterStage, songs]);

  const handleSelectSong = useCallback(
    (song: MagicTilesSong) => {
      setSelectedSong(song);
      if (previewingSongId !== song.id) {
        startPreview(song);
      }
      if (pvpAdapter?.roomCode && pvpAdapter.isHost) {
        pvpAdapter.broadcastConfig({ songId: song.id, playMode });
      }
    },
    [playMode, previewingSongId, pvpAdapter, startPreview],
  );

  const handleChangePlayMode = useCallback(
    (mode: PlayMode) => {
      setPlayMode(mode);
      if (pvpAdapter?.roomCode && pvpAdapter.isHost) {
        pvpAdapter.broadcastConfig({ songId: selectedSong.id, playMode: mode });
      }
    },
    [pvpAdapter, selectedSong.id],
  );

  const handleFinishRun = useCallback(
    (result: {
      score: number;
      maxCombo: number;
      stars: number;
      crowns: number;
      completed: boolean;
    }) => {
      const updated = storage.saveMatchResult({
        song: selectedSong,
        mode: playMode,
        score: result.score,
        maxCombo: result.maxCombo,
        starsEarned: result.stars,
        crownsEarned: result.crowns,
      });
      setStats(updated);
      setPhase(result.completed ? 'completed' : 'gameover');
      onMatchFinish?.({
        songId: selectedSong.id,
        mode: playMode,
        score: result.score,
        stars: result.stars,
        crowns: result.crowns,
        completed: result.completed,
      });
    },
    [onMatchFinish, playMode, selectedSong, storage],
  );

  const leaderboardEntries = useMemo(
    () => storage.getLeaderboard(stats),
    [stats, storage],
  );

  const activeSongBest = useMemo(() => {
    const rec = stats.records[selectedSong.id];
    if (!rec) return 0;
    return playMode === 'short' ? rec.shortBest : rec.fullBest;
  }, [playMode, selectedSong.id, stats.records]);

  return (
    <LazyMotion features={domAnimation}>
      <div
        className={`mt-root flex-1 min-h-0 h-full w-full flex items-center justify-center bg-[#060214] sm:p-2.5 overflow-hidden relative ${className}`}
        onClickCapture={resumePreviewAudio}
        onKeyDownCapture={resumePreviewAudio}
      >
      {/* Ambient Outer Backdrop Glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            'radial-gradient(circle at 50% 25%, rgba(168,85,247,0.28), transparent 55%), radial-gradient(circle at 50% 85%, rgba(34,211,238,0.22), transparent 55%)',
        }}
      />

      {/* Mobile 9:16 Stage Frame matching all 3 screenshots */}
      <div className="relative w-full max-w-[430px] h-full max-h-[820px] sm:rounded-[18px] sm:border-[2px] border-white/85 shadow-[0_0_42px_rgba(168,85,247,0.38)] overflow-hidden flex flex-col mt-cosmic-bg">
        {/* Subtle Twinkling Stars inside Frame */}
        {phase === 'menu' &&
          FRAME_STARS.map((st, idx) => (
            <span
              key={idx}
              className="pointer-events-none absolute rounded-full bg-white mt-star z-0"
              style={{
                left: st.x,
                top: st.y,
                width: `${st.size}px`,
                height: `${st.size}px`,
                animationDelay: st.delay,
              }}
            />
          ))}

        {/* Sample Preload Progress Banner */}
        {sampleProgress && (
          <div className="relative z-30 bg-purple-950/90 border-b border-fuchsia-400/35 px-3 py-1.5 text-center text-[11px] font-bold text-cyan-300">
            Loading piano samples ({sampleProgress.loaded}/{sampleProgress.total})...
          </div>
        )}

        {phase === 'menu' ? (
          <>
            <AnimatePresence mode="wait">
              {lobbyTab === 'home' && (
                <m.div
                  key="home"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="flex-1 min-h-0 flex flex-col"
                >
                  <LobbyView
                    songs={songs}
                    selectedSong={selectedSong}
                    playMode={playMode}
                    stats={stats}
                    username={username}
                    avatarUrl={player?.avatarUrl}
                    loadingSongId={loadingSongId}
                    pvpAdapter={pvpAdapter}
                    debugAutoPlay={canUseDebugMode ? debugAutoPlay : false}
                    onToggleDebugAutoPlay={canUseDebugMode ? handleToggleDebugAutoPlay : undefined}
                    onSelectSong={handleSelectSong}
                    onChangePlayMode={handleChangePlayMode}
                    onPlaySong={(song) => void prepareAndEnterStage(song, playMode, false)}
                    onOpenPvp={() => {
                      stopPreview();
                      setIsPvpOpen(true);
                    }}
                  />
                </m.div>
              )}

              {lobbyTab === 'profile' && (
                <m.div
                  key="profile"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="flex-1 min-h-0 flex flex-col"
                >
                  <ProfileView
                    username={username}
                    avatarUrl={player?.avatarUrl}
                    stats={stats}
                    volume={volume}
                    onChangeVolume={setVolume}
                  />
                </m.div>
              )}

              {lobbyTab === 'leaderboard' && (
                <m.div
                  key="leaderboard"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="flex-1 min-h-0 flex flex-col"
                >
                  <LeaderboardView
                    entries={leaderboardEntries}
                    onPlaySongId={(songId) => {
                      const found = songs.find((s) => s.id === songId);
                      if (found) {
                        void prepareAndEnterStage(found, playMode, false);
                      }
                    }}
                  />
                </m.div>
              )}
            </AnimatePresence>

            {/* Bottom 3-Tab Navigation Bar matching Image 3 */}
            <nav
              aria-label="Magic Tiles Navigation"
              className="relative z-20 grid grid-cols-3 h-[58px] bg-[#1a0732] border-t border-purple-400/30 shrink-0"
            >
              {(
                [
                  { id: 'home', label: 'Home', Icon: HomeNavIcon },
                  { id: 'profile', label: 'Profile', Icon: ProfileNavIcon },
                  { id: 'leaderboard', label: 'Leaderboard', Icon: LeaderboardNavIcon },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = lobbyTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      if (id !== 'home') {
                        stopPreview();
                      }
                      setLobbyTab(id);
                    }}
                    className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                      active ? 'text-white' : 'text-purple-300/65 hover:text-purple-100'
                    }`}
                  >
                    {active && (
                      <m.div
                        layoutId="mt-bottom-nav-indicator"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 mt-bottom-nav-active"
                      />
                    )}
                    <Icon className="relative z-10 w-5 h-5" />
                    <span className="relative z-10 text-[10.5px] font-extrabold tracking-wide">
                      {label}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* PvP Battle Overlay */}
            <PvpOverlay
              open={isPvpOpen}
              pvpAdapter={pvpAdapter}
              selectedSong={selectedSong}
              playMode={playMode}
              isLoadingSamples={loadingSongId !== null}
              onClose={() => setIsPvpOpen(false)}
            />
          </>
        ) : (
          <GameplayStage
            song={selectedSong}
            playMode={playMode}
            phase={phase}
            isPvpMatch={isPvpMatch}
            pvpAdapter={pvpAdapter}
            synth={synthRef.current}
            bestScore={activeSongBest}
            volume={volume}
            debugAutoPlay={canUseDebugMode ? debugAutoPlay : false}
            onToggleDebugAutoPlay={canUseDebugMode ? handleToggleDebugAutoPlay : undefined}
            onChangeVolume={setVolume}
            onStartFromReady={() => setPhase('playing')}
            onFinishRun={handleFinishRun}
            onPlayAgain={() => void prepareAndEnterStage(selectedSong, playMode, false)}
            onBackToLobby={() => {
              setIsPvpMatch(false);
              setPhase('menu');
            }}
          />
        )}
      </div>
    </div>
    </LazyMotion>
  );
}
