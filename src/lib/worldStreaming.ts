/**
 * NOCTURNE — Game-Style Spatial Grid Streaming, Hierarchical Building Cells,
 * Predictive Preloading, Asset Lifecycle State Machine & LRU Ref-Counted Cache.
 *
 * Pure deterministic engine (zero Three.js / DOM imports) shared between the
 * WebGL renderer and automated unit tests.
 *
 * Note: Persistent application state (tasks, projects, mastery, wallet, forum)
 * NEVER resides inside streaming cells. Unloading a cell releases GPU rendering
 * resources only; authoritative data always survives.
 */

import {
  MASTERPLAN_DISTRICTS,
  QUALITY_PROFILES,
  WORLD_ENVELOPE,
  getMasterplanCenterWorld,
  type MasterplanDistrictId,
  type QualityProfileConfig,
  type QualityProfileId,
} from './nocturneMasterplan';

export const STREAMING_CELL_SIZE_M = 200;
export const STREAMING_GRID_COLS = Math.ceil(WORLD_ENVELOPE.lengthM / STREAMING_CELL_SIZE_M); // 30
export const STREAMING_GRID_ROWS = Math.ceil(WORLD_ENVELOPE.widthM / STREAMING_CELL_SIZE_M); // 30

export type StreamingBand = 'immediate' | 'high' | 'medium' | 'landmark' | 'unloaded';
export type LodLevel = 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3';

export type AssetLifecycleState =
  | 'not_requested'
  | 'requested'
  | 'downloading'
  | 'decoding'
  | 'loading'
  | 'ready'
  | 'active'
  | 'cached'
  | 'evictable'
  | 'disposed'
  | 'failed';

export interface StreamingCell {
  id: string;
  gx: number;
  gz: number;
  centerWorldX: number;
  centerWorldZ: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  districtIds: MasterplanDistrictId[];
  estimatedMemoryMb: number;
  band: StreamingBand;
  lod: LodLevel;
  priority: number;
  state: AssetLifecycleState;
  lastTouchedTick: number;
  retries: number;
}

export interface BuildingSubCell {
  id: string;
  districtId: MasterplanDistrictId;
  componentId: string;
  centerWorldX: number;
  centerWorldZ: number;
  band: StreamingBand;
  lod: LodLevel;
  state: AssetLifecycleState;
  refCount: number;
}

export interface StreamingUpdateInput {
  cameraX: number;
  cameraZ: number;
  velocityX?: number;
  velocityZ?: number;
  targetDistrictId?: MasterplanDistrictId | null;
  profileId: QualityProfileId;
  tick: number;
}

export interface StreamingSnapshot {
  tick: number;
  profile: QualityProfileId;
  activeCells: number;
  immediateCells: number;
  highCells: number;
  mediumCells: number;
  landmarkCells: number;
  cachedCells: number;
  evictedThisTick: string[];
  districtLods: Record<MasterplanDistrictId, { band: StreamingBand; lod: LodLevel; distanceM: number; predicted: boolean }>;
  estimatedResidentMb: number;
}

/** Deterministic hysteresis buffer preventing LOD popping on cell boundaries */
const HYSTERESIS_M = 18;

export function bandToLod(band: StreamingBand): LodLevel {
  switch (band) {
    case 'immediate':
      return 'LOD0';
    case 'high':
      return 'LOD1';
    case 'medium':
      return 'LOD2';
    default:
      return 'LOD3';
  }
}

export function classifyDistanceBand(
  distanceM: number,
  profile: QualityProfileConfig,
  previousBand?: StreamingBand,
): StreamingBand {
  const pad = (band: StreamingBand) => (previousBand === band ? HYSTERESIS_M : 0);
  if (distanceM <= profile.immediateRadiusM + pad('immediate')) return 'immediate';
  if (distanceM <= profile.highRadiusM + pad('high')) return 'high';
  if (distanceM <= profile.mediumRadiusM + pad('medium')) return 'medium';
  if (distanceM <= profile.landmarkRadiusM + pad('landmark')) return 'landmark';
  return 'unloaded';
}

export class NocturneWorldStreamer {
  readonly cells: StreamingCell[] = [];
  readonly subCells = new Map<string, BuildingSubCell>();
  private readonly assetRefCounts = new Map<string, number>();
  private readonly assetStates = new Map<string, AssetLifecycleState>();
  private readonly assetRetries = new Map<string, number>();
  private readonly districtCenters = new Map<MasterplanDistrictId, { x: number; z: number }>();
  private readonly previousDistrictBands = new Map<MasterplanDistrictId, StreamingBand>();
  // Reuse the eviction candidate buffer across streaming updates to avoid
  // allocating a filtered array whenever a profile's cache budget is exceeded.
  private readonly cachedEvictionScratch: StreamingCell[] = [];

  constructor() {
    for (const d of MASTERPLAN_DISTRICTS) {
      this.districtCenters.set(d.id, getMasterplanCenterWorld(d));
    }
    for (let gz = 0; gz < STREAMING_GRID_ROWS; gz++) {
      for (let gx = 0; gx < STREAMING_GRID_COLS; gx++) {
        const planMinX = gx * STREAMING_CELL_SIZE_M;
        const planMaxX = planMinX + STREAMING_CELL_SIZE_M;
        const planMinZ = gz * STREAMING_CELL_SIZE_M;
        const planMaxZ = planMinZ + STREAMING_CELL_SIZE_M;

        const minX = planMinX - WORLD_ENVELOPE.originPlanX;
        const maxX = planMaxX - WORLD_ENVELOPE.originPlanX;
        const minZ = planMinZ - WORLD_ENVELOPE.originPlanZ;
        const maxZ = planMaxZ - WORLD_ENVELOPE.originPlanZ;

        const matchingDistricts: MasterplanDistrictId[] = [];
        for (const d of MASTERPLAN_DISTRICTS) {
          const overlaps =
            planMaxX > d.planX &&
            planMinX < d.planX + d.widthM &&
            planMaxZ > d.planZ &&
            planMinZ < d.planZ + d.depthM;
          if (overlaps) matchingDistricts.push(d.id);
        }

        this.cells.push({
          id: `cell_${gx}_${gz}`,
          gx,
          gz,
          centerWorldX: (minX + maxX) * 0.5,
          centerWorldZ: (minZ + maxZ) * 0.5,
          bounds: { minX, maxX, minZ, maxZ },
          districtIds: matchingDistricts,
          estimatedMemoryMb: matchingDistricts.length > 0 ? 4.5 : 0.35,
          band: 'unloaded',
          lod: 'LOD3',
          priority: 0,
          state: 'not_requested',
          lastTouchedTick: 0,
          retries: 0,
        });
      }
    }

    for (const d of MASTERPLAN_DISTRICTS) {
      const center = getMasterplanCenterWorld(d);
      for (const comp of d.components) {
        const id = `sub:${d.id}:${comp.id}`;
        this.subCells.set(id, {
          id,
          districtId: d.id,
          componentId: comp.id,
          centerWorldX: center.x + comp.offsetX,
          centerWorldZ: center.z + comp.offsetZ,
          band: 'unloaded',
          lod: 'LOD3',
          state: 'not_requested',
          refCount: 0,
        });
      }
    }
  }

  retainAsset(assetId: string): void {
    const count = this.assetRefCounts.get(assetId) ?? 0;
    this.assetRefCounts.set(assetId, count + 1);
    this.assetStates.set(assetId, 'active');
  }

  releaseAsset(assetId: string): boolean {
    const current = this.assetRefCounts.get(assetId) ?? 0;
    if (current <= 0) {
      return false;
    }
    const count = current - 1;
    this.assetRefCounts.set(assetId, count);
    if (count === 0) {
      this.assetStates.set(assetId, 'cached');
      return true;
    }
    return false;
  }

  getAssetState(assetId: string): AssetLifecycleState {
    return this.assetStates.get(assetId) ?? 'not_requested';
  }

  getAssetRefCount(assetId: string): number {
    return this.assetRefCounts.get(assetId) ?? 0;
  }

  markAssetFailed(assetId: string): { retryable: boolean; attempts: number } {
    const attempts = (this.assetRetries.get(assetId) ?? 0) + 1;
    this.assetRetries.set(assetId, attempts);
    this.assetStates.set(assetId, 'failed');
    return { retryable: attempts <= 3, attempts };
  }

  resetAssetForRetry(assetId: string): boolean {
    const attempts = this.assetRetries.get(assetId) ?? 0;
    if (attempts > 3) return false;
    this.assetStates.set(assetId, 'requested');
    return true;
  }

  update(input: StreamingUpdateInput): StreamingSnapshot {
    const profile = QUALITY_PROFILES[input.profileId];
    const vx = input.velocityX ?? 0;
    const vz = input.velocityZ ?? 0;
    const speed = Math.hypot(vx, vz);
    const predX = input.cameraX + (speed > 0.5 ? (vx / speed) * Math.min(180, speed * 4) : 0);
    const predZ = input.cameraZ + (speed > 0.5 ? (vz / speed) * Math.min(180, speed * 4) : 0);

    let immediateCells = 0;
    let highCells = 0;
    let mediumCells = 0;
    let landmarkCells = 0;
    let cachedCells = 0;
    let residentMb = 0;

    for (const cell of this.cells) {
      const dx = cell.centerWorldX - input.cameraX;
      const dz = cell.centerWorldZ - input.cameraZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const pdx = cell.centerWorldX - predX;
      const pdz = cell.centerWorldZ - predZ;
      const predDist = Math.sqrt(pdx * pdx + pdz * pdz);
      const effectiveDist = Math.min(dist, predDist + 35);
      const band = classifyDistanceBand(effectiveDist, profile, cell.band);
      cell.band = band;
      cell.lod = bandToLod(band);

      const hasTarget =
        Boolean(input.targetDistrictId) && cell.districtIds.includes(input.targetDistrictId!);
      cell.priority = (hasTarget ? 500 : 0) + Math.max(0, 1400 - effectiveDist);

      if (band === 'unloaded') {
        if (cell.state === 'active' || cell.state === 'ready') {
          cell.state = 'cached';
        }
        if (cell.state === 'cached') {
          cachedCells += 1;
          residentMb += cell.estimatedMemoryMb * 0.4;
        }
      } else {
        cell.state = 'active';
        cell.lastTouchedTick = input.tick;
        residentMb += cell.estimatedMemoryMb;
        if (band === 'immediate') immediateCells += 1;
        else if (band === 'high') highCells += 1;
        else if (band === 'medium') mediumCells += 1;
        else if (band === 'landmark') landmarkCells += 1;
      }
    }

    // LRU eviction when cached cells exceed adaptive memory budget
    const evictedThisTick: string[] = [];
    if (cachedCells > 0 && residentMb > profile.cacheBudgetMb) {
      const candidates = this.cachedEvictionScratch;
      candidates.length = 0;
      for (const cell of this.cells) {
        if (cell.state === 'cached') candidates.push(cell);
      }
      candidates.sort((a, b) => a.lastTouchedTick - b.lastTouchedTick);
      for (const cell of candidates) {
        if (residentMb <= profile.cacheBudgetMb * 0.88) break;
        cell.state = 'disposed';
        evictedThisTick.push(cell.id);
        cachedCells = Math.max(0, cachedCells - 1);
        residentMb -= cell.estimatedMemoryMb * 0.4;
      }
      candidates.length = 0;
    }

    // Hierarchical district + room sub-cell bands (every distant landmark stays visible in skyline!)
    const districtLods = {} as Record<
      MasterplanDistrictId,
      { band: StreamingBand; lod: LodLevel; distanceM: number; predicted: boolean }
    >;

    for (const d of MASTERPLAN_DISTRICTS) {
      const center = this.districtCenters.get(d.id)!;
      const dx = center.x - input.cameraX;
      const dz = center.z - input.cameraZ;
      const rawDist = Math.sqrt(dx * dx + dz * dz);
      const pdx = center.x - predX;
      const pdz = center.z - predZ;
      const predDist = Math.sqrt(pdx * pdx + pdz * pdz);
      const isTargeted = input.targetDistrictId === d.id;
      const effectiveDist = isTargeted ? Math.min(rawDist, profile.immediateRadiusM) : Math.min(rawDist, predDist + 25);
      // Districts always remain at least 'landmark' silhouette so skyline never vanishes,
      // and retain hysteresis via previousDistrictBands to prevent boundary LOD popping.
      const prevBand = this.previousDistrictBands.get(d.id);
      const rawBand = classifyDistanceBand(effectiveDist, profile, prevBand);
      const band: StreamingBand = rawBand === 'unloaded' ? 'landmark' : rawBand;
      this.previousDistrictBands.set(d.id, band);
      districtLods[d.id] = {
        band,
        lod: bandToLod(band),
        distanceM: Math.round(rawDist),
        predicted: predDist + 15 < rawDist || isTargeted,
      };
    }

    for (const sub of this.subCells.values()) {
      const dx = sub.centerWorldX - input.cameraX;
      const dz = sub.centerWorldZ - input.cameraZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const band = classifyDistanceBand(dist, profile, sub.band);
      sub.band = band;
      sub.lod = bandToLod(band);
      sub.state = band === 'unloaded' ? (sub.state === 'active' ? 'cached' : sub.state) : 'active';
    }

    return {
      tick: input.tick,
      profile: input.profileId,
      activeCells: immediateCells + highCells + mediumCells + landmarkCells,
      immediateCells,
      highCells,
      mediumCells,
      landmarkCells,
      cachedCells,
      evictedThisTick,
      districtLods,
      estimatedResidentMb: Math.round(residentMb * 10) / 10,
    };
  }
}

/** Staged fast-travel loader ensuring smooth non-blocking transitions */
export interface FastTravelStage {
  stage: 'resolve' | 'essential_cell' | 'entrance' | 'camera_transition' | 'surrounding_cells' | 'high_detail_stream';
  progressPct: number;
  label: string;
}

export const FAST_TRAVEL_STAGES: readonly FastTravelStage[] = [
  { stage: 'resolve', progressPct: 10, label: 'Resolving masterplan coordinates' },
  { stage: 'essential_cell', progressPct: 28, label: 'Loading district structural cell' },
  { stage: 'entrance', progressPct: 48, label: 'Preparing entrance & sightlines' },
  { stage: 'camera_transition', progressPct: 68, label: 'Framing architectural approach' },
  { stage: 'surrounding_cells', progressPct: 86, label: 'Streaming adjacent boulevards' },
  { stage: 'high_detail_stream', progressPct: 100, label: 'Activating close-range detail' },
];
