import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_INTERACTION_MODES,
  CAPABILITY_REGISTRY,
  CLOUD_ENVIRONMENT_SPECS,
  ENTITY_RATING_RUBRICS,
  EXPERIENCE_PROFILE_PRESETS,
  EXTENSION_QUALIFICATION_TIERS,
  createUnconfiguredNysorAdapter,
  isCreditDirectCashEquivalent,
  isReputationPurchasable,
  resolveExperienceProfile,
  validateRatingActor,
} from './ecosystem';

test('capability registry keeps core enabled and separates availability honestly', () => {
  const core = CAPABILITY_REGISTRY.filter((c) => c.isCore);
  assert.ok(core.length >= 1);
  assert.equal(core[0].id, 'projects');
  assert.equal(core[0].availability, 'live_core');

  const nysor = CAPABILITY_REGISTRY.find((c) => c.id === 'nysor_engine');
  assert.ok(nysor);
  assert.equal(nysor.availability, 'optional_unconfigured');
  assert.equal(nysor.defaultEnabled, false);

  const ai = CAPABILITY_REGISTRY.find((c) => c.id === 'ai_assistant');
  assert.ok(ai);
  assert.equal(ai.availability, 'optional_unconfigured');
  assert.equal(ai.defaultEnabled, false);
});

test('experience profiles never disable core modules or grant privileged access', () => {
  const resolved = resolveExperienceProfile({
    profileId: 'custom',
    customCapabilities: ['unknown_hack', 'mentorship'],
    aiMode: 'manual',
  });
  assert.equal(resolved.grantsPrivilegedAccess, false);
  assert.ok(resolved.enabledCapabilities.includes('projects'));
  assert.ok(resolved.enabledCapabilities.includes('mentorship'));
  assert.ok(!resolved.enabledCapabilities.includes('unknown_hack' as never));

  for (const preset of EXPERIENCE_PROFILE_PRESETS) {
    const p = resolveExperienceProfile({ profileId: preset.id });
    assert.ok(p.enabledCapabilities.includes('projects'));
    assert.equal(p.grantsPrivilegedAccess, false);
  }
});

test('qualification tiers keep listed distinct from verified and featured', () => {
  const listed = EXTENSION_QUALIFICATION_TIERS.find((t) => t.status === 'listed');
  const verified = EXTENSION_QUALIFICATION_TIERS.find((t) => t.status === 'verified');
  const featured = EXTENSION_QUALIFICATION_TIERS.find((t) => t.status === 'featured');
  assert.equal(listed?.isVerified, false);
  assert.equal(verified?.isVerified, true);
  assert.equal(featured?.isVerified, true);
});

test('community ratings cover all 7 entity types and reject AI, self, and unverified actors', () => {
  assert.equal(ENTITY_RATING_RUBRICS.length, 7);
  assert.equal(
    validateRatingActor({ actorKind: 'ai', hasMeaningfulInteraction: true, isSelfRating: false }).ok,
    false,
  );
  assert.equal(
    validateRatingActor({ actorKind: 'human', hasMeaningfulInteraction: true, isSelfRating: true }).ok,
    false,
  );
  assert.equal(
    validateRatingActor({ actorKind: 'human', hasMeaningfulInteraction: false, isSelfRating: false }).ok,
    false,
  );
  assert.equal(
    validateRatingActor({ actorKind: 'human', hasMeaningfulInteraction: true, isSelfRating: false }).ok,
    true,
  );
});

test('economy, cloud, AI modes, and optional Nysor invariants hold', async () => {
  assert.equal(isReputationPurchasable('credits'), false);
  assert.equal(isReputationPurchasable('money'), false);
  assert.equal(isCreditDirectCashEquivalent(), false);

  for (const env of CLOUD_ENVIRONMENT_SPECS) {
    assert.equal(env.autoShutdownRequired, true);
    assert.equal(env.separateStorageMetering, true);
    assert.equal(env.unlimitedPlanAllowed, false);
  }

  assert.equal(AI_INTERACTION_MODES[0].id, 'manual');
  const nysorAdapter = createUnconfiguredNysorAdapter();
  const status = await nysorAdapter.getStatus();
  assert.equal(status.configured, false);
  assert.equal(status.independentOfDraftworkCore, true);
});
