import type { DesktopSettings } from '../api/progressApi';
import { DESKTOP_APPS } from '../data/desktopApps';
import { useDesktopStore } from './useDesktopStore';

type DesktopState = ReturnType<typeof useDesktopStore.getState>;
const appIds = DESKTOP_APPS.map((app) => app.id);
const scalarFields = [
  'iconSize', 'showDesktopIcons', 'autoArrangeIcons', 'alignToGrid', 'sortBy', 'brightness',
  'displayScale', 'systemVolume', 'isSystemMuted', 'soundEffectsEnabled', 'windowSoundsEnabled', 'startMenuTileIds',
] as const;
const appFields = ['iconPositions', 'freeIconPositions', 'shortcutLabels', 'tileSizes', 'appVolumes'] as const;

function flattenGroup(group: Record<string, unknown>, prefix: string): DesktopSettings {
  const result: DesktopSettings = {};
  for (const [key, value] of Object.entries(group)) {
    const path = `${prefix}.${key}`;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(result, flattenGroup(value as Record<string, unknown>, path));
    } else {
      result[path] = value;
    }
  }
  return result;
}

function diffGroup(patch: DesktopSettings, before: Record<string, unknown>, after: Record<string, unknown>) {
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(value) !== JSON.stringify(before[key])) patch[key] = value;
  }
}

let applyingProgress = false;

export function watchDesktopSettings(onChange: (patch: DesktopSettings) => void) {
  return useDesktopStore.subscribe((state, previous) => {
    if (applyingProgress) return;
    const patch: DesktopSettings = {};
    for (const field of scalarFields) {
      if (state[field] !== previous[field] &&
        (field !== 'startMenuTileIds' || JSON.stringify(state[field]) !== JSON.stringify(previous[field]))) {
        patch[field] = state[field];
      }
    }
    for (const field of appFields) {
      if (state[field] === previous[field]) continue;
      for (const id of field === 'appVolumes' ? [...appIds, 'system-sounds'] : appIds) {
        if (JSON.stringify(state[field][id]) !== JSON.stringify(previous[field][id])) {
          patch[`${field}.${id}`] = state[field][id] ?? null;
        }
      }
    }
    for (const field of ['taskbarSettings', 'startMenuSettings'] as const) {
      if (state[field] === previous[field]) continue;
      diffGroup(patch, flattenGroup({ ...previous[field] }, field), flattenGroup({ ...state[field] }, field));
    }
    if (state.personalizationSettings.accentColor !== previous.personalizationSettings.accentColor) {
      patch.accentColor = state.personalizationSettings.accentColor;
    }
    if (Object.keys(patch).length > 0) onChange(patch);
  });
}

export function applyDesktopSettings(settings: DesktopSettings) {
  const state = useDesktopStore.getState();
  const patch: Partial<DesktopState> = {};
  for (const field of scalarFields) {
    if (Object.hasOwn(settings, field) && JSON.stringify(settings[field]) !== JSON.stringify(state[field])) {
      Object.assign(patch, { [field]: settings[field] });
    }
  }
  for (const field of appFields) {
    let values: Record<string, unknown> | undefined;
    for (const id of field === 'appVolumes' ? [...appIds, 'system-sounds'] : appIds) {
      const key = `${field}.${id}`;
      const value = settings[key];
      if (!Object.hasOwn(settings, key) || JSON.stringify(value ?? undefined) === JSON.stringify(state[field][id])) continue;
      values ??= { ...state[field] };
      if (value === null) delete values[id];
      else values[id] = value;
    }
    if (values) Object.assign(patch, { [field]: values });
  }

  const taskbar = { ...state.taskbarSettings, toolbars: { ...state.taskbarSettings.toolbars }, systemIcons: { ...state.taskbarSettings.systemIcons } };
  const start = { ...state.startMenuSettings };
  for (const [groupName, group] of [
    ['taskbarSettings', taskbar], ['startMenuSettings', start],
    ['taskbarSettings.toolbars', taskbar.toolbars], ['taskbarSettings.systemIcons', taskbar.systemIcons],
  ] as const) {
    for (const [key, current] of Object.entries(group)) {
      if (current && typeof current === 'object' && !Array.isArray(current)) continue;
      const field = `${groupName}.${key}`;
      if (Object.hasOwn(settings, field) && JSON.stringify(settings[field]) !== JSON.stringify(current)) {
        Object.assign(group, { [key]: settings[field] });
        if (groupName === 'startMenuSettings') patch.startMenuSettings = start;
        else patch.taskbarSettings = taskbar;
      }
    }
  }

  if (typeof settings.accentColor === 'string' && settings.accentColor !== state.personalizationSettings.accentColor) {
    patch.personalizationSettings = { ...state.personalizationSettings, accentColor: settings.accentColor };
  }
  if (patch.shortcutLabels) {
    const originalTitles = new Map(DESKTOP_APPS.map((app) => [app.id, app.name]));
    patch.windows = state.windows.map((window) => {
      const title = patch.shortcutLabels![window.id];
      const removed = state.shortcutLabels[window.id] && !title;
      return title || removed ? { ...window, title: title ?? originalTitles.get(window.id) ?? window.title } : window;
    });
  }
  if (Object.keys(patch).length === 0) return;
  applyingProgress = true;
  try {
    useDesktopStore.setState(patch);
  } finally {
    applyingProgress = false;
  }
}
