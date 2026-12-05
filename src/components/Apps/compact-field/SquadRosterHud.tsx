import { memo } from 'react';
import type { MatchHudSnapshot } from './compactFieldEngine';
import type { Faction } from './worldMap';

interface Props {
  hud: MatchHudSnapshot;
  playerFaction: Faction;
}

function hpTier(pct: number) {
  if (pct <= 35) return 'is-critical';
  if (pct <= 65) return 'is-warn';
  return 'is-ok';
}

export const SquadRosterHud = memo(function SquadRosterHud({ hud, playerFaction }: Props) {
  const { player } = hud;
  const isInfantry = player.mode === 'infantry';
  const hp = isInfantry ? player.infantryHp : player.hp;
  const maxHp = isInfantry ? player.infantryMaxHp : player.maxHp;
  const pct = maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0;
  const hasModDmg = !isInfantry && (
    player.engineDamaged || player.tracked || player.turretDamaged || player.barrelDamaged
  );
  const label = isInfantry
    ? (player.infantryId === 'azusa' ? 'Azusa' : 'Koharu')
    : player.driverName;

  return (
    <div className={`squad-roster faction-${playerFaction}`} aria-label="Player health status">
      <div className={`squad-row is-me${!player.alive ? ' is-dead' : ''}`}>
        <div className="squad-avatar" aria-hidden="true">
          {!isInfantry ? (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.65">
              <rect x="4" y="13" width="16" height="5" rx="2.2" />
              <path d="M7 13 L9 9 H15 L17 13" />
              <line x1="15" y1="10.5" x2="21.5" y2="10.5" strokeWidth="1.8" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75">
              <circle cx="12" cy="7.5" r="3" />
              <path d="M6.5 19.5 C6.5 15.8 9 13.5 12 13.5 C15 13.5 17.5 15.8 17.5 19.5" />
            </svg>
          )}
          {hasModDmg && player.alive && <i className="squad-mod-dot" />}
        </div>

        <div className="squad-info">
          <div className={`squad-hp-track ${hpTier(pct)}`}>
            <i style={{ width: `${player.alive ? pct : 0}%` }} />
          </div>
          <div className="squad-meta">
            <span className="squad-name">{label}</span>
            <b className="squad-hp-num">
              {player.alive ? `${Math.ceil(hp)}/${maxHp}` : 'KIA'}
            </b>
          </div>
        </div>
      </div>
    </div>
  );
}, (prev, next) => {
  if (prev.playerFaction !== next.playerFaction) return false;
  const a = prev.hud.player;
  const b = next.hud.player;
  return a.alive === b.alive
    && a.mode === b.mode
    && Math.ceil(a.hp) === Math.ceil(b.hp)
    && a.maxHp === b.maxHp
    && Math.ceil(a.infantryHp) === Math.ceil(b.infantryHp)
    && a.infantryMaxHp === b.infantryMaxHp
    && a.engineDamaged === b.engineDamaged
    && a.tracked === b.tracked
    && a.turretDamaged === b.turretDamaged
    && a.barrelDamaged === b.barrelDamaged
    && a.driverName === b.driverName
    && a.infantryId === b.infantryId;
});
