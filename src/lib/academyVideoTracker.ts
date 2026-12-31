import { SAFE_VIDEO_ID_RE } from './academySession.ts';
import { sanitizeMediaEmbedUrl } from './security/safeExternalUrl.ts';

export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
export const SEEK_JUMP_TOLERANCE_SECONDS = 3;
export const MAX_PLAYER_WALL_DRIFT_SECONDS = 1.5;

export const YOUTUBE_PLAYER_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export type YoutubePlayerStateCode = (typeof YOUTUBE_PLAYER_STATE)[keyof typeof YOUTUBE_PLAYER_STATE];

export type YoutubePlayerLabel =
  | 'idle'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export type ParsedYoutubeMessage =
  | { event: 'onReady' }
  | { event: 'onStateChange'; state: YoutubePlayerStateCode }
  | { event: 'infoDelivery'; state?: YoutubePlayerStateCode; currentTime?: number }
  | { event: 'onError'; code: number };

export interface VideoPlaybackEvidence {
  videoId: string;
  videoWatchedSeconds: number;
}

export interface VideoTrackerSnapshot {
  videoId: string | null;
  playerState: YoutubePlayerLabel;
  currentTimeSeconds: number;
  uniqueWatchedSeconds: number;
  seekDetected: boolean;
  errorCode: number | null;
  errorMessage: string | null;
}

type Interval = [number, number];

function isValidStateCode(value: unknown): value is YoutubePlayerStateCode {
  return (
    value === YOUTUBE_PLAYER_STATE.UNSTARTED ||
    value === YOUTUBE_PLAYER_STATE.ENDED ||
    value === YOUTUBE_PLAYER_STATE.PLAYING ||
    value === YOUTUBE_PLAYER_STATE.PAUSED ||
    value === YOUTUBE_PLAYER_STATE.BUFFERING ||
    value === YOUTUBE_PLAYER_STATE.CUED
  );
}

function stateCodeToLabel(code: YoutubePlayerStateCode): YoutubePlayerLabel {
  switch (code) {
    case YOUTUBE_PLAYER_STATE.PLAYING:
      return 'playing';
    case YOUTUBE_PLAYER_STATE.PAUSED:
      return 'paused';
    case YOUTUBE_PLAYER_STATE.BUFFERING:
      return 'buffering';
    case YOUTUBE_PLAYER_STATE.ENDED:
      return 'ended';
    case YOUTUBE_PLAYER_STATE.CUED:
    case YOUTUBE_PLAYER_STATE.UNSTARTED:
    default:
      return 'ready';
  }
}

export function mapYoutubePlayerError(code: number): string {
  switch (code) {
    case 2:
      return 'The YouTube player rejected an invalid video ID parameter.';
    case 5:
      return 'This video cannot be played in the embedded HTML5 player. Try opening it directly on YouTube.';
    case 100:
      return 'This video is unavailable, removed, or marked private on YouTube.';
    case 101:
    case 150:
      return 'The video owner does not allow embedded playback. Open it directly on YouTube to watch.';
    default:
      return `Embedded video playback failed (error ${code}). Open it directly on YouTube to continue.`;
  }
}

export function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Reuses sanitizeMediaEmbedUrl() to guarantee https://www.youtube-nocookie.com/embed/<safeId>,
 * then appends strictly validated enablejsapi=1 parameters for the official YouTube IFrame
 * postMessage protocol (requires zero external script-src changes).
 */
export function buildSafeYoutubePlayerUrl(
  rawEmbedUrl: string | null | undefined,
  origin: string | null | undefined,
  widgetId: string | number,
): string | null {
  const safeBase = sanitizeMediaEmbedUrl(rawEmbedUrl);
  if (!safeBase) return null;
  const parsed = new URL(safeBase);
  if (parsed.origin !== YOUTUBE_EMBED_ORIGIN) return null;
  const idMatch = parsed.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{6,20})$/);
  if (!idMatch || !SAFE_VIDEO_ID_RE.test(idMatch[1])) return null;

  parsed.searchParams.set('enablejsapi', '1');
  parsed.searchParams.set('playsinline', '1');
  parsed.searchParams.set('rel', '0');
  parsed.searchParams.set('widgetid', String(widgetId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || '1');

  if (typeof origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(origin.trim())) {
    parsed.searchParams.set('origin', origin.trim());
  }
  return parsed.toString();
}

/**
 * Strictly parses official YouTube IFrame embed postMessage payloads.
 * Caller MUST verify `event.origin === YOUTUBE_EMBED_ORIGIN` and
 * `event.source === iframe.contentWindow` before invoking this helper.
 *
 * Intentionally ignores any `duration` field from the iframe — authoritative
 * duration comes strictly from the server's YouTube Data API lookup.
 */
export function parseYoutubePlayerMessage(rawData: unknown): ParsedYoutubeMessage | null {
  let obj: unknown = rawData;
  if (typeof rawData === 'string') {
    if (rawData.length > 16_384) return null;
    try {
      obj = JSON.parse(rawData);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const msg = obj as Record<string, unknown>;

  if (msg.event === 'onReady') {
    return { event: 'onReady' };
  }
  if (msg.event === 'onStateChange' && isValidStateCode(msg.info)) {
    return { event: 'onStateChange', state: msg.info };
  }
  if (msg.event === 'onError' && typeof msg.info === 'number' && Number.isInteger(msg.info)) {
    return { event: 'onError', code: msg.info };
  }
  if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object' && !Array.isArray(msg.info)) {
    const info = msg.info as Record<string, unknown>;
    const state = isValidStateCode(info.playerState) ? info.playerState : undefined;
    const currentTime =
      typeof info.currentTime === 'number' && Number.isFinite(info.currentTime) && info.currentTime >= 0 && info.currentTime <= 86_400
        ? info.currentTime
        : undefined;
    if (state === undefined && currentTime === undefined) return null;
    return { event: 'infoDelivery', state, currentTime };
  }
  return null;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + 0.25) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push([curr[0], curr[1]]);
    }
  }
  return merged;
}

function totalIntervalSeconds(intervals: Interval[]): number {
  let sum = 0;
  for (const [start, end] of intervals) {
    if (end > start) sum += end - start;
  }
  return Math.max(0, sum);
}

/**
 * Pure, deterministic tracker for video playback evidence.
 *
 * Guarantees:
 * - Tracks unique continuously played intervals so seeking directly to the end
 *   or replaying a short loop never inflates watched seconds.
 * - Only accumulates watched time while playerState === 'playing' AND tab is visible.
 * - Bounds each playback step by wall-clock elapsed time to resist playback-rate / jump tampering.
 * - Resets completely whenever the selected videoId changes.
 * - Never produces videoDurationSeconds or videoCompleted booleans.
 */
export class AcademyVideoPlaybackTracker {
  private videoId: string | null = null;
  private playerState: YoutubePlayerLabel = 'idle';
  private documentVisible = true;
  private intervals: Interval[] = [];
  private lastSampleTimeSec: number | null = null;
  private lastSampleWallMs: number | null = null;
  private totalWallPlaySec = 0;
  private currentTimeSeconds = 0;
  private seekDetected = false;
  private errorCode: number | null = null;
  private errorMessage: string | null = null;

  selectVideo(videoId: string | null): boolean {
    const normalized = videoId && SAFE_VIDEO_ID_RE.test(videoId) ? videoId : null;
    if (normalized === this.videoId) return false;
    this.videoId = normalized;
    this.playerState = normalized ? 'idle' : 'idle';
    this.intervals = [];
    this.lastSampleTimeSec = null;
    this.lastSampleWallMs = null;
    this.totalWallPlaySec = 0;
    this.currentTimeSeconds = 0;
    this.seekDetected = false;
    this.errorCode = null;
    this.errorMessage = null;
    return true;
  }

  setDocumentVisible(visible: boolean, nowMs: number): void {
    this.documentVisible = visible;
    // Reset continuity anchor when visibility toggles so hidden time is never bridged.
    this.lastSampleWallMs = visible ? nowMs : null;
    this.lastSampleTimeSec = null;
  }

  applyMessage(msg: ParsedYoutubeMessage, nowMs: number): { shouldFlush: boolean; stateChanged: boolean } {
    if (!this.videoId) return { shouldFlush: false, stateChanged: false };

    if (msg.event === 'onReady') {
      const changed = this.playerState !== 'ready' && this.playerState !== 'playing';
      if (this.playerState === 'idle') this.playerState = 'ready';
      return { shouldFlush: false, stateChanged: changed };
    }

    if (msg.event === 'onError') {
      this.errorCode = msg.code;
      this.errorMessage = mapYoutubePlayerError(msg.code);
      this.playerState = 'error';
      this.lastSampleTimeSec = null;
      this.lastSampleWallMs = null;
      return { shouldFlush: true, stateChanged: true };
    }

    let stateChanged = false;
    let shouldFlush = false;

    if (msg.event === 'onStateChange') {
      const prev = this.playerState;
      const next = stateCodeToLabel(msg.state);
      this.playerState = next;
      if (next !== 'error') {
        this.errorCode = null;
        this.errorMessage = null;
      }
      stateChanged = prev !== next;

      if (next !== 'playing') {
        // Leaving playback breaks segment continuity and flushes earned time if we were playing.
        this.lastSampleTimeSec = null;
        this.lastSampleWallMs = null;
        if (prev === 'playing') shouldFlush = true;
      } else {
        this.lastSampleWallMs = nowMs;
        this.lastSampleTimeSec = this.currentTimeSeconds;
      }
      return { shouldFlush, stateChanged };
    }

    // infoDelivery
    if (msg.state !== undefined) {
      const prev = this.playerState;
      const next = stateCodeToLabel(msg.state);
      this.playerState = next;
      if (prev !== next) {
        stateChanged = true;
        if (prev === 'playing' && next !== 'playing') {
          shouldFlush = true;
        }
      }
      if (next !== 'playing') {
        if (typeof msg.currentTime === 'number') {
          if (Math.abs(msg.currentTime - this.currentTimeSeconds) > SEEK_JUMP_TOLERANCE_SECONDS) {
            this.seekDetected = true;
          }
          this.currentTimeSeconds = msg.currentTime;
        }
        this.lastSampleTimeSec = null;
        this.lastSampleWallMs = null;
        return { shouldFlush, stateChanged };
      }
    }

    if (typeof msg.currentTime === 'number') {
      this.recordTimeSample(msg.currentTime, nowMs);
    }
    return { shouldFlush, stateChanged };
  }

  private recordTimeSample(posSec: number, nowMs: number): void {
    const prevPos = this.lastSampleTimeSec;
    const prevWall = this.lastSampleWallMs;
    const prevDisplayedPos = this.currentTimeSeconds;
    this.currentTimeSeconds = posSec;

    if (this.playerState !== 'playing' || !this.documentVisible) {
      if (Math.abs(posSec - prevDisplayedPos) > SEEK_JUMP_TOLERANCE_SECONDS) {
        this.seekDetected = true;
      }
      this.lastSampleTimeSec = null;
      this.lastSampleWallMs = null;
      return;
    }

    if (prevPos === null || prevWall === null) {
      this.lastSampleTimeSec = posSec;
      this.lastSampleWallMs = nowMs;
      return;
    }

    const posDelta = posSec - prevPos;
    const wallDelta = Math.max(0, (nowMs - prevWall) / 1000);
    this.totalWallPlaySec += wallDelta;

    // Seeking backward or repeated identical timestamps do not advance played segments.
    if (posDelta <= 0) {
      if (posDelta < -SEEK_JUMP_TOLERANCE_SECONDS) {
        this.seekDetected = true;
      }
      this.lastSampleTimeSec = posSec;
      this.lastSampleWallMs = nowMs;
      return;
    }

    // Seeking forward beyond tolerance (or faster than wall clock allows) starts a new segment without bridging the gap.
    const maxAllowedAdvance = Math.max(SEEK_JUMP_TOLERANCE_SECONDS, wallDelta + MAX_PLAYER_WALL_DRIFT_SECONDS);
    if (posDelta > maxAllowedAdvance) {
      this.seekDetected = true;
      this.lastSampleTimeSec = posSec;
      this.lastSampleWallMs = nowMs;
      return;
    }

    // Credit at most the actual wall-clock elapsed budget (immune to high-frequency event bursts).
    const alreadyCredited = totalIntervalSeconds(this.intervals);
    const remainingWallBudget = Math.max(0, this.totalWallPlaySec + MAX_PLAYER_WALL_DRIFT_SECONDS - alreadyCredited);
    const stepCredit = Math.min(posDelta, wallDelta + MAX_PLAYER_WALL_DRIFT_SECONDS, remainingWallBudget);
    const cappedEnd = prevPos + stepCredit;
    if (cappedEnd > prevPos) {
      this.intervals.push([prevPos, cappedEnd]);
      this.intervals = mergeIntervals(this.intervals);
    }

    this.lastSampleTimeSec = posSec;
    this.lastSampleWallMs = nowMs;
  }

  getEvidence(): VideoPlaybackEvidence | null {
    if (!this.videoId) return null;
    return {
      videoId: this.videoId,
      videoWatchedSeconds: Math.floor(totalIntervalSeconds(this.intervals)),
    };
  }

  getSnapshot(): VideoTrackerSnapshot {
    return {
      videoId: this.videoId,
      playerState: this.playerState,
      currentTimeSeconds: Math.floor(this.currentTimeSeconds),
      uniqueWatchedSeconds: Math.floor(totalIntervalSeconds(this.intervals)),
      seekDetected: this.seekDetected,
      errorCode: this.errorCode,
      errorMessage: this.errorMessage,
    };
  }
}
