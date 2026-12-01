import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { driveTank, trackTargets, type TankDriveStats } from './drive';
import {
  getTerrainHeight,
  getTerrainNormal,
  MAP_HALF,
  SPAWN_POINTS,
  type Faction,
  type ObstacleCollider,
} from './worldMap';

export type TankId = 't34' | 'tiger1';
export type ArmorZone = 'front' | 'side' | 'engine' | 'turret' | 'tracks';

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
}

export interface TankSpec {
  id: TankId;
  faction: Faction;
  label: string;
  url: string;
  scale: number;
  maxHp: number;
  damage: number;
  hitRadius: number;
  drive: TankDriveStats;
  turretTurnSpeed: number;
  barrelElevationSpeed: number;
  reloadSeconds: number;
  muzzleSpeed: number;
}

export const WORLD_SCALE = 3;

export const TANK_SPECS: Record<TankId, TankSpec> = {
  t34: {
    id: 't34',
    faction: 'soviet',
    label: 'T-34',
    url: 'assets/compact-field/tank-articulated.glb',
    scale: 1,
    maxHp: 550,
    damage: 110,
    hitRadius: 0.78,
    drive: {
      topSpeed: 48 / 3.6 / WORLD_SCALE,
      reverseSpeed: 18 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(46.93),
      halfTrackWidth: 0.32,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(88),
    barrelElevationSpeed: THREE.MathUtils.degToRad(58),
    reloadSeconds: 2.21,
    muzzleSpeed: 990 / 10,
  },
  tiger1: {
    id: 'tiger1',
    faction: 'germany',
    label: 'Tiger I',
    url: 'assets/compact-field/tiger-1-articulated.glb',
    scale: 0.82,
    maxHp: 1150,
    damage: 240,
    hitRadius: 0.92,
    drive: {
      topSpeed: 44 / 3.6 / WORLD_SCALE,
      reverseSpeed: 14 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(30.25),
      halfTrackWidth: 0.35,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(68),
    barrelElevationSpeed: THREE.MathUtils.degToRad(48),
    reloadSeconds: 7.48,
    muzzleSpeed: 1000 / 10,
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

export class TankActor {
  readonly id: string;
  readonly name: string;
  readonly faction: Faction;
  readonly spec: TankSpec;
  readonly isPlayer: boolean;
  readonly spawnIndex: number;
  readonly hullHalfLength: number;
  readonly hullHalfWidth: number;
  readonly hullOffsetX: number;
  readonly hullOffsetZ: number;
  private customSpawn: { x: number; z: number; yaw: number } | null = null;
  readonly root = new THREE.Group();
  readonly pose = { x: 0, z: 0, yaw: 0 };

  readonly mixer: THREE.AnimationMixer;
  readonly leftTrack: THREE.AnimationAction;
  readonly rightTrack: THREE.AnimationAction;
  readonly referenceSpeed: number;
  readonly turret: THREE.Object3D;
  readonly barrel: THREE.Object3D;
  readonly barrelRestPos: THREE.Vector3;
  readonly muzzle: THREE.Vector3;
  readonly minPitch: number;
  readonly maxPitch: number;

  leftSpeed = 0;
  rightSpeed = 0;
  hp: number;
  reloadLeft = 0;
  recoil = 0;
  alive = true;
  respawnTimer = 0;
  kills = 0;
  deaths = 0;
  assists = 0;
  engineDamaged = false;
  leftTrackDamaged = false;
  rightTrackDamaged = false;
  private aiAutoRepairTimer = 0;

  get tracked(): boolean {
    return this.leftTrackDamaged || this.rightTrackDamaged;
  }

  private readonly hitboxes: ArmorBox[] = [];
  private readonly marker?: THREE.Sprite;
  private readonly normalVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly tiltQuat = new THREE.Quaternion();
  private readonly yawQuat = new THREE.Quaternion();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpRay = new THREE.Ray();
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
    this.spawnIndex = spawnIndex;
    this.hp = spec.maxHp;

    const model = template.scene.clone(true);
    model.scale.setScalar(spec.scale);
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    this.root.add(model);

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
    this.minPitch = Math.min(THREE.MathUtils.degToRad(minDeg), THREE.MathUtils.degToRad(-10));
    this.maxPitch = Math.max(THREE.MathUtils.degToRad(maxDeg), THREE.MathUtils.degToRad(34));

    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(barrel);
    const muzzleWorld = bounds.getCenter(new THREE.Vector3());
    muzzleWorld.x = bounds.min.x - 0.02;
    this.muzzle = barrel.worldToLocal(muzzleWorld);

    // Measure hull+turret bounds (excluding gun barrel) to build multi-box armor hitboxes,
    // and chassis-only bounds (excluding turret & barrel) for tank-vs-tank hull collision.
    const hullBounds = new THREE.Box3();
    const chassisBounds = new THREE.Box3();
    const meshBox = new THREE.Box3();
    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      let cur: THREE.Object3D | null = obj;
      let inBarrel = false;
      let inTurret = false;
      while (cur) {
        if (cur === barrel) inBarrel = true;
        if (cur === turret) inTurret = true;
        if (inBarrel && inTurret) break;
        cur = cur.parent;
      }
      if (!inBarrel) {
        meshBox.setFromObject(obj);
        hullBounds.union(meshBox);
        if (!inTurret) {
          chassisBounds.union(meshBox);
        }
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

    // Local forward is -X, rear is +X, left/right are ±Z
    this.hitboxes.push(
      // Thick front glacis
      {
        zone: 'front',
        multiplier: 0.55,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.08, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMin.x + hSize.x * 0.30, hMin.y + hSize.y * 0.72, hMax.z * 0.85),
        ),
      },
      // Vulnerable rear engine compartment
      {
        zone: 'engine',
        multiplier: 1.5,
        box: new THREE.Box3(
          new THREE.Vector3(hMax.x - hSize.x * 0.30, hMin.y + hSize.y * 0.12, hMin.z * 0.85),
          new THREE.Vector3(hMax.x + 0.08, hMin.y + hSize.y * 0.74, hMax.z * 0.85),
        ),
      },
      // Left & right tracks
      {
        zone: 'tracks',
        multiplier: 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.04, hMin.y - 0.05, hMin.z - 0.06),
          new THREE.Vector3(hMax.x + 0.04, hMin.y + hSize.y * 0.42, hMin.z + hSize.z * 0.24),
        ),
      },
      {
        zone: 'tracks',
        multiplier: 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x - 0.04, hMin.y - 0.05, hMax.z - hSize.z * 0.24),
          new THREE.Vector3(hMax.x + 0.04, hMin.y + hSize.y * 0.42, hMax.z + 0.06),
        ),
      },
      // Turret
      {
        zone: 'turret',
        multiplier: 0.85,
        box: new THREE.Box3(
          new THREE.Vector3(hCenter.x - hSize.x * 0.28, hMin.y + hSize.y * 0.62, hCenter.z - hSize.z * 0.36),
          new THREE.Vector3(hCenter.x + hSize.x * 0.28, hMax.y + 0.08, hCenter.z + hSize.z * 0.36),
        ),
      },
      // Mid-hull sides
      {
        zone: 'side',
        multiplier: 1.05,
        box: new THREE.Box3(
          new THREE.Vector3(hMin.x + hSize.x * 0.26, hMin.y + hSize.y * 0.36, hMin.z - 0.04),
          new THREE.Vector3(hMax.x - hSize.x * 0.26, hMin.y + hSize.y * 0.74, hMax.z + 0.04),
        ),
      },
    );

    if (!isPlayer) {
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
      this.root.add(this.marker);
    }

    this.spawn();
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
    this.hp = this.spec.maxHp;
    this.reloadLeft = 0;
    this.recoil = 0;
    this.alive = true;
    this.respawnTimer = 0;
    this.engineDamaged = false;
    this.leftTrackDamaged = false;
    this.rightTrackDamaged = false;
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
    const maxYawStep = this.spec.turretTurnSpeed * dt;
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
    const maxPitchStep = this.spec.barrelElevationSpeed * dt;
    const pitchDiff = desiredPitch - currentPitch;
    const nextPitch = Math.abs(pitchDiff) < 0.0001
      ? desiredPitch
      : currentPitch + THREE.MathUtils.clamp(pitchDiff, -maxPitchStep, maxPitchStep);
    this.barrel.rotation.z = -THREE.MathUtils.clamp(nextPitch, this.minPitch, this.maxPitch);
    this.applyBarrelRecoilOffset();
    this.root.updateMatrixWorld(true);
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
      if (this.tmpRay.intersectBox(hb.box, hitPt)) {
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

  applyDamage(amount: number, zone?: ArmorZone, trackSide?: 'left' | 'right'): boolean {
    if (!this.alive) return false;
    let damagedModule = false;
    if (zone === 'engine') {
      this.engineDamaged = true;
      damagedModule = true;
    } else if (zone === 'tracks') {
      if (trackSide === 'left') {
        this.leftTrackDamaged = true;
      } else if (trackSide === 'right') {
        this.rightTrackDamaged = true;
      } else {
        this.leftTrackDamaged = true;
        this.rightTrackDamaged = true;
      }
      damagedModule = true;
    }
    if (damagedModule && !this.isPlayer) {
      const needed = (this.engineDamaged ? 8.0 : 0) +
        (this.leftTrackDamaged ? 3.5 : 0) +
        (this.rightTrackDamaged ? 3.5 : 0);
      this.aiAutoRepairTimer = Math.max(this.aiAutoRepairTimer, needed);
    }
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.alive = false;
      this.respawnTimer = 8.0;
      this.leftSpeed = 0;
      this.rightSpeed = 0;
      this.root.visible = false;
      return true;
    }
    return false;
  }

  getMuzzleWorld() {
    this.root.updateMatrixWorld(true);
    const origin = this.barrel.localToWorld(this.muzzle.clone());
    const direction = new THREE.Vector3(-1, 0, 0).transformDirection(this.barrel.matrixWorld).normalize();
    return { origin, direction };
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
    if (!this.isPlayer && this.aiAutoRepairTimer > 0) {
      this.aiAutoRepairTimer = Math.max(0, this.aiAutoRepairTimer - dt);
      if (this.aiAutoRepairTimer === 0) {
        this.engineDamaged = false;
        this.leftTrackDamaged = false;
        this.rightTrackDamaged = false;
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
    // Slope physics: climbing uphill slows down, descending downhill speeds up
    const fx = -Math.cos(this.pose.yaw);
    const fz = Math.sin(this.pose.yaw);
    const hAhead = getTerrainHeight(this.pose.x + fx * 0.6, this.pose.z + fz * 0.6);
    const hBehind = getTerrainHeight(this.pose.x - fx * 0.6, this.pose.z - fz * 0.6);
    const grade = (hAhead - hBehind) / 1.2;
    const travelSign = throttle !== 0 ? Math.sign(throttle) : Math.sign(this.leftSpeed + this.rightSpeed);
    const signedGrade = grade * travelSign;
    const slopeFactor = signedGrade >= 0
      ? Math.max(0.42, 1 - signedGrade * 1.9)
      : Math.min(1.38, 1 - signedGrade * 1.2);

    this.leftSpeed = THREE.MathUtils.damp(this.leftSpeed, targets.left * slopeFactor, 9, dt);
    this.rightSpeed = THREE.MathUtils.damp(this.rightSpeed, targets.right * slopeFactor, 9, dt);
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
