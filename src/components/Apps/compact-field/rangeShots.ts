import * as THREE from 'three';
import type { TankActor } from './tankActor';
import { getTerrainHeight, MAP_HALF, type Faction, type ObstacleCollider } from './worldMap';

const MUZZLE_SPEED = 95;
const GRAVITY = 1.8;
const MAX_FLIGHT_TIME = 3.0;
const IMPACT_TIME = 0.55;
const FLASH_TIME = 0.13;

export interface ShotHitEvent {
  attackerId: string;
  attackerFaction: Faction;
  victim: TankActor;
  killed: boolean;
  impactPoint: THREE.Vector3;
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
    ownerId: string;
    ownerFaction: Faction;
    damage: number;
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
    ) {
      const velocity = direction.clone().normalize().multiplyScalar(muzzleSpeed);
      const trail = new THREE.Mesh(sphere, tracer);
      trail.position.copy(origin);
      trail.scale.set(0.04, 0.42, 0.04);
      trail.quaternion.setFromUnitVectors(up, direction);
      const flash = new THREE.Mesh(sphere, flare);
      flash.position.copy(origin);
      flash.scale.setScalar(0.18);
      const impact = new THREE.Mesh(ring, dust.clone());
      impact.rotation.x = -Math.PI / 2;
      impact.visible = false;
      scene.add(trail, flash, impact);
      shots.push({
        origin: origin.clone(),
        velocity,
        ownerId,
        ownerFaction,
        damage,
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
      colliders: ReadonlyArray<ObstacleCollider>,
      onHit?: (hit: ShotHitEvent) => void,
    ) {
      const hadActivity = shots.length > 0 || blasts.length > 0;

      for (let i = shots.length - 1; i >= 0; i--) {
        const shot = shots[i];
        shot.age += dt;
        shot.flash.visible = shot.age < FLASH_TIME;
        shot.flash.scale.setScalar(0.18 + 0.85 * Math.min(shot.age, FLASH_TIME));

        if (!shot.impacted) {
          const t = shot.age;
          const prevPos = shot.trail.position.clone();
          const nx = shot.origin.x + shot.velocity.x * t;
          const ny = shot.origin.y + shot.velocity.y * t - 0.5 * GRAVITY * t * t;
          const nz = shot.origin.z + shot.velocity.z * t;
          shot.trail.position.set(nx, ny, nz);
          tangent.set(shot.velocity.x, shot.velocity.y - GRAVITY * t, shot.velocity.z).normalize();
          shot.trail.quaternion.setFromUnitVectors(up, tangent);

          // Check hit against enemy tanks along segment [prevPos -> newPos]
          let hitTank: TankActor | null = null;
          const segDx = nx - prevPos.x;
          const segDy = ny - prevPos.y;
          const segDz = nz - prevPos.z;
          const segLenSq = segDx * segDx + segDy * segDy + segDz * segDz;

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
            const hitR = tank.spec.hitRadius + 0.25;
            if (distSq <= hitR * hitR) {
              hitTank = tank;
              break;
            }
          }

          if (hitTank) {
            const impactPoint = shot.trail.position.clone();
            const killed = hitTank.applyDamage(shot.damage);
            spawnBlast(impactPoint, killed ? 1.9 : 0.75, killed ? 0.75 : 0.35);
            onHit?.({
              attackerId: shot.ownerId,
              attackerFaction: shot.ownerFaction,
              victim: hitTank,
              killed,
              impactPoint,
            });
            shot.impacted = true;
            shot.trail.visible = false;
            shot.impact.visible = false;
            shot.impactAge = IMPACT_TIME;
            continue;
          }

          // Check obstacle & terrain hit
          let hitObs = false;
          for (const obs of colliders) {
            if (obs.radius < 0.55) continue;
            if ((nx - obs.x) ** 2 + (nz - obs.z) ** 2 <= obs.radius ** 2) {
              const baseH = getTerrainHeight(obs.x, obs.z);
              if (ny <= baseH + obs.height) {
                hitObs = true;
                break;
              }
            }
          }

          const groundY = getTerrainHeight(nx, nz);
          const outOfBounds = Math.abs(nx) > MAP_HALF + 20 || Math.abs(nz) > MAP_HALF + 20;
          if (hitObs || ny <= groundY + 0.03 || t >= MAX_FLIGHT_TIME || outOfBounds) {
            shot.impacted = true;
            shot.trail.visible = false;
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
