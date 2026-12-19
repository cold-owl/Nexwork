import { type FormEvent, useMemo, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import type { MilestoneStatus, ProjectDetail, ProjectMilestone } from '../../types/domain';
import { formatShortDate } from '../../lib/format';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/StateViews';
import {
  formatMilestoneStatusLabel,
  formatTaskStatusLabel,
  type WorkspaceTabId,
} from './workspaceTypes';

interface WorkspaceRoadmapTabProps {
  project: ProjectDetail;
  canMilestones: boolean;
  busyAction: string | null;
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
  onSelectTab: (tab: WorkspaceTabId) => void;
}

export function WorkspaceRoadmapTab({
  project,
  canMilestones,
  busyAction,
  onCreateMilestone,
  onUpdateMilestone,
  onDeleteMilestone,
  onSelectTab,
}: WorkspaceRoadmapTabProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [msTitle, setMsTitle] = useState('');
  const [msDesc, setMsDesc] = useState('');
  const [msDueDate, setMsDueDate] = useState('');

  const [editingMsId, setEditingMsId] = useState<string | null>(null);
  const [editMsTitle, setEditMsTitle] = useState('');
  const [editMsDesc, setEditMsDesc] = useState('');
  const [editMsDueDate, setEditMsDueDate] = useState('');
  const [editMsStatus, setEditMsStatus] = useState<MilestoneStatus>('planned');
  const [confirmDeleteMsId, setConfirmDeleteMsId] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const current = project.milestones.filter((m) => m.status === 'in_progress');
    const upcoming = project.milestones.filter((m) => m.status === 'planned');
    const completed = project.milestones.filter((m) => m.status === 'completed');
    return [
      { key: 'in_progress' as const, label: 'Current milestones', items: current },
      { key: 'planned' as const, label: 'Upcoming milestones', items: upcoming },
      { key: 'completed' as const, label: 'Completed milestones', items: completed },
    ].filter((group) => group.items.length > 0);
  }, [project.milestones]);

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onCreateMilestone({
      title: msTitle.trim(),
      description: msDesc.trim(),
      dueDate: msDueDate || null,
    });
    if (ok) {
      setMsTitle('');
      setMsDesc('');
      setMsDueDate('');
      setCreateOpen(false);
    }
  };

  const renderMilestone = (ms: ProjectMilestone) => {
    const linkedTasks = project.tasks.filter((t) => t.milestoneId === ms.id);
    const completedLinked = linkedTasks.filter((t) => t.status === 'completed').length;
    const isEditing = editingMsId === ms.id;
    const isBusy = busyAction === `ms-${ms.id}`;
    const progressPct =
      linkedTasks.length > 0 ? Math.round((completedLinked / linkedTasks.length) * 100) : null;

    if (isEditing) {
      return (
        <form
          key={ms.id}
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await onUpdateMilestone(ms.id, {
              title: editMsTitle.trim(),
              description: editMsDesc.trim(),
              dueDate: editMsDueDate || null,
              status: editMsStatus,
            });
            if (ok) setEditingMsId(null);
          }}
          className="py-5 border-b border-line"
        >
          <div className="border border-line bg-surface rounded-lg p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                required
                minLength={3}
                maxLength={120}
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
              <Button type="submit" size="sm" disabled={isBusy}>
                {isBusy ? 'Saving...' : 'Save milestone'}
              </Button>
            </div>
          </div>
        </form>
      );
    }

    return (
      <article key={ms.id} className="py-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <h4 className="text-base font-semibold text-ink">{ms.title}</h4>
            {ms.description ? (
              <p className="text-sm text-ink-secondary leading-relaxed max-w-2xl">
                {ms.description}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-muted tabular-nums">
              <span className={ms.status === 'completed' ? 'text-ok' : 'text-ink-secondary'}>
                {formatMilestoneStatusLabel(ms.status)}
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>{ms.dueDate ? `Target ${formatShortDate(ms.dueDate)}` : 'No target date'}</span>
              <span aria-hidden="true">&middot;</span>
              <span>
                {linkedTasks.length > 0
                  ? `${completedLinked}/${linkedTasks.length} linked tasks completed`
                  : 'No linked tasks'}
              </span>
            </div>

            {progressPct !== null ? (
              <div className="pt-1 max-w-sm">
                <div
                  className="h-1.5 w-full rounded-full bg-canvas-subtle overflow-hidden"
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${ms.title} task completion`}
                >
                  <div
                    className={`h-full transition-all duration-200 ${
                      ms.status === 'completed' ? 'bg-ok' : 'bg-accent'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            ) : null}

            {linkedTasks.length > 0 ? (
              <ul className="pt-2 space-y-1.5 text-xs">
                {linkedTasks.map((task) => (
                  <li key={task.id} className="flex items-center justify-between gap-3 max-w-xl">
                    <button
                      type="button"
                      onClick={() => onSelectTab('tasks')}
                      className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-accent transition-colors text-left cursor-pointer truncate"
                    >
                      <ArrowRight className="w-3 h-3 shrink-0 text-ink-muted" aria-hidden="true" />
                      <span className="truncate">{task.title}</span>
                    </button>
                    <span className="font-mono text-ink-muted shrink-0">
                      {formatTaskStatusLabel(task.status)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {canMilestones ? (
            <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
              {ms.status !== 'completed' ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onUpdateMilestone(ms.id, { status: 'completed' })}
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
                    disabled={isBusy}
                    onClick={async () => {
                      await onDeleteMilestone(ms.id);
                      setConfirmDeleteMsId(null);
                    }}
                    className="text-danger font-medium cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteMsId(null)}
                    className="text-ink-muted hover:text-ink cursor-pointer"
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
      </article>
    );
  };

  return (
    <div className="max-w-3xl space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Roadmap &amp; milestones</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Progress indicators reflect only linked tasks returned by the backend—no dates or percentages are estimated.
          </p>
        </div>

        {canMilestones ? (
          <Button
            size="sm"
            variant={createOpen ? 'secondary' : 'primary'}
            onClick={() => setCreateOpen((v) => !v)}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {createOpen ? 'Close form' : 'Add milestone'}
          </Button>
        ) : null}
      </div>

      {canMilestones && createOpen ? (
        <form onSubmit={handleSubmitCreate} className="border border-line bg-surface rounded-lg p-5 space-y-3.5">
          <h3 className="text-sm font-semibold text-ink">Create milestone</h3>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <input
              required
              minLength={3}
              maxLength={120}
              value={msTitle}
              onChange={(e) => setMsTitle(e.target.value)}
              placeholder="Milestone title (e.g., Alpha release)"
              aria-label="Milestone title"
              className="sm:col-span-8 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <input
              type="date"
              value={msDueDate}
              onChange={(e) => setMsDueDate(e.target.value)}
              aria-label="Milestone target date (optional)"
              className="sm:col-span-4 h-10 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <textarea
            rows={2}
            value={msDesc}
            onChange={(e) => setMsDesc(e.target.value)}
            placeholder="Scope and criteria for this milestone..."
            aria-label="Milestone description"
            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busyAction === 'create-ms'}>
              {busyAction === 'create-ms' ? 'Creating...' : 'Add milestone'}
            </Button>
          </div>
        </form>
      ) : null}

      {project.milestones.length === 0 ? (
        <EmptyState
          title="No milestones defined yet"
          description={
            canMilestones
              ? 'Add an initial milestone so contributors can see the project’s upcoming phases and target outcomes.'
              : 'Maintainers have not published roadmap milestones yet. Review project goals in Overview or join Discussions.'
          }
          action={
            canMilestones ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                Add first milestone
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => onSelectTab('overview')}>
                View project goals
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-10">
          {grouped.map((group) => (
            <section key={group.key}>
              <h3 className="text-sm font-semibold text-ink">
                {group.label}
                <span className="ml-2 font-mono text-xs font-normal text-ink-muted tabular-nums">
                  {group.items.length}
                </span>
              </h3>
              <div className="mt-3 border-t border-line divide-y divide-line">
                {group.items.map(renderMilestone)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
