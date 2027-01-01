import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { useTheme } from '../../app/ThemeContext';
import { useWorldShell } from '../../app/WorldContext';
import { useSpatialCapabilities } from '../../app/SpatialContext';
import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  getMasterplanRoadSegments,
  type MasterplanDistrictId,
} from '../../lib/nocturneMasterplan';
import {
  getEndpointRoomByRoomId,
  getEndpointRoomsByDistrict,
} from '../../lib/nocturneEndpointRegistry';
import {
  getPlaceByMasterplanId,
  getUniqueNavigableDistrictRooms,
} from '../../lib/nocturneNavigation';
import { resolveSpatialLocation } from '../../lib/spatialLocation';
import {
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
} from '../../lib/nocturneEvents';

export interface SpatialLiteWorldMapProps {
  /** True when rendered as the primary mobile/lite World surface rather than an error fallback. */
  interactive?: boolean;
}

const DISTRICT_ORDER = MASTERPLAN_DISTRICTS.map((d) => d.id);

/**
 * Accessible interactive SVG architectural city atlas used as the primary lightweight
 * physical World on mobile phones and automatically when WebGL is unavailable/lost.
 *
 * Renders the 9 real NOCTURNE megabuilding districts, road network, and room directory
 * directly from `nocturneMasterplan.ts` and `nocturneEndpointRegistry.ts` with zero
 * Three.js / WebGL overhead.
 */
function SpatialLiteWorldMapComponent({ interactive = true }: SpatialLiteWorldMapProps) {
  const { theme } = useTheme();
  const { pathname, search } = useLocation();
  const capabilities = useSpatialCapabilities();
  const { workspaceMode, travelToPhysicalDestination, openWork } = useWorldShell();

  const spatialLocation = useMemo(
    () => resolveSpatialLocation(pathname, search),
    [pathname, search],
  );
  const activeMasterplanId = spatialLocation.districtId;
  const activeRouteRoom = spatialLocation.room;

  const [focusedId, setFocusedId] = useState<MasterplanDistrictId>(activeMasterplanId);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(activeRouteRoom.roomId);
  const [zoomToFocused, setZoomToFocused] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [floorFilter, setFloorFilter] = useState<number | 'all'>('all');

  const districtButtonRefs = useRef<Record<string, SVGGElement | null>>({});

  const isDark = theme === 'dark';
  const reducedMotion = capabilities.reducedMotion;
  const isHomeRoute = spatialLocation.isHome;
  const isWorkspaceCovering = interactive && workspaceMode !== 'explore';

  // Keep focused district and selected room aligned with route changes (direct URL, Back/Forward, etc.)
  useEffect(() => {
    setFocusedId(activeMasterplanId);
    setSelectedRoomId(activeRouteRoom.roomId);
    setFloorFilter('all');
  }, [activeMasterplanId, activeRouteRoom.roomId]);

  // Keep map synchronized with physical travel events from UnifiedTopBar / UniversalRoomHud / CommandPalette
  useEffect(() => {
    const onRoomTravel = (ev: Event) => {
      const detail = (ev as CustomEvent<{ roomId?: string }>).detail;
      if (!detail?.roomId) return;
      const room = getEndpointRoomByRoomId(detail.roomId);
      if (!room) return;
      setFocusedId(room.districtId);
      setSelectedRoomId(room.roomId);
      setFloorFilter('all');
    };
    const onDistrictTravel = (ev: Event) => {
      const detail = (ev as CustomEvent<{ districtId?: MasterplanDistrictId }>).detail;
      if (!detail?.districtId) return;
      setFocusedId(detail.districtId);
      const dist = getMasterplanDistrictById(detail.districtId);
      const primaryRoom = resolveSpatialLocation(dist.route).room;
      setSelectedRoomId(primaryRoom.roomId);
      setFloorFilter('all');
    };
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onDistrictTravel);
    return () => {
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onDistrictTravel);
    };
  }, []);

  // Collapse room drawer when workspace opens over the map
  useEffect(() => {
    if (isWorkspaceCovering) {
      setDrawerOpen(false);
    }
  }, [isWorkspaceCovering]);

  const roads = useMemo(() => getMasterplanRoadSegments(), []);
  const tx = (x: number) => 500 + x * 0.25;
  const ty = (z: number) => 330 + z * 0.25;

  const previewDistrict = getMasterplanDistrictById(focusedId);
  const previewPlace = getPlaceByMasterplanId(focusedId);
  const allDistrictRooms = useMemo(() => getEndpointRoomsByDistrict(focusedId), [focusedId]);
  const navigableRooms = useMemo(
    () => getUniqueNavigableDistrictRooms(focusedId, 24),
    [focusedId],
  );
  const floorOptions = useMemo(() => {
    const seen = new Map<number, string>();
    for (const entry of navigableRooms) {
      if (!seen.has(entry.room.floorIndex)) {
        seen.set(entry.room.floorIndex, entry.room.floorLabel);
      }
    }
    return Array.from(seen.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([index, label]) => ({ index, label }));
  }, [navigableRooms]);

  const filteredRooms = useMemo(
    () =>
      floorFilter === 'all'
        ? navigableRooms
        : navigableRooms.filter((entry) => entry.room.floorIndex === floorFilter),
    [navigableRooms, floorFilter],
  );

  const activeRoom = getEndpointRoomByRoomId(selectedRoomId) ?? activeRouteRoom;

  const accentFor = useCallback(
    (id: MasterplanDistrictId): string => {
      const map: Record<MasterplanDistrictId, string> = {
        'central-nexus': isDark ? '#a855f7' : '#6d28d9',
        'project-district': isDark ? '#22d3ee' : '#0e7490',
        'task-court': isDark ? '#c084fc' : '#7c3aed',
        archive: isDark ? '#f59e0b' : '#b45309',
        observatory: isDark ? '#60a5fa' : '#1d4ed8',
        commons: isDark ? '#fbbf24' : '#92400e',
        frontier: isDark ? '#38bdf8' : '#0369a1',
        exchange: isDark ? '#eab308' : '#a16207',
        'the-academy': isDark ? '#818cf8' : '#4338ca',
      };
      return map[id];
    },
    [isDark],
  );

  const activeDistrictObj = getMasterplanDistrictById(activeMasterplanId);
  const activeCenter = getMasterplanCenterWorld(activeDistrictObj);
  const focusedCenter = getMasterplanCenterWorld(previewDistrict);

  const viewBox = useMemo(() => {
    if (zoomToFocused) {
      const fx = tx(focusedCenter.x);
      const fy = ty(focusedCenter.z);
      const w = 200;
      const h = 160;
      return `${Math.round(fx - w / 2)} ${Math.round(fy - h / 2)} ${w} ${h}`;
    }
    if (workspaceMode === 'destination') {
      return '335 120 420 370';
    }
    return '360 140 370 330';
  }, [zoomToFocused, focusedCenter.x, focusedCenter.z, workspaceMode]);

  const enterDistrict = useCallback(
    (districtId: MasterplanDistrictId) => {
      const dist = getMasterplanDistrictById(districtId);
      setFocusedId(districtId);
      setFloorFilter('all');
      travelToPhysicalDestination({
        districtId,
        route: dist.route,
        mode: 'room',
      });
    },
    [travelToPhysicalDestination],
  );

  const enterRoom = useCallback(
    (roomId: string, route: string, districtId: MasterplanDistrictId, buildingId: string) => {
      setFocusedId(districtId);
      setSelectedRoomId(roomId);
      setDrawerOpen(false);
      travelToPhysicalDestination({
        districtId,
        buildingId,
        roomId,
        route,
        mode: 'room',
      });
    },
    [travelToPhysicalDestination],
  );

  const moveDistrictFocus = useCallback(
    (currentId: MasterplanDistrictId, dx: number, dy: number) => {
      const curCenter = getMasterplanCenterWorld(getMasterplanDistrictById(currentId));
      const cx = tx(curCenter.x);
      const cy = ty(curCenter.z);

      let bestId: MasterplanDistrictId | null = null;
      let bestScore = Number.POSITIVE_INFINITY;

      for (const candidate of MASTERPLAN_DISTRICTS) {
        if (candidate.id === currentId) continue;
        const c = getMasterplanCenterWorld(candidate);
        const vx = tx(c.x) - cx;
        const vy = ty(c.z) - cy;
        const proj = vx * dx + vy * dy;
        if (proj <= 10) continue;
        const perp = Math.abs(vx * -dy + vy * dx);
        const score = proj + perp * 1.4;
        if (score < bestScore) {
          bestScore = score;
          bestId = candidate.id;
        }
      }

      if (!bestId) {
        const idx = DISTRICT_ORDER.indexOf(currentId);
        const step = dx + dy >= 0 ? 1 : -1;
        bestId = DISTRICT_ORDER[(idx + step + DISTRICT_ORDER.length) % DISTRICT_ORDER.length];
      }

      setFocusedId(bestId);
      setFloorFilter('all');
      districtButtonRefs.current[bestId]?.focus();
    },
    [],
  );

  const handleDistrictKeyDown = useCallback(
    (e: KeyboardEvent<SVGGElement>, districtId: MasterplanDistrictId) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        enterDistrict(districtId);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        moveDistrictFocus(districtId, 1, 0);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        moveDistrictFocus(districtId, -1, 0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveDistrictFocus(districtId, 0, 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveDistrictFocus(districtId, 0, -1);
      }
    },
    [enterDistrict, moveDistrictFocus],
  );

  const transitionClass = reducedMotion ? '' : 'transition-opacity duration-300';

  return (
    <div
      data-testid="draftwork-world-fallback"
      data-world-surface="lite-map"
      data-active-district={activeMasterplanId}
      data-focused-district={focusedId}
      data-active-room={activeRoom.roomId}
      data-zoom-mode={zoomToFocused ? 'district' : 'city'}
      aria-hidden={isWorkspaceCovering}
      className={`absolute inset-0 flex flex-col overflow-hidden ${transitionClass} ${
        isWorkspaceCovering
          ? 'opacity-40 pointer-events-none'
          : 'opacity-100 pointer-events-auto'
      }`}
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 80% 72% at 52% 45%, rgba(143,155,255,0.14) 0%, #1d2236 52%, #131726 96%)'
          : 'radial-gradient(ellipse 80% 72% at 52% 45%, rgba(79,70,184,0.08) 0%, #f2e8d4 52%, #e6d7bb 96%)',
      }}
    >
      {/* Top lightweight World navigation bar: focused district + room explorer toggle + zoom toggle */}
      {interactive && !isWorkspaceCovering ? (
        <div
          className="relative z-20 px-3 pt-2.5 sm:px-5 sm:pt-3 flex items-start justify-between gap-2 pointer-events-none"
          aria-label="World map controls"
        >
          <div className="pointer-events-auto min-w-0 max-w-[calc(100%-56px)] bg-canvas/92 border border-[var(--sketch-outline)]/38 shadow-sm">
            <button
              type="button"
              data-testid="lite-map-district-toggle"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="min-h-[44px] w-full px-3 flex items-center gap-2 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: accentFor(focusedId) }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-bold text-ink truncate leading-tight">
                  {previewDistrict.name}
                </span>
                <span className="block font-mono text-[10px] text-ink-muted truncate leading-tight">
                  {allDistrictRooms.length} rooms
                  {focusedId === activeMasterplanId ? ' · Current' : ''}
                </span>
              </span>
              {drawerOpen ? (
                <ChevronUp className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
              )}
            </button>
          </div>

          <button
            type="button"
            data-testid="lite-map-zoom-toggle"
            aria-pressed={zoomToFocused}
            aria-label={zoomToFocused ? 'Zoom out to full city atlas' : `Zoom into ${previewDistrict.name}`}
            onClick={() => setZoomToFocused((prev) => !prev)}
            className="pointer-events-auto min-h-[44px] min-w-[44px] px-2.5 bg-canvas/92 border border-[var(--sketch-outline)]/38 text-ink hover:border-accent flex items-center justify-center cursor-pointer shadow-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            {zoomToFocused ? (
              <Minimize2 className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      ) : null}

      {/* Expandable District & Room Explorer Drawer (stays in explore mode on room tap) */}
      {interactive && !isWorkspaceCovering && drawerOpen ? (
        <section
          data-testid="lite-map-room-explorer"
          aria-label={`${previewDistrict.name} rooms`}
          className="relative z-20 mx-3 mt-1.5 sm:mx-5 max-w-[440px] max-h-[54vh] flex flex-col bg-canvas/96 border border-[var(--sketch-outline)]/42 shadow-lg overflow-hidden"
        >
          <header className="px-3 py-2.5 border-b border-line flex items-start justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-muted flex items-center gap-1.5">
                <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{previewPlace.worldName}</span>
              </p>
              <p className="mt-0.5 text-xs text-ink-secondary leading-snug">
                {previewPlace.purpose}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {focusedId !== 'central-nexus' ? (
                <button
                  type="button"
                  data-testid="lite-map-return-nexus"
                  onClick={() => enterDistrict('central-nexus')}
                  className="min-h-[36px] px-2 border border-line hover:border-accent text-[11px] font-semibold text-ink-secondary hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                >
                  Nexus
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => enterDistrict(focusedId)}
                className="shrink-0 min-h-[36px] px-2.5 border border-[var(--sketch-outline)]/38 hover:border-accent text-[11px] font-bold text-ink inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Visit</span>
              </button>
            </div>
          </header>

          {/* District quick-jump strip for comfortable thumb navigation */}
          <div
            role="tablist"
            aria-label="World districts"
            className="px-2.5 py-2 border-b border-line/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0"
          >
            {MASTERPLAN_DISTRICTS.map((d) => {
              const selected = d.id === focusedId;
              const isCurrent = d.id === activeMasterplanId;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`lite-map-district-tab-${d.id}`}
                  onClick={() => {
                    setFocusedId(d.id);
                    setFloorFilter('all');
                  }}
                  className={`shrink-0 min-h-[36px] px-2.5 border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                    selected
                      ? 'bg-ink text-canvas border-ink'
                      : 'bg-canvas text-ink-secondary border-line hover:border-accent hover:text-ink'
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: selected ? 'currentColor' : accentFor(d.id) }}
                    aria-hidden="true"
                  />
                  <span>{d.code}</span>
                  {isCurrent ? (
                    <MapPin className="w-3 h-3 shrink-0" aria-label="Current location" />
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Floor filter when district has multiple floors */}
          {floorOptions.length > 1 ? (
            <div className="px-2.5 py-1.5 border-b border-line/60 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                aria-pressed={floorFilter === 'all'}
                onClick={() => setFloorFilter('all')}
                className={`min-h-[32px] px-2 text-[10px] font-mono font-bold uppercase tracking-[0.06em] border cursor-pointer shrink-0 ${
                  floorFilter === 'all'
                    ? 'border-accent text-accent bg-accent/10'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                All Floors
              </button>
              {floorOptions.map((fl) => (
                <button
                  key={fl.index}
                  type="button"
                  aria-pressed={floorFilter === fl.index}
                  onClick={() => setFloorFilter(fl.index)}
                  className={`min-h-[32px] px-2 text-[10px] font-mono font-bold uppercase tracking-[0.06em] border cursor-pointer shrink-0 ${
                    floorFilter === fl.index
                      ? 'border-accent text-accent bg-accent/10'
                      : 'border-transparent text-ink-muted hover:text-ink'
                  }`}
                >
                  {fl.label}
                </button>
              ))}
            </div>
          ) : null}

          {/* Navigable room list (selecting a room moves physically in explore mode; never auto-opens Work) */}
          <ul className="flex-1 overflow-y-auto divide-y divide-line/60" aria-label="Rooms in district">
            {filteredRooms.map(({ room, route }) => {
              const isHere = room.roomId === activeRouteRoom.roomId;
              return (
                <li key={room.roomId}>
                  <button
                    type="button"
                    data-testid={`lite-map-room-${room.roomId}`}
                    data-room-id={room.roomId}
                    data-target-route={route}
                    aria-current={isHere ? 'location' : undefined}
                    onClick={() => enterRoom(room.roomId, route, room.districtId, room.buildingId)}
                    className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                      isHere ? 'bg-accent/10' : 'hover:bg-[var(--bg-secondary)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-[12.5px] font-semibold text-ink truncate">
                        {room.roomName}
                      </span>
                      <span className="block font-mono text-[9.5px] text-ink-muted truncate">
                        {room.floorLabel} · {room.label}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[9.5px] font-bold uppercase tracking-[0.08em] text-accent">
                      {isHere ? 'Here' : 'Enter'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {!isHomeRoute && focusedId === activeMasterplanId ? (
            <footer className="px-3 py-2 border-t border-line shrink-0 flex items-center justify-between gap-2 bg-[var(--bg-secondary)]/60">
              <span className="text-[11px] text-ink-secondary truncate">
                At <strong className="text-ink">{activeRouteRoom.roomName}</strong>
              </span>
              <button
                type="button"
                data-testid="lite-map-open-workspace"
                onClick={() => {
                  setDrawerOpen(false);
                  openWork();
                }}
                className="shrink-0 min-h-[36px] px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <span>Open workspace</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </footer>
          ) : null}
        </section>
      ) : null}

      {/* Main interactive architectural SVG city map */}
      <div className="flex-1 min-h-0 flex items-center justify-center px-1 pb-24 sm:pb-16">
        <svg
          viewBox={viewBox}
          className="w-full h-full max-w-[1440px] max-h-[900px]"
          role="group"
          aria-label="Draftwork 9-district architectural city map. Use arrow keys to move between districts and Enter to visit."
        >
          {/* Subtle concentric city survey rings centered on Central Nexus */}
          <circle
            cx="500"
            cy="330"
            r="96"
            fill="none"
            stroke={isDark ? 'rgba(216,210,226,0.08)' : 'rgba(22,13,37,0.09)'}
            strokeWidth="0.9"
          />
          <circle
            cx="500"
            cy="330"
            r="168"
            fill="none"
            stroke={isDark ? 'rgba(192,132,252,0.11)' : 'rgba(109,40,217,0.11)'}
            strokeWidth="0.9"
            strokeDasharray="3 6"
          />

          {/* Real boulevard & transit road segments */}
          {roads.map((seg, i) => {
            const connected = seg.from === activeMasterplanId || seg.to === activeMasterplanId;
            return (
              <line
                key={`${seg.from}-${seg.to}-${i}`}
                x1={tx(seg.start.x)}
                y1={ty(seg.start.z)}
                x2={tx(seg.end.x)}
                y2={ty(seg.end.z)}
                stroke={
                  connected
                    ? accentFor(activeMasterplanId)
                    : isDark
                      ? 'rgba(168,85,247,0.24)'
                      : 'rgba(109,40,217,0.16)'
                }
                strokeOpacity={connected ? 0.85 : 0.45}
                strokeWidth={connected ? 2.2 : 1.15}
              />
            );
          })}

          {/* 9 Real Megabuilding District Footprints */}
          {MASTERPLAN_DISTRICTS.map((d) => {
            const center = getMasterplanCenterWorld(d);
            const cx = tx(center.x);
            const cy = ty(center.z);
            const rw = Math.max(44, d.principalBuilding.widthM * 0.25);
            const rd = Math.max(28, d.principalBuilding.depthM * 0.25);
            const active = d.id === activeMasterplanId;
            const isFocused = d.id === focusedId;
            const accent = accentFor(d.id);
            const roomCount = getEndpointRoomsByDistrict(d.id).length;

            return (
              <g
                key={d.id}
                ref={(el) => {
                  districtButtonRefs.current[d.id] = el;
                }}
                data-testid={`lite-map-district-${d.id}`}
                data-district-id={d.id}
                aria-pressed={active}
                onClick={() => enterDistrict(d.id)}
                onMouseEnter={() => setFocusedId(d.id)}
                onFocus={() => setFocusedId(d.id)}
                onKeyDown={(e) => handleDistrictKeyDown(e, d.id)}
                className="cursor-pointer focus:outline-none"
                role="button"
                tabIndex={0}
                aria-label={`${active ? 'Current location: ' : 'Enter '}${d.name} (${roomCount} dedicated rooms)`}
              >
                {/* Generous invisible touch target padding */}
                <rect
                  x={cx - Math.max(rw * 0.5 + 8, 28)}
                  y={cy - Math.max(rd * 0.5 + 8, 24)}
                  width={Math.max(rw + 16, 56)}
                  height={Math.max(rd + 16, 48)}
                  fill="transparent"
                />
                <rect
                  x={cx - rw * 0.5 - (active ? 5 : 2.5)}
                  y={cy - rd * 0.5 - (active ? 5 : 2.5)}
                  width={rw + (active ? 10 : 5)}
                  height={rd + (active ? 10 : 5)}
                  fill={accent}
                  fillOpacity={active ? 0.2 : isFocused ? 0.12 : 0.04}
                  stroke={accent}
                  strokeOpacity={active ? 0.95 : isFocused ? 0.75 : 0.34}
                  strokeWidth={active ? 1.6 : isFocused ? 1.2 : 0.85}
                />
                <rect
                  x={cx - rw * 0.5}
                  y={cy - rd * 0.5}
                  width={rw}
                  height={rd}
                  fill={isDark ? '#120f1e' : '#faf9fc'}
                  stroke={accent}
                  strokeWidth={active ? 1.4 : 0.9}
                />
                <text
                  x={cx}
                  y={cy + 2.8}
                  textAnchor="middle"
                  fill={accent}
                  fontSize="6.8"
                  fontFamily="ui-monospace, monospace"
                  fontWeight="700"
                >
                  {d.code} · {roomCount}R
                </text>
                <text
                  x={cx}
                  y={cy + rd * 0.5 + 12.5}
                  textAnchor="middle"
                  fill={active ? 'var(--text)' : 'var(--text-secondary)'}
                  stroke={isDark ? '#161a2c' : '#efe5cf'}
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                  style={{ paintOrder: 'stroke fill' }}
                  fontSize={active ? 9.2 : 8.1}
                  fontFamily="Manrope, system-ui, sans-serif"
                  fontWeight={active ? 700 : 600}
                >
                  {d.name}
                </text>
              </g>
            );
          })}

          {/* Physical player presence pin at the currently occupied district */}
          <g
            transform={`translate(${tx(activeCenter.x)}, ${ty(activeCenter.z) - 26})`}
            pointerEvents="none"
            aria-hidden="true"
          >
            <circle
              r="7"
              fill={accentFor(activeMasterplanId)}
              fillOpacity="0.28"
            />
            <circle
              r="3.8"
              fill={accentFor(activeMasterplanId)}
              stroke={isDark ? '#131726' : '#faf9fc'}
              strokeWidth="1.5"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}
export const SpatialLiteWorldMap = memo(SpatialLiteWorldMapComponent);
