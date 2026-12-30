/**
 * NOCTURNE — Centralized World Input State & Deterministic Invalidation.
 *
 * Pure TypeScript (zero DOM / Three.js / React imports) so keyboard tracking,
 * virtual joystick axes, pointer ownership, pinch gestures, pointer-lock
 * transitions, and invalidation semantics are deterministically unit-testable.
 */

export const WORLD_MOVEMENT_KEYS = new Set<string>([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'Space',
  'KeyQ',
  'KeyV',
]);

export type WorldInputInvalidationReason =
  | 'window-blur'
  | 'visibility-hidden'
  | 'pointer-cancel'
  | 'pointer-lock-exit'
  | 'pointer-lock-error'
  | 'world-suspended'
  | 'workspace-focus'
  | 'route-change'
  | 'camera-mode-change'
  | 'editable-focus'
  | 'context-lost'
  | 'portal-open'
  | 'portal-cancel'
  | 'unmount'
  | 'manual-reset';

export interface WorldInputState {
  keys: Set<string>;
  virtualMoveX: number;
  virtualMoveZ: number;
  activePointers: Set<number>;
  primaryPointerId: number | null;
  pointerDown: boolean;
  pointerMoved: number;
  pinchDist: number;
  multitouchActive?: boolean;
  pointerLocked: boolean;
  cursorTargetStrength: number;
  invalidationCount: number;
  lastInvalidationReason: WorldInputInvalidationReason | null;
  /** One-shot ability requests, set only on fresh keydown edges and consumed by physics. */
  jumpPressed: boolean;
  dashPressed: boolean;
  /** Held mobile boost input, cleared on pointer or window invalidation. */
  vehicleBoostActive: boolean;
}

export interface EffectiveMovementVector {
  moveX: number;
  moveZ: number;
  holdingRun: boolean;
  holdingSprint: boolean;
  active: boolean;
}

export interface InvalidationResult {
  hadActiveInput: boolean;
  shouldExitPointerLock: boolean;
  releasedPointerIds: number[];
}

export function createWorldInputState(): WorldInputState {
  return {
    keys: new Set<string>(),
    virtualMoveX: 0,
    virtualMoveZ: 0,
    activePointers: new Set<number>(),
    primaryPointerId: null,
    pointerDown: false,
    pointerMoved: 0,
    pinchDist: 0,
    multitouchActive: false,
    pointerLocked: false,
    cursorTargetStrength: 0,
    invalidationCount: 0,
    lastInvalidationReason: null,
    jumpPressed: false,
    dashPressed: false,
    vehicleBoostActive: false,
  };
}

export function isWorldMovementKey(code: string): boolean {
  return WORLD_MOVEMENT_KEYS.has(code);
}

/**
 * Clamp a virtual joystick axis safely to [-1, 1], treating NaN/Infinity as 0.
 */
export function sanitizeAxis(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (Math.abs(value) < 1e-4) return 0;
  return Math.max(-1, Math.min(1, value));
}

export function pressWorldKey(
  state: WorldInputState,
  code: string,
  options?: { suspended?: boolean },
): boolean {
  if (options?.suspended) return false;
  if (!isWorldMovementKey(code)) return false;
  const had = state.keys.has(code);
  state.keys.add(code);
  return !had;
}

export function releaseWorldKey(state: WorldInputState, code: string): boolean {
  return state.keys.delete(code);
}

export function setVirtualMoveAxes(
  state: WorldInputState,
  x: unknown,
  z: unknown,
  options?: { suspended?: boolean },
): boolean {
  const nextX = options?.suspended ? 0 : sanitizeAxis(x);
  const nextZ = options?.suspended ? 0 : sanitizeAxis(z);
  const changed = state.virtualMoveX !== nextX || state.virtualMoveZ !== nextZ;
  state.virtualMoveX = nextX;
  state.virtualMoveZ = nextZ;
  return changed;
}

export function beginWorldPointer(
  state: WorldInputState,
  pointerId: number,
  options?: { suspended?: boolean },
): { accepted: boolean; isPrimary: boolean; cancelledPrimary: boolean } {
  if (options?.suspended) {
    return { accepted: false, isPrimary: false, cancelledPrimary: false };
  }
  state.activePointers.add(pointerId);
  if (state.activePointers.size > 1) {
    const cancelledPrimary = state.pointerDown;
    state.pointerDown = false;
    state.primaryPointerId = null;
    state.multitouchActive = true;
    return { accepted: true, isPrimary: false, cancelledPrimary };
  }
  state.primaryPointerId = pointerId;
  state.pointerDown = true;
  state.pointerMoved = 0;
  return { accepted: true, isPrimary: true, cancelledPrimary: false };
}

export function endWorldPointer(
  state: WorldInputState,
  pointerId: number,
  clickThresholdPx = 6,
): { wasSingleClick: boolean; remainingPointers: number } {
  const isTracked = state.activePointers.has(pointerId);
  const wasSingleClick =
    isTracked &&
    state.pointerDown &&
    !state.multitouchActive &&
    state.activePointers.size === 1 &&
    state.primaryPointerId === pointerId &&
    state.pointerMoved < clickThresholdPx;

  state.activePointers.delete(pointerId);
  if (state.primaryPointerId === pointerId || state.activePointers.size === 0) {
    state.pointerDown = false;
    state.primaryPointerId = null;
    state.pointerMoved = 0;
  }
  if (state.activePointers.size < 2) {
    state.pinchDist = 0;
  }
  if (state.activePointers.size === 0) {
    state.multitouchActive = false;
  }
  return { wasSingleClick, remainingPointers: state.activePointers.size };
}

export function cancelWorldPointer(
  state: WorldInputState,
  pointerId?: number,
): { clearedAll: boolean; remainingPointers: number } {
  if (typeof pointerId === 'number') {
    state.activePointers.delete(pointerId);
    if (state.primaryPointerId === pointerId) {
      state.pointerDown = false;
      state.primaryPointerId = null;
      state.pointerMoved = 0;
    }
  } else {
    state.activePointers.clear();
    state.pointerDown = false;
    state.primaryPointerId = null;
    state.pointerMoved = 0;
  }
  if (state.activePointers.size === 0) {
    state.pointerDown = false;
    state.primaryPointerId = null;
    state.pointerMoved = 0;
    state.pinchDist = 0;
    state.multitouchActive = false;
    state.cursorTargetStrength = 0;
    return { clearedAll: true, remainingPointers: 0 };
  }
  if (state.activePointers.size < 2) {
    state.pinchDist = 0;
  }
  return { clearedAll: false, remainingPointers: state.activePointers.size };
}

export function shouldExitPointerLockForReason(
  reason: WorldInputInvalidationReason,
): boolean {
  switch (reason) {
    case 'window-blur':
    case 'visibility-hidden':
    case 'world-suspended':
    case 'workspace-focus':
    case 'route-change':
    case 'camera-mode-change':
    case 'editable-focus':
    case 'context-lost':
    case 'portal-open':
    case 'portal-cancel':
    case 'unmount':
    case 'manual-reset':
    case 'pointer-lock-error':
      return true;
    case 'pointer-cancel':
    case 'pointer-lock-exit':
      return false;
  }
}

export function hasActiveWorldInput(state: WorldInputState): boolean {
  return (
    state.keys.size > 0 ||
    state.virtualMoveX !== 0 ||
    state.virtualMoveZ !== 0 ||
    state.activePointers.size > 0 ||
    state.pointerDown ||
    state.pinchDist !== 0 ||
    state.cursorTargetStrength !== 0 ||
    state.jumpPressed ||
    state.dashPressed ||
    state.vehicleBoostActive
  );
}

/**
 * Deterministically clear all held keys, synthetic joystick axes, pointer drags,
 * pinch state, and cursor hover strength. Optionally signals pointer-lock teardown.
 */
export function invalidateWorldInput(
  state: WorldInputState,
  reason: WorldInputInvalidationReason,
  options?: { preservePointerLock?: boolean },
): InvalidationResult {
  const releasedPointerIds = Array.from(state.activePointers);
  const hadActiveInput = hasActiveWorldInput(state) || state.pointerLocked;
  const shouldExitPointerLock =
    !options?.preservePointerLock && shouldExitPointerLockForReason(reason);

  state.keys.clear();
  state.virtualMoveX = 0;
  state.virtualMoveZ = 0;
  state.activePointers.clear();
  state.primaryPointerId = null;
  state.pointerDown = false;
  state.pointerMoved = 0;
  state.pinchDist = 0;
  state.multitouchActive = false;
  state.cursorTargetStrength = 0;
  state.jumpPressed = false;
  state.dashPressed = false;
  state.vehicleBoostActive = false;
  if (shouldExitPointerLock || reason === 'pointer-lock-exit' || reason === 'pointer-lock-error') {
    state.pointerLocked = false;
  }
  state.invalidationCount += 1;
  state.lastInvalidationReason = reason;

  return {
    hadActiveInput,
    shouldExitPointerLock,
    releasedPointerIds,
  };
}

export function getEffectiveMovementVector(
  state: WorldInputState,
  options?: { suspended?: boolean },
): EffectiveMovementVector {
  if (options?.suspended) {
    return {
      moveX: 0,
      moveZ: 0,
      holdingRun: false,
      holdingSprint: false,
      active: false,
    };
  }
  let moveX = state.virtualMoveX;
  let moveZ = state.virtualMoveZ;
  if (state.keys.has('KeyW') || state.keys.has('ArrowUp')) moveZ += 1;
  if (state.keys.has('KeyS') || state.keys.has('ArrowDown')) moveZ -= 1;
  if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) moveX -= 1;
  if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) moveX += 1;
  moveX = Math.max(-1, Math.min(1, moveX));
  moveZ = Math.max(-1, Math.min(1, moveZ));
  const holdingRun = state.keys.has('ShiftLeft') || state.keys.has('ShiftRight');
  const holdingSprint = state.keys.has('ControlLeft') || state.keys.has('ControlRight');
  return {
    moveX,
    moveZ,
    holdingRun,
    holdingSprint,
    active: Math.hypot(moveX, moveZ) > 0.01,
  };
}

export function isEditableElementTarget(
  target: { tagName?: string; isContentEditable?: boolean } | null | undefined,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function isCameraModeTransitionInvalidating(
  prevMode: string,
  nextMode: string,
): boolean {
  return prevMode !== nextMode;
}

/**
 * Pure virtual joystick axis mapper shared by overlay controls & tests.
 */
export function computeVirtualJoystickVector(
  clientX: number,
  clientY: number,
  centerX: number,
  centerY: number,
  maxRadiusPx = 34,
): { px: number; py: number; x: number; z: number } {
  const safeMax = Math.max(1, maxRadiusPx);
  const rawX = clientX - centerX;
  const rawY = clientY - centerY;
  const mag = Math.hypot(rawX, rawY);
  const clamped = Math.min(safeMax, mag);
  const nx = mag > 0.001 ? rawX / mag : 0;
  const ny = mag > 0.001 ? rawY / mag : 0;
  return {
    px: nx * clamped,
    py: ny * clamped,
    x: sanitizeAxis((nx * clamped) / safeMax),
    z: sanitizeAxis(-(ny * clamped) / safeMax),
  };
}
