import { useEffect, useState } from 'react';
import {
  createViewportMetrics,
  type AdaptiveViewportMetrics,
} from '../lib/adaptiveWorkspace';

function readCurrentViewport(): AdaptiveViewportMetrics {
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

function sameMetrics(a: AdaptiveViewportMetrics, b: AdaptiveViewportMetrics): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.visualHeight === b.visualHeight &&
    a.visualOffsetTop === b.visualOffsetTop &&
    a.portrait === b.portrait &&
    a.keyboardOpen === b.keyboardOpen &&
    a.coarsePointer === b.coarsePointer
  );
}

/**
 * Single deduplicated viewport & VisualViewport tracker for the Adaptive Workspace Host.
 * Responds smoothly to window resize, browser zoom, orientation changes, mobile browser
 * chrome changes, and virtual keyboard appearance without triggering renderer rebuilds.
 */
export function useAdaptiveViewport(): AdaptiveViewportMetrics {
  const [metrics, setMetrics] = useState<AdaptiveViewportMetrics>(readCurrentViewport);

  useEffect(() => {
    let rafId = 0;

    const flush = () => {
      rafId = 0;
      const next = readCurrentViewport();
      setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
    };

    const schedule = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(flush);
    };

    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('orientationchange', schedule, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule, { passive: true });
    vv?.addEventListener('scroll', schedule, { passive: true });
    const pointerMq = window.matchMedia?.('(pointer: coarse)');
    pointerMq?.addEventListener?.('change', schedule);

    // Sync once after mount in case initial SSR/hydration size differed
    flush();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      pointerMq?.removeEventListener?.('change', schedule);
    };
  }, []);

  return metrics;
}
