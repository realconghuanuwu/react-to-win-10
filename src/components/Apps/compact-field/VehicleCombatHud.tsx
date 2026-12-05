import { memo } from 'react';
import { INFANTRY_ENABLED, type MatchHudSnapshot } from './compactFieldEngine';
import { keyLabel, type Keybinds } from './keybinds';
import { PLANE_SPECS } from './planeActor';
import { TANK_SPECS } from './tankActor';

interface Props {
  hud: MatchHudSnapshot;
  keybinds: Keybinds;
  touchMode: boolean;
}

const SHELL_NAMES = {
  puma: {
    ap: '50mm PzGr 39 AP Shell',
    he: '50mm Sprgr. 38 HE Shell',
  },
  t34: {
    ap: '57mm ZIS-4 AP Shell',
    he: '57mm O-271U HE Shell',
  },
  is2: {
    ap: '122mm BR-471 AP Shell',
    he: '122mm OF-471 HE Shell',
  },
  kv2: {
    ap: '152mm PB-35 AP Shell',
    he: '152mm OF-530 HE Shell',
  },
  bt7: {
    ap: '45mm BR-240 AP Shell',
    he: '45mm O-240 HE Shell',
  },
  pz4h: {
    ap: '75mm PzGr 39 AP Shell',
    he: '75mm Sprgr. L/4.5 HE Shell',
  },
  tiger1: {
    ap: '88mm KwK36 AP Shell',
    he: '88mm Sprgr. L/4.5 HE Shell',
  },
} as const;

const TANK_ROLE_NAMES = {
  puma: 'Sd.Kfz.234/2 Puma Light Tank',
  t34: 'T-34-57 Medium Tank',
  is2: 'IS-2 (1944) Heavy Tank',
  kv2: 'KV-2 Heavy Tank',
  bt7: 'BT-7 Light Tank',
  pz4h: 'Panzer IV H Medium Tank',
  tiger1: 'Tiger I Heavy Tank',
} as const;

export const VehicleCombatHud = memo(function VehicleCombatHud({ hud, keybinds, touchMode }: Props) {
  const { player, aim } = hud;
  const isInfantry = player.mode === 'infantry';

  if (player.mode === 'plane') {
    const planeSpec = PLANE_SPECS[player.planeId ?? 'bf109k4'];
    const mgSpec = planeSpec.weapons.mg;
    const cannonSpec = planeSpec.weapons.cannon;
    const isCannon = player.planeWeapon === 'cannon';
    const reloading = player.planeCannonReloadLeft > 0;
    const reloadRatio = player.planeCannonReloadSeconds > 0
      ? 1 - Math.max(0, Math.min(1, player.planeCannonReloadLeft / player.planeCannonReloadSeconds))
      : 1;
    return (
      <div className="vehicle-combat-hud is-tank is-plane" aria-label="Aircraft combat HUD">
        {!touchMode && (
          <div className="vc-hints">
            <div className="vc-hint-row"><span>Throttle / WEP</span><kbd>{keyLabel(keybinds.plane.throttleUp)}</kbd><kbd>{keyLabel(keybinds.plane.throttleDown)}</kbd></div>
            <div className="vc-hint-row"><span>Manual Roll</span><kbd>{keyLabel(keybinds.plane.rollLeft)}</kbd><kbd>{keyLabel(keybinds.plane.rollRight)}</kbd></div>
            <div className="vc-hint-row"><span>Reload Cannons</span><kbd>{keyLabel(keybinds.plane.reload)}</kbd></div>
            <div className="vc-hint-row"><span>Zoom / Cam</span><kbd>RMB</kbd><kbd>{keyLabel(keybinds.plane.view)}</kbd></div>
            <div className="vc-hint-row"><span>Free Look</span><kbd>Alt</kbd></div>
            <div className="vc-seat-row">
              <span>{player.driverName}</span>
              <span className="vc-seat-badge">AIR</span>
            </div>
          </div>
        )}

        <div className="vc-vehicle-title">
          <strong>{planeSpec.label.toUpperCase()} · {planeSpec.roleLabel}</strong>
          <span>{Math.round(player.speedKmh)} KM/H · ALT {player.planeAltitudeMeters}M</span>
        </div>

        <div className="vc-bottom-row">
          <div className="vc-weapon-card">
            <div className="vc-weapon-tabs">
              <span className={!isCannon ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.plane.primary)}</kbd> {mgSpec.shortLabel}
              </span>
              <span className={isCannon ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.plane.secondary)}</kbd> {cannonSpec.shortLabel}
              </span>
            </div>

            {isCannon ? (
              <>
                <div className="vc-weapon-main">
                  <div className="vc-shell-visual">
                    <span className="vc-shell-badge is-he">HE</span>
                  </div>
                  <div className={`vc-ammo-readout${player.planeCannonAmmo <= 25 ? ' is-low' : ''}`}>
                    <strong>{player.planeCannonAmmo}</strong>
                    <span>/ {player.planeCannonMaxAmmo}</span>
                  </div>
                </div>
                <div className="vc-weapon-foot">
                  <span className="vc-caliber">{cannonSpec.label}</span>
                  <span className={`vc-status${reloading ? ' is-reloading' : ''}`}>
                    {reloading ? `RELOAD ${player.planeCannonReloadLeft.toFixed(1)}s` : 'READY'}
                  </span>
                </div>
                <div className="vc-progress-track">
                  <div className="vc-progress-fill" style={{ width: `${(reloading ? reloadRatio : 1) * 100}%` }} />
                </div>
              </>
            ) : (
              <>
                <div className="vc-weapon-main">
                  <div className="vc-mg-label">{mgSpec.label}</div>
                  <div className={`vc-ammo-readout${player.planeMgOverheated ? ' is-low' : ''}`}>
                    <strong>{player.planeMgOverheated ? 'HOT' : '∞'}</strong>
                  </div>
                </div>
                <div className="vc-weapon-foot">
                  <span className="vc-caliber">{mgSpec.caliberLabel}</span>
                  <span className={`vc-status${player.planeMgOverheated ? ' is-reloading' : ''}`}>
                    {player.planeMgOverheated ? 'OVERHEATED' : `${Math.round(player.planeMgHeat * 100)}% HEAT`}
                  </span>
                </div>
                <div className="vc-progress-track">
                  <div
                    className={`vc-progress-fill${player.planeMgOverheated ? ' is-danger' : ''}`}
                    style={{ width: `${Math.min(100, player.planeMgHeat * 100)}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isInfantry) {
    const rifleName = player.infantryId === 'azusa' ? 'AK-47 Assault Rifle' : 'M4A1 Carbine';
    const rifleShort = player.infantryId === 'azusa' ? 'AK-47' : 'M4A1';
    const at4Reloading = player.infantryReloadLeft > 0;
    const at4Ratio = player.infantryReloadSeconds > 0
      ? 1 - Math.max(0, Math.min(1, player.infantryReloadLeft / player.infantryReloadSeconds))
      : 1;
    const stanceLabel = player.infantryStance === 'prone'
      ? 'PRONE'
      : player.infantryStance === 'crouch'
        ? 'CROUCHING'
        : 'STANDING';

    return (
      <div className="vehicle-combat-hud is-infantry" aria-label="Infantry combat HUD">
        {!touchMode && (
          <div className="vc-hints">
            <div className="vc-hint-row"><span>Crouch</span><kbd>{keyLabel(keybinds.infantry.view)}</kbd></div>
            <div className="vc-hint-row"><span>Prone</span><kbd>{keyLabel(keybinds.infantry.prone)}</kbd></div>
            <div className="vc-hint-row"><span>Chat / Radio</span><kbd>{keyLabel(keybinds.shared.chat)}</kbd><kbd>{keyLabel(keybinds.shared.radio)}</kbd></div>
          </div>
        )}

        <div className="vc-vehicle-title">
          <strong>{player.infantryId === 'azusa' ? 'AZUSA' : 'KOHARU'}</strong>
          <span>{stanceLabel}</span>
        </div>

        <div className="vc-bottom-row">
          <div className="vc-weapon-card">
            <div className="vc-weapon-tabs">
              <span className={player.infantryWeapon === 'rifle' ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.infantry.primary)}</kbd> {rifleShort}
              </span>
              <span className={player.infantryWeapon === 'at4' ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.infantry.secondary)}</kbd> AT4
              </span>
            </div>

            {player.infantryWeapon === 'rifle' ? (
              <>
                <div className="vc-weapon-main">
                  <svg className="vc-shell-svg" viewBox="0 0 64 20" width="54" height="18" aria-hidden="true">
                    <path d="M8 10 H44 L50 8 H58 V11 H48 L44 13 H34 L32 17 H27 L28 13 H16 L10 15 H6 V11 Z" fill="currentColor" opacity="0.9" />
                  </svg>
                  <div className="vc-ammo-readout">
                    <strong>AUTO</strong>
                    <small>/∞</small>
                  </div>
                </div>
                <div className="vc-weapon-sub">{rifleName}</div>
                <div className="vc-progress-track"><i style={{ width: '100%' }} /></div>
              </>
            ) : (
              <>
                <div className="vc-weapon-main">
                  <svg className="vc-shell-svg" viewBox="0 0 64 20" width="54" height="18" aria-hidden="true">
                    <path d="M6 7 H46 L58 10 L46 13 H6 Z" fill="currentColor" opacity="0.9" />
                    <rect x="4" y="6" width="4" height="8" fill="currentColor" opacity="0.65" />
                  </svg>
                  <div className="vc-ammo-readout">
                    <strong className={at4Reloading ? 'is-wait' : ''}>
                      {at4Reloading ? `${player.infantryReloadLeft.toFixed(1)}s` : '1'}
                    </strong>
                    <small>/∞</small>
                  </div>
                </div>
                <div className="vc-weapon-sub">AT4 84mm Anti-Tank Launcher</div>
                <div className="vc-progress-track"><i style={{ width: `${at4Ratio * 100}%` }} /></div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const tankSpec = TANK_SPECS[player.tankId];
  const hasTurretMg = Boolean(tankSpec.turretMachineGunLabel);
  const hasRearMg = Boolean(tankSpec.rearMachineGunArc);
  const hasHullMg = Boolean(tankSpec.hullMachineGunArc);
  const weaponCount = 2 + Number(hasTurretMg || hasRearMg) + Number(hasHullMg);
  const isCannon = aim.activeWeapon === 'cannon';
  const isTurretMg = aim.activeWeapon === 'turret_mg';
  const isRearMg = aim.activeWeapon === 'rear_mg';
  const isHullMg = aim.activeWeapon === 'hull_mg';
  const reloading = player.reloadLeft > 0;
  const reloadRatio = player.reloadSeconds > 0
    ? 1 - Math.max(0, Math.min(1, player.reloadLeft / player.reloadSeconds))
    : 1;
  const hasAnyDamage = player.engineDamaged
    || player.leftTrackDamaged
    || player.rightTrackDamaged
    || player.turretDamaged
    || player.barrelDamaged
    || player.hp < player.maxHp;

  return (
    <div className="vehicle-combat-hud is-tank" aria-label="Tank combat HUD">
      {!touchMode && (
        <div className="vc-hints">
          {INFANTRY_ENABLED && (
            <div className="vc-hint-row"><span>Leave</span><kbd>{keyLabel(keybinds.tank.vehicle)}</kbd></div>
          )}
          <div className="vc-hint-row"><span>Switch AP/HE (Crate)</span><kbd>{keyLabel(keybinds.tank.switchAmmo)}</kbd></div>
          <div className="vc-hint-row"><span>Zoom</span><kbd>RMB</kbd></div>
          <div className="vc-hint-row"><span>Perspective</span><kbd>{keyLabel(keybinds.tank.view)}</kbd></div>
          <div className="vc-hint-row"><span>Free Look</span><kbd>Alt</kbd></div>
          <div className="vc-hint-row"><span>Chat / Radio</span><kbd>{keyLabel(keybinds.shared.chat)}</kbd><kbd>{keyLabel(keybinds.shared.radio)}</kbd></div>
          <div className="vc-seat-row">
            <span>{player.driverName}</span>
            <span className="vc-seat-badge">1</span>
          </div>
        </div>
      )}

      <div className="vc-vehicle-title">
        <strong>{TANK_ROLE_NAMES[player.tankId]}</strong>
        <span>{Math.round(Math.abs(player.speedKmh))} KM/H</span>
      </div>

      <div className="vc-bottom-row">
        {!touchMode && (
          <div className="vc-gadgets" aria-label="Tank countermeasures and repair">
            <div
              className={`vc-gadget-tile${player.smokeUsed ? ' is-used' : ' is-ready'}`}
              title={tankSpec.smoke === 'launcher' ? 'Smoke Grenades' : 'Exhaust Smoke'}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 16.5a3.5 3.5 0 0 1 .4-6.97A5 5 0 0 1 15.2 8.2a3.8 3.8 0 0 1 3.8 3.8c0 2.1-1.7 3.8-3.8 3.8H6.2" />
                <path d="M7 19.5h8" opacity="0.7" />
              </svg>
              <kbd className="vc-tile-key">{keyLabel(keybinds.tank.smoke)}</kbd>
            </div>

            <div
              className={`vc-gadget-tile${player.repairing ? ' is-active' : hasAnyDamage ? ' is-alert' : ' is-ready'}`}
              title="Field Repair"
            >
              {player.repairing && (
                <i className="vc-tile-fill" style={{ height: `${player.repairProgress * 100}%` }} />
              )}
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
              <kbd className="vc-tile-key">{keyLabel(keybinds.tank.repair)}</kbd>
            </div>
          </div>
        )}

        <div className={`vc-weapon-card${weaponCount >= 4 ? ' has-four-weapons' : weaponCount === 3 ? ' has-three-weapons' : ''}${isCannon && (player.barrelDamaged || player.ammoCount <= 0) ? ' is-jammed' : ''}`}>
          <div className="vc-weapon-tabs">
            <span className={isCannon ? 'active' : ''}>
              <kbd>{keyLabel(keybinds.tank.primary)}</kbd> CANNON
            </span>
            <span className={aim.activeWeapon === 'coax' ? 'active' : ''}>
              <kbd>{keyLabel(keybinds.tank.secondary)}</kbd> {tankSpec.machineGunShortLabel}
            </span>
            {hasTurretMg && (
              <span className={isTurretMg ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.tank.tertiary)}</kbd> COAX
              </span>
            )}
            {hasRearMg && (
              <span className={isRearMg ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.tank.tertiary)}</kbd> REAR MG
              </span>
            )}
            {hasHullMg && (
              <span className={isHullMg ? 'active' : ''}>
                <kbd>{keyLabel(keybinds.tank.quaternary)}</kbd> BOW
              </span>
            )}
          </div>

          {isCannon ? (
            <>
              <div className="vc-weapon-main">
                <div className="vc-shell-visual">
                  <span className={`vc-shell-badge is-${player.shellType}`}>
                    {player.shellType.toUpperCase()}
                  </span>
                  <svg className="vc-shell-svg" viewBox="0 0 68 20" width="50" height="16" aria-hidden="true">
                    {player.shellType === 'he' ? (
                      <>
                        <path d="M6 5 H36 Q52 5 60 10 Q52 15 36 15 H6 Z" fill="#ffb84d" opacity="0.95" />
                        <rect x="2" y="5.5" width="3" height="9" fill="#ffd98a" opacity="0.7" />
                        <rect x="24" y="5" width="5" height="10" fill="#d94e28" opacity="0.9" />
                      </>
                    ) : (
                      <>
                        <path d="M6 6 H38 L56 10 L38 14 H6 Z" fill="currentColor" opacity="0.92" />
                        <rect x="2" y="5.5" width="3" height="9" fill="currentColor" opacity="0.65" />
                        <line x1="20" y1="6" x2="20" y2="14" stroke="#101419" strokeWidth="1.4" />
                      </>
                    )}
                  </svg>
                </div>
                <div className="vc-ammo-readout">
                  {player.barrelDamaged ? (
                    <strong className="is-bad">JAM</strong>
                  ) : player.ammoCount <= 0 ? (
                    <>
                      <strong className="is-bad">0</strong>
                      <small>/{player.maxAmmo}</small>
                    </>
                  ) : reloading ? (
                    <>
                      <strong className="is-wait">{player.reloadLeft.toFixed(1)}s</strong>
                      <small>{player.ammoCount}/{player.maxAmmo}</small>
                    </>
                  ) : (
                    <>
                      <strong className={player.ammoCount <= 5 ? 'is-wait' : ''}>{player.ammoCount}</strong>
                      <small>/{player.maxAmmo}</small>
                    </>
                  )}
                </div>
              </div>
              <div className="vc-weapon-sub">
                {player.barrelDamaged
                  ? 'GUN BARREL DAMAGED'
                  : player.ammoCount <= 0
                    ? 'OUT OF AMMO · RESUPPLY AT CRATE'
                    : SHELL_NAMES[player.tankId][player.shellType]}
              </div>
              <div className="vc-progress-track">
                <i style={{ width: `${player.barrelDamaged || player.ammoCount <= 0 ? 0 : reloadRatio * 100}%` }} />
              </div>
            </>
          ) : (
            <>
              <div className="vc-weapon-main">
                <svg className="vc-shell-svg" viewBox="0 0 68 20" width="58" height="18" aria-hidden="true">
                  <rect x="6" y="6" width="8" height="8" rx="1" fill="currentColor" opacity="0.85" />
                  <rect x="17" y="6" width="8" height="8" rx="1" fill="currentColor" opacity="0.85" />
                  <rect x="28" y="6" width="8" height="8" rx="1" fill="currentColor" opacity="0.85" />
                  <rect x="39" y="6" width="8" height="8" rx="1" fill="currentColor" opacity="0.85" />
                  <path d="M50 6 H58 L64 10 L58 14 H50 Z" fill="currentColor" opacity="0.95" />
                </svg>
                <div className="vc-ammo-readout">
                  <strong className={aim.coaxOverheated ? 'is-bad' : ''}>
                    {aim.coaxOverheated ? 'HOT' : '∞'}
                  </strong>
                </div>
              </div>
              <div className="vc-weapon-sub">
                {isTurretMg
                  ? (tankSpec.turretMachineGunLabel ?? '7.92mm Coaxial MG')
                  : isRearMg
                    ? (tankSpec.rearMachineGunLabel ?? '7.62mm Rear Turret MG')
                    : isHullMg
                      ? (tankSpec.hullMachineGunLabel ?? '7.92mm Bow Hull MG')
                      : tankSpec.machineGunLabel}
              </div>
              <div className="vc-progress-track is-heat">
                <i style={{ width: `${Math.round(aim.coaxHeat * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}, (prev, next) => {
  if (prev.touchMode !== next.touchMode || prev.keybinds !== next.keybinds) return false;
  const a = prev.hud.player;
  const b = next.hud.player;
  const aa = prev.hud.aim;
  const ba = next.hud.aim;
  return a.mode === b.mode
    && a.tankId === b.tankId
    && a.driverName === b.driverName
    && Math.round(Math.abs(a.speedKmh)) === Math.round(Math.abs(b.speedKmh))
    && aa.activeWeapon === ba.activeWeapon
    && a.shellType === b.shellType
    && a.ammoCount === b.ammoCount
    && a.maxAmmo === b.maxAmmo
    && Math.round(a.reloadLeft * 20) === Math.round(b.reloadLeft * 20)
    && a.reloadSeconds === b.reloadSeconds
    && Math.round(aa.coaxHeat * 100) === Math.round(ba.coaxHeat * 100)
    && aa.coaxOverheated === ba.coaxOverheated
    && a.smokeUsed === b.smokeUsed
    && a.repairing === b.repairing
    && Math.round(a.repairProgress * 100) === Math.round(b.repairProgress * 100)
    && a.engineDamaged === b.engineDamaged
    && a.leftTrackDamaged === b.leftTrackDamaged
    && a.rightTrackDamaged === b.rightTrackDamaged
    && a.turretDamaged === b.turretDamaged
    && a.barrelDamaged === b.barrelDamaged
    && (a.hp < a.maxHp) === (b.hp < b.maxHp)
    && a.infantryWeapon === b.infantryWeapon
    && a.infantryStance === b.infantryStance
    && Math.round(a.infantryReloadLeft * 10) === Math.round(b.infantryReloadLeft * 10)
    && a.planeWeapon === b.planeWeapon
    && a.planeAltitudeMeters === b.planeAltitudeMeters
    && a.planeThrottlePct === b.planeThrottlePct
    && a.planeWep === b.planeWep
    && Math.round(a.planeMgHeat * 100) === Math.round(b.planeMgHeat * 100)
    && a.planeMgOverheated === b.planeMgOverheated
    && a.planeCannonAmmo === b.planeCannonAmmo
    && Math.round(a.planeCannonReloadLeft * 10) === Math.round(b.planeCannonReloadLeft * 10);
});
