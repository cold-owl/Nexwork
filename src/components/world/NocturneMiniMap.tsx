import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Layers,
  LocateFixed,
  Maximize2,
  Minimize2,
  Navigation,
  X,
} from 'lucide-react';
import type { NocturneOrientationSnapshot } from '../../lib/nocturneEvents';
import {
  DISTRICT_INK_ACCENTS,
  ILLUSTRATED_PALETTES,
  buildSketchRectPath,
} from '../../lib/illustratedSpatialSystem';
import {
  DEFAULT_MINIMAP_LAYERS,
  NOCTURNE_MINIMAP_SIZE,
  compassBearingToCardinal,
  computeMiniMapGuidance,
  createNocturneCityMiniMapLayout,
  createNocturneDistrictMiniMapLayout,
  createNocturneFloorMiniMapLayout,
  headingYawToCompassBearingDeg,
  headingYawToSvgRotationDeg,
  projectNocturneCityPlayer,
  projectNocturneDistrictPlayer,
  projectNocturneFloorPlayer,
  projectNocturneFloorPlayerClamped,
  resolveMiniMapDimensions,
  type CityMiniMapLayout,
  type DistrictMiniMapLayout,
  type FloorMiniMapLayout,
  type MiniMapDestination,
  type MiniMapLayerVisibility,
  type MiniMapLevel,
  type MiniMapPoint,
} from '../../lib/nocturneMiniMap';
import { getAtlasBuildings } from '../../lib/nocturneAtlas';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';

interface NocturneMiniMapProps {
  orientation: NocturneOrientationSnapshot;
  theme: 'light' | 'dark';
  onDistrictSelect: (districtId: MasterplanDistrictId) => void;
  onRoomSelect?: (roomId: string, route: string) => void;
  externalDestination?: MiniMapDestination | null;
}

function ptsToSvg(pts: readonly MiniMapPoint[]): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

function ptsToPath(pts: readonly MiniMapPoint[], closed = false): string {
  if (pts.length === 0) return '';
  const body = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  return closed ? `${body} Z` : body;
}

function shortLabel(text: string, max = 18): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function useMiniMapColors(theme: 'light' | 'dark') {
  return useMemo(() => {
    const p = ILLUSTRATED_PALETTES[theme];
    return {
      palette: p,
      waterFill: theme === 'dark' ? 'rgba(92, 146, 186, 0.24)' : 'rgba(116, 162, 196, 0.28)',
      waterStroke: theme === 'dark' ? 'rgba(130, 186, 224, 0.42)' : 'rgba(65, 112, 148, 0.48)',
      parkFill: theme === 'dark' ? 'rgba(96, 152, 118, 0.20)' : 'rgba(122, 168, 130, 0.26)',
      parkStroke: theme === 'dark' ? 'rgba(124, 186, 146, 0.36)' : 'rgba(72, 122, 82, 0.38)',
      plazaFill: theme === 'dark' ? 'rgba(220, 208, 184, 0.08)' : 'rgba(196, 178, 146, 0.28)',
      roadFill: theme === 'dark' ? 'rgba(209, 202, 185, 0.22)' : 'rgba(84, 74, 62, 0.22)',
      roadEdge: theme === 'dark' ? 'rgba(13, 15, 26, 0.55)' : 'rgba(34, 28, 51, 0.34)',
      routeStroke: p.warmHighlight,
      shadowFill: theme === 'dark' ? 'rgba(0, 0, 0, 0.38)' : 'rgba(34, 28, 51, 0.14)',
      furnitureFill: theme === 'dark' ? 'rgba(245, 239, 224, 0.08)' : 'rgba(64, 57, 84, 0.11)',
    };
  }, [theme]);
}

interface CityStaticLayerProps {
  layout: CityMiniMapLayout;
  theme: 'light' | 'dark';
  layers: MiniMapLayerVisibility;
  currentDistrictId: MasterplanDistrictId;
  destinationDistrictId: MasterplanDistrictId | null;
  onSelectDistrict: (id: MasterplanDistrictId) => void;
  onHover: (label: string | null) => void;
}

const CityStaticLayer = memo(function CityStaticLayer({
  layout,
  theme,
  layers,
  currentDistrictId,
  destinationDistrictId,
  onSelectDistrict,
  onHover,
}: CityStaticLayerProps) {
  const colors = useMiniMapColors(theme);
  const { palette } = colors;

  const onDistrictKeyDown = (e: KeyboardEvent<SVGGElement>, id: MasterplanDistrictId) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onSelectDistrict(id);
  };

  return (
    <g>
      {/* Distant Grand Canal outer ring (clipped cleanly to field-guide frame) */}
      {layers.details ? (
        <circle
          cx={layout.canalCenter.x}
          cy={layout.canalCenter.y}
          r={(layout.canalInnerR + layout.canalOuterR) * 0.5}
          fill="none"
          stroke={colors.waterStroke}
          strokeWidth={Math.max(1.5, layout.canalOuterR - layout.canalInnerR)}
          opacity={0.42}
        />
      ) : null}

      {/* Real inner urban parks & ponds from worldCollisionRegistry */}
      {layers.details
        ? layout.parks.map((pk) => (
            <g
              key={pk.id}
              transform={`translate(${pk.cx.toFixed(1)} ${pk.cy.toFixed(1)}) rotate(${pk.rotDeg.toFixed(1)})`}
            >
              <ellipse
                rx={pk.rx}
                ry={pk.ry}
                fill={colors.parkFill}
                stroke={colors.parkStroke}
                strokeWidth="0.65"
                strokeDasharray="2.5 1.8"
              />
              {pk.hasPond && pk.pondR > 0.6 ? (
                <circle
                  r={pk.pondR}
                  fill={colors.waterFill}
                  stroke={colors.waterStroke}
                  strokeWidth="0.5"
                />
              ) : null}
            </g>
          ))
        : null}

      {/* Trimmed canonical roads & elevated bridges */}
      {layout.roads.map((road) => {
        const isBridge = road.kind === 'bridge';
        const isBoulevard = road.kind === 'boulevard';
        const baseW = isBoulevard ? 4.4 : isBridge ? 3.2 : 2.8;
        return (
          <g key={road.id}>
            <line
              x1={road.fullStart.x}
              y1={road.fullStart.y}
              x2={road.fullEnd.x}
              y2={road.fullEnd.y}
              stroke={colors.roadEdge}
              strokeWidth={baseW + 1.2}
              strokeLinecap="round"
              opacity={0.45}
            />
            <line
              x1={road.fullStart.x}
              y1={road.fullStart.y}
              x2={road.fullEnd.x}
              y2={road.fullEnd.y}
              stroke={isBridge ? palette.paperAlt : colors.roadFill}
              strokeWidth={baseW}
              strokeLinecap="round"
            />
            {isBoulevard || isBridge ? (
              <line
                x1={road.start.x}
                y1={road.start.y}
                x2={road.end.x}
                y2={road.end.y}
                stroke={isBridge ? palette.outline : palette.paper}
                strokeWidth="0.65"
                strokeDasharray={isBridge ? '2.4 1.6' : '3.5 3'}
                opacity={isBridge ? 0.65 : 0.55}
              />
            ) : null}
          </g>
        );
      })}

      {/* Optional Maglev lines & PRT pod routes */}
      {layers.transit ? (
        <g opacity={0.82}>
          {layout.podRoutes.map((route) => (
            <path
              key={route.id}
              d={ptsToPath(route.points)}
              fill="none"
              stroke={palette.inkMuted}
              strokeWidth="0.7"
              strokeDasharray="1.8 2.2"
              opacity={0.62}
            />
          ))}
          {layout.transitLines.map((line) => (
            <path
              key={line.id}
              d={ptsToPath(line.points, line.closed)}
              fill="none"
              stroke={line.id === 'core-loop' ? palette.accent : colors.waterStroke}
              strokeWidth="1.1"
              strokeDasharray={line.id === 'horizon-spur' ? '3.5 2' : undefined}
              opacity={0.78}
            />
          ))}
        </g>
      ) : null}

      {/* All 9 canonical districts with real parcel, plaza, sub-components & building footprints */}
      {layout.districts.map((district) => {
        const isCurrent = district.id === currentDistrictId;
        const isDest = district.id === destinationDistrictId;
        const dAccent = DISTRICT_INK_ACCENTS[district.id][theme];
        return (
          <g
            key={district.id}
            role="button"
            tabIndex={0}
            aria-label={`Inspect and navigate to ${district.name}`}
            data-district-id={district.id}
            onClick={() => onSelectDistrict(district.id)}
            onKeyDown={(e) => onDistrictKeyDown(e, district.id)}
            onMouseEnter={() => onHover(`${district.code} · ${district.name}`)}
            onMouseLeave={() => onHover(null)}
            style={{ cursor: 'pointer' }}
            className="focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <title>{`${district.code} ${district.name} — click for district view`}</title>

            {/* District masterplan parcel */}
            <rect
              x={district.x}
              y={district.y}
              width={district.width}
              height={district.height}
              rx="1.5"
              fill={isCurrent ? `${dAccent}22` : isDest ? `${palette.warmHighlight}1f` : 'transparent'}
              stroke={isDest ? palette.warmHighlight : isCurrent ? dAccent : palette.outlineSoft}
              strokeWidth={isDest ? 1.3 : isCurrent ? 1.1 : 0.65}
              strokeDasharray={isCurrent || isDest ? undefined : '2.2 1.6'}
            />

            {/* Civic arrival plaza */}
            <polygon
              points={ptsToSvg(district.plazaPolygon)}
              fill={colors.plazaFill}
              stroke={palette.outlineSoft}
              strokeWidth="0.5"
            />

            {/* Secondary sub-components */}
            {layers.details
              ? district.subFootprints.map((sub) => (
                  <rect
                    key={sub.id}
                    x={sub.x}
                    y={sub.y}
                    width={Math.max(1.2, sub.width)}
                    height={Math.max(1.2, sub.height)}
                    fill={palette.paperAlt}
                    stroke={palette.outlineSoft}
                    strokeWidth="0.45"
                    opacity={0.72}
                  />
                ))
              : null}

            {/* Cel-shaded drop shadow for principal megabuilding */}
            <rect
              x={district.building.x + 1.5}
              y={district.building.y + 1.8}
              width={district.building.width}
              height={district.building.height}
              fill={colors.shadowFill}
            />

            {/* Real principal megabuilding footprint */}
            <rect
              x={district.building.x}
              y={district.building.y}
              width={district.building.width}
              height={district.building.height}
              fill={isCurrent ? `${dAccent}34` : palette.paper}
              stroke={isDest ? palette.warmHighlight : isCurrent ? dAccent : palette.outline}
              strokeWidth={isCurrent || isDest ? 1.35 : 0.95}
            />

            {/* Central atrium skylight outline */}
            <rect
              x={district.building.atrium.x}
              y={district.building.atrium.y}
              width={district.building.atrium.width}
              height={district.building.atrium.height}
              fill={isCurrent ? palette.paper : palette.paperInset}
              stroke={dAccent}
              strokeWidth="0.55"
              opacity={0.85}
            />

            {/* True entrance doorway mark */}
            <line
              x1={district.building.door.x1}
              y1={district.building.door.y1}
              x2={district.building.door.x2}
              y2={district.building.door.y2}
              stroke={dAccent}
              strokeWidth="1.9"
              strokeLinecap="square"
            />

            {layers.labels ? (
              <text
                x={district.center.x}
                y={district.center.y + 2}
                textAnchor="middle"
                fontSize="5.4"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
                fill={isCurrent ? dAccent : palette.ink}
              >
                {district.code}
              </text>
            ) : null}
          </g>
        );
      })}

      {/* Maglev stations & PRT pod stops */}
      {layers.transit ? (
        <g>
          {layout.podStops.map((stop) => (
            <circle
              key={stop.id}
              cx={stop.x}
              cy={stop.y}
              r="1.45"
              fill={palette.paper}
              stroke={palette.inkMuted}
              strokeWidth="0.65"
            >
              <title>{stop.label}</title>
            </circle>
          ))}
          {layout.stations.map((st) => (
            <g key={st.id} transform={`translate(${st.x.toFixed(1)} ${st.y.toFixed(1)})`}>
              <title>{`${st.code} · ${st.name}`}</title>
              <rect
                x="-2.8"
                y="-2.8"
                width="5.6"
                height="5.6"
                transform="rotate(45)"
                fill={palette.paper}
                stroke={st.lines.includes('core-loop') ? palette.accent : colors.waterStroke}
                strokeWidth="0.9"
              />
              <circle
                r="0.9"
                fill={st.lines.includes('core-loop') ? palette.accent : colors.waterStroke}
              />
            </g>
          ))}
        </g>
      ) : null}
    </g>
  );
});

interface DistrictStaticLayerProps {
  layout: DistrictMiniMapLayout;
  theme: 'light' | 'dark';
  layers: MiniMapLayerVisibility;
  onEnterBuilding: () => void;
  onHover: (label: string | null) => void;
}

const DistrictStaticLayer = memo(function DistrictStaticLayer({
  layout,
  theme,
  layers,
  onEnterBuilding,
  onHover,
}: DistrictStaticLayerProps) {
  const colors = useMiniMapColors(theme);
  const { palette } = colors;
  const accent = DISTRICT_INK_ACCENTS[layout.districtId][theme];

  const handleBuildingKey = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onEnterBuilding();
  };

  return (
    <g>
      {/* Approaching canonical roads */}
      {layout.roads.map((road) => (
        <g key={road.id} opacity={0.78}>
          <line
            x1={road.start.x}
            y1={road.start.y}
            x2={road.end.x}
            y2={road.end.y}
            stroke={colors.roadEdge}
            strokeWidth={road.widthPx + 1.2}
          />
          <line
            x1={road.start.x}
            y1={road.start.y}
            x2={road.end.x}
            y2={road.end.y}
            stroke={colors.roadFill}
            strokeWidth={road.widthPx}
          />
          <line
            x1={road.start.x}
            y1={road.start.y}
            x2={road.end.x}
            y2={road.end.y}
            stroke={palette.paper}
            strokeWidth="0.65"
            strokeDasharray={road.kind === 'bridge' ? '2 2' : '4 3.5'}
            opacity={0.55}
          />
        </g>
      ))}

      {/* District parcel outline */}
      <rect
        x={layout.parcelBounds.x}
        y={layout.parcelBounds.y}
        width={layout.parcelBounds.width}
        height={layout.parcelBounds.height}
        fill={palette.paperAlt}
        fillOpacity={0.38}
        stroke={palette.outlineSoft}
        strokeWidth="0.9"
        strokeDasharray="3.5 2.5"
      />

      {/* Landscape/courtyard/garden sub-components */}
      {layers.details
        ? layout.components
            .filter((c) => c.kind === 'garden' || c.kind === 'courtyard' || c.kind === 'plaza' || c.kind === 'deck')
            .map((comp) => {
              const isGreen = comp.kind === 'garden';
              return (
                <g key={comp.id}>
                  <title>{comp.label}</title>
                  <rect
                    x={comp.x}
                    y={comp.y}
                    width={comp.width}
                    height={comp.height}
                    fill={isGreen ? colors.parkFill : colors.plazaFill}
                    stroke={isGreen ? colors.parkStroke : palette.outlineSoft}
                    strokeWidth="0.6"
                    strokeDasharray={comp.kind === 'garden' ? '2 1.5' : undefined}
                  />
                </g>
              );
            })
        : null}

      {/* Civic entrance arrival plaza */}
      <polygon
        points={ptsToSvg(layout.plaza.apronPolygon)}
        fill={colors.plazaFill}
        stroke={palette.outline}
        strokeWidth="0.7"
      />
      <polygon
        points={ptsToSvg(layout.plaza.promenadePolygon)}
        fill={palette.paper}
        stroke={palette.outlineSoft}
        strokeWidth="0.55"
      />
      {layout.plaza.parkPolygon ? (
        <polygon
          points={ptsToSvg(layout.plaza.parkPolygon)}
          fill={colors.parkFill}
          stroke={colors.parkStroke}
          strokeWidth="0.75"
          strokeDasharray="3 2"
        >
          <title>Draftwork Park (Commons Plaza)</title>
        </polygon>
      ) : null}
      {layers.details ? (
        <>
          {layout.plaza.lawns.map((poly, i) => (
            <polygon
              key={`lawn-${i}`}
              points={ptsToSvg(poly)}
              fill={colors.parkFill}
              stroke={colors.parkStroke}
              strokeWidth="0.5"
            />
          ))}
          {layout.plaza.pools.map((poly, i) => (
            <polygon
              key={`pool-${i}`}
              points={ptsToSvg(poly)}
              fill={colors.waterFill}
              stroke={colors.waterStroke}
              strokeWidth="0.65"
            />
          ))}
          {layout.plaza.benches.map((poly, i) => (
            <polygon
              key={`bench-${i}`}
              points={ptsToSvg(poly)}
              fill={colors.furnitureFill}
              stroke={palette.outlineSoft}
              strokeWidth="0.4"
            />
          ))}
          {layout.plaza.planters.map((pt, i) => (
            <circle
              key={`planter-${i}`}
              cx={pt.x}
              cy={pt.y}
              r="1.9"
              fill={colors.parkFill}
              stroke={colors.parkStroke}
              strokeWidth="0.55"
            />
          ))}
        </>
      ) : null}

      {/* Architectural secondary structures */}
      {layout.components
        .filter((c) => c.kind !== 'garden' && c.kind !== 'courtyard' && c.kind !== 'plaza' && c.kind !== 'deck')
        .map((comp) => (
          <g
            key={comp.id}
            onMouseEnter={() => onHover(comp.label)}
            onMouseLeave={() => onHover(null)}
          >
            <title>{comp.label}</title>
            <rect
              x={comp.x}
              y={comp.y}
              width={comp.width}
              height={comp.height}
              rx={comp.kind === 'dome' ? Math.min(comp.width, comp.height) * 0.25 : 0.8}
              fill={palette.paperAlt}
              fillOpacity={0.62}
              stroke={palette.outlineSoft}
              strokeWidth="0.6"
              strokeDasharray="1.8 1.2"
            />
          </g>
        ))}

      {/* Principal megabuilding — clickable to open interior floor plan */}
      <g
        role="button"
        tabIndex={0}
        aria-label={`Open ${layout.buildingName} floor plan`}
        onClick={onEnterBuilding}
        onKeyDown={handleBuildingKey}
        onMouseEnter={() => onHover(`${layout.buildingName} · open floor plan`)}
        onMouseLeave={() => onHover(null)}
        style={{ cursor: 'pointer' }}
        className="focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <title>{`${layout.buildingName} · ${layout.floorsCount} floors · ${layout.totalRooms} rooms`}</title>
        <rect
          x={layout.buildingBounds.x + 2.5}
          y={layout.buildingBounds.y + 3}
          width={layout.buildingBounds.width}
          height={layout.buildingBounds.height}
          fill={colors.shadowFill}
        />
        <rect
          x={layout.buildingBounds.x}
          y={layout.buildingBounds.y}
          width={layout.buildingBounds.width}
          height={layout.buildingBounds.height}
          fill={palette.paper}
          stroke={palette.outline}
          strokeWidth="1.5"
        />
        <rect
          x={layout.atriumBounds.x}
          y={layout.atriumBounds.y}
          width={layout.atriumBounds.width}
          height={layout.atriumBounds.height}
          fill={palette.paperInset}
          stroke={accent}
          strokeWidth="0.85"
          strokeDasharray="2.5 1.8"
        />
        {/* True entrance portal gap & threshold */}
        <line
          x1={layout.entranceDoor.x1}
          y1={layout.entranceDoor.y1}
          x2={layout.entranceDoor.x2}
          y2={layout.entranceDoor.y2}
          stroke={palette.paper}
          strokeWidth="3.2"
        />
        <line
          x1={layout.entranceDoor.x1}
          y1={layout.entranceDoor.y1}
          x2={layout.entranceDoor.x2}
          y2={layout.entranceDoor.y2}
          stroke={accent}
          strokeWidth="2"
        />
        {layers.labels ? (() => {
          const cx = layout.buildingBounds.x + layout.buildingBounds.width * 0.5;
          const cy = layout.buildingBounds.y + layout.buildingBounds.height * 0.5;
          const maxChars = Math.max(8, Math.floor((layout.buildingBounds.width - 8) / 3.4));
          return (
            <g pointerEvents="none">
              <text
                x={cx}
                y={cy - 3.6}
                textAnchor="middle"
                fontSize="5.6"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
                fill={accent}
                stroke={palette.paper}
                strokeWidth="2.4"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
              >
                {shortLabel(layout.name, maxChars)}
              </text>
              <text
                x={cx}
                y={cy + 4.8}
                textAnchor="middle"
                fontSize="4.2"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
                fill={palette.inkSecondary}
                stroke={palette.paper}
                strokeWidth="2.2"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
              >
                {`${layout.floorsCount}F · ${layout.totalRooms}R`}
              </text>
            </g>
          );
        })() : null}
      </g>

      {/* Entrance & exit survey ticks */}
      <g aria-hidden="true">
        <circle cx={layout.entrancePoint.x} cy={layout.entrancePoint.y} r="2.2" fill={accent} stroke={palette.paper} strokeWidth="0.8" />
        <circle cx={layout.exitPoint.x} cy={layout.exitPoint.y} r="1.4" fill="none" stroke={palette.inkMuted} strokeWidth="0.7" />
      </g>

      {/* Transit stations & PRT pod stops within district close-up */}
      {layers.transit ? (
        <g>
          {layout.podStops.map((stop) => (
            <g key={stop.id}>
              <title>{stop.label}</title>
              <circle cx={stop.x} cy={stop.y} r="2.8" fill={palette.paper} stroke={palette.inkSecondary} strokeWidth="0.9" />
              {layers.labels ? (
                <text x={stop.x} y={stop.y - 4.2} textAnchor="middle" fontSize="4.2" fontFamily="JetBrains Mono, monospace" fill={palette.inkSecondary}>
                  Pod
                </text>
              ) : null}
            </g>
          ))}
          {layout.stations.map((st) => (
            <g key={st.id} transform={`translate(${st.x.toFixed(1)} ${st.y.toFixed(1)})`}>
              <title>{`${st.code} · ${st.name}`}</title>
              <rect x="-4" y="-4" width="8" height="8" transform="rotate(45)" fill={palette.paper} stroke={palette.accent} strokeWidth="1" />
              {layers.labels ? (
                <text y="1.5" textAnchor="middle" fontSize="4.2" fontWeight="700" fontFamily="JetBrains Mono, monospace" fill={palette.accent}>
                  {st.code}
                </text>
              ) : null}
            </g>
          ))}
          {layout.edgeIndicators.map((ind) => (
            <g key={ind.id} transform={`translate(${ind.x.toFixed(1)} ${ind.y.toFixed(1)})`}>
              <title>{`${ind.label} station · ${ind.distanceM} m ${compassBearingToCardinal(ind.bearingDeg)}`}</title>
              <circle r="5.5" fill={palette.paper} stroke={palette.accent} strokeWidth="0.85" strokeDasharray="1.8 1.2" />
              <text y="1.6" textAnchor="middle" fontSize="4.2" fontWeight="700" fontFamily="JetBrains Mono, monospace" fill={palette.accent}>
                {ind.label}
              </text>
            </g>
          ))}
        </g>
      ) : null}
    </g>
  );
});

interface FloorStaticLayerProps {
  layout: FloorMiniMapLayout;
  theme: 'light' | 'dark';
  layers: MiniMapLayerVisibility;
  activeRoomId: string | null;
  destinationRoomId: string | null;
  onSelectRoom: (roomId: string) => void;
  onHover: (label: string | null) => void;
}

const FloorStaticLayer = memo(function FloorStaticLayer({
  layout,
  theme,
  layers,
  activeRoomId,
  destinationRoomId,
  onSelectRoom,
  onHover,
}: FloorStaticLayerProps) {
  const colors = useMiniMapColors(theme);
  const { palette } = colors;
  const accent = DISTRICT_INK_ACCENTS[layout.districtId][theme];

  const handleRoomKey = (e: KeyboardEvent<SVGGElement>, roomId: string) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onSelectRoom(roomId);
  };

  return (
    <g>
      {/* Subtle architectural drop shadow beneath building slab */}
      <rect
        x={layout.buildingBounds.x + 2.2}
        y={layout.buildingBounds.y + 2.8}
        width={layout.buildingBounds.width}
        height={layout.buildingBounds.height}
        fill={colors.shadowFill}
      />

      {/* Main floor plate */}
      <rect
        x={layout.buildingBounds.x}
        y={layout.buildingBounds.y}
        width={layout.buildingBounds.width}
        height={layout.buildingBounds.height}
        fill={palette.paperAlt}
        stroke={palette.outline}
        strokeWidth="1.2"
      />

      {/* Public ground-floor entrance corridor */}
      {layout.entranceCorridor ? (
        <rect
          x={layout.entranceCorridor.x}
          y={layout.entranceCorridor.y}
          width={layout.entranceCorridor.width}
          height={layout.entranceCorridor.height}
          fill={palette.paper}
          opacity={0.72}
        />
      ) : null}

      {/* Central atrium area (dashed void hatch on upper floors) */}
      <rect
        x={layout.atriumBounds.x}
        y={layout.atriumBounds.y}
        width={layout.atriumBounds.width}
        height={layout.atriumBounds.height}
        fill={layout.atriumBounds.isOpenVoid ? 'url(#nocturne-map-void-hatch)' : palette.paperInset}
        stroke={palette.outlineSoft}
        strokeWidth="0.7"
        strokeDasharray={layout.atriumBounds.isOpenVoid ? '2.5 2' : undefined}
      />

      {/* Actual room footprints (active strictly via canonical roomId) */}
      {layout.rooms.map((room) => {
        const isCurrent = activeRoomId !== null && activeRoomId === room.roomId;
        const isDest = destinationRoomId !== null && destinationRoomId === room.roomId;
        return (
          <g
            key={room.roomId}
            role="button"
            tabIndex={0}
            aria-label={`Select room ${room.name}`}
            data-room-id={room.roomId}
            onClick={() => onSelectRoom(room.roomId)}
            onKeyDown={(e) => handleRoomKey(e, room.roomId)}
            onMouseEnter={() => onHover(room.name)}
            onMouseLeave={() => onHover(null)}
            style={{ cursor: 'pointer' }}
            className="focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <title>{`${room.name} — click to route`}</title>
            <rect
              x={room.x}
              y={room.y}
              width={Math.max(1, room.width)}
              height={Math.max(1, room.height)}
              fill={
                isCurrent
                  ? `${accent}30`
                  : isDest
                    ? `${palette.warmHighlight}28`
                    : room.isAtrium
                      ? 'transparent'
                      : palette.paper
              }
              stroke={isDest ? palette.warmHighlight : isCurrent ? accent : 'transparent'}
              strokeWidth={isDest ? 1.35 : isCurrent ? 1.2 : 0}
            />
          </g>
        );
      })}

      {/* Furniture sketch footprints (optional detail layer) */}
      {layers.details
        ? layout.furniture.map((f) => (
            <rect
              key={f.id}
              x={f.x}
              y={f.y}
              width={f.width}
              height={f.height}
              fill={colors.furnitureFill}
              stroke={palette.outlineSoft}
              strokeWidth="0.3"
              opacity={0.78}
              pointerEvents="none"
            />
          ))
        : null}

      {/* Real exterior, partition, railing & pillar geometry */}
      <g pointerEvents="none">
        {layout.walls.map((wall) => (
          <rect
            key={wall.id}
            x={wall.x}
            y={wall.y}
            width={wall.width}
            height={wall.height}
            fill={
              wall.kind === 'exterior'
                ? palette.outline
                : wall.kind === 'pillar'
                  ? palette.ink
                  : wall.kind === 'railing'
                    ? palette.inkMuted
                    : palette.inkSecondary
            }
            opacity={wall.kind === 'railing' ? 0.55 : wall.kind === 'partition' ? 0.85 : 0.95}
          />
        ))}
      </g>

      {/* Main ground-floor entrance doorway threshold */}
      {layout.floorIndex === 0 ? (
        <line
          x1={layout.entranceGap.x1}
          y1={layout.entranceGap.y1}
          x2={layout.entranceGap.x2}
          y2={layout.entranceGap.y2}
          stroke={accent}
          strokeWidth="2.4"
          strokeLinecap="butt"
          pointerEvents="none"
        />
      ) : null}

      {/* Real staircases with architectural tread marks & direction cue */}
      {layout.stairs.map((stair) => (
        <g key={stair.id} pointerEvents="none">
          <title>{`Stairs ${stair.direction === 'up' ? 'up to' : 'down to'} L${(stair.direction === 'up' ? stair.toFloor : stair.fromFloor) + 1}`}</title>
          <rect
            x={stair.x}
            y={stair.y}
            width={stair.width}
            height={stair.height}
            fill={palette.paper}
            stroke={palette.outline}
            strokeWidth="0.8"
          />
          {stair.treads.map((t, i) => (
            <line
              key={i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={palette.outlineSoft}
              strokeWidth="0.55"
            />
          ))}
          <text
            x={stair.center.x}
            y={stair.center.y + 1.6}
            textAnchor="middle"
            fontSize="4.8"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
            fill={palette.ink}
          >
            {stair.direction === 'up' ? '↑' : '↓'}
          </text>
        </g>
      ))}

      {/* Real elevator shaft symbol */}
      <g pointerEvents="none">
        <title>{layout.elevator.label}</title>
        <rect
          x={layout.elevator.x}
          y={layout.elevator.y}
          width={layout.elevator.width}
          height={layout.elevator.height}
          fill={palette.paperInset}
          stroke={palette.outline}
          strokeWidth="0.9"
        />
        <path
          d={`M ${layout.elevator.x} ${layout.elevator.y} L ${layout.elevator.x + layout.elevator.width} ${layout.elevator.y + layout.elevator.height} M ${layout.elevator.x + layout.elevator.width} ${layout.elevator.y} L ${layout.elevator.x} ${layout.elevator.y + layout.elevator.height}`}
          stroke={palette.outlineSoft}
          strokeWidth="0.55"
        />
        <text
          x={layout.elevator.center.x}
          y={layout.elevator.center.y + 1.6}
          textAnchor="middle"
          fontSize="4.4"
          fontWeight="700"
          fontFamily="JetBrains Mono, monospace"
          fill={palette.ink}
        >
          L
        </text>
      </g>

      {/* Room labels — clipped strictly inside each room footprint and clear of pins/stairs */}
      {layers.labels ? (
        <g pointerEvents="none">
          <defs>
            {layout.rooms.map((room) => (
              <clipPath key={`clip-${room.roomId}`} id={`mm-room-clip-${room.roomId}`}>
                <rect
                  x={room.x + 1.5}
                  y={room.y + 1.5}
                  width={Math.max(1, room.width - 3)}
                  height={Math.max(1, room.height - 3)}
                />
              </clipPath>
            ))}
          </defs>
          {layout.rooms.map((room) => {
            if (room.width < 22 || room.height < 11) return null;
            const isCurrent = activeRoomId !== null && activeRoomId === room.roomId;
            const isDest = destinationRoomId !== null && destinationRoomId === room.roomId;
            const fontSize = room.width < 34 ? 3.9 : 4.4;
            const maxChars = Math.max(5, Math.floor((room.width - 6) / (fontSize * 0.62)));
            const labelY = isDest
              ? Math.min(room.y + room.height - 3.5, room.center.y + 7.2)
              : room.isAtrium
                ? Math.min(room.y + room.height - 4.5, room.y + room.height * 0.78)
                : room.center.y + 1.6;
            return (
              <text
                key={`${room.roomId}:lbl`}
                x={room.center.x}
                y={labelY}
                textAnchor="middle"
                fontSize={fontSize}
                fontWeight={isCurrent || isDest ? '700' : '600'}
                fontFamily="JetBrains Mono, monospace"
                fill={isCurrent ? accent : isDest ? palette.warmHighlight : palette.inkSecondary}
                stroke={palette.paper}
                strokeWidth="2"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
                clipPath={`url(#mm-room-clip-${room.roomId})`}
              >
                {shortLabel(room.name, maxChars)}
              </text>
            );
          })}
        </g>
      ) : null}
    </g>
  );
});

function NocturneMiniMap({
  orientation,
  theme,
  onDistrictSelect,
  onRoomSelect,
  externalDestination = null,
}: NocturneMiniMapProps) {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layers, setLayers] = useState<MiniMapLayerVisibility>(DEFAULT_MINIMAP_LAYERS);
  const [manualLevel, setManualLevel] = useState<MiniMapLevel | null>(null);
  const [focusedDistrictId, setFocusedDistrictId] = useState<MasterplanDistrictId | null>(null);
  const [manualFloorIndex, setManualFloorIndex] = useState<number | null>(null);
  const [destination, setDestination] = useState<MiniMapDestination | null>(externalDestination);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    if (externalDestination !== null) {
      setDestination(externalDestination);
    }
  }, [externalDestination]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Automatically clear manual overrides when the player walks into/out of a building or changes floors
  useEffect(() => {
    setManualLevel(null);
    if (orientation.insideBuilding) {
      setFocusedDistrictId(orientation.districtId);
    }
  }, [orientation.insideBuilding, orientation.districtId]);

  useEffect(() => {
    setManualFloorIndex(null);
  }, [orientation.floorIndex, orientation.buildingId]);

  const colors = useMiniMapColors(theme);
  const { palette } = colors;
  const atlasBuildings = useMemo(() => getAtlasBuildings(), []);
  const cityLayout = useMemo(() => createNocturneCityMiniMapLayout(), []);

  const activeLevel: MiniMapLevel = manualLevel ?? (orientation.insideBuilding ? 'floor' : 'city');
  const targetDistrictId: MasterplanDistrictId = focusedDistrictId ?? orientation.districtId;

  const building = useMemo(() => {
    if (orientation.buildingId && targetDistrictId === orientation.districtId) {
      const exact = atlasBuildings.find((b) => b.buildingId === orientation.buildingId);
      if (exact) return exact;
    }
    return atlasBuildings.find((b) => b.districtId === targetDistrictId) ?? atlasBuildings[0] ?? null;
  }, [atlasBuildings, orientation.buildingId, orientation.districtId, targetDistrictId]);

  const inspectedFloorIndex =
    manualFloorIndex ??
    (orientation.insideBuilding && building?.districtId === orientation.districtId
      ? orientation.floorIndex
      : 0);

  const districtLayout = useMemo(
    () => (activeLevel === 'district' ? createNocturneDistrictMiniMapLayout(targetDistrictId) : null),
    [activeLevel, targetDistrictId],
  );

  const floorLayout = useMemo(
    () =>
      activeLevel === 'floor' && building
        ? createNocturneFloorMiniMapLayout(building, inspectedFloorIndex)
        : null,
    [activeLevel, building, inspectedFloorIndex],
  );

  const dims = resolveMiniMapDimensions(viewport.width, viewport.height, expanded);
  const accent = DISTRICT_INK_ACCENTS[orientation.districtId]?.[theme] ?? palette.accent;
  const svgRotationDeg = headingYawToSvgRotationDeg(orientation.headingDeg);
  const compassBearingDeg = headingYawToCompassBearingDeg(orientation.headingDeg);
  const cardinal = compassBearingToCardinal(compassBearingDeg);

  const guidance = useMemo(
    () =>
      destination
        ? computeMiniMapGuidance({
            playerDistrictId: orientation.districtId,
            playerBuildingId: orientation.buildingId,
            playerInsideBuilding: orientation.insideBuilding,
            playerFloorIndex: orientation.floorIndex,
            playerLocationId: orientation.locationId,
            playerX: orientation.playerX,
            playerZ: orientation.playerZ,
            destination,
          })
        : null,
    [
      destination,
      orientation.buildingId,
      orientation.districtId,
      orientation.floorIndex,
      orientation.insideBuilding,
      orientation.locationId,
      orientation.playerX,
      orientation.playerZ,
    ],
  );

  // Strict canonical room ID match (never substitutes display names)
  const activeRoomId =
    orientation.insideBuilding &&
    floorLayout &&
    floorLayout.districtId === orientation.districtId &&
    floorLayout.floorIndex === orientation.floorIndex &&
    orientation.locationId
      ? orientation.locationId
      : null;

  const handleCityDistrictClick = useCallback(
    (districtId: MasterplanDistrictId) => {
      const dist = cityLayout.districts.find((d) => d.id === districtId);
      setFocusedDistrictId(districtId);
      setManualLevel('district');
      setManualFloorIndex(null);
      if (dist) {
        setDestination({
          kind: 'district',
          districtId,
          label: dist.name,
          subtitle: `District ${dist.code}`,
          route: dist.route,
          worldX: dist.worldCenter.x,
          worldZ: dist.worldCenter.z,
        });
      }
    },
    [cityLayout.districts],
  );

  const handleFloorRoomClick = useCallback(
    (roomId: string) => {
      if (!floorLayout) return;
      const rm = floorLayout.rooms.find((r) => r.roomId === roomId);
      if (!rm) return;
      const cx = (rm.boundsLocal.minX + rm.boundsLocal.maxX) * 0.5;
      const cz = (rm.boundsLocal.minZ + rm.boundsLocal.maxZ) * 0.5;
      setDestination({
        kind: 'room',
        districtId: floorLayout.districtId,
        buildingId: floorLayout.buildingId,
        roomId: rm.roomId,
        label: rm.name,
        subtitle: floorLayout.floorLabel,
        route: rm.route,
        floorIndex: rm.floorIndex,
        localX: cx,
        localZ: cz,
      });
    },
    [floorLayout],
  );

  const handleTravelDestination = useCallback(() => {
    if (!destination) return;
    if (destination.kind === 'room' && destination.roomId && destination.route && onRoomSelect) {
      onRoomSelect(destination.roomId, destination.route);
    } else {
      onDistrictSelect(destination.districtId);
    }
  }, [destination, onDistrictSelect, onRoomSelect]);

  const handleSwitchLevel = useCallback((level: MiniMapLevel) => {
    setManualLevel(level);
    setHoverLabel(null);
    if (level === 'city') {
      setManualFloorIndex(null);
    }
  }, []);

  const handleRecenter = useCallback(() => {
    setFocusedDistrictId(orientation.districtId);
    setManualFloorIndex(null);
    setManualLevel(orientation.insideBuilding ? 'floor' : 'city');
  }, [orientation.districtId, orientation.insideBuilding]);

  const toggleLayer = useCallback((key: keyof MiniMapLayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const sketchBorderPath = useMemo(
    () => buildSketchRectPath(NOCTURNE_MINIMAP_SIZE.width, NOCTURNE_MINIMAP_SIZE.height, 2.2, 1.1),
    [],
  );

  // Project live player position onto active map level
  const cityPlayer = useMemo(
    () =>
      activeLevel === 'city'
        ? projectNocturneCityPlayer(cityLayout, orientation.playerX, orientation.playerZ)
        : null,
    [activeLevel, cityLayout, orientation.playerX, orientation.playerZ],
  );

  const districtPlayer = useMemo(
    () =>
      activeLevel === 'district' && districtLayout
        ? projectNocturneDistrictPlayer(districtLayout, orientation.playerX, orientation.playerZ)
        : null,
    [activeLevel, districtLayout, orientation.playerX, orientation.playerZ],
  );

  const floorPlayer = useMemo(
    () =>
      activeLevel === 'floor' && floorLayout && building && orientation.districtId === floorLayout.districtId
        ? projectNocturneFloorPlayerClamped(
            floorLayout,
            orientation.playerX - building.worldCenter.x,
            orientation.playerZ - building.worldCenter.z,
          )
        : null,
    [activeLevel, building, floorLayout, orientation.districtId, orientation.playerX, orientation.playerZ],
  );

  // Project active destination route waypoints
  const cityRouteSvgPoints = useMemo(() => {
    if (activeLevel !== 'city' || !guidance || guidance.cityPointsWorld.length < 2) return '';
    return ptsToSvg(
      guidance.cityPointsWorld.map((p) => ({
        x: cityLayout.originX + (p.x - cityLayout.minX) * cityLayout.scale,
        y: cityLayout.originY + (p.z - cityLayout.minZ) * cityLayout.scale,
      })),
    );
  }, [activeLevel, cityLayout, guidance]);

  const floorRouteSvgPoints = useMemo(() => {
    if (activeLevel !== 'floor' || !floorLayout || !guidance || guidance.floorPointsLocal.length < 2) return '';
    if (orientation.districtId !== floorLayout.districtId || orientation.floorIndex !== floorLayout.floorIndex) return '';
    return ptsToSvg(
      guidance.floorPointsLocal.map((p) => projectNocturneFloorPlayer(floorLayout, p.x, p.z)),
    );
  }, [activeLevel, floorLayout, guidance, orientation.districtId, orientation.floorIndex]);

  const cityDestPin = useMemo(() => {
    if (activeLevel !== 'city' || !destination) return null;
    const d = cityLayout.districts.find((entry) => entry.id === destination.districtId);
    return d ? d.center : null;
  }, [activeLevel, cityLayout.districts, destination]);

  const districtDestPin = useMemo(() => {
    if (activeLevel !== 'district' || !districtLayout || !destination) return null;
    if (destination.districtId !== districtLayout.districtId) return null;
    return districtLayout.entrancePoint;
  }, [activeLevel, destination, districtLayout]);

  const floorDestPin = useMemo(() => {
    if (activeLevel !== 'floor' || !floorLayout || !destination) return null;
    if (destination.districtId !== floorLayout.districtId) return null;
    if (destination.kind === 'room' && destination.floorIndex === floorLayout.floorIndex && destination.roomId) {
      const rm = floorLayout.rooms.find((r) => r.roomId === destination.roomId);
      if (!rm) return null;
      const offsetY = layers.labels && rm.width >= 22 && rm.height >= 16 ? -3.5 : 0;
      return { x: rm.center.x, y: rm.center.y + offsetY };
    }
    return null;
  }, [activeLevel, destination, floorLayout, layers.labels]);

  const mapTitle =
    activeLevel === 'floor' && floorLayout
      ? `${floorLayout.buildingName} · ${floorLayout.floorLabel}`
      : activeLevel === 'district' && districtLayout
        ? `${districtLayout.code} · ${districtLayout.name}`
        : 'NOCTURNE City Atlas';

  const contextSubtitle =
    hoverLabel ??
    (activeLevel === 'floor'
      ? orientation.insideBuilding && orientation.districtId === floorLayout?.districtId
        ? (orientation.roomName || floorLayout?.floorLabel || 'Interior plan')
        : 'Previewing floor plan'
      : activeLevel === 'district' && districtLayout
        ? `${districtLayout.floorsCount}F · ${districtLayout.totalRooms} rooms`
        : orientation.roomName && orientation.roomName !== orientation.districtName
          ? orientation.roomName
          : orientation.floorLabel || 'Street · Plaza');

  const playerMarker = cityPlayer ?? districtPlayer ?? floorPlayer;
  const isPreviewingOtherFloor =
    activeLevel === 'floor' &&
    orientation.insideBuilding &&
    building?.districtId === orientation.districtId &&
    inspectedFloorIndex !== orientation.floorIndex;

  return (
    <aside
      data-testid="nocturne-minimap"
      data-map-mode={activeLevel}
      data-map-level={activeLevel}
      data-floor-index={activeLevel === 'floor' && floorLayout ? floorLayout.floorIndex : undefined}
      data-destination-id={destination?.roomId ?? destination?.districtId ?? undefined}
      data-heading-bearing={Math.round(compassBearingDeg)}
      aria-label={
        activeLevel === 'floor'
          ? 'Building floor plan minimap'
          : activeLevel === 'district'
            ? 'District architectural minimap'
            : 'City field guide minimap'
      }
      className="pointer-events-auto fixed overflow-hidden transition-[width] duration-200 ease-out"
      style={{
        zIndex: 22,
        width: `${dims.panelWidthPx}px`,
        top: 'max(52px, calc(env(safe-area-inset-top, 0px) + 48px))',
        right: 'max(12px, env(safe-area-inset-right, 0px))',
        color: palette.ink,
        background: `linear-gradient(150deg, ${palette.paper} 0%, ${palette.paperAlt} 100%)`,
        border: `1.2px solid ${palette.outline}`,
        boxShadow:
          theme === 'dark'
            ? '3px 4px 0 rgba(0,0,0,0.34), inset 0 0 0 1px rgba(255,255,255,0.04)'
            : '3px 4px 0 rgba(34,28,51,0.16), inset 0 0 0 1px rgba(255,255,255,0.58)',
      }}
    >
      {/* Header strip */}
      <div
        className="h-8 px-2 flex items-center justify-between gap-1.5 border-b"
        style={{ borderColor: palette.outlineSoft }}
      >
        <div className="min-w-0 flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-2 h-2 shrink-0 rotate-45"
            style={{ backgroundColor: accent }}
          />
          <span className="font-mono text-[9.5px] font-bold tracking-[0.06em] truncate">
            {activeLevel === 'floor' ? 'Floor Plan' : activeLevel === 'district' ? 'District' : 'Field Map'}
          </span>
          <span className="font-mono text-[8px] opacity-60 shrink-0 tabular-nums">
            {`${Math.round(compassBearingDeg).toString().padStart(3, '0')}° ${cardinal}`}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 relative">
          {!collapsed ? (
            <>
              <button
                type="button"
                onClick={handleRecenter}
                className="w-6 h-6 flex items-center justify-center hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                aria-label="Center on my location"
                title="Center on me"
              >
                <LocateFixed className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setLayersOpen((v) => !v)}
                className={`w-6 h-6 flex items-center justify-center hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                  layersOpen ? 'text-accent' : ''
                }`}
                aria-label="Map layers"
                aria-expanded={layersOpen}
                title="Layers"
              >
                <Layers className="w-3 h-3" aria-hidden="true" />
              </button>
            </>
          ) : null}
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
          {/* Clean segmented underline tabs for City / District / Floor */}
          <div
            className="px-2 h-7 flex items-center justify-between gap-2 border-b"
            style={{ borderColor: palette.outlineSoft }}
          >
            <div className="flex items-center gap-2.5" role="tablist" aria-label="Map level">
              {(['city', 'district', 'floor'] as const).map((lvl) => {
                const isSelected = activeLevel === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => handleSwitchLevel(lvl)}
                    className={`h-7 text-[9.5px] font-mono font-bold whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                      isSelected ? 'border-accent text-accent' : 'border-transparent opacity-65 hover:opacity-100'
                    }`}
                    style={isSelected ? { borderColor: accent, color: accent } : undefined}
                  >
                    {lvl === 'city' ? 'City' : lvl === 'district' ? 'District' : 'Floor'}
                  </button>
                );
              })}
            </div>

            {activeLevel === 'floor' && building ? (
              <div className="flex items-center gap-1" aria-label="Floor selector">
                {building.floors.map((fl) => {
                  const isFlActive = fl.index === inspectedFloorIndex;
                  return (
                    <button
                      key={fl.index}
                      type="button"
                      onClick={() => setManualFloorIndex(fl.index)}
                      aria-pressed={isFlActive}
                      aria-label={`View ${fl.label}`}
                      className={`min-w-[18px] h-5 px-1 font-mono text-[8.5px] font-bold cursor-pointer border-b ${
                        isFlActive ? 'opacity-100' : 'opacity-50 hover:opacity-90 border-transparent'
                      }`}
                      style={isFlActive ? { color: accent, borderColor: accent } : undefined}
                    >
                      {`L${fl.index + 1}`}
                    </button>
                  );
                })}
              </div>
            ) : activeLevel !== 'city' ? (
              <button
                type="button"
                onClick={() => handleSwitchLevel('city')}
                className="font-mono text-[8.5px] font-bold opacity-70 hover:opacity-100 whitespace-nowrap cursor-pointer"
              >
                All city
              </button>
            ) : null}
          </div>

          {/* Optional compact layers bar */}
          {layersOpen ? (
            <div
              className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b text-[9px] font-mono"
              style={{ borderColor: palette.outlineSoft, backgroundColor: palette.paperInset }}
            >
              {(['transit', 'details', 'labels'] as const).map((key) => (
                <label key={key} className="inline-flex items-center gap-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={layers[key]}
                    onChange={() => toggleLayer(key)}
                    className="w-3 h-3 accent-current cursor-pointer"
                  />
                  <span className="capitalize">{key}</span>
                </label>
              ))}
            </div>
          ) : null}

          {/* Main SVG architectural map plate */}
          <div className="px-1.5 pt-1.5 relative">
            <svg
              viewBox={`0 0 ${NOCTURNE_MINIMAP_SIZE.width} ${NOCTURNE_MINIMAP_SIZE.height}`}
              role="img"
              aria-label={mapTitle}
              className="block w-full h-auto"
              style={{ maxHeight: `${dims.maxSvgHeightPx}px` }}
            >
              <defs>
                <clipPath id="nocturne-map-frame-clip">
                  <rect x="3" y="3" width="314" height="206" rx="1" />
                </clipPath>
                <pattern id="nocturne-map-paper-grid" width="16" height="16" patternUnits="userSpaceOnUse">
                  <path
                    d="M 16 0 L 0 0 0 16"
                    fill="none"
                    stroke={palette.outlineSoft}
                    strokeWidth="0.4"
                    opacity="0.45"
                  />
                </pattern>
                <pattern id="nocturne-map-void-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="6" stroke={palette.outlineSoft} strokeWidth="0.7" opacity="0.55" />
                </pattern>
              </defs>

              {/* Paper base + drafting grid */}
              <rect x="2" y="2" width="316" height="208" fill={palette.paperInset} />
              <rect x="2" y="2" width="316" height="208" fill="url(#nocturne-map-paper-grid)" opacity="0.6" />

              <g clipPath="url(#nocturne-map-frame-clip)">
                {activeLevel === 'city' ? (
                  <CityStaticLayer
                    layout={cityLayout}
                    theme={theme}
                    layers={layers}
                    currentDistrictId={orientation.districtId}
                    destinationDistrictId={destination?.districtId ?? null}
                    onSelectDistrict={handleCityDistrictClick}
                    onHover={setHoverLabel}
                  />
                ) : activeLevel === 'district' && districtLayout ? (
                  <DistrictStaticLayer
                    layout={districtLayout}
                    theme={theme}
                    layers={layers}
                    onEnterBuilding={() => handleSwitchLevel('floor')}
                    onHover={setHoverLabel}
                  />
                ) : activeLevel === 'floor' && floorLayout ? (
                  <FloorStaticLayer
                    layout={floorLayout}
                    theme={theme}
                    layers={layers}
                    activeRoomId={activeRoomId}
                    destinationRoomId={destination?.roomId ?? null}
                    onSelectRoom={handleFloorRoomClick}
                    onHover={setHoverLabel}
                  />
                ) : null}

                {/* Valid road-network route line (city overview) */}
                {cityRouteSvgPoints ? (
                  <polyline
                    points={cityRouteSvgPoints}
                    fill="none"
                    stroke={palette.warmHighlight}
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="4.5 2.5"
                    opacity={0.92}
                    pointerEvents="none"
                  />
                ) : null}

                {/* Collision-aware A* interior route line (floor plan) */}
                {floorRouteSvgPoints ? (
                  <polyline
                    points={floorRouteSvgPoints}
                    fill="none"
                    stroke={palette.warmHighlight}
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="3.5 2"
                    opacity={0.95}
                    pointerEvents="none"
                  />
                ) : null}

                {/* Active destination marker */}
                {(cityDestPin ?? districtDestPin ?? floorDestPin) ? (() => {
                  const pin = (cityDestPin ?? districtDestPin ?? floorDestPin)!;
                  return (
                    <g transform={`translate(${pin.x.toFixed(1)} ${pin.y.toFixed(1)})`} pointerEvents="none">
                      <circle r="4.8" fill="none" stroke={palette.warmHighlight} strokeWidth="1.2" opacity={0.85} />
                      <circle r="2.1" fill={palette.warmHighlight} stroke={palette.paper} strokeWidth="0.7" />
                    </g>
                  );
                })() : null}

                {/* Live player position & accurately rotated heading indicator */}
                {playerMarker ? (
                  <g
                    data-testid="minimap-player-marker"
                    data-rotation-deg={Math.round(svgRotationDeg)}
                    transform={`translate(${playerMarker.x.toFixed(1)} ${playerMarker.y.toFixed(1)}) rotate(${svgRotationDeg.toFixed(1)})`}
                    pointerEvents="none"
                  >
                    <circle
                      r="6.5"
                      fill={palette.warmHighlight}
                      opacity="0.28"
                      className="nocturne-minimap-pulse"
                    />
                    <path
                      d="M 0 -7.5 L 4.8 4.8 L 0 2.2 L -4.8 4.8 Z"
                      fill={palette.warmHighlight}
                      stroke={palette.outline}
                      strokeWidth="1.15"
                      strokeLinejoin="round"
                    />
                    {playerMarker.atMapEdge ? (
                      <circle r="9.5" fill="none" stroke={palette.warmHighlight} strokeWidth="0.9" strokeDasharray="2 2" />
                    ) : null}
                  </g>
                ) : null}
              </g>

              {/* Hand-inked inner sketch border + corner registration marks */}
              <path
                d={sketchBorderPath}
                fill="none"
                stroke={palette.outline}
                strokeWidth="1.05"
                opacity="0.75"
                pointerEvents="none"
              />
              <path
                d="M 6 12 L 6 6 L 12 6 M 308 6 L 314 6 L 314 12 M 6 200 L 6 206 L 12 206 M 308 206 L 314 206 L 314 200"
                fill="none"
                stroke={palette.outline}
                strokeWidth="0.9"
                opacity="0.55"
                pointerEvents="none"
              />

              {/* Architectural North Compass Rose */}
              <g transform="translate(298 20)" opacity="0.88" aria-hidden="true" pointerEvents="none">
                <circle r="9" fill={palette.paper} fillOpacity="0.82" stroke={palette.outlineSoft} strokeWidth="0.7" />
                <path d="M 0 -7 L 2.2 0 L 0 7 L -2.2 0 Z" fill={palette.inkMuted} opacity="0.45" />
                <path d="M 0 -7 L 2.2 0 L 0 -0.8 L -2.2 0 Z" fill={palette.ink} />
                <text
                  x="0"
                  y="14.5"
                  textAnchor="middle"
                  fontSize="5.4"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                  fill={palette.ink}
                >
                  N
                </text>
              </g>

              {/* Compact scale bar (bottom-left) */}
              {activeLevel === 'city' ? (
                <g transform="translate(10 198)" pointerEvents="none" aria-hidden="true">
                  <path
                    d={`M 0 0 L 0 2.5 L ${(200 * cityLayout.scale).toFixed(1)} 2.5 L ${(200 * cityLayout.scale).toFixed(1)} 0`}
                    fill="none"
                    stroke={palette.inkSecondary}
                    strokeWidth="0.8"
                  />
                  <text
                    x={(100 * cityLayout.scale).toFixed(1)}
                    y="-1.5"
                    textAnchor="middle"
                    fontSize="4.6"
                    fontFamily="JetBrains Mono, monospace"
                    fill={palette.inkSecondary}
                  >
                    200m
                  </text>
                </g>
              ) : null}
            </svg>
          </div>

          {/* Active destination navigation strip */}
          {destination && guidance ? (
            <div
              className="mx-1.5 mt-1 px-2 py-1.5 border flex items-center justify-between gap-2"
              style={{
                borderColor: palette.warmHighlight,
                backgroundColor: `${palette.warmHighlight}14`,
              }}
              data-testid="minimap-guidance-strip"
            >
              <div className="min-w-0 flex items-start gap-1.5">
                <Navigation
                  className="w-3 h-3 mt-0.5 shrink-0"
                  style={{ color: palette.warmHighlight }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[9.5px] font-bold leading-tight truncate">{guidance.headline}</p>
                  <p className="font-mono text-[8px] opacity-70 truncate">{guidance.detail}</p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {guidance.status !== 'arrived' ? (
                  <button
                    type="button"
                    onClick={handleTravelDestination}
                    className="h-6 px-2 font-mono text-[9px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                    style={{
                      backgroundColor: palette.accent,
                      color: '#fff',
                    }}
                    aria-label={`Travel to ${destination.label}`}
                  >
                    Go
                    <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setDestination(null)}
                  className="w-6 h-6 flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                  aria-label="Clear destination"
                  title="Clear destination"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}

          {/* Contextual footer — shows only info relevant to current map level */}
          <div
            className="px-2.5 py-1.5 mt-1 border-t flex items-center justify-between gap-2"
            style={{ borderColor: palette.outlineSoft }}
          >
            <div className="min-w-0">
              <p className="text-[10px] font-bold truncate">
                {activeLevel === 'floor' && floorLayout
                  ? floorLayout.buildingName
                  : activeLevel === 'district' && districtLayout
                    ? districtLayout.name
                    : orientation.districtName}
              </p>
              <p className="font-mono text-[8px] truncate opacity-65">
                {contextSubtitle}
              </p>
            </div>
            {isPreviewingOtherFloor ? (
              <button
                type="button"
                onClick={() => setManualFloorIndex(null)}
                className="font-mono text-[8.5px] font-bold underline shrink-0 cursor-pointer"
                style={{ color: accent }}
              >
                My floor
              </button>
            ) : (
              <span className="font-mono text-[8px] shrink-0 opacity-60 tabular-nums">
                {activeLevel === 'floor' && floorLayout
                  ? floorLayout.floorLabel
                  : `${Math.round(orientation.playerX)}, ${Math.round(orientation.playerZ)}`}
              </span>
            )}
          </div>
        </>
      ) : (
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold truncate">{orientation.districtName}</span>
          <span className="font-mono text-[8px] opacity-60 tabular-nums">
            {`${Math.round(compassBearingDeg)}° ${cardinal}`}
          </span>
        </div>
      )}
    </aside>
  );
}

export default NocturneMiniMap;
