import { useMemo, useState } from 'react';
import { usePvpWebRtc } from '../../hooks/usePvpWebRtc';
import {
  MagicTilesGame,
  type MagicTilesPvpAdapter,
  type PvpMatchConfig,
} from '../../modules/magic-tiles';
import { useAuthStore } from '../../store/useAuthStore';

export function MagicTilesApp() {
  const authUser = useAuthStore((s) => s.user);
  const playerName = authUser?.username || 'Player';

  const [incomingConfig, setIncomingConfig] = useState<{
    config: PvpMatchConfig;
    nonce: number;
  } | null>(null);
  const [incomingMatchStart, setIncomingMatchStart] = useState<{
    config: PvpMatchConfig;
    nonce: number;
  } | null>(null);

  const pvp = usePvpWebRtc({
    username: playerName,
    onRemoteConfig: (config) => {
      setIncomingConfig((prev) => ({ config, nonce: (prev?.nonce ?? 0) + 1 }));
    },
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
      incomingConfig,
      incomingMatchStart,
      clearError: pvp.clearError,
      createRoom: pvp.createRoom,
      joinRoom: pvp.joinRoom,
      leaveRoom: pvp.leaveRoom,
      broadcastConfig: pvp.broadcastConfig,
      startMatch: pvp.startMatch,
      sendScoreUpdate: pvp.sendScoreUpdate,
    }),
    [incomingConfig, incomingMatchStart, pvp],
  );

  return (
    <MagicTilesGame
      player={{ username: playerName }}
      pvpAdapter={pvpAdapter}
      samplesBaseUrl="/assets/piano-mp3"
      storageKeyPrefix="win10_magic_tiles_v3"
      allowDebugMode={authUser?.userType === 'sadmin'}
    />
  );
}
