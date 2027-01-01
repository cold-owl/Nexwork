import type * as THREE from 'three';
import { safeDisposeResource } from './assetLifecycle';

/**
 * Safely release an off-thread decoded ImageBitmap backing a Three.js texture.
 * Prevents CPU/GPU bitmap memory leaks when textures are evicted or replaced.
 */
export function closeTextureImageBitmap(tex: THREE.Texture | null | undefined): boolean {
  if (!tex) return false;
  const img = tex.image as { close?: () => void } | null | undefined;
  if (!img || typeof img.close !== 'function') return false;
  const isBitmap =
    (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) ||
    Object.prototype.toString.call(img) === '[object ImageBitmap]';
  if (!isBitmap) return false;
  try {
    img.close();
    tex.image = null;
    return true;
  } catch {
    return false;
  }
}

/**
 * Dispose a texture once (WeakSet guard) and close any underlying ImageBitmap.
 */
export function disposeTextureSafely(tex: THREE.Texture | null | undefined): boolean {
  if (!tex) return false;
  const disposedNow = safeDisposeResource(tex);
  if (disposedNow) {
    closeTextureImageBitmap(tex);
  }
  return disposedNow;
}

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
  for (const tex of textures) disposeTextureSafely(tex);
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
