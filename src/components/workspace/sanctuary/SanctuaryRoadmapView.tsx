import { type FormEvent, useMemo, useState } from 'react';
import { ArrowRight, Plus, Trash2, X } from 'lucide-react';
import type { MilestoneStatus, ProjectDetail, ProjectMilestone } from '../../../types/domain';
import type { SanctuarySelection } from '../../../lib/projectSanctuary';
import { formatShortDate } from '../../../lib/format';
import { formatMilestoneStatusLabel, formatTaskStatusLabel } from '../workspaceTypes';
import { Button } from '../../ui/Button';

interface SanctuaryRoadmapViewProps {
  project: ProjectDetail;
  canMilestones: boolean;
  busyAction: string | null;
  selectedMilestone: ProjectMilestone | null;
  onSelect: (next: SanctuarySelection) => void;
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
}

const MS_STAGES: Array<{ status: MilestoneStatus; label: string }> = [
  { status: 'planned', label: 'Planned' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'completed', label: 'Completed' },
];

export function SanctuaryRoadmapView({
  project,
  canMilestones,
  busyAction,
  selectedMilestone,
  onSelect,
  onCreateMilestone,
  onUpdateMilestone,
  onDeleteMilestone,
}: SanctuaryRoadmapViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDue, setNewDue] = useState('');
  const [editingFields, setEditingFields] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editDue, setEditDue] = useState('');

  const orderedMilestones = useMemo(() => {
    return [...project.milestones].sort((a, b) => {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return a.title.localeCompare(b.title);
    });
  }, [project.milestones]);

  const completedCount = orderedMilestones.filter((m) => m.status === 'completed').length;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const ok = await onCreateMilestone({
      title: newTitle.trim(),
      description: newDesc.trim(),
      dueDate: newDue || null,
    });
    if (ok) {
      setNewTitle('');
      setNewDesc('');
      setNewDue('');
      setCreateOpen(false);
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20" data-testid="sanctuary-roadmap-view">
      {/* TOP-RIGHT QUIET TIMELINE SUMMARY & ACTION */}
      <div className="pointer-events-auto fixed top-[64px] right-5 sm:right-8 flex items-center gap-4 text-xs">
        <span className="font-mono text-ink-secondary tabular-nums">
          {completedCount}/{orderedMilestones.length} milestones reached
        </span>
        {canMilestones ? (
          <button
            type="button"
            onClick={() => {
              onSelect({ zone: 'roadmap', entityType: 'none', entityId: null });
              setCreateOpen((v) => !v);
            }}
            className="h-8 px-3 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add milestone</span>
          </button>
        ) : null}
      </div>

      {/* INLINE CREATE MILESTONE ANCHORED ABOVE TIMELINE */}
      {createOpen ? (
        <form
          onSubmit={handleCreate}
          className="pointer-events-auto fixed right-5 sm:right-8 top-[106px] w-[min(380px,calc(100vw-40px))] p-4 border border-line-strong/70 space-y-3"
          style={{ backgroundColor: 'rgba(10, 6, 17, 0.95)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-ink">New milestone on timeline</h2>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              aria-label="Close milestone form"
              className="text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            required
            minLength={3}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Milestone title"
            className="w-full h-9 px-2.5 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
          <textarea
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Deliverables and goal"
            rows={2}
            className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none focus:outline-none focus:border-accent"
          />
          <input
            type="date"
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
            className="w-full h-9 px-2.5 text-xs bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'create-ms'}>
              Place milestone
            </Button>
            <button type="button" onClick={() => setCreateOpen(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {/* SELECTED MILESTONE CONTEXTUAL SHELF (expands above the timeline node it belongs to) */}
      {selectedMilestone ? (() => {
        const linkedTasks = project.tasks.filter((t) => t.milestoneId === selectedMilestone.id);
        const doneCount = linkedTasks.filter((t) => t.status === 'completed').length;
        const pct = linkedTasks.length > 0 ? Math.round((doneCount / linkedTasks.length) * 100) : 0;

        return (
          <section
            aria-label="Selected milestone detail"
            data-testid="sanctuary-inspector"
            className="pointer-events-auto fixed left-4 sm:left-1/2 sm:-translate-x-1/2 right-4 sm:right-auto bottom-[228px] w-auto sm:w-[min(780px,88vw)] max-h-[calc(100vh-318px)] border border-line-strong/60 text-ink overflow-y-auto"
            style={{ backgroundColor: 'rgba(10, 6, 17, 0.94)' }}
          >
            <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-line">
              {/* Left 7 cols: milestone identity + stage controls */}
              <div className="md:col-span-7 p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  {editingFields ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await onUpdateMilestone(selectedMilestone.id, {
                          title: editTitle.trim(),
                          description: editDesc.trim(),
                          dueDate: editDue || null,
                        });
                        if (ok) setEditingFields(false);
                      }}
                      className="w-full space-y-2.5"
                    >
                      <input
                        required
                        minLength={3}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full h-9 px-2.5 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                      />
                      <textarea
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        rows={2}
                        className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none focus:outline-none focus:border-accent"
                      />
                      <input
                        type="date"
                        value={editDue}
                        onChange={(e) => setEditDue(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs bg-canvas border border-line text-ink"
                      />
                      <div className="flex items-center gap-2">
                        <Button type="submit" size="sm" variant="primary">Save</Button>
                        <button type="button" onClick={() => setEditingFields(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div>
                      <p className="font-mono text-[11px] text-ink-muted">
                        <span className="text-accent">{formatMilestoneStatusLabel(selectedMilestone.status)}</span>
                        {selectedMilestone.dueDate ? ` · Target ${formatShortDate(selectedMilestone.dueDate)}` : ''}
                        {linkedTasks.length > 0 ? ` · ${pct}% tasks done` : ''}
                      </p>
                      <h2 className="mt-1 font-display text-xl font-semibold text-ink">
                        {selectedMilestone.title}
                      </h2>
                      {selectedMilestone.description ? (
                        <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                          {selectedMilestone.description}
                        </p>
                      ) : null}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFields(false);
                      onSelect({ zone: 'roadmap', entityType: 'none', entityId: null });
                    }}
                    aria-label="Close milestone detail"
                    className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {MS_STAGES.map((st) => {
                    const active = selectedMilestone.status === st.status;
                    return (
                      <button
                        key={st.status}
                        type="button"
                        disabled={!canMilestones || busyAction === `ms-${selectedMilestone.id}`}
                        onClick={() => onUpdateMilestone(selectedMilestone.id, { status: st.status })}
                        className={`h-8 px-3 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'border-accent bg-accent/20 text-ink'
                            : canMilestones
                              ? 'border-line text-ink-secondary hover:text-ink cursor-pointer'
                              : 'border-line/50 text-ink-muted opacity-65 cursor-not-allowed'
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}

                  {canMilestones && !editingFields ? (
                    <div className="ml-auto flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTitle(selectedMilestone.title);
                          setEditDesc(selectedMilestone.description);
                          setEditDue(selectedMilestone.dueDate ?? '');
                          setEditingFields(true);
                        }}
                        className="text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteMilestone(selectedMilestone.id);
                          onSelect({ zone: 'roadmap', entityType: 'none', entityId: null });
                        }}
                        className="inline-flex items-center gap-1 text-danger hover:opacity-80 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Right 5 cols: real dependent tasks jumping straight to Tasks sequence */}
              <div className="md:col-span-5 p-5 space-y-2.5">
                <p className="text-xs font-medium text-ink-muted">
                  Connected tasks ({linkedTasks.length})
                </p>
                {linkedTasks.length === 0 ? (
                  <p className="text-xs text-ink-muted/80">No tasks linked to this milestone yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {linkedTasks.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: t.id })}
                          className="w-full text-left group flex items-start justify-between gap-2 py-1.5 border-b border-line/60 cursor-pointer"
                        >
                          <span className="text-xs font-medium text-ink group-hover:text-accent transition-colors leading-snug">
                            {t.title}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-ink-muted shrink-0">
                            {formatTaskStatusLabel(t.status)}
                            <ArrowRight className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        );
      })() : null}

      {/* LOWER HORIZON — Chronological Spatial Timeline Spine directly under 3D Milestone Arches */}
      <section
        aria-label="Project milestone timeline"
        className="pointer-events-auto fixed left-0 right-0 bottom-[52px] border-t border-line/70 px-5 sm:px-10 py-5"
        style={{ background: 'linear-gradient(to top, rgba(7,5,12,0.96) 0%, rgba(9,6,15,0.88) 100%)' }}
      >
        {orderedMilestones.length === 0 ? (
          <p className="text-center text-xs text-ink-muted py-4">
            No milestones scheduled yet. {canMilestones ? 'Use Add milestone to begin the timeline.' : ''}
          </p>
        ) : (
          <div className="relative max-w-[1360px] mx-auto overflow-x-auto no-scrollbar pb-1 flex justify-center">
            <div
              className={`relative min-w-max flex items-start pt-3 px-2 ${
                orderedMilestones.length <= 3 ? 'justify-center gap-14 sm:gap-24' : 'justify-between gap-8 w-full'
              }`}
            >
              {/* Continuous horizontal timeline rail */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-4 right-4 top-[19px] h-[1px] bg-line-strong/70"
              />
              {orderedMilestones.map((ms, idx) => {
                const linked = project.tasks.filter((t) => t.milestoneId === ms.id);
                const done = linked.filter((t) => t.status === 'completed').length;
                const isSelected = selectedMilestone?.id === ms.id;
                const progress = linked.length > 0 ? Math.round((done / linked.length) * 100) : ms.status === 'completed' ? 100 : 0;

                return (
                  <button
                    key={ms.id}
                    type="button"
                    onClick={() => {
                      setEditingFields(false);
                      onSelect({ zone: 'roadmap', entityType: 'milestone', entityId: ms.id });
                    }}
                    className="relative group flex flex-col items-start text-left w-[240px] shrink-0 cursor-pointer"
                  >
                    {/* Node diamond on spine */}
                    <span
                      aria-hidden="true"
                      className={`mb-3 w-3 h-3 rotate-45 border transition-transform ${
                        isSelected
                          ? 'scale-125 bg-accent border-accent'
                          : ms.status === 'completed'
                            ? 'bg-ink border-ink'
                            : ms.status === 'in_progress'
                              ? 'bg-accent/70 border-accent'
                              : 'bg-canvas border-line-strong group-hover:border-accent'
                      }`}
                    />
                    <div className="w-full space-y-1">
                      <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-ink-muted tabular-nums">
                        <span>0{idx + 1} · {formatMilestoneStatusLabel(ms.status)}</span>
                        <span>{ms.dueDate ? formatShortDate(ms.dueDate) : 'TBD'}</span>
                      </div>
                      <p
                        className={`text-sm font-semibold leading-snug transition-colors ${
                          isSelected ? 'text-accent' : 'text-ink group-hover:text-accent'
                        }`}
                      >
                        {ms.title}
                      </p>
                      <div className="pt-1 flex items-center gap-2">
                        <div className="flex-1 h-[2px] bg-line/70 overflow-hidden">
                          <div className="h-full bg-accent transition-all duration-300" style={{ width: `${progress}%` }} />
                        </div>
                        <span className="font-mono text-[10.5px] text-ink-muted tabular-nums shrink-0">
                          {linked.length > 0 ? `${done}/${linked.length}` : ms.status === 'completed' ? 'Done' : 'Open'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
