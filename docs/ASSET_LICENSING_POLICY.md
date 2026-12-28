# Draftwork / NOCTURNE — Asset & Dependency Licensing Policy

## 1. First-Party Procedural Assets

All 3D geometry, architectural builders, GLSL shaders, procedural Canvas2D/`DataTexture` materials, signage textures, and world-streaming systems generated inside this repository are **first-party project code**.

- **Current license status:** This repository does **not** currently contain a root `LICENSE` file granting a public-domain or CC0 waiver. Prior `"CC0-equivalent (original procedural code)"` labels were legally unsupported and have been replaced.
- **Rights status:** All rights reserved by the project owner unless and until an explicit repository-root `LICENSE` file is adopted.
- **Runtime source guarantee:** Zero external 3D models (`.glb`/`.gltf`), HDR environment maps, or remote image textures are fetched at runtime from third-party hosts.

## 2. Verified Bundled Fonts

All runtime webfonts are self-hosted via `@fontsource/*` npm packages (verified from `node_modules/*/package.json` and bundled `LICENSE` files):

| Package | Version | License | License File |
| --- | --- | --- | --- |
| `@fontsource/archivo` | `6.0.1` | `OFL-1.1` (SIL Open Font License 1.1) | `node_modules/@fontsource/archivo/LICENSE` |
| `@fontsource/manrope` | `5.3.2` | `OFL-1.1` (SIL Open Font License 1.1) | `node_modules/@fontsource/manrope/LICENSE` |
| `@fontsource/jetbrains-mono` | `5.3.1` | `OFL-1.1` (SIL Open Font License 1.1) | `node_modules/@fontsource/jetbrains-mono/LICENSE` |

## 3. Verified Runtime npm Dependencies

License identifiers below are verified directly from installed `node_modules/*/package.json` metadata and local `LICENSE` files:

| Package | Version | License | Notes |
| --- | --- | --- | --- |
| `@google/genai` | `2.32.0` | `Apache-2.0` | Server-side AI SDK |
| `@tailwindcss/vite` | `4.3.5` | `MIT` | CSS build integration |
| `@types/three` | `0.187.0` | `MIT` | Three.js TypeScript definitions |
| `@types/ws` | `8.18.2` | `MIT` | WebSocket TypeScript definitions |
| `@vitejs/plugin-react` | `6.4.0` | `MIT` | Vite React plugin |
| `dotenv` | `17.4.2` | `BSD-2-Clause` | Environment loader |
| `express` | `4.22.3` | `MIT` | Preview backend HTTP server |
| `gsap` | `3.15.1` | **Standard "no charge" license** (`https://gsap.com/standard-license`) | **Non-OSI commercial-terms license; verify compliance before redistributing or charging end-users access to competing animation tools.** No local `LICENSE` file is included in the npm package. |
| `lucide-react` | `0.546.0` | `ISC` | UI icon set (`LICENSE` included) |
| `motion` | `15.0.3` | `MIT` | UI motion library (`LICENSE.md` included) |
| `react` | `19.3.1` | `MIT` | UI framework (`LICENSE` included) |
| `react-dom` | `19.3.1` | `MIT` | DOM renderer |
| `react-router-dom` | `7.18.8` | `MIT` | Client routing (`LICENSE.md` included) |
| `three` | `0.187.0` | `MIT` | WebGL 3D engine (`LICENSE` included) |
| `vite` | `8.4.5` | `MIT` | Frontend bundler |
| `ws` | `8.23.4` | `MIT` | WebSocket library |
| `zod` | `4.6.7` | `MIT` | Schema validation (`LICENSE` included) |

## 4. Policy for Future External Assets

Any external model, texture, HDRI, audio clip, icon set, font, or library added to this repository in the future **must**:

1. Include verified provenance (source URL, author/publisher, retrieval date, and exact version/commit).
2. Carry an explicit, verified license file or archived license text inside the repository (never assumed `"CC0-equivalent"` or inferred from memory).
3. Be checked for attribution obligations, share-alike requirements, and commercial redistribution restrictions (flagging non-OSI licenses such as GSAP's standard terms).
4. Be recorded in both `docs/NOCTURNE_ASSET_MANIFEST.md` and `src/lib/nocturneAssets.ts`.
