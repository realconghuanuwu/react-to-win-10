import { useEffect, useRef, useState } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';
import { BASE_SAFEZONES, CAPTURE_ZONES, COMPOUND_BUILDINGS, DIRT_HALF_WIDTH, DIRT_SEGMENTS, FARMLAND_RECTS, getRoadCenterX, MAP_HALF, type Faction } from './worldMap';

interface Props {
  hud: MatchHudSnapshot | null;
  playerFaction: Faction;
  size?: number;
  expanded?: boolean;
  shape?: 'circle' | 'square';
  elapsedSeconds?: number;
  mapKeyLabel?: string;
  artilleryMode?: boolean;
  artilleryTarget?: { x: number; z: number } | null;
  onSelectArtilleryTarget?: (worldX: number, worldZ: number) => void;
  bomberMode?: boolean;
  bomberTarget?: { x: number; z: number; angle: number } | null;
  onSelectBomberTarget?: (worldX: number, worldZ: number, angle?: number) => void;
  onRotateBomberAngle?: (deltaRad: number) => void;
}

const ARTILLERY_BARRAGE_RADIUS = 13.5;
const BOMBER_LINE_LENGTH = 112;
const BOMBER_LINE_WIDTH = 32;

function drawCarpetCorridor(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  angle: number,
  lenPx: number,
  widPx: number,
  scale: number,
  ghost = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  const halfL = lenPx * 0.5;
  const halfW = widPx * 0.5;

  ctx.fillStyle = ghost ? 'rgba(255, 77, 42, 0.10)' : 'rgba(255, 77, 42, 0.24)';
  ctx.fillRect(-halfL, -halfW, lenPx, widPx);

  ctx.strokeStyle = ghost ? 'rgba(255, 110, 70, 0.45)' : '#ff5e36';
  ctx.lineWidth = Math.max(1.2, 1.6 * scale);
  ctx.setLineDash([5 * scale, 3 * scale]);
  ctx.strokeRect(-halfL, -halfW, lenPx, widPx);
  ctx.setLineDash([]);

  // Center carpet line + directional chevrons
  ctx.strokeStyle = ghost ? 'rgba(255, 209, 102, 0.5)' : '#ffd166';
  ctx.lineWidth = Math.max(1.4, 2 * scale);
  ctx.beginPath();
  ctx.moveTo(-halfL, 0);
  ctx.lineTo(halfL, 0);
  ctx.stroke();

  const chevCount = 4;
  const chevSize = Math.max(3, 4.5 * scale);
  for (let i = 0; i < chevCount; i++) {
    const x = -halfL + ((i + 0.65) / chevCount) * lenPx;
    ctx.beginPath();
    ctx.moveTo(x - chevSize, -chevSize * 0.85);
    ctx.lineTo(x + chevSize * 0.5, 0);
    ctx.lineTo(x - chevSize, chevSize * 0.85);
    ctx.stroke();
  }

  // Center X anchor
  if (!ghost) {
    const xSz = Math.max(3.5, 5 * scale);
    ctx.lineWidth = Math.max(1.8, 2.4 * scale);
    ctx.beginPath();
    ctx.moveTo(-xSz, -xSz);
    ctx.lineTo(xSz, xSz);
    ctx.moveTo(xSz, -xSz);
    ctx.lineTo(-xSz, xSz);
    ctx.stroke();
  }
  ctx.restore();
}

const DEFAULT_SIZE = 160;

function formatTimer(totalSeconds: number) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function worldToMap(v: number, size: number) {
  return ((v + MAP_HALF) / (MAP_HALF * 2)) * size;
}

function mapToWorld(px: number, size: number) {
  return (px / size) * (MAP_HALF * 2) - MAP_HALF;
}

function buildStaticBackground(size: number, playerFaction: Faction): HTMLCanvasElement {
  const bg = document.createElement('canvas');
  bg.width = size;
  bg.height = size;
  const ctx = bg.getContext('2d')!;
  const scale = size / DEFAULT_SIZE;

  ctx.fillStyle = '#334029';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#5c523d';
  for (const r of [FARMLAND_RECTS.northFarm, FARMLAND_RECTS.southField]) {
    ctx.fillRect(
      worldToMap(r.minX, size),
      worldToMap(r.minZ, size),
      worldToMap(r.maxX, size) - worldToMap(r.minX, size),
      worldToMap(r.maxZ, size) - worldToMap(r.minZ, size),
    );
  }
  ctx.fillStyle = '#625d3f';
  for (const r of [FARMLAND_RECTS.westStubble, FARMLAND_RECTS.eastStubble]) {
    ctx.fillRect(
      worldToMap(r.minX, size),
      worldToMap(r.minZ, size),
      worldToMap(r.maxX, size) - worldToMap(r.minX, size),
      worldToMap(r.maxZ, size) - worldToMap(r.minZ, size),
    );
  }

  ctx.strokeStyle = 'rgba(130, 108, 78, 0.78)';
  ctx.lineCap = 'round';
  for (const [ax, az, bx, bz, halfWidth = DIRT_HALF_WIDTH] of DIRT_SEGMENTS) {
    ctx.lineWidth = Math.max(1, 1.6 * scale * halfWidth / DIRT_HALF_WIDTH);
    ctx.beginPath();
    ctx.moveTo(worldToMap(ax, size), worldToMap(az, size));
    ctx.lineTo(worldToMap(bx, size), worldToMap(bz, size));
    ctx.stroke();
  }

  ctx.strokeStyle = '#1f2224';
  ctx.lineWidth = Math.max(2, 3 * scale);
  ctx.beginPath();
  for (let z = -MAP_HALF; z <= MAP_HALF; z += 4) {
    const mx = worldToMap(getRoadCenterX(z), size);
    const mz = worldToMap(z, size);
    if (z === -MAP_HALF) ctx.moveTo(mx, mz);
    else ctx.lineTo(mx, mz);
  }
  ctx.stroke();

  const worldToSpan = size / (MAP_HALF * 2);
  for (const b of COMPOUND_BUILDINGS) {
    const bx = worldToMap(b.x, size);
    const bz = worldToMap(b.z, size);
    const bw = Math.max(1.8 * scale, b.w * worldToSpan);
    const bd = Math.max(1.1 * scale, b.d * worldToSpan);
    ctx.save();
    ctx.translate(bx, bz);
    ctx.rotate(-b.rotY);
    ctx.fillStyle = b.kind === 'shop' ? '#c3b79d' : b.kind === 'trailer' ? '#a7aaa0' : '#b8bdb5';
    ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
    ctx.restore();
  }

  // Base Safezones & Parking Pads (Ally ALWAYS blue, Enemy ALWAYS red)
  for (const fac of ['soviet', 'germany'] as const) {
    const sz = BASE_SAFEZONES[fac];
    const x0 = worldToMap(sz.minX, size);
    const z0 = worldToMap(sz.minZ, size);
    const w = worldToMap(sz.maxX, size) - x0;
    const h = worldToMap(sz.maxZ, size) - z0;
    const isAllyBase = fac === playerFaction;
    ctx.fillStyle = isAllyBase ? 'rgba(79, 163, 255, 0.22)' : 'rgba(255, 93, 82, 0.22)';
    ctx.fillRect(x0, z0, w, h);
    ctx.strokeStyle = isAllyBase ? 'rgba(79, 163, 255, 0.78)' : 'rgba(255, 93, 82, 0.78)';
    ctx.lineWidth = Math.max(1, 1.2 * scale);
    ctx.strokeRect(x0, z0, w, h);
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

export function TacticalMinimap({
  hud,
  playerFaction,
  size = DEFAULT_SIZE,
  expanded = false,
  shape = expanded ? 'square' : 'circle',
  elapsedSeconds,
  mapKeyLabel = 'M',
  artilleryMode = false,
  artilleryTarget = null,
  onSelectArtilleryTarget,
  bomberMode = false,
  bomberTarget = null,
  onSelectBomberTarget,
  onRotateBomberAngle,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgRef = useRef<{ canvas: HTMLCanvasElement; size: number; faction: Faction } | null>(null);
  const lastDrawAtRef = useRef(0);
  const bomberDragRef = useRef<{ x: number; z: number; px: number; py: number; rotated: boolean } | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; z: number } | null>(null);

  const getPointerWorld = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.max(0, Math.min(size, ((e.clientX - rect.left) / rect.width) * size));
    const py = Math.max(0, Math.min(size, ((e.clientY - rect.top) / rect.height) * size));
    return {
      x: Math.max(-MAP_HALF + 10, Math.min(MAP_HALF - 10, mapToWorld(px, size))),
      z: Math.max(-MAP_HALF + 10, Math.min(MAP_HALF - 10, mapToWorld(py, size))),
    };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!artilleryMode && !bomberMode && !expanded) {
      const now = performance.now();
      if (now - lastDrawAtRef.current < 95) return;
      lastDrawAtRef.current = now;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!bgRef.current || bgRef.current.size !== size || bgRef.current.faction !== playerFaction) {
      bgRef.current = { canvas: buildStaticBackground(size, playerFaction), size, faction: playerFaction };
    }
    ctx.drawImage(bgRef.current.canvas, 0, 0);
    const scale = size / DEFAULT_SIZE;

    // Capture zones A, B, C, D
    const zoneStates = hud?.domination.zones ?? [];
    for (const zDef of CAPTURE_ZONES) {
      const state = zoneStates.find((s) => s.id === zDef.id);
      const owner = state?.owner ?? 'neutral';
      const x = worldToMap(zDef.x, size);
      const y = worldToMap(zDef.z, size);
      const isAllyZone = owner === playerFaction;
      const isEnemyZone = owner !== 'neutral' && owner !== playerFaction;
      const color = isAllyZone ? '#4fa3ff' : isEnemyZone ? '#ff5d52' : '#eef1df';

      ctx.fillStyle = isAllyZone ? 'rgba(79, 163, 255, 0.22)' : isEnemyZone ? 'rgba(255, 93, 82, 0.22)' : 'rgba(238, 241, 223, 0.14)';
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
        if (!u.alive || (u.faction !== playerFaction && u.kind !== 'plane')) continue;
        const clampedX = Math.max(-MAP_HALF + 6, Math.min(MAP_HALF - 6, u.x));
        const clampedZ = Math.max(-MAP_HALF + 6, Math.min(MAP_HALF - 6, u.z));
        const ux = worldToMap(clampedX, size);
        const uy = worldToMap(clampedZ, size);

        if (u.kind === 'plane') {
          // Plane yaw is atan2(fwdX, fwdZ) where +Z is down on minimap and +X is right
          const pAng = Math.atan2(Math.cos(u.yaw), Math.sin(u.yaw));
          ctx.save();
          ctx.translate(ux, uy);
          ctx.rotate(pAng);
          ctx.fillStyle = u.isPlayer ? '#d8ec94' : (u.faction === playerFaction ? '#4fa3ff' : '#ff5a3c');
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = Math.max(1, scale);
          ctx.beginPath();
          ctx.moveTo(7 * scale, 0);
          ctx.lineTo(1.5 * scale, -1.6 * scale);
          ctx.lineTo(-1 * scale, -6.5 * scale);
          ctx.lineTo(-2.6 * scale, -6.5 * scale);
          ctx.lineTo(-1.5 * scale, -1.4 * scale);
          ctx.lineTo(-5.5 * scale, -1.0 * scale);
          ctx.lineTo(-6.5 * scale, -3.0 * scale);
          ctx.lineTo(-7.2 * scale, -3.0 * scale);
          ctx.lineTo(-6.6 * scale, 0);
          ctx.lineTo(-7.2 * scale, 3.0 * scale);
          ctx.lineTo(-6.5 * scale, 3.0 * scale);
          ctx.lineTo(-5.5 * scale, 1.0 * scale);
          ctx.lineTo(-1.5 * scale, 1.4 * scale);
          ctx.lineTo(-2.6 * scale, 6.5 * scale);
          ctx.lineTo(-1 * scale, 6.5 * scale);
          ctx.lineTo(1.5 * scale, 1.6 * scale);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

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
        } else if (u.kind === 'infantry') {
          ctx.fillStyle = '#9cd3ff';
          ctx.beginPath();
          ctx.arc(ux, uy, 2.2 * scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = Math.max(0.8, scale * 0.7);
          ctx.stroke();
        } else {
          ctx.fillStyle = u.occupied === false ? 'rgba(79, 163, 255, 0.35)' : '#4fa3ff';
          ctx.beginPath();
          ctx.arc(ux, uy, 3.2 * scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = u.occupied === false ? '#d8ec94' : '#141814';
          ctx.lineWidth = Math.max(1, scale * 0.9);
          ctx.stroke();
        }
      }
    }

    // Active artillery strike zones
    if (hud?.artillery.activeStrikes.length) {
      for (const strike of hud.artillery.activeStrikes) {
        const sx = worldToMap(strike.x, size);
        const sy = worldToMap(strike.z, size);
        const sr = (strike.radius / (MAP_HALF * 2)) * size;
        ctx.fillStyle = 'rgba(245, 130, 31, 0.22)';
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ff9d3b';
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.setLineDash([4 * scale, 3 * scale]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Active Tu-2 carpet bombing runs
    if (hud?.bomber.activeRuns.length) {
      for (const run of hud.bomber.activeRuns) {
        const rx = worldToMap(run.x, size);
        const ry = worldToMap(run.z, size);
        const lenPx = (run.length / (MAP_HALF * 2)) * size;
        const widPx = (run.width / (MAP_HALF * 2)) * size;
        drawCarpetCorridor(ctx, rx, ry, run.angle, lenPx, widPx, scale, false);

        const px = worldToMap(run.planeX, size);
        const py = worldToMap(run.planeZ, size);
        if (px >= -12 && px <= size + 12 && py >= -12 && py <= size + 12) {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(run.angle);
          const s = Math.max(4.5, 6.5 * scale);
          ctx.fillStyle = run.faction === playerFaction ? '#ffd166' : '#ff4d2a';
          ctx.strokeStyle = '#141814';
          ctx.lineWidth = Math.max(1, 1.2 * scale);
          ctx.beginPath();
          ctx.moveTo(s * 1.25, 0);
          ctx.lineTo(-s * 0.4, -s * 1.15);
          ctx.lineTo(-s * 0.75, -s * 1.15);
          ctx.lineTo(-s * 0.45, -s * 0.22);
          ctx.lineTo(-s * 1.1, -s * 0.45);
          ctx.lineTo(-s * 1.1, s * 0.45);
          ctx.lineTo(-s * 0.45, s * 0.22);
          ctx.lineTo(-s * 0.75, s * 1.15);
          ctx.lineTo(-s * 0.4, s * 1.15);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Interactive artillery target preview & selected X marker
    if (artilleryMode) {
      const tr = (ARTILLERY_BARRAGE_RADIUS / (MAP_HALF * 2)) * size;
      if (hoverPos) {
        const hx = worldToMap(hoverPos.x, size);
        const hy = worldToMap(hoverPos.z, size);
        ctx.strokeStyle = 'rgba(245, 130, 31, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(hx, hy, tr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (artilleryTarget) {
        const tx = worldToMap(artilleryTarget.x, size);
        const ty = worldToMap(artilleryTarget.z, size);

        ctx.fillStyle = 'rgba(245, 130, 31, 0.22)';
        ctx.beginPath();
        ctx.arc(tx, ty, tr, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#f5821f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tx, ty, tr, 0, Math.PI * 2);
        ctx.stroke();

        // Bold X marker
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(tx - 7, ty - 7);
        ctx.lineTo(tx + 7, ty + 7);
        ctx.moveTo(tx + 7, ty - 7);
        ctx.lineTo(tx - 7, ty + 7);
        ctx.stroke();
      }
    }

    // Interactive Tu-2 carpet bombing line target
    if (bomberMode) {
      const lenPx = (BOMBER_LINE_LENGTH / (MAP_HALF * 2)) * size;
      const widPx = (BOMBER_LINE_WIDTH / (MAP_HALF * 2)) * size;
      const curAngle = bomberTarget?.angle ?? 0;
      if (hoverPos) {
        drawCarpetCorridor(ctx, worldToMap(hoverPos.x, size), worldToMap(hoverPos.z, size), curAngle, lenPx, widPx, scale, true);
      }
      if (bomberTarget) {
        drawCarpetCorridor(ctx, worldToMap(bomberTarget.x, size), worldToMap(bomberTarget.z, size), curAngle, lenPx, widPx, scale, false);
      }
    }
  }, [hud, playerFaction, size, artilleryMode, artilleryTarget, bomberMode, bomberTarget, hoverPos]);

  if (shape === 'circle' && !expanded) {
    return (
      <div className="minimap-radar-dock" aria-label="Tactical radar minimap">
        <div className="minimap-radar-frame" style={{ width: size, height: size }}>
          <canvas ref={canvasRef} width={size} height={size} />
          <div className="minimap-radar-ring" aria-hidden="true" />
          <span className="minimap-cardinal n" aria-hidden="true">N</span>
          <span className="minimap-cardinal e" aria-hidden="true">E</span>
          <span className="minimap-cardinal s" aria-hidden="true">S</span>
          <span className="minimap-cardinal w" aria-hidden="true">W</span>
          <span className="minimap-key-badge" aria-hidden="true">{mapKeyLabel}</span>
        </div>
        {elapsedSeconds !== undefined && (
          <div className="minimap-match-timer" aria-label="Match elapsed time">
            {formatTimer(elapsedSeconds)}
          </div>
        )}
      </div>
    );
  }

  const interactiveTargeting = artilleryMode || bomberMode;
  return (
    <div
      className={`minimap-panel${expanded ? ' is-expanded' : ''}${interactiveTargeting ? ' is-artillery' : ''}`}
      aria-label={bomberMode ? 'Carpet bomber target map' : artilleryMode ? 'Artillery target map' : '10×10 tactical map'}
    >
      <canvas
        ref={canvasRef}
        width={size}
        height={size}
        onPointerDown={(e) => {
          if (!interactiveTargeting) return;
          const world = getPointerWorld(e);
          if (bomberMode) {
            e.currentTarget.setPointerCapture(e.pointerId);
            bomberDragRef.current = { x: world.x, z: world.z, px: e.clientX, py: e.clientY, rotated: false };
            onSelectBomberTarget?.(world.x, world.z);
          } else {
            onSelectArtilleryTarget?.(world.x, world.z);
          }
        }}
        onPointerMove={(e) => {
          if (!interactiveTargeting) return;
          const world = getPointerWorld(e);
          setHoverPos(world);
          const drag = bomberDragRef.current;
          if (bomberMode && drag) {
            const distPx = Math.hypot(e.clientX - drag.px, e.clientY - drag.py);
            if (distPx >= 6) {
              drag.rotated = true;
              const angle = Math.atan2(world.z - drag.z, world.x - drag.x);
              onSelectBomberTarget?.(drag.x, drag.z, angle);
            }
          }
        }}
        onPointerUp={(e) => {
          if (bomberDragRef.current) {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            bomberDragRef.current = null;
          }
        }}
        onPointerCancel={() => {
          bomberDragRef.current = null;
        }}
        onWheel={(e) => {
          if (!bomberMode || !onRotateBomberAngle) return;
          e.preventDefault();
          onRotateBomberAngle(e.deltaY > 0 ? Math.PI / 12 : -Math.PI / 12);
        }}
        onMouseLeave={() => {
          if (interactiveTargeting && !bomberDragRef.current) setHoverPos(null);
        }}
      />
      <div className="minimap-legend">
        <span className="dot-ally">Allies</span>
        {bomberMode ? (
          <span className="minimap-key-hint">Click: Move · Drag/Wheel/Q/E: Rotate · Enter: Fire</span>
        ) : artilleryMode ? (
          <span className="minimap-key-hint">Arrows / Click: Move X · Enter: Fire</span>
        ) : (
          !expanded && <span className="minimap-key-hint">[{mapKeyLabel}] Expand</span>
        )}
      </div>
    </div>
  );
}
