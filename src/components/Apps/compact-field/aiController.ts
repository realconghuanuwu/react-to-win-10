import type { SmokeSightTest } from './smokeScreen';
import * as THREE from 'three';
import type { ZoneState } from './domination';
import type { InfantryActor } from './infantryActor';
import { SHOT_GRAVITY } from './rangeShots';
import type { TankActor } from './tankActor';
import {
  BASE_CENTER_X,
  BASE_GATE_X,
  getTerrainHeight,
  intersectSegmentVerticalCylinder,
  isInFactionSafezone,
  MAP_HALF,
  type CaptureId,
  type ObstacleCollider,
} from './worldMap';

export interface AiCommand {
  throttle: number;
  steer: number;
  yawChange: number;
  nextPitch: number;
  fire: boolean;
  smoke: boolean;
}

type TacticalRole = 'stack_lead' | 'stack_wing' | 'solo_flank' | 'defender';

interface BotBrain {
  wasAlive: boolean;
  role: TacticalRole;
  partnerId: string | null;
  targetZoneId: CaptureId | null;
  roleTimer: number;
  flankSign: number;
  flankOffset: number;
  waypointX: number;
  waypointZ: number;
  hasWaypoint: boolean;
  capAngle: number;
  capRadiusRatio: number;
  capShiftTimer: number;
  scanTimer: number;
  scanAngle: number;
  spottedEnemyId: string | null;
  reactionTimer: number;
  aimJitterPhase: number;
  checkTimer: number;
  lastCheckX: number;
  lastCheckZ: number;
  unstuckTimer: number;
  unstuckSteer: number;
  combatWeavePhase: number;
}

interface TankKinematics {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

const botBrains = new Map<string, BotBrain>();
const tankKinematics = new Map<string, TankKinematics>();
const aiColliderOut: ObstacleCollider[] = [];

export function resetAiState(): void {
  botBrains.clear();
  tankKinematics.clear();
}

export function clearAiBrain(tankId: string): void {
  botBrains.delete(tankId);
  tankKinematics.delete(tankId);
}

function normalizeAngle(rad: number): number {
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

function clampMap(v: number): number {
  return THREE.MathUtils.clamp(v, -(MAP_HALF - 16), MAP_HALF - 16);
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function createBrain(bot: TankActor): BotBrain {
  const seed = hashSeed(bot.id + '_' + Math.random().toString(36).slice(2, 6));
  const flankSign = seed > 0.5 ? 1 : -1;
  return {
    wasAlive: bot.alive,
    role: bot.spawnIndex % 2 === 0 ? 'stack_lead' : 'solo_flank',
    partnerId: null,
    targetZoneId: null,
    roleTimer: 0.1 + seed * 0.6,
    flankSign,
    flankOffset: 16 + seed * 18,
    waypointX: bot.pose.x,
    waypointZ: bot.pose.z,
    hasWaypoint: false,
    capAngle: seed * Math.PI * 2,
    capRadiusRatio: 0.45 + seed * 0.28,
    capShiftTimer: 4 + seed * 4,
    scanTimer: 1.5 + seed * 2.5,
    scanAngle: 0,
    spottedEnemyId: null,
    reactionTimer: 0,
    aimJitterPhase: seed * Math.PI * 2,
    checkTimer: 0,
    lastCheckX: bot.pose.x,
    lastCheckZ: bot.pose.z,
    unstuckTimer: 0,
    unstuckSteer: flankSign,
    combatWeavePhase: seed * Math.PI * 2,
  };
}

function hasLineOfSight(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  colliders?:
    | ReadonlyArray<ObstacleCollider>
    | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
): boolean {
  const ay = getTerrainHeight(ax, az) + 0.72;
  const by = getTerrainHeight(bx, bz) + 0.62;
  const steps = 10;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const lineY = ay + (by - ay) * t;
    if (getTerrainHeight(x, z) > lineY + 0.28) return false;
  }
  if (colliders) {
    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    const halfLen = Math.hypot(bx - ax, bz - az) * 0.5;
    const nearby = typeof colliders === 'function'
      ? colliders(midX, midZ, halfLen + 4, aiColliderOut)
      : colliders;
    for (const obs of nearby) {
      if (obs.height < 1.5) continue;
      const obsBaseY = getTerrainHeight(obs.x, obs.z);
      const t = intersectSegmentVerticalCylinder(ax, ay, az, bx, by, bz, obs.x, obsBaseY, obs.z, obs.radius, obs.height);
      if (t !== null && t > 0.02 && t < 0.98) return false;
    }
  }
  return true;
}

function buildFlankWaypoint(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  flankSign: number,
  flankOffset: number,
): { x: number; z: number; needed: boolean } {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist < 65) {
    return { x: toX, z: toZ, needed: false };
  }
  // Curve laterally at ~52% of the journey so bots flank instead of bee-lining
  const nx = -dz / dist;
  const nz = dx / dist;
  const wx = clampMap(fromX + dx * 0.52 + nx * flankSign * flankOffset);
  const wz = clampMap(fromZ + dz * 0.52 + nz * flankSign * flankOffset);
  return { x: wx, z: wz, needed: true };
}

function pickTacticalPlan(
  bot: TankActor,
  brain: BotBrain,
  zones: ReadonlyArray<ZoneState>,
  tanks: ReadonlyArray<TankActor>,
): ZoneState {
  const zoneLoad = new Map<CaptureId, TankActor[]>();
  for (const z of zones) zoneLoad.set(z.id, []);

  for (const ally of tanks) {
    if (!ally.alive || ally.faction !== bot.faction || ally.id === bot.id) continue;
    const allyBrain = botBrains.get(ally.id);
    if (allyBrain?.targetZoneId) {
      zoneLoad.get(allyBrain.targetZoneId)?.push(ally);
    } else {
      let closestZone: ZoneState | null = null;
      let minD = 32;
      for (const z of zones) {
        const d = Math.hypot(z.x - ally.pose.x, z.z - ally.pose.z);
        if (d < minD) {
          minD = d;
          closestZone = z;
        }
      }
      if (closestZone) zoneLoad.get(closestZone.id)?.push(ally);
    }
  }

  const wantStack = Math.random() < 0.48;
  const prevZoneId = brain.targetZoneId;

  let bestZone = zones[0];
  let bestScore = -Infinity;
  let chosenRole: TacticalRole = 'solo_flank';
  let chosenPartnerId: string | null = null;

  for (const z of zones) {
    const dist = Math.hypot(z.x - bot.pose.x, z.z - bot.pose.z);
    const alliesOnZone = zoneLoad.get(z.id) ?? [];
    const loadCount = alliesOnZone.length;

    let urgency = 0;
    if (z.owner !== bot.faction) {
      urgency = z.owner === 'neutral' ? 72 : 78;
      if (z.contested) urgency += 14;
    } else if (z.contested) {
      urgency = 86;
    } else {
      urgency = -18;
    }

    // Small commitment bonus so bots don't flip-flop mid-journey unnecessarily
    const commitBonus = z.id === prevZoneId && (z.owner !== bot.faction || z.contested) ? 16 : 0;

    let crowdScore = 0;
    let candidateRole: TacticalRole = z.owner === bot.faction && z.contested ? 'defender' : 'solo_flank';
    let candidatePartner: string | null = null;

    if (loadCount === 0) {
      crowdScore = wantStack ? 6 : 22;
      if (z.owner !== bot.faction && wantStack) {
        candidateRole = 'stack_lead';
      }
    } else if (loadCount === 1) {
      if (wantStack && z.owner !== bot.faction) {
        crowdScore = 24;
        candidateRole = 'stack_wing';
        candidatePartner = alliesOnZone[0].id;
      } else if (z.contested) {
        crowdScore = 18;
        candidateRole = 'defender';
        candidatePartner = alliesOnZone[0].id;
      } else {
        crowdScore = -28;
      }
    } else {
      crowdScore = -125 - (loadCount - 2) * 40;
    }

    const noise = (Math.random() - 0.5) * 10;
    const score = urgency + commitBonus + crowdScore - dist * 0.18 + noise;
    if (score > bestScore) {
      bestScore = score;
      bestZone = z;
      chosenRole = candidateRole;
      chosenPartnerId = candidatePartner;
    }
  }

  brain.role = chosenRole;
  brain.partnerId = chosenPartnerId;
  brain.targetZoneId = bestZone.id;
  brain.roleTimer = 8.0 + Math.random() * 5.0;

  // Only roll a new flank arc when switching to a different zone (prevents mid-field U-turns)
  if (bestZone.id !== prevZoneId) {
    brain.flankSign = Math.random() < 0.5 ? -1 : 1;
    brain.flankOffset = chosenRole === 'stack_wing' ? 14 + Math.random() * 10 : 24 + Math.random() * 24;
    const wp = buildFlankWaypoint(bot.pose.x, bot.pose.z, bestZone.x, bestZone.z, brain.flankSign, brain.flankOffset);
    brain.waypointX = wp.x;
    brain.waypointZ = wp.z;
    brain.hasWaypoint = wp.needed;

    const enemySpawnX = bot.faction === 'soviet' ? BASE_CENTER_X : -BASE_CENTER_X;
    const baseApproachAngle = Math.atan2(-bestZone.z, enemySpawnX - bestZone.x);
    brain.capAngle = baseApproachAngle + (Math.random() - 0.5) * 1.8;
    brain.capRadiusRatio = 0.42 + Math.random() * 0.34;
  }

  return bestZone;
}

export function computeAiCommand(
  bot: TankActor,
  dt: number,
  zones: ReadonlyArray<ZoneState>,
  tanks: ReadonlyArray<TankActor>,
  colliders:
    | ReadonlyArray<ObstacleCollider>
    | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
  infantry: ReadonlyArray<InfantryActor>,
  smokeBlocksSight: SmokeSightTest,
): AiCommand {
  const currentPitch = -bot.barrel.rotation.z;

  for (const t of tanks) {
    if (!t.alive) continue;
    const prev = tankKinematics.get(t.id);
    if (prev && dt > 0.001) {
      const instVx = (t.pose.x - prev.x) / dt;
      const instVz = (t.pose.z - prev.z) / dt;
      const blend = 1 - Math.exp(-8 * dt);
      prev.vx = THREE.MathUtils.lerp(prev.vx, instVx, blend);
      prev.vz = THREE.MathUtils.lerp(prev.vz, instVz, blend);
      prev.x = t.pose.x;
      prev.z = t.pose.z;
    } else {
      tankKinematics.set(t.id, { x: t.pose.x, z: t.pose.z, vx: 0, vz: 0 });
    }
  }

  let brain = botBrains.get(bot.id);
  if (!brain) {
    brain = createBrain(bot);
    botBrains.set(bot.id, brain);
  }

  if (!bot.alive) {
    brain.wasAlive = false;
    brain.spottedEnemyId = null;
    return { throttle: 0, steer: 0, yawChange: 0, nextPitch: currentPitch, fire: false, smoke: false };
  }

  if (!brain.wasAlive) {
    brain.wasAlive = true;
    brain.targetZoneId = null;
    brain.roleTimer = 0;
    brain.unstuckTimer = 0;
    brain.checkTimer = 0;
    brain.lastCheckX = bot.pose.x;
    brain.lastCheckZ = bot.pose.z;
    brain.spottedEnemyId = null;
  }

  // 1. Tactical Objective Selection
  brain.roleTimer -= dt;
  let targetZone = zones.find((z) => z.id === brain!.targetZoneId) ?? null;

  if (
    !targetZone ||
    brain.roleTimer <= 0 ||
    (targetZone.owner === bot.faction && !targetZone.contested)
  ) {
    targetZone = pickTacticalPlan(bot, brain, zones, tanks);
  }

  // 2. Find best visible enemy tank or on-foot infantry
  let targetEnemy: { id: string; pose: { x: number; z: number }; isInfantry: boolean } | null = null;
  let bestEnemyScore = -Infinity;
  let targetEnemyDist = 80;

  for (const other of tanks) {
    if (!other.alive || other.faction === bot.faction || other.occupiedBy === null) continue;
    if (isInFactionSafezone(other.pose.x, other.pose.z, other.faction)) continue;
    const d = Math.hypot(other.pose.x - bot.pose.x, other.pose.z - bot.pose.z);
    if (d > 90) continue;
    if (smokeBlocksSight(bot.pose, other.pose) ||
        !hasLineOfSight(bot.pose.x, bot.pose.z, other.pose.x, other.pose.z, colliders)) continue;

    const dZone = Math.hypot(other.pose.x - targetZone.x, other.pose.z - targetZone.z);
    const threatScore = (110 - d) + (dZone < 24 ? 18 : 0) + (other.hp < other.spec.maxHp * 0.45 ? 12 : 0);
    if (threatScore > bestEnemyScore) {
      bestEnemyScore = threatScore;
      targetEnemy = { id: other.id, pose: other.pose, isInfantry: false };
      targetEnemyDist = d;
    }
  }

  for (const inf of infantry) {
    if (!inf.alive || inf.inVehicleId !== null || inf.faction === bot.faction) continue;
    if (isInFactionSafezone(inf.pose.x, inf.pose.z, inf.faction)) continue;
    const d = Math.hypot(inf.pose.x - bot.pose.x, inf.pose.z - bot.pose.z);
    if (d > 58) continue;
    if (smokeBlocksSight(bot.pose, inf.pose) ||
        !hasLineOfSight(bot.pose.x, bot.pose.z, inf.pose.x, inf.pose.z, colliders)) continue;

    const threatScore = 80 - d;
    if (threatScore > bestEnemyScore) {
      bestEnemyScore = threatScore;
      targetEnemy = { id: inf.id, pose: inf.pose, isInfantry: true };
      targetEnemyDist = d;
    }
  }

  if (targetEnemy) {
    if (brain.spottedEnemyId !== targetEnemy.id) {
      brain.spottedEnemyId = targetEnemy.id;
      brain.reactionTimer = 0.45 + Math.random() * 0.4;
    } else if (brain.reactionTimer > 0) {
      brain.reactionTimer = Math.max(0, brain.reactionTimer - dt);
    }
  } else {
    brain.spottedEnemyId = null;
  }

  // 3. Tactical Waypoint & Cap Position
  const distToZone = Math.hypot(targetZone.x - bot.pose.x, targetZone.z - bot.pose.z);
  const insideZone = distToZone < targetZone.radius * 0.92;
  const needsCap = targetZone.owner !== bot.faction || targetZone.contested;

  if (brain.hasWaypoint) {
    const distToWp = Math.hypot(brain.waypointX - bot.pose.x, brain.waypointZ - bot.pose.z);
    if (distToWp < 15 || distToZone < 26) {
      brain.hasWaypoint = false;
    }
  }

  if (insideZone && needsCap) {
    brain.capShiftTimer -= dt;
    if (brain.capShiftTimer <= 0) {
      brain.capShiftTimer = 4.2 + Math.random() * 3.8;
      brain.capAngle += (Math.random() - 0.5) * 0.95;
      brain.capRadiusRatio = 0.42 + Math.random() * 0.34;
    }
  }

  let moveX = targetZone.x + Math.cos(brain.capAngle) * targetZone.radius * brain.capRadiusRatio;
  let moveZ = targetZone.z + Math.sin(brain.capAngle) * targetZone.radius * brain.capRadiusRatio;

  if (brain.hasWaypoint) {
    moveX = brain.waypointX;
    moveZ = brain.waypointZ;
  }

  // If still inside own walled base, route cleanly through the main gate (x = ±BASE_GATE_X, z = 0)
  if (isInFactionSafezone(bot.pose.x, bot.pose.z, bot.faction)) {
    const s = bot.faction === 'soviet' ? -1 : 1;
    if (Math.abs(bot.pose.z) > 2.6) {
      moveX = (BASE_GATE_X + 5) * s;
      moveZ = 0;
    } else {
      moveX = (BASE_GATE_X - 10) * s;
      moveZ = 0;
    }
  } else if (brain.role === 'stack_wing' && brain.partnerId && distToZone > targetZone.radius * 1.2) {
    const partner = tanks.find((t) => t.id === brain!.partnerId && t.alive);
    if (partner) {
      const pDist = Math.hypot(partner.pose.x - bot.pose.x, partner.pose.z - bot.pose.z);
      if (pDist < 55) {
        const toZoneYaw = Math.atan2(targetZone.z - partner.pose.z, targetZone.x - partner.pose.x);
        const sideAngle = toZoneYaw + brain.flankSign * 1.15;
        moveX = clampMap(partner.pose.x + Math.cos(sideAngle) * 11.5);
        moveZ = clampMap(partner.pose.z + Math.sin(sideAngle) * 11.5);
      }
    }
  }

  // 4. Hull Movement & Combat Maneuvering
  let throttle = 1;
  let steer = 0;
  const distToMove = Math.hypot(moveX - bot.pose.x, moveZ - bot.pose.z);

  if (brain.unstuckTimer > 0) {
    brain.unstuckTimer -= dt;
    throttle = -0.85;
    steer = brain.unstuckSteer;
  } else {
    const closeCombat = targetEnemy !== null && targetEnemyDist < 22;

    if (closeCombat && targetEnemy) {
      // Close-quarters combat: angle hull ~28 deg & peek/reverse while keeping steering consistent
      brain.combatWeavePhase += dt * 0.85;
      const enemyYaw = Math.atan2(targetEnemy.pose.z - bot.pose.z, -(targetEnemy.pose.x - bot.pose.x));
      const desiredCombatYaw = normalizeAngle(enemyYaw + brain.flankSign * 0.48);
      const yawErr = normalizeAngle(desiredCombatYaw - bot.pose.yaw);

      const lowHp = bot.hp < bot.spec.maxHp * 0.35;
      if (lowHp) {
        throttle = -0.65;
      } else if (bot.reloadLeft < 0.4) {
        throttle = 0.05;
      } else {
        throttle = Math.sin(brain.combatWeavePhase) > -0.25 ? 0.32 : -0.42;
      }

      if (Math.abs(yawErr) > 0.08) {
        const rawSteer = THREE.MathUtils.clamp(yawErr / 0.45, -1, 1);
        // drive.ts flips steer when throttle < 0, so counter-flip here to turn toward desiredCombatYaw
        steer = throttle < 0 ? -rawSteer : rawSteer;
      }
    } else {
      // Tactical navigation toward waypoint / capture zone (fires on the move at >22m!)
      if (insideZone && needsCap && distToMove < 3.6) {
        throttle = 0;
      } else if (targetEnemy && bot.reloadLeft < 0.25 && targetEnemyDist < 48) {
        // Brief firing pause for steady shot
        throttle = 0.15;
      } else if (distToMove < 6) {
        throttle = 0.45;
      }

      if (throttle !== 0) {
        let desiredYaw = Math.atan2(moveZ - bot.pose.z, -(moveX - bot.pose.x));

        // Tangential obstacle avoidance: steer *around* trees/rocks/wrecks instead of bouncing straight back
        const fx = -Math.cos(bot.pose.yaw);
        const fz = Math.sin(bot.pose.yaw);
        const rx = -fz;
        const rz = fx;
        let avoidX = 0;
        let avoidZ = 0;

        const nearbyObs = typeof colliders === 'function'
          ? colliders(bot.pose.x, bot.pose.z, 8.5, aiColliderOut)
          : colliders;
        for (const obs of nearbyObs) {
          const dx = obs.x - bot.pose.x;
          const dz = obs.z - bot.pose.z;
          const d = Math.hypot(dx, dz);
          const clearDist = bot.spec.hitRadius + obs.radius + 3.6;
          if (d > clearDist || d < 0.01) continue;
          const fwdDot = (dx * fx + dz * fz) / d;
          if (fwdDot > 0.18) {
            const strength = ((clearDist - d) / clearDist) * 2.4;
            // Side relative to tank forward: push perpendicular so tank smoothly curves around
            const sideDot = (dx * rx + dz * rz) / d;
            const pushSign = Math.abs(sideDot) > 0.1 ? (sideDot > 0 ? -1 : 1) : brain.flankSign;
            avoidX += rx * pushSign * strength - (dx / d) * strength * 0.25;
            avoidZ += rz * pushSign * strength - (dz / d) * strength * 0.25;
          }
        }

        // Soft separation from other tanks
        for (const other of tanks) {
          if (!other.alive || other.id === bot.id) continue;
          const dx = other.pose.x - bot.pose.x;
          const dz = other.pose.z - bot.pose.z;
          const d = Math.hypot(dx, dz);
          const minSep = other.faction === bot.faction ? 8.5 : 5.5;
          if (d > minSep || d < 0.01) continue;
          const fwdDot = (dx * fx + dz * fz) / d;
          if (fwdDot > 0.0) {
            const strength = ((minSep - d) / minSep) * 1.8;
            const sideDot = (dx * rx + dz * rz) / d;
            const pushSign = Math.abs(sideDot) > 0.08 ? (sideDot > 0 ? -1 : 1) : brain.flankSign;
            avoidX += rx * pushSign * strength;
            avoidZ += rz * pushSign * strength;
          }
        }

        if (avoidX !== 0 || avoidZ !== 0) {
          const tx = -Math.cos(desiredYaw) * 2.6 + avoidX;
          const tz = Math.sin(desiredYaw) * 2.6 + avoidZ;
          desiredYaw = Math.atan2(tz, -tx);
        }

        const yawErr = normalizeAngle(desiredYaw - bot.pose.yaw);
        if (Math.abs(yawErr) > 0.05) {
          steer = THREE.MathUtils.clamp(yawErr / 0.45, -1, 1);
        }
        if (Math.abs(yawErr) > 1.25) {
          throttle = 0.22;
        }
      }
    }

    // Track if bot is stuck against terrain/obstacle
    brain.checkTimer += dt;
    if (brain.checkTimer >= 1.25) {
      const moved = Math.hypot(bot.pose.x - brain.lastCheckX, bot.pose.z - brain.lastCheckZ);
      if (Math.abs(throttle) > 0.3 && moved < 0.7) {
        brain.unstuckTimer = 0.9;
        brain.unstuckSteer = Math.random() < 0.5 ? 1 : -1;
      }
      brain.lastCheckX = bot.pose.x;
      brain.lastCheckZ = bot.pose.z;
      brain.checkTimer = 0;
    }
  }

  // 5. Turret Aiming (Lead Prediction + Ballistic Drop + Natural Scan)
  let yawChange = 0;
  let nextPitch = THREE.MathUtils.damp(currentPitch, 0, 4, dt);
  let fire = false;

  if (targetEnemy) {
    brain.aimJitterPhase += dt * 1.9;
    const kin = tankKinematics.get(targetEnemy.id);
    const travelTime = targetEnemyDist / Math.max(10, bot.spec.muzzleSpeed);

    const swayYaw = Math.sin(brain.aimJitterPhase) * 0.055 + Math.cos(brain.aimJitterPhase * 0.7) * 0.025;
    const swayPitch = Math.cos(brain.aimJitterPhase * 1.3) * 0.024;

    const leadX = targetEnemy.pose.x + (kin ? kin.vx * travelTime * 0.45 : 0);
    const leadZ = targetEnemy.pose.z + (kin ? kin.vz * travelTime * 0.45 : 0);

    const dx = leadX - bot.pose.x;
    const dz = leadZ - bot.pose.z;
    const leadDist = Math.max(1, Math.hypot(dx, dz));

    const worldAimYaw = Math.atan2(dz, -dx) + swayYaw;
    const turretErr = normalizeAngle(worldAimYaw - bot.pose.yaw - bot.turret.rotation.y);
    const turretScale = bot.turretDamaged ? 0.3 : 1;
    const maxStep = bot.spec.turretTurnSpeed * 0.72 * turretScale * dt;
    yawChange = THREE.MathUtils.clamp(turretErr, -maxStep, maxStep);

    const botY = getTerrainHeight(bot.pose.x, bot.pose.z) + 0.62;
    const enemyY = getTerrainHeight(leadX, leadZ) + (targetEnemy.isInfantry ? 0.30 : 0.48);
    const dropComp = 0.5 * SHOT_GRAVITY * travelTime * travelTime * 0.75;
    const desiredPitch = Math.atan2(enemyY + dropComp - botY, leadDist) + swayPitch;

    nextPitch = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(currentPitch, desiredPitch, 5.5, dt),
      bot.minPitch,
      bot.maxPitch,
    );

    const aimTolerance = targetEnemyDist < 24 ? 0.16 : 0.11;
    if (brain.reactionTimer <= 0 && Math.abs(turretErr) < aimTolerance && bot.reloadLeft <= 0 && !bot.barrelDamaged) {
      fire = true;
    }
  } else {
    brain.scanTimer -= dt;
    if (brain.scanTimer <= 0) {
      brain.scanTimer = 1.8 + Math.random() * 2.4;
      brain.scanAngle = (Math.random() - 0.5) * 0.72;
    }
    const desiredRelYaw = insideZone ? brain.scanAngle * 1.4 : brain.scanAngle * 0.65;
    const recenter = normalizeAngle(desiredRelYaw - bot.turret.rotation.y);
    const maxStep = bot.spec.turretTurnSpeed * 0.45 * (bot.turretDamaged ? 0.3 : 1) * dt;
    yawChange = THREE.MathUtils.clamp(recenter, -maxStep, maxStep);
  }

  const smoke = targetEnemy !== null && !bot.smoke.used && (
    bot.hp <= bot.spec.maxHp / 2 || bot.engineDamaged || bot.leftTrackDamaged || bot.rightTrackDamaged
    || bot.turretDamaged || bot.barrelDamaged
  );
  return { throttle, steer, yawChange, nextPitch, fire, smoke };
}
