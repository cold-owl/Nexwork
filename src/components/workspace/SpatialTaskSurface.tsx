import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  GitBranch,
  List,
  Maximize2,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  DifficultyLevel,
  ProjectDetail,
  ProjectMember,
  ProjectTask,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import type { SanctuarySelection } from '../../lib/projectSanctuary';
import {
  TASK_REGION_ORDER,
  TASK_REGION_SPECS,
  computeTaskCourtLayout,
  matchesTaskCourtFilter,
  type TaskCourtFilter,
  type TaskDependencyEdgeInput,
  type TaskRegionId,
} from '../../lib/spatialTaskCourt';
import { canDeleteTask, canEditTask } from '../../lib/permissions';
import { formatDifficultyLabel, formatShortDate } from '../../lib/format';
import { Button } from '../ui/Button';
import { SpatialTaskLiteCourt } from './SpatialTaskLiteCourt';
import { formatPriorityLabel, formatTaskStatusLabel } from './workspaceTypes';

export interface SpatialTaskSurfaceProps {
  project: ProjectDetail;
  activeMembers: ProjectMember[];
  currentUserId: string | null;
  platformRole: 'user' | 'moderator' | 'admin';
  isSignedIn: boolean;
  isActiveMember: boolean;
  isMaintainer: boolean;
  busyAction: string | null;
  selection: SanctuarySelection;
  onSelect: (next: SanctuarySelection) => void;
  onOpenFocusedEditor: () => void;
  taskDependencies: TaskDependencyEdgeInput[];
  dependenciesError: string | null;
  focusedTaskRegion: TaskRegionId | null;
  onFocusTaskRegion: (region: TaskRegionId | null) => void;
  taskCourtFilter: TaskCourtFilter;
  onTaskCourtFilterChange: (next: TaskCourtFilter) => void;
  taskRegionLabelRefs: React.MutableRefObject<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>;
  worldFallback: boolean;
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
  onAddTaskDependency?: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  onRemoveTaskDependency?: (taskId: string, depId: string) => Promise<boolean>;
}

const REGION_LABELS: Record<TaskRegionId, string> = {
  open: 'Backlog',
  in_progress: 'Active',
  in_review: 'Review',
  completed: 'Done',
};

export function SpatialTaskSurface({
  project,
  activeMembers,
  currentUserId,
  platformRole,
  isSignedIn,
  isActiveMember,
  isMaintainer,
  busyAction,
  selection,
  onSelect,
  onOpenFocusedEditor,
  taskDependencies,
  dependenciesError,
  focusedTaskRegion,
  onFocusTaskRegion,
  taskCourtFilter,
  onTaskCourtFilterChange,
  taskRegionLabelRefs,
  worldFallback,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onAddTaskDependency,
  onRemoveTaskDependency,
}: SpatialTaskSurfaceProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newDifficulty, setNewDifficulty] = useState<DifficultyLevel>(
    project.beginnersWelcome ? 'beginner' : 'intermediate',
  );
  const [newMilestone, setNewMilestone] = useState('');

  const [titleDraft, setTitleDraft] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [depPickerOpen, setDepPickerOpen] = useState(false);
  const [selectedBlockerId, setSelectedBlockerId] = useState('');

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const courtLayout = useMemo(
    () =>
      computeTaskCourtLayout(
        project.tasks.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          status: t.status,
          priority: t.priority,
          difficulty: t.difficulty,
          assignedUserId: t.assignedUserId,
          assignedUserName: t.assignedUserName,
          assignedUsername: t.assignedUsername,
          milestoneId: t.milestoneId,
          labels: t.labels,
          updatedAt: t.updatedAt,
        })),
        taskDependencies,
        project.milestones.map((m) => ({
          id: m.id,
          title: m.title,
          status: m.status,
          dueDate: m.dueDate,
        })),
        { x: 0, y: 0, z: 0 },
      ),
    [project.tasks, project.milestones, taskDependencies],
  );

  const selectedTask: ProjectTask | null = useMemo(
    () =>
      selection.entityType === 'task' && selection.entityId
        ? project.tasks.find((t) => t.id === selection.entityId) ?? null
        : null,
    [project.tasks, selection.entityType, selection.entityId],
  );

  const selectedNode = selectedTask ? courtLayout.nodesById[selectedTask.id] ?? null : null;

  useEffect(() => {
    setEditingTitle(false);
    setDepPickerOpen(false);
    setSelectedBlockerId('');
    if (selectedTask) setTitleDraft(selectedTask.title);
  }, [selectedTask?.id, selectedTask?.title]);

  const orderedNodes = courtLayout.nodes;
  const matchedNodes = useMemo(
    () => orderedNodes.filter((n) => matchesTaskCourtFilter(n, taskCourtFilter)),
    [orderedNodes, taskCourtFilter],
  );
  const matchedCount = matchedNodes.length;

  const activeFilterCount =
    (taskCourtFilter.query.trim() ? 1 : 0) +
    (taskCourtFilter.priority !== 'all' ? 1 : 0) +
    (taskCourtFilter.onlyBlocked ? 1 : 0) +
    (taskCourtFilter.onlyMine ? 1 : 0);
  const hasActiveFilter = activeFilterCount > 0;

  const selectedFilteredOut = Boolean(
    selectedNode && hasActiveFilter && !matchesTaskCourtFilter(selectedNode, taskCourtFilter),
  );

  // Preserve historical assignee if assigned user is no longer in activeMembers
  const assigneeUnavailable = Boolean(
    selectedTask?.assignedUserId &&
      !activeMembers.some((m) => m.userId === selectedTask.assignedUserId),
  );

  const progressPct = courtLayout.total > 0 ? Math.round(courtLayout.completionRatio * 100) : 0;

  const canCreate = isActiveMember || isMaintainer;
  const canEditSelected = selectedTask
    ? Boolean(currentUserId) &&
      canEditTask(project.viewerMembership, currentUserId!, selectedTask.assignedUserId, platformRole)
    : false;
  const canDeleteSelected = selectedTask
    ? Boolean(currentUserId) &&
      canDeleteTask(project.viewerMembership, currentUserId!, selectedTask.creatorId, platformRole)
    : false;
  const isBusySelected = selectedTask ? busyAction === `task-${selectedTask.id}` : false;

  const blockerEdges = useMemo(() => {
    if (!selectedTask) return [];
    return taskDependencies
      .filter((d) => d.taskId === selectedTask.id)
      .map((edge) => ({
        edge,
        task: project.tasks.find((t) => t.id === edge.dependsOnTaskId) ?? null,
      }))
      .filter((x): x is { edge: TaskDependencyEdgeInput; task: ProjectTask } => Boolean(x.task));
  }, [selectedTask, taskDependencies, project.tasks]);

  const dependentTasks = useMemo(() => {
    if (!selectedTask) return [];
    const ids = new Set(
      taskDependencies.filter((d) => d.dependsOnTaskId === selectedTask.id).map((d) => d.taskId),
    );
    return project.tasks.filter((t) => ids.has(t.id));
  }, [selectedTask, taskDependencies, project.tasks]);

  const availableBlockers = useMemo(() => {
    if (!selectedTask) return [];
    const existing = new Set(blockerEdges.map((b) => b.task.id));
    return project.tasks.filter((t) => t.id !== selectedTask.id && !existing.has(t.id));
  }, [selectedTask, blockerEdges, project.tasks]);

  const linkedMilestone = selectedTask?.milestoneId
    ? project.milestones.find((m) => m.id === selectedTask.milestoneId) ?? null
    : null;

  const clearAllFilters = () => {
    onTaskCourtFilterChange({
      query: '',
      priority: 'all',
      onlyBlocked: false,
      onlyMine: false,
      currentUserId,
    });
  };

  const stepTask = (delta: 1 | -1) => {
    if (orderedNodes.length === 0) return;
    const list = matchedNodes.length > 0 ? matchedNodes : orderedNodes;
    const idx = selectedTask ? list.findIndex((n) => n.id === selectedTask.id) : -1;
    const nextIdx = idx === -1 ? (delta > 0 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
    onSelect({ zone: 'tasks', entityType: 'task', entityId: list[nextIdx].id });
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const ok = await onCreateTask({
      title: newTitle.trim(),
      description: newDesc.trim(),
      difficulty: newDifficulty,
      priority: newPriority,
      milestoneId: newMilestone || null,
      labels: [],
    });
    if (ok) {
      setNewTitle('');
      setNewDesc('');
      setNewMilestone('');
      setCreateOpen(false);
    }
  };

  const handleSaveTitle = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTask || titleDraft.trim().length < 3) return;
    const ok = await onUpdateTask(selectedTask.id, { title: titleDraft.trim() });
    if (ok) setEditingTitle(false);
  };

  const closePopovers = () => {
    setFilterOpen(false);
    setIndexOpen(false);
    setCreateOpen(false);
  };

  return (
    <>
      {/* 3D-Projected Spatial Region Anchors (single source of region labels in WebGL mode) */}
      {!worldFallback ? (
        <div
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden"
          aria-label="Task Court spatial regions"
        >
          {TASK_REGION_SPECS.map((spec) => {
            const count = courtLayout.counts[spec.id];
            const active = focusedTaskRegion === spec.id;
            return (
              <button
                key={spec.id}
                ref={(el) => {
                  taskRegionLabelRefs.current[spec.id] = el;
                }}
                type="button"
                data-task-region-label={spec.id}
                onClick={() => {
                  onSelect({ zone: 'tasks', entityType: 'none', entityId: null });
                  onFocusTaskRegion(active ? null : spec.id);
                }}
                style={{ opacity: 0, pointerEvents: 'none' }}
                className={`group fixed top-0 left-0 will-change-transform flex flex-col items-center gap-1 cursor-pointer whitespace-nowrap bg-transparent border-0 p-1 focus-visible:outline-none ${
                  active ? 'text-accent' : 'text-[#eae5f2]/92 hover:text-white'
                }`}
                aria-label={`Focus ${spec.label} region (${count} tasks)`}
                aria-pressed={active}
              >
                <span
                  className={`font-display text-[12px] tracking-[-0.01em] ${
                    active ? 'font-semibold' : 'font-medium'
                  }`}
                  style={{ textShadow: '0 1px 14px rgba(6,4,10,0.96)' }}
                >
                  {REGION_LABELS[spec.id]}
                  <span className="ml-1.5 font-mono text-[11px] opacity-60 tabular-nums">{count}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`h-[1.5px] transition-all ${
                    active ? 'w-7 bg-accent' : 'w-3.5 bg-[#d8d2e2]/40 group-hover:w-6 group-hover:bg-white/80'
                  }`}
                />
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Minimal Top-Right Action Strip (replaces 6 boxed toolbar controls) */}
      <div className="pointer-events-auto fixed top-[64px] right-4 sm:right-8 z-30 flex items-center gap-4">
        {!isOnline ? (
          <span
            role="status"
            className="inline-flex items-center gap-1.5 text-[11px] text-danger"
            style={{ textShadow: '0 1px 8px rgba(6,4,10,0.9)' }}
          >
            <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Offline</span>
          </span>
        ) : null}

        <button
          type="button"
          onClick={() => {
            const next = !filterOpen;
            closePopovers();
            setFilterOpen(next);
          }}
          aria-expanded={filterOpen}
          className={`relative h-9 inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            filterOpen || hasActiveFilter ? 'text-accent' : 'text-ink-secondary hover:text-ink'
          }`}
          style={{ textShadow: '0 1px 10px rgba(6,4,10,0.9)' }}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Filter</span>
          {activeFilterCount > 0 ? (
            <span className="font-mono text-[10.5px] tabular-nums">({activeFilterCount})</span>
          ) : null}
          {filterOpen ? (
            <span aria-hidden="true" className="absolute bottom-1 inset-x-0 h-[1.5px] bg-accent" />
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => {
            const next = !indexOpen;
            closePopovers();
            setIndexOpen(next);
          }}
          aria-expanded={indexOpen}
          className={`relative h-9 inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            indexOpen ? 'text-accent' : 'text-ink-secondary hover:text-ink'
          }`}
          style={{ textShadow: '0 1px 10px rgba(6,4,10,0.9)' }}
        >
          <List className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Index</span>
          {indexOpen ? (
            <span aria-hidden="true" className="absolute bottom-1 inset-x-0 h-[1.5px] bg-accent" />
          ) : null}
        </button>

        {canCreate ? (
          <button
            type="button"
            onClick={() => {
              const next = !createOpen;
              closePopovers();
              setCreateOpen(next);
            }}
            aria-expanded={createOpen}
            className="h-8 px-3 inline-flex items-center gap-1.5 text-[12px] font-medium bg-accent-solid hover:bg-accent-solid/90 text-white cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Task</span>
          </button>
        ) : null}
      </div>

      {/* Collapsible Filter Sheet (hairline editorial, zero boxy chips) */}
      {filterOpen ? (
        <div
          role="region"
          aria-label="Filter Task Court"
          className="pointer-events-auto fixed top-[106px] right-4 sm:right-8 z-30 w-[min(320px,calc(100vw-32px))] p-4 border-t border-accent/70 space-y-4"
          style={{ backgroundColor: 'rgba(10, 7, 16, 0.96)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink">Filter view</span>
            <div className="flex items-center gap-3">
              {hasActiveFilter ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-[11px] text-accent hover:text-ink cursor-pointer"
                >
                  Clear all
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setFilterOpen(false)}
                aria-label="Close filters"
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 pb-1.5 border-b border-line focus-within:border-accent">
            <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
            <input
              autoFocus
              value={taskCourtFilter.query}
              onChange={(e) =>
                onTaskCourtFilterChange({ ...taskCourtFilter, query: e.target.value })
              }
              placeholder="Search title, member, label…"
              aria-label="Filter spatial tasks"
              className="w-full bg-transparent text-xs text-ink placeholder:text-ink-muted/70 focus:outline-none"
            />
            {taskCourtFilter.query ? (
              <button
                type="button"
                onClick={() => onTaskCourtFilterChange({ ...taskCourtFilter, query: '' })}
                aria-label="Clear search"
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] text-ink-muted">Priority</span>
            <div className="flex items-center gap-4">
              {(['all', 'high', 'medium', 'low'] as const).map((p) => {
                const active = taskCourtFilter.priority === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onTaskCourtFilterChange({ ...taskCourtFilter, priority: p })}
                    aria-pressed={active}
                    className={`relative pb-1 text-xs capitalize cursor-pointer transition-colors ${
                      active ? 'text-ink font-medium' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {p}
                    {active ? (
                      <span aria-hidden="true" className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-5 pt-1 border-t border-line/60">
            <button
              type="button"
              onClick={() =>
                onTaskCourtFilterChange({
                  ...taskCourtFilter,
                  onlyBlocked: !taskCourtFilter.onlyBlocked,
                })
              }
              aria-pressed={taskCourtFilter.onlyBlocked}
              className={`inline-flex items-center gap-2 text-xs cursor-pointer transition-colors ${
                taskCourtFilter.onlyBlocked ? 'text-accent font-medium' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-2.5 h-2.5 border ${
                  taskCourtFilter.onlyBlocked ? 'border-accent bg-accent' : 'border-ink-muted/60'
                }`}
              />
              <span>Blocked only</span>
            </button>

            {isSignedIn && currentUserId ? (
              <button
                type="button"
                onClick={() =>
                  onTaskCourtFilterChange({
                    ...taskCourtFilter,
                    onlyMine: !taskCourtFilter.onlyMine,
                    currentUserId,
                  })
                }
                aria-pressed={taskCourtFilter.onlyMine}
                className={`inline-flex items-center gap-2 text-xs cursor-pointer transition-colors ${
                  taskCourtFilter.onlyMine ? 'text-accent font-medium' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2.5 h-2.5 border ${
                    taskCourtFilter.onlyMine ? 'border-accent bg-accent' : 'border-ink-muted/60'
                  }`}
                />
                <span>Assigned to me</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Task Index Popover (fast jump for 1–100+ tasks) */}
      {indexOpen ? (
        <div
          role="region"
          aria-label="Task index"
          className="pointer-events-auto fixed top-[106px] right-4 sm:right-8 z-30 w-[min(360px,calc(100vw-32px))] max-h-[56vh] overflow-y-auto border-t border-accent/70"
          style={{ backgroundColor: 'rgba(10, 7, 16, 0.96)' }}
        >
          <div className="px-4 py-3 border-b border-line/70 flex items-center justify-between">
            <span className="text-xs text-ink-secondary tabular-nums">
              {matchedCount} of {orderedNodes.length} shown
            </span>
            <button
              type="button"
              onClick={() => setIndexOpen(false)}
              aria-label="Close task index"
              className="text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {orderedNodes.length === 0 ? (
            <p className="px-4 py-6 text-xs text-ink-muted">No tasks in this project yet.</p>
          ) : (
            <ul className="divide-y divide-line/50">
              {orderedNodes.map((node) => {
                const matched = matchesTaskCourtFilter(node, taskCourtFilter);
                const active = selectedTask?.id === node.id;
                return (
                  <li key={node.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect({ zone: 'tasks', entityType: 'task', entityId: node.id });
                        setIndexOpen(false);
                      }}
                      className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                        active ? 'bg-[#1a112c]' : 'hover:bg-[#140e21]'
                      } ${matched ? 'opacity-100' : 'opacity-40'}`}
                    >
                      <p className="text-[13px] font-medium text-ink truncate">{node.title}</p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {formatTaskStatusLabel(node.status)} · {formatPriorityLabel(node.priority)}
                        {node.blocked ? ` · Blocked (${node.incompleteBlockerCount})` : ''}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      {/* Inline Task Create Sheet */}
      {createOpen ? (
        <form
          onSubmit={handleCreateSubmit}
          className="pointer-events-auto fixed top-[106px] right-4 sm:right-8 z-30 w-[min(400px,calc(100vw-32px))] p-5 border-t border-accent space-y-3.5"
          style={{ backgroundColor: 'rgba(10, 7, 16, 0.97)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-accent">New task in Backlog</span>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              aria-label="Cancel new task"
              className="text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            required
            minLength={3}
            maxLength={120}
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Task title"
            className="w-full h-9 px-0 text-sm bg-transparent border-b border-line focus:border-accent text-ink focus:outline-none"
          />
          <textarea
            maxLength={1500}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Scope and acceptance criteria"
            rows={2}
            className="w-full px-0 py-1.5 text-xs bg-transparent border-b border-line focus:border-accent text-ink resize-none focus:outline-none"
          />
          <div className="grid grid-cols-3 gap-3">
            <select
              aria-label="New task priority"
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
              className="h-8 bg-transparent border-b border-line text-xs text-ink focus:outline-none"
            >
              <option value="low" className="bg-[#0d0914]">Low</option>
              <option value="medium" className="bg-[#0d0914]">Medium</option>
              <option value="high" className="bg-[#0d0914]">High</option>
            </select>
            <select
              aria-label="New task difficulty"
              value={newDifficulty}
              onChange={(e) => setNewDifficulty(e.target.value as DifficultyLevel)}
              className="h-8 bg-transparent border-b border-line text-xs text-ink focus:outline-none"
            >
              <option value="beginner" className="bg-[#0d0914]">Beginner</option>
              <option value="intermediate" className="bg-[#0d0914]">Intermediate</option>
              <option value="advanced" className="bg-[#0d0914]">Advanced</option>
            </select>
            <select
              aria-label="New task milestone"
              value={newMilestone}
              onChange={(e) => setNewMilestone(e.target.value)}
              className="h-8 bg-transparent border-b border-line text-xs text-ink focus:outline-none"
            >
              <option value="" className="bg-[#0d0914]">No milestone</option>
              {project.milestones.map((m) => (
                <option key={m.id} value={m.id} className="bg-[#0d0914]">
                  {m.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-4 pt-1">
            <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'create-task'}>
              {busyAction === 'create-task' ? 'Adding…' : 'Add task'}
            </Button>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {/* Zero-WebGL Accessible Fallback Court */}
      {worldFallback ? (
        <div className="pointer-events-none fixed inset-x-0 top-[116px] bottom-[112px] z-10 overflow-y-auto flex items-start">
          <SpatialTaskLiteCourt
            tasks={project.tasks}
            milestones={project.milestones}
            dependencies={taskDependencies}
            selectedTaskId={selectedTask?.id ?? null}
            focusedRegion={focusedTaskRegion}
            filter={taskCourtFilter}
            onSelectTask={(taskId) =>
              onSelect({ zone: 'tasks', entityType: 'task', entityId: taskId })
            }
            onFocusRegion={onFocusTaskRegion}
            onClearFilters={clearAllFilters}
          />
        </div>
      ) : null}

      {/* Honest Dependency Error Notice */}
      {dependenciesError ? (
        <div
          role="alert"
          className="pointer-events-auto fixed bottom-[108px] left-1/2 -translate-x-1/2 z-20 px-4 py-1.5 text-xs text-danger border-t border-danger/60"
          style={{ backgroundColor: 'rgba(10, 7, 16, 0.94)' }}
        >
          Dependencies unavailable: {dependenciesError}
        </div>
      ) : null}

      {/* Empty Project Task State */}
      {project.tasks.length === 0 && !createOpen ? (
        <div className="pointer-events-auto fixed left-1/2 -translate-x-1/2 bottom-[148px] z-20 text-center space-y-2.5 px-6">
          <p className="font-display text-lg font-medium text-ink">
            No tasks in this court yet
          </p>
          <p className="text-xs text-ink-muted max-w-xs mx-auto">
            {canCreate
              ? 'Add the first task to place an artifact on the Backlog terrace.'
              : 'Join this project to add tasks and track progress.'}
          </p>
          {canCreate ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-1 h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium bg-accent-solid hover:bg-accent-solid/90 text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create first task</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Zero Search / Filter Results State */}
      {project.tasks.length > 0 && matchedCount === 0 && !selectedTask && !createOpen ? (
        <div className="pointer-events-auto fixed left-1/2 -translate-x-1/2 bottom-[148px] z-20 text-center space-y-2.5 px-6">
          <p className="font-display text-base font-medium text-ink">
            No tasks match this filter
          </p>
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-xs font-medium text-accent hover:text-ink underline underline-offset-4 cursor-pointer"
          >
            Clear filters
          </button>
        </div>
      ) : null}

      {/* BOTTOM HORIZON RAIL (Overview) OR OPEN EDITORIAL SELECTION SURFACE */}
      {!selectedTask ? (
        <section
          aria-label="Task Court regions"
          data-testid="spatial-task-surface-overview"
          className="pointer-events-auto fixed bottom-[48px] inset-x-0 z-30 border-t border-line/60 text-ink"
          style={{
            background:
              'linear-gradient(to top, rgba(8, 5, 13, 0.94) 0%, rgba(8, 5, 13, 0.72) 100%)',
          }}
        >
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8 h-11 flex items-center justify-between gap-4 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-3 text-[12px] text-ink-secondary shrink-0 tabular-nums">
              <span className="font-medium text-ink">{progressPct}%</span>
              <span className="hidden sm:inline text-ink-muted">
                {courtLayout.completed} of {courtLayout.total} done
              </span>
              {courtLayout.blockedCount > 0 ? (
                <span className="text-accent">· {courtLayout.blockedCount} blocked</span>
              ) : null}
              {hasActiveFilter ? (
                <span className="text-ink-muted">· {matchedCount} shown</span>
              ) : null}
            </div>

            <div className="flex items-center gap-4 sm:gap-6 shrink-0" role="group" aria-label="Task regions">
              {TASK_REGION_ORDER.map((rId) => {
                const active = focusedTaskRegion === rId;
                return (
                  <button
                    key={rId}
                    type="button"
                    onClick={() => onFocusTaskRegion(active ? null : rId)}
                    aria-pressed={active}
                    className={`relative h-11 flex items-center gap-1.5 text-[12px] whitespace-nowrap transition-colors cursor-pointer ${
                      active ? 'text-ink font-medium' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <span>{REGION_LABELS[rId]}</span>
                    <span className="font-mono text-[10.5px] opacity-65 tabular-nums">
                      {courtLayout.counts[rId]}
                    </span>
                    {active ? (
                      <span aria-hidden="true" className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" />
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {focusedTaskRegion || hasActiveFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    onFocusTaskRegion(null);
                    if (hasActiveFilter) clearAllFilters();
                  }}
                  className="inline-flex items-center gap-1 text-[11.5px] text-ink-muted hover:text-ink cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
              ) : null}

              {orderedNodes.length > 0 ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => stepTask(-1)}
                    aria-label="Previous task"
                    className="h-8 w-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTask(1)}
                    aria-label="Next task"
                    className="h-8 w-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : (
        <section
          aria-label={`Selected task: ${selectedTask.title}`}
          data-testid="spatial-task-surface-selected"
          className="pointer-events-auto fixed bottom-[48px] inset-x-0 z-30 border-t border-accent/45 text-ink"
          style={{
            background:
              'linear-gradient(to top, rgba(9, 6, 15, 0.98) 0%, rgba(9, 6, 15, 0.93) 100%)',
          }}
        >
          <div className="mx-auto max-w-[1180px] px-4 sm:px-8 py-4 max-h-[44vh] overflow-y-auto space-y-3">
            {selectedFilteredOut ? (
              <div className="flex items-center justify-between gap-3 pb-2 border-b border-line/60 text-xs text-ink-muted">
                <span>This task is hidden by the active filter.</span>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-accent hover:text-ink cursor-pointer"
                >
                  Show all tasks
                </button>
              </div>
            ) : null}

            {/* Primary row: Back, Inline Title, Complete/Reopen, Focus, Delete */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 flex items-start gap-2.5">
                <button
                  type="button"
                  onClick={() => onSelect({ zone: 'tasks', entityType: 'none', entityId: null })}
                  aria-label="Return to Task Court overview"
                  className="mt-0.5 shrink-0 w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                </button>

                {editingTitle && canEditSelected ? (
                  <form onSubmit={handleSaveTitle} className="flex-1 flex items-center gap-3 min-w-0">
                    <input
                      autoFocus
                      required
                      minLength={3}
                      maxLength={120}
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      className="flex-1 min-w-0 pb-1 text-lg font-display font-semibold bg-transparent border-b border-accent text-ink focus:outline-none"
                    />
                    <Button type="submit" size="sm" variant="primary" disabled={isBusySelected}>
                      Save
                    </Button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTitle(false);
                        setTitleDraft(selectedTask.title);
                      }}
                      className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={!canEditSelected}
                      onClick={() => {
                        if (canEditSelected) {
                          setTitleDraft(selectedTask.title);
                          setEditingTitle(true);
                        }
                      }}
                      title={canEditSelected ? 'Click to rename' : undefined}
                      className={`text-left font-display text-lg sm:text-xl font-semibold tracking-[-0.02em] leading-snug line-clamp-2 ${
                        canEditSelected ? 'hover:text-accent cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {selectedTask.title}
                    </button>
                    {selectedTask.description ? (
                      <button
                        type="button"
                        onClick={onOpenFocusedEditor}
                        className="mt-1 text-left text-xs text-ink-secondary line-clamp-1 max-w-2xl hover:text-ink cursor-pointer"
                      >
                        {selectedTask.description}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {canEditSelected ? (
                  selectedTask.status !== 'completed' ? (
                    <button
                      type="button"
                      data-testid="spatial-task-complete-btn"
                      disabled={isBusySelected}
                      onClick={() => void onUpdateTask(selectedTask.id, { status: 'completed' })}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid/90 disabled:opacity-50 text-white text-xs font-medium cursor-pointer transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isBusySelected ? 'Saving…' : 'Complete'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="spatial-task-reopen-btn"
                      disabled={isBusySelected}
                      onClick={() => void onUpdateTask(selectedTask.id, { status: 'in_progress' })}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-ink border-b border-accent disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isBusySelected ? 'Saving…' : 'Reopen'}</span>
                    </button>
                  )
                ) : null}

                <button
                  type="button"
                  onClick={onOpenFocusedEditor}
                  aria-label="Open focused task workspace"
                  title="Focused workspace (F)"
                  className="h-9 px-2.5 inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-ink cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Focus</span>
                </button>

                {canDeleteSelected ? (
                  <button
                    type="button"
                    disabled={isBusySelected}
                    onClick={async () => {
                      await onDeleteTask(selectedTask.id);
                      onSelect({ zone: 'tasks', entityType: 'none', entityId: null });
                    }}
                    aria-label="Delete task"
                    className="h-9 w-8 flex items-center justify-center text-ink-muted hover:text-danger cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                ) : null}

                <div className="hidden sm:flex items-center gap-0.5 pl-1 border-l border-line/60">
                  <button
                    type="button"
                    onClick={() => stepTask(-1)}
                    aria-label="Previous task"
                    className="h-8 w-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTask(1)}
                    aria-label="Next task"
                    className="h-8 w-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Quiet hairline control row: Status underline switcher + Priority + Assignee + Milestone */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-2.5 border-t border-line/50 text-xs">
              <div className="flex items-center gap-4" role="group" aria-label="Task status">
                {TASK_REGION_ORDER.map((status) => {
                  const active = selectedTask.status === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      disabled={!canEditSelected || isBusySelected}
                      aria-pressed={active}
                      onClick={() => void onUpdateTask(selectedTask.id, { status })}
                      className={`relative pb-1 transition-colors ${
                        active
                          ? 'text-ink font-medium'
                          : canEditSelected
                            ? 'text-ink-muted hover:text-ink cursor-pointer'
                            : 'text-ink-muted/55 cursor-not-allowed'
                      }`}
                    >
                      {REGION_LABELS[status]}
                      {active ? (
                        <span aria-hidden="true" className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <label className="inline-flex items-center gap-1.5 text-ink-muted">
                <span>Priority</span>
                <select
                  aria-label="Task priority"
                  disabled={!canEditSelected || isBusySelected}
                  value={selectedTask.priority}
                  onChange={(e) =>
                    void onUpdateTask(selectedTask.id, { priority: e.target.value as TaskPriority })
                  }
                  className="bg-transparent text-ink font-medium focus:outline-none disabled:opacity-60 cursor-pointer"
                >
                  <option value="low" className="bg-[#0d0914]">Low</option>
                  <option value="medium" className="bg-[#0d0914]">Medium</option>
                  <option value="high" className="bg-[#0d0914]">High</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-ink-muted">
                <span>Owner</span>
                <select
                  aria-label="Task assignee"
                  disabled={!canEditSelected || isBusySelected}
                  value={selectedTask.assignedUserId ?? ''}
                  onChange={(e) =>
                    void onUpdateTask(selectedTask.id, {
                      assignedUserId: e.target.value || null,
                    })
                  }
                  className="bg-transparent text-ink font-medium max-w-[160px] focus:outline-none disabled:opacity-60 cursor-pointer"
                >
                  <option value="" className="bg-[#0d0914]">Unassigned</option>
                  {assigneeUnavailable && selectedTask.assignedUserId ? (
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

              <label className="inline-flex items-center gap-1.5 text-ink-muted">
                <span>Milestone</span>
                <select
                  aria-label="Linked milestone"
                  disabled={!canEditSelected || isBusySelected}
                  value={selectedTask.milestoneId ?? ''}
                  onChange={(e) =>
                    void onUpdateTask(selectedTask.id, {
                      milestoneId: e.target.value || null,
                    })
                  }
                  className="bg-transparent text-ink font-medium max-w-[190px] focus:outline-none disabled:opacity-60 cursor-pointer"
                >
                  <option value="" className="bg-[#0d0914]">None</option>
                  {project.milestones.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[#0d0914]">
                      {m.title}
                      {m.dueDate ? ` · ${formatShortDate(m.dueDate)}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <span className="text-ink-muted hidden lg:inline">
                {formatDifficultyLabel(selectedTask.difficulty)}
              </span>

              {linkedMilestone?.dueDate ? (
                <button
                  type="button"
                  onClick={() =>
                    onSelect({ zone: 'roadmap', entityType: 'milestone', entityId: linkedMilestone.id })
                  }
                  className="text-accent hover:text-ink cursor-pointer"
                >
                  Milestone due {formatShortDate(linkedMilestone.dueDate)} →
                </button>
              ) : null}
            </div>

            {/* Quiet inline dependencies row (zero boxed chips) */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-line/40 text-xs">
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {selectedNode?.blocked
                    ? `Blocked by ${selectedNode.incompleteBlockerCount}`
                    : 'Dependencies'}
                </span>
              </span>

              {blockerEdges.length === 0 && dependentTasks.length === 0 ? (
                <span className="text-ink-muted/70">None</span>
              ) : null}

              {blockerEdges.map(({ edge, task }) => (
                <span key={edge.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: task.id })}
                    className={`hover:text-ink cursor-pointer truncate max-w-[180px] ${
                      task.status === 'completed' ? 'text-ink-muted line-through' : 'text-accent'
                    }`}
                  >
                    ← {task.title}
                  </button>
                  {(isActiveMember || isMaintainer) && onRemoveTaskDependency ? (
                    <button
                      type="button"
                      aria-label={`Remove blocker ${task.title}`}
                      onClick={() => void onRemoveTaskDependency(selectedTask.id, edge.id)}
                      className="text-ink-muted hover:text-danger cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  ) : null}
                </span>
              ))}

              {dependentTasks.map((depTask) => (
                <button
                  key={depTask.id}
                  type="button"
                  onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: depTask.id })}
                  className="text-ink-secondary hover:text-accent cursor-pointer truncate max-w-[180px]"
                >
                  Blocks → {depTask.title}
                </button>
              ))}

              {(isActiveMember || isMaintainer) && onAddTaskDependency && availableBlockers.length > 0 ? (
                depPickerOpen ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!selectedBlockerId) return;
                      const ok = await onAddTaskDependency(selectedTask.id, selectedBlockerId);
                      if (ok) {
                        setSelectedBlockerId('');
                        setDepPickerOpen(false);
                      }
                    }}
                    className="inline-flex items-center gap-2"
                  >
                    <select
                      aria-label="Choose blocker task"
                      value={selectedBlockerId}
                      onChange={(e) => setSelectedBlockerId(e.target.value)}
                      className="h-7 bg-transparent border-b border-line text-xs text-ink max-w-[180px] focus:outline-none"
                    >
                      <option value="" className="bg-[#0d0914]">Select blocker…</option>
                      {availableBlockers.map((t) => (
                        <option key={t.id} value={t.id} className="bg-[#0d0914]">
                          {t.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={!selectedBlockerId || busyAction === `dep-${selectedTask.id}`}
                      className="text-xs font-medium text-accent hover:text-ink disabled:opacity-40 cursor-pointer"
                    >
                      Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepPickerOpen(false)}
                      className="text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDepPickerOpen(true)}
                    className="inline-flex items-center gap-1 text-accent hover:text-ink cursor-pointer"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    <span>Add blocker</span>
                  </button>
                )
              ) : null}

              {!canEditSelected ? (
                <span className="ml-auto text-ink-muted">
                  {!isSignedIn
                    ? 'Sign in to edit tasks.'
                    : 'Only maintainers or the owner can edit.'}
                </span>
              ) : null}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
