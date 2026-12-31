import {
  LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS,
  LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS,
  LESSON_SESSION_VIDEO_COMPLETION_RATIO,
} from './academy.ts';

export type AcademySessionStatus = 'active' | 'inactive' | 'closed' | 'expired';
export type VideoMetadataSource = 'none' | 'youtube_api' | 'unverified';

export const MAX_SESSION_ACCUMULATED_SECONDS = 86_400;
export const MIN_VERIFIED_VIDEO_DURATION_SECONDS = 10;
export const SAFE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{6,20}$/;

export const VIDEO_EVIDENCE_LIMITATION_NOTE =
  'Browser playback events reflect reported player time bounded by server-observed elapsed time and are not cryptographic proof of attention or viewing.';

export interface AuthoritativeVideoMetadata {
  videoId: string;
  durationSeconds: number;
  source: 'youtube_api';
  title?: string;
}

export interface SessionLifecycleState {
  status: AcademySessionStatus;
  lastHeartbeatAt: string;
  accumulatedSeconds: number;
  videoId: string | null;
  videoWatchedSeconds: number;
  videoDurationSeconds: number | null;
  videoDurationVerified: boolean;
  videoMetadataSource: VideoMetadataSource;
}

export type AcademySessionErrorCode =
  | 'SESSION_CLOSED'
  | 'SESSION_EXPIRED'
  | 'SESSION_CONFLICT'
  | 'PLAN_REQUIRED'
  | 'PREREQUISITES_REQUIRED';

export type HeartbeatTransitionResult =
  | {
      ok: false;
      httpStatus: 409;
      code: 'SESSION_CLOSED' | 'SESSION_EXPIRED';
      status: 'closed' | 'expired';
      inactiveExpired: boolean;
      error: string;
      expiredAt?: string;
    }
  | {
      ok: true;
      nextStatus: 'active' | 'inactive';
      deltaSeconds: number;
      nextAccumulatedSeconds: number;
      effectiveLastHeartbeatAt: string;
      nextVideoId: string | null;
      nextVideoWatchedSeconds: number;
      nextVideoDurationSeconds: number | null;
      nextVideoDurationVerified: boolean;
      nextVideoMetadataSource: VideoMetadataSource;
      videoEvidenceMet: boolean;
      resumedFromInactive: boolean;
    };

/**
 * Parse an ISO-8601 duration string (e.g. YouTube contentDetails.duration like "PT1H2M30S")
 * into whole seconds bounded to [1, 86400]. Returns null for invalid or unsupported values.
 */
export function parseIso8601DurationSeconds(iso: unknown): number | null {
  if (typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  const match = trimmed.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const minutes = match[3] ? Number(match[3]) : 0;
  const seconds = match[4] ? Number(match[4]) : 0;
  if (!Number.isFinite(days) || !Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  const total = days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
  if (!Number.isInteger(total) || total < 1 || total > MAX_SESSION_ACCUMULATED_SECONDS) {
    return null;
  }
  return total;
}

/**
 * Pure, deterministic session lifecycle & evidence validator shared by Express and Cloudflare Worker.
 *
 * Guarantees:
 * - Closed and expired sessions are rejected and NEVER accumulate time or video progress.
 * - Sessions idle past LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS transition to 'expired'.
 * - Inactive heartbeats pause accumulation (deltaSeconds = 0) and mark status = 'inactive'.
 * - Resuming from 'inactive' back to 'active' records deltaSeconds = 0 for the idle gap.
 * - Backward clock skew produces deltaSeconds = 0 and never regresses lastHeartbeatAt.
 * - Applied deltaSeconds never pushes accumulatedSeconds past MAX_SESSION_ACCUMULATED_SECONDS.
 * - Client-supplied videoDurationSeconds is NEVER trusted; video completion requires
 *   authoritative server-verified metadata (`videoDurationVerified === true`).
 * - Reported watched-time advance is strictly bounded by server-observed `deltaSeconds`.
 */
export function evaluateSessionHeartbeatTransition(params: {
  session: SessionLifecycleState;
  nowIso: string;
  active: boolean;
  pauseAfterFlush?: boolean;
  requestedVideoId?: string;
  requestedVideoWatchedSeconds?: number;
  authoritativeVideo?: AuthoritativeVideoMetadata | null;
}): HeartbeatTransitionResult {
  const {
    session,
    nowIso,
    active,
    pauseAfterFlush,
    requestedVideoId,
    requestedVideoWatchedSeconds,
    authoritativeVideo,
  } = params;

  if (session.status === 'closed') {
    return {
      ok: false,
      httpStatus: 409,
      code: 'SESSION_CLOSED',
      status: 'closed',
      inactiveExpired: false,
      error: 'This study session is already closed and cannot accept further heartbeats.',
    };
  }

  if (session.status === 'expired') {
    return {
      ok: false,
      httpStatus: 409,
      code: 'SESSION_EXPIRED',
      status: 'expired',
      inactiveExpired: true,
      error: 'This study session has expired due to inactivity. Start a new session to continue tracking.',
    };
  }

  const lastMs = Date.parse(session.lastHeartbeatAt);
  const nowMs = Date.parse(nowIso);
  const elapsedSeconds =
    Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs > lastMs
      ? Math.floor((nowMs - lastMs) / 1000)
      : 0;
  // Never regress the stored watermark backward on clock skew.
  const effectiveLastHeartbeatAt =
    Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs < lastMs
      ? session.lastHeartbeatAt
      : nowIso;

  if (elapsedSeconds > LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS) {
    return {
      ok: false,
      httpStatus: 409,
      code: 'SESSION_EXPIRED',
      status: 'expired',
      inactiveExpired: true,
      expiredAt: effectiveLastHeartbeatAt,
      error: 'This study session expired after inactivity timeout. Start a new session to resume tracking.',
    };
  }

  const resumedFromInactive = session.status === 'inactive' && active && !pauseAfterFlush;
  const nextStatus: 'active' | 'inactive' = active && !pauseAfterFlush ? 'active' : 'inactive';

  // Only credit elapsed time when the session was already active and this heartbeat confirms active presence.
  const rawDeltaSeconds =
    session.status === 'active' && active && elapsedSeconds > 0
      ? Math.min(elapsedSeconds, LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS)
      : 0;

  const baseAccumulated = Math.min(MAX_SESSION_ACCUMULATED_SECONDS, Math.max(0, session.accumulatedSeconds));
  const nextAccumulatedSeconds = Math.min(MAX_SESSION_ACCUMULATED_SECONDS, baseAccumulated + rawDeltaSeconds);
  const deltaSeconds = nextAccumulatedSeconds - baseAccumulated;

  // Resolve trusted video metadata — NEVER from browser-supplied duration.
  let nextVideoId = session.videoId;
  let nextVideoDurationSeconds = session.videoDurationVerified ? session.videoDurationSeconds : null;
  let nextVideoDurationVerified = session.videoDurationVerified;
  let nextVideoMetadataSource: VideoMetadataSource = session.videoDurationVerified
    ? session.videoMetadataSource
    : 'none';
  let prevWatched = Math.max(0, session.videoWatchedSeconds);

  if (
    authoritativeVideo &&
    SAFE_VIDEO_ID_RE.test(authoritativeVideo.videoId) &&
    Number.isInteger(authoritativeVideo.durationSeconds) &&
    authoritativeVideo.durationSeconds >= 1 &&
    authoritativeVideo.durationSeconds <= MAX_SESSION_ACCUMULATED_SECONDS
  ) {
    if (nextVideoId !== authoritativeVideo.videoId) {
      // Switching videos resets per-video watched progress so old seconds cannot carry over.
      prevWatched = 0;
    }
    nextVideoId = authoritativeVideo.videoId;
    nextVideoDurationSeconds = authoritativeVideo.durationSeconds;
    nextVideoDurationVerified = true;
    nextVideoMetadataSource = authoritativeVideo.source;
  } else if (
    requestedVideoId &&
    SAFE_VIDEO_ID_RE.test(requestedVideoId) &&
    requestedVideoId !== nextVideoId
  ) {
    // Switching to an unverified video MUST reset prior verified video progress so it cannot carry over.
    nextVideoId = requestedVideoId;
    prevWatched = 0;
    nextVideoDurationSeconds = null;
    nextVideoDurationVerified = false;
    nextVideoMetadataSource = 'unverified';
  }

  // Only advance watched seconds using server-observed elapsed delta when active and verified.
  let nextVideoWatchedSeconds = prevWatched;
  if (
    nextVideoDurationVerified &&
    nextVideoDurationSeconds !== null &&
    typeof requestedVideoWatchedSeconds === 'number' &&
    Number.isFinite(requestedVideoWatchedSeconds) &&
    deltaSeconds > 0
  ) {
    const requestedAdvance = Math.max(0, Math.floor(requestedVideoWatchedSeconds) - prevWatched);
    const allowedAdvance = Math.min(requestedAdvance, deltaSeconds);
    nextVideoWatchedSeconds = Math.min(nextVideoDurationSeconds, prevWatched + allowedAdvance);
  }

  const videoEvidenceMet = Boolean(
    nextVideoDurationVerified &&
      nextVideoDurationSeconds !== null &&
      nextVideoDurationSeconds >= MIN_VERIFIED_VIDEO_DURATION_SECONDS &&
      nextVideoWatchedSeconds >= Math.ceil(nextVideoDurationSeconds * LESSON_SESSION_VIDEO_COMPLETION_RATIO),
  );

  return {
    ok: true,
    nextStatus,
    deltaSeconds,
    nextAccumulatedSeconds,
    effectiveLastHeartbeatAt,
    nextVideoId,
    nextVideoWatchedSeconds,
    nextVideoDurationSeconds,
    nextVideoDurationVerified,
    nextVideoMetadataSource,
    videoEvidenceMet,
    resumedFromInactive,
  };
}
