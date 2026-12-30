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

export type CharacterAnimMode = 'idle' | 'walk' | 'run' | 'sprint' | 'turn' | 'air' | 'land' | 'dash';
export type CharacterAirPhase = 'jump' | 'fall' | null;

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
  /** Short landing compression timer (seconds). */
  landingRemainingSec: number;
  /** Grounded state from the previous animation step. */
  wasGrounded: boolean;
}

export interface CharacterAnimInput {
  speedMps: number;
  isRunning: boolean;
  grounded: boolean;
  reducedMotion?: boolean;
  /** Positive while jumping, negative while falling. */
  verticalVelocityMps?: number;
  /** True during the short collision-aware dash impulse. */
  isDashing?: boolean;
  /** Distinguishes a sprint stride from an ordinary run. */
  isSprinting?: boolean;
  /** Character yaw rate in radians/second for a small turn-in-place pose. */
  turnRateRadS?: number;
}

export interface CharacterPose {
  mode: CharacterAnimMode;
  airPhase: CharacterAirPhase;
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
    landingRemainingSec: 0,
    wasGrounded: true,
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

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function dampValue(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function resolveAnimMode(input: CharacterAnimInput): CharacterAnimMode {
  if (input.isDashing) return 'dash';
  if (!input.grounded) return 'air';
  const speed = Number.isFinite(input.speedMps) ? Math.max(0, input.speedMps) : 0;
  const turnRate = Number.isFinite(input.turnRateRadS) ? Math.abs(input.turnRateRadS ?? 0) : 0;
  if (speed < 0.15 && turnRate > 0.65) return 'turn';
  if (speed < 0.15) return 'idle';
  if (input.isSprinting) return 'sprint';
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
  const baseMode = resolveAnimMode(input);
  const landedThisStep = input.grounded && !prev.wasGrounded;
  const landingRemainingSec = landedThisStep
    ? 0.22
    : input.grounded
      ? Math.max(0, prev.landingRemainingSec - dt)
      : 0;
  const mode: CharacterAnimMode =
    baseMode === 'dash' ? 'dash' :
      landedThisStep || landingRemainingSec > 0 ? 'land' : baseMode;

  const locomotionMode = mode === 'walk' || mode === 'run' || mode === 'sprint';
  const targetStride = locomotionMode ? Math.min(1, speed / (mode === 'sprint' ? 6.0 : 3.8)) : 0;
  const targetRun =
    mode === 'sprint' ? 1 :
      mode === 'run' ? Math.min(0.82, Math.max(0.45, (speed - 1.8) / 3.0)) : 0;

  const strideWeight = dt > 0 ? dampValue(prev.strideWeight, targetStride, 10, dt) : prev.strideWeight;
  const runBlend = dt > 0 ? dampValue(prev.runBlend, targetRun, 8, dt) : prev.runBlend;

  const reduced = Boolean(input.reducedMotion);
  const cadenceRadPerSec =
    mode === 'sprint'
      ? 12.0 + Math.min(3.0, (speed - 5.5) * 0.55)
      : mode === 'run'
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
    landingRemainingSec,
    wasGrounded: input.grounded,
  };

  if (reduced) {
    // Freeze animation cycles, not the meaning of the physical action. Keep a
    // restrained static silhouette for sprint, jump/fall, landing and dash.
    const airPhase: CharacterAirPhase = !input.grounded
      ? (input.verticalVelocityMps !== undefined && input.verticalVelocityMps < -0.15 ? 'fall' : 'jump')
      : null;
    const subtleLean =
      mode === 'sprint' ? 0.12 :
        mode === 'run' ? 0.10 :
          mode === 'walk' ? 0.04 :
            mode === 'turn' ? 0.025 :
              mode === 'land' ? 0.08 :
                mode === 'air' ? (airPhase === 'jump' ? -0.025 : 0.065) :
                  mode === 'dash' ? 0.16 : 0;
    const dashPose = mode === 'dash';
    const landPose = mode === 'land';
    const jumpPose = mode === 'air' && airPhase === 'jump';
    const fallPose = mode === 'air' && airPhase === 'fall';
    return {
      state,
      pose: {
        mode,
        airPhase,
        phase: state.phase,
        bodyBobY: 0,
        bodyLeanX: subtleLean,
        bodyTwistY: 0,
        hipSwayZ: 0,
        headPitchX: -subtleLean * 0.35,
        leftLegX: dashPose ? -0.20 : landPose ? 0.16 : jumpPose ? -0.16 : fallPose ? -0.10 : 0,
        rightLegX: dashPose ? 0.16 : landPose ? 0.16 : jumpPose ? 0.12 : fallPose ? 0.18 : 0,
        leftArmX: dashPose ? -0.55 : jumpPose ? -0.48 : fallPose ? -0.12 : landPose ? -0.12 : 0,
        rightArmX: dashPose ? -0.55 : jumpPose ? -0.48 : fallPose ? 0.10 : landPose ? -0.12 : 0,
        leftArmZ: 0.06,
        rightArmZ: -0.06,
        coatFlareX: dashPose ? 0.30 : landPose ? 0.08 : subtleLean * 1.1,
        scarfTrailX: dashPose ? 0.35 : subtleLean * 1.4,
        shadowScale: dashPose ? 0.90 : jumpPose || fallPose ? 0.78 : landPose ? 1.04 : 1,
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
  const dashWeight = mode === 'dash' ? 1 : 0;
  const landWeight = mode === 'land' ? clamp01(landingRemainingSec / 0.22) : 0;
  const turnWeight = mode === 'turn' ? 1 : 0;
  const airPhase: CharacterAirPhase = airWeight
    ? (input.verticalVelocityMps !== undefined && input.verticalVelocityMps < -0.15 ? 'fall' : 'jump')
    : null;

  // Normalize exact zero so mirrored limbs never expose JavaScript's -0.
  const positiveSwing = s === 0 ? 0 : s;
  const negativeSwing = s === 0 ? 0 : -s;
  const leftLegX = dashWeight ? -0.38 : landWeight ? 0.30 * landWeight : airWeight ? (airPhase === 'jump' ? -0.30 : -0.18) : turnWeight ? 0.08 : positiveSwing * legAmp;
  const rightLegX = dashWeight ? 0.32 : landWeight ? 0.30 * landWeight : airWeight ? (airPhase === 'jump' ? 0.24 : 0.32) : turnWeight ? -0.08 : negativeSwing * legAmp;

  // Arms swing opposite to same-side legs; abilities use distinct readable silhouettes.
  const leftArmX = dashWeight ? -0.92 : landWeight ? -0.18 : airWeight ? (airPhase === 'jump' ? -0.78 : -0.22) : turnWeight ? -0.12 : negativeSwing * armAmp;
  const rightArmX = dashWeight ? -0.92 : landWeight ? -0.18 : airWeight ? (airPhase === 'jump' ? -0.78 : 0.18) : turnWeight ? 0.12 : positiveSwing * armAmp;

  // Subtle idle breathing arm sway + natural outward clearance past coat skirt
  const armFlare = 0.06 + 0.05 * runBlend + 0.015 * breath * idleFactor;
  const leftArmZ = armFlare;
  const rightArmZ = -armFlare;

  // Vertical bounce peaks twice per full stride cycle (walk ≈ 2.6cm, run ≈ 6.4cm)
  const strideBob = ((1 - c2) * 0.5) * (0.026 + 0.038 * runBlend) * strideWeight;
  const idleBreathY = breath * 0.012 * idleFactor;
  const bodyBobY = dashWeight
    ? 0.006
    : landWeight
      ? -0.035 * landWeight
      : airWeight ? (airPhase === 'jump' ? 0.018 : -0.008) : strideBob + idleBreathY;

  // Distinct ability silhouettes: tuck on ascent, open on descent, compress on landing.
  const bodyLeanX = dashWeight
    ? 0.30
    : landWeight
      ? 0.20 * landWeight
      : airWeight
        ? (airPhase === 'jump' ? -0.03 : 0.10)
        : mode === 'sprint' ? 0.23 : (0.05 + 0.16 * runBlend) * strideWeight + turnWeight * 0.04;
  const bodyTwistY = -s * (0.07 + 0.08 * runBlend) * strideWeight;
  const hipSwayZ = s * (0.022 + 0.02 * runBlend) * strideWeight;
  const headPitchX = -bodyLeanX * 0.45 + breath * 0.018 * idleFactor;

  // Rear coat tail & scarf react dynamically to locomotion speed
  const coatFlareX = dashWeight ? 0.78 : landWeight ? 0.12 : 0.06 + (0.18 + 0.26 * runBlend) * strideWeight + Math.abs(s) * 0.08 * strideWeight + airWeight * 0.24;
  const scarfTrailX = dashWeight
    ? 0.92
    : 0.10 +
      (0.28 + 0.36 * runBlend) * strideWeight +
      Math.sin(state.phase * 2 - 0.6) * 0.06 * strideWeight +
      breath * 0.03 * idleFactor;

  // Contact shadow subtly compresses when bobbing higher or airborne
  const shadowScale = airWeight ? 0.72 : dashWeight ? 0.86 : landWeight ? 1.06 : Math.max(0.84, 1 - bodyBobY * 1.4);

  return {
    state,
    pose: {
      mode,
      airPhase,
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
