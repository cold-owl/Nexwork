/**
 * Pure environmental simulation, quality-clamping, form-mix, and WebGL recovery
 * helpers extracted from SpatialWorldCanvas.
 *
 * Zero DOM/React/WebGL globals required — safe to unit test directly in Node.
 */

export type WorldDrawDistanceTier = 'near' | 'medium' | 'far';
export type WorldCrowdDensityTier = 'off' | 'low' | 'medium' | 'high';

export type NeonSpillAnchor = readonly [x: number, y: number, z: number, distance: number];

const DRAW_DISTANCE_ORDER: Readonly<Record<WorldDrawDistanceTier, number>> = {
  near: 0,
  medium: 1,
  far: 2,
};

const CROWD_DENSITY_ORDER: Readonly<Record<WorldCrowdDensityTier, number>> = {
  off: 0,
  low: 1,
  medium: 2,
  high: 3,
};

/**
 * Compute smoothstep distance attenuation for a neon spill point light so
 * lights gracefully fade out past `distance * 2.4` without popping.
 */
export function computeNeonSpillAttenuation(
  anchor: NeonSpillAnchor,
  baseIntensity: number,
  camX: number,
  camY: number,
  camZ: number,
): number {
  if (baseIntensity <= 0) return 0;
  const [ax, ay, az, dist] = anchor;
  const d = Math.hypot(camX - ax, camY - ay, camZ - az);
  const inner = dist * 0.9;
  const outer = dist * 2.4;
  if (d <= inner) return baseIntensity;
  if (d >= outer) return 0;
  const t = (d - inner) / Math.max(1, outer - inner);
  return baseIntensity * (1 - t * t * (3 - 2 * t));
}

/** Clamp requested draw distance to the active quality profile ceiling. */
export function clampDrawDistance(
  requested: WorldDrawDistanceTier,
  maxAllowed: WorldDrawDistanceTier,
): WorldDrawDistanceTier {
  return DRAW_DISTANCE_ORDER[requested] <= DRAW_DISTANCE_ORDER[maxAllowed]
    ? requested
    : maxAllowed;
}

/** Clamp requested crowd density to the active quality profile ceiling. */
export function clampCrowdDensity(
  requested: WorldCrowdDensityTier,
  maxAllowed: WorldCrowdDensityTier,
): WorldCrowdDensityTier {
  return CROWD_DENSITY_ORDER[requested] <= CROWD_DENSITY_ORDER[maxAllowed]
    ? requested
    : maxAllowed;
}

/**
 * Compute deterministic character/vehicle blend factor [0..1] for morph
 * transitions between character form and hover-vehicle form.
 */
export function resolveWorldFormMix(params: {
  targetForm: 'character' | 'vehicle';
  transitionDirection: 'to-vehicle' | 'to-character' | null;
  progress: number;
}): { vehicleMix: number; characterMix: number } {
  const clamped = Math.max(0, Math.min(1, params.progress));
  const vehicleMix = params.transitionDirection
    ? params.transitionDirection === 'to-vehicle'
      ? clamped
      : 1 - clamped
    : params.targetForm === 'vehicle'
      ? 1
      : 0;
  return {
    vehicleMix,
    characterMix: 1 - vehicleMix,
  };
}

export interface WorldContextLossSnapshot<TProfile extends string = string> {
  profile: TProfile;
  width: number;
  height: number;
  pixelRatio: number;
  geometries: number;
  textures: number;
  programs: number;
}

export function createContextLossSnapshot<TProfile extends string = string>(params: {
  profile: TProfile;
  width: number;
  height: number;
  pixelRatio: number;
  metrics: { geometries: number; textures: number; programs: number };
}): WorldContextLossSnapshot<TProfile> {
  return {
    profile: params.profile,
    width: params.width,
    height: params.height,
    pixelRatio: params.pixelRatio,
    geometries: params.metrics.geometries,
    textures: params.metrics.textures,
    programs: params.metrics.programs,
  };
}

export const MAX_WEBGL_RESTORE_ATTEMPTS = 3;

export function shouldFallbackPermanentlyOnRestoreFailure(
  restoreFailureCount: number,
  maxAttempts = MAX_WEBGL_RESTORE_ATTEMPTS,
): boolean {
  return restoreFailureCount >= maxAttempts;
}
