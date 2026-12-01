import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SpatialGrid } from './spatialGrid';
import {
  CAPTURE_ZONES,
  COMPOUND_BUILDINGS,
  DIRT_HALF_WIDTH,
  DIRT_SEGMENTS,
  getDirtTrailDistance,
  getRoadCenterX,
  getTerrainHeight,
  getZoneBiome,
  intersectSegmentVerticalCylinder,
  isFarmland,
  isWestStubbleField,
  MAP_HALF,
  ROAD_HALF_WIDTH,
  type ObstacleCollider,
} from './worldMap';

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const WHEAT_PLOT_W = 18;
const WHEAT_PLOT_D = 20;
const WHEAT_PLOT_BORDER = 1.3;

function getWheatPlotInfo(x: number, z: number) {
  const gx = x + 120;
  const gz = z + 180;
  const plotX = Math.floor(gx / WHEAT_PLOT_W);
  const plotZ = Math.floor(gz / WHEAT_PLOT_D);
  const localX = gx - plotX * WHEAT_PLOT_W;
  const localZ = gz - plotZ * WHEAT_PLOT_D;
  const inBorder =
    localX < WHEAT_PLOT_BORDER * 0.5 ||
    localX > WHEAT_PLOT_W - WHEAT_PLOT_BORDER * 0.5 ||
    localZ < WHEAT_PLOT_BORDER * 0.5 ||
    localZ > WHEAT_PLOT_D - WHEAT_PLOT_BORDER * 0.5;
  const plotHash = ((plotX * 73856093) ^ (plotZ * 19349663)) >>> 0;
  return {
    plotX,
    plotZ,
    localX,
    localZ,
    inBorder,
    rowsAlongX: (plotX + plotZ) % 2 === 0,
    shadeIdx: plotHash % 3,
  };
}

function buildTerrainMesh(): THREE.Mesh {
  const size = MAP_HALF * 2;
  const segs = 200;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color('#4b5930');
  const cHill = new THREE.Color('#5a6739');
  const cFarm = new THREE.Color('#7f6f44');
  const cFarmBorder = new THREE.Color('#5a4c35');
  const cStubble = new THREE.Color('#8a7b49');
  const cDirt = new THREE.Color('#645642');
  const cRock = new THREE.Color('#65685c');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const trailDist = getDirtTrailDistance(x, z);
    const roadDist = Math.abs(x - getRoadCenterX(z));
    tmp.copy(cGrass).lerp(cHill, Math.min(1, Math.max(0, (y - 1.5) / 5.5)));

    if (isFarmland(x, z) || isWestStubbleField(x, z)) {
      const plot = getWheatPlotInfo(x, z);
      if (plot.inBorder) {
        tmp.lerp(cFarmBorder, 0.88);
      } else if (isFarmland(x, z)) {
        const shade = plot.shadeIdx === 0 ? 0.86 : plot.shadeIdx === 1 ? 0.74 : 0.64;
        tmp.lerp(cFarm, shade);
      } else {
        tmp.lerp(cStubble, 0.76);
      }
    }
    if (trailDist < DIRT_HALF_WIDTH + 1.1) {
      tmp.lerp(cDirt, Math.max(0, 1 - trailDist / (DIRT_HALF_WIDTH + 1.1)));
    }
    if (roadDist < ROAD_HALF_WIDTH + 1.2) {
      tmp.lerp(cDirt, 0.72);
    }
    if (y > 6.2) {
      tmp.lerp(cRock, Math.min(0.55, (y - 6.2) / 3.5));
    }

    const jitter = Math.sin(x * 0.27 + z * 0.23) * 0.028;
    colors[i * 3] = Math.max(0, Math.min(1, tmp.r + jitter));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmp.g + jitter));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmp.b + jitter * 0.5));
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function buildAsphaltRoad(): THREE.Group {
  const group = new THREE.Group();
  const steps = 260;
  const zStart = -MAP_HALF;
  const zEnd = MAP_HALF;
  const dz = (zEnd - zStart) / steps;

  const positions: number[] = [];
  const indices: number[] = [];
  const dashPositions: number[] = [];
  const dashIndices: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const z = zStart + i * dz;
    const cx = getRoadCenterX(z);
    const zNext = z + 0.5;
    const dx = getRoadCenterX(zNext) - cx;
    const len = Math.hypot(dx, 0.5);
    const nx = 0.5 / len;
    const nz = -dx / len;

    const lx = cx - nx * ROAD_HALF_WIDTH;
    const lz = z - nz * ROAD_HALF_WIDTH;
    const rx = cx + nx * ROAD_HALF_WIDTH;
    const rz = z + nz * ROAD_HALF_WIDTH;
    const ly = getTerrainHeight(lx, lz) + 0.035;
    const ry = getTerrainHeight(rx, rz) + 0.035;

    positions.push(lx, ly, lz, rx, ry, rz);
    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }

    if (i < steps && i % 2 === 0) {
      const z2 = z + dz * 0.55;
      const cx2 = getRoadCenterX(z2);
      const y1 = getTerrainHeight(cx, z) + 0.045;
      const y2 = getTerrainHeight(cx2, z2) + 0.045;
      const base = dashPositions.length / 3;
      const hw = 0.08;
      dashPositions.push(
        cx - hw, y1, z,
        cx + hw, y1, z,
        cx2 - hw, y2, z2,
        cx2 + hw, y2, z2,
      );
      dashIndices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roadGeo.setIndex(indices);
  roadGeo.computeVertexNormals();
  const roadMesh = new THREE.Mesh(
    roadGeo,
    new THREE.MeshStandardMaterial({ color: '#333638', roughness: 0.9, metalness: 0.05 }),
  );
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const dashGeo = new THREE.BufferGeometry();
  dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashPositions, 3));
  dashGeo.setIndex(dashIndices);
  dashGeo.computeVertexNormals();
  const dashMesh = new THREE.Mesh(
    dashGeo,
    new THREE.MeshStandardMaterial({ color: '#c4b88e', roughness: 0.9 }),
  );
  dashMesh.receiveShadow = true;
  group.add(dashMesh);

  return group;
}

function buildDirtRoads(): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const centerCol = new THREE.Color('#695942');
  const rutCol = new THREE.Color('#574936');

  for (const [ax, az, bx, bz] of DIRT_SEGMENTS) {
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(8, Math.ceil(segLen / 2.2));
    const dirX = (bx - ax) / segLen;
    const dirZ = (bz - az) / segLen;
    const nx = -dirZ;
    const nz = dirX;
    const baseVert = positions.length / 3;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      const lx = cx - nx * DIRT_HALF_WIDTH;
      const lz = cz - nz * DIRT_HALF_WIDTH;
      const rx = cx + nx * DIRT_HALF_WIDTH;
      const rz = cz + nz * DIRT_HALF_WIDTH;

      positions.push(
        lx, getTerrainHeight(lx, lz) + 0.022, lz,
        cx, getTerrainHeight(cx, cz) + 0.028, cz,
        rx, getTerrainHeight(rx, rz) + 0.022, rz,
      );
      colors.push(
        rutCol.r, rutCol.g, rutCol.b,
        centerCol.r, centerCol.g, centerCol.b,
        rutCol.r, rutCol.g, rutCol.b,
      );

      if (i < steps) {
        const row = baseVert + i * 3;
        const next = row + 3;
        indices.push(row, next, row + 1, row + 1, next, next + 1);
        indices.push(row + 1, next + 1, row + 2, row + 2, next + 1, next + 2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.98, metalness: 0.0 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

interface BuiltUtilityPoles {
  group: THREE.Group;
  poleInst: THREE.InstancedMesh;
  armInst: THREE.InstancedMesh;
  poles: Array<{ x: number; z: number; yaw: number }>;
}

function buildUtilityPoles(): BuiltUtilityPoles {
  const group = new THREE.Group();
  const poles: Array<{ x: number; z: number; yaw: number }> = [];

  // Poles along right shoulder of central highway
  for (let z = -MAP_HALF + 14; z <= MAP_HALF - 14; z += 22) {
    const cx = getRoadCenterX(z);
    const dx = getRoadCenterX(z + 1) - cx;
    const yaw = Math.atan2(dx, 1);
    poles.push({ x: cx + ROAD_HALF_WIDTH + 1.35, z, yaw });
  }

  // Poles along B -> A and B -> C dirt tracks (matching 6:10 & 6:35 video)
  const poleSegments = [DIRT_SEGMENTS[0], DIRT_SEGMENTS[1], DIRT_SEGMENTS[9], DIRT_SEGMENTS[10]];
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

  const poleGeo = new THREE.CylinderGeometry(0.065, 0.085, 3.2, 6);
  poleGeo.translate(0, 1.6, 0);
  const armGeo = new THREE.BoxGeometry(0.95, 0.07, 0.08);
  armGeo.translate(0, 2.95, 0);
  const woodMat = new THREE.MeshStandardMaterial({ color: '#5c4b39', roughness: 0.92 });

  const poleInst = new THREE.InstancedMesh(poleGeo, woodMat, poles.length);
  const armInst = new THREE.InstancedMesh(armGeo, woodMat, poles.length);
  poleInst.castShadow = true;
  poleInst.receiveShadow = true;
  armInst.castShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < poles.length; i++) {
    const p = poles[i];
    const y = getTerrainHeight(p.x, p.z) - 0.05;
    dummy.position.set(p.x, y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);
    armInst.setMatrixAt(i, dummy.matrix);
  }
  poleInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  group.add(poleInst, armInst);
  return { group, poleInst, armInst, poles };
}

function buildRuralBuildings(colliders: ObstacleCollider[]): THREE.Group {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: '#c8cbc4', roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#4f5452', roughness: 0.88 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#393e3c', roughness: 0.92 });

  for (const b of COMPOUND_BUILDINGS) {
    const building = new THREE.Group();
    const y = getTerrainHeight(b.x, b.z) - 0.05;
    building.position.set(b.x, y, b.z);
    building.rotation.y = b.rotY;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wallMat);
    wall.position.y = b.h * 0.5;
    wall.castShadow = true;
    wall.receiveShadow = true;

    // Pitched triangular prism roof
    const roofH = 0.85;
    const hw = b.w * 0.52;
    const hd = b.d * 0.54;
    const roofGeo = new THREE.BufferGeometry();
    const rv = new Float32Array([
      -hw, 0, -hd, hw, 0, -hd, hw, 0, hd, -hw, 0, hd,
      -hw, roofH, 0, hw, roofH, 0,
    ]);
    roofGeo.setAttribute('position', new THREE.BufferAttribute(rv, 3));
    roofGeo.setIndex([
      0, 1, 5, 0, 5, 4,
      2, 3, 4, 2, 4, 5,
      0, 4, 3, 1, 2, 5,
    ]);
    roofGeo.computeVertexNormals();
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.y = b.h;
    roof.castShadow = true;
    roof.receiveShadow = true;

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.1, b.d + 0.04), trimMat);
    door.position.set(0, 0.55, 0);

    building.add(wall, roof, door);
    group.add(building);
    colliders.push({ x: b.x, z: b.z, radius: Math.max(b.w, b.d) * 0.52, height: b.h + roofH });
  }

  return group;
}

function isClearZone(x: number, z: number): boolean {
  if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 3.2) return true;
  if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH + 2.2) return true;
  if (isFarmland(x, z) || isWestStubbleField(x, z)) return true;
  for (const zone of CAPTURE_ZONES) {
    if (Math.hypot(x - zone.x, z - zone.z) < zone.radius + 3.5) return true;
  }
  if (Math.hypot(x + 144, z) < 24 || Math.hypot(x - 144, z) < 24) return true;
  for (const b of COMPOUND_BUILDINGS) {
    if (Math.hypot(x - b.x, z - b.z) < Math.max(b.w, b.d) + 3.0) return true;
  }
  return false;
}

interface NormalizedMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

type NormalizedAsset = NormalizedMeshPart[];

function fixGeometryWinding(geo: THREE.BufferGeometry, flipAll: boolean) {
  const index = geo.getIndex();
  if (flipAll) {
    if (index) {
      const arr = index.array as Uint16Array | Uint32Array;
      for (let i = 0; i + 2 < arr.length; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
      index.needsUpdate = true;
    } else {
      for (const attr of Object.values(geo.attributes)) {
        const itemSize = attr.itemSize;
        const arr = attr.array as Float32Array;
        const count = attr.count;
        for (let i = 0; i + 2 < count; i += 3) {
          for (let k = 0; k < itemSize; k++) {
            const idx1 = (i + 1) * itemSize + k;
            const idx2 = (i + 2) * itemSize + k;
            const tmp = arr[idx1];
            arr[idx1] = arr[idx2];
            arr[idx2] = tmp;
          }
        }
        attr.needsUpdate = true;
      }
    }
    geo.computeVertexNormals();
    return;
  }

  // Fix per-triangle inverted winding (e.g. Tree3.glb) by comparing face winding to vertex normal
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  if (!index || !posAttr || !normAttr) return;

  const arr = index.array as Uint16Array | Uint32Array;
  let fixed = false;
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const i0 = arr[i];
    const i1 = arr[i + 1];
    const i2 = arr[i + 2];
    const ax = posAttr.getX(i1) - posAttr.getX(i0);
    const ay = posAttr.getY(i1) - posAttr.getY(i0);
    const az = posAttr.getZ(i1) - posAttr.getZ(i0);
    const bx = posAttr.getX(i2) - posAttr.getX(i0);
    const by = posAttr.getY(i2) - posAttr.getY(i0);
    const bz = posAttr.getZ(i2) - posAttr.getZ(i0);
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const dot = cx * normAttr.getX(i0) + cy * normAttr.getY(i0) + cz * normAttr.getZ(i0);
    if (dot < 0) {
      arr[i + 1] = i2;
      arr[i + 2] = i1;
      fixed = true;
    }
  }
  if (fixed) {
    index.needsUpdate = true;
  }
}

async function loadNormalizedAsset(loader: GLTFLoader, url: string): Promise<NormalizedAsset | null> {
  try {
    const gltf = await loader.loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshes.push(obj);
    });
    if (!meshes.length) return null;

    const parts: NormalizedMeshPart[] = [];
    const totalBox = new THREE.Box3();
    for (const mesh of meshes) {
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrixWorld);
      fixGeometryWinding(geo, mesh.matrixWorld.determinant() < 0);
      geo.computeBoundingBox();
      if (geo.boundingBox) totalBox.union(geo.boundingBox);

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.side = THREE.DoubleSide;
      }

      parts.push({ geometry: geo, material: mesh.material });
    }
    const minY = Number.isFinite(totalBox.min.y) ? totalBox.min.y : 0;
    if (minY !== 0) {
      for (const p of parts) p.geometry.translate(0, -minY, 0);
    }
    return parts;
  } catch {
    return null;
  }
}

export interface SoftObstacleHit {
  t: number;
  point: THREE.Vector3;
  onHit: () => void;
}

export interface BattlefieldTerrain {
  colliders: ObstacleCollider[];
  queryColliders: (x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[];
  testSoftObstacleSegment: (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ) => SoftObstacleHit | null;
  terrainMesh: THREE.Mesh;
  update: (
    timeSec: number,
    dt?: number,
    tanks?: ReadonlyArray<{ alive: boolean; pose: { x: number; z: number }; spec: { hitRadius: number } }>,
    camPos?: THREE.Vector3,
    zoomed?: boolean,
  ) => void;
  knockPlantByKey: (key: number, dirX: number, dirZ: number) => void;
  getKnockedPlantKeys: () => number[];
  applyKnockedPlantKeys: (keys: ReadonlyArray<number>) => void;
  resetTrees: () => void;
  dispose: () => void;
}

function buildScaledGrassGeometry(): THREE.BufferGeometry {
  // 32 slender, sharp tapered grass blades per tuft (1 crisp triangle per blade for 4x density + high FPS)
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rootCol = new THREE.Color('#4a5a26');
  const tipCol = new THREE.Color('#a4be4d');
  const bladesPerTuft = 32;
  let vertOffset = 0;

  for (let t = 0; t < bladesPerTuft; t++) {
    // Golden-angle spiral distribution inside a compact 0.44u-diameter clump
    const radius = 0.02 + Math.sqrt((t + 0.5) / bladesPerTuft) * 0.21;
    const posAng = t * 2.399963;
    const ox = Math.cos(posAng) * radius;
    const oz = Math.sin(posAng) * radius;
    const hScale = 0.78 + ((t * 37) % 10) * 0.028;

    const ang = t * 1.31;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const w0 = 0.015;
    const h2 = 0.195 * hScale;
    const lean = 0.036 + (t % 4) * 0.01;

    const base = vertOffset;
    vertOffset += 3;
    positions.push(ox - sin * w0, 0, oz + cos * w0);
    positions.push(ox + sin * w0, 0, oz - cos * w0);
    positions.push(ox + cos * lean, h2, oz + sin * lean);

    colors.push(
      rootCol.r, rootCol.g, rootCol.b,
      rootCol.r, rootCol.g, rootCol.b,
      tipCol.r, tipCol.g, tipCol.b,
    );

    indices.push(base, base + 1, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWheatGeometry(): THREE.BufferGeometry {
  // 12 wheat stalks per clump: slender straw stems + plump crossed golden wheat ears
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const stemRootCol = new THREE.Color('#8c6f30');
  const stemTopCol = new THREE.Color('#c2a34e');
  const earBaseCol = new THREE.Color('#dfc068');
  const earTipCol = new THREE.Color('#f6e49c');
  const stalksPerClump = 12;
  let vertOffset = 0;

  for (let t = 0; t < stalksPerClump; t++) {
    const radius = 0.02 + Math.sqrt((t + 0.5) / stalksPerClump) * 0.22;
    const posAng = t * 2.399963;
    const ox = Math.cos(posAng) * radius;
    const oz = Math.sin(posAng) * radius;
    const hScale = 0.84 + ((t * 37) % 10) * 0.032;

    const ang = t * 1.47;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const stemW = 0.008;
    const stemH = 0.25 * hScale;
    const earH = 0.145 * hScale;
    const earMidY = stemH + earH * 0.48;
    const earTopY = stemH + earH;
    const lean = 0.03 + (t % 3) * 0.014;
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
    const earW = 0.022;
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

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Per-species scale factor calibrated against GLB world heights (target 3.2-5.8u = 4-6x tank height)
const TREE_SPECIES_SCALE = [0.95, 0.85, 0.85, 0.72, 1.0, 0.95] as const;

export function buildBattlefield(
  scene: THREE.Scene,
  signal: AbortSignal,
  onPlantKnocked?: (key: number, dirX: number, dirZ: number) => void,
): BattlefieldTerrain {
  const colliders: ObstacleCollider[] = [];
  const root = new THREE.Group();
  const terrainMesh = buildTerrainMesh();
  const utilityPoles = buildUtilityPoles();
  root.add(
    terrainMesh,
    buildAsphaltRoad(),
    buildDirtRoads(),
    utilityPoles.group,
    buildRuralBuildings(colliders),
  );
  scene.add(root);

  const natureGroup = new THREE.Group();
  scene.add(natureGroup);

  const rand = seededRandom(481516);
  interface KnockablePlant {
    key: number;
    x: number;
    z: number;
    y: number;
    scale: number;
    rotY: number;
    kind: number;
    kindTag: 'tree' | 'pole' | 'bush';
    hitRadius: number;
    height: number;
    state: 'standing' | 'falling' | 'fallen' | 'gone';
    fallProgress: number;
    elapsedSinceHit: number;
    fallAxisX: number;
    fallAxisZ: number;
    meshes: THREE.InstancedMesh[];
    instIdx: number;
  }

  let nextPlantKey = 0;
  const allPlants: KnockablePlant[] = [];
  const pendingKnockedKeys = new Set<number>();

  const treePlacements: KnockablePlant[] = [];
  const bushPlacements: KnockablePlant[] = [];
  const polePlacements: KnockablePlant[] = utilityPoles.poles.map((p, idx) => {
    const item: KnockablePlant = {
      key: nextPlantKey++,
      x: p.x,
      z: p.z,
      y: getTerrainHeight(p.x, p.z) - 0.05,
      scale: 1,
      rotY: p.yaw,
      kind: 0,
      kindTag: 'pole',
      hitRadius: 0.28,
      height: 3.2,
      state: 'standing',
      fallProgress: 0,
      elapsedSinceHit: 0,
      fallAxisX: 1,
      fallAxisZ: 0,
      meshes: [utilityPoles.poleInst, utilityPoles.armInst],
      instIdx: idx,
    };
    allPlants.push(item);
    return item;
  });
  const rockPlacements: Array<{ x: number; z: number; scale: number; rotY: number; kind: number }> = [];

  const createPlant = (
    x: number,
    z: number,
    scale: number,
    rotY: number,
    kind: number,
    hitRadius: number,
    kindTag: 'tree' | 'bush',
    height: number,
  ): KnockablePlant => {
    const item: KnockablePlant = {
      key: nextPlantKey++,
      x,
      z,
      y: getTerrainHeight(x, z) - 0.04,
      scale,
      rotY,
      kind,
      kindTag,
      hitRadius,
      height,
      state: 'standing',
      fallProgress: 0,
      elapsedSinceHit: 0,
      fallAxisX: 1,
      fallAxisZ: 0,
      meshes: [],
      instIdx: -1,
    };
    allPlants.push(item);
    return item;
  };

  const addTree = (x: number, z: number, scale: number, rotY: number, kind: number) => {
    treePlacements.push(createPlant(x, z, scale, rotY, kind, 0.34 * scale, 'tree', 4.6 * scale));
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

  // 2. Dense 2x wooded rolling hills & outer forest belts (keeping open sightlines in clear zones)
  for (let i = 0; i < 19200; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    const edgeBias = Math.max(Math.abs(x), Math.abs(z)) / MAP_HALF;
    const groveNoise = 0.52 + 0.48 * Math.sin(x * 0.036 + 0.4) * Math.cos(z * 0.036 - 0.3);
    const density = edgeBias > 0.52 ? 0.82 * groveNoise : 0.34 * groveNoise;
    if (rand() > density) continue;
    const kind = Math.floor(rand() * 6);
    const scale = TREE_SPECIES_SCALE[kind] * (0.85 + rand() * 0.34);
    addTree(x, z, scale, rand() * Math.PI * 2, kind);
  }

  // 3. Dense waist-to-hull-height scrub bushes along treelines & forest floor (also knockable)
  for (let i = 0; i < 2200; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    const scale = 0.38 + rand() * 0.26;
    bushPlacements.push(createPlant(x, z, scale, rand() * Math.PI * 2, Math.floor(rand() * 3), 0.32 * scale, 'bush', 1.1 * scale));
  }

  // 4. Individual scattered rocks + 4-5 boulder cover clusters for hull-down tank hiding
  for (let i = 0; i < 650; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 5);
    const z = (rand() * 2 - 1) * (MAP_HALF - 5);
    if (isClearZone(x, z)) continue;
    if (getTerrainHeight(x, z) < 2.0 && rand() > 0.4) continue;
    const scale = 0.28 + rand() * 0.34;
    rockPlacements.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
    colliders.push({ x, z, radius: 0.50 * scale, height: 0.82 * scale });
  }

  for (let c = 0; c < 140; c++) {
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
      rockPlacements.push({ x: rx, z: rz, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
      colliders.push({ x: rx, z: rz, radius: 0.52 * scale, height: 0.85 * scale });
    }
  }

  // 5. Biome-aware, track-height grass carpet & rowed wheat plots in 12x12 distance- & frustum-culled chunks
  const grassTimeUniform = { value: 0 };
  const grassCamPosUniform = { value: new THREE.Vector3() };
  const grassMaxDistUniform = { value: 85.0 };

  const attachWindAndFade = (mat: THREE.MeshLambertMaterial, swayAmp: number, tipMin: number, tipMax: number) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassTimeUniform;
      shader.uniforms.uCamPos = grassCamPosUniform;
      shader.uniforms.uMaxDist = grassMaxDistUniform;
      shader.vertexShader = `uniform float uTime;\nuniform vec3 uCamPos;\nuniform float uMaxDist;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float camDist = length(instPos.xz - uCamPos.xz);
        float distFade = 1.0 - smoothstep(uMaxDist * 0.65, uMaxDist, camDist);
        transformed *= distFade;
        float tipWeight = smoothstep(${tipMin.toFixed(2)}, ${tipMax.toFixed(2)}, position.y);
        float sway = sin(uTime * 1.8 + instPos.x * 0.4 + instPos.z * 0.32) * ${swayAmp.toFixed(3)} * tipWeight * distFade;
        transformed.x += sway;
        transformed.z += sway * 0.6;`,
      );
    };
  };

  const tallGrassGeo = buildScaledGrassGeometry();
  const tallGrassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWindAndFade(tallGrassMat, 0.032, 0.02, 0.18);

  const wheatGeo = buildWheatGeometry();
  const wheatMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWindAndFade(wheatMat, 0.048, 0.04, 0.36);

  const CHUNKS = 12;
  const chunkSize = (MAP_HALF * 2) / CHUNKS;
  type GrassItem = { x: number; z: number; sx: number; sy: number; rotY: number; color: THREE.Color };
  const grassBuckets: GrassItem[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  const wheatBuckets: GrassItem[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);

  const colOlive = new THREE.Color('#809644');
  const colDeepOlive = new THREE.Color('#667b36');
  const colWheatShades = [
    new THREE.Color('#f5e5a8'),
    new THREE.Color('#ebd288'),
    new THREE.Color('#e0be70'),
  ] as const;
  const WHEAT_ROW_SPACING = 0.56;

  for (let i = 0; i < 1040000; i++) {
    let x = (rand() * 2 - 1) * (MAP_HALF - 2);
    let z = (rand() * 2 - 1) * (MAP_HALF - 2);
    if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.45) continue;
    if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.15) continue;

    const biome = getZoneBiome(x, z);
    if (biome === 'farmland') {
      const plot = getWheatPlotInfo(x, z);
      if (plot.inBorder) continue;
      // Align wheat into crisp parallel furrow rows within each plot
      if (plot.rowsAlongX) {
        const snappedZ = Math.round(z / WHEAT_ROW_SPACING) * WHEAT_ROW_SPACING + (rand() - 0.5) * 0.14;
        z = snappedZ;
      } else {
        const snappedX = Math.round(x / WHEAT_ROW_SPACING) * WHEAT_ROW_SPACING + (rand() - 0.5) * 0.14;
        x = snappedX;
      }
      if (getWheatPlotInfo(x, z).inBorder) continue;
      if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.45) continue;
      if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.15) continue;

      const cxIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / chunkSize)));
      const czIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / chunkSize)));
      wheatBuckets[czIdx * CHUNKS + cxIdx].push({
        x,
        z,
        sx: 0.95 + rand() * 0.25,
        sy: 0.68 + rand() * 0.34,
        rotY: rand() * Math.PI * 2,
        color: colWheatShades[plot.shadeIdx],
      });
      continue;
    }

    if (biome === 'forest' && rand() > 0.65) {
      continue;
    }

    const cxIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / chunkSize)));
    const czIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / chunkSize)));
    grassBuckets[czIdx * CHUNKS + cxIdx].push({
      x,
      z,
      sx: 0.9 + rand() * 0.45,
      sy: 0.72 + rand() * 0.4,
      rotY: rand() * Math.PI * 2,
      color: biome === 'forest' ? colDeepOlive : colOlive,
    });
  }

  const grassChunks: Array<{ inst: THREE.InstancedMesh; fullCount: number; cx: number; cz: number }> = [];
  const grassDummy = new THREE.Object3D();
  const buildFoliageChunks = (
    buckets: GrassItem[][],
    geo: THREE.BufferGeometry,
    mat: THREE.MeshLambertMaterial,
  ) => {
    for (let idx = 0; idx < buckets.length; idx++) {
      const bucket = buckets[idx];
      if (!bucket.length) continue;
      const inst = new THREE.InstancedMesh(geo, mat, bucket.length);
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.frustumCulled = true;
      for (let i = 0; i < bucket.length; i++) {
        const g = bucket[i];
        grassDummy.position.set(g.x, getTerrainHeight(g.x, g.z) - 0.015, g.z);
        grassDummy.rotation.set(0, g.rotY, 0);
        grassDummy.scale.set(g.sx, g.sy, g.sx);
        grassDummy.updateMatrix();
        inst.setMatrixAt(i, grassDummy.matrix);
        inst.setColorAt(i, g.color);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      natureGroup.add(inst);
      const czIdx = Math.floor(idx / CHUNKS);
      const cxIdx = idx % CHUNKS;
      grassChunks.push({
        inst,
        fullCount: bucket.length,
        cx: -MAP_HALF + (cxIdx + 0.5) * chunkSize,
        cz: -MAP_HALF + (czIdx + 0.5) * chunkSize,
      });
    }
  };
  buildFoliageChunks(grassBuckets, tallGrassGeo, tallGrassMat);
  buildFoliageChunks(wheatBuckets, wheatGeo, wheatMat);

  // Build spatial grids for O(1) collision and plant-hit lookups
  const colliderGrid = new SpatialGrid<ObstacleCollider>(12);
  for (const c of colliders) colliderGrid.insert(c);

  const plantGrid = new SpatialGrid<KnockablePlant>(10);
  for (const t of treePlacements) plantGrid.insert(t);
  for (const b of bushPlacements) plantGrid.insert(b);
  for (const p of polePlacements) plantGrid.insert(p);
  const plantQueryOut: KnockablePlant[] = [];
  const softShotQueryOut: KnockablePlant[] = [];

  const base = `${import.meta.env.BASE_URL}assets/compact-field/nature`;
  const loader = new GLTFLoader();
  const treeUrls = ['Tree1.glb', 'Tree2.glb', 'Tree2.glb', 'Tree4.glb', 'BirchTree_1.glb', 'BirchTree_2.glb'];
  const bushUrls = ['Bush1.glb', 'Bush2.glb', 'Bush3.glb'];
  const rockUrls = ['Rock1.glb', 'Rock2.glb', 'Rock3.glb'];

  const activePlants = new Set<KnockablePlant>();

  const knockPlant = (plant: KnockablePlant, dirX: number, dirZ: number, emit = true) => {
    if (plant.state !== 'standing' || plant.instIdx < 0) return;
    const d = Math.max(0.01, Math.hypot(dirX, dirZ));
    plant.fallAxisX = dirZ / d;
    plant.fallAxisZ = -dirX / d;
    plant.state = 'falling';
    plant.fallProgress = 0;
    plant.elapsedSinceHit = 0;
    activePlants.add(plant);
    if (emit) {
      onPlantKnocked?.(plant.key, dirX, dirZ);
    }
  };
  const hidePlantImmediate = (plant: KnockablePlant) => {
    if (plant.instIdx < 0) return;
    plant.state = 'gone';
    activePlants.delete(plant);
    fallDummy.position.set(plant.x, plant.y, plant.z);
    fallDummy.scale.setScalar(0);
    fallDummy.updateMatrix();
    for (const mesh of plant.meshes) {
      mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  const fallDummy = new THREE.Object3D();
  const fallAxis = new THREE.Vector3();
  const fallQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();
  const upVec = new THREE.Vector3(0, 1, 0);

  void (async () => {
    const [trees, bushes, rocks] = await Promise.all([
      Promise.all(treeUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
      Promise.all(bushUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
      Promise.all(rockUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
    ]);
    if (signal.aborted) return;

    const dummy = new THREE.Object3D();
    const NATURE_CHUNKS = 4;
    const natureChunkSize = (MAP_HALF * 2) / NATURE_CHUNKS;

    const spawnChunkedKnockables = (
      assets: Array<NormalizedAsset | null>,
      items: KnockablePlant[],
      castShadow: boolean,
    ) => {
      for (let k = 0; k < assets.length; k++) {
        const asset = assets[k];
        if (!asset) continue;
        const buckets: KnockablePlant[][] = Array.from({ length: NATURE_CHUNKS * NATURE_CHUNKS }, () => []);
        for (const p of items) {
          if (p.kind !== k) continue;
          const cx = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.x + MAP_HALF) / natureChunkSize)));
          const cz = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.z + MAP_HALF) / natureChunkSize)));
          buckets[cz * NATURE_CHUNKS + cx].push(p);
        }

        for (const subset of buckets) {
          if (!subset.length) continue;
          for (const part of asset) {
            const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
            inst.castShadow = castShadow;
            inst.receiveShadow = true;
            inst.frustumCulled = true;
            for (let idx = 0; idx < subset.length; idx++) {
              const item = subset[idx];
              item.instIdx = idx;
              item.meshes.push(inst);
              dummy.position.set(item.x, item.y, item.z);
              dummy.rotation.set(0, item.rotY, 0);
              dummy.scale.setScalar(item.scale);
              dummy.updateMatrix();
              inst.setMatrixAt(idx, dummy.matrix);
            }
            inst.instanceMatrix.needsUpdate = true;
            inst.computeBoundingSphere();
            natureGroup.add(inst);
          }
        }
      }
    };

    spawnChunkedKnockables(trees, treePlacements, true);
    spawnChunkedKnockables(bushes, bushPlacements, false);

    if (pendingKnockedKeys.size > 0) {
      for (const key of pendingKnockedKeys) {
        const plant = allPlants[key];
        if (plant && plant.instIdx >= 0) {
          hidePlantImmediate(plant);
        }
      }
    }

    for (let k = 0; k < rocks.length; k++) {
      const asset = rocks[k];
      if (!asset) continue;
      const buckets: Array<typeof rockPlacements> = Array.from({ length: NATURE_CHUNKS * NATURE_CHUNKS }, () => []);
      for (const p of rockPlacements) {
        if (p.kind !== k) continue;
        const cx = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.x + MAP_HALF) / natureChunkSize)));
        const cz = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.z + MAP_HALF) / natureChunkSize)));
        buckets[cz * NATURE_CHUNKS + cx].push(p);
      }

      for (const subset of buckets) {
        if (!subset.length) continue;
        for (const part of asset) {
          const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
          inst.castShadow = false;
          inst.receiveShadow = true;
          inst.frustumCulled = true;
          for (let idx = 0; idx < subset.length; idx++) {
            const item = subset[idx];
            dummy.position.set(item.x, getTerrainHeight(item.x, item.z) - 0.04, item.z);
            dummy.rotation.set(0, item.rotY, 0);
            dummy.scale.setScalar(item.scale);
            dummy.updateMatrix();
            inst.setMatrixAt(idx, dummy.matrix);
          }
          inst.instanceMatrix.needsUpdate = true;
          inst.computeBoundingSphere();
          natureGroup.add(inst);
        }
      }
    }
  })();

  return {
    colliders,
    queryColliders: (x, z, radius, out) => colliderGrid.queryRadius(x, z, radius, out),
    testSoftObstacleSegment(ax, ay, az, bx, by, bz) {
      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;
      const halfLen = Math.hypot(bx - ax, bz - az) * 0.5;
      const nearby = plantGrid.queryRadius(midX, midZ, halfLen + 2.5, softShotQueryOut);
      let bestT = Infinity;
      let bestPlant: KnockablePlant | null = null;
      for (let i = 0; i < nearby.length; i++) {
        const plant = nearby[i];
        if (plant.state !== 'standing' || plant.instIdx < 0 || plant.kindTag === 'bush') continue;
        const t = intersectSegmentVerticalCylinder(
          ax,
          ay,
          az,
          bx,
          by,
          bz,
          plant.x,
          plant.y,
          plant.z,
          plant.hitRadius,
          plant.height,
        );
        if (t !== null && t < bestT) {
          bestT = t;
          bestPlant = plant;
        }
      }
      if (!bestPlant) return null;
      return {
        t: bestT,
        point: new THREE.Vector3(
          ax + (bx - ax) * bestT,
          ay + (by - ay) * bestT,
          az + (bz - az) * bestT,
        ),
        onHit: () => knockPlant(bestPlant, bx - ax, bz - az),
      };
    },
    terrainMesh,
    update(timeSec, dt = 0, tanks, camPos, zoomed = false) {
      grassTimeUniform.value = timeSec;

      if (camPos) {
        const maxDist = zoomed ? 135 : 85;
        grassCamPosUniform.value.copy(camPos);
        grassMaxDistUniform.value = maxDist;
        const cullLimitSq = (maxDist + 24) * (maxDist + 24);
        for (let i = 0; i < grassChunks.length; i++) {
          const chunk = grassChunks[i];
          const dx = chunk.cx - camPos.x;
          const dz = chunk.cz - camPos.z;
          const distanceSq = dx * dx + dz * dz;
          chunk.inst.visible = distanceSq <= cullLimitSq;
          if (chunk.inst.visible) {
            // Instances are already in random placement order, so a prefix stays evenly scattered.
            const density = 1 - 0.75 * THREE.MathUtils.smoothstep(Math.sqrt(distanceSq), 30, 75);
            chunk.inst.count = Math.ceil(chunk.fullCount * density);
          }
        }
      }

      if (dt <= 0) return;

      if (tanks && tanks.length > 0) {
        for (const tank of tanks) {
          if (!tank.alive) continue;
          const nearby = plantGrid.queryRadius(tank.pose.x, tank.pose.z, tank.spec.hitRadius + 1.2, plantQueryOut);
          for (let i = 0; i < nearby.length; i++) {
            const plant = nearby[i];
            if (plant.state !== 'standing' || plant.instIdx < 0) continue;
            const dx = plant.x - tank.pose.x;
            const dz = plant.z - tank.pose.z;
            const hitR = tank.spec.hitRadius + plant.hitRadius;
            if (dx * dx + dz * dz < hitR * hitR) {
              knockPlant(plant, dx, dz);
            }
          }
        }
      }

      if (activePlants.size > 0) {
        const dirtyMeshes = new Set<THREE.InstancedMesh>();
        for (const plant of activePlants) {
          plant.elapsedSinceHit += dt;

          if (plant.elapsedSinceHit >= 5.0) {
            plant.state = 'gone';
            fallDummy.position.set(plant.x, plant.y, plant.z);
            fallDummy.scale.setScalar(0);
            fallDummy.updateMatrix();
            for (const mesh of plant.meshes) {
              mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
              dirtyMeshes.add(mesh);
            }
            activePlants.delete(plant);
            continue;
          }

          if (plant.state === 'falling') {
            plant.fallProgress = Math.min(1, plant.fallProgress + dt * 1.65);
            const angle = Math.pow(plant.fallProgress, 1.7) * (Math.PI * 0.47);
            fallAxis.set(plant.fallAxisX, 0, plant.fallAxisZ);
            fallQuat.setFromAxisAngle(fallAxis, angle);
            yawQuat.setFromAxisAngle(upVec, plant.rotY);

            fallDummy.position.set(plant.x, plant.y, plant.z);
            fallDummy.quaternion.copy(fallQuat).multiply(yawQuat);
            fallDummy.scale.setScalar(plant.scale);
            fallDummy.updateMatrix();

            for (const mesh of plant.meshes) {
              mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
              dirtyMeshes.add(mesh);
            }

            if (plant.fallProgress >= 1) {
              plant.state = 'fallen';
            }
          }
        }
        for (const mesh of dirtyMeshes) {
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    },
    knockPlantByKey(key, dirX, dirZ) {
      const plant = allPlants[key];
      if (!plant) return;
      if (plant.instIdx < 0) {
        pendingKnockedKeys.add(key);
        return;
      }
      knockPlant(plant, dirX, dirZ, false);
    },
    getKnockedPlantKeys() {
      const keys: number[] = [];
      for (const plant of allPlants) {
        if (plant.state !== 'standing') keys.push(plant.key);
      }
      return keys;
    },
    applyKnockedPlantKeys(keys) {
      pendingKnockedKeys.clear();
      for (const key of keys) {
        const plant = allPlants[key];
        if (!plant) continue;
        if (plant.instIdx < 0) {
          pendingKnockedKeys.add(key);
        } else {
          hidePlantImmediate(plant);
        }
      }
    },
    resetTrees() {
      pendingKnockedKeys.clear();
      activePlants.clear();
      const dirtyMeshes = new Set<THREE.InstancedMesh>();
      const resetList = (items: KnockablePlant[]) => {
        for (const plant of items) {
          if (plant.state === 'standing' || plant.instIdx < 0) continue;
          plant.state = 'standing';
          plant.fallProgress = 0;
          plant.elapsedSinceHit = 0;
          fallDummy.position.set(plant.x, plant.y, plant.z);
          fallDummy.rotation.set(0, plant.rotY, 0);
          fallDummy.scale.setScalar(plant.scale);
          fallDummy.updateMatrix();
          for (const mesh of plant.meshes) {
            mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
            dirtyMeshes.add(mesh);
          }
        }
      };
      resetList(treePlacements);
      resetList(bushPlacements);
      resetList(polePlacements);
      for (const mesh of dirtyMeshes) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      tallGrassGeo.dispose();
      tallGrassMat.dispose();
      wheatGeo.dispose();
      wheatMat.dispose();
      scene.remove(root, natureGroup);
    },
  };
}
