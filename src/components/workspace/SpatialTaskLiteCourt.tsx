import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ProjectMilestone, ProjectTask } from '../../types/domain';
import {
  TASK_REGION_ORDER,
  computeTaskCourtLayout,
  getInitialsFromName,
  getRelatedTaskIds,
  matchesTaskCourtFilter,
  type TaskCourtFilter,
  type TaskDependencyEdgeInput,
  type TaskRegionId,
} from '../../lib/spatialTaskCourt';
import { formatShortDate } from '../../lib/format';
import { formatPriorityLabel } from './workspaceTypes';

export interface SpatialTaskLiteCourtProps {
  tasks: ProjectTask[];
  milestones: ProjectMilestone[];
  dependencies: TaskDependencyEdgeInput[];
  selectedTaskId: string | null;
  focusedRegion: TaskRegionId | null;
  filter: TaskCourtFilter;
  onSelectTask: (taskId: string) => void;
  onFocusRegion: (region: TaskRegionId | null) => void;
  onClearFilters?: () => void;
}

interface SvgEdge {
  id: string;
  d: string;
  resolved: boolean;
  highlighted: boolean;
  dimmed: boolean;
}

const REGION_RULE: Record<TaskRegionId, string> = {
  open: 'border-[#6f6b82]/50',
  in_progress: 'border-[#8b5cf6]/80',
  in_review: 'border-[#d6cfe4]/75',
  completed: 'border-[#94a3b8]/45',
};

export function SpatialTaskLiteCourt({
  tasks,
  milestones,
  dependencies,
  selectedTaskId,
  focusedRegion,
  filter,
  onSelectTask,
  onFocusRegion,
  onClearFilters,
}: SpatialTaskLiteCourtProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [edges, setEdges] = useState<SvgEdge[]>([]);
  const [svgSize, setSvgSize] = useState({ w: 0, h: 0 });

  const layout = useMemo(
    () =>
      computeTaskCourtLayout(
        tasks.map((t) => ({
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
        dependencies,
        milestones.map((m) => ({
          id: m.id,
          title: m.title,
          status: m.status,
          dueDate: m.dueDate,
        })),
        { x: 0, y: 0, z: 0 },
      ),
    [tasks, dependencies, milestones],
  );

  const selectedNode = selectedTaskId ? layout.nodesById[selectedTaskId] ?? null : null;
  const relatedIds = useMemo(
    () => getRelatedTaskIds(selectedNode, layout.nodes),
    [selectedNode, layout.nodes],
  );
  const matchedTotal = useMemo(
    () => layout.nodes.filter((n) => matchesTaskCourtFilter(n, filter)).length,
    [layout.nodes, filter],
  );

  const recalcEdges = useMemo(
    () => () => {
      const root = containerRef.current;
      if (!root) return;
      const rootRect = root.getBoundingClientRect();
      setSvgSize({ w: rootRect.width, h: rootRect.height });
      const dense = layout.dependencyLinks.length > 20;
      const next: SvgEdge[] = [];
      for (const link of layout.dependencyLinks) {
        const fromEl = nodeRefs.current[link.dependsOnTaskId];
        const toEl = nodeRefs.current[link.taskId];
        if (!fromEl || !toEl) continue;
        const f = fromEl.getBoundingClientRect();
        const t = toEl.getBoundingClientRect();
        const x1 = f.left - rootRect.left + f.width;
        const y1 = f.top - rootRect.top + f.height / 2;
        const x2 = t.left - rootRect.left;
        const y2 = t.top - rootRect.top + t.height / 2;
        const dx = Math.max(28, Math.abs(x2 - x1) * 0.45);
        const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        const touchesSelection =
          Boolean(selectedTaskId) &&
          (link.taskId === selectedTaskId || link.dependsOnTaskId === selectedTaskId);
        next.push({
          id: link.id,
          d,
          resolved: link.resolved,
          highlighted: touchesSelection,
          dimmed: (Boolean(selectedTaskId) && !touchesSelection) || (dense && !selectedTaskId),
        });
      }
      setEdges(next);
    },
    [layout.dependencyLinks, selectedTaskId],
  );

  useLayoutEffect(() => {
    recalcEdges();
  }, [recalcEdges, focusedRegion, filter]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => recalcEdges());
    ro.observe(root);
    window.addEventListener('resize', recalcEdges);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', recalcEdges);
    };
  }, [recalcEdges]);

  return (
    <div
      ref={containerRef}
      data-testid="spatial-task-lite-court"
      className="pointer-events-auto relative mx-auto w-full max-w-[1260px] px-4 sm:px-8 pt-4 pb-8"
    >
      {svgSize.w > 0 && svgSize.h > 0 && edges.length > 0 ? (
        <svg
          aria-hidden="true"
          width={svgSize.w}
          height={svgSize.h}
          className="pointer-events-none absolute inset-0 z-0 overflow-visible"
        >
          <defs>
            <marker
              id="dw-dep-arrow-active"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" fill="#a78bfa" />
            </marker>
            <marker
              id="dw-dep-arrow-done"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" fill="#94a3b8" />
            </marker>
          </defs>
          {edges.map((edge) => (
            <path
              key={edge.id}
              d={edge.d}
              fill="none"
              stroke={edge.resolved ? '#94a3b8' : '#a78bfa'}
              strokeWidth={edge.highlighted ? 1.8 : 1.1}
              strokeDasharray={edge.resolved ? '4 4' : undefined}
              strokeOpacity={edge.dimmed ? 0.14 : edge.highlighted ? 0.9 : 0.36}
              markerEnd={edge.resolved ? 'url(#dw-dep-arrow-done)' : 'url(#dw-dep-arrow-active)'}
            />
          ))}
        </svg>
      ) : null}

      {tasks.length > 0 && matchedTotal === 0 ? (
        <div className="mb-6 py-3 border-b border-line/60 flex items-center justify-between gap-4 text-xs">
          <span className="text-ink-muted">No tasks match the current filter.</span>
          {onClearFilters ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="text-accent hover:text-ink cursor-pointer"
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {TASK_REGION_ORDER.map((regionId) => {
          const region = layout.regions.find((r) => r.id === regionId);
          if (!region) return null;
          const regionNodes = layout.nodes.filter((n) => n.region === regionId);
          const isFocused = focusedRegion === regionId;
          const regionDimmed = focusedRegion !== null && !isFocused;

          return (
            <section
              key={regionId}
              aria-label={`${region.label} region`}
              className={`border-t pt-3 pb-4 transition-opacity ${
                isFocused ? 'border-accent' : REGION_RULE[regionId]
              } ${regionDimmed ? 'opacity-35' : 'opacity-100'}`}
            >
              <button
                type="button"
                onClick={() => onFocusRegion(isFocused ? null : regionId)}
                aria-pressed={isFocused}
                className="w-full min-h-[36px] flex items-baseline justify-between gap-2 pb-2.5 border-b border-line/50 text-left cursor-pointer group"
              >
                <span className="font-display text-[13px] font-semibold text-ink group-hover:text-accent transition-colors">
                  {region.label}
                </span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {regionNodes.length}
                </span>
              </button>

              {regionNodes.length === 0 ? (
                <p className="py-5 text-xs text-ink-muted/75">Empty</p>
              ) : (
                <div className="divide-y divide-line/45">
                  {regionNodes.map((node) => {
                    const matched = matchesTaskCourtFilter(node, filter);
                    const isSelected = selectedTaskId === node.id;
                    const isRelated = selectedTaskId ? relatedIds.has(node.id) : true;
                    const dimmed = !matched || (Boolean(selectedTaskId) && !isRelated);
                    const initials = getInitialsFromName(node.assignedUserName);

                    return (
                      <button
                        key={node.id}
                        ref={(el) => {
                          nodeRefs.current[node.id] = el;
                        }}
                        type="button"
                        onClick={() => onSelectTask(node.id)}
                        aria-pressed={isSelected}
                        className={`w-full min-h-[48px] text-left py-3 px-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                          isSelected ? 'bg-[#1a112c]/90' : 'hover:bg-[#140e21]/75'
                        } ${dimmed ? 'opacity-30' : 'opacity-100'}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`text-[13px] font-medium leading-snug line-clamp-2 ${
                              node.status === 'completed' ? 'text-ink-secondary' : 'text-ink'
                            }`}
                          >
                            {node.title}
                          </span>
                          {initials ? (
                            <span
                              title={node.assignedUserName ?? undefined}
                              className="shrink-0 font-mono text-[10px] text-ink-muted pt-0.5"
                            >
                              {initials}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-ink-muted">
                          <span className={node.priority === 'high' && node.status !== 'completed' ? 'text-accent' : undefined}>
                            {formatPriorityLabel(node.priority)}
                          </span>
                          {node.blocked ? (
                            <span className="text-[#e5869b]">
                              Blocked · {node.incompleteBlockerCount}
                            </span>
                          ) : null}
                          {node.milestoneDueDate ? (
                            <span>Due {formatShortDate(node.milestoneDueDate)}</span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
