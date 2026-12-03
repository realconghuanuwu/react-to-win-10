import {
  BoundingBox, CULLFACE_NONE, Entity, Mesh, MeshInstance, SEMANTIC_ATTR13, SEMANTIC_COLOR,
  SHADERLANGUAGE_GLSL, StandardMaterial, TYPE_FLOAT32, Vec3, VertexBuffer, VertexFormat,
  calculateNormals, version, type GraphicsDevice,
} from 'playcanvas';
import {
  createGroundCover, createNatureLayout, GROUND_COVER_CHUNKS, GROUND_COVER_CHUNK_SIZE,
  GROUND_COVER_TINTS, grassShape, wheatShape, type FoliageShape, type GroundCoverItem,
} from './natureLayout';
import { linearTerrainColor } from './terrainSurface';
import { getTerrainHeight, MAP_HALF } from './worldMap';

const SHADER_VERSION = version.split('.').slice(0, 2).join('.');

function createCoverMesh(device: GraphicsDevice, shape: FoliageShape, heightScale = 1) {
  const { positions, colors, indices } = shape;
  for (let i = 1; i < positions.length; i += 3) positions[i] *= heightScale;
  const vertexCount = positions.length / 3;
  const rgba = new Float32Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i++) rgba.set([colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2], 1], i * 4);
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(calculateNormals(positions, indices));
  mesh.setVertexStream(SEMANTIC_COLOR, rgba, 4, vertexCount, TYPE_FLOAT32);
  mesh.setIndices(indices);
  mesh.update();
  return mesh;
}

function heightOf({ positions }: FoliageShape) {
  let height = 0;
  for (let i = 1; i < positions.length; i += 3) height = Math.max(height, positions[i]);
  return height;
}

function createCoverMaterial(amplitude: number, lowerTip: number, upperTip: number) {
  const material = new StandardMaterial();
  material.cull = CULLFACE_NONE;
  material.twoSidedLighting = true;
  material.diffuseVertexColor = true;
  material.vertexColorGamma = false;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0;
  material.shaderChunksVersion = SHADER_VERSION;
  material.setAttribute('instanceTint', SEMANTIC_ATTR13);
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('litUserDeclarationVS', 'attribute vec3 instanceTint;\nuniform float coverTime;');
  chunks.set('litUserMainEndVS', '#ifdef VERTEX_COLOR\nvVertexColor.rgb *= instanceTint;\n#endif');
  chunks.set('transformVS', `
    vec4 getPosition() {
      dModelMatrix = getModelMatrix();
      vec3 origin = dModelMatrix[3].xyz;
      vec3 local = getLocalPosition(vertex_position.xyz);
      float tipWeight = smoothstep(${lowerTip}, ${upperTip}, local.y);
      float sway = sin(coverTime * 1.8 + origin.x * 0.4 + origin.z * 0.32) * ${amplitude} * tipWeight;
      local.xz += vec2(sway, sway * 0.6);
      vec4 posW = dModelMatrix * vec4(local, 1.0);
      dPositionW = posW.xyz;
      return matrix_viewProjection * posW;
    }
    vec3 getWorldPosition() { return dPositionW; }
  `);
  material.update();
  return material;
}

export function createPlayCanvasGroundCover(device: GraphicsDevice, layout: ReturnType<typeof createNatureLayout>) {
  const entity = new Entity('Battlefield culling grid for grass and wheat');
  const { grassBuckets, wheatBuckets } = createGroundCover(layout);
  const format = new VertexFormat(device, [
    ...VertexFormat.getDefaultInstancingFormat(device).elements.map(({ name, numComponents, dataType }) => ({
      semantic: name, components: numComponents, type: dataType,
    })),
    { semantic: SEMANTIC_ATTR13, components: 3, type: TYPE_FLOAT32 },
  ]);
  const tints = GROUND_COVER_TINTS.map(linearTerrainColor);
  const buffers: VertexBuffer[] = [];
  const materials: StandardMaterial[] = [];
  const meshes: Mesh[] = [];
  const chunks: {
    x: number; z: number; instance: MeshInstance; near: Mesh; far: Mesh;
  }[] = [];

  function addCover(
    buckets: GroundCoverItem[][], nearShape: FoliageShape, farShape: FoliageShape, material: StandardMaterial,
  ) {
    materials.push(material);
    const height = heightOf(nearShape);
    const near = createCoverMesh(device, nearShape);
    const far = createCoverMesh(device, farShape, height / heightOf(farShape));
    meshes.push(near, far);
    for (let index = 0; index < buckets.length; index++) {
      const bucket = buckets[index];
      if (bucket.length === 0) continue;
      const data = new Float32Array(bucket.length * 19);
      const min = new Vec3(Infinity, Infinity, Infinity);
      const max = new Vec3(-Infinity, -Infinity, -Infinity);
      for (let i = 0; i < bucket.length; i++) {
        const { x, z, sx, sy, rotY, tint } = bucket[i];
        const y = getTerrainHeight(x, z) - 0.015;
        const sin = Math.sin(rotY) * sx;
        const cos = Math.cos(rotY) * sx;
        const { r, g, b } = tints[tint];
        data.set([
          cos, 0, -sin, 0, 0, sy, 0, 0, sin, 0, cos, 0, x, y, z, 1,
          r, g, b,
        ], i * 19);
        min.set(Math.min(min.x, x - sx), Math.min(min.y, y), Math.min(min.z, z - sx));
        max.set(Math.max(max.x, x + sx), Math.max(max.y, y + height * sy), Math.max(max.z, z + sx));
      }
      const chunk = new Entity(`Cover patch ${index}`);
      const bounds = new BoundingBox();
      bounds.setMinMax(min, max);
      const instances = new VertexBuffer(device, format, bucket.length, { data });
      buffers.push(instances);
      const instance = new MeshInstance(far, material, chunk);
      instance.setInstancing(instances, true);
      chunk.addComponent('render', { meshInstances: [instance], castShadows: false, receiveShadows: true });
      chunk.render!.customAabb = bounds;
      entity.addChild(chunk);
      chunks.push({
        x: -MAP_HALF + (index % GROUND_COVER_CHUNKS + 0.5) * GROUND_COVER_CHUNK_SIZE,
        z: -MAP_HALF + (Math.floor(index / GROUND_COVER_CHUNKS) + 0.5) * GROUND_COVER_CHUNK_SIZE,
        instance, near, far,
      });
    }
  }

  addCover(grassBuckets, grassShape(32, 1), grassShape(8, 3), createCoverMaterial(0.032, 0.02, 0.18));
  addCover(wheatBuckets, wheatShape(16, 1), wheatShape(5, 2.5), createCoverMaterial(0.048, 0.04, 0.36));

  let lastX = NaN;
  let lastZ = NaN;
  let lastZoomed = false;
  return {
    entity,
    update(time: number, camera: Vec3, zoomed: boolean) {
      for (const material of materials) material.setParameter('coverTime', time);
      if (camera.x === lastX && camera.z === lastZ && zoomed === lastZoomed) return;
      lastX = camera.x;
      lastZ = camera.z;
      lastZoomed = zoomed;
      const half = GROUND_COVER_CHUNK_SIZE / 2;
      const range = zoomed ? 75 : 42;
      for (const { x, z, instance, near, far } of chunks) {
        const dx = Math.max(0, Math.abs(camera.x - x) - half);
        const dz = Math.max(0, Math.abs(camera.z - z) - half);
        const limit = range + (instance.mesh === near ? 5 : 0);
        const mesh = dx * dx + dz * dz <= limit * limit ? near : far;
        if (instance.mesh !== mesh) instance.mesh = mesh;
      }
    },
    dispose() {
      entity.destroy();
      for (const buffer of buffers) buffer.destroy();
      for (const mesh of meshes) mesh.destroy();
      for (const material of materials) material.destroy();
    },
  };
}
