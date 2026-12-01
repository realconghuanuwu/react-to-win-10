import { useMemo, useState } from 'react';
import { usePvpWebRtc } from '../../hooks/usePvpWebRtc';
import {
  DEFAULT_MAGIC_TILES_SONGS,
  MagicTilesGame,
  type MagicTilesPvpAdapter,
  type PvpMatchStart,
} from '../../modules/magic-tiles';
import { useAuthStore } from '../../store/useAuthStore';
import { useDesktopStore } from '../../store/useDesktopStore';
import { getDesktopAppVolume } from '../../utils/desktopAppVolume';

const GUEST_NAME_STORAGE_KEY = 'win10_pvp_guest_name';
const pvpSongIds = new Set(DEFAULT_MAGIC_TILES_SONGS.map((song) => song.id));

export function MagicTilesApp() {
  const authUser = useAuthStore((s) => s.user);
  const outputVolume = useDesktopStore((state) => getDesktopAppVolume(state, 'magic-tiles'));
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
      isGuest,
      onUpdateUsername: handleUpdateGuestName,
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
    [incomingMatchStart, isGuest, playerName, pvp],
  );

  return (
    <MagicTilesGame
      player={{ username: playerName }}
      pvpAdapter={pvpAdapter}
      samplesBaseUrl="/assets/piano-mp3"
      storageKeyPrefix="win10_magic_tiles_v3"
      outputVolume={outputVolume}
      autoPreviewOnOpen
      allowDebugMode={authUser?.userType === 'sadmin'}
    />
  );
}
