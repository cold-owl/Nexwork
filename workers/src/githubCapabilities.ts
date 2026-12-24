/**
 * GitHub OAuth permission tiers and capability audit matrix.
 *
 * Pure module with zero I/O so it can be reused by Worker endpoints,
 * the Settings permission UI, and unit tests.
 */

export type GithubPermissionTierId = 'identity' | 'public_dev' | 'full_dev' | 'org_security';

export interface GithubPermissionTier {
  id: GithubPermissionTierId;
  label: string;
  description: string;
  scopes: readonly string[];
  scopeString: string;
}

export const GITHUB_PERMISSION_TIERS: Record<GithubPermissionTierId, GithubPermissionTier> = {
  identity: {
    id: 'identity',
    label: 'Identity only (minimum)',
    description: 'Links your GitHub username, avatar, profile URL, verified email addresses, and enables read-only access to public repositories.',
    scopes: ['read:user', 'user:email'],
    scopeString: 'read:user user:email',
  },
  public_dev: {
    id: 'public_dev',
    label: 'Public development',
    description: 'Adds write access to public repositories, issues, pull requests, branches, and public GitHub Actions workflows.',
    scopes: ['read:user', 'user:email', 'public_repo', 'workflow'],
    scopeString: 'read:user user:email public_repo workflow',
  },
  full_dev: {
    id: 'full_dev',
    label: 'Full repositories & workflows',
    description: 'Adds private repository access, issue/PR/branch creation, workflow dispatch/rerun, notifications sync, and package reads.',
    scopes: ['read:user', 'user:email', 'repo', 'workflow', 'notifications', 'read:packages'],
    scopeString: 'read:user user:email repo workflow notifications read:packages',
  },
  org_security: {
    id: 'org_security',
    label: 'Organizations, Projects & Security',
    description: 'Full access including private organizations/teams, GitHub Projects v2, and repository security alerts (Dependabot/code scanning).',
    scopes: ['read:user', 'user:email', 'repo', 'workflow', 'read:org', 'notifications', 'read:project', 'security_events', 'read:packages'],
    scopeString: 'read:user user:email repo workflow read:org notifications read:project security_events read:packages',
  },
};

export const GITHUB_ALLOWED_SCOPES = new Set<string>([
  'read:user',
  'user:email',
  'public_repo',
  'repo',
  'workflow',
  'read:org',
  'notifications',
  'read:project',
  'security_events',
  'read:packages',
]);

export interface GithubCapabilityStatus {
  id: string;
  label: string;
  category: 'account' | 'repositories' | 'workflow' | 'orgs' | 'projects' | 'security' | 'notifications' | 'tooling';
  available: boolean;
  readAvailable: boolean;
  writeAvailable: boolean;
  requiredScopes: string[];
  recommendedTier: GithubPermissionTierId;
  endpointSummary: string;
  reason: string;
}

export function parseGrantedScopes(rawScope: string | null | undefined): Set<string> {
  if (!rawScope) return new Set();
  return new Set(
    rawScope
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/**
 * Resolves an OAuth authorization scope string from a requested tier ID.
 * Always defaults to the minimum identity scope (`read:user user:email`).
 */
export function resolveRequestedTier(rawTier: string | null | undefined): GithubPermissionTier {
  if (rawTier === 'public_dev' || rawTier === 'full_dev' || rawTier === 'org_security') {
    return GITHUB_PERMISSION_TIERS[rawTier];
  }
  return GITHUB_PERMISSION_TIERS.identity;
}

export function evaluateGithubCapabilities(rawScope: string | null | undefined, connected: boolean): GithubCapabilityStatus[] {
  const scopes = parseGrantedScopes(rawScope);
  const has = (...req: string[]) => connected && req.every((s) => scopes.has(s));
  const hasAny = (...req: string[]) => connected && req.some((s) => scopes.has(s));

  const hasRepo = has('repo');
  const hasPublicRepo = hasAny('public_repo', 'repo');
  const hasWorkflow = has('workflow');
  const hasReadOrg = has('read:org');
  const hasNotifications = has('notifications');
  const hasReadProject = has('read:project');
  const hasSecurity = hasAny('security_events', 'repo');
  const hasPackages = has('read:packages');

  return [
    {
      id: 'account_profile',
      label: 'GitHub identity & profile',
      category: 'account',
      available: hasAny('read:user', 'user:email') || connected,
      readAvailable: connected,
      writeAvailable: false,
      requiredScopes: ['read:user', 'user:email'],
      recommendedTier: 'identity',
      endpointSummary: 'GET /user, GET /user/emails',
      reason: connected ? 'Active with current connection.' : 'Connect GitHub to enable.',
    },
    {
      id: 'public_repos',
      label: 'Public repositories & metadata',
      category: 'repositories',
      available: connected,
      readAvailable: connected,
      writeAvailable: hasPublicRepo,
      requiredScopes: ['read:user'],
      recommendedTier: 'public_dev',
      endpointSummary: 'GET /users/:user/repos, /repos/:owner/:repo/*',
      reason: hasPublicRepo
        ? 'Read and write enabled for public repositories.'
        : connected
          ? 'Read enabled. Upgrade to Public development to create issues, PRs, branches, or repos.'
          : 'Connect GitHub to enable.',
    },
    {
      id: 'private_repos',
      label: 'Private repositories & collaborator access',
      category: 'repositories',
      available: hasRepo,
      readAvailable: hasRepo,
      writeAvailable: hasRepo,
      requiredScopes: ['repo'],
      recommendedTier: 'full_dev',
      endpointSummary: 'GET /user/repos?visibility=all',
      reason: hasRepo
        ? 'Private repositories accessible where GitHub grants permission.'
        : 'Requires the repo scope. Reauthorize with Full repositories to access private repos.',
    },
    {
      id: 'issues_prs_write',
      label: 'Issues, PRs, comments, branches & merge',
      category: 'workflow',
      available: hasPublicRepo,
      readAvailable: connected,
      writeAvailable: hasPublicRepo,
      requiredScopes: ['public_repo or repo'],
      recommendedTier: 'public_dev',
      endpointSummary: 'POST/PATCH /repos/:owner/:repo/(issues|pulls|git/refs)',
      reason: hasPublicRepo
        ? hasRepo
          ? 'Full issue, PR, and branch actions enabled.'
          : 'Enabled for public repos. Upgrade to Full repositories for private repos.'
        : 'Read-only on public repos. Upgrade to Public development or Full repositories to write.',
    },
    {
      id: 'github_actions',
      label: 'GitHub Actions & CI/CD runs',
      category: 'workflow',
      available: connected,
      readAvailable: connected,
      writeAvailable: hasWorkflow,
      requiredScopes: ['workflow'],
      recommendedTier: 'full_dev',
      endpointSummary: 'GET/POST /repos/:owner/:repo/actions/*',
      reason: hasWorkflow
        ? 'Run inspection, dispatch, and reruns enabled.'
        : 'Read enabled on public repos. Upgrade to include workflow scope to dispatch or rerun jobs.',
    },
    {
      id: 'releases_packages',
      label: 'Releases & packages',
      category: 'repositories',
      available: connected,
      readAvailable: connected,
      writeAvailable: hasPublicRepo,
      requiredScopes: ['read:packages (for packages)'],
      recommendedTier: 'full_dev',
      endpointSummary: 'GET /repos/:owner/:repo/releases, GET /user/packages',
      reason: hasPackages
        ? 'Releases and authorized package metadata available.'
        : 'Releases available on public repos. Packages require read:packages.',
    },
    {
      id: 'orgs_teams',
      label: 'Organizations & teams',
      category: 'orgs',
      available: connected,
      readAvailable: connected,
      writeAvailable: false,
      requiredScopes: ['read:org'],
      recommendedTier: 'org_security',
      endpointSummary: 'GET /user/orgs, GET /orgs/:org/teams',
      reason: hasReadOrg
        ? 'Full authorized organization and team access enabled.'
        : 'Only public org memberships visible. Upgrade to Organizations, Projects & Security for teams.',
    },
    {
      id: 'github_notifications',
      label: 'GitHub notifications sync',
      category: 'notifications',
      available: hasNotifications,
      readAvailable: hasNotifications,
      writeAvailable: false,
      requiredScopes: ['notifications'],
      recommendedTier: 'full_dev',
      endpointSummary: 'GET /notifications',
      reason: hasNotifications
        ? 'Direct GitHub notification inbox sync enabled.'
        : 'Requires notifications scope. Public repo activity feeds still work via sync/webhooks.',
    },
    {
      id: 'github_projects',
      label: 'GitHub Projects v2',
      category: 'projects',
      available: hasReadProject,
      readAvailable: hasReadProject,
      writeAvailable: false,
      requiredScopes: ['read:project'],
      recommendedTier: 'org_security',
      endpointSummary: 'POST https://api.github.com/graphql (projectsV2)',
      reason: hasReadProject
        ? 'Projects v2 read access enabled via GitHub GraphQL API.'
        : 'Requires read:project scope. Reauthorize with Organizations, Projects & Security.',
    },
    {
      id: 'security_insights',
      label: 'Security alerts & branch protection',
      category: 'security',
      available: hasSecurity,
      readAvailable: hasSecurity,
      writeAvailable: false,
      requiredScopes: ['security_events', 'repo'],
      recommendedTier: 'org_security',
      endpointSummary: 'GET /repos/:owner/:repo/(dependabot|code-scanning|secret-scanning)/alerts',
      reason: hasSecurity
        ? 'Security metadata accessible where GitHub repo admin permissions allow (secret values never exposed).'
        : 'Requires security_events or repo scope plus repository security permissions.',
    },
    {
      id: 'copilot_tooling',
      label: 'GitHub Copilot API',
      category: 'tooling',
      available: false,
      readAvailable: false,
      writeAvailable: false,
      requiredScopes: [],
      recommendedTier: 'identity',
      endpointSummary: 'N/A (not exposed to standard OAuth apps)',
      reason: 'Standard GitHub OAuth tokens do not grant Copilot chat/completion APIs. Contextual GitHub links are provided instead.',
    },
  ];
}
