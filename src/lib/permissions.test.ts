import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canApproveContribution,
  canArchiveProject,
  canDeleteTask,
  canEditContent,
  canEditProject,
  canEditTask,
  canManageMembers,
  canManageMilestones,
  canRemoveMember,
} from './permissions.ts';
import { sanitizeRedirectPath } from './validation.ts';
import type { ProjectMember } from '../types/domain.ts';

function member(role: ProjectMember['role'], status: ProjectMember['membershipStatus'] = 'active'): ProjectMember {
  return {
    id: 'm1',
    projectId: 'p1',
    userId: 'u1',
    username: 'user-1',
    displayName: 'User One',
    role,
    membershipStatus: status,
    skills: [],
    joinedAt: '2026-01-01T00:00:00Z',
  };
}

test('permission helpers enforce role hierarchy and owner protection', () => {
  const owner = member('owner');
  const maint = member('maintainer');
  const pendingMaint = member('maintainer', 'pending');
  const contrib = member('contributor');

  assert.equal(canEditProject(owner), true);
  assert.equal(canEditProject(maint), true);
  assert.equal(canEditProject(pendingMaint), false);
  assert.equal(canEditProject(contrib), false);
  assert.equal(canEditProject(null, 'admin'), true);

  assert.equal(canArchiveProject('owner-1', 'owner-1'), true);
  assert.equal(canArchiveProject('owner-1', 'other-1'), false);
  assert.equal(canArchiveProject('owner-1', 'admin-1', 'admin'), true);

  assert.equal(canManageMembers(owner), true);
  assert.equal(canManageMembers(maint), true);
  assert.equal(canManageMembers(contrib), false);

  assert.equal(canManageMilestones(owner), true);
  assert.equal(canManageMilestones(maint), true);
  assert.equal(canManageMilestones(contrib), false);

  assert.equal(canDeleteTask(owner, 'u1', 'u2'), true);
  assert.equal(canDeleteTask(maint, 'u1', 'u2'), true);
  assert.equal(canDeleteTask(contrib, 'u1', 'u1'), true);
  assert.equal(canDeleteTask(contrib, 'u1', 'u2'), false);

  assert.equal(canRemoveMember(owner, 'contributor'), true);
  assert.equal(canRemoveMember(maint, 'owner'), false);
  assert.equal(canRemoveMember(null, 'owner', 'admin'), false);

  assert.equal(canEditTask(contrib, 'u1', 'u1'), true);
  assert.equal(canEditTask(contrib, 'u1', 'u2'), false);
  assert.equal(canEditTask(maint, 'u1', 'u2'), true);

  assert.equal(canEditContent('u1', 'u1'), true);
  assert.equal(canEditContent('u1', 'u2'), false);
  assert.equal(canEditContent('u1', 'u2', maint), true);
  assert.equal(canEditContent('u1', 'u2', null, 'admin'), true);

  assert.equal(canApproveContribution(owner, 'owner-id', 'owner-id'), false);
  assert.equal(canApproveContribution(owner, 'owner-id', 'contrib-id'), true);
  assert.equal(canApproveContribution(contrib, 'contrib-id', 'other-id'), false);
});

test('sanitizeRedirectPath blocks open redirects and permits safe relative paths', () => {
  assert.equal(sanitizeRedirectPath('/discover?tech=Rust'), '/discover?tech=Rust');
  assert.equal(sanitizeRedirectPath('/projects/kestrel'), '/projects/kestrel');
  assert.equal(sanitizeRedirectPath('https://evil.example/phish'), '/dashboard');
  assert.equal(sanitizeRedirectPath('//evil.example/phish'), '/dashboard');
  assert.equal(sanitizeRedirectPath('javascript:alert(1)'), '/dashboard');
  assert.equal(sanitizeRedirectPath('/\\evil.example'), '/dashboard');
  assert.equal(sanitizeRedirectPath(null, '/'), '/');
  assert.equal(sanitizeRedirectPath(''), '/dashboard');
});
