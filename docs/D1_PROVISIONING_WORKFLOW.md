# Draftwork One-Time Remote D1 Provisioning Workflow

This guide defines the **safe, manual, one-time provisioning workflow** for Draftwork's remote Cloudflare D1 database without changing the Express preview backend, the frontend API URL, or the normal Worker deployment command.

## Target Identifiers
- **Database name**: `draftwork-db`
- **Database ID**: `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **D1 binding**: `DB`
- **Migrations**: `database/migrations/` (`0001_initial_schema.sql`, `0002_schema_parity.sql`, `0003_schema_hardening.sql`, `0004_v1_completion.sql`)
- **Demo seed**: `database/seed.sql` (one-time only, all rows `is_demo = 1`)
- **Worker name**: `draftwork-api`
- **Normal Worker deploy command**: `npx wrangler deploy` (unchanged)

---

## 1. Workers Builds Assessment (Why a Separate Manual Workflow Is Used)

Inspection of this repository and Cloudflare Workers Builds behavior shows:

1. **Repository state**: Only `wrangler.toml` exists for Cloudflare; there were no `.github/workflows/` files previously. Your live Cloudflare Dashboard **Workers Builds** settings cannot be inspected directly from this sandbox.
2. **Default Workers Builds token limitation**: Cloudflare Workers Builds automatically provisions a scoped build token meant for deploying Worker code/assets (`npx wrangler deploy`). By default, that token **does not** grant `Account -> D1 -> Edit` permissions required to execute `wrangler d1 migrations apply --remote` or `wrangler d1 execute --remote`.
3. **No built-in manual approval gate**: Workers Builds runs on Git pushes; it does not provide a separate button for one-time inspection -> stop -> approve migration -> approve seed steps.

Therefore, this workflow keeps **Workers Builds untouched** for ordinary deployments (`npx wrangler deploy`) and adds a **manual-only** GitHub Actions workflow (`.github/workflows/d1-provision-once.yml`, triggered solely via `workflow_dispatch`) backed by `scripts/d1-provision.mjs`. It never runs on `push`, `pull_request`, schedule, or normal deploys.

> **Alternative if you insist on running strictly inside Workers Builds**: You would have to replace/upgrade the Workers Builds API token (`Settings > Build > API token`) with one granting `Account > D1 > Edit` (plus `Workers Scripts > Edit`), temporarily override the Build/Deploy command one step at a time, and immediately revert the Deploy command back to `npx wrangler deploy` so migrations/seeds never re-run on ordinary pushes. The manual GitHub Actions workflow below is much safer and auditable.

---

## 2. One-Time GitHub Repository Secrets Setup

Never commit or paste tokens/secrets in chat or repo files. In your GitHub repository:

1. Open **Cloudflare Dashboard -> My Profile -> API Tokens -> Create Token -> Create Custom Token**.
   - Permissions:
     - `Account` -> `D1` -> `Edit`
   - Account Resources: restrict to your single Draftwork Cloudflare account.
   - *(Optional: you may revoke or delete this token right after one-time provisioning completes.)*
2. Open your **GitHub repository -> Settings -> Secrets and variables -> Actions -> New repository secret** and add:
   - `CLOUDFLARE_API_TOKEN` — the custom token above
   - `CLOUDFLARE_ACCOUNT_ID` — your Cloudflare Account ID (visible in the Workers & Pages dashboard sidebar)

---

## 3. Step-by-Step Gated Provisioning Sequence

Open **GitHub -> Actions -> Draftwork D1 One-Time Provisioning -> Run workflow** on `main` and execute strictly one step at a time:

### Step A — Read-Only Inspection (run FIRST)
- `mode`: **`inspect`**
- `confirm_action`: *(leave blank)*

What it does:
1. Validates `wrangler.toml` matches `draftwork-api`, `draftwork-db`, `9cc4c558-81e7-4e24-bd7c-67262d55850f`, and `database/migrations`.
2. Runs `npx --yes wrangler d1 migrations list draftwork-db --remote`.
3. Queries `sqlite_master`, `d1_migrations`, and existing row counts (read-only).
4. **Stops with non-zero exit code** if it detects:
   - `UNEXPECTED_TABLES` (any non-Draftwork table)
   - `INCONSISTENT_STATE` (`d1_migrations` has entries while 0 tables exist)
   - `ALREADY_PARTIAL_SCHEMA` (only some Draftwork tables exist or unexpected migration names)

**Review Gate 1**: Do **not** proceed to Step B unless Step A reports `READY_EMPTY`, `READY_MIGRATIONS_ONLY`, or `READY_INCREMENTAL_MIGRATION` (when `0001`–`0003` are already applied and `0004_v1_completion.sql` is pending) with `Safe to migrate now: YES`.

### Step B — Apply Migrations & Verify Schema (only after explicit approval)
- `mode`: **`migrate`**
- `confirm_action`: **`APPROVE_MIGRATE_DRAFTWORK_DB`**

What it does:
1. Re-runs Step A inspection and refuses to proceed unless `safeToMigrate === true`.
2. Executes `npx --yes wrangler d1 migrations apply draftwork-db --remote` (`0001` -> `0002` -> `0003` -> `0004`, or just pending `0004` if `0001`–`0003` are already applied).
3. Immediately runs full schema verification checking:
   - **19/19** expected tables
   - **32/32** foreign-key constraints
   - **59/59** named indexes
   - **23/23** integrity triggers
   - **0** `PRAGMA foreign_key_check` violations

### Step C — One-Time Demo Seed & Integrity Verification (only after explicit approval)
- `mode`: **`seed`**
- `confirm_action`: **`APPROVE_SEED_DRAFTWORK_DB`**

What it does:
1. Runs schema verification first and aborts if anything is missing.
2. Checks existing `is_demo = 1` row counts:
   - If all 13 seeded tables already have exact demo counts, prints `SKIP_ALREADY_SEEDED` and **does not re-run `seed.sql`**.
   - If partial demo rows exist, **stops** for manual review.
3. Executes `npx --yes wrangler d1 execute draftwork-db --remote --file=database/seed.sql`.
4. Immediately runs `verify-seed` checking:
   - Exact `is_demo = 1` counts across all 13 tables (`users: 6`, `projects: 6`, `project_skills: 40`, `project_members: 11`, `project_tasks: 9`, `project_milestones: 6`, `project_discussions: 3`, `discussion_comments: 3`, `contributions: 4`, `community_posts: 3`, `community_post_reactions: 6`, `community_post_comments: 1`, `project_activity: 5`)
   - `0` demo users with `password_hash` or `email_verified_at`
   - `0` demo contributions outside `self_reported` or having a reviewer
   - `0` `PRAGMA foreign_key_check` violations
   - Reports any existing `is_demo = 0` rows separately

### Read-Only Re-Checks Anytime
- `mode`: **`verify`** (schema/FK/index/trigger check)
- `mode`: **`verify-seed`** (demo counts & safety invariant check)

---

## 4. Ongoing Deployments (Unchanged)

Keep Cloudflare Workers Builds configured normally:
- **Worker name**: `draftwork-api`
- **Deploy command**: `npx wrangler deploy`
- **Do NOT** add `database/seed.sql` or `d1 migrations apply` to ordinary deploy runs.
- Once one-time provisioning succeeds, you may optionally delete the temporary `CLOUDFLARE_API_TOKEN` secret and revoke the token in Cloudflare until the next future migration (`0005_*.sql`).
