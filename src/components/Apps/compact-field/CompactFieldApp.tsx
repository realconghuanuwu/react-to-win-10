import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../../store/useAuthStore';
import { useDesktopStore } from '../../../store/useDesktopStore';
import {
  createCompactField,
  DEFAULT_FPS_LIMIT,
  FPS_LIMITS,
  type BattleSlot,
  type DebugEnemyMode,
  type Faction,
  type FpsLimit,
  type FullSyncPacket,
  type MapMode,
  type MatchHudSnapshot,
  type NetworkRole,
  type ViewMode,
} from './compactFieldEngine';
import { DeltaForceReticle } from './DeltaForceReticle';
import { DOMINATION_SCORE_LIMIT } from './domination';
import { HangarScene } from './HangarScene';
import { MultiplayerPanel } from './MultiplayerPanel';
import { TacticalMinimap } from './TacticalMinimap';
import { TANK_SPECS, type TankClass, type TankId } from './tankActor';
import { hasCoarsePointer, TOUCH_FRAME_LIMIT } from './renderBudget';
import { defaultGraphicsQuality, GRAPHICS_QUALITIES, type GraphicsQuality } from './graphicsQuality';
import { keyLabel, loadKeybinds, normalizeKeyCode, saveKeybinds, type CombatMode, type Keybinds } from './keybinds';
import { KeybindSettings } from './KeybindSettings';
import { TouchBattleControls } from './TouchBattleControls';
import { useCompactFieldMultiplayer } from './useCompactFieldMultiplayer';
import { useMenuMusic } from './useMenuMusic';
import './compactField.css';

const MOVEMENT_ACTIONS = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', ShiftRight: 'sprint',
} as const;
type MovementAction = (typeof MOVEMENT_ACTIONS)[keyof typeof MOVEMENT_ACTIONS];
const PlayCanvasPreview = import.meta.env.DEV ? lazy(() => import('./PlayCanvasFieldPreview')) : null;

function canUseDebugConsole(state: ReturnType<typeof useAuthStore.getState>) {
  return import.meta.env.DEV && state.user?.userType === 'sadmin';
}

const STATUS = {
  loading: 'Loading battlefield',
  ready: 'Ready for battle',
  'model-error': 'Could not load match data',
  'webgl-error': 'WebGL is unavailable in this browser',
};

const TANK_CLASS_LABELS: Record<TankClass, string> = {
  light: 'Light Tank',
  medium: 'Medium Tank',
  heavy: 'Heavy Tank',
};

const FACTION_CARDS: ReadonlyArray<{
  id: Faction;
  title: string;
  tier: string;
  tankId: TankId;
  gun: string;
  specs: string;
  stats: {
    firepower: number;
    hp: number;
    hpLabel: string;
    dmgLabel: string;
    speed: number;
    speedLabel: string;
    reload: number;
    reloadLabel: string;
  };
}> = [
  {
    id: 'soviet',
    title: 'SOVIET',
    tier: 'V',
    tankId: 't34',
    gun: '57 mm · West Base',
    specs: '51.1 km/h · Reload 7.0s · HP 820 · DMG 195',
    stats: {
      firepower: 72,
      hp: 68,
      hpLabel: '820',
      dmgLabel: '195',
      speed: 88,
      speedLabel: '51.1 km/h',
      reload: 82,
      reloadLabel: '7.0s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tier: 'VII',
    tankId: 'tiger1',
    gun: '88mm KwK36 · East Base',
    specs: '38.0 km/h · Reload 7.84s · HP 1150 · DMG 250',
    stats: {
      firepower: 92,
      hp: 95,
      hpLabel: '1150',
      dmgLabel: '250',
      speed: 62,
      speedLabel: '38.0 km/h',
      reload: 74,
      reloadLabel: '7.84s',
    },
  },
];

type MenuScreen = 'main' | 'single' | 'multiplayer' | 'settings' | 'debug';
type HangarMode = 'single' | 'multiplayer' | 'debug';

const SENSITIVITY_STORAGE_KEY = 'compact-field-mouse-sensitivity';
const FPS_LIMIT_STORAGE_KEY = 'compact-field-fps-limit';
const GRAPHICS_QUALITY_STORAGE_KEY = 'compact-field-graphics-quality';
const SCORE_TARGET = DOMINATION_SCORE_LIMIT.toLocaleString('en-US');

function loadFpsLimit(): FpsLimit {
  const fallback = hasCoarsePointer() ? TOUCH_FRAME_LIMIT : DEFAULT_FPS_LIMIT;
  try {
    const stored = Number(window.localStorage.getItem(FPS_LIMIT_STORAGE_KEY));
    return FPS_LIMITS.find((limit) => limit === stored) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadGraphicsQuality(): GraphicsQuality {
  const fallback = defaultGraphicsQuality(hasCoarsePointer());
  try {
    const stored = window.localStorage.getItem(GRAPHICS_QUALITY_STORAGE_KEY);
    return GRAPHICS_QUALITIES.find((quality) => quality === stored) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadMouseSensitivity(): number {
  try {
    const raw = window.localStorage.getItem(SENSITIVITY_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.4 && parsed <= 2) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return 1;
}

export default function CompactFieldApp({ windowId }: { windowId: string }) {
  if (PlayCanvasPreview && new URLSearchParams(window.location.search).get('compact-field-preview') === 'playcanvas') {
    return <Suspense><PlayCanvasPreview /></Suspense>;
  }
  return <CompactFieldGame windowId={windowId} />;
}

function CompactFieldGame({ windowId }: { windowId: string }) {
  const appRoot = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const game = useRef<ReturnType<typeof createCompactField>>(undefined);
  const keyboard = useRef(new Map<string, { mode: CombatMode; action: MovementAction }>());
  const scoreboardKeys = useRef(new Set<string>());
  const touchKeys = useRef(new Set<string>());
  const touchAim = useRef<{ id: number; x: number; y: number } | null>(null);
  const [touchMode, setTouchMode] = useState(() => window.matchMedia('(pointer: coarse)').matches);

  const moveByTouch = useCallback((keys: string[]) => {
    touchKeys.current = new Set(keys);
  }, []);
  const fireByTouch = useCallback((held: boolean) => game.current?.setFireHeld(held), []);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const pausedRef = useRef(false);
  const debugConsoleOpenRef = useRef(false);
  const wasLockedRef = useRef(false);

  const [menuScreen, setMenuScreen] = useState<MenuScreen>('main');
  const [hangarMode, setHangarMode] = useState<HangarMode>('single');
  const [mapMode, setMapMode] = useState<MapMode>('domination');
  const [isMultiplayer, setIsMultiplayer] = useState(false);
  const [debugConsoleOpen, setDebugConsoleOpen] = useState(false);
  const [debugEnemyMode, setDebugEnemyMode] = useState<DebugEnemyMode>('idle');
  const [mouseSensitivity, setMouseSensitivity] = useState<number>(loadMouseSensitivity);
  const [fpsLimit, setFpsLimit] = useState(loadFpsLimit);
  const fpsLimitRef = useRef(fpsLimit);
  const [graphicsQuality, setGraphicsQuality] = useState(loadGraphicsQuality);
  const graphicsQualityRef = useRef(graphicsQuality);
  const [keybinds, setKeybinds] = useState(loadKeybinds);
  const keybindsRef = useRef(keybinds);
  const [faction, setFaction] = useState<Faction>('soviet');
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showLargeMap, setShowLargeMap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('3p');
  const [zoomed, setZoomed] = useState(false);
  const [status, setStatus] = useState<keyof typeof STATUS>('loading');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadLabel, setLoadLabel] = useState('Initializing...');
  const [hud, setHud] = useState<MatchHudSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);

  const mpSessionRef = useRef<{
    networkRole: NetworkRole;
    peerId: string | null;
    slots: BattleSlot[];
    fullSync: FullSyncPacket | null;
  }>({
    networkRole: 'offline',
    peerId: null,
    slots: [],
    fullSync: null,
  });

  const pendingSyncPeersRef = useRef<Map<string, { username: string; team: 'soviet' | 'germany' }>>(new Map());
  const engineReadyRef = useRef(false);

  const buildInitialSlots = (peersList: ReadonlyArray<{ peerId: string; username: string; team?: 'soviet' | 'germany' }>): BattleSlot[] => {
    const slots: BattleSlot[] = [];
    const sovietHumans = peersList.filter((p) => (p.team ?? 'soviet') === 'soviet');
    const germanyHumans = peersList.filter((p) => p.team === 'germany');
    for (let i = 0; i < 6; i++) {
      const human = sovietHumans[i];
      slots.push({
        slotIndex: i,
        tankId: `soviet-${i}`,
        faction: 'soviet',
        controller: human ? 'human' : 'ai',
        peerId: human?.peerId ?? null,
        name: human?.username ?? `T-34-57 Bot #${i + 1}`,
        ping: 0,
      });
    }
    for (let i = 0; i < 6; i++) {
      const human = germanyHumans[i];
      slots.push({
        slotIndex: i,
        tankId: `germany-${i}`,
        faction: 'germany',
        controller: human ? 'human' : 'ai',
        peerId: human?.peerId ?? null,
        name: human?.username ?? `Tiger I Bot #${i + 1}`,
        ping: 0,
      });
    }
    return slots;
  };

  const rtc = useCompactFieldMultiplayer({
    onHostMatchStart: (myPeerId, myFaction, peersList) => {
      pendingSyncPeersRef.current.clear();
      engineReadyRef.current = false;
      const initialSlots = buildInitialSlots(peersList);
      mpSessionRef.current = {
        networkRole: 'host',
        peerId: myPeerId,
        slots: initialSlots,
        fullSync: null,
      };
      setFaction(myFaction);
      setMapMode('domination');
      setDebugEnemyMode('ai');
      setDebugConsoleOpen(false);
      debugConsoleOpenRef.current = false;
      setIsMultiplayer(true);
      setPaused(false);
      setLoadProgress(4);
      setLoadLabel('Hosting match...');
      setStatus('loading');
      setHud(null);
      setStarted(true);
      lockPointer(viewport.current);
    },
    onMatchStarted: (snapshot, myPeerId, myFaction) => {
      engineReadyRef.current = false;
      mpSessionRef.current = {
        networkRole: 'client',
        peerId: myPeerId,
        slots: snapshot.slots,
        fullSync: snapshot,
      };
      setFaction(myFaction);
      setMapMode('domination');
      setDebugEnemyMode('ai');
      setDebugConsoleOpen(false);
      debugConsoleOpenRef.current = false;
      setIsMultiplayer(true);
      setPaused(false);
      setLoadProgress(4);
      setLoadLabel('Connecting to match...');
      setStatus('loading');
      setHud(null);
      setStarted(true);
      lockPointer(viewport.current);
    },
    onFullSync: (packet) => {
      mpSessionRef.current.fullSync = packet;
      mpSessionRef.current.slots = packet.slots;
      game.current?.applyFullSync(packet);
    },
    onSlotReplaced: (packet) => {
      game.current?.updateSlots(packet.slots, packet.notice);
      const session = mpSessionRef.current;
      session.slots = packet.slots;
      if (session.fullSync) session.fullSync = { ...session.fullSync, slots: packet.slots };
    },
    onWorldState: (packet) => {
      game.current?.applyWorldState(packet);
    },
    onShotFired: (packet) => {
      game.current?.applyRemoteShot(packet);
    },
    onHitEvent: (packet) => {
      game.current?.applyRemoteHit(packet);
    },
    onTreeKnock: (packet) => {
      game.current?.applyRemoteTreeKnock(packet);
    },
    onClientInput: (peerId, input) => {
      game.current?.applyClientInput(peerId, input);
    },
    onClientSyncRequest: (peerId, username, team) => {
      if (!engineReadyRef.current || !game.current) {
        pendingSyncPeersRef.current.set(peerId, { username, team });
        return;
      }
      const res = game.current.replaceAiSlotWithPlayer(peerId, username, team);
      if (res) {
        rtcRef.current.sendFullSyncToPeer(peerId, res.fullSync);
        rtcRef.current.broadcastReliable({ type: 'slot_replaced', slots: res.fullSync.slots });
      }
    },
    onClientLeft: (peerId) => {
      pendingSyncPeersRef.current.delete(peerId);
      const reverted = game.current?.revertHumanSlotToAi(peerId);
      if (reverted && game.current) {
        const full = game.current.exportFullSync();
        rtcRef.current.broadcastReliable({
          type: 'slot_replaced',
          slots: full.slots,
          notice: { text: `${reverted.name} replaced a disconnected player`, faction: reverted.faction },
        });
      }
    },
    onHostResetRequest: () => {
      if (!game.current) return;
      const fullSync = game.current.resetMatchNetwork();
      rtcRef.current.broadcastReliable({ type: 'match_reset', round: fullSync.round, fullSync });
    },
    onPromotedToHost: (newHostPeerId, activePeerIds) => {
      if (!game.current) return;
      const nextSlots = game.current.promoteToHost(newHostPeerId, activePeerIds);
      mpSessionRef.current = {
        ...mpSessionRef.current,
        networkRole: 'host',
        peerId: newHostPeerId,
        slots: nextSlots,
      };
      const fullSync = game.current.exportFullSync();
      rtcRef.current.broadcastFullSync(fullSync);
    },
    onRoomExited: () => {
      pendingSyncPeersRef.current.clear();
      engineReadyRef.current = false;
      if (document.pointerLockElement === viewport.current) {
        document.exitPointerLock?.();
      }
      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
      setStarted(false);
      setIsMultiplayer(false);
      setPaused(false);
      setHud(null);
      setMenuScreen('multiplayer');
    },
  });

  const rtcRef = useRef(rtc);
  rtcRef.current = rtc;

  const isSadmin = useAuthStore((state) => state.user?.userType === 'sadmin');
  const canUseDebugMap = import.meta.env.DEV || isSadmin;
  const debugConsoleAllowed = useAuthStore(canUseDebugConsole);

  const appVolume = useDesktopStore((state) => state.appVolumes['compact-field'] ?? 100);
  const setAppVolume = useDesktopStore((state) => state.setAppVolume);

  const ready = status === 'ready';
  const error = status.endsWith('-error');
  useMenuMusic(appRoot, windowId, !started || !ready);

  function lockPointer(el: HTMLElement | null) {
    if (!el || appRoot.current?.dataset.touch === 'true' || document.pointerLockElement === el) return;
    try {
      Promise.resolve(el.requestPointerLock?.()).catch(() => {});
    } catch {
      // Ignore pointer lock errors when blocked by browser/sandbox
    }
  }

  function clearInputState() {
    lastMouse.current = null;
    touchAim.current = null;
    touchKeys.current.clear();
    keyboard.current.clear();
    if (scoreboardKeys.current.size) {
      scoreboardKeys.current.clear();
      setShowScoreboard(false);
    }
    game.current?.setFireHeld(false);
  }

  function changeKeybinds(bindings: Keybinds) {
    clearInputState();
    keybindsRef.current = bindings;
    setKeybinds(bindings);
    saveKeybinds(bindings);
  }

  function setDebugConsole(open: boolean) {
    if (open && !canUseDebugConsole(useAuthStore.getState())) return;
    debugConsoleOpenRef.current = open;
    setDebugConsoleOpen(open);
    if (open) {
      clearInputState();
      if (document.pointerLockElement === viewport.current) {
        document.exitPointerLock?.();
      }
    } else if (started && !pausedRef.current) {
      lockPointer(viewport.current);
    }
  }

  useEffect(() => {
    const pointer = window.matchMedia('(pointer: coarse)');
    const onChange = () => setTouchMode(pointer.matches);
    pointer.addEventListener('change', onChange);
    return () => pointer.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!touchMode || !started) return;
    const desktop = useDesktopStore.getState();
    const matchWindow = desktop.windows.find((window) => window.id === windowId);
    if (matchWindow && !matchWindow.isMaximized) desktop.toggleMaximizeWindow(windowId);
  }, [started, touchMode, windowId]);

  useEffect(() => {
    pausedRef.current = paused;
    if (paused && touchMode) clearInputState();
  }, [paused, touchMode]);

  useEffect(() => {
    if (!debugConsoleAllowed && debugConsoleOpenRef.current) {
      debugConsoleOpenRef.current = false;
      setDebugConsoleOpen(false);
    }
  }, [debugConsoleAllowed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SENSITIVITY_STORAGE_KEY, String(mouseSensitivity));
    } catch {
      // Ignore storage errors
    }
  }, [mouseSensitivity]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === appRoot.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!started || status !== 'loading') return;
    const timer = window.setInterval(() => {
      setLoadProgress((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 35 ? 3 : prev < 65 ? 2 : 1;
        return Math.min(92, prev + step);
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [started, status]);

  useEffect(() => {
    if (!started || !viewport.current) return;
    const isActive = () => {
      if (pausedRef.current) return false;
      const desktop = useDesktopStore.getState();
      return desktop.activeAppId === windowId && !desktop.isStartMenuOpen &&
        !desktop.isTaskViewOpen && !desktop.isSearchOpen && !desktop.isRunDialogOpen &&
        !desktop.isLockScreenOpen && !desktop.isPeekingDesktop;
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let loaded = false;

    const mp = mpSessionRef.current;
    game.current = createCompactField({
      viewport: viewport.current,
      faction,
      fpsLimit: fpsLimitRef.current,
      graphicsQuality: graphicsQualityRef.current,
      mapMode,
      networkRole: mp.networkRole,
      myPeerId: mp.peerId,
      initialSlots: mp.slots.length > 0 ? mp.slots : undefined,
      initialFullSync: mp.fullSync,
      isActive,
      isPressed: (key) => {
        if (touchKeys.current.has(key)) return true;
        if (!keyboard.current.size) return false;
        const action = MOVEMENT_ACTIONS[key as keyof typeof MOVEMENT_ACTIONS];
        const mode = game.current?.getCombatMode();
        for (const held of keyboard.current.values()) {
          if (held.action === action && held.mode === mode) return true;
        }
        return false;
      },
      clearInput: clearInputState,
      onViewChange: (nextView, nextZoomed) => {
        setViewMode(nextView);
        setZoomed(nextZoomed);
      },
      onMatchUpdate: setHud,
      onHostWorldState: (packet) => rtcRef.current.broadcastWorldState(packet),
      onHostShotFired: (packet) => rtcRef.current.broadcastReliable(packet),
      onHostHitEvent: (packet) => rtcRef.current.broadcastReliable(packet),
      onHostTreeKnock: (packet) => rtcRef.current.broadcastReliable(packet),
      onClientInput: (input) => rtcRef.current.sendClientInput(input),
      onLoadProgress: (progress, label) => {
        setLoadProgress((prev) => Math.max(prev, progress));
        setLoadLabel(label);
      },
      onStatus: (nextStatus) => {
        loaded = nextStatus === 'ready';
        engineReadyRef.current = loaded;
        setStatus(nextStatus);
        if (nextStatus === 'ready') {
          if (mp.networkRole === 'client') {
            rtcRef.current.requestSync();
          } else if (mp.networkRole === 'host' && game.current) {
            for (const [peerId, info] of pendingSyncPeersRef.current.entries()) {
              game.current.replaceAiSlotWithPlayer(peerId, info.username, info.team);
            }
            pendingSyncPeersRef.current.clear();
            rtcRef.current.broadcastFullSync(game.current.exportFullSync());
          }
        }
      },
    });

    window.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!loaded || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))) return;
      if (event.code === 'Escape' && !event.repeat) {
        const desktop = useDesktopStore.getState();
        if (desktop.activeAppId === windowId) {
          event.preventDefault();
          clearInputState();
          setPaused((prev) => {
            const next = !prev;
            if (next && document.pointerLockElement === viewport.current) {
              document.exitPointerLock?.();
            }
            return next;
          });
        }
        return;
      }
      if (!isActive()) return;
      game.current?.unlockSound();
      if ((event.code === 'Backquote' || event.code === 'F9') && !event.repeat &&
        canUseDebugConsole(useAuthStore.getState())) {
        event.preventDefault();
        setDebugConsole(!debugConsoleOpenRef.current);
        return;
      }
      const mode = game.current?.getCombatMode() ?? 'infantry';
      const bindings = keybindsRef.current;
      const code = normalizeKeyCode(event.code);
      if (code === bindings.shared.scoreboard) {
        event.preventDefault();
        scoreboardKeys.current.add(event.code);
        setShowScoreboard(true);
        return;
      }
      if (code === bindings.shared.map) {
        event.preventDefault();
        if (!event.repeat) setShowLargeMap((prev) => !prev);
        return;
      }
      const action = Object.entries(bindings[mode]).find(([, key]) => key === code)?.[0];
      if (!action) return;
      event.preventDefault();
      if (event.repeat) return;
      switch (action) {
        case 'forward':
        case 'backward':
        case 'left':
        case 'right':
        case 'sprint': keyboard.current.set(event.code, { mode, action }); break;
        case 'repair': game.current?.toggleRepair(); break;
        case 'smoke': game.current?.deploySmoke(); break;
        case 'vehicle': game.current?.toggleEnterExitVehicle(); break;
        case 'view': game.current?.togglePerspective(); break;
        case 'prone': game.current?.toggleProne(); break;
        case 'jump': game.current?.jumpInfantry(); break;
        case 'primary': game.current?.setWeapon('cannon'); break;
        case 'secondary': game.current?.setWeapon('coax'); break;
      }
    }, options);

    window.addEventListener('keyup', (event) => {
      if (scoreboardKeys.current.delete(event.code) && !scoreboardKeys.current.size) {
        setShowScoreboard(false);
      }
      keyboard.current.delete(event.code);
    }, options);

    window.addEventListener('pointerup', (event) => {
      if (event.pointerType !== 'touch' && event.button === 0) game.current?.setFireHeld(false);
    }, options);

    window.addEventListener('blur', clearInputState, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearInputState();
    }, options);
    document.addEventListener('pointerlockchange', () => {
      const lockedNow = document.pointerLockElement === viewport.current;
      if (wasLockedRef.current && !lockedNow && loaded && !debugConsoleOpenRef.current) {
        clearInputState();
        setPaused(true);
      }
      wasLockedRef.current = lockedNow;
    }, options);

    return () => {
      listeners.abort();
      clearInputState();
      game.current?.dispose();
      game.current = undefined;
    };
  }, [attempt, faction, mapMode, started, windowId]);

  const isInfantryMode = hud?.player.mode === 'infantry';
  const combatKeybinds = keybinds[isInfantryMode ? 'infantry' : 'tank'];
  const touchReload = hud ? (isInfantryMode ? hud.player.infantryReloadLeft : hud.player.reloadLeft) : 0;
  const touchFireStatus = hud?.aim.activeWeapon === 'coax' && !isInfantryMode
    ? (hud.aim.coaxOverheated ? 'Hot' : `${Math.round(hud.aim.coaxHeat * 100)}% heat`)
    : (touchReload > 0 ? `${touchReload.toFixed(1)}s` : 'Ready');
  const hpPct = hud
    ? isInfantryMode
      ? Math.max(0, Math.min(100, (hud.player.infantryHp / hud.player.infantryMaxHp) * 100))
      : Math.max(0, Math.min(100, (hud.player.hp / hud.player.maxHp) * 100))
    : 100;
  const winner = hud?.domination.winner ?? null;
  const activeFactionCard = FACTION_CARDS.find((card) => card.id === faction) ?? FACTION_CARDS[0];
  const activeTank = TANK_SPECS[activeFactionCard.tankId];
  const smokeStatus = hud?.player.smokeUsed ? 'Used' : 'Ready';

  function handleHangarBattleClick() {
    if (hangarMode === 'multiplayer') {
      setMenuScreen('multiplayer');
      return;
    }
    mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
    setIsMultiplayer(false);
    setMapMode(hangarMode === 'debug' && canUseDebugMap ? 'debug' : 'domination');
    setDebugEnemyMode(hangarMode === 'debug' && canUseDebugMap ? 'idle' : 'ai');
    setDebugConsole(false);
    setLoadProgress(4);
    setLoadLabel('Initializing...');
    setStatus('loading');
    setStarted(true);
    lockPointer(viewport.current);
  }

  const graphicsQualitySetting = (
    <label className="setting-row setting-inline">
      <span className="setting-label">Graphics quality</span>
      <select
        className="setting-select"
        value={graphicsQuality}
        onChange={(event) => {
          const quality = GRAPHICS_QUALITIES.find((value) => value === event.target.value);
          if (quality === undefined) return;
          graphicsQualityRef.current = quality;
          setGraphicsQuality(quality);
          game.current?.setGraphicsQuality(quality);
          try {
            window.localStorage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, quality);
          } catch {
            // The setting still applies for the current session.
          }
        }}
      >
        {GRAPHICS_QUALITIES.map((quality) => (
          <option key={quality} value={quality}>{quality[0].toUpperCase() + quality.slice(1)}</option>
        ))}
      </select>
    </label>
  );

  const fpsLimitSetting = (
    <label className="setting-row setting-inline">
      <span className="setting-label">FPS limit</span>
      <select
        className="setting-select"
        value={fpsLimit}
        onChange={(event) => {
          const nextLimit = FPS_LIMITS.find((limit) => String(limit) === event.target.value);
          if (nextLimit === undefined) return;
          fpsLimitRef.current = nextLimit;
          setFpsLimit(nextLimit);
          game.current?.setFpsLimit(nextLimit);
          try {
            window.localStorage.setItem(FPS_LIMIT_STORAGE_KEY, String(nextLimit));
          } catch {
            // The setting still applies for the current session.
          }
        }}
      >
        {FPS_LIMITS.map((limit) => <option key={limit} value={limit}>{limit} FPS</option>)}
      </select>
    </label>
  );

  return (
    <div ref={appRoot} className="compact-field" data-touch={touchMode} lang="en"
      onPointerDownCapture={(event) => { if (event.pointerType === 'touch') setTouchMode(true); }}
    >
      <section className="stage" aria-label="Domination battlefield">
        <div
          ref={viewport}
          className="viewport"
          data-aiming={started && !paused && !debugConsoleOpen ? 'true' : 'false'}
          data-sniper={viewMode === '1p' || zoomed ? 'true' : 'false'}
          aria-label="3D tank scene"
          onContextMenu={(event) => event.preventDefault()}
          onWheel={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            game.current?.zoomStep(event.deltaY);
          }}
          onPointerDown={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            if (event.pointerType === 'touch') {
              if (!ready || !hud?.player.alive || winner || showLargeMap || showScoreboard || touchAim.current) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              touchAim.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
              return;
            }
            lockPointer(event.currentTarget);
            if (event.button === 0) {
              game.current?.setFireHeld(true);
            } else if (event.button === 2) {
              game.current?.toggleZoom();
            }
          }}
          onPointerUp={(event) => {
            if (touchAim.current?.id === event.pointerId) touchAim.current = null;
            if (event.pointerType !== 'touch' && event.button === 0) game.current?.setFireHeld(false);
          }}
          onLostPointerCapture={(event) => {
            if (touchAim.current?.id === event.pointerId) touchAim.current = null;
          }}
          onPointerMove={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            if (event.pointerType === 'touch') {
              const aim = touchAim.current;
              if (aim?.id === event.pointerId) {
                game.current?.orbit((event.clientX - aim.x) * mouseSensitivity, (event.clientY - aim.y) * mouseSensitivity);
                touchAim.current = { id: aim.id, x: event.clientX, y: event.clientY };
              }
              return;
            }
            const locked = document.pointerLockElement === event.currentTarget;
            if (locked) {
              game.current?.orbit(event.movementX * mouseSensitivity, event.movementY * mouseSensitivity);
            } else {
              if (lastMouse.current) {
                game.current?.orbit(
                  (event.clientX - lastMouse.current.x) * mouseSensitivity,
                  (event.clientY - lastMouse.current.y) * mouseSensitivity,
                );
              }
              lastMouse.current = { x: event.clientX, y: event.clientY };
            }
          }}
          onPointerCancel={(event) => {
            if (touchAim.current?.id === event.pointerId) touchAim.current = null;
            if (event.pointerType !== 'touch') {
              lastMouse.current = null;
              game.current?.setFireHeld(false);
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === 'touch') return;
            lastMouse.current = null;
            if (document.pointerLockElement !== viewport.current) {
              game.current?.setFireHeld(false);
            }
          }}
        >
          {started && hud && <DeltaForceReticle hud={hud} />}

          {started && hud && (hud.damagePopups ?? []).length > 0 && (
            <div className="damage-popups" aria-hidden="true">
              {hud.damagePopups.map((p) => (
                <span
                  key={p.id}
                  className={`damage-popup zone-${p.zone}${p.killed ? ' is-kill' : ''}`}
                  style={{ left: `${p.x}%`, top: `${p.y}%` }}
                >
                  -{p.amount}
                  {p.zone === 'engine' && <small> ENGINE!</small>}
                  {p.zone === 'tracks' && <small> TRACK!</small>}
                  {p.zone === 'front' && <small> FRONT</small>}
                </span>
              ))}
            </div>
          )}
        </div>

        {started && hud && (
          <div className="battle-topbar">
            <div className="topbar-team soviet" title="Soviet score">
              <span className="topbar-team-tag">SU</span>
              <b>{hud.domination.sovietScore}</b>
              <div className="topbar-score-track">
                <i style={{ width: `${hud.domination.sovietScore / DOMINATION_SCORE_LIMIT * 100}%` }} />
              </div>
            </div>

            <div className="topbar-objectives">
              <div className="capture-strip" aria-label="Capture point status">
                {hud.domination.zones.map((z) => (
                  <div
                    key={z.id}
                    className={`cap-badge owner-${z.owner}${z.contested ? ' contested' : ''}`}
                    title={`Capture point ${z.id}: ${z.owner}`}
                  >
                    <span>{z.id}</span>
                    <div className="cap-progress">
                      <i style={{ width: `${Math.abs(z.progress)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <span className="topbar-score-target">
                {!winner && hud.domination.sovietScore === DOMINATION_SCORE_LIMIT
                  && hud.domination.germanyScore === DOMINATION_SCORE_LIMIT
                  ? 'Overtime'
                  : `First to ${SCORE_TARGET}`}
              </span>
            </div>

            <div className="topbar-team germany" title="Germany score">
              <div className="topbar-score-track">
                <i style={{ width: `${hud.domination.germanyScore / DOMINATION_SCORE_LIMIT * 100}%` }} />
              </div>
              <b>{hud.domination.germanyScore}</b>
              <span className="topbar-team-tag">DE</span>
            </div>

            {hud.player.inSafezone && (
              <div className="safezone-pill" role="status">
                SAFEZONE
              </div>
            )}
          </div>
        )}

        {started && hud && hud.killfeed.length > 0 && (
          <ul className="killfeed" aria-label="Kill feed">
            {hud.killfeed.map((k) => (
              <li key={k.id} className={`kf-${k.killerFaction}`}>
                <b>{k.killer}</b> <span>✕</span> {k.victim}
              </li>
            ))}
          </ul>
        )}

        {started && (
          <div className="top-left-hud">
            <div className="perf-hud-pill" aria-label="Performance and network stats">
              <span>
                FPS{' '}
                <b className={(hud?.fps ?? 60) >= Math.min(50, fpsLimit * 0.9) ? 'is-good' : (hud?.fps ?? 60) >= 30 ? 'is-warn' : 'is-bad'}>
                  {hud?.fps ?? 0}
                </b>
              </span>
              <span>
                PING{' '}
                <b
                  className={
                    rtc.myPing ? (rtc.myPing <= 60 ? 'is-good' : rtc.myPing <= 130 ? 'is-warn' : 'is-bad') : undefined
                  }
                >
                  {rtc.gameConnection === 'connected' && rtc.myPing ? `${rtc.myPing}ms` : '—'}
                </b>
              </span>
              <span>
                LOSS{' '}
                <b
                  className={
                    (hud?.packetLoss ?? 0) === 0
                      ? 'is-good'
                      : (hud?.packetLoss ?? 0) <= 3
                        ? 'is-warn'
                        : 'is-bad'
                  }
                >
                  {hud?.packetLoss ?? 0}%
                </b>
              </span>
            </div>
            {isMultiplayer && rtc.roomCode && (
              <div className="mp-hud-pill" aria-label="Online room information">
                <span>ROOM {rtc.roomCode}</span>
                <b>{rtc.gameConnection === 'connected' ? 'SERVER' : 'CONNECTING'}</b>
                <span>{rtc.peers.length}/12 PLAYERS</span>
              </div>
            )}
          </div>
        )}

        {started && !ready && (
          <div className="loading-screen" role="status" aria-live="polite" aria-label="Loading battlefield">
            <div className="loading-backdrop-grid" aria-hidden="true" />
            <div className="loading-center">
              <span className="loading-eyebrow">
                {mapMode === 'debug' ? 'TEST RANGE' : isMultiplayer ? '6V6 ONLINE DOMINATION' : '4V4 DOMINATION'}
              </span>
              <h2>COMPACT FIELD</h2>
              <p className="loading-sub">
                {activeFactionCard.title} · {activeTank.label} · {TANK_CLASS_LABELS[activeTank.tankClass]} ({activeFactionCard.gun})
              </p>
              {error && (
                <div className="loading-error-box">
                  <p>{STATUS[status]}</p>
                  <div className="loading-error-actions">
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => {
                        setStarted(false);
                        setIsMultiplayer(false);
                        setStatus('loading');
                        setMenuScreen('main');
                      }}
                    >
                      Return to Hangar
                    </button>
                    <button
                      type="button"
                      className="start-battle-btn"
                      onClick={() => {
                        setLoadProgress(4);
                        setLoadLabel('Retrying...');
                        setStatus('loading');
                        setAttempt((value) => value + 1);
                      }}
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}
            </div>

            {!error && (
              <div className="loading-bottom-bar">
                <div className="loading-meta-row">
                  <span className="loading-stage-label">{loadLabel}</span>
                  <span className="loading-pct">{loadProgress}%</span>
                </div>
                <div className="loading-progress-track">
                  <div className="loading-progress-fill" style={{ width: `${loadProgress}%` }} />
                </div>
                <div className="loading-tip">
                  {touchMode ? (
                    <><span>Move stick</span> Walk or drive · <span>Drag</span> Aim · <span>Hold Fire</span> Shoot</>
                  ) : (
                    <><span>{[keybinds.infantry.forward, keybinds.infantry.left, keybinds.infantry.backward, keybinds.infantry.right].map(keyLabel).join(' / ')}</span> Move · <span>LMB</span> Fire · <span>RMB</span> Aim · <span>{keyLabel(keybinds.infantry.vehicle)}</span> Enter tank</>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!started && (
          <div className="hangar-shell">
            <HangarScene faction={faction} />

            {/* Top Action & Mode Bar */}
            <header className="hangar-topbar">
              <div className="hangar-brand">
                <div className="hangar-brand-mark" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 14h14l4-3h-5l-2-4H7L5 11H3z" />
                    <rect x="4" y="14" width="16" height="4" rx="2" />
                  </svg>
                </div>
                <div className="hangar-brand-text">
                  <strong>COMPACT FIELD</strong>
                  <span>DOMINATION · 4 CAPTURE POINTS</span>
                </div>
              </div>

              <div className="hangar-battle-group">
                <button
                  type="button"
                  className="hangar-battle-btn"
                  onClick={handleHangarBattleClick}
                >
                  {hangarMode === 'multiplayer' ? 'MATCH LOBBY' : 'JOIN BATTLE!'}
                </button>
                <div className="hangar-mode-switch" role="group" aria-label="Game mode">
                  <button
                    type="button"
                    className={`hangar-mode-btn${hangarMode === 'single' ? ' active' : ''}`}
                    onClick={() => {
                      setHangarMode('single');
                      setMenuScreen('main');
                    }}
                  >
                    4v4 AI
                  </button>
                  <button
                    type="button"
                    className={`hangar-mode-btn${hangarMode === 'multiplayer' ? ' active' : ''}`}
                    onClick={() => {
                      setHangarMode('multiplayer');
                      setMenuScreen('multiplayer');
                    }}
                  >
                    6v6 ONLINE
                  </button>
                  {canUseDebugMap && (
                    <button
                      type="button"
                      className={`hangar-mode-btn is-debug${hangarMode === 'debug' ? ' active' : ''}`}
                      onClick={() => {
                        setHangarMode('debug');
                        setMenuScreen('main');
                      }}
                    >
                      TEST RANGE
                    </button>
                  )}
                </div>
              </div>

              <div className="hangar-top-actions">
                <button
                  type="button"
                  className={`hangar-icon-btn${menuScreen === 'settings' ? ' active' : ''}`}
                  title="Settings & Controls"
                  aria-label="Settings & Controls"
                  onClick={() => setMenuScreen((prev) => (prev === 'settings' ? 'main' : 'settings'))}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`hangar-icon-btn${isFullscreen ? ' active' : ''}`}
                  title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  aria-label="Fullscreen"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    } else {
                      void appRoot.current?.requestFullscreen?.();
                    }
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                  </svg>
                </button>
              </div>
            </header>

            {/* Left Vertical Icon Rail */}
            <nav className="hangar-rail" aria-label="Hangar navigation">
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'main' && hangarMode !== 'debug' ? ' active' : ''}`}
                title="Hangar · Singleplayer 4v4"
                aria-label="Hangar · Singleplayer 4v4"
                onClick={() => {
                  setHangarMode('single');
                  setMenuScreen('main');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
                </svg>
              </button>
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'multiplayer' || (menuScreen === 'main' && hangarMode === 'multiplayer') ? ' active' : ''}`}
                title="Multiplayer · 6v6 lobby"
                aria-label="Multiplayer · 6v6 lobby"
                onClick={() => {
                  setHangarMode('multiplayer');
                  setMenuScreen('multiplayer');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </button>
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'settings' ? ' active' : ''}`}
                title="Settings & Controls"
                aria-label="Settings & Controls"
                onClick={() => setMenuScreen((prev) => (prev === 'settings' ? 'main' : 'settings'))}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="4" y1="21" x2="4" y2="14" />
                  <line x1="4" y1="10" x2="4" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12" y2="3" />
                  <line x1="20" y1="21" x2="20" y2="16" />
                  <line x1="20" y1="12" x2="20" y2="3" />
                  <line x1="1" y1="14" x2="7" y2="14" />
                  <line x1="9" y1="8" x2="15" y2="8" />
                  <line x1="17" y1="16" x2="23" y2="16" />
                </svg>
              </button>
              {canUseDebugMap && (
                <button
                  type="button"
                  className={`hangar-rail-btn${hangarMode === 'debug' && menuScreen === 'main' ? ' active' : ''}`}
                  title="Debug Map · Test Range"
                  aria-label="Debug Map · Test Range"
                  onClick={() => {
                    setHangarMode('debug');
                    setMenuScreen('main');
                  }}
                >
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <circle cx="12" cy="12" r="3" />
                    <line x1="12" y1="1" x2="12" y2="5" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="1" y1="12" x2="5" y2="12" />
                    <line x1="19" y1="12" x2="23" y2="12" />
                  </svg>
                </button>
              )}
            </nav>

            {/* Right Compact Tank Spec Strip */}
            <aside className="hangar-spec-panel" aria-label="Tank stats">
              <div className="hangar-spec-head">
                <strong>{activeTank.label}</strong>
                <span className={`hangar-spec-nation ${activeFactionCard.id}`}>
                  {activeFactionCard.title}
                </span>
              </div>
              <div className="hangar-spec-gun">{TANK_CLASS_LABELS[activeTank.tankClass]} · {activeFactionCard.gun}</div>
              <div className="hangar-stat-list">
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Firepower</span><b>{activeFactionCard.stats.dmgLabel} DMG</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.firepower}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Survivability</span><b>{activeFactionCard.stats.hpLabel} HP</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.hp}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Speed</span><b>{activeFactionCard.stats.speedLabel}</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.speed}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Reload</span><b>{activeFactionCard.stats.reloadLabel}</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.reload}%` }} /></div>
                </div>
              </div>
              <div className="hangar-orbit-hint">Drag to rotate · Scroll to zoom</div>
            </aside>

            {/* Bottom Horizontal Tank Carousel */}
            <div className="hangar-carousel" role="group" aria-label="Select a tank">
              {FACTION_CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className={`hangar-tank-card${faction === card.id ? ' selected' : ''}`}
                  onClick={() => setFaction(card.id)}
                >
                  <span className="hangar-tank-tier">TIER {card.tier}</span>
                  <div className="hangar-tank-flag" aria-hidden="true">
                    {card.id === 'soviet' ? (
                      <svg viewBox="0 0 38 26" width="38" height="26">
                        <rect width="38" height="26" fill="#9c2420" />
                        <polygon points="10,4.5 11.4,8.6 15.7,8.6 12.2,11.1 13.5,15.2 10,12.7 6.5,15.2 7.8,11.1 4.3,8.6 8.6,8.6" fill="#f5c542" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 38 26" width="38" height="26">
                        <rect width="38" height="26" fill="#232830" />
                        <rect y="9" width="38" height="8" fill="#a8322a" />
                        <rect x="15" width="8" height="26" fill="#a8322a" />
                        <rect x="17" y="2" width="4" height="22" fill="#eef2f6" />
                        <rect x="7" y="11" width="24" height="4" fill="#eef2f6" />
                      </svg>
                    )}
                  </div>
                  <div className="hangar-tank-meta">
                    <strong>{TANK_SPECS[card.tankId].label}</strong>
                    <span>{TANK_CLASS_LABELS[TANK_SPECS[card.tankId].tankClass]} · {card.stats.hpLabel} HP</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Multiplayer Modal Drawer */}
            {menuScreen === 'multiplayer' && (
              <div
                className="hangar-modal-backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget && !rtc.roomCode) {
                    setMenuScreen('main');
                  }
                }}
              >
                <MultiplayerPanel
                  roomCode={rtc.roomCode}
                  roomName={rtc.roomName}
                  visibility={rtc.visibility}
                  roomStatus={rtc.roomStatus}
                  myPeerId={rtc.myPeerId}
                  isHost={rtc.isHost}
                  myTeam={rtc.myTeam}
                  peers={rtc.peers}
                  connectedMap={rtc.connectedMap}
                  pings={rtc.pings}
                  connectionTypes={rtc.connectionTypes}
                  isConnecting={rtc.isConnecting}
                  error={rtc.error}
                  onBack={() => setMenuScreen('main')}
                  onListRooms={rtc.listRooms}
                  onCreateRoom={rtc.createRoom}
                  onJoinRoom={rtc.joinRoom}
                  onSwitchTeam={rtc.switchTeam}
                  onKickPlayer={rtc.kickPlayer}
                  onTransferHost={rtc.transferHost}
                  onLeaveRoom={rtc.leaveRoom}
                  onStartMatch={rtc.startMatch}
                />
              </div>
            )}

            {/* Settings Modal Drawer */}
            {menuScreen === 'settings' && (
              <div
                className="hangar-modal-backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setMenuScreen('main');
                }}
              >
                <div className="hangar-modal-card">
                  <div className="hangar-modal-head">
                    <div>
                      <h2>SETTINGS &amp; CONTROLS</h2>
                    </div>
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => setMenuScreen('main')}
                    >
                      Close
                    </button>
                  </div>
                  <div className="settings-list">
                    <label className="setting-row">
                      <div className="setting-label">
                        <span>Game volume</span>
                        <b>{appVolume}%</b>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={appVolume}
                        onChange={(e) => setAppVolume('compact-field', Number(e.target.value))}
                      />
                    </label>
                    <label className="setting-row">
                      <div className="setting-label">
                        <span>{touchMode ? 'Aim sensitivity' : 'Mouse sensitivity'}</span>
                        <b>{mouseSensitivity.toFixed(1)}x</b>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={2}
                        step={0.1}
                        value={mouseSensitivity}
                        onChange={(e) => setMouseSensitivity(Number(e.target.value))}
                      />
                    </label>
                    {graphicsQualitySetting}
                    {fpsLimitSetting}
                    <div className="setting-row setting-inline">
                      <div className="setting-label">
                        <span>Fullscreen mode</span>
                        <b>{isFullscreen ? 'On' : 'Off'}</b>
                      </div>
                      <button
                        type="button"
                        className="menu-back-btn"
                        onClick={() => {
                          if (document.fullscreenElement) {
                            void document.exitFullscreen?.();
                          } else {
                            void appRoot.current?.requestFullscreen?.();
                          }
                        }}
                      >
                        {isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                      </button>
                    </div>
                  </div>
                  <KeybindSettings bindings={keybinds} onChange={changeKeybinds} />
                  {touchMode && (
                    <div className="controls-hint-grid" aria-label="Touch controls">
                      <div><span>Move stick</span> Walk or drive</div>
                      <div><span>Drag the battlefield</span> Look and aim</div>
                      <div><span>Hold Fire</span> Fire the selected weapon</div>
                      <div><span>Aim</span> Toggle or cycle aiming modes</div>
                    </div>
                  )}
                  <p className="asset-credit">
                    Trees and bushes from{' '}
                    <a href="https://sketchfab.com/3d-models/gravel-rally-tree-pack-27-trees-3-seasons-65da19fc1a4449a988f8dbaf2513ae59" target="_blank" rel="noreferrer">
                      Gravel Rally Tree Pack
                    </a>{' '}
                    by deni_spa · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> ·
                    Spring variants selected and resized for the game.
                  <br />
                    Buildings from{' '}
                    <a href="https://sketchfab.com/3d-models/rural-buildings-set-low-poly-models-51ab7e74bac347a89725f1d22b928edf" target="_blank" rel="noreferrer">
                      Rural Buildings Set
                    </a>{' '}
                    by Daniel Zhabotinsky · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> · Selected models resized and textures optimized.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {started && paused && !winner && (
          <div
            className="respawn-overlay pause-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPaused(false);
                lockPointer(viewport.current);
              }
            }}
          >
            <div className="respawn-card pause-card">
              <h3>{isMultiplayer ? `MATCH · ROOM ${rtc.roomCode ?? ''}` : 'PAUSED'}</h3>
              <p>{touchMode ? 'Tap Resume to continue' : <>Press <b>Esc</b> or click outside to resume</>}</p>
              {!isMultiplayer && (
                <div className="tank-switcher" role="group" aria-label="Select a faction">
                  <button
                    type="button"
                    className={`tank-option${faction === 'soviet' ? ' active' : ''}`}
                    onClick={() => {
                      if (faction === 'soviet') return;
                      setPaused(false);
                      setStatus('loading');
                      setHud(null);
                      setFaction('soviet');
                    }}
                  >
                    Soviet · T-34-57
                  </button>
                  <button
                    type="button"
                    className={`tank-option${faction === 'germany' ? ' active' : ''}`}
                    onClick={() => {
                      if (faction === 'germany') return;
                      setPaused(false);
                      setStatus('loading');
                      setHud(null);
                      setFaction('germany');
                    }}
                  >
                    Germany · Tiger I
                  </button>
                </div>
              )}
              {graphicsQualitySetting}
              {fpsLimitSetting}
              <KeybindSettings bindings={keybinds} onChange={changeKeybinds} />
              <div className="pause-actions">
                <button
                  type="button"
                  className="start-battle-btn"
                  onClick={() => {
                    setPaused(false);
                    lockPointer(viewport.current);
                  }}
                >
                  Resume
                </button>
                {!isMultiplayer && (
                  <button
                    className="reset"
                    type="button"
                    disabled={!ready}
                    onClick={() => {
                      game.current?.reset();
                      setPaused(false);
                      lockPointer(viewport.current);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2.3 6.7M4 5v6h6" /></svg>
                    Reset match
                  </button>
                )}
                {isMultiplayer && (
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => {
                      if (document.fullscreenElement) {
                        void document.exitFullscreen?.();
                      }
                      void rtc.leaveRoom();
                      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                      setStarted(false);
                      setIsMultiplayer(false);
                      setPaused(false);
                      setHud(null);
                      setMenuScreen('multiplayer');
                    }}
                  >
                    Leave room (AI takes over)
                  </button>
                )}
                <button
                  type="button"
                  className="menu-back-btn"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    } else {
                      void appRoot.current?.requestFullscreen?.();
                    }
                  }}
                >
                  {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                </button>
                {!isMultiplayer && (
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => {
                      if (document.pointerLockElement === viewport.current) {
                        document.exitPointerLock?.();
                      }
                      clearInputState();
                      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                      setStarted(false);
                      setIsMultiplayer(false);
                      setPaused(false);
                      setShowScoreboard(false);
                      setShowLargeMap(false);
                      setHud(null);
                      setDebugConsole(false);
                      setMenuScreen('main');
                    }}
                  >
                    Return to Hangar
                  </button>
                )}
                <button
                  type="button"
                  className="pause-exit-btn"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    }
                    void rtc.leaveRoom();
                    useDesktopStore.getState().closeWindow(windowId);
                  }}
                >
                  Exit game
                </button>
              </div>
            </div>
          </div>
        )}

        {started && showLargeMap && !paused && hud && (
          <div className="large-map-overlay" aria-label="Expanded tactical map">
            <div className="large-map-card">
              <div className="large-map-header">
                <span>TACTICAL MAP</span>
                {touchMode ? <button type="button" className="touch-control" onClick={() => setShowLargeMap(false)}>Close</button> : <small>Press {keyLabel(keybinds.shared.map)} to close</small>}
              </div>
              <TacticalMinimap hud={hud} playerFaction={faction} size={460} expanded />
            </div>
          </div>
        )}

        {started && showScoreboard && !paused && hud && (
          <div className="scoreboard-overlay" aria-label="Scoreboard">
            <div className="scoreboard-card">
              <div className="scoreboard-header">
                <span>MATCH SCOREBOARD</span>
                {touchMode ? <button type="button" className="touch-control" onClick={() => setShowScoreboard(false)}>Close</button> : <small>Hold {keyLabel(keybinds.shared.scoreboard)} to view</small>}
              </div>
              <div className="scoreboard-teams">
                {(['soviet', 'germany'] as const).map((teamFaction) => {
                  const teamEntries = (hud.scoreboard ?? [])
                    .filter((entry) => entry.faction === teamFaction)
                    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
                  const teamScore = teamFaction === 'soviet'
                    ? hud.domination.sovietScore
                    : hud.domination.germanyScore;
                  return (
                    <div key={teamFaction} className={`scoreboard-team ${teamFaction}`}>
                      <div className="scoreboard-team-title">
                        <span>{teamFaction === 'soviet' ? 'SOVIET · T-34-57' : 'GERMANY · TIGER I'}</span>
                        <span>{teamScore} / {SCORE_TARGET}</span>
                      </div>
                      <table className="scoreboard-table">
                        <thead>
                          <tr>
                            <th>Player</th>
                            <th>K</th>
                            <th>D</th>
                            <th>A</th>
                            <th>Ping</th>
                          </tr>
                        </thead>
                        <tbody>
                          {teamEntries.map((entry) => {
                            const ping = entry.peerId && rtc.gameConnection === 'connected' ? rtc.pings[entry.peerId] : 0;
                            return (
                              <tr
                                key={entry.id}
                                className={`${entry.isPlayer ? 'is-player' : ''}${!entry.alive ? ' is-dead' : ''}`}
                              >
                                <td>{entry.name}</td>
                                <td>{entry.kills}</td>
                                <td>{entry.deaths}</td>
                                <td>{entry.assists}</td>
                                <td>{entry.isHuman ? (ping ? `${ping}ms` : '—') : 'AI'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {started && hud && !hud.player.alive && !winner && (
          <div className="respawn-overlay">
            <div className="respawn-card">
              <h3>{isInfantryMode ? 'SOLDIER KILLED' : 'TANK DESTROYED'}</h3>
              <p>Respawning at base in <b>{Math.ceil(hud.player.respawnTimer)}s</b></p>
            </div>
          </div>
        )}

        {started && winner && (
          <div className="respawn-overlay">
            <div className="respawn-card victory">
              <h3>{winner === faction ? 'VICTORY!' : 'DEFEAT'}</h3>
              <p>
                <b>{winner === 'soviet' ? 'Soviet' : 'Germany'}</b> secured the battlefield · Kills: <b>{hud?.player.kills ?? 0}</b>
              </p>
              <div className="victory-actions">
                {!isMultiplayer ? (
                  <button type="button" className="start-battle-btn" onClick={() => game.current?.reset()}>
                    Play again
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => {
                        void rtc.leaveRoom();
                        mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                        setStarted(false);
                        setIsMultiplayer(false);
                        setPaused(false);
                        setHud(null);
                        setMenuScreen('multiplayer');
                      }}
                    >
                      Leave room
                    </button>
                    {rtc.isHost ? (
                      <button
                        type="button"
                        className="start-battle-btn"
                        onClick={rtc.resetMatch}
                      >
                        Rematch
                      </button>
                    ) : (
                      <span className="mp-wait-host">Waiting for the host to start a new match…</span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {started && hud && hud.player.alive && hud.player.repairing && (
          <div className="repair-overlay" aria-live="polite" aria-label="Repairing tank">
            <div className="repair-ring-wrap">
              <svg className="repair-ring-svg" viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
                <circle className="repair-ring-track" cx="42" cy="42" r="34" />
                <circle
                  className="repair-ring-fill"
                  cx="42"
                  cy="42"
                  r="34"
                  strokeDasharray={2 * Math.PI * 34}
                  strokeDashoffset={(2 * Math.PI * 34) * (1 - hud.player.repairProgress)}
                />
              </svg>
              <span className="repair-ring-time">{hud.player.repairRemaining.toFixed(1)}s</span>
            </div>
            <div className="repair-ring-label">REPAIRING · {hud.player.repairLabel}</div>
          </div>
        )}

        {started && debugConsoleAllowed && (
          <div className="debug-console-dock">
            {!debugConsoleOpen ? (
              <button
                type="button"
                className="debug-toggle-pill"
                onClick={() => setDebugConsole(true)}
                title="Open debug console (~ or F9)"
              >
                [~ / F9] DEBUG CONSOLE
              </button>
            ) : (
              <div className="debug-console-panel" role="dialog" aria-label="Debug Console">
                <div className="debug-console-header">
                  <strong>DEBUG CONSOLE</strong>
                  <button
                    type="button"
                    className="debug-close-btn"
                    onClick={() => setDebugConsole(false)}
                  >
                    Close [~]
                  </button>
                </div>

                {hud && (
                  <div className="debug-telemetry">
                    <span>{isInfantryMode ? `INFANTRY (${hud.player.infantryId.toUpperCase()})` : 'IN TANK'}</span>
                    <span>
                      {isInfantryMode
                        ? `Infantry HP ${hud.player.infantryHp}/${hud.player.infantryMaxHp} · Tank HP ${hud.player.hp}/${hud.player.maxHp}`
                        : `HP ${hud.player.hp}/${hud.player.maxHp}`}
                    </span>
                    <span>{Math.round(hud.player.speedKmh)} km/h</span>
                    <span>
                      {hud.player.engineDamaged ? 'Engine: DAMAGED' : 'Engine: OK'} ·{' '}
                      {hud.player.leftTrackDamaged ? 'Left track: DAMAGED' : 'Left track: OK'} ·{' '}
                      {hud.player.rightTrackDamaged ? 'Right track: DAMAGED' : 'Right track: OK'}
                    </span>
                  </div>
                )}

                <div className="debug-section">
                  <span className="debug-section-title">Player tank damage</span>
                  <div className="debug-btn-grid">
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('hp')}>
                      -100 HP
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('engine')}>
                      Damage engine
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('leftTrack')}>
                      Damage left track
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('rightTrack')}>
                      Damage right track
                    </button>
                    <button type="button" className="is-good" onClick={() => game.current?.debugFullRestorePlayer()}>
                      Restore HP &amp; repair
                    </button>
                    <button type="button" className="is-danger" onClick={() => game.current?.debugDamagePlayer('kill')}>
                      Destroy player tank
                    </button>
                  </div>
                </div>

                {mapMode === 'debug' && (
                  <div className="debug-section">
                    <span className="debug-section-title">Enemy tank behavior</span>
                    <div className="debug-mode-row">
                      {([
                        ['idle', 'Idle'],
                        ['patrol', 'Patrol'],
                        ['ai', 'Combat AI'],
                      ] as const).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className={debugEnemyMode === mode ? 'active' : ''}
                          onClick={() => {
                            setDebugEnemyMode(mode);
                            game.current?.debugSetEnemyMode(mode);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="debug-section">
                  <span className="debug-section-title">Reset &amp; Environment</span>
                  <div className="debug-btn-grid">
                    <button type="button" onClick={() => game.current?.debugRespawnEnemies()}>
                      Respawn enemies
                    </button>
                    <button type="button" onClick={() => game.current?.debugResetTrees()}>
                      Reset trees &amp; poles
                    </button>
                    <button type="button" onClick={() => game.current?.debugClearWrecks()}>
                      Clear wrecks
                    </button>
                    <button type="button" className="is-accent" onClick={() => game.current?.reset()}>
                      Reset everything
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {touchMode && started && ready && !paused && !showLargeMap && !showScoreboard && !debugConsoleOpen && !winner && (
          <>
            <nav className="touch-battle-nav" aria-label="Battle menu">
              <button type="button" className="touch-control" onClick={() => {
                clearInputState();
                setShowLargeMap(true);
              }}>Map</button>
              <button type="button" className="touch-control" onClick={() => {
                clearInputState();
                setShowScoreboard(true);
              }}>Scores</button>
              <button type="button" className="touch-control" onClick={() => {
                clearInputState();
                setPaused(true);
              }}>Pause</button>
            </nav>
            {hud?.player.alive && (
              <TouchBattleControls
                infantry={isInfantryMode}
                aimed={isInfantryMode ? hud.player.infantryAimMode !== 'noscope' : zoomed}
                stance={hud.player.infantryStance}
                weapon={isInfantryMode
                  ? (hud.player.infantryWeapon === 'rifle' ? 'Rifle' : 'AT4')
                  : (hud.aim.activeWeapon === 'cannon' ? 'Cannon' : 'MG')}
                fireStatus={touchFireStatus}
                canEnter={!isInfantryMode || Boolean(hud.player.nearbyEnterTankLabel)}
                canRepair={hud.player.repairing || (isInfantryMode
                  ? Boolean(hud.player.nearbyRepairTankLabel)
                  : hud.player.engineDamaged || hud.player.tracked || hud.player.hp < hud.player.maxHp)}
                repairing={hud.player.repairing}
                smokeStatus={smokeStatus}
                canSmoke={!hud.player.smokeUsed && !winner}
                onMove={moveByTouch}
                onFire={fireByTouch}
                onAim={() => game.current?.toggleZoom()}
                onZoomStep={(direction) => game.current?.zoomStep(direction)}
                onWeapon={() => game.current?.setWeapon((isInfantryMode
                  ? hud.player.infantryWeapon === 'rifle'
                  : hud.aim.activeWeapon === 'cannon') ? 'coax' : 'cannon')}
                onView={() => game.current?.togglePerspective()}
                onProne={() => game.current?.toggleProne()}
                onJump={() => game.current?.jumpInfantry()}
                onRepair={() => game.current?.toggleRepair()}
                onSmoke={() => game.current?.deploySmoke()}
                onVehicle={() => game.current?.toggleEnterExitVehicle()}
              />
            )}
          </>
        )}

        {started && hud && hud.player.alive && !hud.player.repairing && !winner && (
          <div className="interaction-prompt-dock" aria-live="polite">
            {isInfantryMode ? (
              <>
                {hud.player.nearbyEnterTankLabel && (
                  <span className="interaction-pill is-enter">{!touchMode && `[${keyLabel(combatKeybinds.vehicle)}] `}Enter tank · {hud.player.nearbyEnterTankLabel}</span>
                )}
                {hud.player.nearbyRepairTankLabel && (
                  <span className="interaction-pill is-repair">{!touchMode && `[${keyLabel(combatKeybinds.repair)}] `}Repair tank · {hud.player.nearbyRepairTankLabel} (1×)</span>
                )}
              </>
            ) : (
              <span className="interaction-pill is-exit">{!touchMode && `[${keyLabel(combatKeybinds.vehicle)}] `}Exit tank</span>
            )}
          </div>
        )}

        {started && (
          <div className="hud mtc-hud">
            <div className="mtc-left-dock">
              <TacticalMinimap hud={hud} playerFaction={faction} size={touchMode ? 88 : undefined} />
            </div>

            <div className="mtc-right-dock">
              {hud && (
                <div className="tank-vitals">
                  {!isInfantryMode && (hud.player.engineDamaged || hud.player.leftTrackDamaged || hud.player.rightTrackDamaged || hud.player.hp < hud.player.maxHp) && (
                    <div className="module-alerts">
                      {hud.player.engineDamaged && <span className="module-alert">ENGINE DAMAGED</span>}
                      {hud.player.leftTrackDamaged && <span className="module-alert">LEFT TRACK DAMAGED</span>}
                      {hud.player.rightTrackDamaged && <span className="module-alert">RIGHT TRACK DAMAGED</span>}
                      {!hud.player.repairing && (
                        <span className="module-alert is-repair-hint">{!touchMode && `[${keyLabel(keybinds.tank.repair)}] `}REPAIR FROM INSIDE (¼ SPEED)</span>
                      )}
                    </div>
                  )}
                  {!isInfantryMode && !touchMode && hud.player.alive && !winner && (
                    <div className="vital-box">
                      <span>[{keyLabel(keybinds.tank.smoke)}] {TANK_SPECS[hud.player.tankId].smoke === 'launcher' ? 'Smoke Grenades' : 'Exhaust Smoke'} · {smokeStatus}</span>
                    </div>
                  )}
                  <div className="vital-box">
                    <span>
                      {isInfantryMode
                        ? `${hud.player.infantryId === 'azusa' ? 'AZUSA' : 'KOHARU'} (${hud.player.infantryStance === 'prone' ? 'PRONE' : hud.player.infantryStance === 'crouch' ? 'CROUCHING' : 'STANDING'}) · HP ${hud.player.infantryHp}/${hud.player.infantryMaxHp}`
                        : `HP ${hud.player.hp}/${hud.player.maxHp}`}
                    </span>
                    <div className="vital-bar hp"><i style={{ width: `${hpPct}%` }} /></div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
