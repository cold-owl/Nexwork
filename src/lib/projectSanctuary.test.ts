import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeProjectSanctuaryLayout,
  getMilestoneArchHeight,
  getSanctuaryCameraPose,
  getSanctuaryZoneFromTabParam,
  getTabParamFromSanctuaryZone,
  getTaskElevationForStatus,
  type SanctuarySceneData,
} from './projectSanctuary';

const SAMPLE_DATA: SanctuarySceneData = {
  slug: 'kestrel-spatial-engine',
  name: 'Kestrel Spatial Engine',
  category: 'Game development',
  maturityLevel: 'established',
  hasRepository: true,
  tasks: [
    { id: 't-1', title: 'Profile chunk remesh', status: 'in_progress', priority: 'high', milestoneId: 'ms-2' },
    { id: 't-2', title: 'Document fixed timestep', status: 'open', priority: 'medium', milestoneId: null },
    { id: 't-3', title: 'Verify checksum edge cases', status: 'completed', priority: 'high', milestoneId: 'ms-1' },
  ],
  milestones: [
    { id: 'ms-1', title: 'Replay v1', status: 'completed', dueDate: '2026-11-30' },
    { id: 'ms-2', title: 'WebGPU pipeline', status: 'in_progress', dueDate: '2027-02-15' },
  ],
  documents: [
    { id: 'doc-1', title: 'Architecture Overview', section: 'Overview' },
  ],
  members: [
    { id: 'm-1', displayName: 'Elena Vance', username: 'elena-vance', role: 'owner' },
    { id: 'm-2', displayName: 'Tomas Lind', username: 'tomas-lind', role: 'maintainer' },
    { id: 'm-3', displayName: 'Marcus Chen', username: 'marcus-chen', role: 'reviewer' },
  ],
  discussionsCount: 1,
  activityCount: 2,
};

test('places real tasks, milestones, documents, and members deterministically with zero fake counts', () => {
  const layout = computeProjectSanctuaryLayout(SAMPLE_DATA);
  assert.equal(layout.maturityTiers, 3);
  assert.equal(layout.tasksTotal, 3);
  assert.equal(layout.tasksCompleted, 1);
  assert.ok(Math.abs(layout.completionRatio - 1 / 3) < 0.001);
  assert.equal(layout.taskNodes.length, 3);
  assert.equal(layout.milestoneNodes.length, 2);
  assert.equal(layout.documentNodes.length, 1);
  assert.equal(layout.memberNodes.length, 3);
  assert.equal(layout.milestoneTaskLinks.length, 2);
  assert.ok(layout.repoAnchor !== null);
  assert.equal(layout.zoneAnchors.length, 5);
});

test('returns clean empty counts when project has zero tasks, milestones, docs, or members', () => {
  const layout = computeProjectSanctuaryLayout({
    ...SAMPLE_DATA,
    maturityLevel: 'idea',
    hasRepository: false,
    tasks: [],
    milestones: [],
    documents: [],
    members: [],
  });
  assert.equal(layout.maturityTiers, 1);
  assert.equal(layout.tasksTotal, 0);
  assert.equal(layout.completionRatio, 0);
  assert.equal(layout.taskNodes.length, 0);
  assert.equal(layout.milestoneNodes.length, 0);
  assert.equal(layout.documentNodes.length, 0);
  assert.equal(layout.memberNodes.length, 0);
  assert.equal(layout.repoAnchor, null);
});

test('maps task status changes to distinct spatial elevations and arch heights', () => {
  assert.ok(getTaskElevationForStatus('in_review') > getTaskElevationForStatus('in_progress'));
  assert.ok(getTaskElevationForStatus('in_progress') > getTaskElevationForStatus('open'));
  assert.ok(getTaskElevationForStatus('open') > getTaskElevationForStatus('completed'));
  assert.ok(getMilestoneArchHeight('completed') > getMilestoneArchHeight('in_progress'));
  assert.ok(getMilestoneArchHeight('in_progress') > getMilestoneArchHeight('planned'));
});

test('produces distinct camera poses for core, tasks, selected task, roadmap, knowledge, team, and editing', () => {
  const layout = computeProjectSanctuaryLayout(SAMPLE_DATA);
  const corePose = getSanctuaryCameraPose({ zone: 'core', entityType: 'none', entityId: null }, layout);
  const tasksPose = getSanctuaryCameraPose({ zone: 'tasks', entityType: 'none', entityId: null }, layout);
  const taskItemPose = getSanctuaryCameraPose({ zone: 'tasks', entityType: 'task', entityId: 't-1' }, layout);
  const roadmapPose = getSanctuaryCameraPose({ zone: 'roadmap', entityType: 'none', entityId: null }, layout);
  const knowledgePose = getSanctuaryCameraPose({ zone: 'knowledge', entityType: 'none', entityId: null }, layout);
  const editPose = getSanctuaryCameraPose({ zone: 'knowledge', entityType: 'document', entityId: 'doc-1' }, layout, { editing: true });

  assert.notDeepEqual(corePose.position, tasksPose.position);
  assert.notDeepEqual(tasksPose.position, taskItemPose.position);
  assert.notDeepEqual(tasksPose.target, roadmapPose.target);
  assert.notDeepEqual(roadmapPose.target, knowledgePose.target);
  assert.notDeepEqual(knowledgePose.position, editPose.position);
});

test('maps URL tab params bidirectionally to sanctuary zones', () => {
  assert.equal(getSanctuaryZoneFromTabParam(null), 'core');
  assert.equal(getSanctuaryZoneFromTabParam('tasks'), 'tasks');
  assert.equal(getSanctuaryZoneFromTabParam('roadmap'), 'roadmap');
  assert.equal(getSanctuaryZoneFromTabParam('knowledge'), 'knowledge');
  assert.equal(getTabParamFromSanctuaryZone('core'), null);
  assert.equal(getTabParamFromSanctuaryZone('tasks'), 'tasks');
});

test('keeps every sanctuary zone camera pose inside project-district hollow atrium bounds', () => {
  const origin = { x: 290, y: 0, z: -35 };
  const layout = computeProjectSanctuaryLayout(SAMPLE_DATA, origin);
  const zones = [
    'core',
    'tasks',
    'roadmap',
    'knowledge',
    'team',
    'github',
    'discussions',
    'activity',
    'settings',
  ] as const;

  for (const zone of zones) {
    const pose = getSanctuaryCameraPose({ zone, entityType: 'none', entityId: null }, layout, { origin });
    const dx = pose.position.x - origin.x;
    const dz = pose.position.z - origin.z;
    assert.ok(Math.abs(dx) <= 16.5, `${zone} camera dx=${dx} exceeds atrium width`);
    assert.ok(dz >= -12.5 && dz <= 12.6, `${zone} camera dz=${dz} exceeds atrium depth`);
    assert.ok(pose.position.y > 0.5 && pose.position.y <= 4.75, `${zone} camera y=${pose.position.y} exceeds atrium clearance`);
    assert.ok(Math.abs(pose.target.x - origin.x) <= 16.5, `${zone} target outside project-district`);
    assert.ok(Math.abs(pose.target.z - origin.z) <= 12.5, `${zone} target outside project-district`);
  }
});
