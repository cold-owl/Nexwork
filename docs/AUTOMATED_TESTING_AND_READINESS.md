# Automated Testing & Production Readiness

This document describes Nexwork's automated testing, security verification, preview isolation, and read-only production readiness system.

## Architecture

```text
1. Fast Local & CI Validation (node:test + tsx + node:sqlite)
   - Frontend unit tests: src/lib/*.test.ts
   - Express/proxy tests: server/*.test.ts
   - Worker API & security regressions: workers/src/*.test.ts
   - QA tooling tests: scripts/qa/*.test.mjs
   - Full D1 migration rehearsal (0001..latest): scripts/rehearse-migrations.mjs
   - Type check (tsc --noEmit), Vite build, Worker esbuild bundle check

2. Playwright Chromium E2E Suite (isolated under e2e/)
   - Integrated backend runtime: `NODE_ENV=production PORT=3000 node server.js` (serves `dist/`, `/api/*`, HttpOnly cookies, CSRF checks, and Express WS hub; NOT static Vite preview)
   - Projects: desktop (1440x900) and mobile (390x844)
   - `integration.spec.ts`: unmocked health/realtime/academy JSON, unauth denials, register → session → admin denial → direct routes → back/forward → CSRF-protected logout revocation, skip-link, landmarks, world mount/fallback, reduced motion
   - Core navigation, responsiveness, zero JS/5xx errors, session persistence
   - Gaming & Nysor Lobby (includes missing/null me.permissions crash regression)
   - GitHub status & credential-gated repo checks
   - Portfolio access control & preview-only CRUD checks
   - Admin guardrails, UI fault-injection payload resilience (`admin-gmail.spec.ts`), non-secret Gmail/email status
   - Artifacts: HTML report, JSON results, failure screenshots, traces, videos

3. Strictly Read-Only Production Smoke (GET-only)
   - scripts/qa/production-smoke.mjs
   - Frontend HTML + security headers (no unsafe-eval, no interest-cohort)
   - Worker health, Pages same-origin proxy, public read endpoints
   - Honest status tracking: PASS / FAIL / BLOCKED / NOT TESTED
   - Automated credential-leak scanning on every JSON response
```

Playwright (`@playwright/test`) lives in `e2e/package.json` so the root `package.json` and `bun.lock` remain untouched and CI lockfile installs continue to pass cleanly.

## Status Semantics

- `PASS`: Executed and verified against the expected contract.
- `FAIL`: Executed and broke an expectation (causes non-zero exit code).
- `BLOCKED`: Could not run due to missing credentials, unconfigured external integration, or pending D1 migration (for example HTTP `501` `status: "migration_pending"`). Never silently counted as `PASS`.
- `NOT TESTED`: Intentionally excluded in the current mode (for example mutating flows, OAuth callbacks, and live email sending during read-only production smoke).

## GitHub Actions Workflows

- **`.github/workflows/ci.yml`** (on `push` to `main`/`feat/**` and `pull_request` to `main`)
  - Runs `test:all`, `db:rehearse`, `lint`, `build`, and Worker `esbuild` bundle check.
  - Uploads `frontend-dist` artifact (`dist/` and `server.js`).
  - Runs isolated Playwright Chromium E2E tests (`e2e/`), converts JSON results into a redacted JSON + Markdown report, appends to `$GITHUB_STEP_SUMMARY`, and uploads `playwright-e2e-readiness` artifacts.
- **`.github/workflows/production-smoke.yml`** (on successful `deployment_status` or manual `workflow_dispatch`)
  - Runs strictly read-only `GET` smoke checks via `scripts/qa/production-smoke.mjs`.
  - Optionally runs `E2E_READ_ONLY=true` Playwright checks against production.
  - Uploads redacted `production-readiness-smoke` artifacts (`retention-days: 30`) and publishes summary to `$GITHUB_STEP_SUMMARY`.

## GitHub Actions Secrets & Variables

Configure these under **GitHub → Settings → Secrets and variables → Actions** (never commit values):

### Repository Secrets (optional unless testing the matching authenticated feature)
- `CLOUDFLARE_API_TOKEN` — Needed only if you later wire automated preview deployments.
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID for preview deployments.
- `E2E_MEMBER_EMAIL` / `E2E_MEMBER_PASSWORD` — Dedicated **preview-only** non-admin member test account.
- `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` — Dedicated **preview-only** admin test account.
- `E2E_GITHUB_TEST_REPO` — Non-production sandbox repository (`owner/repo`) for linked GitHub E2E checks.
- `E2E_EMAIL_SANDBOX_ADDRESS` — Sandbox inbox address for preview-only email delivery tests.

### Repository Variables (non-secret)
- `PROD_FRONTEND_URL` — Set to your production Cloudflare Pages origin (e.g. `https://<your-pages-domain>`).
- `PROD_API_URL` — Set to your production Cloudflare Worker origin (e.g. `https://<your-api-domain>`).
- `PROD_PUBLIC_PORTFOLIO_USERNAME` — Known public portfolio username for read-only portfolio smoke checks (unset reports `BLOCKED`).
- `E2E_PREVIEW_URL` — Optional deployed Cloudflare Pages preview URL for the CI E2E job (defaults to `http://localhost:3000`).

## Recommended Cloudflare Preview Environment (Do Not Modify Prod Bindings)

Create a **separate** D1 database for preview QA (never reuse your production D1 database):

```bash
npx wrangler d1 create draftwork-db-preview
```

Add an `[env.preview]` section to `wrangler.toml` with the new preview D1 database ID (leaving the default production `[[d1_databases]]` block untouched):

```toml
[env.preview]
name = "draftwork-api-preview"

[env.preview.vars]
APP_NAME = "Draftwork Preview"
ENVIRONMENT = "staging"
SESSION_TRANSPORT = "dual"
COOKIE_SAME_SITE = "none"
ALLOWED_ORIGINS = "https://<your-preview-origin>,http://localhost:3000"
APP_PUBLIC_URL = "https://<your-preview-origin>"

[[env.preview.d1_databases]]
binding = "DB"
database_name = "draftwork-db-preview"
database_id = "<PREVIEW_D1_DATABASE_ID>"
migrations_dir = "database/migrations"
```

Preview seeding (`scripts/qa/seed-preview.mjs`) is **hard-blocked** unless `QA_ENV` is `preview` or `local`, and explicitly refuses production hostnames and the production D1 database ID.

## Manual Commands

```bash
# Run all unit, Worker API, security, and QA tool tests
npm run test:all

# Rehearse all D1 migrations (0001..latest) in memory
npm run db:rehearse

# Type-check, build frontend, and verify Worker bundle
npm run lint
npm run build
npx esbuild workers/src/index.ts --bundle --format=esm --platform=browser --outfile=/tmp/draftwork-worker-check.mjs --external:cloudflare:*

# Strictly read-only production smoke check (GET only)
npm run qa:smoke
# Fail if any check is BLOCKED:
node scripts/qa/production-smoke.mjs --strict --out-dir artifacts

# Seed/clean an isolated local SQLite preview file (never production)
QA_ENV=local node scripts/qa/seed-preview.mjs --sqlite /tmp/draftwork-qa.sqlite --migrate
QA_ENV=local node scripts/qa/seed-preview.mjs --sqlite /tmp/draftwork-qa.sqlite --cleanup

# Run isolated Playwright E2E suite locally
cd e2e && npm install && npx playwright install chromium && npm test
```

## Pushing Changes to `cold-owl/Nexwork`

This workspace environment does not include a `.git` directory, so changes must be committed and pushed from your local clone:

```bash
# Copy/sync modified and added files into your local clone of cold-owl/Nexwork, then:
git status
git checkout -b feat/automated-readiness-testing
git add .github/workflows/ci.yml \
        .github/workflows/production-smoke.yml \
        .gitignore \
        tsconfig.json \
        package.json \
        e2e/ \
        scripts/qa/ \
        workers/src/security-and-integration.test.ts \
        docs/AUTOMATED_TESTING_AND_READINESS.md
git commit -m "Add automated E2E, security regression, and read-only production smoke suite"
git push -u origin feat/automated-readiness-testing
```
