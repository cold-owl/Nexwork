import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReputationBreakdown,
  computeLearningPlanProgress,
  normalizePostTags,
  rankRelatedPosts,
} from './v3CommunityMentorship.ts';
import {
  canManageOrganization,
  canTransferOrgOwnership,
  canTransitionOpportunityStatus,
  explainTalentMatch,
} from './v3OrgsOpportunities.ts';
import {
  AI_CAPABILITY_REGISTRY,
  computeWebhookBackoffSeconds,
  generateScopedApiKey,
  simulateAutomationDryRun,
} from './v3AiAutomation.ts';
import { t } from './i18n.ts';

test('workstream 1 & 2: reputation, tags, related posts, learning plan progress', () => {
  const rep = buildReputationBreakdown({
    maintainerApprovedContributions: 2,
    acceptedAnswers: 1,
    publishedPosts: 3,
    selfReportedContributions: 4,
  });
  assert.ok(rep.summary.includes('2 maintainer-approved'));
  assert.ok(rep.summary.includes('1 accepted answer'));

  assert.deepEqual(normalizePostTags('Rust, rust, Web-Platform, Bad!!Tag'), ['rust', 'web-platform', 'bad-tag']);
  assert.equal(computeLearningPlanProgress([{ completed: true }, { completed: false }]), 50);
  assert.equal(computeLearningPlanProgress([]), 0);

  const related = rankRelatedPosts(
    { id: '1', category: 'technical', title: 'Workers D1 tuning', content: 'Optimizing sqlite indexes' },
    [
      { id: '1', category: 'technical', title: 'Workers D1 tuning', content: 'Optimizing sqlite indexes' },
      { id: '2', category: 'technical', title: 'SQLite indexing tips', content: 'Query plan tips' },
      { id: '3', category: 'general', title: 'Welcome post', content: 'Hello everyone' },
    ]
  );
  assert.equal(related[0].id, '2');
});

test('workstream 3 & 4: org RBAC, opportunity lifecycle, consent talent matching', () => {
  assert.equal(canManageOrganization('owner'), true);
  assert.equal(canManageOrganization('admin'), true);
  assert.equal(canManageOrganization('member'), false);
  assert.equal(canTransferOrgOwnership('owner'), true);
  assert.equal(canTransferOrgOwnership('admin'), false);

  assert.equal(canTransitionOpportunityStatus('draft', 'published'), true);
  assert.equal(canTransitionOpportunityStatus('archived', 'published'), false);

  const match = explainTalentMatch({
    requiredSkills: ['TypeScript', 'Cloudflare'],
    declaredSkills: ['typescript', 'react'],
    verifiedContributionCount: 0,
  });
  assert.deepEqual(match.matchedSkills, ['typescript']);
  assert.ok(match.explanation.includes('self-reported'));
});

test('workstream 5 & 6: 20 AI capabilities, scoped API key hashing, webhook backoff, dry-run', async () => {
  assert.equal(AI_CAPABILITY_REGISTRY.length, 20);
  assert.ok(AI_CAPABILITY_REGISTRY.every((c) => c.reviewRequired));

  const key = await generateScopedApiKey();
  assert.ok(key.plaintextKey.startsWith('dw_live_'));
  assert.equal(key.keyHash.length, 64);
  assert.notEqual(key.plaintextKey, key.keyHash);

  assert.equal(computeWebhookBackoffSeconds(1), 30);
  assert.equal(computeWebhookBackoffSeconds(2), 60);

  const dryRun = simulateAutomationDryRun({
    name: 'Stale review alert',
    triggerEvent: 'contribution_submitted',
    actionType: 'notify_maintainers',
    isEnabled: true,
    requireConfirmation: true,
  });
  assert.equal(dryRun.wouldExecute, true);
  assert.ok(dryRun.summary.includes('[Dry run]'));
  assert.equal(t('nav.community'), 'Community');
});
