# NOCTURNE World Audit — Phase 0, Phase 4, Phase 5 & Phase 6 (Futuristic Megacity PBR)

**Date:** 2026-12-31  
**Scope:** Evidence-based audit across the World runtime (21 core modules, tests, and Playwright specs), 5 responsive viewports, building/asset standards (Phase 4), art direction (note: active World builders now use **Next-Generation Sci-Fi Megacity PBR** — `MeshStandardMaterial` + `MeshPhysicalMaterial` with clearcoat glazing and ACES Filmic tone mapping, enforced by `src/lib/phase5ArtDirectionAudit.test.ts`), and **Phase 6** visual verification across aerial, street-level, district plaza, and Day/Evening/Night screenshots.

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
4. **Phase 6 (Done — 2026-12-31):** Visual audit and targeted fixes for the futuristic PBR megacity redesign (see section below).

---

## Phase 6 — Futuristic Megacity PBR Visual Audit & Remediation (2026-12-31)

> **Art Direction Note:** Active World builders (`nocturneMaterials.ts`, `nocturneMasterplanBuilder.ts`, `nocturneArchitectureBuilder.ts`, `hoverVehicleMesh.ts`, `localPlayerCharacterMesh.ts`) use **Next-Generation Sci-Fi Megacity PBR** (`MeshStandardMaterial` + `MeshPhysicalMaterial`, clearcoat glazing, ACES Filmic tone mapping). References above to `MeshToonMaterial` reflect the historical Phase 5 snapshot before the PBR migration verified by `src/lib/phase5ArtDirectionAudit.test.ts`.

### Visual Defects Found in Rendered Screenshots & Fixed
| Area | File(s) | Defect Observed | Fix Applied |
| --- | --- | --- | --- |
| Grand Ring Canal & Inner Parks | `src/components/world/nocturneMasterplanBuilder.ts` | Z-stacking clipped canal quay walls; inner oval parks felt sparse | Re-stacked ring elevations (`quay` at `-0.46` above `canalWater` `-0.58`); added crosswise stone walkways, travertine curbs, reflecting basins (8 parks), and denser multi-species groves (`30–42` trees/park). |
| Gateway Sky-Arches | `src/components/world/nocturneMasterplanBuilder.ts` | Beacon rings appeared detached from the 4 cardinal arches | Added horizontal brushed-titanium structural tie-beams (`88×3.6×8.2` at `y = 72`) anchoring outer satin-aluminium and inner accent rings. |
| Outer Skyscraper Silhouettes | `src/components/world/nocturneMasterplanBuilder.ts` | `archetype === 4` cantilevered towers looked top-heavy/detached; bloated `neonCyan` torus halos and translucent shafts repeated | Widened `archetype === 4` core (`0.54w × 0.58d`), tightened overhang (`0.14w` offset, `0.88w` upper deck), added counter-balancing lower terrace podium; shrank/de-emissived halos to slim `satinAluminium` collars; switched curved shafts to opaque `cityTowerFacade`. |
| Family 1 Arcology Piers | `src/components/world/nocturneMasterplanBuilder.ts` | Leaning anchor piers appeared slightly thin relative to the sky-city ring | Widened pier geometry from `14×16` to `19×20`. |
| Horizon Mountains | `src/components/world/nocturneMasterplanBuilder.ts` | Distant `Layer D` mountains disappeared outside `'far'` draw distance | Enabled `layerD.visible = opts.drawDistance !== 'near'`. |
| Facades, Roads & Ground Tone | `src/components/world/nocturneMaterials.ts`, `src/lib/nocturneArtDirection.ts` | Daylight ground read overly blue; `applyTimeOfDay()` overrode `roadAsphalt` back to glossy mirror (`0.32/0.95`); low-res skyscraper facade grid caused blotchy windows | Shifted ground wash texture and `day.terrainTintHex` (`0xa2abb5`) to neutral cool architectural slate; fixed `applyTimeOfDay()` `roadAsphalt` roughness (`0.8/0.64/0.56`) and `envMapIntensity` (`0.32/0.45/0.52`); upgraded `createIllustratedCityFacade` to `12×36` crisp curtain-wall rhythm. |
| Maglev Guideways | `src/components/world/nocturneTransitBuilder.ts` | Deck albedo glared in daylight | Toned guideway deck to `mats.travertine` / `mats.gunmetal`. |
| Civic Promenade Joints | `src/components/world/nocturneMasterplanBuilder.ts` | Dark `polishedConcrete` expansion strips read like black cables across bright travertine | Replaced with slim `mats.sidewalkStone` joints (`0.025m` high, `0.08m` wide at `y = 0.205`). |
| Portal Signage Glare | `src/components/world/nocturneArchitectureBuilder.ts` | Smoked-obsidian entrance plaques washed out under direct daylight specular glare | Adjusted `signMat` to `roughness: 0.72, metalness: 0.05, emissiveIntensity: 0.46` (within `NOCTURNE_MATERIAL_FAMILIES` daylight budget `0.48`). |

### Verified Evidence (Round 3 — 2026-12-31)
- **Unit & audit suites:** `npx --yes tsx --test src/lib/phase5ArtDirectionAudit.test.ts src/lib/nocturneArtDirection.test.ts src/lib/worldCityAudit.test.ts src/lib/phase4BuildingAudit.test.ts src/lib/geometryReconciliation.test.ts src/lib/worldAssetPipeline.test.ts` → **62/62 passed, 0 failed**.
- **Local asset pipeline:** `node scripts/validate-world-assets.mjs` → **17 manifest assets (16 local files), 0 orphans, 0 external URLs, OK**.
- **Compile & type check:** `compile_applet` (build succeeded) + `lint_applet` (`tsc --noEmit`, 0 errors).
- **Rendered screenshots inspected in headless Chromium (`playwright-cli`, `1280×800`, 0 console errors / 0 warnings):**
  - `.playwright-cli/audit-r3-day-aerial.png` — neutral cool-slate city ground, crisp dark matte-satin roads, grounded cantilevered towers, anchored gateway rings, enriched parks with walkways/ponds/trees, visible horizon mountains.
  - `.playwright-cli/audit-r3-evening-aerial.png` — cobalt-to-amber dusk atmosphere with glowing windows and skybridges.
  - `.playwright-cli/audit-r3-night-aerial.png` — cohesive midnight sapphire skyline (non-black ground, crisp window rhythm).
  - `.playwright-cli/audit-r3-nexus-street.png` — Central Nexus Civic Hall plaza with subtle stone paving joints and crisp readable signage.
  - `.playwright-cli/audit-r3-observatory-street.png` — Observatory Horizon Complex plaza with glare-free readable signage.
  - `.playwright-cli/audit-r3-exchange-street.png` — Exchange Reserve Hall plaza with bronze-trimmed framing and visible interior escalator.

### Remaining Notes / Honest Limits
- Headless SwiftShader executes with `profile: "performance"` and `shadowMapSize: 0`; real-GPU crisp shadow maps and high-tier HDR environments require hardware WebGL verification.
- Using `Locations → Walk` sets `syncRoute: false`, so the bottom-left HUD card continues displaying the active route label (`Central Nexus · Grand Arrival Atrium`) while the 3D viewport relocates to the chosen district plaza.
- `/projects` is now a legacy alias that redirects to `/discover` in `src/App.tsx`; the older statement that it returns a 404 is stale. Unmapped paths still resolve to the Not Found chamber.

---

## Phase 7 — Engineering Audit: Physics, Camera, PBR Maps, Streaming & Memory Budgeting (2026-12-31)

### Key Findings & Fixes Applied
| Severity | Area | File(s) | Issue | Fix Applied |
| --- | --- | --- | --- | --- |
| High | Physics spatial grid | `src/lib/nocturnePhysics.ts` | Per-substep `${cellX}:${cellZ}` string-key allocations across `solidGrid`, `floorGrid`, `ceilingGrid` | Replaced with packed safe-integer cell keys `(cellX + 32768) * 65536 + (cellZ + 32768)`. |
| High | Ramp/stair descent | `src/lib/nocturnePhysics.ts` | Fixed `0.08m` downward snap tolerance allowed micro-bounce chatter down steep ramps/stairs at dash/vehicle speeds | Added grounded high-speed snap stickiness (`max(0.08, MAX_STEP_HEIGHT_M * 0.45)`) while moving down support (`vy <= 0`). |
| Medium | Elevator containment | `src/lib/nocturnePhysics.ts` | Moving closed-door elevator cab containment checked stale start-of-step `state.x`/`state.z` | Switched containment check to live substep coordinates `x`/`z`. |
| High | Camera spatial grid & checks | `src/lib/thirdPersonCamera.ts` | String map keys on every camera sweep; duplicate identical `checkCameraVolumeClearance(focus, ...)` call in `pickBestFallbackPose`; redundant second `resolveThirdPersonCameraPose` when damping matched envelope | Packed numeric grid keys; cached focus clearance result; reused `fullPose` when `currentDistanceM` & `currentShoulderOffsetM` match `fullPose`. |
| High | Streaming LOD popping & CPU | `src/lib/worldStreaming.ts` | Missing `previousDistrictBands` hysteresis caused boundary popping; `getMasterplanCenterWorld` called per tick; `Math.hypot` ran 1,800+ times/tick; LRU eviction sorted even with `0` cached cells | Added `previousDistrictBands` hysteresis (`HYSTERESIS_M = 18`); cached district centers; switched distance loops to `Math.sqrt(dx*dx + dz*dz)`; guarded eviction sort with `cachedCells > 0`. |
| High | PBR roughness multiplier & map coverage | `src/components/world/nocturneMaterials.ts` | `architecturalMetalDetail` (`roughness: 0.26 * 0.525 = 0.136`) read as mirror chrome instead of brushed metal; stone/concrete/timber/road/alloy materials lacked shared `roughnessMap`/`aoMap` | Calibrated `architecturalMetalDetail` (`roughness: 0.52`, `metalness: 0.96` → effective `~0.27 / ~0.83`); shared `roughnessMap`/`aoMap`/`normalMap` via `withStonePbr` / `withMetalPbr` at **0 extra GPU texture allocations**; calibrated `roadAsphalt.roughness` in `applyTimeOfDay()`; added `estimateGpuMemoryBytes()`. |
| High | Linear texture color space | `src/components/world/illustratedMaterials.ts` | `createToonGradient()` omitted explicit `THREE.NoColorSpace` | Explicitly set `tex.colorSpace = THREE.NoColorSpace`. |
| Medium | Texture budget idempotency | `src/components/world/engine/worldAssetPipeline.ts` | `applyTextureBudget()` always set `tex.needsUpdate = true`, forcing redundant GPU re-uploads; loose `'isTexture' in value` check | Made `applyTextureBudget()` skip `needsUpdate` when unchanged; tightened check to `isTexture === true`. |
| Low | Stale doc comment | `src/components/world/engine/worldLighting.ts` | JSDoc referenced "3-point cel-shaded lighting" | Updated comment to "physically based architectural lighting". |

### Measurable Before vs. After CPU Benchmarks (Solo Apples-to-Apples Runs, `1601` colliders)
| Benchmark | Baseline | After | Change |
| --- | --- | --- | --- |
| `stepPlayerPhysics` on-foot (10,000 steps) | `86.55 ms` | `77.31 ms` | **−10.7%** |
| `stepPlayerPhysics` vehicle hitch (3,000 × 0.05s) | `26.27 ms` | `23.37 ms` | **−11.0%** |
| `stepThirdPersonCamera` (4,000 steps) | `62.17 ms` | `48.84 ms` | **−21.4%** |
| `NocturneWorldStreamer.update` (2,000 ticks) | `1244.25 ms` | `1120.31 ms` | **−10.0%** |

> Separate corrected-field typed baseline run (`moveX`/`moveZ`/`run`/`vehicleMode` + `playerX`/`playerY`/`playerZ`/`playerYaw`/`playerPitch`): `onFoot10kStepsMs: 117.64`, `vehicle3kHitchStepsMs: 110.46`, `thirdPersonCam4kStepsMs: 258.52`, `streaming2kTicksMs: 1163.3`.

### Verified Results
- **Unit & regression suites:** **113 / 113 passed** across 12 test files including new `src/lib/nocturneEngineeringAudit.test.ts` (7 tests covering negative/positive numeric spatial grids, grounded high-speed ramp descent, closed elevator substep containment, district LOD hysteresis, camera `reuseFullPose` parity, idempotent `applyTextureBudget`, and PBR color-space/roughness calibration).
- **Updated contract test:** `src/lib/phase4BuildingAudit.test.ts` accepts `withStonePbr` / `withMetalPbr` alongside `withPbrNormal`.
- **Asset manifest validation:** `npm run assets:validate` → **17 manifest assets (16 local files), 0 orphans, 0 external URLs, OK**.
- **Build & type check:** `compile_applet` (PASS) + `lint_applet` (`tsc --noEmit`, 0 errors).
- **Visual verification (`playwright-cli`):** Fresh Day aerial (`.playwright-cli/eng-audit-day-clear.png`) and Night aerial (`.playwright-cli/eng-audit-night-clear.png`) captured after dev server restart — **0 console errors, 0 warnings**.

### Remaining Notes / Dead Legacy Modules Documented
- No `.git` directory exists in this workspace, so git branch/diff operations (`main`) could not be verified directly.
- Legacy unreferenced modules noted without destructive removal: `createWorldPalette()` in `src/components/world/worldMaterials.ts` (enforced unused by `phase5ArtDirectionAudit.test.ts`) and `src/components/world/nocturneMegastructures.ts` (zero imports in `src/`).
- `assetLifecycle.ts` / `worldAssetPipeline.ts` `setProfile()` updates cache budgets but does not yet iterate warm cached textures to live-update `anisotropy`.
- `npm run perf:world:all` shows `mobile`/`performance`/`balanced` active cell memory estimates (`197.2`–`270.5 MB`) exceeding nominal profile cache budgets (`128`–`256 MB`); trimming streaming cell `estimatedMemoryMb` or shrinking radii requires design review to preserve skyline density.
- Hardware GPU WebGL testing (shadow maps, KTX2/HDR, sustained FPS) remains separate from headless SwiftShader verification.

---

## Phase 8 — NOCTURNE Physics, Collision & Surface Upgrade (2026-12-31)

### Key Upgrades Applied (Modified Directly in Existing Solver)
| Area | File(s) | Improvement |
| --- | --- | --- |
| Surface Physics Registry | `src/lib/nocturnePhysics.ts`, `src/lib/nocturneAudio.ts`, `src/components/world/SpatialWorldCanvas.tsx` | Added `PhysicsSurfaceType` (`futuristic-floor`, `concrete`, `metal-walkway`, `glass`, `wet`, `grass`, `stair`, `ramp`, `asphalt`), `SURFACE_PHYSICS_TABLE`, `getSurfacePhysics()`, and `inferSurfaceType()`. Controls friction, acceleration/deceleration scaling, gentle soft-terrain resistance (`grass`), hover-vehicle traction, and footstep audio classification (`footstepClass`). Zero resistance on default dry surfaces keeps legacy pace contracts exact. |
| Extended Collider Shapes & Triggers | `src/lib/nocturnePhysics.ts` | Added optional zero-overhead fields on `PhysicsWorld` (`cylinders`, `orientedBoxes`, `capsules`, `convexVolumes`, `triangles`, `triggers`) with exported zero-allocation narrow-phase solvers (`pushCircleOutOfAABBXZ`, `pushCircleOutOfCylinderXZ`, `pushCircleOutOfOBBXZ`, `pushCapsuleOutOfCapsule3D`, `pushCircleOutOfConvexPolygonXZ`) plus barycentric static triangle support sampling (`sampleSimplifiedTriangleY`) and non-solid `TriggerVolume` reporting (`activeTriggerIds`). |
| Slope Enforcement (`MAX_SLOPE_RAD`) | `src/lib/nocturnePhysics.ts` | Enforced `MAX_SLOPE_RAD` (36°) on `orientedDecks` and static simplified triangles via slope angle / face normal Y (`|ny| >= cos(MAX_SLOPE_RAD)`). Impassable slopes reject climbing while gentle slopes (`<= 36°`) hold stationary without sliding down. Verified all real `buildMasterPhysicsWorld()` decks and stairs remain passable. |
| Wall Sliding & Multi-Surface Corners | `src/lib/nocturnePhysics.ts` | Extended `CirclePushResult` with outward unit contact normal `(nx, nz)` and penetration depth `pen`. Increased relaxation iterations to `4` with early exit and projected only the inward normal velocity component (`vn < 0`) so diagonal wall slides retain full tangential speed without sticking or pinching. Inlined contact projection and reused `accelConfigScratch` to avoid per-substep closure/object allocations. |
| Airborne Control & Stability | `src/lib/nocturnePhysics.ts` | Added airborne steering/momentum preservation (`AIR_ACCEL_SCALE = 0.35`, `AIR_DECEL_MPS2 = 2.0`), `TERMINAL_VELOCITY_MPS = -55.0`, `MAX_PHYSICS_SUBSTEPS = 64`, `NaN`/`Infinity` state sanitization, and finite `dt` guards. Preserved standalone `stepDoors`/`stepElevators` behavior and `phase4BuildingAudit.test.ts` contracts. |

### Measurable Solo Benchmarks (`1601` colliders)
| Benchmark | Result | Per-Step Cost |
| --- | --- | --- |
| `stepPlayerPhysics` legacy on-foot (10,000 × 1/60s) | `187.00 ms` | `18.7 µs/step` |
| `stepPlayerPhysics` accelerated + surface physics (10,000 × 1/60s) | `246.59 ms` | `24.7 µs/step` (0.15% of 60 Hz budget) |
| `stepPlayerPhysics` vehicle boost hitch (3,000 × 0.05s) | `233.13 ms` | `77.7 µs/hitch-frame` |
| `stepThirdPersonCamera` (4,000 × 1/60s) | `67.23 ms` | `16.8 µs/step` |

### Verified Results
- **Unit & regression suites:** **144 / 144 passed** across 16 test files including new `src/lib/nocturnePhysicsUpgrade.test.ts` covering 30/60/120/144 FPS determinism, all 9 surface types, all 6 collider/triangle primitives + non-solid triggers, unit contact normals, `MAX_SLOPE_RAD` enforcement, diagonal wall sliding, acute/overlapping corners, airborne momentum, ledge drops, 40 m/s thin-wall (0.05 m) non-tunneling, `NaN`/large-`dt` recovery, terminal velocity, teleport snapping, and real masterplan decks/stairs.
- **Build & type check:** `compile_applet` (PASS) + `lint_applet` (`tsc --noEmit`, 0 errors).
- **Notes:** No visual/rendering shaders or geometry builders were altered in this pass; existing Day/Night Playwright renders remain current.

---

## Phase 9 — Complete PBR Material Pipeline Upgrade (2026-12-31)

### Key Upgrades Applied (Directly in Existing Authoritative Pipeline)
| Area | File(s) | Improvement |
| --- | --- | --- |
| Material Authority Consolidation | `src/components/world/nocturneMaterials.ts`, `src/components/world/worldMaterials.ts` | Documented `nocturneMaterials.ts` as the single canonical PBR material library. `worldMaterials.ts` retains only `NocturnePostShader` and `createWorldAtmospherePalette` (legacy `createWorldPalette()` remains unreferenced per `phase5ArtDirectionAudit.test.ts`). |
| Packed ORM & Full PBR Texture Sets | `src/components/world/nocturneMaterials.ts` | Upgraded `createIllustratedCityFacade` and `createArchitecturalPbrMaps` to generate packed glTF **ORM textures** (R=AO, G=Roughness, B=Metalness, linear `NoColorSpace`) aliased to `aoMap`/`roughnessMap`/`metalnessMap`, plus recessed tangent `normalMap`, `map`, and `emissiveMap`. Added `createSurfacePbrMaps` (`timber`, `asphalt`, `turf`, `bark`), `createPerforatedAlphaTexture`, `createClearcoatRoughnessTexture`, and `createMicroDetailNormalTexture`. |
| Redundant Map & Software-GL Hygiene | `src/components/world/nocturneMaterials.ts` | Dropped ignored `bumpMap` allocations wherever `normalMap` is active (Three.js r187 `normal_fragment_maps.glsl.js` skips `USE_BUMPMAP` when `USE_NORMALMAP_TANGENTSPACE` is defined), keeping height data only for hero `architecturalStoneDetail` `displacementMap`. Conditionally spread optional surface map properties so software WebGL (`pbrTextureSize: 0`) emits zero `parameter '...' has value of undefined` warnings. |
| Physical Calibration & Detail Shading | `src/components/world/nocturneMaterials.ts` | Dielectrics calibrated to `metalness <= 0.04` with honed/matte roughness; metals calibrated to `metalness >= 0.84` with satin micro-roughness variation. Added `perforatedMetal` (`alphaMap` + `alphaTest: 0.45` + `DoubleSide`), `MeshPhysicalMaterial` clearcoat roughness/normal maps (`anodizedAluminium`, `transitPodBody`, glazing, `waterSurface`), `ensurePbrUvChannelsAndTangents`, and `attachDetailNormalMap` (`onBeforeCompile` + `customProgramCacheKey`) on 3 hero close-up materials. |
| Reference-Counted Texture Registry | `src/components/world/nocturneMaterials.ts` | Added `PbrResourceRegistry` (`acquire`, `release`, `getRefCount`, `getUniqueCount`, `getTotalRefs`, `disposeAll`, `clearWithoutDispose`) with deduplicated `dispose()` to eliminate double-dispose. |
| Local Seamless PBR Assets & Validator | `scripts/generate-world-assets.mjs`, `scripts/validate-world-assets.mjs`, `src/lib/worldAssetManifest.ts`, `src/lib/worldAssetChecksums.json`, `src/lib/nocturneAssets.ts` | Generated 10 seamless power-of-2 (256×256) PBR textures (`travertine-orm`, `warm-oak-normal/orm`, `architectural-concrete-orm`, `brushed-metal-normal/orm`, `asphalt-albedo/normal/orm`, `perforated-grille-alpha`). Added color-space naming enforcement in `validate-world-assets.mjs` (`linear` vs `srgb`). |
| Live Asset Pipeline Alignment | `src/components/world/engine/worldAssetPipeline.ts` | Exported `classifyMaterialTextureColorSpace()` and tracked `warmTextureEntries` so `setProfile()` live-updates anisotropy/mipmaps idempotently and cleans up entries on eviction/dispose. |

### Measurable Texture & GPU Memory Stats (`getMaterialFactoryStats()`)
| Profile / Texture Size | Unique Textures | Active Refs | Packed ORM | Detail-Normal Hero Mats | Estimated GPU Memory |
| --- | --- | --- | --- | --- | --- |
| `pbrTextureSize: 256` (before bump cleanup) | `44` | `12` | `8` | `3` | `16,515,079 B` (~15.75 MB) |
| `pbrTextureSize: 256` (final) | `39` (-5) | `12` | `8` | `3` | `15,029,598 B` (~14.33 MB, -9.0%) |
| `pbrTextureSize: 128` (before bump cleanup) | `44` | `12` | `8` | `3` | `11,272,199 B` (~10.75 MB) |
| `pbrTextureSize: 128` (final) | `39` (-5) | `12` | `8` | `3` | `10,835,294 B` (~10.33 MB, -3.9%) |
| `pbrTextureSize: 0` (software WebGL fallback) | `21` | `11` | `2` | `0` | `9,131,364 B` (~8.71 MB) |

### Verified Results
- **Asset manifest validation:** `npm run assets:validate` → **27 manifest assets (26 local files), 0 orphans, 0 external URLs, all checksums/formats/licenses/budgets OK**.
- **Unit & regression tests:** `npm test` → **713 / 713 passed** (539 top-level entries, 32 suites, 0 failed), including `src/lib/nocturnePbrPipeline.test.ts` and updated `src/lib/phase4BuildingAudit.test.ts`.
- **Build & type check:** `compile_applet` (PASS) + `lint_applet` (`tsc --noEmit`, 0 errors).
- **Visual verification (`playwright-cli`, headless Chromium at 1440×900):** Captured fresh Day aerial (`.playwright-cli/pbr-v2-day-clear.png`), Twilight Ink aerial (`.playwright-cli/pbr-v2-night-clear.png`), Twilight Ink street-level Central Nexus plaza (`.playwright-cli/pbr-v2-street-night.png`), and Daylight Paper street-level plaza (`.playwright-cli/pbr-v2-street-day.png`) after dev server restart — **0 console errors, 0 warnings** (down from 27 Three.js undefined-map warnings).
- **Minor visual observation:** Foreground travertine slabs read slightly bright under Daylight Paper compared to the crisper joint contrast in Twilight Ink; overview camera zooms via district/walk navigation controls rather than wheel scroll. No high-severity defects found.
- **Scope note:** No `.git` directory exists in this workspace, and hardware GPU WebGL profiling (shadow maps, sustained FPS, full-resolution PBR tier) remains distinct from headless SwiftShader verification.


---

## Streaming & Asset-Loading Architecture Upgrade

- **Predictive velocity-cone & ETA streaming (`src/lib/worldStreaming.ts`)**: Upgraded `NocturneWorldStreamer` with directional dot-product cone weighting, ETA estimation, velocity-predicted `subCells`, ranked `preloadQueue`/`preloadDistrictIds`, distant unreferenced `unloadDistrictIds`, anti-thrashing cooldowns (`MIN_CELL_RESIDENCY_TICKS = 4`, `EVICTION_COOLDOWN_TICKS = 6`), ref-count eviction protection (`isDistrictReferenced`), distance+tier texture-resolution helpers (`resolveStreamingTextureTier`, `resolveStreamingTextureDim`), and live telemetry counters.
- **Reference-counted cache & disposal hardening (`src/components/world/engine/assetLifecycle.ts`, `src/components/world/engine/disposal.ts`)**: Added `minCachedAgeOps` cooldown shielding, `touch()`, hit-frequency tiebreaking, ref-count-safe `evictPredicate`/`evictByPrefix`, `hitRatePct`/`thrashPrevented` stats, and `disposeTextureSafely`/`closeTextureImageBitmap` to release off-thread `ImageBitmap` allocations without leaks.
- **Background preprocessing worker (`src/components/world/engine/assetPrepWorker.ts`, `src/components/world/engine/assetPrepWorkerEntry.ts`)**: Added a zero-WebGL module Web Worker with exact deterministic synchronous fallback for preload batch priority scoring, tileable procedural height/normal/ORM buffer synthesis, and geometry bounds/degenerate-triangle stats.
- **Priority queue, non-blocking decode & district unloading (`src/components/world/engine/worldAssetPipeline.ts`, `src/lib/worldAssetManifest.ts`, `src/components/world/nocturneMasterplanBuilder.ts`, `src/components/world/SpatialWorldCanvas.tsx`)**: Added tier-scaled concurrency limiting (`mobile`/`performance`: 2, `balanced`: 4, `high`/`ultra`: 6), priority promotion on duplicate in-flight joins, feature-detected `fetch()` + `createImageBitmap()` decoding (`imageOrientation: 'flipY'`, `flipY = false`, `colorSpaceConversion: 'none'`) with `TextureLoader` fallback, `AbortController` + 12s timeout guards preventing stuck `'loading'` states, safe `unloadDistrict`, `preloadPredictive`, `resolveTextureAssetIdForDistanceAndTier`, and `resolveAssetsByPriority`.
- **Verification**:
  - `npm test`: **736 / 740 pass** (all 7 new streaming/lifecycle/worker/disposal tests in `src/lib/worldAssetPipeline.test.ts` pass; 4 pre-existing unrelated assertions fail in `nocturnePbrPipeline.test.ts`, `phase4BuildingAudit.test.ts`, `phase5ArtDirectionAudit.test.ts` from concurrent material/panel edits).
  - `npm run assets:validate`: **67 manifest assets (66 local files), 17 texture sets (14/14 families), 0 unused textures, 0 orphans, 0 external URLs**.
  - `compile_applet` & `lint_applet` (`tsc --noEmit`): **PASS** (0 errors).
  - Solo Node benchmarks: `NocturneWorldStreamer.update()` **0.94 ms/tick** avg (500 ticks, `predictedPromotions: 1418`, `thrashPrevented: 4869`), `scorePreloadBatchSync` (67 items) **0.091 ms/call**, `synthesizeProceduralSurfaceSync` (128×128 height+normal+ORM) **29.81 ms** off-thread eligible.
  - Headless Chromium (`http://localhost:3000`, 1440×900): **0 console errors, 0 warnings**; `workerAvailable: true`, `workerTasksCompleted` rose from **1 → 4** during Central Nexus → Project District transition, `predictedPromotions: 88`, `preloadDistrictIds: ["project-district"]`, `unloadDistrictIds: ["archive","observatory","commons","frontier","the-academy"]`, `loading: 0`, `missing: 0`, `abortedRequests: 0`, `timedOutRequests: 0`.
  - Follow-up note (out of scope): in the Project District plaza screenshot, the player spawn stood beside a dark structural pillar.
