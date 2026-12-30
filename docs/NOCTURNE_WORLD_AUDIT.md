# NOCTURNE World Audit — Phase 0, Phase 4 & Phase 5

**Date:** 2026-12-30  
**Scope:** Evidence-based audit across the World runtime (21 core modules, tests, and Playwright specs), 12 failure modes, 5 responsive viewports (`1920×1080`, `1440×900`, `1280×720`, `390×844`, `360×800`), 15 user scenarios, building/asset standards (Phase 4), and unified *Architectural Sketchbook & Painted Gouache* art direction (Phase 5).

> **Environment / Git / CI Boundary**  
> This workspace does **not** contain a `.git` directory (`fatal: not a git repository`), and no GitHub CLI/API credentials are available. Remote GitHub Actions runs cannot be fetched and commits cannot be pushed to `main` from this container. `.github/workflows/ci.yml` and `.github/workflows/refresh-bun-lock.yml` were inspected on disk; local CI equivalents were executed directly:
> - **Runtime match:** Bun `1.4.5` (matches `ci.yml`), Node `v22.24.0`.
> - **`bun install --frozen-lockfile --dry-run`:** **PASS** (exit 0, `13ms`).
> - **`bun run db:rehearse`:** **PASS** (exit 0; all D1 migrations rehearsed in memory).
> - **World asset validator / unit suites / lint / build / 5-viewport Chromium checks:** Recorded below.

---

## Executive Summary

All **6 Phase 0 P0 blockers** remain fixed and regression-tested. Three previously open P1 items in the earlier snapshot of this document (**first-person vehicle cockpit**, **`Shift` sprint binding**, and **in-world movement pace retuning**) were **confirmed already implemented in code** and closed below. **Phase 4** resolved 7 building, geometry, bridge-ramp, canopy, railing, and atrium-display defects across all 9 districts. **Phase 5** eliminated the remaining active `MeshStandardMaterial`s in `hoverVehicleMesh.ts` and `localPlayerCharacterMesh.ts`, synchronized the 4-band toon ramp across rigs and time-of-day switches, clamped architectural signage and occupancy luminaire emissives to `NOCTURNE_MATERIAL_FAMILIES` budgets, calibrated vivid vehicle accents to mineral gouache hues, and removed the final 3 `backdrop-blur-[1px]` scrims over WebGL.

| Category | Count | Status |
| --- | --- | --- |
| P0 Blockers (Phase 0) | 6 | **Fixed & Tested** (`src/lib/phase0WorldFixes.test.ts`) |
| P1 Controls & Feel | 3 | **Verified Already Fixed** (FP cockpit, `Shift` sprint, `3.0/5.5/8.0/10.5 m/s`) |
| P1 Building & Geometry (Phase 4) | 7 | **Fixed & Tested** (`src/lib/phase4BuildingAudit.test.ts`) |
| P1 Art Direction & Materials (Phase 5) | 5 | **Fixed & Tested** (`src/lib/phase5ArtDirectionAudit.test.ts`) |
| P2 WebGL Scrims (`backdrop-blur-[1px]`) | 3 | **Fixed & Tested** (`HiringHallPanel`, `CommunityTheatrePanel`, `SquadStationPanel`) |
| P1 Open / Follow-Up | 1 | Start-screen ↔ World CTA/framing unification (low-risk polish) |
| P2 Risks Requiring Live Verification | 2 | Split-desktop ↔ plaza ↔ interior camera curve tuning; mobile parity after reloads |
| P3 Polish / Legacy Cleanup | 2 | Unreferenced `nocturneMegastructures.ts` & `createWorldPalette()`; dev-only perf readout |

---

## P0 Blockers — Confirmed & Fixed (Phase 0)

### P0-1 — Hover vehicle geometry, backface culling, floating underglow, reversed trail, and toon mismatch
- **Failure Mode:** Vehicle appears partially broken/invisible from the third-person chase camera; underglow cuts through the hull; exhaust trail pierces forward into the nozzle; shading mismatches the local character.
- **Repro:** Open `/` → click **Walk streets** → press `V` → inspect rear thrusters, underside glow, repulsor pads, and moving trails.
- **Root Cause (`src/components/world/hoverVehicleMesh.ts`):** Rear thruster cores faced `+Z` (backface-culled), `underglow` was parented to `bodyPivot` at world `y = 0.50`, repulsor pads left a vertical gap, `trailGeo` pointed forward, and hull materials lacked the 4-band toon `gradientMap`.
- **Fix Applied:** Shared 4-band `DataTexture` toon ramp (`NoColorSpace`), rotated thruster cores `Math.PI`, grounded `underglow` on `root` at `y = 0.05`, seated repulsor pads (`y = 0.20`), re-oriented `trailGeo` with nozzle anchor at `z = -1.36`. **Further unified in Phase 5** (see P1-ART-1).
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts` + `src/lib/phase3VehicleSystem.test.ts` + `src/lib/phase5ArtDirectionAudit.test.ts`.
- **Status:** **Verified**.

### P0-2 — Invisible dead gap during character ↔ vehicle transformation
- **Failure Mode:** Both character and hover vehicle bodies disappear mid-transform.
- **Repro:** Press `V` in third-person both directions.
- **Root Cause:** Asymmetric handoff thresholds (`0.52`/`0.48` vs `0.54`/`0.46`) created invisible gaps.
- **Fix Applied:** Unified threshold at `0.5` in `SpatialWorldCanvas.tsx` and `hoverVehicleMesh.ts`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts` (sweeps `p = 0.00…1.00` in `0.01` steps both directions).
- **Status:** **Verified**.

### P0-3 — Browser Ctrl shortcuts hijacked (`Ctrl+V`, `Ctrl+Q`, `Ctrl+E`, `Ctrl+Space`)
- **Failure Mode:** `Ctrl+V` transforms into vehicle instead of pasting; `Ctrl+Q`/`Ctrl+E` fire abilities.
- **Root Cause:** `SpatialWorldCanvas.tsx` omitted `e.ctrlKey` guard.
- **Fix Applied:** Explicit `e.ctrlKey` early-return guard (`SpatialWorldCanvas.tsx:4700`).
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.
- **Status:** **Verified**.

### P0-4 — Dash (`Q`) and Jump (`Space`) silently swallowed during choreography + phantom audio
- **Failure Mode:** Movement keys cancelled choreography while `Q`/`Space` and touch buttons were ignored.
- **Root Cause:** `canUseCharacterAbilities()` blocked before `interruptChoreography()`; audio fired before physics accepted impulses.
- **Fix Applied:** Added `allowInterruptChoreography: true` (`SpatialWorldCanvas.tsx:4729, 5601, 5614`) and moved jump/dash audio into `tick()` after physics confirms state change.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.
- **Status:** **Verified**.

### P0-5 — Stale previous-frame camera distance check & WebGL `backdrop-blur-md` stalls
- **Failure Mode:** Character visibility flicker on camera switches; software-WebGL stalls from `backdrop-blur-md`.
- **Fix Applied:** Read live `thirdPersonState.distanceM` when third-person is active; removed `backdrop-blur-md` from `SpatialWorldOverlay.tsx` and `UniversalRoomHud.tsx`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.
- **Status:** **Verified**.

### P0-6 — Transformation, dash, jump, and coasting freeze when `idleAnim` is disabled
- **Failure Mode:** Transforming stalled permanently on software WebGL / reduced-motion configs.
- **Fix Applied:** Included `Boolean(worldFormState.transition)`, `!playerState.grounded`, `playerState.dashRemainingSec > 0`, and `playerState.speedMps > 0.05` in `activeMotion`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.
- **Status:** **Verified**.

---

## Previously Open P1 Controls Items — Verified Already Resolved in Code

| Item | Old Claim | Actual Verified Implementation |
| --- | --- | --- |
| First-person vehicle mode hides entire vehicle | Open P1 | **Resolved:** `vehicle-fp-cockpit` exists in `hoverVehicleMesh.ts:57–60`; `SpatialWorldCanvas.tsx:1137` invokes `setFirstPersonMode(...)`. |
| Sprint bound to `Ctrl` conflicts with `Ctrl+W`/`Ctrl+A` | Open P1 | **Resolved:** `worldInputState.ts:18–19, 324` maps sprint to `ShiftLeft`/`ShiftRight`. |
| Walking pace too slow (`2.2/3.8/6.0/8.0 m/s`) | Open P1 | **Resolved:** `nocturnePhysics.ts:40–45` already uses `walk: 3.0, run: 5.5, sprint: 8.0, burst: 10.5 m/s`. |

---

## Phase 4 — Building, Geometry & Asset Repairs (Verified)

| ID | Affected Files | Defect & Root Cause | Fix & Regression Coverage |
| --- | --- | --- | --- |
| P1-BLD-1 | `worldGeometryManifest.ts` | No shared structural or bridge-ramp standard | Added `NOCTURNE_BUILDING_STANDARD`, `BRIDGE_DECK_STANDARD`, `computeBridgeRampTransform()`. |
| P1-BLD-2 | `nocturneMaterials.ts` | Water anisotropy missing; `eveningRoofTint` allocated per switch; init lacked `applyTimeOfDay('day')` | Added anisotropy, hoisted `eveningRoofTint`, called `applyTimeOfDay('day')` at init. |
| P1-BLD-3 | `worldAssetPipeline.ts:354` | Embedded GLB `emissiveMap` lacked `'srgb'` colorSpace | Applied `'srgb'` colorSpace to both `map` and `emissiveMap`. |
| P1-BLD-4 | `nocturneArchitectureBuilder.ts` | Atrium glass railings ignored stairwell orientation | Made E/W railings axis-aware (`isAlongX = ws.w >= ws.d`). |
| P1-BLD-5 | `nocturneTransitBuilder.ts` | Vault roof canopy proportions distorted | Fixed `roof.scale.set(0.42, 1, 1)` wide low arch canopies. |
| P1-BLD-6 | `nocturneMasterplanBuilder.ts` | Untextured plaza lawns, misaligned bridge ramps, harsh hover tints, uneven ink budgets | Textured `parkTurf`, exact `0.00m → 6.90m` ramps, flush median stripe (`0.94`), `DISTRICT_ART_DIRECTION` hover/selection accents, balanced ink-edge budgets (`46` district / `96` transit). |
| P1-BLD-7 | `nocturneRoomComposition.ts`, `nocturneDisplayKit.ts` | Backwards/floating atrium displays (`cn-arrival-atrium`, `ac-entrance`) & floating nameplate | Oriented displays toward interior camera with grounded pedestals, bronze base plates, rear backing panel, and flush bronze nameplate strip. |

- **Regression Test:** `src/lib/phase4BuildingAudit.test.ts` (**9/9 passing**).
- **Asset Validator:** `npx tsx scripts/validate-world-assets.mjs` (local-only, zero orphans, zero external URLs).

---

## Phase 5 — Professional World Art Direction & Material Unification (Fixed Here)

| ID | Severity | Affected Files | Confirmed Root Cause | Fix Applied |
| --- | --- | --- | --- | --- |
| P1-ART-1 | P1 | `src/components/world/hoverVehicleMesh.ts` | `canopyMat` (`roughness: 0.18, metalness: 0.72`) and `thrusterMat` (`emissiveIntensity: 0.85`) were still `MeshStandardMaterial`; toon ramp used `[112, 162, 214, 255]` instead of `NOCTURNE_LIGHTING_PRESETS.day.toonRampStops`; accents used vivid cyan/pink (`0x38d2e2`, `0x62eeff`, `0xff4966`, `0x5be9ff`). | Converted `canopyMat` & `thrusterMat` to 4-band `MeshToonMaterial`, bound `NOCTURNE_LIGHTING_PRESETS.day.toonRampStops` (`[96, 152, 212, 255]`), restrained accents to mineral-gouache tones (`0x1d7887`, `0x5ad0de`, `0x7ec8d4`, `0xb0485c`, `0xf4eee0`). |
| P1-ART-2 | P1 | `src/components/world/localPlayerCharacterMesh.ts` | `visorMat` was still `MeshStandardMaterial`; toon ramp used `[112, 162, 214, 255]`. | Converted `visorMat` (interface + constructor) to 4-band `MeshToonMaterial` (`gradientMap: toonRamp`), bound `NOCTURNE_LIGHTING_PRESETS.day.toonRampStops`. |
| P1-ART-3 | P1 | `src/components/world/nocturneMaterials.ts` | `createToonGradient()` omitted `tex.colorSpace = THREE.NoColorSpace`; `applyTimeOfDay(mode)` never updated `toonGradient` stops when switching `day ↔ evening ↔ night`. | Set `tex.colorSpace = THREE.NoColorSpace`; mutated `toonGradient.image.data` in-place + `toonGradient.needsUpdate = true` inside `applyTimeOfDay()`. |
| P1-ART-4 | P1 | `src/components/world/nocturneArchitectureBuilder.ts`, `src/components/world/nocturneMasterplanBuilder.ts` | Entrance `signMat` had `emissiveIntensity: 0.22` (budget `0.14`); interior `occMat` defaulted to `0.58` and `nocturneMasterplanBuilder.ts:1648` drove it to `1.1` near districts (**4.4×** `lantern-glow` daylight budget `0.25`!). | Lowered `signMat` to `0.14`, `occMat` default to `0.2`, and derived occupancy target from `mats.lightPrimaryWarm.emissiveIntensity` (`0.21` day / `0.714` evening / `0.95` night near; `0.11` / `0.37` / `0.51` far). |
| P1-ART-5 | P1 | `src/components/world/hoverVehicleMesh.ts` | Live Chromium screenshot (`03-night-vehicle.png`) caught extruded `vehicle-main-hull` (`minZ: -1.609`) extending past rear thrusters (`-1.36`), glowing cores (`-1.382`), and brake lightbar (`-1.32`), occluding both inner thruster rings and the tailbar. `lowerKeel` also protruded aft. | Trimmed rear `chassisProfile` points (`-1.46 → -1.18`), shifted `hull.position.z` (`0.14 → 0.30` so `minZ: -1.304, maxZ: 1.904`), tucked `lowerKeel` forward (`minZ: -1.135`), and calibrated `trailMat` to mineral-teal `0x5ad0de`. |
| P1-ART-6 | P1 | `src/index.css` | 5 dark-mode `--district-*` tokens had drifted slightly from `DISTRICT_ART_DIRECTION` (`tasks`, `commons`, `frontier`, `exchange`, `academy`). | Synchronized all 9 light & dark `--district-*` tokens verbatim (`src/lib/phase5ArtDirectionAudit.test.ts`). |
| P2-PERF-1 | P2 | `HiringHallPanel.tsx:441`, `CommunityTheatrePanel.tsx:204`, `SquadStationPanel.tsx:369` | Residual `bg-black/20 backdrop-blur-[1px]` scrims over WebGL canvas. | Replaced with crisp `bg-black/30` (zero `backdrop-blur` remains in `src/components/world/*.tsx`). |

- **Confirmed Clean (No Action Needed):**
  - `worldLighting.ts`, `illustratedMaterials.ts`, `nocturneArchitectureKit.ts`, `nocturneTransitBuilder.ts`, `spatialTaskBuilders.ts`, and `remoteAvatarsLayer.ts` contain zero `MeshStandardMaterial` instantiations.
  - Legacy `createWorldPalette()` (`worldMaterials.ts:974`) and `nocturneMegastructures.ts` (`40.9 KB`) have **0 callers** anywhere in `src/`.
- **Regression Test:** `src/lib/phase5ArtDirectionAudit.test.ts` (**7/7 passing**, including live `Box3` hull/thruster clearance and `DISTRICT_ART_DIRECTION` CSS token parity).

---

## Remaining Open Items (Honest Tracking)

| ID | Severity | Area | Status / Next Step |
| --- | --- | --- | --- |
| P1-UX-1 | P1 | Start screen vs direct World entry (`LandingPage.tsx`, `SpatialWorldCanvas.tsx`) | Audit hero framing & CTA parity across fresh `/`, `Walk streets`, and returning from workrooms. |
| P2-CAM-1 | P2 | `splitDesktop ↔ plaza ↔ interior` camera blend curves | Smooth non-snap lerp transitions when toggling rapidly; verify zero yaw/FOV jumps. |
| P2-MOB-1 | P2 | Mobile `lite-2d` feature parity (`SpatialLiteWorldMap.tsx`) | Confirm reload persistence & district room switching parity alongside desktop 3D. |
| P3-CLN-1 | P3 | Dead legacy code (`nocturneMegastructures.ts`, `createWorldPalette()` in `worldMaterials.ts`) | Safe to archive/remove in a dedicated cleanup pass once confirmed unneeded for historical reference. |
| P3-OBS-1 | P3 | Dev-only asset/memory benchmark surface | Keep `worldAssetPipeline.ts` metrics strictly out of user-facing chrome. |

---

## 12-Area Failure Checklist Coverage

| # | Area | Status | Notes |
| --- | --- | --- | --- |
| 1 | Vehicle not appearing correctly | **Fixed & Verified** | P0-1 + P1-ART-1 + P1-ART-5 (unoccluded rear thrusters/cores/lightbar, 4-band toon, mineral accents) |
| 2 | Character failing to appear | **Fixed & Verified** | P0-2 seamless `0.5` handoff + live `camDistM` + P1-ART-2 toon visor |
| 3 | Dash not reliably working | **Fixed & Verified** | P0-4 choreography interruption + physics-confirmed audio |
| 4 | Movement feeling too slow | **Verified Fixed** | `walk: 3.0, run: 5.5, sprint: 8.0, burst: 10.5 m/s` |
| 5 | Buildings / older assets inconsistent | **Fixed & Verified** | Phase 4 structural/bridge/display fixes + Phase 5 emissive/toon unification |
| 6 | Cluttered / unfinished HUD | **Improved** | All `backdrop-blur` removed across World panels; all 9 light/dark CSS district tokens synced |
| 7 | Keyboard shortcuts interfering | **Fixed & Verified** | `Ctrl+V/Q/E/Space` guarded; sprint mapped to `ShiftLeft`/`ShiftRight` |
| 8 | Inconsistent start screen | **P1 Open** | Framing/CTA parity pass queued (`P1-UX-1`) |
| 9 | Jerky camera / character / transitions | **Partial / P2 Open** | `0.5` handoff & live distance fixed; transition curves tracked as `P2-CAM-1` |
| 10 | Navigation / portal / return / reload | **Verified Partial** | Direct URL (`/world?district=commons`) & browser back (`/`) verified cleanly in Playwright |
| 11 | Mobile vs desktop differences | **Verified** | All 5 viewports verified 0px horizontal overflow (`full-3d` desktop, `lite-2d` mobile) |
| 12 | Loading / rendering / disposal spikes | **Improved** | Removed all WebGL `backdrop-blur`, disposed toon ramps, balanced ink budgets |

---

## 5-Viewport & 15-Scenario Verification Matrix

### Viewports (Headless Chromium via `playwright-cli`)
| Viewport | Mode | Horizontal Overflow | Console Errors | Status |
| --- | --- | --- | --- | --- |
| `1920×1080` | `full-3d` (`2` canvases) | `0px` (`sw=1920`) | `0` errors / `0` warnings | **PASS** |
| `1440×900` | `full-3d` (`2` canvases) | `0px` (`sw=1440`) | `0` errors / `0` warnings | **PASS** |
| `1280×720` | `full-3d` (`2` canvases) | `0px` (`sw=1280`) | `0` errors / `0` warnings | **PASS** |
| `390×844` | `lite-2d` (`0` canvases) | `0px` (`sw=390`) | `0` errors / `0` warnings | **PASS** |
| `360×800` | `lite-2d` (`0` canvases) | `0px` (`sw=360`) | `0` errors / `0` warnings | **PASS** |

### Scenarios
| # | Scenario | Status | Evidence / Honesty Note |
| --- | --- | --- | --- |
| 1 | Fresh application load (`/`) | **PASS** | Verified in headless Chromium (`0` console errors/warnings) |
| 2 | Direct URL load into a district | **PASS** | Verified `/world?district=commons` (`w=1440, sw=1440`) |
| 3 | Entering and leaving every district | **Phase 4 Verified** | All 9 districts inspected visually prior turn; Central Nexus re-captured this turn |
| 4 | First-person & third-person camera modes | **PASS** | Live toggle menu verified (`Walk streets` spawns third-person; `First-person` switch active) |
| 5 | Walking, running, sprinting, jumping, dashing | **Unit + Code Verified** | `Shift` sprint, `Q` dash, `Space` jump (`nocturnePhysics.ts`, `phase0WorldFixes.test.ts`) |
| 6 | Transform into vehicle & return | **PASS** | `Hover vehicle` transform verified visually & in `phase0WorldFixes` / `phase3VehicleSystem` / `phase5ArtDirectionAudit` |
| 7 | Enter/exit workspaces & back/forward navigation | **PASS** | Browser back (`/` after `/world?district=commons`) verified cleanly; auth-gated mutations excluded |
| 8 | Day / evening / night lighting switches | **PASS** | `Twilight Ink` switched visually in Chromium; `applyTimeOfDay()` syncs toon ramp stops + emissive budgets |
| 9 | Reduced-motion / ambient-off transformation | **Unit Verified** | P0-6 keeps `activeMotion` alive during transitions, jump, dash, coasting |
| 10 | Modal panels (`HiringHall`, `SquadStation`, `CommunityTheatre`) | **Code Verified** | Scrims updated to `bg-black/30` (zero `backdrop-blur`) |
| 11 | Local-only assets & zero external URLs | **PASS** | `npx tsx scripts/validate-world-assets.mjs` (`17` assets, `16` local files, `0` orphans, `0` external URLs) |
| 12 | Mobile `390×844` & `360×800` lightweight map | **PASS** | Verified visually (`04-mobile-390.png`) + `0px` overflow |
| 13 | Rapid Ctrl shortcut safety (`Ctrl+V/Q/E/Space`) | **Unit Verified** | `phase0WorldFixes.test.ts` |
| 14 | WebGL `nocturneMaterials` toon ramp `NoColorSpace` | **Unit Verified** | `phase5ArtDirectionAudit.test.ts` |
| 15 | CI lockfile & D1 migration rehearsal | **PASS** | `bun install --frozen-lockfile --dry-run` (exit 0) + `bun run db:rehearse` (exit 0); remote GH Actions inaccessible (no `.git`) |

---

## Implementation Order Going Forward

1. **Phase 0 (Done):** P0 blockers, hover vehicle mechanics, handoff, shortcuts, choreography dash/jump, `activeMotion`, WebGL blur removal.
2. **Phase 4 (Done):** Building standard, bridge ramps, railings, vault canopies, textured lawns, atrium displays, signage.
3. **Phase 5 (Done here):** Unified 4-band toon materials across vehicle/character/architecture, live time-of-day toon ramp sync, daylight emissive budgets, mineral-gouache accents, zero panel `backdrop-blur`, regression test suite.
4. **Next — Phase 6 (Optional Polish):** `P1-UX-1` start-screen framing/CTA parity, `P2-CAM-1` transition curve tuning, `P3-CLN-1` remove unreferenced `nocturneMegastructures.ts` & `createWorldPalette()`.
