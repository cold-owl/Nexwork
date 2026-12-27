import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpatialTransitionPlan,
  resolveSpatialLocation,
} from './spatialLocation.ts';

test('resolveSpatialLocation resolves root courtyard, districts, nested queries, and admin consistently', () => {
  const home = resolveSpatialLocation('/');
  assert.equal(home.districtId, 'central-nexus');
  assert.equal(home.activeWorkspace, 'courtyard');
  assert.equal(home.isHome, true);
  assert.equal(home.defaultWorkspaceMode, 'explore');
  assert.equal(home.defaultViewMode, 'overview');

  const admin = resolveSpatialLocation('/admin');
  assert.equal(admin.districtId, 'central-nexus');
  assert.equal(admin.roomId, 'cn-admin-ops');
  assert.equal(admin.activeWorkspace, 'admin-ops');
  assert.equal(admin.isAdmin, true);

  const roadmap = resolveSpatialLocation('/discover', '?view=roadmap');
  assert.equal(roadmap.districtId, 'observatory');
  assert.equal(roadmap.isProjectSanctuary, false);

  const projectTasks = resolveSpatialLocation('/projects/alpha-engine', '?tab=tasks');
  assert.equal(projectTasks.isProjectSanctuary, true);
  assert.equal(projectTasks.projectSlug, 'alpha-engine');
  assert.equal(projectTasks.projectTab, 'tasks');
  assert.equal(projectTasks.activeWorkspace, 'project-sanctuary');

  const projectDocs = resolveSpatialLocation('/projects/alpha-engine', '?tab=knowledge');
  assert.equal(projectDocs.districtId, 'archive');
  assert.equal(projectDocs.roomId, 'ar-project-docs');

  const academyLab = resolveSpatialLocation('/academy/labs', '?lesson=l-1&track=ts');
  assert.equal(academyLab.isAcademy, true);
  assert.equal(academyLab.academyChamber, 'labs');
  assert.equal(academyLab.districtId, 'the-academy');
  assert.equal(academyLab.activeWorkspace, 'academy-chamber');
  assert.equal(academyLab.search, '?lesson=l-1&track=ts');

  const dashProgress = resolveSpatialLocation('/dashboard', '?status=in_progress');
  assert.equal(dashProgress.districtId, 'task-court');
  assert.equal(dashProgress.dashboardStatus, 'in_progress');

  const networkMsgs = resolveSpatialLocation('/network', '?tab=messages');
  assert.equal(networkMsgs.districtId, 'commons');
  assert.equal(networkMsgs.networkTab, 'messages');
});

test('buildSpatialTransitionPlan classifies district, chamber, room, and reduced-motion transitions deterministically', () => {
  const home = resolveSpatialLocation('/');
  const academyEntrance = resolveSpatialLocation('/academy');
  const academyLabs = resolveSpatialLocation('/academy/labs');
  const discover = resolveSpatialLocation('/discover');
  const createProj = resolveSpatialLocation('/projects/create');

  const envPlan = buildSpatialTransitionPlan(home, academyEntrance);
  assert.equal(envPlan.kind, 'environmental');
  assert.equal(envPlan.active, true);
  assert.equal(envPlan.phase, 'transitioning');

  const chamberPlan = buildSpatialTransitionPlan(academyEntrance, academyLabs);
  assert.equal(chamberPlan.kind, 'chamber');
  assert.equal(chamberPlan.active, true);

  const roomPlan = buildSpatialTransitionPlan(discover, createProj);
  assert.equal(roomPlan.kind, 'room');

  const reduced = buildSpatialTransitionPlan(home, academyEntrance, { reducedMotion: true });
  assert.equal(reduced.active, false);
  assert.equal(reduced.phase, 'complete');
  assert.equal(reduced.progress, 1);

  const noop = buildSpatialTransitionPlan(academyEntrance, resolveSpatialLocation('/academy'));
  assert.equal(noop.kind, 'none');
  assert.equal(noop.active, false);
});

test('Phase 4 single-renderer, WebGL lifecycle, and unified Admin shell invariants hold', async () => {
  const fs = await import('node:fs');
  const stageSrc = fs.readFileSync('src/components/spatial/SpatialStage.tsx', 'utf8');
  assert.equal(/SpatialCanvas|from 'three'/.test(stageSrc), false, 'SpatialStage must be pure zero-WebGL');

  const canvasSrc = fs.readFileSync('src/components/world/SpatialWorldCanvas.tsx', 'utf8');
  assert.equal(canvasSrc.includes('hideAll || true'), false, 'dead hideAll || true branch must be removed');
  assert.equal(canvasSrc.includes('webglcontextrestored'), true, 'SpatialWorldCanvas must handle webglcontextrestored');
  assert.equal(canvasSrc.includes('labelRefs'), false, 'retired labelRefs prop must be removed');

  const layoutSrc = fs.readFileSync('src/components/layout/AppLayout.tsx', 'utf8');
  assert.equal(layoutSrc.includes('if (isAdminShell)'), false, 'Admin must use the unified spatial world shell');

  assert.equal(fs.existsSync('src/components/spatial/SpatialCanvas.tsx'), false);
  assert.equal(fs.existsSync('src/components/three/HeroNetworkScene.tsx'), false);
});

