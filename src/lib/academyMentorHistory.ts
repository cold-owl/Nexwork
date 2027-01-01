/**
 * Shared deterministic helpers for AI Mentor conversation history:
 * - Keyset cursor encoding/decoding & strict validation
 * - Chronological sorting with safe same-timestamp tie-breaking
 * - Deduplicating merge for concurrent fetches & sends
 * - Bounded visible window slicing for responsive transcript rendering
 * - Truthful provider status derivation (configured vs confirmed available vs fallback)
 *
 * Pure module with zero DOM, Node, or Worker runtime imports.
 */
import type { MentorMessageRecord } from './academy.ts';

export const MENTOR_HISTORY_MIN_LIMIT = 1;
export const MENTOR_HISTORY_DEFAULT_LIMIT = 20;
export const MENTOR_HISTORY_MAX_LIMIT = 50;
export const MENTOR_VISIBLE_WINDOW_STEP = 60;
export const MENTOR_PREVIEW_STORE_MAX_MESSAGES = 500;

export const MENTOR_PROMPT_MIN_CHARS = 2;
export const MENTOR_PROMPT_MAX_CHARS = 2000;
export const MENTOR_CODE_MAX_CHARS = 8000;

const MENTOR_CURSOR_MAX_LENGTH = 256;
const MENTOR_CURSOR_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const MENTOR_ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const POSITIVE_INT_RE = /^\d+$/;

export interface MentorHistoryCursor {
  createdAt: string;
  id: string;
}

export interface MentorHistoryPage {
  messages: MentorMessageRecord[];
  hasMore: boolean;
  nextCursor: string | null;
  limit: number;
}

export type MentorProviderAvailabilityState =
  | 'unconfigured'
  | 'configured_unconfirmed'
  | 'confirmed_available'
  | 'degraded_fallback';

export interface MentorProviderStatusSummary {
  state: MentorProviderAvailabilityState;
  label: string;
  detail: string;
}

/** Encode a keyset cursor using URL-safe base64 without Node Buffer dependencies. */
export function encodeMentorCursor(cursor: MentorHistoryCursor): string {
  const payload = `${cursor.createdAt}|${cursor.id}`;
  const encoded = btoa(payload);
  return encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Strictly decode and validate a keyset cursor; returns null on malformed input. */
export function decodeMentorCursor(raw: string | null | undefined): MentorHistoryCursor | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MENTOR_CURSOR_MAX_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  const padded = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  let decoded = '';
  try {
    decoded = atob(padded + '='.repeat(padLen));
  } catch {
    return null;
  }
  const sep = decoded.indexOf('|');
  if (sep <= 0 || decoded.indexOf('|', sep + 1) !== -1) return null;
  const createdAt = decoded.slice(0, sep);
  const id = decoded.slice(sep + 1);
  if (!MENTOR_ISO_TS_RE.test(createdAt) || Number.isNaN(Date.parse(createdAt))) return null;
  if (!MENTOR_CURSOR_ID_RE.test(id)) return null;
  return { createdAt, id };
}

/** Parse and validate `limit` and `before` query parameters identically in Worker and Express. */
export function parseMentorHistoryQueryParams(params: {
  limit?: unknown;
  before?: unknown;
}):
  | { ok: true; limit: number; cursor: MentorHistoryCursor | null }
  | { ok: false; error: string } {
  let limit = MENTOR_HISTORY_DEFAULT_LIMIT;
  if (params.limit !== undefined && params.limit !== null && String(params.limit).trim() !== '') {
    const rawLimit = typeof params.limit === 'string' ? params.limit.trim() : String(params.limit);
    if (!POSITIVE_INT_RE.test(rawLimit)) {
      return {
        ok: false,
        error: `Invalid limit parameter. Provide an integer between ${MENTOR_HISTORY_MIN_LIMIT} and ${MENTOR_HISTORY_MAX_LIMIT}.`,
      };
    }
    const parsedLimit = Number(rawLimit);
    if (
      !Number.isSafeInteger(parsedLimit) ||
      parsedLimit < MENTOR_HISTORY_MIN_LIMIT ||
      parsedLimit > MENTOR_HISTORY_MAX_LIMIT
    ) {
      return {
        ok: false,
        error: `limit must be between ${MENTOR_HISTORY_MIN_LIMIT} and ${MENTOR_HISTORY_MAX_LIMIT}.`,
      };
    }
    limit = parsedLimit;
  }

  let cursor: MentorHistoryCursor | null = null;
  if (params.before !== undefined && params.before !== null && String(params.before).trim() !== '') {
    if (typeof params.before !== 'string') {
      return { ok: false, error: 'Invalid pagination cursor.' };
    }
    const decoded = decodeMentorCursor(params.before);
    if (!decoded) {
      return { ok: false, error: 'Invalid or corrupted pagination cursor.' };
    }
    cursor = decoded;
  }

  return { ok: true, limit, cursor };
}

/**
 * Guarantee an assistant reply timestamp is strictly later than its paired user prompt
 * so keyset DB ordering `(created_at DESC, id DESC)` never flips prompt and reply across pages.
 */
export function buildMentorAssistantTimestamp(userCreatedAtIso: string, nowMs = Date.now()): string {
  const userMs = Date.parse(userCreatedAtIso);
  if (Number.isNaN(userMs)) return new Date(nowMs).toISOString();
  return new Date(Math.max(nowMs, userMs + 1)).toISOString();
}

/** Strict chronological ascending comparator with deterministic same-timestamp tie-breaking. */
export function compareMentorMessages(a: MentorMessageRecord, b: MentorMessageRecord): number {
  const aMs = Date.parse(a.createdAt);
  const bMs = Date.parse(b.createdAt);
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs !== bMs) {
    return aMs - bMs;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? -1 : 1;
  }
  if (a.role !== b.role) {
    // Same-millisecond legacy rows must always display learner prompt before mentor reply.
    return a.role === 'user' ? -1 : 1;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Merge existing and incoming Mentor messages without duplicates, always returning
 * chronological ascending order (oldest -> newest).
 */
export function mergeMentorMessages(
  existing: readonly MentorMessageRecord[],
  incoming: readonly MentorMessageRecord[],
): MentorMessageRecord[] {
  const byId = new Map<string, MentorMessageRecord>();
  for (const msg of existing) {
    if (msg && msg.id) byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    if (msg && msg.id) byId.set(msg.id, msg);
  }
  return Array.from(byId.values()).sort(compareMentorMessages);
}

/**
 * Convert `limit + 1` rows ordered `(created_at DESC, id DESC)` into a chronological page
 * plus `hasMore` and an opaque `nextCursor` referencing the oldest returned message.
 */
export function buildMentorHistoryPage(
  rowsDesc: readonly MentorMessageRecord[],
  limit: number,
): MentorHistoryPage {
  const hasMore = rowsDesc.length > limit;
  const pageDesc = rowsDesc.slice(0, limit);
  const oldest = pageDesc.length > 0 ? pageDesc[pageDesc.length - 1] : null;
  const nextCursor =
    hasMore && oldest ? encodeMentorCursor({ createdAt: oldest.createdAt, id: oldest.id }) : null;
  const messages = mergeMentorMessages([], pageDesc);
  return { messages, hasMore, nextCursor, limit };
}

/** Bound the number of mounted transcript entries so long histories stay responsive. */
export function sliceVisibleMentorWindow(
  messages: readonly MentorMessageRecord[],
  visibleLimit: number = MENTOR_VISIBLE_WINDOW_STEP,
): { visibleMessages: MentorMessageRecord[]; hiddenCount: number } {
  const safeLimit = Math.max(1, Math.floor(visibleLimit));
  if (messages.length <= safeLimit) {
    return { visibleMessages: messages.slice(), hiddenCount: 0 };
  }
  const hiddenCount = messages.length - safeLimit;
  return {
    visibleMessages: messages.slice(hiddenCount),
    hiddenCount,
  };
}

/**
 * Derive an honest status distinguishing:
 * - unconfigured (no server credentials)
 * - configured_unconfirmed (env vars present, no live response verified yet)
 * - confirmed_available (at least one live AI response succeeded in history/session)
 * - degraded_fallback (configured, but the latest reply fell back to local Socratic guidance)
 */
export function resolveMentorProviderStatus(params: {
  aiConfigured: boolean;
  aiProviderLabel: string;
  aiModel: string | null;
  aiDiagnosticMessage?: string | null;
  liveConfirmed: boolean;
  lastReplyFallback: boolean;
  lastStatusNote?: string | null;
}): MentorProviderStatusSummary {
  const providerWithModel = `${params.aiProviderLabel}${params.aiModel ? ` · ${params.aiModel}` : ''}`;

  if (!params.aiConfigured) {
    return {
      state: 'unconfigured',
      label: 'Local Socratic Only',
      detail:
        params.aiDiagnosticMessage ||
        'Live AI mentor is not configured on the server. Replies use local Socratic study prompts.',
    };
  }

  if (params.lastReplyFallback) {
    return {
      state: 'degraded_fallback',
      label: 'Fallback Active',
      detail:
        params.lastStatusNote ||
        `Configured (${providerWithModel}), but the latest reply could not reach live AI and used local Socratic guidance.`,
    };
  }

  if (params.liveConfirmed) {
    return {
      state: 'confirmed_available',
      label: 'Live AI Confirmed',
      detail: `Confirmed available: ${providerWithModel} (verified by a live response).`,
    };
  }

  return {
    state: 'configured_unconfirmed',
    label: 'Configured (Unconfirmed)',
    detail: `Configured on server: ${providerWithModel}. Live availability has not yet been confirmed by a successful reply.`,
  };
}
