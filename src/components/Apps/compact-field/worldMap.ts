function lerp(from: number, to: number, amount: number): number {
  return (1 - amount) * from + amount * to;
}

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

export type BuildingKind = 'shop' | 'house' | 'cabin' | 'trailer';

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  kind: BuildingKind;
  model: string;
}

type DirtSegment = readonly [ax: number, az: number, bx: number, bz: number, halfWidth?: number];

export const MAP_HALF = 300;
export const TERRAIN_SEGMENTS = 320;
export const ROAD_CURVE = {
  broadAmplitude: 18, broadFrequency: 0.011,
  shortAmplitude: 8, shortFrequency: 0.025,
} as const;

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

export interface AmmoCrateDef {
  id: string;
  label: string;
  x: number;
  z: number;
  rotY: number;
  faction: Faction | null;
}

export const AMMO_CRATE_RADIUS = 5.5;

export const AMMO_CRATES: readonly AmmoCrateDef[] = [
  { id: 'crate-A', label: 'Point A Ammo Crate', x: -18.5, z: -188.5, rotY: 0.45, faction: null },
  { id: 'crate-B', label: 'Point B Ammo Crate', x: -90.5, z: 62.5, rotY: -0.6, faction: null },
  { id: 'crate-C', label: 'Point C Ammo Crate', x: 90.5, z: -62.5, rotY: Math.PI - 0.6, faction: null },
  { id: 'crate-D', label: 'Point D Ammo Crate', x: 18.5, z: 188.5, rotY: Math.PI + 0.45, faction: null },
  { id: 'crate-soviet-base', label: 'Soviet Base Ammo Crate', x: -255, z: -7.5, rotY: Math.PI * 0.5, faction: 'soviet' },
  { id: 'crate-germany-base', label: 'Germany Base Ammo Crate', x: 255, z: 7.5, rotY: -Math.PI * 0.5, faction: 'germany' },
];

export const DEBUG_AMMO_CRATES: readonly AmmoCrateDef[] = [
  { id: 'crate-debug', label: 'Range Ammo Crate', x: -11.5, z: -15.5, rotY: 0.25, faction: null },
];

export function getAmmoCrateColliders(extraCrates?: ReadonlyArray<AmmoCrateDef>): ObstacleCollider[] {
  const all = extraCrates ? [...AMMO_CRATES, ...extraCrates] : AMMO_CRATES;
  return all.map((crate) => ({
    x: crate.x,
    z: crate.z,
    radius: 0.85,
    height: 0.72,
  }));
}

export function findNearbyAmmoCrate(
  x: number,
  z: number,
  faction: Faction,
  extraCrates?: ReadonlyArray<AmmoCrateDef>,
): AmmoCrateDef | null {
  let best: AmmoCrateDef | null = null;
  let bestDist = AMMO_CRATE_RADIUS;
  const check = (list: ReadonlyArray<AmmoCrateDef>) => {
    for (const crate of list) {
      if (crate.faction !== null && crate.faction !== faction) continue;
      const d = Math.hypot(x - crate.x, z - crate.z);
      if (d <= bestDist) {
        bestDist = d;
        best = crate;
      }
    }
  };
  check(AMMO_CRATES);
  if (extraCrates) check(extraCrates);
  return best;
}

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
    // Compound side walls (z = Ã‚Â±BASE_HALF_Z)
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

// Storefronts sit back from the pavement with short dirt access aprons.
function roadsideBuilding(
  z: number, side: -1 | 1, kind: 'house' | 'shop', model: string, w: number, d: number, h: number,
): BuildingDef {
  const heading = Math.atan2(getRoadCenterX(z + 1) - getRoadCenterX(z - 1), 2);
  return {
    x: getRoadCenterX(z) + side * (ROAD_HALF_WIDTH + 3.4 + d * 0.5),
    z, w, h, d, rotY: heading - side * Math.PI / 2, kind, model,
  };
}

const roadsideBuildings = [
  roadsideBuilding(-102, 1, 'house', 'Rural_HouseOld_1', 5.2, 5.9, 3.6),
  roadsideBuilding(-86, 1, 'shop', 'Rural_Diner_1', 9.4, 4.6, 2.7),
  roadsideBuilding(-71, 1, 'shop', 'Rural_StoreSmall_2', 4.8, 9.9, 2.9),
  roadsideBuilding(-53, 1, 'shop', 'Rural_StoreSmall_7', 4.1, 10.7, 2.5),
  roadsideBuilding(-36, 1, 'shop', 'Rural_Diner_2', 8.0, 4.7, 2.9),
  roadsideBuilding(-17, -1, 'house', 'Rural_WoodenBuilding_2', 5.4, 5.9, 3.3),
  roadsideBuilding(16, 1, 'shop', 'Rural_StoreSmall_5', 4.2, 10.1, 3.0),
  roadsideBuilding(30, 1, 'shop', 'Rural_StoreSmall_6', 6.1, 10.8, 3.0),
  roadsideBuilding(46, 1, 'house', 'Rural_WoodenBuilding_1', 8.4, 6.9, 4.1),
  roadsideBuilding(65, -1, 'house', 'Rural_HouseOld_1', 5.2, 5.9, 3.6),
  roadsideBuilding(80, -1, 'shop', 'Rural_Diner_2', 8.0, 4.7, 2.9),
];

const westernForestBuildings: readonly BuildingDef[] = [
  { x: -232, z: -49, w: 5.4, h: 3.3, d: 5.9, rotY: 1.05, kind: 'cabin', model: 'Rural_WoodenBuilding_2' },
  { x: -236, z: -70, w: 1.0, h: 0.94, d: 2.75, rotY: 1.25, kind: 'trailer', model: 'Rural_TrailerH_1' },
  { x: -208, z: -124, w: 1.7, h: 0.86, d: 2.88, rotY: Math.PI, kind: 'trailer', model: 'Rural_UnmobileHome_1' },
  { x: -223, z: -151, w: 5.2, h: 3.6, d: 5.9, rotY: -0.25, kind: 'cabin', model: 'Rural_HouseOld_1' },
];

export const COMPOUND_BUILDINGS: readonly BuildingDef[] = [
  ...roadsideBuildings,
  ...westernForestBuildings,
  ...westernForestBuildings.map((b) => ({ ...b, x: -b.x, z: -b.z, rotY: b.rotY + Math.PI })),
];

const westernForestTrails: readonly DirtSegment[] = [
  [-202, -6, -214, -28, 1.35],
  [-214, -28, -224, -48, 1.35],
  [-224, -48, -227, -70, 1.35],
  [-227, -70, -231, -76, 1.35],
  [-158, -112, -181, -120, 1.35],
  [-181, -120, -203, -132, 1.35],
  [-203, -132, -224, -143, 1.35],
];

const westernForestDriveways: readonly DirtSegment[] = [
  [-224, -48, -229.4, -47.5, 1.15],
  [-227, -70, -234.7, -69.57, 1.15],
  [-203, -132, -208, -125.44, 1.15],
  [-224, -143, -224.4, -148.2, 1.15],
];

// Point-symmetric curved dirt road network preventing base-to-point direct sightlines
export const DIRT_SEGMENTS: readonly DirtSegment[] = [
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
  ...westernForestTrails,
  ...westernForestTrails.map(([ax, az, bx, bz, width]): DirtSegment => [-ax, -az, -bx, -bz, width]),
  ...westernForestDriveways,
  ...westernForestDriveways.map(([ax, az, bx, bz, width]): DirtSegment => [-ax, -az, -bx, -bz, width]),
  ...roadsideBuildings.map(({ x, z, d, rotY, w }): DirtSegment => [
    getRoadCenterX(z) + Math.sign(x - getRoadCenterX(z)) * (ROAD_HALF_WIDTH - 0.4), z,
    x + Math.sin(rotY) * d * 0.5, z + Math.cos(rotY) * d * 0.5,
    Math.min(3.4, w * 0.45),
  ]),
];

export const FARMLAND_RECTS = {
  northFarm: { minX: -120, maxX: 60, minZ: -245, maxZ: -102 },
  southField: { minX: -60, maxX: 120, minZ: 102, maxZ: 245 },
  westStubble: { minX: -158, maxX: -62, minZ: -112, maxZ: -38 },
  eastStubble: { minX: 62, maxX: 158, minZ: 38, maxZ: 112 },
} as const;

export function getRoadCenterX(z: number): number {
  return ROAD_CURVE.broadAmplitude * Math.sin(z * ROAD_CURVE.broadFrequency)
    + ROAD_CURVE.shortAmplitude * Math.sin(z * ROAD_CURVE.shortFrequency);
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

const TRAIL_QUERY_RADIUS = DIRT_HALF_WIDTH + 2.4;
const TRAIL_CELL_SIZE = 16;
const TRAIL_GRID_STRIDE = Math.ceil(MAP_HALF * 2 / TRAIL_CELL_SIZE);
const trailCells: DirtSegment[][] = Array.from({ length: TRAIL_GRID_STRIDE ** 2 }, () => []);
for (const segment of DIRT_SEGMENTS) {
  const [ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH] = segment;
  // Distances are adjusted by the trail width. The expanded bounds cover every
  // segment that could fall below any of the terrain or foliage cutoffs.
  const reach = TRAIL_QUERY_RADIUS + halfWidth - DIRT_HALF_WIDTH;
  const minX = Math.max(0, Math.floor((Math.min(ax, bx) - reach + MAP_HALF) / TRAIL_CELL_SIZE));
  const maxX = Math.min(TRAIL_GRID_STRIDE - 1, Math.floor((Math.max(ax, bx) + reach + MAP_HALF) / TRAIL_CELL_SIZE));
  const minZ = Math.max(0, Math.floor((Math.min(az, bz) - reach + MAP_HALF) / TRAIL_CELL_SIZE));
  const maxZ = Math.min(TRAIL_GRID_STRIDE - 1, Math.floor((Math.max(az, bz) + reach + MAP_HALF) / TRAIL_CELL_SIZE));
  for (let iz = minZ; iz <= maxZ; iz++) {
    for (let ix = minX; ix <= maxX; ix++) {
      trailCells[iz * TRAIL_GRID_STRIDE + ix].push(segment);
    }
  }
}

export function getDirtTrailDistance(x: number, z: number, cutoff = Infinity): number {
  const ix = Math.floor((x + MAP_HALF) / TRAIL_CELL_SIZE);
  const iz = Math.floor((z + MAP_HALF) / TRAIL_CELL_SIZE);
  const segments = cutoff <= TRAIL_QUERY_RADIUS
    && ix >= 0 && ix < TRAIL_GRID_STRIDE && iz >= 0 && iz < TRAIL_GRID_STRIDE
    ? trailCells[iz * TRAIL_GRID_STRIDE + ix]
    : DIRT_SEGMENTS;
  let minD = Infinity;
  for (const [ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH] of segments) {
    const d = distToSegment(x, z, ax, az, bx, bz) + DIRT_HALF_WIDTH - halfWidth;
    if (d < minD) minD = d;
  }
  return minD < cutoff ? minD : Infinity;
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

export function getZoneBiome(
  x: number,
  z: number,
  roadDist = Math.abs(x - getRoadCenterX(z)),
  dirtDist = getDirtTrailDistance(x, z, TRAIL_QUERY_RADIUS),
): ZoneBiome {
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

function getBaseTerrainHeight(x: number, z: number): number {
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
  h = lerp(h, 1.85 + Math.cos(x * 0.02) * 0.35, northFarmFactor * 0.78);
  const southFarmFactor = smoothstep(75, 115, z) * (1 - smoothstep(75, 130, Math.abs(x)));
  h = lerp(h, 1.85 + Math.cos(x * 0.02) * 0.35, southFarmFactor * 0.78);

  // Flatten Central Crossroads village pad gently
  const centerDist = Math.hypot(x, z);
  if (centerDist < 38) {
    const b = 1 - smoothstep(20, 38, centerDist);
    h = lerp(h, 2.75, b * 0.92);
  }

  // Flatten capture pads gently so flags/tanks sit cleanly
  for (const zone of CAPTURE_ZONES) {
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (d < zone.radius + 12) {
      const targetH = zone.id === 'A' || zone.id === 'D' ? 1.95 : 3.45;
      const b = 1 - smoothstep(zone.radius * 0.75, zone.radius + 12, d);
      h = lerp(h, targetH, b * 0.88);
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
      h = lerp(h, 2.7, b);
    }
  }

  return h;
}

function highwayHeight(z: number): number {
  return 2.0 + Math.cos(z * 0.014) * 0.95;
}

function gradeHighway(x: number, z: number, ground: number): number {
  const offset = Math.abs(x - getRoadCenterX(z));
  const blend = 1 - smoothstep(ROAD_HALF_WIDTH + 1.25, ROAD_HALF_WIDTH + 12, offset);
  return lerp(ground, highwayHeight(z), blend);
}

const BUILDING_PADS = COMPOUND_BUILDINGS.map((b, i) => {
  let y = highwayHeight(b.z);
  if (i >= roadsideBuildings.length) {
    const [x, z] = westernForestDriveways[(i - roadsideBuildings.length) % westernForestDriveways.length];
    const mirror = b.x < 0 ? 1 : -1;
    y = getBaseTerrainHeight(x * mirror, z * mirror);
  }
  return { ...b, y, cos: Math.cos(b.rotY), sin: Math.sin(b.rotY) };
});

export function isInsideBuilding(x: number, z: number, margin = 0.75): boolean {
  return BUILDING_PADS.some((b) => {
    const dx = x - b.x;
    const dz = z - b.z;
    return Math.abs(dx * b.cos - dz * b.sin) < b.w * 0.5 + margin
      && Math.abs(dx * b.sin + dz * b.cos) < b.d * 0.5 + margin;
  });
}

function gradeBuildingPads(x: number, z: number, ground: number): number {
  let y = ground;
  for (const b of BUILDING_PADS) {
    const dx = x - b.x;
    const dz = z - b.z;
    if (Math.abs(dx) > b.w + b.d + 4 || Math.abs(dz) > b.w + b.d + 4) continue;
    const outside = Math.max(
      Math.abs(dx * b.cos - dz * b.sin) - b.w * 0.5,
      Math.abs(dx * b.sin + dz * b.cos) - b.d * 0.5,
    );
    if (outside < 4) y = lerp(y, b.y, 1 - smoothstep(0.9, 4, outside));
  }
  return y;
}

function roadAnchorHeight(x: number, z: number): number {
  return gradeHighway(x, z, gradeBuildingPads(x, z, getBaseTerrainHeight(x, z)));
}

const DIRT_GRADES = DIRT_SEGMENTS.map(([ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH], i) => {
  const dx = bx - ax;
  const dz = bz - az;
  const apron = roadsideBuildings[i - (DIRT_SEGMENTS.length - roadsideBuildings.length)];
  const ay = apron ? highwayHeight(apron.z) : roadAnchorHeight(ax, az);
  const by = apron ? ay : roadAnchorHeight(bx, bz);
  const outer = halfWidth + 5.5;
  return {
    ax, az, dx, dz, ay, by, halfWidth, outer, invLengthSq: 1 / (dx * dx + dz * dz),
    minX: Math.min(ax, bx) - outer, maxX: Math.max(ax, bx) + outer,
    minZ: Math.min(az, bz) - outer, maxZ: Math.max(az, bz) + outer,
  };
});

function getGradedTerrainHeight(x: number, z: number): number {
  let roadHeight = 0;
  let totalWeight = 0;
  let roadBlend = 0;
  for (const road of DIRT_GRADES) {
    if (x < road.minX || x > road.maxX || z < road.minZ || z > road.maxZ) continue;
    const t = Math.max(0, Math.min(1, ((x - road.ax) * road.dx + (z - road.az) * road.dz) * road.invLengthSq));
    const distance = Math.hypot(x - road.ax - t * road.dx, z - road.az - t * road.dz);
    const blend = 1 - smoothstep(road.halfWidth + 1.25, road.outer, distance);
    const weight = blend / (distance * distance + 0.5);
    roadHeight += lerp(road.ay, road.by, t) * weight;
    totalWeight += weight;
    roadBlend = Math.max(roadBlend, blend);
  }

  const ground = getBaseTerrainHeight(x, z);
  const graded = totalWeight > 0 ? lerp(ground, roadHeight / totalWeight, roadBlend) : ground;
  return gradeHighway(x, z, gradeBuildingPads(x, z, graded));
}

const TERRAIN_ROW = TERRAIN_SEGMENTS + 1;
const TERRAIN_STEP = MAP_HALF * 2 / TERRAIN_SEGMENTS;
const TERRAIN_HEIGHTS = new Float32Array(TERRAIN_ROW * TERRAIN_ROW);
for (let iz = 0; iz < TERRAIN_ROW; iz++) {
  for (let ix = 0; ix < TERRAIN_ROW; ix++) {
    TERRAIN_HEIGHTS[iz * TERRAIN_ROW + ix] = getGradedTerrainHeight(ix * TERRAIN_STEP - MAP_HALF, iz * TERRAIN_STEP - MAP_HALF);
  }
}
const BASE_TERRAIN_HEIGHTS = new Float32Array(TERRAIN_HEIGHTS);

export interface CraterShapeParams {
  radius: number;
  depth: number;
  rimHeight: number;
  yaw: number;
  stretchX: number;
  stretchZ: number;
  p1: number;
  p2: number;
  p3: number;
  a1: number;
  a2: number;
  a3: number;
}

export interface CraterPatchBounds {
  minIx: number;
  maxIx: number;
  minIz: number;
  maxIz: number;
}

export function evalCraterRadiusScale(theta: number, s: CraterShapeParams): number {
  const lobe = 1
    + s.a1 * Math.sin(2 * theta + s.p1)
    + s.a2 * Math.sin(3 * theta + s.p2)
    + s.a3 * Math.sin(5 * theta + s.p3);
  return Math.max(0.65, lobe);
}

export function carveTerrainCrater(cx: number, cz: number, shape: CraterShapeParams): CraterPatchBounds | null {
  if (isInsideBuilding(cx, cz, 2.5) || isInFactionSafezone(cx, cz, 'soviet') || isInFactionSafezone(cx, cz, 'germany')) {
    return null;
  }
  for (const crate of AMMO_CRATES) {
    if (Math.hypot(cx - crate.x, cz - crate.z) < 3.0) return null;
  }
  const outerPad = shape.radius * Math.max(shape.stretchX, shape.stretchZ) * 1.45 + TERRAIN_STEP;
  const minIx = Math.max(1, Math.floor((cx - outerPad + MAP_HALF) / TERRAIN_STEP));
  const maxIx = Math.min(TERRAIN_SEGMENTS - 1, Math.ceil((cx + outerPad + MAP_HALF) / TERRAIN_STEP));
  const minIz = Math.max(1, Math.floor((cz - outerPad + MAP_HALF) / TERRAIN_STEP));
  const maxIz = Math.min(TERRAIN_SEGMENTS - 1, Math.ceil((cz + outerPad + MAP_HALF) / TERRAIN_STEP));
  if (minIx > maxIx || minIz > maxIz) return null;

  const cosY = Math.cos(-shape.yaw);
  const sinY = Math.sin(-shape.yaw);
  const invSX = 1 / shape.stretchX;
  const invSZ = 1 / shape.stretchZ;

  for (let iz = minIz; iz <= maxIz; iz++) {
    const wz = iz * TERRAIN_STEP - MAP_HALF;
    const dz = wz - cz;
    for (let ix = minIx; ix <= maxIx; ix++) {
      const wx = ix * TERRAIN_STEP - MAP_HALF;
      const dx = wx - cx;
      const lx = (dx * cosY - dz * sinY) * invSX;
      const lz = (dx * sinY + dz * cosY) * invSZ;
      const dist = Math.hypot(lx, lz);
      const theta = Math.atan2(lz, lx);
      const effR = shape.radius * evalCraterRadiusScale(theta, shape);
      const norm = dist / effR;
      if (norm >= 1.25) continue;

      let delta = 0;
      if (norm < 0.78) {
        // Concave bowl deep enough for infantry to duck/prone inside for real cover
        const t = norm / 0.78;
        const bowl = Math.cos(t * Math.PI * 0.5);
        delta = -shape.depth * Math.pow(bowl, 1.35);
      } else {
        // Raised blasted-earth rim around the outer edge
        const t = (norm - 0.78) / (1.25 - 0.78);
        delta = shape.rimHeight * Math.sin(t * Math.PI);
      }

      const idx = iz * TERRAIN_ROW + ix;
      const baseH = BASE_TERRAIN_HEIGHTS[idx];
      const curH = TERRAIN_HEIGHTS[idx];
      // Never let a nearby crater's raised rim fill in an already-excavated crater pit
      if (delta > 0 && curH < baseH - 0.04) continue;
      const nextH = curH + delta;
      TERRAIN_HEIGHTS[idx] = Math.max(baseH - 1.15, Math.min(baseH + 0.35, nextH));
    }
  }
  return { minIx, maxIx, minIz, maxIz };
}

export function resetTerrainHeights(): void {
  TERRAIN_HEIGHTS.set(BASE_TERRAIN_HEIGHTS);
}

export function getTerrainHeightGrid(): Float32Array {
  return TERRAIN_HEIGHTS;
}

export function getCraterDepthAt(x: number, z: number): number {
  if (Math.abs(x) > MAP_HALF || Math.abs(z) > MAP_HALF) return 0;
  const ix = Math.max(0, Math.min(TERRAIN_SEGMENTS, Math.round((x + MAP_HALF) / TERRAIN_STEP)));
  const iz = Math.max(0, Math.min(TERRAIN_SEGMENTS, Math.round((z + MAP_HALF) / TERRAIN_STEP)));
  const idx = iz * TERRAIN_ROW + ix;
  return Math.max(0, BASE_TERRAIN_HEIGHTS[idx] - TERRAIN_HEIGHTS[idx]);
}

// Physics uses the same triangle heights and diagonal as the rendered terrain grid.
export function getTerrainHeight(x: number, z: number): number {
  if (Math.abs(x) > MAP_HALF || Math.abs(z) > MAP_HALF) return getGradedTerrainHeight(x, z);
  const gx = (x + MAP_HALF) / TERRAIN_STEP;
  const gz = (z + MAP_HALF) / TERRAIN_STEP;
  const ix = Math.min(TERRAIN_SEGMENTS - 1, Math.floor(gx));
  const iz = Math.min(TERRAIN_SEGMENTS - 1, Math.floor(gz));
  const fx = gx - ix;
  const fz = gz - iz;
  const a = iz * TERRAIN_ROW + ix;
  const right = TERRAIN_HEIGHTS[a + 1];
  const below = TERRAIN_HEIGHTS[a + TERRAIN_ROW];
  if (fx + fz <= 1) return (1 - fx - fz) * TERRAIN_HEIGHTS[a] + fx * right + fz * below;
  return (fx + fz - 1) * TERRAIN_HEIGHTS[a + TERRAIN_ROW + 1] + (1 - fz) * right + (1 - fx) * below;
}

export function getCompoundBuildingColliders(): ObstacleCollider[] {
  const colliders: ObstacleCollider[] = [];
  for (const { x, z, w, d, h, cos, sin } of BUILDING_PADS) {
    const radius = Math.min(w, d) * 0.48;
    const nx = Math.max(2, Math.ceil(w / (radius * 1.45)));
    const nz = Math.max(2, Math.ceil(d / (radius * 1.45)));
    for (let ix = 0; ix < nx; ix++) {
      const lx = (ix / (nx - 1) - 0.5) * (w - 2 * radius);
      for (let iz = 0; iz < nz; iz++) {
        const lz = (iz / (nz - 1) - 0.5) * (d - 2 * radius);
        colliders.push({ x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos, radius, height: h });
      }
    }
  }
  return colliders;
}

export function getTerrainNormal<T extends { set(x: number, y: number, z: number): T; normalize(): T }>(
  x: number,
  z: number,
  out: T,
): T {
  const eps = 0.55;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
}
