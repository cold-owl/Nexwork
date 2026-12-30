/**
 * Draftwork World — Pure World Availability Policy Resolver.
 *
 * Pure deterministic TypeScript module (zero React / Three.js / DOM hard imports).
 * Decides ONLY whether the interactive 3D World environment is eligible to launch
 * in the current viewport & input environment.
 *
 * Design rules:
 *   - Reuses `AdaptiveViewportMetrics` and `ADAPTIVE_BREAKPOINTS` from `./adaptiveWorkspace`.
 *   - Evaluates available viewport width/height, primary pointer capability, and desktop
 *     interaction capability (fine pointer, hover support, or keyboard/desktop input).
 *   - Never relies exclusively on user-agent sniffing.
 *   - Never blocks low-end PCs for low RAM, few CPU cores, or integrated/software GPUs.
 *   - Keeps graphics quality (`spatialEngine.ts` / `nocturneMasterplan.ts`) strictly separate
 *     from World eligibility.
 */

import {
  ADAPTIVE_BREAKPOINTS,
  type AdaptiveViewportMetrics,
} from './adaptiveWorkspace';

export type PrimaryPointerCapability = 'fine' | 'coarse' | 'none' | 'unknown';

export type WorldRenderMode = 'full-3d' | 'adaptive-3d' | 'lite-2d';

export type WorldDeviceClass = 'desktop' | 'tablet' | 'mobile';

export type WorldAvailabilityReason =
  | 'eligible-desktop'
  | 'eligible-hybrid-desktop'
  | 'eligible-desktop-viewport'
  | 'eligible-adaptive-tablet'
  | 'phone-viewport'
  | 'touch-only-compact'
  | 'no-desktop-interaction';

export interface WorldPointerCapabilities {
  /** Primary pointer precision from `(pointer: fine)` / `(pointer: coarse)` / `(pointer: none)`. */
  primary: PrimaryPointerCapability;
  /** True if any connected pointing device supports fine precision (`(any-pointer: fine)`). */
  anyFinePointer?: boolean;
  /** True if any connected pointing device supports hover (`(any-hover: hover)`). */
  anyHover?: boolean;
  /** True if primary pointer supports hover (`(hover: hover)`). */
  primaryHover?: boolean;
}

export interface WorldDesktopInteractionCapabilities {
  /** True when a hardware keyboard or desktop-class navigation device is available/indicated. */
  hasKeyboard?: boolean;
  /** True when the environment supports Pointer Lock API (desktop browser signal, not required alone). */
  supportsPointerLock?: boolean;
}

export interface WorldAvailabilityPolicyInput {
  /** Reused viewport metrics from `useAdaptiveViewport()` / `createViewportMetrics()`. */
  viewport: Pick<AdaptiveViewportMetrics, 'width' | 'height' | 'coarsePointer'>;
  /** Optional refined pointer capability signals beyond single `coarsePointer`. */
  pointer?: WorldPointerCapabilities;
  /** Optional desktop interaction capability signals. */
  desktopInteraction?: WorldDesktopInteractionCapabilities;
}

export interface WorldAvailabilityDecision {
  /** Mirrors `full3DEligible` so Three.js / WebGL probing stays strictly off on phones. */
  eligible: boolean;
  /** Axis A: Whether the WebGL 3D World renderer (full or adaptive) is eligible to mount. */
  full3DEligible: boolean;
  /** Axis B: Whether the lightweight physical World (SpatialLiteWorldMap + room navigation) is eligible. */
  liteWorldEligible: true;
  /** Axis B alias: Whether physical World navigation (explore, rooms, portal return, history) is active. */
  physicalWorldEligible: true;
  /** Axis C: Whether Draftwork Work application routes are available. */
  workAvailable: true;
  /** Resolved World renderer tier for the current viewport and input environment. */
  worldMode: WorldRenderMode;
  /** Classified device form factor based purely on viewport & input signals. */
  deviceClass: WorldDeviceClass;
  reason: WorldAvailabilityReason;
  /** Normalized view of the signals that produced this decision (useful for diagnostics/tests). */
  signals: {
    widthPx: number;
    heightPx: number;
    isPhoneViewport: boolean;
    isDesktopWidth: boolean;
    isShortViewport: boolean;
    primaryPointer: PrimaryPointerCapability;
    hasFineOrHoverPointer: boolean;
    hasDesktopInteraction: boolean;
  };
  /** User-facing plain-language explanation when full 3D is unavailable (null when full 3D eligible). */
  message: string | null;
}

export const WORLD_AVAILABILITY_THRESHOLDS = {
  /** Matches `ADAPTIVE_BREAKPOINTS.mobileMaxWidth` (<= 639px is phone-sized). */
  phoneMaxWidthPx: ADAPTIVE_BREAKPOINTS.mobileMaxWidth,
  /** Matches `ADAPTIVE_BREAKPOINTS.tabletMaxWidth` (>= 1024px is desktop-sized). */
  desktopMinWidthPx: ADAPTIVE_BREAKPOINTS.tabletMaxWidth + 1,
  /** Matches `ADAPTIVE_BREAKPOINTS.shortViewportMaxHeight` (<= 559px is short landscape). */
  shortViewportMaxHeightPx: ADAPTIVE_BREAKPOINTS.shortViewportMaxHeight,
} as const;

function normalizeDimension(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

function normalizePrimaryPointer(
  viewportCoarse: boolean,
  pointer?: WorldPointerCapabilities,
): PrimaryPointerCapability {
  if (pointer?.primary) return pointer.primary;
  return viewportCoarse ? 'coarse' : 'fine';
}

/**
 * Pure resolver separating:
 *   A. Full/adaptive 3D renderer eligibility (`full3DEligible`, mirrored by `eligible`).
 *   B. Lightweight physical World eligibility (`liteWorldEligible` / `physicalWorldEligible`, always true).
 *   C. Work application availability (`workAvailable`, always true).
 *
 * Intentionally excludes hardware performance signals (RAM, CPU cores, GPU class,
 * software WebGL) so low-end PCs remain eligible and quality scaling stays independent.
 */
export function resolveWorldAvailability(
  input: WorldAvailabilityPolicyInput,
): WorldAvailabilityDecision {
  const widthPx = normalizeDimension(input.viewport.width, 1440);
  const heightPx = normalizeDimension(input.viewport.height, 900);

  const isPhoneViewport = widthPx <= WORLD_AVAILABILITY_THRESHOLDS.phoneMaxWidthPx;
  const isDesktopWidth = widthPx >= WORLD_AVAILABILITY_THRESHOLDS.desktopMinWidthPx;
  const isShortViewport = heightPx <= WORLD_AVAILABILITY_THRESHOLDS.shortViewportMaxHeightPx;

  const primaryPointer = normalizePrimaryPointer(input.viewport.coarsePointer, input.pointer);
  const anyFinePointer = Boolean(input.pointer?.anyFinePointer);
  const anyHover = Boolean(input.pointer?.anyHover);
  const primaryHover = Boolean(input.pointer?.primaryHover);
  const hasFineOrHoverPointer =
    primaryPointer === 'fine' || anyFinePointer || anyHover || primaryHover;

  const hasKeyboard = input.desktopInteraction?.hasKeyboard;
  const supportsPointerLock = Boolean(input.desktopInteraction?.supportsPointerLock);
  const hasDesktopInteraction =
    hasFineOrHoverPointer || hasKeyboard === true || (supportsPointerLock && primaryPointer !== 'coarse');

  const signals: WorldAvailabilityDecision['signals'] = {
    widthPx,
    heightPx,
    isPhoneViewport,
    isDesktopWidth,
    isShortViewport,
    primaryPointer,
    hasFineOrHoverPointer,
    hasDesktopInteraction,
  };

  // 1. Phone-sized viewports use the lightweight 2D physical World (no heavy WebGL/Three.js renderer).
  if (isPhoneViewport) {
    return {
      eligible: false,
      full3DEligible: false,
      liteWorldEligible: true,
      physicalWorldEligible: true,
      workAvailable: true,
      worldMode: 'lite-2d',
      deviceClass: 'mobile',
      reason: 'phone-viewport',
      signals,
      message: 'Lightweight interactive World map active on mobile. Full 3D requires a tablet or desktop screen.',
    };
  }

  // 2. Desktop-width environments (>= 1024px) receive the full interactive 3D World.
  if (isDesktopWidth) {
    if (primaryPointer === 'fine') {
      return {
        eligible: true,
        full3DEligible: true,
        liteWorldEligible: true,
        physicalWorldEligible: true,
        workAvailable: true,
        worldMode: 'full-3d',
        deviceClass: 'desktop',
        reason: 'eligible-desktop',
        signals,
        message: null,
      };
    }
    if (hasDesktopInteraction) {
      // Covers touchscreen laptops & 2-in-1s whose browser reports a coarse primary pointer.
      return {
        eligible: true,
        full3DEligible: true,
        liteWorldEligible: true,
        physicalWorldEligible: true,
        workAvailable: true,
        worldMode: 'full-3d',
        deviceClass: 'desktop',
        reason: 'eligible-hybrid-desktop',
        signals,
        message: null,
      };
    }
    return {
      eligible: true,
      full3DEligible: true,
      liteWorldEligible: true,
      physicalWorldEligible: true,
      workAvailable: true,
      worldMode: 'full-3d',
      deviceClass: 'desktop',
      reason: 'eligible-desktop-viewport',
      signals,
      message: null,
    };
  }

  // 3. Intermediate widths (640px–1023px):
  //    Short touch-only landscape viewports (phones rotated horizontally) use lite 2D World.
  if (isShortViewport && !hasFineOrHoverPointer && hasKeyboard !== true) {
    return {
      eligible: false,
      full3DEligible: false,
      liteWorldEligible: true,
      physicalWorldEligible: true,
      workAvailable: true,
      worldMode: 'lite-2d',
      deviceClass: 'mobile',
      reason: 'touch-only-compact',
      signals,
      message: 'Lightweight interactive World map active on compact landscape screens. Full 3D needs a taller viewport or desktop input.',
    };
  }

  //    Non-short tablets & resized desktop windows receive adaptive 3D quality with larger touch controls.
  if (hasDesktopInteraction) {
    return {
      eligible: true,
      full3DEligible: true,
      liteWorldEligible: true,
      physicalWorldEligible: true,
      workAvailable: true,
      worldMode: 'adaptive-3d',
      deviceClass: 'tablet',
      reason: primaryPointer === 'fine' ? 'eligible-desktop' : 'eligible-hybrid-desktop',
      signals,
      message: null,
    };
  }

  return {
    eligible: true,
    full3DEligible: true,
    liteWorldEligible: true,
    physicalWorldEligible: true,
    workAvailable: true,
    worldMode: 'adaptive-3d',
    deviceClass: 'tablet',
    reason: 'eligible-adaptive-tablet',
    signals,
    message: null,
  };
}

/**
 * Convenience reader for browser capability media queries (no user-agent sniffing).
 * Safe to call in SSR/Node where `window` is undefined.
 */
export function probeWorldInteractionSignals(): {
  pointer: WorldPointerCapabilities;
  desktopInteraction: WorldDesktopInteractionCapabilities;
} {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      pointer: { primary: 'unknown', anyFinePointer: false, anyHover: false, primaryHover: false },
      desktopInteraction: { supportsPointerLock: false },
    };
  }

  const mm = (query: string) => Boolean(window.matchMedia?.(query).matches);
  const primaryFine = mm('(pointer: fine)');
  const primaryCoarse = mm('(pointer: coarse)');
  const primaryNone = mm('(pointer: none)');
  const primary: PrimaryPointerCapability = primaryFine
    ? 'fine'
    : primaryCoarse
      ? 'coarse'
      : primaryNone
        ? 'none'
        : 'unknown';

  const supportsPointerLock =
    typeof document.documentElement?.requestPointerLock === 'function' ||
    typeof document.body?.requestPointerLock === 'function';

  return {
    pointer: {
      primary,
      anyFinePointer: mm('(any-pointer: fine)'),
      anyHover: mm('(any-hover: hover)'),
      primaryHover: mm('(hover: hover)'),
    },
    desktopInteraction: {
      supportsPointerLock,
    },
  };
}
