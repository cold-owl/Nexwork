import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  Bookmark,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Flag,
  GitBranch,
  MessageSquare,
  Pencil,
  RotateCcw,
  Share2,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import {
  PROJECT_CATEGORIES,
  type ContributionType,
  type DifficultyLevel,
  type DiscussionKind,
  type MemberRole,
  type MilestoneStatus,
  type ProjectCategory,
  type ProjectDetail,
  type ProjectType,
  type TaskPriority,
  type TaskStatus,
} from '../types/domain';
import {
  formatDifficultyLabel,
  formatMaturityLabel,
  formatProjectTypeLabel,
  formatRelativeDate,
  formatShortDate,
  formatVerificationLabel,
} from '../lib/format';
import {
  canApproveContribution,
  canArchiveProject,
  canDeleteTask,
  canEditContent,
  canEditProject,
  canEditTask,
  canManageMembers,
  canManageMilestones,
  canRemoveMember,
  formatRoleLabel,
} from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { ProjectArtwork } from '../components/ui/ProjectArtwork';

type TabId = 'overview' | 'tasks' | 'discussions' | 'contributors' | 'roadmap' | 'activity' | 'settings';

const BASE_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'discussions', label: 'Discussions' },
  { id: 'contributors', label: 'Contributors' },
  { id: 'roadmap', label: 'Roadmap' },
  { id: 'activity', label: 'Activity' },
];

const TASK_FILTERS: Array<{ id: TaskStatus | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' },
  { id: 'completed', label: 'Completed' },
];

function VerificationIcon({ status, reviewStatus }: { status: string; reviewStatus?: string }) {
  if (reviewStatus === 'rejected') {
    return <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'automatically_verified') {
    return <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'maintainer_approved') {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  return <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

export default function ProjectDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [notice, setNotice] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);

  // Join request modal/inline state
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMessage, setJoinMessage] = useState('');
  const [joinSkills, setJoinSkills] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  // Task state
  const [taskFilter, setTaskFilter] = useState<TaskStatus | 'all'>('all');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDifficulty, setTaskDifficulty] = useState<DifficultyLevel>('intermediate');
  const [taskMilestoneId, setTaskMilestoneId] = useState<string>('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskDesc, setEditTaskDesc] = useState('');
  const [editTaskPriority, setEditTaskPriority] = useState<TaskPriority>('medium');
  const [editTaskDifficulty, setEditTaskDifficulty] = useState<DifficultyLevel>('intermediate');
  const [editTaskMilestoneId, setEditTaskMilestoneId] = useState<string>('');
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const [openTaskCommentsId, setOpenTaskCommentsId] = useState<string | null>(null);
  const [taskCommentDrafts, setTaskCommentDrafts] = useState<Record<string, string>>({});

  // Milestone state
  const [msTitle, setMsTitle] = useState('');
  const [msDesc, setMsDesc] = useState('');
  const [msDueDate, setMsDueDate] = useState('');
  const [editingMsId, setEditingMsId] = useState<string | null>(null);
  const [editMsTitle, setEditMsTitle] = useState('');
  const [editMsDesc, setEditMsDesc] = useState('');
  const [editMsDueDate, setEditMsDueDate] = useState('');
  const [editMsStatus, setEditMsStatus] = useState<MilestoneStatus>('planned');
  const [confirmDeleteMsId, setConfirmDeleteMsId] = useState<string | null>(null);

  // Discussion state
  const [discTitle, setDiscTitle] = useState('');
  const [discContent, setDiscContent] = useState('');
  const [discKind, setDiscKind] = useState<DiscussionKind>('discussion');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [editingDiscId, setEditingDiscId] = useState<string | null>(null);
  const [editDiscTitle, setEditDiscTitle] = useState('');
  const [editDiscContent, setEditDiscContent] = useState('');
  const [editDiscKind, setEditDiscKind] = useState<DiscussionKind>('discussion');
  const [confirmDeleteDiscId, setConfirmDeleteDiscId] = useState<string | null>(null);
  const [confirmDeleteDiscCommentId, setConfirmDeleteDiscCommentId] = useState<string | null>(null);
  const [reportingDiscId, setReportingDiscId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');

  // Team removal inline confirm
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);

  // Contribution submission & review state
  const [contribType, setContribType] = useState<ContributionType>('task_completion');
  const [contribDesc, setContribDesc] = useState('');
  const [contribEvidence, setContribEvidence] = useState('');
  const [reviewingContribId, setReviewingContribId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  // Project Settings tab form
  const [cfgName, setCfgName] = useState('');
  const [cfgShortDesc, setCfgShortDesc] = useState('');
  const [cfgFullDesc, setCfgFullDesc] = useState('');
  const [cfgCategory, setCfgCategory] = useState<ProjectCategory>('Web development');
  const [cfgType, setCfgType] = useState<ProjectType>('new_idea');
  const [cfgDifficulty, setCfgDifficulty] = useState<DifficultyLevel>('beginner');
  const [cfgVisibility, setCfgVisibility] = useState<'public' | 'unlisted'>('public');
  const [cfgLicense, setCfgLicense] = useState('');
  const [cfgRepoUrl, setCfgRepoUrl] = useState('');
  const [cfgTech, setCfgTech] = useState('');
  const [cfgRoles, setCfgRoles] = useState('');
  const [cfgGoals, setCfgGoals] = useState('');
  const [cfgGettingStarted, setCfgGettingStarted] = useState('');
  const [cfgGuidelines, setCfgGuidelines] = useState('');
  const [cfgCodeOfConduct, setCfgCodeOfConduct] = useState('');
  const [cfgCollaboratorsSought, setCfgCollaboratorsSought] = useState(4);
  const [cfgBeginnersWelcome, setCfgBeginnersWelcome] = useState(true);
  const [cfgAccepting, setCfgAccepting] = useState(true);
  const [cfgIsDraft, setCfgIsDraft] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  // Project report state
  const [reportProjectOpen, setReportProjectOpen] = useState(false);
  const [reportProjectReason, setReportProjectReason] = useState('');

  const hydrateSettingsForm = (p: ProjectDetail) => {
    setCfgName(p.name);
    setCfgShortDesc(p.shortDescription);
    setCfgFullDesc(p.fullDescription);
    setCfgCategory(p.category);
    setCfgType(p.projectType);
    setCfgDifficulty(p.difficulty);
    setCfgVisibility(p.visibility);
    setCfgLicense(p.license);
    setCfgRepoUrl(p.repositoryUrl ?? '');
    setCfgTech(p.technologies.join(', '));
    setCfgRoles(p.requiredRoles.join(', '));
    setCfgGoals(p.goals.join('\n'));
    setCfgGettingStarted(p.gettingStarted ?? '');
    setCfgGuidelines(p.contributionGuidelines ?? '');
    setCfgCodeOfConduct(p.codeOfConduct ?? '');
    setCfgCollaboratorsSought(p.collaboratorsSought);
    setCfgBeginnersWelcome(p.beginnersWelcome);
    setCfgAccepting(p.acceptingContributors);
    setCfgIsDraft(p.isDraft);
  };

  const loadProject = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${slug}`);
      setProject(res.project);
      hydrateSettingsForm(res.project);
      setError(null);
      setTaskDifficulty(res.project.beginnersWelcome ? 'beginner' : 'intermediate');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    loadProject();
  }, [loadProject, user]);

  const showNotice = (text: string, kind: 'status' | 'error' = 'status') => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice((cur) => (cur?.text === text ? null : cur)), 4500);
  };

  const handleBookmark = async () => {
    if (!project) return;
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/projects/${project.slug}`)}`);
      return;
    }
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${project.slug}/bookmark`, {
        method: 'POST',
      });
      setProject((prev) => (prev ? { ...prev, isBookmarked: res.bookmarked } : prev));
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update bookmark.', 'error');
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!project) return;
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/projects/${project.slug}`)}`);
      return;
    }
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
    }
  };

  const handleWithdrawJoin = async () => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/join`, { method: 'DELETE' });
      setConfirmWithdraw(false);
      showNotice('Join request withdrawn.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not withdraw request.', 'error');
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
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!project) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/contributors/${memberUserId}`, {
        method: 'DELETE',
      });
      setConfirmRemoveMemberId(null);
      showNotice('Member removed from project.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not remove member.', 'error');
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: taskTitle,
          description: taskDescription,
          difficulty: taskDifficulty,
          priority: taskPriority,
          milestoneId: taskMilestoneId || null,
          labels: [],
        }),
      });
      setTaskTitle('');
      setTaskDescription('');
      setTaskMilestoneId('');
      showNotice('Task created.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to create task.', 'error');
    }
  };

  const handleTaskUpdate = async (
    taskId: string,
    patch: {
      status?: TaskStatus;
      assignedUserId?: string | null;
      title?: string;
      description?: string;
      difficulty?: DifficultyLevel;
      priority?: TaskPriority;
      milestoneId?: string | null;
    },
  ) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setEditingTaskId(null);
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update task.', 'error');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, { method: 'DELETE' });
      setConfirmDeleteTaskId(null);
      showNotice('Task deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete task.', 'error');
    }
  };

  const handleAddTaskComment = async (taskId: string) => {
    if (!project || !user) return;
    const content = (taskCommentDrafts[taskId] ?? '').trim();
    if (content.length < 2) {
      showNotice('Enter at least 2 characters.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      setTaskCommentDrafts((prev) => ({ ...prev, [taskId]: '' }));
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not add comment.', 'error');
    }
  };

  const handleCreateMilestone = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones`, {
        method: 'POST',
        body: JSON.stringify({
          title: msTitle,
          description: msDesc,
          dueDate: msDueDate || null,
        }),
      });
      setMsTitle('');
      setMsDesc('');
      setMsDueDate('');
      showNotice('Milestone created.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not create milestone.', 'error');
    }
  };

  const handleUpdateMilestone = async (
    msId: string,
    patch: { title?: string; description?: string; dueDate?: string | null; status?: MilestoneStatus },
  ) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setEditingMsId(null);
      showNotice('Milestone updated.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update milestone.', 'error');
    }
  };

  const handleDeleteMilestone = async (msId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, { method: 'DELETE' });
      setConfirmDeleteMsId(null);
      showNotice('Milestone deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete milestone.', 'error');
    }
  };

  const handleCreateDiscussion = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions`, {
        method: 'POST',
        body: JSON.stringify({ title: discTitle, content: discContent, kind: discKind }),
      });
      setDiscTitle('');
      setDiscContent('');
      showNotice('Discussion posted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post discussion.', 'error');
    }
  };

  const handleSaveDiscussionEdit = async (e: FormEvent, discussionId: string) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: editDiscTitle, content: editDiscContent, kind: editDiscKind }),
      });
      setEditingDiscId(null);
      showNotice('Discussion updated.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update discussion.', 'error');
    }
  };

  const handleDeleteDiscussion = async (discussionId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, { method: 'DELETE' });
      setConfirmDeleteDiscId(null);
      showNotice('Discussion deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete discussion.', 'error');
    }
  };

  const handleReply = async (discussionId: string) => {
    if (!project || !user) return;
    const content = (replyDrafts[discussionId] ?? '').trim();
    if (content.length < 2) {
      showNotice('Enter at least 2 characters before replying.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      setReplyDrafts((prev) => ({ ...prev, [discussionId]: '' }));
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post reply.', 'error');
    }
  };

  const handleDeleteDiscussionComment = async (discussionId: string, commentId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments/${commentId}`, {
        method: 'DELETE',
      });
      setConfirmDeleteDiscCommentId(null);
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete reply.', 'error');
    }
  };

  const handleSubmitContribution = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    if (contribEvidence.trim() && !isSafeHttpUrl(contribEvidence)) {
      showNotice('Evidence URL must start with http:// or https://.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/projects/${project.slug}/contributions`, {
        method: 'POST',
        body: JSON.stringify({
          contributionType: contribType,
          description: contribDesc,
          evidenceUrl: contribEvidence.trim() || undefined,
        }),
      });
      setContribDesc('');
      setContribEvidence('');
      showNotice('Contribution logged as self-reported pending maintainer review.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not log contribution.', 'error');
    }
  };

  const handleReviewContribution = async (contributionId: string, decision: 'approved' | 'rejected') => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/contributions/${contributionId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          projectSlug: project.slug,
          decision,
          reviewNote: reviewNote.trim() || undefined,
        }),
      });
      setReviewingContribId(null);
      setReviewNote('');
      showNotice(
        decision === 'approved'
          ? 'Contribution marked as maintainer-approved.'
          : 'Contribution marked as rejected with review note.',
      );
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not review contribution.', 'error');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    if (cfgRepoUrl.trim() && !isSafeHttpUrl(cfgRepoUrl)) {
      showNotice('Repository URL must start with http:// or https://.', 'error');
      return;
    }
    setSavingSettings(true);
    try {
      await apiRequest(`/api/projects/${project.slug}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: cfgName.trim(),
          shortDescription: cfgShortDesc.trim(),
          fullDescription: cfgFullDesc.trim(),
          category: cfgCategory,
          projectType: cfgType,
          difficulty: cfgDifficulty,
          visibility: cfgVisibility,
          license: cfgLicense.trim() || 'MIT',
          repositoryUrl: cfgRepoUrl.trim() || null,
          technologies: cfgTech.split(',').map((s) => s.trim()).filter(Boolean),
          requiredRoles: cfgRoles.split(',').map((s) => s.trim()).filter(Boolean),
          goals: cfgGoals.split('\n').map((s) => s.trim()).filter(Boolean),
          gettingStarted: cfgGettingStarted.trim(),
          contributionGuidelines: cfgGuidelines.trim(),
          codeOfConduct: cfgCodeOfConduct.trim(),
          collaboratorsSought: Number(cfgCollaboratorsSought) || 4,
          beginnersWelcome: cfgBeginnersWelcome,
          acceptingContributors: cfgAccepting,
          isDraft: cfgIsDraft,
        }),
      });
      showNotice('Project settings saved.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!project || !user) return;
    try {
      const nextArchived = !project.archivedAt;
      await apiRequest(`/api/projects/${project.slug}/archive`, {
        method: 'POST',
        body: JSON.stringify({ archived: nextArchived }),
      });
      setConfirmArchive(false);
      showNotice(nextArchived ? 'Project archived.' : 'Project restored.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update archive status.', 'error');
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
      navigate(`/login?next=${encodeURIComponent(`/projects/${slug ?? ''}`)}`);
      return;
    }
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType, targetId, reason: reason.trim() }),
      });
      onDone();
      showNotice('Report submitted for moderation review.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not submit report.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-8 w-1/3" />
        <SkeletonRow className="h-4 w-2/3" />
        <SkeletonRow className="h-64 w-full" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Project not found"
          description={error ?? 'This project may have been moved, archived, or is private.'}
          action={<LinkButton to="/discover">Back to Discover</LinkButton>}
        />
      </div>
    );
  }

  const platformRole = user?.platformRole ?? 'user';
  const isMaintainer = canManageMembers(project.viewerMembership, platformRole);
  const canEdit = canEditProject(project.viewerMembership, platformRole);
  const canArchive = user ? canArchiveProject(project.ownerId, user.id, platformRole) : false;
  const canMilestones = canManageMilestones(project.viewerMembership, platformRole);
  const isActiveMember = project.viewerMembership?.membershipStatus === 'active';
  const isPendingMember = project.viewerMembership?.membershipStatus === 'pending';
  const activeMembers = project.members.filter((m) => m.membershipStatus === 'active');
  const visibleTasks =
    taskFilter === 'all' ? project.tasks : project.tasks.filter((t) => t.status === taskFilter);
  const tabs = canEdit ? [...BASE_TABS, { id: 'settings' as TabId, label: 'Settings' }] : BASE_TABS;

  const milestoneNameById = new Map(project.milestones.map((m) => [m.id, m.title]));

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 lg:py-12">
      {/* Breadcrumb */}
      <div className="text-xs text-ink-muted mb-5">
        <Link to="/discover" className="hover:text-ink transition-colors">
          Discover
        </Link>
        <span className="mx-2">/</span>
        <span className="text-ink-secondary">{project.name}</span>
      </div>

      {/* Archived / Draft Banner */}
      {project.archivedAt ? (
        <div role="status" className="mb-6 border border-line-strong bg-surface rounded-md px-4 py-3 text-sm text-ink-secondary flex items-center justify-between gap-4">
          <span>This project is archived and hidden from public discovery.</span>
          {canArchive ? (
            <Button size="sm" variant="secondary" onClick={handleToggleArchive}>
              <RotateCcw className="w-3.5 h-3.5" />
              Restore project
            </Button>
          ) : null}
        </div>
      ) : project.isDraft ? (
        <div role="status" className="mb-6 border border-line-strong bg-surface rounded-md px-4 py-3 text-sm text-ink-secondary flex items-center justify-between gap-4">
          <span>This project is a private draft visible only to its maintainers.</span>
          {canEdit ? (
            <Button size="sm" variant="secondary" onClick={() => setActiveTab('settings')}>
              Publish in Settings
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 pb-8 border-b border-line">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted mb-2.5">
            <span>{project.category}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatMaturityLabel(project.maturityLevel)} stage</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatProjectTypeLabel(project.projectType)}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{project.license}</span>
            {project.isDemo ? (
              <>
                <span aria-hidden="true">&middot;</span>
                <span>Sample data</span>
              </>
            ) : null}
          </div>

          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-ink">
            {project.name}
          </h1>
          <p className="mt-3 text-base text-ink-secondary leading-relaxed">
            {project.shortDescription}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted">
            <span>
              Led by{' '}
              <Link to={`/u/${project.ownerUsername}`} className="text-ink hover:text-accent font-medium">
                {project.ownerName}
              </Link>
            </span>
            <span className="font-mono tabular-nums">{project.contributorCount}/{project.collaboratorsSought} team</span>
            <span className="font-mono tabular-nums">{project.openTaskCount} open tasks</span>
            <span className="font-mono">Updated {formatRelativeDate(project.lastActivityAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl) ? (
            <a
              href={project.repositoryUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-line-strong rounded-md text-ink hover:bg-surface-hover transition-colors"
            >
              <GitBranch className="w-4 h-4" aria-hidden="true" />
              Repository
              <ExternalLink className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            </a>
          ) : null}
          <Button variant="secondary" onClick={handleBookmark} aria-pressed={Boolean(project.isBookmarked)}>
            <Bookmark className="w-4 h-4" fill={project.isBookmarked ? 'currentColor' : 'none'} />
            {project.isBookmarked ? 'Bookmarked' : 'Bookmark'}
          </Button>
          <Button variant="secondary" onClick={handleShare}>
            <Share2 className="w-4 h-4" />
            Share
          </Button>
          {isActiveMember ? (
            <Button variant="secondary" disabled>
              Member ({formatRoleLabel(project.viewerMembership!.role)})
            </Button>
          ) : isPendingMember ? (
            confirmWithdraw ? (
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleWithdrawJoin}>
                  Confirm withdraw
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmWithdraw(false)}>
                  Keep
                </Button>
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setConfirmWithdraw(true)}>
                Withdraw request
              </Button>
            )
          ) : (
            <Button
              variant="primary"
              onClick={() => {
                if (!user) {
                  navigate(`/login?next=${encodeURIComponent(`/projects/${project.slug}`)}`);
                  return;
                }
                setJoinOpen((v) => !v);
              }}
              disabled={!project.acceptingContributors || Boolean(project.archivedAt)}
            >
              <UserPlus className="w-4 h-4" />
              {project.acceptingContributors ? 'Join project' : 'Team paused'}
            </Button>
          )}
        </div>
      </div>

      {/* Inline join request form */}
      {joinOpen && !isActiveMember && !isPendingMember ? (
        <form onSubmit={handleJoinSubmit} className="mt-4 border border-line bg-surface rounded-lg p-5 space-y-3 max-w-2xl">
          <h2 className="text-sm font-semibold text-ink">Request to join {project.name}</h2>
          <p className="text-xs text-ink-secondary">
            Add a short note explaining how you would like to contribute. Maintainers review requests in the Contributors tab and Dashboard.
          </p>
          <textarea
            value={joinMessage}
            onChange={(e) => setJoinMessage(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="What interests you about this project or what would you like to help with? (optional)"
            aria-label="Join request message"
            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
          />
          <input
            value={joinSkills}
            onChange={(e) => setJoinSkills(e.target.value)}
            maxLength={200}
            placeholder="Relevant skills (e.g., TypeScript, docs, testing)"
            aria-label="Relevant skills"
            className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
          />
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm">
              Send join request
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setJoinOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`mt-4 px-4 py-2.5 border bg-surface rounded-md text-sm ${
            notice.kind === 'error' ? 'border-danger/50 text-danger' : 'border-line-strong text-ink'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Tabs */}
      <div className="border-b border-line mt-4 overflow-x-auto">
        <div role="tablist" aria-label="Project sections" className="flex items-center gap-6 min-w-max">
          {tabs.map((tab) => {
            const count =
              tab.id === 'tasks'
                ? project.tasks.length
                : tab.id === 'discussions'
                  ? project.discussions.length
                  : tab.id === 'contributors'
                    ? activeMembers.length
                    : tab.id === 'roadmap'
                      ? project.milestones.length
                      : null;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  selected ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
                {count !== null ? (
                  <span className="ml-1.5 font-mono text-xs text-ink-muted tabular-nums">
                    {count}
                  </span>
                ) : null}
                {selected ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div className="py-10">
        {activeTab === 'overview' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-8 space-y-10">
              {project.bannerUrl ? (
                <div className="border border-line rounded-lg overflow-hidden">
                  <ProjectArtwork
                    bannerUrl={project.bannerUrl}
                    name={project.name}
                    category={project.category}
                    className="aspect-[16/9]"
                  />
                </div>
              ) : null}

              <div>
                <h2 className="text-lg font-semibold text-ink">About this project</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary whitespace-pre-line">
                  {project.fullDescription}
                </p>
              </div>

              {project.goals.length > 0 ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Current goals</h2>
                  <ul className="mt-3 space-y-2.5 border-t border-line pt-3">
                    {project.goals.map((goal) => (
                      <li key={goal} className="text-sm text-ink-secondary flex items-start gap-2.5">
                        <span className="font-mono text-xs text-accent mt-0.5">+</span>
                        <span>{goal}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {project.gettingStarted ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Getting started</h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.gettingStarted}
                  </p>
                </div>
              ) : null}

              <div className="border border-line bg-canvas-subtle rounded-lg p-5 space-y-2">
                <h3 className="text-sm font-semibold text-ink">Repository &amp; GitHub integration</h3>
                {project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl) ? (
                  <p className="text-sm text-ink-secondary">
                    Source code is hosted at{' '}
                    <a
                      href={project.repositoryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent hover:underline break-all"
                    >
                      {project.repositoryUrl}
                    </a>
                    . Automatic commit and pull-request verification activates once GitHub OAuth credentials are configured on the backend.
                  </p>
                ) : (
                  <p className="text-sm text-ink-secondary">
                    No GitHub repository is linked yet. Teams can coordinate specifications, discussions, tasks, and milestones here and attach a repository URL later in Settings.
                  </p>
                )}
              </div>
            </div>

            <aside className="lg:col-span-4 space-y-8">
              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Technologies</h3>
                <p className="mt-2.5 font-mono text-xs text-ink-secondary leading-relaxed">
                  {project.technologies.join(' / ')}
                </p>
              </div>

              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Roles needed</h3>
                <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
                  {project.requiredRoles.length > 0 ? project.requiredRoles.join(', ') : 'Open to general contributors'}
                </p>
                <p className="mt-2 text-xs text-ink-muted">
                  Seeking {project.collaboratorsSought} collaborators &middot;{' '}
                  {project.beginnersWelcome ? 'Beginners welcome' : 'Prior domain experience recommended'}
                </p>
              </div>

              <div className="border-t border-line pt-4 space-y-2">
                <h3 className="text-xs font-semibold text-ink">Difficulty &amp; maturity</h3>
                <p className="text-sm text-ink-secondary">
                  {formatDifficultyLabel(project.difficulty)} &middot; {formatMaturityLabel(project.maturityLevel)}
                </p>
                <ul className="space-y-1 text-xs text-ink-muted">
                  <li className={project.maturityLevel === 'idea' ? 'text-ink font-medium' : ''}>
                    Level 1 (Idea): Concept open, no repo required
                  </li>
                  <li className={project.maturityLevel === 'active' ? 'text-ink font-medium' : ''}>
                    Level 2 (Active): Multiple contributors &amp; active tasks
                  </li>
                  <li className={project.maturityLevel === 'established' ? 'text-ink font-medium' : ''}>
                    Level 3 (Established): Governance, guidelines &amp; history
                  </li>
                </ul>
              </div>

              {project.contributionGuidelines ? (
                <div className="border-t border-line pt-4">
                  <h3 className="text-xs font-semibold text-ink">Contribution guidelines</h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.contributionGuidelines}
                  </p>
                </div>
              ) : null}

              {project.codeOfConduct ? (
                <div className="border-t border-line pt-4">
                  <h3 className="text-xs font-semibold text-ink">Code of conduct</h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.codeOfConduct}
                  </p>
                </div>
              ) : null}

              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Governance</h3>
                <dl className="mt-2 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Visibility</dt>
                    <dd className="font-mono text-ink-secondary">{project.visibility}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">License</dt>
                    <dd className="font-mono text-ink-secondary">{project.license}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Accepting team</dt>
                    <dd className="font-mono text-ink-secondary">
                      {project.acceptingContributors ? 'Yes' : 'Paused'}
                    </dd>
                  </div>
                </dl>
                {user && user.id !== project.ownerId ? (
                  <div className="mt-4 pt-3 border-t border-line">
                    {!reportProjectOpen ? (
                      <button
                        type="button"
                        onClick={() => setReportProjectOpen(true)}
                        className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink cursor-pointer"
                      >
                        <Flag className="w-3 h-3" aria-hidden="true" />
                        Report project
                      </button>
                    ) : (
                      <form
                        onSubmit={(e) =>
                          handleReportTarget(e, 'project', project.id, reportProjectReason, () => {
                            setReportProjectOpen(false);
                            setReportProjectReason('');
                          })
                        }
                        className="space-y-2"
                      >
                        <textarea
                          required
                          minLength={10}
                          rows={2}
                          value={reportProjectReason}
                          onChange={(e) => setReportProjectReason(e.target.value)}
                          placeholder="Describe the issue (min. 10 characters)"
                          aria-label="Project report reason"
                          className="w-full px-2.5 py-1.5 text-xs bg-surface border border-line rounded-md text-ink"
                        />
                        <div className="flex gap-2">
                          <Button type="submit" size="sm">Submit</Button>
                          <Button variant="ghost" size="sm" onClick={() => setReportProjectOpen(false)}>Cancel</Button>
                        </div>
                      </form>
                    )}
                  </div>
                ) : null}
              </div>
            </aside>
          </div>
        ) : null}

        {activeTab === 'tasks' ? (
          <div className="space-y-8">
            {isActiveMember ? (
              <form onSubmit={handleCreateTask} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Add task</h2>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <input
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Concise task title..."
                    aria-label="Task title"
                    className="md:col-span-4 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <select
                    value={taskDifficulty}
                    onChange={(e) => setTaskDifficulty(e.target.value as DifficultyLevel)}
                    aria-label="Task difficulty"
                    className="md:col-span-2 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                    aria-label="Task priority"
                    className="md:col-span-2 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                  <select
                    value={taskMilestoneId}
                    onChange={(e) => setTaskMilestoneId(e.target.value)}
                    aria-label="Link task to milestone"
                    className="md:col-span-2 h-10 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="">No milestone</option>
                    {project.milestones.map((ms) => (
                      <option key={ms.id} value={ms.id}>
                        {ms.title}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" className="md:col-span-2 h-10">
                    Create task
                  </Button>
                </div>
                <textarea
                  value={taskDescription}
                  onChange={(e) => setTaskDescription(e.target.value)}
                  placeholder="Optional scope, acceptance notes, or links..."
                  aria-label="Task description"
                  rows={2}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </form>
            ) : (
              <p className="text-xs text-ink-muted">
                Active project members can create and update tasks.{' '}
                {user ? 'Use "Join project" above to request membership.' : 'Sign in to participate.'}
              </p>
            )}

            {/* Task status filters */}
            {project.tasks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
                {TASK_FILTERS.map((f) => {
                  const count =
                    f.id === 'all'
                      ? project.tasks.length
                      : project.tasks.filter((t) => t.status === f.id).length;
                  const active = taskFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTaskFilter(f.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors tabular-nums ${
                        active
                          ? 'bg-surface text-ink border border-line'
                          : 'text-ink-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      {f.label} <span className="font-mono text-ink-muted ml-1">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {project.tasks.length === 0 ? (
              <EmptyState title="No tasks yet" description="Create the first task to outline concrete work." />
            ) : visibleTasks.length === 0 ? (
              <EmptyState
                title="No tasks in this status"
                description="Switch to another status filter to see remaining work."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setTaskFilter('all')}>
                    Show all tasks
                  </Button>
                }
              />
            ) : (
              <div className="border-t border-line">
                {visibleTasks.map((task) => {
                  const editable = user
                    ? canEditTask(project.viewerMembership, user.id, task.assignedUserId, platformRole)
                    : false;
                  const deletable = user
                    ? canDeleteTask(project.viewerMembership, user.id, task.creatorId, platformRole)
                    : false;
                  const isEditing = editingTaskId === task.id;
                  const commentsOpen = openTaskCommentsId === task.id;
                  const taskComments = task.comments ?? [];
                  const linkedMsTitle = task.milestoneId ? milestoneNameById.get(task.milestoneId) : null;

                  return (
                    <div key={task.id} className="py-5 border-b border-line space-y-3">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleTaskUpdate(task.id, {
                              title: editTaskTitle.trim(),
                              description: editTaskDesc.trim(),
                              difficulty: editTaskDifficulty,
                              priority: editTaskPriority,
                              milestoneId: editTaskMilestoneId || null,
                            });
                          }}
                          className="border border-line bg-surface rounded-md p-4 space-y-3"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                            <input
                              required
                              value={editTaskTitle}
                              onChange={(e) => setEditTaskTitle(e.target.value)}
                              aria-label="Edit task title"
                              className="md:col-span-6 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                            />
                            <select
                              value={editTaskDifficulty}
                              onChange={(e) => setEditTaskDifficulty(e.target.value as DifficultyLevel)}
                              aria-label="Edit task difficulty"
                              className="md:col-span-2 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                            >
                              <option value="beginner">Beginner</option>
                              <option value="intermediate">Intermediate</option>
                              <option value="advanced">Advanced</option>
                            </select>
                            <select
                              value={editTaskPriority}
                              onChange={(e) => setEditTaskPriority(e.target.value as TaskPriority)}
                              aria-label="Edit task priority"
                              className="md:col-span-2 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                            >
                              <option value="low">Low</option>
                              <option value="medium">Medium</option>
                              <option value="high">High</option>
                            </select>
                            <select
                              value={editTaskMilestoneId}
                              onChange={(e) => setEditTaskMilestoneId(e.target.value)}
                              aria-label="Edit task milestone"
                              className="md:col-span-2 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                            >
                              <option value="">No milestone</option>
                              {project.milestones.map((ms) => (
                                <option key={ms.id} value={ms.id}>
                                  {ms.title}
                                </option>
                              ))}
                            </select>
                          </div>
                          <textarea
                            rows={2}
                            value={editTaskDesc}
                            onChange={(e) => setEditTaskDesc(e.target.value)}
                            aria-label="Edit task description"
                            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                          />
                          <div className="flex justify-end gap-2">
                            <Button variant="secondary" size="sm" onClick={() => setEditingTaskId(null)}>
                              Cancel
                            </Button>
                            <Button type="submit" size="sm">
                              Save task
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-ink">{task.title}</h3>
                            {task.description ? (
                              <p className="mt-1 text-sm text-ink-secondary max-w-2xl">{task.description}</p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted font-mono">
                              <span>{formatDifficultyLabel(task.difficulty)}</span>
                              <span>&middot;</span>
                              <span>{task.priority} priority</span>
                              {linkedMsTitle ? (
                                <>
                                  <span>&middot;</span>
                                  <span className="text-ink-secondary">Milestone: {linkedMsTitle}</span>
                                </>
                              ) : null}
                              {task.assignedUserName ? (
                                <>
                                  <span>&middot;</span>
                                  <span>Assigned: {task.assignedUserName}</span>
                                </>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setOpenTaskCommentsId(commentsOpen ? null : task.id)}
                              className="inline-flex items-center gap-1 px-2.5 h-9 text-xs border border-line rounded-md text-ink-secondary hover:text-ink cursor-pointer tabular-nums"
                            >
                              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                              {taskComments.length}
                            </button>

                            {isMaintainer && activeMembers.length > 0 ? (
                              <select
                                aria-label={`Assignee for ${task.title}`}
                                value={task.assignedUserId ?? ''}
                                onChange={(e) =>
                                  handleTaskUpdate(task.id, { assignedUserId: e.target.value || null })
                                }
                                className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary"
                              >
                                <option value="">Unassigned</option>
                                {activeMembers.map((m) => (
                                  <option key={m.userId} value={m.userId}>
                                    {m.displayName}
                                  </option>
                                ))}
                              </select>
                            ) : null}

                            {editable ? (
                              <select
                                aria-label={`Status for ${task.title}`}
                                value={task.status}
                                onChange={(e) =>
                                  handleTaskUpdate(task.id, { status: e.target.value as TaskStatus })
                                }
                                className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
                              >
                                <option value="open">Open</option>
                                <option value="in_progress">In progress</option>
                                <option value="in_review">In review</option>
                                <option value="completed">Completed</option>
                              </select>
                            ) : (
                              <span className="font-mono text-xs text-ink-secondary">
                                {task.status.replace('_', ' ')}
                              </span>
                            )}

                            {isMaintainer ? (
                              <button
                                type="button"
                                aria-label={`Edit ${task.title}`}
                                onClick={() => {
                                  setEditingTaskId(task.id);
                                  setEditTaskTitle(task.title);
                                  setEditTaskDesc(task.description);
                                  setEditTaskDifficulty(task.difficulty);
                                  setEditTaskPriority(task.priority);
                                  setEditTaskMilestoneId(task.milestoneId ?? '');
                                }}
                                className="w-9 h-9 flex items-center justify-center rounded-md text-ink-muted hover:text-ink hover:bg-surface-hover cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            ) : null}

                            {deletable ? (
                              confirmDeleteTaskId === task.id ? (
                                <span className="inline-flex items-center gap-1.5 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTask(task.id)}
                                    className="text-danger font-medium cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTaskId(null)}
                                    className="text-ink-muted cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={`Delete ${task.title}`}
                                  onClick={() => setConfirmDeleteTaskId(task.id)}
                                  className="w-9 h-9 flex items-center justify-center rounded-md text-ink-muted hover:text-danger hover:bg-surface-hover cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )
                            ) : null}
                          </div>
                        </div>
                      )}

                      {commentsOpen ? (
                        <div className="pl-4 border-l border-line space-y-2.5 pt-1 max-w-2xl">
                          {taskComments.length === 0 ? (
                            <p className="text-xs text-ink-muted">No comments on this task yet.</p>
                          ) : (
                            taskComments.map((c) => (
                              <div key={c.id} className="text-xs">
                                <Link to={`/u/${c.username}`} className="font-medium text-ink hover:text-accent">
                                  {c.displayName}
                                </Link>
                                <span className="ml-2 font-mono text-ink-muted">
                                  {formatRelativeDate(c.createdAt)}
                                </span>
                                <p className="mt-0.5 text-sm text-ink-secondary">{c.content}</p>
                              </div>
                            ))
                          )}
                          {isActiveMember ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleAddTaskComment(task.id);
                              }}
                              className="flex gap-2 pt-1"
                            >
                              <input
                                value={taskCommentDrafts[task.id] ?? ''}
                                onChange={(e) =>
                                  setTaskCommentDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))
                                }
                                placeholder="Add a note or status update..."
                                aria-label={`Comment on ${task.title}`}
                                className="flex-1 h-9 px-3 text-xs bg-surface border border-line rounded-md text-ink"
                              />
                              <Button type="submit" variant="secondary" size="sm">
                                Comment
                              </Button>
                            </form>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'discussions' ? (
          <div className="space-y-8">
            {user ? (
              <form onSubmit={handleCreateDiscussion} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Start a discussion</h2>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <input
                    required
                    value={discTitle}
                    onChange={(e) => setDiscTitle(e.target.value)}
                    placeholder="Question, technical trade-off, or update..."
                    aria-label="Discussion title"
                    className="md:col-span-9 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <select
                    value={discKind}
                    onChange={(e) => setDiscKind(e.target.value as DiscussionKind)}
                    aria-label="Discussion type"
                    className="md:col-span-3 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="discussion">Discussion</option>
                    <option value="question">Question</option>
                    <option value="decision">Technical decision</option>
                    <option value="announcement">Announcement</option>
                  </select>
                </div>
                <textarea
                  required
                  value={discContent}
                  onChange={(e) => setDiscContent(e.target.value)}
                  placeholder="Share context, trade-offs, and what feedback would help most..."
                  aria-label="Discussion message"
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
                <Button type="submit">Post discussion</Button>
              </form>
            ) : (
              <p className="text-xs text-ink-muted">
                <Link to={`/login?next=${encodeURIComponent(`/projects/${project.slug}`)}`} className="text-accent hover:underline">
                  Sign in
                </Link>{' '}
                to start or reply to project discussions.
              </p>
            )}

            <div className="space-y-6">
              {project.discussions.length === 0 ? (
                <EmptyState title="No discussions yet" description="Open the first thread to ask a question or propose a direction." />
              ) : (
                project.discussions.map((disc) => {
                  const canModifyDisc = user && canEditContent(disc.userId, user.id, project.viewerMembership, platformRole);
                  const isEditingDisc = editingDiscId === disc.id;
                  return (
                    <article key={disc.id} className="border border-line bg-surface rounded-lg p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-mono text-ink-muted">
                          {disc.kind} &middot; {formatRelativeDate(disc.createdAt)} &middot;{' '}
                          <Link to={`/u/${disc.username}`} className="text-ink-secondary hover:text-ink">
                            {disc.displayName}
                          </Link>
                        </div>
                        <div className="flex items-center gap-3 text-xs">
                          {canModifyDisc && !isEditingDisc ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDiscId(disc.id);
                                  setEditDiscTitle(disc.title);
                                  setEditDiscContent(disc.content);
                                  setEditDiscKind(disc.kind);
                                }}
                                className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                Edit
                              </button>
                              {confirmDeleteDiscId === disc.id ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDiscussion(disc.id)}
                                    className="text-danger font-medium cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteDiscId(null)}
                                    className="text-ink-muted cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteDiscId(disc.id)}
                                  className="inline-flex items-center gap-1 text-ink-muted hover:text-danger cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  Delete
                                </button>
                              )}
                            </>
                          ) : null}
                          {user && user.id !== disc.userId ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReportingDiscId((cur) => (cur === disc.id ? null : disc.id));
                                setReportReason('');
                              }}
                              className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                            >
                              <Flag className="w-3 h-3" aria-hidden="true" />
                              Report
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {isEditingDisc ? (
                        <form onSubmit={(e) => handleSaveDiscussionEdit(e, disc.id)} className="mt-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                            <input
                              required
                              value={editDiscTitle}
                              onChange={(e) => setEditDiscTitle(e.target.value)}
                              aria-label="Edit discussion title"
                              className="md:col-span-9 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                            />
                            <select
                              value={editDiscKind}
                              onChange={(e) => setEditDiscKind(e.target.value as DiscussionKind)}
                              aria-label="Edit discussion kind"
                              className="md:col-span-3 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                            >
                              <option value="discussion">Discussion</option>
                              <option value="question">Question</option>
                              <option value="decision">Technical decision</option>
                              <option value="announcement">Announcement</option>
                            </select>
                          </div>
                          <textarea
                            required
                            rows={3}
                            value={editDiscContent}
                            onChange={(e) => setEditDiscContent(e.target.value)}
                            aria-label="Edit discussion content"
                            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                          />
                          <div className="flex justify-end gap-2">
                            <Button variant="secondary" size="sm" onClick={() => setEditingDiscId(null)}>
                              Cancel
                            </Button>
                            <Button type="submit" size="sm">
                              Save changes
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <h3 className="mt-2 text-base font-semibold text-ink">{disc.title}</h3>
                          <p className="mt-2 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                            {disc.content}
                          </p>
                        </>
                      )}

                      {reportingDiscId === disc.id ? (
                        <form
                          onSubmit={(e) =>
                            handleReportTarget(e, 'discussion', disc.id, reportReason, () => {
                              setReportingDiscId(null);
                              setReportReason('');
                            })
                          }
                          className="mt-3 max-w-xl flex flex-col sm:flex-row gap-2"
                        >
                          <input
                            required
                            minLength={10}
                            value={reportReason}
                            onChange={(e) => setReportReason(e.target.value)}
                            placeholder="Reason for report (min. 10 characters)"
                            aria-label="Discussion report reason"
                            className="flex-1 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                          />
                          <div className="flex gap-2">
                            <Button type="submit" size="sm">Submit</Button>
                            <Button variant="ghost" size="sm" onClick={() => setReportingDiscId(null)}>Cancel</Button>
                          </div>
                        </form>
                      ) : null}

                      <div className="mt-5 pt-4 border-t border-line space-y-3">
                        {disc.comments.map((comment) => {
                          const canDel = user && canEditContent(comment.userId, user.id, project.viewerMembership, platformRole);
                          return (
                            <div key={comment.id} className="text-sm">
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <Link to={`/u/${comment.username}`} className="font-medium text-ink hover:text-accent">
                                    {comment.displayName}
                                  </Link>
                                  <span className="mx-2 text-xs font-mono text-ink-muted">
                                    {formatRelativeDate(comment.createdAt)}
                                  </span>
                                </div>
                                {canDel ? (
                                  confirmDeleteDiscCommentId === comment.id ? (
                                    <span className="text-xs flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteDiscussionComment(disc.id, comment.id)}
                                        className="text-danger cursor-pointer"
                                      >
                                        Delete
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDiscCommentId(null)}
                                        className="text-ink-muted cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteDiscCommentId(comment.id)}
                                      className="text-xs text-ink-muted hover:text-danger cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  )
                                ) : null}
                              </div>
                              <p className="mt-0.5 text-ink-secondary">{comment.content}</p>
                            </div>
                          );
                        })}

                        {user ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleReply(disc.id);
                            }}
                            className="flex gap-2 pt-2"
                          >
                            <input
                              value={replyDrafts[disc.id] ?? ''}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({ ...prev, [disc.id]: e.target.value }))
                              }
                              placeholder="Write a reply..."
                              aria-label={`Reply to ${disc.title}`}
                              className="flex-1 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                            />
                            <Button type="submit" variant="secondary" size="sm">
                              Reply
                            </Button>
                          </form>
                        ) : null}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {activeTab === 'contributors' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-8">
              <div>
                <h2 className="text-lg font-semibold text-ink">Active team</h2>
                <div className="mt-4 border-t border-line">
                  {activeMembers.map((member) => {
                    const removable =
                      isMaintainer &&
                      canRemoveMember(project.viewerMembership, member.role, platformRole) &&
                      member.userId !== user?.id;
                    return (
                      <div key={member.id} className="py-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <Link to={`/u/${member.username}`} className="text-sm font-semibold text-ink hover:text-accent">
                            {member.displayName}
                          </Link>
                          <p className="text-xs font-mono text-ink-muted mt-0.5">
                            {member.skills.slice(0, 4).join(' / ') || 'General contributor'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {isMaintainer && member.role !== 'owner' ? (
                            <select
                              aria-label={`Role for ${member.displayName}`}
                              value={member.role}
                              onChange={(e) =>
                                handleMemberUpdate(member.userId, { role: e.target.value as MemberRole })
                              }
                              className="h-8 px-2 text-xs bg-surface border border-line rounded-md text-ink"
                            >
                              <option value="maintainer">Maintainer</option>
                              <option value="reviewer">Reviewer</option>
                              <option value="contributor">Contributor</option>
                              <option value="designer">Designer</option>
                              <option value="researcher">Researcher</option>
                            </select>
                          ) : (
                            <span className="font-mono text-xs text-ink-secondary">
                              {formatRoleLabel(member.role)}
                            </span>
                          )}
                          {removable ? (
                            confirmRemoveMemberId === member.userId ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveMember(member.userId)}
                                  className="text-danger font-medium cursor-pointer"
                                >
                                  Remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveMemberId(null)}
                                  className="text-ink-muted cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveMemberId(member.userId)}
                                className="text-xs text-ink-muted hover:text-danger cursor-pointer"
                              >
                                Remove
                              </button>
                            )
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {isMaintainer ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Pending requests</h2>
                  {project.members.filter((m) => m.membershipStatus === 'pending').length === 0 ? (
                    <p className="mt-2 text-sm text-ink-muted">No pending membership requests.</p>
                  ) : (
                    <div className="mt-4 border-t border-line">
                      {project.members
                        .filter((m) => m.membershipStatus === 'pending')
                        .map((member) => (
                          <div key={member.id} className="py-4 border-b border-line flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                            <div>
                              <Link to={`/u/${member.username}`} className="text-sm font-semibold text-ink hover:text-accent">
                                {member.displayName}
                              </Link>
                              {member.requestMessage ? (
                                <p className="mt-1 text-xs text-ink-secondary leading-relaxed max-w-md">
                                  “{member.requestMessage}”
                                </p>
                              ) : null}
                              <p className="text-xs font-mono text-ink-muted mt-1">
                                {member.requestSkills || member.skills.join(' / ') || 'No skills listed'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <Button size="sm" onClick={() => handleMemberUpdate(member.userId, { status: 'active' })}>
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleMemberUpdate(member.userId, { status: 'declined' })}
                              >
                                Decline
                              </Button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-ink">Contribution log</h2>
                <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                  Entries distinguish self-reported notes from maintainer-approved, rejected, and future GitHub-verified work.
                </p>
              </div>

              {user ? (
                <form onSubmit={handleSubmitContribution} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                  <h3 className="text-xs font-semibold text-ink">Log a contribution</h3>
                  <select
                    value={contribType}
                    onChange={(e) => setContribType(e.target.value as ContributionType)}
                    aria-label="Contribution type"
                    className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="task_completion">Task completion</option>
                    <option value="pull_request">Pull request</option>
                    <option value="documentation">Documentation</option>
                    <option value="testing">Testing</option>
                    <option value="code_review">Code review</option>
                    <option value="design">Design</option>
                    <option value="research">Research</option>
                  </select>
                  <textarea
                    required
                    value={contribDesc}
                    onChange={(e) => setContribDesc(e.target.value)}
                    placeholder="What did you build, review, or document?"
                    aria-label="Contribution description"
                    rows={2}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <input
                    value={contribEvidence}
                    onChange={(e) => setContribEvidence(e.target.value)}
                    placeholder="Optional https:// evidence link"
                    aria-label="Evidence URL"
                    className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                  />
                  <Button type="submit" size="sm">
                    Submit as self-reported
                  </Button>
                </form>
              ) : null}

              <div className="border-t border-line">
                {project.contributions.length === 0 ? (
                  <p className="py-4 text-sm text-ink-muted">No contribution records yet.</p>
                ) : (
                  project.contributions.map((record) => {
                    const isRejected = record.reviewStatus === 'rejected';
                    const canReview =
                      user &&
                      record.verificationStatus === 'self_reported' &&
                      !isRejected &&
                      canApproveContribution(project.viewerMembership, user.id, record.userId, platformRole);
                    const isReviewing = reviewingContribId === record.id;
                    return (
                      <div key={record.id} className="py-4 border-b border-line space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <Link to={`/u/${record.username}`} className="font-semibold text-ink hover:text-accent">
                            {record.displayName}
                          </Link>
                          <span
                            className={`inline-flex items-center gap-1 font-mono ${
                              isRejected
                                ? 'text-danger'
                                : record.verificationStatus === 'maintainer_approved'
                                  ? 'text-ok'
                                  : record.verificationStatus === 'automatically_verified'
                                    ? 'text-accent'
                                    : 'text-ink-muted'
                            }`}
                          >
                            <VerificationIcon status={record.verificationStatus} reviewStatus={record.reviewStatus} />
                            {isRejected ? 'Rejected' : formatVerificationLabel(record.verificationStatus)}
                          </span>
                        </div>
                        <p className="text-sm text-ink-secondary">{record.description}</p>
                        {record.reviewNote ? (
                          <p className="text-xs text-ink-muted italic">
                            Review note: {record.reviewNote}
                          </p>
                        ) : null}
                        {record.evidenceUrl && isSafeHttpUrl(record.evidenceUrl) ? (
                          <a
                            href={record.evidenceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                          >
                            View evidence
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : null}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted font-mono">
                          <span>
                            {record.contributionType.replace('_', ' ')}
                            {record.reviewedByName ? ` · Reviewed by ${record.reviewedByName}` : ''}
                            {record.reviewedAt ? ` · ${formatRelativeDate(record.reviewedAt)}` : ''}
                            {record.isDemo ? ' · Sample' : ''}
                          </span>
                          {canReview && !isReviewing ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewingContribId(record.id);
                                setReviewNote('');
                              }}
                              className="text-accent hover:text-accent-hover cursor-pointer"
                            >
                              Review
                            </button>
                          ) : null}
                        </div>
                        {isReviewing ? (
                          <div className="pt-2 space-y-2 border-t border-line">
                            <input
                              value={reviewNote}
                              onChange={(e) => setReviewNote(e.target.value)}
                              placeholder="Optional note for the contributor..."
                              aria-label="Review note"
                              className="w-full h-8 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
                            />
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                onClick={() => handleReviewContribution(record.id, 'approved')}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleReviewContribution(record.id, 'rejected')}
                              >
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                Reject
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setReviewingContribId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'roadmap' ? (
          <div className="max-w-3xl space-y-8">
            {canMilestones ? (
              <form onSubmit={handleCreateMilestone} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Add milestone</h2>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <input
                    required
                    value={msTitle}
                    onChange={(e) => setMsTitle(e.target.value)}
                    placeholder="Milestone title (e.g., Alpha release)"
                    aria-label="Milestone title"
                    className="sm:col-span-6 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <input
                    type="date"
                    value={msDueDate}
                    onChange={(e) => setMsDueDate(e.target.value)}
                    aria-label="Milestone due date"
                    className="sm:col-span-3 h-10 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                  />
                  <Button type="submit" className="sm:col-span-3 h-10">
                    Add milestone
                  </Button>
                </div>
                <textarea
                  rows={2}
                  value={msDesc}
                  onChange={(e) => setMsDesc(e.target.value)}
                  placeholder="Scope and criteria for this milestone..."
                  aria-label="Milestone description"
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </form>
            ) : null}

            <div>
              <h2 className="text-lg font-semibold text-ink">Milestones</h2>
              {project.milestones.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    title="No milestones defined"
                    description="Add initial goals and milestones as the team aligns on scope."
                  />
                </div>
              ) : (
                <div className="mt-4 border-t border-line">
                  {project.milestones.map((ms) => {
                    const linkedTasks = project.tasks.filter((t) => t.milestoneId === ms.id);
                    const completedLinked = linkedTasks.filter((t) => t.status === 'completed').length;
                    const isEditing = editingMsId === ms.id;

                    return (
                      <div key={ms.id} className="py-5 border-b border-line space-y-3">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleUpdateMilestone(ms.id, {
                                title: editMsTitle.trim(),
                                description: editMsDesc.trim(),
                                dueDate: editMsDueDate || null,
                                status: editMsStatus,
                              });
                            }}
                            className="border border-line bg-surface rounded-md p-4 space-y-3"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                              <input
                                required
                                value={editMsTitle}
                                onChange={(e) => setEditMsTitle(e.target.value)}
                                aria-label="Edit milestone title"
                                className="sm:col-span-6 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                              />
                              <select
                                value={editMsStatus}
                                onChange={(e) => setEditMsStatus(e.target.value as MilestoneStatus)}
                                aria-label="Edit milestone status"
                                className="sm:col-span-3 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                              >
                                <option value="planned">Planned</option>
                                <option value="in_progress">In progress</option>
                                <option value="completed">Completed</option>
                              </select>
                              <input
                                type="date"
                                value={editMsDueDate}
                                onChange={(e) => setEditMsDueDate(e.target.value)}
                                aria-label="Edit milestone due date"
                                className="sm:col-span-3 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                              />
                            </div>
                            <textarea
                              rows={2}
                              value={editMsDesc}
                              onChange={(e) => setEditMsDesc(e.target.value)}
                              aria-label="Edit milestone description"
                              className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                            />
                            <div className="flex justify-end gap-2">
                              <Button variant="secondary" size="sm" onClick={() => setEditingMsId(null)}>
                                Cancel
                              </Button>
                              <Button type="submit" size="sm">
                                Save milestone
                              </Button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div>
                              <h3 className="text-base font-semibold text-ink">{ms.title}</h3>
                              {ms.description ? (
                                <p className="mt-1 text-sm text-ink-secondary">{ms.description}</p>
                              ) : null}
                              <p className="mt-2 font-mono text-xs text-ink-muted tabular-nums">
                                {linkedTasks.length > 0
                                  ? `${completedLinked}/${linkedTasks.length} linked tasks completed`
                                  : 'No linked tasks yet'}
                              </p>
                            </div>
                            <div className="flex flex-col sm:items-end gap-2 shrink-0">
                              <div className="text-xs font-mono text-ink-muted sm:text-right">
                                <div className={ms.status === 'completed' ? 'text-ok' : 'text-ink-secondary'}>
                                  {ms.status.replace('_', ' ')}
                                </div>
                                {ms.dueDate ? <div className="mt-0.5">{formatShortDate(ms.dueDate)}</div> : null}
                              </div>
                              {canMilestones ? (
                                <div className="flex items-center gap-2 text-xs">
                                  {ms.status !== 'completed' ? (
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateMilestone(ms.id, { status: 'completed' })}
                                      className="text-accent hover:underline cursor-pointer"
                                    >
                                      Mark complete
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsId(ms.id);
                                      setEditMsTitle(ms.title);
                                      setEditMsDesc(ms.description);
                                      setEditMsDueDate(ms.dueDate ? ms.dueDate.slice(0, 10) : '');
                                      setEditMsStatus(ms.status);
                                    }}
                                    className="text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  {confirmDeleteMsId === ms.id ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteMilestone(ms.id)}
                                        className="text-danger cursor-pointer"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMsId(null)}
                                        className="text-ink-muted cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMsId(ms.id)}
                                      className="text-ink-muted hover:text-danger cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {activeTab === 'activity' ? (
          <div className="max-w-3xl">
            {project.activity.length === 0 ? (
              <EmptyState title="No activity yet" description="Task updates, new discussions, and contributor actions will appear here." />
            ) : (
              <div className="border-t border-line">
                {project.activity.map((item) => (
                  <div key={item.id} className="py-4 border-b border-line flex items-baseline justify-between gap-4 text-sm">
                    <p className="text-ink-secondary">
                      <Link to={`/u/${item.actorUsername}`} className="font-medium text-ink hover:text-accent">
                        {item.actorName}
                      </Link>{' '}
                      {item.summary}
                    </p>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {formatRelativeDate(item.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'settings' && canEdit ? (
          <div className="max-w-3xl space-y-10">
            <form onSubmit={handleSaveSettings} className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-ink">Project settings</h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  Update project details, governance, visibility, or link a repository URL as the project grows.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-name" className="block text-xs font-medium text-ink mb-1.5">
                    Project name
                  </label>
                  <input
                    id="cfg-name"
                    required
                    value={cfgName}
                    onChange={(e) => setCfgName(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-short" className="block text-xs font-medium text-ink mb-1.5">
                    Short summary
                  </label>
                  <input
                    id="cfg-short"
                    required
                    value={cfgShortDesc}
                    onChange={(e) => setCfgShortDesc(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-full" className="block text-xs font-medium text-ink mb-1.5">
                    Full description
                  </label>
                  <textarea
                    id="cfg-full"
                    required
                    rows={5}
                    value={cfgFullDesc}
                    onChange={(e) => setCfgFullDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-cat" className="block text-xs font-medium text-ink mb-1.5">
                    Category
                  </label>
                  <select
                    id="cfg-cat"
                    value={cfgCategory}
                    onChange={(e) => setCfgCategory(e.target.value as ProjectCategory)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  >
                    {PROJECT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="cfg-type" className="block text-xs font-medium text-ink mb-1.5">
                    Project type
                  </label>
                  <select
                    id="cfg-type"
                    value={cfgType}
                    onChange={(e) => setCfgType(e.target.value as ProjectType)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  >
                    <option value="new_idea">New idea (no repo required)</option>
                    <option value="existing_repo">Existing repository</option>
                    <option value="research">Research</option>
                    <option value="experimental">Experimental</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="cfg-diff" className="block text-xs font-medium text-ink mb-1.5">
                    Difficulty
                  </label>
                  <select
                    id="cfg-diff"
                    value={cfgDifficulty}
                    onChange={(e) => setCfgDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="cfg-vis" className="block text-xs font-medium text-ink mb-1.5">
                    Visibility
                  </label>
                  <select
                    id="cfg-vis"
                    value={cfgVisibility}
                    onChange={(e) => setCfgVisibility(e.target.value as 'public' | 'unlisted')}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  >
                    <option value="public">Public (listed in Discover)</option>
                    <option value="unlisted">Unlisted (direct link only)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="cfg-license" className="block text-xs font-medium text-ink mb-1.5">
                    License
                  </label>
                  <input
                    id="cfg-license"
                    value={cfgLicense}
                    onChange={(e) => setCfgLicense(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-sought" className="block text-xs font-medium text-ink mb-1.5">
                    Team size sought
                  </label>
                  <input
                    id="cfg-sought"
                    type="number"
                    min={1}
                    max={50}
                    value={cfgCollaboratorsSought}
                    onChange={(e) => setCfgCollaboratorsSought(Number(e.target.value))}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-repo" className="block text-xs font-medium text-ink mb-1.5">
                    Repository URL (optional)
                  </label>
                  <input
                    id="cfg-repo"
                    type="url"
                    value={cfgRepoUrl}
                    onChange={(e) => setCfgRepoUrl(e.target.value)}
                    placeholder="https://github.com/org/repo"
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-tech" className="block text-xs font-medium text-ink mb-1.5">
                    Technologies (comma-separated)
                  </label>
                  <input
                    id="cfg-tech"
                    value={cfgTech}
                    onChange={(e) => setCfgTech(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-roles" className="block text-xs font-medium text-ink mb-1.5">
                    Roles needed (comma-separated)
                  </label>
                  <input
                    id="cfg-roles"
                    value={cfgRoles}
                    onChange={(e) => setCfgRoles(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-goals" className="block text-xs font-medium text-ink mb-1.5">
                    Goals (one per line)
                  </label>
                  <textarea
                    id="cfg-goals"
                    rows={3}
                    value={cfgGoals}
                    onChange={(e) => setCfgGoals(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-start" className="block text-xs font-medium text-ink mb-1.5">
                    Getting started instructions
                  </label>
                  <textarea
                    id="cfg-start"
                    rows={2}
                    value={cfgGettingStarted}
                    onChange={(e) => setCfgGettingStarted(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-guidelines" className="block text-xs font-medium text-ink mb-1.5">
                    Contribution guidelines
                  </label>
                  <textarea
                    id="cfg-guidelines"
                    rows={3}
                    value={cfgGuidelines}
                    onChange={(e) => setCfgGuidelines(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-coc" className="block text-xs font-medium text-ink mb-1.5">
                    Code of conduct
                  </label>
                  <textarea
                    id="cfg-coc"
                    rows={3}
                    value={cfgCodeOfConduct}
                    onChange={(e) => setCfgCodeOfConduct(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2">
                <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgAccepting}
                    onChange={(e) => setCfgAccepting(e.target.checked)}
                    className="rounded border-line-strong accent-accent"
                  />
                  Accepting contributors
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgBeginnersWelcome}
                    onChange={(e) => setCfgBeginnersWelcome(e.target.checked)}
                    className="rounded border-line-strong accent-accent"
                  />
                  Beginners welcome
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgIsDraft}
                    onChange={(e) => setCfgIsDraft(e.target.checked)}
                    className="rounded border-line-strong accent-accent"
                  />
                  Save as private draft
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={savingSettings}>
                  {savingSettings ? 'Saving...' : 'Save changes'}
                </Button>
                {notice ? (
                  <span
                    role={notice.kind === 'error' ? 'alert' : 'status'}
                    className={`text-xs ${notice.kind === 'error' ? 'text-danger' : 'text-ink-secondary'}`}
                  >
                    {notice.text}
                  </span>
                ) : null}
              </div>
            </form>

            {canArchive ? (
              <section className="pt-8 border-t border-line space-y-3">
                <h3 className="text-base font-semibold text-ink">
                  {project.archivedAt ? 'Restore project' : 'Archive project'}
                </h3>
                <p className="text-sm text-ink-secondary max-w-xl">
                  {project.archivedAt
                    ? 'Restoring returns this project to public discovery if visibility is public and draft is unchecked.'
                    : 'Archiving hides this project from public discovery, search, and public profile contribution lists without deleting history.'}
                </p>
                {confirmArchive ? (
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={handleToggleArchive}>
                      {project.archivedAt ? 'Confirm restore' : 'Confirm archive'}
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirmArchive(false)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" onClick={() => setConfirmArchive(true)}>
                    {project.archivedAt ? (
                      <>
                        <RotateCcw className="w-4 h-4" />
                        Restore project
                      </>
                    ) : (
                      <>
                        <Archive className="w-4 h-4" />
                        Archive project
                      </>
                    )}
                  </Button>
                )}
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
