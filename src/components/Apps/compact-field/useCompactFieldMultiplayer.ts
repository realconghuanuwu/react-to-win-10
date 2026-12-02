import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';
import {
  buildRtcEventsUrl, createRtcRoom, joinRtcRoom, kickRtcPeer, leaveRtcRoom, listRtcRooms,
  openCompactFieldGameSocket, updateRtcPeerTeam, updateRtcRoomStatus,
  type CompactFieldTeam, type RtcPeerInfo, type RtcRoomResponse, type RtcRoomStatus, type RtcRoomVisibility,
} from '../../../api/rtcApi';
import { extractAxiosErrorMessage } from '../../../api/http';
import type {
  FullSyncPacket, HitEventPacket, MatchResetPacket, RemoteClientInput, ShotFiredPacket,
  SlotReplacedPacket, TreeKnockPacket, WorldStatePacket,
} from './multiplayerTypes';

type GameMessage = FullSyncPacket | HitEventPacket | MatchResetPacket | ShotFiredPacket
  | SlotReplacedPacket | TreeKnockPacket | WorldStatePacket | { type: 'ping'; id: string }
  | { type: 'pings_sync'; source?: 'game'; pings: Record<string, number> };

interface Callbacks {
  onMatchStarted: (snapshot: FullSyncPacket, myPeerId: string, team: CompactFieldTeam) => void;
  onFullSync: (snapshot: FullSyncPacket) => void;
  onWorldState: (snapshot: WorldStatePacket) => void;
  onHitEvent: (packet: HitEventPacket) => void;
  onShotFired: (packet: ShotFiredPacket) => void;
  onSlotReplaced: (packet: SlotReplacedPacket) => void;
  onTreeKnock: (packet: TreeKnockPacket) => void;
  onRoomExited: () => void;
}

export function useCompactFieldMultiplayer(callbacks: Callbacks) {
  const handlers = useRef(callbacks);
  handlers.current = callbacks;
  const [room, setRoom] = useState<RtcRoomResponse | null>(null);
  const roomRef = useRef<RtcRoomResponse | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const requestEpoch = useRef(0);
  const [pings, setPings] = useState<Record<string, number>>({});
  const [roomStatus, setRoomStatus] = useState<RtcRoomStatus>('lobby');
  const [peers, setPeers] = useState<RtcPeerInfo[]>([]);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gameConnection, setGameConnection] = useState<'idle' | 'connecting' | 'connected'>('idle');

  const roomCode = room?.roomCode ?? null;
  const myPeerId = room?.peerId ?? null;
  const myPing = myPeerId ? pings[myPeerId] ?? 0 : 0;

  async function leaveRoom(notifyServer = true) {
    const activeRoom = roomRef.current;
    roomRef.current = null;
    requestEpoch.current++;
    eventSourceRef.current?.close();
    socketRef.current?.close();
    setRoom(null);
    setPeers([]);
    setRoomStatus('lobby');
    setGameConnection('idle');
    setPings({});
    setIsConnecting(false);
    if (activeRoom && notifyServer) await leaveRtcRoom(activeRoom.roomCode, activeRoom.peerId).catch(() => undefined);
  }

  useEffect(() => () => {
    const activeRoom = roomRef.current;
    roomRef.current = null;
    requestEpoch.current++;
    eventSourceRef.current?.close();
    socketRef.current?.close();
    if (activeRoom) void leaveRtcRoom(activeRoom.roomCode, activeRoom.peerId).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!roomCode || !myPeerId) return;
    const es = new EventSource(buildRtcEventsUrl(roomCode, myPeerId));
    eventSourceRef.current = es;
    const updateLobby = (event: MessageEvent<string>) => {
      if (eventSourceRef.current !== es || roomRef.current?.peerId !== myPeerId) return;
      const data = JSON.parse(event.data) as { peers?: RtcPeerInfo[]; status?: RtcRoomStatus };
      if (data.peers) setPeers(data.peers);
      if (data.status) setRoomStatus(data.status);
    };
    for (const name of ['connected', 'peers-updated', 'peer-joined', 'peer-left', 'host-changed', 'room-status']) {
      es.addEventListener(name, updateLobby);
    }
    const exit = (event: MessageEvent<string>) => {
      if (eventSourceRef.current !== es || roomRef.current?.peerId !== myPeerId) return;
      const data = JSON.parse(event.data) as { reason?: string };
      void leaveRoom(false);
      setError(data.reason ?? 'The room was closed.');
      handlers.current.onRoomExited();
    };
    es.addEventListener('room-closed', exit);
    es.addEventListener('kicked', exit);
    return () => {
      es.close();
      if (eventSourceRef.current === es) eventSourceRef.current = null;
    };
  }, [roomCode, myPeerId]);

  useEffect(() => {
    if (!roomCode || !myPeerId || roomStatus !== 'playing') return;
    let disposed = false;
    let started = false;
    let retry: number | undefined;
    let pingTimeout: number | undefined;
    let connectTimer: number | undefined;
    let attempt = 0;
    const stopTimers = () => {
      window.clearTimeout(pingTimeout);
      window.clearTimeout(connectTimer);
    };

    const retryConnection = () => {
      if (disposed || roomRef.current?.peerId !== myPeerId) return;
      setGameConnection('connecting');
      setPings({});
      const delay = Math.min(5000, 500 * 2 ** Math.min(attempt++, 4));
      retry = window.setTimeout(() => void connect(), delay);
    };

    async function connect() {
      setGameConnection('connecting');
      let socket: WebSocket;
      try {
        socket = await openCompactFieldGameSocket(roomCode!, myPeerId!);
      } catch (err) {
        const message = await extractAxiosErrorMessage(err, 'Could not connect to the match server.');
        if (disposed || roomRef.current?.peerId !== myPeerId) return;
        setError(message);
        if (isAxiosError(err) && (err.response?.status === 401 || err.response?.status === 404)) {
          void leaveRoom();
          handlers.current.onRoomExited();
          return;
        }
        retryConnection();
        return;
      }
      if (disposed || roomRef.current?.peerId !== myPeerId) {
        socket.close();
        return;
      }
      socketRef.current = socket;
      connectTimer = window.setTimeout(() => {
        setError('The match server did not respond.');
        socket.close();
      }, 8000);
      socket.onmessage = (event: MessageEvent<string>) => {
        if (disposed || socketRef.current !== socket || roomRef.current?.peerId !== myPeerId) return;
        let message: GameMessage;
        try { message = JSON.parse(event.data) as GameMessage; } catch { return; }
        const cb = handlers.current;
        switch (message.type) {
          case 'full_sync': {
            window.clearTimeout(connectTimer);
            attempt = 0;
            setError(null);
            setGameConnection('connected');
            if (!started) {
              const team = message.slots.find((slot) => slot.peerId === myPeerId)?.faction;
              if (!team) return;
              started = true;
              cb.onMatchStarted(message, myPeerId, team);
            } else {
              cb.onFullSync(message);
            }
            break;
          }
          case 'match_reset': cb.onFullSync(message.fullSync); break;
          case 'world_state': cb.onWorldState(message); break;
          case 'hit_event': cb.onHitEvent(message); break;
          case 'shot_fired': cb.onShotFired(message); break;
          case 'slot_replaced': cb.onSlotReplaced(message); break;
          case 'tree_knock': cb.onTreeKnock(message); break;
          case 'ping':
            if (typeof message.id === 'string' && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'pong', id: message.id }));
              window.clearTimeout(pingTimeout);
              pingTimeout = window.setTimeout(() => setPings({}), 6500);
            }
            break;
          case 'pings_sync':
            if (message.source === 'game') setPings(message.pings);
            break;
        }
      };
      socket.onclose = (event) => {
        if (socketRef.current !== socket) return;
        socketRef.current = null;
        stopTimers();
        if (disposed || roomRef.current?.peerId !== myPeerId) return;
        if (event.code >= 4001 && event.code <= 4004) {
          void leaveRoom(false);
          setError(event.code === 4001 ? 'Your connection was replaced.' : 'You left the room or the room was closed.');
          handlers.current.onRoomExited();
          return;
        }
        setError('Lost connection to the match server. Reconnecting…');
        retryConnection();
      };
    }

    void connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      stopTimers();
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    };
  }, [roomCode, myPeerId, roomStatus]);

  async function enterRoom(request: () => Promise<RtcRoomResponse>, fallback: string) {
    await leaveRoom();
    const epoch = ++requestEpoch.current;
    setIsConnecting(true);
    setError(null);
    try {
      const result = await request();
      if (epoch !== requestEpoch.current) {
        void leaveRtcRoom(result.roomCode, result.peerId).catch(() => undefined);
        return null;
      }
      roomRef.current = result;
      setRoom(result);
      setPeers(result.peers);
      setRoomStatus(result.status ?? 'lobby');
      return result;
    } catch (err) {
      const message = await extractAxiosErrorMessage(err, fallback);
      if (epoch === requestEpoch.current) setError(message);
      return null;
    } finally {
      if (epoch === requestEpoch.current) setIsConnecting(false);
    }
  }

  async function switchTeam(team: CompactFieldTeam) {
    const activeRoom = roomRef.current;
    if (!activeRoom || roomStatus !== 'lobby') return;
    try {
      const result = await updateRtcPeerTeam(activeRoom.roomCode, activeRoom.peerId, team);
      if (roomRef.current === activeRoom) setPeers(result.peers);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Could not switch teams.'));
    }
  }

  async function startMatch() {
    if (!roomCode || !myPeerId || roomStatus !== 'lobby') return;
    try {
      setError(null);
      await updateRtcRoomStatus(roomCode, myPeerId, 'playing');
      if (roomRef.current?.peerId === myPeerId) setRoomStatus('playing');
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Could not start the match.'));
    }
  }

  async function kickPlayer(targetPeerId: string) {
    if (!roomCode || !myPeerId) return;
    try {
      await kickRtcPeer(roomCode, myPeerId, targetPeerId);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Could not kick the player.'));
    }
  }

  function sendClientInput(input: RemoteClientInput) {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 4096) {
      socket.send(JSON.stringify({ type: 'client_input', input }));
    }
  }

  function resetMatch() {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'match_reset' }));
  }

  function requestSync() {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'sync' }));
  }

  const me = peers.find((peer) => peer.peerId === myPeerId);
  return {
    roomCode, roomName: room?.roomName ?? '', visibility: room?.visibility ?? 'public' as RtcRoomVisibility,
    roomStatus, myPeerId, isHost: me?.isHost ?? false, myTeam: me?.team ?? 'soviet' as CompactFieldTeam,
    peers, connectedMap: Object.fromEntries(peers.map((peer) => [peer.peerId, true])),
    myPing, pings, gameConnection, isConnecting, error,
    listRooms: listCompactFieldRooms,
    createRoom: (opts: { roomName?: string; visibility: RtcRoomVisibility; team: CompactFieldTeam }) =>
      enterRoom(() => createRtcRoom({ ...opts, appId: 'compact-field' }), 'Could not create the room.'),
    joinRoom: (code: string, team: CompactFieldTeam) =>
      enterRoom(() => joinRtcRoom(code, { team }), 'Could not join the room.'),
    leaveRoom: () => leaveRoom(), switchTeam, kickPlayer, startMatch, sendClientInput, resetMatch, requestSync,
  };
}

const listCompactFieldRooms = () => listRtcRooms('compact-field');
