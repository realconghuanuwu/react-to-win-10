import { apiClient, getApiToken } from './http';

export type RtcAppId = 'magic-tiles' | 'compact-field';
export type CompactFieldTeam = 'soviet' | 'germany';
export type RtcRoomStatus = 'lobby' | 'playing';
export type RtcRoomVisibility = 'public' | 'private';

export interface RtcPeerInfo {
  prefersPuma?: boolean;
  peerId: string;
  username: string;
  isHost: boolean;
  team?: CompactFieldTeam;
}

export interface RtcRoomListItem {
  roomCode: string | null;
  appId?: RtcAppId;
  roomName?: string;
  visibility: RtcRoomVisibility;
  status?: RtcRoomStatus;
  hostUsername: string;
  playerCount: number;
  maxPlayers: number;
  teamSize?: number;
  teamCounts?: { soviet: number; germany: number };
  createdAt: number;
}

export interface RtcRoomInfo extends Omit<RtcRoomListItem, 'roomCode'> {
  roomCode: string;
}

export interface RtcRoomResponse {
  roomCode: string;
  appId?: RtcAppId;
  roomName?: string;
  visibility?: RtcRoomVisibility;
  status?: RtcRoomStatus;
  maxPlayers?: number;
  teamSize?: number;
  peerId: string;
  hostPeerId: string;
  peers: RtcPeerInfo[];
}

export async function listRtcRooms(appId: RtcAppId = 'magic-tiles'): Promise<RtcRoomListItem[]> {
  const { data } = await apiClient.get<{ rooms: RtcRoomListItem[] }>('/api/rtc/rooms', {
    params: { appId },
  });
  return data.rooms ?? [];
}

export async function getRtcRoomInfo(roomCode: string): Promise<RtcRoomInfo> {
  const code = roomCode.trim().toUpperCase();
  const { data } = await apiClient.get<RtcRoomInfo>(`/api/rtc/rooms/${code}/info`);
  return data;
}

export async function createRtcRoom(options?: {
  appId?: RtcAppId;
  visibility?: RtcRoomVisibility;
  roomName?: string;
  team?: CompactFieldTeam;
  prefersPuma?: boolean;
  teamSize?: number;
}): Promise<RtcRoomResponse> {
  const { data } = await apiClient.post<RtcRoomResponse>('/api/rtc/rooms', options ?? {});
  return data;
}

export async function joinRtcRoom(
  roomCode: string,
  options?: { team?: CompactFieldTeam; prefersPuma?: boolean },
): Promise<RtcRoomResponse> {
  const code = roomCode.trim().toUpperCase();
  const { data } = await apiClient.post<RtcRoomResponse>(`/api/rtc/rooms/${code}/join`, options ?? {});
  return data;
}

export async function updateRtcPeerTeam(
  roomCode: string,
  peerId: string,
  team: CompactFieldTeam,
): Promise<{ ok: boolean; peers: RtcPeerInfo[] }> {
  const code = roomCode.trim().toUpperCase();
  const { data } = await apiClient.post<{ ok: boolean; peers: RtcPeerInfo[] }>(
    `/api/rtc/rooms/${code}/team`,
    { peerId, team },
  );
  return data;
}

export async function updateRtcRoomStatus(
  roomCode: string,
  peerId: string,
  status: RtcRoomStatus,
): Promise<void> {
  const code = roomCode.trim().toUpperCase();
  await apiClient.post(`/api/rtc/rooms/${code}/status`, { peerId, status });
}

export async function kickRtcPeer(
  roomCode: string,
  peerId: string,
  targetPeerId: string,
): Promise<void> {
  await apiClient.post(`/api/rtc/rooms/${roomCode}/kick`, { peerId, targetPeerId });
}

export async function transferRtcHost(
  roomCode: string,
  peerId: string,
  targetPeerId: string,
): Promise<{ ok: boolean; hostPeerId: string; peers: RtcPeerInfo[] }> {
  const code = roomCode.trim().toUpperCase();
  const { data } = await apiClient.post<{ ok: boolean; hostPeerId: string; peers: RtcPeerInfo[] }>(
    `/api/rtc/rooms/${code}/transfer-host`,
    { peerId, targetPeerId },
  );
  return data;
}

export async function sendRtcSignal(
  roomCode: string,
  payload: {
    fromPeerId: string;
    targetPeerId: string;
    type: 'offer' | 'answer' | 'ice';
    payload: unknown;
  },
): Promise<void> {
  await apiClient.post(`/api/rtc/rooms/${roomCode}/signal`, payload);
}

export async function leaveRtcRoom(roomCode: string, peerId: string): Promise<void> {
  await apiClient.post(`/api/rtc/rooms/${roomCode}/leave`, { peerId });
}

export async function sendRtcRelay(
  roomCode: string,
  payload: {
    fromPeerId: string;
    targetPeerId?: string;
    message: unknown;
  },
): Promise<void> {
  await apiClient.post(`/api/rtc/rooms/${roomCode}/relay`, payload);
}

export function buildRtcEventsUrl(roomCode: string, peerId: string): string {
  const base = (apiClient.defaults.baseURL ?? '').replace(/\/+$/, '');
  const token = getApiToken() ?? '';
  const params = new URLSearchParams({ peerId, token });
  return `${base}/api/rtc/rooms/${roomCode}/events?${params.toString()}`;
}

export async function openCompactFieldGameSocket(roomCode: string, peerId: string): Promise<WebSocket> {
  const path = `/api/rtc/rooms/${encodeURIComponent(roomCode)}`;
  const { data } = await apiClient.post<{ ticket: string }>(`${path}/game-ticket`, { peerId }, { timeout: 8000 });
  const base = (apiClient.defaults.baseURL ?? '').replace(/\/+$/, '');
  const url = new URL(`${base}${path}/game`, window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ peerId, ticket: data.ticket }).toString();
  return new WebSocket(url);
}
