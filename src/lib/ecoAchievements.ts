/**
 * Evidence-backed Draftwork Achievements & Meaningful Progression contracts.
 *
 * Pure, dependency-free evaluator deriving accomplishments strictly from real platform facts:
 * - Zero arbitrary XP or click-farming rewards
 * - Strictly separate from Draftwork Points (DP), Community Ratings, Qualification, and Reputation
 * - Every achievement carries a transparent requirement, significance tier, and evidence link
 */

export type AchievementCategory =
  | 'building'
  | 'collaboration'
  | 'learning'
  | 'creation'
  | 'community'
  | 'professional';

export type AchievementSignificance = 'foundational' | 'notable' | 'milestone';

export interface AchievementFacts {
  createdProjectsCount: number;
  joinedProjectsCount: number;
  completedMilestonesCount: number;
  verifiedContributionsCount: number;
  selfReportedContributionsCount: number;
  learningPlansCount: number;
  completedLearningStepsCount: number;
  publishedExtensionsCount: number;
  communityPostsCount: number;
  connectionsCount: number;
  completedOrdersCount: number;
  hasPortfolioHeadline: boolean;
  /** True if at least one active project has both guidelines & 2+ members or a completed milestone. */
  ledStructuredProject: boolean;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  category: AchievementCategory;
  significance: AchievementSignificance;
  requirement: string;
  description: string;
  evidenceRoute: string;
  evaluate: (facts: AchievementFacts) => {
    earned: boolean;
    current: number;
    target: number;
    evidenceSummary: string;
  };
}

export interface EvaluatedAchievement {
  id: string;
  title: string;
  category: AchievementCategory;
  significance: AchievementSignificance;
  requirement: string;
  description: string;
  evidenceRoute: string;
  earned: boolean;
  current: number;
  target: number;
  evidenceSummary: string;
}

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategory, string> = {
  building: 'Building',
  collaboration: 'Collaboration',
  learning: 'Learning',
  creation: 'Creation',
  community: 'Community',
  professional: 'Professional growth',
};

export const ACHIEVEMENT_SIGNIFICANCE_LABELS: Record<AchievementSignificance, string> = {
  foundational: 'Foundational',
  notable: 'Notable',
  milestone: 'Milestone',
};

export const ACHIEVEMENT_DEFINITIONS: readonly AchievementDefinition[] = Object.freeze([
  // Building
  {
    id: 'first_project_launched',
    title: 'Launched a project',
    category: 'building',
    significance: 'foundational',
    requirement: 'Create at least 1 project workspace.',
    description: 'Turned an idea or existing repository into a structured space others can explore and join.',
    evidenceRoute: '/dashboard',
    evaluate: (f) => ({
      earned: f.createdProjectsCount >= 1,
      current: Math.min(f.createdProjectsCount, 1),
      target: 1,
      evidenceSummary:
        f.createdProjectsCount >= 1
          ? `${f.createdProjectsCount} project ${f.createdProjectsCount === 1 ? 'workspace' : 'workspaces'} created`
          : 'No project workspaces created yet',
    }),
  },
  {
    id: 'first_milestone_delivered',
    title: 'Delivered a project milestone',
    category: 'building',
    significance: 'notable',
    requirement: 'Complete at least 1 milestone on an active project.',
    description: 'Carried scoped engineering work through to a completed milestone.',
    evidenceRoute: '/dashboard',
    evaluate: (f) => ({
      earned: f.completedMilestonesCount >= 1,
      current: Math.min(f.completedMilestonesCount, 1),
      target: 1,
      evidenceSummary:
        f.completedMilestonesCount >= 1
          ? `${f.completedMilestonesCount} completed ${f.completedMilestonesCount === 1 ? 'milestone' : 'milestones'}`
          : 'No completed milestones recorded yet',
    }),
  },
  // Collaboration
  {
    id: 'joined_project_team',
    title: 'Joined a collaborative team',
    category: 'collaboration',
    significance: 'foundational',
    requirement: 'Become an active member of a project started by someone else.',
    description: 'Stepped into a shared workspace to contribute alongside other builders.',
    evidenceRoute: '/discover',
    evaluate: (f) => ({
      earned: f.joinedProjectsCount >= 1,
      current: Math.min(f.joinedProjectsCount, 1),
      target: 1,
      evidenceSummary:
        f.joinedProjectsCount >= 1
          ? `Active member on ${f.joinedProjectsCount} external ${f.joinedProjectsCount === 1 ? 'project' : 'projects'}`
          : 'Has not joined another builder’s project yet',
    }),
  },
  {
    id: 'verified_contributor',
    title: 'Verified contributor',
    category: 'collaboration',
    significance: 'notable',
    requirement: 'Earn 1 maintainer-approved or automatically verified contribution.',
    description: 'Shipped real work reviewed and verified inside a Draftwork project.',
    evidenceRoute: '/wallet',
    evaluate: (f) => ({
      earned: f.verifiedContributionsCount >= 1,
      current: Math.min(f.verifiedContributionsCount, 1),
      target: 1,
      evidenceSummary:
        f.verifiedContributionsCount >= 1
          ? `${f.verifiedContributionsCount} verified ${f.verifiedContributionsCount === 1 ? 'contribution' : 'contributions'}`
          : f.selfReportedContributionsCount > 0
            ? `${f.selfReportedContributionsCount} self-reported (awaiting review)`
            : 'No verified contributions yet',
    }),
  },
  {
    id: 'sustained_contributor',
    title: 'Sustained project contributor',
    category: 'collaboration',
    significance: 'milestone',
    requirement: 'Earn 5 verified contributions across Draftwork projects.',
    description: 'Demonstrated steady follow-through and reliability through repeated reviewed work.',
    evidenceRoute: '/dashboard',
    evaluate: (f) => ({
      earned: f.verifiedContributionsCount >= 5,
      current: Math.min(f.verifiedContributionsCount, 5),
      target: 5,
      evidenceSummary: `${f.verifiedContributionsCount} of 5 verified contributions`,
    }),
  },
  {
    id: 'structured_project_lead',
    title: 'Structured project maintainer',
    category: 'collaboration',
    significance: 'milestone',
    requirement: 'Maintain a project with clear contribution guidelines and active team members or a completed milestone.',
    description: 'Set up an organized, welcoming environment where collaborators can do good work.',
    evidenceRoute: '/dashboard',
    evaluate: (f) => ({
      earned: f.ledStructuredProject,
      current: f.ledStructuredProject ? 1 : 0,
      target: 1,
      evidenceSummary: f.ledStructuredProject
        ? 'Maintains a structured project workspace'
        : 'Add contribution guidelines and ship a milestone or collaborate with a team',
    }),
  },
  // Learning
  {
    id: 'active_learner',
    title: 'Started a learning path',
    category: 'learning',
    significance: 'foundational',
    requirement: 'Create at least 1 structured learning plan.',
    description: 'Committed to developing a new technical or design capability deliberately.',
    evidenceRoute: '/mentorship',
    evaluate: (f) => ({
      earned: f.learningPlansCount >= 1,
      current: Math.min(f.learningPlansCount, 1),
      target: 1,
      evidenceSummary:
        f.learningPlansCount >= 1
          ? `${f.learningPlansCount} learning ${f.learningPlansCount === 1 ? 'plan' : 'plans'} tracked`
          : 'No learning plans created yet',
    }),
  },
  {
    id: 'learning_milestone_done',
    title: 'Completed a learning milestone',
    category: 'learning',
    significance: 'notable',
    requirement: 'Finish 3 concrete milestones inside a learning plan.',
    description: 'Progressed steadily through practical learning goals rather than passive browsing.',
    evidenceRoute: '/mentorship',
    evaluate: (f) => ({
      earned: f.completedLearningStepsCount >= 3,
      current: Math.min(f.completedLearningStepsCount, 3),
      target: 3,
      evidenceSummary: `${f.completedLearningStepsCount} of 3 learning milestones completed`,
    }),
  },
  // Creation
  {
    id: 'extension_creator',
    title: 'Published a creator tool',
    category: 'creation',
    significance: 'notable',
    requirement: 'Publish at least 1 declarative extension manifest to the Extensions Registry.',
    description: 'Created a reusable workflow template, widget, theme, adapter, or Nysor pack for the ecosystem.',
    evidenceRoute: '/extensions',
    evaluate: (f) => ({
      earned: f.publishedExtensionsCount >= 1,
      current: Math.min(f.publishedExtensionsCount, 1),
      target: 1,
      evidenceSummary:
        f.publishedExtensionsCount >= 1
          ? `${f.publishedExtensionsCount} extension ${f.publishedExtensionsCount === 1 ? 'manifest' : 'manifests'} published`
          : 'No extensions published yet',
    }),
  },
  // Community
  {
    id: 'connected_peer',
    title: 'Built peer connections',
    category: 'community',
    significance: 'foundational',
    requirement: 'Establish 2 accepted connections inside Draftwork Network.',
    description: 'Connected with other builders to share context, help, and future collaboration.',
    evidenceRoute: '/network',
    evaluate: (f) => ({
      earned: f.connectionsCount >= 2,
      current: Math.min(f.connectionsCount, 2),
      target: 2,
      evidenceSummary: `${f.connectionsCount} of 2 accepted connections`,
    }),
  },
  {
    id: 'knowledge_sharer',
    title: 'Shared ecosystem knowledge',
    category: 'community',
    significance: 'notable',
    requirement: 'Publish 1 substantive post in the community hub.',
    description: 'Contributed write-ups, lessons learned, or helpful technical notes to fellow builders.',
    evidenceRoute: '/community',
    evaluate: (f) => ({
      earned: f.communityPostsCount >= 1,
      current: Math.min(f.communityPostsCount, 1),
      target: 1,
      evidenceSummary:
        f.communityPostsCount >= 1
          ? `${f.communityPostsCount} community ${f.communityPostsCount === 1 ? 'post' : 'posts'} shared`
          : 'No community posts published yet',
    }),
  },
  // Professional growth
  {
    id: 'portfolio_established',
    title: 'Established developer portfolio',
    category: 'professional',
    significance: 'foundational',
    requirement: 'Write a clear portfolio headline grounded in your actual work.',
    description: 'Gave teams and collaborators a clear, evidence-backed summary of what you build.',
    evidenceRoute: '/dashboard',
    evaluate: (f) => ({
      earned: f.hasPortfolioHeadline,
      current: f.hasPortfolioHeadline ? 1 : 0,
      target: 1,
      evidenceSummary: f.hasPortfolioHeadline
        ? 'Portfolio headline published'
        : 'Add a headline to your developer portfolio',
    }),
  },
  {
    id: 'verified_service_delivery',
    title: 'Completed scoped service work',
    category: 'professional',
    significance: 'milestone',
    requirement: 'Complete at least 1 scoped service engagement as a provider.',
    description: 'Delivered scoped engineering or design work verified through the full order workflow.',
    evidenceRoute: '/services',
    evaluate: (f) => ({
      earned: f.completedOrdersCount >= 1,
      current: Math.min(f.completedOrdersCount, 1),
      target: 1,
      evidenceSummary:
        f.completedOrdersCount >= 1
          ? `${f.completedOrdersCount} completed service ${f.completedOrdersCount === 1 ? 'order' : 'orders'}`
          : 'No completed service orders yet',
    }),
  },
]);

export function emptyAchievementFacts(): AchievementFacts {
  return {
    createdProjectsCount: 0,
    joinedProjectsCount: 0,
    completedMilestonesCount: 0,
    verifiedContributionsCount: 0,
    selfReportedContributionsCount: 0,
    learningPlansCount: 0,
    completedLearningStepsCount: 0,
    publishedExtensionsCount: 0,
    communityPostsCount: 0,
    connectionsCount: 0,
    completedOrdersCount: 0,
    hasPortfolioHeadline: false,
    ledStructuredProject: false,
  };
}

export function evaluateAchievements(facts: AchievementFacts): EvaluatedAchievement[] {
  return ACHIEVEMENT_DEFINITIONS.map((def) => {
    const result = def.evaluate(facts);
    return {
      id: def.id,
      title: def.title,
      category: def.category,
      significance: def.significance,
      requirement: def.requirement,
      description: def.description,
      evidenceRoute: def.evidenceRoute,
      earned: result.earned,
      current: result.current,
      target: result.target,
      evidenceSummary: result.evidenceSummary,
    };
  });
}
