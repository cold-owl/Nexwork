/**
 * Shared D1 helpers for the Draftwork Ecosystem (migration 0021_draftwork_ecosystem.sql).
 * Strictly enforces idempotent append-only reputation ledger entries, server-side
 * achievement awards, safe notifications matching 0001 CHECK constraints, and audit logs.
 */
import { isMissingSchemaError, isUniqueConstraintError, safeJsonParse } from './d1Compat.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { D1Database, Env } from './types.ts';

export type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
export type OptionalUserFn = () => Promise<UserRow | null>;

export const ECOSYSTEM_MIGRATION = '0021_draftwork_ecosystem.sql';

export function pendingEcosystem(request: Request, env: Env): Response {
  return jsonResponse(
    {
      error: `This ecosystem feature requires additive D1 migration ${ECOSYSTEM_MIGRATION}, which has not been applied to this database yet.`,
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

export function isAdminOrMod(user: UserRow): boolean {
  return user.platform_role === 'admin' || user.platform_role === 'moderator';
}

export function sanitizeHttpUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'URL must be a string.' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 500) return { ok: false, error: 'URL is too long.' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

export function parseJsonStringArray(raw: unknown): string[] {
  return safeJsonParse<string[]>(typeof raw === 'string' ? raw : '[]', []).filter(
    (item): item is string => typeof item === 'string',
  );
}

export function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function createEcosystemNotification(
  db: D1Database,
  userId: string,
  type: 'invitation' | 'task_assignment' | 'discussion_reply' | 'contribution_approval' | 'mention' | 'system',
  content: string,
  linkPath: string | null = null,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO notifications (id, user_id, type, content, link_path, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(`ntf-${crypto.randomUUID()}`, userId, type, content.slice(0, 320), linkPath, new Date().toISOString())
      .run();
  } catch {
    // Non-fatal notification failure must never corrupt core transactions.
  }
}

export async function writeEcosystemAudit(
  db: D1Database,
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, project_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `aud-${crypto.randomUUID()}`,
        actorUserId,
        action,
        targetType,
        targetId,
        JSON.stringify(metadata),
        new Date().toISOString(),
      )
      .run();
  } catch {
    // Non-fatal if audit_logs migration is absent.
  }
}

export type ReputationCategory =
  | 'challenge_solver'
  | 'challenge_creator'
  | 'collaboration'
  | 'guild_contribution'
  | 'achievement_bonus'
  | 'admin_adjustment'
  | 'reversal';

/**
 * Append an idempotent entry into `reputation_ledger`.
 * Never updates or deletes existing rows. Returns `inserted: false` on idempotent replay.
 */
export async function appendReputationEntry(
  db: D1Database,
  input: {
    userId: string;
    guildId?: string | null;
    squadId?: string | null;
    entryType: 'award' | 'reversal';
    category: ReputationCategory;
    sourceType: string;
    sourceId: string;
    amount: number;
    reason: string;
    idempotencyKey: string;
    reversesEntryId?: string | null;
    createdByUserId?: string | null;
  },
): Promise<{ inserted: boolean; id: string | null }> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    return { inserted: false, id: null };
  }
  const id = `rep-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO reputation_ledger (
           id, user_id, guild_id, squad_id, entry_type, category,
           source_type, source_id, amount, reason, idempotency_key,
           reverses_entry_id, created_by_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.userId,
        input.guildId ?? null,
        input.squadId ?? null,
        input.entryType,
        input.category,
        input.sourceType,
        input.sourceId,
        input.amount,
        input.reason.slice(0, 300),
        input.idempotencyKey,
        input.reversesEntryId ?? null,
        input.createdByUserId ?? null,
        now,
      )
      .run();
    return { inserted: true, id };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { inserted: false, id: null };
    }
    throw err;
  }
}

/**
 * Award an ecosystem achievement server-side once per user and grant its bonus points idempotently.
 */
export async function maybeAwardAchievement(
  db: D1Database,
  userId: string,
  achievementKey: string,
  sourceType: string,
  sourceId: string,
  actorUserId?: string | null,
): Promise<boolean> {
  try {
    const spec = await db
      .prepare('SELECT key, title, bonus_points FROM ecosystem_achievements WHERE key = ? LIMIT 1')
      .bind(achievementKey)
      .first<{ key: string; title: string; bonus_points: number }>();
    if (!spec) return false;

    const now = new Date().toISOString();
    try {
      await db
        .prepare(
          `INSERT INTO ecosystem_user_achievements (id, user_id, achievement_key, source_type, source_id, awarded_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(`uach-${crypto.randomUUID()}`, userId, spec.key, sourceType, sourceId, now)
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) return false;
      throw err;
    }

    if (spec.bonus_points > 0) {
      await appendReputationEntry(db, {
        userId,
        entryType: 'award',
        category: 'achievement_bonus',
        sourceType: 'achievement',
        sourceId: spec.key,
        amount: spec.bonus_points,
        reason: `Achievement unlocked: ${spec.title}`,
        idempotencyKey: `ach:${userId}:${spec.key}`,
        createdByUserId: actorUserId ?? null,
      });
    }
    await createEcosystemNotification(
      db,
      userId,
      'system',
      `Achievement unlocked: ${spec.title}${spec.bonus_points > 0 ? ` (+${spec.bonus_points} rep)` : ''}.`,
      '/leaderboards',
    );
    return true;
  } catch (err) {
    if (isMissingSchemaError(err)) return false;
    throw err;
  }
}

export async function generateUniqueSlug(
  db: D1Database,
  table: 'challenges' | 'guilds' | 'squads',
  baseSlug: string,
  guildId?: string,
): Promise<string> {
  const cleanBase = baseSlug.slice(0, 52) || 'item';
  for (let i = 0; i < 6; i++) {
    const candidate = i === 0 ? cleanBase : `${cleanBase}-${crypto.randomUUID().slice(0, 6)}`;
    const existing = guildId && table === 'squads'
      ? await db.prepare('SELECT id FROM squads WHERE guild_id = ? AND slug = ? LIMIT 1').bind(guildId, candidate).first()
      : await db.prepare(`SELECT id FROM ${table} WHERE slug = ? LIMIT 1`).bind(candidate).first();
    if (!existing) return candidate;
  }
  return `${cleanBase}-${crypto.randomUUID().slice(0, 8)}`;
}
