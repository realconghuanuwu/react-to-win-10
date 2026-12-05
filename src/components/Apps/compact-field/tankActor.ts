import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { driveTank, trackSlopeFactor, updateDriveSpeeds, wheelSteeringCurvature, type TankDriveStats } from './drive';
import {
  getTerrainHeight,
  getTerrainNormal,
  MAP_HALF,
  SPAWN_POINTS,
  type Faction,
  type ObstacleCollider,
} from './worldMap';

import { TankSmokeState, type TankSmokeSnapshot } from './smokeScreen';
import { fabricAlbedo, isFabricPaint, isPaintedArmor, TANK_PAINTS, TANK_PAINT_VARYING, type TankPaint } from './tankPaint';

export type TankId = 't34' | 'is2' | 'bt7' | 'kv2' | 'pz4h' | 'tiger1' | 'puma';
export type TankClass = 'light' | 'medium' | 'heavy';
export type TankSmoke = 'exhaust' | 'launcher';
export type ShellType = 'ap' | 'he';
export type TankMachineGunSlot = 'coax' | 'turret_mg' | 'rear_mg' | 'hull_mg';

export interface MachineGunArc {
  traverseDeg: number;
  minPitchDeg: number;
  maxPitchDeg: number;
}

export type ArmorZone = 'front' | 'side' | 'engine' | 'turret' | 'barrel' | 'tracks';
export const COAX_HITS_TO_BREAK_TRACK = 48;
export const RESPAWN_SECONDS = 20;
export const MAX_TANK_AMMO = 30;
export const HE_MUZZLE_SPEED_FACTOR = 0.78;
export const HE_BLAST_RADIUS = 4.2;

export function getShellBallistics(spec: TankSpec, shellType: ShellType) {
  return {
    shellType,
    muzzleSpeed: shellType === 'he' ? spec.muzzleSpeed * HE_MUZZLE_SPEED_FACTOR : spec.muzzleSpeed,
    damage: spec.damage,
  };
}

export function getShellZoneMultiplier(zone: ArmorZone, baseMultiplier: number, shellType: ShellType): number {
  if (shellType === 'ap') return baseMultiplier;
  switch (zone) {
    case 'front':
      return baseMultiplier * 0.58;
    case 'turret':
      return baseMultiplier * 0.65;
    case 'side':
      return baseMultiplier * 0.85;
    case 'engine':
      return baseMultiplier * 1.05;
    case 'tracks':
      return Math.max(baseMultiplier, 0.95);
    case 'barrel':
      return Math.max(baseMultiplier, 0.72);
  }
}

export interface HitboxResult {
  zone: ArmorZone;
  multiplier: number;
  worldPoint: THREE.Vector3;
  trackSide?: 'left' | 'right';
}

interface ArmorBox {
  zone: ArmorZone;
  multiplier: number;
  box: THREE.Box3;
  frame?: THREE.Object3D;
}

export interface TankSpec {
  id: TankId;
  faction: Faction;
  label: string;
  tankClass: TankClass;
  smoke: TankSmoke;
  url: string;
  scale: number;
  maxHp: number;
  damage: number;
  hitRadius: number;
  drive: TankDriveStats;
  turretTurnSpeed: number;
  barrelElevationSpeed: number;
  minPitchDeg: number;
  maxPitchDeg: number;
  reloadSeconds: number;
  muzzleSpeed: number;
  machineGunArc: MachineGunArc;
  machineGunLabel: string;
  machineGunShortLabel: string;
  turretMachineGunLabel?: string;
  rearMachineGunArc?: MachineGunArc;
  rearMachineGunLabel?: string;
  hullMachineGunArc?: MachineGunArc;
  hullMachineGunLabel?: string;
}

export const WORLD_SCALE = 3;
const HULL_MG_ARC: MachineGunArc = { traverseDeg: 120, minPitchDeg: -10, maxPitchDeg: 20 };
const ROOF_MG_ARC: MachineGunArc = { traverseDeg: 360, minPitchDeg: -10, maxPitchDeg: 75 };
const PZ4_ROOF_MG_ARC: MachineGunArc = { traverseDeg: 360, minPitchDeg: -10, maxPitchDeg: 70 };

// Hull-local points just outside the machine gun tips in the shipped GLBs.
const HULL_MG_MUZZLES = {
  t34: [-0.85, 0.444, -0.1675],
  is2: [-0.86, 0.74, -0.09],
  bt7: [-0.75, 0.444, -0.1675],
  kv2: [-1.068, 0.4551, 0.1510],
  pz4h: [-0.72, 0.515, -0.175],
  tiger1: [-0.89034, 0.551314, -0.184265],
  puma: [-0.566, 0.67133, -0.088],
} as const;

export const TANK_SPECS: Record<TankId, TankSpec> = {
  t34: {
    id: 't34',
    faction: 'soviet',
    label: 'T-34-57',
    tankClass: 'medium',
    smoke: 'exhaust',
    url: 'assets/compact-field/t34-articulated.glb',
    scale: 1,
    maxHp: 820,
    damage: 293,
    hitRadius: 0.90,
    drive: {
      topSpeed: 51.1 / 3.6 / WORLD_SCALE,
      reverseSpeed: 7.9 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(54),
      halfTrackWidth: 0.38,
      accelDamp: 4.5,
      brakeDamp: 8.5,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(32),
    barrelElevationSpeed: THREE.MathUtils.degToRad(28),
    minPitchDeg: -5,
    maxPitchDeg: 28,
    reloadSeconds: 6.5,
    muzzleSpeed: 990 / 7,
    machineGunArc: HULL_MG_ARC,
    machineGunLabel: '7.62mm Coaxial Machine Gun',
    machineGunShortLabel: 'MG',
  },
  is2: {
    id: 'is2',
    faction: 'soviet',
    label: 'IS-2 (1944)',
    tankClass: 'heavy',
    smoke: 'exhaust',
    url: 'assets/compact-field/is2-articulated.glb',
    scale: 1,
    maxHp: 1220,
    damage: 630,
    hitRadius: 1.00,
    drive: {
      topSpeed: 37.0 / 3.6 / WORLD_SCALE,
      reverseSpeed: 14.7 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(28),
      halfTrackWidth: 0.42,
      accelDamp: 2.4,
      brakeDamp: 7.8,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(18),
    barrelElevationSpeed: THREE.MathUtils.degToRad(16),
    minPitchDeg: -3,
    maxPitchDeg: 20,
    reloadSeconds: 14.5,
    muzzleSpeed: 790 / 7,
    machineGunArc: ROOF_MG_ARC,
    machineGunLabel: '12.7mm DShK Roof AA MG (360°)',
    machineGunShortLabel: 'ROOF MG',
    rearMachineGunArc: HULL_MG_ARC,
    rearMachineGunLabel: '7.62mm DT Rear Turret MG',
  },
  bt7: {
    id: 'bt7',
    faction: 'soviet',
    label: 'BT-7',
    tankClass: 'light',
    smoke: 'exhaust',
    url: 'assets/compact-field/bt7-articulated.glb',
    scale: 1,
    maxHp: 580,
    damage: 173,
    hitRadius: 0.78,
    drive: {
      topSpeed: 54.7 / 3.6 / WORLD_SCALE,
      reverseSpeed: 10.5 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(58),
      halfTrackWidth: 0.32,
      accelDamp: 5.2,
      brakeDamp: 8.8,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(36),
    barrelElevationSpeed: THREE.MathUtils.degToRad(18),
    minPitchDeg: -8,
    maxPitchDeg: 25,
    reloadSeconds: 4.5,
    muzzleSpeed: 760 / 7,
    machineGunArc: HULL_MG_ARC,
    machineGunLabel: '7.62mm DT-28 Coaxial',
    machineGunShortLabel: 'COAX',
  },
  kv2: {
    id: 'kv2',
    faction: 'soviet',
    label: 'KV-2',
    tankClass: 'heavy',
    smoke: 'exhaust',
    url: 'assets/compact-field/kv2-articulated.glb',
    scale: 1,
    maxHp: 1320,
    damage: 870,
    hitRadius: 1.04,
    drive: {
      topSpeed: 34.0 / 3.6 / WORLD_SCALE,
      reverseSpeed: 6.2 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(24),
      halfTrackWidth: 0.44,
      accelDamp: 2.0,
      brakeDamp: 7.5,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(11),
    barrelElevationSpeed: THREE.MathUtils.degToRad(8),
    minPitchDeg: -5,
    maxPitchDeg: 12,
    reloadSeconds: 21.0,
    muzzleSpeed: 530 / 7,
    machineGunArc: HULL_MG_ARC,
    machineGunLabel: '7.62mm DT-28 Bow MG',
    machineGunShortLabel: 'BOW MG',
    rearMachineGunArc: HULL_MG_ARC,
    rearMachineGunLabel: '7.62mm DT-28 Rear Turret MG',
  },
  pz4h: {
    id: 'pz4h',
    faction: 'germany',
    label: 'Panzer IV H',
    tankClass: 'medium',
    smoke: 'launcher',
    url: 'assets/compact-field/pz4h-articulated.glb',
    scale: 1,
    maxHp: 900,
    damage: 338,
    hitRadius: 0.92,
    drive: {
      topSpeed: 39.0 / 3.6 / WORLD_SCALE,
      reverseSpeed: 5.4 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(40),
      halfTrackWidth: 0.38,
      accelDamp: 3.4,
      brakeDamp: 8.2,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(24),
    barrelElevationSpeed: THREE.MathUtils.degToRad(22),
    minPitchDeg: -8,
    maxPitchDeg: 16,
    reloadSeconds: 7.0,
    muzzleSpeed: 790 / 7,
    machineGunArc: PZ4_ROOF_MG_ARC,
    machineGunLabel: '7.92mm MG 34 Roof AA (360°)',
    machineGunShortLabel: 'ROOF',
    turretMachineGunLabel: '7.92mm MG 34 Coaxial',
    hullMachineGunArc: HULL_MG_ARC,
    hullMachineGunLabel: '7.92mm MG 34 Bow (Driver)',
  },
  puma: {
    id: 'puma',
    faction: 'germany',
    label: 'Sd.Kfz.234/2 Puma',
    tankClass: 'light',
    smoke: 'launcher',
    url: 'assets/compact-field/puma-articulated.glb',
    scale: 1,
    maxHp: 620,
    damage: 188,
    hitRadius: 0.87,
    drive: {
      topSpeed: 80 / 3.6 / WORLD_SCALE,
      reverseSpeed: 80 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(88),
      halfTrackWidth: 0.324,
      accelDamp: 0.65,
      brakeDamp: 5.2,
      wheelbase: 1.345,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(34),
    barrelElevationSpeed: THREE.MathUtils.degToRad(18),
    minPitchDeg: -10,
    maxPitchDeg: 20,
    reloadSeconds: 4.6,
    muzzleSpeed: 820 / 7,
    machineGunArc: HULL_MG_ARC,
    machineGunLabel: '7.92mm MG 34 Coaxial',
    machineGunShortLabel: 'MG',
  },
  tiger1: {
    id: 'tiger1',
    faction: 'germany',
    label: 'Tiger I',
    tankClass: 'heavy',
    smoke: 'launcher',
    url: 'assets/compact-field/tiger-1-articulated.glb',
    scale: 1,
    maxHp: 1250,
    damage: 375,
    hitRadius: 1.02,
    drive: {
      topSpeed: 38 / 3.6 / WORLD_SCALE,
      reverseSpeed: 8.3 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(30.25),
      halfTrackWidth: 0.46,
      accelDamp: 2.6,
      brakeDamp: 8.0,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(24),
    barrelElevationSpeed: THREE.MathUtils.degToRad(28),
    minPitchDeg: -8,
    maxPitchDeg: 16,
    reloadSeconds: 8.2,
    muzzleSpeed: 1000 / 7,
    machineGunArc: HULL_MG_ARC,
    machineGunLabel: '7.62mm Coaxial Machine Gun',
    machineGunShortLabel: 'MG',
  },
};

export function getBattleTankId(faction: Faction, index: number): TankId {
  if (faction === 'soviet') {
    if (index === 0) return 'is2';
    if (index === 1) return 'kv2';
    return index < 4 ? 't34' : 'bt7';
  }
  if (index < 2) return 'tiger1';
  return index < 4 ? 'pz4h' : 'puma';
}

function makeMarkerTexture(_faction: Faction): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#4fa3ff';
  ctx.beginPath();
  ctx.moveTo(32, 54);
  ctx.lineTo(12, 16);
  ctx.lineTo(52, 16);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#141814';
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const markerTextures: Partial<Record<Faction, THREE.CanvasTexture>> = {};

export interface TankNetSnapshot {
  id: string;
  x: number;
  z: number;
  yaw: number;
  turretYaw: number;
  barrelPitch: number;
  roofMgYaw?: number;
  roofMgPitch?: number;
  rearMgYaw?: number;
  rearMgPitch?: number;
  leftSpeed: number;
  rightSpeed: number;
  hp: number;
  reloadLeft: number;
  shellType?: ShellType;
  ammoCount?: number;
  smoke?: TankSmokeSnapshot;
  alive: boolean;
  respawnTimer: number;
  kills: number;
  deaths: number;
  assists: number;
  engineDamaged: boolean;
  leftTrackDamaged: boolean;
  rightTrackDamaged: boolean;
  turretDamaged?: boolean;
  barrelDamaged?: boolean;
  coaxTrackHits?: { left: number; right: number };
  occupiedBy: string | null;
}

export class TankActor {
  readonly id: string;
  name: string;
  readonly faction: Faction;
  readonly spec: TankSpec;
  isPlayer: boolean;
  isHuman: boolean;
  peerId: string | null = null;
  occupiedBy: string | null = 'ai';
  readonly spawnIndex: number;
  readonly hullHalfLength: number;
  readonly hullHalfWidth: number;
  readonly hullOffsetX: number;
  readonly hullOffsetZ: number;
  private customSpawn: { x: number; z: number; yaw: number } | null = null;
  readonly root = new THREE.Group();
  private readonly armorMaterials = new Map<THREE.Mesh, THREE.MeshStandardMaterial>();
  private appliedPaint: TankPaint = 'factory';
  private paintMaterial?: THREE.MeshStandardMaterial;
  readonly pose = { x: 0, z: 0, yaw: 0 };

  readonly mixer: THREE.AnimationMixer;
  readonly leftTrack?: THREE.AnimationAction;
  readonly rightTrack?: THREE.AnimationAction;
  private readonly roadWheels: Array<{ wheel: THREE.Object3D; steer: THREE.Object3D; side: number }> = [];
  private readonly wheelRadius: number;
  readonly referenceSpeed: number;
  readonly turret: THREE.Object3D;
  readonly barrel: THREE.Object3D;
  readonly barrelRestPos: THREE.Vector3;
  readonly muzzle: THREE.Vector3;
  private readonly hullMachineGunMuzzle: THREE.Object3D;
  private readonly hullMachineGun: THREE.Object3D | null;
  private readonly coaxMgMuzzle: THREE.Object3D | null;
  private readonly roofMgYaw: THREE.Object3D | null;
  private readonly roofMgPitch: THREE.Object3D | null;
  private readonly roofMgMuzzle: THREE.Object3D | null;
  private readonly rearMgPivot: THREE.Object3D | null;
  private readonly rearMgMuzzle: THREE.Object3D | null;
  readonly minPitch: number;
  readonly maxPitch: number;

  get hasRoofMachineGun(): boolean {
    return Boolean(this.roofMgYaw && this.roofMgPitch && this.roofMgMuzzle);
  }

  get hasTurretCoaxMachineGun(): boolean {
    return Boolean(this.coaxMgMuzzle && this.spec.turretMachineGunLabel);
  }

  get hasRearMachineGun(): boolean {
    return Boolean(this.rearMgPivot && this.rearMgMuzzle && this.spec.rearMachineGunArc);
  }

  get hasDedicatedHullMachineGun(): boolean {
    return Boolean(this.hullMachineGun && this.spec.hullMachineGunArc);
  }

  getRoofMgWorldPosition(out = new THREE.Vector3()): THREE.Vector3 | null {
    if (!this.roofMgPitch) return null;
    this.root.updateMatrixWorld(true);
    return this.roofMgPitch.getWorldPosition(out);
  }

  getRearMgWorldPosition(out = new THREE.Vector3()): THREE.Vector3 | null {
    if (!this.rearMgPivot) return null;
    this.root.updateMatrixWorld(true);
    return this.rearMgPivot.getWorldPosition(out);
  }

  getHullMgWorldPosition(out = new THREE.Vector3()): THREE.Vector3 | null {
    if (!this.hullMachineGun) return null;
    this.root.updateMatrixWorld(true);
    return this.hullMachineGun.getWorldPosition(out);
  }

  leftSpeed = 0;
  rightSpeed = 0;
  hp: number;
  reloadLeft = 0;
  shellType: ShellType = 'ap';
  ammoCount = MAX_TANK_AMMO;
  private resupplyTimer = 0;
  readonly smoke = new TankSmokeState();
  recoil = 0;
  alive = true;
  respawnTimer = 0;
  kills = 0;
  deaths = 0;
  assists = 0;
  engineDamaged = false;
  leftTrackDamaged = false;
  rightTrackDamaged = false;
  turretDamaged = false;
  barrelDamaged = false;
  private aiAutoRepairTimer = 0;
  private readonly coaxTrackHits = { left: 0, right: 0 };

  get tracked(): boolean {
    return this.leftTrackDamaged || this.rightTrackDamaged;
  }

  getTrackWear(): { left: number; right: number } {
    return {
      left: Math.min(1, this.coaxTrackHits.left / COAX_HITS_TO_BREAK_TRACK),
      right: Math.min(1, this.coaxTrackHits.right / COAX_HITS_TO_BREAK_TRACK),
    };
  }

  private readonly hitboxes: ArmorBox[] = [];
  private readonly marker: THREE.Sprite;
  private readonly trackBatches: Array<{ mesh: THREE.InstancedMesh; links: THREE.Mesh[] }> = [];
  private netTarget: {
    x: number;
    z: number;
    yaw: number;
    turretYaw: number;
    barrelPitch: number;
    roofMgYaw?: number;
    roofMgPitch?: number;
    rearMgYaw?: number;
    rearMgPitch?: number;
    leftSpeed: number;
    rightSpeed: number;
  } | null = null;
  private netTargetAge = 0;
  private readonly normalVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly tiltQuat = new THREE.Quaternion();
  private readonly yawQuat = new THREE.Quaternion();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpRay = new THREE.Ray();
  private readonly tmpHitboxRay = new THREE.Ray();
  private readonly tmpHitboxMatrix = new THREE.Matrix4();
  private readonly tmpQuatA = new THREE.Quaternion();
  private readonly tmpColliders: ObstacleCollider[] = [];
  private tracksSyncedOnce = false;
  private gearLodLevel: 0 | 1 | 2 = 0;
  private gearAccumDt = 0;

  /**
   * Updates entity visual culling tier from camera frustum & distance:
   * 0 = full-rate running gear, 1 = throttled ~18 Hz running gear, 2 = skip track/wheel animation & GPU matrix upload.
   */
  applyEntityCulling(offFrustum: boolean, distSq: number, zoomed: boolean) {
    if (this.isPlayer) {
      this.gearLodLevel = 0;
      return;
    }
    const nearSq = (zoomed ? 125 : 48) ** 2;
    const farSq = (zoomed ? 240 : 115) ** 2;
    this.gearLodLevel = offFrustum || distSq > farSq ? 2 : distSq > nearSq ? 1 : 0;
  }

  constructor(
    id: string,
    name: string,
    spec: TankSpec,
    template: GLTF,
    isPlayer: boolean,
    spawnIndex: number,
  ) {
    this.id = id;
    this.name = name;
    this.spec = spec;
    this.faction = spec.faction;
    this.isPlayer = isPlayer;
    this.isHuman = isPlayer;
    this.spawnIndex = spawnIndex;
    this.hp = spec.maxHp;

    const model = template.scene.clone(true);
    model.scale.setScalar(spec.scale);
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.material instanceof THREE.MeshStandardMaterial && isPaintedArmor(obj.material.name)) {
          this.armorMaterials.set(obj, obj.material);
        }
      }
    });
    this.root.add(model);

    const hullMachineGun = model.getObjectByName('T34_HullMG') ?? model.getObjectByName('Pz4_HullMG') ?? null;
    if (hullMachineGun) {
      hullMachineGun.rotation.order = 'YXZ';
    }
    this.hullMachineGun = hullMachineGun;

    this.coaxMgMuzzle = model.getObjectByName('CoaxMG_Muzzle') ?? null;
    this.roofMgYaw = model.getObjectByName('DShK_Yaw') ?? model.getObjectByName('AA_MG_Yaw') ?? null;
    this.roofMgPitch = model.getObjectByName('DShK_Pitch') ?? model.getObjectByName('AA_MG_Pitch') ?? null;
    this.roofMgMuzzle = model.getObjectByName('DShK_Muzzle') ?? model.getObjectByName('AA_MG_Muzzle') ?? null;
    const rearMgPivot = model.getObjectByName('RearMG_Pivot') ?? null;
    if (rearMgPivot) {
      rearMgPivot.rotation.order = 'YXZ';
    }
    this.rearMgPivot = rearMgPivot;
    this.rearMgMuzzle = model.getObjectByName('RearMG_Muzzle') ?? null;

    const hullMachineGunMuzzle = model.getObjectByName('HullMGMuzzle');
    if (hullMachineGunMuzzle) {
      this.hullMachineGunMuzzle = hullMachineGunMuzzle;
    } else {
      this.hullMachineGunMuzzle = new THREE.Object3D();
      const [x, y, z] = HULL_MG_MUZZLES[spec.id];
      this.hullMachineGunMuzzle.position.set(x, y, z);
      model.add(this.hullMachineGunMuzzle);
    }

    const leftClip = THREE.AnimationClip.findByName(template.animations, 'Tracks_Left');
    const rightClip = THREE.AnimationClip.findByName(template.animations, 'Tracks_Right');
    const tankNode = model.getObjectByName('Tank');
    const refSpeed = tankNode?.userData.track_reference_speed_mps;
    const turret = tankNode?.getObjectByName('Turret_Yaw');
    const barrel = turret?.getObjectByName('Barrel_Pitch');
    const minDeg = barrel?.userData.pitch_min_degrees;
    const maxDeg = barrel?.userData.pitch_max_degrees;

    const wheelRadius = tankNode?.userData.wheel_radius_m;
    const wheeled = Boolean(spec.drive.wheelbase);

    if (!turret || !barrel ||
      (wheeled ? !Number.isFinite(wheelRadius) || wheelRadius <= 0
        : !leftClip || !rightClip || !Number.isFinite(refSpeed) || refSpeed <= 0) ||
      !Number.isFinite(minDeg) || !Number.isFinite(maxDeg)) {
      throw new Error(`Invalid rig for tank ${spec.id}`);
    }

    this.mixer = new THREE.AnimationMixer(model);
    if (leftClip && rightClip) {
      this.leftTrack = this.mixer.clipAction(leftClip).play();
      this.rightTrack = this.mixer.clipAction(rightClip).play();
    }
    this.wheelRadius = wheeled ? wheelRadius * spec.scale : 0;
    if (wheeled) {
      for (const label of ['L', 'R']) {
        for (let i = 1; i <= 4; i++) {
          const wheel = model.getObjectByName(`Wheel_${label}_${i}`);
          const steer = model.getObjectByName(`Steer_${label}_${i}`);
          if (!wheel || !steer) throw new Error(`Missing road wheel for tank ${spec.id}`);
          this.roadWheels.push({ wheel, steer, side: label === 'L' ? -1 : 1 });
        }
      }
    }

    this.referenceSpeed = wheeled ? 1 : refSpeed * spec.scale;
    this.turret = turret;
    this.barrel = barrel;
    this.barrelRestPos = barrel.position.clone();
    this.minPitch = THREE.MathUtils.degToRad(spec.minPitchDeg);
    this.maxPitch = THREE.MathUtils.degToRad(spec.maxPitchDeg);

    model.updateMatrixWorld(true);
    const muzzle = barrel.getObjectByName('Muzzle');
    if (muzzle) {
      this.muzzle = barrel.worldToLocal(muzzle.getWorldPosition(new THREE.Vector3()));
    } else {
      const bounds = new THREE.Box3().setFromObject(barrel);
      const muzzleWorld = bounds.getCenter(new THREE.Vector3());
      muzzleWorld.x = bounds.min.x - 0.02;
      this.muzzle = barrel.worldToLocal(muzzleWorld);
    }

    // Measure hull and turret armor separately from the gun and decorative fittings,
    // and chassis-only bounds (excluding turret & barrel) for tank-vs-tank hull collision.
    const hullBounds = new THREE.Box3();
    const chassisBounds = new THREE.Box3();
    const turretBounds = new THREE.Box3();
    const barrelBounds = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const toTurret = turret.matrixWorld.clone().invert();
    const toBarrel = barrel.matrixWorld.clone().invert();
    const meshToTurret = new THREE.Matrix4();
    const meshToBarrel = new THREE.Matrix4();
    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      let cur: THREE.Object3D | null = obj;
      let inTurret = false;
      let inBarrel = false;
      while (cur) {
        if (cur === barrel) inBarrel = true;
        if (cur.userData.exclude_from_armor_bounds) return;
        if (cur === turret) inTurret = true;
        cur = cur.parent;
      }
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      const localBounds = obj.geometry.boundingBox;
      if (!localBounds) return;
      if (inBarrel) {
        meshToBarrel.multiplyMatrices(toBarrel, obj.matrixWorld);
        barrelBounds.union(meshBox.copy(localBounds).applyMatrix4(meshToBarrel));
        return;
      }
      meshBox.copy(localBounds).applyMatrix4(obj.matrixWorld);
      hullBounds.union(meshBox);
      if (inTurret) {
        meshToTurret.multiplyMatrices(toTurret, obj.matrixWorld);
        turretBounds.union(meshBox.copy(localBounds).applyMatrix4(meshToTurret));
      } else {
        chassisBounds.union(meshBox);
      }
    });
    if (hullBounds.isEmpty()) {
      hullBounds.set(
        new THREE.Vector3(-spec.hitRadius * 1.15, 0, -spec.hitRadius * 0.72),
        new THREE.Vector3(spec.hitRadius * 1.15, spec.hitRadius * 1.25, spec.hitRadius * 0.72),
      );
    }
    const hMin = hullBounds.min;
    const hMax = hullBounds.max;
    const hSize = hullBounds.getSize(new THREE.Vector3());
    const hCenter = hullBounds.getCenter(new THREE.Vector3());
    const activeChassis = chassisBounds.isEmpty() ? hullBounds : chassisBounds;
    const chassisSize = activeChassis.getSize(new THREE.Vector3());
    const chassisCenter = activeChassis.getCenter(new THREE.Vector3());
    this.hullHalfLength = Math.max(0.55, chassisSize.x * 0.45);
    this.hullHalfWidth = Math.max(0.4, chassisSize.z * 0.45);
    this.hullOffsetX = chassisCenter.x;
    this.hullOffsetZ = chassisCenter.z;

    const isT34 = spec.id === 't34';
    const isLight = spec.tankClass === 'light';
    const isSovietHeavy = spec.id === 'is2' || spec.id === 'kv2';
    const isKv2 = spec.id === 'kv2';
    const isTiger1 = spec.id === 'tiger1';
    const isHeavy = isSovietHeavy || isTiger1;
    // Local forward is -X, rear is +X, left/right are ±Z
    this.hitboxes.push(
      // Thick front glacis (heavy & sloped armor deflect more frontal damage)
      {
        zone: 'front',
        multiplier: isSovietHeavy ? 0.40 : isTiger1 ? 0.45 : isT34 ? 0.48 : isLight ? 0.85 : 0.55,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.08, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMin.x + hSize.x * 0.30, hMin.y + hSize.y * 0.72, hMax.z * 0.85),
        ),
      },
      // Vulnerable rear engine compartment
      {
        zone: 'engine',
        multiplier: isHeavy ? 1.40 : isT34 ? 1.35 : 1.5,
        box: new THREE.Box3(
          new THREE.Vector3(hMax.x - hSize.x * 0.30, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMax.x + 0.08, hMin.y + hSize.y * 0.74, hMax.z * 0.85),
        ),
      },
      // Left & right tracks
      {
        zone: 'tracks',
        multiplier: isHeavy ? 0.80 : isT34 ? 0.75 : 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.04, hMin.y - 0.05, hMin.z - 0.06),
          new THREE.Vector3(hMax.x + 0.04, hMin.y + hSize.y * 0.42, hMin.z + hSize.z * 0.24),
        ),
      },
      {
        zone: 'tracks',
        multiplier: isHeavy ? 0.80 : isT34 ? 0.75 : 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.04, hMin.y - 0.05, hMax.z - hSize.z * 0.24),
          new THREE.Vector3(hMax.x + 0.04, hMin.y + hSize.y * 0.42, hMax.z + 0.06),
        ),
      },
      // Gun barrel
      {
        zone: 'barrel',
        multiplier: 0.35,
        frame: barrel,
        box: barrelBounds.isEmpty()
          ? new THREE.Box3(
            new THREE.Vector3(Math.min(this.muzzle.x, -0.25) - 0.04, -0.11, -0.11),
            new THREE.Vector3(0.06, 0.11, 0.11),
          )
          : barrelBounds.clone().expandByScalar(0.03),
      },
      // Turret
      {
        zone: 'turret',
        multiplier: isKv2 ? 0.72 : isSovietHeavy ? 0.64 : isTiger1 ? 0.68 : isT34 ? 0.74 : 0.85,
        frame: turretBounds.isEmpty() ? undefined : turret,
        box: turretBounds.isEmpty() ? new THREE.Box3(
          new THREE.Vector3(hCenter.x - hSize.x * 0.28, hMin.y + hSize.y * 0.62, hCenter.z - hSize.z * 0.36),
          new THREE.Vector3(hCenter.x + hSize.x * 0.28, hMax.y + 0.08, hCenter.z + hSize.z * 0.36),
        ) : turretBounds,
      },
      // Mid-hull sides
      {
        zone: 'side',
        multiplier: isSovietHeavy ? 0.85 : isTiger1 ? 0.90 : isT34 ? 0.92 : 1.05,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x + hSize.x * 0.26, hMin.y + hSize.y * 0.36, hMin.z - 0.04),
          new THREE.Vector3(hMax.x - hSize.x * 0.26, hMin.y + hSize.y * 0.74, hMax.z + 0.04),
        ),
      },
    );

    if (!markerTextures[this.faction]) {
      markerTextures[this.faction] = makeMarkerTexture(this.faction);
    }
    const mat = new THREE.SpriteMaterial({
      map: markerTextures[this.faction],
      depthTest: false,
      transparent: true,
    });
    this.marker = new THREE.Sprite(mat);
    this.marker.raycast = () => {};
    this.marker.position.set(0, 1.55, 0);
    this.marker.scale.set(0.38, 0.38, 0.38);
    this.marker.visible = false;
    for (const side of ['L', 'R']) {
      const track = model.getObjectByName(`Track_${side}`);
      if (!track) continue;
      const links = track.children.filter(
        (child): child is THREE.Mesh => child instanceof THREE.Mesh && child.name.startsWith(`Tread_${side}_`),
      );
      const first = links[0];
      if (links.length < 2 || links.some((link) => link.geometry !== first.geometry || link.material !== first.material)) continue;

      const mesh = new THREE.InstancedMesh(first.geometry, first.material, links.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.raycast = () => {};
      for (const link of links) {
        link.visible = false;
        link.raycast = () => {};
      }
      track.add(mesh);
      this.trackBatches.push({ mesh, links });
    }
    this.syncTrackBatches();
    for (const { mesh } of this.trackBatches) {
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.25;
    }
    this.root.add(this.marker);

    this.spawn();
  }

  setMarkerVisible(visible: boolean) {
    this.marker.visible = visible;
  }

  setController(opts: { name: string; isPlayer: boolean; isHuman: boolean; peerId: string | null }) {
    this.name = opts.name;
    this.isPlayer = opts.isPlayer;
    this.isHuman = opts.isHuman;
    this.peerId = opts.peerId;
    if (opts.isPlayer) {
      this.marker.visible = false;
    }
  }

  deploySmoke() {
    if (!this.alive) return;
    this.smoke.deploy(this.pose, this.spec.smoke === 'launcher' ? this.turret.rotation.y : undefined);
  }

  consumeShell(): boolean {
    if (this.ammoCount <= 0) return false;
    this.ammoCount = Math.max(0, this.ammoCount - 1);
    return true;
  }

  switchShellType(next: ShellType) {
    this.shellType = next;
    this.ammoCount = MAX_TANK_AMMO;
    this.resupplyTimer = 0;
    this.smoke.replenish();
    this.reloadLeft = Math.max(this.reloadLeft, this.spec.reloadSeconds * 0.45);
  }

  resupplyFromCrate(dt: number): { ammoAdded: number; smokeRestored: boolean } {
    if (!this.alive) {
      this.resupplyTimer = 0;
      return { ammoAdded: 0, smokeRestored: false };
    }
    const needsAmmo = this.ammoCount < MAX_TANK_AMMO;
    const needsSmoke = this.smoke.used && this.smoke.exhaustAge === undefined;
    if (!needsAmmo && !needsSmoke) {
      this.resupplyTimer = 0;
      return { ammoAdded: 0, smokeRestored: false };
    }
    this.resupplyTimer += dt;
    if (this.resupplyTimer < 0.5) return { ammoAdded: 0, smokeRestored: false };
    this.resupplyTimer -= 0.5;
    let ammoAdded = 0;
    if (needsAmmo) {
      const next = Math.min(MAX_TANK_AMMO, this.ammoCount + 3);
      ammoAdded = next - this.ammoCount;
      this.ammoCount = next;
    }
    const smokeRestored = this.smoke.replenish();
    return { ammoAdded, smokeRestored };
  }

  exportSnapshot(): TankNetSnapshot {
    return {
      id: this.id,
      x: Number(this.pose.x.toFixed(3)),
      z: Number(this.pose.z.toFixed(3)),
      yaw: Number(this.pose.yaw.toFixed(4)),
      turretYaw: Number(this.turret.rotation.y.toFixed(4)),
      barrelPitch: Number((-this.barrel.rotation.z).toFixed(4)),
      roofMgYaw: this.roofMgYaw ? Number(this.roofMgYaw.rotation.y.toFixed(4)) : undefined,
      roofMgPitch: this.roofMgPitch ? Number((-this.roofMgPitch.rotation.z).toFixed(4)) : undefined,
      rearMgYaw: this.rearMgPivot ? Number(this.rearMgPivot.rotation.y.toFixed(4)) : undefined,
      rearMgPitch: this.rearMgPivot ? Number(this.rearMgPivot.rotation.z.toFixed(4)) : undefined,
      leftSpeed: Number(this.leftSpeed.toFixed(3)),
      rightSpeed: Number(this.rightSpeed.toFixed(3)),
      hp: this.hp,
      reloadLeft: Number(this.reloadLeft.toFixed(2)),
      shellType: this.shellType,
      ammoCount: this.ammoCount,
      smoke: this.smoke.snapshot(),
      alive: this.alive,
      respawnTimer: Number(this.respawnTimer.toFixed(2)),
      kills: this.kills,
      deaths: this.deaths,
      assists: this.assists,
      engineDamaged: this.engineDamaged,
      leftTrackDamaged: this.leftTrackDamaged,
      rightTrackDamaged: this.rightTrackDamaged,
      turretDamaged: this.turretDamaged || undefined,
      barrelDamaged: this.barrelDamaged || undefined,
      coaxTrackHits: this.coaxTrackHits.left || this.coaxTrackHits.right ? { ...this.coaxTrackHits } : undefined,
      occupiedBy: this.occupiedBy,
    };
  }

  applyNetworkSnapshot(
    snap: TankNetSnapshot,
    immediate = false,
    opts?: { skipPose?: boolean; preserveReload?: boolean },
  ) {
    const wasAlive = this.alive;
    this.hp = snap.hp;
    if (!opts?.preserveReload || snap.reloadLeft > 0) {
      this.reloadLeft = snap.reloadLeft;
    }
    if (!opts?.preserveReload) {
      if (snap.shellType === 'ap' || snap.shellType === 'he') {
        this.shellType = snap.shellType;
      }
      if (typeof snap.ammoCount === 'number') {
        this.ammoCount = Math.max(0, Math.min(MAX_TANK_AMMO, Math.round(snap.ammoCount)));
      }
    }
    this.smoke.applySnapshot(snap.smoke);
    this.alive = snap.alive;
    this.respawnTimer = snap.respawnTimer;
    this.kills = snap.kills;
    this.deaths = snap.deaths;
    this.assists = snap.assists;
    this.engineDamaged = snap.engineDamaged;
    this.leftTrackDamaged = snap.leftTrackDamaged;
    this.rightTrackDamaged = snap.rightTrackDamaged;
    this.turretDamaged = snap.turretDamaged ?? false;
    this.barrelDamaged = snap.barrelDamaged ?? false;
    this.coaxTrackHits.left = snap.coaxTrackHits?.left ?? 0;
    this.coaxTrackHits.right = snap.coaxTrackHits?.right ?? 0;
    this.occupiedBy = snap.occupiedBy;
    this.root.visible = this.alive;

    const jumpDistSq = (snap.x - this.pose.x) ** 2 + (snap.z - this.pose.z) ** 2;
    const respawned = !wasAlive && snap.alive;
    if (immediate || respawned || (!opts?.skipPose && jumpDistSq > 144)) {
      this.leftSpeed = snap.leftSpeed;
      this.rightSpeed = snap.rightSpeed;
      this.pose.x = snap.x;
      this.pose.z = snap.z;
      this.pose.yaw = snap.yaw;
      this.turret.rotation.y = snap.turretYaw;
      this.barrel.rotation.z = -THREE.MathUtils.clamp(snap.barrelPitch, this.minPitch, this.maxPitch);
      if (this.roofMgYaw && typeof snap.roofMgYaw === 'number') this.roofMgYaw.rotation.y = snap.roofMgYaw;
      if (this.roofMgPitch && typeof snap.roofMgPitch === 'number') this.roofMgPitch.rotation.z = -snap.roofMgPitch;
      if (this.rearMgPivot && typeof snap.rearMgYaw === 'number') this.rearMgPivot.rotation.y = snap.rearMgYaw;
      if (this.rearMgPivot && typeof snap.rearMgPitch === 'number') this.rearMgPivot.rotation.z = snap.rearMgPitch;
      this.netTarget = null;
      this.netTargetAge = 0;
      this.syncTransform();
      return;
    }

    if (opts?.skipPose) {
      // Local predicted player handles its own pose/speeds; clear stale interpolation target
      this.netTarget = null;
      this.netTargetAge = 0;
      return;
    }

    this.leftSpeed = snap.leftSpeed;
    this.rightSpeed = snap.rightSpeed;
    this.netTargetAge = 0;
    this.netTarget = {
      x: snap.x,
      z: snap.z,
      yaw: snap.yaw,
      turretYaw: snap.turretYaw,
      barrelPitch: snap.barrelPitch,
      roofMgYaw: snap.roofMgYaw,
      roofMgPitch: snap.roofMgPitch,
      rearMgYaw: snap.rearMgYaw,
      rearMgPitch: snap.rearMgPitch,
      leftSpeed: snap.leftSpeed,
      rightSpeed: snap.rightSpeed,
    };
  }

  stepRemoteVisual(dt: number, skipTurretAndBarrel = false) {
    if (!this.alive) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    this.recoil = Math.max(0, this.recoil - dt * 2.9);
    this.applyBarrelRecoilOffset();

    if (this.netTarget) {
      // Dead-reckon target between host snapshots so movement glides at full frame rate
      if (dt > 0 && this.netTargetAge < 0.16) {
        const extDt = Math.min(dt, 0.16 - this.netTargetAge);
        driveTank(
          this.netTarget,
          this.netTarget.leftSpeed,
          this.netTarget.rightSpeed,
          extDt,
          this.spec.drive.halfTrackWidth,
          this.spec.drive.wheelbase,
        );
        const limit = MAP_HALF - 2.5;
        this.netTarget.x = THREE.MathUtils.clamp(this.netTarget.x, -limit, limit);
        this.netTarget.z = THREE.MathUtils.clamp(this.netTarget.z, -limit, limit);
      }
      this.netTargetAge += dt;

      const blend = dt > 0 ? 1 - Math.exp(-15 * dt) : 1;
      this.pose.x = THREE.MathUtils.lerp(this.pose.x, this.netTarget.x, blend);
      this.pose.z = THREE.MathUtils.lerp(this.pose.z, this.netTarget.z, blend);
      const yawDiff = Math.atan2(
        Math.sin(this.netTarget.yaw - this.pose.yaw),
        Math.cos(this.netTarget.yaw - this.pose.yaw),
      );
      this.pose.yaw += yawDiff * blend;

      if (!skipTurretAndBarrel) {
        const turretDiff = Math.atan2(
          Math.sin(this.netTarget.turretYaw - this.turret.rotation.y),
          Math.cos(this.netTarget.turretYaw - this.turret.rotation.y),
        );
        this.turret.rotation.y += turretDiff * blend;
        const targetRotZ = -THREE.MathUtils.clamp(this.netTarget.barrelPitch, this.minPitch, this.maxPitch);
        this.barrel.rotation.z = THREE.MathUtils.lerp(this.barrel.rotation.z, targetRotZ, blend);
        if (this.roofMgYaw && typeof this.netTarget.roofMgYaw === 'number') {
          const roofDiff = Math.atan2(
            Math.sin(this.netTarget.roofMgYaw - this.roofMgYaw.rotation.y),
            Math.cos(this.netTarget.roofMgYaw - this.roofMgYaw.rotation.y),
          );
          this.roofMgYaw.rotation.y += roofDiff * blend;
        }
        if (this.roofMgPitch && typeof this.netTarget.roofMgPitch === 'number') {
          this.roofMgPitch.rotation.z = THREE.MathUtils.lerp(this.roofMgPitch.rotation.z, -this.netTarget.roofMgPitch, blend);
        }
        if (this.rearMgPivot && typeof this.netTarget.rearMgYaw === 'number') {
          this.rearMgPivot.rotation.y = THREE.MathUtils.lerp(this.rearMgPivot.rotation.y, this.netTarget.rearMgYaw, blend);
        }
        if (this.rearMgPivot && typeof this.netTarget.rearMgPitch === 'number') {
          this.rearMgPivot.rotation.z = THREE.MathUtils.lerp(this.rearMgPivot.rotation.z, this.netTarget.rearMgPitch, blend);
        }
      }
    }

    this.updateRunningGear(dt);
    this.syncTransform();
  }

  private updateRunningGear(dt: number, steeringInput = 0) {
    if (this.tracksSyncedOnce && this.gearLodLevel === 2) {
      this.gearAccumDt = 0;
      return;
    }

    let stepDt = dt;
    if (this.tracksSyncedOnce && this.gearLodLevel === 1) {
      this.gearAccumDt += dt;
      if (this.gearAccumDt < 0.055) return;
      stepDt = this.gearAccumDt;
      this.gearAccumDt = 0;
    } else {
      this.gearAccumDt = 0;
    }

    const moving = Math.abs(this.leftSpeed) > 1e-4 || Math.abs(this.rightSpeed) > 1e-4;
    if (moving || !this.tracksSyncedOnce) {
      this.leftTrack?.setEffectiveTimeScale(this.leftSpeed / this.referenceSpeed);
      this.rightTrack?.setEffectiveTimeScale(this.rightSpeed / this.referenceSpeed);
      this.mixer.update(stepDt);
      this.syncTrackBatches();
      this.tracksSyncedOnce = true;
    }

    if (this.roadWheels.length > 0 && (moving || Math.abs(steeringInput) > 1e-4 || Math.abs(this.roadWheels[0].steer.rotation.y) > 1e-4)) {
      const turnRate = (this.rightSpeed - this.leftSpeed) / (2 * this.spec.drive.halfTrackWidth);
      for (const { wheel, steer, side } of this.roadWheels) {
        const speed = side < 0 ? this.leftSpeed : this.rightSpeed;
        const curvature = Math.abs(speed) > 0.03
          ? turnRate / speed
          : wheelSteeringCurvature(0, steeringInput, this.spec.drive);
        const angle = Math.atan(-steer.position.x * curvature);
        steer.rotation.y = THREE.MathUtils.damp(steer.rotation.y, THREE.MathUtils.clamp(angle, -0.66, 0.66), 13, stepDt);
        wheel.rotation.y = (wheel.rotation.y + side * speed * stepDt / this.wheelRadius) % (2 * Math.PI);
      }
    }
  }

  private syncTrackBatches() {
    for (const { mesh, links } of this.trackBatches) {
      for (let i = 0; i < links.length; i++) {
        links[i].updateMatrix();
        mesh.setMatrixAt(i, links[i].matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    for (const { mesh } of this.trackBatches) mesh.dispose();
    this.setPaint('factory');
  }

  setPaint(paint: TankPaint) {
    if (this.appliedPaint === paint) return;
    this.appliedPaint = paint;
    const original = this.armorMaterials.values().next().value;
    this.paintMaterial?.dispose();
    this.paintMaterial = undefined;
    if (original && paint !== 'factory') {
      const material = original.clone();
      material.color.set(TANK_PAINTS[paint].colors[0]);
      if (isFabricPaint(paint)) {
        material.customProgramCacheKey = () => `tank-fabric-${paint}`;
        material.onBeforeCompile = (shader) => {
          shader.vertexShader = `${TANK_PAINT_VARYING}\n${shader.vertexShader}`.replace(
            '#include <begin_vertex>', '#include <begin_vertex>\nvTankPaintPosition = position;',
          );
          const albedo = fabricAlbedo(paint, (color) => new THREE.Color(color).toArray());
          shader.fragmentShader = `${TANK_PAINT_VARYING}\n${albedo}\n${shader.fragmentShader}`.replace(
            '#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = tankFabricAlbedo();',
          );
        };
      }
      this.paintMaterial = material;
    }
    for (const [mesh, material] of this.armorMaterials) mesh.material = this.paintMaterial ?? material;
  }

  setCustomSpawn(x: number, z: number, yaw: number) {
    this.customSpawn = { x, z, yaw };
  }

  spawn() {
    const slots = SPAWN_POINTS[this.faction];
    const baseSlot = slots[this.spawnIndex % slots.length];
    const row = Math.floor(this.spawnIndex / slots.length);
    const rowOffsetX = this.customSpawn ? 0 : (this.faction === 'germany' ? 5.6 : -5.6) * row;
    const slot = this.customSpawn ?? { x: baseSlot.x + rowOffsetX, z: baseSlot.z, yaw: baseSlot.yaw };
    this.pose.x = slot.x;
    this.pose.z = slot.z;
    this.pose.yaw = slot.yaw;
    this.leftSpeed = 0;
    this.rightSpeed = 0;
    this.turret.rotation.y = 0;
    this.barrel.rotation.z = 0;
    this.barrel.position.copy(this.barrelRestPos);
    for (const { wheel, steer } of this.roadWheels) {
      steer.rotation.y = 0;
      wheel.rotation.y = 0;
    }
    this.barrel.visible = true;
    if (this.hullMachineGun) {
      this.hullMachineGun.rotation.set(0, 0, 0);
    }
    if (this.hullMachineGun) {
      this.hullMachineGun.rotation.set(0, 0, 0);
    }
    if (this.roofMgYaw) {
      this.roofMgYaw.rotation.set(0, 0, 0);
    }
    if (this.roofMgPitch) {
      this.roofMgPitch.rotation.set(0, 0, 0);
    }
    if (this.rearMgPivot) {
      this.rearMgPivot.rotation.set(0, 0, 0);
    }
    this.hp = this.spec.maxHp;
    this.reloadLeft = 0;
    this.shellType = 'ap';
    this.ammoCount = MAX_TANK_AMMO;
    this.resupplyTimer = 0;
    this.smoke.respawn();
    this.recoil = 0;
    this.alive = true;
    this.respawnTimer = 0;
    this.engineDamaged = false;
    this.turretDamaged = false;
    this.barrelDamaged = false;
    this.repairTracks();
    this.aiAutoRepairTimer = 0;
    this.tracksSyncedOnce = false;
    this.root.visible = true;
    this.syncTransform();
    this.updateRunningGear(0);
  }

  triggerRecoil(strength = 1) {
    this.recoil = Math.min(1.2, Math.max(this.recoil, strength));
  }

  getTurretWorldYaw(): number {
    this.root.updateMatrixWorld(true);
    const dir = this.tmpVecA.set(-1, 0, 0).transformDirection(this.turret.matrixWorld);
    return Math.atan2(dir.z, -dir.x);
  }

  getBarrelElevationDeg(): number {
    this.root.updateMatrixWorld(true);
    const dir = this.tmpVecA.set(-1, 0, 0).transformDirection(this.barrel.matrixWorld).normalize();
    return THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(dir.y, -0.95, 0.95)));
  }

  /**
   * 2-axis world-space stabilizer: solves exact local turret yaw and barrel pitch
   * inside the hull's 3D quaternion frame so driving/turning/slopes never pull the gun off target.
   */
  aimTurretAtWorldPoint(dt: number, worldPoint: THREE.Vector3) {
    this.root.updateMatrixWorld(true);
    const turretWorldPos = this.turret.getWorldPosition(this.tmpVecA);
    const worldDir = this.tmpVecB.copy(worldPoint).sub(turretWorldPos);
    if (worldDir.lengthSq() < 0.01) return;
    worldDir.normalize();

    const hullParent = this.turret.parent ?? this.root;
    hullParent.getWorldQuaternion(this.tmpQuatA);
    const localDir = worldDir.applyQuaternion(this.tmpQuatA.invert());

    const desiredYaw = Math.atan2(localDir.z, -localDir.x);
    const yawDiff = Math.atan2(
      Math.sin(desiredYaw - this.turret.rotation.y),
      Math.cos(desiredYaw - this.turret.rotation.y),
    );
    const turretScale = this.turretDamaged ? 0.3 : 1;
    const maxYawStep = this.spec.turretTurnSpeed * turretScale * dt;
    const yawStep = Math.abs(yawDiff) < 0.0001
      ? 0
      : THREE.MathUtils.clamp(yawDiff, -maxYawStep, maxYawStep);
    this.turret.rotation.y += yawStep;

    const horiz = Math.hypot(localDir.x, localDir.z);
    const desiredPitch = THREE.MathUtils.clamp(
      Math.atan2(localDir.y, Math.max(0.01, horiz)),
      this.minPitch,
      this.maxPitch,
    );
    const currentPitch = -this.barrel.rotation.z;
    const maxPitchStep = this.spec.barrelElevationSpeed * turretScale * dt;
    const pitchDiff = desiredPitch - currentPitch;
    const nextPitch = Math.abs(pitchDiff) < 0.0001
      ? desiredPitch
      : currentPitch + THREE.MathUtils.clamp(pitchDiff, -maxPitchStep, maxPitchStep);
    this.barrel.rotation.z = -THREE.MathUtils.clamp(nextPitch, this.minPitch, this.maxPitch);
    this.applyBarrelRecoilOffset();
    this.root.updateMatrixWorld(true);
  }

  aimMachineGunAtWorldPoint(dt: number, worldPoint: THREE.Vector3 | null, slot: TankMachineGunSlot = 'coax') {
    const blend = dt > 0 ? 1 - Math.exp(-18 * dt) : 1;

    // 1. Roof AA MG (IS-2 DShK): full 360° yaw on DShK_Yaw + pitch on DShK_Pitch inside Turret_Yaw frame
    if (this.roofMgYaw && this.roofMgPitch) {
      if (worldPoint && slot === 'coax') {
        this.root.updateMatrixWorld(true);
        const origin = this.roofMgPitch.getWorldPosition(this.tmpVecA);
        const direction = this.tmpVecB.copy(worldPoint).sub(origin);
        if (direction.lengthSq() >= 1e-10) {
          const inverseTurret = this.turret.getWorldQuaternion(this.tmpQuatA).invert();
          const local = direction.applyQuaternion(inverseTurret);
          const horizontal = Math.hypot(local.x, local.z);
          const desiredYaw = horizontal > 1e-6 ? Math.atan2(local.z, -local.x) : this.roofMgYaw.rotation.y;
          const arc = this.spec.machineGunArc;
          const pitchDeg = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
          const targetPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, arc.minPitchDeg, arc.maxPitchDeg));

          const yawDiff = Math.atan2(
            Math.sin(desiredYaw - this.roofMgYaw.rotation.y),
            Math.cos(desiredYaw - this.roofMgYaw.rotation.y),
          );
          const maxStep = dt > 0 ? THREE.MathUtils.degToRad(240) * dt : Math.PI;
          const step = Math.abs(yawDiff) < 1e-4 ? yawDiff : THREE.MathUtils.clamp(yawDiff, -maxStep, maxStep);
          this.roofMgYaw.rotation.y += step;
          this.roofMgPitch.rotation.z = THREE.MathUtils.lerp(this.roofMgPitch.rotation.z, -targetPitch, blend);
          this.root.updateMatrixWorld(true);
        }
      }
    }

    // 2. Rear Turret MG (IS-2 DT): T-34-like firing arc facing turret rear (+X)
    if (this.rearMgPivot && this.spec.rearMachineGunArc) {
      let targetYaw = 0;
      let targetPitch = 0;
      if (worldPoint && slot === 'rear_mg') {
        this.root.updateMatrixWorld(true);
        const origin = this.rearMgPivot.getWorldPosition(this.tmpVecA);
        const direction = this.tmpVecB.copy(worldPoint).sub(origin);
        if (direction.lengthSq() >= 1e-10) {
          const inverseTurret = this.turret.getWorldQuaternion(this.tmpQuatA).invert();
          const local = direction.applyQuaternion(inverseTurret);
          const horizontal = Math.hypot(local.x, local.z);
          // RearMG_Pivot forward axis is +X inside Turret_Yaw
          const yawDeg = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(-local.z, local.x)) : 0;
          const pitchDeg = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
          const arc = this.spec.rearMachineGunArc;
          const halfTraverse = arc.traverseDeg / 2;
          targetYaw = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(yawDeg, -halfTraverse, halfTraverse));
          targetPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, arc.minPitchDeg, arc.maxPitchDeg));
        }
      }
      this.rearMgPivot.rotation.y = THREE.MathUtils.lerp(this.rearMgPivot.rotation.y, targetYaw, blend);
      this.rearMgPivot.rotation.z = THREE.MathUtils.lerp(this.rearMgPivot.rotation.z, targetPitch, blend);
      if (worldPoint && slot === 'rear_mg') this.root.updateMatrixWorld(true);
    }

    // 3. Hull MG (Dedicated 'hull_mg' on Panzer IV H; primary 'coax' on T-34 / Tiger I)
    if (!this.hullMachineGun) return;
    const hullSlot: TankMachineGunSlot = this.spec.hullMachineGunArc ? 'hull_mg' : 'coax';
    const hullArc = this.spec.hullMachineGunArc ?? this.spec.machineGunArc;
    let targetYaw = 0;
    let targetPitch = 0;
    if (worldPoint && slot === hullSlot) {
      const origin = this.hullMachineGunMuzzle.getWorldPosition(this.tmpVecA);
      const direction = this.tmpVecB.copy(worldPoint).sub(origin);
      if (direction.lengthSq() >= 1e-10) {
        const inverseHull = this.root.getWorldQuaternion(this.tmpQuatA).invert();
        const local = direction.applyQuaternion(inverseHull);
        const horizontal = Math.hypot(local.x, local.z);
        const yawDeg = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(local.z, -local.x)) : 0;
        const pitchDeg = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
        const halfTraverse = hullArc.traverseDeg / 2;
        targetYaw = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(yawDeg, -halfTraverse, halfTraverse));
        targetPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, hullArc.minPitchDeg, hullArc.maxPitchDeg));
      }
    }
    this.hullMachineGun.rotation.y = THREE.MathUtils.lerp(this.hullMachineGun.rotation.y, targetYaw, blend);
    this.hullMachineGun.rotation.z = THREE.MathUtils.lerp(this.hullMachineGun.rotation.z, -targetPitch, blend);
  }

  private applyBarrelRecoilOffset() {
    const kick = Math.pow(Math.max(0, this.recoil), 1.5) * 0.22;
    const pitch = -this.barrel.rotation.z;
    this.barrel.position.set(
      this.barrelRestPos.x + Math.cos(pitch) * kick,
      this.barrelRestPos.y - Math.sin(pitch) * kick,
      this.barrelRestPos.z,
    );
  }

  testSegmentHit(worldStart: THREE.Vector3, worldEnd: THREE.Vector3): HitboxResult | null {
    if (!this.alive) return null;
    this.root.updateMatrixWorld(true);
    const localStart = this.tmpVecA.copy(worldStart);
    const localEnd = this.tmpVecB.copy(worldEnd);
    this.root.worldToLocal(localStart);
    this.root.worldToLocal(localEnd);

    const dir = this.tmpVecC.copy(localEnd).sub(localStart);
    const segLen = dir.length();
    if (segLen < 1e-5) return null;
    dir.divideScalar(segLen);
    this.tmpRay.set(localStart, dir);

    let bestDistSq = segLen * segLen + 0.04;
    let bestBox: ArmorBox | null = null;
    const hitPt = new THREE.Vector3();
    const bestLocalPt = new THREE.Vector3();

    for (const hb of this.hitboxes) {
      const ray = hb.frame
        ? this.tmpHitboxRay.copy(this.tmpRay).applyMatrix4(
          this.tmpHitboxMatrix.copy(hb.frame.matrixWorld).invert().multiply(this.root.matrixWorld),
        )
        : this.tmpRay;
      if (ray.intersectBox(hb.box, hitPt)) {
        if (hb.frame) hitPt.applyMatrix4(this.tmpHitboxMatrix.invert());
        const dSq = hitPt.distanceToSquared(localStart);
        if (dSq <= bestDistSq) {
          bestDistSq = dSq;
          bestBox = hb;
          bestLocalPt.copy(hitPt);
        }
      }
    }

    if (!bestBox) return null;
    const worldPoint = this.root.localToWorld(bestLocalPt.clone());
    const trackSide = bestBox.zone === 'tracks'
      ? (bestLocalPt.z >= 0 ? 'left' : 'right')
      : undefined;
    return { zone: bestBox.zone, multiplier: bestBox.multiplier, worldPoint, trackSide };
  }

  /**
   * Fast O(1) ray intersection against the 7 analytical ArmorBoxes (with a tight bounding-sphere pre-reject),
   * avoiding expensive CPU triangle traversal on high-poly GLTF tank meshes every frame.
   */
  raycastHitbox(worldRay: THREE.Ray, maxDist: number): {
    distance: number;
    point: THREE.Vector3;
    normal: THREE.Vector3;
    zone: ArmorZone;
    multiplier: number;
  } | null {
    if (!this.alive) return null;

    const cx = this.root.position.x;
    const cy = this.root.position.y + 0.55;
    const cz = this.root.position.z;
    const boundR = this.spec.hitRadius * 2.2 + 0.9;
    const dx = cx - worldRay.origin.x;
    const dy = cy - worldRay.origin.y;
    const dz = cz - worldRay.origin.z;
    const proj = dx * worldRay.direction.x + dy * worldRay.direction.y + dz * worldRay.direction.z;
    if (proj < -boundR || proj > maxDist + boundR) return null;
    const perpSq = dx * dx + dy * dy + dz * dz - proj * proj;
    if (perpSq > boundR * boundR) return null;

    this.root.updateMatrixWorld(true);
    let bestDist = maxDist;
    let bestBox: ArmorBox | null = null;
    const bestPoint = new THREE.Vector3();
    const bestNormal = new THREE.Vector3(0, 1, 0);

    for (const hb of this.hitboxes) {
      const frameObj = hb.frame ?? this.root;
      this.tmpHitboxMatrix.copy(frameObj.matrixWorld).invert();
      this.tmpHitboxRay.copy(worldRay).applyMatrix4(this.tmpHitboxMatrix);
      if (!this.tmpHitboxRay.intersectBox(hb.box, this.tmpVecA)) continue;

      this.tmpVecB.copy(this.tmpVecA).applyMatrix4(frameObj.matrixWorld);
      const dist = this.tmpVecB.distanceTo(worldRay.origin);
      if (dist > bestDist) continue;

      bestDist = dist;
      bestBox = hb;
      bestPoint.copy(this.tmpVecB);

      const { min, max } = hb.box;
      const px = this.tmpVecA.x;
      const py = this.tmpVecA.y;
      const pz = this.tmpVecA.z;
      let minFace = Math.abs(px - min.x);
      this.tmpVecC.set(-1, 0, 0);
      const dMaxX = Math.abs(max.x - px);
      if (dMaxX < minFace) { minFace = dMaxX; this.tmpVecC.set(1, 0, 0); }
      const dMinY = Math.abs(py - min.y);
      if (dMinY < minFace) { minFace = dMinY; this.tmpVecC.set(0, -1, 0); }
      const dMaxY = Math.abs(max.y - py);
      if (dMaxY < minFace) { minFace = dMaxY; this.tmpVecC.set(0, 1, 0); }
      const dMinZ = Math.abs(pz - min.z);
      if (dMinZ < minFace) { minFace = dMinZ; this.tmpVecC.set(0, 0, -1); }
      const dMaxZ = Math.abs(max.z - pz);
      if (dMaxZ < minFace) { this.tmpVecC.set(0, 0, 1); }

      bestNormal.copy(this.tmpVecC).transformDirection(frameObj.matrixWorld).normalize();
    }

    if (!bestBox) return null;
    return {
      distance: bestDist,
      point: bestPoint,
      normal: bestNormal,
      zone: bestBox.zone,
      multiplier: bestBox.multiplier,
    };
  }

  repairTracks() {
    this.leftTrackDamaged = false;
    this.rightTrackDamaged = false;
    this.coaxTrackHits.left = this.coaxTrackHits.right = 0;
  }

  applyCoaxTrackHit(side: 'left' | 'right'): boolean {
    if (!this.alive || (side === 'left' ? this.leftTrackDamaged : this.rightTrackDamaged)) return false;
    if (++this.coaxTrackHits[side] < COAX_HITS_TO_BREAK_TRACK) return false;
    this.breakTrack(side);
    this.restartAiRepair();
    return true;
  }

  private breakTrack(side: 'left' | 'right') {
    if (side === 'left') this.leftTrackDamaged = true;
    else this.rightTrackDamaged = true;
    this.coaxTrackHits[side] = 0;
  }

  private restartAiRepair() {
    if (!this.isPlayer && this.occupiedBy === 'ai') {
      this.aiAutoRepairTimer = (this.engineDamaged ? 8.0 : 0) +
        (this.leftTrackDamaged ? 3.5 : 0) +
        (this.rightTrackDamaged ? 3.5 : 0) +
        (this.turretDamaged ? 4.5 : 0) +
        (this.barrelDamaged ? 5.0 : 0);
    }
  }

  applyDamage(amount: number, zone?: ArmorZone, trackSide?: 'left' | 'right'): boolean {
    if (!this.alive || amount <= 0) return false;
    if (zone === 'engine') {
      this.engineDamaged = true;
    } else if (zone === 'turret') {
      this.turretDamaged = true;
    } else if (zone === 'barrel') {
      this.barrelDamaged = true;
    } else if (zone === 'tracks') {
      if (trackSide !== 'right') this.breakTrack('left');
      if (trackSide !== 'left') this.breakTrack('right');
    }
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.alive = false;
      this.aiAutoRepairTimer = 0;
      this.respawnTimer = RESPAWN_SECONDS;
      this.leftSpeed = 0;
      this.rightSpeed = 0;
      this.root.visible = false;
      return true;
    }
    this.restartAiRepair();
    return false;
  }

  getMuzzleWorld() {
    this.root.updateMatrixWorld(true);
    const origin = this.barrel.localToWorld(this.muzzle.clone());
    const direction = new THREE.Vector3(-1, 0, 0).transformDirection(this.barrel.matrixWorld).normalize();
    return { origin, direction };
  }

  getMachineGunMuzzleWorld(aimPoint: THREE.Vector3, slot: TankMachineGunSlot = 'coax') {
    return this.getMachineGunAim(aimPoint, slot);
  }

  getMachineGunAim(aimPoint: THREE.Vector3, slot: TankMachineGunSlot = 'coax') {
    this.root.updateMatrixWorld(true);
    const tolerance = 0.0001; // Account for rounding in the server's hull transform.

    // Coaxial turret MG rigidly mounted beside main gun (Panzer IV H, Puma, BT-7)
    if (this.coaxMgMuzzle && (slot === 'turret_mg' || (slot === 'coax' && (this.spec.id === 'puma' || this.spec.id === 'bt7')))) {
      const origin = this.coaxMgMuzzle.getWorldPosition(new THREE.Vector3());
      const direction = new THREE.Vector3(-1, 0, 0).transformDirection(this.barrel.matrixWorld).normalize();
      return { origin, direction, withinArc: true };
    }

    // Rear turret MG (IS-2 DT, facing +X inside Turret_Yaw frame with T-34-like arc)
    if (slot === 'rear_mg' && this.rearMgMuzzle && this.spec.rearMachineGunArc) {
      const origin = this.rearMgMuzzle.getWorldPosition(new THREE.Vector3());
      const direction = aimPoint.clone().sub(origin);
      const inverseTurret = this.turret.getWorldQuaternion(this.tmpQuatA).invert();
      const local = this.tmpVecA.copy(direction).applyQuaternion(inverseTurret);
      const horizontal = Math.hypot(local.x, local.z);
      const yaw = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(-local.z, local.x)) : 0;
      const pitch = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
      const arc = this.spec.rearMachineGunArc;
      const halfTraverse = arc.traverseDeg / 2;
      const withinArc = direction.lengthSq() >= 1e-10 && Math.abs(yaw) <= halfTraverse + tolerance
        && pitch >= arc.minPitchDeg - tolerance && pitch <= arc.maxPitchDeg + tolerance;
      if (withinArc) return { origin, direction: direction.normalize(), withinArc };

      const limitedYaw = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(yaw, -halfTraverse, halfTraverse));
      const limitedPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitch, arc.minPitchDeg, arc.maxPitchDeg));
      const flat = Math.cos(limitedPitch);
      direction.set(Math.cos(limitedYaw) * flat, Math.sin(limitedPitch), -Math.sin(limitedYaw) * flat)
        .applyQuaternion(inverseTurret.invert());
      return { origin, direction, withinArc };
    }

    // Roof AA MG (IS-2 DShK, full 360° yaw inside Turret_Yaw frame)
    if (slot === 'coax' && this.roofMgMuzzle) {
      const origin = this.roofMgMuzzle.getWorldPosition(new THREE.Vector3());
      const direction = aimPoint.clone().sub(origin);
      const inverseTurret = this.turret.getWorldQuaternion(this.tmpQuatA).invert();
      const local = this.tmpVecA.copy(direction).applyQuaternion(inverseTurret);
      const horizontal = Math.hypot(local.x, local.z);
      const yaw = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(local.z, -local.x)) : 0;
      const pitch = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
      const arc = this.spec.machineGunArc;
      const full360 = arc.traverseDeg >= 360;
      const halfTraverse = arc.traverseDeg / 2;
      const withinArc = direction.lengthSq() >= 1e-10
        && (full360 || Math.abs(yaw) <= halfTraverse + tolerance)
        && pitch >= arc.minPitchDeg - tolerance && pitch <= arc.maxPitchDeg + tolerance;
      if (withinArc) return { origin, direction: direction.normalize(), withinArc };

      const limitedYaw = THREE.MathUtils.degToRad(full360 ? yaw : THREE.MathUtils.clamp(yaw, -halfTraverse, halfTraverse));
      const limitedPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitch, arc.minPitchDeg, arc.maxPitchDeg));
      const flat = Math.cos(limitedPitch);
      direction.set(-Math.cos(limitedYaw) * flat, Math.sin(limitedPitch), Math.sin(limitedYaw) * flat)
        .applyQuaternion(inverseTurret.invert());
      return { origin, direction, withinArc };
    }

    // Standard / Bow Hull MG (T-34 / Tiger I on 'coax'; Panzer IV H on 'hull_mg')
    const origin = this.hullMachineGunMuzzle.getWorldPosition(new THREE.Vector3());
    const direction = aimPoint.clone().sub(origin);
    const inverseHull = this.root.getWorldQuaternion(this.tmpQuatA).invert();
    const local = this.tmpVecA.copy(direction).applyQuaternion(inverseHull);
    const horizontal = Math.hypot(local.x, local.z);
    const yaw = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(local.z, -local.x)) : 0;
    const pitch = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
    const arc = this.spec.hullMachineGunArc ?? this.spec.machineGunArc;
    const halfTraverse = arc.traverseDeg / 2;
    const withinArc = direction.lengthSq() >= 1e-10 && Math.abs(yaw) <= halfTraverse + tolerance
      && pitch >= arc.minPitchDeg - tolerance && pitch <= arc.maxPitchDeg + tolerance;
    if (withinArc) return { origin, direction: direction.normalize(), withinArc };

    const limitedYaw = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(yaw, -halfTraverse, halfTraverse));
    const limitedPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitch, arc.minPitchDeg, arc.maxPitchDeg));
    const flat = Math.cos(limitedPitch);
    direction.set(-Math.cos(limitedYaw) * flat, Math.sin(limitedPitch), Math.sin(limitedYaw) * flat)
      .applyQuaternion(inverseHull.invert());
    return { origin, direction, withinArc };
  }

  step(
    dt: number,
    throttle: number,
    steer: number,
    yawChange: number,
    nextPitch: number,
    colliders:
      | ReadonlyArray<ObstacleCollider>
      | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
    others: ReadonlyArray<TankActor>,
  ): number {
    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      if (this.respawnTimer === 0) {
        this.spawn();
      }
      return 0;
    }

    this.reloadLeft = Math.max(0, this.reloadLeft - dt);
    this.recoil = Math.max(0, this.recoil - dt * 2.9);
    if (!this.isPlayer && this.occupiedBy === 'ai' && this.aiAutoRepairTimer > 0) {
      this.aiAutoRepairTimer = Math.max(0, this.aiAutoRepairTimer - dt);
      if (this.aiAutoRepairTimer === 0) {
        this.engineDamaged = false;
        this.turretDamaged = false;
        this.barrelDamaged = false;
        this.repairTracks();
      }
    }
    this.turret.rotation.y += yawChange;
    this.barrel.rotation.z = -THREE.MathUtils.clamp(nextPitch, this.minPitch, this.maxPitch);
    this.applyBarrelRecoilOffset();

    const slopeFactor = trackSlopeFactor(this.pose, throttle, this.leftSpeed + this.rightSpeed, getTerrainHeight);

    const speeds = updateDriveSpeeds(this.leftSpeed, this.rightSpeed, throttle, steer, this.spec.drive, slopeFactor, dt, this);
    this.leftSpeed = speeds.left;
    this.rightSpeed = speeds.right;

    const linearSpeed = driveTank(
      this.pose,
      this.leftSpeed,
      this.rightSpeed,
      dt,
      this.spec.drive.halfTrackWidth,
      this.spec.drive.wheelbase,
    );

    this.resolveCollisions(colliders, others);

    this.updateRunningGear(dt, steer);
    this.syncTransform();
    return linearSpeed;
  }

  private resolveCollisions(
    colliders:
      | ReadonlyArray<ObstacleCollider>
      | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
    others: ReadonlyArray<TankActor>,
  ) {
    const limit = MAP_HALF - 2.5;
    this.pose.x = THREE.MathUtils.clamp(this.pose.x, -limit, limit);
    this.pose.z = THREE.MathUtils.clamp(this.pose.z, -limit, limit);

    const r = this.spec.hitRadius;
    const nearby = typeof colliders === 'function'
      ? colliders(this.pose.x, this.pose.z, r + 2.5, this.tmpColliders)
      : colliders;
    for (const obs of nearby) {
      const dx = this.pose.x - obs.x;
      const dz = this.pose.z - obs.z;
      const minD = r + obs.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        this.pose.x += (dx / d) * push;
        this.pose.z += (dz / d) * push;
      }
    }

    const ax1x = -Math.cos(this.pose.yaw);
    const ax1z = Math.sin(this.pose.yaw);
    const az1x = Math.sin(this.pose.yaw);
    const az1z = Math.cos(this.pose.yaw);
    const cxA = this.pose.x - ax1x * this.hullOffsetX + az1x * this.hullOffsetZ;
    const czA = this.pose.z - ax1z * this.hullOffsetX + az1z * this.hullOffsetZ;

    for (const other of others) {
      if (other === this || !other.alive) continue;
      const ax2x = -Math.cos(other.pose.yaw);
      const ax2z = Math.sin(other.pose.yaw);
      const az2x = Math.sin(other.pose.yaw);
      const az2z = Math.cos(other.pose.yaw);
      const cxB = other.pose.x - ax2x * other.hullOffsetX + az2x * other.hullOffsetZ;
      const czB = other.pose.z - ax2z * other.hullOffsetX + az2z * other.hullOffsetZ;

      const dx = cxA - cxB;
      const dz = czA - czB;
      const maxBroad = this.hullHalfLength + other.hullHalfLength + 0.5;
      if (dx * dx + dz * dz > maxBroad * maxBroad) continue;

      const axes: ReadonlyArray<[number, number]> = [
        [ax1x, ax1z],
        [az1x, az1z],
        [ax2x, ax2z],
        [az2x, az2z],
      ];

      let minOverlap = Infinity;
      let pushX = 0;
      let pushZ = 0;
      let separated = false;

      for (const [ux, uz] of axes) {
        const projA =
          this.hullHalfLength * Math.abs(ux * ax1x + uz * ax1z) +
          this.hullHalfWidth * Math.abs(ux * az1x + uz * az1z);
        const projB =
          other.hullHalfLength * Math.abs(ux * ax2x + uz * ax2z) +
          other.hullHalfWidth * Math.abs(ux * az2x + uz * az2z);
        const centerDist = Math.abs(dx * ux + dz * uz);
        const overlap = projA + projB - centerDist;
        if (overlap <= 0) {
          separated = true;
          break;
        }
        if (overlap < minOverlap) {
          minOverlap = overlap;
          const sign = dx * ux + dz * uz >= 0 ? 1 : -1;
          pushX = ux * sign;
          pushZ = uz * sign;
        }
      }

      if (!separated && minOverlap > 0.0001) {
        const push = minOverlap * 0.5;
        this.pose.x += pushX * push;
        this.pose.z += pushZ * push;
      }
    }
  }

  syncTransform() {
    const y = getTerrainHeight(this.pose.x, this.pose.z);
    this.root.position.set(this.pose.x, y, this.pose.z);
    getTerrainNormal(this.pose.x, this.pose.z, this.normalVec);
    this.tiltQuat.setFromUnitVectors(this.upVec, this.normalVec);
    this.yawQuat.setFromAxisAngle(this.upVec, this.pose.yaw);
    this.root.quaternion.copy(this.tiltQuat).multiply(this.yawQuat);
  }
}
