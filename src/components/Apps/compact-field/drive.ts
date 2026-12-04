export interface TankDriveStats {
  topSpeed: number;
  reverseSpeed: number;
  turnSpeed: number;
  halfTrackWidth: number;
  accelDamp: number;
  brakeDamp: number;
  wheelbase?: number;
}

const MAX_WHEEL_STEER = 38 * Math.PI / 180;
const WHEEL_STEER_RESPONSE = 13;
const WHEEL_COAST_DAMP = 1.5;
const STOP_SPEED = 0.005;

interface DriveDamage {
  engineDamaged: boolean;
  leftTrackDamaged: boolean;
  rightTrackDamaged: boolean;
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

function dampDrive(current: number, target: number, rate: number, dt: number) {
  const blend = 1 - Math.exp(-rate * dt);
  return (1 - blend) * current + blend * target;
}

function stopSmallSpeeds(speed: number) {
  return Math.abs(speed) < STOP_SPEED ? 0 : speed;
}

export function wheelSteeringCurvature(speed: number, steer: number, stats: TankDriveStats) {
  if (!stats.wheelbase) return 0;
  const speedLimit = speed < 0 ? stats.reverseSpeed : stats.topSpeed;
  const speedRatio = Math.min(1, Math.abs(speed) / speedLimit);
  const steeringAngle = steer * MAX_WHEEL_STEER * (1 - 0.6 * speedRatio ** 2);
  return Math.tan(steeringAngle) / stats.wheelbase;
}

export function updateDriveSpeeds(
  left: number,
  right: number,
  throttle: number,
  steer: number,
  stats: TankDriveStats,
  slope: number,
  dt: number,
  damage?: DriveDamage,
) {
  const leftDamaged = damage?.leftTrackDamaged ?? false;
  const rightDamaged = damage?.rightTrackDamaged ?? false;
  const disabled = damage?.engineDamaged || (leftDamaged && rightDamaged);

  if (stats.wheelbase) {
    const previousSpeed = (left + right) * 0.5;
    const damaged = leftDamaged || rightDamaged;
    const power = disabled ? 0 : damaged ? 0.5 : 1;
    const targetSpeed = throttle * (throttle < 0 ? stats.reverseSpeed : stats.topSpeed) * slope * power;
    const rate = throttle === 0 && !disabled ? WHEEL_COAST_DAMP : trackDamp(previousSpeed, targetSpeed, stats);
    const nextSpeed = dampDrive(previousSpeed, targetSpeed, rate, dt);
    const reversing = previousSpeed * targetSpeed < 0 && previousSpeed * nextSpeed < 0;
    const speed = reversing ? 0 : stopSmallSpeeds(nextSpeed);
    const previousCurvature = Math.abs(previousSpeed) > STOP_SPEED
      ? (right - left) / (2 * stats.halfTrackWidth * previousSpeed)
      : 0;
    const targetCurvature = disabled ? 0 : wheelSteeringCurvature(speed, steer * (damaged ? 0.65 : 1), stats);
    const curvature = dampDrive(previousCurvature, targetCurvature, WHEEL_STEER_RESPONSE, dt);
    const turnRate = Math.max(-stats.turnSpeed, Math.min(stats.turnSpeed, speed * curvature));

    // Keep side speeds as the snapshot format for suspension, direction and remote extrapolation.
    const offset = turnRate * stats.halfTrackWidth;
    return { left: speed - offset, right: speed + offset };
  }

  const targets = trackTargets(throttle, steer, stats);
  if (disabled) {
    targets.left = 0;
    targets.right = 0;
  } else if (leftDamaged) {
    targets.left = 0;
    targets.right *= steer > 0 ? 0 : 0.45;
  } else if (rightDamaged) {
    targets.right = 0;
    targets.left *= steer < 0 ? 0 : 0.45;
  }

  const targetLeft = targets.left * slope;
  const targetRight = targets.right * slope;
  return {
    left: stopSmallSpeeds(dampDrive(left, targetLeft, trackDamp(left, targetLeft, stats), dt)),
    right: stopSmallSpeeds(dampDrive(right, targetRight, trackDamp(right, targetRight, stats), dt)),
  };
}

export function driveTank(
  pose: { x: number; z: number; yaw: number },
  left: number,
  right: number,
  dt: number,
  halfTrackWidth: number,
  wheelbase?: number,
) {
  const speed = (left + right) * 0.5;
  const turnRate = (right - left) / (2 * halfTrackWidth);
  const steerLimit = wheelbase ? Math.abs(speed) * Math.tan(MAX_WHEEL_STEER) / wheelbase : Infinity;
  const turn = Math.max(-steerLimit, Math.min(steerLimit, turnRate)) * dt;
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
