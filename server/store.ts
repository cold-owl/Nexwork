import crypto from 'node:crypto';
import type {
  CommunityPost,
  ContributionRecord,
  MembershipStatus,
  NotificationItem,
  ProjectDetail,
  ProjectDiscussion,
  ProjectMember,
  ProjectSummary,
  ProjectTask,
  PublicUser,
  SearchResults,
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

  hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verifyPassword(password: string, storedHash: string | null): boolean {
    if (!storedHash || !storedHash.includes(':')) return false;
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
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
      emailVerified: user.emailVerified,
      isDemo: user.isDemo,
      createdAt: user.createdAt,
    };
  }

  findUserById(id: string): StoredUser | undefined {
    return this.db.users.find((u) => u.id === id);
  }

  findUserByUsername(username: string): StoredUser | undefined {
    const normalized = username.toLowerCase();
    return this.db.users.find((u) => u.username.toLowerCase() === normalized);
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const normalized = email.toLowerCase();
    return this.db.users.find((u) => u.email.toLowerCase() === normalized);
  }

  registerUser(input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    skills: string[];
  }): { user: PublicUser; token: string } | { error: string; status: number } {
    if (this.findUserByEmail(input.email)) {
      return { error: 'An account with this email already exists.', status: 409 };
    }
    if (this.findUserByUsername(input.username)) {
      return { error: 'That username is already taken.', status: 409 };
    }

    const now = new Date().toISOString();
    const user: StoredUser = {
      id: `u-${crypto.randomUUID()}`,
      username: input.username.toLowerCase(),
      email: input.email.toLowerCase(),
      passwordHash: this.hashPassword(input.password),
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

  authenticateUser(email: string, password: string): { user: PublicUser; token: string } | null {
    const user = this.findUserByEmail(email);
    if (!user || !this.verifyPassword(password, user.passwordHash)) {
      return null;
    }
    const token = this.createSession(user.id);
    return { user: this.toPublicUser(user), token };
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
    const tokenHash = this.hashToken(token);
    const session = this.db.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    if (Date.parse(session.expiresAt) < Date.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.id !== session.id);
      return null;
    }
    return this.findUserById(session.userId) ?? null;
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
    if (!user) return null;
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
      isBookmarked,
      lastActivityAt: project.lastActivityAt,
      createdAt: project.createdAt,
    };
  }

  listProjects(viewerId?: string | null, includeDraftsForOwner = false): ProjectSummary[] {
    return this.db.projects
      .filter((p) => !p.isDraft || (includeDraftsForOwner && viewerId && p.ownerId === viewerId))
      .map((p) => this.toProjectSummary(p, viewerId))
      .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  }

  getProjectDetail(slug: string, viewerId?: string | null): ProjectDetail | null {
    const project = this.db.projects.find((p) => p.slug.toLowerCase() === slug.toLowerCase());
    if (!project) return null;
    if (project.isDraft && project.ownerId !== viewerId) return null;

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
          joinedAt: m.joinedAt,
        };
      });

    const tasks: ProjectTask[] = this.db.tasks
      .filter((t) => t.projectId === project.id)
      .map((t) => {
        const assignee = t.assignedUserId ? this.findUserById(t.assignedUserId) : undefined;
        return {
          id: t.id,
          projectId: t.projectId,
          creatorId: t.creatorId,
          assignedUserId: t.assignedUserId,
          assignedUserName: assignee?.displayName ?? null,
          assignedUsername: assignee?.username ?? null,
          title: t.title,
          description: t.description,
          difficulty: t.difficulty,
          status: t.status,
          priority: t.priority,
          labels: t.labels,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        };
      })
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
      verificationStatus: c.verificationStatus,
      reviewedByName: reviewer?.displayName ?? null,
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
      joinedAt: now,
    });

    if (input.initialMilestoneTitle?.trim()) {
      this.db.milestones.push({
        id: `ms-${crypto.randomUUID()}`,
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

  requestToJoin(projectId: string, userId: string): { status: MembershipStatus } | { error: string; statusCode: number } {
    const project = this.findProjectById(projectId);
    if (!project) return { error: 'Project not found.', statusCode: 404 };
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
      joinedAt: now,
    });
    const applicant = this.findUserById(userId);
    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: project.ownerId,
      type: 'invitation',
      content: `${applicant?.displayName ?? 'A developer'} requested to join ${project.name}.`,
      linkPath: `/projects/${project.slug}`,
      readAt: null,
      createdAt: now,
    });
    this.addActivity(projectId, userId, 'requested', 'Requested to join the project team');
    return { status: 'pending' };
  }

  updateMemberStatus(
    projectId: string,
    targetUserId: string,
    status: MembershipStatus,
    actorId: string,
  ): ProjectMember | null {
    const project = this.findProjectById(projectId);
    const member = this.db.members.find((m) => m.projectId === projectId && m.userId === targetUserId);
    if (!project || !member) return null;
    member.membershipStatus = status;
    const now = new Date().toISOString();
    project.lastActivityAt = now;
    this.recomputeProjectMaturity(project);
    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: targetUserId,
      type: 'invitation',
      content:
        status === 'active'
          ? `Your request to join ${project.name} was approved.`
          : `Your membership status in ${project.name} changed to ${status}.`,
      linkPath: `/projects/${project.slug}`,
      readAt: null,
      createdAt: now,
    });
    this.addActivity(projectId, actorId, 'membership', `Updated collaborator status to ${status}`);
    return this.getMembership(projectId, targetUserId);
  }

  createTask(
    projectId: string,
    creatorId: string,
    input: { title: string; description: string; difficulty: ProjectTask['difficulty']; priority: ProjectTask['priority']; labels: string[] },
  ): ProjectTask | null {
    const project = this.findProjectById(projectId);
    if (!project) return null;
    const now = new Date().toISOString();
    const task = {
      id: `t-${crypto.randomUUID()}`,
      projectId,
      creatorId,
      assignedUserId: null,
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
    return {
      ...task,
      assignedUserName: null,
      assignedUsername: null,
    };
  }

  updateTask(
    projectId: string,
    taskId: string,
    actorId: string,
    patch: { status: ProjectTask['status']; assignedUserId?: string | null },
  ): ProjectTask | null {
    const project = this.findProjectById(projectId);
    const task = this.db.tasks.find((t) => t.id === taskId && t.projectId === projectId);
    if (!project || !task) return null;
    const now = new Date().toISOString();
    task.status = patch.status;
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
    this.addActivity(projectId, actorId, 'task_updated', `Moved "${task.title}" to ${task.status.replace('_', ' ')}`);
    const assignee = task.assignedUserId ? this.findUserById(task.assignedUserId) : undefined;
    return {
      ...task,
      assignedUserName: assignee?.displayName ?? null,
      assignedUsername: assignee?.username ?? null,
    };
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
      // Server-enforced: user-submitted records always start as self_reported
      verificationStatus: 'self_reported',
      reviewedByUserId: null,
      isDemo: false,
      createdAt: now,
    };
    this.db.contributions.unshift(record);
    project.lastActivityAt = now;
    this.addActivity(projectId, userId, 'contribution', 'Logged a self-reported contribution record');
    return this.toContributionRecord(record);
  }

  approveContribution(contributionId: string, reviewerId: string): ContributionRecord | null {
    const record = this.db.contributions.find((c) => c.id === contributionId);
    if (!record) return null;
    record.verificationStatus = 'maintainer_approved';
    record.reviewedByUserId = reviewerId;
    const project = this.findProjectById(record.projectId);
    const now = new Date().toISOString();
    if (project) {
      project.lastActivityAt = now;
      this.addActivity(project.id, reviewerId, 'approved', 'Approved a contributor record');
    }
    this.db.notifications.unshift({
      id: `n-${crypto.randomUUID()}`,
      userId: record.userId,
      type: 'contribution_approval',
      content: `Your contribution in ${project?.name ?? 'a project'} was approved by a maintainer.`,
      linkPath: project ? `/projects/${project.slug}` : '/dashboard',
      readAt: null,
      createdAt: now,
    });
    return this.toContributionRecord(record);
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
        return {
          id: post.id,
          userId: post.userId,
          username: author?.username ?? 'unknown',
          displayName: author?.displayName ?? 'Unknown',
          projectId: post.projectId,
          projectSlug: project?.slug ?? null,
          projectName: project?.name ?? null,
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

  createCommunityPost(
    userId: string,
    input: { title: string; content: string; category: CommunityPost['category']; projectId?: string | null },
  ): CommunityPost {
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

  toggleCommunityReaction(postId: string, userId: string): CommunityPost | null {
    const post = this.db.communityPosts.find((p) => p.id === postId);
    if (!post) return null;
    if (post.reactedUserIds.includes(userId)) {
      post.reactedUserIds = post.reactedUserIds.filter((id) => id !== userId);
    } else {
      post.reactedUserIds.push(userId);
    }
    return this.listCommunityPosts(userId).find((p) => p.id === postId) ?? null;
  }

  addCommunityComment(postId: string, userId: string, content: string): CommunityPost | null {
    const post = this.db.communityPosts.find((p) => p.id === postId);
    if (!post) return null;
    post.comments.push({
      id: `cpc-${crypto.randomUUID()}`,
      userId,
      content,
      createdAt: new Date().toISOString(),
    });
    return this.listCommunityPosts(userId).find((p) => p.id === postId) ?? null;
  }

  getUserProfileData(username: string) {
    const user = this.findUserByUsername(username);
    if (!user) return null;
    const memberProjectIds = new Set(
      this.db.members
        .filter((m) => m.userId === user.id && m.membershipStatus === 'active')
        .map((m) => m.projectId),
    );
    const projects = this.db.projects
      .filter((p) => !p.isDraft && (p.ownerId === user.id || memberProjectIds.has(p.id)))
      .map((p) => this.toProjectSummary(p, null));
    const contributions = this.db.contributions
      .filter((c) => c.userId === user.id)
      .map((c) => this.toContributionRecord(c))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const roles = this.db.members
      .filter((m) => m.userId === user.id && m.membershipStatus === 'active')
      .map((m) => {
        const project = this.findProjectById(m.projectId);
        return {
          projectName: project?.name ?? 'Unknown',
          projectSlug: project?.slug ?? '',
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
      .filter((p) => p.ownerId !== userId && joinedProjectIds.has(p.id))
      .map((p) => this.toProjectSummary(p, userId));
    const assignedTasks = this.db.tasks
      .filter((t) => t.assignedUserId === userId)
      .map((t) => {
        const project = this.findProjectById(t.projectId);
        return {
          ...t,
          projectName: project?.name ?? 'Unknown',
          projectSlug: project?.slug ?? '',
        };
      });
    const bookmarkedIds = new Set(
      this.db.bookmarks.filter((b) => b.userId === userId).map((b) => b.projectId),
    );
    const bookmarkedProjects = this.db.projects
      .filter((p) => bookmarkedIds.has(p.id))
      .map((p) => this.toProjectSummary(p, userId));
    const notifications = this.listNotifications(userId);
    const contributions = this.db.contributions
      .filter((c) => c.userId === userId)
      .map((c) => this.toContributionRecord(c))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const ownedProjectIds = new Set(createdProjects.map((p) => p.id));
    const pendingRequests = this.db.members
      .filter((m) => m.membershipStatus === 'pending' && ownedProjectIds.has(m.projectId))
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
        };
      });

    return {
      user: this.toPublicUser(user),
      createdProjects,
      joinedProjects,
      assignedTasks,
      bookmarkedProjects,
      notifications,
      contributions,
      pendingRequests,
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
      return { projects: [], users: [], discussions: [] };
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
      .filter((u) =>
        [u.displayName, u.username, u.bio, ...u.skills, ...u.interests]
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .map((u) => this.toPublicUser(u))
      .slice(0, 6);
    const discussions = this.db.discussions
      .filter((d) => `${d.title} ${d.content}`.toLowerCase().includes(q))
      .map((d) => {
        const project = this.findProjectById(d.projectId);
        return {
          id: d.id,
          projectSlug: project?.slug ?? '',
          projectName: project?.name ?? 'Unknown',
          title: d.title,
          kind: d.kind,
          createdAt: d.createdAt,
        };
      })
      .slice(0, 6);

    return { projects, users, discussions };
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
}
