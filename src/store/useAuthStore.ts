import { create } from 'zustand';
import {
  fetchCurrentSession,
  loginGuestSession,
  loginWithCredentials,
  type AuthRoleRef,
  type AuthSessionResponse,
  type AuthUser,
} from '../api/authApi';
import {
  AUTH_TOKEN_STORAGE_KEY,
  extractAxiosErrorMessage,
  setUnauthorizedHandler,
} from '../api/http';
import { queryClient } from '../api/queryClient';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

interface AuthState {
  status: AuthStatus;
  token: string | null;
  user: AuthUser | null;
  roles: AuthRoleRef[];
  allowedApps: string[];
  error: string | null;
  isSubmitting: boolean;
  initialize: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  loginAsGuest: () => Promise<boolean>;
  refreshSession: () => Promise<void>;
  logout: () => void;
  clearError: () => void;
}

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
}

function writeStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  }
}

export const useAuthStore = create<AuthState>((set, get) => {
  const applySession = (session: AuthSessionResponse, tokenOverride?: string) => {
    const nextToken = tokenOverride ?? session.token ?? get().token;
    if (nextToken) {
      writeStoredToken(nextToken);
    }
    set({
      status: 'authenticated',
      token: nextToken ?? null,
      user: session.user,
      roles: session.roles,
      allowedApps: session.allowedApps,
      error: null,
      isSubmitting: false,
    });
  };

  const logout = () => {
    writeStoredToken(null);
    queryClient.clear();
    set({
      status: 'unauthenticated',
      token: null,
      user: null,
      roles: [],
      allowedApps: [],
      error: null,
      isSubmitting: false,
    });
  };

  setUnauthorizedHandler(logout);

  return {
    status: 'checking',
    token: readStoredToken(),
    user: null,
    roles: [],
    allowedApps: [],
    error: null,
    isSubmitting: false,

    initialize: async () => {
      const token = readStoredToken();
      if (!token) {
        set({ status: 'unauthenticated', token: null });
        return;
      }
      set({ status: 'checking', token });
      try {
        const session = await fetchCurrentSession();
        applySession(session, token);
      } catch {
        logout();
      }
    },

    login: async (username: string, password: string) => {
      set({ isSubmitting: true, error: null });
      try {
        const session = await loginWithCredentials(username, password);
        applySession(session);
        return true;
      } catch (err) {
        const msg = await extractAxiosErrorMessage(err, 'Sign-in failed');
        set({ isSubmitting: false, error: msg });
        return false;
      }
    },

    loginAsGuest: async () => {
      set({ isSubmitting: true, error: null });
      try {
        const session = await loginGuestSession();
        applySession(session);
        return true;
      } catch (err) {
        const msg = await extractAxiosErrorMessage(err, 'Guest sign-in failed');
        set({ isSubmitting: false, error: msg });
        return false;
      }
    },

    refreshSession: async () => {
      const token = get().token ?? readStoredToken();
      if (!token) return;
      try {
        const session = await fetchCurrentSession();
        applySession(session, token);
      } catch {
        logout();
      }
    },

    logout,
    clearError: () => set({ error: null }),
  };
});
