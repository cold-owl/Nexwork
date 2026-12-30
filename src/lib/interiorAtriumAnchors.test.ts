import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DISTRICT_ARCHITECTURE_SPECS } from './nocturneChoreography';
import { WORLD_SHORTCUT_DEFINITIONS } from './worldShortcutRegistry';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';
import {
  formatArchitecturalKindLabel,
  isSameChoreographyForHud,
  isValidAnchorFocusRoute,
  resolveInteriorAtriumSnapshot,
  shouldShowInteriorAtriumBays,
} from './interiorAtriumAnchors';
import { InteriorAtriumBaysMenu } from '../components/world/InteriorAtriumBaysMenu';
import { buildRoomHudStateSnapshot } from './spatialRoomHud';
import { resolveContextualHudActions } from './spatialRoomHudActions';
import { UniversalRoomHudView } from '../components/world/UniversalRoomHud';

const noop = () => {};

test('1. All 9 districts expose valid interior atrium anchors, kind labels, and safe focus routes', () => {
  assert.equal(MASTERPLAN_DISTRICTS.length, 9);
  let totalAnchors = 0;

  for (const district of MASTERPLAN_DISTRICTS) {
    const spec = DISTRICT_ARCHITECTURE_SPECS[district.id];
    assert.ok(spec.anchors.length >= 2, `Expected >=2 anchors for ${district.id}`);
    totalAnchors += spec.anchors.length;

    const snap = resolveInteriorAtriumSnapshot({
      roomDistrictId: district.id,
      inBuilding: true,
      worldFallback: false,
      choreography: {
        state: 'engage',
        districtId: district.id,
        anchorId: spec.anchors[0].id,
      },
    });
    assert.ok(snap, `Expected snapshot for ${district.id}`);
    assert.equal(snap.districtId, district.id);
    assert.equal(snap.activeAnchorId, spec.anchors[0].id);
    assert.equal(snap.anchors.length, spec.anchors.length);
    for (const anchor of snap.anchors) {
      assert.ok(formatArchitecturalKindLabel(anchor.kind).length > 0);
      assert.equal(
        isValidAnchorFocusRoute(anchor.focusRoute),
        true,
        `Invalid focusRoute "${anchor.focusRoute}" on ${anchor.id}`,
      );
    }
  }

  assert.ok(totalAnchors >= 20, `Expected >=20 total anchors, got ${totalAnchors}`);
});

test('2. Interior atrium bay visibility and stale anchor guards behave deterministically', () => {
  // Hidden outdoors and in WebGL fallback
  assert.equal(
    shouldShowInteriorAtriumBays({
      inBuilding: false,
      worldFallback: false,
      choreographyDistrictId: null,
      roomDistrictId: 'project-district',
      choreographyState: 'explore',
    }),
    false,
  );
  assert.equal(
    shouldShowInteriorAtriumBays({
      inBuilding: true,
      worldFallback: true,
      choreographyDistrictId: 'project-district',
      roomDistrictId: 'project-district',
      choreographyState: 'engage',
    }),
    false,
  );

  // Visible inside a building or during active interior choreography
  assert.equal(
    shouldShowInteriorAtriumBays({
      inBuilding: true,
      worldFallback: false,
      choreographyDistrictId: null,
      roomDistrictId: 'the-academy',
      choreographyState: 'explore',
    }),
    true,
  );

  // Stale anchorId from a different district is ignored cleanly
  const mismatched = resolveInteriorAtriumSnapshot({
    roomDistrictId: 'task-court',
    inBuilding: true,
    worldFallback: false,
    choreography: {
      state: 'engage',
      districtId: 'task-court',
      anchorId: 'academy-mentor',
    },
  });
  assert.ok(mismatched);
  assert.equal(mismatched.activeAnchorId, null);

  // Route validator rejects empty, protocol-relative, and parameterized routes
  assert.equal(isValidAnchorFocusRoute(undefined), false);
  assert.equal(isValidAnchorFocusRoute('//evil.example'), false);
  assert.equal(isValidAnchorFocusRoute('/projects/:slug'), false);
  assert.equal(isValidAnchorFocusRoute('/academy/labs'), true);

  // Coalescer avoids unnecessary HUD rerenders
  assert.equal(
    isSameChoreographyForHud(
      { state: 'engage', districtId: 'the-academy', anchorId: 'academy-labs' },
      { state: 'engage', districtId: 'the-academy', anchorId: 'academy-labs' },
    ),
    true,
  );
  assert.equal(
    isSameChoreographyForHud(
      { state: 'engage', districtId: 'the-academy', anchorId: 'academy-labs' },
      { state: 'engage', districtId: 'the-academy', anchorId: 'academy-mentor' },
    ),
    false,
  );
});

test('3. InteriorAtriumBaysMenu and UniversalRoomHudView render bay selector cleanly without duplicating controls', () => {
  const snapshot = resolveInteriorAtriumSnapshot({
    roomDistrictId: 'the-academy',
    inBuilding: true,
    worldFallback: false,
    choreography: {
      state: 'engage',
      districtId: 'the-academy',
      anchorId: 'academy-labs',
    },
  });
  assert.ok(snapshot);

  const menuHtml = renderToStaticMarkup(
    createElement(InteriorAtriumBaysMenu, {
      snapshot,
      open: true,
      motionClass: 'transition-none',
      focusClass: '',
      toggleRef: { current: null },
      onToggle: noop,
      onSelectAnchor: noop,
      onOpenAnchorRoute: noop,
    }),
  );
  assert.ok(menuHtml.includes('data-testid="hud-atrium-bays-toggle"'));
  assert.ok(menuHtml.includes('data-testid="hud-atrium-bays-menu"'));
  assert.ok(menuHtml.includes('data-testid="hud-atrium-anchor-academy-labs"'));
  assert.ok(menuHtml.includes('aria-current="location"'));
  assert.ok(menuHtml.includes('data-testid="hud-atrium-anchor-open-academy-labs"'));
  assert.ok(menuHtml.includes('Learning Wing'));
  assert.equal(menuHtml.includes('Exit interior'), false);

  const hudState = buildRoomHudStateSnapshot({ roomId: 'ac-labs', viewportWidth: 1440 });
  assert.ok(hudState);
  const contextualActions = resolveContextualHudActions({ roomId: 'ac-labs', inBuilding: true });
  assert.ok(contextualActions);

  const withBays = renderToStaticMarkup(
    createElement(UniversalRoomHudView, {
      hudState,
      contextualActions,
      interiorAtrium: snapshot,
      realtimeLabel: 'Local',
      portalLabel: 'Idle',
      defaultMenuOpen: true,
      onCameraPreset: noop,
      onTravelRoom: noop,
      onSwitchFloor: noop,
      onReturnBuilding: noop,
      onReturnAtlas: noop,
      onExecuteContextualAction: noop,
      onSelectInteriorAnchor: noop,
      onOpenAnchorRoute: noop,
    }),
  );
  assert.ok(withBays.includes('data-testid="hud-atrium-bays-menu"'));
  assert.ok(withBays.includes('data-testid="hud-atrium-anchor-academy-labs"'));

  const withoutBays = renderToStaticMarkup(
    createElement(UniversalRoomHudView, {
      hudState,
      contextualActions,
      interiorAtrium: null,
      realtimeLabel: 'Local',
      portalLabel: 'Idle',
      defaultMenuOpen: true,
      onCameraPreset: noop,
      onTravelRoom: noop,
      onSwitchFloor: noop,
      onReturnBuilding: noop,
      onReturnAtlas: noop,
      onExecuteContextualAction: noop,
    }),
  );
  assert.equal(withoutBays.includes('data-testid="hud-atrium-bays-menu"'), false);
});

test('4. Recovered legacy features keep clean architectural ownership with zero duplicate systems', () => {
  const appLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
  const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const hudSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'), 'utf8');
  const overlaySrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'), 'utf8');
  const topBarSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');
  const canvasSrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'), 'utf8');

  // Legacy monolithic HUD remains completely unmounted.
  assert.equal(appLayoutSrc.includes('IllustratedSpatialHud'), false);
  assert.equal(appSrc.includes('IllustratedSpatialHud'), false);

  // AppLayout provides hudHidden recovery button.
  assert.ok(appLayoutSrc.includes('data-testid="restore-hud-button"'));
  assert.ok(appLayoutSrc.includes('setHudHidden(false)'));

  // UniversalRoomHud wires real choreography state + anchor event without duplicating transitions/prompts.
  assert.ok(hudSrc.includes('NOCTURNE_CHOREOGRAPHY_STATE_EVENT'));
  assert.ok(hudSrc.includes('NOCTURNE_INTERIOR_ANCHOR_EVENT'));
  assert.equal(hudSrc.includes('NOCTURNE_TRANSITION_EVENT'), false);
  assert.equal(hudSrc.includes('NOCTURNE_INTERACT_EVENT'), false);
  assert.equal(hudSrc.includes('elevator-cabin-panel'), false);
  assert.ok(hudSrc.includes('data-testid="hud-shortcuts-section"'));
  assert.ok(hudSrc.includes('getShortcutLegend('));
  const worldShortcutLabels = WORLD_SHORTCUT_DEFINITIONS
    .filter((definition) => definition.scope === 'world')
    .map((definition) => definition.label);
  for (const label of ['Move', 'Move (alt)', 'Sprint / Boost', 'Jump', 'Dash', 'Drive / Walk', 'Interact']) {
    assert.ok(worldShortcutLabels.includes(label), `Missing authoritative HUD shortcut label: ${label}`);
  }

  // SpatialWorldCanvas safely interrupts prior glides and saves Return history on anchor jumps.
  const anchorFnMatch = canvasSrc.match(/const onInteriorAnchor =[\s\S]*?scheduleTick\(\);\s*\};/);
  assert.ok(anchorFnMatch, 'Expected onInteriorAnchor handler in SpatialWorldCanvas.tsx');
  assert.ok(anchorFnMatch[0].includes('activeCinematicEntry = null;'));
  assert.ok(anchorFnMatch[0].includes('activeAtlasTrajectory = null;'));
  assert.ok(anchorFnMatch[0].includes('activePresetTransition = null;'));
  assert.ok(anchorFnMatch[0].includes('pushCameraHistory();'));
  assert.ok(anchorFnMatch[0].includes('emitCameraState(false);'));

  // SpatialWorldOverlay restores reticle, distanceM, and active/moving elevator floor without open-workspace.
  assert.ok(overlaySrc.includes('data-testid="exploration-reticle"'));
  assert.ok(overlaySrc.includes('distanceM.toFixed(1)'));
  assert.ok(overlaySrc.includes('aria-current={isCurrent ? \'location\' : undefined}'));
  assert.equal(overlaySrc.includes("type: 'open-workspace'"), false);

  // UnifiedTopBar restores explicit App vs Room choice strictly via openAppRoute / WorldContext.
  assert.ok(topBarSrc.includes('data-testid={`switcher-open-app-${rm.roomId}`}'));
  assert.ok(topBarSrc.includes('onClick={() => openAppRoute(targetRoute)}'));
  assert.equal(topBarSrc.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'), false);
  assert.equal(topBarSrc.includes('NOCTURNE_ROOM_TRAVEL_EVENT'), false);
});
