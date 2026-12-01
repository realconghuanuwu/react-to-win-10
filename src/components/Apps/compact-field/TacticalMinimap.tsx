import { useEffect, useRef } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';
import { CAPTURE_ZONES, COMPOUND_BUILDINGS, DIRT_SEGMENTS, getRoadCenterX, MAP_HALF, type Faction } from './worldMap';

interface Props {
  hud: MatchHudSnapshot | null;
  playerFaction: Faction;
  size?: number;
  expanded?: boolean;
}

const DEFAULT_SIZE = 176;

function worldToMap(v: number, size: number) {
  return ((v + MAP_HALF) / (MAP_HALF * 2)) * size;
}

function buildStaticBackground(size: number): HTMLCanvasElement {
  const bg = document.createElement('canvas');
  bg.width = size;
  bg.height = size;
  const ctx = bg.getContext('2d')!;
  const scale = size / DEFAULT_SIZE;

  ctx.fillStyle = '#334029';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#5c523d';
  ctx.fillRect(worldToMap(-68, size), worldToMap(-152, size), worldToMap(68, size) - worldToMap(-68, size), worldToMap(-56, size) - worldToMap(-152, size));
  ctx.fillRect(worldToMap(-24, size), worldToMap(-38, size), worldToMap(24, size) - worldToMap(-24, size), worldToMap(12, size) - worldToMap(-38, size));
  ctx.fillStyle = '#625d3f';
  ctx.fillRect(worldToMap(-98, size), worldToMap(-54, size), worldToMap(-42, size) - worldToMap(-98, size), worldToMap(-6, size) - worldToMap(-54, size));

  ctx.strokeStyle = 'rgba(130, 108, 78, 0.78)';
  ctx.lineWidth = 2 * scale;
  for (const [ax, az, bx, bz] of DIRT_SEGMENTS) {
    ctx.beginPath();
    ctx.moveTo(worldToMap(ax, size), worldToMap(az, size));
    ctx.lineTo(worldToMap(bx, size), worldToMap(bz, size));
    ctx.stroke();
  }

  ctx.strokeStyle = '#1f2224';
  ctx.lineWidth = 4 * scale;
  ctx.beginPath();
  for (let z = -MAP_HALF; z <= MAP_HALF; z += 4) {
    const mx = worldToMap(getRoadCenterX(z), size);
    const mz = worldToMap(z, size);
    if (z === -MAP_HALF) ctx.moveTo(mx, mz);
    else ctx.lineTo(mx, mz);
  }
  ctx.stroke();

  ctx.fillStyle = '#aeb3ac';
  for (const b of COMPOUND_BUILDINGS) {
    const bx = worldToMap(b.x, size);
    const bz = worldToMap(b.z, size);
    ctx.save();
    ctx.translate(bx, bz);
    ctx.rotate(-b.rotY);
    ctx.fillRect(-2.5 * scale, -1.8 * scale, 5 * scale, 3.6 * scale);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(220, 232, 200, 0.16)';
  ctx.lineWidth = 1;
  const step = size / 10;
  for (let i = 1; i < 10; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  return bg;
}

export function TacticalMinimap({ hud, playerFaction, size = DEFAULT_SIZE, expanded = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!bgRef.current || bgRef.current.width !== size) {
      bgRef.current = buildStaticBackground(size);
    }
    ctx.drawImage(bgRef.current, 0, 0);
    const scale = size / DEFAULT_SIZE;

    // Capture zones A, B, C, D
    const zoneStates = hud?.domination.zones ?? [];
    for (const zDef of CAPTURE_ZONES) {
      const state = zoneStates.find((s) => s.id === zDef.id);
      const owner = state?.owner ?? 'neutral';
      const x = worldToMap(zDef.x, size);
      const y = worldToMap(zDef.z, size);
      const color = owner === 'soviet' ? '#4fa3ff' : owner === 'germany' ? '#ff5d52' : '#eef1df';

      ctx.fillStyle = owner === 'soviet' ? 'rgba(79, 163, 255, 0.22)' : owner === 'germany' ? 'rgba(255, 93, 82, 0.22)' : 'rgba(238, 241, 223, 0.14)';
      ctx.beginPath();
      ctx.arc(x, y, 8 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.2, 1.5 * scale);
      ctx.stroke();

      const box = 12 * scale;
      ctx.fillStyle = '#141814';
      ctx.fillRect(x - box * 0.5, y - box * 0.5, box, box);
      ctx.fillStyle = color;
      ctx.font = `bold ${Math.round(9 * scale)}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(zDef.id, x, y + 0.5 * scale);
    }

    // Units (only allies and local player — enemies hidden)
    if (hud) {
      for (const u of hud.units) {
        if (!u.alive || u.faction !== playerFaction) continue;
        const ux = worldToMap(u.x, size);
        const uy = worldToMap(u.z, size);

        if (u.isPlayer) {
          // Camera FOV cone
          const lookAngle = hud.player.camYaw + Math.PI;
          const fx = -Math.cos(hud.player.camYaw);
          const fz = Math.sin(hud.player.camYaw);
          const ang = Math.atan2(fz, fx);
          ctx.fillStyle = 'rgba(216, 236, 148, 0.16)';
          ctx.beginPath();
          ctx.moveTo(ux, uy);
          ctx.arc(ux, uy, 24 * scale, ang - 0.35, ang + 0.35);
          ctx.closePath();
          ctx.fill();

          // Player directional arrow
          const hx = -Math.cos(u.yaw);
          const hz = Math.sin(u.yaw);
          const hAng = Math.atan2(hz, hx);
          ctx.save();
          ctx.translate(ux, uy);
          ctx.rotate(hAng);
          ctx.fillStyle = '#d8ec94';
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = Math.max(1, 1.2 * scale);
          ctx.beginPath();
          ctx.moveTo(6 * scale, 0);
          ctx.lineTo(-4 * scale, -4 * scale);
          ctx.lineTo(-2 * scale, 0);
          ctx.lineTo(-4 * scale, 4 * scale);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          void lookAngle;
        } else {
          ctx.fillStyle = '#4fa3ff';
          ctx.beginPath();
          ctx.arc(ux, uy, 3.2 * scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = Math.max(1, scale * 0.9);
          ctx.stroke();
        }
      }
    }
  }, [hud, playerFaction, size]);

  return (
    <div className={`minimap-panel${expanded ? ' is-expanded' : ''}`} aria-label="Bản đồ chiến thuật 10x10">
      <canvas ref={canvasRef} width={size} height={size} />
      <div className="minimap-legend">
        <span className="dot-ally">Đồng minh</span>
        {!expanded && <span className="minimap-key-hint">[M] Phóng to</span>}
      </div>
    </div>
  );
}
