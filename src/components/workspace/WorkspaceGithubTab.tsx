import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitFork,
  GitMerge,
  GitPullRequest,
  Play,
  RefreshCw,
  RotateCw,
  Shield,
  Star,
  Unlink,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { formatRelativeDate } from '../../lib/format';
import type { ProjectDetail } from '../../types/domain';
import { Button } from '../ui/Button';
import { SafeMarkdown } from '../ui/SafeMarkdown';
import { GithubRepoPicker } from '../github/GithubRepoPicker';

type DevSubTab = 'overview' | 'branches' | 'issues' | 'pulls' | 'releases' | 'actions' | 'security' | 'automations';

interface LinkedRepoData {
  projectId: string;
  githubRepoId: string;
  fullName: string;
  owner: string;
  repo: string;
  repoUrl: string;
  description: string | null;
  defaultBranch: string;
  primaryLanguage: string | null;
  languages: Record<string, number>;
  topics: string[];
  licenseSpdx: string | null;
  visibility: string;
  isPrivate: boolean;
  isArchived: boolean;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  syncStatus: string;
  syncError: string | null;
  lastSyncedAt: string | null;
  automationConfig: {
    notifyOnMerge: boolean;
    notifyOnRelease: boolean;
    notifyOnWorkflowFailure: boolean;
  };
}

interface HubSummaryResponse {
  projectId: string;
  projectSlug: string;
  linkedRepo: LinkedRepoData | null;
  recentItems: Array<{
    id: string;
    itemType: string;
    externalId: string;
    title: string;
    url: string;
    authorUsername: string | null;
    state: string;
    syncedAt: string;
  }>;
  taskLinks: Array<{
    id: string;
    taskId: string;
    taskTitle: string;
    taskStatus: string;
    itemType: string;
    externalId: string;
    itemNumber: number | null;
    title: string;
    url: string;
    state: string;
  }>;
  syncLogs: Array<{
    id: string;
    scope: string;
    status: string;
    itemsSynced: number;
    errorMessage: string | null;
    rateLimitRemaining: number | null;
    createdAt: string;
  }>;
}

export function WorkspaceGithubTab({
  project,
  isMaintainer,
  onReloadProject,
}: {
  project: ProjectDetail;
  isMaintainer: boolean;
  onReloadProject: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<DevSubTab>('overview');
  const [hub, setHub] = useState<HubSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [hubError, setHubError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Link repository form
  const [linkUrl, setLinkUrl] = useState(project.repositoryUrl ?? '');
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  // Live GitHub data states
  const [readme, setReadme] = useState<string | null>(null);
  const [branches, setBranches] = useState<Array<{ name: string; sha: string; protected: boolean }>>([]);
  const [commits, setCommits] = useState<Array<{ sha: string; shortSha?: string; message: string; authorName: string; authorLogin: string | null; date: string | null; htmlUrl: string | null }>>([]);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchFrom, setNewBranchFrom] = useState('');
  const [branchConfirmed, setBranchConfirmed] = useState(false);

  const [issues, setIssues] = useState<Array<{ number: number; title: string; state: string; body: string; authorLogin: string | null; htmlUrl: string | null; commentsCount: number }>>([]);
  const [issueTitle, setIssueTitle] = useState('');
  const [issueBody, setIssueBody] = useState('');
  const [linkTaskSelections, setLinkTaskSelections] = useState<Record<string, string>>({});

  const [pulls, setPulls] = useState<Array<{ number: number; title: string; state: string; draft: boolean; authorLogin: string | null; headRef: string; baseRef: string; htmlUrl: string | null }>>([]);
  const [confirmMergePr, setConfirmMergePr] = useState<number | null>(null);

  const [releases, setReleases] = useState<Array<{ tagName: string; name: string; prerelease: boolean; publishedAt: string | null; htmlUrl: string | null }>>([]);
  const [workflows, setWorkflows] = useState<Array<{ id: string; name: string; state: string; path: string }>>([]);
  const [runs, setRuns] = useState<Array<{ id: string; name: string; status: string; conclusion: string | null; headBranch: string; htmlUrl: string | null; createdAt: string | null }>>([]);
  const [security, setSecurity] = useState<{
    branchProtection?: { available: boolean; enabled?: boolean; branch?: string; requiredReviews?: boolean; requiredChecks?: boolean; reason?: string };
    dependabot?: { available: boolean; openCount?: number; reason?: string };
    codeScanning?: { available: boolean; openCount?: number; reason?: string };
    secretScanning?: { available: boolean; openCount?: number; reason?: string };
  } | null>(null);

  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  const [notifyMerge, setNotifyMerge] = useState(true);
  const [notifyRelease, setNotifyRelease] = useState(true);
  const [notifyFailure, setNotifyFailure] = useState(true);

  const loadHub = useCallback(async () => {
    setLoading(true);
    setHubError(null);
    try {
      const res = await apiRequest<HubSummaryResponse>(`/api/projects/${encodeURIComponent(project.slug)}/github`);
      setHub(res);
      if (res.linkedRepo?.automationConfig) {
        setNotifyMerge(res.linkedRepo.automationConfig.notifyOnMerge);
        setNotifyRelease(res.linkedRepo.automationConfig.notifyOnRelease);
        setNotifyFailure(res.linkedRepo.automationConfig.notifyOnWorkflowFailure);
      }
      if (res.linkedRepo?.defaultBranch && !newBranchFrom) {
        setNewBranchFrom(res.linkedRepo.defaultBranch);
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'Could not load project GitHub hub.');
    } finally {
      setLoading(false);
    }
  }, [project.slug, newBranchFrom]);

  useEffect(() => {
    loadHub();
  }, [loadHub]);

  const linked = hub?.linkedRepo ?? null;

  const loadLiveSection = useCallback(
    async (tab: DevSubTab) => {
      if (!linked) return;
      const base = `/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}`;
      setLiveLoading(true);
      setLiveError(null);
      try {
        if (tab === 'overview') {
          const res = await apiRequest<{ content: string | null }>(`${base}/readme`);
          setReadme(res.content);
        } else if (tab === 'branches') {
          const [bRes, cRes] = await Promise.all([
            apiRequest<{ branches: Array<{ name: string; sha: string; protected: boolean }> }>(`${base}/branches`),
            apiRequest<{ commits: typeof commits }>(`${base}/commits`),
          ]);
          setBranches(bRes.branches ?? []);
          setCommits(cRes.commits ?? []);
        } else if (tab === 'issues') {
          const res = await apiRequest<{ issues: typeof issues }>(`${base}/issues?state=all`);
          setIssues(res.issues ?? []);
        } else if (tab === 'pulls') {
          const res = await apiRequest<{ pulls: typeof pulls }>(`${base}/pulls?state=all`);
          setPulls(res.pulls ?? []);
        } else if (tab === 'releases') {
          const res = await apiRequest<{ releases: typeof releases }>(`${base}/releases`);
          setReleases(res.releases ?? []);
        } else if (tab === 'actions') {
          const [wfRes, rRes] = await Promise.all([
            apiRequest<{ workflows: typeof workflows }>(`${base}/actions/workflows`),
            apiRequest<{ runs: typeof runs }>(`${base}/actions/runs`),
          ]);
          setWorkflows(wfRes.workflows ?? []);
          setRuns(rRes.runs ?? []);
        } else if (tab === 'security') {
          const res = await apiRequest<NonNullable<typeof security>>(`${base}/security`);
          setSecurity(res);
        }
      } catch (err) {
        setLiveError(err instanceof Error ? err.message : 'Live GitHub data unavailable. Check connection and scopes in Settings.');
      } finally {
        setLiveLoading(false);
      }
    },
    [linked],
  );

  useEffect(() => {
    if (linked && subTab !== 'automations') {
      loadLiveSection(subTab);
    }
  }, [linked?.owner, linked?.repo, subTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLinkRepo = async (e: FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) {
      setNotice({ kind: 'error', text: 'Select a GitHub repository or paste a valid URL first.' });
      return;
    }
    setBusy('link');
    setNotice(null);
    try {
      const res = await apiRequest<{ note: string }>(`/api/projects/${encodeURIComponent(project.slug)}/github/link`, {
        method: 'POST',
        body: JSON.stringify({ repoUrl: linkUrl.trim() }),
      });
      setNotice({ kind: 'ok', text: res.note });
      await loadHub();
      await onReloadProject();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not link repository.' });
    } finally {
      setBusy(null);
    }
  };

  const handleUnlink = async () => {
    setBusy('unlink');
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${encodeURIComponent(project.slug)}/github/link`, { method: 'DELETE' });
      setConfirmUnlink(false);
      setNotice({ kind: 'ok', text: 'Repository unlinked from this project.' });
      await loadHub();
      await onReloadProject();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not unlink repository.' });
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setBusy('sync');
    setNotice(null);
    try {
      const res = await apiRequest<{ itemsSynced?: number }>(`/api/projects/${encodeURIComponent(project.slug)}/github/sync`, {
        method: 'POST',
      });
      setNotice({ kind: 'ok', text: `Synchronized ${res.itemsSynced ?? 0} GitHub records into D1.` });
      await loadHub();
      await loadLiveSection(subTab);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Sync failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateBranch = async (e: FormEvent) => {
    e.preventDefault();
    if (!linked || !branchConfirmed) return;
    setBusy('create-branch');
    setNotice(null);
    try {
      const targetBranchName = (newBranchFrom || linked.defaultBranch).trim();
      const matchedBranch = branches.find((b) => b.name === targetBranchName);
      const fromSha = matchedBranch?.sha ?? (/^[a-fA-F0-9]{7,64}$/.test(targetBranchName) ? targetBranchName : '');
      if (!fromSha) {
        setNotice({ kind: 'error', text: `Could not find base commit SHA for branch "${targetBranchName}". Pick an existing branch or paste a commit SHA.` });
        setBusy(null);
        return;
      }
      await apiRequest(`/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}/branches`, {
        method: 'POST',
        body: JSON.stringify({ name: newBranchName.trim(), fromSha, confirmed: true }),
      });
      setNewBranchName('');
      setBranchConfirmed(false);
      setNotice({ kind: 'ok', text: 'Branch created on GitHub.' });
      await loadLiveSection('branches');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not create branch.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (!linked) return;
    setBusy('create-issue');
    setNotice(null);
    try {
      await apiRequest(`/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}/issues`, {
        method: 'POST',
        body: JSON.stringify({ title: issueTitle.trim(), body: issueBody.trim() }),
      });
      setIssueTitle('');
      setIssueBody('');
      setNotice({ kind: 'ok', text: 'Issue created on GitHub.' });
      await loadLiveSection('issues');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not create issue.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateTaskFromIssue = async (issue: { number: number; title: string; state: string; body: string; htmlUrl: string | null; authorLogin: string | null }) => {
    setBusy(`task-issue-${issue.number}`);
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${encodeURIComponent(project.slug)}/github/issues/create-task`, {
        method: 'POST',
        body: JSON.stringify({
          number: issue.number,
          title: issue.title,
          body: issue.body?.slice(0, 1500) ?? '',
          url: issue.htmlUrl ?? '',
          state: issue.state,
          authorUsername: issue.authorLogin ?? undefined,
        }),
      });
      setNotice({ kind: 'ok', text: `Created Nexwork task linked to issue #${issue.number}.` });
      await loadHub();
      await onReloadProject();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not create task from issue.' });
    } finally {
      setBusy(null);
    }
  };

  const handleLinkItemToTask = async (itemType: 'issue' | 'pull_request', itemNumber: number, title: string, url: string, state: string, author: string) => {
    const taskId = linkTaskSelections[`${itemType}-${itemNumber}`];
    if (!taskId) return;
    setBusy(`link-${itemType}-${itemNumber}`);
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${encodeURIComponent(project.slug)}/github/tasks/links`, {
        method: 'POST',
        body: JSON.stringify({ taskId, itemType, externalId: String(itemNumber), itemNumber, title, url, state, authorUsername: author }),
      });
      setNotice({ kind: 'ok', text: `Linked ${itemType === 'issue' ? 'issue' : 'PR'} #${itemNumber} to task.` });
      await loadHub();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not link item to task.' });
    } finally {
      setBusy(null);
    }
  };

  const handleMergePr = async (prNumber: number) => {
    if (!linked) return;
    setBusy(`merge-${prNumber}`);
    setNotice(null);
    try {
      await apiRequest(`/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}/pulls/${prNumber}/merge`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      });
      setConfirmMergePr(null);
      setNotice({ kind: 'ok', text: `Merged pull request #${prNumber} on GitHub.` });
      await loadLiveSection('pulls');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not merge pull request.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDispatchWorkflow = async (workflowId: string) => {
    if (!linked) return;
    setBusy(`dispatch-${workflowId}`);
    setNotice(null);
    try {
      await apiRequest(`/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}/actions/workflows/${workflowId}/dispatch`, {
        method: 'POST',
        body: JSON.stringify({ ref: linked.defaultBranch, confirmed: true }),
      });
      setNotice({ kind: 'ok', text: `Dispatched workflow #${workflowId} on ${linked.defaultBranch}.` });
      await loadLiveSection('actions');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not dispatch workflow.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRerun = async (runId: string) => {
    if (!linked) return;
    setBusy(`rerun-${runId}`);
    setNotice(null);
    try {
      await apiRequest(`/api/github/repositories/${encodeURIComponent(linked.owner)}/${encodeURIComponent(linked.repo)}/actions/runs/${runId}/rerun`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      });
      setNotice({ kind: 'ok', text: `Re-run requested for workflow run #${runId}.` });
      await loadLiveSection('actions');
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not re-run workflow.' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAutomations = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save-auto');
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${encodeURIComponent(project.slug)}/github/automation`, {
        method: 'PATCH',
        body: JSON.stringify({
          notifyOnMerge: notifyMerge,
          notifyOnRelease: notifyRelease,
          notifyOnWorkflowFailure: notifyFailure,
        }),
      });
      setNotice({ kind: 'ok', text: 'GitHub automation notification preferences saved.' });
      await loadHub();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save automation settings.' });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return <p className="text-sm text-ink-muted">Loading project GitHub Development Hub...</p>;
  }

  if (hubError) {
    return (
      <div className="rounded-lg border border-line bg-surface p-5 space-y-2">
        <h2 className="text-sm font-semibold text-ink">GitHub Development Hub unavailable</h2>
        <p className="text-xs text-ink-secondary">{hubError}</p>
        <p className="text-xs text-ink-muted">
          If migration <span className="font-mono">0020_github_ecosystem_integration.sql</span> has not been applied to production D1 yet, apply it to unlock full sync, task links, and automations.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2.5 border rounded-md bg-surface text-xs flex items-center justify-between gap-2 ${
            notice.kind === 'error' ? 'border-danger/50 text-danger' : 'border-line-strong text-ink'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-ink-muted hover:text-ink cursor-pointer">
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {!linked ? (
        <section className="rounded-lg border border-line bg-surface p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Link a GitHub repository</h2>
            <p className="text-sm text-ink-secondary mt-1">
              Connect this Nexwork project to a GitHub repository to track branches, commits, issues, pull requests, releases, Actions runs, and security insights directly in one workspace.
            </p>
          </div>
          {isMaintainer ? (
            <form onSubmit={handleLinkRepo} className="flex flex-col sm:flex-row gap-2 max-w-2xl">
              <GithubRepoPicker
                value={linkUrl}
                onChange={setLinkUrl}
                required
                placeholder="Select a GitHub repository…"
                className="flex-1 min-w-0"
              />
              <Button type="submit" size="sm" variant="primary" disabled={busy === 'link' || !linkUrl.trim()} className="shrink-0">
                {busy === 'link' ? 'Linking...' : 'Link repository'}
              </Button>
            </form>
          ) : (
            <p className="text-xs text-ink-muted">Only project owners and maintainers can link a GitHub repository.</p>
          )}
          <div className="pt-2 text-xs text-ink-muted">
            Want to browse your repos first?{' '}
            <Link to="/repositories" className="text-ink hover:text-accent font-medium">Open GitHub Hub &rarr;</Link>
          </div>
        </section>
      ) : (
        <>
          <section className="rounded-lg border border-line bg-surface p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={linked.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-base font-semibold text-ink hover:text-accent inline-flex items-center gap-1.5"
                >
                  {linked.fullName}
                  <ExternalLink className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                </a>
                <span className="font-mono text-xs text-ink-muted">{linked.visibility}</span>
                <span className="font-mono text-xs text-ink-muted">· {linked.syncStatus}</span>
              </div>
              {linked.description ? <p className="text-xs text-ink-secondary">{linked.description}</p> : null}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-ink-muted tabular-nums">
                {linked.primaryLanguage ? <span className="text-ink-secondary">{linked.primaryLanguage}</span> : null}
                <span className="inline-flex items-center gap-1"><Star className="w-3 h-3" aria-hidden="true" /> {linked.stargazersCount}</span>
                <span className="inline-flex items-center gap-1"><GitFork className="w-3 h-3" aria-hidden="true" /> {linked.forksCount}</span>
                <span className="inline-flex items-center gap-1"><GitBranch className="w-3 h-3" aria-hidden="true" /> {linked.defaultBranch}</span>
                {linked.lastSyncedAt ? <span>Synced {formatRelativeDate(linked.lastSyncedAt)}</span> : null}
              </div>
            </div>
            {isMaintainer ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" disabled={busy === 'sync'} onClick={handleSyncNow}>
                  <RefreshCw className={`w-3.5 h-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {busy === 'sync' ? 'Syncing...' : 'Sync now'}
                </Button>
                {confirmUnlink ? (
                  <>
                    <Button size="sm" variant="secondary" disabled={busy === 'unlink'} onClick={handleUnlink}>
                      Confirm unlink
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmUnlink(false)}>Keep</Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmUnlink(true)}>
                    <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                    Unlink
                  </Button>
                )}
              </div>
            ) : null}
          </section>

          <div className="flex items-center gap-5 overflow-x-auto border-b border-line">
            {(
              [
                ['overview', 'Overview'],
                ['branches', 'Branches & Commits'],
                ['issues', 'Issues'],
                ['pulls', 'Pull Requests'],
                ['releases', 'Releases'],
                ['actions', 'Actions & CI'],
                ['security', 'Security'],
                ['automations', 'Automations & Logs'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`pb-2.5 text-xs font-medium whitespace-nowrap border-b-2 cursor-pointer transition-colors ${
                  subTab === id ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {liveError && subTab !== 'automations' ? (
            <div className="rounded-lg border border-line bg-surface p-4 text-xs text-ink-secondary flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p>{liveError}</p>
                <Link to="/settings" className="text-ink hover:text-accent font-medium inline-block mt-1">
                  Check GitHub connection &amp; scopes in Settings &rarr;
                </Link>
              </div>
            </div>
          ) : null}

          {subTab === 'overview' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 rounded-lg border border-line bg-surface p-5 space-y-3">
                <h3 className="text-sm font-semibold text-ink">README</h3>
                {liveLoading ? (
                  <p className="text-xs text-ink-muted">Loading README...</p>
                ) : readme ? (
                  <SafeMarkdown content={readme} />
                ) : (
                  <p className="text-xs text-ink-muted">README not loaded or not present. Connect GitHub in Settings for live repository content.</p>
                )}
              </div>
              <div className="space-y-4">
                <div className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Synced Items ({hub?.recentItems.length ?? 0})</h3>
                  <ul className="divide-y divide-line text-xs">
                    {(hub?.recentItems ?? []).slice(0, 8).map((item) => (
                      <li key={item.id} className="py-2 space-y-0.5">
                        <a href={item.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent font-medium block truncate">
                          {item.title}
                        </a>
                        <span className="font-mono text-ink-muted">{item.itemType} · {item.state}</span>
                      </li>
                    ))}
                    {(hub?.recentItems.length ?? 0) === 0 ? <li className="py-2 text-ink-muted">Click Sync now to cache commits, issues, PRs, and releases.</li> : null}
                  </ul>
                </div>
                <div className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Linked Tasks ({hub?.taskLinks.length ?? 0})</h3>
                  <ul className="divide-y divide-line text-xs">
                    {(hub?.taskLinks ?? []).map((tl) => (
                      <li key={tl.id} className="py-2 space-y-0.5">
                        <p className="font-medium text-ink truncate">{tl.taskTitle}</p>
                        <a href={tl.url} target="_blank" rel="noreferrer" className="font-mono text-ink-muted hover:text-accent block truncate">
                          {tl.itemType} #{tl.itemNumber ?? tl.externalId} · {tl.state}
                        </a>
                      </li>
                    ))}
                    {(hub?.taskLinks.length ?? 0) === 0 ? <li className="py-2 text-ink-muted">Link issues or PRs to Nexwork tasks from the Issues and Pull Requests tabs.</li> : null}
                  </ul>
                </div>
              </div>
            </div>
          ) : null}

          {subTab === 'branches' ? (
            <div className="space-y-5">
              {isMaintainer ? (
                <form onSubmit={handleCreateBranch} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-ink">Create branch on GitHub</h3>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      required
                      value={newBranchName}
                      onChange={(e) => setNewBranchName(e.target.value)}
                      placeholder="feature/my-branch"
                      className="flex-1 min-w-[180px] rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-mono text-ink"
                    />
                    <input
                      type="text"
                      value={newBranchFrom}
                      onChange={(e) => setNewBranchFrom(e.target.value)}
                      placeholder={linked.defaultBranch}
                      className="w-40 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-mono text-ink"
                    />
                    <Button type="submit" size="sm" variant="secondary" disabled={!branchConfirmed || busy === 'create-branch'}>
                      Create branch
                    </Button>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                    <input type="checkbox" checked={branchConfirmed} onChange={(e) => setBranchConfirmed(e.target.checked)} />
                    Confirm creating this branch directly on {linked.fullName}.
                  </label>
                </form>
              ) : null}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Branches ({branches.length})</h3>
                  <ul className="divide-y divide-line text-xs font-mono">
                    {branches.map((b) => (
                      <li key={b.name} className="py-2 flex items-center justify-between gap-2">
                        <span className="text-ink inline-flex items-center gap-1.5"><GitBranch className="w-3 h-3 text-ink-muted" aria-hidden="true" /> {b.name}</span>
                        <span className="text-ink-muted">{b.protected ? 'protected · ' : ''}{b.sha.slice(0, 7)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
                <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Recent Commits ({commits.length})</h3>
                  <ul className="divide-y divide-line text-xs">
                    {commits.map((c) => (
                      <li key={c.sha} className="py-2 space-y-0.5">
                        <a href={c.htmlUrl ?? linked.repoUrl} target="_blank" rel="noreferrer" className="text-ink hover:text-accent font-medium inline-flex items-center gap-1.5">
                          <GitCommit className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                          <span className="truncate max-w-sm">{c.message.split('\n')[0]}</span>
                        </a>
                        <p className="font-mono text-ink-muted">{c.authorLogin ?? c.authorName} · {c.shortSha ?? c.sha.slice(0, 7)}{c.date ? ` · ${formatRelativeDate(c.date)}` : ''}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          ) : null}

          {subTab === 'issues' ? (
            <div className="space-y-4">
              {isMaintainer ? (
                <form onSubmit={handleCreateIssue} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-ink">Create GitHub issue</h3>
                  <input
                    type="text"
                    required
                    value={issueTitle}
                    onChange={(e) => setIssueTitle(e.target.value)}
                    placeholder="Issue title"
                    className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
                  />
                  <textarea
                    rows={2}
                    value={issueBody}
                    onChange={(e) => setIssueBody(e.target.value)}
                    placeholder="Describe the issue (optional)"
                    className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
                  />
                  <Button type="submit" size="sm" variant="primary" disabled={busy === 'create-issue'}>
                    {busy === 'create-issue' ? 'Creating...' : 'Create issue on GitHub'}
                  </Button>
                </form>
              ) : null}
              <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
                {issues.map((iss) => (
                  <li key={iss.number} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <a href={iss.htmlUrl ?? linked.repoUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-ink hover:text-accent">
                        <span className="font-mono text-ink-muted mr-1.5">#{iss.number}</span>
                        {iss.title}
                      </a>
                      <p className="font-mono text-ink-muted mt-0.5">{iss.state} · by {iss.authorLogin ?? 'unknown'} · {iss.commentsCount} comments</p>
                    </div>
                    {isMaintainer ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button size="sm" variant="secondary" disabled={busy === `task-issue-${iss.number}` || !iss.htmlUrl} onClick={() => handleCreateTaskFromIssue(iss)}>
                          Create task
                        </Button>
                        {project.tasks.length > 0 ? (
                          <>
                            <select
                              aria-label={`Select task for issue ${iss.number}`}
                              value={linkTaskSelections[`issue-${iss.number}`] ?? ''}
                              onChange={(e) => setLinkTaskSelections((prev) => ({ ...prev, [`issue-${iss.number}`]: e.target.value }))}
                              className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-ink max-w-[160px]"
                            >
                              <option value="">Link task...</option>
                              {project.tasks.map((t) => (
                                <option key={t.id} value={t.id}>{t.title}</option>
                              ))}
                            </select>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!linkTaskSelections[`issue-${iss.number}`] || !iss.htmlUrl || busy === `link-issue-${iss.number}`}
                              onClick={() => handleLinkItemToTask('issue', iss.number, iss.title, iss.htmlUrl ?? '', iss.state, iss.authorLogin ?? '')}
                            >
                              Link
                            </Button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
                {!liveLoading && issues.length === 0 ? <li className="py-4 text-xs text-ink-muted">No GitHub issues returned.</li> : null}
              </ul>
            </div>
          ) : null}

          {subTab === 'pulls' ? (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
              {pulls.map((pr) => (
                <li key={pr.number} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <a href={pr.htmlUrl ?? linked.repoUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-ink hover:text-accent inline-flex items-center gap-1.5">
                      <GitPullRequest className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                      <span className="font-mono text-ink-muted">#{pr.number}</span>
                      {pr.title}
                    </a>
                    <p className="font-mono text-ink-muted mt-0.5">{pr.state}{pr.draft ? ' (draft)' : ''} · {pr.headRef} &rarr; {pr.baseRef} · by {pr.authorLogin ?? 'unknown'}</p>
                  </div>
                  {isMaintainer && pr.state === 'open' && !pr.draft ? (
                    <div className="flex items-center gap-2 shrink-0">
                      {confirmMergePr === pr.number ? (
                        <>
                          <Button size="sm" variant="primary" disabled={busy === `merge-${pr.number}`} onClick={() => handleMergePr(pr.number)}>
                            <GitMerge className="w-3.5 h-3.5" aria-hidden="true" /> Confirm merge
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setConfirmMergePr(null)}>Cancel</Button>
                        </>
                      ) : (
                        <Button size="sm" variant="secondary" onClick={() => setConfirmMergePr(pr.number)}>
                          Merge PR
                        </Button>
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
              {!liveLoading && pulls.length === 0 ? <li className="py-4 text-xs text-ink-muted">No pull requests returned.</li> : null}
            </ul>
          ) : null}

          {subTab === 'releases' ? (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
              {releases.map((rel) => (
                <li key={rel.tagName} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <a href={rel.htmlUrl ?? linked.repoUrl} target="_blank" rel="noreferrer" className="font-mono text-sm text-ink hover:text-accent">
                    {rel.tagName} — {rel.name}
                  </a>
                  <span className="font-mono text-ink-muted">{rel.prerelease ? 'prerelease · ' : ''}{rel.publishedAt ? formatRelativeDate(rel.publishedAt) : 'unpublished'}</span>
                </li>
              ))}
              {!liveLoading && releases.length === 0 ? <li className="py-4 text-xs text-ink-muted">No releases published yet.</li> : null}
            </ul>
          ) : null}

          {subTab === 'actions' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
                <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Workflows ({workflows.length})</h3>
                <ul className="divide-y divide-line text-xs">
                  {workflows.map((wf) => (
                    <li key={wf.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-ink">{wf.name}</p>
                        <p className="font-mono text-ink-muted">{wf.path}</p>
                      </div>
                      {isMaintainer ? (
                        <Button size="sm" variant="secondary" disabled={busy === `dispatch-${wf.id}`} onClick={() => handleDispatchWorkflow(wf.id)}>
                          <Play className="w-3 h-3" aria-hidden="true" /> Run
                        </Button>
                      ) : null}
                    </li>
                  ))}
                  {workflows.length === 0 ? <li className="py-2 text-ink-muted">No workflows found (or workflow scope not granted).</li> : null}
                </ul>
              </section>
              <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
                <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">Recent Runs ({runs.length})</h3>
                <ul className="divide-y divide-line text-xs">
                  {runs.map((r) => (
                    <li key={r.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <a href={r.htmlUrl ?? linked.repoUrl} target="_blank" rel="noreferrer" className="font-medium text-ink hover:text-accent truncate block">
                          {r.name}
                        </a>
                        <p className="font-mono text-ink-muted">
                          {r.conclusion ?? r.status} · {r.headBranch}{r.createdAt ? ` · ${formatRelativeDate(r.createdAt)}` : ''}
                        </p>
                      </div>
                      {isMaintainer ? (
                        <Button size="sm" variant="ghost" disabled={busy === `rerun-${r.id}`} onClick={() => handleRerun(r.id)}>
                          <RotateCw className="w-3 h-3" aria-hidden="true" /> Re-run
                        </Button>
                      ) : null}
                    </li>
                  ))}
                  {runs.length === 0 ? <li className="py-2 text-ink-muted">No workflow runs returned.</li> : null}
                </ul>
              </section>
            </div>
          ) : null}

          {subTab === 'security' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(
                [
                  ['Branch Protection', security?.branchProtection],
                  ['Dependabot Alerts', security?.dependabot],
                  ['Code Scanning', security?.codeScanning],
                  ['Secret Scanning (metadata only)', security?.secretScanning],
                ] as const
              ).map(([label, item]) => (
                <div key={label} className="rounded-lg border border-line bg-surface p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink inline-flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-ink-muted" aria-hidden="true" /> {label}
                    </h3>
                    {item?.available ? (
                      <CheckCircle2 className="w-4 h-4 text-success" aria-hidden="true" />
                    ) : null}
                  </div>
                  <p className="text-xs text-ink-secondary">
                    {item
                      ? item.available
                        ? 'openCount' in item && typeof item.openCount === 'number'
                          ? `${item.openCount} open alert${item.openCount === 1 ? '' : 's'} reported.`
                          : 'enabled' in item && item.enabled
                            ? 'Protected branch rules are enabled.'
                            : 'No branch protection rule returned.'
                        : item.reason ?? 'Requires elevated security scope or repository admin permission.'
                      : liveLoading
                        ? 'Checking...'
                        : 'No security metadata returned.'}
                  </p>
                </div>
              ))}
            </div>
          ) : null}

          {subTab === 'automations' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleSaveAutomations} className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <h3 className="text-sm font-semibold text-ink">Project Automation Notifications</h3>
                <p className="text-xs text-ink-secondary">
                  Control when Nexwork notifies maintainers from verified GitHub webhooks. Nexwork never auto-closes tasks, auto-merges PRs, or deletes repository resources.
                </p>
                <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input type="checkbox" checked={notifyMerge} onChange={(e) => setNotifyMerge(e.target.checked)} disabled={!isMaintainer} />
                  Notify maintainers when a pull request is merged
                </label>
                <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input type="checkbox" checked={notifyRelease} onChange={(e) => setNotifyRelease(e.target.checked)} disabled={!isMaintainer} />
                  Notify maintainers when a release is published
                </label>
                <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input type="checkbox" checked={notifyFailure} onChange={(e) => setNotifyFailure(e.target.checked)} disabled={!isMaintainer} />
                  Notify maintainers when a GitHub Actions workflow fails
                </label>
                {isMaintainer ? (
                  <Button type="submit" size="sm" variant="primary" disabled={busy === 'save-auto'}>
                    {busy === 'save-auto' ? 'Saving...' : 'Save automation settings'}
                  </Button>
                ) : null}
              </form>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <h3 className="text-sm font-semibold text-ink">Recent Sync Logs</h3>
                <ul className="divide-y divide-line text-xs font-mono">
                  {(hub?.syncLogs ?? []).map((log) => (
                    <li key={log.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-ink">{log.scope}</span>
                        <span className="text-ink-muted"> · {log.status} · {log.itemsSynced} items</span>
                        {log.errorMessage ? <p className="text-danger mt-0.5">{log.errorMessage}</p> : null}
                      </div>
                      <span className="text-ink-muted shrink-0">{formatRelativeDate(log.createdAt)}</span>
                    </li>
                  ))}
                  {(hub?.syncLogs.length ?? 0) === 0 ? <li className="py-2 text-ink-muted">No sync runs logged yet.</li> : null}
                </ul>
              </section>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
