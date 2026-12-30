/**
 * NOCTURNE — Deterministic Global Input & Escape Arbitration.
 *
 * Pure TypeScript core (zero React / Three.js imports) establishing:
 *   1. A single authoritative Escape action-resolution pipeline with explicit priority tiers.
 *   2. Strict guarantee that one physical Escape key press produces at most one claimed action.
 *   3. Preservation of browser-native behavior for editable controls and accessibility widgets.
 *   4. Clean separation between primary-pointer selection, secondary/middle mouse buttons,
 *      camera dragging, pointer-lock look, and multitouch gestures.
 */

export type EscapePriority =
  | 'modal-dialog'
  | 'command-palette'
  | 'hud-control'
  | 'portal-transition'
  | 'camera-transition'
  | 'workspace-panel'
  | 'interior-navigation'
  | 'building-navigation'
  | 'world-exit';

/**
 * Higher numeric value wins when multiple Escape handlers are active simultaneously.
 */
export const ESCAPE_PRIORITY_ORDER: readonly EscapePriority[] = [
  'modal-dialog',
  'command-palette',
  'hud-control',
  'portal-transition',
  'camera-transition',
  'workspace-panel',
  'interior-navigation',
  'building-navigation',
  'world-exit',
] as const;

export const ESCAPE_PRIORITY_RANK: Record<EscapePriority, number> = {
  'modal-dialog': 100,
  'command-palette': 90,
  'hud-control': 80,
  'portal-transition': 70,
  'camera-transition': 60,
  'workspace-panel': 50,
  'interior-navigation': 40,
  'building-navigation': 30,
  'world-exit': 20,
};

export interface EscapeEventSnapshot {
  key: string;
  code?: string;
  repeat?: boolean;
  defaultPrevented?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isEditable?: boolean;
  hasExpandedControl?: boolean;
  hasExternalDialog?: boolean;
}

export interface EscapeHandlerDescriptor {
  id: string;
  priority: EscapePriority;
  /**
   * Set true only for self-contained overlays/dialogs/palettes whose own input field
   * is inside the overlay and should still close when Escape is pressed.
   */
  allowInEditable?: boolean;
  /**
   * Set true if the handler should still run when modifier keys are held.
   */
  allowWithModifiers?: boolean;
  /**
   * Set true if the handler itself represents an external/native modal dialog.
   */
  isModalDialog?: boolean;
  /**
   * Return true when this handler claimed the Escape action and performed an effect.
   * Return false to yield cleanly to the next eligible handler without consuming the event.
   */
  handle: (ctx: EscapeEventSnapshot) => boolean;
}

export interface EscapeDispatchResult {
  claimed: boolean;
  handlerId: string | null;
  priority: EscapePriority | null;
  shouldPreventDefault: boolean;
  shouldStopPropagation: boolean;
  ignoredReason:
    | null
    | 'not-escape'
    | 'default-prevented'
    | 'repeat'
    | 'modifiers'
    | 'unclaimed';
}

interface RegisteredEntry extends EscapeHandlerDescriptor {
  seq: number;
}

export interface TargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

/**
 * Checks whether a DOM-like event target is an editable field where native Escape
 * behavior (clearing/canceling input, closing native select popups) should be preserved.
 */
export function isEditableEscapeTarget(target: TargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Checks whether focus sits inside an expanded accessibility widget (e.g. combobox,
 * listbox popup, menu) whose native/ARIA Escape dismissal should take precedence.
 */
export function isExpandedAriaControlTarget(target: TargetLike | null | undefined): boolean {
  if (!target) return false;
  const role = target.getAttribute?.('role')?.toLowerCase();
  const expanded = target.getAttribute?.('aria-expanded');
  if (expanded === 'true' && (role === 'combobox' || role === 'button' || role === 'menuitem')) {
    return true;
  }
  if (target.closest?.('[role="listbox"], [role="menu"][data-state="open"], [data-escape-scope="local"]')) {
    return true;
  }
  return false;
}

export function isEscapeKeyEvent(event: Pick<EscapeEventSnapshot, 'key' | 'code'>): boolean {
  return event.key === 'Escape' || event.code === 'Escape';
}

/**
 * Pure deterministic Escape resolver. Sorts active handlers by descending priority
 * rank and LIFO registration sequence, then invokes handlers until the first returns true.
 */
export function resolveEscapeDispatch(
  entries: readonly RegisteredEntry[],
  ctx: EscapeEventSnapshot,
): EscapeDispatchResult {
  if (!isEscapeKeyEvent(ctx)) {
    return {
      claimed: false,
      handlerId: null,
      priority: null,
      shouldPreventDefault: false,
      shouldStopPropagation: false,
      ignoredReason: 'not-escape',
    };
  }
  if (ctx.defaultPrevented) {
    return {
      claimed: false,
      handlerId: null,
      priority: null,
      shouldPreventDefault: false,
      shouldStopPropagation: false,
      ignoredReason: 'default-prevented',
    };
  }
  if (ctx.repeat) {
    return {
      claimed: false,
      handlerId: null,
      priority: null,
      shouldPreventDefault: false,
      shouldStopPropagation: false,
      ignoredReason: 'repeat',
    };
  }

  const hasModifiers = Boolean(ctx.metaKey || ctx.ctrlKey || ctx.altKey);
  const sorted = [...entries].sort((a, b) => {
    const rankDiff = ESCAPE_PRIORITY_RANK[b.priority] - ESCAPE_PRIORITY_RANK[a.priority];
    if (rankDiff !== 0) return rankDiff;
    return b.seq - a.seq;
  });

  for (const entry of sorted) {
    if (hasModifiers && !entry.allowWithModifiers) continue;
    if (ctx.isEditable && !entry.allowInEditable) continue;
    if (
      ctx.hasExpandedControl &&
      !entry.allowInEditable &&
      ESCAPE_PRIORITY_RANK[entry.priority] < ESCAPE_PRIORITY_RANK['modal-dialog']
    ) {
      continue;
    }
    if (
      ctx.hasExternalDialog &&
      !entry.isModalDialog &&
      ESCAPE_PRIORITY_RANK[entry.priority] < ESCAPE_PRIORITY_RANK['modal-dialog']
    ) {
      continue;
    }
    const claimed = entry.handle(ctx);
    if (claimed) {
      return {
        claimed: true,
        handlerId: entry.id,
        priority: entry.priority,
        shouldPreventDefault: true,
        shouldStopPropagation: true,
        ignoredReason: null,
      };
    }
  }

  return {
    claimed: false,
    handlerId: null,
    priority: null,
    shouldPreventDefault: false,
    shouldStopPropagation: false,
    ignoredReason: hasModifiers ? 'modifiers' : 'unclaimed',
  };
}

export interface EscapeArbiter {
  register: (descriptor: EscapeHandlerDescriptor) => () => void;
  dispatch: (ctx: EscapeEventSnapshot) => EscapeDispatchResult;
  dispatchKeyboardEvent: (event: KeyboardEvent) => EscapeDispatchResult;
  size: () => number;
  clear: () => void;
  ensureGlobalListener: () => () => void;
}

export function createEscapeArbiter(): EscapeArbiter {
  let seqCounter = 0;
  const entries = new Map<number, RegisteredEntry>();
  const handledEvents = new WeakSet<KeyboardEvent>();
  let listenerRefCount = 0;
  let installedListener: ((event: KeyboardEvent) => void) | null = null;

  const hasOpenExternalDialog = (): boolean => {
    if (typeof document === 'undefined') return false;
    return Boolean(document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]'));
  };

  const dispatch = (ctx: EscapeEventSnapshot): EscapeDispatchResult => {
    return resolveEscapeDispatch(Array.from(entries.values()), ctx);
  };

  const dispatchKeyboardEvent = (event: KeyboardEvent): EscapeDispatchResult => {
    if (handledEvents.has(event)) {
      return {
        claimed: false,
        handlerId: null,
        priority: null,
        shouldPreventDefault: false,
        shouldStopPropagation: false,
        ignoredReason: 'default-prevented',
      };
    }
    if (!isEscapeKeyEvent(event)) {
      return {
        claimed: false,
        handlerId: null,
        priority: null,
        shouldPreventDefault: false,
        shouldStopPropagation: false,
        ignoredReason: 'not-escape',
      };
    }
    handledEvents.add(event);

    const target = event.target as TargetLike | null | undefined;
    const result = dispatch({
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      defaultPrevented: event.defaultPrevented,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      isEditable: isEditableEscapeTarget(target),
      hasExpandedControl: isExpandedAriaControlTarget(target),
      hasExternalDialog: hasOpenExternalDialog(),
    });

    if (result.claimed) {
      if (result.shouldPreventDefault) event.preventDefault();
      if (result.shouldStopPropagation) {
        event.stopPropagation();
        event.stopImmediatePropagation?.();
      }
    }
    return result;
  };

  const ensureGlobalListener = (): (() => void) => {
    if (typeof window === 'undefined') return () => {};
    listenerRefCount += 1;
    if (!installedListener) {
      installedListener = (event: KeyboardEvent) => {
        if (!isEscapeKeyEvent(event)) return;
        dispatchKeyboardEvent(event);
      };
      // Bubble phase preserves local React/native control Escape handlers (e.g. select, combobox,
      // dropdown pickers) calling preventDefault/stopPropagation before global arbitration runs.
      window.addEventListener('keydown', installedListener);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      listenerRefCount = Math.max(0, listenerRefCount - 1);
      if (listenerRefCount === 0 && installedListener) {
        window.removeEventListener('keydown', installedListener);
        installedListener = null;
      }
    };
  };

  const register = (descriptor: EscapeHandlerDescriptor): (() => void) => {
    const seq = ++seqCounter;
    entries.set(seq, { ...descriptor, seq });
    const releaseListener = ensureGlobalListener();
    let unregistered = false;
    return () => {
      if (unregistered) return;
      unregistered = true;
      entries.delete(seq);
      releaseListener();
    };
  };

  return {
    register,
    dispatch,
    dispatchKeyboardEvent,
    size: () => entries.size,
    clear: () => {
      entries.clear();
    },
    ensureGlobalListener,
  };
}

/**
 * Shared singleton Escape arbiter used across shell, overlays, panels, and spatial canvas.
 */
export const escapeArbiter = createEscapeArbiter();

export type WorldPointerDownClassification =
  | 'ignore'
  | 'pointer-lock-look'
  | 'multitouch-gesture'
  | 'primary-interaction';

/**
 * Separates normal primary-button world interactions from secondary/middle mouse clicks,
 * pointer-lock mouse look, and multitouch gestures.
 */
export function classifyWorldPointerDown(input: {
  pointerType: string;
  button: number;
  buttons?: number;
  pointerLocked: boolean;
  activePointerCount: number;
  suspended: boolean;
}): WorldPointerDownClassification {
  if (input.suspended) return 'ignore';
  if (input.pointerLocked) return 'pointer-lock-look';
  // Restrict mouse selection & camera drag initiation strictly to the primary button (left click).
  if (input.pointerType === 'mouse' && input.button !== 0) {
    return 'ignore';
  }
  if (input.activePointerCount >= 1 && input.pointerType !== 'mouse') {
    return 'multitouch-gesture';
  }
  return 'primary-interaction';
}

export type WorldPointerCameraMode = 'orbit' | 'first-person' | 'third-person';

/**
 * A drag is one continuous gesture: a settings/ref update midway through it must
 * not reinterpret a third-person orbit as first-person look (or vice versa).
 */
export function resolveWorldPointerGestureMode(input: {
  pointerDown: boolean;
  pointerId: number;
  primaryPointerId: number | null;
  gestureMode: WorldPointerCameraMode | null;
  currentMode: WorldPointerCameraMode;
}): WorldPointerCameraMode {
  if (
    input.pointerDown &&
    input.primaryPointerId === input.pointerId &&
    input.gestureMode !== null
  ) {
    return input.gestureMode;
  }
  return input.currentMode;
}

export function isPrimaryMouseButton(pointerType: string, button: number): boolean {
  return pointerType !== 'mouse' || button === 0;
}

/**
 * Guards world object click activation so secondary buttons, pointer-lock look,
 * dragged pans, and multitouch pinches can never fire accidental selections.
 */
export function canTriggerWorldClick(input: {
  wasSingleClick: boolean;
  pointerType: string;
  button: number;
  pointerLocked: boolean;
  multitouchOccurred: boolean;
}): boolean {
  if (!input.wasSingleClick) return false;
  if (input.pointerLocked) return false;
  if (input.multitouchOccurred) return false;
  return isPrimaryMouseButton(input.pointerType, input.button);
}
