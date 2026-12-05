import * as THREE from 'three';
import { CAPTURE_ZONES, getTerrainHeight, type CaptureId, type Faction } from './worldMap';

export const DOMINATION_SCORE_LIMIT = 5000;
// Two held points reach the target in about 18.5 minutes; three take about 12.3.
export const POINTS_PER_ZONE_PER_SECOND = 2.25;
const SCORE_EPSILON = 1e-7;

export type ZoneOwner = 'neutral' | Faction;

export interface ZoneState {
  id: CaptureId;
  x: number;
  z: number;
  radius: number;
  owner: ZoneOwner;
  /** -100 (Germany) .. 0 (Neutral) .. +100 (Soviet) */
  progress: number;
  contested: boolean;
}

export interface DominationSnapshot {
  sovietScore: number;
  germanyScore: number;
  // Ticket fields are consumed by older multiplayer clients.
  sovietTickets: number;
  germanyTickets: number;
  winner: Faction | null;
  zones: Array<{
    id: CaptureId;
    owner: ZoneOwner;
    progress: number;
    contested: boolean;
  }>;
}

export type IncomingDominationSnapshot = DominationSnapshot | Omit<DominationSnapshot, 'sovietScore' | 'germanyScore'>;

const COLOR_NEUTRAL = new THREE.Color('#dfe4d2');
const COLOR_ALLY = new THREE.Color('#4fa3ff');
const COLOR_ENEMY = new THREE.Color('#ff5d52');

function ownerColor(owner: ZoneOwner, playerFaction: Faction): THREE.Color {
  if (owner === 'neutral') return COLOR_NEUTRAL;
  return owner === playerFaction ? COLOR_ALLY : COLOR_ENEMY;
}

function makeFlagTexture(owner: ZoneOwner): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  if (owner === 'soviet') {
    // Matches main-screen Soviet flag: crimson field with gold 5-point star
    ctx.fillStyle = '#9c2420';
    ctx.fillRect(0, 0, 256, 160);
    const cx = 74;
    const cy = 62;
    const outerR = 32;
    const innerR = 13;
    ctx.fillStyle = '#f5c542';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (owner === 'germany') {
    // Matches main-screen Germany flag: dark charcoal with red & white cross
    ctx.fillStyle = '#232830';
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = '#a8322a';
    ctx.fillRect(0, 56, 256, 48);
    ctx.fillRect(102, 0, 52, 160);
    ctx.fillStyle = '#eef2f6';
    ctx.fillRect(116, 12, 24, 136);
    ctx.fillRect(48, 68, 160, 24);
  } else {
    // Neutral flag
    ctx.fillStyle = '#dfe4d2';
    ctx.fillRect(0, 0, 256, 160);
    ctx.strokeStyle = 'rgba(28, 34, 28, 0.35)';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 236, 140);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeLabelTexture(letter: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(22, 26, 22, 0.85)';
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#eef1df';
  ctx.stroke();
  ctx.fillStyle = '#eef1df';
  ctx.font = 'bold 64px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

export function createDominationSystem(scene: THREE.Scene, playerFaction: Faction = 'soviet') {
  const group = new THREE.Group();
  scene.add(group);
  const flagTextures: Record<ZoneOwner, THREE.CanvasTexture> = {
    neutral: makeFlagTexture('neutral'),
    soviet: makeFlagTexture('soviet'),
    germany: makeFlagTexture('germany'),
  };

  const zones: ZoneState[] = CAPTURE_ZONES.map((z) => ({
    ...z,
    owner: 'neutral',
    progress: 0,
    contested: false,
  }));

  const visuals = zones.map((zone) => {
    const y = getTerrainHeight(zone.x, zone.z);

    // Outer ground ring following flat pad
    const ringGeo = new THREE.RingGeometry(zone.radius - 0.25, zone.radius, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: COLOR_NEUTRAL.clone(),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(zone.x, y + 0.08, zone.z);

    // Flagpole + floating marker
    const poleMat = new THREE.MeshStandardMaterial({ color: '#c8ccb8', roughness: 0.5, metalness: 0.4 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.2, 8), poleMat);
    pole.position.set(zone.x, y + 2.1, zone.z);
    pole.castShadow = true;

    const flagMat = new THREE.MeshStandardMaterial({ map: flagTextures.neutral, color: '#ffffff', roughness: 0.7 });
    const flag = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.78, 0.06), flagMat);
    flag.position.set(zone.x + 0.65, y + 3.7, zone.z);

    const spriteMat = new THREE.SpriteMaterial({
      map: makeLabelTexture(zone.id),
      depthTest: false,
      transparent: true,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(zone.x, y + 5.1, zone.z);
    sprite.scale.set(1.5, 1.5, 1.5);

    group.add(ring, pole, flag, sprite);
    return { ringMat, flagMat, flag, y };
  });

  let sovietScore = 0;
  let germanyScore = 0;
  let winner: Faction | null = null;

  return {
    zones,

    get winner() {
      return winner;
    },

    update(dt: number, units: ReadonlyArray<{ x: number; z: number; faction: Faction; alive: boolean }>) {
      if (winner) return;

      let sovietOwned = 0;
      let germanyOwned = 0;

      for (let i = 0; i < zones.length; i++) {
        const zone = zones[i];
        if (zone.owner === 'soviet') sovietOwned++;
        else if (zone.owner === 'germany') germanyOwned++;

        let sovietCount = 0;
        let germanyCount = 0;
        for (const u of units) {
          if (!u.alive) continue;
          if (Math.hypot(u.x - zone.x, u.z - zone.z) <= zone.radius) {
            if (u.faction === 'soviet') sovietCount++;
            else germanyCount++;
          }
        }

        zone.contested = sovietCount > 0 && germanyCount > 0;
        if (!zone.contested && (sovietCount > 0 || germanyCount > 0)) {
          const capSpeed = 18; // ~5.5s to flip neutral->owned
          if (sovietCount > 0) {
            zone.progress = Math.min(100, zone.progress + capSpeed * Math.min(2, sovietCount) * dt);
          } else {
            zone.progress = Math.max(-100, zone.progress - capSpeed * Math.min(2, germanyCount) * dt);
          }
          if (zone.progress >= 100) zone.owner = 'soviet';
          else if (zone.progress <= -100) zone.owner = 'germany';
          else if ((zone.owner === 'soviet' && zone.progress <= 0) || (zone.owner === 'germany' && zone.progress >= 0)) {
            zone.owner = 'neutral';
          }
        }

        const col = ownerColor(zone.owner, playerFaction);
        visuals[i].ringMat.color.copy(col);
        if (visuals[i].flagMat.map !== flagTextures[zone.owner]) {
          visuals[i].flagMat.map = flagTextures[zone.owner];
          visuals[i].flagMat.needsUpdate = true;
        }
        const flagHeightRatio = Math.abs(zone.progress) / 100;
        visuals[i].flag.position.y = visuals[i].y + 1.8 + flagHeightRatio * 2.0;
      }

      // Both sides can score in the same tick. A simultaneous finish goes to overtime.
      if (sovietScore === DOMINATION_SCORE_LIMIT && germanyScore === DOMINATION_SCORE_LIMIT) {
        if (sovietOwned !== germanyOwned) winner = sovietOwned > germanyOwned ? 'soviet' : 'germany';
        return;
      }
      const sovietRate = sovietOwned * POINTS_PER_ZONE_PER_SECOND;
      const germanyRate = germanyOwned * POINTS_PER_ZONE_PER_SECOND;
      const sovietFinish = sovietRate ? (DOMINATION_SCORE_LIMIT - sovietScore) / sovietRate : Infinity;
      const germanyFinish = germanyRate ? (DOMINATION_SCORE_LIMIT - germanyScore) / germanyRate : Infinity;
      const scoringTime = Math.min(dt, sovietFinish, germanyFinish);
      sovietScore += sovietRate * scoringTime;
      germanyScore += germanyRate * scoringTime;

      const sovietReached = sovietFinish <= scoringTime + SCORE_EPSILON;
      const germanyReached = germanyFinish <= scoringTime + SCORE_EPSILON;
      if (sovietReached) sovietScore = DOMINATION_SCORE_LIMIT;
      if (germanyReached) germanyScore = DOMINATION_SCORE_LIMIT;
      if (sovietReached !== germanyReached) winner = sovietReached ? 'soviet' : 'germany';
    },

    snapshot(): DominationSnapshot {
      return {
        sovietScore: Math.min(DOMINATION_SCORE_LIMIT, Math.floor(sovietScore + SCORE_EPSILON)),
        germanyScore: Math.min(DOMINATION_SCORE_LIMIT, Math.floor(germanyScore + SCORE_EPSILON)),
        sovietTickets: Math.ceil(1000 * (1 - germanyScore / DOMINATION_SCORE_LIMIT)),
        germanyTickets: Math.ceil(1000 * (1 - sovietScore / DOMINATION_SCORE_LIMIT)),
        winner,
        zones: zones.map((z) => ({
          id: z.id,
          owner: z.owner,
          progress: Math.round(z.progress),
          contested: z.contested,
        })),
      };
    },

    applySnapshot(snap: IncomingDominationSnapshot) {
      sovietScore = 'sovietScore' in snap
        ? snap.sovietScore
        : (1 - snap.germanyTickets / 1000) * DOMINATION_SCORE_LIMIT;
      germanyScore = 'germanyScore' in snap
        ? snap.germanyScore
        : (1 - snap.sovietTickets / 1000) * DOMINATION_SCORE_LIMIT;
      winner = snap.winner;
      for (let i = 0; i < zones.length; i++) {
        const incoming = snap.zones.find((z) => z.id === zones[i].id);
        if (!incoming) continue;
        zones[i].owner = incoming.owner;
        zones[i].progress = incoming.progress;
        zones[i].contested = incoming.contested;
        const col = ownerColor(zones[i].owner, playerFaction);
        visuals[i].ringMat.color.copy(col);
        if (visuals[i].flagMat.map !== flagTextures[zones[i].owner]) {
          visuals[i].flagMat.map = flagTextures[zones[i].owner];
          visuals[i].flagMat.needsUpdate = true;
        }
        const flagHeightRatio = Math.abs(zones[i].progress) / 100;
        visuals[i].flag.position.y = visuals[i].y + 1.8 + flagHeightRatio * 2.0;
      }
    },

    reset() {
      sovietScore = 0;
      germanyScore = 0;
      winner = null;
      for (let i = 0; i < zones.length; i++) {
        zones[i].owner = 'neutral';
        zones[i].progress = 0;
        zones[i].contested = false;
        visuals[i].ringMat.color.copy(COLOR_NEUTRAL);
        if (visuals[i].flagMat.map !== flagTextures.neutral) {
          visuals[i].flagMat.map = flagTextures.neutral;
          visuals[i].flagMat.needsUpdate = true;
        }
        visuals[i].flag.position.y = visuals[i].y + 1.8;
      }
    },

    dispose() {
      scene.remove(group);
      flagTextures.neutral.dispose();
      flagTextures.soviet.dispose();
      flagTextures.germany.dispose();
    },
  };
}
