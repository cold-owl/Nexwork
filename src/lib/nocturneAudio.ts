/**
 * NOCTURNE — Procedural spatial 3D environmental audio engine.
 *
 * Pure native Web Audio API synthesis — zero external media requests, zero WASM
 * audio runtimes, and zero `eval` calls. The engine owns one gesture-gated
 * AudioContext, routes layers through grouped volume buses (ambient / sfx /
 * vehicle) and category buses, applies real HRTF 3D distance attenuation and
 * interior/exterior acoustic occlusion, and reuses all continuous nodes across
 * frames to stay lightweight.
 */

import type { EnvironmentIntelligenceState } from './nocturneLivingCity';
import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  AUDIO_PREFS_STORAGE_KEY,
  AudioVoiceLimiter,
  clamp01,
  clampRange,
  computeDopplerRatio,
  computeFootstepVariation,
  computeListenerBasis,
  computeOutdoorSoundscapeTargets,
  computeVehicleAudioTargets,
  createVehicleAudioEdgeState,
  evaluateVehicleAudioEdges,
  getInteriorAcousticProfile,
  resolveFootstepAcousticProfile,
  type ExtendedFootstepSurface,
  type FootstepVariation,
  type SpatialListenerState,
  type VehicleAudioInput,
} from './nocturneAudioModel';

export { AUDIO_PREFS_STORAGE_KEY };

/** Shared with the pure audio model; keeps the runtime mix at the tested target level. */
export const AUDIO_MASTER_GAIN_SCALE = 0.34;

export type NocturneAudioCue =
  | 'door'
  | 'door-open'
  | 'door-close'
  | 'elevator-call'
  | 'elevator-arrive'
  | 'station-chime'
  | 'footstep'
  | 'footstep-stop'
  | 'jump'
  | 'land'
  | 'dash'
  | 'transform'
  | 'vehicle-start'
  | 'vehicle-stop'
  | 'vehicle-boost'
  | 'vehicle-boost-charge'
  | 'vehicle-boost-release'
  | 'vehicle-brake'
  | 'portal-enter'
  | 'portal-exit'
  | 'interact-confirm'
  | 'nav-chime'
  | 'water-splash'
  | 'bird-call'
  | 'traffic-pass'
  | 'ambient-detail';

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
  muted: boolean;
  masterVolume: number;
  ambientVolume: number;
  sfxVolume: number;
  vehicleVolume: number;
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
  muted: false,
  masterVolume: 0.45,
  ambientVolume: 1,
  sfxVolume: 1,
  vehicleVolume: 1,
  cityAmbience: true,
  movementSounds: true,
  vehicleSounds: true,
  transitSounds: true,
  mechanicalSounds: true,
  waterSounds: true,
  crowdSounds: true,
};

type AudioPrefsInput = Partial<NocturneAudioPrefs> | null | undefined;

function readUnitVolume(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp01(raw) : fallback;
}

export function normalizeAudioPrefs(input: AudioPrefsInput): NocturneAudioPrefs {
  const prefs: Partial<NocturneAudioPrefs> = input && typeof input === 'object' ? input : {};

  return {
    enabled: prefs.enabled === undefined ? DEFAULT_AUDIO_PREFS.enabled : prefs.enabled === true,
    muted: prefs.muted === true,
    masterVolume: readUnitVolume(prefs.masterVolume, DEFAULT_AUDIO_PREFS.masterVolume),
    ambientVolume: readUnitVolume(prefs.ambientVolume, DEFAULT_AUDIO_PREFS.ambientVolume),
    sfxVolume: readUnitVolume(prefs.sfxVolume, DEFAULT_AUDIO_PREFS.sfxVolume),
    vehicleVolume: readUnitVolume(prefs.vehicleVolume, DEFAULT_AUDIO_PREFS.vehicleVolume),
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
    case 'footstep-stop':
    case 'jump':
    case 'land':
    case 'dash':
    case 'transform':
      return 'movement';
    case 'vehicle-start':
    case 'vehicle-stop':
    case 'vehicle-boost':
    case 'vehicle-boost-charge':
    case 'vehicle-boost-release':
    case 'vehicle-brake':
      return 'vehicle';
    case 'station-chime':
      return 'transit';
    case 'water-splash':
      return 'water';
    case 'bird-call':
    case 'traffic-pass':
    case 'ambient-detail':
      return 'city';
    case 'door':
    case 'door-open':
    case 'door-close':
    case 'elevator-call':
    case 'elevator-arrive':
    case 'portal-enter':
    case 'portal-exit':
    case 'interact-confirm':
    case 'nav-chime':
      return 'mechanical';
  }
  return 'mechanical';
}

function getCuePriority(kind: NocturneAudioCue): number {
  switch (kind) {
    case 'door-open':
    case 'door-close':
    case 'door':
    case 'portal-enter':
    case 'portal-exit':
    case 'station-chime':
    case 'elevator-arrive':
    case 'vehicle-start':
    case 'vehicle-stop':
      return 9;
    case 'jump':
    case 'land':
    case 'dash':
    case 'transform':
    case 'interact-confirm':
    case 'nav-chime':
    case 'vehicle-boost':
    case 'vehicle-brake':
      return 8;
    case 'footstep':
    case 'elevator-call':
    case 'water-splash':
      return 7;
    case 'footstep-stop':
    case 'vehicle-boost-charge':
    case 'vehicle-boost-release':
      return 5;
    case 'bird-call':
    case 'traffic-pass':
    case 'ambient-detail':
    default:
      return 2;
  }
}

function createNoiseBuffer(ctx: AudioContext, seconds: number, kind: 'brown' | 'pink' | 'white'): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;

  // Pink noise accumulator (Paul Kellet's economical 3-pole approximation)
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;

  for (let i = 0; i < sampleCount; i++) {
    const white = Math.random() * 2 - 1;
    if (kind === 'brown') {
      last = (last + 0.02 * white) / 1.02;
      data[i] = Math.max(-1, Math.min(1, last * 3.1));
    } else if (kind === 'pink') {
      b0 = 0.997 * b0 + white * 0.0290;
      b1 = 0.985 * b1 + white * 0.0325;
      b2 = 0.950 * b2 + white * 0.0480;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.184) * 1.1));
    } else {
      last = last * 0.62 + white * 0.38;
      data[i] = last * 0.72;
    }
  }
  return buffer;
}

function configureSpatialPanner(
  panner: PannerNode,
  refDistanceM: number,
  maxDistanceM: number,
  rolloffFactor = 1.0,
): void {
  try {
    panner.panningModel = 'HRTF';
  } catch {
    panner.panningModel = 'equalpower';
  }
  panner.distanceModel = 'inverse';
  panner.refDistance = Math.max(0.5, refDistanceM);
  panner.maxDistance = Math.max(panner.refDistance + 1, maxDistanceM);
  panner.rolloffFactor = Math.max(0.1, rolloffFactor);
}

function setSmoothParam(
  ctx: AudioContext,
  param: AudioParam | null | undefined,
  value: number,
  timeConstant = 0.25,
): void {
  if (!param || ctx.state === 'closed' || !Number.isFinite(value)) return;
  param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}

function setSmoothGain(
  ctx: AudioContext,
  node: GainNode | null,
  value: number,
  timeConstant = 0.25,
): void {
  if (!node || ctx.state === 'closed') return;
  node.gain.setTargetAtTime(clamp01(value), ctx.currentTime, timeConstant);
}

export interface SpatialEmitterPoint {
  x: number;
  y?: number;
  z: number;
  speedMps?: number;
  vx?: number;
  vz?: number;
}

export interface NocturneAudioSpatialState {
  listener: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    /** Optional full 3D camera forward vector for accurate HRTF orientation. */
    forwardX?: number;
    forwardY?: number;
    forwardZ?: number;
  };
  nearestTransit: SpatialEmitterPoint | null;
  nearestWater: SpatialEmitterPoint | null;
  nearestPod?: SpatialEmitterPoint | null;
  nearestVegetation?: SpatialEmitterPoint | null;
  /** 0..1 proximity to trees/gardens/Commons park */
  vegetationProximity?: number;
  /** 0..1 proximity to maglev corridors/urban transit plazas */
  trafficProximity?: number;
  /** Active district interior when inside a building (selects distinct room acoustics). */
  interiorDistrictId?: MasterplanDistrictId | null;
  /** Current player speed for wind rush modulation. */
  playerSpeedMps?: number;
}

export interface NocturneAudioCueOptions {
  footstepClass?: ExtendedFootstepSurface;
  running?: boolean;
  speedMps?: number;
  impactSpeedMps?: number;
  variation?: FootstepVariation | null;
  insideBuilding?: boolean;
  districtId?: MasterplanDistrictId | null;
  position?: { x: number; y: number; z: number } | null;
}

export interface NocturneAudioDiagnostics {
  supported: boolean;
  initialized: boolean;
  enabled: boolean;
  muted: boolean;
  contextState: AudioContextState | 'unavailable';
  masterVolume: number;
  ambientVolume: number;
  sfxVolume: number;
  vehicleVolume: number;
  targetMasterGain: number;
  activeVoices: number;
  voiceDrops: number;
  interiorProfileId: MasterplanDistrictId | null;
  darknessFactor: number;
  spatialEmitterCount: number;
  birdCallsPlayed: number;
  passBysPlayed: number;
  worldActive: boolean;
}

interface NoiseLayerNodes {
  filter: BiquadFilterNode;
  gain: GainNode;
}

export class NocturneAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Group volume buses
  private ambientGroup: GainNode | null = null;
  private sfxGroup: GainNode | null = null;
  private vehicleGroup: GainNode | null = null;

  // Shared low-pass occlusion filter for exterior sound beds when entering buildings
  private exteriorOcclusionFilter: BiquadFilterNode | null = null;

  // Category buses
  private ambienceBus: GainNode | null = null;
  private movementBus: GainNode | null = null;
  private vehicleBus: GainNode | null = null;
  private transitBus: GainNode | null = null;
  private mechanicalBus: GainNode | null = null;
  private waterBus: GainNode | null = null;
  private crowdBus: GainNode | null = null;

  // Continuous reusable noise buffers (shared across one-shots to avoid allocations)
  private softNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  // Outdoor continuous ambience layers
  private outdoorRoomLayer: NoiseLayerNodes | null = null;
  private windLayer: NoiseLayerNodes | null = null;
  private cityTrafficLayer: NoiseLayerNodes | null = null;
  private foliageLayer: NoiseLayerNodes | null = null;
  private foliagePanner: PannerNode | null = null;
  private insectLayer: NoiseLayerNodes | null = null;

  // Interior continuous ambience layers (district-keyed)
  private indoorRoomLayer: NoiseLayerNodes | null = null;
  private indoorHvacLayer: NoiseLayerNodes | null = null;
  private indoorHumOsc: OscillatorNode | null = null;
  private indoorHumGain: GainNode | null = null;

  // Spatialized water, crowd, maglev, and passing PRT pod layers
  private waterLayer: NoiseLayerNodes | null = null;
  private waterPanner: PannerNode | null = null;
  private crowdLayer: NoiseLayerNodes | null = null;
  private mechanicalAmbienceLayer: NoiseLayerNodes | null = null;

  private transitOscillator: OscillatorNode | null = null;
  private transitHarmonic: OscillatorNode | null = null;
  private transitFilter: BiquadFilterNode | null = null;
  private transitGain: GainNode | null = null;
  private transitPanner: PannerNode | null = null;

  private podOscillator: OscillatorNode | null = null;
  private podFilter: BiquadFilterNode | null = null;
  private podGain: GainNode | null = null;
  private podPanner: PannerNode | null = null;

  // Layered electric hover vehicle propulsion nodes (all reused continuously)
  private vehicleIdleOsc: OscillatorNode | null = null;
  private vehicleIdleGain: GainNode | null = null;
  private vehicleBodyOsc: OscillatorNode | null = null;
  private vehicleBodyFilter: BiquadFilterNode | null = null;
  private vehicleBodyGain: GainNode | null = null;
  private vehicleTurbineOsc: OscillatorNode | null = null;
  private vehicleTurbineFilter: BiquadFilterNode | null = null;
  private vehicleTurbineGain: GainNode | null = null;
  private vehicleRepulsorOsc: OscillatorNode | null = null;
  private vehicleRepulsorGain: GainNode | null = null;
  private vehicleWindFilter: BiquadFilterNode | null = null;
  private vehicleWindGain: GainNode | null = null;
  private vehicleReverseOsc: OscillatorNode | null = null;
  private vehicleReverseGain: GainNode | null = null;
  private vehicleBrakeFilter: BiquadFilterNode | null = null;
  private vehicleBrakeGain: GainNode | null = null;
  private vehicleSkidFilter: BiquadFilterNode | null = null;
  private vehicleSkidGain: GainNode | null = null;
  private vehicleBoostChargeOsc: OscillatorNode | null = null;
  private vehicleBoostChargeGain: GainNode | null = null;
  private vehicleBoostFilter: BiquadFilterNode | null = null;
  private vehicleBoostGain: GainNode | null = null;

  // Pure runtime state trackers
  private readonly voiceLimiter = new AudioVoiceLimiter();
  private readonly vehicleEdgeState = createVehicleAudioEdgeState();
  private lastEnvTimeSec = 0;
  private lastVehicleTimeSec = 0;
  private lastListenerState: SpatialListenerState = {
    x: 0,
    y: 1.6,
    z: 0,
    forwardX: 0,
    forwardY: 0,
    forwardZ: -1,
    insideBuilding: false,
  };
  private lastInteriorDistrictId: MasterplanDistrictId | null = null;
  private lastDarknessFactor = 0;
  private lastSpatialEmitterCount = 0;
  private birdCooldownSec = 6;
  private passByCooldownSec = 10;
  private ambientDetailCooldownSec = 16;
  private footstepCounter = 0;
  private voiceDrops = 0;
  private birdCallsPlayed = 0;
  private passBysPlayed = 0;
  private worldActive = true;

  private initialized = false;
  private disposed = false;
  private prefs: NocturneAudioPrefs = { ...DEFAULT_AUDIO_PREFS };

  constructor(initialPrefs?: Partial<NocturneAudioPrefs> | null) {
    if (initialPrefs) {
      this.prefs = normalizeAudioPrefs(initialPrefs);
    }
  }

  /** Apply preferences. Context creation/resume is attempted only while audio is enabled. */
  setPrefs(next: NocturneAudioPrefs): boolean {
    this.prefs = normalizeAudioPrefs(next);

    if (this.isAudible() && this.worldActive) {
      this.ensureStarted();
      this.applyCategoryGains();
      this.applyMaster();
    } else {
      this.applyMaster();
      // Muting is a resource boundary, not only a zero-volume mix. Suspend the
      // entire synthesis graph while muted, disabled, or outside the active World.
      // This also closes the race where a pending resume() completes after mute.
      if (this.ctx && this.ctx.state !== 'closed' && this.ctx.state !== 'suspended') {
        this.ctx.suspend().catch(() => {});
      }
    }

    return Boolean(this.ctx && this.initialized && !this.disposed);
  }

  private isAudible(): boolean {
    return this.prefs.enabled && !this.prefs.muted;
  }

  private getTargetMasterGain(): number {
    return this.isAudible() ? this.prefs.masterVolume * AUDIO_MASTER_GAIN_SCALE : 0;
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

        const createGroup = (target: AudioNode): GainNode => {
          const g = ctx!.createGain();
          g.gain.value = 1;
          g.connect(target);
          return g;
        };

        this.ambientGroup = createGroup(master);
        this.sfxGroup = createGroup(master);
        this.vehicleGroup = createGroup(master);

        const extFilter = ctx.createBiquadFilter();
        extFilter.type = 'lowpass';
        extFilter.frequency.value = 5200;
        extFilter.Q.value = 0.45;
        extFilter.connect(this.ambientGroup);
        this.exteriorOcclusionFilter = extFilter;

        this.ambienceBus = createGroup(this.ambientGroup);
        this.transitBus = createGroup(extFilter);
        this.waterBus = createGroup(extFilter);
        this.crowdBus = createGroup(this.ambientGroup);
        this.movementBus = createGroup(this.sfxGroup);
        this.mechanicalBus = createGroup(this.sfxGroup);
        this.vehicleBus = createGroup(this.vehicleGroup);

        const brownBuffer = createNoiseBuffer(ctx, 4, 'brown');
        const softBuffer = createNoiseBuffer(ctx, 3, 'white');
        const pinkBuffer = createNoiseBuffer(ctx, 3.5, 'pink');
        this.brownNoiseBuffer = brownBuffer;
        this.softNoiseBuffer = softBuffer;
        this.pinkNoiseBuffer = pinkBuffer;

        const startNoiseLayer = (
          buffer: AudioBuffer,
          filterType: BiquadFilterType,
          frequency: number,
          q: number,
          destination: AudioNode,
        ): NoiseLayerNodes => {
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
          return { filter, gain };
        };

        // --- Outdoor soundscape beds (routed through exterior occlusion filter) ---
        this.outdoorRoomLayer = startNoiseLayer(brownBuffer, 'lowpass', 240, 0.65, extFilter);
        this.windLayer = startNoiseLayer(pinkBuffer, 'bandpass', 320, 0.85, extFilter);
        const windLfo = ctx.createOscillator();
        windLfo.type = 'sine';
        windLfo.frequency.value = 0.09;
        const windLfoGain = ctx.createGain();
        windLfoGain.gain.value = 95;
        windLfo.connect(windLfoGain).connect(this.windLayer.filter.frequency);
        windLfo.start();

        this.cityTrafficLayer = startNoiseLayer(brownBuffer, 'lowpass', 290, 0.55, extFilter);

        // Foliage rustle spatialized near real park/planter clusters
        const foliagePanner = ctx.createPanner();
        configureSpatialPanner(foliagePanner, 6, 130, 1.0);
        foliagePanner.connect(extFilter);
        this.foliagePanner = foliagePanner;
        this.foliageLayer = startNoiseLayer(pinkBuffer, 'bandpass', 2100, 1.15, foliagePanner);

        // Subtle nighttime insect texture (AM pulse feeds an intermediate gain so
        // daytime output stays strictly silent when insectLayer.gain is 0)
        const insectSource = ctx.createBufferSource();
        insectSource.buffer = softBuffer;
        insectSource.loop = true;
        const insectFilter = ctx.createBiquadFilter();
        insectFilter.type = 'bandpass';
        insectFilter.frequency.value = 4100;
        insectFilter.Q.value = 5.2;
        const insectAm = ctx.createGain();
        insectAm.gain.value = 0.55;
        const insectLfo = ctx.createOscillator();
        insectLfo.type = 'sine';
        insectLfo.frequency.value = 11.5;
        const insectLfoDepth = ctx.createGain();
        insectLfoDepth.gain.value = 0.42;
        insectLfo.connect(insectLfoDepth).connect(insectAm.gain);
        const insectGain = ctx.createGain();
        insectGain.gain.value = 0;
        insectSource.connect(insectFilter).connect(insectAm).connect(insectGain).connect(extFilter);
        insectSource.start();
        insectLfo.start();
        this.insectLayer = { filter: insectFilter, gain: insectGain };

        // --- Interior district-keyed acoustic beds ---
        this.indoorRoomLayer = startNoiseLayer(brownBuffer, 'bandpass', 140, 1.3, this.ambienceBus);
        this.indoorHvacLayer = startNoiseLayer(softBuffer, 'lowpass', 320, 0.65, this.ambienceBus);
        const humOsc = ctx.createOscillator();
        humOsc.type = 'sine';
        humOsc.frequency.value = 60;
        const humGain = ctx.createGain();
        humGain.gain.value = 0;
        humOsc.connect(humGain).connect(this.ambienceBus);
        humOsc.start();
        this.indoorHumOsc = humOsc;
        this.indoorHumGain = humGain;

        // --- Water feature: true HRTF spatial distance attenuation ---
        const waterPanner = ctx.createPanner();
        configureSpatialPanner(waterPanner, 5, 140, 1.0);
        waterPanner.connect(this.waterBus);
        this.waterPanner = waterPanner;
        this.waterLayer = startNoiseLayer(pinkBuffer, 'bandpass', 1480, 0.72, waterPanner);

        // --- Mechanical building ventilation / subtle equipment bed ---
        this.mechanicalAmbienceLayer = startNoiseLayer(softBuffer, 'lowpass', 340, 0.65, this.mechanicalBus);

        // --- Crowd presence: muffled distant texture ---
        this.crowdLayer = startNoiseLayer(pinkBuffer, 'bandpass', 690, 0.48, this.crowdBus);

        // --- Spatialized maglev electrical hum (real rolloff!) ---
        const transitOscillator = ctx.createOscillator();
        transitOscillator.type = 'sine';
        transitOscillator.frequency.value = 74;
        const transitHarmonic = ctx.createOscillator();
        transitHarmonic.type = 'triangle';
        transitHarmonic.frequency.value = 148;
        const transitFilter = ctx.createBiquadFilter();
        transitFilter.type = 'lowpass';
        transitFilter.frequency.value = 240;
        const transitGain = ctx.createGain();
        transitGain.gain.value = 0;
        transitOscillator.connect(transitFilter);
        transitHarmonic.connect(transitFilter);
        transitFilter.connect(transitGain);
        const transitPanner = ctx.createPanner();
        configureSpatialPanner(transitPanner, 12, 260, 1.0);
        transitGain.connect(transitPanner).connect(this.transitBus);
        transitOscillator.start();
        transitHarmonic.start();
        this.transitOscillator = transitOscillator;
        this.transitHarmonic = transitHarmonic;
        this.transitFilter = transitFilter;
        this.transitGain = transitGain;
        this.transitPanner = transitPanner;

        // --- Spatialized nearby PRT pod hum (real rolloff + doppler shift!) ---
        const podOsc = ctx.createOscillator();
        podOsc.type = 'triangle';
        podOsc.frequency.value = 112;
        const podFilter = ctx.createBiquadFilter();
        podFilter.type = 'lowpass';
        podFilter.frequency.value = 380;
        const podGain = ctx.createGain();
        podGain.gain.value = 0;
        const podPanner = ctx.createPanner();
        configureSpatialPanner(podPanner, 6, 150, 1.0);
        podOsc.connect(podFilter).connect(podGain).connect(podPanner).connect(this.transitBus);
        podOsc.start();
        this.podOscillator = podOsc;
        this.podFilter = podFilter;
        this.podGain = podGain;
        this.podPanner = podPanner;

        // --- Layered electric hover vehicle propulsion ---
        const idleOsc = ctx.createOscillator();
        idleOsc.type = 'sine';
        idleOsc.frequency.value = 58;
        const idleGain = ctx.createGain();
        idleGain.gain.value = 0;
        idleOsc.connect(idleGain).connect(this.vehicleBus);
        idleOsc.start();
        this.vehicleIdleOsc = idleOsc;
        this.vehicleIdleGain = idleGain;

        const bodyOsc = ctx.createOscillator();
        bodyOsc.type = 'sawtooth';
        bodyOsc.frequency.value = 46;
        const bodyFilter = ctx.createBiquadFilter();
        bodyFilter.type = 'lowpass';
        bodyFilter.frequency.value = 180;
        const bodyGain = ctx.createGain();
        bodyGain.gain.value = 0;
        bodyOsc.connect(bodyFilter).connect(bodyGain).connect(this.vehicleBus);
        bodyOsc.start();
        this.vehicleBodyOsc = bodyOsc;
        this.vehicleBodyFilter = bodyFilter;
        this.vehicleBodyGain = bodyGain;

        const turbineOsc = ctx.createOscillator();
        turbineOsc.type = 'triangle';
        turbineOsc.frequency.value = 290;
        const turbineFilter = ctx.createBiquadFilter();
        turbineFilter.type = 'bandpass';
        turbineFilter.frequency.value = 540;
        turbineFilter.Q.value = 1.6;
        const turbineGain = ctx.createGain();
        turbineGain.gain.value = 0;
        turbineOsc.connect(turbineFilter).connect(turbineGain).connect(this.vehicleBus);
        turbineOsc.start();
        this.vehicleTurbineOsc = turbineOsc;
        this.vehicleTurbineFilter = turbineFilter;
        this.vehicleTurbineGain = turbineGain;

        const repulsorOsc = ctx.createOscillator();
        repulsorOsc.type = 'sine';
        repulsorOsc.frequency.value = 112;
        const repulsorGain = ctx.createGain();
        repulsorGain.gain.value = 0;
        repulsorOsc.connect(repulsorGain).connect(this.vehicleBus);
        repulsorOsc.start();
        this.vehicleRepulsorOsc = repulsorOsc;
        this.vehicleRepulsorGain = repulsorGain;

        const vWind = startNoiseLayer(pinkBuffer, 'bandpass', 420, 0.42, this.vehicleBus);
        this.vehicleWindFilter = vWind.filter;
        this.vehicleWindGain = vWind.gain;

        const reverseOsc = ctx.createOscillator();
        reverseOsc.type = 'sine';
        reverseOsc.frequency.value = 214;
        const reverseGain = ctx.createGain();
        reverseGain.gain.value = 0;
        reverseOsc.connect(reverseGain).connect(this.vehicleBus);
        reverseOsc.start();
        this.vehicleReverseOsc = reverseOsc;
        this.vehicleReverseGain = reverseGain;

        const vBrake = startNoiseLayer(softBuffer, 'bandpass', 520, 1.4, this.vehicleBus);
        this.vehicleBrakeFilter = vBrake.filter;
        this.vehicleBrakeGain = vBrake.gain;

        const vSkid = startNoiseLayer(softBuffer, 'bandpass', 950, 1.9, this.vehicleBus);
        this.vehicleSkidFilter = vSkid.filter;
        this.vehicleSkidGain = vSkid.gain;

        const boostChargeOsc = ctx.createOscillator();
        boostChargeOsc.type = 'sine';
        boostChargeOsc.frequency.value = 260;
        const boostChargeGain = ctx.createGain();
        boostChargeGain.gain.value = 0;
        boostChargeOsc.connect(boostChargeGain).connect(this.vehicleBus);
        boostChargeOsc.start();
        this.vehicleBoostChargeOsc = boostChargeOsc;
        this.vehicleBoostChargeGain = boostChargeGain;

        const vBoost = startNoiseLayer(brownBuffer, 'bandpass', 1200, 0.9, this.vehicleBus);
        this.vehicleBoostFilter = vBoost.filter;
        this.vehicleBoostGain = vBoost.gain;

        this.initialized = true;
      } catch {
        // A partially constructed graph must not leave an orphaned running context.
        this.disposeContextOnly();
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended' && this.worldActive && this.isAudible()) {
      this.ctx.resume().catch(() => {});
    }
  }

  private applyMaster(): void {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(this.getTargetMasterGain(), this.ctx.currentTime, 0.14);
  }

  private applyCategoryGains(): void {
    if (!this.ctx || !this.initialized) return;
    const prefs = this.prefs;

    setSmoothGain(this.ctx, this.ambientGroup, prefs.ambientVolume, 0.16);
    setSmoothGain(this.ctx, this.sfxGroup, prefs.sfxVolume, 0.14);
    setSmoothGain(this.ctx, this.vehicleGroup, prefs.vehicleVolume, 0.14);

    setSmoothGain(this.ctx, this.ambienceBus, prefs.cityAmbience ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.movementBus, prefs.movementSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.vehicleBus, prefs.vehicleSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.transitBus, prefs.transitSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.mechanicalBus, prefs.mechanicalSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.waterBus, prefs.waterSounds ? 1 : 0, 0.2);
    setSmoothGain(this.ctx, this.crowdBus, prefs.crowdSounds ? 1 : 0, 0.2);
  }

  updateEnvironment(env: EnvironmentIntelligenceState, spatial?: NocturneAudioSpatialState): void {
    if (!this.ctx || !this.initialized || !this.isAudible() || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const dt = this.lastEnvTimeSec > 0 ? clampRange(now - this.lastEnvTimeSec, 0, 1.0) : 0.25;
    this.lastEnvTimeSec = now;

    const cityOn = this.prefs.cityAmbience ? 1 : 0;
    const transitOn = this.prefs.transitSounds ? 1 : 0;
    const waterOn = this.prefs.waterSounds ? 1 : 0;
    const mechanicalOn = this.prefs.mechanicalSounds ? 1 : 0;
    const crowdOn = this.prefs.crowdSounds ? 1 : 0;

    const inside = env.playerNearBuilding || Boolean(spatial?.interiorDistrictId);
    const districtId = spatial?.interiorDistrictId ?? this.lastInteriorDistrictId;
    this.lastInteriorDistrictId = inside ? (spatial?.interiorDistrictId ?? 'central-nexus') : null;
    this.lastDarknessFactor = clamp01(env.darknessFactor);

    let emitterCount = 0;

    if (spatial) {
      const listener = this.ctx.listener;
      const lx = Number.isFinite(spatial.listener.x) ? spatial.listener.x : 0;
      const ly = Number.isFinite(spatial.listener.y) ? spatial.listener.y : 1.6;
      const lz = Number.isFinite(spatial.listener.z) ? spatial.listener.z : 0;
      const fxRaw = spatial.listener.forwardX ?? Math.sin(spatial.listener.yaw);
      const fyRaw = spatial.listener.forwardY ?? 0;
      const fzRaw = spatial.listener.forwardZ ?? Math.cos(spatial.listener.yaw);
      const basis = computeListenerBasis(fxRaw, fyRaw, fzRaw);

      this.lastListenerState = {
        x: lx,
        y: ly,
        z: lz,
        forwardX: basis.forwardX,
        forwardY: basis.forwardY,
        forwardZ: basis.forwardZ,
        upX: basis.upX,
        upY: basis.upY,
        upZ: basis.upZ,
        insideBuilding: inside,
      };

      setSmoothParam(this.ctx, listener.positionX, lx, 0.14);
      setSmoothParam(this.ctx, listener.positionY, ly, 0.14);
      setSmoothParam(this.ctx, listener.positionZ, lz, 0.14);
      setSmoothParam(this.ctx, listener.forwardX, basis.forwardX, 0.12);
      setSmoothParam(this.ctx, listener.forwardY, basis.forwardY, 0.12);
      setSmoothParam(this.ctx, listener.forwardZ, basis.forwardZ, 0.12);
      setSmoothParam(this.ctx, listener.upX, basis.upX, 0.12);
      setSmoothParam(this.ctx, listener.upY, basis.upY, 0.12);
      setSmoothParam(this.ctx, listener.upZ, basis.upZ, 0.12);

      if (spatial.nearestTransit && this.transitPanner) {
        emitterCount += 1;
        const ty = spatial.nearestTransit.y ?? 6.5;
        setSmoothParam(this.ctx, this.transitPanner.positionX, spatial.nearestTransit.x, 0.25);
        setSmoothParam(this.ctx, this.transitPanner.positionY, ty, 0.25);
        setSmoothParam(this.ctx, this.transitPanner.positionZ, spatial.nearestTransit.z, 0.25);
        if (this.transitOscillator && this.transitHarmonic) {
          const doppler = computeDopplerRatio(this.lastListenerState, {
            id: 'maglev',
            kind: 'maglev',
            x: spatial.nearestTransit.x,
            y: ty,
            z: spatial.nearestTransit.z,
            vx: spatial.nearestTransit.vx,
            vz: spatial.nearestTransit.vz,
            refDistanceM: 12,
            maxDistanceM: 260,
          });
          const speedLift = clampRange(spatial.nearestTransit.speedMps ?? 0, 0, 45) * 0.45;
          setSmoothParam(this.ctx, this.transitOscillator.frequency, (72 + speedLift) * doppler, 0.2);
          setSmoothParam(this.ctx, this.transitHarmonic.frequency, (144 + speedLift * 2) * doppler, 0.2);
          setSmoothParam(this.ctx, this.transitFilter?.frequency, 220 + speedLift * 14, 0.25);
        }
      }

      if (spatial.nearestPod && this.podPanner && this.podGain && this.podOscillator) {
        emitterCount += 1;
        const py = spatial.nearestPod.y ?? 1.8;
        const podSpeed = Math.abs(spatial.nearestPod.speedMps ?? 0);
        const podDist = Math.hypot(
          spatial.nearestPod.x - lx,
          py - ly,
          spatial.nearestPod.z - lz,
        );
        setSmoothParam(this.ctx, this.podPanner.positionX, spatial.nearestPod.x, 0.16);
        setSmoothParam(this.ctx, this.podPanner.positionY, py, 0.16);
        setSmoothParam(this.ctx, this.podPanner.positionZ, spatial.nearestPod.z, 0.16);
        const doppler = computeDopplerRatio(this.lastListenerState, {
          id: 'pod',
          kind: 'pod',
          x: spatial.nearestPod.x,
          y: py,
          z: spatial.nearestPod.z,
          vx: spatial.nearestPod.vx,
          vz: spatial.nearestPod.vz,
          refDistanceM: 6,
          maxDistanceM: 150,
        });
        setSmoothParam(this.ctx, this.podOscillator.frequency, (108 + podSpeed * 6.2) * doppler, 0.16);
        setSmoothParam(this.ctx, this.podFilter?.frequency, 320 + podSpeed * 28, 0.2);
        const podActiveGain =
          podDist < 145 && podSpeed > 0.35
            ? clamp01(0.02 + (podSpeed / 16) * 0.055) * transitOn
            : 0;
        setSmoothGain(this.ctx, this.podGain, podActiveGain, 0.22);
      } else if (this.podGain) {
        setSmoothGain(this.ctx, this.podGain, 0, 0.25);
      }

      if (spatial.nearestWater && this.waterPanner) {
        emitterCount += 1;
        setSmoothParam(this.ctx, this.waterPanner.positionX, spatial.nearestWater.x, 0.28);
        setSmoothParam(this.ctx, this.waterPanner.positionY, spatial.nearestWater.y ?? 0.8, 0.28);
        setSmoothParam(this.ctx, this.waterPanner.positionZ, spatial.nearestWater.z, 0.28);
      }

      if (spatial.nearestVegetation && this.foliagePanner) {
        emitterCount += 1;
        setSmoothParam(this.ctx, this.foliagePanner.positionX, spatial.nearestVegetation.x, 0.35);
        setSmoothParam(this.ctx, this.foliagePanner.positionY, spatial.nearestVegetation.y ?? 4.0, 0.35);
        setSmoothParam(this.ctx, this.foliagePanner.positionZ, spatial.nearestVegetation.z, 0.35);
      }
    }
    this.lastSpatialEmitterCount = emitterCount;

    // Gentle deterministic weather gust envelope (zero allocations, slow breathing)
    const gust = 0.5 + 0.32 * Math.sin(now * 0.11) + 0.18 * Math.sin(now * 0.29 + 1.4);
    const vegProx = clamp01(spatial?.vegetationProximity ?? 0);
    const trafficProx = clamp01(spatial?.trafficProximity ?? env.transitAudioGain);
    const outdoor = computeOutdoorSoundscapeTargets({
      darknessFactor: env.darknessFactor,
      vegetationProximity: vegProx,
      trafficProximity: trafficProx,
      insideBuilding: inside,
      districtId: inside ? (spatial?.interiorDistrictId ?? districtId) : null,
      playerSpeedMps: spatial?.playerSpeedMps ?? 0,
      gustEnvelope: gust,
    });

    // Smooth exterior low-pass occlusion transition when entering/exiting buildings
    setSmoothParam(this.ctx, this.exteriorOcclusionFilter?.frequency, outdoor.exteriorOcclusionHz, 0.42);

    // Outdoor layered soundscape
    setSmoothGain(this.ctx, this.outdoorRoomLayer?.gain ?? null, outdoor.quietRoomToneGain * cityOn, 0.55);
    setSmoothGain(this.ctx, this.windLayer?.gain ?? null, outdoor.windGain * cityOn, 0.55);
    setSmoothParam(this.ctx, this.windLayer?.filter.frequency, outdoor.windFilterHz, 0.55);
    setSmoothGain(this.ctx, this.cityTrafficLayer?.gain ?? null, outdoor.cityTrafficGain * cityOn, 0.6);
    setSmoothParam(this.ctx, this.cityTrafficLayer?.filter.frequency, outdoor.cityTrafficFilterHz, 0.6);
    setSmoothGain(this.ctx, this.foliageLayer?.gain ?? null, outdoor.foliageGain * cityOn, 0.45);
    setSmoothParam(this.ctx, this.foliageLayer?.filter.frequency, outdoor.foliageFilterHz, 0.45);
    setSmoothGain(this.ctx, this.insectLayer?.gain ?? null, outdoor.insectGain * cityOn, 0.85);

    // Distinct district-keyed interior acoustic profile
    const interior = getInteriorAcousticProfile(spatial?.interiorDistrictId ?? districtId);
    const indoorWeight = env.indoorAudioGain;
    if (this.indoorRoomLayer) {
      setSmoothParam(this.ctx, this.indoorRoomLayer.filter.frequency, interior.roomToneHz, 0.55);
      setSmoothParam(this.ctx, this.indoorRoomLayer.filter.Q, interior.roomToneQ, 0.55);
      setSmoothGain(this.ctx, this.indoorRoomLayer.gain, indoorWeight * interior.roomToneGain * cityOn, 0.45);
    }
    if (this.indoorHvacLayer) {
      setSmoothParam(this.ctx, this.indoorHvacLayer.filter.frequency, interior.hvacCutoffHz, 0.55);
      setSmoothGain(this.ctx, this.indoorHvacLayer.gain, indoorWeight * interior.hvacGain * mechanicalOn, 0.55);
    }
    if (this.indoorHumOsc && this.indoorHumGain) {
      if (interior.humHz > 0) {
        setSmoothParam(this.ctx, this.indoorHumOsc.frequency, interior.humHz, 0.4);
      }
      setSmoothGain(
        this.ctx,
        this.indoorHumGain,
        interior.humHz > 0 ? indoorWeight * interior.humGain * (cityOn || mechanicalOn ? 1 : 0) : 0,
        0.55,
      );
    }

    // Water, transit, mechanical, and crowd beds
    setSmoothGain(this.ctx, this.waterLayer?.gain ?? null, env.waterAudioGain * 0.16 * waterOn, 0.35);
    setSmoothGain(this.ctx, this.transitGain, env.transitAudioGain * 0.12 * transitOn, 0.35);
    setSmoothGain(
      this.ctx,
      this.mechanicalAmbienceLayer?.gain ?? null,
      env.mechanicalActivityLevel * (inside ? 0.024 : 0.018) * mechanicalOn,
      0.55,
    );
    if (this.crowdLayer) {
      const crowdHz = inside ? interior.activityHz : 690 + env.activeCrowdRatio * 220;
      const crowdScale = inside ? interior.activityScale * 0.036 : 0.042;
      setSmoothParam(this.ctx, this.crowdLayer.filter.frequency, crowdHz, 0.6);
      setSmoothGain(this.ctx, this.crowdLayer.gain, clamp01(env.activeCrowdRatio) * crowdScale * crowdOn, 0.65);
    }

    // Bounded, natural environmental one-shot details (strictly zero leaking timers)
    if (cityOn > 0 && dt > 0) {
      this.birdCooldownSec -= dt;
      if (this.birdCooldownSec <= 0) {
        if (outdoor.birdSpawnRatePerMin > 0.25 && !inside) {
          this.playCue('bird-call', {
            position: spatial?.nearestVegetation
              ? {
                  x: spatial.nearestVegetation.x + (Math.random() - 0.5) * 18,
                  y: (spatial.nearestVegetation.y ?? 5) + 3 + Math.random() * 6,
                  z: spatial.nearestVegetation.z + (Math.random() - 0.5) * 18,
                }
              : {
                  x: this.lastListenerState.x + (Math.random() - 0.5) * 44,
                  y: this.lastListenerState.y + 8 + Math.random() * 10,
                  z: this.lastListenerState.z + (Math.random() - 0.5) * 44,
                },
          });
          const meanGap = 60 / Math.max(0.5, outdoor.birdSpawnRatePerMin);
          this.birdCooldownSec = meanGap * (0.65 + Math.random() * 0.75);
        } else {
          this.birdCooldownSec = 6;
        }
      }

      this.passByCooldownSec -= dt;
      if (this.passByCooldownSec <= 0) {
        if (outdoor.passBySpawnRatePerMin > 0.2) {
          this.playCue('traffic-pass', { insideBuilding: inside });
          const meanGap = 60 / Math.max(0.4, outdoor.passBySpawnRatePerMin);
          this.passByCooldownSec = meanGap * (0.7 + Math.random() * 0.8);
        } else {
          this.passByCooldownSec = 10;
        }
      }

      this.ambientDetailCooldownSec -= dt;
      if (this.ambientDetailCooldownSec <= 0) {
        if (!inside) {
          this.playCue('ambient-detail');
        }
        this.ambientDetailCooldownSec = 22 + Math.random() * 20;
      }
    }
  }

  playCue(kind: NocturneAudioCue, options?: NocturneAudioCueOptions): void {
    if (!this.ctx || !this.masterGain || !this.isAudible() || this.ctx.state !== 'running') return;

    const category = getAudioCueCategory(kind);
    const categoryEnabled =
      category === 'city'
        ? this.prefs.cityAmbience
        : category === 'movement'
          ? this.prefs.movementSounds
          : category === 'vehicle'
            ? this.prefs.vehicleSounds
            : category === 'transit'
              ? this.prefs.transitSounds
              : category === 'mechanical'
                ? this.prefs.mechanicalSounds
                : category === 'water'
                  ? this.prefs.waterSounds
                  : this.prefs.crowdSounds;
    if (!categoryEnabled) return;

    const destination = this.getCategoryBus(category);
    if (!destination) return;

    const now = this.ctx.currentTime;
    const estDuration =
      kind === 'traffic-pass'
        ? 2.8
        : kind === 'bird-call'
          ? 0.55
          : kind === 'ambient-detail'
            ? 1.8
            : kind === 'station-chime' || kind === 'elevator-arrive'
              ? 0.6
              : 0.3;
    const acquired = this.voiceLimiter.tryAcquire(kind, now, estDuration, getCuePriority(kind));
    if (acquired === null) {
      this.voiceDrops += 1;
      return;
    }

    const connectOutput = (node: AudioNode, panOffset = 0, worldPos?: { x: number; y: number; z: number } | null): void => {
      if (!this.ctx) return;
      if (worldPos && typeof this.ctx.createPanner === 'function') {
        const panner = this.ctx.createPanner();
        configureSpatialPanner(panner, 6, 95, 1.0);
        panner.positionX.value = worldPos.x;
        panner.positionY.value = worldPos.y;
        panner.positionZ.value = worldPos.z;
        node.connect(panner).connect(destination);
      } else if (Math.abs(panOffset) > 0.01 && typeof this.ctx.createStereoPanner === 'function') {
        const sp = this.ctx.createStereoPanner();
        sp.pan.value = clampRange(panOffset, -0.85, 0.85);
        node.connect(sp).connect(destination);
      } else {
        node.connect(destination);
      }
    };

    const playSweep = (
      wave: OscillatorType,
      startHz: number,
      endHz: number,
      durationSec: number,
      volume: number,
      delaySec = 0,
      panOffset = 0,
      worldPos?: { x: number; y: number; z: number } | null,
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
        t0 + Math.min(0.022, duration * 0.25),
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      connectOutput(gain, panOffset, worldPos);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    };

    const playNoiseBurst = (
      useBrown: boolean,
      filterType: BiquadFilterType,
      startHz: number,
      endHz: number,
      q: number,
      durationSec: number,
      volume: number,
      delaySec = 0,
      panOffset = 0,
      worldPos?: { x: number; y: number; z: number } | null,
    ) => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const buf = useBrown ? this.brownNoiseBuffer : this.softNoiseBuffer;
      if (!buf) return;
      const t0 = now + delaySec;
      const duration = Math.max(0.025, durationSec);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(Math.max(40, startHz), t0);
      if (Math.abs(endHz - startHz) > 1) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, endHz), t0 + duration);
      }
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.0002, volume),
        t0 + Math.min(0.015, duration * 0.22),
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter).connect(gain);
      connectOutput(gain, panOffset, worldPos);
      const maxOffset = Math.max(0, buf.duration - duration - 0.05);
      src.start(t0, Math.random() * maxOffset, duration + 0.02);
    };

    switch (kind) {
      case 'door':
      case 'door-open':
        playNoiseBurst(false, 'bandpass', 420, 920, 1.4, 0.22, 0.022);
        playSweep('triangle', 148, 210, 0.16, 0.036);
        return;
      case 'door-close':
        playNoiseBurst(true, 'lowpass', 620, 180, 1.1, 0.16, 0.026);
        playSweep('triangle', 165, 84, 0.15, 0.044);
        return;
      case 'elevator-call':
        playSweep('triangle', 165, 220, 0.14, 0.032);
        playSweep('sine', 330, 330, 0.09, 0.014, 0.06);
        return;
      case 'elevator-arrive':
        playSweep('sine', 440, 440, 0.36, 0.048);
        playSweep('sine', 554.37, 554.37, 0.42, 0.048, 0.13);
        return;
      case 'station-chime':
        playSweep('sine', 523.25, 523.25, 0.42, 0.05);
        playSweep('sine', 659.25, 659.25, 0.48, 0.05, 0.15);
        return;
      case 'portal-enter':
        playSweep('sine', 196, 523.25, 0.34, 0.034);
        playNoiseBurst(false, 'bandpass', 500, 1800, 1.6, 0.3, 0.016);
        return;
      case 'portal-exit':
        playSweep('sine', 523.25, 246.94, 0.3, 0.028);
        playNoiseBurst(false, 'bandpass', 1500, 420, 1.4, 0.24, 0.013);
        return;
      case 'interact-confirm':
        playSweep('sine', 392, 523.25, 0.11, 0.026);
        return;
      case 'nav-chime':
        playSweep('sine', 329.63, 329.63, 0.22, 0.028);
        playSweep('sine', 493.88, 493.88, 0.28, 0.024, 0.09);
        return;
      case 'footstep': {
        const surface = options?.footstepClass ?? 'hard';
        const profile = resolveFootstepAcousticProfile(surface, {
          insideBuilding: options?.insideBuilding ?? Boolean(this.lastInteriorDistrictId),
          districtId: options?.districtId ?? this.lastInteriorDistrictId,
        });
        const running = Boolean(options?.running);
        const speedMps = options?.speedMps ?? (running ? 7 : 3.2);
        const v =
          options?.variation ?? computeFootstepVariation(this.footstepCounter++, running, speedMps);
        const gainMul = v.gainScale * 0.42;

        // Low body thud
        playSweep(
          'triangle',
          profile.bodyStartHz * v.pitchScale,
          profile.bodyEndHz * v.pitchScale,
          profile.bodyDurationSec,
          profile.bodyGain * gainMul,
          0,
          v.panOffset,
        );
        // Surface grit / contact texture
        playNoiseBurst(
          profile.useBrownNoise,
          'bandpass',
          profile.noiseFilterHz * v.filterScale,
          profile.noiseFilterHz * v.filterScale * 0.72,
          profile.noiseQ,
          profile.noiseDurationSec,
          profile.noiseGain * gainMul,
          0,
          v.panOffset,
        );
        // Optional subtle material ring (metal grating, glass, wood hollow resonance)
        if (profile.ringGain > 0 && profile.ringHz > 0) {
          playSweep(
            'sine',
            profile.ringHz * v.pitchScale,
            profile.ringHz * v.pitchScale * 0.82,
            profile.ringDurationSec,
            profile.ringGain * gainMul,
            0.004,
            v.panOffset,
          );
        }
        // Subtle clothing/movement rustle when brisk or running
        if (running || speedMps > 3.6) {
          playNoiseBurst(
            false,
            'bandpass',
            1800 * v.filterScale,
            1100,
            1.3,
            0.065,
            (running ? 0.011 : 0.005) * v.gainScale,
            0.018,
            v.panOffset * 0.5,
          );
        }
        return;
      }
      case 'footstep-stop':
        playNoiseBurst(true, 'lowpass', 680, 260, 0.9, 0.09, 0.018);
        return;
      case 'jump':
        playNoiseBurst(false, 'bandpass', 650, 1400, 1.0, 0.14, 0.018);
        playSweep('sine', 165, 340, 0.16, 0.032);
        return;
      case 'land': {
        const impact = clampRange((options?.impactSpeedMps ?? 5) / 11, 0.45, 1.35);
        playSweep('triangle', 98, 42, 0.14, 0.048 * impact);
        playNoiseBurst(true, 'lowpass', 780, 220, 0.8, 0.11, 0.036 * impact);
        return;
      }
      case 'dash':
        playNoiseBurst(false, 'bandpass', 1800, 420, 1.1, 0.22, 0.032);
        playSweep('sawtooth', 260, 72, 0.18, 0.024);
        return;
      case 'transform':
        playSweep('sine', 175, 620, 0.36, 0.038);
        playSweep('triangle', 480, 120, 0.32, 0.02, 0.04);
        return;
      case 'vehicle-start':
        playSweep('sine', 52, 138, 0.42, 0.042);
        playSweep('triangle', 104, 290, 0.36, 0.018, 0.05);
        return;
      case 'vehicle-stop':
        playSweep('sine', 142, 46, 0.38, 0.036);
        playNoiseBurst(true, 'lowpass', 520, 180, 0.9, 0.28, 0.016);
        return;
      case 'vehicle-boost':
        playSweep('sine', 220, 760, 0.18, 0.028);
        playSweep('triangle', 110, 420, 0.2, 0.014, 0.02);
        return;
      case 'vehicle-boost-charge':
        playSweep('sine', 210, 420, 0.26, 0.018);
        return;
      case 'vehicle-boost-release':
        playNoiseBurst(false, 'bandpass', 1400, 420, 1.2, 0.22, 0.018);
        return;
      case 'vehicle-brake':
        playNoiseBurst(false, 'bandpass', 620, 260, 1.3, 0.24, 0.022);
        playSweep('triangle', 190, 64, 0.22, 0.018);
        return;
      case 'water-splash':
        playNoiseBurst(false, 'bandpass', 1900, 720, 0.75, 0.24, 0.034, 0, 0, options?.position);
        return;
      case 'bird-call': {
        this.birdCallsPlayed += 1;
        const baseHz = 2350 + Math.random() * 1450;
        const pos = options?.position ?? null;
        const pan = pos ? 0 : (Math.random() * 1.4 - 0.7);
        playSweep('sine', baseHz, baseHz * 1.28, 0.095, 0.012, 0, pan, pos);
        playSweep('sine', baseHz * 1.18, baseHz * 0.92, 0.115, 0.01, 0.13, pan, pos);
        return;
      }
      case 'traffic-pass': {
        this.passBysPlayed += 1;
        const dir = Math.random() > 0.5 ? 1 : -1;
        const indoorScale = options?.insideBuilding ? 0.35 : 1;
        const panStart = -dir * 0.75;
        const dur = 2.4 + Math.random() * 0.9;
        const buf = this.pinkNoiseBuffer ?? this.brownNoiseBuffer;
        if (!buf || !this.ctx) return;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 0.85;
        filter.frequency.setValueAtTime(220, now);
        filter.frequency.exponentialRampToValueAtTime(options?.insideBuilding ? 340 : 620, now + dur * 0.45);
        filter.frequency.exponentialRampToValueAtTime(160, now + dur);
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.022 * indoorScale, now + dur * 0.42);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        if (typeof this.ctx.createStereoPanner === 'function') {
          const sp = this.ctx.createStereoPanner();
          sp.pan.setValueAtTime(panStart, now);
          sp.pan.linearRampToValueAtTime(-panStart, now + dur);
          src.connect(filter).connect(gain).connect(sp).connect(destination);
        } else {
          src.connect(filter).connect(gain).connect(destination);
        }
        src.start(now, Math.random() * Math.max(0, buf.duration - dur - 0.1), dur + 0.05);
        return;
      }
      case 'ambient-detail': {
        // Subtle distant architectural wind chime / resonant tone
        const notes = [293.66, 329.63, 392.0, 440.0, 523.25];
        const hz = notes[Math.floor(Math.random() * notes.length)]!;
        const pan = Math.random() * 1.2 - 0.6;
        playSweep('sine', hz, hz * 0.996, 1.6, 0.009, 0, pan);
        return;
      }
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

  /** Update the local electric hover vehicle's layered propulsion, road/air texture, and edge cues. */
  updateVehicleState(input: VehicleAudioInput): void {
    if (!this.ctx || !this.initialized || !this.isAudible() || this.ctx.state !== 'running') {
      // Keep edge state in sync when muted/disabled so unmuting doesn't fire stale bursts
      if (!input.active) {
        this.vehicleEdgeState.wasActive = false;
        this.vehicleEdgeState.wasBoosting = false;
        this.vehicleEdgeState.wasCharging = false;
        this.vehicleEdgeState.wasBraking = false;
      }
      return;
    }

    const now = this.ctx.currentTime;
    const dt = this.lastVehicleTimeSec > 0 ? clampRange(now - this.lastVehicleTimeSec, 0, 0.25) : 0.1;
    this.lastVehicleTimeSec = now;

    const wasActive = this.vehicleEdgeState.wasActive;
    const edges = evaluateVehicleAudioEdges(this.vehicleEdgeState, input, dt);
    if (input.active && !wasActive) {
      this.playCue('vehicle-start');
    } else if (!input.active && wasActive) {
      this.playCue('vehicle-stop');
    }
    for (const edge of edges) {
      if (edge === 'boost-charge-start') this.playCue('vehicle-boost-charge');
      else if (edge === 'boost-activate') this.playCue('vehicle-boost');
      else if (edge === 'boost-release') this.playCue('vehicle-boost-release');
      else if (edge === 'brake-start') this.playCue('vehicle-brake');
    }

    const targets = computeVehicleAudioTargets(input);
    const tc = input.active ? 0.14 : 0.2;

    setSmoothParam(this.ctx, this.vehicleIdleOsc?.frequency, targets.idleHumHz, tc);
    setSmoothGain(this.ctx, this.vehicleIdleGain, targets.idleHumGain, tc);

    setSmoothParam(this.ctx, this.vehicleBodyOsc?.frequency, targets.bodyHz, tc);
    setSmoothParam(this.ctx, this.vehicleBodyFilter?.frequency, targets.bodyFilterHz, tc);
    setSmoothGain(this.ctx, this.vehicleBodyGain, targets.bodyGain * 0.42, tc);

    setSmoothParam(this.ctx, this.vehicleTurbineOsc?.frequency, targets.turbineHz, tc);
    setSmoothParam(this.ctx, this.vehicleTurbineFilter?.frequency, targets.turbineFilterHz, tc);
    setSmoothGain(this.ctx, this.vehicleTurbineGain, targets.turbineGain * 0.45, tc);

    setSmoothParam(this.ctx, this.vehicleRepulsorOsc?.frequency, targets.repulsorHz, tc);
    setSmoothGain(this.ctx, this.vehicleRepulsorGain, targets.repulsorGain * 0.45, tc);

    setSmoothParam(this.ctx, this.vehicleWindFilter?.frequency, targets.windFilterHz, 0.22);
    setSmoothGain(this.ctx, this.vehicleWindGain, targets.windGain * 0.45, 0.22);

    setSmoothParam(this.ctx, this.vehicleReverseOsc?.frequency, targets.reverseHz, 0.14);
    setSmoothGain(this.ctx, this.vehicleReverseGain, targets.reverseGain * 0.35, 0.14);

    setSmoothParam(this.ctx, this.vehicleBrakeFilter?.frequency, targets.brakeFilterHz, 0.12);
    setSmoothGain(this.ctx, this.vehicleBrakeGain, targets.brakeGain * 0.45, 0.12);

    setSmoothParam(this.ctx, this.vehicleSkidFilter?.frequency, targets.skidFilterHz, 0.14);
    setSmoothGain(this.ctx, this.vehicleSkidGain, targets.skidGain * 0.38, 0.14);

    setSmoothParam(this.ctx, this.vehicleBoostChargeOsc?.frequency, targets.boostChargeHz, 0.12);
    setSmoothGain(this.ctx, this.vehicleBoostChargeGain, targets.boostChargeGain * 0.4, 0.12);

    setSmoothParam(this.ctx, this.vehicleBoostFilter?.frequency, targets.boostFilterHz, 0.14);
    setSmoothGain(this.ctx, this.vehicleBoostGain, targets.boostActiveGain * 0.45, 0.14);
  }

  /** Read-only runtime diagnostics used by E2E health checks and support reports. */
  getDiagnostics(): NocturneAudioDiagnostics {
    return {
      supported: Boolean(this.ctx),
      initialized: this.initialized,
      enabled: this.prefs.enabled,
      muted: this.prefs.muted,
      contextState: this.ctx?.state ?? 'unavailable',
      masterVolume: this.prefs.masterVolume,
      ambientVolume: this.prefs.ambientVolume,
      sfxVolume: this.prefs.sfxVolume,
      vehicleVolume: this.prefs.vehicleVolume,
      targetMasterGain: this.getTargetMasterGain(),
      activeVoices: this.voiceLimiter.getActiveCount(this.ctx?.currentTime ?? 0),
      voiceDrops: this.voiceDrops,
      interiorProfileId: this.lastInteriorDistrictId,
      darknessFactor: this.lastDarknessFactor,
      spatialEmitterCount: this.lastSpatialEmitterCount,
      birdCallsPlayed: this.birdCallsPlayed,
      passBysPlayed: this.passBysPlayed,
      worldActive: this.worldActive,
    };
  }

  /** Suspend all synthesis while the World is hidden or inactive. */
  setWorldActive(active: boolean): void {
    this.worldActive = active;
    if (!this.ctx || this.ctx.state === 'closed') return;
    if (active && this.isAudible() && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    } else if ((!active || !this.isAudible()) && this.ctx.state !== 'suspended') {
      this.ctx.suspend().catch(() => {});
    }
  }

  private disposeContextOnly(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
    this.masterGain = null;
    this.ambientGroup = null;
    this.sfxGroup = null;
    this.vehicleGroup = null;
    this.exteriorOcclusionFilter = null;
    this.ambienceBus = null;
    this.movementBus = null;
    this.vehicleBus = null;
    this.transitBus = null;
    this.mechanicalBus = null;
    this.waterBus = null;
    this.crowdBus = null;
    this.softNoiseBuffer = null;
    this.brownNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
    this.outdoorRoomLayer = null;
    this.windLayer = null;
    this.cityTrafficLayer = null;
    this.foliageLayer = null;
    this.foliagePanner = null;
    this.insectLayer = null;
    this.indoorRoomLayer = null;
    this.indoorHvacLayer = null;
    this.indoorHumOsc = null;
    this.indoorHumGain = null;
    this.waterLayer = null;
    this.waterPanner = null;
    this.crowdLayer = null;
    this.mechanicalAmbienceLayer = null;
    this.transitOscillator = null;
    this.transitHarmonic = null;
    this.transitFilter = null;
    this.transitGain = null;
    this.transitPanner = null;
    this.podOscillator = null;
    this.podFilter = null;
    this.podGain = null;
    this.podPanner = null;
    this.vehicleIdleOsc = null;
    this.vehicleIdleGain = null;
    this.vehicleBodyOsc = null;
    this.vehicleBodyFilter = null;
    this.vehicleBodyGain = null;
    this.vehicleTurbineOsc = null;
    this.vehicleTurbineFilter = null;
    this.vehicleTurbineGain = null;
    this.vehicleRepulsorOsc = null;
    this.vehicleRepulsorGain = null;
    this.vehicleWindFilter = null;
    this.vehicleWindGain = null;
    this.vehicleReverseOsc = null;
    this.vehicleReverseGain = null;
    this.vehicleBrakeFilter = null;
    this.vehicleBrakeGain = null;
    this.vehicleSkidFilter = null;
    this.vehicleSkidGain = null;
    this.vehicleBoostChargeOsc = null;
    this.vehicleBoostChargeGain = null;
    this.vehicleBoostFilter = null;
    this.vehicleBoostGain = null;
  }

  dispose(): void {
    this.disposed = true;
    this.voiceLimiter.reset();
    this.disposeContextOnly();
  }
}
