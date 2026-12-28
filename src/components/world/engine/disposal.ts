import type * as THREE from 'three';
import { safeDisposeResource } from './assetLifecycle';

/**
 * Deduplicated Three.js resource disposal helpers shared across WebGL viewports.
 * Prevents double-dispose errors when geometries/materials are instanced or shared.
 */
export function disposeObject3D(
  root: THREE.Object3D,
  options?: { disposeMaterials?: boolean; disposeTextures?: boolean },
): void {
  const disposeMaterials = options?.disposeMaterials ?? false;
  const disposeTextures = options?.disposeTextures ?? false;
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if ('geometry' in obj) {
      const geom = (obj as THREE.Mesh).geometry;
      if (geom) geometries.add(geom);
    }
    if (disposeMaterials && 'material' in obj) {
      const mat = (obj as THREE.Mesh).material;
      const list = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const m of list) {
        materials.add(m);
        if (disposeTextures) {
          for (const value of Object.values(m)) {
            if (value && typeof value === 'object' && 'isTexture' in value) {
              textures.add(value as THREE.Texture);
            }
          }
        }
      }
    }
  });

  for (const geom of geometries) safeDisposeResource(geom);
  for (const mat of materials) safeDisposeResource(mat);
  for (const tex of textures) safeDisposeResource(tex);
}

export function disposeAll(items: Iterable<{ dispose: () => void }>): void {
  const seen = new Set<{ dispose: () => void }>();
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      safeDisposeResource(item);
    }
  }
}
