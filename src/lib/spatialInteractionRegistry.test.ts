import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canActivateRegistryEntry,
  formatEconomyBoundaryLabel,
  getInteractablesByDistrict,
  getRegistryEntryById,
  getSpatialInteractionRegistry,
  resolveInteractionVisualState,
} from './spatialInteractionRegistry';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry';

test('interaction registry indexes all 78 room workstations with unique IDs and accessibility labels', () => {
  const entries = getSpatialInteractionRegistry();
  const ids = new Set<string>();
  for (const e of entries) {
    assert.ok(!ids.has(e.id), `duplicate interactable id: ${e.id}`);
    ids.add(e.id);
    assert.ok(e.label.length > 0, `missing label for ${e.id}`);
    assert.ok(e.accessibilityLabel.length > 0, `missing aria label for ${e.id}`);
    assert.ok(e.reachM > 0, `invalid reach for ${e.id}`);
  }
  const workstations = entries.filter((e) => e.type === 'workstation' && e.id.startsWith('ws:'));
  assert.equal(workstations.length, NOCTURNE_ENDPOINT_ROOMS.length);
});

test('every Exchange room workstation preserves strict economy boundary metadata', () => {
  const exchangeItems = getInteractablesByDistrict('exchange').filter((e) => e.id.startsWith('ws:'));
  const dp = exchangeItems.find((e) => e.roomId === 'ex-dp-ledger');
  const pr = exchangeItems.find((e) => e.roomId === 'ex-pr-chamber');
  const commerce = exchangeItems.find((e) => e.roomId === 'ex-commerce-counter');
  assert.equal(dp?.economyBoundary, 'dp-spendable');
  assert.equal(pr?.economyBoundary, 'pr-non-spendable');
  assert.equal(commerce?.economyBoundary, 'commerce-real-money');
  assert.ok(formatEconomyBoundaryLabel(dp?.economyBoundary ?? null)?.includes('Non-Cash'));
  assert.ok(formatEconomyBoundaryLabel(commerce?.economyBoundary ?? null)?.includes('Separate Currency'));
});

test('interaction registry enforces authentication and moderator/admin gating accurately', () => {
  const settingsWs = getRegistryEntryById('ws:cn-settings-suite');
  assert.ok(settingsWs);
  assert.equal(canActivateRegistryEntry(settingsWs, { isAuthenticated: false }).allowed, false);
  assert.equal(canActivateRegistryEntry(settingsWs, { isAuthenticated: true }).allowed, true);

  const adminWs = getRegistryEntryById('ws:cn-admin-ops');
  assert.ok(adminWs);
  assert.equal(canActivateRegistryEntry(adminWs, { isAuthenticated: true, platformRole: 'user' }).allowed, false);
  assert.equal(canActivateRegistryEntry(adminWs, { isAuthenticated: true, platformRole: 'admin' }).allowed, true);
});

test('visual state resolver prioritizes error, disabled, loading, completed, selected, focus, hover, idle', () => {
  assert.equal(resolveInteractionVisualState({ hovered: true, selected: true, focused: true, error: true }), 'error');
  assert.equal(resolveInteractionVisualState({ hovered: true, selected: true, focused: false, disabled: true }), 'disabled');
  assert.equal(resolveInteractionVisualState({ hovered: true, selected: false, focused: false, loading: true }), 'loading');
  assert.equal(resolveInteractionVisualState({ hovered: false, selected: false, focused: false, completed: true }), 'completed');
  assert.equal(resolveInteractionVisualState({ hovered: false, selected: true, focused: false }), 'selected');
  assert.equal(resolveInteractionVisualState({ hovered: true, selected: false, focused: false }), 'hover');
  assert.equal(resolveInteractionVisualState({ hovered: false, selected: false, focused: false }), 'idle');
});
