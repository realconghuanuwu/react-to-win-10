import type { MatchHudSnapshot } from './compactFieldEngine';

interface Props {
  hud: MatchHudSnapshot;
  pointerPx: { x: number; y: number } | null;
}

const PEN_COLORS = {
  none: '#d8ec94',
  green: '#6ee86e',
  amber: '#ffbe47',
  red: '#ff5d52',
} as const;

const RANGE_TICKS = [50, 100, 150, 200, 250, 300, 350, 400] as const;

export function WotReticle({ hud, pointerPx }: Props) {
  const { aim, player } = hud;
  const penColor = PEN_COLORS[aim.penState];
  const reloadText = player.reloadLeft > 0 ? `${player.reloadLeft.toFixed(1)}s` : 'RDY';
  const reloadColor = player.reloadLeft <= 0 ? '#77e877' : '#ffb84d';

  return (
    <div className={`wot-reticle-layer${aim.sniper ? ' is-sniper' : ''}`} aria-hidden="true">
      {aim.sniper && (
        <div className="wot-sniper-scope">
          <div className="wot-scope-h" />
          <div className="wot-scope-v" />
          <div className="wot-scope-ticks">
            <span /><span /><span /><span />
          </div>

          <div className="wot-scope-range-ladder">
            {RANGE_TICKS.map((meters, idx) => {
              const isMajor = meters % 100 === 0;
              return (
                <div
                  key={meters}
                  className={`wot-range-tick${isMajor ? ' major' : ''}`}
                  style={{ top: `${(idx + 1) * 24}px` }}
                >
                  <i />
                </div>
              );
            })}
          </div>

          <div className="wot-center-aim" style={{ color: penColor }}>
            <svg width="32" height="24" viewBox="0 0 32 24">
              <path d="M8 17 L16 9 L24 17" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="16" cy="10" r="2" fill="currentColor" />
            </svg>
            {aim.targetName && <div className="wot-target-tag">{aim.targetName}</div>}
          </div>

          <span className="wot-crosshair-readout left" style={{ color: reloadColor }}>
            {reloadText}
          </span>

          <span className="sniper-badge">SNIPER · {aim.zoom}X</span>
        </div>
      )}

      {!aim.sniper && (
        <>
          {pointerPx && (
            <div
              className="wot-pointer-circle"
              style={{ left: `${pointerPx.x}px`, top: `${pointerPx.y}px` }}
            />
          )}
          <div
            className="wot-arcade-aim"
            style={{ left: `${aim.gunX}px`, top: `${aim.gunY}px`, color: penColor }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="8" cy="8" r="1.4" fill="currentColor" />
            </svg>
            <div className="wot-arcade-meta">
              <span style={{ color: reloadColor }}>{reloadText}</span>
            </div>
            {aim.targetName && <span className="wot-target-tag">{aim.targetName}</span>}
          </div>
        </>
      )}
    </div>
  );
}
