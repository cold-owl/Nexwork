import { useEffect, useMemo, useState } from 'react';
import {
  createViewportMetrics,
  type AdaptiveViewportMetrics,
} from '../lib/adaptiveWorkspace';
import {
  probeWorldInteractionSignals,
  resolveWorldAvailability,
  type WorldAvailabilityDecision,
  type WorldDesktopInteractionCapabilities,
  type WorldPointerCapabilities,
} from '../lib/worldAvailabilityPolicy';
import { useAdaptiveViewport } from './useAdaptiveViewport';

const POINTER_MEDIA_QUERIES = [
  '(pointer: fine)',
  '(pointer: coarse)',
  '(pointer: none)',
  '(any-pointer: fine)',
  '(any-hover: hover)',
  '(hover: hover)',
] as const;

interface InteractionSignalState {
  pointer: WorldPointerCapabilities;
  desktopInteraction: WorldDesktopInteractionCapabilities;
}

function readInteractionSignals(): InteractionSignalState {
  return probeWorldInteractionSignals();
}

function readViewportSnapshot(): AdaptiveViewportMetrics {
  if (typeof window === 'undefined') {
    return createViewportMetrics(1440, 900);
  }
  const vv = window.visualViewport;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const layoutW = window.innerWidth;
  const layoutH = window.innerHeight;
  return createViewportMetrics(layoutW, layoutH, {
    visualHeight: vv ? vv.height : layoutH,
    visualOffsetTop: vv ? vv.offsetTop : 0,
    coarsePointer: coarse,
  });
}

function sameSignals(a: InteractionSignalState, b: InteractionSignalState): boolean {
  return (
    a.pointer.primary === b.pointer.primary &&
    a.pointer.anyFinePointer === b.pointer.anyFinePointer &&
    a.pointer.anyHover === b.pointer.anyHover &&
    a.pointer.primaryHover === b.pointer.primaryHover &&
    a.desktopInteraction.hasKeyboard === b.desktopInteraction.hasKeyboard &&
    a.desktopInteraction.supportsPointerLock === b.desktopInteraction.supportsPointerLock
  );
}

/**
 * Synchronous non-hook check for initial mount guards (e.g. skipping WebGL probing
 * before React effects run on mobile-sized devices).
 */
export function getCurrentWorldAvailability(): WorldAvailabilityDecision {
  const viewport = readViewportSnapshot();
  const { pointer, desktopInteraction } = readInteractionSignals();
  return resolveWorldAvailability({ viewport, pointer, desktopInteraction });
}

/**
 * Reactive World availability decision backed by the pure policy resolver
 * and the single shared `useAdaptiveViewport()` tracker.
 */
export function useWorldAvailability(): WorldAvailabilityDecision {
  const viewport = useAdaptiveViewport();
  const [signals, setSignals] = useState<InteractionSignalState>(readInteractionSignals);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;

    const sync = () => {
      const next = readInteractionSignals();
      setSignals((prev) => (sameSignals(prev, next) ? prev : next));
    };

    const lists = POINTER_MEDIA_QUERIES.map((q) => window.matchMedia(q));
    for (const mq of lists) {
      mq.addEventListener?.('change', sync);
    }

    sync();

    return () => {
      for (const mq of lists) {
        mq.removeEventListener?.('change', sync);
      }
    };
  }, []);

  return useMemo(
    () =>
      resolveWorldAvailability({
        viewport,
        pointer: signals.pointer,
        desktopInteraction: signals.desktopInteraction,
      }),
    [viewport, signals],
  );
}
