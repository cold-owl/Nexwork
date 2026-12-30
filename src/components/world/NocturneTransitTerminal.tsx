import { useEffect, useState } from 'react';
import { ArrowRight, Clock, Compass, FastForward, TrainFront, X } from 'lucide-react';
import {
  NOCTURNE_BOARD_TRANSIT_EVENT,
  NOCTURNE_OPEN_TERMINAL_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  NOCTURNE_TRANSIT_SKIP_EVENT,
  NOCTURNE_TRANSIT_STATUS_EVENT,
  type TransitBoardRequest,
  type TransitJourneySnapshot,
  type TransitLiveStatusSnapshot,
} from '../../lib/nocturneEvents';
import {
  MAGLEV_STATIONS,
  PRT_POD_STOPS,
  getStationById,
} from '../../lib/nocturneTransit';
import { useWorld } from '../../app/WorldContext';
import { useSpatial } from '../../app/SpatialContext';
import { escapeArbiter } from '../../lib/inputArbitration';

/**
 * Diegetic Architectural Station Wall Terminal & Active Journey Indicator.
 *
 * NOT a permanent HUD, minimap, or fast-travel toolbar.
 * Invisible during exploration. Appears ONLY when:
 * 1) Player walks up to a physical Station Wall Terminal and presses [E]
 * 2) Player is actively riding inside a moving Maglev train or PRT Pod
 */
export default function NocturneTransitTerminal() {
  const { setViewMode } = useWorld();
  const { updateRenderSettings } = useSpatial();
  const [terminalStationId, setTerminalStationId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<TransitLiveStatusSnapshot | null>(null);
  const [journey, setJourney] = useState<TransitJourneySnapshot | null>(null);

  useEffect(() => {
    const onOpenTerminal = (e: Event) => {
      const id = (e as CustomEvent<{ stationId?: string }>).detail?.stationId;
      if (id) setTerminalStationId(id);
    };
    const onStatus = (e: Event) => {
      const detail = (e as CustomEvent<TransitLiveStatusSnapshot>).detail;
      if (detail) setLiveStatus(detail);
    };
    const onJourney = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      if (detail && detail.active) {
        setJourney(detail);
        setTerminalStationId(null);
      } else {
        setJourney(null);
      }
    };
    window.addEventListener(NOCTURNE_OPEN_TERMINAL_EVENT, onOpenTerminal);
    window.addEventListener(NOCTURNE_TRANSIT_STATUS_EVENT, onStatus);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    const unregisterEscape = terminalStationId
      ? escapeArbiter.register({
          id: 'nocturne-transit-terminal',
          priority: 'modal-dialog',
          isModalDialog: true,
          allowInEditable: true,
          handle: () => {
            setTerminalStationId(null);
            return true;
          },
        })
      : null;
    return () => {
      unregisterEscape?.();
      window.removeEventListener(NOCTURNE_OPEN_TERMINAL_EVENT, onOpenTerminal);
      window.removeEventListener(NOCTURNE_TRANSIT_STATUS_EVENT, onStatus);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    };
  }, [terminalStationId]);

  const board = (req: TransitBoardRequest) => {
    setTerminalStationId(null);
    setViewMode('district');
    updateRenderSettings({ cameraMode: 'first-person' });
    window.dispatchEvent(new CustomEvent<TransitBoardRequest>(NOCTURNE_BOARD_TRANSIT_EVENT, { detail: req }));
  };

  // Active in-transit ride strip (unboxed hairline datum rule at bottom edge)
  if (journey?.active) {
    const pct = Math.round(journey.progress * 100);
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="active-transit-journey"
        className="pointer-events-auto fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-[min(460px,calc(100vw-2rem))] bg-canvas/94 border-t border-b border-[var(--sketch-outline)]/40 px-4 py-3 text-ink"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <TrainFront className="w-4 h-4 text-accent shrink-0" />
            <div className="min-w-0">
              <p className="text-[10.5px] font-mono uppercase tracking-[0.08em] text-ink-muted truncate">
                {journey.lineName}
              </p>
              <p className="text-[13px] font-semibold truncate text-ink">
                {journey.fromName} → {journey.toName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-[11px] font-semibold text-ink-secondary tabular-nums">
              {journey.etaSec}s
            </span>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSIT_SKIP_EVENT))}
              className="h-8 px-3 rounded text-[11px] font-semibold bg-accent-solid hover:bg-accent-solid-hover text-white inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <FastForward className="w-3 h-3" />
              Arrive
            </button>
          </div>
        </div>
        <div className="mt-2.5 h-1 w-full bg-canvas-subtle overflow-hidden">
          <div
            className="h-full bg-accent transition-all duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  if (!terminalStationId) return null;

  const currentStation = getStationById(terminalStationId);
  if (!currentStation) return null;

  const currentPodStop = PRT_POD_STOPS.find((p) => p.stationId === currentStation.id);
  const discovered = new Set(liveStatus?.discoveredStationIds ?? [currentStation.id]);
  const relevantTrains = (liveStatus?.trains ?? []).slice(0, 4);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${currentStation.name} Transit Terminal`}
      data-testid="station-transit-terminal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#1e1a2e]/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) setTerminalStationId(null);
      }}
    >
      <div className="w-full max-w-[780px] max-h-[85vh] flex flex-col bg-canvas sketch-paper-bg text-ink border-t-2 border-b-2 border-[var(--sketch-outline)] overflow-hidden">
        {/* Open Timetable Header */}
        <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="font-mono text-xs font-bold tracking-wider pb-0.5 border-b-2 shrink-0 text-ink"
              style={{ borderColor: `#${currentStation.accentHex.toString(16).padStart(6, '0')}` }}
            >
              {currentStation.code}
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.12em] text-ink-muted">
                Nocturne Transit Directory · Platform Terminal
              </p>
              <h2 className="text-[18px] font-display font-bold tracking-[-0.02em] truncate text-ink">
                {currentStation.name}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTerminalStationId(null)}
            aria-label="Close station terminal"
            className="w-10 h-10 flex items-center justify-center text-ink-secondary hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Departures Datum Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line border-b border-line bg-canvas-subtle/40">
          {relevantTrains.length > 0 ? (
            relevantTrains.map((t) => (
              <div key={t.trainId} className="px-4 py-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono font-semibold text-ink-muted">
                  <span>{t.lineId === 'core-loop' ? 'RING' : 'NORTH'}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums text-accent">
                    <Clock className="w-2.5 h-2.5" />
                    {t.stoppedAtStationId === currentStation.id ? 'BOARDING' : `${t.etaSec}s`}
                  </span>
                </div>
                <p className="mt-0.5 text-[12px] font-semibold truncate text-ink">{t.nextStationName}</p>
              </div>
            ))
          ) : (
            <div className="col-span-full px-6 py-2.5 text-xs text-ink-secondary">
              All maglev lines operating normally.
            </div>
          )}
        </div>

        {/* Destination Station Board */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          <div>
            <p className="text-[10.5px] font-mono font-bold uppercase tracking-[0.12em] text-ink-muted pb-2 border-b border-line">
              High-Speed Maglev Departures · Elevated Platform L2
            </p>
            <div className="divide-y divide-line">
              {MAGLEV_STATIONS.filter((s) => s.id !== currentStation.id).map((dest) => {
                const isDiscovered = discovered.has(dest.id);
                const sharedLine = dest.lines.some((l) => currentStation.lines.includes(l));
                return (
                  <div
                    key={dest.id}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-9 text-left font-mono text-[11px] font-bold pb-0.5 border-b-2 text-ink shrink-0"
                        style={{ borderColor: `#${dest.accentHex.toString(16).padStart(6, '0')}` }}
                      >
                        {dest.code}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold truncate text-ink">{dest.name}</span>
                          {isDiscovered ? (
                            <span className="text-[10px] font-mono font-semibold text-accent">visited</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-ink-muted truncate">
                          {sharedLine ? 'Direct elevated maglev' : 'Transfer via Central Nexus'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        board({
                          mode: 'maglev',
                          fromStationId: currentStation.id,
                          toStationId: dest.id,
                          lineId: dest.lines[0],
                        })
                      }
                      className="h-9 px-3 rounded bg-accent-solid hover:bg-accent-solid-hover text-[11.5px] font-semibold text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Board
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {currentPodStop && (
            <div>
              <p className="text-[10.5px] font-mono font-bold uppercase tracking-[0.12em] text-ink-muted pb-2 border-b border-line">
                Direct Personal Rapid-Transit Pods · Plaza Level
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2">
                {currentPodStop.connectedStopIds.map((targetStopId) => {
                  const targetStop = PRT_POD_STOPS.find((p) => p.id === targetStopId);
                  const targetSt = targetStop ? getStationById(targetStop.stationId) : undefined;
                  if (!targetSt) return null;
                  return (
                    <button
                      key={targetStopId}
                      type="button"
                      onClick={() =>
                        board({
                          mode: 'pod',
                          fromStationId: currentStation.id,
                          toStationId: targetSt.id,
                        })
                      }
                      className="h-9 border-b border-[var(--sketch-outline)]/40 hover:border-accent text-[12px] font-semibold text-ink hover:text-accent inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <Compass className="w-3.5 h-3.5 text-accent" />
                      Pod to {targetSt.shortName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
