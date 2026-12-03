// Profiles use the main trunk rings in gravel-rally-spring.glb, in nature layout order.
// Each ring gives local height, center X/Z and radius. Foliage and side branches are omitted.
type TrunkRing = readonly [y: number, x: number, z: number, radius: number];

const TRUNK_RINGS: readonly (readonly TrunkRing[])[] = [
  [[-0.01, 0, -0.049, 0.252], [0.26, 0, -0.009, 0.160], [0.79, 0, -0.015, 0.147],
    [1.31, 0, -0.025, 0.132], [1.62, -0.110, 0.162, 0.049], [2.06, -0.160, 0.241, 0.035],
    [2.34, -0.209, 0.187, 0.016]], // Oak
  [[0, 0, -0.022, 0.114], [0.14, 0, 0, 0.066], [0.55, 0, 0, 0.063],
    [2.17, 0, 0, 0.041], [4.25, 0, 0, 0.006]], // Poplar
  [[0, 0, -0.026, 0.132], [0.19, 0, 0, 0.077], [1.13, 0, 0, 0.076],
    [2.40, 0, 0, 0.053], [4.24, 0, 0, 0.008]], // Pine
  [[-0.02, 0, -0.019, 0.101], [0.20, -0.009, -0.030, 0.060], [1.21, -0.057, -0.182, 0.050],
    [1.73, -0.083, -0.300, 0.032], [2.11, -0.008, -0.353, 0.024],
    [2.45, 0.023, -0.423, 0.012]], // Hornbeam
  [[0, 0, -0.019, 0.096], [0.19, 0, 0, 0.057], [1.03, 0, 0, 0.053],
    [2.07, 0, 0, 0.028], [3.87, 0, 0, 0.004]], // Birch
  [[0, 0, -0.019, 0.097], [0.20, 0, 0, 0.057], [1.10, 0, 0, 0.053],
    [2.15, 0, 0, 0.027], [4.04, 0, 0, 0.004]], // Sapling
];

export function intersectTreeTrunk(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  x: number, y: number, z: number, scale: number, yaw: number, species: number,
): number | null {
  const rings = TRUNK_RINGS[species];
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const px = ((ax - x) * cos - (az - z) * sin) / scale;
  const pz = ((ax - x) * sin + (az - z) * cos) / scale;
  const py = (ay - y) / scale;
  const dx = ((bx - ax) * cos - (bz - az) * sin) / scale;
  const dz = ((bx - ax) * sin + (bz - az) * cos) / scale;
  const dy = (by - ay) / scale;
  let nearest: number | null = null;

  for (let i = 1; i < rings.length; i++) {
    const [lowY, lowX, lowZ, lowR] = rings[i - 1];
    const [highY, highX, highZ, highR] = rings[i];
    let start = 0;
    let end = nearest ?? 1;
    if (dy === 0) {
      if (py < lowY || py > highY) continue;
    } else {
      const lower = (lowY - py) / dy;
      const upper = (highY - py) / dy;
      start = Math.max(start, Math.min(lower, upper));
      end = Math.min(end, Math.max(lower, upper));
      if (start > end) continue;
    }

    // In this height band both the trunk center and radius vary linearly.
    const height = highY - lowY;
    const level = (py + start * dy - lowY) / height;
    const cx = px + start * dx - (lowX + (highX - lowX) * level);
    const cz = pz + start * dz - (lowZ + (highZ - lowZ) * level);
    const radius = lowR + (highR - lowR) * level;
    const c = cx * cx + cz * cz - radius * radius;
    if (c <= 0) {
      nearest = start;
      continue;
    }

    const vx = dx - (highX - lowX) * dy / height;
    const vz = dz - (highZ - lowZ) * dy / height;
    const vr = (highR - lowR) * dy / height;
    const a = vx * vx + vz * vz - vr * vr;
    const b = cx * vx + cz * vz - radius * vr;
    const discriminant = b * b - a * c;
    if (discriminant < 0) continue;
    const divisor = -b + Math.sqrt(discriminant);
    if (divisor <= 0) continue;
    const hit = start + c / divisor;
    if (hit <= end) nearest = hit;
  }

  return nearest;
}
