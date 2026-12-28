import { useState } from 'react';
import { useTheme } from '../../app/ThemeContext';
import { useWorld } from '../../app/WorldContext';
import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  getMasterplanRoadSegments,
  type MasterplanDistrictId,
} from '../../lib/nocturneMasterplan';
import { getEndpointRoomsByDistrict } from '../../lib/nocturneEndpointRegistry';
import { getPlaceByMasterplanId, resolveMasterplanDistrictForRoute } from '../../lib/nocturneNavigation';
import { useLocation } from 'react-router-dom';

/**
 * Accessible interactive SVG architectural city atlas used automatically when
 * Lite rendering mode is active or WebGL is unavailable/lost.
 * Renders the 9 real NOCTURNE megabuilding districts and road network directly
 * from `nocturneMasterplan.ts` and `nocturneEndpointRegistry.ts`.
 */
export function SpatialLiteWorldMap() {
  const { theme } = useTheme();
  const { pathname, search } = useLocation();
  const { workspaceMode, travelToPhysicalDestination } = useWorld();

  const activeMasterplanId = resolveMasterplanDistrictForRoute(pathname, search);
  const [focusedId, setFocusedId] = useState<MasterplanDistrictId>(activeMasterplanId);

  const isDark = theme === 'dark';
  const roads = getMasterplanRoadSegments();
  const tx = (x: number) => 500 + x * 0.25;
  const ty = (z: number) => 330 + z * 0.25;

  const previewDistrict = getMasterplanDistrictById(focusedId);
  const previewPlace = getPlaceByMasterplanId(focusedId);
  const previewRooms = getEndpointRoomsByDistrict(focusedId);

  const accentFor = (id: MasterplanDistrictId): string => {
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
  };

  return (
    <div
      className={`absolute inset-0 flex flex-col items-center justify-center overflow-hidden transition-opacity duration-300 ${
        workspaceMode === 'focused' && activeMasterplanId !== 'central-nexus' ? 'opacity-45' : 'opacity-100'
      }`}
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 80% 72% at 52% 45%, rgba(143,155,255,0.14) 0%, #1d2236 52%, #131726 96%)'
          : 'radial-gradient(ellipse 80% 72% at 52% 45%, rgba(79,70,184,0.08) 0%, #f2e8d4 52%, #e6d7bb 96%)',
      }}
    >
      <svg
        viewBox={workspaceMode === 'destination' ? '-60 -40 1000 720' : '0 0 1000 660'}
        className="w-full h-full max-w-[1440px] max-h-[900px]"
        role="group"
        aria-label="Draftwork 9-district architectural city map"
      >
        {/* Subtle concentric city survey rings */}
        <circle cx="500" cy="330" r="150" fill="none" stroke={isDark ? 'rgba(216,210,226,0.07)' : 'rgba(22,13,37,0.08)'} strokeWidth="1" />
        <circle cx="500" cy="330" r="245" fill="none" stroke={isDark ? 'rgba(192,132,252,0.09)' : 'rgba(109,40,217,0.1)'} strokeWidth="1" strokeDasharray="3 8" />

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
              stroke={connected ? accentFor(activeMasterplanId) : isDark ? 'rgba(168,85,247,0.24)' : 'rgba(109,40,217,0.16)'}
              strokeOpacity={connected ? 0.85 : 0.45}
              strokeWidth={connected ? 2.0 : 1.15}
            />
          );
        })}

        {/* 9 Real Megabuilding District Footprints */}
        {MASTERPLAN_DISTRICTS.map((d) => {
          const center = getMasterplanCenterWorld(d);
          const cx = tx(center.x);
          const cy = ty(center.z);
          const rw = Math.max(26, d.principalBuilding.widthM * 0.25);
          const rd = Math.max(20, d.principalBuilding.depthM * 0.25);
          const active = d.id === activeMasterplanId;
          const isFocused = d.id === focusedId;
          const accent = accentFor(d.id);
          const roomCount = getEndpointRoomsByDistrict(d.id).length;

          return (
            <g
              key={d.id}
              onClick={() =>
                travelToPhysicalDestination({
                  districtId: d.id,
                  route: d.route,
                  mode: 'room',
                })
              }
              onMouseEnter={() => setFocusedId(d.id)}
              onFocus={() => setFocusedId(d.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  travelToPhysicalDestination({
                    districtId: d.id,
                    route: d.route,
                    mode: 'room',
                  });
                }
              }}
              className="cursor-pointer focus:outline-none"
              role="button"
              tabIndex={0}
              aria-label={`Open ${d.name} (${roomCount} dedicated rooms)`}
            >
              <rect
                x={cx - rw * 0.5 - (active ? 6 : 3)}
                y={cy - rd * 0.5 - (active ? 6 : 3)}
                width={rw + (active ? 12 : 6)}
                height={rd + (active ? 12 : 6)}
                fill={accent}
                fillOpacity={active ? 0.16 : isFocused ? 0.1 : 0.03}
                stroke={accent}
                strokeOpacity={active ? 0.9 : isFocused ? 0.65 : 0.3}
                strokeWidth={active ? 1.8 : 1}
              />
              <rect
                x={cx - rw * 0.5}
                y={cy - rd * 0.5}
                width={rw}
                height={rd}
                fill={isDark ? '#120f1e' : '#faf9fc'}
                stroke={accent}
                strokeWidth={active ? 1.6 : 1}
              />
              <text
                x={cx}
                y={cy + 3}
                textAnchor="middle"
                fill={accent}
                fontSize="9"
                fontFamily="ui-monospace, monospace"
                fontWeight="600"
              >
                {d.code} · {roomCount}R
              </text>
              <text
                x={cx}
                y={cy + rd * 0.5 + 16}
                textAnchor="middle"
                fill={active ? 'var(--text)' : 'var(--text-secondary)'}
                fontSize={active ? 12.5 : 10.5}
                fontFamily="Manrope, system-ui, sans-serif"
                fontWeight={active ? 600 : 500}
              >
                {d.name}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="pointer-events-none hidden sm:flex fixed top-[62px] left-7 z-10 pb-1 border-b border-line items-center gap-2.5 text-xs">
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: accentFor(focusedId) }} aria-hidden="true" />
        <span className="font-semibold text-ink">{previewDistrict.name}</span>
        <span className="text-ink-muted">— {previewPlace.purpose}</span>
        <span className="font-mono text-[10.5px] text-ink-muted">{previewRooms.length} rooms</span>
      </div>
    </div>
  );
}
