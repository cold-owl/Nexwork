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
import { AVATAR_COAT_COLORS } from './nocturneCustomization.ts';
import {
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
} from './nocturnePhysics.ts';

const VALID_COAT_HEXES = new Set<number>([
  ...AVATAR_COAT_PALETTE,
  ...AVATAR_COAT_COLORS.map((c) => c.hex),
]);

export type CharacterAnimMode = 'idle' | 'walk' | 'run' | 'sprint' | 'turn' | 'air' | 'land' | 'dash';
export type CharacterAirPhase = 'jump' | 'fall' | null;
export type PlayerPresentationState =
  | 'initializing'
  | 'ready'
  | 'hidden-by-camera'
  | 'recovering'
  | 'fallback';

export interface PlayerPositionValidation {
  valid: boolean;
  reason: string | null;
}

export interface PlayerSpawnPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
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

export interface LocalPlayerPresentationInput extends CharacterVisibilityInput {
  /** Authoritative active camera mode. Third-person never hides due to stale distance. */
  cameraMode?: 'orbit' | 'first-person' | 'third-person';
  /** True once playerState and world spawn pose have been initialized. */
  initialized: boolean;
  /** True when the active local player visual root is attached to the scene. */
  visualAttached: boolean;
  /** True when the primary rig failed and the lightweight fallback silhouette is active. */
  visualFailed: boolean;
  /** True during WebGL context loss/recovery or pose recovery. */
  recovering: boolean;
  /** True when player coordinates and orientation are finite and within world bounds. */
  positionValid: boolean;
}

export interface LocalPlayerPresentationResult {
  visible: boolean;
  presentationState: PlayerPresentationState;
  reason: string;
}

export const WORLD_PLAYER_MAX_COORD_M = 10_000;
export const WORLD_PLAYER_MIN_Y_M = -50;
export const WORLD_PLAYER_MAX_Y_M = 2_000;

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
    if (VALID_COAT_HEXES.has(hex)) return hex;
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
  if (input.isRunning || speed >= 3.2) return 'run';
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
  const targetStride = locomotionMode
    ? Math.min(1, speed / (mode === 'sprint' ? 8.0 : mode === 'run' ? 5.5 : 3.2))
    : 0;
  const targetRun =
    mode === 'sprint' ? 1 :
      mode === 'run' ? Math.min(0.84, Math.max(0.45, (speed - 2.6) / 3.8)) : 0;

  const strideWeight = dt > 0 ? dampValue(prev.strideWeight, targetStride, 10, dt) : prev.strideWeight;
  const runBlend = dt > 0 ? dampValue(prev.runBlend, targetRun, 8, dt) : prev.runBlend;

  const reduced = Boolean(input.reducedMotion);
  const cadenceRadPerSec =
    mode === 'sprint'
      ? 12.6 + Math.min(3.2, Math.max(0, speed - 7.5) * 0.65)
      : mode === 'run'
        ? 9.2 + Math.min(4.2, Math.max(0, speed - 3.2) * 0.78)
        : mode === 'walk'
          ? 5.4 + Math.min(2.8, speed * 0.9)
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

/** Validate that player world coordinates and yaw are finite and within safe bounds. */
export function validatePlayerPosition(pose: {
  x: number;
  y: number;
  z: number;
  yaw?: number;
}): PlayerPositionValidation {
  if (!Number.isFinite(pose.x) || !Number.isFinite(pose.y) || !Number.isFinite(pose.z)) {
    return { valid: false, reason: 'non-finite-position' };
  }
  if (pose.yaw !== undefined && !Number.isFinite(pose.yaw)) {
    return { valid: false, reason: 'non-finite-yaw' };
  }
  if (
    Math.abs(pose.x) > WORLD_PLAYER_MAX_COORD_M ||
    Math.abs(pose.z) > WORLD_PLAYER_MAX_COORD_M ||
    pose.y < WORLD_PLAYER_MIN_Y_M ||
    pose.y > WORLD_PLAYER_MAX_Y_M
  ) {
    return { valid: false, reason: 'out-of-bounds' };
  }
  return { valid: true, reason: null };
}

/** Return a strictly finite, bounded spawn pose using fallback values for any bad component. */
export function sanitizePlayerSpawnPose(
  pose: Partial<PlayerSpawnPose> | null | undefined,
  fallback: PlayerSpawnPose = { x: 0, y: 0, z: -64, yaw: 0 },
): PlayerSpawnPose {
  const safeFallback: PlayerSpawnPose = {
    x: Number.isFinite(fallback.x) ? fallback.x : 0,
    y: Number.isFinite(fallback.y) ? fallback.y : 0,
    z: Number.isFinite(fallback.z) ? fallback.z : -64,
    yaw: Number.isFinite(fallback.yaw) ? fallback.yaw : 0,
  };
  const x = typeof pose?.x === 'number' && Number.isFinite(pose.x) && Math.abs(pose.x) <= WORLD_PLAYER_MAX_COORD_M
    ? pose.x
    : safeFallback.x;
  const y = typeof pose?.y === 'number' && Number.isFinite(pose.y) && pose.y >= WORLD_PLAYER_MIN_Y_M && pose.y <= WORLD_PLAYER_MAX_Y_M
    ? pose.y
    : safeFallback.y;
  const z = typeof pose?.z === 'number' && Number.isFinite(pose.z) && Math.abs(pose.z) <= WORLD_PLAYER_MAX_COORD_M
    ? pose.z
    : safeFallback.z;
  const yaw = typeof pose?.yaw === 'number' && Number.isFinite(pose.yaw)
    ? pose.yaw
    : safeFallback.yaw;
  return { x, y, z, yaw };
}

/**
 * Resolve explicit local player presentation state and visibility.
 * Guarantee: third-person mode NEVER hides the player because of a stale camera
 * distance, NaN distance, or transient camera initialization race.
 */
export function resolveLocalPlayerPresentation(
  input: LocalPlayerPresentationInput,
): LocalPlayerPresentationResult {
  if (!input.initialized) {
    return { visible: false, presentationState: 'initializing', reason: 'initializing' };
  }
  if (!input.visualAttached) {
    return { visible: false, presentationState: 'recovering', reason: 'visual-detached' };
  }
  if (!input.positionValid) {
    return { visible: false, presentationState: 'recovering', reason: 'invalid-position' };
  }
  if (input.recovering) {
    return { visible: false, presentationState: 'recovering', reason: 'recovering' };
  }
  if (input.activeTransitJourney) {
    return { visible: false, presentationState: 'hidden-by-camera', reason: 'transit-journey' };
  }
  if (input.inSanctuaryOverview) {
    return { visible: false, presentationState: 'hidden-by-camera', reason: 'sanctuary-overview' };
  }

  const isThirdPerson = input.cameraMode === 'third-person';
  if (!isThirdPerson) {
    if (input.isFirstPersonEyeCamera) {
      return { visible: false, presentationState: 'hidden-by-camera', reason: 'first-person-eye' };
    }
    if (Number.isFinite(input.cameraDistanceM) && input.cameraDistanceM < 0.9) {
      return { visible: false, presentationState: 'hidden-by-camera', reason: 'camera-too-close' };
    }
  }

  return {
    visible: true,
    presentationState: input.visualFailed ? 'fallback' : 'ready',
    reason: input.visualFailed ? 'fallback-silhouette' : 'visible',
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
