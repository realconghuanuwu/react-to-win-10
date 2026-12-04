import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';

const RESULT_FRAMES = 8;
const SETTLE_FRAMES = 6;
const OCCLUSION_SCALE = 0.25;

export function createViewportOcclusion(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  initialEnabled = true,
) {
  const depthScene = new THREE.Scene();
  const depthCamera = new THREE.PerspectiveCamera();
  depthCamera.matrixAutoUpdate = false;
  const occluders = new THREE.Group();
  const proxies = new THREE.Group();
  depthScene.add(occluders, proxies);
  const boxGeometry = new THREE.BoxGeometry();
  const proxyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const emptyQueryMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthFunc: THREE.NeverDepth,
  });
  const resolveProxy = new THREE.Mesh(boxGeometry, emptyQueryMaterial);
  resolveProxy.occlusionTest = true;
  resolveProxy.frustumCulled = false;
  resolveProxy.visible = false;
  depthScene.add(resolveProxy);
  const depthMaterials = new Map<THREE.Side, THREE.MeshBasicMaterial>();
  const depthMeshes = new Map<THREE.Mesh, THREE.Mesh>();
  const targets: { object: THREE.Object3D; center: THREE.Vector3; size: THREE.Vector3 }[] = [];
  const queries = new Map<THREE.Mesh, THREE.Object3D>();
  const hidden = new Set<THREE.Object3D>();
  const suppressed: THREE.Object3D[] = [];
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const context = renderer.getContext();
  let queryRenderer: WebGPURenderer | undefined;
  let preparing = false;
  let enabled = initialEnabled;
  let disposed = false;
  let dirty = true;
  let width = 0;
  let height = 0;
  let settleFrames = 0;
  let resultFrames = 0;
  let completionProxy: THREE.Mesh | undefined;

  function depthMaterial(side: THREE.Side) {
    let material = depthMaterials.get(side);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ colorWrite: false, side });
      depthMaterials.set(side, material);
    }
    return material;
  }

  function invalidate() {
    hidden.clear();
    queries.clear();
    proxies.clear();
    completionProxy = undefined;
    resultFrames = 0;
  }

  // isOccluded reads results for the active render context.
  depthScene.onBeforeRender = () => {
    if (proxies.visible || !completionProxy || !queryRenderer?.isOccluded(completionProxy)) return;
    for (const [proxy, target] of queries) {
      if (queryRenderer.isOccluded(proxy)) hidden.add(target);
    }
    queries.clear();
  };

  // Quarter-resolution, non-MSAA depth/query context saves ~16x fillrate vs full-res MSAA.
  async function prepareQueries() {
    if (preparing || queryRenderer || disposed || !enabled) return;
    preparing = true;
    try {
      const { WebGPURenderer } = await import('three/webgpu');
      if (disposed || !enabled) return;
      const prepare = new WebGPURenderer({
        canvas: document.createElement('canvas'),
        forceWebGL: true,
        antialias: false,
        samples: 0,
        outputBufferType: THREE.UnsignedByteType,
      });
      await prepare.init();
      if (disposed) {
        void prepare.dispose();
        return;
      }
      queryRenderer = prepare;
      dirty = true;
    } catch {
      // The battle can render without occlusion if another context is unavailable.
    } finally {
      preparing = false;
    }
  }
  if (enabled) void prepareQueries();

  return {
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      invalidate();
      dirty = true;
      if (enabled) void prepareQueries();
    },
    markOccluders(root: THREE.Object3D) {
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh ||
          object instanceof THREE.SkinnedMesh || depthMeshes.has(object)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (!materials.length || !materials.every((material) =>
          material.visible && !material.transparent && material.depthWrite && material.depthTest &&
          material.alphaTest === 0 && !material.alphaHash && !material.stencilWrite &&
          !material.polygonOffset && !material.displacementMap
        )) return;
        const material = Array.isArray(object.material)
          ? materials.map((source) => depthMaterial(source.side))
          : depthMaterial(materials[0].side);
        const mesh = new THREE.Mesh(object.geometry, material);
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = -1;
        depthMeshes.set(object, mesh);
        occluders.add(mesh);
        dirty = true;
      });
    },
    add(object: THREE.Object3D, bounds: THREE.Box3) {
      if (bounds.isEmpty()) return;
      targets.push({
        object,
        center: bounds.getCenter(new THREE.Vector3()),
        size: bounds.getSize(new THREE.Vector3()).addScalar(0.02),
      });
      dirty = true;
    },
    render(camera: THREE.PerspectiveCamera) {
      const query = enabled ? queryRenderer : undefined;
      if (query && targets.length && !context.isContextLost() &&
        !(query.getContext() as WebGL2RenderingContext).isContextLost()) {
        camera.updateMatrixWorld();
        const canvas = renderer.domElement;
        const qWidth = Math.max(64, Math.round(canvas.width * OCCLUSION_SCALE));
        const qHeight = Math.max(64, Math.round(canvas.height * OCCLUSION_SCALE));
        const moved = width !== qWidth || height !== qHeight ||
          !depthCamera.matrix.equals(camera.matrixWorld) ||
          !depthCamera.projectionMatrix.equals(camera.projectionMatrix);
        if (moved || dirty) {
          invalidate();
          if (width !== qWidth || height !== qHeight) {
            width = qWidth;
            height = qHeight;
            query.setDrawingBufferSize(width, height, 1);
          }
          depthCamera.matrix.copy(camera.matrixWorld);
          depthCamera.matrixWorldNeedsUpdate = true;
          depthCamera.projectionMatrix.copy(camera.projectionMatrix);
          depthCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
          dirty = false;
          // Wait until the camera stays completely still before touching the 2nd WebGL2 context.
          settleFrames = SETTLE_FRAMES;
          resultFrames = RESULT_FRAMES + 1;
        } else if (settleFrames > 0) {
          settleFrames--;
        } else if (width > 0 && height > 0 && resultFrames === RESULT_FRAMES + 1) {
          viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          frustum.setFromProjectionMatrix(viewProjection);
          for (const { object, center, size } of targets) {
            if (!object.visible || frustum.planes.some(({ normal, constant }) =>
              normal.dot(center) + constant <= 0.2 +
              (Math.abs(normal.x) * size.x + Math.abs(normal.y) * size.y + Math.abs(normal.z) * size.z) / 2
            )) continue;
            const proxy = new THREE.Mesh(boxGeometry, proxyMaterial);
            proxy.occlusionTest = true;
            proxy.frustumCulled = false;
            proxy.position.copy(center);
            proxy.scale.copy(size);
            proxies.add(proxy);
            queries.set(proxy, object);
          }
          if (queries.size) {
            // A query that always fails the depth test distinguishes a ready batch from no result.
            completionProxy = new THREE.Mesh(boxGeometry, emptyQueryMaterial);
            completionProxy.occlusionTest = true;
            completionProxy.frustumCulled = false;
            proxies.add(completionProxy);
            for (const [source, mesh] of depthMeshes) {
              source.updateWorldMatrix(true, false);
              mesh.matrix.copy(source.matrixWorld);
              mesh.visible = source.visible;
            }
            proxies.visible = occluders.visible = true;
            resolveProxy.visible = false;
            query.autoClear = true;
            query.render(depthScene, depthCamera);
          }
          resultFrames--;
        } else if (resultFrames > 0 && queries.size) {
          proxies.visible = occluders.visible = false;
          // The WebGL2 backend starts reading the previous batch on the next query pass.
          resolveProxy.visible = resultFrames === RESULT_FRAMES;
          query.autoClear = false;
          query.render(depthScene, depthCamera);
          if (--resultFrames === 0 || !queries.size) {
            queries.clear();
            proxies.clear();
            completionProxy = undefined;
          }
        }
      } else {
        if (hidden.size || queries.size) invalidate();
        dirty = true;
      }

      for (const object of hidden) {
        if (!object.visible) continue;
        object.visible = false;
        suppressed.push(object);
      }
      try {
        renderer.render(scene, camera);
      } finally {
        for (const object of suppressed) object.visible = true;
        suppressed.length = 0;
      }
    },
    dispose() {
      disposed = true;
      void queryRenderer?.dispose();
      invalidate();
      depthMeshes.clear();
      occluders.clear();
      boxGeometry.dispose();
      proxyMaterial.dispose();
      emptyQueryMaterial.dispose();
      for (const material of depthMaterials.values()) material.dispose();
    },
  };
}
