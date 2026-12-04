import type { MatchHudSnapshot } from './compactFieldEngine';
import { keyLabel, type Keybinds } from './keybinds';
import { TANK_SPECS } from './tankActor';

interface Props {
  hud: MatchHudSnapshot;
  keybinds: Keybinds;
  touchMode: boolean;
}

const SHELL_NAMES = {
  t34: '57mm ZIS-4 Armor-Piercing Shell',
  tiger1: '88mm KwK36 Armor-Piercing Shell',
} as const;

const TANK_ROLE_NAMES = {
  t34: 'T-34-57 Medium Tank',
  tiger1: 'Tiger I Heavy Tank',
} as const;

export function VehicleCombatHud({ hud, keybinds, touchMode }: Props) {
  const { player, aim } = hud;
  const isInfantry = player.mode === 'infantry';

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
  const isCannon = aim.activeWeapon === 'cannon';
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
          <div className="vc-hint-row"><span>Leave</span><kbd>{keyLabel(keybinds.tank.vehicle)}</kbd></div>
          <div className="vc-hint-row"><span>Zoom</span><kbd>RMB</kbd></div>
          <div className="vc-hint-row"><span>Perspective</span><kbd>{keyLabel(keybinds.tank.view)}</kbd></div>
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

        <div className={`vc-weapon-card${isCannon && player.barrelDamaged ? ' is-jammed' : ''}`}>
          <div className="vc-weapon-tabs">
            <span className={isCannon ? 'active' : ''}>
              <kbd>{keyLabel(keybinds.tank.primary)}</kbd> CANNON
            </span>
            <span className={!isCannon ? 'active' : ''}>
              <kbd>{keyLabel(keybinds.tank.secondary)}</kbd> MG
            </span>
          </div>

          {isCannon ? (
            <>
              <div className="vc-weapon-main">
                <svg className="vc-shell-svg" viewBox="0 0 68 20" width="58" height="18" aria-hidden="true">
                  <path d="M6 6 H38 L56 10 L38 14 H6 Z" fill="currentColor" opacity="0.92" />
                  <rect x="2" y="5.5" width="3" height="9" fill="currentColor" opacity="0.65" />
                  <line x1="20" y1="6" x2="20" y2="14" stroke="#101419" strokeWidth="1.4" />
                </svg>
                <div className="vc-ammo-readout">
                  {player.barrelDamaged ? (
                    <strong className="is-bad">JAM</strong>
                  ) : reloading ? (
                    <strong className="is-wait">{player.reloadLeft.toFixed(1)}s</strong>
                  ) : (
                    <>
                      <strong>1</strong>
                      <small>/∞</small>
                    </>
                  )}
                </div>
              </div>
              <div className="vc-weapon-sub">
                {player.barrelDamaged ? 'GUN BARREL DAMAGED' : SHELL_NAMES[player.tankId]}
              </div>
              <div className="vc-progress-track">
                <i style={{ width: `${player.barrelDamaged ? 0 : reloadRatio * 100}%` }} />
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
              <div className="vc-weapon-sub">7.62mm Coaxial Machine Gun</div>
              <div className="vc-progress-track is-heat">
                <i style={{ width: `${Math.round(aim.coaxHeat * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
