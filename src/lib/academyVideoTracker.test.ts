import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AcademyVideoPlaybackTracker,
  YOUTUBE_PLAYER_STATE,
  buildSafeYoutubePlayerUrl,
  formatDurationSeconds,
  mapYoutubePlayerError,
  parseYoutubePlayerMessage,
} from './academyVideoTracker.ts';
import {
  AcademyStudySessionController,
  type ServerVideoEvidenceSnapshot,
  type SessionHeartbeatRequest,
  type StudySessionTransport,
} from './academySessionController.ts';

test('buildSafeYoutubePlayerUrl preserves youtube-nocookie origin and appends enablejsapi params', () => {
  const safe = buildSafeYoutubePlayerUrl(
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://draftwork.app',
    'yt_123',
  );
  assert.ok(safe);
  const parsed = new URL(safe);
  assert.equal(parsed.origin, 'https://www.youtube-nocookie.com');
  assert.equal(parsed.pathname, '/embed/dQw4w9WgXcQ');
  assert.equal(parsed.searchParams.get('enablejsapi'), '1');
  assert.equal(parsed.searchParams.get('origin'), 'https://draftwork.app');
  assert.equal(parsed.searchParams.get('widgetid'), 'yt_123');
  assert.equal(parsed.searchParams.get('rel'), '0');

  assert.equal(buildSafeYoutubePlayerUrl('javascript:alert(1)', 'https://draftwork.app', 1), null);
  assert.equal(buildSafeYoutubePlayerUrl('https://evil.example/embed/dQw4w9WgXcQ', 'https://draftwork.app', 1), null);
  assert.equal(buildSafeYoutubePlayerUrl('https://www.youtube-nocookie.com/embed/bad!id', 'https://draftwork.app', 1), null);
  assert.equal(buildSafeYoutubePlayerUrl('https://www.youtube-nocookie.com/embed/ab', 'https://draftwork.app', 1), null);
});

test('parseYoutubePlayerMessage strictly parses official events and ignores client duration', () => {
  assert.deepEqual(parseYoutubePlayerMessage(JSON.stringify({ event: 'onReady' })), { event: 'onReady' });
  assert.deepEqual(parseYoutubePlayerMessage({ event: 'onStateChange', info: 1 }), {
    event: 'onStateChange',
    state: YOUTUBE_PLAYER_STATE.PLAYING,
  });
  assert.deepEqual(parseYoutubePlayerMessage({ event: 'onError', info: 150 }), { event: 'onError', code: 150 });
  const delivery = parseYoutubePlayerMessage(
    JSON.stringify({ event: 'infoDelivery', info: { playerState: 1, currentTime: 42.5, duration: 9999 } }),
  );
  assert.deepEqual(delivery, { event: 'infoDelivery', state: 1, currentTime: 42.5 });
  assert.equal('duration' in (delivery ?? {}), false);

  assert.equal(parseYoutubePlayerMessage('not-json'), null);
  assert.equal(parseYoutubePlayerMessage('x'.repeat(20_000)), null);
  assert.equal(parseYoutubePlayerMessage({ event: 'infoDelivery', info: { duration: 120 } }), null);
  assert.equal(parseYoutubePlayerMessage({ event: 'infoDelivery', info: { currentTime: -5 } }), null);
  assert.equal(parseYoutubePlayerMessage({ event: 'infoDelivery', info: { playerState: 99 } }), null);
  assert.equal(parseYoutubePlayerMessage({ event: 'unknown', info: 1 }), null);
});

test('formatDurationSeconds and mapYoutubePlayerError produce honest human-readable labels', () => {
  assert.equal(formatDurationSeconds(0), '0:00');
  assert.equal(formatDurationSeconds(75), '1:15');
  assert.equal(formatDurationSeconds(3661), '1:01:01');
  assert.match(mapYoutubePlayerError(2), /invalid video ID/i);
  assert.match(mapYoutubePlayerError(5), /HTML5/i);
  assert.match(mapYoutubePlayerError(100), /unavailable|removed|private/i);
  assert.match(mapYoutubePlayerError(101), /embedded playback/i);
  assert.match(mapYoutubePlayerError(150), /embedded playback/i);
});

test('AcademyVideoPlaybackTracker credits normal continuous playback and handles pause/resume', () => {
  const tracker = new AcademyVideoPlaybackTracker();
  tracker.selectVideo('validVid123');
  assert.equal(tracker.applyMessage({ event: 'onReady' }, 0).stateChanged, true);
  assert.equal(tracker.getSnapshot().playerState, 'ready');

  // Start playing at t=0
  tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PLAYING }, 0);
  for (let sec = 1; sec <= 20; sec += 1) {
    tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: sec }, sec * 1000);
  }
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 20);
  assert.equal(tracker.getSnapshot().seekDetected, false);

  // Pause triggers flush; staying paused adds 0s even if wall clock advances
  const paused = tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PAUSED }, 20_000);
  assert.equal(paused.shouldFlush, true);
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PAUSED, currentTime: 20 }, 60_000);
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 20);

  // Resume from t=20 for another 10s
  tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PLAYING }, 60_000);
  for (let sec = 21; sec <= 30; sec += 1) {
    tracker.applyMessage(
      { event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: sec },
      60_000 + (sec - 20) * 1000,
    );
  }
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 30);
});

test('AcademyVideoPlaybackTracker ignores seeking to end, looping segments, and repeated events', () => {
  const tracker = new AcademyVideoPlaybackTracker();
  tracker.selectVideo('seekTest123');
  tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PLAYING }, 0);
  for (let sec = 1; sec <= 10; sec += 1) {
    tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: sec }, sec * 1000);
  }

  // Repeated identical timestamp does not inflate watched time
  for (let i = 0; i < 10; i += 1) {
    tracker.applyMessage(
      { event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 10 },
      10_000 + i * 1000,
    );
  }
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 10);

  // Seeking directly to end (t=10 -> t=120) must NOT credit skipped gap
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 120 }, 21_000);
  assert.equal(tracker.getSnapshot().seekDetected, true);
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 10);

  // Seeking backward and replaying 0..10 repeatedly must keep unique watched seconds at 10
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 0 }, 22_000);
  for (let sec = 1; sec <= 10; sec += 1) {
    tracker.applyMessage(
      { event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: sec },
      22_000 + sec * 1000,
    );
  }
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 10);
});

test('AcademyVideoPlaybackTracker blocks manipulated burst timestamps, hidden tab time, errors, and resets on video switch', () => {
  const tracker = new AcademyVideoPlaybackTracker();
  tracker.selectVideo('videoAAA111');
  tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PLAYING }, 0);

  // Simulate 50 high-frequency spoofed infoDelivery messages spaced 2s in media time but only 10ms in wall time
  for (let i = 1; i <= 50; i += 1) {
    tracker.applyMessage(
      { event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: i * 2 },
      i * 10,
    );
  }
  // Must remain bounded by actual wall elapsed (0.5s) + jitter tolerance (1.5s) = <= 2s!
  assert.ok((tracker.getEvidence()?.videoWatchedSeconds ?? 999) <= 2);

  // Hidden tab breaks continuity and credits zero hidden time
  tracker.selectVideo('videoBBB222');
  tracker.applyMessage({ event: 'onStateChange', state: YOUTUBE_PLAYER_STATE.PLAYING }, 0);
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 1 }, 1000);
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 5 }, 5000);
  const beforeHide = tracker.getEvidence()?.videoWatchedSeconds ?? 0;
  tracker.setDocumentVisible(false, 5000);
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 60 }, 60_000);
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, beforeHide);

  tracker.setDocumentVisible(true, 60_000);
  tracker.applyMessage({ event: 'infoDelivery', state: YOUTUBE_PLAYER_STATE.PLAYING, currentTime: 65 }, 65_000);
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, beforeHide);

  // Player error flushes and halts further accumulation
  const errResult = tracker.applyMessage({ event: 'onError', code: 101 }, 66_000);
  assert.equal(errResult.shouldFlush, true);
  assert.equal(errResult.stateChanged, true);
  assert.equal(tracker.getSnapshot().playerState, 'error');
  assert.match(tracker.getSnapshot().errorMessage ?? '', /embedded playback/i);

  // Switching video resets watched seconds, seekDetected, and error state completely
  assert.equal(tracker.selectVideo('videoCCC333'), true);
  assert.equal(tracker.getEvidence()?.videoId, 'videoCCC333');
  assert.equal(tracker.getEvidence()?.videoWatchedSeconds, 0);
  assert.equal(tracker.getSnapshot().seekDetected, false);
  assert.equal(tracker.getSnapshot().errorCode, null);
  assert.equal(tracker.getSnapshot().playerState, 'idle');
});

test('AcademyStudySessionController forwards video evidence on start, heartbeat, flushVideoEvidence, and close', async () => {
  const startCalls: Array<{ videoId?: string }> = [];
  const heartbeats: SessionHeartbeatRequest[] = [];
  const closeCalls: Array<{ videoId?: string; videoWatchedSeconds?: number; flushActive?: boolean }> = [];
  const snapshots: ServerVideoEvidenceSnapshot[] = [];

  let activeVideo: { videoId: string; videoWatchedSeconds: number } | null = {
    videoId: 'vidAlpha123',
    videoWatchedSeconds: 0,
  };

  const transport: StudySessionTransport = {
    async start(_ctx, options) {
      startCalls.push({ videoId: options?.videoId });
      return {
        sessionId: 'sess-video-1',
        status: 'active',
        startedAt: '2026-12-30T00:00:00.000Z',
        videoId: options?.videoId ?? null,
        videoWatchedSeconds: 0,
        videoDurationSeconds: 100,
        videoDurationVerified: true,
        videoMetadataSource: 'youtube_api',
        videoEvidenceMet: false,
      };
    },
    async heartbeat(_ctx, req) {
      heartbeats.push(req);
      const isSecond = req.videoId === 'vidBeta456';
      return {
        status: 'active',
        deltaSeconds: 15,
        videoId: req.videoId ?? null,
        videoWatchedSeconds: isSecond ? 0 : (req.videoWatchedSeconds ?? 0),
        videoDurationSeconds: isSecond ? null : 100,
        videoDurationVerified: !isSecond,
        videoMetadataSource: isSecond ? 'unverified' : 'youtube_api',
        videoEvidenceMet: !isSecond && (req.videoWatchedSeconds ?? 0) >= 80,
      };
    },
    async close(_ctx, req) {
      closeCalls.push({
        flushActive: req.flushActive,
        videoId: req.videoId,
        videoWatchedSeconds: req.videoWatchedSeconds,
      });
      return { closed: true, status: 'closed' };
    },
  };

  const controller = new AcademyStudySessionController(transport, {
    isDocumentVisible: () => true,
    getVideoEvidence: () => activeVideo,
    onVideoSnapshot: (_userId, _lessonId, snap) => snapshots.push(snap),
  });

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  assert.deepEqual(startCalls, [{ videoId: 'vidAlpha123' }]);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].videoDurationVerified, true);

  // Regular tick forwards current video evidence
  activeVideo = { videoId: 'vidAlpha123', videoWatchedSeconds: 30 };
  await controller.tick();
  assert.equal(heartbeats[0].videoId, 'vidAlpha123');
  assert.equal(heartbeats[0].videoWatchedSeconds, 30);

  // Explicit flushVideoEvidence override resets cleanly to unverified video B
  await controller.flushVideoEvidence({ videoId: 'vidBeta456', videoWatchedSeconds: 0 });
  assert.equal(heartbeats[1].videoId, 'vidBeta456');
  assert.equal(heartbeats[1].videoWatchedSeconds, 0);
  assert.equal(snapshots[snapshots.length - 1].videoDurationVerified, false);
  assert.equal(snapshots[snapshots.length - 1].videoMetadataSource, 'unverified');

  // Close flushes active video evidence
  activeVideo = { videoId: 'vidBeta456', videoWatchedSeconds: 12 };
  await controller.flushAndClose({ keepalive: true });
  assert.deepEqual(closeCalls, [{ flushActive: true, videoId: 'vidBeta456', videoWatchedSeconds: 12 }]);
});
