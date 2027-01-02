# Cloudflare Infrastructure & Deployment Setup

## Runtime topology

- **Worker:** `draftwork-api`
- **Entrypoint:** `workers/src/index.ts`
- **D1 binding:** `DB`
- **D1 database:** `draftwork-db`
- **Configured database ID:** `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **Migrations directory:** `database/migrations/`
- **Preview fallback:** Express API in `server.ts` and supporting `server/` stores; this is not the production Worker runtime.

The repository currently contains migrations `0001`–`0035` (35 ordered migrations): `0031` (realtime single-use WebSocket tickets), `0032` (exact distributed sliding-window rate-limit events), `0033` (account-scoped user personalization), `0034` (optional per-version Academy learner profile snapshots), and `0035` (NOCTURNE World-only 25-player multiplayer server directory, assignments, reservations, and expiring invitations). CI rehearses the full migration sequence against SQLite; its reported table/index/trigger totals should be treated as generated verification output rather than hardcoded expectations. The production Worker routes live in `workers/src/academy.ts` and are dispatched from `workers/src/index.ts`. Their presence in Git does **not** establish which migrations are applied to remote D1. Confirm the remote migration ledger and schema with read-only checks before making any production decision.

> **Safety:** Do not run remote migrations, remote seed commands, or deployments unless the user has explicitly approved that exact operation. The separate D1 provisioning guide describes the gates. Migration `0023_remove_legacy_currencies.sql` is destructive and requires its own additional approval.

## Local development and checks

Use the package manager and scripts declared by the current `package.json`. The main CI workflow is authoritative for the current validation sequence. The repository's current verification includes the frozen Bun lockfile install, tests, lint/typecheck, build, migration rehearsal, Worker bundle validation, and Playwright desktop/mobile end-to-end tests.

Local or CI success does not prove remote D1 schema state or production deployment status.

## New security and personalization migrations

Before relying on the new behavior in a deployed Worker, confirm the remote D1 migration ledger includes:
- `0032_sliding_rate_limit_events.sql` — records timestamped rate-limit events so an old request expiring cannot reset newer requests still inside the rolling window.
- `0033_user_personalization.sql` — stores one sanitized preferences JSON record per authenticated user.

After a separately approved remote migration, verify `GET /api/health` reports both `bindings.distributedRateLimitEvents: true` and `bindings.userPersonalization: true`. The API intentionally reports these as explicit readiness flags; a successful local migration rehearsal is not proof that remote D1 has been updated.

## Worker configuration and deployment

Review `wrangler.toml` before any deployment. Confirm the Worker name, entrypoint, D1 binding and database ID, compatibility settings, and allowed origins against the intended environment.

The root Worker configuration sets `keep_vars = true` and deliberately omits dashboard-managed plaintext values such as `APP_PUBLIC_URL`, `ALLOWED_ORIGINS`, and optional email sender/provider settings. Configure those values in the target Worker environment in the Cloudflare dashboard, or add explicit environment-specific values to Wrangler configuration. Do not reintroduce empty-string placeholders: any variable explicitly declared in a Wrangler `[vars]` block becomes configuration-owned and can replace the dashboard value on deploy. `keep_vars` preserves dashboard-managed values only when they are omitted from the configuration. Secrets remain separate and must be set with Wrangler secrets or the dashboard secret manager.

A normal Worker deployment is a separate operation from D1 migration. Never add migration or seed commands to ordinary push/deploy automation. Do not deploy as part of documentation maintenance.

## Optional integrations and secrets

Never commit secrets or expose them through frontend `VITE_*` variables. Configure only after the integration is selected and its callback/origin settings have been verified.

Required application-origin configuration:
- Set `APP_PUBLIC_URL` to the exact canonical frontend origin (scheme + hostname, no path or trailing slash) in the Cloudflare Worker variables. The Worker includes this origin in its exact CORS/CSRF allowlist. The Pages Function verifies that every mutation's browser `Origin` exactly matches the Pages request origin; the Worker then normalizes a verified, HMAC-signed Pages proxy request to `APP_PUBLIC_URL`. This lets Pages preview deployments make authenticated Academy writes without adding wildcard `*.pages.dev` origins or duplicating this variable in Pages.
- Keep `ALLOWED_ORIGINS` as an explicit comma-separated exact-origin allowlist for any additional permitted browser/API clients. Never use `*` or a broad Pages-domain wildcard.

Required cross-runtime security secret:
- `PROXY_IP_HMAC_SECRET`: generate a unique random value of at least 32 characters and configure the **same secret value** as a Worker secret and a Cloudflare Pages Function secret. The Pages proxy signs the Cloudflare edge-observed client IP with HMAC-SHA256; the Worker verifies the signature, timestamp, method, and path before using that IP for distributed rate limiting. The proxy strips browser-supplied copies of these headers. Configure this secret in both runtimes before relying on per-client rate limits.

To configure the Worker side, use `wrangler secret put PROXY_IP_HMAC_SECRET` in the intended Cloudflare environment. Configure the same value in the Pages project's Functions/runtime secrets (not a `VITE_*` build variable). Verify `GET /api/health` reports `bindings.signedProxyClientIp: true` after deployment. If false, proxied state-changing requests fail closed with HTTP 503 (`PROXY_IP_VERIFICATION_UNAVAILABLE`) rather than sharing an untrusted `unknown` bucket. Configure the secret in both places and retry after deployment.

Potential server-side integration credentials include:

- Academy AI: `ACADEMY_AI_API_KEY`, optional `ACADEMY_AI_PROVIDER`, `ACADEMY_AI_ENDPOINT`, and `ACADEMY_AI_MODEL`. The Worker also supports the shared Gemini/AI credentials when explicitly configured.
- Academy video search: `YOUTUBE_API_KEY` (optional; without it, the API returns a direct YouTube search link and no fabricated video results).

- GitHub OAuth client credentials and token-encryption key.
- GitHub webhook signing secret.
- Email provider credentials.
- Turnstile secret key.

The Worker source contains GitHub OAuth handling with the canonical callback path `/api/github/oauth/callback`; the legacy `/api/github/callback` path deliberately returns an explicit not-implemented response. Do not copy old callback instructions without checking the current source and OAuth configuration.

## Deferred / disabled infrastructure

R2, KV and Durable Objects are not assumed to be configured merely because code or documentation mentions them. Verify `wrangler.toml` and the Cloudflare dashboard before relying on any binding.

The root `wrangler.toml` intentionally omits dashboard-managed values and enables `keep_vars = true`; configure `ALLOWED_ORIGINS` and `APP_PUBLIC_URL` in the target Worker environment as described above. Optional email variables may remain unset until an email provider is selected. The Pages same-origin proxy (`functions/api/[[path]].ts`) enforces `Cache-Control: no-store` on private and readiness prefixes including `/api/realtime/`, `/api/world/`, `/api/economy/`, `/api/ai/`, `/api/hiring/`, `/api/freelance/`, `/api/disputes`, `/api/attribution-disputes`, `/api/email/`, `/api/health`, and `/api/notices/active`.

### NOCTURNE World Multiplayer Servers & Durable Objects

`wrangler.toml` now defines the two Durable Object bindings and migration tag `v1`:
- `REALTIME_DO` (`NocturneRealtimeHubDO`):
  - `nocturne:global` continues to power Work, Workrooms, Projects, Tasks, Discussions, Academy, and workspace notifications with **no** 25-player cap and **no** server splitting.
  - `world:<serverId>` isolates each NOCTURNE World server instance with its own complete city copy, presence, movement sync, room chat, and strict synchronous **25 unique authenticated players** limit (`MAX_WORLD_SERVER_PLAYERS = 25`, max 5 tabs per user).
- `WORLD_DIRECTORY_DO` (`NocturneWorldDirectoryDO`):
  - Serializes server creation and auto-scaling, keeps default `world-01` warm, limits empty public servers (`MAX_EMPTY_PUBLIC_SERVERS = 2`), expires idle empty non-default servers via `alarm()`, and reconciles live DO counts back to D1.
- Existing `network_connections` (`status = 'accepted'`) and `network_blocks` are reused for Friends, Join Friend, and single-use expiring World invitations (`300s`). Transient player positions are **never** stored in D1.

> **Deployment status:** Activating these bindings in `wrangler.toml` does **not** deploy them automatically. Before relying on live multiplayer in production Cloudflare:
> 1. Back up remote D1 and apply pending migrations `0031`–`0035` via the gated D1 provisioning workflow.
> 2. Verify `ALLOWED_ORIGINS`, `APP_PUBLIC_URL`, and `PROXY_IP_HMAC_SECRET` are configured in Cloudflare.
> 3. Run `wrangler deploy` to publish the Worker and register `NocturneRealtimeHubDO` and `NocturneWorldDirectoryDO`.
> 4. Smoke-check `GET /api/realtime/status` (`available: true`, `worldMultiplayer.enabled: true`), `GET /api/world/servers` (`world-01`), and `POST /api/realtime/ticket` (returns a short-lived single-use ticket with no session tokens in URLs).

Real-money payment processing, payouts, and escrow/custody must remain disabled until a provider and operating model are explicitly selected, configured, legally reviewed, and tested. No payment operation may silently create DP or PR.

## Safe operational references

- `docs/D1_PROVISIONING_WORKFLOW.md` — remote D1 read-only inspection and separately approved migration/seed steps.
- `docs/OPERATIONS_AND_BACKUP.md` — backup, restore and release procedure.
- `docs/economy/MIGRATION_RUNBOOK.md` — economy migrations and destructive cleanup gate.
