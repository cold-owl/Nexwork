import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOCTURNE_WS_PATH,
  clampCoord,
  extractProjectSlugFromScope,
  interpolateAngle,
  isPublicRoomScope,
  isValidRoomScope,
  sanitizeRealtimeText,
} from './nocturneRealtime.ts';

describe('NOCTURNE Phase 6 — Real-Time Protocol & Safety Helpers', () => {
  it('validates room scopes and extracts project slugs strictly', () => {
    assert.equal(NOCTURNE_WS_PATH, '/ws/nocturne');
    assert.equal(isValidRoomScope('public:central-nexus'), true);
    assert.equal(isValidRoomScope('project:kestrel-spatial-engine'), true);
    assert.equal(isValidRoomScope('admin:secret'), false);
    assert.equal(isValidRoomScope('project:../traversal'), false);
    assert.equal(isValidRoomScope(''), false);

    assert.equal(isPublicRoomScope('public:archive'), true);
    assert.equal(isPublicRoomScope('project:alpha'), false);
    assert.equal(extractProjectSlugFromScope('project:alpha-1'), 'alpha-1');
    assert.equal(extractProjectSlugFromScope('public:commons'), null);
  });

  it('sanitizes chat and status text against HTML tags and control characters', () => {
    const clean = sanitizeRealtimeText('  <b>Hello</b>\u0000 world!  ', 16);
    assert.equal(clean, 'bHello/b  world!');
    assert.ok(!clean.includes('<') && !clean.includes('>'));
    assert.ok(clean.length <= 16);
  });

  it('clamps non-finite and out-of-range coordinates safely', () => {
    assert.equal(clampCoord(Number.NaN), 0);
    assert.equal(clampCoord(99999), 3200);
    assert.equal(clampCoord(-99999), -3200);
    assert.equal(clampCoord(12.34567), 12.346);
  });

  it('interpolates yaw angles across the +/-PI seam smoothly', () => {
    const next = interpolateAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    assert.ok(Math.abs(Math.abs(next) - Math.PI) < 0.01);
  });
});
