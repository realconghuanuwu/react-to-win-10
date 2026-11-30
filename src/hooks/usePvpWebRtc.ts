import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractAxiosErrorMessage } from '../api/http';
import {
  buildRtcEventsUrl,
  createRtcRoom,
  joinRtcRoom,
  kickRtcPeer,
  leaveRtcRoom,
  listRtcRooms,
  sendRtcRelay,
  sendRtcSignal,
  type RtcPeerInfo,
  type RtcRoomVisibility,
} from '../api/rtcApi';
import type {
  PvpMatchStart,
  PvpPlayerState,
  PvpPlayerStatus,
  PvpRoomConfig,
} from '../modules/magic-tiles/types';

type DataChannelMessage =
  | {
      type: 'peer_ready';
      peerId: string;
    }
  | ({ type: 'room_config'; version?: number } & PvpRoomConfig)
  | ({ type: 'start_match'; round?: number; participantIds?: string[] } & PvpMatchStart)
  | {
      type: 'song_pick';
      songId: string;
      round: number;
    }
  | {
      type: 'score_update';
      peerId: string;
      score: number;
      combo: number;
      misses: number;
      status: PvpPlayerStatus;
      round?: number;
    }
  | {
      type: 'players_sync';
      players: PvpPlayerState[];
      version?: number;
      round?: number;
    };

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
};

interface UsePvpWebRtcOptions {
  username: string;
  songIds: ReadonlySet<string>;
  onMatchStart?: (config: PvpMatchStart) => void;
}

export function usePvpWebRtc({
  username,
  songIds,
  onMatchStart,
}: UsePvpWebRtcOptions) {
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [playersMap, setPlayersMap] = useState<Record<string, PvpPlayerState>>({});
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [roomConfig, setRoomConfig] = useState<PvpRoomConfig | null>(null);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const dcsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const relayPeersRef = useRef<Set<string>>(new Set());
  const fallbackTimersRef = useRef<Map<string, number>>(new Map());
  const sseRef = useRef<EventSource | null>(null);
  const roomRef = useRef<{ code: string | null; peerId: string | null; isHost: boolean; hostPeerId: string | null }>({
    code: null,
    peerId: null,
    isHost: false,
    hostPeerId: null,
  });
  const playersRef = useRef<Record<string, PvpPlayerState>>({});
  const configRef = useRef<PvpRoomConfig | null>(null);
  const configVersionRef = useRef(0);
  const roundRef = useRef(0);
  const syncVersionRef = useRef(0);
  const receivedStartRef = useRef(0);
  const lastBroadcastAtRef = useRef(0);

  const onMatchStartRef = useRef(onMatchStart);
  onMatchStartRef.current = onMatchStart;

  const updatePlayers = useCallback(
    (updater: (prev: Record<string, PvpPlayerState>) => Record<string, PvpPlayerState>) => {
      const next = updater(playersRef.current);
      playersRef.current = next;
      setPlayersMap(next);
    },
    [],
  );

  const sendToPeer = useCallback(async (targetPeerId: string, message: DataChannelMessage) => {
    const dc = dcsRef.current.get(targetPeerId);
    if (dc?.readyState === 'open') {
      dc.send(JSON.stringify(message));
      return;
    }
    const { code, peerId } = roomRef.current;
    if (code && peerId) {
      await sendRtcRelay(code, { fromPeerId: peerId, targetPeerId, message });
    }
  }, []);

  const sendToAllChannels = useCallback((msg: DataChannelMessage) => {
    const raw = JSON.stringify(msg);
    let needsRelay = false;
    for (const player of Object.values(playersRef.current)) {
      if (player.peerId === roomRef.current.peerId || !player.connected) continue;
      const dc = dcsRef.current.get(player.peerId);
      if (dc?.readyState === 'open') {
        dc.send(raw);
      } else {
        needsRelay = true;
      }
    }
    const { code, peerId } = roomRef.current;
    if (needsRelay && code && peerId) {
      void sendRtcRelay(code, { fromPeerId: peerId, message: msg }).catch(() => undefined);
    }
  }, []);

  const broadcastPlayersSync = useCallback(() => {
    if (!roomRef.current.isHost) return;
    sendToAllChannels({
      type: 'players_sync',
      players: Object.values(playersRef.current),
      version: ++syncVersionRef.current,
      round: roundRef.current,
    });
  }, [sendToAllChannels]);

  const cleanupConnections = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    for (const timer of fallbackTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    fallbackTimersRef.current.clear();
    relayPeersRef.current.clear();
    for (const dc of dcsRef.current.values()) {
      dc.close();
    }
    dcsRef.current.clear();
    for (const pc of pcsRef.current.values()) {
      pc.close();
    }
    pcsRef.current.clear();
    pendingIceRef.current.clear();
  }, []);

  const leaveRoom = useCallback(async () => {
    const { code, peerId } = roomRef.current;
    cleanupConnections();
    roomRef.current = { code: null, peerId: null, isHost: false, hostPeerId: null };
    setRoomCode(null);
    setMyPeerId(null);
    setIsHost(false);
    configRef.current = null;
    configVersionRef.current = 0;
    roundRef.current = 0;
    syncVersionRef.current = 0;
    receivedStartRef.current = 0;
    setRoomConfig(null);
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

  const acceptSongPick = useCallback((peerId: string, songId: string, round: number) => {
    const player = playersRef.current[peerId];
    if (!roomRef.current.isHost || configRef.current?.mode !== 'dynamic'
      || round !== roundRef.current || !songIds.has(songId)
      || !player?.connected || player.pickedSongId
      || Object.values(playersRef.current).some((entry) => entry.status === 'playing')) return;

    updatePlayers((prev) => ({ ...prev, [peerId]: { ...player, pickedSongId: songId } }));
    broadcastPlayersSync();
  }, [broadcastPlayersSync, songIds, updatePlayers]);

  const handleDataMessage = useCallback(
    (raw: string, fromPeerId: string) => {
      try {
        const msg = JSON.parse(raw) as DataChannelMessage;
        const fromHost = !roomRef.current.isHost && fromPeerId === roomRef.current.hostPeerId;
        if (msg.type === 'peer_ready') {
          const id = fromPeerId;
          if (id) {
            updatePlayers((prev) => {
              const target = prev[id];
              if (!target) return prev;
              return { ...prev, [id]: { ...target, connected: true } };
            });
            if (roomRef.current.isHost) {
              broadcastPlayersSync();
            }
          }
        } else if (msg.type === 'room_config' && fromHost) {
          if (msg.playMode !== 'short' && msg.playMode !== 'full') return;
          if (msg.version !== undefined) {
            if (msg.version <= configVersionRef.current) return;
            configVersionRef.current = msg.version;
          }
          const config: PvpRoomConfig = msg.mode === 'dynamic'
            ? { mode: 'dynamic', playMode: msg.playMode }
            : { mode: 'static', songId: msg.songId, playMode: msg.playMode };
          configRef.current = config;
          setRoomConfig(config);
        } else if (msg.type === 'song_pick') {
          acceptSongPick(fromPeerId, msg.songId, msg.round);
        } else if (msg.type === 'start_match' && fromHost) {
          if (!songIds.has(msg.songId) || (msg.playMode !== 'short' && msg.playMode !== 'full')) return;
          const peerId = roomRef.current.peerId;
          if (msg.participantIds && (!peerId || !msg.participantIds.includes(peerId))) return;
          if (msg.round !== undefined) {
            if (msg.round <= receivedStartRef.current || msg.round < roundRef.current) return;
            receivedStartRef.current = msg.round;
            roundRef.current = msg.round;
          }
          const drawSongIds = Array.isArray(msg.drawSongIds)
            ? msg.drawSongIds.filter((songId) => songIds.has(songId))
            : undefined;
          onMatchStartRef.current?.({ songId: msg.songId, playMode: msg.playMode, drawSongIds });
        } else if (msg.type === 'players_sync' && fromHost) {
          if (msg.round !== undefined && msg.round < roundRef.current) return;
          if (msg.version !== undefined) {
            if (msg.version <= syncVersionRef.current) return;
            syncVersionRef.current = msg.version;
          }
          if (msg.round !== undefined) roundRef.current = msg.round;
          updatePlayers(() => {
            const next: Record<string, PvpPlayerState> = {};
            for (const p of msg.players) {
              next[p.peerId] = p;
            }
            return next;
          });
        } else if (msg.type === 'score_update' && roomRef.current.isHost && msg.peerId === fromPeerId) {
          if (msg.round !== undefined && msg.round !== roundRef.current) return;
          updatePlayers((prev) => {
            const existing = prev[msg.peerId];
            if (!existing || existing.status !== 'playing') return prev;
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
    [acceptSongPick, broadcastPlayersSync, songIds, updatePlayers],
  );

  const wireDataChannel = useCallback(
    (remotePeerId: string, dc: RTCDataChannel) => {
      dcsRef.current.set(remotePeerId, dc);

      const handleOpen = () => {
        updatePlayers((prev) => {
          const target = prev[remotePeerId];
          if (!target) return prev;
          return {
            ...prev,
            [remotePeerId]: { ...target, connected: true },
          };
        });
        if (roomRef.current.peerId) {
          dc.send(
            JSON.stringify({
              type: 'peer_ready',
              peerId: roomRef.current.peerId,
            } satisfies DataChannelMessage),
          );
        }
        if (roomRef.current.isHost && configRef.current) {
          dc.send(
            JSON.stringify({
              type: 'room_config',
              version: configVersionRef.current,
              ...configRef.current,
            } satisfies DataChannelMessage),
          );
          broadcastPlayersSync();
        }
      };

      dc.onopen = handleOpen;
      dc.onmessage = (e) => {
        if (typeof e.data === 'string') {
          handleDataMessage(e.data, remotePeerId);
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
        if (roomRef.current.isHost) {
          broadcastPlayersSync();
        }
      };

      if (dc.readyState === 'open') {
        handleOpen();
      }
    },
    [broadcastPlayersSync, handleDataMessage, updatePlayers],
  );

  const activateRelayFallback = useCallback(
    (remotePeerId: string) => {
      if (relayPeersRef.current.has(remotePeerId)) return;
      relayPeersRef.current.add(remotePeerId);
      updatePlayers((prev) => {
        const target = prev[remotePeerId];
        if (!target) return prev;
        return {
          ...prev,
          [remotePeerId]: { ...target, connected: true },
        };
      });
      if (roomRef.current.isHost && configRef.current) {
        void sendToPeer(remotePeerId, {
          type: 'room_config',
          version: configVersionRef.current,
          ...configRef.current,
        }).catch(() => undefined);
        broadcastPlayersSync();
      }
    },
    [broadcastPlayersSync, sendToPeer, updatePlayers],
  );

  const createPeerConnection = useCallback(
    (remotePeerId: string, createOfferChannel: boolean) => {
      const existing = pcsRef.current.get(remotePeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_CONFIG);
      pcsRef.current.set(remotePeerId, pc);

      // Automatic relay fallback if P2P DataChannel doesn't open within 3.5s
      if (!fallbackTimersRef.current.has(remotePeerId)) {
        const timer = window.setTimeout(() => {
          const dc = dcsRef.current.get(remotePeerId);
          if (!dc || dc.readyState !== 'open') {
            activateRelayFallback(remotePeerId);
          }
        }, 3500);
        fallbackTimersRef.current.set(remotePeerId, timer);
      }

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

      pc.oniceconnectionstatechange = async () => {
        const iceState = pc.iceConnectionState;
        updatePlayers((prev) => {
          const target = prev[remotePeerId];
          if (!target) return prev;
          return { ...prev, [remotePeerId]: { ...target, iceState } };
        });

        if (iceState === 'failed' || iceState === 'disconnected') {
          activateRelayFallback(remotePeerId);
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
    [activateRelayFallback, updatePlayers, wireDataChannel],
  );

  const flushPendingIce = useCallback(async (remotePeerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(remotePeerId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(remotePeerId);
    for (const candidate of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
    }
  }, []);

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
            const dcOpen = dcsRef.current.get(p.peerId)?.readyState === 'open';
            next[p.peerId] = old
              ? { ...old, connected: old.connected || dcOpen || p.peerId === peerId }
              : {
                  peerId: p.peerId,
                  username: p.username,
                  isHost: p.isHost,
                  connected: p.peerId === peerId || dcOpen,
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
        pendingIceRef.current.delete(data.peerId);
        relayPeersRef.current.delete(data.peerId);
        window.clearTimeout(fallbackTimersRef.current.get(data.peerId));
        fallbackTimersRef.current.delete(data.peerId);
        syncPeerList(data.peers);
        broadcastPlayersSync();
      });

      es.addEventListener('room-closed', () => {
        setError('Host closed the room.');
        void leaveRoom();
      });

      es.addEventListener('kicked', (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as { reason?: string };
        void leaveRoom().then(() => {
          setError(data.reason || 'You were kicked by the host.');
        });
      });

      es.addEventListener('relay', (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as {
          fromPeerId: string;
          message: unknown;
        };
        if (data.fromPeerId) {
          relayPeersRef.current.add(data.fromPeerId);
          updatePlayers((prev) => {
            const target = prev[data.fromPeerId];
            if (!target || target.connected) return prev;
            return { ...prev, [data.fromPeerId]: { ...target, connected: true } };
          });
        }
        handleDataMessage(JSON.stringify(data.message), data.fromPeerId);
      });

      es.addEventListener('signal', async (ev) => {
        const data = JSON.parse((ev as MessageEvent).data) as {
          fromPeerId: string;
          type: 'offer' | 'answer' | 'ice';
          payload: unknown;
        };
        const pc = createPeerConnection(data.fromPeerId, false);
        if (data.type === 'offer') {
          await pc.setRemoteDescription(
            new RTCSessionDescription(data.payload as RTCSessionDescriptionInit),
          );
          await flushPendingIce(data.fromPeerId, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendRtcSignal(code, {
            fromPeerId: peerId,
            targetPeerId: data.fromPeerId,
            type: 'answer',
            payload: answer,
          });
        } else if (data.type === 'answer') {
          await pc.setRemoteDescription(
            new RTCSessionDescription(data.payload as RTCSessionDescriptionInit),
          );
          await flushPendingIce(data.fromPeerId, pc);
        } else if (data.type === 'ice') {
          const cand = data.payload as RTCIceCandidateInit;
          if (!pc.remoteDescription) {
            const list = pendingIceRef.current.get(data.fromPeerId) ?? [];
            list.push(cand);
            pendingIceRef.current.set(data.fromPeerId, list);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          }
        }
      });
    },
    [broadcastPlayersSync, createPeerConnection, flushPendingIce, handleDataMessage, leaveRoom, updatePlayers],
  );

  const createRoom = useCallback(
    async (initialConfig: PvpRoomConfig, visibility: RtcRoomVisibility = 'public') => {
      setIsConnecting(true);
      setError(null);
      try {
        await leaveRoom();
        const res = await createRtcRoom({ visibility, username });
        configRef.current = initialConfig;
        configVersionRef.current = 1;
        setRoomConfig(initialConfig);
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
        const res = await joinRtcRoom(code, { username });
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
    (config: PvpRoomConfig) => {
      if (!roomRef.current.isHost || config.mode !== configRef.current?.mode
        || Object.values(playersRef.current).some((player) => player.status === 'playing')) return;
      configRef.current = config;
      setRoomConfig(config);
      sendToAllChannels({ type: 'room_config', version: ++configVersionRef.current, ...config });
    },
    [sendToAllChannels],
  );

  const pickSong = useCallback((songId: string) => {
    const { peerId, isHost: host, hostPeerId } = roomRef.current;
    if (!peerId || !hostPeerId || configRef.current?.mode !== 'dynamic' || !songIds.has(songId)) return;
    setError(null);
    const round = roundRef.current;
    if (host) {
      acceptSongPick(peerId, songId, round);
    } else {
      void sendToPeer(hostPeerId, { type: 'song_pick', songId, round }).catch(() => {
        if (roomRef.current.peerId === peerId && roundRef.current === round) {
          setError('Could not send your song pick. Try again.');
        }
      });
    }
  }, [acceptSongPick, sendToPeer, songIds]);

  const startMatch = useCallback(
    () => {
      const room = configRef.current;
      const players = Object.values(playersRef.current);
      const connected = players.filter((player) => player.connected);
      if (!roomRef.current.isHost || !room || connected.length < 2
        || connected.some((player) => player.status === 'playing')) return;

      let songId: string;
      let drawSongIds: string[] | undefined;
      if (room.mode === 'dynamic') {
        drawSongIds = connected.flatMap((player) => player.pickedSongId ? [player.pickedSongId] : []);
        if (connected.length !== players.length || drawSongIds.length !== connected.length) return;
        songId = drawSongIds[Math.floor(Math.random() * drawSongIds.length)]!;
      } else {
        songId = room.songId;
      }
      if (!songIds.has(songId)) return;

      const config = { songId, playMode: room.playMode, drawSongIds };
      const round = ++roundRef.current;
      updatePlayers((prev) => {
        const next: Record<string, PvpPlayerState> = {};
        for (const [id, p] of Object.entries(prev)) {
          next[id] = {
            ...p,
            score: 0,
            combo: 0,
            misses: 0,
            pickedSongId: undefined,
            status: p.connected ? 'playing' : 'disconnected',
          };
        }
        return next;
      });
      broadcastPlayersSync();
      sendToAllChannels({
        type: 'start_match',
        round,
        participantIds: connected.map((player) => player.peerId),
        ...config,
      });
      onMatchStartRef.current?.(config);
    },
    [broadcastPlayersSync, sendToAllChannels, songIds, updatePlayers],
  );

  const sendScoreUpdate = useCallback(
    (
      payload: { score: number; combo: number; misses: number; status: PvpPlayerStatus },
      force = false,
    ) => {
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
      } else if (roomRef.current.hostPeerId) {
        void sendToPeer(roomRef.current.hostPeerId, {
          type: 'score_update',
          peerId,
          round: roundRef.current,
          ...payload,
        }).catch(() => undefined);
      }
    },
    [broadcastPlayersSync, sendToPeer, updatePlayers],
  );

  const kickPlayer = useCallback(async (targetPeerId: string) => {
    const { code, peerId, isHost: host } = roomRef.current;
    if (!code || !peerId || !host) return;
    try {
      await kickRtcPeer(code, peerId, targetPeerId);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Failed to kick player'));
    }
  }, []);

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
    roomConfig,
    clearError: () => setError(null),
    createRoom,
    joinRoom,
    leaveRoom,
    kickPlayer,
    listRooms: listRtcRooms,
    broadcastConfig,
    pickSong,
    startMatch,
    sendScoreUpdate,
  };
}
