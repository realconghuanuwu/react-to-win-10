import * as THREE from 'three';
import type { InfantryActor } from './infantryActor';
import {
  getShellBallistics,
  getShellZoneMultiplier,
  HE_BLAST_RADIUS,
  type ArmorZone,
  type ShellType,
  type TankActor,
} from './tankActor';
import type { BattlefieldTerrain } from './terrain';
import { getTerrainHeight, intersectSegmentVerticalCylinder, isInFactionSafezone, MAP_HALF, type Faction, type ObstacleCollider } from './worldMap';

const MUZZLE_SPEED = 95;
const GRAVITY = 4.2;
export const COAX_MUZZLE_SPEED = 138;
const NEARBY_BLOCK_DISTANCE = 40;
const PREVIEW_STEP_SECONDS = 1 / 30;

type ShotColliders = ReadonlyArray<ObstacleCollider> | BattlefieldTerrain['queryColliders'];

function getShotGravity(isTracer: boolean) {
  return isTracer ? GRAVITY * 0.45 : GRAVITY;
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
  const previous = origin.clone();
  const next = new THREE.Vector3();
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
const MAX_FLIGHT_TIME = 4.8;
const IMPACT_TIME = 0.55;
const FLASH_TIME = 0.08;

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
  const flare = new THREE.MeshBasicMaterial({ color: '#fff1a6', toneMapped: false });
  const blastMat = new THREE.MeshBasicMaterial({ color: '#ff8e3c', transparent: true, depthWrite: false, toneMapped: false });
  const dust = new THREE.MeshBasicMaterial({ color: '#ffd484', transparent: true, depthWrite: false });
  const up = new THREE.Vector3(0, 1, 0);
  const tangent = new THREE.Vector3();

  const shots: Array<{
    origin: THREE.Vector3;
    velocity: THREE.Vector3;
    gravity: number;
    ownerId: string;
    ownerFaction: Faction;
    damage: number;
    isTracer: boolean;
    shellType: ShellType;
    visualOnly: boolean;
    trail: THREE.Mesh;
    flash: THREE.Mesh;
    impact: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    age: number;
    impactAge: number;
    impacted: boolean;
  }> = [];

  const blasts: Array<{
    mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
    age: number;
    maxAge: number;
    maxScale: number;
  }> = [];

  function removeShot(shot: (typeof shots)[number]) {
    scene.remove(shot.trail, shot.flash, shot.impact);
    shot.impact.material.dispose();
  }

  function spawnBlast(pos: THREE.Vector3, maxScale: number, maxAge = 0.5) {
    const mesh = new THREE.Mesh(sphere, blastMat.clone());
    mesh.position.copy(pos);
    mesh.scale.setScalar(0.2);
    scene.add(mesh);
    blasts.push({ mesh, age: 0, maxAge, maxScale });
  }

  function reset() {
    for (const shot of shots) removeShot(shot);
    shots.length = 0;
    for (const b of blasts) {
      scene.remove(b.mesh);
      b.mesh.material.dispose();
    }
    blasts.length = 0;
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
    ) {
      const velocity = direction.clone().normalize().multiplyScalar(muzzleSpeed);
      const trail = new THREE.Mesh(sphere, tracer);
      trail.position.copy(origin);
      if (isTracer) {
        trail.scale.set(0.022, 0.34, 0.022);
      } else if (shellType === 'he') {
        trail.scale.set(0.062, 0.52, 0.062);
      } else {
        trail.scale.set(0.048, 0.46, 0.048);
      }
      trail.quaternion.setFromUnitVectors(up, direction);
      const flash = new THREE.Mesh(sphere, flare);
      flash.position.copy(origin);
      flash.scale.setScalar(isTracer ? 0.035 : shellType === 'he' ? 0.115 : 0.09);
      const impact = new THREE.Mesh(ring, dust.clone());
      impact.rotation.x = -Math.PI / 2;
      impact.visible = false;
      scene.add(trail, flash, impact);
      if (!isTracer) {
        spawnBlast(origin, shellType === 'he' ? 0.24 : 0.18, 0.14);
      }
      shots.push({
        origin: origin.clone(),
        velocity,
        gravity: getShotGravity(isTracer),
        ownerId,
        ownerFaction,
        damage,
        isTracer,
        shellType,
        visualOnly,
        trail,
        flash,
        impact,
        age: 0,
        impactAge: 0,
        impacted: false,
      });
      return true;
    },

    update(
      dt: number,
      tanks: ReadonlyArray<TankActor>,
      colliders: ShotColliders,
      onHit?: (hit: ShotHitEvent) => void,
      onGroundImpact?: (pos: THREE.Vector3, isTracer: boolean, shellType: ShellType) => void,
      testSoftObstacle?: BattlefieldTerrain['testSoftObstacleSegment'],
      infantry: ReadonlyArray<InfantryActor> = [],
      onInfantryHit?: (hit: InfantryShotHitEvent) => void,
    ) {
      const hadActivity = shots.length > 0 || blasts.length > 0;

      for (let i = shots.length - 1; i >= 0; i--) {
        const shot = shots[i];
        shot.age += dt;
        shot.flash.visible = shot.age < FLASH_TIME;
        const baseFlash = shot.isTracer ? 0.035 : 0.09;
        shot.flash.scale.setScalar(baseFlash + (shot.isTracer ? 0.18 : 0.45) * Math.min(shot.age, FLASH_TIME));

        if (!shot.impacted) {
          const t = shot.age;
          const prevPos = shot.trail.position.clone();
          const nx = shot.origin.x + shot.velocity.x * t;
          const ny = shot.origin.y + shot.velocity.y * t - 0.5 * shot.gravity * t * t;
          const nz = shot.origin.z + shot.velocity.z * t;
          shot.trail.position.set(nx, ny, nz);
          tangent.set(shot.velocity.x, shot.velocity.y - shot.gravity * t, shot.velocity.z).normalize();
          shot.trail.quaternion.setFromUnitVectors(up, tangent);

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
            const dealtDamage = shot.isTracer || inSafe ? 0 : Math.max(1, Math.round(shot.damage * effectiveMult));
            const killed = !shot.visualOnly && dealtDamage > 0
              ? hitTank.applyDamage(dealtDamage, hitZone, hitTrackSide)
              : false;
            spawnBlast(
              impactPoint,
              killed ? 1.95 : shot.isTracer ? 0.28 : isHe ? 1.28 : 0.85,
              killed ? 0.75 : shot.isTracer ? 0.18 : isHe ? 0.48 : 0.36,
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
            spawnBlast(
              softHit.point,
              shot.isTracer ? 0.24 : isHe ? 1.18 : 0.68,
              shot.isTracer ? 0.16 : isHe ? 0.42 : 0.28,
            );
            onGroundImpact?.(softHit.point, shot.isTracer, shot.shellType);
            applyCannonSplash(softHit.point);
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          if (obsT <= 1) {
            const obsPoint = new THREE.Vector3(
              prevPos.x + segDx * obsT,
              prevPos.y + segDy * obsT,
              prevPos.z + segDz * obsT,
            );
            spawnBlast(
              obsPoint,
              shot.isTracer ? 0.24 : isHe ? 1.22 : 0.72,
              shot.isTracer ? 0.16 : isHe ? 0.44 : 0.3,
            );
            onGroundImpact?.(obsPoint, shot.isTracer, shot.shellType);
            applyCannonSplash(obsPoint);
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          const groundY = getTerrainHeight(nx, nz);
          const outOfBounds = Math.abs(nx) > MAP_HALF + 20 || Math.abs(nz) > MAP_HALF + 20;
          if (ny <= groundY + 0.03 || t >= MAX_FLIGHT_TIME || outOfBounds) {
            shot.impacted = true;
            shot.trail.visible = false;
            if (!outOfBounds && t < MAX_FLIGHT_TIME) {
              const impactPos = new THREE.Vector3(nx, Math.max(ny, groundY), nz);
              if (!shot.isTracer) {
                spawnBlast(impactPos, isHe ? 1.26 : 0.72, isHe ? 0.46 : 0.3);
              }
              onGroundImpact?.(impactPos, shot.isTracer, shot.shellType);
              applyCannonSplash(impactPos);
            }
            if (ny <= groundY + 0.35 && !outOfBounds) {
              shot.impact.position.set(nx, groundY + 0.06, nz);
              shot.impact.visible = true;
            }
          }
        } else {
          shot.impactAge += dt;
          const progress = shot.impactAge / IMPACT_TIME;
          shot.impact.scale.setScalar(0.15 + progress * 0.85);
          shot.impact.material.opacity = Math.max(0, (1 - progress) * 0.9);
          if (progress >= 1) {
            removeShot(shot);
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
          scene.remove(b.mesh);
          b.mesh.material.dispose();
          blasts.splice(i, 1);
        }
      }

      return hadActivity;
    },

    reset,

    dispose() {
      reset();
      for (const resource of [sphere, ring, tracer, flare, blastMat, dust]) resource.dispose();
    },
  };
}
