import * as THREE from 'three';
import type { ZoneState } from './domination';
import type { TankActor } from './tankActor';
import { getTerrainHeight, type ObstacleCollider } from './worldMap';

export interface AiCommand {
  throttle: number;
  steer: number;
  yawChange: number;
  nextPitch: number;
  fire: boolean;
}

function normalizeAngle(rad: number): number {
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

function hasLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
  const ay = getTerrainHeight(ax, az) + 0.65;
  const by = getTerrainHeight(bx, bz) + 0.55;
  const steps = 6;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const lineY = ay + (by - ay) * t;
    if (getTerrainHeight(x, z) > lineY + 0.25) return false;
  }
  return true;
}

export function computeAiCommand(
  bot: TankActor,
  dt: number,
  zones: ReadonlyArray<ZoneState>,
  tanks: ReadonlyArray<TankActor>,
  colliders: ReadonlyArray<ObstacleCollider>,
): AiCommand {
  const currentPitch = -bot.barrel.rotation.z;
  if (!bot.alive) {
    return { throttle: 0, steer: 0, yawChange: 0, nextPitch: currentPitch, fire: false };
  }

  // 1. Pick target zone: prefer non-owned zones, offset by spawnIndex so bots spread out
  let targetZone = zones[bot.spawnIndex % zones.length];
  let bestScore = -Infinity;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[(i + bot.spawnIndex) % zones.length];
    const dist = Math.hypot(z.x - bot.pose.x, z.z - bot.pose.z);
    const needCap = z.owner !== bot.faction ? 60 : 0;
    const score = needCap - dist * 0.55 - i * 4;
    if (score > bestScore) {
      bestScore = score;
      targetZone = z;
    }
  }

  // 2. Find closest visible enemy tank
  let targetEnemy: TankActor | null = null;
  let minEnemyDist = 52;
  for (const other of tanks) {
    if (!other.alive || other.faction === bot.faction) continue;
    const d = Math.hypot(other.pose.x - bot.pose.x, other.pose.z - bot.pose.z);
    if (d < minEnemyDist && hasLineOfSight(bot.pose.x, bot.pose.z, other.pose.x, other.pose.z)) {
      minEnemyDist = d;
      targetEnemy = other;
    }
  }

  // 3. Hull navigation toward targetZone (slow down when engaging close enemy or inside owned zone)
  const distToZone = Math.hypot(targetZone.x - bot.pose.x, targetZone.z - bot.pose.z);
  let throttle = 1;
  if (targetEnemy && minEnemyDist < 22) {
    throttle = 0.25;
  } else if (distToZone < targetZone.radius * 0.65 && targetZone.owner !== bot.faction) {
    throttle = 0;
  }

  let steer = 0;
  if (throttle > 0) {
    let desiredYaw = Math.atan2(targetZone.z - bot.pose.z, -(targetZone.x - bot.pose.x));

    // Simple obstacle avoidance repulsion ahead of tank
    const fx = -Math.cos(bot.pose.yaw);
    const fz = Math.sin(bot.pose.yaw);
    let avoidX = 0;
    let avoidZ = 0;
    for (const obs of colliders) {
      const dx = obs.x - bot.pose.x;
      const dz = obs.z - bot.pose.z;
      const d = Math.hypot(dx, dz);
      if (d > 5.5 + obs.radius || d < 0.01) continue;
      const dot = (dx * fx + dz * fz) / d;
      if (dot > 0.35) {
        const push = (5.5 + obs.radius - d) * 0.6;
        avoidX -= (dx / d) * push;
        avoidZ -= (dz / d) * push;
      }
    }
    if (avoidX !== 0 || avoidZ !== 0) {
      const tx = -Math.cos(desiredYaw) * 2.5 + avoidX;
      const tz = Math.sin(desiredYaw) * 2.5 + avoidZ;
      desiredYaw = Math.atan2(tz, -tx);
    }

    const yawErr = normalizeAngle(desiredYaw - bot.pose.yaw);
    if (Math.abs(yawErr) > 0.14) {
      steer = yawErr > 0 ? 1 : -1;
    }
    if (Math.abs(yawErr) > 1.2) {
      throttle = 0.2;
    }
  }

  // 4. Turret & barrel aiming
  let yawChange = 0;
  let nextPitch = THREE.MathUtils.damp(currentPitch, 0, 4, dt);
  let fire = false;

  if (targetEnemy) {
    const dx = targetEnemy.pose.x - bot.pose.x;
    const dz = targetEnemy.pose.z - bot.pose.z;
    const worldAimYaw = Math.atan2(dz, -dx);
    const turretErr = normalizeAngle(worldAimYaw - bot.pose.yaw - bot.turret.rotation.y);
    const maxStep = bot.spec.turretTurnSpeed * dt;
    yawChange = THREE.MathUtils.clamp(turretErr, -maxStep, maxStep);

    const botY = getTerrainHeight(bot.pose.x, bot.pose.z) + 0.6;
    const enemyY = getTerrainHeight(targetEnemy.pose.x, targetEnemy.pose.z) + 0.45;
    const desiredPitch = Math.atan2(enemyY - botY, Math.max(1, minEnemyDist));
    nextPitch = THREE.MathUtils.clamp(
      THREE.MathUtils.damp(currentPitch, desiredPitch, 6, dt),
      bot.minPitch,
      bot.maxPitch,
    );

    if (Math.abs(turretErr) < 0.12 && bot.reloadLeft <= 0) {
      fire = true;
    }
  } else {
    // Center turret toward hull forward when cruising
    const recenter = normalizeAngle(-bot.turret.rotation.y);
    const maxStep = bot.spec.turretTurnSpeed * 0.6 * dt;
    yawChange = THREE.MathUtils.clamp(recenter, -maxStep, maxStep);
  }

  return { throttle, steer, yawChange, nextPitch, fire };
}
