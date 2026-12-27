import test from 'node:test';
import assert from 'node:assert/strict';
import { queryUnifiedWorld } from './unifiedSearch';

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
