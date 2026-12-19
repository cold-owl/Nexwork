import type { MaturityLevel, MemberRole, PlatformRole, ProjectMember } from '../types/domain.ts';

export function isProjectMaintainer(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  platformRole: PlatformRole = 'user',
): boolean {
  if (platformRole === 'admin') return true;
  if (!member || member.membershipStatus !== 'active') return false;
  return member.role === 'owner' || member.role === 'maintainer';
}

export function canManageMembers(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  platformRole: PlatformRole = 'user',
): boolean {
  return isProjectMaintainer(member, platformRole);
}

export function canEditProject(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  platformRole: PlatformRole = 'user',
): boolean {
  return isProjectMaintainer(member, platformRole);
}

export function canArchiveProject(
  ownerId: string,
  viewerUserId: string,
  platformRole: PlatformRole = 'user',
): boolean {
  if (platformRole === 'admin') return true;
  return ownerId === viewerUserId;
}

export function canManageMilestones(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  platformRole: PlatformRole = 'user',
): boolean {
  return isProjectMaintainer(member, platformRole);
}

export function canRemoveMember(
  actorMember: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  targetRole: MemberRole,
  platformRole: PlatformRole = 'user',
): boolean {
  if (targetRole === 'owner') return false;
  return isProjectMaintainer(actorMember, platformRole);
}

export function canEditContent(
  authorId: string,
  viewerUserId: string,
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null = null,
  platformRole: PlatformRole = 'user',
): boolean {
  if (platformRole === 'admin' || platformRole === 'moderator') return true;
  if (authorId === viewerUserId) return true;
  return isProjectMaintainer(member, platformRole);
}

export function canApproveContribution(
  reviewerMember: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  reviewerUserId: string,
  contributionAuthorId: string,
  platformRole: PlatformRole = 'user',
): boolean {
  if (reviewerUserId === contributionAuthorId) return false;
  return isProjectMaintainer(reviewerMember, platformRole);
}

export function canEditTask(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  viewerUserId: string,
  assignedUserId: string | null,
  platformRole: PlatformRole = 'user',
): boolean {
  if (isProjectMaintainer(member, platformRole)) return true;
  if (member?.membershipStatus === 'active' && assignedUserId === viewerUserId) return true;
  return false;
}

export function canDeleteTask(
  member: Pick<ProjectMember, 'role' | 'membershipStatus'> | null,
  viewerUserId: string,
  creatorId: string,
  platformRole: PlatformRole = 'user',
): boolean {
  if (isProjectMaintainer(member, platformRole)) return true;
  return member?.membershipStatus === 'active' && creatorId === viewerUserId;
}

export interface MaturityCriteriaInput {
  hasRepository: boolean;
  activeMaintainerCount: number;
  hasContributionGuidelines: boolean;
  hasCodeOfConduct: boolean;
  completedMilestoneCount: number;
  openOrCompletedTaskCount: number;
  contributorCount: number;
}

/**
 * Evaluates engineering maturity strictly by governance and practice criteria,
 * intentionally ignoring raw star or bookmark popularity.
 */
export function evaluateMaturityLevel(input: MaturityCriteriaInput): MaturityLevel {
  const meetsEstablished =
    input.hasRepository &&
    input.activeMaintainerCount >= 2 &&
    input.hasContributionGuidelines &&
    input.hasCodeOfConduct &&
    input.completedMilestoneCount >= 1;

  if (meetsEstablished) {
    return 'established';
  }

  const meetsActive =
    input.openOrCompletedTaskCount >= 1 &&
    (input.hasRepository || input.contributorCount >= 2 || input.completedMilestoneCount >= 1);

  if (meetsActive) {
    return 'active';
  }

  return 'idea';
}

export function formatRoleLabel(role: MemberRole): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'maintainer':
      return 'Maintainer';
    case 'reviewer':
      return 'Reviewer';
    case 'designer':
      return 'Designer';
    case 'researcher':
      return 'Researcher';
    case 'contributor':
    default:
      return 'Contributor';
  }
}
