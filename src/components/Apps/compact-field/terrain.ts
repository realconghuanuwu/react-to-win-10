import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  CAPTURE_ZONES,
  COMPOUND_BUILDINGS,
  getDirtTrailDistance,
  getRoadCenterX,
  getTerrainHeight,
  isFarmland,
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

function buildTerrainMesh(): THREE.Mesh {
  const size = MAP_HALF * 2;
  const segs = 200;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color('#5a683a');
  const cHill = new THREE.Color('#6c7a48');
  const cFarm = new THREE.Color('#6a5e44');
  const cDirt = new THREE.Color('#77684e');
  const cRock = new THREE.Color('#6b6e61');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const trailDist = getDirtTrailDistance(x, z);
    const roadDist = Math.abs(x - getRoadCenterX(z));
    tmp.copy(cGrass).lerp(cHill, Math.min(1, Math.max(0, (y - 1.5) / 5.5)));

    if (isFarmland(x, z)) {
      const checker = ((Math.floor((x + 40) / 14) + Math.floor((z + 80) / 15)) % 2 === 0) ? 0.88 : 0.68;
      tmp.lerp(cFarm, checker);
    }
    if (trailDist < 2.2) {
      tmp.lerp(cDirt, 1 - trailDist / 2.2);
    }
    if (roadDist < ROAD_HALF_WIDTH + 1.1) {
      tmp.lerp(cDirt, 0.7);
    }
    if (y > 6.0) {
      tmp.lerp(cRock, Math.min(0.65, (y - 6.0) / 3.0));
    }

    // Subtle organic micro-variation
    const jitter = Math.sin(x * 0.43 + z * 0.37) * 0.035;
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

    // Center dashed stripe every other segment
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

function buildBuildings(colliders: ObstacleCollider[]): THREE.Group {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: '#b8b3a6', roughness: 0.92 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#6b473a', roughness: 0.88 });

  for (const b of COMPOUND_BUILDINGS) {
    const building = new THREE.Group();
    const y = getTerrainHeight(b.x, b.z);
    building.position.set(b.x, y, b.z);
    building.rotation.y = b.rotY;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wallMat);
    wall.position.y = b.h * 0.5;
    wall.castShadow = true;
    wall.receiveShadow = true;

    const roof = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.3, 0.35, b.d + 0.3), roofMat);
    roof.position.y = b.h + 0.175;
    roof.castShadow = true;
    roof.receiveShadow = true;

    building.add(wall, roof);
    group.add(building);

    colliders.push({
      x: b.x,
      z: b.z,
      radius: Math.max(b.w, b.d) * 0.55,
      height: b.h + 0.35,
    });
  }
  return group;
}

function isClearZone(x: number, z: number): boolean {
  if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 3.0) return true;
  if (getDirtTrailDistance(x, z) < 3.5) return true;
  if (isFarmland(x, z)) return true;
  for (const zone of CAPTURE_ZONES) {
    if (Math.hypot(x - zone.x, z - zone.z) < zone.radius + 3.5) return true;
  }
  if (Math.hypot(x + 144, z) < 24 || Math.hypot(x - 144, z) < 24) return true;
  for (const b of COMPOUND_BUILDINGS) {
    if (Math.hypot(x - b.x, z - b.z) < 5.5) return true;
  }
  return false;
}

interface NormalizedMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

type NormalizedAsset = NormalizedMeshPart[];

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
      geo.computeBoundingBox();
      if (geo.boundingBox) totalBox.union(geo.boundingBox);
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

export interface BattlefieldTerrain {
  colliders: ObstacleCollider[];
  terrainMesh: THREE.Mesh;
  update: (timeSec: number) => void;
  dispose: () => void;
}

function buildTallGrassGeometry(): THREE.BufferGeometry {
  // 8 spread-out tall grass blades per instance => 4x more tufts and 4x taller
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rootCol = new THREE.Color('#3a4722');
  const midCol = new THREE.Color('#5f6f39');
  const tipCol = new THREE.Color('#8e9d5d');

  const tuftOffsets: Array<[number, number, number]> = [
    [0, 0, 1.0],
    [0.38, 0.18, 0.92],
    [-0.35, 0.26, 0.88],
    [0.10, -0.38, 0.95],
    [-0.22, -0.30, 0.90],
    [0.44, -0.20, 0.85],
    [-0.45, -0.05, 0.94],
    [0.18, 0.42, 0.87],
  ];
  let vertOffset = 0;

  for (let t = 0; t < tuftOffsets.length; t++) {
    const [ox, oz, hScale] = tuftOffsets[t];
    const ang = t * 0.785398;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const w0 = 0.085;
    const w1 = 0.042;
    const h1 = 0.24 * hScale;
    const h2 = 0.48 * hScale;
    const lean = 0.09;

    const base = vertOffset;
    vertOffset += 5;
    positions.push(ox - sin * w0, 0, oz + cos * w0);
    positions.push(ox + sin * w0, 0, oz - cos * w0);
    positions.push(ox - sin * w1 + cos * (lean * 0.35), h1, oz + cos * w1 + sin * (lean * 0.35));
    positions.push(ox + sin * w1 + cos * (lean * 0.35), h1, oz - cos * w1 + sin * (lean * 0.35));
    positions.push(ox + cos * lean, h2, oz + sin * lean);

    colors.push(
      rootCol.r, rootCol.g, rootCol.b,
      rootCol.r, rootCol.g, rootCol.b,
      midCol.r, midCol.g, midCol.b,
      midCol.r, midCol.g, midCol.b,
      tipCol.r, tipCol.g, tipCol.b,
    );

    indices.push(
      base, base + 1, base + 2,
      base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildBattlefield(scene: THREE.Scene, signal: AbortSignal): BattlefieldTerrain {
  const colliders: ObstacleCollider[] = [];
  const root = new THREE.Group();
  const terrainMesh = buildTerrainMesh();
  root.add(terrainMesh, buildAsphaltRoad());
  scene.add(root);

  const natureGroup = new THREE.Group();
  scene.add(natureGroup);

  const rand = seededRandom(481516);
  const treePlacements: Array<{ x: number; z: number; scale: number; rotY: number; kind: number }> = [];
  const bushPlacements: Array<{ x: number; z: number; scale: number; rotY: number; kind: number }> = [];
  const rockPlacements: Array<{ x: number; z: number; scale: number; rotY: number; kind: number }> = [];

  // Lush leafy trees across 4x map (denser groves on hills/flanks, open sightlines on roads)
  for (let i = 0; i < 2800; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    const edgeBias = Math.max(Math.abs(x), Math.abs(z)) / MAP_HALF;
    const groveNoise = 0.55 + 0.45 * Math.sin(x * 0.04 + 0.4) * Math.cos(z * 0.04 - 0.3);
    const density = edgeBias > 0.5 ? 0.78 * groveNoise : 0.38 * groveNoise;
    if (rand() > density) continue;
    const scale = 0.9 + rand() * 0.75;
    treePlacements.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 6) });
    colliders.push({ x, z, radius: 0.42 * scale, height: 3.5 * scale });
  }

  // Scattered low dark-green bushes on the hills
  for (let i = 0; i < 850; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 4);
    const z = (rand() * 2 - 1) * (MAP_HALF - 4);
    if (isClearZone(x, z)) continue;
    bushPlacements.push({ x, z, scale: 0.55 + rand() * 0.55, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
  }

  for (let i = 0; i < 240; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 5);
    const z = (rand() * 2 - 1) * (MAP_HALF - 5);
    if (isClearZone(x, z)) continue;
    const scale = 0.55 + rand() * 0.65;
    rockPlacements.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
    colliders.push({ x, z, radius: 0.65 * scale, height: 1.1 * scale });
  }

  // Dense short grass carpet covering ~95% of the 4x terrain
  const grassTimeUniform = { value: 0 };
  const tallGrassGeo = buildTallGrassGeometry();
  const tallGrassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  tallGrassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassTimeUniform;
    shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float tipWeight = smoothstep(0.04, 0.48, position.y);
      vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      float sway = sin(uTime * 1.9 + instPos.x * 0.35 + instPos.z * 0.28) * 0.09 * tipWeight;
      transformed.x += sway;
      transformed.z += sway * 0.6;`,
    );
  };

  const tallGrassPositions: Array<{ x: number; z: number; sx: number; sy: number; rotY: number }> = [];
  for (let i = 0; i < 330000; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 2);
    const z = (rand() * 2 - 1) * (MAP_HALF - 2);
    if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.5) continue;
    if (getDirtTrailDistance(x, z) < 1.3) continue;
    tallGrassPositions.push({
      x,
      z,
      sx: 0.85 + rand() * 0.65,
      sy: 0.72 + rand() * 0.55,
      rotY: rand() * Math.PI * 2,
    });
  }

  const tallGrassInst = new THREE.InstancedMesh(tallGrassGeo, tallGrassMat, tallGrassPositions.length);
  tallGrassInst.castShadow = false;
  tallGrassInst.receiveShadow = true;
  tallGrassInst.frustumCulled = false;
  const grassDummy = new THREE.Object3D();
  for (let i = 0; i < tallGrassPositions.length; i++) {
    const g = tallGrassPositions[i];
    grassDummy.position.set(g.x, getTerrainHeight(g.x, g.z) - 0.03, g.z);
    grassDummy.rotation.set(0, g.rotY, 0);
    grassDummy.scale.set(g.sx, g.sy, g.sx);
    grassDummy.updateMatrix();
    tallGrassInst.setMatrixAt(i, grassDummy.matrix);
  }
  tallGrassInst.instanceMatrix.needsUpdate = true;
  natureGroup.add(tallGrassInst);

  const base = `${import.meta.env.BASE_URL}assets/compact-field/nature`;
  const loader = new GLTFLoader();
  const treeUrls = ['Tree1.glb', 'Tree2.glb', 'Tree3.glb', 'Tree4.glb', 'BirchTree_1.glb', 'BirchTree_2.glb'];
  const bushUrls = ['Bush1.glb', 'Bush2.glb', 'Bush3.glb'];
  const rockUrls = ['Rock1.glb', 'Rock2.glb', 'Rock3.glb'];

  void (async () => {
    const [trees, bushes, rocks] = await Promise.all([
      Promise.all(treeUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
      Promise.all(bushUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
      Promise.all(rockUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
    ]);
    if (signal.aborted) return;

    const dummy = new THREE.Object3D();
    const spawnInstanced = (
      assets: Array<NormalizedAsset | null>,
      items: Array<{ x: number; z: number; scale: number; rotY: number; kind: number }>,
      castShadow: boolean,
    ) => {
      for (let k = 0; k < assets.length; k++) {
        const asset = assets[k];
        if (!asset) continue;
        const subset = items.filter((p) => p.kind === k);
        if (!subset.length) continue;

        for (const part of asset) {
          const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
          inst.castShadow = castShadow;
          inst.receiveShadow = true;
          for (let idx = 0; idx < subset.length; idx++) {
            const item = subset[idx];
            dummy.position.set(item.x, getTerrainHeight(item.x, item.z) - 0.04, item.z);
            dummy.rotation.set(0, item.rotY, 0);
            dummy.scale.setScalar(item.scale);
            dummy.updateMatrix();
            inst.setMatrixAt(idx, dummy.matrix);
          }
          inst.instanceMatrix.needsUpdate = true;
          natureGroup.add(inst);
        }
      }
    };

    spawnInstanced(trees, treePlacements, true);
    spawnInstanced(bushes, bushPlacements, true);
    spawnInstanced(rocks, rockPlacements, true);
  })();

  return {
    colliders,
    terrainMesh,
    update(timeSec: number) {
      grassTimeUniform.value = timeSec;
    },
    dispose() {
      tallGrassGeo.dispose();
      tallGrassMat.dispose();
      scene.remove(root, natureGroup);
    },
  };
}
