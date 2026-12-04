import * as THREE from 'three';
import type { TankActor } from './tankActor';
import {
  createSmokeScreen,
  EXHAUST_CLOUD_SECONDS,
  EXHAUST_CLOUD_SPACING,
  FLIGHT_SECONDS,
  GRENADE_CLOUD_SECONDS,
  launcherSmokeShots,
  smokeLanding,
  type SmokeLaunch,
  type SmokeShot,
} from './smokeScreen';
import { getTerrainHeight, getTerrainNormal } from './worldMap';

const MAX_VISIBLE_PUFFS = 360;
const UP = new THREE.Vector3(0, 1, 0);
const SIDES = [-1, 1] as const;
const PUFFS_PER_GRENADE = 18;

function makeSmokeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 34; i++) {
    const angle = i * 2.4;
    const distance = 38 * Math.sqrt(i / 34);
    const x = 64 + Math.cos(angle) * distance;
    const y = 64 + Math.sin(angle) * distance;
    const radius = 19 + 10 * Math.sin(i);
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0.62)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.36)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  return new THREE.CanvasTexture(canvas);
}

interface Puff {
  sprite: THREE.Sprite;
  origin: THREE.Vector3;
  drift: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  growth: number;
  growthSeconds: number;
}

interface Grenade {
  tank: TankActor;
  shot: SmokeShot;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  from: THREE.Vector3;
  to: THREE.Vector3;
  age: number;
}

export function createTankSmoke(scene: THREE.Scene) {
  const texture = makeSmokeTexture();
  const screen = createSmokeScreen();
  const puffs: Puff[] = [];
  const grenades: Grenade[] = [];
  const exhaustPatches = new Map<TankActor, { x: number; z: number; puffs: Puff[] }>();
  const launched = new Set<string>();
  const activeLaunches = new Set<string>();
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const puffBounds = new THREE.Sphere();
  const visiblePuffs: Puff[] = [];
  const grenadeGeometry = new THREE.SphereGeometry(0.055, 8, 6);
  const grenadeMaterial = new THREE.MeshBasicMaterial({ color: '#6b6a53' });

  function removePuff(puff: Puff) {
    puff.sprite.removeFromParent();
    puff.sprite.material.dispose();
  }

  function addPuff(origin: THREE.Vector3, drift: THREE.Vector3, size: number, growth: number, life: number, growthSeconds: number, age = 0) {
    if (age >= life) return;
    const material = new THREE.SpriteMaterial({
      map: texture, color: Math.random() < 0.4 ? '#b0ada5' : '#d3d0c9',
      transparent: true, depthWrite: false, opacity: 0, rotation: Math.random() * Math.PI * 2,
    });
    const sprite = new THREE.Sprite(material);
    scene.add(sprite);
    const puff = { sprite, origin, drift, age, life, size, growth, growthSeconds };
    puffs.push(puff);
    return puff;
  }

  function bloom(center: THREE.Vector3, radius: number, age: number) {
    for (let i = 0; i < PUFFS_PER_GRENADE; i++) {
      const angle = i * 2.4;
      const spread = radius * (0.08 + 0.24 * Math.sqrt(i / PUFFS_PER_GRENADE));
      const dx = Math.cos(angle) * spread;
      const dz = Math.sin(angle) * spread;
      const origin = center.clone().add(new THREE.Vector3(dx, (i % 5) * radius * 0.11, dz));
      origin.y = Math.max(origin.y, getTerrainHeight(origin.x, origin.z) + 0.18);
      const size = radius * (0.53 + (i % 3) * 0.055);
      addPuff(
        origin,
        new THREE.Vector3(dx * 0.04, 0.05 + (i % 5) * 0.03, dz * 0.04),
        size, radius * 0.54, GRENADE_CLOUD_SECONDS - (i % 4) * 0.4, 5, age - i * 0.018,
      );
    }
  }

  function launch(tank: TankActor, pose: SmokeLaunch) {
    const hull = new THREE.Quaternion()
      .setFromUnitVectors(UP, getTerrainNormal(pose.x, pose.z, new THREE.Vector3()))
      .multiply(new THREE.Quaternion().setFromAxisAngle(UP, pose.yaw));
    const turret = new THREE.Quaternion().setFromAxisAngle(UP, pose.turretYaw);
    const pivot = tank.root.worldToLocal(tank.turret.getWorldPosition(new THREE.Vector3()));
    const center = new THREE.Vector3(pose.x, getTerrainHeight(pose.x, pose.z), pose.z);
    for (const shot of launcherSmokeShots(tank.spec.id)) {
      const age = pose.age - shot.delay;
      const { x, z } = smokeLanding(pose, shot);
      const to = new THREE.Vector3(x, getTerrainHeight(x, z) + 0.3, z);
      if (age >= FLIGHT_SECONDS) {
        bloom(to, shot.radius, age - FLIGHT_SECONDS);
      } else {
        // The GLB faces -X. The two launchers are on the front corners of the turret.
        const marker = shot.tube && tank.turret.getObjectByName(`Smoke_FX_${shot.side < 0 ? 'L' : 'R'}_0${shot.tube}`);
        const localOrigin = marker
          ? tank.turret.worldToLocal(marker.getWorldPosition(new THREE.Vector3()))
          : new THREE.Vector3(-0.39, 0.18, shot.side * 0.36);
        const from = localOrigin.applyQuaternion(turret).add(pivot).applyQuaternion(hull).add(center);
        const mesh = new THREE.Mesh(grenadeGeometry, grenadeMaterial);
        mesh.position.copy(from);
        mesh.visible = false;
        scene.add(mesh);
        grenades.push({ tank, shot, mesh, from, to, age });
      }
    }
  }

  function reset() {
    for (const puff of puffs) removePuff(puff);
    for (const grenade of grenades) grenade.mesh.removeFromParent();
    puffs.length = 0;
    grenades.length = 0;
    screen.reset();
    exhaustPatches.clear();
    launched.clear();
    activeLaunches.clear();
    visiblePuffs.length = 0;
  }

  return {
    blocksSight: screen.blocksSight,
    update(dt: number, tanks: readonly TankActor[], authoritative: boolean, camera: THREE.Camera) {
      screen.update(dt, tanks);
      activeLaunches.clear();
      for (const tank of tanks) {
        for (const pose of tank.smoke.launches) {
          const key = tank.id + ':' + pose.id;
          activeLaunches.add(key);
          if (!launched.has(key)) {
            launched.add(key);
            launch(tank, pose);
          }
        }

        if (tank.alive && tank.smoke.exhaustAge !== undefined) {
          const { x, z, yaw } = tank.pose;
          const rearX = x + 1.35 * Math.cos(yaw);
          const rearZ = z - 1.35 * Math.sin(yaw);
          const previous = exhaustPatches.get(tank);
          if (previous && (rearX - previous.x) ** 2 + (rearZ - previous.z) ** 2 < EXHAUST_CLOUD_SPACING ** 2) {
            for (const puff of previous.puffs) puff.life = puff.age + EXHAUST_CLOUD_SECONDS;
          } else {
            const patch = { x: rearX, z: rearZ, puffs: [] as Puff[] };
            exhaustPatches.set(tank, patch);
            for (const side of SIDES) {
              const origin = tank.root.localToWorld(new THREE.Vector3(0.84, 0.49, 0.0135 + side * 0.125));
              const drift = new THREE.Vector3(0.19, 0.06, side * 0.085).applyAxisAngle(UP, yaw);
              const puff = addPuff(origin, drift, 0.95, 4.6, EXHAUST_CLOUD_SECONDS, 7);
              if (puff) patch.puffs.push(puff);
              const billowOrigin = origin.clone().add(new THREE.Vector3(0, 0.35, 0));
              const billow = addPuff(billowOrigin, drift, 0.85, 3.5, EXHAUST_CLOUD_SECONDS, 8, -0.2);
              if (billow) patch.puffs.push(billow);
            }
          }
        } else {
          exhaustPatches.delete(tank);
        }
        if (authoritative) tank.smoke.advance(dt);
      }
      for (const key of launched) {
        if (!activeLaunches.has(key)) launched.delete(key);
      }

      for (let i = grenades.length - 1; i >= 0; i--) {
        const grenade = grenades[i];
        const wasWaiting = grenade.age <= 0;
        grenade.age += dt;
        if (grenade.age < 0) continue;
        if (!grenade.mesh.visible) {
          if (wasWaiting && grenade.tank.alive) {
            grenade.tank.turret.localToWorld(grenade.from.set(-0.39, 0.18, grenade.shot.side * 0.36));
          }
          grenade.mesh.visible = true;
          addPuff(grenade.from, new THREE.Vector3(0, 0.25, 0), 0.24, 0.51, 0.55, 0.55, grenade.age);
        }
        const progress = Math.min(1, grenade.age / FLIGHT_SECONDS);
        grenade.mesh.position.lerpVectors(grenade.from, grenade.to, progress);
        grenade.mesh.position.y += Math.sin(progress * Math.PI) * 1.7;
        if (progress === 1) {
          bloom(grenade.to, grenade.shot.radius, grenade.age - FLIGHT_SECONDS);
          grenade.mesh.removeFromParent();
          grenades.splice(i, 1);
        }
      }

      for (let i = puffs.length - 1; i >= 0; i--) {
        const puff = puffs[i];
        puff.age += dt;
        if (puff.age >= puff.life) {
          removePuff(puff);
          puffs.splice(i, 1);
          continue;
        }
        const age = Math.max(0, puff.age);
        const growth = Math.min(1, age / puff.growthSeconds);
        const size = puff.size + puff.growth * Math.sqrt(growth);
        puff.sprite.scale.set(size, size * 0.86, 1);
        puff.sprite.position.copy(puff.origin).addScaledVector(puff.drift, Math.min(age, puff.growthSeconds));
        const fade = Math.min(1, (puff.life - puff.age) / Math.min(14, puff.growthSeconds));
        puff.sprite.material.opacity = 0.89 * Math.min(1, age / 0.45, fade);
        puff.sprite.visible = true;
      }

      if (puffs.length > MAX_VISIBLE_PUFFS) {
        visiblePuffs.length = 0;
        frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        for (const puff of puffs) {
          puff.sprite.visible = false;
          puffBounds.center.copy(puff.sprite.position);
          puffBounds.radius = puff.sprite.scale.x;
          if (frustum.intersectsSphere(puffBounds)) visiblePuffs.push(puff);
        }
        visiblePuffs.sort((a, b) =>
          camera.position.distanceToSquared(a.sprite.position) - camera.position.distanceToSquared(b.sprite.position));
        const visibleCount = Math.min(visiblePuffs.length, MAX_VISIBLE_PUFFS);
        for (let i = 0; i < visibleCount; i++) visiblePuffs[i].sprite.visible = true;
      }
    },
    reset,
    dispose() {
      reset();
      grenadeGeometry.dispose();
      grenadeMaterial.dispose();
      texture.dispose();
    },
  };
}
