import { create } from 'zustand';
import {
  fetchCurrentSession,
  loginWithCredentials,
  signUpWithCredentials,
  type AuthSessionResponse,
} from '../api/authApi';
import { AUTH_TOKEN_STORAGE_KEY, extractAxiosErrorMessage, setApiToken, setUnauthorizedHandler } from '../api/http';
import { queryClient } from '../api/queryClient';
import { setStorageAccount } from '../db/accountStorage';
import { clearLegacyStorage } from '../db/clearLegacyStorage';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

interface AuthState {
  status: AuthStatus;
  token: string | null;
  user: AuthSessionResponse['user'] | null;
  roles: AuthSessionResponse['roles'];
  allowedApps: string[];
  error: string | null;
  setupError: string | null;
  setupBlocked: boolean;
  isSubmitting: boolean;
  initialize: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  signUp: (username: string, password: string) => Promise<boolean>;
  refreshSession: () => Promise<void>;
  logout: () => void;
  clearError: () => void;
}

const signedOut = { token: null, user: null, roles: [], allowedApps: [], error: null, isSubmitting: false };

export const useAuthStore = create<AuthState>((set, get) => {
  let initializing: Promise<void> | null = null;

  const applySession = (session: AuthSessionResponse, token: string) => {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    setStorageAccount(session.user.id);
    setApiToken(token);
    set({
      status: 'authenticated', token, user: session.user, roles: session.roles,
      allowedApps: session.allowedApps, error: null, isSubmitting: false,
    });
  };

  const logout = () => {
    const { token, user } = get();
    setApiToken(null);
    if (window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) === token) {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
    queryClient.clear();
    set({ ...signedOut, status: 'unauthenticated' });
    // The desktop stores and asynchronous file operations are bound to one account per page.
    if (user) window.location.reload();
  };

  setUnauthorizedHandler(logout);

  const submit = (request: typeof loginWithCredentials, fallback: string) =>
    async (username: string, password: string) => {
      if (get().isSubmitting || get().status !== 'unauthenticated') return false;
      set({ isSubmitting: true, error: null });
      try {
        const session = await request(username, password);
        if (!session.token) throw new Error(fallback);
        applySession(session, session.token);
        return true;
      } catch (err) {
        set({ isSubmitting: false, error: await extractAxiosErrorMessage(err, fallback) });
        return false;
      }
    };

  return {
    ...signedOut,
    status: 'checking',
    setupError: null,
    setupBlocked: false,
    initialize: () => {
      if (initializing) return initializing;
      set({ status: 'checking', setupError: null, setupBlocked: false });
      initializing = (async () => {
        try {
          await clearLegacyStorage(() => set({ setupBlocked: true }));
        } catch {
          set({ setupBlocked: false, setupError: 'Storage setup failed. Check browser storage and try again.' });
          return;
        }
        set({ setupBlocked: false });
        const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
        if (!token) {
          set({ ...signedOut, status: 'unauthenticated' });
          return;
        }
        setApiToken(token);
        set({ token });
        try {
          const session = await fetchCurrentSession();
          if (get().token === token) applySession(session, token);
        } catch {
          if (get().token === token) {
            setApiToken(null);
            set({ ...signedOut, status: 'unauthenticated', error: 'Sign in to reconnect to your account.' });
          }
        }
      })().finally(() => { initializing = null; });
      return initializing;
    },
    login: submit(loginWithCredentials, 'Sign-in failed.'),
    signUp: submit(signUpWithCredentials, 'Account creation failed.'),
    refreshSession: async () => {
      const { token } = get();
      if (!token) return;
      try {
        const session = await fetchCurrentSession();
        if (get().token === token) applySession(session, token);
      } catch {
        // The API interceptor handles expired sessions. Temporary network errors keep the current session.
      }
    },
    logout,
    clearError: () => set({ error: null }),
  };
});

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== AUTH_TOKEN_STORAGE_KEY) return;
    const { status, token } = useAuthStore.getState();
    if ((status === 'authenticated' || token) && event.newValue !== token) {
      setApiToken(null);
      window.location.reload();
    }
  });
}
