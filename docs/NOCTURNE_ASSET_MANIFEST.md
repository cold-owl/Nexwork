# Draftwork NOCTURNE — Asset Manifest

All visual assets used at runtime in **Draftwork — NOCTURNE** are generated procedurally in-repository as deterministic TypeScript, Canvas2D PBR textures, Sobel normal maps, GLSL shaders, and Three.js `InstancedMesh` architectural assemblies.

## Why No External Downloads Are Referenced at Runtime

External GLB/HDR/texture URLs from third-party hosts (Sketchfab, Poly Haven, ambientCG) are intentionally excluded at runtime to guarantee:

- Zero 404 or CORS failures in sandboxed preview environments.
- Zero unverified third-party license exposure.
- Instant deterministic loading with no multi-megabyte network stalls.

## Included Procedural Assets

| ID | Asset | Category | Resolution / Scale | License |
| --- | --- | --- | --- | --- |
| `tex-basalt-concrete` | Board-Formed Dark Basalt Concrete (Albedo / Normal / Roughness) | PBR Texture | 256×256 seamless + Sobel normal map | CC0-equivalent (original code) |
| `tex-fluted-granite` | Monumental Fluted Column Stone (Albedo / Normal / Roughness) | PBR Texture | 256×256 seamless + Sobel normal map | CC0-equivalent (original code) |
| `tex-courtyard-slab` | Large-Format Obsidian Courtyard Paving | PBR Texture | 256×256 seamless + Sobel normal map | CC0-equivalent (original code) |
| `tex-gunmetal-steel` | Brushed Architectural Gunmetal Titanium | PBR Texture | 256×256 seamless + Sobel normal map | CC0-equivalent (original code) |
| `tex-facade-louver` | Brutalist Skyline Tower Facade & Window Louvers | PBR Texture | 256×256 seamless + emissive slit mask | CC0-equivalent (original code) |
| `arch-10-monuments` | 10 Monumental District Landmarks (Rotunda, Observatory, Exhibition Hall, Sanctuary Gateway, Amphitheater, Identity Spire, Exchange Vault, Frontier Arena, Ziggurat Sanctum, Calibration Chamber) | Architecture | 18m–34m landmarks; 14m–28m footprints | CC0-equivalent (original code) |
| `inst-viaduct-skyline` | Elevated Viaduct Causeways & Receding Megastructure Skyline | Instancing | `r = 56m..166m` skyline; instanced piers & towers | CC0-equivalent (original code) |
| `shader-volumetric-shaft` | Steady Volumetric Light Shaft Shader | Shader | GLSL Fresnel-softened additive cones (zero flicker/pulse) | CC0-equivalent (original code) |
| `shader-obsidian-basin` | Wet Obsidian Horizon Basin & Atmospheric Sky Dome | Shader | GLSL fBm + radial rings + click shockwave | CC0-equivalent (original code) |
| `light-rig-nocturne` | Layered Key / Hemisphere / Rim / RectArea / PMREM Rig | Lighting | ACES Filmic, RoomEnvironment PMREM, PCFSoft shadows (2048px GPU full tier) | CC0-equivalent (original code) |
