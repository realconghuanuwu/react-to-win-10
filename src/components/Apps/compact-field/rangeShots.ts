import * as THREE from 'three';
import type { InfantryActor } from './infantryActor';
import type { PlaneActor, PlaneHitZone } from './planeActor';
import {
  getShellBallistics,
  getShellZoneMultiplier,
  HE_BLAST_RADIUS,
  type ArmorZone,
  type ShellType,
  type TankActor,
  type TankId,
} from './tankActor';

/**
 * Caliber-proportional terrain crater & blast scale (WORLD_SCALE = 3).
 * Small rounds (MGs) = 0; 20/30mm autocannon = 0.18; 45-57mm = 0.28-0.52;
 * 75-88mm = 0.42-0.74; 122-152mm = 0.58-1.08.
 */
export function getTankImpactScale(tankId: TankId, shellType: ShellType): number {
  const isHe = shellType === 'he';
  switch (tankId) {
    case 'bt7': return isHe ? 0.44 : 0.28;
    case 'puma': return isHe ? 0.48 : 0.30;
    case 't34': return isHe ? 0.52 : 0.34;
    case 'pz4h': return isHe ? 0.64 : 0.42;
    case 'tiger1': return isHe ? 0.74 : 0.48;
    case 'is2': return isHe ? 0.90 : 0.58;
    case 'kv2': return isHe ? 1.08 : 0.68;
  }
}
import type { BattlefieldTerrain } from './terrain';
import { getTerrainHeight, intersectSegmentVerticalCylinder, isInFactionSafezone, MAP_HALF, type Faction, type ObstacleCollider } from './worldMap';

const MUZZLE_SPEED = 135;
export const SHOT_GRAVITY = 1.5;
export const COAX_MUZZLE_SPEED = 185;
const NEARBY_BLOCK_DISTANCE = 40;
const PREVIEW_STEP_SECONDS = 1 / 30;

type ShotColliders = ReadonlyArray<ObstacleCollider> | BattlefieldTerrain['queryColliders'];

function getShotGravity(isTracer: boolean) {
  return isTracer ? SHOT_GRAVITY * 0.45 : SHOT_GRAVITY;
}

function getObstacleHitT(from: THREE.Vector3, to: THREE.Vector3, colliders: ShotColliders) {
  const midX = (from.x + to.x) * 0.5;
  const midZ = (from.z + to.z) * 0.5;
  const radius = Math.hypot(to.x - from.x, to.z - from.z) * 0.5 + 2.5;
  const nearby = typeof colliders === 'function' ? colliders(midX, midZ, radius) : colliders;
  let nearest = Infinity;
  for (const obs of nearby) {
    const t = intersectSegmentVerticalCylinder(
      from.x, from.y, from.z, to.x, to.y, to.z,
      obs.x, getTerrainHeight(obs.x, obs.z), obs.z, obs.radius, obs.height,
    );
    if (t !== null && t < nearest) nearest = t;
  }
  return nearest;
}

export function predictNearbyPlantImpact(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  shooter: TankActor,
  isTracer: boolean,
  testSoftObstacle: BattlefieldTerrain['testSoftObstacleSegment'],
  colliders: ShotColliders,
  tanks: readonly TankActor[],
  infantry: readonly InfantryActor[],
): THREE.Vector3 | null {
  const speed = isTracer ? COAX_MUZZLE_SPEED : getShellBallistics(shooter.spec, shooter.shellType).muzzleSpeed;
  const endTime = NEARBY_BLOCK_DISTANCE / speed;
  const gravity = getShotGravity(isTracer);
  const previous = new THREE.Vector3();
  const next = new THREE.Vector3();
  previous.copy(origin);
  for (let time = 0; time < endTime;) {
    time = Math.min(time + PREVIEW_STEP_SECONDS, endTime);
    next.copy(origin).addScaledVector(direction, speed * time);
    next.y -= 0.5 * gravity * time * time;

    const plant = testSoftObstacle(previous.x, previous.y, previous.z, next.x, next.y, next.z);
    const midX = (previous.x + next.x) * 0.5;
    const midZ = (previous.z + next.z) * 0.5;
    const reach = Math.hypot(next.x - previous.x, next.z - previous.z) * 0.5;
    const plantDistanceSq = plant ? previous.distanceToSquared(plant.point) : Infinity;
    for (const tank of tanks) {
      if (!tank.alive || tank.faction === shooter.faction) continue;
      if (Math.hypot(tank.pose.x - midX, tank.pose.z - midZ) > reach + tank.spec.hitRadius * 1.85) continue;
      const hit = tank.testSegmentHit(previous, next);
      if (hit && previous.distanceToSquared(hit.worldPoint) <= plantDistanceSq) return null;
    }
    for (const unit of infantry) {
      if (!unit.alive || unit.inVehicleId !== null || unit.faction === shooter.faction) continue;
      if (Math.hypot(unit.pose.x - midX, unit.pose.z - midZ) > reach + 2.5) continue;
      const hit = unit.testSegmentHit(previous, next);
      if (hit && previous.distanceToSquared(hit) <= plantDistanceSq) return null;
    }

    const obstacleT = getObstacleHitT(previous, next, colliders);
    if (plant && plant.t <= obstacleT) return plant.point;
    if (obstacleT !== Infinity || next.y <= getTerrainHeight(next.x, next.z) + 0.03) return null;
    previous.copy(next);
  }
  return null;
}
const MAX_FLIGHT_TIME = 6.2;
const IMPACT_TIME = 0.55;
const FLASH_TIME = 0.08;

export interface ShootableAirTarget {
  id: string;
  label: string;
  faction: Faction;
  alive: boolean;
  position: THREE.Vector3;
  hitRadius: number;
  applyDamage: (amount: number) => boolean;
}

export interface PlaneShotHitEvent {
  attackerId: string;
  attackerFaction: Faction;
  victim: PlaneActor;
  killed: boolean;
  damage: number;
  zone: PlaneHitZone;
  impactPoint: THREE.Vector3;
  isTracer: boolean;
}

export interface AirTargetShotHitEvent {
  attackerId: string;
  attackerFaction: Faction;
  target: ShootableAirTarget;
  killed: boolean;
  damage: number;
  impactPoint: THREE.Vector3;
}

export interface ShotHitEvent {
  attackerId: string;
  attackerFaction: Faction;
  victim: TankActor;
  killed: boolean;
  damage: number;
  zone: ArmorZone;
  trackSide?: 'left' | 'right';
  impactPoint: THREE.Vector3;
  isTracer: boolean;
  trackBroken?: boolean;
}

export interface InfantryShotHitEvent {
  attackerId: string;
  attackerFaction: Faction;
  victim: InfantryActor;
  killed: boolean;
  damage: number;
  impactPoint: THREE.Vector3;
  isTracer: boolean;
}

export function createRangeShots(scene: THREE.Scene) {
  const sphere = new THREE.SphereGeometry(1, 12, 8);
  const ring = new THREE.RingGeometry(0.74, 1, 24);
  const tracer = new THREE.MeshBasicMaterial({ color: '#ffca74', toneMapped: false });
  const flare = new THREE.MeshBasicMaterial({
    color: '#fff1a6',
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const blastMat = new THREE.MeshBasicMaterial({ color: '#ff8e3c', transparent: true, depthWrite: false, toneMapped: false });
  const dust = new THREE.MeshBasicMaterial({ color: '#bfa986', transparent: true, depthWrite: false });
  const dirtPuffTex = (() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
      grad.addColorStop(0, 'rgba(176, 156, 124, 0.92)');
      grad.addColorStop(0.45, 'rgba(138, 120, 92, 0.58)');
      grad.addColorStop(0.78, 'rgba(105, 92, 70, 0.18)');
      grad.addColorStop(1, 'rgba(90, 78, 58, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  })();
  const up = new THREE.Vector3(0, 1, 0);
  const tangent = new THREE.Vector3();
  const tmpPrevPos = new THREE.Vector3();
  const tmpObsPoint = new THREE.Vector3();
  const tmpImpactPos = new THREE.Vector3();
  const shotsGroup = new THREE.Group();
  shotsGroup.name = 'PooledRangeShots';
  scene.add(shotsGroup);

  interface ShotItem {
    origin: THREE.Vector3;
    velocity: THREE.Vector3;
    gravity: number;
    ownerId: string;
    ownerFaction: Faction;
    damage: number;
    isTracer: boolean;
    isAutocannon: boolean;
    suppressFlash: boolean;
    impactScale: number;
    shellType: ShellType;
    visualOnly: boolean;
    trail: THREE.Mesh;
    flash: THREE.Mesh;
    impact: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    age: number;
    impactAge: number;
    impacted: boolean;
  }

  interface BlastItem {
    mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
    age: number;
    maxAge: number;
    maxScale: number;
  }

  interface DirtPuffItem {
    sprite: THREE.Sprite;
    vx: number;
    vy: number;
    vz: number;
    age: number;
    maxAge: number;
    startScale: number;
    endScale: number;
    startOpacity: number;
  }

  const shots: ShotItem[] = [];
  const shotPool: ShotItem[] = [];
  const blasts: BlastItem[] = [];
  const blastPool: BlastItem[] = [];
  const dirtPuffs: DirtPuffItem[] = [];
  const dirtPuffPool: DirtPuffItem[] = [];

  function acquireShot(): ShotItem {
    const pooled = shotPool.pop();
    if (pooled) return pooled;
    const trail = new THREE.Mesh(sphere, tracer);
    trail.visible = false;
    const flash = new THREE.Mesh(sphere, flare);
    flash.visible = false;
    const impact = new THREE.Mesh(ring, dust.clone());
    impact.rotation.x = -Math.PI / 2;
    impact.visible = false;
    shotsGroup.add(trail, flash, impact);
    return {
      origin: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      gravity: SHOT_GRAVITY,
      ownerId: 'player',
      ownerFaction: 'soviet',
      damage: 110,
      isTracer: false,
      isAutocannon: false,
      suppressFlash: false,
      impactScale: 0.42,
      shellType: 'ap',
      visualOnly: false,
      trail,
      flash,
      impact,
      age: 0,
      impactAge: 0,
      impacted: false,
    };
  }

  function releaseShot(shot: ShotItem) {
    shot.trail.visible = false;
    shot.flash.visible = false;
    shot.impact.visible = false;
    shotPool.push(shot);
  }

  function spawnBlast(pos: THREE.Vector3, maxScale: number, maxAge = 0.5) {
    let item = blastPool.pop();
    if (!item) {
      const mesh = new THREE.Mesh(sphere, blastMat.clone());
      shotsGroup.add(mesh);
      item = { mesh, age: 0, maxAge, maxScale };
    } else {
      item.age = 0;
      item.maxAge = maxAge;
      item.maxScale = maxScale;
    }
    item.mesh.position.copy(pos);
    item.mesh.scale.setScalar(0.2);
    item.mesh.material.opacity = 0.85;
    item.mesh.visible = true;
    blasts.push(item);
  }

  function releaseBlast(b: BlastItem) {
    b.mesh.visible = false;
    blastPool.push(b);
  }

  function spawnDirtKick(pos: THREE.Vector3, count: number, scaleMult: number) {
    for (let k = 0; k < count; k++) {
      let puff = dirtPuffPool.pop();
      if (!puff) {
        if (dirtPuffs.length >= 64) {
          puff = dirtPuffs.shift()!;
        } else {
          const mat = new THREE.SpriteMaterial({
            map: dirtPuffTex,
            transparent: true,
            opacity: 0.7,
            depthWrite: false,
          });
          const sprite = new THREE.Sprite(mat);
          sprite.visible = false;
          shotsGroup.add(sprite);
          puff = {
            sprite,
            vx: 0,
            vy: 0,
            vz: 0,
            age: 0,
            maxAge: 0.32,
            startScale: 0.14,
            endScale: 0.45,
            startOpacity: 0.65,
          };
        }
      }
      const angle = Math.random() * Math.PI * 2;
      const horiz = (0.35 + Math.random() * 0.85) * scaleMult;
      puff.sprite.position.set(
        pos.x + (Math.random() - 0.5) * 0.16 * scaleMult,
        pos.y + 0.08,
        pos.z + (Math.random() - 0.5) * 0.16 * scaleMult,
      );
      puff.vx = Math.cos(angle) * horiz;
      puff.vy = (1.9 + Math.random() * 1.6) * Math.min(2.2, scaleMult * 0.9 + 0.35);
      puff.vz = Math.sin(angle) * horiz;
      puff.age = 0;
      puff.maxAge = (0.26 + Math.random() * 0.16) * (0.85 + scaleMult * 0.25);
      puff.startScale = (0.14 + Math.random() * 0.06) * scaleMult;
      puff.endScale = (0.42 + Math.random() * 0.22) * scaleMult;
      puff.startOpacity = Math.min(0.75, 0.55 + Math.random() * 0.15);
      puff.sprite.scale.setScalar(puff.startScale);
      puff.sprite.material.opacity = puff.startOpacity;
      puff.sprite.visible = true;
      dirtPuffs.push(puff);
    }
  }

  function releaseDirtPuff(p: DirtPuffItem) {
    p.sprite.visible = false;
    dirtPuffPool.push(p);
  }

  function reset() {
    for (const shot of shots) releaseShot(shot);
    shots.length = 0;
    for (const b of blasts) releaseBlast(b);
    blasts.length = 0;
    for (const p of dirtPuffs) releaseDirtPuff(p);
    dirtPuffs.length = 0;
  }

  return {
    spawnExplosion(pos: THREE.Vector3) {
      spawnBlast(pos, 1.85, 0.75);
    },

    fire(
      origin: THREE.Vector3,
      direction: THREE.Vector3,
      muzzleSpeed = MUZZLE_SPEED,
      ownerId = 'player',
      ownerFaction: Faction = 'soviet',
      damage = 110,
      isTracer = false,
      visualOnly = false,
      shellType: ShellType = 'ap',
      shooterVelocity?: THREE.Vector3,
      isAutocannon = false,
      impactScale?: number,
      suppressFlash = false,
    ) {
      const shot = acquireShot();
      shot.origin.copy(origin);
      shot.velocity.copy(direction).normalize().multiplyScalar(muzzleSpeed);
      if (shooterVelocity) shot.velocity.add(shooterVelocity);
      shot.gravity = getShotGravity(isTracer || isAutocannon);
      shot.ownerId = ownerId;
      shot.ownerFaction = ownerFaction;
      shot.damage = damage;
      shot.isTracer = isTracer;
      shot.isAutocannon = isAutocannon;
      shot.suppressFlash = suppressFlash;
      shot.impactScale = impactScale ?? (isTracer ? 0 : isAutocannon ? 0.18 : shellType === 'he' ? 0.64 : 0.42);
      shot.shellType = shellType;
      shot.visualOnly = visualOnly;
      shot.age = 0;
      shot.impactAge = 0;
      shot.impacted = false;

      const { trail, flash, impact } = shot;
      trail.position.copy(origin);
      if (isAutocannon) {
        trail.scale.set(0.042, 0.72, 0.042);
      } else if (isTracer) {
        trail.scale.set(0.022, 0.42, 0.022);
      } else if (shellType === 'he') {
        trail.scale.set(0.062, 0.52, 0.062);
      } else {
        trail.scale.set(0.048, 0.46, 0.048);
      }
      trail.quaternion.setFromUnitVectors(up, direction);
      trail.visible = true;

      flash.position.copy(origin);
      flash.scale.setScalar(isTracer ? 0.014 : isAutocannon ? 0.045 : shellType === 'he' ? 0.115 : 0.09);
      flash.visible = !suppressFlash;

      impact.visible = false;
      impact.material.opacity = 0.9;

      if (!isTracer && !isAutocannon) {
        spawnBlast(origin, shellType === 'he' ? 0.24 : 0.18, 0.14);
      }
      shots.push(shot);
      return true;
    },

    update(
      dt: number,
      tanks: ReadonlyArray<TankActor>,
      colliders: ShotColliders,
      onHit?: (hit: ShotHitEvent) => void,
      onGroundImpact?: (pos: THREE.Vector3, isTracer: boolean, shellType: ShellType, impactScale: number) => void,
      testSoftObstacle?: BattlefieldTerrain['testSoftObstacleSegment'],
      infantry: ReadonlyArray<InfantryActor> = [],
      onInfantryHit?: (hit: InfantryShotHitEvent) => void,
      planes: ReadonlyArray<PlaneActor> = [],
      onPlaneHit?: (hit: PlaneShotHitEvent) => void,
      airTargets: ReadonlyArray<ShootableAirTarget> = [],
      onAirTargetHit?: (hit: AirTargetShotHitEvent) => void,
    ) {
      const hadActivity = shots.length > 0 || blasts.length > 0 || dirtPuffs.length > 0;

      for (let i = shots.length - 1; i >= 0; i--) {
        const shot = shots[i];
        shot.age += dt;
        shot.flash.visible = !shot.suppressFlash && shot.age < FLASH_TIME;
        const baseFlash = shot.isTracer ? 0.014 : shot.isAutocannon ? 0.045 : 0.09;
        shot.flash.scale.setScalar(baseFlash + (shot.isTracer ? 0.045 : shot.isAutocannon ? 0.12 : 0.45) * Math.min(shot.age, FLASH_TIME));

        if (!shot.impacted) {
          const t = shot.age;
          const prevPos = tmpPrevPos.copy(shot.trail.position);
          const nx = shot.origin.x + shot.velocity.x * t;
          const ny = shot.origin.y + shot.velocity.y * t - 0.5 * shot.gravity * t * t;
          const nz = shot.origin.z + shot.velocity.z * t;
          shot.trail.position.set(nx, ny, nz);
          tangent.set(shot.velocity.x, shot.velocity.y - shot.gravity * t, shot.velocity.z).normalize();
          shot.trail.quaternion.setFromUnitVectors(up, tangent);

          // Check hit against enemy planes along segment [prevPos -> newPos]
          if (planes.length > 0) {
            let hitPlane: PlaneActor | null = null;
            let hitPlaneZone: PlaneHitZone = 'fuselage';
            let hitPlaneMult = 1;
            let hitPlanePt: THREE.Vector3 | null = null;
            let bestPlaneDistSq = Infinity;
            for (const plane of planes) {
              if (!plane.alive || plane.id === shot.ownerId || plane.faction === shot.ownerFaction) continue;
              const broadR = plane.spec.hitRadius * 2.1;
              const segDxP = nx - prevPos.x;
              const segDyP = ny - prevPos.y;
              const segDzP = nz - prevPos.z;
              const segLenSqP = segDxP * segDxP + segDyP * segDyP + segDzP * segDzP;
              let tClosest = 0;
              if (segLenSqP > 1e-8) {
                tClosest = ((plane.position.x - prevPos.x) * segDxP + (plane.position.y - prevPos.y) * segDyP + (plane.position.z - prevPos.z) * segDzP) / segLenSqP;
                tClosest = Math.max(0, Math.min(1, tClosest));
              }
              const cx = prevPos.x + segDxP * tClosest - plane.position.x;
              const cy = prevPos.y + segDyP * tClosest - plane.position.y;
              const cz = prevPos.z + segDzP * tClosest - plane.position.z;
              if (cx * cx + cy * cy + cz * cz > broadR * broadR) continue;
              const hit = plane.testSegmentHit(prevPos, shot.trail.position);
              if (hit) {
                const dSq = prevPos.distanceToSquared(hit.worldPoint);
                if (dSq < bestPlaneDistSq) {
                  bestPlaneDistSq = dSq;
                  hitPlane = plane;
                  hitPlaneZone = hit.zone;
                  hitPlaneMult = hit.multiplier;
                  hitPlanePt = hit.worldPoint;
                }
              }
            }
            if (hitPlane && hitPlanePt) {
              const baseAirDmg = shot.isTracer ? Math.max(14, Math.min(24, shot.damage)) : shot.isAutocannon ? shot.damage : Math.max(540, shot.damage);
              const dealtDamage = Math.max(1, Math.round(baseAirDmg * hitPlaneMult));
              const killed = !shot.visualOnly ? hitPlane.takeDamage(dealtDamage) : false;
              spawnBlast(hitPlanePt, killed ? 2.4 : shot.isAutocannon ? 0.72 : 0.34, killed ? 0.85 : 0.24);
              if (!shot.visualOnly) {
                onPlaneHit?.({
                  attackerId: shot.ownerId,
                  attackerFaction: shot.ownerFaction,
                  victim: hitPlane,
                  killed,
                  damage: dealtDamage,
                  zone: hitPlaneZone,
                  impactPoint: hitPlanePt,
                  isTracer: shot.isTracer,
                });
              }
              shot.impacted = true;
              shot.trail.visible = false;
              shot.impact.visible = false;
              shot.impactAge = IMPACT_TIME;
              continue;
            }
          }

          // Check hit against shootable air targets (e.g. Tu-2 carpet bombers)
          if (airTargets.length > 0) {
            let hitAir: ShootableAirTarget | null = null;
            let hitAirPt: THREE.Vector3 | null = null;
            for (const target of airTargets) {
              if (!target.alive || target.faction === shot.ownerFaction) continue;
              const segDxA = nx - prevPos.x;
              const segDyA = ny - prevPos.y;
              const segDzA = nz - prevPos.z;
              const segLenSqA = segDxA * segDxA + segDyA * segDyA + segDzA * segDzA;
              let tClosest = 0;
              if (segLenSqA > 1e-8) {
                tClosest = ((target.position.x - prevPos.x) * segDxA + (target.position.y - prevPos.y) * segDyA + (target.position.z - prevPos.z) * segDzA) / segLenSqA;
                tClosest = Math.max(0, Math.min(1, tClosest));
              }
              const px = prevPos.x + segDxA * tClosest;
              const py = prevPos.y + segDyA * tClosest;
              const pz = prevPos.z + segDzA * tClosest;
              const dx = px - target.position.x;
              const dy = py - target.position.y;
              const dz = pz - target.position.z;
              if (dx * dx + dy * dy + dz * dz <= target.hitRadius * target.hitRadius) {
                hitAir = target;
                hitAirPt = new THREE.Vector3(px, py, pz);
                break;
              }
            }
            if (hitAir && hitAirPt) {
              const dealtDamage = shot.isTracer ? Math.max(16, Math.min(24, shot.damage)) : shot.isAutocannon ? shot.damage : Math.max(450, shot.damage);
              const killed = !shot.visualOnly ? hitAir.applyDamage(dealtDamage) : false;
              spawnBlast(hitAirPt, killed ? 2.8 : shot.isAutocannon ? 0.82 : 0.36, killed ? 0.95 : 0.25);
              if (!shot.visualOnly) {
                onAirTargetHit?.({
                  attackerId: shot.ownerId,
                  attackerFaction: shot.ownerFaction,
                  target: hitAir,
                  killed,
                  damage: dealtDamage,
                  impactPoint: hitAirPt,
                });
              }
              shot.impacted = true;
              shot.trail.visible = false;
              shot.impact.visible = false;
              shot.impactAge = IMPACT_TIME;
              continue;
            }
          }

          // Check hit against enemy tanks along segment [prevPos -> newPos]
          let hitTank: TankActor | null = null;
          let hitZone: ArmorZone = 'side';
          let hitTrackSide: 'left' | 'right' | undefined;
          let hitMult = 1;
          let hitWorldPt: THREE.Vector3 | null = null;
          let tankT = Infinity;

          const newPos = shot.trail.position;
          const segDx = nx - prevPos.x;
          const segDy = ny - prevPos.y;
          const segDz = nz - prevPos.z;
          const segLenSq = segDx * segDx + segDy * segDy + segDz * segDz;
          const segLen = Math.sqrt(segLenSq);

          for (const tank of tanks) {
            if (!tank.alive || tank.faction === shot.ownerFaction) continue;
            const ty = getTerrainHeight(tank.pose.x, tank.pose.z) + 0.48;
            const wx = tank.pose.x - prevPos.x;
            const wy = ty - prevPos.y;
            const wz = tank.pose.z - prevPos.z;
            const proj = segLenSq > 0 ? Math.max(0, Math.min(1, (wx * segDx + wy * segDy + wz * segDz) / segLenSq)) : 0;
            const cx = prevPos.x + segDx * proj;
            const cy = prevPos.y + segDy * proj;
            const cz = prevPos.z + segDz * proj;
            const distSq = (cx - tank.pose.x) ** 2 + (cy - ty) ** 2 + (cz - tank.pose.z) ** 2;
            const broadR = tank.spec.hitRadius * 1.85;
            if (distSq <= broadR * broadR) {
              const boxHit = tank.testSegmentHit(prevPos, newPos);
              if (boxHit) {
                const candidateT = segLen > 1e-5 ? prevPos.distanceTo(boxHit.worldPoint) / segLen : 0;
                if (candidateT < tankT) {
                  tankT = candidateT;
                  hitTank = tank;
                  hitZone = boxHit.zone;
                  hitTrackSide = boxHit.trackSide;
                  hitMult = boxHit.multiplier;
                  hitWorldPt = boxHit.worldPoint;
                }
              }
            }
          }

          // Check hit against enemy infantry on foot along segment [prevPos -> newPos]
          let hitInfantry: InfantryActor | null = null;
          let infHitPt: THREE.Vector3 | null = null;
          let infT = Infinity;
          for (const inf of infantry) {
            if (!inf.alive || inf.inVehicleId !== null || inf.faction === shot.ownerFaction) continue;
            const pt = inf.testSegmentHit(prevPos, newPos);
            if (pt) {
              const candidateT = segLen > 1e-5 ? prevPos.distanceTo(pt) / segLen : 0;
              if (candidateT < infT) {
                infT = candidateT;
                hitInfantry = inf;
                infHitPt = pt;
              }
            }
          }

          // Check static obstacles & wrecks along segment [prevPos -> newPos]
          const obsT = getObstacleHitT(prevPos, newPos, colliders);

          // Check soft obstacles (trees, utility poles) along segment [prevPos -> newPos]
          const softHit = testSoftObstacle?.(prevPos.x, prevPos.y, prevPos.z, nx, ny, nz, shot.isTracer) ?? null;
          const softT = softHit ? softHit.t : Infinity;

          const isHe = !shot.isTracer && shot.shellType === 'he';
          const applyCannonSplash = (blastPos: THREE.Vector3, directVictimId?: string, directTankId?: string) => {
            if (shot.isTracer || shot.visualOnly) return;
            const infRadius = isHe ? HE_BLAST_RADIUS : 1.85;
            for (const inf of infantry) {
              if (!inf.alive || inf.inVehicleId !== null || inf.faction === shot.ownerFaction || inf.id === directVictimId) continue;
              if (isInFactionSafezone(inf.pose.x, inf.pose.z, inf.faction)) continue;
              const iy = getTerrainHeight(inf.pose.x, inf.pose.z) + inf.spec.hitHeight * 0.5;
              const d = Math.hypot(inf.pose.x - blastPos.x, iy - blastPos.y, inf.pose.z - blastPos.z);
              if (d <= infRadius) {
                const dmg = isHe
                  ? Math.max(45, Math.round(145 * (1 - d / (HE_BLAST_RADIUS + 0.5))))
                  : Math.max(35, Math.round(110 * (1 - d / 2.2)));
                const killed = inf.applyDamage(dmg);
                onInfantryHit?.({
                  attackerId: shot.ownerId,
                  attackerFaction: shot.ownerFaction,
                  victim: inf,
                  killed,
                  damage: dmg,
                  impactPoint: blastPos.clone(),
                  isTracer: false,
                });
              }
            }
            if (!isHe) return;
            for (const tank of tanks) {
              if (!tank.alive || tank.faction === shot.ownerFaction || tank.id === directTankId) continue;
              if (isInFactionSafezone(tank.pose.x, tank.pose.z, tank.faction)) continue;
              const ty = getTerrainHeight(tank.pose.x, tank.pose.z) + 0.48;
              const rawDist = Math.hypot(tank.pose.x - blastPos.x, ty - blastPos.y, tank.pose.z - blastPos.z);
              const effDist = Math.max(0, rawDist - tank.spec.hitRadius * 0.65);
              if (effDist > HE_BLAST_RADIUS) continue;
              const falloff = Math.max(0, 1 - effDist / HE_BLAST_RADIUS);
              const splashDmg = Math.max(12, Math.round(shot.damage * 0.58 * falloff * falloff));
              let splashZone: ArmorZone = 'side';
              let splashTrackSide: 'left' | 'right' | undefined;
              if (effDist <= 1.85) {
                splashZone = 'tracks';
                const rightX = Math.sin(tank.pose.yaw);
                const rightZ = Math.cos(tank.pose.yaw);
                const sideDot = (blastPos.x - tank.pose.x) * rightX + (blastPos.z - tank.pose.z) * rightZ;
                splashTrackSide = sideDot >= 0 ? 'left' : 'right';
              }
              const killed = tank.applyDamage(splashDmg, splashZone, splashTrackSide);
              onHit?.({
                attackerId: shot.ownerId,
                attackerFaction: shot.ownerFaction,
                victim: tank,
                killed,
                damage: splashDmg,
                zone: splashZone,
                trackSide: splashTrackSide,
                impactPoint: blastPos.clone(),
                isTracer: false,
              });
            }
          };

          if (hitInfantry && infT <= tankT && infT <= obsT && infT <= softT) {
            const impactPoint = infHitPt ?? shot.trail.position.clone();
            const inSafe = isInFactionSafezone(hitInfantry.pose.x, hitInfantry.pose.z, hitInfantry.faction);
            const dealtDamage = inSafe ? 0 : (shot.isTracer ? 22 : 100);
            const killed = !shot.visualOnly && dealtDamage > 0 ? hitInfantry.applyDamage(dealtDamage) : false;
            spawnBlast(
              impactPoint,
              killed ? (isHe ? 1.15 : 0.65) : shot.isTracer ? 0.16 : isHe ? 1.15 : 0.72,
              killed ? 0.35 : shot.isTracer ? 0.14 : isHe ? 0.42 : 0.3,
            );
            if (!shot.visualOnly) {
              onInfantryHit?.({
                attackerId: shot.ownerId,
                attackerFaction: shot.ownerFaction,
                victim: hitInfantry,
                killed,
                damage: dealtDamage,
                impactPoint,
                isTracer: shot.isTracer,
              });
              applyCannonSplash(impactPoint, hitInfantry.id);
            }
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          if (hitTank && tankT <= obsT && tankT <= softT) {
            const impactPoint = hitWorldPt ?? shot.trail.position.clone();
            const inSafe = isInFactionSafezone(hitTank.pose.x, hitTank.pose.z, hitTank.faction);
            const trackBroken = !shot.visualOnly && !inSafe && shot.isTracer && hitTrackSide !== undefined
              && tanks.some((tank) => tank.id === shot.ownerId) && hitTank.applyCoaxTrackHit(hitTrackSide);
            const effectiveMult = getShellZoneMultiplier(hitZone, hitMult, shot.shellType);
            const autocannonFactor = hitZone === 'engine' ? 1.15 : hitZone === 'front' ? 0.35 : 0.8;
            const dealtDamage = inSafe
              ? 0
              : shot.isAutocannon
                ? Math.max(4, Math.round(shot.damage * autocannonFactor))
                : shot.isTracer
                  ? 0
                  : Math.max(1, Math.round(shot.damage * effectiveMult));
            const killed = !shot.visualOnly && dealtDamage > 0
              ? hitTank.applyDamage(dealtDamage, hitZone, hitTrackSide)
              : false;
            spawnBlast(
              impactPoint,
              killed ? 1.95 : shot.isAutocannon ? 0.56 : shot.isTracer ? 0.28 : isHe ? 1.28 : 0.85,
              killed ? 0.75 : shot.isAutocannon ? 0.28 : shot.isTracer ? 0.18 : isHe ? 0.48 : 0.36,
            );
            if (!shot.visualOnly) {
              onHit?.({
                attackerId: shot.ownerId,
                attackerFaction: shot.ownerFaction,
                victim: hitTank,
                killed,
                damage: dealtDamage,
                zone: hitZone,
                trackSide: hitTrackSide,
                impactPoint,
                isTracer: shot.isTracer,
                trackBroken: trackBroken || undefined,
              });
              applyCannonSplash(impactPoint, undefined, hitTank.id);
            }
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          if (softHit && softT <= obsT) {
            if (!shot.visualOnly) {
              softHit.onHit();
            }
            const blastMax = shot.isTracer
              ? 0.18
              : shot.isAutocannon
                ? 0.30
                : Math.max(0.42, shot.impactScale * (isHe ? 1.35 : 1.15));
            const blastDur = shot.isTracer ? 0.14 : shot.isAutocannon ? 0.18 : Math.max(0.24, Math.min(0.52, 0.18 + shot.impactScale * 0.32));
            spawnBlast(softHit.point, blastMax, blastDur);
            onGroundImpact?.(softHit.point, shot.isTracer, shot.shellType, shot.impactScale);
            if (!shot.isAutocannon) applyCannonSplash(softHit.point);
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          if (obsT <= 1) {
            const obsPoint = tmpObsPoint.set(
              prevPos.x + segDx * obsT,
              prevPos.y + segDy * obsT,
              prevPos.z + segDz * obsT,
            );
            const blastMax = shot.isTracer
              ? 0.18
              : shot.isAutocannon
                ? 0.32
                : Math.max(0.45, shot.impactScale * (isHe ? 1.38 : 1.18));
            const blastDur = shot.isTracer ? 0.14 : shot.isAutocannon ? 0.18 : Math.max(0.24, Math.min(0.54, 0.18 + shot.impactScale * 0.32));
            spawnBlast(obsPoint, blastMax, blastDur);
            onGroundImpact?.(obsPoint.clone(), shot.isTracer, shot.shellType, shot.impactScale);
            if (!shot.isAutocannon) applyCannonSplash(obsPoint);
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          const groundY = getTerrainHeight(nx, nz);
          const outOfBounds = Math.abs(nx) > MAP_HALF + 280 || Math.abs(nz) > MAP_HALF + 280;
          if (ny <= groundY + 0.03 || t >= MAX_FLIGHT_TIME || outOfBounds) {
            shot.impacted = true;
            shot.trail.visible = false;
            if (!outOfBounds && t < MAX_FLIGHT_TIME) {
              const impactPos = tmpImpactPos.set(nx, Math.max(ny, groundY), nz);
              if (shot.isTracer) {
                // Machine-gun bullet ground hit: crisp vertical dirt-kick puffs + tiny spark, NO water-ripple ring
                spawnDirtKick(impactPos, 2, 0.85);
                spawnBlast(impactPos, 0.09, 0.075);
              } else {
                const blastMax = shot.isAutocannon
                  ? 0.32
                  : Math.max(0.45, shot.impactScale * (isHe ? 1.38 : 1.18));
                const blastDur = shot.isAutocannon
                  ? 0.18
                  : Math.max(0.24, Math.min(0.55, 0.18 + shot.impactScale * 0.32));
                spawnBlast(impactPos, blastMax, blastDur);
                spawnDirtKick(impactPos, shot.isAutocannon ? 2 : 4, shot.isAutocannon ? 1.2 : Math.max(1.6, shot.impactScale * 2.2));
              }
              onGroundImpact?.(impactPos.clone(), shot.isTracer, shot.shellType, shot.impactScale);
              if (!shot.isAutocannon) applyCannonSplash(impactPos);
            }
            if (!shot.isTracer && ny <= groundY + 0.35 && !outOfBounds) {
              shot.impact.position.set(nx, groundY + 0.06, nz);
              shot.impact.visible = true;
            } else {
              shot.impact.visible = false;
              shot.impactAge = IMPACT_TIME;
            }
          }
        } else {
          shot.impactAge += dt;
          const progress = shot.impactAge / IMPACT_TIME;
          const ringScale = shot.isAutocannon ? 0.48 : Math.max(0.55, Math.min(1.4, shot.impactScale * 1.35));
          shot.impact.scale.setScalar((0.15 + progress * 0.85) * ringScale);
          shot.impact.material.opacity = Math.max(0, (1 - progress) * 0.36);
          if (progress >= 1) {
            releaseShot(shot);
            shots.splice(i, 1);
          }
        }
      }

      for (let i = blasts.length - 1; i >= 0; i--) {
        const b = blasts[i];
        b.age += dt;
        const p = Math.min(1, b.age / b.maxAge);
        b.mesh.scale.setScalar(0.2 + p * b.maxScale);
        b.mesh.material.opacity = Math.max(0, (1 - p) * 0.85);
        if (p >= 1) {
          releaseBlast(b);
          blasts.splice(i, 1);
        }
      }

      for (let i = dirtPuffs.length - 1; i >= 0; i--) {
        const dp = dirtPuffs[i];
        dp.age += dt;
        const p = Math.min(1, dp.age / dp.maxAge);
        dp.vy -= 7.2 * dt;
        dp.sprite.position.x += dp.vx * dt;
        dp.sprite.position.y += dp.vy * dt;
        dp.sprite.position.z += dp.vz * dt;
        dp.vx *= Math.exp(-3.5 * dt);
        dp.vz *= Math.exp(-3.5 * dt);
        dp.sprite.scale.setScalar(dp.startScale + (dp.endScale - dp.startScale) * p);
        dp.sprite.material.opacity = Math.max(0, (1 - p) * dp.startOpacity);
        if (p >= 1) {
          releaseDirtPuff(dp);
          dirtPuffs.splice(i, 1);
        }
      }

      return hadActivity;
    },

    reset,

    dispose() {
      reset();
      scene.remove(shotsGroup);
      for (const shot of shotPool) shot.impact.material.dispose();
      shotPool.length = 0;
      for (const b of blastPool) b.mesh.material.dispose();
      blastPool.length = 0;
      for (const p of dirtPuffPool) p.sprite.material.dispose();
      dirtPuffPool.length = 0;
      for (const resource of [sphere, ring, tracer, flare, blastMat, dust, dirtPuffTex]) resource.dispose();
    },
  };
}
