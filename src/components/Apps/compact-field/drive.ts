export interface TankDriveStats {
  topSpeed: number;
  reverseSpeed: number;
  turnSpeed: number;
  halfTrackWidth: number;
  accelDamp: number;
  brakeDamp: number;
}

export function trackTargets(throttle: number, steer: number, stats: TankDriveStats) {
  const speed = throttle * (throttle >= 0 ? stats.topSpeed : stats.reverseSpeed);
  const turn = throttle < 0 ? -steer : steer;
  const offset = turn * stats.turnSpeed * stats.halfTrackWidth;
  return { left: speed - offset, right: speed + offset };
}

export function trackDamp(current: number, target: number, stats: TankDriveStats): number {
  return Math.abs(target) > Math.abs(current) && target * current >= 0
    ? stats.accelDamp
    : stats.brakeDamp;
}

export function driveTank(
  pose: { x: number; z: number; yaw: number },
  left: number,
  right: number,
  dt: number,
  halfTrackWidth: number,
) {
  const speed = (left + right) * 0.5;
  const turn = (right - left) / (2 * halfTrackWidth) * dt;
  const direction = pose.yaw + turn * 0.5;
  pose.x -= Math.cos(direction) * speed * dt;
  pose.z += Math.sin(direction) * speed * dt;
  pose.yaw += turn;
  return speed;
}

