import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AcademyStudySessionController,
  type SessionCloseRequest,
  type SessionHeartbeatRequest,
  type SessionHeartbeatResponse,
  type SessionStartResponse,
  type SessionTrackingSnapshot,
  type StudySessionContext,
  type StudySessionTransportError,
} from './academySessionController.ts';
import { evaluateSessionHeartbeatTransition, type SessionLifecycleState } from './academySession.ts';
import type { LessonProgressRecord } from './academy.ts';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeProgress(lessonId: string, timeSpentSeconds: number, status: LessonProgressRecord['status'] = 'in_progress'): LessonProgressRecord {
  return {
    lessonId,
    status,
    completedAt: status === 'completed' ? '2026-12-30T00:00:00.000Z' : null,
    timeSpentSeconds,
    videoCompleted: false,
    lastScore: null,
    attempts: 0,
  };
}

function makeError(message: string, status?: number, code?: string): StudySessionTransportError {
  const err = new Error(message) as StudySessionTransportError;
  if (status !== undefined) err.status = status;
  if (code !== undefined) err.code = code;
  return err;
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('duplicate session-start requests issue only one start call per (user, plan, lesson)', async () => {
  const starts: StudySessionContext[] = [];
  const startDeferred = createDeferred<SessionStartResponse>();

  const controller = new AcademyStudySessionController({
    start: (ctx) => {
      starts.push(ctx);
      return startDeferred.promise;
    },
    heartbeat: async () => ({ status: 'active', deltaSeconds: 0 }),
    close: async () => ({ closed: true, status: 'closed' }),
  });

  const ctx: StudySessionContext = { userId: 'u1', planId: 'p1', lessonId: 'l1' };
  const p1 = controller.setContext(ctx);
  const p2 = controller.ensureSession();
  const p3 = controller.setContext(ctx);

  assert.equal(starts.length, 1);
  startDeferred.resolve({
    sessionId: 'ls_one',
    status: 'active',
    startedAt: '2026-12-30T00:00:00.000Z',
    progress: makeProgress('l1', 0),
  });
  await Promise.all([p1, p2, p3]);
  assert.equal(controller.getCurrentSessionId(), 'ls_one');
  assert.equal(controller.getSnapshot().state, 'active');
});

test('slow out-of-order session-start responses are discarded and orphaned server sessions are closed', async () => {
  const startL1 = createDeferred<SessionStartResponse>();
  const startL2 = createDeferred<SessionStartResponse>();
  const closed: Array<{ lessonId: string; sessionId: string; keepalive?: boolean }> = [];
  const progressEvents: Array<{ userId: string; lessonId: string; time: number }> = [];

  const controller = new AcademyStudySessionController(
    {
      start: (ctx) => (ctx.lessonId === 'l1' ? startL1.promise : startL2.promise),
      heartbeat: async () => ({ status: 'active', deltaSeconds: 0 }),
      close: async (ctx, req) => {
        closed.push({ lessonId: ctx.lessonId, sessionId: req.sessionId, keepalive: req.keepalive });
        return { closed: true, status: 'closed' };
      },
    },
    {
      onProgress: (userId, lessonId, p) => progressEvents.push({ userId, lessonId, time: p.timeSpentSeconds }),
    },
  );

  void controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  void controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l2' });

  // Newer lesson resolves first
  startL2.resolve({
    sessionId: 'ls_two',
    status: 'active',
    startedAt: '2026-12-30T00:00:02.000Z',
    progress: makeProgress('l2', 10),
  });
  await flushMicrotasks();
  assert.equal(controller.getCurrentSessionId(), 'ls_two');

  // Stale lesson l1 resolves later — must NOT replace ls_two or emit progress, and MUST close ls_one
  startL1.resolve({
    sessionId: 'ls_one',
    status: 'active',
    startedAt: '2026-12-30T00:00:01.000Z',
    progress: makeProgress('l1', 99),
  });
  await flushMicrotasks();

  assert.equal(controller.getCurrentSessionId(), 'ls_two');
  assert.deepEqual(progressEvents, [{ userId: 'u1', lessonId: 'l2', time: 10 }]);
  assert.deepEqual(closed, [{ lessonId: 'l1', sessionId: 'ls_one', keepalive: true }]);
});

test('logout during a pending session-start closes the orphan and leaves state idle', async () => {
  const startDeferred = createDeferred<SessionStartResponse>();
  const closed: SessionCloseRequest[] = [];
  const progressEvents: LessonProgressRecord[] = [];

  const controller = new AcademyStudySessionController(
    {
      start: () => startDeferred.promise,
      heartbeat: async () => ({ status: 'active', deltaSeconds: 0 }),
      close: async (_ctx, req) => {
        closed.push(req);
        return { closed: true, status: 'closed', progress: makeProgress('l1', 50) };
      },
    },
    {
      onProgress: (_userId, _lessonId, p) => progressEvents.push(p),
    },
  );

  void controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  await controller.setContext(null); // logout while start is pending

  assert.equal(controller.getSnapshot().state, 'idle');
  assert.equal(controller.getCurrentSessionId(), null);

  startDeferred.resolve({
    sessionId: 'ls_orphan',
    status: 'active',
    startedAt: '2026-12-30T00:00:00.000Z',
    progress: makeProgress('l1', 20),
  });
  await flushMicrotasks();

  assert.equal(controller.getCurrentSessionId(), null);
  assert.equal(controller.getSnapshot().state, 'idle');
  assert.equal(closed.length, 1);
  assert.equal(closed[0].sessionId, 'ls_orphan');
  assert.equal(closed[0].keepalive, true);
  assert.equal(progressEvents.length, 0);
});

test('overlapping heartbeats are serialized and tab hide preserves pauseAfterFlush intent', async () => {
  const hb1 = createDeferred<SessionHeartbeatResponse>();
  const hb2 = createDeferred<SessionHeartbeatResponse>();
  const calls: SessionHeartbeatRequest[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let visible = true;

  const controller = new AcademyStudySessionController(
    {
      start: async () => ({
        sessionId: 'ls_serial',
        status: 'active',
        startedAt: '2026-12-30T00:00:00.000Z',
      }),
      heartbeat: async (_ctx, req) => {
        calls.push(req);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          return await (calls.length === 1 ? hb1.promise : hb2.promise);
        } finally {
          inFlight -= 1;
        }
      },
      close: async () => ({ closed: true, status: 'closed' }),
    },
    { isDocumentVisible: () => visible },
  );

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  const tick1 = controller.tick();
  // While hb1 is in flight, fire another tick AND hide the tab
  const tick2 = controller.tick();
  visible = false;
  const hidePromise = controller.handleVisibilityChange(false);

  assert.equal(calls.length, 1);
  assert.equal(maxInFlight, 1);

  hb1.resolve({ status: 'active', deltaSeconds: 45, progress: makeProgress('l1', 45) });
  await Promise.all([tick1, tick2, hidePromise]);
  await flushMicrotasks();

  assert.equal(calls.length, 2);
  assert.equal(maxInFlight, 1);
  assert.equal(calls[1].active, true);
  assert.equal(calls[1].pauseAfterFlush, true);
  assert.equal(calls[1].keepalive, true);

  hb2.resolve({ status: 'inactive', deltaSeconds: 5, progress: makeProgress('l1', 50) });
  await flushMicrotasks();
  assert.equal(controller.getSnapshot().state, 'paused');

  // Tick while hidden must NOT send any heartbeat
  await controller.tick();
  assert.equal(calls.length, 2);
});

test('lesson switch during pending heartbeat discards stale progress and closes old session', async () => {
  const hbOld = createDeferred<SessionHeartbeatResponse>();
  const closed: SessionCloseRequest[] = [];
  const progressEvents: Array<{ lessonId: string; time: number }> = [];

  const controller = new AcademyStudySessionController(
    {
      start: async (ctx) => ({
        sessionId: `ls_${ctx.lessonId}`,
        status: 'active',
        startedAt: '2026-12-30T00:00:00.000Z',
      }),
      heartbeat: async () => hbOld.promise,
      close: async (_ctx, req) => {
        closed.push(req);
        return { closed: true, status: 'closed' };
      },
    },
    {
      onProgress: (_userId, lessonId, p) => progressEvents.push({ lessonId, time: p.timeSpentSeconds }),
    },
  );

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  const pendingHb = controller.tick();

  // Switch to l2 while heartbeat for l1 is still in flight
  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l2' });
  assert.equal(controller.getCurrentSessionId(), 'ls_l2');
  assert.equal(closed.length, 1);
  assert.equal(closed[0].sessionId, 'ls_l1');
  assert.equal(closed[0].flushActive, true);

  // Stale heartbeat for l1 resolves — must NOT overwrite l2 session or emit stale progress
  hbOld.resolve({ status: 'active', deltaSeconds: 45, progress: makeProgress('l1', 45) });
  await pendingHb;
  await flushMicrotasks();

  assert.equal(controller.getCurrentSessionId(), 'ls_l2');
  assert.equal(controller.getSnapshot().state, 'active');
  assert.equal(progressEvents.length, 0);
});

test('closing a session before 45 seconds flushes final active time via flushActive + idempotencyKey', async () => {
  const closes: SessionCloseRequest[] = [];
  const controller = new AcademyStudySessionController({
    start: async () => ({
      sessionId: 'ls_short',
      status: 'active',
      startedAt: '2026-12-30T00:00:00.000Z',
    }),
    heartbeat: async () => ({ status: 'active', deltaSeconds: 0 }),
    close: async (_ctx, req) => {
      closes.push(req);
      return { closed: true, status: 'closed', deltaSeconds: 18, progress: makeProgress('l1', 18) };
    },
  });

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  await controller.flushAndClose({ keepalive: true });
  await controller.flushAndClose({ keepalive: true }); // idempotent second call

  assert.equal(closes.length, 1);
  assert.equal(closes[0].sessionId, 'ls_short');
  assert.equal(closes[0].flushActive, true);
  assert.equal(closes[0].keepalive, true);
  assert.ok(closes[0].idempotencyKey && closes[0].idempotencyKey.length >= 4);
});

test('transient heartbeat failure surfaces retryable error state and reuses exact idempotency key on retry', async () => {
  const keys: string[] = [];
  const snapshots: SessionTrackingSnapshot[] = [];
  let attempts = 0;

  const controller = new AcademyStudySessionController(
    {
      start: async () => ({
        sessionId: 'ls_retry',
        status: 'active',
        startedAt: '2026-12-30T00:00:00.000Z',
      }),
      heartbeat: async (_ctx, req) => {
        keys.push(req.idempotencyKey);
        attempts += 1;
        if (attempts === 1) {
          throw makeError('Network down', 503);
        }
        return { status: 'active', deltaSeconds: 45, progress: makeProgress('l1', 45) };
      },
      close: async () => ({ closed: true, status: 'closed' }),
    },
    { onTrackingChange: (s) => snapshots.push(s) },
  );

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  await controller.tick();

  assert.equal(controller.getSnapshot().state, 'error');
  assert.equal(controller.getSnapshot().retryable, true);

  await controller.retry();
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1], 'Expected retry to reuse the exact same idempotencyKey');
  assert.equal(controller.getSnapshot().state, 'active');

  // Next tick after success must mint a new key
  await controller.tick();
  assert.equal(keys.length, 3);
  assert.notEqual(keys[2], keys[1]);
  assert.ok(snapshots.some((s) => s.state === 'error'));
});

test('backward clock skew produces deltaSeconds 0 and never regresses lastHeartbeatAt', () => {
  const session: SessionLifecycleState = {
    status: 'active',
    lastHeartbeatAt: '2026-12-30T00:10:00.000Z',
    accumulatedSeconds: 120,
    videoId: null,
    videoWatchedSeconds: 0,
    videoDurationSeconds: null,
    videoDurationVerified: false,
    videoMetadataSource: 'none',
  };
  const skewed = evaluateSessionHeartbeatTransition({
    session,
    nowIso: '2026-12-30T00:09:00.000Z',
    active: true,
  });
  assert.equal(skewed.ok, true);
  if (skewed.ok) {
    assert.equal(skewed.deltaSeconds, 0);
    assert.equal(skewed.nextAccumulatedSeconds, 120);
    assert.equal(skewed.effectiveLastHeartbeatAt, '2026-12-30T00:10:00.000Z');
  }

  // pauseAfterFlush atomically credits active delta and transitions to inactive
  const paused = evaluateSessionHeartbeatTransition({
    session,
    nowIso: '2026-12-30T00:10:25.000Z',
    active: true,
    pauseAfterFlush: true,
  });
  assert.equal(paused.ok, true);
  if (paused.ok) {
    assert.equal(paused.deltaSeconds, 25);
    assert.equal(paused.nextStatus, 'inactive');
    assert.equal(paused.resumedFromInactive, false);
  }
});

test('pauseAfterFlush does not credit idle gap when session is already inactive', () => {
  const session: SessionLifecycleState = {
    status: 'inactive',
    lastHeartbeatAt: '2026-12-30T00:00:00.000Z',
    accumulatedSeconds: 30,
    videoId: null,
    videoWatchedSeconds: 0,
    videoDurationSeconds: null,
    videoDurationVerified: false,
    videoMetadataSource: 'none',
  };
  const result = evaluateSessionHeartbeatTransition({
    session,
    nowIso: '2026-12-30T00:02:00.000Z',
    active: true,
    pauseAfterFlush: true,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.deltaSeconds, 0);
    assert.equal(result.nextStatus, 'inactive');
  }
});

test('SESSION_EXPIRED response clears session and surfaces retryable expired state', async () => {
  let startCalls = 0;
  const controller = new AcademyStudySessionController({
    start: async () => {
      startCalls += 1;
      return {
        sessionId: `ls_${startCalls}`,
        status: 'active',
        startedAt: '2026-12-30T00:00:00.000Z',
      };
    },
    heartbeat: async () => {
      throw makeError('Session expired', 409, 'SESSION_EXPIRED');
    },
    close: async () => ({ closed: true, status: 'closed' }),
  });

  await controller.setContext({ userId: 'u1', planId: 'p1', lessonId: 'l1' });
  await controller.tick();

  assert.equal(controller.getCurrentSessionId(), null);
  assert.equal(controller.getSnapshot().state, 'expired');
  assert.equal(controller.getSnapshot().retryable, true);

  await controller.retry();
  assert.equal(startCalls, 2);
  assert.equal(controller.getCurrentSessionId(), 'ls_2');
  assert.equal(controller.getSnapshot().state, 'active');
});
