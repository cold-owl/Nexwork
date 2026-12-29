import test from 'node:test';
import assert from 'node:assert/strict';
import { isPhysicalSearchResult, queryUnifiedWorld } from './unifiedSearch';

test('empty query returns core spatial locations first', () => {
  const results = queryUnifiedWorld('');
  assert.ok(results.length >= 9);
  assert.equal(results[0]?.group, 'Location');
  assert.ok(results.some((r) => r.route === '/academy'));
  assert.ok(results.some((r) => r.route === '/discover'));
});

test('searching "academy" prioritizes Academy location and wings without duplicate routes', () => {
  const results = queryUnifiedWorld('academy');
  assert.ok(results.length > 0);
  assert.equal(results[0]?.route, '/academy');
  const seen = new Set<string>();
  for (const r of results) {
    const key = `${r.label.toLowerCase()}|${r.route ?? r.id}`;
    assert.ok(!seen.has(key), `duplicate search item found: ${key}`);
    seen.add(key);
  }
});

test('searching "privacy" surfaces the Archive privacy charter route', () => {
  const results = queryUnifiedWorld('privacy');
  assert.ok(results.some((r) => r.route === '/privacy'));
});

test('searching "wallet" or "dp" surfaces isolated non-cash DP ledger', () => {
  const results = queryUnifiedWorld('dp');
  assert.ok(results.some((r) => r.route === '/wallet?section=dp'));
});

test('searching architecture topic finds clean architecture diagram route', () => {
  const results = queryUnifiedWorld('clean architecture');
  assert.ok(results.some((r) => r.group === 'Architecture' && r.route?.startsWith('/academy/architecture')));
});

test('physical search results preserve roomId, buildingId, and Observatory district resolution', () => {
  const roadmapResults = queryUnifiedWorld('roadmaps');
  const roadmapHit = roadmapResults.find((r) => r.route === '/roadmap');
  assert.ok(roadmapHit);
  assert.equal(isPhysicalSearchResult(roadmapHit), true);
  assert.equal(roadmapHit.districtId, 'observatory');
  assert.ok(roadmapHit.roomId);
  assert.ok(roadmapHit.buildingId);
  assert.equal(
    roadmapResults.some((r) => r.route === '/discover' && r.roomId === 'ob-roadmap-hall'),
    false,
    'dynamic project roadmap room must not masquerade as /discover in generic search',
  );

  const academyLabHit = queryUnifiedWorld('labs').find((r) => r.group === 'Academy');
  assert.ok(academyLabHit);
  assert.equal(isPhysicalSearchResult(academyLabHit), true);
  assert.equal(academyLabHit.districtId, 'the-academy');
  assert.ok(academyLabHit.roomId);

  const actionHit = queryUnifiedWorld('settings').find((r) => r.group === 'Action');
  assert.ok(actionHit);
  assert.equal(isPhysicalSearchResult(actionHit), false);
});

