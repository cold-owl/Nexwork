/**
 * NOCTURNE — Canonical Camera Orchestration & Pose Composition Core.
 *
 * Pure TypeScript (zero React / Three.js imports) separating:
 *   1. Desired camera pose (intent from mode solver, route, preset, or transition)
 *   2. Interpolated camera pose (frame-rate-independent damped base pose)
 *   3. Final rendered camera pose (base pose + pure transient arc/parallax/scroll offsets)
 *
 * Enforces one authoritative write path to Three.js camera transforms and guarantees
 * camera mode fidelity ('orbit' | 'first-person' | 'third-person') across route changes,
 * viewport resizes, room travel, district navigation, portal transitions, and transit.
 */

export type CameraModeKind = 'orbit' | 'first-person' | 'third-person';

export type CameraPoseSource =
  | 'orbit-state'
  | 'first-person-eye'
  | 'third-person-rig'
  | 'atlas-overview'
  | 'sanctuary'
  | 'split-plaza'
  | 'transit'
  | 'choreography'
  | 'atlas-trajectory'
  | 'cinematic-entry'
  | 'preset-transition'
  | 'teleport';

export type CameraTransitionOwner =
  | 'none'
  | 'transit'
  | 'cinematic-entry'
  | 'atlas-trajectory'
  | 'preset-transition'
  | 'choreography';

export interface CameraVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface CameraPose {
  position: CameraVec3;
  target: CameraVec3;
  fov: number;
  quaternion?: CameraQuat;
  source: CameraPoseSource;
}

export type CameraModeConfig =
  | {
      mode: 'orbit';
      minFloorY: number;
      defaultFov: number;
      enableParallax: boolean;
    }
  | {
      mode: 'first-person';
      eyeHeightM: number;
      defaultFov: number;
      splitShiftM: number;
    }
  | {
      mode: 'third-person';
      eyeHeightM: number;
      defaultFov: number;
      distanceM: number;
    };

export interface PlayerPoseInput {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface ThirdPersonRigPoseInput {
  camX: number;
  camY: number;
  camZ: number;
  focusX: number;
  focusY: number;
  focusZ: number;
}

export interface CameraOrchestratorState {
  mode: CameraModeKind;
  desired: CameraPose;
  interpolated: CameraPose;
  rendered: CameraPose;
  flightTotalDist: number;
  activeWriter: CameraPoseSource;
  quaternionOverride: boolean;
  lastCommittedFov: number;
}

export interface CameraRenderOffsets {
  arcOffsetY?: number;
  parallaxX?: number;
  parallaxY?: number;
  scrollOffset?: number;
  motionScale?: number;
}

export const DEFAULT_ORBIT_MIN_FLOOR_Y = 2.2;
export const DEFAULT_SPLIT_SHIFT_M = 13.2;

export function cloneVec3(v: CameraVec3): CameraVec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function clonePose(pose: CameraPose): CameraPose {
  return {
    position: cloneVec3(pose.position),
    target: cloneVec3(pose.target),
    fov: pose.fov,
    quaternion: pose.quaternion ? { ...pose.quaternion } : undefined,
    source: pose.source,
  };
}

export function vec3Distance(a: CameraVec3, b: CameraVec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Discriminated mode configuration factory.
 */
export function buildCameraModeConfig(
  mode: CameraModeKind,
  opts: {
    defaultOrbitFov?: number;
    eyeHeightM?: number;
    thirdPersonDistanceM?: number;
  } = {},
): CameraModeConfig {
  switch (mode) {
    case 'first-person':
      return {
        mode: 'first-person',
        eyeHeightM: opts.eyeHeightM ?? 1.68,
        defaultFov: 62,
        splitShiftM: DEFAULT_SPLIT_SHIFT_M,
      };
    case 'third-person':
      return {
        mode: 'third-person',
        eyeHeightM: opts.eyeHeightM ?? 1.68,
        defaultFov: 62,
        distanceM: opts.thirdPersonDistanceM ?? 4.8,
      };
    case 'orbit':
    default:
      return {
        mode: 'orbit',
        minFloorY: DEFAULT_ORBIT_MIN_FLOOR_Y,
        defaultFov: opts.defaultOrbitFov ?? 46,
        enableParallax: true,
      };
  }
}

/**
 * Single source of truth for portrait/mobile aspect FOV boost.
 */
export function computeAspectFovBoost(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 0;
  return aspect < 0.85 ? Math.min(20, (0.85 - aspect) * 42) : 0;
}

export function resolveEffectiveFov(baseFov: number, aspect: number): number {
  return baseFov + computeAspectFovBoost(aspect);
}

/**
 * Resolves exact first-person eye camera pose aligned to the player capsule.
 */
export function resolveFirstPersonEyePose(input: {
  player: PlayerPoseInput;
  eyeHeightM: number;
  splitDesktop?: boolean;
  insideDisplayRoom?: boolean;
  hudFov?: number | null;
  baseFov?: number;
  lookDistanceM?: number;
  bobOffsetM?: number;
}): CameraPose {
  const { player, eyeHeightM } = input;
  const dist = input.lookDistanceM ?? 24;
  const fx = Math.sin(player.yaw);
  const fz = Math.cos(player.yaw);
  const cosP = Math.cos(player.pitch);
  const sinP = Math.sin(player.pitch);
  const rx = -fz;
  const rz = fx;
  const applySplit = Boolean(input.splitDesktop && !input.insideDisplayRoom);
  const splitShift = applySplit ? DEFAULT_SPLIT_SHIFT_M : 0;
  const tiltY = applySplit ? 1.9 : input.insideDisplayRoom ? 0 : 2.4;
  const eyeY = player.y + eyeHeightM + (input.bobOffsetM ?? 0);

  return {
    position: { x: player.x, y: eyeY, z: player.z },
    target: {
      x: player.x + fx * cosP * dist + rx * splitShift,
      y: eyeY + sinP * dist + tiltY,
      z: player.z + fz * cosP * dist + rz * splitShift,
    },
    fov: input.hudFov ?? input.baseFov ?? 58,
    source: 'first-person-eye',
  };
}

/**
 * Resolves exact third-person trailing rig pose. Never substitutes eye height.
 */
export function resolveThirdPersonRigPose(input: {
  rig: ThirdPersonRigPoseInput;
  splitDesktop?: boolean;
  hudFov?: number | null;
}): CameraPose {
  return {
    position: {
      x: input.rig.camX,
      y: input.rig.camY,
      z: input.rig.camZ,
    },
    target: {
      x: input.rig.focusX,
      y: input.rig.focusY,
      z: input.rig.focusZ,
    },
    fov: input.hudFov ?? (input.splitDesktop ? 58 : 62),
    source: 'third-person-rig',
  };
}

/**
 * Resolves aerial orbit elevation pose above the active player position.
 */
export function resolveOrbitElevationPose(input: {
  player: Pick<PlayerPoseInput, 'x' | 'y' | 'z'>;
  defaultFov: number;
}): CameraPose {
  return {
    position: {
      x: input.player.x - 42,
      y: Math.max(38, input.player.y + 44),
      z: input.player.z - 68,
    },
    target: {
      x: input.player.x,
      y: Math.max(4, input.player.y + 6),
      z: input.player.z,
    },
    fov: input.defaultFov,
    source: 'orbit-state',
  };
}

/**
 * Canonical mode-preserving pose resolver used by route sync, camera-mode switches,
 * and post-teleport placement so third-person never collapses into first-person.
 */
export function resolveCameraPoseForMode(input: {
  mode: CameraModeKind;
  player: PlayerPoseInput;
  thirdPersonRig: ThirdPersonRigPoseInput;
  eyeHeightM: number;
  defaultOrbitFov: number;
  splitDesktop?: boolean;
  insideDisplayRoom?: boolean;
  hudFov?: number | null;
  firstPersonFov?: number;
}): CameraPose {
  if (input.mode === 'first-person') {
    return resolveFirstPersonEyePose({
      player: input.player,
      eyeHeightM: input.eyeHeightM,
      splitDesktop: input.splitDesktop,
      insideDisplayRoom: input.insideDisplayRoom,
      hudFov: input.hudFov,
      baseFov: input.firstPersonFov ?? 58,
    });
  }
  if (input.mode === 'third-person') {
    return resolveThirdPersonRigPose({
      rig: input.thirdPersonRig,
      splitDesktop: input.splitDesktop,
      hudFov: input.hudFov,
    });
  }
  return resolveOrbitElevationPose({
    player: input.player,
    defaultFov: input.defaultOrbitFov,
  });
}

/**
 * Determines the single winning transition owner for a frame.
 * Higher-priority transitions explicitly suppress lower-priority writers.
 */
export function resolveActiveCameraTransitionOwner(flags: {
  hasTransitJourney: boolean;
  hasCinematicEntry: boolean;
  hasAtlasTrajectory: boolean;
  hasPresetTransition: boolean;
  hasChoreography: boolean;
}): CameraTransitionOwner {
  if (flags.hasTransitJourney) return 'transit';
  if (flags.hasCinematicEntry) return 'cinematic-entry';
  if (flags.hasAtlasTrajectory) return 'atlas-trajectory';
  if (flags.hasPresetTransition) return 'preset-transition';
  if (flags.hasChoreography) return 'choreography';
  return 'none';
}

/**
 * Pure policy for viewport resize: updates aspect/FOV WITHOUT resetting user orbit,
 * collapsing third-person into first-person, or interrupting active camera transitions.
 */
export function resolveResizeCameraPolicy(input: {
  mode: CameraModeKind;
  transitionOwner: CameraTransitionOwner;
  inSanctuary: boolean;
  inAtlasOverview: boolean;
}): 'fov-only' | 'reframe-orbit-overview' {
  if (input.transitionOwner !== 'none') return 'fov-only';
  if (input.mode === 'first-person' || input.mode === 'third-person') return 'fov-only';
  if (input.inSanctuary) return 'fov-only';
  if (input.inAtlasOverview) return 'fov-only';
  return 'fov-only';
}

export function createCameraOrchestratorState(
  mode: CameraModeKind,
  initialPose: CameraPose,
  aspect = 16 / 9,
): CameraOrchestratorState {
  const effectiveFov = resolveEffectiveFov(initialPose.fov, aspect);
  const desired = clonePose(initialPose);
  const interpolated = clonePose(initialPose);
  const rendered: CameraPose = {
    ...clonePose(initialPose),
    fov: effectiveFov,
  };
  return {
    mode,
    desired,
    interpolated,
    rendered,
    flightTotalDist: 0,
    activeWriter: initialPose.source,
    quaternionOverride: Boolean(initialPose.quaternion),
    lastCommittedFov: effectiveFov,
  };
}

/**
 * Updates the desired pose (and optionally snaps interpolated/rendered immediately).
 * Never touches Three.js directly.
 */
export function commitDesiredPose(
  state: CameraOrchestratorState,
  pose: CameraPose,
  options?: {
    snap?: boolean;
    quaternionOverride?: boolean;
    trackFlight?: boolean;
  },
): void {
  const prevPos = state.interpolated.position;
  state.desired.position.x = pose.position.x;
  state.desired.position.y = pose.position.y;
  state.desired.position.z = pose.position.z;
  state.desired.target.x = pose.target.x;
  state.desired.target.y = pose.target.y;
  state.desired.target.z = pose.target.z;
  state.desired.fov = pose.fov;
  state.desired.source = pose.source;
  state.desired.quaternion = pose.quaternion ? { ...pose.quaternion } : undefined;
  state.activeWriter = pose.source;
  state.quaternionOverride = Boolean(options?.quaternionOverride);

  if (options?.snap) {
    state.interpolated.position.x = pose.position.x;
    state.interpolated.position.y = pose.position.y;
    state.interpolated.position.z = pose.position.z;
    state.interpolated.target.x = pose.target.x;
    state.interpolated.target.y = pose.target.y;
    state.interpolated.target.z = pose.target.z;
    state.interpolated.fov = pose.fov;
    state.interpolated.source = pose.source;
    state.interpolated.quaternion = pose.quaternion ? { ...pose.quaternion } : undefined;
    state.flightTotalDist = 0;
  } else if (options?.trackFlight) {
    state.flightTotalDist = vec3Distance(prevPos, pose.position);
  } else {
    state.flightTotalDist = 0;
  }
}

/**
 * Computes the exact final rendered camera pose from desired + interpolated + pure transient offsets.
 * Preserves mode invariants:
 *   - 'first-person': exact eye position, zero parallax/scroll/arc offsets
 *   - 'third-person': exact rig position (collision-solved), zero parallax/scroll/arc offsets
 *   - 'orbit': floor-clamped base pose + optional gentle parallax/scroll/arc offsets
 */
export function composeRenderedPose(
  state: CameraOrchestratorState,
  input: {
    aspect: number;
    idleParallaxEnabled: boolean;
    offsets?: CameraRenderOffsets;
    quaternionOverride?: boolean;
  },
): CameraPose {
  const effectiveFov = resolveEffectiveFov(state.interpolated.fov, input.aspect);
  const useQuat = Boolean(input.quaternionOverride ?? state.quaternionOverride);
  const offsets = input.offsets;
  const arcOffsetY = offsets?.arcOffsetY ?? 0;
  const motionScale = offsets?.motionScale ?? 1;
  const px = offsets?.parallaxX ?? 0;
  const py = offsets?.parallaxY ?? 0;
  const scroll = offsets?.scrollOffset ?? 0;

  let rx = state.interpolated.position.x;
  let ry = state.interpolated.position.y;
  let rz = state.interpolated.position.z;

  if (useQuat || state.mode === 'first-person' || state.mode === 'third-person') {
    // Rigged/eye/slerped cameras never absorb aerial parallax or scroll drift.
    ry = state.interpolated.position.y;
  } else if (input.idleParallaxEnabled) {
    rx += px * 0.65 * motionScale;
    ry += arcOffsetY + py * 0.35 * motionScale + scroll * 1.15 * motionScale;
  } else {
    ry += arcOffsetY;
  }

  state.rendered.position.x = rx;
  state.rendered.position.y = ry;
  state.rendered.position.z = rz;
  state.rendered.target.x = state.interpolated.target.x;
  state.rendered.target.y = state.interpolated.target.y;
  state.rendered.target.z = state.interpolated.target.z;
  state.rendered.fov = effectiveFov;
  state.rendered.source = state.activeWriter;
  state.rendered.quaternion = useQuat ? state.interpolated.quaternion : undefined;
  state.quaternionOverride = useQuat;
  state.lastCommittedFov = effectiveFov;

  return state.rendered;
}

/**
 * Pure frame-rate-independent damping step between desired and interpolated camera state.
 */
export function stepCameraOrchestrator(
  state: CameraOrchestratorState,
  input: {
    dt: number;
    reducedMotion: boolean;
    aspect: number;
    dampingOwnsPosition: boolean;
    idleParallaxEnabled: boolean;
    minOrbitFloorY?: number;
    offsets?: Omit<CameraRenderOffsets, 'arcOffsetY'>;
    quaternionOverride?: boolean;
  },
): { moving: boolean; arcOffsetY: number; fovChanged: boolean } {
  const posDist = vec3Distance(state.interpolated.position, state.desired.position);
  const tgtDist = vec3Distance(state.interpolated.target, state.desired.target);
  const moving = posDist > 0.025 || tgtDist > 0.025;
  let arcOffsetY = 0;

  if (input.dampingOwnsPosition && moving) {
    const k = input.reducedMotion ? 1 : 1 - Math.exp(-5.4 * input.dt);
    state.interpolated.position.x += (state.desired.position.x - state.interpolated.position.x) * k;
    state.interpolated.position.y += (state.desired.position.y - state.interpolated.position.y) * k;
    state.interpolated.position.z += (state.desired.position.z - state.interpolated.position.z) * k;
    state.interpolated.target.x += (state.desired.target.x - state.interpolated.target.x) * k;
    state.interpolated.target.y += (state.desired.target.y - state.interpolated.target.y) * k;
    state.interpolated.target.z += (state.desired.target.z - state.interpolated.target.z) * k;

    if (!input.reducedMotion && state.flightTotalDist > 14) {
      const rem = vec3Distance(state.interpolated.position, state.desired.position);
      const progress = Math.max(0, Math.min(1, 1 - rem / state.flightTotalDist));
      arcOffsetY = Math.sin(progress * Math.PI) * Math.min(5.5, state.flightTotalDist * 0.09);
    }
  } else if (input.dampingOwnsPosition) {
    state.interpolated.position.x = state.desired.position.x;
    state.interpolated.position.y = state.desired.position.y;
    state.interpolated.position.z = state.desired.position.z;
    state.interpolated.target.x = state.desired.target.x;
    state.interpolated.target.y = state.desired.target.y;
    state.interpolated.target.z = state.desired.target.z;
    state.flightTotalDist = 0;
  }

  if (state.mode === 'orbit') {
    const floorY = input.minOrbitFloorY ?? DEFAULT_ORBIT_MIN_FLOOR_Y;
    if (state.interpolated.position.y < floorY) {
      state.interpolated.position.y = floorY;
    }
  }

  const targetEffectiveFov = resolveEffectiveFov(state.desired.fov, input.aspect);
  const currentEffectiveFov = resolveEffectiveFov(state.interpolated.fov, input.aspect);
  const fovDiff = targetEffectiveFov - currentEffectiveFov;
  let fovChanged = false;
  if (Math.abs(fovDiff) > 0.02) {
    const fovLerp = input.reducedMotion ? 1 : Math.min(1, input.dt * 4.2);
    state.interpolated.fov += fovDiff * fovLerp;
    fovChanged = true;
  }

  composeRenderedPose(state, {
    aspect: input.aspect,
    idleParallaxEnabled: input.idleParallaxEnabled,
    offsets: {
      ...input.offsets,
      arcOffsetY,
    },
    quaternionOverride: input.quaternionOverride,
  });

  return { moving, arcOffsetY, fovChanged };
}

/**
 * Minimal duck-typed interface for applying the canonical rendered pose to a Three.js PerspectiveCamera.
 */
export interface ThreeCameraTarget {
  position: { set: (x: number, y: number, z: number) => unknown };
  quaternion: { set: (x: number, y: number, z: number, w: number) => unknown };
  lookAt: (x: number, y: number, z: number) => unknown;
  fov: number;
  aspect: number;
  updateProjectionMatrix: () => unknown;
}

/**
 * Single authoritative commit point writing the final rendered CameraPose to a Three.js camera.
 */
export function applyRenderedCameraPose(
  camera: ThreeCameraTarget,
  pose: CameraPose,
  options?: { quaternionOverride?: boolean; forceProjectionUpdate?: boolean },
): boolean {
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  const useQuat = Boolean(options?.quaternionOverride && pose.quaternion);
  if (useQuat && pose.quaternion) {
    camera.quaternion.set(
      pose.quaternion.x,
      pose.quaternion.y,
      pose.quaternion.z,
      pose.quaternion.w,
    );
  } else {
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  }

  const fovChanged = Math.abs(camera.fov - pose.fov) > 0.02;
  if (fovChanged || options?.forceProjectionUpdate) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    return true;
  }
  return false;
}
