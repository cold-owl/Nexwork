import { getDistrictById, type Vec3, type WorldCameraPose } from './spatialWorld';

export type SanctuaryZoneId =
  | 'core'
  | 'tasks'
  | 'roadmap'
  | 'knowledge'
  | 'team'
  | 'discussions'
  | 'github'
  | 'activity'
  | 'settings';

export type SanctuaryEntityType = 'none' | 'task' | 'milestone' | 'document' | 'member' | 'discussion';

export interface SanctuarySelection {
  zone: SanctuaryZoneId;
  entityType: SanctuaryEntityType;
  entityId: string | null;
}

export interface SanctuaryTaskInput {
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

export interface SanctuaryTaskDependencyInput {
  id: string;
  taskId: string;
  dependsOnTaskId: string;
}

export interface SanctuaryMilestoneInput {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
}

export interface SanctuaryDocumentInput {
  id: string;
  title: string;
  section: string;
}

export interface SanctuaryMemberInput {
  id: string;
  displayName: string;
  username: string;
  role: string;
}

export interface SanctuarySceneData {
  slug: string;
  name: string;
  category: string;
  maturityLevel: string;
  hasRepository: boolean;
  tasks: SanctuaryTaskInput[];
  taskDependencies?: SanctuaryTaskDependencyInput[];
  milestones: SanctuaryMilestoneInput[];
  documents: SanctuaryDocumentInput[];
  members: SanctuaryMemberInput[];
  discussionsCount: number;
  activityCount: number;
}

export interface SanctuaryTaskNode {
  id: string;
  title: string;
  status: string;
  priority: string;
  milestoneId: string | null;
  position: Vec3;
  rotationY: number;
  elevation: number;
}

export interface SanctuaryMilestoneNode {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
  position: Vec3;
  rotationY: number;
  archHeight: number;
  index: number;
}

export interface SanctuaryDocumentNode {
  id: string;
  title: string;
  section: string;
  position: Vec3;
  rotationY: number;
  height: number;
}

export interface SanctuaryMemberNode {
  id: string;
  displayName: string;
  username: string;
  role: string;
  position: Vec3;
  height: number;
  roleRank: 1 | 2 | 3;
}

export interface SanctuaryZoneAnchor {
  zone: Exclude<SanctuaryZoneId, 'discussions' | 'github' | 'activity' | 'settings'>;
  label: string;
  localPosition: Vec3;
  worldPosition: Vec3;
}

export interface ProjectSanctuaryLayout {
  maturityTiers: 1 | 2 | 3;
  completionRatio: number;
  tasksCompleted: number;
  tasksTotal: number;
  progressSpireHeight: number;
  taskNodes: SanctuaryTaskNode[];
  milestoneNodes: SanctuaryMilestoneNode[];
  documentNodes: SanctuaryDocumentNode[];
  memberNodes: SanctuaryMemberNode[];
  milestoneTaskLinks: Array<{ milestoneId: string; taskId: string; from: Vec3; to: Vec3 }>;
  repoAnchor: Vec3 | null;
  zoneAnchors: SanctuaryZoneAnchor[];
}

export const SANCTUARY_PRIMARY_ZONES: ReadonlyArray<{
  id: SanctuaryZoneId;
  label: string;
  hotkey?: string;
}> = [
  { id: 'core', label: 'Overview', hotkey: '1' },
  { id: 'tasks', label: 'Tasks', hotkey: '2' },
  { id: 'roadmap', label: 'Roadmap', hotkey: '3' },
  { id: 'knowledge', label: 'Knowledge', hotkey: '4' },
  { id: 'team', label: 'Team', hotkey: '5' },
  { id: 'discussions', label: 'Discussions' },
  { id: 'github', label: 'GitHub' },
  { id: 'activity', label: 'Activity' },
];

export const EMPTY_SANCTUARY_SELECTION: SanctuarySelection = {
  zone: 'core',
  entityType: 'none',
  entityId: null,
};

export function getTaskElevationForStatus(status: string): number {
  switch (status) {
    case 'in_review':
      return 0.62;
    case 'in_progress':
      return 0.46;
    case 'open':
      return 0.28;
    case 'completed':
      return 0.12;
    default:
      return 0.08;
  }
}

export function getMilestoneArchHeight(status: string): number {
  switch (status) {
    case 'completed':
      return 2.65;
    case 'in_progress':
      return 2.35;
    default:
      return 1.95;
  }
}

function getRoleRank(role: string): 1 | 2 | 3 {
  const lower = role.toLowerCase();
  if (lower === 'owner') return 3;
  if (lower === 'maintainer') return 2;
  return 1;
}

/**
 * Deterministic spatial architecture layout for a single project sanctuary.
 * Every coordinate is local to the Projects district origin so it mounts inside
 * the single persistent Three.js world without spawning a second renderer.
 */
export function computeProjectSanctuaryLayout(
  data: SanctuarySceneData | null | undefined,
  originOverride?: Vec3,
): ProjectSanctuaryLayout {
  const origin = originOverride ?? getDistrictById('projects').position;
  const maturityRaw = String(data?.maturityLevel || '').toLowerCase();
  const maturityTiers: 1 | 2 | 3 =
    maturityRaw === 'established' || maturityRaw === '3'
      ? 3
      : maturityRaw === 'active' || maturityRaw === '2'
        ? 2
        : 1;

  const tasks = data?.tasks ?? [];
  const milestones = data?.milestones ?? [];
  const documents = data?.documents ?? [];
  const members = data?.members ?? [];

  const tasksTotal = tasks.length;
  const tasksCompleted = tasks.filter((t) => t.status === 'completed').length;
  const completionRatio = tasksTotal > 0 ? tasksCompleted / tasksTotal : 0;
  const progressSpireHeight = 1.05 + (maturityTiers - 1) * 0.45 + completionRatio * 2.4;

  // TASKS (East sweeping arc): up to 16 tablets arranged on a curved stepped drafting deck
  const maxTasks = Math.min(tasks.length, 16);
  const taskNodes: SanctuaryTaskNode[] = [];
  const taskPosById = new Map<string, Vec3>();
  for (let i = 0; i < maxTasks; i++) {
    const task = tasks[i];
    const row = i < 8 ? 0 : 1;
    const colIdx = row === 0 ? i : i - 8;
    const colsInRow = row === 0 ? Math.min(maxTasks, 8) : maxTasks - 8;
    const spread = colsInRow <= 1 ? 0 : (colIdx / (colsInRow - 1) - 0.5) * Math.min(1.18, colsInRow * 0.22);
    const radius = row === 0 ? 5.25 : 6.55;
    const angle = spread; // centered along +X (East)
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const elevation = getTaskElevationForStatus(task.status);
    const pos: Vec3 = { x, y: elevation, z };
    taskPosById.set(task.id, pos);
    taskNodes.push({
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      milestoneId: task.milestoneId,
      position: pos,
      rotationY: -angle + Math.PI * 0.5,
      elevation,
    });
  }

  // ROADMAP (North curved bridge): chronological milestone portal arches west-to-east
  const maxMilestones = Math.min(milestones.length, 8);
  const milestoneNodes: SanctuaryMilestoneNode[] = [];
  const msPosById = new Map<string, Vec3>();
  for (let i = 0; i < maxMilestones; i++) {
    const ms = milestones[i];
    const t = maxMilestones <= 1 ? 0 : i / (maxMilestones - 1) - 0.5;
    const angle = t * Math.min(1.1, Math.max(0.45, maxMilestones * 0.26));
    const radius = 5.8;
    const x = Math.sin(angle) * radius;
    const z = -Math.cos(angle) * radius;
    const pos: Vec3 = { x, y: 0, z };
    msPosById.set(ms.id, pos);
    milestoneNodes.push({
      id: ms.id,
      title: ms.title,
      status: ms.status,
      dueDate: ms.dueDate,
      position: pos,
      rotationY: -angle,
      archHeight: getMilestoneArchHeight(ms.status),
      index: i,
    });
  }

  // KNOWLEDGE (West folio gallery): vertical obsidian reading slabs
  const maxDocs = Math.min(documents.length, 10);
  const documentNodes: SanctuaryDocumentNode[] = [];
  for (let i = 0; i < maxDocs; i++) {
    const doc = documents[i];
    const t = maxDocs <= 1 ? 0 : i / (maxDocs - 1) - 0.5;
    const angle = t * Math.min(1.05, Math.max(0.28, maxDocs * 0.22));
    const radius = 5.5;
    const x = -Math.cos(angle) * radius;
    const z = -Math.sin(angle) * radius;
    documentNodes.push({
      id: doc.id,
      title: doc.title,
      section: doc.section,
      position: { x, y: 0, z },
      rotationY: Math.PI * 0.5 + angle,
      height: 1.65 + (i % 3) * 0.28,
    });
  }
  const repoAnchor: Vec3 | null = data?.hasRepository
    ? { x: -6.4, y: 0, z: 2.3 }
    : null;

  // TEAM (South collaborator ring): exact active member obelisks sorted by real role
  const sortedMembers = [...members].sort(
    (a, b) => getRoleRank(b.role) - getRoleRank(a.role) || a.displayName.localeCompare(b.displayName),
  );
  const maxMembers = Math.min(sortedMembers.length, 12);
  const memberNodes: SanctuaryMemberNode[] = [];
  for (let i = 0; i < maxMembers; i++) {
    const member = sortedMembers[i];
    const t = maxMembers <= 1 ? 0 : i / (maxMembers - 1) - 0.5;
    const angle = t * Math.min(1.0, Math.max(0.32, maxMembers * 0.24));
    const radius = 5.35;
    const x = Math.sin(angle) * radius;
    const z = Math.cos(angle) * radius;
    const roleRank = getRoleRank(member.role);
    memberNodes.push({
      id: member.id,
      displayName: member.displayName,
      username: member.username,
      role: member.role,
      position: { x, y: 0, z },
      height: roleRank === 3 ? 2.05 : roleRank === 2 ? 1.65 : 1.32,
      roleRank,
    });
  }

  // Real relational filaments linking tasks assigned to a specific milestone
  const milestoneTaskLinks: Array<{ milestoneId: string; taskId: string; from: Vec3; to: Vec3 }> = [];
  for (const tn of taskNodes) {
    if (!tn.milestoneId) continue;
    const msPos = msPosById.get(tn.milestoneId);
    if (!msPos) continue;
    milestoneTaskLinks.push({
      milestoneId: tn.milestoneId,
      taskId: tn.id,
      from: { x: msPos.x, y: 1.0, z: msPos.z },
      to: { x: tn.position.x, y: tn.elevation + 0.14, z: tn.position.z },
    });
  }

  const localAnchors: Array<{
    zone: SanctuaryZoneAnchor['zone'];
    label: string;
    localPosition: Vec3;
  }> = [
    { zone: 'core', label: 'Core', localPosition: { x: 0, y: progressSpireHeight + 1.35, z: 0 } },
    { zone: 'tasks', label: tasksTotal > 0 ? `Tasks · ${tasksTotal}` : 'Tasks', localPosition: { x: 5.5, y: 2.05, z: 0 } },
    {
      zone: 'roadmap',
      label: milestones.length > 0 ? `Roadmap · ${milestones.length}` : 'Roadmap',
      localPosition: { x: 0, y: 3.1, z: -5.8 },
    },
    {
      zone: 'knowledge',
      label: documents.length > 0 ? `Knowledge · ${documents.length}` : 'Knowledge',
      localPosition: { x: -5.5, y: 2.65, z: 0 },
    },
    {
      zone: 'team',
      label: members.length > 0 ? `Team · ${members.length}` : 'Team',
      localPosition: { x: 0, y: 2.55, z: 5.35 },
    },
  ];

  const zoneAnchors: SanctuaryZoneAnchor[] = localAnchors.map((a) => ({
    ...a,
    worldPosition: {
      x: origin.x + a.localPosition.x,
      y: origin.y + a.localPosition.y,
      z: origin.z + a.localPosition.z,
    },
  }));

  return {
    maturityTiers,
    completionRatio,
    tasksCompleted,
    tasksTotal,
    progressSpireHeight,
    taskNodes,
    milestoneNodes,
    documentNodes,
    memberNodes,
    milestoneTaskLinks,
    repoAnchor,
    zoneAnchors,
  };
}

export function findSanctuaryEntityLocalPos(
  layout: ProjectSanctuaryLayout,
  selection: SanctuarySelection,
): Vec3 | null {
  if (!selection.entityId) return null;
  if (selection.entityType === 'task') {
    return layout.taskNodes.find((n) => n.id === selection.entityId)?.position ?? null;
  }
  if (selection.entityType === 'milestone') {
    return layout.milestoneNodes.find((n) => n.id === selection.entityId)?.position ?? null;
  }
  if (selection.entityType === 'document') {
    return layout.documentNodes.find((n) => n.id === selection.entityId)?.position ?? null;
  }
  if (selection.entityType === 'member') {
    return layout.memberNodes.find((n) => n.id === selection.entityId)?.position ?? null;
  }
  return null;
}

/**
 * Computes calm, collision-free camera framing for the Project Sanctuary in world coordinates.
 * When a contextual inspector drawer is open on desktop (non-core zones), shifts the camera
 * target slightly along screen-right so the active 3D sector/artifact stays centered in the
 * unobstructed left/center 58% of the viewport.
 */
export function getSanctuaryCameraPose(
  selection: SanctuarySelection,
  layout: ProjectSanctuaryLayout,
  options: { isMobile?: boolean; editing?: boolean; origin?: Vec3 } = {},
): WorldCameraPose {
  const origin = options.origin ?? getDistrictById('projects').position;
  const isMobile = Boolean(options.isMobile);
  const editing = Boolean(options.editing);
  const itemLocal = findSanctuaryEntityLocalPos(layout, selection);

  const toWorld = (lx: number, ly: number, lz: number): Vec3 => ({
    x: origin.x + lx,
    y: origin.y + ly,
    z: origin.z + lz,
  });

  // Deliberate establishing atrium overview when at Core (inside hollow atrium cutout |z|<13, y<4.75)
  if (selection.zone === 'core' && !editing) {
    if (isMobile) {
      return {
        position: toWorld(10.6, 4.55, 12.1),
        target: toWorld(7.8, 1.15, 0.2),
      };
    }
    return {
      position: toWorld(10.4, 4.45, 12.2),
      target: toWorld(8.6, 1.25, 0.8),
    };
  }

  // Serene elevated wide framing inside atrium when precision editor expands
  if (editing) {
    return {
      position: toWorld(11.4, 4.55, 11.8),
      target: toWorld(8.8, 1.1, 1.0),
    };
  }

  // Shift target slightly right on desktop when contextual inspector rests on the right edge
  const applyDrawerOffset = (camLocal: Vec3, tgtLocal: Vec3): WorldCameraPose => {
    const safeCamY = Math.min(4.62, Math.max(2.1, camLocal.y));
    const safeCamX = Math.max(-15.5, Math.min(15.5, camLocal.x));
    const safeCamZ = Math.max(-11.8, Math.min(12.2, camLocal.z));
    if (isMobile) {
      return {
        position: toWorld(safeCamX, safeCamY, safeCamZ),
        target: toWorld(tgtLocal.x, tgtLocal.y - 0.85, tgtLocal.z),
      };
    }
    const dx = tgtLocal.x - safeCamX;
    const dz = tgtLocal.z - safeCamZ;
    const len = Math.hypot(dx, dz) || 1;
    const rx = -dz / len;
    const rz = dx / len;
    const shiftRight = 1.45;
    return {
      position: toWorld(
        Math.max(-15.5, Math.min(15.5, safeCamX + rx * shiftRight * 0.35)),
        safeCamY,
        Math.max(-11.8, Math.min(12.2, safeCamZ + rz * shiftRight * 0.35)),
      ),
      target: toWorld(tgtLocal.x + rx * shiftRight, tgtLocal.y, tgtLocal.z + rz * shiftRight),
    };
  };

  if (selection.zone === 'tasks') {
    if (itemLocal) {
      return applyDrawerOffset(
        { x: itemLocal.x + 2.8, y: itemLocal.y + 2.4, z: itemLocal.z + 4.4 },
        { x: itemLocal.x, y: itemLocal.y + 0.45, z: itemLocal.z },
      );
    }
    return applyDrawerOffset(
      { x: 10.4, y: 4.35, z: 11.4 },
      { x: 10.2, y: 0.65, z: 1.4 },
    );
  }

  if (selection.zone === 'roadmap') {
    if (itemLocal) {
      return applyDrawerOffset(
        { x: itemLocal.x + 2.2, y: 3.1, z: itemLocal.z + 5.6 },
        { x: itemLocal.x, y: 1.25, z: itemLocal.z },
      );
    }
    // Frame the north-facing atrium skylight colonnade & Task Court horizon together
    return applyDrawerOffset(
      { x: 7.4, y: 3.85, z: 8.6 },
      { x: 10.0, y: 1.4, z: -2.4 },
    );
  }

  if (selection.zone === 'knowledge' || selection.zone === 'github') {
    if (itemLocal) {
      return applyDrawerOffset(
        { x: itemLocal.x + 3.2, y: 2.9, z: itemLocal.z + 4.8 },
        { x: itemLocal.x, y: 1.15, z: itemLocal.z },
      );
    }
    // Frame the west exhibition colonnade & sculptural stairwell from inside the open atrium
    return applyDrawerOffset(
      { x: 9.8, y: 3.9, z: 9.4 },
      { x: -1.8, y: 1.9, z: -1.2 },
    );
  }

  if (selection.zone === 'team' || selection.zone === 'discussions') {
    if (itemLocal) {
      return applyDrawerOffset(
        { x: itemLocal.x + 2.4, y: 2.8, z: itemLocal.z + 4.9 },
        { x: itemLocal.x, y: 1.0, z: itemLocal.z },
      );
    }
    // Frame the south-east studio atrium & collaboration wing
    return applyDrawerOffset(
      { x: 5.2, y: 3.95, z: 10.8 },
      { x: 10.4, y: 1.1, z: 1.6 },
    );
  }

  // Activity / Settings: serene elevated overview framing inside the atrium
  return applyDrawerOffset(
    { x: 10.6, y: 4.5, z: 12.1 },
    { x: 9.8, y: 0.9, z: 1.4 },
  );
}

export function getSanctuaryZoneFromTabParam(tab: string | null): SanctuaryZoneId {
  switch ((tab ?? '').toLowerCase()) {
    case 'tasks':
      return 'tasks';
    case 'roadmap':
      return 'roadmap';
    case 'knowledge':
      return 'knowledge';
    case 'team':
      return 'team';
    case 'discussions':
      return 'discussions';
    case 'github':
      return 'github';
    case 'activity':
      return 'activity';
    case 'settings':
      return 'settings';
    default:
      return 'core';
  }
}

export function getTabParamFromSanctuaryZone(zone: SanctuaryZoneId): string | null {
  return zone === 'core' ? null : zone;
}
