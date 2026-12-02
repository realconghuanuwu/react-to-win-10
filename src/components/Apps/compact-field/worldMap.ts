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

export type BuildingKind = 'cottage' | 'barn' | 'warehouse' | 'bunker' | 'wall';

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  kind?: BuildingKind;
}

export const MAP_HALF = 300;
export const ROAD_HALF_WIDTH = 3.4;
export const DIRT_HALF_WIDTH = 2.25;

export const BASE_GATE_X = 238;
export const BASE_BACK_X = 272;
export const BASE_CENTER_X = 255;
export const BASE_PARK_X = 246;
export const BASE_HALF_Z = 22;

export const CAPTURE_ZONES: readonly CaptureZoneDef[] = [
  { id: 'A', x: -24, z: -184, radius: 13.0 },
  { id: 'B', x: -96, z: 58, radius: 13.0 },
  { id: 'C', x: 96, z: -58, radius: 13.0 },
  { id: 'D', x: 24, z: 184, radius: 13.0 },
];

export interface BaseSafezone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const BASE_SAFEZONES: Record<Faction, BaseSafezone> = {
  soviet: { minX: -(BASE_BACK_X + 2), maxX: -(BASE_GATE_X - 1), minZ: -(BASE_HALF_Z + 2), maxZ: BASE_HALF_Z + 2 },
  germany: { minX: BASE_GATE_X - 1, maxX: BASE_BACK_X + 2, minZ: -(BASE_HALF_Z + 2), maxZ: BASE_HALF_Z + 2 },
};

export function isInFactionSafezone(x: number, z: number, faction: Faction): boolean {
  const b = BASE_SAFEZONES[faction];
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

export function getMilitaryBaseColliders(): ObstacleCollider[] {
  const list: ObstacleCollider[] = [];
  for (const faction of ['soviet', 'germany'] as const) {
    const s = faction === 'soviet' ? -1 : 1;
    // Compound back wall & front wall with wide gate opening (z in [-5, 5])
    for (let z = -(BASE_HALF_Z - 1); z <= BASE_HALF_Z - 1; z += 2.5) {
      list.push({ x: BASE_BACK_X * s, z, radius: 0.75, height: 2.2 });
      if (Math.abs(z) >= 5.5) {
        list.push({ x: BASE_GATE_X * s, z, radius: 0.75, height: 2.2 });
      }
    }
    // Compound side walls (z = ±BASE_HALF_Z)
    for (let x = BASE_GATE_X + 2.5; x <= BASE_BACK_X - 2.5; x += 2.5) {
      list.push({ x: x * s, z: -BASE_HALF_Z, radius: 0.75, height: 2.2 });
      list.push({ x: x * s, z: BASE_HALF_Z, radius: 0.75, height: 2.2 });
    }
    // 4 Corner watchtowers
    for (const wx of [BASE_GATE_X * s, BASE_BACK_X * s]) {
      for (const wz of [-BASE_HALF_Z, BASE_HALF_Z]) {
        list.push({ x: wx, z: wz, radius: 1.25, height: 4.4 });
      }
    }
    // Interior structures: 3 Quonset hangars at back of base
    list.push({ x: (BASE_BACK_X - 7) * s, z: -13, radius: 2.6, height: 2.4 });
    list.push({ x: (BASE_BACK_X - 7) * s, z: 13, radius: 2.6, height: 2.4 });
    list.push({ x: (BASE_BACK_X - 6) * s, z: 0, radius: 2.6, height: 2.4 });
  }
  return list;
}

export const SPAWN_POINTS: Record<Faction, ReadonlyArray<{ x: number; z: number; yaw: number }>> = {
  soviet: [
    { x: -(BASE_PARK_X + 1), z: -16.5, yaw: Math.PI },
    { x: -(BASE_PARK_X + 1), z: -11.5, yaw: Math.PI },
    { x: -(BASE_PARK_X + 1), z: -6.5, yaw: Math.PI },
    { x: -(BASE_PARK_X + 1), z: 6.5, yaw: Math.PI },
    { x: -(BASE_PARK_X + 1), z: 11.5, yaw: Math.PI },
    { x: -(BASE_PARK_X + 1), z: 16.5, yaw: Math.PI },
  ],
  germany: [
    { x: BASE_PARK_X + 1, z: -16.5, yaw: 0 },
    { x: BASE_PARK_X + 1, z: -11.5, yaw: 0 },
    { x: BASE_PARK_X + 1, z: -6.5, yaw: 0 },
    { x: BASE_PARK_X + 1, z: 6.5, yaw: 0 },
    { x: BASE_PARK_X + 1, z: 11.5, yaw: 0 },
    { x: BASE_PARK_X + 1, z: 16.5, yaw: 0 },
  ],
};

// Point-symmetric curved dirt road network preventing base-to-point direct sightlines
export const DIRT_SEGMENTS: ReadonlyArray<readonly [number, number, number, number]> = [
  // West (Soviet) approaches
  [-240, 0, -202, -6],      // Soviet gate -> west fork (curves around screening hill)
  [-202, -6, -152, -24],    // -> west ridge pass
  [-152, -24, -126, 26],    // -> curve toward B
  [-126, 26, -96, 58],      // -> B
  [-152, -24, -158, -112],  // West outer flank -> NW forest
  [-158, -112, -96, -168],  // -> NW farmland approach
  [-96, -168, -24, -184],   // -> A
  [-96, 58, -86, 134],      // B -> SW flank trail
  [-86, 134, -34, 174],     // -> D south approach
  [-34, 174, 24, 184],      // -> D
  [-96, 58, -46, 28],       // B -> central town
  [-46, 28, 0, 0],          // -> central crossroads
  [-96, 58, -74, -58],      // B -> A farmland cut
  [-74, -58, -54, -126],    // -> A
  [-54, -126, -24, -184],   // -> A

  // East (Germany) exact point-symmetric counterparts
  [240, 0, 202, 6],         // Germany gate -> east fork
  [202, 6, 152, 24],        // -> east ridge pass
  [152, 24, 126, -26],      // -> curve toward C
  [126, -26, 96, -58],      // -> C
  [152, 24, 158, 112],      // East outer flank -> SE forest
  [158, 112, 96, 168],      // -> SE approach
  [96, 168, 24, 184],       // -> D
  [96, -58, 86, -134],      // C -> NE flank trail
  [86, -134, 34, -174],     // -> A north approach
  [34, -174, -24, -184],    // -> A
  [96, -58, 46, -28],       // C -> central town
  [46, -28, 0, 0],          // -> central crossroads
  [96, -58, 74, 58],        // C -> D industrial cut
  [74, 58, 54, 126],        // -> D
  [54, 126, 24, 184],       // -> D
];

// 46 balanced compounds: central crossroads village, checkpoint bunkers, B/C hamlets, A farmland village & D industrial depot
export const COMPOUND_BUILDINGS: readonly BuildingDef[] = [
  // 1. Central Crossroads Town (0, 0)
  { x: -13, z: -12, w: 6.4, h: 2.5, d: 4.2, rotY: 0.08, kind: 'cottage' },
  { x: -24, z: -9, w: 8.5, h: 3.1, d: 5.2, rotY: -0.15, kind: 'barn' },
  { x: -16.5, z: -24, w: 6.5, h: 1.4, d: 0.7, rotY: 0.1, kind: 'wall' },
  { x: 13, z: 12, w: 6.4, h: 2.5, d: 4.2, rotY: 0.08 + Math.PI, kind: 'cottage' },
  { x: 24, z: 9, w: 8.5, h: 3.1, d: 5.2, rotY: -0.15 + Math.PI, kind: 'barn' },
  { x: 16.5, z: 24, w: 6.5, h: 1.4, d: 0.7, rotY: 0.1 + Math.PI, kind: 'wall' },
  { x: 16, z: -26, w: 7.4, h: 2.9, d: 4.8, rotY: 1.42, kind: 'warehouse' },
  { x: -16, z: 26, w: 7.4, h: 2.9, d: 4.8, rotY: 1.42 + Math.PI, kind: 'warehouse' },

  // 2. West Screening Checkpoint (-166, 26) & East Screening Checkpoint (+166, -26)
  { x: -172, z: 22, w: 5.6, h: 1.9, d: 4.2, rotY: -0.35, kind: 'bunker' },
  { x: -160, z: 32, w: 5.6, h: 1.9, d: 4.2, rotY: 0.25, kind: 'bunker' },
  { x: -176, z: 38, w: 7.2, h: 2.6, d: 4.4, rotY: 0.4, kind: 'warehouse' },
  { x: -162, z: 12, w: 7.5, h: 1.35, d: 0.7, rotY: 0.85, kind: 'wall' },
  { x: -150, z: 26, w: 5.0, h: 2.2, d: 3.4, rotY: -0.5, kind: 'cottage' },

  { x: 172, z: -22, w: 5.6, h: 1.9, d: 4.2, rotY: -0.35 + Math.PI, kind: 'bunker' },
  { x: 160, z: -32, w: 5.6, h: 1.9, d: 4.2, rotY: 0.25 + Math.PI, kind: 'bunker' },
  { x: 176, z: -38, w: 7.2, h: 2.6, d: 4.4, rotY: 0.4 + Math.PI, kind: 'warehouse' },
  { x: 162, z: -12, w: 7.5, h: 1.35, d: 0.7, rotY: 0.85 + Math.PI, kind: 'wall' },
  { x: 150, z: -26, w: 5.0, h: 2.2, d: 3.4, rotY: -0.5 + Math.PI, kind: 'cottage' },

  // 3. West Ridge Hamlet around B (-96, 58) & East Hill Garrison around C (+96, -58)
  { x: -75, z: 66, w: 5.8, h: 2.4, d: 3.8, rotY: -0.4, kind: 'cottage' },
  { x: -116, z: 60, w: 8.2, h: 3.0, d: 4.8, rotY: 1.45, kind: 'barn' },
  { x: -108, z: 77, w: 5.2, h: 2.2, d: 3.5, rotY: 0.65, kind: 'cottage' },
  { x: -96, z: 24, w: 5.4, h: 1.85, d: 4.0, rotY: 0.12, kind: 'bunker' },
  { x: -114, z: 45, w: 6.4, h: 1.35, d: 0.7, rotY: 0.9, kind: 'wall' },
  { x: -66, z: 51, w: 6.4, h: 1.35, d: 0.7, rotY: 1.25, kind: 'wall' },

  { x: 75, z: -66, w: 5.8, h: 2.4, d: 3.8, rotY: -0.4 + Math.PI, kind: 'cottage' },
  { x: 116, z: -60, w: 8.2, h: 3.0, d: 4.8, rotY: 1.45 + Math.PI, kind: 'barn' },
  { x: 108, z: -77, w: 5.2, h: 2.2, d: 3.5, rotY: 0.65 + Math.PI, kind: 'cottage' },
  { x: 96, z: -24, w: 5.4, h: 1.85, d: 4.0, rotY: 0.12 + Math.PI, kind: 'bunker' },
  { x: 114, z: -45, w: 6.4, h: 1.35, d: 0.7, rotY: 0.9 + Math.PI, kind: 'wall' },
  { x: 66, z: -51, w: 6.4, h: 1.35, d: 0.7, rotY: 1.25 + Math.PI, kind: 'wall' },

  // 4. North Farming Village around A (-24, -184) & South Tank Depot around D (+24, +184)
  { x: 8, z: -186, w: 6.2, h: 2.4, d: 4.0, rotY: 0.15, kind: 'cottage' },
  { x: 14, z: -195, w: 9.0, h: 3.2, d: 5.4, rotY: -0.1, kind: 'barn' },
  { x: 2, z: -162, w: 6.8, h: 1.35, d: 0.7, rotY: 0.3, kind: 'wall' },
  { x: -46, z: -196, w: 8.6, h: 3.0, d: 5.0, rotY: 0.45, kind: 'barn' },
  { x: -42, z: -166, w: 5.4, h: 2.2, d: 3.6, rotY: -0.25, kind: 'cottage' },
  { x: -20, z: -206, w: 5.6, h: 1.9, d: 4.0, rotY: 0.05, kind: 'bunker' },

  { x: -8, z: 186, w: 6.2, h: 2.4, d: 4.0, rotY: 0.15 + Math.PI, kind: 'cottage' },
  { x: -14, z: 195, w: 9.0, h: 3.2, d: 5.4, rotY: -0.1 + Math.PI, kind: 'warehouse' },
  { x: -2, z: 162, w: 6.8, h: 1.35, d: 0.7, rotY: 0.3 + Math.PI, kind: 'wall' },
  { x: 46, z: 196, w: 8.6, h: 3.0, d: 5.0, rotY: 0.45 + Math.PI, kind: 'warehouse' },
  { x: 42, z: 166, w: 5.4, h: 2.2, d: 3.6, rotY: -0.25 + Math.PI, kind: 'cottage' },
  { x: 20, z: 206, w: 5.6, h: 1.9, d: 4.0, rotY: 0.05 + Math.PI, kind: 'bunker' },

  // 5. Highway Outposts
  { x: -34, z: -86, w: 6.0, h: 2.3, d: 3.8, rotY: 0.2, kind: 'cottage' },
  { x: -27, z: -76, w: 5.2, h: 1.85, d: 3.8, rotY: -0.35, kind: 'bunker' },
  { x: 34, z: 86, w: 6.0, h: 2.3, d: 3.8, rotY: 0.2 + Math.PI, kind: 'cottage' },
  { x: 27, z: 76, w: 5.2, h: 1.85, d: 3.8, rotY: -0.35 + Math.PI, kind: 'bunker' },
];

export const FARMLAND_RECTS = {
  northFarm: { minX: -120, maxX: 60, minZ: -245, maxZ: -102 },
  southField: { minX: -60, maxX: 120, minZ: 102, maxZ: 245 },
  westStubble: { minX: -158, maxX: -62, minZ: -112, maxZ: -38 },
  eastStubble: { minX: 62, maxX: 158, minZ: 38, maxZ: 112 },
} as const;

export function getRoadCenterX(z: number): number {
  return 18 * Math.sin(z * 0.011) + 8 * Math.sin(z * 0.025);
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
  const nf = FARMLAND_RECTS.northFarm;
  const sf = FARMLAND_RECTS.southField;
  const inNorthFarm = z > nf.minZ && z < nf.maxZ && x > nf.minX && x < nf.maxX;
  const inSouthField = z > sf.minZ && z < sf.maxZ && x > sf.minX && x < sf.maxX;
  return (inNorthFarm || inSouthField) && Math.abs(x - getRoadCenterX(z)) > ROAD_HALF_WIDTH + 1.8;
}

export function isWestStubbleField(x: number, z: number): boolean {
  const ws = FARMLAND_RECTS.westStubble;
  const es = FARMLAND_RECTS.eastStubble;
  const inWest = x > ws.minX && x < ws.maxX && z > ws.minZ && z < ws.maxZ;
  const inEast = x > es.minX && x < es.maxX && z > es.minZ && z < es.maxZ;
  return inWest || inEast;
}

export function getZoneBiome(x: number, z: number): ZoneBiome {
  const roadDist = Math.abs(x - getRoadCenterX(z));
  const dirtDist = getDirtTrailDistance(x, z);
  if (roadDist < ROAD_HALF_WIDTH + 3.2 || dirtDist < DIRT_HALF_WIDTH + 2.4) return 'road_verge';
  if (isFarmland(x, z) || isWestStubbleField(x, z)) return 'farmland';
  const edgeRatio = Math.max(Math.abs(x), Math.abs(z)) / MAP_HALF;
  if (edgeRatio > 0.65) return 'forest';
  return 'meadow';
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function getTerrainHeight(x: number, z: number): number {
  // Broad, sweeping point-symmetric rolling hills across 600x600 terrain
  const broadHill1 = Math.cos(x * 0.0115) * Math.cos(z * 0.0105) * 3.8;
  const broadHill2 = Math.sin(x * 0.019) * Math.sin(z * 0.017) * 2.1;
  const gentleRoll = Math.cos((x - z) * 0.022) * 0.72;
  const edgeRim = smoothstep(245, 302, Math.max(Math.abs(x), Math.abs(z))) * 8.5;
  let h = broadHill1 + broadHill2 + gentleRoll + edgeRim + 2.8;

  // Screening ridges in front of both bases to prevent spawn-to-point direct sightlines
  const westRidgeD2 = (x + 166) * (x + 166) + (z - 26) * (z - 26);
  const eastRidgeD2 = (x - 166) * (x - 166) + (z + 26) * (z + 26);
  h += Math.exp(-westRidgeD2 / (2 * 26 * 26)) * 4.6;
  h += Math.exp(-eastRidgeD2 / (2 * 26 * 26)) * 4.6;

  // Symmetric northern & southern agricultural plateaus around A & D
  const northFarmFactor = (1 - smoothstep(-115, -75, z)) * (1 - smoothstep(75, 130, Math.abs(x)));
  h = THREE.MathUtils.lerp(h, 1.85 + Math.cos(x * 0.02) * 0.35, northFarmFactor * 0.78);
  const southFarmFactor = smoothstep(75, 115, z) * (1 - smoothstep(75, 130, Math.abs(x)));
  h = THREE.MathUtils.lerp(h, 1.85 + Math.cos(x * 0.02) * 0.35, southFarmFactor * 0.78);

  // Smooth central highway corridor
  const roadDist = Math.abs(x - getRoadCenterX(z));
  const roadBlend = 1 - smoothstep(ROAD_HALF_WIDTH + 1.4, ROAD_HALF_WIDTH + 13.0, roadDist);
  const roadHeight = 2.0 + Math.cos(z * 0.014) * 0.95;
  h = THREE.MathUtils.lerp(h, roadHeight, roadBlend);

  // Flatten Central Crossroads village pad gently
  const centerDist = Math.hypot(x, z);
  if (centerDist < 38) {
    const b = 1 - smoothstep(20, 38, centerDist);
    h = THREE.MathUtils.lerp(h, 2.75, b * 0.92);
  }

  // Subtle roadside ditch/berm along dirt trails
  const dirtDist = getDirtTrailDistance(x, z);
  if (dirtDist < DIRT_HALF_WIDTH + 4.5) {
    const bedFlatten = 1 - smoothstep(DIRT_HALF_WIDTH * 0.8, DIRT_HALF_WIDTH + 3.2, dirtDist);
    const ditchDip = (1 - smoothstep(DIRT_HALF_WIDTH + 0.3, DIRT_HALF_WIDTH + 1.8, dirtDist)) * 0.14;
    const bankRise = Math.exp(-Math.pow((dirtDist - (DIRT_HALF_WIDTH + 2.1)) / 1.1, 2)) * 0.22;
    h = h - ditchDip * bedFlatten + bankRise;
  }

  // Flatten capture pads gently so flags/tanks sit cleanly
  for (const zone of CAPTURE_ZONES) {
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (d < zone.radius + 12) {
      const targetH = zone.id === 'A' || zone.id === 'D' ? 1.95 : 3.45;
      const b = 1 - smoothstep(zone.radius * 0.75, zone.radius + 12, d);
      h = THREE.MathUtils.lerp(h, targetH, b * 0.88);
    }
  }

  // Flatten East/West military base compounds & parking lots
  for (const faction of ['soviet', 'germany'] as const) {
    const sz = BASE_SAFEZONES[faction];
    const dx = Math.max(sz.minX - x, 0, x - sz.maxX);
    const dz = Math.max(sz.minZ - z, 0, z - sz.maxZ);
    const edgeDist = Math.hypot(dx, dz);
    if (edgeDist < 14) {
      const b = 1 - smoothstep(0, 14, edgeDist);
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
