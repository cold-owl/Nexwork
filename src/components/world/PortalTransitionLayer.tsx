import { useEffect, useRef, useState } from 'react';
import {
  portalTransitionController,
  type PortalTransitionSnapshot,
  type PortalTransitionState,
} from '../../lib/portalTransitionController';
import {
  computeFallbackPortalRect,
  createEmptyProjectedRect,
  easePortalExpansion,
  interpolatePortalRect,
  type ProjectedRect,
  type ViewportBounds,
} from '../../lib/portalProjection';

const TOP_BAR_HEIGHT_PX = 44;

function readWorkspaceViewport(): ViewportBounds {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  return {
    left: 0,
    top: TOP_BAR_HEIGHT_PX,
    width: Math.max(1, vw),
    height: Math.max(1, vh - TOP_BAR_HEIGHT_PX),
  };
}

/**
 * Screen-space DOM Portal Transition Layer (Diegetic Workspace Phase 2).
 *
 * Pure visual transition surface (NOT a duplicate application page, NOT CSS3D, NOT a screenshot).
 * Originates from the projected 3D physical display bounds and expands smoothly to mask the
 * single authoritative React router navigation underneath.
 *
 * Updates rect & opacity imperatively via refs on controller ticks to eliminate per-frame
 * React re-renders and avoid layout thrashing or expensive backdrop filters.
 */
export function PortalTransitionLayer() {
  const [snap, setSnap] = useState<PortalTransitionSnapshot>(() =>
    portalTransitionController.getSnapshot(),
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const latestRectRef = useRef<ProjectedRect>(createEmptyProjectedRect());
  const interpRectRef = useRef<ProjectedRect>(createEmptyProjectedRect());
  const stateRef = useRef<PortalTransitionState>(snap.state);
  const progressRef = useRef<number>(snap.progress);
  const reducedRef = useRef<boolean>(snap.reducedMotion);
  const routeReadyRef = useRef<boolean>(snap.routeReady);

  useEffect(() => {
    const applyGeometry = (
      state: PortalTransitionState,
      progress: number,
      reducedMotion: boolean,
    ) => {
      const panel = panelRef.current;
      const veil = veilRef.current;
      if (!panel || !veil) return;

      const vp = readWorkspaceViewport();
      const src =
        latestRectRef.current.valid
          ? latestRectRef.current
          : computeFallbackPortalRect(vp, interpRectRef.current);

      if (state === 'idle' || state === 'open' || state === 'cancelled') {
        panel.style.opacity = '0';
        veil.style.opacity = '0';
        return;
      }

      if (reducedMotion) {
        panel.style.left = `${vp.left}px`;
        panel.style.top = `${vp.top}px`;
        panel.style.width = `${vp.width}px`;
        panel.style.height = `${vp.height}px`;
        const fade = state === 'expanding' ? Math.sin(progress * Math.PI) : 0.85;
        panel.style.opacity = fade.toFixed(3);
        veil.style.opacity = (fade * 0.45).toFixed(3);
        return;
      }

      if (state === 'preparing' || state === 'approaching') {
        panel.style.left = `${src.left}px`;
        panel.style.top = `${src.top}px`;
        panel.style.width = `${src.width}px`;
        panel.style.height = `${src.height}px`;
        const alpha = state === 'preparing' ? 0.16 : 0.18 + progress * 0.42;
        panel.style.opacity = alpha.toFixed(3);
        veil.style.opacity = (progress * 0.22).toFixed(3);
        return;
      }

      if (state === 'expanding') {
        // 0..0.72 expands smoothly from projected display bounds to full workspace;
        // 0.78..1.0 gently fades away ONLY once the actual destination route is ready,
        // holding opaque while Suspense/chunk loading completes.
        const expandT = Math.min(1, progress / 0.72);
        const eased = easePortalExpansion(expandT);
        const r = interpolatePortalRect(src, vp, eased, interpRectRef.current);
        panel.style.left = `${r.left}px`;
        panel.style.top = `${r.top}px`;
        panel.style.width = `${r.width}px`;
        panel.style.height = `${r.height}px`;
        const fadeOut =
          routeReadyRef.current && progress > 0.78 ? 1 - (progress - 0.78) / 0.22 : 1;
        const opacity = (0.76 + expandT * 0.24) * fadeOut;
        panel.style.opacity = Math.max(0, opacity).toFixed(3);
        veil.style.opacity = Math.max(0, 0.3 + (expandT * 0.55 - (1 - fadeOut) * 0.85)).toFixed(3);
        return;
      }

      if (state === 'collapsing') {
        // Reverse expansion: quickly mask workspace, then shrink smoothly into projected display bounds
        const shrinkT = easePortalExpansion(Math.max(0, Math.min(1, 1 - progress)));
        const r = interpolatePortalRect(src, vp, 1 - shrinkT, interpRectRef.current);
        panel.style.left = `${r.left}px`;
        panel.style.top = `${r.top}px`;
        panel.style.width = `${r.width}px`;
        panel.style.height = `${r.height}px`;
        const alpha = progress > 0.15 ? 0.96 : progress / 0.15;
        panel.style.opacity = Math.max(0, alpha).toFixed(3);
        veil.style.opacity = Math.max(0, progress * 0.45).toFixed(3);
        return;
      }

      if (state === 'returning') {
        panel.style.left = `${src.left}px`;
        panel.style.top = `${src.top}px`;
        panel.style.width = `${src.width}px`;
        panel.style.height = `${src.height}px`;
        const alpha = Math.max(0, (1 - progress) * 0.48);
        panel.style.opacity = alpha.toFixed(3);
        veil.style.opacity = '0';
      }
    };

    let stateRafId = 0;
    const unsubState = portalTransitionController.subscribe((next) => {
      stateRef.current = next.state;
      progressRef.current = next.progress;
      reducedRef.current = next.reducedMotion;
      routeReadyRef.current = next.routeReady;
      if (next.originRect?.valid) {
        latestRectRef.current = { ...next.originRect };
      }
      if (next.state === 'idle' || next.state === 'open' || next.state === 'cancelled') {
        if (stateRafId) {
          cancelAnimationFrame(stateRafId);
          stateRafId = 0;
        }
        applyGeometry(next.state, next.progress, next.reducedMotion);
        setSnap(next);
        return;
      }
      setSnap(next);
      if (stateRafId) cancelAnimationFrame(stateRafId);
      stateRafId = requestAnimationFrame(() => {
        stateRafId = 0;
        applyGeometry(next.state, next.progress, next.reducedMotion);
      });
    });

    const unsubRect = portalTransitionController.onRectUpdate((rect) => {
      latestRectRef.current = { ...rect };
      applyGeometry(stateRef.current, progressRef.current, reducedRef.current);
    });

    const unsubProgress = portalTransitionController.onProgressUpdate((progress, state) => {
      stateRef.current = state;
      progressRef.current = progress;
      applyGeometry(state, progress, reducedRef.current);
    });

    const onResize = () => {
      if (stateRef.current === 'idle' || stateRef.current === 'open' || stateRef.current === 'cancelled') return;
      applyGeometry(stateRef.current, progressRef.current, reducedRef.current);
    };
    window.addEventListener('resize', onResize);

    return () => {
      if (stateRafId) cancelAnimationFrame(stateRafId);
      unsubState();
      unsubRect();
      unsubProgress();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const isRunning =
    snap.state === 'preparing' ||
    snap.state === 'approaching' ||
    snap.state === 'expanding' ||
    snap.state === 'collapsing' ||
    snap.state === 'returning';

  const substrateBg = snap.darkSubstrate ? '#151b24' : '#f4efe6';
  const inkColor = snap.darkSubstrate ? '#e8edf5' : '#1b1726';
  const mutedColor = snap.darkSubstrate ? 'rgba(232,237,245,0.58)' : 'rgba(27,23,38,0.55)';

  return (
    <div
      ref={rootRef}
      aria-hidden={!isRunning}
      data-testid="portal-transition-layer"
      data-portal-state={snap.state}
      data-portal-direction={snap.direction}
      data-portal-display-id={snap.displayId ?? ''}
      className={`fixed inset-0 z-40 overflow-hidden ${isRunning ? 'pointer-events-auto' : 'pointer-events-none'}`}
      style={{ display: isRunning ? 'block' : 'none' }}
    >
      {/* Subtle tinted atmosphere veil beneath expanding portal */}
      <div
        ref={veilRef}
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundColor: snap.darkSubstrate ? '#0b0f17' : '#e6dfd3',
          opacity: 0,
        }}
      />

      {/* Crisp architectural portal surface originating at projected 3D display bounds */}
      <div
        ref={panelRef}
        data-testid="portal-transition-surface"
        className="fixed box-border pointer-events-none flex flex-col justify-between overflow-hidden"
        style={{
          left: 0,
          top: TOP_BAR_HEIGHT_PX,
          width: 0,
          height: 0,
          opacity: 0,
          backgroundColor: substrateBg,
          border: `1.5px solid ${snap.accentHex}`,
          boxShadow: `inset 0 2px 0 0 ${snap.accentHex}`,
          willChange: 'left, top, width, height, opacity',
        }}
      >
        <div
          className="px-4 py-2 flex items-center justify-between border-b shrink-0"
          style={{
            borderColor: snap.darkSubstrate ? 'rgba(255,255,255,0.12)' : 'rgba(27,23,38,0.12)',
          }}
        >
          <span
            className="font-mono text-[10px] uppercase tracking-[0.14em] truncate"
            style={{ color: snap.accentHex }}
          >
            {snap.sectorCode || 'PORTAL'}
          </span>
          <span
            className="font-mono text-[10px] tracking-[0.04em] truncate ml-2"
            style={{ color: mutedColor }}
          >
            {snap.direction === 'close'
              ? 'Returning'
              : snap.waitingForRoute
                ? 'Loading destination'
                : 'Opening'}
          </span>
        </div>

        <div className="px-4 py-3 mt-auto">
          <div
            className="w-16 h-[2px] mb-2"
            style={{ backgroundColor: snap.accentHex }}
          />
          <p
            className="font-sans text-sm font-semibold tracking-tight truncate"
            style={{ color: inkColor }}
          >
            {snap.title}
          </p>
        </div>
      </div>
    </div>
  );
}
