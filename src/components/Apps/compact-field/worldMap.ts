import * as THREE from 'three';

export type Faction = 'soviet' | 'germany';
export type CaptureId = 'A' | 'B' | 'C' | 'D';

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

export const MAP_HALF = 180;
export const ROAD_HALF_WIDTH = 3.2;

export const CAPTURE_ZONES: readonly CaptureZoneDef[] = [
  { id: 'A', x: 12, z: -112, radius: 11.0 },
  { id: 'B', x: -48, z: 0, radius: 11.0 },
  { id: 'C', x: 48, z: 16, radius: 11.0 },
  { id: 'D', x: -24, z: 116, radius: 11.0 },
];

export const SPAWN_POINTS: Record<Faction, ReadonlyArray<{ x: number; z: number; yaw: number }>> = {
  soviet: [
    { x: -144, z: -18, yaw: Math.PI },
    { x: -144, z: -6, yaw: Math.PI },
    { x: -144, z: 6, yaw: Math.PI },
    { x: -144, z: 18, yaw: Math.PI },
  ],
  germany: [
    { x: 144, z: -18, yaw: 0 },
    { x: 144, z: -6, yaw: 0 },
    { x: 144, z: 6, yaw: 0 },
    { x: 144, z: 18, yaw: 0 },
  ],
};

// Dirt trail segments mirroring the reference tactical map (scaled 2x for 4x area)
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
  [-32, -84, 12, -112],
];

// Center compound removed per request
export const COMPOUND_BUILDINGS: ReadonlyArray<{ x: number; z: number; w: number; h: number; d: number; rotY: number }> = [];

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
  return z > -152 && z < -56 && x > -68 && x < 68 && Math.abs(x - getRoadCenterX(z)) > ROAD_HALF_WIDTH + 2.0;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function getTerrainHeight(x: number, z: number): number {
  // Multi-octave rolling hills & ridges
  const ridge1 = Math.sin(x * 0.025 + 0.5) * Math.cos(z * 0.024 - 0.3) * 5.2;
  const ridge2 = Math.sin((x * 0.7 + z * 0.7) * 0.045) * 2.4;
  const detail = Math.cos(x * 0.09 - z * 0.07) * 0.85;
  const edgeRim = smoothstep(132, 182, Math.max(Math.abs(x), Math.abs(z))) * 7.5;
  let h = ridge1 + ridge2 + detail + edgeRim + 2.2;

  // Northern farmland plateau around A
  const farmFactor = (1 - smoothstep(-64, -32, z)) * (1 - smoothstep(52, 88, Math.abs(x)));
  h = THREE.MathUtils.lerp(h, 1.1, farmFactor * 0.85);

  // Smooth corridor along central asphalt road
  const roadDist = Math.abs(x - getRoadCenterX(z));
  const roadBlend = 1 - smoothstep(ROAD_HALF_WIDTH + 1.0, ROAD_HALF_WIDTH + 11.0, roadDist);
  const roadHeight = 1.0 + Math.sin(z * 0.02) * 0.75;
  h = THREE.MathUtils.lerp(h, roadHeight, roadBlend);

  // Flatten capture pads gently so flags/tanks sit cleanly
  for (const zone of CAPTURE_ZONES) {
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (d < zone.radius + 9) {
      const targetH = zone.id === 'A' ? 1.1 : zone.id === 'B' ? 3.2 : zone.id === 'C' ? 2.6 : 3.8;
      const b = 1 - smoothstep(zone.radius * 0.7, zone.radius + 9, d);
      h = THREE.MathUtils.lerp(h, targetH, b * 0.85);
    }
  }

  // Flatten East/West spawn camps
  for (const baseX of [-144, 144]) {
    const d = Math.hypot(x - baseX, z);
    if (d < 34) {
      const b = 1 - smoothstep(16, 34, d);
      h = THREE.MathUtils.lerp(h, 2.6, b);
    }
  }

  return h;
}

export function getTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.5;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
}
