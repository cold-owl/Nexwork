/**
 * SSRF-safe GitHub evidence URL parser and honest read-only verifier.
 *
 * Security & honesty invariants:
 * - Strictly allowlists github.com for parsing and api.github.com for HTTP requests.
 * - Never sends user-supplied URLs directly to fetch().
 * - Uses optional server-side process.env.GITHUB_TOKEN only if configured (never logged or returned).
 * - Never fabricates verification: network errors, rate limits, 404s, and non-GitHub URLs
 *   return explicit, truthful statuses so reviewers never mistake a pasted URL for proof.
 */

export type GitHubRefKind = 'pull_request' | 'issue' | 'commit' | 'branch_or_tree' | 'repository' | 'external';
export type GitHubVerifyStatus =
  | 'verified_merged'
  | 'verified_open'
  | 'verified_closed'
  | 'verified_commit'
  | 'verified_repo'
  | 'not_found'
  | 'rate_limited'
  | 'unreachable'
  | 'external_link_only';

export interface ParsedGitHubRef {
  kind: GitHubRefKind;
  owner: string | null;
  repo: string | null;
  number: number | null;
  sha: string | null;
  branch: string | null;
  matchesNysorRepo: boolean;
}

export interface GitHubVerificationResult {
  status: GitHubVerifyStatus;
  verifiedAt: string;
  parsed: ParsedGitHubRef;
  summary: string;
  githubState: string | null;
  githubTitle: string | null;
  githubAuthor: string | null;
  source: 'github_public_api' | 'parser_only';
}

const OWNER_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA_RE = /^[0-9a-fA-F]{7,40}$/;
const NYSOR_OWNER = 'cold-owl';
const NYSOR_REPO = 'project-nysor';

export function parseGitHubEvidenceUrl(rawUrl: string): ParsedGitHubRef {
  const empty: ParsedGitHubRef = {
    kind: 'external',
    owner: null,
    repo: null,
    number: null,
    sha: null,
    branch: null,
    matchesNysorRepo: false,
  };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return empty;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return empty;
  if (parsed.hostname.toLowerCase() !== 'github.com') return empty;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return empty;
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!OWNER_REPO_RE.test(owner) || !OWNER_REPO_RE.test(repo)) return empty;

  const matchesNysorRepo =
    owner.toLowerCase() === NYSOR_OWNER && repo.toLowerCase() === NYSOR_REPO;

  if (segments.length === 2) {
    return { kind: 'repository', owner, repo, number: null, sha: null, branch: null, matchesNysorRepo };
  }

  const section = segments[2].toLowerCase();
  const value = segments[3] ?? '';
  if (section === 'pull' && /^\d+$/.test(value)) {
    return {
      kind: 'pull_request',
      owner,
      repo,
      number: Number(value),
      sha: null,
      branch: null,
      matchesNysorRepo,
    };
  }
  if (section === 'issues' && /^\d+$/.test(value)) {
    return {
      kind: 'issue',
      owner,
      repo,
      number: Number(value),
      sha: null,
      branch: null,
      matchesNysorRepo,
    };
  }
  if (section === 'commit' && SHA_RE.test(value)) {
    return {
      kind: 'commit',
      owner,
      repo,
      number: null,
      sha: value,
      branch: null,
      matchesNysorRepo,
    };
  }
  if ((section === 'tree' || section === 'blob') && value) {
    return {
      kind: 'branch_or_tree',
      owner,
      repo,
      number: null,
      sha: null,
      branch: value.slice(0, 120),
      matchesNysorRepo,
    };
  }

  return { kind: 'repository', owner, repo, number: null, sha: null, branch: null, matchesNysorRepo };
}

export async function verifyGitHubEvidence(
  rawUrl: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<GitHubVerificationResult> {
  const verifiedAt = new Date().toISOString();
  const parsed = parseGitHubEvidenceUrl(rawUrl);

  if (parsed.kind === 'external' || !parsed.owner || !parsed.repo) {
    return {
      status: 'external_link_only',
      verifiedAt,
      parsed,
      summary: 'Non-GitHub URL — cannot be automatically verified; requires manual reviewer inspection.',
      githubState: null,
      githubTitle: null,
      githubAuthor: null,
      source: 'parser_only',
    };
  }

  // Construct strictly allow-listed api.github.com URL (SSRF-safe)
  const owner = encodeURIComponent(parsed.owner);
  const repo = encodeURIComponent(parsed.repo);
  let apiUrl = `https://api.github.com/repos/${owner}/${repo}`;
  if (parsed.kind === 'pull_request' && parsed.number) {
    apiUrl += `/pulls/${parsed.number}`;
  } else if (parsed.kind === 'issue' && parsed.number) {
    apiUrl += `/issues/${parsed.number}`;
  } else if (parsed.kind === 'commit' && parsed.sha) {
    apiUrl += `/commits/${encodeURIComponent(parsed.sha)}`;
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Draftwork-Nysor-EvidenceVerifier',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options?.timeoutMs ?? 4500);
  const doFetch = options?.fetchImpl ?? fetch;

  try {
    const res = await doFetch(apiUrl, { headers, signal: controller.signal });
    if (res.status === 404) {
      return {
        status: 'not_found',
        verifiedAt,
        parsed,
        summary: 'GitHub returned 404 — repository, PR, issue, or commit could not be found publicly.',
        githubState: null,
        githubTitle: null,
        githubAuthor: null,
        source: 'github_public_api',
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        status: 'rate_limited',
        verifiedAt,
        parsed,
        summary: 'GitHub API rate limit reached — configure server GITHUB_TOKEN or verify manually.',
        githubState: null,
        githubTitle: null,
        githubAuthor: null,
        source: 'github_public_api',
      };
    }
    if (!res.ok) {
      return {
        status: 'unreachable',
        verifiedAt,
        parsed,
        summary: `GitHub API returned HTTP ${res.status} — manual reviewer verification required.`,
        githubState: null,
        githubTitle: null,
        githubAuthor: null,
        source: 'github_public_api',
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    if (parsed.kind === 'pull_request') {
      const merged = Boolean(data.merged);
      const state = typeof data.state === 'string' ? data.state : 'unknown';
      const title = typeof data.title === 'string' ? data.title.slice(0, 140) : null;
      const author =
        data.user && typeof data.user === 'object' && typeof (data.user as { login?: unknown }).login === 'string'
          ? (data.user as { login: string }).login
          : null;
      return {
        status: merged ? 'verified_merged' : state === 'open' ? 'verified_open' : 'verified_closed',
        verifiedAt,
        parsed,
        summary: merged
          ? `Verified merged PR #${parsed.number} on ${parsed.owner}/${parsed.repo}.`
          : `Verified ${state} PR #${parsed.number} on ${parsed.owner}/${parsed.repo}.`,
        githubState: merged ? 'merged' : state,
        githubTitle: title,
        githubAuthor: author,
        source: 'github_public_api',
      };
    }

    if (parsed.kind === 'issue') {
      const state = typeof data.state === 'string' ? data.state : 'unknown';
      const title = typeof data.title === 'string' ? data.title.slice(0, 140) : null;
      const author =
        data.user && typeof data.user === 'object' && typeof (data.user as { login?: unknown }).login === 'string'
          ? (data.user as { login: string }).login
          : null;
      return {
        status: state === 'open' ? 'verified_open' : 'verified_closed',
        verifiedAt,
        parsed,
        summary: `Verified ${state} issue #${parsed.number} on ${parsed.owner}/${parsed.repo}.`,
        githubState: state,
        githubTitle: title,
        githubAuthor: author,
        source: 'github_public_api',
      };
    }

    if (parsed.kind === 'commit') {
      const commitObj = data.commit && typeof data.commit === 'object' ? (data.commit as Record<string, unknown>) : null;
      const msg = typeof commitObj?.message === 'string' ? commitObj.message.split('\n')[0].slice(0, 140) : null;
      const author =
        data.author && typeof data.author === 'object' && typeof (data.author as { login?: unknown }).login === 'string'
          ? (data.author as { login: string }).login
          : null;
      return {
        status: 'verified_commit',
        verifiedAt,
        parsed,
        summary: `Verified commit ${parsed.sha?.slice(0, 7)} exists on ${parsed.owner}/${parsed.repo}.`,
        githubState: 'committed',
        githubTitle: msg,
        githubAuthor: author,
        source: 'github_public_api',
      };
    }

    const fullName = typeof data.full_name === 'string' ? data.full_name : `${parsed.owner}/${parsed.repo}`;
    const pushedAt = typeof data.pushed_at === 'string' ? data.pushed_at.slice(0, 10) : null;
    return {
      status: 'verified_repo',
      verifiedAt,
      parsed,
      summary: `Repository ${fullName} verified publicly${pushedAt ? ` (last push ${pushedAt})` : ''}. Specific deliverable still requires reviewer inspection.`,
      githubState: 'public',
      githubTitle: typeof data.description === 'string' ? data.description.slice(0, 140) : fullName,
      githubAuthor: parsed.owner,
      source: 'github_public_api',
    };
  } catch {
    return {
      status: 'unreachable',
      verifiedAt,
      parsed,
      summary: 'Unable to reach GitHub API from this server right now — reviewer must inspect the link manually.',
      githubState: null,
      githubTitle: null,
      githubAuthor: null,
      source: 'parser_only',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
