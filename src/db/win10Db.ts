import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { getFileSizeBytes } from '../utils/fileStorage';
import type { DesktopSettings, PianoHistoryPage, PianoRun } from '../api/progressApi';
import type { PlayerProfileStats } from '../modules/magic-tiles/types';
import { getStorageAccount } from './accountStorage';
import type {
  FsNode,
  GridSlot,
  PersistedDesktopLayout,
  PersonalizationSettings,
  TaskbarSettings,
} from './types';

export const DB_NAME = 'win10_account_db';
export const DB_VERSION = 1;
export const FS_STORE = 'fs_nodes';
export const DESKTOP_STORE = 'desktop_state';
export const MEDIA_STORE = 'media_blobs';
export const DESKTOP_LAYOUT_KEY = 'desktop_layout_v1';
export const TASKBAR_SETTINGS_KEY = 'taskbar_settings_v1';
export const PERSONALIZATION_SETTINGS_KEY = 'personalization_settings_v1';

type ProgressChange =
  | { kind: 'desktop'; patch: DesktopSettings }
  | { kind: 'piano'; run: PianoRun }
  | { kind: 'app_opened'; appId: string; occurredAt: number };
export type ProgressEntry = ProgressChange & { id: string; createdAt: number };
export interface ProgressCache {
  desktop?: DesktopSettings;
  piano?: PlayerProfileStats;
  history?: PianoHistoryPage;
}

export const DEFAULT_IDB_QUOTA_BYTES = 1024 * 1024 * 1024; // 1.00 GB fallback when navigator.storage.estimate is unavailable

interface DesktopLayoutRecord extends PersistedDesktopLayout {
  key: string;
}

interface TaskbarSettingsRecord {
  key: string;
  settings: TaskbarSettings;
}

interface PersonalizationSettingsRecord {
  key: string;
  settings: PersonalizationSettings;
}

interface MediaBlobRecord {
  id: string;
  blob: Blob;
}

interface Win10DBSchema extends DBSchema {
  [FS_STORE]: {
    key: string;
    value: FsNode;
  };
  [DESKTOP_STORE]: {
    key: string;
    value: DesktopLayoutRecord | TaskbarSettingsRecord | PersonalizationSettingsRecord;
  };
  [MEDIA_STORE]: {
    key: string;
    value: MediaBlobRecord;
  };
  progress_cache: { key: 'latest'; value: ProgressCache };
  progress_outbox: { key: string; value: ProgressEntry };
}

let dbPromise: Promise<IDBPDatabase<Win10DBSchema> | null> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function getAccountDb(): Promise<IDBPDatabase<Win10DBSchema> | null> {
  const accountId = getStorageAccount();
  if (!accountId || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = openDB<Win10DBSchema>(`${DB_NAME}:${accountId}`, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(FS_STORE)) {
          db.createObjectStore(FS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DESKTOP_STORE)) {
          db.createObjectStore(DESKTOP_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
        }
        db.createObjectStore('progress_cache');
        db.createObjectStore('progress_outbox', { keyPath: 'id' });
      },
    }).catch(() => {
      dbPromise = null;
      return null;
    });
  }
  return dbPromise;
}

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => undefined);
  return next;
}

function hasValidCoreNodes(nodes: Record<string, FsNode>): boolean {
  return Boolean(
    nodes['this-pc'] && nodes['drive-c'] && nodes['drive-d'] && nodes['recycle-bin'],
  );
}

export function measureNodesBytes(nodes: Record<string, FsNode>): number {
  const serialized = JSON.stringify(nodes);
  const blobs = new Map<string, number>();
  for (const node of Object.values(nodes)) {
    if (node.kind !== 'file' || !node.blobId) continue;
    blobs.set(node.blobId, Math.max(blobs.get(node.blobId) ?? 0, getFileSizeBytes(node)));
  }
  // Blob-backed copies share a stored object. Text content is already in the JSON.
  return new TextEncoder().encode(serialized).length +
    [...blobs.values()].reduce((sum, bytes) => sum + bytes, 0);
}

export async function estimateStorageStats(
  nodes: Record<string, FsNode>,
): Promise<{ usedBytes: number; quotaBytes: number }> {
  const measuredBytes = measureNodesBytes(nodes);
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      const quotaBytes =
        estimate.quota && estimate.quota > 0 ? estimate.quota : DEFAULT_IDB_QUOTA_BYTES;
      const usedBytes = Math.max(estimate.usage ?? 0, measuredBytes);
      return { usedBytes, quotaBytes };
    } catch {
      // Fallback below
    }
  }
  return {
    usedBytes: measuredBytes,
    quotaBytes: DEFAULT_IDB_QUOTA_BYTES,
  };
}

export async function saveAllFileSystemNodes(
  nodes: Record<string, FsNode>,
  unusedBlobIds: string[] = [],
): Promise<void> {
  return enqueueWrite(async () => {
    const db = await getAccountDb();
    if (!db) throw new Error('Local file storage is unavailable.');
    const tx = db.transaction([FS_STORE, MEDIA_STORE], 'readwrite');
    const files = tx.objectStore(FS_STORE);
    const media = tx.objectStore(MEDIA_STORE);
    await files.clear();
    await Promise.all([
      ...Object.values(nodes).map((node) => files.put(node)),
      ...unusedBlobIds.map((id) => media.delete(id)),
      tx.done,
    ]);
  });
}

export async function loadOrInitFileSystemNodes(
  defaultNodes: Record<string, FsNode>,
): Promise<Record<string, FsNode>> {
  const db = await getAccountDb();
  if (!db) return defaultNodes;

  try {
    const rows = await db.getAll(FS_STORE);
    if (rows.length > 0) {
      const record: Record<string, FsNode> = {};
      for (const node of rows) {
        record[node.id] = node;
      }
      if (hasValidCoreNodes(record)) {
        return record;
      }
      const repaired = { ...defaultNodes, ...record };
      await saveAllFileSystemNodes(repaired);
      return repaired;
    }

    await saveAllFileSystemNodes(defaultNodes);
    return defaultNodes;
  } catch {
    return defaultNodes;
  }
}

export async function saveDesktopLayout(layout: PersistedDesktopLayout): Promise<void> {
  return enqueueWrite(async () => {
    const db = await getAccountDb();
    if (!db) return;
    await db.put(DESKTOP_STORE, {
      key: DESKTOP_LAYOUT_KEY,
      positions: layout.positions,
      labels: layout.labels,
    });
  });
}

export async function loadOrInitDesktopLayout(
  defaultPositions: Record<string, GridSlot>,
): Promise<PersistedDesktopLayout> {
  const db = await getAccountDb();
  if (!db) {
    return { positions: defaultPositions, labels: {} };
  }

  try {
    const stored = await db.get(DESKTOP_STORE, DESKTOP_LAYOUT_KEY) as DesktopLayoutRecord | undefined;
    if (stored) {
      return {
        positions: { ...defaultPositions, ...(stored.positions ?? {}) },
        labels: stored.labels ?? {},
      };
    }

    const initial: PersistedDesktopLayout = { positions: defaultPositions, labels: {} };
    await saveDesktopLayout(initial);
    return initial;
  } catch {
    return { positions: defaultPositions, labels: {} };
  }
}

export async function saveTaskbarSettings(settings: TaskbarSettings): Promise<void> {
  return enqueueWrite(async () => {
    const db = await getAccountDb();
    if (!db) return;
    await db.put(DESKTOP_STORE, {
      key: TASKBAR_SETTINGS_KEY,
      settings,
    });
  });
}

export async function loadOrInitTaskbarSettings(
  defaultSettings: TaskbarSettings,
): Promise<TaskbarSettings> {
  const db = await getAccountDb();
  if (!db) return defaultSettings;

  try {
    const stored = (await db.get(DESKTOP_STORE, TASKBAR_SETTINGS_KEY)) as
      | TaskbarSettingsRecord
      | undefined;
    if (stored?.settings) {
      return {
        ...defaultSettings,
        ...stored.settings,
        toolbars: { ...defaultSettings.toolbars, ...(stored.settings.toolbars ?? {}) },
        systemIcons: { ...defaultSettings.systemIcons, ...(stored.settings.systemIcons ?? {}) },
        pinnedAppIds: Array.isArray(stored.settings.pinnedAppIds)
          ? stored.settings.pinnedAppIds
          : defaultSettings.pinnedAppIds,
      };
    }
    await saveTaskbarSettings(defaultSettings);
    return defaultSettings;
  } catch {
    return defaultSettings;
  }
}

export async function savePersonalizationSettings(
  settings: PersonalizationSettings,
): Promise<void> {
  return enqueueWrite(async () => {
    const db = await getAccountDb();
    if (!db) return;
    await db.put(DESKTOP_STORE, {
      key: PERSONALIZATION_SETTINGS_KEY,
      settings,
    });
  });
}

export async function loadOrInitPersonalizationSettings(
  defaultSettings: PersonalizationSettings,
): Promise<PersonalizationSettings> {
  const db = await getAccountDb();
  if (!db) return defaultSettings;

  try {
    const stored = (await db.get(DESKTOP_STORE, PERSONALIZATION_SETTINGS_KEY)) as
      | PersonalizationSettingsRecord
      | undefined;
    if (stored?.settings) {
      return {
        ...defaultSettings,
        ...stored.settings,
        customWallpapers: Array.isArray(stored.settings.customWallpapers)
          ? stored.settings.customWallpapers
          : defaultSettings.customWallpapers,
      };
    }
    await savePersonalizationSettings(defaultSettings);
    return defaultSettings;
  } catch {
    return defaultSettings;
  }
}

export async function saveMediaBlob(id: string, blob: Blob): Promise<void> {
  return enqueueWrite(async () => {
    const db = await getAccountDb();
    if (!db) throw new Error('Local file storage is unavailable.');
    await db.put(MEDIA_STORE, { id, blob });
  });
}

export async function getMediaBlob(id: string): Promise<Blob | null> {
  const db = await getAccountDb();
  if (!db) return null;
  try {
    const rec = await db.get(MEDIA_STORE, id);
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}
