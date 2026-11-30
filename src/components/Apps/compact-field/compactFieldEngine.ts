import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { computeAiCommand } from './aiController';
import { createDominationSystem, type DominationSnapshot } from './domination';
import { createRangeShots } from './rangeShots';
import { createTankSound } from './sound';
import { TANK_SPECS, TankActor, type TankId } from './tankActor';
import { buildBattlefield } from './terrain';
import { getTerrainHeight, type Faction } from './worldMap';

export type { TankId } from './tankActor';
export type { Faction } from './worldMap';

export interface MinimapUnit {
  id: string;
  faction: Faction;
  isPlayer: boolean;
  alive: boolean;
  x: number;
  z: number;
  yaw: number;
}

export interface KillfeedEntry {
  id: number;
  killer: string;
  victim: string;
  killerFaction: Faction;
}

export type PenState = 'none' | 'green' | 'amber' | 'red';

export interface AimHudState {
  sniper: boolean;
  zoom: 2 | 4 | 8;
  gunX: number;
  gunY: number;
  dispersionPx: number;
  distanceMeters: number;
  penState: PenState;
  targetName: string | null;
}

export interface MatchHudSnapshot {
  domination: DominationSnapshot;
  aim: AimHudState;
  player: {
    hp: number;
    maxHp: number;
    reloadLeft: number;
    reloadSeconds: number;
    alive: boolean;
    respawnTimer: number;
    kills: number;
    yaw: number;
    camYaw: number;
    speedKmh: number;
    fuel: number;
    engineOn: boolean;
    lightsOn: boolean;
    locksOn: boolean;
  };
  units: MinimapUnit[];
  killfeed: KillfeedEntry[];
}

interface FieldOptions {
  viewport: HTMLDivElement;
  faction: Faction;
  isActive: () => boolean;
  isPressed: (key: string) => boolean;
  clearInput: () => void;
  onSpeed: (speed: string) => void;
  onStatus: (status: 'ready' | 'model-error' | 'webgl-error') => void;
  onSniperChange?: (sniper: boolean) => void;
  onMatchUpdate?: (snapshot: MatchHudSnapshot) => void;
}

function disposeSceneResources(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const bitmaps = new Set<ImageBitmap>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (!(value instanceof THREE.Texture)) continue;
        textures.add(value);
        if (value.image instanceof ImageBitmap) bitmaps.add(value.image);
      }
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
  bitmaps.forEach((bitmap) => bitmap.close());
}

export function createCompactField({
  viewport,
  faction,
  isActive,
  isPressed,
  clearInput,
  onSpeed,
  onStatus,
  onSniperChange,
  onMatchUpdate,
}: FieldOptions) {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    onStatus('webgl-error');
    return;
  }

  const controller = new AbortController();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  viewport.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#bcc7bc');
  scene.fog = new THREE.FogExp2('#bcc7bc', 0.0042);
  scene.add(new THREE.HemisphereLight('#f2f5ee', '#4b5636', 2.05));

  const sun = new THREE.DirectionalLight('#fff2d2', 2.25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
  sun.shadow.camera.right = sun.shadow.camera.top = 20;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 65;
  sun.shadow.normalBias = 0.018;
  sun.shadow.bias = -0.0002;
  scene.add(sun, sun.target);

  const battlefield = buildBattlefield(scene, controller.signal);
  const domination = createDominationSystem(scene);
  const shots = createRangeShots(scene);
  const playerTankId: TankId = faction === 'soviet' ? 't34' : 'tiger1';
  const sound = createTankSound(playerTankId);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 520);
  const target = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const pointer = new THREE.Vector2();
  const aimRay = new THREE.Raycaster();
  const barrelRay = new THREE.Raycaster();
  const aimPoint = new THREE.Vector3();
  const barrelHitPoint = new THREE.Vector3();
  const gunProj = new THREE.Vector3();
  const turretPosition = new THREE.Vector3();

  let camYaw = faction === 'soviet' ? Math.PI : 0;
  let camPitch = 0.28;
  const camDistance = 4.9;
  let sniperMode = false;
  let sniperZoom: 2 | 4 | 8 = 2;
  let sniperYaw = faction === 'soviet' ? Math.PI : 0;
  let sniperPitch = 0.02;
  let mouseAiming = false;
  let dispersionPx = 18;
  let fireBloom = 0;
  let aimDistanceMeters = 120;
  let aimPenState: PenState = 'none';
  let aimTargetName: string | null = null;
  let gunScreenX = 0;
  let gunScreenY = 0;
  let displayedSpeed = '00';
  let currentSpeedKmh = 0;
  let fuelLevel = 0.88;
  let engineOn = true;
  let lightsOn = false;
  let locksOn = false;
  let hudTimer = 0;
  let killSeq = 1;
  const killfeed: KillfeedEntry[] = [];

  const tanks: TankActor[] = [];
  let player: TankActor | undefined;
  let prevReloadLeft = 0;

  function updateFov() {
    if (sniperMode) {
      camera.fov = sniperZoom === 8 ? 8 : sniperZoom === 4 ? 14 : 24;
    } else {
      camera.fov = camera.aspect < 0.85 ? 52 : 40;
    }
    camera.updateProjectionMatrix();
  }

  function frameCamera(blend: number) {
    if (!player) return;
    if (sniperMode && player.alive) {
      const muzzle = player.getMuzzleWorld();
      player.turret.getWorldPosition(turretPosition);
      const eye = turretPosition.clone().add(new THREE.Vector3(0, 0.34, 0));
      camera.position.copy(eye);
      lookTarget.copy(eye).addScaledVector(muzzle.direction, 100);
      camera.lookAt(lookTarget);
      return;
    }
    const py = getTerrainHeight(player.pose.x, player.pose.z);
    const horiz = Math.cos(camPitch) * camDistance;
    target.set(
      player.pose.x + Math.cos(camYaw) * horiz,
      py + 0.65 + Math.sin(camPitch) * camDistance,
      player.pose.z - Math.sin(camYaw) * horiz,
    );
    const minCamY = getTerrainHeight(target.x, target.z) + 0.6;
    if (target.y < minCamY) target.y = minCamY;
    camera.position.lerp(target, blend);
    camera.lookAt(player.pose.x, py + 0.58, player.pose.z);
  }

  function syncSun() {
    if (!player) return;
    const py = getTerrainHeight(player.pose.x, player.pose.z);
    sun.target.position.set(player.pose.x, py, player.pose.z);
    sun.position.set(player.pose.x - 16, py + 28, player.pose.z + 12);
  }

  function showSpeed(speed: number) {
    currentSpeedKmh = speed * 3.6 * 3;
    const reading = String(Math.round(Math.abs(currentSpeedKmh))).padStart(2, '0');
    if (reading !== displayedSpeed) {
      displayedSpeed = reading;
      onSpeed(reading);
    }
  }

  function stop() {
    clearInput();
    mouseAiming = false;
    if (player) {
      player.leftSpeed = player.rightSpeed = 0;
    }
    sound.updateEngine(0);
    showSpeed(0);
  }

  function emitHud() {
    if (!player || !onMatchUpdate) return;
    onMatchUpdate({
      domination: domination.snapshot(),
      aim: {
        sniper: sniperMode,
        zoom: sniperZoom,
        gunX: gunScreenX,
        gunY: gunScreenY,
        dispersionPx,
        distanceMeters: aimDistanceMeters,
        penState: aimPenState,
        targetName: aimTargetName,
      },
      player: {
        hp: player.hp,
        maxHp: player.spec.maxHp,
        reloadLeft: player.reloadLeft,
        reloadSeconds: player.spec.reloadSeconds,
        alive: player.alive,
        respawnTimer: player.respawnTimer,
        kills: player.kills,
        yaw: player.pose.yaw,
        camYaw,
        speedKmh: currentSpeedKmh,
        fuel: fuelLevel,
        engineOn,
        lightsOn,
        locksOn,
      },
      units: tanks.map((t) => ({
        id: t.id,
        faction: t.faction,
        isPlayer: t.isPlayer,
        alive: t.alive,
        x: t.pose.x,
        z: t.pose.z,
        yaw: t.pose.yaw,
      })),
      killfeed: [...killfeed],
    });
  }

  function resetMatch() {
    if (!player) return;
    stop();
    shots.reset();
    domination.reset();
    killfeed.length = 0;
    for (const t of tanks) {
      t.kills = 0;
      t.spawn();
    }
    camYaw = faction === 'soviet' ? Math.PI : 0;
    camPitch = 0.28;
    sniperYaw = camYaw;
    sniperPitch = 0.02;
    sniperZoom = 2;
    fireBloom = 0;
    dispersionPx = 18;
    fuelLevel = 0.88;
    engineOn = true;
    lightsOn = false;
    locksOn = false;
    if (sniperMode) {
      sniperMode = false;
      updateFov();
      onSniperChange?.(false);
    }
    prevReloadLeft = 0;
    syncSun();
    frameCamera(1);
    emitHud();
    renderer.render(scene, camera);
  }

  function resolveRaycastTargets(raycaster: THREE.Raycaster, enemyRoots: THREE.Object3D[]) {
    raycaster.camera = camera;
    const hits = raycaster.intersectObjects([battlefield.terrainMesh, ...enemyRoots], true);
    return hits.length > 0 ? hits[0] : null;
  }

  function findTankByObject(obj: THREE.Object3D): TankActor | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const found = tanks.find((t) => t.root === cur);
      if (found) return found;
      cur = cur.parent;
    }
    return null;
  }

  function evaluateAimPoint(enemyRoots: THREE.Object3D[]) {
    if (sniperMode && player) {
      const muzzle = player.getMuzzleWorld();
      const cosP = Math.cos(sniperPitch);
      aimPoint.set(
        muzzle.origin.x - Math.cos(sniperYaw) * cosP * 100,
        muzzle.origin.y + Math.sin(sniperPitch) * 100,
        muzzle.origin.z + Math.sin(sniperYaw) * cosP * 100,
      );
      return;
    }
    const ndc = mouseAiming ? pointer : new THREE.Vector2(0, 0);
    aimRay.setFromCamera(ndc, camera);
    const hit = resolveRaycastTargets(aimRay, enemyRoots);
    if (hit && hit.distance >= 6) {
      aimPoint.copy(hit.point);
    } else {
      aimRay.ray.at(120, aimPoint);
    }
  }

  function updateBarrelReadout(enemyRoots: THREE.Object3D[]) {
    if (!player) return;
    const muzzle = player.getMuzzleWorld();
    barrelRay.set(muzzle.origin, muzzle.direction);
    const barrelHit = resolveRaycastTargets(barrelRay, enemyRoots);
    if (barrelHit) {
      barrelHitPoint.copy(barrelHit.point);
      aimDistanceMeters = Math.max(5, Math.round(barrelHit.distance * 3));
      const enemy = findTankByObject(barrelHit.object);
      if (enemy && enemy.faction !== faction) {
        aimTargetName = enemy.name;
        const n = barrelHit.face ? barrelHit.face.normal.clone().transformDirection(barrelHit.object.matrixWorld).normalize() : null;
        const cosAngle = n ? Math.abs(n.dot(barrelRay.ray.direction)) : 0.7;
        if (cosAngle > 0.58) aimPenState = 'green';
        else if (cosAngle > 0.34) aimPenState = 'amber';
        else aimPenState = 'red';
      } else {
        aimTargetName = null;
        aimPenState = 'none';
      }
    } else {
      barrelRay.ray.at(120, barrelHitPoint);
      aimDistanceMeters = 360;
      aimTargetName = null;
      aimPenState = 'none';
    }

    gunProj.copy(barrelHitPoint).project(camera);
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (gunProj.z <= 1) {
      gunScreenX = (gunProj.x * 0.5 + 0.5) * w;
      gunScreenY = (-gunProj.y * 0.5 + 0.5) * h;
    }
  }

  function aimAtWorldPoint(dt: number, actor: TankActor, worldTarget: THREE.Vector3) {
    actor.turret.getWorldPosition(turretPosition);
    const dx = worldTarget.x - turretPosition.x;
    const dz = worldTarget.z - turretPosition.z;
    const horizDist = Math.hypot(dx, dz);
    let yawChange = 0;
    if (horizDist > 0.15) {
      const difference = Math.atan2(dz, -dx) - actor.pose.yaw - actor.turret.rotation.y;
      const shortestTurn = Math.atan2(Math.sin(difference), Math.cos(difference));
      yawChange = Math.abs(shortestTurn) < 0.0001
        ? 0
        : THREE.MathUtils.clamp(shortestTurn, -actor.spec.turretTurnSpeed * dt, actor.spec.turretTurnSpeed * dt);
    }

    const dy = worldTarget.y - (turretPosition.y + 0.08);
    // Compensate for tank hull slope along turret look direction
    const forwardDir = new THREE.Vector3(-Math.cos(actor.pose.yaw + actor.turret.rotation.y), 0, Math.sin(actor.pose.yaw + actor.turret.rotation.y));
    const hullUp = new THREE.Vector3(0, 1, 0).applyQuaternion(actor.root.quaternion);
    const hullSlope = Math.asin(THREE.MathUtils.clamp(forwardDir.dot(hullUp), -0.5, 0.5));
    const desiredPitch = Math.atan2(dy, Math.max(0.5, horizDist)) - hullSlope;
    const currentPitch = -actor.barrel.rotation.z;
    const nextPitch = THREE.MathUtils.damp(currentPitch, desiredPitch, 10, dt);
    return { yawChange, nextPitch };
  }

  function aimFromAngles(dt: number, actor: TankActor, targetYaw: number, targetWorldPitch: number) {
    const difference = targetYaw - actor.pose.yaw - actor.turret.rotation.y;
    const shortestTurn = Math.atan2(Math.sin(difference), Math.cos(difference));
    const yawChange = Math.abs(shortestTurn) < 0.0001
      ? 0
      : THREE.MathUtils.clamp(shortestTurn, -actor.spec.turretTurnSpeed * dt, actor.spec.turretTurnSpeed * dt);

    const forwardDir = new THREE.Vector3(-Math.cos(actor.pose.yaw + actor.turret.rotation.y), 0, Math.sin(actor.pose.yaw + actor.turret.rotation.y));
    const hullUp = new THREE.Vector3(0, 1, 0).applyQuaternion(actor.root.quaternion);
    const hullSlope = Math.asin(THREE.MathUtils.clamp(forwardDir.dot(hullUp), -0.5, 0.5));
    const desiredLocalPitch = THREE.MathUtils.clamp(targetWorldPitch - hullSlope, actor.minPitch, actor.maxPitch);
    const currentPitch = -actor.barrel.rotation.z;
    const nextPitch = THREE.MathUtils.damp(currentPitch, desiredLocalPitch, 12, dt);
    return { yawChange, nextPitch };
  }

  function firePlayer() {
    if (!player || !player.alive || player.reloadLeft > 0 || !isActive() || document.hidden) return false;
    if (domination.getTickets().winner) return false;
    const { origin, direction } = player.getMuzzleWorld();
    player.reloadLeft = player.spec.reloadSeconds;
    fireBloom = 42;
    shots.fire(origin, direction, player.spec.muzzleSpeed, player.id, player.faction, player.spec.damage);
    sound.playFire();
    emitHud();
    return true;
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    camera.aspect = width / height;
    updateFov();
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);

  let previousFrame: number | undefined;
  renderer.setAnimationLoop((now) => {
    if (!player || !isActive() || document.hidden) {
      if (previousFrame !== undefined) stop();
      previousFrame = undefined;
      return;
    }
    const dt = previousFrame === undefined ? 0 : Math.min((now - previousFrame) / 1000, 0.05);
    previousFrame = now;

    const winner = domination.getTickets().winner;
    const enemyRoots = tanks.filter((t) => t.alive && t.faction !== faction).map((t) => t.root);

    if (!winner && dt > 0) {
      // 1. Player tank step
      if (player.alive) {
        evaluateAimPoint(enemyRoots);

        const throttle = engineOn && fuelLevel > 0 ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
        const steer = engineOn && fuelLevel > 0 ? Number(isPressed('KeyA')) - Number(isPressed('KeyD')) : 0;
        const turnTurret = Number(isPressed('ArrowLeft')) - Number(isPressed('ArrowRight'));
        const liftBarrel = Number(isPressed('ArrowUp')) - Number(isPressed('ArrowDown'));
        const useMouse = (sniperMode || mouseAiming) && turnTurret === 0 && liftBarrel === 0;

        if (engineOn && fuelLevel > 0) {
          fuelLevel = Math.max(0, fuelLevel - (0.00025 + Math.abs(throttle) * 0.0009) * dt);
        }

        let yawChange = turnTurret * player.spec.turretTurnSpeed * dt;
        let desiredPitch = -player.barrel.rotation.z + liftBarrel * 0.45 * dt;

        if (useMouse) {
          const aimed = sniperMode
            ? aimFromAngles(dt, player, sniperYaw, sniperPitch)
            : aimAtWorldPoint(dt, player, aimPoint);
          yawChange = aimed.yawChange;
          desiredPitch = aimed.nextPitch;
        }

        const speed = player.step(dt, throttle, steer, yawChange, desiredPitch, battlefield.colliders, tanks);
        showSpeed(speed);
        const moveRatio = engineOn ? Math.max(Math.abs(player.leftSpeed), Math.abs(player.rightSpeed)) / player.spec.drive.topSpeed : 0;
        sound.updateEngine(engineOn ? Math.max(0.05, moveRatio) : 0);

        // Update WoT dispersion circle & barrel screen projection
        const baseDisp = playerTankId === 'tiger1' ? 14 : 18;
        const zoomScale = sniperMode ? (sniperZoom === 8 ? 1.55 : sniperZoom === 4 ? 1.25 : 1.0) : 0.85;
        fireBloom = Math.max(0, fireBloom - 28 * dt);
        const targetDisp = (baseDisp + moveRatio * 34 + Math.abs(steer) * 18 + Math.abs(yawChange / Math.max(0.001, dt)) * 22 + fireBloom) * zoomScale;
        dispersionPx = THREE.MathUtils.damp(dispersionPx, THREE.MathUtils.clamp(targetDisp, 12, 108), 7, dt);

        if (prevReloadLeft > 0 && player.reloadLeft === 0) {
          sound.playReload();
        }
        prevReloadLeft = player.reloadLeft;
      } else {
        if (sniperMode) {
          sniperMode = false;
          updateFov();
          onSniperChange?.(false);
        }
        sound.updateEngine(0);
        showSpeed(0);
        player.step(dt, 0, 0, 0, 0, battlefield.colliders, tanks);
      }

      // 2. AI bots step
      for (const bot of tanks) {
        if (bot.isPlayer) continue;
        const cmd = computeAiCommand(bot, dt, domination.zones, tanks, battlefield.colliders);
        bot.step(dt, cmd.throttle, cmd.steer, cmd.yawChange, cmd.nextPitch, battlefield.colliders, tanks);
        if (cmd.fire && bot.alive && bot.reloadLeft <= 0) {
          const { origin, direction } = bot.getMuzzleWorld();
          bot.reloadLeft = bot.spec.reloadSeconds;
          shots.fire(origin, direction, bot.spec.muzzleSpeed, bot.id, bot.faction, bot.spec.damage);
        }
      }

      // 3. Projectiles & Hit detection
      shots.update(dt, tanks, battlefield.colliders, (hit) => {
        const attacker = tanks.find((t) => t.id === hit.attackerId);
        if (hit.killed) {
          if (attacker) attacker.kills++;
          domination.awardKill(hit.attackerFaction);
          killfeed.unshift({
            id: killSeq++,
            killer: attacker?.name ?? hit.attackerFaction,
            victim: hit.victim.name,
            killerFaction: hit.attackerFaction,
          });
          if (killfeed.length > 4) killfeed.pop();
        }
        if (hit.attackerId === player?.id || hit.victim.id === player?.id) {
          if (hit.killed) sound.playExplosion(0.75);
          else sound.playHit(0.5);
        }
      });

      // 4. Domination capture zones & ticket bleed
      domination.update(
        dt,
        tanks.map((t) => ({ x: t.pose.x, z: t.pose.z, faction: t.faction, alive: t.alive })),
      );
    } else {
      sound.updateEngine(0);
    }

    syncSun();
    battlefield.update(now * 0.001);
    frameCamera(1 - Math.exp(-9 * dt));
    camera.updateMatrixWorld();
    if (player.alive) updateBarrelReadout(enemyRoots);
    renderer.render(scene, camera);

    hudTimer += dt;
    if (hudTimer >= 0.08) {
      hudTimer = 0;
      emitHud();
    }
  });

  async function loadModel(url: string): Promise<GLTF> {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Tank model request failed (${response.status})`);
    const data = await response.arrayBuffer();
    if (controller.signal.aborted) throw new Error('Aborted');
    return new GLTFLoader().parseAsync(data, '');
  }

  async function initMatch() {
    const base = import.meta.env.BASE_URL;
    const [t34Gltf, tigerGltf] = await Promise.all([
      loadModel(`${base}${TANK_SPECS.t34.url}`),
      loadModel(`${base}${TANK_SPECS.tiger1.url}`),
    ]);
    if (controller.signal.aborted) {
      disposeSceneResources(t34Gltf.scene);
      disposeSceneResources(tigerGltf.scene);
      return;
    }

    const templates: Record<TankId, GLTF> = { t34: t34Gltf, tiger1: tigerGltf };

    // Spawn 4 Soviet (T-34) + 4 Germany (Tiger I)
    for (let i = 0; i < 4; i++) {
      const isSovietPlayer = faction === 'soviet' && i === 0;
      const sovietActor = new TankActor(
        `soviet-${i}`,
        isSovietPlayer ? 'Bạn (T-34)' : `T-34 #${i + 1}`,
        TANK_SPECS.t34,
        templates.t34,
        isSovietPlayer,
        i,
      );
      tanks.push(sovietActor);
      scene.add(sovietActor.root);
      if (isSovietPlayer) player = sovietActor;

      const isGermanyPlayer = faction === 'germany' && i === 0;
      const germanyActor = new TankActor(
        `germany-${i}`,
        isGermanyPlayer ? 'Bạn (Tiger I)' : `Tiger I #${i + 1}`,
        TANK_SPECS.tiger1,
        templates.tiger1,
        isGermanyPlayer,
        i,
      );
      tanks.push(germanyActor);
      scene.add(germanyActor.root);
      if (isGermanyPlayer) player = germanyActor;
    }

    resetMatch();
    onStatus('ready');
  }

  void initMatch().catch((error: unknown) => {
    if (controller.signal.aborted) return;
    console.error(error);
    onStatus('model-error');
  });

  return {
    reset: resetMatch,
    aim(x: number, y: number) {
      if (!player || !isActive()) return false;
      pointer.set(x, y);
      mouseAiming = true;
      return true;
    },
    clearAim() {
      mouseAiming = false;
    },
    orbit(dx: number, dy: number) {
      if (!player || !isActive()) return;
      const cdx = THREE.MathUtils.clamp(dx, -90, 90);
      const cdy = THREE.MathUtils.clamp(dy, -90, 90);
      if (sniperMode) {
        const sens = sniperZoom === 8 ? 0.0011 : sniperZoom === 4 ? 0.0019 : 0.003;
        const barrelDir = player.getMuzzleWorld().direction;
        const barrelYaw = Math.atan2(barrelDir.z, -barrelDir.x);
        const nextYaw = sniperYaw - cdx * sens;
        const yawDiff = Math.atan2(Math.sin(nextYaw - barrelYaw), Math.cos(nextYaw - barrelYaw));
        sniperYaw = barrelYaw + THREE.MathUtils.clamp(yawDiff, -0.22, 0.22);
        sniperPitch = THREE.MathUtils.clamp(sniperPitch - cdy * sens, player.minPitch, player.maxPitch);
      } else {
        camYaw -= cdx * 0.0055;
        camPitch = THREE.MathUtils.clamp(camPitch + cdy * 0.0045, -0.55, 0.95);
      }
    },
    zoomStep(dir: number) {
      if (!player || !player.alive || !isActive()) return sniperMode;
      const levels: Array<2 | 4 | 8> = [2, 4, 8];
      if (!sniperMode && dir < 0) {
        sniperMode = true;
        sniperZoom = 2;
        const muzzleDir = player.getMuzzleWorld().direction;
        sniperYaw = Math.atan2(muzzleDir.z, -muzzleDir.x);
        sniperPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(muzzleDir.y, -0.8, 0.8)), player.minPitch, player.maxPitch);
        updateFov();
        frameCamera(1);
        onSniperChange?.(true);
        emitHud();
        return true;
      }
      if (sniperMode) {
        const idx = levels.indexOf(sniperZoom);
        const nextIdx = idx + (dir < 0 ? 1 : -1);
        if (nextIdx < 0) {
          sniperMode = false;
          const dir = player.getMuzzleWorld().direction;
          camYaw = Math.atan2(dir.z, -dir.x);
          const worldPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -0.8, 0.8));
          camPitch = THREE.MathUtils.clamp(-worldPitch + 0.07, -0.55, 0.95);
          mouseAiming = false;
          updateFov();
          frameCamera(1);
          onSniperChange?.(false);
          emitHud();
          return false;
        }
        sniperZoom = levels[Math.min(2, nextIdx)];
        updateFov();
        emitHud();
        return true;
      }
      return false;
    },
    toggleSniper() {
      if (!player || !player.alive || !isActive()) return false;
      sniperMode = !sniperMode;
      if (sniperMode) {
        sniperZoom = 2;
        const dir = player.getMuzzleWorld().direction;
        sniperYaw = Math.atan2(dir.z, -dir.x);
        sniperPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -0.8, 0.8)), player.minPitch, player.maxPitch);
      } else {
        const dir = player.getMuzzleWorld().direction;
        camYaw = Math.atan2(dir.z, -dir.x);
        const worldPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -0.8, 0.8));
        camPitch = THREE.MathUtils.clamp(-worldPitch + 0.07, -0.55, 0.95);
        mouseAiming = false;
      }
      updateFov();
      frameCamera(1);
      renderer.render(scene, camera);
      onSniperChange?.(sniperMode);
      emitHud();
      return sniperMode;
    },
    fire: firePlayer,
    toggleEngine() {
      engineOn = !engineOn;
      if (!engineOn) sound.updateEngine(0);
      emitHud();
      return engineOn;
    },
    toggleLights() {
      lightsOn = !lightsOn;
      emitHud();
      return lightsOn;
    },
    toggleLocks() {
      locksOn = !locksOn;
      emitHud();
      return locksOn;
    },
    dispose() {
      controller.abort();
      observer.disconnect();
      renderer.setAnimationLoop(null);
      for (const t of tanks) t.mixer.stopAllAction();
      battlefield.dispose();
      domination.dispose();
      shots.dispose();
      sound.dispose();
      sun.shadow.dispose();
      disposeSceneResources(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
