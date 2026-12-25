import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canCreatorSubmitToChallenge,
  canTransitionChallengeStatus,
  computeExplainableSkillMatch,
  hasGuildPermission,
  isValidOptionalHttpUrl,
  validateRewardAllocation,
} from './ecosystemPlatform.ts';

test('challenge lifecycle enforces valid state transitions and admin overrides', () => {
  assert.equal(canTransitionChallengeStatus('draft', 'open'), true);
  assert.equal(canTransitionChallengeStatus('draft', 'completed'), false);
  assert.equal(canTransitionChallengeStatus('open', 'review'), true);
  assert.equal(canTransitionChallengeStatus('review', 'completed'), true);
  assert.equal(canTransitionChallengeStatus('completed', 'disputed'), true);
  assert.equal(canTransitionChallengeStatus('cancelled', 'open'), false);
  assert.equal(canTransitionChallengeStatus('cancelled', 'open', true), true);
});

test('creators cannot participate as solvers in their own challenge', () => {
  assert.equal(canCreatorSubmitToChallenge('u-creator', 'u-creator'), false);
  assert.equal(canCreatorSubmitToChallenge('u-creator', 'u-solver'), true);
});

test('reward allocation validates totals, positivity, and rejects duplicate users', () => {
  assert.equal(validateRewardAllocation(300, []).ok, true);
  assert.equal(
    validateRewardAllocation(300, [
      { username: 'alice', points: 200 },
      { username: 'bob', points: 100 },
    ]).ok,
    true,
  );
  assert.equal(
    validateRewardAllocation(300, [
      { username: 'alice', points: 150 },
      { username: 'bob', points: 100 },
    ]).ok,
    false,
  );
  assert.equal(
    validateRewardAllocation(200, [
      { username: 'alice', points: 100 },
      { username: 'Alice', points: 100 },
    ]).ok,
    false,
  );
  assert.equal(
    validateRewardAllocation(200, [{ username: 'alice', points: 0 }]).ok,
    false,
  );
});

test('guild role permissions enforce hierarchy strictly', () => {
  assert.equal(hasGuildPermission('owner', 'manage_guild'), true);
  assert.equal(hasGuildPermission('admin', 'manage_members'), true);
  assert.equal(hasGuildPermission('moderator', 'manage_members'), false);
  assert.equal(hasGuildPermission('moderator', 'enter_challenge'), true);
  assert.equal(hasGuildPermission('recruiter', 'invite'), true);
  assert.equal(hasGuildPermission('member', 'invite'), false);
  assert.equal(hasGuildPermission('member', 'view_private'), true);
  assert.equal(hasGuildPermission(null, 'view_private'), false);
});

test('explainable skill match provides transparent human-readable reasons', () => {
  const match = computeExplainableSkillMatch(
    ['TypeScript', 'Rust', 'SQL'],
    ['typescript', 'Go', 'SQL'],
    { availability: 'open', verifiedCount: 2, starsCount: 4, rewardPoints: 300 },
  );
  assert.deepEqual(match.matchedSkills, ['TypeScript', 'SQL']);
  assert.ok(match.score >= 70);
  assert.ok(match.reasons.some((r) => r.includes('Matches 2 of your skills')));
  assert.ok(match.reasons.some((r) => r.includes('verified contribution')));
});

test('URL validation blocks unsafe schemes', () => {
  assert.equal(isValidOptionalHttpUrl(undefined), true);
  assert.equal(isValidOptionalHttpUrl(''), true);
  assert.equal(isValidOptionalHttpUrl('https://github.com/cold-owl/Nexwork'), true);
  assert.equal(isValidOptionalHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidOptionalHttpUrl('data:text/html,<script>alert(1)</script>'), false);
});
