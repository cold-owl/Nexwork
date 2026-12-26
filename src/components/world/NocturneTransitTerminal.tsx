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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && terminalStationId) {
        setTerminalStationId(null);
      }
    };

    window.addEventListener(NOCTURNE_OPEN_TERMINAL_EVENT, onOpenTerminal);
    window.addEventListener(NOCTURNE_TRANSIT_STATUS_EVENT, onStatus);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(NOCTURNE_OPEN_TERMINAL_EVENT, onOpenTerminal);
      window.removeEventListener(NOCTURNE_TRANSIT_STATUS_EVENT, onStatus);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [terminalStationId]);

  const board = (req: TransitBoardRequest) => {
    setTerminalStationId(null);
    setViewMode('district');
    updateRenderSettings({ cameraMode: 'first-person' });
    window.dispatchEvent(new CustomEvent<TransitBoardRequest>(NOCTURNE_BOARD_TRANSIT_EVENT, { detail: req }));
  };

  // Active in-transit ride strip (minimal hairline bar at bottom edge)
  if (journey?.active) {
    const pct = Math.round(journey.progress * 100);
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="active-transit-journey"
        className="pointer-events-auto fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-[min(460px,calc(100vw-2rem))] bg-[#090d14]/95 border border-white/15 px-5 py-3.5 text-[#eef2f9]"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <TrainFront className="w-4 h-4 text-[#a78bfa] shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase tracking-[0.08em] text-[#9aa9bf] truncate">
                {journey.lineName}
              </p>
              <p className="text-[13px] font-medium truncate">
                {journey.fromName} → {journey.toName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-[11px] text-[#cbd5e1] tabular-nums">
              {journey.etaSec}s
            </span>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSIT_SKIP_EVENT))}
              className="h-7 px-2.5 text-[11px] font-medium bg-white/10 hover:bg-white/20 text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <FastForward className="w-3 h-3" />
              Arrive
            </button>
          </div>
        </div>
        <div className="mt-2.5 h-[2px] w-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-[#38bdf8] transition-all duration-150"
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
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#06090f]/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) setTerminalStationId(null);
      }}
    >
      <div className="w-full max-w-[780px] max-h-[85vh] flex flex-col bg-[#0b0f17] border border-white/15 text-[#eef2f9]">
        {/* Architectural Station Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="inline-flex h-8 w-10 items-center justify-center font-mono text-xs font-bold text-[#090d14] shrink-0"
              style={{ backgroundColor: `#${currentStation.accentHex.toString(16).padStart(6, '0')}` }}
            >
              {currentStation.code}
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#8fa1b9]">
                Nocturne Transit Directory · Platform Terminal
              </p>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] truncate">
                {currentStation.name}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTerminalStationId(null)}
            aria-label="Close station terminal"
            className="w-8 h-8 flex items-center justify-center text-[#9aa9bf] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Departures Ticker */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-white/10 border-b border-white/10">
          {relevantTrains.length > 0 ? (
            relevantTrains.map((t) => (
              <div key={t.trainId} className="bg-[#0e131d] px-4 py-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#8fa1b9]">
                  <span>{t.lineId === 'core-loop' ? 'RING' : 'NORTH'}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums text-[#38bdf8]">
                    <Clock className="w-2.5 h-2.5" />
                    {t.stoppedAtStationId === currentStation.id ? 'BOARDING' : `${t.etaSec}s`}
                  </span>
                </div>
                <p className="mt-0.5 text-[12px] font-medium truncate">{t.nextStationName}</p>
              </div>
            ))
          ) : (
            <div className="col-span-full bg-[#0e131d] px-4 py-2.5 text-xs text-[#9aa9bf]">
              All maglev lines operating normally.
            </div>
          )}
        </div>

        {/* Destination Station Board */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          <div>
            <p className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#8fa1b9] mb-2.5">
              High-Speed Maglev Departures (Elevated Platform L2)
            </p>
            <div className="divide-y divide-white/10 border border-white/10">
              {MAGLEV_STATIONS.filter((s) => s.id !== currentStation.id).map((dest) => {
                const isDiscovered = discovered.has(dest.id);
                const sharedLine = dest.lines.some((l) => currentStation.lines.includes(l));
                return (
                  <div
                    key={dest.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 bg-[#0d121b] hover:bg-[#131b28] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-7 text-center font-mono text-[11px] font-bold py-0.5 text-[#090d14] shrink-0"
                        style={{ backgroundColor: `#${dest.accentHex.toString(16).padStart(6, '0')}` }}
                      >
                        {dest.code}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium truncate">{dest.name}</span>
                          {isDiscovered ? (
                            <span className="text-[10px] font-mono text-[#38bdf8]">visited</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-[#8fa1b9] truncate">
                          {sharedLine ? 'Direct elevated maglev' : 'Transfer via Central Nexus'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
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
                        className="h-8 px-3 bg-white/10 hover:bg-white/20 text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        Board Maglev
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {currentPodStop && (
            <div>
              <p className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#8fa1b9] mb-2.5">
                Direct Personal Rapid-Transit Pods (Plaza Level)
              </p>
              <div className="flex flex-wrap gap-2">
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
                      className="h-9 px-3.5 bg-[#121926] hover:bg-[#1a2436] border border-white/15 text-[12px] font-medium text-[#e2e8f0] inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <Compass className="w-3.5 h-3.5 text-[#38bdf8]" />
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
