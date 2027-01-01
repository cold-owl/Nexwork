import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createViewportMetrics } from './adaptiveWorkspace';
import {
  WORLD_AVAILABILITY_THRESHOLDS,
  probeWorldInteractionSignals,
  resolveWorldAvailability,
} from './worldAvailabilityPolicy';

test('Desktop-sized environments can launch World', () => {
  const desktop = resolveWorldAvailability({
    viewport: createViewportMetrics(1440, 900, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true, primaryHover: true },
    desktopInteraction: { hasKeyboard: true, supportsPointerLock: true },
  });
  assert.equal(desktop.eligible, true);
  assert.equal(desktop.reason, 'eligible-desktop');
  assert.equal(desktop.message, null);

  const laptop1024 = resolveWorldAvailability({
    viewport: createViewportMetrics(1024, 768, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true },
  });
  assert.equal(laptop1024.eligible, true);
  assert.equal(laptop1024.reason, 'eligible-desktop');

  // Resized desktop window (tablet width, fine pointer & hover available -> adaptive 3D)
  const resizedDesktop = resolveWorldAvailability({
    viewport: createViewportMetrics(820, 720, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true },
  });
  assert.equal(resizedDesktop.eligible, true);
  assert.equal(resizedDesktop.full3DEligible, true);
  assert.equal(resizedDesktop.liteWorldEligible, true);
  assert.equal(resizedDesktop.physicalWorldEligible, true);
  assert.equal(resizedDesktop.workAvailable, true);
  assert.equal(resizedDesktop.worldMode, 'adaptive-3d');
  assert.equal(resizedDesktop.deviceClass, 'tablet');
  assert.equal(resizedDesktop.reason, 'eligible-desktop');
});

test('Phone-sized environments use lite 2D physical World without full 3D WebGL, while tablets get adaptive 3D', () => {
  const iphonePortrait = resolveWorldAvailability({
    viewport: createViewportMetrics(390, 844, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: false, anyHover: false },
    desktopInteraction: { hasKeyboard: false, supportsPointerLock: false },
  });
  assert.equal(iphonePortrait.eligible, false);
  assert.equal(iphonePortrait.full3DEligible, false);
  assert.equal(iphonePortrait.liteWorldEligible, true);
  assert.equal(iphonePortrait.physicalWorldEligible, true);
  assert.equal(iphonePortrait.workAvailable, true);
  assert.equal(iphonePortrait.worldMode, 'lite-2d');
  assert.equal(iphonePortrait.deviceClass, 'mobile');
  assert.equal(iphonePortrait.reason, 'phone-viewport');
  assert.ok(iphonePortrait.message && iphonePortrait.message.length > 0);

  // Exact upper boundary of phone viewport (639px) uses lite 2D even with fine pointer
  const boundaryPhone = resolveWorldAvailability({
    viewport: createViewportMetrics(WORLD_AVAILABILITY_THRESHOLDS.phoneMaxWidthPx, 900, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true },
  });
  assert.equal(boundaryPhone.eligible, false);
  assert.equal(boundaryPhone.full3DEligible, false);
  assert.equal(boundaryPhone.liteWorldEligible, true);
  assert.equal(boundaryPhone.worldMode, 'lite-2d');
  assert.equal(boundaryPhone.deviceClass, 'mobile');
  assert.equal(boundaryPhone.reason, 'phone-viewport');

  // Phone rotated to landscape (short viewport, coarse-only, no fine pointer or keyboard)
  const iphoneLandscape = resolveWorldAvailability({
    viewport: createViewportMetrics(844, 390, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: false, anyHover: false },
    desktopInteraction: { hasKeyboard: false, supportsPointerLock: false },
  });
  assert.equal(iphoneLandscape.eligible, false);
  assert.equal(iphoneLandscape.full3DEligible, false);
  assert.equal(iphoneLandscape.liteWorldEligible, true);
  assert.equal(iphoneLandscape.worldMode, 'lite-2d');
  assert.equal(iphoneLandscape.deviceClass, 'mobile');
  assert.equal(iphoneLandscape.reason, 'touch-only-compact');

  // Touch-only tablet (768x1024) receives adaptive 3D quality with larger touch controls
  const tabletTouch = resolveWorldAvailability({
    viewport: createViewportMetrics(768, 1024, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: false, anyHover: false },
    desktopInteraction: { hasKeyboard: false, supportsPointerLock: false },
  });
  assert.equal(tabletTouch.eligible, true);
  assert.equal(tabletTouch.full3DEligible, true);
  assert.equal(tabletTouch.liteWorldEligible, true);
  assert.equal(tabletTouch.physicalWorldEligible, true);
  assert.equal(tabletTouch.workAvailable, true);
  assert.equal(tabletTouch.worldMode, 'adaptive-3d');
  assert.equal(tabletTouch.deviceClass, 'tablet');
  assert.equal(tabletTouch.reason, 'eligible-adaptive-tablet');
});

test('Touchscreen laptops and hybrid 2-in-1s are not excluded', () => {
  // Windows/Chromebook laptop reporting fine primary + secondary touch
  const hybridFinePrimary = resolveWorldAvailability({
    viewport: createViewportMetrics(1366, 768, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true, primaryHover: true },
    desktopInteraction: { hasKeyboard: true, supportsPointerLock: true },
  });
  assert.equal(hybridFinePrimary.eligible, true);
  assert.equal(hybridFinePrimary.reason, 'eligible-desktop');

  // 2-in-1 laptop whose browser reports coarse primary pointer alongside trackpad/mouse (any-pointer: fine)
  const hybridCoarsePrimary = resolveWorldAvailability({
    viewport: createViewportMetrics(1280, 800, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: true, anyHover: true },
    desktopInteraction: { hasKeyboard: true, supportsPointerLock: true },
  });
  assert.equal(hybridCoarsePrimary.eligible, true);
  assert.equal(hybridCoarsePrimary.reason, 'eligible-hybrid-desktop');

  // Tablet-width hybrid with physical keyboard/trackpad attached
  const tabletWithTrackpad = resolveWorldAvailability({
    viewport: createViewportMetrics(900, 680, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: true, anyHover: true },
    desktopInteraction: { hasKeyboard: true },
  });
  assert.equal(tabletWithTrackpad.eligible, true);
  assert.equal(tabletWithTrackpad.worldMode, 'adaptive-3d');
  assert.equal(tabletWithTrackpad.deviceClass, 'tablet');
  assert.equal(tabletWithTrackpad.reason, 'eligible-hybrid-desktop');

  // Desktop-sized touchscreen environment where secondary fine/hover signals are unavailable
  const desktopTouchViewport = resolveWorldAvailability({
    viewport: createViewportMetrics(1280, 720, { coarsePointer: true }),
    pointer: { primary: 'coarse', anyFinePointer: false, anyHover: false },
  });
  assert.equal(desktopTouchViewport.eligible, true);
  assert.equal(desktopTouchViewport.worldMode, 'full-3d');
  assert.equal(desktopTouchViewport.deviceClass, 'desktop');
  assert.equal(desktopTouchViewport.reason, 'eligible-desktop-viewport');
});

test('Low-end PCs and graphics quality remain completely decoupled from eligibility', () => {
  // Verify policy module never imports/references user-agent sniffing or hardware quality gating
  const policySrc = readFileSync(resolve(process.cwd(), 'src/lib/worldAvailabilityPolicy.ts'), 'utf8');
  assert.equal(policySrc.includes('userAgent'), false, 'Policy must not sniff navigator.userAgent');
  assert.equal(policySrc.includes('deviceMemory'), false, 'Policy must not block on low RAM');
  assert.equal(policySrc.includes('hardwareConcurrency'), false, 'Policy must not block on CPU core count');
  assert.equal(policySrc.includes('detectQualityTier'), false, 'Policy must remain separate from quality tier');
  assert.equal(policySrc.includes('selectInitialQualityProfile'), false, 'Policy must remain separate from quality profile');
  assert.equal(policySrc.includes('from \'three\''), false, 'Policy must have zero Three.js dependency');
  assert.equal(policySrc.includes('from \'react\''), false, 'Policy must have zero React dependency');

  // Even a minimal fallback-dimension desktop environment (1024x600) with mouse is eligible;
  // graphics tier handles Intel HD / low RAM / SwiftShader separately.
  const lowEndPc = resolveWorldAvailability({
    viewport: createViewportMetrics(1024, 600, { coarsePointer: false }),
    pointer: { primary: 'fine', anyFinePointer: true, anyHover: true },
  });
  assert.equal(lowEndPc.eligible, true);

  // SSR-safe probe returns unknown primary pointer without throwing
  const ssrSignals = probeWorldInteractionSignals();
  assert.equal(ssrSignals.pointer.primary, 'unknown');
  assert.equal(ssrSignals.desktopInteraction.supportsPointerLock, false);
});

test('Fallback works cleanly when only AdaptiveViewportMetrics is supplied', () => {
  const desktopDefault = resolveWorldAvailability({
    viewport: createViewportMetrics(1280, 720, { coarsePointer: false }),
  });
  assert.equal(desktopDefault.eligible, true);
  assert.equal(desktopDefault.worldMode, 'full-3d');
  assert.equal(desktopDefault.signals.primaryPointer, 'fine');

  const phoneDefault = resolveWorldAvailability({
    viewport: createViewportMetrics(375, 812, { coarsePointer: true }),
  });
  assert.equal(phoneDefault.eligible, false);
  assert.equal(phoneDefault.liteWorldEligible, true);
  assert.equal(phoneDefault.worldMode, 'lite-2d');
  assert.equal(phoneDefault.reason, 'phone-viewport');

  // Edge case: zero/NaN dimensions safely normalize to desktop defaults instead of crashing
  const invalidDims = resolveWorldAvailability({
    viewport: { width: Number.NaN, height: 0, coarsePointer: false },
  });
  assert.equal(invalidDims.eligible, true);
  assert.equal(invalidDims.signals.widthPx, 1440);
  assert.equal(invalidDims.signals.heightPx, 900);
});

test('Application shell mounts 3D on full3DEligible, lite map on mobile, and keeps physical World controls & RealtimeProvider active', () => {
  const appLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
  const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const spatialCtxSrc = readFileSync(resolve(process.cwd(), 'src/app/SpatialContext.tsx'), 'utf8');
  const artifactViewportSrc = readFileSync(
    resolve(process.cwd(), 'src/components/world/LazyIllustratedArtifactViewport.tsx'),
    'utf8',
  );

  // Separated 4-axis attributes exposed cleanly on root shell
  assert.ok(appLayoutSrc.includes('useWorldAvailability'));
  assert.ok(appLayoutSrc.includes("data-world-eligible={full3DEligible ? 'true' : 'false'}"));
  assert.ok(appLayoutSrc.includes("data-full-3d-eligible={full3DEligible ? 'true' : 'false'}"));
  assert.ok(appLayoutSrc.includes("data-lite-world-eligible={worldAvailability.liteWorldEligible ? 'true' : 'false'}"));
  assert.ok(appLayoutSrc.includes('data-world-mode={worldAvailability.worldMode}'));
  assert.ok(appLayoutSrc.includes('data-device-class={worldAvailability.deviceClass}'));
  assert.ok(appLayoutSrc.includes('data-experience-mode={experienceMode}'));

  // 3D canvas & overlay stay gated on full3DEligible; lite map mounts directly on mobile
  assert.ok(appLayoutSrc.includes('const SpatialWorldOverlay = lazy('));
  assert.ok(
    /\{worldEligible \? \([\s\S]*?<SpatialWorldOverlay \/>[\s\S]*?\) : null\}/.test(appLayoutSrc),
    'SpatialWorldOverlay must remain gated on worldEligible while loading on demand',
  );
  assert.ok(
    /\{full3DEligible \? \([\s\S]*?<SpatialWorldCanvas \/>[\s\S]*?\) : \([\s\S]*?<SpatialLiteWorldMap/.test(
      appLayoutSrc,
    ),
    'SpatialWorldCanvas must remain gated on full3DEligible with SpatialLiteWorldMap directly mounted on lite devices',
  );

  // Lightweight physical World navigation controls remain mounted on all viewports
  assert.ok(appLayoutSrc.includes('const PortalTransitionLayer = lazy('));
  assert.ok(
    /\{physicalWorldEligible \? \([\s\S]*?<PortalTransitionLayer \/>[\s\S]*?\) : null\}/.test(appLayoutSrc),
    'PortalTransitionLayer must remain gated on physicalWorldEligible while loading on demand',
  );
  assert.ok(appLayoutSrc.includes('{physicalWorldEligible && hudHidden ?'));
  assert.ok(appLayoutSrc.includes('{physicalWorldEligible && !hudHidden && !portalActive && !isHomeHub && !isProjectSanctuary && workspaceMode === \'explore\' ?'));
  assert.ok(appLayoutSrc.includes('worldNavigationAvailable: physicalWorldEligible'));

  // Work realtime provider stays unconditionally mounted in App.tsx
  assert.equal((appSrc.match(/<RealtimeProvider\b/g) ?? []).length, 1);

  // SpatialContext skips WebGL probing on lite-2d mobile devices
  assert.ok(spatialCtxSrc.includes('getCurrentWorldAvailability'));
  assert.ok(spatialCtxSrc.includes('UNPROBED_INELIGIBLE_CAPS'));

  // Lazy Three.js artifact viewports fall back cleanly without loading Three.js on lite-2d mobile devices
  assert.ok(artifactViewportSrc.includes('!worldAvailability.eligible'));
});

