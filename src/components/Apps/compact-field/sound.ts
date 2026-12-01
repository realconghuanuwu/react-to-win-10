import { useDesktopStore } from '../../../store/useDesktopStore';
import { getDesktopAppVolume } from '../../../utils/desktopAppVolume';

export type SoundTankId = 't34' | 'tiger1';

export function createTankSound(tankId: SoundTankId) {
  let ctx: AudioContext | null = null;
  let output: GainNode | null = null;
  let unsubscribeVolume: (() => void) | undefined;
  const buffers = new Map<string, AudioBuffer>();
  let loadingPromise: Promise<void> | null = null;
  let engineSource: AudioBufferSourceNode | null = null;
  let engineGain: GainNode | null = null;
  let disposed = false;

  const baseUrl = `${import.meta.env.BASE_URL}assets/compact-field/sfx`;
  const files: Record<string, string> = {
    shot: `${baseUrl}/${tankId === 'tiger1' ? 'tiger1_shot.wav' : 't34_shot.wav'}`,
    engine: `${baseUrl}/${tankId === 'tiger1' ? 'tiger1_engine.wav' : 't34_engine.wav'}`,
    reloadInsert: `${baseUrl}/reload_insert.wav`,
    reloadClose: `${baseUrl}/reload_close.wav`,
  };

  function ensureContext() {
    if (disposed) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      const master = ctx.createGain();
      const updateVolume = (state: ReturnType<typeof useDesktopStore.getState>) => {
        master.gain.value = getDesktopAppVolume(state, 'compact-field');
      };
      updateVolume(useDesktopStore.getState());
      unsubscribeVolume = useDesktopStore.subscribe(updateVolume);
      master.connect(ctx.destination);
      output = master;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (!loadingPromise) {
      const audio = ctx;
      loadingPromise = Promise.all(
        Object.entries(files).map(async ([key, url]) => {
          try {
            const res = await fetch(url);
            if (!res.ok) return;
            const arr = await res.arrayBuffer();
            if (disposed) return;
            const decoded = await audio.decodeAudioData(arr);
            if (!disposed) buffers.set(key, decoded);
          } catch {
            // Ignore audio fetch/decode failures
          }
        }),
      ).then(() => {
        if (!disposed) startEngineLoop();
      });
    }
    return ctx;
  }

  function startEngineLoop() {
    if (disposed || !ctx || !output || engineSource) return;
    const engineBuf = buffers.get('engine');
    if (!engineBuf) return;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineSource = ctx.createBufferSource();
    engineSource.buffer = engineBuf;
    engineSource.loop = true;
    engineSource.connect(engineGain);
    engineGain.connect(output);
    engineSource.start();
  }

  function playOneShot(key: string, volume: number, delaySec = 0) {
    const audio = ensureContext();
    if (!audio || !output) return;
    const buf = buffers.get(key);
    if (!buf) return;
    const src = audio.createBufferSource();
    src.buffer = buf;
    const gain = audio.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(output);
    src.start(audio.currentTime + delaySec);
  }

  return {
    playFire() {
      playOneShot('shot', 0.72);
    },

    playReload() {
      playOneShot('reloadInsert', 0.55, 0);
      playOneShot('reloadClose', 0.65, 0.18);
    },

    playHit(volume = 0.45) {
      playOneShot('reloadClose', volume, 0);
    },

    playExplosion(volume = 0.65) {
      playOneShot('shot', volume, 0);
    },

    updateEngine(speedRatio: number) {
      if (disposed) return;
      const clamped = Math.max(0, Math.min(1, speedRatio));
      if (clamped > 0.02 && !ctx) {
        ensureContext();
      }
      if (!ctx || !engineSource || !engineGain) return;
      const now = ctx.currentTime;
      const targetGain = clamped > 0.02 ? 0.16 + clamped * 0.24 : 0.04;
      const targetRate = 0.88 + clamped * 0.48;
      engineGain.gain.setTargetAtTime(targetGain, now, 0.08);
      engineSource.playbackRate.setTargetAtTime(targetRate, now, 0.08);
    },

    dispose() {
      disposed = true;
      unsubscribeVolume?.();
      try {
        engineSource?.stop();
        void ctx?.close();
      } catch {
        // Ignore audio context close errors on teardown
      }
      buffers.clear();
      ctx = null;
      output = null;
      engineSource = null;
      engineGain = null;
    },
  };
}
