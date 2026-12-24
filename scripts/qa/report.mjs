import fs from 'node:fs';
import path from 'node:path';

/**
 * Unified readiness statuses used across smoke, API, security, and E2E reports.
 * Never silently collapse BLOCKED or NOT TESTED into PASS.
 */
export const STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  BLOCKED: 'BLOCKED',
  NOT_TESTED: 'NOT TESTED',
});

const SENSITIVE_KEY_RE =
  /(authorization|cookie|set-cookie|password|secret|token|api[-_]?key|refresh[-_]?token|access[-_]?token|client[-_]?secret|encryption[-_]?key|session[-_]?id|draftwork_session)/i;

const SECRET_VALUE_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /gh[pousr]_[A-Za-z0-9_]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /ya29\.[A-Za-z0-9._-]{20,}/g,
  /1\/\/[A-Za-z0-9._-]{20,}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /re_[A-Za-z0-9_]{20,}/g,
  /draftwork_session=[^;\s]+/gi,
];

/**
 * Redact known secret patterns from free-form text (logs, response snippets, errors).
 */
export function redactText(input) {
  if (typeof input !== 'string') return input;
  let out = input;
  for (const re of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  return out;
}

/**
 * Deeply redact sensitive keys and token values from objects/arrays before persisting reports.
 */
export function redactData(value, depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactData(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = v ? '[REDACTED]' : '';
      } else {
        out[k] = redactData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Inspect a JSON payload or raw response text for accidentally exposed credential material.
 * Returns matching indicator labels only (never the secret values themselves).
 */
export function detectSecretLeaks(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) return [];
  const findings = [];
  const rules = [
    { id: 'bearer_token', re: /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/i },
    { id: 'github_token', re: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
    { id: 'google_oauth_token', re: /\b(?:ya29\.[A-Za-z0-9._-]{20,}|1\/\/[A-Za-z0-9._-]{20,})\b/ },
    { id: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
    { id: 'resend_api_key', re: /\bre_[A-Za-z0-9_]{20,}\b/ },
    { id: 'private_key_block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { id: 'raw_password_hash_field', re: /"password_hash"\s*:\s*"[^"]+"/ },
    { id: 'raw_refresh_token_field', re: /"refresh_token"\s*:\s*"[^"]+"/ },
    { id: 'raw_access_token_field', re: /"access_token"\s*:\s*"[^"]+"/ },
    { id: 'raw_client_secret_field', re: /"client_secret"\s*:\s*"[^"]+"/ },
    { id: 'raw_token_ciphertext_field', re: /"(?:access_token_encrypted|token_ciphertext)"\s*:\s*"[^"]+"/ },
  ];
  for (const rule of rules) {
    if (rule.re.test(rawText)) findings.push(rule.id);
  }
  return findings;
}

/**
 * Summarize a list of check results into overall readiness counts and status.
 */
export function buildReadinessReport({ suite, target, readOnly = false, checks = [], notes = [] }) {
  const safeChecks = checks.map((c) => ({
    id: String(c.id),
    area: String(c.area ?? 'General'),
    name: String(c.name),
    status: Object.values(STATUS).includes(c.status) ? c.status : STATUS.NOT_TESTED,
    durationMs: Number.isFinite(c.durationMs) ? Math.round(c.durationMs) : 0,
    httpStatus: c.httpStatus ?? null,
    reason: c.reason ? redactText(String(c.reason)) : '',
    screenshot: c.screenshot ? String(c.screenshot) : null,
    details: c.details ? redactData(c.details) : null,
  }));

  const counts = {
    total: safeChecks.length,
    pass: 0,
    fail: 0,
    blocked: 0,
    notTested: 0,
  };
  const byArea = {};
  for (const c of safeChecks) {
    if (c.status === STATUS.PASS) counts.pass += 1;
    else if (c.status === STATUS.FAIL) counts.fail += 1;
    else if (c.status === STATUS.BLOCKED) counts.blocked += 1;
    else counts.notTested += 1;

    if (!byArea[c.area]) {
      byArea[c.area] = { total: 0, pass: 0, fail: 0, blocked: 0, notTested: 0 };
    }
    byArea[c.area].total += 1;
    if (c.status === STATUS.PASS) byArea[c.area].pass += 1;
    else if (c.status === STATUS.FAIL) byArea[c.area].fail += 1;
    else if (c.status === STATUS.BLOCKED) byArea[c.area].blocked += 1;
    else byArea[c.area].notTested += 1;
  }

  let overallStatus = STATUS.PASS;
  if (counts.fail > 0) overallStatus = STATUS.FAIL;
  else if (counts.total === 0) overallStatus = STATUS.NOT_TESTED;
  else if (counts.blocked > 0 && counts.pass === 0) overallStatus = STATUS.BLOCKED;
  else if (counts.blocked > 0) overallStatus = 'PASS_WITH_BLOCKERS';

  return {
    generatedAt: new Date().toISOString(),
    suite: String(suite ?? 'Nexwork Readiness'),
    target: redactText(String(target ?? 'unspecified')),
    readOnly: Boolean(readOnly),
    overallStatus,
    counts,
    byArea,
    failures: safeChecks.filter((c) => c.status === STATUS.FAIL),
    blockers: safeChecks.filter((c) => c.status === STATUS.BLOCKED),
    notTested: safeChecks.filter((c) => c.status === STATUS.NOT_TESTED),
    notes: notes.map((n) => redactText(String(n))),
    checks: safeChecks,
  };
}

/**
 * Render a readable Markdown report suitable for $GITHUB_STEP_SUMMARY and PR artifacts.
 */
export function renderMarkdownReport(report) {
  const lines = [];
  lines.push(`# ${report.suite}`);
  lines.push('');
  lines.push(`- **Overall Status:** \`${report.overallStatus}\``);
  lines.push(`- **Target:** \`${report.target}\``);
  lines.push(`- **Mode:** ${report.readOnly ? 'Read-only' : 'Read/Write (isolated test environment)'}`);
  lines.push(`- **Generated:** ${report.generatedAt}`);
  lines.push(
    `- **Totals:** ${report.counts.total} total | ${report.counts.pass} PASS | ${report.counts.fail} FAIL | ${report.counts.blocked} BLOCKED | ${report.counts.notTested} NOT TESTED`,
  );
  lines.push('');

  lines.push('## Results by Feature Area');
  lines.push('');
  lines.push('| Area | Total | PASS | FAIL | BLOCKED | NOT TESTED |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [area, stats] of Object.entries(report.byArea)) {
    lines.push(
      `| ${area} | ${stats.total} | ${stats.pass} | ${stats.fail} | ${stats.blocked} | ${stats.notTested} |`,
    );
  }
  lines.push('');

  if (report.failures.length > 0) {
    lines.push('## Failures');
    lines.push('');
    for (const f of report.failures) {
      const httpNote = f.httpStatus ? ` (HTTP ${f.httpStatus})` : '';
      lines.push(`- **${f.area} — ${f.name}**${httpNote}: ${f.reason || 'Check failed.'}`);
      if (f.screenshot) lines.push(`  - Screenshot: \`${f.screenshot}\``);
    }
    lines.push('');
  }

  if (report.blockers.length > 0) {
    lines.push('## Blocked Checks (Credentials / Environment / Pending Migrations)');
    lines.push('');
    for (const b of report.blockers) {
      const httpNote = b.httpStatus ? ` (HTTP ${b.httpStatus})` : '';
      lines.push(`- **${b.area} — ${b.name}**${httpNote}: ${b.reason || 'Blocked.'}`);
    }
    lines.push('');
  }

  if (report.notTested.length > 0) {
    lines.push('## Not Tested');
    lines.push('');
    for (const n of report.notTested) {
      lines.push(`- **${n.area} — ${n.name}**: ${n.reason || 'Not executed in this run.'}`);
    }
    lines.push('');
  }

  if (report.notes.length > 0) {
    lines.push('## Notes');
    lines.push('');
    for (const note of report.notes) {
      lines.push(`- ${note}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Write JSON + Markdown artifacts and optionally append Markdown to GITHUB_STEP_SUMMARY.
 */
export function writeReportArtifacts(report, { outDir = 'artifacts', prefix = 'readiness-report' } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, `${prefix}.json`);
  const mdPath = path.join(outDir, `${prefix}.md`);
  const markdown = renderMarkdownReport(report);

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(mdPath, markdown + '\n', 'utf8');

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + '\n', 'utf8');
    } catch {
      // Never fail report generation solely because step summary path is unwritable.
    }
  }

  return { jsonPath, mdPath, markdown };
}

/**
 * Convert a Playwright JSON reporter file into unified readiness checks.
 */
export function parsePlaywrightJsonReport(playwrightJson) {
  const checks = [];
  const walkSuite = (suite, ancestors = []) => {
    const titlePath = suite.title ? [...ancestors, suite.title] : ancestors;
    for (const spec of suite.specs ?? []) {
      const area = titlePath.find(Boolean) || 'E2E';
      const specTitle = spec.title || 'Unnamed test';
      for (const testItem of spec.tests ?? []) {
        const lastResult = testItem.results?.[testItem.results.length - 1];
        const annotations = [...(spec.annotations ?? []), ...(testItem.annotations ?? [])];
        const blockedAnn = annotations.find((a) => String(a.type).toLowerCase() === 'blocked');
        const skipAnn = annotations.find((a) => String(a.type).toLowerCase() === 'skip');
        const statusRaw = lastResult?.status ?? testItem.status ?? 'skipped';

        let status = STATUS.NOT_TESTED;
        let reason = '';
        if (statusRaw === 'passed' || statusRaw === 'expected') {
          status = STATUS.PASS;
        } else if (statusRaw === 'failed' || statusRaw === 'timedOut' || statusRaw === 'unexpected') {
          status = STATUS.FAIL;
          reason = lastResult?.error?.message ?? `Playwright test ended with status "${statusRaw}".`;
        } else if (blockedAnn) {
          status = STATUS.BLOCKED;
          reason = blockedAnn.description || 'Blocked by missing credentials or environment.';
        } else if (statusRaw === 'skipped') {
          status = skipAnn?.description?.includes('[BLOCKED]') ? STATUS.BLOCKED : STATUS.NOT_TESTED;
          reason = skipAnn?.description ?? 'Skipped.';
        }

        const screenshotAtt = lastResult?.attachments?.find((a) =>
          String(a.contentType ?? '').startsWith('image/'),
        );

        checks.push({
          id: `${area}:${specTitle}`,
          area: area.replace(/\.spec\.ts$/i, ''),
          name: testItem.projectName ? `[${testItem.projectName}] ${specTitle}` : specTitle,
          status,
          durationMs: lastResult?.duration ?? 0,
          reason,
          screenshot: screenshotAtt?.path ?? null,
        });
      }
    }
    for (const child of suite.suites ?? []) {
      walkSuite(child, titlePath);
    }
  };

  for (const root of playwrightJson?.suites ?? []) {
    walkSuite(root);
  }
  return checks;
}

// CLI mode to summarize Playwright JSON results into unified readiness report
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  const pwIndex = args.indexOf('--playwright-json');
  const outIndex = args.indexOf('--out-dir');
  const outDir = outIndex >= 0 && args[outIndex + 1] ? args[outIndex + 1] : 'artifacts';
  if (pwIndex >= 0 && args[pwIndex + 1]) {
    const raw = fs.readFileSync(args[pwIndex + 1], 'utf8');
    const checks = parsePlaywrightJsonReport(JSON.parse(raw));
    const report = buildReadinessReport({
      suite: 'Nexwork Playwright E2E Readiness Report',
      target: process.env.E2E_BASE_URL || 'http://localhost:3000',
      readOnly: process.env.E2E_READ_ONLY === 'true',
      checks,
    });
    const written = writeReportArtifacts(report, { outDir, prefix: 'e2e-readiness-report' });
    console.log(written.markdown);
    if (report.counts.fail > 0) process.exit(1);
  }
}
