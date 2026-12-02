import * as THREE from 'three';
import type { createViewportOcclusion } from './viewportOcclusion';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchCachedModelBuffer } from './gltfCache';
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
  FARMLAND_RECTS,
  getDirtTrailDistance,
  getMilitaryBaseColliders,
  getCompoundBuildingColliders,
  isInsideBuilding,
  getRoadCenterX,
  getTerrainHeight,
  getZoneBiome,
  intersectSegmentVerticalCylinder,
  isFarmland,
  isInFactionSafezone,
  isWestStubbleField,
  MAP_HALF,
  ROAD_CURVE,
  ROAD_HALF_WIDTH,
  SPAWN_POINTS,
  TERRAIN_SEGMENTS,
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
  const segs = TERRAIN_SEGMENTS;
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
      tmp.lerp(cDirt, THREE.MathUtils.clamp(1 - trailDist / (DIRT_HALF_WIDTH + 1.1), 0, 1));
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
    map: buildRoadTexture(),
    roughness: 0.96,
    metalness: 0.02,
  });
  // Draw the thin markings at screen resolution on the same ground as the road.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.roadMarkingColor = { value: new THREE.Color('#c4b88e') };
    shader.fragmentShader = ('uniform vec3 roadMarkingColor;\n' + shader.fragmentShader)
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', [
        '#include <color_fragment>',
        'vec4 roadPaint = texture2D(map, vMapUv);',
        'diffuseColor.rgb = mix(diffuseColor.rgb, roadPaint.rgb, roadPaint.a);',
        `vec2 roadPosition = (vMapUv - 0.5) * vec2(${MAP_HALF * 2}.0, -${MAP_HALF * 2}.0);`,
        `float roadCenter = ${ROAD_CURVE.broadAmplitude}.0 * sin(roadPosition.y * ${ROAD_CURVE.broadFrequency}) + ${ROAD_CURVE.shortAmplitude}.0 * sin(roadPosition.y * ${ROAD_CURVE.shortFrequency});`,
        'float lateral = roadPosition.x - roadCenter;',
        'vec2 dashEdge = vec2(abs(lateral) - 0.12, abs(mod(roadPosition.y, 1.6) - 0.8) - 0.24);',
        'vec2 pixel = max(vec2(fwidth(lateral), fwidth(roadPosition.y)) * 0.5, vec2(0.001));',
        'vec2 dash = 1.0 - smoothstep(-pixel, pixel, dashEdge);',
        'diffuseColor.rgb = mix(diffuseColor.rgb, roadMarkingColor, dash.x * dash.y * roadPaint.a);',
      ].join('\n'));
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function buildRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const context = canvas.getContext('2d')!;
  const scale = canvas.width / (MAP_HALF * 2);
  context.setTransform(scale, 0, 0, scale, canvas.width * 0.5, canvas.height * 0.5);
  context.lineCap = 'round';

  for (const [ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH] of DIRT_SEGMENTS) {
    context.beginPath();
    context.moveTo(ax, az);
    context.lineTo(bx, bz);
    context.lineWidth = halfWidth * 2;
    context.strokeStyle = '#695942';
    context.stroke();
  }

  context.beginPath();
  context.moveTo(getRoadCenterX(-MAP_HALF - 1), -MAP_HALF - 1);
  for (let z = -MAP_HALF; z <= MAP_HALF + 1; z++) {
    context.lineTo(getRoadCenterX(z), z);
  }
  context.lineCap = 'butt';
  context.lineJoin = 'round';
  context.lineWidth = ROAD_HALF_WIDTH * 2;
  context.strokeStyle = '#333638';
  context.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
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

const BASE_PAD_HEIGHT = 2.7;
const QUONSET_HANGAR_MODEL = 'Rural_QuonsetHut_1';

function fitBuilding(source: THREE.Object3D, w: number, h: number, d: number): THREE.Group {
  const model = source.clone();
  model.position.set(0, 0, 0);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());

  const fitted = new THREE.Group();
  fitted.add(model);
  fitted.name = source.name;
  model.position.set(-center.x, -bounds.min.y, -center.z);
  fitted.scale.set(w / size.x, h / size.y, d / size.z);
  fitted.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  return fitted;
}

function placeRuralBuildings(group: THREE.Group, baseHangars: THREE.Group, pack: THREE.Object3D) {
  const names = new Set([...COMPOUND_BUILDINGS.map((b) => b.model), QUONSET_HANGAR_MODEL]);
  const sources = new Map<string, THREE.Object3D>();
  for (const name of names) {
    const source = pack.getObjectByName(name);
    if (!source) throw new Error(`Missing rural building model: ${name}`);
    sources.set(name, source);
  }

  for (const b of COMPOUND_BUILDINGS) {
    const fitted = fitBuilding(sources.get(b.model)!, b.w, b.h, b.d);
    fitted.position.set(b.x, getTerrainHeight(b.x, b.z) - 0.045, b.z);
    fitted.rotation.y = b.rotY;
    group.add(fitted);
  }

  const hangar = sources.get(QUONSET_HANGAR_MODEL)!;
  for (const side of [-1, 1]) {
    for (const z of [-13, 0, 13]) {
      const fitted = fitBuilding(hangar, 4.7, 2.35, 5);
      fitted.position.set(side * (BASE_BACK_X - (z === 0 ? 6 : 7)), BASE_PAD_HEIGHT + 0.055, z);
      fitted.rotation.y = -side * Math.PI / 2;
      baseHangars.add(fitted);
    }
  }
}

function buildMilitaryBases(colliders: ObstacleCollider[]): THREE.Group {
  const group = new THREE.Group();
  const baseY = BASE_PAD_HEIGHT;

  const compoundPadMat = new THREE.MeshStandardMaterial({ color: '#6b6f6a', roughness: 0.92, metalness: 0.04 });
  const asphaltMat = new THREE.MeshStandardMaterial({ color: '#2b2e31', roughness: 0.88, metalness: 0.05 });
  const lineMat = new THREE.MeshStandardMaterial({ color: '#e6e8e3', roughness: 0.7 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#5b6156', roughness: 0.88 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#3f443d', roughness: 0.9 });
  const quonsetMat = new THREE.MeshStandardMaterial({ color: '#4d5d36', roughness: 0.78 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#313638', roughness: 0.82 });
  const woodCrateMat = new THREE.MeshStandardMaterial({ color: '#8a633b', roughness: 0.88 });
  const ammoCaseMat = new THREE.MeshStandardMaterial({ color: '#4c5b37', roughness: 0.75 });
  const barrierMat = new THREE.MeshStandardMaterial({ color: '#e0b328', roughness: 0.6 });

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

    // 5. Helipad (H) in central yard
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

    // 6. Wooden supply crates & 105-mm ammo cases tucked at back corners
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
    if (obj instanceof THREE.InstancedMesh) obj.dispose();
    geometries.add(obj.geometry);
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      materials.add(mat);
    }
  });
  geometries.forEach((g) => g.dispose());
  disposeMaterialSet(materials);
}

function normalizeAsset(
  root: THREE.Object3D,
  alignToGround = true,
  materialSource?: THREE.Object3D,
): NormalizedAsset | null {
  root.updateWorldMatrix(true, true);
  const parts: NormalizedAsset = [];
  const totalBox = new THREE.Box3();
  let missingMaterial = false;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const source = materialSource ? materialSource.getObjectByName(obj.name) : obj;
    if (!(source instanceof THREE.Mesh)) {
      missingMaterial = true;
      return;
    }
    const geo = obj.geometry.clone();
    geo.applyMatrix4(obj.matrixWorld);
    fixGeometryWinding(geo, obj.matrixWorld.determinant() < 0);
    if (alignToGround) {
      geo.computeBoundingBox();
      if (geo.boundingBox) totalBox.union(geo.boundingBox);
    }
    for (const mat of Array.isArray(source.material) ? source.material : [source.material]) {
      if (alignToGround) {
        mat.side = THREE.DoubleSide;
      }
      configureFoliageMaterial(mat);
    }
    parts.push({ geometry: geo, material: source.material });
  });
  if (missingMaterial) {
    for (const { geometry } of parts) geometry.dispose();
    return null;
  }
  if (alignToGround && Number.isFinite(totalBox.min.y) && totalBox.min.y !== 0) {
    for (const part of parts) part.geometry.translate(0, -totalBox.min.y, 0);
  }
  return parts.length ? parts : null;
}

async function loadNormalizedAsset(loader: GLTFLoader, url: string): Promise<NormalizedAsset | null> {
  try {
    const buffer = await fetchCachedModelBuffer(url);
    return normalizeAsset((await loader.parseAsync(buffer, '')).scene);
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
  setRuralBuildings: (pack: THREE.Object3D) => void;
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

function buildScaledGrassGeometry(bladesPerTuft: number, bladeWidth: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rootCol = new THREE.Color('#4a5a26');
  const tipCol = new THREE.Color('#a4be4d');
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
    const w0 = 0.022 * bladeWidth;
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

function buildWheatGeometry(stalksPerClump: number, stalkWidth: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const stemRootCol = new THREE.Color('#8c6f30');
  const stemTopCol = new THREE.Color('#c8a852');
  const earBaseCol = new THREE.Color('#e2c46a');
  const earTipCol = new THREE.Color('#f7e6a0');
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
  occlusion: Pick<ReturnType<typeof createViewportOcclusion>, 'add' | 'markOccluders'>,
  onPlantKnocked?: (key: number, dirX: number, dirZ: number) => void,
): BattlefieldTerrain {
  const colliders = getCompoundBuildingColliders();
  const ruralBuildings = new THREE.Group();
  ruralBuildings.name = 'Rural buildings';
  const baseHangars = new THREE.Group();
  baseHangars.name = 'Base hangars';
  const root = new THREE.Group();
  const terrainMesh = buildTerrainMesh();
  const utilityPoles = buildUtilityPoles();
  root.add(
    terrainMesh,
    ruralBuildings,
    buildMilitaryBases(colliders),
    baseHangars,
  );
  occlusion.markOccluders(root);
  root.add(utilityPoles.group);
  scene.add(root);

  const natureGroup = new THREE.Group();
  scene.add(natureGroup);
  const plantDetailChunks = new Map<number, {
    x: number;
    z: number;
    near: THREE.Group;
    far: THREE.Group;
    bounds: THREE.Box3;
  }>();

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

  // 5. Keep rooted cover at every distance and simplify individual tufts farther away.
  const grassTimeUniform = { value: 0 };

  const attachWind = (mat: THREE.MeshLambertMaterial, swayAmp: number, tipMin: number, tipMax: number) => {
    mat.customProgramCacheKey = () => `compact-field-wind-${swayAmp}-${tipMin}-${tipMax}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassTimeUniform;
      shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float tipWeight = smoothstep(${tipMin.toFixed(2)}, ${tipMax.toFixed(2)}, position.y);
        float sway = sin(uTime * 1.8 + instPos.x * 0.4 + instPos.z * 0.32) * ${swayAmp.toFixed(3)} * tipWeight;
        transformed.x += sway;
        transformed.z += sway * 0.6;`,
      );
    };
  };

  const tallGrassGeo = buildScaledGrassGeometry(32, 1);
  const farGrassGeo = buildScaledGrassGeometry(8, 3);
  const tallGrassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWind(tallGrassMat, 0.032, 0.02, 0.18);

  const wheatGeo = buildWheatGeometry(16, 1);
  const farWheatGeo = buildWheatGeometry(5, 2.5);
  const wheatMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWind(wheatMat, 0.048, 0.04, 0.36);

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

  const rockGrid = new SpatialGrid<(typeof rockPlacements)[number]>(6);
  for (let i = 0; i < rockPlacements.length; i++) {
    rockGrid.insert(rockPlacements[i]);
  }
  const rockQueryOut: Array<(typeof rockPlacements)[number]> = [];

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
  const GRASS_STEP = 0.78;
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
        sx: 1.45 + rand() * 0.55,
        sy: 0.8 + rand() * 0.44,
        rotY: rand() * Math.PI * 2,
        color: biome === 'forest' ? colDeepOlive : colOlive,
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
  const WHEAT_ALONG_STEP = 0.46;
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
        if (getDirtTrailDistance(x, z) < DIRT_HALF_WIDTH - 0.1) continue;
        if (isInsideBuilding(x, z)) continue;
        if (isNearRock(x, z)) continue;

        const plot = getWheatPlotInfo(x, z);
        if (plot.inBorder) continue;

        // Per-plot height variation: 0.6m - 1.5m in-game scale (0.58 - 1.15 world scale)
        const plotHeightBoost = plot.shadeIdx === 0 ? 1.02 : plot.shadeIdx === 1 ? 0.88 : 0.74;
        const baseSy = isStubble ? 0.52 + rand() * 0.24 : plotHeightBoost * (0.80 + rand() * 0.34);

        const cxIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((x + MAP_HALF) / chunkSize)));
        const czIdx = Math.min(CHUNKS - 1, Math.max(0, Math.floor((z + MAP_HALF) / chunkSize)));
        wheatBuckets[czIdx * CHUNKS + cxIdx].push({
          x,
          z,
          sx: 1.02 + rand() * 0.30,
          sy: baseSy,
          rotY: rand() * Math.PI * 2,
          color: colWheatShades[plot.shadeIdx],
        });
      }
    }
  }

  const grassChunks: Array<{
    inst: THREE.InstancedMesh;
    near: THREE.BufferGeometry;
    far: THREE.BufferGeometry;
    cx: number;
    cz: number;
  }> = [];
  const grassDummy = new THREE.Object3D();
  const buildFoliageChunks = (
    buckets: GrassItem[][],
    near: THREE.BufferGeometry,
    far: THREE.BufferGeometry,
    mat: THREE.MeshLambertMaterial,
  ) => {
    near.computeBoundingBox();
    far.computeBoundingBox();
    far.scale(1, near.boundingBox!.max.y / far.boundingBox!.max.y, 1);
    for (let idx = 0; idx < buckets.length; idx++) {
      const bucket = buckets[idx];
      if (!bucket.length) continue;
      const inst = new THREE.InstancedMesh(near, mat, bucket.length);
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
      inst.computeBoundingBox();
      // Cover the wider distant blades and shader wind in both culling bounds.
      if (inst.boundingSphere) inst.boundingSphere.radius += 0.25;
      if (inst.boundingBox) occlusion.add(inst, inst.boundingBox.expandByScalar(0.25));
      inst.geometry = far;
      natureGroup.add(inst);
      const czIdx = Math.floor(idx / CHUNKS);
      const cxIdx = idx % CHUNKS;
      grassChunks.push({
        inst,
        near,
        far,
        cx: -MAP_HALF + (cxIdx + 0.5) * chunkSize,
        cz: -MAP_HALF + (czIdx + 0.5) * chunkSize,
      });
    }
  };
  buildFoliageChunks(grassBuckets, tallGrassGeo, farGrassGeo, tallGrassMat);
  buildFoliageChunks(wheatBuckets, wheatGeo, farWheatGeo, wheatMat);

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
    const loadPlantPack = (file: string) => fetchCachedModelBuffer(`${base}/${file}`)
      .then((buffer) => {
        if (signal.aborted) return null;
        return loader.parseAsync(buffer, '').then((gltf) => gltf.scene);
      })
      .catch(() => null);
    const [packedScene, lodScene, rocks] = await Promise.all([
      loadPlantPack('gravel-rally-spring.glb'),
      loadPlantPack('gravel-rally-spring-lod.glb'),
      Promise.all(rockUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`))),
    ]);
    const loadPlants = (variants: ReadonlyArray<readonly [string, string]>) => Promise.all(variants.map(async ([species, file]) => {
      const plant = packedScene?.getObjectByName(species);
      // Packed models already have their pivot at the foot of the trunk.
      const detailed = plant ? normalizeAsset(plant, false) : null;
      const lod = lodScene?.getObjectByName(species);
      return {
        near: detailed ?? (signal.aborted ? null : await loadNormalizedAsset(loader, `${base}/${file}`)),
        far: detailed && plant && lod ? normalizeAsset(lod, false, plant) : null,
      };
    }));
    const [trees, bushes] = await Promise.all([loadPlants(TREE_VARIANTS), loadPlants(BUSH_VARIANTS)]);
    for (const pack of [packedScene, lodScene]) {
      pack?.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    if (signal.aborted) {
      disposeNormalizedAssets([...trees, ...bushes].flatMap(({ near, far }) => [near, far]).concat(rocks));
      return;
    }

    const dummy = new THREE.Object3D();
    const boundPoint = new THREE.Vector3();
    const NATURE_CHUNKS = 8;
    const natureChunkSize = (MAP_HALF * 2) / NATURE_CHUNKS;

    const spawnChunkedKnockables = (
      assets: Array<{ near: NormalizedAsset | null; far: NormalizedAsset | null }>,
      items: KnockablePlant[],
      castShadow: boolean,
    ) => {
      for (const [k, { near: nearAsset, far: farAsset }] of assets.entries()) {
        if (!nearAsset) continue;
        let fallRadius = 0;
        for (const { geometry } of farAsset ?? []) {
          geometry.computeBoundingSphere();
          const sphere = geometry.boundingSphere!;
          fallRadius = Math.max(fallRadius, sphere.center.length() + sphere.radius);
        }
        const buckets: KnockablePlant[][] = Array.from({ length: NATURE_CHUNKS * NATURE_CHUNKS }, () => []);
        for (const p of items) {
          if (p.kind !== k) continue;
          const cx = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.x + MAP_HALF) / natureChunkSize)));
          const cz = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.z + MAP_HALF) / natureChunkSize)));
          buckets[cz * NATURE_CHUNKS + cx].push(p);
        }

        for (const [cell, subset] of buckets.entries()) {
          if (!subset.length) continue;
          const addInstances = (asset: NormalizedAsset, group: THREE.Group, shadow: boolean) => {
            for (const part of asset) {
              const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
              inst.castShadow = shadow;
              inst.receiveShadow = true;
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
              group.add(inst);
            }
          };
          if (farAsset) {
            let chunk = plantDetailChunks.get(cell);
            if (!chunk) {
              chunk = {
                x: -MAP_HALF + (cell % NATURE_CHUNKS + 0.5) * natureChunkSize,
                z: -MAP_HALF + (Math.floor(cell / NATURE_CHUNKS) + 0.5) * natureChunkSize,
                near: new THREE.Group(),
                far: new THREE.Group(),
                bounds: new THREE.Box3(),
              };
              chunk.near.visible = false;
              natureGroup.add(chunk.near, chunk.far);
              plantDetailChunks.set(cell, chunk);
            }
            addInstances(nearAsset, chunk.near, castShadow);
            addInstances(farAsset, chunk.far, false);
            // Include the full swept volume of trees tipping over around their roots.
            for (const plant of subset) {
              const radius = fallRadius * plant.scale;
              chunk.bounds.expandByPoint(boundPoint.set(plant.x - radius, plant.y - radius, plant.z - radius));
              chunk.bounds.expandByPoint(boundPoint.set(plant.x + radius, plant.y + radius, plant.z + radius));
            }
          } else {
            addInstances(nearAsset, natureGroup, castShadow);
          }
        }
      }
    };

    spawnChunkedKnockables(trees, treePlacements, true);
    spawnChunkedKnockables(bushes, bushPlacements, false);
    for (const { far, bounds } of plantDetailChunks.values()) occlusion.add(far, bounds);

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
    setRuralBuildings(pack) {
      placeRuralBuildings(ruralBuildings, baseHangars, pack);
      occlusion.markOccluders(ruralBuildings);
      occlusion.markOccluders(baseHangars);
    },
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
        for (const { x, z, near, far } of plantDetailChunks.values()) {
          const dx = x - camPos.x;
          const dz = z - camPos.z;
          const range = (zoomed ? 110 : 70) + (near.visible ? 10 : 0);
          near.visible = dx * dx + dz * dz <= range * range;
          far.visible = !near.visible;
        }
        const range = zoomed ? 75 : 42;
        for (const { inst, near, far, cx, cz } of grassChunks) {
          const dx = Math.max(0, Math.abs(cx - camPos.x) - chunkSize / 2);
          const dz = Math.max(0, Math.abs(cz - camPos.z) - chunkSize / 2);
          const threshold = range + (inst.geometry === near ? 5 : 0);
          inst.geometry = dx * dx + dz * dz <= threshold * threshold ? near : far;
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
      farGrassGeo.dispose();
      tallGrassMat.dispose();
      wheatGeo.dispose();
      farWheatGeo.dispose();
      wheatMat.dispose();
      scene.remove(root, natureGroup);
    },
  };
}
