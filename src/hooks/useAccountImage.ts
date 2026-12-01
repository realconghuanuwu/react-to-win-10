import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchAccountImage, saveAccountImage, type AccountImageKind } from '../api/accountImagesApi';
import { extractAxiosErrorMessage } from '../api/http';
import { queryKeys } from '../api/queryClient';
import { useAuthStore } from '../store/useAuthStore';
import { useDesktopStore } from '../store/useDesktopStore';

export function useAccountImage(kind: AccountImageKind, enabled = true) {
  const accountId = useAuthStore((state) => state.user?.id);
  return useQuery({
    queryKey: ['account-image', accountId, kind],
    queryFn: ({ signal }) => fetchAccountImage(kind, signal),
    enabled: enabled && Boolean(accountId),
    refetchOnWindowFocus: true,
  });
}

export function useSaveAccountImage(kind: AccountImageKind) {
  const accountId = useAuthStore((state) => state.user?.id);
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (source: Blob) => {
      if (!accountId || !token) throw new Error('Sign in to save an image.');
      const controller = new AbortController();
      const unsubscribe = useAuthStore.subscribe((state) => {
        if (state.token !== token) controller.abort();
      });
      try {
        if (useAuthStore.getState().token !== token) controller.abort();
        return await saveAccountImage(kind, source, controller.signal);
      } catch (error) {
        throw new Error(await extractAxiosErrorMessage(error, 'Could not save the image.'));
      } finally {
        unsubscribe();
      }
    },
    onSuccess: async (url) => {
      const queryKey = ['account-image', accountId, kind];
      await queryClient.cancelQueries({ queryKey });
      if (useAuthStore.getState().token !== token) return;
      queryClient.setQueryData(queryKey, url);
      if (kind === 'wallpaper') {
        useDesktopStore.getState().updatePersonalizationSettings({
          backgroundType: 'picture',
          useAccountWallpaper: true,
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: queryKeys.pianoLeaderboard });
      }
    },
  });
}
