/**
 * NOCTURNE — Phase 1 Cinematic Audio Foundation (Pure Model & Math).
 *
 * Zero DOM / Web Audio / Three.js imports so every preference migration,
 * category routing rule, footstep cadence gate, hover-vehicle propulsion
 * state machine, and positional audio virtualization rule can be tested
 * deterministically under Node.
 */

import type { EnvironmentIntelligenceState } from './nocturneLivingCity';
import type { FootstepSurfaceClass } from './nocturnePhysics';

export const AUDIO_PREFS_STORAGE_KEY = 'nocturne:audio:v1';

export type NocturneAudioCategory =
  | 'cityAmbience'
  | 'movementSounds'
  | 'hoverVehicleSounds'
  | 'transitSounds'
  | 'mechanicalSounds'
  | 'waterSounds'
  | 'crowdAmbience';

export type NocturneAudioCue =
  | 'door'
  | 'elevator-call'
  | 'elevator-arrive'
  | 'station-chime'
  | 'footstep'
  | 'footstep-stop'
  | 'jump'
  | 'land'
  | 'dash'
  | 'transform'
  | 'vehicle-boost'
  | 'vehicle-boost-charge'
  | 'vehicle-boost-release'
  | 'vehicle-brake'
  | 'water-splash';

export interface NocturneAudioPrefs {
  enabled: boolean;
  masterVolume: number; // 0..1
  cityAmbience: boolean;
  movementSounds: boolean;
  hoverVehicleSounds: boolean;
  transitSounds: boolean;
  mechanicalSounds: boolean;
  waterSounds: boolean;
  crowdAmbience: boolean;
}

export const DEFAULT_AUDIO_PREFS: NocturneAudioPrefs = {
  enabled: false,
  masterVolume: 0.45,
  cityAmbience: true,
  movementSounds: true,
  hoverVehicleSounds: true,
  transitSounds: true,
  mechanicalSounds: true,
  waterSounds: true,
  crowdAmbience: true,
};

export interface AudioCategoryMeta {
  key: NocturneAudioCategory;
  label: string;
  hint: string;
}

export const AUDIO_CATEGORY_LIST: readonly AudioCategoryMeta[] = [
  { key: 'cityAmbience', label: 'City ambience', hint: 'Wind, distant rumble & indoor room tone' },
  { key: 'movementSounds', label: 'Movement', hint: 'Surface footsteps, jumps, landings & dash' },
  { key: 'hoverVehicleSounds', label: 'Hover vehicle', hint: 'Electric propulsion, turbine & boost' },
  { key: 'transitSounds', label: 'Transit', hint: 'Maglev hum, PRT pods & station chimes' },
  { key: 'mechanicalSounds', label: 'Mechanical', hint: 'Doors, elevators, HVAC & transforms' },
  { key: 'waterSounds', label: 'Water & env.', hint: 'Reflecting pools, fountains & canal' },
  { key: 'crowdAmbience', label: 'Crowd ambience', hint: 'Subtle distant plaza presence' },
];

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Normalize a partial or legacy saved preferences object safely.
 * Preserves all valid older v1 settings while defaulting newly added
 * categories to `true` and keeping `enabled` false unless explicitly true.
 */
export function normalizeAudioPrefs(
  partial: Partial<Record<keyof NocturneAudioPrefs, unknown>> | null | undefined,
): NocturneAudioPrefs {
  if (!partial || typeof partial !== 'object') {
    return { ...DEFAULT_AUDIO_PREFS };
  }
  const masterRaw = partial.masterVolume;
  const masterVolume =
    typeof masterRaw === 'number' && Number.isFinite(masterRaw)
      ? clamp01(masterRaw)
      : DEFAULT_AUDIO_PREFS.masterVolume;

  const boolOrDefault = (val: unknown, fallback: boolean): boolean =>
    typeof val === 'boolean' ? val : fallback;

  return {
    enabled: partial.enabled === true,
    masterVolume,
    cityAmbience: boolOrDefault(partial.cityAmbience, DEFAULT_AUDIO_PREFS.cityAmbience),
    movementSounds: boolOrDefault(partial.movementSounds, DEFAULT_AUDIO_PREFS.movementSounds),
    hoverVehicleSounds: boolOrDefault(partial.hoverVehicleSounds, DEFAULT_AUDIO_PREFS.hoverVehicleSounds),
    transitSounds: boolOrDefault(partial.transitSounds, DEFAULT_AUDIO_PREFS.transitSounds),
    mechanicalSounds: boolOrDefault(partial.mechanicalSounds, DEFAULT_AUDIO_PREFS.mechanicalSounds),
    waterSounds: boolOrDefault(partial.waterSounds, DEFAULT_AUDIO_PREFS.waterSounds),
    crowdAmbience: boolOrDefault(partial.crowdAmbience, DEFAULT_AUDIO_PREFS.crowdAmbience),
  };
}

export function parseAudioPrefs(raw: string | null | undefined): NocturneAudioPrefs {
  if (!raw) return { ...DEFAULT_AUDIO_PREFS };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_AUDIO_PREFS };
    }
    return normalizeAudioPrefs(parsed as Partial<Record<keyof NocturneAudioPrefs, unknown>>);
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function getCueCategory(cue: NocturneAudioCue): NocturneAudioCategory {
  switch (cue) {
    case 'station-chime':
      return 'transitSounds';
    case 'footstep':
    case 'footstep-stop':
    case 'jump':
    case 'land':
    case 'dash':
      return 'movementSounds';
    case 'vehicle-boost':
    case 'vehicle-boost-charge':
    case 'vehicle-boost-release':
    case 'vehicle-brake':
      return 'hoverVehicleSounds';
    case 'water-splash':
      return 'waterSounds';
    case 'door':
    case 'elevator-call':
    case 'elevator-arrive':
    case 'transform':
      return 'mechanicalSounds';
  }
}

export function isCueCategoryEnabled(prefs: NocturneAudioPrefs, cue: NocturneAudioCue): boolean {
  if (!prefs.enabled) return false;
  return prefs[getCueCategory(cue)];
}

/**
 * Target master gain multiplier (keeps overall mix cinematic, controlled, and
 * free of clipping even at slider 100%).
 */
export function computeMasterGainTarget(prefs: NocturneAudioPrefs): number {
  if (!prefs.enabled) return 0;
  return clamp01(prefs.masterVolume) * 0.34;
}

/* -------------------------------------------------------------------------- */
/* Surface footstep acoustics & cadence state machine                         */
/* -------------------------------------------------------------------------- */

export interface FootstepAcousticProfile {
  bodyStartHz: number;
  bodyEndHz: number;
  bodyDurationSec: number;
  bodyGain: number;
  noiseFilterHz: number;
  noiseQ: number;
  noiseDurationSec: number;
  noiseGain: number;
  ringHz: number;
  ringDurationSec: number;
  ringGain: number;
  useBrownNoise: boolean;
}

export const FOOTSTEP_SURFACE_PROFILES: Readonly<Record<FootstepSurfaceClass, FootstepAcousticProfile>> = {
  hard: {
    bodyStartHz: 108,
    bodyEndHz: 52,
    bodyDurationSec: 0.082,
    bodyGain: 0.085,
    noiseFilterHz: 1650,
    noiseQ: 1.4,
    noiseDurationSec: 0.055,
    noiseGain: 0.052,
    ringHz: 420,
    ringDurationSec: 0.045,
    ringGain: 0.012,
    useBrownNoise: false,
  },
  asphalt: {
    bodyStartHz: 94,
    bodyEndHz: 44,
    bodyDurationSec: 0.078,
    bodyGain: 0.078,
    noiseFilterHz: 1120,
    noiseQ: 0.9,
    noiseDurationSec: 0.072,
    noiseGain: 0.068,
    ringHz: 0,
    ringDurationSec: 0,
    ringGain: 0,
    useBrownNoise: false,
  },
  metal: {
    bodyStartHz: 146,
    bodyEndHz: 78,
    bodyDurationSec: 0.095,
    bodyGain: 0.075,
    noiseFilterHz: 2450,
    noiseQ: 2.2,
    noiseDurationSec: 0.058,
    noiseGain: 0.044,
    ringHz: 520,
    ringDurationSec: 0.145,
    ringGain: 0.036,
    useBrownNoise: false,
  },
  glass: {
    bodyStartHz: 185,
    bodyEndHz: 96,
    bodyDurationSec: 0.058,
    bodyGain: 0.055,
    noiseFilterHz: 3250,
    noiseQ: 2.8,
    noiseDurationSec: 0.038,
    noiseGain: 0.038,
    ringHz: 1180,
    ringDurationSec: 0.095,
    ringGain: 0.024,
    useBrownNoise: false,
  },
  wet: {
    bodyStartHz: 96,
    bodyEndHz: 48,
    bodyDurationSec: 0.088,
    bodyGain: 0.068,
    noiseFilterHz: 2150,
    noiseQ: 0.75,
    noiseDurationSec: 0.125,
    noiseGain: 0.078,
    ringHz: 680,
    ringDurationSec: 0.06,
    ringGain: 0.01,
    useBrownNoise: false,
  },
  soft: {
    bodyStartHz: 68,
    bodyEndHz: 34,
    bodyDurationSec: 0.095,
    bodyGain: 0.058,
    noiseFilterHz: 620,
    noiseQ: 0.7,
    noiseDurationSec: 0.09,
    noiseGain: 0.046,
    ringHz: 0,
    ringDurationSec: 0,
    ringGain: 0,
    useBrownNoise: true,
  },
  stair: {
    bodyStartHz: 118,
    bodyEndHz: 58,
    bodyDurationSec: 0.092,
    bodyGain: 0.09,
    noiseFilterHz: 1480,
    noiseQ: 1.7,
    noiseDurationSec: 0.062,
    noiseGain: 0.054,
    ringHz: 265,
    ringDurationSec: 0.09,
    ringGain: 0.026,
    useBrownNoise: false,
  },
};

export interface FootstepVariation {
  pitchScale: number;
  filterScale: number;
  gainScale: number;
  panOffset: number;
  foot: 'left' | 'right';
}

/**
 * Compute deterministic non-repeating alternation for consecutive footsteps.
 * Avoids identical machine-gun timbre across steps while staying reproducible.
 */
export function computeFootstepVariation(
  stepIndex: number,
  running: boolean,
  speedMps: number,
): FootstepVariation {
  const foot: 'left' | 'right' = stepIndex % 2 === 0 ? 'left' : 'right';
  // Golden-ratio fractional sequence prevents noticeable periodic loops
  const phase = ((stepIndex * 0.61803398875) % 1 + 1) % 1;
  const phase2 = ((stepIndex * 0.38196601125 + 0.17) % 1 + 1) % 1;
  const footBias = foot === 'left' ? -0.035 : 0.035;
  const speedWeight = clampRange((speedMps - 1.2) / 6.5, 0, 1);
  return {
    pitchScale: 0.92 + phase * 0.16 + footBias,
    filterScale: 0.88 + phase2 * 0.24,
    gainScale: (0.86 + phase2 * 0.16) * (running ? 1.26 : 0.86 + speedWeight * 0.22),
    panOffset: foot === 'left' ? -0.14 : 0.14,
    foot,
  };
}

export interface FootstepCadenceState {
  accumulatorSec: number;
  cooldownSec: number;
  stepIndex: number;
  wasMoving: boolean;
  movingTimeSec: number;
}

export function createFootstepCadenceState(): FootstepCadenceState {
  return {
    accumulatorSec: 0,
    cooldownSec: 0,
    stepIndex: 0,
    wasMoving: false,
    movingTimeSec: 0,
  };
}

export interface FootstepCadenceInput {
  dtSec: number;
  grounded: boolean;
  speedMps: number;
  running: boolean;
  inVehicle: boolean;
  transforming: boolean;
  dashing: boolean;
  ridingTransitOrElevator: boolean;
}

export interface FootstepCadenceOutput {
  playStep: boolean;
  playStop: boolean;
  intervalSec: number;
  variation: FootstepVariation | null;
}

export const MIN_FOOTSTEP_SPEED_MPS = 0.65;
export const MIN_FOOTSTEP_COOLDOWN_SEC = 0.22;

export function computeFootstepIntervalSec(speedMps: number, running: boolean): number {
  const safeSpeed = Math.max(0.5, Number.isFinite(speedMps) ? speedMps : 0.5);
  const raw = running
    ? 0.37 - (safeSpeed - 5.5) * 0.018
    : 0.64 - safeSpeed * 0.044;
  return clampRange(raw, MIN_FOOTSTEP_COOLDOWN_SEC, 0.68);
}

/**
 * Pure footstep scheduler. Guarantees:
 *  - No steps while airborne, stationary, in hover vehicle, transforming, dashing, or riding transit.
 *  - Minimum cooldown prevents overlapping bursts at high frame rates or catch-up ticks.
 *  - Emits one subtle `playStop` settle event when decelerating cleanly to rest.
 */
export function stepFootstepCadence(
  state: FootstepCadenceState,
  input: FootstepCadenceInput,
): FootstepCadenceOutput {
  const dt = Math.max(0, Math.min(0.2, Number.isFinite(input.dtSec) ? input.dtSec : 0));
  state.cooldownSec = Math.max(0, state.cooldownSec - dt);

  const blocked =
    input.inVehicle ||
    input.transforming ||
    input.dashing ||
    input.ridingTransitOrElevator ||
    !input.grounded;

  const moving = !blocked && Number.isFinite(input.speedMps) && input.speedMps >= MIN_FOOTSTEP_SPEED_MPS;
  const intervalSec = computeFootstepIntervalSec(input.speedMps, input.running);

  if (!moving) {
    const playStop =
      state.wasMoving &&
      !blocked &&
      state.movingTimeSec >= 0.4 &&
      state.cooldownSec <= 0.05;
    state.accumulatorSec = 0;
    state.wasMoving = false;
    state.movingTimeSec = 0;
    if (playStop) {
      state.cooldownSec = MIN_FOOTSTEP_COOLDOWN_SEC * 0.85;
    }
    return { playStep: false, playStop, intervalSec, variation: null };
  }

  // Trigger a crisp initial step soon after starting to walk rather than waiting a full cycle
  if (!state.wasMoving) {
    state.accumulatorSec = intervalSec * 0.72;
  }
  state.wasMoving = true;
  state.movingTimeSec += dt;
  state.accumulatorSec += dt;

  if (state.accumulatorSec >= intervalSec && state.cooldownSec <= 0) {
    state.accumulatorSec = Math.min(state.accumulatorSec - intervalSec, intervalSec * 0.35);
    state.cooldownSec = MIN_FOOTSTEP_COOLDOWN_SEC;
    const variation = computeFootstepVariation(state.stepIndex, input.running, input.speedMps);
    state.stepIndex += 1;
    return { playStep: true, playStop: false, intervalSec, variation };
  }

  return { playStep: false, playStop: false, intervalSec, variation: null };
}

/* -------------------------------------------------------------------------- */
/* Electric Hover Vehicle Propulsion State Machine                            */
/* -------------------------------------------------------------------------- */

export interface VehicleAudioInput {
  active: boolean;
  speedMps: number;
  signedForwardSpeedMps?: number;
  lateralSpeedMps?: number;
  accelMps2?: number;
  boost?: boolean;
  boostCharging?: boolean;
  braking?: boolean;
  reversing?: boolean;
  reducedMotion?: boolean;
}

export interface VehicleAudioTargets {
  masterGain: number;
  idleHumGain: number;
  idleHumHz: number;
  bodyGain: number;
  bodyHz: number;
  bodyFilterHz: number;
  turbineGain: number;
  turbineHz: number;
  turbineFilterHz: number;
  repulsorGain: number;
  repulsorHz: number;
  windGain: number;
  windFilterHz: number;
  reverseGain: number;
  reverseHz: number;
  brakeGain: number;
  brakeFilterHz: number;
  skidGain: number;
  skidFilterHz: number;
  boostChargeGain: number;
  boostChargeHz: number;
  boostActiveGain: number;
  boostFilterHz: number;
}

export type VehicleAudioEdge =
  | 'boost-charge-start'
  | 'boost-activate'
  | 'boost-release'
  | 'brake-start';

export interface VehicleAudioEdgeState {
  wasActive: boolean;
  wasBoosting: boolean;
  wasCharging: boolean;
  wasBraking: boolean;
  boostCooldownSec: number;
  brakeCooldownSec: number;
}

export function createVehicleAudioEdgeState(): VehicleAudioEdgeState {
  return {
    wasActive: false,
    wasBoosting: false,
    wasCharging: false,
    wasBraking: false,
    boostCooldownSec: 0,
    brakeCooldownSec: 0,
  };
}

export function evaluateVehicleAudioEdges(
  state: VehicleAudioEdgeState,
  input: VehicleAudioInput,
  dtSec: number,
): VehicleAudioEdge[] {
  const dt = Math.max(0, Math.min(0.25, Number.isFinite(dtSec) ? dtSec : 0));
  state.boostCooldownSec = Math.max(0, state.boostCooldownSec - dt);
  state.brakeCooldownSec = Math.max(0, state.brakeCooldownSec - dt);

  if (!input.active) {
    state.wasActive = false;
    state.wasBoosting = false;
    state.wasCharging = false;
    state.wasBraking = false;
    return [];
  }

  const edges: VehicleAudioEdge[] = [];
  const boost = Boolean(input.boost);
  const charging = Boolean(input.boostCharging) && !boost;
  const braking = Boolean(input.braking) && input.speedMps > 2.2;

  if (charging && !state.wasCharging) {
    edges.push('boost-charge-start');
  }
  if (boost && !state.wasBoosting && state.boostCooldownSec <= 0) {
    edges.push('boost-activate');
    state.boostCooldownSec = 0.25;
  } else if (!boost && state.wasBoosting) {
    edges.push('boost-release');
  }
  if (braking && !state.wasBraking && state.brakeCooldownSec <= 0) {
    edges.push('brake-start');
    state.brakeCooldownSec = 0.35;
  }

  state.wasActive = true;
  state.wasBoosting = boost;
  state.wasCharging = charging;
  state.wasBraking = braking;
  return edges;
}

export const ZERO_VEHICLE_AUDIO_TARGETS: Readonly<VehicleAudioTargets> = {
  masterGain: 0,
  idleHumGain: 0,
  idleHumHz: 58,
  bodyGain: 0,
  bodyHz: 46,
  bodyFilterHz: 180,
  turbineGain: 0,
  turbineHz: 320,
  turbineFilterHz: 600,
  repulsorGain: 0,
  repulsorHz: 116,
  windGain: 0,
  windFilterHz: 380,
  reverseGain: 0,
  reverseHz: 215,
  brakeGain: 0,
  brakeFilterHz: 520,
  skidGain: 0,
  skidFilterHz: 950,
  boostChargeGain: 0,
  boostChargeHz: 260,
  boostActiveGain: 0,
  boostFilterHz: 1200,
};

export function computeVehicleAudioTargets(input: VehicleAudioInput): VehicleAudioTargets {
  if (!input.active) {
    return { ...ZERO_VEHICLE_AUDIO_TARGETS };
  }

  const speed = clampRange(Math.abs(input.speedMps), 0, 44);
  const speedNorm = clamp01(speed / 30);
  const highSpeedNorm = clamp01((speed - 14) / 26);
  const lateral = clampRange(Math.abs(input.lateralSpeedMps ?? 0), 0, 18);
  const lateralNorm = clamp01(lateral / 9.5);
  const accelNorm = clampRange((input.accelMps2 ?? 0) / 14, -1, 1);
  const positiveAccel = Math.max(0, accelNorm);
  const boost = Boolean(input.boost);
  const boostCharging = Boolean(input.boostCharging) && !boost;
  const reversing = Boolean(input.reversing) || (input.signedForwardSpeedMps !== undefined && input.signedForwardSpeedMps < -0.35);
  const braking = Boolean(input.braking) && speed > 0.8;
  const motionAtten = input.reducedMotion ? 0.72 : 1;

  return {
    masterGain: 1,
    idleHumGain: (0.042 - speedNorm * 0.012) * motionAtten,
    idleHumHz: 58 + speedNorm * 14,
    bodyGain: (0.036 + speedNorm * 0.095 + positiveAccel * 0.035 + (boost ? 0.045 : 0)) * motionAtten,
    bodyHz: 46 + speed * 2.15 + positiveAccel * 9 + (boost ? 18 : 0),
    bodyFilterHz: 175 + speedNorm * 320 + positiveAccel * 120 + (boost ? 240 : 0),
    turbineGain: (0.008 + speedNorm * 0.052 + positiveAccel * 0.022 + (boost ? 0.048 : 0)) * motionAtten,
    turbineHz: 290 + speed * 24 + positiveAccel * 110 + (boost ? 340 : 0),
    turbineFilterHz: 540 + speedNorm * 1450 + (boost ? 900 : 0),
    repulsorGain: (0.018 + speedNorm * 0.038 + lateralNorm * 0.024 + (boost ? 0.036 : 0)) * motionAtten,
    repulsorHz: 112 + speed * 3.8 + (boost ? 48 : 0),
    windGain: (highSpeedNorm * 0.072 + speedNorm * 0.018 + (boost ? 0.052 : 0)) * motionAtten,
    windFilterHz: 360 + speedNorm * 1350 + (boost ? 850 : 0),
    reverseGain: reversing ? (0.032 + clamp01(speed / 12) * 0.024) * motionAtten : 0,
    reverseHz: 214 + clamp01(speed / 12) * 44,
    brakeGain: braking ? (0.022 + clamp01(speed / 24) * 0.056) * motionAtten : 0,
    brakeFilterHz: 420 + speedNorm * 780,
    skidGain: speed > 2.5 ? lateralNorm * (0.028 + speedNorm * 0.048) * motionAtten : 0,
    skidFilterHz: 820 + lateralNorm * 1250,
    boostChargeGain: boostCharging ? 0.042 * motionAtten : 0,
    boostChargeHz: 260 + speedNorm * 180,
    boostActiveGain: boost ? 0.085 * motionAtten : 0,
    boostFilterHz: boost ? 1650 + highSpeedNorm * 1100 : 900,
  };
}

/* -------------------------------------------------------------------------- */
/* Positional audio math & bounded source virtualization                      */
/* -------------------------------------------------------------------------- */

export type SpatialSourceKind = 'maglev' | 'pod' | 'water' | 'mechanical' | 'crowd';

export interface SpatialSourceCandidate {
  id: string;
  kind: SpatialSourceKind;
  x: number;
  y: number;
  z: number;
  /** Speed in m/s (used for transit pitch/filter presence & velocity shift) */
  speedMps?: number;
  /** Velocity vector for passing doppler-like shift */
  vx?: number;
  vz?: number;
  /** Relative source strength (0..1.5) */
  intensity?: number;
  /** Reference distance where attenuation starts (m) */
  refDistanceM: number;
  /** Distance beyond which source is virtualized silent (m) */
  maxDistanceM: number;
}

export interface SpatialListenerState {
  x: number;
  y: number;
  z: number;
  forwardX: number;
  forwardY: number;
  forwardZ: number;
  upX?: number;
  upY?: number;
  upZ?: number;
  insideBuilding: boolean;
}

export interface ActiveSpatialSource {
  candidate: SpatialSourceCandidate;
  distanceM: number;
  /** 0..1 attenuated perceived gain before category/master buses */
  gain: number;
  /** Low-pass cutoff frequency (Hz) accounting for distance air absorption + indoor occlusion */
  filterHz: number;
  /** Subtle frequency ratio from radial velocity (clamped [0.92, 1.09]) */
  dopplerRatio: number;
}

export const SPATIAL_POOL_LIMITS: Readonly<Record<SpatialSourceKind, number>> = {
  maglev: 2,
  pod: 2,
  water: 2,
  mechanical: 1,
  crowd: 1,
};

export function computeListenerBasis(
  forwardX: number,
  forwardY: number,
  forwardZ: number,
): { forwardX: number; forwardY: number; forwardZ: number; upX: number; upY: number; upZ: number } {
  const len = Math.hypot(forwardX, forwardY, forwardZ);
  if (!Number.isFinite(len) || len < 1e-4) {
    return { forwardX: 0, forwardY: 0, forwardZ: -1, upX: 0, upY: 1, upZ: 0 };
  }
  const fx = forwardX / len;
  const fy = forwardY / len;
  const fz = forwardZ / len;
  // Orthogonalize world up against forward when nearly vertical
  if (Math.abs(fy) > 0.96) {
    return { forwardX: fx, forwardY: fy, forwardZ: fz, upX: 0, upY: 0, upZ: fy > 0 ? -1 : 1 };
  }
  return { forwardX: fx, forwardY: fy, forwardZ: fz, upX: 0, upY: 1, upZ: 0 };
}

export function computeDistanceAttenuation(
  distanceM: number,
  refDistanceM: number,
  maxDistanceM: number,
): number {
  if (!Number.isFinite(distanceM) || !Number.isFinite(refDistanceM) || !Number.isFinite(maxDistanceM)) {
    return 0;
  }
  if (distanceM >= maxDistanceM) return 0;
  const ref = Math.max(0.5, refDistanceM);
  const d = Math.max(ref, distanceM);
  const inverse = ref / d;
  // Smooth cosine taper over the outer 25% so sources fade cleanly to zero before virtualization
  const taperStart = maxDistanceM * 0.72;
  const taper =
    d <= taperStart
      ? 1
      : 0.5 * (1 + Math.cos(Math.PI * clamp01((d - taperStart) / Math.max(1, maxDistanceM - taperStart))));
  return clamp01(inverse * taper);
}

/**
 * Compute doppler-like subtle pitch/filter ratio from radial closing speed.
 * Strictly bounded so fast maglev pass-bys feel cinematic, never cartoonish.
 */
export function computeDopplerRatio(
  listener: SpatialListenerState,
  candidate: SpatialSourceCandidate,
): number {
  const vx = candidate.vx ?? 0;
  const vz = candidate.vz ?? 0;
  const dx = candidate.x - listener.x;
  const dy = candidate.y - listener.y;
  const dz = candidate.z - listener.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1 || (!vx && !vz)) return 1;
  // Positive closing speed when source moves toward listener
  const radialVel = -(vx * dx + vz * dz) / dist;
  return clampRange(1 + radialVel / 220, 0.92, 1.09);
}

/**
 * Select up to the bounded pool limit per spatial source kind, applying
 * distance attenuation, indoor occlusion filtering, and hysteresis favoring
 * previously active slots to prevent popping at equal distances.
 */
export function selectActiveSpatialSources(
  listener: SpatialListenerState,
  candidates: readonly SpatialSourceCandidate[],
  previousActiveIds?: ReadonlySet<string>,
  limits: Readonly<Record<SpatialSourceKind, number>> = SPATIAL_POOL_LIMITS,
): Record<SpatialSourceKind, ActiveSpatialSource[]> {
  const buckets: Record<SpatialSourceKind, ActiveSpatialSource[]> = {
    maglev: [],
    pod: [],
    water: [],
    mechanical: [],
    crowd: [],
  };

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) continue;
    const distanceM = Math.hypot(c.x - listener.x, c.y - listener.y, c.z - listener.z);
    const atten = computeDistanceAttenuation(distanceM, c.refDistanceM, c.maxDistanceM);
    if (atten <= 0.002) continue;
    const intensity = clampRange(c.intensity ?? 1, 0, 1.5);
    const indoorMult = listener.insideBuilding
      ? c.kind === 'mechanical'
        ? 0.42
        : c.kind === 'water'
          ? 0.14
          : c.kind === 'crowd'
            ? 0.28
            : 0.26
      : 1;
    const gain = clamp01(atten * intensity * indoorMult);
    if (gain <= 0.002) continue;
    const distRatio = clamp01(distanceM / Math.max(1, c.maxDistanceM));
    const baseFilterHz = listener.insideBuilding ? 520 : 4800;
    const filterHz = Math.max(220, baseFilterHz * (1 - distRatio * 0.62));
    buckets[c.kind].push({
      candidate: c,
      distanceM,
      gain,
      filterHz,
      dopplerRatio: computeDopplerRatio(listener, c),
    });
  }

  const kinds: SpatialSourceKind[] = ['maglev', 'pod', 'water', 'mechanical', 'crowd'];
  for (const kind of kinds) {
    const list = buckets[kind];
    list.sort((a, b) => {
      const aSticky = previousActiveIds?.has(a.candidate.id) ? 0.04 : 0;
      const bSticky = previousActiveIds?.has(b.candidate.id) ? 0.04 : 0;
      return (b.gain + bSticky) - (a.gain + aSticky);
    });
    const maxSlots = limits[kind];
    if (list.length > maxSlots) {
      list.length = maxSlots;
    }
  }

  return buckets;
}

/* -------------------------------------------------------------------------- */
/* Layered ambience mix target computation                                    */
/* -------------------------------------------------------------------------- */

export interface AmbienceMixTargets {
  exteriorCutoffHz: number;
  interiorSendGain: number;
  cityRumbleGain: number;
  windGain: number;
  windFilterHz: number;
  electricHumGain: number;
  mechanicalBedGain: number;
  indoorRoomGain: number;
  crowdBedGain: number;
  crowdFilterHz: number;
  waterBedGain: number;
  transitBedGain: number;
}

export function computeAmbienceMixTargets(
  env: EnvironmentIntelligenceState,
  prefs: NocturneAudioPrefs,
  playerSpeedMps = 0,
): AmbienceMixTargets {
  const cityOn = prefs.cityAmbience ? 1 : 0;
  const mechOn = prefs.mechanicalSounds ? 1 : 0;
  const waterOn = prefs.waterSounds ? 1 : 0;
  const transitOn = prefs.transitSounds ? 1 : 0;
  const crowdOn = prefs.crowdAmbience ? 1 : 0;

  const inside = env.playerNearBuilding;
  const speedLift = clamp01(playerSpeedMps / 18);
  const darknessCalm = 1 - env.darknessFactor * 0.22;

  return {
    exteriorCutoffHz: inside ? 460 : 5200 - env.darknessFactor * 600,
    interiorSendGain: inside ? 0.16 : 0,
    cityRumbleGain: env.outdoorAudioGain * 0.24 * darknessCalm * cityOn,
    windGain: (env.outdoorAudioGain * 0.095 + speedLift * (inside ? 0.008 : 0.065)) * cityOn,
    windFilterHz: 420 + speedLift * 540 + (inside ? -120 : 120),
    electricHumGain: (inside ? 0.022 : 0.036 + env.darknessFactor * 0.016) * (cityOn || mechOn ? 1 : 0),
    mechanicalBedGain: env.mechanicalActivityLevel * (inside ? 0.034 : 0.024) * mechOn,
    indoorRoomGain: env.indoorAudioGain * 0.24 * cityOn,
    crowdBedGain: env.activeCrowdRatio * (inside ? 0.018 : 0.056) * crowdOn,
    crowdFilterHz: inside ? 420 : 780 + env.activeCrowdRatio * 240,
    waterBedGain: env.waterAudioGain * 0.11 * waterOn,
    transitBedGain: env.transitAudioGain * 0.065 * transitOn,
  };
}
