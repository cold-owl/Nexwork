/**
 * NOCTURNE — Pure Character Locomotion & View-Control Decoupling Model.
 *
 * Zero Three.js / DOM / React imports so orientation, movement basis,
 * diagonal normalization, acceleration/deceleration, and frame-rate
 * determinism are testable via `node --test`.
 *
 * Explicit Coordinate Conventions (Right-Handed Y-Up):
 * - World Up:      +Y (gravity acts along -Y)
 * - Yaw / Azimuth: radians about +Y; 0 faces +Z, +PI/2 faces +X, PI faces -Z, -PI/2 faces -X
 * - Forward (yaw): unit horizontal vector  ( sin(yaw), 0,  cos(yaw) )
 * - Right (yaw):   unit horizontal vector  (-cos(yaw), 0,  sin(yaw) )  [= forward × up]
 * - Elevation:     radians about local right axis; + looks UP (+Y), - looks DOWN (-Y),
 *                  clamped to [MIN_CAMERA_ELEVATION_RAD, MAX_CAMERA_ELEVATION_RAD].
 * - Movement Input (local axes):
 *     moveX: +1 = strafe right (D), -1 = strafe left (A)
 *     moveZ: +1 = forward (W),      -1 = backward (S)
 * - Decoupling:
 *     Character heading (`characterHeadingRad`) is explicitly separated from
 *     camera azimuth (`cameraAzimuthRad`) and camera elevation (`cameraElevationRad`).
 *     In `'camera-relative'` mode (third-person), orbiting the camera NEVER
 *     mutates character heading; heading rotates smoothly toward the world-space
 *     movement vector only while actively translating.
 *     In `'character-relative'` mode (first-person), the eye view is explicitly
 *     head-locked so heading tracks camera azimuth.
 */

import { dampAngleRad, normalizeAngleRad, shortestAngleDeltaRad } from './thirdPersonCamera';

export type LocomotionControlScheme = 'camera-relative' | 'character-relative';

export const MIN_CAMERA_ELEVATION_RAD = -0.85;
export const MAX_CAMERA_ELEVATION_RAD = 0.85;

/** Default grounded linear acceleration/deceleration (m/s²). */
export const DEFAULT_LOCOMOTION_ACCEL_MPS2 = 24.0;
export const DEFAULT_LOCOMOTION_DECEL_MPS2 = 30.0;
/** Shortest-arc heading alignment rate (1/s) when walking in camera-relative mode. */
export const DEFAULT_CHARACTER_TURN_LAMBDA = 14.0;
/** Fixed maximum physics substep duration (s) for frame-rate deterministic integration. */
export const MAX_LOCOMOTION_SUBSTEP_SEC = 1 / 120;
/** Maximum horizontal distance (m) allowed per collision substep to prevent tunneling. */
export const MAX_LOCOMOTION_SUBSTEP_DIST_M = 0.12;
/** Deadzone below which movement input is treated as stationary. */
export const MOVEMENT_INPUT_EPSILON = 1e-4;

export interface Vec2XZ {
  x: number;
  z: number;
}

export interface CameraViewAngles {
  /** Horizontal orbit/look angle in radians (0 faces +Z, +PI/2 faces +X). */
  azimuthRad: number;
  /** Vertical look pitch in radians (+ looks up, - looks down). */
  elevationRad: number;
}

export interface MovementInputVector {
  /** Strafe right (+1) / left (-1). */
  moveX: number;
  /** Forward (+1) / backward (-1). */
  moveZ: number;
}

export interface NormalizedMovementInput {
  x: number;
  z: number;
  magnitude: number;
}

export interface WorldMovementVector {
  /** Target world-space velocity X (m/s). */
  x: number;
  /** Target world-space velocity Z (m/s). */
  z: number;
  /** Unit world-space direction X (0 when stationary). */
  dirX: number;
  /** Unit world-space direction Z (0 when stationary). */
  dirZ: number;
  /** Target speed magnitude (m/s), strictly <= maxSpeedMps. */
  speedMps: number;
}

export interface DecoupledLocomotionConfig {
  accelerationMps2?: number;
  decelerationMps2?: number;
  turnLambda?: number;
}

export function createCameraViewAngles(azimuthRad = 0, elevationRad = -0.02): CameraViewAngles {
  return {
    azimuthRad: normalizeAngleRad(azimuthRad),
    elevationRad: clampCameraElevation(elevationRad),
  };
}

export function clampCameraElevation(elevationRad: number): number {
  if (!Number.isFinite(elevationRad)) return 0;
  return Math.max(MIN_CAMERA_ELEVATION_RAD, Math.min(MAX_CAMERA_ELEVATION_RAD, elevationRad));
}

/**
 * Pure camera view delta step. Never touches character position or heading.
 */
export function stepCameraViewAngles(
  view: CameraViewAngles,
  deltaAzimuthRad: number,
  deltaElevationRad: number,
): CameraViewAngles {
  const dAz = Number.isFinite(deltaAzimuthRad) ? deltaAzimuthRad : 0;
  const dEl = Number.isFinite(deltaElevationRad) ? deltaElevationRad : 0;
  return {
    azimuthRad: normalizeAngleRad(view.azimuthRad + dAz),
    elevationRad: clampCameraElevation(view.elevationRad + dEl),
  };
}

/** Canonical horizontal forward unit vector for right-handed Y-up yaw (0 -> +Z). */
export function computeHorizontalForward(yawRad: number): Vec2XZ {
  const safeYaw = Number.isFinite(yawRad) ? yawRad : 0;
  return { x: Math.sin(safeYaw), z: Math.cos(safeYaw) };
}

/** Canonical horizontal right unit vector (= forward × up; 0 -> -X). */
export function computeHorizontalRight(yawRad: number): Vec2XZ {
  const safeYaw = Number.isFinite(yawRad) ? yawRad : 0;
  return { x: -Math.cos(safeYaw), z: Math.sin(safeYaw) };
}

/**
 * Normalize local movement input so diagonal vectors never exceed unit length.
 * Preserves analog magnitudes in (0, 1].
 */
export function normalizeMovementInput(input: MovementInputVector): NormalizedMovementInput {
  const mx = Number.isFinite(input.moveX) ? input.moveX : 0;
  const mz = Number.isFinite(input.moveZ) ? input.moveZ : 0;
  const rawMag = Math.hypot(mx, mz);
  if (rawMag <= MOVEMENT_INPUT_EPSILON) {
    return { x: 0, z: 0, magnitude: 0 };
  }
  if (rawMag > 1) {
    return { x: mx / rawMag, z: mz / rawMag, magnitude: 1 };
  }
  return { x: mx, z: mz, magnitude: rawMag };
}

/**
 * Select the yaw reference basis used to convert local WASD input into world space.
 */
export function resolveMovementBasisYaw(
  scheme: LocomotionControlScheme,
  characterHeadingRad: number,
  cameraAzimuthRad: number,
): number {
  return scheme === 'camera-relative' ? cameraAzimuthRad : characterHeadingRad;
}

/**
 * Project local movement input into a world-space horizontal movement vector
 * using the supplied basis yaw (camera azimuth or character heading).
 */
export function resolveWorldMovementVector(
  input: MovementInputVector,
  basisYawRad: number,
  maxSpeedMps: number,
): WorldMovementVector {
  const norm = normalizeMovementInput(input);
  const safeMax = Number.isFinite(maxSpeedMps) && maxSpeedMps > 0 ? maxSpeedMps : 0;
  if (norm.magnitude <= MOVEMENT_INPUT_EPSILON || safeMax === 0) {
    return { x: 0, z: 0, dirX: 0, dirZ: 0, speedMps: 0 };
  }
  const fwd = computeHorizontalForward(basisYawRad);
  const right = computeHorizontalRight(basisYawRad);
  const wx = fwd.x * norm.z + right.x * norm.x;
  const wz = fwd.z * norm.z + right.z * norm.x;
  const wMag = Math.hypot(wx, wz);
  const dirX = wMag > 1e-8 ? wx / wMag : 0;
  const dirZ = wMag > 1e-8 ? wz / wMag : 0;
  const speedMps = norm.magnitude * safeMax;
  return {
    x: dirX * speedMps,
    z: dirZ * speedMps,
    dirX,
    dirZ,
    speedMps,
  };
}

/**
 * Advance horizontal velocity toward `(targetVx, targetVz)` with controlled
 * constant-rate acceleration / deceleration (no overshoot, never exceeds speed envelope).
 */
export function stepVelocityWithAcceleration(
  currentVx: number,
  currentVz: number,
  targetVx: number,
  targetVz: number,
  dtSec: number,
  config?: DecoupledLocomotionConfig,
): { vx: number; vz: number; speedMps: number } {
  const dt = Math.max(0, dtSec);
  const cvx = Number.isFinite(currentVx) ? currentVx : 0;
  const cvz = Number.isFinite(currentVz) ? currentVz : 0;
  const tvx = Number.isFinite(targetVx) ? targetVx : 0;
  const tvz = Number.isFinite(targetVz) ? targetVz : 0;

  if (dt <= 0) {
    return { vx: cvx, vz: cvz, speedMps: Math.hypot(cvx, cvz) };
  }

  const dx = tvx - cvx;
  const dz = tvz - cvz;
  const deltaMag = Math.hypot(dx, dz);
  if (deltaMag <= 1e-6) {
    return { vx: tvx, vz: tvz, speedMps: Math.hypot(tvx, tvz) };
  }

  const currentSpeed = Math.hypot(cvx, cvz);
  const targetSpeed = Math.hypot(tvx, tvz);
  const accel =
    config?.accelerationMps2 !== undefined && Number.isFinite(config.accelerationMps2)
      ? Math.max(0, config.accelerationMps2)
      : DEFAULT_LOCOMOTION_ACCEL_MPS2;
  const decel =
    config?.decelerationMps2 !== undefined && Number.isFinite(config.decelerationMps2)
      ? Math.max(0, config.decelerationMps2)
      : DEFAULT_LOCOMOTION_DECEL_MPS2;

  // Use deceleration rate when slowing down or reversing against current motion
  const rate = targetSpeed < currentSpeed - 1e-4 ? decel : accel;
  const maxStep = rate * dt;

  let vx: number;
  let vz: number;
  if (deltaMag <= maxStep) {
    vx = tvx;
    vz = tvz;
  } else {
    const scale = maxStep / deltaMag;
    vx = cvx + dx * scale;
    vz = cvz + dz * scale;
  }

  // Strictly enforce speed envelope so turning/reversing cannot spike above max(current, target)
  const speedCap = Math.max(currentSpeed, targetSpeed);
  const nextSpeed = Math.hypot(vx, vz);
  if (nextSpeed > speedCap && nextSpeed > 1e-8) {
    const clampScale = speedCap / nextSpeed;
    vx *= clampScale;
    vz *= clampScale;
  }

  return { vx, vz, speedMps: Math.hypot(vx, vz) };
}

/**
 * Update character heading independently of camera azimuth.
 * - `'camera-relative'`: orbiting the camera leaves heading untouched while
 *   stationary; heading aligns smoothly to world movement direction when moving.
 * - `'character-relative'`: head-locked mode where heading tracks camera azimuth.
 */
export function updateCharacterHeading(
  currentHeadingRad: number,
  worldMove: Pick<WorldMovementVector, 'dirX' | 'dirZ' | 'speedMps'>,
  controlScheme: LocomotionControlScheme,
  cameraAzimuthRad: number,
  dtSec: number,
  turnLambda = DEFAULT_CHARACTER_TURN_LAMBDA,
): number {
  const cur = normalizeAngleRad(currentHeadingRad);
  if (controlScheme === 'character-relative') {
    return normalizeAngleRad(cameraAzimuthRad);
  }
  if (worldMove.speedMps <= 0.05 || Math.hypot(worldMove.dirX, worldMove.dirZ) <= 1e-4) {
    return cur;
  }
  const desiredHeading = Math.atan2(worldMove.dirX, worldMove.dirZ);
  if (Math.abs(shortestAngleDeltaRad(cur, desiredHeading)) < 1e-4) {
    return normalizeAngleRad(desiredHeading);
  }
  return normalizeAngleRad(dampAngleRad(cur, desiredHeading, turnLambda, Math.max(0, dtSec)));
}
