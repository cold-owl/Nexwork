import { type FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import type {
  DifficultyLevel,
  ProjectDetail,
  ProjectMember,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import { formatDifficultyLabel, formatRelativeDate } from '../../lib/format';
import { canDeleteTask, canEditTask } from '../../lib/permissions';
import { DEFAULT_TASK_TEMPLATES } from '../../lib/phase3';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/StateViews';
import {
  MemberAvatar,
  formatPriorityLabel,
  formatTaskStatusLabel,
  parseCommaTags,
  type TaskQuickFilter,
  type WorkspaceTabId,
} from './workspaceTypes';

interface WorkspaceTasksTabProps {
  project: ProjectDetail;
  activeMembers: ProjectMember[];
  currentUserId: string | null;
  platformRole: 'user' | 'moderator' | 'admin';
  isActiveMember: boolean;
  isMaintainer: boolean;
  busyAction: string | null;
  initialFilter: TaskQuickFilter;
  onFilterChange: (filter: TaskQuickFilter) => void;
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
  onSelectTab: (tab: WorkspaceTabId) => void;
  onRequireSignIn: () => void;
  onOpenJoin: () => void;
}

const VIEW_FILTERS: Array<{ id: TaskQuickFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'available', label: 'Available' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' },
  { id: 'completed', label: 'Completed' },
];

export function WorkspaceTasksTab({
  project,
  activeMembers,
  currentUserId,
  platformRole,
  isActiveMember,
  isMaintainer,
  busyAction,
  initialFilter,
  onFilterChange,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onAddTaskComment,
  onSelectTab,
  onRequireSignIn,
  onOpenJoin,
}: WorkspaceTasksTabProps) {
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | DifficultyLevel>('all');
  const [labelFilter, setLabelFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDifficulty, setTaskDifficulty] = useState<DifficultyLevel>(
    project.beginnersWelcome ? 'beginner' : 'intermediate',
  );
  const [taskMilestoneId, setTaskMilestoneId] = useState('');
  const [taskLabelsRaw, setTaskLabelsRaw] = useState('');

  // Inline edit state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPriority, setEditPriority] = useState<TaskPriority>('medium');
  const [editDifficulty, setEditDifficulty] = useState<DifficultyLevel>('intermediate');
  const [editMilestoneId, setEditMilestoneId] = useState('');
  const [editLabelsRaw, setEditLabelsRaw] = useState('');

  // Comments & delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openCommentsId, setOpenCommentsId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  const milestoneNameById = useMemo(
    () => new Map(project.milestones.map((m) => [m.id, m.title])),
    [project.milestones],
  );

  const availableLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of project.tasks) {
      for (const lbl of task.labels) {
        const clean = lbl.trim();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [project.tasks]);

  const counts = useMemo(() => {
    let available = 0;
    let inProgress = 0;
    let inReview = 0;
    let completed = 0;
    for (const t of project.tasks) {
      if (t.status === 'open' && !t.assignedUserId) available += 1;
      if (t.status === 'in_progress') inProgress += 1;
      if (t.status === 'in_review') inReview += 1;
      if (t.status === 'completed') completed += 1;
    }
    return {
      all: project.tasks.length,
      available,
      open: project.tasks.filter((t) => t.status === 'open').length,
      in_progress: inProgress,
      in_review: inReview,
      completed,
    };
  }, [project.tasks]);

  const filteredTasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return project.tasks.filter((task) => {
      if (initialFilter === 'available' && !(task.status === 'open' && !task.assignedUserId)) {
        return false;
      }
      if (initialFilter === 'open' && task.status !== 'open') return false;
      if (initialFilter === 'in_progress' && task.status !== 'in_progress') return false;
      if (initialFilter === 'in_review' && task.status !== 'in_review') return false;
      if (initialFilter === 'completed' && task.status !== 'completed') return false;

      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (difficultyFilter !== 'all' && task.difficulty !== difficultyFilter) return false;
      if (labelFilter !== 'all' && !task.labels.includes(labelFilter)) return false;

      if (needle) {
        const hay = `${task.title} ${task.description} ${task.labels.join(' ')} ${task.assignedUserName ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [project.tasks, initialFilter, priorityFilter, difficultyFilter, labelFilter, query]);

  const hasActiveFilters =
    initialFilter !== 'all' ||
    priorityFilter !== 'all' ||
    difficultyFilter !== 'all' ||
    labelFilter !== 'all' ||
    query.trim().length > 0;

  const resetFilters = () => {
    onFilterChange('all');
    setPriorityFilter('all');
    setDifficultyFilter('all');
    setLabelFilter('all');
    setQuery('');
  };

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onCreateTask({
      title: taskTitle.trim(),
      description: taskDescription.trim(),
      difficulty: taskDifficulty,
      priority: taskPriority,
      milestoneId: taskMilestoneId || null,
      labels: parseCommaTags(taskLabelsRaw, 6, 24),
    });
    if (ok) {
      setTaskTitle('');
      setTaskDescription('');
      setTaskMilestoneId('');
      setTaskLabelsRaw('');
      setCreateOpen(false);
    }
  };

  const handleSubmitEdit = async (e: FormEvent, taskId: string) => {
    e.preventDefault();
    const ok = await onUpdateTask(taskId, {
      title: editTitle.trim(),
      description: editDesc.trim(),
      difficulty: editDifficulty,
      priority: editPriority,
      milestoneId: editMilestoneId || null,
      labels: parseCommaTags(editLabelsRaw, 6, 24),
    });
    if (ok) {
      setEditingTaskId(null);
    }
  };

  const handleSubmitComment = async (e: FormEvent, taskId: string) => {
    e.preventDefault();
    const draft = (commentDrafts[taskId] ?? '').trim();
    if (draft.length < 2) return;
    const ok = await onAddTaskComment(taskId, draft);
    if (ok) {
      setCommentDrafts((prev) => ({ ...prev, [taskId]: '' }));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header row + summary */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Tasks &amp; contributions</h2>
          <p className="mt-1 text-xs text-ink-muted tabular-nums">
            {counts.available} available to claim &middot; {counts.in_progress + counts.in_review} active &middot; {counts.completed} completed
          </p>
        </div>
        {isActiveMember ? (
          <Button
            size="sm"
            variant={createOpen ? 'secondary' : 'primary'}
            onClick={() => setCreateOpen((v) => !v)}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {createOpen ? 'Close form' : 'New task'}
          </Button>
        ) : (
          <div className="text-xs text-ink-muted">
            {currentUserId ? (
              <>
                Join the project team to claim or create tasks.{' '}
                {project.acceptingContributors && !project.archivedAt && !project.viewerMembership ? (
                  <button
                    type="button"
                    onClick={onOpenJoin}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    Request to join
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onRequireSignIn}
                  className="text-accent hover:underline cursor-pointer"
                >
                  Sign in
                </button>{' '}
                to join the team and contribute.
              </>
            )}
          </div>
        )}
      </div>

      {/* Add task form */}
      {isActiveMember && createOpen ? (
        <form onSubmit={handleSubmitCreate} className="border border-line bg-surface rounded-lg p-5 space-y-3.5">
          <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-line">
            <span className="text-xs text-ink-muted">Quick template:</span>
            <select
              defaultValue=""
              aria-label="Apply task template"
              onChange={(e) => {
                const tpl = DEFAULT_TASK_TEMPLATES.find((t) => t.id === e.target.value);
                if (!tpl) return;
                setTaskTitle(tpl.titlePrefix);
                setTaskDescription(tpl.defaultDescription);
                setTaskDifficulty(tpl.defaultDifficulty);
                setTaskPriority(tpl.defaultPriority);
                setTaskLabelsRaw(tpl.defaultLabels.join(', '));
              }}
              className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs text-ink"
            >
              <option value="">Choose a template…</option>
              {DEFAULT_TASK_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
          </div>
          <h3 className="text-sm font-semibold text-ink">Create a task</h3>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              required
              minLength={3}
              maxLength={120}
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Concise task title..."
              aria-label="Task title"
              className="md:col-span-5 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <select
              value={taskDifficulty}
              onChange={(e) => setTaskDifficulty(e.target.value as DifficultyLevel)}
              aria-label="Task difficulty"
              className="md:col-span-2 h-10 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
            >
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
              aria-label="Task priority"
              className="md:col-span-2 h-10 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
            >
              <option value="low">Low priority</option>
              <option value="medium">Medium priority</option>
              <option value="high">High priority</option>
            </select>
            <select
              value={taskMilestoneId}
              onChange={(e) => setTaskMilestoneId(e.target.value)}
              aria-label="Link task to milestone"
              className="md:col-span-3 h-10 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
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
            value={taskDescription}
            onChange={(e) => setTaskDescription(e.target.value)}
            placeholder="Scope, expected outcome, or helpful context for contributors..."
            aria-label="Task description"
            maxLength={1500}
            rows={2}
            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
          />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              value={taskLabelsRaw}
              onChange={(e) => setTaskLabelsRaw(e.target.value)}
              placeholder="Labels or skills (comma-separated, e.g., docs, good-first-task)"
              aria-label="Task labels"
              className="flex-1 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
            />
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busyAction === 'create-task'}>
                {busyAction === 'create-task' ? 'Creating...' : 'Create task'}
              </Button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Filter toolbar */}
      {project.tasks.length > 0 ? (
        <div className="space-y-3 border-b border-line pb-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-canvas-subtle rounded-lg w-fit max-w-full overflow-x-auto">
            {VIEW_FILTERS.map((f) => {
              const active = initialFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onFilterChange(f.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    active
                      ? 'bg-surface text-ink border border-line'
                      : 'text-ink-secondary hover:text-ink border border-transparent'
                  }`}
                >
                  {f.label}{' '}
                  <span className="font-mono text-ink-muted ml-1">
                    {counts[f.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter tasks..."
                aria-label="Filter tasks by keyword"
                className="w-full h-9 pl-8 pr-3 text-xs bg-surface border border-line rounded-md text-ink placeholder:text-ink-muted"
              />
            </div>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
              aria-label="Filter by priority"
              className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary"
            >
              <option value="all">All priorities</option>
              <option value="high">High priority</option>
              <option value="medium">Medium priority</option>
              <option value="low">Low priority</option>
            </select>

            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value as 'all' | DifficultyLevel)}
              aria-label="Filter by difficulty"
              className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary"
            >
              <option value="all">All levels</option>
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>

            {availableLabels.length > 0 ? (
              <select
                value={labelFilter}
                onChange={(e) => setLabelFilter(e.target.value)}
                aria-label="Filter by label or skill"
                className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary"
              >
                <option value="all">All labels / skills</option>
                {availableLabels.map(([lbl, cnt]) => (
                  <option key={lbl} value={lbl}>
                    {lbl} ({cnt})
                  </option>
                ))}
              </select>
            ) : null}

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2 h-9 text-xs text-ink-muted hover:text-ink cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Task rows */}
      {project.tasks.length === 0 ? (
        <EmptyState
          title="No tasks yet"
          description={
            isActiveMember
              ? 'Break the project goals into concrete tasks so collaborators know where to start.'
              : 'Maintainers have not published tasks yet. Check Discussions to suggest initial work.'
          }
          action={
            isActiveMember ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                Create first task
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => onSelectTab('discussions')}>
                Go to discussions
              </Button>
            )
          }
        />
      ) : filteredTasks.length === 0 ? (
        <EmptyState
          title="No matching tasks"
          description="Try clearing one of your active filters or search terms."
          action={
            <Button variant="secondary" size="sm" onClick={resetFilters}>
              Show all tasks
            </Button>
          }
        />
      ) : (
        <div className="border-t border-line divide-y divide-line">
          {filteredTasks.map((task) => {
            const editable = currentUserId
              ? canEditTask(project.viewerMembership, currentUserId, task.assignedUserId, platformRole)
              : false;
            const deletable = currentUserId
              ? canDeleteTask(project.viewerMembership, currentUserId, task.creatorId, platformRole)
              : false;
            const isEditing = editingTaskId === task.id;
            const commentsOpen = openCommentsId === task.id;
            const taskComments = task.comments ?? [];
            const linkedMsTitle = task.milestoneId ? milestoneNameById.get(task.milestoneId) : null;
            const isAvailable = task.status === 'open' && !task.assignedUserId;
            const taskBusy = busyAction === `task-${task.id}`;

            return (
              <article key={task.id} className="py-5 space-y-3">
                {isEditing ? (
                  <form
                    onSubmit={(e) => handleSubmitEdit(e, task.id)}
                    className="border border-line bg-surface rounded-lg p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <input
                        required
                        minLength={3}
                        maxLength={120}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Edit task title"
                        className="md:col-span-5 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                      />
                      <select
                        value={editDifficulty}
                        onChange={(e) => setEditDifficulty(e.target.value as DifficultyLevel)}
                        aria-label="Edit task difficulty"
                        className="md:col-span-2 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                      </select>
                      <select
                        value={editPriority}
                        onChange={(e) => setEditPriority(e.target.value as TaskPriority)}
                        aria-label="Edit task priority"
                        className="md:col-span-2 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                      </select>
                      <select
                        value={editMilestoneId}
                        onChange={(e) => setEditMilestoneId(e.target.value)}
                        aria-label="Edit task milestone"
                        className="md:col-span-3 h-9 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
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
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      aria-label="Edit task description"
                      className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                    />
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <input
                        value={editLabelsRaw}
                        onChange={(e) => setEditLabelsRaw(e.target.value)}
                        placeholder="Labels (comma-separated)"
                        aria-label="Edit task labels"
                        className="flex-1 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                      />
                      <div className="flex justify-end gap-2 shrink-0">
                        <Button variant="secondary" size="sm" onClick={() => setEditingTaskId(null)}>
                          Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={taskBusy}>
                          {taskBusy ? 'Saving...' : 'Save task'}
                        </Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h3 className="text-[15px] font-semibold text-ink">{task.title}</h3>
                        {isAvailable ? (
                          <span className="text-xs font-medium text-accent">Open to contribute</span>
                        ) : null}
                      </div>

                      {task.description ? (
                        <p className="text-sm text-ink-secondary leading-relaxed max-w-2xl">
                          {task.description}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted font-mono">
                        <span
                          className={
                            task.priority === 'high'
                              ? 'text-warn'
                              : task.priority === 'low'
                                ? 'text-ink-muted'
                                : 'text-ink-secondary'
                          }
                        >
                          {formatPriorityLabel(task.priority)}
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span>{formatDifficultyLabel(task.difficulty)}</span>
                        {linkedMsTitle ? (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <button
                              type="button"
                              onClick={() => onSelectTab('roadmap')}
                              className="text-ink-secondary hover:text-accent cursor-pointer"
                            >
                              Milestone: {linkedMsTitle}
                            </button>
                          </>
                        ) : null}
                        {task.assignedUserName && task.assignedUsername ? (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <span>
                              Assignee:{' '}
                              <Link
                                to={`/u/${task.assignedUsername}`}
                                className="text-ink-secondary hover:text-accent"
                              >
                                {task.assignedUserName}
                              </Link>
                            </span>
                          </>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                        {task.labels.length > 0 ? (
                          <>
                            <span className="font-mono text-ink-secondary">
                              {task.labels.join(' / ')}
                            </span>
                            <span aria-hidden="true">&middot;</span>
                          </>
                        ) : null}
                        <span className="font-mono tabular-nums">
                          Created {formatRelativeDate(task.createdAt)}
                        </span>
                        {task.updatedAt !== task.createdAt ? (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <span className="font-mono tabular-nums">
                              Updated {formatRelativeDate(task.updatedAt)}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setOpenCommentsId(commentsOpen ? null : task.id)}
                        aria-expanded={commentsOpen}
                        aria-label={`${commentsOpen ? 'Hide' : 'Show'} comments for ${task.title}`}
                        className="inline-flex items-center gap-1.5 px-2.5 h-9 text-xs border border-line rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer tabular-nums"
                      >
                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                        {taskComments.length}
                      </button>

                      {isMaintainer && activeMembers.length > 0 ? (
                        <select
                          aria-label={`Assignee for ${task.title}`}
                          value={task.assignedUserId ?? ''}
                          disabled={taskBusy}
                          onChange={(e) =>
                            onUpdateTask(task.id, { assignedUserId: e.target.value || null })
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
                          disabled={taskBusy}
                          onChange={(e) =>
                            onUpdateTask(task.id, { status: e.target.value as TaskStatus })
                          }
                          className="h-9 px-2.5 text-xs font-medium bg-surface border border-line rounded-md text-ink"
                        >
                          <option value="open">Open</option>
                          <option value="in_progress">In progress</option>
                          <option value="in_review">In review</option>
                          <option value="completed">Completed</option>
                        </select>
                      ) : (
                        <span
                          className={`font-mono text-xs px-1 ${
                            task.status === 'completed'
                              ? 'text-ok'
                              : task.status === 'in_review'
                                ? 'text-accent'
                                : 'text-ink-secondary'
                          }`}
                        >
                          {formatTaskStatusLabel(task.status)}
                        </span>
                      )}

                      {isMaintainer ? (
                        <button
                          type="button"
                          aria-label={`Edit ${task.title}`}
                          onClick={() => {
                            setEditingTaskId(task.id);
                            setEditTitle(task.title);
                            setEditDesc(task.description);
                            setEditDifficulty(task.difficulty);
                            setEditPriority(task.priority);
                            setEditMilestoneId(task.milestoneId ?? '');
                            setEditLabelsRaw(task.labels.join(', '));
                          }}
                          className="w-9 h-9 flex items-center justify-center rounded-md text-ink-muted hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : null}

                      {deletable ? (
                        confirmDeleteId === task.id ? (
                          <span className="inline-flex items-center gap-1.5 text-xs px-1">
                            <button
                              type="button"
                              disabled={taskBusy}
                              onClick={async () => {
                                await onDeleteTask(task.id);
                                setConfirmDeleteId(null);
                              }}
                              className="text-danger font-medium cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-ink-muted hover:text-ink cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete ${task.title}`}
                            onClick={() => setConfirmDeleteId(task.id)}
                            className="w-9 h-9 flex items-center justify-center rounded-md text-ink-muted hover:text-danger hover:bg-surface-hover transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )
                      ) : null}
                    </div>
                  </div>
                )}

                {commentsOpen ? (
                  <div className="mt-2 pt-3 border-t border-line bg-canvas-subtle/60 rounded-md p-4 space-y-3 max-w-2xl">
                    {taskComments.length === 0 ? (
                      <p className="text-xs text-ink-muted">No comments on this task yet.</p>
                    ) : (
                      taskComments.map((c) => (
                        <div key={c.id} className="flex items-start gap-2.5 text-xs">
                          <MemberAvatar name={c.displayName} size="sm" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-x-2">
                              <Link
                                to={`/u/${c.username}`}
                                className="font-medium text-ink hover:text-accent"
                              >
                                {c.displayName}
                              </Link>
                              <span className="font-mono text-ink-muted">
                                {formatRelativeDate(c.createdAt)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm text-ink-secondary">{c.content}</p>
                          </div>
                        </div>
                      ))
                    )}
                    {isActiveMember ? (
                      <form onSubmit={(e) => handleSubmitComment(e, task.id)} className="flex gap-2 pt-1">
                        <input
                          value={commentDrafts[task.id] ?? ''}
                          onChange={(e) =>
                            setCommentDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))
                          }
                          placeholder="Add a note or status update..."
                          aria-label={`Comment on ${task.title}`}
                          className="flex-1 h-9 px-3 text-xs bg-surface border border-line rounded-md text-ink"
                        />
                        <Button
                          type="submit"
                          variant="secondary"
                          size="sm"
                          disabled={busyAction === `task-comment-${task.id}`}
                        >
                          Comment
                        </Button>
                      </form>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
