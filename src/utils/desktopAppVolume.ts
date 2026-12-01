import type { useDesktopStore } from '../store/useDesktopStore';

export function getDesktopAppVolume(
  { isSystemMuted, systemVolume, appVolumes }: ReturnType<typeof useDesktopStore.getState>,
  appId: string,
): number {
  return isSystemMuted ? 0 : (systemVolume / 100) * ((appVolumes[appId] ?? 100) / 100);
}
