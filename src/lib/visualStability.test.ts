import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { computePortalVisualMetrics } from './portalProjection.ts';
import {
  INTERIOR_EXIT_HYSTERESIS_HORIZONTAL_M,
  INTERIOR_EXIT_HYSTERESIS_VERTICAL_M,
  MEGABUILDING_SPECS,
  locatePlayerInWorld,
  resolveInteriorOccupancyWithHysteresis,
} from './nocturneBuildingSpecs.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('computePortalVisualMetrics produces continuous opacity & veil curves with zero phase jumps', () => {
  // preparing -> approaching handoff at p=0
  const prep = computePortalVisualMetrics({
    state: 'preparing',
    progress: 1,
    reducedMotion: false,
    routeReady: false,
  });
  const appStart = computePortalVisualMetrics({
    state: 'approaching',
    progress: 0,
    reducedMotion: false,
    routeReady: false,
  });
  assert.ok(
    Math.abs(prep.panelOpacity - appStart.panelOpacity) < 1e-6,
    `preparing -> approaching jump: ${prep.panelOpacity} vs ${appStart.panelOpacity}`,
  );
  assert.equal(prep.veilOpacity, 0);
  assert.equal(appStart.veilOpacity, 0);

  // approaching -> expanding handoff at p=1 -> p=0
  const appEnd = computePortalVisualMetrics({
    state: 'approaching',
    progress: 1,
    reducedMotion: false,
    routeReady: false,
  });
  const expStart = computePortalVisualMetrics({
    state: 'expanding',
    progress: 0,
    reducedMotion: false,
    routeReady: false,
  });
  assert.ok(
    Math.abs(appEnd.panelOpacity - expStart.panelOpacity) < 1e-6,
    `approaching -> expanding panel jump: ${appEnd.panelOpacity} vs ${expStart.panelOpacity}`,
  );
  assert.ok(
    Math.abs(appEnd.veilOpacity - expStart.veilOpacity) < 1e-6,
    `approaching -> expanding veil jump: ${appEnd.veilOpacity} vs ${expStart.veilOpacity}`,
  );

  // expanding holds fully opaque at p=0.95 while route is NOT ready
  const expHold = computePortalVisualMetrics({
    state: 'expanding',
    progress: 0.95,
    reducedMotion: false,
    routeReady: false,
  });
  assert.equal(expHold.panelOpacity, 1);
  assert.ok(Math.abs(expHold.veilOpacity - 0.85) < 1e-6);

  // expanding fades continuously across p=0.78 when routeReady is true (zero veil step!)
  const expBeforeFade = computePortalVisualMetrics({
    state: 'expanding',
    progress: 0.78,
    reducedMotion: false,
    routeReady: true,
  });
  const expJustAfterFade = computePortalVisualMetrics({
    state: 'expanding',
    progress: 0.781,
    reducedMotion: false,
    routeReady: true,
  });
  assert.ok(Math.abs(expBeforeFade.panelOpacity - expJustAfterFade.panelOpacity) < 0.01);
  assert.ok(Math.abs(expBeforeFade.veilOpacity - expJustAfterFade.veilOpacity) < 0.01);

  const expEnd = computePortalVisualMetrics({
    state: 'expanding',
    progress: 1,
    reducedMotion: false,
    routeReady: true,
  });
  assert.equal(expEnd.panelOpacity, 0);
  assert.equal(expEnd.veilOpacity, 0);

  // collapsing has zero drop across p=0.15
  const colBefore = computePortalVisualMetrics({
    state: 'collapsing',
    progress: 0.1499,
    reducedMotion: false,
    routeReady: true,
  });
  const colAt = computePortalVisualMetrics({
    state: 'collapsing',
    progress: 0.15,
    reducedMotion: false,
    routeReady: true,
  });
  const colAfter = computePortalVisualMetrics({
    state: 'collapsing',
    progress: 0.1501,
    reducedMotion: false,
    routeReady: true,
  });
  assert.ok(Math.abs(colBefore.panelOpacity - colAt.panelOpacity) < 0.002);
  assert.ok(Math.abs(colAt.panelOpacity - colAfter.panelOpacity) < 0.002);
  assert.ok(colAt.panelOpacity <= 0.96 + 1e-6);

  // returning fades smoothly to 0
  const retStart = computePortalVisualMetrics({
    state: 'returning',
    progress: 0,
    reducedMotion: false,
    routeReady: true,
  });
  const retEnd = computePortalVisualMetrics({
    state: 'returning',
    progress: 1,
    reducedMotion: false,
    routeReady: true,
  });
  assert.ok(retStart.panelOpacity > retEnd.panelOpacity);
  assert.equal(retEnd.panelOpacity, 0);

  // idle / open / cancelled / NaN safety
  for (const state of ['idle', 'open', 'cancelled'] as const) {
    const m = computePortalVisualMetrics({
      state,
      progress: Number.NaN,
      reducedMotion: false,
      routeReady: true,
    });
    assert.equal(m.panelOpacity, 0);
    assert.equal(m.veilOpacity, 0);
  }
});

test('resolveInteriorOccupancyWithHysteresis prevents doorway threshold oscillation', () => {
  const b = MEGABUILDING_SPECS[0];
  const halfW = b.widthM * 0.5;
  const edgeInsideX = b.worldCenterX + halfW - 0.1;
  const edgeOutsideWithinMarginX =
    b.worldCenterX + halfW + INTERIOR_EXIT_HYSTERESIS_HORIZONTAL_M * 0.5;
  const edgeOutsidePastMarginX =
    b.worldCenterX + halfW + INTERIOR_EXIT_HYSTERESIS_HORIZONTAL_M + 0.5;

  // Entering from outside uses exact footprint
  const locOutsideNear = locatePlayerInWorld(edgeOutsideWithinMarginX, 0.2, b.worldCenterZ);
  assert.equal(locOutsideNear.insideBuilding, false);
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: edgeOutsideWithinMarginX,
      feetY: 0.2,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: null,
      located: locOutsideNear,
    }),
    null,
  );

  // Stepping strictly inside activates occupancy
  const locInside = locatePlayerInWorld(edgeInsideX, 0.2, b.worldCenterZ);
  assert.equal(locInside.insideBuilding, true);
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: edgeInsideX,
      feetY: 0.2,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: null,
      located: locInside,
    }),
    b.districtId,
  );

  // Stepping slightly past doorway threshold stays inside due to hysteresis
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: edgeOutsideWithinMarginX,
      feetY: 0.2,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: b.districtId,
      located: locOutsideNear,
    }),
    b.districtId,
  );

  // Stepping beyond horizontal exit margin clears occupancy
  const locOutsideFar = locatePlayerInWorld(edgeOutsidePastMarginX, 0.2, b.worldCenterZ);
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: edgeOutsidePastMarginX,
      feetY: 0.2,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: b.districtId,
      located: locOutsideFar,
    }),
    null,
  );

  // Vertical hysteresis margin keeps upper-roofline exits stable, then clears past margin
  const justBelowFloor = -0.5 - INTERIOR_EXIT_HYSTERESIS_VERTICAL_M * 0.5;
  const farBelowFloor = -0.5 - INTERIOR_EXIT_HYSTERESIS_VERTICAL_M - 0.5;
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: b.worldCenterX,
      feetY: justBelowFloor,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: b.districtId,
      located: locatePlayerInWorld(b.worldCenterX, justBelowFloor, b.worldCenterZ),
    }),
    b.districtId,
  );
  assert.equal(
    resolveInteriorOccupancyWithHysteresis({
      worldX: b.worldCenterX,
      feetY: farBelowFloor,
      worldZ: b.worldCenterZ,
      currentActiveDistrictId: b.districtId,
      located: locatePlayerInWorld(b.worldCenterX, farBelowFloor, b.worldCenterZ),
    }),
    null,
  );
});

test('PortalTransitionLayer applies geometry synchronously using continuous metrics', () => {
  const src = readSrc('src/components/world/PortalTransitionLayer.tsx');
  assert.ok(src.includes('computePortalVisualMetrics'));
  assert.equal(src.includes('stateRafId'), false, 'must not defer state-change geometry to next rAF');
  assert.ok(src.includes('applyGeometry(initial.state, initial.progress, initial.reducedMotion)'));
});

test('AppLayout keeps AdaptiveWorkspaceHost mounted, preloads transition modules, and crossfades portal reveal', () => {
  const src = readSrc('src/components/layout/AppLayout.tsx');
  assert.ok(src.includes('loadAdaptiveWorkspaceHost'));
  assert.ok(src.includes('loadArchitecturalRoomStage'));
  assert.ok(src.includes('loadPortalTransitionLayer'));
  assert.ok(src.includes('portalRevealingWorkspace'));
  assert.ok(src.includes('isVisible={!isHomeHub && !isProjectSanctuary && showRoomStage}'));
  // Children only mount inside ArchitecturalRoomStage on workspace routes (no double-mounting home/sanctuary)
  assert.ok(/<AdaptiveWorkspaceHost[\s\S]*?\{!isHomeHub && !isProjectSanctuary \? \(\s*<ArchitecturalRoomStage/.test(src));
});

test('SpatialWorldCanvas prevents theme mount flash, duplicate lighting pass, resize black frame, and loading-map cut', () => {
  const src = readSrc('src/components/world/SpatialWorldCanvas.tsx');
  // Theme effect skips initial mount
  assert.ok(src.includes('const prevThemeRef = useRef(theme);'));
  assert.ok(src.includes('if (prevThemeRef.current === theme) return;'));
  // Duplicate applyLightingPreset(initTod) removed
  assert.equal(src.includes('applyLightingPreset(initTod);'), false);
  // Resize renders synchronously after renderer.setSize when active, and tracks suppressed resizes
  assert.ok(src.includes('resizedWhileSuppressed'));
  assert.ok(
    /renderer\.setSize\(nw, nh, false\);[\s\S]*?if \(!disposed && !glLost && !isWorldSuppressed\(\)\) \{\s*resizedWhileSuppressed = false;\s*renderFrame\(\);\s*projectDistrictLabels\(\);/.test(
      src,
    ),
  );
  // Doorway occupancy uses hysteresis
  assert.ok(src.includes('resolveInteriorOccupancyWithHysteresis({'));
  // Loading map stays mounted & opaque underneath fading-in 3D canvas
  assert.ok(src.includes('loadingMapMounted && !contextLost'));
  assert.ok(src.includes('setLoadingMapMounted(false)'));
});

test('SpatialContext probes WebGL capabilities synchronously on eligible client init and LandingPage defers Waystone WebGL', () => {
  const spatialSrc = readSrc('src/app/SpatialContext.tsx');
  assert.ok(/useState<HardwareCapabilities>\(\(\) => \{[\s\S]*?return probeBrowserCapabilities\(\);/.test(spatialSrc));

  const landingSrc = readSrc('src/pages/LandingPage.tsx');
  assert.ok(landingSrc.includes("deferWebGL={full3DEligible && lifecycle === 'loading'}"));

  const viewportSrc = readSrc('src/components/world/LazyIllustratedArtifactViewport.tsx');
  assert.ok(viewportSrc.includes('deferWebGL || !tierConfig.useWebGL || !worldAvailability.eligible'));
});
