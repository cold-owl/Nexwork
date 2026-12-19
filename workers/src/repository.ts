import { evaluateMaturityLevel } from '../../src/lib/permissions.ts';
import { slugifyProjectName } from '../../src/lib/validation.ts';
import type {
  CommunityCategory,
  CommunityPost,
  ContributionRecord,
  ContributionType,
  DifficultyLevel,
  DiscussionComment,
  DiscussionKind,
  MemberRole,
  MembershipStatus,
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
  SearchResults,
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
    joinedAt: row.joined_at,
  };
}

function mapTaskRow(row: ProjectTaskRow): ProjectTask {
  return {
    id: row.id,
    projectId: row.project_id,
    creatorId: row.creator_id,
    assignedUserId: row.assigned_user_id,
    assignedUserName: row.assigned_user_name,
    assignedUsername: row.assigned_username,
    title: row.title,
    description: row.description,
    difficulty: row.difficulty,
    status: row.status,
    priority: row.priority,
    labels: parseStringArray(row.labels_json),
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

  if (!user || user.is_demo === 1) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(session.id).run();
    return null;
  }

  // Opportunistically record session recency
  await db
    .prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), session.id)
    .run();

  return user;
}

export async function revokeSession(db: D1Database, token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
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

  if (!user || user.is_demo === 1 || !user.password_hash) {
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
    technologies: techMap.get(row.id) ?? [],
    requiredRoles: roleMap.get(row.id) ?? [],
    contributorCount: memberCountMap.get(row.id) ?? 0,
    openTaskCount: taskCountMap.get(row.id) ?? 0,
    bannerUrl: row.banner_url,
    isDraft: row.is_draft === 1,
    isDemo: row.is_demo === 1,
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
     WHERE p.is_draft = 0 AND p.visibility = 'public'`,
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
              pm.role, pm.membership_status, pm.joined_at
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

  const [summary] = await hydrateProjectSummaries(db, [row], viewerId);
  const [membersRes, tasksRes, milestonesRes, discussionsRes, contributionsRes, activityRes] =
    await Promise.all([
      db
        .prepare(
          `SELECT pm.id, pm.project_id, pm.user_id, u.username, u.display_name, u.skills_json,
                  pm.role, pm.membership_status, pm.joined_at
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
    ]);

  const discussionIds = discussionsRes.results.map((d) => d.id);
  const commentsByDiscussion = new Map<string, DiscussionComment[]>();
  if (discussionIds.length > 0) {
    const commentRes = await db
      .prepare(
        `SELECT dc.id, dc.discussion_id, dc.user_id, u.username, u.display_name, dc.content, dc.created_at
         FROM discussion_comments dc
         JOIN users u ON u.id = dc.user_id
         WHERE dc.discussion_id IN (${placeholderList(discussionIds.length)})
         ORDER BY dc.created_at ASC`,
      )
      .bind(...discussionIds)
      .all<DiscussionCommentRow>();

    for (const c of commentRes.results) {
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
  }

  const members = membersRes.results.map(mapMemberRow);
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

  const viewerMembership = viewerId ? members.find((m) => m.userId === viewerId) ?? null : null;

  return {
    ...summary,
    fullDescription: row.full_description,
    gettingStarted: row.getting_started,
    goals: parseStringArray(row.goals_json),
    contributionGuidelines: row.contribution_guidelines,
    codeOfConduct: row.code_of_conduct,
    visibility: row.visibility,
    members,
    tasks: tasksRes.results.map(mapTaskRow),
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

  if (input.initialMilestoneTitle?.trim()) {
    statements.push(
      db
        .prepare(
          `INSERT INTO project_milestones (id, project_id, title, description, due_date, status, is_demo)
           VALUES (?, ?, ?, 'Initial project milestone defined at creation.', NULL, 'planned', 0)`,
        )
        .bind(randomId('ms'), projectId, input.initialMilestoneTitle.trim()),
    );
  }

  if (input.initialTaskTitle?.trim()) {
    statements.push(
      db
        .prepare(
          `INSERT INTO project_tasks (
            id, project_id, creator_id, assigned_user_id, title, description,
            difficulty, status, priority, labels_json, is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, 'Starter task created with the project.', ?, 'open', 'medium', ?, 0, ?, ?)`,
        )
        .bind(
          randomId('t'),
          projectId,
          ownerId,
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
): Promise<{ status: MembershipStatus }> {
  const existing = await db
    .prepare('SELECT membership_status FROM project_members WHERE project_id = ? AND user_id = ? LIMIT 1')
    .bind(project.id, applicant.id)
    .first<{ membership_status: MembershipStatus }>();

  if (existing) {
    return { status: existing.membership_status };
  }

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO project_members (id, project_id, user_id, role, membership_status, is_demo, joined_at)
         VALUES (?, ?, ?, 'contributor', 'pending', 0, ?)`,
      )
      .bind(randomId('m'), project.id, applicant.id, now),
    createNotificationStatement(
      db,
      project.owner_id,
      'invitation',
      `${applicant.display_name} requested to join ${project.name}.`,
      `/projects/${project.slug}`,
      now,
    ),
    await addActivityStatement(db, project.id, applicant.id, 'requested', 'Requested to join the project team', now),
  ]);

  return { status: 'pending' };
}

export async function updateMemberStatus(
  db: D1Database,
  project: ProjectRow,
  targetUserId: string,
  status: 'active' | 'declined',
  actorId: string,
): Promise<ProjectMember | null> {
  const existing = await db
    .prepare('SELECT id FROM project_members WHERE project_id = ? AND user_id = ? LIMIT 1')
    .bind(project.id, targetUserId)
    .first<{ id: string }>();
  if (!existing) return null;

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE project_members SET membership_status = ? WHERE id = ?')
      .bind(status, existing.id),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    createNotificationStatement(
      db,
      targetUserId,
      'invitation',
      status === 'active'
        ? `Your request to join ${project.name} was approved.`
        : `Your membership status in ${project.name} changed to ${status}.`,
      `/projects/${project.slug}`,
      now,
    ),
    await addActivityStatement(db, project.id, actorId, 'membership', `Updated collaborator status to ${status}`, now),
  ]);

  await recomputeProjectMaturity(db, project.id);
  return getMembership(db, project.id, targetUserId);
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
  },
): Promise<ProjectTask> {
  const now = new Date().toISOString();
  const id = randomId('t');

  await db.batch([
    db
      .prepare(
        `INSERT INTO project_tasks (
          id, project_id, creator_id, assigned_user_id, title, description,
          difficulty, status, priority, labels_json, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'open', ?, ?, 0, ?, ?)`,
      )
      .bind(
        id,
        project.id,
        creatorId,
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
    title: input.title,
    description: input.description,
    difficulty: input.difficulty,
    status: 'open',
    priority: input.priority,
    labels: input.labels,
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
  return row ? mapTaskRow(row) : null;
}

export async function updateTask(
  db: D1Database,
  project: ProjectRow,
  existingTask: ProjectTask,
  actorId: string,
  patch: { status: TaskStatus; assignedUserId?: string | null },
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

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db
      .prepare('UPDATE project_tasks SET status = ?, assigned_user_id = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .bind(patch.status, nextAssignee, now, existingTask.id, project.id),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(
      db,
      project.id,
      actorId,
      'task_updated',
      `Moved "${existingTask.title}" to ${patch.status.replace('_', ' ')}`,
      now,
    ),
  ];

  if (patch.assignedUserId && patch.assignedUserId !== actorId) {
    statements.push(
      createNotificationStatement(
        db,
        patch.assignedUserId,
        'task_assignment',
        `You were assigned "${existingTask.title}" in ${project.name}.`,
        `/projects/${project.slug}`,
        now,
      ),
    );
  }

  await db.batch(statements);
  return (await getTaskInProject(db, project.id, existingTask.id))!;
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

export async function approveContribution(
  db: D1Database,
  project: ProjectRow,
  target: ContributionRow,
  reviewerId: string,
): Promise<{ contribution: ContributionRecord } | { error: string; status: number }> {
  if (target.is_demo === 1) {
    return { error: 'Demo contributions cannot receive real maintainer approval.', status: 403 };
  }
  const authorRow = await db
    .prepare('SELECT is_demo FROM users WHERE id = ? LIMIT 1')
    .bind(target.user_id)
    .first<{ is_demo: number }>();
  if (authorRow?.is_demo === 1) {
    return { error: 'Contributions from demo accounts cannot receive real maintainer approval.', status: 403 };
  }
  if (reviewerId === target.user_id) {
    return { error: 'Only a different project maintainer can approve this contribution.', status: 403 };
  }

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE contributions
         SET verification_status = 'maintainer_approved', reviewed_by_user_id = ?
         WHERE id = ? AND is_demo = 0`,
      )
      .bind(reviewerId, target.id),
    db
      .prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, project.id),
    await addActivityStatement(db, project.id, reviewerId, 'approved', 'Approved a contributor record', now),
    createNotificationStatement(
      db,
      target.user_id,
      'contribution_approval',
      `Your contribution in ${project.name} was approved by a maintainer.`,
      `/projects/${project.slug}`,
      now,
    ),
  ]);

  const updated = await getContributionInProject(db, target.id, project.id);
  return { contribution: mapContributionRow(updated!) };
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
      `SELECT cp.id, cp.user_id, u.username, u.display_name, cp.project_id,
              p.slug AS project_slug, p.name AS project_name,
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
): Promise<CommunityPost | null> {
  const exists = await db
    .prepare('SELECT id FROM community_posts WHERE id = ? LIMIT 1')
    .bind(postId)
    .first<{ id: string }>();
  if (!exists) return null;

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        'INSERT INTO community_post_comments (id, post_id, user_id, content, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      )
      .bind(randomId('cpc'), postId, userId, content, now),
    db.prepare('UPDATE community_posts SET updated_at = ? WHERE id = ?').bind(now, postId),
  ]);

  return getCommunityPostById(db, postId, userId);
}

// ---------------------------------------------------------------------------
// Users, Dashboard, Notifications & Search
// ---------------------------------------------------------------------------

export async function getUserProfileData(db: D1Database, username: string) {
  const user = await db
    .prepare('SELECT * FROM users WHERE username = ? LIMIT 1')
    .bind(username)
    .first<UserRow>();
  if (!user) return null;

  const [projectsRes, contributionsRes, rolesRes] = await Promise.all([
    db
      .prepare(
        `SELECT DISTINCT p.*, ou.display_name AS owner_name, ou.username AS owner_username
         FROM projects p
         JOIN users ou ON ou.id = p.owner_id
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.membership_status = 'active'
         WHERE p.is_draft = 0 AND p.visibility = 'public' AND (p.owner_id = ? OR pm.id IS NOT NULL)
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
         WHERE c.user_id = ?
         ORDER BY c.created_at DESC`,
      )
      .bind(user.id)
      .all<ContributionRow>(),
    db
      .prepare(
        `SELECT p.name AS project_name, p.slug AS project_slug, pm.role, pm.joined_at
         FROM project_members pm
         JOIN projects p ON p.id = pm.project_id
         WHERE pm.user_id = ? AND pm.membership_status = 'active' AND p.is_draft = 0 AND p.visibility = 'public'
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
  return updated ? toPublicUser(updated) : null;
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
                pm.user_id, u.display_name, u.username, u.skills_json
         FROM project_members pm
         JOIN projects p ON p.id = pm.project_id
         JOIN users u ON u.id = pm.user_id
         WHERE pm.membership_status = 'pending' AND p.owner_id = ?
         ORDER BY pm.joined_at ASC`,
      )
      .bind(user.id)
      .all<{
        id: string;
        project_id: string;
        project_name: string;
        project_slug: string;
        user_id: string;
        display_name: string;
        username: string;
        skills_json: string;
      }>(),
  ]);

  const [createdProjects, joinedProjects, bookmarkedProjects] = await Promise.all([
    hydrateProjectSummaries(db, createdRes.results, user.id),
    hydrateProjectSummaries(db, joinedRes.results, user.id),
    hydrateProjectSummaries(db, bookmarkedRes.results, user.id),
  ]);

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
    })),
  };
}

export async function searchAll(
  db: D1Database,
  rawQuery: string,
  viewerId: string | null,
): Promise<SearchResults> {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { projects: [], users: [], discussions: [] };
  }

  const like = `%${escapeLike(trimmed)}%`;
  const [projectsRes, usersRes, discussionsRes] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, u.display_name AS owner_name, u.username AS owner_username
         FROM projects p
         JOIN users u ON u.id = p.owner_id
         WHERE p.is_draft = 0 AND p.visibility = 'public'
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
         WHERE display_name LIKE ? ESCAPE '\\'
            OR username LIKE ? ESCAPE '\\'
            OR bio LIKE ? ESCAPE '\\'
            OR skills_json LIKE ? ESCAPE '\\'
            OR interests_json LIKE ? ESCAPE '\\'
         LIMIT 6`,
      )
      .bind(like, like, like, like, like)
      .all<UserRow>(),
    db
      .prepare(
        `SELECT pd.id, p.slug AS project_slug, p.name AS project_name, pd.title, pd.kind, pd.created_at
         FROM project_discussions pd
         JOIN projects p ON p.id = pd.project_id
         WHERE p.is_draft = 0 AND p.visibility = 'public'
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
  };
}
