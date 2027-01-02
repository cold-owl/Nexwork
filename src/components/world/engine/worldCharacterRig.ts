/**
 * Player character rig validation, diagnostic attribute throttling, and dash
 * diagnostics helpers extracted from SpatialWorldCanvas.
 */
import * as THREE from 'three';

export interface RigMeshInspectionResult {
  childMeshCount: number;
  visibleMeshCount: number;
  validGeometryCount: number;
  missingVertexColorCount: number;
  worldPosition: { x: number; y: number; z: number };
  worldScale: { x: number; y: number; z: number };
}

export interface DashDiagnosticsState {
  activationCount: number;
  rejectionCount: number;
  lastActivatedAtMs: number | null;
  lastRejectionReason: string | null;
}

export function createDashDiagnosticsState(): DashDiagnosticsState {
  return {
    activationCount: 0,
    rejectionCount: 0,
    lastActivatedAtMs: null,
    lastRejectionReason: null,
  };
}

/**
 * Traverse a player rig hierarchy to verify it contains visible meshes with
 * valid position buffers and no material requesting missing vertex colors.
 */
export function inspectObjectRigMeshes(root: THREE.Object3D): RigMeshInspectionResult {
  root.updateWorldMatrix(true, true);
  let childMeshCount = 0;
  let visibleMeshCount = 0;
  let validGeometryCount = 0;
  let missingVertexColorCount = 0;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    childMeshCount += 1;

    let ancestorsVisible = true;
    let cur: THREE.Object3D | null = mesh;
    while (cur) {
      if (!cur.visible) {
        ancestorsVisible = false;
        break;
      }
      cur = cur.parent;
    }
    if (ancestorsVisible) visibleMeshCount += 1;

    const posAttr = mesh.geometry?.getAttribute?.('position');
    if (posAttr && posAttr.count > 0) {
      validGeometryCount += 1;
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat && (mat as THREE.Material).vertexColors && !mesh.geometry?.getAttribute?.('color')) {
        missingVertexColorCount += 1;
        break;
      }
    }
  });

  const wp = new THREE.Vector3();
  const ws = new THREE.Vector3();
  root.getWorldPosition(wp);
  root.getWorldScale(ws);

  return {
    childMeshCount,
    visibleMeshCount,
    validGeometryCount,
    missingVertexColorCount,
    worldPosition: {
      x: Math.round(wp.x * 1000) / 1000,
      y: Math.round(wp.y * 1000) / 1000,
      z: Math.round(wp.z * 1000) / 1000,
    },
    worldScale: {
      x: Math.round(ws.x * 1000) / 1000,
      y: Math.round(ws.y * 1000) / 1000,
      z: Math.round(ws.z * 1000) / 1000,
    },
  };
}

export function isFullRigInspectionValid(stats: RigMeshInspectionResult): boolean {
  return (
    stats.childMeshCount > 0 &&
    stats.validGeometryCount > 0 &&
    stats.visibleMeshCount > 0 &&
    stats.missingVertexColorCount === 0
  );
}

export function isFallbackRigInspectionValid(stats: RigMeshInspectionResult): boolean {
  return (
    stats.childMeshCount > 0 &&
    stats.validGeometryCount > 0 &&
    stats.missingVertexColorCount === 0
  );
}

/**
 * Throttled DOM diagnostic attribute writer — skips redundant `setAttribute`
 * calls so unchanged frame diagnostics never trigger DOM mutations.
 */
export function createDiagAttrWriter(
  target: Pick<HTMLElement, 'setAttribute'>,
): { set: (name: string, value: string) => void; clear: () => void } {
  const lastValues = new Map<string, string>();
  return {
    set(name: string, value: string): void {
      if (lastValues.get(name) === value) return;
      lastValues.set(name, value);
      target.setAttribute(name, value);
    },
    clear(): void {
      lastValues.clear();
    },
  };
}
