import { useEffect, useRef, type ReactNode } from 'react';
import { Compass, Maximize2, Minimize2, X } from 'lucide-react';
import {
  TOP_BAR_HEIGHT_PX,
  computeWorkspaceContainerHeightPx,
  resolveWorkspaceEscapeAction,
  type AdaptiveViewportMetrics,
  type AdaptiveWorkspaceLayoutSpec,
  type WorkspaceControlIdentity,
} from '../../lib/adaptiveWorkspace';
import { escapeArbiter } from '../../lib/inputArbitration';

interface AdaptiveWorkspaceHostProps {
  layout: AdaptiveWorkspaceLayoutSpec;
  viewport: AdaptiveViewportMetrics;
  identity: WorkspaceControlIdentity;
  districtLabel: string;
  masterplanDistrict: string;
  spatialPresentation: string;
  portalState: string;
  explicitFocus: boolean;
  onToggleExplicitFocus: () => void;
  onReturnToWorld: () => void;
  onCancelPortal: () => void;
  /** True while Phase 2 portal transition is animating */
  portalActive: boolean;
  /** Focus `<main>` automatically when opened from a portal display (skip on direct URL load) */
  shouldFocusOnOpen: boolean;
  /** Keep host mounted while exploring the 3D world without capturing focus or input */
  isVisible?: boolean;
  /** Optional loading / error message surface */
  statusBanner?: ReactNode;
  children: ReactNode;
}

/**
 * Shared Adaptive Workspace Host (Diegetic Workspace Phase 3).
 *
 * Wraps the SINGLE authoritative React Router route tree across three presentation modes:
 *   - `immersive` (Desktop): Architectural surface framed inside the live 3D room.
 *   - `adaptive`  (Tablet):  Expanded footprint with touch-friendly controls.
 *   - `focused`   (Mobile / WebGL fallback / explicit focus): Full-screen dynamic-viewport surface.
 *
 * Zero duplicate route trees, zero rounded dashboard cards, zero heavy backdrop blur,
 * zero manual DOM reparenting. All world input is cleanly isolated while open.
 */
export function AdaptiveWorkspaceHost({
  layout,
  viewport,
  identity,
  districtLabel,
  masterplanDistrict,
  spatialPresentation,
  portalState,
  explicitFocus,
  onToggleExplicitFocus,
  onReturnToWorld,
  onCancelPortal,
  portalActive,
  shouldFocusOnOpen,
  isVisible = true,
  statusBanner,
  children,
}: AdaptiveWorkspaceHostProps) {
  const hostRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const priorFocusRef = useRef<HTMLElement | null>(null);
  const wasVisibleRef = useRef<boolean>(false);

  const containerHeightPx = computeWorkspaceContainerHeightPx(viewport, TOP_BAR_HEIGHT_PX);
  const isFramed = !layout.fullBleed;

  // Capture focus when becoming visible from a portal trigger & restore when hiding/unmounting
  useEffect(() => {
    const justShown = isVisible && !wasVisibleRef.current;
    const justHidden = !isVisible && wasVisibleRef.current;
    wasVisibleRef.current = isVisible;

    if (justShown) {
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement && activeEl !== document.body) {
        priorFocusRef.current = activeEl;
      }
      if (shouldFocusOnOpen) {
        const raf = window.requestAnimationFrame(() => {
          const mainEl = document.getElementById('main-content');
          if (mainEl) {
            mainEl.focus({ preventScroll: true });
          } else {
            surfaceRef.current?.focus({ preventScroll: true });
          }
        });
        return () => {
          window.cancelAnimationFrame(raf);
        };
      }
    }

    if (justHidden) {
      const prev = priorFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      } else if (hostRef.current?.contains(document.activeElement)) {
        document.querySelector<HTMLElement>('[data-testid="draftwork-world-root"]')?.focus?.({
          preventScroll: true,
        });
      }
    }

    return undefined;
  }, [isVisible, shouldFocusOnOpen]);

  useEffect(() => {
    return () => {
      const prev = priorFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, []);

  // Scoped Escape key handling via authoritative arbiter: portal cancellation outranks workspace close
  useEffect(() => {
    if (!isVisible && !portalActive) return;
    const cleanups: Array<() => void> = [];
    if (portalActive) {
      cleanups.push(
        escapeArbiter.register({
          id: 'adaptive-workspace-portal',
          priority: 'portal-transition',
          handle: (ctx) => {
            const action = resolveWorkspaceEscapeAction({
              key: ctx.key,
              code: ctx.code,
              workspaceOpen: false,
              portalActive: true,
              isEditable: Boolean(ctx.isEditable),
              hasOpenDialog: Boolean(ctx.hasExternalDialog),
              defaultPrevented: ctx.defaultPrevented,
            });
            if (action === 'cancel-portal') {
              onCancelPortal();
              return true;
            }
            return false;
          },
        }),
      );
    }
    if (isVisible) {
      cleanups.push(
        escapeArbiter.register({
          id: 'adaptive-workspace-panel',
          priority: 'workspace-panel',
          handle: (ctx) => {
            const action = resolveWorkspaceEscapeAction({
              key: ctx.key,
              code: ctx.code,
              workspaceOpen: true,
              portalActive: false,
              isEditable: Boolean(ctx.isEditable),
              hasOpenDialog: Boolean(ctx.hasExternalDialog),
              defaultPrevented: ctx.defaultPrevented,
            });
            if (action === 'close-workspace') {
              onReturnToWorld();
              return true;
            }
            return false;
          },
        }),
      );
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [isVisible, portalActive, onCancelPortal, onReturnToWorld]);

  // Stop wheel / pointer / touch events on the open workspace frame from leaking to the world canvas
  const stopWorldLeak = (e: { stopPropagation: () => void }) => {
    if (!isVisible) return;
    e.stopPropagation();
  };

  return (
    <section
      ref={hostRef}
      aria-label={`${districtLabel} workspace`}
      aria-hidden={!isVisible}
      inert={!isVisible}
      data-testid="adaptive-workspace-host"
      data-workspace-hidden={isVisible ? 'false' : 'true'}
      data-workspace-presentation={layout.mode}
      data-workspace-source={identity.source}
      data-workspace-display-id={identity.displayId ?? ''}
      data-workspace-keyboard-open={viewport.keyboardOpen ? 'true' : 'false'}
      data-spatial-presentation={spatialPresentation}
      data-masterplan-district={masterplanDistrict}
      data-portal-state={portalState}
      className="fixed z-20 inset-x-0 flex flex-col items-center justify-center overflow-hidden text-ink pointer-events-none"
      style={{
        top: `${TOP_BAR_HEIGHT_PX + viewport.visualOffsetTop}px`,
        height: `${containerHeightPx}px`,
        paddingLeft: isFramed ? `${layout.gutterX}px` : 'env(safe-area-inset-left, 0px)',
        paddingRight: isFramed ? `${layout.gutterX}px` : 'env(safe-area-inset-right, 0px)',
        paddingTop: isFramed ? `${layout.gutterTop}px` : '0px',
        paddingBottom: isFramed ? `${layout.gutterBottom}px` : 'env(safe-area-inset-bottom, 0px)',
        visibility: isVisible ? 'visible' : 'hidden',
      }}
    >
      {/* Subtle architectural vignette framing the live 3D room (zero heavy blur, zero click capture when outside) */}
      {isVisible && isFramed && layout.showSurroundingWorld ? (
        <div
          aria-hidden="true"
          className="fixed inset-x-0 bottom-0 pointer-events-none"
          style={{
            top: `${TOP_BAR_HEIGHT_PX}px`,
            background:
              'radial-gradient(ellipse at center, rgba(16, 18, 30, 0.04) 40%, rgba(16, 18, 30, 0.24) 100%)',
          }}
        />
      ) : null}

      {/* Rectilinear architectural workspace plane (no rounded cards, no glassmorphism) */}
      <div
        ref={surfaceRef}
        tabIndex={isVisible ? -1 : undefined}
        data-testid="adaptive-workspace-surface"
        onWheel={stopWorldLeak}
        onPointerDown={stopWorldLeak}
        onTouchStart={stopWorldLeak}
        className={`relative flex flex-col w-full h-full min-h-0 overflow-hidden bg-canvas select-text touch-pan-y focus:outline-none ${
          isVisible ? 'pointer-events-auto' : 'pointer-events-none'
        } ${
          isFramed
            ? 'border border-[var(--sketch-outline)]/38 shadow-[0_22px_58px_rgba(14,16,30,0.28)] dark:shadow-[0_26px_70px_rgba(0,0,0,0.58)]'
            : 'border-t-0'
        } ${layout.reducedMotion ? '' : 'transition-[max-width,box-shadow] duration-200 ease-out'}`}
        style={{
          maxWidth: layout.maxWidthPx !== null ? `${layout.maxWidthPx}px` : '100%',
        }}
      >
        {/* Subtle 2px room-accent edge light along the top architectural datum */}
        <span
          aria-hidden="true"
          className="block h-[2px] w-full shrink-0"
          style={{ backgroundColor: identity.accentHex }}
        />

        {/* Integrated architectural workspace control strip — never overlaps scrolling page content */}
        <div
          data-testid="workspace-control-bar"
          className="relative z-20 shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 border-b border-[var(--sketch-outline)]/22 bg-[var(--bg-secondary)]"
          style={{ minHeight: `${layout.controlBarHeightPx}px` }}
        >
          <div className="min-w-0 flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 shrink-0"
              style={{ backgroundColor: identity.accentHex }}
              aria-hidden="true"
            />
            {identity.sectorCode ? (
              <span
                className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] shrink-0"
                style={{ color: identity.accentHex }}
              >
                {identity.sectorCode}
              </span>
            ) : null}
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted truncate hidden sm:inline">
              {identity.bayLabel}
            </span>
            <span aria-hidden="true" className="text-ink-muted/50 hidden sm:inline text-xs">
              /
            </span>
            <span className="text-[12px] font-semibold text-ink truncate">
              {identity.title || identity.roomName}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Desktop/Tablet explicit Focus / Frame toggle */}
            {viewport.width >= 640 && layout.showSurroundingWorld ? (
              <button
                type="button"
                data-testid="workspace-focus-toggle"
                onClick={onToggleExplicitFocus}
                aria-pressed={explicitFocus}
                aria-label={explicitFocus ? 'Show surrounding 3D room frame' : 'Expand workspace to full screen'}
                title={explicitFocus ? 'Framed room view' : 'Expand workspace'}
                className="min-h-[36px] min-w-[36px] px-2 text-ink-secondary hover:text-ink inline-flex items-center justify-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                {explicitFocus ? (
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden lg:inline">{explicitFocus ? 'Frame' : 'Expand'}</span>
              </button>
            ) : null}

            {/* Primary return-to-room / return-to-world control */}
            {layout.showReturnControl ? (
              <button
                type="button"
                data-testid="portal-return-button"
                onClick={onReturnToWorld}
                aria-label={identity.source === 'portal' ? 'Return to room display' : 'Return to 3D world'}
                className={`min-h-[36px] px-2.5 border border-[var(--sketch-outline)]/30 hover:border-accent bg-canvas text-ink font-mono text-[10px] font-semibold uppercase tracking-[0.09em] inline-flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                  layout.mode === 'focused' ? 'min-h-[40px]' : ''
                }`}
              >
                <Compass className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                <span>{identity.source === 'portal' ? 'Return to room' : 'World'}</span>
              </button>
            ) : null}

            {/* Explicit close / collapse button on desktop & tablet */}
            {layout.mode !== 'focused' && layout.showReturnControl ? (
              <button
                type="button"
                data-testid="workspace-close-button"
                onClick={onReturnToWorld}
                aria-label="Close workspace"
                title="Close workspace (Esc)"
                className="min-h-[36px] min-w-[36px] text-ink-secondary hover:text-ink inline-flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {statusBanner ? <div className="shrink-0">{statusBanner}</div> : null}

        {/* Single authoritative room stage + live route tree */}
        <div className="flex-1 min-h-0 flex flex-col w-full overflow-hidden">
          {children}
        </div>
      </div>
    </section>
  );
}
