import {
  PRT_POD_STOPS,
  getStationById,
  type ActiveTransitJourney,
} from '../../../lib/nocturneTransit';
import { getPlazaSpawnWorld } from '../../../lib/nocturneBuildingSpecs';

export const DISCOVERED_STATIONS_STORAGE_KEY = 'nocturne_discovered_stations_v1';

/** Load persisted discovered transit stations, always including Central Nexus. */
export function loadDiscoveredStations(): Set<string> {
  const discovered = new Set<string>(['st-central-nexus']);
  try {
    const saved = window.localStorage.getItem(DISCOVERED_STATIONS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as string[];
      if (Array.isArray(parsed)) parsed.forEach((id) => discovered.add(id));
    }
  } catch {
    // Ignore storage errors cleanly
  }
  return discovered;
}

/** Record a station discovery and persist the updated set safely. */
export function persistDiscoveredStation(discovered: Set<string>, stationId: string): void {
  if (discovered.has(stationId)) return;
  discovered.add(stationId);
  try {
    window.localStorage.setItem(DISCOVERED_STATIONS_STORAGE_KEY, JSON.stringify([...discovered]));
  } catch {
    // Ignore storage errors cleanly
  }
}

/** Compute exact player arrival coordinates after completing a maglev or PRT pod journey. */
export function resolveTransitArrivalPose(
  journey: ActiveTransitJourney,
): { x: number; y: number; z: number; yaw: number } | null {
  const destSt = getStationById(journey.toStationId);
  if (!destSt) return null;
  if (journey.mode === 'pod') {
    const stop = PRT_POD_STOPS.find((p) => p.stationId === destSt.id);
    if (stop) {
      return { x: stop.x, y: 0, z: stop.z, yaw: stop.yaw };
    }
    return getPlazaSpawnWorld(destSt.districtId);
  }
  const ps = destSt.platformSpawn;
  return { x: ps.x, y: ps.y, z: ps.z, yaw: ps.yaw };
}
