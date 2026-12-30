/**
 * NOCTURNE / NEXWORK — Centralized Portal Transition Controller (Diegetic Workspace Phase 2).
 *
 * Pure deterministic TypeScript state machine (zero React / Three.js / DOM imports).
 * Coordinates physical world display activation, camera approach, screen-space portal
 * expansion, single authoritative router navigation, reverse collapse/return, cancellation,
 * reduced motion, and stale-transition protection via monotonic transition IDs.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { RoomCameraPresetId } from './nocturneCameraPresets';
import {
  getWorldDisplayById,
  resolveWorldDisplayRoute,
  type WorldDisplayDefinition,
} from './worldDisplayRegistry';
import { resolveEndpointRoomForUrl } from './nocturneEndpointRegistry';
import type { ProjectedRect } from './portalProjection';

export type PortalTransitionState =
  | 'idle'
  | 'preparing'
  | 'approaching'
  | 'expanding'
  | 'open'
  | 'collapsing'
  | 'returning'
  | 'cancelled';

export type PortalTransitionDirection = 'none' | 'open' | 'close';

export interface PortalCameraPose {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  fov: number;
  floorY: number;
  roomId: string | null;
  districtId: MasterplanDistrictId | null;
  presetId: RoomCameraPresetId | 'free';
}

export interface ExpectedPortalNavigation {
  transitionId: number;
  route: string;
  pathname: string;
  search: string;
  roomId: string;
  registeredAtMs: number;
  matched: boolean;
}

export interface PortalTransitionSnapshot {
  transitionId: number;
  state: PortalTransitionState;
  direction: PortalTransitionDirection;
  displayId: string | null;
  roomId: string | null;
  districtId: MasterplanDistrictId | null;
  destinationRoute: string | null;
  originRoute: string | null;
  expectedNavigation: ExpectedPortalNavigation | null;
  accentHex: string;
  sectorCode: string;
  title: string;
  darkSubstrate: boolean;
  originPose: PortalCameraPose | null;
  targetPose: PortalCameraPose | null;
  originRect: ProjectedRect | null;
  progress: number;
  reducedMotion: boolean;
  navigated: boolean;
  routeReady: boolean;
  waitingForRoute: boolean;
  error: string | null;
}

export interface PortalBeginOpenOptions {
  displayId: string;
  pathParams?: Record<string, string>;
  queryParams?: Record<string, string>;
  originRoute?: string | null;
  originPose?: PortalCameraPose | null;
  targetPose?: PortalCameraPose | null;
  originRect?: ProjectedRect | null;
  reducedMotion?: boolean;
  skipCamera?: boolean;
  /** When true, rejects activation unless a valid physical display originRect and originPose are supplied. */
  requirePhysicalOrigin?: boolean;
}

export interface PortalNavigateRequest {
  transitionId: number;
  display: WorldDisplayDefinition;
  route: string;
  reducedMotion: boolean;
}

export interface PortalCameraAction {
  transitionId: number;
  action: 'approach' | 'return' | 'cancel';
  displayId: string | null;
  roomId: string | null;
  districtId: MasterplanDistrictId | null;
  targetPose: PortalCameraPose | null;
  reducedMotion: boolean;
}

export const VALID_PORTAL_TRANSITIONS: Record<PortalTransitionState, ReadonlySet<PortalTransitionState>> = {
  idle: new Set(['preparing']),
  preparing: new Set(['approaching', 'expanding', 'cancelled']),
  approaching: new Set(['expanding', 'cancelled']),
  expanding: new Set(['open', 'cancelled']),
  open: new Set(['collapsing', 'cancelled', 'idle']),
  collapsing: new Set(['returning', 'idle', 'cancelled']),
  returning: new Set(['idle', 'cancelled']),
  cancelled: new Set(['idle', 'preparing']),
};

export function isValidPortalStateTransition(
  from: PortalTransitionState,
  to: PortalTransitionState,
): boolean {
  return VALID_PORTAL_TRANSITIONS[from].has(to);
}

const DEFAULT_ACCENT = '#38bdf8';

function clonePose(pose: PortalCameraPose | null | undefined): PortalCameraPose | null {
  if (!pose) return null;
  return {
    position: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
    target: { x: pose.target.x, y: pose.target.y, z: pose.target.z },
    fov: pose.fov,
    floorY: pose.floorY,
    roomId: pose.roomId,
    districtId: pose.districtId,
    presetId: pose.presetId,
  };
}

function cloneRect(rect: ProjectedRect | null | undefined): ProjectedRect | null {
  if (!rect) return null;
  return { ...rect };
}

function normalizeSearchQuery(search: string): string {
  if (!search) return '';
  const raw = search.startsWith('?') ? search.slice(1) : search;
  if (!raw) return '';
  const params = new URLSearchParams(raw);
  const sorted = new URLSearchParams();
  for (const key of [...new Set(params.keys())].sort()) {
    for (const val of params.getAll(key)) {
      sorted.append(key, val);
    }
  }
  const encoded = sorted.toString();
  return encoded ? `?${encoded}` : '';
}

function normalizeRouteParts(pathname: string, search = ''): {
  pathname: string;
  search: string;
  route: string;
  roomId: string;
} {
  const cleanPath = (pathname || '/').startsWith('/') ? pathname || '/' : `/${pathname}`;
  const trimmedPath = cleanPath.length > 1 ? cleanPath.replace(/\/+$/, '') : '/';
  const normalizedSearch = normalizeSearchQuery(search);
  const roomId = resolveEndpointRoomForUrl(trimmedPath, normalizedSearch).roomId;
  return {
    pathname: trimmedPath,
    search: normalizedSearch,
    route: `${trimmedPath}${normalizedSearch}`,
    roomId,
  };
}

function splitRouteString(route: string): {
  pathname: string;
  search: string;
  route: string;
  roomId: string;
} {
  const [rawPath = '/', rawSearch = ''] = route.split('?');
  return normalizeRouteParts(rawPath, rawSearch ? `?${rawSearch}` : '');
}

function cloneExpectedNavigation(
  nav: ExpectedPortalNavigation | null,
): ExpectedPortalNavigation | null {
  return nav ? { ...nav } : null;
}

export class PortalTransitionController {
  private transitionSeq = 0;
  private state: PortalTransitionState = 'idle';
  private direction: PortalTransitionDirection = 'none';
  private displayId: string | null = null;
  private roomId: string | null = null;
  private districtId: MasterplanDistrictId | null = null;
  private destinationRoute: string | null = null;
  private originRoute: string | null = null;
  private expectedNavigation: ExpectedPortalNavigation | null = null;
  private accentHex = DEFAULT_ACCENT;
  private sectorCode = '';
  private title = '';
  private darkSubstrate = false;
  private originPose: PortalCameraPose | null = null;
  private targetPose: PortalCameraPose | null = null;
  private originRect: ProjectedRect | null = null;
  private progress = 0;
  private reducedMotion = false;
  private navigated = false;
  private routeReady = false;
  private error: string | null = null;

  private readonly stateListeners = new Set<(snapshot: PortalTransitionSnapshot) => void>();
  private readonly rectListeners = new Set<(rect: ProjectedRect, transitionId: number) => void>();
  private readonly progressListeners = new Set<(progress: number, state: PortalTransitionState, transitionId: number) => void>();
  private readonly cameraListeners = new Set<(action: PortalCameraAction) => void>();
  private readonly navigateListeners = new Set<(req: PortalNavigateRequest) => void>();
  private readonly completeListeners = new Set<(snapshot: PortalTransitionSnapshot) => void>();
  private readonly cancelListeners = new Set<(snapshot: PortalTransitionSnapshot, reason: string) => void>();
  private readonly failListeners = new Set<(snapshot: PortalTransitionSnapshot, error: string) => void>();
  private readonly closeViewListeners = new Set<(snapshot: PortalTransitionSnapshot) => void>();
  private readonly originClearedListeners = new Set<(reason: string) => void>();

  getSnapshot(): PortalTransitionSnapshot {
    return {
      transitionId: this.transitionSeq,
      state: this.state,
      direction: this.direction,
      displayId: this.displayId,
      roomId: this.roomId,
      districtId: this.districtId,
      destinationRoute: this.destinationRoute,
      originRoute: this.originRoute,
      expectedNavigation: cloneExpectedNavigation(this.expectedNavigation),
      accentHex: this.accentHex,
      sectorCode: this.sectorCode,
      title: this.title,
      darkSubstrate: this.darkSubstrate,
      originPose: clonePose(this.originPose),
      targetPose: clonePose(this.targetPose),
      originRect: cloneRect(this.originRect),
      progress: this.progress,
      reducedMotion: this.reducedMotion,
      navigated: this.navigated,
      routeReady: this.routeReady,
      waitingForRoute: this.state === 'expanding' && this.progress >= 1 && !this.routeReady,
      error: this.error,
    };
  }

  /** True when a portal opening/closing animation is actively running. */
  isActive(): boolean {
    return (
      this.state === 'preparing' ||
      this.state === 'approaching' ||
      this.state === 'expanding' ||
      this.state === 'collapsing' ||
      this.state === 'returning'
    );
  }

  /** True when world movement, raycasting, and competing camera controls should pause. */
  isBlockingWorldInput(): boolean {
    return this.isActive();
  }

  /** True when the portal has finished opening into a workspace backed by a display origin. */
  isOpen(): boolean {
    return this.state === 'open';
  }

  /**
   * Begin opening a portal from a registered physical display.
   * Returns the new monotonic `transitionId`, or `null` if rejected (invalid display or overlapping transition).
   */
  beginOpen(options: PortalBeginOpenOptions): number | null {
    // Prevent duplicate/overlapping activations while any transition is running
    if (this.isActive()) {
      return null;
    }
    // Reject reopening the exact same display that is already open
    if (this.state === 'open' && this.displayId === options.displayId) {
      return null;
    }

    const display = getWorldDisplayById(options.displayId);
    if (!display || !display.interaction.enabled) {
      this.error = `Display "${options.displayId}" is unavailable.`;
      this.emitState();
      return null;
    }

    if (options.requirePhysicalOrigin) {
      if (!options.originPose || !options.originRect?.valid) {
        this.error = 'No valid physical display origin is visible.';
        this.emitState();
        return null;
      }
    }

    // If switching from another open portal, cleanly reset to idle before preparing
    if (this.state === 'open' || this.state === 'cancelled') {
      this.state = 'idle';
    }

    const route = resolveWorldDisplayRoute(display, {
      pathParams: options.pathParams,
      queryParams: options.queryParams,
    });

    const txId = ++this.transitionSeq;
    const normalizedOrigin = options.originRoute ? splitRouteString(options.originRoute).route : null;
    this.state = 'preparing';
    this.direction = 'open';
    this.displayId = display.id;
    this.roomId = display.roomId;
    this.districtId = display.districtId;
    this.destinationRoute = route;
    this.originRoute = normalizedOrigin;
    this.expectedNavigation = null;
    this.accentHex = display.appearance.accent;
    this.sectorCode = display.appearance.sectorCode;
    this.title = display.destination.title;
    this.darkSubstrate = display.appearance.darkSubstrate;
    this.originPose = clonePose(options.originPose);
    this.targetPose = clonePose(options.targetPose);
    this.originRect = cloneRect(options.originRect);
    this.progress = 0;
    this.reducedMotion = Boolean(options.reducedMotion);
    this.navigated = false;
    this.routeReady = false;
    this.error = null;
    this.emitState();

    // Reduced motion or no-WebGL fallback skips cinematic approach immediately
    if (this.reducedMotion || options.skipCamera || !this.targetPose) {
      this.startExpanding(txId);
      return txId;
    }

    this.startApproaching(txId, this.targetPose);
    return txId;
  }

  startApproaching(transitionId: number, targetPose?: PortalCameraPose | null): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (!this.transitionTo('approaching')) return false;
    if (targetPose) this.targetPose = clonePose(targetPose);
    this.progress = 0;
    this.emitState();
    this.emitCamera({
      transitionId,
      action: 'approach',
      displayId: this.displayId,
      roomId: this.roomId,
      districtId: this.districtId,
      targetPose: clonePose(this.targetPose),
      reducedMotion: this.reducedMotion,
    });
    return true;
  }

  startExpanding(transitionId: number): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (!this.transitionTo('expanding')) return false;
    this.progress = 0;
    this.emitState();
    return true;
  }

  /**
   * Register the expected internal destination route for an active portal transition.
   * Called before invoking router navigation so pathname/query synchronization recognizes
   * the internally initiated navigation and does not self-cancel.
   */
  registerExpectedNavigation(transitionId: number, route: string): ExpectedPortalNavigation | null {
    if (!this.matchesActive(transitionId)) return null;
    const parts = splitRouteString(route);
    const originMatches = this.originRoute !== null && this.originRoute === parts.route;
    this.expectedNavigation = {
      transitionId,
      route: parts.route,
      pathname: parts.pathname,
      search: parts.search,
      roomId: parts.roomId,
      registeredAtMs: Date.now(),
      matched: originMatches,
    };
    return cloneExpectedNavigation(this.expectedNavigation);
  }

  /**
   * Check whether a given pathname + search matches the currently expected internal navigation.
   * Matches exact URL or same pathname + same canonical room (content-only query differences).
   */
  matchesExpectedNavigation(
    pathname: string,
    search = '',
    transitionId?: number,
  ): boolean {
    const exp = this.expectedNavigation;
    if (!exp) return false;
    if (transitionId !== undefined && exp.transitionId !== transitionId) return false;
    if (exp.transitionId !== this.transitionSeq) return false;
    const actual = normalizeRouteParts(pathname, search);
    if (actual.pathname.toLowerCase() !== exp.pathname.toLowerCase()) return false;
    if (actual.search === exp.search) return true;
    return actual.roomId === exp.roomId;
  }

  /**
   * Request authoritative router navigation strictly once per active transition.
   * Registers the expected destination BEFORE notifying router listeners so synchronous
   * route effects never misclassify the transition as external navigation.
   */
  requestNavigation(transitionId: number): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (this.navigated) return false;
    if (this.state !== 'expanding' && this.state !== 'approaching') return false;
    const display = this.displayId ? getWorldDisplayById(this.displayId) : null;
    if (!display || !this.destinationRoute) {
      this.fail(transitionId, 'Missing display or destination route.');
      return false;
    }
    this.registerExpectedNavigation(transitionId, this.destinationRoute);
    this.navigated = true;
    this.emitState();
    const req: PortalNavigateRequest = {
      transitionId,
      display,
      route: this.destinationRoute,
      reducedMotion: this.reducedMotion,
    };
    for (const fn of this.navigateListeners) fn(req);
    return true;
  }

  /**
   * Record that the actual destination React route has committed and exited Suspense/error states.
   * If the portal expansion already finished while waiting (`progress >= 1`), immediately
   * completes opening into `'open'` so the transition never stalls waiting for another frame.
   */
  markRouteReady(transitionId: number): boolean {
    if (transitionId !== this.transitionSeq) return false;
    if (this.state === 'idle' || this.state === 'cancelled') return false;
    if (this.routeReady) return true;
    this.routeReady = true;
    this.emitState();
    if (this.state === 'expanding' && this.progress >= 1) {
      this.completeOpen(transitionId);
    }
    return true;
  }

  /**
   * Transition from `'expanding'` to `'open'`.
   * Strictly requires `routeReady === true` so the portal never reveals an unmounted,
   * suspended, or failed route as falsely ready.
   */
  completeOpen(transitionId: number): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (!this.navigated) {
      this.requestNavigation(transitionId);
    }
    if (!this.routeReady) return false;
    if (!this.transitionTo('open')) return false;
    this.direction = 'none';
    this.progress = 1;
    this.expectedNavigation = null;
    this.originRoute = null;
    const snap = this.getSnapshot();
    this.emitState();
    for (const fn of this.completeListeners) fn(snap);
    return true;
  }

  /**
   * Begin reverse collapse back to the originating physical display and camera pose.
   * Works both from `open` state or from a direct display fallback.
   */
  beginClose(options: { reducedMotion?: boolean; skipCamera?: boolean } = {}): number | null {
    if (this.state !== 'open') return null;
    const txId = ++this.transitionSeq;
    this.reducedMotion = options.reducedMotion ?? this.reducedMotion;
    this.state = 'collapsing';
    this.direction = 'close';
    this.progress = 1;
    this.error = null;
    this.emitState();

    const snap = this.getSnapshot();
    for (const fn of this.closeViewListeners) fn(snap);

    if (this.reducedMotion || options.skipCamera || !this.originPose) {
      this.completeReturn(txId);
      return txId;
    }
    return txId;
  }

  startReturning(transitionId: number): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (!this.transitionTo('returning')) return false;
    this.emitState();
    this.emitCamera({
      transitionId,
      action: 'return',
      displayId: this.displayId,
      roomId: this.originPose?.roomId ?? this.roomId,
      districtId: this.originPose?.districtId ?? this.districtId,
      targetPose: clonePose(this.originPose),
      reducedMotion: this.reducedMotion,
    });
    return true;
  }

  completeReturn(transitionId: number): boolean {
    if (!this.matchesActive(transitionId)) return false;
    if (this.state !== 'collapsing' && this.state !== 'returning') return false;
    this.state = 'idle';
    this.direction = 'none';
    this.progress = 0;
    this.displayId = null;
    this.roomId = null;
    this.districtId = null;
    this.destinationRoute = null;
    this.originRoute = null;
    this.expectedNavigation = null;
    this.originPose = null;
    this.targetPose = null;
    this.originRect = null;
    this.navigated = false;
    this.routeReady = false;
    this.error = null;
    const snap = this.getSnapshot();
    this.emitState();
    for (const fn of this.completeListeners) fn(snap);
    return true;
  }

  /** Lightweight per-frame rect update (never triggers full React state updates). */
  updateOriginRect(transitionId: number, rect: ProjectedRect): void {
    if (transitionId !== this.transitionSeq || !this.isActive()) return;
    this.originRect = cloneRect(rect);
    for (const fn of this.rectListeners) fn(rect, transitionId);
  }

  /** Lightweight per-frame progress update (never triggers per-frame React state updates). */
  updateProgress(transitionId: number, progress: number): void {
    if (transitionId !== this.transitionSeq || !this.isActive()) return;
    const wasWaiting = this.state === 'expanding' && this.progress >= 1 && !this.routeReady;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    this.progress = clamped;
    const nowWaiting = this.state === 'expanding' && this.progress >= 1 && !this.routeReady;
    if (wasWaiting !== nowWaiting) {
      this.emitState();
    }
    for (const fn of this.progressListeners) fn(clamped, this.state, transitionId);
  }

  /** Cancel any active or open portal immediately and restore safe idle state. */
  cancel(reason = 'cancelled'): void {
    if (this.state === 'idle') return;
    const prevId = this.transitionSeq;
    const wasActive = this.isActive();
    const prevDisplayId = this.displayId;
    const prevRoomId = this.roomId;
    const prevDistrictId = this.districtId;
    const prevReduced = this.reducedMotion;
    const restorePose = clonePose(this.originPose);
    const cancelledTxId = ++this.transitionSeq;
    this.state = 'cancelled';
    this.direction = 'none';
    this.progress = 0;
    this.expectedNavigation = null;
    this.originRoute = null;
    const snap = this.getSnapshot();
    this.emitState();

    if (wasActive) {
      this.emitCamera({
        transitionId: prevId,
        action: 'cancel',
        displayId: prevDisplayId,
        roomId: prevRoomId,
        districtId: prevDistrictId,
        targetPose: restorePose,
        reducedMotion: prevReduced,
      });
    }
    for (const fn of this.cancelListeners) fn(snap, reason);

    // Return immediately to clean idle unless a cancel listener already launched a newer transition
    if (this.transitionSeq === cancelledTxId) {
      this.resetToIdle(null);
      this.emitState();
    }
  }

  /** Recover gracefully from navigation/WebGL failure without trapping input. */
  fail(transitionId: number, error: string): void {
    if (transitionId !== this.transitionSeq && transitionId !== 0) return;
    const prevId = this.transitionSeq;
    const wasActive = this.isActive();
    const prevDisplayId = this.displayId;
    const prevRoomId = this.roomId;
    const prevDistrictId = this.districtId;
    const prevReduced = this.reducedMotion;
    const restorePose = clonePose(this.originPose);
    const failedTxId = ++this.transitionSeq;
    this.error = error;
    this.state = 'cancelled';
    this.direction = 'none';
    this.progress = 0;
    this.expectedNavigation = null;
    this.originRoute = null;
    const snap = this.getSnapshot();
    this.emitState();
    if (wasActive) {
      this.emitCamera({
        transitionId: prevId,
        action: 'cancel',
        displayId: prevDisplayId,
        roomId: prevRoomId,
        districtId: prevDistrictId,
        targetPose: restorePose,
        reducedMotion: prevReduced,
      });
    }
    for (const fn of this.failListeners) fn(snap, error);

    if (this.transitionSeq === failedTxId) {
      this.resetToIdle(error);
      this.emitState();
    }
  }

  /** Clear an open portal origin without animating (e.g. external navigation or session expiration). */
  clearOpenOrigin(reason = 'origin-cleared'): void {
    if (this.state !== 'open') return;
    this.resetToIdle(null);
    this.emitState();
    for (const fn of this.originClearedListeners) fn(reason);
  }

  /**
   * Synchronize route changes with the active/open portal transition.
   *
   * - Recognizes internally initiated portal navigations via `expectedNavigation`
   *   (exact URL match or same pathname + same canonical room for content-only query updates).
   * - Ignores a stale pre-navigation pathname effect matching `originRoute` before the router
   *   commits (unless triggered by browser popstate).
   * - Cancels active transitions for genuinely external paths, room-selecting query switches,
   *   or browser back/forward navigation.
   * - Clears open portal origin cleanly (and notifies `originClearedListeners`) when leaving
   *   the open canonical room.
   */
  syncExternalRouteChange(
    pathname: string,
    search = '',
    options: { fromPopState?: boolean } = {},
  ): void {
    const actual = normalizeRouteParts(pathname, search);

    if (this.isActive()) {
      const exp = this.expectedNavigation;
      if (exp && exp.transitionId === this.transitionSeq) {
        if (this.matchesExpectedNavigation(actual.pathname, actual.search, exp.transitionId)) {
          // If the user explicitly pressed browser back/forward to return to the origin route
          // after navigation already matched, treat it as external cancellation.
          if (
            options.fromPopState &&
            this.originRoute &&
            actual.route.toLowerCase() === this.originRoute.toLowerCase() &&
            exp.matched
          ) {
            this.cancel('external-navigation');
            return;
          }
          exp.matched = true;
          return;
        }
        // Before React Router commits the newly requested route, ignore a non-popstate
        // effect that reports the untouched origin route.
        if (
          !options.fromPopState &&
          !exp.matched &&
          this.originRoute &&
          actual.route.toLowerCase() === this.originRoute.toLowerCase()
        ) {
          return;
        }
      }
      this.cancel('external-navigation');
      return;
    }

    if (this.state === 'open' && this.destinationRoute) {
      const dest = splitRouteString(this.destinationRoute);
      const sameRoom =
        actual.pathname.toLowerCase() === dest.pathname.toLowerCase() &&
        actual.roomId === dest.roomId;
      if (!sameRoom) {
        this.clearOpenOrigin(options.fromPopState ? 'popstate' : 'external-navigation');
      }
    }
  }

  subscribe(fn: (snapshot: PortalTransitionSnapshot) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  onRectUpdate(fn: (rect: ProjectedRect, transitionId: number) => void): () => void {
    this.rectListeners.add(fn);
    return () => this.rectListeners.delete(fn);
  }

  onProgressUpdate(fn: (progress: number, state: PortalTransitionState, transitionId: number) => void): () => void {
    this.progressListeners.add(fn);
    return () => this.progressListeners.delete(fn);
  }

  onCameraAction(fn: (action: PortalCameraAction) => void): () => void {
    this.cameraListeners.add(fn);
    return () => this.cameraListeners.delete(fn);
  }

  onNavigate(fn: (req: PortalNavigateRequest) => void): () => void {
    this.navigateListeners.add(fn);
    return () => this.navigateListeners.delete(fn);
  }

  onComplete(fn: (snapshot: PortalTransitionSnapshot) => void): () => void {
    this.completeListeners.add(fn);
    return () => this.completeListeners.delete(fn);
  }

  onCancel(fn: (snapshot: PortalTransitionSnapshot, reason: string) => void): () => void {
    this.cancelListeners.add(fn);
    return () => this.cancelListeners.delete(fn);
  }

  onFail(fn: (snapshot: PortalTransitionSnapshot, error: string) => void): () => void {
    this.failListeners.add(fn);
    return () => this.failListeners.delete(fn);
  }

  onCloseView(fn: (snapshot: PortalTransitionSnapshot) => void): () => void {
    this.closeViewListeners.add(fn);
    return () => this.closeViewListeners.delete(fn);
  }

  onOriginCleared(fn: (reason: string) => void): () => void {
    this.originClearedListeners.add(fn);
    return () => this.originClearedListeners.delete(fn);
  }

  dispose(): void {
    this.stateListeners.clear();
    this.rectListeners.clear();
    this.progressListeners.clear();
    this.cameraListeners.clear();
    this.navigateListeners.clear();
    this.completeListeners.clear();
    this.cancelListeners.clear();
    this.failListeners.clear();
    this.closeViewListeners.clear();
    this.originClearedListeners.clear();
    this.resetToIdle(null);
  }

  private resetToIdle(error: string | null): void {
    this.state = 'idle';
    this.direction = 'none';
    this.displayId = null;
    this.roomId = null;
    this.districtId = null;
    this.destinationRoute = null;
    this.originRoute = null;
    this.expectedNavigation = null;
    this.originPose = null;
    this.targetPose = null;
    this.originRect = null;
    this.progress = 0;
    this.navigated = false;
    this.routeReady = false;
    this.error = error;
  }

  private matchesActive(transitionId: number): boolean {
    return transitionId === this.transitionSeq && this.isActive();
  }

  private transitionTo(next: PortalTransitionState): boolean {
    if (!isValidPortalStateTransition(this.state, next)) return false;
    this.state = next;
    return true;
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    for (const fn of this.stateListeners) fn(snap);
  }

  private emitCamera(action: PortalCameraAction): void {
    for (const fn of this.cameraListeners) fn(action);
  }
}

/** Shared singleton portal transition engine bridging 3D displays and the React route shell. */
export const portalTransitionController = new PortalTransitionController();
