/**
 * Draftwork World — Off-Main-Thread Asset Preprocessing (Zero WebGL).
 *
 * Pure deterministic CPU helpers executed in a Web Worker when available
 * (browsers supporting module workers) and identically on the main thread
 * fallback in Node tests / SSR / restricted iframe CSPs.
 *
 * Scope strictly limited to non-WebGL work:
 *  - Preload batch priority scoring & sorting.
 *  - Procedural tileable height / normal / packed-ORM RGBA buffer synthesis.
 *  - Geometry attribute preprocessing (bounds, bounding sphere, triangle stats).
 */

export interface PreloadScoreItem {
  id: string;
  category: 'landmark' | 'prop' | 'texture' | 'lightmap' | 'environment' | 'decoder' | 'procedural';
  lazy: boolean;
  isTargetDistrict: boolean;
  isPredictedDistrict: boolean;
  nearestDistanceM: number;
  basePriority: number;
}

export interface ScoredPreloadItem {
  id: string;
  score: number;
}

export interface ProceduralSurfaceSpec {
  width: number;
  height: number;
  seed: number;
  roughnessBase: number;
  metalnessBase: number;
  normalStrength: number;
  panelFreq: number;
}

export interface ProceduralSurfaceBuffers {
  width: number;
  height: number;
  heightData: Uint8ClampedArray;
  normalData: Uint8ClampedArray;
  ormData: Uint8ClampedArray;
}

export interface GeometryStatsSummary {
  vertexCount: number;
  triangleCount: number;
  degenerateTriangles: number;
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  boundingRadius: number;
}

export type AssetPrepWorkerRequest =
  | { taskId: number; kind: 'score_preload'; items: PreloadScoreItem[] }
  | { taskId: number; kind: 'synth_surface'; spec: ProceduralSurfaceSpec }
  | { taskId: number; kind: 'analyze_geometry'; positions: Float32Array; indices?: Uint32Array | Uint16Array | null };

export type AssetPrepWorkerResponse =
  | { taskId: number; ok: true; kind: 'score_preload'; result: ScoredPreloadItem[] }
  | { taskId: number; ok: true; kind: 'synth_surface'; result: ProceduralSurfaceBuffers }
  | { taskId: number; ok: true; kind: 'analyze_geometry'; result: GeometryStatsSummary }
  | { taskId: number; ok: false; error: string };

/** Deterministic tileable hash in [0, 1) for procedural PBR surface generation. */
function tileHash(x: number, y: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileValueNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = tileHash(x0, y0, freq, seed);
  const n10 = tileHash(x0 + 1, y0, freq, seed);
  const n01 = tileHash(x0, y0 + 1, freq, seed);
  const n11 = tileHash(x0 + 1, y0 + 1, freq, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Deterministic preload priority scoring (shared by worker & sync fallback). */
export function scorePreloadBatchSync(items: readonly PreloadScoreItem[]): ScoredPreloadItem[] {
  const out: ScoredPreloadItem[] = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let score = it.basePriority;
    if (it.category === 'landmark') score += 260;
    else if (it.category === 'prop') score += 180;
    else if (it.category === 'environment') score += 140;
    else if (it.category === 'lightmap') score += 115;
    else if (it.category === 'texture') score += 100;
    if (!it.lazy) score += 120;
    if (it.isTargetDistrict) score += 500;
    if (it.isPredictedDistrict) score += 220;
    if (Number.isFinite(it.nearestDistanceM)) {
      score += Math.max(0, Math.round(400 - it.nearestDistanceM * 0.45));
    }
    out[i] = { id: it.id, score };
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return out;
}

/** Synthesize seamless tileable height, tangent-space normal, and packed glTF ORM maps. */
export function synthesizeProceduralSurfaceSync(spec: ProceduralSurfaceSpec): ProceduralSurfaceBuffers {
  const width = Math.max(8, Math.min(512, Math.floor(spec.width)));
  const height = Math.max(8, Math.min(512, Math.floor(spec.height)));
  const count = width * height;
  const scalarHeight = new Float32Array(count);
  const heightData = new Uint8ClampedArray(count * 4);
  const normalData = new Uint8ClampedArray(count * 4);
  const ormData = new Uint8ClampedArray(count * 4);

  const panelFreq = Math.max(1, Math.floor(spec.panelFreq));
  const roughBase = Math.max(0.04, Math.min(1, spec.roughnessBase));
  const metalBase = Math.max(0, Math.min(1, spec.metalnessBase));
  const strength = Math.max(0.1, spec.normalStrength);

  for (let y = 0; y < height; y++) {
    const v = y / height;
    const cellV = (v * panelFreq) % 1;
    const seamV = cellV < 0.025 || cellV > 0.975 ? 1 : 0;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const cellU = (u * panelFreq) % 1;
      const seamU = cellU < 0.025 || cellU > 0.975 ? 1 : 0;
      const seam = Math.max(seamU, seamV);

      const n1 = tileValueNoise(u, v, 8, spec.seed);
      const n2 = tileValueNoise(u, v, 16, spec.seed + 17);
      const n3 = tileValueNoise(u, v, 32, spec.seed + 43);
      const micro = n1 * 0.55 + n2 * 0.3 + n3 * 0.15;
      const h = Math.max(0, Math.min(1, micro * (1 - seam * 0.65) + (1 - seam) * 0.12));
      const idx = y * width + x;
      scalarHeight[idx] = h;

      const p = idx * 4;
      const hb = Math.round(h * 255);
      heightData[p] = hb;
      heightData[p + 1] = hb;
      heightData[p + 2] = hb;
      heightData[p + 3] = 255;

      // Packed glTF ORM: R=AO, G=Roughness, B=Metalness
      const ao = Math.max(0, Math.min(1, 0.72 + h * 0.28 - seam * 0.32));
      const rough = Math.max(0.04, Math.min(1, roughBase + (0.5 - micro) * 0.16 + seam * 0.18));
      const metal = Math.max(0, Math.min(1, metalBase * (1 - seam * 0.45)));
      ormData[p] = Math.round(ao * 255);
      ormData[p + 1] = Math.round(rough * 255);
      ormData[p + 2] = Math.round(metal * 255);
      ormData[p + 3] = 255;
    }
  }

  for (let y = 0; y < height; y++) {
    const ym = (y - 1 + height) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const hL = scalarHeight[y * width + xm];
      const hR = scalarHeight[y * width + xp];
      const hD = scalarHeight[ym * width + x];
      const hU = scalarHeight[yp * width + x];
      const nx = (hL - hR) * strength;
      const ny = (hD - hU) * strength;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const p = (y * width + x) * 4;
      normalData[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      normalData[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      normalData[p + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      normalData[p + 3] = 255;
    }
  }

  return { width, height, heightData, normalData, ormData };
}

/** Preprocess geometry vertex/index attributes into bounding stats off the main thread. */
export function analyzeGeometryStatsSync(
  positions: Float32Array,
  indices?: Uint32Array | Uint16Array | null,
): GeometryStatsSummary {
  const vertexCount = Math.floor(positions.length / 3);
  if (vertexCount <= 0) {
    return {
      vertexCount: 0,
      triangleCount: 0,
      degenerateTriangles: 0,
      min: [0, 0, 0],
      max: [0, 0, 0],
      center: [0, 0, 0],
      boundingRadius: 0,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  let maxSq = 0;
  for (let i = 0; i < vertexCount; i++) {
    const dx = positions[i * 3] - cx;
    const dy = positions[i * 3 + 1] - cy;
    const dz = positions[i * 3 + 2] - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq > maxSq) maxSq = dSq;
  }

  const triangleCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);
  let degenerateTriangles = 0;
  for (let t = 0; t < triangleCount; t++) {
    const i0 = indices ? indices[t * 3] : t * 3;
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2;
    const ax = positions[i1 * 3] - positions[i0 * 3];
    const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
    const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
    const bx = positions[i2 * 3] - positions[i0 * 3];
    const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
    const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
    const rx = ay * bz - az * by;
    const ry = az * bx - ax * bz;
    const rz = ax * by - ay * bx;
    if (rx * rx + ry * ry + rz * rz < 1e-12) degenerateTriangles += 1;
  }

  return {
    vertexCount,
    triangleCount,
    degenerateTriangles,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [cx, cy, cz],
    boundingRadius: Math.sqrt(maxSq),
  };
}

export interface AssetPrepClient {
  readonly workerAvailable: boolean;
  getTasksCompleted: () => number;
  scorePreloadBatch: (items: PreloadScoreItem[]) => Promise<ScoredPreloadItem[]>;
  synthesizeProceduralSurface: (spec: ProceduralSurfaceSpec) => Promise<ProceduralSurfaceBuffers>;
  analyzeGeometryStats: (
    positions: Float32Array,
    indices?: Uint32Array | Uint16Array | null,
  ) => Promise<GeometryStatsSummary>;
  dispose: () => void;
}

const WORKER_TIMEOUT_MS = 4000;

/**
 * Create a lightweight Web Worker client for CPU-heavy asset preprocessing with
 * seamless synchronous fallback when workers are unavailable or blocked by CSP.
 */
export function createAssetPrepClient(): AssetPrepClient {
  let worker: Worker | null = null;
  let disposed = false;
  let nextTaskId = 1;
  let tasksCompleted = 0;

  const pending = new Map<
    number,
    {
      resolve: (value: AssetPrepWorkerResponse) => void;
      timer: ReturnType<typeof setTimeout>;
      fallback: () => AssetPrepWorkerResponse;
    }
  >();

  const canUseWorker =
    typeof window !== 'undefined' && typeof Worker !== 'undefined';

  if (canUseWorker) {
    try {
      worker = new Worker(new URL('./assetPrepWorkerEntry.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<AssetPrepWorkerResponse>) => {
        const msg = event.data;
        if (!msg || typeof msg.taskId !== 'number') return;
        const entry = pending.get(msg.taskId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(msg.taskId);
        tasksCompleted += 1;
        entry.resolve(msg);
      };
      worker.onerror = () => {
        // Gracefully degrade to synchronous fallback for any in-flight or future tasks
        const failed = Array.from(pending.values());
        pending.clear();
        for (const entry of failed) {
          clearTimeout(entry.timer);
          tasksCompleted += 1;
          entry.resolve(entry.fallback());
        }
        try {
          worker?.terminate();
        } catch {
          // ignore
        }
        worker = null;
      };
    } catch {
      worker = null;
    }
  }

  const runTask = <T>(
    reqFactory: (taskId: number) => AssetPrepWorkerRequest,
    fallbackCompute: () => T,
    extract: (res: AssetPrepWorkerResponse) => T | null,
  ): Promise<T> => {
    if (disposed || !worker) {
      tasksCompleted += 1;
      return Promise.resolve(fallbackCompute());
    }
    const taskId = nextTaskId++;
    const req = reqFactory(taskId);
    const makeFallbackResp = (): AssetPrepWorkerResponse => ({
      taskId,
      ok: false,
      error: 'worker-fallback',
    });

    return new Promise<T>((resolve) => {
      const timer = setTimeout(() => {
        const entry = pending.get(taskId);
        if (!entry) return;
        pending.delete(taskId);
        tasksCompleted += 1;
        resolve(fallbackCompute());
      }, WORKER_TIMEOUT_MS);

      pending.set(taskId, {
        resolve: (res) => {
          const val = res.ok ? extract(res) : null;
          resolve(val !== null ? val : fallbackCompute());
        },
        timer,
        fallback: makeFallbackResp,
      });

      try {
        worker!.postMessage(req);
      } catch {
        clearTimeout(timer);
        pending.delete(taskId);
        tasksCompleted += 1;
        resolve(fallbackCompute());
      }
    });
  };

  return {
    get workerAvailable() {
      return Boolean(worker) && !disposed;
    },
    getTasksCompleted: () => tasksCompleted,
    scorePreloadBatch: (items) =>
      runTask(
        (taskId) => ({ taskId, kind: 'score_preload', items }),
        () => scorePreloadBatchSync(items),
        (res) => (res.ok && res.kind === 'score_preload' ? res.result : null),
      ),
    synthesizeProceduralSurface: (spec) =>
      runTask(
        (taskId) => ({ taskId, kind: 'synth_surface', spec }),
        () => synthesizeProceduralSurfaceSync(spec),
        (res) => (res.ok && res.kind === 'synth_surface' ? res.result : null),
      ),
    analyzeGeometryStats: (positions, indices) =>
      runTask(
        (taskId) => ({
          taskId,
          kind: 'analyze_geometry',
          positions,
          indices: indices ?? null,
        }),
        () => analyzeGeometryStatsSync(positions, indices),
        (res) => (res.ok && res.kind === 'analyze_geometry' ? res.result : null),
      ),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
      }
      pending.clear();
      try {
        worker?.terminate();
      } catch {
        // ignore
      }
      worker = null;
    },
  };
}
