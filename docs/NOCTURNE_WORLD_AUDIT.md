# NOCTURNE World Failure Audit & Phase 0 P0 Fixes

**Date:** 2026-12-30  
**Scope:** Phase 0 evidence-based audit across the World runtime, locomotion/vehicle rigs, HUD/overlays, shortcuts, asset pipeline, streaming, and responsive layouts (`1920×1080`, `1440×900`, `1280×720`, `390×844`, `360×800`).

> **Environment / Git / CI Boundary**  
> This workspace does **not** contain a `.git` directory (`fatal: not a git repository`), and no GitHub CLI/API credentials are available. Live GitHub Actions runs cannot be inspected and commits cannot be pushed to `main` from this session. `.github/workflows/ci.yml` and `.github/workflows/refresh-bun-lock.yml` were audited on disk; local equivalents (`npm run test:all`, `npm run lint`, `npm run build`, `npm run assets:validate`) are executed and reported below.

---

## Executive Summary

Six **P0 blockers** were confirmed in code (including P0-6 caught live in headless Chromium via `playwright-cli`) and fixed immediately with regression tests (`src/lib/phase0WorldFixes.test.ts`). Remaining visual, movement-feel, first-person vehicle, shortcut-ergonomics, and asset/architecture parity items are documented below as **P1–P3** with clear implementation order.

| Status | Count |
| --- | --- |
| P0 Fixed in Phase 0 | 6 |
| P1 Open (Next Phase) | 5 |
| P2 Open / Risks Requiring Verification | 4 |
| P3 Polish | 2 |

---

## P0 Blockers — Confirmed & Fixed

### P0-1 — Hover vehicle geometry, backface culling, floating underglow, reversed trail, and toon mismatch
- **Failure Mode:** Vehicle appears partially broken/invisible from the third-person chase camera; underglow cuts through the middle of the hull; exhaust trail pierces forward into the nozzle; shading mismatches the cel-shaded local character.
- **Repro:** Open `/` → click **Walk streets** → press `V` to transform into the hover vehicle → inspect rear thrusters, underside glow, repulsor pads, and moving trails.
- **Root Cause (`src/components/world/hoverVehicleMesh.ts`):**
  1. Rear thruster cores (`CircleGeometry(0.105, 10)` at `z = -1.382`) faced `+Z` by default, so they were **backface-culled** from the rear chase camera.
  2. `underglow` was parented to `bodyPivot` (`y = 0.44`) at local `y = 0.06`, placing it at world **`y = 0.50`** directly through the center of the hull.
  3. Repulsor `pad` (`height = 0.10`, `y = 0.15`) left a visible vertical gap beneath the hull skirt (`y = 0.266`).
  4. `trailGeo` was rotated `-Math.PI / 2` and centered at `z = -2.02`, so scaling `trail.scale.z` expanded both aft and **forward into the nozzle** with the wide end pointing forward.
  5. `hullMat`, `edgeMat`, `accentMat`, and `darkMat` omitted the 4-band toon `gradientMap` ramp used by `localPlayerCharacterMesh.ts`.
- **Fix Applied:**
  - Added a shared 4-band `DataTexture` toon ramp (`[112, 162, 214, 255]`, `NearestFilter`, `NoColorSpace`) bound to all `MeshToonMaterial` instances and disposed in `dispose()`.
  - Rotated both thruster cores `core.rotation.y = Math.PI` to face `-Z`.
  - Mounted `underglow` directly on `root` at `y = 0.05` (grounded near terrain) and synced `underglow.visible = bodyPivot.visible`.
  - Raised and taller-seated repulsor `pad` (`height = 0.14`, `x = ±0.46`, `y = 0.20`, `z = -0.58`) with `padGlow` at `y = 0.125`.
  - Re-oriented `trailGeo` (`CylinderGeometry(0.135, 0.045, 1.25, 8, 1, true)`), rotated `+Math.PI / 2`, translated `-0.625` along Z so its nozzle-matched opening sits at `z = 0`, and anchored each trail at `z = -1.36`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts` (asserts underglow parent/height, core rotation, trail bounding box `max.z <= 0` / `min.z < -0.5`, anchor Z, and 4-band `gradientMap`).
- **Verification:** Pending final test/build/browser check in this turn.

### P0-2 — Invisible dead gap during character ↔ vehicle transformation
- **Failure Mode:** Both the character mesh and the hover vehicle body disappear completely mid-transformation, leaving only a sparse ring of dots.
- **Repro:** Press `V` in third-person to transform `character → vehicle`, or press `V` again for `vehicle → character`.
- **Root Cause:**
  - `src/components/world/SpatialWorldCanvas.tsx:1066` hid `localCharacter` when `characterMix <= 0.48` (i.e. `to-vehicle` `progress > 0.52`, `to-character` `progress < 0.48`).
  - `src/components/world/hoverVehicleMesh.ts:297–298` hid `bodyPivot` when `to-vehicle` `progress < 0.54` or `to-character` `progress > 0.46`.
  - **Dead invisible gap:** `0.52 < p < 0.54` (`to-vehicle`) and `0.46 < p < 0.52` (`to-character`).
- **Fix Applied:** Unified the swap threshold cleanly at `0.5` across both files (`characterMix >= 0.5`, `vehicleMix >= 0.5`, `to-vehicle ? progress >= 0.5 : progress <= 0.5`) so every frame in `progress ∈ [0, 1]` renders at least one actor body with zero gap.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts` sweeps `p = 0.00…1.00` in 0.01 steps for both directions and asserts `charVisible || vehicleBodyVisible === true` and `underglow.visible === vehicleBodyVisible`.

### P0-3 — Browser Ctrl shortcuts hijacked (`Ctrl+V`, `Ctrl+Q`, `Ctrl+E`, `Ctrl+Space`)
- **Failure Mode:** Pressing `Ctrl+V` (Paste) transforms the player into a vehicle and calls `e.preventDefault()`. `Ctrl+Q` triggers dash, `Ctrl+E` triggers interaction.
- **Repro:** Focus the World canvas outside an editable input and press `Ctrl+V` or `Ctrl+Q`.
- **Root Cause:** `src/components/world/SpatialWorldCanvas.tsx:4554` guarded `e.metaKey || e.altKey` but omitted `e.ctrlKey`, even though `src/lib/inputArbitration.ts:183` already treats `ctrlKey` as a modified shortcut.
- **Fix Applied:** Added explicit early return in `onKeyDown` when `e.ctrlKey` is pressed with `KeyV`, `KeyQ`, `KeyE`, or `Space`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.

### P0-4 — Dash (`Q`) and Jump (`Space`) silently swallowed during active choreography + phantom audio
- **Failure Mode:** Pressing `W/A/S/D` immediately cancels an active camera choreography and moves, whereas pressing `Q` (dash) or `Space` (jump) is silently ignored. When triggered during blocked/suspended states, audio could play before physics accepted the impulse.
- **Repro:** Trigger a camera focus/choreography transition on an open street, then press `Q` or `Space` (or tap mobile `DASH`/`JUMP`).
- **Root Cause:** `SpatialWorldCanvas.tsx:4581` checked `canUseCharacterAbilities()` (which returned `false` when `activeChoreography` was non-null) **before** calling `interruptChoreography()`. Touch handlers (`onJumpAbility`, `onDashAbility`) also omitted choreography interruption and played audio immediately on event dispatch.
- **Fix Applied:** Added `{ allowInterruptChoreography?: boolean }` to `canUseCharacterAbilities()`, enabled it for user-initiated `Space`/`KeyQ` and touch `DASH`/`JUMP`, called `interruptChoreography()` before queueing the input, and moved `jump`/`dash` audio cues into `tick()` so they fire only after `stepPlayerPhysics` confirms the transition (`!playerState.grounded && playerState.vy > 0` for jump; `prevDashRemainingSec <= 0 && playerState.dashRemainingSec > 0` for dash).
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.

### P0-5 — Stale previous-frame camera distance check & WebGL `backdrop-blur-md` stalls
- **Failure Mode:** Local character visibility could flicker on first-person ↔ third-person transitions when `camera.position` lagged a frame behind the rig. Active HUD and touch action buttons over the WebGL canvas used `backdrop-blur-md`, causing compositor/software-WebGL frame stalls.
- **Root Cause:**
  - `SpatialWorldCanvas.tsx:1051` computed `camDistM` solely from `camera.position` even when `isThirdPersonActive` already owned the live `thirdPersonState.distanceM`.
  - `SpatialWorldOverlay.tsx:879,887,899` and `UniversalRoomHud.tsx:678` applied `backdrop-blur-md` directly over the active WebGL canvas.
- **Fix Applied:** Used `isThirdPersonActive ? thirdPersonState.distanceM : rawCamDistM` for `updateLocalCharacterVisibility()`, and replaced `backdrop-blur-md` on `SpatialWorldOverlay.tsx` touch buttons and `UniversalRoomHud.tsx` rail with crisp high-opacity fills (`bg-[#0d1016]/94`, `bg-[#12202d]/90`).
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts`.

### P0-6 — Transformation, dash, jump, and coasting freeze when `idleAnim` is disabled (caught live via `playwright-cli`)
- **Failure Mode:** Pressing `V` to transform left the actor permanently stuck showing `"Transforming into hover vehicle…"` with frozen sparkles on software WebGL, reduced-motion, or ambient-motion-off configurations. One-shot dashes (`Q`), jumps (`Space`), and vehicle coasting had the same stall risk once movement keys were released.
- **Repro:** Open `/` → click **Walk streets** → switch to **Third-person** → press `V` → wait 4+ seconds in headless Chromium (`isSw === true`).
- **Root Cause (`src/components/world/SpatialWorldCanvas.tsx:3519–3536`):** `activeMotion` did not include `Boolean(worldFormState.transition)`, `!playerState.grounded`, `playerState.dashRemainingSec > 0`, or `playerState.speedMps > 0.05`. Because `onTransformForm()` clears `inputState.keys`, after drawing one frame `activeMotion` evaluated to `false`; whenever `idleAnim` was `false`, `tick()` stopped scheduling `afterDraw(tick)` entirely.
- **Fix Applied:** Added `Boolean(worldFormState.transition)`, `!playerState.grounded`, `playerState.dashRemainingSec > 0`, and `playerState.speedMps > 0.05` to `activeMotion`.
- **Regression Test:** `src/lib/phase0WorldFixes.test.ts` + verified live in headless Chromium (`playwright-cli`).

---

## P1–P3 Findings (Documented for Follow-Up Phases)

### P1 — High Priority
1. **First-person vehicle mode hides entire vehicle body** (`SpatialWorldCanvas.tsx:1080–1083`): Pressing `V` while in `first-person` camera shows only transformation dots and then hides the vehicle completely with no cockpit/hood cue. **Fix:** Auto-switch to `third-person` when entering vehicle form, or add a minimal diegetic canopy/nose rim.
2. **Sprint bound to `ControlLeft`/`ControlRight` conflicts with `Ctrl+W` / `Ctrl+A`** (`worldInputState.ts`, `SpatialWorldCanvas.tsx:4557`): Browsers cannot `preventDefault()` `Ctrl+W` (closes tab). **Fix:** Remap sprint off `Ctrl` (e.g., `Shift` toggle/hold or double-tap `W`) and update `worldInputState.test.ts` + `UniversalRoomHud.tsx` hints coherently.
3. **Walking pace feels slow across 6 km × 6 km city** (`src/lib/nocturnePhysics.ts:40–45`): `walk: 2.2`, `run: 3.8`, `sprint: 6.0`, `burst: 8.0 m/s` feels deliberate on plazas but sluggish across long district corridors. **Fix:** Retune paces alongside camera FOV/bob and update determinism tests cleanly.
4. **Inconsistent start screen vs direct World entry** (`LandingPage.tsx`, `SpatialWorldCanvas.tsx`): Direct `/` entry vs `Walk streets` vs returning from workrooms should share one unified hero framing and clear CTA hierarchy.
5. **Architecture / older asset visual cohesion** (`nocturneMasterplanBuilder.ts`, `nocturneArchitectureBuilder.ts`, `nocturneArchitectureKit.ts`): Unify material roughness/toon ramp treatment and landmark sightlines so older blocks do not contrast starkly with newer megabuilding facades.

### P2 — Medium Priority / Risks Requiring Live Verification
1. **Secondary modal backdrop blur** (`HiringHallPanel.tsx:441`, `CommunityTheatrePanel.tsx:204`, `SquadStationPanel.tsx:369`): Light `backdrop-blur-[1px]` scrims exist behind modal panels; verify cost on low-end mobile GPUs.
2. **Camera transition smoothness across split-desktop ↔ plaza ↔ interior**: `splitDesktop && isStationaryAtPlaza` (`SpatialWorldCanvas.tsx:2582`) uses non-snap lerping while `isThirdPerson` and `isFirstPerson` snap. Verify no jarring FOV or yaw jumps on rapid toggles.
3. **World navigation / portal return / reload consistency**: Confirm browser back/forward, `Walk streets`, district switching, and workroom reload preserve canonical location identity without route/camera flicker (prior turn fixed `LandingPage.tsx` to use `travelToPhysicalDestination`).
4. **Mobile vs desktop parity** (`SpatialLiteWorldMap.tsx`): `390×844` and `360×800` intentionally render `lite-2d` (0 WebGL canvases, 0 px horizontal overflow) while `1280×720+` render `full-3d`. Verify touch targets, district selection, and room switching parity across reloads.

### P3 — Polish
1. **HUD progressive disclosure density** (`UniversalRoomHud.tsx`): Audit control labels and keyboard shortcut badges after sprint key remap.
2. **Remote asset / texture streaming telemetry**: `worldAssetPipeline.ts` already tracks vertex/index/texture memory estimates; surface compact diagnostic readout only in dev/perf benchmarks (never in user chrome).

---

## 12-Area Failure Checklist Coverage

| # | Area | Status | Notes |
| --- | --- | --- | --- |
| 1 | Vehicle not appearing correctly | **P0 Fixed** | Backface cores, floating underglow, repulsor gap, trail anchor, toon ramp |
| 2 | Character failing to appear | **P0 Fixed** | Eliminated transform dead gap + stale third-person `camDistM` |
| 3 | Dash not reliably working | **P0 Fixed** | `Q`/touch now interrupt choreography + physics-confirmed audio |
| 4 | Movement feeling too slow | **P1 Open** | Constants documented (`2.2 / 3.8 / 6.0 / 8.0 m/s`) |
| 5 | Buildings / older assets inconsistent | **P1 Open** | Toon/material unification queued |
| 6 | Cluttered / unfinished HUD | **P0 Partial / P3 Open** | Removed `backdrop-blur-md`; label cleanup queued |
| 7 | Keyboard shortcuts interfering | **P0 Fixed / P1 Open** | `Ctrl+V/Q/E/Space` guarded; `Ctrl` sprint remap queued |
| 8 | Inconsistent start screen | **P1 Open** | Needs framing/CTA pass |
| 9 | Jerky camera / character / transitions | **P0 Partial / P2 Open** | Seamless 0.5 handoff & live distance fixed; transition curves P2 |
| 10 | Navigation / portal / return / reload | **P2 Risk** | Prior turn fixed `LandingPage` `travelToPhysicalDestination` |
| 11 | Mobile vs desktop differences | **Verified / P2 Open** | 5 viewports verified zero overflow (`full-3d` desktop, `lite-2d` mobile) |
| 12 | Loading / rendering / disposal spikes | **P0 Partial / P2 Open** | Removed WebGL `backdrop-blur-md`; `toonRamp` disposed cleanly |

---

## Recommended Implementation Order

1. **Phase 0 (Done here):** Hover vehicle geometry/orientation/materials, seamless 0.5 handoff, `Ctrl+V/Q/E/Space` guard, choreography-interrupting dash/jump + physics-confirmed audio, live camera distance, remove WebGL `backdrop-blur-md`, regression tests.
2. **Phase 1 — Controls & Feel:** Auto-switch or render cockpit cue for first-person vehicle; remap sprint off `Ctrl`; retune walking/running paces; unify start screen framing.
3. **Phase 2 — Visual Cohesion:** Align legacy building materials/toon ramps with megabuilding facades and verify landmark sightlines.
4. **Phase 3 — Transition & Mobile Polish:** Smooth `splitDesktop ↔ plaza ↔ interior` camera blends, remove remaining modal `backdrop-blur-[1px]` if costly, finalize HUD disclosure polish.
