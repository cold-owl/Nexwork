/**
 * Authoritative World Arrival & First-Load State Store.
 *
 * Pure TypeScript (zero React / Three.js imports) so arrival state survives
 * route transitions, Browser Back/Forward, component remounts, and events
 * emitted before `LandingPage` subscribes.
 */

import type {
  NocturneOrientationSnapshot,
  TransitJourneySnapshot,
} from './nocturneEvents';

export type WorldLifecycleState = 'loading' | 'ready' | 'fallback' | 'error';

export interface WorldArrivalSnapshot {
  readonly lifecycle: WorldLifecycleState;
  readonly errorMessage: string | null;
  readonly homeRoam: boolean;
  readonly inTransit: boolean;
  readonly awayFromArrival: boolean;
  readonly orientation: NocturneOrientationSnapshot | null;
  readonly transit: TransitJourneySnapshot | null;
  readonly updatedAtMs: number;
}

type Listener = (snapshot: WorldArrivalSnapshot) => void;

function createDefaultSnapshot(): WorldArrivalSnapshot {
  return {
    lifecycle: 'loading',
    errorMessage: null,
    homeRoam: false,
    inTransit: false,
    awayFromArrival: false,
    orientation: null,
    transit: null,
    updatedAtMs: 0,
  };
}

let currentSnapshot: WorldArrivalSnapshot = createDefaultSnapshot();
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    listener(currentSnapshot);
  }
}

export function getWorldArrivalSnapshot(): WorldArrivalSnapshot {
  return currentSnapshot;
}

export function subscribeWorldArrival(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function deriveWorldLifecycle(input: {
  full3DEligible: boolean;
  worldReady: boolean;
  worldFallback: boolean;
  worldError: string | null;
}): WorldLifecycleState {
  if (input.worldError) return 'error';
  if (!input.full3DEligible) return 'fallback';
  if (input.worldFallback) return 'fallback';
  if (input.worldReady) return 'ready';
  return 'loading';
}

export function isOrientationAwayFromArrival(
  orientation: NocturneOrientationSnapshot | null | undefined,
): boolean {
  if (!orientation) return false;
  const onTransitDeck =
    orientation.floorLabel.includes('Platform') ||
    orientation.floorLabel.includes('Subway');
  // The arrival screen is only correct while physically in the public courtyard.
  // Being inside the Central Nexus building is a real departure from the arrival point.
  return orientation.districtId !== 'central-nexus' || orientation.insideBuilding || onTransitDeck;
}

/**
 * Guarantees the start/arrival screen NEVER vanishes into an empty void while
 * WebGL initializes, falls back, or encounters an error. Only hides once the
 * 3D World is live and the user is genuinely roaming, riding transit, or away.
 */
export function shouldHideLandingSignposts(input: {
  lifecycle: WorldLifecycleState;
  inTransit: boolean;
  awayFromArrival: boolean;
  homeRoam: boolean;
  full3DEligible: boolean;
}): boolean {
  if (!input.full3DEligible) return false;
  if (input.lifecycle !== 'ready') return false;
  return input.inTransit || input.awayFromArrival || input.homeRoam;
}

export function publishArrivalLifecycle(
  lifecycle: WorldLifecycleState,
  errorMessage: string | null = null,
): void {
  if (
    currentSnapshot.lifecycle === lifecycle &&
    currentSnapshot.errorMessage === errorMessage
  ) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    lifecycle,
    errorMessage,
    updatedAtMs: Date.now(),
  };
  emit();
}

export function publishArrivalOrientation(
  orientation: NocturneOrientationSnapshot | null,
): void {
  const awayFromArrival = isOrientationAwayFromArrival(orientation);
  currentSnapshot = {
    ...currentSnapshot,
    orientation,
    awayFromArrival,
    updatedAtMs: Date.now(),
  };
  emit();
}

export function publishArrivalTransit(
  transit: TransitJourneySnapshot | null,
): void {
  const inTransit = Boolean(transit?.active);
  if (currentSnapshot.inTransit === inTransit && currentSnapshot.transit === transit) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    transit,
    inTransit,
    updatedAtMs: Date.now(),
  };
  emit();
}

export function publishArrivalHomeRoam(active: boolean): void {
  if (currentSnapshot.homeRoam === active) return;
  currentSnapshot = {
    ...currentSnapshot,
    homeRoam: active,
    // Entering or exiting home roaming on Central Nexus keeps user grounded at arrival.
    awayFromArrival: active ? false : currentSnapshot.awayFromArrival,
    updatedAtMs: Date.now(),
  };
  emit();
}

/**
 * Reset transient arrival flags when explicitly returning to the Arrival Courtyard
 * (e.g. clicking the Draftwork logo, pressing Home, or leaving a district via returnToHub).
 */
export function resetArrivalForHomeReturn(): void {
  if (
    !currentSnapshot.homeRoam &&
    !currentSnapshot.inTransit &&
    !currentSnapshot.awayFromArrival
  ) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    homeRoam: false,
    inTransit: false,
    awayFromArrival: false,
    updatedAtMs: Date.now(),
  };
  emit();
}

/** Test-only helper to reset singleton state between unit tests. */
export function resetWorldArrivalStoreForTests(): void {
  currentSnapshot = createDefaultSnapshot();
  listeners.clear();
}
