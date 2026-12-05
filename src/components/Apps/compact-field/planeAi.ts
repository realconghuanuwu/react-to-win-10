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
  phase: 'strafe' | 'intercept' | 'extend' | 'recover';
  phaseTimer: number;
  waypoint: THREE.Vector3;
  smoothedAim: THREE.Vector3;
  burstTimer: number;
  burstCooldown: number;
  wanderPhase: number;
  passCount: number;
}

const brains = new Map<string, PlaneBrain>();
const _toTarget = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _rawAim = new THREE.Vector3();

export function resetPlaneAiState() {
  brains.clear();
}

function pickCrossMapWaypoint(plane: PlaneActor, out: THREE.Vector3) {
  // Fly across to the opposite side of the battlefield at low altitude (straight pass, never circling)
  const targetX = plane.position.x >= 0
    ? -(MAP_HALF * (0.45 + Math.random() * 0.35))
    : (MAP_HALF * (0.45 + Math.random() * 0.35));
  const targetZ = (Math.random() - 0.5) * MAP_HALF * 1.1;
  const targetY = getTerrainHeight(targetX, targetZ) + 28 + Math.random() * 12;
  out.set(targetX, targetY, targetZ);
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
    const wp = new THREE.Vector3();
    pickCrossMapWaypoint(plane, wp);
    brain = {
      phase: 'strafe',
      phaseTimer: 0,
      waypoint: wp,
      smoothedAim: _fwd.clone(),
      burstTimer: 0,
      burstCooldown: 1.0,
      wanderPhase: Math.random() * Math.PI * 2,
      passCount: 0,
    };
    brains.set(plane.id, brain);
  }

  brain.phaseTimer += dt;
  brain.wanderPhase += dt * 0.7;
  brain.burstTimer = Math.max(0, brain.burstTimer - dt);
  brain.burstCooldown = Math.max(0, brain.burstCooldown - dt);

  const groundY = getTerrainHeight(plane.position.x, plane.position.z);
  const agl = plane.position.y - groundY;
  plane.getForward(_fwd);

  // Low-altitude terrain safety (pull up gently when < 18u AGL, level out at ~32u AGL)
  if (agl < 18) {
    brain.phase = 'recover';
    brain.phaseTimer = 0;
  } else if (brain.phase === 'recover' && agl > 30 && brain.phaseTimer > 1.8) {
    brain.phase = 'extend';
    brain.phaseTimer = 0;
    pickCrossMapWaypoint(plane, brain.waypoint);
  }

  let wantsFire: PlaneWeaponSlot | null = null;
  const targetThrottle = plane.throttle > 0.72 ? -0.35 : plane.throttle < 0.58 ? 0.4 : 0;

  if (brain.phase === 'recover') {
    _rawAim.set(_fwd.x, 0.32, _fwd.z).normalize();
  } else if (brain.phase === 'extend') {
    // Fly a steady straight low-altitude leg across the battlefield (breaks any circle!)
    _toTarget.copy(brain.waypoint).sub(plane.position);
    const wpDist = _toTarget.length();
    _rawAim.copy(_toTarget).normalize();
    if (brain.phaseTimer > 3.6 || wpDist < 55) {
      brain.passCount++;
      brain.phaseTimer = 0;
      const hasEnemyAir = enemyPlanes.some((ep) => ep.alive && ep.faction !== plane.faction);
      // Alternate Boom-and-Zoom air intercept & ground strafe when enemy planes are up
      brain.phase = hasEnemyAir && brain.passCount % 2 === 0 ? 'intercept' : 'strafe';
    }
  } else if (brain.phase === 'intercept') {
    // Boom-and-Zoom air pass: actively hunt enemy planes (including player!) for up to 6s, then extend straight out
    let bestAir: AirTargetCandidate | null = null;
    let bestAirDistSq = 360 * 360;
    for (let i = 0; i < enemyPlanes.length; i++) {
      const ep = enemyPlanes[i];
      if (!ep.alive || ep.faction === plane.faction) continue;
      _toTarget.copy(ep.position).sub(plane.position);
      const dSq = _toTarget.lengthSq();
      if (dSq < bestAirDistSq && dSq > 40 * 40) {
        bestAirDistSq = dSq;
        bestAir = ep;
      }
    }

    if (bestAir && brain.phaseTimer < 6.0) {
      const dist = Math.sqrt(bestAirDistSq);
      const leadT = Math.min(1.0, (dist / 235) * 0.72);
      _toTarget.copy(bestAir.position).addScaledVector(bestAir.velocity, leadT).sub(plane.position);
      // Keep air combat relatively low (cap target Y so planes don't climb into outer space)
      const targetGround = getTerrainHeight(bestAir.position.x, bestAir.position.z);
      if (bestAir.position.y > targetGround + 55) {
        _toTarget.y -= (bestAir.position.y - (targetGround + 55)) * 0.35;
      }
      _toTarget.x += Math.sin(brain.wanderPhase) * 2.0;
      _toTarget.y += Math.cos(brain.wanderPhase * 0.7) * 1.4;
      _rawAim.copy(_toTarget).normalize();

      if (dist < 225 && _fwd.dot(_rawAim) > 0.968) {
        wantsFire = dist < 140 && plane.cannonAmmo > 0 && !plane.cannonOverheated && Math.random() < 0.45 ? 'cannon' : 'mg';
      }
    } else {
      // Finish the pass by extending straight across the map (never loop in a circle!)
      brain.phase = 'extend';
      brain.phaseTimer = 0;
      pickCrossMapWaypoint(plane, brain.waypoint);
      _rawAim.copy(brain.waypoint).sub(plane.position).normalize();
    }
  } else {
    // Opportunistic air shot: if an enemy plane flies right in front of our nose during a strafe, switch to intercept!
    for (let i = 0; i < enemyPlanes.length; i++) {
      const ep = enemyPlanes[i];
      if (!ep.alive || ep.faction === plane.faction) continue;
      _toTarget.copy(ep.position).sub(plane.position);
      const dSq = _toTarget.lengthSq();
      if (dSq > 50 * 50 && dSq < 260 * 260 && _toTarget.dot(_fwd) / Math.sqrt(dSq) > 0.45) {
        brain.phase = 'intercept';
        brain.phaseTimer = 0;
        break;
      }
    }

    // 'strafe': Low-altitude straight strafing run on an enemy tank ahead (preferring player tank slightly)
    let bestTank: TankActor | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < enemyTanks.length; i++) {
      const t = enemyTanks[i];
      if (!t.alive || t.faction === plane.faction) continue;
      const dx = t.pose.x - plane.position.x;
      const dz = t.pose.z - plane.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 65 || d > 320) continue;
      const dot = (dx * _fwd.x + dz * _fwd.z) / d;
      const playerBias = t.isPlayer ? -55 : 0;
      const score = d - dot * 130 + playerBias;
      if (score < bestScore) {
        bestScore = score;
        bestTank = t;
      }
    }

    if (bestTank && brain.phaseTimer < 6.0) {
      const ty = getTerrainHeight(bestTank.pose.x, bestTank.pose.z) + 1.2;
      const dist = Math.hypot(bestTank.pose.x - plane.position.x, ty - plane.position.y, bestTank.pose.z - plane.position.z);
      if (dist > 62) {
        // Gentle low approach toward tank
        const aimY = dist > 160 ? Math.max(ty + 24, plane.position.y - 6) : ty;
        _toTarget.set(bestTank.pose.x - plane.position.x, aimY - plane.position.y, bestTank.pose.z - plane.position.z);
        _rawAim.copy(_toTarget).normalize();
        if (dist < 185 && _fwd.dot(_rawAim) > 0.974) {
          wantsFire = Math.random() < 0.5 && plane.cannonAmmo > 0 ? 'cannon' : 'mg';
        }
      } else {
        // Passed over tank -> fly straight out low across the map before turning back
        brain.phase = 'extend';
        brain.phaseTimer = 0;
        pickCrossMapWaypoint(plane, brain.waypoint);
        _rawAim.copy(brain.waypoint).sub(plane.position).normalize();
      }
    } else {
      brain.phase = 'extend';
      brain.phaseTimer = 0;
      pickCrossMapWaypoint(plane, brain.waypoint);
      _rawAim.copy(brain.waypoint).sub(plane.position).normalize();
    }
  }

  // Smooth aim response for clean, readable straight passes
  const turnBlend = 1 - Math.exp(-1.9 * dt);
  brain.smoothedAim.lerp(_rawAim, turnBlend).normalize();

  // Controlled bursts with fair cooldown pauses
  let fireSlot: PlaneWeaponSlot | null = null;
  if (wantsFire) {
    if (brain.burstTimer > 0) {
      fireSlot = wantsFire;
    } else if (brain.burstCooldown <= 0) {
      brain.burstTimer = 1.2;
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
