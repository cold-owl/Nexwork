import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOCTURNE_ASSET_MANIFEST,
  NOCTURNE_SHORTCUTS,
  getNearestProximityPrompt,
  resolveWorldCollisions,
} from './nocturneAssets';
import { WORLD_DISTRICTS } from './spatialWorld';
import { STREAMING_CELL_SIZE_M, STREAMING_GRID_COLS, STREAMING_GRID_ROWS } from './worldStreaming';

test('asset manifest lists complete procedural entries with zero external HTTP URLs', () => {
  assert.ok(NOCTURNE_ASSET_MANIFEST.length >= 8);
  const ids = new Set(NOCTURNE_ASSET_MANIFEST.map((item) => item.id));
  assert.equal(ids.size, NOCTURNE_ASSET_MANIFEST.length);

  const streaming = NOCTURNE_ASSET_MANIFEST.find((item) => item.id === 'sys-world-streaming-grid');
  assert.ok(streaming, 'Spatial streaming engine must be present in the asset manifest');
  assert.equal(
    streaming!.resolutionOrScale,
    `${STREAMING_GRID_COLS * STREAMING_GRID_ROWS} cells (${STREAMING_CELL_SIZE_M}×${STREAMING_CELL_SIZE_M}m, ${STREAMING_GRID_COLS}×${STREAMING_GRID_ROWS} grid) + building sub-cells`,
    'Asset manifest must describe the live streaming grid, not a stale historical layout',
  );

  for (const item of NOCTURNE_ASSET_MANIFEST) {
    assert.equal(item.source, 'procedural-in-repo');
    assert.ok(item.license.length > 0);
    assert.ok(
      !/cc0|public[- ]domain/i.test(item.license),
      `Unsupported public-domain/CC0 claim found in manifest item ${item.id}: ${item.license}`,
    );
    assert.ok(item.resolutionOrScale.length > 0);
    assert.ok(!/https?:\/\//i.test(item.notes), `No external URLs allowed in manifest item ${item.id}`);
  }
});

test('resolveWorldCollisions slides smoothly around single and overlapping circular colliders', () => {
  const colliders = [
    { id: 'c1', x: 0, z: 0, radius: 4 },
    { id: 'c2', x: 6, z: 0, radius: 4 },
  ];

  // Clear position stays untouched
  const clear = resolveWorldCollisions(20, 20, colliders, 1.5);
  assert.equal(clear.collided, false);
  assert.equal(clear.x, 20);
  assert.equal(clear.z, 20);

  // Inside c1 pushes cleanly outward past radius + clearance
  const inside = resolveWorldCollisions(1, 0, colliders.slice(0, 1), 1.5);
  assert.equal(inside.collided, true);
  assert.ok(Math.hypot(inside.x, inside.z) >= 5.49);

  // Exact origin degenerates safely without NaN
  const exact = resolveWorldCollisions(0, 0, colliders.slice(0, 1), 1.5);
  assert.equal(exact.collided, true);
  assert.ok(Number.isFinite(exact.x) && Number.isFinite(exact.z));
  assert.ok(Math.hypot(exact.x, exact.z) >= 5.49);
});

test('getNearestProximityPrompt skips current district and surfaces nearest landmark within threshold', () => {
  const nearWallet = getNearestProximityPrompt(-16, 20, WORLD_DISTRICTS, 'home');
  assert.ok(nearWallet);
  assert.equal(nearWallet.districtId, 'wallet');
  assert.equal(nearWallet.actionLabel, 'Enter Wallet & Economy');

  // Inside current district returns null
  assert.equal(getNearestProximityPrompt(0, 0, WORLD_DISTRICTS, 'home'), null);

  // Far out in empty horizon returns null
  assert.equal(getNearestProximityPrompt(90, 90, WORLD_DISTRICTS, 'home'), null);
});

test('NOCTURNE_SHORTCUTS covers movement, navigation, and application without duplicate keys', () => {
  const keys = NOCTURNE_SHORTCUTS.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(NOCTURNE_SHORTCUTS.some((s) => s.group === 'Movement' && s.key.includes('Shift')));
  assert.ok(NOCTURNE_SHORTCUTS.some((s) => s.group === 'Navigation' && s.key.includes('O / G')));
  assert.ok(NOCTURNE_SHORTCUTS.some((s) => s.group === 'Application' && s.key.includes('Ctrl')));
});
