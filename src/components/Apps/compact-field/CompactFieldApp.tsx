import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { CompactFieldCareerSummary, CompactFieldMatchRecord } from '../../../api/progressApi';
import { useAuthStore } from '../../../store/useAuthStore';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { CareerModal } from './CareerModal';
import {
  computeCareerSummaryFromMatches,
  loadLocalCareerState,
  recordCompletedMatch,
  syncCareerWithServer,
  type RecordedMatchOutcome,
} from './careerStore';
import { formatKdaRatio, resolveValorantRank } from './rankSystem';
import {
  createCompactField,
  DEFAULT_FPS_LIMIT,
  DEFAULT_TEAM_SIZE,
  FPS_LIMITS,
  getPlaneQuotaForTeamSize,
  INFANTRY_ENABLED,
  TEAM_SIZE_OPTIONS,
  type BattleSlot,
  type DebugEnemyMode,
  type Faction,
  type FpsLimit,
  type FullSyncPacket,
  type MapMode,
  type MatchHudSnapshot,
  type NetworkRole,
  type TeamSize,
  type ViewMode,
} from './compactFieldEngine';
import { DeltaForceReticle } from './DeltaForceReticle';
import { DOMINATION_SCORE_LIMIT } from './domination';
import { EnemyDamageCam } from './EnemyDamageCam';
import { HangarScene } from './HangarScene';
import { MultiplayerPanel } from './MultiplayerPanel';
import type { ChatMessagePacket } from './multiplayerTypes';
import { SquadRosterHud } from './SquadRosterHud';
import { QUICK_RADIO_LINES, TacticalChatHud } from './TacticalChatHud';
import { TacticalMinimap } from './TacticalMinimap';
import { TankDamageDiagram } from './TankDamageDiagram';
import { getBattleTankId, TANK_SPECS, type TankClass, type TankId } from './tankActor';
import { VehicleCombatHud } from './VehicleCombatHud';
import { FABRIC_PAINTS, isTankPaint, TANK_PAINTS, type TankPaint } from './tankPaint';
import { hasCoarsePointer, TOUCH_FRAME_LIMIT } from './renderBudget';
import { defaultGraphicsQuality, GRAPHICS_QUALITIES, type GraphicsQuality } from './graphicsQuality';
import {
  defaultShaderPreset,
  SHADER_PRESETS,
  SHADER_PRESET_LABELS,
  type ShaderPreset,
} from './shaderPipeline';
import { keyLabel, loadKeybinds, normalizeKeyCode, saveKeybinds, type CombatMode, type Keybinds } from './keybinds';
import { isPlaneId, PLANE_SPECS, type PlaneId } from './planeActor';
import { KeybindSettings } from './KeybindSettings';
import { TouchBattleControls } from './TouchBattleControls';
import { useCompactFieldMultiplayer } from './useCompactFieldMultiplayer';
import { useMenuMusic } from './useMenuMusic';
import { VolumeSettings } from './VolumeSettings';
import './compactField.css';

const MOVEMENT_ACTIONS = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', ShiftRight: 'sprint',
} as const;
const PLANE_MOVEMENT_ACTIONS = {
  KeyW: 'throttleUp', KeyS: 'throttleDown', KeyA: 'rollLeft', KeyD: 'rollRight',
} as const;
type MovementAction = (typeof MOVEMENT_ACTIONS)[keyof typeof MOVEMENT_ACTIONS] | (typeof PLANE_MOVEMENT_ACTIONS)[keyof typeof PLANE_MOVEMENT_ACTIONS];
const PlayCanvasPreview = import.meta.env.DEV ? lazy(() => import('./PlayCanvasFieldPreview')) : null;
const TANK_PAINT_GROUPS = [
  { label: 'Solid', paints: ['factory', 'gray', 'olive', 'sand'] },
  { label: 'Fabric', paints: FABRIC_PAINTS },
] as const;

function tankPaintStorageKey(id: TankId) {
  return `compact-field:paint:${id}`;
}

function loadTankPaint(id: TankId): TankPaint {
  try {
    const saved = window.localStorage.getItem(tankPaintStorageKey(id));
    if (isTankPaint(saved)) return saved;
  } catch { /* Storage can be unavailable. */ }
  return 'factory';
}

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

function TankFlagIcon({ faction }: { faction: Faction }) {
  return faction === 'soviet' ? (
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
  );
}

const FACTION_CARDS: ReadonlyArray<{
  id: Faction;
  title: string;
  tankId: TankId;
  planeId?: PlaneId;
  gun: string;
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
    tankId: 'bt7',
    gun: '45 mm 20-K',
    stats: {
      firepower: 38,
      hp: 47,
      hpLabel: '580',
      dmgLabel: '173',
      speed: 96,
      speedLabel: '54.7 km/h',
      reload: 100,
      reloadLabel: '4.5s',
    },
  },
  {
    id: 'soviet',
    title: 'SOVIET',
    tankId: 't34',
    gun: '57 mm ZiS-4',
    stats: {
      firepower: 62,
      hp: 66,
      hpLabel: '820',
      dmgLabel: '293',
      speed: 92,
      speedLabel: '51.1 km/h',
      reload: 88,
      reloadLabel: '6.5s',
    },
  },
  {
    id: 'soviet',
    title: 'SOVIET',
    tankId: 'is2',
    gun: '122 mm D-25T',
    stats: {
      firepower: 98,
      hp: 98,
      hpLabel: '1220',
      dmgLabel: '630',
      speed: 60,
      speedLabel: '37.0 km/h',
      reload: 46,
      reloadLabel: '14.5s',
    },
  },
  {
    id: 'soviet',
    title: 'SOVIET',
    tankId: 'kv2',
    gun: '152 mm M-10T',
    stats: {
      firepower: 100,
      hp: 100,
      hpLabel: '1320',
      dmgLabel: '870',
      speed: 55,
      speedLabel: '34.0 km/h',
      reload: 28,
      reloadLabel: '21.0s',
    },
  },
  {
    id: 'soviet',
    title: 'SOVIET',
    tankId: 't34',
    planeId: 'la11',
    gun: '3× 23mm NS-23',
    stats: {
      firepower: 68,
      hp: 46,
      hpLabel: '560',
      dmgLabel: '46/hit',
      speed: 100,
      speedLabel: '420 km/h',
      reload: 86,
      reloadLabel: '5.2s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tankId: 'puma',
    gun: '50 mm KwK39',
    stats: {
      firepower: 41,
      hp: 50,
      hpLabel: '620',
      dmgLabel: '188',
      speed: 100,
      speedLabel: '80 km/h',
      reload: 98,
      reloadLabel: '4.6s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tankId: 'pz4h',
    gun: '75 mm KwK40 L/48',
    stats: {
      firepower: 72,
      hp: 68,
      hpLabel: '900',
      dmgLabel: '338',
      speed: 65,
      speedLabel: '39.0 km/h',
      reload: 84,
      reloadLabel: '7.0s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tankId: 'tiger1',
    gun: '88 mm KwK36',
    stats: {
      firepower: 82,
      hp: 95,
      hpLabel: '1250',
      dmgLabel: '375',
      speed: 62,
      speedLabel: '38.0 km/h',
      reload: 76,
      reloadLabel: '8.2s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tankId: 'tiger1',
    planeId: 'bf109k4',
    gun: '2× 13mm MG 131 + 30/20mm',
    stats: {
      firepower: 66,
      hp: 42,
      hpLabel: '520',
      dmgLabel: '50/hit',
      speed: 100,
      speedLabel: '405 km/h',
      reload: 84,
      reloadLabel: '5.5s',
    },
  },
];

type MenuScreen = 'main' | 'single' | 'multiplayer' | 'settings' | 'career' | 'debug';
type HangarMode = 'single' | 'multiplayer' | 'debug';

const SENSITIVITY_STORAGE_KEY = 'compact-field-mouse-sensitivity';
const FPS_LIMIT_STORAGE_KEY = 'compact-field-fps-limit';
const GRAPHICS_QUALITY_STORAGE_KEY = 'compact-field-graphics-quality';
const SHADER_PRESET_STORAGE_KEY = 'compact-field-shader-preset';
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

function loadShaderPreset(): ShaderPreset {
  const fallback = defaultShaderPreset(hasCoarsePointer());
  try {
    const stored = window.localStorage.getItem(SHADER_PRESET_STORAGE_KEY);
    return SHADER_PRESETS.find((preset) => preset === stored) ?? fallback;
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
  const chatOpenRef = useRef(false);
  const radioOpenRef = useRef(false);
  const wasLockedRef = useRef(false);
  const localChatSeqRef = useRef(1);

  const [menuScreen, setMenuScreen] = useState<MenuScreen>('main');
  const [hangarMode, setHangarMode] = useState<HangarMode>('single');
  const [teamSize, setTeamSize] = useState<TeamSize>(() => {
    try {
      const saved = Number(window.localStorage.getItem('compact-field:team-size'));
      if ((TEAM_SIZE_OPTIONS as readonly number[]).includes(saved)) return saved as TeamSize;
    } catch { /* ignore */ }
    return DEFAULT_TEAM_SIZE;
  });
  const handleSelectTeamSize = useCallback((size: TeamSize) => {
    setTeamSize(size);
    try {
      window.localStorage.setItem('compact-field:team-size', String(size));
    } catch { /* ignore */ }
  }, []);
  const [mapMode, setMapMode] = useState<MapMode>('domination');
  const [isMultiplayer, setIsMultiplayer] = useState(false);
  const [debugConsoleOpen, setDebugConsoleOpen] = useState(false);
  const [debugEnemyMode, setDebugEnemyMode] = useState<DebugEnemyMode>('idle');
  const [debugRapidFire, setDebugRapidFire] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [radioOpen, setRadioOpen] = useState(false);
  const [chatChannel, setChatChannel] = useState<'team' | 'all'>('team');
  const [chatMessages, setChatMessages] = useState<ChatMessagePacket[]>([]);
  const [mouseSensitivity, setMouseSensitivity] = useState<number>(loadMouseSensitivity);
  const [fpsLimit, setFpsLimit] = useState(loadFpsLimit);
  const fpsLimitRef = useRef(fpsLimit);
  const [graphicsQuality, setGraphicsQuality] = useState(loadGraphicsQuality);
  const graphicsQualityRef = useRef(graphicsQuality);
  const [shaderPreset, setShaderPreset] = useState(loadShaderPreset);
  const shaderPresetRef = useRef(shaderPreset);
  const [keybinds, setKeybinds] = useState(loadKeybinds);
  const keybindsRef = useRef(keybinds);
  const [faction, setFaction] = useState<Faction>('soviet');
  const [selectedTankId, setSelectedTankId] = useState<TankId>('t34');
  const [selectedPlaneId, setSelectedPlaneId] = useState<PlaneId | null>(null);
  const [tankSelectorOpen, setTankSelectorOpen] = useState(false);
  const [tankNationFilter, setTankNationFilter] = useState<'all' | Faction>('all');
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState<'all' | 'tank' | 'plane'>('all');
  const [tankPaints, setTankPaints] = useState<Record<TankId, TankPaint>>(() => ({
    t34: loadTankPaint('t34'),
    is2: loadTankPaint('is2'),
    bt7: loadTankPaint('bt7'),
    kv2: loadTankPaint('kv2'),
    pz4h: loadTankPaint('pz4h'),
    puma: loadTankPaint('puma'),
    tiger1: loadTankPaint('tiger1'),
  }));
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showLargeMap, setShowLargeMap] = useState(false);
  const [showArtilleryMap, setShowArtilleryMap] = useState(false);
  const showArtilleryMapRef = useRef(false);
  showArtilleryMapRef.current = showArtilleryMap;
  const [artilleryTarget, setArtilleryTarget] = useState<{ x: number; z: number } | null>(null);
  const artilleryTargetRef = useRef<{ x: number; z: number } | null>(null);
  artilleryTargetRef.current = artilleryTarget;
  const [artilleryHoldPct, setArtilleryHoldPct] = useState(0);
  const artilleryHoldRafRef = useRef<number | null>(null);

  const [showBomberMap, setShowBomberMap] = useState(false);
  const showBomberMapRef = useRef(false);
  showBomberMapRef.current = showBomberMap;
  const [bomberTarget, setBomberTarget] = useState<{ x: number; z: number; angle: number } | null>(null);
  const bomberTargetRef = useRef<{ x: number; z: number; angle: number } | null>(null);
  bomberTargetRef.current = bomberTarget;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('3p');
  const [zoomed, setZoomed] = useState(false);
  const [status, setStatus] = useState<keyof typeof STATUS>('loading');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadLabel, setLoadLabel] = useState('Initializing...');
  const [hud, setHud] = useState<MatchHudSnapshot | null>(null);
  const playerAliveRef = useRef(true);
  playerAliveRef.current = hud?.player.alive ?? true;
  const [attempt, setAttempt] = useState(0);
  const authUser = useAuthStore((state) => state.user);
  const [careerSummary, setCareerSummary] = useState<CompactFieldCareerSummary>(() => loadLocalCareerState().summary);
  const [careerMatches, setCareerMatches] = useState<CompactFieldMatchRecord[]>(() => loadLocalCareerState().matches);
  const [careerNextCursor, setCareerNextCursor] = useState<string | null>(null);
  const [careerSynced, setCareerSynced] = useState(false);
  const [careerInitialTab, setCareerInitialTab] = useState<'overview' | 'history' | 'leaderboard'>('overview');
  const [lastMatchOutcome, setLastMatchOutcome] = useState<RecordedMatchOutcome | null>(null);
  const matchRecordedRef = useRef(false);
  const careerSummaryRef = useRef(careerSummary);
  careerSummaryRef.current = careerSummary;

  const mpSessionRef = useRef<{
    networkRole: NetworkRole;
    peerId: string | null;
    slots: BattleSlot[];
    fullSync: FullSyncPacket | null;
    teamSize?: TeamSize;
  }>({
    networkRole: 'offline',
    peerId: null,
    slots: [],
    fullSync: null,
  });

  const pendingSyncPeersRef = useRef<Map<string, { username: string; team: Faction; prefersPuma?: boolean; tankId?: TankId }>>(new Map());
  const engineReadyRef = useRef(false);

  const buildInitialSlots = (
    peersList: ReadonlyArray<{
      peerId: string;
      username: string;
      team?: Faction;
      prefersPuma?: boolean;
    }>,
    peerTanks: ReadonlyMap<string, TankId>,
    hostPeerId: string,
    hostTankId: TankId,
    matchTeamSize: number,
  ): BattleSlot[] => {
    const planeQuota = getPlaneQuotaForTeamSize(matchTeamSize);
    const tanksPerTeam = Math.max(1, matchTeamSize - planeQuota);
    const slots: BattleSlot[] = [];
    for (const team of ['soviet', 'germany'] as const) {
      const humans = peersList.filter((peer) => (peer.team ?? 'soviet') === team);
      const teamSlots = Array.from({ length: tanksPerTeam }, (_, index): BattleSlot => {
        const specId = getBattleTankId(team, index);
        return {
          slotIndex: index,
          tankId: team + '-' + index,
          specId,
          faction: team,
          controller: 'ai',
          peerId: null,
          name: TANK_SPECS[specId].label + ' Bot #' + (index + 1),
          ping: 0,
        };
      });
      for (const human of [...humans].sort((a, b) => Number(Boolean(b.prefersPuma)) - Number(Boolean(a.prefersPuma)))) {
        const requestedTank = human.peerId === hostPeerId ? hostTankId : peerTanks.get(human.peerId);
        const validTank = requestedTank && TANK_SPECS[requestedTank]?.faction === team
          ? requestedTank
          : (human.prefersPuma && team === 'germany' ? 'puma' : undefined);
        const slot = (validTank ? teamSlots.find((s) => s.specId === validTank && !s.peerId) : undefined)
          ?? teamSlots.find((s) => !s.peerId);
        if (slot) {
          if (validTank) slot.specId = validTank;
          Object.assign(slot, { controller: 'human', peerId: human.peerId, name: human.username });
        }
      }
      slots.push(...teamSlots);
    }
    return slots;
  };

  const normalizeTeamSize = (raw: number): TeamSize =>
    ((TEAM_SIZE_OPTIONS as readonly number[]).includes(raw) ? raw : DEFAULT_TEAM_SIZE) as TeamSize;

  const rtc = useCompactFieldMultiplayer({
    onHostMatchStart: (myPeerId, myFaction, peersList, peerTanks) => {
      pendingSyncPeersRef.current.clear();
      engineReadyRef.current = false;
      const roomSize = normalizeTeamSize(rtcRef.current.roomTeamSize);
      const initialSlots = buildInitialSlots(peersList, peerTanks, myPeerId, selectedTankId, roomSize);
      mpSessionRef.current = {
        networkRole: 'host',
        peerId: myPeerId,
        slots: initialSlots,
        fullSync: null,
        teamSize: roomSize,
      };
      setFaction(myFaction);
      setMapMode('domination');
      setDebugEnemyMode('ai');
      setDebugRapidFire(false);
      setDebugConsoleOpen(false);
      debugConsoleOpenRef.current = false;
      setIsMultiplayer(true);
      setPaused(false);
      setLoadProgress(4);
      setLoadLabel('Hosting match...');
      setStatus('loading');
      setHud(null);
      setChatMessages([]);
      setStarted(true);
      lockPointer(viewport.current);
    },
    onMatchStarted: (snapshot, myPeerId, myFaction) => {
      engineReadyRef.current = false;
      const roomSize = normalizeTeamSize(rtcRef.current.roomTeamSize);
      mpSessionRef.current = {
        networkRole: 'client',
        peerId: myPeerId,
        slots: snapshot.slots,
        fullSync: snapshot,
        teamSize: roomSize,
      };
      setFaction(myFaction);
      setMapMode('domination');
      setDebugEnemyMode('ai');
      setDebugRapidFire(false);
      setDebugConsoleOpen(false);
      debugConsoleOpenRef.current = false;
      setIsMultiplayer(true);
      setPaused(false);
      setLoadProgress(4);
      setLoadLabel('Connecting to match...');
      setStatus('loading');
      setHud(null);
      setChatMessages([]);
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
      if (packet.notice) {
        const notice = packet.notice;
        setChatMessages((prev) => [
          ...prev.slice(-39),
          {
            type: 'chat_message',
            id: -(localChatSeqRef.current++),
            channel: 'system',
            sender: 'SYSTEM',
            senderFaction: notice.faction,
            senderPeerId: null,
            text: notice.text,
            timestamp: Date.now(),
          },
        ]);
      }
    },
    onChatMessage: (packet) => {
      setChatMessages((prev) => [...prev.slice(-39), packet]);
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
    onClientSyncRequest: (peerId, username, team, prefersPuma, tankId) => {
      if (!engineReadyRef.current || !game.current) {
        pendingSyncPeersRef.current.set(peerId, { username, team, prefersPuma, tankId });
        return;
      }
      const res = game.current.replaceAiSlotWithPlayer(peerId, username, team, prefersPuma, tankId);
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
    game.current?.setFreeLook(false);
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

  function setChatInputOpen(open: boolean) {
    chatOpenRef.current = open;
    setChatOpen(open);
    if (open) {
      radioOpenRef.current = false;
      setRadioOpen(false);
      clearInputState();
      if (document.pointerLockElement === viewport.current) {
        document.exitPointerLock?.();
      }
    } else if (started && !pausedRef.current && !debugConsoleOpenRef.current) {
      lockPointer(viewport.current);
    }
  }

  function setRadioMenuOpen(open: boolean) {
    radioOpenRef.current = open;
    setRadioOpen(open);
  }

  function sendBattleChat(text: string, overrideChannel?: 'team' | 'all') {
    const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!clean) return;
    const channel = overrideChannel ?? chatChannel;
    if (isMultiplayer) {
      rtcRef.current.sendChatMessage(channel, clean);
      return;
    }
    const senderName = hud?.player.driverName || TANK_SPECS[selectedTankId].label;
    setChatMessages((prev) => [
      ...prev.slice(-39),
      {
        type: 'chat_message',
        id: localChatSeqRef.current++,
        channel,
        sender: senderName,
        senderFaction: faction,
        senderPeerId: null,
        text: clean,
        timestamp: Date.now(),
      },
    ]);
  }
  const sendBattleChatRef = useRef(sendBattleChat);
  sendBattleChatRef.current = sendBattleChat;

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
      if (pausedRef.current || chatOpenRef.current) return false;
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
      playerTankId: selectedTankId,
      playerPlaneId: selectedPlaneId,
      teamSize: mp.networkRole === 'offline' ? teamSize : (mp.teamSize ?? teamSize),
      tankPaints,
      roomPaintSeed: rtcRef.current.roomCode ?? undefined,
      fpsLimit: fpsLimitRef.current,
      graphicsQuality: graphicsQualityRef.current,
      shaderPreset: shaderPresetRef.current,
      mapMode,
      networkRole: mp.networkRole,
      myPeerId: mp.peerId,
      initialSlots: mp.slots.length > 0 ? mp.slots : undefined,
      initialFullSync: mp.fullSync,
      isActive,
      isPressed: (key) => {
        if (touchKeys.current.has(key)) return true;
        if (!keyboard.current.size) return false;
        const mode = game.current?.getCombatMode();
        const action = mode === 'plane'
          ? PLANE_MOVEMENT_ACTIONS[key as keyof typeof PLANE_MOVEMENT_ACTIONS]
          : MOVEMENT_ACTIONS[key as keyof typeof MOVEMENT_ACTIONS];
        if (!action) return false;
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
              game.current.replaceAiSlotWithPlayer(peerId, info.username, info.team, info.prefersPuma, info.tankId);
            }
            pendingSyncPeersRef.current.clear();
            rtcRef.current.broadcastFullSync(game.current.exportFullSync());
          }
        }
      },
    });

    window.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!loaded || event.defaultPrevented || event.ctrlKey || event.metaKey ||
        (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))) return;
      if (event.code === 'AltLeft' || event.code === 'AltRight') {
        if (isActive()) {
          event.preventDefault();
          if (!event.repeat) game.current?.setFreeLook(true);
        }
        return;
      }
      if (event.code === 'Escape' && !event.repeat) {
        if (chatOpenRef.current) {
          event.preventDefault();
          setChatInputOpen(false);
          return;
        }
        if (radioOpenRef.current) {
          event.preventDefault();
          setRadioMenuOpen(false);
          return;
        }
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
      if (radioOpenRef.current && /^Digit[1-5]$/.test(code)) {
        event.preventDefault();
        if (!event.repeat) {
          const idx = Number(code.slice(5)) - 1;
          const line = QUICK_RADIO_LINES[idx];
          if (line) sendBattleChatRef.current(line, 'team');
          setRadioMenuOpen(false);
        }
        return;
      }
      if (showArtilleryMapRef.current) {
        const step = 14;
        const clamp = (v: number) => Math.max(-270, Math.min(270, v));
        if (event.code === 'ArrowUp') {
          event.preventDefault();
          setArtilleryTarget((prev) => ({ x: prev?.x ?? 0, z: clamp((prev?.z ?? 0) - step) }));
          return;
        }
        if (event.code === 'ArrowDown') {
          event.preventDefault();
          setArtilleryTarget((prev) => ({ x: prev?.x ?? 0, z: clamp((prev?.z ?? 0) + step) }));
          return;
        }
        if (event.code === 'ArrowLeft') {
          event.preventDefault();
          setArtilleryTarget((prev) => ({ x: clamp((prev?.x ?? 0) - step), z: prev?.z ?? 0 }));
          return;
        }
        if (event.code === 'ArrowRight') {
          event.preventDefault();
          setArtilleryTarget((prev) => ({ x: clamp((prev?.x ?? 0) + step), z: prev?.z ?? 0 }));
          return;
        }
        if (event.code === 'Enter') {
          event.preventDefault();
          if (!event.repeat) {
            const target = artilleryTargetRef.current ?? { x: 0, z: 0 };
            if (game.current?.callArtilleryStrike(target.x, target.z)) {
              setArtilleryTarget(null);
              setShowArtilleryMap(false);
            }
          }
          return;
        }
      }
      if (showBomberMapRef.current) {
        const step = 14;
        const clamp = (v: number) => Math.max(-260, Math.min(260, v));
        if (event.code === 'ArrowUp') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: prev?.x ?? 0, z: clamp((prev?.z ?? 0) - step), angle: prev?.angle ?? 0 }));
          return;
        }
        if (event.code === 'ArrowDown') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: prev?.x ?? 0, z: clamp((prev?.z ?? 0) + step), angle: prev?.angle ?? 0 }));
          return;
        }
        if (event.code === 'ArrowLeft') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: clamp((prev?.x ?? 0) - step), z: prev?.z ?? 0, angle: prev?.angle ?? 0 }));
          return;
        }
        if (event.code === 'ArrowRight') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: clamp((prev?.x ?? 0) + step), z: prev?.z ?? 0, angle: prev?.angle ?? 0 }));
          return;
        }
        if (event.code === 'KeyQ') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: prev?.x ?? 0, z: prev?.z ?? 0, angle: (prev?.angle ?? 0) - Math.PI / 12 }));
          return;
        }
        if (event.code === 'KeyE') {
          event.preventDefault();
          setBomberTarget((prev) => ({ x: prev?.x ?? 0, z: prev?.z ?? 0, angle: (prev?.angle ?? 0) + Math.PI / 12 }));
          return;
        }
        if (event.code === 'Enter') {
          event.preventDefault();
          if (!event.repeat) {
            const target = bomberTargetRef.current ?? { x: 0, z: 0, angle: 0 };
            if (game.current?.callBomberStrike(target.x, target.z, target.angle)) {
              setBomberTarget(null);
              showBomberMapRef.current = false;
              setShowBomberMap(false);
            }
          }
          return;
        }
      }
      if (code === bindings.shared.chat) {
        event.preventDefault();
        if (!event.repeat) setChatInputOpen(true);
        return;
      }
      if (code === bindings.shared.radio) {
        event.preventDefault();
        if (!event.repeat) setRadioMenuOpen(!radioOpenRef.current);
        return;
      }
      if (code === bindings.shared.scoreboard) {
        event.preventDefault();
        scoreboardKeys.current.add(event.code);
        setShowScoreboard(true);
        return;
      }
      if (code === bindings.shared.map) {
        event.preventDefault();
        if (!event.repeat) {
          showArtilleryMapRef.current = false;
          setShowArtilleryMap(false);
          showBomberMapRef.current = false;
          setShowBomberMap(false);
          setShowLargeMap((prev) => !prev);
        }
        return;
      }
      if (code === bindings.shared.bomber) {
        event.preventDefault();
        if (!event.repeat) {
          setShowLargeMap(false);
          showArtilleryMapRef.current = false;
          setShowArtilleryMap(false);
          setShowBomberMap((prev) => {
            const next = !prev;
            showBomberMapRef.current = next;
            if (next) {
              setBomberTarget((cur) => cur ?? { x: 0, z: 0, angle: faction === 'soviet' ? 0 : Math.PI });
              keyboard.current.clear();
              if (document.pointerLockElement === viewport.current) {
                document.exitPointerLock?.();
              }
            }
            return next;
          });
        }
        return;
      }
      if (code === bindings.shared.artillery) {
        event.preventDefault();
        if (!event.repeat) {
          setShowLargeMap(false);
          showBomberMapRef.current = false;
          setShowBomberMap(false);
          setShowArtilleryMap((prev) => {
            const next = !prev;
            showArtilleryMapRef.current = next;
            if (next) {
              setArtilleryTarget((cur) => cur ?? { x: 0, z: 0 });
              keyboard.current.clear();
              if (document.pointerLockElement === viewport.current) {
                document.exitPointerLock?.();
              }
            }
            return next;
          });
        }
        return;
      }
      // Allow quick 1..5 vehicle switching while dead on the respawn screen
      if (!playerAliveRef.current && /^Digit[1-9]$/.test(code)) {
        const idx = Number(code.slice(5)) - 1;
        const factionCards = FACTION_CARDS.filter((c) => c.id === faction);
        const picked = factionCards[idx];
        if (picked) {
          event.preventDefault();
          game.current?.setNextSpawnVehicle(picked.planeId ?? picked.tankId);
        }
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
        case 'sprint':
        case 'throttleUp':
        case 'throttleDown':
        case 'rollLeft':
        case 'rollRight': keyboard.current.set(event.code, { mode, action }); break;
        case 'reload':
        case 'repair': game.current?.toggleRepair(); break;
        case 'smoke': game.current?.deploySmoke(); break;
        case 'switchAmmo': game.current?.switchAmmo(); break;
        case 'vehicle': game.current?.toggleEnterExitVehicle(); break;
        case 'view': game.current?.togglePerspective(); break;
        case 'prone': game.current?.toggleProne(); break;
        case 'jump': game.current?.jumpInfantry(); break;
        case 'primary': game.current?.setWeapon('cannon'); break;
        case 'secondary': game.current?.setWeapon('coax'); break;
        case 'tertiary': game.current?.setWeapon('turret_mg'); break;
        case 'quaternary': game.current?.setWeapon('hull_mg'); break;
      }
    }, options);

    window.addEventListener('keyup', (event) => {
      if (event.code === 'AltLeft' || event.code === 'AltRight') {
        game.current?.setFreeLook(false);
      }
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
      if (wasLockedRef.current && !lockedNow && loaded && playerAliveRef.current && !debugConsoleOpenRef.current && !chatOpenRef.current && !showArtilleryMapRef.current && !showBomberMapRef.current) {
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
  }, [attempt, faction, mapMode, started, tankPaints, teamSize, windowId]);

  const isInfantryMode = hud?.player.mode === 'infantry';
  const isPlaneMode = hud?.player.mode === 'plane';
  const touchReload = hud ? (isInfantryMode ? hud.player.infantryReloadLeft : hud.player.reloadLeft) : 0;
  const touchFireStatus = hud && hud.aim.activeWeapon !== 'cannon' && !isInfantryMode
    ? (hud.aim.coaxOverheated ? 'Hot' : `${Math.round(hud.aim.coaxHeat * 100)}% heat`)
    : (!isInfantryMode && hud?.player.barrelDamaged
      ? 'Jam'
      : !isInfantryMode && (hud?.player.ammoCount ?? 0) <= 0
        ? 'Empty'
        : touchReload > 0
          ? `${touchReload.toFixed(1)}s`
          : !isInfantryMode && hud
            ? `${hud.player.ammoCount}/${hud.player.maxAmmo}`
            : 'Ready');
  const winner = hud?.domination.winner ?? null;

  // Release pointer lock automatically when dead so player can click any vehicle on the respawn picker
  useEffect(() => {
    if (!started || !hud || winner) return;
    if (!hud.player.alive && document.pointerLockElement === viewport.current) {
      document.exitPointerLock?.();
    }
  }, [started, hud?.player.alive, winner]);
  const activeFactionCard = selectedPlaneId
    ? (FACTION_CARDS.find((card) => card.planeId === selectedPlaneId) ?? FACTION_CARDS[0])
    : (FACTION_CARDS.find((card) => !card.planeId && card.tankId === selectedTankId) ?? FACTION_CARDS[0]);
  const activeTank = TANK_SPECS[activeFactionCard.tankId];
  const activePlane = activeFactionCard.planeId ? PLANE_SPECS[activeFactionCard.planeId] : null;
  const activePaint = tankPaints[activeTank.id];
  const smokeStatus = hud?.player.smokeUsed ? 'Used' : 'Ready';
  const careerRank = resolveValorantRank(careerSummary.rating, careerSummary.matchesPlayed);

  useEffect(() => {
    const initial = loadLocalCareerState();
    setCareerSummary(initial.summary);
    setCareerMatches(initial.matches);
    const controller = new AbortController();
    void syncCareerWithServer(controller.signal).then((res) => {
      if (controller.signal.aborted) return;
      setCareerSummary(res.summary);
      setCareerMatches(res.matches);
      setCareerNextCursor(res.nextCursor);
      setCareerSynced(res.syncedFromServer);
    });
    return () => controller.abort();
  }, [authUser?.id, started]);

  useEffect(() => {
    if (!started || !winner) {
      matchRecordedRef.current = false;
      if (!winner) setLastMatchOutcome(null);
      return;
    }
    if (matchRecordedRef.current || mapMode === 'debug' || !hud) return;
    matchRecordedRef.current = true;
    const outcome = recordCompletedMatch(
      {
        mode: isMultiplayer ? 'multiplayer' : 'single',
        faction,
        tankId: hud.player.tankId,
        result: winner === faction ? 'victory' : 'defeat',
        kills: hud.player.kills,
        deaths: hud.player.deaths,
        assists: hud.player.assists,
        damageDealt: hud.player.damageDealt,
        sovietScore: hud.domination.sovietScore,
        germanyScore: hud.domination.germanyScore,
        durationSeconds: Math.max(1, Math.round(hud.matchElapsedSeconds)),
      },
      careerSummaryRef.current,
    );
    setLastMatchOutcome(outcome);
    setCareerMatches((prev) => {
      const next = [outcome.record, ...prev.filter((m) => m.id !== outcome.record.id)];
      setCareerSummary(computeCareerSummaryFromMatches(next));
      return next;
    });
  }, [started, winner, mapMode, hud, isMultiplayer, faction]);

  function selectTankPaint(paint: TankPaint) {
    setTankPaints((current) => ({ ...current, [activeTank.id]: paint }));
    try {
      window.localStorage.setItem(tankPaintStorageKey(activeTank.id), paint);
    } catch { /* The current session still retains the selection. */ }
  }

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
    chatOpenRef.current = false;
    radioOpenRef.current = false;
    setChatOpen(false);
    setRadioOpen(false);
    setChatMessages([]);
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

  const shaderPresetSetting = (
    <label className="setting-row setting-inline">
      <span className="setting-label">Shader</span>
      <select
        className="setting-select"
        value={shaderPreset}
        onChange={(event) => {
          const preset = SHADER_PRESETS.find((value) => value === event.target.value);
          if (preset === undefined) return;
          shaderPresetRef.current = preset;
          setShaderPreset(preset);
          game.current?.setShaderPreset(preset);
          try {
            window.localStorage.setItem(SHADER_PRESET_STORAGE_KEY, preset);
          } catch {
            // The setting still applies for the current session.
          }
        }}
      >
        {SHADER_PRESETS.map((preset) => (
          <option key={preset} value={preset}>{SHADER_PRESET_LABELS[preset]}</option>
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
          data-aiming={started && !paused && !debugConsoleOpen && !chatOpen ? 'true' : 'false'}
          data-sniper={viewMode === '1p' || zoomed ? 'true' : 'false'}
          aria-label="3D tank scene"
          onContextMenu={(event) => event.preventDefault()}
          onWheel={(event) => {
            if (!started || paused || debugConsoleOpen || chatOpen) return;
            game.current?.zoomStep(event.deltaY);
          }}
          onPointerDown={(event) => {
            if (!started || paused || debugConsoleOpen || chatOpen) return;
            if (event.pointerType === 'touch') {
              if (!ready || !hud?.player.alive || winner || showLargeMap || showArtilleryMap || showBomberMap || showScoreboard || touchAim.current) return;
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
            if (!started || paused || debugConsoleOpen || chatOpen) return;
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
                  {p.amount > 0 && `-${p.amount}`}
                  {p.zone === 'engine' && <small> ENGINE!</small>}
                  {p.zone === 'tracks' && <small>{p.amount > 0 ? ' TRACK!' : 'TRACK BROKEN'}</small>}
                  {p.zone === 'turret' && <small> TURRET!</small>}
                  {p.zone === 'barrel' && <small> BARREL!</small>}
                  {p.zone === 'front' && <small> FRONT</small>}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Top-Left: Circular Tactical Minimap + Match Timer + Artillery Status */}
        {started && (
          <div className="hud-top-left">
            <TacticalMinimap
              hud={hud}
              playerFaction={faction}
              shape="circle"
              size={touchMode ? 96 : 156}
              elapsedSeconds={hud?.matchElapsedSeconds ?? 0}
              mapKeyLabel={keyLabel(keybinds.shared.map)}
            />
            {hud && (
              <div className="support-hud-strip">
                <button
                  type="button"
                  className={`artillery-hud-pill${hud.artillery.charges > 0 ? ' is-ready' : ''}`}
                  onClick={() => {
                    setShowLargeMap(false);
                    showBomberMapRef.current = false;
                    setShowBomberMap(false);
                    setShowArtilleryMap((prev) => {
                      const next = !prev;
                      showArtilleryMapRef.current = next;
                      if (next) setArtilleryTarget((cur) => cur ?? { x: 0, z: 0 });
                      return next;
                    });
                  }}
                  title="Artillery strike menu"
                >
                  <span className="artillery-hud-key">{keyLabel(keybinds.shared.artillery)}</span>
                  {hud.artillery.charges > 0 ? (
                    <strong>ARTY READY ×{hud.artillery.charges}</strong>
                  ) : (
                    <span>ARTY {hud.artillery.killsProgress}/{hud.artillery.killsRequired}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={`artillery-hud-pill is-bomber${hud.bomber.charges > 0 ? ' is-ready' : ''}`}
                  onClick={() => {
                    setShowLargeMap(false);
                    showArtilleryMapRef.current = false;
                    setShowArtilleryMap(false);
                    setShowBomberMap((prev) => {
                      const next = !prev;
                      showBomberMapRef.current = next;
                      if (next) setBomberTarget((cur) => cur ?? { x: 0, z: 0, angle: faction === 'soviet' ? 0 : Math.PI });
                      return next;
                    });
                  }}
                  title="Bomber airstrike menu"
                >
                  <span className="artillery-hud-key">{keyLabel(keybinds.shared.bomber)}</span>
                  {hud.bomber.charges > 0 ? (
                    <strong>BOMBER READY ×{hud.bomber.charges}</strong>
                  ) : (
                    <span>BOMBER {hud.bomber.killsProgress}/{hud.bomber.killsRequired}</span>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Top-Center: Sector Objectives Strip (Ally ALWAYS left/blue, Enemy ALWAYS right/red) */}
        {started && hud && (() => {
          const allyScore = faction === 'soviet' ? hud.domination.sovietScore : hud.domination.germanyScore;
          const enemyScore = faction === 'soviet' ? hud.domination.germanyScore : hud.domination.sovietScore;
          const allyTag = faction === 'soviet' ? 'SU' : 'DE';
          const enemyTag = faction === 'soviet' ? 'DE' : 'SU';
          const allyName = faction === 'soviet' ? 'Soviet' : 'Germany';
          const enemyName = faction === 'soviet' ? 'Germany' : 'Soviet';
          return (
          <div className="battle-topbar">
            <div className="battle-topbar-row">
              <div className="topbar-team soviet" title={`${allyName} (Ally) score`}>
                <span className="topbar-team-tag">{allyTag}</span>
                <b>{allyScore}</b>
                <div className="topbar-score-track">
                  <i style={{ width: `${(allyScore / DOMINATION_SCORE_LIMIT) * 100}%` }} />
                </div>
              </div>

              <div className="capture-strip" aria-label="Capture point status">
                {hud.domination.zones.map((z) => {
                  const ownerCls = z.owner === 'neutral'
                    ? 'owner-neutral'
                    : z.owner === faction ? 'owner-soviet' : 'owner-germany';
                  return (
                  <div
                    key={z.id}
                    className={`cap-badge ${ownerCls}${z.contested ? ' contested' : ''}`}
                    title={`Capture point ${z.id}: ${z.owner}`}
                  >
                    <span>{z.id}</span>
                    <div className="cap-progress">
                      <i style={{ width: `${Math.abs(z.progress)}%` }} />
                    </div>
                  </div>
                  );
                })}
              </div>

              <div className="topbar-team germany" title={`${enemyName} (Enemy) score`}>
                <div className="topbar-score-track">
                  <i style={{ width: `${(enemyScore / DOMINATION_SCORE_LIMIT) * 100}%` }} />
                </div>
                <b>{enemyScore}</b>
                <span className="topbar-team-tag">{enemyTag}</span>
              </div>
            </div>

            {(hud.player.inSafezone || (!winner && hud.domination.sovietScore === DOMINATION_SCORE_LIMIT
              && hud.domination.germanyScore === DOMINATION_SCORE_LIMIT)) && (
              <div className="battle-topbar-sub">
                {hud.player.inSafezone ? (
                  <span className="safezone-pill" role="status">SAFEZONE</span>
                ) : (
                  <span className="topbar-objective-sub is-overtime">OVERTIME</span>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* Top-Right: Telemetry Strip + Kill Feed */}
        {started && (
          <div className="hud-top-right">
            <div className="telemetry-strip" aria-label="Performance and network stats">
              <span>
                Frame Rate:{' '}
                <b className={(hud?.fps ?? 60) >= Math.min(50, fpsLimit * 0.9) ? 'is-good' : (hud?.fps ?? 60) >= 30 ? 'is-warn' : 'is-bad'}>
                  {hud?.fps ?? 0}
                </b>
              </span>
              <span>
                Delay:{' '}
                <b
                  className={
                    rtc.myPing ? (rtc.myPing <= 60 ? 'is-good' : rtc.myPing <= 130 ? 'is-warn' : 'is-bad') : undefined
                  }
                >
                  {rtc.gameConnection === 'connected' && rtc.myPing ? `${rtc.myPing}ms` : '—'}
                </b>
              </span>
              <span>
                Packet Loss:{' '}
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
                <b>{rtc.gameConnection === 'connected' ? 'ONLINE' : 'CONNECTING'}</b>
                <span>{rtc.peers.length}/12</span>
              </div>
            )}

            {hud && hud.killfeed.length > 0 && (
              <ul className="killfeed" aria-label="Kill feed">
                {hud.killfeed.map((k) => (
                  <li key={k.id} className={`kf-${k.killerFaction}`}>
                    <strong className={`kf-name is-${k.killerFaction === faction ? 'ally' : 'enemy'}`}>{k.killer}</strong>
                    <svg className="kf-icon" viewBox="0 0 24 12" width="18" height="10" aria-hidden="true">
                      <rect x="3" y="6.5" width="14" height="4" rx="1.8" fill="currentColor" />
                      <path d="M6 6.5 L8 3.5 H13 L14.5 6.5" fill="currentColor" />
                      <line x1="13" y1="4.8" x2="21.5" y2="4.8" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                    <span className={`kf-name is-${k.killerFaction === faction ? 'enemy' : 'ally'}`}>{k.victim}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {started && !ready && (
          <div className="loading-screen" role="status" aria-live="polite" aria-label="Loading battlefield">
            <div className="loading-backdrop-grid" aria-hidden="true" />
            <div className="loading-center">
              <span className="loading-eyebrow">
                {mapMode === 'debug'
                  ? 'TEST RANGE'
                  : isMultiplayer
                    ? `${mpSessionRef.current.teamSize ?? teamSize}V${mpSessionRef.current.teamSize ?? teamSize} ONLINE DOMINATION`
                    : `${teamSize}V${teamSize} DOMINATION`}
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
            <HangarScene
              tankId={selectedPlaneId ?? selectedTankId}
              paint={activePaint}
              previewOffset={menuScreen === 'multiplayer' && !rtc.roomCode ? 1.85 : 0}
            />

            {/* Top Action & Mode Bar */}
            <header className="hangar-topbar">
              <div className="hangar-brand">
                <img className="hangar-brand-mark" src={`${import.meta.env.BASE_URL}assets/icons/compact-field.svg`} alt="" />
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
                    aria-pressed={hangarMode === 'single'}
                    onClick={() => {
                      setHangarMode('single');
                      setMenuScreen('main');
                    }}
                  >
                    {teamSize}v{teamSize} AI
                  </button>
                  <button
                    type="button"
                    className={`hangar-mode-btn${hangarMode === 'multiplayer' ? ' active' : ''}`}
                    aria-pressed={hangarMode === 'multiplayer'}
                    onClick={() => {
                      setHangarMode('multiplayer');
                      setMenuScreen('multiplayer');
                    }}
                  >
                    {teamSize}v{teamSize} ONLINE
                  </button>
                  {canUseDebugMap && (
                    <button
                      type="button"
                      className={`hangar-mode-btn is-debug${hangarMode === 'debug' ? ' active' : ''}`}
                      aria-pressed={hangarMode === 'debug'}
                      onClick={() => {
                        setHangarMode('debug');
                        setMenuScreen('main');
                      }}
                    >
                      TEST RANGE
                    </button>
                  )}
                </div>
                {hangarMode !== 'debug' && (
                  <div className="hangar-size-switch" role="group" aria-label="Team size">
                    {TEAM_SIZE_OPTIONS.map((size) => {
                      const airCount = getPlaneQuotaForTeamSize(size);
                      const tankCount = size - airCount;
                      return (
                        <button
                          key={size}
                          type="button"
                          className={`hangar-size-btn${teamSize === size ? ' active' : ''}`}
                          aria-pressed={teamSize === size}
                          title={`${tankCount} Tanks + ${airCount} Plane${airCount > 1 ? 's' : ''} / team`}
                          onClick={() => handleSelectTeamSize(size)}
                        >
                          {size}v{size}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="hangar-top-actions">
                <button
                  type="button"
                  className={`hangar-rank-pill${menuScreen === 'career' ? ' active' : ''}`}
                  style={{ '--rank-color': careerRank.tier.color, '--rank-glow': careerRank.tier.glow } as CSSProperties}
                  title="Career, Match History & Ranked"
                  aria-label={`Career and Ranked: ${careerRank.tier.name}`}
                  onClick={() => {
                    setCareerInitialTab('overview');
                    setMenuScreen((prev) => (prev === 'career' ? 'main' : 'career'));
                  }}
                >
                  <img src={careerRank.iconUrl} alt="" width={28} height={28} />
                  <div className="hangar-rank-meta">
                    <strong style={{ color: careerRank.tier.color }}>{careerRank.tier.name.toUpperCase()}</strong>
                    <span>
                      {careerRank.isUnranked
                        ? 'CAREER · HISTORY'
                        : careerRank.isRadiant
                          ? `${careerRank.rrInTier} RR · ${careerSummary.kdaRatio.toFixed(2)} KDA`
                          : `${careerRank.rrInTier}/100 RR · ${careerSummary.kdaRatio.toFixed(2)} KDA`}
                    </span>
                  </div>
                </button>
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
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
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

            {/* Right Compact Tank Spec Strip */}
            <aside
              className={`hangar-spec-panel${menuScreen === 'multiplayer' && !rtc.roomCode ? ' is-mp-active' : ''}`}
              aria-label="Tank stats"
            >
              <div className="hangar-spec-head">
                <strong>{activePlane ? `${activePlane.label} · ${activePlane.roleLabel}` : TANK_CLASS_LABELS[activeTank.tankClass]}</strong>
                <span className={`hangar-spec-nation ${activeFactionCard.id}`}>
                  {activeFactionCard.title}
                </span>
              </div>
              <div className="hangar-spec-gun">{activeFactionCard.gun}</div>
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
            </aside>

            <details className="hangar-paint">
              <summary>Tank paint <span>{TANK_PAINTS[activePaint].label}</span></summary>
              <div className="hangar-paint-panel">
                {TANK_PAINT_GROUPS.map(({ label, paints }) => (
                  <fieldset key={label}>
                    <legend>{label}</legend>
                    <div className="hangar-paint-options">
                      {paints.map((paint) => {
                        const { label: name, colors } = TANK_PAINTS[paint];
                        const [base, patch, dark] = colors;
                        return (
                          <button key={paint} type="button" aria-pressed={activePaint === paint} onClick={() => selectTankPaint(paint)}>
                            <span className="hangar-paint-chip" aria-hidden="true" data-fabric={Boolean(patch)} data-paint={paint}
                              style={{ '--paint-base': base, '--paint-patch': patch, '--paint-dark': dark } as CSSProperties} />
                            {name}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
              </div>
            </details>

            {/* Bottom Collapsible Tank Selector */}
            <div className={`hangar-tank-dock${tankSelectorOpen ? ' is-open' : ''}`}>
              {tankSelectorOpen ? (
                <section className="hangar-carousel" aria-label="Select a tank">
                  <div className="hangar-carousel-head">
                    <div className="hangar-nation-tabs" role="tablist" aria-label="Filter tanks by nation">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={tankNationFilter === 'all'}
                        className={`hangar-nation-tab${tankNationFilter === 'all' ? ' active' : ''}`}
                        onClick={() => setTankNationFilter('all')}
                      >
                        All <span>{FACTION_CARDS.length}</span>
                      </button>
                      {Array.from(new Map(FACTION_CARDS.map((card) => [card.id, card.title])).entries()).map(([nationId, nationTitle]) => {
                        const count = FACTION_CARDS.filter((c) => c.id === nationId).length;
                        return (
                          <button
                            key={nationId}
                            type="button"
                            role="tab"
                            aria-selected={tankNationFilter === nationId}
                            className={`hangar-nation-tab${tankNationFilter === nationId ? ' active' : ''}`}
                            onClick={() => setTankNationFilter(nationId)}
                          >
                            {nationTitle} <span>{count}</span>
                          </button>
                        );
                      })}
                      <span className="hangar-filter-divider" aria-hidden="true" />
                      {(['tank', 'plane'] as const).map((kind) => {
                        const count = FACTION_CARDS.filter((c) =>
                          (tankNationFilter === 'all' || c.id === tankNationFilter)
                          && (kind === 'plane' ? Boolean(c.planeId) : !c.planeId),
                        ).length;
                        const active = vehicleTypeFilter === kind;
                        return (
                          <button
                            key={kind}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className={`hangar-nation-tab${active ? ' active' : ''}`}
                            onClick={() => setVehicleTypeFilter((prev) => (prev === kind ? 'all' : kind))}
                          >
                            {kind === 'tank' ? 'Tank' : 'Plane'} <span>{count}</span>
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className="hangar-tank-toggle is-close"
                      aria-expanded="true"
                      aria-label="Hide tank selector"
                      onClick={() => setTankSelectorOpen(false)}
                    >
                      <span>Hide</span>
                      <svg className="hangar-tank-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>
                  <div className="hangar-carousel-grid" role="group" aria-label="Vehicle list">
                    {FACTION_CARDS
                      .filter((card) => tankNationFilter === 'all' || card.id === tankNationFilter)
                      .filter((card) => vehicleTypeFilter === 'all' || (vehicleTypeFilter === 'plane' ? Boolean(card.planeId) : !card.planeId))
                      .sort((a, b) => Number(Boolean(a.planeId)) - Number(Boolean(b.planeId)))
                      .map((card) => {
                      const planeSpec = card.planeId ? PLANE_SPECS[card.planeId] : null;
                      const spec = TANK_SPECS[card.tankId];
                      const isSelected = planeSpec
                        ? selectedPlaneId === planeSpec.id
                        : (!selectedPlaneId && selectedTankId === card.tankId);
                      return (
                        <button
                          key={card.planeId ?? card.tankId}
                          type="button"
                          className={`hangar-tank-card${isSelected ? ' selected' : ''}${planeSpec ? ' is-aircraft' : ''}`}
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (planeSpec) {
                              setSelectedPlaneId(planeSpec.id);
                              setSelectedTankId(card.tankId);
                            } else {
                              setSelectedPlaneId(null);
                              setSelectedTankId(card.tankId);
                            }
                            setFaction(card.id);
                          }}
                        >
                          <div className="hangar-tank-flag" aria-hidden="true">
                            <TankFlagIcon faction={card.id} />
                          </div>
                          <div className="hangar-tank-meta">
                            <strong>{planeSpec ? planeSpec.label : spec.label}</strong>
                            <span>{planeSpec ? `AIR · ${card.stats.hpLabel} HP` : `${TANK_CLASS_LABELS[spec.tankClass].replace(' Tank', '')} · ${card.stats.hpLabel} HP`}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : (
                <button
                  type="button"
                  className="hangar-tank-toggle"
                  aria-expanded="false"
                  aria-label="Show tank selector"
                  onClick={() => setTankSelectorOpen(true)}
                >
                  <span className="hangar-tank-flag is-mini" aria-hidden="true">
                    <TankFlagIcon faction={activeFactionCard.id} />
                  </span>
                  <strong className="hangar-tank-toggle-name">{activePlane ? activePlane.label : activeTank.label}</strong>
                  <span className="hangar-tank-toggle-count">{FACTION_CARDS.length} units</span>
                  <svg className="hangar-tank-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m18 15-6-6-6 6" />
                  </svg>
                </button>
              )}
            </div>

            {/* Multiplayer Modal Drawer */}
            {menuScreen === 'multiplayer' && (
              <div
                className={`hangar-modal-backdrop${!rtc.roomCode ? ' is-mp-browser' : ''}`}
                onClick={(e) => {
                  if (e.target === e.currentTarget && !rtc.roomCode) {
                    setMenuScreen('main');
                  }
                }}
              >
                <div className={!rtc.roomCode ? 'mp-browser-shell' : 'mp-lobby-shell'}>
                  <MultiplayerPanel
                    roomCode={rtc.roomCode}
                    roomName={rtc.roomName}
                    visibility={rtc.visibility}
                    roomStatus={rtc.roomStatus}
                    roomTeamSize={rtc.roomTeamSize}
                    defaultTeamSize={teamSize}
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
                    preferredTeam={faction}
                    selectedTankId={selectedTankId}
                    selectedPlaneId={selectedPlaneId}
                    onSelectTank={(tankId) => {
                      setSelectedPlaneId(null);
                      setSelectedTankId(tankId);
                      setFaction(TANK_SPECS[tankId].faction);
                      rtc.setLocalTankId(tankId);
                    }}
                    onSelectPlane={(planeId) => {
                      setSelectedPlaneId(planeId);
                      if (planeId) {
                        const planeFac = PLANE_SPECS[planeId].faction;
                        setFaction(planeFac);
                        if (TANK_SPECS[selectedTankId]?.faction !== planeFac) {
                          const fallbackTank = Object.values(TANK_SPECS).find((spec) => spec.faction === planeFac);
                          if (fallbackTank) {
                            setSelectedTankId(fallbackTank.id);
                            rtc.setLocalTankId(fallbackTank.id);
                          }
                        }
                      }
                    }}
                    onCreateRoom={(options) => {
                      rtc.setLocalTankId(selectedTankId);
                      handleSelectTeamSize(options.teamSize);
                      return rtc.createRoom({ ...options, prefersPuma: selectedTankId === 'puma' });
                    }}
                    onJoinRoom={(code, team) => {
                      rtc.setLocalTankId(selectedTankId);
                      return rtc.joinRoom(code, team, selectedTankId === 'puma');
                    }}
                    onSwitchTeam={rtc.switchTeam}
                    onKickPlayer={rtc.kickPlayer}
                    onTransferHost={rtc.transferHost}
                    onLeaveRoom={rtc.leaveRoom}
                    onStartMatch={rtc.startMatch}
                  />

                  {!rtc.roomCode && (
                    <div className="mp-tank-preview-pane" aria-hidden="true">
                      <div className="mp-preview-hint">3D Preview · Drag to rotate · Scroll to zoom</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Career, Match History & Ranked Modal Drawer */}
            {menuScreen === 'career' && (
              <div
                className="hangar-modal-backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setMenuScreen('main');
                }}
              >
                <CareerModal
                  summary={careerSummary}
                  matches={careerMatches}
                  nextCursor={careerNextCursor}
                  syncedFromServer={careerSynced}
                  currentUsername={authUser?.username ?? null}
                  initialTab={careerInitialTab}
                  onAppendMatches={(more, cursor) => {
                    setCareerMatches((prev) => {
                      const seen = new Set(prev.map((m) => m.id));
                      return [...prev, ...more.filter((m) => !seen.has(m.id))];
                    });
                    setCareerNextCursor(cursor);
                  }}
                  onClose={() => setMenuScreen('main')}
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
                    <details className="keybind-settings audio-settings" open>
                      <summary>Audio</summary>
                      <VolumeSettings />
                    </details>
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
                    {shaderPresetSetting}
                    {fpsLimitSetting}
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
              {shaderPresetSetting}
              {fpsLimitSetting}
              <details className="keybind-settings audio-settings">
                <summary>Audio</summary>
                <VolumeSettings />
              </details>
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
                <button
                  type="button"
                  className="reset"
                  disabled={!ready || !hud?.player.alive}
                  onClick={() => {
                    game.current?.unstuck();
                    setPaused(false);
                    lockPointer(viewport.current);
                  }}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
                  </svg>
                  Unstuck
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
                      showArtilleryMapRef.current = false;
                      setShowArtilleryMap(false);
                      showBomberMapRef.current = false;
                      setShowBomberMap(false);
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

        {started && showBomberMap && !paused && hud && (
          <div className="large-map-overlay" aria-label="Carpet bomber target map">
            <div className="large-map-card artillery-map-card">
              <div className="large-map-header">
                <span>
                  BOMBER
                  {hud.bomber.charges > 0 ? ` · ${hud.bomber.charges} READY` : ` · ${hud.bomber.killsProgress}/${hud.bomber.killsRequired} KILLS`}
                </span>
                <button
                  type="button"
                  className="touch-control"
                  onClick={() => {
                    showBomberMapRef.current = false;
                    setShowBomberMap(false);
                  }}
                >
                  Close ({keyLabel(keybinds.shared.bomber)})
                </button>
              </div>
              <div className="artillery-map-layout">
                <TacticalMinimap
                  hud={hud}
                  playerFaction={faction}
                  size={440}
                  expanded
                  bomberMode={hud.bomber.charges > 0}
                  bomberTarget={bomberTarget}
                  onSelectBomberTarget={(x, z, angle) =>
                    setBomberTarget((prev) => ({
                      x,
                      z,
                      angle: angle ?? prev?.angle ?? (faction === 'soviet' ? 0 : Math.PI),
                    }))
                  }
                  onRotateBomberAngle={(delta) =>
                    setBomberTarget((prev) => ({
                      x: prev?.x ?? 0,
                      z: prev?.z ?? 0,
                      angle: (prev?.angle ?? 0) + delta,
                    }))
                  }
                />
                <aside className="artillery-side-panel">
                  <div className="artillery-side-block">
                    <span className="artillery-side-label">CARPET CORRIDOR</span>
                    {bomberTarget ? (
                      <>
                        <strong className="artillery-coords">
                          X {Math.round(bomberTarget.x)} · Z {Math.round(bomberTarget.z)} · {Math.round((((bomberTarget.angle * 180) / Math.PI) % 360 + 360) % 360)}°
                        </strong>
                        <input
                          type="range"
                          className="bomber-angle-slider"
                          min={0}
                          max={359}
                          value={Math.round((((bomberTarget.angle * 180) / Math.PI) % 360 + 360) % 360)}
                          aria-label="Bomber strike angle"
                          onChange={(e) => {
                            const rad = (Number(e.target.value) * Math.PI) / 180;
                            setBomberTarget((prev) => ({ x: prev?.x ?? 0, z: prev?.z ?? 0, angle: rad }));
                          }}
                        />
                        <div className="bomber-rotate-row">
                          <button
                            type="button"
                            onClick={() =>
                              setBomberTarget((prev) => ({
                                x: prev?.x ?? 0,
                                z: prev?.z ?? 0,
                                angle: (prev?.angle ?? 0) - Math.PI / 12,
                              }))
                            }
                          >
                            [Q] -15°
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setBomberTarget((prev) => ({
                                x: prev?.x ?? 0,
                                z: prev?.z ?? 0,
                                angle: (prev?.angle ?? 0) + Math.PI / 12,
                              }))
                            }
                          >
                            [E] +15°
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="artillery-side-hint">Click to position, drag on map (or use Q/E / slider) to rotate.</p>
                    )}
                  </div>
                  <div className="artillery-side-block">
                    <span className="artillery-side-label">AIRSTRIKE SPEC</span>
                    <ul className="artillery-spec-list">
                      <li>Heavy Carpet Bomber</li>
                      <li>20 × Heavy Bombs (1560 DMG)</li>
                      <li>Linear carpet bombing run</li>
                      <li>Friendly fire: OFF</li>
                    </ul>
                  </div>
                  {hud.bomber.charges > 0 ? (
                    <button
                      type="button"
                      className="artillery-hold-btn is-bomber"
                      disabled={!bomberTarget}
                      onClick={() => {
                        if (!bomberTarget) return;
                        if (game.current?.callBomberStrike(bomberTarget.x, bomberTarget.z, bomberTarget.angle)) {
                          setBomberTarget(null);
                          showBomberMapRef.current = false;
                          setShowBomberMap(false);
                        }
                      }}
                    >
                      <span className="artillery-hold-text">
                        {bomberTarget ? 'CALL BOMBER (ENTER)' : 'POSITION CARPET LINE'}
                      </span>
                    </button>
                  ) : (
                    <div className="artillery-locked-box">
                      Need {hud.bomber.killsRequired - hud.bomber.killsProgress} more kills to unlock
                    </div>
                  )}
                </aside>
              </div>
            </div>
          </div>
        )}

        {started && showArtilleryMap && !paused && hud && (
          <div className="large-map-overlay" aria-label="Artillery strike target map">
            <div className="large-map-card artillery-map-card">
              <div className="large-map-header">
                <span>
                  ARTILLERY STRIKE
                  {hud.artillery.charges > 0 ? ` · ${hud.artillery.charges} READY` : ` · ${hud.artillery.killsProgress}/${hud.artillery.killsRequired} KILLS`}
                </span>
                <button
                  type="button"
                  className="touch-control"
                  onClick={() => {
                    if (artilleryHoldRafRef.current !== null) cancelAnimationFrame(artilleryHoldRafRef.current);
                    setArtilleryHoldPct(0);
                    setShowArtilleryMap(false);
                  }}
                >
                  Close ({keyLabel(keybinds.shared.artillery)})
                </button>
              </div>
              <div className="artillery-map-layout">
                <TacticalMinimap
                  hud={hud}
                  playerFaction={faction}
                  size={440}
                  expanded
                  artilleryMode={hud.artillery.charges > 0}
                  artilleryTarget={artilleryTarget}
                  onSelectArtilleryTarget={(x, z) => setArtilleryTarget({ x, z })}
                />
                <aside className="artillery-side-panel">
                  <div className="artillery-side-block">
                    <span className="artillery-side-label">TARGET COORDINATES</span>
                    {artilleryTarget ? (
                      <strong className="artillery-coords">
                        X {Math.round(artilleryTarget.x)} · Z {Math.round(artilleryTarget.z)}
                      </strong>
                    ) : (
                      <p className="artillery-side-hint">Click on the map to place the X target marker.</p>
                    )}
                  </div>
                  <div className="artillery-side-block">
                    <span className="artillery-side-label">BARRAGE SPEC</span>
                    <ul className="artillery-spec-list">
                      <li>25 × 105mm HE shells</li>
                      <li>Parabolic horizon trajectory</li>
                      <li>Friendly fire: OFF</li>
                    </ul>
                  </div>
                  {hud.artillery.charges > 0 ? (
                    <button
                      type="button"
                      className="artillery-hold-btn"
                      disabled={!artilleryTarget}
                      onClick={() => {
                        if (!artilleryTarget) return;
                        if (game.current?.callArtilleryStrike(artilleryTarget.x, artilleryTarget.z)) {
                          setArtilleryTarget(null);
                          setShowArtilleryMap(false);
                        }
                      }}
                    >
                      <span className="artillery-hold-text">
                        {artilleryTarget ? 'FIRE ARTILLERY (ENTER)' : 'USE ARROWS TO AIM X'}
                      </span>
                    </button>
                  ) : (
                    <div className="artillery-locked-box">
                      Need {hud.artillery.killsRequired - hud.artillery.killsProgress} more kills to unlock
                    </div>
                  )}
                </aside>
              </div>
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
            <div className="respawn-card is-deploy-picker">
              <h3>{isPlaneMode ? 'AIRCRAFT DESTROYED' : isInfantryMode ? 'SOLDIER KILLED' : 'TANK DESTROYED'}</h3>
              <p>
                {isPlaneId(hud.player.nextSpawnVehicle)
                  ? <>Air-spawning from base sector in <b>{Math.ceil(hud.player.respawnTimer)}s</b></>
                  : <>Respawning at base in <b>{Math.ceil(hud.player.respawnTimer)}s</b></>}
              </p>
              <div className="respawn-unit-picker" role="group" aria-label="Choose next respawn unit">
                {FACTION_CARDS.filter((c) => c.id === faction).map((card, idx) => {
                  const vehicleId = card.planeId ?? card.tankId;
                  const active = hud.player.nextSpawnVehicle === vehicleId;
                  const label = card.planeId ? PLANE_SPECS[card.planeId].label : TANK_SPECS[card.tankId].label;
                  const cdLeft = Math.ceil(card.planeId ? hud.player.planeRespawnLeft : hud.player.tankRespawnLeft);
                  const roleTag = card.planeId ? 'AIR' : TANK_CLASS_LABELS[TANK_SPECS[card.tankId].tankClass].replace(' Tank', '').toUpperCase();
                  return (
                    <button
                      key={vehicleId}
                      type="button"
                      className={`respawn-unit-btn${active ? ' is-selected' : ''}${card.planeId ? ' is-air' : ''}`}
                      onClick={() => game.current?.setNextSpawnVehicle(vehicleId)}
                    >
                      <strong><kbd>{idx + 1}</kbd> {label}</strong>
                      <span>{roleTag} · {cdLeft > 0 ? `${cdLeft}s` : 'READY'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {started && winner && (
          <div className="respawn-overlay">
            <div className={`respawn-card victory ${winner === faction ? 'is-win' : 'is-loss'}`}>
              <h3>{winner === faction ? 'VICTORY!' : 'DEFEAT'}</h3>
              <p>
                <b>{winner === 'soviet' ? 'Soviet' : 'Germany'}</b> secured the battlefield ·{' '}
                <b>SU {hud?.domination.sovietScore ?? 0}</b> — <b>{hud?.domination.germanyScore ?? 0} DE</b>
              </p>

              {hud && (
                <div className="victory-kda-grid" aria-label="Match KDA summary">
                  <div className="victory-kda-cell">
                    <span>K / D / A</span>
                    <strong>{hud.player.kills} / {hud.player.deaths} / {hud.player.assists}</strong>
                  </div>
                  <div className="victory-kda-cell">
                    <span>KDA</span>
                    <strong>{formatKdaRatio(hud.player.kills, hud.player.deaths, hud.player.assists)}</strong>
                  </div>
                  <div className="victory-kda-cell">
                    <span>DAMAGE</span>
                    <strong>{hud.player.damageDealt.toLocaleString('en-US')}</strong>
                  </div>
                </div>
              )}

              {lastMatchOutcome && (
                <div
                  className="victory-rank-card"
                  style={{ '--rank-color': lastMatchOutcome.nextRank.tier.color, '--rank-glow': lastMatchOutcome.nextRank.tier.glow } as CSSProperties}
                >
                  <img
                    src={lastMatchOutcome.nextRank.iconUrl}
                    alt={lastMatchOutcome.nextRank.tier.name}
                    width={54}
                    height={54}
                  />
                  <div className="victory-rank-info">
                    <div className="victory-rank-top">
                      <strong style={{ color: lastMatchOutcome.nextRank.tier.color }}>
                        {lastMatchOutcome.nextRank.tier.name.toUpperCase()}
                      </strong>
                      <span className={`victory-rr-delta ${lastMatchOutcome.record.rrDelta >= 0 ? 'is-pos' : 'is-neg'}`}>
                        {lastMatchOutcome.record.rrDelta >= 0
                          ? `+${lastMatchOutcome.record.rrDelta} RR`
                          : `${lastMatchOutcome.record.rrDelta} RR`}
                      </span>
                    </div>
                    {(lastMatchOutcome.promoted || lastMatchOutcome.placed || lastMatchOutcome.demoted) && (
                      <div className={`victory-rank-banner ${lastMatchOutcome.demoted ? 'is-down' : 'is-up'}`}>
                        {lastMatchOutcome.placed
                          ? 'RANK PLACED!'
                          : lastMatchOutcome.promoted
                            ? `PROMOTED TO ${lastMatchOutcome.nextRank.tier.name.toUpperCase()}!`
                            : `DEMOTED TO ${lastMatchOutcome.nextRank.tier.name.toUpperCase()}`}
                      </div>
                    )}
                    <div className="career-rr-track">
                      <i
                        style={{
                          width: `${lastMatchOutcome.nextRank.progressPct}%`,
                          background: lastMatchOutcome.nextRank.tier.color,
                        }}
                      />
                    </div>
                    <small>
                      {lastMatchOutcome.nextRank.isRadiant
                        ? `${lastMatchOutcome.nextRank.rrInTier} RR · Radiant`
                        : `${lastMatchOutcome.nextRank.rrInTier} / 100 RR`}
                    </small>
                  </div>
                </div>
              )}

              <div className="victory-actions">
                {!isMultiplayer ? (
                  <>
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => {
                        setStarted(false);
                        setPaused(false);
                        setHud(null);
                        setCareerInitialTab('history');
                        setMenuScreen('career');
                      }}
                    >
                      Match History
                    </button>
                    <button type="button" className="start-battle-btn" onClick={() => game.current?.reset()}>
                      Play again
                    </button>
                  </>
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
                        : `HP ${hud.player.hp}/${hud.player.maxHp} · Ammo ${hud.player.ammoCount}/${hud.player.maxAmmo} (${hud.player.shellType.toUpperCase()})`}
                    </span>
                    <span>{Math.round(hud.player.speedKmh)} km/h</span>
                    <span>
                      {hud.player.engineDamaged ? 'Engine: DMG' : 'Engine: OK'} ·{' '}
                      {hud.player.leftTrackDamaged ? 'L-Track: DMG' : 'L-Track: OK'} ·{' '}
                      {hud.player.rightTrackDamaged ? 'R-Track: DMG' : 'R-Track: OK'} ·{' '}
                      {hud.player.turretDamaged ? 'Turret: DMG' : 'Turret: OK'} ·{' '}
                      {hud.player.barrelDamaged ? 'Barrel: DMG' : 'Barrel: OK'}
                    </span>
                    <span>
                      GPU: {hud.renderStats.calls} calls · {Math.round(hud.renderStats.triangles / 1000)}k tris · {hud.renderStats.scalePct}% scale · Grass {hud.renderStats.grassNear}/{hud.renderStats.grassMid}/{hud.renderStats.grassUltra}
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
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('turret')}>
                      Damage turret
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('barrel')}>
                      Damage barrel
                    </button>
                    <button type="button" className="is-good" onClick={() => game.current?.debugFullRestorePlayer()}>
                      Restore HP &amp; repair
                    </button>
                    <button type="button" className="is-danger" onClick={() => game.current?.debugDamagePlayer('kill')}>
                      Destroy player tank
                    </button>
                  </div>
                </div>

                <div className="debug-section">
                  <span className="debug-section-title">Weapons &amp; Support</span>
                  <div className="debug-mode-row">
                    <button
                      type="button"
                      className={debugRapidFire ? 'active' : ''}
                      onClick={() => {
                        const next = !debugRapidFire;
                        setDebugRapidFire(next);
                        game.current?.debugSetRapidFire(next);
                      }}
                    >
                      Rapid fire (hold LMB): {debugRapidFire ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      className="is-accent"
                      onClick={() => game.current?.debugGrantArtillery()}
                    >
                      +1 Artillery Strike
                    </button>
                    <button
                      type="button"
                      className="is-accent"
                      onClick={() => game.current?.debugGrantBomber()}
                    >
                      +1 Tu-2 Bomber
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
                  : hud.aim.activeWeapon === 'cannon'
                    ? 'Cannon'
                    : hud.aim.activeWeapon === 'turret_mg'
                      ? 'Coax MG'
                      : hud.aim.activeWeapon === 'rear_mg'
                        ? 'Rear MG'
                        : hud.aim.activeWeapon === 'hull_mg'
                          ? 'Bow MG'
                          : (TANK_SPECS[hud.player.tankId].rearMachineGunArc || TANK_SPECS[hud.player.tankId].turretMachineGunLabel) ? 'Roof MG' : 'MG'}
                fireStatus={touchFireStatus}
                canEnter={INFANTRY_ENABLED && (!isInfantryMode || Boolean(hud.player.nearbyEnterTankLabel))}
                canRepair={hud.player.repairing || (isInfantryMode
                  ? Boolean(hud.player.nearbyRepairTankLabel)
                  : hud.player.engineDamaged || hud.player.tracked || hud.player.turretDamaged || hud.player.barrelDamaged || hud.player.hp < hud.player.maxHp)}
                repairing={hud.player.repairing}
                smokeStatus={smokeStatus}
                canSmoke={!hud.player.smokeUsed && !winner}
                shellLabel={hud.player.shellType.toUpperCase()}
                canSwitchAmmo={Boolean(hud.player.nearbyAmmoCrateLabel) && !winner}
                onMove={moveByTouch}
                onFire={fireByTouch}
                onAim={() => game.current?.toggleZoom()}
                onZoomStep={(direction) => game.current?.zoomStep(direction)}
                onWeapon={() => {
                  if (isInfantryMode) {
                    game.current?.setWeapon(hud.player.infantryWeapon === 'rifle' ? 'coax' : 'cannon');
                    return;
                  }
                  const spec = TANK_SPECS[hud.player.tankId];
                  const order: Array<'cannon' | 'coax' | 'turret_mg' | 'rear_mg' | 'hull_mg'> = ['cannon', 'coax'];
                  if (spec.turretMachineGunLabel) order.push('turret_mg');
                  if (spec.rearMachineGunArc) order.push('rear_mg');
                  if (spec.hullMachineGunArc) order.push('hull_mg');
                  const idx = order.indexOf(hud.aim.activeWeapon);
                  game.current?.setWeapon(order[(idx + 1) % order.length]);
                }}
                onView={() => game.current?.togglePerspective()}
                onProne={() => game.current?.toggleProne()}
                onJump={() => game.current?.jumpInfantry()}
                onRepair={() => game.current?.toggleRepair()}
                onSmoke={() => game.current?.deploySmoke()}
                onSwitchAmmo={() => game.current?.switchAmmo()}
                onVehicle={() => game.current?.toggleEnterExitVehicle()}
              />
            )}
          </>
        )}

        {started && hud && hud.player.alive && !winner && (
          (isInfantryMode && !hud.player.repairing && (hud.player.nearbyEnterTankLabel || hud.player.nearbyRepairTankLabel))
          || (!isInfantryMode && hud.player.nearbyAmmoCrateLabel)
        ) && (
          <div className="interaction-prompt-dock" aria-live="polite">
            {isInfantryMode && hud.player.nearbyEnterTankLabel && (
              <span className="interaction-pill is-enter">{!touchMode && `[${keyLabel(keybinds.infantry.vehicle)}] `}Enter tank · {hud.player.nearbyEnterTankLabel}</span>
            )}
            {isInfantryMode && hud.player.nearbyRepairTankLabel && (
              <span className="interaction-pill is-repair">{!touchMode && `[${keyLabel(keybinds.infantry.repair)}] `}Repair tank · {hud.player.nearbyRepairTankLabel}</span>
            )}
            {!isInfantryMode && hud.player.nearbyAmmoCrateLabel && (
              <>
                <span className="interaction-pill is-ammo">
                  {hud.player.nearbyAmmoCrateLabel} · {hud.player.isResupplying ? 'Resupplying ammo & smoke...' : 'Ammo & smoke full'}
                </span>
                <span className="interaction-pill is-ammo-switch">
                  {!touchMode && `[${keyLabel(keybinds.tank.switchAmmo)}] `}
                  Switch to {hud.player.shellType === 'ap' ? 'HE' : 'AP'} ({hud.player.maxAmmo}/{hud.player.maxAmmo})
                </span>
              </>
            )}
          </div>
        )}

        {/* Middle-Left: Tactical Chat & Quick Radio */}
        {started && ready && !winner && (
          <TacticalChatHud
            messages={chatMessages}
            playerFaction={faction}
            isOpen={chatOpen}
            radioOpen={radioOpen}
            channel={chatChannel}
            onToggleChannel={() => setChatChannel((prev) => (prev === 'team' ? 'all' : 'team'))}
            onSend={(text) => sendBattleChat(text)}
            onClose={() => setChatInputOpen(false)}
            onQuickRadio={(line) => {
              sendBattleChat(line, 'team');
              setRadioMenuOpen(false);
            }}
            onCloseRadio={() => setRadioMenuOpen(false)}
          />
        )}

        {/* Bottom-Left: Allied Squad Roster */}
        {started && hud && (
          <SquadRosterHud hud={hud} playerFaction={faction} />
        )}

        {/* Bottom-Center: Tank Orientation Diagram or Delta Force Aircraft Silhouette + HP Bar */}
        {started && hud && isPlaneMode && hud.player.alive && !winner && (
          <div className="plane-silhouette-hud" aria-label="Aircraft integrity">
            <svg className="plane-silhouette-svg" viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">
              <path
                d="M32 4 L35 16 L36 24 L59 30 L59 35 L36 34 L34 50 L43 54 L43 58 L33 56 L32 60 L31 56 L21 58 L21 54 L30 50 L28 34 L5 35 L5 30 L28 24 L29 16 Z"
                fill="rgba(255,255,255,0.88)"
                stroke="rgba(16,20,24,0.65)"
                strokeWidth="1.2"
              />
            </svg>
            <div className="plane-silhouette-hp">
              <div className="plane-silhouette-hp-head">
                <strong>{Math.max(0, Math.round((hud.player.hp / Math.max(1, hud.player.maxHp)) * 100))}</strong>
                <span>{hud.player.hp} / {hud.player.maxHp} HP</span>
              </div>
              <div className="plane-silhouette-hp-track">
                <i style={{ width: `${Math.max(0, Math.min(100, (hud.player.hp / Math.max(1, hud.player.maxHp)) * 100))}%` }} />
              </div>
            </div>
          </div>
        )}
        {started && hud && !isInfantryMode && !isPlaneMode && hud.player.alive && !winner && (
          <TankDamageDiagram hud={hud} keybinds={keybinds} touchMode={touchMode} />
        )}

        {/* Middle-Right: Enemy Tank Hit-Cam (5s live target module status) */}
        {started && hud?.targetDamageCam && !winner && (
          <EnemyDamageCam cam={hud.targetDamageCam} />
        )}

        {/* Bottom-Right: Controls, Gadgets (Smoke/Repair) & Weapon Card */}
        {started && hud && hud.player.alive && !winner && (
          <VehicleCombatHud hud={hud} keybinds={keybinds} touchMode={touchMode} />
        )}
      </section>
    </div>
  );
}
