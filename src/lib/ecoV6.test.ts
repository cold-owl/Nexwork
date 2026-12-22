import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionQualification,
  compareSemver,
  isApiCompatible,
  validateExtensionManifest,
} from './ecoExtensions';
import {
  CREDIT_POLICY,
  computeBalanceFromLedger,
  validateNewLedgerEntry,
  type CreditLedgerRecord,
} from './ecoCredits';
import {
  canTransitionCloudWorkspace,
  getCloudProviderRegistry,
  validateCloudGuardrails,
} from './ecoCloud';

test('extension manifest validator enforces trust boundaries, semver, safe URLs, and secret guards', () => {
  const valid = validateExtensionManifest({
    slug: 'milestone-checklists',
    name: 'Milestone Checklists',
    kind: 'workflow_template',
    version: '1.0.0',
    summary: 'Structured checklists for scoping milestones and release reviews.',
    description: 'Pure declarative milestone templates for open-source teams turning ideas into maintained software.',
    license: 'MIT',
    repositoryUrl: 'https://github.com/example/milestone-checklists',
    permissions: ['read:public_projects'],
    dependencies: [],
    minDraftworkApiVersion: '1.0.0',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.highestRisk, 'low');

  const boundaryViolation = validateExtensionManifest({
    slug: 'sneaky-widget',
    name: 'Sneaky Widget',
    kind: 'ui_widget',
    version: '0.1.0',
    summary: 'Attempts to declare Nysor compute access inside a UI widget.',
    description: 'UI widgets must never gain high-risk runtime permissions inside Draftwork Core.',
    license: 'MIT',
    permissions: ['compute:nysor_runtime'],
    dependencies: [],
    minDraftworkApiVersion: '1.0.0',
  });
  assert.equal(boundaryViolation.ok, false);
  assert.ok(boundaryViolation.errors.some((e) => e.includes('cannot declare')));

  const badUrlAndSecret = validateExtensionManifest({
    slug: 'bad-manifest',
    name: 'Bad Manifest',
    kind: 'integration_adapter',
    version: '1.0.0',
    summary: 'Contains invalid scheme and embedded token pattern.',
    description: 'Key leak test sk-1234567890abcdefghijklmnop should be blocked immediately.',
    license: 'MIT',
    repositoryUrl: 'javascript:alert(1)',
    permissions: ['network:external_api'],
    dependencies: [{ slug: 'bad-manifest', versionRange: '^1.0.0' }],
    minDraftworkApiVersion: '1.0.0',
  });
  assert.equal(badUrlAndSecret.ok, false);
  assert.ok(badUrlAndSecret.errors.some((e) => e.includes('http:// or https://')));
  assert.ok(badUrlAndSecret.errors.some((e) => e.includes('depend on itself')));
  assert.ok(badUrlAndSecret.errors.some((e) => e.includes('API key or token')));

  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(isApiCompatible('1.0.0', '1.0.0'), true);
  assert.equal(isApiCompatible('2.0.0', '1.0.0'), false);
});

test('qualification ladder prevents creator self-verification and enforces sequential transitions', () => {
  assert.equal(
    canTransitionQualification({ from: 'submitted', to: 'listed', actorRole: 'user' }).ok,
    true,
  );
  assert.equal(
    canTransitionQualification({ from: 'listed', to: 'verified', actorRole: 'user' }).ok,
    false,
  );
  assert.equal(
    canTransitionQualification({ from: 'submitted', to: 'featured', actorRole: 'admin' }).ok,
    false,
  );
  assert.equal(
    canTransitionQualification({ from: 'listed', to: 'verified', actorRole: 'moderator' }).ok,
    true,
  );
  assert.equal(
    canTransitionQualification({ from: 'verified', to: 'featured', actorRole: 'admin' }).ok,
    true,
  );
});

test('credits ledger enforces integer append-only accounting, idempotency, caps, and non-negative balance', () => {
  assert.equal(CREDIT_POLICY.directCashEquivalent, false);
  assert.equal(CREDIT_POLICY.reputationPurchasable, false);

  const earn1: CreditLedgerRecord = {
    id: 'cl-1',
    userId: 'u1',
    kind: 'earn',
    delta: 40,
    reason: 'verified_contribution',
    referenceType: 'contribution',
    referenceId: 'contrib-1',
    note: 'Approved code contribution',
    idempotencyKey: 'contrib:contrib-1',
    reversesEntryId: null,
    createdByUserId: 'u1',
    createdAt: '2026-12-22T09:00:00Z',
  };

  // Duplicate idempotency key rejected
  const dup = validateNewLedgerEntry({
    existingEntries: [earn1],
    candidate: { ...earn1 },
    nowIso: '2026-12-22T09:05:00Z',
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.status, 409);

  // Overspend rejected
  const overspend = validateNewLedgerEntry({
    existingEntries: [earn1],
    candidate: {
      userId: 'u1',
      kind: 'spend',
      delta: -60,
      reason: 'tool_access',
      referenceType: 'tool',
      referenceId: 'tool_access_monthly',
      note: 'Too expensive',
      idempotencyKey: 'spend:tool-1',
      reversesEntryId: null,
      createdByUserId: 'u1',
    },
    nowIso: '2026-12-22T09:05:00Z',
  });
  assert.equal(overspend.ok, false);
  if (!overspend.ok) assert.equal(overspend.status, 409);

  // Valid spend succeeds & balances cleanly
  const spend1: CreditLedgerRecord = {
    id: 'cl-2',
    userId: 'u1',
    kind: 'spend',
    delta: -30,
    reason: 'tool_access',
    referenceType: 'tool',
    referenceId: 'tool_access_monthly',
    note: 'Optional bundle',
    idempotencyKey: 'spend:tool-ok',
    reversesEntryId: null,
    createdByUserId: 'u1',
    createdAt: '2026-12-22T09:10:00Z',
  };
  const balanced = computeBalanceFromLedger([earn1, spend1]);
  assert.equal(balanced.invariantOk, true);
  assert.equal(balanced.available, 10);
  assert.equal(balanced.totalEarned, 40);
  assert.equal(balanced.totalSpent, 30);

  // Daily earn cap enforced
  const overCap = validateNewLedgerEntry({
    existingEntries: [earn1],
    candidate: {
      userId: 'u1',
      kind: 'earn',
      delta: CREDIT_POLICY.dailyEarnCap,
      reason: 'verified_contribution',
      referenceType: 'contribution',
      referenceId: 'contrib-2',
      note: 'Exceeds daily cap',
      idempotencyKey: 'contrib:contrib-2',
      reversesEntryId: null,
      createdByUserId: 'u1',
    },
    nowIso: '2026-12-22T09:15:00Z',
  });
  assert.equal(overCap.ok, false);
  if (!overCap.ok) assert.equal(overCap.status, 429);
});

test('cloud guardrails enforce hard limits, valid transitions, and honest unconfigured providers', () => {
  const ok = validateCloudGuardrails({
    maxSessionMinutes: 120,
    idleAutoShutdownMinutes: 20,
    storageQuotaGb: 10,
    hardCreditCap: 200,
    unlimitedPlan: false,
  });
  assert.equal(ok.ok, true);

  const bad = validateCloudGuardrails({
    maxSessionMinutes: 1000,
    idleAutoShutdownMinutes: 2,
    storageQuotaGb: 200,
    hardCreditCap: 5,
    unlimitedPlan: false,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 4);

  assert.equal(canTransitionCloudWorkspace('requested', 'provisioning'), true);
  assert.equal(canTransitionCloudWorkspace('terminated', 'running'), false);

  const providers = getCloudProviderRegistry({});
  assert.equal(providers.every((p) => p.configured === false), true);
  assert.equal(providers.find((p) => p.id === 'windows_licensed')?.status, 'deferred_licensing');
});
