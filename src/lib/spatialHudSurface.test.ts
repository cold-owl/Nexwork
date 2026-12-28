import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPATIAL_HUD_SURFACES,
  buildWallOccluderBoxes,
  computeCss3DScale,
  computeSurfaceFacingDot,
  evaluateSurfaceVisibility,
  getSpatialHudSurfaceForRoom,
  getSpatialHudSurfaceForRoute,
  rayIntersectsAabb,
  shouldMountWallHud,
} from './spatialHudSurface';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';

test('Phase 1 registers strictly one representative wall surface (pd-discovery-gallery)', () => {
  assert.equal(SPATIAL_HUD_SURFACES.length, 1);
  const spec = getSpatialHudSurfaceForRoom('pd-discovery-gallery');
  assert.ok(spec);
  assert.equal(spec.routePrefix, '/discover');
  assert.equal(spec.districtId, 'project-district');
  assert.ok(getSpatialHudSurfaceForRoute('/discover'));
  assert.equal(getSpatialHudSurfaceForRoute('/dashboard'), null);
  assert.equal(getSpatialHudSurfaceForRoom('tc-dashboard'), null);
});

test('computeCss3DScale maps CSS layout pixels cleanly to physical world meters', () => {
  const spec = SPATIAL_HUD_SURFACES[0];
  const scale = computeCss3DScale(spec);
  assert.ok(Math.abs(scale.x * spec.pxWidth - spec.widthM) < 1e-6);
  assert.ok(Math.abs(scale.y * spec.pxHeight - spec.heightM) < 1e-6);
  assert.equal(scale.z, 1);
});

test('computeSurfaceFacingDot distinguishes front vs behind-wall viewing angles', () => {
  const spec = SPATIAL_HUD_SURFACES[0];
  const inFront = { x: spec.worldCenter.x, y: spec.worldCenter.y, z: spec.worldCenter.z + 6 };
  const behind = { x: spec.worldCenter.x, y: spec.worldCenter.y, z: spec.worldCenter.z - 6 };
  assert.ok(computeSurfaceFacingDot(inFront, spec) > 0.99);
  assert.ok(computeSurfaceFacingDot(behind, spec) < -0.99);
});

test('rayIntersectsAabb hits solid wall strictly inside range and misses outside', () => {
  const wall = {
    id: 'test-wall',
    kind: 'partition' as const,
    minX: -5,
    maxX: 5,
    minY: 0,
    maxY: 4,
    minZ: -0.5,
    maxZ: 0.5,
  };
  const hit = rayIntersectsAabb(0, 2, 5, 0, 0, -1, 10, wall);
  assert.ok(hit !== null && Math.abs(hit - 4.5) < 1e-6);
  assert.equal(rayIntersectsAabb(0, 2, 5, 0, 0, -1, 3, wall), null);
  assert.equal(rayIntersectsAabb(10, 2, 5, 0, 0, -1, 10, wall), null);
});

test('evaluateSurfaceVisibility keeps display clear from inside gallery and occludes behind partition & exterior walls', () => {
  const spec = SPATIAL_HUD_SURFACES[0];
  const pd = MEGABUILDING_SPECS.find((b) => b.districtId === 'project-district')!;
  const occluders = buildWallOccluderBoxes(MEGABUILDING_SPECS);
  assert.ok(occluders.length > 0);

  // Standing at interiorViewPose directly in front of the wall HUD
  const insideCam = {
    x: pd.worldCenterX + spec.interiorViewPose.camLocal.x,
    y: spec.interiorViewPose.camLocal.y,
    z: pd.worldCenterZ + spec.interiorViewPose.camLocal.z,
  };
  const clear = evaluateSurfaceVisibility(insideCam, spec, occluders);
  assert.equal(clear.visible, true);
  assert.equal(clear.occluded, false);
  assert.equal(clear.interactive, true);
  assert.equal(clear.hitCount, 0);
  assert.ok(clear.opacity > 0.9);

  // Standing just behind the south solid partition wall (z = -14.5 local, left of doorway x = -33)
  const behindSouthPartition = {
    x: pd.worldCenterX - 33,
    y: 2.0,
    z: pd.worldCenterZ - 14.5,
  };
  const occludedSouth = evaluateSurfaceVisibility(behindSouthPartition, spec, occluders);
  assert.equal(occludedSouth.occluded, true);
  assert.equal(occludedSouth.hitCount, 5);
  assert.equal(occludedSouth.visible, false);
  assert.equal(occludedSouth.interactive, false);

  // Standing far outside in the atrium past maxDistanceM (distance culled)
  const farAway = {
    x: pd.worldCenterX - 38,
    y: 2.0,
    z: pd.worldCenterZ - 12,
  };
  const culledFar = evaluateSurfaceVisibility(farAway, spec, occluders);
  assert.equal(culledFar.visible, false);
  assert.equal(culledFar.culledByDistance, true);
  assert.equal(culledFar.interactive, false);

  // Standing in adjacent Creation Studio behind the east divider wall (x = +8 local)
  const behindEastDivider = {
    x: pd.worldCenterX + 8,
    y: 2.0,
    z: pd.worldCenterZ - 28,
  };
  const occludedEast = evaluateSurfaceVisibility(behindEastDivider, { ...spec, maxDistanceM: 45 }, occluders);
  assert.equal(occludedEast.occluded, true);
  assert.equal(occludedEast.visible, false);
  assert.equal(occludedEast.interactive, false);

  // Standing outside the building north of the exterior wall (backface culled)
  const outsideNorth = {
    x: spec.worldCenter.x,
    y: 2.2,
    z: spec.worldCenter.z - 8,
  };
  const culled = evaluateSurfaceVisibility(outsideNorth, spec, occluders);
  assert.equal(culled.visible, false);
  assert.equal(culled.culledByBackface, true);
  assert.equal(culled.interactive, false);
});

test('shouldMountWallHud falls back cleanly when WebGL unavailable, narrow viewport, or readMode active', () => {
  assert.equal(
    shouldMountWallHud({
      roomId: 'pd-discovery-gallery',
      worldFallback: false,
      isNarrowViewport: false,
      readMode: false,
    }),
    true,
  );
  assert.equal(
    shouldMountWallHud({
      roomId: 'pd-discovery-gallery',
      worldFallback: true,
      isNarrowViewport: false,
      readMode: false,
    }),
    false,
  );
  assert.equal(
    shouldMountWallHud({
      roomId: 'pd-discovery-gallery',
      worldFallback: false,
      isNarrowViewport: true,
      readMode: false,
    }),
    false,
  );
  assert.equal(
    shouldMountWallHud({
      roomId: 'pd-discovery-gallery',
      worldFallback: false,
      isNarrowViewport: false,
      readMode: true,
    }),
    false,
  );
  assert.equal(
    shouldMountWallHud({
      roomId: 'tc-dashboard',
      worldFallback: false,
      isNarrowViewport: false,
      readMode: false,
    }),
    false,
  );
});
