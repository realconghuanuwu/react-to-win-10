import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { TANK_SPECS, type TankActor, type TankId } from './tankActor';
import { getTerrainHeight, getTerrainNormal, MAP_HALF, type ObstacleCollider } from './worldMap';

const WRECK_FIRE_SECONDS = 60;
const GRAVITY = 15.5;
const MAX_DEBRIS = 140;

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

interface FlyingPart {
  obj: THREE.Object3D;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  groundOffset: number;
  bouncesLeft: number;
  trailTimer: number;
  isTurret: boolean;
  settled: boolean;
  ownsGeometry: boolean;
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
  hullRoll: number;
  hullPitch: number;
  hullSink: number;
  emberMesh: THREE.Mesh | null;
  delayedPopTimer: number;
  delayedTurretObj: THREE.Object3D | null;
  detachedObjects: THREE.Object3D[];
}

interface PlaneWreck {
  root: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rx: number;
  ry: number;
  rz: number;
  settled: boolean;
  age: number;
  fireSpawnTimer: number;
  smokeSpawnTimer: number;
  fireOrigin: THREE.Vector3;
  emberMesh: THREE.Mesh;
  attachedFlame: THREE.Sprite;
  scaleMult: number;
  onGroundCrash?: (pos: THREE.Vector3) => void;
}

interface SoftPlumeParticle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
  growScale: number;
  baseOpacity: number;
  isFire: boolean;
}

function createSoftPlumeTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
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
  const planeWrecks: PlaneWreck[] = [];
  const softPlumes: SoftPlumeParticle[] = [];
  const softPlumePool: SoftPlumeParticle[] = [];
  const softSmokeTex = createSoftPlumeTexture('rgba(24,26,30,0.85)', 'rgba(42,44,48,0.45)', 'rgba(42,44,48,0)');
  const softFireTex = createSoftPlumeTexture('rgba(255,248,195,0.98)', 'rgba(255,112,26,0.78)', 'rgba(200,38,8,0)');

  function spawnSoftPlume(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    baseScale: number,
    growScale: number,
    maxAge: number,
    isFire: boolean,
  ) {
    let p = softPlumePool.pop();
    if (!p) {
      const mat = new THREE.SpriteMaterial({
        map: isFire ? softFireTex : softSmokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.frustumCulled = false;
      particlesGroup.add(sprite);
      p = { sprite, vx: 0, vy: 0, vz: 0, age: 0, maxAge: 1, baseScale: 1, growScale: 2, baseOpacity: 0.7, isFire };
    }
    const mat = p.sprite.material;
    mat.map = isFire ? softFireTex : softSmokeTex;
    mat.blending = isFire ? THREE.AdditiveBlending : THREE.NormalBlending;
    mat.rotation = Math.random() * Math.PI * 2;
    mat.opacity = isFire ? 0.94 : 0.72;
    mat.needsUpdate = true;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.setScalar(baseScale);
    p.sprite.visible = true;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.baseScale = baseScale;
    p.growScale = growScale;
    p.baseOpacity = isFire ? 0.94 : 0.72;
    p.isFire = isFire;
    softPlumes.push(p);
  }
  const particles: FireParticle[] = [];
  const particlePool: FireParticle[] = [];
  const particlesGroup = new THREE.Group();
  particlesGroup.name = 'PooledWreckParticles';
  scene.add(particlesGroup);
  const flyingParts: FlyingPart[] = [];
  const looseDebris: THREE.Object3D[] = [];
  let sparkCount = 8;
  const tmpNormal = new THREE.Vector3();
  const tmpUp = new THREE.Vector3(0, 1, 0);
  const tmpTilt = new THREE.Quaternion();
  const tmpYaw = new THREE.Quaternion();
  const tmpHullTilt = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();
  const tmpObs: ObstacleCollider[] = [];
  const frustum = new THREE.Frustum();
  const viewProj = new THREE.Matrix4();
  const plumeBounds = new THREE.Sphere();

  const sphereGeo = new THREE.SphereGeometry(1, 8, 6);
  const emberGeo = new THREE.CylinderGeometry(0.42, 0.52, 0.14, 10);
  const debrisGeos = [
    new THREE.BoxGeometry(0.42, 0.06, 0.28),        // twisted armor plate
    new THREE.BoxGeometry(0.28, 0.08, 0.16),        // broken track link
    new THREE.CylinderGeometry(0.18, 0.18, 0.09, 8), // detached roadwheel
    new THREE.TetrahedronGeometry(0.18, 0),         // jagged metal shard
  ];
  const charredMats = [
    new THREE.MeshStandardMaterial({ color: '#242624', roughness: 0.96, metalness: 0.12 }),
    new THREE.MeshStandardMaterial({ color: '#332922', roughness: 0.94, metalness: 0.10 }),
    new THREE.MeshStandardMaterial({ color: '#2c2e2c', roughness: 0.97, metalness: 0.06 }),
  ];
  const emberMatTemplate = new THREE.MeshBasicMaterial({
    color: '#ff6a18',
    transparent: true,
    opacity: 0.88,
    toneMapped: false,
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
    w.root.position.set(w.x, y - w.hullSink, w.z);
    getTerrainNormal(w.x, w.z, tmpNormal);
    tmpTilt.setFromUnitVectors(tmpUp, tmpNormal);
    tmpYaw.setFromAxisAngle(tmpUp, w.yaw);
    tmpEuler.set(w.hullRoll, 0, w.hullPitch);
    tmpHullTilt.setFromEuler(tmpEuler);
    w.root.quaternion.copy(tmpTilt).multiply(tmpYaw).multiply(tmpHullTilt);
    w.fireOrigin.set(w.x, y + 0.55 - w.hullSink, w.z);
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

  function releaseParticle(p: FireParticle) {
    p.mesh.visible = false;
    particlePool.push(p);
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
    let p = particlePool.pop();
    if (!p) {
      const mat = new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      particlesGroup.add(mesh);
      p = { mesh, vx: 0, vy: 0, vz: 0, age: 0, maxAge: 1, baseScale: 1, isSmoke: false };
    }
    const mat = p.mesh.material;
    mat.color.copy(matTemplate.color);
    if (mat.toneMapped !== matTemplate.toneMapped) {
      mat.toneMapped = matTemplate.toneMapped;
      mat.needsUpdate = true;
    }
    mat.opacity = isSmoke ? 0.52 : 0.92;
    p.mesh.position.set(x, y, z);
    p.mesh.scale.setScalar(baseScale);
    p.mesh.visible = true;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.baseScale = baseScale;
    p.isSmoke = isSmoke;
    particles.push(p);
  }

  function spawnExplosionBurst(pos: THREE.Vector3, scaleMult = 1) {
    // Primary fireball
    spawnParticle(pos.x, pos.y + 0.48, pos.z, 0, 1.0 * scaleMult, 0, 1.45 * scaleMult, 0.58, blastMat, false);
    // Secondary fireballs & flying sparks
    const totalSparks = Math.max(4, Math.round(sparkCount * scaleMult));
    for (let i = 0; i < totalSparks; i++) {
      const ang = (i / totalSparks) * Math.PI * 2 + Math.random() * 0.55;
      const spd = (1.6 + Math.random() * 2.8) * scaleMult;
      spawnParticle(
        pos.x,
        pos.y + 0.42,
        pos.z,
        Math.cos(ang) * spd,
        (2.0 + Math.random() * 3.2) * scaleMult,
        Math.sin(ang) * spd,
        (0.24 + Math.random() * 0.28) * scaleMult,
        0.45 + Math.random() * 0.4,
        flameMat,
        false,
      );
    }
    // Initial thick explosion smoke plume
    for (let i = 0; i < 7; i++) {
      spawnParticle(
        pos.x + (Math.random() - 0.5) * 0.85,
        pos.y + 0.55,
        pos.z + (Math.random() - 0.5) * 0.85,
        (Math.random() - 0.5) * 1.1,
        1.5 + Math.random() * 1.4,
        (Math.random() - 0.5) * 1.1,
        (0.65 + Math.random() * 0.45) * scaleMult,
        2.1 + Math.random() * 1.1,
        smokeMat,
        true,
      );
    }
  }

  function trackLooseDebris(obj: THREE.Object3D) {
    looseDebris.push(obj);
    while (looseDebris.length > MAX_DEBRIS) {
      const old = looseDebris.shift()!;
      scene.remove(old);
      const idx = flyingParts.findIndex((p) => p.obj === old);
      if (idx >= 0) flyingParts.splice(idx, 1);
    }
  }

  function launchTurret(
    turret: THREE.Object3D,
    wreck: TankWreck,
    intense: boolean,
    withPhysics: boolean,
  ) {
    wreck.root.updateMatrixWorld(true);
    scene.attach(turret);
    wreck.detachedObjects.push(turret);

    // Add glowing molten ember core inside the now-exposed turret ring
    if (!wreck.emberMesh) {
      const ember = new THREE.Mesh(emberGeo, emberMatTemplate.clone());
      ember.position.set(0, 0.52, 0);
      wreck.root.add(ember);
      wreck.emberMesh = ember;
    }

    const ang = Math.random() * Math.PI * 2;
    if (!withPhysics) {
      // Imported already-destroyed wreck: place turret resting tilted on ground nearby
      const dist = intense ? 1.8 + Math.random() * 2.2 : 0.75 + Math.random() * 0.65;
      const tx = wreck.x + Math.cos(ang) * dist;
      const tz = wreck.z + Math.sin(ang) * dist;
      turret.position.set(tx, getTerrainHeight(tx, tz) + 0.24, tz);
      turret.rotation.set(
        (Math.random() - 0.5) * Math.PI * (intense ? 1.6 : 0.6),
        Math.random() * Math.PI * 2,
        (Math.random() - 0.5) * Math.PI * (intense ? 1.6 : 0.6),
      );
      return;
    }

    const horizSpd = intense ? 2.1 + Math.random() * 3.4 : 1.0 + Math.random() * 1.5;
    const upSpd = intense ? 6.2 + Math.random() * 4.2 : 3.2 + Math.random() * 1.8;
    const spin = intense ? 3.2 + Math.random() * 3.8 : 1.6 + Math.random() * 2.0;

    flyingParts.push({
      obj: turret,
      vx: Math.cos(ang) * horizSpd,
      vy: upSpd,
      vz: Math.sin(ang) * horizSpd,
      rx: (Math.random() - 0.5) * spin * 2,
      ry: (Math.random() - 0.5) * spin * 1.5,
      rz: (Math.random() - 0.5) * spin * 2,
      groundOffset: 0.22 + Math.random() * 0.14,
      bouncesLeft: intense ? 2 : 1,
      trailTimer: 0,
      isTurret: true,
      settled: false,
      ownsGeometry: false,
    });

    // Jetting ammo-rack fire plume shooting straight out of the open turret ring
    for (let i = 0; i < (intense ? 8 : 4); i++) {
      spawnParticle(
        wreck.fireOrigin.x + (Math.random() - 0.5) * 0.35,
        wreck.fireOrigin.y + 0.15 + i * 0.12,
        wreck.fireOrigin.z + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 1.0,
        3.2 + Math.random() * 3.4,
        (Math.random() - 0.5) * 1.0,
        0.38 + Math.random() * 0.32,
        0.55 + Math.random() * 0.35,
        blastMat,
        false,
      );
    }
  }

  function detachAndFlingModelParts(
    model: THREE.Object3D,
    turret: THREE.Object3D | undefined,
    wreck: TankWreck,
    withPhysics: boolean,
  ) {
    wreck.root.updateMatrixWorld(true);
    const turretSet = new Set<THREE.Object3D>();
    if (turret) {
      turret.traverse((o) => turretSet.add(o));
    }

    const hullMeshes: Array<{ mesh: THREE.Mesh; diag: number }> = [];
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !turretSet.has(obj)) {
        tmpBox.setFromObject(obj);
        tmpBox.getSize(tmpSize);
        hullMeshes.push({ mesh: obj, diag: tmpSize.length() });
      }
    });
    if (hullMeshes.length <= 2) return;

    // Keep the largest 2 meshes (main hull body) intact; treat smaller parts (wheels, fenders,
    // antennas, stowage boxes, hatches, spare tracks, exhausts) as detachable accessories.
    hullMeshes.sort((a, b) => b.diag - a.diag);
    const candidates = hullMeshes.slice(2);
    // Shuffle candidates so a different random subset blows off every time
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    const detachRatio = 0.35 + Math.random() * 0.35;
    const detachCount = Math.min(8, Math.max(2, Math.round(candidates.length * detachRatio)));

    for (let i = 0; i < detachCount && i < candidates.length; i++) {
      const part = candidates[i].mesh;
      // 25% of selected accessories are completely vaporized/missing, 75% are flung out!
      if (Math.random() < 0.25 || !withPhysics) {
        part.visible = false;
        continue;
      }
      scene.attach(part);
      wreck.detachedObjects.push(part);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.8 + Math.random() * 5.2;
      const spin = 4.0 + Math.random() * 6.0;
      flyingParts.push({
        obj: part,
        vx: Math.cos(ang) * spd,
        vy: 3.4 + Math.random() * 4.8,
        vz: Math.sin(ang) * spd,
        rx: (Math.random() - 0.5) * spin * 2,
        ry: (Math.random() - 0.5) * spin * 2,
        rz: (Math.random() - 0.5) * spin * 2,
        groundOffset: 0.08,
        bouncesLeft: 1,
        trailTimer: 0.04,
        isTurret: false,
        settled: false,
        ownsGeometry: false,
      });
    }
  }

  function spawnMetalDebris(pos: THREE.Vector3, mat: THREE.MeshStandardMaterial, withPhysics: boolean) {
    const count = 6 + Math.floor(Math.random() * 7);
    for (let i = 0; i < count; i++) {
      const geo = debrisGeos[Math.floor(Math.random() * debrisGeos.length)];
      const mesh = new THREE.Mesh(geo, mat);
      const s = 0.65 + Math.random() * 0.85;
      mesh.scale.set(s * (0.8 + Math.random() * 0.5), s, s * (0.8 + Math.random() * 0.5));
      mesh.castShadow = false;
      mesh.receiveShadow = true;

      const ang = Math.random() * Math.PI * 2;
      if (!withPhysics) {
        const dist = 1.6 + Math.random() * 3.8;
        const dx = pos.x + Math.cos(ang) * dist;
        const dz = pos.z + Math.sin(ang) * dist;
        mesh.position.set(dx, getTerrainHeight(dx, dz) + 0.05, dz);
        mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        scene.add(mesh);
        trackLooseDebris(mesh);
        continue;
      }

      mesh.position.set(
        pos.x + (Math.random() - 0.5) * 0.9,
        pos.y + 0.45 + Math.random() * 0.4,
        pos.z + (Math.random() - 0.5) * 0.9,
      );
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      scene.add(mesh);
      trackLooseDebris(mesh);

      const spd = 2.6 + Math.random() * 6.4;
      const spin = 5.0 + Math.random() * 8.0;
      flyingParts.push({
        obj: mesh,
        vx: Math.cos(ang) * spd,
        vy: 3.5 + Math.random() * 5.8,
        vz: Math.sin(ang) * spd,
        rx: (Math.random() - 0.5) * spin * 2,
        ry: (Math.random() - 0.5) * spin * 2,
        rz: (Math.random() - 0.5) * spin * 2,
        groundOffset: 0.05,
        bouncesLeft: 1 + (Math.random() < 0.45 ? 1 : 0),
        trailTimer: 0.06,
        isTurret: false,
        settled: false,
        ownsGeometry: false,
      });
    }
  }

  return {
    setSparkCount(count: number) {
      sparkCount = count;
    },

    setTemplates(models: Record<TankId, GLTF>) {
      Object.assign(templates, models);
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
      if (!template || !spec) return;

      const root = new THREE.Group();
      const model = template.scene.clone(true);
      model.scale.setScalar(spec.scale);
      const wreckMat = charredMats[Math.floor(Math.random() * charredMats.length)];
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.material = wreckMat;
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      const turret = model.getObjectByName('Turret_Yaw');
      const barrel = turret?.getObjectByName('Barrel_Pitch');
      if (turret) {
        turret.rotation.y = turretYaw + (Math.random() - 0.5) * 0.45;
        if (barrel) {
          barrel.rotation.z = barrelPitch;
        }
      }

      root.add(model);
      scene.add(root);

      // Randomized asymmetric hull collapse, tilt, and blast recoil kick
      const rollSign = Math.random() < 0.5 ? -1 : 1;
      const hullRoll = rollSign * (0.05 + Math.random() * 0.16);
      const hullPitch = (Math.random() - 0.5) * 0.16;
      const hullSink = 0.04 + Math.random() * 0.10;
      const blastYawKick = withBurst ? (Math.random() - 0.5) * 0.28 : 0;
      const blastAngle = Math.random() * Math.PI * 2;
      const blastKickSpd = withBurst ? 0.6 + Math.random() * 1.4 : 0;

      const wreck: TankWreck = {
        root,
        tankId,
        x,
        z,
        yaw: yaw + blastYawKick,
        turretYaw,
        barrelPitch,
        radius: spec.hitRadius,
        vx: Math.cos(blastAngle) * blastKickSpd,
        vz: Math.sin(blastAngle) * blastKickSpd,
        age,
        fireSpawnTimer: 0,
        smokeSpawnTimer: 0,
        fireOrigin: new THREE.Vector3(),
        hullRoll,
        hullPitch,
        hullSink,
        emberMesh: null,
        delayedPopTimer: 0,
        delayedTurretObj: null,
        detachedObjects: [],
      };
      syncWreckTransform(wreck);

      // Detach & fling a random subset of real tank sub-parts (wheels, fenders, boxes, etc.)
      detachAndFlingModelParts(model, turret, wreck, withBurst);

      // Pick one of 4 distinct destruction profiles so every kill looks unique
      const roll = Math.random();
      if (turret && roll < 0.45) {
        // 45%: Catastrophic ammo-rack turret pop-off sky-high
        launchTurret(turret, wreck, true, withBurst);
      } else if (turret && roll < 0.70) {
        // 25%: Turret blown off-axis / tumbles right beside the hull
        launchTurret(turret, wreck, false, withBurst);
      } else if (turret && roll < 0.85 && withBurst) {
        // 15%: Delayed secondary ammo-rack cook-off (burns 0.45-1.15s then blows turret!)
        wreck.delayedPopTimer = 0.45 + Math.random() * 0.70;
        wreck.delayedTurretObj = turret;
      } else if (turret) {
        // 15%: Jammed crooked turret + drooped barrel + heavy asymmetric hull collapse
        turret.rotation.y += (Math.random() - 0.5) * 1.6;
        turret.rotation.x = (Math.random() - 0.5) * 0.22;
        turret.rotation.z = (Math.random() - 0.5) * 0.22;
        if (barrel) {
          barrel.rotation.z = -0.22 - Math.random() * 0.26;
        }
      }

      if (withBurst) {
        spawnExplosionBurst(wreck.root.position, roll < 0.45 ? 1.25 : 1.0);
      }
      spawnMetalDebris(wreck.root.position, wreckMat, withBurst);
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

    spawnPlaneWreck(
      templateScene: THREE.Object3D,
      position: THREE.Vector3,
      quaternion: THREE.Quaternion,
      velocity: THREE.Vector3,
      modelScale: number,
      scaleMult = 1,
      onGroundCrash?: (pos: THREE.Vector3) => void,
    ) {
      if (planeWrecks.length >= 12) {
        const oldest = planeWrecks.shift()!;
        scene.remove(oldest.root);
        (oldest.emberMesh.material as THREE.Material).dispose();
        oldest.attachedFlame.material.dispose();
      }
      const root = new THREE.Group();
      root.name = 'PlaneWreck';
      const clone = cloneSkinned(templateScene);
      clone.scale.setScalar(modelScale);
      const wreckMat = charredMats[Math.floor(Math.random() * charredMats.length)];
      let matIdx = 0;
      clone.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.material = charredMats[matIdx++ % charredMats.length];
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.frustumCulled = false;
        }
      });
      root.add(clone);

      const ember = new THREE.Mesh(emberGeo, emberMatTemplate.clone());
      ember.scale.setScalar(0.95 * scaleMult);
      ember.position.set(0, 0.35, 0.4 * scaleMult);
      root.add(ember);

      // Attached live burning engine flame that rides with the falling plane all the way to the ground
      const flameSpriteMat = new THREE.SpriteMaterial({
        map: softFireTex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const attachedFlame = new THREE.Sprite(flameSpriteMat);
      attachedFlame.scale.setScalar(2.6 * scaleMult);
      attachedFlame.position.set(0, 0.38, 0.55 * scaleMult);
      root.add(attachedFlame);

      root.position.copy(position);
      root.quaternion.copy(quaternion);
      scene.add(root);

      const groundY = getTerrainHeight(position.x, position.z);
      const alreadyOnGround = position.y <= groundY + 1.2;
      if (alreadyOnGround) {
        root.position.y = groundY + 0.28;
        getTerrainNormal(position.x, position.z, tmpNormal);
        tmpTilt.setFromUnitVectors(tmpUp, tmpNormal);
        tmpYaw.setFromAxisAngle(tmpUp, root.rotation.y);
        tmpEuler.set((Math.random() - 0.5) * 0.32, 0, (Math.random() - 0.5) * 0.42);
        tmpHullTilt.setFromEuler(tmpEuler);
        root.quaternion.copy(tmpTilt).multiply(tmpYaw).multiply(tmpHullTilt);
      }

      spawnExplosionBurst(root.position, 1.2 * scaleMult);
      spawnMetalDebris(root.position, wreckMat, true);

      planeWrecks.push({
        root,
        position: root.position.clone(),
        velocity: alreadyOnGround ? new THREE.Vector3() : velocity.clone(),
        rx: 0.35 + Math.random() * 0.25,
        ry: (Math.random() - 0.5) * 0.35,
        rz: (Math.random() > 0.5 ? 1 : -1) * (2.2 + Math.random() * 1.4),
        settled: alreadyOnGround,
        age: 0,
        fireSpawnTimer: 0,
        smokeSpawnTimer: 0,
        fireOrigin: root.position.clone().add(new THREE.Vector3(0, 0.45, 0)),
        emberMesh: ember,
        attachedFlame,
        scaleMult,
        onGroundCrash: alreadyOnGround ? undefined : onGroundCrash,
      });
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

    update(dt: number, camera?: THREE.Camera) {
      // Simulate flying turrets & detached metal parts until they bounce and settle on terrain
      for (let i = flyingParts.length - 1; i >= 0; i--) {
        const fp = flyingParts[i];
        if (fp.settled) {
          flyingParts.splice(i, 1);
          continue;
        }
        fp.vy -= GRAVITY * dt;
        fp.obj.position.x += fp.vx * dt;
        fp.obj.position.y += fp.vy * dt;
        fp.obj.position.z += fp.vz * dt;
        fp.obj.rotation.x += fp.rx * dt;
        fp.obj.rotation.y += fp.ry * dt;
        fp.obj.rotation.z += fp.rz * dt;

        // Smoke & spark trail while flying through the air
        fp.trailTimer -= dt;
        if (fp.trailTimer <= 0 && (fp.isTurret || fp.vy > 0.5)) {
          fp.trailTimer = fp.isTurret ? 0.045 : 0.09;
          spawnParticle(
            fp.obj.position.x,
            fp.obj.position.y,
            fp.obj.position.z,
            (Math.random() - 0.5) * 0.4,
            0.6 + Math.random() * 0.5,
            (Math.random() - 0.5) * 0.4,
            fp.isTurret ? 0.34 : 0.14,
            fp.isTurret ? 0.85 : 0.45,
            fp.isTurret && Math.random() < 0.35 ? flameMat : smokeMat,
            !(fp.isTurret && Math.random() < 0.35),
          );
        }

        const groundY = getTerrainHeight(fp.obj.position.x, fp.obj.position.z) + fp.groundOffset;
        if (fp.obj.position.y <= groundY && fp.vy < 0) {
          fp.obj.position.y = groundY;
          if (fp.bouncesLeft > 0 && Math.abs(fp.vy) > 1.8) {
            fp.bouncesLeft--;
            fp.vy = -fp.vy * (fp.isTurret ? 0.28 : 0.36);
            fp.vx *= 0.52;
            fp.vz *= 0.52;
            fp.rx *= 0.48;
            fp.ry *= 0.48;
            fp.rz *= 0.48;
            // Dust puff on ground impact
            if (fp.isTurret) {
              for (let k = 0; k < 4; k++) {
                const a = (k / 4) * Math.PI * 2 + Math.random() * 0.6;
                spawnParticle(
                  fp.obj.position.x,
                  groundY + 0.1,
                  fp.obj.position.z,
                  Math.cos(a) * 1.4,
                  0.8 + Math.random() * 0.7,
                  Math.sin(a) * 1.4,
                  0.45,
                  1.1,
                  smokeMat,
                  true,
                );
              }
            }
          } else {
            fp.settled = true;
            flyingParts.splice(i, 1);
          }
        }
      }

      if (camera) {
        frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }

      for (const w of wrecks) {
        w.age += dt;

        // Delayed secondary ammo-rack cook-off explosion
        if (w.delayedPopTimer > 0 && w.delayedTurretObj) {
          w.delayedPopTimer -= dt;
          if (w.delayedPopTimer <= 0) {
            const tObj = w.delayedTurretObj;
            w.delayedTurretObj = null;
            launchTurret(tObj, w, true, true);
            spawnExplosionBurst(w.fireOrigin, 1.3);
          }
        }

        const camDistSq = camera
          ? (w.x - camera.position.x) ** 2 + (w.z - camera.position.z) ** 2
          : 0;
        let inPlumeView = true;
        if (camera && camDistSq > 28 * 28) {
          plumeBounds.center.set(w.fireOrigin.x, w.fireOrigin.y + 2.4, w.fireOrigin.z);
          plumeBounds.radius = 6.5;
          inPlumeView = frustum.intersectsSphere(plumeBounds);
          w.root.visible = inPlumeView;
        } else {
          w.root.visible = true;
        }

        if (w.emberMesh) {
          const emberMat = w.emberMesh.material as THREE.MeshBasicMaterial;
          if (w.age >= WRECK_FIRE_SECONDS || !inPlumeView) {
            w.emberMesh.visible = false;
          } else {
            w.emberMesh.visible = true;
            const cool = Math.max(0, 1 - w.age / WRECK_FIRE_SECONDS);
            emberMat.opacity = cool * (0.65 + 0.25 * Math.sin(w.age * 9));
          }
        }

        if (w.age >= WRECK_FIRE_SECONDS || !inPlumeView) continue;

        // Ongoing fire & rising black smoke (fades slightly in final 5 seconds)
        const intensity = Math.min(1, (WRECK_FIRE_SECONDS - w.age) / 5);
        const farScale = camDistSq > 130 * 130 ? 2.2 : 1;
        w.fireSpawnTimer -= dt;
        if (w.fireSpawnTimer <= 0 && intensity > 0.1 && camDistSq <= 165 * 165) {
          w.fireSpawnTimer = (0.09 + Math.random() * 0.06) * farScale;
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
          w.smokeSpawnTimer = (0.22 + Math.random() * 0.12) * farScale;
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

      for (const pw of planeWrecks) {
        pw.age += dt;
        // Flicker attached engine flame continuously while falling and burning
        const flamePulse = 0.85 + 0.32 * Math.sin(pw.age * 24 + pw.position.x);
        if (!pw.settled) {
          // Preserve full forward flight inertia with gentle drag and realistic plunging arc
          pw.velocity.multiplyScalar(1 - Math.min(0.1, 0.04 * dt));
          pw.velocity.y -= GRAVITY * 0.44 * dt;
          pw.position.addScaledVector(pw.velocity, dt);
          pw.root.position.copy(pw.position);
          // Nose follows velocity arc while rolling in a death spiral
          pw.root.rotation.x += pw.rx * dt;
          pw.root.rotation.y += pw.ry * dt;
          pw.root.rotation.z += pw.rz * dt;
          pw.fireOrigin.copy(pw.position);
          pw.attachedFlame.visible = true;
          pw.attachedFlame.scale.setScalar(2.8 * pw.scaleMult * flamePulse);

          // Dense continuous fire & billowing dark smoke ribbon following the plane down to the ground
          pw.fireSpawnTimer -= dt;
          if (pw.fireSpawnTimer <= 0) {
            pw.fireSpawnTimer = 0.022;
            spawnSoftPlume(
              pw.position.x + (Math.random() - 0.5) * 0.5,
              pw.position.y + (Math.random() - 0.5) * 0.35,
              pw.position.z + (Math.random() - 0.5) * 0.5,
              pw.velocity.x * 0.12 + (Math.random() - 0.5) * 1.0,
              0.9 + Math.random() * 0.7,
              pw.velocity.z * 0.12 + (Math.random() - 0.5) * 1.0,
              (1.6 + Math.random() * 0.6) * pw.scaleMult,
              1.6 * pw.scaleMult,
              0.42 + Math.random() * 0.18,
              true,
            );
          }
          pw.smokeSpawnTimer -= dt;
          if (pw.smokeSpawnTimer <= 0) {
            pw.smokeSpawnTimer = 0.028;
            spawnSoftPlume(
              pw.position.x + (Math.random() - 0.5) * 0.6,
              pw.position.y + 0.15,
              pw.position.z + (Math.random() - 0.5) * 0.6,
              pw.velocity.x * 0.08 + (Math.random() - 0.5) * 1.1,
              1.1 + Math.random() * 0.8,
              pw.velocity.z * 0.08 + (Math.random() - 0.5) * 1.1,
              (1.9 + Math.random() * 0.7) * pw.scaleMult,
              4.6 * pw.scaleMult,
              1.8 + Math.random() * 0.7,
              false,
            );
          }

          const gY = getTerrainHeight(pw.position.x, pw.position.z);
          if (pw.position.y <= gY + 0.45) {
            pw.position.y = gY + 0.28;
            pw.root.position.copy(pw.position);
            getTerrainNormal(pw.position.x, pw.position.z, tmpNormal);
            tmpTilt.setFromUnitVectors(tmpUp, tmpNormal);
            tmpYaw.setFromAxisAngle(tmpUp, pw.root.rotation.y);
            tmpEuler.set((Math.random() - 0.5) * 0.35, 0, (Math.random() - 0.5) * 0.42);
            tmpHullTilt.setFromEuler(tmpEuler);
            pw.root.quaternion.copy(tmpTilt).multiply(tmpYaw).multiply(tmpHullTilt);
            pw.fireOrigin.set(pw.position.x, gY + 0.55, pw.position.z);
            pw.settled = true;
            spawnExplosionBurst(pw.position, 1.45 * pw.scaleMult);
            pw.onGroundCrash?.(pw.position.clone());
            pw.onGroundCrash = undefined;
          }
          continue;
        }

        const camDistSq = camera
          ? (pw.position.x - camera.position.x) ** 2 + (pw.position.z - camera.position.z) ** 2
          : 0;
        const emberMat = pw.emberMesh.material as THREE.MeshBasicMaterial;
        if (pw.age >= WRECK_FIRE_SECONDS) {
          pw.emberMesh.visible = false;
          pw.attachedFlame.visible = false;
          continue;
        }
        pw.emberMesh.visible = true;
        pw.attachedFlame.visible = true;
        const cool = Math.max(0, 1 - pw.age / WRECK_FIRE_SECONDS);
        emberMat.opacity = cool * (0.65 + 0.25 * Math.sin(pw.age * 9));
        pw.attachedFlame.material.opacity = cool * 0.9;
        pw.attachedFlame.scale.setScalar(2.3 * pw.scaleMult * flamePulse * Math.max(0.35, cool));

        const intensity = Math.min(1, (WRECK_FIRE_SECONDS - pw.age) / 5);
        const farScale = camDistSq > 130 * 130 ? 2.2 : 1;
        pw.fireSpawnTimer -= dt;
        if (pw.fireSpawnTimer <= 0 && intensity > 0.1 && camDistSq <= 190 * 190) {
          pw.fireSpawnTimer = (0.075 + Math.random() * 0.05) * farScale;
          spawnSoftPlume(
            pw.fireOrigin.x + (Math.random() - 0.5) * 0.85 * pw.scaleMult,
            pw.fireOrigin.y + Math.random() * 0.2,
            pw.fireOrigin.z + (Math.random() - 0.5) * 0.85 * pw.scaleMult,
            (Math.random() - 0.5) * 0.35,
            1.4 + Math.random() * 0.9,
            (Math.random() - 0.5) * 0.35,
            (1.3 + Math.random() * 0.5) * intensity * pw.scaleMult,
            1.2 * pw.scaleMult,
            0.48 + Math.random() * 0.22,
            true,
          );
        }
        pw.smokeSpawnTimer -= dt;
        if (pw.smokeSpawnTimer <= 0 && intensity > 0.1) {
          pw.smokeSpawnTimer = (0.14 + Math.random() * 0.08) * farScale;
          spawnSoftPlume(
            pw.fireOrigin.x + (Math.random() - 0.5) * 0.65 * pw.scaleMult,
            pw.fireOrigin.y + 0.35,
            pw.fireOrigin.z + (Math.random() - 0.5) * 0.65 * pw.scaleMult,
            (Math.random() - 0.5) * 0.45,
            1.6 + Math.random() * 0.75,
            (Math.random() - 0.5) * 0.45,
            (1.7 + Math.random() * 0.6) * intensity * pw.scaleMult,
            4.2 * pw.scaleMult,
            2.1 + Math.random() * 0.9,
            false,
          );
        }
      }

      for (let i = softPlumes.length - 1; i >= 0; i--) {
        const sp = softPlumes[i];
        sp.age += dt;
        const t = Math.min(1, sp.age / sp.maxAge);
        sp.sprite.position.x += sp.vx * dt;
        sp.sprite.position.y += sp.vy * dt;
        sp.sprite.position.z += sp.vz * dt;
        sp.sprite.scale.setScalar(sp.baseScale + t * sp.growScale);
        sp.sprite.material.opacity = Math.max(0, sp.baseOpacity * (1 - t) * (1 - t * 0.25));
        if (t >= 1) {
          sp.sprite.visible = false;
          softPlumePool.push(sp);
          softPlumes.splice(i, 1);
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
          releaseParticle(p);
          particles.splice(i, 1);
        }
      }
    },

    reset() {
      for (const w of wrecks) {
        scene.remove(w.root);
        for (const obj of w.detachedObjects) {
          scene.remove(obj);
        }
        if (w.emberMesh) {
          (w.emberMesh.material as THREE.Material).dispose();
        }
      }
      wrecks.length = 0;
      for (const pw of planeWrecks) {
        scene.remove(pw.root);
        (pw.emberMesh.material as THREE.Material).dispose();
        pw.attachedFlame.material.dispose();
      }
      planeWrecks.length = 0;
      for (const sp of softPlumes) {
        sp.sprite.visible = false;
        softPlumePool.push(sp);
      }
      softPlumes.length = 0;
      for (const d of looseDebris) {
        scene.remove(d);
      }
      looseDebris.length = 0;
      flyingParts.length = 0;
      for (const p of particles) releaseParticle(p);
      particles.length = 0;
    },

    dispose() {
      this.reset();
      scene.remove(particlesGroup);
      for (const p of particlePool) p.mesh.material.dispose();
      particlePool.length = 0;
      for (const sp of softPlumePool) sp.sprite.material.dispose();
      softPlumePool.length = 0;
      softSmokeTex.dispose();
      softFireTex.dispose();
      sphereGeo.dispose();
      emberGeo.dispose();
      for (const g of debrisGeos) g.dispose();
      for (const m of charredMats) m.dispose();
      emberMatTemplate.dispose();
      blastMat.dispose();
      flameMat.dispose();
      smokeMat.dispose();
    },
  };
}
