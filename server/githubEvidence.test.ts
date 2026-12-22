import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGitHubEvidenceUrl, verifyGitHubEvidence } from './githubEvidence.ts';

test('parseGitHubEvidenceUrl parses PRs, issues, commits, branches, and rejects non-GitHub hosts safely', () => {
  const pr = parseGitHubEvidenceUrl('https://github.com/cold-owl/project-nysor/pull/42');
  assert.equal(pr.kind, 'pull_request');
  assert.equal(pr.number, 42);
  assert.equal(pr.matchesNysorRepo, true);

  const issue = parseGitHubEvidenceUrl('https://github.com/cold-owl/project-nysor/issues/24');
  assert.equal(issue.kind, 'issue');
  assert.equal(issue.number, 24);
  assert.equal(issue.matchesNysorRepo, true);

  const commit = parseGitHubEvidenceUrl('https://github.com/cold-owl/project-nysor/commit/cf4309cbad54643a82b3778f2438e6b2dcc62c31');
  assert.equal(commit.kind, 'commit');
  assert.equal(commit.sha, 'cf4309cbad54643a82b3778f2438e6b2dcc62c31');

  const external = parseGitHubEvidenceUrl('https://evil.example.com/cold-owl/project-nysor/pull/1');
  assert.equal(external.kind, 'external');
  assert.equal(external.matchesNysorRepo, false);

  const jsUrl = parseGitHubEvidenceUrl('javascript:alert(1)');
  assert.equal(jsUrl.kind, 'external');
});

test('verifyGitHubEvidence returns honest statuses for merged, 404, rate-limited, unreachable, and non-GitHub URLs', async () => {
  // Non-GitHub URL never triggers HTTP fetch
  let fetchCalled = false;
  const ext = await verifyGitHubEvidence('https://gist.example.org/note', {
    fetchImpl: (async () => {
      fetchCalled = true;
      throw new Error('should not fetch');
    }) as typeof fetch,
  });
  assert.equal(fetchCalled, false);
  assert.equal(ext.status, 'external_link_only');

  // Merged PR verified strictly through api.github.com
  let requestedUrl = '';
  const merged = await verifyGitHubEvidence('https://github.com/cold-owl/project-nysor/pull/99', {
    fetchImpl: (async (url: string | URL | Request) => {
      requestedUrl = String(url);
      return new Response(
        JSON.stringify({ merged: true, state: 'closed', title: 'Add cycle formatter', user: { login: 'alice' } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch,
  });
  assert.equal(requestedUrl, 'https://api.github.com/repos/cold-owl/project-nysor/pulls/99');
  assert.equal(merged.status, 'verified_merged');
  assert.equal(merged.githubState, 'merged');
  assert.equal(merged.githubAuthor, 'alice');

  // 404 reported honestly
  const notFound = await verifyGitHubEvidence('https://github.com/cold-owl/project-nysor/issues/99999', {
    fetchImpl: (async () => new Response('Not Found', { status: 404 })) as typeof fetch,
  });
  assert.equal(notFound.status, 'not_found');

  // 403 rate limit reported honestly
  const rateLimited = await verifyGitHubEvidence('https://github.com/cold-owl/project-nysor/issues/24', {
    fetchImpl: (async () => new Response('Rate limited', { status: 403 })) as typeof fetch,
  });
  assert.equal(rateLimited.status, 'rate_limited');

  // Network error reported honestly (never fabricated as verified)
  const offline = await verifyGitHubEvidence('https://github.com/cold-owl/project-nysor/issues/24', {
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch,
  });
  assert.equal(offline.status, 'unreachable');
});
