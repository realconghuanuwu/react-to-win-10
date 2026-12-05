import { useEffect, useRef, useState } from 'react';
import {
  buildRtcEventsUrl,
  createRtcRoom,
  joinRtcRoom,
  kickRtcPeer,
  leaveRtcRoom,
  listRtcRooms,
  sendRtcRelay,
  sendRtcSignal,
  transferRtcHost,
  updateRtcPeerTeam,
  updateRtcRoomStatus,
  type CompactFieldTeam,
  type RtcPeerInfo,
  type RtcRoomResponse,
  type RtcRoomStatus,
  type RtcRoomVisibility,
} from '../../../api/rtcApi';
import { extractAxiosErrorMessage } from '../../../api/http';
import type {
  ChatMessagePacket,
  FullSyncPacket,
  HitEventPacket,
  MatchResetPacket,
  RemoteClientInput,
  ShotFiredPacket,
  SlotReplacedPacket,
  TreeKnockPacket,
  WorldStatePacket,
} from './multiplayerTypes';
import type { TankId } from './tankActor';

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

type GameMessage =
  | ChatMessagePacket
  | FullSyncPacket
  | HitEventPacket
  | MatchResetPacket
  | ShotFiredPacket
  | SlotReplacedPacket
  | TreeKnockPacket
  | WorldStatePacket
  | { type: 'chat_send'; channel: 'team' | 'all'; text: string }
  | { type: 'client_input'; input: RemoteClientInput }
  | { type: 'sync_request'; team: CompactFieldTeam; username: string; tankId?: TankId }
  | { type: 'tank_select'; tankId: TankId }
  | { type: 'match_reset' }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'pings_sync'; source?: 'game'; pings: Record<string, number> };

export type PeerConnectionKind = 'direct' | 'relay';

interface Callbacks {
  onHostMatchStart: (
    myPeerId: string,
    team: CompactFieldTeam,
    peers: RtcPeerInfo[],
    peerTanks: ReadonlyMap<string, TankId>,
  ) => void;
  onMatchStarted: (snapshot: FullSyncPacket, myPeerId: string, team: CompactFieldTeam) => void;
  onFullSync: (snapshot: FullSyncPacket) => void;
  onWorldState: (snapshot: WorldStatePacket) => void;
  onHitEvent: (packet: HitEventPacket) => void;
  onShotFired: (packet: ShotFiredPacket) => void;
  onSlotReplaced: (packet: SlotReplacedPacket) => void;
  onTreeKnock: (packet: TreeKnockPacket) => void;
  onChatMessage?: (packet: ChatMessagePacket) => void;
  onClientInput: (peerId: string, input: RemoteClientInput) => void;
  onClientSyncRequest: (peerId: string, username: string, team: CompactFieldTeam, prefersPuma?: boolean, tankId?: TankId) => void;
  onClientLeft: (peerId: string) => void;
  onHostResetRequest: () => void;
  onPromotedToHost: (newHostPeerId: string, activePeerIds: ReadonlySet<string>) => void;
  onRoomExited: () => void;
}

export function useCompactFieldMultiplayer(callbacks: Callbacks) {
  const handlers = useRef(callbacks);
  handlers.current = callbacks;

  const [room, setRoom] = useState<RtcRoomResponse | null>(null);
  const roomRef = useRef<RtcRoomResponse | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const requestEpoch = useRef(0);

  const [pings, setPings] = useState<Record<string, number>>({});
  const pingsRef = useRef<Record<string, number>>({});
  const [connectionTypes, setConnectionTypes] = useState<Record<string, PeerConnectionKind>>({});
  const [connectedMap, setConnectedMap] = useState<Record<string, boolean>>({});
  const [roomStatus, setRoomStatus] = useState<RtcRoomStatus>('lobby');
  const roomStatusRef = useRef<RtcRoomStatus>('lobby');
  const [peers, setPeers] = useState<RtcPeerInfo[]>([]);
  const peersRef = useRef<RtcPeerInfo[]>([]);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gameConnection, setGameConnection] = useState<'idle' | 'connecting' | 'connected'>('idle');

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const reliableRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const unreliableRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const relayPeersRef = useRef<Set<string>>(new Set());
  const fallbackTimersRef = useRef<Map<string, number>>(new Map());
  const lastRelaySendRef = useRef<Map<string, number>>(new Map());
  const clientMatchStartedRef = useRef(false);
  const chatSeqRef = useRef(1);
  const lastPeerChatAtRef = useRef<Map<string, number>>(new Map());
  const peerTanksRef = useRef<Map<string, TankId>>(new Map());
  const localTankIdRef = useRef<TankId>('t34');

  const roomCode = room?.roomCode ?? null;
  const myPeerId = room?.peerId ?? null;
  const me = peers.find((peer) => peer.peerId === myPeerId);
  const hostPeerId = peers.find((peer) => peer.isHost)?.peerId ?? room?.hostPeerId ?? null;
  const isHost = Boolean(myPeerId && hostPeerId === myPeerId);
  const myTeam: CompactFieldTeam = me?.team ?? 'soviet';
  const myPing = myPeerId ? pings[myPeerId] ?? 0 : 0;
  const roomTeamSize = room?.teamSize ?? (room?.maxPlayers ? Math.max(1, Math.floor(room.maxPlayers / 2)) : 5);

  function closePeer(remotePeerId: string) {
    window.clearTimeout(fallbackTimersRef.current.get(remotePeerId));
    fallbackTimersRef.current.delete(remotePeerId);
    relayPeersRef.current.delete(remotePeerId);
    lastRelaySendRef.current.delete(remotePeerId);
    reliableRef.current.delete(remotePeerId);
    unreliableRef.current.delete(remotePeerId);
    pendingIceRef.current.delete(remotePeerId);
    const pc = pcsRef.current.get(remotePeerId);
    if (pc) {
      pcsRef.current.delete(remotePeerId);
      pc.close();
    }
    setConnectedMap((prev) => {
      if (!(remotePeerId in prev)) return prev;
      const next = { ...prev };
      delete next[remotePeerId];
      return next;
    });
    setConnectionTypes((prev) => {
      if (!(remotePeerId in prev)) return prev;
      const next = { ...prev };
      delete next[remotePeerId];
      return next;
    });
  }

  function closeAllPeers() {
    for (const timer of fallbackTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    fallbackTimersRef.current.clear();
    relayPeersRef.current.clear();
    lastRelaySendRef.current.clear();
    for (const id of Array.from(pcsRef.current.keys())) {
      closePeer(id);
    }
    pingsRef.current = {};
    setPings({});
    setConnectedMap({});
    setConnectionTypes({});
  }

  async function inspectConnectionType(remotePeerId: string, pc: RTCPeerConnection) {
    try {
      const stats = await pc.getStats();
      let selectedPair: RTCStats | undefined;
      const candidates = new Map<string, { candidateType?: string }>();
      stats.forEach((report) => {
        if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
          candidates.set(report.id, report as { candidateType?: string });
        } else if (report.type === 'candidate-pair') {
          const pair = report as RTCIceCandidatePairStats & { selected?: boolean };
          if (pair.nominated || pair.selected || pair.state === 'succeeded') {
            selectedPair = pair;
          }
        }
      });
      if (!selectedPair) return;
      const pair = selectedPair as RTCIceCandidatePairStats;
      const localType = pair.localCandidateId ? candidates.get(pair.localCandidateId)?.candidateType : undefined;
      const remoteType = pair.remoteCandidateId ? candidates.get(pair.remoteCandidateId)?.candidateType : undefined;
      const kind: PeerConnectionKind = localType === 'relay' || remoteType === 'relay' ? 'relay' : 'direct';
      setConnectionTypes((prev) => (prev[remotePeerId] === kind ? prev : { ...prev, [remotePeerId]: kind }));
    } catch {
      // Ignore stats failures on closed/closing peer connections
    }
  }

  function sendOnChannel(
    map: Map<string, RTCDataChannel>,
    targetPeerId: string,
    payload: string,
    maxBuffered = 256 * 1024,
  ): boolean {
    const ch = map.get(targetPeerId);
    if (!ch || ch.readyState !== 'open' || ch.bufferedAmount > maxBuffered) return false;
    try {
      ch.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  function sendReliableMessage(targetPeerId: string, message: GameMessage, serialized?: string) {
    const payload = serialized ?? JSON.stringify(message);
    if (sendOnChannel(reliableRef.current, targetPeerId, payload)) return;
    const isHandshake = message.type === 'sync_request' || message.type === 'full_sync';
    if (!relayPeersRef.current.has(targetPeerId) && !isHandshake) return;
    const active = roomRef.current;
    if (!active) return;
    void sendRtcRelay(active.roomCode, {
      fromPeerId: active.peerId,
      targetPeerId,
      message,
    }).catch(() => undefined);
  }

  function sendUnreliableMessage(targetPeerId: string, message: GameMessage, serialized?: string, maxBuffered = 32 * 1024) {
    const payload = serialized ?? JSON.stringify(message);
    if (sendOnChannel(unreliableRef.current, targetPeerId, payload, maxBuffered)) return;
    if (!relayPeersRef.current.has(targetPeerId)) return;
    const active = roomRef.current;
    if (!active) return;
    if (message.type === 'world_state' || message.type === 'client_input') {
      const key = `${targetPeerId}:${message.type}`;
      const now = performance.now();
      const prev = lastRelaySendRef.current.get(key) ?? 0;
      if (now - prev < 120) return;
      lastRelaySendRef.current.set(key, now);
    }
    void sendRtcRelay(active.roomCode, {
      fromPeerId: active.peerId,
      targetPeerId,
      message,
    }).catch(() => undefined);
  }

  function activateRelayFallback(remotePeerId: string) {
    if (relayPeersRef.current.has(remotePeerId)) return;
    const hasOpenReliable = reliableRef.current.get(remotePeerId)?.readyState === 'open';
    if (hasOpenReliable) return;

    relayPeersRef.current.add(remotePeerId);
    setConnectedMap((prev) => (prev[remotePeerId] ? prev : { ...prev, [remotePeerId]: true }));
    setConnectionTypes((prev) => (prev[remotePeerId] ? prev : { ...prev, [remotePeerId]: 'relay' }));

    const currentRoom = roomRef.current;
    const selfPeerId = currentRoom?.peerId;
    const currentHostId =
      peersRef.current.find((p) => p.isHost)?.peerId ?? currentRoom?.hostPeerId ?? null;
    if (
      selfPeerId &&
      currentHostId &&
      selfPeerId !== currentHostId &&
      remotePeerId === currentHostId &&
      roomStatusRef.current === 'playing' &&
      !clientMatchStartedRef.current
    ) {
      const selfPeer = peersRef.current.find((p) => p.peerId === selfPeerId);
      sendReliableMessage(remotePeerId, {
        type: 'sync_request',
        team: selfPeer?.team ?? 'soviet',
        username: selfPeer?.username ?? 'Player',
        tankId: localTankIdRef.current,
      });
    } else if (selfPeerId && currentHostId && selfPeerId !== currentHostId && remotePeerId === currentHostId) {
      sendReliableMessage(remotePeerId, {
        type: 'tank_select',
        tankId: localTankIdRef.current,
      });
    }
  }

  function handleGameMessage(msg: GameMessage, remotePeerId: string) {
    const cb = handlers.current;
    const selfPeerId = roomRef.current?.peerId;
    switch (msg.type) {
      case 'ping':
        sendUnreliableMessage(remotePeerId, { type: 'pong', ts: msg.ts }, undefined, 16 * 1024);
        break;
      case 'pong': {
        const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
        pingsRef.current = { ...pingsRef.current, [remotePeerId]: rtt };
        setPings(pingsRef.current);
        break;
      }
      case 'pings_sync':
        pingsRef.current = msg.pings;
        setPings(msg.pings);
        break;
      case 'tank_select':
        peerTanksRef.current.set(remotePeerId, msg.tankId);
        break;
      case 'sync_request': {
        if (msg.tankId) peerTanksRef.current.set(remotePeerId, msg.tankId);
        const peerPrefersPuma = peersRef.current.find((peer) => peer.peerId === remotePeerId)?.prefersPuma;
        cb.onClientSyncRequest(
          remotePeerId,
          msg.username,
          msg.team,
          peerPrefersPuma,
          msg.tankId ?? peerTanksRef.current.get(remotePeerId),
        );
        break;
      }
      case 'client_input':
        cb.onClientInput(remotePeerId, msg.input);
        break;
      case 'match_reset':
        if ('fullSync' in msg) {
          cb.onFullSync(msg.fullSync);
        } else {
          cb.onHostResetRequest();
        }
        break;
      case 'full_sync':
        setGameConnection('connected');
        setError(null);
        if (!clientMatchStartedRef.current && selfPeerId) {
          const slot = msg.slots.find((s) => s.peerId === selfPeerId);
          const fallbackTeam = peersRef.current.find((p) => p.peerId === selfPeerId)?.team ?? 'soviet';
          clientMatchStartedRef.current = true;
          cb.onMatchStarted(msg, selfPeerId, slot?.faction ?? fallbackTeam);
        } else {
          cb.onFullSync(msg);
        }
        break;
      case 'world_state':
        cb.onWorldState(msg);
        break;
      case 'hit_event':
        cb.onHitEvent(msg);
        break;
      case 'shot_fired':
        cb.onShotFired(msg);
        break;
      case 'slot_replaced':
        cb.onSlotReplaced(msg);
        break;
      case 'tree_knock':
        cb.onTreeKnock(msg);
        break;
      case 'chat_message':
        cb.onChatMessage?.(msg);
        break;
      case 'chat_send': {
        const currentRoom = roomRef.current;
        const currentHostId = peersRef.current.find((p) => p.isHost)?.peerId ?? currentRoom?.hostPeerId ?? null;
        if (!currentRoom || currentRoom.peerId !== currentHostId) break;
        const now = performance.now();
        const prev = lastPeerChatAtRef.current.get(remotePeerId) ?? -Infinity;
        if (now - prev < 450) break;
        const clean = typeof msg.text === 'string'
          ? msg.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
          : '';
        if (!clean) break;
        lastPeerChatAtRef.current.set(remotePeerId, now);
        const senderPeer = peersRef.current.find((p) => p.peerId === remotePeerId);
        const senderFaction: CompactFieldTeam = senderPeer?.team === 'germany' ? 'germany' : 'soviet';
        const channel = msg.channel === 'all' ? 'all' : 'team';
        const packet: ChatMessagePacket = {
          type: 'chat_message',
          id: chatSeqRef.current++,
          channel,
          sender: senderPeer?.username ?? 'Player',
          senderFaction,
          senderPeerId: remotePeerId,
          text: clean,
          timestamp: Date.now(),
        };
        const hostTeam: CompactFieldTeam = peersRef.current.find((p) => p.peerId === selfPeerId)?.team ?? 'soviet';
        if (channel === 'all' || hostTeam === senderFaction) {
          cb.onChatMessage?.(packet);
        }
        const payload = JSON.stringify(packet);
        for (const p of peersRef.current) {
          if (p.peerId === selfPeerId) continue;
          if (channel === 'team' && (p.team ?? 'soviet') !== senderFaction) continue;
          sendReliableMessage(p.peerId, packet, payload);
        }
        break;
      }
    }
  }

  function attachChannelHandlers(remotePeerId: string, pc: RTCPeerConnection, ch: RTCDataChannel) {
    if (ch.label === 'reliable') {
      reliableRef.current.set(remotePeerId, ch);
    } else {
      unreliableRef.current.set(remotePeerId, ch);
    }

    const handleOpen = () => {
      if (ch.label === 'reliable') {
        window.clearTimeout(fallbackTimersRef.current.get(remotePeerId));
        fallbackTimersRef.current.delete(remotePeerId);
        relayPeersRef.current.delete(remotePeerId);
      }
      setConnectedMap((prev) => (prev[remotePeerId] ? prev : { ...prev, [remotePeerId]: true }));
      void inspectConnectionType(remotePeerId, pc);
      const currentRoom = roomRef.current;
      const selfPeerId = currentRoom?.peerId;
      const currentHostId =
        peersRef.current.find((p) => p.isHost)?.peerId ?? currentRoom?.hostPeerId ?? null;
      if (
        ch.label === 'reliable' &&
        selfPeerId &&
        currentHostId &&
        selfPeerId !== currentHostId &&
        remotePeerId === currentHostId &&
        roomStatusRef.current === 'playing' &&
        !clientMatchStartedRef.current
      ) {
        const selfPeer = peersRef.current.find((p) => p.peerId === selfPeerId);
        ch.send(JSON.stringify({
          type: 'sync_request',
          team: selfPeer?.team ?? 'soviet',
          username: selfPeer?.username ?? 'Player',
        }));
      }
    };

    ch.onopen = handleOpen;

    ch.onclose = () => {
      if (ch.label === 'reliable' && reliableRef.current.get(remotePeerId) === ch) {
        reliableRef.current.delete(remotePeerId);
      }
      if (ch.label === 'unreliable' && unreliableRef.current.get(remotePeerId) === ch) {
        unreliableRef.current.delete(remotePeerId);
      }
      const hasAnyOpen =
        reliableRef.current.get(remotePeerId)?.readyState === 'open' ||
        unreliableRef.current.get(remotePeerId)?.readyState === 'open';
      if (!hasAnyOpen && !relayPeersRef.current.has(remotePeerId)) {
        setConnectedMap((prev) => {
          if (!prev[remotePeerId]) return prev;
          const next = { ...prev };
          delete next[remotePeerId];
          return next;
        });
      }
    };

    ch.onmessage = (event: MessageEvent<string>) => {
      let msg: GameMessage;
      try {
        msg = JSON.parse(event.data) as GameMessage;
      } catch {
        return;
      }
      handleGameMessage(msg, remotePeerId);
    };

    if (ch.readyState === 'open') {
      handleOpen();
    }
  }

  function createPeerConnection(remotePeerId: string, initiator: boolean): RTCPeerConnection {
    closePeer(remotePeerId);
    const pc = new RTCPeerConnection(ICE_CONFIG);
    pcsRef.current.set(remotePeerId, pc);

    // Automatic relay fallback if reliable DataChannel doesn't open within 3.5s (same as Piano Tiles)
    const timer = window.setTimeout(() => {
      if (pcsRef.current.get(remotePeerId) !== pc) return;
      const hasOpenReliable = reliableRef.current.get(remotePeerId)?.readyState === 'open';
      if (!hasOpenReliable) {
        activateRelayFallback(remotePeerId);
      }
    }, 3500);
    fallbackTimersRef.current.set(remotePeerId, timer);

    pc.onicecandidate = (event) => {
      const active = roomRef.current;
      if (!event.candidate || !active) return;
      void sendRtcSignal(active.roomCode, {
        fromPeerId: active.peerId,
        targetPeerId: remotePeerId,
        type: 'ice',
        payload: event.candidate.toJSON(),
      }).catch(() => undefined);
    };

    pc.oniceconnectionstatechange = () => {
      if (pcsRef.current.get(remotePeerId) !== pc) return;
      if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        activateRelayFallback(remotePeerId);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pcsRef.current.get(remotePeerId) !== pc) return;
      if (pc.connectionState === 'connected') {
        void inspectConnectionType(remotePeerId, pc);
      } else if (pc.connectionState === 'failed') {
        activateRelayFallback(remotePeerId);
      }
    };

    pc.ondatachannel = (event) => {
      attachChannelHandlers(remotePeerId, pc, event.channel);
    };

    if (initiator) {
      const reliable = pc.createDataChannel('reliable', { ordered: true });
      const unreliable = pc.createDataChannel('unreliable', { ordered: false, maxRetransmits: 0 });
      attachChannelHandlers(remotePeerId, pc, reliable);
      attachChannelHandlers(remotePeerId, pc, unreliable);
    }

    return pc;
  }

  async function flushPendingIce(remotePeerId: string, pc: RTCPeerConnection) {
    const queued = pendingIceRef.current.get(remotePeerId);
    if (!queued?.length) return;
    pendingIceRef.current.delete(remotePeerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale ICE candidates
      }
    }
  }

  async function initiateOffer(remotePeerId: string) {
    const active = roomRef.current;
    if (!active) return;
    const pc = createPeerConnection(remotePeerId, true);
    try {
      const offer = await pc.createOffer();
      if (pcsRef.current.get(remotePeerId) !== pc) return;
      await pc.setLocalDescription(offer);
      await sendRtcSignal(active.roomCode, {
        fromPeerId: active.peerId,
        targetPeerId: remotePeerId,
        type: 'offer',
        payload: pc.localDescription,
      });
    } catch {
      // Peer left or negotiation aborted
    }
  }

  async function leaveRoom(notifyServer = true) {
    const activeRoom = roomRef.current;
    roomRef.current = null;
    requestEpoch.current++;
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    closeAllPeers();
    clientMatchStartedRef.current = false;
    roomStatusRef.current = 'lobby';
    peersRef.current = [];
    setRoom(null);
    setPeers([]);
    setRoomStatus('lobby');
    setGameConnection('idle');
    setIsConnecting(false);
    if (activeRoom && notifyServer) {
      await leaveRtcRoom(activeRoom.roomCode, activeRoom.peerId).catch(() => undefined);
    }
  }

  useEffect(() => () => {
    const activeRoom = roomRef.current;
    roomRef.current = null;
    requestEpoch.current++;
    eventSourceRef.current?.close();
    for (const pc of pcsRef.current.values()) pc.close();
    pcsRef.current.clear();
    if (activeRoom) void leaveRtcRoom(activeRoom.roomCode, activeRoom.peerId).catch(() => undefined);
  }, []);

  // SSE room & signaling listener
  useEffect(() => {
    if (!roomCode || !myPeerId) return;
    const es = new EventSource(buildRtcEventsUrl(roomCode, myPeerId));
    eventSourceRef.current = es;

    const applyRoomEvent = (event: MessageEvent<string>, eventName: string) => {
      if (eventSourceRef.current !== es || roomRef.current?.peerId !== myPeerId) return;
      const data = JSON.parse(event.data) as {
        peerId?: string;
        hostPeerId?: string;
        peers?: RtcPeerInfo[];
        status?: RtcRoomStatus;
      };
      if (data.peers) {
        peersRef.current = data.peers;
        setPeers(data.peers);
      }
      if (data.hostPeerId && roomRef.current) {
        const prevHost = roomRef.current.hostPeerId;
        roomRef.current = { ...roomRef.current, hostPeerId: data.hostPeerId };
        if (eventName === 'host-changed' && prevHost !== data.hostPeerId) {
          closeAllPeers();
          if (roomStatusRef.current === 'playing' && data.hostPeerId === myPeerId) {
            const activeIds = new Set((data.peers ?? peersRef.current).map((p) => p.peerId));
            handlers.current.onPromotedToHost(myPeerId, activeIds);
          }
        }
      }
      if (eventName === 'peer-left' && data.peerId) {
        closePeer(data.peerId);
        const currentHostId =
          (data.peers ?? peersRef.current).find((p) => p.isHost)?.peerId ?? roomRef.current?.hostPeerId;
        if (roomStatusRef.current === 'playing' && currentHostId === myPeerId) {
          handlers.current.onClientLeft(data.peerId);
        }
      }
      if (data.status) {
        const prevStatus = roomStatusRef.current;
        roomStatusRef.current = data.status;
        setRoomStatus(data.status);
        if (prevStatus !== 'playing' && data.status === 'playing') {
          const currentPeers = data.peers ?? peersRef.current;
          const selfPeer = currentPeers.find((p) => p.peerId === myPeerId);
          const currentHostId = currentPeers.find((p) => p.isHost)?.peerId ?? roomRef.current?.hostPeerId;
          if (currentHostId === myPeerId) {
            setGameConnection('connected');
            handlers.current.onHostMatchStart(myPeerId, selfPeer?.team ?? 'soviet', currentPeers, peerTanksRef.current);
          } else {
            clientMatchStartedRef.current = false;
            setGameConnection('connecting');
            if (currentHostId) {
              sendReliableMessage(currentHostId, {
                type: 'sync_request',
                team: selfPeer?.team ?? 'soviet',
                username: selfPeer?.username ?? 'Player',
              });
            }
          }
        }
      }
    };

    for (const name of ['connected', 'peers-updated', 'peer-joined', 'peer-left', 'host-changed', 'room-status']) {
      es.addEventListener(name, (e) => applyRoomEvent(e as MessageEvent<string>, name));
    }

    es.addEventListener('relay', (event) => {
      if (eventSourceRef.current !== es || roomRef.current?.peerId !== myPeerId) return;
      const data = JSON.parse((event as MessageEvent<string>).data) as {
        fromPeerId?: string;
        message?: GameMessage;
      };
      if (!data.fromPeerId || !data.message) return;
      const hasOpenDc =
        reliableRef.current.get(data.fromPeerId)?.readyState === 'open' ||
        unreliableRef.current.get(data.fromPeerId)?.readyState === 'open';
      if (!hasOpenDc) {
        relayPeersRef.current.add(data.fromPeerId);
        setConnectedMap((prev) => (prev[data.fromPeerId!] ? prev : { ...prev, [data.fromPeerId!]: true }));
        setConnectionTypes((prev) => (prev[data.fromPeerId!] ? prev : { ...prev, [data.fromPeerId!]: 'relay' }));
      }
      handleGameMessage(data.message, data.fromPeerId);
    });

    es.addEventListener('signal', (event) => {
      if (eventSourceRef.current !== es || roomRef.current?.peerId !== myPeerId) return;
      const msg = JSON.parse((event as MessageEvent<string>).data) as {
        fromPeerId: string;
        type: 'offer' | 'answer' | 'ice';
        payload: unknown;
      };
      if (msg.type === 'offer') {
        const pc = createPeerConnection(msg.fromPeerId, false);
        void (async () => {
          try {
            await pc.setRemoteDescription(msg.payload as RTCSessionDescriptionInit);
            await flushPendingIce(msg.fromPeerId, pc);
            const answer = await pc.createAnswer();
            if (pcsRef.current.get(msg.fromPeerId) !== pc) return;
            await pc.setLocalDescription(answer);
            await sendRtcSignal(roomCode, {
              fromPeerId: myPeerId,
              targetPeerId: msg.fromPeerId,
              type: 'answer',
              payload: pc.localDescription,
            });
          } catch {
            // Ignore stale signaling races
          }
        })();
      } else if (msg.type === 'answer') {
        const pc = pcsRef.current.get(msg.fromPeerId);
        if (!pc) return;
        void pc.setRemoteDescription(msg.payload as RTCSessionDescriptionInit)
          .then(() => flushPendingIce(msg.fromPeerId, pc))
          .catch(() => undefined);
      } else if (msg.type === 'ice') {
        const candidate = msg.payload as RTCIceCandidateInit;
        const pc = pcsRef.current.get(msg.fromPeerId);
        if (pc?.remoteDescription) {
          void pc.addIceCandidate(candidate).catch(() => undefined);
        } else {
          const queue = pendingIceRef.current.get(msg.fromPeerId) ?? [];
          queue.push(candidate);
          pendingIceRef.current.set(msg.fromPeerId, queue);
        }
      }
    });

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

  // Star topology: Host initiates WebRTC connections to all clients; Clients only keep connection to Host
  useEffect(() => {
    if (!roomCode || !myPeerId || !hostPeerId) return;
    if (isHost) {
      const validClients = new Set(peers.filter((p) => p.peerId !== myPeerId).map((p) => p.peerId));
      for (const existingId of Array.from(pcsRef.current.keys())) {
        if (!validClients.has(existingId)) closePeer(existingId);
      }
      for (const clientId of validClients) {
        if (!pcsRef.current.has(clientId)) {
          void initiateOffer(clientId);
        }
      }
    } else {
      for (const existingId of Array.from(pcsRef.current.keys())) {
        if (existingId !== hostPeerId) closePeer(existingId);
      }
    }
  }, [roomCode, myPeerId, hostPeerId, isHost, peers]);

  // Host measures WebRTC P2P ping in both Lobby and Match and syncs to all peers
  useEffect(() => {
    if (!roomCode || !myPeerId || !isHost) return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      const pingMsg: GameMessage = { type: 'ping', ts: now };
      const pingStr = JSON.stringify(pingMsg);
      for (const peer of peersRef.current) {
        if (peer.peerId === myPeerId) continue;
        sendUnreliableMessage(peer.peerId, pingMsg, pingStr, 16 * 1024);
      }
      const nextPings: Record<string, number> = { [myPeerId]: 1 };
      for (const p of peersRef.current) {
        if (p.peerId !== myPeerId && pingsRef.current[p.peerId]) {
          nextPings[p.peerId] = pingsRef.current[p.peerId];
        }
      }
      pingsRef.current = nextPings;
      setPings(nextPings);
      const syncMsg: GameMessage = { type: 'pings_sync', source: 'game', pings: nextPings };
      const syncStr = JSON.stringify(syncMsg);
      for (const peer of peersRef.current) {
        if (peer.peerId === myPeerId) continue;
        sendReliableMessage(peer.peerId, syncMsg, syncStr);
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [roomCode, myPeerId, isHost]);

  // Client sync_request retry while connecting to an active match
  useEffect(() => {
    if (!roomCode || !myPeerId || isHost || roomStatus !== 'playing' || !hostPeerId) return;
    if (clientMatchStartedRef.current) return;
    const timer = window.setInterval(() => {
      if (clientMatchStartedRef.current) return;
      const selfPeer = peersRef.current.find((p) => p.peerId === myPeerId);
      sendReliableMessage(hostPeerId, {
        type: 'sync_request',
        team: selfPeer?.team ?? 'soviet',
        username: selfPeer?.username ?? 'Player',
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [roomCode, myPeerId, isHost, roomStatus, hostPeerId]);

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
      peersRef.current = result.peers;
      roomStatusRef.current = result.status ?? 'lobby';
      clientMatchStartedRef.current = false;
      setRoom(result);
      setPeers(result.peers);
      setRoomStatus(result.status ?? 'lobby');
      if (result.status === 'playing') {
        setGameConnection('connecting');
      }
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
      if (roomRef.current === activeRoom) {
        peersRef.current = result.peers;
        setPeers(result.peers);
      }
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Could not switch teams.'));
    }
  }

  async function startMatch() {
    if (!roomCode || !myPeerId || roomStatus !== 'lobby' || !isHost) return;
    try {
      setError(null);
      await updateRtcRoomStatus(roomCode, myPeerId, 'playing');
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

  async function transferHost(targetPeerId: string) {
    if (!roomCode || !myPeerId || !isHost || roomStatus !== 'lobby') return;
    try {
      setError(null);
      await transferRtcHost(roomCode, myPeerId, targetPeerId);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Could not transfer host.'));
    }
  }

  function broadcastWorldState(packet: WorldStatePacket) {
    const payload = JSON.stringify(packet);
    for (const peer of peersRef.current) {
      if (peer.peerId === myPeerId) continue;
      sendUnreliableMessage(peer.peerId, packet, payload, 32 * 1024);
    }
  }

  function broadcastReliable(
    packet: ShotFiredPacket | HitEventPacket | TreeKnockPacket | SlotReplacedPacket | MatchResetPacket,
  ) {
    const payload = JSON.stringify(packet);
    for (const peer of peersRef.current) {
      if (peer.peerId === myPeerId) continue;
      sendReliableMessage(peer.peerId, packet, payload);
    }
  }

  function sendFullSyncToPeer(targetPeerId: string, packet: FullSyncPacket) {
    sendReliableMessage(targetPeerId, packet);
  }

  function broadcastFullSync(packet: FullSyncPacket) {
    const payload = JSON.stringify(packet);
    for (const peer of peersRef.current) {
      if (peer.peerId === myPeerId) continue;
      sendReliableMessage(peer.peerId, packet, payload);
    }
  }

  function sendClientInput(input: RemoteClientInput) {
    if (!hostPeerId || isHost) return;
    sendUnreliableMessage(hostPeerId, { type: 'client_input', input }, undefined, 4096);
  }

  function resetMatch() {
    if (isHost) {
      handlers.current.onHostResetRequest();
      return;
    }
    if (hostPeerId) {
      sendReliableMessage(hostPeerId, { type: 'match_reset' });
    }
  }

  function sendChatMessage(channel: 'team' | 'all', rawText: string): ChatMessagePacket | null {
    const clean = rawText.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!clean || !myPeerId) return null;
    if (isHost) {
      const selfPeer = peersRef.current.find((p) => p.peerId === myPeerId);
      const senderFaction: CompactFieldTeam = selfPeer?.team ?? myTeam;
      const packet: ChatMessagePacket = {
        type: 'chat_message',
        id: chatSeqRef.current++,
        channel,
        sender: selfPeer?.username ?? 'Player',
        senderFaction,
        senderPeerId: myPeerId,
        text: clean,
        timestamp: Date.now(),
      };
      handlers.current.onChatMessage?.(packet);
      const payload = JSON.stringify(packet);
      for (const p of peersRef.current) {
        if (p.peerId === myPeerId) continue;
        if (channel === 'team' && (p.team ?? 'soviet') !== senderFaction) continue;
        sendReliableMessage(p.peerId, packet, payload);
      }
      return packet;
    }
    if (hostPeerId) {
      sendReliableMessage(hostPeerId, { type: 'chat_send', channel, text: clean });
    }
    return null;
  }

  function requestSync() {
    if (!hostPeerId || isHost || !myPeerId) return;
    const selfPeer = peersRef.current.find((p) => p.peerId === myPeerId);
    sendReliableMessage(hostPeerId, {
      type: 'sync_request',
      team: selfPeer?.team ?? 'soviet',
      username: selfPeer?.username ?? 'Player',
    });
  }

  return {
    roomCode,
    roomName: room?.roomName ?? '',
    visibility: (room?.visibility ?? 'public') as RtcRoomVisibility,
    roomStatus,
    roomTeamSize,
    myPeerId,
    isHost,
    myTeam,
    peers,
    connectedMap: {
      ...connectedMap,
      ...(myPeerId ? { [myPeerId]: true } : {}),
    },
    myPing,
    pings,
    connectionTypes,
    gameConnection,
    isConnecting,
    error,
    listRooms: listCompactFieldRooms,
    createRoom: (opts: { roomName?: string; visibility: RtcRoomVisibility; team: CompactFieldTeam; prefersPuma?: boolean; teamSize?: number }) =>
      enterRoom(() => createRtcRoom({ ...opts, appId: 'compact-field' }), 'Could not create the room.'),
    joinRoom: (code: string, team: CompactFieldTeam, prefersPuma?: boolean) =>
      enterRoom(() => joinRtcRoom(code, { team, prefersPuma }), 'Could not join the room.'),
    leaveRoom: () => leaveRoom(),
    switchTeam,
    kickPlayer,
    transferHost,
    startMatch,
    broadcastWorldState,
    broadcastReliable,
    sendFullSyncToPeer,
    broadcastFullSync,
    sendClientInput,
    sendChatMessage,
    resetMatch,
    requestSync,
    setLocalTankId(tankId: TankId) {
      localTankIdRef.current = tankId;
      const hostId = peersRef.current.find((p) => p.isHost)?.peerId ?? roomRef.current?.hostPeerId;
      const selfId = roomRef.current?.peerId;
      if (selfId) peerTanksRef.current.set(selfId, tankId);
      if (hostId && selfId && hostId !== selfId) {
        sendReliableMessage(hostId, { type: 'tank_select', tankId });
      }
    },
  };
}

const listCompactFieldRooms = () => listRtcRooms('compact-field');
