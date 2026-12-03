import { create } from 'zustand';

export const audioChannels = [
  ['music', 'Music'],
  ['sfx', 'Combat SFX'],
  ['vehicles', 'Vehicles'],
  ['footsteps', 'Footsteps'],
] as const;

type AudioChannel = (typeof audioChannels)[number][0];
const storageKey = 'compact-field-audio-volumes';
const defaultVolumes = { music: 100, sfx: 100, vehicles: 100, footsteps: 100 };

function loadVolumes() {
  const volumes = { ...defaultVolumes };
  try {
    const raw = window.localStorage.getItem(storageKey);
    const stored = raw ? JSON.parse(raw) : null;
    for (const [channel] of audioChannels) {
      const value = stored?.[channel];
      if (Number.isFinite(value) && value >= 0 && value <= 100) volumes[channel] = value;
    }
  } catch {
    // Keep defaults if storage is unavailable or invalid.
  }
  return volumes;
}

export const useCompactFieldAudioSettings = create<{
  volumes: typeof defaultVolumes;
  setVolume: (channel: AudioChannel, value: number) => void;
}>((set) => ({
  volumes: loadVolumes(),
  setVolume: (channel, value) => set(({ volumes }) => {
    const nextVolumes = { ...volumes, [channel]: value };
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(nextVolumes));
    } catch {
      // The setting still applies for the current session.
    }
    return { volumes: nextVolumes };
  }),
}));
