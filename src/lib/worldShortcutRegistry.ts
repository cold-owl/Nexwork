/**
 * Authoritative Keyboard Shortcut Registry for Draftwork World & Global Shell.
 *
 * Pure TypeScript (zero React / Three.js imports). Every global and World
 * keyboard binding has a single owner, one documented purpose, one matching
 * UI hint, a conflict validator, and strict focus/dialog safety guards.
 *
 * Rules enforced by `validateShortcutRegistry()`:
 * - Unique shortcut IDs.
 * - Zero conflicting key+modifier signatures within overlapping scopes.
 * - Every shortcut declares a non-empty owner, purpose, and displayHint.
 * - No `world`-scoped shortcut may intercept `ctrl`, `alt`, or `meta` browser modifiers.
 */

export type ShortcutScope = 'global' | 'world' | 'system';

export type ShortcutModifier = 'ctrl' | 'meta' | 'alt' | 'shift' | 'mod';

export interface WorldShortcutDefinition {
  /** Stable unique identifier used by handlers, UI hints, and prefs. */
  readonly id: string;
  /** Single owning module/component responsible for executing this shortcut. */
  readonly owner: string;
  /** Scope where this shortcut is active. */
  readonly scope: ShortcutScope;
  /** Primary keyboard event `code` values (for layout-independent physical keys). */
  readonly codes?: readonly string[];
  /** Primary keyboard event `key` values (lowercase for letters, exact for symbols/named keys). */
  readonly keys?: readonly string[];
  /** Required modifiers. `'mod'` matches either Meta (macOS) or Ctrl (Windows/Linux). */
  readonly modifiers?: readonly ShortcutModifier[];
  /** Canonical UI display hint (e.g. '⌘K', 'Q', 'WASD'). */
  readonly displayHint: string;
  /** Short accessible label for legends and tooltips. */
  readonly label: string;
  /** Concise human-readable explanation of what the shortcut does. */
  readonly purpose: string;
  /** Whether this shortcut may execute while typing inside an editable field. */
  readonly allowInEditable: boolean;
  /** Whether this shortcut may execute while a modal dialog is open. */
  readonly allowInDialog: boolean;
  /** Whether users may disable this binding inside Controls. */
  readonly configurable: boolean;
  /** Active by default when no user preference overrides it. */
  readonly enabledByDefault: boolean;
  /** Optional category grouping in the Controls shortcut legend. */
  readonly category: 'navigation' | 'movement' | 'actions' | 'system';
  /** True when the shortcut drives continuous movement input (held key). */
  readonly movementKey?: boolean;
  /** True when the shortcut should call `preventDefault()` if handled. */
  readonly preventDefault?: boolean;
}

export const WORLD_SHORTCUT_STORAGE_KEY = 'draftwork.disabled-shortcuts.v1';
export const RECENT_LOCATIONS_STORAGE_KEY = 'draftwork.recent-locations.v1';
export const MAX_RECENT_LOCATIONS = 6;

export const WORLD_SHORTCUT_DEFINITIONS: readonly WorldShortcutDefinition[] = [
  {
    id: 'global.search.palette',
    owner: 'UnifiedTopBar',
    scope: 'global',
    keys: ['k'],
    modifiers: ['mod'],
    displayHint: '⌘K',
    label: 'Search',
    purpose: 'Open universal search & location finder',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'navigation',
    preventDefault: true,
  },
  {
    id: 'global.search.slash',
    owner: 'UnifiedTopBar',
    scope: 'global',
    keys: ['/'],
    modifiers: [],
    displayHint: '/',
    label: 'Quick search',
    purpose: 'Focus universal search when outside text fields',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    preventDefault: true,
  },
  {
    id: 'global.workstation.prev',
    owner: 'UnifiedTopBar',
    scope: 'global',
    keys: ['ArrowLeft'],
    modifiers: ['mod', 'shift'],
    displayHint: '⌘⇧←',
    label: 'Previous pin',
    purpose: 'Switch to previous pinned workstation',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    preventDefault: true,
  },
  {
    id: 'global.workstation.next',
    owner: 'UnifiedTopBar',
    scope: 'global',
    keys: ['ArrowRight'],
    modifiers: ['mod', 'shift'],
    displayHint: '⌘⇧→',
    label: 'Next pin',
    purpose: 'Switch to next pinned workstation',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    preventDefault: true,
  },
  {
    id: 'world.move.wasd',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['KeyW', 'KeyA', 'KeyS', 'KeyD'],
    modifiers: [],
    displayHint: 'WASD',
    label: 'Move',
    purpose: 'Walk or steer around the World',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'movement',
    movementKey: true,
    preventDefault: false,
  },
  {
    id: 'world.move.arrows',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
    modifiers: [],
    displayHint: 'Arrows',
    label: 'Move (alt)',
    purpose: 'Alternative directional movement keys',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'movement',
    movementKey: true,
    preventDefault: true,
  },
  {
    id: 'world.move.sprint',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['ShiftLeft', 'ShiftRight'],
    modifiers: [],
    displayHint: 'Shift',
    label: 'Sprint / Boost',
    purpose: 'Hold to sprint on foot or boost hover vehicle',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'movement',
    movementKey: true,
    preventDefault: false,
  },
  {
    id: 'world.action.jump',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['Space'],
    modifiers: [],
    displayHint: 'Space',
    label: 'Jump',
    purpose: 'Jump on foot',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'actions',
    movementKey: true,
    preventDefault: true,
  },
  {
    id: 'world.action.dash',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['KeyQ'],
    modifiers: [],
    displayHint: 'Q',
    label: 'Dash',
    purpose: 'Quick directional burst on foot',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'actions',
    movementKey: true,
    preventDefault: true,
  },
  {
    id: 'world.action.transform',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['KeyV'],
    modifiers: [],
    displayHint: 'V',
    label: 'Drive / Walk',
    purpose: 'Toggle between hover vehicle and walking form',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'actions',
    movementKey: true,
    preventDefault: true,
  },
  {
    id: 'world.camera.first-person',
    owner: 'SpatialWorldOverlay',
    scope: 'world',
    codes: ['Digit1', 'Numpad1'],
    modifiers: [],
    displayHint: '1',
    label: 'First-person view',
    purpose: 'Switch to the eye-level first-person camera',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    movementKey: false,
    preventDefault: true,
  },
  {
    id: 'world.camera.third-person',
    owner: 'SpatialWorldOverlay',
    scope: 'world',
    codes: ['Digit2', 'Numpad2'],
    modifiers: [],
    displayHint: '2',
    label: 'Third-person view',
    purpose: 'Switch to the trailing third-person camera',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    movementKey: false,
    preventDefault: true,
  },
  {
    id: 'world.camera.orbit',
    owner: 'SpatialWorldOverlay',
    scope: 'world',
    codes: ['Digit3', 'Numpad3'],
    modifiers: [],
    displayHint: '3',
    label: 'Orbit view',
    purpose: 'Switch to the aerial orbit/inspection camera',
    allowInEditable: false,
    allowInDialog: false,
    configurable: true,
    enabledByDefault: true,
    category: 'navigation',
    movementKey: false,
    preventDefault: true,
  },
  {
    id: 'world.action.interact',
    owner: 'SpatialWorldCanvas',
    scope: 'world',
    codes: ['KeyE'],
    modifiers: [],
    displayHint: 'E',
    label: 'Interact',
    purpose: 'Activate nearby portal, board, or room spot',
    allowInEditable: false,
    allowInDialog: false,
    configurable: false,
    enabledByDefault: true,
    category: 'actions',
    movementKey: false,
    preventDefault: false,
  },
  {
    id: 'system.escape',
    owner: 'escapeArbiter',
    scope: 'system',
    codes: ['Escape'],
    keys: ['Escape'],
    modifiers: [],
    displayHint: 'Esc',
    label: 'Close / Back',
    purpose: 'Dismiss topmost menu, exit panel, or return outward',
    allowInEditable: true,
    allowInDialog: true,
    configurable: false,
    enabledByDefault: true,
    category: 'system',
    preventDefault: false,
  },
] as const;

const SHORTCUT_BY_ID = new Map<string, WorldShortcutDefinition>(
  WORLD_SHORTCUT_DEFINITIONS.map((def) => [def.id, def]),
);

/** Authoritative set of physical keyboard `code` values driven by the World movement loop. */
export const WORLD_MOVEMENT_KEY_CODES: ReadonlySet<string> = new Set<string>(
  WORLD_SHORTCUT_DEFINITIONS.flatMap((def) => (def.movementKey && def.codes ? def.codes : [])),
);

export function getShortcutById(id: string): WorldShortcutDefinition | undefined {
  return SHORTCUT_BY_ID.get(id);
}

export function getShortcutHint(id: string, platformIsMac = true): string {
  const def = SHORTCUT_BY_ID.get(id);
  if (!def) return '';
  if (platformIsMac) return def.displayHint;
  return def.displayHint
    .replaceAll('⌘⇧', 'Ctrl+Shift+')
    .replaceAll('⌘', 'Ctrl+');
}

export interface ShortcutLegendItem {
  readonly id: string;
  readonly hint: string;
  readonly label: string;
  readonly purpose: string;
  readonly scope: ShortcutScope;
  readonly owner: string;
  readonly category: WorldShortcutDefinition['category'];
  readonly configurable: boolean;
  readonly enabled: boolean;
}

export function getShortcutLegend(
  scopes?: readonly ShortcutScope[],
  options?: { disabledIds?: ReadonlySet<string>; platformIsMac?: boolean },
): ShortcutLegendItem[] {
  const scopeSet = scopes ? new Set(scopes) : null;
  const disabled = options?.disabledIds;
  const isMac = options?.platformIsMac ?? true;
  return WORLD_SHORTCUT_DEFINITIONS.filter((def) => !scopeSet || scopeSet.has(def.scope)).map(
    (def) => ({
      id: def.id,
      hint: getShortcutHint(def.id, isMac),
      label: def.label,
      purpose: def.purpose,
      scope: def.scope,
      owner: def.owner,
      category: def.category,
      configurable: def.configurable,
      enabled: !(disabled?.has(def.id) && def.configurable),
    }),
  );
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export interface ShortcutTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

/**
 * Safe focus guard covering text controls, contenteditable regions,
 * ARIA textboxes/comboboxes, AND open modal dialogs.
 */
export function isShortcutTargetBlocked(
  target: EventTarget | ShortcutTargetLike | null | undefined,
  options?: { allowInEditable?: boolean; allowInDialog?: boolean },
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ShortcutTargetLike;

  if (!options?.allowInEditable) {
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
    if (role === 'textbox' || role === 'searchbox') return true;
    if (typeof el.closest === 'function') {
      if (el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) {
        return true;
      }
    }
  }

  if (!options?.allowInDialog && typeof el.closest === 'function') {
    if (el.closest('[role="dialog"], [aria-modal="true"], dialog[open]')) {
      return true;
    }
  }

  return false;
}

export interface ShortcutKeyEventLike {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | ShortcutTargetLike | null;
}

/**
 * Match a keyboard event against a single registered shortcut definition,
 * honoring modifier exactness, disabled overrides, and editable/dialog guards.
 */
export function matchShortcutEvent(
  id: string,
  event: ShortcutKeyEventLike,
  options?: { disabledIds?: ReadonlySet<string>; allowRepeat?: boolean },
): boolean {
  const def = SHORTCUT_BY_ID.get(id);
  if (!def) return false;
  if (event.defaultPrevented) return false;
  if (def.configurable && options?.disabledIds?.has(def.id)) return false;
  if (!options?.allowRepeat && event.repeat && !def.movementKey) return false;
  if (
    isShortcutTargetBlocked(event.target, {
      allowInEditable: def.allowInEditable,
      allowInDialog: def.allowInDialog,
    })
  ) {
    return false;
  }

  const mods = new Set<ShortcutModifier>(def.modifiers ?? []);
  const ctrl = Boolean(event.ctrlKey);
  const meta = Boolean(event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);

  if (mods.has('mod')) {
    if (!ctrl && !meta) return false;
  } else {
    if (mods.has('ctrl') !== ctrl) return false;
    if (mods.has('meta') !== meta) return false;
  }
  if (mods.has('alt') !== alt) return false;
  if (mods.has('shift') !== shift) return false;

  // World shortcuts must never swallow browser/OS modifier chords.
  if (def.scope === 'world' && (ctrl || meta || alt)) return false;

  const codeMatch = Boolean(def.codes && event.code && def.codes.includes(event.code));
  const normalizedKey = typeof event.key === 'string' && event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const keyMatch = Boolean(def.keys && normalizedKey && def.keys.includes(normalizedKey));
  return codeMatch || keyMatch;
}

export interface ShortcutValidationIssue {
  readonly kind: 'duplicate-id' | 'conflict' | 'missing-field' | 'world-modifier';
  readonly message: string;
}

export function validateShortcutRegistry(
  defs: readonly WorldShortcutDefinition[] = WORLD_SHORTCUT_DEFINITIONS,
): ShortcutValidationIssue[] {
  const issues: ShortcutValidationIssue[] = [];
  const seenIds = new Set<string>();
  const signatures = new Map<string, WorldShortcutDefinition>();

  for (const def of defs) {
    if (seenIds.has(def.id)) {
      issues.push({ kind: 'duplicate-id', message: `Duplicate shortcut id "${def.id}"` });
    }
    seenIds.add(def.id);

    if (!def.owner.trim() || !def.displayHint.trim() || !def.purpose.trim() || !def.label.trim()) {
      issues.push({
        kind: 'missing-field',
        message: `Shortcut "${def.id}" is missing owner, label, displayHint, or purpose`,
      });
    }

    const mods = [...(def.modifiers ?? [])].sort().join('+');
    if (
      def.scope === 'world' &&
      (def.modifiers ?? []).some((m) => m === 'ctrl' || m === 'meta' || m === 'alt' || m === 'mod')
    ) {
      issues.push({
        kind: 'world-modifier',
        message: `World shortcut "${def.id}" must not intercept ctrl/meta/alt modifiers`,
      });
    }

    const tokens = [
      ...(def.codes ?? []).map((c) => `code:${c}`),
      ...(def.keys ?? []).map((k) => `key:${k}`),
    ];
    for (const token of tokens) {
      const sig = `${def.scope}|${mods}|${token}`;
      const existing = signatures.get(sig);
      if (existing && existing.id !== def.id) {
        issues.push({
          kind: 'conflict',
          message: `Conflict between "${existing.id}" and "${def.id}" on ${sig}`,
        });
      }
      signatures.set(sig, def);
    }
  }

  return issues;
}

export function readDisabledShortcutIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(WORLD_SHORTCUT_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((id): id is string => {
        if (typeof id !== 'string') return false;
        const def = SHORTCUT_BY_ID.get(id);
        return Boolean(def?.configurable);
      }),
    );
  } catch {
    return new Set();
  }
}

export function writeDisabledShortcutIds(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = [...ids].filter((id) => Boolean(SHORTCUT_BY_ID.get(id)?.configurable));
    window.localStorage.setItem(WORLD_SHORTCUT_STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('draftwork:shortcuts-changed', { detail: clean }));
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

export function toggleDisabledShortcutId(id: string): Set<string> {
  const next = readDisabledShortcutIds();
  const def = SHORTCUT_BY_ID.get(id);
  if (!def?.configurable) return next;
  if (next.has(id)) next.delete(id);
  else next.add(id);
  writeDisabledShortcutIds(next);
  return next;
}

export function readRecentLocationIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MAX_RECENT_LOCATIONS);
  } catch {
    return [];
  }
}

export function recordRecentLocationId(roomId: string, current: readonly string[] = readRecentLocationIds()): string[] {
  if (!roomId || !roomId.trim()) return [...current];
  const next = [roomId, ...current.filter((id) => id !== roomId)].slice(0, MAX_RECENT_LOCATIONS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_LOCATIONS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}
