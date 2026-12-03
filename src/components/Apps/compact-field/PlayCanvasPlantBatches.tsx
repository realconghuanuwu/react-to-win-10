import { useEffect, useRef } from 'react';
import { useApp, useAppEvent, useModel } from '@playcanvas/react/hooks';
import {
  BoundingBox, BoxGeometry, ConeGeometry, Entity, Mat4, Mesh, MeshInstance, Quat,
  StandardMaterial, Vec3, VertexBuffer, VertexFormat, math,
  type ContainerResource, type Entity as PlayCanvasEntity,
} from 'playcanvas';
import type { RefObject } from 'react';
import { createUtilityPoleLayout, type createNatureLayout } from './natureLayout';
import { getTerrainHeight, MAP_HALF } from './worldMap';

const NATURE_ROOT = import.meta.env.BASE_URL + 'assets/compact-field/nature/';
const SPRING = NATURE_ROOT + 'gravel-rally-spring.glb';
const SPRING_LOD = NATURE_ROOT + 'gravel-rally-spring-lod.glb';
const TREE_SPECIES = ['Oak', 'Poplar', 'Pine', 'Hornbeam', 'Birch', 'Sapling'];
const BUSH_SPECIES = ['Hazel', 'Bush', 'Scrub'];
const CHUNKS = 8;
const CELL_SIZE = MAP_HALF * 2 / CHUNKS;
const UP = new Vec3(0, 1, 0);
type Layout = ReturnType<typeof createNatureLayout>;

function PlantBatches({ layout, camera, zoomed }: {
  layout: Layout;
  camera: RefObject<PlayCanvasEntity | null>;
  zoomed: boolean;
}) {
  const app = useApp();
  const boundsRef = useRef<{ x: number; z: number; near: Entity; far: Entity }[]>([]);
  const lastView = useRef({ x: NaN, z: NaN, zoomed: false });
  const { asset: detailed } = useModel(SPRING);
  const { asset: distant } = useModel(SPRING_LOD);
  const { asset: rockOne } = useModel(NATURE_ROOT + 'Rock1.glb');
  const { asset: rockTwo } = useModel(NATURE_ROOT + 'Rock2.glb');
  const { asset: rockThree } = useModel(NATURE_ROOT + 'Rock3.glb');
  useEffect(() => {
    if (!detailed?.resource || !distant?.resource || !rockOne?.resource || !rockTwo?.resource || !rockThree?.resource) return;
    const nearPrefab = (detailed.resource as ContainerResource).instantiateRenderEntity();
    const farPrefab = (distant.resource as ContainerResource).instantiateRenderEntity();
    const rockPrefabs = [rockOne, rockTwo, rockThree].map((asset) =>
      (asset?.resource as ContainerResource | undefined)?.instantiateRenderEntity(),
    );
    const scene = new Entity('Battlefield vegetation and boulders');
    const buffers: VertexBuffer[] = [];
    const format = VertexFormat.getDefaultInstancingFormat(app.graphicsDevice);
    const point = new Vec3();
    const scale = new Vec3();
    const yaw = new Quat();
    const placement = new Mat4();
    const transform = new Mat4();
    const tempBounds = new BoundingBox();

    function addDetail(
      template: PlayCanvasEntity, name: string, bucket: Layout['trees'], shadow: boolean, footY = 0,
    ) {
      const group = new Entity(name);
      scene.addChild(group);
      for (const render of template.findComponents('render')) {
        for (const part of render.meshInstances) {
          const sourceMesh = part.mesh;
          const sourceMaterial = part.material;
          if (!sourceMesh || !sourceMaterial) continue;
          const batch = new Entity(part.node.name);
          const matrix = part.node.getWorldTransform();
          const bounds = new BoundingBox();
          const data = new Float32Array(bucket.length * 16);
          for (let i = 0; i < bucket.length; i++) {
            const item = bucket[i];
            point.set(item.x, getTerrainHeight(item.x, item.z) - 0.04 - footY * item.scale, item.z);
            scale.set(item.scale, item.scale, item.scale);
            yaw.setFromAxisAngle(UP, item.rotY * math.RAD_TO_DEG);
            placement.setTRS(point, yaw, scale);
            transform.mul2(placement, matrix);
            data.set(transform.data, i * 16);
            tempBounds.setFromTransformedAabb(sourceMesh.aabb, transform);
            if (i === 0) bounds.copy(tempBounds);
            else bounds.add(tempBounds);
          }
          const buffer = new VertexBuffer(app.graphicsDevice, format, bucket.length, { data });
          buffers.push(buffer);
          const mesh = new MeshInstance(sourceMesh, sourceMaterial, batch);
          mesh.setInstancing(buffer, true);
          batch.addComponent('render', { meshInstances: [mesh], castShadows: shadow, receiveShadows: true });
          batch.render!.customAabb = bounds;
          group.addChild(batch);
        }
      }
      return group;
    }

    function bucketByCell(plants: Layout['trees'], kind: number) {
      const buckets = new Map<number, Layout['trees']>();
      for (const plant of plants) {
        if (plant.kind !== kind) continue;
        const x = math.clamp(Math.floor((plant.x + MAP_HALF) / CELL_SIZE), 0, CHUNKS - 1);
        const z = math.clamp(Math.floor((plant.z + MAP_HALF) / CELL_SIZE), 0, CHUNKS - 1);
        const index = z * CHUNKS + x;
        const bucket = buckets.get(index);
        if (bucket) bucket.push(plant);
        else buckets.set(index, [plant]);
      }
      return buckets;
    }

    function createBatches(species: string[], plants: Layout['trees'], castShadows: boolean) {
      for (let kind = 0; kind < species.length; kind++) {
        const near = nearPrefab.findByName(species[kind]);
        const far = farPrefab.findByName(species[kind]);
        if (!(near instanceof Entity)) continue;
        for (const [index, bucket] of bucketByCell(plants, kind)) {
          const name = `${species[kind]} ${index}`;
          const nearGroup = addDetail(near, `${name} near`, bucket, castShadows);
          if (far instanceof Entity) {
            nearGroup.enabled = false;
            const farGroup = addDetail(far, `${name} far`, bucket, false);
            boundsRef.current.push({
              x: -MAP_HALF + (index % CHUNKS + 0.5) * CELL_SIZE,
              z: -MAP_HALF + (Math.floor(index / CHUNKS) + 0.5) * CELL_SIZE,
              near: nearGroup,
              far: farGroup,
            });
          }
        }
      }
    }

    createBatches(TREE_SPECIES, layout.trees, true);
    createBatches(BUSH_SPECIES, layout.bushes, false);
    for (const [kind, rock] of rockPrefabs.entries()) {
      if (!rock) continue;
      let footY = Infinity;
      for (const render of rock.findComponents('render')) {
        for (const part of render.meshInstances) footY = Math.min(footY, part.aabb.getMin().y);
      }
      if (!Number.isFinite(footY)) continue;
      for (const [index, bucket] of bucketByCell(layout.rocks, kind)) {
        addDetail(rock, `Boulders ${kind},${index}`, bucket, false, footY);
      }
    }

    const poles = new Entity('Utility pole template');
    const wood = new StandardMaterial();
    wood.diffuse.fromString('#5c4b39');
    wood.gloss = 0.08;
    wood.update();
    const poleMesh = Mesh.fromGeometry(app.graphicsDevice, new ConeGeometry({
      baseRadius: 0.085, peakRadius: 0.065, height: 3.2, heightSegments: 1, capSegments: 6,
    }));
    const armMesh = Mesh.fromGeometry(app.graphicsDevice, new BoxGeometry({
      halfExtents: new Vec3(0.475, 0.035, 0.04),
    }));
    for (const [name, sourceMesh, height] of [['Pole', poleMesh, 1.6], ['Arm', armMesh, 2.95]] as const) {
      const part = new Entity(name);
      part.setLocalPosition(0, height, 0);
      part.addComponent('render', { meshInstances: [new MeshInstance(sourceMesh, wood, part)] });
      poles.addChild(part);
    }
    const poleLayout = createUtilityPoleLayout().map(({ x, z, yaw: rotY }) => ({ x, z, rotY, scale: 1, kind: 0 }));
    for (const [index, bucket] of bucketByCell(poleLayout, 0)) {
      addDetail(poles, `Utility poles ${index}`, bucket, true, 0.01);
    }
    app.root.addChild(scene);
    lastView.current.x = NaN;

    let disposed = false;
    const beforeDeviceTeardown = app.once('destroy', dispose);
    function dispose() {
      if (disposed) return;
      disposed = true;
      boundsRef.current = [];
      scene.destroy();
      for (const buffer of buffers) buffer.destroy();
      nearPrefab.destroy();
      farPrefab.destroy();
      for (const rock of rockPrefabs) rock?.destroy();
      poles.destroy();
      wood.destroy();
    }
    return () => {
      beforeDeviceTeardown.off();
      dispose();
    };
  }, [app, detailed, distant, layout, rockOne, rockTwo, rockThree]);

  useAppEvent('update', () => {
    const position = camera.current?.getPosition();
    if (!position) return;
    const view = lastView.current;
    if (position.x === view.x && position.z === view.z && zoomed === view.zoomed) return;
    view.x = position.x;
    view.z = position.z;
    view.zoomed = zoomed;
    for (const { x, z, near, far } of boundsRef.current) {
      const radius = (zoomed ? 110 : 70) + (near.enabled ? 10 : 0);
      const dx = position.x - x;
      const dz = position.z - z;
      near.enabled = dx * dx + dz * dz <= radius * radius;
      far.enabled = !near.enabled;
    }
  });

  return null;
}

export default PlantBatches;
