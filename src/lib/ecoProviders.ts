/**
 * Unified external achievement provider registry, strict 4-tier verification model,
 * and multidimensional professional reputation calculation.
 *
 * Honesty & compliance guarantees:
 * - Never scrapes restricted platforms or requests session cookies/passwords.
 * - LeetCode is strictly profile_link_only until an official public API is offered.
 * - HackerRank is strictly authorized_enterprise_only (not universal public candidate scraping).
 * - Codeforces exposes an official public API (user.info / user.rating) with rate limiting.
 * - Kaggle documents OAuth 2.0 + PKCE; requires registered client credentials server-side.
 */

export type ProviderIntegrationMode =
  | 'oauth_supported'
  | 'official_public_api'
  | 'authorized_enterprise_only'
  | 'profile_link_only';

export type ProviderCategory =
  | 'software_development'
  | 'competitive_programming'
  | 'data_science_ai'
  | 'design_creative';

export type AchievementVerificationStatus =
  | 'provider_verified'
  | 'evidence_verified'
  | 'publicly_linked'
  | 'self_reported';

export interface ExternalProviderSpec {
  id: string;
  name: string;
  category: ProviderCategory;
  integrationMode: ProviderIntegrationMode;
  profileUrlTemplate: string;
  docsUrl: string;
  supportsAutoSync: boolean;
  supportedMetrics: string[];
  requiredEnvVars: string[];
  restrictionNote: string;
}

export const EXTERNAL_PROVIDER_REGISTRY: readonly ExternalProviderSpec[] = Object.freeze([
  {
    id: 'github',
    name: 'GitHub',
    category: 'software_development',
    integrationMode: 'oauth_supported',
    profileUrlTemplate: 'https://github.com/{handle}',
    docsUrl: 'https://docs.github.com/en/apps/oauth-apps',
    supportsAutoSync: true,
    supportedMetrics: ['Public repositories', 'Pull requests', 'Merged contributions', 'Releases'],
    requiredEnvVars: ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
    restrictionNote: 'Uses official OAuth 2.0 with PKCE and read-only scopes when server credentials are configured.',
  },
  {
    id: 'codeforces',
    name: 'Codeforces',
    category: 'competitive_programming',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://codeforces.com/profile/{handle}',
    docsUrl: 'https://codeforces.com/apiHelp',
    supportsAutoSync: true,
    supportedMetrics: ['Current rating', 'Max rating', 'Rank', 'Rated contest count'],
    requiredEnvVars: [],
    restrictionNote: 'Uses the official Codeforces public API (user.info and user.rating). Respects minimum request intervals.',
  },
  {
    id: 'leetcode',
    name: 'LeetCode',
    category: 'competitive_programming',
    integrationMode: 'profile_link_only',
    profileUrlTemplate: 'https://leetcode.com/u/{handle}/',
    docsUrl: 'https://leetcode.com/',
    supportsAutoSync: false,
    supportedMetrics: ['Problems solved (self-reported)', 'Contest rating (self-reported)', 'Badges (evidence-reviewed)'],
    requiredEnvVars: [],
    restrictionNote: 'LeetCode does not provide a documented public API. Draftwork never scrapes LeetCode, uses undocumented endpoints, or asks for session cookies. Profiles are publicly linked or manually evidence-reviewed.',
  },
  {
    id: 'kaggle',
    name: 'Kaggle',
    category: 'data_science_ai',
    integrationMode: 'oauth_supported',
    profileUrlTemplate: 'https://www.kaggle.com/{handle}',
    docsUrl: 'https://www.kaggle.com/docs/api',
    supportsAutoSync: false,
    supportedMetrics: ['Competitions', 'Medals & rankings', 'Published datasets', 'Notebooks & models'],
    requiredEnvVars: ['KAGGLE_CLIENT_ID', 'KAGGLE_CLIENT_SECRET'],
    restrictionNote: 'Supports documented OAuth 2.0 + PKCE when registered Kaggle app credentials are supplied server-side. Until configured, links remain publicly_linked or self_reported.',
  },
  {
    id: 'hackerrank',
    name: 'HackerRank',
    category: 'competitive_programming',
    integrationMode: 'authorized_enterprise_only',
    profileUrlTemplate: 'https://www.hackerrank.com/profile/{handle}',
    docsUrl: 'https://www.hackerrank.com/work/apidocs',
    supportsAutoSync: false,
    supportedMetrics: ['Skill certificates (evidence URL)', 'Authorized employer assessments'],
    requiredEnvVars: ['HACKERRANK_API_KEY'],
    restrictionNote: 'HackerRank APIs are restricted to authorized enterprise workflows. Universal public achievement scraping is not performed; candidates may link certificate URLs for manual review.',
  },
  {
    id: 'stackoverflow',
    name: 'Stack Overflow',
    category: 'software_development',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://stackoverflow.com/users/{handle}',
    docsUrl: 'https://api.stackexchange.com/docs',
    supportsAutoSync: false,
    supportedMetrics: ['Reputation', 'Accepted answers', 'Tag badges'],
    requiredEnvVars: ['STACKEXCHANGE_API_KEY'],
    restrictionNote: 'Uses the official Stack Exchange API once a registered numeric user ID or API key is configured. Links without API sync remain publicly_linked.',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    category: 'data_science_ai',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://huggingface.co/{handle}',
    docsUrl: 'https://huggingface.co/docs/hub/api',
    supportsAutoSync: false,
    supportedMetrics: ['Published models', 'Datasets', 'Spaces'],
    requiredEnvVars: [],
    restrictionNote: 'Official Hub API supports public metadata when explicitly authorized by the developer. Unsynced entries remain publicly_linked.',
  },
  {
    id: 'npm',
    name: 'npm',
    category: 'software_development',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://www.npmjs.com/~{handle}',
    docsUrl: 'https://github.com/npm/registry/blob/master/docs/REGISTRY-API.md',
    supportsAutoSync: false,
    supportedMetrics: ['Published packages', 'Maintainer roles', 'Latest versions'],
    requiredEnvVars: [],
    restrictionNote: 'Links directly to public npm maintainer profiles and package registries. Only synced registry responses receive provider_verified status.',
  },
  {
    id: 'pypi',
    name: 'PyPI',
    category: 'software_development',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://pypi.org/user/{handle}/',
    docsUrl: 'https://warehouse.pypa.io/api-reference/json.html',
    supportsAutoSync: false,
    supportedMetrics: ['Published packages', 'Releases', 'Maintainer activity'],
    requiredEnvVars: [],
    restrictionNote: 'Links to public PyPI profiles and package JSON metadata. Never claims ownership without matching evidence.',
  },
  {
    id: 'dockerhub',
    name: 'Docker Hub',
    category: 'software_development',
    integrationMode: 'official_public_api',
    profileUrlTemplate: 'https://hub.docker.com/u/{handle}',
    docsUrl: 'https://docs.docker.com/reference/api/hub/latest/',
    supportsAutoSync: false,
    supportedMetrics: ['Published images', 'Pull counts', 'Verified tags'],
    requiredEnvVars: [],
    restrictionNote: 'Links to public Docker Hub namespaces. Manual entries stay self_reported or publicly_linked.',
  },
  {
    id: 'devpost',
    name: 'Devpost',
    category: 'software_development',
    integrationMode: 'profile_link_only',
    profileUrlTemplate: 'https://devpost.com/{handle}',
    docsUrl: 'https://devpost.com/',
    supportsAutoSync: false,
    supportedMetrics: ['Hackathon projects', 'Awards & prizes'],
    requiredEnvVars: [],
    restrictionNote: 'No universal public OAuth achievement API. Projects and awards can be linked directly for evidence review.',
  },
  {
    id: 'behance',
    name: 'Behance',
    category: 'design_creative',
    integrationMode: 'profile_link_only',
    profileUrlTemplate: 'https://www.behance.net/{handle}',
    docsUrl: 'https://www.behance.net/',
    supportsAutoSync: false,
    supportedMetrics: ['Design portfolios', 'Case studies'],
    requiredEnvVars: [],
    restrictionNote: 'Linked directly to public Behance showcases. No automated scraping is used.',
  },
  {
    id: 'dribbble',
    name: 'Dribbble',
    category: 'design_creative',
    integrationMode: 'oauth_supported',
    profileUrlTemplate: 'https://dribbble.com/{handle}',
    docsUrl: 'https://developer.dribbble.com/v2/',
    supportsAutoSync: false,
    supportedMetrics: ['Published shots', 'Portfolio projects'],
    requiredEnvVars: ['DRIBBBLE_CLIENT_ID', 'DRIBBBLE_CLIENT_SECRET'],
    restrictionNote: 'Dribbble API v2 requires registered OAuth credentials. Until configured, profiles remain publicly_linked.',
  },
]);

export const VERIFICATION_TIER_META: Record<
  AchievementVerificationStatus,
  { label: string; description: string; isVerified: boolean }
> = {
  provider_verified: {
    label: 'Provider-verified',
    description: 'Fetched directly from an official supported provider API or authorized OAuth integration.',
    isVerified: true,
  },
  evidence_verified: {
    label: 'Evidence-verified',
    description: 'Manually reviewed against credible public evidence by a Draftwork moderator.',
    isVerified: true,
  },
  publicly_linked: {
    label: 'Publicly linked',
    description: 'Connected to a public profile or artifact URL, not yet independently verified.',
    isVerified: false,
  },
  self_reported: {
    label: 'Self-reported',
    description: 'Entered directly by the developer without independent verification.',
    isVerified: false,
  },
};

export const INTEGRATION_MODE_LABELS: Record<ProviderIntegrationMode, string> = {
  oauth_supported: 'OAuth 2.0 supported (credentials required)',
  official_public_api: 'Official public API',
  authorized_enterprise_only: 'Authorized enterprise API only',
  profile_link_only: 'Public link / manual review only',
};

export function findProviderSpec(providerId: string): ExternalProviderSpec | undefined {
  const norm = providerId.trim().toLowerCase();
  return EXTERNAL_PROVIDER_REGISTRY.find((p) => p.id === norm);
}

export function buildProviderProfileUrl(providerId: string, handle: string): string | null {
  const spec = findProviderSpec(providerId);
  const cleaned = handle.trim().replace(/^@+/, '');
  if (!spec || !cleaned || !/^[a-zA-Z0-9._-]{1,80}$/.test(cleaned)) return null;
  return spec.profileUrlTemplate.replace('{handle}', encodeURIComponent(cleaned));
}

export function canUserSetVerificationStatus(
  status: AchievementVerificationStatus
): boolean {
  // Regular users may never self-assign provider_verified or evidence_verified.
  return status === 'self_reported' || status === 'publicly_linked';
}

export interface UnifiedReputationCategory {
  key: string;
  label: string;
  count: number;
  verifiedCount: number;
  detail: string;
}

export function buildUnifiedReputation(input: {
  draftworkContributions: number;
  maintainerApproved: number;
  autoVerifiedGithub: number;
  externalAchievementsTotal: number;
  externalAchievementsVerified: number;
  completedFreelanceOrders: number;
  verifiedClientReviews: number;
  averageServiceRating: number | null;
  mentorshipSessionsOrAccepted: number;
  communityPosts: number;
  publishedCaseStudies: number;
  awardsCount: number;
}): {
  categories: UnifiedReputationCategory[];
  note: string;
} {
  return {
    categories: [
      {
        key: 'contributions',
        label: 'Draftwork contributions',
        count: input.draftworkContributions,
        verifiedCount: input.maintainerApproved,
        detail: `${input.maintainerApproved} maintainer-approved`,
      },
      {
        key: 'github',
        label: 'GitHub verified work',
        count: input.autoVerifiedGithub,
        verifiedCount: input.autoVerifiedGithub,
        detail: input.autoVerifiedGithub > 0 ? 'Confirmed via provider integration' : 'Connect GitHub OAuth to verify',
      },
      {
        key: 'external',
        label: 'External platform achievements',
        count: input.externalAchievementsTotal,
        verifiedCount: input.externalAchievementsVerified,
        detail: `${input.externalAchievementsVerified} provider/evidence-verified`,
      },
      {
        key: 'freelance',
        label: 'Completed freelance orders',
        count: input.completedFreelanceOrders,
        verifiedCount: input.completedFreelanceOrders,
        detail:
          input.verifiedClientReviews > 0 && input.averageServiceRating !== null
            ? `${input.verifiedClientReviews} verified client review(s) · avg ${input.averageServiceRating.toFixed(1)}/5`
            : 'No completed transaction reviews yet',
      },
      {
        key: 'mentorship_community',
        label: 'Mentorship & community',
        count: input.communityPosts + input.mentorshipSessionsOrAccepted,
        verifiedCount: input.mentorshipSessionsOrAccepted,
        detail: `${input.communityPosts} published post(s) · ${input.mentorshipSessionsOrAccepted} accepted/mentorship record(s)`,
      },
      {
        key: 'portfolio',
        label: 'Case studies & awards',
        count: input.publishedCaseStudies + input.awardsCount,
        verifiedCount: 0,
        detail: `${input.publishedCaseStudies} case study/studies · ${input.awardsCount} award(s)`,
      },
    ],
    note: 'Draftwork intentionally presents separate evidence-backed categories rather than collapsing engineering, competitive programming, and freelance work into one arbitrary score.',
  };
}
