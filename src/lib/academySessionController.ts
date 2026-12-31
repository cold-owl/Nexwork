import type { LessonProgressRecord } from './academy.ts';
import type { AcademySessionStatus, VideoMetadataSource } from './academySession.ts';

export interface StudySessionContext {
  userId: string;
  planId: string;
  lessonId: string;
}

export interface ServerVideoEvidenceSnapshot {
  videoId: string | null;
  videoWatchedSeconds: number;
  videoDurationSeconds: number | null;
  videoDurationVerified: boolean;
  videoMetadataSource: VideoMetadataSource;
  videoEvidenceMet: boolean;
}

export type SessionTrackingState =
  | 'idle'
  | 'starting'
  | 'active'
  | 'paused'
  | 'flushing'
  | 'expired'
  | 'error';

export interface SessionTrackingSnapshot {
  state: SessionTrackingState;
  sessionId: string | null;
  context: StudySessionContext | null;
  errorCode: string | null;
  message: string | null;
  retryable: boolean;
}

export interface SessionStartResponse {
  sessionId: string;
  status: AcademySessionStatus;
  startedAt: string;
  lastHeartbeatAt?: string;
  planId?: string;
  videoId?: string | null;
  videoWatchedSeconds?: number;
  videoDurationSeconds?: number | null;
  videoDurationVerified?: boolean;
  videoMetadataSource?: VideoMetadataSource;
  videoEvidenceMet?: boolean;
  progress?: LessonProgressRecord | null;
}

export interface SessionHeartbeatRequest {
  sessionId: string;
  active: boolean;
  pauseAfterFlush?: boolean;
  idempotencyKey: string;
  keepalive?: boolean;
  videoId?: string;
  videoWatchedSeconds?: number;
}

export interface SessionHeartbeatResponse {
  deduplicated?: boolean;
  status: AcademySessionStatus;
  deltaSeconds: number;
  videoId?: string | null;
  videoWatchedSeconds?: number;
  videoDurationSeconds?: number | null;
  videoDurationVerified?: boolean;
  videoMetadataSource?: VideoMetadataSource;
  videoEvidenceMet?: boolean;
  progress?: LessonProgressRecord | null;
}

export interface SessionCloseRequest {
  sessionId: string;
  flushActive?: boolean;
  idempotencyKey?: string;
  keepalive?: boolean;
  videoId?: string;
  videoWatchedSeconds?: number;
}

export interface SessionCloseResponse {
  closed: boolean;
  alreadyClosed?: boolean;
  status: AcademySessionStatus;
  deltaSeconds?: number;
  videoId?: string | null;
  videoWatchedSeconds?: number;
  videoDurationSeconds?: number | null;
  videoDurationVerified?: boolean;
  videoMetadataSource?: VideoMetadataSource;
  videoEvidenceMet?: boolean;
  progress?: LessonProgressRecord | null;
}

export interface StudySessionTransportError extends Error {
  status?: number;
  code?: string;
  retryable?: boolean;
}

export interface StudySessionTransport {
  start(context: StudySessionContext, options?: { videoId?: string }): Promise<SessionStartResponse>;
  heartbeat(context: StudySessionContext, req: SessionHeartbeatRequest): Promise<SessionHeartbeatResponse>;
  close(context: StudySessionContext, req: SessionCloseRequest): Promise<SessionCloseResponse>;
}

export interface StudySessionControllerCallbacks {
  onProgress?: (userId: string, lessonId: string, progress: LessonProgressRecord) => void;
  onVideoSnapshot?: (userId: string, lessonId: string, snapshot: ServerVideoEvidenceSnapshot) => void;
  onTrackingChange?: (snapshot: SessionTrackingSnapshot) => void;
  isDocumentVisible?: () => boolean;
  getVideoEvidence?: () => { videoId: string; videoWatchedSeconds: number } | null;
}

interface ActiveSessionRecord {
  sessionId: string;
  context: StudySessionContext;
  contextKey: string;
  epoch: number;
  status: AcademySessionStatus;
}

interface QueuedHeartbeat {
  active: boolean;
  pauseAfterFlush?: boolean;
  keepalive?: boolean;
  idempotencyKey: string;
  videoOverride?: { videoId: string; videoWatchedSeconds: number } | null;
}

function makeContextKey(context: StudySessionContext): string {
  return `${context.userId}\0${context.planId}\0${context.lessonId}`;
}

function extractErrorInfo(err: unknown): { status?: number; code?: string; message: string } {
  if (err && typeof err === 'object') {
    const e = err as StudySessionTransportError;
    return {
      status: typeof e.status === 'number' ? e.status : undefined,
      code: typeof e.code === 'string' ? e.code : undefined,
      message:
        typeof e.message === 'string' && e.message.trim()
          ? e.message
          : 'Study time tracking could not reach the server.',
    };
  }
  return { message: 'Study time tracking could not reach the server.' };
}

function isRetryableFailure(status?: number, code?: string): boolean {
  if (code === 'SESSION_CONFLICT') return true;
  if (status === undefined) return true; // Network / timeout / abort
  if (status === 408 || status === 429 || status >= 500) return true;
  return false;
}

/**
 * Pure, framework-agnostic controller for Academy study-session lifecycle.
 *
 * Guarantees:
 * - At most one start request in flight per (user, plan, lesson).
 * - At most one heartbeat request in flight per session; overlapping requests are coalesced/queued.
 * - Epoch token ensures stale start/heartbeat responses never overwrite a newer session or context.
 * - Orphaned sessions returned after logout, unmount, or lesson switch are closed immediately.
 * - Closing flushes legitimately earned active time (via flushActive) even for sessions under 45s.
 * - Hiding the tab flushes earned active time and atomically pauses to 'inactive'; resuming never credits idle gaps.
 * - Stable idempotency keys are reused across retries of the same logical heartbeat attempt.
 * - Tracking failures surface understandable, non-blocking state with retry support.
 */
export class AcademyStudySessionController {
  private readonly transport: StudySessionTransport;
  private readonly onProgress?: StudySessionControllerCallbacks['onProgress'];
  private readonly onVideoSnapshot?: StudySessionControllerCallbacks['onVideoSnapshot'];
  private readonly onTrackingChange?: StudySessionControllerCallbacks['onTrackingChange'];
  private readonly isDocumentVisible: () => boolean;
  private readonly getVideoEvidence?: StudySessionControllerCallbacks['getVideoEvidence'];

  private epoch = 0;
  private seq = 0;
  private activeContext: StudySessionContext | null = null;
  private activeContextKey: string | null = null;
  private currentSession: ActiveSessionRecord | null = null;
  private inFlightStart: {
    contextKey: string;
    context: StudySessionContext;
    epoch: number;
    promise: Promise<ActiveSessionRecord | null>;
  } | null = null;
  private inFlightHeartbeat: {
    sessionId: string;
    epoch: number;
    key: string;
    promise: Promise<void>;
  } | null = null;
  private queuedHeartbeat: QueuedHeartbeat | null = null;
  private failedHeartbeatKey: { sessionId: string; key: string; active: boolean; pauseAfterFlush?: boolean } | null = null;
  private closedSessionIds = new Set<string>();
  private snapshot: SessionTrackingSnapshot = {
    state: 'idle',
    sessionId: null,
    context: null,
    errorCode: null,
    message: null,
    retryable: false,
  };

  constructor(transport: StudySessionTransport, callbacks: StudySessionControllerCallbacks = {}) {
    this.transport = transport;
    this.onProgress = callbacks.onProgress;
    this.onVideoSnapshot = callbacks.onVideoSnapshot;
    this.onTrackingChange = callbacks.onTrackingChange;
    this.isDocumentVisible = callbacks.isDocumentVisible ?? (() => true);
    this.getVideoEvidence = callbacks.getVideoEvidence;
  }

  getSnapshot(): SessionTrackingSnapshot {
    return this.snapshot;
  }

  getCurrentSessionId(): string | null {
    return this.currentSession?.sessionId ?? null;
  }

  private emit(next: SessionTrackingSnapshot): void {
    this.snapshot = next;
    this.onTrackingChange?.(next);
  }

  private nextKey(sessionId: string, kind: 'hb' | 'pause' | 'resume' | 'close'): string {
    this.seq += 1;
    return `${sessionId}:${kind}:${this.seq}`;
  }

  /**
   * Update the active study context. Passing null stops tracking and flushes/closes the current session
   * (used for logout, route navigation out of study chambers, locked lessons, or unmount).
   */
  setContext(nextContext: StudySessionContext | null, options: { keepalive?: boolean } = {}): Promise<void> {
    const nextKey = nextContext ? makeContextKey(nextContext) : null;

    if (nextKey === this.activeContextKey) {
      if (nextContext && this.isDocumentVisible() && !this.currentSession && !this.inFlightStart) {
        return this.ensureSession().then(() => undefined);
      }
      return Promise.resolve();
    }

    const prevSession = this.currentSession;
    const prevContext = this.activeContext;
    const keepalive = Boolean(options.keepalive);

    // Advance epoch immediately so every pending start/heartbeat for the old context is invalidated.
    this.epoch += 1;
    this.activeContext = nextContext;
    this.activeContextKey = nextKey;
    this.currentSession = null;
    this.queuedHeartbeat = null;
    this.failedHeartbeatKey = null;

    const tasks: Promise<void>[] = [];
    if (prevSession) {
      tasks.push(this.sendClose(prevSession.context, prevSession.sessionId, prevSession.status === 'active', keepalive));
    }

    if (!nextContext) {
      // Logout resets user association immediately so stale close progress cannot leak across accounts.
      if (!prevContext || prevContext.userId !== undefined) {
        this.emit({
          state: 'idle',
          sessionId: null,
          context: null,
          errorCode: null,
          message: null,
          retryable: false,
        });
      }
      return Promise.all(tasks).then(() => undefined);
    }

    if (this.isDocumentVisible()) {
      tasks.push(this.ensureSession().then(() => undefined));
    } else {
      this.emit({
        state: 'paused',
        sessionId: null,
        context: nextContext,
        errorCode: null,
        message: 'Study time tracking is paused while this tab is hidden.',
        retryable: false,
      });
    }

    return Promise.all(tasks).then(() => undefined);
  }

  /**
   * Ensure a single session exists for the active context. Deduplicates concurrent start calls
   * and closes orphaned server sessions if context changed while start was in flight.
   */
  ensureSession(): Promise<ActiveSessionRecord | null> {
    if (!this.activeContext || !this.activeContextKey) return Promise.resolve(null);
    if (this.currentSession && this.currentSession.contextKey === this.activeContextKey) {
      return Promise.resolve(this.currentSession);
    }
    if (
      this.inFlightStart &&
      this.inFlightStart.contextKey === this.activeContextKey &&
      this.inFlightStart.epoch === this.epoch
    ) {
      return this.inFlightStart.promise;
    }

    const startContext = this.activeContext;
    const startContextKey = this.activeContextKey;
    const startEpoch = this.epoch;

    this.emit({
      state: 'starting',
      sessionId: null,
      context: startContext,
      errorCode: null,
      message: null,
      retryable: false,
    });

    const initialVideo = this.getVideoEvidence?.();
    const promise = this.transport
      .start(startContext, initialVideo ? { videoId: initialVideo.videoId } : undefined)
      .then((res) => {
        // Stale start response (lesson switch, account switch, logout, or unmount happened mid-flight).
        if (startEpoch !== this.epoch || this.activeContextKey !== startContextKey) {
          void this.sendClose(startContext, res.sessionId, false, true);
          return null;
        }
        const record: ActiveSessionRecord = {
          sessionId: res.sessionId,
          context: startContext,
          contextKey: startContextKey,
          epoch: startEpoch,
          status: res.status === 'inactive' ? 'inactive' : 'active',
        };
        this.currentSession = record;
        this.failedHeartbeatKey = null;
        if (res.progress) {
          this.onProgress?.(startContext.userId, startContext.lessonId, res.progress);
        }
        if (typeof res.videoDurationVerified === 'boolean') {
          this.onVideoSnapshot?.(startContext.userId, startContext.lessonId, {
            videoId: res.videoId ?? initialVideo?.videoId ?? null,
            videoWatchedSeconds: res.videoWatchedSeconds ?? 0,
            videoDurationSeconds: res.videoDurationSeconds ?? null,
            videoDurationVerified: res.videoDurationVerified,
            videoMetadataSource: res.videoMetadataSource ?? 'none',
            videoEvidenceMet: Boolean(res.videoEvidenceMet),
          });
        }
        // If tab became hidden while start was in flight, immediately pause so hidden time is not credited.
        if (!this.isDocumentVisible()) {
          this.emit({
            state: 'paused',
            sessionId: record.sessionId,
            context: startContext,
            errorCode: null,
            message: null,
            retryable: false,
          });
          void this.enqueueHeartbeat({
            active: false,
            keepalive: true,
            idempotencyKey: this.nextKey(record.sessionId, 'pause'),
          });
        } else {
          this.emit({
            state: 'active',
            sessionId: record.sessionId,
            context: startContext,
            errorCode: null,
            message: null,
            retryable: false,
          });
        }
        return record;
      })
      .catch((err) => {
        if (startEpoch !== this.epoch || this.activeContextKey !== startContextKey) {
          return null;
        }
        const info = extractErrorInfo(err);
        const retryable = isRetryableFailure(info.status, info.code);
        this.emit({
          state: 'error',
          sessionId: null,
          context: startContext,
          errorCode: info.code ?? (info.status ? `HTTP_${info.status}` : 'NETWORK_ERROR'),
          message:
            info.code === 'PREREQUISITES_REQUIRED' || info.code === 'PLAN_REQUIRED'
              ? info.message
              : `Study time tracking could not start. ${info.message} You can keep reading this lesson.`,
          retryable,
        });
        return null;
      })
      .finally(() => {
        if (this.inFlightStart?.promise === promise) {
          this.inFlightStart = null;
        }
      });

    this.inFlightStart = { contextKey: startContextKey, context: startContext, epoch: startEpoch, promise };
    return promise;
  }

  /**
   * Periodic heartbeat tick. Never credits hidden tabs, never overlaps in-flight heartbeats,
   * and retries with the exact same idempotency key after transient failures.
   */
  tick(): Promise<void> {
    if (!this.activeContext || !this.isDocumentVisible()) return Promise.resolve();
    if (!this.currentSession) {
      return this.ensureSession().then(() => undefined);
    }
    if (this.inFlightHeartbeat?.sessionId === this.currentSession.sessionId) {
      return this.inFlightHeartbeat.promise;
    }

    const session = this.currentSession;
    const reuseFailed =
      this.failedHeartbeatKey &&
      this.failedHeartbeatKey.sessionId === session.sessionId &&
      this.failedHeartbeatKey.active === true &&
      !this.failedHeartbeatKey.pauseAfterFlush;
    const idempotencyKey = reuseFailed
      ? this.failedHeartbeatKey!.key
      : this.nextKey(session.sessionId, session.status === 'inactive' ? 'resume' : 'hb');

    return this.enqueueHeartbeat({
      active: true,
      idempotencyKey,
    });
  }

  /**
   * Handle browser visibility transitions:
   * - Hidden: flush legitimately earned active time and atomically pause session to 'inactive'.
   * - Visible: resume existing session (delta = 0 for the hidden gap) or start a new one.
   */
  handleVisibilityChange(visible: boolean): Promise<void> {
    if (!this.activeContext) return Promise.resolve();
    if (!visible) {
      const session = this.currentSession;
      if (!session) {
        if (this.inFlightStart) {
          // ensureSession will immediately pause on resolve if document is still hidden.
          this.emit({
            state: 'paused',
            sessionId: null,
            context: this.activeContext,
            errorCode: null,
            message: null,
            retryable: false,
          });
        }
        return Promise.resolve();
      }
      if (session.status === 'active') {
        return this.enqueueHeartbeat({
          active: true,
          pauseAfterFlush: true,
          keepalive: true,
          idempotencyKey: this.nextKey(session.sessionId, 'pause'),
        });
      }
      this.emit({
        state: 'paused',
        sessionId: session.sessionId,
        context: session.context,
        errorCode: null,
        message: null,
        retryable: false,
      });
      return Promise.resolve();
    }

    // Tab became visible again.
    if (!this.currentSession) {
      return this.ensureSession().then(() => undefined);
    }
    const session = this.currentSession;
    return this.enqueueHeartbeat({
      active: true,
      idempotencyKey: this.nextKey(session.sessionId, 'resume'),
    });
  }

  /**
   * Flush final active time and close the current session (pagehide, unmount, explicit stop).
   * Safe to call multiple times; never double-closes the same session.
   */
  flushAndClose(options: { keepalive?: boolean } = {}): Promise<void> {
    const prevSession = this.currentSession;
    const keepalive = Boolean(options.keepalive);
    this.epoch += 1;
    this.currentSession = null;
    this.queuedHeartbeat = null;
    this.failedHeartbeatKey = null;

    if (!prevSession) {
      return Promise.resolve();
    }
    return this.sendClose(prevSession.context, prevSession.sessionId, prevSession.status === 'active', keepalive);
  }

  /**
   * Manual retry action for the non-blocking tracking failure banner.
   */
  retry(): Promise<void> {
    if (!this.activeContext) return Promise.resolve();
    if (!this.currentSession) {
      return this.ensureSession().then(() => undefined);
    }
    if (this.failedHeartbeatKey && this.failedHeartbeatKey.sessionId === this.currentSession.sessionId) {
      return this.enqueueHeartbeat({
        active: this.failedHeartbeatKey.active,
        pauseAfterFlush: this.failedHeartbeatKey.pauseAfterFlush,
        idempotencyKey: this.failedHeartbeatKey.key,
      });
    }
    return this.tick();
  }

  /**
   * Flush current video playback evidence (e.g., on pause, video end, error, or video switch)
   * through the existing serialized heartbeat pipeline.
   */
  flushVideoEvidence(options: { videoId?: string; videoWatchedSeconds?: number; keepalive?: boolean } = {}): Promise<void> {
    if (!this.activeContext || !this.isDocumentVisible()) return Promise.resolve();
    if (!this.currentSession) return Promise.resolve();
    const evidence = options.videoId
      ? { videoId: options.videoId, videoWatchedSeconds: options.videoWatchedSeconds ?? 0 }
      : this.getVideoEvidence?.() ?? null;
    if (!evidence) return Promise.resolve();
    return this.enqueueHeartbeat({
      active: true,
      keepalive: options.keepalive,
      idempotencyKey: this.nextKey(this.currentSession.sessionId, 'hb'),
      videoOverride: evidence,
    });
  }

  private enqueueHeartbeat(req: QueuedHeartbeat): Promise<void> {
    const session = this.currentSession;
    if (!session || session.epoch !== this.epoch) return Promise.resolve();

    if (this.inFlightHeartbeat && this.inFlightHeartbeat.sessionId === session.sessionId) {
      // Coalesce overlapping request cleanly; never issue concurrent heartbeats for one session.
      // Preserve pause intent over plain active ticks so hiding the tab is never lost,
      // and carry forward explicit video overrides when present.
      if (!this.queuedHeartbeat) {
        this.queuedHeartbeat = req;
      } else if (req.pauseAfterFlush || !req.active) {
        this.queuedHeartbeat = {
          ...req,
          videoOverride: req.videoOverride !== undefined ? req.videoOverride : this.queuedHeartbeat.videoOverride,
        };
      } else if (req.videoOverride !== undefined) {
        this.queuedHeartbeat = {
          ...this.queuedHeartbeat,
          videoOverride: req.videoOverride,
        };
      }
      return this.inFlightHeartbeat.promise;
    }

    const hbEpoch = this.epoch;
    const hbSessionId = session.sessionId;
    const hbContext = session.context;
    const videoEvidence = req.videoOverride !== undefined ? req.videoOverride : (this.getVideoEvidence?.() ?? null);

    const promise = this.transport
      .heartbeat(hbContext, {
        sessionId: hbSessionId,
        active: req.active,
        pauseAfterFlush: req.pauseAfterFlush,
        idempotencyKey: req.idempotencyKey,
        keepalive: req.keepalive,
        ...(videoEvidence ? { videoId: videoEvidence.videoId, videoWatchedSeconds: videoEvidence.videoWatchedSeconds } : {}),
      })
      .then((res) => {
        if (this.failedHeartbeatKey?.sessionId === hbSessionId && this.failedHeartbeatKey.key === req.idempotencyKey) {
          this.failedHeartbeatKey = null;
        }
        // Discard stale response if session or context changed while in flight.
        if (hbEpoch !== this.epoch || this.currentSession?.sessionId !== hbSessionId) {
          return;
        }
        this.currentSession.status = res.status;
        if (res.progress) {
          this.onProgress?.(hbContext.userId, hbContext.lessonId, res.progress);
        }
        if (typeof res.videoDurationVerified === 'boolean') {
          this.onVideoSnapshot?.(hbContext.userId, hbContext.lessonId, {
            videoId: res.videoId ?? videoEvidence?.videoId ?? null,
            videoWatchedSeconds: res.videoWatchedSeconds ?? 0,
            videoDurationSeconds: res.videoDurationSeconds ?? null,
            videoDurationVerified: res.videoDurationVerified,
            videoMetadataSource: res.videoMetadataSource ?? 'none',
            videoEvidenceMet: Boolean(res.videoEvidenceMet),
          });
        }
        if (res.status === 'closed' || res.status === 'expired') {
          this.currentSession = null;
          this.emit({
            state: res.status === 'expired' ? 'expired' : 'idle',
            sessionId: null,
            context: hbContext,
            errorCode: res.status === 'expired' ? 'SESSION_EXPIRED' : 'SESSION_CLOSED',
            message:
              res.status === 'expired'
                ? 'Your study tracking session expired after inactivity. Resume tracking to keep logging time.'
                : null,
            retryable: res.status === 'expired',
          });
          return;
        }
        this.emit({
          state: res.status === 'inactive' ? 'paused' : 'active',
          sessionId: hbSessionId,
          context: hbContext,
          errorCode: null,
          message: null,
          retryable: false,
        });
      })
      .catch((err) => {
        if (hbEpoch !== this.epoch || this.currentSession?.sessionId !== hbSessionId) {
          return;
        }
        const info = extractErrorInfo(err);
        if (info.code === 'SESSION_EXPIRED' || info.code === 'SESSION_CLOSED' || info.status === 404) {
          this.currentSession = null;
          this.failedHeartbeatKey = null;
          this.queuedHeartbeat = null;
          this.emit({
            state: info.code === 'SESSION_EXPIRED' ? 'expired' : 'error',
            sessionId: null,
            context: hbContext,
            errorCode: info.code ?? 'SESSION_CLOSED',
            message:
              info.code === 'SESSION_EXPIRED'
                ? 'Your study tracking session expired after inactivity. Resume tracking to keep logging time.'
                : 'Your study tracking session ended on the server. Resume tracking to keep logging time.',
            retryable: true,
          });
          return;
        }

        const retryable = isRetryableFailure(info.status, info.code);
        if (retryable && info.code !== 'SESSION_CONFLICT') {
          // Retain the exact same idempotency key so the next retry is safely deduplicated.
          this.failedHeartbeatKey = {
            sessionId: hbSessionId,
            key: req.idempotencyKey,
            active: req.active,
            pauseAfterFlush: req.pauseAfterFlush,
          };
        }
        this.emit({
          state: 'error',
          sessionId: hbSessionId,
          context: hbContext,
          errorCode: info.code ?? (info.status ? `HTTP_${info.status}` : 'NETWORK_ERROR'),
          message:
            info.code === 'SESSION_CONFLICT'
              ? 'Study time synced from another update. Retry tracking to continue.'
              : 'Study time tracking is temporarily unavailable. You can keep studying this lesson.',
          retryable,
        });
      })
      .finally(() => {
        if (this.inFlightHeartbeat?.promise === promise) {
          this.inFlightHeartbeat = null;
        }
        const queued = this.queuedHeartbeat;
        this.queuedHeartbeat = null;
        if (queued && this.currentSession?.sessionId === hbSessionId && this.epoch === hbEpoch) {
          void this.enqueueHeartbeat(queued);
        }
      });

    this.inFlightHeartbeat = {
      sessionId: hbSessionId,
      epoch: hbEpoch,
      key: req.idempotencyKey,
      promise,
    };
    return promise;
  }

  private sendClose(
    context: StudySessionContext,
    sessionId: string,
    flushActive: boolean,
    keepalive: boolean,
  ): Promise<void> {
    if (this.closedSessionIds.has(sessionId)) return Promise.resolve();
    this.closedSessionIds.add(sessionId);
    const idempotencyKey = flushActive ? this.nextKey(sessionId, 'close') : undefined;
    const videoEvidence = flushActive ? this.getVideoEvidence?.() ?? null : null;
    return this.transport
      .close(context, {
        sessionId,
        flushActive,
        idempotencyKey,
        keepalive,
        ...(videoEvidence ? { videoId: videoEvidence.videoId, videoWatchedSeconds: videoEvidence.videoWatchedSeconds } : {}),
      })
      .then((res) => {
        // Only apply progress if the same user is still active (never leak across account switch/logout).
        if (res.progress && this.activeContext?.userId === context.userId) {
          this.onProgress?.(context.userId, context.lessonId, res.progress);
        }
        if (typeof res.videoDurationVerified === 'boolean' && this.activeContext?.userId === context.userId) {
          this.onVideoSnapshot?.(context.userId, context.lessonId, {
            videoId: res.videoId ?? videoEvidence?.videoId ?? null,
            videoWatchedSeconds: res.videoWatchedSeconds ?? 0,
            videoDurationSeconds: res.videoDurationSeconds ?? null,
            videoDurationVerified: res.videoDurationVerified,
            videoMetadataSource: res.videoMetadataSource ?? 'none',
            videoEvidenceMet: Boolean(res.videoEvidenceMet),
          });
        }
      })
      .catch(() => {
        // Best-effort close; server-side inactivity timeout also expires abandoned sessions.
      });
  }
}
