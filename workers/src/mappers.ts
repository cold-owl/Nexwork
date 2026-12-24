import type {
  CommunityCategory,
  ContributionReviewStatus,
  ContributionType,
  DifficultyLevel,
  DiscussionKind,
  MaturityLevel,
  MemberRole,
  MembershipStatus,
  MilestoneStatus,
  NotificationItem,
  NotificationType,
  PlatformRole,
  ProjectCategory,
  ProjectType,
  PublicUser,
  TaskPriority,
  TaskStatus,
  VerificationStatus,
} from '../../src/types/domain.ts';

export interface UserRow {
  id: string;
  username: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  bio: string;
  location: string;
  avatar_url: string | null;
  github_username: string | null;
  github_url: string | null;
  gh_user_id?: string | null;
  gh_login?: string | null;
  gh_display_name?: string | null;
  gh_avatar_url?: string | null;
  gh_profile_url?: string | null;
  gh_connected_at?: string | null;
  gh_connected?: boolean;
  availability: 'open' | 'selective' | 'busy';
  platform_role: PlatformRole;
  email_verified_at: string | null;
  skills_json: string;
  interests_json: string;
  is_demo: number;
  deactivated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectRow {
  id: string;
  slug: string;
  owner_id: string;
  owner_name?: string;
  owner_username?: string;
  name: string;
  short_description: string;
  full_description: string;
  category: ProjectCategory;
  project_type: ProjectType;
  maturity_level: MaturityLevel;
  difficulty: DifficultyLevel;
  visibility: 'public' | 'unlisted';
  license: string;
  accepting_contributors: number;
  beginners_welcome: number;
  collaborators_sought: number;
  repository_url: string | null;
  getting_started: string;
  goals_json: string;
  contribution_guidelines: string;
  code_of_conduct: string;
  banner_url: string | null;
  is_draft: number;
  is_demo: number;
  archived_at: string | null;
  last_activity_at: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectSkillRow {
  project_id: string;
  skill_name: string;
  kind: 'technology' | 'role' | 'domain';
}

export interface ProjectMemberRow {
  id: string;
  project_id: string;
  user_id: string;
  username: string;
  display_name: string;
  skills_json: string;
  role: MemberRole;
  membership_status: MembershipStatus;
  request_message: string;
  request_skills: string;
  joined_at: string;
}

export interface ProjectTaskRow {
  id: string;
  project_id: string;
  creator_id: string;
  assigned_user_id: string | null;
  assigned_user_name: string | null;
  assigned_username: string | null;
  milestone_id: string | null;
  title: string;
  description: string;
  difficulty: DifficultyLevel;
  status: TaskStatus;
  priority: TaskPriority;
  labels_json: string;
  created_at: string;
  updated_at: string;
}

export interface TaskCommentRow {
  id: string;
  task_id: string;
  user_id: string;
  username: string;
  display_name: string;
  content: string;
  created_at: string;
}

export interface ProjectMilestoneRow {
  id: string;
  project_id: string;
  title: string;
  description: string;
  due_date: string | null;
  status: MilestoneStatus;
}

export interface DiscussionRow {
  id: string;
  project_id: string;
  user_id: string;
  username: string;
  display_name: string;
  title: string;
  content: string;
  kind: DiscussionKind;
  created_at: string;
  updated_at: string;
}

export interface DiscussionCommentRow {
  id: string;
  discussion_id: string;
  user_id: string;
  username: string;
  display_name: string;
  content: string;
  created_at: string;
}

export interface ContributionRow {
  id: string;
  project_id: string;
  project_slug: string;
  project_name: string;
  user_id: string;
  username: string;
  display_name: string;
  contribution_type: ContributionType;
  description: string;
  evidence_url: string | null;
  verification_status: VerificationStatus;
  review_status: ContributionReviewStatus;
  review_note: string;
  reviewed_at: string | null;
  reviewed_by_user_id: string | null;
  reviewed_by_name: string | null;
  is_demo: number;
  created_at: string;
}

export interface ActivityRow {
  id: string;
  project_id: string;
  actor_name: string;
  actor_username: string;
  action: string;
  summary: string;
  created_at: string;
}

export interface CommunityPostRow {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  project_id: string | null;
  project_slug: string | null;
  project_name: string | null;
  category: CommunityCategory;
  title: string;
  content: string;
  is_demo: number;
  created_at: string;
}

export interface CommunityCommentRow {
  id: string;
  post_id: string;
  user_id: string;
  username: string;
  display_name: string;
  content: string;
  created_at: string;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  content: string;
  link_path: string | null;
  read_at: string | null;
  created_at: string;
}

export function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export function toPublicUser(row: UserRow): PublicUser {
  const isDemo = row.is_demo === 1;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    location: row.location,
    avatarUrl: row.avatar_url,
    githubUsername: row.gh_login ?? row.github_username,
    githubUrl: row.gh_profile_url ?? row.github_url,
    githubUserId: row.gh_user_id ?? null,
    githubDisplayName: row.gh_display_name ?? null,
    githubAvatarUrl: row.gh_avatar_url ?? null,
    githubConnected: Boolean(row.gh_connected),
    githubLinkedAt: row.gh_connected_at ?? null,
    availability: row.availability,
    platformRole: row.platform_role,
    skills: parseStringArray(row.skills_json),
    interests: parseStringArray(row.interests_json),
    // Defense-in-depth: demo accounts can never surface as email-verified
    emailVerified: !isDemo && Boolean(row.email_verified_at),
    isDemo,
    createdAt: row.created_at,
  };
}

export function toNotificationItem(row: NotificationRow): NotificationItem {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    content: row.content,
    linkPath: row.link_path,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}
