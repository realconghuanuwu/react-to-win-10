import { useDesktopStore } from '../../../store/useDesktopStore';
import { getDesktopAppVolume } from '../../../utils/desktopAppVolume';
import { useCompactFieldAudioSettings } from './audioSettings';

export type SoundTankId = 't34' | 'is2' | 'bt7' | 'kv2' | 'pz4h' | 'tiger1' | 'puma';

export function createTankSound(tankId: SoundTankId) {
  let ctx: AudioContext | null = null;
  let outputs: { sfx: GainNode; vehicles: GainNode; footsteps: GainNode } | null = null;
  let unsubscribeVolume: (() => void) | undefined;
  let unsubscribeChannels: (() => void) | undefined;
  const buffers = new Map<string, AudioBuffer>();
  let loadingPromise: Promise<void> | null = null;
  let engineSource: AudioBufferSourceNode | null = null;
  let engineGain: GainNode | null = null;
  let turretSource: AudioBufferSourceNode | null = null;
  let turretGain: GainNode | null = null;
  let coaxSource: AudioBufferSourceNode | null = null;
  let coaxGain: GainNode | null = null;
  let coaxActive = false;
  let planeEngineSource: AudioBufferSourceNode | null = null;
  let planeEngineGain: GainNode | null = null;
  let remotePlaneEngineSource: AudioBufferSourceNode | null = null;
  let remotePlaneEngineGain: GainNode | null = null;
  let remotePlaneEngineFilter: BiquadFilterNode | null = null;
  let remotePlaneEnginePanner: StereoPannerNode | null = null;
  let planeGunSource: AudioBufferSourceNode | null = null;
  let planeGunGain: GainNode | null = null;
  let planeGunSlot: 'mg' | 'cannon' | null = null;
  let lastMgHitTime = 0;
  let lastRemotePlaneGunTime = 0;
  let lastFootstepTime = 0;
  let lastRepairTickTime = 0;
  let disposed = false;

  const baseUrl = `${import.meta.env.BASE_URL}assets/compact-field/sfx`;
  const files: Record<string, string> = {
    shotT34: `${baseUrl}/t34_shot.wav`,
    shotTiger1: `${baseUrl}/tiger1_shot.wav`,
    engine: `${baseUrl}/${tankId === 'tiger1' || tankId === 'pz4h' ? 'tiger1_engine.wav' : 't34_engine.wav'}`,
    engineStart: `${baseUrl}/${tankId === 'tiger1' || tankId === 'pz4h' ? 'tiger1_engine_start.wav' : 't34_engine_start.wav'}`,
    engineStop: `${baseUrl}/${tankId === 'tiger1' || tankId === 'pz4h' ? 'tiger1_engine_stop.wav' : 't34_engine_stop.wav'}`,
    reloadInsert: `${baseUrl}/reload_insert.wav`,
    reloadClose: `${baseUrl}/reload_close.wav`,
    coaxLoop: `${baseUrl}/${tankId === 'tiger1' || tankId === 'pz4h' ? 'coax_tiger1_loop.wav' : 'coax_t34_loop.wav'}`,
    coaxTail: `${baseUrl}/${tankId === 'tiger1' || tankId === 'pz4h' ? 'coax_tiger1_tail.wav' : 'coax_t34_tail.wav'}`,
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
    artilleryWhistle: `${baseUrl}/artillery_whistle.wav`,
    artilleryBlast: `${baseUrl}/artillery_blast.wav`,
    bomberFlyby: `${baseUrl}/bomber_flyby.wav`,
    planeEngine: `${baseUrl}/bf109_engine.wav`,
    planeFlyby1: `${baseUrl}/plane_flyby_1.wav`,
    planeFlyby2: `${baseUrl}/plane_flyby_2.wav`,
    planeFlybyWind: `${baseUrl}/plane_flyby_wind.wav`,
    mg131Loop: `${baseUrl}/mg131_loop.wav`,
    mg131Tail: `${baseUrl}/mg131_tail.wav`,
    mk108Loop: `${baseUrl}/mk108_loop.wav`,
    mk108Tail: `${baseUrl}/mk108_tail.wav`,
  };

  function distanceAtten(distance: number, maxRange: number): number {
    if (distance <= 5) return 1;
    if (distance >= maxRange) return 0;
    const norm = 1 - (distance - 5) / (maxRange - 5);
    return norm * norm * (0.35 + 0.65 * norm);
  }

  function clampPan(pan: number): number {
    return Math.max(-0.95, Math.min(0.95, pan));
  }

  function ensureContext() {
    if (disposed) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      const master = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      const updateVolume = (state: ReturnType<typeof useDesktopStore.getState>) => {
        master.gain.value = getDesktopAppVolume(state, 'compact-field');
      };
      updateVolume(useDesktopStore.getState());
      unsubscribeVolume = useDesktopStore.subscribe(updateVolume);

      const channels = {
        sfx: ctx.createGain(),
        vehicles: ctx.createGain(),
        footsteps: ctx.createGain(),
      };
      const updateChannels = ({ volumes }: ReturnType<typeof useCompactFieldAudioSettings.getState>) => {
        channels.sfx.gain.value = volumes.sfx / 100;
        channels.vehicles.gain.value = volumes.vehicles / 100;
        channels.footsteps.gain.value = volumes.footsteps / 100;
      };
      updateChannels(useCompactFieldAudioSettings.getState());
      unsubscribeChannels = useCompactFieldAudioSettings.subscribe(updateChannels);
      for (const channel of Object.values(channels)) channel.connect(master);
      master.connect(compressor);
      compressor.connect(ctx.destination);
      outputs = channels;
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
        startPlaneEngineLoop();
        startRemotePlaneEngineLoop();
        if (coaxActive) startCoaxLoop();
        if (planeGunSlot) startPlaneGunLoop(planeGunSlot);
      });
    }
    return ctx;
  }

  function startEngineLoop() {
    if (disposed || !ctx || !outputs || engineSource) return;
    const engineBuf = buffers.get('engine');
    if (!engineBuf) return;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineSource = ctx.createBufferSource();
    engineSource.buffer = engineBuf;
    engineSource.loop = true;
    engineSource.connect(engineGain);
    engineGain.connect(outputs.vehicles);
    engineSource.start();
  }

  function startTurretLoop() {
    if (disposed || !ctx || !outputs || turretSource) return;
    const turretBuf = buffers.get('turretTurn');
    if (!turretBuf) return;
    turretGain = ctx.createGain();
    turretGain.gain.value = 0;
    turretSource = ctx.createBufferSource();
    turretSource.buffer = turretBuf;
    turretSource.loop = true;
    turretSource.connect(turretGain);
    turretGain.connect(outputs.vehicles);
    turretSource.start();
  }

  function startPlaneEngineLoop() {
    if (disposed || !ctx || !outputs || planeEngineSource) return;
    const buf = buffers.get('planeEngine');
    if (!buf) return;
    planeEngineGain = ctx.createGain();
    planeEngineGain.gain.value = 0;
    planeEngineSource = ctx.createBufferSource();
    planeEngineSource.buffer = buf;
    planeEngineSource.loop = true;
    planeEngineSource.connect(planeEngineGain);
    planeEngineGain.connect(outputs.vehicles);
    planeEngineSource.start();
  }

  function startRemotePlaneEngineLoop() {
    if (disposed || !ctx || !outputs || remotePlaneEngineSource) return;
    const buf = buffers.get('planeEngine');
    if (!buf) return;
    remotePlaneEngineGain = ctx.createGain();
    remotePlaneEngineGain.gain.value = 0;
    remotePlaneEngineFilter = ctx.createBiquadFilter();
    remotePlaneEngineFilter.type = 'lowpass';
    remotePlaneEngineFilter.frequency.value = 6000;
    remotePlaneEngineSource = ctx.createBufferSource();
    remotePlaneEngineSource.buffer = buf;
    remotePlaneEngineSource.loop = true;
    remotePlaneEngineSource.connect(remotePlaneEngineFilter);
    if (typeof ctx.createStereoPanner === 'function') {
      remotePlaneEnginePanner = ctx.createStereoPanner();
      remotePlaneEngineFilter.connect(remotePlaneEnginePanner);
      remotePlaneEnginePanner.connect(remotePlaneEngineGain);
    } else {
      remotePlaneEngineFilter.connect(remotePlaneEngineGain);
    }
    remotePlaneEngineGain.connect(outputs.vehicles);
    remotePlaneEngineSource.start();
  }

  function startPlaneGunLoop(slot: 'mg' | 'cannon') {
    if (disposed || !ctx || !outputs || planeGunSource) return;
    const buf = buffers.get(slot === 'cannon' ? 'mk108Loop' : 'mg131Loop');
    if (!buf) return;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(slot === 'cannon' ? 0.56 : 0.44, ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    gain.connect(outputs.sfx);
    src.start();
    planeGunSource = src;
    planeGunGain = gain;
  }

  function stopPlaneGunLoop(playTail: boolean, prevSlot: 'mg' | 'cannon' | null) {
    if (planeGunSource && planeGunGain && ctx) {
      const src = planeGunSource;
      const gain = planeGunGain;
      const now = ctx.currentTime;
      planeGunSource = null;
      planeGunGain = null;
      try {
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
        src.stop(now + 0.035);
      } catch {
        // Ignore stop errors
      }
    }
    if (playTail && prevSlot) {
      playOneShot(prevSlot === 'cannon' ? 'mk108Tail' : 'mg131Tail', prevSlot === 'cannon' ? 0.58 : 0.45);
    }
  }

  function startCoaxLoop() {
    if (disposed || !ctx || !outputs || coaxSource) return;
    const buf = buffers.get('coaxLoop');
    if (!buf) return;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.42, ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    gain.connect(outputs.sfx);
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

  function playOneShot(
    key: string,
    volume: number,
    delaySec = 0,
    playbackRate = 1,
    pan = 0,
    distance = 0,
  ) {
    if (volume <= 0.015) return;
    const audio = ensureContext();
    if (!audio || !outputs) return;
    const buf = buffers.get(key);
    if (!buf) return;
    const src = audio.createBufferSource();
    src.buffer = buf;
    if (playbackRate !== 1) src.playbackRate.value = playbackRate;

    const gain = audio.createGain();
    gain.gain.value = volume;

    let head: AudioNode = src;
    if (distance > 18) {
      const filter = audio.createBiquadFilter();
      filter.type = 'lowpass';
      const distNorm = Math.min(1, (distance - 18) / 110);
      filter.frequency.value = 16000 - distNorm * 13800;
      head.connect(filter);
      head = filter;
    }

    const clampedPan = clampPan(pan);
    if (Math.abs(clampedPan) > 0.02 && typeof audio.createStereoPanner === 'function') {
      const panner = audio.createStereoPanner();
      panner.pan.value = clampedPan;
      head.connect(panner);
      panner.connect(gain);
    } else {
      head.connect(gain);
    }

    gain.connect(key === 'engineStart' || key === 'engineStop' ? outputs.vehicles : outputs.sfx);
    src.start(audio.currentTime + delaySec);
  }

  function playVariant(
    keys: readonly string[],
    volume: number,
    delaySec = 0,
    rateJitter = 0.06,
    pan = 0,
    distance = 0,
  ) {
    const key = keys[Math.floor(Math.random() * keys.length)];
    const rate = rateJitter > 0 ? 1 + (Math.random() - 0.5) * rateJitter : 1;
    playOneShot(key, volume, delaySec, rate, pan, distance);
  }

  return {
    unlock() {
      ensureContext();
    },

    playFire(shooterTankId: SoundTankId = tankId, distance = 0, pan = 0) {
      const baseVol = distance <= 0.1 ? (shooterTankId === 'is2' || shooterTankId === 'kv2' ? 0.62 : 0.52) : 0.58;
      const vol = baseVol * distanceAtten(distance, 145);
      if (vol <= 0.015) return;
      const key = shooterTankId === 't34' || shooterTankId === 'bt7' ? 'shotT34' : 'shotTiger1';
      const baseRate = shooterTankId === 'kv2' ? 0.72 : shooterTankId === 'is2' ? 0.80 : shooterTankId === 'bt7' ? 1.16 : shooterTankId === 'pz4h' ? 1.08 : 1.0;
      playOneShot(key, vol, 0, baseRate * (distance > 0 ? 0.96 + Math.random() * 0.08 : 1), pan, distance);
    },

    playReload() {
      playOneShot('reloadInsert', 0.48, 0);
      playOneShot('reloadClose', 0.56, 0.18);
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

    playHit(volume = 0.46, isTracer = false, distance = 0, pan = 0) {
      const atten = distanceAtten(distance, isTracer ? 75 : 125);
      const finalVol = volume * atten;
      if (finalVol <= 0.015) return;
      if (isTracer) {
        const now = performance.now();
        if (now - lastMgHitTime < 85) return;
        lastMgHitTime = now;
        playVariant(['hitMg1', 'hitMg2'], finalVol, 0, 0.12, pan, distance);
      } else {
        playVariant(['hitAp1', 'hitAp2'], finalVol, 0, 0.08, pan, distance);
      }
    },

    playExplosion(volume = 0.68, distance = 0, pan = 0) {
      const finalVol = volume * distanceAtten(distance, 165);
      if (finalVol <= 0.015) return;
      playVariant(['destroyed1', 'destroyed2'], finalVol, 0, 0.06, pan, distance);
      playOneShot('ammoExplode', finalVol * 0.48, 0.05, 0.97 + Math.random() * 0.06, pan, distance);
    },

    playGroundExplosion(distance = 0, pan = 0) {
      const finalVol = 0.42 * distanceAtten(distance, 125);
      if (finalVol <= 0.015) return;
      playVariant(['groundExplosion1', 'groundExplosion2'], finalVol, 0, 0.08, pan, distance);
    },

    playArtilleryWhistle(distance = 0, pan = 0) {
      const finalVol = 0.56 * distanceAtten(distance, 260);
      if (finalVol <= 0.015) return;
      playOneShot('artilleryWhistle', finalVol, 0, 0.94 + Math.random() * 0.14, pan, distance);
    },

    playArtilleryImpact(distance = 0, pan = 0) {
      const finalVol = 0.85 * distanceAtten(distance, 280);
      if (finalVol <= 0.015) return;
      playOneShot('artilleryBlast', finalVol, 0, 0.92 + Math.random() * 0.16, pan, distance);
      playVariant(['groundExplosion1', 'groundExplosion2'], finalVol * 0.52, 0.02, 0.1, pan, distance);
    },

    playBomberFlyby(distance = 0, pan = 0) {
      const finalVol = 0.78 * distanceAtten(distance, 380);
      if (finalVol <= 0.01) return;
      playOneShot('bomberFlyby', finalVol, 0, 0.96 + Math.random() * 0.08, pan, distance);
    },

    playBombImpact(distance = 0, pan = 0) {
      const finalVol = 0.98 * distanceAtten(distance, 340);
      if (finalVol <= 0.015) return;
      playOneShot('artilleryBlast', finalVol, 0, 0.72 + Math.random() * 0.12, pan, distance);
      playOneShot('ammoExplode', finalVol * 0.45, 0.04, 0.82 + Math.random() * 0.1, pan, distance);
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

    updatePlaneEngine(active: boolean, throttle: number, speedRatio: number) {
      if (disposed) return;
      if (active && !ctx) ensureContext();
      if (!ctx || !planeEngineSource || !planeEngineGain) return;
      const now = ctx.currentTime;
      const thr = Math.max(0, Math.min(1.1, throttle));
      const spd = Math.max(0, Math.min(1.2, speedRatio));
      const targetGain = active ? 0.18 + thr * 0.24 : 0;
      const targetRate = 0.78 + thr * 0.44 + spd * 0.16;
      planeEngineGain.gain.setTargetAtTime(targetGain, now, 0.09);
      planeEngineSource.playbackRate.setTargetAtTime(targetRate, now, 0.09);
    },

    updateRemotePlaneEngine(distance: number, pan: number, closingSpeed: number) {
      if (disposed) return;
      const atten = distanceAtten(distance, 235);
      if (atten > 0.02 && !ctx) ensureContext();
      if (!ctx || !remotePlaneEngineSource || !remotePlaneEngineGain || !remotePlaneEngineFilter) return;
      const now = ctx.currentTime;
      const targetGain = atten > 0.015 ? 0.42 * atten : 0;
      // Physical Doppler pitch shift: higher pitch while diving toward listener, deeper after passing
      const doppler = Math.max(0.72, Math.min(1.36, 1.0 + closingSpeed / 135));
      const cutoff = 1800 + atten * 12500;
      remotePlaneEngineGain.gain.setTargetAtTime(targetGain, now, 0.08);
      remotePlaneEngineSource.playbackRate.setTargetAtTime(doppler, now, 0.08);
      remotePlaneEngineFilter.frequency.setTargetAtTime(cutoff, now, 0.08);
      if (remotePlaneEnginePanner) {
        remotePlaneEnginePanner.pan.setTargetAtTime(clampPan(pan), now, 0.06);
      }
    },

    playFighterFlyby(distance: number, pan = 0) {
      const atten = distanceAtten(distance, 150);
      const vol = 0.84 * atten;
      if (vol <= 0.02) return;
      playVariant(['planeFlyby1', 'planeFlyby2'], vol, 0, 0.06, pan, distance);
      playOneShot('planeFlybyWind', vol * 0.88, 0.025, 0.94 + Math.random() * 0.12, pan, distance);
    },

    setPlaneGunFiring(slot: 'mg' | 'cannon' | null) {
      if (disposed) return;
      if (slot === planeGunSlot) return;
      const prev = planeGunSlot;
      planeGunSlot = slot;
      if (prev) stopPlaneGunLoop(true, prev);
      if (slot) {
        ensureContext();
        startPlaneGunLoop(slot);
      }
    },

    playRemotePlaneGun(slot: 'mg' | 'cannon', distance: number, pan = 0) {
      const nowMs = performance.now();
      const minInterval = slot === 'cannon' ? 115 : 85;
      if (nowMs - lastRemotePlaneGunTime < minInterval) return;
      const finalVol = (slot === 'cannon' ? 0.48 : 0.34) * distanceAtten(distance, 260);
      if (finalVol <= 0.015) return;
      lastRemotePlaneGunTime = nowMs;
      playOneShot(slot === 'cannon' ? 'mk108Tail' : 'mg131Tail', finalVol, 0, 0.95 + Math.random() * 0.1, pan, distance);
    },

    playVehicleToggle(entering: boolean) {
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(entering ? 110 : 155, now);
      osc.frequency.exponentialRampToValueAtTime(entering ? 175 : 95, now + 0.09);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(outputs.vehicles);
      osc.start(now);
      osc.stop(now + 0.12);
    },

    playFootstep(distance = 0, pan = 0) {
      const nowMs = performance.now();
      if (nowMs - lastFootstepTime < 310) return;
      const vol = 0.09 * distanceAtten(distance, 35);
      if (vol <= 0.015) return;
      lastFootstepTime = nowMs;
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(105 + Math.random() * 25, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.055);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      const clampedPan = clampPan(pan);
      if (Math.abs(clampedPan) > 0.02 && typeof audio.createStereoPanner === 'function') {
        const panner = audio.createStereoPanner();
        panner.pan.value = clampedPan;
        osc.connect(panner);
        panner.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(outputs.footsteps);
      osc.start(now);
      osc.stop(now + 0.065);
    },

    playInfantryHit(distance = 0, pan = 0) {
      const vol = 0.28 * distanceAtten(distance, 75);
      if (vol <= 0.015) return;
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.08);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      const clampedPan = clampPan(pan);
      if (Math.abs(clampedPan) > 0.02 && typeof audio.createStereoPanner === 'function') {
        const panner = audio.createStereoPanner();
        panner.pan.value = clampedPan;
        osc.connect(panner);
        panner.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(outputs.sfx);
      osc.start(now);
      osc.stop(now + 0.095);
    },

    playRepairTick() {
      const nowMs = performance.now();
      if (nowMs - lastRepairTickTime < 750) return;
      lastRepairTickTime = nowMs;
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(640 + Math.random() * 80, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.04);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(gain);
      gain.connect(outputs.sfx);
      osc.start(now);
      osc.stop(now + 0.05);
    },

    playInfantryRifleShot(distance = 0, pan = 0) {
      const vol = 0.24 * distanceAtten(distance, 95);
      if (vol <= 0.015) return;
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(360 + Math.random() * 45, now);
      osc.frequency.exponentialRampToValueAtTime(85, now + 0.065);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      const clampedPan = clampPan(pan);
      if (Math.abs(clampedPan) > 0.02 && typeof audio.createStereoPanner === 'function') {
        const panner = audio.createStereoPanner();
        panner.pan.value = clampedPan;
        osc.connect(panner);
        panner.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(outputs.sfx);
      osc.start(now);
      osc.stop(now + 0.075);
    },

    playAt4Launch(distance = 0, pan = 0) {
      const vol = 0.38 * distanceAtten(distance, 125);
      if (vol <= 0.015) return;
      const audio = ensureContext();
      if (!audio || !outputs) return;
      const now = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.24);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      const clampedPan = clampPan(pan);
      if (Math.abs(clampedPan) > 0.02 && typeof audio.createStereoPanner === 'function') {
        const panner = audio.createStereoPanner();
        panner.pan.value = clampedPan;
        osc.connect(panner);
        panner.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(outputs.sfx);
      osc.start(now);
      osc.stop(now + 0.27);
    },

    dispose() {
      disposed = true;
      coaxActive = false;
      planeGunSlot = null;
      unsubscribeVolume?.();
      unsubscribeChannels?.();
      try {
        engineSource?.stop();
        turretSource?.stop();
        coaxSource?.stop();
        planeEngineSource?.stop();
        remotePlaneEngineSource?.stop();
        planeGunSource?.stop();
        void ctx?.close();
      } catch {
        // Ignore audio context close errors on teardown
      }
      buffers.clear();
      ctx = null;
      outputs = null;
      engineSource = null;
      engineGain = null;
      turretSource = null;
      turretGain = null;
      coaxSource = null;
      coaxGain = null;
      planeEngineSource = null;
      planeEngineGain = null;
      remotePlaneEngineSource = null;
      remotePlaneEngineGain = null;
      remotePlaneEngineFilter = null;
      remotePlaneEnginePanner = null;
      planeGunSource = null;
      planeGunGain = null;
    },
  };
}
