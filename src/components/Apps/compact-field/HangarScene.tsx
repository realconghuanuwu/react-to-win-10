import { useCallback, useEffect, useRef, useState } from 'react';
import { Application, Entity, Gltf } from '@playcanvas/react';
import { Camera, Light, Render } from '@playcanvas/react/components';
import { useApp, useAppEvent, useModel } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL, BoundingBox, Color, FOG_EXP2, SHADERLANGUAGE_GLSL, StandardMaterial, TONEMAP_ACES, basisInitialize, dracoInitialize, math, version,
  type Entity as PlayCanvasEntity,
} from 'playcanvas';
import { prefetchGltfModels } from './gltfCache';
import { hasCoarsePointer } from './renderBudget';
import { INFANTRY_SPECS, INFANTRY_WEAPON_URLS } from './infantryActor';
import { isPlaneId, PLANE_SPECS, type PlaneId } from './planeActor';
import { TANK_SPECS, type TankId } from './tankActor';
import { fabricAlbedo, isFabricPaint, isPaintedArmor, TANK_PAINTS, TANK_PAINT_VARYING, type TankPaint } from './tankPaint';
import { usePlayCanvasRenderBudget } from './usePlayCanvasRenderBudget';

type ModelStatus = 'ready' | 'error';

const BASE = import.meta.env.BASE_URL;
dracoInitialize({
  jsUrl: `${BASE}assets/compact-field/draco/draco_wasm_wrapper.js`,
  wasmUrl: `${BASE}assets/compact-field/draco/draco_decoder.wasm`,
  lazyInit: true,
});
basisInitialize({
  glueUrl: `${BASE}assets/compact-field/basis/basis_transcoder.js`,
  wasmUrl: `${BASE}assets/compact-field/basis/basis_transcoder.wasm`,
  lazyInit: true,
});
// All tank GLBs share the same real-world scale (WORLD_SCALE = 3). Use a single
// uniform hangar multiplier so medium/heavy tanks keep true relative proportions.
const HANGAR_DISPLAY_SCALE = 1.08;
const PILLARS = [[-6.5, -6.5], [6.5, -6.5], [-7.5, 1.5], [7.5, 1.5]];
const CANVAS_STYLE = { width: '100%', height: '100%', display: 'block', touchAction: 'none' };
const GRAPHICS_OPTIONS = { antialias: true, powerPreference: 'high-performance' } as const;
const TOUCH_GRAPHICS_OPTIONS = { ...GRAPHICS_OPTIONS, antialias: false };

function HangarOrbit({ previewOffset = 0 }: { previewOffset?: number }) {
  const app = useApp();
  const camera = useRef<PlayCanvasEntity>(null);
  const orbit = useRef({
    yaw: 0.62, targetYaw: 0.62, pitch: 0.24, targetPitch: 0.24,
    distance: 5.2, targetDistance: 5.2, shift: previewOffset, pointer: -1, lastX: 0, lastY: 0, resumeAt: 0,
  });

  useEffect(() => {
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    const state = orbit.current;
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || state.pointer !== -1) return;
      state.pointer = event.pointerId;
      state.lastX = event.clientX;
      state.lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (state.pointer !== event.pointerId) return;
      state.targetYaw -= (event.clientX - state.lastX) * 0.0075;
      state.targetPitch = math.clamp(state.targetPitch + (event.clientY - state.lastY) * 0.0055, 0.08, 0.68);
      state.lastX = event.clientX;
      state.lastY = event.clientY;
      state.resumeAt = performance.now() + 2600;
    };
    const end = (event: PointerEvent) => {
      if (state.pointer === event.pointerId) state.pointer = -1;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      state.targetDistance = math.clamp(state.targetDistance + event.deltaY * 0.003, 3.8, 7.6);
    };
    const listeners = new AbortController();
    const { signal } = listeners;
    canvas.addEventListener('pointerdown', down, { signal });
    canvas.addEventListener('pointermove', move, { signal });
    canvas.addEventListener('pointerup', end, { signal });
    canvas.addEventListener('pointercancel', end, { signal });
    canvas.addEventListener('lostpointercapture', end, { signal });
    canvas.addEventListener('wheel', wheel, { passive: false, signal });
    return () => {
      listeners.abort();
    };
  }, [app]);

  useAppEvent('update', (dt) => {
    const state = orbit.current;
    if (state.pointer === -1 && performance.now() > state.resumeAt) state.targetYaw += dt * 0.14;
    const damp = 1 - Math.exp(-8 * dt);
    state.yaw = math.lerp(state.yaw, state.targetYaw, damp);
    state.pitch = math.lerp(state.pitch, state.targetPitch, damp);
    state.distance = math.lerp(state.distance, state.targetDistance, damp);
    state.shift = math.lerp(state.shift, previewOffset, damp);
    const radius = Math.cos(state.pitch) * state.distance;
    // Shift camera + lookAt along camera-left so the tank sits cleanly in the right-hand preview pane
    const shiftX = -Math.cos(state.yaw) * state.shift;
    const shiftZ = Math.sin(state.yaw) * state.shift;
    camera.current?.setPosition(
      shiftX + Math.sin(state.yaw) * radius,
      0.72 + Math.sin(state.pitch) * state.distance,
      shiftZ + Math.cos(state.yaw) * radius,
    );
    camera.current?.lookAt(shiftX, 0.72, shiftZ);
  });

  return (
    <Entity name="Hangar orbit camera" ref={camera}>
      <Camera fov={38} nearClip={0.1} farClip={80} clearColor="#0d1014" toneMapping={TONEMAP_ACES} />
    </Entity>
  );
}

function HangarTank({ url, modelScale, paint, isPlane, onStatus }: {
  url: string; modelScale: number; paint: TankPaint; isPlane: boolean; onStatus: (status: ModelStatus) => void;
}) {
  const app = useApp();
  const { asset, error } = useModel(url);
  const model = useRef<PlayCanvasEntity>(null);
  const calibrated = useRef(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (error) onStatus('error');
  }, [error, onStatus]);

  useEffect(() => {
    if (!ready || paint === 'factory' || !model.current) return;
    const armor = model.current.findComponents('render').flatMap((render) => render.meshInstances)
      .filter((mesh) => mesh.material && isPaintedArmor(mesh.material.name));
    const original = armor[0]?.material;
    if (!(original instanceof StandardMaterial)) return;

    const material = original.clone();
    material.diffuse.fromString(TANK_PAINTS[paint].colors[0]);
    if (isFabricPaint(paint)) {
      material.shaderChunksVersion = version.split('.').slice(0, 2).join('.');
      const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
      const albedo = fabricAlbedo(paint, (hex) => {
        const color = new Color().fromString(hex).linear();
        return [color.r, color.g, color.b];
      });
      chunks.set('litUserDeclarationVS', TANK_PAINT_VARYING);
      chunks.set('litUserMainEndVS', 'vTankPaintPosition = vertex_position.xyz;');
      chunks.set('diffusePS', `${TANK_PAINT_VARYING}\n${albedo}\nvoid getAlbedo() { dAlbedo = tankFabricAlbedo(); }`);
    }
    material.update();
    const originals = armor.map((mesh) => mesh.material);
    armor.forEach((mesh) => { mesh.material = material; });
    let disposed = false;
    const disposePaint = () => {
      if (disposed) return;
      disposed = true;
      armor.forEach((mesh, i) => { mesh.material = originals[i]; });
      material.destroy();
    };
    const beforeDeviceTeardown = app.once('destroy', disposePaint);
    return () => {
      beforeDeviceTeardown.off();
      disposePaint();
    };
  }, [app, paint, ready]);

  useAppEvent('update', (dt) => {
    const root = model.current;
    if (!root) return;
    if (calibrated.current) {
      if (isPlane) {
        const prop = root.findByName('Propeller');
        prop?.rotateLocal(0, dt * 210, 0);
      }
      return;
    }
    const renders = root.findComponents('render');
    if (!renders.length) return;
    const bounds = new BoundingBox();
    let hasBounds = false;
    for (const render of renders) {
      render.castShadows = true;
      render.receiveShadows = true;
      for (const mesh of render.meshInstances) {
        if (hasBounds) bounds.add(mesh.aabb);
        else {
          bounds.copy(mesh.aabb);
          hasBounds = true;
        }
      }
    }
    if (!hasBounds) return;

    const scale = HANGAR_DISPLAY_SCALE * modelScale;
    root.setLocalScale(scale, scale, scale);
    root.setLocalPosition(
      -bounds.center.x * scale,
      (isPlane ? 0.58 : 0.1) - (bounds.center.y - bounds.halfExtents.y) * scale,
      -bounds.center.z * scale,
    );
    calibrated.current = true;
    setReady(true);
    onStatus('ready');
  });

  return <Entity name="Hangar tank display" ref={model}>{asset && <Gltf asset={asset} />}</Entity>;
}

function HangarStage({ url, modelScale, paint, isPlane, onStatus, touchGraphics, previewOffset }: {
  url: string; modelScale: number; paint: TankPaint; isPlane: boolean; onStatus: (status: ModelStatus) => void; touchGraphics: boolean; previewOffset: number;
}) {
  const app = useApp();
  usePlayCanvasRenderBudget(2);
  const [materials, setMaterials] = useState<{
    floor: StandardMaterial; pad: StandardMaterial; pillar: StandardMaterial; ring: StandardMaterial;
  } | null>(null);

  useEffect(() => {
    app.scene.fog.type = FOG_EXP2;
    app.scene.fog.color.fromString('#0d1014');
    app.scene.fog.density = 0.048;
    app.scene.ambientLight.fromString('#63788f');
    const surface = (color: string, roughness: number, metalness: number) => {
      const material = new StandardMaterial();
      material.diffuse.fromString(color);
      material.gloss = 1 - roughness;
      material.useMetalness = true;
      material.metalness = metalness;
      material.update();
      return material;
    };
    const ring = new StandardMaterial();
    ring.useLighting = false;
    ring.emissive.fromString('#f5821f');
    ring.opacity = 0.48;
    ring.blendType = BLEND_NORMAL;
    ring.depthWrite = false;
    ring.update();
    const next = {
      floor: surface('#161a1f', 0.82, 0.22),
      pad: surface('#1e242b', 0.65, 0.45),
      pillar: surface('#1b2026', 0.75, 0.35),
      ring,
    };
    setMaterials(next);
    let disposed = false;
    const disposeMaterials = () => {
      if (disposed) return;
      disposed = true;
      for (const material of Object.values(next)) material.destroy();
    };
    const beforeDeviceTeardown = app.once('destroy', disposeMaterials);
    return () => {
      beforeDeviceTeardown.off();
      disposeMaterials();
    };
  }, [app]);

  return (
    <>
      <HangarOrbit previewOffset={previewOffset} />
      <Entity name="Hangar key light" rotation={[34, 27, -27]}>
        <Light
          type="directional" color="#fff1dc" intensity={2.3} castShadows
          shadowResolution={touchGraphics ? 512 : 1024} shadowDistance={22} shadowBias={0.25} normalOffsetBias={0.07}
        />
      </Entity>
      <Entity name="Hangar rim light" rotation={[-42, 0, 53]}>
        <Light type="directional" color="#5b9be0" intensity={1.5} />
      </Entity>
      <Entity name="Hangar amber light" position={[3.2, 1.8, -2.6]}>
        <Light type="omni" color="#f5821f" intensity={4.2} range={12} />
      </Entity>
      {materials && (
        <>
          <Entity name="Hangar floor" scale={[60, 1, 60]}>
            <Render type="plane" material={materials.floor} castShadows={false} />
          </Entity>
          <Entity name="Hangar turntable" position={[0, 0.05, 0]} scale={[5.6, 0.1, 5.6]}>
            <Render type="cylinder" material={materials.pad} castShadows={false} />
          </Entity>
          <Entity name="Hangar turntable ring" position={[0, 0.013, 0]} scale={[6.4, 0.025, 6.4]}>
            <Render type="torus" material={materials.ring} castShadows={false} />
          </Entity>
          {PILLARS.map(([x, z]) => (
            <Entity key={x} name="Hangar pillar" position={[x, 3.75, z]} scale={[0.42, 7.5, 0.42]}>
              <Render type="box" material={materials.pillar} castShadows={false} />
            </Entity>
          ))}
        </>
      )}
      <HangarTank key={url} url={url} modelScale={modelScale} paint={paint} isPlane={isPlane} onStatus={onStatus} />
    </>
  );
}

export function HangarScene({ tankId, paint, previewOffset = 0 }: { tankId: TankId | PlaneId; paint: TankPaint; previewOffset?: number }) {
  const [touchGraphics] = useState(hasCoarsePointer);
  const planeMode = isPlaneId(tankId);
  const spec = planeMode ? PLANE_SPECS[tankId] : TANK_SPECS[tankId];
  const url = BASE + spec.url;
  const displayScale = planeMode ? spec.scale * 1.15 : spec.scale;
  const [result, setResult] = useState<{ url: string; status: ModelStatus }>();
  const onStatus = useCallback((status: ModelStatus) => setResult({ url, status }), [url]);
  const status = result?.url === url ? result.status : 'loading';

  useEffect(() => {
    const prefetch = window.setTimeout(() => prefetchGltfModels([
      ...Object.values(TANK_SPECS).map((tank) => tank.url),
      ...Object.values(PLANE_SPECS).map((plane) => plane.url),
      INFANTRY_SPECS.azusa.url,
      INFANTRY_SPECS.koharu.url,
      INFANTRY_WEAPON_URLS.ak47,
      INFANTRY_WEAPON_URLS.m4a1,
      INFANTRY_WEAPON_URLS.at4,
      'assets/compact-field/rural-buildings.glb',
    ].map((path) => BASE + path)), 600);
    return () => window.clearTimeout(prefetch);
  }, []);

  return (
    <div className="hangar-viewport" aria-label="3D vehicle hangar">
      <Application
        graphicsDeviceOptions={touchGraphics ? TOUCH_GRAPHICS_OPTIONS : GRAPHICS_OPTIONS}
        autoRender={!touchGraphics} maxDeltaTime={0.05} style={CANVAS_STYLE}
      >
        <HangarStage url={url} modelScale={displayScale} paint={planeMode ? 'factory' : paint} isPlane={planeMode} onStatus={onStatus} touchGraphics={touchGraphics} previewOffset={previewOffset} />
      </Application>
      {status !== 'ready' && (
        <div className="hangar-loading-pill">
          {status === 'error' ? 'Tank model unavailable' : 'Loading tank model…'}
        </div>
      )}
    </div>
  );
}
