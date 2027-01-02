/**
 * Machine-readable API Endpoint Registry — Single Source of Truth.
 *
 * Inventories every API route group across:
 *   - Express preview runtime (`server.ts`, `server/*.ts`)
 *   - Cloudflare Workers + D1 production runtime (`workers/src/index.ts`, `workers/src/*.ts`)
 *   - Cloudflare Pages Function proxy (`functions/api/[[path]].ts`)
 *
 * Every endpoint carries an explicit `supportState` so tests, `/api/capabilities`,
 * and documentation never drift out of sync or advertise broken/unimplemented paths.
 */

export type EndpointSupportState =
  | 'parity'
  | 'preview-adapter'
  | 'worker-only'
  | 'capability-gated'
  | 'not-implemented-501'
  | 'deprecated-501';

export type EndpointAuthLevel = 'public' | 'user' | 'mod' | 'admin' | 'webhook' | 'mixed';

export interface ApiEndpointRecord {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ANY';
  path: string;
  domain: string;
  auth: EndpointAuthLevel;
  express: EndpointSupportState | 'missing';
  worker: EndpointSupportState | 'missing';
  proxy: 'forwarded' | 'direct-only';
  capabilityKey?: string;
  migration?: string;
  notes?: string;
}

export const API_ENDPOINT_CAPABILITY_KEYS = [
  'corePlatform',
  'academy',
  'ecosystem',
  'economy',
  'gmailOAuth',
  'emailDelivery',
  'githubOAuth',
  'githubEcosystem',
  'turnstile',
  'aiAssistant',
  'academyAi',
  'youtubeSearch',
  'r2Storage',
  'cloudCompute',
  'voiceChat',
  'payments',
  'realtime',
] as const;

export type ApiCapabilityKey = (typeof API_ENDPOINT_CAPABILITY_KEYS)[number];

export interface RuntimeCapabilityEntry {
  available: boolean;
  mode: 'live' | 'preview-memory' | 'unconfigured' | 'external-worker-only';
  reason?: string;
}

export interface RuntimeCapabilitiesResponse {
  runtime: 'preview-express' | 'cloudflare-workers';
  environment: string;
  capabilities: Record<ApiCapabilityKey, RuntimeCapabilityEntry>;
}

/**
 * Complete canonical inventory of Draftwork API routes.
 * Verified by `src/lib/apiEndpointRegistry.test.ts`.
 */
export const API_ENDPOINT_REGISTRY: readonly ApiEndpointRecord[] = [
  // Health, config & capabilities
  { method: 'GET', path: '/api/health', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/health/ready', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/capabilities', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Canonical machine-readable capability matrix for truthful UI state.' },
  { method: 'GET', path: '/api/config/integrations', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/integrations/health', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/notices/active', domain: 'system', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },

  // Authentication & session security
  { method: 'POST', path: '/api/auth/register', domain: 'auth', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/login', domain: 'auth', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/logout', domain: 'auth', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/logout-all', domain: 'auth', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Revokes all active sessions for the current user and clears session cookie.' },
  { method: 'GET', path: '/api/auth/me', domain: 'auth', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/change-password', domain: 'auth', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/deactivate', domain: 'auth', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/forgot-password', domain: 'auth', auth: 'public', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'emailDelivery' },
  { method: 'POST', path: '/api/auth/reset-password', domain: 'auth', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/auth/request-email-verification', domain: 'auth', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'emailDelivery' },
  { method: 'POST', path: '/api/auth/verify-email', domain: 'auth', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },

  // Email & Gmail OAuth (Worker owns OAuth callback; Express returns truthful 503 capability metadata)
  { method: 'GET', path: '/api/email/status', domain: 'email', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'emailDelivery' },
  { method: 'GET', path: '/api/email/gmail/oauth/start', domain: 'email', auth: 'admin', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'gmailOAuth', notes: 'Returns 503 with capability metadata in Express preview; active on Worker when GMAIL_CLIENT_ID/SECRET/REDIRECT_URI configured.' },
  { method: 'GET', path: '/api/email/gmail/oauth/launch', domain: 'email', auth: 'public', express: 'worker-only', worker: 'capability-gated', proxy: 'direct-only', capabilityKey: 'gmailOAuth', migration: '0018_gmail_oauth_launch_tickets.sql' },
  { method: 'GET', path: '/api/email/gmail/oauth/callback', domain: 'email', auth: 'public', express: 'worker-only', worker: 'capability-gated', proxy: 'direct-only', capabilityKey: 'gmailOAuth', migration: '0018_gmail_oauth_launch_tickets.sql' },
  { method: 'POST', path: '/api/admin/email/test', domain: 'email', auth: 'admin', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'emailDelivery', notes: 'Returns 503 with capability metadata when live email provider is unconfigured or in Express preview.' },

  // Turnstile verification
  { method: 'POST', path: '/api/turnstile/verify', domain: 'security', auth: 'public', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'turnstile' },

  // Projects, tasks, milestones, discussions, contributions
  { method: 'GET', path: '/api/projects', domain: 'projects', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/projects/:slug', domain: 'projects', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/projects/:slug', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/archive', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/bookmark', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/join', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/join', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/projects/:slug/contributors/:memberUserId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/contributors/:memberUserId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/tasks', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/projects/:slug/tasks/:taskId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/tasks/:taskId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/tasks/:taskId/comments', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/milestones', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/projects/:slug/milestones/:milestoneId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/milestones/:milestoneId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/discussions', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/projects/:slug/discussions/:discussionId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/discussions/:discussionId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/discussions/:discussionId/comments', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/projects/:slug/discussions/:discussionId/comments/:commentId', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/projects/:slug/contributions', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/contributions/:id/review', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/contributions/:id/approve', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },

  // Community, search, reports, users, dashboard, notifications
  { method: 'GET', path: '/api/community', domain: 'community', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/community', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/community/:id', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/community/:id', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/community/:id/react', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/community/:id/comments', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'DELETE', path: '/api/community/:id/comments/:commentId', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/community/topics', domain: 'community', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql' },
  { method: 'GET', path: '/api/community/topics/subscriptions', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql' },
  { method: 'POST', path: '/api/community/topics/subscriptions', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql' },
  { method: 'GET', path: '/api/community/bookmarks', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql' },
  { method: 'POST', path: '/api/community/:id/bookmark', domain: 'community', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql' },
  { method: 'GET', path: '/api/community/accepted-answers', domain: 'community', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'POST', path: '/api/community/:postId/accept-answer', domain: 'community', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'GET', path: '/api/community/:postId/revisions', domain: 'community', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'GET', path: '/api/community/:postId/related', domain: 'community', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'GET', path: '/api/community/reputation/:username', domain: 'community', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0008_v3_community_mentorship.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'GET', path: '/api/search', domain: 'search', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/reports', domain: 'moderation', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/users/search', domain: 'users', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/users/me', domain: 'users', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/users/me/export', domain: 'users', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/users/me/coordination', domain: 'users', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/users/me/coordination', domain: 'users', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/users/me/personalization', domain: 'users', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0033_user_personalization.sql', notes: 'Account-scoped preference storage in Worker D1; Express preview uses its isolated preview adapter.' },
  { method: 'PATCH', path: '/api/users/me/personalization', domain: 'users', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0033_user_personalization.sql', notes: 'Account-scoped preference storage in Worker D1; Express preview uses its isolated preview adapter.' },
  { method: 'DELETE', path: '/api/users/me/personalization', domain: 'users', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0033_user_personalization.sql', notes: 'Account-scoped preference storage in Worker D1; Express preview uses its isolated preview adapter.' },
  { method: 'GET', path: '/api/users/:username', domain: 'users', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/presence/summary', domain: 'presence', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', notes: 'Worker summary is sourced from the global Durable Object and reports availability honestly when realtime is disabled.' },
  { method: 'GET', path: '/api/dashboard', domain: 'dashboard', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/notifications', domain: 'notifications', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/notifications/preferences', domain: 'notifications', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'PATCH', path: '/api/notifications/preferences', domain: 'notifications', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/notifications/:id/read', domain: 'notifications', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/notifications/read-all', domain: 'notifications', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'GET', path: '/api/invitations/mine', domain: 'invitations', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/invitations/:id/respond', domain: 'invitations', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded' },
  { method: 'POST', path: '/api/webhooks/github', domain: 'webhooks', auth: 'webhook', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'HMAC-verified GitHub webhook receiver; exempt from browser Origin CSRF.' },

  // GitHub OAuth & Ecosystem
  { method: 'GET', path: '/api/github/status', domain: 'github', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'githubOAuth' },
  { method: 'GET', path: '/api/github/oauth/start', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubOAuth' },
  { method: 'GET', path: '/api/github/oauth/launch', domain: 'github', auth: 'public', express: 'worker-only', worker: 'capability-gated', proxy: 'direct-only', capabilityKey: 'githubOAuth', migration: '0019_github_oauth_connections.sql' },
  { method: 'GET', path: '/api/github/oauth/callback', domain: 'github', auth: 'public', express: 'worker-only', worker: 'capability-gated', proxy: 'direct-only', capabilityKey: 'githubOAuth', migration: '0019_github_oauth_connections.sql' },
  { method: 'GET', path: '/api/github/callback', domain: 'github', auth: 'public', express: 'preview-adapter', worker: 'deprecated-501', proxy: 'forwarded', notes: 'Legacy callback: Express preview implements PKCE callback adapter when credentials are set; Worker returns 501 pointing to /api/github/oauth/callback.' },
  { method: 'GET', path: '/api/github/connection', domain: 'github', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'githubOAuth' },
  { method: 'DELETE', path: '/api/github/connection', domain: 'github', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'githubOAuth' },
  { method: 'GET', path: '/api/github/capabilities', domain: 'github', auth: 'user', express: 'preview-adapter', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/profile', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/repositories', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'POST', path: '/api/github/repositories', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'ANY', path: '/api/github/repositories/:owner/:repo/*', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql', notes: 'Preview responds with explicit capability-unavailable 503.' },
  { method: 'GET', path: '/api/github/activity', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/analytics', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/github-projects', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/notifications', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'POST', path: '/api/github/notifications/sync', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/organizations', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'GET', path: '/api/github/organizations/:org/repos', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql', notes: 'Express returns 503 via app.use(/api/github/organizations) mount.' },
  { method: 'GET', path: '/api/github/organizations/:org/teams', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql', notes: 'Express returns 503 via app.use(/api/github/organizations) mount.' },
  { method: 'GET', path: '/api/github/copilot', domain: 'github', auth: 'user', express: 'worker-only', worker: 'worker-only', proxy: 'forwarded', capabilityKey: 'githubEcosystem', notes: 'Intentionally Worker-only informational route explaining GitHub OAuth does not expose Copilot APIs.' },
  { method: 'GET', path: '/api/github/packages', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql', notes: 'Preview responds with explicit capability-unavailable 503.' },
  { method: 'POST', path: '/api/github/import-preview', domain: 'github', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'githubOAuth' },
  { method: 'POST', path: '/api/github/import-project', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/github/*', domain: 'github', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'githubEcosystem', migration: '0020_github_ecosystem_integration.sql' },

  // Draftwork Ecosystem (now backed by real preview adapter on Express + D1 on Worker!)
  { method: 'GET', path: '/api/challenges/meta', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/challenges', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/challenges', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/challenges/:slug', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/challenges/:slug/star', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'PATCH', path: '/api/challenges/:slug/status', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/challenges/:slug/submissions', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/challenges/:slug/submissions/:submissionId/reviews', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/challenges/:slug/awards', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },

  { method: 'GET', path: '/api/guilds', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/guilds/:slug', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/join', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/leave', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/squads', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/squads/:squadId/join', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/invitations', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/invitations/:inviteId/respond', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'PATCH', path: '/api/guilds/:slug/members/:userId', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/guilds/:slug/challenges', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },

  { method: 'GET', path: '/api/collaboration/roles', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/collaboration/roles', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/collaboration/roles/:roleId/apply', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/collaboration/applications/mine', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/collaboration/applications/incoming', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'PATCH', path: '/api/collaboration/applications/:appId', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },

  { method: 'GET', path: '/api/ecosystem/achievements', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/ecosystem/leaderboards', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/ecosystem/users/:username/summary', domain: 'ecosystem', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/ecosystem/me/overview', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/ecosystem/recommendations', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/ecosystem/reports', domain: 'ecosystem', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/admin/ecosystem/reports', domain: 'ecosystem', auth: 'mod', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'PATCH', path: '/api/admin/ecosystem/reports/:reportId', domain: 'ecosystem', auth: 'mod', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'GET', path: '/api/admin/ecosystem/reputation-ledger', domain: 'ecosystem', auth: 'mod', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },
  { method: 'POST', path: '/api/admin/ecosystem/reputation/:entryId/reverse', domain: 'ecosystem', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'ecosystem', migration: '0021_draftwork_ecosystem.sql' },

  // Unified Economy & Wallet (real in-memory preview adapter on Express + D1 on Worker!)
  { method: 'GET', path: '/api/economy/overview', domain: 'economy', auth: 'public', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/wallet', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/wallet/transactions', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/wallet/catalog', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/wallet/reconcile', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'POST', path: '/api/wallet/spend', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'POST', path: '/api/wallet/claim-contribution', domain: 'economy', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/admin/economy/overview', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/admin/economy/policies', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'PATCH', path: '/api/admin/economy/policies/:key', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'POST', path: '/api/admin/economy/adjust', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'POST', path: '/api/admin/economy/reverse', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },
  { method: 'GET', path: '/api/admin/economy/events', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0025_atomic_review_outbox.sql' },
  { method: 'POST', path: '/api/admin/economy/events/:id/retry', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0025_atomic_review_outbox.sql' },
  { method: 'GET', path: '/api/admin/economy/reconcile', domain: 'economy', auth: 'admin', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0024_economy_hardening.sql' },
  { method: 'POST', path: '/api/admin/economy/pending/:id/review', domain: 'economy', auth: 'mod', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', capabilityKey: 'economy', migration: '0022_unified_draftwork_economy.sql' },

  // The Academy
  { method: 'GET', path: '/api/academy/status', domain: 'academy', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/health', domain: 'academy', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/videos', domain: 'academy', auth: 'public', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'youtubeSearch' },
  { method: 'GET', path: '/api/academy/overview', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/plan', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0027_ai_authored_academy_plans.sql' },
  { method: 'GET', path: '/api/academy/plan/history', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0034_academy_plan_profile_snapshot.sql' },
  { method: 'GET', path: '/api/academy/plan/:planId', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0034_academy_plan_profile_snapshot.sql', notes: 'Owner-only read-only inspection of active or archived curriculum versions with sanitized public track projection.' },
  { method: 'POST', path: '/api/academy/plan/:planId/restore', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0034_academy_plan_profile_snapshot.sql', notes: 'Owner-only atomic activation of an archived curriculum version without AI regeneration.' },
  { method: 'POST', path: '/api/academy/plan/generate', domain: 'academy', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'academyAi', migration: '0034_academy_plan_profile_snapshot.sql' },
  { method: 'PUT', path: '/api/academy/profile', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/lessons/:lessonId', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/lessons/:lessonId/session/start', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0030_academy_session_lifecycle.sql' },
  { method: 'POST', path: '/api/academy/lessons/:lessonId/session/heartbeat', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0030_academy_session_lifecycle.sql' },
  { method: 'POST', path: '/api/academy/lessons/:lessonId/session/close', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0030_academy_session_lifecycle.sql' },
  { method: 'POST', path: '/api/academy/lessons/:lessonId/progress', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/submissions', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/mentor/messages', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/mentor/ask', domain: 'academy', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'academyAi', migration: '0026_the_academy.sql' },
  { method: 'GET', path: '/api/academy/forum', domain: 'academy', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/forum', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/forum/:id/replies', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/forum/:id/ai-assist', domain: 'academy', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'academyAi', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/forum/:id/accept', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },
  { method: 'POST', path: '/api/academy/forum/:id/report', domain: 'academy', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'academy', migration: '0026_the_academy.sql' },

  // Project automations (D1-backed Worker rules and dry-run history)
  { method: 'GET', path: '/api/projects/:slug/automations', domain: 'automation', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0010_v3_ai_automation_admin.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'POST', path: '/api/projects/:slug/automations', domain: 'automation', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0010_v3_ai_automation_admin.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'POST', path: '/api/projects/:slug/automations/:id/dry-run', domain: 'automation', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0010_v3_ai_automation_admin.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },
  { method: 'DELETE', path: '/api/projects/:slug/automations/:id', domain: 'automation', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0010_v3_ai_automation_admin.sql', notes: 'Implemented with authenticated D1-backed Worker storage.' },

  // Phase 2.6 project collaboration extensions (invitations, dependencies, reactions, onboarding, docs, ADRs, RFCs, changelog, templates, attachments, updates)
  { method: 'ANY', path: '/api/projects/:slug/invitations/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/tasks/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/discussions/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/onboarding/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/docs/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'POST', path: '/api/projects/:slug/diagrams/validate', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/adrs/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/rfcs/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/changelog/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/task-templates/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/attachments/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },
  { method: 'ANY', path: '/api/projects/:slug/updates/*', domain: 'projects', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0004_phase26_collaboration.sql' },

  // Modular platform subsystems (v3, v4, Network, v6, v7 Gaming, v8 Nysor Lobby, AI Assistant, Realtime)
  { method: 'ANY', path: '/api/api-keys/*', domain: 'api-keys', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0010_v3_ai_automation_admin.sql' },
  { method: 'ANY', path: '/api/mentorship/*', domain: 'mentorship', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Mentorship has public mentor/resource discovery and authenticated profiles, plans and requests. Each concrete handler must enforce its own route/resource authorization.', migration: '0008_v3_community_mentorship.sql' },
  { method: 'ANY', path: '/api/organizations/*', domain: 'organizations', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Organizations include public discovery and authenticated organization management. Each concrete handler must enforce its own route/resource authorization.', migration: '0009_v3_orgs_opportunities.sql' },
  { method: 'ANY', path: '/api/opportunities/*', domain: 'opportunities', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Opportunities include public listings and authenticated publishing, applications and personal views. Each concrete handler must enforce its own route/resource authorization.', migration: '0009_v3_orgs_opportunities.sql' },
  { method: 'ANY', path: '/api/talent/*', domain: 'talent', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0009_v3_orgs_opportunities.sql' },
  { method: 'ANY', path: '/api/portfolio/*', domain: 'portfolio', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Portfolio includes public profile/case-study reads and authenticated owner editing. Each concrete handler must enforce its own route/resource authorization.', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'GET', path: '/api/case-studies/:username/:slug', domain: 'portfolio', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'GET', path: '/api/reputation/:username', domain: 'reputation', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'GET', path: '/api/marketplace/meta', domain: 'marketplace', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/freelance/*', domain: 'freelance', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Freelance includes public service listings and authenticated seller dashboards, orders and mutations. Each concrete handler must enforce its own route/resource authorization.', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/hiring/*', domain: 'hiring', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Hiring includes public job/talent reads and authenticated recruiter pipelines, shortlists and privacy controls. Each concrete handler must enforce its own route/resource authorization.', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/contracts/*', domain: 'contracts', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Contracts expose public read routes and authenticated participant operations. Each concrete handler must enforce its own route/resource authorization.', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/achievements/*', domain: 'achievements', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Achievements include public catalogs/profiles and authenticated account connections and claims. Each concrete handler must enforce its own route/resource authorization.', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/eligibility/*', domain: 'eligibility', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/disputes/*', domain: 'disputes', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'POST', path: '/api/attribution-disputes', domain: 'disputes', auth: 'user', express: 'parity', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'GET', path: '/api/admin/attribution-disputes', domain: 'disputes', auth: 'mod', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0005_v4_portfolio_marketplace.sql' },
  { method: 'ANY', path: '/api/payments/*', domain: 'payments', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'payments' },
  { method: 'ANY', path: '/api/cloud/*', domain: 'cloud', auth: 'user', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'cloudCompute' },
  { method: 'ANY', path: '/api/extensions/*', domain: 'extensions', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Extensions include public catalog/metadata reads and authenticated creator/install operations. Each concrete handler must enforce its own route/resource authorization.', migration: '0013_v6_extensions_cloud.sql' },
  { method: 'GET', path: '/api/network/voice/status', domain: 'network', auth: 'public', express: 'parity', worker: 'parity', proxy: 'forwarded', capabilityKey: 'voiceChat' },
  { method: 'PATCH', path: '/api/network/spaces/:slug/members/:userId', domain: 'network', auth: 'user', express: 'preview-adapter', worker: 'parity', proxy: 'forwarded', migration: '0011_network_social_discovery.sql' },
  { method: 'ANY', path: '/api/network/*', domain: 'network', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Network includes public discovery and authenticated profile, connection, messaging, space and moderation actions. Each concrete handler must enforce its own route/resource authorization.', migration: '0011_network_social_discovery.sql' },
  { method: 'ANY', path: '/api/gaming/*', domain: 'gaming', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Gaming includes public metadata/catalog/leaderboard reads and authenticated progression, submissions and management. Each concrete handler must enforce its own route/resource authorization.', migration: '0014_v7_gaming_hub.sql' },
  { method: 'ANY', path: '/api/nysor/*', domain: 'nysor', auth: 'mixed', express: 'parity', worker: 'parity', proxy: 'forwarded', notes: 'Nysor includes public metadata/quest/room reads and authenticated progression, claims and stewardship operations. Each concrete handler must enforce its own route/resource authorization.', migration: '0015_v8_nysor_lobby.sql' },
  { method: 'ANY', path: '/api/ai/*', domain: 'ai', auth: 'mixed', express: 'capability-gated', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'aiAssistant', notes: 'AI includes public status/task metadata and authenticated execution. Each concrete handler must enforce its own route/resource authorization.' },
  { method: 'GET', path: '/api/realtime/status', domain: 'realtime', auth: 'public', express: 'preview-adapter', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'realtime', migration: '0031_realtime_tickets.sql' },
  { method: 'POST', path: '/api/realtime/ticket', domain: 'realtime', auth: 'user', express: 'preview-adapter', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'realtime', migration: '0031_realtime_tickets.sql', notes: 'Issues 30s single-use origin-bound WebSocket connection ticket; stores only SHA-256 hash.' },
  { method: 'ANY', path: '/api/world/*', domain: 'realtime', auth: 'user', express: 'worker-only', worker: 'capability-gated', proxy: 'forwarded', capabilityKey: 'realtime', migration: '0035_world_multiplayer_servers.sql', notes: 'NOCTURNE World-only 25-player server directory, matchmaking, Join Friend, invitations, and two-phase server switching. Never applies limits to Work/Projects/Academy.' },
  { method: 'ANY', path: '/api/admin/*', domain: 'admin', auth: 'mod', express: 'parity', worker: 'parity', proxy: 'forwarded' },
];

export function buildEndpointRegistrySummary() {
  const counts = {
    total: API_ENDPOINT_REGISTRY.length,
    expressParity: 0,
    expressPreviewAdapter: 0,
    expressCapabilityGated: 0,
    expressWorkerOnly: 0,
    expressMissing: 0,
    workerMissing: 0,
    notImplemented501: 0,
    deprecated501: 0,
  };
  for (const r of API_ENDPOINT_REGISTRY) {
    if (r.express === 'parity') counts.expressParity += 1;
    else if (r.express === 'preview-adapter') counts.expressPreviewAdapter += 1;
    else if (r.express === 'capability-gated') counts.expressCapabilityGated += 1;
    else if (r.express === 'worker-only') counts.expressWorkerOnly += 1;
    else if (r.express === 'missing') counts.expressMissing += 1;
    if (r.worker === 'missing') counts.workerMissing += 1;
    if (r.express === 'not-implemented-501' || r.worker === 'not-implemented-501') counts.notImplemented501 += 1;
    if (r.express === 'deprecated-501' || r.worker === 'deprecated-501') counts.deprecated501 += 1;
  }
  return counts;
}
