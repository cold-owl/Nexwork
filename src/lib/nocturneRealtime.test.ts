import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WS_PAYLOAD_BYTES,
  NOCTURNE_WS_PATH,
  PRESENCE_TTL_MS,
  checkSlidingWindowRateLimit,
  clampCoord,
  extractProjectSlugFromScope,
  interpolateAngle,
  isAllowedWsOrigin,
  isPresenceFresh,
  isPublicRoomScope,
  isSafeInternalRoute,
  isValidRoomScope,
  parseAndValidateClientMessage,
  sanitizeRealtimeText,
} from './nocturneRealtime.ts';

describe('NOCTURNE Phase 4 — Real-Time Protocol & Safety Helpers', () => {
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

  it('validates exact Origin allowlists and rejects null, wildcard, missing, or cross-origin values', () => {
    const allow = ['https://app.draftwork.example', 'http://localhost:3000'];
    assert.equal(isAllowedWsOrigin('https://app.draftwork.example', allow), 'https://app.draftwork.example');
    assert.equal(isAllowedWsOrigin('http://localhost:3000', allow), 'http://localhost:3000');
    assert.equal(isAllowedWsOrigin('https://app.draftwork.example/', allow), null);
    assert.equal(isAllowedWsOrigin('https://evil.example', allow), null);
    assert.equal(isAllowedWsOrigin('null', allow), null);
    assert.equal(isAllowedWsOrigin('*', allow), null);
    assert.equal(isAllowedWsOrigin(undefined, allow), null);
    assert.equal(isAllowedWsOrigin('javascript:alert(1)', allow), null);
  });

  it('enforces payload size limits and strict schema validation on client messages', () => {
    const huge = JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: 'a'.repeat(MAX_WS_PAYLOAD_BYTES + 10) });
    assert.equal(parseAndValidateClientMessage(huge).ok, false);
    assert.equal(parseAndValidateClientMessage('{not json').ok, false);
    assert.equal(parseAndValidateClientMessage('[]').ok, false);
    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'admin:nuke' })).ok, false);
    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'room:chat', roomScope: 'admin:bad', text: 'hi' })).ok, false);
    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: '   ' })).ok, false);

    const okChat = parseAndValidateClientMessage(
      JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: 'Hello <b>team</b>' }),
    );
    assert.equal(okChat.ok, true);
    if (okChat.ok && okChat.message.type === 'room:chat') {
      assert.equal(okChat.message.text, 'Hello bteam/b');
    }

    const okHb = parseAndValidateClientMessage(JSON.stringify({ type: 'presence:heartbeat' }));
    assert.equal(okHb.ok, true);
  });

  it('blocks unsafe invite routes and enforces sliding-window rate limits + presence freshness', () => {
    assert.equal(isSafeInternalRoute('/projects/alpha'), '/projects/alpha');
    assert.equal(isSafeInternalRoute('//evil.com/phish'), '/');
    assert.equal(isSafeInternalRoute('https://evil.com'), '/');
    assert.equal(isSafeInternalRoute('/bad\\path'), '/');

    let window: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = checkSlidingWindowRateLimit(window, 1000 + i * 100, 1000, 3);
      assert.equal(r.allowed, true);
      window = r.nextTimestamps;
    }
    const blocked = checkSlidingWindowRateLimit(window, 1400, 1000, 3);
    assert.equal(blocked.allowed, false);
    const recovered = checkSlidingWindowRateLimit(blocked.nextTimestamps, 2500, 1000, 3);
    assert.equal(recovered.allowed, true);

    assert.equal(isPresenceFresh(1000, 1000 + PRESENCE_TTL_MS), true);
    assert.equal(isPresenceFresh(1000, 1000 + PRESENCE_TTL_MS + 1), false);
    assert.equal(isPresenceFresh(0, 5000), false);
  });
});
