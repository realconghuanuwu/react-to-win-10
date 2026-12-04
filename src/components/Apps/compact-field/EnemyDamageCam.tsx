import { useEffect, useState } from 'react';
import type { TargetDamageCamHud } from './compactFieldEngine';

interface Props {
  cam: TargetDamageCamHud;
}

type PartSeverity = 'intact' | 'damaged' | 'critical';

function hullSeverity(hpPct: number, alive: boolean): PartSeverity {
  if (!alive || hpPct <= 35) return 'critical';
  if (hpPct <= 65) return 'damaged';
  return 'intact';
}

function partClass(severity: PartSeverity, hit: boolean, extra?: string) {
  const cls = ['td-part', `is-${severity}`];
  if (hit) cls.push('is-hit');
  if (extra) cls.push(extra);
  return cls.join(' ');
}

export function EnemyDamageCam({ cam }: Props) {
  const [impactFlash, setImpactFlash] = useState(false);

  useEffect(() => {
    if (cam.seq <= 0) return;
    setImpactFlash(true);
    const id = window.setTimeout(() => setImpactFlash(false), 480);
    return () => window.clearTimeout(id);
  }, [cam.seq]);

  const hpPct = cam.maxHp > 0 ? Math.max(0, Math.min(100, (cam.hp / cam.maxHp) * 100)) : 0;
  const hullState = hullSeverity(hpPct, cam.alive);
  const engineState: PartSeverity = !cam.alive || cam.engineDamaged ? 'critical' : 'intact';
  const leftTrackState: PartSeverity = !cam.alive || cam.leftTrackDamaged
    ? 'critical'
    : cam.leftTrackWear > 0
      ? 'damaged'
      : 'intact';
  const rightTrackState: PartSeverity = !cam.alive || cam.rightTrackDamaged
    ? 'critical'
    : cam.rightTrackWear > 0
      ? 'damaged'
      : 'intact';
  const turretState: PartSeverity = !cam.alive || cam.turretDamaged ? 'critical' : hullState;
  const barrelState: PartSeverity = !cam.alive || cam.barrelDamaged ? 'critical' : 'intact';

  const turretRelDeg = ((cam.hullYaw - cam.turretYaw) * 180) / Math.PI;
  const isTiger = cam.tankId === 'tiger1';
  const fading = cam.remainingSeconds < 0.5;

  const hitHull = impactFlash && (cam.zone === 'front' || cam.zone === 'side');
  const hitEngine = impactFlash && cam.zone === 'engine';
  const hitLeftTrack = impactFlash && cam.zone === 'tracks' && cam.trackSide !== 'right';
  const hitRightTrack = impactFlash && cam.zone === 'tracks' && cam.trackSide !== 'left';
  const hitTurret = impactFlash && cam.zone === 'turret';
  const hitBarrel = impactFlash && cam.zone === 'barrel';

  return (
    <aside
      className={`enemy-hit-cam${cam.killed ? ' is-killed' : ''}${fading ? ' is-fading' : ''}`}
      aria-label="Enemy tank damage status"
    >
      <svg className="ehc-tank-svg" viewBox="0 0 120 120" width="76" height="76" aria-hidden="true">
        <g>
          <path
            d={
              isTiger
                ? 'M 33 27 L 36 22 L 42 22 L 42 96 L 37 98 L 33 93 Z'
                : 'M 36 26 L 39 22 L 43 22 L 43 95 L 38 97 L 36 93 Z'
            }
            className={partClass(leftTrackState, hitLeftTrack)}
          />
          <path
            d={
              isTiger
                ? 'M 78 22 L 84 22 L 87 27 L 87 93 L 83 98 L 78 96 Z'
                : 'M 77 22 L 81 22 L 84 26 L 84 93 L 82 97 L 77 95 Z'
            }
            className={partClass(rightTrackState, hitRightTrack)}
          />
          <path
            d={
              isTiger
                ? 'M 42 25 L 78 25 L 78 93 L 42 93 Z'
                : 'M 43 28 L 48 23 L 72 23 L 77 28 L 77 92 L 43 92 Z'
            }
            className={partClass(hullState, hitHull)}
          />
          <line
            x1={isTiger ? 43 : 44}
            y1="34"
            x2={isTiger ? 77 : 76}
            y2="34"
            className={`td-detail is-${hullState}`}
          />
          <path
            d="M 56 30 L 60 27 L 64 30"
            className={`td-detail is-${hullState}`}
          />
          <g className={partClass(engineState, hitEngine)}>
            <rect x="46" y="74" width="28" height="15" rx="1.5" />
            <line x1="51" y1="78" x2="69" y2="78" className="td-grille" />
            <line x1="51" y1="81.5" x2="69" y2="81.5" className="td-grille" />
            <line x1="51" y1="85" x2="69" y2="85" className="td-grille" />
          </g>
        </g>

        <g transform={`rotate(${turretRelDeg.toFixed(1)} 60 60)`}>
          <path
            d={
              isTiger
                ? 'M 51 42 L 69 42 L 73 48 L 73 68 L 68 74 L 52 74 L 47 68 L 47 48 Z'
                : 'M 53 41 L 67 41 L 71 49 L 70 69 L 65 74 L 55 74 L 50 69 L 49 49 Z'
            }
            className={partClass(turretState, hitTurret, 'td-turret')}
          />
          <g className={partClass(barrelState, hitBarrel)}>
            <rect x="55.5" y="36" width="9" height="10" rx="1" />
            <rect x="58.2" y="13" width="3.6" height="23" />
            <rect x="57.2" y="7" width="5.6" height="6" rx="0.8" />
          </g>
        </g>
      </svg>

      <div className="ehc-hp-track">
        <i style={{ width: `${cam.alive ? hpPct : 0}%` }} />
      </div>
    </aside>
  );
}
