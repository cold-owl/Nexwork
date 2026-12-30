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

/** Generate a PMREM environment target from Three's RoomEnvironment and immediately dispose the generator. */
export function buildWorldEnvTarget(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(new RoomEnvironment(), 0.05);
  } finally {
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
