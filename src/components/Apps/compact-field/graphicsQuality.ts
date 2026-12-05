export const GRAPHICS_QUALITIES = ['low', 'medium', 'high'] as const;
export type GraphicsQuality = (typeof GRAPHICS_QUALITIES)[number];

export const GRAPHICS_PRESETS = {
  low: {
    scales: [0.85, 0.72, 0.6],
    shadowSize: 512,
    shadowInterval: 1000 / 15,
    foliageLodScale: 0.75,
    maxPixelRatio: 1.0,
    occlusion: false,
    roadAnisotropy: 2,
    wreckSparks: 4,
  },
  medium: {
    scales: [1, 0.88, 0.75],
    shadowSize: 1024,
    shadowInterval: 1000 / 30,
    foliageLodScale: 0.9,
    maxPixelRatio: 1.0,
    occlusion: false,
    roadAnisotropy: 4,
    wreckSparks: 6,
  },
  high: {
    scales: [1, 0.9],
    shadowSize: 2048,
    shadowInterval: 1000 / 45,
    foliageLodScale: 1.15,
    maxPixelRatio: 1.25,
    occlusion: false,
    roadAnisotropy: 8,
    wreckSparks: 8,
  },
} as const;

export function defaultGraphicsQuality(touch: boolean): GraphicsQuality {
  return touch ? 'low' : 'medium';
}
