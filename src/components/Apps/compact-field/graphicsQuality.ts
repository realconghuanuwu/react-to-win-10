export const GRAPHICS_QUALITIES = ['low', 'medium', 'high'] as const;
export type GraphicsQuality = (typeof GRAPHICS_QUALITIES)[number];

export const GRAPHICS_PRESETS = {
  low: {
    scales: [0.85, 0.7], shadowSize: 512, shadowInterval: 1000 / 15,
    foliageLodScale: 0.75, roadAnisotropy: 2, wreckSparks: 4,
  },
  medium: {
    scales: [1, 0.85], shadowSize: 1024, shadowInterval: 0,
    foliageLodScale: 1, roadAnisotropy: 8, wreckSparks: 8,
  },
  high: {
    scales: [1], shadowSize: 2048, shadowInterval: 0,
    foliageLodScale: 1.25, roadAnisotropy: 16, wreckSparks: 8,
  },
} as const;

export function defaultGraphicsQuality(touch: boolean): GraphicsQuality {
  return touch ? 'low' : 'medium';
}
