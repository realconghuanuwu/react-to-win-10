import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { RESPAWN_SECONDS, WORLD_SCALE } from './tankActor';
import {
  getTerrainHeight,
  getTerrainNormal,
  MAP_HALF,
  type Faction,
  type ObstacleCollider,
} from './worldMap';
import type { PlaneNetSnapshot } from './multiplayerTypes';

export type PlaneId = 'bf109k4' | 'la11';
export type PlaneWeaponSlot = 'mg' | 'cannon';
export type PlaneHitZone = 'engine' | 'fuselage' | 'wings';

export interface PlaneWeaponSpec {
  label: string;
  shortLabel: string;
  caliberLabel: string;
  damageAir: number;
  damageGround: number;
  damageInfantry: number;
  rateOfFire: number; // rounds per second across active barrels
  muzzleSpeed: number; // world units / s
  isAutocannon: boolean;
  muzzleBones: readonly string[];
  maxAmmo: number; // 0 = heat-based unlimited belt
  reloadSeconds: number;
  heatPerShot: number;
  coolPerSecond: number;
}

export interface PlaneSpec {
  id: PlaneId;
  faction: Faction;
  label: string;
  roleLabel: string;
  url: string;
  scale: number;
  maxHp: number;
  hitRadius: number;
  // Real-world speeds in km/h (converted to world u/s via / (3.6 * WORLD_SCALE))
  minSpeedKmh: number;
  cruiseSpeedKmh: number;
  maxSpeedKmh: number;
  wepSpeedKmh: number;
  maxPitchRate: number; // rad/s
  maxRollRate: number; // rad/s
  maxYawRate: number; // rad/s
  wingSpanLocal: number; // half-span in model meters
  weapons: Record<PlaneWeaponSlot, PlaneWeaponSpec>;
}

export const AIRSPACE_SOFT_BOUND = MAP_HALF + 210; // 510 world units
export const AIRSPACE_HARD_BOUND = MAP_HALF + 260; // 560 world units
export const AIR_SPAWN_OFFSET = MAP_HALF + 130; // 430 world units behind base
export const AIR_SPAWN_ALTITUDE = 62; // ~186m real altitude above base
export const AIR_CEILING = 165; // ~495m real ceiling
export const PLANE_RESPAWN_SECONDS = 40;

export function kmhToWorldSpeed(kmh: number): number {
  return kmh / (3.6 * WORLD_SCALE);
}

export function worldSpeedToKmh(speed: number): number {
  return speed * 3.6 * WORLD_SCALE;
}

export const PLANE_SPECS: Record<PlaneId, PlaneSpec> = {
  bf109k4: {
    id: 'bf109k4',
    faction: 'germany',
    label: 'Bf 109 K-4',
    roleLabel: 'FIGHTER',
    url: 'assets/compact-field/bf109-k4.glb',
    scale: 1 / WORLD_SCALE,
    maxHp: 520,
    hitRadius: 1.85,
    minSpeedKmh: 125,
    cruiseSpeedKmh: 250,
    maxSpeedKmh: 350,
    wepSpeedKmh: 405,
    maxPitchRate: 1.55,
    maxRollRate: 3.1,
    maxYawRate: 0.62,
    wingSpanLocal: 4.72,
    weapons: {
      mg: {
        label: '2× 13mm MG 131',
        shortLabel: '13MM MG',
        caliberLabel: '13mm HEI-T',
        damageAir: 18,
        damageGround: 0,
        damageInfantry: 24,
        rateOfFire: 15,
        muzzleSpeed: 270,
        isAutocannon: false,
        muzzleBones: ['Gun_Cowling_L', 'Gun_Cowling_R'],
        maxAmmo: 0,
        reloadSeconds: 0,
        heatPerShot: 0.036,
        coolPerSecond: 0.28,
      },
      cannon: {
        label: '30mm MK 108 + 2× 20mm MG 151',
        shortLabel: '30/20MM',
        caliberLabel: '30mm Minengeschoß',
        damageAir: 50,
        damageGround: 22,
        damageInfantry: 90,
        rateOfFire: 4.2,
        muzzleSpeed: 205,
        isAutocannon: true,
        muzzleBones: ['Gun_Nose', 'Gun_Wing_L', 'Gun_Wing_R'],
        maxAmmo: 90,
        reloadSeconds: 5.5,
        heatPerShot: 0.045,
        coolPerSecond: 0.26,
      },
    },
  },
  la11: {
    id: 'la11',
    faction: 'soviet',
    label: 'La-11',
    roleLabel: 'FIGHTER',
    url: 'assets/compact-field/la11.glb',
    scale: 1 / WORLD_SCALE,
    maxHp: 560,
    hitRadius: 1.85,
    minSpeedKmh: 120,
    cruiseSpeedKmh: 260,
    maxSpeedKmh: 365,
    wepSpeedKmh: 420,
    maxPitchRate: 1.68,
    maxRollRate: 3.35,
    maxYawRate: 0.68,
    wingSpanLocal: 4.88,
    weapons: {
      mg: {
        label: '2× 23mm NS-23 (Paired)',
        shortLabel: '23MM PAIR',
        caliberLabel: '23mm HEI-T',
        damageAir: 22,
        damageGround: 0,
        damageInfantry: 28,
        rateOfFire: 13.5,
        muzzleSpeed: 280,
        isAutocannon: false,
        muzzleBones: ['Gun_Muzzle_L', 'Gun_Muzzle_R'],
        maxAmmo: 0,
        reloadSeconds: 0,
        heatPerShot: 0.040,
        coolPerSecond: 0.28,
      },
      cannon: {
        label: '3× 23mm NS-23 Salvo',
        shortLabel: '3×23MM',
        caliberLabel: '23mm AP-I / HE',
        damageAir: 46,
        damageGround: 23,
        damageInfantry: 84,
        rateOfFire: 4.8,
        muzzleSpeed: 225,
        isAutocannon: true,
        muzzleBones: ['Gun_Muzzle_C', 'Gun_Muzzle_L', 'Gun_Muzzle_R'],
        maxAmmo: 105,
        reloadSeconds: 5.2,
        heatPerShot: 0.04,
        coolPerSecond: 0.28,
      },
    },
  },
};

export function isPlaneId(id: string): id is PlaneId {
  return id in PLANE_SPECS;
}

export interface AirSpawnPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  yaw: number;
  speed: number;
}

/**
 * Computes a mid-air spawn ("from nowhere") well behind the faction's home base,
 * already at cruise speed and flying inward toward the battlefield.
 */
export function getAirSpawnPose(faction: Faction, slotOffset = 0, spec: PlaneSpec = PLANE_SPECS.bf109k4): AirSpawnPose {
  const isGermany = faction === 'germany';
  const idx = Math.abs(slotOffset);
  const depthStep = Math.floor(idx / 2) * 24;
  const x = isGermany ? AIR_SPAWN_OFFSET + depthStep : -(AIR_SPAWN_OFFSET + depthStep);
  const zOffsets = [0, -30, 30, -60, 60] as const;
  const z = zOffsets[idx % zOffsets.length] + (Math.random() - 0.5) * 10;
  const groundY = getTerrainHeight(isGermany ? 255 : -255, 0);
  const y = groundY + AIR_SPAWN_ALTITUDE + (idx % 3) * 8;
  // Local +Z forward: yaw = -PI/2 faces -X (West); yaw = +PI/2 faces +X (East)
  const yaw = isGermany ? -Math.PI / 2 : Math.PI / 2;
  const quaternion = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, yaw);
  return {
    position: new THREE.Vector3(x, y, z),
    quaternion,
    yaw,
    speed: kmhToWorldSpeed(spec.cruiseSpeedKmh),
  };
}

export interface PlaneCommand {
  aimDir: THREE.Vector3; // world-space desired flight direction (unit vector)
  throttleDelta: number; // -1..+1 (S / W)
  manualRoll: number; // -1..+1 (A = roll left, D = roll right)
  wep?: boolean;
}

export interface PlaneHitResult {
  zone: PlaneHitZone;
  multiplier: number;
  worldPoint: THREE.Vector3;
}

export interface PlaneFiredShot {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  muzzleSpeed: number;
  damageAir: number;
  damageGround: number;
  isAutocannon: boolean;
  isTracer: boolean;
  shooterVelocity: THREE.Vector3;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_X = new THREE.Vector3(1, 0, 0);
const LOCAL_Y = new THREE.Vector3(0, 1, 0);
const LOCAL_Z = new THREE.Vector3(0, 0, 1);

const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _left = new THREE.Vector3();
const _invQ = new THREE.Quaternion();
const _localAim = new THREE.Vector3();
const _qStep = new THREE.Quaternion();
const _segA = new THREE.Vector3();
const _segB = new THREE.Vector3();
const _segDir = new THREE.Vector3();
const _hitLocal = new THREE.Vector3();
const _muzzlePos = new THREE.Vector3();
const _tipL = new THREE.Vector3();
const _tipR = new THREE.Vector3();
const _terrainNormal = new THREE.Vector3();
const _groundFwd = new THREE.Vector3();
const _groundAlignQ = new THREE.Quaternion();

const TRAIL_POINTS = 26;
const SMOKE_COUNT = 32;
const SMOKE_LIFE = 1.35;

let sharedPlaneAllyDotTex: THREE.CanvasTexture | null = null;
function getPlaneAllyDotTexture(): THREE.CanvasTexture {
  if (sharedPlaneAllyDotTex) return sharedPlaneAllyDotTex;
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
  sharedPlaneAllyDotTex = tex;
  return tex;
}

function makeSoftPuffTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function intersectSegmentBox3(a: THREE.Vector3, b: THREE.Vector3, box: THREE.Box3, out: THREE.Vector3): number | null {
  _segDir.subVectors(b, a);
  let tMin = 0;
  let tMax = 1;
  for (let axis = 0; axis < 3; axis++) {
    const start = axis === 0 ? a.x : axis === 1 ? a.y : a.z;
    const delta = axis === 0 ? _segDir.x : axis === 1 ? _segDir.y : _segDir.z;
    const minB = axis === 0 ? box.min.x : axis === 1 ? box.min.y : box.min.z;
    const maxB = axis === 0 ? box.max.x : axis === 1 ? box.max.y : box.max.z;
    if (Math.abs(delta) < 1e-8) {
      if (start < minB || start > maxB) return null;
    } else {
      let t1 = (minB - start) / delta;
      let t2 = (maxB - start) / delta;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
  }
  out.copy(a).addScaledVector(_segDir, tMin);
  return tMin;
}

export class PlaneActor {
  readonly id: string;
  readonly spec: PlaneSpec;
  readonly faction: Faction;
  readonly isPlayer: boolean;
  readonly spawnIndex: number;
  peerId: string | null = null;
  readonly root: THREE.Group;

  private readonly netTargetPos = new THREE.Vector3();
  private readonly netTargetQuat = new THREE.Quaternion();
  private hasNetTarget = false;

  driverName: string;
  alive = false;
  hp: number;
  maxHp: number;
  respawnTimer = 0;
  kills = 0;
  deaths = 0;
  assists = 0;
  damageDealt = 0;

  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  speed = 0;
  throttle = 0.72; // 0..1.1 (1.0..1.1 = WEP)
  gLoad = 0;
  outOfBoundsTimer = 0;
  onGround = false;
  lastScrapeDamage = 0;
  private scrapeCooldown = 0;

  activeWeapon: PlaneWeaponSlot = 'mg';
  mgHeat = 0;
  mgOverheated = false;
  cannonAmmo: number;
  cannonMaxAmmo: number;
  cannonReloadLeft = 0;
  cannonHeat = 0;
  cannonOverheated = false;

  private mgCooldown = 0;
  private cannonCooldown = 0;
  private mgBarrelIdx = 0;
  private cannonBarrelIdx = 0;

  private readonly modelRoot: THREE.Object3D;
  private readonly propellerNode: THREE.Object3D | null;
  private readonly marker: THREE.Sprite;
  private readonly muzzleNodes: Record<PlaneWeaponSlot, THREE.Object3D[]>;
  private readonly invMatrix = new THREE.Matrix4();
  private readonly hitBoxes: ReadonlyArray<{ zone: PlaneHitZone; mult: number; box: THREE.Box3 }>;

  // Wingtip vapor trails (world-space lines)
  readonly trailGroup: THREE.Group;
  private readonly trailLineL: THREE.Line;
  private readonly trailLineR: THREE.Line;
  private readonly trailPosL: Float32Array;
  private readonly trailPosR: Float32Array;
  private readonly trailMatL: THREE.LineBasicMaterial;
  private readonly trailMatR: THREE.LineBasicMaterial;
  private trailSampleTimer = 0;
  private trailInitialized = false;

  // Damage smoke & flame puffs (soft radial billboard sprites)
  private readonly smokeGroup: THREE.Group;
  private readonly smokeSprites: THREE.Sprite[] = [];
  private readonly smokeIsFire: Uint8Array;
  private readonly smokeAge: Float32Array;
  private readonly smokeVel: THREE.Vector3[] = [];
  private smokeCursor = 0;
  private smokeTimer = 0;
  private readonly smokeTex: THREE.CanvasTexture;
  private readonly fireTex: THREE.CanvasTexture;

  constructor(
    id: string,
    spec: PlaneSpec,
    template: GLTF,
    driverName: string,
    isPlayer: boolean,
    spawnIndex: number,
  ) {
    this.id = id;
    this.spec = spec;
    this.faction = spec.faction;
    this.driverName = driverName;
    this.isPlayer = isPlayer;
    this.spawnIndex = spawnIndex;
    this.maxHp = spec.maxHp;
    this.hp = spec.maxHp;
    this.cannonMaxAmmo = spec.weapons.cannon.maxAmmo;
    this.cannonAmmo = spec.weapons.cannon.maxAmmo;

    this.root = new THREE.Group();
    this.root.name = `Plane_${id}`;
    this.root.visible = false;

    this.modelRoot = cloneSkinned(template.scene);
    this.modelRoot.scale.setScalar(spec.scale);
    this.modelRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
        obj.frustumCulled = false;
      }
    });
    this.root.add(this.modelRoot);

    // Friendly blue dot marker visible at long aerial distances (sizeAttenuation=false)
    const markerMat = new THREE.SpriteMaterial({
      map: getPlaneAllyDotTexture(),
      depthTest: false,
      transparent: true,
      sizeAttenuation: false,
    });
    this.marker = new THREE.Sprite(markerMat);
    this.marker.raycast = () => {};
    this.marker.position.set(0, 1.4, 0);
    this.marker.scale.set(0.012, 0.012, 1);
    this.marker.visible = false;
    this.marker.renderOrder = 20;
    this.root.add(this.marker);

    this.propellerNode = this.modelRoot.getObjectByName('Propeller') ?? null;

    const resolveMuzzles = (names: readonly string[]) =>
      names
        .map((n) => this.modelRoot.getObjectByName(n))
        .filter((o): o is THREE.Object3D => Boolean(o));

    this.muzzleNodes = {
      mg: resolveMuzzles(spec.weapons.mg.muzzleBones),
      cannon: resolveMuzzles(spec.weapons.cannon.muzzleBones),
    };

    const s = spec.scale;
    this.hitBoxes = [
      {
        zone: 'engine',
        mult: 1.35,
        box: new THREE.Box3(
          new THREE.Vector3(-0.75 * s, -0.35 * s, 1.35 * s),
          new THREE.Vector3(0.75 * s, 1.35 * s, 3.65 * s),
        ),
      },
      {
        zone: 'fuselage',
        mult: 1.0,
        box: new THREE.Box3(
          new THREE.Vector3(-0.7 * s, -0.25 * s, -4.75 * s),
          new THREE.Vector3(0.7 * s, 1.65 * s, 1.35 * s),
        ),
      },
      {
        zone: 'wings',
        mult: 0.9,
        box: new THREE.Box3(
          new THREE.Vector3(-4.85 * s, -0.25 * s, -1.05 * s),
          new THREE.Vector3(4.85 * s, 0.9 * s, 1.45 * s),
        ),
      },
    ];

    // Wingtip vapor trails
    this.trailGroup = new THREE.Group();
    this.trailGroup.name = `PlaneFX_${id}`;
    this.trailPosL = new Float32Array(TRAIL_POINTS * 3);
    this.trailPosR = new Float32Array(TRAIL_POINTS * 3);
    const geoL = new THREE.BufferGeometry();
    geoL.setAttribute('position', new THREE.BufferAttribute(this.trailPosL, 3));
    const geoR = new THREE.BufferGeometry();
    geoR.setAttribute('position', new THREE.BufferAttribute(this.trailPosR, 3));
    this.trailMatL = new THREE.LineBasicMaterial({ color: 0xeaf4ff, transparent: true, opacity: 0, depthWrite: false });
    this.trailMatR = new THREE.LineBasicMaterial({ color: 0xeaf4ff, transparent: true, opacity: 0, depthWrite: false });
    this.trailLineL = new THREE.Line(geoL, this.trailMatL);
    this.trailLineR = new THREE.Line(geoR, this.trailMatR);
    this.trailLineL.frustumCulled = false;
    this.trailLineR.frustumCulled = false;
    this.trailGroup.add(this.trailLineL, this.trailLineR);

    // Damage smoke & flame puffs (soft feathered radial sprites)
    this.smokeGroup = new THREE.Group();
    this.smokeTex = makeSoftPuffTexture('rgba(28,30,34,0.82)', 'rgba(38,41,46,0.46)', 'rgba(38,41,46,0)');
    this.fireTex = makeSoftPuffTexture('rgba(255,244,180,0.95)', 'rgba(255,118,32,0.72)', 'rgba(210,45,10,0)');
    this.smokeAge = new Float32Array(SMOKE_COUNT).fill(99);
    this.smokeIsFire = new Uint8Array(SMOKE_COUNT);
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      sp.frustumCulled = false;
      this.smokeSprites.push(sp);
      this.smokeVel.push(new THREE.Vector3());
      this.smokeGroup.add(sp);
    }
    this.trailGroup.add(this.smokeGroup);
  }

  setMarkerVisible(visible: boolean) {
    this.marker.visible = visible;
  }

  attachToScene(scene: THREE.Scene) {
    if (!this.root.parent) scene.add(this.root);
    if (!this.trailGroup.parent) scene.add(this.trailGroup);
  }

  spawnMidAir(slotOffset = this.spawnIndex) {
    const pose = getAirSpawnPose(this.faction, slotOffset, this.spec);
    this.position.copy(pose.position);
    this.quaternion.copy(pose.quaternion);
    this.speed = pose.speed;
    this.throttle = 0.78;
    this.gLoad = 0;
    this.outOfBoundsTimer = 0;
    this.onGround = false;
    this.lastScrapeDamage = 0;
    this.scrapeCooldown = 0;
    this.hp = this.maxHp;
    this.alive = true;
    this.respawnTimer = 0;
    this.mgHeat = 0;
    this.mgOverheated = false;
    this.cannonAmmo = this.cannonMaxAmmo;
    this.cannonReloadLeft = 0;
    this.cannonHeat = 0;
    this.cannonOverheated = false;
    this.mgCooldown = 0;
    this.cannonCooldown = 0;
    this.activeWeapon = 'mg';

    this.getForward(_fwd);
    this.velocity.copy(_fwd).multiplyScalar(this.speed);

    this.root.position.copy(this.position);
    this.root.quaternion.copy(this.quaternion);
    this.root.visible = true;
    this.root.updateMatrixWorld(true);
    this.trailInitialized = false;
    this.resetTrailsAndSmoke();
  }

  deactivate() {
    this.alive = false;
    this.respawnTimer = 0;
    this.root.visible = false;
    this.trailLineL.visible = false;
    this.trailLineR.visible = false;
    this.smokeAge.fill(99);
    for (const sp of this.smokeSprites) sp.visible = false;
  }

  kill() {
    if (!this.alive) return;
    this.alive = false;
    this.hp = 0;
    this.deaths += 1;
    this.respawnTimer = PLANE_RESPAWN_SECONDS;
    this.root.visible = false;
    this.trailLineL.visible = false;
    this.trailLineR.visible = false;
    // Clear in-flight damage puffs immediately so PlaneWreck takes over seamlessly with zero frozen mid-air smoke
    this.smokeAge.fill(99);
    for (const sp of this.smokeSprites) sp.visible = false;
  }

  stepEffects(dt: number) {
    this.updateSmokePuffs(dt);
  }

  exportSnapshot(): PlaneNetSnapshot {
    return {
      id: this.id,
      specId: this.spec.id,
      faction: this.faction,
      driverName: this.driverName,
      peerId: this.peerId,
      alive: this.alive,
      hp: this.hp,
      x: Number(this.position.x.toFixed(2)),
      y: Number(this.position.y.toFixed(2)),
      z: Number(this.position.z.toFixed(2)),
      qx: Number(this.quaternion.x.toFixed(4)),
      qy: Number(this.quaternion.y.toFixed(4)),
      qz: Number(this.quaternion.z.toFixed(4)),
      qw: Number(this.quaternion.w.toFixed(4)),
      vx: Number(this.velocity.x.toFixed(2)),
      vy: Number(this.velocity.y.toFixed(2)),
      vz: Number(this.velocity.z.toFixed(2)),
      speed: Number(this.speed.toFixed(2)),
      throttle: Number(this.throttle.toFixed(2)),
      kills: this.kills,
      deaths: this.deaths,
    };
  }

  applyNetworkSnapshot(snap: PlaneNetSnapshot, snapImmediate = false) {
    this.driverName = snap.driverName;
    this.peerId = snap.peerId;
    this.hp = snap.hp;
    this.kills = snap.kills;
    this.deaths = snap.deaths;
    this.speed = snap.speed;
    this.throttle = snap.throttle;
    this.velocity.set(snap.vx, snap.vy, snap.vz);
    this.netTargetPos.set(snap.x, snap.y, snap.z);
    this.netTargetQuat.set(snap.qx, snap.qy, snap.qz, snap.qw).normalize();

    if (!snap.alive) {
      if (this.alive) this.deactivate();
      this.hasNetTarget = false;
      return;
    }

    const justSpawned = !this.alive || !this.hasNetTarget || snapImmediate
      || this.position.distanceToSquared(this.netTargetPos) > 1600;
    this.alive = true;
    this.root.visible = true;
    this.hasNetTarget = true;
    if (justSpawned) {
      this.position.copy(this.netTargetPos);
      this.quaternion.copy(this.netTargetQuat);
      this.root.position.copy(this.position);
      this.root.quaternion.copy(this.quaternion);
      this.root.updateMatrixWorld(true);
      this.trailInitialized = false;
      this.resetTrailsAndSmoke();
    }
  }

  stepRemoteVisual(dt: number) {
    if (!this.alive) {
      this.updateSmokePuffs(dt);
      return;
    }
    this.mgCooldown = Math.max(0, this.mgCooldown - dt);
    this.cannonCooldown = Math.max(0, this.cannonCooldown - dt);
    if (this.hasNetTarget) {
      this.netTargetPos.addScaledVector(this.velocity, dt);
      const posBlend = 1 - Math.exp(-14 * dt);
      const rotBlend = 1 - Math.exp(-16 * dt);
      this.position.lerp(this.netTargetPos, posBlend);
      this.quaternion.slerp(this.netTargetQuat, rotBlend);
    }
    this.root.position.copy(this.position);
    this.root.quaternion.copy(this.quaternion);
    this.root.updateMatrixWorld(true);

    if (this.propellerNode) {
      this.propellerNode.rotation.z += (18 + this.throttle * 42) * dt;
    }
    this.updateWingtipTrails(dt);
    this.updateSmokePuffs(dt);
  }

  takeDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.kill();
      return true;
    }
    return false;
  }

  startCannonReload() {
    if (!this.alive || this.cannonReloadLeft > 0 || this.cannonAmmo >= this.cannonMaxAmmo) return;
    this.cannonReloadLeft = this.spec.weapons.cannon.reloadSeconds;
  }

  getForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(LOCAL_Z).applyQuaternion(this.quaternion).normalize();
  }

  getUp(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(LOCAL_Y).applyQuaternion(this.quaternion).normalize();
  }

  getLeft(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(LOCAL_X).applyQuaternion(this.quaternion).normalize();
  }

  getYawRadians(): number {
    this.getForward(_fwd);
    return Math.atan2(_fwd.x, _fwd.z);
  }

  getAltitudeMeters(): number {
    const groundY = getTerrainHeight(this.position.x, this.position.z);
    return Math.max(0, (this.position.y - groundY) * WORLD_SCALE);
  }

  getSpeedKmh(): number {
    return worldSpeedToKmh(this.speed);
  }

  getNoseWorldPoint(distance = 180, out = new THREE.Vector3()): THREE.Vector3 {
    this.getForward(_fwd);
    return out.copy(this.position).addScaledVector(_fwd, distance);
  }

  /**
   * Advances flight physics, propeller animation, weapon cooldowns/heat,
   * wingtip vapor trails, and damage smoke. Returns true if the aircraft crashed.
   */
  step(dt: number, cmd: PlaneCommand, obstacles: readonly ObstacleCollider[]): boolean {
    this.updateSmokePuffs(dt);
    if (!this.alive) return false;

    // Cooldowns & heat decay
    this.mgCooldown = Math.max(0, this.mgCooldown - dt);
    this.cannonCooldown = Math.max(0, this.cannonCooldown - dt);
    if (this.mgHeat > 0) {
      this.mgHeat = Math.max(0, this.mgHeat - this.spec.weapons.mg.coolPerSecond * dt);
      if (this.mgOverheated && this.mgHeat <= 0.25) this.mgOverheated = false;
    }
    if (this.cannonHeat > 0) {
      this.cannonHeat = Math.max(0, this.cannonHeat - this.spec.weapons.cannon.coolPerSecond * dt);
      if (this.cannonOverheated && this.cannonHeat <= 0.25) this.cannonOverheated = false;
    }
    if (this.cannonReloadLeft > 0) {
      this.cannonReloadLeft = Math.max(0, this.cannonReloadLeft - dt);
      if (this.cannonReloadLeft === 0) {
        this.cannonAmmo = this.cannonMaxAmmo;
      }
    }

    // Throttle control (0.0 .. 1.0, or 1.1 with WEP)
    this.lastScrapeDamage = 0;
    this.scrapeCooldown = Math.max(0, this.scrapeCooldown - dt);
    const maxThr = cmd.wep ? 1.1 : 1.0;
    if (cmd.throttleDelta !== 0) {
      this.throttle = THREE.MathUtils.clamp(this.throttle + cmd.throttleDelta * 0.72 * dt, 0.0, maxThr);
    } else if (this.throttle > 1.0 && !cmd.wep) {
      this.throttle = Math.max(1.0, this.throttle - 0.5 * dt);
    }

    // Soft airspace turnback if flying far past the outer airspace boundary
    const desiredAim = _segA.copy(cmd.aimDir).normalize();
    const outDist = Math.max(Math.abs(this.position.x), Math.abs(this.position.z));
    if (outDist > AIRSPACE_SOFT_BOUND) {
      this.outOfBoundsTimer += dt;
      if (outDist > AIRSPACE_HARD_BOUND) {
        const toCenter = _segB.set(-this.position.x, Math.max(0, 58 - this.position.y), -this.position.z).normalize();
        const blend = THREE.MathUtils.clamp((outDist - AIRSPACE_HARD_BOUND) / 45, 0.25, 0.92);
        desiredAim.lerp(toCenter, blend).normalize();
      }
    } else {
      this.outOfBoundsTimer = 0;
    }

    // Transform desired aim direction into plane local space
    _invQ.copy(this.quaternion).invert();
    _localAim.copy(desiredAim).applyQuaternion(_invQ);

    // Current world basis
    this.getForward(_fwd);
    this.getUp(_up);
    this.getLeft(_left);

    // Roll control: keep wings level with terrain when onGround; otherwise manual A/D or auto-bank
    let rollCmd = 0;
    if (this.onGround) {
      rollCmd = 0;
    } else if (Math.abs(cmd.manualRoll) > 0.05) {
      rollCmd = cmd.manualRoll * this.spec.maxRollRate;
    } else {
      // Delta Force / War Thunder style smooth auto-bank into horizontal turns
      const turnRight = _fwd.x * desiredAim.z - _fwd.z * desiredAim.x; // > 0 when turning right
      const desiredBank = THREE.MathUtils.clamp(turnRight * 2.8, -1.32, 1.32);
      const currentBank = Math.atan2(_left.y, Math.max(0.15, _up.y));
      // If currently inverted, gently roll upright unless diving steeply
      const bankErr = _up.y < -0.1
        ? (currentBank >= 0 ? Math.PI - currentBank : -Math.PI - currentBank)
        : (desiredBank - currentBank);
      rollCmd = THREE.MathUtils.clamp(bankErr * 3.4, -this.spec.maxRollRate, this.spec.maxRollRate);
    }

    // Pitch & yaw toward localAim (on ground, allow smooth takeoff as soon as speed >= 78% minSpeed & nose pulled up)
    const canTakeoff = this.onGround && this.getSpeedKmh() >= this.spec.minSpeedKmh * 0.78 && desiredAim.y > 0.08;
    const speedAuthority = this.onGround
      ? (canTakeoff ? 1.0 : 0.5)
      : THREE.MathUtils.clamp(
        (this.speed - kmhToWorldSpeed(this.spec.minSpeedKmh * 0.7)) /
        Math.max(1, kmhToWorldSpeed(this.spec.cruiseSpeedKmh - this.spec.minSpeedKmh * 0.7)),
        0.35,
        1.15,
      );
    const pitchUpErr = this.onGround && !canTakeoff
      ? 0
      : Math.atan2(_localAim.y, Math.max(0.25, _localAim.z));
    const yawLeftErr = Math.atan2(_localAim.x, Math.max(0.25, _localAim.z));

    const pitchRate = THREE.MathUtils.clamp(pitchUpErr * 3.6, -this.spec.maxPitchRate, this.spec.maxPitchRate) * speedAuthority;
    const yawRate = THREE.MathUtils.clamp(yawLeftErr * 2.2, -this.spec.maxYawRate, this.spec.maxYawRate) * speedAuthority;

    // Apply local rotations: -X = pitch up, +Y = yaw left, +Z = roll right
    _qStep.setFromAxisAngle(LOCAL_X, -pitchRate * dt);
    this.quaternion.multiply(_qStep);
    _qStep.setFromAxisAngle(LOCAL_Y, yawRate * dt);
    this.quaternion.multiply(_qStep);
    _qStep.setFromAxisAngle(LOCAL_Z, rollCmd * dt);
    this.quaternion.multiply(_qStep);
    this.quaternion.normalize();

    // Recompute forward & speed (thrust + dive/climb gravity energy; allow full stop on ground)
    this.getForward(_fwd);
    const minSpd = kmhToWorldSpeed(this.spec.minSpeedKmh);
    const maxSpd = kmhToWorldSpeed(this.throttle > 1.0 ? this.spec.wepSpeedKmh : this.spec.maxSpeedKmh);
    const targetSpeed = this.onGround
      ? maxSpd * Math.min(1, this.throttle)
      : minSpd + (maxSpd - minSpd) * Math.min(1, this.throttle);
    const diveAccel = this.onGround ? 0 : -_fwd.y * 9.5;
    const turnDrag = (Math.abs(pitchRate) + Math.abs(yawRate)) * (this.onGround ? 1.5 : 3.2);
    const accelGain = this.onGround && this.throttle > 0.45 ? 2.1 : 1.15;
    const groundFriction = this.onGround ? Math.max(0, (1 - this.throttle * 1.6) * 8.5) : 0;
    this.speed += ((targetSpeed - this.speed) * accelGain + diveAccel - turnDrag - groundFriction) * dt;
    this.speed = THREE.MathUtils.clamp(
      this.speed,
      this.onGround ? 0 : minSpd * 0.78,
      kmhToWorldSpeed(this.spec.wepSpeedKmh * 1.18),
    );

    // Gentle stall nose-drop if below min speed while pitched up in mid-air
    if (!this.onGround && this.speed < minSpd && _fwd.y > 0.1) {
      _qStep.setFromAxisAngle(LOCAL_X, 0.55 * dt);
      this.quaternion.multiply(_qStep).normalize();
      this.getForward(_fwd);
    }

    // Advance position
    this.velocity.copy(_fwd).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, dt);

    // Ceiling clamp
    if (this.position.y > AIR_CEILING) {
      this.position.y = AIR_CEILING;
      if (_fwd.y > 0) {
        _qStep.setFromAxisAngle(LOCAL_X, 0.8 * dt);
        this.quaternion.multiply(_qStep).normalize();
      }
    }

    // Sync scene transform
    this.root.position.copy(this.position);
    this.root.quaternion.copy(this.quaternion);
    this.root.updateMatrixWorld(true);

    // Spin propeller around local Y bone axis (slower idle spin when parked on ground)
    if (this.propellerNode) {
      const propRpm = this.onGround && this.speed < 0.5 ? (8 + this.throttle * 26) : (22 + this.throttle * 34);
      this.propellerNode.rotation.y = (this.propellerNode.rotation.y + propRpm * dt) % (Math.PI * 2);
    }

    // G-load & wingtip vapor trails
    this.gLoad = Math.abs(pitchRate) * 2.2 + Math.abs(yawRate) * 1.1 + Math.abs(rollCmd) * 0.35;
    this.updateWingtipTrails(dt);

    // Damage smoke when HP < 55%
    const hpRatio = this.hp / this.maxHp;
    if (hpRatio < 0.55) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = hpRatio < 0.25 ? 0.04 : 0.075;
        this.emitDamageSmoke(hpRatio < 0.25 && Math.random() < 0.4);
      }
    }

    // Terrain landing, grazing & hard-crash physics (flush belly contact at groundY + 0.22)
    const groundY = getTerrainHeight(this.position.x, this.position.z);
    const groundTouchY = groundY + 0.22;
    if (canTakeoff) {
      // Smoothly lift off once takeoff speed is reached and player pulls nose up
      this.onGround = false;
      this.position.y = Math.max(this.position.y, groundTouchY + 0.12);
    } else if (this.position.y <= groundTouchY + (this.onGround ? 0.35 : 0.08)) {
      getTerrainNormal(this.position.x, this.position.z, _terrainNormal);
      this.getForward(_fwd);
      this.getUp(_up);
      const terrainFlatness = _terrainNormal.y; // 1.0 = flat
      const impactDot = -_fwd.dot(_terrainNormal); // > 0 when nose pointing into terrain
      const sinkRate = -this.velocity.dot(_terrainNormal); // normal descent speed
      const uprightDot = _up.dot(_terrainNormal); // ~1 when level & upright
      const speedKmh = this.getSpeedKmh();

      // 1. Direct fatal crash: steep nose-first impact, inverted slam, or violent vertical drop
      const isFatalCrash =
        !this.onGround && (
          impactDot > 0.42 ||
          uprightDot < 0.38 ||
          sinkRate > 12.5
        );

      if (isFatalCrash) {
        this.position.y = groundY + 0.28;
        this.onGround = true;
        this.kill();
        return true;
      }

      // Non-fatal ground contact: sit flush on the terrain & align smoothly with slope
      this.position.y = groundTouchY;
      this.onGround = true;

      // Project forward vector onto terrain plane so the aircraft slides/rests flat on the ground
      _groundFwd.copy(_fwd).addScaledVector(_terrainNormal, -_fwd.dot(_terrainNormal));
      if (_groundFwd.lengthSq() > 1e-5) {
        _groundFwd.normalize();
        _groundAlignQ.setFromUnitVectors(_fwd, _groundFwd);
        this.quaternion.premultiply(_groundAlignQ).normalize();
      }
      // Level wings cleanly with terrain normal
      this.getUp(_up);
      _groundAlignQ.setFromUnitVectors(_up, _terrainNormal);
      this.quaternion.slerp(_groundAlignQ.multiply(this.quaternion.clone()), Math.min(1, dt * 10)).normalize();

      // 2. Clean landing on flat terrain at gentle angle & moderate speed => 0 HP damage!
      const isCleanLanding =
        terrainFlatness >= 0.93 &&
        impactDot <= 0.18 &&
        uprightDot >= 0.84 &&
        speedKmh <= 255 &&
        sinkRate <= 5.0;

      if (!isCleanLanding && speedKmh > 35 && this.scrapeCooldown <= 0) {
        // 3. Rough landing or low-altitude terrain graze => light chip damage, no instant explosion
        const slopePenalty = Math.max(0, (0.95 - terrainFlatness) * 140);
        const anglePenalty = Math.max(0, impactDot * 48);
        const sinkPenalty = Math.max(0, (sinkRate - 3.0) * 3.2);
        const speedPenalty = Math.max(0, (speedKmh - 230) * 0.045);
        const chipDmg = Math.round(THREE.MathUtils.clamp(6 + slopePenalty + anglePenalty + sinkPenalty + speedPenalty, 6, 36));
        this.scrapeCooldown = 0.28;
        this.lastScrapeDamage = chipDmg;
        this.speed *= 0.94;
        if (this.takeDamage(chipDmg)) {
          return true;
        }
      }

      this.root.position.copy(this.position);
      this.root.quaternion.copy(this.quaternion);
      this.root.updateMatrixWorld(true);
    } else {
      this.onGround = false;
    }

    // Obstacle collision: direct center hit at speed is fatal; wingtip/edge graze deals light damage
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const dx = this.position.x - obs.x;
      const dz = this.position.z - obs.z;
      const r = obs.radius + this.spec.hitRadius * 0.65;
      const distSq = dx * dx + dz * dz;
      if (distSq <= r * r && this.position.y <= groundY + 6.5) {
        const dist = Math.sqrt(distSq);
        const directCoreHit = dist < obs.radius * 0.72 && this.position.y <= groundY + 4.5 && this.getSpeedKmh() > 210;
        if (directCoreHit) {
          this.kill();
          return true;
        }
        // Deflect slightly away from obstacle edge and apply light graze damage
        const nx = dist > 0.01 ? dx / dist : 1;
        const nz = dist > 0.01 ? dz / dist : 0;
        this.position.x = obs.x + nx * (r + 0.15);
        this.position.z = obs.z + nz * (r + 0.15);
        this.speed *= 0.88;
        if (this.scrapeCooldown <= 0) {
          const grazeDmg = Math.round(28 + Math.min(32, this.getSpeedKmh() * 0.06));
          this.scrapeCooldown = 0.35;
          this.lastScrapeDamage = grazeDmg;
          if (this.takeDamage(grazeDmg)) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Attempts to fire the currently selected weapon slot (or explicit slot).
   * Returns a fired shot descriptor if a round was emitted this frame.
   */
  tryFire(slot: PlaneWeaponSlot = this.activeWeapon): PlaneFiredShot | null {
    if (!this.alive) return null;
    const wSpec = this.spec.weapons[slot];
    if (slot === 'mg') {
      if (this.mgCooldown > 0 || this.mgOverheated) return null;
      this.mgCooldown = 1 / wSpec.rateOfFire;
      this.mgHeat = Math.min(1, this.mgHeat + wSpec.heatPerShot);
      if (this.mgHeat >= 1) this.mgOverheated = true;
    } else {
      if (this.cannonCooldown > 0 || this.cannonOverheated || this.cannonReloadLeft > 0) return null;
      if (this.cannonAmmo <= 0) {
        this.startCannonReload();
        return null;
      }
      this.cannonCooldown = 1 / wSpec.rateOfFire;
      this.cannonAmmo = Math.max(0, this.cannonAmmo - 1);
      this.cannonHeat = Math.min(1, this.cannonHeat + wSpec.heatPerShot);
      if (this.cannonHeat >= 1) this.cannonOverheated = true;
      if (this.cannonAmmo === 0) this.startCannonReload();
    }

    this.root.updateMatrixWorld(true);
    const nodes = this.muzzleNodes[slot];
    const origin = new THREE.Vector3();
    if (nodes.length > 0) {
      const idx = slot === 'mg'
        ? (this.mgBarrelIdx++ % nodes.length)
        : (this.cannonBarrelIdx++ % nodes.length);
      nodes[idx].getWorldPosition(_muzzlePos);
      origin.copy(_muzzlePos);
    } else {
      this.getForward(_fwd);
      origin.copy(this.position).addScaledVector(_fwd, 1.4);
    }

    const direction = this.getForward(new THREE.Vector3());
    // Slight realistic dispersion
    const spread = slot === 'mg' ? 0.0045 : 0.0065;
    direction.x += (Math.random() - 0.5) * spread;
    direction.y += (Math.random() - 0.5) * spread;
    direction.z += (Math.random() - 0.5) * spread;
    direction.normalize();

    return {
      origin,
      direction,
      muzzleSpeed: wSpec.muzzleSpeed,
      damageAir: wSpec.damageAir,
      damageGround: wSpec.damageGround,
      isAutocannon: wSpec.isAutocannon,
      isTracer: !wSpec.isAutocannon,
      shooterVelocity: this.velocity.clone(),
    };
  }

  testSegmentHit(prevPos: THREE.Vector3, nextPos: THREE.Vector3): PlaneHitResult | null {
    if (!this.alive) return null;
    this.root.updateMatrixWorld(true);
    this.invMatrix.copy(this.root.matrixWorld).invert();
    _segA.copy(prevPos).applyMatrix4(this.invMatrix);
    _segB.copy(nextPos).applyMatrix4(this.invMatrix);

    let bestT = Infinity;
    let bestZone: PlaneHitZone | null = null;
    let bestMult = 1;
    const bestLocal = new THREE.Vector3();

    for (let i = 0; i < this.hitBoxes.length; i++) {
      const hb = this.hitBoxes[i];
      const t = intersectSegmentBox3(_segA, _segB, hb.box, _hitLocal);
      if (t !== null && t < bestT) {
        bestT = t;
        bestZone = hb.zone;
        bestMult = hb.mult;
        bestLocal.copy(_hitLocal);
      }
    }

    if (!bestZone) return null;
    return {
      zone: bestZone,
      multiplier: bestMult,
      worldPoint: bestLocal.applyMatrix4(this.root.matrixWorld),
    };
  }

  private resetTrailsAndSmoke() {
    this.trailLineL.visible = true;
    this.trailLineR.visible = true;
    this.trailMatL.opacity = 0;
    this.trailMatR.opacity = 0;
    this.smokeAge.fill(99);
    for (const sp of this.smokeSprites) sp.visible = false;
  }

  private updateWingtipTrails(dt: number) {
    const s = this.spec.scale;
    const halfSpan = this.spec.wingSpanLocal * s;
    _tipL.set(halfSpan, 0.25 * s, -0.35 * s).applyMatrix4(this.root.matrixWorld);
    _tipR.set(-halfSpan, 0.25 * s, -0.35 * s).applyMatrix4(this.root.matrixWorld);

    if (!this.trailInitialized) {
      for (let i = 0; i < TRAIL_POINTS; i++) {
        this.trailPosL[i * 3] = _tipL.x;
        this.trailPosL[i * 3 + 1] = _tipL.y;
        this.trailPosL[i * 3 + 2] = _tipL.z;
        this.trailPosR[i * 3] = _tipR.x;
        this.trailPosR[i * 3 + 1] = _tipR.y;
        this.trailPosR[i * 3 + 2] = _tipR.z;
      }
      this.trailInitialized = true;
    } else {
      this.trailSampleTimer += dt;
      if (this.trailSampleTimer >= 0.018) {
        this.trailSampleTimer = 0;
        for (let i = TRAIL_POINTS - 1; i > 0; i--) {
          const dst = i * 3;
          const src = (i - 1) * 3;
          this.trailPosL[dst] = this.trailPosL[src];
          this.trailPosL[dst + 1] = this.trailPosL[src + 1];
          this.trailPosL[dst + 2] = this.trailPosL[src + 2];
          this.trailPosR[dst] = this.trailPosR[src];
          this.trailPosR[dst + 1] = this.trailPosR[src + 1];
          this.trailPosR[dst + 2] = this.trailPosR[src + 2];
        }
      }
      this.trailPosL[0] = _tipL.x;
      this.trailPosL[1] = _tipL.y;
      this.trailPosL[2] = _tipL.z;
      this.trailPosR[0] = _tipR.x;
      this.trailPosR[1] = _tipR.y;
      this.trailPosR[2] = _tipR.z;
    }

    (this.trailLineL.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.trailLineR.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    const targetOpacity = THREE.MathUtils.clamp((this.gLoad - 0.55) * 0.24 + (this.throttle > 1.0 ? 0.14 : 0), 0, 0.48);
    const blend = 1 - Math.exp(-8 * dt);
    this.trailMatL.opacity = THREE.MathUtils.lerp(this.trailMatL.opacity, targetOpacity, blend);
    this.trailMatR.opacity = this.trailMatL.opacity;
  }

  private emitDamageSmoke(isFire: boolean) {
    const idx = this.smokeCursor++ % SMOKE_COUNT;
    const sp = this.smokeSprites[idx];
    const mat = sp.material;
    mat.map = isFire ? this.fireTex : this.smokeTex;
    mat.blending = isFire ? THREE.AdditiveBlending : THREE.NormalBlending;
    mat.opacity = isFire ? 0.92 : 0.68;
    mat.rotation = Math.random() * Math.PI * 2;
    mat.needsUpdate = true;
    this.smokeIsFire[idx] = isFire ? 1 : 0;
    sp.position.copy(this.position);
    sp.scale.setScalar(isFire ? 1.55 : 1.7);
    sp.visible = true;
    this.smokeAge[idx] = 0;
    this.smokeVel[idx].set(
      (Math.random() - 0.5) * 1.8,
      1.2 + Math.random() * 1.1,
      (Math.random() - 0.5) * 1.8,
    );
  }

  private updateSmokePuffs(dt: number) {
    for (let i = 0; i < SMOKE_COUNT; i++) {
      if (this.smokeAge[i] >= SMOKE_LIFE) continue;
      this.smokeAge[i] += dt;
      const sp = this.smokeSprites[i];
      const maxLife = this.smokeIsFire[i] ? 0.55 : SMOKE_LIFE;
      if (this.smokeAge[i] >= maxLife) {
        this.smokeAge[i] = SMOKE_LIFE;
        sp.visible = false;
        continue;
      }
      const t = this.smokeAge[i] / maxLife;
      sp.position.addScaledVector(this.smokeVel[i], dt);
      const scale = this.smokeIsFire[i]
        ? (1.55 + t * 1.4)
        : (1.7 + t * 3.8);
      sp.scale.setScalar(scale);
      sp.material.opacity = (this.smokeIsFire[i] ? 0.92 : 0.68) * (1 - t) * (1 - t * 0.35);
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.trailGroup.removeFromParent();
    this.trailLineL.geometry.dispose();
    this.trailLineR.geometry.dispose();
    this.trailMatL.dispose();
    this.trailMatR.dispose();
    this.marker.material.dispose();
    for (const sp of this.smokeSprites) sp.material.dispose();
    this.smokeTex.dispose();
    this.fireTex.dispose();
  }
}
