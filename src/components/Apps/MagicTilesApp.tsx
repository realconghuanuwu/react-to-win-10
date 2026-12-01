import { useMemo, useState } from 'react';
import { usePvpWebRtc } from '../../hooks/usePvpWebRtc';
import { useAccountImage } from '../../hooks/useAccountImage';
import {
  DEFAULT_MAGIC_TILES_SONGS,
  MagicTilesGame,
  type MagicTilesPvpAdapter,
  type PvpMatchStart,
} from '../../modules/magic-tiles';
import { addPianoResult } from '../../modules/magic-tiles/storage/localStorageAdapter';
import { useAuthStore } from '../../store/useAuthStore';
import { queuePianoRun, setPianoVolume, useAccountProgress } from '../../store/useAccountProgress';
import { useDesktopStore } from '../../store/useDesktopStore';
import { getDesktopAppVolume } from '../../utils/desktopAppVolume';
import { PianoPlayHistory } from './PianoPlayHistory';
import { PianoPlayerLeaderboard } from './PianoPlayerLeaderboard';

const pvpSongIds = new Set(DEFAULT_MAGIC_TILES_SONGS.map((song) => song.id));

export function MagicTilesApp() {
  const { data: avatarUrl } = useAccountImage('avatar');
  const authUser = useAuthStore((s) => s.user);
  const outputVolume = useDesktopStore((state) => getDesktopAppVolume(state, 'magic-tiles'));
  const playerName = authUser?.username || 'Player';
  const confirmedStats = useAccountProgress((state) => state.piano);
  const pendingRuns = useAccountProgress((state) => state.pendingRuns);
  const stats = useMemo(() => pendingRuns.reduce(addPianoResult, confirmedStats), [confirmedStats, pendingRuns]);
  const volume = useAccountProgress((state) => state.pianoVolume);

  const [incomingMatchStart, setIncomingMatchStart] = useState<{
    config: PvpMatchStart;
    nonce: number;
  } | null>(null);

  const pvp = usePvpWebRtc({
    username: playerName,
    songIds: pvpSongIds,
    onMatchStart: (config) => {
      setIncomingMatchStart((prev) => ({ config, nonce: (prev?.nonce ?? 0) + 1 }));
    },
  });

  const pvpAdapter: MagicTilesPvpAdapter = useMemo(
    () => ({
      roomCode: pvp.roomCode,
      myPeerId: pvp.myPeerId,
      isHost: pvp.isHost,
      players: pvp.players,
      error: pvp.error,
      isConnecting: pvp.isConnecting,
      username: playerName,
      roomConfig: pvp.roomConfig,
      incomingMatchStart,
      clearError: pvp.clearError,
      createRoom: pvp.createRoom,
      joinRoom: pvp.joinRoom,
      leaveRoom: pvp.leaveRoom,
      kickPlayer: pvp.kickPlayer,
      listRooms: pvp.listRooms,
      broadcastConfig: pvp.broadcastConfig,
      pickSong: pvp.pickSong,
      startMatch: pvp.startMatch,
      sendScoreUpdate: pvp.sendScoreUpdate,
    }),
    [incomingMatchStart, playerName, pvp],
  );

  return (
    <MagicTilesGame
      player={{ username: playerName, avatarUrl: avatarUrl ?? undefined }}
      pvpAdapter={pvpAdapter}
      samplesBaseUrl="/assets/piano-mp3"
      progress={{
        stats,
        volume,
        onChangeVolume: setPianoVolume,
        profileContent: <PianoPlayHistory />,
        leaderboardContent: authUser ? <PianoPlayerLeaderboard viewerId={authUser.id} /> : undefined,
      }}
      onMatchFinish={queuePianoRun}
      outputVolume={outputVolume}
      autoPreviewOnOpen
      allowDebugMode={authUser?.userType === 'sadmin'}
    />
  );
}
