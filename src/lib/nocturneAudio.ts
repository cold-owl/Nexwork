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

export type NocturneAudioCue =
  | 'door'
  | 'elevator-call'
  | 'elevator-arrive'
  | 'station-chime'
  | 'footstep'
  | 'jump'
  | 'land'
  | 'dash'
  | 'transform'
  | 'vehicle-boost'
  | 'vehicle-brake';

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
  private vehicleOscillator: OscillatorNode | null = null;
  private vehicleHarmonic: OscillatorNode | null = null;
  private vehicleGain: GainNode | null = null;
  private initialized = false;
  private disposed = false;
  private prefs: NocturneAudioPrefs = { ...DEFAULT_AUDIO_PREFS };

  setPrefs(next: NocturneAudioPrefs): void {
    const wasEnabled = this.prefs.enabled;
    this.prefs = { ...next };
    if (this.prefs.enabled) {
      this.ensureStarted();
    } else {
      this.applyMaster();
      // Muting alone leaves looping noise and oscillators consuming CPU. Suspend
      // the context entirely when the user disables World audio.
      if (wasEnabled && this.ctx?.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    }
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

        // Low, filtered propulsion tone; gain stays at zero until a vehicle is active.
        const vehicleOsc = ctx.createOscillator();
        vehicleOsc.type = 'sawtooth';
        vehicleOsc.frequency.value = 38;
        const vehicleHarmonic = ctx.createOscillator();
        vehicleHarmonic.type = 'sine';
        vehicleHarmonic.frequency.value = 76;
        const vehicleFilter = ctx.createBiquadFilter();
        vehicleFilter.type = 'lowpass';
        vehicleFilter.frequency.value = 180;
        const vehicleGain = ctx.createGain();
        vehicleGain.gain.value = 0;
        vehicleOsc.connect(vehicleFilter);
        vehicleHarmonic.connect(vehicleFilter);
        vehicleFilter.connect(vehicleGain).connect(master);
        vehicleOsc.start();
        vehicleHarmonic.start();
        this.vehicleOscillator = vehicleOsc;
        this.vehicleHarmonic = vehicleHarmonic;
        this.vehicleGain = vehicleGain;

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

  playCue(
    kind: NocturneAudioCue,
    options?: { footstepClass?: 'hard' | 'metal' | 'glass' | 'wet' | 'soft' | 'stair' | 'asphalt' },
  ): void {
    if (!this.ctx || !this.masterGain || !this.prefs.enabled) return;
    if (kind === 'station-chime' && !this.prefs.transitSounds) return;
    if (kind !== 'station-chime' && !this.prefs.mechanicalSounds) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const playSweep = (
      wave: OscillatorType,
      startHz: number,
      endHz: number,
      durationSec: number,
      volume: number,
      delaySec = 0,
    ) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + delaySec;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(Math.max(1, startHz), t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, endHz), t0 + durationSec);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t0 + Math.min(0.025, durationSec * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
      osc.connect(gain).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + durationSec + 0.015);
    };

    switch (kind) {
      case 'door':
        playSweep('triangle', 160, 92, 0.18, 0.06);
        return;
      case 'elevator-call':
        playSweep('triangle', 130, 180, 0.16, 0.035);
        return;
      case 'elevator-arrive':
        playSweep('sine', 440, 554.37, 0.42, 0.07);
        playSweep('sine', 554.37, 659.25, 0.42, 0.07, 0.14);
        return;
      case 'station-chime':
        playSweep('sine', 523.25, 523.25, 0.45, 0.065);
        playSweep('sine', 659.25, 659.25, 0.45, 0.065, 0.14);
        return;
      case 'footstep': {
        const surface = options?.footstepClass ?? 'hard';
        switch (surface) {
          case 'metal':
            playSweep('triangle', 148, 88, 0.095, 0.020);
            playSweep('sine', 310, 210, 0.06, 0.008);
            return;
          case 'glass':
            playSweep('sine', 290, 175, 0.065, 0.014);
            return;
          case 'wet':
            playSweep('sine', 120, 62, 0.105, 0.016);
            return;
          case 'soft':
            playSweep('sine', 56, 36, 0.095, 0.012);
            return;
          case 'stair':
            playSweep('triangle', 96, 56, 0.09, 0.020);
            return;
          case 'asphalt':
            playSweep('triangle', 68, 42, 0.08, 0.019);
            return;
          default:
            playSweep('triangle', 76, 48, 0.085, 0.018);
            return;
        }
      }
      case 'jump':
        playSweep('sine', 185, 410, 0.19, 0.045);
        return;
      case 'land':
        playSweep('triangle', 105, 48, 0.13, 0.052);
        return;
      case 'dash':
        playSweep('sawtooth', 330, 68, 0.19, 0.035);
        return;
      case 'transform':
        playSweep('sine', 175, 680, 0.38, 0.048);
        playSweep('triangle', 520, 115, 0.33, 0.023, 0.035);
        return;
      case 'vehicle-boost':
        playSweep('sine', 240, 820, 0.17, 0.032);
        return;
      case 'vehicle-brake':
        playSweep('sawtooth', 210, 58, 0.24, 0.028);
        return;
    }
  }

  /** Update the single local player's continuous propulsion tone. */
  updateVehicleState(input: {
    active: boolean;
    speedMps: number;
    boost?: boolean;
    lateralSpeedMps?: number;
  }): void {
    if (!this.ctx || !this.prefs.enabled || !this.vehicleGain || !this.vehicleOscillator || !this.vehicleHarmonic) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.ctx.state !== 'running') return;
    const speed = Number.isFinite(input.speedMps) ? Math.max(0, Math.min(32, input.speedMps)) : 0;
    const lateral = Number.isFinite(input.lateralSpeedMps) ? Math.abs(input.lateralSpeedMps ?? 0) : 0;
    const boost = Boolean(input.boost);
    const targetGain = input.active
      ? Math.min(0.055, 0.005 + speed * 0.00105 + (boost ? 0.014 : 0) + Math.min(0.006, lateral * 0.0007))
      : 0;
    this.vehicleOscillator.frequency.setTargetAtTime(38 + speed * 2.1 + (boost ? 14 : 0), now, 0.12);
    this.vehicleHarmonic.frequency.setTargetAtTime(76 + speed * 3.6 + (boost ? 28 : 0), now, 0.15);
    this.vehicleGain.gain.setTargetAtTime(targetGain, now, input.active ? 0.18 : 0.12);
  }

  /** Suspend all synthesis while the World is hidden or inactive. */
  setWorldActive(active: boolean): void {
    if (!this.ctx) return;
    if (active && this.prefs.enabled && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    } else if ((!active || !this.prefs.enabled) && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
    this.vehicleOscillator = null;
    this.vehicleHarmonic = null;
    this.vehicleGain = null;
  }
}
