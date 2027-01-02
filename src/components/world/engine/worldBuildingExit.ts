/**
 * Building entry/exit, camera-door collision lookup, and screen-projection
 * helpers extracted from SpatialWorldCanvas.
 *
 * Pure and allocation-free on hot animation paths.
 */
import type { ProjectedRect } from '../../../lib/portalProjection';

export interface DoorLookupState {
  id: string;
}

export interface CameraColliderLike {
  category?: string;
}

/**
 * Rebuild `doorMap` in place ONLY when the source array reference or length
 * changes, avoiding repeated allocations on every third-person camera step.
 */
export function syncDoorLookupMap<TDoor extends DoorLookupState>(
  currentSource: TDoor[] | null,
  doors: TDoor[],
  doorMap: Map<string, TDoor>,
): TDoor[] {
  if (currentSource === doors && doorMap.size === doors.length) {
    return currentSource;
  }
  doorMap.clear();
  for (let i = 0; i < doors.length; i++) {
    const door = doors[i];
    doorMap.set(door.id, door);
  }
  return doors;
}

/**
 * Curbs, railings, and water surfaces do not occlude the third-person camera.
 * Active state for all other colliders is delegated to `checkActive`.
 */
export function isColliderSolidForCamera<TCollider extends CameraColliderLike>(
  collider: TCollider,
  checkActive: (c: TCollider) => boolean,
): boolean {
  if (
    collider.category === 'curb' ||
    collider.category === 'railing' ||
    collider.category === 'water'
  ) {
    return false;
  }
  return checkActive(collider);
}

/**
 * Resolve the camera mode when exiting building choreography back to exterior roam.
 */
export function resolveBuildingExitCameraMode(
  currentMode: string,
): 'first-person' | 'third-person' {
  return currentMode === 'first-person' ? 'first-person' : 'third-person';
}

/** Reset an existing ProjectedRect in place without allocating a new object. */
export function resetProjectedRect(outRect: ProjectedRect): ProjectedRect {
  outRect.left = 0;
  outRect.top = 0;
  outRect.right = 0;
  outRect.bottom = 0;
  outRect.width = 0;
  outRect.height = 0;
  outRect.centerX = 0;
  outRect.centerY = 0;
  outRect.visibleCornerCount = 0;
  outRect.offscreen = true;
  outRect.behindCamera = false;
  outRect.clamped = false;
  outRect.valid = false;
  return outRect;
}

/**
 * Check whether a projected NDC point maps inside the allowed viewport region.
 */
export function evaluateProjectedLabelBounds(params: {
  ndcZ: number;
  screenX: number;
  screenY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  excludeTopLeftPlate?: { maxX: number; maxY: number };
}): { visible: boolean; inFront: boolean; onScreen: boolean } {
  const inFront = params.ndcZ >= -1 && params.ndcZ <= 1;
  const overlapsPlate = params.excludeTopLeftPlate
    ? params.screenX < params.excludeTopLeftPlate.maxX &&
      params.screenY < params.excludeTopLeftPlate.maxY
    : false;
  const onScreen =
    params.screenX > params.minX &&
    params.screenX < params.maxX &&
    params.screenY > params.minY &&
    params.screenY < params.maxY &&
    !overlapsPlate;
  return { visible: inFront && onScreen, inFront, onScreen };
}
