import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useOptionalWorld } from '../app/WorldContext';
import { useFocusMode } from '../components/layout/AppLayout';
import { CollaborationRolesPanel } from '../components/projects/CollaborationRolesPanel';
import type {
  ContributionType,
  DifficultyLevel,
  DiscussionKind,
  MemberRole,
  MilestoneStatus,
  ProjectDetail,
  TaskPriority,
  TaskStatus,
} from '../types/domain';
import {
  canArchiveProject,
  canEditProject,
  canManageMembers,
  canManageMilestones,
} from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/StateViews';
import { WorkspaceHeader } from '../components/workspace/WorkspaceHeader';
import { WorkspaceSkeleton } from '../components/workspace/WorkspaceSkeleton';
import { WorkspaceOverviewTab } from '../components/workspace/WorkspaceOverviewTab';
import { WorkspaceTasksTab } from '../components/workspace/WorkspaceTasksTab';
import { WorkspaceDiscussionsTab } from '../components/workspace/WorkspaceDiscussionsTab';
import { WorkspaceTeamTab } from '../components/workspace/WorkspaceTeamTab';
import { ProjectCollaboratorsPanel } from '../components/network/ProjectCollaboratorsPanel';
import { WorkspaceRoadmapTab } from '../components/workspace/WorkspaceRoadmapTab';
import { WorkspaceActivityTab } from '../components/workspace/WorkspaceActivityTab';
import { WorkspaceKnowledgeTab } from '../components/workspace/WorkspaceKnowledgeTab';
import { WorkspaceGithubTab } from '../components/workspace/WorkspaceGithubTab';
import {
  WorkspaceSettingsTab,
  type ProjectSettingsPayload,
} from '../components/workspace/WorkspaceSettingsTab';
import {
  normalizeWorkspaceTab,
  type TaskQuickFilter,
  type WorkspaceTabId,
} from '../components/workspace/workspaceTypes';

const BASE_TABS: Array<{ id: WorkspaceTabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'discussions', label: 'Discussions' },
  { id: 'github', label: 'GitHub' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'team', label: 'Team' },
  { id: 'roadmap', label: 'Roadmap' },
  { id: 'activity', label: 'Activity' },
];

export default function ProjectDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const world = useOptionalWorld();
  const { focusMode, setFocusMode, toggleFocusMode } = useFocusMode();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Join request state
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMessage, setJoinMessage] = useState('');
  const [joinSkills, setJoinSkills] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  // Shared task quick filter (so Header/Overview "Contribute" can jump straight to Available tasks)
  const [taskFilter, setTaskFilter] = useState<TaskQuickFilter>('all');
  const [showCollaboratorFinder, setShowCollaboratorFinder] = useState(false);

  useEffect(() => {
    if (!focusMode) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      setFocusMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode, setFocusMode]);

  const noticeTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const showNotice = useCallback((text: string, kind: 'status' | 'error' = 'status') => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const loadProject = useCallback(async (showSpinner = false) => {
    if (!slug) return;
    if (showSpinner) setLoading(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${slug}`);
      setProject(res.project);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setJoinOpen(false);
    setConfirmWithdraw(false);
    setJoinMessage('');
    setJoinSkills('');
    setTaskFilter('all');
    setNotice(null);
  }, [slug]);

  useEffect(() => {
    loadProject(true);
  }, [loadProject, user]);

  useEffect(() => {
    if (!project) return;
    updatePageSeo({
      title: project.name,
      description: project.shortDescription || `Explore ${project.name} on Draftwork.`,
      path: `/projects/${project.slug}`,
      robots: project.archivedAt ? 'noindex,nofollow' : 'index,follow',
    });
  }, [project]);

  const platformRole = user?.platformRole ?? 'user';
  const canEdit = project ? canEditProject(project.viewerMembership, platformRole) : false;
  const isMaintainer = project ? canManageMembers(project.viewerMembership, platformRole) : false;
  const canArchive = project && user ? canArchiveProject(project.ownerId, user.id, platformRole) : false;
  const canMilestones = project ? canManageMilestones(project.viewerMembership, platformRole) : false;
  const isActiveMember = project?.viewerMembership?.membershipStatus === 'active';
  const isPendingMember = project?.viewerMembership?.membershipStatus === 'pending';

  const tabs = useMemo(
    () => (canEdit ? [...BASE_TABS, { id: 'settings' as WorkspaceTabId, label: 'Settings' }] : BASE_TABS),
    [canEdit],
  );

  const activeTab = normalizeWorkspaceTab(searchParams.get('tab'), canEdit);
  const setActiveProjectTelemetry = world?.setActiveProjectTelemetry;
  const emitWorldEvent = world?.emitWorldEvent;

  // Publish real project telemetry to the single persistent 3D world
  useEffect(() => {
    if (!setActiveProjectTelemetry || !project) return;
    const completedCount = project.tasks.filter((t) => t.status === 'completed').length;
    const activeMembersCount = project.members.filter((m) => m.membershipStatus === 'active').length;
    setActiveProjectTelemetry({
      slug: project.slug,
      name: project.name,
      category: project.category,
      maturityLevel: project.maturityLevel,
      tasksTotal: project.tasks.length,
      tasksCompleted: completedCount,
      milestonesCount: project.milestones.length,
      membersCount: activeMembersCount,
      activeTab,
      updatedAt: project.lastActivityAt,
    });
  }, [setActiveProjectTelemetry, project, activeTab]);

  useEffect(() => {
    return () => {
      setActiveProjectTelemetry?.(null);
    };
  }, [setActiveProjectTelemetry]);

  const selectTab = useCallback(
    (tab: WorkspaceTabId, opts?: { taskFilter?: TaskQuickFilter }) => {
      if (opts?.taskFilter) {
        setTaskFilter(opts.taskFilter);
      }
      const next = new URLSearchParams(searchParams);
      if (tab === 'overview') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      setSearchParams(next, { replace: true });
      if (tab === 'knowledge' || tab === 'roadmap' || tab === 'github') {
        emitWorldEvent?.({ type: 'document_opened', targetId: tab });
      }
    },
    [searchParams, setSearchParams, emitWorldEvent],
  );

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const targetTab = tabs[nextIdx];
    selectTab(targetTab.id);
    tabRefs.current[nextIdx]?.focus();
  };

  const requireSignIn = useCallback(() => {
    const target = `/projects/${slug ?? ''}${activeTab !== 'overview' ? `?tab=${activeTab}` : ''}`;
    navigate(`/login?next=${encodeURIComponent(target)}`);
  }, [navigate, slug, activeTab]);

  // Actions
  const handleBookmark = async () => {
    if (!project) return;
    if (!user) {
      requireSignIn();
      return;
    }
    const previous = Boolean(project.isBookmarked);
    setBusyAction('bookmark');
    // Optimistic toggle with rollback on failure
    setProject((prev) => (prev ? { ...prev, isBookmarked: !previous } : prev));
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${project.slug}/bookmark`, {
        method: 'POST',
      });
      setProject((prev) => (prev ? { ...prev, isBookmarked: res.bookmarked } : prev));
      showNotice(res.bookmarked ? 'Project saved to your dashboard.' : 'Project removed from saved items.');
    } catch (err) {
      setProject((prev) => (prev ? { ...prev, isBookmarked: previous } : prev));
      showNotice(err instanceof Error ? err.message : 'Could not update saved state.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!project) return;
    if (!user) {
      requireSignIn();
      return;
    }
    setBusyAction('join');
    try {
      const res = await apiRequest<{ status: string }>(`/api/projects/${project.slug}/join`, {
        method: 'POST',
        body: JSON.stringify({
          message: joinMessage.trim() || undefined,
          skills: joinSkills.trim() || undefined,
        }),
      });
      setJoinOpen(false);
      setJoinMessage('');
      setJoinSkills('');
      showNotice(
        res.status === 'active'
          ? 'You are already an active team member.'
          : 'Join request sent to project maintainers.',
      );
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not send join request.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleWithdrawJoin = async () => {
    if (!project || !user) return;
    setBusyAction('withdraw');
    try {
      await apiRequest(`/api/projects/${project.slug}/join`, { method: 'DELETE' });
      setConfirmWithdraw(false);
      showNotice('Join request withdrawn.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not withdraw request.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showNotice('Project link copied to clipboard.');
    } catch {
      showNotice('Copy the page URL from your browser address bar.');
    }
  };

  const handleMemberUpdate = async (
    memberUserId: string,
    payload: { status?: 'active' | 'declined'; role?: MemberRole },
  ) => {
    if (!project) return;
    setBusyAction(`member-${memberUserId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/contributors/${memberUserId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice(
        payload.status === 'active'
          ? 'Collaborator approved.'
          : payload.status === 'declined'
            ? 'Request declined.'
            : 'Member role updated.',
      );
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update membership.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!project) return;
    setBusyAction(`member-${memberUserId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/contributors/${memberUserId}`, {
        method: 'DELETE',
      });
      showNotice('Member removed from project.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not remove member.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTask = async (payload: {
    title: string;
    description: string;
    difficulty: DifficultyLevel;
    priority: TaskPriority;
    milestoneId: string | null;
    labels: string[];
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-task');
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Task created.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to create task.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateTask = async (
    taskId: string,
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
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`task-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (patch.status === 'completed') {
        world?.emitWorldEvent({ type: 'task_completed', targetId: taskId });
      }
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update task.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!project || !user) return;
    setBusyAction(`task-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, { method: 'DELETE' });
      showNotice('Task deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete task.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddTaskComment = async (taskId: string, content: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`task-comment-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not add comment.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateMilestone = async (payload: {
    title: string;
    description: string;
    dueDate: string | null;
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-ms');
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Milestone created.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not create milestone.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateMilestone = async (
    msId: string,
    patch: { title?: string; description?: string; dueDate?: string | null; status?: MilestoneStatus },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`ms-${msId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      showNotice('Milestone updated.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update milestone.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteMilestone = async (msId: string) => {
    if (!project || !user) return;
    setBusyAction(`ms-${msId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, { method: 'DELETE' });
      showNotice('Milestone deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete milestone.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDiscussion = async (payload: {
    title: string;
    content: string;
    kind: DiscussionKind;
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-discussion');
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Discussion posted.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post discussion.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateDiscussion = async (
    discussionId: string,
    payload: { title: string; content: string; kind: DiscussionKind },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`disc-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice('Discussion updated.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update discussion.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteDiscussion = async (discussionId: string) => {
    if (!project || !user) return;
    setBusyAction(`disc-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, {
        method: 'DELETE',
      });
      showNotice('Discussion deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete discussion.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReply = async (discussionId: string, content: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`reply-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post reply.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteDiscussionComment = async (discussionId: string, commentId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments/${commentId}`, {
        method: 'DELETE',
      });
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete reply.', 'error');
    }
  };

  const handleSubmitContribution = async (payload: {
    contributionType: ContributionType;
    description: string;
    evidenceUrl?: string;
  }): Promise<boolean> => {
    if (!project || !user) return false;
    if (payload.evidenceUrl && !isSafeHttpUrl(payload.evidenceUrl)) {
      showNotice('Evidence URL must start with http:// or https://.', 'error');
      return false;
    }
    setBusyAction('create-contribution');
    try {
      await apiRequest(`/api/projects/${project.slug}/contributions`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Contribution logged as self-reported pending maintainer review.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not log contribution.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewContribution = async (
    contributionId: string,
    decision: 'approved' | 'rejected',
    reviewNote: string,
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`review-${contributionId}`);
    try {
      await apiRequest(`/api/contributions/${contributionId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          projectSlug: project.slug,
          decision,
          reviewNote: reviewNote.trim() || undefined,
        }),
      });
      showNotice(
        decision === 'approved'
          ? 'Contribution marked as maintainer-approved.'
          : 'Contribution marked as rejected with review note.',
      );
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not review contribution.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (payload: ProjectSettingsPayload) => {
    if (!project || !user) return;
    if (payload.repositoryUrl && !isSafeHttpUrl(payload.repositoryUrl)) {
      showNotice('Repository URL must start with http:// or https://.', 'error');
      return;
    }
    setBusyAction('save-settings');
    try {
      await apiRequest(`/api/projects/${project.slug}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice('Project settings saved.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleArchive = async () => {
    if (!project || !user) return;
    setBusyAction('archive');
    try {
      const nextArchived = !project.archivedAt;
      await apiRequest(`/api/projects/${project.slug}/archive`, {
        method: 'POST',
        body: JSON.stringify({ archived: nextArchived }),
      });
      showNotice(nextArchived ? 'Project archived.' : 'Project restored.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update archive status.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReportTarget = async (
    e: FormEvent,
    targetType: 'project' | 'discussion',
    targetId: string,
    reason: string,
    onDone: () => void,
  ) => {
    e.preventDefault();
    if (!user) {
      requireSignIn();
      return;
    }
    const key = targetType === 'project' ? 'report-project' : `report-disc-${targetId}`;
    setBusyAction(key);
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType, targetId, reason: reason.trim() }),
      });
      onDone();
      showNotice('Report submitted for moderation review.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not submit report.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return <WorkspaceSkeleton />;
  }

  if (error || !project) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Project could not be loaded"
          description={error ?? 'This project may have been moved, archived, or is private.'}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Button variant="secondary" onClick={() => loadProject(true)}>
                Retry
              </Button>
              <LinkButton to="/discover">Back to Discover</LinkButton>
            </div>
          }
        />
      </div>
    );
  }

  const activeMembers = project.members.filter((m) => m.membershipStatus === 'active');
  const unassignedOpenCount = project.tasks.filter((t) => t.status === 'open' && !t.assignedUserId).length;

  return (
    <div className="min-h-full">
      {!focusMode ? (
        <div className="hidden sm:block border-b border-line/70">
          <div className="max-w-[1480px] mx-auto px-5 md:px-8 lg:px-10 py-2.5 flex items-center justify-between gap-4 text-[11px] font-mono text-ink-muted">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-accent shrink-0">{project.category}</span>
              <span aria-hidden="true" className="opacity-50">/</span>
              <span className="capitalize shrink-0">{project.maturityLevel} stage</span>
              <span aria-hidden="true" className="opacity-50">/</span>
              <span className="tabular-nums truncate">
                {project.tasks.filter((t) => t.status === 'completed').length}/{project.tasks.length} tasks done
              </span>
            </div>
            <div className="flex items-center gap-4 tabular-nums shrink-0">
              <span>{activeMembers.length} members</span>
              <span>{project.milestones.length} milestones</span>
              <span className="text-ink-secondary">/{project.slug}</span>
            </div>
          </div>
        </div>
      ) : null}

      <div className={focusMode ? 'w-full max-w-[1680px] mx-auto px-4 md:px-7 py-5 lg:py-6' : 'max-w-[1480px] mx-auto px-5 md:px-8 lg:px-10 py-6 lg:py-8'}>
      <WorkspaceHeader
        project={project}
        isSignedIn={Boolean(user)}
        canEdit={canEdit}
        canArchive={canArchive}
        isActiveMember={Boolean(isActiveMember)}
        isPendingMember={Boolean(isPendingMember)}
        busyAction={busyAction}
        joinOpen={joinOpen}
        joinMessage={joinMessage}
        joinSkills={joinSkills}
        confirmWithdraw={confirmWithdraw}
        onToggleJoinOpen={() => setJoinOpen((v) => !v)}
        onJoinMessageChange={setJoinMessage}
        onJoinSkillsChange={setJoinSkills}
        onJoinSubmit={handleJoinSubmit}
        onSetConfirmWithdraw={setConfirmWithdraw}
        onWithdrawJoin={handleWithdrawJoin}
        onBookmark={handleBookmark}
        onShare={handleShare}
        onContributeClick={() =>
          selectTab('tasks', { taskFilter: unassignedOpenCount > 0 ? 'available' : 'all' })
        }
        onManageClick={() => selectTab('settings')}
        onRestoreArchive={handleToggleArchive}
        onRequireSignIn={requireSignIn}
      />

      {notice && activeTab !== 'settings' ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`mt-5 px-4 py-2.5 border-l-2 bg-surface/60 text-sm flex items-center justify-between gap-3 ${
            notice.kind === 'error' ? 'border-danger text-danger' : 'border-accent text-ink'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="text-ink-muted hover:text-ink cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Workspace Navigation */}
      <div className="relative border-b border-line mt-4 flex items-center">
        <div className="overflow-x-auto no-scrollbar min-w-0 flex-1 pr-6 sm:pr-0">
          <div
            role="tablist"
            aria-label="Project workspace sections"
            className="flex items-center gap-6 min-w-max"
          >
            {tabs.map((tab, idx) => {
              const count =
                tab.id === 'tasks'
                  ? project.tasks.length
                  : tab.id === 'discussions'
                    ? project.discussions.length
                    : tab.id === 'team'
                      ? activeMembers.length
                      : tab.id === 'roadmap'
                        ? project.milestones.length
                        : tab.id === 'activity'
                          ? project.activity.length
                          : null;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`workspace-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`workspace-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                    selected ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {tab.label}
                  {count !== null && count > 0 ? (
                    <span className="ml-1.5 font-mono text-xs text-ink-muted tabular-nums">
                      {count}
                    </span>
                  ) : null}
                  {selected ? (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
        <span
          aria-hidden="true"
          className="pointer-events-none sm:hidden absolute right-0 top-0 bottom-0 w-10 bg-gradient-to-l from-canvas/95 to-transparent"
        />
      </div>

      {/* Active Panel */}
      <div
        id={`workspace-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`workspace-tab-${activeTab}`}
        className="py-8 md:py-10"
      >
        {activeTab === 'overview' ? (
          <WorkspaceOverviewTab
            project={project}
            activeMembers={activeMembers}
            isSignedIn={Boolean(user)}
            isOwner={Boolean(user && user.id === project.ownerId)}
            canEdit={canEdit}
            busyAction={busyAction}
            onSelectTab={selectTab}
            onReportProject={(e, reason, onDone) =>
              handleReportTarget(e, 'project', project.id, reason, onDone)
            }
            onOpenJoin={() => {
              if (!user) {
                requireSignIn();
                return;
              }
              setJoinOpen(true);
            }}
          />
        ) : null}

        {activeTab === 'tasks' ? (
          <WorkspaceTasksTab
            project={project}
            activeMembers={activeMembers}
            currentUserId={user?.id ?? null}
            platformRole={platformRole}
            isActiveMember={Boolean(isActiveMember)}
            isMaintainer={isMaintainer}
            busyAction={busyAction}
            initialFilter={taskFilter}
            onFilterChange={setTaskFilter}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onAddTaskComment={handleAddTaskComment}
            onSelectTab={selectTab}
            onRequireSignIn={requireSignIn}
            onOpenJoin={() => {
              if (!user) {
                requireSignIn();
                return;
              }
              setJoinOpen(true);
            }}
          />
        ) : null}

        {activeTab === 'discussions' ? (
          <WorkspaceDiscussionsTab
            project={project}
            currentUserId={user?.id ?? null}
            platformRole={platformRole}
            busyAction={busyAction}
            onCreateDiscussion={handleCreateDiscussion}
            onUpdateDiscussion={handleUpdateDiscussion}
            onDeleteDiscussion={handleDeleteDiscussion}
            onReply={handleReply}
            onDeleteComment={handleDeleteDiscussionComment}
            onReportDiscussion={(e, discussionId, reason, onDone) =>
              handleReportTarget(e, 'discussion', discussionId, reason, onDone)
            }
            onRequireSignIn={requireSignIn}
          />
        ) : null}

        {activeTab === 'github' ? (
          <WorkspaceGithubTab
            project={project}
            isMaintainer={isMaintainer}
            onReloadProject={() => loadProject(false)}
          />
        ) : null}

        {activeTab === 'knowledge' ? (
          <WorkspaceKnowledgeTab
            project={project}
            isActiveMember={Boolean(isActiveMember)}
            isMaintainer={isMaintainer}
          />
        ) : null}

        {activeTab === 'team' ? (
          <div className="space-y-8">
            <WorkspaceTeamTab
              project={project}
              activeMembers={activeMembers}
              currentUserId={user?.id ?? null}
              platformRole={platformRole}
              isMaintainer={isMaintainer}
              busyAction={busyAction}
              onUpdateMember={handleMemberUpdate}
              onRemoveMember={handleRemoveMember}
              onSubmitContribution={handleSubmitContribution}
              onReviewContribution={handleReviewContribution}
              onRequireSignIn={requireSignIn}
            />
            <div className="border-t border-line pt-6">
              <button
                type="button"
                onClick={() => setShowCollaboratorFinder((v) => !v)}
                aria-expanded={showCollaboratorFinder}
                className="inline-flex items-center gap-2 text-sm font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
              >
                {showCollaboratorFinder ? (
                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                )}
                Find collaborators &amp; related Spaces
              </button>
              {showCollaboratorFinder ? (
                <div className="mt-4">
                  <ProjectCollaboratorsPanel projectSlug={project.slug} />
                </div>
              ) : null}
            </div>
            <CollaborationRolesPanel projectSlug={project.slug} canManage={canEdit} />
          </div>
        ) : null}

        {activeTab === 'roadmap' ? (
          <WorkspaceRoadmapTab
            project={project}
            canMilestones={canMilestones}
            busyAction={busyAction}
            onCreateMilestone={handleCreateMilestone}
            onUpdateMilestone={handleUpdateMilestone}
            onDeleteMilestone={handleDeleteMilestone}
            onSelectTab={selectTab}
          />
        ) : null}

        {activeTab === 'activity' ? <WorkspaceActivityTab project={project} /> : null}

        {activeTab === 'settings' && canEdit ? (
          <WorkspaceSettingsTab
            project={project}
            canArchive={canArchive}
            busyAction={busyAction}
            notice={notice}
            onSaveSettings={handleSaveSettings}
            onToggleArchive={handleToggleArchive}
          />
        ) : null}
      </div>

      {!focusMode ? (
        <nav
          aria-label="Related ecosystem capabilities"
          className="mt-10 pt-5 border-t border-line flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-secondary"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-ink-muted">Related:</span>
            <Link to="/collaboration" className="hover:text-ink transition-colors">Open roles</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/challenges" className="hover:text-ink transition-colors">Challenges</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/network?tab=discover" className="hover:text-ink transition-colors">Find collaborators</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/extensions" className="hover:text-ink transition-colors">Extensions &amp; templates</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/wallet" className="hover:text-ink transition-colors">DP Wallet</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/mentorship" className="hover:text-ink transition-colors">Learning &amp; mentors</Link>
            <span className="text-ink-muted" aria-hidden="true">·</span>
            <Link to="/ecosystem" className="hover:text-ink transition-colors">Customize</Link>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('draftwork:open-palette'))}
            className="text-ink-muted hover:text-ink transition-colors cursor-pointer whitespace-nowrap"
          >
            Jump anywhere <span className="font-mono">(Ctrl/⌘K)</span>
          </button>
        </nav>
      ) : null}
      </div>
    </div>
  );
}
