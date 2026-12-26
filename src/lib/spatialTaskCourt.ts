import type { TaskPriority, TaskStatus } from '../types/domain';
import type { Vec3, WorldCameraPose } from './spatialWorld';

export type TaskRegionId = TaskStatus; // 'open' | 'in_progress' | 'in_review' | 'completed'

export interface TaskDependencyEdgeInput {
  id: string;
  taskId: string;
  dependsOnTaskId: string;
}

export interface TaskCourtTaskInput {
  id: string;
  title: string;
  description?: string;
  status: string;
  priority: string;
  difficulty?: string;
  assignedUserId?: string | null;
  assignedUserName?: string | null;
  assignedUsername?: string | null;
  milestoneId: string | null;
  labels?: string[];
  updatedAt?: string;
}

export interface TaskCourtMilestoneInput {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
}

export interface TaskRegionSpec {
  id: TaskRegionId;
  label: string;
  shortLabel: string;
  hotkey: string;
  description: string;
  center: Vec3; // local to projects district origin
  width: number;
  depth: number;
  elevation: number; // deck surface height above y=0
  rotationY: number;
}

export interface TaskCourtNode {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  difficulty: string;
  assignedUserId: string | null;
  assignedUserName: string | null;
  assignedUsername: string | null;
  milestoneId: string | null;
  milestoneTitle: string | null;
  milestoneDueDate: string | null;
  labels: string[];
  region: TaskRegionId;
  position: Vec3; // deck-seated local coordinate (y = terrace top surface)
  rotationY: number;
  spineHeight: number; // priority-driven vertical height
  tiltX: number; // status-driven architectural lean (0 = sealed flat in completed)
  blocked: boolean;
  incompleteBlockerCount: number;
  blockerIds: string[];
  dependentIds: string[];
  slotIndex: number;
  scale: number;
}

export interface TaskCourtDependencyLink {
  id: string;
  taskId: string; // dependent
  dependsOnTaskId: string; // blocker
  from: Vec3; // blocker exit port (local)
  to: Vec3; // dependent entry port (local)
  resolved: boolean; // true when blocker task status === 'completed'
}

export interface TaskCourtRegionLayout extends TaskRegionSpec {
  count: number;
  effectiveDepth: number;
  anchorLocal: Vec3;
  anchorWorld: Vec3;
}

export interface TaskCourtLayout {
  regions: TaskCourtRegionLayout[];
  nodes: TaskCourtNode[];
  nodesById: Record<string, TaskCourtNode>;
  dependencyLinks: TaskCourtDependencyLink[];
  counts: Record<TaskRegionId, number>;
  blockedCount: number;
  total: number;
  completed: number;
  completionRatio: number;
}

export interface TaskCourtFilter {
  query: string;
  priority: 'all' | TaskPriority;
  onlyBlocked: boolean;
  onlyMine: boolean;
  currentUserId: string | null;
}

export const EMPTY_TASK_FILTER: TaskCourtFilter = {
  query: '',
  priority: 'all',
  onlyBlocked: false,
  onlyMine: false,
  currentUserId: null,
};

/**
 * 4-region sweeping architectural Task Court in the East Wing of the Projects Sanctuary.
 * Positioned at local +X (world x: -24.8..-12.6, z: +2.5..+9.5) with generous clearance
 * from every neighboring district in Draftwork's single persistent world.
 */
export const TASK_REGION_SPECS: ReadonlyArray<TaskRegionSpec> = [
  {
    id: 'open',
    label: 'Backlog',
    shortLabel: 'Backlog',
    hotkey: 'B',
    description: 'Scoped tasks awaiting execution',
    center: { x: 6.0, y: 0, z: 2.15 },
    width: 2.16,
    depth: 4.15,
    elevation: 0.1,
    rotationY: 0.16,
  },
  {
    id: 'in_progress',
    label: 'In Progress',
    shortLabel: 'Active',
    hotkey: 'I',
    description: 'Active work currently being built',
    center: { x: 8.85, y: 0, z: 1.05 },
    width: 2.24,
    depth: 4.35,
    elevation: 0.22,
    rotationY: 0.05,
  },
  {
    id: 'in_review',
    label: 'In Review',
    shortLabel: 'Review',
    hotkey: 'R',
    description: 'Ready for critique and verification',
    center: { x: 11.75, y: 0, z: 0.9 },
    width: 2.24,
    depth: 4.25,
    elevation: 0.34,
    rotationY: -0.05,
  },
  {
    id: 'completed',
    label: 'Completed',
    shortLabel: 'Done',
    hotkey: 'C',
    description: 'Confirmed and archived outcomes',
    center: { x: 14.6, y: 0, z: 1.95 },
    width: 2.16,
    depth: 4.15,
    elevation: 0.08,
    rotationY: -0.16,
  },
];

export const TASK_REGION_ORDER: ReadonlyArray<TaskRegionId> = [
  'open',
  'in_progress',
  'in_review',
  'completed',
];

export function getTaskRegionSpec(id: TaskRegionId): TaskRegionSpec {
  return TASK_REGION_SPECS.find((r) => r.id === id) ?? TASK_REGION_SPECS[0];
}

export function getPrioritySpineHeight(priority: TaskPriority): number {
  switch (priority) {
    case 'high':
      return 0.96;
    case 'medium':
      return 0.64;
    case 'low':
    default:
      return 0.38;
  }
}

export function getPrioritySortWeight(priority: TaskPriority): number {
  switch (priority) {
    case 'high':
      return 0;
    case 'medium':
      return 1;
    case 'low':
    default:
      return 2;
  }
}

export function getStatusLeanAngle(status: TaskStatus): number {
  switch (status) {
    case 'completed':
      return 0; // settled flat in the archive basin
    case 'in_review':
      return -0.12; // upright scrutiny stance
    case 'in_progress':
      return -0.22; // engaged forward pitch
    case 'open':
    default:
      return -0.32; // resting drafting easel pitch
  }
}

function normalizeStatus(raw: string): TaskStatus {
  if (raw === 'in_progress' || raw === 'in_review' || raw === 'completed') return raw;
  return 'open';
}

function normalizePriority(raw: string): TaskPriority {
  if (raw === 'high' || raw === 'low') return raw;
  return 'medium';
}

export function getRegionScaleAndGrid(totalInRegion: number): { cols: number; scale: number; rowSpacing: number; colSpacing: number } {
  if (totalInRegion <= 3) return { cols: 1, scale: 1.0, rowSpacing: 1.52, colSpacing: 1.38 };
  if (totalInRegion <= 6) return { cols: 2, scale: 0.94, rowSpacing: 1.42, colSpacing: 1.32 };
  if (totalInRegion <= 15) return { cols: 3, scale: 0.80, rowSpacing: 1.18, colSpacing: 1.08 };
  if (totalInRegion <= 36) return { cols: 4, scale: 0.68, rowSpacing: 0.96, colSpacing: 0.88 };
  return { cols: 5, scale: 0.58, rowSpacing: 0.82, colSpacing: 0.72 };
}

export function getEffectiveRegionDepth(spec: TaskRegionSpec, totalInRegion: number): number {
  const { cols, rowSpacing } = getRegionScaleAndGrid(totalInRegion);
  const rows = Math.max(1, Math.ceil(totalInRegion / cols));
  const needed = (rows - 1) * rowSpacing + 1.9;
  return Math.max(spec.depth, Math.min(18, needed));
}

/**
 * Deterministic spatial arrangement inside a single terrace deck.
 * Expands depth smoothly for large backlogs so up to 100+ artifacts remain
 * cleanly spaced, non-overlapping, and seated on their terrace slab.
 */
function placeInRegion(
  spec: TaskRegionSpec,
  slotIndex: number,
  totalInRegion: number,
  effectiveDepth: number,
): { position: Vec3; scale: number } {
  const { cols, scale, rowSpacing, colSpacing } = getRegionScaleAndGrid(totalInRegion);
  const rows = Math.max(1, Math.ceil(totalInRegion / cols));
  const row = Math.floor(slotIndex / cols);
  const col = slotIndex % cols;
  const colsInThisRow = row === rows - 1 ? totalInRegion - row * cols : cols;

  const usableW = Math.max(1.2, spec.width - 0.55);
  const usableD = Math.max(1.6, effectiveDepth - 1.35);

  const rowWidth = Math.min(usableW, Math.max(0, colsInThisRow - 1) * colSpacing);
  const gridDepth = Math.min(usableD, Math.max(0, rows - 1) * rowSpacing);

  const localX = colsInThisRow <= 1 ? 0 : (col / (colsInThisRow - 1) - 0.5) * rowWidth;
  // Grow slightly backward (-Z) so the front edge of all 4 terraces stays aligned
  const frontZ = spec.depth * 0.5 - 0.95;
  const localZ = rows <= 1 ? 0 : frontZ - (row / (rows - 1)) * gridDepth;
  // Subtle stepped amphitheater rise for back rows in dense regions
  const rowLift = rows > 2 ? (row / (rows - 1)) * Math.min(0.9, (rows - 2) * 0.14) : 0;

  const cos = Math.cos(spec.rotationY);
  const sin = Math.sin(spec.rotationY);
  const rx = localX * cos + localZ * sin;
  const rz = -localX * sin + localZ * cos;

  return {
    position: {
      x: spec.center.x + rx,
      y: spec.elevation + rowLift,
      z: spec.center.z + rz,
    },
    scale,
  };
}

export function computeTaskCourtLayout(
  tasks: ReadonlyArray<TaskCourtTaskInput>,
  dependencies: ReadonlyArray<TaskDependencyEdgeInput>,
  milestones: ReadonlyArray<TaskCourtMilestoneInput>,
  projectsOrigin: Vec3,
): TaskCourtLayout {
  const milestoneMap = new Map<string, TaskCourtMilestoneInput>();
  for (const ms of milestones) {
    milestoneMap.set(ms.id, ms);
  }

  // Group real tasks into their 4 status regions, sorted by priority then stable ID/title
  type NormalizedTaskInput = Omit<TaskCourtTaskInput, 'status' | 'priority'> & {
    status: TaskStatus;
    priority: TaskPriority;
  };
  const buckets: Record<TaskRegionId, NormalizedTaskInput[]> = {
    open: [],
    in_progress: [],
    in_review: [],
    completed: [],
  };
  const taskStatusMap = new Map<string, TaskStatus>();
  const taskIdSet = new Set<string>();

  for (const task of tasks) {
    const status = normalizeStatus(task.status);
    taskStatusMap.set(task.id, status);
    taskIdSet.add(task.id);
    buckets[status].push({ ...task, status, priority: normalizePriority(task.priority) });
  }

  for (const rId of TASK_REGION_ORDER) {
    buckets[rId].sort(
      (a, b) =>
        getPrioritySortWeight(a.priority) - getPrioritySortWeight(b.priority) ||
        a.title.localeCompare(b.title),
    );
  }

  // Map real dependencies strictly between tasks that exist in this project
  const blockerIdsByTask = new Map<string, string[]>();
  const dependentIdsByTask = new Map<string, string[]>();
  const validEdges: TaskDependencyEdgeInput[] = [];

  for (const edge of dependencies) {
    if (!taskIdSet.has(edge.taskId) || !taskIdSet.has(edge.dependsOnTaskId)) continue;
    if (edge.taskId === edge.dependsOnTaskId) continue;
    validEdges.push(edge);
    const blockers = blockerIdsByTask.get(edge.taskId) ?? [];
    if (!blockers.includes(edge.dependsOnTaskId)) blockers.push(edge.dependsOnTaskId);
    blockerIdsByTask.set(edge.taskId, blockers);

    const dependents = dependentIdsByTask.get(edge.dependsOnTaskId) ?? [];
    if (!dependents.includes(edge.taskId)) dependents.push(edge.taskId);
    dependentIdsByTask.set(edge.dependsOnTaskId, dependents);
  }

  const nodes: TaskCourtNode[] = [];
  const nodesById: Record<string, TaskCourtNode> = {};
  let blockedCount = 0;

  for (const rId of TASK_REGION_ORDER) {
    const spec = getTaskRegionSpec(rId);
    const list = buckets[rId];
    const effectiveDepth = getEffectiveRegionDepth(spec, list.length);
    list.forEach((task, idx) => {
      const { position: pos, scale } = placeInRegion(spec, idx, list.length, effectiveDepth);
      const blockerIds = blockerIdsByTask.get(task.id) ?? [];
      const dependentIds = dependentIdsByTask.get(task.id) ?? [];
      const incompleteBlockerCount = blockerIds.filter((bId) => taskStatusMap.get(bId) !== 'completed').length;
      const blocked = incompleteBlockerCount > 0 && task.status !== 'completed';
      if (blocked) blockedCount += 1;
      const ms = task.milestoneId ? milestoneMap.get(task.milestoneId) : undefined;
      const spineHeight = getPrioritySpineHeight(task.priority);

      const node: TaskCourtNode = {
        id: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        difficulty: task.difficulty ?? 'intermediate',
        assignedUserId: task.assignedUserId ?? null,
        assignedUserName: task.assignedUserName ?? null,
        assignedUsername: task.assignedUsername ?? null,
        milestoneId: task.milestoneId ?? null,
        milestoneTitle: ms?.title ?? null,
        milestoneDueDate: ms?.dueDate ?? null,
        labels: task.labels ?? [],
        region: rId,
        position: pos,
        rotationY: spec.rotationY,
        spineHeight,
        tiltX: getStatusLeanAngle(task.status),
        blocked,
        incompleteBlockerCount,
        blockerIds,
        dependentIds,
        slotIndex: idx,
        scale,
      };
      nodes.push(node);
      nodesById[node.id] = node;
    });
  }

  const dependencyLinks: TaskCourtDependencyLink[] = [];
  for (const edge of validEdges) {
    const blockerNode = nodesById[edge.dependsOnTaskId];
    const dependentNode = nodesById[edge.taskId];
    if (!blockerNode || !dependentNode) continue;
    const resolved = blockerNode.status === 'completed';
    dependencyLinks.push({
      id: edge.id,
      taskId: edge.taskId,
      dependsOnTaskId: edge.dependsOnTaskId,
      from: {
        x: blockerNode.position.x,
        y: blockerNode.position.y + blockerNode.spineHeight + 0.34,
        z: blockerNode.position.z,
      },
      to: {
        x: dependentNode.position.x,
        y: dependentNode.position.y + dependentNode.spineHeight + 0.34,
        z: dependentNode.position.z,
      },
      resolved,
    });
  }

  const counts: Record<TaskRegionId, number> = {
    open: buckets.open.length,
    in_progress: buckets.in_progress.length,
    in_review: buckets.in_review.length,
    completed: buckets.completed.length,
  };

  const regions: TaskCourtRegionLayout[] = TASK_REGION_SPECS.map((spec) => {
    const count = counts[spec.id];
    const effectiveDepth = getEffectiveRegionDepth(spec, count);
    const depthDelta = effectiveDepth - spec.depth;
    const anchorLocal: Vec3 = {
      x: spec.center.x,
      y: spec.elevation + 1.85 + (depthDelta > 2 ? 0.55 : 0),
      z: spec.center.z - spec.depth * 0.42 - depthDelta * 0.35,
    };
    return {
      ...spec,
      count,
      effectiveDepth,
      anchorLocal,
      anchorWorld: {
        x: projectsOrigin.x + anchorLocal.x,
        y: projectsOrigin.y + anchorLocal.y,
        z: projectsOrigin.z + anchorLocal.z,
      },
    };
  });

  const total = tasks.length;
  const completed = counts.completed;

  return {
    regions,
    nodes,
    nodesById,
    dependencyLinks,
    counts,
    blockedCount,
    total,
    completed,
    completionRatio: total > 0 ? completed / total : 0,
  };
}

export function matchesTaskCourtFilter(node: TaskCourtNode, filter: TaskCourtFilter): boolean {
  if (filter.priority !== 'all' && node.priority !== filter.priority) return false;
  if (filter.onlyBlocked && !node.blocked) return false;
  if (filter.onlyMine && (!filter.currentUserId || node.assignedUserId !== filter.currentUserId)) return false;
  const q = filter.query.trim().toLowerCase();
  if (!q) return true;
  return (
    node.title.toLowerCase().includes(q) ||
    node.status.replace('_', ' ').toLowerCase().includes(q) ||
    node.priority.toLowerCase().includes(q) ||
    (node.assignedUserName?.toLowerCase().includes(q) ?? false) ||
    (node.assignedUsername?.toLowerCase().includes(q) ?? false) ||
    (node.milestoneTitle?.toLowerCase().includes(q) ?? false) ||
    node.labels.some((l) => l.toLowerCase().includes(q))
  );
}

export function getRelatedTaskIds(node: TaskCourtNode | null, allNodes: ReadonlyArray<TaskCourtNode>): Set<string> {
  const related = new Set<string>();
  if (!node) return related;
  related.add(node.id);
  for (const bId of node.blockerIds) related.add(bId);
  for (const dId of node.dependentIds) related.add(dId);
  if (node.milestoneId) {
    for (const other of allNodes) {
      if (other.milestoneId === node.milestoneId) related.add(other.id);
    }
  }
  return related;
}

/**
 * Panoramic Task Court establishing camera pose — shows all 4 terraced status regions
 * and dependency conduits cleanly in the center of the viewport with zero right-drawer offset.
 */
export function getTaskCourtOverviewCameraPose(
  projectsOrigin: Vec3,
  options: { isMobile?: boolean; focusedRegion?: TaskRegionId | null } = {},
): WorldCameraPose {
  const toWorld = (lx: number, ly: number, lz: number): Vec3 => ({
    x: projectsOrigin.x + lx,
    y: projectsOrigin.y + ly,
    z: projectsOrigin.z + lz,
  });

  if (options.focusedRegion) {
    const spec = getTaskRegionSpec(options.focusedRegion);
    const mobile = Boolean(options.isMobile);
    const dist = mobile ? 7.4 : 6.4;
    const height = mobile ? 3.55 : 2.95;
    const sin = Math.sin(spec.rotationY);
    const cos = Math.cos(spec.rotationY);
    // Offset camera cleanly perpendicular to curved terrace face inside atrium clearance
    return {
      position: toWorld(
        Math.max(4.5, Math.min(16.2, spec.center.x + sin * dist * 0.55)),
        Math.min(4.55, spec.elevation + height),
        Math.min(12.25, spec.center.z + cos * dist),
      ),
      target: toWorld(spec.center.x, spec.elevation + 0.65, spec.center.z + 0.15),
    };
  }

  if (options.isMobile) {
    return {
      position: toWorld(10.3, 4.65, 12.4),
      target: toWorld(10.3, 0.35, 1.4),
    };
  }

  return {
    position: toWorld(10.3, 4.6, 12.4),
    target: toWorld(10.3, 0.42, 1.45),
  };
}

/**
 * Close, composed camera framing when a specific Task Artifact is selected.
 * Places the selected artifact comfortably in the upper-center viewport so the
 * contextual editing sheet sits cleanly below without covering the 3D subject.
 */
export function getFocusedTaskCameraPose(
  node: TaskCourtNode,
  projectsOrigin: Vec3,
  options: { isMobile?: boolean } = {},
): WorldCameraPose {
  const toWorld = (lx: number, ly: number, lz: number): Vec3 => ({
    x: projectsOrigin.x + lx,
    y: projectsOrigin.y + ly,
    z: projectsOrigin.z + lz,
  });
  const mobile = Boolean(options.isMobile);
  const sin = Math.sin(node.rotationY);
  const cos = Math.cos(node.rotationY);
  const s = Math.max(0.65, node.scale);
  const focusY = node.position.y + (node.spineHeight + 0.42) * s;
  const dist = (mobile ? 5.2 : 3.95) * Math.max(0.85, s);
  const lift = (mobile ? 1.75 : 1.35) * Math.max(0.85, s);
  const targetDrop = mobile ? -0.78 : -0.45;

  return {
    position: toWorld(
      Math.max(4.4, Math.min(16.2, node.position.x + sin * dist + 0.35)),
      Math.min(4.55, focusY + lift),
      Math.min(12.25, node.position.z + cos * dist),
    ),
    target: toWorld(
      node.position.x,
      focusY + targetDrop,
      node.position.z,
    ),
  };
}

export function getInitialsFromName(name: string | null | undefined): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}
