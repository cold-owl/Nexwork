/**
 * Pure TypeScript specification & procedural animation state machine for the
 * local Draftwork World player character.
 *
 * Zero Three.js / DOM / React imports so pose math, coat personalization,
 * visibility rules, and transitions are deterministically unit-testable.
 */

import {
  AVATAR_COAT_PALETTE,
  DEFAULT_PERSONALIZATION_PREFS,
} from './nocturnePersonalization.ts';
import {
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
} from './nocturnePhysics.ts';

export type CharacterAnimMode = 'idle' | 'walk' | 'run' | 'air';

/** Shared human-scale structural dimensions (feet flush at y = 0, top ≈ 1.72 m). */
export const CHARACTER_DIMENSIONS = {
  totalHeightM: PLAYER_HEIGHT_M,
  radiusM: PLAYER_RADIUS_M,
  hipHeightM: 0.80,
  legLengthM: 0.80,
  torsoHeightM: 0.54,
  torsoTopRadiusM: 0.175,
  torsoBottomRadiusM: 0.215,
  shoulderYFromHipM: 0.48,
  shoulderOffsetXM: 0.215,
  armLengthM: 0.54,
  neckYFromHipM: 0.56,
  headCenterYFromHipM: 0.72,
  headRadiusM: 0.145,
  coatTailHeightM: 0.34,
  shadowRadiusM: 0.42,
} as const;

export interface CharacterAnimState {
  phase: number;
  idlePhase: number;
  mode: CharacterAnimMode;
  /** 0 = idle, 1 = full locomotion stride */
  strideWeight: number;
  /** 0 = walk, 1 = run/sprint */
  runBlend: number;
}

export interface CharacterAnimInput {
  speedMps: number;
  isRunning: boolean;
  grounded: boolean;
  reducedMotion?: boolean;
}

export interface CharacterPose {
  mode: CharacterAnimMode;
  phase: number;
  bodyBobY: number;
  bodyLeanX: number;
  bodyTwistY: number;
  hipSwayZ: number;
  headPitchX: number;
  leftLegX: number;
  rightLegX: number;
  leftArmX: number;
  rightArmX: number;
  leftArmZ: number;
  rightArmZ: number;
  coatFlareX: number;
  scarfTrailX: number;
  shadowScale: number;
}

export interface CharacterVisibilityInput {
  /** True when the camera is locked directly inside the player's eye point. */
  isFirstPersonEyeCamera: boolean;
  /** Distance from camera to player eye/head center in meters. */
  cameraDistanceM: number;
  /** True while riding an enclosed maglev/pod transit camera view. */
  activeTransitJourney: boolean;
  /** True when viewing a project sanctuary overview diorama instead of the street avatar. */
  inSanctuaryOverview: boolean;
}

export function createInitialCharacterAnimState(): CharacterAnimState {
  return {
    phase: 0,
    idlePhase: 0,
    mode: 'idle',
    strideWeight: 0,
    runBlend: 0,
  };
}

/** Resolve personalized coat hex safely against valid RGB integers (fallback: default palette). */
export function resolveAvatarCoatColor(hex: unknown): number {
  if (typeof hex === 'number' && Number.isInteger(hex) && hex >= 0 && hex <= 0xffffff) {
    if (AVATAR_COAT_PALETTE.includes(hex)) return hex;
  }
  return DEFAULT_PERSONALIZATION_PREFS.avatarColorHex;
}

/** Derive subtle complementary darker/lighter shades from a coat hex (zero allocation). */
export function shadeHexColor(hex: number, factor: number): number {
  const safe = Math.max(0, Math.min(0xffffff, Math.round(hex)));
  const r = Math.max(0, Math.min(255, Math.round(((safe >> 16) & 0xff) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((safe >> 8) & 0xff) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((safe & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}

function dampValue(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function resolveAnimMode(input: CharacterAnimInput): CharacterAnimMode {
  if (!input.grounded) return 'air';
  const speed = Number.isFinite(input.speedMps) ? Math.max(0, input.speedMps) : 0;
  if (speed < 0.15) return 'idle';
  if (input.isRunning || speed >= 2.6) return 'run';
  return 'walk';
}

/**
 * Advance procedural idle/walk/run/air animation state and compute limb pose.
 * Pure, deterministic, and frame-rate independent.
 */
export function stepCharacterAnimation(
  prev: CharacterAnimState,
  input: CharacterAnimInput,
  rawDtSec: number,
): { state: CharacterAnimState; pose: CharacterPose } {
  const dt = Number.isFinite(rawDtSec) ? Math.max(0, Math.min(0.1, rawDtSec)) : 0;
  const speed = Number.isFinite(input.speedMps) ? Math.max(0, input.speedMps) : 0;
  const mode = resolveAnimMode(input);

  const targetStride = mode === 'walk' || mode === 'run' ? Math.min(1, speed / 1.4) : 0;
  const targetRun = mode === 'run' ? Math.min(1, Math.max(0.45, (speed - 1.8) / 2.6)) : 0;

  const strideWeight = dt > 0 ? dampValue(prev.strideWeight, targetStride, 10, dt) : prev.strideWeight;
  const runBlend = dt > 0 ? dampValue(prev.runBlend, targetRun, 8, dt) : prev.runBlend;

  const reduced = Boolean(input.reducedMotion);
  const cadenceRadPerSec =
    mode === 'run'
      ? 8.8 + Math.min(4.8, (speed - 2.6) * 0.9)
      : mode === 'walk'
        ? 4.8 + Math.min(2.6, speed * 0.9)
        : 0;

  const nextPhase = prev.phase + (reduced ? 0 : cadenceRadPerSec * dt);
  const nextIdlePhase = prev.idlePhase + (reduced ? 0 : 1.75 * dt);

  const state: CharacterAnimState = {
    phase: nextPhase > Math.PI * 200 ? nextPhase % (Math.PI * 2) : nextPhase,
    idlePhase: nextIdlePhase > Math.PI * 200 ? nextIdlePhase % (Math.PI * 2) : nextIdlePhase,
    mode,
    strideWeight,
    runBlend,
  };

  if (reduced) {
    const subtleLean = mode === 'run' ? 0.14 : mode === 'walk' ? 0.06 : 0;
    return {
      state,
      pose: {
        mode,
        phase: state.phase,
        bodyBobY: 0,
        bodyLeanX: subtleLean,
        bodyTwistY: 0,
        hipSwayZ: 0,
        headPitchX: -subtleLean * 0.35,
        leftLegX: 0,
        rightLegX: 0,
        leftArmX: 0,
        rightArmX: 0,
        leftArmZ: 0.06,
        rightArmZ: -0.06,
        coatFlareX: subtleLean * 1.4,
        scarfTrailX: subtleLean * 2.0,
        shadowScale: 1,
      },
    };
  }

  const s = Math.sin(state.phase);
  const c2 = Math.cos(state.phase * 2);
  const breath = Math.sin(state.idlePhase);
  const idleFactor = Math.max(0, 1 - strideWeight);

  // Leg & arm amplitudes blend smoothly from walk into run
  const legAmp = (0.48 + 0.36 * runBlend) * strideWeight;
  const armAmp = (0.40 + 0.38 * runBlend) * strideWeight;

  // Air pose holds a crisp slight stride tuck
  const airWeight = mode === 'air' ? 1 : 0;

  const leftLegX = (airWeight ? -0.26 : s * legAmp) || 0;
  const rightLegX = (airWeight ? 0.22 : -s * legAmp) || 0;

  // Arms swing opposite to same-side legs for natural balance
  const leftArmX = (airWeight ? -0.45 : -s * armAmp) || 0;
  const rightArmX = (airWeight ? -0.35 : s * armAmp) || 0;

  // Subtle idle breathing arm sway + natural outward clearance past coat skirt
  const armFlare = 0.06 + 0.05 * runBlend + 0.015 * breath * idleFactor;
  const leftArmZ = armFlare;
  const rightArmZ = -armFlare;

  // Vertical bounce peaks twice per full stride cycle (walk ≈ 2.6cm, run ≈ 6.4cm)
  const strideBob = ((1 - c2) * 0.5) * (0.026 + 0.038 * runBlend) * strideWeight;
  const idleBreathY = breath * 0.012 * idleFactor;
  const bodyBobY = airWeight ? 0.03 : strideBob + idleBreathY;

  // Slight forward lean while walking, stronger while running
  const bodyLeanX = (0.05 + 0.16 * runBlend) * strideWeight + (airWeight ? 0.08 : 0);
  const bodyTwistY = -s * (0.07 + 0.08 * runBlend) * strideWeight;
  const hipSwayZ = s * (0.022 + 0.02 * runBlend) * strideWeight;
  const headPitchX = -bodyLeanX * 0.45 + breath * 0.018 * idleFactor;

  // Rear coat tail & scarf react dynamically to locomotion speed
  const coatFlareX = 0.06 + (0.18 + 0.26 * runBlend) * strideWeight + Math.abs(s) * 0.08 * strideWeight + airWeight * 0.24;
  const scarfTrailX =
    0.10 +
    (0.28 + 0.36 * runBlend) * strideWeight +
    Math.sin(state.phase * 2 - 0.6) * 0.06 * strideWeight +
    breath * 0.03 * idleFactor;

  // Contact shadow subtly compresses when bobbing higher or airborne
  const shadowScale = airWeight ? 0.78 : Math.max(0.84, 1 - bodyBobY * 1.4);

  return {
    state,
    pose: {
      mode,
      phase: state.phase,
      bodyBobY,
      bodyLeanX,
      bodyTwistY,
      hipSwayZ,
      headPitchX,
      leftLegX,
      rightLegX,
      leftArmX,
      rightArmX,
      leftArmZ,
      rightArmZ,
      coatFlareX,
      scarfTrailX,
      shadowScale,
    },
  };
}

/**
 * Determine whether the local player character mesh should be drawn.
 * Never obscures first-person eye camera, in-cabin transit, or sanctuary overview diorama.
 */
export function shouldShowLocalCharacter(input: CharacterVisibilityInput): boolean {
  if (input.activeTransitJourney) return false;
  if (input.inSanctuaryOverview) return false;
  if (input.isFirstPersonEyeCamera) return false;
  if (!Number.isFinite(input.cameraDistanceM) || input.cameraDistanceM < 0.9) return false;
  return true;
}
