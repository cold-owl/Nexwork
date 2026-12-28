import crypto from 'node:crypto';
import type {
  CommunityPost,
  ContributionRecord,
  ContributionReviewStatus,
  MemberRole,
  MembershipStatus,
  MilestoneStatus,
  NotificationItem,
  ProjectDetail,
  ProjectDiscussion,
  ProjectMember,
  ProjectMilestone,
  ProjectSummary,
  ProjectTask,
  PublicUser,
  ReportTargetType,
  SearchResults,
  TaskComment,
} from '../src/types/domain.ts';
import { evaluateMaturityLevel } from '../src/lib/permissions.ts';
import { slugifyProjectName } from '../src/lib/validation.ts';
import { createSeedDatabase } from './seedData.ts';
import type {
  SeedDatabase,
  StoredContribution,
  StoredProject,
  StoredUser,
} from './seedData.ts';

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export class PreviewStore {
  private readonly db: SeedDatabase;

  constructor() {
    this.db = createSeedDatabase();
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private readonly SCRYPT_N = 16384;
  private readonly SCRYPT_R = 8;
  private readonly SCRYPT_P = 1;
  private readonly SCRYPT_KEYLEN = 64;

  private deriveScryptAsync(
    password: string,
    salt: string,
    keylen = this.SCRYPT_KEYLEN,
    options: crypto.ScryptOptions = { N: this.SCRYPT_N, r: this.SCRYPT_R, p: this.SCRYPT_P },
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey as Buffer);
      });
    });
  }

  needsPasswordRehash(storedHash: string | null): boolean {
    if (!storedHash) return false;
    return !storedHash.startsWith(`scrypt$N=${this.SCRYPT_N},r=${this.SCRYPT_R},p=${this.SCRYPT_P}$`);
  }

  async hashPassword(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = await this.deriveScryptAsync(password, salt);
    return `scrypt$N=${this.SCRYPT_N},r=${this.SCRYPT_R},p=${this.SCRYPT_P}$${salt}$${derived.toString('hex')}`;
  }

  async verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
    if (!storedHash) return false;
    if (storedHash.startsWith('scrypt$')) {
      const parts = storedHash.split('$');
      if (parts.length !== 4) return false;
      const paramStr = parts[1];
      const salt = parts[2];
      const expectedHex = parts[3];
      if (!paramStr || !salt || !expectedHex) return false;
      const match = paramStr.match(/^N=(\d+),r=(\d+),p=(\d+)$/);
      if (!match) return false;
      const N = Number(match[1]);
      const r = Number(match[2]);
      const p = Number(match[3]);
      if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || N < 1024 || r < 1 || p < 1) {
        return false;
      }
      const expected = Buffer.from(expectedHex, 'hex');
      if (expected.length === 0) return false;
      const derived = await this.deriveScryptAsync(password, salt, expected.length, { N, r, p });
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }
    // Backward-compatible verification for legacy `<salt>:<hex>` hashes
    if (!storedHash.includes(':')) return false;
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length === 0) return false;
    const derived = await this.deriveScryptAsync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  toPublicUser(user: StoredUser): PublicUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      location: user.location,
      avatarUrl: user.avatarUrl,
      githubUsername: user.githubUsername,
      githubUrl: user.githubUrl,
      availability: user.availability,
      platformRole: user.platformRole,
      skills: user.skills,
      interests: user.interests,
      // Defense-in-depth: demo accounts can never surface as email-verified
      emailVerified: !user.isDemo && user.emailVerified,
      isDemo: user.isDemo,
      createdAt: user.createdAt,
    };
  }

  findUserById(id: string): StoredUser | undefined {
    return this.db.users.find((u) => u.id === id);
  }

  findUserByUsername(username: string): StoredUser | undefined {
    const normalized = username.toLowerCase();
    return this.db.users.find((u) => u.username.toLowerCase() === normalized && !u.deactivatedAt);
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const normalized = email.toLowerCase();
    return this.db.users.find((u) => u.email.toLowerCase() === normalized);
  }

  async registerUser(input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    skills: string[];
  }): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
    if (this.findUserByEmail(input.email)) {
      return { error: 'An account with this email already exists.', status: 409 };
    }
    if (this.db.users.some((u) => u.username.toLowerCase() === input.username.toLowerCase())) {
      return { error: 'That username is already taken.', status: 409 };
    }

    const now = new Date().toISOString();
    const passwordHash = await this.hashPassword(input.password);
    const user: StoredUser = {
      id: `u-${crypto.randomUUID()}`,
      username: input.username.toLowerCase(),
      email: input.email.toLowerCase(),
      passwordHash,
      displayName: input.displayName,
      bio: '',
      location: '',
      avatarUrl: null,
      githubUsername: null,
      githubUrl: null,
      availability: 'open',
      platformRole: 'user',
      skills: input.skills,
      interests: [],
      emailVerified: false,
      isDemo: false,
      deactivatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.users.push(user);

    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: user.id,
      type: 'system',
      content: 'Welcome. Complete your profile skills or explore projects looking for contributors.',
      linkPath: `/u/${user.username}`,
      readAt: null,
      createdAt: now,
    });

    const token = this.createSession(user.id);
    return { user: this.toPublicUser(user), token };
  }

  async authenticateUser(email: string, password: string): Promise<{ user: PublicUser; token: string } | null> {
    const user = this.findUserByEmail(email);
    if (!user || user.isDemo || user.deactivatedAt) {
      return null;
    }
    const ok = await this.verifyPassword(password, user.passwordHash);
    if (!ok) {
      return null;
    }
    // Transparent migration of legacy `<salt>:<hex>` hashes to versioned scrypt format
    if (this.needsPasswordRehash(user.passwordHash)) {
      user.passwordHash = await this.hashPassword(password);
      user.updatedAt = new Date().toISOString();
    }
    const token = this.createSession(user.id);
    return { user: this.toPublicUser(user), token };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    keepToken?: string,
  ): Promise<{ ok: true } | { error: string; status: number }> {
    const user = this.findUserById(userId);
    if (!user || user.isDemo || user.deactivatedAt) {
      return { error: 'Account cannot change password.', status: 403 };
    }
    if (!(await this.verifyPassword(currentPassword, user.passwordHash))) {
      return { error: 'Current password is incorrect.', status: 401 };
    }
    user.passwordHash = await this.hashPassword(newPassword);
    user.updatedAt = new Date().toISOString();
    // Revoke other active sessions after credential change
    const keepHash = keepToken ? this.hashToken(keepToken) : null;
    this.db.sessions = this.db.sessions.filter(
      (s) => s.userId !== userId || (keepHash !== null && s.tokenHash === keepHash),
    );
    return { ok: true };
  }

  revokeAllSessions(userId: string): void {
    this.db.sessions = this.db.sessions.filter((s) => s.userId !== userId);
  }

  async resetPasswordByUserId(userId: string, newPassword: string): Promise<{ ok: true } | { error: string; status: number }> {
    const user = this.findUserById(userId);
    if (!user || user.isDemo || user.deactivatedAt) {
      return { error: 'Account cannot reset password.', status: 403 };
    }
    user.passwordHash = await this.hashPassword(newPassword);
    user.updatedAt = new Date().toISOString();
    this.revokeAllSessions(userId);
    return { ok: true };
  }

  markEmailVerified(userId: string): { ok: true } | { error: string; status: number } {
    const user = this.findUserById(userId);
    if (!user || user.isDemo || user.deactivatedAt) {
      return { error: 'Account cannot be verified.', status: 403 };
    }
    user.emailVerified = true;
    user.updatedAt = new Date().toISOString();
    return { ok: true };
  }

  async deactivateAccount(
    userId: string,
    password: string,
  ): Promise<{ ok: true } | { error: string; status: number }> {
    const user = this.findUserById(userId);
    if (!user || user.isDemo) {
      return { error: 'This account cannot be deactivated.', status: 403 };
    }
    if (!(await this.verifyPassword(password, user.passwordHash))) {
      return { error: 'Password is incorrect.', status: 401 };
    }
    const now = new Date().toISOString();
    user.deactivatedAt = now;
    user.updatedAt = now;
    this.revokeAllSessions(userId);
    return { ok: true };
  }

  createSession(userId: string): string {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.sessions.push({
      id: `s-${crypto.randomUUID()}`,
      userId,
      tokenHash: this.hashToken(token),
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
      createdAt: new Date(now).toISOString(),
    });
    return token;
  }

  resolveSession(token: string | undefined): StoredUser | null {
    if (!token) return null;
    return this.resolveSessionByHash(this.hashToken(token));
  }

  resolveSessionByHash(tokenHash: string | undefined): StoredUser | null {
    if (!tokenHash) return null;
    const session = this.db.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    if (Date.parse(session.expiresAt) < Date.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.id !== session.id);
      return null;
    }
    const user = this.findUserById(session.userId);
    if (!user || user.deactivatedAt) {
      this.db.sessions = this.db.sessions.filter((s) => s.id !== session.id);
      return null;
    }
    return user;
  }

  revokeSession(token: string | undefined): void {
    if (!token) return;
    const tokenHash = this.hashToken(token);
    this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== tokenHash);
  }

  updateUserProfile(
    userId: string,
    patch: {
      displayName: string;
      bio: string;
      location: string;
      availability: 'open' | 'selective' | 'busy';
      skills: string[];
      interests: string[];
    },
  ): PublicUser | null {
    const user = this.findUserById(userId);
    if (!user || user.deactivatedAt) return null;
    user.displayName = patch.displayName;
    user.bio = patch.bio;
    user.location = patch.location;
    user.availability = patch.availability;
    user.skills = patch.skills;
    user.interests = patch.interests;
    user.updatedAt = new Date().toISOString();
    return this.toPublicUser(user);
  }

  recomputeProjectMaturity(project: StoredProject): void {
    const activeMembers = this.db.members.filter(
      (m) => m.projectId === project.id && m.membershipStatus === 'active',
    );
    const maintainers = activeMembers.filter((m) => m.role === 'owner' || m.role === 'maintainer');
    const tasks = this.db.tasks.filter((t) => t.projectId === project.id);
    const milestones = this.db.milestones.filter((ms) => ms.projectId === project.id);

    project.maturityLevel = evaluateMaturityLevel({
      hasRepository: Boolean(project.repositoryUrl) || project.projectType === 'existing_repo',
      activeMaintainerCount: maintainers.length,
      hasContributionGuidelines: project.contributionGuidelines.trim().length > 0,
      hasCodeOfConduct: project.codeOfConduct.trim().length > 0,
      completedMilestoneCount: milestones.filter((ms) => ms.status === 'completed').length,
      openOrCompletedTaskCount: tasks.length,
      contributorCount: activeMembers.length,
    });
  }

  toProjectSummary(project: StoredProject, viewerId?: string | null): ProjectSummary {
    const owner = this.findUserById(project.ownerId);
    const activeMembers = this.db.members.filter(
      (m) => m.projectId === project.id && m.membershipStatus === 'active',
    );
    const openTaskCount = this.db.tasks.filter(
      (t) => t.projectId === project.id && t.status !== 'completed',
    ).length;
    const isBookmarked = viewerId
      ? this.db.bookmarks.some((b) => b.userId === viewerId && b.projectId === project.id)
      : false;

    return {
      id: project.id,
      slug: project.slug,
      ownerId: project.ownerId,
      ownerName: owner?.displayName ?? 'Unknown',
      ownerUsername: owner?.username ?? 'unknown',
      name: project.name,
      shortDescription: project.shortDescription,
      category: project.category,
      projectType: project.projectType,
      maturityLevel: project.maturityLevel,
      difficulty: project.difficulty,
      license: project.license,
      acceptingContributors: project.acceptingContributors,
      beginnersWelcome: project.beginnersWelcome,
      collaboratorsSought: project.collaboratorsSought,
      repositoryUrl: project.repositoryUrl,
      technologies: project.technologies,
      requiredRoles: project.requiredRoles,
      contributorCount: activeMembers.length,
      openTaskCount,
      bannerUrl: project.bannerUrl,
      isDraft: project.isDraft,
      isDemo: project.isDemo,
      archivedAt: project.archivedAt ?? null,
      isBookmarked,
      lastActivityAt: project.lastActivityAt,
      createdAt: project.createdAt,
    };
  }

  listProjects(viewerId?: string | null, includeDraftsForOwner = false): ProjectSummary[] {
    return this.db.projects
      .filter((p) => {
        if (p.archivedAt) return false;
        if (p.visibility !== 'public') return false;
        if (!p.isDraft) return true;
        return Boolean(includeDraftsForOwner && viewerId && p.ownerId === viewerId);
      })
      .map((p) => this.toProjectSummary(p, viewerId))
      .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  }

  getProjectDetail(slug: string, viewerId?: string | null): ProjectDetail | null {
    const project = this.db.projects.find((p) => p.slug.toLowerCase() === slug.toLowerCase());
    if (!project) return null;
    if (project.isDraft && project.ownerId !== viewerId) return null;
    if (project.archivedAt && project.ownerId !== viewerId) return null;

    const summary = this.toProjectSummary(project, viewerId);
    const members: ProjectMember[] = this.db.members
      .filter((m) => m.projectId === project.id)
      .map((m) => {
        const user = this.findUserById(m.userId);
        return {
          id: m.id,
          projectId: m.projectId,
          userId: m.userId,
          username: user?.username ?? 'unknown',
          displayName: user?.displayName ?? 'Unknown',
          skills: user?.skills ?? [],
          role: m.role,
          membershipStatus: m.membershipStatus,
          requestMessage: m.requestMessage ?? '',
          requestSkills: m.requestSkills ?? '',
          joinedAt: m.joinedAt,
        };
      });

    const tasks: ProjectTask[] = this.db.tasks
      .filter((t) => t.projectId === project.id)
      .map((t) => this.mapTask(t))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

    const discussions: ProjectDiscussion[] = this.db.discussions
      .filter((d) => d.projectId === project.id)
      .map((d) => {
        const author = this.findUserById(d.userId);
        const comments = this.db.comments
          .filter((c) => c.discussionId === d.id)
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .map((c) => {
            const commenter = this.findUserById(c.userId);
            return {
              id: c.id,
              discussionId: c.discussionId,
              userId: c.userId,
              username: commenter?.username ?? 'unknown',
              displayName: commenter?.displayName ?? 'Unknown',
              content: c.content,
              createdAt: c.createdAt,
            };
          });
        return {
          id: d.id,
          projectId: d.projectId,
          userId: d.userId,
          username: author?.username ?? 'unknown',
          displayName: author?.displayName ?? 'Unknown',
          title: d.title,
          content: d.content,
          kind: d.kind,
          comments,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        };
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

    const contributions = this.db.contributions
      .filter((c) => c.projectId === project.id)
      .map((c) => this.toContributionRecord(c))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const activity = this.db.activity
      .filter((a) => a.projectId === project.id)
      .map((a) => {
        const actor = this.findUserById(a.actorId);
        return {
          id: a.id,
          projectId: a.projectId,
          actorName: actor?.displayName ?? 'Unknown',
          actorUsername: actor?.username ?? 'unknown',
          action: a.action,
          summary: a.summary,
          createdAt: a.createdAt,
        };
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const viewerMembership = viewerId ? members.find((m) => m.userId === viewerId) ?? null : null;

    return {
      ...summary,
      fullDescription: project.fullDescription,
      gettingStarted: project.gettingStarted,
      goals: project.goals,
      contributionGuidelines: project.contributionGuidelines,
      codeOfConduct: project.codeOfConduct,
      visibility: project.visibility,
      members,
      tasks,
      milestones: this.db.milestones.filter((ms) => ms.projectId === project.id),
      discussions,
      contributions,
      activity,
      viewerMembership,
    };
  }

  private mapTask(t: SeedDatabase['tasks'][number]): ProjectTask {
    const assignee = t.assignedUserId ? this.findUserById(t.assignedUserId) : undefined;
    const comments: TaskComment[] = this.db.taskComments
      .filter((c) => c.taskId === t.id)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((c) => {
        const author = this.findUserById(c.userId);
        return {
          id: c.id,
          taskId: c.taskId,
          userId: c.userId,
          username: author?.username ?? 'unknown',
          displayName: author?.displayName ?? 'Unknown',
          content: c.content,
          createdAt: c.createdAt,
        };
      });
    return {
      id: t.id,
      projectId: t.projectId,
      creatorId: t.creatorId,
      assignedUserId: t.assignedUserId,
      assignedUserName: assignee?.displayName ?? null,
      assignedUsername: assignee?.username ?? null,
      milestoneId: t.milestoneId ?? null,
      title: t.title,
      description: t.description,
      difficulty: t.difficulty,
      status: t.status,
      priority: t.priority,
      labels: t.labels,
      comments,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  private toContributionRecord(c: StoredContribution): ContributionRecord {
    const project = this.db.projects.find((p) => p.id === c.projectId);
    const author = this.findUserById(c.userId);
    const reviewer = c.reviewedByUserId ? this.findUserById(c.reviewedByUserId) : undefined;
    return {
      id: c.id,
      projectId: c.projectId,
      projectSlug: project?.slug ?? 'unknown',
      projectName: project?.name ?? 'Unknown project',
      userId: c.userId,
      username: author?.username ?? 'unknown',
      displayName: author?.displayName ?? 'Unknown',
      contributionType: c.contributionType,
      description: c.description,
      evidenceUrl: c.evidenceUrl,
      verificationStatus: c.isDemo ? 'self_reported' : c.verificationStatus,
      reviewStatus: c.isDemo ? 'pending' : (c.reviewStatus ?? (c.verificationStatus === 'maintainer_approved' ? 'approved' : 'pending')),
      reviewNote: c.isDemo ? '' : (c.reviewNote ?? ''),
      reviewedAt: c.isDemo ? null : (c.reviewedAt ?? null),
      reviewedByName: c.isDemo ? null : (reviewer?.displayName ?? null),
      isDemo: c.isDemo,
      createdAt: c.createdAt,
    };
  }

  findProjectById(id: string): StoredProject | undefined {
    return this.db.projects.find((p) => p.id === id);
  }

  findProjectBySlug(slug: string): StoredProject | undefined {
    const lower = slug.toLowerCase();
    return this.db.projects.find((p) => p.slug.toLowerCase() === lower);
  }

  getMembership(projectId: string, userId: string): ProjectMember | null {
    const m = this.db.members.find((item) => item.projectId === projectId && item.userId === userId);
    if (!m) return null;
    const user = this.findUserById(m.userId);
    return {
      id: m.id,
      projectId: m.projectId,
      userId: m.userId,
      username: user?.username ?? 'unknown',
      displayName: user?.displayName ?? 'Unknown',
      skills: user?.skills ?? [],
      role: m.role,
      membershipStatus: m.membershipStatus,
      requestMessage: m.requestMessage ?? '',
      requestSkills: m.requestSkills ?? '',
      joinedAt: m.joinedAt,
    };
  }

  createProject(
    ownerId: string,
    input: {
      name: string;
      shortDescription: string;
      fullDescription: string;
      category: StoredProject['category'];
      projectType: StoredProject['projectType'];
      difficulty: StoredProject['difficulty'];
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
  ): ProjectDetail {
    const now = new Date().toISOString();
    let slug = slugifyProjectName(input.name);
    if (this.findProjectBySlug(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const project: StoredProject = {
      id: `p-${crypto.randomUUID()}`,
      slug,
      ownerId,
      name: input.name,
      shortDescription: input.shortDescription,
      fullDescription: input.fullDescription,
      category: input.category,
      projectType: input.projectType,
      maturityLevel: input.projectType === 'new_idea' ? 'idea' : 'active',
      difficulty: input.difficulty,
      visibility: input.visibility,
      license: input.license,
      acceptingContributors: input.acceptingContributors,
      beginnersWelcome: input.beginnersWelcome,
      collaboratorsSought: input.collaboratorsSought,
      repositoryUrl: input.repositoryUrl ?? null,
      gettingStarted: input.gettingStarted,
      goals: input.goals,
      contributionGuidelines: input.contributionGuidelines,
      codeOfConduct: input.codeOfConduct,
      bannerUrl: null,
      technologies: input.technologies,
      requiredRoles: input.requiredRoles,
      isDraft: input.isDraft,
      isDemo: false,
      archivedAt: null,
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.db.projects.push(project);
    this.db.members.push({
      id: `m-${crypto.randomUUID()}`,
      projectId: project.id,
      userId: ownerId,
      role: 'owner',
      membershipStatus: 'active',
      requestMessage: '',
      requestSkills: '',
      joinedAt: now,
    });

    let initialMilestoneId: string | null = null;
    if (input.initialMilestoneTitle?.trim()) {
      initialMilestoneId = `ms-${crypto.randomUUID()}`;
      this.db.milestones.push({
        id: initialMilestoneId,
        projectId: project.id,
        title: input.initialMilestoneTitle.trim(),
        description: 'Initial project milestone defined at creation.',
        dueDate: null,
        status: 'planned',
      });
    }

    if (input.initialTaskTitle?.trim()) {
      this.db.tasks.push({
        id: `t-${crypto.randomUUID()}`,
        projectId: project.id,
        creatorId: ownerId,
        assignedUserId: null,
        milestoneId: initialMilestoneId,
        title: input.initialTaskTitle.trim(),
        description: 'Starter task created with the project.',
        difficulty: input.beginnersWelcome ? 'beginner' : input.difficulty,
        status: 'open',
        priority: 'medium',
        labels: input.beginnersWelcome ? ['good-first-task'] : [],
        createdAt: now,
        updatedAt: now,
      });
    }

    this.recomputeProjectMaturity(project);
    this.addActivity(project.id, ownerId, 'created', `Created ${input.isDraft ? 'draft' : 'project'} "${project.name}"`);
    return this.getProjectDetail(project.slug, ownerId)!;
  }

  updateProject(
    projectId: string,
    actorId: string,
    patch: Partial<{
      name: string;
      shortDescription: string;
      fullDescription: string;
      category: StoredProject['category'];
      projectType: StoredProject['projectType'];
      difficulty: StoredProject['difficulty'];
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
  ): ProjectDetail | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    if (patch.name !== undefined) project.name = patch.name;
    if (patch.shortDescription !== undefined) project.shortDescription = patch.shortDescription;
    if (patch.fullDescription !== undefined) project.fullDescription = patch.fullDescription;
    if (patch.category !== undefined) project.category = patch.category;
    if (patch.projectType !== undefined) project.projectType = patch.projectType;
    if (patch.difficulty !== undefined) project.difficulty = patch.difficulty;
    if (patch.technologies !== undefined) project.technologies = patch.technologies;
    if (patch.requiredRoles !== undefined) project.requiredRoles = patch.requiredRoles;
    if (patch.collaboratorsSought !== undefined) project.collaboratorsSought = patch.collaboratorsSought;
    if (patch.beginnersWelcome !== undefined) project.beginnersWelcome = patch.beginnersWelcome;
    if (patch.acceptingContributors !== undefined) project.acceptingContributors = patch.acceptingContributors;
    if (patch.repositoryUrl !== undefined) project.repositoryUrl = patch.repositoryUrl;
    if (patch.goals !== undefined) project.goals = patch.goals;
    if (patch.gettingStarted !== undefined) project.gettingStarted = patch.gettingStarted;
    if (patch.visibility !== undefined) project.visibility = patch.visibility;
    if (patch.license !== undefined) project.license = patch.license;
    if (patch.contributionGuidelines !== undefined) project.contributionGuidelines = patch.contributionGuidelines;
    if (patch.codeOfConduct !== undefined) project.codeOfConduct = patch.codeOfConduct;
    if (patch.isDraft !== undefined) project.isDraft = patch.isDraft;

    const now = new Date().toISOString();
    project.updatedAt = now;
    project.lastActivityAt = now;
    this.recomputeProjectMaturity(project);
    this.addActivity(project.id, actorId, 'updated', 'Updated project settings and details');
    return this.getProjectDetail(project.slug, actorId);
  }

  toggleArchiveProject(projectId: string, actorId: string, archive: boolean): ProjectDetail | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const now = new Date().toISOString();
    project.archivedAt = archive ? now : null;
    project.updatedAt = now;
    project.lastActivityAt = now;
    this.addActivity(project.id, actorId, archive ? 'archived' : 'restored', archive ? 'Archived project' : 'Restored project');
    return this.getProjectDetail(project.slug, actorId);
  }

  requestToJoin(
    projectId: string,
    userId: string,
    note?: { message?: string; skills?: string },
  ): { status: MembershipStatus } | { error: string; statusCode: number } {
    const project = this.findProjectById(projectId);
    if (!project) return { error: 'Project not found.', statusCode: 404 };
    if (project.archivedAt) return { error: 'This project is archived.', statusCode: 400 };
    const existing = this.db.members.find((m) => m.projectId === projectId && m.userId === userId);
    if (existing) {
      return { status: existing.membershipStatus };
    }
    const now = new Date().toISOString();
    this.db.members.push({
      id: `m-${crypto.randomUUID()}`,
      projectId,
      userId,
      role: 'contributor',
      membershipStatus: 'pending',
      requestMessage: note?.message ?? '',
      requestSkills: note?.skills ?? '',
      joinedAt: now,
    });
    const applicant = this.findUserById(userId);
    const maintainers = this.db.members.filter(
      (m) =>
        m.projectId === projectId &&
        m.membershipStatus === 'active' &&
        (m.role === 'owner' || m.role === 'maintainer'),
    );
    for (const m of maintainers) {
      this.db.notifications.unshift({
        id: `n-${crypto.randomUUID()}`,
        userId: m.userId,
        type: 'invitation',
        content: `${applicant?.displayName ?? 'A developer'} requested to join ${project.name}.`,
        linkPath: `/projects/${project.slug}`,
        readAt: null,
        createdAt: now,
      });
    }
    this.addActivity(projectId, userId, 'requested', 'Requested to join the project team');
    return { status: 'pending' };
  }

  withdrawJoinRequest(projectId: string, userId: string): boolean {
    const idx = this.db.members.findIndex(
      (m) => m.projectId === projectId && m.userId === userId && m.membershipStatus === 'pending',
    );
    if (idx === -1) return false;
    this.db.members.splice(idx, 1);
    return true;
  }

  updateMember(
    projectId: string,
    targetUserId: string,
    patch: { status?: MembershipStatus; role?: Exclude<MemberRole, 'owner'> },
    actorId: string,
  ): ProjectMember | { error: string; status: number } | null {
    const project = this.findProjectById(projectId);
    const member = this.db.members.find((m) => m.projectId === projectId && m.userId === targetUserId);
    if (!project || !member) return null;
    if (member.role === 'owner' && (patch.role || patch.status === 'declined')) {
      return { error: 'The project owner role cannot be modified or declined.', status: 400 };
    }
    if (patch.status) member.membershipStatus = patch.status;
    if (patch.role) member.role = patch.role;
    const now = new Date().toISOString();
    project.lastActivityAt = now;
    this.recomputeProjectMaturity(project);
    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: targetUserId,
      type: 'invitation',
      content:
        patch.status === 'active'
          ? `Your request to join ${project.name} was approved.`
          : patch.role
            ? `Your role in ${project.name} is now ${patch.role}.`
            : `Your membership status in ${project.name} changed to ${member.membershipStatus}.`,
      linkPath: `/projects/${project.slug}`,
      readAt: null,
      createdAt: now,
    });
    this.addActivity(
      projectId,
      actorId,
      'membership',
      patch.role && patch.status
        ? `Updated collaborator to ${patch.status} (${patch.role})`
        : patch.role
          ? `Changed collaborator role to ${patch.role}`
          : `Updated collaborator status to ${member.membershipStatus}`,
    );
    return this.getMembership(projectId, targetUserId);
  }

  removeMember(projectId: string, targetUserId: string, actorId: string): boolean | { error: string; status: number } {
    const project = this.findProjectById(projectId);
    const idx = this.db.members.findIndex((m) => m.projectId === projectId && m.userId === targetUserId);
    if (!project || idx === -1) return false;
    if (this.db.members[idx].role === 'owner') {
      return { error: 'The project owner cannot be removed.', status: 400 };
    }
    this.db.members.splice(idx, 1);
    const now = new Date().toISOString();
    project.lastActivityAt = now;
    this.recomputeProjectMaturity(project);
    this.addActivity(projectId, actorId, 'membership', 'Removed a team member');
    return true;
  }

  createTask(
    projectId: string,
    creatorId: string,
    input: {
      title: string;
      description: string;
      difficulty: ProjectTask['difficulty'];
      priority: ProjectTask['priority'];
      labels: string[];
      milestoneId?: string | null;
    },
  ): ProjectTask | { error: string; status: number } | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    if (input.milestoneId) {
      const ms = this.db.milestones.find((m) => m.id === input.milestoneId && m.projectId === projectId);
      if (!ms) return { error: 'Selected milestone does not belong to this project.', status: 400 };
    }
    const now = new Date().toISOString();
    const task = {
      id: `t-${crypto.randomUUID()}`,
      projectId,
      creatorId,
      assignedUserId: null,
      milestoneId: input.milestoneId ?? null,
      title: input.title,
      description: input.description,
      difficulty: input.difficulty,
      status: 'open' as const,
      priority: input.priority,
      labels: input.labels,
      createdAt: now,
      updatedAt: now,
    };
    this.db.tasks.push(task);
    project.lastActivityAt = now;
    this.recomputeProjectMaturity(project);
    this.addActivity(projectId, creatorId, 'task_created', `Added task "${task.title}"`);
    return this.mapTask(task);
  }

  updateTask(
    projectId: string,
    taskId: string,
    actorId: string,
    patch: {
      status?: ProjectTask['status'];
      assignedUserId?: string | null;
      title?: string;
      description?: string;
      difficulty?: ProjectTask['difficulty'];
      priority?: ProjectTask['priority'];
      labels?: string[];
      milestoneId?: string | null;
    },
  ): ProjectTask | { error: string; status: number } | null {
    const project = this.findProjectById(projectId);
    const task = this.db.tasks.find((t) => t.id === taskId && t.projectId === projectId);
    if (!project || !task) return null;
    if (patch.assignedUserId) {
      const assigneeExists = this.findUserById(patch.assignedUserId);
      if (!assigneeExists) return { error: 'Assigned user does not exist.', status: 400 };
    }
    if (patch.milestoneId) {
      const msExists = this.db.milestones.some((m) => m.id === patch.milestoneId && m.projectId === projectId);
      if (!msExists) return { error: 'Selected milestone does not belong to this project.', status: 400 };
    }

    const now = new Date().toISOString();
    if (patch.status !== undefined) task.status = patch.status;
    if (patch.title !== undefined) task.title = patch.title;
    if (patch.description !== undefined) task.description = patch.description;
    if (patch.difficulty !== undefined) task.difficulty = patch.difficulty;
    if (patch.priority !== undefined) task.priority = patch.priority;
    if (patch.labels !== undefined) task.labels = patch.labels;
    if (patch.milestoneId !== undefined) task.milestoneId = patch.milestoneId;
    if (patch.assignedUserId !== undefined) {
      task.assignedUserId = patch.assignedUserId;
      if (patch.assignedUserId && patch.assignedUserId !== actorId) {
        this.db.notifications.unshift({
          id: `n-${crypto.randomUUID()}`,
          userId: patch.assignedUserId,
          type: 'task_assignment',
          content: `You were assigned "${task.title}" in ${project.name}.`,
          linkPath: `/projects/${project.slug}`,
          readAt: null,
          createdAt: now,
        });
      }
    }
    task.updatedAt = now;
    project.lastActivityAt = now;
    this.addActivity(projectId, actorId, 'task_updated', `Updated task "${task.title}" (${task.status.replace('_', ' ')})`);
    return this.mapTask(task);
  }

  deleteTask(projectId: string, taskId: string, actorId: string): boolean {
    const idx = this.db.tasks.findIndex((t) => t.id === taskId && t.projectId === projectId);
    if (idx === -1) return false;
    const [removed] = this.db.tasks.splice(idx, 1);
    this.db.taskComments = this.db.taskComments.filter((c) => c.taskId !== taskId);
    const project = this.findProjectById(projectId);
    if (project) {
      project.lastActivityAt = new Date().toISOString();
      this.recomputeProjectMaturity(project);
      this.addActivity(projectId, actorId, 'task_deleted', `Deleted task "${removed.title}"`);
    }
    return true;
  }

  addTaskComment(projectId: string, taskId: string, userId: string, content: string): TaskComment | null {
    const task = this.db.tasks.find((t) => t.id === taskId && t.projectId === projectId);
    const project = this.findProjectById(projectId);
    if (!task || !project) return null;
    const now = new Date().toISOString();
    const record = {
      id: `tc-${crypto.randomUUID()}`,
      taskId,
      userId,
      content,
      createdAt: now,
    };
    this.db.taskComments.push(record);
    task.updatedAt = now;
    project.lastActivityAt = now;
    const author = this.findUserById(userId);
    const notifyUserId = task.assignedUserId && task.assignedUserId !== userId
      ? task.assignedUserId
      : task.creatorId !== userId
        ? task.creatorId
        : null;
    if (notifyUserId) {
      this.db.notifications.unshift({
        id: `n-${crypto.randomUUID()}`,
        userId: notifyUserId,
        type: 'discussion_reply',
        content: `${author?.displayName ?? 'Someone'} commented on task "${task.title}".`,
        linkPath: `/projects/${project.slug}`,
        readAt: null,
        createdAt: now,
      });
    }
    return {
      ...record,
      username: author?.username ?? 'unknown',
      displayName: author?.displayName ?? 'Unknown',
    };
  }

  createMilestone(
    projectId: string,
    actorId: string,
    input: { title: string; description: string; dueDate?: string | null; status: MilestoneStatus },
  ): ProjectMilestone | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const record: ProjectMilestone = {
      id: `ms-${crypto.randomUUID()}`,
      projectId,
      title: input.title,
      description: input.description,
      dueDate: input.dueDate ?? null,
      status: input.status,
    };
    this.db.milestones.push(record);
    project.lastActivityAt = new Date().toISOString();
    this.recomputeProjectMaturity(project);
    this.addActivity(projectId, actorId, 'milestone', `Added milestone "${record.title}"`);
    return record;
  }

  updateMilestone(
    projectId: string,
    milestoneId: string,
    actorId: string,
    patch: Partial<{ title: string; description: string; dueDate: string | null; status: MilestoneStatus }>,
  ): ProjectMilestone | null {
    const project = this.findProjectById(projectId);
    const ms = this.db.milestones.find((m) => m.id === milestoneId && m.projectId === projectId);
    if (!project || !ms) return null;
    if (patch.title !== undefined) ms.title = patch.title;
    if (patch.description !== undefined) ms.description = patch.description;
    if (patch.dueDate !== undefined) ms.dueDate = patch.dueDate;
    if (patch.status !== undefined) ms.status = patch.status;
    project.lastActivityAt = new Date().toISOString();
    this.recomputeProjectMaturity(project);
    this.addActivity(projectId, actorId, 'milestone', `Updated milestone "${ms.title}" (${ms.status.replace('_', ' ')})`);
    return ms;
  }

  deleteMilestone(projectId: string, milestoneId: string, actorId: string): boolean {
    const idx = this.db.milestones.findIndex((m) => m.id === milestoneId && m.projectId === projectId);
    if (idx === -1) return false;
    const [removed] = this.db.milestones.splice(idx, 1);
    for (const t of this.db.tasks) {
      if (t.milestoneId === milestoneId) t.milestoneId = null;
    }
    const project = this.findProjectById(projectId);
    if (project) {
      project.lastActivityAt = new Date().toISOString();
      this.recomputeProjectMaturity(project);
      this.addActivity(projectId, actorId, 'milestone', `Removed milestone "${removed.title}"`);
    }
    return true;
  }

  createDiscussion(
    projectId: string,
    userId: string,
    input: { title: string; content: string; kind: ProjectDiscussion['kind'] },
  ): ProjectDiscussion | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const now = new Date().toISOString();
    const record = {
      id: `d-${crypto.randomUUID()}`,
      projectId,
      userId,
      title: input.title,
      content: input.content,
      kind: input.kind,
      createdAt: now,
      updatedAt: now,
    };
    this.db.discussions.push(record);
    project.lastActivityAt = now;
    this.addActivity(projectId, userId, 'discussion', `Started discussion "${record.title}"`);
    const author = this.findUserById(userId);
    return {
      ...record,
      username: author?.username ?? 'unknown',
      displayName: author?.displayName ?? 'Unknown',
      comments: [],
    };
  }

  updateDiscussion(
    projectId: string,
    discussionId: string,
    patch: Partial<{ title: string; content: string; kind: ProjectDiscussion['kind'] }>,
  ): ProjectDiscussion | null {
    const disc = this.db.discussions.find((d) => d.id === discussionId && d.projectId === projectId);
    if (!disc) return null;
    if (patch.title !== undefined) disc.title = patch.title;
    if (patch.content !== undefined) disc.content = patch.content;
    if (patch.kind !== undefined) disc.kind = patch.kind;
    disc.updatedAt = new Date().toISOString();
    const author = this.findUserById(disc.userId);
    const comments = this.db.comments
      .filter((c) => c.discussionId === disc.id)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((c) => {
        const commenter = this.findUserById(c.userId);
        return {
          id: c.id,
          discussionId: c.discussionId,
          userId: c.userId,
          username: commenter?.username ?? 'unknown',
          displayName: commenter?.displayName ?? 'Unknown',
          content: c.content,
          createdAt: c.createdAt,
        };
      });
    return {
      ...disc,
      username: author?.username ?? 'unknown',
      displayName: author?.displayName ?? 'Unknown',
      comments,
    };
  }

  deleteDiscussion(projectId: string, discussionId: string): boolean {
    const idx = this.db.discussions.findIndex((d) => d.id === discussionId && d.projectId === projectId);
    if (idx === -1) return false;
    this.db.discussions.splice(idx, 1);
    this.db.comments = this.db.comments.filter((c) => c.discussionId !== discussionId);
    return true;
  }

  addDiscussionComment(
    projectId: string,
    discussionId: string,
    userId: string,
    content: string,
  ) {
    const discussion = this.db.discussions.find((d) => d.id === discussionId && d.projectId === projectId);
    const project = this.findProjectById(projectId);
    if (!discussion || !project) return null;
    const now = new Date().toISOString();
    const comment = {
      id: `c-${crypto.randomUUID()}`,
      discussionId,
      userId,
      content,
      createdAt: now,
    };
    this.db.comments.push(comment);
    discussion.updatedAt = now;
    project.lastActivityAt = now;
    const author = this.findUserById(userId);
    if (discussion.userId !== userId) {
      this.db.notifications.unshift({
        id: `n-${crypto.randomUUID()}`,
        userId: discussion.userId,
        type: 'discussion_reply',
        content: `${author?.displayName ?? 'Someone'} replied to "${discussion.title}".`,
        linkPath: `/projects/${project.slug}`,
        readAt: null,
        createdAt: now,
      });
    }
    this.addActivity(projectId, userId, 'commented', `Replied in "${discussion.title}"`);
    return {
      ...comment,
      username: author?.username ?? 'unknown',
      displayName: author?.displayName ?? 'Unknown',
    };
  }

  deleteDiscussionComment(projectId: string, discussionId: string, commentId: string): { deleted: boolean; ownerId?: string } {
    const discussion = this.db.discussions.find((d) => d.id === discussionId && d.projectId === projectId);
    if (!discussion) return { deleted: false };
    const idx = this.db.comments.findIndex((c) => c.id === commentId && c.discussionId === discussionId);
    if (idx === -1) return { deleted: false };
    const [removed] = this.db.comments.splice(idx, 1);
    return { deleted: true, ownerId: removed.userId };
  }

  findDiscussionComment(projectId: string, discussionId: string, commentId: string) {
    const discussion = this.db.discussions.find((d) => d.id === discussionId && d.projectId === projectId);
    if (!discussion) return null;
    return this.db.comments.find((c) => c.id === commentId && c.discussionId === discussionId) ?? null;
  }

  submitContribution(
    projectId: string,
    userId: string,
    input: { contributionType: ContributionRecord['contributionType']; description: string; evidenceUrl?: string },
  ): ContributionRecord | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const now = new Date().toISOString();
    const record: StoredContribution = {
      id: `con-${crypto.randomUUID()}`,
      projectId,
      userId,
      contributionType: input.contributionType,
      description: input.description,
      evidenceUrl: input.evidenceUrl ?? null,
      verificationStatus: 'self_reported',
      reviewedByUserId: null,
      reviewStatus: 'pending',
      reviewNote: '',
      reviewedAt: null,
      isDemo: false,
      createdAt: now,
    };
    this.db.contributions.unshift(record);
    project.lastActivityAt = now;
    this.addActivity(projectId, userId, 'contribution', 'Logged a self-reported contribution record');
    return this.toContributionRecord(record);
  }

  reviewContribution(
    contributionId: string,
    reviewerId: string,
    decision: Exclude<ContributionReviewStatus, 'pending'>,
    reviewNote = '',
  ): ContributionRecord | { error: string; status: number } | null {
    const record = this.db.contributions.find((c) => c.id === contributionId);
    if (!record) return null;
    if (record.isDemo) {
      return { error: 'Demo contribution records cannot be approved or rejected.', status: 403 };
    }
    const now = new Date().toISOString();
    record.reviewStatus = decision;
    record.reviewNote = reviewNote;
    record.reviewedAt = now;
    record.reviewedByUserId = reviewerId;
    if (decision === 'approved') {
      record.verificationStatus = 'maintainer_approved';
    } else {
      record.verificationStatus = 'self_reported';
    }
    const project = this.findProjectById(record.projectId);
    if (project) {
      project.lastActivityAt = now;
      this.addActivity(
        project.id,
        reviewerId,
        decision === 'approved' ? 'approved' : 'reviewed',
        decision === 'approved' ? 'Approved a contributor record' : 'Requested revision on a contributor record',
      );
    }
    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: record.userId,
      type: 'contribution_approval',
      content:
        decision === 'approved'
          ? `Your contribution in ${project?.name ?? 'a project'} was approved by a maintainer.`
          : `A maintainer reviewed your contribution in ${project?.name ?? 'a project'} and requested revisions.`,
      linkPath: project ? `/projects/${project.slug}` : '/dashboard',
      readAt: null,
      createdAt: now,
    });
    return this.toContributionRecord(record);
  }

  approveContribution(contributionId: string, reviewerId: string): ContributionRecord | null {
    const result = this.reviewContribution(contributionId, reviewerId, 'approved', '');
    if (!result || 'error' in result) return null;
    return result;
  }

  toggleBookmark(userId: string, projectId: string): boolean | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const existing = this.db.bookmarks.find((b) => b.userId === userId && b.projectId === projectId);
    if (existing) {
      this.db.bookmarks = this.db.bookmarks.filter((b) => b.id !== existing.id);
      return false;
    }
    this.db.bookmarks.push({
      id: `bm-${crypto.randomUUID()}`,
      userId,
      projectId,
      createdAt: new Date().toISOString(),
    });
    return true;
  }

  listCommunityPosts(viewerId?: string | null): CommunityPost[] {
    return this.db.communityPosts
      .map((post) => {
        const author = this.findUserById(post.userId);
        const project = post.projectId ? this.findProjectById(post.projectId) : undefined;
        const safeProject = project && !project.isDraft && !project.archivedAt && project.visibility === 'public' ? project : undefined;
        return {
          id: post.id,
          userId: post.userId,
          username: author?.username ?? 'unknown',
          displayName: author?.displayName ?? 'Unknown',
          projectId: safeProject?.id ?? null,
          projectSlug: safeProject?.slug ?? null,
          projectName: safeProject?.name ?? null,
          category: post.category,
          title: post.title,
          content: post.content,
          reactionsCount: post.reactedUserIds.length,
          viewerReacted: Boolean(viewerId && post.reactedUserIds.includes(viewerId)),
          comments: post.comments.map((c) => {
            const commenter = this.findUserById(c.userId);
            return {
              id: c.id,
              userId: c.userId,
              username: commenter?.username ?? 'unknown',
              displayName: commenter?.displayName ?? 'Unknown',
              content: c.content,
              createdAt: c.createdAt,
            };
          }),
          isDemo: post.isDemo,
          createdAt: post.createdAt,
        };
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  findCommunityPost(postId: string) {
    return this.db.communityPosts.find((p) => p.id === postId) ?? null;
  }

  createCommunityPost(
    userId: string,
    input: { title: string; content: string; category: CommunityPost['category']; projectId?: string | null },
  ): CommunityPost | { error: string; status: number } {
    if (input.projectId) {
      const proj = this.findProjectById(input.projectId);
      if (!proj) return { error: 'Referenced project not found.', status: 400 };
    }
    const now = new Date().toISOString();
    const record = {
      id: `cp-${crypto.randomUUID()}`,
      userId,
      projectId: input.projectId ?? null,
      category: input.category,
      title: input.title,
      content: input.content,
      reactedUserIds: [],
      comments: [],
      isDemo: false,
      createdAt: now,
    };
    this.db.communityPosts.unshift(record);
    return this.listCommunityPosts(userId).find((p) => p.id === record.id)!;
  }

  updateCommunityPost(
    postId: string,
    actorId: string,
    patch: Partial<{ title: string; content: string; category: CommunityPost['category'] }>,
  ): CommunityPost | null {
    const post = this.findCommunityPost(postId);
    if (!post) return null;
    if (patch.title !== undefined) post.title = patch.title;
    if (patch.content !== undefined) post.content = patch.content;
    if (patch.category !== undefined) post.category = patch.category;
    return this.listCommunityPosts(actorId).find((p) => p.id === postId) ?? null;
  }

  deleteCommunityPost(postId: string): boolean {
    const idx = this.db.communityPosts.findIndex((p) => p.id === postId);
    if (idx === -1) return false;
    this.db.communityPosts.splice(idx, 1);
    return true;
  }

  toggleCommunityReaction(postId: string, userId: string): CommunityPost | null {
    const post = this.findCommunityPost(postId);
    if (!post) return null;
    if (post.reactedUserIds.includes(userId)) {
      post.reactedUserIds = post.reactedUserIds.filter((id) => id !== userId);
    } else {
      post.reactedUserIds.push(userId);
    }
    return this.listCommunityPosts(userId).find((p) => p.id === postId) ?? null;
  }

  addCommunityComment(postId: string, userId: string, content: string): CommunityPost | null {
    const post = this.findCommunityPost(postId);
    if (!post) return null;
    const now = new Date().toISOString();
    post.comments.push({
      id: `cpc-${crypto.randomUUID()}`,
      userId,
      content,
      createdAt: now,
    });
    if (post.userId !== userId) {
      const author = this.findUserById(userId);
      this.db.notifications.unshift({
        id: `n-${crypto.randomUUID()}`,
        userId: post.userId,
        type: 'discussion_reply',
        content: `${author?.displayName ?? 'Someone'} replied to your community post "${post.title}".`,
        linkPath: '/community',
        readAt: null,
        createdAt: now,
      });
    }
    return this.listCommunityPosts(userId).find((p) => p.id === postId) ?? null;
  }

  deleteCommunityComment(postId: string, commentId: string, viewerId: string): CommunityPost | null {
    const post = this.findCommunityPost(postId);
    if (!post) return null;
    post.comments = post.comments.filter((c) => c.id !== commentId);
    return this.listCommunityPosts(viewerId).find((p) => p.id === postId) ?? null;
  }

  createReport(
    reporterId: string,
    input: { targetType: ReportTargetType; targetId: string; reason: string },
  ): { id: string; status: string } | { error: string; status: number } {
    const duplicate = this.db.reports.find(
      (r) => r.reporterId === reporterId && r.targetType === input.targetType && r.targetId === input.targetId && r.status === 'open',
    );
    if (duplicate) {
      return { error: 'You already submitted an open report for this item.', status: 409 };
    }
    const record = {
      id: `rep-${crypto.randomUUID()}`,
      reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      status: 'open' as const,
      createdAt: new Date().toISOString(),
    };
    this.db.reports.push(record);
    return { id: record.id, status: record.status };
  }

  getUserProfileData(username: string) {
    const user = this.findUserByUsername(username);
    if (!user) return null;
    const isPublicProject = (p: StoredProject | undefined): p is StoredProject =>
      Boolean(p && !p.isDraft && !p.archivedAt && p.visibility === 'public');

    const memberProjectIds = new Set(
      this.db.members
        .filter((m) => m.userId === user.id && m.membershipStatus === 'active')
        .map((m) => m.projectId),
    );
    const projects = this.db.projects
      .filter((p) => isPublicProject(p) && (p.ownerId === user.id || memberProjectIds.has(p.id)))
      .map((p) => this.toProjectSummary(p, null));
    const contributions = this.db.contributions
      .filter((c) => c.userId === user.id && isPublicProject(this.findProjectById(c.projectId)))
      .map((c) => this.toContributionRecord(c))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const roles = this.db.members
      .filter((m) => m.userId === user.id && m.membershipStatus === 'active' && isPublicProject(this.findProjectById(m.projectId)))
      .map((m) => {
        const project = this.findProjectById(m.projectId)!;
        return {
          projectName: project.name,
          projectSlug: project.slug,
          role: m.role,
          joinedAt: m.joinedAt,
        };
      });

    return {
      user: this.toPublicUser(user),
      projects,
      contributions,
      roles,
    };
  }

  getDashboardData(userId: string) {
    const user = this.findUserById(userId);
    if (!user) return null;
    const createdProjects = this.db.projects
      .filter((p) => p.ownerId === userId)
      .map((p) => this.toProjectSummary(p, userId));
    const joinedProjectIds = new Set(
      this.db.members
        .filter((m) => m.userId === userId && m.membershipStatus === 'active')
        .map((m) => m.projectId),
    );
    const joinedProjects = this.db.projects
      .filter((p) => p.ownerId !== userId && joinedProjectIds.has(p.id) && !p.archivedAt)
      .map((p) => this.toProjectSummary(p, userId));
    const assignedTasks = this.db.tasks
      .filter((t) => t.assignedUserId === userId)
      .map((t) => {
        const project = this.findProjectById(t.projectId);
        return {
          ...t,
          milestoneId: t.milestoneId ?? null,
          projectName: project?.name ?? 'Unknown',
          projectSlug: project?.slug ?? '',
        };
      });
    const bookmarkedIds = new Set(
      this.db.bookmarks.filter((b) => b.userId === userId).map((b) => b.projectId),
    );
    const bookmarkedProjects = this.db.projects
      .filter((p) => bookmarkedIds.has(p.id) && !p.archivedAt)
      .map((p) => this.toProjectSummary(p, userId));
    const notifications = this.listNotifications(userId);
    const contributions = this.db.contributions
      .filter((c) => c.userId === userId)
      .map((c) => this.toContributionRecord(c))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const maintainedProjectIds = new Set([
      ...createdProjects.map((p) => p.id),
      ...this.db.members
        .filter((m) => m.userId === userId && m.membershipStatus === 'active' && (m.role === 'owner' || m.role === 'maintainer'))
        .map((m) => m.projectId),
    ]);
    const pendingRequests = this.db.members
      .filter((m) => m.membershipStatus === 'pending' && maintainedProjectIds.has(m.projectId))
      .map((m) => {
        const project = this.findProjectById(m.projectId);
        const applicant = this.findUserById(m.userId);
        return {
          id: m.id,
          projectId: m.projectId,
          projectName: project?.name ?? 'Unknown',
          projectSlug: project?.slug ?? '',
          userId: m.userId,
          displayName: applicant?.displayName ?? 'Unknown',
          username: applicant?.username ?? 'unknown',
          skills: applicant?.skills ?? [],
          requestMessage: m.requestMessage ?? '',
          requestSkills: m.requestSkills ?? '',
        };
      });

    const activeProjectIds = new Set([
      ...createdProjects.filter((p) => !p.archivedAt).map((p) => p.id),
      ...joinedProjects.map((p) => p.id),
    ]);
    const upcomingMilestones = this.db.milestones
      .filter((ms) => activeProjectIds.has(ms.projectId) && ms.status !== 'completed')
      .map((ms) => {
        const project = this.findProjectById(ms.projectId);
        return {
          ...ms,
          projectName: project?.name ?? 'Unknown',
          projectSlug: project?.slug ?? '',
        };
      })
      .slice(0, 6);

    return {
      user: this.toPublicUser(user),
      createdProjects,
      joinedProjects,
      assignedTasks,
      bookmarkedProjects,
      notifications,
      contributions,
      pendingRequests,
      upcomingMilestones,
    };
  }

  listNotifications(userId: string): NotificationItem[] {
    return this.db.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  markNotificationRead(userId: string, notificationId: string): boolean {
    const item = this.db.notifications.find((n) => n.id === notificationId && n.userId === userId);
    if (!item) return false;
    item.readAt = new Date().toISOString();
    return true;
  }

  markAllNotificationsRead(userId: string): void {
    const now = new Date().toISOString();
    for (const item of this.db.notifications) {
      if (item.userId === userId && !item.readAt) {
        item.readAt = now;
      }
    }
  }

  search(rawQuery: string, viewerId?: string | null): SearchResults {
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      return { projects: [], users: [], discussions: [], communityPosts: [] };
    }
    const projects = this.listProjects(viewerId)
      .filter((p) =>
        [p.name, p.shortDescription, p.category, ...p.technologies, ...p.requiredRoles]
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 8);
    const users = this.db.users
      .filter(
        (u) =>
          !u.deactivatedAt &&
          [u.displayName, u.username, u.bio, ...u.skills, ...u.interests]
            .join(' ')
            .toLowerCase()
            .includes(q),
      )
      .map((u) => this.toPublicUser(u))
      .slice(0, 6);
    const discussions = this.db.discussions
      .filter((d) => {
        const proj = this.findProjectById(d.projectId);
        if (!proj || proj.isDraft || proj.archivedAt || proj.visibility !== 'public') return false;
        return `${d.title} ${d.content}`.toLowerCase().includes(q);
      })
      .map((d) => {
        const project = this.findProjectById(d.projectId)!;
        return {
          id: d.id,
          projectSlug: project.slug,
          projectName: project.name,
          title: d.title,
          kind: d.kind,
          createdAt: d.createdAt,
        };
      })
      .slice(0, 6);
    const communityPosts = this.db.communityPosts
      .filter((p) => `${p.title} ${p.content}`.toLowerCase().includes(q))
      .map((p) => {
        const author = this.findUserById(p.userId);
        return {
          id: p.id,
          title: p.title,
          category: p.category,
          displayName: author?.displayName ?? 'Unknown',
          username: author?.username ?? 'unknown',
          createdAt: p.createdAt,
        };
      })
      .slice(0, 6);

    return { projects, users, discussions, communityPosts };
  }

  private addActivity(projectId: string, actorId: string, action: string, summary: string): void {
    this.db.activity.unshift({
      id: `act-${crypto.randomUUID()}`,
      projectId,
      actorId,
      action,
      summary,
      createdAt: new Date().toISOString(),
    });
  }

  // --- Phase 2–6 modular helpers ---
  searchActiveUsers(query: string): PublicUser[] {
    const q = query.trim().toLowerCase();
    return this.db.users
      .filter((u) => !u.deactivatedAt)
      .filter((u) => {
        if (!q) return true;
        return (
          u.username.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q) ||
          u.skills.some((s) => s.toLowerCase().includes(q))
        );
      })
      .slice(0, 12)
      .map((u) => this.toPublicUser(u));
  }

  getProjectMetaBySlug(slug: string) {
    const project = this.findProjectBySlug(slug);
    if (!project) return null;
    const tasks = this.db.tasks.filter((t) => t.projectId === project.id);
    const milestones = this.db.milestones.filter((m) => m.projectId === project.id);
    const discussions = this.db.discussions.filter((d) => d.projectId === project.id);
    const members = this.db.members.filter((m) => m.projectId === project.id);
    return { project, tasks, milestones, discussions, members };
  }

  getUserRoleInProject(projectId: string, userId: string): MemberRole | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    if (project.ownerId === userId) return 'owner';
    const membership = this.db.members.find(
      (m) => m.projectId === projectId && m.userId === userId && m.membershipStatus === 'active'
    );
    return membership?.role ?? null;
  }

  addActiveMemberFromInvite(projectId: string, userId: string, role: MemberRole): void {
    const existing = this.db.members.find((m) => m.projectId === projectId && m.userId === userId);
    if (existing) {
      existing.membershipStatus = 'active';
      existing.role = role;
      return;
    }
    this.db.members.push({
      id: `mem-${crypto.randomUUID()}`,
      projectId,
      userId,
      role,
      membershipStatus: 'active',
      joinedAt: new Date().toISOString(),
    });
  }

  pushNotification(userId: string, type: NotificationItem['type'], content: string, linkPath?: string): void {
    this.db.notifications.unshift({
      id: `notif-${crypto.randomUUID()}`,
      userId,
      type,
      content,
      linkPath: linkPath ?? null,
      readAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  listModerationReports() {
    return this.db.reports.map((r) => {
      const reporter = this.findUserById(r.reporterId);
      return {
        ...r,
        reporterUsername: reporter?.username ?? 'unknown',
      };
    });
  }

  updateModerationReportStatus(
    reportId: string,
    status: 'open' | 'reviewing' | 'resolved' | 'dismissed'
  ) {
    const report = this.db.reports.find((r) => r.id === reportId);
    if (!report) return null;
    report.status = status;
    return report;
  }

  buildSafeUserExport(userId: string) {
    const user = this.findUserById(userId);
    if (!user) return null;
    return {
      exportedAt: new Date().toISOString(),
      account: this.toPublicUser(user),
      memberships: this.db.members.filter((m) => m.userId === userId),
      contributions: this.db.contributions.filter((c) => c.userId === userId),
      bookmarks: this.db.bookmarks.filter((b) => b.userId === userId),
      notificationsCount: this.db.notifications.filter((n) => n.userId === userId).length,
      note: 'Sensitive authentication credentials (password hashes and session tokens) are strictly excluded.',
    };
  }

  getV3AggregateStats() {
    const activeUsers = this.db.users.filter((u) => !u.deactivatedAt);
    const deactivatedUsers = this.db.users.filter((u) => Boolean(u.deactivatedAt));
    const activeProjects = this.db.projects.filter((p) => !p.archivedAt);
    return {
      users: activeUsers.length,
      deactivatedUsers: deactivatedUsers.length,
      demoUsers: activeUsers.filter((u) => u.isDemo).length,
      projects: activeProjects.length,
      communityPosts: this.db.communityPosts.length,
      openReports: this.db.reports.filter((r) => r.status === 'open' || r.status === 'reviewing').length,
      roleBreakdown: {
        user: activeUsers.filter((u) => u.platformRole === 'user').length,
        moderator: activeUsers.filter((u) => u.platformRole === 'moderator').length,
        admin: activeUsers.filter((u) => u.platformRole === 'admin').length,
      },
      maturityBreakdown: {
        idea: activeProjects.filter((p) => p.maturityLevel === 'idea').length,
        active: activeProjects.filter((p) => p.maturityLevel === 'active').length,
        established: activeProjects.filter((p) => p.maturityLevel === 'established').length,
      },
      verificationBreakdown: {
        maintainerApproved: this.db.contributions.filter((c) => c.verificationStatus === 'maintainer_approved').length,
        automaticallyVerified: this.db.contributions.filter((c) => c.verificationStatus === 'automatically_verified').length,
        selfReported: this.db.contributions.filter((c) => c.verificationStatus === 'self_reported').length,
      },
      sampleUsers: activeUsers.slice(0, 50).map((u) => ({
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        displayName: u.displayName,
        email: u.email,
        platform_role: u.platformRole,
        platformRole: u.platformRole,
        skills: u.skills,
        availability: u.availability,
        is_demo: u.isDemo ? 1 : 0,
        isDemo: u.isDemo,
        email_verified_at: u.emailVerified ? u.createdAt : null,
        deactivated_at: u.deactivatedAt ?? null,
        created_at: u.createdAt,
        createdAt: u.createdAt,
      })),
    };
  }

  listAdminUsers(options: { q?: string; role?: string; status?: string; limit?: number; offset?: number }) {
    const q = (options.q ?? '').trim().toLowerCase();
    const role = (options.role ?? '').trim();
    const status = (options.status ?? '').trim();
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const offset = Math.max(options.offset ?? 0, 0);
    const filtered = this.db.users.filter((u) => {
      if (q && ![u.username, u.displayName, u.email].some((v) => v.toLowerCase().includes(q))) return false;
      if ((role === 'user' || role === 'moderator' || role === 'admin') && u.platformRole !== role) return false;
      if (status === 'active' && u.deactivatedAt) return false;
      if (status === 'deactivated' && !u.deactivatedAt) return false;
      return true;
    });
    const sorted = [...filtered].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      total: sorted.length,
      users: sorted.slice(offset, offset + limit).map((u) => ({
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        email: u.email,
        platform_role: u.platformRole,
        availability: u.availability,
        is_demo: u.isDemo ? 1 : 0,
        email_verified_at: u.emailVerified ? u.createdAt : null,
        deactivated_at: u.deactivatedAt ?? null,
        created_at: u.createdAt,
      })),
    };
  }

  setUserPlatformRole(targetUserId: string, nextRole: 'user' | 'moderator' | 'admin') {
    const target = this.db.users.find((u) => u.id === targetUserId);
    if (!target) return { ok: false as const, status: 404, error: 'Account not found.' };
    if (target.platformRole === 'admin' && nextRole !== 'admin' && !target.deactivatedAt && !target.isDemo) {
      const otherAdmins = this.db.users.filter(
        (u) => u.platformRole === 'admin' && !u.deactivatedAt && !u.isDemo && u.id !== target.id,
      );
      if (otherAdmins.length < 1) {
        return { ok: false as const, status: 409, error: 'Cannot demote the last active non-demo administrator.' };
      }
    }
    target.platformRole = nextRole;
    return { ok: true as const, user: this.toPublicUser(target) };
  }

  getUserContributionCounts(userId: string) {
    const contribs = this.db.contributions.filter((c) => c.userId === userId);
    const posts = this.db.communityPosts.filter((p) => p.userId === userId);
    return {
      maintainerApproved: contribs.filter((c) => c.verificationStatus === 'maintainer_approved').length,
      selfReported: contribs.filter((c) => c.verificationStatus === 'self_reported').length,
      publishedPosts: posts.length,
    };
  }

  countActiveSessions(): number {
    const now = Date.now();
    this.db.sessions = this.db.sessions.filter((s) => Date.parse(s.expiresAt) >= now);
    return this.db.sessions.length;
  }

  listUserSessions(userId: string) {
    const now = Date.now();
    this.db.sessions = this.db.sessions.filter((s) => Date.parse(s.expiresAt) >= now);
    return this.db.sessions
      .filter((s) => s.userId === userId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((s) => ({
        id: s.id,
        createdAt: s.createdAt,
        lastSeenAt: null,
        expiresAt: s.expiresAt,
      }));
  }

  revokeSessionById(userId: string, sessionId: string): boolean {
    const before = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((s) => !(s.userId === userId && s.id === sessionId));
    return this.db.sessions.length < before;
  }

  revokeAllSessionsCount(userId: string): number {
    const before = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((s) => s.userId !== userId);
    return before - this.db.sessions.length;
  }

  adminDeactivateUser(userId: string): { ok: true; deactivatedAt: string; revokedSessions: number } | { ok: false; status: number; error: string } {
    const target = this.db.users.find((u) => u.id === userId);
    if (!target) return { ok: false, status: 404, error: 'Account not found.' };
    if (target.isDemo) return { ok: false, status: 403, error: 'Demo accounts cannot be deactivated.' };
    if (target.platformRole === 'admin' && !target.deactivatedAt) {
      const otherAdmins = this.db.users.filter(
        (u) => u.platformRole === 'admin' && !u.deactivatedAt && !u.isDemo && u.id !== target.id,
      );
      if (otherAdmins.length < 1) {
        return { ok: false, status: 409, error: 'Cannot deactivate the last active non-demo administrator.' };
      }
    }
    const now = new Date().toISOString();
    target.deactivatedAt = now;
    target.updatedAt = now;
    const revokedSessions = this.revokeAllSessionsCount(userId);
    return { ok: true, deactivatedAt: now, revokedSessions };
  }

  adminReactivateUser(userId: string): { ok: true } | { ok: false; status: number; error: string } {
    const target = this.db.users.find((u) => u.id === userId);
    if (!target) return { ok: false, status: 404, error: 'Account not found.' };
    target.deactivatedAt = null;
    target.updatedAt = new Date().toISOString();
    return { ok: true };
  }

  getAdminUserActivity(userId: string) {
    return {
      projectsCount: this.db.projects.filter((p) => p.ownerId === userId).length,
      postsCount: this.db.communityPosts.filter((p) => p.userId === userId).length,
      contributionsCount: this.db.contributions.filter((c) => c.userId === userId).length,
      reportsFiledCount: this.db.reports.filter((r) => r.reporterId === userId).length,
      activeSessionCount: this.listUserSessions(userId).length,
    };
  }

  findCommunityPostMeta(postId: string) {
    const post = this.db.communityPosts.find((p) => p.id === postId);
    if (!post) return null;
    return { id: post.id, userId: post.userId, title: post.title, content: post.content, category: post.category };
  }
}
