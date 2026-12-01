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

export async function checkCurrentSession(signal: AbortSignal) {
  await apiClient.get('/api/auth/session', { signal, timeout: 4_500 });
}
