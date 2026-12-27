import test from 'node:test';
import assert from 'node:assert/strict';
import { ACADEMY_CHAMBERS } from './academy';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';
import {
  ACADEMY_CHAMBER_ARTIFACTS,
  DISTRICT_INK_ACCENTS,
  ILLUSTRATED_PALETTES,
  SPATIAL_DEPTH_LAYERS,
  buildSketchRectPath,
  computeParallaxOffset,
  dampValue,
  getChamberArtifactSpec,
  resolveArtifactForRoute,
  resolveIllustratedLayout,
} from './illustratedSpatialSystem';

test('every Academy chamber has a unique real 3D illustrated artifact spec', () => {
  const seenKinds = new Set<string>();
  for (const ch of ACADEMY_CHAMBERS) {
    const spec = getChamberArtifactSpec(ch.id);
    assert.equal(spec.chamberId, ch.id);
    assert.ok(spec.cameraDistance >= 3.5 && spec.cameraDistance <= 6);
    assert.ok(!seenKinds.has(spec.artifactKind), `duplicate artifact kind: ${spec.artifactKind}`);
    seenKinds.add(spec.artifactKind);
  }
  assert.equal(seenKinds.size, ACADEMY_CHAMBERS.length);
  assert.equal(Object.keys(ACADEMY_CHAMBER_ARTIFACTS).length, 10);
});

test('all 9 districts have light & dark illustrated ink accent tokens', () => {
  for (const d of MASTERPLAN_DISTRICTS) {
    const accent = DISTRICT_INK_ACCENTS[d.id];
    assert.ok(accent, `missing ink accent for ${d.id}`);
    assert.match(accent.light, /^#[0-9a-f]{6}$/i);
    assert.match(accent.dark, /^#[0-9a-f]{6}$/i);
  }
});

test('depth layers increase monotonically from world canvas to modal', () => {
  assert.ok(SPATIAL_DEPTH_LAYERS['world-canvas'].zIndex < SPATIAL_DEPTH_LAYERS['hud-stage'].zIndex);
  assert.ok(SPATIAL_DEPTH_LAYERS['hud-stage'].zIndex < SPATIAL_DEPTH_LAYERS['hud-3d-artifact'].zIndex);
  assert.ok(SPATIAL_DEPTH_LAYERS['hud-3d-artifact'].zIndex < SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex);
  assert.ok(SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex < SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex);
  assert.ok(SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex < SPATIAL_DEPTH_LAYERS['hud-modal'].zIndex);
});

test('computeParallaxOffset clamps pointers and zeroes out when reducedMotion is enabled', () => {
  const zeroed = computeParallaxOffset({
    pointerX: 0.9,
    pointerY: -0.7,
    layer: 'hud-3d-artifact',
    reducedMotion: true,
  });
  assert.deepEqual(zeroed, { x: 0, y: 0, rotateXDeg: 0, rotateYDeg: 0 });

  const clamped = computeParallaxOffset({
    pointerX: 5,
    pointerY: -5,
    layer: 'hud-3d-artifact',
    maxShiftPx: 12,
    maxTiltDeg: 6,
  });
  assert.equal(clamped.x, 12);
  assert.equal(clamped.y, -12);
  assert.equal(clamped.rotateXDeg, 6);
  assert.equal(clamped.rotateYDeg, 6);
});

test('dampValue approaches target smoothly and handles non-finite dt', () => {
  const mid = dampValue(0, 10, 8, 0.05);
  assert.ok(mid > 0 && mid < 10);
  const stable = dampValue(4, 10, 8, Number.NaN);
  assert.equal(stable, 4);
});

test('resolveIllustratedLayout scales cleanly between desktop 1440x900 and mobile 390x844', () => {
  const desktop = resolveIllustratedLayout(1440, 900);
  const mobile = resolveIllustratedLayout(390, 844);
  assert.equal(desktop.isCompact, false);
  assert.equal(mobile.isCompact, true);
  assert.ok(desktop.artifactSizePx > mobile.artifactSizePx);
  assert.ok(mobile.artifactSizePx >= 132 && mobile.artifactSizePx <= 180);
  assert.equal(mobile.stageMaxWidthPx, 390);
});

test('resolveArtifactForRoute maps Academy chambers and defaults to waystone', () => {
  assert.equal(resolveArtifactForRoute('/academy/labs').artifactKind, 'alchemical-terminal');
  assert.equal(resolveArtifactForRoute('/academy/mentor').artifactKind, 'mentor-astrolabe');
  assert.equal(resolveArtifactForRoute('/academy').artifactKind, 'compass-folio');
  assert.equal(resolveArtifactForRoute('/wallet').artifactKind, 'world-waystone');
});

test('illustrated palettes expose ordered 4-stop toon ramps and sketch path builds closed SVG path', () => {
  for (const mode of ['light', 'dark'] as const) {
    const r = ILLUSTRATED_PALETTES[mode].toonRampStops;
    assert.ok(r[0] < r[1] && r[1] < r[2] && r[2] <= 255);
  }
  const d = buildSketchRectPath(240, 120);
  assert.ok(d.startsWith('M ') && d.endsWith('Z'));
});
