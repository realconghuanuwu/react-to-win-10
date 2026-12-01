import * as THREE from 'three';

export type Faction = 'soviet' | 'germany';
export type CaptureId = 'A' | 'B' | 'C' | 'D';
export type ZoneBiome = 'farmland' | 'meadow' | 'forest' | 'road_verge';

export interface CaptureZoneDef {
  id: CaptureId;
  x: number;
  z: number;
  radius: number;
}

export interface ObstacleCollider {
  x: number;
  z: number;
  radius: number;
  height: number;
}

/**
 * Tests segment [A -> B] against an upright cylinder centered at (cx, cyBase..cyBase+height, cz).
 * Returns normalized hit distance t in [0, 1], or null if no hit.
 */
export function intersectSegmentVerticalCylinder(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cyBase: number,
  cz: number,
  radius: number,
  height: number,
): number | null {
  if (radius <= 0 || height <= 0) return null;
  const dx = bx - ax;
  const dz = bz - az;
  const fx = ax - cx;
  const fz = az - cz;
  const a = dx * dx + dz * dz;
  const minY = cyBase - 0.5;
  const maxY = cyBase + height;

  if (a < 1e-8) {
    if (fx * fx + fz * fz <= radius * radius && ay >= minY && ay <= maxY) {
      return 0;
    }
    return null;
  }

  const b = fx * dx + fz * dz;
  const c = fx * fx + fz * fz - radius * radius;

  if (c <= 0) {
    return ay >= minY && ay <= maxY ? 0 : null;
  }

  const disc = b * b - a * c;
  if (disc < 0) return null;

  const t = (-b - Math.sqrt(disc)) / a;
  if (t < 0 || t > 1) return null;

  const hitY = ay + (by - ay) * t;
  if (hitY < minY || hitY > maxY) return null;
  return t;
}

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
}

export const MAP_HALF = 180;
export const ROAD_HALF_WIDTH = 3.2;
export const DIRT_HALF_WIDTH = 2.05;

export const CAPTURE_ZONES: readonly CaptureZoneDef[] = [
  { id: 'A', x: 12, z: -112, radius: 11.0 },
  { id: 'B', x: -48, z: 0, radius: 11.0 },
  { id: 'C', x: 48, z: 16, radius: 11.0 },
  { id: 'D', x: -24, z: 116, radius: 11.0 },
];

export const SPAWN_POINTS: Record<Faction, ReadonlyArray<{ x: number; z: number; yaw: number }>> = {
  soviet: [
    { x: -144, z: -22, yaw: Math.PI },
    { x: -144, z: -11, yaw: Math.PI },
    { x: -144, z: 0, yaw: Math.PI },
    { x: -144, z: 11, yaw: Math.PI },
    { x: -144, z: 22, yaw: Math.PI },
    { x: -152, z: -6, yaw: Math.PI },
  ],
  germany: [
    { x: 144, z: -22, yaw: 0 },
    { x: 144, z: -11, yaw: 0 },
    { x: 144, z: 0, yaw: 0 },
    { x: 144, z: 11, yaw: 0 },
    { x: 144, z: 22, yaw: 0 },
    { x: 152, z: 6, yaw: 0 },
  ],
};

// Dirt trail segments mirroring the Zone-11 tactical map & 6:10 road corridor
export const DIRT_SEGMENTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-144, 0, -48, 0],     // Soviet spawn -> B
  [-48, 0, 4, 20],       // B -> central road
  [144, 0, 48, 16],      // Germany spawn -> C
  [48, 16, 4, 20],       // C -> central road
  [-140, 24, -80, 96],   // Soviet flank trail -> D
  [-80, 96, -24, 116],   // -> D
  [-24, 116, 12, 108],   // D -> south road
  [140, -24, 80, -90],   // Germany flank trail -> A
  [80, -90, 12, -112],   // -> A
  [-48, 0, -32, -84],    // B -> A farmland trail
  [-32, -84, 12, -112],  // -> A
];

// Rural pitched-roof buildings near A farmland & mid-south road compound (matching Zone-11 minimap)
export const COMPOUND_BUILDINGS: readonly BuildingDef[] = [
  { x: 25, z: -98, w: 5.2, h: 2.3, d: 3.4, rotY: 0.12 },
  { x: 32, z: -93, w: 4.0, h: 2.0, d: 2.8, rotY: -0.08 },
  { x: 15, z: 32, w: 4.8, h: 2.2, d: 3.2, rotY: -0.22 },
  { x: 17, z: 40, w: 3.8, h: 1.9, d: 2.8, rotY: 0.18 },
  { x: -34, z: -8, w: 4.2, h: 2.0, d: 3.0, rotY: 0.05 },
];

export function getRoadCenterX(z: number): number {
  return 11.5 * Math.sin(z * 0.017 + 0.4) - 7.5 * Math.cos(z * 0.011) + 7.5;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

export function getDirtTrailDistance(x: number, z: number): number {
  let minD = Infinity;
  for (const [ax, az, bx, bz] of DIRT_SEGMENTS) {
    const d = distToSegment(x, z, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return minD;
}

export function isFarmland(x: number, z: number): boolean {
  const inNorthFarm = z > -152 && z < -56 && x > -68 && x < 68;
  const inMidFarm = z > -38 && z < 12 && x > -24 && x < 24;
  return (inNorthFarm || inMidFarm) && Math.abs(x - getRoadCenterX(z)) > ROAD_HALF_WIDTH + 1.8;
}

export function isWestStubbleField(x: number, z: number): boolean {
  return x > -98 && x < -42 && z > -54 && z < -6;
}

export function getZoneBiome(x: number, z: number): ZoneBiome {
  const roadDist = Math.abs(x - getRoadCenterX(z));
  const dirtDist = getDirtTrailDistance(x, z);
  if (roadDist < ROAD_HALF_WIDTH + 3.2 || dirtDist < DIRT_HALF_WIDTH + 2.4) return 'road_verge';
  if (isFarmland(x, z) || isWestStubbleField(x, z)) return 'farmland';
  const edgeRatio = Math.max(Math.abs(x), Math.abs(z)) / MAP_HALF;
  if (edgeRatio > 0.62) return 'forest';
  return 'meadow';
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function getTerrainHeight(x: number, z: number): number {
  // Broad, sweeping Zone-11 rolling hills (no high-frequency micro-bumps)
  const broadHill1 = Math.sin(x * 0.017 + 0.5) * Math.cos(z * 0.016 - 0.3) * 4.4;
  const broadHill2 = Math.sin((x * 0.65 + z * 0.75) * 0.026 + 1.1) * 1.85;
  const gentleRoll = Math.cos(x * 0.036 - z * 0.032) * 0.45;
  const edgeRim = smoothstep(126, 182, Math.max(Math.abs(x), Math.abs(z))) * 7.2;
  let h = broadHill1 + broadHill2 + gentleRoll + edgeRim + 2.4;

  // Northern farmland plateau around A (flat-to-gently-sloped open fields)
  const farmFactor = (1 - smoothstep(-64, -30, z)) * (1 - smoothstep(52, 90, Math.abs(x)));
  h = THREE.MathUtils.lerp(h, 1.35 + Math.sin(x * 0.02) * 0.3, farmFactor * 0.86);

  // Smooth central highway corridor
  const roadDist = Math.abs(x - getRoadCenterX(z));
  const roadBlend = 1 - smoothstep(ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH + 12.0, roadDist);
  const roadHeight = 1.45 + Math.sin(z * 0.016) * 0.85;
  h = THREE.MathUtils.lerp(h, roadHeight, roadBlend);

  // Subtle roadside ditch/berm along dirt trails (matches 6:10 shadowed verge bank)
  const dirtDist = getDirtTrailDistance(x, z);
  if (dirtDist < DIRT_HALF_WIDTH + 4.5) {
    const bedFlatten = 1 - smoothstep(DIRT_HALF_WIDTH * 0.8, DIRT_HALF_WIDTH + 3.2, dirtDist);
    // Slight sunken track bed (-0.12) and gentle outer grassy bank (+0.16)
    const ditchDip = (1 - smoothstep(DIRT_HALF_WIDTH + 0.3, DIRT_HALF_WIDTH + 1.8, dirtDist)) * 0.14;
    const bankRise = Math.exp(-Math.pow((dirtDist - (DIRT_HALF_WIDTH + 2.1)) / 1.1, 2)) * 0.22;
    h = h - ditchDip * bedFlatten + bankRise;
  }

  // Flatten capture pads gently so flags/tanks sit cleanly
  for (const zone of CAPTURE_ZONES) {
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (d < zone.radius + 10) {
      const targetH = zone.id === 'A' ? 1.35 : zone.id === 'B' ? 3.1 : zone.id === 'C' ? 2.6 : 3.7;
      const b = 1 - smoothstep(zone.radius * 0.7, zone.radius + 10, d);
      h = THREE.MathUtils.lerp(h, targetH, b * 0.85);
    }
  }

  // Flatten East/West spawn camps
  for (const baseX of [-144, 144]) {
    const d = Math.hypot(x - baseX, z);
    if (d < 34) {
      const b = 1 - smoothstep(16, 34, d);
      h = THREE.MathUtils.lerp(h, 2.7, b);
    }
  }

  return h;
}

export function getTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.55;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
}
