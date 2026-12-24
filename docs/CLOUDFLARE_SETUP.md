# Cloudflare Infrastructure & Deployment Setup

The approved initial Cloudflare deployment uses **Cloudflare Workers + D1 only**. R2, KV, and Durable Objects are intentionally deferred.

In the AI Studio preview environment, `server.ts` runs an Express API on port 3000 as a fallback with matching route contracts and server-side validation.

See `docs/DATABASE_ARCHITECTURE.md` for the full 19-table inventory, foreign keys, indexes, triggers, demo-data rules, and backup/recovery procedures.

For the safe, manual-only, approval-gated remote provisioning workflow (without modifying ordinary `npx wrangler deploy` builds), see `docs/D1_PROVISIONING_WORKFLOW.md`.

## 1. Configured Cloudflare D1 Resource

`wrangler.toml` is already configured with the provisioned D1 database:

- **Worker name**: `draftwork-api`
- **Entrypoint**: `workers/src/index.ts`
- **Binding**: `DB`
- **Database name**: `draftwork-db`
- **Database ID**: `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **Migrations directory**: `database/migrations`

> Do **not** run remote migrations or deployments until explicitly approved.

## 2. Apply schema migrations and demo seed

Four additive migrations must be applied in order (`0001_initial_schema.sql`, `0002_schema_parity.sql`, `0003_schema_hardening.sql`, `0004_v1_completion.sql`), followed by the idempotent `is_demo = 1` dataset:

### Local D1 verification
```bash
npx wrangler d1 migrations apply draftwork-db --local
npx wrangler d1 execute draftwork-db --local --file=database/seed.sql
```

### Remote D1 (after approval)
```bash
# Review pending migrations
npx wrangler d1 migrations list draftwork-db --remote

# Export a safety snapshot if production data already exists
npx wrangler d1 export draftwork-db --remote --output=backup-$(date +%Y%m%d-%H%M%S).sql

# Apply 0001 -> 0002 -> 0003 -> 0004
npx wrangler d1 migrations apply draftwork-db --remote

# Seed idempotent demo records (all marked is_demo = 1)
npx wrangler d1 execute draftwork-db --remote --file=database/seed.sql
```

### Verify remote schema & row counts
```bash
node scripts/d1-provision.mjs --remote --mode=verify
node scripts/d1-provision.mjs --remote --mode=verify-seed
```

## 3. Configure optional server-side secrets

Never commit secrets or prefix them with `VITE_`. Configure only the integrations you enable:

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
# Generate a 32-byte key with: openssl rand -base64 32 (or openssl rand -hex 32)
npx wrangler secret put GITHUB_TOKEN_ENCRYPTION_KEY
npx wrangler secret put RESEND_API_KEY
```

### GitHub OAuth App configuration

Register a GitHub OAuth App (Settings → Developer settings → OAuth Apps) with these exact URLs:

- **Homepage URL**: `https://draftwork-ewr.pages.dev`
- **Authorization callback URL**: `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback`
- **Requested scopes**: `read:user user:email` (minimum identity scopes; no repository scopes)

Apply the additive D1 migration before enabling GitHub account linking in production:

```bash
npx wrangler d1 migrations apply draftwork-db --remote
```

This applies `database/migrations/0019_github_oauth_connections.sql` (`github_oauth_transactions`, `github_oauth_credentials`, and safe `IF NOT EXISTS` guard for `github_identities`) and `database/migrations/0020_github_ecosystem_integration.sql` (`github_repo_cache`, `github_project_links`, `github_task_links`, `github_sync_logs`, `github_api_cache`).

Optional scope upgrade tiers (configured inside **Settings → GitHub OAuth**; default remains minimum identity scopes `read:user user:email`):

- **Identity**: `read:user user:email`
- **Public development**: `read:user user:email public_repo read:org`
- **Full repositories & CI**: `read:user user:email repo workflow notifications read:org`
- **Org, Projects & Security**: `read:user user:email repo workflow notifications read:org read:project security_events`

To process real-time webhook events (`push`, `issues`, `pull_request`, `release`, `workflow_run`, `repository`), also configure:

```bash
npx wrangler secret put GITHUB_WEBHOOK_SECRET
```
and point your repository webhook URL to `https://draftwork-api.saikiadhrishit.workers.dev/api/webhooks/github` (`application/json`).

## 4. Deploy Worker & verify dashboard settings

`wrangler.toml` sets the Worker name to `draftwork-api`. In the Cloudflare Dashboard:

1. Confirm your **Workers Builds** project (if connected to Git) uses Worker name **`draftwork-api`** (not `nexwork`).
2. Confirm the D1 database binding **`DB`** is mapped to **`draftwork-db`** (`9cc4c558-81e7-4e24-bd7c-67262d55850f`) with no KV, R2, or Durable Object bindings attached.
3. Confirm `ALLOWED_ORIGINS` matches your exact frontend origin(s) with no wildcards.

```bash
npx wrangler deploy
```

## 5. Deferred capabilities

- **R2** (avatars, banners, attachments): deferred.
- **KV** (distributed caching and rate limiting): deferred. Current rate limiting is per-isolate in memory; pair with Cloudflare WAF Rate Limiting Rules before public launch.
- **Durable Objects** (real-time collaboration): deferred.
- **Legacy GitHub callback**: `/api/github/callback` remains `501` and points to `/api/github/oauth/callback`.
- **Email delivery**: `/api/auth/forgot-password` reports honest delivery status until Gmail OAuth or `RESEND_API_KEY` is configured and verified live.
