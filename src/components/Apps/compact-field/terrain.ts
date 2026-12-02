import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SpatialGrid } from './spatialGrid';
import {
  BASE_BACK_X,
  BASE_CENTER_X,
  BASE_GATE_X,
  BASE_HALF_Z,
  BASE_PARK_X,
  BASE_SAFEZONES,
  CAPTURE_ZONES,
  COMPOUND_BUILDINGS,
  DIRT_HALF_WIDTH,
  DIRT_SEGMENTS,
  getDirtTrailDistance,
  getMilitaryBaseColliders,
  getRoadCenterX,
  getTerrainHeight,
  getZoneBiome,
  intersectSegmentVerticalCylinder,
  isFarmland,
  isInFactionSafezone,
  isWestStubbleField,
  MAP_HALF,
  ROAD_HALF_WIDTH,
  SPAWN_POINTS,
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
  const gx = x + MAP_HALF;
  const gz = z + MAP_HALF;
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
  const segs = 256;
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
    if (isInFactionSafezone(x, z, 'soviet') || isInFactionSafezone(x, z, 'germany')) {
      tmp.lerp(cDirt, 0.85);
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
  const steps = 420;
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

function addBuildingColliders(
  colliders: ObstacleCollider[],
  x: number,
  z: number,
  w: number,
  d: number,
  rotY: number,
  height: number,
) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const r = Math.max(0.32, Math.min(w, d) * 0.48);
  const nx = Math.max(1, Math.round(w / (r * 1.45)));
  const nz = Math.max(1, Math.round(d / (r * 1.45)));
  for (let ix = 0; ix < nx; ix++) {
    const lx = nx === 1 ? 0 : -(w * 0.5 - r) + (ix / (nx - 1)) * (w - 2 * r);
    for (let iz = 0; iz < nz; iz++) {
      const lz = nz === 1 ? 0 : -(d * 0.5 - r) + (iz / (nz - 1)) * (d - 2 * r);
      const wx = x + lx * cos + lz * sin;
      const wz = z - lx * sin + lz * cos;
      colliders.push({ x: wx, z: wz, radius: r, height });
    }
  }
}

function buildRuralBuildings(colliders: ObstacleCollider[]): THREE.Group {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: '#d4ccb8', roughness: 0.9 });
  const barnWoodMat = new THREE.MeshStandardMaterial({ color: '#7a452d', roughness: 0.88 });
  const warehouseWallMat = new THREE.MeshStandardMaterial({ color: '#7a807a', roughness: 0.86, metalness: 0.12 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: '#6b6f68', roughness: 0.92 });
  const brickWallMat = new THREE.MeshStandardMaterial({ color: '#8d5b4a', roughness: 0.92 });
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#5c5e57', roughness: 0.94 });
  const timberMat = new THREE.MeshStandardMaterial({ color: '#4d3a28', roughness: 0.88 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#6e3f33', roughness: 0.84, side: THREE.DoubleSide });
  const slateRoofMat = new THREE.MeshStandardMaterial({ color: '#42494d', roughness: 0.78, metalness: 0.18, side: THREE.DoubleSide });
  const chimneyMat = new THREE.MeshStandardMaterial({ color: '#7a4b3c', roughness: 0.9 });
  const darkRecessMat = new THREE.MeshStandardMaterial({ color: '#181a18', roughness: 0.95 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#4c6778', roughness: 0.3, metalness: 0.25 });

  for (const b of COMPOUND_BUILDINGS) {
    const kind = b.kind ?? 'cottage';
    const building = new THREE.Group();
    const cos = Math.cos(b.rotY);
    const sin = Math.sin(b.rotY);
    const sampleCornerY = (lx: number, lz: number) =>
      getTerrainHeight(b.x + lx * cos + lz * sin, b.z - lx * sin + lz * cos);
    const centerY = getTerrainHeight(b.x, b.z);
    const minCornerY = Math.min(
      centerY,
      sampleCornerY(-b.w * 0.5, -b.d * 0.5),
      sampleCornerY(b.w * 0.5, -b.d * 0.5),
      sampleCornerY(-b.w * 0.5, b.d * 0.5),
      sampleCornerY(b.w * 0.5, b.d * 0.5),
    );
    const y = centerY;
    const skirtDepth = Math.max(0.25, y - minCornerY + 0.22);
    building.position.set(b.x, y, b.z);
    building.rotation.y = b.rotY;

    let totalHeight = b.h + 0.8;

    if (kind === 'wall') {
      // Low brick/stone perimeter cover wall with pillars & coping cap
      const wallH = b.h;
      const body = new THREE.Mesh(new THREE.BoxGeometry(b.w, wallH + skirtDepth, b.d), brickWallMat);
      body.position.y = (wallH - skirtDepth) * 0.5;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.16, 0.14, b.d + 0.16), plinthMat);
      cap.position.y = wallH + 0.05;
      const endPillarGeo = new THREE.BoxGeometry(b.d + 0.26, wallH + skirtDepth + 0.18, b.d + 0.26);
      const pL = new THREE.Mesh(endPillarGeo, plinthMat);
      pL.position.set(-b.w * 0.5, (wallH - skirtDepth) * 0.5 + 0.08, 0);
      const pR = new THREE.Mesh(endPillarGeo, plinthMat);
      pR.position.set(b.w * 0.5, (wallH - skirtDepth) * 0.5 + 0.08, 0);
      building.add(body, cap, pL, pR);
      totalHeight = wallH + 0.15;
    } else if (kind === 'bunker') {
      // Reinforced concrete pillbox with dark firing embrasure slits & stepped roof slab
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.6, skirtDepth + 0.25, b.d + 0.6), concreteMat);
      plinth.position.y = (0.25 - skirtDepth) * 0.5;
      const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h * 0.58, b.d), concreteMat);
      lowerWall.position.y = 0.2 + b.h * 0.29;
      const slitBand = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.94, b.h * 0.2, b.d * 0.94), darkRecessMat);
      slitBand.position.y = 0.2 + b.h * 0.68;
      const cornerPostGeo = new THREE.BoxGeometry(0.62, b.h * 0.28, 0.62);
      for (const cx of [-b.w * 0.44, b.w * 0.44]) {
        for (const cz of [-b.d * 0.42, b.d * 0.42]) {
          const post = new THREE.Mesh(cornerPostGeo, concreteMat);
          post.position.set(cx, 0.2 + b.h * 0.7, cz);
          building.add(post);
        }
      }
      const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.5, 0.36, b.d + 0.5), slateRoofMat);
      roofSlab.position.y = 0.2 + b.h * 0.88;
      const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.78, 0.26, 8), concreteMat);
      cupola.position.set(0, 0.2 + b.h * 0.88 + 0.26, 0);
      building.add(plinth, lowerWall, slitBand, roofSlab, cupola);
      totalHeight = b.h + 0.55;
    } else if (kind === 'warehouse') {
      // Industrial corrugated warehouse / tank depot with buttress columns & barrel roof
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.35, skirtDepth + 0.22, b.d + 0.35), plinthMat);
      plinth.position.y = (0.22 - skirtDepth) * 0.5;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), warehouseWallMat);
      wall.position.y = b.h * 0.5 + 0.14;
      const pilasterGeo = new THREE.BoxGeometry(0.26, b.h + 0.08, b.d + 0.18);
      for (const px of [-b.w * 0.48, 0, b.w * 0.48]) {
        const p = new THREE.Mesh(pilasterGeo, plinthMat);
        p.position.set(px, b.h * 0.5 + 0.14, 0);
        building.add(p);
      }
      const roofH = 0.85;
      const roofBaseY = b.h + 0.14;
      const hw = b.w * 0.53;
      const hd = b.d * 0.54;
      const slopeLen = Math.hypot(hd, roofH);
      const slopeAngle = Math.atan2(roofH, hd);
      const slopeGeo = new THREE.BoxGeometry(hw * 2, 0.1, slopeLen);
      const rN = new THREE.Mesh(slopeGeo, slateRoofMat);
      rN.position.set(0, roofBaseY + roofH * 0.5, -hd * 0.5);
      rN.rotation.x = -slopeAngle;
      const rS = new THREE.Mesh(slopeGeo, slateRoofMat);
      rS.position.set(0, roofBaseY + roofH * 0.5, hd * 0.5);
      rS.rotation.x = slopeAngle;
      // Large cargo bay doors on both ends
      const bayDoorGeo = new THREE.BoxGeometry(0.16, b.h * 0.72, b.d * 0.52);
      const dL = new THREE.Mesh(bayDoorGeo, darkRecessMat);
      dL.position.set(-b.w * 0.5 - 0.02, b.h * 0.36 + 0.14, 0);
      const dR = new THREE.Mesh(bayDoorGeo, darkRecessMat);
      dR.position.set(b.w * 0.5 + 0.02, b.h * 0.36 + 0.14, 0);
      building.add(plinth, wall, rN, rS, dL, dR);
      totalHeight = b.h + roofH + 0.2;
    } else {
      // 'cottage' or 'barn' (pitched roof, gable ends, plinth extended into slope)
      const isBarn = kind === 'barn';
      const bodyMat = isBarn ? barnWoodMat : wallMat;
      const capMat = isBarn ? slateRoofMat : roofMat;

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.24, skirtDepth + 0.2, b.d + 0.24), plinthMat);
      plinth.position.y = (0.2 - skirtDepth) * 0.5;
      building.add(plinth);

      const wall = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), bodyMat);
      wall.position.y = b.h * 0.5 + 0.12;
      building.add(wall);

      const cornerGeo = new THREE.BoxGeometry(0.2, b.h + 0.06, 0.2);
      for (const cx of [-b.w * 0.5, b.w * 0.5]) {
        for (const cz of [-b.d * 0.5, b.d * 0.5]) {
          const post = new THREE.Mesh(cornerGeo, timberMat);
          post.position.set(cx, b.h * 0.5 + 0.12, cz);
          building.add(post);
        }
      }

      const roofH = isBarn ? 1.25 : 0.98;
      const roofBaseY = b.h + 0.12;
      const hw = b.w * 0.54;
      const hd = b.d * 0.56;
      const slopeLen = Math.hypot(hd, roofH);
      const slopeAngle = Math.atan2(roofH, hd);

      const slopeGeo = new THREE.BoxGeometry(hw * 2, 0.09, slopeLen);
      const roofNorth = new THREE.Mesh(slopeGeo, capMat);
      roofNorth.position.set(0, roofBaseY + roofH * 0.5, -hd * 0.5);
      roofNorth.rotation.x = -slopeAngle;
      const roofSouth = new THREE.Mesh(slopeGeo, capMat);
      roofSouth.position.set(0, roofBaseY + roofH * 0.5, hd * 0.5);
      roofSouth.rotation.x = slopeAngle;

      const ridge = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.06, 0.12, 0.16), timberMat);
      ridge.position.set(0, roofBaseY + roofH, 0);

      const gableGeo = new THREE.BufferGeometry();
      const gHalfD = b.d * 0.5;
      gableGeo.setAttribute('position', new THREE.Float32BufferAttribute([
        -b.w * 0.5, 0, -gHalfD, -b.w * 0.5, 0, gHalfD, -b.w * 0.5, roofH, 0,
        b.w * 0.5, 0, gHalfD, b.w * 0.5, 0, -gHalfD, b.w * 0.5, roofH, 0,
      ], 3));
      gableGeo.setIndex([0, 1, 2, 3, 4, 5]);
      gableGeo.computeVertexNormals();
      const gables = new THREE.Mesh(gableGeo, bodyMat);
      gables.position.y = roofBaseY;
      building.add(roofNorth, roofSouth, ridge, gables);

      if (isBarn) {
        const doubleDoor = new THREE.Mesh(new THREE.BoxGeometry(1.85, b.h * 0.68, 0.14), timberMat);
        doubleDoor.position.set(0, b.h * 0.34 + 0.12, b.d * 0.5 + 0.03);
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.0, b.h + 0.9, 12), concreteMat);
        silo.position.set(b.w * 0.5 + 1.05, (b.h + 0.9) * 0.5 - 0.1, -b.d * 0.2);
        const siloCap = new THREE.Mesh(new THREE.ConeGeometry(1.06, 0.65, 12), slateRoofMat);
        siloCap.position.set(b.w * 0.5 + 1.05, b.h + 0.9 + 0.22, -b.d * 0.2);
        building.add(doubleDoor, silo, siloCap);
      } else {
        const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 0.42), chimneyMat);
        chimney.position.set(b.w * 0.24, roofBaseY + roofH * 0.72, -b.d * 0.18);
        const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.24, 0.12), timberMat);
        doorFrame.position.set(0, 0.74, b.d * 0.5 + 0.02);
        const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.14, 0.14), chimneyMat);
        doorPanel.position.set(0, 0.7, b.d * 0.5 + 0.03);
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.14, 0.45), plinthMat);
        step.position.set(0, 0.07, b.d * 0.5 + 0.22);
        building.add(chimney, doorFrame, doorPanel, step);

        const addWindow = (wx: number, wy: number, wz: number, rotY: number) => {
          const win = new THREE.Group();
          win.position.set(wx, wy, wz);
          win.rotation.y = rotY;
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.58, 0.08), timberMat);
          const pane = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.44, 0.1), glassMat);
          const sill = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.07, 0.14), plinthMat);
          sill.position.y = -0.31;
          win.add(frame, pane, sill);
          building.add(win);
        };
        const winY = b.h * 0.56 + 0.12;
        addWindow(-b.w * 0.28, winY, b.d * 0.5 + 0.02, 0);
        addWindow(b.w * 0.28, winY, b.d * 0.5 + 0.02, 0);
        addWindow(-b.w * 0.24, winY, -b.d * 0.5 - 0.02, Math.PI);
        addWindow(b.w * 0.24, winY, -b.d * 0.5 - 0.02, Math.PI);
        addWindow(-b.w * 0.5 - 0.02, winY, 0, -Math.PI / 2);
        addWindow(b.w * 0.5 + 0.02, winY, 0, Math.PI / 2);
      }
      totalHeight = b.h + roofH + 0.2;
    }

    building.traverse((m) => {
      if (m instanceof THREE.Mesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });

    group.add(building);
    addBuildingColliders(colliders, b.x, b.z, b.w, b.d, b.rotY, totalHeight);
  }

  return group;
}

function buildMilitaryBases(colliders: ObstacleCollider[]): THREE.Group {
  const group = new THREE.Group();
  const baseY = 2.7;

  const compoundPadMat = new THREE.MeshStandardMaterial({ color: '#6b6f6a', roughness: 0.92, metalness: 0.04 });
  const asphaltMat = new THREE.MeshStandardMaterial({ color: '#2b2e31', roughness: 0.88, metalness: 0.05 });
  const lineMat = new THREE.MeshStandardMaterial({ color: '#e6e8e3', roughness: 0.7 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#5b6156', roughness: 0.88 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#3f443d', roughness: 0.9 });
  const quonsetMat = new THREE.MeshStandardMaterial({ color: '#4d5d36', roughness: 0.78 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#313638', roughness: 0.82 });
  const doorDarkMat = new THREE.MeshStandardMaterial({ color: '#17191a', roughness: 0.95 });
  const woodCrateMat = new THREE.MeshStandardMaterial({ color: '#8a633b', roughness: 0.88 });
  const ammoCaseMat = new THREE.MeshStandardMaterial({ color: '#4c5b37', roughness: 0.75 });
  const barrierMat = new THREE.MeshStandardMaterial({ color: '#e0b328', roughness: 0.6 });

  const quonsetGeo = new THREE.CylinderGeometry(2.35, 2.35, 5.0, 14, 1, false, 0, Math.PI);
  quonsetGeo.rotateZ(Math.PI / 2);

  const compLenX = BASE_BACK_X - BASE_GATE_X;
  const compSpanZ = BASE_HALF_Z * 2;
  const sideGateLen = BASE_HALF_Z - 5;
  const sideGateCenterZ = 5 + sideGateLen * 0.5;

  for (const faction of ['soviet', 'germany'] as const) {
    const s = faction === 'soviet' ? -1 : 1;
    const base = new THREE.Group();

    // 1. Walled Base Ground Pad (cement/gravel inside compound) & Asphalt Parking Area (inside base)
    const compPad = new THREE.Mesh(new THREE.BoxGeometry(compLenX, 0.08, compSpanZ), compoundPadMat);
    compPad.position.set(BASE_CENTER_X * s, baseY + 0.02, 0);
    compPad.receiveShadow = true;
    base.add(compPad);

    const parkPad = new THREE.Mesh(new THREE.BoxGeometry(14, 0.07, compSpanZ - 2), asphaltMat);
    parkPad.position.set(BASE_PARK_X * s, baseY + 0.03, 0);
    parkPad.receiveShadow = true;
    base.add(parkPad);

    // 2. Painted white parking bays INSIDE the walled base for each spawn slot
    for (const slot of SPAWN_POINTS[faction]) {
      const bayW = 3.8;
      const bayL = 4.6;
      const lineT = 0.09;
      const lineY = baseY + 0.07;
      const topLine = new THREE.Mesh(new THREE.BoxGeometry(bayL, 0.015, lineT), lineMat);
      topLine.position.set(slot.x, lineY, slot.z - bayW * 0.5);
      const botLine = new THREE.Mesh(new THREE.BoxGeometry(bayL, 0.015, lineT), lineMat);
      botLine.position.set(slot.x, lineY, slot.z + bayW * 0.5);
      const backLine = new THREE.Mesh(new THREE.BoxGeometry(lineT, 0.015, bayW), lineMat);
      backLine.position.set(slot.x + (bayL * 0.5) * s, lineY, slot.z);
      const wheelStop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 1.9), pillarMat);
      wheelStop.position.set(slot.x + 1.55 * s, baseY + 0.11, slot.z);
      wheelStop.castShadow = true;
      base.add(topLine, botLine, backLine, wheelStop);
    }

    // 3. Base perimeter walls (gate opening at x = BASE_GATE_X*s, z in [-5, 5])
    const addWallSeg = (x: number, z: number, w: number, d: number) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 2.0, d), wallMat);
      wall.position.set(x, baseY + 1.0, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      base.add(wall);
    };
    addWallSeg(BASE_BACK_X * s, 0, 0.5, compSpanZ);
    addWallSeg(BASE_CENTER_X * s, -BASE_HALF_Z, compLenX, 0.5);
    addWallSeg(BASE_CENTER_X * s, BASE_HALF_Z, compLenX, 0.5);
    addWallSeg(BASE_GATE_X * s, -sideGateCenterZ, 0.5, sideGateLen);
    addWallSeg(BASE_GATE_X * s, sideGateCenterZ, 0.5, sideGateLen);

    // Guardhouse & raised barrier arm at main gate
    const guardHouse = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.8, 1.7), pillarMat);
    guardHouse.position.set((BASE_GATE_X - 0.6) * s, baseY + 0.9, 5.8);
    guardHouse.castShadow = true;
    const barrierPost = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.9, 0.22), pillarMat);
    barrierPost.position.set((BASE_GATE_X - 0.6) * s, baseY + 0.45, 4.7);
    const barrierArm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 4.4), barrierMat);
    barrierArm.position.set((BASE_GATE_X - 0.6) * s, baseY + 2.2, 3.2);
    barrierArm.rotation.x = 0.95;
    base.add(guardHouse, barrierPost, barrierArm);

    // 4. Four corner watchtowers (open 4-post frame, X-braces, deck, parapet, 4 roof posts, stairs)
    for (const wx of [BASE_GATE_X * s, BASE_BACK_X * s]) {
      for (const wz of [-BASE_HALF_Z, BASE_HALF_Z]) {
        const tower = new THREE.Group();
        tower.position.set(wx, baseY, wz);

        const legGeo = new THREE.BoxGeometry(0.16, 2.6, 0.16);
        for (const lx of [-0.72, 0.72]) {
          for (const lz of [-0.72, 0.72]) {
            const leg = new THREE.Mesh(legGeo, pillarMat);
            leg.position.set(lx, 1.3, lz);
            tower.add(leg);
          }
        }

        const braceGeo = new THREE.BoxGeometry(0.08, 2.7, 0.08);
        for (const sideZ of [-0.72, 0.72]) {
          const b1 = new THREE.Mesh(braceGeo, pillarMat);
          b1.position.set(0, 1.3, sideZ);
          b1.rotation.z = 0.52;
          const b2 = new THREE.Mesh(braceGeo, pillarMat);
          b2.position.set(0, 1.3, sideZ);
          b2.rotation.z = -0.52;
          tower.add(b1, b2);
        }
        for (const sideX of [-0.72, 0.72]) {
          const b1 = new THREE.Mesh(braceGeo, pillarMat);
          b1.position.set(sideX, 1.3, 0);
          b1.rotation.x = 0.52;
          const b2 = new THREE.Mesh(braceGeo, pillarMat);
          b2.position.set(sideX, 1.3, 0);
          b2.rotation.x = -0.52;
          tower.add(b1, b2);
        }

        const deck = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 2.1), wallMat);
        deck.position.y = 2.62;
        tower.add(deck);

        const paraLR = new THREE.BoxGeometry(1.96, 0.65, 0.12);
        const paraFB = new THREE.BoxGeometry(0.12, 0.65, 1.96);
        const pN = new THREE.Mesh(paraLR, quonsetMat);
        pN.position.set(0, 3.02, -0.92);
        const pS = new THREE.Mesh(paraLR, quonsetMat);
        pS.position.set(0, 3.02, 0.92);
        const pE = new THREE.Mesh(paraFB, quonsetMat);
        pE.position.set(0.92, 3.02, 0);
        const pW = new THREE.Mesh(paraFB, quonsetMat);
        pW.position.set(-0.92, 3.02, 0);
        tower.add(pN, pS, pE, pW);

        const postGeo = new THREE.BoxGeometry(0.1, 0.95, 0.1);
        for (const px of [-0.9, 0.9]) {
          for (const pz of [-0.9, 0.9]) {
            const post = new THREE.Mesh(postGeo, pillarMat);
            post.position.set(px, 3.55, pz);
            tower.add(post);
          }
        }

        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.68, 0.72, 4), roofMat);
        cap.position.y = 4.35;
        cap.rotation.y = Math.PI / 4;
        tower.add(cap);

        const inward = wx === BASE_BACK_X * s ? -s : s;
        const stair = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.12, 0.55), quonsetMat);
        stair.position.set(inward * 1.15, 1.35, 0);
        stair.rotation.z = -0.82 * inward;
        tower.add(stair);

        tower.traverse((m) => {
          m.castShadow = true;
          m.receiveShadow = true;
        });
        base.add(tower);
      }
    }

    // 5. Three arched Quonset hangars at back of base
    for (const [hx, hz, rotY] of [
      [(BASE_BACK_X - 7) * s, -13, 0],
      [(BASE_BACK_X - 7) * s, 13, 0],
      [(BASE_BACK_X - 6) * s, 0, Math.PI / 2],
    ] as const) {
      const hut = new THREE.Group();
      hut.position.set(hx, baseY + 0.04, hz);
      hut.rotation.y = rotY;
      const shell = new THREE.Mesh(quonsetGeo, quonsetMat);
      shell.rotation.y = Math.PI / 2;
      shell.castShadow = true;
      shell.receiveShadow = true;
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.6, 5.08), doorDarkMat);
      door.position.y = 0.8;
      hut.add(shell, door);
      base.add(hut);
    }

    // 6. Helipad (H) in central yard
    const helipad = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.05, 5.5), pillarMat);
    helipad.position.set((BASE_CENTER_X + 2) * s, baseY + 0.05, 0);
    helipad.receiveShadow = true;
    const hLeft = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 2.6), lineMat);
    hLeft.position.set((BASE_CENTER_X + 1.1) * s, baseY + 0.08, 0);
    const hRight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 2.6), lineMat);
    hRight.position.set((BASE_CENTER_X + 2.9) * s, baseY + 0.08, 0);
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.02, 0.32), lineMat);
    hBar.position.set((BASE_CENTER_X + 2) * s, baseY + 0.08, 0);
    base.add(helipad, hLeft, hRight, hBar);

    // 7. Wooden supply crates & 105-mm ammo cases tucked at back corners
    for (const cz of [-19.5, 19.5]) {
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.72, 0.9), woodCrateMat);
      c1.position.set((BASE_BACK_X - 4) * s, baseY + 0.36, cz);
      c1.castShadow = true;
      const ammo1 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.32, 0.45), ammoCaseMat);
      ammo1.position.set((BASE_BACK_X - 5.5) * s, baseY + 0.16, cz);
      ammo1.castShadow = true;
      base.add(c1, ammo1);
    }

    group.add(base);
  }

  colliders.push(...getMilitaryBaseColliders());
  return group;
}

function isInsideBuilding(x: number, z: number, margin = 0.75): boolean {
  for (let i = 0; i < COMPOUND_BUILDINGS.length; i++) {
    const b = COMPOUND_BUILDINGS[i];
    const dx = x - b.x;
    const dz = z - b.z;
    const cos = Math.cos(b.rotY);
    const sin = Math.sin(b.rotY);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    if (Math.abs(lx) < b.w * 0.5 + margin && Math.abs(lz) < b.d * 0.5 + margin) {
      return true;
    }
  }
  return false;
}

function isClearZone(x: number, z: number): boolean {
  if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 3.4) return true;
  if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH + 2.4) return true;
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

function configureFoliageMaterial(mat: THREE.Material) {
  if (!(mat instanceof THREE.MeshStandardMaterial) || mat.alphaTest <= 0 || mat.userData.foliageConfigured) {
    return;
  }
  mat.userData.foliageConfigured = true;
  mat.side = THREE.DoubleSide;
  mat.alphaTest = Math.min(mat.alphaTest, 0.28);
  mat.roughness = Math.max(mat.roughness, 0.85);
  mat.customProgramCacheKey = () => 'compact-field-foliage-v1';
  mat.onBeforeCompile = (shader) => {
    // Keep outward radial crown normals unflipped on backfaces so double-sided leaf cards don't turn pitch-dark.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
      #ifdef FLAT_SHADED
        vec3 fdx = dFdx( vViewPosition );
        vec3 fdy = dFdy( vViewPosition );
        vec3 normal = normalize( cross( fdx, fdy ) );
      #else
        vec3 normal = normalize( vNormal );
      #endif
      vec3 nonPerturbedNormal = normal;`,
    );
    // Compensate mipmap alpha averaging on thin leaf cards so distant trees keep full canopies.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `#ifdef USE_MAP
        vec2 foliageMapSize = vec2(textureSize(map, 0));
        vec2 foliageDx = dFdx(vMapUv * foliageMapSize);
        vec2 foliageDy = dFdy(vMapUv * foliageMapSize);
        float foliageMip = max(0.0, 0.5 * log2(max(dot(foliageDx, foliageDx), dot(foliageDy, foliageDy))));
        diffuseColor.a *= 1.0 + clamp(foliageMip, 0.0, 3.0) * 0.35;
      #endif
      #include <alphatest_fragment>`,
    );
  };
  mat.needsUpdate = true;
}

function disposeMaterialSet(materials: Iterable<THREE.Material>) {
  const textures = new Set<THREE.Texture>();
  const bitmaps = new Set<ImageBitmap>();
  for (const mat of materials) {
    for (const value of Object.values(mat)) {
      if (value instanceof THREE.Texture) {
        textures.add(value);
        if (value.image instanceof ImageBitmap) bitmaps.add(value.image);
      }
    }
    mat.dispose();
  }
  textures.forEach((t) => t.dispose());
  bitmaps.forEach((b) => b.close());
}

function disposeNormalizedAssets(assets: ReadonlyArray<NormalizedAsset | null>) {
  const materials = new Set<THREE.Material>();
  for (const asset of assets) {
    if (!asset) continue;
    for (const part of asset) {
      part.geometry.dispose();
      for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
        materials.add(mat);
      }
    }
  }
  disposeMaterialSet(materials);
}

function disposeObjectTree(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geometries.add(obj.geometry);
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      materials.add(mat);
    }
  });
  geometries.forEach((g) => g.dispose());
  disposeMaterialSet(materials);
}

function normalizeAsset(root: THREE.Object3D, alignToGround = true): NormalizedAsset | null {
  root.updateWorldMatrix(true, true);
  const parts: NormalizedAsset = [];
  const totalBox = new THREE.Box3();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geo = obj.geometry.clone();
    geo.applyMatrix4(obj.matrixWorld);
    fixGeometryWinding(geo, obj.matrixWorld.determinant() < 0);
    if (alignToGround) {
      geo.computeBoundingBox();
      if (geo.boundingBox) totalBox.union(geo.boundingBox);
    }
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (alignToGround) {
        mat.side = THREE.DoubleSide;
      }
      configureFoliageMaterial(mat);
    }
    parts.push({ geometry: geo, material: obj.material });
  });
  if (alignToGround && Number.isFinite(totalBox.min.y) && totalBox.min.y !== 0) {
    for (const part of parts) part.geometry.translate(0, -totalBox.min.y, 0);
  }
  return parts.length ? parts : null;
}

async function loadNormalizedAsset(loader: GLTFLoader, url: string): Promise<NormalizedAsset | null> {
  try {
    return normalizeAsset((await loader.loadAsync(url)).scene);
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
    isTracer?: boolean,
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
    // Golden-angle spiral distribution inside a compact 0.52u-diameter clump
    const radius = 0.02 + Math.sqrt((t + 0.5) / bladesPerTuft) * 0.25;
    const posAng = t * 2.399963;
    const ox = Math.cos(posAng) * radius;
    const oz = Math.sin(posAng) * radius;
    const hScale = 0.80 + ((t * 37) % 10) * 0.032;

    const ang = t * 1.31;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const w0 = 0.022;
    const h2 = 0.245 * hScale;
    const lean = 0.045 + (t % 4) * 0.012;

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

// Keep the original placement indices and seeded scales in sync with the server.
const TREE_SPECIES_SCALE = [0.95, 0.85, 0.85, 0.72, 1.0, 0.95] as const;
const TREE_VARIANTS = [
  ['Oak', 'Tree1.glb'], ['Poplar', 'Tree2.glb'], ['Pine', 'Tree2.glb'],
  ['Hornbeam', 'Tree4.glb'], ['Birch', 'BirchTree_1.glb'], ['Sapling', 'BirchTree_2.glb'],
] as const;
const BUSH_VARIANTS = [
  ['Hazel', 'Bush1.glb'], ['Bush', 'Bush2.glb'], ['Scrub', 'Bush3.glb'],
] as const;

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
    buildMilitaryBases(colliders),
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
    mgHitsLeft: number;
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
      mgHitsLeft: 12,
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
      mgHitsLeft: 12,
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
    bushPlacements.push(createPlant(x, z, scale, rand() * Math.PI * 2, Math.floor(rand() * 3), 0.32 * scale, 'bush', 1.1 * scale));
  }

  // 4. Individual scattered rocks + boulder cover clusters for hull-down tank hiding
  for (let i = 0; i < 1100; i++) {
    const x = (rand() * 2 - 1) * (MAP_HALF - 5);
    const z = (rand() * 2 - 1) * (MAP_HALF - 5);
    if (isClearZone(x, z)) continue;
    if (getTerrainHeight(x, z) < 2.2 && rand() > 0.4) continue;
    const scale = 0.28 + rand() * 0.34;
    rockPlacements.push({ x, z, scale, rotY: rand() * Math.PI * 2, kind: Math.floor(rand() * 3) });
    colliders.push({ x, z, radius: 0.50 * scale, height: 0.82 * scale });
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

  const CHUNKS = 20;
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

  const isNearRock = (x: number, z: number) => {
    for (let i = 0; i < rockPlacements.length; i++) {
      const r = rockPlacements[i];
      const rad = 0.55 * r.scale;
      const dx = x - r.x;
      const dz = z - r.z;
      if (dx * dx + dz * dz < rad * rad) return true;
    }
    return false;
  };

  // Jittered grid for grass coverage across all non-road / non-building / non-wheat land
  const GRASS_STEP = 0.48;
  const grassSpan = MAP_HALF - 2;
  for (let gx = -grassSpan; gx <= grassSpan; gx += GRASS_STEP) {
    for (let gz = -grassSpan; gz <= grassSpan; gz += GRASS_STEP) {
      const x = gx + (rand() - 0.5) * GRASS_STEP * 0.92;
      const z = gz + (rand() - 0.5) * GRASS_STEP * 0.92;
      if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.45) continue;
      if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.15) continue;
      if (isInsideBuilding(x, z)) continue;
      if (isNearRock(x, z)) continue;
      if (isInFactionSafezone(x, z, 'soviet') || isInFactionSafezone(x, z, 'germany')) continue;

      const biome = getZoneBiome(x, z);
      if (biome === 'farmland') continue;

      const cxIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / chunkSize)));
      const czIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / chunkSize)));
      grassBuckets[czIdx * CHUNKS + cxIdx].push({
        x,
        z,
        sx: 1.12 + rand() * 0.48,
        sy: 0.8 + rand() * 0.44,
        rotY: rand() * Math.PI * 2,
        color: biome === 'forest' ? colDeepOlive : colOlive,
      });
    }
  }

  // Shuffle each grass chunk so distance-based prefix culling stays spatially uniform
  for (let b = 0; b < grassBuckets.length; b++) {
    const bucket = grassBuckets[b];
    for (let i = bucket.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = bucket[i];
      bucket[i] = bucket[j];
      bucket[j] = tmp;
    }
  }

  // Rowed wheat plots in farmland biome
  for (let i = 0; i < 260000; i++) {
    let x = (rand() * 2 - 1) * (MAP_HALF - 2);
    let z = (rand() * 2 - 1) * (MAP_HALF - 2);
    const biome = getZoneBiome(x, z);
    if (biome !== 'farmland') continue;

    if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.45) continue;
    if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.15) continue;
    if (isInsideBuilding(x, z)) continue;

    const plot = getWheatPlotInfo(x, z);
    if (plot.inBorder) continue;
    // Align wheat into crisp parallel furrow rows within each plot
    if (plot.rowsAlongX) {
      z = Math.round(z / WHEAT_ROW_SPACING) * WHEAT_ROW_SPACING + (rand() - 0.5) * 0.14;
    } else {
      x = Math.round(x / WHEAT_ROW_SPACING) * WHEAT_ROW_SPACING + (rand() - 0.5) * 0.14;
    }
    if (getWheatPlotInfo(x, z).inBorder) continue;
    if (Math.abs(x - getRoadCenterX(z)) < ROAD_HALF_WIDTH + 0.45) continue;
    if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.15) continue;
    if (isInsideBuilding(x, z)) continue;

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
    const plantPack = loader.loadAsync(`${base}/gravel-rally-spring.glb`).then(
      (gltf) => gltf.scene,
      () => null,
    );
    const loadPlants = (variants: ReadonlyArray<readonly [string, string]>) =>
      Promise.all(variants.map(async ([species, fallback]) => {
        const plant = (await plantPack)?.getObjectByName(species);
        // Packed models already have their pivot at the foot of the trunk.
        return (plant && normalizeAsset(plant, false))
          || loadNormalizedAsset(loader, `${base}/${fallback}`);
      }));
    const [trees, bushes, rocks] = await Promise.all([
      loadPlants(TREE_VARIANTS),
      loadPlants(BUSH_VARIANTS),
      Promise.all(rockUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
    ]);
    const packedScene = await plantPack;
    if (packedScene) {
      packedScene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    if (signal.aborted) {
      disposeNormalizedAssets([...trees, ...bushes, ...rocks]);
      return;
    }

    const dummy = new THREE.Object3D();
    const NATURE_CHUNKS = 8;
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
    testSoftObstacleSegment(ax, ay, az, bx, by, bz, isTracer = false) {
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
        onHit: () => {
          if (isTracer) {
            bestPlant.mgHitsLeft -= 1;
            if (bestPlant.mgHitsLeft > 0) return;
          }
          knockPlant(bestPlant, bx - ax, bz - az);
        },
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
            // Instances are already shuffled, so a prefix stays evenly scattered.
            const density = 1 - 0.60 * THREE.MathUtils.smoothstep(Math.sqrt(distanceSq), 42, 85);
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
            if (plant.state !== 'standing' || plant.instIdx < 0 || plant.kindTag === 'bush') continue;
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
          plant.mgHitsLeft = 12;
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
      disposeObjectTree(root);
      disposeObjectTree(natureGroup);
      tallGrassGeo.dispose();
      tallGrassMat.dispose();
      wheatGeo.dispose();
      wheatMat.dispose();
      scene.remove(root, natureGroup);
    },
  };
}
