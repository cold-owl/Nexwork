import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  Share2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ContributionType,
  DifficultyLevel,
  DiscussionKind,
  MemberRole,
  MilestoneStatus,
  ProjectDetail,
  ProjectMember,
  ProjectMilestone,
  ProjectTask,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import {
  SANCTUARY_PRIMARY_ZONES,
  type SanctuarySelection,
  type SanctuaryZoneId,
} from '../../lib/projectSanctuary';
import {
  EMPTY_TASK_FILTER,
  TASK_REGION_ORDER,
  type TaskCourtFilter,
  type TaskDependencyEdgeInput,
  type TaskRegionId,
} from '../../lib/spatialTaskCourt';
import { formatDifficultyLabel, formatRelativeDate, formatShortDate } from '../../lib/format';
import { canDeleteTask, canEditTask } from '../../lib/permissions';
import { Button } from '../ui/Button';
import { RichMarkdownEditor, SafeMarkdown } from '../ui/SafeMarkdown';
import { SpatialTaskSurface } from './SpatialTaskSurface';
import { WorkspaceDiscussionsTab } from './WorkspaceDiscussionsTab';
import { WorkspaceGithubTab } from './WorkspaceGithubTab';
import { WorkspaceActivityTab } from './WorkspaceActivityTab';
import { WorkspaceSettingsTab, type ProjectSettingsPayload } from './WorkspaceSettingsTab';
import {
  MemberAvatar,
  formatMilestoneStatusLabel,
  formatPriorityLabel,
  formatTaskStatusLabel,
  type WorkspaceTabId,
} from './workspaceTypes';

export interface SpatialDocItem {
  id: string;
  section: string;
  title: string;
  contentMarkdown: string;
  authorUsername: string;
  updatedAt: string;
}

export interface SpatialProjectSanctuaryProps {
  project: ProjectDetail;
  docs: SpatialDocItem[];
  activeMembers: ProjectMember[];
  currentUserId: string | null;
  platformRole: 'user' | 'moderator' | 'admin';
  isSignedIn: boolean;
  canEdit: boolean;
  canArchive: boolean;
  isMaintainer: boolean;
  canMilestones: boolean;
  isActiveMember: boolean;
  isPendingMember: boolean;
  busyAction: string | null;
  notice: { kind: 'status' | 'error'; text: string } | null;
  onDismissNotice: () => void;
  selection: SanctuarySelection;
  onSelect: (next: SanctuarySelection) => void;
  editing: boolean;
  onSetEditing: (editing: boolean) => void;
  previousLabel: string | null;
  onReturnPrevious: () => void;
  labelRefs: React.MutableRefObject<Partial<Record<SanctuaryZoneId, HTMLButtonElement | null>>>;
  onBookmark: () => void;
  onShare: () => void;
  onJoinSubmit: (message: string, skills: string) => Promise<boolean>;
  onWithdrawJoin: () => Promise<void>;
  onRequireSignIn: () => void;
  onCreateTask: (payload: {
    title: string;
    description: string;
    difficulty: DifficultyLevel;
    priority: TaskPriority;
    milestoneId: string | null;
    labels: string[];
  }) => Promise<boolean>;
  onUpdateTask: (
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
  ) => Promise<boolean>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onAddTaskComment: (taskId: string, content: string) => Promise<boolean>;
  onCreateMilestone: (payload: {
    title: string;
    description: string;
    dueDate: string | null;
  }) => Promise<boolean>;
  onUpdateMilestone: (
    msId: string,
    patch: { title?: string; description?: string; dueDate?: string | null; status?: MilestoneStatus },
  ) => Promise<boolean>;
  onDeleteMilestone: (msId: string) => Promise<void>;
  onCreateDoc: (payload: { title: string; section: string; contentMarkdown: string }) => Promise<SpatialDocItem | null>;
  onUpdateDoc: (docId: string, payload: { title: string; section: string; contentMarkdown: string }) => Promise<boolean>;
  onDeleteDoc: (docId: string) => Promise<boolean>;
  onCreateDiscussion: (payload: {
    title: string;
    content: string;
    kind: DiscussionKind;
  }) => Promise<boolean>;
  onUpdateDiscussion: (
    discussionId: string,
    payload: { title: string; content: string; kind: DiscussionKind },
  ) => Promise<boolean>;
  onDeleteDiscussion: (discussionId: string) => Promise<void>;
  onReply: (discussionId: string, content: string) => Promise<boolean>;
  onDeleteComment: (discussionId: string, commentId: string) => Promise<void>;
  onReportDiscussion: (
    e: FormEvent,
    discussionId: string,
    reason: string,
    onDone: () => void,
  ) => void;
  onSaveSettings: (payload: ProjectSettingsPayload) => Promise<void>;
  onToggleArchive: () => Promise<void>;
  onReloadProject: () => Promise<void>;
  onReviewContribution?: (
    contributionId: string,
    decision: 'approved' | 'rejected',
    reviewNote: string,
  ) => Promise<boolean>;
  onNavigateTab?: (tab: WorkspaceTabId) => void;
  onManageMember?: (memberId: string, patch: { status?: 'active' | 'rejected'; role?: MemberRole }) => Promise<void>;
  onRequestContribution?: (payload: {
    type: ContributionType;
    title: string;
    summary: string;
    referenceUrl?: string;
  }) => Promise<boolean>;
  taskDependencies?: TaskDependencyEdgeInput[];
  dependenciesError?: string | null;
  focusedTaskRegion?: TaskRegionId | null;
  onFocusTaskRegion?: (region: TaskRegionId | null) => void;
  taskCourtFilter?: TaskCourtFilter;
  onTaskCourtFilterChange?: (next: TaskCourtFilter) => void;
  taskRegionLabelRefs?: React.MutableRefObject<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>;
  worldFallback?: boolean;
  onAddTaskDependency?: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  onRemoveTaskDependency?: (taskId: string, depId: string) => Promise<boolean>;
}

const STATUS_ACTIONS: Array<{ status: TaskStatus; label: string }> = [
  { status: 'open', label: 'Open' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'in_review', label: 'In review' },
  { status: 'completed', label: 'Completed' },
];

const MS_STATUS_ACTIONS: Array<{ status: MilestoneStatus; label: string }> = [
  { status: 'planned', label: 'Planned' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'completed', label: 'Completed' },
];

const STATUS_BAR_CLASS: Record<string, string> = {
  completed: 'bg-accent-soft',
  in_progress: 'bg-accent',
  in_review: 'bg-ink',
  open: 'bg-ink-muted',
  planned: 'bg-ink-muted',
};

function sanitizeDocCount(docs: SpatialDocItem[] | undefined): number {
  return docs?.length ?? 0;
}

export function SpatialProjectSanctuary({
  project,
  docs,
  activeMembers,
  currentUserId,
  platformRole,
  isSignedIn,
  canEdit,
  canArchive,
  isMaintainer,
  canMilestones,
  isActiveMember,
  isPendingMember,
  busyAction,
  notice,
  onDismissNotice,
  selection,
  onSelect,
  editing,
  onSetEditing,
  previousLabel,
  onReturnPrevious,
  labelRefs,
  onBookmark,
  onShare,
  onJoinSubmit,
  onWithdrawJoin,
  onRequireSignIn,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onAddTaskComment,
  onCreateMilestone,
  onUpdateMilestone,
  onDeleteMilestone,
  onCreateDoc,
  onUpdateDoc,
  onDeleteDoc,
  onCreateDiscussion,
  onUpdateDiscussion,
  onDeleteDiscussion,
  onReply,
  onDeleteComment,
  onReportDiscussion,
  onSaveSettings,
  onToggleArchive,
  onReloadProject,
  taskDependencies = [],
  dependenciesError = null,
  focusedTaskRegion = null,
  onFocusTaskRegion,
  taskCourtFilter = EMPTY_TASK_FILTER,
  onTaskCourtFilterChange,
  taskRegionLabelRefs,
  worldFallback = false,
  onAddTaskDependency,
  onRemoveTaskDependency,
}: SpatialProjectSanctuaryProps) {
  // Contextual form states
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMsg, setJoinMsg] = useState('');
  const [joinSkills, setJoinSkills] = useState('');

  const [taskCreateOpen, setTaskCreateOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('medium');
  const [newTaskDifficulty, setNewTaskDifficulty] = useState<DifficultyLevel>(
    project.beginnersWelcome ? 'beginner' : 'intermediate',
  );
  const [newTaskMilestone, setNewTaskMilestone] = useState('');
  const [taskComment, setTaskComment] = useState('');
  const [editingTaskFields, setEditingTaskFields] = useState(false);
  const [taskEditTitle, setTaskEditTitle] = useState('');
  const [taskEditDesc, setTaskEditDesc] = useState('');

  const [msCreateOpen, setMsCreateOpen] = useState(false);
  const [newMsTitle, setNewMsTitle] = useState('');
  const [newMsDesc, setNewMsDesc] = useState('');
  const [newMsDue, setNewMsDue] = useState('');
  const [editingMsFields, setEditingMsFields] = useState(false);
  const [msEditTitle, setMsEditTitle] = useState('');
  const [msEditDesc, setMsEditDesc] = useState('');
  const [msEditDue, setMsEditDue] = useState('');

  const [docSearch, setDocSearch] = useState('');
  const [docCreateOpen, setDocCreateOpen] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocSection, setNewDocSection] = useState('Architecture');
  const [newDocBody, setNewDocBody] = useState('');
  const [docEditingDraft, setDocEditingDraft] = useState(false);
  const [docDraftTitle, setDocDraftTitle] = useState('');
  const [docDraftSection, setDocDraftSection] = useState('');
  const [docDraftBody, setDocDraftBody] = useState('');

  const [taskFocusTitle, setTaskFocusTitle] = useState('');
  const [taskFocusDesc, setTaskFocusDesc] = useState('');
  const [taskFocusPriority, setTaskFocusPriority] = useState<TaskPriority>('medium');
  const [taskFocusDifficulty, setTaskFocusDifficulty] = useState<DifficultyLevel>('intermediate');
  const [taskFocusStatus, setTaskFocusStatus] = useState<TaskStatus>('open');
  const [taskFocusAssignee, setTaskFocusAssignee] = useState('');
  const [taskFocusMilestone, setTaskFocusMilestone] = useState('');
  const [taskFocusLabels, setTaskFocusLabels] = useState('');
  const [taskFocusBlockerId, setTaskFocusBlockerId] = useState('');
  const [localTaskRegionLabelRefs] = useState<React.MutableRefObject<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>>(() => ({ current: {} }));

  const tasksCompleted = useMemo(
    () => project.tasks.filter((t) => t.status === 'completed').length,
    [project.tasks],
  );
  const progressPct = project.tasks.length > 0 ? Math.round((tasksCompleted / project.tasks.length) * 100) : 0;

  const selectedTask: ProjectTask | null = useMemo(
    () =>
      selection.entityType === 'task' && selection.entityId
        ? project.tasks.find((t) => t.id === selection.entityId) ?? null
        : null,
    [project.tasks, selection.entityType, selection.entityId],
  );

  const selectedMilestone: ProjectMilestone | null = useMemo(
    () =>
      selection.entityType === 'milestone' && selection.entityId
        ? project.milestones.find((m) => m.id === selection.entityId) ?? null
        : null,
    [project.milestones, selection.entityType, selection.entityId],
  );

  const selectedDoc: SpatialDocItem | null = useMemo(
    () =>
      selection.entityType === 'document' && selection.entityId
        ? docs.find((d) => d.id === selection.entityId) ?? null
        : null,
    [docs, selection.entityType, selection.entityId],
  );

  const selectedMember: ProjectMember | null = useMemo(
    () =>
      selection.entityType === 'member' && selection.entityId
        ? activeMembers.find((m) => m.id === selection.entityId) ?? null
        : null,
    [activeMembers, selection.entityType, selection.entityId],
  );

  // Hydrate markdown draft fields whenever a document enters focused editing (via button OR 'F' hotkey)
  useEffect(() => {
    if (!editing || !selectedDoc) return;
    setDocDraftTitle(selectedDoc.title);
    setDocDraftSection(selectedDoc.section);
    setDocDraftBody(selectedDoc.contentMarkdown);
  }, [editing, selectedDoc]);

  // Hydrate full precision task editor fields whenever a task enters focused editing
  useEffect(() => {
    if (!editing || !selectedTask) return;
    setTaskFocusTitle(selectedTask.title);
    setTaskFocusDesc(selectedTask.description);
    setTaskFocusPriority(selectedTask.priority);
    setTaskFocusDifficulty(selectedTask.difficulty);
    setTaskFocusStatus(selectedTask.status);
    setTaskFocusAssignee(selectedTask.assignedUserId ?? '');
    setTaskFocusMilestone(selectedTask.milestoneId ?? '');
    setTaskFocusLabels((selectedTask.labels ?? []).join(', '));
    setTaskFocusBlockerId('');
  }, [editing, selectedTask]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.section.toLowerCase().includes(q) ||
        d.contentMarkdown.toLowerCase().includes(q),
    );
  }, [docs, docSearch]);

  const dockZones = useMemo(() => {
    const base = SANCTUARY_PRIMARY_ZONES.map((z) => {
      const count =
        z.id === 'tasks'
          ? project.tasks.length
          : z.id === 'roadmap'
            ? project.milestones.length
            : z.id === 'knowledge'
              ? sanitizeDocCount(docs)
              : z.id === 'team'
                ? activeMembers.length
                : z.id === 'discussions'
                  ? project.discussions.length
                  : z.id === 'activity'
                    ? project.activity.length
                    : null;
      return { ...z, count };
    });
    if (canEdit) {
      base.push({ id: 'settings', label: 'Settings', hotkey: undefined, count: null });
    }
    return base;
  }, [project.tasks.length, project.milestones.length, docs, activeMembers.length, project.discussions.length, project.activity.length, canEdit]);

  const sectorAnchors: Array<{ zone: Exclude<SanctuaryZoneId, 'discussions' | 'github' | 'activity' | 'settings'>; label: string }> = [
    { zone: 'core', label: 'Core' },
    { zone: 'tasks', label: project.tasks.length > 0 ? `Tasks · ${project.tasks.length}` : 'Tasks' },
    { zone: 'roadmap', label: project.milestones.length > 0 ? `Roadmap · ${project.milestones.length}` : 'Roadmap' },
    { zone: 'knowledge', label: docs.length > 0 ? `Knowledge · ${docs.length}` : 'Knowledge' },
    { zone: 'team', label: activeMembers.length > 0 ? `Team · ${activeMembers.length}` : 'Team' },
  ];

  // Tasks zone uses its dedicated contextual spatial Task Court bottom surface — never the right-side drawer
  const isDrawerOpen = selection.zone !== 'core' && selection.zone !== 'tasks' && !editing;
  const openDocEditor = (doc: SpatialDocItem, expand = false) => {
    setDocDraftTitle(doc.title);
    setDocDraftSection(doc.section);
    setDocDraftBody(doc.contentMarkdown);
    setDocEditingDraft(true);
    if (expand) onSetEditing(true);
  };

  const handleTaskCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    const ok = await onCreateTask({
      title: newTaskTitle.trim(),
      description: newTaskDesc.trim(),
      difficulty: newTaskDifficulty,
      priority: newTaskPriority,
      milestoneId: newTaskMilestone || null,
      labels: [],
    });
    if (ok) {
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskMilestone('');
      setTaskCreateOpen(false);
    }
  };

  const handleMsCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newMsTitle.trim()) return;
    const ok = await onCreateMilestone({
      title: newMsTitle.trim(),
      description: newMsDesc.trim(),
      dueDate: newMsDue || null,
    });
    if (ok) {
      setNewMsTitle('');
      setNewMsDesc('');
      setNewMsDue('');
      setMsCreateOpen(false);
    }
  };

  const handleDocCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newDocTitle.trim()) return;
    const created = await onCreateDoc({
      title: newDocTitle.trim(),
      section: newDocSection.trim() || 'Overview',
      contentMarkdown: newDocBody.trim() || `## ${newDocTitle.trim()}\n`,
    });
    if (created) {
      setNewDocTitle('');
      setNewDocBody('');
      setDocCreateOpen(false);
      onSelect({ zone: 'knowledge', entityType: 'document', entityId: created.id });
    }
  };

  const renderCoreActions = () => (
    <div className="pointer-events-auto flex items-center gap-2 shrink-0">
      {!isActiveMember && !isPendingMember ? (
        <button
          type="button"
          onClick={() => {
            if (!isSignedIn) onRequireSignIn();
            else setJoinOpen((v) => !v);
          }}
          className="h-8 px-3 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid/90 text-white text-xs font-medium cursor-pointer transition-colors"
        >
          <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Join</span>
        </button>
      ) : isPendingMember ? (
        <button
          type="button"
          onClick={onWithdrawJoin}
          disabled={busyAction === 'withdraw'}
          className="h-8 px-2.5 text-xs font-medium text-ink-secondary hover:text-ink border-b border-line-strong cursor-pointer"
        >
          Pending · Cancel
        </button>
      ) : null}
      <button
        type="button"
        onClick={onBookmark}
        disabled={busyAction === 'bookmark'}
        aria-label={project.isBookmarked ? 'Remove bookmark' : 'Bookmark project'}
        className={`w-8 h-8 flex items-center justify-center cursor-pointer transition-colors ${
          project.isBookmarked ? 'text-accent' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <Bookmark className="w-3.5 h-3.5" aria-hidden="true" fill={project.isBookmarked ? 'currentColor' : 'none'} />
      </button>
      <button
        type="button"
        onClick={onShare}
        aria-label="Share project link"
        className="w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer transition-colors"
      >
        <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20"
      data-testid="project-sanctuary-root"
      data-sanctuary-zone={selection.zone}
      data-sanctuary-editing={editing ? 'true' : 'false'}
    >
      {/* 3D-Projected Interactive Sector Anchor Labels (zero re-renders per frame) */}
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-label="Project sanctuary zones">
        {sectorAnchors.map((a) => {
          const active = selection.zone === a.zone;
          return (
            <button
              key={a.zone}
              ref={(el) => {
                labelRefs.current[a.zone] = el;
              }}
              type="button"
              onClick={() => onSelect({ zone: a.zone, entityType: 'none', entityId: null })}
              style={{ opacity: 0, pointerEvents: 'none' }}
              className={`group fixed top-0 left-0 will-change-transform flex flex-col items-center gap-1 cursor-pointer whitespace-nowrap bg-transparent border-0 p-1 focus-visible:outline-none ${
                active ? 'text-accent' : 'text-[#eae5f2]/88 hover:text-white'
              }`}
              aria-label={`Focus ${a.label} sector`}
            >
              <span
                className={`text-[11px] font-mono tracking-[0.04em] uppercase ${active ? 'font-semibold' : 'font-medium'}`}
                style={{ textShadow: '0 1px 12px rgba(6,4,10,0.98)' }}
              >
                {a.label}
              </span>
              <span
                aria-hidden="true"
                className={`w-[5px] h-[5px] rotate-45 transition-transform group-hover:scale-125 ${
                  active ? 'bg-accent' : 'bg-[#d8d2e2]/55'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Minimal Top-Left Unboxed Project Identity Plate (compact while inside Task Court so 3D canvas dominates) */}
      {!editing ? (
        selection.zone === 'tasks' ? (
          <div className="pointer-events-auto fixed top-[68px] left-4 sm:left-8 z-20 flex items-center gap-2.5 max-w-[min(58vw,460px)]">
            <button
              type="button"
              onClick={onReturnPrevious}
              className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
              aria-label={`Return to ${previousLabel ?? 'Discover'}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{previousLabel ?? 'Discover'}</span>
            </button>
            <span aria-hidden="true" className="text-ink-muted/40">/</span>
            <h1
              className="font-display text-sm sm:text-base font-semibold tracking-[-0.02em] text-ink truncate"
              style={{ textShadow: '0 1px 12px rgba(6,4,10,0.92)' }}
            >
              {project.name}
            </h1>
            <span className="hidden md:inline font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
              {progressPct}%
            </span>
          </div>
        ) : (
        <div className="pointer-events-none fixed top-[68px] left-5 sm:left-8 right-5 sm:right-auto z-20 flex flex-col items-start gap-1.5 max-w-[min(460px,calc(100vw-40px))]">
          <div className="pointer-events-auto flex items-center gap-2 text-[11px] font-mono text-ink-muted">
            <button
              type="button"
              onClick={onReturnPrevious}
              className="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
              aria-label={`Return to ${previousLabel ?? 'Discover'}`}
            >
              <ArrowLeft className="w-3 h-3" aria-hidden="true" />
              <span>{previousLabel ?? 'Discover'}</span>
            </button>
            <span aria-hidden="true" className="opacity-45">/</span>
            <span className="text-accent capitalize">{project.maturityLevel}</span>
            <span aria-hidden="true" className="opacity-45">/</span>
            <span className="tabular-nums">{progressPct}%</span>
          </div>

          <div className="pointer-events-auto flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full">
            <h1
              className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] leading-[1.08] text-ink"
              style={{ textShadow: '0 2px 18px rgba(6,4,10,0.92)' }}
            >
              {project.name}
            </h1>
            {renderCoreActions()}
          </div>

          <p
            className="text-xs text-ink-secondary line-clamp-2 max-w-[400px]"
            style={{ textShadow: '0 1px 10px rgba(6,4,10,0.92)' }}
          >
            {tasksCompleted}/{project.tasks.length} tasks done · {project.milestones.length} milestones ·{' '}
            {activeMembers.length} {activeMembers.length === 1 ? 'member' : 'members'}
            {project.shortDescription && selection.zone === 'core' ? ` — ${project.shortDescription}` : ''}
          </p>

        {/* Compact inline join prompt if clicked */}
        {joinOpen ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await onJoinSubmit(joinMsg, joinSkills);
              if (ok) {
                setJoinOpen(false);
                setJoinMsg('');
                setJoinSkills('');
              }
            }}
            className="pointer-events-auto mt-2 w-full max-w-sm p-3.5 border-t border-accent/70 space-y-2.5"
            style={{ backgroundColor: 'rgba(10, 6, 17, 0.94)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink">Request to join team</span>
              <button type="button" onClick={() => setJoinOpen(false)} className="text-ink-muted hover:text-ink cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              value={joinSkills}
              onChange={(e) => setJoinSkills(e.target.value)}
              placeholder="Skills (e.g. Rust, Shaders, Docs)"
              className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
            />
            <textarea
              value={joinMsg}
              onChange={(e) => setJoinMsg(e.target.value)}
              placeholder="How you would like to contribute..."
              rows={2}
              className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none"
            />
            <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'join'}>
              Send request
            </Button>
          </form>
        ) : null}
        </div>
        )
      ) : null}

      {/* Transient crisp inline feedback toast */}
      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto fixed top-[60px] left-1/2 -translate-x-1/2 z-40 px-4 py-2 border-t text-xs flex items-center gap-3 ${
            notice.kind === 'error' ? 'border-danger text-danger' : 'border-accent text-ink'
          }`}
          style={{ backgroundColor: 'rgba(10, 6, 17, 0.96)' }}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={onDismissNotice} aria-label="Dismiss message" className="text-ink-muted hover:text-ink cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : null}

      {/* Unobstructed Sanctuary Overview Hint (bottom-right above dock when Core selected) */}
      {selection.zone === 'core' && !editing ? (
        <div className="pointer-events-none hidden lg:flex fixed bottom-[64px] right-8 z-20 items-center gap-2 text-[11px] font-mono text-[#b9b0c9]/70">
          <span>Click any 3D tablet, arch, folio, or pylon · Keys 1–5 switch sectors · Drag to orbit</span>
        </div>
      ) : null}

      {/* DEDICATED SPATIAL TASK COURT SURFACE (bottom work deck + 3D region anchors + zero-WebGL fallback) */}
      {selection.zone === 'tasks' && !editing ? (
        <SpatialTaskSurface
          project={project}
          activeMembers={activeMembers}
          currentUserId={currentUserId}
          platformRole={platformRole}
          isSignedIn={isSignedIn}
          isActiveMember={isActiveMember}
          isMaintainer={isMaintainer}
          busyAction={busyAction}
          selection={selection}
          onSelect={onSelect}
          onOpenFocusedEditor={() => onSetEditing(true)}
          taskDependencies={taskDependencies}
          dependenciesError={dependenciesError}
          focusedTaskRegion={focusedTaskRegion}
          onFocusTaskRegion={onFocusTaskRegion ?? (() => {})}
          taskCourtFilter={taskCourtFilter}
          onTaskCourtFilterChange={onTaskCourtFilterChange ?? (() => {})}
          taskRegionLabelRefs={taskRegionLabelRefs ?? localTaskRegionLabelRefs}
          worldFallback={worldFallback}
          onCreateTask={onCreateTask}
          onUpdateTask={onUpdateTask}
          onDeleteTask={onDeleteTask}
          onAddTaskDependency={onAddTaskDependency}
          onRemoveTaskDependency={onRemoveTaskDependency}
        />
      ) : null}

      {/* CONTEXTUAL RIGHT-EDGE WORK SURFACE (slides open only on non-task sector selection; leaves >60% 3D scene live!) */}
      {isDrawerOpen ? (
        <aside
          aria-label={`${selection.zone} contextual work surface`}
          data-testid="sanctuary-inspector"
          className="pointer-events-auto fixed right-0 lg:right-5 top-auto lg:top-[68px] bottom-[52px] lg:bottom-auto left-0 lg:left-auto z-30 w-full lg:w-[min(440px,38vw)] max-h-[56vh] lg:max-h-[calc(100vh-148px)] flex flex-col overflow-hidden text-ink border-t lg:border-t-0 lg:border-l border-line"
          style={{ backgroundColor: 'rgba(9, 6, 15, 0.92)' }}
        >
          {/* Inspector Header */}
          <div className="relative px-5 py-3.5 border-b border-line flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0 flex items-center gap-2">
              {selection.entityId ? (
                <button
                  type="button"
                  onClick={() => onSelect({ zone: selection.zone, entityType: 'none', entityId: null })}
                  className="text-ink-muted hover:text-ink cursor-pointer"
                  aria-label={`Back to ${selection.zone} list`}
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              ) : null}
              <h2 className="font-display text-sm font-semibold capitalize truncate">
                {selectedTask
                  ? 'Task'
                  : selectedMilestone
                    ? 'Milestone'
                    : selectedDoc
                      ? selectedDoc.section
                      : selectedMember
                        ? 'Collaborator'
                        : selection.zone}
              </h2>
              <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
                {selection.zone === 'tasks' && !selectedTask
                  ? `${tasksCompleted}/${project.tasks.length}`
                  : selection.zone === 'roadmap' && !selectedMilestone
                    ? `${project.milestones.length}`
                    : selection.zone === 'knowledge' && !selectedDoc
                      ? `${docs.length}`
                      : selection.zone === 'team' && !selectedMember
                        ? `${activeMembers.length}`
                        : ''}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {selectedDoc || selectedTask || selection.zone === 'settings' ? (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedDoc && !docEditingDraft) openDocEditor(selectedDoc, true);
                    else onSetEditing(true);
                  }}
                  title="Expand focused editor (F)"
                  aria-label="Expand focused editor"
                  className="h-7 px-2 inline-flex items-center gap-1 text-[11px] font-mono text-ink-muted hover:text-ink cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Expand</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onSelect({ zone: 'core', entityType: 'none', entityId: null })}
                aria-label="Return to sanctuary overview"
                className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Inspector Scroll Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 min-w-0">
            {/* TASKS SECTOR */}
            {selection.zone === 'tasks' && !selectedTask ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-ink-muted">
                    Select a tablet in 3D or below to inspect &amp; update real status.
                  </p>
                  {(isActiveMember || isMaintainer) ? (
                    <button
                      type="button"
                      onClick={() => setTaskCreateOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-ink cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New task</span>
                    </button>
                  ) : null}
                </div>

                {taskCreateOpen ? (
                  <form onSubmit={handleTaskCreate} className="p-3 border border-line space-y-2.5">
                    <input
                      required
                      minLength={3}
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Task title"
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <textarea
                      value={newTaskDesc}
                      onChange={(e) => setNewTaskDesc(e.target.value)}
                      placeholder="Scope and acceptance criteria"
                      rows={2}
                      className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={newTaskPriority}
                        onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
                        className="h-8 px-1.5 text-[11px] bg-canvas border border-line text-ink"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                      </select>
                      <select
                        value={newTaskDifficulty}
                        onChange={(e) => setNewTaskDifficulty(e.target.value as DifficultyLevel)}
                        className="h-8 px-1.5 text-[11px] bg-canvas border border-line text-ink"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                      </select>
                      <select
                        value={newTaskMilestone}
                        onChange={(e) => setNewTaskMilestone(e.target.value)}
                        className="h-8 px-1.5 text-[11px] bg-canvas border border-line text-ink"
                      >
                        <option value="">No milestone</option>
                        {project.milestones.map((m) => (
                          <option key={m.id} value={m.id}>{m.title}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'create-task'}>
                        Add task
                      </Button>
                      <button
                        type="button"
                        onClick={() => setTaskCreateOpen(false)}
                        className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}

                {project.tasks.length === 0 ? (
                  <p className="text-xs text-ink-muted py-6">No tasks yet in this project.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {project.tasks.map((task) => (
                      <li key={task.id}>
                        <button
                          type="button"
                          onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: task.id })}
                          className="w-full py-3 text-left group flex items-start gap-3 hover:text-white transition-colors cursor-pointer"
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-1.5 w-1.5 h-3 shrink-0 ${STATUS_BAR_CLASS[task.status] ?? 'bg-ink-muted'}`}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors leading-snug">
                              {task.title}
                            </p>
                            <p className="mt-1 font-mono text-[10.5px] text-ink-muted">
                              {formatTaskStatusLabel(task.status)} · {formatPriorityLabel(task.priority)} · {formatDifficultyLabel(task.difficulty)}
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {/* SELECTED TASK DETAIL */}
            {selection.zone === 'tasks' && selectedTask ? (() => {
              const allowedEdit = Boolean(currentUserId) && canEditTask(
                project.viewerMembership,
                currentUserId!,
                selectedTask.assignedUserId,
                platformRole,
              );
              const allowedDelete = Boolean(currentUserId) && canDeleteTask(
                project.viewerMembership,
                currentUserId!,
                selectedTask.creatorId,
                platformRole,
              );
              const linkedMs = selectedTask.milestoneId
                ? project.milestones.find((m) => m.id === selectedTask.milestoneId)
                : null;
              return (
                <div className="space-y-4">
                  {editingTaskFields ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await onUpdateTask(selectedTask.id, {
                          title: taskEditTitle.trim(),
                          description: taskEditDesc.trim(),
                        });
                        if (ok) setEditingTaskFields(false);
                      }}
                      className="space-y-2.5"
                    >
                      <input
                        required
                        minLength={3}
                        value={taskEditTitle}
                        onChange={(e) => setTaskEditTitle(e.target.value)}
                        className="w-full h-9 px-2.5 text-sm bg-canvas border border-line text-ink"
                      />
                      <textarea
                        value={taskEditDesc}
                        onChange={(e) => setTaskEditDesc(e.target.value)}
                        rows={4}
                        className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-y"
                      />
                      <div className="flex items-center gap-2">
                        <Button type="submit" size="sm" variant="primary" disabled={busyAction === `task-${selectedTask.id}`}>
                          Save
                        </Button>
                        <button type="button" onClick={() => setEditingTaskFields(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div>
                      <h3 className="font-display text-lg font-semibold leading-snug text-ink">{selectedTask.title}</h3>
                      <p className="mt-1 font-mono text-[11px] text-ink-muted">
                        {formatPriorityLabel(selectedTask.priority)} · {formatDifficultyLabel(selectedTask.difficulty)}
                      </p>
                      {selectedTask.description ? (
                        <p className="mt-3 text-sm text-ink-secondary leading-relaxed whitespace-pre-wrap">
                          {selectedTask.description}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* Real Status Transitions — immediately updates 3D tablet height & core spire */}
                  <div className="pt-3 border-t border-line space-y-2">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">Status</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {STATUS_ACTIONS.map((opt) => {
                        const active = selectedTask.status === opt.status;
                        return (
                          <button
                            key={opt.status}
                            type="button"
                            disabled={!allowedEdit || busyAction === `task-${selectedTask.id}`}
                            onClick={() => onUpdateTask(selectedTask.id, { status: opt.status })}
                            aria-pressed={active}
                            className={`h-8 px-2.5 text-xs font-medium border text-left flex items-center justify-between transition-colors ${
                              active
                                ? 'border-accent text-ink bg-accent/15'
                                : allowedEdit
                                  ? 'border-line text-ink-secondary hover:text-ink hover:border-line-strong cursor-pointer'
                                  : 'border-line/60 text-ink-muted cursor-not-allowed opacity-70'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active ? <Check className="w-3 h-3 text-accent" /> : null}
                          </button>
                        );
                      })}
                    </div>
                    {!allowedEdit ? (
                      <p className="text-[11px] text-ink-muted">
                        {!isSignedIn
                          ? 'Sign in and join or claim this task to update its status.'
                          : 'Only maintainers or the assigned contributor can update this task.'}
                      </p>
                    ) : null}
                  </div>

                  {/* Link to connected 3D Milestone Arch */}
                  {linkedMs ? (
                    <div className="pt-3 border-t border-line">
                      <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted mb-1">Milestone</p>
                      <button
                        type="button"
                        onClick={() => onSelect({ zone: 'roadmap', entityType: 'milestone', entityId: linkedMs.id })}
                        className="text-xs font-medium text-accent hover:text-ink transition-colors cursor-pointer"
                      >
                        Fly to {linkedMs.title} →
                      </button>
                    </div>
                  ) : null}

                  {allowedEdit || allowedDelete ? (
                    <div className="pt-3 border-t border-line flex items-center gap-4">
                      {allowedEdit && !editingTaskFields ? (
                        <button
                          type="button"
                          onClick={() => {
                            setTaskEditTitle(selectedTask.title);
                            setTaskEditDesc(selectedTask.description);
                            setEditingTaskFields(true);
                          }}
                          className="text-xs text-ink-secondary hover:text-ink cursor-pointer"
                        >
                          Edit details
                        </button>
                      ) : null}
                      {allowedDelete ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteTask(selectedTask.id);
                            onSelect({ zone: 'tasks', entityType: 'none', entityId: null });
                          }}
                          className="inline-flex items-center gap-1 text-xs text-danger hover:opacity-80 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Real Task Comments */}
                  <div className="pt-3 border-t border-line space-y-2.5">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                      Discussion ({(selectedTask.comments ?? []).length})
                    </p>
                    {(selectedTask.comments ?? []).map((c) => (
                      <div key={c.id} className="pb-2 border-b border-line/60 text-xs">
                        <div className="flex items-center justify-between text-ink-muted font-mono text-[10.5px]">
                          <span className="text-ink-secondary">{c.displayName}</span>
                          <span>{formatRelativeDate(c.createdAt)}</span>
                        </div>
                        <p className="mt-1 text-ink-secondary leading-relaxed">{c.content}</p>
                      </div>
                    ))}
                    {isSignedIn ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!taskComment.trim()) return;
                          const ok = await onAddTaskComment(selectedTask.id, taskComment.trim());
                          if (ok) setTaskComment('');
                        }}
                        className="flex gap-2"
                      >
                        <input
                          value={taskComment}
                          onChange={(e) => setTaskComment(e.target.value)}
                          placeholder="Add a note..."
                          className="flex-1 h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                        />
                        <Button type="submit" size="sm" variant="secondary">Post</Button>
                      </form>
                    ) : null}
                  </div>
                </div>
              );
            })() : null}

            {/* ROADMAP SECTOR */}
            {selection.zone === 'roadmap' && !selectedMilestone ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-ink-muted">Select a portal arch on the North rail or below.</p>
                  {canMilestones ? (
                    <button
                      type="button"
                      onClick={() => setMsCreateOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-ink cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                  ) : null}
                </div>

                {msCreateOpen ? (
                  <form onSubmit={handleMsCreate} className="p-3 border border-line space-y-2.5">
                    <input
                      required
                      minLength={3}
                      value={newMsTitle}
                      onChange={(e) => setNewMsTitle(e.target.value)}
                      placeholder="Milestone title"
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <textarea
                      value={newMsDesc}
                      onChange={(e) => setNewMsDesc(e.target.value)}
                      placeholder="Deliverables"
                      rows={2}
                      className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none"
                    />
                    <input
                      type="date"
                      value={newMsDue}
                      onChange={(e) => setNewMsDue(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'create-ms'}>
                      Add milestone
                    </Button>
                  </form>
                ) : null}

                {project.milestones.length === 0 ? (
                  <p className="text-xs text-ink-muted py-6">No milestones defined yet.</p>
                ) : (
                  <ol className="divide-y divide-line">
                    {project.milestones.map((ms, idx) => {
                      const linked = project.tasks.filter((t) => t.milestoneId === ms.id);
                      const done = linked.filter((t) => t.status === 'completed').length;
                      return (
                        <li key={ms.id}>
                          <button
                            type="button"
                            onClick={() => onSelect({ zone: 'roadmap', entityType: 'milestone', entityId: ms.id })}
                            className="w-full py-3 text-left group flex items-start gap-3 cursor-pointer"
                          >
                            <span className="font-mono text-[11px] text-ink-muted pt-0.5 tabular-nums">0{idx + 1}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors">{ms.title}</p>
                              <p className="mt-0.5 font-mono text-[10.5px] text-ink-muted">
                                {formatMilestoneStatusLabel(ms.status)}
                                {ms.dueDate ? ` · ${formatShortDate(ms.dueDate)}` : ''}
                                {linked.length > 0 ? ` · ${done}/${linked.length} tasks` : ''}
                              </p>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            ) : null}

            {/* SELECTED MILESTONE DETAIL */}
            {selection.zone === 'roadmap' && selectedMilestone ? (() => {
              const linked = project.tasks.filter((t) => t.milestoneId === selectedMilestone.id);
              return (
                <div className="space-y-4">
                  {editingMsFields ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await onUpdateMilestone(selectedMilestone.id, {
                          title: msEditTitle.trim(),
                          description: msEditDesc.trim(),
                          dueDate: msEditDue || null,
                        });
                        if (ok) setEditingMsFields(false);
                      }}
                      className="space-y-2.5"
                    >
                      <input
                        required
                        minLength={3}
                        value={msEditTitle}
                        onChange={(e) => setMsEditTitle(e.target.value)}
                        className="w-full h-9 px-2.5 text-sm bg-canvas border border-line text-ink"
                      />
                      <textarea
                        value={msEditDesc}
                        onChange={(e) => setMsEditDesc(e.target.value)}
                        rows={3}
                        className="w-full p-2.5 text-xs bg-canvas border border-line text-ink"
                      />
                      <input
                        type="date"
                        value={msEditDue}
                        onChange={(e) => setMsEditDue(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                      />
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" variant="primary">Save</Button>
                        <button type="button" onClick={() => setEditingMsFields(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">Cancel</button>
                      </div>
                    </form>
                  ) : (
                    <div>
                      <h3 className="font-display text-lg font-semibold text-ink">{selectedMilestone.title}</h3>
                      {selectedMilestone.dueDate ? (
                        <p className="mt-1 font-mono text-[11px] text-ink-muted">Target {formatShortDate(selectedMilestone.dueDate)}</p>
                      ) : null}
                      {selectedMilestone.description ? (
                        <p className="mt-3 text-sm text-ink-secondary leading-relaxed">{selectedMilestone.description}</p>
                      ) : null}
                    </div>
                  )}

                  <div className="pt-3 border-t border-line space-y-2">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">Status</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {MS_STATUS_ACTIONS.map((opt) => {
                        const active = selectedMilestone.status === opt.status;
                        return (
                          <button
                            key={opt.status}
                            type="button"
                            disabled={!canMilestones || busyAction === `ms-${selectedMilestone.id}`}
                            onClick={() => onUpdateMilestone(selectedMilestone.id, { status: opt.status })}
                            className={`h-8 px-2 text-xs font-medium border transition-colors ${
                              active
                                ? 'border-accent text-ink bg-accent/15'
                                : canMilestones
                                  ? 'border-line text-ink-secondary hover:text-ink cursor-pointer'
                                  : 'border-line/60 text-ink-muted cursor-not-allowed opacity-70'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {canMilestones && !editingMsFields ? (
                    <div className="pt-2 flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => {
                          setMsEditTitle(selectedMilestone.title);
                          setMsEditDesc(selectedMilestone.description);
                          setMsEditDue(selectedMilestone.dueDate ?? '');
                          setEditingMsFields(true);
                        }}
                        className="text-xs text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        Edit milestone
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteMilestone(selectedMilestone.id);
                          onSelect({ zone: 'roadmap', entityType: 'none', entityId: null });
                        }}
                        className="inline-flex items-center gap-1 text-xs text-danger hover:opacity-80 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  ) : null}

                  <div className="pt-3 border-t border-line space-y-2">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                      Connected tasks ({linked.length})
                    </p>
                    {linked.length === 0 ? (
                      <p className="text-xs text-ink-muted">No tasks linked to this milestone.</p>
                    ) : (
                      <ul className="divide-y divide-line/60">
                        {linked.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: t.id })}
                              className="w-full py-2 text-left text-xs text-ink hover:text-accent transition-colors cursor-pointer"
                            >
                              {t.title} <span className="font-mono text-ink-muted">· {formatTaskStatusLabel(t.status)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })() : null}

            {/* KNOWLEDGE SECTOR */}
            {selection.zone === 'knowledge' && !selectedDoc ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={docSearch}
                      onChange={(e) => setDocSearch(e.target.value)}
                      placeholder="Search project documents..."
                      className="w-full h-8 pl-8 pr-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                  </div>
                  {(isActiveMember || isMaintainer) ? (
                    <button
                      type="button"
                      onClick={() => setDocCreateOpen((v) => !v)}
                      className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-ink cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New doc</span>
                    </button>
                  ) : null}
                </div>

                {docCreateOpen ? (
                  <form onSubmit={handleDocCreate} className="p-3 border border-line space-y-2.5">
                    <input
                      required
                      minLength={2}
                      value={newDocTitle}
                      onChange={(e) => setNewDocTitle(e.target.value)}
                      placeholder="Document title"
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <input
                      value={newDocSection}
                      onChange={(e) => setNewDocSection(e.target.value)}
                      placeholder="Section (e.g. Architecture)"
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <textarea
                      value={newDocBody}
                      onChange={(e) => setNewDocBody(e.target.value)}
                      placeholder="Markdown content..."
                      rows={4}
                      className="w-full p-2.5 text-xs bg-canvas border border-line text-ink font-mono"
                    />
                    <Button type="submit" size="sm" variant="primary">Create document</Button>
                  </form>
                ) : null}

                {filteredDocs.length === 0 ? (
                  <p className="text-xs text-ink-muted py-6">No matching documents found.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {filteredDocs.map((doc) => (
                      <li key={doc.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setDocEditingDraft(false);
                            onSelect({ zone: 'knowledge', entityType: 'document', entityId: doc.id });
                          }}
                          className="w-full py-3 text-left group flex items-start gap-3 cursor-pointer"
                        >
                          <BookOpen className="w-4 h-4 text-accent mt-0.5 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors leading-snug">
                              {doc.title}
                            </p>
                            <p className="mt-0.5 font-mono text-[10.5px] text-ink-muted">
                              {doc.section} · Updated {formatRelativeDate(doc.updatedAt)}
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {/* SELECTED DOCUMENT READER */}
            {selection.zone === 'knowledge' && selectedDoc ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold leading-snug text-ink">{selectedDoc.title}</h3>
                    <p className="mt-1 font-mono text-[10.5px] text-ink-muted">
                      {selectedDoc.section} · by @{selectedDoc.authorUsername}
                    </p>
                  </div>
                </div>
                {docEditingDraft ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const ok = await onUpdateDoc(selectedDoc.id, {
                        title: docDraftTitle.trim(),
                        section: docDraftSection.trim() || 'Overview',
                        contentMarkdown: docDraftBody,
                      });
                      if (ok) setDocEditingDraft(false);
                    }}
                    className="space-y-3"
                  >
                    <input
                      value={docDraftTitle}
                      onChange={(e) => setDocDraftTitle(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                    />
                    <RichMarkdownEditor
                      label="Document content"
                      value={docDraftBody}
                      onChange={setDocDraftBody}
                      rows={10}
                    />
                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" variant="primary">Save</Button>
                      <button type="button" onClick={() => setDocEditingDraft(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">Cancel</button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="prose prose-invert max-w-none text-sm leading-relaxed">
                      <SafeMarkdown content={selectedDoc.contentMarkdown} />
                    </div>
                    <div className="pt-3 border-t border-line flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => openDocEditor(selectedDoc, true)}
                        className="text-xs font-medium text-accent hover:text-ink cursor-pointer"
                      >
                        {(isActiveMember || isMaintainer) ? 'Open in focused editor (F)' : 'Expand reader (F)'}
                      </button>
                      {isMaintainer ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await onDeleteDoc(selectedDoc.id);
                            if (ok) onSelect({ zone: 'knowledge', entityType: 'none', entityId: null });
                          }}
                          className="inline-flex items-center gap-1 text-xs text-danger hover:opacity-80 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {/* TEAM SECTOR */}
            {selection.zone === 'team' ? (
              <div className="space-y-3">
                {selectedMember ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <MemberAvatar name={selectedMember.displayName} size="md" />
                      <div>
                        <h3 className="font-display text-lg font-semibold text-ink">{selectedMember.displayName}</h3>
                        <p className="font-mono text-[11px] text-accent capitalize">{selectedMember.role}</p>
                      </div>
                    </div>
                    <p className="text-xs text-ink-muted">@{selectedMember.username} · Joined {formatShortDate(selectedMember.joinedAt)}</p>
                    <Link
                      to={`/u/${encodeURIComponent(selectedMember.username)}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-ink"
                    >
                      Open profile →
                    </Link>
                  </div>
                ) : (
                  <ul className="divide-y divide-line">
                    {activeMembers.map((m) => (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => onSelect({ zone: 'team', entityType: 'member', entityId: m.id })}
                          className="w-full py-3 flex items-center gap-3 text-left group cursor-pointer"
                        >
                          <MemberAvatar name={m.displayName} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors truncate">{m.displayName}</p>
                            <p className="font-mono text-[10.5px] text-ink-muted capitalize">{m.role}</p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {/* DISCUSSIONS / GITHUB / ACTIVITY / SETTINGS */}
            {selection.zone === 'discussions' ? (
              <WorkspaceDiscussionsTab
                project={project}
                currentUserId={currentUserId}
                platformRole={platformRole}
                busyAction={busyAction}
                onCreateDiscussion={onCreateDiscussion}
                onUpdateDiscussion={onUpdateDiscussion}
                onDeleteDiscussion={onDeleteDiscussion}
                onReply={onReply}
                onDeleteComment={onDeleteComment}
                onReportDiscussion={onReportDiscussion}
                onRequireSignIn={onRequireSignIn}
              />
            ) : null}
            {selection.zone === 'github' ? (
              <WorkspaceGithubTab
                project={project}
                isMaintainer={isMaintainer}
                onReloadProject={onReloadProject}
              />
            ) : null}
            {selection.zone === 'activity' ? <WorkspaceActivityTab project={project} /> : null}
            {selection.zone === 'settings' && canEdit ? (
              <WorkspaceSettingsTab
                project={project}
                canArchive={canArchive}
                busyAction={busyAction}
                notice={notice}
                onSaveSettings={onSaveSettings}
                onToggleArchive={onToggleArchive}
              />
            ) : null}
          </div>
        </aside>
      ) : null}

      {/* FOCUSED PRECISION EDITOR OVERLAY (preserves exact spatial zone/entity behind dimmed 3D world!) */}
      {editing ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Focused precision workspace"
          data-testid="sanctuary-focused-editor"
          className="pointer-events-auto fixed inset-x-3 sm:inset-x-8 lg:inset-x-auto lg:left-1/2 lg:-translate-x-1/2 top-[56px] bottom-[62px] lg:w-[min(920px,84vw)] z-40 flex flex-col overflow-hidden border-t border-accent/60 text-ink"
          style={{ backgroundColor: 'rgba(9, 6, 15, 0.96)' }}
        >
          <div className="px-6 py-3.5 border-b border-line flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-accent">
                Focused precision surface · {project.name}
              </p>
              <h2 className="font-display text-base font-semibold truncate">
                {selectedDoc?.title ?? selectedTask?.title ?? selection.zone}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onSetEditing(false)}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Return to space</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-6 space-y-5">
            {selectedDoc ? (
              (isActiveMember || isMaintainer) ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const ok = await onUpdateDoc(selectedDoc.id, {
                      title: docDraftTitle.trim() || selectedDoc.title,
                      section: docDraftSection.trim() || selectedDoc.section,
                      contentMarkdown: docDraftBody,
                    });
                    if (ok) {
                      setDocEditingDraft(false);
                      onSetEditing(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      value={docDraftTitle}
                      onChange={(e) => setDocDraftTitle(e.target.value)}
                      placeholder="Document title"
                      className="sm:col-span-2 h-10 px-3 text-sm bg-canvas border border-line text-ink"
                    />
                    <input
                      value={docDraftSection}
                      onChange={(e) => setDocDraftSection(e.target.value)}
                      placeholder="Section"
                      className="h-10 px-3 text-sm bg-canvas border border-line text-ink"
                    />
                  </div>
                  <RichMarkdownEditor
                    label="Document markdown"
                    value={docDraftBody}
                    onChange={setDocDraftBody}
                    rows={16}
                  />
                  <div className="flex items-center gap-3">
                    <Button type="submit" variant="primary">Save &amp; return to space</Button>
                    <button type="button" onClick={() => onSetEditing(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="prose prose-invert max-w-none text-[15px] leading-relaxed">
                  <SafeMarkdown content={selectedDoc.contentMarkdown} />
                </div>
              )
            ) : selectedTask ? (() => {
              const allowedEdit =
                Boolean(currentUserId) &&
                canEditTask(
                  project.viewerMembership,
                  currentUserId!,
                  selectedTask.assignedUserId,
                  platformRole,
                );
              const allowedDelete =
                Boolean(currentUserId) &&
                canDeleteTask(
                  project.viewerMembership,
                  currentUserId!,
                  selectedTask.creatorId,
                  platformRole,
                );
              const busyThis = busyAction === `task-${selectedTask.id}`;
              const taskBlockers = taskDependencies
                .filter((d) => d.taskId === selectedTask.id)
                .map((edge) => ({
                  edge,
                  task: project.tasks.find((t) => t.id === edge.dependsOnTaskId) ?? null,
                }))
                .filter((x): x is { edge: TaskDependencyEdgeInput; task: ProjectTask } => Boolean(x.task));
              const taskDependents = project.tasks.filter((t) =>
                taskDependencies.some((d) => d.dependsOnTaskId === selectedTask.id && d.taskId === t.id),
              );
              const blockerOptions = project.tasks.filter(
                (t) => t.id !== selectedTask.id && !taskBlockers.some((b) => b.task.id === t.id),
              );
              const linkedMs = selectedTask.milestoneId
                ? project.milestones.find((m) => m.id === selectedTask.milestoneId) ?? null
                : null;
              const focusStatusLabels: Record<TaskStatus, string> = {
                open: 'Backlog',
                in_progress: 'Active',
                in_review: 'In review',
                completed: 'Completed',
              };
              const assigneeMissing = Boolean(
                selectedTask.assignedUserId &&
                  !activeMembers.some((m) => m.userId === selectedTask.assignedUserId),
              );
              return (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  {/* Left column: Writing & acceptance criteria */}
                  <div className="lg:col-span-7 space-y-6">
                    {allowedEdit ? (
                      <form
                        id="focused-task-form"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const parsedLabels = taskFocusLabels
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean)
                            .slice(0, 6);
                          const ok = await onUpdateTask(selectedTask.id, {
                            title: taskFocusTitle.trim() || selectedTask.title,
                            description: taskFocusDesc.trim(),
                            priority: taskFocusPriority,
                            difficulty: taskFocusDifficulty,
                            status: taskFocusStatus,
                            assignedUserId: taskFocusAssignee || null,
                            milestoneId: taskFocusMilestone || null,
                            labels: parsedLabels,
                          });
                          if (ok) onSetEditing(false);
                        }}
                        className="space-y-5"
                      >
                        <div className="space-y-1.5">
                          <label className="block text-xs text-ink-muted">Title</label>
                          <input
                            required
                            minLength={3}
                            maxLength={120}
                            value={taskFocusTitle}
                            onChange={(e) => setTaskFocusTitle(e.target.value)}
                            className="w-full pb-2 text-2xl font-display font-semibold tracking-[-0.025em] bg-transparent border-b border-line focus:border-accent text-ink focus:outline-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs text-ink-muted">
                            Description &amp; acceptance criteria
                          </label>
                          <textarea
                            maxLength={1500}
                            rows={10}
                            value={taskFocusDesc}
                            onChange={(e) => setTaskFocusDesc(e.target.value)}
                            placeholder="Describe scope, architecture notes, and completion criteria…"
                            className="w-full py-2 text-[14.5px] bg-transparent border-b border-line focus:border-accent text-ink-secondary leading-relaxed resize-y focus:outline-none"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                          <div className="flex flex-wrap items-center gap-3">
                            <Button type="submit" variant="primary" disabled={busyThis}>
                              {busyThis ? 'Saving…' : 'Save & return'}
                            </Button>
                            {selectedTask.status !== 'completed' ? (
                              <button
                                type="button"
                                disabled={busyThis}
                                onClick={async () => {
                                  const ok = await onUpdateTask(selectedTask.id, { status: 'completed' });
                                  if (ok) onSetEditing(false);
                                }}
                                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-ink border-b border-accent cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Complete task</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyThis}
                                onClick={async () => {
                                  const ok = await onUpdateTask(selectedTask.id, { status: 'in_progress' });
                                  if (ok) onSetEditing(false);
                                }}
                                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-ink border-b border-accent cursor-pointer disabled:opacity-50"
                              >
                                <span>Reopen task</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSetEditing(false)}
                              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                          {allowedDelete ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={async () => {
                                await onDeleteTask(selectedTask.id);
                                onSetEditing(false);
                                onSelect({ zone: 'tasks', entityType: 'none', entityId: null });
                              }}
                              className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-danger cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          ) : null}
                        </div>
                      </form>
                    ) : (
                      <div className="space-y-4">
                        <h3 className="font-display text-2xl font-semibold tracking-[-0.025em] text-ink">
                          {selectedTask.title}
                        </h3>
                        <p className="text-[14.5px] text-ink-secondary whitespace-pre-wrap leading-relaxed">
                          {selectedTask.description || 'No description provided yet.'}
                        </p>
                      </div>
                    )}

                    {/* Discussion */}
                    <div className="pt-6 border-t border-line/60 space-y-3">
                      <p className="text-xs font-medium text-ink-muted">
                        Discussion ({(selectedTask.comments ?? []).length})
                      </p>
                      {(selectedTask.comments ?? []).length === 0 ? (
                        <p className="text-xs text-ink-muted/70">No notes yet.</p>
                      ) : (
                        (selectedTask.comments ?? []).map((c) => (
                          <div key={c.id} className="pb-2.5 border-b border-line/45 text-xs">
                            <div className="flex items-center justify-between text-ink-muted">
                              <span className="text-ink-secondary font-medium">{c.displayName}</span>
                              <span>{formatRelativeDate(c.createdAt)}</span>
                            </div>
                            <p className="mt-1 text-ink-secondary leading-relaxed">{c.content}</p>
                          </div>
                        ))
                      )}
                      {isSignedIn ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!taskComment.trim()) return;
                            const ok = await onAddTaskComment(selectedTask.id, taskComment.trim());
                            if (ok) setTaskComment('');
                          }}
                          className="flex gap-3 pt-1"
                        >
                          <input
                            value={taskComment}
                            onChange={(e) => setTaskComment(e.target.value)}
                            placeholder="Add a technical note…"
                            className="flex-1 h-9 px-0 text-xs bg-transparent border-b border-line focus:border-accent text-ink focus:outline-none"
                          />
                          <Button type="submit" size="sm" variant="secondary">
                            Post
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  </div>

                  {/* Right column: Quiet hairline metadata & dependencies */}
                  <div className="lg:col-span-5 space-y-6 lg:pl-6 lg:border-l lg:border-line/50">
                    {allowedEdit ? (
                      <div className="space-y-4">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">Status</span>
                          <select
                            form="focused-task-form"
                            value={taskFocusStatus}
                            onChange={(e) => setTaskFocusStatus(e.target.value as TaskStatus)}
                            className="w-full h-9 bg-transparent border-b border-line focus:border-accent text-sm text-ink focus:outline-none"
                          >
                            {TASK_REGION_ORDER.map((st) => (
                              <option key={st} value={st} className="bg-[#0d0914]">
                                {focusStatusLabels[st]}
                              </option>
                            ))}
                          </select>
                        </label>

                        <div className="grid grid-cols-2 gap-4">
                          <label className="block space-y-1">
                            <span className="text-[11px] text-ink-muted">Priority</span>
                            <select
                              form="focused-task-form"
                              value={taskFocusPriority}
                              onChange={(e) => setTaskFocusPriority(e.target.value as TaskPriority)}
                              className="w-full h-9 bg-transparent border-b border-line focus:border-accent text-xs text-ink focus:outline-none"
                            >
                              <option value="low" className="bg-[#0d0914]">Low</option>
                              <option value="medium" className="bg-[#0d0914]">Medium</option>
                              <option value="high" className="bg-[#0d0914]">High</option>
                            </select>
                          </label>

                          <label className="block space-y-1">
                            <span className="text-[11px] text-ink-muted">Difficulty</span>
                            <select
                              form="focused-task-form"
                              value={taskFocusDifficulty}
                              onChange={(e) => setTaskFocusDifficulty(e.target.value as DifficultyLevel)}
                              className="w-full h-9 bg-transparent border-b border-line focus:border-accent text-xs text-ink focus:outline-none"
                            >
                              <option value="beginner" className="bg-[#0d0914]">Beginner</option>
                              <option value="intermediate" className="bg-[#0d0914]">Intermediate</option>
                              <option value="advanced" className="bg-[#0d0914]">Advanced</option>
                            </select>
                          </label>
                        </div>

                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">Owner</span>
                          <select
                            form="focused-task-form"
                            value={taskFocusAssignee}
                            onChange={(e) => setTaskFocusAssignee(e.target.value)}
                            className="w-full h-9 bg-transparent border-b border-line focus:border-accent text-xs text-ink focus:outline-none"
                          >
                            <option value="" className="bg-[#0d0914]">Unassigned</option>
                            {assigneeMissing && selectedTask.assignedUserId ? (
                              <option value={selectedTask.assignedUserId} className="bg-[#0d0914]">
                                {selectedTask.assignedUserName ?? 'Former member'} (inactive)
                              </option>
                            ) : null}
                            {activeMembers.map((m) => (
                              <option key={m.userId} value={m.userId} className="bg-[#0d0914]">
                                {m.displayName}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">
                            Linked milestone (sets target due date)
                          </span>
                          <select
                            form="focused-task-form"
                            value={taskFocusMilestone}
                            onChange={(e) => setTaskFocusMilestone(e.target.value)}
                            className="w-full h-9 bg-transparent border-b border-line focus:border-accent text-xs text-ink focus:outline-none"
                          >
                            <option value="" className="bg-[#0d0914]">No milestone</option>
                            {project.milestones.map((m) => (
                              <option key={m.id} value={m.id} className="bg-[#0d0914]">
                                {m.title}
                                {m.dueDate ? ` · Due ${formatShortDate(m.dueDate)}` : ''}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">Labels (comma separated)</span>
                          <input
                            form="focused-task-form"
                            value={taskFocusLabels}
                            onChange={(e) => setTaskFocusLabels(e.target.value)}
                            placeholder="ui, shader, api"
                            className="w-full h-9 px-0 bg-transparent border-b border-line focus:border-accent text-xs text-ink focus:outline-none"
                          />
                        </label>
                      </div>
                    ) : (
                      <dl className="space-y-3 text-xs">
                        <div className="flex justify-between border-b border-line/45 pb-2">
                          <dt className="text-ink-muted">Status</dt>
                          <dd className="text-ink font-medium">{formatTaskStatusLabel(selectedTask.status)}</dd>
                        </div>
                        <div className="flex justify-between border-b border-line/45 pb-2">
                          <dt className="text-ink-muted">Priority</dt>
                          <dd className="text-ink">{formatPriorityLabel(selectedTask.priority)}</dd>
                        </div>
                        <div className="flex justify-between border-b border-line/45 pb-2">
                          <dt className="text-ink-muted">Difficulty</dt>
                          <dd className="text-ink">{formatDifficultyLabel(selectedTask.difficulty)}</dd>
                        </div>
                        <div className="flex justify-between border-b border-line/45 pb-2">
                          <dt className="text-ink-muted">Owner</dt>
                          <dd className="text-ink">{selectedTask.assignedUserName ?? 'Unassigned'}</dd>
                        </div>
                        {linkedMs ? (
                          <div className="flex justify-between border-b border-line/45 pb-2">
                            <dt className="text-ink-muted">Milestone</dt>
                            <dd className="text-ink">
                              {linkedMs.title}
                              {linkedMs.dueDate ? ` · ${formatShortDate(linkedMs.dueDate)}` : ''}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    )}

                    {/* Dependencies */}
                    <div className="pt-4 border-t border-line/60 space-y-3">
                      <p className="text-xs font-medium text-ink-muted">Dependencies</p>
                      <div className="space-y-2 text-xs">
                        {taskBlockers.map(({ edge, task }) => (
                          <div key={edge.id} className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSetEditing(false);
                                onSelect({ zone: 'tasks', entityType: 'task', entityId: task.id });
                              }}
                              className={`text-left hover:text-ink cursor-pointer truncate ${
                                task.status === 'completed' ? 'text-ink-muted line-through' : 'text-accent'
                              }`}
                            >
                              Blocked by: {task.title}
                            </button>
                            {(isActiveMember || isMaintainer) && onRemoveTaskDependency ? (
                              <button
                                type="button"
                                aria-label={`Remove blocker ${task.title}`}
                                onClick={() => void onRemoveTaskDependency(selectedTask.id, edge.id)}
                                className="text-ink-muted hover:text-danger cursor-pointer shrink-0"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </div>
                        ))}
                        {taskDependents.map((depTask) => (
                          <button
                            key={depTask.id}
                            type="button"
                            onClick={() => {
                              onSetEditing(false);
                              onSelect({ zone: 'tasks', entityType: 'task', entityId: depTask.id });
                            }}
                            className="block text-left text-ink-secondary hover:text-accent cursor-pointer truncate"
                          >
                            Blocks: {depTask.title}
                          </button>
                        ))}
                        {taskBlockers.length === 0 && taskDependents.length === 0 ? (
                          <p className="text-xs text-ink-muted/70">No dependencies linked.</p>
                        ) : null}
                      </div>
                      {(isActiveMember || isMaintainer) && onAddTaskDependency && blockerOptions.length > 0 ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!taskFocusBlockerId) return;
                            const ok = await onAddTaskDependency(selectedTask.id, taskFocusBlockerId);
                            if (ok) setTaskFocusBlockerId('');
                          }}
                          className="flex items-center gap-2 pt-1"
                        >
                          <select
                            aria-label="Add blocker task"
                            value={taskFocusBlockerId}
                            onChange={(e) => setTaskFocusBlockerId(e.target.value)}
                            className="flex-1 h-8 bg-transparent border-b border-line text-xs text-ink focus:outline-none"
                          >
                            <option value="" className="bg-[#0d0914]">Add blocker task…</option>
                            {blockerOptions.map((t) => (
                              <option key={t.id} value={t.id} className="bg-[#0d0914]">
                                {t.title}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={!taskFocusBlockerId}
                            className="text-xs font-medium text-accent hover:text-ink disabled:opacity-40 cursor-pointer"
                          >
                            Link
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })() : selection.zone === 'settings' && canEdit ? (
              <WorkspaceSettingsTab
                project={project}
                canArchive={canArchive}
                busyAction={busyAction}
                notice={notice}
                onSaveSettings={onSaveSettings}
                onToggleArchive={onToggleArchive}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {/* UNIFIED BOTTOM SPATIAL ZONE DOCK (zero pills, zero glowing dots) */}
      <nav
        aria-label="Project sanctuary navigation"
        className="pointer-events-none fixed bottom-0 inset-x-0 z-30 border-t border-line/70 flex justify-center"
        style={{ background: 'linear-gradient(to top, rgba(6,4,10,0.95) 0%, rgba(8,5,13,0.72) 100%)' }}
      >
        <div className="pointer-events-auto max-w-full flex items-center overflow-x-auto no-scrollbar px-3 sm:px-6">
          {dockZones.map((z) => {
            const active = selection.zone === z.id;
            return (
              <button
                key={z.id}
                type="button"
                data-sanctuary-nav={z.id}
                aria-pressed={active}
                onClick={() => {
                  onSetEditing(false);
                  onSelect({ zone: z.id, entityType: 'none', entityId: null });
                }}
                className={`relative h-12 px-3 sm:px-4 flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {z.hotkey ? (
                  <span className="hidden md:inline font-mono text-[10px] opacity-45">{z.hotkey}</span>
                ) : null}
                <span>{z.label}</span>
                {z.count !== null && z.count > 0 ? (
                  <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">{z.count}</span>
                ) : null}
                {active ? (
                  <span aria-hidden="true" className="absolute top-[-1px] inset-x-3 h-[2px] bg-accent" />
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
