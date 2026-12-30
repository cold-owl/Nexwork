import type { MasterplanDistrictId } from '../../../lib/nocturneMasterplan';
import type { CameraStateSnapshot } from '../../../lib/nocturneEvents';
import type { PortalCameraPose } from '../../../lib/portalTransitionController';

export interface CameraHistoryEntry {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  fov: number;
  roomId: string | null;
  districtId: MasterplanDistrictId | null;
  floorY: number;
  preset: CameraStateSnapshot['activePreset'];
}

/** Push a camera history entry into a bounded ring buffer (default max 8). */
export function pushCameraHistoryEntry(
  stack: CameraHistoryEntry[],
  entry: CameraHistoryEntry,
  maxSize = 8,
): void {
  stack.push(entry);
  if (stack.length > maxSize) stack.shift();
}

/** Capture the current camera state as a PortalCameraPose snapshot. */
export function createPortalCameraSnapshot(params: {
  baseCameraPos: { x: number; y: number; z: number };
  currentTarget: { x: number; y: number; z: number };
  fov: number;
  floorY: number;
  roomId: string | null;
  activeInteriorDistrictId: MasterplanDistrictId | null;
  activeMasterplanDistrictId: MasterplanDistrictId | null;
  presetId: CameraStateSnapshot['activePreset'];
}): PortalCameraPose {
  return {
    position: {
      x: params.baseCameraPos.x,
      y: params.baseCameraPos.y,
      z: params.baseCameraPos.z,
    },
    target: {
      x: params.currentTarget.x,
      y: params.currentTarget.y,
      z: params.currentTarget.z,
    },
    fov: params.fov,
    floorY: params.floorY,
    roomId: params.roomId,
    districtId: params.activeInteriorDistrictId ?? params.activeMasterplanDistrictId,
    presetId: params.presetId,
  };
}
