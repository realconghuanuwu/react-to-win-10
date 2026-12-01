import { useCallback, useEffect, useRef, useState } from 'react';
import { extractAxiosErrorMessage } from '../../../api/http';
import {
  buildRtcEventsUrl,
  createRtcRoom,
  joinRtcRoom,
  kickRtcPeer,
  leaveRtcRoom,
  listRtcRooms,
  sendRtcRelay,
  sendRtcSignal,
  updateRtcPeerTeam,
  updateRtcRoomStatus,
  type CompactFieldTeam,
  type RtcPeerInfo,
  type RtcRoomListItem,
  type RtcRoomStatus,
  type RtcRoomVisibility,
} from '../../../api/rtcApi';
import type {
  BattleSlot,
  FullSyncPacket,
  HitEventPacket,
  MatchResetPacket,
  RemoteClientInput,
  ShotFiredPacket,
  SlotReplacedPacket,
  TreeKnockPacket,
  WorldStatePacket,
} from './multiplayerTypes';
import type { Faction } from './worldMap';

type ReliableMessage =
  | { type: 'peer_ready'; peerId: string }
  | { type: 'start_match'; round: number; slots: BattleSlot[] }
  | FullSyncPacket
  | SlotReplacedPacket
  | ShotFiredPacket
  | HitEventPacket
  | TreeKnockPacket
  | MatchResetPacket
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number; peerId: string }
  | { type: 'pings_sync'; pings: Record<string, number> };

type UnreliableMessage =
  | WorldStatePacket
  | { type: 'client_input'; peerId: string; input: RemoteClientInput };

type AnyWireMessage = ReliableMessage | UnreliableMessage;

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

export function buildSlotsFromPeers(peers: ReadonlyArray<RtcPeerInfo>): BattleSlot[] {
  const sovietSlots: BattleSlot[] = Array.from({ length: 6 }, (_, i) => ({
    slotIndex: i,
    tankId: `soviet-${i}`,
    faction: 'soviet',
    controller: 'ai',
    peerId: null,
    name: `T-34 Bot #${i + 1}`,
    ping: 0,
  }));
  const germanySlots: BattleSlot[] = Array.from({ length: 6 }, (_, i) => ({
    slotIndex: i,
    tankId: `germany-${i}`,
    faction: 'germany',
    controller: 'ai',
    peerId: null,
    name: `Tiger I Bot #${i + 1}`,
    ping: 0,
  }));

  let sIdx = 0;
  let gIdx = 0;
  for (const p of peers) {
    const team: Faction = p.team === 'germany' ? 'germany' : 'soviet';
    if (team === 'soviet' && sIdx < 6) {
      sovietSlots[sIdx] = {
        ...sovietSlots[sIdx],
        controller: 'human',
        peerId: p.peerId,
        name: p.username,
        ping: 18,
      };
      sIdx++;
    } else if (team === 'germany' && gIdx < 6) {
      germanySlots[gIdx] = {
        ...germanySlots[gIdx],
        controller: 'human',
        peerId: p.peerId,
        name: p.username,
        ping: 18,
      };
      gIdx++;
    } else if (sIdx < 6) {
      sovietSlots[sIdx] = {
        ...sovietSlots[sIdx],
        controller: 'human',
        peerId: p.peerId,
        name: p.username,
        ping: 18,
      };
      sIdx++;
    } else if (gIdx < 6) {
      germanySlots[gIdx] = {
        ...germanySlots[gIdx],
        controller: 'human',
        peerId: p.peerId,
        name: p.username,
        ping: 18,
      };
      gIdx++;
    }
  }

  return [...sovietSlots, ...germanySlots];
}

export interface CompactFieldWebRtcCallbacks {
  onMatchStarted: (payload: {
    round: number;
    slots: BattleSlot[];
    myFaction: Faction;
    isHost: boolean;
    myPeerId: string | null;
  }) => void;
  onPeerJoinedInMatch: (peer: {
    peerId: string;
    username: string;
    team: Faction;
  }) => { slot: BattleSlot; fullSync: FullSyncPacket; replaced: boolean } | null;
  onPeerLeftInMatch: (peerId: string) => BattleSlot[] | null;
  onFullSync: (packet: FullSyncPacket) => void;
  onSlotReplaced: (packet: SlotReplacedPacket) => void;
  onWorldState: (packet: WorldStatePacket) => void;
  onShotFired: (packet: ShotFiredPacket) => void;
  onHitEvent: (packet: HitEventPacket) => void;
  onTreeKnock: (packet: TreeKnockPacket) => void;
  onClientInput: (peerId: string, input: RemoteClientInput) => void;
  onMatchReset: (packet: MatchResetPacket) => void;
  onPingsUpdated: (pings: Record<string, number>) => void;
  onPromotedToHost: (newHostPeerId: string, activePeerIds: ReadonlySet<string>) => void;
  onRoomExited?: (reason?: string) => void;
}

export function useCompactFieldWebRtc(callbacks: CompactFieldWebRtcCallbacks) {
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [roomName, setRoomName] = useState('');
  const [visibility, setVisibility] = useState<RtcRoomVisibility>('public');
  const [roomStatus, setRoomStatus] = useState<RtcRoomStatus>('lobby');
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [hostPeerId, setHostPeerId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [peers, setPeers] = useState<RtcPeerInfo[]>([]);
  const [connectedMap, setConnectedMap] = useState<Record<string, boolean>>({});
  const [pings, setPings] = useState<Record<string, number>>({});
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const reliableDcsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const stateDcsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const signalQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const relayPeersRef = useRef<Set<string>>(new Set());
  const fallbackTimersRef = useRef<Map<string, number>>(new Map());
  const syncedPeersInMatchRef = useRef<Set<string>>(new Set());
  const sseRef = useRef<EventSource | null>(null);
  const peersRef = useRef<RtcPeerInfo[]>([]);
  const pingsRef = useRef<Record<string, number>>({});
  const statusRef = useRef<RtcRoomStatus>('lobby');
  const lastRelayStateAtRef = useRef(0);
  const lastRelayInputAtRef = useRef(0);
  const relayStateInFlightRef = useRef(false);
  const relayInputInFlightRef = useRef(false);
  const roomRef = useRef<{
    code: string | null;
    peerId: string | null;
    isHost: boolean;
    hostPeerId: string | null;
  }>({
    code: null,
    peerId: null,
    isHost: false,
    hostPeerId: null,
  });

  const markPeerConnected = useCallback((peerId: string, connected: boolean) => {
    setConnectedMap((prev) => {
      if (prev[peerId] === connected) return prev;
      return { ...prev, [peerId]: connected };
    });
  }, []);

  const closePeerTransport = useCallback((remotePeerId: string) => {
    pcsRef.current.get(remotePeerId)?.close();
    pcsRef.current.delete(remotePeerId);
    reliableDcsRef.current.delete(remotePeerId);
    stateDcsRef.current.delete(remotePeerId);
    pendingIceRef.current.delete(remotePeerId);
    signalQueueRef.current.delete(remotePeerId);
    relayPeersRef.current.delete(remotePeerId);
    const timer = fallbackTimersRef.current.get(remotePeerId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      fallbackTimersRef.current.delete(remotePeerId);
    }
    markPeerConnected(remotePeerId, false);
  }, [markPeerConnected]);

  const cleanupAllConnections = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
    for (const timer of fallbackTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    fallbackTimersRef.current.clear();
    relayPeersRef.current.clear();
    syncedPeersInMatchRef.current.clear();
    signalQueueRef.current.clear();
    relayStateInFlightRef.current = false;
    relayInputInFlightRef.current = false;
    for (const dc of reliableDcsRef.current.values()) dc.close();
    reliableDcsRef.current.clear();
    for (const dc of stateDcsRef.current.values()) dc.close();
    stateDcsRef.current.clear();
    for (const pc of pcsRef.current.values()) pc.close();
    pcsRef.current.clear();
    pendingIceRef.current.clear();
  }, []);

  const getUsableDataChannel = useCallback((targetPeerId: string, channels: Map<string, RTCDataChannel>) => {
    const dc = channels.get(targetPeerId);
    const iceState = pcsRef.current.get(targetPeerId)?.iceConnectionState;
    // The data channel can stay open during an ICE outage.
    if (dc?.readyState === 'open' && (iceState === 'connected' || iceState === 'completed')) {
      return dc;
    }
  }, []);

  const sendReliableToPeer = useCallback((targetPeerId: string, msg: ReliableMessage) => {
    const dc = getUsableDataChannel(targetPeerId, reliableDcsRef.current);
    if (dc) {
      dc.send(JSON.stringify(msg));
      return;
    }
    const { code, peerId } = roomRef.current;
    if (code && peerId) {
      void sendRtcRelay(code, { fromPeerId: peerId, targetPeerId, message: msg }).catch(() => undefined);
    }
  }, [getUsableDataChannel]);

  const broadcastReliable = useCallback((msg: ReliableMessage, excludePeerId?: string) => {
    const raw = JSON.stringify(msg);
    let needsRelay = false;
    for (const p of peersRef.current) {
      if (p.peerId === roomRef.current.peerId || p.peerId === excludePeerId) continue;
      const dc = getUsableDataChannel(p.peerId, reliableDcsRef.current);
      if (dc) {
        dc.send(raw);
      } else {
        needsRelay = true;
      }
    }
    const { code, peerId } = roomRef.current;
    if (needsRelay && code && peerId) {
      for (const p of peersRef.current) {
        if (p.peerId === peerId || p.peerId === excludePeerId) continue;
        if (!getUsableDataChannel(p.peerId, reliableDcsRef.current)) {
          void sendRtcRelay(code, { fromPeerId: peerId, targetPeerId: p.peerId, message: msg }).catch(() => undefined);
        }
      }
    }
  }, [getUsableDataChannel]);

  const syncNewOrReconnectedPeerInMatch = useCallback((remotePeerId: string) => {
    if (!roomRef.current.isHost || statusRef.current !== 'playing') return;
    const peerInfo = peersRef.current.find((p) => p.peerId === remotePeerId);
    if (!peerInfo) return;

    const alreadySynced = syncedPeersInMatchRef.current.has(remotePeerId);
    const result = cbRef.current.onPeerJoinedInMatch({
      peerId: peerInfo.peerId,
      username: peerInfo.username,
      team: peerInfo.team === 'germany' ? 'germany' : 'soviet',
    });
    if (!result) return;

    syncedPeersInMatchRef.current.add(remotePeerId);
    sendReliableToPeer(remotePeerId, result.fullSync);
    if (!alreadySynced && result.replaced) {
      broadcastReliable(
        {
          type: 'slot_replaced',
          slots: result.fullSync.slots,
          notice: {
            text: `${peerInfo.username} tham chiến`,
            faction: peerInfo.team === 'germany' ? 'germany' : 'soviet',
          },
        },
        remotePeerId,
      );
    }
  }, [broadcastReliable, sendReliableToPeer]);

  const handleWireObject = useCallback((msg: AnyWireMessage, fromPeerId: string) => {
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
    const fromHost = !roomRef.current.isHost && fromPeerId === roomRef.current.hostPeerId;

    switch (msg.type) {
      case 'peer_ready':
        markPeerConnected(fromPeerId, true);
        if (roomRef.current.isHost) {
          sendReliableToPeer(fromPeerId, { type: 'ping', ts: performance.now() });
          if (statusRef.current === 'playing') {
            syncNewOrReconnectedPeerInMatch(fromPeerId);
          }
        }
        break;
      case 'ping':
        if (roomRef.current.peerId) {
          sendReliableToPeer(fromPeerId, {
            type: 'pong',
            ts: msg.ts,
            peerId: roomRef.current.peerId,
          });
        }
        break;
      case 'pong':
        if (roomRef.current.isHost) {
          const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
          const nextPings = { ...pingsRef.current, [fromPeerId]: rtt, [roomRef.current.peerId!]: 0 };
          pingsRef.current = nextPings;
          setPings(nextPings);
          cbRef.current.onPingsUpdated(nextPings);
        }
        break;
      case 'pings_sync':
        if (fromHost) {
          pingsRef.current = msg.pings;
          setPings(msg.pings);
          cbRef.current.onPingsUpdated(msg.pings);
        }
        break;
      case 'start_match':
        if (fromHost) {
          statusRef.current = 'playing';
          setRoomStatus('playing');
          const mySlot = msg.slots.find((s) => s.peerId === roomRef.current.peerId);
          const myFaction: Faction = mySlot?.faction
            ?? (peersRef.current.find((p) => p.peerId === roomRef.current.peerId)?.team === 'germany'
              ? 'germany'
              : 'soviet');
          cbRef.current.onMatchStarted({
            round: msg.round,
            slots: msg.slots,
            myFaction,
            isHost: false,
            myPeerId: roomRef.current.peerId,
          });
        }
        break;
      case 'full_sync':
        if (fromHost) cbRef.current.onFullSync(msg);
        break;
      case 'slot_replaced':
        if (fromHost) cbRef.current.onSlotReplaced(msg);
        break;
      case 'world_state':
        if (fromHost) cbRef.current.onWorldState(msg);
        break;
      case 'shot_fired':
        if (fromHost) cbRef.current.onShotFired(msg);
        break;
      case 'hit_event':
        if (fromHost) cbRef.current.onHitEvent(msg);
        break;
      case 'tree_knock':
        if (fromHost) cbRef.current.onTreeKnock(msg);
        break;
      case 'match_reset':
        if (fromHost) cbRef.current.onMatchReset(msg);
        break;
      case 'client_input':
        if (roomRef.current.isHost && msg.peerId === fromPeerId) {
          cbRef.current.onClientInput(fromPeerId, msg.input);
        }
        break;
    }
  }, [markPeerConnected, sendReliableToPeer, syncNewOrReconnectedPeerInMatch]);

  const handleWireMessage = useCallback((raw: string, fromPeerId: string) => {
    let msg: AnyWireMessage;
    try {
      msg = JSON.parse(raw) as AnyWireMessage;
    } catch {
      return;
    }
    handleWireObject(msg, fromPeerId);
  }, [handleWireObject]);

  const wireDataChannel = useCallback((remotePeerId: string, dc: RTCDataChannel) => {
    const isStateChannel = dc.label === 'cf-state';
    if (isStateChannel) {
      stateDcsRef.current.set(remotePeerId, dc);
    } else {
      reliableDcsRef.current.set(remotePeerId, dc);
    }

    const handleOpen = () => {
      if (isStateChannel) return;
      const timer = fallbackTimersRef.current.get(remotePeerId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        fallbackTimersRef.current.delete(remotePeerId);
      }
      relayPeersRef.current.delete(remotePeerId);
      markPeerConnected(remotePeerId, true);
      if (roomRef.current.peerId) {
        dc.send(JSON.stringify({ type: 'peer_ready', peerId: roomRef.current.peerId } satisfies ReliableMessage));
      }
      if (roomRef.current.isHost && statusRef.current === 'playing') {
        syncNewOrReconnectedPeerInMatch(remotePeerId);
      }
    };

    dc.onopen = handleOpen;
    dc.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        handleWireMessage(ev.data, remotePeerId);
      }
    };
    dc.onclose = () => {
      if (isStateChannel) {
        if (stateDcsRef.current.get(remotePeerId) === dc) stateDcsRef.current.delete(remotePeerId);
        return;
      }
      if (reliableDcsRef.current.get(remotePeerId) === dc) {
        reliableDcsRef.current.delete(remotePeerId);
        if (!relayPeersRef.current.has(remotePeerId)) {
          markPeerConnected(remotePeerId, false);
        }
      }
    };

    if (dc.readyState === 'open') {
      handleOpen();
    }
  }, [handleWireMessage, markPeerConnected, syncNewOrReconnectedPeerInMatch]);

  const activateRelayFallback = useCallback((remotePeerId: string) => {
    if (relayPeersRef.current.has(remotePeerId)) return;
    relayPeersRef.current.add(remotePeerId);
    markPeerConnected(remotePeerId, true);
    if (roomRef.current.isHost && statusRef.current === 'playing') {
      syncNewOrReconnectedPeerInMatch(remotePeerId);
    }
  }, [markPeerConnected, syncNewOrReconnectedPeerInMatch]);

  const createPeerConnection = useCallback((remotePeerId: string, createOfferChannels: boolean) => {
    const existing = pcsRef.current.get(remotePeerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_CONFIG);
    pcsRef.current.set(remotePeerId, pc);

    if (!fallbackTimersRef.current.has(remotePeerId)) {
      const timer = window.setTimeout(() => {
        const dc = reliableDcsRef.current.get(remotePeerId);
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

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        relayPeersRef.current.delete(remotePeerId);
        const timer = fallbackTimersRef.current.get(remotePeerId);
        if (timer !== undefined) {
          window.clearTimeout(timer);
          fallbackTimersRef.current.delete(remotePeerId);
        }
      } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        activateRelayFallback(remotePeerId);
      }
    };

    pc.ondatachannel = (ev) => {
      wireDataChannel(remotePeerId, ev.channel);
    };

    if (createOfferChannels) {
      wireDataChannel(remotePeerId, pc.createDataChannel('cf-reliable', { ordered: true }));
      wireDataChannel(remotePeerId, pc.createDataChannel('cf-state', { ordered: false, maxRetransmits: 0 }));
    }

    return pc;
  }, [activateRelayFallback, wireDataChannel]);

  const flushPendingIce = useCallback(async (remotePeerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(remotePeerId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(remotePeerId);
    for (const cand of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
    }
  }, []);

  const connectOfferToPeer = useCallback(async (code: string, myId: string, targetPeerId: string) => {
    const pc = createPeerConnection(targetPeerId, true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sendRtcSignal(code, {
      fromPeerId: myId,
      targetPeerId,
      type: 'offer',
      payload: offer,
    });
  }, [createPeerConnection]);

  const leaveRoom = useCallback(async () => {
    const { code, peerId } = roomRef.current;
    cleanupAllConnections();
    roomRef.current = { code: null, peerId: null, isHost: false, hostPeerId: null };
    peersRef.current = [];
    statusRef.current = 'lobby';
    setRoomCode(null);
    setRoomName('');
    setRoomStatus('lobby');
    setMyPeerId(null);
    setHostPeerId(null);
    setIsHost(false);
    setPeers([]);
    setConnectedMap({});
    pingsRef.current = {};
    setPings({});
    if (code && peerId) {
      await leaveRtcRoom(code, peerId).catch(() => undefined);
    }
  }, [cleanupAllConnections]);

  useEffect(() => {
    return () => {
      cleanupAllConnections();
    };
  }, [cleanupAllConnections]);

  // Host ping heartbeat every 2s
  useEffect(() => {
    if (!roomCode || !isHost) return;
    const sendHeartbeat = () => {
      const now = performance.now();
      for (const p of peersRef.current) {
        if (p.peerId === roomRef.current.peerId) continue;
        sendReliableToPeer(p.peerId, { type: 'ping', ts: now });
      }
      broadcastReliable({ type: 'pings_sync', pings: pingsRef.current });
    };
    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 2000);
    return () => window.clearInterval(timer);
  }, [broadcastReliable, isHost, roomCode, sendReliableToPeer]);

  const openSse = useCallback((code: string, peerId: string) => {
    sseRef.current?.close();
    const es = new EventSource(buildRtcEventsUrl(code, peerId));
    sseRef.current = es;

    const applyPeers = (nextPeers: RtcPeerInfo[]) => {
      peersRef.current = nextPeers;
      setPeers(nextPeers);
    };

    es.addEventListener('connected', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        peers: RtcPeerInfo[];
        status?: RtcRoomStatus;
        hostPeerId?: string;
      };
      applyPeers(data.peers);
      if (data.status) {
        statusRef.current = data.status;
        setRoomStatus(data.status);
      }
      markPeerConnected(peerId, true);
    });

    es.addEventListener('peers-updated', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as { peers: RtcPeerInfo[] };
      applyPeers(data.peers);
    });

    es.addEventListener('room-status', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as { status: RtcRoomStatus };
      statusRef.current = data.status;
      setRoomStatus(data.status);
    });

    es.addEventListener('peer-joined', async (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        peerId: string;
        username: string;
        team?: CompactFieldTeam;
        peers: RtcPeerInfo[];
      };
      applyPeers(data.peers);
      if (roomRef.current.isHost && data.peerId !== peerId) {
        await connectOfferToPeer(code, peerId, data.peerId).catch(() => undefined);
      }
    });

    es.addEventListener('peer-left', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        peerId: string;
        peers: RtcPeerInfo[];
      };
      closePeerTransport(data.peerId);
      syncedPeersInMatchRef.current.delete(data.peerId);
      applyPeers(data.peers);
      if (roomRef.current.isHost && statusRef.current === 'playing') {
        const updatedSlots = cbRef.current.onPeerLeftInMatch(data.peerId);
        if (updatedSlots) {
          const leftName = data.peerId;
          void leftName;
          broadcastReliable({ type: 'slot_replaced', slots: updatedSlots });
        }
      }
    });

    es.addEventListener('host-changed', async (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        newHostPeerId: string;
        previousHostPeerId: string;
        peers: RtcPeerInfo[];
      };
      // Clean up connections to the previous host
      for (const remoteId of Array.from(pcsRef.current.keys())) {
        closePeerTransport(remoteId);
      }
      syncedPeersInMatchRef.current.clear();
      applyPeers(data.peers);

      const iAmNewHost = data.newHostPeerId === peerId;
      roomRef.current.isHost = iAmNewHost;
      roomRef.current.hostPeerId = data.newHostPeerId;
      setIsHost(iAmNewHost);
      setHostPeerId(data.newHostPeerId);

      if (iAmNewHost) {
        if (statusRef.current === 'playing') {
          cbRef.current.onPromotedToHost(
            data.newHostPeerId,
            new Set(data.peers.map((p) => p.peerId)),
          );
        }
        for (const p of data.peers) {
          if (p.peerId !== peerId) {
            await connectOfferToPeer(code, peerId, p.peerId).catch(() => undefined);
          }
        }
      }
    });

    es.addEventListener('room-closed', () => {
      setError('Phòng đã đóng.');
      void leaveRoom().then(() => cbRef.current.onRoomExited?.('Phòng đã đóng.'));
    });

    es.addEventListener('kicked', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as { reason?: string };
      const reason = data.reason || 'Bạn đã bị chủ phòng mời ra khỏi phòng.';
      void leaveRoom().then(() => {
        setError(reason);
        cbRef.current.onRoomExited?.(reason);
      });
    });

    es.addEventListener('relay', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        fromPeerId: string;
        message: unknown;
      };
      if (data.fromPeerId) {
        relayPeersRef.current.add(data.fromPeerId);
        markPeerConnected(data.fromPeerId, true);
      }
      if (typeof data.message === 'string') {
        handleWireMessage(data.message, data.fromPeerId);
      } else {
        handleWireObject(data.message as AnyWireMessage, data.fromPeerId);
      }
    });

    es.addEventListener('signal', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        fromPeerId: string;
        type: 'offer' | 'answer' | 'ice';
        payload: unknown;
      };
      const prevTask = signalQueueRef.current.get(data.fromPeerId) ?? Promise.resolve();
      const nextTask = prevTask.then(async () => {
        const pc = createPeerConnection(data.fromPeerId, false);
        if (data.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload as RTCSessionDescriptionInit));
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
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload as RTCSessionDescriptionInit));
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
      }).catch(() => undefined);
      signalQueueRef.current.set(data.fromPeerId, nextTask);
    });
  }, [
    broadcastReliable,
    closePeerTransport,
    connectOfferToPeer,
    createPeerConnection,
    flushPendingIce,
    handleWireMessage,
    handleWireObject,
    leaveRoom,
    markPeerConnected,
  ]);

  const listRooms = useCallback(async (): Promise<RtcRoomListItem[]> => {
    return listRtcRooms('compact-field');
  }, []);

  const createRoom = useCallback(async (opts: {
    roomName?: string;
    visibility: RtcRoomVisibility;
    team: CompactFieldTeam;
  }) => {
    setIsConnecting(true);
    setError(null);
    try {
      await leaveRoom();
      const res = await createRtcRoom({
        appId: 'compact-field',
        visibility: opts.visibility,
        roomName: opts.roomName,
        team: opts.team,
      });
      roomRef.current = {
        code: res.roomCode,
        peerId: res.peerId,
        isHost: true,
        hostPeerId: res.hostPeerId,
      };
      peersRef.current = res.peers;
      statusRef.current = 'lobby';
      setRoomCode(res.roomCode);
      setRoomName(res.roomName ?? '');
      setVisibility(res.visibility ?? opts.visibility);
      setRoomStatus('lobby');
      setMyPeerId(res.peerId);
      setHostPeerId(res.hostPeerId);
      setIsHost(true);
      setPeers(res.peers);
      setConnectedMap({ [res.peerId]: true });
      setPings({ [res.peerId]: 0 });
      openSse(res.roomCode, res.peerId);
      return res;
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Không thể tạo phòng'));
      return null;
    } finally {
      setIsConnecting(false);
    }
  }, [leaveRoom, openSse]);

  const joinRoom = useCallback(async (codeInput: string, team: CompactFieldTeam) => {
    const code = codeInput.trim().toUpperCase();
    if (!code) {
      setError('Vui lòng nhập mã phòng');
      return null;
    }
    setIsConnecting(true);
    setError(null);
    try {
      await leaveRoom();
      const res = await joinRtcRoom(code, { team });
      roomRef.current = {
        code: res.roomCode,
        peerId: res.peerId,
        isHost: false,
        hostPeerId: res.hostPeerId,
      };
      peersRef.current = res.peers;
      const status = res.status ?? 'lobby';
      statusRef.current = status;
      setRoomCode(res.roomCode);
      setRoomName(res.roomName ?? '');
      setVisibility(res.visibility ?? 'public');
      setRoomStatus(status);
      setMyPeerId(res.peerId);
      setHostPeerId(res.hostPeerId);
      setIsHost(false);
      setPeers(res.peers);
      setConnectedMap({ [res.peerId]: true });
      openSse(res.roomCode, res.peerId);

      if (status === 'playing') {
        const initialSlots = buildSlotsFromPeers(res.peers);
        cbRef.current.onMatchStarted({
          round: 1,
          slots: initialSlots,
          myFaction: team,
          isHost: false,
          myPeerId: res.peerId,
        });
      }
      return res;
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Không thể tham gia phòng'));
      return null;
    } finally {
      setIsConnecting(false);
    }
  }, [leaveRoom, openSse]);

  const switchTeam = useCallback(async (team: CompactFieldTeam) => {
    const { code, peerId } = roomRef.current;
    if (!code || !peerId || statusRef.current !== 'lobby') return;
    setError(null);
    try {
      const res = await updateRtcPeerTeam(code, peerId, team);
      peersRef.current = res.peers;
      setPeers(res.peers);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Không thể đổi phe'));
    }
  }, []);

  const kickPlayer = useCallback(async (targetPeerId: string) => {
    const { code, peerId, isHost: host } = roomRef.current;
    if (!code || !peerId || !host) return;
    try {
      await kickRtcPeer(code, peerId, targetPeerId);
    } catch (err) {
      setError(await extractAxiosErrorMessage(err, 'Không thể kick người chơi'));
    }
  }, []);

  const startMatch = useCallback(async () => {
    const { code, peerId, isHost: host } = roomRef.current;
    if (!code || !peerId || !host || statusRef.current === 'playing') return;

    const slots = buildSlotsFromPeers(peersRef.current);
    statusRef.current = 'playing';
    setRoomStatus('playing');
    syncedPeersInMatchRef.current.clear();
    for (const p of peersRef.current) {
      syncedPeersInMatchRef.current.add(p.peerId);
    }

    await updateRtcRoomStatus(code, peerId, 'playing').catch(() => undefined);
    broadcastReliable({ type: 'start_match', round: 1, slots });

    const mySlot = slots.find((s) => s.peerId === peerId);
    cbRef.current.onMatchStarted({
      round: 1,
      slots,
      myFaction: mySlot?.faction ?? 'soviet',
      isHost: true,
      myPeerId: peerId,
    });
  }, [broadcastReliable]);

  const sendWorldState = useCallback((packet: WorldStatePacket) => {
    if (!roomRef.current.isHost) return;
    const raw = JSON.stringify(packet);
    const relayTargets: string[] = [];
    for (const p of peersRef.current) {
      if (p.peerId === roomRef.current.peerId) continue;
      const dc = getUsableDataChannel(p.peerId, stateDcsRef.current);
      if (dc) {
        if (dc.bufferedAmount < 65536) {
          dc.send(raw);
        }
      } else {
        relayTargets.push(p.peerId);
      }
    }
    const now = performance.now();
    const { code, peerId } = roomRef.current;
    if (
      relayTargets.length > 0 &&
      code &&
      peerId &&
      !relayStateInFlightRef.current &&
      now - lastRelayStateAtRef.current >= 65
    ) {
      lastRelayStateAtRef.current = now;
      relayStateInFlightRef.current = true;
      void Promise.allSettled(
        relayTargets.map((targetPeerId) =>
          sendRtcRelay(code, { fromPeerId: peerId, targetPeerId, message: packet }),
        ),
      ).finally(() => {
        relayStateInFlightRef.current = false;
      });
    }
  }, [getUsableDataChannel]);

  const sendClientInput = useCallback((input: RemoteClientInput) => {
    const { code, peerId, isHost: host, hostPeerId: targetHost } = roomRef.current;
    if (host || !peerId || !targetHost) return;
    const msg: UnreliableMessage = { type: 'client_input', peerId, input };
    const dc = getUsableDataChannel(targetHost, stateDcsRef.current);
    if (dc) {
      if (dc.bufferedAmount < 65536) {
        dc.send(JSON.stringify(msg));
      }
      return;
    }
    const now = performance.now();
    if (code && !relayInputInFlightRef.current && now - lastRelayInputAtRef.current >= 50) {
      lastRelayInputAtRef.current = now;
      relayInputInFlightRef.current = true;
      void sendRtcRelay(code, { fromPeerId: peerId, targetPeerId: targetHost, message: msg })
        .catch(() => undefined)
        .finally(() => {
          relayInputInFlightRef.current = false;
        });
    }
  }, [getUsableDataChannel]);

  const sendShotFired = useCallback((packet: ShotFiredPacket) => {
    if (roomRef.current.isHost) broadcastReliable(packet);
  }, [broadcastReliable]);

  const sendHitEvent = useCallback((packet: HitEventPacket) => {
    if (roomRef.current.isHost) broadcastReliable(packet);
  }, [broadcastReliable]);

  const sendTreeKnock = useCallback((packet: TreeKnockPacket) => {
    if (roomRef.current.isHost) broadcastReliable(packet);
  }, [broadcastReliable]);

  const sendMatchReset = useCallback((round: number, fullSync: FullSyncPacket) => {
    if (roomRef.current.isHost) {
      broadcastReliable({ type: 'match_reset', round, fullSync });
    }
  }, [broadcastReliable]);

  const myPeer = peers.find((p) => p.peerId === myPeerId) ?? null;
  const myPing = myPeerId ? (pings[myPeerId] ?? 0) : 0;

  return {
    roomCode,
    roomName,
    visibility,
    roomStatus,
    myPeerId,
    hostPeerId,
    isHost,
    myTeam: (myPeer?.team ?? 'soviet') as Faction,
    myPing,
    peers,
    connectedMap,
    pings,
    isConnecting,
    error,
    setError,
    listRooms,
    createRoom,
    joinRoom,
    leaveRoom,
    switchTeam,
    kickPlayer,
    startMatch,
    sendWorldState,
    sendClientInput,
    sendShotFired,
    sendHitEvent,
    sendTreeKnock,
    sendMatchReset,
  };
}
