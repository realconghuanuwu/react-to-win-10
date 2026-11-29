import axios, { type AxiosInstance } from 'axios';

export const AUTH_TOKEN_STORAGE_KEY = 'win10_auth_token';

const apiBase = (import.meta.env.VITE_API_BASE ?? import.meta.env.VITE_YT_API_BASE ?? '')
  .trim()
  .replace(/\/+$/, '');

export const apiClient = axios.create({
  baseURL: apiBase,
});

export const ytApiClient = axios.create({
  baseURL: apiBase,
});

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function attachAuthInterceptors(client: AxiosInstance): void {
  client.interceptors.request.use((config) => {
    const token =
      typeof window !== 'undefined' ? window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) : null;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    (error) => {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        const url = error.config?.url ?? '';
        const isLoginAttempt =
          url.includes('/api/auth/login') || url.includes('/api/auth/guest');
        if (!isLoginAttempt) {
          unauthorizedHandler?.();
        }
      }
      return Promise.reject(error);
    },
  );
}

attachAuthInterceptors(apiClient);
attachAuthInterceptors(ytApiClient);

export async function extractAxiosErrorMessage(
  err: unknown,
  fallback: string,
): Promise<string> {
  if (axios.isAxiosError(err)) {
    const data: unknown = err.response?.data;
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text()) as { error?: unknown };
        if (typeof parsed?.error === 'string' && parsed.error) {
          return parsed.error;
        }
      } catch {
        // Ignore non-JSON error blob
      }
    } else if (
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string' &&
      (data as { error: string }).error
    ) {
      return (data as { error: string }).error;
    }

    if (err.response?.status) {
      return `${fallback} (${err.response.status})`;
    }
    if (err.message) {
      return err.message;
    }
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
