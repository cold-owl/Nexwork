import { Code2, Compass, Cpu, Layers, Wrench } from 'lucide-react';
import { getInitials } from '../../lib/format';
import type {
  ContributionType,
  DiscussionKind,
  MemberRole,
  MilestoneStatus,
  ProjectCategory,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';

export type WorkspaceTabId =
  | 'overview'
  | 'tasks'
  | 'discussions'
  | 'github'
  | 'knowledge'
  | 'team'
  | 'roadmap'
  | 'activity'
  | 'settings';

export type TaskQuickFilter =
  | 'all'
  | 'available'
  | 'open'
  | 'in_progress'
  | 'in_review'
  | 'completed';

export function normalizeWorkspaceTab(raw: string | null, canEdit: boolean): WorkspaceTabId {
  if (raw === 'contributors') return 'team';
  if (
    raw === 'overview' ||
    raw === 'tasks' ||
    raw === 'discussions' ||
    raw === 'github' ||
    raw === 'knowledge' ||
    raw === 'team' ||
    raw === 'roadmap' ||
    raw === 'activity'
  ) {
    return raw;
  }
  if (raw === 'settings' && canEdit) return 'settings';
  return 'overview';
}

export function parseCommaTags(raw: string, maxItems = 6, maxLen = 24): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const piece of raw.split(',')) {
    const cleaned = piece.trim().slice(0, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

export function formatTaskStatusLabel(status: TaskStatus): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'in_review':
      return 'In review';
    case 'completed':
      return 'Completed';
  }
}

export function formatPriorityLabel(priority: TaskPriority): string {
  switch (priority) {
    case 'high':
      return 'High priority';
    case 'medium':
      return 'Medium priority';
    case 'low':
      return 'Low priority';
  }
}

export function formatMilestoneStatusLabel(status: MilestoneStatus): string {
  switch (status) {
    case 'planned':
      return 'Planned';
    case 'in_progress':
      return 'In progress';
    case 'completed':
      return 'Completed';
  }
}

export function formatDiscussionKindLabel(kind: DiscussionKind): string {
  switch (kind) {
    case 'discussion':
      return 'Discussion';
    case 'question':
      return 'Question';
    case 'decision':
      return 'Technical decision';
    case 'announcement':
      return 'Announcement';
  }
}

export function formatContributionTypeLabel(type: ContributionType): string {
  switch (type) {
    case 'pull_request':
      return 'Pull request';
    case 'task_completion':
      return 'Task completion';
    case 'documentation':
      return 'Documentation';
    case 'testing':
      return 'Testing';
    case 'design':
      return 'Design';
    case 'code_review':
      return 'Code review';
    case 'research':
      return 'Research';
  }
}

export function formatActivityActionLabel(action: string): string {
  switch (action) {
    case 'created':
      return 'Project created';
    case 'updated':
      return 'Updated';
    case 'archived':
      return 'Archived';
    case 'restored':
      return 'Restored';
    case 'joined':
      return 'Team joined';
    case 'requested':
      return 'Join request';
    case 'approved':
      return 'Approved';
    case 'declined':
      return 'Declined';
    case 'removed':
      return 'Member removed';
    case 'task_created':
      return 'Task added';
    case 'task_updated':
      return 'Task updated';
    case 'task_deleted':
      return 'Task deleted';
    case 'milestone_created':
      return 'Milestone added';
    case 'milestone_updated':
      return 'Milestone updated';
    case 'milestone_deleted':
      return 'Milestone removed';
    case 'discussion_created':
      return 'Discussion';
    case 'submitted':
      return 'Contribution logged';
    case 'reviewed':
      return 'Contribution reviewed';
    default:
      return action.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

export function getRoleResponsibilityHint(role: MemberRole): string {
  switch (role) {
    case 'owner':
      return 'Project direction, governance, and repository oversight';
    case 'maintainer':
      return 'Reviews contributions, triages tasks, and manages team access';
    case 'reviewer':
      return 'Evaluates technical quality, specifications, and edge cases';
    case 'designer':
      return 'Interface architecture, usability, and visual systems';
    case 'researcher':
      return 'Investigation, benchmarks, and evaluation notes';
    case 'contributor':
    default:
      return 'Implements tasks, fixes, tests, and documentation';
  }
}

export function MemberAvatar({
  name,
  size = 'md',
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizeCls =
    size === 'sm'
      ? 'w-7 h-7 text-[10px]'
      : size === 'lg'
        ? 'w-10 h-10 text-xs'
        : 'w-8 h-8 text-[11px]';

  return (
    <span
      aria-hidden="true"
      className={`${sizeCls} rounded-md border border-line bg-canvas-subtle text-ink-secondary font-mono font-medium inline-flex items-center justify-center shrink-0 select-none`}
    >
      {getInitials(name)}
    </span>
  );
}

export function ProjectIdentityMark({
  name,
  category,
}: {
  name: string;
  category: ProjectCategory;
}) {
  const iconCls = 'w-5 h-5 text-ink-secondary';
  const glyph = (() => {
    switch (category) {
      case 'Hardware':
      case 'Robotics':
        return <Cpu className={iconCls} aria-hidden="true" />;
      case 'Research':
        return <Compass className={iconCls} aria-hidden="true" />;
      case 'Developer tools':
        return <Wrench className={iconCls} aria-hidden="true" />;
      case 'Game development':
        return <Layers className={iconCls} aria-hidden="true" />;
      default:
        return <Code2 className={iconCls} aria-hidden="true" />;
    }
  })();

  return (
    <div
      className="w-11 h-11 md:w-12 md:h-12 rounded-lg border border-line-strong bg-surface flex items-center justify-center shrink-0"
      title={name}
      aria-hidden="true"
    >
      {glyph}
    </div>
  );
}
