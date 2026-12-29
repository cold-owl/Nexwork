import { ArrowUpRight, ChevronDown, ChevronUp, Compass } from 'lucide-react';
import {
  formatArchitecturalKindLabel,
  isValidAnchorFocusRoute,
  type InteriorAtriumSnapshot,
} from '../../lib/interiorAtriumAnchors';
import type { InteriorAnchorSpec } from '../../lib/nocturneChoreography';
import { SPATIAL_OVERLAY_Z } from '../../lib/spatialOverlayLayout';

export interface InteriorAtriumBaysPanelProps {
  snapshot: InteriorAtriumSnapshot;
  motionClass: string;
  focusClass: string;
  className?: string;
  onSelectAnchor: (anchor: InteriorAnchorSpec) => void;
  onOpenAnchorRoute: (route: string) => void;
}

export function InteriorAtriumBaysPanel({
  snapshot,
  motionClass,
  focusClass,
  className = 'w-[min(312px,calc(100vw-32px))] bg-[#0e1014] border border-[#3a414e] text-[#dfe3e8]',
  onSelectAnchor,
  onOpenAnchorRoute,
}: InteriorAtriumBaysPanelProps) {
  return (
    <div
      role="menu"
      aria-label="Interior atrium bays"
      data-testid="hud-atrium-bays-menu"
      className={className}
      style={{ zIndex: SPATIAL_OVERLAY_Z.hudRail + 5 }}
    >
      <div className="px-2.5 py-2 border-b border-[#252a33]">
        <p className="font-mono text-[8.5px] uppercase tracking-[0.11em] text-[#8c95a4]">
          Atrium bays · {snapshot.state}
        </p>
        <p className="mt-0.5 text-[10px] leading-snug text-[#b8c0cc]">
          {snapshot.interiorTheme}
        </p>
      </div>
      <div className="py-1 divide-y divide-[#1f242d] max-h-[min(320px,50vh)] overflow-y-auto">
        {snapshot.anchors.map((anchor) => {
          const isActive = snapshot.activeAnchorId === anchor.id;
          const focusRoute = isValidAnchorFocusRoute(anchor.focusRoute)
            ? anchor.focusRoute
            : null;
          return (
            <div
              key={anchor.id}
              className={`flex items-stretch ${isActive ? 'bg-[#1c222d]' : ''}`}
            >
              <button
                type="button"
                role="menuitem"
                aria-current={isActive ? 'location' : undefined}
                data-testid={`hud-atrium-anchor-${anchor.id}`}
                onClick={() => onSelectAnchor(anchor)}
                className={`min-w-0 flex-1 px-2.5 py-2 text-left cursor-pointer ${motionClass} ${focusClass} ${
                  isActive
                    ? 'text-[#f2f5f9]'
                    : 'text-[#d5dae2] hover:bg-[#191d24]'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-medium leading-tight truncate">
                    {anchor.label}
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.08em] text-[#848d9b] shrink-0">
                    {formatArchitecturalKindLabel(anchor.kind)}
                  </span>
                </span>
                <span className="block font-mono text-[8.5px] text-[#8c95a4] leading-snug mt-0.5">
                  {anchor.subtitle}
                </span>
              </button>
              {focusRoute ? (
                <button
                  type="button"
                  onClick={() => onOpenAnchorRoute(focusRoute)}
                  aria-label={`Open ${anchor.label} workspace`}
                  title={`Open workspace (${focusRoute})`}
                  data-testid={`hud-atrium-anchor-open-${anchor.id}`}
                  className={`px-2 border-l border-[#252a33] text-[#9aa3b1] hover:text-[#eef1f5] hover:bg-[#191d24] flex items-center justify-center cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface InteriorAtriumBaysMenuProps {
  snapshot: InteriorAtriumSnapshot;
  open: boolean;
  showPanel?: boolean;
  motionClass: string;
  focusClass: string;
  toggleRef: React.RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onSelectAnchor: (anchor: InteriorAnchorSpec) => void;
  onOpenAnchorRoute: (route: string) => void;
}

/**
 * Compact progressive-disclosure selector for a district's sculpted interior
 * atrium bays (`DISTRICT_ARCHITECTURE_SPECS`).
 *
 * Recovers the legacy anchor navigation capability without restoring the old
 * bottom atrium card panel, duplicate Exit button, or fake mini-workspaces.
 */
export function InteriorAtriumBaysMenu({
  snapshot,
  open,
  showPanel = true,
  motionClass,
  focusClass,
  toggleRef,
  onToggle,
  onSelectAnchor,
  onOpenAnchorRoute,
}: InteriorAtriumBaysMenuProps) {
  return (
    <div className="relative shrink-0">
      <button
        ref={toggleRef}
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="menu"
        data-testid="hud-atrium-bays-toggle"
        className={`min-h-[32px] px-2 inline-flex items-center gap-1 border border-[#2b313c] bg-[#14171d] hover:bg-[#1e232c] text-[#c8cfd9] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer ${motionClass} ${focusClass}`}
        title={snapshot.interiorTheme}
      >
        <Compass className="w-3 h-3 text-[#8c95a4]" aria-hidden="true" />
        <span>Bays</span>
        <span className="text-[#7e8796] tabular-nums">{snapshot.anchors.length}</span>
        {open ? (
          <ChevronDown className="w-3 h-3" aria-hidden="true" />
        ) : (
          <ChevronUp className="w-3 h-3" aria-hidden="true" />
        )}
      </button>

      {open && showPanel ? (
        <InteriorAtriumBaysPanel
          snapshot={snapshot}
          motionClass={motionClass}
          focusClass={focusClass}
          className="absolute left-0 bottom-9 w-[min(312px,calc(100vw-32px))] bg-[#0e1014] border border-[#3a414e] text-[#dfe3e8]"
          onSelectAnchor={onSelectAnchor}
          onOpenAnchorRoute={onOpenAnchorRoute}
        />
      ) : null}
    </div>
  );
}
