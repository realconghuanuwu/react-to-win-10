const CLEANUP_KEY = 'win10_legacy_cleanup_v1';
const legacyKeys = [
  'win10_auth_token', 'win10_fs_v1', 'win10_desktop_layout_v1', 'win10_brightness_v1',
  'win10_lock_pin_v1', 'win10_user_name_v1', 'win10_system_volume_v1', 'win10_sound_effects_v1',
  'win10_window_sounds_v1', 'win10_chrome_bookmarks_v1', 'win10_chrome_history_v1',
  'win10-code-studio-project', 'win10_pvp_guest_name', 'win10_magic_tiles_midi_best_v2',
  'win10_magic_tiles_v3:stats', 'win10_magic_tiles_v3:volume', 'magic_tiles_v1:stats', 'magic_tiles_v1:volume',
];

export async function clearLegacyStorage(onBlocked: () => void) {
  const storage = window.localStorage;
  if (storage.getItem(CLEANUP_KEY) === 'done') return;

  if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('win10_db');
      request.onblocked = onBlocked;
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });
  }

  for (const key of Object.keys(storage)) {
    if (legacyKeys.includes(key) || key.startsWith('win10_window_maximized_v1:')) storage.removeItem(key);
  }
  storage.setItem(CLEANUP_KEY, 'done');
}
