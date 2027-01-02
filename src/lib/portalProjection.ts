/**
 * NOCTURNE / NEXWORK — Screen-Space Display Projection Math (Diegetic Workspace Phase 2).
 *
 * Pure deterministic TypeScript module (zero React / DOM / Three.js imports).
 * Projects a physical 3D display's corners into finite, viewport-clamped CSS pixel bounds
 * using column-major 4×4 view-projection matrices (matching Three.js `Matrix4.elements`).
 * Designed for zero per-frame allocations via caller-provided `out` buffers.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface ViewportBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ProjectedRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  centerX: number;
  centerY: number;
  visibleCornerCount: number;
  offscreen: boolean;
  behindCamera: boolean;
  clamped: boolean;
  valid: boolean;
}

export type ColumnMajorMat4 = ArrayLike<number>;

export function createEmptyProjectedRect(): ProjectedRect {
  return {
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    right: 0,
    bottom: 0,
    centerX: 0,
    centerY: 0,
    visibleCornerCount: 0,
    offscreen: true,
    behindCamera: false,
    clamped: false,
    valid: false,
  };
}

function finalizeRect(
  left: number,
  top: number,
  right: number,
  bottom: number,
  visibleCornerCount: number,
  offscreen: boolean,
  behindCamera: boolean,
  clamped: boolean,
  valid: boolean,
  out: ProjectedRect,
): ProjectedRect {
  const safeLeft = Number.isFinite(left) ? left : 0;
  const safeTop = Number.isFinite(top) ? top : 0;
  const safeRight = Number.isFinite(right) ? Math.max(safeLeft, right) : safeLeft;
  const safeBottom = Number.isFinite(bottom) ? Math.max(safeTop, bottom) : safeTop;
  const width = Math.max(0, safeRight - safeLeft);
  const height = Math.max(0, safeBottom - safeTop);
  out.left = safeLeft;
  out.top = safeTop;
  out.right = safeRight;
  out.bottom = safeBottom;
  out.width = width;
  out.height = height;
  out.centerX = safeLeft + width * 0.5;
  out.centerY = safeTop + height * 0.5;
  out.visibleCornerCount = visibleCornerCount;
  out.offscreen = offscreen;
  out.behindCamera = behindCamera;
  out.clamped = clamped;
  out.valid = valid && width > 0 && height > 0;
  return out;
}

/** Transform a 3D point by a column-major 4×4 matrix without allocating. */
export function transformPointMat4(pt: Vec3Like, m: ColumnMajorMat4, out: Vec3Like): Vec3Like {
  const x = pt.x;
  const y = pt.y;
  const z = pt.z;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  const invW = Math.abs(w) > 1e-6 ? 1 / w : 1;
  out.x = (m[0] * x + m[4] * y + m[8] * z + m[12]) * invW;
  out.y = (m[1] * x + m[5] * y + m[9] * z + m[13]) * invW;
  out.z = (m[2] * x + m[6] * y + m[10] * z + m[14]) * invW;
  return out;
}

/** Populate the 4 local front-face corners of a unit box `[-0.5..0.5]` at `localZ`. */
export function fillUnitFaceCorners(out: [Vec3Like, Vec3Like, Vec3Like, Vec3Like], localZ = 0.5): void {
  out[0].x = -0.5; out[0].y = -0.5; out[0].z = localZ;
  out[1].x = 0.5;  out[1].y = -0.5; out[1].z = localZ;
  out[2].x = 0.5;  out[2].y = 0.5;  out[2].z = localZ;
  out[3].x = -0.5; out[3].y = 0.5;  out[3].z = localZ;
}

/** Safe fallback rectangle centered inside the viewport (used when anchor is behind camera or WebGL unavailable). */
export function computeFallbackPortalRect(
  viewport: ViewportBounds,
  out: ProjectedRect = createEmptyProjectedRect(),
): ProjectedRect {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const w = Math.min(vw * 0.42, 420);
  const h = Math.min(vh * 0.34, 260);
  const left = viewport.left + (vw - w) * 0.5;
  const top = viewport.top + (vh - h) * 0.5;
  return finalizeRect(left, top, left + w, top + h, 0, true, false, false, true, out);
}

/** Clamp a rectangle strictly inside the provided viewport bounds. */
export function clampRectToViewport(
  rect: ProjectedRect,
  viewport: ViewportBounds,
  out: ProjectedRect = createEmptyProjectedRect(),
): ProjectedRect {
  const vLeft = viewport.left;
  const vTop = viewport.top;
  const vRight = viewport.left + Math.max(1, viewport.width);
  const vBottom = viewport.top + Math.max(1, viewport.height);
  const left = Math.max(vLeft, Math.min(vRight, rect.left));
  const top = Math.max(vTop, Math.min(vBottom, rect.top));
  const right = Math.max(vLeft, Math.min(vRight, rect.right));
  const bottom = Math.max(vTop, Math.min(vBottom, rect.bottom));
  const clamped =
    left !== rect.left || top !== rect.top || right !== rect.right || bottom !== rect.bottom;
  return finalizeRect(
    left,
    top,
    right,
    bottom,
    rect.visibleCornerCount,
    rect.offscreen || right - left < 1 || bottom - top < 1,
    rect.behindCamera,
    rect.clamped || clamped,
    right - left >= 1 && bottom - top >= 1,
    out,
  );
}

/**
 * Projects an array of 3D world-space corner points (e.g. physical display face or AABB corners)
 * through a column-major view-projection matrix into CSS pixel bounds.
 *
 * Handles behind-camera (`w <= 0`), partially off-screen, and fully off-screen anchors cleanly
 * without emitting NaN, Infinity, or inverted CSS widths/heights.
 */
export function projectWorldCornersToScreenRect(
  corners: ReadonlyArray<Vec3Like>,
  viewProjMatrix: ColumnMajorMat4,
  viewport: ViewportBounds,
  options: { clampToViewport?: boolean } = {},
  out: ProjectedRect = createEmptyProjectedRect(),
): ProjectedRect {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const vLeft = viewport.left;
  const vTop = viewport.top;
  const vRight = vLeft + vw;
  const vBottom = vTop + vh;

  if (corners.length === 0) {
    return finalizeRect(vLeft, vTop, vLeft, vTop, 0, true, false, false, false, out);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let frontCount = 0;
  let inViewCount = 0;
  let behindCount = 0;
  let clamped = false;

  const m = viewProjMatrix;
  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    const clipX = m[0] * c.x + m[4] * c.y + m[8] * c.z + m[12];
    const clipY = m[1] * c.x + m[5] * c.y + m[9] * c.z + m[13];
    const clipW = m[3] * c.x + m[7] * c.y + m[11] * c.z + m[15];

    if (!Number.isFinite(clipX) || !Number.isFinite(clipY) || !Number.isFinite(clipW)) {
      continue;
    }

    if (clipW <= 1e-4) {
      behindCount++;
      // Skip corners behind the camera plane so we never invert screen projections
      continue;
    }

    frontCount++;
    const ndcX = clipX / clipW;
    const ndcY = clipY / clipW;
    if (ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1) {
      inViewCount++;
    }

    const sx = vLeft + (ndcX * 0.5 + 0.5) * vw;
    const sy = vTop + (-ndcY * 0.5 + 0.5) * vh;

    if (sx < minX) minX = sx;
    if (sy < minY) minY = sy;
    if (sx > maxX) maxX = sx;
    if (sy > maxY) maxY = sy;
  }

  if (frontCount === 0) {
    return finalizeRect(vLeft, vTop, vLeft, vTop, 0, true, behindCount > 0, false, false, out);
  }

  const fullyOutside =
    maxX <= vLeft || minX >= vRight || maxY <= vTop || minY >= vBottom;

  if (options.clampToViewport !== false) {
    const cMinX = Math.max(vLeft, Math.min(vRight, minX));
    const cMinY = Math.max(vTop, Math.min(vBottom, minY));
    const cMaxX = Math.max(vLeft, Math.min(vRight, maxX));
    const cMaxY = Math.max(vTop, Math.min(vBottom, maxY));
    clamped =
      cMinX !== minX || cMinY !== minY || cMaxX !== maxX || cMaxY !== maxY;
    return finalizeRect(
      cMinX,
      cMinY,
      cMaxX,
      cMaxY,
      inViewCount,
      fullyOutside || cMaxX - cMinX < 1 || cMaxY - cMinY < 1,
      behindCount > 0 && frontCount < corners.length,
      clamped,
      !fullyOutside && cMaxX - cMinX >= 1 && cMaxY - cMinY >= 1,
      out,
    );
  }

  return finalizeRect(
    minX,
    minY,
    maxX,
    maxY,
    inViewCount,
    fullyOutside,
    behindCount > 0 && frontCount < corners.length,
    false,
    maxX - minX >= 1 && maxY - minY >= 1,
    out,
  );
}

/** Smoothly interpolate between two screen-space rects with finite positive bounds. */
export function interpolatePortalRect(
  from: ProjectedRect,
  to: ViewportBounds,
  easedProgress: number,
  out: ProjectedRect = createEmptyProjectedRect(),
): ProjectedRect {
  const t = Math.max(0, Math.min(1, Number.isFinite(easedProgress) ? easedProgress : 0));
  const left = from.left + (to.left - from.left) * t;
  const top = from.top + (to.top - from.top) * t;
  const right = from.right + (to.left + to.width - from.right) * t;
  const bottom = from.bottom + (to.top + to.height - from.bottom) * t;
  return finalizeRect(left, top, right, bottom, from.visibleCornerCount, false, false, false, true, out);
}

/** Cubic architectural ease matching `nocturneCameraPresets`. */
export function easePortalExpansion(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export type PortalVisualPhase =
  | 'idle'
  | 'preparing'
  | 'approaching'
  | 'expanding'
  | 'open'
  | 'collapsing'
  | 'returning'
  | 'cancelled';

export interface PortalVisualMetrics {
  panelOpacity: number;
  veilOpacity: number;
  expandT: number;
  shrinkT: number;
}

/**
 * Computes continuous, step-free opacity & veil metrics for `PortalTransitionLayer`.
 * Guarantees smooth handoffs across:
 *   preparing (0.16) -> approaching (0.16..0.60) -> expanding (0.60..1.0 -> fade to 0)
 *   collapsing (0 -> 0.96 continuously, no drop at 0.15) -> returning (0.48 -> 0).
 */
export function computePortalVisualMetrics(params: {
  state: PortalVisualPhase;
  progress: number;
  reducedMotion: boolean;
  routeReady: boolean;
}): PortalVisualMetrics {
  const p = Math.max(0, Math.min(1, Number.isFinite(params.progress) ? params.progress : 0));

  if (params.state === 'idle' || params.state === 'open' || params.state === 'cancelled') {
    return { panelOpacity: 0, veilOpacity: 0, expandT: 0, shrinkT: 0 };
  }

  if (params.reducedMotion) {
    const fade = params.state === 'expanding' ? Math.sin(p * Math.PI) : 0.85;
    return {
      panelOpacity: Math.max(0, Math.min(1, fade)),
      veilOpacity: Math.max(0, Math.min(1, fade * 0.45)),
      expandT: 1,
      shrinkT: 0,
    };
  }

  if (params.state === 'preparing') {
    return { panelOpacity: 0.16, veilOpacity: 0, expandT: 0, shrinkT: 0 };
  }

  if (params.state === 'approaching') {
    return {
      panelOpacity: 0.16 + p * 0.44,
      veilOpacity: p * 0.22,
      expandT: 0,
      shrinkT: 0,
    };
  }

  if (params.state === 'expanding') {
    const expandT = Math.min(1, p / 0.72);
    const fadeOut = params.routeReady
      ? p >= 1
        ? 0
        : p > 0.78
          ? Math.max(0, 1 - (p - 0.78) / 0.22)
          : 1
      : 1;
    return {
      panelOpacity: Math.max(0, (0.6 + expandT * 0.4) * fadeOut),
      veilOpacity: Math.max(0, (0.22 + expandT * 0.63) * fadeOut),
      expandT,
      shrinkT: 0,
    };
  }

  if (params.state === 'collapsing') {
    const shrinkT = easePortalExpansion(Math.max(0, Math.min(1, 1 - p)));
    // Continuous ramp up to 0.96 with zero discontinuity at p = 0.15
    const ramp = p >= 0.15 ? 0.96 : (p / 0.15) * 0.96;
    return {
      panelOpacity: Math.max(0, ramp),
      veilOpacity: Math.max(0, p * 0.45),
      expandT: 0,
      shrinkT,
    };
  }

  // returning
  return {
    panelOpacity: Math.max(0, (1 - p) * 0.48),
    veilOpacity: 0,
    expandT: 0,
    shrinkT: 0,
  };
}

