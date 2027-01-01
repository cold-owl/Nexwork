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

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  try {
    // Keep a faint studio base so deep underside bevels never clip to pure black
    const room = new RoomEnvironment();
    envScene.add(room);
    envScene.background = new THREE.Color(
      tod === 'day' ? 0x6ea0d4 : tod === 'evening' ? 0x2f355c : 0x0b1026,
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
      addPanel(32, 32, 0x7cb8f5, 2.2, [0, 14, 0]);
      addPanel(14, 14, 0xfff5e0, 5.2, [10, 10, 8]);
      addPanel(40, 6, 0xdbeeff, 2.0, [0, 2, -16]);
      addPanel(40, 6, 0xc4e0f9, 1.8, [0, 2, 16]);
      addPanel(40, 6, 0xcfe7fb, 1.9, [16, 2, 0]);
      addPanel(40, 6, 0xa8cceb, 1.6, [-16, 2, 0]);
      // Cool slate ground bounce
      addPanel(32, 32, 0x2d3e56, 0.9, [0, -10, 0]);
    } else if (tod === 'evening') {
      // Deep cobalt zenith + dramatic golden-amber low sun card + violet opposite bounce
      addPanel(32, 32, 0x2a3b75, 1.5, [0, 14, 0]);
      addPanel(18, 10, 0xffaa58, 6.0, [-14, 3.5, 8]);
      addPanel(36, 7, 0xe88958, 2.6, [-12, 1.5, -10]);
      addPanel(36, 6, 0x5d7ac4, 1.6, [15, 3, -6]);
      addPanel(36, 5, 0x7a5ea8, 1.3, [8, 2, 15]);
      // Warm dusk plaza bounce + cool shadow base
      addPanel(32, 32, 0x28233b, 0.85, [0, -10, 0]);
    } else {
      // Deep blue & violet midnight dome + silver lunar highlight + restrained city strip bounce
      addPanel(32, 32, 0x161d4a, 1.3, [0, 14, 0]);
      addPanel(12, 12, 0xc8deff, 4.4, [-8, 12, -8]);
      addPanel(36, 4.5, 0x3b8ce0, 1.9, [0, 1.5, -16]);
      addPanel(36, 4.5, 0x6f50c8, 1.6, [16, 1.5, 0]);
      addPanel(36, 3.5, 0x45c4e8, 1.7, [-16, 1.2, 6]);
      addPanel(14, 2.5, 0xffbe70, 2.2, [8, 0.5, 14]);
      addPanel(32, 32, 0x11152c, 0.75, [0, -10, 0]);
    }

    return pmrem.fromScene(envScene, 0.045);
  } finally {
    for (const d of disposables) d.dispose();
    pmrem.dispose();
  }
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
