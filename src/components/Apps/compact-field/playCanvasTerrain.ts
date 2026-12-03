import {
  ADDRESS_CLAMP_TO_EDGE, Entity, FILTER_LINEAR_MIPMAP_LINEAR, Mesh, MeshInstance,
  PIXELFORMAT_SRGBA8, SEMANTIC_COLOR, SHADERLANGUAGE_GLSL, StandardMaterial, Texture,
  TYPE_FLOAT32, calculateNormals, version, type GraphicsDevice,
} from 'playcanvas';
import { colorTerrainSurface, paintTerrainRoads } from './terrainSurface';
import { MAP_HALF, ROAD_CURVE, TERRAIN_SEGMENTS } from './worldMap';

const CHUNK_SEGMENTS = 32;

function makeRoadMaterial(device: GraphicsDevice) {
  const image = paintTerrainRoads();
  const texture = new Texture(device, {
    width: image.width, height: image.height, format: PIXELFORMAT_SRGBA8,
    mipmaps: true, minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
    addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE, anisotropy: 8,
  });
  texture.setSource(image);

  const material = new StandardMaterial();
  material.diffuseMap = texture;
  material.diffuseVertexColor = true;
  material.vertexColorGamma = false;
  material.useMetalness = true;
  material.metalness = 0.02;
  material.gloss = 0.04;
  material.shaderChunksVersion = version.split('.').slice(0, 2).join('.');
  material.getShaderChunks(SHADERLANGUAGE_GLSL).set('diffusePS', `
    void getAlbedo() {
      vec2 uv = {STD_DIFFUSE_TEXTURE_UV};
      vec4 paint = texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, uv, {STD_TEXTURE_BIAS});
      dAlbedo = mix(vVertexColor.rgb, paint.rgb, paint.a);
      vec2 world = (uv - 0.5) * ${(MAP_HALF * 2).toFixed(1)};
      float center = ${ROAD_CURVE.broadAmplitude.toFixed(1)} * sin(world.y * ${ROAD_CURVE.broadFrequency})
                   + ${ROAD_CURVE.shortAmplitude.toFixed(1)} * sin(world.y * ${ROAD_CURVE.shortFrequency});
      float lateral = world.x - center;
      vec2 edge = vec2(abs(lateral) - 0.12, abs(mod(world.y, 1.6) - 0.8) - 0.24);
      vec2 pixel = max(vec2(fwidth(lateral), fwidth(world.y)) * 0.5, vec2(0.001));
      vec2 dash = 1.0 - smoothstep(-pixel, pixel, edge);
      dAlbedo = mix(dAlbedo, vec3(0.5520, 0.4793, 0.2705), dash.x * dash.y * paint.a);
    }
  `);
  material.update();
  return { material, texture };
}

function gridIndices(width: number, depth: number) {
  const row = width + 1;
  const indices = new Uint32Array(width * depth * 6);
  let index = 0;
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const a = z * row + x;
      const b = a + row;
      indices.set([a, b, a + 1, b, b + 1, a + 1], index);
      index += 6;
    }
  }
  return indices;
}

export function createPlayCanvasTerrain(device: GraphicsDevice) {
  const row = TERRAIN_SEGMENTS + 1;
  const step = MAP_HALF * 2 / TERRAIN_SEGMENTS;
  const positions = new Float32Array(row * row * 3);
  for (let z = 0; z < row; z++) {
    for (let x = 0; x < row; x++) {
      const i = (z * row + x) * 3;
      positions[i] = x * step - MAP_HALF;
      positions[i + 2] = z * step - MAP_HALF;
    }
  }
  const colors = colorTerrainSurface(positions);
  // Calculate normals once on the whole grid to keep both sides of a chunk seam identical.
  const normals = calculateNormals(positions, gridIndices(TERRAIN_SEGMENTS, TERRAIN_SEGMENTS));
  const { texture, material } = makeRoadMaterial(device);
  const entity = new Entity('Battlefield ground');
  const meshes: Mesh[] = [];
  for (let startZ = 0; startZ < TERRAIN_SEGMENTS; startZ += CHUNK_SEGMENTS) {
    const depth = Math.min(CHUNK_SEGMENTS, TERRAIN_SEGMENTS - startZ);
    for (let startX = 0; startX < TERRAIN_SEGMENTS; startX += CHUNK_SEGMENTS) {
      const width = Math.min(CHUNK_SEGMENTS, TERRAIN_SEGMENTS - startX);
      const count = (width + 1) * (depth + 1);
      const chunkPositions = new Float32Array(count * 3);
      const chunkNormals = new Float32Array(count * 3);
      const chunkColors = new Float32Array(count * 4);
      const uvs = new Float32Array(count * 2);
      let vertex = 0;
      for (let z = startZ; z <= startZ + depth; z++) {
        for (let x = startX; x <= startX + width; x++) {
          const i = (z * row + x) * 3;
          const j = vertex * 3;
          chunkPositions.set(positions.subarray(i, i + 3), j);
          chunkNormals.set([normals[i], normals[i + 1], normals[i + 2]], j);
          chunkColors.set([colors[i], colors[i + 1], colors[i + 2], 1], vertex * 4);
          uvs.set([x / TERRAIN_SEGMENTS, z / TERRAIN_SEGMENTS], vertex * 2);
          vertex++;
        }
      }
      const chunk = new Entity(`Ground ${startX},${startZ}`);
      const mesh = new Mesh(device);
      mesh.setPositions(chunkPositions);
      mesh.setNormals(chunkNormals);
      mesh.setVertexStream(SEMANTIC_COLOR, chunkColors, 4, count, TYPE_FLOAT32);
      mesh.setUvs(0, uvs);
      mesh.setIndices(gridIndices(width, depth));
      mesh.update();
      const instance = new MeshInstance(mesh, material, chunk);
      meshes.push(mesh);
      chunk.addComponent('render', { meshInstances: [instance], castShadows: false, receiveShadows: true });
      entity.addChild(chunk);
    }
  }
  return {
    entity,
    dispose() {
      entity.destroy();
      for (const mesh of meshes) mesh.destroy();
      material.destroy();
      texture.destroy();
    },
  };
}
