/**
 * NOCTURNE — lightweight minimap geometry derived from the canonical city atlas.
 * Pure TypeScript: no React, DOM, or Three.js dependencies.
 */

import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanRoadSegments,
  type MasterplanDistrictId,
} from './nocturneMasterplan';
import type { AtlasBuildingRecord } from './nocturneAtlas';

export const NOCTURNE_MINIMAP_SIZE = {
  width: 320,
  height: 212,
  padding: 18,
} as const;

export interface MiniMapPoint {
  x: number;
  y: number;
}

export interface CityMiniMapDistrict {
  id: MasterplanDistrictId;
  code: string;
  name: string;
  center: MiniMapPoint;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CityMiniMapRoad {
  id: string;
  kind: 'boulevard' | 'avenue' | 'bridge';
  widthM: number;
  start: MiniMapPoint;
  end: MiniMapPoint;
}

export interface CityMiniMapLayout {
  width: number;
  height: number;
  districts: CityMiniMapDistrict[];
  roads: CityMiniMapRoad[];
  scale: number;
  minX: number;
  minZ: number;
  originX: number;
  originY: number;
}

export interface FloorMiniMapRoom {
  roomId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isAtrium: boolean;
  accentHex: string;
}

export interface FloorMiniMapLayout {
  width: number;
  height: number;
  floorLabel: string;
  buildingBounds: { x: number; y: number; width: number; height: number };
  rooms: FloorMiniMapRoom[];
  scale: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createNocturneCityMiniMapLayout(): CityMiniMapLayout {
  const { width, height, padding } = NOCTURNE_MINIMAP_SIZE;
  const bounds = MASTERPLAN_DISTRICTS.map((district) => {
    const center = getMasterplanCenterWorld(district);
    return {
      minX: center.x - district.widthM * 0.5,
      maxX: center.x + district.widthM * 0.5,
      minZ: center.z - district.depthM * 0.5,
      maxZ: center.z + district.depthM * 0.5,
    };
  });

  const minX = Math.min(...bounds.map((entry) => entry.minX));
  const maxX = Math.max(...bounds.map((entry) => entry.maxX));
  const minZ = Math.min(...bounds.map((entry) => entry.minZ));
  const maxZ = Math.max(...bounds.map((entry) => entry.maxZ));
  const scale = Math.min(
    (width - padding * 2) / Math.max(1, maxX - minX),
    (height - padding * 2) / Math.max(1, maxZ - minZ),
  );
  const contentWidth = (maxX - minX) * scale;
  const contentHeight = (maxZ - minZ) * scale;
  const originX = (width - contentWidth) * 0.5;
  const originY = (height - contentHeight) * 0.5;
  const project = (x: number, z: number): MiniMapPoint => ({
    x: originX + (x - minX) * scale,
    y: originY + (z - minZ) * scale,
  });

  const districts = MASTERPLAN_DISTRICTS.map((district) => {
    const centerWorld = getMasterplanCenterWorld(district);
    const topLeft = project(
      centerWorld.x - district.widthM * 0.5,
      centerWorld.z - district.depthM * 0.5,
    );
    return {
      id: district.id,
      code: district.code,
      name: district.name,
      center: project(centerWorld.x, centerWorld.z),
      x: topLeft.x,
      y: topLeft.y,
      width: district.widthM * scale,
      height: district.depthM * scale,
    };
  });

  const roads = getMasterplanRoadSegments().map((road) => ({
    id: road.id,
    kind: road.kind,
    widthM: road.widthM,
    start: project(road.start.x, road.start.z),
    end: project(road.end.x, road.end.z),
  }));

  return {
    width,
    height,
    districts,
    roads,
    scale,
    minX,
    minZ,
    originX,
    originY,
  };
}

export function projectNocturneCityPlayer(
  layout: CityMiniMapLayout,
  worldX: number,
  worldZ: number,
): MiniMapPoint & { atMapEdge: boolean } {
  const rawX = layout.originX + (worldX - layout.minX) * layout.scale;
  const rawY = layout.originY + (worldZ - layout.minZ) * layout.scale;
  const inset = NOCTURNE_MINIMAP_SIZE.padding * 0.5;
  const x = clamp(rawX, inset, layout.width - inset);
  const y = clamp(rawY, inset, layout.height - inset);
  return {
    x,
    y,
    atMapEdge: Math.abs(rawX - x) > 0.01 || Math.abs(rawY - y) > 0.01,
  };
}

export function createNocturneFloorMiniMapLayout(
  building: AtlasBuildingRecord,
  floorIndex: number,
): FloorMiniMapLayout | null {
  const floor = building.floors.find((entry) => entry.index === floorIndex) ?? building.floors[0];
  if (!floor) return null;

  const { width, height, padding } = NOCTURNE_MINIMAP_SIZE;
  const scale = Math.min(
    (width - padding * 2) / Math.max(1, building.widthM),
    (height - padding * 2) / Math.max(1, building.depthM),
  );
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const project = (x: number, z: number): MiniMapPoint => ({
    x: centerX + x * scale,
    y: centerY + z * scale,
  });
  const topLeft = project(-building.widthM * 0.5, -building.depthM * 0.5);

  const rooms = floor.rooms.map((room) => {
    const a = project(room.bounds.minX, room.bounds.minZ);
    const b = project(room.bounds.maxX, room.bounds.maxZ);
    return {
      roomId: room.roomId,
      name: room.name,
      x: a.x,
      y: a.y,
      width: Math.max(0, b.x - a.x),
      height: Math.max(0, b.y - a.y),
      isAtrium: room.isAtrium,
      accentHex: room.accentHex,
    };
  });

  return {
    width,
    height,
    floorLabel: floor.label,
    buildingBounds: {
      x: topLeft.x,
      y: topLeft.y,
      width: building.widthM * scale,
      height: building.depthM * scale,
    },
    rooms,
    scale,
  };
}

export function projectNocturneFloorPlayer(
  layout: FloorMiniMapLayout,
  localX: number,
  localZ: number,
): MiniMapPoint {
  return {
    x: layout.width * 0.5 + localX * layout.scale,
    y: layout.height * 0.5 + localZ * layout.scale,
  };
}
