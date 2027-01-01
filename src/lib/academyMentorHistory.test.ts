import assert from 'node:assert/strict';
import test from 'node:test';
import type { MentorMessageRecord } from './academy.ts';
import {
  MENTOR_HISTORY_DEFAULT_LIMIT,
  MENTOR_HISTORY_MAX_LIMIT,
  MENTOR_VISIBLE_WINDOW_STEP,
  buildMentorAssistantTimestamp,
  buildMentorHistoryPage,
  decodeMentorCursor,
  encodeMentorCursor,
  mergeMentorMessages,
  parseMentorHistoryQueryParams,
  resolveMentorProviderStatus,
  sliceVisibleMentorWindow,
} from './academyMentorHistory.ts';

function msg(
  id: string,
  role: 'user' | 'assistant',
  createdAt: string,
  content = `${role}:${id}`,
  isLiveAi = false,
): MentorMessageRecord {
  return {
    id,
    role,
    content,
    lessonId: null,
    provider: role === 'user' ? 'learner' : isLiveAi ? 'Gemini' : 'Local Socratic Teacher',
    isLiveAi,
    createdAt,
  };
}

test('Mentor cursor round-trips valid keys and rejects malformed input', () => {
  const encoded = encodeMentorCursor({ createdAt: '2026-12-30T10:15:30.123Z', id: 'msg_abc12345' });
  assert.deepEqual(decodeMentorCursor(encoded), {
    createdAt: '2026-12-30T10:15:30.123Z',
    id: 'msg_abc12345',
  });

  assert.equal(decodeMentorCursor(''), null);
  assert.equal(decodeMentorCursor('not-valid-base64!!!'), null);
  assert.equal(decodeMentorCursor('a'.repeat(300)), null);
  assert.equal(decodeMentorCursor(btoa('not-a-date|msg_abc123')), null);
  assert.equal(decodeMentorCursor(btoa('2026-12-30T10:15:30.123Z|bad id!')), null);
  assert.equal(decodeMentorCursor(btoa('2026-12-30T10:15:30.123Z|msg_1|extra')), null);
});

test('parseMentorHistoryQueryParams enforces integer limits and valid cursors', () => {
  const defaults = parseMentorHistoryQueryParams({});
  assert.equal(defaults.ok, true);
  if (defaults.ok) {
    assert.equal(defaults.limit, MENTOR_HISTORY_DEFAULT_LIMIT);
    assert.equal(defaults.cursor, null);
  }

  const validCursor = encodeMentorCursor({ createdAt: '2026-12-30T12:00:00.000Z', id: 'msg_0123' });
  const valid = parseMentorHistoryQueryParams({ limit: String(MENTOR_HISTORY_MAX_LIMIT), before: validCursor });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.limit, MENTOR_HISTORY_MAX_LIMIT);
    assert.deepEqual(valid.cursor, { createdAt: '2026-12-30T12:00:00.000Z', id: 'msg_0123' });
  }

  for (const badLimit of ['0', '-5', '51', 'abc', '12.5']) {
    const res = parseMentorHistoryQueryParams({ limit: badLimit });
    assert.equal(res.ok, false, `Expected limit ${badLimit} to be rejected`);
  }
  assert.equal(parseMentorHistoryQueryParams({ before: 'corrupted' }).ok, false);
});

test('buildMentorAssistantTimestamp guarantees strictly monotonic reply timestamp', () => {
  const userTs = '2026-12-30T10:00:00.500Z';
  const sameClockMs = Date.parse(userTs);
  const assistantTs = buildMentorAssistantTimestamp(userTs, sameClockMs);
  assert.equal(Date.parse(assistantTs) > sameClockMs, true);

  const laterClockMs = sameClockMs + 420;
  assert.equal(Date.parse(buildMentorAssistantTimestamp(userTs, laterClockMs)), laterClockMs);
});

test('mergeMentorMessages deduplicates, keeps chronological order, and orders user before assistant on identical timestamps', () => {
  const sameTs = '2026-12-30T10:00:00.000Z';
  const existing = [
    msg('msg_z_user', 'user', sameTs, 'Question'),
    msg('msg_a_assistant', 'assistant', sameTs, 'Answer', true),
    msg('msg_new_u', 'user', '2026-12-30T10:05:00.000Z', 'Follow-up'),
  ];
  const incomingOlder = [
    msg('msg_old_u', 'user', '2026-12-30T09:50:00.000Z', 'Old Q'),
    msg('msg_old_a', 'assistant', '2026-12-30T09:50:00.050Z', 'Old A'),
    // Duplicate of existing entry simulating concurrent fetch + send overlap
    msg('msg_z_user', 'user', sameTs, 'Question'),
  ];

  const merged = mergeMentorMessages(existing, incomingOlder);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['msg_old_u', 'msg_old_a', 'msg_z_user', 'msg_a_assistant', 'msg_new_u'],
  );
});

test('buildMentorHistoryPage computes hasMore, nextCursor, and chronological page order', () => {
  const rowsDesc = [
    msg('msg_5', 'assistant', '2026-12-30T10:00:05.000Z'),
    msg('msg_4', 'user', '2026-12-30T10:00:04.000Z'),
    msg('msg_3', 'assistant', '2026-12-30T10:00:03.000Z'),
  ];
  const page = buildMentorHistoryPage(rowsDesc, 2);
  assert.equal(page.hasMore, true);
  assert.equal(page.limit, 2);
  assert.deepEqual(page.messages.map((m) => m.id), ['msg_4', 'msg_5']);
  assert.deepEqual(decodeMentorCursor(page.nextCursor), {
    createdAt: '2026-12-30T10:00:04.000Z',
    id: 'msg_4',
  });

  const finalPage = buildMentorHistoryPage([rowsDesc[2]], 2);
  assert.equal(finalPage.hasMore, false);
  assert.equal(finalPage.nextCursor, null);
  assert.deepEqual(finalPage.messages.map((m) => m.id), ['msg_3']);
});

test('sliceVisibleMentorWindow caps mounted messages to latest window while tracking hidden count', () => {
  const list = Array.from({ length: MENTOR_VISIBLE_WINDOW_STEP + 15 }, (_, i) =>
    msg(`msg_${i}`, i % 2 === 0 ? 'user' : 'assistant', new Date(1_700_000_000_000 + i * 1000).toISOString()),
  );
  const sliced = sliceVisibleMentorWindow(list, MENTOR_VISIBLE_WINDOW_STEP);
  assert.equal(sliced.visibleMessages.length, MENTOR_VISIBLE_WINDOW_STEP);
  assert.equal(sliced.hiddenCount, 15);
  assert.equal(sliced.visibleMessages[0].id, 'msg_15');
  assert.equal(sliced.visibleMessages[sliced.visibleMessages.length - 1].id, `msg_${MENTOR_VISIBLE_WINDOW_STEP + 14}`);
});

test('resolveMentorProviderStatus distinguishes unconfigured, configured-unconfirmed, confirmed-available, and fallback', () => {
  const unconfigured = resolveMentorProviderStatus({
    aiConfigured: false,
    aiProviderLabel: 'AI not configured',
    aiModel: null,
    liveConfirmed: false,
    lastReplyFallback: false,
  });
  assert.equal(unconfigured.state, 'unconfigured');
  assert.match(unconfigured.label, /Local Socratic/i);

  const configured = resolveMentorProviderStatus({
    aiConfigured: true,
    aiProviderLabel: 'Google Gemini',
    aiModel: 'gemini-test-model',
    liveConfirmed: false,
    lastReplyFallback: false,
  });
  assert.equal(configured.state, 'configured_unconfirmed');
  assert.match(configured.label, /Unconfirmed/i);
  assert.doesNotMatch(configured.detail, /Connected:/i);

  const confirmed = resolveMentorProviderStatus({
    aiConfigured: true,
    aiProviderLabel: 'Google Gemini',
    aiModel: 'gemini-test-model',
    liveConfirmed: true,
    lastReplyFallback: false,
  });
  assert.equal(confirmed.state, 'confirmed_available');
  assert.match(confirmed.label, /Confirmed/i);

  const fallback = resolveMentorProviderStatus({
    aiConfigured: true,
    aiProviderLabel: 'Google Gemini',
    aiModel: 'gemini-test-model',
    liveConfirmed: true,
    lastReplyFallback: true,
    lastStatusNote: 'Upstream returned 503. Showing local Socratic guidance instead.',
  });
  assert.equal(fallback.state, 'degraded_fallback');
  assert.match(fallback.detail, /503/);
});
