import { apiClient } from './http';
import type { UserType } from './authApi';

export interface AdminAppCatalogItem {
  id: string;
  name: string;
  category: 'system' | 'productivity' | 'media' | 'developer';
}

export interface AdminRole {
  id: number;
  name: string;
  description: string;
  isSystem: boolean;
  createdAt: string;
  appIds: string[];
}

export interface AdminUser {
  id: string;
  username: string;
  userType: UserType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  roles: Array<{ id: number; name: string }>;
}

export type ActivityType = 'sign_in' | 'app_opened' | 'sessions_revoked' | 'account_disabled' | 'account_enabled';

export interface ActivityLog {
  id: string;
  username: string;
  occurredAt: string;
  event: ActivityType;
  appId: string | null;
  targetUsername: string | null;
}

export interface ActivityFilters {
  username?: string;
  event?: ActivityType;
  from?: string;
  to?: string;
}

export async function fetchAdminActivity(filters: ActivityFilters, cursor: string | null, signal: AbortSignal) {
  const { data } = await apiClient.get<{ logs: ActivityLog[]; nextCursor: string | null }>('/api/admin/activity', {
    params: { ...filters, cursor: cursor ?? undefined }, signal,
  });
  return data;
}

export async function revokeAdminUserSessions(id: string) {
  await apiClient.post(`/api/admin/users/${id}/revoke-sessions`);
}

export async function fetchAdminApps(): Promise<AdminAppCatalogItem[]> {
  const { data } = await apiClient.get<{ apps: AdminAppCatalogItem[] }>('/api/admin/apps');
  return data.apps;
}

export async function fetchAdminRoles(): Promise<AdminRole[]> {
  const { data } = await apiClient.get<{ roles: AdminRole[] }>('/api/admin/roles');
  return data.roles;
}

export async function createAdminRole(payload: {
  name: string;
  description: string;
  appIds: string[];
}): Promise<AdminRole> {
  const { data } = await apiClient.post<{ role: AdminRole }>('/api/admin/roles', payload);
  return data.role;
}

export async function updateAdminRole(
  id: number,
  payload: {
    name?: string;
    description?: string;
    appIds?: string[];
  },
): Promise<AdminRole> {
  const { data } = await apiClient.patch<{ role: AdminRole }>(`/api/admin/roles/${id}`, payload);
  return data.role;
}

export async function deleteAdminRole(id: number): Promise<void> {
  await apiClient.delete(`/api/admin/roles/${id}`);
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  const { data } = await apiClient.get<{ users: AdminUser[] }>('/api/admin/users');
  return data.users;
}

export async function createAdminUser(payload: {
  username: string;
  password: string;
  isActive?: boolean;
  roleIds: number[];
}): Promise<AdminUser> {
  const { data } = await apiClient.post<{ user: AdminUser }>('/api/admin/users', payload);
  return data.user;
}

export async function updateAdminUser(
  id: string,
  payload: {
    password?: string;
    isActive?: boolean;
    roleIds?: number[];
  },
): Promise<AdminUser> {
  const { data } = await apiClient.patch<{ user: AdminUser }>(`/api/admin/users/${id}`, payload);
  return data.user;
}

export async function deleteAdminUser(id: string): Promise<void> {
  await apiClient.delete(`/api/admin/users/${id}`);
}
