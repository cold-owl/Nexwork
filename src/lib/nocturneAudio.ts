/**
 * NOCTURNE Phase 4 — Procedural Spatial Environmental Audio Engine.
 *
 * 100% Web Audio API synthesis (zero external audio files, zero 404s):
 *  - Calm outdoor city ambience (filtered pink/brown air bed)
 *  - Quiet indoor room tone & soft ventilation acoustic shift
 *  - Distance-attenuated maglev hum & harmonic station arrival chime
 *  - Soft water-feature shimmer near reflecting pools
 *  - Subtle mechanical door pneumatic cue & elevator floor chime
 *
 * Respects user controls (master toggle, master volume, per-category gains),
 * persists cleanly in `localStorage`, and never autoplays before user gesture.
 */

import type { EnvironmentIntelligenceState } from './nocturneLivingCity';

export const AUDIO_PREFS_STORAGE_KEY = 'nocturne:audio:v1';

export interface NocturneAudioPrefs {
  enabled: boolean;
  masterVolume: number; // 0..1
  cityAmbience: boolean;
  transitSounds: boolean;
  mechanicalSounds: boolean;
  waterSounds: boolean;
}

export const DEFAULT_AUDIO_PREFS: NocturneAudioPrefs = {
  enabled: false,
  masterVolume: 0.45,
  cityAmbience: true,
  transitSounds: true,
  mechanicalSounds: true,
  waterSounds: true,
};

export function parseAudioPrefs(raw: string | null | undefined): NocturneAudioPrefs {
  if (!raw) return { ...DEFAULT_AUDIO_PREFS };
  try {
    const p = JSON.parse(raw) as Partial<NocturneAudioPrefs>;
    return {
      enabled: Boolean(p.enabled),
      masterVolume:
        typeof p.masterVolume === 'number' && Number.isFinite(p.masterVolume)
          ? Math.max(0, Math.min(1, p.masterVolume))
          : DEFAULT_AUDIO_PREFS.masterVolume,
      cityAmbience: p.cityAmbience !== false,
      transitSounds: p.transitSounds !== false,
      mechanicalSounds: p.mechanicalSounds !== false,
      waterSounds: p.waterSounds !== false,
    };
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function loadAudioPrefs(): NocturneAudioPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_AUDIO_PREFS };
  try {
    return parseAudioPrefs(window.localStorage.getItem(AUDIO_PREFS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function saveAudioPrefs(prefs: NocturneAudioPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function createNoiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const sampleCount = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < sampleCount; i++) {
    const white = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * white) / 1.02;
      data[i] = Math.max(-1, Math.min(1, last * 3.1));
    } else {
      last = last * 0.68 + white * 0.32;
      data[i] = last * 0.65;
    }
  }
  return buffer;
}

export class NocturneAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private outdoorGain: GainNode | null = null;
  private indoorGain: GainNode | null = null;
  private waterGain: GainNode | null = null;
  private transitGain: GainNode | null = null;
  private initialized = false;
  private disposed = false;
  private prefs: NocturneAudioPrefs = { ...DEFAULT_AUDIO_PREFS };

  setPrefs(next: NocturneAudioPrefs): void {
    this.prefs = { ...next };
    if (this.prefs.enabled) {
      this.ensureStarted();
    }
    this.applyMaster();
  }

  private ensureStarted(): void {
    if (this.disposed || typeof window === 'undefined') return;
    if (!this.initialized) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        const ctx = new AudioCtor();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);
        this.masterGain = master;

        const brownBuf = createNoiseBuffer(ctx, 4, true);
        const softBuf = createNoiseBuffer(ctx, 3, false);

        // 1. Outdoor city air bed (calm low-passed brown noise)
        const outSrc = ctx.createBufferSource();
        outSrc.buffer = brownBuf;
        outSrc.loop = true;
        const outFilter = ctx.createBiquadFilter();
        outFilter.type = 'lowpass';
        outFilter.frequency.value = 280;
        const outGain = ctx.createGain();
        outGain.gain.value = 0;
        outSrc.connect(outFilter).connect(outGain).connect(master);
        outSrc.start();
        this.outdoorGain = outGain;

        // 2. Indoor quiet room tone & soft ventilation
        const inSrc = ctx.createBufferSource();
        inSrc.buffer = brownBuf;
        inSrc.loop = true;
        const inFilter = ctx.createBiquadFilter();
        inFilter.type = 'bandpass';
        inFilter.frequency.value = 115;
        inFilter.Q.value = 1.6;
        const inGain = ctx.createGain();
        inGain.gain.value = 0;
        inSrc.connect(inFilter).connect(inGain).connect(master);
        inSrc.start();
        this.indoorGain = inGain;

        // 3. Distant reflecting pool / fountain trickle
        const waterSrc = ctx.createBufferSource();
        waterSrc.buffer = softBuf;
        waterSrc.loop = true;
        const waterFilter = ctx.createBiquadFilter();
        waterFilter.type = 'bandpass';
        waterFilter.frequency.value = 1480;
        waterFilter.Q.value = 0.7;
        const waterGain = ctx.createGain();
        waterGain.gain.value = 0;
        waterSrc.connect(waterFilter).connect(waterGain).connect(master);
        waterSrc.start();
        this.waterGain = waterGain;

        // 4. Subtle distant maglev electric hum
        const trOsc = ctx.createOscillator();
        trOsc.type = 'sine';
        trOsc.frequency.value = 74;
        const trSub = ctx.createOscillator();
        trSub.type = 'triangle';
        trSub.frequency.value = 148;
        const trFilter = ctx.createBiquadFilter();
        trFilter.type = 'lowpass';
        trFilter.frequency.value = 210;
        const trGain = ctx.createGain();
        trGain.gain.value = 0;
        trOsc.connect(trFilter);
        trSub.connect(trFilter);
        trFilter.connect(trGain).connect(master);
        trOsc.start();
        trSub.start();
        this.transitGain = trGain;

        this.initialized = true;
      } catch {
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.applyMaster();
  }

  private applyMaster(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.prefs.enabled ? this.prefs.masterVolume * 0.22 : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  updateEnvironment(env: EnvironmentIntelligenceState): void {
    if (!this.ctx || !this.initialized || !this.prefs.enabled) return;
    const now = this.ctx.currentTime;
    const cityOn = this.prefs.cityAmbience ? 1 : 0;
    const transitOn = this.prefs.transitSounds ? 1 : 0;
    const waterOn = this.prefs.waterSounds ? 1 : 0;

    this.outdoorGain?.gain.setTargetAtTime(env.outdoorAudioGain * 0.34 * cityOn, now, 0.45);
    this.indoorGain?.gain.setTargetAtTime(env.indoorAudioGain * 0.28 * cityOn, now, 0.45);
    this.waterGain?.gain.setTargetAtTime(env.waterAudioGain * 0.14 * waterOn, now, 0.35);
    this.transitGain?.gain.setTargetAtTime(env.transitAudioGain * 0.1 * transitOn, now, 0.35);
  }

  playCue(kind: 'door' | 'elevator-arrive' | 'station-chime'): void {
    if (!this.ctx || !this.masterGain || !this.prefs.enabled) return;
    if (kind === 'station-chime' && !this.prefs.transitSounds) return;
    if (kind !== 'station-chime' && !this.prefs.mechanicalSounds) return;
    if (this.ctx.state === 'suspended') return;

    const now = this.ctx.currentTime;
    if (kind === 'door') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(92, now + 0.16);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    const notes = kind === 'station-chime' ? [523.25, 659.25] : [440, 554.37];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.14;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      osc.connect(g).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.48);
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }
}
