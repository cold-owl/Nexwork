import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canApproveContribution,
  canEditTask,
  canManageMembers,
  evaluateMaturityLevel,
} from './permissions';

test('only active owners or maintainers can manage members', () => {
  assert.equal(canManageMembers({ role: 'owner', membershipStatus: 'active' }), true);
  assert.equal(canManageMembers({ role: 'maintainer', membershipStatus: 'active' }), true);
  assert.equal(canManageMembers({ role: 'maintainer', membershipStatus: 'pending' }), false);
  assert.equal(canManageMembers({ role: 'contributor', membershipStatus: 'active' }), false);
  assert.equal(canManageMembers(null), false);
});

test('contributors cannot self-approve their own contributions', () => {
  assert.equal(
    canApproveContribution({ role: 'owner', membershipStatus: 'active' }, 'u1', 'u1'),
    false,
  );
  assert.equal(
    canApproveContribution({ role: 'maintainer', membershipStatus: 'active' }, 'u2', 'u1'),
    true,
  );
  assert.equal(
    canApproveContribution({ role: 'contributor', membershipStatus: 'active' }, 'u2', 'u1'),
    false,
  );
});

test('assigned active contributor can update their own task', () => {
  assert.equal(canEditTask({ role: 'contributor', membershipStatus: 'active' }, 'u3', 'u3'), true);
  assert.equal(canEditTask({ role: 'contributor', membershipStatus: 'active' }, 'u3', 'u4'), false);
  assert.equal(canEditTask({ role: 'owner', membershipStatus: 'active' }, 'u1', 'u4'), true);
});

test('maturity depends on engineering governance rather than popularity', () => {
  assert.equal(
    evaluateMaturityLevel({
      hasRepository: false,
      activeMaintainerCount: 1,
      hasContributionGuidelines: false,
      hasCodeOfConduct: false,
      completedMilestoneCount: 0,
      openOrCompletedTaskCount: 0,
      contributorCount: 100,
    }),
    'idea',
  );

  assert.equal(
    evaluateMaturityLevel({
      hasRepository: true,
      activeMaintainerCount: 2,
      hasContributionGuidelines: true,
      hasCodeOfConduct: true,
      completedMilestoneCount: 1,
      openOrCompletedTaskCount: 2,
      contributorCount: 2,
    }),
    'established',
  );
});
