import {
  ALLOWED_SPDX_LICENSES,
  DRAFTWORK_EXTENSION_API_VERSION,
  EXTENSION_KIND_META,
  EXTENSION_PERMISSION_SCOPES,
  canTransitionQualification,
  compareSemver,
  computeHighestPermissionRisk,
  isApiCompatible,
  isValidSemver,
  validateExtensionManifest,
  type ExtensionKind,
  type ExtensionPermissionScope,
  type PermissionRisk,
} from '../../src/lib/ecoExtensions.ts';
import {
  CREDIT_POLICY,
  computeBalanceFromLedger,
  getRewardForContributionType,
  validateNewLedgerEntry,
  type CreditEntryKind,
  type CreditEntryReason,
  type CreditLedgerRecord,
} from '../../src/lib/ecoCredits.ts';
import { getCloudProviderRegistry, validateCloudGuardrails } from '../../src/lib/ecoCloud.ts';
import {
  EXTENSION_QUALIFICATION_TIERS,
  type ExtensionQualificationStatus,
} from '../../src/lib/ecosystem.ts';
import { isMissingSchemaError, isUniqueConstraintError, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

interface ExtensionRow {
  id: string;
  slug: string;
  creator_user_id: string;
  creator_username?: string;
  creator_display_name?: string;
  name: string;
  kind: ExtensionKind;
  summary: string;
  description: string;
  license: string;
  repository_url: string | null;
  documentation_url: string | null;
  latest_version: string;
  min_draftwork_api_version: string;
  permissions_json: string;
  dependencies_json: string;
  highest_risk: PermissionRisk;
  qualification_status: ExtensionQualificationStatus;
  is_sample: number;
  install_count?: number;
  installed_version?: string | null;
  rating_count?: number;
  avg_quality?: number | null;
  avg_maintenance?: number | null;
  avg_compatibility?: number | null;
  avg_security?: number | null;
  created_at: string;
  updated_at: string;
}

interface CreditRow {
  id: string;
  user_id: string;
  kind: CreditEntryKind;
  delta: number;
  reason: CreditEntryReason;
  reference_type: CreditLedgerRecord['referenceType'];
  reference_id: string;
  note: string;
  idempotency_key: string;
  reverses_entry_id: string | null;
  created_by_user_id: string;
  created_at: string;
}

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0013 (Extensions & Credits), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: '0013_v6_extensions_credits.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function mapCreditRow(row: CreditRow): CreditLedgerRecord {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    delta: Number(row.delta),
    reason: row.reason,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    note: row.note,
    idempotencyKey: row.idempotency_key,
    reversesEntryId: row.reverses_entry_id,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

function mapExtensionRow(row: ExtensionRow, viewerInstalledVersion?: string | null) {
  const installedVer = viewerInstalledVersion ?? row.installed_version ?? null;
  const ratingCount = Number(row.rating_count ?? 0);
  const round1 = (v: number | null | undefined) =>
    v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;
  return {
    id: row.id,
    slug: row.slug,
    creatorUserId: row.creator_user_id,
    creatorUsername: row.creator_username ?? 'creator',
    creatorDisplayName: row.creator_display_name ?? 'Creator',
    name: row.name,
    kind: row.kind,
    summary: row.summary,
    description: row.description,
    license: row.license,
    repositoryUrl: row.repository_url,
    documentationUrl: row.documentation_url,
    latestVersion: row.latest_version,
    minDraftworkApiVersion: row.min_draftwork_api_version,
    permissions: safeJsonParse<ExtensionPermissionScope[]>(row.permissions_json, []),
    dependencies: safeJsonParse<Array<{ slug: string; versionRange: string }>>(row.dependencies_json, []),
    highestRisk: row.highest_risk,
    qualificationStatus: row.qualification_status,
    isSample: Boolean(row.is_sample),
    installCount: Number(row.install_count ?? 0),
    isInstalled: Boolean(installedVer),
    installedVersion: installedVer,
    updateAvailable: Boolean(installedVer && compareSemver(row.latest_version, installedVer) > 0),
    apiCompatible: isApiCompatible(row.min_draftwork_api_version, DRAFTWORK_EXTENSION_API_VERSION),
    ratingCount,
    averageRatings: {
      quality: ratingCount > 0 ? round1(row.avg_quality) : null,
      maintenance: ratingCount > 0 ? round1(row.avg_maintenance) : null,
      compatibility: ratingCount > 0 ? round1(row.avg_compatibility) : null,
      security: ratingCount > 0 ? round1(row.avg_security) : null,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isModOrAdmin(user: UserRow): boolean {
  return user.platform_role === 'admin' || user.platform_role === 'moderator';
}

function parseOptionalBearerSession(env: Env, requireAuth: RequireAuthFn) {
  return async (): Promise<UserRow | null> => {
    if (!env.DB) return null;
    try {
      const auth = await requireAuth();
      return auth.user ?? null;
    } catch {
      return null;
    }
  };
}

async function listCreditEntries(env: Env, userId: string): Promise<CreditLedgerRecord[]> {
  const res = await env.DB.prepare(
    `SELECT * FROM credit_ledger_entries WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
  )
    .bind(userId)
    .all<CreditRow>();
  return (res.results ?? []).map(mapCreditRow);
}

/**
 * Cloudflare Worker handler for Extensions Registry (/api/extensions/*),
 * Draftwork Credits (/api/credits/*), and Draftwork Cloud control-plane (/api/cloud/*).
 *
 * - Enforces 401/403 authentication and role checks FIRST.
 * - Executes real parameterized D1 SQL when migration 0013 is applied.
 * - Gracefully returns honest 501 migration_pending on unmigrated production D1 baselines.
 */
export async function handleV6WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  const isExtensions = pathname.startsWith('/api/extensions');
  const isCredits = pathname.startsWith('/api/credits');
  const isCloud = pathname.startsWith('/api/cloud');
  if (!isExtensions && !isCredits && !isCloud) return null;

  const envMap = env as unknown as Record<string, string | undefined>;
  const getOptionalUser = parseOptionalBearerSession(env, requireAuth);

  // Pure contract/metadata routes (zero migration dependency)
  if (pathname === '/api/extensions/meta' && method === 'GET') {
    return jsonResponse(
      {
        apiVersion: DRAFTWORK_EXTENSION_API_VERSION,
        kinds: EXTENSION_KIND_META,
        permissions: EXTENSION_PERMISSION_SCOPES,
        licenses: ALLOWED_SPDX_LICENSES,
        qualificationTiers: EXTENSION_QUALIFICATION_TIERS,
        trustNote:
          'Declarative registry only. Draftwork never executes arbitrary uploaded extension code inside its core runtime or Workers.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/credits/policy' && method === 'GET') {
    return jsonResponse(
      {
        policy: CREDIT_POLICY,
        separationNote:
          'Draftwork Credits are a non-cash internal contribution economy. They never purchase developer reputation or qualification status and are completely separate from real-money freelance orders.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/cloud/providers' && method === 'GET') {
    return jsonResponse(
      {
        providers: getCloudProviderRegistry(envMap),
        controlPlaneOnly: true,
        note: 'Draftwork Cloud control-plane metadata stays separate from compute infrastructure. Real containers and desktops require external providers.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/cloud/workspaces' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      maxSessionMinutes?: number;
      idleAutoShutdownMinutes?: number;
      storageQuotaGb?: number;
      hardCreditCap?: number;
      unlimitedPlan?: boolean;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const guardrails = validateCloudGuardrails({
      maxSessionMinutes: Number(body.data?.maxSessionMinutes ?? 120),
      idleAutoShutdownMinutes: Number(body.data?.idleAutoShutdownMinutes ?? 20),
      storageQuotaGb: Number(body.data?.storageQuotaGb ?? 10),
      hardCreditCap: Number(body.data?.hardCreditCap ?? 200),
      unlimitedPlan: body.data?.unlimitedPlan === true ? (true as never) : false,
    });
    if (!guardrails.ok) {
      return jsonResponse({ error: guardrails.errors[0], errors: guardrails.errors }, 400, request, env, { noStore: true });
    }
    return jsonResponse(
      {
        error: 'No external Linux compute provider (Coder or Apache Guacamole) is configured on this environment yet. Workspace provisioning is disabled.',
        status: 'provider_unconfigured',
      },
      501,
      request,
      env,
      { noStore: true },
    );
  }

  // Admin-only credit routes: verify 401 then 403 before DB
  if (pathname.startsWith('/api/credits/admin/')) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator role required.' }, 403, request, env, { noStore: true });
    }
    if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Credits admin operations');
    try {
      const body = await readJsonBody<{
        userId?: string;
        username?: string;
        delta?: number;
        note?: string;
        idempotencyKey?: string;
        reversesEntryId?: string;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);

      if (pathname === '/api/credits/admin/grant' && method === 'POST') {
        const target = body.data.userId
          ? await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(body.data.userId).first<{ id: string }>()
          : body.data.username
            ? await env.DB.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').bind(body.data.username).first<{ id: string }>()
            : null;
        if (!target) return jsonResponse({ error: 'Target user not found.' }, 404, request, env);
        const delta = Math.trunc(Number(body.data.delta));
        const key = String(body.data.idempotencyKey ?? `admin-grant-${crypto.randomUUID()}`).trim();
        const existing = await listCreditEntries(env, target.id);
        const check = validateNewLedgerEntry({
          existingEntries: existing,
          candidate: {
            userId: target.id,
            kind: 'earn',
            delta,
            reason: 'admin_grant',
            referenceType: 'admin',
            referenceId: user.id,
            note: String(body.data.note ?? 'Administrative credit grant').trim().slice(0, 240),
            idempotencyKey: key,
            reversesEntryId: null,
            createdByUserId: user.id,
          },
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.status, request, env);
        const id = `cle-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
           VALUES (?, ?, 'earn', ?, 'admin_grant', 'admin', ?, ?, ?, NULL, ?, ?)`,
        )
          .bind(id, target.id, delta, user.id, String(body.data.note ?? 'Administrative credit grant').trim().slice(0, 240), key, user.id, now)
          .run();
        const entries = await listCreditEntries(env, target.id);
        return jsonResponse({ balance: computeBalanceFromLedger(entries), entryId: id }, 201, request, env, { noStore: true });
      }

      if (pathname === '/api/credits/admin/reverse' && method === 'POST') {
        const entryId = String(body.data.reversesEntryId ?? '').trim();
        if (!entryId) return jsonResponse({ error: 'reversesEntryId is required.' }, 400, request, env);
        const orig = await env.DB.prepare('SELECT * FROM credit_ledger_entries WHERE id = ?')
          .bind(entryId)
          .first<CreditRow>();
        if (!orig) return jsonResponse({ error: 'Original ledger entry not found.' }, 404, request, env);
        const existing = await listCreditEntries(env, orig.user_id);
        const key = String(body.data.idempotencyKey ?? `reversal-${orig.id}`).trim();
        const check = validateNewLedgerEntry({
          existingEntries: existing,
          candidate: {
            userId: orig.user_id,
            kind: 'reversal',
            delta: -Number(orig.delta),
            reason: 'refund',
            referenceType: 'reversal',
            referenceId: orig.id,
            note: String(body.data.note ?? `Reversal of ${orig.id}`).trim().slice(0, 240),
            idempotencyKey: key,
            reversesEntryId: orig.id,
            createdByUserId: user.id,
          },
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.status, request, env);
        const id = `cle-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
           VALUES (?, ?, 'reversal', ?, 'refund', 'reversal', ?, ?, ?, ?, ?, ?)`,
        )
          .bind(id, orig.user_id, -Number(orig.delta), orig.id, String(body.data.note ?? `Reversal of ${orig.id}`).trim().slice(0, 240), key, orig.id, user.id, now)
          .run();
        const entries = await listCreditEntries(env, orig.user_id);
        return jsonResponse({ balance: computeBalanceFromLedger(entries), entryId: id }, 201, request, env, { noStore: true });
      }
      return migrationPendingResponse(request, env, 'Draftwork Credits admin operations');
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Credits admin operations');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'Duplicate credit transaction.' }, 409, request, env);
      throw err;
    }
  }

  // Cloud provisioning stays honestly unconfigured (never fakes containers)
  if (isCloud && method === 'POST') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    const body = await readJsonBody<Record<string, unknown>>(request);
    if (body.ok) {
      const check = validateCloudGuardrails({
        maxSessionMinutes: Number(body.data?.maxSessionMinutes ?? 120),
        idleAutoShutdownMinutes: Number(body.data?.idleAutoShutdownMinutes ?? 20),
        storageQuotaGb: Number(body.data?.storageQuotaGb ?? 10),
        hardCreditCap: Number(body.data?.hardCreditCap ?? 200),
        unlimitedPlan: body.data?.unlimitedPlan === true ? (true as never) : false,
      });
      if (!check.ok) {
        return jsonResponse({ error: check.errors[0], errors: check.errors }, 400, request, env, { noStore: true });
      }
    }
    return jsonResponse(
      {
        error: 'No external Linux compute provider (Coder or Apache Guacamole) is configured on this Worker yet.',
        status: 'provider_unconfigured',
      },
      501,
      request,
      env,
      { noStore: true },
    );
  }

  // Credits user routes (401 before DB)
  if (isCredits) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Credits');
    try {
      if (pathname === '/api/credits/ledger' && method === 'GET') {
        const entries = await listCreditEntries(env, user.id);
        const claimedIds = new Set(
          entries.filter((e) => e.referenceType === 'contribution').map((e) => e.referenceId),
        );
        const contribRows = await env.DB.prepare(
          `SELECT c.id, c.contribution_type, c.verification_status, c.description, c.is_demo,
                  p.name AS project_name, p.slug AS project_slug
           FROM contributions c
           JOIN projects p ON p.id = c.project_id
           WHERE c.user_id = ? AND c.verification_status IN ('maintainer_approved', 'automatically_verified')
           ORDER BY c.created_at DESC
           LIMIT 50`,
        )
          .bind(user.id)
          .all<{
            id: string;
            contribution_type: string;
            verification_status: string;
            description: string;
            is_demo: number;
            project_name: string;
            project_slug: string;
          }>();
        const eligibleContributions = (contribRows.results ?? [])
          .filter((r) => !claimedIds.has(r.id))
          .map((r) => ({
            id: r.id,
            projectName: r.project_name,
            projectSlug: r.project_slug,
            contributionType: r.contribution_type,
            verificationStatus: r.verification_status,
            description: r.description,
            isDemo: Boolean(r.is_demo),
            rewardCredits: getRewardForContributionType(r.contribution_type),
          }));
        return jsonResponse(
          {
            balance: computeBalanceFromLedger(entries),
            entries,
            eligibleContributions,
            policy: {
              dailyEarnCap: CREDIT_POLICY.dailyEarnCap,
              directCashEquivalent: false,
              reputationPurchasable: false,
              spendCatalog: CREDIT_POLICY.spendCatalog,
            },
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (pathname === '/api/credits/verify' && method === 'GET') {
        const entries = await listCreditEntries(env, user.id);
        return jsonResponse(computeBalanceFromLedger(entries), 200, request, env, { noStore: true });
      }

      if (pathname === '/api/credits/claim-contribution' && method === 'POST') {
        const body = await readJsonBody<{ contributionId?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const contributionId = String(body.data.contributionId ?? '').trim();
        const contrib = await env.DB.prepare(
          `SELECT id, user_id, contribution_type, verification_status, description
           FROM contributions WHERE id = ?`,
        )
          .bind(contributionId)
          .first<{ id: string; user_id: string; contribution_type: string; verification_status: string; description: string }>();
        if (!contrib) return jsonResponse({ error: 'Contribution not found.' }, 404, request, env);
        if (contrib.user_id !== user.id) {
          return jsonResponse({ error: 'You can only claim credits for your own verified contributions.' }, 403, request, env);
        }
        if (contrib.verification_status !== 'maintainer_approved' && contrib.verification_status !== 'automatically_verified') {
          return jsonResponse({ error: 'Only maintainer-approved or automatically verified contributions can mint credits.' }, 409, request, env);
        }
        const delta = getRewardForContributionType(contrib.contribution_type);
        const idempotencyKey = `contrib-claim:${contrib.id}`;
        const existing = await listCreditEntries(env, user.id);
        const check = validateNewLedgerEntry({
          existingEntries: existing,
          candidate: {
            userId: user.id,
            kind: 'earn',
            delta,
            reason: 'verified_contribution',
            referenceType: 'contribution',
            referenceId: contrib.id,
            note: `Verified ${contrib.contribution_type}: ${contrib.description.slice(0, 80)}`,
            idempotencyKey,
            reversesEntryId: null,
            createdByUserId: user.id,
          },
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.status, request, env);
        const id = `cle-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
           VALUES (?, ?, 'earn', ?, 'verified_contribution', 'contribution', ?, ?, ?, NULL, ?, ?)`,
        )
          .bind(id, user.id, delta, contrib.id, `Verified ${contrib.contribution_type}`, idempotencyKey, user.id, now)
          .run();
        const entries = await listCreditEntries(env, user.id);
        return jsonResponse({ balance: computeBalanceFromLedger(entries), entryId: id }, 201, request, env, { noStore: true });
      }

      if (pathname === '/api/credits/spend' && method === 'POST') {
        const body = await readJsonBody<{ itemId?: string; idempotencyKey?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const item = CREDIT_POLICY.spendCatalog.find((s) => s.id === body.data.itemId);
        if (!item) return jsonResponse({ error: 'Unknown spend catalog item.' }, 404, request, env);
        if (item.availableOnRuntime === 'requires_cloud_provider') {
          return jsonResponse({ error: 'Cloud compute reservations require a configured external provider.' }, 501, request, env);
        }
        const existing = await listCreditEntries(env, user.id);
        const key = String(body.data.idempotencyKey ?? `spend:${user.id}:${item.id}:${crypto.randomUUID()}`).trim();
        const check = validateNewLedgerEntry({
          existingEntries: existing,
          candidate: {
            userId: user.id,
            kind: 'spend',
            delta: -item.costCredits,
            reason: item.reason,
            referenceType: 'tool',
            referenceId: item.id,
            note: item.label,
            idempotencyKey: key,
            reversesEntryId: null,
            createdByUserId: user.id,
          },
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.status, request, env);
        const id = `cle-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
           VALUES (?, ?, 'spend', ?, ?, 'tool', ?, ?, ?, NULL, ?, ?)`,
        )
          .bind(id, user.id, -item.costCredits, item.reason, item.id, item.label, key, user.id, now)
          .run();
        const entries = await listCreditEntries(env, user.id);
        return jsonResponse({ balance: computeBalanceFromLedger(entries), entryId: id }, 201, request, env, { noStore: true });
      }
      return migrationPendingResponse(request, env, 'Draftwork Credits');
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Credits');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'This credit transaction has already been recorded.' }, 409, request, env);
      throw err;
    }
  }

  // Extensions Registry routes
  if (isExtensions) {
    // Protected checks before DB
    if (pathname.startsWith('/api/extensions/me/') || method !== 'GET') {
      const { user, response } = await requireAuth();
      if (response || !user) return response!;
      if (/^\/api\/extensions\/[^/]+\/qualify$/.test(pathname) && !isModOrAdmin(user)) {
        // Note: creator moving submitted -> listed is checked inside the handler when DB exists.
        if (!env.DB) {
          return jsonResponse({ error: 'Moderator or administrator role required to verify extensions.' }, 403, request, env, {
            noStore: true,
          });
        }
      }
      if (!env.DB) return migrationPendingResponse(request, env, 'Extensions Registry');

      try {
        if (pathname === '/api/extensions/me/installed' && method === 'GET') {
          const rows = await env.DB.prepare(
            `SELECT e.*, u.username AS creator_username, u.display_name AS creator_display_name,
                    ei.pinned_version AS installed_version,
                    (SELECT COUNT(*) FROM extension_installations x WHERE x.extension_id = e.id) AS install_count,
                    (SELECT COUNT(*) FROM extension_ratings r WHERE r.extension_id = e.id) AS rating_count,
                    (SELECT AVG(r.quality) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_quality,
                    (SELECT AVG(r.maintenance) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_maintenance,
                    (SELECT AVG(r.compatibility) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_compatibility,
                    (SELECT AVG(r.security) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_security
             FROM extension_installations ei
             JOIN extensions e ON e.id = ei.extension_id
             JOIN users u ON u.id = e.creator_user_id
             WHERE ei.user_id = ?
             ORDER BY ei.updated_at DESC`,
          )
            .bind(user.id)
            .all<ExtensionRow>();
          return jsonResponse({ extensions: (rows.results ?? []).map((r) => mapExtensionRow(r)) }, 200, request, env, { noStore: true });
        }

        if (pathname === '/api/extensions/me/published' && method === 'GET') {
          const rows = await env.DB.prepare(
            `SELECT e.*, u.username AS creator_username, u.display_name AS creator_display_name,
                    (SELECT COUNT(*) FROM extension_installations x WHERE x.extension_id = e.id) AS install_count,
                    (SELECT COUNT(*) FROM extension_ratings r WHERE r.extension_id = e.id) AS rating_count,
                    (SELECT AVG(r.quality) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_quality,
                    (SELECT AVG(r.maintenance) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_maintenance,
                    (SELECT AVG(r.compatibility) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_compatibility,
                    (SELECT AVG(r.security) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_security
             FROM extensions e
             JOIN users u ON u.id = e.creator_user_id
             WHERE e.creator_user_id = ?
             ORDER BY e.updated_at DESC`,
          )
            .bind(user.id)
            .all<ExtensionRow>();
          return jsonResponse({ extensions: (rows.results ?? []).map((r) => mapExtensionRow(r)) }, 200, request, env, { noStore: true });
        }

        if (pathname === '/api/extensions' && method === 'POST') {
          const body = await readJsonBody<{
            slug?: string;
            name?: string;
            kind?: ExtensionKind;
            version?: string;
            summary?: string;
            description?: string;
            license?: string;
            repositoryUrl?: string | null;
            documentationUrl?: string | null;
            permissions?: ExtensionPermissionScope[];
            dependencies?: Array<{ slug: string; versionRange: string }>;
            minDraftworkApiVersion?: string;
          }>(request);
          if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
          const candidate = {
            slug: String(body.data.slug ?? '').trim().toLowerCase(),
            name: String(body.data.name ?? '').trim(),
            kind: (body.data.kind ?? 'workflow_template') as ExtensionKind,
            version: String(body.data.version ?? '').trim(),
            summary: String(body.data.summary ?? '').trim(),
            description: String(body.data.description ?? '').trim(),
            license: String(body.data.license ?? '').trim(),
            repositoryUrl: body.data.repositoryUrl ?? null,
            documentationUrl: body.data.documentationUrl ?? null,
            permissions: Array.isArray(body.data.permissions) ? body.data.permissions : [],
            dependencies: Array.isArray(body.data.dependencies) ? body.data.dependencies : [],
            minDraftworkApiVersion: String(body.data.minDraftworkApiVersion ?? DRAFTWORK_EXTENSION_API_VERSION).trim(),
          };
          const valid = validateExtensionManifest(candidate);
          if (!valid.ok) {
            return jsonResponse({ error: valid.errors[0], errors: valid.errors }, 400, request, env);
          }
          const extId = `ext-${crypto.randomUUID()}`;
          const now = new Date().toISOString();
          const risk = computeHighestPermissionRisk(candidate.permissions);
          await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO extensions (id, slug, creator_user_id, name, kind, summary, description, license, repository_url, documentation_url, latest_version, min_draftwork_api_version, permissions_json, dependencies_json, highest_risk, qualification_status, is_sample, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', 0, ?, ?)`,
            ).bind(
              extId,
              candidate.slug,
              user.id,
              candidate.name,
              candidate.kind,
              candidate.summary,
              candidate.description,
              candidate.license,
              candidate.repositoryUrl,
              candidate.documentationUrl,
              candidate.version,
              candidate.minDraftworkApiVersion,
              JSON.stringify(candidate.permissions),
              JSON.stringify(candidate.dependencies),
              risk,
              now,
              now,
            ),
            env.DB.prepare(
              `INSERT INTO extension_versions (id, extension_id, version, changelog, min_draftwork_api_version, permissions_json, dependencies_json, published_by_user_id, created_at)
               VALUES (?, ?, ?, 'Initial release', ?, ?, ?, ?, ?)`,
            ).bind(
              `extv-${crypto.randomUUID()}`,
              extId,
              candidate.version,
              candidate.minDraftworkApiVersion,
              JSON.stringify(candidate.permissions),
              JSON.stringify(candidate.dependencies),
              user.id,
              now,
            ),
          ]);
          const created = await env.DB.prepare(
            `SELECT e.*, u.username AS creator_username, u.display_name AS creator_display_name FROM extensions e JOIN users u ON u.id = e.creator_user_id WHERE e.id = ?`,
          )
            .bind(extId)
            .first<ExtensionRow>();
          return jsonResponse({ extension: mapExtensionRow(created!) }, 201, request, env, { noStore: true });
        }

        const versionMatch = pathname.match(/^\/api\/extensions\/([^/]+)\/versions$/);
        if (versionMatch && method === 'POST') {
          const slug = decodeURIComponent(versionMatch[1]).toLowerCase();
          const ext = await env.DB.prepare('SELECT * FROM extensions WHERE slug = ?').bind(slug).first<ExtensionRow>();
          if (!ext) return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
          if (ext.creator_user_id !== user.id && !isModOrAdmin(user)) {
            return jsonResponse({ error: 'Only the extension creator can release new versions.' }, 403, request, env);
          }
          const body = await readJsonBody<{ version?: string; changelog?: string }>(request);
          if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
          const version = String(body.data.version ?? '').trim();
          const changelog = String(body.data.changelog ?? '').trim().slice(0, 500);
          if (!isValidSemver(version) || compareSemver(version, ext.latest_version) <= 0) {
            return jsonResponse({ error: `New version must be a valid semver greater than ${ext.latest_version}.` }, 400, request, env);
          }
          const now = new Date().toISOString();
          await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO extension_versions (id, extension_id, version, changelog, min_draftwork_api_version, permissions_json, dependencies_json, published_by_user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(`extv-${crypto.randomUUID()}`, ext.id, version, changelog, ext.min_draftwork_api_version, ext.permissions_json, ext.dependencies_json, user.id, now),
            env.DB.prepare('UPDATE extensions SET latest_version = ?, updated_at = ? WHERE id = ?').bind(version, now, ext.id),
          ]);
          return jsonResponse({ version, latestVersion: version }, 201, request, env, { noStore: true });
        }

        const installMatch = pathname.match(/^\/api\/extensions\/([^/]+)\/install$/);
        if (installMatch && (method === 'POST' || method === 'DELETE')) {
          const slug = decodeURIComponent(installMatch[1]).toLowerCase();
          const ext = await env.DB.prepare('SELECT * FROM extensions WHERE slug = ?').bind(slug).first<ExtensionRow>();
          if (!ext) return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
          if (method === 'DELETE') {
            await env.DB.prepare('DELETE FROM extension_installations WHERE extension_id = ? AND user_id = ?')
              .bind(ext.id, user.id)
              .run();
            return jsonResponse({ installed: false }, 200, request, env, { noStore: true });
          }
          if (ext.qualification_status === 'submitted' && ext.creator_user_id !== user.id && !isModOrAdmin(user)) {
            return jsonResponse({ error: 'Unlisted draft extensions cannot be installed yet.' }, 403, request, env);
          }
          const body = await readJsonBody<{ version?: string }>(request);
          const pinned = body.ok && body.data?.version ? String(body.data.version).trim() : ext.latest_version;
          const now = new Date().toISOString();
          await env.DB.prepare(
            `INSERT INTO extension_installations (extension_id, user_id, pinned_version, installed_at, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(extension_id, user_id) DO UPDATE SET pinned_version = excluded.pinned_version, updated_at = excluded.updated_at`,
          )
            .bind(ext.id, user.id, pinned, now, now)
            .run();
          return jsonResponse({ installed: true, pinnedVersion: pinned }, 200, request, env, { noStore: true });
        }

        const qualifyMatch = pathname.match(/^\/api\/extensions\/([^/]+)\/qualify$/);
        if (qualifyMatch && method === 'POST') {
          const slug = decodeURIComponent(qualifyMatch[1]).toLowerCase();
          const ext = await env.DB.prepare('SELECT * FROM extensions WHERE slug = ?').bind(slug).first<ExtensionRow>();
          if (!ext) return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
          const body = await readJsonBody<{ status?: ExtensionQualificationStatus; note?: string }>(request);
          if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
          const target = body.data.status;
          const note = String(body.data.note ?? '').trim().slice(0, 400);
          if (!target) return jsonResponse({ error: 'Target qualification status is required.' }, 400, request, env);
          if (ext.creator_user_id !== user.id && !isModOrAdmin(user)) {
            return jsonResponse({ error: 'Only the extension creator or a moderator can update qualification status.' }, 403, request, env);
          }
          const check = canTransitionQualification({
            from: ext.qualification_status,
            to: target,
            actorRole: user.platform_role === 'admin' ? 'admin' : user.platform_role === 'moderator' ? 'moderator' : 'user',
          });
          if (!check.ok) {
            return jsonResponse({ error: check.reason }, target === 'verified' || target === 'featured' ? 403 : 400, request, env);
          }
          const now = new Date().toISOString();
          await env.DB.batch([
            env.DB.prepare('UPDATE extensions SET qualification_status = ?, updated_at = ? WHERE id = ?').bind(target, now, ext.id),
            env.DB.prepare(
              `INSERT INTO extension_qualification_reviews (id, extension_id, from_status, to_status, reviewer_user_id, note, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            ).bind(`extq-${crypto.randomUUID()}`, ext.id, ext.qualification_status, target, user.id, note, now),
          ]);
          return jsonResponse({ qualificationStatus: target }, 200, request, env, { noStore: true });
        }

        const rateMatch = pathname.match(/^\/api\/extensions\/([^/]+)\/rate$/);
        if (rateMatch && method === 'POST') {
          const slug = decodeURIComponent(rateMatch[1]).toLowerCase();
          const ext = await env.DB.prepare('SELECT * FROM extensions WHERE slug = ?').bind(slug).first<ExtensionRow>();
          if (!ext) return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
          if (ext.creator_user_id === user.id) {
            return jsonResponse({ error: 'Creators cannot rate their own extension.' }, 403, request, env);
          }
          const installed = await env.DB.prepare('SELECT pinned_version FROM extension_installations WHERE extension_id = ? AND user_id = ?')
            .bind(ext.id, user.id)
            .first();
          if (!installed) {
            return jsonResponse({ error: 'Install this extension before submitting a human-only rating.' }, 403, request, env);
          }
          const body = await readJsonBody<{
            quality?: number;
            maintenance?: number;
            compatibility?: number;
            security?: number;
            comment?: string;
          }>(request);
          if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
          const scores = [body.data.quality, body.data.maintenance, body.data.compatibility, body.data.security].map(Number);
          if (scores.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) {
            return jsonResponse({ error: 'All four rating dimensions must be integers between 1 and 5.' }, 400, request, env);
          }
          const now = new Date().toISOString();
          await env.DB.prepare(
            `INSERT INTO extension_ratings (id, extension_id, rater_user_id, quality, maintenance, compatibility, security, comment, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(extension_id, rater_user_id) DO UPDATE SET
               quality = excluded.quality, maintenance = excluded.maintenance,
               compatibility = excluded.compatibility, security = excluded.security,
               comment = excluded.comment, created_at = excluded.created_at`,
          )
            .bind(`extr-${crypto.randomUUID()}`, ext.id, user.id, scores[0], scores[1], scores[2], scores[3], String(body.data.comment ?? '').trim().slice(0, 500), now)
            .run();
          return jsonResponse({ saved: true }, 200, request, env, { noStore: true });
        }

        return migrationPendingResponse(request, env, 'Extensions Registry');
      } catch (err) {
        if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Extensions Registry');
        if (isUniqueConstraintError(err)) return jsonResponse({ error: 'An extension or version with that identifier already exists.' }, 409, request, env);
        throw err;
      }
    }

    // Public extension GET endpoints
    if (!env.DB) return migrationPendingResponse(request, env, 'Extensions Registry');
    try {
      const viewer = await getOptionalUser();
      const url = new URL(request.url);
      if (pathname === '/api/extensions' && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const kind = (url.searchParams.get('kind') ?? 'all').trim();
        const qualification = (url.searchParams.get('qualification') ?? 'all').trim();
        const clauses: string[] = ["e.qualification_status <> 'submitted'"];
        const binds: unknown[] = [];
        if (kind !== 'all') {
          clauses.push('e.kind = ?');
          binds.push(kind);
        }
        if (qualification === 'verified_only') {
          clauses.push("e.qualification_status IN ('verified', 'featured')");
        } else if (qualification !== 'all') {
          clauses.push('e.qualification_status = ?');
          binds.push(qualification);
        }
        if (q) {
          clauses.push('(LOWER(e.name) LIKE ? OR LOWER(e.summary) LIKE ? OR LOWER(e.slug) LIKE ?)');
          binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
        }
        const sql = `SELECT e.*, u.username AS creator_username, u.display_name AS creator_display_name,
                            (SELECT COUNT(*) FROM extension_installations x WHERE x.extension_id = e.id) AS install_count,
                            (SELECT ei.pinned_version FROM extension_installations ei WHERE ei.extension_id = e.id AND ei.user_id = ?) AS installed_version,
                            (SELECT COUNT(*) FROM extension_ratings r WHERE r.extension_id = e.id) AS rating_count,
                            (SELECT AVG(r.quality) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_quality,
                            (SELECT AVG(r.maintenance) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_maintenance,
                            (SELECT AVG(r.compatibility) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_compatibility,
                            (SELECT AVG(r.security) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_security
                     FROM extensions e
                     JOIN users u ON u.id = e.creator_user_id
                     WHERE ${clauses.join(' AND ')}
                     ORDER BY e.updated_at DESC
                     LIMIT 60`;
        const rows = await env.DB.prepare(sql).bind(viewer?.id ?? '', ...binds).all<ExtensionRow>();
        return jsonResponse({ extensions: (rows.results ?? []).map((r) => mapExtensionRow(r)) }, 200, request, env);
      }

      const detailMatch = pathname.match(/^\/api\/extensions\/([^/]+)$/);
      if (detailMatch && method === 'GET') {
        const slug = decodeURIComponent(detailMatch[1]).toLowerCase();
        const row = await env.DB.prepare(
          `SELECT e.*, u.username AS creator_username, u.display_name AS creator_display_name,
                  (SELECT COUNT(*) FROM extension_installations x WHERE x.extension_id = e.id) AS install_count,
                  (SELECT ei.pinned_version FROM extension_installations ei WHERE ei.extension_id = e.id AND ei.user_id = ?) AS installed_version,
                  (SELECT COUNT(*) FROM extension_ratings r WHERE r.extension_id = e.id) AS rating_count,
                  (SELECT AVG(r.quality) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_quality,
                  (SELECT AVG(r.maintenance) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_maintenance,
                  (SELECT AVG(r.compatibility) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_compatibility,
                  (SELECT AVG(r.security) FROM extension_ratings r WHERE r.extension_id = e.id) AS avg_security
           FROM extensions e JOIN users u ON u.id = e.creator_user_id WHERE e.slug = ?`,
        )
          .bind(viewer?.id ?? '', slug)
          .first<ExtensionRow>();
        if (!row) return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
        if (row.qualification_status === 'submitted' && row.creator_user_id !== viewer?.id && !(viewer && isModOrAdmin(viewer))) {
          return jsonResponse({ error: 'Extension not found.' }, 404, request, env);
        }
        const [versions, reviews, ratings] = await Promise.all([
          env.DB.prepare('SELECT id, version, changelog, created_at FROM extension_versions WHERE extension_id = ? ORDER BY created_at DESC').bind(row.id).all<{ id: string; version: string; changelog: string; created_at: string }>(),
          env.DB.prepare(
            `SELECT q.id, q.from_status, q.to_status, q.note, q.created_at, u.username AS reviewer_username
             FROM extension_qualification_reviews q JOIN users u ON u.id = q.reviewer_user_id
             WHERE q.extension_id = ? ORDER BY q.created_at DESC`,
          ).bind(row.id).all<{ id: string; from_status: string; to_status: string; note: string; created_at: string; reviewer_username: string }>(),
          env.DB.prepare(
            `SELECT r.id, r.quality, r.maintenance, r.compatibility, r.security, r.comment, r.created_at, u.username AS rater_username
             FROM extension_ratings r JOIN users u ON u.id = r.rater_user_id
             WHERE r.extension_id = ? ORDER BY r.created_at DESC`,
          ).bind(row.id).all<{ id: string; quality: number; maintenance: number; compatibility: number; security: number; comment: string; created_at: string; rater_username: string }>(),
        ]);
        return jsonResponse(
          {
            extension: mapExtensionRow(row),
            versions: (versions.results ?? []).map((v) => ({ id: v.id, version: v.version, changelog: v.changelog, createdAt: v.created_at })),
            qualificationReviews: (reviews.results ?? []).map((q) => ({
              id: q.id,
              fromStatus: q.from_status,
              toStatus: q.to_status,
              note: q.note,
              reviewerUsername: q.reviewer_username,
              createdAt: q.created_at,
            })),
            ratings: (ratings.results ?? []).map((r) => ({
              id: r.id,
              quality: r.quality,
              maintenance: r.maintenance,
              compatibility: r.compatibility,
              security: r.security,
              comment: r.comment,
              raterUsername: r.rater_username,
              createdAt: r.created_at,
            })),
          },
          200,
          request,
          env,
        );
      }
      return migrationPendingResponse(request, env, 'Extensions Registry');
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Extensions Registry');
      throw err;
    }
  }

  return migrationPendingResponse(request, env, 'Extensions Registry');
}
