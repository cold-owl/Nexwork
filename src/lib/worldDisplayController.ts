/**
 * NOCTURNE / NEXWORK — Shared World Display Interaction Coordinator.
 *
 * Pure deterministic TypeScript controller (zero React / Three.js / DOM imports).
 *
 * Separates 3D display selection from React application rendering by exposing typed
 * lifecycle channels ready for future Diegetic Workspace phases:
 *   - display selection
 *   - destination resolution
 *   - camera transition request
 *   - workspace open request
 *   - workspace close request
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { RoomCameraPresetId } from './nocturneCameraPresets';
import {
  getWorldDisplayById,
  resolveWorldDisplayRoute,
  type WorldDisplayDefinition,
} from './worldDisplayRegistry';

export type WorldDisplayInteractionState =
  | 'idle'
  | 'hover'
  | 'focus'
  | 'selected'
  | 'activating'
  | 'disabled';

export type WorldDisplayActivationSource =
  | 'pointer'
  | 'touch'
  | 'keyboard'
  | 'programmatic';

export interface WorldDisplaySelectionEvent {
  display: WorldDisplayDefinition;
  route: string;
  source: WorldDisplayActivationSource;
  timestampMs: number;
}

export interface WorldDisplayCameraRequest {
  displayId: string;
  districtId: MasterplanDistrictId;
  roomId: string;
  cameraPreset: RoomCameraPresetId;
}

export interface WorldDisplayWorkspaceOpenRequest {
  display: WorldDisplayDefinition;
  route: string;
  source: WorldDisplayActivationSource;
}

export interface WorldDisplayWorkspaceCloseRequest {
  displayId: string | null;
  roomId: string | null;
}

export interface WorldDisplayStateSnapshot {
  hoveredDisplayId: string | null;
  focusedDisplayId: string | null;
  selectedDisplayId: string | null;
  activeDisplayId: string | null;
  lastActivatedRoute: string | null;
  lastSource: WorldDisplayActivationSource | null;
}

export interface WorldDisplayControllerOptions {
  /** Minimum interval (ms) preventing accidental double-activation of the same display. */
  activationCooldownMs?: number;
  /** Optional clock provider for deterministic unit testing. */
  now?: () => number;
}

export interface WorldDisplayVisualListener {
  (displayId: string, state: WorldDisplayInteractionState): void;
}

export interface WorldDisplayListeners {
  stateChange: Set<(snapshot: WorldDisplayStateSnapshot) => void>;
  visualStateChange: Set<WorldDisplayVisualListener>;
  select: Set<(event: WorldDisplaySelectionEvent) => void>;
  cameraRequest: Set<(req: WorldDisplayCameraRequest) => void>;
  workspaceOpen: Set<(req: WorldDisplayWorkspaceOpenRequest) => void>;
  workspaceClose: Set<(req: WorldDisplayWorkspaceCloseRequest) => void>;
}

const DEFAULT_COOLDOWN_MS = 380;

export class WorldDisplayController {
  private hoveredId: string | null = null;
  private focusedId: string | null = null;
  private selectedId: string | null = null;
  private activeId: string | null = null;
  private lastActivatedRoute: string | null = null;
  private lastSource: WorldDisplayActivationSource | null = null;
  private lastActivationAt = -Infinity;
  private lastActivationDisplayId: string | null = null;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  private readonly listeners: WorldDisplayListeners = {
    stateChange: new Set(),
    visualStateChange: new Set(),
    select: new Set(),
    cameraRequest: new Set(),
    workspaceOpen: new Set(),
    workspaceClose: new Set(),
  };

  constructor(options: WorldDisplayControllerOptions = {}) {
    this.cooldownMs = Math.max(0, options.activationCooldownMs ?? DEFAULT_COOLDOWN_MS);
    this.now = options.now ?? (() => Date.now());
  }

  getSnapshot(): WorldDisplayStateSnapshot {
    return {
      hoveredDisplayId: this.hoveredId,
      focusedDisplayId: this.focusedId,
      selectedDisplayId: this.selectedId,
      activeDisplayId: this.activeId,
      lastActivatedRoute: this.lastActivatedRoute,
      lastSource: this.lastSource,
    };
  }

  getVisualState(displayId: string): WorldDisplayInteractionState {
    const def = getWorldDisplayById(displayId);
    if (!def || !def.interaction.enabled) return 'disabled';
    if (this.activeId === displayId) return 'activating';
    if (this.selectedId === displayId) return 'selected';
    if (this.focusedId === displayId) return 'focus';
    if (this.hoveredId === displayId) return 'hover';
    return 'idle';
  }

  setHovered(displayId: string | null): void {
    const next = displayId && getWorldDisplayById(displayId) ? displayId : null;
    if (this.hoveredId === next) return;
    const prev = this.hoveredId;
    this.hoveredId = next;
    if (prev) this.emitVisual(prev);
    if (next) this.emitVisual(next);
    this.emitState();
  }

  setFocused(displayId: string | null): void {
    const next = displayId && getWorldDisplayById(displayId) ? displayId : null;
    if (this.focusedId === next) return;
    const prev = this.focusedId;
    this.focusedId = next;
    if (prev) this.emitVisual(prev);
    if (next) this.emitVisual(next);
    this.emitState();
  }

  /**
   * Select & activate a world display anchor.
   * Deduplicates rapid double taps/clicks within `activationCooldownMs` and emits
   * typed selection, camera transition, and workspace open requests cleanly.
   */
  selectDisplay(
    displayId: string,
    options: {
      source?: WorldDisplayActivationSource;
      pathParams?: Record<string, string>;
      queryParams?: Record<string, string>;
      requestCamera?: boolean;
      openWorkspace?: boolean;
    } = {},
  ): WorldDisplaySelectionEvent | null {
    const display = getWorldDisplayById(displayId);
    if (!display || !display.interaction.enabled) return null;

    const timestampMs = this.now();
    if (this.activeId !== null && this.activeId !== displayId) {
      return null;
    }
    if (
      this.lastActivationDisplayId === displayId &&
      timestampMs - this.lastActivationAt < this.cooldownMs
    ) {
      return null;
    }

    const source = options.source ?? 'pointer';
    const route = resolveWorldDisplayRoute(display, {
      pathParams: options.pathParams,
      queryParams: options.queryParams,
    });

    const prevSelected = this.selectedId;
    const prevActive = this.activeId;
    this.selectedId = displayId;
    this.activeId = displayId;
    this.lastActivatedRoute = route;
    this.lastSource = source;
    this.lastActivationDisplayId = displayId;
    this.lastActivationAt = timestampMs;

    if (prevSelected && prevSelected !== displayId) this.emitVisual(prevSelected);
    if (prevActive && prevActive !== displayId) this.emitVisual(prevActive);
    this.emitVisual(displayId);
    this.emitState();

    const event: WorldDisplaySelectionEvent = { display, route, source, timestampMs };
    for (const fn of this.listeners.select) fn(event);

    if (options.requestCamera !== false) {
      const camReq: WorldDisplayCameraRequest = {
        displayId: display.id,
        districtId: display.districtId,
        roomId: display.roomId,
        cameraPreset: display.interaction.cameraPreset,
      };
      for (const fn of this.listeners.cameraRequest) fn(camReq);
    }

    if (options.openWorkspace !== false) {
      const openReq: WorldDisplayWorkspaceOpenRequest = { display, route, source };
      for (const fn of this.listeners.workspaceOpen) fn(openReq);
    }

    return event;
  }

  /** Clear active/selected state and notify listeners that the workspace is closing. */
  closeWorkspace(): void {
    const prevActive = this.activeId;
    const prevSelected = this.selectedId;
    const targetId = prevActive ?? prevSelected;
    const target = targetId ? getWorldDisplayById(targetId) : null;

    this.activeId = null;
    this.selectedId = null;
    if (prevActive) this.emitVisual(prevActive);
    if (prevSelected && prevSelected !== prevActive) this.emitVisual(prevSelected);
    this.emitState();

    const req: WorldDisplayWorkspaceCloseRequest = {
      displayId: target?.id ?? null,
      roomId: target?.roomId ?? null,
    };
    for (const fn of this.listeners.workspaceClose) fn(req);
  }

  /**
   * Transition an activating display to settled `'selected'` state once its portal finishes opening.
   */
  markSelected(displayId: string): void {
    if (!displayId || !getWorldDisplayById(displayId)) return;
    if (this.activeId !== displayId && this.selectedId !== displayId) return;
    const changed = this.activeId !== null || this.selectedId !== displayId;
    this.activeId = null;
    this.selectedId = displayId;
    if (changed) {
      this.emitVisual(displayId);
      this.emitState();
    }
  }

  /**
   * Cancel an in-flight or rejected display activation without leaving it stuck
   * in `'activating'`/`'selected'` state or blocked by the double-tap cooldown.
   */
  cancelActivation(displayId?: string): void {
    const touched = new Set<string>();
    if (displayId) {
      if (this.activeId === displayId) {
        this.activeId = null;
        touched.add(displayId);
      }
      if (this.selectedId === displayId) {
        this.selectedId = null;
        touched.add(displayId);
      }
      if (this.lastActivationDisplayId === displayId) {
        this.lastActivationDisplayId = null;
        this.lastActivationAt = -Infinity;
      }
    } else {
      if (this.activeId) {
        touched.add(this.activeId);
        this.activeId = null;
      }
      if (this.selectedId) {
        touched.add(this.selectedId);
        this.selectedId = null;
      }
      this.lastActivationDisplayId = null;
      this.lastActivationAt = -Infinity;
    }
    for (const id of touched) this.emitVisual(id);
    if (touched.size > 0) this.emitState();
  }

  /** Reset transient hover/focus/selection state (e.g. leaving building or unmount). */
  clearTransientState(): void {
    const touched = new Set<string>();
    if (this.hoveredId) touched.add(this.hoveredId);
    if (this.focusedId) touched.add(this.focusedId);
    if (this.selectedId) touched.add(this.selectedId);
    if (this.activeId) touched.add(this.activeId);
    this.hoveredId = null;
    this.focusedId = null;
    this.selectedId = null;
    this.activeId = null;
    this.lastActivationDisplayId = null;
    this.lastActivationAt = -Infinity;
    for (const id of touched) this.emitVisual(id);
    if (touched.size > 0) this.emitState();
  }

  onStateChange(fn: (snapshot: WorldDisplayStateSnapshot) => void): () => void {
    this.listeners.stateChange.add(fn);
    return () => this.listeners.stateChange.delete(fn);
  }

  onVisualStateChange(fn: WorldDisplayVisualListener): () => void {
    this.listeners.visualStateChange.add(fn);
    return () => this.listeners.visualStateChange.delete(fn);
  }

  onSelect(fn: (event: WorldDisplaySelectionEvent) => void): () => void {
    this.listeners.select.add(fn);
    return () => this.listeners.select.delete(fn);
  }

  onCameraRequest(fn: (req: WorldDisplayCameraRequest) => void): () => void {
    this.listeners.cameraRequest.add(fn);
    return () => this.listeners.cameraRequest.delete(fn);
  }

  onWorkspaceOpen(fn: (req: WorldDisplayWorkspaceOpenRequest) => void): () => void {
    this.listeners.workspaceOpen.add(fn);
    return () => this.listeners.workspaceOpen.delete(fn);
  }

  onWorkspaceClose(fn: (req: WorldDisplayWorkspaceCloseRequest) => void): () => void {
    this.listeners.workspaceClose.add(fn);
    return () => this.listeners.workspaceClose.delete(fn);
  }

  dispose(): void {
    this.listeners.stateChange.clear();
    this.listeners.visualStateChange.clear();
    this.listeners.select.clear();
    this.listeners.cameraRequest.clear();
    this.listeners.workspaceOpen.clear();
    this.listeners.workspaceClose.clear();
    this.hoveredId = null;
    this.focusedId = null;
    this.selectedId = null;
    this.activeId = null;
    this.lastActivatedRoute = null;
    this.lastSource = null;
    this.lastActivationAt = -Infinity;
    this.lastActivationDisplayId = null;
  }

  private emitVisual(displayId: string): void {
    const next = this.getVisualState(displayId);
    for (const fn of this.listeners.visualStateChange) fn(displayId, next);
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners.stateChange) fn(snap);
  }
}

/** Shared application-level coordinator bridging 3D world display anchors to React routing. */
export const worldDisplayController = new WorldDisplayController();
