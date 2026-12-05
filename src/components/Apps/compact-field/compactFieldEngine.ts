import * as THREE from 'three';
import { createTankSmoke } from './tankSmoke';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clearAiBrain, computeAiCommand, resetAiState } from './aiController';
import { createDominationSystem, type DominationSnapshot } from './domination';
import { loadCachedGltf } from './gltfCache';
import { disposeKtx2Loader, optimizeObjectTextures } from './textureOptimization';
import { createViewportOcclusion } from './viewportOcclusion';
import {
  INFANTRY_SPECS,
  INFANTRY_WEAPON_URLS,
  InfantryActor,
  type InfantryId,
  type InfantryNetSnapshot,
  type InfantryStance,
  type InfantryWeaponSlot,
  type InfantryWeaponTemplates,
} from './infantryActor';
import type {
  BattleSlot,
  FullSyncPacket,
  HitEventPacket,
  NetworkRole,
  PlaneNetSnapshot,
  RemoteClientInput,
  ShotFiredPacket,
  TreeKnockPacket,
  WorldStatePacket,
} from './multiplayerTypes';
import { createRangeShots, COAX_MUZZLE_SPEED, getTankImpactScale, predictNearbyPlantImpact, type ShootableAirTarget } from './rangeShots';
import {
  AIRSPACE_SOFT_BOUND,
  isPlaneId,
  PLANE_RESPAWN_SECONDS,
  PLANE_SPECS,
  PlaneActor,
  type PlaneId,
  type PlaneWeaponSlot,
} from './planeActor';
import { computePlaneAiCommand, resetPlaneAiState, type AirTargetCandidate } from './planeAi';
import { createRenderBudget, hasCoarsePointer, renderPixelRatio, TOUCH_PIXEL_RATIO } from './renderBudget';
import { createShellCraters } from './shellCraters';
import { defaultGraphicsQuality, GRAPHICS_PRESETS, type GraphicsQuality } from './graphicsQuality';
import { createShaderPipeline, defaultShaderPreset, type ShaderPreset } from './shaderPipeline';
import { createTankSound } from './sound';
import {
  getShellBallistics,
  MAX_TANK_AMMO,
  RESPAWN_SECONDS,
  TANK_SPECS,
  TankActor,
  type ArmorZone,
  type ShellType,
  type TankClass,
  type TankId,
  getBattleTankId,
} from './tankActor';
import { createTankWrecks } from './tankWrecks';
import { buildBattlefield } from './terrain';
import {
  DEBUG_AMMO_CRATES,
  findNearbyAmmoCrate,
  getCraterDepthAt,
  getTerrainHeight,
  getTerrainNormal,
  isInFactionSafezone,
  isInsideBuilding,
  MAP_HALF,
  SPAWN_POINTS,
  type Faction,
  type ObstacleCollider,
} from './worldMap';

import { pickAiTankPaint, type TankPaint } from './tankPaint';

export type { ShellType, TankId } from './tankActor';
export type { PlaneId, PlaneWeaponSlot } from './planeActor';
export type SelectableVehicleId = TankId | PlaneId;
export type { Faction } from './worldMap';
export type { BattleSlot, FullSyncPacket, HitEventPacket, NetworkRole, RemoteClientInput, ShotFiredPacket, TreeKnockPacket, WorldStatePacket } from './multiplayerTypes';

export type ViewMode = '3p' | '1p';
export type WeaponSlot = 'cannon' | 'coax' | 'turret_mg' | 'rear_mg' | 'hull_mg';

function isMachineGunSlot(slot: WeaponSlot): slot is 'coax' | 'turret_mg' | 'rear_mg' | 'hull_mg' {
  return slot === 'coax' || slot === 'turret_mg' || slot === 'rear_mg' || slot === 'hull_mg';
}

/** Feature flag: temporarily disable infantry gameplay while focusing on tanks & vehicles. */
export const INFANTRY_ENABLED = false;
export type InfantryAimMode = 'noscope' | 'soft' | 'ads';
export type MapMode = 'domination' | 'debug';
export type DebugEnemyMode = 'idle' | 'patrol' | 'ai';
export const FPS_LIMITS = [30, 60, 120, 144, 165, 240, 360] as const;
export type FpsLimit = (typeof FPS_LIMITS)[number];
export const DEFAULT_FPS_LIMIT = 60;

export interface MinimapUnit {
  id: string;
  faction: Faction;
  isPlayer: boolean;
  alive: boolean;
  x: number;
  z: number;
  yaw: number;
  kind?: 'tank' | 'infantry' | 'plane';
  occupied?: boolean;
}

export interface KillfeedEntry {
  id: number;
  killer: string;
  victim: string;
  killerFaction: Faction;
}

export interface ScoreboardEntry {
  id: string;
  name: string;
  faction: Faction;
  tankClass: TankClass;
  isPlayer: boolean;
  isHuman: boolean;
  alive: boolean;
  kills: number;
  deaths: number;
  assists: number;
  peerId: string | null;
}

export interface SquadMemberHud {
  id: string;
  name: string;
  isPlayer: boolean;
  isHuman: boolean;
  alive: boolean;
  hp: number;
  maxHp: number;
  mode: 'tank' | 'infantry';
  tankId: TankId;
  infantryId: InfantryId;
  engineDamaged: boolean;
  tracked: boolean;
  turretDamaged: boolean;
  barrelDamaged: boolean;
}

export interface DamagePopup {
  id: number;
  x: number;
  y: number;
  amount: number;
  zone: ArmorZone;
  killed: boolean;
}

export type PenState = 'none' | 'green' | 'amber' | 'red';

export interface AimHudState {
  viewMode: ViewMode;
  zoomed: boolean;
  zoom: 2 | 4 | 8;
  gunX: number;
  gunY: number;
  barrelAligned: boolean;
  barrelBlock: { x: number; y: number } | 'offscreen' | null;
  distanceMeters: number;
  penState: PenState;
  targetDriver: { name: string; hostile: boolean } | null;
  barrelElevationDeg: number;
  activeWeapon: WeaponSlot;
  coaxHeat: number;
  coaxOverheated: boolean;
  hitSeq: number;
  hitKilled: boolean;
  hitTargetName: string | null;
  hitZone: ArmorZone | null;
  airTargetScreen: {
    x: number;
    y: number;
    distanceMeters: number;
    label: string;
    leadX: number;
    leadY: number;
  } | null;
}

export interface TargetDamageCamHud {
  seq: number;
  tankId: TankId;
  name: string;
  alive: boolean;
  hp: number;
  maxHp: number;
  hullYaw: number;
  turretYaw: number;
  damage: number;
  zone: ArmorZone;
  trackSide: 'left' | 'right' | null;
  killed: boolean;
  engineDamaged: boolean;
  leftTrackDamaged: boolean;
  rightTrackDamaged: boolean;
  turretDamaged: boolean;
  barrelDamaged: boolean;
  leftTrackWear: number;
  rightTrackWear: number;
  remainingSeconds: number;
  durationSeconds: number;
}

export interface RenderStatsHud {
  calls: number;
  triangles: number;
  scalePct: number;
  grassNear: number;
  grassMid: number;
  grassUltra: number;
}

export interface MatchHudSnapshot {
  fps: number;
  packetLoss: number;
  matchElapsedSeconds: number;
  renderStats: RenderStatsHud;
  domination: DominationSnapshot;
  aim: AimHudState;
  player: {
    mode: 'infantry' | 'tank' | 'plane';
    driverName: string;
    planeId: PlaneId | null;
    planeWeapon: PlaneWeaponSlot;
    planeAltitudeMeters: number;
    planeThrottlePct: number;
    planeWep: boolean;
    planeMgHeat: number;
    planeMgOverheated: boolean;
    planeCannonAmmo: number;
    planeCannonMaxAmmo: number;
    planeCannonReloadLeft: number;
    planeCannonReloadSeconds: number;
    planeOutOfBounds: boolean;
    nextSpawnVehicle: SelectableVehicleId;
    infantryId: InfantryId;
    infantryHp: number;
    infantryMaxHp: number;
    infantryStance: InfantryStance;
    infantryWeapon: InfantryWeaponSlot;
    infantryAimMode: InfantryAimMode;
    infantryReloadLeft: number;
    infantryReloadSeconds: number;
    inSafezone: boolean;
    nearbyEnterTankLabel: string | null;
    nearbyRepairTankLabel: string | null;
    repairSpeedMode: 'inside' | 'outside' | null;
    tankId: TankId;
    shellType: ShellType;
    ammoCount: number;
    maxAmmo: number;
    nearbyAmmoCrateLabel: string | null;
    isResupplying: boolean;
    ammoEmptySeq: number;
    ammoNeedCrateSeq: number;
    smokeUsed: boolean;
    hp: number;
    maxHp: number;
    reloadLeft: number;
    reloadSeconds: number;
    alive: boolean;
    respawnTimer: number;
    tankRespawnLeft: number;
    planeRespawnLeft: number;
    kills: number;
    deaths: number;
    assists: number;
    damageDealt: number;
    yaw: number;
    turretYaw: number;
    camYaw: number;
    speedKmh: number;
    fuel: number;
    engineOn: boolean;
    lightsOn: boolean;
    locksOn: boolean;
    engineDamaged: boolean;
    tracked: boolean;
    leftTrackDamaged: boolean;
    rightTrackDamaged: boolean;
    turretDamaged: boolean;
    barrelDamaged: boolean;
    leftTrackWear: number;
    rightTrackWear: number;
    lastHitZone: ArmorZone | null;
    lastHitTrackSide: 'left' | 'right' | null;
    lastHitSeq: number;
    barrelJamSeq: number;
    repairing: boolean;
    repairProgress: number;
    repairRemaining: number;
    repairLabel: string;
  };
  squad: SquadMemberHud[];
  targetDamageCam: TargetDamageCamHud | null;
  units: MinimapUnit[];
  killfeed: KillfeedEntry[];
  scoreboard: ScoreboardEntry[];
  damagePopups: DamagePopup[];
  artillery: {
    killsProgress: number;
    killsRequired: number;
    charges: number;
    activeStrikes: Array<{ x: number; z: number; radius: number; faction: Faction }>;
  };
  bomber: {
    killsProgress: number;
    killsRequired: number;
    charges: number;
    lineLength: number;
    lineWidth: number;
    activeRuns: Array<{
      x: number;
      z: number;
      angle: number;
      length: number;
      width: number;
      planeX: number;
      planeZ: number;
      faction: Faction;
    }>;
  };
}

export const TEAM_SIZE_OPTIONS = [5, 6, 12, 24] as const;
export type TeamSize = (typeof TEAM_SIZE_OPTIONS)[number];
export const DEFAULT_TEAM_SIZE: TeamSize = 5;

export function getPlaneQuotaForTeamSize(teamSize: number): number {
  return Math.max(0, Math.floor(teamSize / 5));
}

interface FieldOptions {
  viewport: HTMLDivElement;
  faction: Faction;
  playerTankId?: TankId;
  playerPlaneId?: PlaneId | null;
  teamSize?: TeamSize;
  tankPaints?: Readonly<Record<TankId, TankPaint>>;
  roomPaintSeed?: string;
  fpsLimit?: FpsLimit;
  graphicsQuality?: GraphicsQuality;
  shaderPreset?: ShaderPreset;
  mapMode?: MapMode;
  networkRole?: NetworkRole;
  myPeerId?: string | null;
  initialSlots?: BattleSlot[];
  initialFullSync?: FullSyncPacket | null;
  isActive: () => boolean;
  isPressed: (key: string) => boolean;
  clearInput: () => void;
  onStatus: (status: 'ready' | 'model-error' | 'webgl-error') => void;
  onLoadProgress?: (progress: number, label: string) => void;
  onViewChange?: (viewMode: ViewMode, zoomed: boolean) => void;
  onMatchUpdate?: (snapshot: MatchHudSnapshot) => void;
  onHostWorldState?: (packet: WorldStatePacket) => void;
  onHostShotFired?: (packet: ShotFiredPacket) => void;
  onHostHitEvent?: (packet: HitEventPacket) => void;
  onHostTreeKnock?: (packet: TreeKnockPacket) => void;
  onClientInput?: (input: RemoteClientInput) => void;
}

function disposeSceneResources(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const bitmaps = new Set<ImageBitmap>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (!(value instanceof THREE.Texture)) continue;
        textures.add(value);
        if (value.image instanceof ImageBitmap) bitmaps.add(value.image);
      }
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
  bitmaps.forEach((bitmap) => bitmap.close());
}

export function createCompactField({
  viewport,
  faction,
  playerTankId: requestedTankId,
  playerPlaneId: requestedPlaneId = null,
  teamSize = DEFAULT_TEAM_SIZE,
  tankPaints,
  roomPaintSeed,
  fpsLimit = DEFAULT_FPS_LIMIT,
  graphicsQuality,
  shaderPreset,
  mapMode = 'domination',
  networkRole: initialNetworkRole = 'offline',
  myPeerId: initialPeerId = null,
  initialSlots,
  initialFullSync = null,
  isActive,
  isPressed,
  clearInput,
  onStatus,
  onLoadProgress,
  onViewChange,
  onMatchUpdate,
  onHostWorldState,
  onHostShotFired,
  onHostHitEvent,
  onHostTreeKnock,
  onClientInput,
}: FieldOptions) {
  const touchGraphics = hasCoarsePointer();
  let quality = graphicsQuality ?? defaultGraphicsQuality(touchGraphics);
  let graphics = GRAPHICS_PRESETS[quality];
  let renderBudget = createRenderBudget(graphics.scales);
  const pixelRatioLimit = () => (touchGraphics ? TOUCH_PIXEL_RATIO : graphics.maxPixelRatio);
  let matchReady = false;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !touchGraphics, powerPreference: 'high-performance' });
  } catch {
    onStatus('webgl-error');
    return;
  }

  let networkRole: NetworkRole = initialNetworkRole;
  const paintSeed = initialNetworkRole === 'offline' ? Math.random().toString(36) : roomPaintSeed ?? 'online';
  let localPeerId: string | null = initialPeerId;
  let worldSeq = 0;
  let lastAppliedWorldSeq = 0;
  let networkRound = 1;
  let clientFireSeq = 0;
  let clientRepairSeq = 0;
  let clientSmokeSeq = 0;
  let clientSwitchAmmoSeq = 0;
  let clientEnterExitSeq = 0;
  let clientJumpSeq = 0;
  let clientInputSeq = 0;
  let worldStateTimer = 0;
  let clientInputTimer = 0;
  let optimisticFireUntil = 0;
  let reconOffsetX = 0;
  let reconOffsetZ = 0;
  let reconOffsetYaw = 0;
  let lastSentThrottle = 0;
  let lastSentSteer = 0;
  let lastSentFireSeq = 0;
  let lastSentRepairSeq = 0;
  let lastSentSmokeSeq = 0;
  let lastSentSwitchAmmoSeq = 0;
  let lastSentEnterExitSeq = 0;
  let lastSentJumpSeq = 0;
  let lastSentStance: InfantryStance = 'stand';
  let lastSentSprint = false;
  let lastSentCoaxHeld = false;
  let lastSentEngineOn = true;
  let lastSentWeapon: WeaponSlot = 'cannon';
  let lastSentInfantryWeapon: InfantryWeaponSlot = 'rifle';
  const predictedHistory: Array<{ seq: number; x: number; z: number; yaw: number }> = [];
  let pendingFullSync: FullSyncPacket | null = initialFullSync;

  const controller = new AbortController();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = graphics.shadowInterval === 0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  viewport.append(renderer.domElement);

  const scene = new THREE.Scene();
  const occlusion = createViewportOcclusion(renderer, scene, graphics.occlusion);
  let lastShadowUpdate = -Infinity;
  const entityFrustum = new THREE.Frustum();
  const entityViewProj = new THREE.Matrix4();
  const entitySphere = new THREE.Sphere();
  const culledEntityRoots: THREE.Object3D[] = [];
  scene.background = new THREE.Color('#cbd1cf');
  scene.fog = new THREE.FogExp2('#cbd1cf', 0.0028);
  const hemi = new THREE.HemisphereLight('#e9eeed', '#4c533c', 1.9);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#f4f2e8', 1.95);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(graphics.shadowSize, renderer.capabilities.maxTextureSize));
  sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
  sun.shadow.camera.right = sun.shadow.camera.top = 20;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 85;

  const sunOffset = new THREE.Vector3(-16, 28, 12);
  const sunLightBack = sunOffset.clone().normalize();
  const sunLightRight = new THREE.Vector3(0, 1, 0).cross(sunLightBack).normalize();
  const sunLightUp = new THREE.Vector3().crossVectors(sunLightBack, sunLightRight).normalize();
  const sunFocusTmp = new THREE.Vector3();

  function updateSunBasis(nextOffset: THREE.Vector3) {
    sunOffset.copy(nextOffset);
    sunLightBack.copy(sunOffset).normalize();
    sunLightRight.set(0, 1, 0).cross(sunLightBack).normalize();
    sunLightUp.crossVectors(sunLightBack, sunLightRight).normalize();
  }

  function updateSunShadowBias() {
    const span = sun.shadow.camera.right - sun.shadow.camera.left;
    const texelWorld = span / Math.max(256, sun.shadow.mapSize.x);
    sun.shadow.normalBias = Math.max(0.038, texelWorld * 1.35);
    sun.shadow.bias = -0.0008;
  }
  updateSunShadowBias();
  scene.add(sun, sun.target);

  let battlefield: ReturnType<typeof buildBattlefield>;
  const shaderPipeline = createShaderPipeline({
    renderer,
    scene,
    sun,
    hemi,
    initialPreset: shaderPreset ?? defaultShaderPreset(touchGraphics),
    touchGraphics,
    onLightingChanged(nextSunOffset, nextSunDir, sssColor, sssStrength) {
      updateSunBasis(nextSunOffset);
      battlefield?.setShaderLighting(nextSunDir, sssColor, sssStrength);
    },
  });
  let craters: ReturnType<typeof createShellCraters> | undefined;
  const domination = createDominationSystem(scene, faction);
  const shots = createRangeShots(scene);
  const wrecks = createTankWrecks(scene);
  wrecks.setSparkCount(graphics.wreckSparks);
  const smoke = createTankSmoke(scene);
  const playerTankId: TankId =
    requestedTankId && TANK_SPECS[requestedTankId].faction === faction
      ? requestedTankId
      : (faction === 'soviet' ? 't34' : 'tiger1');
  const sound = createTankSound(playerTankId);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.08, 460);
  const targetCamPos = new THREE.Vector3();
  const pivotPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const lookDirVec = new THREE.Vector3();
  const aimRay = new THREE.Raycaster();
  const barrelRay = new THREE.Raycaster();
  const aimPoint = new THREE.Vector3();
  const barrelHitPoint = new THREE.Vector3();
  const gunProj = new THREE.Vector3();
  const turretPosition = new THREE.Vector3();
  const centerNdc = new THREE.Vector2(0, 0);

  const camDistance3p = 5.0;
  let targetAimYaw = faction === 'soviet' ? Math.PI : 0;
  let targetAimPitch = -0.04;
  let aimYaw = targetAimYaw;
  let aimPitch = targetAimPitch;
  let freeLookActive = false;
  let targetFreeLookYaw = targetAimYaw;
  let targetFreeLookPitch = targetAimPitch;
  let freeLookYaw = targetAimYaw;
  let freeLookPitch = targetAimPitch;
  const camLookDirVec = new THREE.Vector3();
  let viewMode: ViewMode = '3p';
  let zoomed = false;
  let zoomLevel: 2 | 4 | 8 = 2;
  let infantryAimMode: InfantryAimMode = 'noscope';

  const fpvUp = new THREE.Vector3(0, 1, 0);
  const hullUpVec = new THREE.Vector3(0, 1, 0);
  const worldUpVec = new THREE.Vector3(0, 1, 0);
  const rightVec = new THREE.Vector3();
  const upOffsetVec = new THREE.Vector3();
  const rayHitPoint = new THREE.Vector3();
  const audioDirVec = new THREE.Vector3();
  const audioRightVec = new THREE.Vector3();

  function getSpatialAudio(worldPos: THREE.Vector3): { distance: number; pan: number } {
    audioDirVec.copy(worldPos).sub(camera.position);
    const distance = audioDirVec.length();
    if (distance < 1.5) {
      return { distance, pan: 0 };
    }
    audioRightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const pan = THREE.MathUtils.clamp(audioDirVec.dot(audioRightVec) / Math.max(4, distance), -0.95, 0.95);
    return { distance, pan };
  }

  let activeWeapon: WeaponSlot = 'cannon';
  let fireHeld = false;
  let coaxCooldown = 0;
  let coaxHeat = 0;
  let coaxOverheated = false;

  let recoilShake = 0;
  let recoilPitchKick = 0;

  let aimDistanceMeters = 120;
  let aimPenState: PenState = 'none';
  let aimTargetDriver: AimHudState['targetDriver'] = null;
  let barrelBlock: AimHudState['barrelBlock'] = null;
  let gunScreenX = 0;
  let gunScreenY = 0;
  let barrelAligned = true;
  let barrelElevationDeg = 0;

  let hitSeq = 0;
  let hitKilled = false;
  let hitTargetName: string | null = null;
  let hitZone: ArmorZone | null = null;

  const DAMAGE_POPUP_DURATION = 2.2;
  const TARGET_CAM_DURATION = 5.0;
  const ARTILLERY_KILLS_REQUIRED = 5;
  const ARTILLERY_BARRAGE_SHELLS = 25;
  const ARTILLERY_BARRAGE_RADIUS = 13.5;
  const ARTILLERY_SPLASH_RADIUS = 7.5;
  const ARTILLERY_SHELL_DAMAGE = 260;
  const ARTILLERY_SHELL_INTERVAL = 0.45;
  const ARTILLERY_FLIGHT_DURATION = 1.35;

  const BOMBER_KILLS_REQUIRED = 10;
  const BOMBER_BOMB_COUNT = 20;
  const BOMBER_LINE_LENGTH = 112;
  const BOMBER_LINE_WIDTH = 32;
  const BOMBER_SPLASH_RADIUS = 10.5;
  const BOMBER_BOMB_DAMAGE = ARTILLERY_SHELL_DAMAGE * 6;
  const BOMBER_ALTITUDE = 38;
  const BOMBER_SPEED = 78;
  const BOMBER_BOMB_FALL_TIME = 1.45;
  const BOMBER_FORWARD_LEAD = 26;

  let artilleryKillProgress = 0;
  let artilleryCharges = 0;
  let bomberKillProgress = 0;
  let bomberCharges = 0;
  let bomberTemplate: THREE.Object3D | null = null;
  const planeTemplates: Partial<Record<PlaneId, GLTF>> = {};
  let tankTemplates: Record<TankId, GLTF> | null = null;
  const planes: PlaneActor[] = [];
  let playerPlane: PlaneActor | null = null;
  const aiPlanesByFaction: Record<Faction, PlaneActor[]> = { soviet: [], germany: [] };
  const remoteHumanPlanes = new Map<string, PlaneActor>();
  const remotePlaneSpawnSeqs = new Map<string, number>();
  let clientPlaneSpawnSeq = 0;
  let playerInPlane = false;

  function getAirQuota(): number {
    return networkRole !== 'client' && mapMode !== 'debug'
      ? getPlaneQuotaForTeamSize(teamSize)
      : 0;
  }

  function ensureAiPlanePool(fac: Faction, count: number): PlaneActor[] {
    const pool = aiPlanesByFaction[fac];
    const pId: PlaneId = fac === 'germany' ? 'bf109k4' : 'la11';
    const tpl = planeTemplates[pId];
    if (!tpl) return pool;
    const spec = PLANE_SPECS[pId];
    while (pool.length < count) {
      const idx = pool.length;
      const actor = new PlaneActor(
        `${fac}-air-${idx}`,
        spec,
        tpl,
        count === 1 ? `${spec.label} Ace` : `${spec.label} #${idx + 1}`,
        false,
        idx + 1,
      );
      actor.attachToScene(scene);
      planes.push(actor);
      pool.push(actor);
    }
    return pool;
  }

  function countActiveFactionPlanes(fac: Faction): number {
    let total = playerInPlane && playerPlane?.faction === fac ? 1 : 0;
    for (const rp of remoteHumanPlanes.values()) {
      if (rp.faction === fac && rp.alive) total += 1;
    }
    for (const pl of aiPlanesByFaction[fac]) {
      if (pl.alive || pl.respawnTimer > 0) total += 1;
    }
    return total;
  }

  function enforceAirQuotaForFaction(fac: Faction) {
    const quota = getAirQuota();
    let humanCount = playerInPlane && playerPlane?.faction === fac ? 1 : 0;
    for (const rp of remoteHumanPlanes.values()) {
      if (rp.faction === fac && rp.alive) humanCount += 1;
    }
    const allowedAi = Math.max(0, quota - humanCount);
    const factionAi = aiPlanesByFaction[fac];
    let activeAi = factionAi.filter((p) => p.alive || p.respawnTimer > 0).length;
    for (let i = factionAi.length - 1; i >= 0 && activeAi > allowedAi; i--) {
      const candidate = factionAi[i];
      if (candidate.alive || candidate.respawnTimer > 0) {
        candidate.deactivate();
        activeAi -= 1;
      }
    }
    if (countActiveFactionPlanes(fac) >= quota) {
      aiPlaneTakeoverTimers[fac] = -1;
    }
  }

  function syncPlanesFromSnapshots(snapshots: PlaneNetSnapshot[] | undefined, snapImmediate: boolean) {
    if (!snapshots) return;
    const seenIds = new Set<string>();
    for (const snap of snapshots) {
      seenIds.add(snap.id);
      if (localPeerId && snap.peerId === localPeerId) {
        // Local client's own plane: host is authoritative for HP / kills / deaths / shot-down state
        if (playerPlane) {
          playerPlane.kills = snap.kills;
          playerPlane.deaths = snap.deaths;
          if (playerPlane.alive) {
            playerPlane.hp = snap.hp;
            if (!snap.alive) {
              shots.spawnExplosion(playerPlane.position);
              const pTpl = planeTemplates[playerPlane.spec.id];
              if (pTpl) {
                wrecks.spawnPlaneWreck(
                  pTpl.scene,
                  playerPlane.position,
                  playerPlane.quaternion,
                  playerPlane.velocity,
                  playerPlane.spec.scale,
                  1.0,
                );
              }
              sound.playExplosion(0.85, 0, 0);
              sound.setPlaneGunFiring(null);
              sound.updatePlaneEngine(false, 0, 0);
              playerPlane.kill();
              playerDeathElapsed = 0;
              planeRespawnTimer = PLANE_RESPAWN_SECONDS;
            }
          }
        }
        continue;
      }

      let actor = planes.find((p) => p.id === snap.id && p !== playerPlane);
      if (!actor) {
        const tpl = planeTemplates[snap.specId];
        if (!tpl) continue;
        actor = new PlaneActor(snap.id, PLANE_SPECS[snap.specId], tpl, snap.driverName, false, 1);
        actor.peerId = snap.peerId;
        actor.attachToScene(scene);
        planes.push(actor);
        syncMarkerVisibility();
      }
      actor.applyNetworkSnapshot(snap, snapImmediate);
    }
    // Deactivate any remote planes that vanished from host snapshot
    for (const pl of planes) {
      if (pl === playerPlane) continue;
      if (!seenIds.has(pl.id) && pl.alive) {
        pl.deactivate();
      }
    }
  }
  let planeRespawnTimer = 0;
  let playerDeathElapsed = 0;
  let nextSpawnVehicle: SelectableVehicleId = requestedPlaneId ?? requestedTankId ?? (faction === 'soviet' ? 't34' : 'tiger1');

  function getPlayerRespawnRemaining(vehicleId: SelectableVehicleId = nextSpawnVehicle): number {
    const req = isPlaneId(vehicleId) ? PLANE_RESPAWN_SECONDS : RESPAWN_SECONDS;
    return Math.max(0, req - playerDeathElapsed);
  }
  const planeCamUp = new THREE.Vector3(0, 1, 0);
  const planeForwardTmp = new THREE.Vector3();
  const planeUpTmp = new THREE.Vector3();
  const planeTargetProj = new THREE.Vector3();
  const planeLeadProj = new THREE.Vector3();
  const aiAaCooldowns = new Map<string, { cd: number; burstLeft: number }>();
  const planeFlybyState = new Map<string, { prevDist: number; cooldown: number }>();
  const aiPlaneTakeoverTimers: Record<Faction, number> = { soviet: -1, germany: -1 };
  const aiAaLeadTmp = new THREE.Vector3();
  const aiAaDirTmp = new THREE.Vector3();
  let airTargetScreen: AimHudState['airTargetScreen'] = null;
  const artilleryStrikes: Array<{
    faction: Faction;
    callerTankId: string;
    callerName: string;
    targetX: number;
    targetZ: number;
    remainingToLaunch: number;
    nextLaunchTimer: number;
    ringMesh: THREE.Mesh;
  }> = [];
  const artilleryShellPool: THREE.Group[] = [];
  const fallingBombPool: THREE.Group[] = [];
  const artilleryBlastPool: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  const supportPosA = new THREE.Vector3();
  const supportPosB = new THREE.Vector3();
  const supportFlybyPos = new THREE.Vector3();
  const artilleryShells: Array<{
    faction: Faction;
    callerTankId: string;
    callerName: string;
    start: THREE.Vector3;
    end: THREE.Vector3;
    arcHeight: number;
    elapsed: number;
    duration: number;
    whistlePlayed: boolean;
    mesh: THREE.Group;
  }> = [];
  const artilleryBlasts: Array<{ mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>; age: number; maxAge: number; maxScale?: number }> = [];
  const bomberRuns: Array<{
    faction: Faction;
    callerTankId: string;
    callerName: string;
    targetX: number;
    targetZ: number;
    angle: number;
    dirX: number;
    dirZ: number;
    perpX: number;
    perpZ: number;
    baseY: number;
    planeS: number;
    hp: number;
    maxHp: number;
    alive: boolean;
    flybyPlayed: boolean;
    planeMesh: THREE.Group;
    propLeft: THREE.Object3D | null;
    propRight: THREE.Object3D | null;
    stripMesh: THREE.Mesh;
    scheduledBombs: Array<{ releaseS: number; impactX: number; impactZ: number; lat: number }>;
  }> = [];
  const fallingBombs: Array<{
    faction: Faction;
    callerTankId: string;
    callerName: string;
    start: THREE.Vector3;
    end: THREE.Vector3;
    elapsed: number;
    duration: number;
    whistlePlayed: boolean;
    mesh: THREE.Group;
  }> = [];
  const aerialBombBodyGeo = new THREE.CapsuleGeometry(0.16, 0.52, 6, 10);
  aerialBombBodyGeo.rotateX(Math.PI / 2);
  const aerialBombFinGeo = new THREE.BoxGeometry(0.42, 0.04, 0.24);
  const aerialBombMat = new THREE.MeshStandardMaterial({ color: '#2b3138', roughness: 0.55, metalness: 0.45 });
  const artilleryShellGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.55, 8);
  artilleryShellGeo.rotateX(Math.PI / 2);
  const artilleryShellMat = new THREE.MeshBasicMaterial({ color: '#ffb347' });
  const artilleryTracerGeo = new THREE.SphereGeometry(0.16, 8, 8);
  const artilleryTracerMat = new THREE.MeshBasicMaterial({ color: '#ff6a00', transparent: true, opacity: 0.9 });
  const artilleryBlastGeo = new THREE.SphereGeometry(1, 14, 10);
  let targetCamTankId: string | null = null;
  let targetCamSeq = 0;
  let targetCamRemaining = 0;
  let targetCamLastDamage = 0;
  let targetCamLastZone: ArmorZone = 'side';
  let targetCamLastTrackSide: 'left' | 'right' | null = null;
  let targetCamKilled = false;

  let currentSpeedKmh = 0;
  let fuelLevel = 0.88;
  let engineOn = true;
  let lightsOn = false;
  let locksOn = false;
  let repairTotal = 0;
  let repairRemaining = 0;
  let repairLabel = '';
  let repairTargetTankId: string | null = null;
  let repairSpeedMode: 'inside' | 'outside' | null = null;
  let debugEnemyMode: DebugEnemyMode = mapMode === 'debug' ? 'idle' : 'ai';
  let debugRapidFire = false;
  let debugElapsed = 0;
  let matchElapsedSeconds = 0;
  let lastHitZone: ArmorZone | null = null;
  let lastHitTrackSide: 'left' | 'right' | null = null;
  let lastHitSeq = 0;
  let barrelJamSeq = 0;
  let lastBarrelJamNotifyAt = 0;
  let ammoEmptySeq = 0;
  let lastAmmoEmptyNotifyAt = 0;
  let ammoNeedCrateSeq = 0;
  let lastAmmoNeedCrateNotifyAt = 0;
  const extraAmmoCrates = mapMode === 'debug' ? DEBUG_AMMO_CRATES : undefined;
  let hudTimer = 0;
  let currentFps = 60;
  let fpsFrames = 0;
  let fpsWindowStart = performance.now();

  function createLossTracker() {
    let baseSeq = 0;
    let maxSeq = 0;
    const seen = new Set<number>();
    let lossPct = 0;
    return {
      record(seq: number) {
        if (seq <= 0) return;
        if (baseSeq === 0) {
          baseSeq = seq;
          maxSeq = seq;
          seen.add(seq);
          return;
        }
        if (seq < baseSeq) return;
        seen.add(seq);
        if (seq > maxSeq) maxSeq = seq;
        const cutoff = maxSeq - 2;
        if (cutoff - baseSeq + 1 >= 25) {
          let received = 0;
          for (const s of seen) {
            if (s <= cutoff) {
              received++;
              seen.delete(s);
            }
          }
          const expected = cutoff - baseSeq + 1;
          const lost = Math.max(0, expected - received);
          lossPct = Math.round((lost / expected) * 1000) / 10;
          baseSeq = cutoff + 1;
        }
      },
      getLoss() {
        return lossPct;
      },
      reset() {
        baseSeq = 0;
        maxSeq = 0;
        seen.clear();
        lossPct = 0;
      },
    };
  }

  const clientLossTracker = createLossTracker();
  const hostLossTrackers = new Map<string, ReturnType<typeof createLossTracker>>();
  let killSeq = 1;
  const killfeed: KillfeedEntry[] = [];
  const damageContributors = new Map<string, Set<TankActor>>();
  let playerDamageDealt = 0;
  const activePopups: Array<{ id: number; worldPos: THREE.Vector3; amount: number; zone: ArmorZone; killed: boolean; age: number }> = [];
  let popupSeq = 1;
  const tmpPopupProj = new THREE.Vector3();

  const tanks: TankActor[] = [];
  const infantryList: InfantryActor[] = [];
  let infantryTemplates: Record<InfantryId, GLTF> | null = null;
  let weaponTemplates: InfantryWeaponTemplates | null = null;
  let localInfantry: InfantryActor | undefined;
  let slots: BattleSlot[] = initialSlots ? initialSlots.map((s) => ({ ...s })) : [];
  const remoteInputs = new Map<string, RemoteClientInput>();
  const remoteRuntime = new Map<string, {
    lastInputSeq: number;
    lastFireSeq: number;
    lastRepairSeq: number;
    lastSmokeSeq: number;
    lastSwitchAmmoSeq: number;
    lastEnterExitSeq: number;
    lastJumpSeq: number;
    coaxCooldown: number;
    coaxHeat: number;
    coaxOverheated: boolean;
    repairTotal: number;
    repairRemaining: number;
    repairTargetTankId: string | null;
    repairSpeedMode: 'inside' | 'outside' | null;
    engineOn: boolean;
    fuel: number;
  }>();
  let player: TankActor | undefined;
  let prevReloadLeft = 0;

  function getOrCreateRemoteRuntime(peerId: string) {
    let runtime = remoteRuntime.get(peerId);
    if (!runtime) {
      runtime = {
        lastInputSeq: 0,
        lastFireSeq: 0,
        lastRepairSeq: 0,
        lastSmokeSeq: 0,
        lastSwitchAmmoSeq: 0,
        lastEnterExitSeq: 0,
        lastJumpSeq: 0,
        coaxCooldown: 0,
        coaxHeat: 0,
        coaxOverheated: false,
        repairTotal: 0,
        repairRemaining: 0,
        repairTargetTankId: null,
        repairSpeedMode: null,
        engineOn: true,
        fuel: 0.88,
      };
      remoteRuntime.set(peerId, runtime);
    }
    return runtime;
  }

  function ensureHumanInfantryForSlot(slot: BattleSlot): InfantryActor | undefined {
    if (!INFANTRY_ENABLED) return undefined;
    if (slot.controller !== 'human' || !slot.peerId || !infantryTemplates) return undefined;
    const infId = `inf-${slot.peerId}`;
    const existing = infantryList.find((inf) => inf.id === infId || inf.peerId === slot.peerId);
    const isMe = Boolean(localPeerId && slot.peerId === localPeerId);
    if (existing) {
      existing.name = slot.name;
      existing.peerId = slot.peerId;
      existing.assignedTankId = slot.tankId;
      existing.isPlayer = isMe;
      if (isMe) localInfantry = existing;
      return existing;
    }
    const specId: InfantryId = slot.faction === 'soviet' ? 'azusa' : 'koharu';
    const inf = new InfantryActor(
      infId,
      slot.name,
      INFANTRY_SPECS[specId],
      infantryTemplates[specId],
      isMe,
      slot.slotIndex,
      slot.tankId,
      slot.peerId,
      weaponTemplates ?? undefined,
    );
    infantryList.push(inf);
    scene.add(inf.root);
    if (isMe) localInfantry = inf;
    return inf;
  }

  function findSlotByTankId(tankId: string): BattleSlot | undefined {
    return slots.find((s) => s.tankId === tankId);
  }

  function syncMarkerVisibility() {
    const myFaction = localInfantry?.faction ?? player?.faction ?? faction;
    for (const t of tanks) {
      t.setMarkerVisible(!t.isPlayer && t.faction === myFaction);
    }
    for (const inf of infantryList) {
      inf.setMarkerVisible(!inf.isPlayer && inf.faction === myFaction);
    }
    for (const pl of planes) {
      pl.setMarkerVisible(pl !== playerPlane && pl.faction === myFaction);
    }
  }

  function isPlayerInPlane(): boolean {
    return Boolean(playerInPlane && playerPlane && playerPlane.alive);
  }

  function isPlayerInTank(): boolean {
    if (playerInPlane) return false;
    if (!INFANTRY_ENABLED) {
      return Boolean(player && player.alive);
    }
    return Boolean(localInfantry && localInfantry.inVehicleId !== null && player && player.alive);
  }

  function activatePlayerAsPlane(planeId: PlaneId) {
    const planeGltf = planeTemplates[planeId];
    if (!player || !planeGltf) return;
    const spec = PLANE_SPECS[planeId];
    if (!playerPlane || playerPlane.spec.id !== planeId) {
      if (playerPlane) {
        const idx = planes.indexOf(playerPlane);
        if (idx >= 0) planes.splice(idx, 1);
        playerPlane.dispose();
      }
      playerPlane = new PlaneActor(
        `${player.id}-plane`,
        spec,
        planeGltf,
        `You (${spec.label})`,
        true,
        player.spawnIndex,
      );
      playerPlane.peerId = localPeerId;
      playerPlane.attachToScene(scene);
      planes.push(playerPlane);
    }
    playerPlane.peerId = localPeerId;
    // Deactivate player's ground tank while airborne
    player.alive = false;
    player.root.visible = false;
    player.occupiedBy = null;
    player.respawnTimer = 0;
    playerInPlane = true;
    planeRespawnTimer = 0;
    playerDeathElapsed = 0;
    nextSpawnVehicle = planeId;
    // Player claimed 1 air slot on this faction: keep total faction planes within quota
    if (networkRole !== 'client') {
      enforceAirQuotaForFaction(spec.faction);
    }
    playerPlane.spawnMidAir(0);
    clientPlaneSpawnSeq += 1;
    if (networkRole === 'client') flushClientInput(true);
    // Align camera aim with spawn heading: Germany spawns East flying West (-X => aimYaw=0); Soviet West flying East (+X => aimYaw=PI)
    targetAimYaw = aimYaw = spec.faction === 'germany' ? 0 : Math.PI;
    targetAimPitch = aimPitch = -0.04;
    planeCamUp.copy(worldUpVec);
    viewMode = '3p';
    zoomed = false;
    shaderPipeline.setAirborneFogFactor(0.58);
    sound.updateEngine(0);
    sound.updateTurret(0);
    sound.setCoaxFiring(false);
    syncMarkerVisibility();
    updateFov();
    syncSun();
    frameCamera(1, 0);
    emitHud();
  }

  function activatePlayerAsTank(tankId: TankId) {
    if (!player) return;
    const wasInPlane = playerInPlane;
    if (playerPlane) {
      playerPlane.deactivate();
    }
    playerInPlane = false;
    planeRespawnTimer = 0;
    playerDeathElapsed = 0;
    nextSpawnVehicle = tankId;
    // If player vacated a plane slot to drive a tank, schedule AI to take over the vacant slot after 15s
    if (wasInPlane && networkRole !== 'client' && mapMode !== 'debug') {
      if (countActiveFactionPlanes(player.faction) < getAirQuota()) {
        aiPlaneTakeoverTimers[player.faction] = 15;
      }
    }
    if (tankId !== player.spec.id && tankTemplates?.[tankId]) {
      const idx = tanks.indexOf(player);
      const old = player;
      const newSpec = TANK_SPECS[tankId];
      const replacement = new TankActor(
        old.id,
        `You (${newSpec.label})`,
        newSpec,
        tankTemplates[tankId],
        true,
        old.spawnIndex,
      );
      replacement.peerId = old.peerId;
      replacement.kills = old.kills;
      replacement.deaths = old.deaths;
      replacement.assists = old.assists;
      syncTankPaint(replacement);
      scene.add(replacement.root);
      old.dispose();
      if (idx >= 0) tanks[idx] = replacement;
      player = replacement;
    }
    player.occupiedBy = INFANTRY_ENABLED ? null : 'player';
    player.spawn();
    player.root.visible = true;
    syncMarkerVisibility();
    targetAimYaw = aimYaw = mapMode === 'debug' || player.faction === 'soviet' ? Math.PI : 0;
    targetAimPitch = aimPitch = -0.04;
    viewMode = '3p';
    zoomed = false;
    activeWeapon = 'cannon';
    shaderPipeline.setAirborneFogFactor(1.0);
    sound.updatePlaneEngine(false, 0, 0);
    sound.setPlaneGunFiring(null);
    updateFov();
    syncSun();
    frameCamera(1, 0);
    emitHud();
  }

  function evaluatePlaneAim() {
    airTargetScreen = null;
    if (!playerPlane || !playerPlane.alive) return;
    // Project aircraft nose boresight onto screen for live gun crosshair
    const nosePt = playerPlane.getNoseWorldPoint(180, aimPoint);
    planeTargetProj.copy(nosePt).project(camera);
    if (planeTargetProj.z < 1) {
      gunScreenX = (planeTargetProj.x * 0.5 + 0.5) * 100;
      gunScreenY = (-planeTargetProj.y * 0.5 + 0.5) * 100;
      barrelAligned = Math.hypot(gunScreenX - 50, gunScreenY - 50) < 2.2;
    } else {
      barrelAligned = false;
    }

    // Find best enemy target in forward 26-deg cone for Delta Force target bracket + lead pipper
    playerPlane.getForward(planeForwardTmp);
    let bestScore = Infinity;
    let bestPos: THREE.Vector3 | null = null;
    let bestVel: THREE.Vector3 | null = null;
    let bestLabel = '';
    let bestDist = 0;

    const consider = (pos: THREE.Vector3, vel: THREE.Vector3 | null, label: string, priorityBonus: number) => {
      const dx = pos.x - playerPlane!.position.x;
      const dy = pos.y - playerPlane!.position.y;
      const dz = pos.z - playerPlane!.position.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 12 || dist > 380) return;
      const dot = (dx * planeForwardTmp.x + dy * planeForwardTmp.y + dz * planeForwardTmp.z) / dist;
      if (dot < 0.89) return; // ~27 deg cone
      const score = (1 - dot) * 320 + dist * 0.15 - priorityBonus;
      if (score < bestScore) {
        bestScore = score;
        bestPos = pos;
        bestVel = vel;
        bestLabel = label;
        bestDist = dist;
      }
    };

    for (const p of planes) {
      if (!p.alive || p === playerPlane || p.faction === playerPlane.faction) continue;
      consider(p.position, p.velocity, p.spec.label, 45);
    }
    for (const r of bomberRuns) {
      if (!r.alive || r.faction === playerPlane.faction) continue;
      const bPos = new THREE.Vector3(r.targetX + r.dirX * r.planeS, r.baseY + BOMBER_ALTITUDE, r.targetZ + r.dirZ * r.planeS);
      const bVel = new THREE.Vector3(r.dirX * BOMBER_SPEED, 0, r.dirZ * BOMBER_SPEED);
      consider(bPos, bVel, 'TU-2 BOMBER', 55);
    }
    for (const t of tanks) {
      if (!t.alive || t.faction === playerPlane.faction) continue;
      const ty = getTerrainHeight(t.pose.x, t.pose.z) + 1.1;
      consider(new THREE.Vector3(t.pose.x, ty, t.pose.z), null, t.name, 0);
    }

    if (bestPos) {
      const posRef: THREE.Vector3 = bestPos;
      planeTargetProj.copy(posRef).project(camera);
      if (planeTargetProj.z < 1) {
        const tx = (planeTargetProj.x * 0.5 + 0.5) * 100;
        const ty = (-planeTargetProj.y * 0.5 + 0.5) * 100;
        let lx = tx;
        let ly = ty;
        if (bestVel) {
          const wSpec = playerPlane.spec.weapons[playerPlane.activeWeapon];
          const tFlight = Math.min(1.6, bestDist / Math.max(100, wSpec.muzzleSpeed + playerPlane.speed));
          planeLeadProj.copy(posRef).addScaledVector(bestVel, tFlight).project(camera);
          if (planeLeadProj.z < 1) {
            lx = (planeLeadProj.x * 0.5 + 0.5) * 100;
            ly = (-planeLeadProj.y * 0.5 + 0.5) * 100;
          }
        }
        airTargetScreen = {
          x: tx,
          y: ty,
          distanceMeters: Math.round(bestDist * 3),
          label: bestLabel,
          leadX: lx,
          leadY: ly,
        };
        aimDistanceMeters = Math.round(bestDist * 3);
      }
    } else {
      aimDistanceMeters = Math.round(playerPlane.getAltitudeMeters());
    }
  }

  function findNearbyEnterableTank(inf: InfantryActor): TankActor | null {
    let best: TankActor | null = null;
    let bestDist = 2.6;
    for (const t of tanks) {
      if (!t.alive || t.faction !== inf.faction || t.occupiedBy !== null) continue;
      const d = Math.hypot(t.pose.x - inf.pose.x, t.pose.z - inf.pose.z);
      if (d <= bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  function tankNeedsRepair(tank: TankActor): boolean {
    return tank.engineDamaged || tank.leftTrackDamaged || tank.rightTrackDamaged
      || tank.turretDamaged || tank.barrelDamaged || tank.hp < tank.spec.maxHp;
  }

  function findNearbyRepairableTank(inf: InfantryActor): TankActor | null {
    let best: TankActor | null = null;
    let bestDist = 2.8;
    for (const t of tanks) {
      if (!t.alive || t.faction !== inf.faction || !tankNeedsRepair(t)) continue;
      const d = Math.hypot(t.pose.x - inf.pose.x, t.pose.z - inf.pose.z);
      if (d <= bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  function findDismountSpot(tank: TankActor): { x: number; z: number } {
    const sideX = Math.sin(tank.pose.yaw);
    const sideZ = Math.cos(tank.pose.yaw);
    const rearX = Math.cos(tank.pose.yaw);
    const rearZ = -Math.sin(tank.pose.yaw);
    const candidates = [
      { x: tank.pose.x + sideX * 2.0, z: tank.pose.z + sideZ * 2.0 },
      { x: tank.pose.x - sideX * 2.0, z: tank.pose.z - sideZ * 2.0 },
      { x: tank.pose.x + rearX * 2.25, z: tank.pose.z + rearZ * 2.25 },
    ];
    const dismountLimit = MAP_HALF - 3;
    for (const c of candidates) {
      if (Math.abs(c.x) > dismountLimit || Math.abs(c.z) > dismountLimit) continue;
      const obs = queryCollidersWithWrecks(c.x, c.z, 0.5);
      const blocked = obs.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < o.radius + 0.35);
      if (!blocked) return c;
    }
    return {
      x: Math.max(-dismountLimit, Math.min(dismountLimit, candidates[2].x)),
      z: Math.max(-dismountLimit, Math.min(dismountLimit, candidates[2].z)),
    };
  }

  function findNearestUnstuckSpot(
    originX: number,
    originZ: number,
    isTank: boolean,
    myFaction: Faction,
    ignoreTankId: string | null,
  ): { x: number; z: number } {
    const enemyFaction: Faction = myFaction === 'soviet' ? 'germany' : 'soviet';
    const limit = MAP_HALF - 8;
    const clearance = isTank ? 2.6 : 0.9;
    const sampleR = isTank ? 2.1 : 0.9;
    const tmpN = new THREE.Vector3();

    const isClear = (cx: number, cz: number, strictFlat: boolean): boolean => {
      if (Math.abs(cx) > limit || Math.abs(cz) > limit) return false;
      if (isInsideBuilding(cx, cz, clearance + 0.5)) return false;
      if (isInFactionSafezone(cx, cz, enemyFaction)) return false;

      if (strictFlat && getCraterDepthAt(cx, cz) > 0.14) return false;

      getTerrainNormal(cx, cz, tmpN);
      if (tmpN.y < (strictFlat ? 0.94 : 0.84)) return false;

      const h0 = getTerrainHeight(cx, cz);
      const maxDelta = strictFlat ? (isTank ? 0.32 : 0.24) : 0.65;
      if (
        Math.abs(getTerrainHeight(cx + sampleR, cz) - h0) > maxDelta ||
        Math.abs(getTerrainHeight(cx - sampleR, cz) - h0) > maxDelta ||
        Math.abs(getTerrainHeight(cx, cz + sampleR) - h0) > maxDelta ||
        Math.abs(getTerrainHeight(cx, cz - sampleR) - h0) > maxDelta
      ) {
        return false;
      }

      const obs = queryCollidersWithWrecks(cx, cz, clearance + 1.0);
      for (const o of obs) {
        if (Math.hypot(o.x - cx, o.z - cz) < o.radius + clearance) return false;
      }

      for (const t of tanks) {
        if (!t.alive || t.id === ignoreTankId) continue;
        if (Math.hypot(t.pose.x - cx, t.pose.z - cz) < clearance + 2.8) return false;
      }
      return true;
    };

    const minR = isTank ? 4.5 : 2.5;
    const stepR = isTank ? 2.5 : 2.0;
    const maxR = 64;
    const angles = 16;

    for (const strictFlat of [true, false]) {
      for (let r = minR; r <= maxR; r += stepR) {
        for (let a = 0; a < angles; a++) {
          const theta = (a / angles) * Math.PI * 2;
          const cx = originX + Math.cos(theta) * r;
          const cz = originZ + Math.sin(theta) * r;
          if (isClear(cx, cz, strictFlat)) {
            return { x: cx, z: cz };
          }
        }
      }
    }

    const fallback = SPAWN_POINTS[myFaction][0];
    return { x: fallback.x, z: fallback.z };
  }

  function cancelRepair() {
    repairTotal = 0;
    repairRemaining = 0;
    repairLabel = '';
    repairTargetTankId = null;
    repairSpeedMode = null;
    if (localInfantry) localInfantry.isRepairingVisual = false;
  }

  function syncInfantryFromSnapshots(snaps: InfantryNetSnapshot[]) {
    if (!INFANTRY_ENABLED || !infantryTemplates) return;
    const seen = new Set<string>();
    for (const snap of snaps) {
      seen.add(snap.id);
      let actor = infantryList.find((inf) => inf.id === snap.id);
      const peerId = snap.peerId !== undefined ? snap.peerId : (actor?.peerId ?? null);
      const isMe = Boolean(localPeerId && peerId === localPeerId);
      if (!actor) {
        const slot = slots.find((s) => s.peerId && `inf-${s.peerId}` === snap.id);
        const faction = snap.faction ?? slot?.faction;
        const name = snap.name ?? slot?.name;
        const assignedTankId = snap.assignedTankId ?? slot?.tankId;
        if (!faction || !name || !assignedTankId) continue;
        const specId: InfantryId = faction === 'soviet' ? 'azusa' : 'koharu';
        actor = new InfantryActor(
          snap.id,
          name,
          INFANTRY_SPECS[specId],
          infantryTemplates[specId],
          isMe,
          0,
          assignedTankId,
          peerId ?? slot?.peerId ?? null,
          weaponTemplates ?? undefined,
        );
        infantryList.push(actor);
        scene.add(actor.root);
      }
      actor.isPlayer = isMe;
      if (isMe) localInfantry = actor;
      const skipPose = isMe && actor.alive && actor.inVehicleId === null && snap.alive && snap.inVehicleId === null;
      actor.applyNetworkSnapshot(snap, false, skipPose);
    }
    for (let i = infantryList.length - 1; i >= 0; i--) {
      if (!seen.has(infantryList[i].id)) {
        scene.remove(infantryList[i].root);
        infantryList.splice(i, 1);
      }
    }
    syncMarkerVisibility();
  }

  function syncTankPaint(tank: TankActor) {
    // The room and round give every client the same paint for each AI slot.
    const paint = tank.isHuman
      ? (tank.isPlayer ? tankPaints?.[tank.spec.id] : undefined) ?? 'factory'
      : pickAiTankPaint(paintSeed, networkRound, tank.id);
    tank.setPaint(paint);
  }

  function syncTankControllersFromSlots() {
    for (const slot of slots) {
      const tank = tanks.find((t) => t.id === slot.tankId);
      if (!tank) continue;
      const isMe = Boolean(localPeerId && slot.peerId === localPeerId);
      tank.setController({
        name: slot.name,
        isPlayer: isMe,
        isHuman: slot.controller === 'human',
        peerId: slot.peerId,
      });
      if (!INFANTRY_ENABLED) tank.occupiedBy = tank.isHuman ? 'player' : 'ai';
      syncTankPaint(tank);
      if (isMe) {
        player = tank;
      }
    }
    syncMarkerVisibility();
  }

  function exportFullSync(round = networkRound): FullSyncPacket {
    return {
      type: 'full_sync',
      seq: worldSeq,
      round,
      slots: slots.map((s) => ({ ...s })),
      tanks: tanks.map((t) => t.exportSnapshot()),
      infantry: infantryList.map((inf) => inf.exportSnapshot()),
      planes: planes.map((p) => p.exportSnapshot()),
      domination: domination.snapshot(),
      killfeed: [...killfeed],
      knockedPlants: battlefield?.getKnockedPlantKeys() ?? [],
      wrecks: wrecks.exportWrecks(),
    };
  }

  function pushKillfeedNotice(text: string, noticeFaction: Faction) {
    killfeed.unshift({
      id: killSeq++,
      killer: text,
      victim: 'Joined the match',
      killerFaction: noticeFaction,
    });
    if (killfeed.length > 4) killfeed.pop();
  }

  function updateFov() {
    if (playerInPlane) {
      if (zoomed) {
        camera.fov = 26;
      } else if (viewMode === '1p') {
        camera.fov = camera.aspect < 0.85 ? 60 : 54;
      } else {
        const wepBoost = playerPlane && playerPlane.throttle > 1.0 ? 6 : 0;
        camera.fov = (camera.aspect < 0.85 ? 58 : 52) + wepBoost;
      }
      camera.far = 1400;
      camera.updateProjectionMatrix();
      return;
    }
    if (localInfantry && localInfantry.inVehicleId === null) {
      if (infantryAimMode === 'ads') {
        camera.fov = 22;
        camera.far = 560;
      } else if (infantryAimMode === 'soft') {
        camera.fov = camera.aspect < 0.85 ? 40 : 32;
        camera.far = 480;
      } else {
        camera.fov = camera.aspect < 0.85 ? 52 : 42;
        camera.far = 460;
      }
      camera.updateProjectionMatrix();
      return;
    }
    if (zoomed) {
      camera.fov = zoomLevel === 8 ? 7 : zoomLevel === 4 ? 12 : 22;
      camera.far = 640;
    } else if (viewMode === '1p') {
      camera.fov = camera.aspect < 0.85 ? 58 : 48;
      camera.far = 480;
    } else {
      camera.fov = camera.aspect < 0.85 ? 52 : 42;
      camera.far = 460;
    }
    camera.updateProjectionMatrix();
  }

  function getMaxAimPitch(): number {
    if (playerInPlane) return 1.42;
    if (isPlayerInTank() && player?.hasRoofMachineGun && activeWeapon === 'coax') {
      return 1.24; // ~71 deg upward elevation for IS-2 roof AA DShK
    }
    return 0.58;
  }

  function getMinAimPitch(): number {
    return playerInPlane ? -1.42 : -0.36;
  }

  function getLookDir(out: THREE.Vector3): THREE.Vector3 {
    const maxPitch = getMaxAimPitch() + 0.07;
    const minPitch = playerInPlane ? -1.46 : -0.45;
    const effectivePitch = THREE.MathUtils.clamp(aimPitch + recoilPitchKick, minPitch, maxPitch);
    const cosP = Math.cos(effectivePitch);
    return out
      .set(-Math.cos(aimYaw) * cosP, Math.sin(effectivePitch), Math.sin(aimYaw) * cosP)
      .normalize();
  }

  function getCameraLookDir(out: THREE.Vector3): THREE.Vector3 {
    if (!freeLookActive) return getLookDir(out);
    const effectivePitch = THREE.MathUtils.clamp(freeLookPitch, -1.35, 1.35);
    const cosP = Math.cos(effectivePitch);
    return out
      .set(-Math.cos(freeLookYaw) * cosP, Math.sin(effectivePitch), Math.sin(freeLookYaw) * cosP)
      .normalize();
  }

  function frameCamera(blend: number, dt: number) {
    if (!player) return;

    const inTank = isPlayerInTank();
    const onFoot = Boolean(localInfantry && localInfantry.alive && localInfantry.inVehicleId === null);

    player.root.visible = player.alive;
    player.barrel.visible = true;

    getLookDir(lookDirVec);
    getCameraLookDir(camLookDirVec);
    const shakeX = recoilShake > 0.001 ? Math.sin(performance.now() * 0.09) * recoilShake * 0.016 : 0;
    const shakeY = recoilShake > 0.001 ? Math.cos(performance.now() * 0.12) * recoilShake * 0.018 : 0;

    if (playerInPlane && playerPlane) {
      player.root.visible = false;
      playerPlane.root.visible = playerPlane.alive && (freeLookActive || (viewMode !== '1p' && !zoomed));
      playerPlane.getForward(planeForwardTmp);
      playerPlane.getUp(planeUpTmp);
      if (playerPlane.alive && !freeLookActive && (viewMode === '1p' || zoomed)) {
        const upBlend = dt > 0 ? 1 - Math.exp(-10 * dt) : 1;
        planeCamUp.lerp(planeUpTmp, upBlend).normalize();
        targetCamPos
          .copy(playerPlane.position)
          .addScaledVector(planeUpTmp, 0.58 + shakeY)
          .addScaledVector(planeForwardTmp, 0.32);
        camera.position.copy(targetCamPos);
        camera.up.copy(planeCamUp);
        lookTarget.copy(camera.position).addScaledVector(planeForwardTmp, 180);
        camera.lookAt(lookTarget);
        return;
      }
      // Delta Force-style dynamic 3rd-person chase cam (or 360° Free-Look orbit while holding Alt)
      const desiredUp = hullUpVec.copy(worldUpVec).lerp(planeUpTmp, playerPlane.alive && !freeLookActive ? 0.34 : 0).normalize();
      const upBlend = dt > 0 ? 1 - Math.exp(-7 * dt) : 1;
      planeCamUp.lerp(desiredUp, upBlend).normalize();
      const chaseDist = playerPlane.alive ? (freeLookActive ? 9.2 : playerPlane.throttle > 1.0 ? 8.4 : 7.6) : 12.0;
      targetCamPos
        .copy(playerPlane.position)
        .addScaledVector(camLookDirVec, -chaseDist)
        .addScaledVector(planeCamUp, freeLookActive ? 1.2 : 1.95)
        .addScaledVector(worldUpVec, shakeY);
      const minCamY = getTerrainHeight(targetCamPos.x, targetCamPos.z) + 1.2;
      if (targetCamPos.y < minCamY) targetCamPos.y = minCamY;
      const posBlend = dt > 0 ? 1 - Math.exp(-14 * dt) : 1;
      camera.position.lerp(targetCamPos, posBlend);
      camera.up.copy(planeCamUp);
      if (freeLookActive) {
        lookTarget.copy(playerPlane.position).addScaledVector(worldUpVec, 0.4);
      } else {
        lookTarget.copy(playerPlane.position).addScaledVector(camLookDirVec, 90);
      }
      camera.lookAt(lookTarget);
      return;
    }

    if (onFoot && localInfantry) {
      camera.up.copy(worldUpVec);
      fpvUp.copy(worldUpVec);
      const iy = getTerrainHeight(localInfantry.pose.x, localInfantry.pose.z) + localInfantry.jumpY;
      const eyeH = localInfantry.stance === 'prone' ? 0.25 : localInfantry.stance === 'crouch' ? 0.44 : 0.60;
      if (infantryAimMode === 'ads') {
        localInfantry.root.visible = false;
        camera.position.set(localInfantry.pose.x, iy + eyeH + 0.04, localInfantry.pose.z);
        lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
        camera.lookAt(lookTarget);
        return;
      }
      localInfantry.root.visible = true;
      pivotPos.set(localInfantry.pose.x, iy + eyeH, localInfantry.pose.z);
      if (infantryAimMode === 'soft') {
        rightVec.crossVectors(lookDirVec, worldUpVec).normalize();
        pivotPos.addScaledVector(rightVec, 0.24);
        targetCamPos.copy(pivotPos).addScaledVector(lookDirVec, -1.55);
      } else {
        targetCamPos.copy(pivotPos).addScaledVector(lookDirVec, -2.5);
      }
      const minCamY = getTerrainHeight(targetCamPos.x, targetCamPos.z) + 0.35;
      if (targetCamPos.y < minCamY) targetCamPos.y = minCamY;
      camera.position.lerp(targetCamPos, blend);
      lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
      camera.lookAt(lookTarget);
      return;
    }

    if (inTank && zoomed && !freeLookActive) {
      // Hide local player geometry so gunner optics never clip turret/mantlet polygons
      player.root.visible = false;
      player.turret.getWorldPosition(turretPosition);
      camera.up.copy(worldUpVec);
      camera.position.set(turretPosition.x, turretPosition.y + 0.42 + shakeY, turretPosition.z);
      lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
      camera.lookAt(lookTarget);
      return;
    }

    if (inTank && viewMode === '1p' && !freeLookActive) {
      // Keep the main cannon out of the first-person view while using roof/rear/hull machine guns.
      player.barrel.visible = activeWeapon === 'cannon' || activeWeapon === 'turret_mg';
      const roofPos = activeWeapon === 'coax' ? player.getRoofMgWorldPosition(turretPosition) : null;
      const rearPos = activeWeapon === 'rear_mg' ? player.getRearMgWorldPosition(turretPosition) : null;
      const hullPos = activeWeapon === 'hull_mg' ? player.getHullMgWorldPosition(turretPosition) : null;
      if (!roofPos && !rearPos && !hullPos) {
        player.turret.getWorldPosition(turretPosition);
      }

      // Smoothly tilt FPV camera up-vector with hull slope like Delta Force (5:22), keeping foreground barrel steady
      hullUpVec.copy(worldUpVec).applyQuaternion(player.root.quaternion).normalize();
      const upBlend = dt > 0 ? 1 - Math.exp(-10 * dt) : 1;
      fpvUp.lerp(hullUpVec, upBlend).normalize();

      rightVec.crossVectors(lookDirVec, fpvUp).normalize();
      upOffsetVec.crossVectors(rightVec, lookDirVec).normalize();

      if (roofPos) {
        // Rooftop AA gunner view slightly above and behind the pintle mount
        targetCamPos
          .copy(roofPos)
          .addScaledVector(upOffsetVec, 0.16 + shakeY)
          .addScaledVector(lookDirVec, -0.34);
      } else if (rearPos) {
        // Rear turret gunner port view looking outward from the rear ball mount
        targetCamPos
          .copy(rearPos)
          .addScaledVector(upOffsetVec, 0.10 + shakeY)
          .addScaledVector(lookDirVec, 0.22);
      } else if (hullPos) {
        // Bow gunner (driver-side) ball-mount MG view looking forward
        targetCamPos
          .copy(hullPos)
          .addScaledVector(upOffsetVec, 0.14 + shakeY)
          .addScaledVector(lookDirVec, 0.14);
      } else {
        // Offset up and slightly left (-right) and back from turret pivot so 3D barrel sits in lower-right foreground
        targetCamPos
          .copy(turretPosition)
          .addScaledVector(upOffsetVec, 0.36 + shakeY)
          .addScaledVector(rightVec, -0.24 + shakeX)
          .addScaledVector(lookDirVec, -0.18);
      }

      const posBlend = dt > 0 ? 1 - Math.exp(-26 * dt) : 1;
      camera.position.lerp(targetCamPos, posBlend);
      camera.up.copy(fpvUp);
      lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
      camera.lookAt(lookTarget);
      return;
    }

    // 3rd-person orbit camera centered on aim ray above tank (or last death spot)
    camera.up.copy(worldUpVec);
    fpvUp.copy(worldUpVec);
    const focusPose = localInfantry && !localInfantry.alive ? localInfantry.pose : player.pose;
    const py = getTerrainHeight(focusPose.x, focusPose.z);
    pivotPos.set(focusPose.x, py + 1.05, focusPose.z);
    targetCamPos.copy(pivotPos).addScaledVector(camLookDirVec, -camDistance3p);
    targetCamPos.x += shakeX;
    targetCamPos.y += shakeY;
    const minCamY = getTerrainHeight(targetCamPos.x, targetCamPos.z) + 0.55;
    if (targetCamPos.y < minCamY) targetCamPos.y = minCamY;

    camera.position.lerp(targetCamPos, blend);
    lookTarget.copy(camera.position).addScaledVector(camLookDirVec, 100);
    camera.lookAt(lookTarget);
  }

  function syncSun() {
    if (!player) return;
    if (playerInPlane && playerPlane) {
      sunFocusTmp.copy(playerPlane.position);
    } else {
      const focusPose = localInfantry && localInfantry.inVehicleId === null ? localInfantry.pose : player.pose;
      const py = getTerrainHeight(focusPose.x, focusPose.z);
      sunFocusTmp.set(focusPose.x, py, focusPose.z);
    }

    // Snap orthographic shadow frustum to exact texel increments in light-view space
    // to eliminate sub-texel shadow edge swimming while driving over hills.
    const span = sun.shadow.camera.right - sun.shadow.camera.left;
    const texel = span / Math.max(256, sun.shadow.mapSize.x);
    const u = Math.round(sunFocusTmp.dot(sunLightRight) / texel) * texel;
    const v = Math.round(sunFocusTmp.dot(sunLightUp) / texel) * texel;
    const w = Math.round(sunFocusTmp.dot(sunLightBack) / 0.25) * 0.25;

    sun.target.position.set(0, 0, 0)
      .addScaledVector(sunLightRight, u)
      .addScaledVector(sunLightUp, v)
      .addScaledVector(sunLightBack, w);
    sun.position.copy(sun.target.position).add(sunOffset);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  function stop() {
    clearInput();
    fireHeld = false;
    freeLookActive = false;
    sound.setCoaxFiring(false);
    sound.setPlaneGunFiring(null);
    sound.updatePlaneEngine(false, 0, 0);
    sound.updateRemotePlaneEngine(999, 0, 0);
    sound.updateTurret(0);
    if (player) {
      player.leftSpeed = player.rightSpeed = 0;
    }
    sound.updateEngine(0);
    currentSpeedKmh = 0;
  }

  function getPacketLossPct(): number {
    if (networkRole === 'client') return clientLossTracker.getLoss();
    if (networkRole === 'host' && hostLossTrackers.size > 0) {
      let maxLoss = 0;
      for (const tracker of hostLossTrackers.values()) {
        maxLoss = Math.max(maxLoss, tracker.getLoss());
      }
      return maxLoss;
    }
    return 0;
  }

  function emitHud() {
    if (!player || !onMatchUpdate) return;
    const inPlane = playerInPlane && Boolean(playerPlane);
    const inTank = isPlayerInTank();
    const myInf = localInfantry;
    const myFaction = myInf?.faction ?? player.faction;
    const myAlive = inPlane
      ? Boolean(playerPlane && playerPlane.alive)
      : (myInf ? myInf.alive : player.alive);
    const myRespawn = myAlive ? 0 : getPlayerRespawnRemaining(nextSpawnVehicle);
    const tankRespawnLeft = myAlive ? 0 : Math.max(0, RESPAWN_SECONDS - playerDeathElapsed);
    const planeRespawnLeft = myAlive ? 0 : Math.max(0, PLANE_RESPAWN_SECONDS - playerDeathElapsed);
    const myKills = (myInf ? myInf.kills : player.kills) + (playerPlane?.kills ?? 0);
    const myDeaths = (myInf ? myInf.deaths : player.deaths) + (playerPlane?.deaths ?? 0);
    const myAssists = (myInf ? myInf.assists : player.assists) + (playerPlane?.assists ?? 0);
    const nearbyEnterTank = myInf && myInf.alive && !inTank ? findNearbyEnterableTank(myInf) : null;
    const nearbyRepairTank = myInf && myInf.alive && !inTank ? findNearbyRepairableTank(myInf) : null;
    const nearbyAmmoCrate = inTank && player.alive
      ? findNearbyAmmoCrate(player.pose.x, player.pose.z, player.faction, extraAmmoCrates)
      : null;
    const isResupplying = Boolean(
      nearbyAmmoCrate && (player.ammoCount < MAX_TANK_AMMO || (player.smoke.used && player.smoke.exhaustAge === undefined)),
    );
    const hudUnits: MinimapUnit[] = tanks.map((t) => ({
      id: t.id,
      faction: t.faction,
      isPlayer: inTank && t.isPlayer,
      alive: t.alive,
      x: t.pose.x,
      z: t.pose.z,
      yaw: t.pose.yaw,
      kind: 'tank',
      occupied: t.occupiedBy !== null,
    }));
    for (const inf of infantryList) {
      if (!inf.alive || inf.inVehicleId !== null) continue;
      hudUnits.push({
        id: inf.id,
        faction: inf.faction,
        isPlayer: inf === myInf,
        alive: inf.alive,
        x: inf.pose.x,
        z: inf.pose.z,
        yaw: inf.pose.yaw,
        kind: 'infantry',
      });
    }
    for (const pl of planes) {
      if (!pl.alive) continue;
      hudUnits.push({
        id: pl.id,
        faction: pl.faction,
        isPlayer: pl === playerPlane,
        alive: pl.alive,
        x: pl.position.x,
        z: pl.position.z,
        yaw: pl.getYawRadians(),
        kind: 'plane',
      });
    }

    const trackWear = player.getTrackWear();
    const squad: SquadMemberHud[] = tanks
      .filter((t) => t.faction === myFaction)
      .map((t) => {
        const slot = findSlotByTankId(t.id);
        const ownerInf = infantryList.find((inf) => inf.assignedTankId === t.id || inf.inVehicleId === t.id);
        const isMe = t.isPlayer;
        const inVehicle = isMe ? inTank : (ownerInf ? ownerInf.inVehicleId !== null : true);
        const unitAlive = isMe ? myAlive : (ownerInf ? ownerInf.alive : t.alive);
        const unitHp = inVehicle ? t.hp : (ownerInf?.hp ?? 0);
        const unitMaxHp = inVehicle ? t.spec.maxHp : (ownerInf?.spec.maxHp ?? 100);
        return {
          id: t.id,
          name: t.name,
          isPlayer: isMe,
          isHuman: slot ? slot.controller === 'human' : isMe,
          alive: unitAlive,
          hp: unitHp,
          maxHp: unitMaxHp,
          mode: (inVehicle ? 'tank' : 'infantry') as 'tank' | 'infantry',
          tankId: t.spec.id,
          infantryId: ownerInf?.spec.id ?? (myFaction === 'soviet' ? 'azusa' : 'koharu'),
          engineDamaged: t.engineDamaged,
          tracked: t.tracked,
          turretDamaged: t.turretDamaged,
          barrelDamaged: t.barrelDamaged,
        };
      })
      .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));

    const targetCamVictim = targetCamRemaining > 0 && targetCamTankId
      ? tanks.find((t) => t.id === targetCamTankId) ?? null
      : null;
    const targetCamWear = targetCamVictim ? targetCamVictim.getTrackWear() : { left: 0, right: 0 };
    const targetDamageCam: TargetDamageCamHud | null = targetCamVictim
      ? {
          seq: targetCamSeq,
          tankId: targetCamVictim.spec.id,
          name: targetCamVictim.name,
          alive: targetCamVictim.alive,
          hp: targetCamVictim.hp,
          maxHp: targetCamVictim.spec.maxHp,
          hullYaw: targetCamVictim.pose.yaw,
          turretYaw: targetCamVictim.getTurretWorldYaw(),
          damage: targetCamLastDamage,
          zone: targetCamLastZone,
          trackSide: targetCamLastTrackSide,
          killed: targetCamKilled || !targetCamVictim.alive,
          engineDamaged: targetCamVictim.engineDamaged,
          leftTrackDamaged: targetCamVictim.leftTrackDamaged,
          rightTrackDamaged: targetCamVictim.rightTrackDamaged,
          turretDamaged: targetCamVictim.turretDamaged,
          barrelDamaged: targetCamVictim.barrelDamaged,
          leftTrackWear: targetCamWear.left,
          rightTrackWear: targetCamWear.right,
          remainingSeconds: targetCamRemaining,
          durationSeconds: TARGET_CAM_DURATION,
        }
      : null;

    const grassStats = battlefield?.getRenderStats() ?? { grassNear: 0, grassMid: 0, grassUltra: 0 };

    onMatchUpdate({
      fps: currentFps,
      packetLoss: getPacketLossPct(),
      matchElapsedSeconds,
      renderStats: {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        scalePct: Math.round(renderBudget.scale * 100),
        grassNear: grassStats.grassNear,
        grassMid: grassStats.grassMid,
        grassUltra: grassStats.grassUltra,
      },
      domination: domination.snapshot(),
      aim: {
        viewMode,
        zoomed,
        zoom: zoomLevel,
        gunX: gunScreenX,
        gunY: gunScreenY,
        barrelAligned,
        barrelBlock: inTank && myAlive ? barrelBlock : null,
        distanceMeters: aimDistanceMeters,
        penState: aimPenState,
        targetDriver: inTank ? aimTargetDriver : null,
        barrelElevationDeg,
        activeWeapon,
        coaxHeat,
        coaxOverheated,
        hitSeq,
        hitKilled,
        hitTargetName,
        hitZone,
        airTargetScreen: inPlane ? airTargetScreen : null,
      },
      player: {
        mode: inPlane ? 'plane' : inTank ? 'tank' : 'infantry',
        driverName: inPlane && playerPlane ? playerPlane.driverName : player.name,
        planeId: inPlane && playerPlane ? playerPlane.spec.id : null,
        planeWeapon: playerPlane?.activeWeapon ?? 'mg',
        planeAltitudeMeters: inPlane && playerPlane ? Math.round(playerPlane.getAltitudeMeters()) : 0,
        planeThrottlePct: inPlane && playerPlane ? Math.round(playerPlane.throttle * 100) : 0,
        planeWep: Boolean(inPlane && playerPlane && playerPlane.throttle > 1.0),
        planeMgHeat: playerPlane?.mgHeat ?? 0,
        planeMgOverheated: playerPlane?.mgOverheated ?? false,
        planeCannonAmmo: playerPlane?.cannonAmmo ?? 180,
        planeCannonMaxAmmo: playerPlane?.cannonMaxAmmo ?? 180,
        planeCannonReloadLeft: playerPlane?.cannonReloadLeft ?? 0,
        planeCannonReloadSeconds: playerPlane?.spec.weapons.cannon.reloadSeconds ?? 4.5,
        planeOutOfBounds: Boolean(inPlane && playerPlane && Math.max(Math.abs(playerPlane.position.x), Math.abs(playerPlane.position.z)) > AIRSPACE_SOFT_BOUND),
        nextSpawnVehicle,
        infantryId: myInf?.spec.id ?? (myFaction === 'soviet' ? 'azusa' : 'koharu'),
        infantryHp: myInf?.hp ?? 100,
        infantryMaxHp: myInf?.spec.maxHp ?? 100,
        infantryStance: myInf?.stance ?? 'stand',
        infantryWeapon: myInf?.activeWeapon ?? 'rifle',
        infantryAimMode,
        infantryReloadLeft: myInf?.at4ReloadLeft ?? 0,
        infantryReloadSeconds: 4.5,
        inSafezone: myAlive && isInFactionSafezone(
          inTank ? player.pose.x : (myInf?.pose.x ?? player.pose.x),
          inTank ? player.pose.z : (myInf?.pose.z ?? player.pose.z),
          myFaction,
        ),
        nearbyEnterTankLabel: nearbyEnterTank ? nearbyEnterTank.spec.label : null,
        nearbyRepairTankLabel: nearbyRepairTank ? nearbyRepairTank.spec.label : null,
        repairSpeedMode,
        tankId: player.spec.id,
        shellType: player.shellType,
        ammoCount: player.ammoCount,
        maxAmmo: MAX_TANK_AMMO,
        nearbyAmmoCrateLabel: nearbyAmmoCrate ? nearbyAmmoCrate.label : null,
        isResupplying,
        ammoEmptySeq,
        ammoNeedCrateSeq,
        smokeUsed: player.smoke.used,
        hp: inPlane && playerPlane ? Math.round(playerPlane.hp) : player.hp,
        maxHp: inPlane && playerPlane ? playerPlane.maxHp : player.spec.maxHp,
        reloadLeft: player.reloadLeft,
        reloadSeconds: player.spec.reloadSeconds,
        alive: myAlive,
        respawnTimer: myRespawn,
        tankRespawnLeft,
        planeRespawnLeft,
        kills: myKills,
        deaths: myDeaths,
        assists: myAssists,
        damageDealt: playerDamageDealt,
        yaw: inPlane && playerPlane ? playerPlane.getYawRadians() : inTank ? player.pose.yaw : (myInf?.pose.yaw ?? player.pose.yaw),
        turretYaw: player.getTurretWorldYaw(),
        camYaw: freeLookActive ? freeLookYaw : aimYaw,
        speedKmh: inPlane && playerPlane ? playerPlane.getSpeedKmh() : currentSpeedKmh,
        fuel: fuelLevel,
        engineOn,
        lightsOn,
        locksOn,
        engineDamaged: player.engineDamaged,
        tracked: player.tracked,
        leftTrackDamaged: player.leftTrackDamaged,
        rightTrackDamaged: player.rightTrackDamaged,
        turretDamaged: player.turretDamaged,
        barrelDamaged: player.barrelDamaged,
        leftTrackWear: trackWear.left,
        rightTrackWear: trackWear.right,
        lastHitZone,
        lastHitTrackSide,
        lastHitSeq,
        barrelJamSeq,
        repairing: repairTotal > 0,
        repairProgress: repairTotal > 0 ? Math.max(0, Math.min(1, 1 - repairRemaining / repairTotal)) : 0,
        repairRemaining,
        repairLabel,
      },
      squad,
      targetDamageCam,
      units: hudUnits,
      killfeed: [...killfeed],
      scoreboard: tanks.map((t) => {
        const slot = findSlotByTankId(t.id);
        return {
          id: t.id,
          name: t.name,
          faction: t.faction,
          tankClass: t.spec.tankClass,
          isPlayer: t.isPlayer,
          isHuman: slot ? slot.controller === 'human' : t.isPlayer,
          alive: t.alive,
          kills: t.kills,
          deaths: t.deaths,
          assists: t.assists,
          peerId: slot?.peerId ?? null,
        };
      }),
      damagePopups: activePopups.flatMap((p) => {
        tmpPopupProj.copy(p.worldPos).project(camera);
        if (tmpPopupProj.z > 1) return [];
        const x = (tmpPopupProj.x * 0.5 + 0.5) * 100;
        const y = (-tmpPopupProj.y * 0.5 + 0.5) * 100;
        if (x < -10 || x > 110 || y < -10 || y > 110) return [];
        return [{ id: p.id, x, y, amount: p.amount, zone: p.zone, killed: p.killed }];
      }),
      artillery: {
        killsProgress: artilleryKillProgress,
        killsRequired: ARTILLERY_KILLS_REQUIRED,
        charges: artilleryCharges,
        activeStrikes: artilleryStrikes.map((s) => ({
          x: s.targetX,
          z: s.targetZ,
          radius: ARTILLERY_BARRAGE_RADIUS,
          faction: s.faction,
        })),
      },
      bomber: {
        killsProgress: bomberKillProgress,
        killsRequired: BOMBER_KILLS_REQUIRED,
        charges: bomberCharges,
        lineLength: BOMBER_LINE_LENGTH,
        lineWidth: BOMBER_LINE_WIDTH,
        activeRuns: bomberRuns.map((r) => ({
          x: r.targetX,
          z: r.targetZ,
          angle: r.angle,
          length: BOMBER_LINE_LENGTH,
          width: BOMBER_LINE_WIDTH,
          planeX: r.targetX + r.dirX * r.planeS,
          planeZ: r.targetZ + r.dirZ * r.planeS,
          faction: r.faction,
        })),
      },
    });
  }

  function clearArtilleryObjects() {
    for (const strike of artilleryStrikes) {
      scene.remove(strike.ringMesh);
      strike.ringMesh.geometry.dispose();
      (strike.ringMesh.material as THREE.Material).dispose();
    }
    artilleryStrikes.length = 0;
    for (const shell of artilleryShells) {
      shell.mesh.visible = false;
      artilleryShellPool.push(shell.mesh);
    }
    artilleryShells.length = 0;
    for (const run of bomberRuns) {
      scene.remove(run.planeMesh);
      scene.remove(run.stripMesh);
      run.stripMesh.geometry.dispose();
      (run.stripMesh.material as THREE.Material).dispose();
    }
    bomberRuns.length = 0;
    for (const bomb of fallingBombs) {
      bomb.mesh.visible = false;
      fallingBombPool.push(bomb.mesh);
    }
    fallingBombs.length = 0;
    for (const blast of artilleryBlasts) {
      blast.mesh.visible = false;
      artilleryBlastPool.push(blast.mesh);
    }
    artilleryBlasts.length = 0;
  }

  function recordPlayerArtilleryKill(attackerId: string | undefined) {
    if (!player || !attackerId) return;
    const isLocalKill = attackerId === player.id || (localInfantry !== undefined && attackerId === localInfantry.id);
    if (!isLocalKill) return;
    artilleryKillProgress++;
    if (artilleryKillProgress >= ARTILLERY_KILLS_REQUIRED) {
      artilleryKillProgress -= ARTILLERY_KILLS_REQUIRED;
      artilleryCharges++;
      pushKillfeedNotice('ARTILLERY READY — Press [0]', player.faction);
    }
    bomberKillProgress++;
    if (bomberKillProgress >= BOMBER_KILLS_REQUIRED) {
      bomberKillProgress -= BOMBER_KILLS_REQUIRED;
      bomberCharges++;
      pushKillfeedNotice('TU-2 BOMBER READY — Press [9]', player.faction);
    }
  }

  function applySupportSplashDamage(
    impactPos: THREE.Vector3,
    splashRadius: number,
    baseDamage: number,
    strikeFaction: Faction,
    callerTankId: string,
    callerName: string,
    weaponTag: string,
  ) {
    const callerTank = tanks.find((t) => t.id === callerTankId);
    for (const t of tanks) {
      if (!t.alive || t.faction === strikeFaction) continue;
      const dist = Math.hypot(t.pose.x - impactPos.x, t.pose.z - impactPos.z);
      if (dist > splashRadius) continue;
      const falloff = Math.max(0.32, 1 - dist / splashRadius);
      const dmg = Math.round(baseDamage * falloff);
      const killed = t.applyDamage(dmg, 'turret');

      if (callerTank) {
        let contributors = damageContributors.get(t.id);
        if (!contributors) {
          contributors = new Set();
          damageContributors.set(t.id, contributors);
        }
        contributors.add(callerTank);
        if (callerTank.id === player?.id) {
          playerDamageDealt += dmg;
          activePopups.push({
            id: popupSeq++,
            worldPos: new THREE.Vector3(t.pose.x, getTerrainHeight(t.pose.x, t.pose.z) + 1.2, t.pose.z),
            amount: dmg,
            zone: 'turret',
            killed,
            age: 0,
          });
          if (activePopups.length > 8) activePopups.shift();
        }
      }

      if (killed) {
        if (callerTank) callerTank.kills++;
        t.deaths++;
        const contributors = damageContributors.get(t.id);
        if (contributors) {
          for (const helper of contributors) {
            if (helper !== callerTank) helper.assists++;
          }
          damageContributors.delete(t.id);
        }
        wrecks.spawn(t);
        if (t.occupiedBy) {
          const driver = infantryList.find((inf) => inf.id === t.occupiedBy || inf.inVehicleId === t.id);
          if (driver) {
            driver.alive = false;
            driver.inVehicleId = null;
            driver.respawnTimer = RESPAWN_SECONDS;
            driver.deaths++;
            driver.root.visible = false;
          }
        }
        const hasHumanOwner = infantryList.some((inf) => inf.assignedTankId === t.id);
        t.occupiedBy = INFANTRY_ENABLED ? (hasHumanOwner ? null : 'ai') : (t.isHuman ? 'player' : 'ai');

        killfeed.unshift({
          id: killSeq++,
          killer: `${callerName} [${weaponTag}]`,
          victim: t.name,
          killerFaction: strikeFaction,
        });
        if (killfeed.length > 4) killfeed.pop();

        const tsp = getSpatialAudio(new THREE.Vector3(t.pose.x, getTerrainHeight(t.pose.x, t.pose.z), t.pose.z));
        sound.playExplosion(0.76, t.id === player?.id ? 0 : tsp.distance, tsp.pan);
      }
    }

    for (const inf of infantryList) {
      if (!inf.alive || inf.inVehicleId !== null || inf.faction === strikeFaction) continue;
      const dist = Math.hypot(inf.pose.x - impactPos.x, inf.pose.z - impactPos.z);
      if (dist > splashRadius) continue;
      const falloff = Math.max(0.35, 1 - dist / splashRadius);
      const dmg = Math.round(baseDamage * falloff);
      const killed = inf.applyDamage(dmg);
      if (killed) {
        if (callerTank) callerTank.kills++;
        inf.deaths++;
        killfeed.unshift({
          id: killSeq++,
          killer: `${callerName} [${weaponTag}]`,
          victim: inf.name,
          killerFaction: strikeFaction,
        });
        if (killfeed.length > 4) killfeed.pop();
      }
    }
  }

  function launchArtilleryShell(strike: (typeof artilleryStrikes)[number]) {
    const angle = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * ARTILLERY_BARRAGE_RADIUS;
    const impactX = Math.max(-MAP_HALF + 8, Math.min(MAP_HALF - 8, strike.targetX + Math.cos(angle) * r));
    const impactZ = Math.max(-MAP_HALF + 8, Math.min(MAP_HALF - 8, strike.targetZ + Math.sin(angle) * r));
    const impactY = getTerrainHeight(impactX, impactZ);

    const horizonAngle = Math.random() * Math.PI * 2;
    const horizonDist = MAP_HALF + 45 + Math.random() * 45;
    const startX = Math.cos(horizonAngle) * horizonDist;
    const startZ = Math.sin(horizonAngle) * horizonDist;
    const startY = 8 + Math.random() * 14;

    let shellGroup = artilleryShellPool.pop();
    if (!shellGroup) {
      shellGroup = new THREE.Group();
      const body = new THREE.Mesh(artilleryShellGeo, artilleryShellMat);
      const glow = new THREE.Mesh(artilleryTracerGeo, artilleryTracerMat);
      glow.position.z = -0.28;
      shellGroup.add(body, glow);
      scene.add(shellGroup);
    }
    shellGroup.position.set(startX, startY, startZ);
    shellGroup.visible = true;

    artilleryShells.push({
      faction: strike.faction,
      callerTankId: strike.callerTankId,
      callerName: strike.callerName,
      start: new THREE.Vector3(startX, startY, startZ),
      end: new THREE.Vector3(impactX, impactY, impactZ),
      arcHeight: 62 + Math.random() * 24,
      elapsed: 0,
      duration: ARTILLERY_FLIGHT_DURATION + (Math.random() - 0.5) * 0.16,
      whistlePlayed: false,
      mesh: shellGroup,
    });
  }

  function updateArtillery(dt: number) {
    for (let i = artilleryStrikes.length - 1; i >= 0; i--) {
      const strike = artilleryStrikes[i];
      strike.nextLaunchTimer -= dt;
      if (strike.nextLaunchTimer <= 0 && strike.remainingToLaunch > 0) {
        launchArtilleryShell(strike);
        strike.remainingToLaunch--;
        strike.nextLaunchTimer = ARTILLERY_SHELL_INTERVAL;
      }
      const mat = strike.ringMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.35 + 0.25 * Math.sin(performance.now() * 0.008);
      const hasActiveShells = artilleryShells.some((sh) => sh.callerTankId === strike.callerTankId && sh.faction === strike.faction);
      if (strike.remainingToLaunch <= 0 && !hasActiveShells) {
        scene.remove(strike.ringMesh);
        artilleryStrikes.splice(i, 1);
      }
    }

    const posA = supportPosA;
    const posB = supportPosB;
    const acquireArtilleryBlast = (pos: THREE.Vector3, colorHex: string, opacity: number, initScale: number) => {
      let mesh = artilleryBlastPool.pop();
      if (!mesh) {
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity,
          depthWrite: false,
        });
        mesh = new THREE.Mesh(artilleryBlastGeo, mat);
        scene.add(mesh);
      } else {
        mesh.material.color.set(colorHex);
        mesh.material.opacity = opacity;
      }
      mesh.position.copy(pos);
      mesh.scale.setScalar(initScale);
      mesh.visible = true;
      return mesh;
    };
    for (let i = artilleryShells.length - 1; i >= 0; i--) {
      const shell = artilleryShells[i];
      shell.elapsed += dt;
      const u = Math.min(1, shell.elapsed / shell.duration);
      posA.lerpVectors(shell.start, shell.end, u);
      posA.y += 4 * shell.arcHeight * u * (1 - u);
      shell.mesh.position.copy(posA);

      const uNext = Math.min(1, u + 0.02);
      posB.lerpVectors(shell.start, shell.end, uNext);
      posB.y += 4 * shell.arcHeight * uNext * (1 - uNext);
      if (posB.distanceToSquared(posA) > 1e-6) {
        shell.mesh.lookAt(posB);
      }

      if (!shell.whistlePlayed && u >= 0.42) {
        shell.whistlePlayed = true;
        const sp = getSpatialAudio(shell.end);
        sound.playArtilleryWhistle(sp.distance, sp.pan);
      }

      if (u >= 1) {
        shell.mesh.visible = false;
        artilleryShellPool.push(shell.mesh);
        artilleryShells.splice(i, 1);

        craters?.spawn(shell.end, 1.20);
        const sp = getSpatialAudio(shell.end);
        sound.playArtilleryImpact(sp.distance, sp.pan);

        const blastMesh = acquireArtilleryBlast(shell.end, '#ff8a2b', 0.85, 1.2);
        artilleryBlasts.push({ mesh: blastMesh, age: 0, maxAge: 0.45, maxScale: 6.4 });

        applySupportSplashDamage(
          shell.end,
          ARTILLERY_SPLASH_RADIUS,
          ARTILLERY_SHELL_DAMAGE,
          shell.faction,
          shell.callerTankId,
          shell.callerName,
          'ARTY',
        );
      }
    }

    // Update Tu-2 carpet bombing runs & falling bombs
    for (let i = bomberRuns.length - 1; i >= 0; i--) {
      const run = bomberRuns[i];
      if (!run.alive) {
        scene.remove(run.planeMesh);
        scene.remove(run.stripMesh);
        run.stripMesh.geometry.dispose();
        (run.stripMesh.material as THREE.MeshBasicMaterial).dispose();
        bomberRuns.splice(i, 1);
        continue;
      }
      run.planeS += BOMBER_SPEED * dt;
      const px = run.targetX + run.dirX * run.planeS;
      const pz = run.targetZ + run.dirZ * run.planeS;
      const py = run.baseY + BOMBER_ALTITUDE;
      run.planeMesh.position.set(px, py, pz);
      run.planeMesh.rotation.set(0, Math.atan2(run.dirX, run.dirZ), 0);
      if (run.propLeft) run.propLeft.rotation.z += dt * 44;
      if (run.propRight) run.propRight.rotation.z -= dt * 44;

      if (!run.flybyPlayed && run.planeS >= -190) {
        run.flybyPlayed = true;
        const sp = getSpatialAudio(supportFlybyPos.set(run.targetX, py * 0.35, run.targetZ));
        sound.playBomberFlyby(sp.distance, sp.pan);
      }

      while (run.scheduledBombs.length > 0 && run.planeS >= run.scheduledBombs[0].releaseS) {
        const bDef = run.scheduledBombs.shift()!;
        const startX = px + run.perpX * (bDef.lat * 0.2);
        const startZ = pz + run.perpZ * (bDef.lat * 0.2);
        const startY = py - 0.65;
        const endY = getTerrainHeight(bDef.impactX, bDef.impactZ);

        let bombGroup = fallingBombPool.pop();
        if (!bombGroup) {
          bombGroup = new THREE.Group();
          const body = new THREE.Mesh(aerialBombBodyGeo, aerialBombMat);
          const fin1 = new THREE.Mesh(aerialBombFinGeo, aerialBombMat);
          fin1.position.z = -0.3;
          const fin2 = new THREE.Mesh(aerialBombFinGeo, aerialBombMat);
          fin2.position.z = -0.3;
          fin2.rotation.z = Math.PI / 2;
          bombGroup.add(body, fin1, fin2);
          scene.add(bombGroup);
        }
        bombGroup.position.set(startX, startY, startZ);
        bombGroup.visible = true;

        fallingBombs.push({
          faction: run.faction,
          callerTankId: run.callerTankId,
          callerName: run.callerName,
          start: new THREE.Vector3(startX, startY, startZ),
          end: new THREE.Vector3(bDef.impactX, endY, bDef.impactZ),
          elapsed: 0,
          duration: BOMBER_BOMB_FALL_TIME,
          whistlePlayed: false,
          mesh: bombGroup,
        });
      }

      const stripMat = run.stripMesh.material as THREE.MeshBasicMaterial;
      stripMat.opacity = 0.16 + 0.12 * Math.sin(performance.now() * 0.009);

      if (run.planeS > MAP_HALF + 200 && run.scheduledBombs.length === 0) {
        scene.remove(run.planeMesh);
        scene.remove(run.stripMesh);
        run.stripMesh.geometry.dispose();
        stripMat.dispose();
        bomberRuns.splice(i, 1);
      }
    }

    for (let i = fallingBombs.length - 1; i >= 0; i--) {
      const bomb = fallingBombs[i];
      bomb.elapsed += dt;
      const u = Math.min(1, bomb.elapsed / bomb.duration);
      posA.x = THREE.MathUtils.lerp(bomb.start.x, bomb.end.x, u);
      posA.z = THREE.MathUtils.lerp(bomb.start.z, bomb.end.z, u);
      posA.y = bomb.start.y + (bomb.end.y - bomb.start.y) * (u * u);
      bomb.mesh.position.copy(posA);

      const uNext = Math.min(1, u + 0.03);
      posB.x = THREE.MathUtils.lerp(bomb.start.x, bomb.end.x, uNext);
      posB.z = THREE.MathUtils.lerp(bomb.start.z, bomb.end.z, uNext);
      posB.y = bomb.start.y + (bomb.end.y - bomb.start.y) * (uNext * uNext);
      if (posB.distanceToSquared(posA) > 1e-6) {
        bomb.mesh.lookAt(posB);
      }

      if (!bomb.whistlePlayed && u >= 0.36) {
        bomb.whistlePlayed = true;
        const sp = getSpatialAudio(bomb.end);
        sound.playArtilleryWhistle(sp.distance, sp.pan);
      }

      if (u >= 1) {
        bomb.mesh.visible = false;
        fallingBombPool.push(bomb.mesh);
        fallingBombs.splice(i, 1);

        craters?.spawn(bomb.end, 1.55);
        const sp = getSpatialAudio(bomb.end);
        sound.playBombImpact(sp.distance, sp.pan);

        const blastMesh = acquireArtilleryBlast(bomb.end, '#ff5e1a', 0.9, 2.0);
        artilleryBlasts.push({ mesh: blastMesh, age: 0, maxAge: 0.62, maxScale: 10.5 });

        applySupportSplashDamage(
          bomb.end,
          BOMBER_SPLASH_RADIUS,
          BOMBER_BOMB_DAMAGE,
          bomb.faction,
          bomb.callerTankId,
          bomb.callerName,
          'TU-2',
        );
      }
    }

    for (let i = artilleryBlasts.length - 1; i >= 0; i--) {
      const b = artilleryBlasts[i];
      b.age += dt;
      const p = Math.min(1, b.age / b.maxAge);
      const peak = b.maxScale ?? 6.4;
      b.mesh.scale.setScalar(1.2 + p * (peak - 1.2));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = 0.88 * (1 - p);
      if (p >= 1) {
        b.mesh.visible = false;
        artilleryBlastPool.push(b.mesh);
        artilleryBlasts.splice(i, 1);
      }
    }
  }

  function resetMatch() {
    if (!player) return;
    stop();
    shots.reset();
    craters?.reset();
    clearArtilleryObjects();
    artilleryKillProgress = 0;
    artilleryCharges = 0;
    bomberKillProgress = 0;
    bomberCharges = 0;
    wrecks.reset();
    smoke.reset();
    aimTargetDriver = null;
    matchElapsedSeconds = 0;
    lastHitZone = null;
    lastHitTrackSide = null;
    targetCamTankId = null;
    targetCamRemaining = 0;
    domination.reset();
    battlefield?.resetTrees();
    resetAiState();
    resetPlaneAiState();
    aiAaCooldowns.clear();
    planeFlybyState.clear();
    aiPlaneTakeoverTimers.soviet = -1;
    aiPlaneTakeoverTimers.germany = -1;
    killfeed.length = 0;
    damageContributors.clear();
    playerDamageDealt = 0;
    activePopups.length = 0;
    for (const t of tanks) {
      syncTankPaint(t);
      t.kills = 0;
      t.deaths = 0;
      t.assists = 0;
      t.smoke.reset();
      t.spawn();
      const infOwner = infantryList.find((inf) => inf.assignedTankId === t.id);
      t.occupiedBy = INFANTRY_ENABLED ? (infOwner ? null : 'ai') : (t.isHuman ? 'player' : 'ai');
    }
    for (const inf of infantryList) {
      inf.kills = 0;
      inf.deaths = 0;
      inf.assists = 0;
      const assigned = tanks.find((t) => t.id === inf.assignedTankId);
      if (assigned) inf.spawnNearTank(assigned.pose);
      else inf.spawnNearBase();
    }
    const myFaction = localInfantry?.faction ?? player.faction;
    targetAimYaw = mapMode === 'debug' || myFaction === 'soviet' ? Math.PI : 0;
    targetAimPitch = -0.04;
    aimYaw = targetAimYaw;
    aimPitch = targetAimPitch;
    fpvUp.copy(worldUpVec);
    viewMode = '3p';
    zoomed = false;
    zoomLevel = 2;
    infantryAimMode = 'noscope';
    activeWeapon = 'cannon';
    coaxCooldown = 0;
    coaxHeat = 0;
    coaxOverheated = false;
    recoilShake = 0;
    recoilPitchKick = 0;
    hitSeq = 0;
    hitKilled = false;
    hitTargetName = null;
    fuelLevel = 0.88;
    engineOn = true;
    lightsOn = false;
    locksOn = false;
    cancelRepair();
    for (const pl of planes) pl.deactivate();
    playerInPlane = false;
    planeRespawnTimer = 0;
    playerDeathElapsed = 0;
    shaderPipeline.setAirborneFogFactor(1.0);
    if (isPlaneId(nextSpawnVehicle) && planeTemplates[nextSpawnVehicle] && PLANE_SPECS[nextSpawnVehicle].faction === myFaction) {
      activatePlayerAsPlane(nextSpawnVehicle);
    }
    // Spawn AI planes up to team 1/5 air quota (e.g. 5v5 -> 1, 12v12 -> 2, 24v24 -> 4 per faction)
    const airQuota = getAirQuota();
    for (const fac of ['germany', 'soviet'] as const) {
      const playerFlyingFac = playerInPlane && playerPlane?.faction === fac;
      const aiTargetCount = Math.max(0, airQuota - (playerFlyingFac ? 1 : 0));
      const pool = ensureAiPlanePool(fac, aiTargetCount);
      for (let i = 0; i < pool.length; i++) {
        const aiPl = pool[i];
        if (i < aiTargetCount) {
          aiPl.kills = 0;
          aiPl.deaths = 0;
          aiPl.spawnMidAir(i + 1);
        } else {
          aiPl.deactivate();
        }
      }
    }
    syncMarkerVisibility();
    updateFov();
    onViewChange?.(viewMode, zoomed);
    prevReloadLeft = 0;
    syncSun();
    frameCamera(1, 0);
    emitHud();
    renderScene(true);
  }

  function raymarchTerrain(ray: THREE.Ray, maxDist: number): number | null {
    let prevT = 0;
    let prevH = ray.origin.y - getTerrainHeight(ray.origin.x, ray.origin.z);
    const step = 3.0;
    for (let t = step; t <= maxDist; t += step) {
      const x = ray.origin.x + ray.direction.x * t;
      const y = ray.origin.y + ray.direction.y * t;
      const z = ray.origin.z + ray.direction.z * t;
      const h = y - getTerrainHeight(x, z);
      if (h <= 0 && prevH >= 0) {
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 4; i++) {
          const mid = (lo + hi) * 0.5;
          const mx = ray.origin.x + ray.direction.x * mid;
          const my = ray.origin.y + ray.direction.y * mid;
          const mz = ray.origin.z + ray.direction.z * mid;
          if (my - getTerrainHeight(mx, mz) <= 0) hi = mid;
          else lo = mid;
        }
        return (lo + hi) * 0.5;
      }
      prevT = t;
      prevH = h;
    }
    return null;
  }

  const enemyTanksBuf: TankActor[] = [];
  const otherTanksBuf: TankActor[] = [];

  function resolveRaycastTargets(raycaster: THREE.Raycaster, candidateTanks: ReadonlyArray<TankActor>) {
    let bestTank: TankActor | null = null;
    let bestHit: ReturnType<TankActor['raycastHitbox']> = null;
    let bestTankDist = 440;
    for (let i = 0; i < candidateTanks.length; i++) {
      const tank = candidateTanks[i];
      const hit = tank.raycastHitbox(raycaster.ray, bestTankDist);
      if (hit && hit.distance < bestTankDist) {
        bestTankDist = hit.distance;
        bestHit = hit;
        bestTank = tank;
      }
    }
    const terrainDist = raymarchTerrain(raycaster.ray, bestTankDist);

    if (bestHit && bestTank && (terrainDist === null || bestHit.distance <= terrainDist) &&
      !smoke.blocksSight(raycaster.ray.origin, bestHit.point)) {
      return {
        distance: bestHit.distance,
        point: bestHit.point,
        tank: bestTank,
        normal: bestHit.normal,
        multiplier: bestHit.multiplier,
        isTank: true as const,
      };
    }
    if (terrainDist !== null && battlefield) {
      raycaster.ray.at(terrainDist, rayHitPoint);
      return {
        distance: terrainDist,
        point: rayHitPoint,
        tank: null,
        normal: null,
        multiplier: 1,
        isTank: false as const,
      };
    }
    return null;
  }

  function evaluateAimPoint(enemyTanks: ReadonlyArray<TankActor>) {
    aimRay.setFromCamera(centerNdc, camera);
    const hit = resolveRaycastTargets(aimRay, enemyTanks);
    const minDist = viewMode === '1p' && !zoomed ? 18 : 5;
    if (hit && (hit.isTank ? hit.distance >= 4 : hit.distance >= minDist)) {
      aimPoint.copy(hit.point);
    } else {
      aimRay.ray.at(300, aimPoint);
    }
  }

  function updateBarrelReadout() {
    if (!player) return;
    const weapon = activeWeapon;
    const machineGun = isMachineGunSlot(weapon);
    const machineGunAim = machineGun ? player.getMachineGunAim(aimPoint, weapon) : null;
    const muzzle = machineGunAim ?? player.getMuzzleWorld();
    barrelElevationDeg = Math.round(machineGun
      ? THREE.MathUtils.radToDeg(Math.asin(muzzle.direction.y)) : player.getBarrelElevationDeg());
    barrelBlock = null;
    if (machineGunAim && !machineGunAim.withinArc) {
      aimPenState = 'none';
      aimTargetDriver = null;
      aimDistanceMeters = Math.max(1, Math.round(muzzle.origin.distanceTo(aimPoint) * 3));
      barrelAligned = false;

      const w = viewport.clientWidth;
      const h = viewport.clientHeight;
      const marginX = Math.min(12, w / 2);
      const marginY = Math.min(12, h / 2);
      gunProj.copy(muzzle.origin).addScaledVector(muzzle.direction, 300).applyMatrix4(camera.matrixWorldInverse);
      // Keep the ring on the correct edge even when the end of the arc is behind the camera.
      gunProj.z = Math.min(gunProj.z, -camera.near);
      gunProj.applyMatrix4(camera.projectionMatrix);
      gunScreenX = THREE.MathUtils.clamp((gunProj.x * 0.5 + 0.5) * w, marginX, w - marginX);
      gunScreenY = THREE.MathUtils.clamp((0.5 - gunProj.y * 0.5) * h, marginY, h - marginY);
      return;
    }
    const plantImpact = battlefield && isPlayerInTank()
      ? predictNearbyPlantImpact(
        muzzle.origin, muzzle.direction, player, machineGun,
        battlefield.testSoftObstacleSegment, queryCollidersWithWrecks, tanks, infantryList,
      )
      : null;
    if (plantImpact) {
      aimDistanceMeters = Math.max(1, Math.round(muzzle.origin.distanceTo(plantImpact) * 3));
      aimPenState = 'none';
      aimTargetDriver = null;
      gunProj.copy(plantImpact).project(camera);
      const visible = Math.abs(gunProj.z) <= 1 && Math.abs(gunProj.x) <= 1 && Math.abs(gunProj.y) <= 1;
      barrelBlock = visible ? {
        x: (gunProj.x * 0.5 + 0.5) * viewport.clientWidth,
        y: (0.5 - gunProj.y * 0.5) * viewport.clientHeight,
      } : 'offscreen';
      return;
    }
    barrelRay.set(muzzle.origin, muzzle.direction);
    otherTanksBuf.length = 0;
    for (let i = 0; i < tanks.length; i++) {
      const tank = tanks[i];
      if (tank.alive && tank !== player) otherTanksBuf.push(tank);
    }
    const barrelHit = resolveRaycastTargets(barrelRay, otherTanksBuf);
    aimTargetDriver = null;

    if (barrelHit) {
      barrelHitPoint.copy(barrelHit.point);
      aimDistanceMeters = Math.max(5, Math.round(barrelHit.distance * 3));
      const target = barrelHit.tank;
      const hostile = Boolean(target && target.faction !== player.faction);
      if (target?.occupiedBy === 'ai') {
        aimTargetDriver = { name: `Bot #${target.spawnIndex + 1}`, hostile };
      } else if (target?.occupiedBy) {
        const driver = infantryList.find((inf) =>
          inf.id === target.occupiedBy && inf.alive && inf.inVehicleId === target.id);
        if (driver) aimTargetDriver = { name: driver.name, hostile };
      }

      if (hostile) {
        const cosAngle = barrelHit.normal ? Math.abs(barrelHit.normal.dot(barrelRay.ray.direction)) : 0.7;
        const effectivePen = cosAngle * Math.min(1.2, barrelHit.multiplier / 0.72);
        if (effectivePen > 0.58) aimPenState = 'green';
        else if (effectivePen > 0.34) aimPenState = 'amber';
        else aimPenState = 'red';
      } else {
        aimPenState = 'none';
      }
    } else {
      barrelRay.ray.at(300, barrelHitPoint);
      aimDistanceMeters = 900;
      aimPenState = 'none';
    }

    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    gunProj.copy(barrelHitPoint).project(camera);
    if (gunProj.z <= 1) {
      gunScreenX = (gunProj.x * 0.5 + 0.5) * w;
      gunScreenY = (-gunProj.y * 0.5 + 0.5) * h;
      const dx = gunScreenX - w * 0.5;
      const dy = gunScreenY - h * 0.5;
      barrelAligned = dx * dx + dy * dy <= 11 * 11;
    } else {
      gunScreenX = w * 0.5;
      gunScreenY = h * 0.5;
      barrelAligned = false;
    }
  }

  function emitTankShot(
    shooter: TankActor,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    muzzleSpeed: number,
    damage: number,
    isTracer: boolean,
    shellType: ShellType = 'ap',
  ) {
    const visualOnly = networkRole === 'client';
    const impactScale = isTracer ? 0 : getTankImpactScale(shooter.spec.id, shellType);
    // Hide muzzle flash sphere if it would spawn right in front of the 1P/zoomed camera lens
    const suppressFlash = isTracer && origin.distanceToSquared(camera.position) < 0.85 * 0.85;
    shots.fire(origin, direction, muzzleSpeed, shooter.id, shooter.faction, damage, isTracer, visualOnly, shellType, undefined, false, impactScale, suppressFlash);
    if (networkRole === 'host') {
      onHostShotFired?.({
        type: 'shot_fired',
        tankId: shooter.id,
        faction: shooter.faction,
        specId: shooter.spec.id,
        ox: origin.x,
        oy: origin.y,
        oz: origin.z,
        dx: direction.x,
        dy: direction.y,
        dz: direction.z,
        muzzleSpeed,
        damage,
        isTracer,
        shellType,
      });
    }
  }

  function flushClientInput(force = false) {
    if (networkRole !== 'client' || !onClientInput || !player) return;
    if (!INFANTRY_ENABLED && !player.isPlayer) return;
    const inputActive = isActive() && !document.hidden;
    const winner = domination.winner;
    const inTank = isPlayerInTank();
    const myAlive = localInfantry ? localInfantry.alive : player.alive;
    const canMove = inputActive && !winner && myAlive && (!inTank || (engineOn && fuelLevel > 0));
    const throttle = canMove ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
    const steer = canMove
      ? (inTank ? Number(isPressed('KeyA')) - Number(isPressed('KeyD')) : Number(isPressed('KeyD')) - Number(isPressed('KeyA')))
      : 0;
    const fireCoaxHeld = inputActive && fireHeld && !winner && myAlive && (
      inTank ? isMachineGunSlot(activeWeapon) : localInfantry?.activeWeapon === 'rifle'
    );
    const myStance: InfantryStance = localInfantry?.stance ?? 'stand';
    const mySprint = Boolean(!inTank && canMove && (isPressed('ShiftLeft') || isPressed('ShiftRight')));
    const myInfWeapon: InfantryWeaponSlot = localInfantry?.activeWeapon ?? 'rifle';

    const controlsChanged =
      throttle !== lastSentThrottle ||
      steer !== lastSentSteer ||
      clientFireSeq !== lastSentFireSeq ||
      clientRepairSeq !== lastSentRepairSeq ||
      clientSmokeSeq !== lastSentSmokeSeq ||
      clientSwitchAmmoSeq !== lastSentSwitchAmmoSeq ||
      clientEnterExitSeq !== lastSentEnterExitSeq ||
      clientJumpSeq !== lastSentJumpSeq ||
      myStance !== lastSentStance ||
      mySprint !== lastSentSprint ||
      myInfWeapon !== lastSentInfantryWeapon ||
      fireCoaxHeld !== lastSentCoaxHeld ||
      engineOn !== lastSentEngineOn ||
      activeWeapon !== lastSentWeapon;

    if (!force && !controlsChanged && clientInputTimer < 0.05) return;
    clientInputTimer = force || controlsChanged ? 0 : Math.min(0.05, clientInputTimer - 0.05);

    const seq = ++clientInputSeq;
    const predPose = inTank ? player.pose : (localInfantry?.pose ?? player.pose);
    predictedHistory.push({
      seq,
      x: predPose.x,
      z: predPose.z,
      yaw: predPose.yaw,
    });
    if (predictedHistory.length > 120) {
      predictedHistory.shift();
    }

    lastSentThrottle = throttle;
    lastSentSteer = steer;
    lastSentFireSeq = clientFireSeq;
    lastSentRepairSeq = clientRepairSeq;
    lastSentSmokeSeq = clientSmokeSeq;
    lastSentSwitchAmmoSeq = clientSwitchAmmoSeq;
    lastSentEnterExitSeq = clientEnterExitSeq;
    lastSentJumpSeq = clientJumpSeq;
    lastSentStance = myStance;
    lastSentSprint = mySprint;
    lastSentCoaxHeld = fireCoaxHeld;
    lastSentEngineOn = engineOn;
    lastSentWeapon = activeWeapon;
    lastSentInfantryWeapon = myInfWeapon;

    onClientInput({
      seq,
      round: networkRound,
      throttle,
      steer,
      aimX: Number(aimPoint.x.toFixed(2)),
      aimY: Number(aimPoint.y.toFixed(2)),
      aimZ: Number(aimPoint.z.toFixed(2)),
      fireSeq: clientFireSeq,
      fireCoaxHeld,
      activeWeapon,
      infantryWeapon: myInfWeapon,
      repairSeq: clientRepairSeq,
      smokeSeq: clientSmokeSeq,
      switchAmmoSeq: clientSwitchAmmoSeq,
      enterExitSeq: clientEnterExitSeq,
      jumpSeq: clientJumpSeq,
      stance: myStance,
      sprint: mySprint,
      camYaw: Number(aimYaw.toFixed(4)),
      engineOn,
      planeState: playerInPlane && playerPlane
        ? {
            active: playerPlane.alive,
            planeId: playerPlane.spec.id,
            x: Number(playerPlane.position.x.toFixed(2)),
            y: Number(playerPlane.position.y.toFixed(2)),
            z: Number(playerPlane.position.z.toFixed(2)),
            qx: Number(playerPlane.quaternion.x.toFixed(4)),
            qy: Number(playerPlane.quaternion.y.toFixed(4)),
            qz: Number(playerPlane.quaternion.z.toFixed(4)),
            qw: Number(playerPlane.quaternion.w.toFixed(4)),
            vx: Number(playerPlane.velocity.x.toFixed(2)),
            vy: Number(playerPlane.velocity.y.toFixed(2)),
            vz: Number(playerPlane.velocity.z.toFixed(2)),
            speed: Number(playerPlane.speed.toFixed(2)),
            throttle: Number(playerPlane.throttle.toFixed(2)),
            firingSlot: inputActive && fireHeld && !winner && playerPlane.alive ? playerPlane.activeWeapon : null,
            spawnSeq: clientPlaneSpawnSeq,
          }
        : undefined,
    });
  }

  function fireCannon(): boolean {
    if (!isPlayerInTank() || !player || !player.alive || player.reloadLeft > 0 || !isActive() || document.hidden) return false;
    if (domination.winner) return false;
    if (player.barrelDamaged) {
      const now = performance.now();
      if (now - lastBarrelJamNotifyAt > 450) {
        lastBarrelJamNotifyAt = now;
        barrelJamSeq++;
        emitHud();
      }
      return false;
    }
    if (!debugRapidFire && player.ammoCount <= 0) {
      const now = performance.now();
      if (now - lastAmmoEmptyNotifyAt > 450) {
        lastAmmoEmptyNotifyAt = now;
        ammoEmptySeq++;
        emitHud();
      }
      return false;
    }

    const { origin, direction } = player.getMuzzleWorld();
    if (!debugRapidFire && !player.consumeShell()) return false;
    const shellType = player.shellType;
    const ballistics = getShellBallistics(player.spec, shellType);
    player.reloadLeft = debugRapidFire ? 0.14 : player.spec.reloadSeconds;
    player.triggerRecoil(1);
    recoilShake = 1.0;
    recoilPitchKick = 0.016;
    if (networkRole === 'client') {
      clientFireSeq++;
      optimisticFireUntil = performance.now() + 600;
      flushClientInput(true);
    }

    emitTankShot(player, origin, direction, ballistics.muzzleSpeed, ballistics.damage, false, shellType);
    sound.playFire();
    emitHud();
    return true;
  }

  function fireCoax(): boolean {
    if (!isPlayerInTank() || !player || !player.alive || coaxOverheated || !isActive() || document.hidden) {
      return false;
    }
    if (domination.winner) return false;
    if (!isMachineGunSlot(activeWeapon)) return false;

    const muzzle = player.getMachineGunMuzzleWorld(aimPoint, activeWeapon);
    if (!muzzle) {
      sound.setCoaxFiring(false);
      return false;
    }
    if (coaxCooldown > 0) return false;
    const { origin, direction } = muzzle;
    const spread = 0.0055;
    const shotDir = direction
      .clone()
      .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
      .normalize();

    coaxCooldown = 0.095;
    coaxHeat = Math.min(1, coaxHeat + 0.042);
    if (coaxHeat >= 1) coaxOverheated = true;
    recoilShake = Math.max(recoilShake, 0.12);

    emitTankShot(player, origin, shotDir, COAX_MUZZLE_SPEED, 0, true);
    sound.setCoaxFiring(true);
    return true;
  }

  function fireInfantry(): boolean {
    if (!localInfantry || !localInfantry.alive || localInfantry.inVehicleId !== null || !isActive() || document.hidden) {
      return false;
    }
    if (domination.winner) return false;
    if (localInfantry.isRepairingVisual) cancelRepair();

    // Face aim direction when firing
    const dx = aimPoint.x - localInfantry.pose.x;
    const dz = aimPoint.z - localInfantry.pose.z;
    if (dx * dx + dz * dz > 0.04) {
      localInfantry.pose.yaw = Math.atan2(dz, -dx);
      localInfantry.syncTransform(0);
    }

    if (localInfantry.activeWeapon === 'at4') {
      if (localInfantry.at4ReloadLeft > 0) return false;
      localInfantry.at4ReloadLeft = 4.5;
      const { origin, direction } = localInfantry.getWeaponMuzzleWorld(aimPoint);
      const at4Spread = infantryAimMode === 'ads' ? 0.0015 : infantryAimMode === 'soft' ? 0.008 : 0.028;
      const shotDir = direction
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * at4Spread, (Math.random() - 0.5) * at4Spread, (Math.random() - 0.5) * at4Spread))
        .normalize();
      const visualOnly = networkRole === 'client';
      const specId: TankId = localInfantry.faction === 'soviet' ? 't34' : 'tiger1';
      shots.fire(origin, shotDir, 72, localInfantry.id, localInfantry.faction, 220, false, visualOnly, 'he', undefined, false, 0.58);
      if (networkRole === 'host') {
        onHostShotFired?.({
          type: 'shot_fired',
          tankId: localInfantry.id,
          faction: localInfantry.faction,
          specId,
          ox: origin.x,
          oy: origin.y,
          oz: origin.z,
          dx: shotDir.x,
          dy: shotDir.y,
          dz: shotDir.z,
          muzzleSpeed: 72,
          damage: 220,
          isTracer: false,
        });
      } else if (networkRole === 'client') {
        clientFireSeq++;
        flushClientInput(true);
      }
      recoilShake = 0.75;
      sound.playAt4Launch(0, 0);
      emitHud();
      return true;
    }

    if (localInfantry.rifleCooldown > 0) return false;
    localInfantry.rifleCooldown = 0.11;
    const { origin, direction } = localInfantry.getWeaponMuzzleWorld(aimPoint);
    const spread = infantryAimMode === 'soft' ? 0.006 : 0.042;
    const shotDir = direction
      .clone()
      .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
      .normalize();
    const visualOnly = networkRole === 'client';
    const specId: TankId = localInfantry.faction === 'soviet' ? 't34' : 'tiger1';
    shots.fire(origin, shotDir, 125, localInfantry.id, localInfantry.faction, 0, true, visualOnly);
    if (networkRole === 'host') {
      onHostShotFired?.({
        type: 'shot_fired',
        tankId: localInfantry.id,
        faction: localInfantry.faction,
        specId,
        ox: origin.x,
        oy: origin.y,
        oz: origin.z,
        dx: shotDir.x,
        dy: shotDir.y,
        dz: shotDir.z,
        muzzleSpeed: 125,
        damage: 0,
        isTracer: true,
      });
    }
    recoilShake = Math.max(recoilShake, 0.14);
    sound.playInfantryRifleShot(0, 0);
    return true;
  }

  function firePlayer() {
    if (!isPlayerInTank()) return fireInfantry();
    if (isMachineGunSlot(activeWeapon)) return fireCoax();
    return fireCannon();
  }

  function resizeDrawingBuffer() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return false;
    camera.aspect = width / height;
    updateFov();
    renderer.setDrawingBufferSize(width, height, renderPixelRatio(width, height, pixelRatioLimit(), renderBudget.scale));
    return true;
  }

  function resize() {
    if (resizeDrawingBuffer()) renderScene();
  }

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);

  const wreckCollidersOut: ObstacleCollider[] = [];
  const queryCollidersWithWrecks = (
    x: number,
    z: number,
    radius: number,
    out: ObstacleCollider[] = wreckCollidersOut,
  ): ObstacleCollider[] => {
    const list = battlefield ? battlefield.queryColliders(x, z, radius, out) : [];
    wrecks.appendNearby(x, z, radius, list);
    return list;
  };

  function getRepairDuration(tank: TankActor, multiplier = 1): { duration: number; label: string } {
    let duration = 0;
    const parts: string[] = [];
    if (tank.engineDamaged) {
      duration += 8.0;
      parts.push('Engine');
    }
    if (tank.leftTrackDamaged) {
      duration += 3.5;
      parts.push('Left track');
    }
    if (tank.rightTrackDamaged) {
      duration += 3.5;
      parts.push('Right track');
    }
    if (tank.turretDamaged) {
      duration += 4.5;
      parts.push('Turret');
    }
    if (tank.barrelDamaged) {
      duration += 5.0;
      parts.push('Barrel');
    }
    if (duration === 0 && tank.hp < tank.spec.maxHp) {
      duration = 4.0;
      parts.push('Hull');
    }
    return { duration: duration * multiplier, label: parts.join(' + ') };
  }

  function stepRemoteHumanInfantry(inf: InfantryActor, dt: number) {
    const peerId = inf.peerId;
    if (!peerId) return;
    const runtime = getOrCreateRemoteRuntime(peerId);
    const input = remoteInputs.get(peerId);
    if (input?.seq !== undefined && input.seq > runtime.lastInputSeq) {
      runtime.lastInputSeq = input.seq;
    }

    const smokeSeq = input?.smokeSeq ?? 0;
    if (smokeSeq > runtime.lastSmokeSeq) {
      runtime.lastSmokeSeq = smokeSeq;
      if (inf.alive && inf.inVehicleId !== null) {
        const tank = tanks.find((t) => t.id === inf.inVehicleId && t.occupiedBy === inf.id);
        tank?.deploySmoke();
      }
    }
    const switchAmmoSeq = input?.switchAmmoSeq ?? 0;
    if (switchAmmoSeq > runtime.lastSwitchAmmoSeq) {
      runtime.lastSwitchAmmoSeq = switchAmmoSeq;
      if (inf.alive && inf.inVehicleId !== null) {
        const tank = tanks.find((t) => t.id === inf.inVehicleId && t.occupiedBy === inf.id);
        if (tank && tank.alive && findNearbyAmmoCrate(tank.pose.x, tank.pose.z, tank.faction, extraAmmoCrates)) {
          tank.switchShellType(tank.shellType === 'ap' ? 'he' : 'ap');
        }
      }
    }

    if (!inf.alive) {
      if (input) {
        runtime.lastFireSeq = Math.max(runtime.lastFireSeq, input.fireSeq);
        runtime.lastRepairSeq = Math.max(runtime.lastRepairSeq, input.repairSeq);
        runtime.lastEnterExitSeq = Math.max(runtime.lastEnterExitSeq, input.enterExitSeq);
        runtime.lastJumpSeq = Math.max(runtime.lastJumpSeq, input.jumpSeq);
      }
      runtime.repairTotal = 0;
      runtime.repairRemaining = 0;
      runtime.repairTargetTankId = null;
      runtime.repairSpeedMode = null;
      inf.step(dt, 0, 0, 0, false, queryCollidersWithWrecks, tanks, infantryList);
      if (!inf.alive && inf.respawnTimer === 0) {
        const assigned = tanks.find((t) => t.id === inf.assignedTankId);
        if (assigned && (!assigned.alive || assigned.occupiedBy === null)) {
          assigned.spawn();
          assigned.occupiedBy = null;
        }
        if (assigned) inf.spawnNearTank(assigned.pose);
        else inf.spawnNearBase();
      }
      return;
    }

    if (input && input.enterExitSeq > runtime.lastEnterExitSeq) {
      runtime.lastEnterExitSeq = input.enterExitSeq;
      runtime.repairTotal = 0;
      runtime.repairRemaining = 0;
      runtime.repairTargetTankId = null;
      runtime.repairSpeedMode = null;
      if (inf.inVehicleId !== null) {
        const currentTank = tanks.find((t) => t.id === inf.inVehicleId);
        if (currentTank) {
          const spot = findDismountSpot(currentTank);
          inf.exitVehicle(spot.x, spot.z, currentTank.pose.yaw);
          currentTank.occupiedBy = null;
          currentTank.leftSpeed = currentTank.rightSpeed = 0;
        }
      } else {
        const targetTank = findNearbyEnterableTank(inf);
        if (targetTank) {
          inf.enterVehicle(targetTank.id);
          targetTank.occupiedBy = inf.id;
        }
      }
    }

    if (input && (input.throttle !== 0 || input.steer !== 0) && runtime.repairTotal > 0) {
      runtime.repairTotal = 0;
      runtime.repairRemaining = 0;
      runtime.repairTargetTankId = null;
      runtime.repairSpeedMode = null;
    }

    if (input && input.repairSeq > runtime.lastRepairSeq) {
      runtime.lastRepairSeq = input.repairSeq;
      if (runtime.repairTotal > 0) {
        runtime.repairTotal = 0;
        runtime.repairRemaining = 0;
        runtime.repairTargetTankId = null;
        runtime.repairSpeedMode = null;
      } else if (inf.inVehicleId !== null) {
        const tank = tanks.find((t) => t.id === inf.inVehicleId);
        if (tank && tank.alive) {
          const { duration } = getRepairDuration(tank, 1);
          if (duration > 0) {
            runtime.repairTotal = duration;
            runtime.repairRemaining = duration;
            runtime.repairTargetTankId = tank.id;
            runtime.repairSpeedMode = 'inside';
          }
        }
      } else {
        const bestTank = findNearbyRepairableTank(inf);
        if (bestTank) {
          const { duration } = getRepairDuration(bestTank, 1);
          if (duration > 0) {
            runtime.repairTotal = duration;
            runtime.repairRemaining = duration;
            runtime.repairTargetTankId = bestTank.id;
            runtime.repairSpeedMode = 'outside';
          }
        }
      }
    }

    if (runtime.repairTotal > 0 && runtime.repairTargetTankId) {
      const rTarget = tanks.find((t) => t.id === runtime.repairTargetTankId);
      if (
        !rTarget ||
        !rTarget.alive ||
        (runtime.repairSpeedMode === 'outside' &&
          Math.hypot(rTarget.pose.x - inf.pose.x, rTarget.pose.z - inf.pose.z) > 2.9)
      ) {
        runtime.repairTotal = 0;
        runtime.repairRemaining = 0;
        runtime.repairTargetTankId = null;
        runtime.repairSpeedMode = null;
      } else {
        runtime.repairRemaining = Math.max(0, runtime.repairRemaining - dt);
        if (runtime.repairRemaining === 0) {
          rTarget.engineDamaged = false;
          rTarget.turretDamaged = false;
          rTarget.barrelDamaged = false;
          rTarget.repairTracks();
          if (rTarget.hp < rTarget.spec.maxHp) {
            rTarget.hp = Math.min(rTarget.spec.maxHp, rTarget.hp + Math.round(rTarget.spec.maxHp * 0.25));
          }
          runtime.repairTotal = 0;
          runtime.repairTargetTankId = null;
          runtime.repairSpeedMode = null;
        }
      }
    }

    if (inf.inVehicleId === null) {
      inf.isRepairingVisual = runtime.repairTotal > 0 && runtime.repairSpeedMode === 'outside';
      if (input) {
        inf.stance = input.stance;
        inf.activeWeapon = input.infantryWeapon;
        if (input.jumpSeq > runtime.lastJumpSeq) {
          runtime.lastJumpSeq = input.jumpSeq;
          inf.triggerJump();
        }
      }
      const fwd = input ? THREE.MathUtils.clamp(input.throttle, -1, 1) : 0;
      const strafe = input ? THREE.MathUtils.clamp(input.steer, -1, 1) : 0;
      const camYaw = input ? input.camYaw : 0;
      const sprint = input ? input.sprint : false;
      inf.step(dt, fwd, strafe, camYaw, sprint, queryCollidersWithWrecks, tanks, infantryList);

      if (input && !domination.winner) {
        const aimVec = new THREE.Vector3(input.aimX, input.aimY, input.aimZ);
        if (input.infantryWeapon === 'at4' && input.fireSeq > runtime.lastFireSeq) {
          runtime.lastFireSeq = input.fireSeq;
          if (inf.at4ReloadLeft <= 0) {
            inf.at4ReloadLeft = 4.5;
            const { origin, direction } = inf.getWeaponMuzzleWorld(aimVec);
            const specId: TankId = inf.faction === 'soviet' ? 't34' : 'tiger1';
            shots.fire(origin, direction, 72, inf.id, inf.faction, 220, false, false, 'he', undefined, false, 0.58);
            onHostShotFired?.({
              type: 'shot_fired',
              tankId: inf.id,
              faction: inf.faction,
              specId,
              ox: origin.x,
              oy: origin.y,
              oz: origin.z,
              dx: direction.x,
              dy: direction.y,
              dz: direction.z,
              muzzleSpeed: 72,
              damage: 220,
              isTracer: false,
            });
            const sp = getSpatialAudio(origin);
            sound.playAt4Launch(sp.distance, sp.pan);
          }
        } else if (input.infantryWeapon === 'rifle' && input.fireCoaxHeld && inf.rifleCooldown <= 0) {
          inf.rifleCooldown = 0.11;
          const { origin, direction } = inf.getWeaponMuzzleWorld(aimVec);
          const spread = 0.008;
          const shotDir = direction
            .clone()
            .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
            .normalize();
          const specId: TankId = inf.faction === 'soviet' ? 't34' : 'tiger1';
          shots.fire(origin, shotDir, 125, inf.id, inf.faction, 0, true, false);
          onHostShotFired?.({
            type: 'shot_fired',
            tankId: inf.id,
            faction: inf.faction,
            specId,
            ox: origin.x,
            oy: origin.y,
            oz: origin.z,
            dx: shotDir.x,
            dy: shotDir.y,
            dz: shotDir.z,
            muzzleSpeed: 125,
            damage: 0,
            isTracer: true,
          });
          const sp = getSpatialAudio(origin);
          sound.playInfantryRifleShot(sp.distance, sp.pan);
        }
      }
    } else {
      inf.isRepairingVisual = false;
      const driven = tanks.find((t) => t.id === inf.inVehicleId);
      if (driven) {
        inf.pose.x = driven.pose.x;
        inf.pose.z = driven.pose.z;
      }
    }
  }

  function stepRemoteHumanTank(tank: TankActor, driverPeerId: string, dt: number) {
    const runtime = getOrCreateRemoteRuntime(driverPeerId);
    const input = remoteInputs.get(driverPeerId);
    if (input?.seq !== undefined && input.seq > runtime.lastInputSeq) {
      runtime.lastInputSeq = input.seq;
    }
    runtime.coaxCooldown = Math.max(0, runtime.coaxCooldown - dt);
    runtime.coaxHeat = Math.max(0, runtime.coaxHeat - dt * (runtime.coaxOverheated ? 0.24 : 0.28));
    if (runtime.coaxOverheated && runtime.coaxHeat <= 0.25) runtime.coaxOverheated = false;

    if (!tank.alive) {
      if (battlefield) tank.step(dt, 0, 0, 0, 0, battlefield.queryColliders, tanks);
      return;
    }

    const engineActive = input ? input.engineOn : runtime.engineOn;
    runtime.engineOn = engineActive;
    if (engineActive && runtime.fuel > 0) {
      const th = input ? THREE.MathUtils.clamp(input.throttle, -1, 1) : 0;
      runtime.fuel = Math.max(0, runtime.fuel - (0.00025 + Math.abs(th) * 0.0009) * dt);
    }
    const canDrive = engineActive && runtime.fuel > 0 && runtime.repairTotal === 0;
    const throttle = canDrive && input ? THREE.MathUtils.clamp(input.throttle, -1, 1) : 0;
    const steer = canDrive && input ? THREE.MathUtils.clamp(input.steer, -1, 1) : 0;

    tank.step(dt, throttle, steer, 0, -tank.barrel.rotation.z, queryCollidersWithWrecks, tanks);

    if (input) {
      const switchAmmoSeq = input.switchAmmoSeq ?? 0;
      if (switchAmmoSeq > runtime.lastSwitchAmmoSeq) {
        runtime.lastSwitchAmmoSeq = switchAmmoSeq;
        if (findNearbyAmmoCrate(tank.pose.x, tank.pose.z, tank.faction, extraAmmoCrates)) {
          tank.switchShellType(tank.shellType === 'ap' ? 'he' : 'ap');
        }
      }
      const targetPt = new THREE.Vector3(input.aimX, input.aimY, input.aimZ);
      const activeMgSlot = input.activeWeapon === 'rear_mg' && tank.hasRearMachineGun
        ? 'rear_mg' as const
        : input.activeWeapon === 'turret_mg' && tank.hasTurretCoaxMachineGun
          ? 'turret_mg' as const
          : input.activeWeapon === 'hull_mg' && tank.hasDedicatedHullMachineGun
            ? 'hull_mg' as const
            : input.activeWeapon === 'coax'
              ? 'coax' as const
              : null;
      const remoteBarrelMg = input.activeWeapon === 'turret_mg' || (input.activeWeapon === 'coax' && !tank.hasRoofMachineGun);
      if (input.activeWeapon === 'cannon' || remoteBarrelMg || input.fireSeq > runtime.lastFireSeq) {
        tank.aimTurretAtWorldPoint(dt, targetPt);
      }
      tank.aimMachineGunAtWorldPoint(dt, activeMgSlot ? targetPt : null, activeMgSlot ?? 'coax');

      if (input.fireSeq > runtime.lastFireSeq) {
        runtime.lastFireSeq = input.fireSeq;
        if (tank.reloadLeft <= 0 && !tank.barrelDamaged && tank.ammoCount > 0 && !domination.winner) {
          const { origin, direction } = tank.getMuzzleWorld();
          if (tank.consumeShell()) {
            const shellType = tank.shellType;
            const ballistics = getShellBallistics(tank.spec, shellType);
            tank.reloadLeft = tank.spec.reloadSeconds;
            tank.triggerRecoil(1);
            emitTankShot(tank, origin, direction, ballistics.muzzleSpeed, ballistics.damage, false, shellType);
            const sp = getSpatialAudio(origin);
            sound.playFire(tank.spec.id, sp.distance, sp.pan);
          }
        }
      } else if (activeMgSlot && input.fireCoaxHeld && !runtime.coaxOverheated && runtime.coaxCooldown <= 0 && !domination.winner) {
        const muzzle = tank.getMachineGunMuzzleWorld(targetPt, activeMgSlot);
        if (!muzzle) return;
        const { origin, direction } = muzzle;
        const spread = 0.0055;
        const shotDir = direction
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
          .normalize();
        runtime.coaxCooldown = 0.095;
        runtime.coaxHeat = Math.min(1, runtime.coaxHeat + 0.042);
        if (runtime.coaxHeat >= 1) runtime.coaxOverheated = true;
        emitTankShot(tank, origin, shotDir, COAX_MUZZLE_SPEED, 0, true);
      }
    }
  }

  function renderScene(refreshShadows = false, now = performance.now()) {
    const focusMoving = Boolean(
      (player && player.alive && (Math.abs(player.leftSpeed) > 0.02 || Math.abs(player.rightSpeed) > 0.02)) ||
      (localInfantry && localInfantry.inVehicleId === null && localInfantry.moveSpeed > 0.04),
    );
    if (graphics.shadowInterval === 0) {
      syncSun();
    } else if (refreshShadows || focusMoving || now - lastShadowUpdate >= graphics.shadowInterval - 1) {
      // Always keep shadows in lockstep when the local unit moves so hull self-shadows never strobe.
      syncSun();
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdate = now;
    }

    camera.updateMatrixWorld();
    entityViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    entityFrustum.setFromProjectionMatrix(entityViewProj);
    const camX = camera.position.x;
    const camZ = camera.position.z;
    const shadowKeepSq = 30 * 30;

    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i];
      if (!t.alive) continue;
      const distSq = (t.pose.x - camX) ** 2 + (t.pose.z - camZ) ** 2;
      entitySphere.center.set(t.root.position.x, t.root.position.y + 1.1, t.root.position.z);
      entitySphere.radius = t.spec.hitRadius * 2.2 + 1.1;
      const offFrustum = !entityFrustum.intersectsSphere(entitySphere);
      t.applyEntityCulling(offFrustum, distSq, zoomed);
      if (offFrustum && distSq > shadowKeepSq && t !== player && t.id !== targetCamTankId && t.root.visible) {
        t.root.visible = false;
        culledEntityRoots.push(t.root);
      }
    }

    for (let i = 0; i < infantryList.length; i++) {
      const inf = infantryList[i];
      if (!inf.alive || inf.inVehicleId !== null) continue;
      const distSq = (inf.pose.x - camX) ** 2 + (inf.pose.z - camZ) ** 2;
      entitySphere.center.set(inf.root.position.x, inf.root.position.y + 0.9, inf.root.position.z);
      entitySphere.radius = 1.65;
      const offFrustum = !entityFrustum.intersectsSphere(entitySphere);
      inf.applyEntityCulling(offFrustum, distSq, zoomed);
      if (offFrustum && distSq > shadowKeepSq && inf !== localInfantry && inf.root.visible) {
        inf.root.visible = false;
        culledEntityRoots.push(inf.root);
      }
    }

    try {
      occlusion.render(camera, () => shaderPipeline.render(camera, now * 0.001));
    } finally {
      for (let i = 0; i < culledEntityRoots.length; i++) {
        culledEntityRoots[i].visible = true;
      }
      culledEntityRoots.length = 0;
    }
  }

  function isAiming() {
    return zoomed || infantryAimMode !== 'noscope';
  }

  function renderFrame(now: number) {
    renderScene(false, now);
    fpsFrames++;
    const elapsedMs = now - fpsWindowStart;
    if (elapsedMs >= 500) {
      currentFps = Math.max(1, Math.round((fpsFrames * 1000) / elapsedMs));
      fpsFrames = 0;
      fpsWindowStart = now;
    }
  }

  let frameIntervalMs = 1000 / fpsLimit;
  let nextFrameAt: number | undefined;
  let previousFrame: number | undefined;
  renderer.setAnimationLoop((now) => {
    if (!player || !battlefield) return;
    if (networkRole === 'offline' && (!isActive() || document.hidden)) {
      if (previousFrame !== undefined) {
        stop();
        renderBudget.resetTiming();
      }
      previousFrame = undefined;
      nextFrameAt = undefined;
      return;
    }

    if (nextFrameAt === undefined) {
      nextFrameAt = now;
      fpsFrames = 0;
      fpsWindowStart = now;
    }
    // Keep the frame deadline on cadence when a display refresh arrives late.
    const timeFromDeadline = now - nextFrameAt;
    if (timeFromDeadline < -1) return;
    nextFrameAt += (1 + Math.max(0, Math.floor(timeFromDeadline / frameIntervalMs))) * frameIntervalMs;

    const inputActive = isActive() && !document.hidden;
    if (!inputActive && networkRole !== 'offline') {
      fireHeld = false;
      sound.setCoaxFiring(false);
    }

    const frameMs = previousFrame === undefined ? 0 : now - previousFrame;
    if (matchReady && inputActive) {
      if (isAiming()) renderBudget.resetTiming();
      else if (frameMs > 0 && renderBudget.sample(frameMs, 1000 / frameIntervalMs)) resizeDrawingBuffer();
    }
    const dt = Math.min(frameMs / 1000, 0.05);
    previousFrame = now;

    const winner = domination.winner;
    const myFaction = player.faction;
    enemyTanksBuf.length = 0;
    for (let i = 0; i < tanks.length; i++) {
      const t = tanks[i];
      if (t.alive && t.faction !== myFaction) enemyTanksBuf.push(t);
    }

    if (networkRole === 'client') {
      if (dt > 0) {
        coaxCooldown = Math.max(0, coaxCooldown - dt);
        coaxHeat = Math.max(0, coaxHeat - dt * (coaxOverheated ? 0.24 : 0.28));
        if (coaxOverheated && coaxHeat <= 0.25) coaxOverheated = false;
        recoilShake = Math.max(0, recoilShake - dt * 5.2);
        recoilPitchKick = THREE.MathUtils.damp(recoilPitchKick, 0, 12, dt);

        const aimFactor = 1 - Math.exp(-38 * dt);
        const yawDelta = Math.atan2(Math.sin(targetAimYaw - aimYaw), Math.cos(targetAimYaw - aimYaw));
        aimYaw = Math.atan2(Math.sin(aimYaw + yawDelta * aimFactor), Math.cos(aimYaw + yawDelta * aimFactor));
        aimPitch = THREE.MathUtils.lerp(aimPitch, targetAimPitch, aimFactor);
        if (freeLookActive) {
          const flYawDelta = Math.atan2(Math.sin(targetFreeLookYaw - freeLookYaw), Math.cos(targetFreeLookYaw - freeLookYaw));
          freeLookYaw = Math.atan2(Math.sin(freeLookYaw + flYawDelta * aimFactor), Math.cos(freeLookYaw + flYawDelta * aimFactor));
          freeLookPitch = THREE.MathUtils.lerp(freeLookPitch, targetFreeLookPitch, aimFactor);
        } else {
          freeLookYaw = targetFreeLookYaw = aimYaw;
          freeLookPitch = targetFreeLookPitch = aimPitch;
        }

        const clientAlive = INFANTRY_ENABLED
          ? Boolean(localInfantry && localInfantry.alive)
          : player.isPlayer && player.alive;
        if (playerInPlane && playerPlane && !winner) {
          for (const t of tanks) t.stepRemoteVisual(dt, false);
          for (const inf of infantryList) inf.stepRemoteVisual(dt);
          if (playerPlane.alive) {
            const throttleDelta = inputActive ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
            const manualRoll = inputActive ? Number(isPressed('KeyD')) - Number(isPressed('KeyA')) : 0;
            const wep = inputActive && isPressed('KeyW') && (isPressed('ShiftLeft') || isPressed('ShiftRight') || playerPlane.throttle >= 0.99);
            getLookDir(lookDirVec);
            const crashed = playerPlane.step(
              dt,
              { aimDir: lookDirVec, throttleDelta, manualRoll, wep },
              battlefield.queryColliders(playerPlane.position.x, playerPlane.position.z, 24),
            );
            if (crashed) {
              shots.spawnExplosion(playerPlane.position);
              craters?.spawn(playerPlane.position, 1.15);
              const pTpl = planeTemplates[playerPlane.spec.id];
              if (pTpl) {
                wrecks.spawnPlaneWreck(
                  pTpl.scene,
                  playerPlane.position,
                  playerPlane.quaternion,
                  playerPlane.velocity,
                  playerPlane.spec.scale,
                  1.0,
                );
              }
              sound.playExplosion(0.85, 0, 0);
              sound.setPlaneGunFiring(null);
              sound.updatePlaneEngine(false, 0, 0);
              playerDeathElapsed = 0;
              planeRespawnTimer = PLANE_RESPAWN_SECONDS;
              flushClientInput(true);
            } else {
              if (playerPlane.lastScrapeDamage > 0) {
                sound.playHit(0.26, true, 0, 0);
                recoilShake = Math.min(0.24, recoilShake + 0.09);
              }
              currentSpeedKmh = playerPlane.getSpeedKmh();
              const spdNorm = playerPlane.getSpeedKmh() / playerPlane.spec.wepSpeedKmh;
              sound.updatePlaneEngine(true, playerPlane.throttle, spdNorm);
              if (inputActive && fireHeld) {
                const fired = playerPlane.tryFire();
                if (fired) {
                  shots.fire(
                    fired.origin,
                    fired.direction,
                    fired.muzzleSpeed,
                    playerPlane.id,
                    playerPlane.faction,
                    fired.isAutocannon ? fired.damageGround : fired.damageAir,
                    fired.isTracer,
                    true,
                    fired.isAutocannon ? 'he' : 'ap',
                    fired.shooterVelocity,
                    fired.isAutocannon,
                    fired.isAutocannon ? 0.18 : 0,
                  );
                  recoilShake = Math.min(0.35, recoilShake + (fired.isAutocannon ? 0.12 : 0.04));
                }
                const firingOk = playerPlane.activeWeapon === 'mg'
                  ? !playerPlane.mgOverheated
                  : (!playerPlane.cannonOverheated && playerPlane.cannonReloadLeft <= 0 && playerPlane.cannonAmmo > 0);
                sound.setPlaneGunFiring(firingOk ? playerPlane.activeWeapon : null);
              } else {
                sound.setPlaneGunFiring(null);
              }
              updateFov();
              frameCamera(1 - Math.exp(-14 * dt), dt);
              camera.updateMatrixWorld();
              evaluatePlaneAim();
            }
          } else {
            fireHeld = false;
            sound.setPlaneGunFiring(null);
            sound.updatePlaneEngine(false, 0, 0);
            currentSpeedKmh = 0;
            playerDeathElapsed += dt;
            planeRespawnTimer = getPlayerRespawnRemaining(nextSpawnVehicle);
            if (planeRespawnTimer <= 0) {
              if (isPlaneId(nextSpawnVehicle)) {
                activatePlayerAsPlane(nextSpawnVehicle);
              } else {
                activatePlayerAsTank(nextSpawnVehicle);
                flushClientInput(true);
              }
            }
            frameCamera(1 - Math.exp(-8 * dt), dt);
            camera.updateMatrixWorld();
          }
        } else if (clientAlive && !winner) {
          const moveFwd = inputActive ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
          const moveStrafe = inputActive ? Number(isPressed('KeyD')) - Number(isPressed('KeyA')) : 0;
          if ((moveFwd !== 0 || moveStrafe !== 0) && repairTotal > 0) {
            cancelRepair();
          }

          if (repairTotal > 0) {
            if (repairSpeedMode === 'outside' && repairTargetTankId && localInfantry) {
              const rTarget = tanks.find((t) => t.id === repairTargetTankId);
              if (!rTarget || !rTarget.alive || Math.hypot(rTarget.pose.x - localInfantry.pose.x, rTarget.pose.z - localInfantry.pose.z) > 2.9) {
                cancelRepair();
              }
            }
            if (repairTotal > 0) {
              repairRemaining = Math.max(0, repairRemaining - dt);
              sound.playRepairTick();
              if (repairRemaining === 0) cancelRepair();
            }
          }

          if (INFANTRY_ENABLED && localInfantry && localInfantry.inVehicleId === null) {
            localInfantry.isRepairingVisual = repairTotal > 0 && repairSpeedMode === 'outside';
            const sprintHeld = inputActive && (isPressed('ShiftLeft') || isPressed('ShiftRight'));
            const speed = localInfantry.step(dt, moveFwd, moveStrafe, aimYaw, sprintHeld, queryCollidersWithWrecks, tanks, infantryList);
            if (speed > 0.05 && localInfantry.isGrounded) sound.playFootstep(0, 0);

            for (const t of tanks) t.stepRemoteVisual(dt, false);
            for (const inf of infantryList) {
              if (inf !== localInfantry) inf.stepRemoteVisual(dt);
            }

            if (zoomed || viewMode === '1p') {
              zoomed = false;
              viewMode = '3p';
              updateFov();
              onViewChange?.(viewMode, zoomed);
            }
            sound.setCoaxFiring(false);
            sound.updateTurret(0);
            sound.updateEngine(0);
            currentSpeedKmh = speed * 3.6 * 3;
            frameCamera(1 - Math.exp(-16 * dt), dt);
            camera.updateMatrixWorld();
            evaluateAimPoint(enemyTanksBuf);
            if (inputActive && fireHeld && localInfantry.activeWeapon === 'rifle') {
              fireInfantry();
            }
          } else if (player.alive) {
            if (localInfantry) localInfantry.isRepairingVisual = false;
            const canDrive = inputActive && engineOn && fuelLevel > 0;
            const throttle = canDrive ? moveFwd : 0;
            const steer = canDrive ? Number(isPressed('KeyA')) - Number(isPressed('KeyD')) : 0;

            if (engineOn && fuelLevel > 0) {
              fuelLevel = Math.max(0, fuelLevel - (0.00025 + Math.abs(throttle) * 0.0009) * dt);
            }

            // Local client-side prediction for instant, smooth tank & camera movement
            const prevHullYaw = player.pose.yaw;
            const speed = player.step(dt, throttle, steer, 0, -player.barrel.rotation.z, queryCollidersWithWrecks, tanks);
            const hullDeltaYaw = player.pose.yaw - prevHullYaw;

            if (locksOn) {
              targetAimYaw += hullDeltaYaw;
              aimYaw += hullDeltaYaw;
            }

            if (Math.abs(reconOffsetX) > 1e-4 || Math.abs(reconOffsetZ) > 1e-4 || Math.abs(reconOffsetYaw) > 1e-4) {
              const corrFactor = 1 - Math.exp(-12 * dt);
              const stepX = reconOffsetX * corrFactor;
              const stepZ = reconOffsetZ * corrFactor;
              const stepYaw = reconOffsetYaw * corrFactor;
              player.pose.x += stepX;
              player.pose.z += stepZ;
              player.pose.yaw = Math.atan2(Math.sin(player.pose.yaw + stepYaw), Math.cos(player.pose.yaw + stepYaw));
              reconOffsetX -= stepX;
              reconOffsetZ -= stepZ;
              reconOffsetYaw -= stepYaw;
              player.syncTransform();
            }

            for (const t of tanks) {
              if (t !== player) t.stepRemoteVisual(dt, false);
            }
            for (const inf of infantryList) {
              if (inf !== localInfantry) inf.stepRemoteVisual(dt);
            }

            frameCamera(1 - Math.exp(-16 * dt), dt);
            camera.updateMatrixWorld();
            evaluateAimPoint(enemyTanksBuf);
            const prevTurretYaw = player.turret.rotation.y;
            const clientBarrelMg = activeWeapon === 'turret_mg' || (activeWeapon === 'coax' && !player.hasRoofMachineGun);
            if (!freeLookActive && (activeWeapon === 'cannon' || clientBarrelMg)) player.aimTurretAtWorldPoint(dt, aimPoint);
            player.aimMachineGunAtWorldPoint(
              dt,
              isMachineGunSlot(activeWeapon) ? aimPoint : null,
              isMachineGunSlot(activeWeapon) ? activeWeapon : 'coax',
            );
            const turretTurnRatio = dt > 0
              ? Math.min(1, Math.abs(player.turret.rotation.y - prevTurretYaw) / (player.spec.turretTurnSpeed * dt + 1e-5))
              : 0;
            sound.updateTurret(turretTurnRatio);

            if (inputActive && fireHeld && isMachineGunSlot(activeWeapon)) {
              if (!fireCoax() && coaxOverheated) {
                sound.setCoaxFiring(false);
              }
            } else {
              sound.setCoaxFiring(false);
            }

            currentSpeedKmh = speed * 3.6 * 3;
            const moveRatio = engineOn
              ? Math.max(Math.abs(player.leftSpeed), Math.abs(player.rightSpeed)) / player.spec.drive.topSpeed
              : 0;
            sound.updateEngine(engineOn ? Math.max(0.05, moveRatio) : 0);

            if (prevReloadLeft > 0 && player.reloadLeft === 0) {
              sound.playReload();
            }
            prevReloadLeft = player.reloadLeft;
          }
        } else {
          predictedHistory.length = 0;
          reconOffsetX = 0;
          reconOffsetZ = 0;
          reconOffsetYaw = 0;
          for (const t of tanks) {
            t.stepRemoteVisual(dt, false);
          }
          for (const inf of infantryList) {
            inf.stepRemoteVisual(dt);
          }
          cancelRepair();
          if (zoomed || viewMode === '1p') {
            zoomed = false;
            viewMode = '3p';
            updateFov();
            onViewChange?.(viewMode, zoomed);
          }
          fireHeld = false;
          sound.setCoaxFiring(false);
          sound.updateTurret(0);
          sound.updateEngine(0);
          currentSpeedKmh = 0;
          frameCamera(1 - Math.exp(-8 * dt), dt);
          camera.updateMatrixWorld();
        }

        for (const pl of planes) {
          if (pl !== playerPlane) pl.stepRemoteVisual(dt);
        }

        shots.update(
          dt,
          tanks,
          queryCollidersWithWrecks,
          undefined,
          (pos, isTracer, _shellType, impactScale) => {
            if (!isTracer && impactScale > 0) {
              craters?.spawn(pos, impactScale);
              const sp = getSpatialAudio(pos);
              if (impactScale >= 0.25) {
                sound.playGroundExplosion(sp.distance, sp.pan);
              } else {
                sound.playHit(0.18, true, sp.distance, sp.pan);
              }
            }
          },
          battlefield.testSoftObstacleSegment,
          infantryList,
          undefined,
          planes,
        );

        clientInputTimer += dt;
        flushClientInput(false);
      } else {
        frameCamera(1, 0);
        camera.updateMatrixWorld();
      }

      wrecks.update(dt, camera);
      smoke.update(dt, tanks, false, camera);
      for (let i = activePopups.length - 1; i >= 0; i--) {
        const p = activePopups[i];
        p.age += dt;
        p.worldPos.y += dt * 0.45;
        if (p.age >= DAMAGE_POPUP_DURATION) {
          activePopups.splice(i, 1);
        }
      }
      if (targetCamRemaining > 0) {
        targetCamRemaining = Math.max(0, targetCamRemaining - dt);
        if (targetCamRemaining === 0) targetCamTankId = null;
      }
      battlefield.update(now * 0.001, dt, player.alive ? [player] : undefined, camera.position, zoomed,
        isAiming() ? 1 : graphics.foliageLodScale);
      renderFrame(now);

      if (!winner && dt > 0) {
        matchElapsedSeconds += dt;
      }
      hudTimer += dt;
      if (hudTimer >= 0.05) {
        hudTimer = 0;
        if (player.alive && onMatchUpdate) updateBarrelReadout();
        emitHud();
      }
      return;
    }

    if (!winner && dt > 0) {
      matchElapsedSeconds += dt;
      coaxCooldown = Math.max(0, coaxCooldown - dt);
      coaxHeat = Math.max(0, coaxHeat - dt * (coaxOverheated ? 0.24 : 0.28));
      if (coaxOverheated && coaxHeat <= 0.25) coaxOverheated = false;

      recoilShake = Math.max(0, recoilShake - dt * 5.2);
      recoilPitchKick = THREE.MathUtils.damp(recoilPitchKick, 0, 12, dt);

      // Sub-frame mouse smoothing eliminates polling-rate stutter in FPV & Zoom
      const aimFactor = 1 - Math.exp(-38 * dt);
      const yawDelta = Math.atan2(Math.sin(targetAimYaw - aimYaw), Math.cos(targetAimYaw - aimYaw));
      aimYaw = Math.atan2(Math.sin(aimYaw + yawDelta * aimFactor), Math.cos(aimYaw + yawDelta * aimFactor));
      aimPitch = THREE.MathUtils.lerp(aimPitch, targetAimPitch, aimFactor);
      if (freeLookActive) {
        const flYawDelta = Math.atan2(Math.sin(targetFreeLookYaw - freeLookYaw), Math.cos(targetFreeLookYaw - freeLookYaw));
        freeLookYaw = Math.atan2(Math.sin(freeLookYaw + flYawDelta * aimFactor), Math.cos(freeLookYaw + flYawDelta * aimFactor));
        freeLookPitch = THREE.MathUtils.lerp(freeLookPitch, targetFreeLookPitch, aimFactor);
      } else {
        freeLookYaw = targetFreeLookYaw = aimYaw;
        freeLookPitch = targetFreeLookPitch = aimPitch;
      }

      // 1. Player plane / infantry / tank step + repair + 2-axis stabilized turret aim
      if (playerInPlane && playerPlane) {
        if (playerPlane.alive) {
          const throttleDelta = inputActive ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
          const manualRoll = inputActive ? Number(isPressed('KeyD')) - Number(isPressed('KeyA')) : 0;
          const wep = inputActive && isPressed('KeyW') && (isPressed('ShiftLeft') || isPressed('ShiftRight') || playerPlane.throttle >= 0.99);
          getLookDir(lookDirVec);
          const crashed = playerPlane.step(
            dt,
            { aimDir: lookDirVec, throttleDelta, manualRoll, wep },
            battlefield.queryColliders(playerPlane.position.x, playerPlane.position.z, 24),
          );
          if (crashed) {
            shots.spawnExplosion(playerPlane.position);
            craters?.spawn(playerPlane.position, 1.15);
            const pTpl = planeTemplates[playerPlane.spec.id];
            if (pTpl) {
              wrecks.spawnPlaneWreck(
                pTpl.scene,
                playerPlane.position,
                playerPlane.quaternion,
                playerPlane.velocity,
                playerPlane.spec.scale,
                1.0,
              );
            }
            sound.playExplosion(0.85, 0, 0);
            sound.setPlaneGunFiring(null);
            sound.updatePlaneEngine(false, 0, 0);
            playerDeathElapsed = 0;
            planeRespawnTimer = PLANE_RESPAWN_SECONDS;
            killfeed.unshift({
              id: killSeq++,
              killer: 'TERRAIN',
              victim: playerPlane.driverName,
              killerFaction: playerPlane.faction,
            });
            if (killfeed.length > 4) killfeed.pop();
          } else {
            if (playerPlane.lastScrapeDamage > 0) {
              sound.playHit(0.26, true, 0, 0);
              recoilShake = Math.min(0.24, recoilShake + 0.09);
            }
            currentSpeedKmh = playerPlane.getSpeedKmh();
            const spdNorm = playerPlane.getSpeedKmh() / playerPlane.spec.wepSpeedKmh;
            sound.updatePlaneEngine(true, playerPlane.throttle, spdNorm);
            if (inputActive && fireHeld) {
              const fired = playerPlane.tryFire();
              if (fired) {
                shots.fire(
                  fired.origin,
                  fired.direction,
                  fired.muzzleSpeed,
                  playerPlane.id,
                  playerPlane.faction,
                  fired.isAutocannon ? fired.damageGround : fired.damageAir,
                  fired.isTracer,
                  false,
                  fired.isAutocannon ? 'he' : 'ap',
                  fired.shooterVelocity,
                  fired.isAutocannon,
                  fired.isAutocannon ? 0.18 : 0,
                );
                if (networkRole === 'host') {
                  onHostShotFired?.({
                    type: 'shot_fired',
                    tankId: playerPlane.id,
                    faction: playerPlane.faction,
                    specId: player.spec.id,
                    ox: fired.origin.x,
                    oy: fired.origin.y,
                    oz: fired.origin.z,
                    dx: fired.direction.x,
                    dy: fired.direction.y,
                    dz: fired.direction.z,
                    muzzleSpeed: fired.muzzleSpeed,
                    damage: fired.isAutocannon ? fired.damageGround : fired.damageAir,
                    isTracer: fired.isTracer,
                    isAutocannon: fired.isAutocannon,
                    planeWeapon: playerPlane.activeWeapon,
                    shellType: fired.isAutocannon ? 'he' : 'ap',
                  });
                }
                recoilShake = Math.min(0.35, recoilShake + (fired.isAutocannon ? 0.12 : 0.04));
              }
              const firingOk = playerPlane.activeWeapon === 'mg'
                ? !playerPlane.mgOverheated
                : (!playerPlane.cannonOverheated && playerPlane.cannonReloadLeft <= 0 && playerPlane.cannonAmmo > 0);
              sound.setPlaneGunFiring(firingOk ? playerPlane.activeWeapon : null);
            } else {
              sound.setPlaneGunFiring(null);
            }
            updateFov();
            frameCamera(1 - Math.exp(-14 * dt), dt);
            camera.updateMatrixWorld();
            evaluatePlaneAim();
          }
        } else {
          fireHeld = false;
          sound.setPlaneGunFiring(null);
          sound.updatePlaneEngine(false, 0, 0);
          currentSpeedKmh = 0;
          playerDeathElapsed += dt;
          planeRespawnTimer = getPlayerRespawnRemaining(nextSpawnVehicle);
          if (planeRespawnTimer <= 0) {
            if (isPlaneId(nextSpawnVehicle)) {
              activatePlayerAsPlane(nextSpawnVehicle);
            } else {
              activatePlayerAsTank(nextSpawnVehicle);
            }
          }
          frameCamera(1 - Math.exp(-8 * dt), dt);
          camera.updateMatrixWorld();
        }
      } else {
      const localAlive = INFANTRY_ENABLED
        ? Boolean(localInfantry && localInfantry.alive)
        : Boolean(player && player.alive);
      if (localAlive) {
        playerDeathElapsed = 0;
        const moveFwd = inputActive ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
        const moveStrafe = inputActive ? Number(isPressed('KeyD')) - Number(isPressed('KeyA')) : 0;
        if ((moveFwd !== 0 || moveStrafe !== 0) && repairTotal > 0) {
          cancelRepair();
        }

        if (repairTotal > 0) {
          const rTarget = repairTargetTankId ? tanks.find((t) => t.id === repairTargetTankId) : player;
          if (!rTarget || !rTarget.alive || (repairSpeedMode === 'outside' && localInfantry && Math.hypot(rTarget.pose.x - localInfantry.pose.x, rTarget.pose.z - localInfantry.pose.z) > 2.9)) {
            cancelRepair();
          } else {
            repairRemaining = Math.max(0, repairRemaining - dt);
            sound.playRepairTick();
            if (repairRemaining === 0) {
              rTarget.engineDamaged = false;
              rTarget.turretDamaged = false;
              rTarget.barrelDamaged = false;
              rTarget.repairTracks();
              if (rTarget.hp < rTarget.spec.maxHp) {
                rTarget.hp = Math.min(rTarget.spec.maxHp, rTarget.hp + Math.round(rTarget.spec.maxHp * 0.25));
              }
              cancelRepair();
            }
          }
        }

        if (INFANTRY_ENABLED && localInfantry && localInfantry.inVehicleId === null) {
          localInfantry.isRepairingVisual = repairTotal > 0 && repairSpeedMode === 'outside';
          const sprintHeld = inputActive && (isPressed('ShiftLeft') || isPressed('ShiftRight'));
          const speed = localInfantry.step(dt, moveFwd, moveStrafe, aimYaw, sprintHeld, battlefield.queryColliders, tanks, infantryList);
          if (speed > 0.05 && localInfantry.isGrounded) sound.playFootstep(0, 0);
          if (player.occupiedBy === null) {
            player.step(dt, 0, 0, 0, -player.barrel.rotation.z, battlefield.queryColliders, tanks);
          }

          if (zoomed || viewMode === '1p') {
            zoomed = false;
            viewMode = '3p';
            updateFov();
            onViewChange?.(viewMode, zoomed);
          }
          sound.setCoaxFiring(false);
          sound.updateTurret(0);
          sound.updateEngine(0);
          currentSpeedKmh = speed * 3.6 * 3;
          frameCamera(1 - Math.exp(-16 * dt), dt);
          camera.updateMatrixWorld();
          evaluateAimPoint(enemyTanksBuf);
          if (inputActive && fireHeld && localInfantry.activeWeapon === 'rifle') {
            fireInfantry();
          }
        } else if (player.alive) {
          if (localInfantry) localInfantry.isRepairingVisual = false;
          const canDrive = inputActive && engineOn && fuelLevel > 0;
          const throttle = canDrive ? moveFwd : 0;
          const steer = canDrive ? Number(isPressed('KeyA')) - Number(isPressed('KeyD')) : 0;

          if (engineOn && fuelLevel > 0) {
            fuelLevel = Math.max(0, fuelLevel - (0.00025 + Math.abs(throttle) * 0.0009) * dt);
          }

          const prevHullYaw = player.pose.yaw;
          const speed = player.step(dt, throttle, steer, 0, -player.barrel.rotation.z, battlefield.queryColliders, tanks);
          const hullDeltaYaw = player.pose.yaw - prevHullYaw;
          if (localInfantry) {
            localInfantry.pose.x = player.pose.x;
            localInfantry.pose.z = player.pose.z;
          }

          if (locksOn) {
            targetAimYaw += hullDeltaYaw;
            aimYaw += hullDeltaYaw;
          }

          // Frame camera with fresh hull position, then raycast center aim -> stabilize turret immediately
          frameCamera(1 - Math.exp(-16 * dt), dt);
          camera.updateMatrixWorld();
          evaluateAimPoint(enemyTanksBuf);
          const prevTurretYaw = player.turret.rotation.y;
          if (!freeLookActive) {
            const usesBarrelMountedMg = activeWeapon === 'turret_mg' || (activeWeapon === 'coax' && !player.hasRoofMachineGun);
            if (activeWeapon === 'cannon' || usesBarrelMountedMg) player.aimTurretAtWorldPoint(dt, aimPoint);
            player.aimMachineGunAtWorldPoint(
              dt,
              isMachineGunSlot(activeWeapon) ? aimPoint : null,
              isMachineGunSlot(activeWeapon) ? activeWeapon : 'coax',
            );
          }
          const turretTurnRatio = dt > 0
            ? Math.min(1, Math.abs(player.turret.rotation.y - prevTurretYaw) / (player.spec.turretTurnSpeed * dt + 1e-5))
            : 0;
          sound.updateTurret(turretTurnRatio);

          if (inputActive && fireHeld && activeWeapon === 'cannon' && debugRapidFire) {
            fireCannon();
          }
          if (inputActive && fireHeld && isMachineGunSlot(activeWeapon)) {
            if (!fireCoax() && coaxOverheated) {
              sound.setCoaxFiring(false);
            }
          } else {
            sound.setCoaxFiring(false);
          }

          currentSpeedKmh = speed * 3.6 * 3;
          const moveRatio = engineOn
            ? Math.max(Math.abs(player.leftSpeed), Math.abs(player.rightSpeed)) / player.spec.drive.topSpeed
            : 0;
          sound.updateEngine(engineOn ? Math.max(0.05, moveRatio) : 0);

          if (!debugRapidFire && prevReloadLeft > 0 && player.reloadLeft === 0) {
            sound.playReload();
          }
          prevReloadLeft = player.reloadLeft;
        }
      } else {
        cancelRepair();
        if (zoomed || viewMode === '1p') {
          zoomed = false;
          viewMode = '3p';
          updateFov();
          onViewChange?.(viewMode, zoomed);
        }
        fireHeld = false;
        sound.setCoaxFiring(false);
        sound.updateTurret(0);
        sound.updateEngine(0);
        currentSpeedKmh = 0;
        if (localInfantry) {
          localInfantry.step(dt, 0, 0, aimYaw, false, battlefield.queryColliders, tanks, infantryList);
          if (!localInfantry.alive && localInfantry.respawnTimer === 0) {
            if (isPlaneId(nextSpawnVehicle)) {
              localInfantry.alive = true;
              localInfantry.inVehicleId = player.id;
              localInfantry.root.visible = false;
              activatePlayerAsPlane(nextSpawnVehicle);
            } else {
              if (nextSpawnVehicle !== player.spec.id) {
                activatePlayerAsTank(nextSpawnVehicle);
              }
              const assigned = tanks.find((t) => t.id === localInfantry!.assignedTankId) ?? player;
              if (!assigned.alive || assigned.occupiedBy === null) {
                assigned.spawn();
                assigned.occupiedBy = null;
              }
              player = assigned;
              localInfantry.spawnNearTank(assigned.pose);
              const resetYaw = mapMode === 'debug' || localInfantry.faction === 'soviet' ? Math.PI : 0;
              targetAimYaw = aimYaw = resetYaw;
            }
          }
        }
        if (player.occupiedBy !== null) {
          playerDeathElapsed += dt;
          const remaining = getPlayerRespawnRemaining(nextSpawnVehicle);
          if (remaining <= 0) {
            if (isPlaneId(nextSpawnVehicle)) {
              activatePlayerAsPlane(nextSpawnVehicle);
            } else {
              activatePlayerAsTank(nextSpawnVehicle);
            }
          } else {
            // Keep TankActor's internal timer synced so it doesn't spawn before Plane 40s CD completes
            player.respawnTimer = Math.max(0.1, remaining);
          }
        }
        frameCamera(1 - Math.exp(-8 * dt), dt);
        camera.updateMatrixWorld();
      }
      }

      // 1a. Remote human planes on Host (clients flying fighter planes)
      if (networkRole === 'host') {
        for (const [peerId, input] of remoteInputs.entries()) {
          const slot = slots.find((s) => s.peerId === peerId);
          if (!slot) continue;
          const ps = input.planeState;
          if (ps?.active) {
            const tpl = planeTemplates[ps.planeId];
            if (!tpl) continue;
            let rp = remoteHumanPlanes.get(peerId);
            if (!rp || rp.spec.id !== ps.planeId) {
              if (rp) {
                const idx = planes.indexOf(rp);
                if (idx >= 0) planes.splice(idx, 1);
                rp.dispose();
              }
              rp = new PlaneActor(
                `${slot.tankId}-plane`,
                PLANE_SPECS[ps.planeId],
                tpl,
                slot.name,
                false,
                slot.slotIndex,
              );
              rp.peerId = peerId;
              rp.attachToScene(scene);
              planes.push(rp);
              remoteHumanPlanes.set(peerId, rp);
              rp.hp = rp.maxHp;
              syncMarkerVisibility();
            }
            const groundTank = tanks.find((t) => t.id === slot.tankId);
            if (groundTank && groundTank.alive) {
              groundTank.alive = false;
              groundTank.root.visible = false;
              groundTank.occupiedBy = null;
              groundTank.respawnTimer = 0;
            }
            const incomingSpawnSeq = ps.spawnSeq ?? 0;
            const prevSpawnSeq = remotePlaneSpawnSeqs.get(peerId) ?? -1;
            const isNewSortie = incomingSpawnSeq > prevSpawnSeq;
            if (!rp.alive && !isNewSortie) {
              // Host already shot down this sortie; wait until client spawns a new sortie
              continue;
            }
            if (isNewSortie) {
              remotePlaneSpawnSeqs.set(peerId, incomingSpawnSeq);
              rp.hp = rp.maxHp;
            }
            rp.applyNetworkSnapshot(
              {
                id: rp.id,
                specId: ps.planeId,
                faction: rp.faction,
                driverName: slot.name,
                peerId,
                alive: true,
                hp: rp.hp,
                x: ps.x,
                y: ps.y,
                z: ps.z,
                qx: ps.qx,
                qy: ps.qy,
                qz: ps.qz,
                qw: ps.qw,
                vx: ps.vx,
                vy: ps.vy,
                vz: ps.vz,
                speed: ps.speed,
                throttle: ps.throttle,
                kills: rp.kills,
                deaths: rp.deaths,
              },
              false,
            );
            rp.stepRemoteVisual(dt);
            enforceAirQuotaForFaction(rp.faction);
            if (ps.firingSlot) {
              const fired = rp.tryFire(ps.firingSlot);
              if (fired) {
                shots.fire(
                  fired.origin,
                  fired.direction,
                  fired.muzzleSpeed,
                  rp.id,
                  rp.faction,
                  fired.isAutocannon ? fired.damageGround : fired.damageAir,
                  fired.isTracer,
                  false,
                  fired.isAutocannon ? 'he' : 'ap',
                  fired.shooterVelocity,
                  fired.isAutocannon,
                  fired.isAutocannon ? 0.18 : 0,
                );
                onHostShotFired?.({
                  type: 'shot_fired',
                  tankId: rp.id,
                  faction: rp.faction,
                  specId: slot.specId ?? (rp.faction === 'soviet' ? 't34' : 'tiger1'),
                  ox: fired.origin.x,
                  oy: fired.origin.y,
                  oz: fired.origin.z,
                  dx: fired.direction.x,
                  dy: fired.direction.y,
                  dz: fired.direction.z,
                  muzzleSpeed: fired.muzzleSpeed,
                  damage: fired.isAutocannon ? fired.damageGround : fired.damageAir,
                  isTracer: fired.isTracer,
                  isAutocannon: fired.isAutocannon,
                  planeWeapon: ps.firingSlot,
                  shellType: fired.isAutocannon ? 'he' : 'ap',
                });
                const sp = getSpatialAudio(rp.position);
                sound.playRemotePlaneGun(ps.firingSlot, sp.distance, sp.pan);
              }
            }
          } else {
            const rp = remoteHumanPlanes.get(peerId);
            if (rp && rp.alive) {
              rp.deactivate();
              if (countActiveFactionPlanes(rp.faction) < getAirQuota()) {
                aiPlaneTakeoverTimers[rp.faction] = 15;
              }
            }
          }
        }
      }

      // 1b. AI Planes step + 15s auto-takeover if player switched from plane to tank
      {
        const airQuota = getAirQuota();
        for (const fac of ['soviet', 'germany'] as const) {
          if (aiPlaneTakeoverTimers[fac] <= 0) continue;
          aiPlaneTakeoverTimers[fac] -= dt;
          if (aiPlaneTakeoverTimers[fac] <= 0) {
            aiPlaneTakeoverTimers[fac] = -1;
            if (airQuota > 0 && countActiveFactionPlanes(fac) < airQuota) {
              const pool = ensureAiPlanePool(fac, airQuota);
              const idleAi = pool.find((p) => !p.alive && p.respawnTimer <= 0);
              if (idleAi) {
                idleAi.spawnMidAir(idleAi.spawnIndex);
                syncMarkerVisibility();
              }
              if (countActiveFactionPlanes(fac) < airQuota) {
                aiPlaneTakeoverTimers[fac] = 15;
              }
            }
          }
        }
      }
      if (planes.length > 0) {
        const airCandidates: AirTargetCandidate[] = [
          ...planes.map((p) => ({ position: p.position, velocity: p.velocity, alive: p.alive, faction: p.faction })),
          ...bomberRuns.filter((r) => r.alive).map((r) => ({
            position: new THREE.Vector3(r.targetX + r.dirX * r.planeS, r.baseY + BOMBER_ALTITUDE, r.targetZ + r.dirZ * r.planeS),
            velocity: new THREE.Vector3(r.dirX * BOMBER_SPEED, 0, r.dirZ * BOMBER_SPEED),
            alive: r.alive,
            faction: r.faction,
          })),
        ];
        for (const pl of planes) {
          if (pl === playerPlane || pl.peerId !== null) continue;
          if (!pl.alive) {
            pl.stepEffects(dt);
            if (pl.respawnTimer > 0) {
              pl.respawnTimer = Math.max(0, pl.respawnTimer - dt);
              if (pl.respawnTimer === 0) pl.spawnMidAir(pl.spawnIndex);
            }
            continue;
          }
          const decision = computePlaneAiCommand(pl, dt, airCandidates, tanks);
          const crashed = pl.step(dt, decision.command, battlefield.queryColliders(pl.position.x, pl.position.z, 24));
          if (crashed) {
            shots.spawnExplosion(pl.position);
            craters?.spawn(pl.position, 1.15);
            const aiTpl = planeTemplates[pl.spec.id];
            if (aiTpl) {
              wrecks.spawnPlaneWreck(
                aiTpl.scene,
                pl.position,
                pl.quaternion,
                pl.velocity,
                pl.spec.scale,
                1.0,
              );
            }
            const sp = getSpatialAudio(pl.position);
            sound.playExplosion(0.65, sp.distance, sp.pan);
          } else if (decision.fireSlot) {
            const fired = pl.tryFire(decision.fireSlot);
            if (fired) {
              shots.fire(
                fired.origin,
                fired.direction,
                fired.muzzleSpeed,
                pl.id,
                pl.faction,
                fired.isAutocannon ? fired.damageGround : fired.damageAir,
                fired.isTracer,
                false,
                fired.isAutocannon ? 'he' : 'ap',
                fired.shooterVelocity,
                fired.isAutocannon,
              );
              if (networkRole === 'host') {
                onHostShotFired?.({
                  type: 'shot_fired',
                  tankId: pl.id,
                  faction: pl.faction,
                  specId: pl.faction === 'soviet' ? 't34' : 'tiger1',
                  ox: fired.origin.x,
                  oy: fired.origin.y,
                  oz: fired.origin.z,
                  dx: fired.direction.x,
                  dy: fired.direction.y,
                  dz: fired.direction.z,
                  muzzleSpeed: fired.muzzleSpeed,
                  damage: fired.isAutocannon ? fired.damageGround : fired.damageAir,
                  isTracer: fired.isTracer,
                  isAutocannon: fired.isAutocannon,
                  planeWeapon: decision.fireSlot,
                  shellType: fired.isAutocannon ? 'he' : 'ap',
                });
              }
              const sp = getSpatialAudio(pl.position);
              sound.playRemotePlaneGun(decision.fireSlot, sp.distance, sp.pan);
            }
          }
        }
      }

      // 1c. Spatial Doppler engine & movie-style swooping flyby whoosh for planes passing near the listener
      {
        let closestDist = 999;
        let closestPan = 0;
        let closestClosing = 0;
        for (let pIdx = 0; pIdx < planes.length; pIdx++) {
          const pl = planes[pIdx];
          if (!pl.alive || (playerInPlane && pl === playerPlane)) {
            planeFlybyState.delete(pl.id);
            continue;
          }
          const sp = getSpatialAudio(pl.position);
          let st = planeFlybyState.get(pl.id);
          if (!st) {
            st = { prevDist: sp.distance, cooldown: 0 };
            planeFlybyState.set(pl.id, st);
          }
          const closingSpeed = dt > 0 ? (st.prevDist - sp.distance) / dt : 0;
          st.prevDist = sp.distance;
          st.cooldown = Math.max(0, st.cooldown - dt);

          if (sp.distance < closestDist) {
            closestDist = sp.distance;
            closestPan = sp.pan;
            closestClosing = closingSpeed;
          }

          // Trigger cinematic piston roar + wind whoosh when an aircraft swoops close overhead
          if (st.cooldown <= 0 && ((sp.distance < 68 && closingSpeed > 7) || sp.distance < 46)) {
            sound.playFighterFlyby(sp.distance, sp.pan);
            st.cooldown = 4.4;
          }
        }
        sound.updateRemotePlaneEngine(closestDist, closestPan, closestClosing);
      }

      // 2. Remote Humans + AI bots step
      if (networkRole === 'host') {
        for (const inf of infantryList) {
          if (inf !== localInfantry && inf.peerId) {
            stepRemoteHumanInfantry(inf, dt);
          }
        }
      }
      if (mapMode === 'debug') debugElapsed += dt;
      for (let botIdx = 0; botIdx < tanks.length; botIdx++) {
        const bot = tanks[botIdx];
        if (bot === player && (!INFANTRY_ENABLED || localInfantry?.inVehicleId === bot.id || bot.occupiedBy === null)) {
          continue;
        }
        if (!INFANTRY_ENABLED && networkRole === 'host' && bot.isHuman && bot.peerId) {
          stepRemoteHumanTank(bot, bot.peerId, dt);
          continue;
        }
        if (bot.occupiedBy === null) {
          bot.step(dt, 0, 0, 0, -bot.barrel.rotation.z, queryCollidersWithWrecks, tanks);
          continue;
        }
        if (networkRole === 'host') {
          const driver = infantryList.find((inf) => inf.id === bot.occupiedBy);
          if (driver && driver !== localInfantry && driver.peerId) {
            stepRemoteHumanTank(bot, driver.peerId, dt);
            continue;
          }
        }
        if (bot.occupiedBy !== 'ai') {
          bot.step(dt, 0, 0, 0, -bot.barrel.rotation.z, queryCollidersWithWrecks, tanks);
          continue;
        }
        if (mapMode === 'debug' && debugEnemyMode === 'idle') {
          bot.step(dt, 0, 0, 0, 0, battlefield.queryColliders, tanks);
          continue;
        }
        if (mapMode === 'debug' && debugEnemyMode === 'patrol') {
          const steerPatrol = Math.sin(debugElapsed * 0.55 + botIdx * 1.4) * 0.45;
          bot.step(dt, 0.55, steerPatrol, 0, 0, battlefield.queryColliders, tanks);
          continue;
        }
        const cmd = computeAiCommand(bot, dt, domination.zones, tanks, queryCollidersWithWrecks, infantryList, smoke.blocksSight);
        bot.step(dt, cmd.throttle, cmd.steer, cmd.yawChange, cmd.nextPitch, battlefield.queryColliders, tanks);
        if (cmd.smoke) bot.deploySmoke();

        // AI Tank Main Cannon engagement against landed or low-flying enemy planes within barrel elevation arc
        let firedCannonAtPlane = false;
        if (!cmd.fire && bot.alive && planes.length > 0) {
          const botY = getTerrainHeight(bot.pose.x, bot.pose.z) + 1.05;
          const minElevRad = THREE.MathUtils.degToRad(bot.spec.minPitchDeg - 2);
          const maxElevRad = THREE.MathUtils.degToRad(bot.spec.maxPitchDeg + 2);
          let lowPlaneTarget: PlaneActor | null = null;
          let bestLowDistSq = 175 * 175;
          for (let pIdx = 0; pIdx < planes.length; pIdx++) {
            const pl = planes[pIdx];
            if (!pl.alive || pl.faction === bot.faction) continue;
            const dx = pl.position.x - bot.pose.x;
            const dy = pl.position.y - botY;
            const dz = pl.position.z - bot.pose.z;
            const horiz = Math.hypot(dx, dz);
            const dSq = horiz * horiz + dy * dy;
            if (dSq >= bestLowDistSq || horiz < 1.5) continue;
            const elev = Math.atan2(dy, horiz);
            if (elev >= minElevRad && elev <= maxElevRad) {
              bestLowDistSq = dSq;
              lowPlaneTarget = pl;
            }
          }
          if (lowPlaneTarget) {
            const dist = Math.sqrt(bestLowDistSq);
            const shellBallistics = getShellBallistics(bot.spec, bot.shellType);
            const leadT = Math.min(1.1, (dist / shellBallistics.muzzleSpeed) * 0.78);
            aiAaLeadTmp.copy(lowPlaneTarget.position).addScaledVector(lowPlaneTarget.velocity, leadT);
            aiAaLeadTmp.y += 0.5 * 1.5 * leadT * leadT;
            bot.aimTurretAtWorldPoint(dt, aiAaLeadTmp);
            if (bot.reloadLeft <= 0 && !bot.barrelDamaged && bot.ammoCount > 0) {
              const { origin, direction } = bot.getMuzzleWorld();
              aiAaDirTmp.copy(aiAaLeadTmp).sub(origin).normalize();
              if (direction.dot(aiAaDirTmp) > 0.992 && bot.consumeShell()) {
                bot.reloadLeft = bot.spec.reloadSeconds;
                bot.triggerRecoil(0.9);
                emitTankShot(bot, origin, direction, shellBallistics.muzzleSpeed, shellBallistics.damage, false, bot.shellType);
                const sp = getSpatialAudio(origin);
                sound.playFire(bot.spec.id, sp.distance, sp.pan);
                firedCannonAtPlane = true;
              }
            }
          }
        }

        if (!firedCannonAtPlane && cmd.fire && bot.alive && bot.reloadLeft <= 0 && !bot.barrelDamaged && bot.ammoCount > 0) {
          const { origin, direction } = bot.getMuzzleWorld();
          if (bot.consumeShell()) {
            const shellType = bot.shellType;
            const ballistics = getShellBallistics(bot.spec, shellType);
            bot.reloadLeft = bot.spec.reloadSeconds;
            bot.triggerRecoil(0.9);
            emitTankShot(bot, origin, direction, ballistics.muzzleSpeed, ballistics.damage, false, shellType);
            const sp = getSpatialAudio(origin);
            sound.playFire(bot.spec.id, sp.distance, sp.pan);
          }
        }

        // AI Anti-Air Machine Gun: balanced WW2 flak-style tracers with moderate lead, spread & burst pauses
        if (bot.alive && (planes.length > 0 || bomberRuns.length > 0)) {
          const maxAaRange = bot.hasRoofMachineGun ? 215 : 145;
          const maxAaRangeSq = maxAaRange * maxAaRange;
          const botY = getTerrainHeight(bot.pose.x, bot.pose.z) + 1.1;
          let bestAirPos: THREE.Vector3 | null = null;
          let bestAirVel: THREE.Vector3 | null = null;
          let bestDistSq = maxAaRangeSq;

          for (let pIdx = 0; pIdx < planes.length; pIdx++) {
            const pl = planes[pIdx];
            if (!pl.alive || pl.faction === bot.faction) continue;
            const dx = pl.position.x - bot.pose.x;
            const dy = pl.position.y - botY;
            const dz = pl.position.z - bot.pose.z;
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestDistSq && dy > 2) {
              bestDistSq = dSq;
              bestAirPos = pl.position;
              bestAirVel = pl.velocity;
            }
          }
          for (let rIdx = 0; rIdx < bomberRuns.length; rIdx++) {
            const r = bomberRuns[rIdx];
            if (!r.alive || r.faction === bot.faction) continue;
            const bx = r.targetX + r.dirX * r.planeS;
            const by = r.baseY + BOMBER_ALTITUDE;
            const bz = r.targetZ + r.dirZ * r.planeS;
            const dx = bx - bot.pose.x;
            const dy = by - botY;
            const dz = bz - bot.pose.z;
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestAirPos = new THREE.Vector3(bx, by, bz);
              bestAirVel = new THREE.Vector3(r.dirX * BOMBER_SPEED, 0, r.dirZ * BOMBER_SPEED);
            }
          }

          if (bestAirPos && bestAirVel) {
            const dist = Math.sqrt(bestDistSq);
            // Balanced lead (0.68x) + moderate drift so flying straight at tanks is risky, evading works well
            const tFlight = Math.min(1.4, (dist / COAX_MUZZLE_SPEED) * 0.68);
            const driftT = matchElapsedSeconds * 1.1 + botIdx * 2.1;
            aiAaLeadTmp
              .copy(bestAirPos)
              .addScaledVector(bestAirVel, tFlight);
            aiAaLeadTmp.x += Math.sin(driftT) * 3.8;
            aiAaLeadTmp.y += Math.cos(driftT * 0.8) * 2.6 + 0.35 * 0.675 * tFlight * tFlight;
            aiAaLeadTmp.z += Math.cos(driftT * 1.3) * 3.8;

            bot.aimMachineGunAtWorldPoint(dt, aiAaLeadTmp, 'coax');
            let aaState = aiAaCooldowns.get(bot.id);
            if (!aaState) {
              aaState = { cd: 0.7 + Math.random() * 1.0, burstLeft: 0 };
              aiAaCooldowns.set(bot.id, aaState);
            }
            aaState.cd = Math.max(0, aaState.cd - dt);

            if (aaState.cd <= 0) {
              const mgAim = bot.getMachineGunMuzzleWorld(aiAaLeadTmp, 'coax');
              aiAaDirTmp.copy(aiAaLeadTmp).sub(mgAim.origin).normalize();
              if (mgAim.withinArc && mgAim.direction.dot(aiAaDirTmp) > 0.955) {
                if (aaState.burstLeft <= 0) {
                  aaState.burstLeft = 4 + Math.floor(Math.random() * 3); // 4-6 round burst
                }
                const spread = bot.hasRoofMachineGun ? 0.052 : 0.068;
                const fireDir = mgAim.direction.clone();
                fireDir.x += (Math.random() - 0.5) * spread;
                fireDir.y += (Math.random() - 0.5) * spread;
                fireDir.z += (Math.random() - 0.5) * spread;
                fireDir.normalize();
                const aaDmg = bot.spec.id === 'is2' ? 10 : 7;
                emitTankShot(bot, mgAim.origin, fireDir, COAX_MUZZLE_SPEED, aaDmg, true, 'ap');
                aaState.burstLeft -= 1;
                aaState.cd = aaState.burstLeft > 0
                  ? (bot.hasRoofMachineGun ? 0.16 : 0.21)
                  : (1.5 + Math.random() * 1.1);
                const sp = getSpatialAudio(mgAim.origin);
                sound.playRemotePlaneGun('mg', sp.distance, sp.pan);
              }
            }
          } else {
            bot.aimMachineGunAtWorldPoint(dt, null, 'coax');
          }
        }
      }

      // 2a. Ammo crate auto-resupply (refill shells up to 30 + replenish smoke)
      for (const tank of tanks) {
        if (!tank.alive) continue;
        if (findNearbyAmmoCrate(tank.pose.x, tank.pose.z, tank.faction, extraAmmoCrates)) {
          const { ammoAdded, smokeRestored } = tank.resupplyFromCrate(dt);
          if (tank === player && (ammoAdded > 0 || smokeRestored)) {
            sound.playReload();
          }
        }
      }

      // 2b. Wreck hull collisions (blocking + pushable heavy wrecks)
      wrecks.resolveTankCollisions(tanks, dt, battlefield.queryColliders);

      // 3. Projectiles & Hit detection
      shots.update(
        dt,
        tanks,
        queryCollidersWithWrecks,
        (hit) => {
          const attacker = tanks.find((t) => t.id === hit.attackerId);
          if (hit.damage > 0) {
            if (attacker) {
              let contributors = damageContributors.get(hit.victim.id);
              if (!contributors) {
                contributors = new Set();
                damageContributors.set(hit.victim.id, contributors);
              }
              contributors.add(attacker);
            }
            if (hit.attackerId === player?.id || (localInfantry !== undefined && hit.attackerId === localInfantry.id)) {
              playerDamageDealt += hit.damage;
            }
          }
          if (hit.killed) {
            if (attacker) attacker.kills++;
            recordPlayerArtilleryKill(attacker?.id);
            hit.victim.deaths++;
            const contributors = damageContributors.get(hit.victim.id);
            if (contributors) {
              for (const helper of contributors) {
                if (helper !== attacker) helper.assists++;
              }
              damageContributors.delete(hit.victim.id);
            }
            wrecks.spawn(hit.victim);
            if (hit.victim.occupiedBy) {
              const driver = infantryList.find((inf) => inf.id === hit.victim.occupiedBy || inf.inVehicleId === hit.victim.id);
              if (driver) {
                driver.alive = false;
                driver.inVehicleId = null;
                driver.respawnTimer = RESPAWN_SECONDS;
                driver.deaths++;
                driver.root.visible = false;
              }
            }
            const hasHumanOwner = infantryList.some((inf) => inf.assignedTankId === hit.victim.id);
            hit.victim.occupiedBy = INFANTRY_ENABLED ? (hasHumanOwner ? null : 'ai') : (hit.victim.isHuman ? 'player' : 'ai');

            killfeed.unshift({
              id: killSeq++,
              killer: attacker?.name ?? hit.attackerFaction,
              victim: hit.victim.name,
              killerFaction: hit.attackerFaction,
            });
            if (killfeed.length > 4) killfeed.pop();
          }
          if (networkRole === 'host') {
            onHostHitEvent?.({
              type: 'hit_event',
              attackerId: hit.attackerId,
              attackerFaction: hit.attackerFaction,
              attackerName: attacker?.name ?? hit.attackerFaction,
              victimId: hit.victim.id,
              victimName: hit.victim.name,
              killed: hit.killed,
              damage: hit.damage,
              zone: hit.zone,
              ix: hit.impactPoint.x,
              iy: hit.impactPoint.y,
              iz: hit.impactPoint.z,
              isTracer: hit.isTracer,
              trackBroken: hit.trackBroken,
            });
          }
          const involvedPlayer = hit.attackerId === player?.id || hit.victim.id === player?.id;
          const interruptsRepair = hit.damage > 0 || hit.trackBroken;
          if (hit.victim.id === player?.id && (hit.damage > 0 || hit.trackBroken || hit.zone === 'tracks')) {
            lastHitZone = hit.zone;
            lastHitTrackSide = hit.trackSide ?? null;
            lastHitSeq++;
          }
          if (interruptsRepair) {
            if (repairTotal > 0 && (hit.victim.id === player?.id || hit.victim.id === repairTargetTankId)) {
              cancelRepair();
            }
            if (hit.victim.peerId) {
              const rt = remoteRuntime.get(hit.victim.peerId);
              if (rt && rt.repairTotal > 0) {
                rt.repairTotal = 0;
                rt.repairRemaining = 0;
              }
            }
          }
          const sp = getSpatialAudio(hit.impactPoint);
          const soundDist = involvedPlayer ? 0 : sp.distance;
          const soundPan = hit.victim.id === player?.id ? 0 : sp.pan;
          const isLocalAttacker = hit.attackerId === player?.id
            || hit.attackerId === playerPlane?.id
            || (localInfantry !== undefined && hit.attackerId === localInfantry.id);
          if (isLocalAttacker) {
            hitSeq++;
            hitKilled = hit.killed;
            hitTargetName = hit.victim.name;
            hitZone = hit.zone;
            if (interruptsRepair || hit.zone === 'tracks') {
              targetCamTankId = hit.victim.id;
              targetCamSeq++;
              targetCamRemaining = TARGET_CAM_DURATION;
              targetCamLastDamage = hit.damage;
              targetCamLastZone = hit.zone;
              targetCamLastTrackSide = hit.trackSide ?? null;
              targetCamKilled = hit.killed;
            }
            if (interruptsRepair) {
              activePopups.push({
                id: popupSeq++,
                worldPos: hit.impactPoint.clone().add(new THREE.Vector3(0, 0.9, 0)),
                amount: hit.damage,
                zone: hit.zone,
                killed: hit.killed,
                age: 0,
              });
              if (activePopups.length > 8) activePopups.shift();
            }
          }
          if (hit.killed) {
            sound.playExplosion(involvedPlayer ? 0.72 : 0.65, hit.victim.id === player?.id ? 0 : sp.distance, soundPan);
          } else {
            const hitVol = hit.isTracer
              ? (hit.victim.id === player?.id ? 0.34 : 0.24)
              : (hit.victim.id === player?.id ? 0.56 : 0.45);
            sound.playHit(hitVol, hit.isTracer, soundDist, soundPan);
          }
        },
        (pos, isTracer, _shellType, impactScale) => {
          if (!isTracer && impactScale > 0) {
            craters?.spawn(pos, impactScale);
            const sp = getSpatialAudio(pos);
            if (impactScale >= 0.25) {
              sound.playGroundExplosion(sp.distance, sp.pan);
            } else {
              sound.playHit(0.18, true, sp.distance, sp.pan);
            }
          }
        },
        battlefield.testSoftObstacleSegment,
        infantryList,
        (infHit) => {
          const attacker = tanks.find((t) => t.id === infHit.attackerId);
          if (infHit.killed) {
            if (attacker) attacker.kills++;
            recordPlayerArtilleryKill(attacker?.id);

            killfeed.unshift({
              id: killSeq++,
              killer: attacker?.name ?? infHit.attackerFaction,
              victim: infHit.victim.name,
              killerFaction: infHit.attackerFaction,
            });
            if (killfeed.length > 4) killfeed.pop();
          }
          const sp = getSpatialAudio(infHit.impactPoint);
          const isLocalVictim = infHit.victim === localInfantry;
          sound.playInfantryHit(isLocalVictim ? 0 : sp.distance, isLocalVictim ? 0 : sp.pan);
        },
        planes,
        (planeHit) => {
          const attackerTank = tanks.find((t) => t.id === planeHit.attackerId);
          const attackerPlane = planes.find((p) => p.id === planeHit.attackerId);
          const isLocalAttacker = planeHit.attackerId === player?.id || planeHit.attackerId === playerPlane?.id;
          if (isLocalAttacker) {
            playerDamageDealt += planeHit.damage;
            hitSeq++;
            hitKilled = planeHit.killed;
            hitTargetName = planeHit.victim.driverName;
            hitZone = 'engine';
            activePopups.push({
              id: popupSeq++,
              worldPos: planeHit.impactPoint.clone().add(new THREE.Vector3(0, 0.9, 0)),
              amount: planeHit.damage,
              zone: 'engine',
              killed: planeHit.killed,
              age: 0,
            });
            if (activePopups.length > 8) activePopups.shift();
          }
          if (planeHit.killed) {
            if (attackerTank) attackerTank.kills++;
            if (attackerPlane) attackerPlane.kills++;
            recordPlayerArtilleryKill(isLocalAttacker ? player?.id : attackerTank?.id);
            if (planeHit.victim === playerPlane) {
              playerDeathElapsed = 0;
              planeRespawnTimer = PLANE_RESPAWN_SECONDS;
              sound.setPlaneGunFiring(null);
              sound.updatePlaneEngine(false, 0, 0);
            }
            const vicTpl = planeTemplates[planeHit.victim.spec.id];
            if (vicTpl) {
              wrecks.spawnPlaneWreck(
                vicTpl.scene,
                planeHit.victim.position,
                planeHit.victim.quaternion,
                planeHit.victim.velocity,
                planeHit.victim.spec.scale,
                1.0,
                (crashPos) => {
                  craters?.spawn(crashPos, 1.15);
                  const csp = getSpatialAudio(crashPos);
                  sound.playExplosion(0.75, csp.distance, csp.pan);
                },
              );
            }
            killfeed.unshift({
              id: killSeq++,
              killer: attackerPlane?.driverName ?? attackerTank?.name ?? planeHit.attackerFaction,
              victim: planeHit.victim.driverName,
              killerFaction: planeHit.attackerFaction,
            });
            if (killfeed.length > 4) killfeed.pop();
          }
          const sp = getSpatialAudio(planeHit.impactPoint);
          if (planeHit.killed) {
            sound.playExplosion(0.78, planeHit.victim === playerPlane ? 0 : sp.distance, sp.pan);
          } else {
            sound.playHit(0.36, planeHit.isTracer, planeHit.victim === playerPlane ? 0 : sp.distance, sp.pan);
          }
        },
        bomberRuns.filter((r) => r.alive).map((r): ShootableAirTarget => ({
          id: `bomber-${r.callerTankId}`,
          label: 'TU-2 BOMBER',
          faction: r.faction,
          alive: r.alive,
          position: new THREE.Vector3(r.targetX + r.dirX * r.planeS, r.baseY + BOMBER_ALTITUDE, r.targetZ + r.dirZ * r.planeS),
          hitRadius: 5.5,
          applyDamage(amount: number) {
            r.hp = Math.max(0, r.hp - amount);
            if (r.hp <= 0) {
              r.alive = false;
              r.scheduledBombs.length = 0;
              return true;
            }
            return false;
          },
        })),
        (airHit) => {
          const isLocalAttacker = airHit.attackerId === player?.id || airHit.attackerId === playerPlane?.id;
          if (isLocalAttacker) {
            playerDamageDealt += airHit.damage;
            hitSeq++;
            hitKilled = airHit.killed;
            hitTargetName = airHit.target.label;
            hitZone = 'engine';
            activePopups.push({
              id: popupSeq++,
              worldPos: airHit.impactPoint.clone().add(new THREE.Vector3(0, 1.2, 0)),
              amount: airHit.damage,
              zone: 'engine',
              killed: airHit.killed,
              age: 0,
            });
            if (activePopups.length > 8) activePopups.shift();
          }
          if (airHit.killed) {
            const attackerTank = tanks.find((t) => t.id === airHit.attackerId);
            const attackerPlane = planes.find((p) => p.id === airHit.attackerId);
            if (attackerTank) attackerTank.kills++;
            if (attackerPlane) attackerPlane.kills++;
            if (bomberTemplate) {
              const run = bomberRuns.find((r) => `bomber-${r.callerTankId}` === airHit.target.id);
              const q = new THREE.Quaternion().setFromAxisAngle(worldUpVec, run ? Math.atan2(run.dirX, run.dirZ) : 0);
              const vel = run ? new THREE.Vector3(run.dirX * BOMBER_SPEED * 0.85, -2.5, run.dirZ * BOMBER_SPEED * 0.85) : new THREE.Vector3();
              wrecks.spawnPlaneWreck(
                bomberTemplate,
                airHit.target.position,
                q,
                vel,
                0.5,
                1.45,
                (crashPos) => {
                  craters?.spawn(crashPos, 1.45);
                  const csp = getSpatialAudio(crashPos);
                  sound.playExplosion(0.88, csp.distance, csp.pan);
                },
              );
            }
            killfeed.unshift({
              id: killSeq++,
              killer: attackerPlane?.driverName ?? attackerTank?.name ?? airHit.attackerFaction,
              victim: airHit.target.label,
              killerFaction: airHit.attackerFaction,
            });
            if (killfeed.length > 4) killfeed.pop();
            const sp = getSpatialAudio(airHit.impactPoint);
            sound.playExplosion(0.88, sp.distance, sp.pan);
          } else {
            const sp = getSpatialAudio(airHit.impactPoint);
            sound.playHit(0.38, false, sp.distance, sp.pan);
          }
        },
      );

      // 4. Domination capture zones and score (paused in debug mode)
      if (mapMode !== 'debug') {
        const capUnits = [
          ...tanks.filter((t) => t.occupiedBy !== null).map((t) => ({ x: t.pose.x, z: t.pose.z, faction: t.faction, alive: t.alive })),
          ...infantryList.filter((inf) => inf.inVehicleId === null).map((inf) => ({ x: inf.pose.x, z: inf.pose.z, faction: inf.faction, alive: inf.alive })),
        ];
        domination.update(dt, capUnits);
      }
    } else {
      sound.setCoaxFiring(false);
      sound.setPlaneGunFiring(null);
      sound.updatePlaneEngine(false, 0, 0);
      sound.updateRemotePlaneEngine(999, 0, 0);
      sound.updateTurret(0);
      sound.updateEngine(0);
      frameCamera(1, 0);
      camera.updateMatrixWorld();
    }

    wrecks.update(dt, camera);
    smoke.update(dt, tanks, true, camera);
    updateArtillery(dt);
    for (let i = activePopups.length - 1; i >= 0; i--) {
      const p = activePopups[i];
      p.age += dt;
      p.worldPos.y += dt * 0.45;
      if (p.age >= DAMAGE_POPUP_DURATION) {
        activePopups.splice(i, 1);
      }
    }
    if (targetCamRemaining > 0) {
      targetCamRemaining = Math.max(0, targetCamRemaining - dt);
      if (targetCamRemaining === 0) targetCamTankId = null;
    }
    battlefield.update(now * 0.001, dt, tanks, camera.position, zoomed, isAiming() ? 1 : graphics.foliageLodScale);
    renderFrame(now);

    if (networkRole === 'host' && dt > 0) {
      worldStateTimer += dt;
      if (worldStateTimer >= 1 / 15) {
        worldStateTimer = Math.min(1 / 15, worldStateTimer - 1 / 15);
        const ackInputSeqs: Record<string, number> = {};
        for (const [peerId, rt] of remoteRuntime.entries()) {
          if (rt.lastInputSeq > 0) ackInputSeqs[peerId] = rt.lastInputSeq;
        }
        onHostWorldState?.({
          type: 'world_state',
          seq: ++worldSeq,
          ackInputSeqs,
          tanks: tanks.map((t) => t.exportSnapshot()),
          infantry: infantryList.map((inf) => inf.exportSnapshot(false)),
          planes: planes.map((p) => p.exportSnapshot()),
          domination: domination.snapshot(),
        });
      }
    }

    hudTimer += dt;
    if (hudTimer >= 0.05) {
      hudTimer = 0;
      if (player.alive && onMatchUpdate) updateBarrelReadout();
      emitHud();
    }
  });

  async function loadModel(url: string): Promise<GLTF> {
    return loadCachedGltf(url, controller.signal, renderer, graphics.roadAnisotropy);
  }

  const nextFrame = () => new Promise<void>((resolve) => {
    setTimeout(() => requestAnimationFrame(() => resolve()), 0);
  });

  async function initMatch() {
    onLoadProgress?.(6, 'Preparing renderer...');
    await nextFrame();
    if (controller.signal.aborted) return;

    onLoadProgress?.(14, 'Building terrain & foliage...');
    await nextFrame();
    if (controller.signal.aborted) return;

    battlefield = buildBattlefield(
      scene,
      controller.signal,
      occlusion,
      (key, dx, dz) => {
        if (networkRole === 'host') {
          onHostTreeKnock?.({ type: 'tree_knock', key, dx, dz });
        }
      },
      renderer,
      graphics.roadAnisotropy,
    );
    const initialSss = shaderPipeline.getSssParams();
    battlefield.setShaderLighting(shaderPipeline.getSunDir(), initialSss.color, initialSss.strength);
    craters = createShellCraters(scene, battlefield.terrainMesh, (cx, cz, radius) => {
      battlefield?.onCraterBlast(cx, cz, radius);
    });
    updateRoadAnisotropy();

    const totalModels = INFANTRY_ENABLED ? 15 : 10;
    onLoadProgress?.(28, `Loading vehicles & buildings (0/${totalModels})...`);
    await nextFrame();
    if (controller.signal.aborted) return;

    const base = import.meta.env.BASE_URL;
    let loadedModels = 0;
    const trackLoad = async (url: string) => {
      const gltf = await loadModel(url);
      loadedModels++;
      if (!controller.signal.aborted) {
        onLoadProgress?.(28 + Math.round((loadedModels / totalModels) * 50), `Loading 3D assets (${loadedModels}/${totalModels})...`);
      }
      return gltf;
    };

    const [t34Gltf, is2Gltf, bt7Gltf, kv2Gltf, pz4hGltf, tigerGltf, pumaGltf, ruralGltf, ammoCrateGltf, tu2Gltf, bf109Gltf, la11Gltf] = await Promise.all([
      trackLoad(`${base}${TANK_SPECS.t34.url}`),
      trackLoad(`${base}${TANK_SPECS.is2.url}`),
      trackLoad(`${base}${TANK_SPECS.bt7.url}`),
      trackLoad(`${base}${TANK_SPECS.kv2.url}`),
      trackLoad(`${base}${TANK_SPECS.pz4h.url}`),
      trackLoad(`${base}${TANK_SPECS.tiger1.url}`),
      trackLoad(`${base}${TANK_SPECS.puma.url}`),
      trackLoad(`${base}assets/compact-field/rural-buildings.glb`),
      trackLoad(`${base}assets/compact-field/ammo-crate.glb`),
      trackLoad(`${base}assets/compact-field/tu2.glb`),
      trackLoad(`${base}${PLANE_SPECS.bf109k4.url}`),
      trackLoad(`${base}${PLANE_SPECS.la11.url}`),
    ]);
    planeTemplates.bf109k4 = bf109Gltf;
    planeTemplates.la11 = la11Gltf;
    {
      const innerNode = tu2Gltf.scene.getObjectByName('tu2.WRL.cleaner.materialmerger.gles')
        ?? tu2Gltf.scene.children[0]?.children[0]
        ?? tu2Gltf.scene;
      const rawTu2 = innerNode.clone(true);
      rawTu2.position.set(0, 0, 0);
      rawTu2.rotation.set(0, 0, 0);
      rawTu2.quaternion.identity();
      rawTu2.scale.set(1, 1, 1);
      rawTu2.matrixAutoUpdate = true;
      rawTu2.updateMatrix();
      rawTu2.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
        }
      });
      // Rig left & right engine propeller hubs (blades + nose spinners) so they spin around local Z
      rawTu2.updateMatrixWorld(true);
      const rigPropeller = (name: string, x: number, y: number, z: number, partNames: readonly string[]) => {
        const hub = new THREE.Group();
        hub.name = name;
        hub.position.set(x, y, z);
        rawTu2.add(hub);
        hub.updateMatrixWorld(true);
        for (const partName of partNames) {
          const part = rawTu2.getObjectByName(partName);
          if (part) hub.attach(part);
        }
      };
      rigPropeller('Propeller_L', -2.70278, -0.0159785, 3.67337, ['Line87', 'Line86', 'Line85', 'Cone05', 'Cone03']);
      rigPropeller('Propeller_R', 2.70278, -0.0159785, 3.67337, ['Line30', 'Line29', 'Line05_0', 'Cone01', 'Cone02']);
      bomberTemplate = rawTu2;
    }
    if (INFANTRY_ENABLED) {
      const [azusaGltf, koharuGltf, ak47Gltf, m4a1Gltf, at4Gltf] = await Promise.all([
        trackLoad(`${base}${INFANTRY_SPECS.azusa.url}`),
        trackLoad(`${base}${INFANTRY_SPECS.koharu.url}`),
        trackLoad(`${base}${INFANTRY_WEAPON_URLS.ak47}`),
        trackLoad(`${base}${INFANTRY_WEAPON_URLS.m4a1}`),
        trackLoad(`${base}${INFANTRY_WEAPON_URLS.at4}`),
      ]);
      infantryTemplates = { azusa: azusaGltf, koharu: koharuGltf };
      weaponTemplates = { ak47: ak47Gltf, m4a1: m4a1Gltf, at4: at4Gltf };
    }
    if (controller.signal.aborted) return;

    battlefield.setRuralBuildings(ruralGltf.scene.clone(true));
    battlefield.setAmmoCrates(ammoCrateGltf.scene, extraAmmoCrates);
    onLoadProgress?.(82, INFANTRY_ENABLED ? 'Deploying tanks & infantry...' : 'Deploying armored units...');
    await nextFrame();
    if (controller.signal.aborted) return;

    const templates: Record<TankId, GLTF> = { t34: t34Gltf, is2: is2Gltf, bt7: bt7Gltf, kv2: kv2Gltf, pz4h: pz4hGltf, tiger1: tigerGltf, puma: pumaGltf };
    tankTemplates = templates;
    wrecks.setTemplates(templates);

    if (mapMode === 'debug') {
      const playerSpec = TANK_SPECS[playerTankId];
      const enemyFaction: Faction = faction === 'soviet' ? 'germany' : 'soviet';
      const enemySpec = enemyFaction === 'soviet' ? TANK_SPECS.is2 : TANK_SPECS.tiger1;

      const playerActor = new TankActor(
        `${faction}-debug-player`,
        `You (${playerSpec.label})`,
        playerSpec,
        templates[playerSpec.id],
        true,
        0,
      );
      playerActor.occupiedBy = INFANTRY_ENABLED ? null : 'player';
      playerActor.setCustomSpawn(-14, -10, Math.PI);
      tanks.push(playerActor);
      scene.add(playerActor.root);
      player = playerActor;

      if (INFANTRY_ENABLED && infantryTemplates) {
        const infSpecId: InfantryId = faction === 'soviet' ? 'azusa' : 'koharu';
        const playerInf = new InfantryActor(
          `${faction}-debug-infantry`,
          `You (${INFANTRY_SPECS[infSpecId].label})`,
          INFANTRY_SPECS[infSpecId],
          infantryTemplates[infSpecId],
          true,
          0,
          playerActor.id,
          null,
          weaponTemplates ?? undefined,
        );
        playerInf.setCustomSpawn(-14, -10, Math.PI);
        infantryList.push(playerInf);
        scene.add(playerInf.root);
        localInfantry = playerInf;
      }

      const targets: ReadonlyArray<{ id: string; label: string; x: number; z: number; yaw: number; spec: typeof enemySpec }> = [
        { id: 'debug-target-front', label: `${enemySpec.label} (Front)`, x: 12, z: -10, yaw: 0, spec: enemySpec },
        { id: 'debug-target-side', label: `${enemySpec.label} (Side)`, x: 18, z: -2, yaw: -Math.PI / 2, spec: enemySpec },
        { id: 'debug-target-rear', label: `${enemySpec.label} (Rear)`, x: 18, z: -18, yaw: Math.PI, spec: enemySpec },
        { id: 'debug-ally-static', label: `${playerSpec.label} (Ally)`, x: -20, z: -18, yaw: Math.PI, spec: playerSpec },
      ];
      targets.forEach((target, idx) => {
        const actor = new TankActor(
          target.id,
          target.label,
          target.spec,
          templates[target.spec.id],
          false,
          idx,
        );
        actor.setCustomSpawn(target.x, target.z, target.yaw);
        tanks.push(actor);
        scene.add(actor.root);
      });
    } else if (networkRole === 'offline') {
      // Single Player: configurable teamSize (5v5, 6v6, 12v12, 24v24), planes take 1/5 quota, rest are tanks
      const planeQuota = getPlaneQuotaForTeamSize(teamSize);
      const tanksPerTeam = Math.max(1, teamSize - planeQuota);
      const sovietPool: readonly TankId[] = ['t34', 'kv2', 'is2', 'bt7'];
      const germanyPool: readonly TankId[] = ['tiger1', 'pz4h', 'puma'];
      for (let i = 0; i < tanksPerTeam; i++) {
        const isSovietPlayer = faction === 'soviet' && i === 0;
        const sovietSpecId: TankId = isSovietPlayer
          ? playerTankId
          : sovietPool[i % sovietPool.length];
        const sovietSpec = TANK_SPECS[sovietSpecId];
        const sovietActor = new TankActor(
          `soviet-${i}`,
          isSovietPlayer ? `You (${sovietSpec.label})` : `${sovietSpec.label} #${i + 1}`,
          sovietSpec,
          templates[sovietSpecId],
          isSovietPlayer,
          i,
        );
        tanks.push(sovietActor);
        scene.add(sovietActor.root);
        if (isSovietPlayer) {
          sovietActor.occupiedBy = INFANTRY_ENABLED ? null : 'player';
          player = sovietActor;
          if (INFANTRY_ENABLED && infantryTemplates) {
            const playerInf = new InfantryActor(
              'soviet-inf-0',
              'You (Azusa)',
              INFANTRY_SPECS.azusa,
              infantryTemplates.azusa,
              true,
              i,
              sovietActor.id,
              null,
              weaponTemplates ?? undefined,
            );
            infantryList.push(playerInf);
            scene.add(playerInf.root);
            localInfantry = playerInf;
          }
        }

        const isGermanyPlayer = faction === 'germany' && i === 0;
        const germanySpecId: TankId = isGermanyPlayer
          ? playerTankId
          : germanyPool[i % germanyPool.length];
        const germanySpec = TANK_SPECS[germanySpecId];
        const germanyActor = new TankActor(
          `germany-${i}`,
          isGermanyPlayer ? `You (${germanySpec.label})` : `${germanySpec.label} #${i + 1}`,
          germanySpec,
          templates[germanySpecId],
          isGermanyPlayer,
          i,
        );
        tanks.push(germanyActor);
        scene.add(germanyActor.root);
        if (isGermanyPlayer) {
          germanyActor.occupiedBy = INFANTRY_ENABLED ? null : 'player';
          player = germanyActor;
          if (INFANTRY_ENABLED && infantryTemplates) {
            const playerInf = new InfantryActor(
              'germany-inf-0',
              'You (Koharu)',
              INFANTRY_SPECS.koharu,
              infantryTemplates.koharu,
              true,
              i,
              germanyActor.id,
              null,
              weaponTemplates ?? undefined,
            );
            infantryList.push(playerInf);
            scene.add(playerInf.root);
            localInfantry = playerInf;
          }
        }
      }
    } else {
      // Multiplayer (5v5, 6v6, 12v12, 24v24): planes take 1/5 quota, remaining slots are tanks
      const mpPlaneQuota = getPlaneQuotaForTeamSize(teamSize);
      const sovietSlotCount = slots.filter((s) => s.faction === 'soviet').length;
      const germanySlotCount = slots.filter((s) => s.faction === 'germany').length;
      const mpTanksPerTeam = Math.max(1, sovietSlotCount || germanySlotCount || (teamSize - mpPlaneQuota));
      for (let i = 0; i < mpTanksPerTeam; i++) {
        const sovietSpecId = slots.find((slot) => slot.tankId === 'soviet-' + i)?.specId ?? getBattleTankId('soviet', i);
        const sovietSpec = TANK_SPECS[sovietSpecId];
        const sovietActor = new TankActor(
          `soviet-${i}`,
          `${sovietSpec.label} Bot #${i + 1}`,
          sovietSpec,
          templates[sovietSpecId],
          false,
          i,
        );
        tanks.push(sovietActor);
        scene.add(sovietActor.root);

        const germanySpecId = slots.find((slot) => slot.tankId === 'germany-' + i)?.specId ?? getBattleTankId('germany', i);
        const germanySpec = TANK_SPECS[germanySpecId];
        const germanyActor = new TankActor(
          `germany-${i}`,
          `${germanySpec.label} Bot #${i + 1}`,
          germanySpec,
          templates[germanySpecId],
          false,
          i,
        );
        tanks.push(germanyActor);
        scene.add(germanyActor.root);
      }

      if (slots.length === 0) {
        const defaultSlots: BattleSlot[] = [];
        for (let i = 0; i < mpTanksPerTeam; i++) {
          defaultSlots.push({
            slotIndex: i,
            tankId: `soviet-${i}`,
            faction: 'soviet',
            controller: 'ai',
            peerId: null,
            specId: getBattleTankId('soviet', i),
            name: TANK_SPECS[getBattleTankId('soviet', i)].label + ' Bot #' + (i + 1),
            ping: 0,
          });
        }
        for (let i = 0; i < mpTanksPerTeam; i++) {
          defaultSlots.push({
            slotIndex: i,
            tankId: `germany-${i}`,
            faction: 'germany',
            controller: 'ai',
            peerId: null,
            specId: getBattleTankId('germany', i),
            name: TANK_SPECS[getBattleTankId('germany', i)].label + ' Bot #' + (i + 1),
            ping: 0,
          });
        }
        slots = defaultSlots;
      }

      syncTankControllersFromSlots();
      if (networkRole === 'host') {
        for (const slot of slots) {
          if (slot.controller === 'human' && slot.peerId) {
            ensureHumanInfantryForSlot(slot);
          }
        }
      }
      if (!player) {
        player = tanks.find((t) => t.faction === faction) ?? tanks[0];
      }
    }

    onLoadProgress?.(94, 'Synchronizing battlefield...');
    await nextFrame();
    if (controller.signal.aborted) return;

    resetMatch();
    syncMarkerVisibility();
    if (networkRole === 'client' && pendingFullSync) {
      applyFullSyncInternal(pendingFullSync, true);
      pendingFullSync = null;
    }
    sound.unlock();
    onLoadProgress?.(100, 'Ready for deployment');
    await nextFrame();
    if (controller.signal.aborted) return;
    matchReady = true;
    onStatus('ready');
  }

  function applyFullSyncInternal(packet: FullSyncPacket, resetCameraYaw: boolean) {
    const roundChanged = networkRound !== packet.round;
    networkRound = packet.round;
    lastAppliedWorldSeq = Math.max(lastAppliedWorldSeq, packet.seq);
    clientLossTracker.reset();
    predictedHistory.length = 0;
    reconOffsetX = 0;
    reconOffsetZ = 0;
    reconOffsetYaw = 0;
    slots = packet.slots.map((s) => ({ ...s }));
    syncTankControllersFromSlots();
    if (roundChanged) resetMatch();
    if (packet.self) {
      clientInputSeq = Math.max(clientInputSeq, packet.self.ack);
      clientFireSeq = Math.max(clientFireSeq, packet.self.fireSeq);
      clientRepairSeq = Math.max(clientRepairSeq, packet.self.repairSeq);
      clientSmokeSeq = Math.max(clientSmokeSeq, packet.self.smokeSeq ?? 0);
      clientSwitchAmmoSeq = Math.max(clientSwitchAmmoSeq, packet.self.switchAmmoSeq ?? 0);
      clientEnterExitSeq = Math.max(clientEnterExitSeq, packet.self.enterExitSeq ?? 0);
      fuelLevel = packet.self.fuel;
    }

    for (const tSnap of packet.tanks) {
      const tank = tanks.find((t) => t.id === tSnap.id);
      if (tank) {
        if (playerInPlane && tank === player) {
          tank.alive = false;
          tank.root.visible = false;
        } else {
          tank.applyNetworkSnapshot(tSnap, true);
        }
      }
    }
    if (packet.infantry) {
      syncInfantryFromSnapshots(packet.infantry);
    }
    if (packet.planes) {
      syncPlanesFromSnapshots(packet.planes, true);
    }
    if (playerInPlane && playerPlane && playerPlane.alive && networkRole === 'client') {
      flushClientInput(true);
    }

    domination.applySnapshot(packet.domination);
    wrecks.importWrecks(packet.wrecks);
    if (roundChanged) craters?.reset();
    if (!roundChanged) battlefield?.resetTrees();
    battlefield?.applyKnockedPlantKeys(packet.knockedPlants);

    killfeed.length = 0;
    for (const k of packet.killfeed) {
      killfeed.push({ ...k });
    }

    if (resetCameraYaw && player) {
      targetAimYaw = player.faction === 'soviet' ? Math.PI : 0;
      targetAimPitch = -0.04;
      aimYaw = targetAimYaw;
      aimPitch = targetAimPitch;
      frameCamera(1, 0);
    }
    emitHud();
  }

  void initMatch().catch((error: unknown) => {
    if (controller.signal.aborted) return;
    console.error(error);
    onStatus('model-error');
  });

  function updateRoadAnisotropy() {
    const aniso = Math.min(graphics.roadAnisotropy, renderer.capabilities.getMaxAnisotropy() || 1);
    battlefield?.setRoadAnisotropy(aniso);
    optimizeObjectTextures(scene, renderer, aniso);
  }

  return {
    reset: resetMatch,
    getCombatMode: () => playerInPlane ? 'plane' as const : isPlayerInTank() ? 'tank' as const : 'infantry' as const,
    setNextSpawnVehicle(vehicleId: SelectableVehicleId) {
      if (!player) return;
      const myFaction = localInfantry?.faction ?? player.faction;
      const targetFaction = isPlaneId(vehicleId) ? PLANE_SPECS[vehicleId].faction : TANK_SPECS[vehicleId].faction;
      if (targetFaction !== myFaction) return;
      nextSpawnVehicle = vehicleId;
      emitHud();
    },
    setGraphicsQuality(next: GraphicsQuality) {
      if (next === quality) return;
      quality = next;
      graphics = GRAPHICS_PRESETS[next];
      renderBudget = createRenderBudget(graphics.scales);
      occlusion.setEnabled(graphics.occlusion);
      wrecks.setSparkCount(graphics.wreckSparks);
      updateRoadAnisotropy();

      const shadowSize = Math.min(graphics.shadowSize, renderer.capabilities.maxTextureSize);
      if (sun.shadow.mapSize.x !== shadowSize) {
        sun.shadow.dispose();
        sun.shadow.map = null;
        sun.shadow.mapPass = null;
        sun.shadow.mapSize.setScalar(shadowSize);
        updateSunShadowBias();
      }
      renderer.shadowMap.autoUpdate = graphics.shadowInterval === 0;

      const now = performance.now();
      battlefield?.update(now * 0.001, 0, undefined, camera.position, zoomed, isAiming() ? 1 : graphics.foliageLodScale);
      if (resizeDrawingBuffer()) renderScene(true, now);
    },
    setShaderPreset(next: ShaderPreset) {
      shaderPipeline.setPreset(next);
      const now = performance.now();
      syncSun();
      renderer.shadowMap.needsUpdate = true;
      renderScene(true, now);
    },
    setFpsLimit(limit: FpsLimit) {
      frameIntervalMs = 1000 / limit;
      renderBudget.resetTiming();
      nextFrameAt = undefined;
    },
    setFreeLook(active: boolean) {
      if (active === freeLookActive) return;
      if (active) {
        freeLookYaw = targetFreeLookYaw = aimYaw;
        freeLookPitch = targetFreeLookPitch = aimPitch;
        freeLookActive = true;
      } else {
        freeLookActive = false;
      }
    },
    orbit(dx: number, dy: number) {
      if (!player || !isActive()) return;
      const cdx = THREE.MathUtils.clamp(dx, -90, 90);
      const cdy = THREE.MathUtils.clamp(dy, -90, 90);
      if (freeLookActive) {
        const flSens = 0.0044;
        targetFreeLookYaw = Math.atan2(Math.sin(targetFreeLookYaw - cdx * flSens), Math.cos(targetFreeLookYaw - cdx * flSens));
        targetFreeLookPitch = THREE.MathUtils.clamp(targetFreeLookPitch - cdy * flSens, -1.32, 1.32);
        return;
      }
      let sens: number;
      if (localInfantry && localInfantry.inVehicleId === null) {
        sens = infantryAimMode === 'ads' ? 0.0020 : infantryAimMode === 'soft' ? 0.0032 : 0.0044;
      } else {
        sens = zoomed
          ? (zoomLevel === 8 ? 0.00095 : zoomLevel === 4 ? 0.0016 : 0.0026)
          : (viewMode === '1p' ? 0.0036 : 0.0044);
      }
      targetAimYaw = Math.atan2(Math.sin(targetAimYaw - cdx * sens), Math.cos(targetAimYaw - cdx * sens));
      targetAimPitch = THREE.MathUtils.clamp(targetAimPitch - cdy * sens, getMinAimPitch(), getMaxAimPitch());
    },
    togglePerspective() {
      if (!isActive()) return viewMode;
      if (playerInPlane) {
        viewMode = viewMode === '3p' ? '1p' : '3p';
        if (zoomed) zoomed = false;
        updateFov();
        frameCamera(1, 0);
        renderScene();
        onViewChange?.(viewMode, zoomed);
        emitHud();
        return viewMode;
      }
      if (!isPlayerInTank()) {
        if (localInfantry && localInfantry.alive) {
          cancelRepair();
          localInfantry.toggleCrouch();
          if (networkRole === 'client') flushClientInput(true);
          emitHud();
        }
        return viewMode;
      }
      viewMode = viewMode === '3p' ? '1p' : '3p';
      if (zoomed) zoomed = false;
      updateFov();
      frameCamera(1, 0);
      renderScene();
      onViewChange?.(viewMode, zoomed);
      emitHud();
      return viewMode;
    },
    toggleZoom() {
      if (!isActive()) return zoomed;
      if (playerInPlane) {
        zoomed = !zoomed;
        updateFov();
        frameCamera(1, 0);
        renderScene();
        onViewChange?.(viewMode, zoomed);
        emitHud();
        return zoomed;
      }
      if (!isPlayerInTank()) {
        if (localInfantry && localInfantry.alive) {
          if (localInfantry.activeWeapon === 'at4') {
            infantryAimMode = infantryAimMode === 'noscope' ? 'soft' : infantryAimMode === 'soft' ? 'ads' : 'noscope';
          } else {
            infantryAimMode = infantryAimMode === 'noscope' ? 'soft' : 'noscope';
          }
          updateFov();
          frameCamera(1, 0);
          renderScene();
          onViewChange?.(infantryAimMode === 'ads' ? '1p' : '3p', infantryAimMode !== 'noscope');
          emitHud();
          return infantryAimMode !== 'noscope';
        }
        return false;
      }
      zoomed = !zoomed;
      updateFov();
      frameCamera(1, 0);
      renderScene();
      onViewChange?.(viewMode, zoomed);
      emitHud();
      return zoomed;
    },
    zoomStep(dir: number) {
      if (!isActive()) return zoomed;
      if (!isPlayerInTank()) {
        if (localInfantry && localInfantry.alive) {
          if (dir < 0) {
            if (infantryAimMode === 'noscope') infantryAimMode = 'soft';
            else if (infantryAimMode === 'soft' && localInfantry.activeWeapon === 'at4') infantryAimMode = 'ads';
          } else if (dir > 0) {
            if (infantryAimMode === 'ads') infantryAimMode = 'soft';
            else if (infantryAimMode === 'soft') infantryAimMode = 'noscope';
          }
          updateFov();
          frameCamera(1, 0);
          onViewChange?.(infantryAimMode === 'ads' ? '1p' : '3p', infantryAimMode !== 'noscope');
          emitHud();
          return infantryAimMode !== 'noscope';
        }
        return false;
      }
      if (!player || !player.alive) return zoomed;
      const levels: Array<2 | 4 | 8> = [2, 4, 8];
      if (!zoomed && dir < 0) {
        zoomed = true;
        zoomLevel = 2;
        updateFov();
        frameCamera(1, 0);
        onViewChange?.(viewMode, zoomed);
        emitHud();
        return true;
      }
      if (zoomed) {
        const idx = levels.indexOf(zoomLevel);
        const nextIdx = idx + (dir < 0 ? 1 : -1);
        if (nextIdx < 0) {
          zoomed = false;
          updateFov();
          frameCamera(1, 0);
          onViewChange?.(viewMode, zoomed);
          emitHud();
          return false;
        }
        zoomLevel = levels[Math.min(2, nextIdx)];
        updateFov();
        emitHud();
        return true;
      }
      return false;
    },
    setWeapon(slot: WeaponSlot) {
      if (!isActive()) return;
      if (playerInPlane && playerPlane) {
        const nextPlaneSlot: PlaneWeaponSlot = slot === 'coax' ? 'cannon' : 'mg';
        if (playerPlane.activeWeapon !== nextPlaneSlot) {
          playerPlane.activeWeapon = nextPlaneSlot;
          sound.setPlaneGunFiring(null);
          emitHud();
        }
        return;
      }
      if (!isPlayerInTank()) {
        if (localInfantry && localInfantry.alive) {
          const nextInfSlot: InfantryWeaponSlot = slot === 'coax' ? 'at4' : 'rifle';
          if (localInfantry.activeWeapon !== nextInfSlot) {
            localInfantry.setWeapon(nextInfSlot);
            if (nextInfSlot === 'rifle' && infantryAimMode === 'ads') {
              infantryAimMode = 'soft';
              updateFov();
              onViewChange?.('3p', true);
            }
            if (networkRole === 'client') flushClientInput(true);
            emitHud();
          }
        }
        return;
      }
      let resolvedSlot = slot;
      if (resolvedSlot === 'turret_mg' && !player?.hasTurretCoaxMachineGun) {
        if (player?.hasRearMachineGun) resolvedSlot = 'rear_mg';
        else return;
      }
      if (resolvedSlot === 'rear_mg' && !player?.hasRearMachineGun) {
        if (player?.hasTurretCoaxMachineGun) resolvedSlot = 'turret_mg';
        else return;
      }
      if (resolvedSlot === 'hull_mg' && !player?.hasDedicatedHullMachineGun) return;
      if (activeWeapon === resolvedSlot) return;
      activeWeapon = resolvedSlot;
      targetAimPitch = THREE.MathUtils.clamp(targetAimPitch, -0.36, getMaxAimPitch());
      aimPitch = THREE.MathUtils.clamp(aimPitch, -0.36, getMaxAimPitch());
      if (!isMachineGunSlot(resolvedSlot)) sound.setCoaxFiring(false);
      emitHud();
    },
    jumpInfantry() {
      if (!INFANTRY_ENABLED) return;
      if (!localInfantry || !localInfantry.alive || localInfantry.inVehicleId !== null || !isActive()) return;
      cancelRepair();
      localInfantry.triggerJump();
      if (networkRole === 'client') {
        clientJumpSeq++;
        flushClientInput(true);
      }
      emitHud();
    },
    toggleProne() {
      if (!INFANTRY_ENABLED) return;
      if (!localInfantry || !localInfantry.alive || localInfantry.inVehicleId !== null || !isActive()) return;
      cancelRepair();
      localInfantry.toggleProne();
      if (networkRole === 'client') flushClientInput(true);
      emitHud();
    },
    toggleEnterExitVehicle() {
      if (!INFANTRY_ENABLED) return;
      if (!localInfantry || !localInfantry.alive || !isActive()) return;
      if (domination.winner) return;

      if (localInfantry.inVehicleId !== null) {
        const tank = tanks.find((t) => t.id === localInfantry!.inVehicleId);
        if (!tank) return;
        cancelRepair();
        fireHeld = false;
        sound.setCoaxFiring(false);
        sound.updateTurret(0);
        sound.updateEngine(0);
        if (zoomed || viewMode === '1p') {
          zoomed = false;
          viewMode = '3p';
          updateFov();
          onViewChange?.(viewMode, zoomed);
        }
        const spot = findDismountSpot(tank);
        localInfantry.exitVehicle(spot.x, spot.z, tank.pose.yaw);
        tank.occupiedBy = null;
        tank.leftSpeed = 0;
        tank.rightSpeed = 0;
        sound.playVehicleToggle(false);
        if (networkRole === 'client') {
          clientEnterExitSeq++;
          flushClientInput(true);
        }
        syncMarkerVisibility();
        emitHud();
        return;
      }

      const targetTank = findNearbyEnterableTank(localInfantry);
      if (!targetTank) return;
      cancelRepair();
      infantryAimMode = 'noscope';
      localInfantry.enterVehicle(targetTank.id);
      targetTank.occupiedBy = localInfantry.id;
      player = targetTank;
      sound.playVehicleToggle(true);
      if (networkRole === 'client') {
        clientEnterExitSeq++;
        flushClientInput(true);
      }
      syncMarkerVisibility();
      emitHud();
    },
    deploySmoke() {
      if (!player || !isPlayerInTank() || !isActive() || document.hidden || domination.winner) return;
      if (player.smoke.used) return;
      if (networkRole === 'client') {
        clientSmokeSeq++;
        flushClientInput(true);
      } else {
        player.deploySmoke();
      }
    },
    switchAmmo(): boolean {
      if (!player || !isPlayerInTank() || !isActive() || document.hidden || domination.winner) return false;
      const crate = findNearbyAmmoCrate(player.pose.x, player.pose.z, player.faction, extraAmmoCrates);
      if (!crate) {
        const now = performance.now();
        if (now - lastAmmoNeedCrateNotifyAt > 450) {
          lastAmmoNeedCrateNotifyAt = now;
          ammoNeedCrateSeq++;
          emitHud();
        }
        return false;
      }
      const nextShell: ShellType = player.shellType === 'ap' ? 'he' : 'ap';
      player.switchShellType(nextShell);
      sound.playReload();
      if (networkRole === 'client') {
        clientSwitchAmmoSeq++;
        optimisticFireUntil = performance.now() + 600;
        flushClientInput(true);
      }
      emitHud();
      return true;
    },
    toggleRepair() {
      if (!isActive()) return;
      if (playerInPlane && playerPlane) {
        playerPlane.startCannonReload();
        emitHud();
        return;
      }
      if (INFANTRY_ENABLED && (!localInfantry || !localInfantry.alive)) return;
      if (!INFANTRY_ENABLED && (!player || !player.alive)) return;
      if (networkRole === 'client') {
        clientRepairSeq++;
        flushClientInput(true);
      }
      if (repairTotal > 0) {
        cancelRepair();
        emitHud();
        return;
      }
      if (!INFANTRY_ENABLED || localInfantry!.inVehicleId !== null) {
        if (!player || !player.alive) return;
        const { duration, label } = getRepairDuration(player, 1);
        if (duration <= 0) return;
        repairTotal = duration;
        repairRemaining = duration;
        repairLabel = label;
        repairTargetTankId = player.id;
        repairSpeedMode = 'inside';
        emitHud();
        return;
      }
      const targetTank = findNearbyRepairableTank(localInfantry!);
      if (!targetTank) return;
      const { duration, label } = getRepairDuration(targetTank, 1);
      if (duration <= 0) return;
      repairTotal = duration;
      repairRemaining = duration;
      repairLabel = `${label} (1×)`;
      repairTargetTankId = targetTank.id;
      repairSpeedMode = 'outside';
      if (localInfantry) localInfantry.isRepairingVisual = true;
      emitHud();
    },
    unstuck(): boolean {
      if (domination.winner) return false;
      const inTank = isPlayerInTank();
      if (inTank) {
        if (!player || !player.alive) return false;
        const spot = findNearestUnstuckSpot(player.pose.x, player.pose.z, true, player.faction, player.id);
        cancelRepair();
        player.pose.x = spot.x;
        player.pose.z = spot.z;
        player.leftSpeed = 0;
        player.rightSpeed = 0;
        player.syncTransform();
        if (localInfantry && localInfantry.inVehicleId === player.id) {
          localInfantry.pose.x = spot.x;
          localInfantry.pose.z = spot.z;
        }
        frameCamera(1, 0);
        pushKillfeedNotice('Unstuck: relocated to clear flat ground', player.faction);
        emitHud();
        renderScene(true);
        return true;
      }
      if (!localInfantry || !localInfantry.alive) return false;
      const spot = findNearestUnstuckSpot(localInfantry.pose.x, localInfantry.pose.z, false, localInfantry.faction, null);
      cancelRepair();
      localInfantry.pose.x = spot.x;
      localInfantry.pose.z = spot.z;
      localInfantry.syncTransform(0);
      frameCamera(1, 0);
      pushKillfeedNotice('Unstuck: relocated to clear flat ground', localInfantry.faction);
      emitHud();
      renderScene(true);
      return true;
    },
    debugDamagePlayer(kind: 'hp' | 'engine' | 'leftTrack' | 'rightTrack' | 'turret' | 'barrel' | 'kill') {
      const targetTank = player;
      if (!targetTank || !targetTank.alive) return;
      if (kind === 'hp') {
        targetTank.applyDamage(100, 'side');
        lastHitZone = 'side';
        lastHitTrackSide = null;
        lastHitSeq++;
      } else if (kind === 'engine') {
        targetTank.applyDamage(20, 'engine');
        lastHitZone = 'engine';
        lastHitTrackSide = null;
        lastHitSeq++;
      } else if (kind === 'leftTrack') {
        targetTank.applyDamage(20, 'tracks', 'left');
        lastHitZone = 'tracks';
        lastHitTrackSide = 'left';
        lastHitSeq++;
      } else if (kind === 'rightTrack') {
        targetTank.applyDamage(20, 'tracks', 'right');
        lastHitZone = 'tracks';
        lastHitTrackSide = 'right';
        lastHitSeq++;
      } else if (kind === 'turret') {
        targetTank.applyDamage(35, 'turret');
        lastHitZone = 'turret';
        lastHitTrackSide = null;
        lastHitSeq++;
      } else if (kind === 'barrel') {
        targetTank.applyDamage(25, 'barrel');
        lastHitZone = 'barrel';
        lastHitTrackSide = null;
        lastHitSeq++;
      } else if (kind === 'kill') {
        const killed = targetTank.applyDamage(targetTank.hp + 999, 'side');
        if (killed) {
          wrecks.spawn(targetTank);
          if (localInfantry && localInfantry.inVehicleId === targetTank.id) {
            localInfantry.alive = false;
            localInfantry.inVehicleId = null;
            localInfantry.respawnTimer = RESPAWN_SECONDS;
            localInfantry.root.visible = false;
          }
          targetTank.occupiedBy = null;
        }
      }
      cancelRepair();
      emitHud();
    },
    debugFullRestorePlayer() {
      if (player) {
        if (!player.alive) {
          player.spawn();
          player.occupiedBy = localInfantry?.inVehicleId === player.id ? localInfantry.id : null;
        }
        player.hp = player.spec.maxHp;
        player.ammoCount = MAX_TANK_AMMO;
        player.smoke.respawn();
        player.engineDamaged = false;
        player.turretDamaged = false;
        player.barrelDamaged = false;
        player.repairTracks();
        lastHitZone = null;
        lastHitTrackSide = null;
      }
      if (localInfantry) {
        if (!localInfantry.alive) {
          if (player) localInfantry.spawnNearTank(player.pose);
          else localInfantry.spawnNearBase();
        }
        localInfantry.hp = localInfantry.spec.maxHp;
      }
      cancelRepair();
      emitHud();
    },
    debugSetEnemyMode(mode: DebugEnemyMode) {
      debugEnemyMode = mode;
    },
    debugSetRapidFire(enabled: boolean) {
      debugRapidFire = enabled;
      if (enabled && player) {
        player.reloadLeft = Math.min(player.reloadLeft, 0.14);
      }
    },
    debugGrantArtillery() {
      artilleryCharges++;
      if (player) pushKillfeedNotice('ARTILLERY READY — Press [0]', player.faction);
      emitHud();
    },
    debugGrantBomber() {
      bomberCharges++;
      if (player) pushKillfeedNotice('TU-2 BOMBER READY — Press [9]', player.faction);
      emitHud();
    },
    debugRespawnEnemies() {
      wrecks.reset();
      for (const t of tanks) {
        if (!t.isPlayer) t.spawn();
      }
      emitHud();
    },
    debugResetTrees() {
      battlefield?.resetTrees();
      craters?.reset();
    },
    debugClearWrecks() {
      wrecks.reset();
    },
    setFireHeld(held: boolean) {
      fireHeld = held;
      if (!held) {
        sound.setCoaxFiring(false);
        return;
      }
      if (!isPlayerInTank()) {
        fireInfantry();
        return;
      }
      if (activeWeapon === 'cannon') {
        fireCannon();
      } else if (isMachineGunSlot(activeWeapon)) {
        fireCoax();
      }
    },
    fire: firePlayer,
    toggleEngine() {
      engineOn = !engineOn;
      if (engineOn) {
        sound.playEngineStart();
      } else {
        sound.updateEngine(0);
        sound.playEngineStop();
      }
      emitHud();
      return engineOn;
    },
    toggleLights() {
      lightsOn = !lightsOn;
      emitHud();
      return lightsOn;
    },
    toggleLocks() {
      locksOn = !locksOn;
      emitHud();
      return locksOn;
    },
    unlockSound() {
      sound.unlock();
    },
    setPeerId(peerId: string | null) {
      localPeerId = peerId;
      syncTankControllersFromSlots();
    },
    updateSlots(nextSlots: BattleSlot[], notice?: { text: string; faction: Faction }) {
      if (pendingFullSync) pendingFullSync = { ...pendingFullSync, slots: nextSlots };
      slots = nextSlots.map((s) => ({ ...s }));
      syncTankControllersFromSlots();
      if (notice) {
        pushKillfeedNotice(notice.text, notice.faction);
      }
      emitHud();
    },
    replaceAiSlotWithPlayer(peerId: string, name: string, team: Faction, prefersPuma = false, preferredTankId?: TankId): { slot: BattleSlot; fullSync: FullSyncPacket } | null {
      const existing = slots.find((s) => s.peerId === peerId);
      if (existing) {
        return { slot: existing, fullSync: exportFullSync() };
      }
      const openSlots = slots.filter((s) => s.faction === team && s.controller === 'ai');
      const wantedSpec = preferredTankId && TANK_SPECS[preferredTankId]?.faction === team
        ? preferredTankId
        : (prefersPuma ? 'puma' : undefined);
      const targetSlot = (wantedSpec ? openSlots.find((s) => s.specId === wantedSpec) : undefined) ?? openSlots[0];
      if (!targetSlot) return null;

      targetSlot.controller = 'human';
      targetSlot.peerId = peerId;
      targetSlot.name = name;
      targetSlot.ping = 0;

      const tank = tanks.find((t) => t.id === targetSlot.tankId);
      if (tank) {
        clearAiBrain(tank.id);
        tank.setController({
          name,
          isPlayer: Boolean(localPeerId && peerId === localPeerId),
          isHuman: true,
          peerId,
        });
        syncTankPaint(tank);
        tank.kills = 0;
        tank.deaths = 0;
        tank.assists = 0;
        tank.spawn();
        tank.occupiedBy = INFANTRY_ENABLED ? null : 'player';
        if (tank.isPlayer) player = tank;
      }
      const inf = ensureHumanInfantryForSlot(targetSlot);
      if (inf) {
        inf.kills = 0;
        inf.deaths = 0;
        inf.assists = 0;
        if (tank) inf.spawnNearTank(tank.pose);
        else inf.spawnNearBase();
      }

      pushKillfeedNotice(`${name} replaced an AI player`, team);
      emitHud();
      return { slot: { ...targetSlot }, fullSync: exportFullSync() };
    },
    revertHumanSlotToAi(peerId: string): BattleSlot | null {
      const slot = slots.find((s) => s.peerId === peerId);
      if (!slot) return null;
      const oldName = slot.name;
      const label = slot.faction === 'soviet' ? `T-34-57 Bot #${slot.slotIndex + 1}` : `Tiger I Bot #${slot.slotIndex + 1}`;
      slot.controller = 'ai';
      slot.peerId = null;
      slot.name = label;
      slot.ping = 0;
      remoteInputs.delete(peerId);
      remoteRuntime.delete(peerId);
      hostLossTrackers.delete(peerId);
      const leavingPlane = remoteHumanPlanes.get(peerId);
      if (leavingPlane) {
        leavingPlane.deactivate();
        const pIdx = planes.indexOf(leavingPlane);
        if (pIdx >= 0) planes.splice(pIdx, 1);
        leavingPlane.dispose();
        remoteHumanPlanes.delete(peerId);
        remotePlaneSpawnSeqs.delete(peerId);
        if (countActiveFactionPlanes(leavingPlane.faction) < getAirQuota()) {
          aiPlaneTakeoverTimers[leavingPlane.faction] = 15;
        }
      }

      const infIdx = infantryList.findIndex((inf) => inf.peerId === peerId || inf.id === `inf-${peerId}`);
      const removedInf = infIdx >= 0 ? infantryList.splice(infIdx, 1)[0] : undefined;
      if (removedInf) {
        scene.remove(removedInf.root);
        if (removedInf.inVehicleId) {
          const driven = tanks.find((t) => t.id === removedInf.inVehicleId);
          if (driven) driven.occupiedBy = 'ai';
        }
      }

      const tank = tanks.find((t) => t.id === slot.tankId);
      if (tank) {
        clearAiBrain(tank.id);
        tank.setController({ name: label, isPlayer: false, isHuman: false, peerId: null });
        syncTankPaint(tank);
        if (!INFANTRY_ENABLED || tank.occupiedBy === null) tank.occupiedBy = 'ai';
      }
      pushKillfeedNotice(`${oldName} left the match (AI took over)`, slot.faction);
      emitHud();
      return { ...slot };
    },
    exportFullSync(round = networkRound): FullSyncPacket {
      return exportFullSync(round);
    },
    applyFullSync(packet: FullSyncPacket) {
      if (tanks.length === 0) {
        pendingFullSync = packet;
        return;
      }
      const hadPlayer = Boolean(player && localPeerId && player.peerId === localPeerId);
      applyFullSyncInternal(packet, !hadPlayer);
    },
    applyWorldState(packet: WorldStatePacket) {
      if (networkRole !== 'client' || tanks.length === 0) return;
      clientLossTracker.record(packet.seq);
      if (packet.seq <= lastAppliedWorldSeq) return;
      lastAppliedWorldSeq = packet.seq;
      const ackSeq = localPeerId ? (packet.ackInputSeqs?.[localPeerId] ?? 0) : 0;
      const preserveReload = performance.now() < optimisticFireUntil;

      for (const tSnap of packet.tanks) {
        const tank = tanks.find((t) => t.id === tSnap.id);
        if (!tank) continue;
        if (playerInPlane && tank === player) {
          tank.alive = false;
          tank.root.visible = false;
          continue;
        }
        const ownsDriverSeat = INFANTRY_ENABLED ? localInfantry?.inVehicleId === tank.id : tank.isPlayer;
        const isMyDrivenTank = ownsDriverSeat && tank.alive && tSnap.alive;
        if (isMyDrivenTank) {
          tank.applyNetworkSnapshot(tSnap, false, { skipPose: true, preserveReload });
          if (ackSeq > 0) {
            let matchedIdx = -1;
            for (let i = 0; i < predictedHistory.length; i++) {
              if (predictedHistory[i].seq === ackSeq) {
                matchedIdx = i;
                break;
              }
            }
            if (matchedIdx >= 0) {
              const pred = predictedHistory[matchedIdx];
              predictedHistory.splice(0, matchedIdx + 1);
              const errX = tSnap.x - pred.x;
              const errZ = tSnap.z - pred.z;
              const errYaw = Math.atan2(Math.sin(tSnap.yaw - pred.yaw), Math.cos(tSnap.yaw - pred.yaw));
              const errDist = Math.hypot(errX, errZ);
              if (errDist > 6) {
                tank.applyNetworkSnapshot(tSnap, true, { preserveReload });
                predictedHistory.length = 0;
                reconOffsetX = 0;
                reconOffsetZ = 0;
                reconOffsetYaw = 0;
              } else if (errDist > 0.08 || Math.abs(errYaw) > 0.02) {
                reconOffsetX = errX;
                reconOffsetZ = errZ;
                reconOffsetYaw = errYaw;
              } else {
                reconOffsetX = 0;
                reconOffsetZ = 0;
                reconOffsetYaw = 0;
              }
            } else {
              // Discard stale history entries older than ackSeq
              while (predictedHistory.length > 0 && predictedHistory[0].seq <= ackSeq) {
                predictedHistory.shift();
              }
            }
          }
        } else {
          const wasAlive = tank.alive;
          tank.applyNetworkSnapshot(tSnap, false, {
            preserveReload: tank === player ? preserveReload : false,
          });
          if (tank === player && !wasAlive && tSnap.alive) {
            predictedHistory.length = 0;
            reconOffsetX = 0;
            reconOffsetZ = 0;
            reconOffsetYaw = 0;
          }
        }
      }
      if (packet.infantry) {
        syncInfantryFromSnapshots(packet.infantry);
        if (localInfantry && localInfantry.inVehicleId === null && localInfantry.alive && ackSeq > 0) {
          let matchedIdx = -1;
          for (let i = 0; i < predictedHistory.length; i++) {
            if (predictedHistory[i].seq === ackSeq) {
              matchedIdx = i;
              break;
            }
          }
          const myInfSnap = packet.infantry.find((s) => s.id === localInfantry!.id);
          if (matchedIdx >= 0 && myInfSnap && myInfSnap.inVehicleId === null && myInfSnap.alive) {
            const pred = predictedHistory[matchedIdx];
            predictedHistory.splice(0, matchedIdx + 1);
            const errDist = Math.hypot(myInfSnap.x - pred.x, myInfSnap.z - pred.z);
            if (errDist > 3.5) {
              localInfantry.pose.x = myInfSnap.x;
              localInfantry.pose.z = myInfSnap.z;
              localInfantry.syncTransform(0);
            }
          }
        }
        if (localInfantry && localInfantry.inVehicleId !== null) {
          const driven = tanks.find((t) => t.id === localInfantry!.inVehicleId);
          if (driven) player = driven;
        }
      }
      if (packet.planes) {
        syncPlanesFromSnapshots(packet.planes, false);
      }
      domination.applySnapshot(packet.domination);
    },
    applyRemoteShot(packet: ShotFiredPacket) {
      if (networkRole !== 'client' || tanks.length === 0) return;
      // Local player already fired optimistically on trigger pull
      if (player && packet.tankId === player.id) return;
      if (playerPlane && packet.tankId === playerPlane.id) return;
      const shooter = tanks.find((t) => t.id === packet.tankId);
      if (shooter && !packet.isTracer) {
        shooter.triggerRecoil(0.95);
        shooter.reloadLeft = shooter.spec.reloadSeconds;
      }
      const origin = new THREE.Vector3(packet.ox, packet.oy, packet.oz);
      const direction = new THREE.Vector3(packet.dx, packet.dy, packet.dz).normalize();
      const remoteImpactScale = packet.planeWeapon
        ? (packet.isAutocannon ? 0.18 : 0)
        : (packet.isTracer ? 0 : getTankImpactScale(packet.specId, packet.shellType ?? 'ap'));
      shots.fire(origin, direction, packet.muzzleSpeed, packet.tankId, packet.faction, packet.damage, packet.isTracer, true, packet.shellType ?? 'ap', undefined, Boolean(packet.isAutocannon), remoteImpactScale);
      if (packet.planeWeapon) {
        const sp = getSpatialAudio(origin);
        sound.playRemotePlaneGun(packet.planeWeapon, sp.distance, sp.pan);
      } else if (!packet.isTracer) {
        const sp = getSpatialAudio(origin);
        sound.playFire(packet.specId, sp.distance, sp.pan);
      }
    },
    applyRemoteHit(packet: HitEventPacket) {
      if (networkRole !== 'client' || tanks.length === 0) return;
      const impactPoint = new THREE.Vector3(packet.ix, packet.iy, packet.iz);
      if (packet.killed) {
        if (packet.victimKind === 'infantry') {
          const victimInf = infantryList.find((inf) => inf.id === packet.victimId);
          if (victimInf) {
            victimInf.alive = false;
            victimInf.root.visible = false;
          }
        } else {
          const victim = tanks.find((t) => t.id === packet.victimId);
          if (victim) {
            victim.alive = false;
            victim.root.visible = false;
            wrecks.spawn(victim);
          }
        }
        killfeed.unshift({
          id: killSeq++,
          killer: packet.attackerName,
          victim: packet.victimName,
          killerFaction: packet.attackerFaction,
        });
        if (killfeed.length > 4) killfeed.pop();
      }
      const myActorId = localInfantry?.id ?? player?.id;
      const involvedPlayer = packet.attackerId === player?.id || packet.victimId === player?.id || packet.victimId === myActorId;
      const interruptsRepair = (!packet.isTracer && packet.damage > 0) || packet.trackBroken;
      if (packet.victimId === player?.id && (packet.damage > 0 || packet.trackBroken || packet.zone === 'tracks')) {
        lastHitZone = packet.zone;
        lastHitTrackSide = null;
        lastHitSeq++;
      }
      if (interruptsRepair && (packet.victimId === player?.id || packet.victimId === repairTargetTankId) && repairTotal > 0) {
        cancelRepair();
      }
      const sp = getSpatialAudio(impactPoint);
      const soundDist = involvedPlayer ? 0 : sp.distance;
      const soundPan = packet.victimId === player?.id ? 0 : sp.pan;
      const isLocalAttacker = packet.attackerId === player?.id || (localInfantry !== undefined && packet.attackerId === localInfantry.id);
      if (isLocalAttacker) {
        if (packet.damage > 0) playerDamageDealt += packet.damage;
        hitSeq++;
        hitKilled = packet.killed;
        hitTargetName = packet.victimName;
        hitZone = packet.zone;
        if (packet.victimKind !== 'infantry' && (interruptsRepair || packet.zone === 'tracks')) {
          targetCamTankId = packet.victimId;
          targetCamSeq++;
          targetCamRemaining = TARGET_CAM_DURATION;
          targetCamLastDamage = packet.damage;
          targetCamLastZone = packet.zone;
          targetCamLastTrackSide = null;
          targetCamKilled = packet.killed;
        }
        if (interruptsRepair) {
          activePopups.push({
            id: popupSeq++,
            worldPos: impactPoint.clone().add(new THREE.Vector3(0, 0.9, 0)),
            amount: packet.damage,
            zone: packet.zone,
            killed: packet.killed,
            age: 0,
          });
          if (activePopups.length > 8) activePopups.shift();
        }
      }
      if (packet.killed) {
        if (packet.victimKind === 'infantry') {
          sound.playInfantryHit(packet.victimId === localInfantry?.id ? 0 : sp.distance, soundPan);
        } else {
          sound.playExplosion(involvedPlayer ? 0.72 : 0.65, packet.victimId === player?.id ? 0 : sp.distance, soundPan);
        }
      } else if (packet.victimKind === 'infantry') {
        sound.playInfantryHit(packet.victimId === localInfantry?.id ? 0 : sp.distance, soundPan);
      } else {
        const hitVol = packet.isTracer
          ? (packet.victimId === player?.id ? 0.34 : 0.24)
          : (packet.victimId === player?.id ? 0.56 : 0.45);
        sound.playHit(hitVol, packet.isTracer, soundDist, soundPan);
      }
    },
    applyRemoteTreeKnock(packet: TreeKnockPacket) {
      if (networkRole !== 'client') return;
      battlefield?.knockPlantByKey(packet.key, packet.dx, packet.dz);
    },
    applyClientInput(peerId: string, input: RemoteClientInput) {
      if (networkRole !== 'host') return;
      if (input.seq !== undefined) {
        let tracker = hostLossTrackers.get(peerId);
        if (!tracker) {
          tracker = createLossTracker();
          hostLossTrackers.set(peerId, tracker);
        }
        tracker.record(input.seq);
      }
      const prev = remoteInputs.get(peerId);
      if (prev?.seq !== undefined && input.seq !== undefined && input.seq <= prev.seq) return;
      remoteInputs.set(peerId, input);
    },
    promoteToHost(newHostPeerId: string, activePeerIds: ReadonlySet<string>): BattleSlot[] {
      localPeerId = newHostPeerId;
      networkRole = 'host';
      clientLossTracker.reset();
      hostLossTrackers.clear();
      predictedHistory.length = 0;
      reconOffsetX = 0;
      reconOffsetZ = 0;
      reconOffsetYaw = 0;
      for (const slot of slots) {
        if (slot.controller === 'human' && slot.peerId && !activePeerIds.has(slot.peerId)) {
          const label = slot.faction === 'soviet' ? `T-34-57 Bot #${slot.slotIndex + 1}` : `Tiger I Bot #${slot.slotIndex + 1}`;
          slot.controller = 'ai';
          slot.peerId = null;
          slot.name = label;
          slot.ping = 0;
          const tank = tanks.find((t) => t.id === slot.tankId);
          if (tank) clearAiBrain(tank.id);
        }
      }
      remoteInputs.clear();
      remoteRuntime.clear();
      syncTankControllersFromSlots();
      pushKillfeedNotice('Room host changed', player?.faction ?? 'soviet');
      emitHud();
      return slots.map((s) => ({ ...s }));
    },
    resetMatchNetwork(): FullSyncPacket {
      networkRound++;
      resetMatch();
      return exportFullSync(networkRound);
    },
    callArtilleryStrike(targetX: number, targetZ: number): boolean {
      if (!player || artilleryCharges <= 0) return false;
      artilleryCharges--;
      const clampedX = Math.max(-MAP_HALF + 10, Math.min(MAP_HALF - 10, targetX));
      const clampedZ = Math.max(-MAP_HALF + 10, Math.min(MAP_HALF - 10, targetZ));
      const ringGeo = new THREE.RingGeometry(ARTILLERY_BARRAGE_RADIUS - 0.35, ARTILLERY_BARRAGE_RADIUS, 48);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#f5821f',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(clampedX, getTerrainHeight(clampedX, clampedZ) + 0.14, clampedZ);
      scene.add(ringMesh);

      artilleryStrikes.push({
        faction: player.faction,
        callerTankId: player.id,
        callerName: player.name,
        targetX: clampedX,
        targetZ: clampedZ,
        remainingToLaunch: ARTILLERY_BARRAGE_SHELLS,
        nextLaunchTimer: 0.1,
        ringMesh,
      });
      pushKillfeedNotice('ARTILLERY BARRAGE INBOUND', player.faction);
      emitHud();
      return true;
    },
    callBomberStrike(targetX: number, targetZ: number, angle = 0): boolean {
      if (!player || bomberCharges <= 0) return false;
      bomberCharges--;
      const clampedX = Math.max(-MAP_HALF + 20, Math.min(MAP_HALF - 20, targetX));
      const clampedZ = Math.max(-MAP_HALF + 20, Math.min(MAP_HALF - 20, targetZ));
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const perpX = -dirZ;
      const perpZ = dirX;
      const baseY = getTerrainHeight(clampedX, clampedZ);

      const planeGroup = new THREE.Group();
      let propLeft: THREE.Object3D | null = null;
      let propRight: THREE.Object3D | null = null;
      if (bomberTemplate) {
        const planeClone = bomberTemplate.clone(true);
        planeClone.scale.setScalar(0.5);
        propLeft = planeClone.getObjectByName('Propeller_L') ?? null;
        propRight = planeClone.getObjectByName('Propeller_R') ?? null;
        planeGroup.add(planeClone);
      }
      const startS = -(MAP_HALF + 160);
      planeGroup.position.set(clampedX + dirX * startS, baseY + BOMBER_ALTITUDE, clampedZ + dirZ * startS);
      planeGroup.rotation.set(0, Math.atan2(dirX, dirZ), 0);
      scene.add(planeGroup);

      const stripGeo = new THREE.PlaneGeometry(BOMBER_LINE_WIDTH, BOMBER_LINE_LENGTH);
      stripGeo.rotateX(-Math.PI / 2);
      const stripMat = new THREE.MeshBasicMaterial({
        color: '#ff4d2a',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });
      const stripMesh = new THREE.Mesh(stripGeo, stripMat);
      stripMesh.position.set(clampedX, baseY + 0.16, clampedZ);
      stripMesh.rotation.y = Math.atan2(dirX, dirZ);
      scene.add(stripMesh);

      const scheduledBombs: Array<{ releaseS: number; impactX: number; impactZ: number; lat: number }> = [];
      for (let k = 0; k < BOMBER_BOMB_COUNT; k++) {
        const frac = BOMBER_BOMB_COUNT > 1 ? k / (BOMBER_BOMB_COUNT - 1) : 0.5;
        const impactS = -BOMBER_LINE_LENGTH * 0.5 + frac * BOMBER_LINE_LENGTH + (Math.random() - 0.5) * 2.5;
        const lat = (k % 2 === 0 ? -1 : 1) * (3.2 + Math.random() * 6.8);
        const ix = Math.max(-MAP_HALF + 6, Math.min(MAP_HALF - 6, clampedX + dirX * impactS + perpX * lat));
        const iz = Math.max(-MAP_HALF + 6, Math.min(MAP_HALF - 6, clampedZ + dirZ * impactS + perpZ * lat));
        scheduledBombs.push({
          releaseS: impactS - BOMBER_FORWARD_LEAD,
          impactX: ix,
          impactZ: iz,
          lat,
        });
      }
      scheduledBombs.sort((a, b) => a.releaseS - b.releaseS);

      bomberRuns.push({
        faction: player.faction,
        callerTankId: player.id,
        callerName: player.name,
        targetX: clampedX,
        targetZ: clampedZ,
        angle,
        dirX,
        dirZ,
        perpX,
        perpZ,
        baseY,
        planeS: startS,
        hp: 420,
        maxHp: 420,
        alive: true,
        flybyPlayed: false,
        planeMesh: planeGroup,
        propLeft,
        propRight,
        stripMesh,
        scheduledBombs,
      });
      pushKillfeedNotice('BOMBER INBOUND!', player.faction);
      emitHud();
      return true;
    },
    dispose() {
      controller.abort();
      observer.disconnect();
      renderer.setAnimationLoop(null);
      clearArtilleryObjects();
      for (const sh of artilleryShellPool) scene.remove(sh);
      artilleryShellPool.length = 0;
      for (const bm of fallingBombPool) scene.remove(bm);
      fallingBombPool.length = 0;
      for (const bl of artilleryBlastPool) {
        scene.remove(bl);
        bl.material.dispose();
      }
      artilleryBlastPool.length = 0;
      artilleryShellGeo.dispose();
      artilleryShellMat.dispose();
      artilleryTracerGeo.dispose();
      artilleryTracerMat.dispose();
      artilleryBlastGeo.dispose();
      aerialBombBodyGeo.dispose();
      aerialBombFinGeo.dispose();
      aerialBombMat.dispose();
      for (const t of tanks) t.dispose();
      for (const pl of planes) pl.dispose();
      for (const inf of infantryList) inf.mixer.stopAllAction();
      battlefield?.dispose();
      domination.dispose();
      shots.dispose();
      craters?.dispose();
      wrecks.dispose();
      smoke.dispose();
      sound.dispose();
      sun.shadow.dispose();
      shaderPipeline.dispose();
      occlusion.dispose();
      disposeKtx2Loader(renderer);
      disposeSceneResources(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
