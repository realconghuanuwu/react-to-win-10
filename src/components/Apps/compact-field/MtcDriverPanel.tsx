import type { MatchHudSnapshot, TankId } from './compactFieldEngine';

interface Props {
  hud: MatchHudSnapshot | null;
  onToggleEngine: () => void;
  onToggleLights: () => void;
  onToggleLocks: () => void;
}

type GearId =
  | 'R6'
  | 'R5'
  | 'R4'
  | 'R3'
  | 'R2'
  | 'R1'
  | 'N'
  | 'F1'
  | 'F2'
  | 'F3'
  | 'F4'
  | 'F5'
  | 'F6'
  | 'F7'
  | 'F8';

interface GearDef {
  id: GearId;
  maxKmh: number;
}

const DRIVELINE_SPECS: Record<
  TankId,
  {
    idleRpm: number;
    maxRpm: number;
    forwardGears: ReadonlyArray<GearDef>;
    reverseGears: ReadonlyArray<GearDef>;
  }
> = {
  t34: {
    idleRpm: 0.6,
    maxRpm: 1.8,
    forwardGears: [
      { id: 'F1', maxKmh: 7.0 },
      { id: 'F2', maxKmh: 15.1 },
      { id: 'F3', maxKmh: 21.2 },
      { id: 'F4', maxKmh: 32.3 },
      { id: 'F5', maxKmh: 51.1 },
    ],
    reverseGears: [{ id: 'R1', maxKmh: 7.9 }],
  },
  is2: {
    idleRpm: 0.5,
    maxRpm: 2.0,
    forwardGears: [
      { id: 'F1', maxKmh: 3.7 },
      { id: 'F2', maxKmh: 12.9 },
      { id: 'F3', maxKmh: 18.7 },
      { id: 'F4', maxKmh: 27.9 },
      { id: 'F5', maxKmh: 37.0 },
    ],
    reverseGears: [
      { id: 'R1', maxKmh: 4.2 },
      { id: 'R2', maxKmh: 14.7 },
    ],
  },
  bt7: {
    idleRpm: 0.7,
    maxRpm: 2.2,
    forwardGears: [
      { id: 'F1', maxKmh: 11.2 },
      { id: 'F2', maxKmh: 24.5 },
      { id: 'F3', maxKmh: 39.0 },
      { id: 'F4', maxKmh: 54.7 },
    ],
    reverseGears: [{ id: 'R1', maxKmh: 10.5 }],
  },
  kv2: {
    idleRpm: 0.5,
    maxRpm: 2.0,
    forwardGears: [
      { id: 'F1', maxKmh: 4.2 },
      { id: 'F2', maxKmh: 9.8 },
      { id: 'F3', maxKmh: 16.4 },
      { id: 'F4', maxKmh: 25.1 },
      { id: 'F5', maxKmh: 34.0 },
    ],
    reverseGears: [{ id: 'R1', maxKmh: 6.2 }],
  },
  pz4h: {
    idleRpm: 0.6,
    maxRpm: 2.6,
    forwardGears: [
      { id: 'F1', maxKmh: 4.3 },
      { id: 'F2', maxKmh: 8.3 },
      { id: 'F3', maxKmh: 14.1 },
      { id: 'F4', maxKmh: 21.4 },
      { id: 'F5', maxKmh: 30.2 },
      { id: 'F6', maxKmh: 39.0 },
    ],
    reverseGears: [{ id: 'R1', maxKmh: 5.4 }],
  },
  puma: {
    idleRpm: 0.8,
    maxRpm: 2.25,
    forwardGears: [
      { id: 'F1', maxKmh: 10 }, { id: 'F2', maxKmh: 25 }, { id: 'F3', maxKmh: 38.4 },
      { id: 'F4', maxKmh: 52.1 }, { id: 'F5', maxKmh: 65.9 }, { id: 'F6', maxKmh: 80 },
    ],
    reverseGears: [
      { id: 'R1', maxKmh: 10 }, { id: 'R2', maxKmh: 25 }, { id: 'R3', maxKmh: 38.4 },
      { id: 'R4', maxKmh: 52.1 }, { id: 'R5', maxKmh: 65.9 }, { id: 'R6', maxKmh: 80 },
    ],
  },
  tiger1: {
    idleRpm: 0.8,
    maxRpm: 2.5,
    forwardGears: [
      { id: 'F1', maxKmh: 2.5 },
      { id: 'F2', maxKmh: 3.5 },
      { id: 'F3', maxKmh: 5.0 },
      { id: 'F4', maxKmh: 7.5 },
      { id: 'F5', maxKmh: 12.0 },
      { id: 'F6', maxKmh: 18.0 },
      { id: 'F7', maxKmh: 25.0 },
      { id: 'F8', maxKmh: 38.0 },
    ],
    reverseGears: [
      { id: 'R1', maxKmh: 1.9 },
      { id: 'R2', maxKmh: 4.0 },
      { id: 'R3', maxKmh: 6.1 },
      { id: 'R4', maxKmh: 8.3 },
    ],
  },
};

const GEAR_KNOB_POS: Record<GearId, { x: number; y: number }> = {
  R1: { x: 16, y: 12 },
  R2: { x: 16, y: 46 },
  R3: { x: 16, y: 12 },
  R4: { x: 16, y: 46 },
  R5: { x: 16, y: 12 },
  R6: { x: 16, y: 46 },
  N: { x: 43, y: 29 },
  F1: { x: 34, y: 12 },
  F2: { x: 52, y: 12 },
  F3: { x: 52, y: 46 },
  F4: { x: 70, y: 12 },
  F5: { x: 70, y: 46 },
  F6: { x: 52, y: 46 },
  F7: { x: 70, y: 12 },
  F8: { x: 70, y: 46 },
};

function resolveDrivelineState(
  tankId: TankId,
  speedKmh: number,
  engineOn: boolean,
): { gear: GearId; rpm: number } {
  const spec = DRIVELINE_SPECS[tankId];
  if (!engineOn) return { gear: 'N', rpm: 0 };
  const abs = Math.abs(speedKmh);
  if (abs <= 0.6) return { gear: 'N', rpm: spec.idleRpm };

  const gears = speedKmh < 0 ? spec.reverseGears : spec.forwardGears;
  let prevMax = 0;
  for (let i = 0; i < gears.length; i++) {
    const g = gears[i];
    if (abs <= g.maxKmh || i === gears.length - 1) {
      const span = Math.max(0.5, g.maxKmh - prevMax);
      const ratio = Math.max(0, Math.min(1, (abs - prevMax) / span));
      const rpm = spec.idleRpm + (spec.maxRpm - spec.idleRpm) * (0.35 + ratio * 0.65);
      return { gear: g.id, rpm };
    }
    prevMax = g.maxKmh;
  }
  return { gear: 'N', rpm: spec.idleRpm };
}

function AnalogGauge({
  label,
  size,
  minAngle,
  maxAngle,
  ratio,
  ticks,
  majorLabels,
  redStartRatio,
  redEndRatio,
}: {
  label: string;
  size: number;
  minAngle: number;
  maxAngle: number;
  ratio: number;
  ticks: number;
  majorLabels: Array<{ ratio: number; text: string }>;
  redStartRatio?: number;
  redEndRatio?: number;
}) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 3;
  const clamped = Math.max(0, Math.min(1, ratio));
  const needleDeg = minAngle + (maxAngle - minAngle) * clamped;
  const needleRad = ((needleDeg - 90) * Math.PI) / 180;
  const nx = cx + Math.cos(needleRad) * (r - 5);
  const ny = cy + Math.sin(needleRad) * (r - 5);

  return (
    <div className="mtc-gauge-wrap">
      <span className="mtc-gauge-label">{label}</span>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="mtc-gauge-svg">
        <circle cx={cx} cy={cy} r={r} fill="#070807" stroke="#22261b" strokeWidth="1.5" />
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const tRatio = i / ticks;
          const deg = minAngle + (maxAngle - minAngle) * tRatio;
          const rad = ((deg - 90) * Math.PI) / 180;
          const isMajor = i % 4 === 0;
          const isRed =
            (redStartRatio !== undefined && tRatio >= redStartRatio) ||
            (redEndRatio !== undefined && tRatio <= redEndRatio);
          const inner = r - (isMajor ? 7 : 4.5);
          const outer = r - 1.5;
          return (
            <line
              key={i}
              x1={cx + Math.cos(rad) * inner}
              y1={cy + Math.sin(rad) * inner}
              x2={cx + Math.cos(rad) * outer}
              y2={cy + Math.sin(rad) * outer}
              stroke={isRed ? '#d6332a' : '#d8dfd0'}
              strokeWidth={isMajor ? 1.4 : 0.9}
            />
          );
        })}
        {majorLabels.map((lbl) => {
          const deg = minAngle + (maxAngle - minAngle) * lbl.ratio;
          const rad = ((deg - 90) * Math.PI) / 180;
          const lr = r - 14;
          return (
            <text
              key={lbl.text}
              x={cx + Math.cos(rad) * lr}
              y={cy + Math.sin(rad) * lr + 3}
              textAnchor="middle"
              fill="#dce2d4"
              fontSize={size > 70 ? '9.5' : '7.8'}
              fontFamily="monospace"
              fontWeight="700"
            >
              {lbl.text}
            </text>
          );
        })}
        <line
          x1={cx}
          y1={cy}
          x2={nx}
          y2={ny}
          stroke="#e52620"
          strokeWidth={size > 70 ? '2' : '1.7'}
          strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r="2.6" fill="#a8aba2" />
      </svg>
    </div>
  );
}

function ToggleSwitch({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="mtc-switch-col"
      onClick={onClick}
      aria-pressed={active}
      title={`${label}: ${active ? 'ON' : 'OFF'}`}
    >
      <span className="mtc-switch-label">{label}</span>
      <span className={`mtc-led${active ? ' on' : ''}`} />
      <svg width="26" height="42" viewBox="0 0 26 42" className="mtc-switch-svg">
        <polygon points="13,11 21,16 21,26 13,31 5,26 5,16" fill="#6b7068" stroke="#2c3028" strokeWidth="1.2" />
        <circle cx="13" cy="21" r="4.5" fill="#464a44" stroke="#232620" strokeWidth="1" />
        {active ? (
          <rect x="10.2" y="20" width="5.6" height="19" rx="2.8" fill="#8f948a" stroke="#2a2d26" strokeWidth="1" />
        ) : (
          <rect x="10.2" y="3" width="5.6" height="19" rx="2.8" fill="#8f948a" stroke="#2a2d26" strokeWidth="1" />
        )}
      </svg>
    </button>
  );
}

export function MtcDriverPanel({ hud, onToggleEngine, onToggleLights, onToggleLocks }: Props) {
  const tankId = hud?.player.tankId ?? 't34';
  const speedKmh = hud?.player.speedKmh ?? 0;
  const engineOn = hud?.player.engineOn ?? true;
  const lightsOn = hud?.player.lightsOn ?? false;
  const locksOn = hud?.player.locksOn ?? false;
  const fuel = hud?.player.fuel ?? 0.88;

  const { gear, rpm } = resolveDrivelineState(tankId, speedKmh, engineOn);
  const maxRpm = DRIVELINE_SPECS[tankId].maxRpm;
  const knob = GEAR_KNOB_POS[gear];

  return (
    <div className="mtc-controls-dock">
      <div className="mtc-controls-tab">Controls</div>
      <div className="mtc-controls-body">
        <div className="mtc-main-panel">
          <div className="mtc-gauges-row">
            <AnalogGauge
              label="SPEED"
              size={84}
              minAngle={-135}
              maxAngle={135}
              ratio={Math.abs(speedKmh) / 100}
              ticks={20}
              majorLabels={[
                { ratio: 0, text: '0' },
                { ratio: 0.25, text: '25' },
                { ratio: 0.5, text: '50' },
                { ratio: 0.75, text: '75' },
                { ratio: 1, text: '100' },
              ]}
            />
            <AnalogGauge
              label="RPM"
              size={60}
              minAngle={-135}
              maxAngle={135}
              ratio={rpm / 3}
              ticks={12}
              redStartRatio={maxRpm / 3}
              majorLabels={[
                { ratio: 0, text: '0' },
                { ratio: 1 / 3, text: '1' },
                { ratio: 2 / 3, text: '2' },
                { ratio: 1, text: '3' },
              ]}
            />
            <AnalogGauge
              label="FUEL"
              size={60}
              minAngle={-125}
              maxAngle={125}
              ratio={fuel}
              ticks={12}
              redEndRatio={0.22}
              majorLabels={[
                { ratio: 0.08, text: 'E' },
                { ratio: 0.92, text: 'F' },
              ]}
            />
          </div>

          <div className="mtc-switches-row">
            <ToggleSwitch label="LOCKS" active={locksOn} onClick={onToggleLocks} />
            <ToggleSwitch label="LIGHTS" active={lightsOn} onClick={onToggleLights} />
            <ToggleSwitch label="ENGINE" active={engineOn} onClick={onToggleEngine} />
          </div>
        </div>

        <div className="mtc-gear-column">
          <div className="mtc-gear-readout">{gear}</div>
          <div className="mtc-hgate">
            <svg width="86" height="58" viewBox="0 0 86 58">
              <line x1="8" y1="29" x2="78" y2="29" stroke="#181b12" strokeWidth="2.5" />
              <line x1="16" y1="10" x2="16" y2="48" stroke="#181b12" strokeWidth="2.5" />
              <line x1="34" y1="10" x2="34" y2="48" stroke="#181b12" strokeWidth="2.5" />
              <line x1="52" y1="10" x2="52" y2="48" stroke="#181b12" strokeWidth="2.5" />
              <line x1="70" y1="10" x2="70" y2="48" stroke="#181b12" strokeWidth="2.5" />
              <circle cx={knob.x} cy={knob.y} r="5.2" fill="#8b8e85" stroke="#23261d" strokeWidth="1.2" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
