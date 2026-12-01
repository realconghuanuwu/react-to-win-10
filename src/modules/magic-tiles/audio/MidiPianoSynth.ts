import type { MidiBeatmap } from '../types';

const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(21, Math.min(108, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  const name = NOTE_NAMES[clamped % 12];
  return `${name}${octave}`;
}

export class MidiPianoSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private loadingPromises = new Map<number, Promise<AudioBuffer | null>>();
  private previewTimers: number[] = [];
  private previewGen = 0;
  private volume = 0.9;
  private samplesBaseUrl: string;

  constructor(samplesBaseUrl = '/assets/piano-mp3') {
    this.samplesBaseUrl = samplesBaseUrl.replace(/\/+$/, '');
  }

  setSamplesBaseUrl(url: string) {
    this.samplesBaseUrl = url.replace(/\/+$/, '');
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      const gain = this.masterGain.gain;
      if (this.volume === 0) {
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(0, now);
      } else {
        gain.setTargetAtTime(this.volume * 1.6, now, 0.02);
      }
    }
  }

  private buildRoomImpulse(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.15);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 3.0);
        data[i] = (Math.random() * 2 - 1) * decay * 0.45;
      }
    }
    return impulse;
  }

  ensureReady(): boolean {
    return this.ensureContext() !== null;
  }

  private ensureContext(): { ctx: AudioContext; out: GainNode } | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-8, ctx.currentTime);
      compressor.knee.setValueAtTime(14, ctx.currentTime);
      compressor.ratio.setValueAtTime(3.0, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.16, ctx.currentTime);

      const master = ctx.createGain();
      master.gain.setValueAtTime(this.volume * 1.6, ctx.currentTime);

      const dry = ctx.createGain();
      dry.gain.setValueAtTime(1.35, ctx.currentTime);

      const wet = ctx.createGain();
      wet.gain.setValueAtTime(0.24, ctx.currentTime);

      const convolver = ctx.createConvolver();
      convolver.buffer = this.buildRoomImpulse(ctx);

      dry.connect(compressor);
      wet.connect(convolver);
      convolver.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.masterGain = master;
      this.dryGain = dry;
      this.wetGain = wet;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.dryGain ? { ctx: this.ctx, out: this.dryGain } : null;
  }

  private async loadSample(midi: number): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(midi);
    if (existing) return existing;

    const inFlight = this.loadingPromises.get(midi);
    if (inFlight) return inFlight;

    const audio = this.ensureContext();
    if (!audio) return null;
    const { ctx } = audio;

    const promise = (async () => {
      try {
        const noteName = midiToNoteName(midi);
        const res = await fetch(`${this.samplesBaseUrl}/${noteName}.mp3`);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.buffers.set(midi, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(midi);
      }
    })();

    this.loadingPromises.set(midi, promise);
    return promise;
  }

  async preloadSongSamples(
    song: MidiBeatmap,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<void> {
    const uniqueMidis = new Set<number>();
    for (const t of song.tiles) {
      for (const m of t.midis) uniqueMidis.add(m);
    }
    for (const b of song.backingNotes) {
      uniqueMidis.add(b.midi);
    }

    const list = Array.from(uniqueMidis);
    let loaded = 0;
    onProgress?.(0, list.length);

    const BATCH = 10;
    for (let i = 0; i < list.length; i += BATCH) {
      const slice = list.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (m) => {
          await this.loadSample(m);
          loaded += 1;
          onProgress?.(loaded, list.length);
        }),
      );
    }
  }

  playNote(midi: number, durationSec: number, velocity = 0.8, isBacking = false) {
    const audio = this.ensureContext();
    if (!audio || !this.wetGain) return;
    const { ctx, out } = audio;

    const buffer = this.buffers.get(midi);
    if (!buffer) {
      void this.loadSample(midi);
      return;
    }

    const now = ctx.currentTime;
    const vel = Math.max(0.55, Math.min(1.0, velocity));
    const gainVal = (isBacking ? 0.5 : 1.45) * vel;
    const holdDur = Math.max(0.35, Math.min(durationSec * 1.6, 2.8));
    const fadeOut = 0.32;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainVal, now + 0.005);
    env.gain.setValueAtTime(gainVal, now + holdDur);
    env.gain.exponentialRampToValueAtTime(0.0001, now + holdDur + fadeOut);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(env);
    env.connect(out);
    env.connect(this.wetGain);

    src.start(now);
    src.stop(now + holdDur + fadeOut + 0.05);
  }

  playChord(midis: number[], durationSec: number, velocity = 0.85) {
    const scale = midis.length > 1 ? 1 / Math.sqrt(midis.length) : 1;
    for (const m of midis) {
      this.playNote(m, durationSec, velocity * scale, false);
    }
  }

  playCountdown(step: number) {
    const audio = this.ensureContext();
    if (!audio || audio.ctx.state !== 'running') return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(step === 1 ? 880 : 587, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playFail() {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.28);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  stopPreview() {
    this.previewGen += 1;
    for (const id of this.previewTimers) {
      window.clearTimeout(id);
    }
    this.previewTimers = [];
  }

  async previewSong(song: MidiBeatmap, onEnded?: () => void): Promise<void> {
    this.stopPreview();
    const gen = this.previewGen;

    if (song.tiles.length === 0 && song.backingNotes.length === 0) {
      onEnded?.();
      return;
    }

    const context = this.ensureContext()?.ctx;
    if (!context) {
      onEnded?.();
      return;
    }

    try {
      await Promise.all([
        this.preloadSongSamples(song),
        context.state === 'running' ? undefined : context.resume(),
      ]);
    } catch {
      if (gen === this.previewGen) onEnded?.();
      return;
    }
    if (gen !== this.previewGen) {
      return;
    }

    let maxTimeSec = 0;

    for (const tile of song.tiles) {
      if (tile.time > maxTimeSec) maxTimeSec = tile.time;
      const delayMs = Math.max(0, Math.round(tile.time * 1000));
      const timerId = window.setTimeout(() => {
        if (gen !== this.previewGen) return;
        const leadMidi = tile.midis[tile.midis.length - 1] ?? tile.midis[0];
        if (leadMidi !== undefined) {
          this.playNote(leadMidi, Math.max(0.28, tile.duration), tile.vel, false);
        }
      }, delayMs);
      this.previewTimers.push(timerId);
    }

    for (const bn of song.backingNotes) {
      if (bn.time > maxTimeSec) maxTimeSec = bn.time;
      const delayMs = Math.max(0, Math.round(bn.time * 1000));
      const timerId = window.setTimeout(() => {
        if (gen !== this.previewGen) return;
        this.playNote(bn.midi, Math.max(0.15, bn.duration), bn.vel, true);
      }, delayMs);
      this.previewTimers.push(timerId);
    }

    const endMs = Math.round((maxTimeSec + 1.0) * 1000);
    const endTimer = window.setTimeout(() => {
      if (gen !== this.previewGen) return;
      this.previewTimers = [];
      onEnded?.();
    }, endMs);
    this.previewTimers.push(endTimer);
  }
}
