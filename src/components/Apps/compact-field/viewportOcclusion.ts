import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';

const RESULT_FRAMES = 6;
const OCCLUSION_SCALE = 0.2;
const MAX_QUERY_WIDTH = 320;
const MAX_QUERY_HEIGHT = 180;
const QUERY_INTERVAL_MS = 85;
// Conservative proxy padding prevents edge popping across gentle camera smoothing between query batches
const PROXY_PADDING = 0.75;
// Refresh queries once camera drifts beyond 0.22m or rotates > ~0.45 deg
const REFRESH_MOVE_DIST_SQ = 0.22 * 0.22;
const REFRESH_DIR_DOT = 0.99997;
// Hard-invalidate hidden set immediately on sudden camera snaps, view switches, or fast whip pans (> 1.8m or > 3.2 deg)
const HARD_INVALIDATE_DIST_SQ = 1.8 * 1.8;
const HARD_INVALIDATE_DIR_DOT = 0.9984;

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

  // Do NOT pool/alias proxy or sentinel Mesh instances across adjacent batches:
  // Three.js WebGLBackend stores resolved occlusion results in a WeakSet<Object3D> asynchronously,
  // so reusing a Mesh reference before the next batch resolves reads stale occluded state and flickers chunks.
  let completionSentinel: THREE.Mesh | undefined;

  const depthMaterials = new Map<THREE.Side, THREE.MeshBasicMaterial>();
  const depthMeshes = new Map<THREE.Mesh, THREE.Mesh>();
  const syncedOccluders = new WeakSet<THREE.Mesh>();
  const occluderRoots = new Set<THREE.Object3D>();
  const targets: { object: THREE.Object3D; center: THREE.Vector3; size: THREE.Vector3 }[] = [];
  const queries = new Map<THREE.Mesh, THREE.Object3D>();
  const hidden = new Set<THREE.Object3D>();
  const suppressed: THREE.Object3D[] = [];
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const lastQueryPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastQueryDir = new THREE.Vector3(0, 0, -1);
  const curDir = new THREE.Vector3();
  let lastProjScale = NaN;
  let lastQueryAt = -Infinity;

  const context = renderer.getContext();
  let queryRenderer: WebGPURenderer | undefined;
  let preparing = false;
  let enabled = initialEnabled;
  let disposed = false;
  let dirty = true;
  let width = 0;
  let height = 0;
  let resultFrames = 0;
  let batchActive = false;

  function depthMaterial(side: THREE.Side) {
    let material = depthMaterials.get(side);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ colorWrite: false, side });
      depthMaterials.set(side, material);
    }
    return material;
  }

  function releaseBatchProxies() {
    proxies.clear();
    queries.clear();
    completionSentinel = undefined;
    batchActive = false;
    resultFrames = 0;
  }

  function invalidate() {
    hidden.clear();
    releaseBatchProxies();
    lastQueryPos.set(Infinity, Infinity, Infinity);
    lastProjScale = NaN;
  }

  function createProxy(): THREE.Mesh {
    const mesh = new THREE.Mesh(boxGeometry, proxyMaterial);
    mesh.occlusionTest = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  // isOccluded reads resolved hardware query results for the previous batch atomically without flicker.
  depthScene.onBeforeRender = () => {
    if (proxies.visible || !batchActive || !completionSentinel || !queryRenderer?.isOccluded(completionSentinel)) return;
    hidden.clear();
    for (const [proxy, target] of queries) {
      if (queryRenderer.isOccluded(proxy)) hidden.add(target);
    }
    releaseBatchProxies();
  };

  // Low-resolution, non-MSAA depth/query context saves >25x fillrate vs full-res MSAA.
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

  function buildOccluderMeshes(root: THREE.Object3D) {
    root.updateWorldMatrix(true, true);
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
      mesh.matrix.copy(object.matrixWorld);
      mesh.renderOrder = -1;
      depthMeshes.set(object, mesh);
      syncedOccluders.add(object);
      occluders.add(mesh);
      dirty = true;
    });
  }

  return {
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      invalidate();
      dirty = true;
      if (enabled) {
        for (const root of occluderRoots) buildOccluderMeshes(root);
        void prepareQueries();
      }
    },
    markOccluders(root: THREE.Object3D) {
      occluderRoots.add(root);
      if (enabled) buildOccluderMeshes(root);
    },
    add(object: THREE.Object3D, bounds: THREE.Box3) {
      if (bounds.isEmpty()) return;
      targets.push({
        object,
        center: bounds.getCenter(new THREE.Vector3()),
        size: bounds.getSize(new THREE.Vector3()).addScalar(PROXY_PADDING),
      });
      dirty = true;
    },
    render(camera: THREE.PerspectiveCamera, renderFn?: () => void) {
      if (!enabled) {
        if (renderFn) renderFn();
        else renderer.render(scene, camera);
        return;
      }
      const query = queryRenderer;
      if (query && targets.length && !context.isContextLost() &&
        !(query.getContext() as WebGL2RenderingContext).isContextLost()) {
        camera.updateMatrixWorld();
        const canvas = renderer.domElement;
        const qWidth = Math.min(MAX_QUERY_WIDTH, Math.max(64, Math.round(canvas.width * OCCLUSION_SCALE)));
        const qHeight = Math.min(MAX_QUERY_HEIGHT, Math.max(64, Math.round(canvas.height * OCCLUSION_SCALE)));
        const resized = width !== qWidth || height !== qHeight;
        const projScale = camera.projectionMatrix.elements[5];
        const projChanged = lastProjScale !== projScale;

        camera.getWorldDirection(curDir);
        const posDistSq = camera.position.distanceToSquared(lastQueryPos);
        const dirDot = curDir.dot(lastQueryDir);

        if (resized || projChanged || posDistSq > HARD_INVALIDATE_DIST_SQ || dirDot < HARD_INVALIDATE_DIR_DOT) {
          hidden.clear();
          if (batchActive) releaseBatchProxies();
          dirty = true;
        } else if (posDistSq > REFRESH_MOVE_DIST_SQ || dirDot < REFRESH_DIR_DOT) {
          dirty = true;
        }

        if (resized) {
          width = qWidth;
          height = qHeight;
          query.setDrawingBufferSize(width, height, 1);
          dirty = true;
        }

        const now = performance.now();
        if (batchActive) {
          proxies.visible = occluders.visible = false;
          // The WebGL2 backend starts polling the submitted query batch on subsequent frames.
          resolveProxy.visible = resultFrames === RESULT_FRAMES;
          query.autoClear = false;
          query.render(depthScene, depthCamera);
          if (batchActive && --resultFrames <= 0) {
            releaseBatchProxies();
          }
        } else if (dirty && width > 0 && height > 0 && now - lastQueryAt >= QUERY_INTERVAL_MS) {
          lastQueryAt = now;
          dirty = false;
          lastQueryPos.copy(camera.position);
          lastQueryDir.copy(curDir);
          lastProjScale = projScale;

          depthCamera.matrix.copy(camera.matrixWorld);
          depthCamera.matrixWorldNeedsUpdate = true;
          depthCamera.projectionMatrix.copy(camera.projectionMatrix);
          depthCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);

          viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          frustum.setFromProjectionMatrix(viewProjection);

          for (let i = 0; i < targets.length; i++) {
            const { object, center, size } = targets[i];
            // Test even currently-hidden objects so they unhide promptly once revealed
            const isCurrentlyHidden = hidden.has(object);
            if ((!object.visible && !isCurrentlyHidden) || frustum.planes.some(({ normal, constant }) =>
              normal.dot(center) + constant <= 0.15 +
              (Math.abs(normal.x) * size.x + Math.abs(normal.y) * size.y + Math.abs(normal.z) * size.z) * 0.5
            )) {
              if (isCurrentlyHidden) hidden.delete(object);
              continue;
            }
            const proxy = createProxy();
            proxy.position.copy(center);
            proxy.scale.copy(size);
            proxies.add(proxy);
            queries.set(proxy, object);
          }

          if (queries.size) {
            completionSentinel = new THREE.Mesh(boxGeometry, emptyQueryMaterial);
            completionSentinel.occlusionTest = true;
            completionSentinel.frustumCulled = false;
            proxies.add(completionSentinel);
            for (const [source, mesh] of depthMeshes) {
              if (!syncedOccluders.has(source)) {
                source.updateWorldMatrix(true, false);
                mesh.matrix.copy(source.matrixWorld);
                syncedOccluders.add(source);
              }
              mesh.visible = source.visible;
            }
            proxies.visible = occluders.visible = true;
            resolveProxy.visible = false;
            query.autoClear = true;
            query.render(depthScene, depthCamera);
            batchActive = true;
            resultFrames = RESULT_FRAMES;
          } else {
            hidden.clear();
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
        if (renderFn) renderFn();
        else renderer.render(scene, camera);
      } finally {
        for (let i = 0; i < suppressed.length; i++) suppressed[i].visible = true;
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
