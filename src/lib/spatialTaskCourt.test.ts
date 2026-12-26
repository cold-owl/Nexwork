import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_TASK_FILTER,
  TASK_REGION_ORDER,
  computeTaskCourtLayout,
  getEffectiveRegionDepth,
  getFocusedTaskCameraPose,
  getInitialsFromName,
  getPrioritySpineHeight,
  getRegionScaleAndGrid,
  getRelatedTaskIds,
  getStatusLeanAngle,
  getTaskCourtOverviewCameraPose,
  getTaskRegionSpec,
  matchesTaskCourtFilter,
  type TaskCourtMilestoneInput,
  type TaskCourtTaskInput,
} from './spatialTaskCourt';

const ORIGIN = { x: -29, y: 0, z: 6 };

const SAMPLE_MILESTONES: TaskCourtMilestoneInput[] = [
  { id: 'ms-1', title: 'Alpha Core', status: 'completed', dueDate: '2026-11-30' },
  { id: 'ms-2', title: 'Beta Launch', status: 'in_progress', dueDate: '2027-02-15' },
];

const SAMPLE_TASKS: TaskCourtTaskInput[] = [
  {
    id: 't-1',
    title: 'Implement renderer sync',
    status: 'in_progress',
    priority: 'high',
    difficulty: 'advanced',
    assignedUserId: 'u-1',
    assignedUserName: 'Tomas Lindqvist',
    assignedUsername: 'tomas',
    milestoneId: 'ms-2',
    labels: ['webgl', 'core'],
  },
  {
    id: 't-2',
    title: 'Draft shader spec',
    status: 'open',
    priority: 'medium',
    difficulty: 'intermediate',
    assignedUserId: null,
    assignedUserName: null,
    assignedUsername: null,
    milestoneId: 'ms-2',
    labels: ['docs'],
  },
  {
    id: 't-3',
    title: 'Audit API auth headers',
    status: 'in_review',
    priority: 'high',
    difficulty: 'intermediate',
    assignedUserId: 'u-2',
    assignedUserName: 'Marcus Chen',
    assignedUsername: 'marcus',
    milestoneId: 'ms-1',
    labels: ['security'],
  },
  {
    id: 't-4',
    title: 'Initial schema setup',
    status: 'completed',
    priority: 'low',
    difficulty: 'beginner',
    assignedUserId: 'u-1',
    assignedUserName: 'Tomas Lindqvist',
    assignedUsername: 'tomas',
    milestoneId: 'ms-1',
    labels: ['db'],
  },
];

test('computeTaskCourtLayout handles empty task list cleanly', () => {
  const layout = computeTaskCourtLayout([], [], [], ORIGIN);
  assert.equal(layout.total, 0);
  assert.equal(layout.completed, 0);
  assert.equal(layout.completionRatio, 0);
  assert.equal(layout.blockedCount, 0);
  assert.equal(layout.nodes.length, 0);
  assert.equal(layout.dependencyLinks.length, 0);
  assert.equal(layout.regions.length, 4);
  for (const rId of TASK_REGION_ORDER) {
    assert.equal(layout.counts[rId], 0);
  }
});

test('computeTaskCourtLayout places tasks into 4 distinct regions and calculates real progress', () => {
  const layout = computeTaskCourtLayout(SAMPLE_TASKS, [], SAMPLE_MILESTONES, ORIGIN);
  assert.equal(layout.total, 4);
  assert.equal(layout.completed, 1);
  assert.equal(layout.completionRatio, 0.25);
  assert.equal(layout.counts.open, 1);
  assert.equal(layout.counts.in_progress, 1);
  assert.equal(layout.counts.in_review, 1);
  assert.equal(layout.counts.completed, 1);

  assert.equal(layout.nodesById['t-1'].region, 'in_progress');
  assert.equal(layout.nodesById['t-1'].milestoneDueDate, '2027-02-15');
  assert.equal(layout.nodesById['t-2'].region, 'open');
  assert.equal(layout.nodesById['t-3'].region, 'in_review');
  assert.equal(layout.nodesById['t-4'].region, 'completed');
});

test('multi-row overflow inside a single region produces unique non-overlapping coordinates', () => {
  const crowded: TaskCourtTaskInput[] = Array.from({ length: 10 }, (_, i) => ({
    id: `bulk-${i}`,
    title: `Task ${i}`,
    status: 'open',
    priority: i % 3 === 0 ? 'high' : i % 3 === 1 ? 'medium' : 'low',
    milestoneId: null,
  }));
  const layout = computeTaskCourtLayout(crowded, [], [], ORIGIN);
  assert.equal(layout.counts.open, 10);
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const a = layout.nodes[i].position;
      const b = layout.nodes[j].position;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(dist > 0.35, `Expected distinct spacing between ${i} and ${j}, got ${dist}`);
    }
  }
});

test('priority spine heights and status lean angles are deterministic', () => {
  assert.ok(getPrioritySpineHeight('high') > getPrioritySpineHeight('medium'));
  assert.ok(getPrioritySpineHeight('medium') > getPrioritySpineHeight('low'));
  assert.equal(getStatusLeanAngle('completed'), 0);
  assert.ok(getStatusLeanAngle('open') < getStatusLeanAngle('in_progress'));
  assert.ok(getStatusLeanAngle('in_progress') < getStatusLeanAngle('in_review'));
  assert.ok(getStatusLeanAngle('in_review') < getStatusLeanAngle('completed'));
});

test('real dependency edges determine blocked state, resolved flag, and ignore invalid edges', () => {
  const layout = computeTaskCourtLayout(
    SAMPLE_TASKS,
    [
      { id: 'd-1', taskId: 't-1', dependsOnTaskId: 't-2' }, // incomplete blocker
      { id: 'd-2', taskId: 't-3', dependsOnTaskId: 't-4' }, // completed blocker -> resolved
      { id: 'd-self', taskId: 't-1', dependsOnTaskId: 't-1' }, // invalid self-edge
      { id: 'd-orphan', taskId: 't-1', dependsOnTaskId: 'missing' }, // invalid orphan
    ],
    SAMPLE_MILESTONES,
    ORIGIN,
  );

  assert.equal(layout.dependencyLinks.length, 2);
  const l1 = layout.dependencyLinks.find((l) => l.id === 'd-1')!;
  const l2 = layout.dependencyLinks.find((l) => l.id === 'd-2')!;
  assert.equal(l1.resolved, false);
  assert.equal(l2.resolved, true);

  assert.equal(layout.nodesById['t-1'].blocked, true);
  assert.equal(layout.nodesById['t-1'].incompleteBlockerCount, 1);
  assert.equal(layout.nodesById['t-3'].blocked, false);
  assert.equal(layout.nodesById['t-3'].incompleteBlockerCount, 0);
  assert.equal(layout.blockedCount, 1);
});

test('getRelatedTaskIds includes selected task, blockers, dependents, and shared milestone peers', () => {
  const layout = computeTaskCourtLayout(
    SAMPLE_TASKS,
    [{ id: 'd-1', taskId: 't-1', dependsOnTaskId: 't-3' }],
    SAMPLE_MILESTONES,
    ORIGIN,
  );
  const related = getRelatedTaskIds(layout.nodesById['t-1'], layout.nodes);
  assert.ok(related.has('t-1'));
  assert.ok(related.has('t-3')); // blocker
  assert.ok(related.has('t-2')); // same milestone ms-2
  assert.ok(!related.has('t-4')); // unrelated
});

test('matchesTaskCourtFilter filters by query, priority, blocked, and mine', () => {
  const layout = computeTaskCourtLayout(
    SAMPLE_TASKS,
    [{ id: 'd-1', taskId: 't-1', dependsOnTaskId: 't-2' }],
    SAMPLE_MILESTONES,
    ORIGIN,
  );
  const t1 = layout.nodesById['t-1'];
  const t2 = layout.nodesById['t-2'];

  assert.equal(matchesTaskCourtFilter(t1, EMPTY_TASK_FILTER), true);
  assert.equal(matchesTaskCourtFilter(t1, { ...EMPTY_TASK_FILTER, query: 'webgl' }), true);
  assert.equal(matchesTaskCourtFilter(t2, { ...EMPTY_TASK_FILTER, query: 'webgl' }), false);
  assert.equal(matchesTaskCourtFilter(t1, { ...EMPTY_TASK_FILTER, priority: 'high' }), true);
  assert.equal(matchesTaskCourtFilter(t2, { ...EMPTY_TASK_FILTER, priority: 'high' }), false);
  assert.equal(matchesTaskCourtFilter(t1, { ...EMPTY_TASK_FILTER, onlyBlocked: true }), true);
  assert.equal(matchesTaskCourtFilter(t2, { ...EMPTY_TASK_FILTER, onlyBlocked: true }), false);
  assert.equal(
    matchesTaskCourtFilter(t1, { ...EMPTY_TASK_FILTER, onlyMine: true, currentUserId: 'u-1' }),
    true,
  );
  assert.equal(
    matchesTaskCourtFilter(t2, { ...EMPTY_TASK_FILTER, onlyMine: true, currentUserId: 'u-1' }),
    false,
  );
});

test('camera poses are distinct across overview, regions, and focused task', () => {
  const layout = computeTaskCourtLayout(SAMPLE_TASKS, [], SAMPLE_MILESTONES, ORIGIN);
  const overview = getTaskCourtOverviewCameraPose(ORIGIN);
  const backlog = getTaskCourtOverviewCameraPose(ORIGIN, { focusedRegion: 'open' });
  const done = getTaskCourtOverviewCameraPose(ORIGIN, { focusedRegion: 'completed' });
  const taskPose = getFocusedTaskCameraPose(layout.nodesById['t-1'], ORIGIN);

  assert.notEqual(overview.position.x, backlog.position.x);
  assert.notEqual(backlog.position.x, done.position.x);
  assert.ok(Math.abs(taskPose.position.z - overview.position.z) > 1.5);
  assert.equal(getInitialsFromName('Tomas Lindqvist'), 'TL');
  assert.equal(getInitialsFromName('Single'), 'SI');
  assert.equal(getInitialsFromName(null), '');
});

test('100-task single-region layout expands effectiveDepth, shrinks scale, and keeps coordinates non-overlapping', () => {
  const hundred: TaskCourtTaskInput[] = Array.from({ length: 100 }, (_, i) => ({
    id: `scale-${i}`,
    title: `Backlog item ${String(i).padStart(3, '0')}`,
    status: 'open',
    priority: i % 3 === 0 ? 'high' : i % 3 === 1 ? 'medium' : 'low',
    milestoneId: null,
  }));
  const spec = getTaskRegionSpec('open');
  const grid = getRegionScaleAndGrid(100);
  const expectedDepth = getEffectiveRegionDepth(spec, 100);
  const layout = computeTaskCourtLayout(hundred, [], [], ORIGIN);
  const openRegion = layout.regions.find((r) => r.id === 'open')!;

  assert.equal(layout.counts.open, 100);
  assert.equal(grid.cols, 5);
  assert.ok(grid.scale < 0.7);
  assert.ok(openRegion.effectiveDepth > spec.depth);
  assert.equal(openRegion.effectiveDepth, expectedDepth);
  assert.ok(layout.nodes.every((n) => n.scale === grid.scale));

  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const a = layout.nodes[i].position;
      const b = layout.nodes[j].position;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(dist > 0.35, `Expected non-overlapping spacing between ${i} and ${j}, got ${dist}`);
    }
  }

  const densePose = getFocusedTaskCameraPose(layout.nodes[0], ORIGIN);
  const sparseLayout = computeTaskCourtLayout([hundred[0]], [], [], ORIGIN);
  const sparsePose = getFocusedTaskCameraPose(sparseLayout.nodes[0], ORIGIN);
  const denseDist = Math.hypot(
    densePose.position.x - densePose.target.x,
    densePose.position.y - densePose.target.y,
    densePose.position.z - densePose.target.z,
  );
  const sparseDist = Math.hypot(
    sparsePose.position.x - sparsePose.target.x,
    sparsePose.position.y - sparsePose.target.y,
    sparsePose.position.z - sparsePose.target.z,
  );
  assert.ok(Number.isFinite(denseDist) && denseDist > 0);
  assert.ok(denseDist < sparseDist, 'Expected dense scaled node camera to frame closer than full-scale node');
});

test('filter returning zero matches cleanly excludes every node', () => {
  const layout = computeTaskCourtLayout(SAMPLE_TASKS, [], SAMPLE_MILESTONES, ORIGIN);
  const matched = layout.nodes.filter((n) =>
    matchesTaskCourtFilter(n, { ...EMPTY_TASK_FILTER, query: 'definitely-no-matching-task-xyz' }),
  );
  assert.equal(matched.length, 0);
});

test('completed to reopened transition deterministically restores region and lean angle', () => {
  const completedLayout = computeTaskCourtLayout(
    [{ id: 't-r', title: 'Reopenable task', status: 'completed', priority: 'medium', milestoneId: null }],
    [],
    [],
    ORIGIN,
  );
  const reopenedLayout = computeTaskCourtLayout(
    [{ id: 't-r', title: 'Reopenable task', status: 'in_progress', priority: 'medium', milestoneId: null }],
    [],
    [],
    ORIGIN,
  );

  const completedNode = completedLayout.nodesById['t-r'];
  const reopenedNode = reopenedLayout.nodesById['t-r'];
  assert.equal(completedNode.region, 'completed');
  assert.equal(completedNode.tiltX, 0);
  assert.equal(reopenedNode.region, 'in_progress');
  assert.equal(reopenedNode.tiltX, getStatusLeanAngle('in_progress'));
  assert.notEqual(reopenedNode.tiltX, completedNode.tiltX);
  assert.notEqual(reopenedNode.position.x, completedNode.position.x);
});

test('all 4 Task Court terraces clear atrium stair:main (x > 3.8), east bench, and stay inside atrium walls', () => {
  const realOrigin = { x: 290, y: 0, z: -35 };
  for (const rId of TASK_REGION_ORDER) {
    const spec = getTaskRegionSpec(rId);
    const leftEdge = spec.center.x - spec.width * 0.5;
    const rightEdge = spec.center.x + spec.width * 0.5;
    const backEdge = spec.center.z - spec.depth * 0.5;
    const frontEdge = spec.center.z + spec.depth * 0.5;
    assert.ok(leftEdge > 3.8, `${rId} leftEdge=${leftEdge} overlaps stair:main (x<=3.8)`);
    assert.ok(rightEdge < 16.6, `${rId} rightEdge=${rightEdge} clips east atrium wall (x=17)`);
    assert.ok(backEdge > -5.5, `${rId} backEdge=${backEdge} risks colliding with east bench at z=-6`);
    assert.ok(frontEdge < 12.6, `${rId} frontEdge=${frontEdge} clips south atrium wall (z=13)`);
  }

  for (const mobile of [false, true]) {
    const pose = getTaskCourtOverviewCameraPose(realOrigin, { isMobile: mobile });
    const dx = pose.position.x - realOrigin.x;
    const dz = pose.position.z - realOrigin.z;
    assert.ok(dx >= 4.4 && dx <= 16.2, `overview dx=${dx} outside atrium clearance`);
    assert.ok(dz <= 12.5, `overview dz=${dz} outside south atrium wall`);
    assert.ok(pose.position.y <= 4.65, `overview y=${pose.position.y} hits ceiling slab`);
  }
});
