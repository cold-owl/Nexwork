/**
 * NOCTURNE / NEXWORK — Universal Route & Room Integration Tests (Phase 4).
 *
 * Parses actual `<Route path="...">` declarations directly from `src/App.tsx` so route
 * coverage assertions reflect the real application router rather than a hardcoded list.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildRouteSyncAction,
  computeRouteCoverageReport,
  isSameCanonicalRoomDestination,
  resolveCanonicalDestination,
  ROUTE_COVERAGE_MANIFEST,
} from './destinationResolver';
import { PortalTransitionController } from './portalTransitionController';
import { computeFallbackPortalRect } from './portalProjection';
import {
  getWorldDisplayById,
  resolveWorldDisplayRoute,
  validateWorldDisplayRegistry,
} from './worldDisplayRegistry';
import {
  getUniqueNavigableDistrictRooms,
  resolveHeaderRouteLabel,
  resolveMasterplanDistrictForRoute,
} from './nocturneNavigation';
import {
  isDynamicRouteTemplate,
  isRecognizedEndpointUrl,
  NOCTURNE_ENDPOINT_ROOMS,
  resolveDynamicRouteWithContext,
  resolveEndpointRoomForUrl,
} from './nocturneEndpointRegistry';
import { getDistrictForRoute } from './spatialWorld';
import { resolveSurfacePresentation } from './spatialTransitionManager';
import { WorldDisplayController } from './worldDisplayController';
import { bindPortalAndDisplayControllers } from './portalTransitionCoordinator';

const APP_TSX_PATH = path.resolve(process.cwd(), 'src/App.tsx');

function extractAppRoutePatterns(): string[] {
  const source = fs.readFileSync(APP_TSX_PATH, 'utf8');
  const matches: string[] = [];
  const regex = /<Route\s+[^>]*path="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(source)) !== null) {
    matches.push(m[1]);
  }
  return matches;
}

describe('Phase 4 — Universal Route & Room Integration', () => {
  it('1. enumerates and classifies 100% of real <Route> declarations in src/App.tsx', () => {
    const appRoutes = extractAppRoutePatterns();
    assert.equal(appRoutes.length, 53, `Expected 53 active <Route> declarations in App.tsx, found ${appRoutes.length}`);

    const manifestPatterns = new Set(ROUTE_COVERAGE_MANIFEST.map((e) => e.pattern));
    const missingFromManifest = appRoutes.filter((p) => !manifestPatterns.has(p));
    assert.deepEqual(missingFromManifest, [], `Unclassified routes in App.tsx: ${missingFromManifest.join(', ')}`);

    const appRouteSet = new Set(appRoutes);
    const staleInManifest = ROUTE_COVERAGE_MANIFEST
      .map((e) => e.pattern)
      .filter((p) => !appRouteSet.has(p));
    assert.deepEqual(staleInManifest, [], `Stale manifest routes not in App.tsx: ${staleInManifest.join(', ')}`);

    const report = computeRouteCoverageReport();
    assert.equal(report.activeRouteCount, 53);
    assert.equal(report.spatiallyMappedCount, 47);
    assert.equal(report.authRouteCount, 5);
    assert.equal(report.fallbackRouteCount, 1);
    assert.equal(report.unmappedRouteCount, 1);
    assert.equal(report.displayRegistryValid, true);
    assert.deepEqual(report.errors, []);
  });

  it('2. resolves every classified non-fallback route sample to a valid room and district', () => {
    for (const entry of ROUTE_COVERAGE_MANIFEST) {
      if (entry.classification === 'fallback') continue;
      const dest = resolveCanonicalDestination(entry.samplePath);
      assert.equal(dest.isMapped, true, `${entry.pattern} (${entry.samplePath}) should be mapped`);
      assert.ok(dest.roomId.length > 0, `${entry.pattern} must resolve a roomId`);
      assert.ok(dest.districtId.length > 0, `${entry.pattern} must resolve a districtId`);
      assert.ok(
        NOCTURNE_ENDPOINT_ROOMS.some((r) => r.roomId === dest.roomId),
        `${entry.pattern} resolved unknown roomId ${dest.roomId}`,
      );
      if (entry.classification !== 'spatial-open-concourse') {
        assert.ok(
          dest.displayId !== null,
          `${entry.pattern} (${entry.samplePath}) should resolve a displayId (room: ${dest.roomId})`,
        );
      }
    }
  });

  it('3. validates all 78 world display records with zero duplicates or broken references', () => {
    const validation = validateWorldDisplayRegistry();
    assert.equal(validation.valid, true, validation.errors.join('; '));
    assert.equal(validation.displayCount, 78);
    assert.deepEqual(validation.errors, []);
  });

  it('4. extracts dynamic route parameters (:slug, :username, :chamber) accurately', () => {
    const project = resolveCanonicalDestination('/projects/kestrel-spatial-engine');
    assert.equal(project.routeParams.slug, 'kestrel-spatial-engine');
    assert.equal(project.isMapped, true);

    const org = resolveCanonicalDestination('/organizations/acme-labs');
    assert.equal(org.routeParams.slug, 'acme-labs');

    const guild = resolveCanonicalDestination('/guilds/systems-guild');
    assert.equal(guild.routeParams.slug, 'systems-guild');

    const challenge = resolveCanonicalDestination('/challenges/latency-sprint');
    assert.equal(challenge.routeParams.slug, 'latency-sprint');

    const user = resolveCanonicalDestination('/u/elena-vance');
    assert.equal(user.routeParams.username, 'elena-vance');

    const portfolio = resolveCanonicalDestination('/u/elena-vance/portfolio');
    assert.equal(portfolio.routeParams.username, 'elena-vance');

    const portfolioAlias = resolveCanonicalDestination('/portfolio/elena-vance');
    assert.equal(portfolioAlias.routeParams.username, 'elena-vance');

    const academy = resolveCanonicalDestination('/academy/labs');
    assert.equal(academy.routeParams.chamber, 'labs');
    assert.equal(academy.districtId, 'the-academy');
  });

  it('5. routes /discover?view=roadmap consistently to Observatory across both resolvers', () => {
    const dest = resolveCanonicalDestination('/discover', '?view=roadmap');
    const endpoint = resolveEndpointRoomForUrl('/discover', '?view=roadmap');
    assert.equal(dest.districtId, 'observatory');
    assert.equal(endpoint.districtId, 'observatory');
    assert.equal(dest.roomId, endpoint.roomId);
    assert.equal(dest.roomSelectingParams.view, 'roadmap');
  });

  it('6. handles query-driven parent routes without collapsing distinct room destinations', () => {
    const projOverview = resolveCanonicalDestination('/projects/demo');
    const projTasks = resolveCanonicalDestination('/projects/demo', '?tab=tasks');
    assert.equal(projTasks.roomSelectingParams.tab, 'tasks');
    assert.notEqual(projOverview.routeKey, projTasks.routeKey);

    const dashOpen = resolveCanonicalDestination('/dashboard', '?status=open');
    const dashReview = resolveCanonicalDestination('/dashboard', '?status=in_review');
    assert.equal(dashOpen.roomSelectingParams.status, 'open');
    assert.equal(dashReview.roomSelectingParams.status, 'in_review');
    assert.notEqual(dashOpen.routeKey, dashReview.routeKey);

    const walletDp = resolveCanonicalDestination('/wallet', '?section=dp');
    const walletGaming = resolveCanonicalDestination('/wallet', '?section=gaming');
    assert.equal(walletDp.roomSelectingParams.section, 'dp');
    assert.equal(walletGaming.roomSelectingParams.section, 'gaming');
    assert.notEqual(walletDp.roomId, walletGaming.roomId);

    const gamingBase = resolveCanonicalDestination('/gaming');
    const gamingNysor = resolveCanonicalDestination('/gaming', '?track=nysor');
    assert.equal(gamingNysor.roomSelectingParams.track, 'nysor');
    assert.notEqual(gamingBase.roomId, gamingNysor.roomId);

    const netBase = resolveCanonicalDestination('/network');
    const netMessages = resolveCanonicalDestination('/network', '?tab=messages');
    assert.equal(netMessages.roomSelectingParams.tab, 'messages');
    assert.notEqual(netBase.routeKey, netMessages.routeKey);
  });

  it('7. preserves content-only and unknown query parameters without changing room identity', () => {
    const base = resolveCanonicalDestination('/discover');
    const filtered = resolveCanonicalDestination('/discover', '?q=kestrel&sort=relevance&customFlag=42');
    assert.equal(filtered.roomId, base.roomId);
    assert.equal(filtered.contentOnlyParams.q, 'kestrel');
    assert.equal(filtered.contentOnlyParams.sort, 'relevance');
    assert.equal(filtered.contentOnlyParams.customFlag, '42');
    assert.deepEqual(filtered.roomSelectingParams, {});
    assert.equal(isSameCanonicalRoomDestination('/discover', '/discover?q=kestrel&sort=relevance'), true);

    const action = buildRouteSyncAction(base, filtered);
    assert.equal(action.kind, 'query-only');
    assert.equal(action.shouldTravelCamera, false);
  });

  it('8. resolves shared-room aliases accurately', () => {
    const roadmap = resolveCanonicalDestination('/roadmap');
    const analytics = resolveCanonicalDestination('/analytics');
    assert.equal(analytics.classification, 'shared-room-alias');
    assert.equal(analytics.roomId, roadmap.roomId);

    const userPortfolio = resolveCanonicalDestination('/u/elena-vance/portfolio');
    const aliasPortfolio = resolveCanonicalDestination('/portfolio/elena-vance');
    assert.equal(aliasPortfolio.classification, 'shared-room-alias');
    assert.equal(aliasPortfolio.roomId, userPortfolio.roomId);

    const services = resolveCanonicalDestination('/services');
    const orders = resolveCanonicalDestination('/orders');
    assert.equal(orders.classification, 'shared-room-alias');
    assert.equal(orders.roomId, services.roomId);

    const wallet = resolveCanonicalDestination('/wallet');
    const credits = resolveCanonicalDestination('/credits');
    assert.equal(credits.classification, 'shared-room-alias');
    assert.equal(credits.roomId, wallet.roomId);
  });

  it('9. triggers same-district room travel with sameBuilding=true instead of suppressing or resetting exterior', () => {
    const discover = resolveCanonicalDestination('/discover');
    const createProject = resolveCanonicalDestination('/projects/create');
    assert.equal(discover.districtId, createProject.districtId);
    assert.notEqual(discover.roomId, createProject.roomId);

    const action = buildRouteSyncAction(discover, createProject);
    assert.equal(action.kind, 'same-district-room');
    assert.equal(action.shouldTravelCamera, true);
    assert.equal(action.sameBuilding, true);
    assert.equal(action.targetRoomId, createProject.roomId);
  });

  it('10. triggers cross-district room travel targeting the canonical roomId with sameBuilding=false', () => {
    const discover = resolveCanonicalDestination('/discover');
    const repos = resolveCanonicalDestination('/repositories');
    assert.notEqual(discover.districtId, repos.districtId);

    const action = buildRouteSyncAction(discover, repos);
    assert.equal(action.kind, 'cross-district-room');
    assert.equal(action.shouldTravelCamera, true);
    assert.equal(action.sameBuilding, false);
    assert.equal(action.targetDistrictId, repos.districtId);
    assert.equal(action.targetRoomId, repos.roomId);
  });

  it('11. distinguishes initial direct URL loads cleanly (home stays pure 3D, destination targets room)', () => {
    const home = resolveCanonicalDestination('/');
    const homeAction = buildRouteSyncAction(null, home, { isInitialLoad: true });
    assert.equal(homeAction.kind, 'full-3d-scene');
    assert.equal(homeAction.shouldTravelCamera, false);

    const repos = resolveCanonicalDestination('/repositories');
    const reposAction = buildRouteSyncAction(null, repos, { isInitialLoad: true });
    assert.equal(reposAction.kind, 'cross-district-room');
    assert.equal(reposAction.shouldTravelCamera, true);
    assert.equal(reposAction.targetRoomId, repos.roomId);
  });

  it('12. marks unknown 404 paths as unmapped fallback without camera travel', () => {
    const unknown = resolveCanonicalDestination('/unmapped-sector-xyz');
    assert.equal(unknown.isMapped, false);
    assert.equal(unknown.classification, 'fallback');
    assert.equal(unknown.displayId, null);

    const discover = resolveCanonicalDestination('/discover');
    const action = buildRouteSyncAction(discover, unknown);
    assert.equal(action.kind, 'unmapped-fallback');
    assert.equal(action.shouldTravelCamera, false);
    assert.equal(action.targetDisplayId, null);
  });

  it('13. marks auth-required destinations accurately as advisory metadata without bypassing guards', () => {
    for (const authPath of ['/admin', '/dashboard', '/wallet', '/projects/create', '/settings', '/notifications', '/cloud', '/assistant']) {
      const dest = resolveCanonicalDestination(authPath);
      assert.equal(dest.requiresAuth, true, `${authPath} should set requiresAuth=true`);
    }
    const login = resolveCanonicalDestination('/login');
    assert.equal(login.classification, 'auth');
    assert.equal(login.requiresAuth, false);
  });

  it('14. preserves portal origin on content-only query updates and clears it on room-selecting query switches', () => {
    const ctrl = new PortalTransitionController();
    const discoverDisplay = getWorldDisplayById(resolveCanonicalDestination('/discover').displayId!);
    const walletDisplay = getWorldDisplayById(resolveCanonicalDestination('/wallet', '?section=dp').displayId!);
    assert.ok(discoverDisplay, 'discover display must exist');
    assert.ok(walletDisplay, 'wallet display must exist');

    const pose = {
      position: { x: 0, y: 2, z: 5 },
      target: { x: 0, y: 2, z: 0 },
      fov: 50,
      floorY: 0,
      roomId: discoverDisplay.roomId,
      districtId: discoverDisplay.districtId,
      presetId: 'hud' as const,
    };

    const rect = computeFallbackPortalRect({ left: 0, top: 44, width: 1440, height: 856 });

    // Open discover display and finish transition
    const tx1 = ctrl.beginOpen({
      displayId: discoverDisplay.id,
      originPose: pose,
      targetPose: pose,
      originRect: rect,
      reducedMotion: true,
    });
    assert.ok(tx1 !== null);
    ctrl.markRouteReady(tx1);
    ctrl.completeOpen(tx1);
    assert.equal(ctrl.getSnapshot().state, 'open');

    // Content-only query keeps portal origin intact
    ctrl.syncExternalRouteChange('/discover', '?q=kestrel&sort=popular');
    assert.equal(ctrl.getSnapshot().state, 'open');
    assert.equal(ctrl.getSnapshot().displayId, discoverDisplay.id);

    // Room-selecting query on /discover (?view=roadmap) clears stale portal origin
    ctrl.syncExternalRouteChange('/discover', '?view=roadmap');
    assert.equal(ctrl.getSnapshot().state, 'idle');
    assert.equal(ctrl.getSnapshot().displayId, null);

    // Open wallet display and verify ?section=gaming clears stale origin
    const tx2 = ctrl.beginOpen({
      displayId: walletDisplay.id,
      originPose: pose,
      targetPose: pose,
      originRect: rect,
      reducedMotion: true,
    });
    assert.ok(tx2 !== null);
    ctrl.markRouteReady(tx2);
    ctrl.completeOpen(tx2);
    assert.equal(ctrl.getSnapshot().state, 'open');
    ctrl.syncExternalRouteChange('/wallet', '?section=gaming');
    assert.equal(ctrl.getSnapshot().state, 'idle');
    assert.equal(ctrl.getSnapshot().displayId, null);
  });

  it('15. cancels in-flight portal transition cleanly on mid-transition external navigation', () => {
    const ctrl = new PortalTransitionController();
    const display = getWorldDisplayById(resolveCanonicalDestination('/repositories').displayId!);
    assert.ok(display, 'repositories display must exist');
    const pose = {
      position: { x: 0, y: 2, z: 5 },
      target: { x: 0, y: 2, z: 0 },
      fov: 50,
      floorY: 0,
      roomId: display.roomId,
      districtId: display.districtId,
      presetId: 'hud' as const,
    };
    const tx = ctrl.beginOpen({
      displayId: display.id,
      originPose: pose,
      targetPose: pose,
      originRect: null,
      reducedMotion: false,
    });
    assert.ok(tx !== null);
    assert.equal(ctrl.isActive(), true);
    ctrl.syncExternalRouteChange('/roadmap', '');
    assert.equal(ctrl.isActive(), false);
    assert.equal(ctrl.getSnapshot().state, 'idle');
    assert.equal(ctrl.getSnapshot().displayId, null);
  });

  it('16. keeps resolveMasterplanDistrictForRoute strictly aligned with resolveCanonicalDestination', () => {
    for (const entry of ROUTE_COVERAGE_MANIFEST) {
      if (entry.classification === 'fallback') continue;
      const canonical = resolveCanonicalDestination(entry.samplePath);
      const navDistrict = resolveMasterplanDistrictForRoute(entry.samplePath);
      assert.equal(
        navDistrict,
        canonical.districtId,
        `District mismatch for ${entry.samplePath}: ${navDistrict} vs ${canonical.districtId}`,
      );
    }
    const variants: Array<[string, string]> = [
      ['/discover', '?view=roadmap'],
      ['/projects/demo', '?tab=tasks'],
      ['/dashboard', '?status=in_review'],
      ['/wallet', '?section=gaming'],
      ['/gaming', '?track=nysor'],
      ['/network', '?tab=messages'],
    ];
    for (const [p, s] of variants) {
      assert.equal(
        resolveMasterplanDistrictForRoute(p, s),
        resolveCanonicalDestination(p, s).districtId,
        `Variant mismatch for ${p}${s}`,
      );
    }
  });

  it('17. preserves query/path params through resolveWorldDisplayRoute and removes duplicate room-travel dispatches', () => {
    const projectDisplay = getWorldDisplayById(resolveCanonicalDestination('/projects/demo', '?tab=tasks').displayId!);
    assert.ok(projectDisplay);
    assert.equal(
      resolveWorldDisplayRoute(projectDisplay, {
        pathParams: { slug: 'kestrel-spatial-engine' },
        queryParams: { highlight: 't-12' },
      }),
      '/projects/kestrel-spatial-engine?tab=tasks&highlight=t-12',
    );

    const filesWithoutCompetingDispatch = [
      'src/components/world/ArchitecturalRoomStage.tsx',
      'src/components/world/UnifiedTopBar.tsx',
      'src/components/world/NocturneCollaborationPanel.tsx',
    ];
    for (const relPath of filesWithoutCompetingDispatch) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.equal(
        content.includes('NOCTURNE_ROOM_TRAVEL_EVENT'),
        false,
        `${relPath} should not dispatch competing NOCTURNE_ROOM_TRAVEL_EVENT`,
      );
    }
  });

  it('18. rejects invalid path prefixes and multi-segment unknowns at segment boundaries', () => {
    const invalidUrls = [
      '/communityx',
      '/academyx',
      '/discover2',
      '/walletfoo',
      '/projects/foo/extra',
      '/academy/nonexistent-chamber',
      '/u/alice/unknown',
      '/portfolio/alice/extra',
      '/roadmap/extra',
    ];
    for (const bad of invalidUrls) {
      assert.equal(isRecognizedEndpointUrl(bad), false, `${bad} must NOT be recognized`);
      const dest = resolveCanonicalDestination(bad);
      assert.equal(dest.isMapped, false, `${bad} must resolve unmapped`);
      assert.equal(dest.classification, 'fallback', `${bad} must classify as fallback`);
      assert.equal(dest.displayId, null, `${bad} must not attach a displayId`);
      assert.equal(resolveHeaderRouteLabel(bad), 'Not found', `${bad} header label must not masquerade as Home`);
    }

    assert.equal(isRecognizedEndpointUrl('/community'), true);
    assert.equal(isRecognizedEndpointUrl('/academy'), true);
    assert.equal(isRecognizedEndpointUrl('/academy/labs'), true);
    assert.equal(isRecognizedEndpointUrl('/discover?view=roadmap'), true);
    assert.equal(isRecognizedEndpointUrl('/discoverx?view=roadmap'), false);
    assert.equal(isSameCanonicalRoomDestination('/discover#top', '/discover?q=demo'), true);
  });

  it('19. requires concrete context before resolving dynamic route templates and omits them from generic navigation', () => {
    const dynamicRooms = NOCTURNE_ENDPOINT_ROOMS.filter((r) => isDynamicRouteTemplate(r.route));
    assert.ok(dynamicRooms.length >= 10, 'Expected dynamic template rooms in registry');

    for (const rm of dynamicRooms) {
      assert.equal(
        resolveDynamicRouteWithContext(rm),
        null,
        `Dynamic room ${rm.roomId} (${rm.route}) must return null without context`,
      );
    }

    const tasksRoom = NOCTURNE_ENDPOINT_ROOMS.find((r) => r.endpointId === 'project-tasks')!;
    assert.equal(
      resolveDynamicRouteWithContext(tasksRoom, { projectSlug: 'alpha-build' }),
      '/projects/alpha-build?tab=tasks',
    );
    const profileRoom = NOCTURNE_ENDPOINT_ROOMS.find((r) => r.endpointId === 'profile')!;
    assert.equal(resolveDynamicRouteWithContext(profileRoom, { username: 'elena' }), '/u/elena');

    const genericProjectDoorways = getUniqueNavigableDistrictRooms('project-district', 20);
    for (const { room, route } of genericProjectDoorways) {
      assert.equal(isDynamicRouteTemplate(room.route), false, `Generic doorway leaked dynamic room ${room.roomId}`);
      assert.equal(route, room.route);
    }

    const contextualProjectDoorways = getUniqueNavigableDistrictRooms('project-district', 20, {
      projectSlug: 'alpha-build',
    });
    assert.ok(
      contextualProjectDoorways.some((d) => d.route === '/projects/alpha-build?tab=tasks'),
      'Contextual doorways should resolve concrete project tabs',
    );
  });

  it('20. keeps /academy, /academy/:chamber, and /roadmap classification consistent across all resolvers', () => {
    const academy = resolveCanonicalDestination('/academy');
    const labs = resolveCanonicalDestination('/academy/labs');
    assert.equal(academy.classification, 'spatial-room');
    assert.equal(labs.classification, 'spatial-room');
    assert.ok(academy.displayId, '/academy must have a display anchor matching spatial-room');
    assert.ok(labs.displayId, '/academy/labs must have a display anchor');
    assert.equal(academy.districtId, 'the-academy');
    assert.equal(labs.districtId, 'the-academy');
    assert.equal(academy.spatialLocation.activeWorkspace, 'academy-chamber');
    assert.equal(labs.spatialLocation.activeWorkspace, 'academy-chamber');

    const badChamber = resolveCanonicalDestination('/academy/not-a-real-chamber');
    assert.equal(badChamber.isMapped, false);
    assert.equal(badChamber.spatialLocation.isAcademy, false);
    assert.equal(badChamber.spatialLocation.activeWorkspace, 'room-stage');

    assert.equal(getDistrictForRoute('/roadmap'), 'discover');
    assert.equal(getDistrictForRoute('/analytics'), 'discover');
  });

  it('21. resolves Academy to focused-workspace presentation while keeping standard rooms on architectural-display', () => {
    const academyOpen = resolveSurfacePresentation({
      districtId: 'the-academy',
      workspaceMode: 'destination',
      isProjectSanctuary: false,
    });
    assert.equal(academyOpen, 'focused-workspace');

    const academyExplore = resolveSurfacePresentation({
      districtId: 'the-academy',
      workspaceMode: 'explore',
      isProjectSanctuary: false,
    });
    assert.equal(academyExplore, 'spatial-3d');

    const discoverOpen = resolveSurfacePresentation({
      districtId: 'project-district',
      workspaceMode: 'destination',
      isProjectSanctuary: false,
    });
    assert.equal(discoverOpen, 'hybrid');

    const observatoryOpen = resolveSurfacePresentation({
      districtId: 'observatory',
      workspaceMode: 'destination',
      isProjectSanctuary: false,
    });
    assert.equal(observatoryOpen, 'architectural-display');

    const home = resolveSurfacePresentation({
      districtId: 'central-nexus',
      workspaceMode: 'explore',
      isProjectSanctuary: false,
    });
    assert.equal(home, 'spatial-3d');
  });

  it('22. coordinates in-room display activation, portal open, close, and exact origin pose restoration', () => {
    const displayCtrl = new WorldDisplayController();
    const portalCtrl = new PortalTransitionController();
    const unbind = bindPortalAndDisplayControllers(portalCtrl, displayCtrl);
    const cameraActions: Array<{ action: string; z: number | undefined; preset: string | undefined }> = [];
    const unsubCam = portalCtrl.onCameraAction((act) => {
      cameraActions.push({
        action: act.action,
        z: act.targetPose?.position.z,
        preset: act.targetPose?.presetId,
      });
    });

    const display = getWorldDisplayById(resolveCanonicalDestination('/repositories').displayId!);
    assert.ok(display, 'repositories display must exist');

    const originPose = {
      position: { x: 12, y: 2.2, z: 18 },
      target: { x: 12, y: 2.0, z: 10 },
      fov: 52,
      floorY: 0,
      roomId: display.roomId,
      districtId: display.districtId,
      presetId: 'entry' as const,
    };
    const targetPose = {
      ...originPose,
      position: { x: 12, y: 2.1, z: 13 },
      presetId: 'hud' as const,
    };
    const rect = computeFallbackPortalRect({ left: 0, top: 44, width: 1440, height: 856 });

    // Activate real display first -> portal begins open
    const sel = displayCtrl.selectDisplay(display.id, { source: 'pointer' });
    assert.ok(sel !== null);
    assert.equal(displayCtrl.getSnapshot().activeDisplayId, display.id);

    const tx = portalCtrl.beginOpen({
      displayId: display.id,
      originRoute: '/repositories',
      originPose,
      targetPose,
      originRect: rect,
      reducedMotion: true,
      requirePhysicalOrigin: true,
    });
    assert.ok(tx !== null);
    assert.equal(portalCtrl.getSnapshot().roomId, display.roomId);
    assert.equal(portalCtrl.getSnapshot().originRoute, '/repositories');

    portalCtrl.markRouteReady(tx);
    portalCtrl.completeOpen(tx);
    assert.equal(portalCtrl.getSnapshot().state, 'open');
    assert.equal(displayCtrl.getSnapshot().selectedDisplayId, display.id);

    // Close portal -> returns camera to exact originPose and clears active display
    const closeTx = portalCtrl.beginClose({ reducedMotion: false });
    assert.ok(closeTx !== null);
    assert.equal(portalCtrl.getSnapshot().originRoute, null);
    assert.equal(portalCtrl.getSnapshot().destinationRoute, '/repositories');
    assert.equal(portalCtrl.getSnapshot().roomId, display.roomId);
    assert.equal(portalCtrl.getSnapshot().originPose?.position.z, 18);
    assert.equal(portalCtrl.getSnapshot().originPose?.presetId, 'entry');

    assert.equal(portalCtrl.startReturning(closeTx), true);
    const returnAction = cameraActions.find((a) => a.action === 'return');
    assert.ok(returnAction, 'expected return camera action');
    assert.equal(returnAction.z, 18);
    assert.equal(returnAction.preset, 'entry');

    assert.equal(portalCtrl.completeReturn(closeTx), true);
    assert.equal(portalCtrl.getSnapshot().state, 'idle');
    assert.equal(portalCtrl.getSnapshot().displayId, null);
    assert.equal(displayCtrl.getSnapshot().selectedDisplayId, null);

    unsubCam();
    unbind();
  });
});
