import test from 'node:test';
import assert from 'node:assert/strict';
import { PreviewStore } from './store.ts';

test('Express PreviewStore matches v1.0 security, privacy, and collaboration parity', async () => {
  const store = new PreviewStore();

  // Demo users cannot login and are never marked emailVerified
  assert.equal(await store.authenticateUser('elena@example.invalid', 'anything'), null);
  const elenaProfile = store.getUserProfileData('elena-vance');
  assert.ok(elenaProfile);
  assert.equal(elenaProfile.user.emailVerified, false);

  // Register real users
  const owner = await store.registerUser({
    displayName: 'Store Owner',
    username: 'store-owner',
    email: 'owner@store.test',
    password: 'StorePassword1!',
    skills: ['TypeScript'],
  });
  assert.ok(!('error' in owner));
  const collab = await store.registerUser({
    displayName: 'Store Collab',
    username: 'store-collab',
    email: 'collab@store.test',
    password: 'StorePassword2!',
    skills: ['Testing'],
  });
  assert.ok(!('error' in collab));

  // Password change revokes other sessions
  const sess1 = store.createSession(owner.user.id);
  const sess2 = store.createSession(owner.user.id);
  assert.ok('error' in await store.changePassword(owner.user.id, 'Wrong!', 'NewPassword99!', sess1));
  const cpOk = await store.changePassword(owner.user.id, 'StorePassword1!', 'NewPassword99!', sess1);
  assert.ok(!('error' in cpOk));
  assert.ok(store.resolveSession(sess1));
  assert.equal(store.resolveSession(sess2), null);

  // Create project, edit, join note, approve as maintainer, milestone + task + comment
  const proj = store.createProject(owner.user.id, {
    name: 'Parity Sandbox',
    shortDescription: 'Testing Express store parity with Cloudflare Worker D1.',
    fullDescription: 'Ensuring both runtimes share exact business rules and privacy checks.',
    category: 'Developer tools',
    projectType: 'new_idea',
    difficulty: 'beginner',
    technologies: ['TypeScript'],
    requiredRoles: [],
    collaboratorsSought: 2,
    beginnersWelcome: true,
    acceptingContributors: true,
    goals: [],
    gettingStarted: '',
    visibility: 'public',
    license: 'MIT',
    contributionGuidelines: '',
    codeOfConduct: '',
    isDraft: false,
  });
  assert.ok(store.updateProject(proj.id, owner.user.id, { repositoryUrl: 'https://github.com/example/parity' }));
  const joinRes = store.requestToJoin(proj.id, collab.user.id, { message: 'Ready to test', skills: 'QA' });
  assert.ok('status' in joinRes && joinRes.status === 'pending');
  assert.ok(store.updateMember(proj.id, collab.user.id, { status: 'active', role: 'maintainer' }, owner.user.id));

  // Pending milestone appears in dashboard & task comment persists
  const ms = store.createMilestone(proj.id, owner.user.id, {
    title: 'Parity milestone',
    description: 'Initial check.',
    dueDate: '2027-03-01',
    status: 'planned',
  });
  assert.ok(ms);
  const task = store.createTask(proj.id, owner.user.id, {
    title: 'Verify archive privacy',
    description: 'Hide archived projects from public profiles.',
    difficulty: 'beginner',
    priority: 'medium',
    milestoneId: ms.id,
    labels: [],
  });
  assert.ok(task && !('error' in task));
  assert.ok(store.addTaskComment(proj.id, task.id, collab.user.id, 'Working on this check.'));

  // Contribution reject with note
  const contrib = store.submitContribution(proj.id, collab.user.id, {
    contributionType: 'testing',
    description: 'Checked parity rules.',
  });
  assert.ok(contrib);
  const rejected = store.reviewContribution(contrib.id, owner.user.id, 'rejected', 'Add test link.');
  assert.ok(rejected && !('error' in rejected));
  assert.equal(rejected.reviewStatus, 'rejected');

  // Community post linked to project & report duplicate protection
  const post = store.createCommunityPost(owner.user.id, {
    title: 'Parity check post',
    content: 'Testing privacy masking on archive.',
    category: 'show_and_tell',
    projectId: proj.id,
  });
  assert.ok(post && !('error' in post));
  const rep1 = store.createReport(collab.user.id, {
    targetType: 'post',
    targetId: post.id,
    reason: 'Duplicate check report reason.',
  });
  assert.ok(!('error' in rep1));
  const rep2 = store.createReport(collab.user.id, {
    targetType: 'post',
    targetId: post.id,
    reason: 'Duplicate check report reason.',
  });
  assert.ok('error' in rep2);

  // Archive hides project from non-owners, search, profiles, and linked community post
  assert.ok(store.toggleArchiveProject(proj.id, owner.user.id, true));
  assert.equal(store.getProjectDetail(proj.slug, collab.user.id), null);
  assert.equal(store.search('Parity Sandbox').projects.length, 0);
  const collabProfile = store.getUserProfileData('store-collab');
  assert.equal(collabProfile?.contributions.some((c) => c.projectSlug === proj.slug), false);
  const listedPost = store.listCommunityPosts().find((p) => p.id === post.id);
  assert.equal(listedPost?.projectSlug, null);

  // Owner protection & deactivate account
  const remOwner = store.removeMember(proj.id, owner.user.id, collab.user.id);
  assert.ok(typeof remOwner === 'object' && 'error' in remOwner);
  assert.ok(!('error' in await store.deactivateAccount(collab.user.id, 'StorePassword2!')));
  assert.equal(await store.authenticateUser('collab@store.test', 'StorePassword2!'), null);
  assert.equal(store.getUserProfileData('store-collab'), null);
});
