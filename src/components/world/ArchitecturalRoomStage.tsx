import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import type { SpatialEndpointRoom } from '../../lib/nocturneEndpointRegistry';
import { getUniqueNavigableDistrictRooms } from '../../lib/nocturneNavigation';

interface ArchitecturalRoomStageProps {
  districtId: MasterplanDistrictId;
  bayLabel: string;
  currentRoom: SpatialEndpointRoom;
  panelAccent: string;
  economyLabel: string | null;
  noticeBanner: ReactNode;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  hideTopRule?: boolean;
  compactHeader?: boolean;
  children: ReactNode;
}

/**
 * Full-width hand-inked architectural elevation linework inscribed directly
 * onto the interior wall of the current district building.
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
      className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.07] dark:opacity-[0.1]"
      viewBox="0 0 1440 820"
      preserveAspectRatio="xMidYMin slice"
      fill="none"
    >
      <line x1="0" y1="68" x2="1440" y2="68" stroke="var(--sketch-outline)" strokeWidth="2" />
      <line x1="0" y1="74" x2="1440" y2="74" stroke="var(--sketch-outline)" strokeWidth="1" />
      <line x1="0" y1="760" x2="1440" y2="760" stroke="var(--sketch-outline)" strokeWidth="2" />

      {districtId === 'the-academy' && (
        <>
          {[100, 420, 740, 1060].map((x) => (
            <g key={x}>
              <path
                d={`M${x} 760 V250 A140 140 0 0 1 ${x + 280} 250 V760`}
                stroke="var(--sketch-outline)"
                strokeWidth="2"
              />
              <path
                d={`M${x + 22} 760 V256 A118 118 0 0 1 ${x + 258} 256 V760`}
                stroke={accent}
                strokeWidth="1.2"
              />
            </g>
          ))}
        </>
      )}

      {districtId === 'project-district' && (
        <>
          <line x1="0" y1="160" x2="1440" y2="160" stroke="var(--sketch-outline)" strokeWidth="1.8" />
          {[0, 240, 480, 720, 960, 1200].map((x) => (
            <g key={x}>
              <line x1={x} y1="74" x2={x + 240} y2="160" stroke="var(--sketch-outline)" strokeWidth="1.1" />
              <line x1={x + 240} y1="74" x2={x} y2="160" stroke="var(--sketch-outline)" strokeWidth="1.1" />
              <line x1={x + 120} y1="160" x2={x + 120} y2="760" stroke="var(--sketch-outline)" strokeWidth="0.9" strokeDasharray="6 8" />
            </g>
          ))}
          <rect x="96" y="210" width="1248" height="490" stroke={accent} strokeWidth="1.2" strokeDasharray="12 8" />
        </>
      )}

      {districtId === 'observatory' && (
        <>
          <circle cx="720" cy="400" r="290" stroke="var(--sketch-outline)" strokeWidth="1.8" />
          <circle cx="720" cy="400" r="220" stroke={accent} strokeWidth="1.2" strokeDasharray="8 6" />
          <ellipse cx="720" cy="400" rx="290" ry="108" stroke="var(--sketch-outline)" strokeWidth="1.2" />
          <line x1="430" y1="400" x2="1010" y2="400" stroke="var(--sketch-outline)" strokeWidth="1" />
          <line x1="720" y1="74" x2="720" y2="760" stroke="var(--sketch-outline)" strokeWidth="1" />
        </>
      )}

      {districtId === 'archive' && (
        <>
          {[80, 350, 620, 890, 1160].map((x) => (
            <g key={x}>
              <path
                d={`M${x} 760 V200 Q${x + 100} 110 ${x + 200} 200 V760`}
                stroke="var(--sketch-outline)"
                strokeWidth="1.6"
              />
              <line x1={x + 20} y1="280" x2={x + 180} y2="280" stroke={accent} strokeWidth="1" />
              <line x1={x + 20} y1="420" x2={x + 180} y2="420" stroke="var(--sketch-outline)" strokeWidth="0.9" />
              <line x1={x + 20} y1="560" x2={x + 180} y2="560" stroke="var(--sketch-outline)" strokeWidth="0.9" />
            </g>
          ))}
        </>
      )}

      {districtId === 'exchange' && (
        <>
          {[96, 540, 984].map((x, idx) => (
            <rect
              key={x}
              x={x}
              y="120"
              width="360"
              height="590"
              stroke={idx === 1 ? accent : 'var(--sketch-outline)'}
              strokeWidth="1.6"
            />
          ))}
        </>
      )}

      {(districtId === 'central-nexus' ||
        districtId === 'task-court' ||
        districtId === 'commons' ||
        districtId === 'frontier') && (
        <>
          {[80, 380, 680, 980, 1280].map((x) => (
            <g key={x}>
              <rect x={x} y="74" width="28" height="686" stroke="var(--sketch-outline)" strokeWidth="1.5" />
              <line x1={x + 14} y1="74" x2={x + 14} y2="760" stroke="var(--sketch-outline)" strokeWidth="0.8" />
            </g>
          ))}
          {[108, 408, 708, 1008].map((x) => (
            <path key={x} d={`M${x} 280 A136 136 0 0 1 ${x + 272} 280`} stroke={accent} strokeWidth="1.3" />
          ))}
        </>
      )}
    </svg>
  );
}

/**
 * Full-Bleed Architectural Room Stage.
 * Renders the active building/room across 100% of the viewport below the single
 * minimal global top bar — ZERO 38%/62% split, ZERO legacy SiteFooter, ZERO
 * duplicate fallback doorway tabs.
 */
export function ArchitecturalRoomStage({
  districtId,
  bayLabel,
  currentRoom,
  panelAccent,
  economyLabel,
  noticeBanner,
  scrollRef,
  hideTopRule = false,
  compactHeader = false,
  children,
}: ArchitecturalRoomStageProps) {
  // Academy embeds its own 10 spatial wing arches directly inside the sanctuary hall
  const doorways =
    districtId === 'the-academy' ? [] : getUniqueNavigableDistrictRooms(districtId, 8);

  return (
    <div className="relative flex flex-col flex-1 min-h-0 w-full overflow-hidden sketch-paper-bg">
      {/* Subtle architectural elevation inscribed into the room wall */}
      <DistrictWallElevation districtId={districtId} accent={panelAccent} />

      {/* Warm daylight wash across the plastered wall plane */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(125deg, rgba(255,246,214,0.16) 0%, rgba(255,246,214,0.04) 40%, rgba(34,28,51,0.04) 100%)',
        }}
      />

      {/* Top Architectural Wall Frieze — District insignia & unique sibling room doorways */}
      {!compactHeader || doorways.length > 1 ? (
        <div className="relative z-10 border-b border-[var(--sketch-outline)]/18 bg-[var(--bg-secondary)]/55 shrink-0">
          {!hideTopRule ? (
            <span
              aria-hidden="true"
              className="block h-[2px] w-full"
              style={{ backgroundColor: panelAccent }}
            />
          ) : null}

          <div
            className={`max-w-[1440px] mx-auto px-3 sm:px-6 flex items-center justify-between gap-3 ${
              compactHeader ? 'py-1' : 'py-2 flex-wrap'
            }`}
          >
            {!compactHeader ? (
              <div className="font-mono text-[10px] tracking-[0.09em] uppercase text-ink-muted flex items-center gap-2 min-w-0">
                <span style={{ color: panelAccent }} className="font-bold shrink-0">
                  {bayLabel}
                </span>
                <span aria-hidden="true">/</span>
                <span className="hidden sm:inline shrink-0">{currentRoom.floorLabel}</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="text-ink font-semibold truncate">{currentRoom.roomName}</span>
                {economyLabel ? (
                  <>
                    <span aria-hidden="true" className="hidden md:inline">·</span>
                    <span className="hidden md:inline font-semibold" style={{ color: panelAccent }}>
                      {economyLabel}
                    </span>
                  </>
                ) : null}
              </div>
            ) : (
              <div className="font-mono text-[9.5px] tracking-[0.08em] uppercase text-ink-muted hidden md:flex items-center gap-1.5 shrink-0">
                <span>{currentRoom.floorLabel}</span>
                {economyLabel ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold" style={{ color: panelAccent }}>
                      {economyLabel}
                    </span>
                  </>
                ) : null}
              </div>
            )}

          {doorways.length > 1 ? (
            <nav
              aria-label={`${bayLabel} wings`}
              className="flex items-center gap-x-3 gap-y-1 overflow-x-auto no-scrollbar max-w-full pr-2"
            >
              {doorways.map(({ room, route }) => {
                const isCurrent = room.roomId === currentRoom.roomId;
                return (
                  <Link
                    key={room.roomId}
                    to={route}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={`group shrink-0 py-1 border-b-2 text-[11.5px] whitespace-nowrap inline-flex items-center gap-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                      isCurrent
                        ? 'border-accent text-ink font-bold'
                        : 'border-transparent text-ink-muted hover:text-ink hover:border-[var(--sketch-outline)]/35'
                    }`}
                  >
                    <span>{room.roomName}</span>
                    {!isCurrent ? (
                      <ArrowUpRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-65 transition-opacity" aria-hidden="true" />
                    ) : null}
                  </Link>
                );
              })}
            </nav>
          ) : null}
          </div>
        </div>
      ) : null}

      {noticeBanner ? <div className="relative z-10 max-w-[1440px] w-full mx-auto">{noticeBanner}</div> : null}

      {/* Full-Width Spatial Interior Content Plane */}
      <div
        ref={scrollRef}
        className="relative z-10 flex-1 overflow-y-auto overscroll-contain min-w-0 no-scrollbar"
      >
        <main
          id="main-content"
          tabIndex={-1}
          className="focus:outline-none w-full max-w-[1440px] mx-auto px-2 sm:px-4"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
