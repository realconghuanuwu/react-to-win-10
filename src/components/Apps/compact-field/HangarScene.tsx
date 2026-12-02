import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { loadCachedGltf, prefetchGltfModels } from './gltfCache';
import { INFANTRY_SPECS, INFANTRY_WEAPON_URLS } from './infantryActor';
import { TANK_SPECS } from './tankActor';
import type { Faction } from './worldMap';

interface HangarSceneProps {
  faction: Faction;
}

export function HangarScene({ faction }: HangarSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const factionRef = useRef<Faction>(faction);
  factionRef.current = faction;
  const swapModelRef = useRef<((nextFaction: Faction) => void) | null>(null);
  const [loadingModel, setLoadingModel] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const controller = new AbortController();
    let disposed = false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setLoadingModel(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 500);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1014);
    scene.fog = new THREE.FogExp2(0x0d1014, 0.048);

    const camera = new THREE.PerspectiveCamera(
      38,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 500),
      0.1,
      80,
    );

    // Three-point industrial hangar lighting
    const hemi = new THREE.HemisphereLight(0x9fb8d4, 0x161a1f, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.3);
    keyLight.position.set(4.5, 7.5, 5.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -4.5;
    keyLight.shadow.camera.right = 4.5;
    keyLight.shadow.camera.top = 4.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x5b9be0, 1.5);
    rimLight.position.set(-5.5, 3.2, -5.0);
    scene.add(rimLight);

    const amberAccent = new THREE.PointLight(0xf5821f, 4.2, 12, 1.8);
    amberAccent.position.set(3.2, 1.8, -2.6);
    scene.add(amberAccent);

    // Hangar floor & turntable pad
    const floorGeo = new THREE.CircleGeometry(30, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x161a1f,
      roughness: 0.82,
      metalness: 0.22,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const padGeo = new THREE.CylinderGeometry(2.8, 3.05, 0.1, 48);
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x1e242b,
      roughness: 0.65,
      metalness: 0.45,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0.05;
    pad.receiveShadow = true;
    scene.add(pad);

    const ringGeo = new THREE.RingGeometry(2.84, 2.91, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf5821f,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.012;
    scene.add(ring);

    // Subtle industrial pillars in background for depth
    const pillarGeo = new THREE.BoxGeometry(0.42, 7.5, 0.42);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1b2026,
      roughness: 0.75,
      metalness: 0.35,
    });
    const pillarCoords: [number, number][] = [
      [-6.5, -6.5],
      [6.5, -6.5],
      [-7.5, 1.5],
      [7.5, 1.5],
    ];
    for (const [px, pz] of pillarCoords) {
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(px, 3.75, pz);
      scene.add(pillar);
    }

    const tankPivot = new THREE.Group();
    tankPivot.position.y = 0.1;
    scene.add(tankPivot);

    let activeModel: THREE.Object3D | null = null;
    let targetCamDist = 5.4;
    let currentCamDist = 5.4;

    async function showFactionTank(targetFaction: Faction) {
      setLoadingModel(true);
      try {
        const spec = targetFaction === 'soviet' ? TANK_SPECS.t34 : TANK_SPECS.tiger1;
        const url = `${import.meta.env.BASE_URL}${spec.url}`;
        const gltf = await loadCachedGltf(url, controller.signal);
        if (disposed || factionRef.current !== targetFaction) return;

        if (activeModel) {
          tankPivot.remove(activeModel);
          activeModel = null;
        }

        const model = gltf.scene.clone(true);
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });

        // Normalize framing so both T-34 and Tiger I sit centered on the pad
        const rawBox = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        rawBox.getSize(size);
        rawBox.getCenter(center);

        const maxHoriz = Math.max(size.x, size.z, 0.01);
        const targetLength = 3.4;
        const normScale = targetLength / maxHoriz;
        model.scale.setScalar(normScale);

        const scaledBox = new THREE.Box3().setFromObject(model);
        const scaledCenter = new THREE.Vector3();
        scaledBox.getCenter(scaledCenter);
        model.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);

        tankPivot.add(model);
        activeModel = model;
        targetCamDist = 5.3;
      } catch {
        // Ignore abort/transient errors
      } finally {
        if (!disposed) setLoadingModel(false);
      }
    }

    swapModelRef.current = (nextFaction: Faction) => {
      void showFactionTank(nextFaction);
    };
    void showFactionTank(factionRef.current);

    // Warm remaining battle models in the background while the user is in the Hangar
    const prefetchTimer = window.setTimeout(() => {
      if (disposed) return;
      const base = import.meta.env.BASE_URL;
      prefetchGltfModels([
        `${base}${TANK_SPECS.t34.url}`,
        `${base}${TANK_SPECS.tiger1.url}`,
        `${base}${INFANTRY_SPECS.azusa.url}`,
        `${base}${INFANTRY_SPECS.koharu.url}`,
        `${base}${INFANTRY_WEAPON_URLS.ak47}`,
        `${base}${INFANTRY_WEAPON_URLS.m4a1}`,
        `${base}${INFANTRY_WEAPON_URLS.at4}`,
        `${base}assets/compact-field/rural-buildings.glb`,
      ]);
    }, 600);

    // Orbit controls state (lightweight, zero external dependency)
    let yaw = 0.62;
    let targetYaw = 0.62;
    let pitch = 0.24;
    let targetPitch = 0.24;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let idleResumeAt = 0;

    const canvas = renderer.domElement;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      targetYaw -= dx * 0.0075;
      targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.0055, 0.08, 0.68);
      idleResumeAt = performance.now() + 2600;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      canvas.releasePointerCapture?.(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetCamDist = THREE.MathUtils.clamp(targetCamDist + e.deltaY * 0.003, 3.8, 7.6);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let prevTime = performance.now();
    const lookTarget = new THREE.Vector3(0, 0.78, 0);

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      if (!dragging && now > idleResumeAt) {
        targetYaw += dt * 0.14;
      }

      const damp = 1 - Math.exp(-8 * dt);
      yaw += (targetYaw - yaw) * damp;
      pitch += (targetPitch - pitch) * damp;
      currentCamDist += (targetCamDist - currentCamDist) * damp;

      const cosP = Math.cos(pitch);
      camera.position.set(
        Math.sin(yaw) * cosP * currentCamDist,
        0.78 + Math.sin(pitch) * currentCamDist,
        Math.cos(yaw) * cosP * currentCamDist,
      );
      camera.lookAt(lookTarget);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.clearTimeout(prefetchTimer);
      swapModelRef.current = null;
      controller.abort();
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      renderer.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  useEffect(() => {
    swapModelRef.current?.(faction);
  }, [faction]);

  return (
    <div className="hangar-viewport" ref={containerRef} aria-label="3D tank hangar">
      {loadingModel && <div className="hangar-loading-pill">Loading tank model…</div>}
    </div>
  );
}
