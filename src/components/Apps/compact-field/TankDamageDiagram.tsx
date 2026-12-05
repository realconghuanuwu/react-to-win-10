import { memo, useEffect, useState } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';
import { keyLabel, type Keybinds } from './keybinds';
import type { ArmorZone } from './tankActor';

interface Props {
  hud: MatchHudSnapshot;
  keybinds: Keybinds;
  touchMode: boolean;
}

type PartSeverity = 'intact' | 'damaged' | 'critical';

function hullSeverityFromHp(hpPct: number): PartSeverity {
  if (hpPct <= 35) return 'critical';
  if (hpPct <= 65) return 'damaged';
  return 'intact';
}

function partClass(
  severity: PartSeverity,
  hit: boolean,
  repairing: boolean,
  extra?: string,
) {
  const classes = ['td-part', `is-${severity}`];
  if (hit) classes.push('is-hit');
  if (repairing && severity !== 'intact') classes.push('is-repairing');
  if (extra) classes.push(extra);
  return classes.join(' ');
}

export const TankDamageDiagram = memo(function TankDamageDiagram({ hud, keybinds, touchMode }: Props) {
  const { player } = hud;
  const [flashZone, setFlashZone] = useState<{ zone: ArmorZone; trackSide: 'left' | 'right' | null } | null>(null);
  const [barrelShake, setBarrelShake] = useState(false);

  useEffect(() => {
    if (player.lastHitSeq <= 0 || !player.lastHitZone) return;
    setFlashZone({ zone: player.lastHitZone, trackSide: player.lastHitTrackSide });
    const timer = window.setTimeout(() => setFlashZone(null), 320);
    return () => window.clearTimeout(timer);
  }, [player.lastHitSeq, player.lastHitZone, player.lastHitTrackSide]);

  useEffect(() => {
    if (player.barrelJamSeq <= 0) return;
    setBarrelShake(true);
    const timer = window.setTimeout(() => setBarrelShake(false), 380);
    return () => window.clearTimeout(timer);
  }, [player.barrelJamSeq]);

  const hpPct = player.maxHp > 0 ? Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100)) : 100;
  const hullState = hullSeverityFromHp(hpPct);
  const engineState: PartSeverity = player.engineDamaged ? 'critical' : 'intact';
  const leftTrackState: PartSeverity = player.leftTrackDamaged
    ? 'critical'
    : player.leftTrackWear > 0
      ? 'damaged'
      : 'intact';
  const rightTrackState: PartSeverity = player.rightTrackDamaged
    ? 'critical'
    : player.rightTrackWear > 0
      ? 'damaged'
      : 'intact';
  const turretState: PartSeverity = player.turretDamaged ? 'critical' : hullState;
  const barrelState: PartSeverity = player.barrelDamaged ? 'critical' : 'intact';

  // Camera forward is locked to 12 o'clock (up). Rotate hull & turret relative to camYaw.
  const hullDeg = ((player.camYaw - player.yaw) * 180) / Math.PI;
  const turretDeg = ((player.camYaw - player.turretYaw) * 180) / Math.PI;
  const isTiger = player.tankId === 'tiger1';

  const hitHull = flashZone?.zone === 'front' || flashZone?.zone === 'side';
  const hitEngine = flashZone?.zone === 'engine';
  const hitLeftTrack = flashZone?.zone === 'tracks' && flashZone.trackSide !== 'right';
  const hitRightTrack = flashZone?.zone === 'tracks' && flashZone.trackSide !== 'left';
  const hitTurret = flashZone?.zone === 'turret';
  const hitBarrel = flashZone?.zone === 'barrel';

  const damagedModules: string[] = [];
  if (player.engineDamaged) damagedModules.push('ENGINE');
  if (player.leftTrackDamaged) damagedModules.push(player.tankId === 'puma' ? 'L-WHEELS' : 'L-TRACK');
  if (player.rightTrackDamaged) damagedModules.push(player.tankId === 'puma' ? 'R-WHEELS' : 'R-TRACK');
  if (player.turretDamaged) damagedModules.push('TURRET');
  if (player.barrelDamaged) damagedModules.push('BARREL');

  const needsRepair = damagedModules.length > 0 || player.hp < player.maxHp;

  return (
    <div
      className={`tank-damage-hud${damagedModules.length > 0 ? ' has-critical' : ''}${player.repairing ? ' is-repairing' : ''}`}
      aria-label="Tank orientation and module damage diagram"
    >
      <svg
        className="tank-damage-svg"
        viewBox="0 0 120 120"
        width="108"
        height="108"
        aria-hidden="true"
      >
        {/* Hull, Tracks & Rear Engine — rotates relative to camera direction */}
        <g transform={`rotate(${hullDeg.toFixed(1)} 60 60)`}>
          {/* Left Track */}
          <path
            d={
              isTiger
                ? 'M 33 27 L 36 22 L 42 22 L 42 96 L 37 98 L 33 93 Z'
                : 'M 36 26 L 39 22 L 43 22 L 43 95 L 38 97 L 36 93 Z'
            }
            className={partClass(leftTrackState, hitLeftTrack, player.repairing)}
          />
          {/* Right Track */}
          <path
            d={
              isTiger
                ? 'M 78 22 L 84 22 L 87 27 L 87 93 L 83 98 L 78 96 Z'
                : 'M 77 22 L 81 22 L 84 26 L 84 93 L 82 97 L 77 95 Z'
            }
            className={partClass(rightTrackState, hitRightTrack, player.repairing)}
          />

          {/* Main Hull Chassis */}
          <path
            d={
              isTiger
                ? 'M 42 25 L 78 25 L 78 93 L 42 93 Z'
                : 'M 43 28 L 48 23 L 72 23 L 77 28 L 77 92 L 43 92 Z'
            }
            className={partClass(hullState, hitHull, player.repairing)}
          />
          {/* Front Glacis Plate Line */}
          <line
            x1={isTiger ? 43 : 44}
            y1="34"
            x2={isTiger ? 77 : 76}
            y2="34"
            className={`td-detail is-${hullState}`}
          />
          {/* Front direction chevron on glacis */}
          <path
            d="M 56 30 L 60 27 L 64 30"
            className={`td-detail is-${hullState}`}
          />

          {/* Rear Engine Compartment */}
          <g className={partClass(engineState, hitEngine, player.repairing)}>
            <rect x="46" y="74" width="28" height="15" rx="1.5" />
            <line x1="51" y1="78" x2="69" y2="78" className="td-grille" />
            <line x1="51" y1="81.5" x2="69" y2="81.5" className="td-grille" />
            <line x1="51" y1="85" x2="69" y2="85" className="td-grille" />
          </g>
        </g>

        {/* Turret & Main Cannon — tracks real turretWorldYaw relative to camera */}
        <g transform={`rotate(${turretDeg.toFixed(1)} 60 60)`}>
          {/* Turret Housing */}
          <path
            d={
              isTiger
                ? 'M 51 42 L 69 42 L 73 48 L 73 68 L 68 74 L 52 74 L 47 68 L 47 48 Z'
                : 'M 53 41 L 67 41 L 71 49 L 70 69 L 65 74 L 55 74 L 50 69 L 49 49 Z'
            }
            className={partClass(turretState, hitTurret, player.repairing, 'td-turret')}
          />

          {/* Gun Mantlet + Cannon Barrel */}
          <g className={partClass(barrelState, hitBarrel, player.repairing, barrelShake ? 'is-jammed' : undefined)}>
            {/* Mantlet */}
            <rect x="55.5" y="36" width="9" height="10" rx="1" />
            {/* Barrel Tube */}
            <rect x="58.2" y="13" width="3.6" height="23" />
            {/* Muzzle Brake / Tip */}
            <rect x="57.2" y="7" width="5.6" height="6" rx="0.8" />
          </g>
        </g>
      </svg>

      {damagedModules.length > 0 && (
        <div className="tank-damage-badges" role="status" aria-live="polite">
          {damagedModules.map((label) => (
            <span key={label} className="td-badge is-critical">
              {label}
            </span>
          ))}
        </div>
      )}

      {needsRepair && !player.repairing && !touchMode && (
        <div className="td-repair-hint">
          <kbd>{keyLabel(keybinds.tank.repair)}</kbd>
          <span>REPAIR</span>
        </div>
      )}
    </div>
  );
}, (prev, next) => {
  if (prev.touchMode !== next.touchMode || prev.keybinds !== next.keybinds) return false;
  const a = prev.hud.player;
  const b = next.hud.player;
  return a.tankId === b.tankId
    && Math.ceil(a.hp) === Math.ceil(b.hp)
    && a.maxHp === b.maxHp
    && a.repairing === b.repairing
    && a.engineDamaged === b.engineDamaged
    && a.leftTrackDamaged === b.leftTrackDamaged
    && a.rightTrackDamaged === b.rightTrackDamaged
    && a.turretDamaged === b.turretDamaged
    && a.barrelDamaged === b.barrelDamaged
    && (a.leftTrackWear > 0) === (b.leftTrackWear > 0)
    && (a.rightTrackWear > 0) === (b.rightTrackWear > 0)
    && a.lastHitSeq === b.lastHitSeq
    && a.barrelJamSeq === b.barrelJamSeq
    && Math.round(((a.camYaw - a.yaw) * 180) / Math.PI) === Math.round(((b.camYaw - b.yaw) * 180) / Math.PI)
    && Math.round(((a.camYaw - a.turretYaw) * 180) / Math.PI) === Math.round(((b.camYaw - b.turretYaw) * 180) / Math.PI);
});
