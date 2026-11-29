import { apiClient, AUTH_TOKEN_STORAGE_KEY } from './http';

export interface RtcPeerInfo {
  peerId: string;
  username: string;
  isHost: boolean;
}

export interface RtcRoomResponse {
  roomCode: string;
  peerId: string;
  hostPeerId: string;
  peers: RtcPeerInfo[];
}

export async function createRtcRoom(): Promise<RtcRoomResponse> {
  const { data } = await apiClient.post<RtcRoomResponse>('/api/rtc/rooms');
  return data;
}

export async function joinRtcRoom(roomCode: string): Promise<RtcRoomResponse> {
  const code = roomCode.trim().toUpperCase();
  const { data } = await apiClient.post<RtcRoomResponse>(`/api/rtc/rooms/${code}/join`);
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
  const token =
    typeof window !== 'undefined' ? window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) ?? '' : '';
  const params = new URLSearchParams({ peerId, token });
  return `${base}/api/rtc/rooms/${roomCode}/events?${params.toString()}`;
}
