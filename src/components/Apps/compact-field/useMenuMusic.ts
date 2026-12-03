import { useEffect, type RefObject } from 'react';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { getDesktopAppVolume } from '../../../utils/desktopAppVolume';

const [menuTrack] = Object.values(import.meta.glob<string>('./hangar-music.{mp3,ogg,wav}', {
  eager: true,
  import: 'default',
  query: '?url',
}));

export function useMenuMusic(root: RefObject<HTMLDivElement | null>, windowId: string, enabled: boolean) {
  useEffect(() => {
    const host = root.current;
    if (!enabled || !host || !menuTrack) return;

    const audio = new Audio(menuTrack);
    audio.loop = true;
    let wasAllowed = false;

    function syncPlayback(state: ReturnType<typeof useDesktopStore.getState>, retry = false) {
      const volume = getDesktopAppVolume(state, 'compact-field') * 0.35;
      if (audio.volume !== volume) audio.volume = volume;
      const allowed = volume > 0 && !document.hidden && state.activeAppId === windowId &&
        !state.isLockScreenOpen && !state.isPeekingDesktop;
      if (!allowed) {
        if (!audio.paused) audio.pause();
      } else if (audio.paused && (!wasAllowed || retry)) {
        void audio.play().catch(() => {});
      }
      wasAllowed = allowed;
    }

    const retryPlayback = () => syncPlayback(useDesktopStore.getState(), true);
    const unsubscribe = useDesktopStore.subscribe((state) => syncPlayback(state));
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    host.addEventListener('click', retryPlayback, options);
    host.addEventListener('keydown', retryPlayback, options);
    document.addEventListener('visibilitychange', retryPlayback, options);
    syncPlayback(useDesktopStore.getState());

    return () => {
      listeners.abort();
      unsubscribe();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
  }, [enabled, root, windowId]);
}
