import * as THREE from 'three';

const QUERIES_PER_FRAME = 12;
const OCCLUDER_RENDER_ORDER = -2;
const MAX_ROTATION_CHANGE_DOT = Math.cos(THREE.MathUtils.degToRad(0.15) / 2);

interface OcclusionTarget {
  object: THREE.Object3D;
  center: THREE.Vector3;
  size: THREE.Vector3;
  query: WebGLQuery | null;
  view: number;
}

export function createViewportOcclusion(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  // WebGLRenderer only creates WebGL 2 contexts in the installed Three.js version.
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const targets: OcclusionTarget[] = [];
  const pending = new Set<OcclusionTarget>();
  const hidden = new Set<OcclusionTarget>();
  const suppressed: THREE.Object3D[] = [];
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, fog: false });
  const proxies = new THREE.Group();
  scene.add(proxies);

  const slots = Array.from({ length: QUERIES_PER_FRAME }, () => {
    const box = new THREE.Mesh(geometry, material);
    box.visible = false;
    box.frustumCulled = false;
    box.renderOrder = OCCLUDER_RENDER_ORDER + 1;
    const slot = { box, query: null as WebGLQuery | null };
    box.onBeforeRender = () => { gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, slot.query!); };
    box.onAfterRender = () => { gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE); };
    proxies.add(box);
    return slot;
  });

  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  const lastPosition = new THREE.Vector3();
  const lastRotation = new THREE.Quaternion();
  let lastWidth = 0;
  let lastHeight = 0;
  let view = 0;
  let nextTarget = 0;

  function invalidate() {
    view++;
    hidden.clear();
  }

  function onContextLost() {
    for (const target of targets) target.query = null;
    pending.clear();
    invalidate();
  }

  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  return {
    markOccluders(root: THREE.Object3D) {
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (materials.every((item) => !item.transparent && item.depthWrite)) {
          object.renderOrder = OCCLUDER_RENDER_ORDER;
        }
      });
    },
    add(object: THREE.Object3D, bounds: THREE.Box3) {
      if (bounds.isEmpty()) return;
      targets.push({
        object,
        center: bounds.getCenter(new THREE.Vector3()),
        size: bounds.getSize(new THREE.Vector3()),
        query: null,
        view: -1,
      });
    },
    render(camera: THREE.PerspectiveCamera) {
      for (const { box } of slots) box.visible = false;
      if (gl.isContextLost() || !targets.length) {
        renderer.render(scene, camera);
        return;
      }

      camera.updateMatrixWorld();
      const { width, height } = renderer.domElement;
      const viewChanged = view === 0 || width !== lastWidth || height !== lastHeight
        || !lastProjection.equals(camera.projectionMatrix)
        || lastPosition.distanceToSquared(camera.position) > 0.05 ** 2
        || Math.abs(lastRotation.dot(camera.quaternion)) < MAX_ROTATION_CHANGE_DOT;
      if (viewChanged) {
        lastWidth = width;
        lastHeight = height;
        lastProjection.copy(camera.projectionMatrix);
        lastPosition.copy(camera.position);
        lastRotation.copy(camera.quaternion);
        invalidate();
      }

      for (const target of pending) {
        const query = target.query!;
        if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) continue;
        pending.delete(target);
        if (target.view === view && !gl.getQueryParameter(query, gl.QUERY_RESULT)) hidden.add(target);
      }

      if (!viewChanged) {
        viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(viewProjection);
        let used = 0;
        // Only classify bounds wholly in view so a small turn cannot reveal an untested edge.
        for (let checked = 0; checked < targets.length && used < slots.length; checked++) {
          const target = targets[nextTarget];
          nextTarget = (nextTarget + 1) % targets.length;
          if (!target.object.visible || target.view === view || pending.has(target)) continue;
          target.view = view;
          const { center, size } = target;
          if (frustum.planes.some(({ normal, constant }) => normal.dot(center) + constant <= 0.2
            + (Math.abs(normal.x) * size.x + Math.abs(normal.y) * size.y + Math.abs(normal.z) * size.z) / 2)) continue;

          target.query ??= gl.createQuery();
          if (!target.query) break;
          pending.add(target);
          const slot = slots[used++];
          slot.query = target.query;
          slot.box.position.copy(center);
          slot.box.scale.copy(size);
          slot.box.visible = true;
        }
      }

      for (const { object } of hidden) {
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
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      for (const { query } of targets) if (query) gl.deleteQuery(query);
      proxies.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
