import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { driveTank, trackDamp, trackTargets, trackSlopeFactor, type TankDriveStats } from './drive';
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

export type TankId = 't34' | 'tiger1';
export type TankClass = 'light' | 'medium' | 'heavy';
export type TankSmoke = 'exhaust' | 'launcher';

export type ArmorZone = 'front' | 'side' | 'engine' | 'turret' | 'barrel' | 'tracks';
export const COAX_HITS_TO_BREAK_TRACK = 48;
export const RESPAWN_SECONDS = 15;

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
  machineGunArc: { traverseDeg: number; minPitchDeg: number; maxPitchDeg: number };
}

export const WORLD_SCALE = 3;
const HULL_MG_ARC = { traverseDeg: 120, minPitchDeg: -10, maxPitchDeg: 20 };

// Hull-local points just outside the machine gun tips in the shipped GLBs.
const HULL_MG_MUZZLES = {
  t34: [-0.85, 0.444, -0.1675],
  tiger1: [-0.89034, 0.551314, -0.184265],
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
    damage: 195,
    hitRadius: 0.90,
    drive: {
      topSpeed: 51.1 / 3.6 / WORLD_SCALE,
      reverseSpeed: 7.9 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(54),
      halfTrackWidth: 0.38,
      accelDamp: 4.5,
      brakeDamp: 8.5,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(50),
    barrelElevationSpeed: THREE.MathUtils.degToRad(28),
    minPitchDeg: -5,
    maxPitchDeg: 28,
    reloadSeconds: 7.0,
    muzzleSpeed: 990 / 10,
    machineGunArc: HULL_MG_ARC,
  },
  tiger1: {
    id: 'tiger1',
    faction: 'germany',
    label: 'Tiger I',
    tankClass: 'heavy',
    smoke: 'launcher',
    url: 'assets/compact-field/tiger-1-articulated.glb',
    scale: 1,
    maxHp: 1150,
    damage: 250,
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
    reloadSeconds: 7.84,
    muzzleSpeed: 1000 / 10,
    machineGunArc: HULL_MG_ARC,
  },
};

function makeMarkerTexture(faction: Faction): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = faction === 'soviet' ? '#4fa3ff' : '#ff5d52';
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
  leftSpeed: number;
  rightSpeed: number;
  hp: number;
  reloadLeft: number;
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
  readonly leftTrack: THREE.AnimationAction;
  readonly rightTrack: THREE.AnimationAction;
  readonly referenceSpeed: number;
  readonly turret: THREE.Object3D;
  readonly barrel: THREE.Object3D;
  readonly barrelRestPos: THREE.Vector3;
  readonly muzzle: THREE.Vector3;
  private readonly hullMachineGunMuzzle: THREE.Object3D;
  private readonly hullMachineGun: THREE.Object3D | null;
  readonly minPitch: number;
  readonly maxPitch: number;

  leftSpeed = 0;
  rightSpeed = 0;
  hp: number;
  reloadLeft = 0;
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

    const hullMachineGun = model.getObjectByName('T34_HullMG') ?? null;
    if (hullMachineGun) {
      hullMachineGun.rotation.order = 'YXZ';
    }
    this.hullMachineGun = hullMachineGun;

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

    if (!leftClip || !rightClip || !turret || !barrel ||
      !Number.isFinite(refSpeed) || refSpeed <= 0 ||
      !Number.isFinite(minDeg) || !Number.isFinite(maxDeg)) {
      throw new Error(`Invalid rig for tank ${spec.id}`);
    }

    this.mixer = new THREE.AnimationMixer(model);
    this.leftTrack = this.mixer.clipAction(leftClip);
    this.rightTrack = this.mixer.clipAction(rightClip);
    this.leftTrack.play();
    this.rightTrack.play();

    this.referenceSpeed = refSpeed * spec.scale;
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
    // Local forward is -X, rear is +X, left/right are ±Z
    this.hitboxes.push(
      // Thick front glacis (T-34 sloped armor deflects more frontal damage)
      {
        zone: 'front',
        multiplier: isT34 ? 0.42 : 0.55,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.08, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMin.x + hSize.x * 0.30, hMin.y + hSize.y * 0.72, hMax.z * 0.85),
        ),
      },
      // Vulnerable rear engine compartment
      {
        zone: 'engine',
        multiplier: isT34 ? 1.35 : 1.5,
        box: new THREE.Box3(
          new THREE.Vector3(hMax.x - hSize.x * 0.30, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMax.x + 0.08, hMin.y + hSize.y * 0.74, hMax.z * 0.85),
        ),
      },
      // Left & right tracks
      {
        zone: 'tracks',
        multiplier: isT34 ? 0.75 : 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.04, hMin.y - 0.05, hMin.z - 0.06),
          new THREE.Vector3(hMax.x + 0.04, hMin.y + hSize.y * 0.42, hMin.z + hSize.z * 0.24),
        ),
      },
      {
        zone: 'tracks',
        multiplier: isT34 ? 0.75 : 0.85,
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
        multiplier: isT34 ? 0.68 : 0.85,
        frame: turretBounds.isEmpty() ? undefined : turret,
        box: turretBounds.isEmpty() ? new THREE.Box3(
          new THREE.Vector3(hCenter.x - hSize.x * 0.28, hMin.y + hSize.y * 0.62, hCenter.z - hSize.z * 0.36),
          new THREE.Vector3(hCenter.x + hSize.x * 0.28, hMax.y + 0.08, hCenter.z + hSize.z * 0.36),
        ) : turretBounds,
      },
      // Mid-hull sides
      {
        zone: 'side',
        multiplier: isT34 ? 0.88 : 1.05,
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
    this.marker.scale.set(0.55, 0.55, 0.55);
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
      // The original links still supply exact face normals for the aim readout.
      mesh.raycast = () => {};
      for (const link of links) link.visible = false;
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

  exportSnapshot(): TankNetSnapshot {
    return {
      id: this.id,
      x: Number(this.pose.x.toFixed(3)),
      z: Number(this.pose.z.toFixed(3)),
      yaw: Number(this.pose.yaw.toFixed(4)),
      turretYaw: Number(this.turret.rotation.y.toFixed(4)),
      barrelPitch: Number((-this.barrel.rotation.z).toFixed(4)),
      leftSpeed: Number(this.leftSpeed.toFixed(3)),
      rightSpeed: Number(this.rightSpeed.toFixed(3)),
      hp: this.hp,
      reloadLeft: Number(this.reloadLeft.toFixed(2)),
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
      }
    }

    this.leftTrack.setEffectiveTimeScale(this.leftSpeed / this.referenceSpeed);
    this.rightTrack.setEffectiveTimeScale(this.rightSpeed / this.referenceSpeed);
    this.mixer.update(dt);
    this.syncTrackBatches();
    this.syncTransform();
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
    const slot = this.customSpawn ?? slots[this.spawnIndex % slots.length];
    this.pose.x = slot.x;
    this.pose.z = slot.z;
    this.pose.yaw = slot.yaw;
    this.leftSpeed = 0;
    this.rightSpeed = 0;
    this.turret.rotation.y = 0;
    this.barrel.rotation.z = 0;
    this.barrel.position.copy(this.barrelRestPos);
    this.barrel.visible = true;
    if (this.hullMachineGun) {
      this.hullMachineGun.rotation.set(0, 0, 0);
    }
    this.hp = this.spec.maxHp;
    this.reloadLeft = 0;
    this.smoke.respawn();
    this.recoil = 0;
    this.alive = true;
    this.respawnTimer = 0;
    this.engineDamaged = false;
    this.turretDamaged = false;
    this.barrelDamaged = false;
    this.repairTracks();
    this.aiAutoRepairTimer = 0;
    this.root.visible = true;
    this.syncTransform();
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

  aimMachineGunAtWorldPoint(dt: number, worldPoint: THREE.Vector3 | null) {
    if (!this.hullMachineGun) return;
    let targetYaw = 0;
    let targetPitch = 0;
    if (worldPoint) {
      const origin = this.hullMachineGunMuzzle.getWorldPosition(this.tmpVecA);
      const direction = this.tmpVecB.copy(worldPoint).sub(origin);
      if (direction.lengthSq() >= 1e-10) {
        const inverseHull = this.root.getWorldQuaternion(this.tmpQuatA).invert();
        const local = direction.applyQuaternion(inverseHull);
        const horizontal = Math.hypot(local.x, local.z);
        const yawDeg = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(local.z, -local.x)) : 0;
        const pitchDeg = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
        const arc = this.spec.machineGunArc;
        const halfTraverse = arc.traverseDeg / 2;
        targetYaw = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(yawDeg, -halfTraverse, halfTraverse));
        targetPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, arc.minPitchDeg, arc.maxPitchDeg));
      }
    }
    const blend = dt > 0 ? 1 - Math.exp(-18 * dt) : 1;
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

  getMachineGunMuzzleWorld(aimPoint: THREE.Vector3) {
    return this.getMachineGunAim(aimPoint);
  }

  getMachineGunAim(aimPoint: THREE.Vector3) {
    const origin = this.hullMachineGunMuzzle.getWorldPosition(new THREE.Vector3());
    const direction = aimPoint.clone().sub(origin);
    const inverseHull = this.root.getWorldQuaternion(this.tmpQuatA).invert();
    const local = this.tmpVecA.copy(direction).applyQuaternion(inverseHull);
    const horizontal = Math.hypot(local.x, local.z);
    const yaw = horizontal > 1e-6 ? THREE.MathUtils.radToDeg(Math.atan2(local.z, -local.x)) : 0;
    const pitch = THREE.MathUtils.radToDeg(Math.atan2(local.y, horizontal));
    const arc = this.spec.machineGunArc;
    const halfTraverse = arc.traverseDeg / 2;
    const tolerance = 0.0001; // Account for rounding in the server's hull transform.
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

    const targets = trackTargets(throttle, steer, this.spec.drive);
    if (this.engineDamaged || (this.leftTrackDamaged && this.rightTrackDamaged)) {
      targets.left = 0;
      targets.right = 0;
    } else if (this.leftTrackDamaged) {
      targets.left = 0;
      if (steer > 0) {
        targets.right = 0;
      } else {
        targets.right *= 0.45;
      }
    } else if (this.rightTrackDamaged) {
      targets.right = 0;
      if (steer < 0) {
        targets.left = 0;
      } else {
        targets.left *= 0.45;
      }
    }
    const slopeFactor = trackSlopeFactor(this.pose, throttle, this.leftSpeed + this.rightSpeed, getTerrainHeight);

    const targetLeft = targets.left * slopeFactor;
    const targetRight = targets.right * slopeFactor;
    this.leftSpeed = THREE.MathUtils.damp(
      this.leftSpeed,
      targetLeft,
      trackDamp(this.leftSpeed, targetLeft, this.spec.drive),
      dt,
    );
    this.rightSpeed = THREE.MathUtils.damp(
      this.rightSpeed,
      targetRight,
      trackDamp(this.rightSpeed, targetRight, this.spec.drive),
      dt,
    );
    if (Math.abs(this.leftSpeed) < 0.005) this.leftSpeed = 0;
    if (Math.abs(this.rightSpeed) < 0.005) this.rightSpeed = 0;

    const linearSpeed = driveTank(
      this.pose,
      this.leftSpeed,
      this.rightSpeed,
      dt,
      this.spec.drive.halfTrackWidth,
    );

    this.resolveCollisions(colliders, others);

    this.leftTrack.setEffectiveTimeScale(this.leftSpeed / this.referenceSpeed);
    this.rightTrack.setEffectiveTimeScale(this.rightSpeed / this.referenceSpeed);
    this.mixer.update(dt);
    this.syncTrackBatches();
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
