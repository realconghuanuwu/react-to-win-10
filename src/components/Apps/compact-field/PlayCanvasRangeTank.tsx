import { useEffect, useRef } from 'react';
import { Entity, Gltf } from '@playcanvas/react';
import { useApp, useAppEvent, useModel } from '@playcanvas/react/hooks';
import { Quat, Vec3, math, type AnimComponentLayer, type ContainerResource, Entity as EntityForRig, type Entity as PlayCanvasEntity } from 'playcanvas';
import { driveTank, trackDamp, trackSlopeFactor, trackTargets } from './drive';
import { TANK_SPECS, type TankId } from './tankActor';
import { getTerrainHeight, getTerrainNormal, MAP_HALF } from './worldMap';

const UP = new Vec3(0, 1, 0);
const DRIVING_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD']);
// Reference speeds from the Tank node extras of the two articulated GLBs.
const TRACK_SPEED: Record<TankId, number> = {
  t34: 0.40773525,
  is2: 0.4270576571347141,
  pz4h: 0.4065674418604651,
  tiger1: 0.42108453960168,
};

export function PlayCanvasRangeTank({ id, x, z, yaw, controllable = false }: {
  id: TankId;
  x: number;
  z: number;
  yaw: number;
  controllable?: boolean;
}) {
  const app = useApp();
  const spec = TANK_SPECS[id];
  const { asset } = useModel(import.meta.env.BASE_URL + spec.url);
  const root = useRef<PlayCanvasEntity>(null);
  const motion = useRef({
    pose: { x, z, yaw: yaw * math.DEG_TO_RAD },
    left: 0,
    right: 0,
    keys: new Set<string>(),
    normal: new Vec3(),
    tilt: new Quat(),
    heading: new Quat(),
    tracks: null as [AnimComponentLayer, AnimComponentLayer] | null,
  });

  useEffect(() => {
    if (!controllable) return;
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    canvas.tabIndex = 0;
    const { keys } = motion.current;
    const events = new AbortController();
    const { signal } = events;
    canvas.addEventListener('keydown', (event) => {
      if (!DRIVING_KEYS.has(event.code)) return;
      event.preventDefault();
      keys.add(event.code);
    }, { signal });
    canvas.addEventListener('keyup', (event) => { keys.delete(event.code); }, { signal });
    canvas.addEventListener('blur', () => keys.clear(), { signal });
    return () => {
      events.abort();
      keys.clear();
    };
  }, [app, controllable]);

  useAppEvent('update', (dt) => {
    const tank = root.current;
    if (!tank) return;
    const state = motion.current;
    if (controllable) {
      const throttle = Number(state.keys.has('KeyW')) - Number(state.keys.has('KeyS'));
      const steer = Number(state.keys.has('KeyA')) - Number(state.keys.has('KeyD'));
      const targets = trackTargets(throttle, steer, spec.drive);
      const slope = trackSlopeFactor(state.pose, throttle, state.left + state.right, getTerrainHeight);
      const advance = (speed: number, target: number) => {
        const next = math.lerp(speed, target, 1 - Math.exp(-trackDamp(speed, target, spec.drive) * dt));
        return Math.abs(next) < 0.005 ? 0 : next;
      };
      state.left = advance(state.left, targets.left * slope);
      state.right = advance(state.right, targets.right * slope);
      driveTank(state.pose, state.left, state.right, dt, spec.drive.halfTrackWidth);
      state.pose.x = math.clamp(state.pose.x, -MAP_HALF + 7, MAP_HALF - 7);
      state.pose.z = math.clamp(state.pose.z, -MAP_HALF + 7, MAP_HALF - 7);
    }

    const pose = state.pose;
    tank.setLocalPosition(pose.x, getTerrainHeight(pose.x, pose.z), pose.z);
    getTerrainNormal(pose.x, pose.z, state.normal);
    state.tilt.setFromDirections(UP, state.normal);
    state.heading.setFromAxisAngle(UP, pose.yaw * math.RAD_TO_DEG);
    tank.setLocalRotation(state.tilt.mul(state.heading));

    if (!controllable) return;
    const model = tank.children[0];
    if (!(model instanceof EntityForRig) || !asset?.resource) return;
    if (!state.tracks) {
      const tracks = (asset.resource as ContainerResource).animations;
      const left = tracks.find((track) => track.resource?.name === 'Tracks_Left')?.resource;
      const right = tracks.find((track) => track.resource?.name === 'Tracks_Right')?.resource;
      if (!left || !right) return;
      model.addComponent('anim', { activate: false });
      const anim = model.anim!;
      const leftLayer = anim.addLayer('Left track');
      const rightLayer = anim.addLayer('Right track');
      leftLayer.assignAnimation('Track', left);
      rightLayer.assignAnimation('Track', right);
      for (const layer of [leftLayer, rightLayer]) {
        layer.play('Track');
        layer.pause();
      }
      state.tracks = [leftLayer, rightLayer];
    }
    const referenceSpeed = TRACK_SPEED[id] * spec.scale;
    for (const [layer, speed] of [[state.tracks[0], state.left], [state.tracks[1], state.right]] as const) {
      const duration = layer.activeStateDuration;
      if (duration <= 0 || speed === 0) continue;
      const time = layer.activeStateCurrentTime + speed * dt / referenceSpeed;
      layer.activeStateCurrentTime = ((time % duration) + duration) % duration;
    }
  });

  return (
    <Entity name={spec.label} ref={root} scale={[spec.scale, spec.scale, spec.scale]}>
      {asset && <Gltf asset={asset} />}
    </Entity>
  );
}
