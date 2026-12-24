import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DENIED_LOBBY_PERMISSIONS,
  NYSOR_DISCUSSION_ROOMS,
  NYSOR_LOBBY_INVARIANTS,
  buildLobbyPermissions,
  canAuthorAnyLobbyQuest,
  canCreateQuestForDifficulty,
  canPostInRoom,
  canReadRoom,
  canReviewNysorSubmission,
  computeContributorRank,
  getNysorRankLabel,
  getNysorSpecializationMeta,
  normalizeLobbyStringList,
  resolveLobbyPermissions,
  type NysorProgressionEntry,
} from './nysorLobby.ts';

function entry(
  id: string,
  delta: number,
  specialization: NysorProgressionEntry['specialization'],
  difficulty: NysorProgressionEntry['difficulty'],
): NysorProgressionEntry {
  return {
    id,
    userId: 'u1',
    delta,
    specialization,
    difficulty,
    questId: `q-${id}`,
    submissionId: `s-${id}`,
    reason: 'Accepted quest',
    idempotencyKey: `nysor-quest:${id}`,
    createdAt: '2026-11-01T00:00:00Z',
  };
}

test('nysor lobby keeps rank separate from money, credits, reputation, and opinion authority', () => {
  assert.equal(NYSOR_LOBBY_INVARIANTS.purchasableRank, false);
  assert.equal(NYSOR_LOBBY_INVARIANTS.convertsToCredits, false);
  assert.equal(NYSOR_LOBBY_INVARIANTS.grantsAutomaticReputation, false);
  assert.equal(NYSOR_LOBBY_INVARIANTS.rankMakesOpinionCorrect, false);
  assert.equal(NYSOR_LOBBY_INVARIANTS.nysorIsIndependentProject, true);
});

test('automatic rank progression stops at Architect; Principal and Steward require maintainer appointment', () => {
  const hugeEntries: NysorProgressionEntry[] = [];
  for (let i = 0; i < 25; i += 1) {
    hugeEntries.push(entry(`e${i}`, 120, 'graphs', i < 3 ? 'advanced' : 'intermediate'));
  }
  const auto = computeContributorRank({ entries: hugeEntries, verifiedReviewsCount: 10 });
  assert.equal(auto.rank.id, 'architect');
  assert.equal(auto.nextRank?.id, 'principal');
  assert.equal(auto.isMaintainerAppointed, false);

  const appointed = computeContributorRank({
    entries: hugeEntries,
    verifiedReviewsCount: 10,
    appointedRank: 'principal',
  });
  assert.equal(appointed.rank.id, 'principal');
  assert.equal(appointed.isMaintainerAppointed, true);
});

test('specialization competence stays isolated across domains and deduplicates idempotency keys', () => {
  const entries = [
    entry('g1', 120, 'graphs', 'intermediate'),
    entry('g1', 120, 'graphs', 'intermediate'), // duplicate idempotency key ignored
  ];
  const rank = computeContributorRank({ entries, verifiedReviewsCount: 0 });
  assert.equal(rank.totalPoints, 120);
  const graphs = rank.specializations.find((s) => s.id === 'graphs')!;
  const parallel = rank.specializations.find((s) => s.id === 'parallel')!;
  assert.equal(graphs.level, 2);
  assert.equal(parallel.level, 0);
});

test('quest creation and review rules enforce rank, domain scoping, and anti-self-review', () => {
  assert.equal(canCreateQuestForDifficulty('recruit', 'beginner').ok, false);
  assert.equal(canCreateQuestForDifficulty('engineer', 'beginner').ok, true);
  assert.equal(canCreateQuestForDifficulty('engineer', 'intermediate').ok, false);
  assert.equal(canCreateQuestForDifficulty('specialist', 'intermediate').ok, true);
  assert.equal(canCreateQuestForDifficulty('architect', 'advanced').ok, true);

  // Self-review always blocked
  assert.equal(
    canReviewNysorSubmission({
      reviewerUserId: 'u1',
      submitterUserId: 'u1',
      questCreatorUserId: 'u2',
      reviewerRank: 'steward',
      reviewerSpecLevel: 4,
      reviewerPlatformRole: 'admin',
      reviewTier: 'peer_and_mod',
      currentStatus: 'submitted',
    }).ok,
    false,
  );

  // Architect with Lv. 0 in parallel CANNOT review parallel domain_specialist quest
  assert.equal(
    canReviewNysorSubmission({
      reviewerUserId: 'arch-graphs',
      submitterUserId: 'dev1',
      questCreatorUserId: 'arch2',
      reviewerRank: 'architect',
      reviewerSpecLevel: 0,
      reviewerPlatformRole: 'user',
      reviewTier: 'domain_specialist',
      currentStatus: 'submitted',
    }).ok,
    false,
  );

  // Specialist with Lv. 2 in parallel CAN review parallel domain_specialist quest
  assert.equal(
    canReviewNysorSubmission({
      reviewerUserId: 'spec-parallel',
      submitterUserId: 'dev1',
      questCreatorUserId: 'arch2',
      reviewerRank: 'specialist',
      reviewerSpecLevel: 2,
      reviewerPlatformRole: 'user',
      reviewTier: 'domain_specialist',
      currentStatus: 'submitted',
    }).ok,
    true,
  );

  // Architect cannot unilaterally approve a maintainer-tier quest
  assert.equal(
    canReviewNysorSubmission({
      reviewerUserId: 'arch1',
      submitterUserId: 'dev1',
      questCreatorUserId: 'arch1',
      reviewerRank: 'architect',
      reviewerSpecLevel: 4,
      reviewerPlatformRole: 'user',
      reviewTier: 'maintainer',
      currentStatus: 'submitted',
    }).ok,
    false,
  );
});

test('non-sensitive rooms stay readable to Recruits while Steward room stays restricted', () => {
  const archRoom = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === 'architecture-council')!;
  const stewardRoom = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === 'steward-notes')!;

  assert.equal(canReadRoom(archRoom, 'recruit'), true);
  assert.equal(canPostInRoom(archRoom, 'recruit').ok, false);
  assert.equal(canPostInRoom(archRoom, 'architect').ok, true);

  assert.equal(canReadRoom(stewardRoom, 'engineer'), false);
  assert.equal(canReadRoom(stewardRoom, 'principal'), true);
});

test('resolveLobbyPermissions fails closed on missing, null, or malformed payloads', () => {
  const cases: unknown[] = [
    undefined,
    null,
    false,
    'admin',
    {},
    { canCreateBeginner: 'true', canCreateIntermediate: 1, canCreateAdvanced: {}, canDecompose: [] },
    { rooms: 'not-an-array' },
  ];
  for (const input of cases) {
    const resolved = resolveLobbyPermissions(input);
    assert.deepEqual(resolved, DENIED_LOBBY_PERMISSIONS);
    assert.equal(resolved.canCreateBeginner, false);
    assert.equal(resolved.canCreateIntermediate, false);
    assert.equal(resolved.canCreateAdvanced, false);
    assert.equal(resolved.canDecompose, false);
    assert.deepEqual(resolved.rooms, []);
    assert.equal(canAuthorAnyLobbyQuest(input), false);
  }
});

test('resolveLobbyPermissions preserves explicit boolean permissions and room rules', () => {
  const partial = resolveLobbyPermissions({
    canCreateBeginner: true,
    rooms: [
      { id: 'field-engineering', canRead: true, canPost: { ok: true } },
      { id: 'steward-notes', canRead: 'true', canPost: { ok: 'true', reason: 123 } },
      { id: 'unknown-room', canRead: true, canPost: { ok: true } },
      null,
      { id: 42, canRead: true, canPost: { ok: true } },
    ],
  });
  assert.equal(partial.canCreateBeginner, true);
  assert.equal(partial.canCreateIntermediate, false);
  assert.equal(partial.canCreateAdvanced, false);
  assert.equal(partial.canDecompose, false);
  assert.equal(canAuthorAnyLobbyQuest(partial), true);
  assert.deepEqual(partial.rooms, [
    { id: 'field-engineering', canRead: true, canPost: { ok: true, reason: undefined } },
    { id: 'steward-notes', canRead: false, canPost: { ok: false, reason: undefined } },
  ]);
});

test('buildLobbyPermissions derives rank and role gates accurately', () => {
  const recruit = buildLobbyPermissions('recruit', 'user');
  assert.equal(recruit.canCreateBeginner, false);
  assert.equal(recruit.canCreateIntermediate, false);
  assert.equal(recruit.canCreateAdvanced, false);
  assert.equal(recruit.canDecompose, false);
  assert.equal(recruit.rooms.find((r) => r.id === 'steward-notes')?.canRead, false);

  const engineer = buildLobbyPermissions('engineer', 'user');
  assert.equal(engineer.canCreateBeginner, true);
  assert.equal(engineer.canCreateIntermediate, false);
  assert.equal(engineer.canCreateAdvanced, false);
  assert.equal(engineer.canDecompose, false);

  const architect = buildLobbyPermissions('architect', 'user');
  assert.equal(architect.canCreateBeginner, true);
  assert.equal(architect.canCreateIntermediate, true);
  assert.equal(architect.canCreateAdvanced, true);
  assert.equal(architect.canDecompose, true);

  const adminRecruit = buildLobbyPermissions('recruit', 'admin');
  assert.equal(adminRecruit.canCreateBeginner, true);
  assert.equal(adminRecruit.canCreateIntermediate, true);
  assert.equal(adminRecruit.canCreateAdvanced, true);
  assert.equal(adminRecruit.canDecompose, true);
  assert.equal(adminRecruit.rooms.find((r) => r.id === 'steward-notes')?.canRead, true);
  assert.equal(adminRecruit.rooms.find((r) => r.id === 'steward-notes')?.canPost.ok, true);
});

test('rank, specialization, and string-list helpers handle unknown values safely', () => {
  assert.equal(getNysorRankLabel('engineer'), 'Engineer');
  assert.equal(getNysorRankLabel('unknown-rank'), 'Recruit');
  assert.equal(getNysorRankLabel(undefined), 'Recruit');

  assert.equal(getNysorSpecializationMeta('graphs').id, 'graphs');
  assert.equal(typeof getNysorSpecializationMeta('nonexistent').label, 'string');

  assert.deepEqual(normalizeLobbyStringList('line 1\n\nline 2\r\nline 3'), ['line 1', 'line 2', 'line 3']);
  assert.deepEqual(normalizeLobbyStringList([' a ', '', 'b', 123]), ['a', 'b']);
  assert.deepEqual(normalizeLobbyStringList(null), []);
  assert.deepEqual(normalizeLobbyStringList(undefined), []);
});

