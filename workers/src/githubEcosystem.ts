/**
 * Complete GitHub Ecosystem Worker routes (Phases A–E).
 *
 * Security invariants:
 * - Decrypts GitHub access tokens ONLY inside trusted Worker handlers.
 * - Never returns tokens, client secrets, encryption keys, or CI secret values.
 * - Enforces Nexwork authentication on every private endpoint and maintainer/owner checks
 *   on project-mutating actions.
 * - Uses strictly pinned https://api.github.com endpoints and parameterized D1 SQL.
 * - Requires explicit `confirmed: true` before consequential GitHub writes
 *   (create repo, create branch, merge PR, workflow dispatch/rerun).
 * - Preserves existing OAuth routes (workers/src/github.ts) and D1 tables (0007, 0019, 0020).
 */
import {
  GITHUB_PERMISSION_TIERS,
  evaluateGithubCapabilities,
  parseGrantedScopes,
} from './githubCapabilities.ts';
import {
  buildTokenAad,
  githubGraphqlRequest,
  githubRestRequest,
  isValidGithubOwner,
  isValidGithubRef,
  isValidGithubRepoName,
  isValidGithubSha,
  loadAndDecryptUserGithubToken,
  sanitizeExternalGithubUrl,
  sanitizeGithubProfile,
  sanitizeSafeHttpsUrl,
  type GithubClientOptions,
} from './githubClient.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { ProjectRow, UserRow } from './mappers.ts';
import { createProject } from './repository.ts';
import { parseGithubRepoUrl } from '../../src/lib/phase4.ts';
import type { Env, D1Database } from './types.ts';
import type { MemberRole } from '../../src/types/domain.ts';

function isMaintainer(role: MemberRole | string | null | undefined): boolean {
  return role === 'owner' || role === 'maintainer';
}

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

export interface GithubEcosystemOptions extends GithubClientOptions {
  nowMs?: () => number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const LONG_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_SYNC_ITEMS = 20;

const DEFAULT_AUTOMATION_CONFIG = {
  notifyOnMerge: true,
  notifyOnRelease: true,
  notifyOnWorkflowFailure: true,
  syncChangelogOnRelease: false,
  showTaskMentions: true,
};

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such column/i.test(msg);
}

function migrationPending(request: Request, env: Env, migration = '0020_github_ecosystem_integration.sql'): Response {
  return jsonResponse(
    {
      error: `GitHub ecosystem feature requires additive D1 migration ${migration}.`,
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function normalizeVisibility(raw: unknown): 'public' | 'private' | 'internal' | 'unknown' {
  if (raw === 'public' || raw === 'private' || raw === 'internal') return raw;
  return 'unknown';
}

function parseJsonObject<T extends Record<string, unknown>>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // ignore malformed JSON
  }
  return fallback;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function getMemberRole(db: D1Database, projectId: string, userId: string, ownerId: string): Promise<MemberRole | null> {
  if (ownerId === userId) return 'owner';
  const row = await db
    .prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'")
    .bind(projectId, userId)
    .first<{ role: MemberRole }>();
  return row?.role ?? null;
}

async function findProjectBySlug(db: D1Database, slug: string): Promise<ProjectRow | null> {
  return db.prepare('SELECT * FROM projects WHERE slug = ? LIMIT 1').bind(slug).first<ProjectRow>();
}

async function loadUserGithubCred(
  env: Env,
  userId: string,
): Promise<
  | { ok: true; accessToken: string; githubUserId: string; login: string; scopes: string }
  | { ok: false; code: 'not_linked' | 'key_invalid' | 'decrypt_failed'; status: number; error: string }
> {
  const key = env.GITHUB_TOKEN_ENCRYPTION_KEY?.trim() ?? '';
  if (!key) {
    return { ok: false, code: 'key_invalid', status: 501, error: 'GITHUB_TOKEN_ENCRYPTION_KEY is not configured.' };
  }
  try {
    const row = await env.DB.prepare(
      'SELECT github_user_id, github_username, scopes FROM github_oauth_credentials WHERE user_id = ?',
    )
      .bind(userId)
      .first<{ github_user_id: string; github_username: string; scopes: string }>();
    if (!row) {
      return {
        ok: false,
        code: 'not_linked',
        status: 400,
        error: 'Connect your GitHub account in Settings to use this feature.',
      };
    }
    const tokenRes = await loadAndDecryptUserGithubToken(env.DB, userId, key);
    if (!tokenRes.ok) {
      return {
        ok: false,
        code: tokenRes.code,
        status: tokenRes.code === 'not_linked' ? 400 : 500,
        error:
          tokenRes.code === 'decrypt_failed'
            ? 'Stored GitHub credentials could not be decrypted. Please reconnect GitHub in Settings.'
            : 'GitHub credentials are unavailable.',
      };
    }
    return {
      ok: true,
      accessToken: tokenRes.accessToken,
      githubUserId: row.github_user_id,
      login: row.github_username,
      scopes: row.scopes,
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { ok: false, code: 'not_linked', status: 501, error: 'GitHub credentials migration has not been applied.' };
    }
    throw err;
  }
}

async function readCache(db: D1Database, cacheKey: string, nowIso: string): Promise<{ etag: string | null; payload: unknown; fresh: boolean } | null> {
  try {
    const row = await db
      .prepare('SELECT etag, payload_json, expires_at FROM github_api_cache WHERE cache_key = ?')
      .bind(cacheKey)
      .first<{ etag: string | null; payload_json: string; expires_at: string }>();
    if (!row) return null;
    return {
      etag: row.etag,
      payload: JSON.parse(row.payload_json),
      fresh: row.expires_at > nowIso,
    };
  } catch {
    return null;
  }
}

async function writeCache(
  db: D1Database,
  cacheKey: string,
  userId: string,
  payload: unknown,
  etag: string | null,
  ttlMs: number,
  nowMs: number,
): Promise<void> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    await db
      .prepare(
        `INSERT INTO github_api_cache (cache_key, user_id, etag, payload_json, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           etag = excluded.etag,
           payload_json = excluded.payload_json,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      )
      .bind(cacheKey, userId, etag, JSON.stringify(payload), expiresAt, nowIso)
      .run();
  } catch {
    // Cache write failures never break live responses
  }
}

async function writeSyncLog(
  db: D1Database,
  entry: {
    projectId: string | null;
    userId: string | null;
    scope: string;
    status: 'ok' | 'not_modified' | 'rate_limited' | 'permission_denied' | 'not_found' | 'error';
    itemsSynced?: number;
    errorCode?: string | null;
    errorMessage?: string | null;
    rateLimitRemaining?: number | null;
    durationMs?: number;
    nowIso: string;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO github_sync_logs (
           id, project_id, user_id, scope, status, items_synced,
           error_code, error_message, rate_limit_remaining, duration_ms, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `ghs-${crypto.randomUUID()}`,
        entry.projectId,
        entry.userId,
        entry.scope,
        entry.status,
        entry.itemsSynced ?? 0,
        entry.errorCode ?? null,
        entry.errorMessage ? entry.errorMessage.slice(0, 240) : null,
        entry.rateLimitRemaining ?? null,
        entry.durationMs ?? null,
        entry.nowIso,
      )
      .run();
  } catch {
    // Sync log failures are non-fatal
  }
}

interface RawGithubRepo {
  id?: number;
  full_name?: string;
  name?: string;
  owner?: { login?: string; avatar_url?: string };
  description?: string | null;
  html_url?: string;
  homepage?: string | null;
  default_branch?: string;
  language?: string | null;
  topics?: string[];
  license?: { spdx_id?: string | null; name?: string | null } | null;
  visibility?: string;
  private?: boolean;
  fork?: boolean;
  archived?: boolean;
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  watchers_count?: number;
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean };
  created_at?: string;
  updated_at?: string;
  pushed_at?: string;
}

export interface NormalizedGithubRepo {
  githubRepoId: string;
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  homepageUrl: string | null;
  defaultBranch: string;
  primaryLanguage: string | null;
  topics: string[];
  licenseSpdx: string | null;
  visibility: 'public' | 'private' | 'internal' | 'unknown';
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  watchersCount: number;
  permissions: { admin: boolean; maintain: boolean; push: boolean; pull: boolean };
  createdAt: string | null;
  updatedAt: string | null;
  pushedAt: string | null;
}

function normalizeGithubRepo(raw: RawGithubRepo): NormalizedGithubRepo | null {
  if (!raw || typeof raw.id !== 'number' || !Number.isSafeInteger(raw.id) || raw.id <= 0) return null;
  const owner = typeof raw.owner?.login === 'string' ? raw.owner.login.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!isValidGithubOwner(owner) || !isValidGithubRepoName(name)) return null;
  const htmlUrl = sanitizeExternalGithubUrl(raw.html_url) ?? `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const isPrivate = Boolean(raw.private);
  const visibility = normalizeVisibility(raw.visibility ?? (isPrivate ? 'private' : 'public'));
  const license = raw.license?.spdx_id && raw.license.spdx_id !== 'NOASSERTION' ? raw.license.spdx_id : null;
  return {
    githubRepoId: String(raw.id),
    fullName: `${owner}/${name}`,
    owner,
    name,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 600) : null,
    htmlUrl,
    homepageUrl: sanitizeSafeHttpsUrl(raw.homepage),
    defaultBranch: typeof raw.default_branch === 'string' && raw.default_branch.trim() ? raw.default_branch.trim() : 'main',
    primaryLanguage: typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : null,
    topics: Array.isArray(raw.topics) ? raw.topics.filter((t): t is string => typeof t === 'string').slice(0, 20) : [],
    licenseSpdx: license,
    visibility,
    isPrivate,
    isFork: Boolean(raw.fork),
    isArchived: Boolean(raw.archived),
    stargazersCount: Number.isFinite(raw.stargazers_count) ? Number(raw.stargazers_count) : 0,
    forksCount: Number.isFinite(raw.forks_count) ? Number(raw.forks_count) : 0,
    openIssuesCount: Number.isFinite(raw.open_issues_count) ? Number(raw.open_issues_count) : 0,
    watchersCount: Number.isFinite(raw.watchers_count) ? Number(raw.watchers_count) : 0,
    permissions: {
      admin: Boolean(raw.permissions?.admin),
      maintain: Boolean(raw.permissions?.maintain),
      push: Boolean(raw.permissions?.push),
      pull: raw.permissions?.pull !== false,
    },
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : null,
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    pushedAt: typeof raw.pushed_at === 'string' ? raw.pushed_at : null,
  };
}

async function upsertRepoCache(db: D1Database, userId: string, repos: NormalizedGithubRepo[], nowIso: string, etag: string | null = null): Promise<void> {
  if (repos.length === 0) return;
  try {
    const stmts = repos.slice(0, 100).map((r) =>
      db
        .prepare(
          `INSERT INTO github_repo_cache (
             user_id, github_repo_id, full_name, owner, name, description, html_url, homepage_url,
             default_branch, primary_language, topics_json, license_spdx, visibility, is_private,
             is_fork, is_archived, stargazers_count, forks_count, open_issues_count, watchers_count,
             permissions_json, github_created_at, github_updated_at, github_pushed_at, etag, cached_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, github_repo_id) DO UPDATE SET
             full_name = excluded.full_name,
             owner = excluded.owner,
             name = excluded.name,
             description = excluded.description,
             html_url = excluded.html_url,
             homepage_url = excluded.homepage_url,
             default_branch = excluded.default_branch,
             primary_language = excluded.primary_language,
             topics_json = excluded.topics_json,
             license_spdx = excluded.license_spdx,
             visibility = excluded.visibility,
             is_private = excluded.is_private,
             is_fork = excluded.is_fork,
             is_archived = excluded.is_archived,
             stargazers_count = excluded.stargazers_count,
             forks_count = excluded.forks_count,
             open_issues_count = excluded.open_issues_count,
             watchers_count = excluded.watchers_count,
             permissions_json = excluded.permissions_json,
             github_created_at = excluded.github_created_at,
             github_updated_at = excluded.github_updated_at,
             github_pushed_at = excluded.github_pushed_at,
             etag = COALESCE(excluded.etag, github_repo_cache.etag),
             cached_at = excluded.cached_at`,
        )
        .bind(
          userId,
          r.githubRepoId,
          r.fullName,
          r.owner,
          r.name,
          r.description,
          r.htmlUrl,
          r.homepageUrl,
          r.defaultBranch,
          r.primaryLanguage,
          JSON.stringify(r.topics),
          r.licenseSpdx,
          r.visibility,
          r.isPrivate ? 1 : 0,
          r.isFork ? 1 : 0,
          r.isArchived ? 1 : 0,
          r.stargazersCount,
          r.forksCount,
          r.openIssuesCount,
          r.watchersCount,
          JSON.stringify(r.permissions),
          r.createdAt,
          r.updatedAt,
          r.pushedAt,
          etag,
          nowIso,
        ),
    );
    await db.batch(stmts);
  } catch {
    // Cache failure is non-fatal
  }
}

async function cachedGithubGet<T>(
  env: Env,
  userId: string,
  accessToken: string,
  cacheKey: string,
  apiPath: string,
  options: { ttlMs?: number; forceRefresh?: boolean; accept?: string; fetchImpl?: typeof fetch; timeoutMs?: number; nowMs: number },
): Promise<
  | { ok: true; data: T; cached: boolean; rateLimitRemaining: number | null; etag: string | null }
  | { ok: false; status: number; code: string; error: string; staleData?: T; rateLimitRemaining: number | null }
> {
  const nowIso = new Date(options.nowMs).toISOString();
  const cached = await readCache(env.DB, cacheKey, nowIso);
  if (!options.forceRefresh && cached?.fresh) {
    return { ok: true, data: cached.payload as T, cached: true, rateLimitRemaining: null, etag: cached.etag };
  }
  const res = await githubRestRequest<T>(accessToken, apiPath, {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    etag: options.forceRefresh ? null : cached?.etag ?? null,
    accept: options.accept,
  });
  if (res.ok) {
    if (res.notModified && cached) {
      await writeCache(env.DB, cacheKey, userId, cached.payload, res.etag, options.ttlMs ?? DEFAULT_CACHE_TTL_MS, options.nowMs);
      return { ok: true, data: cached.payload as T, cached: true, rateLimitRemaining: res.rateLimitRemaining, etag: res.etag };
    }
    if (res.data !== null) {
      await writeCache(env.DB, cacheKey, userId, res.data, res.etag, options.ttlMs ?? DEFAULT_CACHE_TTL_MS, options.nowMs);
    }
    return { ok: true, data: res.data as T, cached: false, rateLimitRemaining: res.rateLimitRemaining, etag: res.etag };
  }
  return {
    ok: false,
    status: res.status,
    code: res.code,
    error: res.error,
    staleData: cached ? (cached.payload as T) : undefined,
    rateLimitRemaining: res.rateLimitRemaining,
  };
}

function mapGithubProjectLinkRow(row: Record<string, unknown>) {
  return {
    projectId: String(row.project_id),
    githubRepoId: String(row.github_repo_id),
    fullName: String(row.full_name),
    owner: String(row.owner),
    repo: String(row.repo_name),
    repoUrl: String(row.repo_url),
    description: (row.description as string | null) ?? null,
    homepageUrl: (row.homepage_url as string | null) ?? null,
    defaultBranch: String(row.default_branch ?? 'main'),
    primaryLanguage: (row.primary_language as string | null) ?? null,
    languages: parseJsonObject<Record<string, number>>(row.languages_json as string | null, {}),
    topics: parseJsonArray(row.topics_json as string | null),
    licenseSpdx: (row.license_spdx as string | null) ?? null,
    visibility: normalizeVisibility(row.visibility),
    isPrivate: Number(row.is_private ?? 0) === 1,
    isArchived: Number(row.is_archived ?? 0) === 1,
    stargazersCount: Number(row.stargazers_count ?? 0),
    forksCount: Number(row.forks_count ?? 0),
    openIssuesCount: Number(row.open_issues_count ?? 0),
    githubUpdatedAt: (row.github_updated_at as string | null) ?? null,
    githubPushedAt: (row.github_pushed_at as string | null) ?? null,
    syncStatus: String(row.sync_status ?? 'linked'),
    syncError: (row.sync_error as string | null) ?? null,
    lastSyncedAt: (row.last_synced_at as string | null) ?? null,
    automationConfig: {
      ...DEFAULT_AUTOMATION_CONFIG,
      ...parseJsonObject<Record<string, boolean>>(row.automation_config_json as string | null, {}),
    },
    linkedGithubProject:
      row.linked_github_project_owner && row.linked_github_project_number
        ? {
            owner: String(row.linked_github_project_owner),
            number: Number(row.linked_github_project_number),
            title: (row.linked_github_project_title as string | null) ?? null,
          }
        : null,
    linkedAt: String(row.created_at ?? row.updated_at),
    updatedAt: String(row.updated_at),
  };
}

async function saveProjectRepoLink(
  db: D1Database,
  projectId: string,
  userId: string,
  repo: NormalizedGithubRepo,
  languages: Record<string, number>,
  nowIso: string,
  syncStatus: 'linked' | 'synced' = 'synced',
): Promise<void> {
  const mirrorVisibility = repo.visibility === 'public' || repo.visibility === 'private' ? repo.visibility : 'unknown';
  await db.batch([
    db
      .prepare(
        `INSERT INTO github_project_links (
           project_id, github_repo_id, full_name, owner, repo_name, repo_url, description,
           homepage_url, default_branch, primary_language, languages_json, topics_json,
           license_spdx, visibility, is_private, is_archived, stargazers_count, forks_count,
           open_issues_count, github_updated_at, github_pushed_at, sync_status, sync_error,
           last_synced_at, linked_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           github_repo_id = excluded.github_repo_id,
           full_name = excluded.full_name,
           owner = excluded.owner,
           repo_name = excluded.repo_name,
           repo_url = excluded.repo_url,
           description = excluded.description,
           homepage_url = excluded.homepage_url,
           default_branch = excluded.default_branch,
           primary_language = excluded.primary_language,
           languages_json = excluded.languages_json,
           topics_json = excluded.topics_json,
           license_spdx = excluded.license_spdx,
           visibility = excluded.visibility,
           is_private = excluded.is_private,
           is_archived = excluded.is_archived,
           stargazers_count = excluded.stargazers_count,
           forks_count = excluded.forks_count,
           open_issues_count = excluded.open_issues_count,
           github_updated_at = excluded.github_updated_at,
           github_pushed_at = excluded.github_pushed_at,
           sync_status = excluded.sync_status,
           sync_error = NULL,
           last_synced_at = excluded.last_synced_at,
           linked_by_user_id = excluded.linked_by_user_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        projectId,
        repo.githubRepoId,
        repo.fullName,
        repo.owner,
        repo.name,
        repo.htmlUrl,
        repo.description,
        repo.homepageUrl,
        repo.defaultBranch,
        repo.primaryLanguage,
        JSON.stringify(languages),
        JSON.stringify(repo.topics),
        repo.licenseSpdx,
        repo.visibility,
        repo.isPrivate ? 1 : 0,
        repo.isArchived ? 1 : 0,
        repo.stargazersCount,
        repo.forksCount,
        repo.openIssuesCount,
        repo.updatedAt,
        repo.pushedAt,
        syncStatus,
        syncStatus === 'synced' ? nowIso : null,
        userId,
        nowIso,
        nowIso,
      ),
    db
      .prepare(
        `INSERT INTO github_repositories (
           id, project_id, owner, repo_name, repo_url, default_branch, visibility,
           sync_status, last_synced_at, linked_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           owner = excluded.owner,
           repo_name = excluded.repo_name,
           repo_url = excluded.repo_url,
           default_branch = excluded.default_branch,
           visibility = excluded.visibility,
           sync_status = excluded.sync_status,
           last_synced_at = excluded.last_synced_at,
           linked_by_user_id = excluded.linked_by_user_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        `ghr-${crypto.randomUUID()}`,
        projectId,
        repo.owner,
        repo.name,
        repo.htmlUrl,
        repo.defaultBranch,
        mirrorVisibility,
        syncStatus === 'synced' ? 'synced' : 'linked',
        syncStatus === 'synced' ? nowIso : null,
        userId,
        nowIso,
        nowIso,
      ),
    db
      .prepare('UPDATE projects SET repository_url = ?, updated_at = ? WHERE id = ?')
      .bind(repo.htmlUrl, nowIso, projectId),
  ]);
}

function validateOwnerRepo(ownerRaw: string, repoRaw: string): { owner: string; repo: string } | null {
  const owner = decodeURIComponent(ownerRaw).trim();
  const repo = decodeURIComponent(repoRaw).trim();
  if (!isValidGithubOwner(owner) || !isValidGithubRepoName(repo)) return null;
  return { owner, repo };
}

/**
 * Processes verified, deduplicated GitHub webhook events into D1 (`github_links`, `github_project_links`,
 * and deduplicated `notifications` for project owners/maintainers).
 */
export async function processGithubWebhookEvent(
  db: D1Database,
  eventType: string,
  payload: Record<string, unknown>,
  nowIso = new Date().toISOString(),
): Promise<{ handled: boolean; linkedProjectId: string | null; itemsRecorded: number }> {
  const repoRecord = payload.repository as Record<string, unknown> | undefined;
  const rawRepoId = repoRecord?.id;
  if (typeof rawRepoId !== 'number' || !Number.isSafeInteger(rawRepoId)) {
    return { handled: false, linkedProjectId: null, itemsRecorded: 0 };
  }
  const repoId = String(rawRepoId);

  let linkRow: { project_id: string; automation_config_json: string; linked_by_user_id: string | null } | null = null;
  try {
    linkRow = await db
      .prepare('SELECT project_id, automation_config_json, linked_by_user_id FROM github_project_links WHERE github_repo_id = ?')
      .bind(repoId)
      .first();
  } catch {
    return { handled: false, linkedProjectId: null, itemsRecorded: 0 };
  }
  if (!linkRow) return { handled: false, linkedProjectId: null, itemsRecorded: 0 };

  const projectId = linkRow.project_id;
  const project = await db.prepare('SELECT slug, owner_id, name FROM projects WHERE id = ?').bind(projectId).first<{ slug: string; owner_id: string; name: string }>();
  const automation = {
    ...DEFAULT_AUTOMATION_CONFIG,
    ...parseJsonObject<Record<string, boolean>>(linkRow.automation_config_json, {}),
  };

  let itemsRecorded = 0;
  const recordLink = async (itemType: 'pull_request' | 'issue' | 'commit' | 'release', externalId: string, title: string, url: string, author: string | null, state: string, meta: Record<string, unknown>) => {
    const safeUrl = sanitizeExternalGithubUrl(url);
    if (!safeUrl) return;
    await db
      .prepare(
        `INSERT INTO github_links (id, project_id, item_type, external_id, title, url, author_username, state, metadata_json, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, item_type, external_id) DO UPDATE SET
           title = excluded.title,
           url = excluded.url,
           author_username = excluded.author_username,
           state = excluded.state,
           metadata_json = excluded.metadata_json,
           synced_at = excluded.synced_at`,
      )
      .bind(`ghl-${crypto.randomUUID()}`, projectId, itemType, externalId, title.slice(0, 240), safeUrl, author, state, JSON.stringify(meta), nowIso)
      .run();
    itemsRecorded += 1;
  };

  const notifyMaintainers = async (content: string) => {
    if (!project) return;
    const members = await db
      .prepare(
        `SELECT DISTINCT user_id FROM project_members WHERE project_id = ? AND membership_status = 'active' AND role IN ('owner', 'maintainer')`,
      )
      .bind(projectId)
      .all<{ user_id: string }>();
    const recipients = new Set<string>([project.owner_id, ...members.results.map((m) => m.user_id)]);
    for (const uid of recipients) {
      await db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, content, link_path, read_at, created_at)
           VALUES (?, ?, 'system', ?, ?, NULL, ?)`,
        )
        .bind(`ntf-${crypto.randomUUID()}`, uid, content.slice(0, 280), `/projects/${project.slug}?tab=github`, nowIso)
        .run();
    }
  };

  if (eventType === 'push' && Array.isArray(payload.commits)) {
    for (const rawCommit of payload.commits.slice(0, 10)) {
      const c = rawCommit as Record<string, unknown>;
      if (typeof c.id !== 'string' || typeof c.url !== 'string') continue;
      const author = (c.author as Record<string, unknown> | undefined)?.username;
      await recordLink('commit', c.id, String(c.message ?? 'Commit').split('\n')[0], c.url, typeof author === 'string' ? author : null, 'pushed', {
        ref: typeof payload.ref === 'string' ? payload.ref : null,
      });
    }
  } else if (eventType === 'issues' && payload.issue) {
    const issue = payload.issue as Record<string, unknown>;
    const num = issue.number;
    if (typeof num === 'number' && typeof issue.html_url === 'string') {
      const user = issue.user as Record<string, unknown> | undefined;
      await recordLink('issue', String(num), `#${num} ${String(issue.title ?? 'Issue')}`, issue.html_url, typeof user?.login === 'string' ? user.login : null, String(issue.state ?? 'open'), {
        action: payload.action ?? null,
        number: num,
      });
    }
  } else if (eventType === 'pull_request' && payload.pull_request) {
    const pr = payload.pull_request as Record<string, unknown>;
    const num = pr.number;
    if (typeof num === 'number' && typeof pr.html_url === 'string') {
      const user = pr.user as Record<string, unknown> | undefined;
      const merged = Boolean(pr.merged);
      const state = merged ? 'merged' : String(pr.state ?? 'open');
      await recordLink('pull_request', String(num), `#${num} ${String(pr.title ?? 'Pull request')}`, pr.html_url, typeof user?.login === 'string' ? user.login : null, state, {
        action: payload.action ?? null,
        number: num,
        merged,
      });
      if (payload.action === 'closed' && merged && automation.notifyOnMerge && project) {
        await notifyMaintainers(`GitHub PR #${num} merged in ${project.name}: ${String(pr.title ?? '')}`);
      }
    }
  } else if (eventType === 'release' && payload.release) {
    const rel = payload.release as Record<string, unknown>;
    const tag = typeof rel.tag_name === 'string' ? rel.tag_name : String(rel.id ?? '');
    if (tag && typeof rel.html_url === 'string') {
      const author = rel.author as Record<string, unknown> | undefined;
      await recordLink('release', tag, `${tag} ${String(rel.name ?? '')}`.trim(), rel.html_url, typeof author?.login === 'string' ? author.login : null, rel.prerelease ? 'prerelease' : 'published', {
        tagName: tag,
      });
      if (payload.action === 'published' && automation.notifyOnRelease && project) {
        await notifyMaintainers(`GitHub release ${tag} published for ${project.name}`);
      }
    }
  } else if (eventType === 'workflow_run' && payload.workflow_run && automation.notifyOnWorkflowFailure && project) {
    const run = payload.workflow_run as Record<string, unknown>;
    if (payload.action === 'completed' && run.conclusion === 'failure') {
      await notifyMaintainers(`GitHub Actions workflow "${String(run.name ?? 'CI')}" failed in ${project.name}`);
      itemsRecorded += 1;
    }
  } else if (eventType === 'repository' && repoRecord) {
    const normalized = normalizeGithubRepo(repoRecord as RawGithubRepo);
    if (normalized) {
      await db
        .prepare(
          `UPDATE github_project_links SET
             full_name = ?, owner = ?, repo_name = ?, repo_url = ?, description = ?,
             default_branch = ?, visibility = ?, is_private = ?, is_archived = ?,
             stargazers_count = ?, forks_count = ?, open_issues_count = ?,
             github_updated_at = ?, last_synced_at = ?, sync_status = 'synced', updated_at = ?
           WHERE project_id = ?`,
        )
        .bind(
          normalized.fullName,
          normalized.owner,
          normalized.name,
          normalized.htmlUrl,
          normalized.description,
          normalized.defaultBranch,
          normalized.visibility,
          normalized.isPrivate ? 1 : 0,
          normalized.isArchived ? 1 : 0,
          normalized.stargazersCount,
          normalized.forksCount,
          normalized.openIssuesCount,
          normalized.updatedAt,
          nowIso,
          nowIso,
          projectId,
        )
        .run();
      itemsRecorded += 1;
    }
  }

  return { handled: true, linkedProjectId: projectId, itemsRecorded };
}

export async function handleGithubEcosystemRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  options: GithubEcosystemOptions = {},
): Promise<Response | null> {
  const nowMs = options.nowMs?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const reqUrl = new URL(request.url);
  const forceRefresh = reqUrl.searchParams.get('refresh') === '1' || reqUrl.searchParams.get('refresh') === 'true';

  // -------------------------------------------------------------------------
  // A1. Capabilities & Copilot Honesty Disclosure
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/capabilities' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    const connected = cred.ok;
    const scopes = cred.ok ? cred.scopes : '';
    return jsonResponse(
      {
        connected,
        scopes,
        grantedScopes: Array.from(parseGrantedScopes(scopes)),
        capabilities: evaluateGithubCapabilities(scopes, connected),
        tiers: Object.values(GITHUB_PERMISSION_TIERS),
        copilot: {
          apiSupported: false,
          message:
            'Standard GitHub OAuth tokens do not grant Copilot Chat or Completion APIs. Nexwork provides contextual links to GitHub repositories, PRs, and Codespaces instead.',
        },
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/github/copilot' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    return jsonResponse(
      {
        supported: false,
        status: 'not_exposed_by_oauth',
        message:
          'GitHub Copilot completions and chat APIs are not available to standard GitHub OAuth apps. Use GitHub Copilot directly in your editor or on github.com.',
        links: [
          { label: 'GitHub Copilot Documentation', url: 'https://docs.github.com/en/copilot' },
          { label: 'GitHub Codespaces', url: 'https://github.com/codespaces' },
        ],
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // -------------------------------------------------------------------------
  // A2. Live GitHub Profile Refresh (syncs avatar/login/bio/emails/orgs)
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/profile' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });

    const profileRes = await cachedGithubGet<Record<string, unknown>>(
      env,
      auth.user.id,
      cred.accessToken,
      `gh:profile:${auth.user.id}`,
      '/user',
      { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
    );
    if (!profileRes.ok) {
      return jsonResponse({ error: profileRes.error, code: profileRes.code }, profileRes.status, request, env, { noStore: true });
    }
    const rawUser = profileRes.data;
    const sanitized = sanitizeGithubProfile(rawUser);

    // Keep cached credential & identity mirror fresh when user changes avatar or username on GitHub
    if (sanitized && !profileRes.cached) {
      try {
        await env.DB.batch([
          env.DB
            .prepare(
              `UPDATE github_oauth_credentials
               SET github_username = ?, github_url = ?, avatar_url = ?, updated_at = ?
               WHERE user_id = ?`,
            )
            .bind(sanitized.login, sanitized.profileUrl, sanitized.avatarUrl, nowIso, auth.user.id),
          env.DB
            .prepare(
              `UPDATE github_identities
               SET github_username = ?, github_url = ?, updated_at = ?
               WHERE user_id = ?`,
            )
            .bind(sanitized.login, sanitized.profileUrl, nowIso, auth.user.id),
        ]);
      } catch {
        // Non-fatal sync error
      }
    }

    const granted = parseGrantedScopes(cred.scopes);
    let emails: Array<{ email: string; primary: boolean; verified: boolean }> = [];
    if (granted.has('user:email')) {
      const emailRes = await cachedGithubGet<Array<{ email?: string; primary?: boolean; verified?: boolean }>>(
        env,
        auth.user.id,
        cred.accessToken,
        `gh:emails:${auth.user.id}`,
        '/user/emails',
        { ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (emailRes.ok && Array.isArray(emailRes.data)) {
        emails = emailRes.data
          .filter((e) => typeof e.email === 'string')
          .map((e) => ({ email: String(e.email), primary: Boolean(e.primary), verified: Boolean(e.verified) }));
      }
    }

    return jsonResponse(
      {
        profile: {
          githubUserId: sanitized?.githubUserId ?? cred.githubUserId,
          login: sanitized?.login ?? cred.login,
          name: typeof rawUser.name === 'string' ? rawUser.name : null,
          bio: typeof rawUser.bio === 'string' ? rawUser.bio : null,
          company: typeof rawUser.company === 'string' ? rawUser.company : null,
          location: typeof rawUser.location === 'string' ? rawUser.location : null,
          blog: sanitizeSafeHttpsUrl(rawUser.blog),
          avatarUrl: sanitized?.avatarUrl ?? null,
          profileUrl: sanitized?.profileUrl ?? `https://github.com/${encodeURIComponent(cred.login)}`,
          publicRepos: Number(rawUser.public_repos ?? 0),
          publicGists: Number(rawUser.public_gists ?? 0),
          followers: Number(rawUser.followers ?? 0),
          following: Number(rawUser.following ?? 0),
          createdAt: typeof rawUser.created_at === 'string' ? rawUser.created_at : null,
          updatedAt: typeof rawUser.updated_at === 'string' ? rawUser.updated_at : null,
          emails,
          scopes: cred.scopes,
          grantedScopes: Array.from(granted),
        },
        cached: profileRes.cached,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // -------------------------------------------------------------------------
  // A3. Repository List & Creation
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/repositories' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });

    const granted = parseGrantedScopes(cred.scopes);
    const hasPrivateScope = granted.has('repo');
    const q = (reqUrl.searchParams.get('q') ?? '').trim().toLowerCase();
    const visibility = reqUrl.searchParams.get('visibility') ?? 'all';
    const language = (reqUrl.searchParams.get('language') ?? '').trim().toLowerCase();
    const sort = ['updated', 'created', 'pushed', 'full_name'].includes(reqUrl.searchParams.get('sort') ?? '')
      ? (reqUrl.searchParams.get('sort') as string)
      : 'updated';
    const page = clampInt(reqUrl.searchParams.get('page'), 1, 1, 20);
    const perPage = clampInt(reqUrl.searchParams.get('per_page'), 30, 1, 100);
    const affiliation = (reqUrl.searchParams.get('affiliation') ?? 'owner,collaborator,organization_member').replace(/[^a-z,_]/g, '');

    const apiPath = hasPrivateScope
      ? `/user/repos?visibility=${encodeURIComponent(visibility === 'private' ? 'private' : visibility === 'public' ? 'public' : 'all')}&affiliation=${encodeURIComponent(affiliation || 'owner,collaborator,organization_member')}&sort=${encodeURIComponent(sort)}&per_page=${perPage}&page=${page}`
      : `/users/${encodeURIComponent(cred.login)}/repos?type=all&sort=${encodeURIComponent(sort)}&per_page=${perPage}&page=${page}`;

    const cacheKey = `gh:repos:${auth.user.id}:${apiPath}`;
    const res = await cachedGithubGet<RawGithubRepo[]>(env, auth.user.id, cred.accessToken, cacheKey, apiPath, {
      ttlMs: DEFAULT_CACHE_TTL_MS,
      forceRefresh,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
      nowMs,
    });

    if (!res.ok) {
      return jsonResponse(
        {
          error: res.error,
          code: res.code,
          repositories: res.staleData
            ? res.staleData.map(normalizeGithubRepo).filter((x): x is NormalizedGithubRepo => Boolean(x))
            : [],
          stale: Boolean(res.staleData),
        },
        res.status,
        request,
        env,
        { noStore: true },
      );
    }

    const rawRepos = Array.isArray(res.data) ? res.data : [];
    let repos = rawRepos.map(normalizeGithubRepo).filter((x): x is NormalizedGithubRepo => Boolean(x));

    if (!res.cached) {
      await upsertRepoCache(env.DB, auth.user.id, repos, nowIso, res.etag);
    }

    // Join existing Nexwork linked projects by stable github_repo_id
    const linkedMap = new Map<string, { projectId: string; slug: string; name: string; syncStatus: string; lastSyncedAt: string | null }>();
    try {
      const linkRows = await env.DB.prepare(
        `SELECT gpl.github_repo_id, gpl.project_id, gpl.sync_status, gpl.last_synced_at, p.slug, p.name
         FROM github_project_links gpl
         JOIN projects p ON p.id = gpl.project_id`,
      ).all<{ github_repo_id: string; project_id: string; sync_status: string; last_synced_at: string | null; slug: string; name: string }>();
      for (const r of linkRows.results) {
        linkedMap.set(r.github_repo_id, {
          projectId: r.project_id,
          slug: r.slug,
          name: r.name,
          syncStatus: r.sync_status,
          lastSyncedAt: r.last_synced_at,
        });
      }
    } catch {
      // Migration 0020 not yet applied
    }

    if (visibility === 'public') repos = repos.filter((r) => !r.isPrivate);
    if (visibility === 'private') repos = repos.filter((r) => r.isPrivate);
    if (language) repos = repos.filter((r) => (r.primaryLanguage ?? '').toLowerCase() === language);
    if (q) {
      repos = repos.filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          (r.description ?? '').toLowerCase().includes(q) ||
          r.topics.some((t) => t.toLowerCase().includes(q)),
      );
    }

    const languages = Array.from(
      new Set(
        rawRepos
          .map((r) => r.language)
          .filter((l): l is string => typeof l === 'string' && l.trim().length > 0),
      ),
    ).sort();

    return jsonResponse(
      {
        repositories: repos.map((r) => ({
          ...r,
          linkedProject: linkedMap.get(r.githubRepoId) ?? null,
        })),
        page,
        perPage,
        hasMore: rawRepos.length === perPage,
        privateAccessAvailable: hasPrivateScope,
        privateAccessNotice: hasPrivateScope
          ? null
          : 'Your current GitHub connection only has public identity scopes (read:user user:email). Reauthorize with Full repositories in Settings to view private and collaborator repositories.',
        languages,
        cached: res.cached,
        rateLimitRemaining: res.rateLimitRemaining,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/github/repositories' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });

    const body = await readJsonBody<{ name?: string; description?: string; private?: boolean; autoInit?: boolean; confirmed?: boolean }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    if (body.data?.confirmed !== true) {
      return jsonResponse({ error: 'Explicit confirmation is required before creating a repository on GitHub.' }, 400, request, env, { noStore: true });
    }
    const repoName = String(body.data.name ?? '').trim();
    if (!isValidGithubRepoName(repoName)) {
      return jsonResponse({ error: 'Enter a valid GitHub repository name.' }, 400, request, env, { noStore: true });
    }
    const wantPrivate = Boolean(body.data.private);
    const granted = parseGrantedScopes(cred.scopes);
    if (wantPrivate && !granted.has('repo')) {
      return jsonResponse(
        { error: 'Creating private repositories requires the repo scope. Reauthorize with Full repositories in Settings.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    if (!wantPrivate && !granted.has('repo') && !granted.has('public_repo')) {
      return jsonResponse(
        { error: 'Creating repositories requires public_repo or repo scope. Reauthorize in Settings.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const createRes = await githubRestRequest<RawGithubRepo>(cred.accessToken, '/user/repos', {
      method: 'POST',
      body: {
        name: repoName,
        description: String(body.data.description ?? '').trim().slice(0, 350),
        private: wantPrivate,
        auto_init: body.data.autoInit !== false,
      },
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
    if (!createRes.ok) {
      return jsonResponse({ error: createRes.error, code: createRes.code }, createRes.status, request, env, { noStore: true });
    }
    const normalized = createRes.data ? normalizeGithubRepo(createRes.data) : null;
    if (normalized) {
      await upsertRepoCache(env.DB, auth.user.id, [normalized], nowIso);
    }
    return jsonResponse({ repository: normalized }, 201, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // B1. Import GitHub Repository as a Nexwork Project (no duplicate imports!)
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/import-project' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });

    const body = await readJsonBody<{ owner?: string; repo?: string; repoUrl?: string; category?: string; difficulty?: string; visibility?: 'public' | 'unlisted' }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });

    let owner = String(body.data?.owner ?? '').trim();
    let repoName = String(body.data?.repo ?? '').trim();
    if ((!owner || !repoName) && body.data?.repoUrl) {
      const parsed = parseGithubRepoUrl(String(body.data.repoUrl));
      if (parsed) {
        owner = parsed.owner;
        repoName = parsed.repo;
      }
    }
    if (!isValidGithubOwner(owner) || !isValidGithubRepoName(repoName)) {
      return jsonResponse({ error: 'Provide a valid GitHub owner and repository name.' }, 400, request, env, { noStore: true });
    }

    const repoRes = await githubRestRequest<RawGithubRepo>(
      cred.accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`,
      { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
    );
    if (!repoRes.ok || !repoRes.data) {
      return jsonResponse(
        { error: repoRes.ok ? 'Repository metadata unavailable.' : repoRes.error, code: repoRes.ok ? 'api_error' : repoRes.code },
        repoRes.ok ? 502 : repoRes.status,
        request,
        env,
        { noStore: true },
      );
    }
    const repo = normalizeGithubRepo(repoRes.data);
    if (!repo) {
      return jsonResponse({ error: 'GitHub returned invalid repository metadata.' }, 502, request, env, { noStore: true });
    }

    // Check duplicate import by stable numeric github_repo_id
    try {
      const existing = await env.DB.prepare(
        `SELECT gpl.project_id, p.slug, p.name FROM github_project_links gpl JOIN projects p ON p.id = gpl.project_id WHERE gpl.github_repo_id = ?`,
      )
        .bind(repo.githubRepoId)
        .first<{ project_id: string; slug: string; name: string }>();
      if (existing) {
        return jsonResponse(
          {
            error: `This GitHub repository is already linked to Draftwork project "${existing.name}".`,
            code: 'already_imported',
            existingProject: existing,
          },
          409,
          request,
          env,
          { noStore: true },
        );
      }
    } catch (err) {
      if (isMissingTableError(err)) return migrationPending(request, env);
      throw err;
    }

    const langRes = await githubRestRequest<Record<string, number>>(
      cred.accessToken,
      `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/languages`,
      { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
    );
    const languages = langRes.ok && langRes.data ? langRes.data : {};

    const techStack = Array.from(new Set([...(repo.primaryLanguage ? [repo.primaryLanguage] : []), ...repo.topics.slice(0, 6)])).slice(0, 8);
    const shortDesc =
      repo.description && repo.description.trim().length >= 12
        ? repo.description.trim().slice(0, 180)
        : `Imported from GitHub repository ${repo.fullName}.`;

    const project = await createProject(env.DB, auth.user.id, {
      name: repo.name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()).slice(0, 80),
      shortDescription: shortDesc,
      fullDescription: repo.description?.trim() || `Collaborative workspace linked to ${repo.htmlUrl}.`,
      category: 'Open source',
      projectType: 'existing_repo',
      difficulty: 'intermediate',
      technologies: techStack.length > 0 ? techStack : ['GitHub'],
      requiredRoles: ['contributor', 'reviewer'],
      collaboratorsSought: 3,
      beginnersWelcome: true,
      acceptingContributors: true,
      repositoryUrl: repo.htmlUrl,
      goals: [`Track issues, pull requests, and releases for ${repo.fullName}.`],
      gettingStarted: `Clone ${repo.htmlUrl} (default branch: ${repo.defaultBranch}) and review linked tasks inside the GitHub tab.`,
      visibility: repo.isPrivate || body.data?.visibility === 'unlisted' ? 'unlisted' : 'public',
      license: repo.licenseSpdx ?? 'MIT',
      contributionGuidelines: 'Submit changes via pull request against the default branch.',
      codeOfConduct: 'Follow Draftwork community guidelines.',
      isDraft: repo.isPrivate,
    });

    await saveProjectRepoLink(env.DB, project.id, auth.user.id, repo, languages, nowIso, 'synced');
    await upsertRepoCache(env.DB, auth.user.id, [repo], nowIso);
    await writeSyncLog(env.DB, {
      projectId: project.id,
      userId: auth.user.id,
      scope: 'import_project',
      status: 'ok',
      itemsSynced: 1,
      rateLimitRemaining: repoRes.rateLimitRemaining,
      nowIso,
    });

    return jsonResponse({ project, repository: repo }, 201, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // B2. Single Repository Explorer Routes (/api/github/repositories/:owner/:repo/*)
  // -------------------------------------------------------------------------
  const repoDetailMatch = /^\/api\/github\/repositories\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (repoDetailMatch) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const target = validateOwnerRepo(repoDetailMatch[1], repoDetailMatch[2]);
    if (!target) {
      return jsonResponse({ error: 'Invalid GitHub owner or repository name.' }, 400, request, env, { noStore: true });
    }
    const subPath = (repoDetailMatch[3] ?? '').replace(/\/+$/, '');
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    const baseApi = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;

    // GET repo details + languages + linked project
    if (!subPath && method === 'GET') {
      const [repoRes, langRes] = await Promise.all([
        cachedGithubGet<RawGithubRepo>(env, auth.user.id, cred.accessToken, `gh:repo:${auth.user.id}:${target.owner}/${target.repo}`, baseApi, {
          ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs,
        }),
        cachedGithubGet<Record<string, number>>(env, auth.user.id, cred.accessToken, `gh:langs:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/languages`, {
          ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs,
        }),
      ]);
      if (!repoRes.ok) {
        return jsonResponse({ error: repoRes.error, code: repoRes.code }, repoRes.status, request, env, { noStore: true });
      }
      const normalized = normalizeGithubRepo(repoRes.data);
      if (!normalized) return jsonResponse({ error: 'Invalid repository metadata.' }, 502, request, env, { noStore: true });
      if (!repoRes.cached) await upsertRepoCache(env.DB, auth.user.id, [normalized], nowIso, repoRes.etag);

      let linkedProject: { projectId: string; slug: string; name: string } | null = null;
      try {
        linkedProject = await env.DB.prepare(
          `SELECT gpl.project_id AS projectId, p.slug, p.name FROM github_project_links gpl JOIN projects p ON p.id = gpl.project_id WHERE gpl.github_repo_id = ?`,
        )
          .bind(normalized.githubRepoId)
          .first();
      } catch {
        // non-fatal
      }

      return jsonResponse(
        {
          repository: normalized,
          languages: langRes.ok && langRes.data ? langRes.data : {},
          linkedProject,
          cached: repoRes.cached,
          rateLimitRemaining: repoRes.rateLimitRemaining,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    // GET README
    if (subPath === 'readme' && method === 'GET') {
      const res = await cachedGithubGet<string>(
        env, auth.user.id, cred.accessToken, `gh:readme:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/readme`,
        { ttlMs: LONG_CACHE_TTL_MS, forceRefresh, accept: 'application/vnd.github.raw+json', fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) {
        if (res.status === 404) return jsonResponse({ content: null, message: 'No README found in this repository.' }, 200, request, env, { noStore: true });
        return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      }
      const content = typeof res.data === 'string' ? res.data.slice(0, 60_000) : '';
      return jsonResponse({ content, cached: res.cached }, 200, request, env, { noStore: true });
    }

    // GET / POST branches
    if (subPath === 'branches' && method === 'GET') {
      const res = await cachedGithubGet<Array<{ name?: string; protected?: boolean; commit?: { sha?: string } }>>(
        env, auth.user.id, cred.accessToken, `gh:branches:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/branches?per_page=100`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const branches = (Array.isArray(res.data) ? res.data : []).map((b) => ({
        name: String(b.name ?? ''),
        protected: Boolean(b.protected),
        sha: String(b.commit?.sha ?? ''),
      }));
      return jsonResponse({ branches, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'branches' && method === 'POST') {
      const body = await readJsonBody<{ name?: string; fromSha?: string; confirmed?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      if (body.data?.confirmed !== true) {
        return jsonResponse({ error: 'Explicit confirmation is required before creating a branch on GitHub.' }, 400, request, env, { noStore: true });
      }
      const branchName = String(body.data.name ?? '').trim();
      const fromSha = String(body.data.fromSha ?? '').trim();
      if (!isValidGithubRef(branchName) || !isValidGithubSha(fromSha)) {
        return jsonResponse({ error: 'Provide a valid branch name and base commit SHA.' }, 400, request, env, { noStore: true });
      }
      const createRes = await githubRestRequest(cred.accessToken, `${baseApi}/git/refs`, {
        method: 'POST',
        body: { ref: `refs/heads/${branchName}`, sha: fromSha },
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs,
      });
      if (!createRes.ok) return jsonResponse({ error: createRes.error, code: createRes.code }, createRes.status, request, env, { noStore: true });
      return jsonResponse({ ok: true, branch: branchName, sha: fromSha }, 201, request, env, { noStore: true });
    }

    // GET compare/:base...:head
    const compareMatch = /^compare\/(.+)\.\.\.(.+)$/.exec(subPath);
    if (compareMatch && method === 'GET') {
      const base = decodeURIComponent(compareMatch[1]).trim();
      const head = decodeURIComponent(compareMatch[2]).trim();
      if (!isValidGithubRef(base) || !isValidGithubRef(head)) {
        return jsonResponse({ error: 'Invalid base or head branch/ref.' }, 400, request, env, { noStore: true });
      }
      const res = await githubRestRequest<Record<string, unknown>>(
        cred.accessToken,
        `${baseApi}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
        { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const d = res.data ?? {};
      const files = Array.isArray(d.files) ? (d.files as Array<Record<string, unknown>>).slice(0, 50).map((f) => ({
        filename: String(f.filename ?? ''),
        status: String(f.status ?? ''),
        additions: Number(f.additions ?? 0),
        deletions: Number(f.deletions ?? 0),
        changes: Number(f.changes ?? 0),
      })) : [];
      return jsonResponse(
        {
          status: String(d.status ?? ''),
          aheadBy: Number(d.ahead_by ?? 0),
          behindBy: Number(d.behind_by ?? 0),
          totalCommits: Number(d.total_commits ?? 0),
          htmlUrl: sanitizeExternalGithubUrl(d.html_url),
          files,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    // GET commits & commit detail
    if (subPath === 'commits' && method === 'GET') {
      const branch = reqUrl.searchParams.get('sha')?.trim() ?? '';
      const perPage = clampInt(reqUrl.searchParams.get('per_page'), 20, 1, 50);
      const page = clampInt(reqUrl.searchParams.get('page'), 1, 1, 20);
      const qs = new URLSearchParams({ per_page: String(perPage), page: String(page) });
      if (branch && isValidGithubRef(branch)) qs.set('sha', branch);
      const apiPath = `${baseApi}/commits?${qs.toString()}`;
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:commits:${auth.user.id}:${target.owner}/${target.repo}:${qs.toString()}`, apiPath,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const commits = (Array.isArray(res.data) ? res.data : []).map((c) => {
        const cm = (c.commit as Record<string, unknown> | undefined) ?? {};
        const authorObj = (cm.author as Record<string, unknown> | undefined) ?? {};
        const ghAuthor = (c.author as Record<string, unknown> | undefined) ?? {};
        return {
          sha: String(c.sha ?? ''),
          shortSha: String(c.sha ?? '').slice(0, 7),
          message: String(cm.message ?? '').split('\n')[0].slice(0, 240),
          authorName: String(authorObj.name ?? ghAuthor.login ?? 'Unknown'),
          authorLogin: typeof ghAuthor.login === 'string' ? ghAuthor.login : null,
          authorAvatar: sanitizeExternalGithubUrl(ghAuthor.avatar_url),
          date: typeof authorObj.date === 'string' ? authorObj.date : null,
          htmlUrl: sanitizeExternalGithubUrl(c.html_url),
        };
      });
      return jsonResponse({ commits, cached: res.cached }, 200, request, env, { noStore: true });
    }

    const commitDetailMatch = /^commits\/([a-fA-F0-9]{7,64})$/.exec(subPath);
    if (commitDetailMatch && method === 'GET') {
      const res = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/commits/${commitDetailMatch[1]}`, {
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const d = res.data ?? {};
      const cm = (d.commit as Record<string, unknown> | undefined) ?? {};
      const stats = (d.stats as Record<string, unknown> | undefined) ?? {};
      const files = Array.isArray(d.files) ? (d.files as Array<Record<string, unknown>>).slice(0, 50).map((f) => ({
        filename: String(f.filename ?? ''),
        status: String(f.status ?? ''),
        additions: Number(f.additions ?? 0),
        deletions: Number(f.deletions ?? 0),
      })) : [];
      return jsonResponse(
        {
          sha: String(d.sha ?? ''),
          message: String(cm.message ?? ''),
          htmlUrl: sanitizeExternalGithubUrl(d.html_url),
          stats: { additions: Number(stats.additions ?? 0), deletions: Number(stats.deletions ?? 0), total: Number(stats.total ?? 0) },
          files,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    // GET tags, releases, contributors, deployments
    if (subPath === 'tags' && method === 'GET') {
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:tags:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/tags?per_page=50`,
        { ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse(
        { tags: (Array.isArray(res.data) ? res.data : []).map((t) => ({ name: String(t.name ?? ''), sha: String((t.commit as Record<string, unknown> | undefined)?.sha ?? '') })) },
        200, request, env, { noStore: true },
      );
    }

    if (subPath === 'releases' && method === 'GET') {
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:releases:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/releases?per_page=20`,
        { ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const releases = (Array.isArray(res.data) ? res.data : []).map((r) => ({
        id: String(r.id ?? ''),
        tagName: String(r.tag_name ?? ''),
        name: String(r.name ?? r.tag_name ?? ''),
        body: typeof r.body === 'string' ? r.body.slice(0, 4000) : '',
        draft: Boolean(r.draft),
        prerelease: Boolean(r.prerelease),
        publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
        htmlUrl: sanitizeExternalGithubUrl(r.html_url),
        authorLogin: typeof (r.author as Record<string, unknown> | undefined)?.login === 'string' ? String((r.author as Record<string, unknown>).login) : null,
        assets: Array.isArray(r.assets)
          ? (r.assets as Array<Record<string, unknown>>).slice(0, 20).map((a) => ({
              name: String(a.name ?? ''),
              size: Number(a.size ?? 0),
              downloadCount: Number(a.download_count ?? 0),
              contentType: String(a.content_type ?? ''),
            }))
          : [],
      }));
      return jsonResponse({ releases, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'contributors' && method === 'GET') {
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:contributors:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/contributors?per_page=30`,
        { ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const contributors = (Array.isArray(res.data) ? res.data : []).map((c) => ({
        login: String(c.login ?? ''),
        avatarUrl: sanitizeExternalGithubUrl(c.avatar_url),
        profileUrl: sanitizeExternalGithubUrl(c.html_url),
        contributions: Number(c.contributions ?? 0),
      }));
      return jsonResponse({ contributors, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'deployments' && method === 'GET') {
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:deployments:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/deployments?per_page=15`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const deployments = (Array.isArray(res.data) ? res.data : []).map((d) => ({
        id: String(d.id ?? ''),
        environment: String(d.environment ?? ''),
        ref: String(d.ref ?? ''),
        description: typeof d.description === 'string' ? d.description : null,
        createdAt: typeof d.created_at === 'string' ? d.created_at : null,
        creatorLogin: typeof (d.creator as Record<string, unknown> | undefined)?.login === 'string' ? String((d.creator as Record<string, unknown>).login) : null,
      }));
      return jsonResponse({ deployments }, 200, request, env, { noStore: true });
    }

    // Issues list / create / edit / comments
    if (subPath === 'issues' && method === 'GET') {
      const state = ['open', 'closed', 'all'].includes(reqUrl.searchParams.get('state') ?? '') ? reqUrl.searchParams.get('state')! : 'open';
      const label = (reqUrl.searchParams.get('label') ?? '').trim();
      const page = clampInt(reqUrl.searchParams.get('page'), 1, 1, 20);
      const qs = new URLSearchParams({ state, per_page: '30', page: String(page) });
      if (label) qs.set('labels', label);
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:issues:${auth.user.id}:${target.owner}/${target.repo}:${qs.toString()}`, `${baseApi}/issues?${qs.toString()}`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const q = (reqUrl.searchParams.get('q') ?? '').trim().toLowerCase();
      let issues = (Array.isArray(res.data) ? res.data : [])
        .filter((i) => !i.pull_request)
        .map((i) => ({
          id: String(i.id ?? ''),
          number: Number(i.number ?? 0),
          title: String(i.title ?? ''),
          body: typeof i.body === 'string' ? i.body.slice(0, 2000) : '',
          state: String(i.state ?? 'open'),
          htmlUrl: sanitizeExternalGithubUrl(i.html_url),
          authorLogin: typeof (i.user as Record<string, unknown> | undefined)?.login === 'string' ? String((i.user as Record<string, unknown>).login) : null,
          labels: Array.isArray(i.labels) ? (i.labels as Array<Record<string, unknown>>).map((l) => ({ name: String(l.name ?? ''), color: String(l.color ?? '') })) : [],
          assignees: Array.isArray(i.assignees) ? (i.assignees as Array<Record<string, unknown>>).map((a) => String(a.login ?? '')) : [],
          milestone: i.milestone ? String((i.milestone as Record<string, unknown>).title ?? '') : null,
          commentsCount: Number(i.comments ?? 0),
          createdAt: typeof i.created_at === 'string' ? i.created_at : null,
          updatedAt: typeof i.updated_at === 'string' ? i.updated_at : null,
        }));
      if (q) issues = issues.filter((i) => i.title.toLowerCase().includes(q) || `#${i.number}`.includes(q));
      return jsonResponse({ issues, page, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'issues' && method === 'POST') {
      const body = await readJsonBody<{ title?: string; body?: string; labels?: string[]; assignees?: string[] }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const title = String(body.data?.title ?? '').trim();
      if (!title) return jsonResponse({ error: 'Issue title is required.' }, 400, request, env, { noStore: true });
      const createRes = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/issues`, {
        method: 'POST',
        body: {
          title: title.slice(0, 250),
          body: typeof body.data?.body === 'string' ? body.data.body.slice(0, 10_000) : '',
          ...(Array.isArray(body.data?.labels) ? { labels: body.data.labels.filter((x) => typeof x === 'string').slice(0, 10) } : {}),
          ...(Array.isArray(body.data?.assignees) ? { assignees: body.data.assignees.filter((x) => typeof x === 'string' && isValidGithubOwner(x)).slice(0, 5) } : {}),
        },
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs,
      });
      if (!createRes.ok) return jsonResponse({ error: createRes.error, code: createRes.code }, createRes.status, request, env, { noStore: true });
      return jsonResponse(
        {
          issue: {
            number: Number(createRes.data?.number ?? 0),
            title: String(createRes.data?.title ?? title),
            state: String(createRes.data?.state ?? 'open'),
            htmlUrl: sanitizeExternalGithubUrl(createRes.data?.html_url),
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    }

    const issueItemMatch = /^issues\/(\d+)$/.exec(subPath);
    if (issueItemMatch && method === 'PATCH') {
      const body = await readJsonBody<{ title?: string; body?: string; state?: 'open' | 'closed'; labels?: string[]; assignees?: string[] }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const patch: Record<string, unknown> = {};
      if (typeof body.data?.title === 'string' && body.data.title.trim()) patch.title = body.data.title.trim().slice(0, 250);
      if (typeof body.data?.body === 'string') patch.body = body.data.body.slice(0, 10_000);
      if (body.data?.state === 'open' || body.data?.state === 'closed') patch.state = body.data.state;
      if (Array.isArray(body.data?.labels)) patch.labels = body.data.labels.filter((x) => typeof x === 'string').slice(0, 10);
      if (Array.isArray(body.data?.assignees)) patch.assignees = body.data.assignees.filter((x) => typeof x === 'string' && isValidGithubOwner(x)).slice(0, 5);
      const patchRes = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/issues/${issueItemMatch[1]}`, {
        method: 'PATCH', body: patch, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!patchRes.ok) return jsonResponse({ error: patchRes.error, code: patchRes.code }, patchRes.status, request, env, { noStore: true });
      return jsonResponse(
        {
          issue: {
            number: Number(patchRes.data?.number ?? issueItemMatch[1]),
            title: String(patchRes.data?.title ?? ''),
            state: String(patchRes.data?.state ?? ''),
            htmlUrl: sanitizeExternalGithubUrl(patchRes.data?.html_url),
          },
        },
        200, request, env, { noStore: true },
      );
    }

    const issueCommentsMatch = /^(issues|pulls)\/(\d+)\/comments$/.exec(subPath);
    if (issueCommentsMatch && method === 'GET') {
      const res = await githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/issues/${issueCommentsMatch[2]}/comments?per_page=50`, {
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const comments = (Array.isArray(res.data) ? res.data : []).map((c) => ({
        id: String(c.id ?? ''),
        body: String(c.body ?? '').slice(0, 4000),
        authorLogin: typeof (c.user as Record<string, unknown> | undefined)?.login === 'string' ? String((c.user as Record<string, unknown>).login) : null,
        authorAvatar: sanitizeExternalGithubUrl((c.user as Record<string, unknown> | undefined)?.avatar_url),
        htmlUrl: sanitizeExternalGithubUrl(c.html_url),
        createdAt: typeof c.created_at === 'string' ? c.created_at : null,
      }));
      return jsonResponse({ comments }, 200, request, env, { noStore: true });
    }

    if (issueCommentsMatch && method === 'POST') {
      const body = await readJsonBody<{ body?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const text = String(body.data?.body ?? '').trim();
      if (!text) return jsonResponse({ error: 'Comment text is required.' }, 400, request, env, { noStore: true });
      const res = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/issues/${issueCommentsMatch[2]}/comments`, {
        method: 'POST', body: { body: text.slice(0, 6000) }, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse({ comment: { id: String(res.data?.id ?? ''), body: String(res.data?.body ?? text), htmlUrl: sanitizeExternalGithubUrl(res.data?.html_url) } }, 201, request, env, { noStore: true });
    }

    // Pull requests: list, detail, create, merge
    if (subPath === 'pulls' && method === 'GET') {
      const state = ['open', 'closed', 'all'].includes(reqUrl.searchParams.get('state') ?? '') ? reqUrl.searchParams.get('state')! : 'open';
      const page = clampInt(reqUrl.searchParams.get('page'), 1, 1, 20);
      const qs = new URLSearchParams({ state, per_page: '30', page: String(page) });
      const res = await cachedGithubGet<Array<Record<string, unknown>>>(
        env, auth.user.id, cred.accessToken, `gh:pulls:${auth.user.id}:${target.owner}/${target.repo}:${qs.toString()}`, `${baseApi}/pulls?${qs.toString()}`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const pulls = (Array.isArray(res.data) ? res.data : []).map((p) => ({
        id: String(p.id ?? ''),
        number: Number(p.number ?? 0),
        title: String(p.title ?? ''),
        state: p.merged_at ? 'merged' : String(p.state ?? 'open'),
        draft: Boolean(p.draft),
        htmlUrl: sanitizeExternalGithubUrl(p.html_url),
        authorLogin: typeof (p.user as Record<string, unknown> | undefined)?.login === 'string' ? String((p.user as Record<string, unknown>).login) : null,
        headRef: String((p.head as Record<string, unknown> | undefined)?.ref ?? ''),
        baseRef: String((p.base as Record<string, unknown> | undefined)?.ref ?? ''),
        mergedAt: typeof p.merged_at === 'string' ? p.merged_at : null,
        updatedAt: typeof p.updated_at === 'string' ? p.updated_at : null,
      }));
      return jsonResponse({ pulls, page, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'pulls' && method === 'POST') {
      const body = await readJsonBody<{ title?: string; body?: string; head?: string; base?: string; draft?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const title = String(body.data?.title ?? '').trim();
      const head = String(body.data?.head ?? '').trim();
      const base = String(body.data?.base ?? '').trim();
      if (!title || !isValidGithubRef(head) || !isValidGithubRef(base)) {
        return jsonResponse({ error: 'Title, head branch, and base branch are required.' }, 400, request, env, { noStore: true });
      }
      const res = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/pulls`, {
        method: 'POST',
        body: { title: title.slice(0, 250), body: String(body.data?.body ?? '').slice(0, 10_000), head, base, draft: Boolean(body.data?.draft) },
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse({ pull: { number: Number(res.data?.number ?? 0), title: String(res.data?.title ?? title), htmlUrl: sanitizeExternalGithubUrl(res.data?.html_url) } }, 201, request, env, { noStore: true });
    }

    const prDetailMatch = /^pulls\/(\d+)$/.exec(subPath);
    if (prDetailMatch && method === 'GET') {
      const num = prDetailMatch[1];
      const [prRes, revRes] = await Promise.all([
        githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/pulls/${num}`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/pulls/${num}/reviews?per_page=30`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
      ]);
      if (!prRes.ok) return jsonResponse({ error: prRes.error, code: prRes.code }, prRes.status, request, env, { noStore: true });
      const p = prRes.data ?? {};
      const headSha = String((p.head as Record<string, unknown> | undefined)?.sha ?? '');
      let checkRuns: Array<{ name: string; status: string; conclusion: string | null; htmlUrl: string | null }> = [];
      if (isValidGithubSha(headSha)) {
        const checksRes = await githubRestRequest<{ check_runs?: Array<Record<string, unknown>> }>(
          cred.accessToken, `${baseApi}/commits/${headSha}/check-runs?per_page=30`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
        );
        if (checksRes.ok && Array.isArray(checksRes.data?.check_runs)) {
          checkRuns = checksRes.data.check_runs.map((c) => ({
            name: String(c.name ?? ''),
            status: String(c.status ?? ''),
            conclusion: typeof c.conclusion === 'string' ? c.conclusion : null,
            htmlUrl: sanitizeExternalGithubUrl(c.html_url),
          }));
        }
      }
      return jsonResponse(
        {
          pull: {
            number: Number(p.number ?? num),
            title: String(p.title ?? ''),
            body: typeof p.body === 'string' ? p.body.slice(0, 6000) : '',
            state: p.merged_at ? 'merged' : String(p.state ?? 'open'),
            mergeable: typeof p.mergeable === 'boolean' ? p.mergeable : null,
            mergeableState: typeof p.mergeable_state === 'string' ? p.mergeable_state : null,
            additions: Number(p.additions ?? 0),
            deletions: Number(p.deletions ?? 0),
            changedFiles: Number(p.changed_files ?? 0),
            headRef: String((p.head as Record<string, unknown> | undefined)?.ref ?? ''),
            baseRef: String((p.base as Record<string, unknown> | undefined)?.ref ?? ''),
            htmlUrl: sanitizeExternalGithubUrl(p.html_url),
            mergedAt: typeof p.merged_at === 'string' ? p.merged_at : null,
          },
          reviews: revRes.ok && Array.isArray(revRes.data)
            ? revRes.data.map((r) => ({
                id: String(r.id ?? ''),
                state: String(r.state ?? ''),
                body: typeof r.body === 'string' ? r.body.slice(0, 1000) : '',
                authorLogin: typeof (r.user as Record<string, unknown> | undefined)?.login === 'string' ? String((r.user as Record<string, unknown>).login) : null,
                submittedAt: typeof r.submitted_at === 'string' ? r.submitted_at : null,
              }))
            : [],
          checks: checkRuns,
        },
        200, request, env, { noStore: true },
      );
    }

    const prMergeMatch = /^pulls\/(\d+)\/merge$/.exec(subPath);
    if (prMergeMatch && method === 'POST') {
      const body = await readJsonBody<{ mergeMethod?: 'merge' | 'squash' | 'rebase'; commitTitle?: string; confirmed?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      if (body.data?.confirmed !== true) {
        return jsonResponse({ error: 'Explicit confirmation is required before merging a pull request.' }, 400, request, env, { noStore: true });
      }
      const mergeMethod = body.data.mergeMethod === 'squash' || body.data.mergeMethod === 'rebase' ? body.data.mergeMethod : 'merge';
      const res = await githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/pulls/${prMergeMatch[1]}/merge`, {
        method: 'PUT',
        body: { merge_method: mergeMethod, ...(body.data.commitTitle ? { commit_title: body.data.commitTitle.slice(0, 200) } : {}) },
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse({ merged: Boolean(res.data?.merged ?? true), sha: String(res.data?.sha ?? ''), message: String(res.data?.message ?? 'Pull request merged.') }, 200, request, env, { noStore: true });
    }

    // Actions: workflows, runs, jobs, artifacts, dispatch, rerun
    if (subPath === 'actions/workflows' && method === 'GET') {
      const res = await cachedGithubGet<{ workflows?: Array<Record<string, unknown>> }>(
        env, auth.user.id, cred.accessToken, `gh:workflows:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/actions/workflows?per_page=30`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const workflows = (Array.isArray(res.data?.workflows) ? res.data.workflows : []).map((w) => ({
        id: String(w.id ?? ''),
        name: String(w.name ?? ''),
        path: String(w.path ?? ''),
        state: String(w.state ?? ''),
        htmlUrl: sanitizeExternalGithubUrl(w.html_url),
      }));
      return jsonResponse({ workflows, cached: res.cached }, 200, request, env, { noStore: true });
    }

    if (subPath === 'actions/runs' && method === 'GET') {
      const res = await cachedGithubGet<{ workflow_runs?: Array<Record<string, unknown>> }>(
        env, auth.user.id, cred.accessToken, `gh:runs:${auth.user.id}:${target.owner}/${target.repo}`, `${baseApi}/actions/runs?per_page=20`,
        { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
      );
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const runs = (Array.isArray(res.data?.workflow_runs) ? res.data.workflow_runs : []).map((r) => ({
        id: String(r.id ?? ''),
        name: String(r.name ?? ''),
        displayTitle: String(r.display_title ?? r.name ?? ''),
        status: String(r.status ?? ''),
        conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
        event: String(r.event ?? ''),
        headBranch: String(r.head_branch ?? ''),
        runNumber: Number(r.run_number ?? 0),
        htmlUrl: sanitizeExternalGithubUrl(r.html_url),
        createdAt: typeof r.created_at === 'string' ? r.created_at : null,
        updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
      }));
      return jsonResponse({ runs, cached: res.cached }, 200, request, env, { noStore: true });
    }

    const runJobsMatch = /^actions\/runs\/(\d+)\/jobs$/.exec(subPath);
    if (runJobsMatch && method === 'GET') {
      const res = await githubRestRequest<{ jobs?: Array<Record<string, unknown>> }>(cred.accessToken, `${baseApi}/actions/runs/${runJobsMatch[1]}/jobs?per_page=30`, {
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const jobs = (Array.isArray(res.data?.jobs) ? res.data.jobs : []).map((j) => ({
        id: String(j.id ?? ''),
        name: String(j.name ?? ''),
        status: String(j.status ?? ''),
        conclusion: typeof j.conclusion === 'string' ? j.conclusion : null,
        htmlUrl: sanitizeExternalGithubUrl(j.html_url),
      }));
      return jsonResponse({ jobs }, 200, request, env, { noStore: true });
    }

    const runArtifactsMatch = /^actions\/runs\/(\d+)\/artifacts$/.exec(subPath);
    if (runArtifactsMatch && method === 'GET') {
      const res = await githubRestRequest<{ artifacts?: Array<Record<string, unknown>> }>(cred.accessToken, `${baseApi}/actions/runs/${runArtifactsMatch[1]}/artifacts?per_page=20`, {
        fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      const artifacts = (Array.isArray(res.data?.artifacts) ? res.data.artifacts : []).map((a) => ({
        id: String(a.id ?? ''),
        name: String(a.name ?? ''),
        sizeInBytes: Number(a.size_in_bytes ?? 0),
        expired: Boolean(a.expired),
        createdAt: typeof a.created_at === 'string' ? a.created_at : null,
      }));
      return jsonResponse({ artifacts }, 200, request, env, { noStore: true });
    }

    const dispatchMatch = /^actions\/workflows\/(\d+)\/dispatch$/.exec(subPath);
    if (dispatchMatch && method === 'POST') {
      const body = await readJsonBody<{ ref?: string; confirmed?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      if (body.data?.confirmed !== true) {
        return jsonResponse({ error: 'Explicit confirmation is required before dispatching a workflow.' }, 400, request, env, { noStore: true });
      }
      const ref = String(body.data.ref ?? '').trim();
      if (!isValidGithubRef(ref)) return jsonResponse({ error: 'Valid branch/tag ref is required.' }, 400, request, env, { noStore: true });
      const res = await githubRestRequest(cred.accessToken, `${baseApi}/actions/workflows/${dispatchMatch[1]}/dispatches`, {
        method: 'POST', body: { ref }, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse({ ok: true, dispatched: true, ref }, 202, request, env, { noStore: true });
    }

    const rerunMatch = /^actions\/runs\/(\d+)\/rerun$/.exec(subPath);
    if (rerunMatch && method === 'POST') {
      const body = await readJsonBody<{ confirmed?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      if (body.data?.confirmed !== true) {
        return jsonResponse({ error: 'Explicit confirmation is required before rerunning a workflow.' }, 400, request, env, { noStore: true });
      }
      const res = await githubRestRequest(cred.accessToken, `${baseApi}/actions/runs/${rerunMatch[1]}/rerun`, {
        method: 'POST', body: {}, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
      });
      if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
      return jsonResponse({ ok: true, rerunRequested: true }, 202, request, env, { noStore: true });
    }

    // Security insights (branch protection + Dependabot + code/secret scanning metadata ONLY; never secret values)
    if (subPath === 'security' && method === 'GET') {
      const defaultBranch = reqUrl.searchParams.get('branch')?.trim() || 'main';
      const safeBranch = isValidGithubRef(defaultBranch) ? defaultBranch : 'main';
      const [protRes, depRes, codeRes, secRes] = await Promise.all([
        githubRestRequest<Record<string, unknown>>(cred.accessToken, `${baseApi}/branches/${encodeURIComponent(safeBranch)}/protection`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/dependabot/alerts?state=open&per_page=20`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/code-scanning/alerts?state=open&per_page=20`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/secret-scanning/alerts?state=open&per_page=20`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
      ]);

      return jsonResponse(
        {
          branchProtection: protRes.ok
            ? { available: true, enabled: true, branch: safeBranch, requiredReviews: Boolean(protRes.data?.required_pull_request_reviews), requiredChecks: Boolean(protRes.data?.required_status_checks) }
            : { available: false, enabled: false, branch: safeBranch, reason: protRes.error },
          dependabot: depRes.ok
            ? {
                available: true,
                openCount: Array.isArray(depRes.data) ? depRes.data.length : 0,
                alerts: (Array.isArray(depRes.data) ? depRes.data : []).slice(0, 10).map((a) => ({
                  number: Number(a.number ?? 0),
                  severity: String(((a.security_advisory as Record<string, unknown> | undefined)?.severity) ?? 'unknown'),
                  summary: String(((a.security_advisory as Record<string, unknown> | undefined)?.summary) ?? '').slice(0, 200),
                  packageName: String(((a.dependency as Record<string, unknown> | undefined)?.package as Record<string, unknown> | undefined)?.name ?? ''),
                  htmlUrl: sanitizeExternalGithubUrl(a.html_url),
                })),
              }
            : { available: false, openCount: 0, alerts: [], reason: depRes.error },
          codeScanning: codeRes.ok
            ? {
                available: true,
                openCount: Array.isArray(codeRes.data) ? codeRes.data.length : 0,
                alerts: (Array.isArray(codeRes.data) ? codeRes.data : []).slice(0, 10).map((a) => ({
                  number: Number(a.number ?? 0),
                  severity: String(((a.rule as Record<string, unknown> | undefined)?.severity) ?? 'unknown'),
                  description: String(((a.rule as Record<string, unknown> | undefined)?.description) ?? '').slice(0, 200),
                  htmlUrl: sanitizeExternalGithubUrl(a.html_url),
                })),
              }
            : { available: false, openCount: 0, alerts: [], reason: codeRes.error },
          secretScanning: secRes.ok
            ? {
                available: true,
                openCount: Array.isArray(secRes.data) ? secRes.data.length : 0,
                alerts: (Array.isArray(secRes.data) ? secRes.data : []).slice(0, 10).map((a) => ({
                  number: Number(a.number ?? 0),
                  secretType: String(a.secret_type_display_name ?? a.secret_type ?? 'Secret detected'),
                  state: String(a.state ?? 'open'),
                  htmlUrl: sanitizeExternalGithubUrl(a.html_url),
                })),
              }
            : { available: false, openCount: 0, alerts: [], reason: secRes.error },
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }
  }

  // -------------------------------------------------------------------------
  // C/D. Organizations, Teams, Packages, Notifications, Activity, Projects v2, Analytics
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/organizations' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    const granted = parseGrantedScopes(cred.scopes);
    const apiPath = granted.has('read:org') ? '/user/orgs?per_page=50' : `/users/${encodeURIComponent(cred.login)}/orgs?per_page=50`;
    const res = await cachedGithubGet<Array<Record<string, unknown>>>(env, auth.user.id, cred.accessToken, `gh:orgs:${auth.user.id}:${apiPath}`, apiPath, {
      ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs,
    });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
    return jsonResponse(
      {
        organizations: (Array.isArray(res.data) ? res.data : []).map((o) => ({
          id: String(o.id ?? ''),
          login: String(o.login ?? ''),
          description: typeof o.description === 'string' ? o.description : null,
          avatarUrl: sanitizeExternalGithubUrl(o.avatar_url),
          url: `https://github.com/${encodeURIComponent(String(o.login ?? ''))}`,
        })),
        fullOrgScopeGranted: granted.has('read:org'),
      },
      200, request, env, { noStore: true },
    );
  }

  const orgSubMatch = /^\/api\/github\/organizations\/([^/]+)\/(teams|repos)$/.exec(pathname);
  if (orgSubMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const org = decodeURIComponent(orgSubMatch[1]).trim();
    if (!isValidGithubOwner(org)) return jsonResponse({ error: 'Invalid organization login.' }, 400, request, env, { noStore: true });
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    const kind = orgSubMatch[2];
    const apiPath = `/orgs/${encodeURIComponent(org)}/${kind}?per_page=50`;
    const res = await cachedGithubGet<Array<Record<string, unknown>>>(env, auth.user.id, cred.accessToken, `gh:org:${kind}:${auth.user.id}:${org}`, apiPath, {
      ttlMs: LONG_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs,
    });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
    if (kind === 'teams') {
      return jsonResponse(
        { teams: (Array.isArray(res.data) ? res.data : []).map((t) => ({ id: String(t.id ?? ''), name: String(t.name ?? ''), slug: String(t.slug ?? ''), privacy: String(t.privacy ?? ''), description: typeof t.description === 'string' ? t.description : null })) },
        200, request, env, { noStore: true },
      );
    }
    return jsonResponse(
      { repositories: (Array.isArray(res.data) ? res.data : []).map((r) => normalizeGithubRepo(r as RawGithubRepo)).filter((x): x is NormalizedGithubRepo => Boolean(x)) },
      200, request, env, { noStore: true },
    );
  }

  if (pathname === '/api/github/packages' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    const packageType = ['npm', 'maven', 'rubygems', 'docker', 'nuget', 'container'].includes(reqUrl.searchParams.get('type') ?? '')
      ? reqUrl.searchParams.get('type')!
      : 'npm';
    const res = await githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `/user/packages?package_type=${encodeURIComponent(packageType)}&per_page=30`, {
      fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
    });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code, packages: [] }, res.status, request, env, { noStore: true });
    return jsonResponse(
      {
        packages: (Array.isArray(res.data) ? res.data : []).map((p) => ({
          id: String(p.id ?? ''),
          name: String(p.name ?? ''),
          packageType: String(p.package_type ?? packageType),
          visibility: String(p.visibility ?? 'unknown'),
          htmlUrl: sanitizeExternalGithubUrl(p.html_url),
        })),
      },
      200, request, env, { noStore: true },
    );
  }

  if (pathname === '/api/github/activity' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    const res = await cachedGithubGet<Array<Record<string, unknown>>>(
      env, auth.user.id, cred.accessToken, `gh:events:${auth.user.id}:${cred.login}`, `/users/${encodeURIComponent(cred.login)}/events?per_page=30`,
      { ttlMs: DEFAULT_CACHE_TTL_MS, forceRefresh, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, nowMs },
    );
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code, events: [] }, res.status, request, env, { noStore: true });
    const events = (Array.isArray(res.data) ? res.data : []).map((e) => {
      const repoName = String((e.repo as Record<string, unknown> | undefined)?.name ?? '');
      const payload = (e.payload as Record<string, unknown> | undefined) ?? {};
      const type = String(e.type ?? 'Event');
      let summary = `${type.replace(/Event$/, '')} on ${repoName}`;
      if (type === 'PushEvent' && Array.isArray(payload.commits)) {
        summary = `Pushed ${payload.commits.length} commit${payload.commits.length === 1 ? '' : 's'} to ${repoName}`;
      } else if (type === 'PullRequestEvent' && payload.pull_request) {
        const pr = payload.pull_request as Record<string, unknown>;
        summary = `${String(payload.action ?? 'updated')} PR #${String(pr.number ?? '')}: ${String(pr.title ?? '')}`;
      } else if (type === 'IssuesEvent' && payload.issue) {
        const iss = payload.issue as Record<string, unknown>;
        summary = `${String(payload.action ?? 'updated')} issue #${String(iss.number ?? '')}: ${String(iss.title ?? '')}`;
      } else if (type === 'ReleaseEvent' && payload.release) {
        const rel = payload.release as Record<string, unknown>;
        summary = `${String(payload.action ?? 'published')} release ${String(rel.tag_name ?? '')}`;
      }
      return {
        id: String(e.id ?? ''),
        type,
        repo: repoName,
        summary,
        url: repoName ? `https://github.com/${repoName}` : null,
        createdAt: typeof e.created_at === 'string' ? e.created_at : null,
      };
    });
    return jsonResponse({ events, cached: res.cached }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/notifications' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    if (!parseGrantedScopes(cred.scopes).has('notifications')) {
      return jsonResponse(
        {
          available: false,
          notifications: [],
          error: 'Syncing GitHub notifications requires the notifications scope. Reauthorize with Full repositories in Settings.',
          code: 'scope_missing',
        },
        403, request, env, { noStore: true },
      );
    }
    const res = await githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, '/notifications?per_page=30', {
      fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
    });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code, notifications: [] }, res.status, request, env, { noStore: true });
    const notifications = (Array.isArray(res.data) ? res.data : []).map((n) => ({
      id: String(n.id ?? ''),
      reason: String(n.reason ?? ''),
      unread: Boolean(n.unread),
      title: String((n.subject as Record<string, unknown> | undefined)?.title ?? ''),
      subjectType: String((n.subject as Record<string, unknown> | undefined)?.type ?? ''),
      repoFullName: String((n.repository as Record<string, unknown> | undefined)?.full_name ?? ''),
      repoUrl: sanitizeExternalGithubUrl((n.repository as Record<string, unknown> | undefined)?.html_url),
      updatedAt: typeof n.updated_at === 'string' ? n.updated_at : null,
    }));
    return jsonResponse({ available: true, notifications }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/notifications/sync' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    if (!parseGrantedScopes(cred.scopes).has('notifications')) {
      return jsonResponse(
        { error: 'GitHub notifications sync requires the notifications scope. Reauthorize in Settings.', code: 'scope_missing' },
        403, request, env, { noStore: true },
      );
    }
    const res = await githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, '/notifications?per_page=20', {
      fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs,
    });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
    let imported = 0;
    for (const n of (Array.isArray(res.data) ? res.data : []).slice(0, 20)) {
      const repoName = String((n.repository as Record<string, unknown> | undefined)?.full_name ?? 'GitHub');
      const title = String((n.subject as Record<string, unknown> | undefined)?.title ?? 'Update');
      const content = `[GitHub · ${repoName}] ${title}`;
      const existing = await env.DB.prepare('SELECT id FROM notifications WHERE user_id = ? AND content = ? LIMIT 1')
        .bind(auth.user.id, content)
        .first<{ id: string }>();
      if (existing) continue;
      await env.DB.prepare(
        `INSERT INTO notifications (id, user_id, type, content, link_path, read_at, created_at)
         VALUES (?, ?, 'system', ?, '/repositories?tab=activity', NULL, ?)`,
      )
        .bind(`ntf-${crypto.randomUUID()}`, auth.user.id, content.slice(0, 280), nowIso)
        .run();
      imported += 1;
    }
    return jsonResponse({ ok: true, imported }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/github-projects' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const cred = await loadUserGithubCred(env, auth.user.id);
    if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });
    if (!parseGrantedScopes(cred.scopes).has('read:project')) {
      return jsonResponse(
        {
          available: false,
          projects: [],
          error: 'GitHub Projects v2 requires the read:project scope. Reauthorize with Organizations, Projects & Security in Settings.',
          code: 'scope_missing',
        },
        403, request, env, { noStore: true },
      );
    }
    const query = `query {
      viewer {
        projectsV2(first: 20) {
          nodes {
            id
            number
            title
            shortDescription
            url
            closed
            updatedAt
            items { totalCount }
            fields(first: 10) {
              nodes {
                ... on ProjectV2FieldCommon { name dataType }
              }
            }
          }
        }
      }
    }`;
    const res = await githubGraphqlRequest<{
      viewer?: { projectsV2?: { nodes?: Array<Record<string, unknown>> } };
    }>(cred.accessToken, query, {}, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs });
    if (!res.ok) return jsonResponse({ error: res.error, code: res.code, projects: [] }, res.status, request, env, { noStore: true });
    const projects = (res.data?.viewer?.projectsV2?.nodes ?? [])
      .filter((n): n is Record<string, unknown> => Boolean(n))
      .map((n) => ({
        id: String(n.id ?? ''),
        number: Number(n.number ?? 0),
        title: String(n.title ?? ''),
        description: typeof n.shortDescription === 'string' ? n.shortDescription : null,
        url: sanitizeExternalGithubUrl(n.url),
        closed: Boolean(n.closed),
        itemCount: Number((n.items as Record<string, unknown> | undefined)?.totalCount ?? 0),
        updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : null,
        fields: Array.isArray((n.fields as Record<string, unknown> | undefined)?.nodes)
          ? ((n.fields as { nodes: Array<Record<string, unknown>> }).nodes).map((f) => String(f.name ?? '')).filter(Boolean)
          : [],
      }));
    return jsonResponse({ available: true, projects }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/analytics' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const [cachedRepos, linkedProjects, taskLinks, syncLogs, userProjects] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS c, SUM(stargazers_count) AS stars, SUM(forks_count) AS forks FROM github_repo_cache WHERE user_id = ?').bind(auth.user.id).first<{ c: number; stars: number | null; forks: number | null }>(),
        env.DB.prepare(
          `SELECT COUNT(*) AS c FROM github_project_links gpl JOIN projects p ON p.id = gpl.project_id WHERE p.owner_id = ? OR gpl.linked_by_user_id = ?`,
        ).bind(auth.user.id, auth.user.id).first<{ c: number }>(),
        env.DB.prepare(
          `SELECT COUNT(*) AS c FROM github_task_links gtl JOIN projects p ON p.id = gtl.project_id WHERE p.owner_id = ? OR gtl.created_by_user_id = ?`,
        ).bind(auth.user.id, auth.user.id).first<{ c: number }>(),
        env.DB.prepare('SELECT status, created_at FROM github_sync_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').bind(auth.user.id).all<{ status: string; created_at: string }>(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner_id = ?').bind(auth.user.id).first<{ c: number }>(),
      ]);
      const totalOwnedProjects = Number(userProjects?.c ?? 0);
      const linkedCount = Number(linkedProjects?.c ?? 0);
      return jsonResponse(
        {
          cachedRepositories: Number(cachedRepos?.c ?? 0),
          totalStars: Number(cachedRepos?.stars ?? 0),
          totalForks: Number(cachedRepos?.forks ?? 0),
          linkedProjects: linkedCount,
          unlinkedOwnedProjects: Math.max(0, totalOwnedProjects - linkedCount),
          linkedTaskItems: Number(taskLinks?.c ?? 0),
          recentSyncs: syncLogs.results.map((r) => ({ status: r.status, createdAt: r.created_at })),
        },
        200, request, env, { noStore: true },
      );
    } catch (err) {
      if (isMissingTableError(err)) return migrationPending(request, env);
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // E. Project <-> GitHub Development Hub Routes (/api/projects/:slug/github*)
  // -------------------------------------------------------------------------
  const projGhMatch = /^\/api\/projects\/([^/]+)\/github(?:\/(.*))?$/.exec(pathname);
  if (projGhMatch) {
    const slug = decodeURIComponent(projGhMatch[1]);
    const subPath = (projGhMatch[2] ?? '').replace(/\/+$/, '');
    const project = await findProjectBySlug(env.DB, slug);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });

    // GET /api/projects/:slug/github — full Development Hub summary
    if (!subPath && method === 'GET') {
      try {
        const [linkRow, itemsRes, taskLinksRes, syncLogsRes] = await Promise.all([
          env.DB.prepare('SELECT * FROM github_project_links WHERE project_id = ?').bind(project.id).first<Record<string, unknown>>(),
          env.DB.prepare('SELECT * FROM github_links WHERE project_id = ? ORDER BY synced_at DESC LIMIT 40').bind(project.id).all<Record<string, unknown>>(),
          env.DB.prepare(
            `SELECT gtl.*, pt.title AS task_title, pt.status AS task_status
             FROM github_task_links gtl
             JOIN project_tasks pt ON pt.id = gtl.task_id
             WHERE gtl.project_id = ?
             ORDER BY gtl.created_at DESC`,
          ).bind(project.id).all<Record<string, unknown>>(),
          env.DB.prepare('SELECT * FROM github_sync_logs WHERE project_id = ? ORDER BY created_at DESC LIMIT 10').bind(project.id).all<Record<string, unknown>>(),
        ]);

        // Fallback to legacy 0007 github_repositories row if 0020 row does not exist yet
        let linkedRepo = linkRow ? mapGithubProjectLinkRow(linkRow) : null;
        if (!linkedRepo) {
          const legacyRow = await env.DB.prepare('SELECT * FROM github_repositories WHERE project_id = ?').bind(project.id).first<Record<string, unknown>>();
          if (legacyRow) {
            linkedRepo = {
              projectId: String(legacyRow.project_id),
              githubRepoId: '',
              fullName: `${String(legacyRow.owner)}/${String(legacyRow.repo_name)}`,
              owner: String(legacyRow.owner),
              repo: String(legacyRow.repo_name),
              repoUrl: String(legacyRow.repo_url),
              description: null,
              homepageUrl: null,
              defaultBranch: String(legacyRow.default_branch ?? 'main'),
              primaryLanguage: null,
              languages: {},
              topics: [],
              licenseSpdx: null,
              visibility: normalizeVisibility(legacyRow.visibility),
              isPrivate: legacyRow.visibility === 'private',
              isArchived: false,
              stargazersCount: 0,
              forksCount: 0,
              openIssuesCount: 0,
              githubUpdatedAt: null,
              githubPushedAt: null,
              syncStatus: String(legacyRow.sync_status ?? 'linked'),
              syncError: null,
              lastSyncedAt: (legacyRow.last_synced_at as string | null) ?? null,
              automationConfig: DEFAULT_AUTOMATION_CONFIG,
              linkedGithubProject: null,
              linkedAt: String(legacyRow.created_at ?? legacyRow.updated_at),
              updatedAt: String(legacyRow.updated_at),
            };
          }
        }

        return jsonResponse(
          {
            projectId: project.id,
            projectSlug: project.slug,
            linkedRepo,
            recentItems: itemsRes.results.map((r) => ({
              id: String(r.id),
              itemType: String(r.item_type),
              externalId: String(r.external_id),
              title: String(r.title),
              url: String(r.url),
              authorUsername: (r.author_username as string | null) ?? null,
              state: String(r.state),
              syncedAt: String(r.synced_at),
            })),
            taskLinks: taskLinksRes.results.map((r) => ({
              id: String(r.id),
              taskId: String(r.task_id),
              taskTitle: String(r.task_title),
              taskStatus: String(r.task_status),
              itemType: String(r.item_type),
              externalId: String(r.external_id),
              itemNumber: r.item_number !== null && r.item_number !== undefined ? Number(r.item_number) : null,
              title: String(r.title),
              url: String(r.url),
              state: String(r.state),
              authorUsername: (r.author_username as string | null) ?? null,
              syncedAt: String(r.synced_at),
            })),
            syncLogs: syncLogsRes.results.map((r) => ({
              id: String(r.id),
              scope: String(r.scope),
              status: String(r.status),
              itemsSynced: Number(r.items_synced ?? 0),
              errorCode: (r.error_code as string | null) ?? null,
              errorMessage: (r.error_message as string | null) ?? null,
              rateLimitRemaining: r.rate_limit_remaining !== null && r.rate_limit_remaining !== undefined ? Number(r.rate_limit_remaining) : null,
              createdAt: String(r.created_at),
            })),
          },
          200, request, env, { noStore: true },
        );
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }

    // POST / DELETE /api/projects/:slug/github/link (maintainer/owner only)
    if (subPath === 'link' && (method === 'POST' || method === 'DELETE')) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!isMaintainer(role)) {
        return jsonResponse({ error: 'Only project owners and maintainers can manage repository links.' }, 403, request, env, { noStore: true });
      }

      if (method === 'DELETE') {
        try {
          await env.DB.batch([
            env.DB.prepare('DELETE FROM github_project_links WHERE project_id = ?').bind(project.id),
            env.DB.prepare('DELETE FROM github_repositories WHERE project_id = ?').bind(project.id),
          ]);
        } catch (err) {
          if (!isMissingTableError(err)) throw err;
        }
        return jsonResponse({ ok: true, unlinked: true }, 200, request, env, { noStore: true });
      }

      const body = await readJsonBody<{ repoUrl?: string; owner?: string; repo?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      let owner = String(body.data?.owner ?? '').trim();
      let repoName = String(body.data?.repo ?? '').trim();
      if ((!owner || !repoName) && body.data?.repoUrl) {
        const parsed = parseGithubRepoUrl(String(body.data.repoUrl));
        if (parsed) {
          owner = parsed.owner;
          repoName = parsed.repo;
        }
      }
      if (!isValidGithubOwner(owner) || !isValidGithubRepoName(repoName)) {
        return jsonResponse({ error: 'Enter a valid https://github.com/owner/repository URL.' }, 400, request, env, { noStore: true });
      }

      const cred = await loadUserGithubCred(env, auth.user.id);
      let normalizedRepo: NormalizedGithubRepo | null = null;
      let languages: Record<string, number> = {};
      if (cred.ok) {
        const repoRes = await githubRestRequest<RawGithubRepo>(
          cred.accessToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`,
          { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
        );
        if (!repoRes.ok) {
          return jsonResponse({ error: repoRes.error, code: repoRes.code }, repoRes.status, request, env, { noStore: true });
        }
        normalizedRepo = repoRes.data ? normalizeGithubRepo(repoRes.data) : null;
        if (normalizedRepo) {
          const langRes = await githubRestRequest<Record<string, number>>(
            cred.accessToken,
            `/repos/${encodeURIComponent(normalizedRepo.owner)}/${encodeURIComponent(normalizedRepo.name)}/languages`,
            { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
          );
          if (langRes.ok && langRes.data) languages = langRes.data;
        }
      }

      try {
        if (normalizedRepo) {
          const conflict = await env.DB.prepare(
            `SELECT gpl.project_id, p.name, p.slug FROM github_project_links gpl JOIN projects p ON p.id = gpl.project_id WHERE gpl.github_repo_id = ? AND gpl.project_id != ?`,
          )
            .bind(normalizedRepo.githubRepoId, project.id)
            .first<{ project_id: string; name: string; slug: string }>();
          if (conflict) {
            return jsonResponse(
              { error: `This GitHub repository is already linked to "${conflict.name}".`, existingProject: conflict },
              409, request, env, { noStore: true },
            );
          }
          await saveProjectRepoLink(env.DB, project.id, auth.user.id, normalizedRepo, languages, nowIso, 'synced');
          await writeSyncLog(env.DB, {
            projectId: project.id, userId: auth.user.id, scope: 'link_repo', status: 'ok', itemsSynced: 1, nowIso,
          });
          return jsonResponse(
            {
              linkedRepo: {
                projectId: project.id,
                githubRepoId: normalizedRepo.githubRepoId,
                fullName: normalizedRepo.fullName,
                owner: normalizedRepo.owner,
                repo: normalizedRepo.name,
                repoUrl: normalizedRepo.htmlUrl,
                defaultBranch: normalizedRepo.defaultBranch,
                primaryLanguage: normalizedRepo.primaryLanguage,
                visibility: normalizedRepo.visibility,
                syncStatus: 'synced',
                lastSyncedAt: nowIso,
              },
              note: `Linked and synced ${normalizedRepo.fullName} from GitHub.`,
            },
            201, request, env, { noStore: true },
          );
        }

        // Honest URL-only fallback if user has not connected GitHub OAuth yet
        const canonicalUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
        await env.DB.prepare(
          `INSERT INTO github_repositories (id, project_id, owner, repo_name, repo_url, sync_status, linked_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'unconfigured', ?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET owner = excluded.owner, repo_name = excluded.repo_name, repo_url = excluded.repo_url, sync_status = 'unconfigured', linked_by_user_id = excluded.linked_by_user_id, updated_at = excluded.updated_at`,
        )
          .bind(`ghr-${crypto.randomUUID()}`, project.id, owner, repoName, canonicalUrl, auth.user.id, nowIso, nowIso)
          .run();
        return jsonResponse(
          {
            linkedRepo: { projectId: project.id, owner, repo: repoName, repoUrl: canonicalUrl, syncStatus: 'unconfigured', linkedAt: nowIso },
            note: 'Repository URL saved. Connect GitHub in Settings to enable live metadata sync.',
          },
          201, request, env, { noStore: true },
        );
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }

    // POST /api/projects/:slug/github/sync — on-demand full sync (metadata + commits + issues + PRs + releases)
    if (subPath === 'sync' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!isMaintainer(role)) {
        return jsonResponse({ error: 'Only project owners and maintainers can synchronize GitHub data.' }, 403, request, env, { noStore: true });
      }
      const cred = await loadUserGithubCred(env, auth.user.id);
      if (!cred.ok) return jsonResponse({ error: cred.error, code: cred.code }, cred.status, request, env, { noStore: true });

      const startedAt = Date.now();
      let linkRow: Record<string, unknown> | null = null;
      try {
        linkRow = await env.DB.prepare('SELECT * FROM github_project_links WHERE project_id = ?').bind(project.id).first<Record<string, unknown>>();
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
      if (!linkRow) {
        const legacyRow = await env.DB.prepare('SELECT owner, repo_name FROM github_repositories WHERE project_id = ?').bind(project.id).first<{ owner: string; repo_name: string }>();
        if (!legacyRow) return jsonResponse({ error: 'No GitHub repository is linked to this project yet.' }, 400, request, env, { noStore: true });
        linkRow = { owner: legacyRow.owner, repo_name: legacyRow.repo_name };
      }

      const owner = String(linkRow.owner);
      const repoName = String(linkRow.repo_name);
      const baseApi = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;

      const repoRes = await githubRestRequest<RawGithubRepo>(cred.accessToken, baseApi, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs });
      if (!repoRes.ok || !repoRes.data) {
        const errStatus = !repoRes.ok && repoRes.code === 'not_found' ? 'deleted' : !repoRes.ok && (repoRes.code === 'permission_denied' || repoRes.code === 'revoked_or_expired') ? 'access_lost' : 'error';
        const errMsg = repoRes.ok ? 'Empty response from GitHub.' : repoRes.error;
        await env.DB.prepare('UPDATE github_project_links SET sync_status = ?, sync_error = ?, updated_at = ? WHERE project_id = ?')
          .bind(errStatus, errMsg, nowIso, project.id)
          .run()
          .catch(() => {});
        await writeSyncLog(env.DB, {
          projectId: project.id, userId: auth.user.id, scope: 'full_sync',
          status: !repoRes.ok && repoRes.code === 'rate_limited' ? 'rate_limited' : !repoRes.ok && repoRes.code === 'not_found' ? 'not_found' : !repoRes.ok && repoRes.code === 'permission_denied' ? 'permission_denied' : 'error',
          errorCode: repoRes.ok ? 'empty' : repoRes.code,
          errorMessage: errMsg,
          rateLimitRemaining: repoRes.ok ? repoRes.rateLimitRemaining : repoRes.rateLimitRemaining,
          durationMs: Date.now() - startedAt,
          nowIso,
        });
        return jsonResponse({ error: errMsg, syncStatus: errStatus }, repoRes.ok ? 502 : repoRes.status, request, env, { noStore: true });
      }

      const normalized = normalizeGithubRepo(repoRes.data);
      if (!normalized) return jsonResponse({ error: 'Invalid repository metadata returned by GitHub.' }, 502, request, env, { noStore: true });

      const [langRes, commitsRes, issuesRes, pullsRes, releasesRes] = await Promise.all([
        githubRestRequest<Record<string, number>>(cred.accessToken, `${baseApi}/languages`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/commits?per_page=${MAX_SYNC_ITEMS}`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/issues?state=all&per_page=${MAX_SYNC_ITEMS}`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/pulls?state=all&per_page=${MAX_SYNC_ITEMS}`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
        githubRestRequest<Array<Record<string, unknown>>>(cred.accessToken, `${baseApi}/releases?per_page=10`, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }),
      ]);

      const languages = langRes.ok && langRes.data ? langRes.data : {};
      await saveProjectRepoLink(env.DB, project.id, auth.user.id, normalized, languages, nowIso, 'synced');

      const stmts = [];
      let itemsSynced = 0;

      if (commitsRes.ok && Array.isArray(commitsRes.data)) {
        for (const c of commitsRes.data.slice(0, MAX_SYNC_ITEMS)) {
          const sha = String(c.sha ?? '');
          const url = sanitizeExternalGithubUrl(c.html_url);
          if (!sha || !url) continue;
          const msg = String((c.commit as Record<string, unknown> | undefined)?.message ?? 'Commit').split('\n')[0].slice(0, 240);
          const author = typeof (c.author as Record<string, unknown> | undefined)?.login === 'string' ? String((c.author as Record<string, unknown>).login) : null;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO github_links (id, project_id, item_type, external_id, title, url, author_username, state, metadata_json, synced_at)
               VALUES (?, ?, 'commit', ?, ?, ?, ?, 'pushed', '{}', ?)
               ON CONFLICT(project_id, item_type, external_id) DO UPDATE SET title = excluded.title, url = excluded.url, author_username = excluded.author_username, synced_at = excluded.synced_at`,
            ).bind(`ghl-${crypto.randomUUID()}`, project.id, sha, msg, url, author, nowIso),
          );
          itemsSynced += 1;
        }
      }

      if (issuesRes.ok && Array.isArray(issuesRes.data)) {
        for (const i of issuesRes.data.slice(0, MAX_SYNC_ITEMS)) {
          if (i.pull_request) continue;
          const num = String(i.number ?? '');
          const url = sanitizeExternalGithubUrl(i.html_url);
          if (!num || !url) continue;
          const author = typeof (i.user as Record<string, unknown> | undefined)?.login === 'string' ? String((i.user as Record<string, unknown>).login) : null;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO github_links (id, project_id, item_type, external_id, title, url, author_username, state, metadata_json, synced_at)
               VALUES (?, ?, 'issue', ?, ?, ?, ?, ?, '{}', ?)
               ON CONFLICT(project_id, item_type, external_id) DO UPDATE SET title = excluded.title, url = excluded.url, state = excluded.state, synced_at = excluded.synced_at`,
            ).bind(`ghl-${crypto.randomUUID()}`, project.id, num, `#${num} ${String(i.title ?? '')}`.slice(0, 240), url, author, String(i.state ?? 'open'), nowIso),
          );
          itemsSynced += 1;
        }
      }

      if (pullsRes.ok && Array.isArray(pullsRes.data)) {
        for (const p of pullsRes.data.slice(0, MAX_SYNC_ITEMS)) {
          const num = String(p.number ?? '');
          const url = sanitizeExternalGithubUrl(p.html_url);
          if (!num || !url) continue;
          const author = typeof (p.user as Record<string, unknown> | undefined)?.login === 'string' ? String((p.user as Record<string, unknown>).login) : null;
          const state = p.merged_at ? 'merged' : String(p.state ?? 'open');
          stmts.push(
            env.DB.prepare(
              `INSERT INTO github_links (id, project_id, item_type, external_id, title, url, author_username, state, metadata_json, synced_at)
               VALUES (?, ?, 'pull_request', ?, ?, ?, ?, ?, '{}', ?)
               ON CONFLICT(project_id, item_type, external_id) DO UPDATE SET title = excluded.title, url = excluded.url, state = excluded.state, synced_at = excluded.synced_at`,
            ).bind(`ghl-${crypto.randomUUID()}`, project.id, num, `#${num} ${String(p.title ?? '')}`.slice(0, 240), url, author, state, nowIso),
          );
          itemsSynced += 1;
        }
      }

      if (releasesRes.ok && Array.isArray(releasesRes.data)) {
        for (const r of releasesRes.data.slice(0, 10)) {
          const tag = String(r.tag_name ?? r.id ?? '');
          const url = sanitizeExternalGithubUrl(r.html_url);
          if (!tag || !url) continue;
          const author = typeof (r.author as Record<string, unknown> | undefined)?.login === 'string' ? String((r.author as Record<string, unknown>).login) : null;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO github_links (id, project_id, item_type, external_id, title, url, author_username, state, metadata_json, synced_at)
               VALUES (?, ?, 'release', ?, ?, ?, ?, ?, '{}', ?)
               ON CONFLICT(project_id, item_type, external_id) DO UPDATE SET title = excluded.title, url = excluded.url, state = excluded.state, synced_at = excluded.synced_at`,
            ).bind(`ghl-${crypto.randomUUID()}`, project.id, tag, `${tag} ${String(r.name ?? '')}`.trim().slice(0, 240), url, author, r.prerelease ? 'prerelease' : 'published', nowIso),
          );
          itemsSynced += 1;
        }
      }

      if (stmts.length > 0) {
        await env.DB.batch(stmts);
      }
      await writeSyncLog(env.DB, {
        projectId: project.id, userId: auth.user.id, scope: 'full_sync', status: 'ok',
        itemsSynced, rateLimitRemaining: repoRes.rateLimitRemaining, durationMs: Date.now() - startedAt, nowIso,
      });

      return jsonResponse(
        {
          ok: true,
          syncedAt: nowIso,
          itemsSynced,
          repository: normalized,
          languages,
          rateLimitRemaining: repoRes.rateLimitRemaining,
        },
        200, request, env, { noStore: true },
      );
    }

    // PATCH /api/projects/:slug/github/automation
    if (subPath === 'automation' && method === 'PATCH') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!isMaintainer(role)) {
        return jsonResponse({ error: 'Only project owners and maintainers can update automation settings.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{
        notifyOnMerge?: boolean;
        notifyOnRelease?: boolean;
        notifyOnWorkflowFailure?: boolean;
        syncChangelogOnRelease?: boolean;
        showTaskMentions?: boolean;
        linkedGithubProject?: { owner: string; number: number; title?: string } | null;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const config = {
        notifyOnMerge: body.data?.notifyOnMerge !== false,
        notifyOnRelease: body.data?.notifyOnRelease !== false,
        notifyOnWorkflowFailure: body.data?.notifyOnWorkflowFailure !== false,
        syncChangelogOnRelease: Boolean(body.data?.syncChangelogOnRelease),
        showTaskMentions: body.data?.showTaskMentions !== false,
      };
      try {
        const gp = body.data?.linkedGithubProject;
        await env.DB.prepare(
          `UPDATE github_project_links SET
             automation_config_json = ?,
             linked_github_project_owner = COALESCE(?, linked_github_project_owner),
             linked_github_project_number = COALESCE(?, linked_github_project_number),
             linked_github_project_title = COALESCE(?, linked_github_project_title),
             updated_at = ?
           WHERE project_id = ?`,
        )
          .bind(
            JSON.stringify(config),
            gp === null ? '' : gp?.owner && isValidGithubOwner(gp.owner) ? gp.owner : null,
            gp === null ? 0 : gp?.number && Number.isSafeInteger(gp.number) ? gp.number : null,
            gp === null ? '' : gp?.title ? String(gp.title).slice(0, 120) : null,
            nowIso,
            project.id,
          )
          .run();
        return jsonResponse({ ok: true, automationConfig: config }, 200, request, env, { noStore: true });
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }

    // Task <-> GitHub Issue / PR / Commit links
    if (subPath === 'tasks/links' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!role) return jsonResponse({ error: 'Only project members can link GitHub items to tasks.' }, 403, request, env, { noStore: true });
      const body = await readJsonBody<{ taskId?: string; itemType?: 'issue' | 'pull_request' | 'commit'; externalId?: string; itemNumber?: number; title?: string; url?: string; state?: string; authorUsername?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const taskId = String(body.data?.taskId ?? '').trim();
      const itemType = body.data?.itemType;
      const externalId = String(body.data?.externalId ?? '').trim();
      const safeUrl = sanitizeExternalGithubUrl(body.data?.url);
      if (!taskId || (itemType !== 'issue' && itemType !== 'pull_request' && itemType !== 'commit') || !externalId || !safeUrl) {
        return jsonResponse({ error: 'Valid taskId, itemType, externalId, and GitHub URL are required.' }, 400, request, env, { noStore: true });
      }
      const task = await env.DB.prepare('SELECT id FROM project_tasks WHERE id = ? AND project_id = ?').bind(taskId, project.id).first();
      if (!task) return jsonResponse({ error: 'Task not found in this project.' }, 404, request, env, { noStore: true });
      try {
        const id = `gtl-${crypto.randomUUID()}`;
        await env.DB.prepare(
          `INSERT INTO github_task_links (
             id, project_id, task_id, item_type, external_id, item_number,
             title, url, state, author_username, metadata_json, created_by_user_id, synced_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)
           ON CONFLICT(task_id, item_type, external_id) DO UPDATE SET
             title = excluded.title, state = excluded.state, url = excluded.url, synced_at = excluded.synced_at`,
        )
          .bind(
            id, project.id, taskId, itemType, externalId,
            typeof body.data?.itemNumber === 'number' ? body.data.itemNumber : null,
            String(body.data?.title ?? externalId).slice(0, 240),
            safeUrl,
            String(body.data?.state ?? 'open').slice(0, 40),
            typeof body.data?.authorUsername === 'string' ? body.data.authorUsername.slice(0, 64) : null,
            auth.user.id, nowIso, nowIso,
          )
          .run();
        return jsonResponse({ ok: true, id }, 201, request, env, { noStore: true });
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }

    const delTaskLinkMatch = /^tasks\/links\/([^/]+)$/.exec(subPath);
    if (delTaskLinkMatch && method === 'DELETE') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!role) return jsonResponse({ error: 'Only project members can remove GitHub task links.' }, 403, request, env, { noStore: true });
      try {
        await env.DB.prepare('DELETE FROM github_task_links WHERE id = ? AND project_id = ?').bind(delTaskLinkMatch[1], project.id).run();
        return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }

    // Create a Nexwork task directly from a GitHub issue and link them together
    if (subPath === 'issues/create-task' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const role = await getMemberRole(env.DB, project.id, auth.user.id, project.owner_id);
      if (!role) return jsonResponse({ error: 'Only project members can create tasks from GitHub issues.' }, 403, request, env, { noStore: true });
      const body = await readJsonBody<{ number?: number; title?: string; body?: string; url?: string; state?: string; authorUsername?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const num = body.data?.number;
      const title = String(body.data?.title ?? '').trim();
      const safeUrl = sanitizeExternalGithubUrl(body.data?.url);
      if (!num || !title || !safeUrl) {
        return jsonResponse({ error: 'Issue number, title, and valid GitHub URL are required.' }, 400, request, env, { noStore: true });
      }
      const taskId = `t-${crypto.randomUUID().slice(0, 12)}`;
      const taskTitle = `#${num}: ${title}`.slice(0, 180);
      const taskDesc = `${String(body.data?.body ?? '').trim().slice(0, 1500)}\n\nLinked GitHub issue: ${safeUrl}`.trim();
      try {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO project_tasks (
               id, project_id, creator_id, assigned_user_id, milestone_id,
               title, description, difficulty, status, priority, labels_json, created_at, updated_at
             ) VALUES (?, ?, ?, NULL, NULL, ?, ?, 'intermediate', 'open', 'medium', '["github"]', ?, ?)`,
          ).bind(taskId, project.id, auth.user.id, taskTitle, taskDesc, nowIso, nowIso),
          env.DB.prepare(
            `INSERT INTO github_task_links (
               id, project_id, task_id, item_type, external_id, item_number,
               title, url, state, author_username, metadata_json, created_by_user_id, synced_at, created_at
             ) VALUES (?, ?, ?, 'issue', ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
          ).bind(`gtl-${crypto.randomUUID()}`, project.id, taskId, String(num), num, taskTitle, safeUrl, String(body.data?.state ?? 'open'), body.data?.authorUsername ?? null, auth.user.id, nowIso, nowIso),
        ]);
        return jsonResponse({ ok: true, taskId, title: taskTitle }, 201, request, env, { noStore: true });
      } catch (err) {
        if (isMissingTableError(err)) return migrationPending(request, env);
        throw err;
      }
    }
  }

  return null;
}
