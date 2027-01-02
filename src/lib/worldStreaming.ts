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

export type StreamingTextureTier = 'high' | 'medium' | 'low';

export type StreamingResidencyClass = 'active' | 'nearby' | 'prefetched' | 'inactive';

export interface ExternalMemoryUsage {
  geometryBytes?: number;
  textureBytes?: number;
  materialBytes?: number;
  renderTargetBytes?: number;
  cachedAssetBytes?: number;
  cpuBytes?: number;
}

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
  residency: StreamingResidencyClass;
  lod: LodLevel;
  priority: number;
  state: AssetLifecycleState;
  lastTouchedTick: number;
  cachedAtTick: number;
  evictedAtTick: number;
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
  /** Optional live GPU/CPU usage from render targets, asset pipeline, and interior caches. */
  externalMemory?: ExternalMemoryUsage;
}

export interface PreloadQueueItem {
  districtId: MasterplanDistrictId;
  band: StreamingBand;
  priority: number;
  distanceM: number;
  predicted: boolean;
  etaSec: number | null;
  textureTier: StreamingTextureTier;
  textureDim: number;
}

export interface StreamingTelemetry {
  hits: number;
  misses: number;
  totalEvictions: number;
  landmarkTrims: number;
  thrashPrevented: number;
  predictedPromotions: number;
  peakResidentMb: number;
  peakCpuMb: number;
  peakGpuMb: number;
}

export interface StreamingResidencySummary {
  activeCells: number;
  nearbyCells: number;
  prefetchedCells: number;
  inactiveCells: number;
  protectedCells: number;
  evictedCells: number;
}

export interface StreamingMemoryBreakdown {
  cpuBudgetMb: number;
  gpuBudgetMb: number;
  renderTargetBudgetMb: number;
  estimatedCpuMb: number;
  estimatedGpuMb: number;
  totalEstimatedMb: number;
  geometryMb: number;
  textureMb: number;
  materialMb: number;
  renderTargetMb: number;
  cachedAssetsMb: number;
  cpuUtilizationPct: number;
  gpuUtilizationPct: number;
  overBudget: boolean;
  hardPressure: boolean;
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
  residency: StreamingResidencySummary;
  memory: StreamingMemoryBreakdown;
  districtLods: Record<
    MasterplanDistrictId,
    {
      band: StreamingBand;
      lod: LodLevel;
      distanceM: number;
      predicted: boolean;
      etaSec: number | null;
      textureTier: StreamingTextureTier;
      textureDim: number;
    }
  >;
  preloadDistrictIds: MasterplanDistrictId[];
  unloadDistrictIds: MasterplanDistrictId[];
  preloadQueue: PreloadQueueItem[];
  telemetry: StreamingTelemetry;
  estimatedResidentMb: number;
}

/** Deterministic hysteresis buffer preventing LOD popping on cell boundaries */
const HYSTERESIS_M = 18;
/** Minimum ticks a cell remains warm in cache before normal-pressure LRU eviction */
const MIN_CELL_RESIDENCY_TICKS = 4;
/** Cooldown ticks after eviction before a cell becomes immediately re-evictable */
const EVICTION_COOLDOWN_TICKS = 6;
/** Maximum predictive velocity lookahead horizon (meters) for fast hover travel */
const MAX_LOOKAHEAD_M = 260;
/**
 * Relative resident GPU/RAM footprint by LOD band (mirrors actual LOD0→LOD3
 * geometry/texture tier sizes so distant skyline landmarks do not evict warm cache).
 */
const BAND_MEMORY_WEIGHT: Record<Exclude<StreamingBand, 'unloaded'>, number> = {
  immediate: 1.0,
  high: 0.65,
  medium: 0.35,
  landmark: 0.12,
};
const CACHED_MEMORY_WEIGHT = 0.25;
/** GPU category splits by cell kind so budget tracking reflects real buffer allocations. */
const CELL_GEOMETRY_SHARE = 0.52;
const CELL_TEXTURE_SHARE = 0.38;
const CELL_MATERIAL_SHARE = 0.10;
/** CPU heap/staging multiplier relative to active GPU footprint. */
const DISTRICT_CPU_RATIO = 0.65;
const OUTER_CPU_RATIO = 0.5;
/** Hysteresis eviction target fraction prevents rapid load/evict oscillation near budget ceilings. */
const EVICTION_TARGET_RATIO = 0.85;
/** Upper bound on retained terminal asset state records to prevent unbounded map growth. */
const MAX_TRACKED_ASSET_STATES = 1024;
const BYTES_PER_MB = 1024 * 1024;

function roundMb(mb: number): number {
  return Math.round(Math.max(0, mb) * 100) / 100;
}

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

/**
 * Select texture quality tier based on distance band and active quality profile.
 */
export function resolveStreamingTextureTier(
  distanceM: number,
  profileId: QualityProfileId,
): StreamingTextureTier {
  const profile = QUALITY_PROFILES[profileId];
  if (profileId === 'mobile' || profileId === 'performance') return 'low';
  if (distanceM <= profile.immediateRadiusM + HYSTERESIS_M) {
    return profileId === 'balanced' ? 'medium' : 'high';
  }
  if (distanceM <= profile.highRadiusM + HYSTERESIS_M) {
    return profileId === 'balanced' ? 'low' : 'medium';
  }
  return 'low';
}

/**
 * Compute power-of-2 texture dimension cap for a given distance and quality tier.
 */
export function resolveStreamingTextureDim(
  distanceM: number,
  profileId: QualityProfileId,
  baseDim = 256,
): number {
  const safeBase = Math.max(64, 1 << Math.floor(Math.log2(Math.max(64, baseDim))));
  const tier = resolveStreamingTextureTier(distanceM, profileId);
  const scale = tier === 'high' ? 1 : tier === 'medium' ? 0.5 : 0.25;
  const target = Math.max(64, Math.floor(safeBase * scale));
  return Math.max(64, 1 << Math.floor(Math.log2(target)));
}

/**
 * Directional dot-product + ETA bonus for velocity-based predictive loading.
 * Destinations directly ahead of the player's motion vector receive higher
 * effective closeness than objects behind or perpendicular to travel.
 */
function computePredictiveDistance(
  rawDx: number,
  rawDz: number,
  rawDist: number,
  predX: number,
  predZ: number,
  centerX: number,
  centerZ: number,
  dirX: number,
  dirZ: number,
  speed: number,
  leadPadM: number,
): { effectiveDist: number; predicted: boolean; etaSec: number | null; alignment: number } {
  if (speed <= 0.5) {
    return { effectiveDist: rawDist, predicted: false, etaSec: null, alignment: 0 };
  }
  const pdx = centerX - predX;
  const pdz = centerZ - predZ;
  const predDist = Math.sqrt(pdx * pdx + pdz * pdz);
  const alignment = rawDist > 1e-4 ? (rawDx * dirX + rawDz * dirZ) / rawDist : 0;
  // Smooth cone bonus: objects within ~60° ahead (alignment > 0.5) get full lookahead boost
  const coneFactor = alignment > 0 ? Math.min(1, alignment * 1.15) : 0;
  const lookaheadDiscount = coneFactor > 0 ? Math.max(0, rawDist - predDist) * coneFactor : 0;
  const coneEffective = Math.max(0, rawDist - lookaheadDiscount);
  const legacyEffective = Math.min(rawDist, predDist + leadPadM);
  const effectiveDist = alignment >= 0 ? Math.min(coneEffective, legacyEffective) : rawDist;
  const predicted = coneFactor >= 0.35 && (predDist + 15 < rawDist || lookaheadDiscount > 12);
  const closingSpeed = speed * alignment;
  const etaSec = closingSpeed > 0.5 ? Math.round((rawDist / closingSpeed) * 10) / 10 : null;
  return { effectiveDist, predicted, etaSec, alignment };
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
  private readonly trimEvictionScratch: StreamingCell[] = [];
  private readonly referencedDistrictScratch = new Set<MasterplanDistrictId>();

  private cacheHits = 0;
  private cacheMisses = 0;
  private totalEvictions = 0;
  private landmarkTrims = 0;
  private thrashPrevented = 0;
  private predictedPromotions = 0;
  private peakResidentMb = 0;
  private peakCpuMb = 0;
  private peakGpuMb = 0;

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
          residency: 'inactive',
          lod: 'LOD3',
          priority: 0,
          state: 'not_requested',
          lastTouchedTick: 0,
          cachedAtTick: 0,
          evictedAtTick: -EVICTION_COOLDOWN_TICKS,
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

  private pruneTrackedAssetsIfNeeded(): void {
    if (this.assetStates.size <= MAX_TRACKED_ASSET_STATES) return;
    for (const [key, state] of this.assetStates.entries()) {
      if (this.assetStates.size <= MAX_TRACKED_ASSET_STATES) break;
      const refs = this.assetRefCounts.get(key) ?? 0;
      if (refs === 0 && (state === 'disposed' || state === 'failed' || state === 'cached')) {
        this.assetStates.delete(key);
        this.assetRefCounts.delete(key);
        this.assetRetries.delete(key);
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
    if (count === 0) {
      this.assetRefCounts.delete(assetId);
      this.assetStates.set(assetId, 'cached');
      this.pruneTrackedAssetsIfNeeded();
      return true;
    }
    this.assetRefCounts.set(assetId, count);
    return false;
  }

  /** Mark an unreferenced asset disposed and clean up retry/ref tracking maps. */
  markAssetDisposed(assetId: string): boolean {
    if ((this.assetRefCounts.get(assetId) ?? 0) > 0) return false;
    this.assetRefCounts.delete(assetId);
    this.assetRetries.delete(assetId);
    this.assetStates.set(assetId, 'disposed');
    this.pruneTrackedAssetsIfNeeded();
    return true;
  }

  getAssetState(assetId: string): AssetLifecycleState {
    return this.assetStates.get(assetId) ?? 'not_requested';
  }

  getAssetRefCount(assetId: string): number {
    return this.assetRefCounts.get(assetId) ?? 0;
  }

  /** True if any active non-LOD3 asset (e.g. interior) references the district. */
  isDistrictReferenced(districtId: MasterplanDistrictId): boolean {
    const prefix = `district:${districtId}:`;
    for (const [key, count] of this.assetRefCounts.entries()) {
      if (count <= 0) continue;
      if (key.startsWith(prefix) && !key.endsWith(':lod3')) return true;
    }
    for (const sub of this.subCells.values()) {
      if (sub.districtId === districtId && sub.refCount > 0) return true;
    }
    return false;
  }

  markAssetFailed(assetId: string): { retryable: boolean; attempts: number } {
    const attempts = (this.assetRetries.get(assetId) ?? 0) + 1;
    this.assetRetries.set(assetId, attempts);
    this.assetStates.set(assetId, 'failed');
    this.pruneTrackedAssetsIfNeeded();
    return { retryable: attempts <= 3, attempts };
  }

  resetAssetForRetry(assetId: string): boolean {
    const attempts = this.assetRetries.get(assetId) ?? 0;
    if (attempts > 3) return false;
    this.assetStates.set(assetId, 'requested');
    return true;
  }

  getTelemetry(): StreamingTelemetry {
    return {
      hits: this.cacheHits,
      misses: this.cacheMisses,
      totalEvictions: this.totalEvictions,
      landmarkTrims: this.landmarkTrims,
      thrashPrevented: this.thrashPrevented,
      predictedPromotions: this.predictedPromotions,
      peakResidentMb: Math.round(this.peakResidentMb * 10) / 10,
      peakCpuMb: roundMb(this.peakCpuMb),
      peakGpuMb: roundMb(this.peakGpuMb),
    };
  }

  update(input: StreamingUpdateInput): StreamingSnapshot {
    const profile = QUALITY_PROFILES[input.profileId];
    const vx = input.velocityX ?? 0;
    const vz = input.velocityZ ?? 0;
    const speed = Math.hypot(vx, vz);
    const dirX = speed > 0.5 ? vx / speed : 0;
    const dirZ = speed > 0.5 ? vz / speed : 0;
    const lookaheadM = speed > 0.5 ? Math.min(MAX_LOOKAHEAD_M, speed * 4.2) : 0;
    const predX = input.cameraX + dirX * lookaheadM;
    const predZ = input.cameraZ + dirZ * lookaheadM;

    // Collect districts with active non-LOD3 references so eviction never drops live assets
    const referencedDistricts = this.referencedDistrictScratch;
    referencedDistricts.clear();
    for (const [key, count] of this.assetRefCounts.entries()) {
      if (count <= 0 || !key.startsWith('district:') || key.endsWith(':lod3')) continue;
      const parts = key.split(':');
      if (parts.length >= 3) {
        referencedDistricts.add(parts[1] as MasterplanDistrictId);
      }
    }
    for (const sub of this.subCells.values()) {
      if (sub.refCount > 0) referencedDistricts.add(sub.districtId);
    }

    const ext = input.externalMemory;
    const extGeoMb = (ext?.geometryBytes ?? 0) / BYTES_PER_MB;
    const extTexMb = (ext?.textureBytes ?? 0) / BYTES_PER_MB;
    const extMatMb = (ext?.materialBytes ?? 0) / BYTES_PER_MB;
    const extRtMb = (ext?.renderTargetBytes ?? 0) / BYTES_PER_MB;
    const extCachedMb = (ext?.cachedAssetBytes ?? 0) / BYTES_PER_MB;
    const extCpuMb = (ext?.cpuBytes ?? 0) / BYTES_PER_MB;

    let immediateCells = 0;
    let highCells = 0;
    let mediumCells = 0;
    let landmarkCells = 0;
    let cachedCells = 0;
    let residencyActive = 0;
    let residencyNearby = 0;
    let residencyPrefetched = 0;
    let residencyInactive = 0;
    let protectedCells = 0;
    let residentMb = 0;
    let geometryMb = extGeoMb;
    let textureMb = extTexMb;
    let materialMb = extMatMb;
    let cachedAssetsMb = extCachedMb;
    let cellCpuMb = 0;

    const isCellProtected = (cell: StreamingCell): boolean => {
      if (cell.band === 'immediate') return true;
      if (input.targetDistrictId && cell.districtIds.includes(input.targetDistrictId)) return true;
      return cell.districtIds.some((dId) => referencedDistricts.has(dId));
    };

    const addCellMemory = (cell: StreamingCell, weight: number, isCached: boolean, sign: 1 | -1) => {
      const mem = cell.estimatedMemoryMb * weight;
      const cpuRatio = cell.districtIds.length > 0 ? DISTRICT_CPU_RATIO : OUTER_CPU_RATIO;
      residentMb += sign * mem;
      cellCpuMb += sign * mem * cpuRatio;
      if (isCached) {
        cachedAssetsMb += sign * mem;
      } else {
        geometryMb += sign * mem * CELL_GEOMETRY_SHARE;
        textureMb += sign * mem * CELL_TEXTURE_SHARE;
        materialMb += sign * mem * CELL_MATERIAL_SHARE;
      }
    };

    for (const cell of this.cells) {
      const dx = cell.centerWorldX - input.cameraX;
      const dz = cell.centerWorldZ - input.cameraZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const pred = computePredictiveDistance(
        dx,
        dz,
        dist,
        predX,
        predZ,
        cell.centerWorldX,
        cell.centerWorldZ,
        dirX,
        dirZ,
        speed,
        35,
      );
      const prevBand = cell.band;
      const band = classifyDistanceBand(pred.effectiveDist, profile, prevBand);
      const hasTarget =
        Boolean(input.targetDistrictId) && cell.districtIds.includes(input.targetDistrictId!);
      const isRefProtected = cell.districtIds.some((dId) => referencedDistricts.has(dId));

      cell.band = band;
      cell.lod = bandToLod(band);
      cell.priority =
        (hasTarget ? 600 : 0) +
        (isRefProtected ? 450 : 0) +
        (pred.predicted ? 180 : 0) +
        Math.max(0, 1400 - pred.effectiveDist);

      if (hasTarget || isRefProtected || band === 'immediate') {
        protectedCells += 1;
      }

      if (band === 'unloaded') {
        if (cell.state === 'active' || cell.state === 'ready') {
          cell.state = 'cached';
          cell.cachedAtTick = input.tick;
        }
        cell.residency = hasTarget || isRefProtected ? 'active' : 'inactive';
        if (cell.state === 'cached') {
          cachedCells += 1;
          addCellMemory(cell, CACHED_MEMORY_WEIGHT, true, 1);
          if (cell.residency === 'active') residencyActive += 1;
          else residencyInactive += 1;
        }
      } else {
        if (cell.state === 'cached') {
          this.cacheHits += 1;
        } else if (cell.state === 'not_requested' || cell.state === 'disposed') {
          this.cacheMisses += 1;
        }
        if (prevBand === 'unloaded' && pred.predicted) {
          this.predictedPromotions += 1;
        }
        cell.state = 'active';
        cell.lastTouchedTick = input.tick;
        addCellMemory(cell, BAND_MEMORY_WEIGHT[band], false, 1);
        if (band === 'immediate') {
          immediateCells += 1;
          cell.residency = 'active';
          residencyActive += 1;
        } else if (hasTarget || isRefProtected) {
          if (band === 'high') highCells += 1;
          else if (band === 'medium') mediumCells += 1;
          else landmarkCells += 1;
          cell.residency = 'active';
          residencyActive += 1;
        } else if (pred.predicted) {
          if (band === 'high') highCells += 1;
          else if (band === 'medium') mediumCells += 1;
          else landmarkCells += 1;
          cell.residency = 'prefetched';
          residencyPrefetched += 1;
        } else if (band === 'high' || band === 'medium') {
          if (band === 'high') highCells += 1;
          else mediumCells += 1;
          cell.residency = 'nearby';
          residencyNearby += 1;
        } else {
          landmarkCells += 1;
          cell.residency = 'inactive';
          residencyInactive += 1;
        }
      }
    }

    const computeGpuMb = () => geometryMb + textureMb + materialMb + extRtMb + cachedAssetsMb;
    const computeCpuMb = () => cellCpuMb + extCpuMb;
    const isOverBudget = () =>
      residentMb > profile.cacheBudgetMb ||
      computeGpuMb() > profile.gpuMemoryBudgetMb ||
      computeCpuMb() > profile.cpuMemoryBudgetMb;
    const isHardPressure = () =>
      residentMb > profile.cacheBudgetMb * 1.15 ||
      computeGpuMb() > profile.gpuMemoryBudgetMb * 1.1 ||
      computeCpuMb() > profile.cpuMemoryBudgetMb * 1.1;
    const isBelowTarget = () =>
      residentMb <= profile.cacheBudgetMb * EVICTION_TARGET_RATIO &&
      computeGpuMb() <= profile.gpuMemoryBudgetMb * EVICTION_TARGET_RATIO &&
      computeCpuMb() <= profile.cpuMemoryBudgetMb * EVICTION_TARGET_RATIO;

    // Phase 1: LRU eviction of inactive cached cells with anti-thrashing cooldown & protection
    const evictedThisTick: string[] = [];
    if (cachedCells > 0 && isOverBudget()) {
      const candidates = this.cachedEvictionScratch;
      candidates.length = 0;
      const hardPressure = isHardPressure();
      for (const cell of this.cells) {
        if (cell.state !== 'cached') continue;
        if (isCellProtected(cell)) {
          this.thrashPrevented += 1;
          continue;
        }
        const residencyAge = input.tick - cell.cachedAtTick;
        const sinceEvict = input.tick - cell.evictedAtTick;
        if (!hardPressure && (residencyAge < MIN_CELL_RESIDENCY_TICKS || sinceEvict < EVICTION_COOLDOWN_TICKS)) {
          this.thrashPrevented += 1;
          continue;
        }
        candidates.push(cell);
      }
      candidates.sort((a, b) => a.lastTouchedTick - b.lastTouchedTick);
      for (const cell of candidates) {
        if (isBelowTarget()) break;
        cell.state = 'disposed';
        cell.residency = 'inactive';
        cell.evictedAtTick = input.tick;
        evictedThisTick.push(cell.id);
        this.totalEvictions += 1;
        cachedCells = Math.max(0, cachedCells - 1);
        residencyInactive = Math.max(0, residencyInactive - 1);
        addCellMemory(cell, CACHED_MEMORY_WEIGHT, true, -1);
      }
      candidates.length = 0;
    }

    // Phase 2: Hard-budget fallback — evict remaining unreferenced cached cells even inside
    // cooldown, then furthest non-protected landmark cells, so configured CPU/GPU budgets are
    // strictly enforced while active, transition-target, and district silhouettes remain safe.
    if (isOverBudget()) {
      const trim = this.trimEvictionScratch;
      trim.length = 0;
      for (const cell of this.cells) {
        if (cell.state !== 'cached') continue;
        if (isCellProtected(cell)) continue;
        trim.push(cell);
      }
      trim.sort((a, b) => a.lastTouchedTick - b.lastTouchedTick);
      for (const cell of trim) {
        if (!isOverBudget()) break;
        cell.state = 'disposed';
        cell.residency = 'inactive';
        cell.evictedAtTick = input.tick;
        evictedThisTick.push(cell.id);
        this.totalEvictions += 1;
        cachedCells = Math.max(0, cachedCells - 1);
        residencyInactive = Math.max(0, residencyInactive - 1);
        addCellMemory(cell, CACHED_MEMORY_WEIGHT, true, -1);
      }
      trim.length = 0;
    }

    if (isOverBudget()) {
      const trim = this.trimEvictionScratch;
      trim.length = 0;
      for (const cell of this.cells) {
        if (cell.state !== 'active' || cell.band !== 'landmark') continue;
        if (isCellProtected(cell)) continue;
        trim.push(cell);
      }
      // Trim lowest-priority (furthest) landmark grid cells first; hero districtLods stay intact.
      trim.sort((a, b) => a.priority - b.priority);
      for (const cell of trim) {
        if (isBelowTarget()) break;
        const prevResidency = cell.residency;
        cell.state = 'disposed';
        cell.band = 'unloaded';
        cell.lod = 'LOD3';
        cell.residency = 'inactive';
        cell.evictedAtTick = input.tick;
        evictedThisTick.push(cell.id);
        this.totalEvictions += 1;
        this.landmarkTrims += 1;
        landmarkCells = Math.max(0, landmarkCells - 1);
        if (prevResidency === 'prefetched') residencyPrefetched = Math.max(0, residencyPrefetched - 1);
        else residencyInactive = Math.max(0, residencyInactive - 1);
        addCellMemory(cell, BAND_MEMORY_WEIGHT.landmark, false, -1);
      }
      trim.length = 0;
    }

    const finalGpuMb = Math.max(0, computeGpuMb());
    const finalCpuMb = Math.max(0, computeCpuMb());
    const finalResidentMb = Math.max(0, residentMb);
    const overBudgetNow = isOverBudget();
    const hardPressureNow = isHardPressure();

    if (finalResidentMb > this.peakResidentMb) {
      this.peakResidentMb = finalResidentMb;
    }
    if (finalCpuMb > this.peakCpuMb) {
      this.peakCpuMb = finalCpuMb;
    }
    if (finalGpuMb > this.peakGpuMb) {
      this.peakGpuMb = finalGpuMb;
    }

    // Hierarchical district + room sub-cell bands (every distant landmark stays visible in skyline!)
    const districtLods = {} as StreamingSnapshot['districtLods'];
    const preloadQueue: PreloadQueueItem[] = [];
    const unloadDistrictIds: MasterplanDistrictId[] = [];

    for (const d of MASTERPLAN_DISTRICTS) {
      const center = this.districtCenters.get(d.id)!;
      const dx = center.x - input.cameraX;
      const dz = center.z - input.cameraZ;
      const rawDist = Math.sqrt(dx * dx + dz * dz);
      const isTargeted = input.targetDistrictId === d.id;
      const pred = computePredictiveDistance(
        dx,
        dz,
        rawDist,
        predX,
        predZ,
        center.x,
        center.z,
        dirX,
        dirZ,
        speed,
        25,
      );
      const effectiveDist = isTargeted ? Math.min(rawDist, profile.immediateRadiusM) : pred.effectiveDist;
      const isPredicted = pred.predicted || isTargeted;

      // Districts always remain at least 'landmark' silhouette so skyline never vanishes,
      // and retain hysteresis via previousDistrictBands to prevent boundary LOD popping.
      const prevBand = this.previousDistrictBands.get(d.id);
      const rawBand = classifyDistanceBand(effectiveDist, profile, prevBand);
      const band: StreamingBand = rawBand === 'unloaded' ? 'landmark' : rawBand;
      if (prevBand && band !== prevBand && pred.predicted && band === 'immediate') {
        this.predictedPromotions += 1;
      }
      this.previousDistrictBands.set(d.id, band);

      const textureTier = resolveStreamingTextureTier(effectiveDist, input.profileId);
      const textureDim = resolveStreamingTextureDim(effectiveDist, input.profileId, 256);

      districtLods[d.id] = {
        band,
        lod: bandToLod(band),
        distanceM: Math.round(rawDist),
        predicted: isPredicted,
        etaSec: isTargeted ? 0 : pred.etaSec,
        textureTier,
        textureDim,
      };

      const shouldPreload =
        isTargeted ||
        band === 'immediate' ||
        band === 'high' ||
        (pred.predicted && rawDist <= profile.mediumRadiusM + 140);

      if (shouldPreload) {
        const bandBonus =
          isTargeted ? 1000 : band === 'immediate' ? 600 : band === 'high' ? 350 : 180;
        const predBonus = pred.predicted ? 240 : 0;
        const etaBonus = pred.etaSec !== null ? Math.max(0, 120 - pred.etaSec * 6) : 0;
        const priority = Math.round(bandBonus + predBonus + etaBonus + Math.max(0, 600 - rawDist * 0.4));
        preloadQueue.push({
          districtId: d.id,
          band,
          priority,
          distanceM: Math.round(rawDist),
          predicted: isPredicted,
          etaSec: isTargeted ? 0 : pred.etaSec,
          textureTier,
          textureDim,
        });
      } else if (
        band === 'landmark' &&
        !isTargeted &&
        !referencedDistricts.has(d.id) &&
        rawDist > profile.mediumRadiusM + HYSTERESIS_M
      ) {
        unloadDistrictIds.push(d.id);
      }
    }

    preloadQueue.sort((a, b) => b.priority - a.priority || a.distanceM - b.distanceM);
    const preloadDistrictIds = preloadQueue.map((item) => item.districtId);

    for (const sub of this.subCells.values()) {
      const dx = sub.centerWorldX - input.cameraX;
      const dz = sub.centerWorldZ - input.cameraZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const pred = computePredictiveDistance(
        dx,
        dz,
        dist,
        predX,
        predZ,
        sub.centerWorldX,
        sub.centerWorldZ,
        dirX,
        dirZ,
        speed,
        20,
      );
      const band = classifyDistanceBand(pred.effectiveDist, profile, sub.band);
      sub.band = band;
      sub.lod = bandToLod(band);
      sub.state =
        band === 'unloaded' && sub.refCount === 0
          ? sub.state === 'active'
            ? 'cached'
            : sub.state
          : 'active';
    }

    referencedDistricts.clear();

    const memory: StreamingMemoryBreakdown = {
      cpuBudgetMb: profile.cpuMemoryBudgetMb,
      gpuBudgetMb: profile.gpuMemoryBudgetMb,
      renderTargetBudgetMb: profile.renderTargetBudgetMb,
      estimatedCpuMb: roundMb(finalCpuMb),
      estimatedGpuMb: roundMb(finalGpuMb),
      totalEstimatedMb: roundMb(finalCpuMb + finalGpuMb),
      geometryMb: roundMb(geometryMb),
      textureMb: roundMb(textureMb),
      materialMb: roundMb(materialMb),
      renderTargetMb: roundMb(extRtMb),
      cachedAssetsMb: roundMb(cachedAssetsMb),
      cpuUtilizationPct:
        profile.cpuMemoryBudgetMb > 0
          ? Math.round((finalCpuMb / profile.cpuMemoryBudgetMb) * 1000) / 10
          : 0,
      gpuUtilizationPct:
        profile.gpuMemoryBudgetMb > 0
          ? Math.round((finalGpuMb / profile.gpuMemoryBudgetMb) * 1000) / 10
          : 0,
      overBudget: overBudgetNow,
      hardPressure: hardPressureNow,
    };

    const residency: StreamingResidencySummary = {
      activeCells: residencyActive,
      nearbyCells: residencyNearby,
      prefetchedCells: residencyPrefetched,
      inactiveCells: residencyInactive,
      protectedCells,
      evictedCells: evictedThisTick.length,
    };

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
      residency,
      memory,
      districtLods,
      preloadDistrictIds,
      unloadDistrictIds,
      preloadQueue,
      telemetry: this.getTelemetry(),
      estimatedResidentMb: Math.round(finalResidentMb * 10) / 10,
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
