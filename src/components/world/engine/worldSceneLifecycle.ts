import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  selectInitialQualityProfile,
  type QualityProfileId,
} from '../../../lib/nocturneMasterplan';

export interface WorldHardwareCapabilitiesInput {
  rendererName: string;
  isSoftwareGl: boolean;
  webgl2Supported: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  maxTextureSize: number | null;
  saveData: boolean;
  reducedMotion: boolean;
}

/**
 * Generate a procedural PMREM sky-and-city environment map tailored to the active
 * time-of-day mood so glass curtain walls, brushed titanium, vehicles, and water
 * reflect authentic sky gradients, horizon glow, and architectural bounce light.
 */
export function buildWorldEnvTarget(
  renderer: THREE.WebGLRenderer,
  tod: 'day' | 'evening' | 'night' = 'day',
): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];
  const trackedGeometries = new Set<THREE.BufferGeometry>();
  const trackedMaterials = new Set<THREE.Material>();

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    if (!trackedGeometries.has(g)) {
      trackedGeometries.add(g);
      disposables.push(g);
    }
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    if (!trackedMaterials.has(m)) {
      trackedMaterials.add(m);
      disposables.push(m);
    }
    return m;
  };

  try {
    // Keep a faint studio base so deep underside bevels never clip to pure black
    const room = new RoomEnvironment();
    envScene.add(room);
    // RoomEnvironment owns source meshes that are only needed while baking the
    // PMREM. Register their resources so repeated context restores do not leak.
    room.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      trackGeo(object.geometry);
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) trackMat(material);
    });
    envScene.background = new THREE.Color(
      tod === 'day' ? 0x6ea0d4 : tod === 'evening' ? 0x161233 : 0x060414,
    );

    const addPanel = (
      w: number,
      h: number,
      colorHex: number,
      intensity: number,
      pos: [number, number, number],
      lookAt: [number, number, number] = [0, 0, 0],
    ) => {
      const mat = trackMat(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(colorHex).multiplyScalar(intensity),
          side: THREE.DoubleSide,
        }),
      );
      const mesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w, h)), mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
      envScene.add(mesh);
    };

    if (tod === 'day') {
      // Bright high-altitude blue zenith, clean sunlit softbox, crisp horizon ring
      addPanel(32, 32, 0x7cb8f5, 2.3, [0, 14, 0]);
      addPanel(14, 14, 0xfff5e0, 5.6, [10, 10, 8]);
      addPanel(40, 6, 0xe4f2ff, 2.2, [0, 2, -16]);
      addPanel(40, 6, 0xc4e0f9, 1.9, [0, 2, 16]);
      addPanel(40, 6, 0xd4eafd, 2.0, [16, 2, 0]);
      addPanel(40, 6, 0xa8cceb, 1.7, [-16, 2, 0]);
      // Crisp sky-glass horizon strip accent for gleaming skyscraper mullions
      addPanel(36, 1.8, 0xffffff, 2.8, [0, 5.2, -14]);
      addPanel(36, 1.8, 0x8fd2ff, 1.6, [14, 4.4, 0]);
      // Cool slate ground bounce
      addPanel(32, 32, 0x31445f, 1.0, [0, -10, 0]);
    } else if (tod === 'evening') {
      // Deep indigo dusk zenith + muted amber low sun card + violet opposite bounce
      addPanel(32, 32, 0x18133d, 1.15, [0, 14, 0]);
      addPanel(18, 10, 0xe88a50, 4.2, [-14, 3.5, 8]);
      addPanel(36, 7, 0xc26562, 1.8, [-12, 1.5, -10]);
      addPanel(36, 6, 0x4b3f8f, 1.3, [15, 3, -6]);
      addPanel(36, 5, 0x6d28d9, 1.45, [8, 2, 15]);
      // Restrained dusk city-window reflection ribbon
      addPanel(28, 1.4, 0xdca06c, 1.4, [-12, 0.4, 12]);
      addPanel(28, 1.4, 0x8b5cf6, 1.5, [14, 1.2, 8]);
      // Dark violet-indigo plaza bounce
      addPanel(32, 32, 0x160f2b, 0.65, [0, -10, 0]);
    } else {
      // Obsidian-indigo midnight dome + restrained lunar highlight + violet/ultraviolet neon bounce
      addPanel(32, 32, 0x120a2c, 0.9, [0, 14, 0]);
      addPanel(12, 12, 0x9b8fd4, 1.65, [-8, 12, -8]);
      addPanel(36, 4.0, 0x7c3aed, 1.85, [0, 1.5, -16]);
      addPanel(36, 4.0, 0x6d28d9, 1.65, [16, 1.5, 0]);
      addPanel(36, 3.2, 0xa855f7, 1.35, [-16, 1.2, 6]);
      addPanel(28, 2.2, 0x2f88b8, 0.72, [0, 0.9, 16]);
      addPanel(14, 2.0, 0xc28148, 0.85, [8, 0.5, 14]);
      addPanel(32, 32, 0x0b0818, 0.55, [0, -10, 0]);
    }

    return pmrem.fromScene(envScene, 0.045);
  } finally {
    for (const d of disposables) d.dispose();
    pmrem.dispose();
  }
}

export interface WorldEnvCache {
  getOrBuild: (tod: 'day' | 'evening' | 'night') => THREE.WebGLRenderTarget;
  getCachedModes: () => Array<'day' | 'evening' | 'night'>;
  getEstimatedBytes: () => number;
  pruneTo: (keepTod: 'day' | 'evening' | 'night') => number;
  getStats: () => { hits: number; builds: number; cachedCount: number; estimatedBytes: number; prunedCount: number };
  clear: () => void;
  /** Release cached target references after WebGL context loss without invoking gl.delete* on stale handles. */
  dropAfterContextLoss: () => void;
  dispose: () => void;
}

function estimatePmremTargetBytes(target: THREE.WebGLRenderTarget): number {
  const w = Math.max(1, target.width || 768);
  const h = Math.max(1, target.height || 1024);
  // Three.js PMREMGenerator allocates an RGBA HalfFloat atlas (8 bytes/texel).
  return w * h * 8;
}

/**
 * Caches up to 3 procedural PMREM environment targets (day/evening/night) so
 * switching lighting moods triggers zero GPU cubemap recompilation stalls.
 * Call `pruneTo(activeTod)` on constrained tiers to release unused render targets.
 */
export function createWorldEnvCache(renderer: THREE.WebGLRenderer): WorldEnvCache {
  const targets = new Map<'day' | 'evening' | 'night', THREE.WebGLRenderTarget>();
  let hits = 0;
  let builds = 0;
  let prunedCount = 0;

  const getOrBuild = (tod: 'day' | 'evening' | 'night'): THREE.WebGLRenderTarget => {
    const existing = targets.get(tod);
    if (existing) {
      hits += 1;
      return existing;
    }
    const built = buildWorldEnvTarget(renderer, tod);
    targets.set(tod, built);
    builds += 1;
    return built;
  };

  const getEstimatedBytes = (): number => {
    let total = 0;
    for (const target of targets.values()) {
      total += estimatePmremTargetBytes(target);
    }
    return total;
  };

  const pruneTo = (keepTod: 'day' | 'evening' | 'night'): number => {
    let removed = 0;
    for (const [tod, target] of targets.entries()) {
      if (tod === keepTod) continue;
      try {
        target.dispose();
      } catch {
        // Target may belong to a lost WebGL context
      }
      targets.delete(tod);
      removed += 1;
      prunedCount += 1;
    }
    return removed;
  };

  const clear = () => {
    for (const target of targets.values()) {
      try {
        target.dispose();
      } catch {
        // Target may belong to a lost WebGL context
      }
    }
    targets.clear();
  };

  const dropAfterContextLoss = () => {
    targets.clear();
  };

  return {
    getOrBuild,
    getCachedModes: () => Array.from(targets.keys()),
    getEstimatedBytes,
    pruneTo,
    getStats: () => ({
      hits,
      builds,
      cachedCount: targets.size,
      estimatedBytes: getEstimatedBytes(),
      prunedCount,
    }),
    clear,
    dropAfterContextLoss,
    dispose: clear,
  };
}

/** Resolve the hardware-appropriate masterplan quality profile. */
export function selectHardwareWorldProfile(caps: WorldHardwareCapabilitiesInput): QualityProfileId {
  return selectInitialQualityProfile({
    rendererName: caps.rendererName,
    isSoftwareGl: caps.isSoftwareGl,
    webgl2Supported: caps.webgl2Supported,
    deviceMemoryGb: caps.deviceMemoryGb,
    hardwareConcurrency: caps.hardwareConcurrency,
    maxTextureSize: caps.maxTextureSize,
    saveData: caps.saveData,
    reducedMotion: caps.reducedMotion,
  });
}

/** Map the user preference and device tier onto an effective masterplan quality profile. */
export function resolvePreferredWorldProfile(params: {
  autoProfile: QualityProfileId;
  preference: string;
  deviceTier: 'full' | 'balanced' | 'lite' | 'static';
  viewportWidth: number;
}): QualityProfileId {
  const { autoProfile, preference, deviceTier, viewportWidth } = params;
  if (preference === 'auto') {
    if (viewportWidth < 1024 && autoProfile === 'high') {
      return 'balanced';
    }
    return autoProfile;
  }
  if (deviceTier === 'full') return 'high';
  if (deviceTier === 'balanced') return 'balanced';
  return 'mobile';
}

/** Safely release browser pointer lock on the canvas without throwing in sandboxed iframes. */
export function releaseCanvasPointerLockSafely(canvas: HTMLCanvasElement): void {
  try {
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
  } catch {
    // Ignore browser pointer-lock teardown errors (e.g., sandboxed iframe)
  }
}

/** Safely release pointer capture if still held by the canvas. */
export function releaseCanvasPointerCaptureSafely(canvas: HTMLCanvasElement, pointerId: number): void {
  try {
    if (canvas.hasPointerCapture?.(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
  } catch {
    // Pointer may already be released or detached
  }
}
