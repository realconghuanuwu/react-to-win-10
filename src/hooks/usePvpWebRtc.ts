import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractAxiosErrorMessage } from '../api/http';
import {
  buildRtcEventsUrl,
  createRtcRoom,
  joinRtcRoom,
  leaveRtcRoom,
  sendRtcSignal,
  type RtcPeerInfo,
} from '../api/rtcApi';

export type PvpPlayerStatus = 'lobby' | 'playing' | 'eliminated' | 'finished' | 'disconnected';

export interface PvpPlayerState {
  peerId: string;
  username: string;
  isHost: boolean;
  connected: boolean;
  score: number;
  combo: number;
  misses: number;
  status: PvpPlayerStatus;
}

export interface PvpMatchConfig {
  songId: string;
  playMode: 'short' | 'full';
}

type DataChannelMessage =
  | {
      type: 'room_config';
      songId: string;
      playMode: 'short' | 'full';
    }
  | {
      type: 'start_match';
      songId: string;
      playMode: 'short' | 'full';
    }
  | {
      type: 'score_update';
      peerId: string;
      score: number;
      combo: number;
      misses: number;
      status: PvpPlayerStatus;
    }
  | {
      type: 'players_sync';
      players: PvpPlayerState[];
    };

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

interface UsePvpWebRtcOptions {
  username: string;
  onRemoteConfig?: (config: PvpMatchConfig) => void;
  onMatchStart?: (config: PvpMatchConfig) => void;
}

export function usePvpWebRtc({
  username,
  onRemoteConfig,
  onMatchStart,
}: UsePvpWebRtcOptions) {
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [playersMap, setPlayersMap] = useState<Record<string, PvpPlayerState>>({});
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const dcsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const sseRef = useRef<EventSource | null>(null);
  const roomRef = useRef<{ code: string | null; peerId: string | null; isHost: boolean; hostPeerId: string | null }>({
    code: null,
    peerId: null,
    isHost: false,
    hostPeerId: null,
  });
  const playersRef = useRef<Record<string, PvpPlayerState>>({});
  const configRef = useRef<PvpMatchConfig>({ songId: 'compared-child-tuyu', playMode: 'short' });
  const lastBroadcastAtRef = useRef(0);

  const onRemoteConfigRef = useRef(onRemoteConfig);
  onRemoteConfigRef.current = onRemoteConfig;
  const onMatchStartRef = useRef(onMatchStart);
  onMatchStartRef.current = onMatchStart;

  const updatePlayers = useCallback(
    (updater: (prev: Record<string, PvpPlayerState>) => Record<string, PvpPlayerState>) => {
      setPlayersMap((prev) => {
        const next = updater(prev);
        playersRef.current = next;
        return next;
      });
    },
    [],
  );

  const sendToAllChannels = useCallback((msg: DataChannelMessage) => {
    const raw = JSON.stringify(msg);
    for (const dc of dcsRef.current.values()) {
      if (dc.readyState === 'open') {
        dc.send(raw);
      }
    }
  }, []);

  const broadcastPlayersSync = useCallback(() => {
    if (!roomRef.current.isHost) return;
    sendToAllChannels({
      type: 'players_sync',
      players: Object.values(playersRef.current),
    });
  }, [sendToAllChannels]);

  const cleanupConnections = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    for (const dc of dcsRef.current.values()) {
      dc.close();
    }
    dcsRef.current.clear();
    for (const pc of pcsRef.current.values()) {
      pc.close();
    }
    pcsRef.current.clear();
  }, []);

  const leaveRoom = useCallback(async () => {
    const { code, peerId } = roomRef.current;
    cleanupConnections();
    roomRef.current = { code: null, peerId: null, isHost: false, hostPeerId: null };
    setRoomCode(null);
    setMyPeerId(null);
    setIsHost(false);
    updatePlayers(() => ({}));
    if (code && peerId) {
      await leaveRtcRoom(code, peerId).catch(() => undefined);
    }
  }, [cleanupConnections, updatePlayers]);

  useEffect(() => {
    return () => {
      cleanupConnections();
    };
  }, [cleanupConnections]);

  const handleDataMessage = useCallback(
    (raw: string) => {
      try {
        const msg = JSON.parse(raw) as DataChannelMessage;
        if (msg.type === 'room_config') {
          configRef.current = { songId: msg.songId, playMode: msg.playMode };
          onRemoteConfigRef.current?.({ songId: msg.songId, playMode: msg.playMode });
        } else if (msg.type === 'start_match') {
          onMatchStartRef.current?.({ songId: msg.songId, playMode: msg.playMode });
        } else if (msg.type === 'players_sync') {
          updatePlayers(() => {
            const next: Record<string, PvpPlayerState> = {};
            for (const p of msg.players) {
              next[p.peerId] = p;
            }
            return next;
          });
        } else if (msg.type === 'score_update') {
          updatePlayers((prev) => {
            const existing = prev[msg.peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [msg.peerId]: {
                ...existing,
                score: msg.score,
                combo: msg.combo,
                misses: msg.misses,
                status: msg.status,
              },
            };
          });
          if (roomRef.current.isHost) {
            broadcastPlayersSync();
          }
        }
      } catch {
        // Ignore malformed packets
      }
    },
    [broadcastPlayersSync, updatePlayers],
  );

  const wireDataChannel = useCallback(
    (remotePeerId: string, dc: RTCDataChannel) => {
      dcsRef.current.set(remotePeerId, dc);
      dc.onopen = () => {
        updatePlayers((prev) => {
          const target = prev[remotePeerId];
          if (!target) return prev;
          return {
            ...prev,
            [remotePeerId]: { ...target, connected: true },
          };
        });
        if (roomRef.current.isHost) {
          dc.send(
            JSON.stringify({
              type: 'room_config',
              songId: configRef.current.songId,
              playMode: configRef.current.playMode,
            } satisfies DataChannelMessage),
          );
          broadcastPlayersSync();
        }
      };
      dc.onmessage = (e) => {
        if (typeof e.data === 'string') {
          handleDataMessage(e.data);
        }
      };
      dc.onclose = () => {
        dcsRef.current.delete(remotePeerId);
        updatePlayers((prev) => {
          const target = prev[remotePeerId];
          if (!target) return prev;
          return {
            ...prev,
            [remotePeerId]: { ...target, connected: false, status: 'disconnected' },
          };
        });
      };
    },
    [broadcastPlayersSync, handleDataMessage, updatePlayers],
  );

  const createPeerConnection = useCallback(
    (remotePeerId: string, createOfferChannel: boolean) => {
      const existing = pcsRef.current.get(remotePeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_CONFIG);
      pcsRef.current.set(remotePeerId, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && roomRef.current.code && roomRef.current.peerId) {
          void sendRtcSignal(roomRef.current.code, {
            fromPeerId: roomRef.current.peerId,
            targetPeerId: remotePeerId,
            type: 'ice',
            payload: ev.candidate.toJSON(),
          }).catch(() => undefined);
        }
      };

      pc.ondatachannel = (ev) => {
        wireDataChannel(remotePeerId, ev.channel);
      };

      if (createOfferChannel) {
        const dc = pc.createDataChannel('pvp', { ordered: true });
        wireDataChannel(remotePeerId, dc);
      }

      return pc;
    },
    [wireDataChannel],
  );

  const openSse = useCallback(
    (code: string, peerId: string) => {
      sseRef.current?.close();
      const es = new EventSource(buildRtcEventsUrl(code, peerId));
      sseRef.current = es;

      const syncPeerList = (peers: RtcPeerInfo[]) => {
        updatePlayers((prev) => {
          const next: Record<string, PvpPlayerState> = {};
          for (const p of peers) {
            const old = prev[p.peerId];
            next[p.peerId] = old ?? {
              peerId: p.peerId,
              username: p.username,
              isHost: p.isHost,
              connected: p.peerId === peerId,
              score: 0,
              combo: 0,
              misses: 0,
              status: 'lobby',
            };
          }
          return next;
        });
      };

      es.addEventListener('connected', (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as { peers: RtcPeerInfo[] };
        syncPeerList(data.peers);
      });

      es.addEventListener('peer-joined', async (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as {
          peerId: string;
          peers: RtcPeerInfo[];
        };
        syncPeerList(data.peers);
        if (roomRef.current.isHost && data.peerId !== peerId) {
          const pc = createPeerConnection(data.peerId, true);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendRtcSignal(code, {
            fromPeerId: peerId,
            targetPeerId: data.peerId,
            type: 'offer',
            payload: offer,
          });
        }
      });

      es.addEventListener('peer-left', (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as {
          peerId: string;
          peers: RtcPeerInfo[];
        };
        pcsRef.current.get(data.peerId)?.close();
        pcsRef.current.delete(data.peerId);
        dcsRef.current.delete(data.peerId);
        syncPeerList(data.peers);
      });

      es.addEventListener('room-closed', () => {
        setError('Host closed the room.');
        void leaveRoom();
      });

      es.addEventListener('signal', async (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as {
          fromPeerId: string;
          type: 'offer' | 'answer' | 'ice';
          payload: unknown;
        };
        const pc = createPeerConnection(data.fromPeerId, false);
        if (data.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendRtcSignal(code, {
            fromPeerId: peerId,
            targetPeerId: data.fromPeerId,
            type: 'answer',
            payload: answer,
          });
        } else if (data.type === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload as RTCSessionDescriptionInit));
        } else if (data.type === 'ice') {
          await pc.addIceCandidate(new RTCIceCandidate(data.payload as RTCIceCandidateInit)).catch(() => undefined);
        }
      });
    },
    [createPeerConnection, leaveRoom, updatePlayers],
  );

  const createRoom = useCallback(
    async (initialConfig: PvpMatchConfig) => {
      setIsConnecting(true);
      setError(null);
      try {
        await leaveRoom();
        configRef.current = initialConfig;
        const res = await createRtcRoom();
        roomRef.current = {
          code: res.roomCode,
          peerId: res.peerId,
          isHost: true,
          hostPeerId: res.hostPeerId,
        };
        setRoomCode(res.roomCode);
        setMyPeerId(res.peerId);
        setIsHost(true);
        updatePlayers(() => ({
          [res.peerId]: {
            peerId: res.peerId,
            username,
            isHost: true,
            connected: true,
            score: 0,
            combo: 0,
            misses: 0,
            status: 'lobby',
          },
        }));
        openSse(res.roomCode, res.peerId);
      } catch (err) {
        setError(await extractAxiosErrorMessage(err, 'Failed to create room'));
      } finally {
        setIsConnecting(false);
      }
    },
    [leaveRoom, openSse, updatePlayers, username],
  );

  const joinRoom = useCallback(
    async (codeInput: string) => {
      const code = codeInput.trim().toUpperCase();
      if (!code) {
        setError('Please enter a room code');
        return;
      }
      setIsConnecting(true);
      setError(null);
      try {
        await leaveRoom();
        const res = await joinRtcRoom(code);
        roomRef.current = {
          code: res.roomCode,
          peerId: res.peerId,
          isHost: false,
          hostPeerId: res.hostPeerId,
        };
        setRoomCode(res.roomCode);
        setMyPeerId(res.peerId);
        setIsHost(false);
        updatePlayers(() => {
          const next: Record<string, PvpPlayerState> = {};
          for (const p of res.peers) {
            next[p.peerId] = {
              peerId: p.peerId,
              username: p.username,
              isHost: p.isHost,
              connected: p.peerId === res.peerId,
              score: 0,
              combo: 0,
              misses: 0,
              status: 'lobby',
            };
          }
          return next;
        });
        openSse(res.roomCode, res.peerId);
      } catch (err) {
        setError(await extractAxiosErrorMessage(err, 'Failed to join room'));
      } finally {
        setIsConnecting(false);
      }
    },
    [leaveRoom, openSse, updatePlayers],
  );

  const broadcastConfig = useCallback(
    (config: PvpMatchConfig) => {
      configRef.current = config;
      if (roomRef.current.isHost) {
        sendToAllChannels({
          type: 'room_config',
          songId: config.songId,
          playMode: config.playMode,
        });
      }
    },
    [sendToAllChannels],
  );

  const startMatch = useCallback(
    (config: PvpMatchConfig) => {
      if (!roomRef.current.isHost) return;
      configRef.current = config;
      updatePlayers((prev) => {
        const next: Record<string, PvpPlayerState> = {};
        for (const [id, p] of Object.entries(prev)) {
          next[id] = {
            ...p,
            score: 0,
            combo: 0,
            misses: 0,
            status: p.connected ? 'playing' : 'disconnected',
          };
        }
        return next;
      });
      broadcastPlayersSync();
      sendToAllChannels({
        type: 'start_match',
        songId: config.songId,
        playMode: config.playMode,
      });
      onMatchStartRef.current?.(config);
    },
    [broadcastPlayersSync, sendToAllChannels, updatePlayers],
  );

  const sendScoreUpdate = useCallback(
    (payload: { score: number; combo: number; misses: number; status: PvpPlayerStatus }, force = false) => {
      const peerId = roomRef.current.peerId;
      if (!peerId) return;

      updatePlayers((prev) => {
        const me = prev[peerId];
        if (!me) return prev;
        return {
          ...prev,
          [peerId]: {
            ...me,
            ...payload,
          },
        };
      });

      const now = performance.now();
      if (!force && now - lastBroadcastAtRef.current < 60) {
        return;
      }
      lastBroadcastAtRef.current = now;

      if (roomRef.current.isHost) {
        broadcastPlayersSync();
      } else {
        sendToAllChannels({
          type: 'score_update',
          peerId,
          ...payload,
        });
      }
    },
    [broadcastPlayersSync, sendToAllChannels, updatePlayers],
  );

  const players = useMemo(() => {
    return Object.values(playersMap).sort((a, b) => b.score - a.score);
  }, [playersMap]);

  return {
    roomCode,
    myPeerId,
    isHost,
    players,
    error,
    isConnecting,
    clearError: () => setError(null),
    createRoom,
    joinRoom,
    leaveRoom,
    broadcastConfig,
    startMatch,
    sendScoreUpdate,
  };
}
