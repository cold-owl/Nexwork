import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  Bell,
  Building2,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitFork,
  GitPullRequest,
  KanbanSquare,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { formatRelativeDate } from '../lib/format';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/StateViews';
import { SafeMarkdown } from '../components/ui/SafeMarkdown';
import type { ProjectSummary } from '../types/domain';

type HubTab = 'repositories' | 'organizations' | 'projects' | 'activity' | 'permissions';

interface GithubRepoItem {
  githubRepoId: string;
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  homepageUrl: string | null;
  defaultBranch: string;
  primaryLanguage: string | null;
  topics: string[];
  licenseSpdx: string | null;
  visibility: string;
  isPrivate: boolean;
  isArchived: boolean;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  updatedAt: string | null;
  pushedAt: string | null;
  linkedProject: {
    projectId: string;
    slug: string;
    name: string;
    syncStatus: string;
    lastSyncedAt: string | null;
  } | null;
}

interface ReposResponse {
  repositories: GithubRepoItem[];
  page: number;
  perPage: number;
  hasMore: boolean;
  privateAccessAvailable: boolean;
  privateAccessNotice: string | null;
  languages: string[];
  cached: boolean;
  rateLimitRemaining: number | null;
}

interface CapabilityRow {
  id: string;
  label: string;
  category: string;
  available: boolean;
  readAvailable: boolean;
  writeAvailable: boolean;
  requiredScopes: string[];
  recommendedTier: string;
  endpointSummary: string;
  reason: string;
}

interface PermissionTier {
  id: string;
  label: string;
  description: string;
  scopes: string[];
}

interface CapabilitiesResponse {
  connected: boolean;
  scopes: string;
  grantedScopes: string[];
  capabilities: CapabilityRow[];
  tiers: PermissionTier[];
  copilot: { apiSupported: boolean; message: string };
}

interface AnalyticsResponse {
  cachedRepositories: number;
  totalStars: number;
  totalForks: number;
  linkedProjects: number;
  unlinkedOwnedProjects: number;
  linkedTaskItems: number;
  recentSyncs: Array<{ status: string; createdAt: string }>;
}

interface OrgItem {
  id: number | string;
  login: string;
  description: string | null;
  avatarUrl: string | null;
  url: string;
}

interface GhProjectV2 {
  id: string;
  number: number;
  title: string;
  url: string | null;
  closed: boolean;
  description: string | null;
  itemCount: number;
}

interface ActivityEvent {
  id: string;
  type: string;
  repo: string;
  createdAt: string | null;
  summary: string;
  url: string | null;
}

interface GhNotification {
  id: string;
  reason: string;
  unread: boolean;
  updatedAt: string | null;
  title: string;
  subjectType: string;
  repoFullName: string;
  repoUrl: string | null;
}

const HUB_TABS: Array<{ id: HubTab; label: string; icon: typeof FolderGit2 }> = [
  { id: 'repositories', label: 'Repositories', icon: FolderGit2 },
  { id: 'organizations', label: 'Organizations', icon: Building2 },
  { id: 'projects', label: 'GitHub Projects', icon: KanbanSquare },
  { id: 'activity', label: 'Activity & Alerts', icon: Activity },
  { id: 'permissions', label: 'Permissions & Analytics', icon: ShieldCheck },
];

export default function RepositoriesPage() {
  const { user, authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab');
  const activeTab: HubTab =
    rawTab === 'organizations' || rawTab === 'projects' || rawTab === 'activity' || rawTab === 'permissions'
      ? rawTab
      : 'repositories';

  const setTab = (tab: HubTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'repositories') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  useEffect(() => {
    updatePageSeo({
      title: 'GitHub Repositories',
      description: 'Browse connected GitHub repositories, organizations, projects, activity, and link them to Nexwork workspaces.',
      path: '/repositories',
      robots: 'noindex,nofollow',
    });
  }, []);

  // Connection & capabilities
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capError, setCapError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);

  // Repositories state
  const [repos, setRepos] = useState<GithubRepoItem[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [privateNotice, setPrivateNotice] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [rateLimit, setRateLimit] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [visibility, setVisibility] = useState<'all' | 'public' | 'private'>('all');
  const [languageFilter, setLanguageFilter] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'pushed' | 'full_name'>('updated');
  const [page, setPage] = useState(1);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);

  // User's Nexwork projects (for Link to existing project)
  const [myProjects, setMyProjects] = useState<ProjectSummary[]>([]);
  const [linkingRepo, setLinkingRepo] = useState<GithubRepoItem | null>(null);
  const [linkTargetSlug, setLinkTargetSlug] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Create repository modal/panel
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPrivate, setNewPrivate] = useState(false);
  const [newAutoInit, setNewAutoInit] = useState(true);
  const [newConfirmed, setNewConfirmed] = useState(false);

  // Inline repository explorer drawer
  const [selectedRepo, setSelectedRepo] = useState<GithubRepoItem | null>(null);
  const [explorerTab, setExplorerTab] = useState<'readme' | 'branches' | 'commits' | 'issues' | 'pulls' | 'releases'>('readme');
  const [explorerLoading, setExplorerLoading] = useState(false);
  const [explorerError, setExplorerError] = useState<string | null>(null);
  const [readmeContent, setReadmeContent] = useState<string | null>(null);
  const [repoBranches, setRepoBranches] = useState<Array<{ name: string; sha: string; protected: boolean }>>([]);
  const [repoCommits, setRepoCommits] = useState<Array<{ sha: string; shortSha?: string; message: string; authorName: string; authorLogin: string | null; date: string | null; htmlUrl: string | null }>>([]);
  const [repoIssues, setRepoIssues] = useState<Array<{ number: number; title: string; state: string; authorLogin: string | null; htmlUrl: string | null }>>([]);
  const [repoPulls, setRepoPulls] = useState<Array<{ number: number; title: string; state: string; authorLogin: string | null; htmlUrl: string | null }>>([]);
  const [repoReleases, setRepoReleases] = useState<Array<{ tagName: string; name: string; publishedAt: string | null; htmlUrl: string | null }>>([]);

  // Organizations tab
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [orgsError, setOrgsError] = useState<string | null>(null);
  const [loadingOrgs, setLoadingOrgs] = useState(false);
  const [selectedOrg, setSelectedOrg] = useState<string | null>(null);
  const [orgTeams, setOrgTeams] = useState<Array<{ name: string; slug: string; privacy: string }>>([]);
  const [orgRepos, setOrgRepos] = useState<GithubRepoItem[]>([]);

  // GitHub Projects v2 tab
  const [ghProjects, setGhProjects] = useState<GhProjectV2[]>([]);
  const [ghProjectsMsg, setGhProjectsMsg] = useState<string | null>(null);
  const [loadingGhProjects, setLoadingGhProjects] = useState(false);

  // Activity & Notifications tab
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [ghNotifications, setGhNotifications] = useState<GhNotification[]>([]);
  const [activityMsg, setActivityMsg] = useState<string | null>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const loadCapabilities = useCallback(async () => {
    if (!user) return;
    try {
      const cap = await apiRequest<CapabilitiesResponse>('/api/github/capabilities');
      setCapabilities(cap);
      setCapError(null);
      if (cap.connected) {
        apiRequest<AnalyticsResponse>('/api/github/analytics')
          .then(setAnalytics)
          .catch(() => setAnalytics(null));
      }
    } catch (err) {
      setCapError(err instanceof Error ? err.message : 'Unable to check GitHub capabilities.');
    }
  }, [user]);

  const loadRepos = useCallback(
    async (opts?: { refresh?: boolean; targetPage?: number }) => {
      if (!user) return;
      setLoadingRepos(true);
      setRepoError(null);
      const p = opts?.targetPage ?? page;
      const params = new URLSearchParams();
      params.set('page', String(p));
      params.set('per_page', '24');
      params.set('sort', sortBy);
      if (visibility !== 'all') params.set('visibility', visibility);
      if (languageFilter) params.set('language', languageFilter);
      if (search.trim()) params.set('q', search.trim());
      if (opts?.refresh) params.set('refresh', '1');
      try {
        const res = await apiRequest<ReposResponse>(`/api/github/repositories?${params.toString()}`);
        setRepos(res.repositories);
        setLanguages(res.languages);
        setPrivateNotice(res.privateAccessNotice);
        setHasMore(res.hasMore);
        setRateLimit(res.rateLimitRemaining);
      } catch (err) {
        setRepoError(err instanceof Error ? err.message : 'Could not load GitHub repositories.');
      } finally {
        setLoadingRepos(false);
      }
    },
    [user, page, sortBy, visibility, languageFilter, search],
  );

  const loadMyProjects = useCallback(async () => {
    if (!user) return;
    try {
      const dash = await apiRequest<{ createdProjects: ProjectSummary[]; joinedProjects: ProjectSummary[] }>('/api/dashboard');
      const combined = [...dash.createdProjects, ...dash.joinedProjects];
      setMyProjects(combined.filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i));
    } catch {
      // Optional helper list
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadCapabilities();
      loadMyProjects();
    }
  }, [user, loadCapabilities, loadMyProjects]);

  useEffect(() => {
    if (user && capabilities?.connected && activeTab === 'repositories') {
      loadRepos();
    }
  }, [user, capabilities?.connected, activeTab, page, sortBy, visibility, languageFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user || !capabilities?.connected) return;
    if (activeTab === 'organizations') {
      setLoadingOrgs(true);
      setOrgsError(null);
      apiRequest<{ organizations: OrgItem[]; notice?: string }>('/api/github/organizations')
        .then((res) => {
          setOrgs(res.organizations ?? []);
          if (res.notice) setOrgsError(res.notice);
        })
        .catch((err) => setOrgsError(err instanceof Error ? err.message : 'Could not load organizations.'))
        .finally(() => setLoadingOrgs(false));
    } else if (activeTab === 'projects') {
      setLoadingGhProjects(true);
      setGhProjectsMsg(null);
      apiRequest<{ available: boolean; message?: string; projects: GhProjectV2[] }>('/api/github/github-projects')
        .then((res) => {
          setGhProjects(res.projects ?? []);
          if (!res.available && res.message) setGhProjectsMsg(res.message);
        })
        .catch((err) => setGhProjectsMsg(err instanceof Error ? err.message : 'Could not load GitHub Projects.'))
        .finally(() => setLoadingGhProjects(false));
    } else if (activeTab === 'activity') {
      setLoadingActivity(true);
      setActivityMsg(null);
      Promise.all([
        apiRequest<{ events: ActivityEvent[] }>('/api/github/activity').catch(() => ({ events: [] })),
        apiRequest<{ available?: boolean; message?: string; notifications: GhNotification[] }>('/api/github/notifications').catch(
          (err) => ({ available: false, message: err instanceof Error ? err.message : 'Notifications unavailable.', notifications: [] }),
        ),
      ])
        .then(([ev, notif]) => {
          setEvents(ev.events ?? []);
          setGhNotifications(notif.notifications ?? []);
          if (notif.available === false && notif.message) setActivityMsg(notif.message);
        })
        .finally(() => setLoadingActivity(false));
    }
  }, [user, capabilities?.connected, activeTab]);

  const openRepoExplorer = async (repo: GithubRepoItem, tab: typeof explorerTab = 'readme') => {
    setSelectedRepo(repo);
    setExplorerTab(tab);
    setExplorerLoading(true);
    setExplorerError(null);
    try {
      const base = `/api/github/repositories/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
      if (tab === 'readme') {
        const res = await apiRequest<{ content: string | null }>(`${base}/readme`);
        setReadmeContent(res.content);
      } else if (tab === 'branches') {
        const res = await apiRequest<{ branches: Array<{ name: string; sha: string; protected: boolean }> }>(`${base}/branches`);
        setRepoBranches(res.branches ?? []);
      } else if (tab === 'commits') {
        const res = await apiRequest<{ commits: typeof repoCommits }>(`${base}/commits`);
        setRepoCommits(res.commits ?? []);
      } else if (tab === 'issues') {
        const res = await apiRequest<{ issues: typeof repoIssues }>(`${base}/issues?state=open`);
        setRepoIssues(res.issues ?? []);
      } else if (tab === 'pulls') {
        const res = await apiRequest<{ pulls: typeof repoPulls }>(`${base}/pulls?state=open`);
        setRepoPulls(res.pulls ?? []);
      } else if (tab === 'releases') {
        const res = await apiRequest<{ releases: typeof repoReleases }>(`${base}/releases`);
        setRepoReleases(res.releases ?? []);
      }
    } catch (err) {
      setExplorerError(err instanceof Error ? err.message : 'Could not fetch repository details.');
    } finally {
      setExplorerLoading(false);
    }
  };

  const handleImportProject = async (repo: GithubRepoItem) => {
    setBusyKey(`import-${repo.githubRepoId}`);
    setNotice(null);
    try {
      const res = await apiRequest<{ project: { slug: string; name: string } }>('/api/github/import-project', {
        method: 'POST',
        body: JSON.stringify({ owner: repo.owner, repo: repo.name }),
      });
      setNotice({ kind: 'ok', text: `Imported ${repo.fullName} into Nexwork project "${res.project.name}".` });
      await loadRepos({ refresh: true });
      await loadMyProjects();
      navigate(`/projects/${res.project.slug}?tab=github`);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not import repository.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLinkToExisting = async (e: FormEvent) => {
    e.preventDefault();
    if (!linkingRepo || !linkTargetSlug) return;
    setBusyKey('link-existing');
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${encodeURIComponent(linkTargetSlug)}/github/link`, {
        method: 'POST',
        body: JSON.stringify({ owner: linkingRepo.owner, repo: linkingRepo.name }),
      });
      setNotice({ kind: 'ok', text: `Linked ${linkingRepo.fullName} to project "${linkTargetSlug}".` });
      setLinkingRepo(null);
      setLinkTargetSlug('');
      await loadRepos({ refresh: true });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not link repository.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRepo = async (e: FormEvent) => {
    e.preventDefault();
    if (!newConfirmed) return;
    setBusyKey('create-repo');
    setNotice(null);
    try {
      const res = await apiRequest<{ repository: GithubRepoItem }>('/api/github/repositories', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDesc.trim(),
          private: newPrivate,
          autoInit: newAutoInit,
          confirmed: true,
        }),
      });
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewPrivate(false);
      setNewConfirmed(false);
      setNotice({ kind: 'ok', text: `Created GitHub repository ${res.repository.fullName}.` });
      await loadRepos({ refresh: true, targetPage: 1 });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not create repository.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectOrg = async (orgLogin: string) => {
    setSelectedOrg(orgLogin);
    setOrgTeams([]);
    setOrgRepos([]);
    try {
      const [tRes, rRes] = await Promise.all([
        apiRequest<{ teams: Array<{ name: string; slug: string; privacy: string }> }>(`/api/github/organizations/${encodeURIComponent(orgLogin)}/teams`).catch(() => ({ teams: [] })),
        apiRequest<{ repositories: GithubRepoItem[] }>(`/api/github/organizations/${encodeURIComponent(orgLogin)}/repos`).catch(() => ({ repositories: [] })),
      ]);
      setOrgTeams(tRes.teams ?? []);
      setOrgRepos(rRes.repositories ?? []);
    } catch {
      // handled per request
    }
  };

  const handleSyncNotifications = async () => {
    setBusyKey('sync-notifs');
    setNotice(null);
    try {
      const res = await apiRequest<{ ok?: boolean; imported?: number; message?: string }>('/api/github/notifications/sync', {
        method: 'POST',
      });
      setNotice({ kind: 'ok', text: res.message ?? `Synced ${res.imported ?? 0} GitHub notification${res.imported === 1 ? '' : 's'} into Nexwork.` });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not sync GitHub notifications.' });
    } finally {
      setBusyKey(null);
    }
  };

  const canUpgradeWrite = useMemo(
    () => Boolean(capabilities?.grantedScopes?.some((s) => s === 'repo' || s === 'public_repo')),
    [capabilities],
  );

  if (authLoading) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12">
        <div className="h-7 w-48 rounded bg-surface-hover animate-pulse" />
        <div className="mt-4 h-4 w-80 rounded bg-surface-hover animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Sign in to browse GitHub repositories"
          description="Connect your GitHub account inside Settings to browse repositories, import projects, track issues and pull requests, and sync activity."
          action={<LinkButton to="/login?next=/repositories">Sign in</LinkButton>}
        />
      </div>
    );
  }

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-8 lg:py-12 space-y-6">
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Link to="/dashboard" className="hover:text-ink transition-colors">Dashboard</Link>
            <span aria-hidden="true">/</span>
            <span className="text-ink-secondary">GitHub Hub</span>
          </div>
          <div className="flex items-center gap-3">
            {user.githubAvatarUrl ? (
              <img
                src={user.githubAvatarUrl}
                alt={user.githubUsername ? `${user.githubUsername} GitHub avatar` : 'GitHub avatar'}
                className="w-9 h-9 rounded-full border border-line object-cover shrink-0"
              />
            ) : null}
            <div>
              <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">
                GitHub Development Hub
              </h1>
              <p className="text-sm text-ink-secondary mt-0.5">
                {user.githubUsername ? (
                  <>
                    Connected as <span className="font-mono text-ink">@{user.githubUsername}</span>
                    {rateLimit !== null ? <span className="text-ink-muted"> · {rateLimit} API requests left</span> : null}
                  </>
                ) : (
                  'Connect GitHub to bring repositories, issues, PRs, CI, and activity into Nexwork.'
                )}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <LinkButton to="/settings#github" variant="secondary" size="sm">
            Connection &amp; Scopes
          </LinkButton>
          {capabilities?.connected ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={loadingRepos}
              onClick={() => {
                loadCapabilities();
                loadRepos({ refresh: true });
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRepos ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </Button>
          ) : null}
          {capabilities?.connected && canUpgradeWrite ? (
            <Button size="sm" variant="primary" onClick={() => setCreateOpen((v) => !v)}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New repository
            </Button>
          ) : null}
        </div>
      </header>

      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2.5 border rounded-md bg-surface text-sm flex items-center justify-between gap-3 ${
            notice.kind === 'error' ? 'border-danger/50 text-danger' : 'border-line-strong text-ink'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {capError ? (
        <div role="alert" className="px-4 py-3 border border-danger/40 rounded-lg bg-surface text-sm text-danger">
          {capError}
        </div>
      ) : null}

      {capabilities && !capabilities.connected ? (
        <EmptyState
          title="GitHub account not connected"
          description="Link your GitHub account in Settings to browse repositories, import projects, review pull requests, monitor Actions, and view permissions."
          action={<LinkButton to="/settings">Connect GitHub in Settings</LinkButton>}
        />
      ) : (
        <>
          <div className="border-b border-line overflow-x-auto">
            <div role="tablist" aria-label="GitHub hub sections" className="flex items-center gap-6 min-w-max">
              {HUB_TABS.map(({ id, label, icon: Icon }) => {
                const selected = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(id)}
                    className={`relative py-3 text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                      selected ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    {label}
                    {selected ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          {activeTab === 'repositories' ? (
            <div className="space-y-5">
              {privateNotice ? (
                <div className="rounded-lg border border-line bg-surface px-4 py-3 text-xs text-ink-secondary flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>{privateNotice}</span>
                  <Link to="/settings" className="font-medium text-ink hover:text-accent whitespace-nowrap shrink-0">
                    Upgrade permissions &rarr;
                  </Link>
                </div>
              ) : null}

              {createOpen ? (
                <form onSubmit={handleCreateRepo} className="rounded-lg border border-line-strong bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">Create a new GitHub repository</h2>
                    <button type="button" onClick={() => setCreateOpen(false)} className="text-ink-muted hover:text-ink cursor-pointer">
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="repository-name"
                      className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink font-mono"
                    />
                    <input
                      type="text"
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-5 text-xs text-ink-secondary">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={newPrivate} onChange={(e) => setNewPrivate(e.target.checked)} />
                      Private repository (requires repo scope)
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={newAutoInit} onChange={(e) => setNewAutoInit(e.target.checked)} />
                      Initialize with README
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-ink font-medium cursor-pointer pt-1">
                    <input type="checkbox" checked={newConfirmed} onChange={(e) => setNewConfirmed(e.target.checked)} required />
                    I confirm creating this repository directly on my GitHub account.
                  </label>
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" variant="primary" disabled={!newConfirmed || busyKey === 'create-repo'}>
                      {busyKey === 'create-repo' ? 'Creating...' : 'Create on GitHub'}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : null}

              {linkingRepo ? (
                <form onSubmit={handleLinkToExisting} className="rounded-lg border border-line-strong bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">
                      Link <span className="font-mono">{linkingRepo.fullName}</span> to a Nexwork project
                    </h2>
                    <button type="button" onClick={() => setLinkingRepo(null)} className="text-ink-muted hover:text-ink cursor-pointer">
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      required
                      value={linkTargetSlug}
                      onChange={(e) => setLinkTargetSlug(e.target.value)}
                      className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
                    >
                      <option value="">Select a Nexwork project...</option>
                      {myProjects.map((p) => (
                        <option key={p.id} value={p.slug}>
                          {p.name} ({p.slug})
                        </option>
                      ))}
                    </select>
                    <Button type="submit" size="sm" variant="primary" disabled={busyKey === 'link-existing' || !linkTargetSlug}>
                      {busyKey === 'link-existing' ? 'Linking...' : 'Link repository'}
                    </Button>
                  </div>
                </form>
              ) : null}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  loadRepos({ targetPage: 1 });
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search repositories, descriptions, or topics..."
                  className="flex-1 min-w-[220px] rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
                <select
                  aria-label="Visibility filter"
                  value={visibility}
                  onChange={(e) => {
                    setVisibility(e.target.value as 'all' | 'public' | 'private');
                    setPage(1);
                  }}
                  className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                >
                  <option value="all">All visibility</option>
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
                <select
                  aria-label="Language filter"
                  value={languageFilter}
                  onChange={(e) => {
                    setLanguageFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                >
                  <option value="">All languages</option>
                  {languages.map((lang) => (
                    <option key={lang} value={lang.toLowerCase()}>
                      {lang}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Sort repositories"
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as 'updated' | 'pushed' | 'full_name');
                    setPage(1);
                  }}
                  className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                >
                  <option value="updated">Recently updated</option>
                  <option value="pushed">Recently pushed</option>
                  <option value="full_name">Name (A–Z)</option>
                </select>
                <Button type="submit" size="sm" variant="secondary">Apply</Button>
              </form>

              {repoError ? (
                <div role="alert" className="rounded-lg border border-danger/40 bg-surface p-4 text-sm text-danger">
                  {repoError}
                </div>
              ) : loadingRepos ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-36 rounded-lg border border-line bg-surface animate-pulse" />
                  ))}
                </div>
              ) : repos.length === 0 ? (
                <EmptyState
                  title="No matching repositories"
                  description="Try clearing your search or filters, or upgrade scopes in Settings to view private repositories."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {repos.map((repo) => (
                    <article
                      key={repo.githubRepoId}
                      className="rounded-lg border border-line bg-surface p-5 flex flex-col justify-between gap-4 hover:border-line-strong transition-colors"
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => openRepoExplorer(repo, 'readme')}
                                className="font-mono text-sm font-semibold text-ink hover:text-accent transition-colors text-left break-all cursor-pointer"
                              >
                                {repo.fullName}
                              </button>
                              {repo.isPrivate ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-ink-muted">
                                  <Lock className="w-3 h-3" aria-hidden="true" /> private
                                </span>
                              ) : null}
                              {repo.isArchived ? (
                                <span className="text-[11px] font-mono text-ink-muted">archived</span>
                              ) : null}
                            </div>
                            {repo.description ? (
                              <p className="mt-1 text-xs text-ink-secondary line-clamp-2">{repo.description}</p>
                            ) : null}
                          </div>
                          <a
                            href={repo.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${repo.fullName} on GitHub`}
                            className="text-ink-muted hover:text-ink shrink-0"
                          >
                            <ExternalLink className="w-4 h-4" aria-hidden="true" />
                          </a>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-ink-muted tabular-nums">
                          {repo.primaryLanguage ? <span className="text-ink-secondary">{repo.primaryLanguage}</span> : null}
                          <span className="inline-flex items-center gap-1">
                            <Star className="w-3 h-3" aria-hidden="true" /> {repo.stargazersCount}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <GitFork className="w-3 h-3" aria-hidden="true" /> {repo.forksCount}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <GitBranch className="w-3 h-3" aria-hidden="true" /> {repo.defaultBranch}
                          </span>
                          {repo.updatedAt ? <span>Updated {formatRelativeDate(repo.updatedAt)}</span> : null}
                        </div>

                        {repo.topics.length > 0 ? (
                          <p className="text-[11px] font-mono text-ink-muted truncate">
                            {repo.topics.slice(0, 6).join(' · ')}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line">
                        {repo.linkedProject ? (
                          <Link
                            to={`/projects/${repo.linkedProject.slug}?tab=github`}
                            className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:text-accent"
                          >
                            Linked: {repo.linkedProject.name}
                            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </Link>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busyKey === `import-${repo.githubRepoId}`}
                              onClick={() => handleImportProject(repo)}
                            >
                              {busyKey === `import-${repo.githubRepoId}` ? 'Importing...' : 'Import as project'}
                            </Button>
                            {myProjects.length > 0 ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setLinkingRepo(repo);
                                  setLinkTargetSlug('');
                                }}
                              >
                                Link existing
                              </Button>
                            ) : null}
                          </div>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => openRepoExplorer(repo, 'readme')}>
                          Inspect
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {!loadingRepos && (page > 1 || hasMore) ? (
                <div className="flex items-center justify-between pt-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">Page {page}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!hasMore}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              ) : null}

              {selectedRepo ? (
                <section className="rounded-lg border border-line-strong bg-surface p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                    <div>
                      <h2 className="font-mono text-base font-semibold text-ink">{selectedRepo.fullName}</h2>
                      <p className="text-xs text-ink-muted mt-0.5">
                        {selectedRepo.licenseSpdx ?? 'No license'} · Default branch <span className="font-mono">{selectedRepo.defaultBranch}</span> · {selectedRepo.openIssuesCount} open issues
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={selectedRepo.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1"
                      >
                        View on GitHub <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                      <button type="button" onClick={() => setSelectedRepo(null)} aria-label="Close inspector" className="text-ink-muted hover:text-ink cursor-pointer">
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 overflow-x-auto border-b border-line">
                    {(['readme', 'branches', 'commits', 'issues', 'pulls', 'releases'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => openRepoExplorer(selectedRepo, t)}
                        className={`pb-2 text-xs font-medium uppercase tracking-wide whitespace-nowrap border-b-2 cursor-pointer ${
                          explorerTab === t ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>

                  {explorerLoading ? (
                    <p className="text-xs text-ink-muted">Loading {explorerTab} from GitHub...</p>
                  ) : explorerError ? (
                    <p className="text-xs text-danger">{explorerError}</p>
                  ) : explorerTab === 'readme' ? (
                    readmeContent ? (
                      <div className="max-h-96 overflow-y-auto pr-2">
                        <SafeMarkdown content={readmeContent} />
                      </div>
                    ) : (
                      <p className="text-xs text-ink-muted">No README found in this repository.</p>
                    )
                  ) : explorerTab === 'branches' ? (
                    <ul className="divide-y divide-line text-xs font-mono">
                      {repoBranches.map((b) => (
                        <li key={b.name} className="py-2 flex items-center justify-between gap-2">
                          <span className="text-ink">{b.name}</span>
                          <span className="text-ink-muted">
                            {b.protected ? 'protected · ' : ''}
                            {b.sha.slice(0, 7)}
                          </span>
                        </li>
                      ))}
                      {repoBranches.length === 0 ? <li className="py-2 text-ink-muted">No branches returned.</li> : null}
                    </ul>
                  ) : explorerTab === 'commits' ? (
                    <ul className="divide-y divide-line text-xs">
                      {repoCommits.map((c) => (
                        <li key={c.sha} className="py-2 flex flex-wrap items-center justify-between gap-2">
                          <a href={c.htmlUrl ?? selectedRepo.htmlUrl} target="_blank" rel="noreferrer" className="text-ink hover:text-accent font-medium truncate max-w-xl">
                            {c.message.split('\n')[0]}
                          </a>
                          <span className="font-mono text-ink-muted">
                            {c.authorLogin ?? c.authorName} · {c.shortSha ?? c.sha.slice(0, 7)}{c.date ? ` · ${formatRelativeDate(c.date)}` : ''}
                          </span>
                        </li>
                      ))}
                      {repoCommits.length === 0 ? <li className="py-2 text-ink-muted">No commits returned.</li> : null}
                    </ul>
                  ) : explorerTab === 'issues' ? (
                    <ul className="divide-y divide-line text-xs">
                      {repoIssues.map((iss) => (
                        <li key={iss.number} className="py-2 flex items-center justify-between gap-2">
                          <a href={iss.htmlUrl ?? selectedRepo.htmlUrl} target="_blank" rel="noreferrer" className="text-ink hover:text-accent truncate">
                            <span className="font-mono text-ink-muted mr-1.5">#{iss.number}</span>
                            {iss.title}
                          </a>
                          <span className="font-mono text-ink-muted shrink-0">{iss.state}</span>
                        </li>
                      ))}
                      {repoIssues.length === 0 ? <li className="py-2 text-ink-muted">No open issues.</li> : null}
                    </ul>
                  ) : explorerTab === 'pulls' ? (
                    <ul className="divide-y divide-line text-xs">
                      {repoPulls.map((pr) => (
                        <li key={pr.number} className="py-2 flex items-center justify-between gap-2">
                          <a href={pr.htmlUrl ?? selectedRepo.htmlUrl} target="_blank" rel="noreferrer" className="text-ink hover:text-accent truncate inline-flex items-center gap-1.5">
                            <GitPullRequest className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                            <span className="font-mono text-ink-muted">#{pr.number}</span>
                            {pr.title}
                          </a>
                          <span className="font-mono text-ink-muted shrink-0">{pr.state}</span>
                        </li>
                      ))}
                      {repoPulls.length === 0 ? <li className="py-2 text-ink-muted">No open pull requests.</li> : null}
                    </ul>
                  ) : (
                    <ul className="divide-y divide-line text-xs">
                      {repoReleases.map((rel) => (
                        <li key={rel.tagName} className="py-2 flex items-center justify-between gap-2">
                          <a href={rel.htmlUrl ?? selectedRepo.htmlUrl} target="_blank" rel="noreferrer" className="text-ink hover:text-accent font-mono">
                            {rel.tagName} — {rel.name}
                          </a>
                          <span className="font-mono text-ink-muted">{rel.publishedAt ? formatRelativeDate(rel.publishedAt) : 'unpublished'}</span>
                        </li>
                      ))}
                      {repoReleases.length === 0 ? <li className="py-2 text-ink-muted">No published releases yet.</li> : null}
                    </ul>
                  )}
                </section>
              ) : null}
            </div>
          ) : null}

          {activeTab === 'organizations' ? (
            <div className="space-y-4">
              {orgsError ? (
                <div className="rounded-lg border border-line bg-surface p-4 text-xs text-ink-secondary flex flex-wrap items-center justify-between gap-2">
                  <span>{orgsError}</span>
                  <Link to="/settings" className="font-medium text-ink hover:text-accent">Upgrade scopes &rarr;</Link>
                </div>
              ) : null}
              {loadingOrgs ? (
                <p className="text-sm text-ink-muted">Loading organizations...</p>
              ) : orgs.length === 0 ? (
                <EmptyState
                  title="No organizations visible"
                  description="No GitHub organizations were returned for your current scopes. Reauthorize with Organization & Security scopes in Settings to view org memberships and teams."
                  action={<LinkButton to="/settings" variant="secondary">Manage GitHub scopes</LinkButton>}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {orgs.map((org) => (
                    <div key={org.id} className="rounded-lg border border-line bg-surface p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {org.avatarUrl ? (
                          <img src={org.avatarUrl} alt={org.login} className="w-9 h-9 rounded-md border border-line shrink-0" />
                        ) : null}
                        <div className="min-w-0">
                          <h3 className="font-mono text-sm font-semibold text-ink truncate">{org.login}</h3>
                          {org.description ? <p className="text-xs text-ink-secondary truncate">{org.description}</p> : null}
                        </div>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => handleSelectOrg(org.login)}>
                        Inspect
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {selectedOrg ? (
                <section className="rounded-lg border border-line-strong bg-surface p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-sm font-semibold text-ink">{selectedOrg} teams &amp; repositories</h2>
                    <button type="button" onClick={() => setSelectedOrg(null)} className="text-ink-muted hover:text-ink cursor-pointer">
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <h3 className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-2">Teams ({orgTeams.length})</h3>
                      <ul className="divide-y divide-line text-xs">
                        {orgTeams.map((t) => (
                          <li key={t.slug} className="py-1.5 flex items-center justify-between">
                            <span className="text-ink font-medium">{t.name}</span>
                            <span className="font-mono text-ink-muted">{t.privacy}</span>
                          </li>
                        ))}
                        {orgTeams.length === 0 ? <li className="py-1.5 text-ink-muted">No teams accessible with current scope.</li> : null}
                      </ul>
                    </div>
                    <div>
                      <h3 className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-2">Repositories ({orgRepos.length})</h3>
                      <ul className="divide-y divide-line text-xs">
                        {orgRepos.slice(0, 12).map((r) => (
                          <li key={r.githubRepoId} className="py-1.5 flex items-center justify-between gap-2">
                            <a href={r.htmlUrl} target="_blank" rel="noreferrer" className="font-mono text-ink hover:text-accent truncate">
                              {r.fullName}
                            </a>
                            <span className="font-mono text-ink-muted shrink-0">{r.primaryLanguage ?? r.visibility}</span>
                          </li>
                        ))}
                        {orgRepos.length === 0 ? <li className="py-1.5 text-ink-muted">No repositories returned.</li> : null}
                      </ul>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {activeTab === 'projects' ? (
            <div className="space-y-4">
              {ghProjectsMsg ? (
                <div className="rounded-lg border border-line bg-surface p-4 text-xs text-ink-secondary flex flex-wrap items-center justify-between gap-2">
                  <span>{ghProjectsMsg}</span>
                  <Link to="/settings" className="font-medium text-ink hover:text-accent">Upgrade scopes &rarr;</Link>
                </div>
              ) : null}
              {loadingGhProjects ? (
                <p className="text-sm text-ink-muted">Loading GitHub Projects v2...</p>
              ) : ghProjects.length === 0 && !ghProjectsMsg ? (
                <EmptyState
                  title="No GitHub Projects v2 found"
                  description="Create a project board on GitHub or reauthorize with the read:project scope to inspect Projects v2 boards here."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {ghProjects.map((gp) => (
                    <article key={gp.id} className="rounded-lg border border-line bg-surface p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink">{gp.title}</h3>
                        <span className="font-mono text-xs text-ink-muted">#{gp.number}</span>
                      </div>
                      {gp.description ? <p className="text-xs text-ink-secondary">{gp.description}</p> : null}
                      <div className="flex items-center justify-between text-xs pt-2 border-t border-line">
                        <span className="font-mono text-ink-muted">{gp.itemCount} items · {gp.closed ? 'closed' : 'open'}</span>
                        {gp.url ? (
                          <a href={gp.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink hover:text-accent">
                            Open <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === 'activity' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-ink">Recent GitHub Activity</h2>
                {loadingActivity ? (
                  <p className="text-xs text-ink-muted">Loading activity...</p>
                ) : events.length === 0 ? (
                  <p className="text-xs text-ink-muted">No recent public GitHub events returned.</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
                    {events.map((ev) => (
                      <li key={ev.id} className="py-3 space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ink">{ev.summary}</span>
                          <span className="font-mono text-ink-muted shrink-0">{ev.createdAt ? formatRelativeDate(ev.createdAt) : ''}</span>
                        </div>
                        <p className="font-mono text-ink-muted">{ev.repo}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink inline-flex items-center gap-1.5">
                    <Bell className="w-4 h-4" aria-hidden="true" /> GitHub Notifications
                  </h2>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyKey === 'sync-notifs'}
                    onClick={handleSyncNotifications}
                  >
                    {busyKey === 'sync-notifs' ? 'Syncing...' : 'Sync to Nexwork'}
                  </Button>
                </div>
                {activityMsg ? (
                  <p className="text-xs text-ink-secondary rounded-md border border-line bg-surface px-3 py-2">{activityMsg}</p>
                ) : null}
                {ghNotifications.length === 0 ? (
                  <p className="text-xs text-ink-muted">No GitHub notifications returned.</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
                    {ghNotifications.map((n) => (
                      <li key={n.id} className="py-3 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <a href={n.repoUrl ?? 'https://github.com/notifications'} target="_blank" rel="noreferrer" className="text-ink hover:text-accent font-medium truncate">
                            {n.title}
                          </a>
                          <span className="font-mono text-ink-muted shrink-0">{n.reason}</span>
                        </div>
                        <p className="font-mono text-ink-muted">{n.repoFullName}{n.updatedAt ? ` · ${formatRelativeDate(n.updatedAt)}` : ''}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === 'permissions' && capabilities ? (
            <div className="space-y-6">
              {analytics ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-line bg-surface p-4">
                    <p className="text-xs text-ink-muted">Cached repos</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{analytics.cachedRepositories}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-4">
                    <p className="text-xs text-ink-muted">Linked projects</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{analytics.linkedProjects}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-4">
                    <p className="text-xs text-ink-muted">Linked tasks</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{analytics.linkedTaskItems}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-4">
                    <p className="text-xs text-ink-muted">Total stars</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{analytics.totalStars}</p>
                  </div>
                </div>
              ) : null}

              <section className="rounded-lg border border-line bg-surface overflow-hidden">
                <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Active OAuth Capability Matrix</h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Granted scopes: <span className="font-mono text-ink">{capabilities.scopes || 'none'}</span>
                    </p>
                  </div>
                  <LinkButton to="/settings" size="sm" variant="secondary">Upgrade scopes</LinkButton>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-ink-muted">
                      <tr>
                        <th className="py-2.5 px-5 font-medium">Capability</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-5 font-medium">Required scopes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {capabilities.capabilities.map((cap) => (
                        <tr key={cap.id}>
                          <td className="py-2.5 px-5">
                            <p className="font-medium text-ink">{cap.label}</p>
                            <p className="text-ink-muted">{cap.reason}</p>
                          </td>
                          <td className={`py-2.5 px-4 font-mono whitespace-nowrap ${cap.available ? 'text-success' : 'text-ink-muted'}`}>
                            {cap.id === 'copilot_tooling' ? 'Not available' : cap.available ? 'Enabled' : 'Scope required'}
                          </td>
                          <td className="py-2.5 px-5 font-mono text-ink-muted">
                            {cap.id === 'copilot_tooling' ? 'N/A (not exposed)' : cap.requiredScopes.join(', ') || 'identity'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-2">
                <h2 className="text-sm font-semibold text-ink">GitHub Copilot API Availability</h2>
                <p className="text-xs text-ink-secondary leading-relaxed">{capabilities.copilot.message}</p>
                <div className="flex flex-wrap gap-3 text-xs pt-1">
                  <a href="https://docs.github.com/en/copilot" target="_blank" rel="noreferrer" className="text-ink hover:text-accent inline-flex items-center gap-1">
                    Copilot documentation <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <a href="https://github.com/codespaces" target="_blank" rel="noreferrer" className="text-ink hover:text-accent inline-flex items-center gap-1">
                    Open Codespaces <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
              </section>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
