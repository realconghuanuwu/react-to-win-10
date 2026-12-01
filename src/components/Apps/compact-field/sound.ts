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
  let turretSource: AudioBufferSourceNode | null = null;
  let turretGain: GainNode | null = null;
  let coaxSource: AudioBufferSourceNode | null = null;
  let coaxGain: GainNode | null = null;
  let coaxActive = false;
  let lastMgHitTime = 0;
  let disposed = false;

  const baseUrl = `${import.meta.env.BASE_URL}assets/compact-field/sfx`;
  const files: Record<string, string> = {
    shotT34: `${baseUrl}/t34_shot.wav`,
    shotTiger1: `${baseUrl}/tiger1_shot.wav`,
    engine: `${baseUrl}/${tankId === 'tiger1' ? 'tiger1_engine.wav' : 't34_engine.wav'}`,
    engineStart: `${baseUrl}/${tankId === 'tiger1' ? 'tiger1_engine_start.wav' : 't34_engine_start.wav'}`,
    engineStop: `${baseUrl}/${tankId === 'tiger1' ? 'tiger1_engine_stop.wav' : 't34_engine_stop.wav'}`,
    reloadInsert: `${baseUrl}/reload_insert.wav`,
    reloadClose: `${baseUrl}/reload_close.wav`,
    coaxLoop: `${baseUrl}/${tankId === 'tiger1' ? 'coax_tiger1_loop.wav' : 'coax_t34_loop.wav'}`,
    coaxTail: `${baseUrl}/${tankId === 'tiger1' ? 'coax_tiger1_tail.wav' : 'coax_t34_tail.wav'}`,
    destroyed1: `${baseUrl}/tank_destroyed_1.wav`,
    destroyed2: `${baseUrl}/tank_destroyed_2.wav`,
    ammoExplode: `${baseUrl}/ammo_explode.wav`,
    hitAp1: `${baseUrl}/hit_ap_1.wav`,
    hitAp2: `${baseUrl}/hit_ap_2.wav`,
    hitMg1: `${baseUrl}/hit_mg_1.wav`,
    hitMg2: `${baseUrl}/hit_mg_2.wav`,
    groundExplosion1: `${baseUrl}/ground_explosion_1.wav`,
    groundExplosion2: `${baseUrl}/ground_explosion_2.wav`,
    turretTurn: `${baseUrl}/turret_turn.wav`,
  };

  function distanceAtten(distance: number, maxRange: number): number {
    if (distance <= 6) return 1;
    if (distance >= maxRange) return 0;
    const norm = 1 - (distance - 6) / (maxRange - 6);
    return norm * norm;
  }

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
        if (disposed) return;
        startEngineLoop();
        startTurretLoop();
        if (coaxActive) startCoaxLoop();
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

  function startTurretLoop() {
    if (disposed || !ctx || !output || turretSource) return;
    const turretBuf = buffers.get('turretTurn');
    if (!turretBuf) return;
    turretGain = ctx.createGain();
    turretGain.gain.value = 0;
    turretSource = ctx.createBufferSource();
    turretSource.buffer = turretBuf;
    turretSource.loop = true;
    turretSource.connect(turretGain);
    turretGain.connect(output);
    turretSource.start();
  }

  function startCoaxLoop() {
    if (disposed || !ctx || !output || coaxSource) return;
    const buf = buffers.get('coaxLoop');
    if (!buf) return;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.42, ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    gain.connect(output);
    src.start();
    coaxSource = src;
    coaxGain = gain;
  }

  function stopCoaxLoop(playTail: boolean) {
    if (coaxSource && coaxGain && ctx) {
      const src = coaxSource;
      const gain = coaxGain;
      const now = ctx.currentTime;
      coaxSource = null;
      coaxGain = null;
      try {
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
        src.stop(now + 0.035);
      } catch {
        // Ignore stop errors
      }
    }
    if (playTail) {
      playOneShot('coaxTail', 0.44);
    }
  }

  function playOneShot(key: string, volume: number, delaySec = 0, playbackRate = 1) {
    if (volume <= 0.015) return;
    const audio = ensureContext();
    if (!audio || !output) return;
    const buf = buffers.get(key);
    if (!buf) return;
    const src = audio.createBufferSource();
    src.buffer = buf;
    if (playbackRate !== 1) src.playbackRate.value = playbackRate;
    const gain = audio.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(output);
    src.start(audio.currentTime + delaySec);
  }

  function playVariant(keys: readonly string[], volume: number, delaySec = 0, rateJitter = 0.06) {
    const key = keys[Math.floor(Math.random() * keys.length)];
    const rate = rateJitter > 0 ? 1 + (Math.random() - 0.5) * rateJitter : 1;
    playOneShot(key, volume, delaySec, rate);
  }

  return {
    playFire(shooterTankId: SoundTankId = tankId, distance = 0) {
      const vol = 0.72 * distanceAtten(distance, 175);
      if (vol <= 0.015) return;
      const key = shooterTankId === 'tiger1' ? 'shotTiger1' : 'shotT34';
      playOneShot(key, vol, 0, distance > 0 ? 0.96 + Math.random() * 0.08 : 1);
    },

    playReload() {
      playOneShot('reloadInsert', 0.55, 0);
      playOneShot('reloadClose', 0.65, 0.18);
    },

    setCoaxFiring(active: boolean) {
      if (disposed || active === coaxActive) return;
      coaxActive = active;
      if (active) {
        ensureContext();
        startCoaxLoop();
      } else {
        stopCoaxLoop(true);
      }
    },

    playHit(volume = 0.52, isTracer = false, distance = 0) {
      const atten = distanceAtten(distance, isTracer ? 80 : 140);
      const finalVol = volume * atten;
      if (finalVol <= 0.015) return;
      if (isTracer) {
        const now = performance.now();
        if (now - lastMgHitTime < 85) return;
        lastMgHitTime = now;
        playVariant(['hitMg1', 'hitMg2'], finalVol, 0, 0.12);
      } else {
        playVariant(['hitAp1', 'hitAp2'], finalVol, 0, 0.08);
      }
    },

    playExplosion(volume = 0.78, distance = 0) {
      const finalVol = volume * distanceAtten(distance, 190);
      if (finalVol <= 0.015) return;
      playVariant(['destroyed1', 'destroyed2'], finalVol, 0, 0.06);
      playOneShot('ammoExplode', finalVol * 0.52, 0.05, 0.97 + Math.random() * 0.06);
    },

    playGroundExplosion(distance = 0) {
      const finalVol = 0.48 * distanceAtten(distance, 145);
      if (finalVol <= 0.015) return;
      playVariant(['groundExplosion1', 'groundExplosion2'], finalVol, 0, 0.08);
    },

    playEngineStart() {
      playOneShot('engineStart', 0.36);
    },

    playEngineStop() {
      playOneShot('engineStop', 0.36);
    },

    updateEngine(speedRatio: number) {
      if (disposed) return;
      const clamped = Math.max(0, Math.min(1, speedRatio));
      if (clamped > 0.02 && !ctx) {
        ensureContext();
      }
      if (!ctx || !engineSource || !engineGain) return;
      const now = ctx.currentTime;
      const targetGain = clamped > 0.02 ? 0.16 + clamped * 0.24 : 0;
      const targetRate = 0.88 + clamped * 0.48;
      engineGain.gain.setTargetAtTime(targetGain, now, 0.08);
      engineSource.playbackRate.setTargetAtTime(targetRate, now, 0.08);
    },

    updateTurret(turnRatio: number) {
      if (disposed || !ctx || !turretSource || !turretGain) return;
      const clamped = Math.max(0, Math.min(1, turnRatio));
      const now = ctx.currentTime;
      const targetGain = clamped > 0.04 ? 0.05 + clamped * 0.11 : 0;
      const targetRate = 0.92 + clamped * 0.18;
      turretGain.gain.setTargetAtTime(targetGain, now, 0.06);
      turretSource.playbackRate.setTargetAtTime(targetRate, now, 0.06);
    },

    dispose() {
      disposed = true;
      coaxActive = false;
      unsubscribeVolume?.();
      try {
        engineSource?.stop();
        turretSource?.stop();
        coaxSource?.stop();
        void ctx?.close();
      } catch {
        // Ignore audio context close errors on teardown
      }
      buffers.clear();
      ctx = null;
      output = null;
      engineSource = null;
      engineGain = null;
      turretSource = null;
      turretGain = null;
      coaxSource = null;
      coaxGain = null;
    },
  };
}
