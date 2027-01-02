/**
 * NOCTURNE Asset Manifest, Collision Primitives & Shortcut Registry.
 *
 * Pure module (zero Three.js or DOM imports) — tested deterministically via `node:test`.
 */

import type { WorldDistrictId } from './spatialWorld';
import { STREAMING_CELL_SIZE_M, STREAMING_GRID_COLS, STREAMING_GRID_ROWS } from './worldStreaming';

export {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  WORLD_TEXTURE_SETS,
  checkAssetAgainstTierBudget,
  estimateManifestTextureGpuBytes,
  getAssetsForDistrict,
  getAssetsForRoute,
  getTotalManifestBudgetSummary,
  hasVerifiedLicense,
  isLocalAssetPath,
  isPowerOfTwo,
  resolveAnisotropyForTier,
  resolvePreferredTextureSource,
  resolveTextureAssetIdForTier,
  type AssetProvenance,
  type AssetTierBudget,
  type WorldAssetBudget,
  type WorldAssetCategory,
  type WorldAssetColorSpace,
  type WorldAssetCompressedVariant,
  type WorldAssetCompression,
  type WorldAssetFormat,
  type WorldAssetSourceKind,
  type WorldLocalAssetSpec,
  type WorldTextureMapSlot,
  type WorldTextureSetBinding,
} from './worldAssetManifest';

export type NocturneAssetRole =
  | 'primary-megastructure'
  | 'legacy-background'
  | 'infrastructure'
  | 'system';

export interface NocturneAssetRecord {
  id: string;
  name: string;
  category: 'pbr-texture' | 'architecture' | 'shader' | 'instancing' | 'lighting' | 'choreography';
  role: NocturneAssetRole;
  source: 'procedural-in-repo';
  license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)';
  resolutionOrScale: string;
  notes: string;
}

/**
 * Honest inventory of assets integrated into Draftwork NOCTURNE.
 * External third-party downloads (Sketchfab, Poly Haven, ambientCG, Quaternius, Kenney)
 * are NOT fetched at runtime — guaranteeing zero external 404s and zero unverified license exposure.
 * Local first-party assets generated deterministically under `public/assets/` include 6 GLB 2.0
 * models, an HDR twilight environment, local Draco/Basis decoders, and 14 material families of
 * seamless power-of-2 PBR PNG textures (albedo, tangent-space normal, packed ORM [R=AO, G=Rough,
 * B=Metal], height/displacement, and selective emissive) with 128px constrained-tier variants.
 * KTX2/Basis Universal companions are supported cleanly at runtime with lossless local PNG
 * fallback when CLI encoders (`toktx`/`basisu`) are absent. See `docs/ASSET_LICENSING_POLICY.md`.
 */
export const NOCTURNE_ASSET_MANIFEST: ReadonlyArray<NocturneAssetRecord> = [
  {
    id: 'tex-basalt-concrete',
    name: 'Board-Formed Dark Basalt Concrete (Albedo / Normal / Roughness)',
    category: 'pbr-texture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256 seamless + Sobel normal map',
    notes: 'Cast horizontal seam lines, tie-rod recesses, mineral aggregate pitting. Used by inner legacy hub props.',
  },
  {
    id: 'tex-fluted-granite',
    name: 'Monumental Fluted Column Stone (Albedo / Normal / Roughness)',
    category: 'pbr-texture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256 seamless + Sobel normal map',
    notes: 'Vertical architectural fluting for legacy hub columns.',
  },
  {
    id: 'tex-courtyard-slab',
    name: 'Large-Format Obsidian Courtyard Paving',
    category: 'pbr-texture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256 seamless + Sobel normal map',
    notes: 'Beveled stone slab joints inside the inner ±42m arrival basin.',
  },
  {
    id: 'tex-gunmetal-steel',
    name: 'Brushed Architectural Gunmetal Titanium',
    category: 'pbr-texture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256 seamless + Sobel normal map',
    notes: 'Fine horizontal brushing for legacy hub rings and trims.',
  },
  {
    id: 'tex-facade-louver',
    name: 'Brutalist Skyline Tower Facade & Window Louvers',
    category: 'pbr-texture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256 seamless + emissive slit mask',
    notes: 'Retained for background environment materials; obscuring inner tower ring removed.',
  },
  {
    id: 'arch-10-monuments',
    name: 'Legacy Inner Hub Sculptural Monuments (worldBuilders.ts)',
    category: 'architecture',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '18m to 46m height inside r <= 42m central basin',
    notes: 'LEGACY BACKGROUND/SUPPORTING ASSETS ONLY. Retained for continuity inside Central Nexus arrival basin; do NOT define the primary architecture of any of the 9 outer masterplan districts.',
  },
  {
    id: 'inst-viaduct-skyline',
    name: 'Inner Basin Low Datum Curbing & Viaduct Supports',
    category: 'instancing',
    role: 'legacy-background',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: 'r = 54.2m..58m low plinth curbing',
    notes: 'Background basin framing only; legacy obscuring towers removed to keep sightlines clear toward all 9 megastructures.',
  },
  {
    id: 'shader-volumetric-shaft',
    name: 'Steady Volumetric Light Shaft Shader',
    category: 'shader',
    role: 'infrastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: 'GLSL additive Fresnel-softened light cones',
    notes: 'Zero rhythmic pulsing or flickering; view-angle and axial fade eliminate hard cone edges.',
  },
  {
    id: 'shader-obsidian-basin',
    name: 'Wet Obsidian Arrival Basin & 2,200m Atmospheric Sky Dome',
    category: 'shader',
    role: 'infrastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '62m basin inside 2,200m sky dome',
    notes: 'Raised to Y=0.04 to eliminate z-fighting with continuous 2.4×2.0km ground datum.',
  },
  {
    id: 'light-rig-nocturne',
    name: 'Layered Architectural Key / Hemisphere / Rim / PMREM Rig',
    category: 'lighting',
    role: 'infrastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: 'ACES Filmic tone mapping + RoomEnvironment PMREM',
    notes: 'Crisp PCFSoft shadows on GPU, calm selective bloom (threshold 0.92), zero strobe effects.',
  },
  {
    id: 'mat-library-masterplan',
    name: 'Material-First Architectural PBR Library (50+ materials, Packed ORM)',
    category: 'pbr-texture',
    role: 'primary-megastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '256x256–512x512 seamless albedo + tangent normal + height/bump + packed ORM (R=AO G=Rough B=Metal) + alpha cutout + detail normal',
    notes: 'Authoritative single PBR library (nocturneMaterials.ts) with reference-counted texture registry, glTF-standard packed ORM maps, calibrated dielectrics & brushed alloys, dedicated facade/asphalt/timber/turf/bark/perforated-metal sets, displacement on hero stone detail, detail-normal micro-relief, clearcoat glazing/water maps, and live Day/Evening/Night presets.',
  },
  {
    id: 'arch-masterplan-9-districts',
    name: '9 Bespoke Futuristic Megastructures & Hollow Interiors (2,400 × 2,000 m)',
    category: 'architecture',
    role: 'primary-megastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '65m–130m bespoke sculptural forms; Extrude/Lathe/Tube/parametric geometry',
    notes: 'Distinct primary architectural identities for Central Nexus, Project District, Task Court, Archive, Observatory, Commons, Frontier, Exchange, and The Academy with real entrance portals, hollow multi-storey atriums, skybridges, structural crowns, and district-specific interior surfaces.',
  },
  {
    id: 'inst-roads-bridges-props',
    name: 'Boulevards, Avenues, Bridges, Streetlights & Tree Landscaping',
    category: 'instancing',
    role: 'infrastructure',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '30m boulevards, 18m avenues, 20m bridges, 10m lamps',
    notes: 'Instanced multi-part streetlights and multi-part trees with ±15% scale and tint variation; 39-entry architectural catalogue registry; zero box-wall perimeter (natural distant horizon ridge).',
  },
  {
    id: 'sys-world-streaming-grid',
    name: 'Spatial Grid Streaming & Adaptive LOD Engine',
    category: 'architecture',
    role: 'system',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: `${STREAMING_GRID_COLS * STREAMING_GRID_ROWS} cells (${STREAMING_CELL_SIZE_M}×${STREAMING_CELL_SIZE_M}m, ${STREAMING_GRID_COLS}×${STREAMING_GRID_ROWS} grid) + building sub-cells`,
    notes: 'Proximity bands with 18m hysteresis, predictive velocity vector preloading, ref-counted LRU cache eviction, progressive interior streaming, and 5 adaptive quality profiles.',
  },
  {
    id: 'sys-cinematic-choreography',
    name: 'Portal-Aware Spline Camera Choreography & Hybrid Interior Panels',
    category: 'choreography',
    role: 'system',
    source: 'procedural-in-repo',
    license: 'First-party project code (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
    resolutionOrScale: '8-state traversal machine across all 9 districts',
    notes: 'Continuous Catmull-Rom spline approach, real doorway portal pass-through, atrium reveal, exit path, instant user interrupt, and 9 district-specific React/HTML architectural interface suites backed by real application state.',
  },
];

export interface CircleCollider {
  id: string;
  x: number;
  z: number;
  radius: number;
}

/**
 * Resolve horizontal free-roam movement against circular architectural colliders
 * so cameras glide smoothly around massive cores, towers, and colonnades instead of clipping.
 */
export function resolveWorldCollisions(
  x: number,
  z: number,
  colliders: ReadonlyArray<CircleCollider>,
  clearance = 1.4,
): { x: number; z: number; collided: boolean } {
  let rx = x;
  let rz = z;
  let collided = false;

  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      const dx = rx - c.x;
      const dz = rz - c.z;
      const minDist = c.radius + clearance;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        collided = true;
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) / dist;
          rx += dx * push;
          rz += dz * push;
        } else {
          rx = c.x + minDist;
        }
      }
    }
  }

  return { x: rx, z: rz, collided };
}

export interface WorldShortcutEntry {
  key: string;
  label: string;
  group: 'Movement' | 'Navigation' | 'Application';
}

export const NOCTURNE_SHORTCUTS: ReadonlyArray<WorldShortcutEntry> = [
  { key: 'W A S D', label: 'Move across the world', group: 'Movement' },
  { key: 'Shift', label: 'Hold while moving to sprint', group: 'Movement' },
  { key: 'Drag / L', label: 'Orbit or toggle mouse-look', group: 'Movement' },
  { key: 'Scroll / Pinch', label: 'Zoom in or out', group: 'Movement' },
  { key: '1–9, 0', label: 'Travel directly to destination 1–10', group: 'Navigation' },
  { key: '← / →', label: 'Cycle previous / next destination', group: 'Navigation' },
  { key: 'O / G', label: 'Toggle World Atlas directory', group: 'Navigation' },
  { key: 'M', label: 'Toggle 4.8 km² Masterplan & streaming panel', group: 'Navigation' },
  { key: 'R (Shift+R in Tasks)', label: 'Reset camera framing', group: 'Navigation' },
  { key: 'Ctrl / ⌘K or /', label: 'Global search & command palette', group: 'Application' },
  { key: 'F', label: 'Enter or exit focused workspace', group: 'Application' },
  { key: 'E', label: 'Toggle Explore 3D / Workspace Stage', group: 'Application' },
  { key: 'H', label: 'Hide or show interface (Cinema view)', group: 'Application' },
  { key: '?', label: 'Open keyboard shortcuts', group: 'Application' },
  { key: 'Esc', label: 'Release look, close overlay, or step back', group: 'Application' },
];

export interface ProximityPromptTarget {
  districtId: WorldDistrictId;
  label: string;
  actionLabel: string;
  distance: number;
}

/**
 * Determine if the roaming camera target is close enough to a destination landmark
 * to display a calm contextual interaction prompt.
 */
export function getNearestProximityPrompt(
  targetX: number,
  targetZ: number,
  districts: ReadonlyArray<{ id: WorldDistrictId; label: string; purpose: string; position: { x: number; z: number }; plinthRadius: number }>,
  currentDistrictId: WorldDistrictId,
): ProximityPromptTarget | null {
  let best: ProximityPromptTarget | null = null;
  for (const d of districts) {
    if (d.id === currentDistrictId) continue;
    const dist = Math.hypot(d.position.x - targetX, d.position.z - targetZ);
    const threshold = Math.max(8.5, d.plinthRadius * 1.9);
    if (dist <= threshold && (!best || dist < best.distance)) {
      best = {
        districtId: d.id,
        label: d.label,
        actionLabel: `Enter ${d.label}`,
        distance: dist,
      };
    }
  }
  return best;
}
