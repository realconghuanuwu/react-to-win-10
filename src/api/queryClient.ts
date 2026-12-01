import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
    mutations: {
      retry: 0,
    },
  },
});

export const queryKeys = {
  authMe: ['auth', 'me'] as const,
  adminApps: ['admin', 'apps'] as const,
  adminRoles: ['admin', 'roles'] as const,
  adminUsers: ['admin', 'users'] as const,
  adminActivity: ['admin', 'activity'] as const,
  pianoLeaderboard: ['piano', 'leaderboard'] as const,
};
