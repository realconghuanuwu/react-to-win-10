import * as THREE from 'three';
import type { createViewportOcclusion } from './viewportOcclusion';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fetchCachedModelBuffer, getDracoLoader } from './gltfCache';
import { createCompressedMipmapCanvasTexture, getKtx2Loader, optimizeObjectTextures } from './textureOptimization';
import { SpatialGrid } from './spatialGrid';
import { intersectTreeTrunk } from './treeTrunk';
import { colorTerrainSurface, paintTerrainRoads } from './terrainSurface';
import {
  createGroundCover, createNatureLayout, createUtilityPoleLayout, GROUND_COVER_CHUNKS, GROUND_COVER_CHUNK_SIZE,
  GROUND_COVER_TINTS, grassShape, wheatShape, type FoliageShape, type GroundCoverItem,
} from './natureLayout';
import {
  AMMO_CRATES,
  AMMO_CRATE_RADIUS,
  BASE_BACK_X,
  BASE_CENTER_X,
  BASE_GATE_X,
  BASE_HALF_Z,
  BASE_PARK_X,
  COMPOUND_BUILDINGS,
  getAmmoCrateColliders,
  getMilitaryBaseColliders,
  getCompoundBuildingColliders,
  getTerrainHeight,
  intersectSegmentVerticalCylinder,
  MAP_HALF,
  ROAD_CURVE,
  SPAWN_POINTS,
  TERRAIN_SEGMENTS,
  type AmmoCrateDef,
  type ObstacleCollider,
} from './worldMap';

function buildTerrainMesh(renderer?: THREE.WebGLRenderer, anisotropy = 8) {
  const size = MAP_HALF * 2;
  const segs = TERRAIN_SEGMENTS;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const colors = colorTerrainSurface(geo.attributes.position.array as Float32Array);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const roadTexture = createCompressedMipmapCanvasTexture(paintTerrainRoads(), renderer, true, anisotropy);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: roadTexture,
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
  return { mesh, roadTexture };
}

interface BuiltUtilityPoles {
  group: THREE.Group;
  poleInst: THREE.InstancedMesh;
  armInst: THREE.InstancedMesh;
  poles: Array<{ x: number; z: number; yaw: number }>;
}

function buildUtilityPoles(): BuiltUtilityPoles {
  const group = new THREE.Group();
  const poles = createUtilityPoleLayout();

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

    // Merge static base meshes by (material, castShadow, receiveShadow) to cut ~220 draw calls to ~12.
    base.updateMatrixWorld(true);
    const mergedBase = new THREE.Group();
    const buckets = new Map<string, {
      mat: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      geos: THREE.BufferGeometry[];
    }>();
    const matIds = new Map<THREE.Material, number>();
    const rawGeos = new Set<THREE.BufferGeometry>();
    base.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || Array.isArray(obj.material)) return;
      rawGeos.add(obj.geometry);
      let matId = matIds.get(obj.material);
      if (matId === undefined) {
        matId = matIds.size;
        matIds.set(obj.material, matId);
      }
      const key = `${matId}:${obj.castShadow ? 1 : 0}:${obj.receiveShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { mat: obj.material, castShadow: obj.castShadow, receiveShadow: obj.receiveShadow, geos: [] };
        buckets.set(key, bucket);
      }
      const cloned = obj.geometry.clone();
      cloned.applyMatrix4(obj.matrixWorld);
      bucket.geos.push(cloned);
    });
    for (const bucket of buckets.values()) {
      const merged = mergeGeometries(bucket.geos, false);
      for (const g of bucket.geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, bucket.mat);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mergedBase.add(mesh);
    }
    for (const g of rawGeos) g.dispose();
    group.add(mergedBase);
  }

  colliders.push(...getMilitaryBaseColliders());
  return group;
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

async function loadNormalizedAsset(
  loader: GLTFLoader,
  url: string,
  renderer?: THREE.WebGLRenderer,
  anisotropy = 4,
): Promise<NormalizedAsset | null> {
  try {
    const buffer = await fetchCachedModelBuffer(url);
    const scene = (await loader.parseAsync(buffer, '')).scene;
    optimizeObjectTextures(scene, renderer, anisotropy);
    return normalizeAsset(scene);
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
  setAmmoCrates: (template: THREE.Object3D, extraCrates?: ReadonlyArray<AmmoCrateDef>) => void;
  setRoadAnisotropy: (anisotropy: number) => void;
  setShaderLighting: (sunDir: THREE.Vector3, sssColor: THREE.Color, sssStrength: number) => void;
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
    lodScale?: number,
  ) => void;
  knockPlantByKey: (key: number, dirX: number, dirZ: number) => void;
  getKnockedPlantKeys: () => number[];
  applyKnockedPlantKeys: (keys: ReadonlyArray<number>) => void;
  onCraterBlast: (cx: number, cz: number, radius: number) => void;
  resetTrees: () => void;
  getRenderStats: () => { grassNear: number; grassMid: number; grassUltra: number };
  dispose: () => void;
}

function buildFoliageGeometry({ positions, normals, colors, indices }: FoliageShape): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  if (normals) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  } else {
    geometry.computeVertexNormals();
  }
  return geometry;
}

const TREE_VARIANTS = [
  ['Oak', 'Tree1.glb'], ['Poplar', 'Tree2.glb'], ['Pine', 'Tree2.glb'],
  ['Hornbeam', 'Tree4.glb'], ['Birch', 'BirchTree_1.glb'], ['Sapling', 'BirchTree_2.glb'],
] as const;
const BUSH_VARIANTS = [
  ['Hazel', 'Bush1.glb'], ['Bush', 'Bush2.glb'], ['Scrub', 'Bush3.glb'],
] as const;

function makeAmmoBadgeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(22, 27, 18, 0.86)';
  ctx.beginPath();
  ctx.roundRect(14, 24, 100, 80, 14);
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#e5c85c';
  ctx.stroke();

  // Three stylized artillery shell silhouettes
  ctx.fillStyle = '#e5c85c';
  for (const cx of [40, 64, 88]) {
    ctx.beginPath();
    ctx.moveTo(cx, 38);
    ctx.quadraticCurveTo(cx + 8, 48, cx + 8, 60);
    ctx.lineTo(cx + 8, 76);
    ctx.lineTo(cx - 8, 76);
    ctx.lineTo(cx - 8, 60);
    ctx.quadraticCurveTo(cx - 8, 48, cx, 38);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 9, 79, 18, 5);
  }
  ctx.fillStyle = '#f2eed7';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AMMO', 64, 95);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function placeAmmoCrates(
  group: THREE.Group,
  template: THREE.Object3D,
  crates: ReadonlyArray<AmmoCrateDef>,
) {
  const ringGeo = new THREE.RingGeometry(AMMO_CRATE_RADIUS - 0.16, AMMO_CRATE_RADIUS, 44);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#e5c85c',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const badgeMat = new THREE.SpriteMaterial({
    map: makeAmmoBadgeTexture(),
    depthTest: true,
    transparent: true,
  });

  for (const crate of crates) {
    const depot = new THREE.Group();
    const y = getTerrainHeight(crate.x, crate.z);
    depot.position.set(crate.x, y, crate.z);

    // Primary ammo crate + angled companion crate for a clear field supply depot silhouette
    const mainCrate = template.clone(true);
    mainCrate.scale.setScalar(1.18);
    mainCrate.rotation.y = crate.rotY;
    mainCrate.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    depot.add(mainCrate);

    const topCrate = template.clone(true);
    topCrate.scale.setScalar(0.92);
    topCrate.position.set(0.06, 0.565, -0.02);
    topCrate.rotation.y = crate.rotY + 0.14;
    topCrate.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    depot.add(topCrate);

    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.07, 0);
    depot.add(ring);

    const badge = new THREE.Sprite(badgeMat);
    badge.position.set(0, 2.05, 0);
    badge.scale.set(1.15, 1.15, 1.15);
    depot.add(badge);

    group.add(depot);
  }
}

export function buildBattlefield(
  scene: THREE.Scene,
  signal: AbortSignal,
  occlusion: Pick<ReturnType<typeof createViewportOcclusion>, 'add' | 'markOccluders'>,
  onPlantKnocked?: (key: number, dirX: number, dirZ: number) => void,
  renderer?: THREE.WebGLRenderer,
  initialAnisotropy = 4,
): BattlefieldTerrain {
  const colliders = [...getCompoundBuildingColliders(), ...getAmmoCrateColliders()];
  const ruralBuildings = new THREE.Group();
  ruralBuildings.name = 'Rural buildings';
  const baseHangars = new THREE.Group();
  baseHangars.name = 'Base hangars';
  const ammoCratesGroup = new THREE.Group();
  ammoCratesGroup.name = 'Ammo crates';
  const root = new THREE.Group();
  const { mesh: terrainMesh, roadTexture } = buildTerrainMesh(renderer, initialAnisotropy);
  let wasZoomed = false;
  const utilityPoles = buildUtilityPoles();
  root.add(
    terrainMesh,
    ruralBuildings,
    buildMilitaryBases(colliders),
    baseHangars,
    ammoCratesGroup,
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
    shadowMeshes: THREE.InstancedMesh[];
  }>();

  interface KnockablePlant {
    key: number;
    x: number;
    z: number;
    y: number;
    origY: number;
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
    const baseY = getTerrainHeight(p.x, p.z) - 0.05;
    const item: KnockablePlant = {
      key: nextPlantKey++,
      x: p.x,
      z: p.z,
      y: baseY,
      origY: baseY,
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
    const baseY = getTerrainHeight(x, z) - 0.04;
    const item: KnockablePlant = {
      key: nextPlantKey++,
      x,
      z,
      y: baseY,
      origY: baseY,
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

  interface RockRuntime {
    x: number;
    z: number;
    origY: number;
    curX: number;
    curZ: number;
    curY: number;
    scale: number;
    rotY: number;
    kind: number;
    origRadius: number;
    origHeight: number;
    collider: ObstacleCollider;
    meshes: THREE.InstancedMesh[];
    instIdx: number;
    erodeFactor: number;
    tiltX: number;
    tiltZ: number;
    damaged: boolean;
  }

  const nature = createNatureLayout();
  const rockRuntimes: RockRuntime[] = [];
  for (const { x, z, scale, rotY, kind } of nature.trees) {
    treePlacements.push(createPlant(x, z, scale, rotY, kind, 0.34 * scale, 'tree', 4.6 * scale));
  }
  for (const { x, z, scale, rotY, kind } of nature.bushes) {
    bushPlacements.push(createPlant(x, z, scale, rotY, kind, 0.32 * scale, 'bush', 1.1 * scale));
  }
  for (const r of nature.rocks) {
    const collider: ObstacleCollider = { x: r.x, z: r.z, radius: r.radius, height: r.height };
    colliders.push(collider);
    const origY = getTerrainHeight(r.x, r.z) - 0.04;
    rockRuntimes.push({
      x: r.x,
      z: r.z,
      origY,
      curX: r.x,
      curZ: r.z,
      curY: origY,
      scale: r.scale,
      rotY: r.rotY,
      kind: r.kind,
      origRadius: r.radius,
      origHeight: r.height,
      collider,
      meshes: [],
      instIdx: -1,
      erodeFactor: 1,
      tiltX: 0,
      tiltZ: 0,
      damaged: false,
    });
  }

  // 5. Keep rooted cover within sight range, fade smoothly at horizon edge, and cull distant chunks completely.
  const MAX_TRAMPLE_TANKS = 12;
  const grassTimeUniform = { value: 0 };
  const grassCamPosUniform = { value: new THREE.Vector3() };
  const grassFadeRangeUniform = { value: new THREE.Vector2(150, 175) };
  const grassSunDirUniform = { value: new THREE.Vector3(-16, 28, 12).normalize() };
  const grassSssColorUniform = { value: new THREE.Color(0, 0, 0) };
  const grassTramplersUniform = {
    value: Array.from({ length: MAX_TRAMPLE_TANKS }, () => new THREE.Vector4(0, -1000, 0, 0)),
  };

  const attachWind = (mat: THREE.MeshLambertMaterial, swayAmp: number, tipMin: number, tipMax: number, domeNormals = false) => {
    mat.customProgramCacheKey = () => `compact-field-skinned-grass-v2-${domeNormals ? 'dome' : 'std'}-${swayAmp}-${tipMin}-${tipMax}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassTimeUniform;
      shader.uniforms.uCamPos = grassCamPosUniform;
      shader.uniforms.uFadeRange = grassFadeRangeUniform;
      shader.uniforms.uSunDir = grassSunDirUniform;
      shader.uniforms.uSssColor = grassSssColorUniform;
      shader.uniforms.uTramplers = grassTramplersUniform;
      shader.vertexShader = `uniform float uTime;\nuniform vec3 uCamPos;\nuniform vec2 uFadeRange;\nuniform vec4 uTramplers[${MAX_TRAMPLE_TANKS}];\nvarying float vGrassTip;\nvarying vec3 vGrassWorldPos;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float camDist = length(instPos.xz - uCamPos.xz);
        float distFade = 1.0 - smoothstep(uFadeRange.x, uFadeRange.y, camDist);
        transformed *= distFade;
        float hFrac = smoothstep(${tipMin.toFixed(2)}, ${tipMax.toFixed(2)}, position.y);
        vGrassTip = hFrac;
        vGrassWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        if (camDist < 90.0 && hFrac > 0.001) {
          float wavePhase = uTime * 2.1 + instPos.x * 0.24 + instPos.z * 0.19;
          float gust = sin(wavePhase) * 0.65 + sin(wavePhase * 2.3 + 1.7) * 0.35;
          float windPush = (gust * 0.85 + 0.22) * ${swayAmp.toFixed(3)} * hFrac * hFrac;
          transformed.x += windPush;
          transformed.z += windPush * 0.55;
          transformed.y -= abs(windPush) * 0.18;

          if (camDist < 58.0) {
            vec2 pushDir = vec2(0.0);
            float pushAmt = 0.0;
            for (int i = 0; i < ${MAX_TRAMPLE_TANKS}; i++) {
              vec4 tr = uTramplers[i];
              if (tr.w <= 0.0) break;
              vec2 diff = instPos.xz - tr.xz;
              float d = length(diff);
              if (d < tr.w) {
                float s = 1.0 - smoothstep(tr.w * 0.22, tr.w, d);
                pushDir += (d > 0.04 ? diff / d : vec2(1.0, 0.0)) * s;
                pushAmt = max(pushAmt, s);
              }
            }
            if (pushAmt > 0.001) {
              vec2 localRight = normalize(vec2(instanceMatrix[0].x, instanceMatrix[0].z));
              vec2 localFwd = normalize(vec2(instanceMatrix[2].x, instanceMatrix[2].z));
              vec2 localPush = vec2(dot(pushDir, localRight), dot(pushDir, localFwd));
              float bend = pushAmt * hFrac;
              transformed.x += localPush.x * 0.26 * bend;
              transformed.z += localPush.y * 0.26 * bend;
              transformed.y *= (1.0 - 0.72 * bend);
            }
          }
        }`,
      );
      if (domeNormals) {
        // Keep soft upward dome normals unflipped on backfaces so blades never turn black
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_begin>',
          'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;',
        );
      }
      // Subtle backlit sun translucency (fake subsurface scattering) on grass & wheat tips
      shader.fragmentShader = `uniform vec3 uSunDir;\nuniform vec3 uSssColor;\nvarying float vGrassTip;\nvarying vec3 vGrassWorldPos;\n${shader.fragmentShader}`.replace(
        '#include <opaque_fragment>',
        `if (uSssColor.r + uSssColor.g + uSssColor.b > 0.001) {
          vec3 viewDirW = normalize(cameraPosition - vGrassWorldPos);
          float backLit = pow(clamp(dot(viewDirW, -uSunDir), 0.0, 1.0), 3.0);
          outgoingLight += diffuseColor.rgb * uSssColor * (0.28 + 0.72 * backLit) * vGrassTip;
        }
        #include <opaque_fragment>`,
      );
    };
  };

  // Stylized 3D opaque blades (SkinnedGrass style): crisp MSAA edges, Early-Z opaque speed, soft dome lighting & GPU vehicle bending
  const tallGrassGeo = buildFoliageGeometry(grassShape(22, 1.0));
  const farGrassGeo = buildFoliageGeometry(grassShape(6, 2.3));
  const ultraFarGrassGeo = buildFoliageGeometry(grassShape(2, 4.8));
  const tallGrassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWind(tallGrassMat, 0.042, 0.02, 0.26, true);

  const wheatGeo = buildFoliageGeometry(wheatShape(10, 1.25));
  const farWheatGeo = buildFoliageGeometry(wheatShape(4, 2.8));
  const ultraFarWheatGeo = buildFoliageGeometry(wheatShape(2, 4.5));
  const wheatMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWind(wheatMat, 0.048, 0.04, 0.36);

  const { grassBuckets, wheatBuckets } = createGroundCover(nature);
  const chunkSize = GROUND_COVER_CHUNK_SIZE;
  const terrainTints = GROUND_COVER_TINTS.map((color) => new THREE.Color(color));

  const grassChunks: Array<{
    inst: THREE.InstancedMesh;
    near: THREE.BufferGeometry;
    far: THREE.BufferGeometry;
    ultraFar: THREE.BufferGeometry;
    cx: number;
    cz: number;
    items: GroundCoverItem[];
    clearedIndices: Set<number>;
  }> = [];
  let grassNearCount = 0;
  let grassMidCount = 0;
  let grassUltraCount = 0;
  const grassDummy = new THREE.Object3D();
  const buildFoliageChunks = (
    buckets: GroundCoverItem[][],
    near: THREE.BufferGeometry,
    far: THREE.BufferGeometry,
    ultraFar: THREE.BufferGeometry,
    mat: THREE.MeshLambertMaterial,
  ) => {
    near.computeBoundingBox();
    far.computeBoundingBox();
    ultraFar.computeBoundingBox();
    far.scale(1, near.boundingBox!.max.y / far.boundingBox!.max.y, 1);
    ultraFar.scale(1, near.boundingBox!.max.y / ultraFar.boundingBox!.max.y, 1);
    for (let idx = 0; idx < buckets.length; idx++) {
      const bucket = buckets[idx];
      if (!bucket.length) continue;
      // Fixed single material & receiveShadow=false prevents per-frame shader program switching.
      const inst = new THREE.InstancedMesh(near, mat, bucket.length);
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = true;
      for (let i = 0; i < bucket.length; i++) {
        const g = bucket[i];
        grassDummy.position.set(g.x, getTerrainHeight(g.x, g.z) - 0.015, g.z);
        grassDummy.rotation.set(0, g.rotY, 0);
        grassDummy.scale.set(g.sx, g.sy, g.sx);
        grassDummy.updateMatrix();
        inst.setMatrixAt(i, grassDummy.matrix);
        inst.setColorAt(i, terrainTints[g.tint]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.computeBoundingBox();
      // Cover the wider distant blades and shader wind in both culling bounds.
      if (inst.boundingSphere) inst.boundingSphere.radius += 0.35;
      if (inst.boundingBox) occlusion.add(inst, inst.boundingBox.expandByScalar(0.35));
      inst.geometry = ultraFar;
      natureGroup.add(inst);
      const czIdx = Math.floor(idx / GROUND_COVER_CHUNKS);
      const cxIdx = idx % GROUND_COVER_CHUNKS;
      grassChunks.push({
        inst,
        near,
        far,
        ultraFar,
        cx: -MAP_HALF + (cxIdx + 0.5) * chunkSize,
        cz: -MAP_HALF + (czIdx + 0.5) * chunkSize,
        items: bucket,
        clearedIndices: new Set<number>(),
      });
    }
  };
  buildFoliageChunks(grassBuckets, tallGrassGeo, farGrassGeo, ultraFarGrassGeo, tallGrassMat);
  buildFoliageChunks(wheatBuckets, wheatGeo, farWheatGeo, ultraFarWheatGeo, wheatMat);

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
  loader.setDRACOLoader(getDracoLoader());
  if (renderer) loader.setKTX2Loader(getKtx2Loader(renderer));
  let currentAnisotropy = initialAnisotropy;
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
    plant.state = 'fallen';
    plant.fallProgress = 1;
    activePlants.delete(plant);
    fallAxis.set(Math.sin(plant.rotY), 0, Math.cos(plant.rotY));
    fallQuat.setFromAxisAngle(fallAxis, Math.PI * 0.47);
    yawQuat.setFromAxisAngle(upVec, plant.rotY);
    fallDummy.position.set(plant.x, plant.y, plant.z);
    fallDummy.quaternion.copy(fallQuat).multiply(yawQuat);
    fallDummy.scale.setScalar(plant.scale);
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

  const NATURE_CHUNKS = 5;
  const natureChunkSize = (MAP_HALF * 2) / NATURE_CHUNKS;

  void (async () => {
    const loadPlantPack = (file: string) => fetchCachedModelBuffer(`${base}/${file}`)
      .then((buffer) => {
        if (signal.aborted) return null;
        return loader.parseAsync(buffer, '').then((gltf) => {
          optimizeObjectTextures(gltf.scene, renderer, currentAnisotropy);
          return gltf.scene;
        });
      })
      .catch(() => null);
    const [packedScene, lodScene, rocks] = await Promise.all([
      loadPlantPack('gravel-rally-spring.glb'),
      loadPlantPack('gravel-rally-spring-lod.glb'),
      Promise.all(rockUrls.map((f) => loadNormalizedAsset(loader, `${base}/${f}`, renderer, currentAnisotropy))),
    ]);
    const loadPlants = (variants: ReadonlyArray<readonly [string, string]>) => Promise.all(variants.map(async ([species, file]) => {
      const plant = packedScene?.getObjectByName(species);
      // Packed models already have their pivot at the foot of the trunk.
      const detailed = plant ? normalizeAsset(plant, false) : null;
      const lod = lodScene?.getObjectByName(species);
      return {
        near: detailed ?? (signal.aborted ? null : await loadNormalizedAsset(loader, `${base}/${file}`, renderer, currentAnisotropy)),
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
          const addInstances = (
            asset: NormalizedAsset,
            group: THREE.Group,
            shadow: boolean,
            shadowList?: THREE.InstancedMesh[],
          ) => {
            for (const part of asset) {
              const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
              inst.castShadow = shadow;
              inst.receiveShadow = true;
              if (shadow && shadowList) shadowList.push(inst);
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
                shadowMeshes: [],
              };
              chunk.near.visible = false;
              natureGroup.add(chunk.near, chunk.far);
              plantDetailChunks.set(cell, chunk);
            }
            addInstances(nearAsset, chunk.near, castShadow, chunk.shadowMeshes);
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
      const buckets: Array<RockRuntime[]> = Array.from({ length: NATURE_CHUNKS * NATURE_CHUNKS }, () => []);
      for (const p of rockRuntimes) {
        if (p.kind !== k) continue;
        const cx = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.x + MAP_HALF) / natureChunkSize)));
        const cz = Math.min(NATURE_CHUNKS - 1, Math.max(0, Math.floor((p.z + MAP_HALF) / natureChunkSize)));
        buckets[cz * NATURE_CHUNKS + cx].push(p);
      }

      for (const subset of buckets) {
        if (!subset.length) continue;
        const rockChunkGroup = new THREE.Group();
        const rockBounds = new THREE.Box3();
        for (const item of subset) {
          const r = item.scale * item.erodeFactor * 1.45;
          rockBounds.expandByPoint(boundPoint.set(item.curX - r, item.curY - r, item.curZ - r));
          rockBounds.expandByPoint(boundPoint.set(item.curX + r, item.curY + r, item.curZ + r));
        }
        for (const part of asset) {
          const inst = new THREE.InstancedMesh(part.geometry, part.material, subset.length);
          inst.castShadow = false;
          inst.receiveShadow = true;
          inst.frustumCulled = true;
          for (let idx = 0; idx < subset.length; idx++) {
            const item = subset[idx];
            item.instIdx = idx;
            item.meshes.push(inst);
            dummy.position.set(item.curX, item.curY, item.curZ);
            dummy.rotation.set(item.tiltX, item.rotY, item.tiltZ);
            dummy.scale.setScalar(item.scale * item.erodeFactor);
            dummy.updateMatrix();
            inst.setMatrixAt(idx, dummy.matrix);
          }
          inst.instanceMatrix.needsUpdate = true;
          inst.computeBoundingSphere();
          rockChunkGroup.add(inst);
        }
        natureGroup.add(rockChunkGroup);
        occlusion.add(rockChunkGroup, rockBounds);
      }
    }
  })();

  return {
    setRuralBuildings(pack) {
      placeRuralBuildings(ruralBuildings, baseHangars, pack);
      occlusion.markOccluders(ruralBuildings);
      occlusion.markOccluders(baseHangars);
    },
    setAmmoCrates(template, extraCrates) {
      const all = extraCrates ? [...AMMO_CRATES, ...extraCrates] : AMMO_CRATES;
      placeAmmoCrates(ammoCratesGroup, template, all);
      if (extraCrates?.length) {
        for (const extra of extraCrates) {
          const c: ObstacleCollider = { x: extra.x, z: extra.z, radius: 0.85, height: 0.72 };
          colliders.push(c);
          colliderGrid.insert(c);
        }
      }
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
        const t = plant.kindTag === 'tree'
          ? intersectTreeTrunk(ax, ay, az, bx, by, bz, plant.x, plant.y, plant.z, plant.scale, plant.rotY, plant.kind)
          : intersectSegmentVerticalCylinder(ax, ay, az, bx, by, bz, plant.x, plant.y, plant.z, plant.hitRadius, plant.height);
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
    setRoadAnisotropy(anisotropy) {
      const hwMax = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
      const clamped = Math.max(1, Math.min(anisotropy, hwMax));
      currentAnisotropy = clamped;
      if (roadTexture.anisotropy !== clamped) {
        roadTexture.anisotropy = clamped;
        roadTexture.needsUpdate = true;
      }
      optimizeObjectTextures(root, renderer, clamped);
      optimizeObjectTextures(natureGroup, renderer, clamped);
    },
    update(timeSec, dt = 0, tanks, camPos, zoomed = false, lodScale = 1) {
      grassTimeUniform.value = timeSec;

      // Sync active tank positions & hull radii to GPU shader for zero-CPU interactive foliage bending
      let trampleIdx = 0;
      if (tanks) {
        for (let i = 0; i < tanks.length && trampleIdx < MAX_TRAMPLE_TANKS; i++) {
          const tank = tanks[i];
          if (!tank.alive) continue;
          grassTramplersUniform.value[trampleIdx++].set(
            tank.pose.x,
            0,
            tank.pose.z,
            tank.spec.hitRadius * 1.65,
          );
        }
      }
      for (let i = trampleIdx; i < MAX_TRAMPLE_TANKS; i++) {
        grassTramplersUniform.value[i].w = 0;
      }

      if (camPos) {
        grassCamPosUniform.value.copy(camPos);
        const useHysteresis = zoomed === wasZoomed;
        wasZoomed = zoomed;
        const treeShadowRangeSq = 32 * 32;
        for (const { x, z, near, far, shadowMeshes } of plantDetailChunks.values()) {
          const dx = Math.max(0, Math.abs(x - camPos.x) - natureChunkSize * 0.5);
          const dz = Math.max(0, Math.abs(z - camPos.z) - natureChunkSize * 0.5);
          const distSq = dx * dx + dz * dz;
          const range = (zoomed ? 95 : 54 * lodScale) + (useHysteresis && near.visible ? 8 : 0);
          near.visible = distSq <= range * range;
          far.visible = !near.visible;
          const cast = near.visible && distSq <= treeShadowRangeSq;
          for (let i = 0; i < shadowMeshes.length; i++) {
            shadowMeshes[i].castShadow = cast;
          }
        }
        const nearRange = zoomed ? 58 : 32 * lodScale;
        const midRange = zoomed ? 120 : 75 * lodScale;
        // Fixed gameplay concealment range across all quality presets so low graphics gives no spotting advantage
        const maxRange = zoomed ? 260 : 175;
        grassFadeRangeUniform.value.set(maxRange * 0.86, maxRange);
        grassNearCount = 0;
        grassMidCount = 0;
        grassUltraCount = 0;
        for (const { inst, near, far, ultraFar, cx, cz } of grassChunks) {
          const dx = Math.max(0, Math.abs(cx - camPos.x) - chunkSize / 2);
          const dz = Math.max(0, Math.abs(cz - camPos.z) - chunkSize / 2);
          const distSq = dx * dx + dz * dz;
          const cullThresh = maxRange + (useHysteresis && inst.visible ? 6 : 0);
          if (distSq > cullThresh * cullThresh) {
            inst.visible = false;
            continue;
          }
          inst.visible = true;
          const nearThresh = nearRange + (useHysteresis && inst.geometry === near ? 4 : 0);
          const midThresh = midRange + (useHysteresis && inst.geometry === far ? 6 : 0);
          if (distSq <= nearThresh * nearThresh) {
            if (inst.geometry !== near) inst.geometry = near;
            grassNearCount++;
          } else if (distSq <= midThresh * midThresh) {
            if (inst.geometry !== far) inst.geometry = far;
            grassMidCount++;
          } else {
            if (inst.geometry !== ultraFar) inst.geometry = ultraFar;
            grassUltraCount++;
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
              // Keep fallen trees & poles lying permanently on the ground until match reset.
              plant.state = 'fallen';
              activePlants.delete(plant);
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
    onCraterBlast(cx, cz, radius) {
      // 1. Remove grass & wheat blades inside the crater
      const grassClearR = radius * 1.12;
      const grassClearRSq = grassClearR * grassClearR;
      const halfChunk = chunkSize * 0.5 + grassClearR;
      for (const chunk of grassChunks) {
        if (Math.abs(chunk.cx - cx) > halfChunk || Math.abs(chunk.cz - cz) > halfChunk) continue;
        let dirty = false;
        const { items, inst, clearedIndices } = chunk;
        for (let i = 0; i < items.length; i++) {
          if (clearedIndices.has(i)) continue;
          const g = items[i];
          const dx = g.x - cx;
          const dz = g.z - cz;
          if (dx * dx + dz * dz <= grassClearRSq) {
            grassDummy.position.set(g.x, -100, g.z);
            grassDummy.scale.set(0, 0, 0);
            grassDummy.updateMatrix();
            inst.setMatrixAt(i, grassDummy.matrix);
            clearedIndices.add(i);
            dirty = true;
          }
        }
        if (dirty) inst.instanceMatrix.needsUpdate = true;
      }

      // 2. Knock down trees & poles, and clear bushes inside the blast radius
      const nearbyPlants = plantGrid.queryRadius(cx, cz, radius * 1.35, plantQueryOut);
      const plantDirtyMeshes = new Set<THREE.InstancedMesh>();
      for (let i = 0; i < nearbyPlants.length; i++) {
        const plant = nearbyPlants[i];
        if (plant.instIdx < 0) continue;
        const dx = plant.x - cx;
        const dz = plant.z - cz;
        const dist = Math.hypot(dx, dz);
        if (plant.kindTag === 'bush') {
          if (dist <= radius * 1.12 && plant.state !== 'gone') {
            plant.state = 'gone';
            activePlants.delete(plant);
            fallDummy.position.set(plant.x, -100, plant.z);
            fallDummy.scale.set(0, 0, 0);
            fallDummy.updateMatrix();
            for (const mesh of plant.meshes) {
              mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
              plantDirtyMeshes.add(mesh);
            }
          }
          continue;
        }
        if (dist <= radius * 1.2) {
          plant.y = getTerrainHeight(plant.x, plant.z) - 0.04;
          if (plant.state === 'standing') {
            const dirX = dist > 0.05 ? dx : Math.cos(plant.rotY);
            const dirZ = dist > 0.05 ? dz : Math.sin(plant.rotY);
            knockPlant(plant, dirX, dirZ);
          } else if (plant.state === 'fallen') {
            // Re-seat already-fallen trunk onto the deepened crater floor
            fallAxis.set(plant.fallAxisX, 0, plant.fallAxisZ);
            fallQuat.setFromAxisAngle(fallAxis, Math.PI * 0.47);
            yawQuat.setFromAxisAngle(upVec, plant.rotY);
            fallDummy.position.set(plant.x, plant.y, plant.z);
            fallDummy.quaternion.copy(fallQuat).multiply(yawQuat);
            fallDummy.scale.setScalar(plant.scale);
            fallDummy.updateMatrix();
            for (const mesh of plant.meshes) {
              mesh.setMatrixAt(plant.instIdx, fallDummy.matrix);
              plantDirtyMeshes.add(mesh);
            }
          }
        }
      }
      for (const mesh of plantDirtyMeshes) mesh.instanceMatrix.needsUpdate = true;

      // 3. Drop rocks into the crater pit and erode/chip them away with each blast
      const rockDirtyMeshes = new Set<THREE.InstancedMesh>();
      for (const rock of rockRuntimes) {
        if (rock.instIdx < 0 || rock.erodeFactor <= 0) continue;
        const dx = cx - rock.curX;
        const dz = cz - rock.curZ;
        const dist = Math.hypot(dx, dz);
        const blastReach = radius * 1.15 + rock.origRadius;
        if (dist > blastReach) continue;

        rock.damaged = true;
        // Erode rock down; after ~3 blasts it crumbles away completely
        rock.erodeFactor *= 0.68;
        if (rock.erodeFactor < 0.32) {
          rock.erodeFactor = 0;
          rock.collider.radius = 0;
          rock.collider.height = 0;
          fallDummy.position.set(rock.curX, -100, rock.curZ);
          fallDummy.scale.set(0, 0, 0);
          fallDummy.updateMatrix();
        } else {
          // Slide slightly toward crater pit center and settle onto the deepened floor
          if (dist > 0.15) {
            const slide = Math.min(0.45, dist * 0.25);
            rock.curX += (dx / dist) * slide;
            rock.curZ += (dz / dist) * slide;
            rock.tiltX += (dz / dist) * 0.34;
            rock.tiltZ -= (dx / dist) * 0.34;
          } else {
            rock.tiltX += 0.25;
            rock.tiltZ -= 0.22;
          }
          rock.curY = getTerrainHeight(rock.curX, rock.curZ) - 0.06;
          rock.collider.x = rock.curX;
          rock.collider.z = rock.curZ;
          rock.collider.radius = rock.origRadius * rock.erodeFactor;
          rock.collider.height = rock.origHeight * rock.erodeFactor;
          fallDummy.position.set(rock.curX, rock.curY, rock.curZ);
          fallDummy.rotation.set(rock.tiltX, rock.rotY, rock.tiltZ);
          fallDummy.scale.setScalar(rock.scale * rock.erodeFactor);
          fallDummy.updateMatrix();
        }
        for (const mesh of rock.meshes) {
          mesh.setMatrixAt(rock.instIdx, fallDummy.matrix);
          rockDirtyMeshes.add(mesh);
        }
      }
      for (const mesh of rockDirtyMeshes) mesh.instanceMatrix.needsUpdate = true;
    },
    resetTrees() {
      pendingKnockedKeys.clear();
      activePlants.clear();
      const dirtyMeshes = new Set<THREE.InstancedMesh>();
      const resetList = (items: KnockablePlant[]) => {
        for (const plant of items) {
          if ((plant.state === 'standing' && plant.y === plant.origY) || plant.instIdx < 0) continue;
          plant.state = 'standing';
          plant.y = plant.origY;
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

      // Restore grass & wheat cleared by shell craters
      for (const chunk of grassChunks) {
        if (chunk.clearedIndices.size === 0) continue;
        for (const i of chunk.clearedIndices) {
          const g = chunk.items[i];
          grassDummy.position.set(g.x, getTerrainHeight(g.x, g.z) - 0.015, g.z);
          grassDummy.rotation.set(0, g.rotY, 0);
          grassDummy.scale.set(g.sx, g.sy, g.sx);
          grassDummy.updateMatrix();
          chunk.inst.setMatrixAt(i, grassDummy.matrix);
        }
        chunk.clearedIndices.clear();
        chunk.inst.instanceMatrix.needsUpdate = true;
      }

      // Restore eroded / fallen rocks and their colliders
      for (const rock of rockRuntimes) {
        if (!rock.damaged || rock.instIdx < 0) continue;
        rock.damaged = false;
        rock.curX = rock.x;
        rock.curZ = rock.z;
        rock.curY = rock.origY;
        rock.erodeFactor = 1;
        rock.tiltX = 0;
        rock.tiltZ = 0;
        rock.collider.x = rock.x;
        rock.collider.z = rock.z;
        rock.collider.radius = rock.origRadius;
        rock.collider.height = rock.origHeight;
        fallDummy.position.set(rock.x, rock.origY, rock.z);
        fallDummy.rotation.set(0, rock.rotY, 0);
        fallDummy.scale.setScalar(rock.scale);
        fallDummy.updateMatrix();
        for (const mesh of rock.meshes) {
          mesh.setMatrixAt(rock.instIdx, fallDummy.matrix);
          dirtyMeshes.add(mesh);
        }
      }

      for (const mesh of dirtyMeshes) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    setShaderLighting(sunDir: THREE.Vector3, sssColor: THREE.Color, sssStrength: number) {
      grassSunDirUniform.value.copy(sunDir);
      grassSssColorUniform.value.copy(sssColor).multiplyScalar(sssStrength);
    },
    getRenderStats() {
      return { grassNear: grassNearCount, grassMid: grassMidCount, grassUltra: grassUltraCount };
    },
    dispose() {
      disposeObjectTree(root);
      disposeObjectTree(natureGroup);
      tallGrassGeo.dispose();
      farGrassGeo.dispose();
      ultraFarGrassGeo.dispose();
      tallGrassMat.dispose();
      wheatGeo.dispose();
      farWheatGeo.dispose();
      ultraFarWheatGeo.dispose();
      wheatMat.dispose();
      scene.remove(root, natureGroup);
    },
  };
}
