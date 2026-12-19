import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractMentions,
  getTaskBlockingState,
  parseSafeMarkdown,
  wouldCreateTaskCycle,
} from './phase2.ts';
import {
  buildCalendarEvents,
  validateAttachmentMeta,
  validateMermaidSyntax,
} from './phase3.ts';
import {
  buildGithubOAuthUrl,
  classifyContributionEvidence,
  generatePkceChallenge,
  parseGithubRepoUrl,
  verifyGithubWebhookSignature,
} from './phase4.ts';
import {
  constantTimeEqual,
  createSingleUseTokenMeta,
  sanitizeUserForExport,
  sha256Hex,
  validateReportTarget,
} from './phase5.ts';
import {
  buildExternalWebhookPayload,
  formatZonedDateTime,
  groupNotifications,
  normalizeNotificationPreferences,
} from './phase6.ts';

test('phase 2: task cycle detection and blocking state', () => {
  const edges = [
    { taskId: 'b', dependsOnTaskId: 'a' },
    { taskId: 'c', dependsOnTaskId: 'b' },
  ];
  assert.equal(wouldCreateTaskCycle(edges, 'a', 'a'), true);
  assert.equal(wouldCreateTaskCycle(edges, 'a', 'c'), true);
  assert.equal(wouldCreateTaskCycle(edges, 'd', 'c'), false);

  const statuses = new Map([
    ['a', 'completed'],
    ['b', 'in_progress'],
  ]);
  const bState = getTaskBlockingState('b', edges, statuses);
  assert.equal(bState.blocked, false);
  const cState = getTaskBlockingState('c', edges, statuses);
  assert.equal(cState.blocked, true);
  assert.deepEqual(cState.incompleteBlockerIds, ['b']);
});

test('phase 2: safe markdown blocks javascript links and ignores mentions inside code blocks', () => {
  const md = [
    '# Heading',
    'Hello @elena-vance and [bad](javascript:alert(1)) and [good](https://example.org/docs)',
    '```ts',
    'const ignored = "@ghost";',
    '```',
  ].join('\n');

  assert.deepEqual(extractMentions(md), ['elena-vance']);

  const blocks = parseSafeMarkdown(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  if (blocks[1].type === 'paragraph') {
    const links = blocks[1].inlines.filter((t) => t.type === 'link');
    assert.equal(links.length, 1);
    assert.equal(links[0].type === 'link' ? links[0].href : '', 'https://example.org/docs');
    const mentions = blocks[1].inlines.filter((t) => t.type === 'mention');
    assert.equal(mentions.length, 1);
  }
  assert.equal(blocks[2].type, 'code_block');
});

test('phase 3: mermaid validator, attachment limits, and real-date calendar', () => {
  const valid = validateMermaidSyntax('flowchart TD\nA[Client] -->|HTTPS| B[Worker]');
  assert.equal(valid.valid, true);
  assert.equal(valid.diagramType, 'flowchart');
  assert.equal(valid.edgeCount, 1);

  const bad = validateMermaidSyntax('flowchart TD\nA[<script>alert(1)</script>] --> B');
  assert.equal(bad.valid, false);

  const okAtt = validateAttachmentMeta({
    fileName: 'arch-notes.md',
    mimeType: 'text/markdown',
    sizeBytes: 2048,
    projectSlug: 'kestrel',
  });
  assert.equal(okAtt.ok, true);

  const tooBig = validateAttachmentMeta({
    fileName: 'big.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 30 * 1024 * 1024,
    projectSlug: 'kestrel',
  });
  assert.equal(tooBig.ok, false);

  const events = buildCalendarEvents({
    milestones: [
      { id: '1', title: 'Undated', dueDate: null, status: 'planned' },
      { id: '2', title: 'Beta', dueDate: '2026-10-15', status: 'in_progress' },
    ],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].date, '2026-10-15');
});

test('phase 4: github URL parsing, PKCE OAuth URL, HMAC signature verification, and honest verification', async () => {
  const repo = parseGithubRepoUrl('https://github.com/cold-owl/Nexwork.git');
  assert.deepEqual(repo, {
    owner: 'cold-owl',
    repo: 'Nexwork',
    canonicalUrl: 'https://github.com/cold-owl/Nexwork',
  });
  assert.equal(parseGithubRepoUrl('https://evil.example.com/a/b'), null);

  const challenge = await generatePkceChallenge('verifier-123');
  const oauthUrl = buildGithubOAuthUrl({
    clientId: 'client_abc',
    redirectUri: 'https://draftwork-ewr.pages.dev/callback',
    state: 'state_xyz',
    codeChallenge: challenge,
  });
  assert.ok(oauthUrl.includes('code_challenge_method=S256'));

  // Compute expected HMAC-SHA256 for body
  const secret = 'test-webhook-secret';
  const body = '{"action":"opened"}';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const sigHex = Array.from(sigBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  assert.equal(await verifyGithubWebhookSignature(secret, body, `sha256=${sigHex}`), true);
  assert.equal(await verifyGithubWebhookSignature(secret, body, 'sha256=' + '0'.repeat(64)), false);
  assert.equal(await verifyGithubWebhookSignature(secret, body, null), false);

  const urlOnly = classifyContributionEvidence({
    evidenceUrl: 'https://github.com/org/repo/pull/42',
    syncedFromGithubWebhook: false,
    maintainerApproved: false,
  });
  assert.equal(urlOnly.verificationStatus, 'self_reported');
});

test('phase 5: hashing, constant-time compare, single-use tokens, export sanitization', async () => {
  const h = await sha256Hex('hello');
  assert.equal(h.length, 64);
  assert.equal(constantTimeEqual(h, h), true);
  assert.equal(constantTimeEqual(h, h.slice(0, 63) + 'z'), false);

  const token = await createSingleUseTokenMeta(30);
  assert.equal(token.rawToken.length, 64);
  assert.equal(token.tokenHash, await sha256Hex(token.rawToken));

  const cleaned = sanitizeUserForExport({ id: 'u1', username: 'ada', passwordHash: 'secret', token_hash: 'tok' });
  assert.equal('passwordHash' in cleaned, false);
  assert.equal('token_hash' in cleaned, false);
  assert.equal(cleaned.username, 'ada');

  assert.equal(validateReportTarget('project', 'p1', 'Spam description text').ok, true);
  assert.equal(validateReportTarget('invalid', 'p1', 'Spam description text').ok, false);
});

test('phase 6: locked security alerts, notification grouping, timezone formatting, webhook payload', () => {
  const prefs = normalizeNotificationPreferences({ securityAlerts: false as unknown as true, emailDigest: true });
  assert.equal(prefs.securityAlerts, true);
  assert.equal(prefs.emailDigest, true);

  const grouped = groupNotifications([
    { id: '1', type: 'mention', content: 'Hi @a', createdAt: '2026-01-01T10:00:00Z', readAt: null },
    { id: '2', type: 'mention', content: 'Hi @a again', createdAt: '2026-01-01T11:00:00Z', readAt: '2026-01-01T12:00:00Z' },
    { id: '3', type: 'invitation', content: 'Join!', createdAt: '2026-01-01T12:00:00Z', readAt: null },
  ]);
  assert.equal(grouped.length, 2);

  const formatted = formatZonedDateTime('2026-05-01T12:00:00Z', 'America/New_York');
  assert.ok(formatted.includes('EDT') || formatted.includes('GMT-4'));

  assert.ok('content' in buildExternalWebhookPayload('discord', { title: 'Release', summary: 'v1.0' }));
  assert.ok('text' in buildExternalWebhookPayload('slack', { title: 'Release', summary: 'v1.0' }));
});
