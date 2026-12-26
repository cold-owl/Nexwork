import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWorld } from '../../app/WorldContext';
import { NocturneInteriorPanels } from './NocturneInteriorPanels';
import {
  NOCTURNE_CHOREOGRAPHY_EXIT_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  type SpatialInteractionStateSnapshot,
  type SpatialTransitionSnapshot,
} from '../../lib/nocturneEvents';
import type { ChoreographyState, InteriorAnchorSpec } from '../../lib/nocturneChoreography';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  DISTRICT_SPATIAL_THEMES,
  getTransitionTypeLabel,
} from '../../lib/spatialTransitionManager';

interface ChoreographyDetail {
  state: ChoreographyState;
  districtId: MasterplanDistrictId | null;
  anchorId: string | null;
}

/**
 * Unified host mounted inside the persistent SpatialWorldShell.
 *
 * - Renders `NocturneInteriorPanels` whenever the user is inside a megastructure
 *   atrium during explore mode (`reveal | engage | focus`), connecting the previously
 *   unmounted architectural interior bays directly to live world data and camera anchors.
 * - Renders a restrained, architectural transition hairline directly under the top bar
 *   strictly while a semantic spatial transition (`environmental`, `unfold`, `display`,
 *   `focused`, or `micro`) is actively moving or settling.
 * - Never renders backdrop-filter/blur over the WebGL canvas and never shows idle telemetry.
 */
export function SpatialInterfaceHost() {
  const navigate = useNavigate();
  const { workspaceMode, setWorkspaceMode, isProjectSanctuary, hudHidden } = useWorld();

  const [choreography, setChoreography] = useState<ChoreographyDetail>({
    state: 'explore',
    districtId: null,
    anchorId: null,
  });
  const [transition, setTransition] = useState<SpatialTransitionSnapshot | null>(null);
  const [activeInteraction, setActiveInteraction] = useState<SpatialInteractionStateSnapshot | null>(null);

  useEffect(() => {
    const onChoreography = (ev: Event) => {
      const detail = (ev as CustomEvent<ChoreographyDetail>).detail;
      if (!detail) return;
      setChoreography({
        state: detail.state,
        districtId: detail.districtId ?? null,
        anchorId: detail.anchorId ?? null,
      });
    };

    let clearTimer: number | null = null;
    const onTransition = (ev: Event) => {
      const detail = (ev as CustomEvent<SpatialTransitionSnapshot>).detail;
      if (!detail) return;
      if (clearTimer !== null) {
        window.clearTimeout(clearTimer);
        clearTimer = null;
      }
      if (detail.phase === 'idle' || detail.phase === 'complete') {
        setTransition(null);
        return;
      }
      setTransition(detail);
      // Failsafe auto-clear in case the source emits a single transitioning pulse
      clearTimer = window.setTimeout(() => {
        setTransition(null);
        clearTimer = null;
      }, detail.type === 'environmental' ? 1400 : 750);
    };

    let interactionTimer: number | null = null;
    const onInteraction = (ev: Event) => {
      const detail = (ev as CustomEvent<SpatialInteractionStateSnapshot>).detail;
      if (!detail) return;
      if (interactionTimer !== null) {
        window.clearTimeout(interactionTimer);
        interactionTimer = null;
      }
      if (detail.state === 'idle') {
        setActiveInteraction(null);
        return;
      }
      setActiveInteraction(detail);
      if (detail.state === 'activated' || detail.state === 'completed') {
        interactionTimer = window.setTimeout(() => {
          setActiveInteraction(null);
          interactionTimer = null;
        }, 900);
      }
    };

    window.addEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreography);
    window.addEventListener(NOCTURNE_TRANSITION_EVENT, onTransition);
    window.addEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
    return () => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      if (interactionTimer !== null) window.clearTimeout(interactionTimer);
      window.removeEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreography);
      window.removeEventListener(NOCTURNE_TRANSITION_EVENT, onTransition);
      window.removeEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
    };
  }, []);

  const handleSelectAnchor = useCallback(
    (anchor: InteriorAnchorSpec) => {
      if (!choreography.districtId) return;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_INTERIOR_ANCHOR_EVENT, {
          detail: { districtId: choreography.districtId, anchorId: anchor.id },
        }),
      );
      window.dispatchEvent(
        new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
          detail: {
            type: 'display',
            phase: 'transitioning',
            label: anchor.label,
            toDistrictId: choreography.districtId,
            progress: 0.35,
          },
        }),
      );
    },
    [choreography.districtId],
  );

  const handleExitPortal = useCallback(() => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_CHOREOGRAPHY_EXIT_EVENT));
  }, []);

  const handleTravelDistrict = useCallback((districtId: MasterplanDistrictId, enterImmediately: boolean) => {
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
        detail: { districtId, enterImmediately },
      }),
    );
  }, []);

  const handleOpenRoute = useCallback(
    (route: string) => {
      navigate(route);
      setWorkspaceMode('destination');
    },
    [navigate, setWorkspaceMode],
  );

  const showInteriorPanel =
    !hudHidden &&
    !isProjectSanctuary &&
    workspaceMode === 'explore' &&
    choreography.districtId !== null &&
    (choreography.state === 'reveal' ||
      choreography.state === 'engage' ||
      choreography.state === 'focus');

  const showTransitionBar =
    !hudHidden &&
    transition !== null &&
    (transition.phase === 'transitioning' || transition.phase === 'settling');

  const showHoverCue =
    !hudHidden &&
    !isProjectSanctuary &&
    workspaceMode === 'explore' &&
    activeInteraction !== null &&
    (activeInteraction.state === 'hover' || activeInteraction.state === 'activated');

  const accentHex = transition
    ? DISTRICT_SPATIAL_THEMES[transition.toDistrictId].accentHex
    : '#a855f7';

  return (
    <>
      {showTransitionBar && transition ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="spatial-transition-indicator"
          data-transition-type={transition.type}
          className="pointer-events-none fixed left-0 right-0 top-[48px] z-40"
        >
          <div className="h-[1.5px] w-full bg-white/8 overflow-hidden">
            <div
              className="h-full transition-[width] duration-200 motion-reduce:transition-none"
              style={{
                width: `${Math.max(12, Math.min(100, Math.round(transition.progress * 100)))}%`,
                backgroundColor: accentHex,
              }}
            />
          </div>
          <div className="flex justify-center mt-1.5 px-4">
            <span
              className="inline-flex items-center gap-2 px-3 py-0.5 font-mono text-[10px] tracking-[0.12em] uppercase text-[#eae5f2] bg-[#0b0d15]/92 border-b rounded-t-xs"
              style={{ borderColor: accentHex }}
            >
              <span style={{ color: accentHex }}>{getTransitionTypeLabel(transition.type)}</span>
              <span className="text-[#8d86a0]" aria-hidden="true">/</span>
              <span className="truncate max-w-[240px]">{transition.label}</span>
            </span>
          </div>
        </div>
      ) : null}

      {showHoverCue && activeInteraction ? (
        <div
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 bottom-[132px] sm:bottom-[92px] z-30 px-3.5 py-1 bg-[#0b0d15]/92 border-b border-accent/70 rounded-t-xs font-mono text-[10.5px] tracking-[0.06em] text-[#eae5f2]"
        >
          <span className="text-accent mr-2 uppercase">{activeInteraction.state === 'activated' ? 'Activating' : 'Interact'}</span>
          {activeInteraction.label}
        </div>
      ) : null}

      {showInteriorPanel && choreography.districtId ? (
        <NocturneInteriorPanels
          districtId={choreography.districtId}
          choreographyState={choreography.state}
          activeAnchorId={choreography.anchorId}
          onSelectAnchor={handleSelectAnchor}
          onExitPortal={handleExitPortal}
          onTravelDistrict={handleTravelDistrict}
          onOpenRoute={handleOpenRoute}
        />
      ) : null}
    </>
  );
}
