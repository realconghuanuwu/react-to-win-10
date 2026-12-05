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
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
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
  const smokeGroup = new THREE.Group();
  smokeGroup.name = 'PooledTankSmoke';
  scene.add(smokeGroup);
  const puffs: Puff[] = [];
  const puffPool: Puff[] = [];
  const grenades: Grenade[] = [];
  const grenadePool: Grenade[] = [];
  const exhaustPatches = new Map<TankActor, { x: number; z: number; puffs: Puff[] }>();
  const launched = new Set<string>();
  const activeLaunches = new Set<string>();
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const puffBounds = new THREE.Sphere();
  const tankBounds = new THREE.Sphere();
  const visiblePuffs: Puff[] = [];
  const grenadeGeometry = new THREE.SphereGeometry(0.055, 8, 6);
  const grenadeMaterial = new THREE.MeshBasicMaterial({ color: '#6b6a53' });
  const tmpOrigin = new THREE.Vector3();
  const tmpDrift = new THREE.Vector3();
  const tmpBillowOrigin = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3();
  const tmpPivot = new THREE.Vector3();
  const tmpCenter = new THREE.Vector3();
  const tmpWorldPos = new THREE.Vector3();
  const tmpHullQuat = new THREE.Quaternion();
  const tmpYawQuat = new THREE.Quaternion();
  const tmpTurretQuat = new THREE.Quaternion();
  const darkTint = new THREE.Color('#b0ada5');
  const lightTint = new THREE.Color('#d3d0c9');

  function releasePuff(puff: Puff) {
    puff.sprite.visible = false;
    puffPool.push(puff);
  }

  function releaseGrenade(grenade: Grenade) {
    grenade.mesh.visible = false;
    grenadePool.push(grenade);
  }

  function addPuff(origin: THREE.Vector3, drift: THREE.Vector3, size: number, growth: number, life: number, growthSeconds: number, age = 0) {
    if (age >= life) return;
    let puff = puffPool.pop();
    if (!puff) {
      const material = new THREE.SpriteMaterial({
        map: texture,
        color: '#d3d0c9',
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      smokeGroup.add(sprite);
      puff = {
        sprite,
        origin: new THREE.Vector3(),
        drift: new THREE.Vector3(),
        age: 0,
        life: 0,
        size: 0,
        growth: 0,
        growthSeconds: 1,
      };
    }
    puff.sprite.material.color.copy(Math.random() < 0.4 ? darkTint : lightTint);
    puff.sprite.material.opacity = 0;
    puff.sprite.material.rotation = Math.random() * Math.PI * 2;
    puff.origin.copy(origin);
    puff.drift.copy(drift);
    puff.age = age;
    puff.life = life;
    puff.size = size;
    puff.growth = growth;
    puff.growthSeconds = growthSeconds;
    puffs.push(puff);
    return puff;
  }

  function bloom(center: THREE.Vector3, radius: number, age: number) {
    for (let i = 0; i < PUFFS_PER_GRENADE; i++) {
      const angle = i * 2.4;
      const spread = radius * (0.08 + 0.24 * Math.sqrt(i / PUFFS_PER_GRENADE));
      const dx = Math.cos(angle) * spread;
      const dz = Math.sin(angle) * spread;
      tmpOrigin.set(center.x + dx, center.y + (i % 5) * radius * 0.11, center.z + dz);
      tmpOrigin.y = Math.max(tmpOrigin.y, getTerrainHeight(tmpOrigin.x, tmpOrigin.z) + 0.18);
      const size = radius * (0.53 + (i % 3) * 0.055);
      tmpDrift.set(dx * 0.04, 0.05 + (i % 5) * 0.03, dz * 0.04);
      addPuff(
        tmpOrigin,
        tmpDrift,
        size, radius * 0.54, GRENADE_CLOUD_SECONDS - (i % 4) * 0.4, 5, age - i * 0.018,
      );
    }
  }

  function launch(tank: TankActor, pose: SmokeLaunch) {
    tmpHullQuat
      .setFromUnitVectors(UP, getTerrainNormal(pose.x, pose.z, tmpNormal))
      .multiply(tmpYawQuat.setFromAxisAngle(UP, pose.yaw));
    tmpTurretQuat.setFromAxisAngle(UP, pose.turretYaw);
    tmpPivot.copy(tank.turret.getWorldPosition(tmpWorldPos));
    tank.root.worldToLocal(tmpPivot);
    tmpCenter.set(pose.x, getTerrainHeight(pose.x, pose.z), pose.z);
    for (const shot of launcherSmokeShots(tank.spec.id)) {
      const age = pose.age - shot.delay;
      const { x, z } = smokeLanding(pose, shot);
      const toY = getTerrainHeight(x, z) + 0.3;
      if (age >= FLIGHT_SECONDS) {
        tmpOrigin.set(x, toY, z);
        bloom(tmpOrigin, shot.radius, age - FLIGHT_SECONDS);
      } else {
        // The GLB faces -X. The two launchers are on the front corners of the turret.
        const marker = shot.tube && tank.turret.getObjectByName(`Smoke_FX_${shot.side < 0 ? 'L' : 'R'}_0${shot.tube}`);
        let grenade = grenadePool.pop();
        if (!grenade) {
          const mesh = new THREE.Mesh(grenadeGeometry, grenadeMaterial);
          mesh.visible = false;
          smokeGroup.add(mesh);
          grenade = {
            tank,
            shot,
            mesh,
            from: new THREE.Vector3(),
            to: new THREE.Vector3(),
            age: 0,
          };
        }
        if (marker) {
          grenade.from.copy(marker.getWorldPosition(tmpWorldPos));
          tank.turret.worldToLocal(grenade.from);
        } else {
          grenade.from.set(-0.39, 0.18, shot.side * 0.36);
        }
        grenade.from.applyQuaternion(tmpTurretQuat).add(tmpPivot).applyQuaternion(tmpHullQuat).add(tmpCenter);
        grenade.to.set(x, toY, z);
        grenade.tank = tank;
        grenade.shot = shot;
        grenade.age = age;
        grenade.mesh.position.copy(grenade.from);
        grenade.mesh.visible = false;
        grenades.push(grenade);
      }
    }
  }

  function reset() {
    for (const puff of puffs) releasePuff(puff);
    for (const grenade of grenades) releaseGrenade(grenade);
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
      frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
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
            // Entity-cull purely cosmetic exhaust puffs if far off-frustum; gameplay screen still updates in screen.update()
            const camDistSq = (x - camera.position.x) ** 2 + (z - camera.position.z) ** 2;
            tankBounds.center.set(rearX, getTerrainHeight(rearX, rearZ) + 2.5, rearZ);
            tankBounds.radius = 7.5;
            if (camDistSq <= 65 * 65 || frustum.intersectsSphere(tankBounds)) {
              const patch = { x: rearX, z: rearZ, puffs: [] as Puff[] };
              exhaustPatches.set(tank, patch);
              for (const side of SIDES) {
                tmpOrigin.set(0.84, 0.49, 0.0135 + side * 0.125);
                tank.root.localToWorld(tmpOrigin);
                tmpDrift.set(0.19, 0.06, side * 0.085).applyAxisAngle(UP, yaw);
                const puff = addPuff(tmpOrigin, tmpDrift, 0.95, 4.6, EXHAUST_CLOUD_SECONDS, 7);
                if (puff) patch.puffs.push(puff);
                tmpBillowOrigin.set(tmpOrigin.x, tmpOrigin.y + 0.35, tmpOrigin.z);
                const billow = addPuff(tmpBillowOrigin, tmpDrift, 0.85, 3.5, EXHAUST_CLOUD_SECONDS, 8, -0.2);
                if (billow) patch.puffs.push(billow);
              }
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
          tmpDrift.set(0, 0.25, 0);
          addPuff(grenade.from, tmpDrift, 0.24, 0.51, 0.55, 0.55, grenade.age);
        }
        const progress = Math.min(1, grenade.age / FLIGHT_SECONDS);
        grenade.mesh.position.lerpVectors(grenade.from, grenade.to, progress);
        grenade.mesh.position.y += Math.sin(progress * Math.PI) * 1.7;
        if (progress === 1) {
          bloom(grenade.to, grenade.shot.radius, grenade.age - FLIGHT_SECONDS);
          releaseGrenade(grenade);
          grenades.splice(i, 1);
        }
      }

      for (let i = puffs.length - 1; i >= 0; i--) {
        const puff = puffs[i];
        puff.age += dt;
        if (puff.age >= puff.life) {
          releasePuff(puff);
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
      scene.remove(smokeGroup);
      for (const puff of puffPool) puff.sprite.material.dispose();
      puffPool.length = 0;
      grenadePool.length = 0;
      grenadeGeometry.dispose();
      grenadeMaterial.dispose();
      texture.dispose();
    },
  };
}
