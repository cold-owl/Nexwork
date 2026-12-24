import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import {
  DEFAULT_SECTION_ORDER,
  isMissingTableError,
  sanitizeHttpUrlList,
  sanitizeSectionList,
  sanitizeStringList,
} from './portfolio.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (filename: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[];
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): { changes: number };
    };
    close(): void;
  };
};

class PortfolioStmt implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly sql: string,
    private readonly params: unknown[],
  ) {}
  bind(...values: unknown[]): D1PreparedStatement {
    return new PortfolioStmt(this.raw, this.sql, values);
  }
  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.raw.prepare(this.sql).get(...this.params);
    if (!row) return null;
    if (colName !== undefined) return (row[colName] ?? null) as T | null;
    return row as T;
  }
  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const rows = this.raw.prepare(this.sql).all(...this.params);
    return { results: rows as T[], success: true, meta: { changes: 0 } };
  }
  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const info = this.raw.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
  }
}

class PortfolioSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;
  constructor(includeV4 = true) {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = [
      '0001_initial_schema.sql',
      '0002_schema_parity.sql',
      '0003_schema_hardening.sql',
      '0004_v1_completion.sql',
      '0007_phase4_5_6_platform.sql',
    ];
    if (includeV4) {
      files.push(
        '0008_v3_community_mentorship.sql',
        '0009_v3_orgs_opportunities.sql',
        '0010_v3_ai_automation_admin.sql',
        '0011_v4_professional_marketplace.sql',
        '0019_github_oauth_connections.sql',
        '0020_github_ecosystem_integration.sql',
      );
    }
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }
  prepare(query: string): D1PreparedStatement {
    return new PortfolioStmt(this.raw, query, []);
  }
  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.raw.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        const res = await stmt.run();
        results.push({ results: [], success: res.success, meta: res.meta });
      }
      this.raw.exec('COMMIT');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  close(): void {
    this.raw.close();
  }
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    SESSION_TRANSPORT: 'bearer',
  };
}

async function createSession(db: PortfolioSqliteD1, userId: string, token: string): Promise<void> {
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 86_400_000).toISOString();
  db.raw
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(`sess_${crypto.randomUUID()}`, userId, tokenHash, expires, now, now);
}

function getActiveUsers(db: PortfolioSqliteD1) {
  const now = new Date().toISOString();
  const users = [
    { id: 'u_pf_alice', username: 'alice_pf', display_name: 'Alice Portfolio', email: 'alice.pf@example.test' },
    { id: 'u_pf_bob', username: 'bob_pf', display_name: 'Bob Reviewer', email: 'bob.pf@example.test' },
  ];
  for (const u of users) {
    db.raw
      .prepare(
        `INSERT OR IGNORE INTO users (
           id, username, display_name, email, password_hash, bio, location,
           availability, platform_role, skills_json, interests_json,
           is_demo, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 'user', '[]', '[]', 0, ?, ?)`,
      )
      .run(u.id, u.username, u.display_name, u.email, 'pbkdf2$100000$test$hash', 'Bio', 'Remote', now, now);
  }
  return users;
}

async function req(
  env: Env,
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers = new Headers();
  if (options.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return worker.fetch(
    new Request(`https://draftwork-api.example.com${pathname}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    }),
    env,
  );
}

test('pure validators sanitize lists, URLs, sections, and missing-table detection', () => {
  assert.deepEqual(sanitizeStringList([' Rust ', 'rust', '', 'TypeScript'], 5, 30), {
    ok: true,
    items: ['Rust', 'TypeScript'],
  });
  assert.equal(sanitizeStringList('not-an-array', 5, 30).ok, false);
  assert.equal(sanitizeHttpUrlList(['https://example.com/proof', 'javascript:alert(1)']).ok, false);
  assert.deepEqual(sanitizeHttpUrlList(['https://example.com/proof', 'http://localhost:3000/demo']), {
    ok: true,
    urls: ['https://example.com/proof', 'http://localhost:3000/demo'],
  });
  assert.equal(sanitizeSectionList(['case_studies', 'unknown_section']).ok, false);
  assert.deepEqual(sanitizeSectionList(['case_studies', 'projects', 'case_studies']), {
    ok: true,
    sections: ['case_studies', 'projects'],
  });
  assert.equal(isMissingTableError(new Error('D1_ERROR: no such table: portfolio_profiles')), true);
  assert.equal(isMissingTableError(new Error('D1_ERROR: no such table: users')), false);
});

test('baseline database without 0011 enforces 401 before 501 and falls back cleanly on public GET', async () => {
  const db = new PortfolioSqliteD1(false);
  const env = makeEnv(db);
  try {
    const [alice] = getActiveUsers(db);
    assert.ok(alice);
    await createSession(db, alice.id, 'tok_alice_base');

    const unauth = await req(env, '/api/portfolio/me', { method: 'PUT', body: { headline: 'Hi' } });
    assert.equal(unauth.status, 401);

    const authedMissing = await req(env, '/api/portfolio/me', { method: 'GET', token: 'tok_alice_base' });
    assert.equal(authedMissing.status, 501);
    const missingBody = (await authedMissing.json()) as { status: string };
    assert.equal(missingBody.status, 'migration_pending');

    const publicMissing = await req(env, `/api/portfolio/${alice.username}`);
    assert.equal(publicMissing.status, 501);
  } finally {
    db.close();
  }
});

test('portfolio settings GET/PUT/PATCH, privacy enforcement, export, and secret hygiene', async () => {
  const db = new PortfolioSqliteD1(true);
  const env = makeEnv(db);
  try {
    const [alice, bob] = getActiveUsers(db);
    assert.ok(alice && bob);
    await createSession(db, alice.id, 'tok_alice');
    await createSession(db, bob.id, 'tok_bob');

    // Unauthenticated /api/portfolio/me fails with 401
    assert.equal((await req(env, '/api/portfolio/me')).status, 401);

    // Public read works with default empty settings before any row is created
    const initialRes = await req(env, `/api/portfolio/${alice.username}`);
    assert.equal(initialRes.status, 200);
    const initialData = (await initialRes.json()) as Record<string, unknown>;
    assert.equal(initialData.private, false);
    assert.deepEqual((initialData.portfolio as { sectionOrder: string[] }).sectionOrder, [...DEFAULT_SECTION_ORDER]);
    assert.equal('email' in (initialData.user as Record<string, unknown>), false);
    assert.equal('passwordHash' in (initialData.user as Record<string, unknown>), false);

    // Missing user returns 404
    assert.equal((await req(env, '/api/portfolio/nobody-here-xyz')).status, 404);

    // Invalid contact preference rejected
    const badPref = await req(env, '/api/portfolio/me', {
      method: 'PUT',
      token: 'tok_alice',
      body: { contactPreferences: 'invalid_mode' },
    });
    assert.equal(badPref.status, 400);

    // Owner updates portfolio settings and sets it private
    const putRes = await req(env, '/api/portfolio/me', {
      method: 'PUT',
      token: 'tok_alice',
      body: {
        headline: 'Distributed systems builder',
        introduction: 'Shipping reliable tools.',
        specialties: ['Rust', 'TypeScript', 'rust'],
        contactPreferences: 'email_visible',
        isPublic: false,
      },
    });
    assert.equal(putRes.status, 200);
    const putJson = (await putRes.json()) as { portfolio: { headline: string; specialties: string[]; isPublic: boolean } };
    assert.equal(putJson.portfolio.headline, 'Distributed systems builder');
    assert.deepEqual(putJson.portfolio.specialties, ['Rust', 'TypeScript']);
    assert.equal(putJson.portfolio.isPublic, false);

    // Anonymous and other users get 403 on private portfolio & export
    assert.equal((await req(env, `/api/portfolio/${alice.username}`)).status, 403);
    assert.equal((await req(env, `/api/portfolio/${alice.username}`, { token: 'tok_bob' })).status, 403);
    assert.equal((await req(env, `/api/portfolio/${alice.username}/export`)).status, 403);

    // Owner can still view and export their own private portfolio
    const ownerView = await req(env, `/api/portfolio/${alice.username}`, { token: 'tok_alice' });
    assert.equal(ownerView.status, 200);
    const ownerExport = await req(env, `/api/portfolio/${alice.username}/export`, { token: 'tok_alice' });
    assert.equal(ownerExport.status, 200);
    assert.match(ownerExport.headers.get('content-disposition') ?? '', /attachment; filename=/);
    const exportText = await ownerExport.text();
    assert.equal(exportText.includes(alice.email), false);

    // PATCH preserves omitted fields while making portfolio public again
    const patchRes = await req(env, '/api/portfolio/me', {
      method: 'PATCH',
      token: 'tok_alice',
      body: { isPublic: true },
    });
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as { portfolio: { headline: string; isPublic: boolean } };
    assert.equal(patchJson.portfolio.headline, 'Distributed systems builder');
    assert.equal(patchJson.portfolio.isPublic, true);

    const publicAgain = await req(env, `/api/portfolio/${alice.username}`);
    assert.equal(publicAgain.status, 200);
    assert.equal((await publicAgain.text()).includes(alice.email), false);
  } finally {
    db.close();
  }
});

test('case studies, experience, education, and awards support CRUD, validation, slug dedupe, and IDOR protection', async () => {
  const db = new PortfolioSqliteD1(true);
  const env = makeEnv(db);
  try {
    const [alice, bob] = getActiveUsers(db);
    assert.ok(alice && bob);
    await createSession(db, alice.id, 'tok_alice');
    await createSession(db, bob.id, 'tok_bob');

    // Look up a seeded public project owned by or visible to alice
    const projectRow = db.raw
      .prepare("SELECT slug, owner_id FROM projects WHERE visibility = 'public' AND is_draft = 0 AND archived_at IS NULL LIMIT 1")
      .get() as { slug: string; owner_id: string } | undefined;

    // Reject javascript: evidence URL
    const badCs = await req(env, '/api/portfolio/case-studies', {
      method: 'POST',
      token: 'tok_alice',
      body: { title: 'Bad URL test', evidenceUrls: ['javascript:alert(1)'] },
    });
    assert.equal(badCs.status, 400);

    // Create case study with forged verificationStatus & userId — server ignores both
    const cs1Res = await req(env, '/api/portfolio/case-studies', {
      method: 'POST',
      token: 'tok_alice',
      body: {
        userId: bob.id,
        verificationStatus: 'provider_verified',
        title: 'Edge Cache Redesign',
        projectSlug: projectRow?.slug ?? null,
        problemStatement: 'High tail latency under bursts.',
        technicalApproach: 'Partitioned KV cache with coalesced reads.',
        measurableOutcomes: 'p99 dropped from 420ms to 85ms.',
        technologies: ['Cloudflare Workers', 'D1'],
        evidenceUrls: ['https://example.com/bench'],
      },
    });
    assert.equal(cs1Res.status, 201);
    const cs1 = ((await cs1Res.json()) as { caseStudy: { id: string; slug: string; verificationStatus: string } }).caseStudy;
    assert.notEqual(cs1.verificationStatus, 'provider_verified');
    if (projectRow && projectRow.owner_id === alice.id) {
      assert.equal(cs1.verificationStatus, 'publicly_linked');
    }

    // Duplicate title creates distinct slug instead of 500
    const cs2Res = await req(env, '/api/portfolio/case-studies', {
      method: 'POST',
      token: 'tok_alice',
      body: { title: 'Edge Cache Redesign', isPublic: false },
    });
    assert.equal(cs2Res.status, 201);
    const cs2 = ((await cs2Res.json()) as { caseStudy: { id: string; slug: string; isPublic: boolean } }).caseStudy;
    assert.notEqual(cs2.slug, cs1.slug);
    assert.equal(cs2.isPublic, false);

    // Visitor sees only public case studies; owner sees both
    const visitorPortfolio = (await (await req(env, `/api/portfolio/${alice.username}`)).json()) as {
      caseStudies: Array<{ id: string }>;
    };
    assert.equal(visitorPortfolio.caseStudies.some((c) => c.id === cs1.id), true);
    assert.equal(visitorPortfolio.caseStudies.some((c) => c.id === cs2.id), false);

    // IDOR: Bob cannot edit or delete Alice's case study
    assert.equal(
      (await req(env, `/api/portfolio/case-studies/${cs1.id}`, { method: 'PATCH', token: 'tok_bob', body: { title: 'Hacked' } })).status,
      404,
    );
    assert.equal(
      (await req(env, `/api/portfolio/case-studies/${cs1.id}`, { method: 'DELETE', token: 'tok_bob' })).status,
      404,
    );

    // Experience CRUD + IDOR
    const expRes = await req(env, '/api/portfolio/experience', {
      method: 'POST',
      token: 'tok_alice',
      body: {
        roleTitle: 'Staff Engineer',
        organizationName: 'Acme Labs',
        startDate: '2024-01',
        summary: 'Led runtime reliability.',
      },
    });
    assert.equal(expRes.status, 201);
    const exp = ((await expRes.json()) as { experience: { id: string } }).experience;
    assert.equal((await req(env, `/api/portfolio/experience/${exp.id}`, { method: 'DELETE', token: 'tok_bob' })).status, 404);
    assert.equal(
      (await req(env, `/api/portfolio/experience/${exp.id}`, { method: 'PATCH', token: 'tok_alice', body: { endDate: '2026-01' } })).status,
      200,
    );

    // Education CRUD + IDOR
    const eduRes = await req(env, '/api/portfolio/education', {
      method: 'POST',
      token: 'tok_alice',
      body: { institution: 'State Tech', program: 'B.S. Computer Science', graduationYear: '2020' },
    });
    assert.equal(eduRes.status, 201);
    const edu = ((await eduRes.json()) as { education: { id: string } }).education;
    assert.equal((await req(env, `/api/portfolio/education/${edu.id}`, { method: 'DELETE', token: 'tok_bob' })).status, 404);

    // Awards CRUD + unsafe URL rejected + IDOR
    const badAward = await req(env, '/api/portfolio/awards', {
      method: 'POST',
      token: 'tok_alice',
      body: { title: 'Winner', issuer: 'Hack', evidenceUrl: 'data:text/html,<script>' },
    });
    assert.equal(badAward.status, 400);

    const awdRes = await req(env, '/api/portfolio/awards', {
      method: 'POST',
      token: 'tok_alice',
      body: {
        title: 'Best Systems Project',
        issuer: 'Open Build Conf',
        issuedDate: '2025-06',
        evidenceUrl: 'https://example.com/award',
        kind: 'certification',
      },
    });
    assert.equal(awdRes.status, 201);
    const awd = ((await awdRes.json()) as { award: { id: string } }).award;
    assert.equal((await req(env, `/api/portfolio/awards/${awd.id}`, { method: 'DELETE', token: 'tok_bob' })).status, 404);

    // Published service listing appears on portfolio; draft does not
    const now = new Date().toISOString();
    db.raw
      .prepare(
        `INSERT INTO service_listings
          (id, slug, seller_user_id, title, category, description, starting_price_cents, currency, delivery_days, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('svc_pub', 'arch-review', alice.id, 'Architecture Review', 'architecture', 'Deep audit', 45000, 'USD', 5, 'published', now, now);
    db.raw
      .prepare(
        `INSERT INTO service_listings
          (id, slug, seller_user_id, title, category, description, starting_price_cents, currency, delivery_days, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('svc_draft', 'secret-draft', alice.id, 'Hidden Draft', 'architecture', 'WIP', 10000, 'USD', 3, 'draft', now, now);

    const fullPortfolio = (await (await req(env, `/api/portfolio/${alice.username}`)).json()) as {
      services: Array<{ id: string }>;
      experience: Array<{ id: string; endDate: string | null }>;
      education: Array<{ id: string }>;
      awards: Array<{ id: string }>;
    };
    assert.deepEqual(fullPortfolio.services.map((s) => s.id), ['svc_pub']);
    assert.equal(fullPortfolio.experience.find((e) => e.id === exp.id)?.endDate, '2026-01');
    assert.equal(fullPortfolio.education.some((e) => e.id === edu.id), true);
    assert.equal(fullPortfolio.awards.some((a) => a.id === awd.id), true);

    // Owner deletes succeed
    assert.equal((await req(env, `/api/portfolio/case-studies/${cs1.id}`, { method: 'DELETE', token: 'tok_alice' })).status, 200);
    assert.equal((await req(env, `/api/portfolio/experience/${exp.id}`, { method: 'DELETE', token: 'tok_alice' })).status, 200);
    assert.equal((await req(env, `/api/portfolio/education/${edu.id}`, { method: 'DELETE', token: 'tok_alice' })).status, 200);
    assert.equal((await req(env, `/api/portfolio/awards/${awd.id}`, { method: 'DELETE', token: 'tok_alice' })).status, 200);
    // Deleting again returns 404
    assert.equal((await req(env, `/api/portfolio/case-studies/${cs1.id}`, { method: 'DELETE', token: 'tok_alice' })).status, 404);
  } finally {
    db.close();
  }
});

test('recommendations enforce auth, block self-recommendations, respect privacy, and allow author/recipient delete', async () => {
  const db = new PortfolioSqliteD1(true);
  const env = makeEnv(db);
  try {
    const [alice, bob] = getActiveUsers(db);
    assert.ok(alice && bob);
    await createSession(db, alice.id, 'tok_alice');
    await createSession(db, bob.id, 'tok_bob');

    // Unauth POST -> 401
    assert.equal(
      (await req(env, `/api/portfolio/${alice.username}/recommendations`, {
        method: 'POST',
        body: { relationship: 'Peer', body: 'Great collaborator on shipped systems.' },
      })).status,
      401,
    );

    // Self-recommendation -> 400
    assert.equal(
      (await req(env, `/api/portfolio/${alice.username}/recommendations`, {
        method: 'POST',
        token: 'tok_alice',
        body: { relationship: 'Self', body: 'I am awesome at coding everything.' },
      })).status,
      400,
    );

    // Bob writes valid recommendation for Alice
    const recRes = await req(env, `/api/portfolio/${alice.username}/recommendations`, {
      method: 'POST',
      token: 'tok_bob',
      body: {
        relationship: 'Co-maintainer',
        body: 'Consistently delivered crisp reviews and zero-regression database migrations.',
      },
    });
    assert.equal(recRes.status, 201);
    const rec = ((await recRes.json()) as { recommendation: { id: string; authorUsername: string } }).recommendation;
    assert.equal(rec.authorUsername, bob.username);

    // Visible on GET /api/portfolio/:username/recommendations
    const listRes = await req(env, `/api/portfolio/${alice.username}/recommendations`);
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { recommendations: Array<{ id: string }> };
    assert.equal(listJson.recommendations.some((r) => r.id === rec.id), true);

    // Paused contact preferences blocks new recommendations
    await req(env, '/api/portfolio/me', {
      method: 'PATCH',
      token: 'tok_alice',
      body: { contactPreferences: 'paused' },
    });
    assert.equal(
      (await req(env, `/api/portfolio/${alice.username}/recommendations`, {
        method: 'POST',
        token: 'tok_bob',
        body: { relationship: 'Peer', body: 'Another thoughtful recommendation text.' },
      })).status,
      403,
    );

    // Recipient can remove recommendation
    assert.equal(
      (await req(env, `/api/portfolio/${alice.username}/recommendations/${rec.id}`, {
        method: 'DELETE',
        token: 'tok_alice',
      })).status,
      200,
    );
  } finally {
    db.close();
  }
});
