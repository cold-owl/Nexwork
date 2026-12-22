import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAMING_SEPARATION_INVARIANTS,
  canReviewMissionSubmission,
  computePlayerProgression,
  evaluateGamingAchievements,
  type GamingPointEntry,
} from './ecoGaming';

test('gaming points stay strictly separate from money, credits, and professional reputation', () => {
  assert.equal(GAMING_SEPARATION_INVARIANTS.redeemableAsCash, false);
  assert.equal(GAMING_SEPARATION_INVARIANTS.convertsToCredits, false);
  assert.equal(GAMING_SEPARATION_INVARIANTS.affectsProfessionalReputation, false);
  assert.equal(GAMING_SEPARATION_INVARIANTS.purchasableWithCredits, false);
  assert.equal(GAMING_SEPARATION_INVARIANTS.purchasableWithMoney, false);
});

test('player progression deduplicates idempotency keys and computes levels and tracks accurately', () => {
  const e1: GamingPointEntry = {
    id: 'gp-1',
    userId: 'u1',
    delta: 120,
    track: 'nysor',
    seasonId: GAMING_SEPARATION_INVARIANTS.currentSeasonId,
    missionId: 'm1',
    submissionId: 's1',
    reason: 'Nysor IR test mission',
    idempotencyKey: 'mission:s1',
    createdAt: '2026-12-20T10:00:00Z',
  };
  const e2: GamingPointEntry = {
    id: 'gp-2',
    userId: 'u1',
    delta: 140,
    track: 'engineering',
    seasonId: 'season-2026-q3',
    missionId: 'm2',
    submissionId: 's2',
    reason: 'Earlier season mission',
    idempotencyKey: 'mission:s2',
    createdAt: '2026-09-10T10:00:00Z',
  };
  // Duplicate idempotency key should be ignored
  const dup: GamingPointEntry = { ...e1, id: 'gp-dup' };

  const prog = computePlayerProgression([e1, e2, dup]);
  assert.equal(prog.totalPoints, 260);
  assert.equal(prog.seasonPoints, 120);
  assert.equal(prog.level, 3);
  assert.equal(prog.levelTitle, 'Contributor');
  assert.equal(prog.pointsByTrack.nysor, 120);
  assert.equal(prog.pointsByTrack.engineering, 140);

  const achs = evaluateGamingAchievements({
    acceptedSubmissions: 2,
    acceptedNysorSubmissions: 1,
    teamMissionsJoined: 0,
    totalPoints: prog.totalPoints,
    level: prog.level,
  });
  assert.equal(achs.find((a) => a.id === 'nysor_graph_explorer')?.earned, true);
  assert.equal(achs.find((a) => a.id === 'level_three_builder')?.earned, true);
  assert.equal(achs.find((a) => a.id === 'team_player')?.earned, false);
});

test('submission review blocks non-moderators, self-review, and double-acceptance', () => {
  assert.equal(
    canReviewMissionSubmission({ reviewerUserId: 'u1', submitterUserId: 'u2', reviewerRole: 'user', currentStatus: 'submitted' }).ok,
    false,
  );
  assert.equal(
    canReviewMissionSubmission({ reviewerUserId: 'u1', submitterUserId: 'u1', reviewerRole: 'admin', currentStatus: 'submitted' }).ok,
    false,
  );
  assert.equal(
    canReviewMissionSubmission({ reviewerUserId: 'mod1', submitterUserId: 'u2', reviewerRole: 'moderator', currentStatus: 'accepted' }).ok,
    false,
  );
  assert.equal(
    canReviewMissionSubmission({ reviewerUserId: 'mod1', submitterUserId: 'u2', reviewerRole: 'moderator', currentStatus: 'submitted' }).ok,
    true,
  );
});
