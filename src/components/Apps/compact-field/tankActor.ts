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
      topSpeed: 56 / 3.6 / WORLD_SCALE,
      reverseSpeed: 20 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(46.93),
      halfTrackWidth: 0.32,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(49.0) * 0.5,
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
      topSpeed: 40 / 3.6 / WORLD_SCALE,
      reverseSpeed: 12 / 3.6 / WORLD_SCALE,
      turnSpeed: THREE.MathUtils.degToRad(30.25),
      halfTrackWidth: 0.35,
    },
    turretTurnSpeed: THREE.MathUtils.degToRad(18.77) * 0.5,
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
  readonly root = new THREE.Group();
  readonly pose = { x: 0, z: 0, yaw: 0 };

  readonly mixer: THREE.AnimationMixer;
  readonly leftTrack: THREE.AnimationAction;
  readonly rightTrack: THREE.AnimationAction;
  readonly referenceSpeed: number;
  readonly turret: THREE.Object3D;
  readonly barrel: THREE.Object3D;
  readonly muzzle: THREE.Vector3;
  readonly minPitch: number;
  readonly maxPitch: number;

  leftSpeed = 0;
  rightSpeed = 0;
  hp: number;
  reloadLeft = 0;
  alive = true;
  respawnTimer = 0;
  kills = 0;

  private readonly marker?: THREE.Sprite;
  private readonly normalVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly tiltQuat = new THREE.Quaternion();
  private readonly yawQuat = new THREE.Quaternion();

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
    this.minPitch = THREE.MathUtils.degToRad(minDeg);
    this.maxPitch = Math.max(THREE.MathUtils.degToRad(maxDeg), THREE.MathUtils.degToRad(50));

    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(barrel);
    const muzzleWorld = bounds.getCenter(new THREE.Vector3());
    muzzleWorld.x = bounds.min.x - 0.02;
    this.muzzle = barrel.worldToLocal(muzzleWorld);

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

  spawn() {
    const slots = SPAWN_POINTS[this.faction];
    const slot = slots[this.spawnIndex % slots.length];
    this.pose.x = slot.x;
    this.pose.z = slot.z;
    this.pose.yaw = slot.yaw;
    this.leftSpeed = 0;
    this.rightSpeed = 0;
    this.turret.rotation.y = 0;
    this.barrel.rotation.z = 0;
    this.hp = this.spec.maxHp;
    this.reloadLeft = 0;
    this.alive = true;
    this.respawnTimer = 0;
    this.root.visible = true;
    this.syncTransform();
  }

  applyDamage(amount: number): boolean {
    if (!this.alive) return false;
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
    colliders: ReadonlyArray<ObstacleCollider>,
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
    this.turret.rotation.y += yawChange;
    this.barrel.rotation.z = -THREE.MathUtils.clamp(nextPitch, this.minPitch, this.maxPitch);

    const targets = trackTargets(throttle, steer, this.spec.drive);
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

  private resolveCollisions(colliders: ReadonlyArray<ObstacleCollider>, others: ReadonlyArray<TankActor>) {
    const limit = MAP_HALF - 2.5;
    this.pose.x = THREE.MathUtils.clamp(this.pose.x, -limit, limit);
    this.pose.z = THREE.MathUtils.clamp(this.pose.z, -limit, limit);

    const r = this.spec.hitRadius;
    for (const obs of colliders) {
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

    for (const other of others) {
      if (other === this || !other.alive) continue;
      const dx = this.pose.x - other.pose.x;
      const dz = this.pose.z - other.pose.z;
      const minD = r + other.spec.hitRadius;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        const push = (minD - d) * 0.5;
        this.pose.x += (dx / d) * push;
        this.pose.z += (dz / d) * push;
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
