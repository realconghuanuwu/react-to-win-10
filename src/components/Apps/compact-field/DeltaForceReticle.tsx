import { useEffect, useState } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';

interface Props {
  hud: MatchHudSnapshot;
}

const PEN_COLORS = {
  none: '#ffffff',
  green: '#6ee86e',
  amber: '#ffbe47',
  red: '#ff5d52',
} as const;

const RING_CIRCUMFERENCE = 2 * Math.PI * 13;

export function DeltaForceReticle({ hud }: Props) {
  const { aim, player } = hud;
  const [hitFlash, setHitFlash] = useState(false);
  const [hitLabelVisible, setHitLabelVisible] = useState(false);
  const [barrelJamFlash, setBarrelJamFlash] = useState(false);
  const [ammoAlertText, setAmmoAlertText] = useState<string | null>(null);

  useEffect(() => {
    if (aim.hitSeq <= 0) return;
    setHitFlash(true);
    setHitLabelVisible(true);
    const xTimer = window.setTimeout(() => setHitFlash(false), 360);
    const labelTimer = window.setTimeout(() => setHitLabelVisible(false), 1850);
    return () => {
      window.clearTimeout(xTimer);
      window.clearTimeout(labelTimer);
    };
  }, [aim.hitSeq]);

  useEffect(() => {
    if (player.barrelJamSeq <= 0) return;
    setBarrelJamFlash(true);
    const id = window.setTimeout(() => setBarrelJamFlash(false), 900);
    return () => window.clearTimeout(id);
  }, [player.barrelJamSeq]);

  useEffect(() => {
    if (player.ammoEmptySeq <= 0) return;
    setAmmoAlertText('OUT OF AMMO — RESUPPLY AT NEAREST AMMO CRATE');
    const id = window.setTimeout(() => setAmmoAlertText(null), 1400);
    return () => window.clearTimeout(id);
  }, [player.ammoEmptySeq]);

  useEffect(() => {
    if (player.ammoNeedCrateSeq <= 0) return;
    setAmmoAlertText('MOVE TO NEAREST AMMO CRATE TO SWITCH AP / HE');
    const id = window.setTimeout(() => setAmmoAlertText(null), 1500);
    return () => window.clearTimeout(id);
  }, [player.ammoNeedCrateSeq]);

  if (player.mode === 'infantry') {
    const aimMode = player.infantryAimMode;
    return (
      <div className={`df-reticle-layer${aimMode === 'ads' ? ' is-1p is-zoomed' : ' is-3p'}`} aria-hidden="true">
        {aimMode === 'soft' && (
          <div className="df-center-reticle" style={{ color: '#ffffff' }}>
            <svg width="22" height="22" viewBox="0 0 22 22">
              <line x1="11" y1="2" x2="11" y2="7" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
              <line x1="11" y1="15" x2="11" y2="20" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
              <line x1="2" y1="11" x2="7" y2="11" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
              <line x1="15" y1="11" x2="20" y2="11" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
              <circle cx="11" cy="11" r="1.5" fill="#ffd43b" />
            </svg>
          </div>
        )}

        {aimMode === 'ads' && (
          <>
            <div className="df-telemetry-frame">
              <div className="df-distance-bar">
                <span className="df-distance-line left" />
                <div className="df-distance-readout">
                  <strong>{aim.distanceMeters}<span>M</span></strong>
                  <small>AT4 Range</small>
                </div>
                <span className="df-distance-line right" />
              </div>
            </div>
            <div className="df-center-reticle" style={{ color: '#ffbe47' }}>
              <svg width="76" height="76" viewBox="0 0 76 76">
                <circle cx="38" cy="38" r="32" fill="none" stroke="rgba(255, 255, 255, 0.35)" strokeWidth="1.2" />
                <line x1="6" y1="38" x2="28" y2="38" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
                <line x1="48" y1="38" x2="70" y2="38" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
                <line x1="38" y1="6" x2="38" y2="28" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
                <line x1="38" y1="45" x2="38" y2="70" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
                <line x1="32" y1="48" x2="44" y2="48" stroke="rgba(255,212,59,0.75)" strokeWidth="1.2" />
                <line x1="34" y1="56" x2="42" y2="56" stroke="rgba(255,212,59,0.65)" strokeWidth="1.2" />
                <circle cx="38" cy="38" r="1.8" fill="#ff5d52" />
              </svg>
            </div>
          </>
        )}

        <span className="df-zoom-badge">
          {aimMode === 'ads' ? 'AT4 · ADS' : aimMode === 'soft' ? 'SOFT AIM' : 'NO-SCOPE'}
        </span>
      </div>
    );
  }

  const isFirstPerson = aim.viewMode === '1p' || aim.zoomed;
  const penColor = PEN_COLORS[aim.penState];
  const reloadRatio = player.reloadSeconds > 0
    ? 1 - Math.max(0, Math.min(1, player.reloadLeft / player.reloadSeconds))
    : 1;
  const reloading = player.reloadLeft > 0;
  const showReload = aim.activeWeapon === 'cannon' && reloading;
  const speedInt = Math.round(Math.abs(player.speedKmh));
  const speedRatio = Math.max(0, Math.min(1, speedInt / 60));
  const angleClamped = Math.max(-12, Math.min(34, aim.barrelElevationDeg));
  const angleRatio = (angleClamped + 12) / 46;

  return (
    <div className={`df-reticle-layer${isFirstPerson ? ' is-1p' : ' is-3p'}${aim.zoomed ? ' is-zoomed' : ''}`} aria-hidden="true">
      {/* 1P / Optic Zoom Telemetry Frame (Distance, KPH, Angle) */}
      {isFirstPerson && (
        <div className="df-telemetry-frame">
          <div className="df-distance-bar">
            <span className="df-distance-line left" />
            <div className="df-distance-readout">
              <strong>{aim.distanceMeters}<span>M</span></strong>
              <small>Distance</small>
            </div>
            <span className="df-distance-line right" />
          </div>

          <div className="df-side-scale left">
            <div className="df-scale-header">
              <strong>{speedInt}</strong>
              <small>KPH</small>
            </div>
            <div className="df-scale-track">
              <div className="df-scale-ticks">
                <span /><span /><span /><span /><span /><span /><span />
              </div>
              <div className="df-scale-fill" style={{ height: `${speedRatio * 100}%` }} />
              <div className="df-scale-badge" style={{ bottom: `${speedRatio * 100}%` }}>
                <span>{speedInt}</span>
                <i />
              </div>
            </div>
          </div>

          <div className="df-side-scale right">
            <div className="df-scale-header">
              <strong>{aim.barrelElevationDeg}</strong>
              <small>Angle</small>
            </div>
            <div className="df-scale-track">
              <div className="df-scale-ticks">
                <span /><span /><span /><span /><span /><span /><span />
              </div>
              <div className="df-scale-badge right" style={{ bottom: `${angleRatio * 100}%` }}>
                <i />
                <span>{aim.barrelElevationDeg}°</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Center Aim Crosshair (3P compact brackets vs 1P wide tactical frame) */}
      <div className="df-center-reticle" style={{ color: penColor }}>
        <div className={`df-brackets${isFirstPerson ? ' wide' : ''}`}>
          <i className="tl" /><i className="tr" />
          <i className="bl" /><i className="br" />
          {!isFirstPerson && <span className="tick top" />}
          <span className="tick left" />
          <span className="tick right" />
        </div>

        <div className="df-tank-aim">
          <svg className="df-reload-ring" width="32" height="32" viewBox="0 0 32 32">
            <circle cx="16" cy="16" r="13" fill="none" stroke="rgba(255, 214, 70, 0.2)" strokeWidth="2" />
            <circle
              cx="16"
              cy="16"
              r="13"
              fill="none"
              stroke={showReload ? '#ffd43b' : 'rgba(255, 255, 255, 0.45)'}
              strokeWidth={showReload ? '2.2' : '1.2'}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={showReload ? RING_CIRCUMFERENCE * (1 - reloadRatio) : 0}
              strokeLinecap="round"
              transform="rotate(-90 16 16)"
            />
            <circle cx="16" cy="16" r="1.8" fill={penColor} />
          </svg>
          <svg className="df-drop-chevrons" width="16" height="18" viewBox="0 0 16 18">
            <path d="M4 7 L8 3 L12 7" fill="none" stroke="rgba(255,255,255,0.88)" strokeWidth="1.4" />
            <path d="M4 13 L8 9 L12 13" fill="none" stroke="rgba(255,255,255,0.62)" strokeWidth="1.3" />
          </svg>
        </div>

        {aim.targetDriver && (
          <div className="df-target-tag" style={{ color: aim.targetDriver.hostile ? PEN_COLORS.red : PEN_COLORS.green }}>
            {aim.targetDriver.name}
          </div>
        )}

        {(hitFlash || hitLabelVisible) && (
          <div className={`df-hitmarker${aim.hitKilled ? ' kill' : ''}`}>
            {hitFlash && (
              <svg width="34" height="34" viewBox="0 0 34 34">
                <line x1="6" y1="6" x2="12" y2="12" stroke="currentColor" strokeWidth="2.2" />
                <line x1="28" y1="6" x2="22" y2="12" stroke="currentColor" strokeWidth="2.2" />
                <line x1="6" y1="28" x2="12" y2="22" stroke="currentColor" strokeWidth="2.2" />
                <line x1="28" y1="28" x2="22" y2="22" stroke="currentColor" strokeWidth="2.2" />
              </svg>
            )}
            {hitLabelVisible && aim.hitTargetName && (
              <span className="df-hit-label">
                {aim.hitKilled
                  ? `VEHICLE DESTROYED · ${aim.hitTargetName}`
                  : `HIT · ${aim.hitTargetName}${aim.hitZone ? ` · ${aim.hitZone.toUpperCase()}` : ''}`}
              </span>
            )}
          </div>
        )}
      </div>

      {/* The weapon indicator follows the barrel or the end of its firing arc. */}
      {aim.barrelBlock === 'offscreen' && <span className="df-barrel-block-label">BARREL BLOCKED</span>}
      {aim.barrelBlock && aim.barrelBlock !== 'offscreen' && (
        <div
          className="df-barrel-block"
          style={{ left: aim.barrelBlock.x, top: aim.barrelBlock.y }}
          role="img"
          aria-label="Barrel blocked"
        >
          <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
            <circle cx="9" cy="9" r="7" />
            <path d="M6.5 6.5l5 5m0-5l-5 5" />
          </svg>
        </div>
      )}
      {!aim.barrelBlock && !aim.barrelAligned && (
        <div
          className="df-gun-lag"
          style={{ left: `${aim.gunX}px`, top: `${aim.gunY}px`, color: penColor }}
        >
          <span />
        </div>
      )}

      {barrelJamFlash && <span className="df-barrel-jam-alert">GUN BARREL DAMAGED — REPAIR</span>}
      {!barrelJamFlash && ammoAlertText && <span className="df-barrel-jam-alert">{ammoAlertText}</span>}
    </div>
  );
}
