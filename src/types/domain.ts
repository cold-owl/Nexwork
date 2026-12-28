export type PlatformRole = 'user' | 'moderator' | 'admin';

export type ProjectCategory =
  | 'AI and machine learning'
  | 'Web development'
  | 'Mobile applications'
  | 'Systems programming'
  | 'Game development'
  | 'Robotics'
  | 'Hardware'
  | 'Open source'
  | 'Research'
  | 'Developer tools'
  | 'Other';

export const PROJECT_CATEGORIES: readonly ProjectCategory[] = [
  'AI and machine learning',
  'Web development',
  'Mobile applications',
  'Systems programming',
  'Game development',
  'Robotics',
  'Hardware',
  'Open source',
  'Research',
  'Developer tools',
  'Other',
];

export type ProjectType = 'new_idea' | 'existing_repo' | 'research' | 'experimental';
export type MaturityLevel = 'idea' | 'active' | 'established';
export type DifficultyLevel = 'beginner' | 'intermediate' | 'advanced';
export type TaskStatus = 'open' | 'in_progress' | 'in_review' | 'completed';
export type TaskPriority = 'low' | 'medium' | 'high';
export type MemberRole = 'owner' | 'maintainer' | 'reviewer' | 'contributor' | 'designer' | 'researcher';
export type MembershipStatus = 'pending' | 'active' | 'invited' | 'declined';
export type MilestoneStatus = 'planned' | 'in_progress' | 'completed';
export type DiscussionKind = 'discussion' | 'question' | 'decision' | 'announcement';
export type CommunityCategory =
  | 'general'
  | 'help'
  | 'show_and_tell'
  | 'research'
  | 'ideas'
  | 'technical'
  | 'announcements';

export const COMMUNITY_CATEGORIES: readonly { id: CommunityCategory; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'help', label: 'Help' },
  { id: 'show_and_tell', label: 'Show and tell' },
  { id: 'research', label: 'Research' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'technical', label: 'Technical' },
  { id: 'announcements', label: 'Announcements' },
];

export type ContributionType =
  | 'pull_request'
  | 'task_completion'
  | 'documentation'
  | 'testing'
  | 'design'
  | 'code_review'
  | 'research';

export type VerificationStatus =
  | 'self_reported'
  | 'automatically_verified'
  | 'maintainer_approved';

export type ContributionReviewStatus = 'pending' | 'approved' | 'rejected';

export type ReportTargetType = 'project' | 'user' | 'discussion' | 'post' | 'comment';

export type NotificationType =
  | 'invitation'
  | 'task_assignment'
  | 'discussion_reply'
  | 'contribution_approval'
  | 'mention'
  | 'system';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  location: string;
  avatarUrl: string | null;
  githubUsername: string | null;
  githubUrl: string | null;
  githubUserId?: string | null;
  githubDisplayName?: string | null;
  githubAvatarUrl?: string | null;
  githubConnected?: boolean;
  githubLinkedAt?: string | null;
  availability: 'open' | 'selective' | 'busy';
  platformRole: PlatformRole;
  skills: string[];
  interests: string[];
  emailVerified: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  slug: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  name: string;
  shortDescription: string;
  category: ProjectCategory;
  projectType: ProjectType;
  maturityLevel: MaturityLevel;
  difficulty: DifficultyLevel;
  license: string;
  acceptingContributors: boolean;
  beginnersWelcome: boolean;
  collaboratorsSought: number;
  repositoryUrl: string | null;
  githubRepo?: {
    fullName: string;
    owner: string;
    name: string;
    htmlUrl: string;
    visibility: string;
    defaultBranch: string;
    primaryLanguage: string | null;
    syncStatus: string;
    lastSyncedAt: string | null;
    stargazersCount?: number;
    forksCount?: number;
    openIssuesCount?: number;
  } | null;
  technologies: string[];
  requiredRoles: string[];
  contributorCount: number;
  openTaskCount: number;
  bannerUrl: string | null;
  isDraft: boolean;
  isDemo: boolean;
  archivedAt?: string | null;
  isBookmarked?: boolean;
  lastActivityAt: string;
  createdAt: string;
}

export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  username: string;
  displayName: string;
  skills: string[];
  role: MemberRole;
  membershipStatus: MembershipStatus;
  requestMessage?: string;
  requestSkills?: string;
  joinedAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  userId: string;
  username: string;
  displayName: string;
  content: string;
  createdAt: string;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  creatorId: string;
  assignedUserId: string | null;
  assignedUserName: string | null;
  assignedUsername: string | null;
  milestoneId: string | null;
  title: string;
  description: string;
  difficulty: DifficultyLevel;
  status: TaskStatus;
  priority: TaskPriority;
  labels: string[];
  comments?: TaskComment[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMilestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  dueDate: string | null;
  status: MilestoneStatus;
}

export interface DiscussionComment {
  id: string;
  discussionId: string;
  userId: string;
  username: string;
  displayName: string;
  content: string;
  createdAt: string;
}

export interface ProjectDiscussion {
  id: string;
  projectId: string;
  userId: string;
  username: string;
  displayName: string;
  title: string;
  content: string;
  kind: DiscussionKind;
  comments: DiscussionComment[];
  createdAt: string;
  updatedAt: string;
}

export interface ContributionRecord {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  userId: string;
  username: string;
  displayName: string;
  contributionType: ContributionType;
  description: string;
  evidenceUrl: string | null;
  verificationStatus: VerificationStatus;
  reviewStatus: ContributionReviewStatus;
  reviewNote: string;
  reviewedAt: string | null;
  reviewedByName: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface ProjectActivityItem {
  id: string;
  projectId: string;
  actorName: string;
  actorUsername: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  fullDescription: string;
  gettingStarted: string;
  goals: string[];
  contributionGuidelines: string;
  codeOfConduct: string;
  visibility: 'public' | 'unlisted';
  members: ProjectMember[];
  tasks: ProjectTask[];
  milestones: ProjectMilestone[];
  discussions: ProjectDiscussion[];
  contributions: ContributionRecord[];
  activity: ProjectActivityItem[];
  viewerMembership: ProjectMember | null;
}

export interface CommunityPost {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  projectId: string | null;
  projectSlug: string | null;
  projectName: string | null;
  category: CommunityCategory;
  title: string;
  content: string;
  reactionsCount: number;
  viewerReacted: boolean;
  comments: Array<{
    id: string;
    userId: string;
    username: string;
    displayName: string;
    content: string;
    createdAt: string;
  }>;
  isDemo: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: NotificationType;
  content: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface IntegrationStatus {
  runtime: 'preview-express' | 'cloudflare-workers';
  database: string;
  githubOAuthConfigured: boolean;
  turnstileConfigured: boolean;
  emailDeliveryConfigured: boolean;
  emailProvider?: 'gmail' | 'resend' | 'none';
  r2Configured: boolean;
  realtimeDurableObjects: 'planned' | 'unconfigured' | 'configured';
}

export interface SearchResults {
  projects: ProjectSummary[];
  users: PublicUser[];
  discussions: Array<{
    id: string;
    projectSlug: string;
    projectName: string;
    title: string;
    kind: DiscussionKind;
    createdAt: string;
  }>;
  communityPosts?: Array<{
    id: string;
    title: string;
    category: CommunityCategory;
    displayName: string;
    username: string;
    createdAt: string;
  }>;
}
