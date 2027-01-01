# Draftwork NOCTURNE — Art Direction & Asset Manifest

**Visual Language:** *Architectural Sketchbook & Painted Gouache*

Draftwork NOCTURNE unifies its 2D UI/CSS (`src/index.css`), 2.5D illustrated artifacts (`src/lib/illustratedSpatialSystem.ts`), and 3D WebGL megacity (`src/components/world/*`) under a single authoritative specification in `src/lib/nocturneArtDirection.ts`.

---

## 1. Material System Consolidation

Previously, two competing material systems coexisted:
1. Legacy dark metallic PBR (`worldMaterials.ts`, plus leftover `MeshStandardMaterial` allocations in `nocturneArchitectureBuilder.ts`, `nocturneArchitectureKit.ts`, and `nocturneTransitBuilder.ts`).
2. Unified stepped 4-band cel-shaded gouache (`nocturneMaterials.ts` + `illustratedMaterials.ts`).

**Resolution:**
- **Single shading model across the live world:** Stepped 4-band `MeshToonMaterial` sharing one canonical `toonGradient` ramp derived from `ILLUSTRATED_PALETTES`.
- **Lean atmosphere boot:** `SpatialWorldCanvas.tsx` now calls `createWorldAtmospherePalette()` instead of `createWorldPalette()`, allocating only the GLSL sky dome and ground wash shaders and eliminating 6 unused procedural PBR Canvas/Normal/Roughness sets and 20+ redundant `MeshStandardMaterial`s at startup.
- **Pooled per-district materials:** `NocturneMaterialLibrary` pools shared `districtAccents` and `districtRoofs` per district ID so silhouettes, roof parapets, trims, and interior inlays stay visually distinct without cloning materials per building.
- **Unified lanterns & signage:** Park lanterns reuse `mats.lightPrimaryWarm` so they dim naturally during daylight, and entrance/park plaques pull colors and typography directly from `SIGNAGE_PLAQUE_STYLE` and `ART_DIRECTION_TYPOGRAPHY`.
- **Outer skyline variety:** Outer city blocks and distant horizon monoliths use deterministic per-instance mineral color tints (`setColorAt`) with zero extra draw calls.

*(Note: `src/components/world/nocturneMegastructures.ts` is retained only as an unreferenced legacy reference; the active city builds enclosed megabuildings via `nocturneArchitectureBuilder.ts`.)*

---

## 2. Master Palette & Lighting Hierarchy

| Time of Day | UI Theme | Sky Zenith → Horizon | Key / Fill / Rim Rig | Toon Ramp Stops | Emissive Discipline |
| --- | --- | --- | --- | --- | --- |
| **Day** | Sketchbook Daylight (`#f6efe0` paper, `#1e1a2e` ink) | `#5c96cf` → `#efe7d6` | Warm sun key, cool slate fill, crisp rim | `[96, 152, 212, 255]` | ≤ `0.25` (restrained civic inlays & plaques) |
| **Evening** | Warm daylight wash | `#566094` → `#f2c194` | Apricot low key, violet-slate fill, amber rim | `[90, 148, 210, 255]` | ≤ `0.72` (warm lantern pools) |
| **Night** | Twilight Sketchbook (`#171a29` slate, `#f5efe0` chalk) | `#101830` → `#2e3f69` | Moonlit key, deep slate fill, chalk-blue rim | `[90, 148, 210, 255]` (from `ILLUSTRATED_PALETTES.dark`) | ≤ `0.95` (calm beacons, never neon haze) |

---

## 3. Nine-District Art Direction Matrix

All mineral pigments are calibrated in `src/lib/nocturneArtDirection.ts` and mirrored as CSS custom properties (`--district-*`) in `src/index.css`.

| Code | District | Architectural Style | Light Accent | Dark Accent | Roof Tint | Primary Material |
| --- | --- | --- | --- | --- | --- | --- |
| `01` | Central Nexus | Civic Rotunda & Colonnade | `#4f46b8` | `#98a4ff` | `#59539e` | Limestone |
| `02` | Project District | Cantilevered Atelier & Tower | `#1d7887` | `#5ad0de` | `#2f6f7c` | Satin Aluminium |
| `03` | Task Court | Stepped Workflow Courtyard | `#6448b5` | `#b49cff` | `#56478c` | Basalt |
| `04` | The Archive | Clerestory Reading Vault | `#a36222` | `#f2b368` | `#8d5d33` | Travertine |
| `05` | Observatory | Panoramic Signal Tower | `#2864a8` | `#7ab2f5` | `#355f91` | Titanium |
| `06` | Commons | Timber Pavilion & Gathering Hall | `#995c2d` | `#f0a46b` | `#8f5934` | Limestone + Warm Timber |
| `07` | Frontier | Octagonal Arena Citadel | `#574bb0` | `#a699ff` | `#4f468a` | Gunmetal |
| `08` | Exchange | Civic Vault & Ledger Hall | `#8c6918` | `#e6c36c` | `#7d6229` | Travertine |
| `09` | The Academy | Collegiate Quad & Bell Tower | `#3f51b5` | `#8fa2ff` | `#3e4e94` | Limestone |

---

## 4. Bundled Local Assets (`public/assets/` & `src/lib/worldAssetManifest.ts`)

All 67 manifest entries (66 local files + bundled meshopt decoder) load strictly from local first-party paths with zero external CDN dependencies. Licensing details are maintained in [ASSET_LICENSING_POLICY.md](./ASSET_LICENSING_POLICY.md).

### 3D Models (GLB)
- `model:landmark-nexus-waystone` → `public/assets/models/nexus-waystone.glb`
- `model:landmark-archive-monolith` → `public/assets/models/archive-monolith.glb`
- `model:landmark-observatory-orrery` → `public/assets/models/observatory-orrery.glb`
- `model:prop-workstation-console` → `public/assets/models/workstation-console.glb`
- `model:prop-lounge-planter` → `public/assets/models/lounge-planter.glb`
- `model:prop-transit-kiosk` → `public/assets/models/transit-kiosk.glb`

### Seamless PBR Texture Sets (14 Material Families + Specialty Maps, 55 PNGs)
Every texture set is registered in `WORLD_TEXTURE_SETS` and actively bound onto `NocturneMaterialLibrary` materials by `worldAssetPipeline.bindTextureSets(...)` in `SpatialWorldCanvas.tsx`. Packed ORM maps use glTF channel layout (`R = AO`, `G = Roughness`, `B = Metalness`, linear color space). Color/emissive maps declare `srgb`; normal, ORM, height, and alpha maps declare `linear`.

1. **Titanium** (`titanium-{albedo,normal,orm}.png`, 256×256)
2. **Brushed Aluminium** (`brushed-aluminium-albedo.png`, `brushed-metal-{normal,orm}.png`, 256×256)
3. **Gunmetal** (`gunmetal-{albedo,normal,orm}.png`, 256×256)
4. **Carbon Composite** (`carbon-composite-{albedo,normal,orm}.png`, 256×256)
5. **Structural Concrete** (`architectural-concrete-{albedo,orm}.png`, `stone-normal.png`, `structural-concrete-height.png`, 256×256; hero `architecturalStoneDetail` displacement)
6. **Ceramic Cladding** (`ceramic-cladding-{albedo,normal,orm}.png`, 256×256)
7. **Futuristic Architectural Panels** (`architectural-panel-{albedo,normal,orm,emissive}.png`, 256×256)
8. **Smart Glass** (`smart-glass-{albedo,normal,orm,emissive}.png`, 256×256)
9. **Reflective Glass** (`reflective-glass-{albedo,normal,orm}.png`, 256×256)
10. **Industrial Flooring** (`industrial-flooring-{albedo,normal,orm}.png`, 256×256)
11. **Roads and Pavement** (`asphalt-{albedo,normal,orm}.png`, 256×256)
12. **Water** (`water-{albedo,normal,orm}.png`, 256×256)
13. **Vegetation** (`vegetation-{albedo,normal,orm}.png`, 256×256)
14. **Interior Architectural Materials** (`warm-oak-albedo.png` 512×512, `warm-oak-{normal,orm}.png` 256×256)

**Specialty heritage sets:** `travertine-{albedo,orm}.png` + `stone-normal.png`, `plaza-terrazzo-albedo.png` (512×512), `perforated-grille-alpha.png` (256×256).

**Constrained-tier 128×128 variants** (box-filtered albedo & renormalized tangent-space normal, selected on `balanced`): `travertine-albedo-low.png`, `warm-oak-albedo-low.png`, `architectural-concrete-albedo-low.png`, `architectural-panel-albedo-low.png`, `asphalt-albedo-low.png`, `water-normal-low.png`.

**KTX2 / Basis Universal note:** Runtime `KTX2Loader` prefers verified local `.ktx2` companions when present and GPU-supported, falling back transparently to lossless local PNGs. Optional `--with-ktx2` encoding in `scripts/generate-world-assets.mjs` invokes `toktx`/`basisu` when installed on `PATH` and skips honestly when CLI encoders are unavailable.

### Environment & Decoders
- `env:draftwork-twilight` → `public/assets/env/draftwork-twilight.hdr`
- `decoder:draco-wasm` → `public/assets/decoders/draco/draco_decoder.wasm`
- `decoder:draco-wrapper` → `public/assets/decoders/draco/draco_wasm_wrapper.js`
- `decoder:basis-wasm` → `public/assets/decoders/basis/basis_transcoder.wasm`
- `decoder:basis-wrapper` → `public/assets/decoders/basis/basis_transcoder.js`
- `decoder:meshopt-bundled` → bundled in-repo runtime module

---

## 5. Procedural Systems

- **`nocturneArtDirection.ts`**: Single source of truth for palette, material families, lighting presets, 9-district profiles, signage, typography, and WCAG/mineral-color helpers.
- **`nocturneMaterials.ts`**: Shared 4-band toon library, soft gouache terrain wash (`2×2` courses, `64×64` repeat), pooled district roofs/accents, and `applyTimeOfDay()`.
- **`worldMaterials.ts`**: `createWorldAtmospherePalette()` providing the GLSL sky dome and ground wash shaders.
- **`nocturneArchitectureBuilder.ts` & `nocturneArchitectureKit.ts`**: Enclosed cel-shaded megabuildings, vellum entrance signage plaques, and instanced interior furniture/display bezels.
- **`nocturneMasterplanBuilder.ts` & `nocturneTransitBuilder.ts`**: Nine-district masterplan, Draftwork Park, outer skyline rings with per-instance mineral tinting, and elevated transit network.
- **`worldStreaming.ts` & `engine/assetLifecycle.ts`**: Spatial streaming grid, adaptive LOD, and reference-counted LRU disposal.
