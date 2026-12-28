# Draftwork NOCTURNE — Asset Manifest

All visual assets used at runtime in **Draftwork — NOCTURNE** are generated procedurally in-repository as deterministic TypeScript, Canvas2D/DataTexture procedural textures, GLSL shaders, and Three.js `InstancedMesh` architectural assemblies.

Licensing ownership, verified third-party font/runtime dependency licenses, and rules for adding external assets are documented in [ASSET_LICENSING_POLICY.md](./ASSET_LICENSING_POLICY.md).

## Why No External Downloads Are Referenced at Runtime

External GLB/HDR/texture URLs from third-party hosts (Sketchfab, Poly Haven, ambientCG) are intentionally excluded at runtime to guarantee:

- Zero 404 or CORS failures in sandboxed preview environments.
- Zero unverified third-party license exposure.
- Instant deterministic loading with no multi-megabyte network stalls.

## Included Procedural Assets

| ID | Asset | Category | Resolution / Scale | License |
| --- | --- | --- | --- | --- |
| `tex-basalt-concrete` | Board-Formed Dark Basalt Concrete (Albedo / Normal / Roughness) | PBR Texture | 256×256 seamless + Sobel normal map | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `tex-fluted-granite` | Monumental Fluted Column Stone (Albedo / Normal / Roughness) | PBR Texture | 256×256 seamless + Sobel normal map | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `tex-courtyard-slab` | Large-Format Obsidian Courtyard Paving | PBR Texture | 256×256 seamless + Sobel normal map | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `tex-gunmetal-steel` | Brushed Architectural Gunmetal Titanium | PBR Texture | 256×256 seamless + Sobel normal map | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `tex-facade-louver` | Brutalist Skyline Tower Facade & Window Louvers | PBR Texture | 256×256 seamless + emissive slit mask | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `arch-10-monuments` | 10 Monumental District Landmarks (legacy inner basin framing) | Architecture | 18m–46m landmarks; `r <= 42m` central basin | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `inst-viaduct-skyline` | Elevated Viaduct Causeways & Low Datum Curbing | Instancing | `r = 54.2m..58m` low plinth curbing | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `shader-volumetric-shaft` | Steady Volumetric Light Shaft Shader | Shader | GLSL Fresnel-softened additive cones (zero flicker/pulse) | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `shader-obsidian-basin` | Wet Obsidian Horizon Basin & Atmospheric Sky Dome | Shader | 62m basin inside 2,200m sky dome | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `light-rig-nocturne` | Layered Key / Hemisphere / Rim / PMREM Rig | Lighting | ACES Filmic, RoomEnvironment PMREM, adaptive shadow rig | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `mat-library-masterplan` | Material-First Architectural Toon & Canvas2D Texture Library | PBR Texture | 256×256 procedural Canvas2D textures | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `arch-masterplan-9-districts` | 9 Bespoke Futuristic Megastructures & Lazy Multi-Floor Interiors | Architecture | 65m–130m bespoke sculptural forms with LRU interior streaming | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `inst-roads-bridges-props` | Boulevards, Avenues, Bridges, Streetlights, Trees & Instanced Plazas | Instancing | 30m boulevards, 18m avenues, 20m bridges, 10m lamps | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `sys-world-streaming-grid` | Spatial Grid Streaming & Adaptive LOD Engine | System | 480 cells + ref-counted LRU `AssetCacheManager` | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
| `sys-cinematic-choreography` | Portal-Aware Spline Camera Choreography & Hybrid Interior Panels | Choreography | 8-state traversal machine across all 9 districts | First-party project code (all rights reserved; see `ASSET_LICENSING_POLICY.md`) |
