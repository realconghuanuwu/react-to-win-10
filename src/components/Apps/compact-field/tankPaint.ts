export const TANK_PAINTS = {
  factory: { label: 'Factory', colors: ['#607650'] },
  gray: { label: 'Steel Gray', colors: ['#666c70'] },
  olive: { label: 'Dark Olive', colors: ['#475137'] },
  sand: { label: 'Desert Sand', colors: ['#a38d67'] },
  woodland: { label: 'Woodland', colors: ['#394c38', '#796949', '#1d211c', '#49382b'] },
  arid: { label: 'Arid', colors: ['#ae976b', '#d0bb90', '#715537'] },
  multicamBlack: { label: 'Multicam Black', colors: ['#262525', '#4c4a40', '#151515'] },
  digitalWoodland: { label: 'Digital Woodland', colors: ['#606b49', '#8a8460', '#292a22'] },
} as const;

export const FABRIC_PAINTS = ['woodland', 'arid', 'multicamBlack', 'digitalWoodland'] as const;
export type TankPaint = keyof typeof TANK_PAINTS;
export type FabricPaint = (typeof FABRIC_PAINTS)[number];
const AI_PAINTS = (Object.keys(TANK_PAINTS) as TankPaint[]).filter((paint) => paint !== 'factory');

export function pickAiTankPaint(matchSeed: string, round: number, tankId: string): TankPaint {
  let hash = 2166136261;
  for (const char of `${matchSeed}:${round}:${tankId}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  return AI_PAINTS[(hash >>> 0) % AI_PAINTS.length];
}

export function isFabricPaint(paint: TankPaint): paint is FabricPaint {
  return FABRIC_PAINTS.some((id) => id === paint);
}

export function isTankPaint(value: string | null): value is TankPaint {
  return value !== null && Object.hasOwn(TANK_PAINTS, value);
}

export function isPaintedArmor(name: string) {
  return (
    name === 'T-34 | Green paint' ||
    name === 'IS-2 | Green paint' ||
    name === 'BT-7 | Green paint' ||
    name === 'KV-2 | Green paint' ||
    name === 'Panzer IV | Olive paint' ||
    name === 'Tiger I | Olive paint' ||
    name === 'Puma | Solid olive green'
  );
}

export const TANK_PAINT_VARYING = 'varying vec3 vTankPaintPosition;';

// Sample in model space because the armor primitives have no UVs.
export function fabricAlbedo(paint: FabricPaint, toLinear: (hex: string) => readonly number[]) {
  const [base, patch, dark, brown] = TANK_PAINTS[paint].colors.map(
    (color) => `vec3(${toLinear(color).map((channel) => channel.toFixed(5)).join(', ')})`,
  );
  return `
    vec3 tankFabricAlbedo() {
      vec3 p = vTankPaintPosition * ${paint === 'multicamBlack' ? '17.0' : paint === 'woodland' ? '10.0' : '12.0'};
      ${paint === 'digitalWoodland' ? `
        vec3 cell = p * 4.0;
        vec3 grid = floor(cell);
        float detail = 1.0 - smoothstep(0.5, 1.6, length(fwidth(cell)));
        p = mix(p, (grid + 0.5) * 0.25, detail);
        float fleck = fract(sin(dot(grid, vec3(12.9898, 39.3468, 78.233))) * 43758.5453);
      ` : ''}
      float shape = sin(dot(p, vec3(0.8, 1.1, 0.7)) + sin(dot(p, vec3(0.6, -1.3, 1.1))))
                  + 0.65 * sin(dot(p, vec3(-1.2, 0.8, 1.4)))
                  + 0.30 * sin(dot(p, vec3(2.7, 2.1, -2.2)));
      float islands = sin(dot(p, vec3(1.4, -1.8, 1.2)) + 1.3 * cos(dot(p, vec3(1.3, 0.7, 0.8))))
                    + 0.5 * sin(dot(p, vec3(-3.7, 2.5, 1.3)));
      vec3 color = mix(${base}, ${patch}, smoothstep(0.04, 0.20, shape));
      ${brown ? `color = mix(color, ${brown}, smoothstep(0.66, 0.81, shape));` : ''}
      color = mix(color, ${dark}, smoothstep(0.80, 0.99, islands));
      ${paint === 'digitalWoodland' ? `
        color = mix(color, ${patch}, step(0.88, fleck) * detail * 0.55);
        color = mix(color, ${dark}, step(fleck, 0.08) * detail * 0.55);
      ` : ''}
      vec3 threadPosition = vTankPaintPosition * 552.0;
      vec2 thread = vec2(threadPosition.x + threadPosition.z, threadPosition.y + threadPosition.z * 0.71);
      vec2 fade = 1.0 - smoothstep(vec2(0.6), vec2(2.4), fwidth(thread));
      return color * (1.0 + 0.045 * dot(sin(thread), fade));
    }
  `;
}
