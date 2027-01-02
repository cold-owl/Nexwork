import { evaluateMaturityLevel } from '../../src/lib/permissions.ts';
import { slugifyProjectName } from '../../src/lib/validation.ts';
import type {
  CommunityCategory,
  CommunityPost,
  ContributionRecord,
  ContributionReviewStatus,
  ContributionType,
  DifficultyLevel,
  DiscussionComment,
  DiscussionKind,
  MemberRole,
  MembershipStatus,
  MilestoneStatus,
  NotificationItem,
  NotificationType,
  ProjectCategory,
  ProjectDetail,
  ProjectDiscussion,
  ProjectMember,
  ProjectMilestone,
  ProjectSummary,
  ProjectTask,
  ProjectType,
  PublicUser,
  ReportTargetType,
  SearchResults,
  TaskComment,
  TaskPriority,
  TaskStatus,
} from '../../src/types/domain.ts';
import {
  generateSessionToken,
  hashPassword,
  needsRehash,
  randomId,
  sha256Hex,
  verifyPassword,
} from './crypto.ts';
import { SESSION_TTL_SECONDS } from './http.ts';
import {
  parseStringArray,
  toNotificationItem,
  toPublicUser,
  type ActivityRow,
  type CommunityCommentRow,
  type CommunityPostRow,
  type ContributionRow,
  type DiscussionCommentRow,
  type DiscussionRow,
  type NotificationRow,
  type ProjectMemberRow,
  type ProjectMilestoneRow,
  type ProjectRow,
  type ProjectSkillRow,
  type ProjectTaskRow,
  type TaskCommentRow,
  type UserRow,
} from './mappers.ts';
import type { D1Database, D1PreparedStatement } from './types.ts';

function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function placeholderList(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

function mapContributionRow(row: ContributionRow): ContributionRecord {
  const isDemo = row.is_demo === 1;
  return {
    id: row.id,
    projectId: row.project_id,
    projectSlug: row.project_slug,
    projectName: row.project_name,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    contributionType: row.contribution_type,
    description: row.description,
    evidenceUrl: row.evidence_url,
    // Defense-in-depth: demo rows never expose verified status
    verificationStatus: isDemo ? 'self_reported' : row.verification_status,
    reviewStatus: isDemo ? 'pending' : (row.review_status ?? (row.verification_status === 'maintainer_approved' ? 'approved' : 'pending')),
    reviewNote: isDemo ? '' : (row.review_note ?? ''),
    reviewedAt: isDemo ? null : (row.reviewed_at ?? null),
    reviewedByName: isDemo ? null : row.reviewed_by_name,
    isDemo,
    createdAt: row.created_at,
  };
}

function mapMemberRow(row: ProjectMemberRow): ProjectMember {
  return {
    id: row.id,
    projectId: row.project_id,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    skills: parseStringArray(row.skills_json),
    role: row.role,
    membershipStatus: row.membership_status,
    requestMessage: row.request_message ?? '',
    requestSkills: row.request_skills ?? '',
    joinedAt: row.joined_at,
  };
}

function mapTaskRow(row: ProjectTaskRow, comments: TaskComment[] = []): ProjectTask {
  return {
    id: row.id,
    projectId: row.project_id,
    creatorId: row.creator_id,
    assignedUserId: row.assigned_user_id,
    assignedUserName: row.assigned_user_name,
    assignedUsername: row.assigned_username,
    milestoneId: row.milestone_id ?? null,
    title: row.title,
    description: row.description,
    difficulty: row.difficulty,
    status: row.status,
    priority: row.priority,
    labels: parseStringArray(row.labels_json),
    comments,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function addActivityStatement(
  db: D1Database,
  projectId: string,
  actorId: string,
  action: string,
  summary: string,
  createdAt: string,
): Promise<D1PreparedStatement> {
  return db
    .prepare(
      'INSERT INTO project_activity (id, project_id, actor_id, action, summary, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    )
    .bind(randomId('act'), projectId, actorId, action, summary, createdAt);
}

function createNotificationStatement(
  db: D1Database,
  userId: string,
  type: NotificationType,
  content: string,
  linkPath: string | null,
  createdAt: string,
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO notifications (id, user_id, type, content, link_path, read_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
    )
    .bind(randomId('n'), userId, type, content, linkPath, createdAt);
}

export async function pingDatabase(db: D1Database): Promise<boolean> {
  try {
    const row = await db.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Auth & Sessions
// ---------------------------------------------------------------------------

export async function createSession(db: D1Database, userId: string): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + SESSION_TTL_SECONDS * 1000).toISOString();

  await db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(randomId('s'), userId, tokenHash, expiresAt, createdAt, createdAt)
    .run();

  return token;
}

export async function resolveSessionUser(
  db: D1Database,
  token: string | undefined,
): Promise<UserRow | null> {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const session = await db
    .prepare('SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ? LIMIT 1')
    .bind(tokenHash)
    .first<{ id: string; user_id: string; expires_at: string }>();

  if (!session) return null;
  if (Date.parse(session.expires_at) <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(session.id).run();
    return null;
  }

  const user = await db
    .prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
    .bind(session.user_id)
    .first<UserRow>();

  if (!user || user.is_demo === 1 || user.deactivated_at) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(session.id).run();
    return null;
  }

  // Opportunistically record session recency
  await db
    .prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), session.id)
    .run();

  return attachLinkedGithubIdentity(db, user);
}

async function attachLinkedGithubIdentity(db: D1Database, user: UserRow): Promise<UserRow> {
  // Never select encrypted_access_token — non-secret identity columns only (exact 0019 schema)
  try {
    const credMeta = await db
      .prepare(
        `SELECT github_user_id, github_username, github_url, avatar_url, linked_at
         FROM github_oauth_credentials
         WHERE user_id = ?
         LIMIT 1`,
      )
      .bind(user.id)
      .first<{
        github_user_id: string;
        github_username: string;
        github_url: string;
        avatar_url: string | null;
        linked_at: string;
      }>();
    if (credMeta) {
      return {
        ...user,
        gh_user_id: credMeta.github_user_id,
        gh_login: credMeta.github_username,
        gh_display_name: null,
        gh_avatar_url: credMeta.avatar_url,
        gh_profile_url: credMeta.github_url,
        gh_connected_at: credMeta.linked_at,
        gh_connected: true,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table|no such column/i.test(msg)) throw err;
  }

  try {
    const ident = await db
      .prepare(
        `SELECT github_user_id, github_username, github_url, created_at
         FROM github_identities
         WHERE user_id = ?
         LIMIT 1`,
      )
      .bind(user.id)
      .first<{
        github_user_id: string;
        github_username: string;
        github_url: string;
        created_at: string;
      }>();
    if (ident) {
      return {
        ...user,
        gh_user_id: ident.github_user_id,
        gh_login: ident.github_username,
        gh_display_name: null,
        gh_avatar_url: null,
        gh_profile_url: ident.github_url,
        gh_connected_at: ident.created_at,
        gh_connected: true,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table|no such column/i.test(msg)) throw err;
  }

  return user;
}

export async function revokeSession(db: D1Database, token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function revokeAllSessions(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
}

export async function registerUser(
  db: D1Database,
  input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    skills: string[];
  },
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const email = input.email.toLowerCase();
  const username = input.username.toLowerCase();

  const existingEmail = await db
    .prepare('SELECT id FROM users WHERE email = ? LIMIT 1')
    .bind(email)
    .first<{ id: string }>();
  if (existingEmail) {
    return { error: 'An account with this email already exists.', status: 409 };
  }

  const existingUsername = await db
    .prepare('SELECT id FROM users WHERE username = ? LIMIT 1')
    .bind(username)
    .first<{ id: string }>();
  if (existingUsername) {
    return { error: 'That username is already taken.', status: 409 };
  }

  const passwordHash = await hashPassword(input.password);
  const now = new Date().toISOString();
  const userId = randomId('u');

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (
          id, username, email, password_hash, display_name, bio, location, avatar_url,
          github_username, github_url, availability, platform_role, email_verified_at,
          skills_json, interests_json, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', '', NULL, NULL, NULL, 'open', 'user', NULL, ?, '[]', 0, ?, ?)`,
      )
      .bind(userId, username, email, passwordHash, input.displayName, JSON.stringify(input.skills), now, now),
    createNotificationStatement(
      db,
      userId,
      'system',
      'Welcome. Complete your profile skills or explore projects looking for contributors.',
      `/u/${username}`,
      now,
    ),
  ]);

  const token = await createSession(db, userId);
  const created = await db.prepare('SELECT * FROM users WHERE id = ? LIMIT 1').bind(userId).first<UserRow>();
  return { user: toPublicUser(created!), token };
}

export async function authenticateUser(
  db: D1Database,
  email: string,
  password: string,
): Promise<{ user: PublicUser; token: string } | null> {
  const user = await db
    .prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
    .bind(email.toLowerCase())
    .first<UserRow>();

  if (!user || user.is_demo === 1 || user.deactivated_at || !user.password_hash) {
    return null;
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) return null;

  if (needsRehash(user.password_hash)) {
    const upgradedHash = await hashPassword(password);
    await db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .bind(upgradedHash, new Date().toISOString(), user.id)
      .run();
  }

  const token = await createSession(db, user.id);
  return { user: toPublicUser(user), token };
}

export async function changePassword(
  db: D1Database,
  user: UserRow,
  currentPassword: string,
  newPassword: string,
  keepToken?: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  if (user.is_demo === 1 || user.deactivated_at || !user.password_hash) {
    return { error: 'Account cannot change password.', status: 403 };
  }
  const valid = await verifyPassword(currentPassword, user.password_hash);
  if (!valid) {
    return { error: 'Current password is incorrect.', status: 401 };
  }
  const nextHash = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const keepHash = keepToken ? await sha256Hex(keepToken) : null;
  const statements: D1PreparedStatement[] = [
    db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND is_demo = 0')
      .bind(nextHash, now, user.id),
    keepHash
      ? db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, keepHash)
      : db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ];
  await db.batch(statements);
  return { ok: true };
}

export async function deactivateAccount(
  db: D1Database,
  user: UserRow,
  password: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  if (user.is_demo === 1 || !user.password_hash) {
    return { error: 'This account cannot be deactivated.', status: 403 };
  }
  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    return { error: 'Password is incorrect.', status: 401 };
  }
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE users SET deactivated_at = ?, updated_at = ? WHERE id = ? AND is_demo = 0')
      .bind(now, now, user.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Projects & Maturity
// ---------------------------------------------------------------------------

async function hydrateProjectSummaries(
  db: D1Database,
  rows: ProjectRow[],
  viewerId: string | null,
): Promise<ProjectSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = placeholderList(ids.length);

  const [skillsRes, memberCountsRes, openTaskCountsRes, bookmarksRes] = await Promise.all([
    db
      .prepare(`SELECT project_id, skill_name, kind FROM project_skills WHERE project_id IN (${placeholders})`)
      .bind(...ids)
      .all<ProjectSkillRow>(),
    db
      .prepare(
        `SELECT project_id, COUNT(*) AS cnt FROM project_members WHERE project_id IN (${placeholders}) AND membership_status = 'active' GROUP BY project_id`,
      )
      .bind(...ids)
      .all<{ project_id: string; cnt: number }>(),
    db
      .prepare(
        `SELECT project_id, COUNT(*) AS cnt FROM project_tasks WHERE project_id IN (${placeholders}) AND status != 'completed' GROUP BY project_id`,
      )
      .bind(...ids)
      .all<{ project_id: string; cnt: number }>(),
    viewerId
      ? db
          .prepare(`SELECT project_id FROM bookmarks WHERE user_id = ? AND project_id IN (${placeholders})`)
          .bind(viewerId, ...ids)
          .all<{ project_id: string }>()
      : Promise.resolve({ results: [] as { project_id: string }[] }),
  ]);

  const techMap = new Map<string, string[]>();
  const roleMap = new Map<string, string[]>();
  for (const s of skillsRes.results) {
    if (s.kind === 'technology') {
      const list = techMap.get(s.project_id) ?? [];
      list.push(s.skill_name);
      techMap.set(s.project_id, list);
    } else if (s.kind === 'role') {
      const list = roleMap.get(s.project_id) ?? [];
      list.push(s.skill_name);
      roleMap.set(s.project_id, list);
    }
  }

  const memberCountMap = new Map<string, number>();
  for (const m of memberCountsRes.results) memberCountMap.set(m.project_id, Number(m.cnt));

  const taskCountMap = new Map<string, number>();
  for (const t of openTaskCountsRes.results) taskCountMap.set(t.project_id, Number(t.cnt));

  const bookmarkedSet = new Set(bookmarksRes.results.map((b) => b.project_id));

  // Optional non-secret linked GitHub repository metadata (0020 github_project_links, falling back to 0007 github_repositories)
  const githubRepoMap = new Map<string, NonNullable<ProjectSummary['githubRepo']>>();
  try {
    const ghLinks = await db
      .prepare(
        `SELECT project_id, full_name, owner, repo_name, repo_url, visibility, default_branch, primary_language,
                sync_status, last_synced_at, stargazers_count, forks_count, open_issues_count
         FROM github_project_links
         WHERE project_id IN (${placeholders})`,
      )
      .bind(...ids)
      .all<{
        project_id: string;
        full_name: string;
        owner: string;
        repo_name: string;
        repo_url: string;
        visibility: string;
        default_branch: string;
        primary_language: string | null;
        sync_status: string;
        last_synced_at: string | null;
        stargazers_count: number;
        forks_count: number;
        open_issues_count: number;
      }>();
    for (const r of ghLinks.results) {
      githubRepoMap.set(r.project_id, {
        fullName: r.full_name,
        owner: r.owner,
        name: r.repo_name,
        htmlUrl: r.repo_url,
        visibility: r.visibility,
        defaultBranch: r.default_branch,
        primaryLanguage: r.primary_language,
        syncStatus: r.sync_status,
        lastSyncedAt: r.last_synced_at,
        stargazersCount: r.stargazers_count,
        forksCount: r.forks_count,
        openIssuesCount: r.open_issues_count,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table|no such column/i.test(msg)) throw err;
  }

  const missingIds = ids.filter((id) => !githubRepoMap.has(id));
  if (missingIds.length > 0) {
    try {
      const legacyRepos = await db
        .prepare(
          `SELECT project_id, owner, repo_name, repo_url, sync_status, updated_at
           FROM github_repositories
           WHERE project_id IN (${placeholderList(missingIds.length)})`,
        )
        .bind(...missingIds)
        .all<{
          project_id: string;
          owner: string;
          repo_name: string;
          repo_url: string;
          sync_status: string;
          updated_at: string;
        }>();
      for (const r of legacyRepos.results) {
        githubRepoMap.set(r.project_id, {
          fullName: `${r.owner}/${r.repo_name}`,
          owner: r.owner,
          name: r.repo_name,
          htmlUrl: r.repo_url,
          visibility: 'public',
          defaultBranch: 'main',
          primaryLanguage: null,
          syncStatus: r.sync_status,
          lastSyncedAt: r.updated_at,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/no such table|no such column/i.test(msg)) throw err;
    }
  }

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    ownerId: row.owner_id,
    ownerName: row.owner_name ?? 'Unknown',
    ownerUsername: row.owner_username ?? 'unknown',
    name: row.name,
    shortDescription: row.short_description,
    category: row.category,
    projectType: row.project_type,
    maturityLevel: row.maturity_level,
    difficulty: row.difficulty,
    license: row.license,
    acceptingContributors: row.accepting_contributors === 1,
    beginnersWelcome: row.beginners_welcome === 1,
    collaboratorsSought: row.collaborators_sought,
    repositoryUrl: row.repository_url,
    githubRepo: githubRepoMap.get(row.id) ?? null,
    technologies: techMap.get(row.id) ?? [],
    requiredRoles: roleMap.get(row.id) ?? [],
    contributorCount: memberCountMap.get(row.id) ?? 0,
    openTaskCount: taskCountMap.get(row.id) ?? 0,
    bannerUrl: row.banner_url,
    isDraft: row.is_draft === 1,
    isDemo: row.is_demo === 1,
    archivedAt: row.archived_at ?? null,
    isBookmarked: viewerId ? bookmarkedSet.has(row.id) : false,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
  }));
}

export async function recomputeProjectMaturity(db: D1Database, projectId: string): Promise<void> {
  const project = await db
    .prepare(
      'SELECT id, repository_url, project_type, contribution_guidelines, code_of_conduct FROM projects WHERE id = ? LIMIT 1',
    )
    .bind(projectId)
    .first<Pick<ProjectRow, 'id' | 'repository_url' | 'project_type' | 'contribution_guidelines' | 'code_of_conduct'>>();
  if (!project) return;

  const [memberStats, taskStats, milestoneStats] = await Promise.all([
    db
      .prepare(
        `SELECT
          COUNT(*) AS active_count,
          SUM(CASE WHEN role IN ('owner', 'maintainer') THEN 1 ELSE 0 END) AS maintainer_count
        FROM project_members WHERE project_id = ? AND membership_status = 'active'`,
      )
      .bind(projectId)
      .first<{ active_count: number; maintainer_count: number | null }>(),
    db
      .prepare('SELECT COUNT(*) AS task_count FROM project_tasks WHERE project_id = ?')
      .bind(projectId)
      .first<{ task_count: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS completed_count FROM project_milestones WHERE project_id = ? AND status = 'completed'`,
      )
      .bind(projectId)
      .first<{ completed_count: number }>(),
  ]);

  const nextMaturity = evaluateMaturityLevel({
    hasRepository: Boolean(project.repository_url) || project.project_type === 'existing_repo',
    activeMaintainerCount: Number(memberStats?.maintainer_count ?? 0),
    hasContributionGuidelines: project.contribution_guidelines.trim().length > 0,
    hasCodeOfConduct: project.code_of_conduct.trim().length > 0,
    completedMilestoneCount: Number(milestoneStats?.completed_count ?? 0),
    openOrCompletedTaskCount: Number(taskStats?.task_count ?? 0),
    contributorCount: Number(memberStats?.active_count ?? 0),
  });

  await db
    .prepare('UPDATE projects SET maturity_level = ? WHERE id = ?')
    .bind(nextMaturity, projectId)
    .run();
}

export async function listProjects(
  db: D1Database,
  viewerId: string | null,
  options?: { category?: string | null; query?: string | null },
): Promise<ProjectSummary[]> {
  const sql = [
    `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
     FROM projects p
     JOIN users u ON u.id = p.owner_id
     WHERE p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL`,
  ];
  const params: unknown[] = [];

  if (options?.category && options.category !== 'All') {
    sql.push('AND p.category = ?');
    params.push(options.category);
  }

  const trimmed = options?.query?.trim();
  if (trimmed) {
    const like = `%${escapeLike(trimmed)}%`;
    sql.push(
      `AND (
        p.name LIKE ? ESCAPE '\\'
        OR p.short_description LIKE ? ESCAPE '\\'
        OR p.category LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM project_skills ps WHERE ps.project_id = p.id AND ps.skill_name LIKE ? ESCAPE '\\'
        )
      )`,
    );
    params.push(like, like, like, like);
  }

  sql.push('ORDER BY p.last_activity_at DESC LIMIT 100');

  const res = await db.prepare(sql.join(' ')).bind(...params).all<ProjectRow>();
  return hydrateProjectSummaries(db, res.results, viewerId);
}

export async function findProjectBySlug(db: D1Database, slug: string): Promise<ProjectRow | null> {
  return db
    .prepare(
      `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
       FROM projects p
       JOIN users u ON u.id = p.owner_id
       WHERE p.slug = ? LIMIT 1`,
    )
    .bind(slug)
    .first<ProjectRow>();
}

export async function getMembership(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<ProjectMember | null> {
  const row = await db
    .prepare(
      `SELECT pm.id, pm.project_id, pm.user_id, u.username, u.display_name, u.skills_json,
              pm.role, pm.membership_status, pm.request_message, pm.request_skills, pm.joined_at
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ? AND pm.user_id = ? LIMIT 1`,
    )
    .bind(projectId, userId)
    .first<ProjectMemberRow>();
  return row ? mapMemberRow(row) : null;
}

export async function getProjectDetail(
  db: D1Database,
  slug: string,
  viewerId: string | null,
): Promise<ProjectDetail | null> {
  const row = await findProjectBySlug(db, slug);
  if (!row) return null;
  if (row.is_draft === 1 && row.owner_id !== viewerId) return null;
  if (row.archived_at && row.owner_id !== viewerId) return null;

  const [summary] = await hydrateProjectSummaries(db, [row], viewerId);
  const [
    membersRes,
    tasksRes,
    milestonesRes,
    discussionsRes,
    contributionsRes,
    activityRes,
    discussionCommentsRes,
    taskCommentsRes,
  ] = await Promise.all([
      db
        .prepare(
          `SELECT pm.id, pm.project_id, pm.user_id, u.username, u.display_name, u.skills_json,
                  pm.role, pm.membership_status, pm.request_message, pm.request_skills, pm.joined_at
           FROM project_members pm
           JOIN users u ON u.id = pm.user_id
           WHERE pm.project_id = ?
           ORDER BY pm.joined_at ASC`,
        )
        .bind(row.id)
        .all<ProjectMemberRow>(),
      db
        .prepare(
          `SELECT pt.*, au.display_name AS assigned_user_name, au.username AS assigned_username
           FROM project_tasks pt
           LEFT JOIN users au ON au.id = pt.assigned_user_id
           WHERE pt.project_id = ?
           ORDER BY pt.updated_at DESC`,
        )
        .bind(row.id)
        .all<ProjectTaskRow>(),
      db
        .prepare('SELECT id, project_id, title, description, due_date, status FROM project_milestones WHERE project_id = ?')
        .bind(row.id)
        .all<ProjectMilestoneRow>(),
      db
        .prepare(
          `SELECT pd.*, u.username, u.display_name
           FROM project_discussions pd
           JOIN users u ON u.id = pd.user_id
           WHERE pd.project_id = ?
           ORDER BY pd.updated_at DESC`,
        )
        .bind(row.id)
        .all<DiscussionRow>(),
      db
        .prepare(
          `SELECT c.*, p.slug AS project_slug, p.name AS project_name,
                  au.username, au.display_name, ru.display_name AS reviewed_by_name
           FROM contributions c
           JOIN projects p ON p.id = c.project_id
           JOIN users au ON au.id = c.user_id
           LEFT JOIN users ru ON ru.id = c.reviewed_by_user_id
           WHERE c.project_id = ?
           ORDER BY c.created_at DESC`,
        )
        .bind(row.id)
        .all<ContributionRow>(),
      db
        .prepare(
          `SELECT pa.id, pa.project_id, u.display_name AS actor_name, u.username AS actor_username,
                  pa.action, pa.summary, pa.created_at
           FROM project_activity pa
           JOIN users u ON u.id = pa.actor_id
           WHERE pa.project_id = ?
           ORDER BY pa.created_at DESC LIMIT 50`,
        )
        .bind(row.id)
        .all<ActivityRow>(),
      // Comments are keyed by project ID subqueries so they can be fetched in
      // parallel with the parent collections instead of waiting for IDs first.
      db
        .prepare(
          `SELECT dc.id, dc.discussion_id, dc.user_id, u.username, u.display_name, dc.content, dc.created_at
           FROM discussion_comments dc
           JOIN users u ON u.id = dc.user_id
           WHERE dc.discussion_id IN (
             SELECT id FROM project_discussions WHERE project_id = ?
           )
           ORDER BY dc.created_at ASC`,
        )
        .bind(row.id)
        .all<DiscussionCommentRow>(),
      db
        .prepare(
          `SELECT tc.id, tc.task_id, tc.user_id, u.username, u.display_name, tc.content, tc.created_at
           FROM task_comments tc
           JOIN users u ON u.id = tc.user_id
           WHERE tc.task_id IN (
             SELECT id FROM project_tasks WHERE project_id = ?
           )
           ORDER BY tc.created_at ASC`,
        )
        .bind(row.id)
        .all<TaskCommentRow>(),
    ]);

  const commentsByDiscussion = new Map<string, DiscussionComment[]>();
  for (const c of discussionCommentsRes.results) {
    const list = commentsByDiscussion.get(c.discussion_id) ?? [];
    list.push({
      id: c.id,
      discussionId: c.discussion_id,
      userId: c.user_id,
      username: c.username,
      displayName: c.display_name,
      content: c.content,
      createdAt: c.created_at,
    });
    commentsByDiscussion.set(c.discussion_id, list);
  }

  const taskCommentsByTask = new Map<string, TaskComment[]>();
  for (const c of taskCommentsRes.results) {
    const list = taskCommentsByTask.get(c.task_id) ?? [];
    list.push({
      id: c.id,
      taskId: c.task_id,
      userId: c.user_id,
      username: c.username,
      displayName: c.display_name,
      content: c.content,
      createdAt: c.created_at,
    });
    taskCommentsByTask.set(c.task_id, list);
  }

  const viewerMembershipRow = viewerId
    ? membersRes.results.find((member) => member.user_id === viewerId) ?? null
    : null;
  const viewerPlatformRole = viewerId
    ? await db.prepare('SELECT platform_role FROM users WHERE id = ? LIMIT 1')
        .bind(viewerId)
        .first<{ platform_role: string }>()
    : null;
  const viewerProjectRole = viewerMembershipRow?.membership_status === 'active'
    ? viewerMembershipRow.role
    : null;
  const canReviewPendingRequests =
    viewerId === row.owner_id ||
    viewerPlatformRole?.platform_role === 'admin' ||
    viewerPlatformRole?.platform_role === 'moderator' ||
    viewerProjectRole === 'maintainer' ||
    viewerProjectRole === 'owner';
  const visibleMemberRows = membersRes.results.filter((member) =>
    member.membership_status === 'active' ||
    member.user_id === viewerId ||
    canReviewPendingRequests,
  );
  const members = visibleMemberRows.map(mapMemberRow);
  const milestones: ProjectMilestone[] = milestonesRes.results.map((m) => ({
    id: m.id,
    projectId: m.project_id,
    title: m.title,
    description: m.description,
    dueDate: m.due_date,
    status: m.status,
  }));
  const discussions: ProjectDiscussion[] = discussionsRes.results.map((d) => ({
    id: d.id,
    projectId: d.project_id,
    userId: d.user_id,
    username: d.username,
    displayName: d.display_name,
    title: d.title,
    content: d.content,
    kind: d.kind,
    comments: commentsByDiscussion.get(d.id) ?? [],
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  }));

  const viewerMembership = viewerMembershipRow ? mapMemberRow(viewerMembershipRow) : null;

  return {
    ...summary,
    fullDescription: row.full_description,
    gettingStarted: row.getting_started,
    goals: parseStringArray(row.goals_json),
    contributionGuidelines: row.contribution_guidelines,
    codeOfConduct: row.code_of_conduct,
    visibility: row.visibility,
    members,
    tasks: tasksRes.results.map((t) => mapTaskRow(t, taskCommentsByTask.get(t.id) ?? [])),
    milestones,
    discussions,
    contributions: contributionsRes.results.map(mapContributionRow),
    activity: activityRes.results.map((a) => ({
      id: a.id,
      projectId: a.project_id,
      actorName: a.actor_name,
      actorUsername: a.actor_username,
      action: a.action,
      summary: a.summary,
      createdAt: a.created_at,
    })),
    viewerMembership,
  };
}

export async function createProject(
  db: D1Database,
  ownerId: string,
  input: {
    name: string;
    shortDescription: string;
    fullDescription: string;
    category: ProjectCategory;
    projectType: ProjectType;
    difficulty: DifficultyLevel;
    technologies: string[];
    requiredRoles: string[];
    collaboratorsSought: number;
    beginnersWelcome: boolean;
    acceptingContributors: boolean;
    repositoryUrl?: string;
    goals: string[];
    initialMilestoneTitle?: string;
    initialTaskTitle?: string;
    gettingStarted: string;
    visibility: 'public' | 'unlisted';
    license: string;
    contributionGuidelines: string;
    codeOfConduct: string;
    isDraft: boolean;
  },
): Promise<ProjectDetail> {
  const now = new Date().toISOString();
  let slug = slugifyProjectName(input.name);
  const slugExists = await db
    .prepare('SELECT id FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first<{ id: string }>();
  if (slugExists) {
    slug = `${slug}-${crypto.randomUUID().slice(0, 4)}`;
  }

  const projectId = randomId('p');
  const initialMaturity = input.projectType === 'new_idea' ? 'idea' : 'active';

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO projects (
          id, slug, owner_id, name, short_description, full_description, category, project_type,
          maturity_level, difficulty, visibility, license, accepting_contributors, beginners_welcome,
          collaborators_sought, repository_url, getting_started, goals_json, contribution_guidelines,
          code_of_conduct, banner_url, is_draft, is_demo, last_activity_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, ?)`,
      )
      .bind(
        projectId,
        slug,
        ownerId,
        input.name,
        input.shortDescription,
        input.fullDescription,
        input.category,
        input.projectType,
        initialMaturity,
        input.difficulty,
        input.visibility,
        input.license,
        input.acceptingContributors ? 1 : 0,
        input.beginnersWelcome ? 1 : 0,
        input.collaboratorsSought,
        input.repositoryUrl ?? null,
        input.gettingStarted,
        JSON.stringify(input.goals),
        input.contributionGuidelines,
        input.codeOfConduct,
        input.isDraft ? 1 : 0,
        now,
        now,
        now,
      ),
    db
      .prepare(
        `INSERT INTO project_members (id, project_id, user_id, role, membership_status, is_demo, joined_at)
         VALUES (?, ?, ?, 'owner', 'active', 0, ?)`,
      )
      .bind(randomId('m'), projectId, ownerId, now),
    await addActivityStatement(
      db,
      projectId,
      ownerId,
      'created',
      `Created ${input.isDraft ? 'draft' : 'project'} "${input.name}"`,
      now,
    ),
  ];

  const uniqueTech = [...new Set(input.technologies.map((s) => s.trim()).filter(Boolean))];
  for (const tech of uniqueTech) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO project_skills (id, project_id, skill_name, kind, is_demo)
           VALUES (?, ?, ?, 'technology', 0)`,
        )
        .bind(randomId('ps'), projectId, tech),
    );
  }

  const uniqueRoles = [...new Set(input.requiredRoles.map((s) => s.trim()).filter(Boolean))];
  for (const role of uniqueRoles) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO project_skills (id, project_id, skill_name, kind, is_demo)
           VALUES (?, ?, ?, 'role', 0)`,
        )
        .bind(randomId('ps'), projectId, role),
    );
  }

  let initialMilestoneId: string | null = null;
  if (input.initialMilestoneTitle?.trim()) {
    initialMilestoneId = randomId('ms');
    statements.push(
      db
        .prepare(
          `INSERT INTO project_milestones (id, project_id, title, description, due_date, status, is_demo)
           VALUES (?, ?, ?, 'Initial project milestone defined at creation.', NULL, 'planned', 0)`,
        )
        .bind(initialMilestoneId, projectId, input.initialMilestoneTitle.trim()),
    );
  }

  if (input.initialTaskTitle?.trim()) {
    statements.push(
      db
        .prepare(
          `INSERT INTO project_tasks (
            id, project_id, creator_id, assigned_user_id, milestone_id, title, description,
            difficulty, status, priority, labels_json, is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, 'Starter task created with the project.', ?, 'open', 'medium', ?, 0, ?, ?)`,
        )
        .bind(
          randomId('t'),
          projectId,
          ownerId,
          initialMilestoneId,
          input.initialTaskTitle.trim(),
          input.beginnersWelcome ? 'beginner' : input.difficulty,
          JSON.stringify(input.beginnersWelcome ? ['good-first-task'] : []),
          now,
          now,
        ),
    );
  }

  await db.batch(statements);
  await recomputeProjectMaturity(db, projectId);
  return (await getProjectDetail(db, slug, ownerId))!;
}

export async function updateProject(
  db: D1Database,
  project: ProjectRow,
  actorId: string,
  patch: Partial<{
    name: string;
    shortDescription: string;
    fullDescription: string;
    category: ProjectCategory;
    projectType: ProjectType;
    difficulty: DifficultyLevel;
    technologies: string[];
    requiredRoles: string[];
    collaboratorsSought: number;
    beginnersWelcome: boolean;
    acceptingContributors: boolean;
    repositoryUrl: string | null;
    goals: string[];
    gettingStarted: string;
    visibility: 'public' | 'unlisted';
    license: string;
    contributionGuidelines: string;
    codeOfConduct: string;
    isDraft: boolean;
  }>,
): Promise<ProjectDetail | null> {
  const now = new Date().toISOString();
  const sets: string[] = ['updated_at = ?', 'last_activity_at = ?'];
  const values: unknown[] = [now, now];

  const fieldMap: Array<[string, unknown]> = [
    ['name', patch.name],
    ['short_description', patch.shortDescription],
    ['full_description', patch.fullDescription],
    ['category', patch.category],
    ['project_type', patch.projectType],
    ['difficulty', patch.difficulty],
    ['collaborators_sought', patch.collaboratorsSought],
    ['beginners_welcome', patch.beginnersWelcome === undefined ? undefined : patch.beginnersWelcome ? 1 : 0],
    ['accepting_contributors', patch.acceptingContributors === undefined ? undefined : patch.acceptingContributors ? 1 : 0],
    ['repository_url', patch.repositoryUrl],
    ['goals_json', patch.goals === undefined ? undefined : JSON.stringify(patch.goals)],
    ['getting_started', patch.gettingStarted],
    ['visibility', patch.visibility],
    ['license', patch.license],
    ['contribution_guidelines', patch.contributionGuidelines],
    ['code_of_conduct', patch.codeOfConduct],
    ['is_draft', patch.isDraft === undefined ? undefined : patch.isDraft ? 1 : 0],
  ];

  for (const [col, val] of fieldMap) {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      values.push(val);
    }
  }
  values.push(project.id);

  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).bind(...values),
    await addActivityStatement(db, project.id, actorId, 'updated', 'Updated project settings and details', now),
  ];

  if (patch.technologies !== undefined) {
    statements.push(db.prepare(`DELETE FROM project_skills WHERE project_id = ? AND kind = 'technology'`).bind(project.id));
    for (const tech of [...new Set(patch.technologies.map((s) => s.trim()).filter(Boolean))]) {
      statements.push(
        db
          .prepare(`INSERT OR IGNORE INTO project_skills (id, project_id, skill_name, kind, is_demo) VALUES (?, ?, ?, 'technology', 0)`)
          .bind(randomId('ps'), project.id, tech),
      );
    }
  }
  if (patch.requiredRoles !== undefined) {
    statements.push(db.prepare(`DELETE FROM project_skills WHERE project_id = ? AND kind = 'role'`).bind(project.id));
    for (const role of [...new Set(patch.requiredRoles.map((s) => s.trim()).filter(Boolean))]) {
      statements.push(
        db
          .prepare(`INSERT OR IGNORE INTO project_skills (id, project_id, skill_name, kind, is_demo) VALUES (?, ?, ?, 'role', 0)`)
          .bind(randomId('ps'), project.id, role),
      );
    }
  }

  await db.batch(statements);
  await recomputeProjectMaturity(db, project.id);
  return getProjectDetail(db, project.slug, actorId);
}

export async function toggleArchiveProject(
  db: D1Database,
  project: ProjectRow,
  actorId: string,
  archive: boolean,
): Promise<ProjectDetail | null> {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE projects SET archived_at = ?, updated_at = ?, last_activity_at = ? WHERE id = ?')
      .bind(archive ? now : null, now, now, project.id),
    await addActivityStatement(
      db,
      project.id,
      actorId,
      archive ? 'archived' : 'restored',
      archive ? 'Archived project' : 'Restored project',
      now,
    ),
  ]);
  return getProjectDetail(db, project.slug, actorId);
}

export async function toggleBookmark(
  db: D1Database,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const existing = await db
    .prepare('SELECT id FROM bookmarks WHERE user_id = ? AND project_id = ? LIMIT 1')
    .bind(userId, projectId)
    .first<{ id: string }>();

  if (existing) {
    await db.prepare('DELETE FROM bookmarks WHERE id = ?').bind(existing.id).run();
    return false;
  }

  await db
    .prepare('INSERT INTO bookmarks (id, user_id, project_id, created_at) VALUES (?, ?, ?, ?)')
    .bind(randomId('bm'), userId, projectId, new Date().toISOString())
    .run();
  return true;
}

export async function requestToJoin(
  db: D1Database,
  project: ProjectRow,
  applicant: UserRow,
  note?: { message?: string; skills?: string },
): Promise<{ status: MembershipStatus } | { error: string; statusCode: number }> {
  if (project.archived_at) {
    return { error: 'This project is archived.', statusCode: 400 };
  }
  const existing = await db
    .prepare('SELECT membership_status FROM project_members WHERE project_id = ? AND user_id = ? LIMIT 1')
    .bind(project.id, applicant.id)
    .first<{ membership_status: MembershipStatus }>();

  if (existing) {
    return { status: existing.membership_status };
  }

  const now = new Date().toISOString();
  const maintainers = await db
    .prepare(
      `SELECT user_id FROM project_members
       WHERE project_id = ? AND membership_status = 'active' AND role IN ('owner', 'maintainer')`,
    )
    .bind(project.id)
    .all<{ user_id: string }>();

  const recipientIds = new Set([project.owner_id, ...maintainers.results.map((m) => m.user_id)]);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO project_members (id, project_id, user_id, role, membership_status, request_message, request_skills, is_demo, joined_at)
         VALUES (?, ?, ?, 'contributor', 'pending', ?, ?, 0, ?)`,
      )
      .bind(randomId('m'), project.id, applicant.id, note?.message ?? '', note?.skills ?? '', now),
    await addActivityStatement(db, project.id, applicant.id, 'requested', 'Requested to join the project team', now),
  ];
  for (const uid of recipientIds) {
    statements.push(
      createNotificationStatement(
        db,
        uid,
        'invitation',
        `${applicant.display_name} requested to join ${project.name}.`,
        `/projects/${project.slug}`,
        now,
      ),
    );
  }
  await db.batch(statements);
  return { status: 'pending' };
}

export async function withdrawJoinRequest(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const existing = await db
    .prepare(`SELECT id FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'pending' LIMIT 1`)
    .bind(projectId, userId)
    .first<{ id: string }>();
  if (!existing) return false;
  await db.prepare('DELETE FROM project_members WHERE id = ?').bind(existing.id).run();
  return true;
}

export async function updateMemberStatus(
  db: D1Database,
  project: ProjectRow,
  targetUserId: string,
  patch: { status?: 'active' | 'declined'; role?: Exclude<MemberRole, 'owner'> },
  actorId: string,
): Promise<ProjectMember | { error: string; status: number } | null> {
  const existing = await db
    .prepare('SELECT id, role, membership_status FROM project_members WHERE project_id = ? AND user_id = ? LIMIT 1')
    .bind(project.id, targetUserId)
    .first<{ id: string; role: MemberRole; membership_status: MembershipStatus }>();
  if (!existing) return null;
  if (existing.role === 'owner' && (patch.role || patch.status === 'declined')) {
    return { error: 'The project owner role cannot be modified or declined.', status: 400 };
  }

  const nextStatus = patch.status ?? existing.membership_status;
  const nextRole = patch.role ?? existing.role;
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE project_members SET membership_status = ?, role = ? WHERE id = ?')
      .bind(nextStatus, nextRole, existing.id),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    createNotificationStatement(
      db,
      targetUserId,
      'invitation',
      patch.status === 'active'
        ? `Your request to join ${project.name} was approved.`
        : patch.role
          ? `Your role in ${project.name} is now ${patch.role}.`
          : `Your membership status in ${project.name} changed to ${nextStatus}.`,
      `/projects/${project.slug}`,
      now,
    ),
    await addActivityStatement(
      db,
      project.id,
      actorId,
      'membership',
      patch.role && patch.status
        ? `Updated collaborator to ${nextStatus} (${nextRole})`
        : patch.role
          ? `Changed collaborator role to ${nextRole}`
          : `Updated collaborator status to ${nextStatus}`,
      now,
    ),
  ]);

  await recomputeProjectMaturity(db, project.id);
  return getMembership(db, project.id, targetUserId);
}

export async function removeMember(
  db: D1Database,
  project: ProjectRow,
  targetUserId: string,
  actorId: string,
): Promise<boolean | { error: string; status: number }> {
  const existing = await db
    .prepare('SELECT id, role FROM project_members WHERE project_id = ? AND user_id = ? LIMIT 1')
    .bind(project.id, targetUserId)
    .first<{ id: string; role: MemberRole }>();
  if (!existing) return false;
  if (existing.role === 'owner') {
    return { error: 'The project owner cannot be removed.', status: 400 };
  }
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('DELETE FROM project_members WHERE id = ?').bind(existing.id),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
    await addActivityStatement(db, project.id, actorId, 'membership', 'Removed a team member', now),
  ]);
  await recomputeProjectMaturity(db, project.id);
  return true;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export async function createTask(
  db: D1Database,
  project: ProjectRow,
  creatorId: string,
  input: {
    title: string;
    description: string;
    difficulty: DifficultyLevel;
    priority: TaskPriority;
    labels: string[];
    milestoneId?: string | null;
  },
): Promise<ProjectTask | { error: string; status: number }> {
  if (input.milestoneId) {
    const ms = await db
      .prepare('SELECT id FROM project_milestones WHERE id = ? AND project_id = ? LIMIT 1')
      .bind(input.milestoneId, project.id)
      .first<{ id: string }>();
    if (!ms) {
      return { error: 'Selected milestone does not belong to this project.', status: 400 };
    }
  }
  const now = new Date().toISOString();
  const id = randomId('t');

  await db.batch([
    db
      .prepare(
        `INSERT INTO project_tasks (
          id, project_id, creator_id, assigned_user_id, milestone_id, title, description,
          difficulty, status, priority, labels_json, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'open', ?, ?, 0, ?, ?)`,
      )
      .bind(
        id,
        project.id,
        creatorId,
        input.milestoneId ?? null,
        input.title,
        input.description,
        input.difficulty,
        input.priority,
        JSON.stringify(input.labels),
        now,
        now,
      ),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(db, project.id, creatorId, 'task_created', `Added task "${input.title}"`, now),
  ]);

  await recomputeProjectMaturity(db, project.id);
  return {
    id,
    projectId: project.id,
    creatorId,
    assignedUserId: null,
    assignedUserName: null,
    assignedUsername: null,
    milestoneId: input.milestoneId ?? null,
    title: input.title,
    description: input.description,
    difficulty: input.difficulty,
    status: 'open',
    priority: input.priority,
    labels: input.labels,
    comments: [],
    createdAt: now,
    updatedAt: now,
  };
}

export async function getTaskInProject(
  db: D1Database,
  projectId: string,
  taskId: string,
): Promise<ProjectTask | null> {
  const row = await db
    .prepare(
      `SELECT pt.*, au.display_name AS assigned_user_name, au.username AS assigned_username
       FROM project_tasks pt
       LEFT JOIN users au ON au.id = pt.assigned_user_id
       WHERE pt.id = ? AND pt.project_id = ? LIMIT 1`,
    )
    .bind(taskId, projectId)
    .first<ProjectTaskRow>();
  if (!row) return null;
  const tcRes = await db
    .prepare(
      `SELECT tc.id, tc.task_id, tc.user_id, u.username, u.display_name, tc.content, tc.created_at
       FROM task_comments tc
       JOIN users u ON u.id = tc.user_id
       WHERE tc.task_id = ?
       ORDER BY tc.created_at ASC`,
    )
    .bind(taskId)
    .all<TaskCommentRow>();
  return mapTaskRow(
    row,
    tcRes.results.map((c) => ({
      id: c.id,
      taskId: c.task_id,
      userId: c.user_id,
      username: c.username,
      displayName: c.display_name,
      content: c.content,
      createdAt: c.created_at,
    })),
  );
}

export async function updateTask(
  db: D1Database,
  project: ProjectRow,
  existingTask: ProjectTask,
  actorId: string,
  patch: {
    status?: TaskStatus;
    assignedUserId?: string | null;
    title?: string;
    description?: string;
    difficulty?: DifficultyLevel;
    priority?: TaskPriority;
    labels?: string[];
    milestoneId?: string | null;
  },
): Promise<ProjectTask | { error: string; status: number }> {
  let nextAssignee = existingTask.assignedUserId;
  if (patch.assignedUserId !== undefined) {
    if (patch.assignedUserId !== null) {
      const targetUser = await db
        .prepare('SELECT id FROM users WHERE id = ? LIMIT 1')
        .bind(patch.assignedUserId)
        .first<{ id: string }>();
      if (!targetUser) {
        return { error: 'Assigned user not found.', status: 400 };
      }
    }
    nextAssignee = patch.assignedUserId;
  }

  let nextMilestone = existingTask.milestoneId;
  if (patch.milestoneId !== undefined) {
    if (patch.milestoneId !== null) {
      const ms = await db
        .prepare('SELECT id FROM project_milestones WHERE id = ? AND project_id = ? LIMIT 1')
        .bind(patch.milestoneId, project.id)
        .first<{ id: string }>();
      if (!ms) {
        return { error: 'Selected milestone does not belong to this project.', status: 400 };
      }
    }
    nextMilestone = patch.milestoneId;
  }

  const nextStatus = patch.status ?? existingTask.status;
  const nextTitle = patch.title ?? existingTask.title;
  const nextDesc = patch.description ?? existingTask.description;
  const nextDiff = patch.difficulty ?? existingTask.difficulty;
  const nextPriority = patch.priority ?? existingTask.priority;
  const nextLabels = patch.labels ?? existingTask.labels;

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE project_tasks
         SET status = ?, assigned_user_id = ?, milestone_id = ?, title = ?, description = ?,
             difficulty = ?, priority = ?, labels_json = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .bind(
        nextStatus,
        nextAssignee,
        nextMilestone,
        nextTitle,
        nextDesc,
        nextDiff,
        nextPriority,
        JSON.stringify(nextLabels),
        now,
        existingTask.id,
        project.id,
      ),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(
      db,
      project.id,
      actorId,
      'task_updated',
      `Updated task "${nextTitle}" (${nextStatus.replace('_', ' ')})`,
      now,
    ),
  ];

  if (patch.assignedUserId && patch.assignedUserId !== actorId) {
    statements.push(
      createNotificationStatement(
        db,
        patch.assignedUserId,
        'task_assignment',
        `You were assigned "${nextTitle}" in ${project.name}.`,
        `/projects/${project.slug}`,
        now,
      ),
    );
  }

  await db.batch(statements);
  return (await getTaskInProject(db, project.id, existingTask.id))!;
}

export async function deleteTask(
  db: D1Database,
  project: ProjectRow,
  taskId: string,
  title: string,
  actorId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('DELETE FROM project_tasks WHERE id = ? AND project_id = ?').bind(taskId, project.id),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
    await addActivityStatement(db, project.id, actorId, 'task_deleted', `Deleted task "${title}"`, now),
  ]);
  await recomputeProjectMaturity(db, project.id);
}

export async function addTaskComment(
  db: D1Database,
  project: ProjectRow,
  task: ProjectTask,
  author: UserRow,
  content: string,
): Promise<TaskComment> {
  const now = new Date().toISOString();
  const id = randomId('tc');
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO task_comments (id, task_id, user_id, content, is_demo, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .bind(id, task.id, author.id, content, now),
    db.prepare('UPDATE project_tasks SET updated_at = ? WHERE id = ?').bind(now, task.id),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
  ];
  const notifyId =
    task.assignedUserId && task.assignedUserId !== author.id
      ? task.assignedUserId
      : task.creatorId !== author.id
        ? task.creatorId
        : null;
  if (notifyId) {
    statements.push(
      createNotificationStatement(
        db,
        notifyId,
        'discussion_reply',
        `${author.display_name} commented on task "${task.title}".`,
        `/projects/${project.slug}`,
        now,
      ),
    );
  }
  await db.batch(statements);
  return {
    id,
    taskId: task.id,
    userId: author.id,
    username: author.username,
    displayName: author.display_name,
    content,
    createdAt: now,
  };
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export async function createMilestone(
  db: D1Database,
  project: ProjectRow,
  actorId: string,
  input: { title: string; description: string; dueDate?: string | null; status: MilestoneStatus },
): Promise<ProjectMilestone> {
  const id = randomId('ms');
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO project_milestones (id, project_id, title, description, due_date, status, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
      )
      .bind(id, project.id, input.title, input.description, input.dueDate ?? null, input.status),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
    await addActivityStatement(db, project.id, actorId, 'milestone', `Added milestone "${input.title}"`, now),
  ]);
  await recomputeProjectMaturity(db, project.id);
  return {
    id,
    projectId: project.id,
    title: input.title,
    description: input.description,
    dueDate: input.dueDate ?? null,
    status: input.status,
  };
}

export async function updateMilestone(
  db: D1Database,
  project: ProjectRow,
  milestoneId: string,
  actorId: string,
  patch: Partial<{ title: string; description: string; dueDate: string | null; status: MilestoneStatus }>,
): Promise<ProjectMilestone | null> {
  const existing = await db
    .prepare('SELECT id, project_id, title, description, due_date, status FROM project_milestones WHERE id = ? AND project_id = ? LIMIT 1')
    .bind(milestoneId, project.id)
    .first<ProjectMilestoneRow>();
  if (!existing) return null;

  const nextTitle = patch.title ?? existing.title;
  const nextDesc = patch.description ?? existing.description;
  const nextDue = patch.dueDate === undefined ? existing.due_date : patch.dueDate;
  const nextStatus = patch.status ?? existing.status;
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE project_milestones SET title = ?, description = ?, due_date = ?, status = ? WHERE id = ? AND project_id = ?')
      .bind(nextTitle, nextDesc, nextDue, nextStatus, milestoneId, project.id),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
    await addActivityStatement(db, project.id, actorId, 'milestone', `Updated milestone "${nextTitle}" (${nextStatus.replace('_', ' ')})`, now),
  ]);
  await recomputeProjectMaturity(db, project.id);
  return { id: milestoneId, projectId: project.id, title: nextTitle, description: nextDesc, dueDate: nextDue, status: nextStatus };
}

export async function deleteMilestone(
  db: D1Database,
  project: ProjectRow,
  milestoneId: string,
  actorId: string,
): Promise<boolean> {
  const existing = await db
    .prepare('SELECT id, title FROM project_milestones WHERE id = ? AND project_id = ? LIMIT 1')
    .bind(milestoneId, project.id)
    .first<{ id: string; title: string }>();
  if (!existing) return false;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('DELETE FROM project_milestones WHERE id = ? AND project_id = ?').bind(milestoneId, project.id),
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').bind(now, now, project.id),
    await addActivityStatement(db, project.id, actorId, 'milestone', `Removed milestone "${existing.title}"`, now),
  ]);
  await recomputeProjectMaturity(db, project.id);
  return true;
}

// ---------------------------------------------------------------------------
// Discussions
// ---------------------------------------------------------------------------

export async function createDiscussion(
  db: D1Database,
  project: ProjectRow,
  author: UserRow,
  input: { title: string; content: string; kind: DiscussionKind },
): Promise<ProjectDiscussion> {
  const now = new Date().toISOString();
  const id = randomId('d');

  await db.batch([
    db
      .prepare(
        `INSERT INTO project_discussions (id, project_id, user_id, title, content, kind, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(id, project.id, author.id, input.title, input.content, input.kind, now, now),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(db, project.id, author.id, 'discussion', `Started discussion "${input.title}"`, now),
  ]);

  return {
    id,
    projectId: project.id,
    userId: author.id,
    username: author.username,
    displayName: author.display_name,
    title: input.title,
    content: input.content,
    kind: input.kind,
    comments: [],
    createdAt: now,
    updatedAt: now,
  };
}

export async function addDiscussionComment(
  db: D1Database,
  project: ProjectRow,
  discussionId: string,
  author: UserRow,
  content: string,
): Promise<DiscussionComment | null> {
  const discussion = await db
    .prepare('SELECT id, user_id, title FROM project_discussions WHERE id = ? AND project_id = ? LIMIT 1')
    .bind(discussionId, project.id)
    .first<{ id: string; user_id: string; title: string }>();
  if (!discussion) return null;

  const now = new Date().toISOString();
  const id = randomId('c');

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO discussion_comments (id, discussion_id, user_id, content, is_demo, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .bind(id, discussionId, author.id, content, now),
    db
      .prepare('UPDATE project_discussions SET updated_at = ? WHERE id = ?')
      .bind(now, discussionId),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(db, project.id, author.id, 'commented', `Replied in "${discussion.title}"`, now),
  ];

  if (discussion.user_id !== author.id) {
    statements.push(
      createNotificationStatement(
        db,
        discussion.user_id,
        'discussion_reply',
        `${author.display_name} replied to "${discussion.title}".`,
        `/projects/${project.slug}`,
        now,
      ),
    );
  }

  await db.batch(statements);
  return {
    id,
    discussionId,
    userId: author.id,
    username: author.username,
    displayName: author.display_name,
    content,
    createdAt: now,
  };
}

export async function getDiscussionInProject(
  db: D1Database,
  projectId: string,
  discussionId: string,
): Promise<DiscussionRow | null> {
  return db
    .prepare(
      `SELECT pd.*, u.username, u.display_name
       FROM project_discussions pd
       JOIN users u ON u.id = pd.user_id
       WHERE pd.id = ? AND pd.project_id = ? LIMIT 1`,
    )
    .bind(discussionId, projectId)
    .first<DiscussionRow>();
}

export async function updateDiscussion(
  db: D1Database,
  projectId: string,
  discussion: DiscussionRow,
  patch: Partial<{ title: string; content: string; kind: DiscussionKind }>,
): Promise<ProjectDiscussion> {
  const nextTitle = patch.title ?? discussion.title;
  const nextContent = patch.content ?? discussion.content;
  const nextKind = patch.kind ?? discussion.kind;
  const now = new Date().toISOString();
  await db
    .prepare('UPDATE project_discussions SET title = ?, content = ?, kind = ?, updated_at = ? WHERE id = ? AND project_id = ?')
    .bind(nextTitle, nextContent, nextKind, now, discussion.id, projectId)
    .run();
  const commentRes = await db
    .prepare(
      `SELECT dc.id, dc.discussion_id, dc.user_id, u.username, u.display_name, dc.content, dc.created_at
       FROM discussion_comments dc
       JOIN users u ON u.id = dc.user_id
       WHERE dc.discussion_id = ?
       ORDER BY dc.created_at ASC`,
    )
    .bind(discussion.id)
    .all<DiscussionCommentRow>();
  return {
    id: discussion.id,
    projectId,
    userId: discussion.user_id,
    username: discussion.username,
    displayName: discussion.display_name,
    title: nextTitle,
    content: nextContent,
    kind: nextKind,
    comments: commentRes.results.map((c) => ({
      id: c.id,
      discussionId: c.discussion_id,
      userId: c.user_id,
      username: c.username,
      displayName: c.display_name,
      content: c.content,
      createdAt: c.created_at,
    })),
    createdAt: discussion.created_at,
    updatedAt: now,
  };
}

export async function deleteDiscussion(db: D1Database, projectId: string, discussionId: string): Promise<void> {
  await db
    .prepare('DELETE FROM project_discussions WHERE id = ? AND project_id = ?')
    .bind(discussionId, projectId)
    .run();
}

export async function getDiscussionComment(
  db: D1Database,
  projectId: string,
  discussionId: string,
  commentId: string,
): Promise<{ id: string; user_id: string } | null> {
  return db
    .prepare(
      `SELECT dc.id, dc.user_id
       FROM discussion_comments dc
       JOIN project_discussions pd ON pd.id = dc.discussion_id
       WHERE dc.id = ? AND dc.discussion_id = ? AND pd.project_id = ? LIMIT 1`,
    )
    .bind(commentId, discussionId, projectId)
    .first<{ id: string; user_id: string }>();
}

export async function deleteDiscussionComment(db: D1Database, commentId: string): Promise<void> {
  await db.prepare('DELETE FROM discussion_comments WHERE id = ?').bind(commentId).run();
}

// ---------------------------------------------------------------------------
// Contributions
// ---------------------------------------------------------------------------

export async function submitContribution(
  db: D1Database,
  project: ProjectRow,
  author: UserRow,
  input: { contributionType: ContributionType; description: string; evidenceUrl?: string },
): Promise<ContributionRecord> {
  const now = new Date().toISOString();
  const id = randomId('con');

  await db.batch([
    db
      .prepare(
        `INSERT INTO contributions (
          id, project_id, user_id, contribution_type, description, evidence_url,
          verification_status, reviewed_by_user_id, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'self_reported', NULL, 0, ?)`,
      )
      .bind(id, project.id, author.id, input.contributionType, input.description, input.evidenceUrl ?? null, now),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(db, project.id, author.id, 'contribution', 'Logged a self-reported contribution record', now),
  ]);

  return {
    id,
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    userId: author.id,
    username: author.username,
    displayName: author.display_name,
    contributionType: input.contributionType,
    description: input.description,
    evidenceUrl: input.evidenceUrl ?? null,
    verificationStatus: 'self_reported',
    reviewStatus: 'pending',
    reviewNote: '',
    reviewedAt: null,
    reviewedByName: null,
    isDemo: false,
    createdAt: now,
  };
}

export async function getContributionInProject(
  db: D1Database,
  contributionId: string,
  projectId: string,
): Promise<ContributionRow | null> {
  return db
    .prepare(
      `SELECT c.*, p.slug AS project_slug, p.name AS project_name,
              au.username, au.display_name, ru.display_name AS reviewed_by_name
       FROM contributions c
       JOIN projects p ON p.id = c.project_id
       JOIN users au ON au.id = c.user_id
       LEFT JOIN users ru ON ru.id = c.reviewed_by_user_id
       WHERE c.id = ? AND c.project_id = ? LIMIT 1`,
    )
    .bind(contributionId, projectId)
    .first<ContributionRow>();
}

export async function reviewContribution(
  db: D1Database,
  project: ProjectRow,
  target: ContributionRow,
  reviewerId: string,
  decision: Exclude<ContributionReviewStatus, 'pending'>,
  reviewNote = '',
): Promise<{ contribution: ContributionRecord } | { error: string; status: number }> {
  if (target.is_demo === 1) {
    return { error: 'Demo contributions cannot receive real maintainer approval or rejection.', status: 403 };
  }
  const authorRow = await db
    .prepare('SELECT is_demo FROM users WHERE id = ? LIMIT 1')
    .bind(target.user_id)
    .first<{ is_demo: number }>();
  if (authorRow?.is_demo === 1) {
    return { error: 'Contributions from demo accounts cannot receive real maintainer review.', status: 403 };
  }
  if (reviewerId === target.user_id) {
    return { error: 'Only a different project maintainer can review this contribution.', status: 403 };
  }

  const now = new Date().toISOString();
  const nextVerification = decision === 'approved' ? 'maintainer_approved' : 'self_reported';
  await db.batch([
    db
      .prepare(
        `UPDATE contributions
         SET verification_status = ?, review_status = ?, review_note = ?, reviewed_at = ?, reviewed_by_user_id = ?
         WHERE id = ? AND is_demo = 0`,
      )
      .bind(nextVerification, decision, reviewNote, now, reviewerId, target.id),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(
      db,
      project.id,
      reviewerId,
      decision === 'approved' ? 'approved' : 'reviewed',
      decision === 'approved' ? 'Approved a contributor record' : 'Requested revision on a contributor record',
      now,
    ),
    createNotificationStatement(
      db,
      target.user_id,
      'contribution_approval',
      decision === 'approved'
        ? `Your contribution in ${project.name} was approved by a maintainer.`
        : `A maintainer reviewed your contribution in ${project.name} and requested revisions.`,
      `/projects/${project.slug}`,
      now,
    ),
  ]);

  const updated = await getContributionInProject(db, target.id, project.id);
  return { contribution: mapContributionRow(updated!) };
}

export async function approveContribution(
  db: D1Database,
  project: ProjectRow,
  target: ContributionRow,
  reviewerId: string,
): Promise<{ contribution: ContributionRecord } | { error: string; status: number }> {
  return reviewContribution(db, project, target, reviewerId, 'approved', '');
}

// ---------------------------------------------------------------------------
// Community
// ---------------------------------------------------------------------------

async function hydrateCommunityPosts(
  db: D1Database,
  rows: CommunityPostRow[],
  viewerId: string | null,
): Promise<CommunityPost[]> {
  if (rows.length === 0) return [];
  const postIds = rows.map((r) => r.id);
  const placeholders = placeholderList(postIds.length);

  const [reactionsCountRes, viewerReactionsRes, commentsRes] = await Promise.all([
    db
      .prepare(
        `SELECT post_id, COUNT(*) AS cnt FROM community_post_reactions WHERE post_id IN (${placeholders}) GROUP BY post_id`,
      )
      .bind(...postIds)
      .all<{ post_id: string; cnt: number }>(),
    viewerId
      ? db
          .prepare(
            `SELECT post_id FROM community_post_reactions WHERE user_id = ? AND post_id IN (${placeholders})`,
          )
          .bind(viewerId, ...postIds)
          .all<{ post_id: string }>()
      : Promise.resolve({ results: [] as { post_id: string }[] }),
    db
      .prepare(
        `SELECT cpc.id, cpc.post_id, cpc.user_id, u.username, u.display_name, cpc.content, cpc.created_at
         FROM community_post_comments cpc
         JOIN users u ON u.id = cpc.user_id
         WHERE cpc.post_id IN (${placeholders})
         ORDER BY cpc.created_at ASC`,
      )
      .bind(...postIds)
      .all<CommunityCommentRow>(),
  ]);

  const countMap = new Map<string, number>();
  for (const r of reactionsCountRes.results) countMap.set(r.post_id, Number(r.cnt));
  const viewerReactedSet = new Set(viewerReactionsRes.results.map((r) => r.post_id));

  const commentsMap = new Map<string, CommunityPost['comments']>();
  for (const c of commentsRes.results) {
    const list = commentsMap.get(c.post_id) ?? [];
    list.push({
      id: c.id,
      userId: c.user_id,
      username: c.username,
      displayName: c.display_name,
      content: c.content,
      createdAt: c.created_at,
    });
    commentsMap.set(c.post_id, list);
  }

  return rows.map((post) => ({
    id: post.id,
    userId: post.user_id,
    username: post.username,
    displayName: post.display_name,
    projectId: post.project_id,
    projectSlug: post.project_slug,
    projectName: post.project_name,
    category: post.category,
    title: post.title,
    content: post.content,
    reactionsCount: countMap.get(post.id) ?? 0,
    viewerReacted: viewerId ? viewerReactedSet.has(post.id) : false,
    comments: commentsMap.get(post.id) ?? [],
    isDemo: post.is_demo === 1,
    createdAt: post.created_at,
  }));
}

export async function listCommunityPosts(
  db: D1Database,
  viewerId: string | null,
): Promise<CommunityPost[]> {
  const res = await db
    .prepare(
      `SELECT cp.id, cp.user_id, u.username, u.display_name,
              CASE WHEN p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL THEN cp.project_id ELSE NULL END AS project_id,
              CASE WHEN p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL THEN p.slug ELSE NULL END AS project_slug,
              CASE WHEN p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL THEN p.name ELSE NULL END AS project_name,
              cp.category, cp.title, cp.content, cp.is_demo, cp.created_at
       FROM community_posts cp
       JOIN users u ON u.id = cp.user_id
       LEFT JOIN projects p ON p.id = cp.project_id
       ORDER BY cp.created_at DESC
       LIMIT 100`,
    )
    .all<CommunityPostRow>();
  return hydrateCommunityPosts(db, res.results, viewerId);
}

async function getCommunityPostById(
  db: D1Database,
  postId: string,
  viewerId: string | null,
): Promise<CommunityPost | null> {
  const row = await db
    .prepare(
      `SELECT cp.id, cp.user_id, u.username, u.display_name, cp.project_id,
              p.slug AS project_slug, p.name AS project_name,
              cp.category, cp.title, cp.content, cp.is_demo, cp.created_at
       FROM community_posts cp
       JOIN users u ON u.id = cp.user_id
       LEFT JOIN projects p ON p.id = cp.project_id
       WHERE cp.id = ? LIMIT 1`,
    )
    .bind(postId)
    .first<CommunityPostRow>();
  if (!row) return null;
  const [hydrated] = await hydrateCommunityPosts(db, [row], viewerId);
  return hydrated ?? null;
}

export async function createCommunityPost(
  db: D1Database,
  userId: string,
  input: { title: string; content: string; category: CommunityCategory; projectId?: string | null },
): Promise<CommunityPost | { error: string; status: number }> {
  let linkedProjectId: string | null = null;
  if (input.projectId) {
    const project = await db
      .prepare('SELECT id, is_draft, owner_id FROM projects WHERE id = ? LIMIT 1')
      .bind(input.projectId)
      .first<{ id: string; is_draft: number; owner_id: string }>();
    if (!project || (project.is_draft === 1 && project.owner_id !== userId)) {
      return { error: 'Linked project not found.', status: 400 };
    }
    linkedProjectId = project.id;
  }

  const now = new Date().toISOString();
  const id = randomId('cp');

  await db
    .prepare(
      `INSERT INTO community_posts (
        id, user_id, project_id, category, title, content, reactions_count, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
    .bind(id, userId, linkedProjectId, input.category, input.title, input.content, now, now)
    .run();

  return (await getCommunityPostById(db, id, userId))!;
}

export async function toggleCommunityReaction(
  db: D1Database,
  postId: string,
  userId: string,
): Promise<CommunityPost | null> {
  const exists = await db
    .prepare('SELECT id FROM community_posts WHERE id = ? LIMIT 1')
    .bind(postId)
    .first<{ id: string }>();
  if (!exists) return null;

  const existingReaction = await db
    .prepare('SELECT id FROM community_post_reactions WHERE post_id = ? AND user_id = ? LIMIT 1')
    .bind(postId, userId)
    .first<{ id: string }>();

  if (existingReaction) {
    await db.batch([
      db.prepare('DELETE FROM community_post_reactions WHERE id = ?').bind(existingReaction.id),
      db
        .prepare(
          'UPDATE community_posts SET reactions_count = (SELECT COUNT(*) FROM community_post_reactions WHERE post_id = ?) WHERE id = ?',
        )
        .bind(postId, postId),
    ]);
  } else {
    await db.batch([
      db
        .prepare(
          'INSERT OR IGNORE INTO community_post_reactions (id, post_id, user_id, is_demo, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind(randomId('cpr'), postId, userId, new Date().toISOString()),
      db
        .prepare(
          'UPDATE community_posts SET reactions_count = (SELECT COUNT(*) FROM community_post_reactions WHERE post_id = ?) WHERE id = ?',
        )
        .bind(postId, postId),
    ]);
  }

  return getCommunityPostById(db, postId, userId);
}

export async function addCommunityComment(
  db: D1Database,
  postId: string,
  userId: string,
  content: string,
  authorDisplayName?: string,
): Promise<CommunityPost | null> {
  const post = await db
    .prepare('SELECT id, user_id, title FROM community_posts WHERE id = ? LIMIT 1')
    .bind(postId)
    .first<{ id: string; user_id: string; title: string }>();
  if (!post) return null;

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT INTO community_post_comments (id, post_id, user_id, content, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      )
      .bind(randomId('cpc'), postId, userId, content, now),
    db.prepare('UPDATE community_posts SET updated_at = ? WHERE id = ?').bind(now, postId),
  ];
  if (post.user_id !== userId) {
    statements.push(
      createNotificationStatement(
        db,
        post.user_id,
        'discussion_reply',
        `${authorDisplayName ?? 'Someone'} replied to your community post "${post.title}".`,
        '/community',
        now,
      ),
    );
  }
  await db.batch(statements);

  return getCommunityPostById(db, postId, userId);
}

export async function getRawCommunityPost(
  db: D1Database,
  postId: string,
): Promise<{ id: string; user_id: string; title: string; content: string; category: CommunityCategory } | null> {
  return db
    .prepare('SELECT id, user_id, title, content, category FROM community_posts WHERE id = ? LIMIT 1')
    .bind(postId)
    .first();
}

export async function updateCommunityPost(
  db: D1Database,
  postId: string,
  viewerId: string,
  patch: Partial<{ title: string; content: string; category: CommunityCategory }>,
): Promise<CommunityPost | null> {
  const existing = await getRawCommunityPost(db, postId);
  if (!existing) return null;
  await db
    .prepare('UPDATE community_posts SET title = ?, content = ?, category = ?, updated_at = ? WHERE id = ?')
    .bind(
      patch.title ?? existing.title,
      patch.content ?? existing.content,
      patch.category ?? existing.category,
      new Date().toISOString(),
      postId,
    )
    .run();
  return getCommunityPostById(db, postId, viewerId);
}

export async function deleteCommunityPost(db: D1Database, postId: string): Promise<void> {
  await db.prepare('DELETE FROM community_posts WHERE id = ?').bind(postId).run();
}

export async function getCommunityComment(
  db: D1Database,
  postId: string,
  commentId: string,
): Promise<{ id: string; user_id: string } | null> {
  return db
    .prepare('SELECT id, user_id FROM community_post_comments WHERE id = ? AND post_id = ? LIMIT 1')
    .bind(commentId, postId)
    .first<{ id: string; user_id: string }>();
}

export async function deleteCommunityComment(
  db: D1Database,
  postId: string,
  commentId: string,
  viewerId: string,
): Promise<CommunityPost | null> {
  await db.prepare('DELETE FROM community_post_comments WHERE id = ? AND post_id = ?').bind(commentId, postId).run();
  return getCommunityPostById(db, postId, viewerId);
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export async function createReport(
  db: D1Database,
  reporterId: string,
  input: { targetType: ReportTargetType; targetId: string; reason: string },
): Promise<{ id: string; status: string } | { error: string; status: number }> {
  const existing = await db
    .prepare(
      `SELECT id FROM reports WHERE reporter_id = ? AND reported_type = ? AND reported_id = ? AND status = 'open' LIMIT 1`,
    )
    .bind(reporterId, input.targetType, input.targetId)
    .first<{ id: string }>();
  if (existing) {
    return { error: 'You already submitted an open report for this item.', status: 409 };
  }
  const id = randomId('rep');
  await db
    .prepare(
      `INSERT INTO reports (id, reporter_id, reported_type, reported_id, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`,
    )
    .bind(id, reporterId, input.targetType, input.targetId, input.reason, new Date().toISOString())
    .run();
  return { id, status: 'open' };
}

// ---------------------------------------------------------------------------
// Users, Dashboard, Notifications & Search
// ---------------------------------------------------------------------------

export async function getUserProfileData(db: D1Database, username: string) {
  const rawUser = await db
    .prepare('SELECT * FROM users WHERE username = ? AND deactivated_at IS NULL LIMIT 1')
    .bind(username)
    .first<UserRow>();
  if (!rawUser) return null;
  const user = await attachLinkedGithubIdentity(db, rawUser);

  const [projectsRes, contributionsRes, rolesRes] = await Promise.all([
    db
      .prepare(
        `SELECT DISTINCT p.*, ou.display_name AS owner_name, ou.username AS owner_username
         FROM projects p
         JOIN users ou ON ou.id = p.owner_id
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.membership_status = 'active'
         WHERE p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL AND (p.owner_id = ? OR pm.id IS NOT NULL)
         ORDER BY p.last_activity_at DESC`,
      )
      .bind(user.id, user.id)
      .all<ProjectRow>(),
    db
      .prepare(
        `SELECT c.*, p.slug AS project_slug, p.name AS project_name,
                au.username, au.display_name, ru.display_name AS reviewed_by_name
         FROM contributions c
         JOIN projects p ON p.id = c.project_id
         JOIN users au ON au.id = c.user_id
         LEFT JOIN users ru ON ru.id = c.reviewed_by_user_id
         WHERE c.user_id = ? AND p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL
         ORDER BY c.created_at DESC`,
      )
      .bind(user.id)
      .all<ContributionRow>(),
    db
      .prepare(
        `SELECT p.name AS project_name, p.slug AS project_slug, pm.role, pm.joined_at
         FROM project_members pm
         JOIN projects p ON p.id = pm.project_id
         WHERE pm.user_id = ? AND pm.membership_status = 'active' AND p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL
         ORDER BY pm.joined_at DESC`,
      )
      .bind(user.id)
      .all<{ project_name: string; project_slug: string; role: MemberRole; joined_at: string }>(),
  ]);

  const projects = await hydrateProjectSummaries(db, projectsRes.results, null);

  return {
    user: toPublicUser(user),
    projects,
    contributions: contributionsRes.results.map(mapContributionRow),
    roles: rolesRes.results.map((r) => ({
      projectName: r.project_name,
      projectSlug: r.project_slug,
      role: r.role,
      joinedAt: r.joined_at,
    })),
  };
}

export async function updateUserProfile(
  db: D1Database,
  userId: string,
  patch: {
    displayName: string;
    bio: string;
    location: string;
    availability: 'open' | 'selective' | 'busy';
    skills: string[];
    interests: string[];
  },
): Promise<PublicUser | null> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE users
       SET display_name = ?, bio = ?, location = ?, availability = ?,
           skills_json = ?, interests_json = ?, updated_at = ?
       WHERE id = ? AND is_demo = 0`,
    )
    .bind(
      patch.displayName,
      patch.bio,
      patch.location,
      patch.availability,
      JSON.stringify(patch.skills),
      JSON.stringify(patch.interests),
      now,
      userId,
    )
    .run();

  const updated = await db.prepare('SELECT * FROM users WHERE id = ? LIMIT 1').bind(userId).first<UserRow>();
  return updated ? toPublicUser(await attachLinkedGithubIdentity(db, updated)) : null;
}

export async function listNotifications(db: D1Database, userId: string): Promise<NotificationItem[]> {
  const res = await db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .bind(userId)
    .all<NotificationRow>();
  return res.results.map(toNotificationItem);
}

export async function markNotificationRead(
  db: D1Database,
  userId: string,
  notificationId: string,
): Promise<void> {
  await db
    .prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL')
    .bind(new Date().toISOString(), notificationId, userId)
    .run();
}

export async function markAllNotificationsRead(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
    .bind(new Date().toISOString(), userId)
    .run();
}

export async function getDashboardData(db: D1Database, user: UserRow) {
  const [
    createdRes,
    joinedRes,
    assignedTasksRes,
    bookmarkedRes,
    notifications,
    contributionsRes,
    pendingRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
         FROM projects p
         JOIN users u ON u.id = p.owner_id
         WHERE p.owner_id = ?
         ORDER BY p.last_activity_at DESC`,
      )
      .bind(user.id)
      .all<ProjectRow>(),
    db
      .prepare(
        `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
         FROM projects p
         JOIN users u ON u.id = p.owner_id
         JOIN project_members pm ON pm.project_id = p.id
         WHERE pm.user_id = ? AND pm.membership_status = 'active' AND p.owner_id != ?
         ORDER BY p.last_activity_at DESC`,
      )
      .bind(user.id, user.id)
      .all<ProjectRow>(),
    db
      .prepare(
        `SELECT pt.*, p.name AS project_name, p.slug AS project_slug
         FROM project_tasks pt
         JOIN projects p ON p.id = pt.project_id
         WHERE pt.assigned_user_id = ?
         ORDER BY pt.updated_at DESC`,
      )
      .bind(user.id)
      .all<
        {
          id: string;
          project_id: string;
          creator_id: string;
          assigned_user_id: string | null;
          title: string;
          description: string;
          difficulty: DifficultyLevel;
          status: TaskStatus;
          priority: TaskPriority;
          labels_json: string;
          created_at: string;
          updated_at: string;
          project_name: string;
          project_slug: string;
        }
      >(),
    db
      .prepare(
        `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
         FROM bookmarks b
         JOIN projects p ON p.id = b.project_id
         JOIN users u ON u.id = p.owner_id
         WHERE b.user_id = ?
         ORDER BY b.created_at DESC`,
      )
      .bind(user.id)
      .all<ProjectRow>(),
    listNotifications(db, user.id),
    db
      .prepare(
        `SELECT c.*, p.slug AS project_slug, p.name AS project_name,
                au.username, au.display_name, ru.display_name AS reviewed_by_name
         FROM contributions c
         JOIN projects p ON p.id = c.project_id
         JOIN users au ON au.id = c.user_id
         LEFT JOIN users ru ON ru.id = c.reviewed_by_user_id
         WHERE c.user_id = ?
         ORDER BY c.created_at DESC`,
      )
      .bind(user.id)
      .all<ContributionRow>(),
    db
      .prepare(
        `SELECT pm.id, pm.project_id, p.name AS project_name, p.slug AS project_slug,
                pm.user_id, u.display_name, u.username, u.skills_json, pm.request_message, pm.request_skills
         FROM project_members pm
         JOIN projects p ON p.id = pm.project_id
         JOIN users u ON u.id = pm.user_id
         WHERE pm.membership_status = 'pending'
           AND (
             p.owner_id = ?
             OR EXISTS (
               SELECT 1 FROM project_members mm
               WHERE mm.project_id = p.id AND mm.user_id = ? AND mm.membership_status = 'active' AND mm.role IN ('owner', 'maintainer')
             )
           )
         ORDER BY pm.joined_at ASC`,
      )
      .bind(user.id, user.id)
      .all<{
        id: string;
        project_id: string;
        project_name: string;
        project_slug: string;
        user_id: string;
        display_name: string;
        username: string;
        skills_json: string;
        request_message: string;
        request_skills: string;
      }>(),
  ]);

  const [createdProjects, joinedProjects, bookmarkedProjects] = await Promise.all([
    hydrateProjectSummaries(db, createdRes.results, user.id),
    hydrateProjectSummaries(db, joinedRes.results, user.id),
    hydrateProjectSummaries(db, bookmarkedRes.results, user.id),
  ]);

  const activeProjectIds = [
    ...createdProjects.filter((p) => !p.archivedAt).map((p) => p.id),
    ...joinedProjects.filter((p) => !p.archivedAt).map((p) => p.id),
  ];
  let upcomingMilestones: Array<ProjectMilestone & { projectName: string; projectSlug: string }> = [];
  if (activeProjectIds.length > 0) {
    const msRes = await db
      .prepare(
        `SELECT ms.id, ms.project_id, ms.title, ms.description, ms.due_date, ms.status,
                p.name AS project_name, p.slug AS project_slug
         FROM project_milestones ms
         JOIN projects p ON p.id = ms.project_id
         WHERE ms.project_id IN (${placeholderList(activeProjectIds.length)}) AND ms.status != 'completed'
         ORDER BY CASE WHEN ms.due_date IS NULL THEN 1 ELSE 0 END, ms.due_date ASC
         LIMIT 6`,
      )
      .bind(...activeProjectIds)
      .all<ProjectMilestoneRow & { project_name: string; project_slug: string }>();
    upcomingMilestones = msRes.results.map((ms) => ({
      id: ms.id,
      projectId: ms.project_id,
      title: ms.title,
      description: ms.description,
      dueDate: ms.due_date,
      status: ms.status,
      projectName: ms.project_name,
      projectSlug: ms.project_slug,
    }));
  }

  return {
    user: toPublicUser(user),
    createdProjects,
    joinedProjects,
    assignedTasks: assignedTasksRes.results.map((t) => ({
      id: t.id,
      projectId: t.project_id,
      creatorId: t.creator_id,
      assignedUserId: t.assigned_user_id,
      title: t.title,
      description: t.description,
      difficulty: t.difficulty,
      status: t.status,
      priority: t.priority,
      labels: parseStringArray(t.labels_json),
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      projectName: t.project_name,
      projectSlug: t.project_slug,
    })),
    bookmarkedProjects,
    notifications,
    contributions: contributionsRes.results.map(mapContributionRow),
    pendingRequests: pendingRes.results.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      projectName: r.project_name,
      projectSlug: r.project_slug,
      userId: r.user_id,
      displayName: r.display_name,
      username: r.username,
      skills: parseStringArray(r.skills_json),
      requestMessage: r.request_message ?? '',
      requestSkills: r.request_skills ?? '',
    })),
    upcomingMilestones,
  };
}

export async function searchAll(
  db: D1Database,
  rawQuery: string,
  viewerId: string | null,
): Promise<SearchResults> {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { projects: [], users: [], discussions: [], communityPosts: [] };
  }

  const like = `%${escapeLike(trimmed)}%`;
  const [projectsRes, usersRes, discussionsRes, communityRes] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
         FROM projects p
         JOIN users u ON u.id = p.owner_id
         WHERE p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL
           AND (
             p.name LIKE ? ESCAPE '\\'
             OR p.short_description LIKE ? ESCAPE '\\'
             OR p.category LIKE ? ESCAPE '\\'
             OR EXISTS (
               SELECT 1 FROM project_skills ps WHERE ps.project_id = p.id AND ps.skill_name LIKE ? ESCAPE '\\'
             )
           )
         ORDER BY p.last_activity_at DESC
         LIMIT 8`,
      )
      .bind(like, like, like, like)
      .all<ProjectRow>(),
    db
      .prepare(
        `SELECT * FROM users
         WHERE deactivated_at IS NULL
           AND (
             display_name LIKE ? ESCAPE '\\'
             OR username LIKE ? ESCAPE '\\'
             OR bio LIKE ? ESCAPE '\\'
             OR skills_json LIKE ? ESCAPE '\\'
             OR interests_json LIKE ? ESCAPE '\\'
           )
         LIMIT 6`,
      )
      .bind(like, like, like, like, like)
      .all<UserRow>(),
    db
      .prepare(
        `SELECT pd.id, p.slug AS project_slug, p.name AS project_name, pd.title, pd.kind, pd.created_at
         FROM project_discussions pd
         JOIN projects p ON p.id = pd.project_id
         WHERE p.is_draft = 0 AND p.visibility = 'public' AND p.archived_at IS NULL
           AND (pd.title LIKE ? ESCAPE '\\' OR pd.content LIKE ? ESCAPE '\\')
         ORDER BY pd.updated_at DESC
         LIMIT 6`,
      )
      .bind(like, like)
      .all<{
        id: string;
        project_slug: string;
        project_name: string;
        title: string;
        kind: DiscussionKind;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT cp.id, cp.title, cp.category, u.display_name, u.username, cp.created_at
         FROM community_posts cp
         JOIN users u ON u.id = cp.user_id
         WHERE cp.title LIKE ? ESCAPE '\\' OR cp.content LIKE ? ESCAPE '\\'
         ORDER BY cp.created_at DESC
         LIMIT 6`,
      )
      .bind(like, like)
      .all<{
        id: string;
        title: string;
        category: CommunityCategory;
        display_name: string;
        username: string;
        created_at: string;
      }>(),
  ]);

  const projects = await hydrateProjectSummaries(db, projectsRes.results, viewerId);

  return {
    projects,
    users: usersRes.results.map(toPublicUser),
    discussions: discussionsRes.results.map((d) => ({
      id: d.id,
      projectSlug: d.project_slug,
      projectName: d.project_name,
      title: d.title,
      kind: d.kind,
      createdAt: d.created_at,
    })),
    communityPosts: communityRes.results.map((p) => ({
      id: p.id,
      title: p.title,
      category: p.category,
      displayName: p.display_name,
      username: p.username,
      createdAt: p.created_at,
    })),
  };
}
