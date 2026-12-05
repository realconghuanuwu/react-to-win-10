import { SpatialGrid } from './spatialGrid';
import { getWheatPlotInfo, linearTerrainColor } from './terrainSurface';
import {
  BASE_GATE_X, BASE_SAFEZONES, CAPTURE_ZONES, DIRT_HALF_WIDTH, DIRT_SEGMENTS, FARMLAND_RECTS,
  MAP_HALF, ROAD_HALF_WIDTH, getDirtTrailDistance, getRoadCenterX, getTerrainHeight,
  getZoneBiome, isFarmland, isInFactionSafezone, isInsideBuilding, isWestStubbleField,
  type ObstacleCollider,
} from './worldMap';

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return {
    next() {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    },
    get state() { return s; },
  };
}

function isClearZone(x: number, z: number): boolean {
  if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 3.4) return true;
  if (getDirtTrailDistance(x, z, DIRT_HALF_WIDTH + 2.4) < DIRT_HALF_WIDTH + 2.4) return true;
  if (isFarmland(x, z) || isWestStubbleField(x, z)) return true;
  for (const zone of CAPTURE_ZONES) {
    if (Math.hypot(x - zone.x, z - zone.z) < zone.radius + 3.5) return true;
  }
  for (const faction of ['soviet', 'germany'] as const) {
    const sz = BASE_SAFEZONES[faction];
    if (x >= sz.minX - 6 && x <= sz.maxX + 10 && z >= sz.minZ - 6 && z <= sz.maxZ + 6) return true;
    const s = faction === 'soviet' ? -1 : 1;
    if (Math.hypot(x - BASE_GATE_X * s, z) < 16) return true;
  }
  if (isInsideBuilding(x, z, 2.2)) return true;
  return false;
}

// Keep the original placement indices and seeded scales in sync with the server.
const TREE_SPECIES_SCALE = [0.95, 0.85, 0.85, 0.72, 1.0, 0.95] as const;
export function createUtilityPoleLayout() {
  const poles: Array<{ x: number; z: number; yaw: number }> = [];

  // Poles along right shoulder of central highway
  for (let z = -MAP_HALF + 14; z <= MAP_HALF - 14; z += 22) {
    const cx = getRoadCenterX(z);
    const dx = getRoadCenterX(z + 1) - cx;
    const yaw = Math.atan2(dx, 1);
    poles.push({ x: cx + ROAD_HALF_WIDTH + 1.35, z, yaw });
  }

  // Poles along main B/C/central dirt tracks
  const poleSegments = [
    DIRT_SEGMENTS[0], DIRT_SEGMENTS[1], DIRT_SEGMENTS[2], DIRT_SEGMENTS[3],
    DIRT_SEGMENTS[10], DIRT_SEGMENTS[11], DIRT_SEGMENTS[15], DIRT_SEGMENTS[16],
    DIRT_SEGMENTS[25], DIRT_SEGMENTS[26],
  ].filter(Boolean);
  for (const [ax, az, bx, bz] of poleSegments) {
    const len = Math.hypot(bx - ax, bz - az);
    const count = Math.floor(len / 24);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const nx = -dz;
    const nz = dx;
    const yaw = Math.atan2(dx, dz);
    for (let i = 1; i < count; i++) {
      const t = i / count;
      const px = ax + (bx - ax) * t + nx * (DIRT_HALF_WIDTH + 1.15);
      const pz = az + (bz - az) * t + nz * (DIRT_HALF_WIDTH + 1.15);
      if (Math.abs(px - getRoadCenterX(pz)) < ROAD_HALF_WIDTH + 2.5) continue;
      poles.push({ x: px, z: pz, yaw });
    }
  }

  return poles;
}

interface NaturePlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  kind: number;
}

export function createNatureLayout() {
  const generator = seededRandom(481516);
  const rand = generator.next;
  const trees: NaturePlacement[] = [];
  const bushes: NaturePlacement[] = [];
  const rocks: Array<NaturePlacement & ObstacleCollider> = [];
  const addTree = (x: number, z: number, scale: number, rotY: number, kind: number) => {
    trees.push({ x, z, scale, rotY, kind });
  };

  // 1. Windbreak treelines along central highway & dirt roads (2x denser Birch + Deciduous)
  for (let z = -MAP_HALF + 10; z <= MAP_HALF - 10; z += 2.4) {
    const cx = getRoadCenterX(z);
    for (const side of [-1, 1]) {
      if (rand() > 0.78) continue;
      const x = cx + side * (ROAD_HALF_WIDTH + 3.6 + rand() * 4.5);
      if (isClearZone(x, z)) continue;
      const kind = rand() < 0.45 ? (rand() < 0.5 ? 4 : 5) : Math.floor(rand() * 4);
      const scale = TREE_SPECIES_SCALE[kind] * (0.85 + rand() * 0.32);
      addTree(x, z, scale, rand() * Math.PI * 2, kind);
    }
  }
  for (const [ax, az, bx, bz] of DIRT_SEGMENTS) {
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.floor(len / 2.2);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const nx = -dz;
    const nz = dx;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      for (const side of [-1, 1]) {
        if (rand() > 0.74) continue;
        const x = ax + (bx - ax) * t + nx * side * (DIRT_HALF_WIDTH + 2.8 + rand() * 3.6);
        const z = az + (bz - az) * t + nz * side * (DIRT_HALF_WIDTH + 2.8 + rand() * 3.6);
        if (isClearZone(x, z)) continue;
        const kind = rand() < 0.48 ? (rand() < 0.5 ? 4 : 5) : Math.floor(rand() * 4);
        const scale = TREE_SPECIES_SCALE[kind] * (0.85 + rand() * 0.32);
        addTree(x, z, scale, rand() * Math.PI * 2, kind);
      }
    }
  }

  // 2. Dense wooded rolling hills & outer forest belts (keeping open sightlines in clear zones)
  for (let i = 0; i < 34000; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    const edgeBias = Math.max(Math.abs(x), Math.abs(z)) / MAP_HALF;
    const groveNoise = 0.52 + 0.48 * Math.sin(x * 0.028 + 0.4) * Math.cos(z * 0.028 - 0.3);
    const density = edgeBias > 0.54 ? 0.80 * groveNoise : 0.30 * groveNoise;
    if (rand() > density) continue;
    const kind = Math.floor(rand() * 6);
    const scale = TREE_SPECIES_SCALE[kind] * (0.85 + rand() * 0.34);
    addTree(x, z, scale, rand() * Math.PI * 2, kind);
  }

  // 3. Waist-to-hull-height scrub bushes along treelines & forest floor (also knockable)
  for (let i = 0; i < 4200; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    const scale = 0.38 + rand() * 0.26;
    bushes.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
  }

  // 4. Individual scattered rocks + boulder cover clusters for hull-down tank hiding
  for (let i = 0; i < 1100; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 5);
    const z = (rand() * 2 - 1) * (MAP_HALF - 5);
    if (isClearZone(x, z)) continue;
    if (getTerrainHeight(x, z) < 2.2 && rand() > 0.4) continue;
    const scale = 0.28 + rand() * 0.34;
    rocks.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3), radius: 0.50 * scale, height: 0.82 * scale });
  }

  for (let c = 0; c < 240; c++) {
    const cx = (rand() * 2 - 1) * (MAP_HALF - 8);
    const cz = (rand() * 2 - 1) * (MAP_HALF - 8);
    if (isClearZone(cx, cz)) continue;
    const count = 4 + Math.floor(rand() * 2); // 4-5 boulders per cover cluster
    for (let j = 0; j < count; j++) {
      const ang = (j / count) * Math.PI * 2 + rand() * 0.7;
      const dist = j === 0 ? rand() * 0.45 : 0.65 + rand() * 1.1;
      const rx = cx + Math.cos(ang) * dist;
      const rz = cz + Math.sin(ang) * dist;
      if (isClearZone(rx, rz)) continue;
      const scale = j < 2 ? 0.52 + rand() * 0.30 : 0.30 + rand() * 0.28;
      rocks.push({ x: rx, z: rz, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3), radius: 0.52 * scale, height: 0.85 * scale });
    }
  }

  return { trees, bushes, rocks, groundCoverSeed: generator.state };
}

export const GROUND_COVER_CHUNKS = 10;
export const GROUND_COVER_CHUNK_SIZE = MAP_HALF * 2 / GROUND_COVER_CHUNKS;
// Keep grass biome multipliers bright so vertexColor controls exact root-to-tip shading without crushing roots to black
export const GROUND_COVER_TINTS = ['#f2f7e4', '#cde0aa', '#f5e5a8', '#ebd288', '#e0be70'];

export interface GroundCoverItem {
  x: number;
  z: number;
  sx: number;
  sy: number;
  rotY: number;
  tint: number;
}

export function createGroundCover({ groundCoverSeed, rocks }: ReturnType<typeof createNatureLayout>) {
  const { next: rand } = seededRandom(groundCoverSeed);
  const grassBuckets: GroundCoverItem[][] = Array.from({ length: GROUND_COVER_CHUNKS * GROUND_COVER_CHUNKS }, () => []);
  const wheatBuckets: GroundCoverItem[][] = Array.from({ length: GROUND_COVER_CHUNKS * GROUND_COVER_CHUNKS }, () => []);

  const WHEAT_ROW_SPACING = 0.56;

  const rockGrid = new SpatialGrid<(typeof rocks)[number]>(6);
  for (let i = 0; i < rocks.length; i++) {
    rockGrid.insert(rocks[i]);
  }
  const rockQueryOut: Array<(typeof rocks)[number]> = [];

  const isNearRock = (x: number, z: number) => {
    rockGrid.queryRadius(x, z, 0.6, rockQueryOut);
    for (let i = 0; i < rockQueryOut.length; i++) {
      const r = rockQueryOut[i];
      const rad = 0.55 * r.scale;
      const dx = x - r.x;
      const dz = z - r.z;
      if (dx * dx + dz * dz < rad * rad) return true;
    }
    return false;
  };

  // Jittered grid for grass coverage across all non-road / non-building / non-wheat land
  const GRASS_STEP = 0.80;
  const grassSpan = MAP_HALF - 2;
  for (let gx = -grassSpan; gx <= grassSpan; gx += GRASS_STEP) {
    for (let gz = -grassSpan; gz <= grassSpan; gz += GRASS_STEP) {
      const x = gx + (rand() - 0.5) * GRASS_STEP * 0.94;
      const z = gz + (rand() - 0.5) * GRASS_STEP * 0.94;
      const roadDist = Math.abs(x - getRoadCenterX(z));
      if (roadDist < ROAD_HALF_WIDTH + 0.45) continue;
      const dirtDist = getDirtTrailDistance(x, z, DIRT_HALF_WIDTH + 2.4);
      if (dirtDist < DIRT_HALF_WIDTH - 0.15) continue;
      if (isInsideBuilding(x, z)) continue;
      if (isNearRock(x, z)) continue;
      if (isInFactionSafezone(x, z, 'soviet') || isInFactionSafezone(x, z, 'germany')) continue;

      const biome = getZoneBiome(x, z, roadDist, dirtDist);
      if (biome === 'farmland') continue;

      const cxIdx = Math.min(GROUND_COVER_CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / GROUND_COVER_CHUNK_SIZE)));
      const czIdx = Math.min(GROUND_COVER_CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / GROUND_COVER_CHUNK_SIZE)));
      grassBuckets[czIdx * GROUND_COVER_CHUNKS + cxIdx].push({
        x,
        z,
        sx: 1.48 + rand() * 0.44,
        sy: 0.92 + rand() * 0.42,
        rotY: rand() * Math.PI * 2,
        tint: biome === 'forest' ? 1 : 0,
      });
    }
  }

  // Preserve the seeded random sequence used to place the wheat below.
  for (let b = 0; b < grassBuckets.length; b++) {
    const bucket = grassBuckets[b];
    for (let i = bucket.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = bucket[i];
      bucket[i] = bucket[j];
      bucket[j] = tmp;
    }
  }

  // Dense deterministic furrow-rowed wheat plots in farmland & stubble regions
  const WHEAT_ALONG_STEP = 0.62;
  const farmRegions = [
    { rect: FARMLAND_RECTS.northFarm, isStubble: false },
    { rect: FARMLAND_RECTS.southField, isStubble: false },
    { rect: FARMLAND_RECTS.westStubble, isStubble: true },
    { rect: FARMLAND_RECTS.eastStubble, isStubble: true },
  ];
  for (const { rect, isStubble } of farmRegions) {
    for (let gx = rect.minX; gx <= rect.maxX; gx += WHEAT_ROW_SPACING) {
      for (let gz = rect.minZ; gz <= rect.maxZ; gz += WHEAT_ALONG_STEP) {
        const x = gx + (rand() - 0.5) * 0.14;
        const z = gz + (rand() - 0.5) * 0.18;
        if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.5) continue;
        if (getDirtTrailDistance(x, z, DIRT_HALF_WIDTH - 0.1) < DIRT_HALF_WIDTH - 0.1) continue;
        if (isInsideBuilding(x, z)) continue;
        if (isNearRock(x, z)) continue;

        const plot = getWheatPlotInfo(x, z);
        if (plot.inBorder) continue;

        // Per-plot height variation: 0.6m - 1.5m in-game scale (0.58 - 1.15 world scale)
        const plotHeightBoost = plot.shadeIdx === 0 ? 1.02 : plot.shadeIdx === 1 ? 0.88 : 0.74;
        const baseSy = isStubble ? 0.52 + rand() * 0.24 : plotHeightBoost * (0.80 + rand() * 0.34);

        const cxIdx = Math.min(GROUND_COVER_CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / GROUND_COVER_CHUNK_SIZE)));
        const czIdx = Math.min(GROUND_COVER_CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / GROUND_COVER_CHUNK_SIZE)));
        wheatBuckets[czIdx * GROUND_COVER_CHUNKS + cxIdx].push({
          x,
          z,
          sx: 1.02 + rand() * 0.30,
          sy: baseSy,
          rotY: rand() * Math.PI * 2,
          tint: 2 + plot.shadeIdx,
        });
      }
    }
  }

  return { grassBuckets, wheatBuckets };
}

export interface FoliageShape {
  positions: Float32Array;
  normals?: Float32Array;
  colors: Float32Array;
  indices: number[];
}

export function grassShape(bladesPerTuft: number, bladeWidth: number): FoliageShape {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Root matches terrain #4b5930 with subtle AO; tips brighten to lush SkinnedGrass / BotW sunlit greens
  const rootCol = linearTerrainColor('#3e4e24');
  const tipFresh = linearTerrainColor('#82ab3c');
  const tipWarm = linearTerrainColor('#9cc24c');
  const tipLush = linearTerrainColor('#719934');
  let vertOffset = 0;

  for (let t = 0; t < bladesPerTuft; t++) {
    // Interlocking 0.78u-diameter tuft so neighboring clumps weave into a continuous lawn without bare gaps
    const radius = 0.02 + Math.sqrt((t + 0.5) / bladesPerTuft) * 0.38;
    const posAng = t * 2.399963;
    const ox = Math.cos(posAng) * radius;
    const oz = Math.sin(posAng) * radius;
    const hScale = 0.78 + ((t * 37) % 11) * 0.042;

    // Varied blade orientation + slight natural outward splay
    const ang = posAng + ((t * 7) % 9 - 4) * 0.34;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const w0 = 0.022 * bladeWidth;
    const h2 = 0.285 * hScale;
    const lean = 0.052 + (t % 5) * 0.015;
    const leanX = cos * lean;
    const leanZ = sin * lean;

    const tipCol = t % 4 === 0 ? tipWarm : (t % 3 === 0 ? tipLush : tipFresh);

    const base = vertOffset;
    vertOffset += 3;
    positions.push(ox - sin * w0, 0, oz + cos * w0);
    positions.push(ox + sin * w0, 0, oz - cos * w0);
    positions.push(ox + leanX, h2, oz + leanZ);

    // Soft dome upward normals: zero harsh black backfaces, subtle 3D shading between differently tilted blades
    const bnx = ox * 0.55;
    const bnz = oz * 0.55;
    const bLen = Math.hypot(bnx, 1, bnz);
    const tnx = ox * 0.75 + leanX * 1.6;
    const tnz = oz * 0.75 + leanZ * 1.6;
    const tLen = Math.hypot(tnx, 1, tnz);
    normals.push(
      bnx / bLen, 1 / bLen, bnz / bLen,
      bnx / bLen, 1 / bLen, bnz / bLen,
      tnx / tLen, 1 / tLen, tnz / tLen,
    );

    colors.push(
      rootCol.r, rootCol.g, rootCol.b,
      rootCol.r, rootCol.g, rootCol.b,
      tipCol.r, tipCol.g, tipCol.b,
    );

    indices.push(base, base + 1, base + 2);
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    indices,
  };
}

export function wheatShape(stalksPerClump: number, stalkWidth: number): FoliageShape {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const stemRootCol = linearTerrainColor('#8c6f30');
  const stemTopCol = linearTerrainColor('#c8a852');
  const earBaseCol = linearTerrainColor('#e2c46a');
  const earTipCol = linearTerrainColor('#f7e6a0');
  let vertOffset = 0;

  for (let t = 0; t < stalksPerClump; t++) {
    const radius = 0.02 + Math.sqrt((t + 0.5) / stalksPerClump) * 0.25;
    const posAng = t * 2.399963;
    const ox = Math.cos(posAng) * radius;
    const oz = Math.sin(posAng) * radius;
    const hScale = 0.80 + ((t * 37) % 10) * 0.038;

    const ang = t * 1.47;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const stemW = 0.011 * stalkWidth;
    const stemH = 0.30 * hScale;
    const earH = 0.165 * hScale;
    const earMidY = stemH + earH * 0.48;
    const earTopY = stemH + earH;
    const lean = 0.036 + (t % 3) * 0.016;
    const stemTopX = ox + cos * lean * 0.45;
    const stemTopZ = oz + sin * lean * 0.45;
    const earMidX = ox + cos * lean * 0.85;
    const earMidZ = oz + sin * lean * 0.85;
    const earTopX = ox + cos * lean * 1.15;
    const earTopZ = oz + sin * lean * 1.15;

    // Tapered stem (triangle)
    const sBase = vertOffset;
    vertOffset += 3;
    positions.push(ox - sin * stemW, 0, oz + cos * stemW);
    positions.push(ox + sin * stemW, 0, oz - cos * stemW);
    positions.push(stemTopX, stemH, stemTopZ);
    colors.push(
      stemRootCol.r, stemRootCol.g, stemRootCol.b,
      stemRootCol.r, stemRootCol.g, stemRootCol.b,
      stemTopCol.r, stemTopCol.g, stemTopCol.b,
    );
    indices.push(sBase, sBase + 1, sBase + 2);

    // Crossed plump wheat ear (2 orthogonal diamond blades so head reads 3D from all angles)
    const earW = 0.026 * stalkWidth;
    for (let plane = 0; plane < 2; plane++) {
      const pCos = plane === 0 ? cos : -sin;
      const pSin = plane === 0 ? sin : cos;
      const eBase = vertOffset;
      vertOffset += 4;
      positions.push(stemTopX, stemH * 0.94, stemTopZ);
      positions.push(earMidX - pSin * earW, earMidY, earMidZ + pCos * earW);
      positions.push(earMidX + pSin * earW, earMidY, earMidZ - pCos * earW);
      positions.push(earTopX, earTopY, earTopZ);
      colors.push(
        stemTopCol.r, stemTopCol.g, stemTopCol.b,
        earBaseCol.r, earBaseCol.g, earBaseCol.b,
        earBaseCol.r, earBaseCol.g, earBaseCol.b,
        earTipCol.r, earTipCol.g, earTipCol.b,
      );
      indices.push(eBase, eBase + 1, eBase + 2, eBase + 1, eBase + 3, eBase + 2);
    }
  }

  return { positions: Float32Array.from(positions), colors: Float32Array.from(colors), indices };
}
