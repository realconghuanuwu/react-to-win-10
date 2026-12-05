import * as THREE from 'three';
import type { PlaneActor, PlaneCommand, PlaneWeaponSlot } from './planeActor';
import type { TankActor } from './tankActor';
import { getTerrainHeight, MAP_HALF } from './worldMap';

export interface AirTargetCandidate {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  alive: boolean;
  faction: 'soviet' | 'germany';
}

export interface PlaneAiDecision {
  command: PlaneCommand;
  fireSlot: PlaneWeaponSlot | null;
}

interface PlaneBrain {
  phase: 'patrol' | 'attack' | 'recover';
  phaseTimer: number;
  orbitAngle: number;
  smoothedAim: THREE.Vector3;
  burstTimer: number; // > 0 means currently firing a short burst
  burstCooldown: number; // > 0 means waiting before next burst
  wanderPhase: number;
}

const brains = new Map<string, PlaneBrain>();
const _toTarget = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _rawAim = new THREE.Vector3();

export function resetPlaneAiState() {
  brains.clear();
}

export function computePlaneAiCommand(
  plane: PlaneActor,
  dt: number,
  enemyPlanes: readonly AirTargetCandidate[],
  enemyTanks: readonly TankActor[],
): PlaneAiDecision {
  let brain = brains.get(plane.id);
  if (!brain) {
    plane.getForward(_fwd);
    brain = {
      phase: 'patrol',
      phaseTimer: 0,
      orbitAngle: Math.random() * Math.PI * 2,
      smoothedAim: _fwd.clone(),
      burstTimer: 0,
      burstCooldown: 1.5,
      wanderPhase: Math.random() * Math.PI * 2,
    };
    brains.set(plane.id, brain);
  }
  brain.phaseTimer += dt;
  brain.orbitAngle += dt * 0.14; // Wide, steady patrol circles
  brain.wanderPhase += dt * 0.8;
  brain.burstTimer = Math.max(0, brain.burstTimer - dt);
  brain.burstCooldown = Math.max(0, brain.burstCooldown - dt);

  const groundY = getTerrainHeight(plane.position.x, plane.position.z);
  const agl = plane.position.y - groundY;

  // Smooth terrain avoidance recovery
  if (agl < 28) {
    brain.phase = 'recover';
    brain.phaseTimer = 0;
  } else if (brain.phase === 'recover' && agl > 54 && brain.phaseTimer > 3.2) {
    brain.phase = 'patrol';
    brain.phaseTimer = 0;
  }

  let wantsFire: PlaneWeaponSlot | null = null;
  // Balanced combat throttle (62-76%): lively dogfights while player can still outrun with WEP
  const targetThrottle = plane.throttle > 0.76 ? -0.35 : plane.throttle < 0.62 ? 0.45 : 0;

  if (brain.phase === 'recover') {
    plane.getForward(_fwd);
    _rawAim.set(_fwd.x, 0.38, _fwd.z).normalize();
  } else {
    // 1. Check for enemy aircraft (moderate engagement range, imperfect lead)
    let bestAir: AirTargetCandidate | null = null;
    let bestAirDistSq = 230 * 230;
    for (let i = 0; i < enemyPlanes.length; i++) {
      const ep = enemyPlanes[i];
      if (!ep.alive || ep.faction === plane.faction) continue;
      const dSq = plane.position.distanceToSquared(ep.position);
      if (dSq < bestAirDistSq) {
        bestAirDistSq = dSq;
        bestAir = ep;
      }
    }

    if (bestAir && brain.phaseTimer < 10.5) {
      const dist = Math.sqrt(bestAirDistSq);
      // Balanced lead (0.72x) + mild wander so AI is a real dogfight threat without aimbot
      const leadT = Math.min(1.05, (dist / 235) * 0.72);
      _toTarget.copy(bestAir.position).addScaledVector(bestAir.velocity, leadT).sub(plane.position);
      _toTarget.x += Math.sin(brain.wanderPhase) * 2.2;
      _toTarget.y += Math.cos(brain.wanderPhase * 0.7) * 1.6;
      _rawAim.copy(_toTarget).normalize();

      plane.getForward(_fwd);
      if (dist < 205 && _fwd.dot(_rawAim) > 0.972) {
        wantsFire = dist < 135 && plane.cannonAmmo > 0 && !plane.cannonOverheated && Math.random() < 0.5 ? 'cannon' : 'mg';
      }
    } else {
      // Periodic break-off to steady patrol so AI doesn't glue onto player forever
      if (brain.phaseTimer >= 10.5) {
        brain.phaseTimer = 0;
      }

      // 2. Otherwise make slow, readable strafing passes or patrol circles
      let bestTank: TankActor | null = null;
      let bestTankDistSq = 210 * 210;
      for (let i = 0; i < enemyTanks.length; i++) {
        const t = enemyTanks[i];
        if (!t.alive || t.faction === plane.faction) continue;
        const dx = t.pose.x - plane.position.x;
        const dz = t.pose.z - plane.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestTankDistSq) {
          bestTankDistSq = dSq;
          bestTank = t;
        }
      }

      if (bestTank && agl > 32) {
        const ty = getTerrainHeight(bestTank.pose.x, bestTank.pose.z) + 1.1;
        const dist = Math.sqrt(bestTankDistSq + (ty - plane.position.y) * (ty - plane.position.y));
        if (dist > 78) {
          _toTarget.set(bestTank.pose.x - plane.position.x, ty - plane.position.y, bestTank.pose.z - plane.position.z);
          _rawAim.copy(_toTarget).normalize();
          plane.getForward(_fwd);
          if (dist < 195 && _fwd.dot(_rawAim) > 0.976) {
            wantsFire = Math.random() < 0.55 && plane.cannonAmmo > 0 ? 'cannon' : 'mg';
          }
        } else {
          brain.phase = 'recover';
          brain.phaseTimer = 0;
          plane.getForward(_fwd);
          _rawAim.set(_fwd.x, 0.36, _fwd.z).normalize();
        }
      } else {
        // Steady wide patrol orbit over battlefield
        const patrolRadius = MAP_HALF * 0.48;
        const targetX = Math.cos(brain.orbitAngle) * patrolRadius;
        const targetZ = Math.sin(brain.orbitAngle) * patrolRadius;
        const targetY = getTerrainHeight(targetX, targetZ) + 62;
        _rawAim.set(targetX - plane.position.x, targetY - plane.position.y, targetZ - plane.position.z).normalize();
      }
    }
  }

  // Balanced aim smoothing: responsive enough to pressure targets while staying smooth and shootable
  const turnBlend = 1 - Math.exp(-2.15 * dt);
  brain.smoothedAim.lerp(_rawAim, turnBlend).normalize();

  // Controlled bursts with fair cooldown pauses
  let fireSlot: PlaneWeaponSlot | null = null;
  if (wantsFire) {
    if (brain.burstTimer > 0) {
      fireSlot = wantsFire;
    } else if (brain.burstCooldown <= 0) {
      brain.burstTimer = 1.25;
      brain.burstCooldown = 1.5 + Math.random() * 0.85;
      fireSlot = wantsFire;
    }
  }

  return {
    command: {
      aimDir: brain.smoothedAim.clone(),
      throttleDelta: targetThrottle,
      manualRoll: 0,
      wep: false,
    },
    fireSlot,
  };
}
