/**
 * NOCTURNE — Procedural spatial environmental audio engine.
 *
 * Audio is synthesized locally with the Web Audio API. No remote media,
 * external audio requests, or autoplay are used. The engine owns one context,
 * routes sounds through category buses, and suspends its context when inactive.
 */

import type { EnvironmentIntelligenceState } from './nocturneLivingCity';

export const AUDIO_PREFS_STORAGE_KEY = 'nocturne:audio:v1';

/** Shared with the pure audio model; keeps the runtime mix at the tested target level. */
export const AUDIO_MASTER_GAIN_SCALE = 0.34;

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

export type NocturneAudioCategory =
  | 'city'
  | 'movement'
  | 'vehicle'
  | 'transit'
  | 'mechanical'
  | 'water'
  | 'crowd';

export interface NocturneAudioPrefs {
  enabled: boolean;
  masterVolume: number;
  cityAmbience: boolean;
  movementSounds: boolean;
  vehicleSounds: boolean;
  transitSounds: boolean;
  mechanicalSounds: boolean;
  waterSounds: boolean;
  crowdSounds: boolean;
}

export const DEFAULT_AUDIO_PREFS: NocturneAudioPrefs = {
  // Audio remains gesture-gated by the browser, but the world is audible by default.
  enabled: true,
  masterVolume: 0.45,
  cityAmbience: true,
  movementSounds: true,
  vehicleSounds: true,
  transitSounds: true,
  mechanicalSounds: true,
  waterSounds: true,
  crowdSounds: true,
};

type AudioPrefsInput = Partial<NocturneAudioPrefs> | null | undefined;

export function normalizeAudioPrefs(input: AudioPrefsInput): NocturneAudioPrefs {
  const prefs: Partial<NocturneAudioPrefs> = input && typeof input === 'object' ? input : {};
  const volume =
    typeof prefs.masterVolume === 'number' && Number.isFinite(prefs.masterVolume)
      ? Math.max(0, Math.min(1, prefs.masterVolume))
      : DEFAULT_AUDIO_PREFS.masterVolume;

  return {
    enabled: prefs.enabled === undefined ? DEFAULT_AUDIO_PREFS.enabled : prefs.enabled === true,
    masterVolume: volume,
    cityAmbience: prefs.cityAmbience !== false,
    movementSounds: prefs.movementSounds !== false,
    vehicleSounds: prefs.vehicleSounds !== false,
    transitSounds: prefs.transitSounds !== false,
    mechanicalSounds: prefs.mechanicalSounds !== false,
    waterSounds: prefs.waterSounds !== false,
    crowdSounds: prefs.crowdSounds !== false,
  };
}

export function parseAudioPrefs(raw: string | null | undefined): NocturneAudioPrefs {
  if (!raw) return { ...DEFAULT_AUDIO_PREFS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_AUDIO_PREFS };
    }
    return normalizeAudioPrefs(parsed as AudioPrefsInput);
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
    window.localStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(normalizeAudioPrefs(prefs)));
  } catch {
    // Storage can be unavailable in private browsing or under quota restrictions.
  }
}

export function getAudioCueCategory(kind: NocturneAudioCue): NocturneAudioCategory {
  switch (kind) {
    case 'footstep':
    case 'jump':
    case 'land':
    case 'dash':
    case 'transform':
      return 'movement';
    case 'vehicle-boost':
    case 'vehicle-brake':
      return 'vehicle';
    case 'station-chime':
      return 'transit';
    case 'door':
    case 'elevator-call':
    case 'elevator-arrive':
      return 'mechanical';
  }
  return 'mechanical';
}

function createNoiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * seconds));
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

function setSmoothGain(
  ctx: AudioContext,
  node: GainNode | null,
  value: number,
  timeConstant = 0.25,
): void {
  if (!node || ctx.state === 'closed') return;
  node.gain.setTargetAtTime(Math.max(0, Math.min(1, value)), ctx.currentTime, timeConstant);
}

export interface NocturneAudioSpatialState {
  listener: { x: number; y: number; z: number; yaw: number };
  nearestTransit: { x: number; z: number } | null;
  nearestWater: { x: number; z: number } | null;
}

export class NocturneAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private ambienceBus: GainNode | null = null;
  private movementBus: GainNode | null = null;
  private vehicleBus: GainNode | null = null;
  private transitBus: GainNode | null = null;
  private mechanicalBus: GainNode | null = null;
  private waterBus: GainNode | null = null;
  private crowdBus: GainNode | null = null;

  private outdoorGain: GainNode | null = null;
  private indoorGain: GainNode | null = null;
  private waterGain: GainNode | null = null;
  private transitGain: GainNode | null = null;
  private transitPanner: PannerNode | null = null;
  private waterPanner: PannerNode | null = null;
  private mechanicalAmbienceGain: GainNode | null = null;
  private crowdGain: GainNode | null = null;

  private vehicleOscillator: OscillatorNode | null = null;
  private vehicleHarmonic: OscillatorNode | null = null;
  private vehicleWhine: OscillatorNode | null = null;
  private vehicleGain: GainNode | null = null;
  private vehicleWindGain: GainNode | null = null;

  private initialized = false;
  private disposed = false;
  private prefs: NocturneAudioPrefs = { ...DEFAULT_AUDIO_PREFS };

  /** Apply preferences. Context creation/resume is attempted only while audio is enabled. */
  setPrefs(next: NocturneAudioPrefs): boolean {
    this.prefs = normalizeAudioPrefs(next);

    if (this.prefs.enabled) {
      this.ensureStarted();
      this.applyCategoryGains();
      this.applyMaster();
    } else {
      this.applyMaster();
      // Suspend even when resume() is still pending; this closes the enable/disable race.
      if (this.ctx && this.ctx.state !== 'closed') {
        this.ctx.suspend().catch(() => {});
      }
    }

    return Boolean(this.ctx && this.initialized && !this.disposed);
  }

  private ensureStarted(): void {
    if (this.disposed || typeof window === 'undefined') return;

    if (!this.initialized) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;

      let ctx: AudioContext | null = null;
      try {
        ctx = new AudioCtor();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);
        this.masterGain = master;

        const createBus = (): GainNode => {
          const bus = ctx!.createGain();
          bus.gain.value = 1;
          bus.connect(master);
          return bus;
        };

        this.ambienceBus = createBus();
        this.movementBus = createBus();
        this.vehicleBus = createBus();
        this.transitBus = createBus();
        this.mechanicalBus = createBus();
        this.waterBus = createBus();
        this.crowdBus = createBus();

        const brownBuffer = createNoiseBuffer(ctx, 4, true);
        const softBuffer = createNoiseBuffer(ctx, 3, false);

        const startNoiseLayer = (
          buffer: AudioBuffer,
          filterType: BiquadFilterType,
          frequency: number,
          q: number,
          destination: AudioNode,
        ): GainNode => {
          const source = ctx!.createBufferSource();
          source.buffer = buffer;
          source.loop = true;
          const filter = ctx!.createBiquadFilter();
          filter.type = filterType;
          filter.frequency.value = frequency;
          filter.Q.value = q;
          const gain = ctx!.createGain();
          gain.gain.value = 0;
          source.connect(filter).connect(gain).connect(destination);
          source.start();
          return gain;
        };

        // Outdoor city air: low, restrained, and intentionally free of harsh hiss.
        this.outdoorGain = startNoiseLayer(brownBuffer, 'lowpass', 280, 0.7, this.ambienceBus!);

        // Indoor room tone: a narrower, quieter acoustic bed.
        this.indoorGain = startNoiseLayer(brownBuffer, 'bandpass', 115, 1.6, this.ambienceBus!);

        // Water feature: soft filtered movement, spatialized from its actual world position.
        const waterPanner = ctx.createPanner();
        waterPanner.panningModel = 'HRTF';
        waterPanner.distanceModel = 'inverse';
        waterPanner.refDistance = 1;
        waterPanner.maxDistance = 1200;
        waterPanner.rolloffFactor = 0;
        waterPanner.connect(this.waterBus!);
        this.waterPanner = waterPanner;
        this.waterGain = startNoiseLayer(softBuffer, 'bandpass', 1480, 0.7, waterPanner);

        // Building ventilation: very low filtered air, controlled independently.
        this.mechanicalAmbienceGain = startNoiseLayer(
          softBuffer,
          'lowpass',
          360,
          0.65,
          this.mechanicalBus!,
        );

        // Muffled crowd presence is a distant texture, not intelligible speech.
        this.crowdGain = startNoiseLayer(softBuffer, 'bandpass', 690, 0.42, this.crowdBus!);

        // Distant maglev electrical hum.
        const transitOscillator = ctx.createOscillator();
        transitOscillator.type = 'sine';
        transitOscillator.frequency.value = 74;
        const transitHarmonic = ctx.createOscillator();
        transitHarmonic.type = 'triangle';
        transitHarmonic.frequency.value = 148;
        const transitFilter = ctx.createBiquadFilter();
        transitFilter.type = 'lowpass';
        transitFilter.frequency.value = 210;
        const transitGain = ctx.createGain();
        transitGain.gain.value = 0;
        transitOscillator.connect(transitFilter);
        transitHarmonic.connect(transitFilter);
        transitFilter.connect(transitGain);
        const transitPanner = ctx.createPanner();
        transitPanner.panningModel = 'HRTF';
        transitPanner.distanceModel = 'inverse';
        transitPanner.refDistance = 1;
        transitPanner.maxDistance = 1200;
        transitPanner.rolloffFactor = 0;
        transitGain.connect(transitPanner).connect(this.transitBus!);
        this.transitPanner = transitPanner;
        transitOscillator.start();
        transitHarmonic.start();
        this.transitGain = transitGain;

        // Layered electric hover propulsion: body tone, harmonic structure, turbine whine.
        const vehicleOscillator = ctx.createOscillator();
        vehicleOscillator.type = 'sawtooth';
        vehicleOscillator.frequency.value = 38;
        const vehicleHarmonic = ctx.createOscillator();
        vehicleHarmonic.type = 'sine';
        vehicleHarmonic.frequency.value = 76;
        const vehicleWhine = ctx.createOscillator();
        vehicleWhine.type = 'triangle';
        vehicleWhine.frequency.value = 154;
        const vehicleFilter = ctx.createBiquadFilter();
        vehicleFilter.type = 'lowpass';
        vehicleFilter.frequency.value = 520;
        const vehicleGain = ctx.createGain();
        vehicleGain.gain.value = 0;
        vehicleOscillator.connect(vehicleFilter);
        vehicleHarmonic.connect(vehicleFilter);
        vehicleWhine.connect(vehicleFilter);
        vehicleFilter.connect(vehicleGain).connect(this.vehicleBus!);
        vehicleOscillator.start();
        vehicleHarmonic.start();
        vehicleWhine.start();

        // Speed-dependent air layer adds motion without a constant loud hiss.
        const vehicleWindSource = ctx.createBufferSource();
        vehicleWindSource.buffer = softBuffer;
        vehicleWindSource.loop = true;
        const vehicleWindFilter = ctx.createBiquadFilter();
        vehicleWindFilter.type = 'bandpass';
        vehicleWindFilter.frequency.value = 820;
        vehicleWindFilter.Q.value = 0.38;
        const vehicleWindGain = ctx.createGain();
        vehicleWindGain.gain.value = 0;
        vehicleWindSource.connect(vehicleWindFilter).connect(vehicleWindGain).connect(this.vehicleBus!);
        vehicleWindSource.start();

        this.vehicleOscillator = vehicleOscillator;
        this.vehicleHarmonic = vehicleHarmonic;
        this.vehicleWhine = vehicleWhine;
        this.vehicleGain = vehicleGain;
        this.vehicleWindGain = vehicleWindGain;

        this.initialized = true;
      } catch {
        // A partially constructed graph must not leave an orphaned running context.
        if (ctx) ctx.close().catch(() => {});
        this.ctx = null;
        this.masterGain = null;
        this.ambienceBus = null;
        this.movementBus = null;
        this.vehicleBus = null;
        this.transitBus = null;
        this.mechanicalBus = null;
        this.waterBus = null;
        this.crowdBus = null;
        this.outdoorGain = null;
        this.indoorGain = null;
        this.waterGain = null;
        this.transitGain = null;
        this.transitPanner = null;
        this.waterPanner = null;
        this.mechanicalAmbienceGain = null;
        this.crowdGain = null;
        this.vehicleOscillator = null;
        this.vehicleHarmonic = null;
        this.vehicleWhine = null;
        this.vehicleGain = null;
        this.vehicleWindGain = null;
        this.initialized = false;
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private applyMaster(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.prefs.enabled ? this.prefs.masterVolume * AUDIO_MASTER_GAIN_SCALE : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  private applyCategoryGains(): void {
    if (!this.ctx || !this.initialized) return;
    const prefs = this.prefs;

    setSmoothGain(this.ctx, this.ambienceBus, prefs.cityAmbience ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.movementBus, prefs.movementSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.vehicleBus, prefs.vehicleSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.transitBus, prefs.transitSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.mechanicalBus, prefs.mechanicalSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.waterBus, prefs.waterSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.crowdBus, prefs.crowdSounds ? 1 : 0, 0.2);
  }

  updateEnvironment(env: EnvironmentIntelligenceState, spatial?: NocturneAudioSpatialState): void {
    if (!this.ctx || !this.initialized || !this.prefs.enabled || this.ctx.state !== 'running') return;

    const cityOn = this.prefs.cityAmbience ? 1 : 0;
    const transitOn = this.prefs.transitSounds ? 1 : 0;
    const waterOn = this.prefs.waterSounds ? 1 : 0;
    const mechanicalOn = this.prefs.mechanicalSounds ? 1 : 0;
    const crowdOn = this.prefs.crowdSounds ? 1 : 0;
    const now = this.ctx.currentTime;

    if (spatial) {
      const listener = this.ctx.listener;
      const { x, y, z, yaw } = spatial.listener;
      listener.positionX.setTargetAtTime(Number.isFinite(x) ? x : 0, now, 0.2);
      listener.positionY.setTargetAtTime(Number.isFinite(y) ? y : 0, now, 0.2);
      listener.positionZ.setTargetAtTime(Number.isFinite(z) ? z : 0, now, 0.2);
      listener.forwardX.setTargetAtTime(Math.sin(yaw), now, 0.2);
      listener.forwardY.setTargetAtTime(0, now, 0.2);
      listener.forwardZ.setTargetAtTime(Math.cos(yaw), now, 0.2);
      listener.upX.setTargetAtTime(0, now, 0.2);
      listener.upY.setTargetAtTime(1, now, 0.2);
      listener.upZ.setTargetAtTime(0, now, 0.2);

      if (spatial.nearestTransit) {
        this.transitPanner?.positionX.setTargetAtTime(spatial.nearestTransit.x, now, 0.3);
        this.transitPanner?.positionY.setTargetAtTime(1.5, now, 0.3);
        this.transitPanner?.positionZ.setTargetAtTime(spatial.nearestTransit.z, now, 0.3);
      }
      if (spatial.nearestWater) {
        this.waterPanner?.positionX.setTargetAtTime(spatial.nearestWater.x, now, 0.3);
        this.waterPanner?.positionY.setTargetAtTime(0.8, now, 0.3);
        this.waterPanner?.positionZ.setTargetAtTime(spatial.nearestWater.z, now, 0.3);
      }
    }

    this.outdoorGain?.gain.setTargetAtTime(env.outdoorAudioGain * 0.34 * cityOn, now, 0.45);
    this.indoorGain?.gain.setTargetAtTime(env.indoorAudioGain * 0.28 * cityOn, now, 0.45);
    this.waterGain?.gain.setTargetAtTime(env.waterAudioGain * 0.14 * waterOn, now, 0.35);
    this.transitGain?.gain.setTargetAtTime(env.transitAudioGain * 0.1 * transitOn, now, 0.35);
    this.mechanicalAmbienceGain?.gain.setTargetAtTime(
      env.mechanicalActivityLevel * 0.022 * mechanicalOn,
      now,
      0.55,
    );
    this.crowdGain?.gain.setTargetAtTime(
      Math.max(0, Math.min(1, env.activeCrowdRatio)) * 0.035 * crowdOn,
      now,
      0.7,
    );
  }

  playCue(kind: NocturneAudioCue, options?: {
    footstepClass?: 'hard' | 'metal' | 'glass' | 'wet' | 'soft' | 'stair' | 'asphalt';
  }): void {
    if (!this.ctx || !this.masterGain || !this.prefs.enabled || this.ctx.state !== 'running') return;

    const category = getAudioCueCategory(kind);
    const destination = this.getCategoryBus(category);
    if (!destination) return;

    const now = this.ctx.currentTime;
    const playSweep = (
      wave: OscillatorType,
      startHz: number,
      endHz: number,
      durationSec: number,
      volume: number,
      delaySec = 0,
    ) => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const t0 = now + delaySec;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const duration = Math.max(0.025, durationSec);
      osc.type = wave;
      osc.frequency.setValueAtTime(Math.max(1, startHz), t0);
      if (Math.abs(endHz - startHz) > 0.01) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, endHz), t0 + duration);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.0002, volume),
        t0 + Math.min(0.025, duration * 0.25),
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain).connect(destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.015);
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
        playSweep('triangle', 110, 440, 0.2, 0.014, 0.025);
        return;
      case 'vehicle-brake':
        playSweep('sawtooth', 210, 58, 0.24, 0.028);
        return;
    }
  }

  private getCategoryBus(category: NocturneAudioCategory): GainNode | null {
    switch (category) {
      case 'city': return this.ambienceBus;
      case 'movement': return this.movementBus;
      case 'vehicle': return this.vehicleBus;
      case 'transit': return this.transitBus;
      case 'mechanical': return this.mechanicalBus;
      case 'water': return this.waterBus;
      case 'crowd': return this.crowdBus;
    }
    return null;
  }

  /** Update the local electric hover vehicle's layered propulsion and air response. */
  updateVehicleState(input: {
    active: boolean;
    speedMps: number;
    boost?: boolean;
    lateralSpeedMps?: number;
  }): void {
    if (
      !this.ctx ||
      !this.prefs.enabled ||
      !this.vehicleGain ||
      !this.vehicleOscillator ||
      !this.vehicleHarmonic ||
      !this.vehicleWhine ||
      !this.vehicleWindGain
    ) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const speed = Number.isFinite(input.speedMps)
      ? Math.max(0, Math.min(32, input.speedMps))
      : 0;
    const lateral = Number.isFinite(input.lateralSpeedMps)
      ? Math.abs(input.lateralSpeedMps ?? 0)
      : 0;
    const boost = Boolean(input.boost);
    const targetGain = input.active
      ? Math.min(0.055, 0.005 + speed * 0.00105 + (boost ? 0.014 : 0) + Math.min(0.006, lateral * 0.0007))
      : 0;
    const windGain = input.active
      ? Math.min(0.014, speed * 0.00034 + (boost ? 0.0025 : 0))
      : 0;

    this.vehicleOscillator.frequency.setTargetAtTime(
      38 + speed * 2.1 + (boost ? 14 : 0),
      now,
      0.12,
    );
    this.vehicleHarmonic.frequency.setTargetAtTime(
      76 + speed * 3.6 + (boost ? 28 : 0),
      now,
      0.15,
    );
    this.vehicleWhine.frequency.setTargetAtTime(
      154 + speed * 7.2 + (boost ? 92 : 0),
      now,
      0.18,
    );
    this.vehicleGain.gain.setTargetAtTime(targetGain, now, input.active ? 0.18 : 0.12);
    this.vehicleWindGain.gain.setTargetAtTime(windGain, now, 0.3);
  }

  /** Read-only runtime diagnostics used by E2E health checks and support reports. */
  getDiagnostics(): {
    supported: boolean;
    initialized: boolean;
    enabled: boolean;
    contextState: AudioContextState | 'unavailable';
    masterVolume: number;
    targetMasterGain: number;
  } {
    return {
      supported: Boolean(this.ctx),
      initialized: this.initialized,
      enabled: this.prefs.enabled,
      contextState: this.ctx?.state ?? 'unavailable',
      masterVolume: this.prefs.masterVolume,
      targetMasterGain: this.prefs.enabled ? this.prefs.masterVolume * AUDIO_MASTER_GAIN_SCALE : 0,
    };
  }

  /** Suspend all synthesis while the World is hidden or inactive. */
  setWorldActive(active: boolean): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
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
    this.masterGain = null;
    this.ambienceBus = null;
    this.movementBus = null;
    this.vehicleBus = null;
    this.transitBus = null;
    this.mechanicalBus = null;
    this.waterBus = null;
    this.crowdBus = null;
    this.outdoorGain = null;
    this.indoorGain = null;
    this.waterGain = null;
    this.transitGain = null;
    this.transitPanner = null;
    this.waterPanner = null;
    this.mechanicalAmbienceGain = null;
    this.crowdGain = null;
    this.vehicleOscillator = null;
    this.vehicleHarmonic = null;
    this.vehicleWhine = null;
    this.vehicleGain = null;
    this.vehicleWindGain = null;
  }
}
