export const DEFAULT_LANE_KEYS = ['D', 'F', 'J', 'K'] as const;

const ARROW_LABELS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowDown: '↓',
  ArrowUp: '↑',
  ArrowRight: '→',
};

export const BINDABLE_LANE_KEYS = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`-=[]\\;',./",
  ...Object.keys(ARROW_LABELS),
];

export function laneKeyLabel(key: string): string {
  return ARROW_LABELS[key] ?? key;
}

export function normalizeLaneKey(key: string): string {
  return key.length === 1 ? key.toUpperCase() : key;
}

export function isValidLaneKeys(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === DEFAULT_LANE_KEYS.length &&
    new Set(value).size === value.length && value.every((key) => BINDABLE_LANE_KEYS.includes(key));
}
