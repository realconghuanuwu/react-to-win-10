import { useMemo, useState } from 'react';
import { usePvpWebRtc } from '../../hooks/usePvpWebRtc';
import {
  MagicTilesGame,
  type MagicTilesPvpAdapter,
  type PvpMatchConfig,
} from '../../modules/magic-tiles';
import { useAuthStore } from '../../store/useAuthStore';

const GUEST_NAME_STORAGE_KEY = 'win10_pvp_guest_name';

export function MagicTilesApp() {
  const authUser = useAuthStore((s) => s.user);
  const isGuest = authUser?.userType === 'guest';
  const [guestName, setGuestName] = useState<string>(() => {
    if (typeof window === 'undefined') return 'Guest';
    return window.localStorage.getItem(GUEST_NAME_STORAGE_KEY) || '';
  });
  const playerName = (isGuest && guestName.trim()) ? guestName.trim() : authUser?.username || 'Player';

  const handleUpdateGuestName = (nextName: string) => {
    const trimmed = nextName.trim().slice(0, 24);
    setGuestName(trimmed);
    if (typeof window !== 'undefined') {
      if (trimmed) {
        window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, trimmed);
      } else {
        window.localStorage.removeItem(GUEST_NAME_STORAGE_KEY);
      }
    }
  };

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
      username: playerName,
      isGuest,
      onUpdateUsername: handleUpdateGuestName,
      incomingConfig,
      incomingMatchStart,
      clearError: pvp.clearError,
      createRoom: pvp.createRoom,
      joinRoom: pvp.joinRoom,
      leaveRoom: pvp.leaveRoom,
      kickPlayer: pvp.kickPlayer,
      listRooms: pvp.listRooms,
      broadcastConfig: pvp.broadcastConfig,
      startMatch: pvp.startMatch,
      sendScoreUpdate: pvp.sendScoreUpdate,
    }),
    [incomingConfig, incomingMatchStart, isGuest, playerName, pvp],
  );

  return (
    <MagicTilesGame
      player={{ username: playerName }}
      pvpAdapter={pvpAdapter}
      samplesBaseUrl="/assets/piano-mp3"
      storageKeyPrefix="win10_magic_tiles_v3"
      autoPreviewOnOpen
      allowDebugMode={authUser?.userType === 'sadmin'}
    />
  );
}
