/**
 * NOCTURNE / NEXWORK — Unified Portal & World Display Lifecycle Coordinator.
 *
 * Pure deterministic TypeScript module (zero React / Three.js / DOM imports).
 * Guarantees that cancellation, failure, close, open completion, and external origin
 * clears always keep PortalTransitionController and WorldDisplayController synchronized
 * so no display can remain stuck in `'activating'` or `'selected'` state.
 */

import type { PortalTransitionController } from './portalTransitionController';
import type { WorldDisplayController } from './worldDisplayController';

export function bindPortalAndDisplayControllers(
  portal: PortalTransitionController,
  displays: WorldDisplayController,
): () => void {
  const unsubComplete = portal.onComplete((snap) => {
    if (snap.state === 'open' && snap.displayId) {
      displays.markSelected(snap.displayId);
    } else if (snap.state === 'idle') {
      displays.cancelActivation();
    }
  });

  const unsubCancel = portal.onCancel(() => {
    displays.cancelActivation();
  });

  const unsubFail = portal.onFail(() => {
    displays.cancelActivation();
  });

  const unsubClose = portal.onCloseView(() => {
    displays.closeWorkspace();
  });

  const unsubOriginCleared = portal.onOriginCleared(() => {
    displays.cancelActivation();
  });

  return () => {
    unsubComplete();
    unsubCancel();
    unsubFail();
    unsubClose();
    unsubOriginCleared();
  };
}
