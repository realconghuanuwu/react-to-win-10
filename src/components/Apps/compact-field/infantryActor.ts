import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { TankActor } from './tankActor';
import { RESPAWN_SECONDS, WORLD_SCALE } from './tankActor';
import {
  getTerrainHeight,
  intersectSegmentVerticalCylinder,
  MAP_HALF,
  SPAWN_POINTS,
  type Faction,
  type ObstacleCollider,
} from './worldMap';

export type InfantryId = 'azusa' | 'koharu';
export type InfantryStance = 'stand' | 'crouch' | 'prone';
export type InfantryAnimName = 'Idle' | 'Walk' | 'Run' | 'Jump' | 'Crouch' | 'Prone' | 'Repair';
export type InfantryWeaponSlot = 'rifle' | 'at4';

export const INFANTRY_WEAPON_URLS = {
  ak47: 'assets/compact-field/weapon-ak47.glb',
  m4a1: 'assets/compact-field/weapon-m4a1.glb',
  at4: 'assets/compact-field/weapon-at4.glb',
} as const;

export interface InfantryWeaponTemplates {
  ak47: GLTF;
  m4a1: GLTF;
  at4: GLTF;
}

export interface InfantrySpec {
  id: InfantryId;
  faction: Faction;
  label: string;
  url: string;
  targetHeight: number;
  maxHp: number;
  hitRadius: number;
  hitHeight: number;
  walkSpeed: number;
  runSpeed: number;
  crouchSpeed: number;
  proneSpeed: number;
}

export const INFANTRY_SPECS: Record<InfantryId, InfantrySpec> = {
  azusa: {
    id: 'azusa',
    faction: 'soviet',
    label: 'Azusa',
    url: 'assets/compact-field/infantry-azusa.glb',
    targetHeight: 0.62,
    maxHp: 100,
    hitRadius: 0.24,
    hitHeight: 0.62,
    walkSpeed: 14 / 3.6 / WORLD_SCALE,
    runSpeed: 24 / 3.6 / WORLD_SCALE,
    crouchSpeed: 8.5 / 3.6 / WORLD_SCALE,
    proneSpeed: 4.5 / 3.6 / WORLD_SCALE,
  },
  koharu: {
    id: 'koharu',
    faction: 'germany',
    label: 'Koharu',
    url: 'assets/compact-field/infantry-koharu.glb',
    targetHeight: 0.62,
    maxHp: 100,
    hitRadius: 0.24,
    hitHeight: 0.62,
    walkSpeed: 14 / 3.6 / WORLD_SCALE,
    runSpeed: 24 / 3.6 / WORLD_SCALE,
    crouchSpeed: 8.5 / 3.6 / WORLD_SCALE,
    proneSpeed: 4.5 / 3.6 / WORLD_SCALE,
  },
};

export interface InfantryNetSnapshot {
  id: string;
  name?: string;
  faction?: Faction;
  peerId?: string | null;
  x: number;
  z: number;
  yaw: number;
  jumpY: number;
  stance: InfantryStance;
  sprinting: boolean;
  activeWeapon: InfantryWeaponSlot;
  hp: number;
  alive: boolean;
  respawnTimer: number;
  inVehicleId: string | null;
  assignedTankId?: string;
  kills: number;
  deaths: number;
  assists: number;
}

function makeInfantryMarkerTexture(faction: Faction): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = faction === 'soviet' ? '#7ec3ff' : '#ff8c7a';
  ctx.beginPath();
  ctx.arc(32, 32, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#141814';
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const infantryMarkerTextures: Partial<Record<Faction, THREE.CanvasTexture>> = {};

export class InfantryActor {
  readonly id: string;
  name: string;
  readonly faction: Faction;
  readonly spec: InfantrySpec;
  isPlayer: boolean;
  isHuman: boolean;
  peerId: string | null;
  readonly spawnIndex: number;
  assignedTankId: string;

  readonly root = new THREE.Group();
  readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<InfantryAnimName, THREE.AnimationAction>();
  private currentAnim: InfantryAnimName | null = null;
  private readonly weaponSocket = new THREE.Group();
  private readonly rifleGroup = new THREE.Group();
  private readonly at4Group = new THREE.Group();
  private readonly marker: THREE.Sprite;
  readonly pose = { x: 0, z: 0, yaw: 0 };

  hp: number;
  alive = true;
  respawnTimer = 0;
  inVehicleId: string | null = null;
  kills = 0;
  deaths = 0;
  assists = 0;
  isRepairingVisual = false;
  moveSpeed = 0;
  stance: InfantryStance = 'stand';
  sprinting = false;
  activeWeapon: InfantryWeaponSlot = 'rifle';
  at4ReloadLeft = 0;
  rifleCooldown = 0;
  jumpY = 0;
  jumpVy = 0;
  isGrounded = true;

  private customSpawn: { x: number; z: number; yaw: number } | null = null;
  private netTarget: { x: number; z: number; yaw: number; jumpY: number } | null = null;
  private readonly tmpColliders: ObstacleCollider[] = [];
  private animLodLevel: 0 | 1 | 2 = 0;
  private animAccumDt = 0;

  /**
   * Updates skeletal animation LOD from camera frustum & distance:
   * 0 = full-rate mixer, 1 = throttled ~18 Hz mixer, 2 = skip skeletal mixer while off-frustum.
   */
  applyEntityCulling(offFrustum: boolean, distSq: number, zoomed: boolean) {
    if (this.isPlayer) {
      this.animLodLevel = 0;
      return;
    }
    const nearSq = (zoomed ? 110 : 45) ** 2;
    this.animLodLevel = offFrustum ? 2 : distSq > nearSq ? 1 : 0;
  }

  constructor(
    id: string,
    name: string,
    spec: InfantrySpec,
    template: GLTF,
    isPlayer: boolean,
    spawnIndex: number,
    assignedTankId: string,
    peerId: string | null = null,
    weaponTemplates?: InfantryWeaponTemplates,
  ) {
    this.id = id;
    this.name = name;
    this.spec = spec;
    this.faction = spec.faction;
    this.isPlayer = isPlayer;
    this.isHuman = true;
    this.peerId = peerId;
    this.spawnIndex = spawnIndex;
    this.assignedTankId = assignedTankId;
    this.hp = spec.maxHp;

    const model = cloneSkinned(template.scene);
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
      }
    });
    // Rigged GLB faces +Z; rotate -90 deg so local forward matches -X (same as TankActor)
    model.rotation.y = -Math.PI / 2;
    this.root.add(model);

    this.mixer = new THREE.AnimationMixer(model);
    const animNames: InfantryAnimName[] = ['Idle', 'Walk', 'Run', 'Jump', 'Crouch', 'Prone', 'Repair'];
    for (const animName of animNames) {
      const clip = THREE.AnimationClip.findByName(template.animations, animName);
      if (clip) {
        const action = this.mixer.clipAction(clip);
        if (animName === 'Jump') {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
        }
        this.actions.set(animName, action);
      }
    }
    this.playAnimation('Idle', 0);

    if (weaponTemplates) {
      const chest = model.getObjectByName('Chest') ?? model;
      this.weaponSocket.position.set(-0.085, -0.02, 0.06);
      chest.add(this.weaponSocket);

      const normalizeWeapon = (gltf: GLTF, targetLen: number, muzzleAtPosX: boolean) => {
        const w = gltf.scene.clone(true);
        w.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        w.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(w);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxSpan = Math.max(0.001, size.x, size.z);
        const s = targetLen / maxSpan;
        const wrap = new THREE.Group();
        wrap.scale.setScalar(s);
        w.position.set(-center.x, -center.y, -center.z);
        wrap.add(w);
        // Align muzzle along +Z in Chest space (which becomes -X forward in world)
        wrap.rotation.y = muzzleAtPosX ? -Math.PI / 2 : Math.PI / 2;
        return wrap;
      };

      const rifleGltf = this.faction === 'soviet' ? weaponTemplates.ak47 : weaponTemplates.m4a1;
      this.rifleGroup.add(normalizeWeapon(rifleGltf, 0.34, false));
      this.rifleGroup.position.set(0, 0, 0.08);

      this.at4Group.add(normalizeWeapon(weaponTemplates.at4, 0.48, false));
      this.at4Group.position.set(-0.01, 0.06, 0.04);
      this.at4Group.visible = false;

      this.weaponSocket.add(this.rifleGroup, this.at4Group);
    }

    if (!infantryMarkerTextures[this.faction]) {
      infantryMarkerTextures[this.faction] = makeInfantryMarkerTexture(this.faction);
    }
    const mat = new THREE.SpriteMaterial({
      map: infantryMarkerTextures[this.faction],
      depthTest: false,
      transparent: true,
    });
    this.marker = new THREE.Sprite(mat);
    this.marker.raycast = () => {};
    this.marker.position.set(0, spec.targetHeight + 0.32, 0);
    this.marker.scale.set(0.36, 0.36, 0.36);
    this.marker.visible = false;
    this.root.add(this.marker);

    this.spawnNearBase();
  }

  setWeapon(slot: InfantryWeaponSlot) {
    this.activeWeapon = slot;
    this.syncWeaponVisibility();
  }

  private syncWeaponVisibility() {
    const show = this.alive && this.inVehicleId === null && !this.isRepairingVisual;
    this.weaponSocket.visible = show;
    this.rifleGroup.visible = show && this.activeWeapon === 'rifle';
    this.at4Group.visible = show && this.activeWeapon === 'at4';
  }

  getWeaponMuzzleWorld(aimPoint?: THREE.Vector3): { origin: THREE.Vector3; direction: THREE.Vector3 } {
    this.root.updateMatrixWorld(true);
    const origin = new THREE.Vector3(0, 0.02, 0.22);
    this.weaponSocket.localToWorld(origin);
    const direction = aimPoint
      ? aimPoint.clone().sub(origin).normalize()
      : new THREE.Vector3(-Math.cos(this.pose.yaw), 0, Math.sin(this.pose.yaw)).normalize();
    return { origin, direction };
  }

  private playAnimation(name: InfantryAnimName, fadeSec = 0.14) {
    if (this.currentAnim === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.currentAnim ? this.actions.get(this.currentAnim) : undefined;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && prev !== next && fadeSec > 0) {
      prev.crossFadeTo(next, fadeSec, false);
    } else if (prev && prev !== next) {
      prev.stop();
    }
    this.currentAnim = name;
  }

  private updateAnimation(dt: number) {
    let desired: InfantryAnimName = 'Idle';
    if (!this.isGrounded || this.jumpY > 0.02) {
      desired = 'Jump';
    } else if (this.isRepairingVisual) {
      desired = 'Repair';
    } else if (this.stance === 'prone') {
      desired = 'Prone';
    } else if (this.stance === 'crouch') {
      desired = 'Crouch';
    } else if (this.moveSpeed > 0.05) {
      desired = this.sprinting ? 'Run' : 'Walk';
    }
    const animChanged = this.currentAnim !== desired;
    this.playAnimation(desired, desired === 'Jump' ? 0.08 : 0.14);
    const active = this.currentAnim ? this.actions.get(this.currentAnim) : undefined;
    if (active) {
      if ((desired === 'Crouch' || desired === 'Prone') && this.moveSpeed > 0.05) {
        active.setEffectiveTimeScale(1.4);
      } else {
        active.setEffectiveTimeScale(1);
      }
    }
    if (dt <= 0) return;
    if (!animChanged && this.animLodLevel === 2) {
      this.animAccumDt = 0;
      return;
    }
    if (!animChanged && this.animLodLevel === 1) {
      this.animAccumDt += dt;
      if (this.animAccumDt < 0.055) return;
      const stepDt = this.animAccumDt;
      this.animAccumDt = 0;
      this.mixer.update(stepDt);
      return;
    }
    this.animAccumDt = 0;
    this.mixer.update(dt);
  }

  get currentHitHeight(): number {
    if (this.stance === 'prone') return 0.22;
    if (this.stance === 'crouch') return 0.44;
    return this.spec.hitHeight;
  }

  setMarkerVisible(visible: boolean) {
    this.marker.visible = visible && this.alive && this.inVehicleId === null;
  }

  setCustomSpawn(x: number, z: number, yaw: number) {
    this.customSpawn = { x, z, yaw };
  }

  spawnNearTank(tankPose: { x: number; z: number; yaw: number }) {
    const backX = Math.cos(tankPose.yaw);
    const backZ = -Math.sin(tankPose.yaw);
    this.pose.x = THREE.MathUtils.clamp(tankPose.x + backX * 2.35, -(MAP_HALF - 4), MAP_HALF - 4);
    this.pose.z = THREE.MathUtils.clamp(tankPose.z + backZ * 2.35, -(MAP_HALF - 4), MAP_HALF - 4);
    this.pose.yaw = tankPose.yaw;
    this.hp = this.spec.maxHp;
    this.alive = true;
    this.respawnTimer = 0;
    this.inVehicleId = null;
    this.isRepairingVisual = false;
    this.moveSpeed = 0;
    this.stance = 'stand';
    this.sprinting = false;
    this.jumpY = 0;
    this.jumpVy = 0;
    this.isGrounded = true;
    this.netTarget = null;
    this.root.visible = true;
    this.playAnimation('Idle', 0);
    this.syncTransform(0);
  }

  spawnNearBase() {
    if (this.customSpawn) {
      this.spawnNearTank(this.customSpawn);
      return;
    }
    const slots = SPAWN_POINTS[this.faction];
    const slot = slots[this.spawnIndex % slots.length];
    this.spawnNearTank(slot);
  }

  enterVehicle(tankId: string) {
    this.inVehicleId = tankId;
    this.isRepairingVisual = false;
    this.moveSpeed = 0;
    this.stance = 'stand';
    this.sprinting = false;
    this.jumpY = 0;
    this.jumpVy = 0;
    this.isGrounded = true;
    this.root.visible = false;
    this.marker.visible = false;
  }

  exitVehicle(x: number, z: number, yaw: number) {
    this.inVehicleId = null;
    this.pose.x = x;
    this.pose.z = z;
    this.pose.yaw = yaw;
    this.isRepairingVisual = false;
    this.moveSpeed = 0;
    this.stance = 'stand';
    this.sprinting = false;
    this.jumpY = 0;
    this.jumpVy = 0;
    this.isGrounded = true;
    this.root.visible = this.alive;
    this.playAnimation('Idle', 0);
    this.syncTransform(0);
  }

  triggerJump() {
    if (!this.alive || this.inVehicleId !== null || !this.isGrounded) return;
    if (this.stance !== 'stand') {
      this.stance = 'stand';
      return;
    }
    this.isGrounded = false;
    this.jumpVy = 2.65;
  }

  toggleCrouch() {
    if (!this.alive || this.inVehicleId !== null || !this.isGrounded) return;
    this.stance = this.stance === 'crouch' ? 'stand' : 'crouch';
  }

  toggleProne() {
    if (!this.alive || this.inVehicleId !== null || !this.isGrounded) return;
    this.stance = this.stance === 'prone' ? 'stand' : 'prone';
  }

  applyDamage(amount: number): boolean {
    if (!this.alive || this.inVehicleId !== null) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.alive = false;
      this.respawnTimer = RESPAWN_SECONDS;
      this.moveSpeed = 0;
      this.isRepairingVisual = false;
      this.root.visible = false;
      this.marker.visible = false;
      return true;
    }
    return false;
  }

  testSegmentHit(worldStart: THREE.Vector3, worldEnd: THREE.Vector3): THREE.Vector3 | null {
    if (!this.alive || this.inVehicleId !== null) return null;
    const baseY = getTerrainHeight(this.pose.x, this.pose.z) + this.jumpY;
    const t = intersectSegmentVerticalCylinder(
      worldStart.x,
      worldStart.y,
      worldStart.z,
      worldEnd.x,
      worldEnd.y,
      worldEnd.z,
      this.pose.x,
      baseY,
      this.pose.z,
      this.spec.hitRadius,
      this.currentHitHeight,
    );
    if (t === null) return null;
    return new THREE.Vector3().lerpVectors(worldStart, worldEnd, t);
  }

  step(
    dt: number,
    forwardInput: number,
    strafeInput: number,
    camYaw: number,
    sprintHeld: boolean,
    colliders:
      | ReadonlyArray<ObstacleCollider>
      | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
    tanks: ReadonlyArray<TankActor>,
    others: ReadonlyArray<InfantryActor>,
  ): number {
    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      return 0;
    }
    if (this.inVehicleId !== null) {
      this.root.visible = false;
      this.moveSpeed = 0;
      return 0;
    }
    this.root.visible = true;

    this.at4ReloadLeft = Math.max(0, this.at4ReloadLeft - dt);
    this.rifleCooldown = Math.max(0, this.rifleCooldown - dt);

    if (!this.isGrounded && dt > 0) {
      this.jumpY += this.jumpVy * dt;
      this.jumpVy -= 9.8 * dt;
      if (this.jumpY <= 0) {
        this.jumpY = 0;
        this.jumpVy = 0;
        this.isGrounded = true;
      }
    }

    const fwdX = -Math.cos(camYaw);
    const fwdZ = Math.sin(camYaw);
    const rightX = -Math.sin(camYaw);
    const rightZ = -Math.cos(camYaw);

    let dirX = fwdX * forwardInput + rightX * strafeInput;
    let dirZ = fwdZ * forwardInput + rightZ * strafeInput;
    const len = Math.hypot(dirX, dirZ);

    this.sprinting = sprintHeld && len > 0.01 && this.isGrounded;
    if (this.sprinting && this.stance !== 'stand') {
      this.stance = 'stand';
    }

    if (len > 0.01 && dt > 0) {
      dirX /= len;
      dirZ /= len;
      const speed = this.sprinting
        ? this.spec.runSpeed
        : this.stance === 'prone'
          ? this.spec.proneSpeed
          : this.stance === 'crouch'
            ? this.spec.crouchSpeed
            : this.spec.walkSpeed;
      this.pose.x += dirX * speed * dt;
      this.pose.z += dirZ * speed * dt;
      const targetYaw = Math.atan2(dirZ, -dirX);
      const yawDiff = Math.atan2(Math.sin(targetYaw - this.pose.yaw), Math.cos(targetYaw - this.pose.yaw));
      this.pose.yaw = Math.atan2(
        Math.sin(this.pose.yaw + yawDiff * (1 - Math.exp(-14 * dt))),
        Math.cos(this.pose.yaw + yawDiff * (1 - Math.exp(-14 * dt))),
      );
      this.moveSpeed = speed;
    } else {
      this.moveSpeed = 0;
    }

    this.resolveCollisions(colliders, tanks, others);
    this.syncTransform(dt);
    return this.moveSpeed;
  }

  private resolveCollisions(
    colliders:
      | ReadonlyArray<ObstacleCollider>
      | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
    tanks: ReadonlyArray<TankActor>,
    others: ReadonlyArray<InfantryActor>,
  ) {
    const limit = MAP_HALF - 2.0;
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

    for (const tank of tanks) {
      if (!tank.alive) continue;
      const dx = this.pose.x - tank.pose.x;
      const dz = this.pose.z - tank.pose.z;
      const minD = r + tank.spec.hitRadius * 0.88;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        this.pose.x += (dx / d) * push;
        this.pose.z += (dz / d) * push;
      }
    }

    for (const other of others) {
      if (other === this || !other.alive || other.inVehicleId !== null) continue;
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

  syncTransform(dt: number) {
    const y = getTerrainHeight(this.pose.x, this.pose.z) + this.jumpY;
    this.root.position.set(this.pose.x, y, this.pose.z);
    this.root.rotation.set(0, this.pose.yaw, 0);
    this.marker.position.y = this.currentHitHeight + 0.3;
    this.syncWeaponVisibility();
    this.updateAnimation(dt);
  }

  exportSnapshot(includeMeta = true): InfantryNetSnapshot {
    const snap: InfantryNetSnapshot = {
      id: this.id,
      x: Number(this.pose.x.toFixed(3)),
      z: Number(this.pose.z.toFixed(3)),
      yaw: Number(this.pose.yaw.toFixed(4)),
      jumpY: Number(this.jumpY.toFixed(3)),
      stance: this.stance,
      sprinting: this.sprinting,
      activeWeapon: this.activeWeapon,
      hp: this.hp,
      alive: this.alive,
      respawnTimer: Number(this.respawnTimer.toFixed(2)),
      inVehicleId: this.inVehicleId,
      kills: this.kills,
      deaths: this.deaths,
      assists: this.assists,
    };
    if (includeMeta) {
      snap.name = this.name;
      snap.faction = this.faction;
      snap.peerId = this.peerId;
      snap.assignedTankId = this.assignedTankId;
    }
    return snap;
  }

  applyNetworkSnapshot(snap: InfantryNetSnapshot, immediate = false, skipPose = false) {
    const wasAlive = this.alive;
    const prevVehicle = this.inVehicleId;
    if (snap.name !== undefined) this.name = snap.name;
    if (snap.peerId !== undefined) this.peerId = snap.peerId;
    this.hp = snap.hp;
    this.alive = snap.alive;
    this.respawnTimer = snap.respawnTimer;
    this.inVehicleId = snap.inVehicleId;
    if (snap.assignedTankId !== undefined) this.assignedTankId = snap.assignedTankId;
    this.kills = snap.kills;
    this.deaths = snap.deaths;
    this.assists = snap.assists;
    if (!skipPose) {
      this.stance = snap.stance ?? 'stand';
      this.sprinting = Boolean(snap.sprinting);
      this.activeWeapon = snap.activeWeapon ?? 'rifle';
    }
    this.root.visible = this.alive && this.inVehicleId === null;

    const respawned = !wasAlive && snap.alive;
    const exitedVehicle = prevVehicle !== null && snap.inVehicleId === null;
    if (immediate || respawned || exitedVehicle) {
      this.pose.x = snap.x;
      this.pose.z = snap.z;
      this.pose.yaw = snap.yaw;
      this.jumpY = snap.jumpY ?? 0;
      this.isGrounded = this.jumpY <= 0.01;
      this.netTarget = null;
      this.syncTransform(0);
      return;
    }
    if (skipPose) {
      this.netTarget = null;
      return;
    }
    this.netTarget = { x: snap.x, z: snap.z, yaw: snap.yaw, jumpY: snap.jumpY ?? 0 };
  }

  stepRemoteVisual(dt: number) {
    if (!this.alive || this.inVehicleId !== null) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    if (this.netTarget && dt > 0) {
      const prevX = this.pose.x;
      const prevZ = this.pose.z;
      const blend = 1 - Math.exp(-15 * dt);
      this.pose.x = THREE.MathUtils.lerp(this.pose.x, this.netTarget.x, blend);
      this.pose.z = THREE.MathUtils.lerp(this.pose.z, this.netTarget.z, blend);
      this.jumpY = THREE.MathUtils.lerp(this.jumpY, this.netTarget.jumpY, blend);
      this.isGrounded = this.jumpY <= 0.02;
      const yawDiff = Math.atan2(
        Math.sin(this.netTarget.yaw - this.pose.yaw),
        Math.cos(this.netTarget.yaw - this.pose.yaw),
      );
      this.pose.yaw += yawDiff * blend;
      this.moveSpeed = Math.hypot(this.pose.x - prevX, this.pose.z - prevZ) / dt;
    } else {
      this.moveSpeed = 0;
    }
    this.syncTransform(dt);
  }
}
