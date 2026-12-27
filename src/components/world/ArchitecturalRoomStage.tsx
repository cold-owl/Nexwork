import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Compass } from 'lucide-react';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  getConcreteNavigationRoute,
  getEndpointRoomsByDistrict,
  type SpatialEndpointRoom,
} from '../../lib/nocturneEndpointRegistry';
import { NOCTURNE_ROOM_TRAVEL_EVENT } from '../../lib/nocturneEvents';

interface ArchitecturalRoomStageProps {
  districtId: MasterplanDistrictId;
  bayLabel: string;
  currentRoom: SpatialEndpointRoom;
  panelAccent: string;
  economyLabel: string | null;
  isFocused: boolean;
  onExploreCity: () => void;
  noticeBanner: ReactNode;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  footer: ReactNode;
  children: ReactNode;
}

/**
 * District-specific subtle hand-inked architectural elevation linework
 * embedded directly behind the room wall surface (no text watermarks,
 * pure structural geometry matching the existing sketchbook identity).
 */
function DistrictWallElevation({
  districtId,
  accent,
}: {
  districtId: MasterplanDistrictId;
  accent: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.11] dark:opacity-[0.14]"
      viewBox="0 0 900 720"
      preserveAspectRatio="xMidYMin slice"
      fill="none"
    >
      {/* Shared upper cornice frieze & lower dado wainscot rail */}
      <line x1="0" y1="54" x2="900" y2="54" stroke="var(--sketch-outline)" strokeWidth="2" />
      <line x1="0" y1="62" x2="900" y2="62" stroke="var(--sketch-outline)" strokeWidth="1" />
      <line x1="0" y1="646" x2="900" y2="646" stroke="var(--sketch-outline)" strokeWidth="2" />
      <line x1="0" y1="654" x2="900" y2="654" stroke="var(--sketch-outline)" strokeWidth="1" />

      {districtId === 'the-academy' && (
        <>
          {/* Grand arched library bays & coffered skylight clerestory */}
          <path d="M70 646 V210 A120 120 0 0 1 310 210 V646" stroke="var(--sketch-outline)" strokeWidth="2" />
          <path d="M330 646 V210 A120 120 0 0 1 570 210 V646" stroke="var(--sketch-outline)" strokeWidth="2" />
          <path d="M590 646 V210 A120 120 0 0 1 830 210 V646" stroke="var(--sketch-outline)" strokeWidth="2" />
          <path d="M92 646 V218 A98 98 0 0 1 288 218 V646" stroke={accent} strokeWidth="1.2" />
          <path d="M352 646 V218 A98 98 0 0 1 548 218 V646" stroke={accent} strokeWidth="1.2" />
          <path d="M612 646 V218 A98 98 0 0 1 808 218 V646" stroke={accent} strokeWidth="1.2" />
          {/* Horizontal bookshelf datum lines inside outer bays */}
          {[280, 340, 400, 460, 520, 580].map((y) => (
            <g key={y}>
              <line x1="92" y1={y} x2="288" y2={y} stroke="var(--sketch-outline)" strokeWidth="1" strokeDasharray="6 4" />
              <line x1="612" y1={y} x2="808" y2={y} stroke="var(--sketch-outline)" strokeWidth="1" strokeDasharray="6 4" />
            </g>
          ))}
        </>
      )}

      {districtId === 'project-district' && (
        <>
          {/* Drafting studio exposed timber truss & blueprint cross-bracing */}
          <line x1="0" y1="150" x2="900" y2="150" stroke="var(--sketch-outline)" strokeWidth="2" />
          {[0, 150, 300, 450, 600, 750].map((x) => (
            <g key={x}>
              <line x1={x} y1="62" x2={x + 150} y2="150" stroke="var(--sketch-outline)" strokeWidth="1.2" />
              <line x1={x + 150} y1="62" x2={x} y2="150" stroke="var(--sketch-outline)" strokeWidth="1.2" />
              <line x1={x + 75} y1="150" x2={x + 75} y2="646" stroke="var(--sketch-outline)" strokeWidth="1" strokeDasharray="5 7" />
            </g>
          ))}
          <rect x="64" y="190" width="772" height="420" stroke={accent} strokeWidth="1.2" strokeDasharray="10 6" />
        </>
      )}

      {districtId === 'observatory' && (
        <>
          {/* Astrolabe rotunda dome ribs & meridian ring */}
          <circle cx="450" cy="340" r="240" stroke="var(--sketch-outline)" strokeWidth="1.8" />
          <circle cx="450" cy="340" r="185" stroke={accent} strokeWidth="1.2" strokeDasharray="8 6" />
          <ellipse cx="450" cy="340" rx="240" ry="90" stroke="var(--sketch-outline)" strokeWidth="1.2" />
          <ellipse cx="450" cy="340" rx="90" ry="240" stroke="var(--sketch-outline)" strokeWidth="1.2" />
          <line x1="210" y1="340" x2="690" y2="340" stroke="var(--sketch-outline)" strokeWidth="1" />
          <line x1="450" y1="62" x2="450" y2="646" stroke="var(--sketch-outline)" strokeWidth="1" />
        </>
      )}

      {districtId === 'archive' && (
        <>
          {/* Vaulted reading room niches */}
          {[40, 250, 460, 670].map((x) => (
            <g key={x}>
              <path d={`M${x} 646 V175 Q${x + 95} 85 ${x + 190} 175 V646`} stroke="var(--sketch-outline)" strokeWidth="1.8" />
              <line x1={x + 18} y1="240" x2={x + 172} y2="240" stroke={accent} strokeWidth="1" />
              <line x1={x + 18} y1="340" x2={x + 172} y2="340" stroke="var(--sketch-outline)" strokeWidth="0.9" />
              <line x1={x + 18} y1="440" x2={x + 172} y2="440" stroke="var(--sketch-outline)" strokeWidth="0.9" />
              <line x1={x + 18} y1="540" x2={x + 172} y2="540" stroke="var(--sketch-outline)" strokeWidth="0.9" />
            </g>
          ))}
        </>
      )}

      {districtId === 'exchange' && (
        <>
          {/* Symmetrical coffered reserve hall bays */}
          <rect x="44" y="96" width="240" height="516" stroke="var(--sketch-outline)" strokeWidth="1.8" />
          <rect x="330" y="96" width="240" height="516" stroke={accent} strokeWidth="1.6" />
          <rect x="616" y="96" width="240" height="516" stroke="var(--sketch-outline)" strokeWidth="1.8" />
          {[180, 260, 340, 420, 500].map((y) => (
            <line key={y} x1="44" y1={y} x2="856" y2={y} stroke="var(--sketch-outline)" strokeWidth="0.9" strokeDasharray="3 5" />
          ))}
        </>
      )}

      {(districtId === 'central-nexus' ||
        districtId === 'task-court' ||
        districtId === 'commons' ||
        districtId === 'frontier') && (
        <>
          {/* Fluted colonnade pilasters framing arched wall bays */}
          {[42, 240, 438, 636, 834].map((x) => (
            <g key={x}>
              <rect x={x} y="62" width="24" height="584" stroke="var(--sketch-outline)" strokeWidth="1.6" />
              <line x1={x + 8} y1="62" x2={x + 8} y2="646" stroke="var(--sketch-outline)" strokeWidth="0.8" />
              <line x1={x + 16} y1="62" x2={x + 16} y2="646" stroke="var(--sketch-outline)" strokeWidth="0.8" />
            </g>
          ))}
          {[66, 264, 462, 660].map((x) => (
            <path key={x} d={`M${x} 240 A87 87 0 0 1 ${x + 174} 240`} stroke={accent} strokeWidth="1.4" />
          ))}
          <line x1="66" y1="240" x2="834" y2="240" stroke="var(--sketch-outline)" strokeWidth="1" strokeDasharray="6 5" />
        </>
      )}
    </svg>
  );
}

/**
 * Architectural Room Stage — integrates the workspace directly into a
 * richly structured 2.5D illustrated room wall (pilasters, frieze inscription,
 * sibling room doorway arches, district elevation geometry, timber dado sill)
 * instead of floating a detached webpage panel beside the 3D scene.
 */
export function ArchitecturalRoomStage({
  districtId,
  bayLabel,
  currentRoom,
  panelAccent,
  economyLabel,
  isFocused,
  onExploreCity,
  noticeBanner,
  scrollRef,
  footer,
  children,
}: ArchitecturalRoomStageProps) {
  const districtRooms = getEndpointRoomsByDistrict(districtId);
  // Show a concise architectural doorway corridor (skip duplicate academy chambers — Academy embeds its own 10 doorway alcoves!)
  const showBuildingDoorways = districtId !== 'the-academy' && districtRooms.length > 1;
  const visibleDoorways = showBuildingDoorways ? districtRooms.slice(0, 8) : [];

  const handleEnterDoorway = (room: SpatialEndpointRoom) => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, { detail: { roomId: room.roomId } }));
  };

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Subtle architectural elevation linework inscribed right into the room wall */}
      <DistrictWallElevation districtId={districtId} accent={panelAccent} />

      {/* Warm diagonal sunlit light shaft spilling across the plastered wall from the left arched gallery window */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(112deg, rgba(255,246,214,0.22) 0%, rgba(255,246,214,0.08) 28%, rgba(255,246,214,0) 56%, rgba(34,28,51,0.06) 100%)',
        }}
      />

      {/* Left fluted limestone pilaster tying the room wall directly to the arched gallery window */}
      {!isFocused ? (
        <div
          aria-hidden="true"
          className="hidden lg:flex flex-col justify-between items-center pointer-events-none absolute left-0 top-0 bottom-0 w-[18px] border-r-2 border-[var(--sketch-outline)]/38 bg-[var(--bg-secondary)] z-10 shadow-[2px_0_12px_rgba(34,28,51,0.08)]"
        >
          <span className="w-full h-4 border-b-2 border-[var(--sketch-outline)]/45 bg-[#b88b4a]/35" />
          <div className="flex-1 w-full flex justify-evenly py-2">
            <span className="w-[1px] h-full bg-[var(--sketch-outline)]/22" />
            <span className="w-[1px] h-full bg-[var(--sketch-outline)]/22" />
          </div>
          <span className="w-full h-6 border-t-2 border-[var(--sketch-outline)]/40" style={{ backgroundColor: `${panelAccent}28` }} />
        </div>
      ) : null}

      {/* Right fluted limestone corner pilaster closing the room composition */}
      <div
        aria-hidden="true"
        className="hidden md:flex flex-col justify-between items-center pointer-events-none absolute right-0 top-0 bottom-0 w-[14px] border-l-2 border-[var(--sketch-outline)]/30 bg-[var(--bg-secondary)]/85 z-10"
      >
        <span className="w-full h-4 border-b-2 border-[var(--sketch-outline)]/38 bg-[#b88b4a]/28" />
        <span className="w-[1px] flex-1 bg-[var(--sketch-outline)]/18 my-2" />
        <span className="w-full h-6 border-t-2 border-[var(--sketch-outline)]/35 bg-[var(--surface)]/70" />
      </div>

      {/* Top Architectural Frieze & Wall Inscription Signage Beam */}
      <div className={`relative z-10 border-b-2 border-[var(--sketch-outline)]/32 bg-[var(--bg-secondary)]/78 shrink-0 ${!isFocused ? 'lg:pl-[18px] md:pr-[14px]' : 'md:pr-[14px]'}`}>
        {/* Accent cornice molding line */}
        <span
          aria-hidden="true"
          className="block h-[3px] w-full"
          style={{ backgroundColor: panelAccent }}
        />

        <div className="px-4 sm:px-6 lg:px-7 py-2 flex items-center justify-between gap-3">
          {/* Carved room plaque / brass-pinned wall signage */}
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="hidden sm:inline-block w-1.5 h-1.5 rounded-full shrink-0 border border-[var(--sketch-outline)]/50"
              style={{ backgroundColor: '#c9834b' }}
            />
            <div className="font-mono text-[10px] tracking-[0.08em] uppercase text-ink-muted truncate flex items-center gap-1.5 min-w-0">
              <span style={{ color: panelAccent }} className="font-bold shrink-0">
                {bayLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0 hidden sm:inline">{currentRoom.floorLabel}</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="text-ink font-semibold truncate">{currentRoom.roomName}</span>
              {currentRoom.workstationLabel ? (
                <>
                  <span aria-hidden="true" className="hidden xl:inline">·</span>
                  <span className="hidden xl:inline truncate text-ink-muted">{currentRoom.workstationLabel}</span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {economyLabel ? (
              <span
                className="hidden sm:inline font-mono text-[10px] font-semibold tracking-[0.05em] uppercase"
                style={{ color: panelAccent }}
              >
                {economyLabel}
              </span>
            ) : null}
            <button
              type="button"
              onClick={onExploreCity}
              className="min-h-[30px] px-2.5 border-b-2 border-[var(--sketch-outline)]/40 hover:border-accent text-[11px] font-semibold text-ink hover:text-accent inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <Compass className="w-3 h-3" aria-hidden="true" />
              <span className="hidden sm:inline">Step outside</span>
              <span className="sm:hidden">City</span>
            </button>
          </div>
        </div>

        {/* Embedded Arched Room Doorways connecting sibling rooms inside this same building */}
        {visibleDoorways.length > 0 ? (
          <nav
            aria-label={`${bayLabel} rooms`}
            className="px-4 sm:px-6 lg:px-7 pt-1 pb-0 border-t border-[var(--sketch-outline)]/14 flex items-end gap-1.5 overflow-x-auto no-scrollbar"
          >
            {visibleDoorways.map((room, idx) => {
              const isCurrent = room.roomId === currentRoom.roomId;
              const route = getConcreteNavigationRoute(room);
              const shortLabel = room.roomName.length > 22 ? `${room.roomName.slice(0, 20)}…` : room.roomName;
              return (
                <Link
                  key={room.roomId}
                  to={route}
                  onClick={() => handleEnterDoorway(room)}
                  className={`group relative shrink-0 px-3 pt-2 pb-1.5 rounded-t-[14px] border-t border-x transition-colors inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                    isCurrent
                      ? 'bg-canvas border-[var(--sketch-outline)]/38 text-ink font-semibold -mb-[2px] pb-[8px] z-10'
                      : 'bg-transparent border-transparent hover:border-[var(--sketch-outline)]/22 hover:bg-canvas/45 text-ink-muted hover:text-ink text-[11.5px]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="font-mono text-[9px] tabular-nums"
                    style={{ color: isCurrent ? panelAccent : undefined }}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="text-[11.5px]">{shortLabel}</span>
                  {!isCurrent ? (
                    <ArrowUpRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 transition-opacity" aria-hidden="true" />
                  ) : null}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>

      {noticeBanner ? (
        <div className={`relative z-10 ${!isFocused ? 'lg:pl-[18px] md:pr-[14px]' : 'md:pr-[14px]'}`}>{noticeBanner}</div>
      ) : null}

      {/* Main Architectural Wall Plane — Scrollable Real Room Content */}
      <div
        ref={scrollRef}
        className={`relative z-10 flex-1 overflow-y-auto overscroll-contain min-w-0 no-scrollbar ${!isFocused ? 'lg:pl-[18px] md:pr-[14px]' : 'md:pr-[14px]'}`}
      >
        <main
          id="main-content"
          tabIndex={-1}
          className={`focus:outline-none min-w-0 ${isFocused ? 'max-w-[1380px] mx-auto w-full' : 'w-full'}`}
        >
          {children}
        </main>
        {footer}
      </div>

      {/* Grounded Architectural Baseboard / Limestone Threshold Rail */}
      <div
        aria-hidden="true"
        className="relative z-10 h-[5px] shrink-0 border-t border-[var(--sketch-outline)]/28 bg-[var(--bg-secondary)]"
      />
    </div>
  );
}
