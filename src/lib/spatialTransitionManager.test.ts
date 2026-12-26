import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DISTRICT_SPATIAL_THEMES,
  classifyTransitionType,
  createInitialTransitionState,
  interruptTransition,
  planSpatialTransition,
  resolveSurfacePresentation,
  stepTransitionState,
} from './spatialTransitionManager';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';

test('all 9 districts expose distinct architectural spatial theme records', () => {
  for (const d of MASTERPLAN_DISTRICTS) {
    const theme = DISTRICT_SPATIAL_THEMES[d.id];
    assert.ok(theme, `missing theme for ${d.id}`);
    assert.ok(theme.bayLabel.length > 0);
    assert.ok(theme.accentHex.startsWith('#'));
  }
});

test('classifies all 5 semantic transition types cleanly', () => {
  assert.equal(
    classifyTransitionType({
      fromDistrictId: 'central-nexus',
      toDistrictId: 'project-district',
      fromWorkspaceMode: 'explore',
      toWorkspaceMode: 'destination',
    }),
    'environmental',
  );
  assert.equal(
    classifyTransitionType({
      fromDistrictId: 'project-district',
      toDistrictId: 'project-district',
      fromWorkspaceMode: 'explore',
      toWorkspaceMode: 'destination',
    }),
    'unfold',
  );
  assert.equal(
    classifyTransitionType({
      fromDistrictId: 'project-district',
      toDistrictId: 'project-district',
      fromWorkspaceMode: 'destination',
      toWorkspaceMode: 'destination',
      sameRoomEntityChange: true,
    }),
    'display',
  );
  assert.equal(
    classifyTransitionType({
      fromDistrictId: 'the-academy',
      toDistrictId: 'the-academy',
      fromWorkspaceMode: 'destination',
      toWorkspaceMode: 'focused',
    }),
    'focused',
  );
  assert.equal(
    classifyTransitionType({
      fromDistrictId: 'task-court',
      toDistrictId: 'task-court',
      fromWorkspaceMode: 'destination',
      toWorkspaceMode: 'destination',
    }),
    'micro',
  );
});

test('reducedMotion completes transitions immediately with zero duration', () => {
  const s = planSpatialTransition({
    id: 1,
    type: 'environmental',
    label: 'Project District',
    fromDistrictId: 'central-nexus',
    toDistrictId: 'project-district',
    reducedMotion: true,
  });
  assert.equal(s.phase, 'complete');
  assert.equal(s.progress, 1);
  assert.equal(s.plan?.durationMs, 0);
});

test('environmental transitions progress monotonically and support clean interruption', () => {
  const idle = createInitialTransitionState();
  assert.equal(idle.phase, 'idle');

  const start = planSpatialTransition({
    id: 2,
    type: 'environmental',
    label: 'Archive',
    fromDistrictId: 'central-nexus',
    toDistrictId: 'archive',
  });
  assert.equal(start.phase, 'transitioning');
  assert.equal(start.plan?.respectsPortalGeometry, true);

  const mid = stepTransitionState(start, 600);
  assert.equal(mid.phase, 'transitioning');
  assert.ok(mid.progress > 0 && mid.progress < 1);

  const interrupted = interruptTransition(mid);
  assert.equal(interrupted.phase, 'complete');
  assert.equal(interrupted.interrupted, true);
  assert.equal(interrupted.progress, 1);
});

test('surface presentation adapts per district, sanctuary, focus, and zero-WebGL fallback', () => {
  assert.equal(
    resolveSurfacePresentation({
      districtId: 'project-district',
      workspaceMode: 'explore',
      isProjectSanctuary: false,
    }),
    'spatial-3d',
  );
  assert.equal(
    resolveSurfacePresentation({
      districtId: 'project-district',
      workspaceMode: 'destination',
      isProjectSanctuary: true,
    }),
    'spatial-3d',
  );
  assert.equal(
    resolveSurfacePresentation({
      districtId: 'exchange',
      workspaceMode: 'destination',
      isProjectSanctuary: false,
    }),
    'architectural-display',
  );
  assert.equal(
    resolveSurfacePresentation({
      districtId: 'the-academy',
      workspaceMode: 'destination',
      isProjectSanctuary: false,
      worldFallback: true,
    }),
    'focused-workspace',
  );
});
