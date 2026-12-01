import { apiClient } from './http';

export type UserType = 'sadmin' | 'rbac';

export interface AuthUser {
  id: string;
  username: string;
  userType: UserType;
}

export interface AuthRoleRef {
  id: number;
  name: string;
}

export interface AuthSessionResponse {
  token?: string;
  user: AuthUser;
  roles: AuthRoleRef[];
  allowedApps: string[];
}

export async function loginWithCredentials(
  username: string,
  password: string,
): Promise<AuthSessionResponse> {
  const { data } = await apiClient.post<AuthSessionResponse>('/api/auth/login', {
    username,
    password,
  });
  return data;
}

export async function signUpWithCredentials(username: string, password: string): Promise<AuthSessionResponse> {
  const { data } = await apiClient.post<AuthSessionResponse>('/api/auth/signup', { username, password });
  return data;
}

export async function fetchCurrentSession(): Promise<AuthSessionResponse> {
  const { data } = await apiClient.get<AuthSessionResponse>('/api/auth/me');
  return data;
}

export async function watchSessionEvents(token: string, controller: AbortController) {
  let timeout: number | undefined;
  function expectHeartbeat() {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => controller.abort(), 45_000);
  }
  expectHeartbeat();
  try {
    const response = await fetch(apiClient.getUri({ url: '/api/auth/session/events' }), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (response.status === 401) {
      const body = await response.json().catch(() => null);
      return body?.code === 'SESSION_REVOKED' ? 'revoked' : 'unauthorized';
    }
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      throw new Error('Session stream unavailable');
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return 'closed';
        expectHeartbeat();
        const events = (pending + value).split(/\r?\n\r?\n/);
        pending = events.pop() ?? '';
        if (events.some((event) => /^event: ?session_revoked\r?$/m.test(event))) return 'revoked';
        if (pending.length > 16_384) throw new Error('Invalid session stream');
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  } finally {
    window.clearTimeout(timeout);
  }
}
