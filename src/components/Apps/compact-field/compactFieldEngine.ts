import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { computeAiCommand, resetAiState } from './aiController';
import { createDominationSystem, type DominationSnapshot } from './domination';
import { createRangeShots } from './rangeShots';
import { createTankSound } from './sound';
import { TANK_SPECS, TankActor, type ArmorZone, type TankId } from './tankActor';
import { createTankWrecks } from './tankWrecks';
import { buildBattlefield } from './terrain';
import { getTerrainHeight, type Faction, type ObstacleCollider } from './worldMap';

export type { TankId } from './tankActor';
export type { Faction } from './worldMap';

export type ViewMode = '3p' | '1p';
export type WeaponSlot = 'cannon' | 'coax';
export type MapMode = 'domination' | 'debug';
export type DebugEnemyMode = 'idle' | 'patrol' | 'ai';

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

export interface ScoreboardEntry {
  id: string;
  name: string;
  faction: Faction;
  isPlayer: boolean;
  alive: boolean;
  kills: number;
  deaths: number;
  assists: number;
  ping: number;
}

export interface DamagePopup {
  id: number;
  x: number;
  y: number;
  amount: number;
  zone: ArmorZone;
  killed: boolean;
}

export type PenState = 'none' | 'green' | 'amber' | 'red';

export interface AimHudState {
  viewMode: ViewMode;
  zoomed: boolean;
  zoom: 2 | 4 | 8;
  gunX: number;
  gunY: number;
  barrelAligned: boolean;
  distanceMeters: number;
  penState: PenState;
  targetName: string | null;
  barrelElevationDeg: number;
  activeWeapon: WeaponSlot;
  coaxHeat: number;
  coaxOverheated: boolean;
  hitSeq: number;
  hitKilled: boolean;
  hitTargetName: string | null;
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
    turretYaw: number;
    camYaw: number;
    speedKmh: number;
    fuel: number;
    engineOn: boolean;
    lightsOn: boolean;
    locksOn: boolean;
    engineDamaged: boolean;
    tracked: boolean;
    leftTrackDamaged: boolean;
    rightTrackDamaged: boolean;
    repairing: boolean;
    repairProgress: number;
    repairRemaining: number;
    repairLabel: string;
  };
  units: MinimapUnit[];
  killfeed: KillfeedEntry[];
  scoreboard: ScoreboardEntry[];
  damagePopups: DamagePopup[];
}

interface FieldOptions {
  viewport: HTMLDivElement;
  faction: Faction;
  mapMode?: MapMode;
  isActive: () => boolean;
  isPressed: (key: string) => boolean;
  clearInput: () => void;
  onStatus: (status: 'ready' | 'model-error' | 'webgl-error') => void;
  onViewChange?: (viewMode: ViewMode, zoomed: boolean) => void;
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
  mapMode = 'domination',
  isActive,
  isPressed,
  clearInput,
  onStatus,
  onViewChange,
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  viewport.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cbd1cf');
  scene.fog = new THREE.FogExp2('#cbd1cf', 0.0044);
  scene.add(new THREE.HemisphereLight('#e9eeed', '#4c533c', 1.9));

  const sun = new THREE.DirectionalLight('#f4f2e8', 1.95);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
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
  const wrecks = createTankWrecks(scene);
  const playerTankId: TankId = faction === 'soviet' ? 't34' : 'tiger1';
  const sound = createTankSound(playerTankId);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.08, 520);
  const targetCamPos = new THREE.Vector3();
  const pivotPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const lookDirVec = new THREE.Vector3();
  const aimRay = new THREE.Raycaster();
  const barrelRay = new THREE.Raycaster();
  const aimPoint = new THREE.Vector3();
  const barrelHitPoint = new THREE.Vector3();
  const gunProj = new THREE.Vector3();
  const turretPosition = new THREE.Vector3();
  const centerNdc = new THREE.Vector2(0, 0);

  const camDistance3p = 5.0;
  let targetAimYaw = faction === 'soviet' ? Math.PI : 0;
  let targetAimPitch = -0.04;
  let aimYaw = targetAimYaw;
  let aimPitch = targetAimPitch;
  let viewMode: ViewMode = '3p';
  let zoomed = false;
  let zoomLevel: 2 | 4 | 8 = 2;

  const fpvUp = new THREE.Vector3(0, 1, 0);
  const hullUpVec = new THREE.Vector3(0, 1, 0);
  const worldUpVec = new THREE.Vector3(0, 1, 0);
  const rightVec = new THREE.Vector3();
  const upOffsetVec = new THREE.Vector3();
  const rayHitPoint = new THREE.Vector3();

  let activeWeapon: WeaponSlot = 'cannon';
  let fireHeld = false;
  let coaxCooldown = 0;
  let coaxHeat = 0;
  let coaxOverheated = false;

  let recoilShake = 0;
  let recoilPitchKick = 0;

  let aimDistanceMeters = 120;
  let aimPenState: PenState = 'none';
  let aimTargetName: string | null = null;
  let gunScreenX = 0;
  let gunScreenY = 0;
  let barrelAligned = true;
  let barrelElevationDeg = 0;

  let hitSeq = 0;
  let hitKilled = false;
  let hitTargetName: string | null = null;

  let currentSpeedKmh = 0;
  let fuelLevel = 0.88;
  let engineOn = true;
  let lightsOn = false;
  let locksOn = false;
  let repairTotal = 0;
  let repairRemaining = 0;
  let repairLabel = '';
  let debugEnemyMode: DebugEnemyMode = mapMode === 'debug' ? 'idle' : 'ai';
  let debugElapsed = 0;
  let hudTimer = 0;
  let killSeq = 1;
  const killfeed: KillfeedEntry[] = [];
  const activePopups: Array<{ id: number; worldPos: THREE.Vector3; amount: number; zone: ArmorZone; killed: boolean; age: number }> = [];
  let popupSeq = 1;
  const tmpPopupProj = new THREE.Vector3();

  const tanks: TankActor[] = [];
  let player: TankActor | undefined;
  let prevReloadLeft = 0;

  function updateFov() {
    if (zoomed) {
      camera.fov = zoomLevel === 8 ? 7 : zoomLevel === 4 ? 12 : 22;
    } else if (viewMode === '1p') {
      camera.fov = camera.aspect < 0.85 ? 58 : 48;
    } else {
      camera.fov = camera.aspect < 0.85 ? 52 : 42;
    }
    camera.updateProjectionMatrix();
  }

  function getLookDir(out: THREE.Vector3): THREE.Vector3 {
    const effectivePitch = THREE.MathUtils.clamp(aimPitch + recoilPitchKick, -0.45, 0.65);
    const cosP = Math.cos(effectivePitch);
    return out
      .set(-Math.cos(aimYaw) * cosP, Math.sin(effectivePitch), Math.sin(aimYaw) * cosP)
      .normalize();
  }

  function frameCamera(blend: number, dt: number) {
    if (!player) return;

    player.root.visible = player.alive;
    player.barrel.visible = true;

    getLookDir(lookDirVec);
    const shakeX = recoilShake > 0.001 ? Math.sin(performance.now() * 0.09) * recoilShake * 0.016 : 0;
    const shakeY = recoilShake > 0.001 ? Math.cos(performance.now() * 0.12) * recoilShake * 0.018 : 0;

    if (player.alive && zoomed) {
      // Hide local player geometry so gunner optics never clip turret/mantlet polygons
      player.root.visible = false;
      player.turret.getWorldPosition(turretPosition);
      camera.up.copy(worldUpVec);
      camera.position.set(turretPosition.x, turretPosition.y + 0.42 + shakeY, turretPosition.z);
      lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
      camera.lookAt(lookTarget);
      return;
    }

    if (player.alive && viewMode === '1p') {
      // Hides main cannon barrel in 1P when Coaxial LMG [2] is active, matching Delta Force
      player.barrel.visible = activeWeapon === 'cannon';
      player.turret.getWorldPosition(turretPosition);

      // Smoothly tilt FPV camera up-vector with hull slope like Delta Force (5:22), keeping foreground barrel steady
      hullUpVec.copy(worldUpVec).applyQuaternion(player.root.quaternion).normalize();
      const upBlend = dt > 0 ? 1 - Math.exp(-10 * dt) : 1;
      fpvUp.lerp(hullUpVec, upBlend).normalize();

      rightVec.crossVectors(lookDirVec, fpvUp).normalize();
      upOffsetVec.crossVectors(rightVec, lookDirVec).normalize();

      // Offset up and slightly left (-right) and back from turret pivot so 3D barrel sits in lower-right foreground
      targetCamPos
        .copy(turretPosition)
        .addScaledVector(upOffsetVec, 0.36 + shakeY)
        .addScaledVector(rightVec, -0.24 + shakeX)
        .addScaledVector(lookDirVec, -0.18);

      const posBlend = dt > 0 ? 1 - Math.exp(-26 * dt) : 1;
      camera.position.lerp(targetCamPos, posBlend);
      camera.up.copy(fpvUp);
      lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
      camera.lookAt(lookTarget);
      return;
    }

    // 3rd-person orbit camera centered on aim ray above tank
    camera.up.copy(worldUpVec);
    fpvUp.copy(worldUpVec);
    const py = getTerrainHeight(player.pose.x, player.pose.z);
    pivotPos.set(player.pose.x, py + 1.05, player.pose.z);
    targetCamPos.copy(pivotPos).addScaledVector(lookDirVec, -camDistance3p);
    targetCamPos.x += shakeX;
    targetCamPos.y += shakeY;
    const minCamY = getTerrainHeight(targetCamPos.x, targetCamPos.z) + 0.55;
    if (targetCamPos.y < minCamY) targetCamPos.y = minCamY;

    camera.position.lerp(targetCamPos, blend);
    lookTarget.copy(camera.position).addScaledVector(lookDirVec, 100);
    camera.lookAt(lookTarget);
  }

  function syncSun() {
    if (!player) return;
    const py = getTerrainHeight(player.pose.x, player.pose.z);
    sun.target.position.set(player.pose.x, py, player.pose.z);
    sun.position.set(player.pose.x - 16, py + 28, player.pose.z + 12);
  }

  function stop() {
    clearInput();
    fireHeld = false;
    sound.setCoaxFiring(false);
    sound.updateTurret(0);
    if (player) {
      player.leftSpeed = player.rightSpeed = 0;
    }
    sound.updateEngine(0);
    currentSpeedKmh = 0;
  }

  function emitHud() {
    if (!player || !onMatchUpdate) return;
    onMatchUpdate({
      domination: domination.snapshot(),
      aim: {
        viewMode,
        zoomed,
        zoom: zoomLevel,
        gunX: gunScreenX,
        gunY: gunScreenY,
        barrelAligned,
        distanceMeters: aimDistanceMeters,
        penState: aimPenState,
        targetName: aimTargetName,
        barrelElevationDeg,
        activeWeapon,
        coaxHeat,
        coaxOverheated,
        hitSeq,
        hitKilled,
        hitTargetName,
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
        turretYaw: player.getTurretWorldYaw(),
        camYaw: aimYaw,
        speedKmh: currentSpeedKmh,
        fuel: fuelLevel,
        engineOn,
        lightsOn,
        locksOn,
        engineDamaged: player.engineDamaged,
        tracked: player.tracked,
        leftTrackDamaged: player.leftTrackDamaged,
        rightTrackDamaged: player.rightTrackDamaged,
        repairing: repairTotal > 0,
        repairProgress: repairTotal > 0 ? Math.max(0, Math.min(1, 1 - repairRemaining / repairTotal)) : 0,
        repairRemaining,
        repairLabel,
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
      scoreboard: tanks.map((t, idx) => ({
        id: t.id,
        name: t.name,
        faction: t.faction,
        isPlayer: t.isPlayer,
        alive: t.alive,
        kills: t.kills,
        deaths: t.deaths,
        assists: t.assists,
        ping: t.isPlayer ? 18 : 24 + ((idx * 13) % 35),
      })),
      damagePopups: activePopups.flatMap((p) => {
        tmpPopupProj.copy(p.worldPos).project(camera);
        if (tmpPopupProj.z > 1) return [];
        const x = (tmpPopupProj.x * 0.5 + 0.5) * 100;
        const y = (-tmpPopupProj.y * 0.5 + 0.5) * 100;
        if (x < -10 || x > 110 || y < -10 || y > 110) return [];
        return [{ id: p.id, x, y, amount: p.amount, zone: p.zone, killed: p.killed }];
      }),
    });
  }

  function resetMatch() {
    if (!player) return;
    stop();
    shots.reset();
    wrecks.reset();
    domination.reset();
    battlefield.resetTrees();
    resetAiState();
    killfeed.length = 0;
    activePopups.length = 0;
    for (const t of tanks) {
      t.kills = 0;
      t.deaths = 0;
      t.assists = 0;
      t.spawn();
    }
    targetAimYaw = mapMode === 'debug' || faction === 'soviet' ? Math.PI : 0;
    targetAimPitch = -0.04;
    aimYaw = targetAimYaw;
    aimPitch = targetAimPitch;
    fpvUp.copy(worldUpVec);
    viewMode = '3p';
    zoomed = false;
    zoomLevel = 2;
    activeWeapon = 'cannon';
    coaxCooldown = 0;
    coaxHeat = 0;
    coaxOverheated = false;
    recoilShake = 0;
    recoilPitchKick = 0;
    hitSeq = 0;
    hitKilled = false;
    hitTargetName = null;
    fuelLevel = 0.88;
    engineOn = true;
    lightsOn = false;
    locksOn = false;
    repairTotal = 0;
    repairRemaining = 0;
    repairLabel = '';
    updateFov();
    onViewChange?.(viewMode, zoomed);
    prevReloadLeft = 0;
    syncSun();
    frameCamera(1, 0);
    emitHud();
    renderer.render(scene, camera);
  }

  function raymarchTerrain(ray: THREE.Ray, maxDist: number): number | null {
    let prevT = 0;
    let prevH = ray.origin.y - getTerrainHeight(ray.origin.x, ray.origin.z);
    const step = 3.0;
    for (let t = step; t <= maxDist; t += step) {
      const x = ray.origin.x + ray.direction.x * t;
      const y = ray.origin.y + ray.direction.y * t;
      const z = ray.origin.z + ray.direction.z * t;
      const h = y - getTerrainHeight(x, z);
      if (h <= 0 && prevH >= 0) {
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 4; i++) {
          const mid = (lo + hi) * 0.5;
          const mx = ray.origin.x + ray.direction.x * mid;
          const my = ray.origin.y + ray.direction.y * mid;
          const mz = ray.origin.z + ray.direction.z * mid;
          if (my - getTerrainHeight(mx, mz) <= 0) hi = mid;
          else lo = mid;
        }
        return (lo + hi) * 0.5;
      }
      prevT = t;
      prevH = h;
    }
    return null;
  }

  function resolveRaycastTargets(raycaster: THREE.Raycaster, enemyRoots: THREE.Object3D[]) {
    raycaster.camera = camera;
    const enemyHits = enemyRoots.length > 0 ? raycaster.intersectObjects(enemyRoots, true) : [];
    const enemyHit = enemyHits.length > 0 ? enemyHits[0] : null;
    const maxTerrainDist = enemyHit ? Math.min(240, enemyHit.distance) : 240;
    const terrainDist = raymarchTerrain(raycaster.ray, maxTerrainDist);

    if (enemyHit && (terrainDist === null || enemyHit.distance <= terrainDist)) {
      return {
        distance: enemyHit.distance,
        point: enemyHit.point,
        object: enemyHit.object,
        face: enemyHit.face ?? null,
        isEnemy: true,
      };
    }
    if (terrainDist !== null) {
      raycaster.ray.at(terrainDist, rayHitPoint);
      return {
        distance: terrainDist,
        point: rayHitPoint,
        object: battlefield.terrainMesh,
        face: null,
        isEnemy: false,
      };
    }
    return null;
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
    aimRay.setFromCamera(centerNdc, camera);
    const hit = resolveRaycastTargets(aimRay, enemyRoots);
    const minDist = viewMode === '1p' && !zoomed ? 18 : 5;
    if (hit && (hit.isEnemy ? hit.distance >= 4 : hit.distance >= minDist)) {
      aimPoint.copy(hit.point);
    } else {
      aimRay.ray.at(160, aimPoint);
    }
  }

  function updateBarrelReadout(enemyRoots: THREE.Object3D[]) {
    if (!player) return;
    const muzzle = player.getMuzzleWorld();
    barrelElevationDeg = Math.round(player.getBarrelElevationDeg());
    barrelRay.set(muzzle.origin, muzzle.direction);
    const barrelHit = resolveRaycastTargets(barrelRay, enemyRoots);

    if (barrelHit) {
      barrelHitPoint.copy(barrelHit.point);
      aimDistanceMeters = Math.max(5, Math.round(barrelHit.distance * 3));
      const enemy = findTankByObject(barrelHit.object);
      if (enemy && enemy.faction !== faction) {
        aimTargetName = enemy.name;
        const n = barrelHit.face
          ? barrelHit.face.normal.clone().transformDirection(barrelHit.object.matrixWorld).normalize()
          : null;
        const cosAngle = n ? Math.abs(n.dot(barrelRay.ray.direction)) : 0.7;
        if (cosAngle > 0.58) aimPenState = 'green';
        else if (cosAngle > 0.34) aimPenState = 'amber';
        else aimPenState = 'red';
      } else {
        aimTargetName = null;
        aimPenState = 'none';
      }
    } else {
      barrelRay.ray.at(160, barrelHitPoint);
      aimDistanceMeters = 480;
      aimTargetName = null;
      aimPenState = 'none';
    }

    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    gunProj.copy(barrelHitPoint).project(camera);
    if (gunProj.z <= 1) {
      gunScreenX = (gunProj.x * 0.5 + 0.5) * w;
      gunScreenY = (-gunProj.y * 0.5 + 0.5) * h;
      const dx = gunScreenX - w * 0.5;
      const dy = gunScreenY - h * 0.5;
      barrelAligned = dx * dx + dy * dy <= 11 * 11;
    } else {
      gunScreenX = w * 0.5;
      gunScreenY = h * 0.5;
      barrelAligned = false;
    }
  }

  function fireCannon(): boolean {
    if (!player || !player.alive || player.reloadLeft > 0 || !isActive() || document.hidden) return false;
    if (domination.getTickets().winner) return false;

    const { origin, direction } = player.getMuzzleWorld();
    player.reloadLeft = player.spec.reloadSeconds;
    player.triggerRecoil(1);
    recoilShake = 1.0;
    recoilPitchKick = 0.016;

    shots.fire(origin, direction, player.spec.muzzleSpeed, player.id, player.faction, player.spec.damage, false);
    sound.playFire();
    emitHud();
    return true;
  }

  function fireCoax(): boolean {
    if (!player || !player.alive || coaxOverheated || coaxCooldown > 0 || !isActive() || document.hidden) {
      return false;
    }
    if (domination.getTickets().winner) return false;

    const { origin, direction } = player.getMuzzleWorld();
    const spread = 0.0055;
    const shotDir = direction
      .clone()
      .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
      .normalize();

    coaxCooldown = 0.095;
    coaxHeat = Math.min(1, coaxHeat + 0.042);
    if (coaxHeat >= 1) coaxOverheated = true;
    recoilShake = Math.max(recoilShake, 0.12);

    shots.fire(origin, shotDir, 138, player.id, player.faction, 0, true);
    sound.setCoaxFiring(true);
    return true;
  }

  function firePlayer() {
    if (activeWeapon === 'coax') return fireCoax();
    return fireCannon();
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

  const wreckCollidersOut: ObstacleCollider[] = [];
  const queryCollidersWithWrecks = (
    x: number,
    z: number,
    radius: number,
    out: ObstacleCollider[] = wreckCollidersOut,
  ): ObstacleCollider[] => {
    const list = battlefield.queryColliders(x, z, radius, out);
    wrecks.appendNearby(x, z, radius, list);
    return list;
  };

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
      coaxCooldown = Math.max(0, coaxCooldown - dt);
      coaxHeat = Math.max(0, coaxHeat - dt * (coaxOverheated ? 0.24 : 0.28));
      if (coaxOverheated && coaxHeat <= 0.25) coaxOverheated = false;

      recoilShake = Math.max(0, recoilShake - dt * 5.2);
      recoilPitchKick = THREE.MathUtils.damp(recoilPitchKick, 0, 12, dt);

      // Sub-frame mouse smoothing eliminates polling-rate stutter in FPV & Zoom
      const aimFactor = 1 - Math.exp(-38 * dt);
      const yawDelta = Math.atan2(Math.sin(targetAimYaw - aimYaw), Math.cos(targetAimYaw - aimYaw));
      aimYaw = Math.atan2(Math.sin(aimYaw + yawDelta * aimFactor), Math.cos(aimYaw + yawDelta * aimFactor));
      aimPitch = THREE.MathUtils.lerp(aimPitch, targetAimPitch, aimFactor);

      // 1. Player tank drive + 2-axis stabilized turret aim
      if (player.alive) {
        if (repairTotal > 0) {
          repairRemaining = Math.max(0, repairRemaining - dt);
          if (repairRemaining === 0) {
            player.engineDamaged = false;
            player.leftTrackDamaged = false;
            player.rightTrackDamaged = false;
            if (player.hp < player.spec.maxHp) {
              player.hp = Math.min(player.spec.maxHp, player.hp + Math.round(player.spec.maxHp * 0.25));
            }
            repairTotal = 0;
            repairLabel = '';
          }
        }

        const canDrive = engineOn && fuelLevel > 0 && repairTotal === 0;
        const throttle = canDrive ? Number(isPressed('KeyW')) - Number(isPressed('KeyS')) : 0;
        const steer = canDrive ? Number(isPressed('KeyA')) - Number(isPressed('KeyD')) : 0;

        if (engineOn && fuelLevel > 0) {
          fuelLevel = Math.max(0, fuelLevel - (0.00025 + Math.abs(throttle) * 0.0009) * dt);
        }

        const prevHullYaw = player.pose.yaw;
        const speed = player.step(dt, throttle, steer, 0, -player.barrel.rotation.z, battlefield.queryColliders, tanks);
        const hullDeltaYaw = player.pose.yaw - prevHullYaw;

        if (locksOn) {
          targetAimYaw += hullDeltaYaw;
          aimYaw += hullDeltaYaw;
        }

        // Frame camera with fresh hull position, then raycast center aim -> stabilize turret immediately
        frameCamera(1 - Math.exp(-16 * dt), dt);
        camera.updateMatrixWorld();
        evaluateAimPoint(enemyRoots);
        const prevTurretYaw = player.turret.rotation.y;
        player.aimTurretAtWorldPoint(dt, aimPoint);
        const turretTurnRatio = dt > 0
          ? Math.min(1, Math.abs(player.turret.rotation.y - prevTurretYaw) / (player.spec.turretTurnSpeed * dt + 1e-5))
          : 0;
        sound.updateTurret(turretTurnRatio);

        if (fireHeld && activeWeapon === 'coax') {
          if (!fireCoax() && coaxOverheated) {
            sound.setCoaxFiring(false);
          }
        } else {
          sound.setCoaxFiring(false);
        }

        currentSpeedKmh = speed * 3.6 * 3;
        const moveRatio = engineOn
          ? Math.max(Math.abs(player.leftSpeed), Math.abs(player.rightSpeed)) / player.spec.drive.topSpeed
          : 0;
        sound.updateEngine(engineOn ? Math.max(0.05, moveRatio) : 0);

        if (prevReloadLeft > 0 && player.reloadLeft === 0) {
          sound.playReload();
        }
        prevReloadLeft = player.reloadLeft;
      } else {
        repairTotal = 0;
        repairRemaining = 0;
        repairLabel = '';
        if (zoomed || viewMode === '1p') {
          zoomed = false;
          viewMode = '3p';
          updateFov();
          onViewChange?.(viewMode, zoomed);
        }
        fireHeld = false;
        sound.setCoaxFiring(false);
        sound.updateTurret(0);
        sound.updateEngine(0);
        currentSpeedKmh = 0;
        player.step(dt, 0, 0, 0, 0, battlefield.queryColliders, tanks);
        frameCamera(1 - Math.exp(-8 * dt), dt);
        camera.updateMatrixWorld();
      }

      // 2. AI bots step (configurable in debug mode)
      if (mapMode === 'debug') debugElapsed += dt;
      for (let botIdx = 0; botIdx < tanks.length; botIdx++) {
        const bot = tanks[botIdx];
        if (bot.isPlayer) continue;
        if (mapMode === 'debug' && debugEnemyMode === 'idle') {
          bot.step(dt, 0, 0, 0, 0, battlefield.queryColliders, tanks);
          continue;
        }
        if (mapMode === 'debug' && debugEnemyMode === 'patrol') {
          const steerPatrol = Math.sin(debugElapsed * 0.55 + botIdx * 1.4) * 0.45;
          bot.step(dt, 0.55, steerPatrol, 0, 0, battlefield.queryColliders, tanks);
          continue;
        }
        const cmd = computeAiCommand(bot, dt, domination.zones, tanks, queryCollidersWithWrecks);
        bot.step(dt, cmd.throttle, cmd.steer, cmd.yawChange, cmd.nextPitch, battlefield.queryColliders, tanks);
        if (cmd.fire && bot.alive && bot.reloadLeft <= 0) {
          const { origin, direction } = bot.getMuzzleWorld();
          bot.reloadLeft = bot.spec.reloadSeconds;
          bot.triggerRecoil(0.9);
          shots.fire(origin, direction, bot.spec.muzzleSpeed, bot.id, bot.faction, bot.spec.damage, false);
          sound.playFire(bot.spec.id, origin.distanceTo(camera.position));
        }
      }

      // 2b. Wreck hull collisions (blocking + pushable heavy wrecks)
      wrecks.resolveTankCollisions(tanks, dt, battlefield.queryColliders);

      // 3. Projectiles & Hit detection
      shots.update(
        dt,
        tanks,
        queryCollidersWithWrecks,
        (hit) => {
          const attacker = tanks.find((t) => t.id === hit.attackerId);
          if (hit.killed) {
            if (attacker) attacker.kills++;
            hit.victim.deaths++;
            wrecks.spawn(hit.victim);
            domination.awardKill(hit.attackerFaction);
            killfeed.unshift({
              id: killSeq++,
              killer: attacker?.name ?? hit.attackerFaction,
              victim: hit.victim.name,
              killerFaction: hit.attackerFaction,
            });
            if (killfeed.length > 4) killfeed.pop();
          }
          const involvedPlayer = hit.attackerId === player?.id || hit.victim.id === player?.id;
          const soundDist = involvedPlayer ? 0 : hit.impactPoint.distanceTo(camera.position);
          if (hit.attackerId === player?.id) {
            hitSeq++;
            hitKilled = hit.killed;
            hitTargetName = hit.victim.name;
            if (!hit.isTracer && hit.damage > 0) {
              activePopups.push({
                id: popupSeq++,
                worldPos: hit.impactPoint.clone().add(new THREE.Vector3(0, 0.9, 0)),
                amount: hit.damage,
                zone: hit.zone,
                killed: hit.killed,
                age: 0,
              });
              if (activePopups.length > 8) activePopups.shift();
            }
          }
          if (hit.killed) {
            sound.playExplosion(involvedPlayer ? 0.8 : 0.72, soundDist);
          } else {
            const hitVol = hit.isTracer
              ? (hit.victim.id === player?.id ? 0.34 : 0.26)
              : (hit.victim.id === player?.id ? 0.6 : 0.5);
            sound.playHit(hitVol, hit.isTracer, soundDist);
          }
        },
        (pos, isTracer) => {
          if (!isTracer) {
            sound.playGroundExplosion(pos.distanceTo(camera.position));
          }
        },
        battlefield.testSoftObstacleSegment,
      );

      // 4. Domination capture zones & ticket bleed (paused in debug mode)
      if (mapMode !== 'debug') {
        domination.update(
          dt,
          tanks.map((t) => ({ x: t.pose.x, z: t.pose.z, faction: t.faction, alive: t.alive })),
        );
      }
    } else {
      sound.setCoaxFiring(false);
      sound.updateTurret(0);
      sound.updateEngine(0);
      frameCamera(1, 0);
      camera.updateMatrixWorld();
    }

    syncSun();
    wrecks.update(dt);
    for (let i = activePopups.length - 1; i >= 0; i--) {
      const p = activePopups[i];
      p.age += dt;
      p.worldPos.y += dt * 1.1;
      if (p.age >= 1.05) {
        activePopups.splice(i, 1);
      }
    }
    battlefield.update(now * 0.001, dt, tanks, camera.position, zoomed);
    if (player.alive) updateBarrelReadout(enemyRoots);
    renderer.render(scene, camera);

    hudTimer += dt;
    if (hudTimer >= 0.05) {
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
    wrecks.setTemplates(t34Gltf, tigerGltf);

    if (mapMode === 'debug') {
      const playerSpec = faction === 'soviet' ? TANK_SPECS.t34 : TANK_SPECS.tiger1;
      const enemyFaction: Faction = faction === 'soviet' ? 'germany' : 'soviet';
      const enemySpec = enemyFaction === 'soviet' ? TANK_SPECS.t34 : TANK_SPECS.tiger1;

      const playerActor = new TankActor(
        `${faction}-debug-player`,
        `Bạn (${playerSpec.label})`,
        playerSpec,
        templates[playerSpec.id],
        true,
        0,
      );
      playerActor.setCustomSpawn(-14, -10, Math.PI);
      tanks.push(playerActor);
      scene.add(playerActor.root);
      player = playerActor;

      const targets: ReadonlyArray<{ id: string; label: string; x: number; z: number; yaw: number; spec: typeof enemySpec }> = [
        { id: 'debug-target-front', label: `${enemySpec.label} (Front)`, x: 12, z: -10, yaw: 0, spec: enemySpec },
        { id: 'debug-target-side', label: `${enemySpec.label} (Side)`, x: 18, z: -2, yaw: -Math.PI / 2, spec: enemySpec },
        { id: 'debug-target-rear', label: `${enemySpec.label} (Rear)`, x: 18, z: -18, yaw: Math.PI, spec: enemySpec },
        { id: 'debug-ally-static', label: `${playerSpec.label} (Ally)`, x: -20, z: -18, yaw: Math.PI, spec: playerSpec },
      ];
      targets.forEach((target, idx) => {
        const actor = new TankActor(
          target.id,
          target.label,
          target.spec,
          templates[target.spec.id],
          false,
          idx,
        );
        actor.setCustomSpawn(target.x, target.z, target.yaw);
        tanks.push(actor);
        scene.add(actor.root);
      });
    } else {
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
    orbit(dx: number, dy: number) {
      if (!player || !isActive()) return;
      const cdx = THREE.MathUtils.clamp(dx, -90, 90);
      const cdy = THREE.MathUtils.clamp(dy, -90, 90);
      const sens = zoomed
        ? (zoomLevel === 8 ? 0.00095 : zoomLevel === 4 ? 0.0016 : 0.0026)
        : (viewMode === '1p' ? 0.0036 : 0.0044);
      targetAimYaw = Math.atan2(Math.sin(targetAimYaw - cdx * sens), Math.cos(targetAimYaw - cdx * sens));
      targetAimPitch = THREE.MathUtils.clamp(targetAimPitch - cdy * sens, -0.36, 0.58);
    },
    togglePerspective() {
      if (!player || !player.alive || !isActive()) return viewMode;
      viewMode = viewMode === '3p' ? '1p' : '3p';
      if (zoomed) zoomed = false;
      updateFov();
      frameCamera(1, 0);
      renderer.render(scene, camera);
      onViewChange?.(viewMode, zoomed);
      emitHud();
      return viewMode;
    },
    toggleZoom() {
      if (!player || !player.alive || !isActive()) return zoomed;
      zoomed = !zoomed;
      updateFov();
      frameCamera(1, 0);
      renderer.render(scene, camera);
      onViewChange?.(viewMode, zoomed);
      emitHud();
      return zoomed;
    },
    zoomStep(dir: number) {
      if (!player || !player.alive || !isActive()) return zoomed;
      const levels: Array<2 | 4 | 8> = [2, 4, 8];
      if (!zoomed && dir < 0) {
        zoomed = true;
        zoomLevel = 2;
        updateFov();
        frameCamera(1, 0);
        onViewChange?.(viewMode, zoomed);
        emitHud();
        return true;
      }
      if (zoomed) {
        const idx = levels.indexOf(zoomLevel);
        const nextIdx = idx + (dir < 0 ? 1 : -1);
        if (nextIdx < 0) {
          zoomed = false;
          updateFov();
          frameCamera(1, 0);
          onViewChange?.(viewMode, zoomed);
          emitHud();
          return false;
        }
        zoomLevel = levels[Math.min(2, nextIdx)];
        updateFov();
        emitHud();
        return true;
      }
      return false;
    },
    setWeapon(slot: WeaponSlot) {
      if (!player || !isActive() || activeWeapon === slot) return;
      activeWeapon = slot;
      if (slot !== 'coax') sound.setCoaxFiring(false);
      emitHud();
    },
    toggleRepair() {
      if (!player || !player.alive || !isActive()) return;
      if (repairTotal > 0) {
        repairTotal = 0;
        repairRemaining = 0;
        repairLabel = '';
        emitHud();
        return;
      }
      let duration = 0;
      const parts: string[] = [];
      if (player.engineDamaged) {
        duration += 8.0;
        parts.push('Động cơ');
      }
      if (player.leftTrackDamaged) {
        duration += 3.5;
        parts.push('Xích trái');
      }
      if (player.rightTrackDamaged) {
        duration += 3.5;
        parts.push('Xích phải');
      }
      if (duration === 0 && player.hp < player.spec.maxHp) {
        duration = 4.0;
        parts.push('Thân xe');
      }
      if (duration <= 0) return;
      repairTotal = duration;
      repairRemaining = duration;
      repairLabel = parts.join(' + ');
      emitHud();
    },
    debugDamagePlayer(kind: 'hp' | 'engine' | 'leftTrack' | 'rightTrack' | 'kill') {
      if (!player || !player.alive) return;
      if (kind === 'hp') {
        player.applyDamage(100, 'side');
      } else if (kind === 'engine') {
        player.applyDamage(20, 'engine');
      } else if (kind === 'leftTrack') {
        player.applyDamage(20, 'tracks', 'left');
      } else if (kind === 'rightTrack') {
        player.applyDamage(20, 'tracks', 'right');
      } else if (kind === 'kill') {
        const killed = player.applyDamage(player.hp + 999, 'side');
        if (killed) wrecks.spawn(player);
      }
      emitHud();
    },
    debugFullRestorePlayer() {
      if (!player) return;
      if (!player.alive) player.spawn();
      player.hp = player.spec.maxHp;
      player.engineDamaged = false;
      player.leftTrackDamaged = false;
      player.rightTrackDamaged = false;
      repairTotal = 0;
      repairRemaining = 0;
      repairLabel = '';
      emitHud();
    },
    debugSetEnemyMode(mode: DebugEnemyMode) {
      debugEnemyMode = mode;
    },
    debugRespawnEnemies() {
      wrecks.reset();
      for (const t of tanks) {
        if (!t.isPlayer) t.spawn();
      }
      emitHud();
    },
    debugResetTrees() {
      battlefield.resetTrees();
    },
    debugClearWrecks() {
      wrecks.reset();
    },
    setFireHeld(held: boolean) {
      fireHeld = held;
      if (!held) {
        sound.setCoaxFiring(false);
        return;
      }
      if (activeWeapon === 'cannon') {
        fireCannon();
      } else if (activeWeapon === 'coax') {
        fireCoax();
      }
    },
    fire: firePlayer,
    toggleEngine() {
      engineOn = !engineOn;
      if (engineOn) {
        sound.playEngineStart();
      } else {
        sound.updateEngine(0);
        sound.playEngineStop();
      }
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
      wrecks.dispose();
      sound.dispose();
      sun.shadow.dispose();
      disposeSceneResources(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
