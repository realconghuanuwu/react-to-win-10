import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { TANK_SPECS, type TankActor, type TankId } from './tankActor';
import { getTerrainHeight, getTerrainNormal, MAP_HALF, type ObstacleCollider } from './worldMap';

const WRECK_LIFETIME = 60.0;

interface FireParticle {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
  isSmoke: boolean;
}

interface TankWreck {
  root: THREE.Group;
  tankId: TankId;
  x: number;
  z: number;
  yaw: number;
  turretYaw: number;
  barrelPitch: number;
  radius: number;
  vx: number;
  vz: number;
  age: number;
  fireSpawnTimer: number;
  smokeSpawnTimer: number;
  fireOrigin: THREE.Vector3;
}

export interface WreckSnapshot {
  tankId: TankId;
  x: number;
  z: number;
  yaw: number;
  turretYaw: number;
  barrelPitch: number;
  age: number;
}

export function createTankWrecks(scene: THREE.Scene) {
  const templates: Partial<Record<TankId, GLTF>> = {};
  const wrecks: TankWreck[] = [];
  const particles: FireParticle[] = [];
  let sparkCount = 8;
  const tmpNormal = new THREE.Vector3();
  const tmpUp = new THREE.Vector3(0, 1, 0);
  const tmpTilt = new THREE.Quaternion();
  const tmpYaw = new THREE.Quaternion();
  const tmpObs: ObstacleCollider[] = [];

  const sphereGeo = new THREE.SphereGeometry(1, 8, 6);
  const charredMat = new THREE.MeshStandardMaterial({
    color: '#2c2e2c',
    roughness: 0.96,
    metalness: 0.08,
  });
  const blastMat = new THREE.MeshBasicMaterial({
    color: '#ff7a24',
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: '#ff9632',
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const smokeMat = new THREE.MeshBasicMaterial({
    color: '#232523',
    transparent: true,
    depthWrite: false,
  });

  function syncWreckTransform(w: TankWreck) {
    const limit = MAP_HALF - 2.5;
    w.x = THREE.MathUtils.clamp(w.x, -limit, limit);
    w.z = THREE.MathUtils.clamp(w.z, -limit, limit);
    const y = getTerrainHeight(w.x, w.z);
    w.root.position.set(w.x, y, w.z);
    getTerrainNormal(w.x, w.z, tmpNormal);
    tmpTilt.setFromUnitVectors(tmpUp, tmpNormal);
    tmpYaw.setFromAxisAngle(tmpUp, w.yaw);
    w.root.quaternion.copy(tmpTilt).multiply(tmpYaw);
    w.fireOrigin.set(w.x, y + 0.55, w.z);
  }

  function resolveWreckStaticObstacles(
    w: TankWreck,
    colliders:
      | ReadonlyArray<ObstacleCollider>
      | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
  ) {
    const nearby = typeof colliders === 'function'
      ? colliders(w.x, w.z, w.radius + 2.5, tmpObs)
      : colliders;
    for (const obs of nearby) {
      const dx = w.x - obs.x;
      const dz = w.z - obs.z;
      const minD = w.radius + obs.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        w.x += (dx / d) * push;
        w.z += (dz / d) * push;
      }
    }
  }

  function spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    baseScale: number,
    maxAge: number,
    matTemplate: THREE.MeshBasicMaterial,
    isSmoke: boolean,
  ) {
    const mesh = new THREE.Mesh(sphereGeo, matTemplate.clone());
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(baseScale);
    scene.add(mesh);
    particles.push({ mesh, vx, vy, vz, age: 0, maxAge, baseScale, isSmoke });
  }

  function spawnExplosionBurst(pos: THREE.Vector3) {
    // Primary fireball
    spawnParticle(pos.x, pos.y + 0.45, pos.z, 0, 0.9, 0, 1.35, 0.55, blastMat, false);
    // Secondary fireballs & flying sparks
    for (let i = 0; i < sparkCount; i++) {
      const ang = (i / sparkCount) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 1.4 + Math.random() * 2.2;
      spawnParticle(
        pos.x,
        pos.y + 0.4,
        pos.z,
        Math.cos(ang) * spd,
        1.8 + Math.random() * 2.5,
        Math.sin(ang) * spd,
        0.28 + Math.random() * 0.25,
        0.45 + Math.random() * 0.35,
        flameMat,
        false,
      );
    }
    // Initial thick explosion smoke plume
    for (let i = 0; i < 6; i++) {
      spawnParticle(
        pos.x + (Math.random() - 0.5) * 0.7,
        pos.y + 0.55,
        pos.z + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 0.8,
        1.4 + Math.random() * 1.1,
        (Math.random() - 0.5) * 0.8,
        0.65 + Math.random() * 0.4,
        2.0 + Math.random() * 1.0,
        smokeMat,
        true,
      );
    }
  }

  return {
    setSparkCount(count: number) {
      sparkCount = count;
    },

    setTemplates(t34: GLTF, tiger1: GLTF) {
      templates.t34 = t34;
      templates.tiger1 = tiger1;
    },

    spawnAt(
      tankId: TankId,
      x: number,
      z: number,
      yaw: number,
      turretYaw: number,
      barrelPitch: number,
      age = 0,
      withBurst = true,
    ) {
      const template = templates[tankId];
      const spec = TANK_SPECS[tankId];
      if (!template || !spec || age >= WRECK_LIFETIME) return;

      const root = new THREE.Group();
      const model = template.scene.clone(true);
      model.scale.setScalar(spec.scale);
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.material = charredMat;
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      const turret = model.getObjectByName('Turret_Yaw');
      if (turret) {
        turret.rotation.y = turretYaw;
        const barrel = turret.getObjectByName('Barrel_Pitch');
        if (barrel) {
          barrel.rotation.z = barrelPitch;
        }
      }

      root.add(model);
      scene.add(root);

      const wreck: TankWreck = {
        root,
        tankId,
        x,
        z,
        yaw,
        turretYaw,
        barrelPitch,
        radius: spec.hitRadius,
        vx: 0,
        vz: 0,
        age,
        fireSpawnTimer: 0,
        smokeSpawnTimer: 0,
        fireOrigin: new THREE.Vector3(),
      };
      syncWreckTransform(wreck);
      if (withBurst) {
        spawnExplosionBurst(wreck.root.position);
      }
      wrecks.push(wreck);
    },

    spawn(tank: TankActor) {
      this.spawnAt(
        tank.spec.id,
        tank.pose.x,
        tank.pose.z,
        tank.pose.yaw,
        tank.turret.rotation.y,
        tank.barrel.rotation.z,
        0,
        true,
      );
    },

    exportWrecks(): WreckSnapshot[] {
      return wrecks.map((w) => ({
        tankId: w.tankId,
        x: w.x,
        z: w.z,
        yaw: w.yaw,
        turretYaw: w.turretYaw,
        barrelPitch: w.barrelPitch,
        age: w.age,
      }));
    },

    importWrecks(snapshots: ReadonlyArray<WreckSnapshot>) {
      this.reset();
      for (const snap of snapshots) {
        this.spawnAt(snap.tankId, snap.x, snap.z, snap.yaw, snap.turretYaw, snap.barrelPitch, snap.age, false);
      }
    },

    /** Appends nearby wreck colliders into `out` (for AI avoidance and projectile hits). */
    appendNearby(x: number, z: number, radius: number, out: ObstacleCollider[]) {
      for (const w of wrecks) {
        const reach = radius + w.radius;
        const dx = w.x - x;
        const dz = w.z - z;
        if (dx * dx + dz * dz <= reach * reach) {
          out.push({ x: w.x, z: w.z, radius: w.radius, height: 1.45 });
        }
      }
    },

    /**
     * Resolves tank-vs-wreck collisions: alive tanks cannot pass through wrecks,
     * but ramming/driving against a wreck pushes the heavy wreck across the terrain.
     */
    resolveTankCollisions(
      tanks: ReadonlyArray<TankActor>,
      dt: number,
      colliders:
        | ReadonlyArray<ObstacleCollider>
        | ((x: number, z: number, radius: number, out?: ObstacleCollider[]) => ObstacleCollider[]),
    ) {
      if (wrecks.length === 0) return;

      // Apply lingering slide friction on wrecks
      const drag = Math.exp(-9 * dt);
      for (const w of wrecks) {
        if (Math.abs(w.vx) > 0.005 || Math.abs(w.vz) > 0.005) {
          w.x += w.vx * dt;
          w.z += w.vz * dt;
          w.vx *= drag;
          w.vz *= drag;
          resolveWreckStaticObstacles(w, colliders);
          syncWreckTransform(w);
        }
      }

      // Tank <-> Wreck push resolution
      for (const tank of tanks) {
        if (!tank.alive) continue;
        let tankMoved = false;
        for (const w of wrecks) {
          const dx = tank.pose.x - w.x;
          const dz = tank.pose.z - w.z;
          const minD = tank.spec.hitRadius + w.radius;
          const dSq = dx * dx + dz * dz;
          if (dSq > 0.0001 && dSq < minD * minD) {
            const d = Math.sqrt(dSq);
            const nx = dx / d;
            const nz = dz / d;
            const overlap = minD - d;

            // Wreck is heavy: tank pushes wreck 32% of overlap, tank absorbs the rest
            const wreckShift = overlap * 0.32;
            w.x -= nx * wreckShift;
            w.z -= nz * wreckShift;
            w.vx -= nx * Math.min(3.5, overlap * 10);
            w.vz -= nz * Math.min(3.5, overlap * 10);

            // Slight rotational torque when pushed off-center
            const fwdX = -Math.cos(w.yaw);
            const fwdZ = Math.sin(w.yaw);
            const cross = fwdX * (-nz) - fwdZ * (-nx);
            w.yaw += cross * wreckShift * 0.08;

            resolveWreckStaticObstacles(w, colliders);
            syncWreckTransform(w);

            // Recompute remaining overlap after wreck moved (or hit a wall/rock)
            const rdx = tank.pose.x - w.x;
            const rdz = tank.pose.z - w.z;
            const rd = Math.hypot(rdx, rdz);
            if (rd < minD) {
              const rnx = rd > 0.0001 ? rdx / rd : nx;
              const rnz = rd > 0.0001 ? rdz / rd : nz;
              const tankPush = minD - rd;
              tank.pose.x += rnx * tankPush;
              tank.pose.z += rnz * tankPush;
              // Slow tank down slightly while pushing heavy wreck
              tank.leftSpeed *= 0.92;
              tank.rightSpeed *= 0.92;
              tankMoved = true;
            }
          }
        }
        if (tankMoved) {
          tank.syncTransform();
        }
      }

      // Wreck <-> Wreck separation if pushed into each other
      for (let i = 0; i < wrecks.length; i++) {
        for (let j = i + 1; j < wrecks.length; j++) {
          const a = wrecks[i];
          const b = wrecks[j];
          const dx = a.x - b.x;
          const dz = a.z - b.z;
          const minD = a.radius + b.radius;
          const dSq = dx * dx + dz * dz;
          if (dSq > 0.0001 && dSq < minD * minD) {
            const d = Math.sqrt(dSq);
            const push = (minD - d) * 0.5;
            const nx = dx / d;
            const nz = dz / d;
            a.x += nx * push;
            a.z += nz * push;
            b.x -= nx * push;
            b.z -= nz * push;
            syncWreckTransform(a);
            syncWreckTransform(b);
          }
        }
      }
    },

    update(dt: number) {
      for (let i = wrecks.length - 1; i >= 0; i--) {
        const w = wrecks[i];
        w.age += dt;
        if (w.age >= WRECK_LIFETIME) {
          scene.remove(w.root);
          wrecks.splice(i, 1);
          continue;
        }

        // Ongoing fire & rising black smoke (fades slightly in final 5 seconds)
        const intensity = w.age > WRECK_LIFETIME - 5 ? (WRECK_LIFETIME - w.age) / 5 : 1;
        w.fireSpawnTimer -= dt;
        if (w.fireSpawnTimer <= 0 && intensity > 0.1) {
          w.fireSpawnTimer = 0.09 + Math.random() * 0.06;
          spawnParticle(
            w.fireOrigin.x + (Math.random() - 0.5) * 0.55,
            w.fireOrigin.y + Math.random() * 0.15,
            w.fireOrigin.z + (Math.random() - 0.5) * 0.55,
            (Math.random() - 0.5) * 0.25,
            0.9 + Math.random() * 0.7,
            (Math.random() - 0.5) * 0.25,
            (0.22 + Math.random() * 0.16) * intensity,
            0.42 + Math.random() * 0.22,
            flameMat,
            false,
          );
        }

        w.smokeSpawnTimer -= dt;
        if (w.smokeSpawnTimer <= 0 && intensity > 0.1) {
          w.smokeSpawnTimer = 0.22 + Math.random() * 0.12;
          spawnParticle(
            w.fireOrigin.x + (Math.random() - 0.5) * 0.45,
            w.fireOrigin.y + 0.25,
            w.fireOrigin.z + (Math.random() - 0.5) * 0.45,
            (Math.random() - 0.5) * 0.35,
            1.15 + Math.random() * 0.55,
            (Math.random() - 0.5) * 0.35,
            (0.32 + Math.random() * 0.22) * intensity,
            1.6 + Math.random() * 0.8,
            smokeMat,
            true,
          );
        }
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        const t = Math.min(1, p.age / p.maxAge);
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        if (!p.isSmoke) {
          p.vy -= 1.5 * dt;
          p.mesh.scale.setScalar(p.baseScale * (1 - t * 0.65));
          p.mesh.material.opacity = Math.max(0, (1 - t) * 0.92);
        } else {
          p.mesh.scale.setScalar(p.baseScale * (1 + t * 1.45));
          p.mesh.material.opacity = Math.max(0, (1 - t) * 0.52);
        }
        if (t >= 1) {
          scene.remove(p.mesh);
          p.mesh.material.dispose();
          particles.splice(i, 1);
        }
      }
    },

    reset() {
      for (const w of wrecks) scene.remove(w.root);
      wrecks.length = 0;
      for (const p of particles) {
        scene.remove(p.mesh);
        p.mesh.material.dispose();
      }
      particles.length = 0;
    },

    dispose() {
      this.reset();
      sphereGeo.dispose();
      charredMat.dispose();
      blastMat.dispose();
      flameMat.dispose();
      smokeMat.dispose();
    },
  };
}
