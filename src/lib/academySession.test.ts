import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateSessionHeartbeatTransition,
  parseIso8601DurationSeconds,
  type SessionLifecycleState,
} from './academySession.ts';
import {
  MAX_SANDBOX_CODE_BYTES,
  resolveVerifiedExecutionCapability,
  validateCodeSubmissionSize,
} from './academyExecution.ts';

function baseSession(overrides: Partial<SessionLifecycleState> = {}): SessionLifecycleState {
  return {
    status: 'active',
    lastHeartbeatAt: '2026-12-28T00:00:00.000Z',
    accumulatedSeconds: 0,
    videoId: null,
    videoWatchedSeconds: 0,
    videoDurationSeconds: null,
    videoDurationVerified: false,
    videoMetadataSource: 'none',
    ...overrides,
  };
}

test('parseIso8601DurationSeconds parses valid YouTube durations and rejects invalid values', () => {
  assert.equal(parseIso8601DurationSeconds('PT45S'), 45);
  assert.equal(parseIso8601DurationSeconds('PT2M30S'), 150);
  assert.equal(parseIso8601DurationSeconds('PT1H2M3S'), 3723);
  assert.equal(parseIso8601DurationSeconds('PT0S'), null);
  assert.equal(parseIso8601DurationSeconds('P2DT0S'), null);
  assert.equal(parseIso8601DurationSeconds('not-a-duration'), null);
  assert.equal(parseIso8601DurationSeconds(120), null);
});

test('evaluateSessionHeartbeatTransition rejects closed and expired sessions without advancing progress', () => {
  const closed = evaluateSessionHeartbeatTransition({
    session: baseSession({ status: 'closed', accumulatedSeconds: 45 }),
    nowIso: '2026-12-28T00:00:30.000Z',
    active: true,
    requestedVideoWatchedSeconds: 30,
  });
  assert.equal(closed.ok, false);
  if (!closed.ok) {
    assert.equal(closed.code, 'SESSION_CLOSED');
    assert.equal(closed.httpStatus, 409);
  }

  const alreadyExpired = evaluateSessionHeartbeatTransition({
    session: baseSession({ status: 'expired', accumulatedSeconds: 45 }),
    nowIso: '2026-12-28T00:00:30.000Z',
    active: true,
  });
  assert.equal(alreadyExpired.ok, false);
  if (!alreadyExpired.ok) {
    assert.equal(alreadyExpired.code, 'SESSION_EXPIRED');
    assert.equal(alreadyExpired.expiredAt, undefined);
  }

  // Idle > 300s transitions active session to expired and emits expiredAt
  const newlyExpired = evaluateSessionHeartbeatTransition({
    session: baseSession({ status: 'active' }),
    nowIso: '2026-12-28T00:06:00.000Z',
    active: true,
  });
  assert.equal(newlyExpired.ok, false);
  if (!newlyExpired.ok) {
    assert.equal(newlyExpired.code, 'SESSION_EXPIRED');
    assert.equal(newlyExpired.inactiveExpired, true);
    assert.equal(newlyExpired.expiredAt, '2026-12-28T00:06:00.000Z');
  }
});

test('inactive pause and resume never credit idle gaps', () => {
  const paused = evaluateSessionHeartbeatTransition({
    session: baseSession({ status: 'active', accumulatedSeconds: 30 }),
    nowIso: '2026-12-28T00:00:40.000Z',
    active: false,
    requestedVideoWatchedSeconds: 40,
  });
  assert.equal(paused.ok, true);
  if (paused.ok) {
    assert.equal(paused.nextStatus, 'inactive');
    assert.equal(paused.deltaSeconds, 0);
    assert.equal(paused.nextAccumulatedSeconds, 30);
    assert.equal(paused.nextVideoWatchedSeconds, 0);
  }

  const resumed = evaluateSessionHeartbeatTransition({
    session: baseSession({ status: 'inactive', accumulatedSeconds: 30 }),
    nowIso: '2026-12-28T00:02:00.000Z',
    active: true,
    requestedVideoWatchedSeconds: 60,
  });
  assert.equal(resumed.ok, true);
  if (resumed.ok) {
    assert.equal(resumed.nextStatus, 'active');
    assert.equal(resumed.resumedFromInactive, true);
    assert.equal(resumed.deltaSeconds, 0);
    assert.equal(resumed.nextAccumulatedSeconds, 30);
  }
});

test('video evidence requires verified metadata and clamps watched time strictly to deltaSeconds', () => {
  // Without authoritative metadata, watched time never advances and completion stays false
  const unverified = evaluateSessionHeartbeatTransition({
    session: baseSession({ videoDurationSeconds: 100, videoDurationVerified: false }),
    nowIso: '2026-12-28T00:01:00.000Z',
    active: true,
    requestedVideoWatchedSeconds: 999,
  });
  assert.equal(unverified.ok, true);
  if (unverified.ok) {
    assert.equal(unverified.deltaSeconds, 60);
    assert.equal(unverified.nextVideoDurationSeconds, null);
    assert.equal(unverified.nextVideoDurationVerified, false);
    assert.equal(unverified.nextVideoWatchedSeconds, 0);
    assert.equal(unverified.videoEvidenceMet, false);
  }

  // With authoritative metadata, claimed advance of 999s is strictly bounded to deltaSeconds (60s)
  const clamped = evaluateSessionHeartbeatTransition({
    session: baseSession(),
    nowIso: '2026-12-28T00:01:00.000Z',
    active: true,
    requestedVideoWatchedSeconds: 999,
    authoritativeVideo: { videoId: 'dQw4w9WgXcQ', durationSeconds: 100, source: 'youtube_api' },
  });
  assert.equal(clamped.ok, true);
  if (clamped.ok) {
    assert.equal(clamped.deltaSeconds, 60);
    assert.equal(clamped.nextVideoWatchedSeconds, 60);
    assert.equal(clamped.nextVideoDurationSeconds, 100);
    assert.equal(clamped.nextVideoDurationVerified, true);
    assert.equal(clamped.videoEvidenceMet, false);
  }

  // Switching video resets watched seconds so old progress cannot carry over
  const switched = evaluateSessionHeartbeatTransition({
    session: baseSession({
      videoId: 'oldVideo123',
      videoWatchedSeconds: 90,
      videoDurationSeconds: 100,
      videoDurationVerified: true,
      videoMetadataSource: 'youtube_api',
    }),
    nowIso: '2026-12-28T00:00:20.000Z',
    active: true,
    requestedVideoWatchedSeconds: 95,
    authoritativeVideo: { videoId: 'newVideo456', durationSeconds: 100, source: 'youtube_api' },
  });
  assert.equal(switched.ok, true);
  if (switched.ok) {
    assert.equal(switched.nextVideoId, 'newVideo456');
    assert.equal(switched.nextVideoWatchedSeconds, 20);
    assert.equal(switched.videoEvidenceMet, false);
  }
});

test('validateCodeSubmissionSize enforces UTF-8 byte cap including multibyte characters', () => {
  const ok = validateCodeSubmissionSize('const x = 1;');
  assert.equal(ok.ok, true);

  // 4,000 emoji chars = 16,000 UTF-8 bytes even though JS string.length is 8,000 (< 12,000)
  const multibyte = '🚀'.repeat(4_000);
  assert.ok(multibyte.length < MAX_SANDBOX_CODE_BYTES);
  const tooLarge = validateCodeSubmissionSize(multibyte);
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) {
    assert.match(tooLarge.error, /12,000 byte limit/);
  }

  const cap = resolveVerifiedExecutionCapability();
  assert.equal(cap.configured, false);
  assert.equal(cap.mode, 'advisory_local_only');
  assert.equal(cap.requirements.allowNetwork, false);
  assert.equal(cap.requirements.requiresHardTermination, true);
});
