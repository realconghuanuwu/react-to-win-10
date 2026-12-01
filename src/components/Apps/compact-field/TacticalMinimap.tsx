import { useEffect, useRef } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';
import { CAPTURE_ZONES, COMPOUND_BUILDINGS, DIRT_SEGMENTS, getRoadCenterX, MAP_HALF, type Faction } from './worldMap';

interface Props {
  hud: MatchHudSnapshot | null;
  playerFaction: Faction;
}

const SIZE = 176;

function worldToMap(v: number) {
  return ((v + MAP_HALF) / (MAP_HALF * 2)) * SIZE;
}

function buildStaticBackground(): HTMLCanvasElement {
  const bg = document.createElement('canvas');
  bg.width = SIZE;
  bg.height = SIZE;
  const ctx = bg.getContext('2d')!;

  ctx.fillStyle = '#334029';
  ctx.fillRect(0, 0, SIZE, SIZE);

  ctx.fillStyle = '#5c523d';
  ctx.fillRect(worldToMap(-68), worldToMap(-152), worldToMap(68) - worldToMap(-68), worldToMap(-56) - worldToMap(-152));
  ctx.fillRect(worldToMap(-24), worldToMap(-38), worldToMap(24) - worldToMap(-24), worldToMap(12) - worldToMap(-38));
  ctx.fillStyle = '#625d3f';
  ctx.fillRect(worldToMap(-98), worldToMap(-54), worldToMap(-42) - worldToMap(-98), worldToMap(-6) - worldToMap(-54));

  ctx.strokeStyle = 'rgba(130, 108, 78, 0.78)';
  ctx.lineWidth = 2;
  for (const [ax, az, bx, bz] of DIRT_SEGMENTS) {
    ctx.beginPath();
    ctx.moveTo(worldToMap(ax), worldToMap(az));
    ctx.lineTo(worldToMap(bx), worldToMap(bz));
    ctx.stroke();
  }

  ctx.strokeStyle = '#1f2224';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let z = -MAP_HALF; z <= MAP_HALF; z += 4) {
    const mx = worldToMap(getRoadCenterX(z));
    const mz = worldToMap(z);
    if (z === -MAP_HALF) ctx.moveTo(mx, mz);
    else ctx.lineTo(mx, mz);
  }
  ctx.stroke();

  ctx.fillStyle = '#aeb3ac';
  for (const b of COMPOUND_BUILDINGS) {
    const bx = worldToMap(b.x);
    const bz = worldToMap(b.z);
    ctx.save();
    ctx.translate(bx, bz);
    ctx.rotate(-b.rotY);
    ctx.fillRect(-2.5, -1.8, 5, 3.6);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(220, 232, 200, 0.16)';
  ctx.lineWidth = 1;
  const step = SIZE / 10;
  for (let i = 1; i < 10; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, SIZE);
    ctx.moveTo(0, p);
    ctx.lineTo(SIZE, p);
    ctx.stroke();
  }
  return bg;
}

export function TacticalMinimap({ hud, playerFaction }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!bgRef.current) {
      bgRef.current = buildStaticBackground();
    }
    ctx.drawImage(bgRef.current, 0, 0);

    // Capture zones A, B, C, D
    const zoneStates = hud?.domination.zones ?? [];
    for (const zDef of CAPTURE_ZONES) {
      const state = zoneStates.find((s) => s.id === zDef.id);
      const owner = state?.owner ?? 'neutral';
      const x = worldToMap(zDef.x);
      const y = worldToMap(zDef.z);
      const color = owner === 'soviet' ? '#4fa3ff' : owner === 'germany' ? '#ff5d52' : '#eef1df';

      ctx.fillStyle = owner === 'soviet' ? 'rgba(79, 163, 255, 0.22)' : owner === 'germany' ? 'rgba(255, 93, 82, 0.22)' : 'rgba(238, 241, 223, 0.14)';
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#141814';
      ctx.fillRect(x - 6, y - 6, 12, 12);
      ctx.fillStyle = color;
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(zDef.id, x, y + 0.5);
    }

    // Units
    if (hud) {
      for (const u of hud.units) {
        if (!u.alive) continue;
        const ux = worldToMap(u.x);
        const uy = worldToMap(u.z);

        if (u.isPlayer) {
          // Camera FOV cone
          const lookAngle = hud.player.camYaw + Math.PI; // camera looks toward -cos(camYaw), +sin(camYaw)
          const fx = -Math.cos(hud.player.camYaw);
          const fz = Math.sin(hud.player.camYaw);
          const ang = Math.atan2(fz, fx);
          ctx.fillStyle = 'rgba(216, 236, 148, 0.16)';
          ctx.beginPath();
          ctx.moveTo(ux, uy);
          ctx.arc(ux, uy, 24, ang - 0.35, ang + 0.35);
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
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(6, 0);
          ctx.lineTo(-4, -4);
          ctx.lineTo(-2, 0);
          ctx.lineTo(-4, 4);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          void lookAngle;
        } else {
          ctx.fillStyle = u.faction === playerFaction ? '#4fa3ff' : '#ff5d52';
          ctx.beginPath();
          ctx.arc(ux, uy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }
  }, [hud, playerFaction]);

  return (
    <div className="minimap-panel" aria-label="Bản đồ chiến thuật 10x10">
      <canvas ref={canvasRef} width={SIZE} height={SIZE} />
      <div className="minimap-legend">
        <span className="dot-ally">Đồng minh</span>
        <span className="dot-enemy">Địch</span>
      </div>
    </div>
  );
}
