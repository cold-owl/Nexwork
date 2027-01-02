import { useMemo, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from 'lucide-react';
import type { NocturneOrientationSnapshot } from '../../lib/nocturneEvents';
import {
  DISTRICT_INK_ACCENTS,
  ILLUSTRATED_PALETTES,
} from '../../lib/illustratedSpatialSystem';
import {
  createNocturneCityMiniMapLayout,
  createNocturneFloorMiniMapLayout,
  projectNocturneCityPlayer,
  projectNocturneFloorPlayer,
} from '../../lib/nocturneMiniMap';
import { getAtlasBuildings } from '../../lib/nocturneAtlas';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';

interface NocturneMiniMapProps {
  orientation: NocturneOrientationSnapshot;
  theme: 'light' | 'dark';
  onDistrictSelect: (districtId: MasterplanDistrictId) => void;
}

function NocturneMiniMap({
  orientation,
  theme,
  onDistrictSelect,
}: NocturneMiniMapProps) {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const palette = ILLUSTRATED_PALETTES[theme];
  const cityLayout = useMemo(() => createNocturneCityMiniMapLayout(), []);
  const building = useMemo(
    () =>
      getAtlasBuildings().find((entry) =>
        entry.districtId === orientation.districtId &&
        (!orientation.buildingId || entry.buildingId === orientation.buildingId),
      ) ?? getAtlasBuildings().find((entry) => entry.districtId === orientation.districtId) ?? null,
    [orientation.buildingId, orientation.districtId],
  );
  const floorLayout = useMemo(
    () =>
      orientation.insideBuilding && building
        ? createNocturneFloorMiniMapLayout(building, orientation.floorIndex)
        : null,
    [building, orientation.floorIndex, orientation.insideBuilding],
  );
  const isFloorMap = Boolean(floorLayout && building);
  const accent = DISTRICT_INK_ACCENTS[orientation.districtId]?.[theme] ?? palette.accent;
  const cityPlayer = projectNocturneCityPlayer(cityLayout, orientation.playerX, orientation.playerZ);
  const floorPlayer =
    floorLayout && building
      ? projectNocturneFloorPlayer(
          floorLayout,
          orientation.playerX - building.worldCenter.x,
          orientation.playerZ - building.worldCenter.z,
        )
      : null;
  const activeRoomName = orientation.roomName || orientation.floorLabel;
  const panelWidth = expanded
    ? 'w-[min(320px,calc(100vw-24px))]'
    : 'w-[min(232px,calc(100vw-24px))] sm:w-[248px]';

  const handleDistrictKeyDown = (
    event: KeyboardEvent<SVGGElement>,
    districtId: MasterplanDistrictId,
  ) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onDistrictSelect(districtId);
  };

  return (
    <aside
      data-testid="nocturne-minimap"
      data-map-mode={isFloorMap ? 'floor' : 'city'}
      aria-label={isFloorMap ? 'Current floor minimap' : 'City minimap'}
      className={'pointer-events-auto fixed right-3 top-[52px] sm:right-5 sm:top-[56px] ' + panelWidth + ' overflow-hidden'}
      style={{
        zIndex: 22,
        color: palette.ink,
        background: 'linear-gradient(145deg, ' + palette.paper + ' 0%, ' + palette.paperAlt + ' 100%)',
        border: '1px solid ' + palette.outline,
        boxShadow: theme === 'dark'
          ? '3px 4px 0 rgba(0,0,0,0.30), inset 0 0 0 1px rgba(255,255,255,0.035)'
          : '3px 4px 0 rgba(55,43,28,0.16), inset 0 0 0 1px rgba(255,255,255,0.55)',
      }}
    >
      <div
        className="h-8 px-2.5 flex items-center justify-between gap-2 border-b"
        style={{ borderColor: palette.outlineSoft }}
      >
        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: accent, boxShadow: '0 0 0 2px ' + palette.accentSoft }}
          />
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.16em] truncate">
            {isFloorMap ? 'Floor plan' : 'City field map'}
          </span>
          <span className="font-mono text-[8px] opacity-55 shrink-0">
            {isFloorMap && floorLayout ? floorLayout.floorLabel : 'N · 01—09'}
          </span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="w-6 h-6 flex items-center justify-center hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            aria-label={expanded ? 'Shrink minimap' : 'Expand minimap'}
            aria-expanded={expanded}
          >
            {expanded
              ? <Minimize2 className="w-3 h-3" aria-hidden="true" />
              : <Maximize2 className="w-3 h-3" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="w-6 h-6 flex items-center justify-center hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            aria-label={collapsed ? 'Show minimap' : 'Collapse minimap'}
            aria-expanded={!collapsed}
          >
            {collapsed
              ? <ChevronDown className="w-3 h-3" aria-hidden="true" />
              : <ChevronUp className="w-3 h-3" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <>
          <div className="px-1.5 pt-1.5">
            <svg
              viewBox="0 0 320 212"
              role="img"
              aria-label={isFloorMap ? 'Architectural plan of the current floor' : 'Nine districts and their connecting streets'}
              className="block w-full h-auto"
            >
              <defs>
                <pattern id="nocturne-map-paper-grid" width="12" height="12" patternUnits="userSpaceOnUse">
                  <path
                    d="M 12 0 L 0 0 0 12"
                    fill="none"
                    stroke={palette.outlineSoft}
                    strokeWidth="0.45"
                    opacity="0.52"
                  />
                </pattern>
              </defs>
              <rect x="1" y="1" width="318" height="210" fill={palette.paperInset} stroke={palette.outlineSoft} strokeWidth="1" />
              <rect x="1" y="1" width="318" height="210" fill="url(#nocturne-map-paper-grid)" opacity="0.48" />

              {isFloorMap && floorLayout ? (
                <>
                  <rect
                    x={floorLayout.buildingBounds.x}
                    y={floorLayout.buildingBounds.y}
                    width={floorLayout.buildingBounds.width}
                    height={floorLayout.buildingBounds.height}
                    fill={palette.paperAlt}
                    stroke={palette.outline}
                    strokeWidth="1.6"
                  />
                  {floorLayout.rooms.map((room) => {
                    const active = orientation.locationId === room.roomId || activeRoomName === room.name;
                    return (
                      <g key={room.roomId}>
                        <rect
                          x={room.x}
                          y={room.y}
                          width={Math.max(0.5, room.width)}
                          height={Math.max(0.5, room.height)}
                          fill={active ? accent + '38' : room.isAtrium ? palette.accentSoft : palette.paper}
                          stroke={active ? accent : palette.outlineSoft}
                          strokeWidth={active ? 1.4 : 0.8}
                        />
                        {room.width > 26 && room.height > 10 ? (
                          <text
                            x={room.x + room.width * 0.5}
                            y={room.y + room.height * 0.5 + 2}
                            textAnchor="middle"
                            fontSize="5.2"
                            fontFamily="monospace"
                            fill={palette.inkSecondary}
                          >
                            {room.name.length > 18 ? room.name.slice(0, 17) + '…' : room.name}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                  {floorPlayer ? (
                    <g transform={'translate(' + floorPlayer.x + ' ' + floorPlayer.y + ') rotate(' + orientation.headingDeg + ')'}>
                      <circle r="7" fill={palette.warmHighlight} opacity="0.22" />
                      <path d="M 0 -8 L 5 5 L 0 2.5 L -5 5 Z" fill={palette.warmHighlight} stroke={palette.outline} strokeWidth="1.1" />
                    </g>
                  ) : null}
                </>
              ) : (
                <>
                  {cityLayout.roads.map((road) => (
                    <line
                      key={road.id}
                      x1={road.start.x}
                      y1={road.start.y}
                      x2={road.end.x}
                      y2={road.end.y}
                      stroke={road.kind === 'boulevard' ? palette.inkMuted : palette.outlineSoft}
                      strokeWidth={road.kind === 'boulevard' ? 3.4 : road.kind === 'bridge' ? 1.8 : 2.2}
                      strokeDasharray={road.kind === 'bridge' ? '4 3' : undefined}
                      strokeLinecap="round"
                      opacity={road.kind === 'boulevard' ? 0.68 : 0.82}
                    />
                  ))}
                  {cityLayout.districts.map((district) => {
                    const isCurrent = district.id === orientation.districtId;
                    const districtAccent = DISTRICT_INK_ACCENTS[district.id][theme];
                    return (
                      <g
                        key={district.id}
                        role="button"
                        tabIndex={0}
                        aria-label={'Travel to ' + district.name}
                        onClick={() => onDistrictSelect(district.id)}
                        onKeyDown={(event) => handleDistrictKeyDown(event, district.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <title>{district.name + ' · select district'}</title>
                        <rect
                          x={district.x}
                          y={district.y}
                          width={district.width}
                          height={district.height}
                          rx="2.5"
                          fill={isCurrent ? districtAccent + '30' : palette.paper}
                          stroke={isCurrent ? districtAccent : palette.outline}
                          strokeWidth={isCurrent ? 1.8 : 1}
                        />
                        <path
                          d={'M ' + (district.x + 3) + ' ' + (district.y + 3) + ' h ' + Math.max(2, district.width - 6)}
                          stroke={districtAccent}
                          strokeWidth="1"
                          opacity="0.65"
                        />
                        <text
                          x={district.center.x}
                          y={district.center.y + 2}
                          textAnchor="middle"
                          fontSize="6"
                          fontWeight="bold"
                          fontFamily="monospace"
                          fill={isCurrent ? districtAccent : palette.inkSecondary}
                        >
                          {district.code}
                        </text>
                      </g>
                    );
                  })}
                  <g transform={'translate(' + cityPlayer.x + ' ' + cityPlayer.y + ') rotate(' + orientation.headingDeg + ')'}>
                    <circle r="7" fill={palette.warmHighlight} opacity="0.2" />
                    <path d="M 0 -8 L 5 5 L 0 2.5 L -5 5 Z" fill={palette.warmHighlight} stroke={palette.outline} strokeWidth="1.1" />
                    {cityPlayer.atMapEdge ? <circle r="10" fill="none" stroke={palette.warmHighlight} strokeDasharray="2 2" /> : null}
                  </g>
                </>
              )}

              <g transform="translate(297 20)" opacity="0.85" aria-hidden="true">
                <path d="M 0 8 L 0 -6 M -3 -2 L 0 -7 L 3 -2" stroke={palette.ink} strokeWidth="1.2" fill="none" />
                <text x="0" y="15" textAnchor="middle" fontSize="7" fontFamily="monospace" fill={palette.ink}>N</text>
              </g>
            </svg>
          </div>
          <div
            className="px-2.5 py-1.5 border-t flex items-center justify-between gap-2"
            style={{ borderColor: palette.outlineSoft }}
          >
            <div className="min-w-0">
              <p className="text-[10px] font-bold truncate">{isFloorMap ? (orientation.buildingName || orientation.districtName) : orientation.districtName}</p>
              <p className="font-mono text-[8px] uppercase tracking-wider truncate opacity-60">
                {isFloorMap ? activeRoomName : 'Live position · click a district'}
              </p>
            </div>
            <span className="font-mono text-[8px] shrink-0 opacity-60">
              {Math.round(orientation.headingDeg).toString().padStart(3, '0')}°
            </span>
          </div>
        </>
      ) : (
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold truncate">{orientation.districtName}</span>
          <span className="font-mono text-[8px] opacity-60">{Math.round(orientation.headingDeg)}°</span>
        </div>
      )}
    </aside>
  );
}

export default NocturneMiniMap;
