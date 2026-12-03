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



export function trackSlopeFactor(
  pose: { x: number; z: number; yaw: number },
  throttle: number,
  combinedTrackSpeed: number,
  height: (x: number, z: number) => number,
) {
  const fx = -Math.cos(pose.yaw) * 0.6;
  const fz = Math.sin(pose.yaw) * 0.6;
  const grade = (height(pose.x + fx, pose.z + fz) - height(pose.x - fx, pose.z - fz)) / 1.2;
  const signedGrade = grade * Math.sign(throttle || combinedTrackSpeed);
  return signedGrade >= 0
    ? Math.max(0.42, 1 - signedGrade * 1.9)
    : Math.min(1.38, 1 - signedGrade * 1.2);
}
