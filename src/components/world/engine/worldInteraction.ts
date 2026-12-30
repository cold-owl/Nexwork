import * as THREE from 'three';
import type { MasterplanDistrictId } from '../../../lib/nocturneMasterplan';
import type { WorldBuildingInteractable } from '../../../lib/nocturneBuildingSpecs';
import type { WorldEntityMeta } from '../worldBuilders';

interface ActiveHighlightState {
  mesh: THREE.Mesh;
  prevEmissive: number;
  prevIntensity: number;
  expiresAt: number;
}

/** Manages transient emissive highlight pulsing on world interactable meshes. */
export function createHighlightController(getInteractableMeshes: () => THREE.Mesh[]) {
  let activeHighlight: ActiveHighlightState | null = null;

  const clear = () => {
    if (!activeHighlight) return;
    const mat = activeHighlight.mesh.material;
    if (mat && 'emissive' in mat && mat.emissive instanceof THREE.Color) {
      mat.emissive.setHex(activeHighlight.prevEmissive);
      if ('emissiveIntensity' in mat && typeof mat.emissiveIntensity === 'number') {
        mat.emissiveIntensity = activeHighlight.prevIntensity;
      }
    }
    activeHighlight = null;
  };

  const pulse = (interactableId: string, durationMs = 1800) => {
    clear();
    const targetMesh = getInteractableMeshes().find(
      (m) => (m.userData as { interactableId?: string })?.interactableId === interactableId,
    );
    if (!targetMesh) return;
    const mat = targetMesh.material;
    if (mat && 'emissive' in mat && mat.emissive instanceof THREE.Color) {
      activeHighlight = {
        mesh: targetMesh,
        prevEmissive: mat.emissive.getHex(),
        prevIntensity:
          'emissiveIntensity' in mat && typeof mat.emissiveIntensity === 'number'
            ? mat.emissiveIntensity
            : 0,
        expiresAt: performance.now() + durationMs,
      };
      mat.emissive.setHex(0x22d3ee);
      if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.55;
    }
  };

  const tick = (nowMs: number) => {
    if (activeHighlight && nowMs >= activeHighlight.expiresAt) {
      clear();
    }
  };

  const getActive = () => activeHighlight;

  return { clear, pulse, tick, getActive };
}

function setPointerNdcFromClient(
  canvas: HTMLCanvasElement,
  ndc: THREE.Vector2,
  clientX: number,
  clientY: number,
): boolean {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  return true;
}

export function pickAtlasBuildingAtClientPoint(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  raycaster: THREE.Raycaster,
  ndc: THREE.Vector2,
  selectionMeshes: THREE.Object3D[],
  clientX: number,
  clientY: number,
): MasterplanDistrictId | null {
  if (!setPointerNdcFromClient(canvas, ndc, clientX, clientY)) return null;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(selectionMeshes, false);
  return (hits[0]?.object.userData?.atlasDistrictId as MasterplanDistrictId | undefined) ?? null;
}

export function pickBuildingInteractableAtClientPoint(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  raycaster: THREE.Raycaster,
  ndc: THREE.Vector2,
  interactableMeshes: THREE.Object3D[],
  interactablesById: Map<string, WorldBuildingInteractable>,
  clientX: number,
  clientY: number,
): { interactable: WorldBuildingInteractable | null; displayId: string | null } {
  if (interactableMeshes.length === 0) return { interactable: null, displayId: null };
  if (!setPointerNdcFromClient(canvas, ndc, clientX, clientY)) {
    return { interactable: null, displayId: null };
  }
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(interactableMeshes, false);
  if (hits.length > 0) {
    const hitData = hits[0].object.userData as
      | { interactableId?: string; worldDisplayId?: string }
      | undefined;
    const interactable = hitData?.interactableId
      ? (interactablesById.get(hitData.interactableId) ?? null)
      : null;
    return { interactable, displayId: hitData?.worldDisplayId ?? null };
  }
  return { interactable: null, displayId: null };
}

export function pickSanctuaryEntityAtClientPoint(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  raycaster: THREE.Raycaster,
  ndc: THREE.Vector2,
  isSanctuary: boolean,
  interactables: THREE.Object3D[],
  clientX: number,
  clientY: number,
): WorldEntityMeta | null {
  if (!isSanctuary || interactables.length === 0) return null;
  if (!setPointerNdcFromClient(canvas, ndc, clientX, clientY)) return null;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(interactables, false);
  if (hits.length > 0) {
    return (hits[0].object.userData?.entity as WorldEntityMeta | undefined) ?? null;
  }
  return null;
}

export function intersectGroundPlaneAtClientPoint(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  raycaster: THREE.Raycaster,
  ndc: THREE.Vector2,
  groundPlane: THREE.Plane,
  outHit: THREE.Vector3,
  clientX: number,
  clientY: number,
): boolean {
  if (!setPointerNdcFromClient(canvas, ndc, clientX, clientY)) return false;
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray.intersectPlane(groundPlane, outHit) !== null;
}
