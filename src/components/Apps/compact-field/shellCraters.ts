import * as THREE from 'three';
import {
  carveTerrainCrater,
  evalCraterRadiusScale,
  getTerrainHeight,
  getTerrainHeightGrid,
  getTerrainNormal,
  MAP_HALF,
  resetTerrainHeights,
  TERRAIN_SEGMENTS,
  type CraterPatchBounds,
  type CraterShapeParams,
} from './worldMap';

const MAX_CRATERS = 80;
const RADIAL_SEGS = 20;
const TERRAIN_ROW = TERRAIN_SEGMENTS + 1;
const TERRAIN_STEP = (MAP_HALF * 2) / TERRAIN_SEGMENTS;

const PIT_COLOR = new THREE.Color('#120f0c');
const RIM_COLOR = new THREE.Color('#4d3e2c');
const CLOD_COLOR = new THREE.Color('#3f3324');

function randomCraterShape(scale = 1): CraterShapeParams {
  return {
    radius: (2.25 + Math.random() * 0.85) * scale,
    depth: (0.48 + Math.random() * 0.16) * Math.min(1.45, scale),
    rimHeight: (0.14 + Math.random() * 0.06) * Math.min(1.35, scale),
    yaw: Math.random() * Math.PI * 2,
    stretchX: 0.84 + Math.random() * 0.34,
    stretchZ: 0.84 + Math.random() * 0.34,
    p1: Math.random() * Math.PI * 2,
    p2: Math.random() * Math.PI * 2,
    p3: Math.random() * Math.PI * 2,
    a1: 0.08 + Math.random() * 0.12,
    a2: 0.05 + Math.random() * 0.09,
    a3: 0.03 + Math.random() * 0.06,
  };
}

interface ConformingCraterData {
  geo: THREE.BufferGeometry;
  vertexLifts: Float32Array;
  clodStarts: Array<{ startIdx: number; wx: number; wz: number; dy: readonly [number, number, number, number] }>;
}

interface ActiveCrater {
  mesh: THREE.Mesh;
  cx: number;
  cz: number;
  outerR: number;
  vertexLifts: Float32Array;
  clodStarts: ConformingCraterData['clodStarts'];
}

/**
 * Builds a high-detail irregular crater liner + rim clods whose vertices conform directly
 * to the freshly carved terrain heights, giving both real 3D physical depth and crisp jagged edges.
 */
function buildConformingCraterGeometry(cx: number, cz: number, shape: CraterShapeParams, scale = 1): ConformingCraterData {
  const cosY = Math.cos(shape.yaw);
  const sinY = Math.sin(shape.yaw);

  // 5-ring layout from center pit out to outer soil lip so liner hugs steep/deep bowls without bridging
  const ringFrac = [0, 0.28, 0.54, 0.80, 1.06];
  const ringLift = [0.012, 0.014, 0.018, 0.024, 0.005];
  const ringColors = [
    new THREE.Color('#0c0a08'),
    new THREE.Color('#16120e'),
    new THREE.Color('#282018'),
    new THREE.Color('#4b3d2b'),
    new THREE.Color('#5a4e39'),
  ];

  const positions: number[] = [];
  const lifts: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Center vertex (index 0)
  const centerY = getTerrainHeight(cx, cz) + ringLift[0];
  positions.push(cx, centerY, cz);
  lifts.push(ringLift[0]);
  colors.push(ringColors[0].r, ringColors[0].g, ringColors[0].b);

  const angleScales: number[] = [];
  const rimJitter: number[] = [];
  for (let s = 0; s < RADIAL_SEGS; s++) {
    const theta = (s / RADIAL_SEGS) * Math.PI * 2;
    angleScales.push(evalCraterRadiusScale(theta, shape) * (0.94 + Math.random() * 0.12));
    rimJitter.push(0.82 + Math.random() * 0.36);
  }

  for (let ring = 1; ring < ringFrac.length; ring++) {
    const frac = ringFrac[ring];
    const baseLift = ringLift[ring];
    const col = ringColors[ring];
    for (let s = 0; s < RADIAL_SEGS; s++) {
      const theta = (s / RADIAL_SEGS) * Math.PI * 2;
      const r = shape.radius * frac * angleScales[s];
      const lx = Math.cos(theta) * r * shape.stretchX;
      const lz = Math.sin(theta) * r * shape.stretchZ;
      const wx = cx + lx * cosY - lz * sinY;
      const wz = cz + lx * sinY + lz * cosY;
      const lift = ring === 3 ? baseLift * rimJitter[s] : baseLift;
      const wy = getTerrainHeight(wx, wz) + lift;
      positions.push(wx, wy, wz);
      lifts.push(lift);
      const shade = 0.88 + Math.random() * 0.22;
      colors.push(
        Math.min(1, col.r * shade),
        Math.min(1, col.g * shade),
        Math.min(1, col.b * shade),
      );
    }
  }

  // Center fan (ring 0 -> ring 1)
  for (let s = 0; s < RADIAL_SEGS; s++) {
    const next = (s + 1) % RADIAL_SEGS;
    indices.push(0, 1 + next, 1 + s);
  }

  // Quads between consecutive rings
  for (let ring = 1; ring < ringFrac.length - 1; ring++) {
    const startA = 1 + (ring - 1) * RADIAL_SEGS;
    const startB = 1 + ring * RADIAL_SEGS;
    for (let s = 0; s < RADIAL_SEGS; s++) {
      const next = (s + 1) % RADIAL_SEGS;
      const a0 = startA + s;
      const a1 = startA + next;
      const b0 = startB + s;
      const b1 = startB + next;
      indices.push(a0, a1, b1);
      indices.push(a0, b1, b0);
    }
  }

  // Scattered blasted-earth clods perched along the raised rim (scaled by caliber; omitted for tiny rounds)
  const clodStarts: ConformingCraterData['clodStarts'] = [];
  const clodScale = Math.min(1.25, Math.max(0.28, scale));
  const clodCount = scale < 0.28 ? 0 : Math.max(2, Math.round((4 + Math.random() * 3) * clodScale));
  for (let c = 0; c < clodCount; c++) {
    const theta = Math.random() * Math.PI * 2;
    const segIdx = Math.floor((theta / (Math.PI * 2)) * RADIAL_SEGS) % RADIAL_SEGS;
    const r = shape.radius * (0.74 + Math.random() * 0.24) * angleScales[segIdx];
    const lx = Math.cos(theta) * r * shape.stretchX;
    const lz = Math.sin(theta) * r * shape.stretchZ;
    const wx = cx + lx * cosY - lz * sinY;
    const wz = cz + lx * sinY + lz * cosY;
    const wy = getTerrainHeight(wx, wz);
    const cw = (0.10 + Math.random() * 0.12) * clodScale;
    const ch = (0.08 + Math.random() * 0.10) * clodScale;
    const baseIdx = positions.length / 3;
    const dy: [number, number, number, number] = [ch + 0.02, 0.004, 0.004, 0.004];
    clodStarts.push({ startIdx: baseIdx, wx, wz, dy });
    const pts = [
      [wx, wy + dy[0], wz],
      [wx + cw, wy + dy[1], wz + cw * 0.5],
      [wx - cw * 0.9, wy + dy[2], wz + cw * 0.6],
      [wx - cw * 0.1, wy + dy[3], wz - cw],
    ];
    for (let i = 0; i < pts.length; i++) {
      const [px, py, pz] = pts[i];
      positions.push(px, py, pz);
      lifts.push(dy[i]);
      colors.push(CLOD_COLOR.r, CLOD_COLOR.g, CLOD_COLOR.b);
    }
    indices.push(
      baseIdx, baseIdx + 2, baseIdx + 1,
      baseIdx, baseIdx + 3, baseIdx + 2,
      baseIdx, baseIdx + 1, baseIdx + 3,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, vertexLifts: new Float32Array(lifts), clodStarts };
}

function reconformCrater(crater: ActiveCrater, newCx: number, newCz: number, newShape: CraterShapeParams): void {
  const posAttr = crater.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const linerVertexCount = 1 + 4 * RADIAL_SEGS;
  const cosY = Math.cos(-newShape.yaw);
  const sinY = Math.sin(-newShape.yaw);
  const invSX = 1 / newShape.stretchX;
  const invSZ = 1 / newShape.stretchZ;

  const isUnderNewLiner = (wx: number, wz: number): boolean => {
    const dx = wx - newCx;
    const dz = wz - newCz;
    const lx = (dx * cosY - dz * sinY) * invSX;
    const lz = (dx * sinY + dz * cosY) * invSZ;
    const effR = newShape.radius * evalCraterRadiusScale(Math.atan2(lz, lx), newShape);
    return Math.hypot(lx, lz) < effR * 0.94;
  };

  for (let i = 0; i < linerVertexCount; i++) {
    const wx = posAttr.getX(i);
    const wz = posAttr.getZ(i);
    // Only tuck vertices strictly covered by the new crater's liner so the rest of the
    // existing deep crater stays 100% visible while preventing floating or Z-fighting.
    const lift = isUnderNewLiner(wx, wz) ? -0.015 : crater.vertexLifts[i];
    posAttr.setY(i, getTerrainHeight(wx, wz) + lift);
  }

  for (const clod of crater.clodStarts) {
    const insideNew = isUnderNewLiner(clod.wx, clod.wz);
    const baseY = getTerrainHeight(clod.wx, clod.wz);
    for (let k = 0; k < 4; k++) {
      posAttr.setY(clod.startIdx + k, insideNew ? baseY - 0.12 : baseY + clod.dy[k]);
    }
  }

  posAttr.needsUpdate = true;
  crater.mesh.geometry.computeVertexNormals();
}

export function createShellCraters(
  scene: THREE.Scene,
  terrainMesh: THREE.Mesh,
  onCraterCarved?: (cx: number, cz: number, radius: number) => void,
) {
  const group = new THREE.Group();
  group.name = 'Shell craters';
  scene.add(group);

  const terrainGeo = terrainMesh.geometry;
  const posAttr = terrainGeo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = terrainGeo.getAttribute('normal') as THREE.BufferAttribute;
  const colorAttr = terrainGeo.getAttribute('color') as THREE.BufferAttribute;
  const baseColors = new Float32Array(colorAttr.array as Float32Array);

  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const active: ActiveCrater[] = [];
  const tmpNormal = new THREE.Vector3();

  function syncTerrainPatch(bounds: CraterPatchBounds, cx: number, cz: number, shape: CraterShapeParams) {
    const heights = getTerrainHeightGrid();
    const cosY = Math.cos(-shape.yaw);
    const sinY = Math.sin(-shape.yaw);
    const invSX = 1 / shape.stretchX;
    const invSZ = 1 / shape.stretchZ;

    for (let iz = bounds.minIz; iz <= bounds.maxIz; iz++) {
      const wz = iz * TERRAIN_STEP - MAP_HALF;
      const dz = wz - cz;
      for (let ix = bounds.minIx; ix <= bounds.maxIx; ix++) {
        const idx = iz * TERRAIN_ROW + ix;
        posAttr.setY(idx, heights[idx]);

        const wx = ix * TERRAIN_STEP - MAP_HALF;
        const dx = wx - cx;
        const lx = (dx * cosY - dz * sinY) * invSX;
        const lz = (dx * sinY + dz * cosY) * invSZ;
        const effR = shape.radius * evalCraterRadiusScale(Math.atan2(lz, lx), shape);
        const norm = Math.hypot(lx, lz) / effR;
        if (norm < 1.15) {
          const blend = norm < 0.72 ? 0.85 : 0.45 * (1 - (norm - 0.72) / 0.43);
          const tint = norm < 0.72 ? PIT_COLOR : RIM_COLOR;
          colorAttr.setXYZ(
            idx,
            THREE.MathUtils.lerp(colorAttr.getX(idx), tint.r, blend),
            THREE.MathUtils.lerp(colorAttr.getY(idx), tint.g, blend),
            THREE.MathUtils.lerp(colorAttr.getZ(idx), tint.b, blend),
          );
        }
      }
    }

    const nMinIx = Math.max(0, bounds.minIx - 1);
    const nMaxIx = Math.min(TERRAIN_SEGMENTS, bounds.maxIx + 1);
    const nMinIz = Math.max(0, bounds.minIz - 1);
    const nMaxIz = Math.min(TERRAIN_SEGMENTS, bounds.maxIz + 1);
    for (let iz = nMinIz; iz <= nMaxIz; iz++) {
      const wz = iz * TERRAIN_STEP - MAP_HALF;
      for (let ix = nMinIx; ix <= nMaxIx; ix++) {
        const wx = ix * TERRAIN_STEP - MAP_HALF;
        getTerrainNormal(wx, wz, tmpNormal);
        normAttr.setXYZ(iz * TERRAIN_ROW + ix, tmpNormal.x, tmpNormal.y, tmpNormal.z);
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
  }

  function spawn(pos: THREE.Vector3, scale = 1) {
    if (scale <= 0.01) return;
    const groundY = getTerrainHeight(pos.x, pos.z);
    if (Math.abs(pos.y - groundY) > 1.15) return;

    const shape = randomCraterShape(scale);
    const shouldCarve = scale > 0.24;
    if (shouldCarve) {
      const bounds = carveTerrainCrater(pos.x, pos.z, shape);
      if (!bounds) return;
      syncTerrainPatch(bounds, pos.x, pos.z, shape);
      onCraterCarved?.(pos.x, pos.z, shape.radius * Math.max(shape.stretchX, shape.stretchZ));
    }

    const newOuterR = shape.radius * Math.max(shape.stretchX, shape.stretchZ) * 1.25;

    // Update or replace any existing craters whose underlying terrain just changed so
    // old crater liners/clods never float like a canopy above a newly deepened pit,
    // while keeping nearby deep craters completely intact.
    if (shouldCarve) {
      for (let i = active.length - 1; i >= 0; i--) {
        const existing = active[i];
        const dist = Math.hypot(existing.cx - pos.x, existing.cz - pos.z);
        if (dist < Math.min(existing.outerR, newOuterR) * 0.25 && newOuterR >= existing.outerR * 0.85) {
          group.remove(existing.mesh);
          existing.mesh.geometry.dispose();
          active.splice(i, 1);
        } else if (dist < existing.outerR + newOuterR + TERRAIN_STEP) {
          reconformCrater(existing, pos.x, pos.z, shape);
        }
      }
    }

    if (active.length >= MAX_CRATERS) {
      const oldest = active.shift()!;
      group.remove(oldest.mesh);
      oldest.mesh.geometry.dispose();
    }

    const { geo, vertexLifts, clodStarts } = buildConformingCraterGeometry(pos.x, pos.z, shape, scale);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
    active.push({
      mesh,
      cx: pos.x,
      cz: pos.z,
      outerR: newOuterR,
      vertexLifts,
      clodStarts,
    });
  }

  function reset() {
    if (active.length > 0) {
      for (const crater of active) {
        group.remove(crater.mesh);
        crater.mesh.geometry.dispose();
      }
      active.length = 0;
    }
    resetTerrainHeights();
    const heights = getTerrainHeightGrid();
    for (let i = 0; i < heights.length; i++) {
      posAttr.setY(i, heights[i]);
    }
    (colorAttr.array as Float32Array).set(baseColors);
    posAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    terrainGeo.computeVertexNormals();
  }

  function dispose() {
    reset();
    material.dispose();
    scene.remove(group);
  }

  return { spawn, reset, dispose };
}
