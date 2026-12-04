export const EXHAUST_SECONDS = 9;
export const EXHAUST_CLOUD_SECONDS = 21;
export const FLIGHT_SECONDS = 0.55;
export const GRENADE_CLOUD_SECONDS = 30;
export const EXHAUST_CLOUD_SPACING = 1.45;

const TIGER_SMOKE_PAIRS = [
  { range: 15, spread: 3.2, delay: 0, radius: 2.15 },
  { range: 15, spread: 1.25, delay: 0.075, radius: 2.65 },
  { range: 11.5, spread: 4, delay: 0.15, radius: 2.65 },
  { range: 8, spread: 4.8, delay: 0.3, radius: 3.05 },
  { range: 4.5, spread: 5.6, delay: 0.45, radius: 3.4 },
] as const;

export const TIGER_SMOKE_SHOTS = TIGER_SMOKE_PAIRS.flatMap(({ spread, ...pair }) =>
  [-1, 1].map((side) => ({ ...pair, lateral: side * spread, side })));

export interface SmokeShot {
  range: number;
  lateral: number;
  delay: number;
  radius: number;
  side: number;
  tube?: number;
}

const PUMA_SMOKE_SHOTS: readonly SmokeShot[] = [
  { range: 13, spread: 1.65, delay: 0, radius: 2.5 },
  { range: 11, spread: 4.2, delay: 0.12, radius: 2.8 },
  { range: 6.5, spread: 5.0, delay: 0.24, radius: 3.2 },
].flatMap(({ spread, ...pair }, index) =>
  [-1, 1].map((side) => ({ ...pair, lateral: side * spread, side, tube: index + 1 })));

export function launcherSmokeShots(tankId: string): readonly SmokeShot[] {
  return tankId === 'puma' ? PUMA_SMOKE_SHOTS : TIGER_SMOKE_SHOTS;
}

const VOLLEY_SECONDS = Math.max(...TIGER_SMOKE_SHOTS.map(({ delay }) => delay)) + FLIGHT_SECONDS;

interface Point {
  x: number;
  z: number;
}

interface Pose extends Point {
  yaw: number;
}

export interface SmokeLaunch extends Pose {
  turretYaw: number;
  id: number;
  age: number;
}

export interface TankSmokeSnapshot {
  used: boolean;
  exhaustAge?: number;
  launches?: SmokeLaunch[];
}

export class TankSmokeState {
  used = false;
  exhaustAge?: number;
  launches: SmokeLaunch[] = [];
  private nextLaunchId = 0;

  deploy(pose: Pose, turretYaw?: number) {
    if (this.used) return;
    this.used = true;
    if (turretYaw === undefined) {
      this.exhaustAge = 0;
    } else {
      this.launches.push({ ...pose, turretYaw, id: ++this.nextLaunchId, age: 0 });
    }
  }

  advance(dt: number) {
    if (this.exhaustAge !== undefined) {
      this.exhaustAge += dt;
      if (this.exhaustAge >= EXHAUST_SECONDS) this.exhaustAge = undefined;
    }
    for (let i = this.launches.length - 1; i >= 0; i--) {
      const launch = this.launches[i];
      launch.age += dt;
      if (launch.age >= VOLLEY_SECONDS + GRENADE_CLOUD_SECONDS) this.launches.splice(i, 1);
    }
  }

  respawn() {
    this.used = false;
    this.exhaustAge = undefined;
  }

  replenish(): boolean {
    if (!this.used || this.exhaustAge !== undefined) return false;
    this.used = false;
    return true;
  }

  reset() {
    this.respawn();
    this.launches.length = 0;
  }

  snapshot(): TankSmokeSnapshot | undefined {
    if (!this.used && this.launches.length === 0) return undefined;
    return {
      used: this.used,
      exhaustAge: this.exhaustAge === undefined ? undefined : Number(this.exhaustAge.toFixed(2)),
      launches: this.launches.length
        ? this.launches.map((launch) => ({ ...launch, age: Number(launch.age.toFixed(2)) }))
        : undefined,
    };
  }

  applySnapshot(snapshot?: TankSmokeSnapshot) {
    this.used = snapshot?.used ?? false;
    this.exhaustAge = snapshot?.exhaustAge;
    this.launches = snapshot?.launches?.map((launch) => ({ ...launch })) ?? [];
    for (const launch of this.launches) this.nextLaunchId = Math.max(this.nextLaunchId, launch.id);
  }
}

interface SmokeTank {
  id: string;
  alive: boolean;
  spec: { id: string };
  pose: Pose;
  smoke: TankSmokeState;
}

interface TrailCloud extends Point {
  born: number;
  expires: number;
}

interface SmokeVolume extends Point {
  radius: number;
}

export type SmokeSightTest = (from: Point, to: Point) => boolean;

export function smokeLanding(pose: SmokeLaunch, { range, lateral }: SmokeShot): Point {
  const yaw = pose.yaw + pose.turretYaw;
  return {
    x: pose.x - range * Math.cos(yaw) + lateral * Math.sin(yaw),
    z: pose.z + range * Math.sin(yaw) + lateral * Math.cos(yaw),
  };
}

export function createSmokeScreen() {
  let time = 0;
  const trails: TrailCloud[] = [];
  const lastTrail = new Map<string, TrailCloud>();
  const volumes: SmokeVolume[] = [];

  const blocksSight: SmokeSightTest = (from, to) => {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 0.01) return false;
    for (const cloud of volumes) {
      const x = cloud.x - from.x;
      const z = cloud.z - from.z;
      const nearest = Math.max(0, Math.min(1, (x * dx + z * dz) / lengthSq));
      const rx = x - nearest * dx;
      const rz = z - nearest * dz;
      if (rx * rx + rz * rz <= cloud.radius * cloud.radius) return true;
    }
    return false;
  };

  return {
    blocksSight,
    update(dt: number, tanks: readonly SmokeTank[]) {
      time += dt;
      volumes.length = 0;
      for (const tank of tanks) {
        for (const launch of tank.smoke.launches) {
          for (const shot of launcherSmokeShots(tank.spec.id)) {
            const cloudAge = launch.age - shot.delay - FLIGHT_SECONDS;
            if (cloudAge >= 0.18 && cloudAge < GRENADE_CLOUD_SECONDS - 2) {
              const radius = shot.radius * Math.min(1, cloudAge / 0.85, (GRENADE_CLOUD_SECONDS - 2 - cloudAge) / 6);
              volumes.push({ ...smokeLanding(launch, shot), radius });
            }
          }
        }
        if (!tank.alive || tank.smoke.exhaustAge === undefined) {
          lastTrail.delete(tank.id);
          continue;
        }

        const { x, z, yaw } = tank.pose;
        const rearX = x + 1.35 * Math.cos(yaw);
        const rearZ = z - 1.35 * Math.sin(yaw);
        const previous = lastTrail.get(tank.id);
        const expires = time + EXHAUST_CLOUD_SECONDS - 2;
        if (previous && (rearX - previous.x) ** 2 + (rearZ - previous.z) ** 2 < EXHAUST_CLOUD_SPACING ** 2) {
          previous.expires = expires;
        } else {
          const trail = { x: rearX, z: rearZ, born: time, expires };
          trails.push(trail);
          lastTrail.set(tank.id, trail);
        }
      }

      for (let i = trails.length - 1; i >= 0; i--) {
        const trail = trails[i];
        if (trail.expires <= time) {
          trails.splice(i, 1);
        } else if (time - trail.born >= 0.22) {
          const radius = 2.3 * Math.min(1, (time - trail.born) / 1.15, (trail.expires - time) / 6);
          volumes.push({ x: trail.x, z: trail.z, radius });
        }
      }
    },
    reset() {
      time = 0;
      trails.length = 0;
      volumes.length = 0;
      lastTrail.clear();
    },
  };
}
