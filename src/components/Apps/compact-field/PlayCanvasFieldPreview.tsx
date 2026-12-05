import { useEffect, useRef, useState } from 'react';
import { Application, Entity, Gltf } from '@playcanvas/react';
import { Camera, Light } from '@playcanvas/react/components';
import { useApp, useAppEvent, useModel } from '@playcanvas/react/hooks';
import { FOG_EXP2, TONEMAP_ACES, basisInitialize, dracoInitialize, type Entity as PlayCanvasEntity } from 'playcanvas';
import { createNatureLayout } from './natureLayout';
import { createPlayCanvasGroundCover } from './playCanvasGroundCover';
import { createPlayCanvasTerrain } from './playCanvasTerrain';
import PlayCanvasPlantBatches from './PlayCanvasPlantBatches';
import { PlayCanvasRangeTank } from './PlayCanvasRangeTank';
import { hasCoarsePointer } from './renderBudget';
import { usePlayCanvasRenderBudget } from './usePlayCanvasRenderBudget';
import { getTerrainHeight } from './worldMap';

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

const FOV = { 1: 42, 2: 22, 4: 12, 8: 7 } as const;
const VIEWS = [1, 2, 4, 8] as const;
type Zoom = (typeof VIEWS)[number];
const VIEW_TARGET = { x: -26, z: -53 };
const CANVAS_STYLE = { display: 'block', width: '100%', height: '100%' };
const TOUCH_GRAPHICS = { antialias: false };

function Terrain({ camera, zoom, layout }: {
  camera: React.RefObject<PlayCanvasEntity | null>;
  zoom: Zoom;
  layout: ReturnType<typeof createNatureLayout>;
}) {
  const app = useApp();
  const cover = useRef<ReturnType<typeof createPlayCanvasGroundCover> | null>(null);
  const time = useRef(0);
  useEffect(() => {
    const terrain = createPlayCanvasTerrain(app.graphicsDevice);
    const groundCover = createPlayCanvasGroundCover(app.graphicsDevice, layout);
    cover.current = groundCover;
    app.root.addChild(terrain.entity);
    app.root.addChild(groundCover.entity);
    const beforeDeviceTeardown = app.once('destroy', dispose);
    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      cover.current = null;
      groundCover.dispose();
      terrain.dispose();
    }
    return () => {
      beforeDeviceTeardown.off();
      dispose();
    };
  }, [app, layout]);
  useAppEvent('update', (dt) => {
    time.current += dt;
    if (camera.current) cover.current?.update(time.current, camera.current.getPosition(), zoom !== 1);
  });
  return null;
}

function RuralBuildings() {
  const { asset } = useModel(import.meta.env.BASE_URL + 'assets/compact-field/rural-buildings.glb');
  return asset ? <Gltf asset={asset} /> : null;
}

function RangeView({ zoom, touchGraphics }: { zoom: Zoom; touchGraphics: boolean }) {
  const app = useApp();
  usePlayCanvasRenderBudget(1.25);
  const camera = useRef<PlayCanvasEntity>(null);
  const [layout] = useState(createNatureLayout);

  useEffect(() => {
    app.scene.ambientLight.fromString('#68726b');
    app.scene.fog.type = FOG_EXP2;
    app.scene.fog.color.fromString('#cbd1cf');
    app.scene.fog.density = 0.0028;
  }, [app]);

  useAppEvent('update', () => {
    camera.current?.lookAt(VIEW_TARGET.x, getTerrainHeight(VIEW_TARGET.x, VIEW_TARGET.z) + 1.5, VIEW_TARGET.z);
  });

  return (
    <>
      <Terrain camera={camera} zoom={zoom} layout={layout} />
      <PlayCanvasPlantBatches layout={layout} camera={camera} zoomed={zoom !== 1} />
      <RuralBuildings />
      <Entity
        name="Field scope camera"
        ref={camera}
        position={[-31, getTerrainHeight(-31, -110) + 3, -110]}
      >
        <Camera fov={FOV[zoom]} nearClip={0.08} farClip={950} clearColor="#cbd1cf" toneMapping={TONEMAP_ACES} />
      </Entity>
      <Entity name="Battlefield sun" rotation={[32, 19, -35]}>
        <Light
          type="directional" color="#f4f2e8" intensity={1.95} castShadows
          shadowResolution={touchGraphics ? 512 : 1024} shadowDistance={80} shadowBias={0.25} normalOffsetBias={0.065}
        />
      </Entity>
      <PlayCanvasRangeTank id="t34" x={-29} z={-98} yaw={76} controllable />
      <PlayCanvasRangeTank id="tiger1" x={VIEW_TARGET.x} z={VIEW_TARGET.z} yaw={58} />
    </>
  );
}

export default function PlayCanvasFieldPreview() {
  const [zoom, setZoom] = useState<Zoom>(1);
  const [touchGraphics] = useState(hasCoarsePointer);

  return (
    <section className="compact-field" aria-label="Compact Field renderer comparison">
      <div className="stage">
        <div className="viewport">
          <Application
            style={CANVAS_STYLE} autoRender={!touchGraphics}
            graphicsDeviceOptions={touchGraphics ? TOUCH_GRAPHICS : undefined}
          >
            <RangeView zoom={zoom} touchGraphics={touchGraphics} />
          </Application>
        </div>
        <div className="playcanvas-preview-controls">
          <span>PlayCanvas preview · WASD to drive</span>
          {VIEWS.map((view) => (
            <button type="button" key={view} aria-pressed={view === zoom} onClick={() => setZoom(view)}>
              {view}×
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
