import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACHIEVEMENT_DEFINITIONS,
  emptyAchievementFacts,
  evaluateAchievements,
} from './ecoAchievements';

test('achievements require real verified evidence and never unlock from empty or unreviewed activity', () => {
  const empty = evaluateAchievements(emptyAchievementFacts());
  assert.equal(empty.length, ACHIEVEMENT_DEFINITIONS.length);
  assert.equal(empty.every((a) => !a.earned), true);

  // Self-reported contributions alone do NOT unlock verified contributor
  const selfOnly = evaluateAchievements({
    ...emptyAchievementFacts(),
    selfReportedContributionsCount: 10,
  });
  const verifiedContrib = selfOnly.find((a) => a.id === 'verified_contributor');
  assert.equal(verifiedContrib?.earned, false);
  assert.ok(verifiedContrib?.evidenceSummary.includes('awaiting review'));
});

test('achievements unlock accurately across building, collaboration, learning, creation, and professional facts', () => {
  const results = evaluateAchievements({
    createdProjectsCount: 1,
    joinedProjectsCount: 2,
    completedMilestonesCount: 1,
    verifiedContributionsCount: 5,
    selfReportedContributionsCount: 1,
    learningPlansCount: 1,
    completedLearningStepsCount: 3,
    publishedExtensionsCount: 1,
    communityPostsCount: 1,
    connectionsCount: 2,
    completedOrdersCount: 1,
    hasPortfolioHeadline: true,
    ledStructuredProject: true,
  });
  assert.equal(results.every((a) => a.earned), true);
  assert.ok(results.every((a) => a.evidenceRoute.startsWith('/')));
});
