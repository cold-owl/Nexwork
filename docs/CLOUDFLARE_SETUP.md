# Cloudflare Infrastructure & Deployment Setup

## Runtime topology

- **Worker:** `draftwork-api`
- **Entrypoint:** `workers/src/index.ts`
- **D1 binding:** `DB`
- **D1 database:** `draftwork-db`
- **Configured database ID:** `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **Migrations directory:** `database/migrations/`
- **Preview fallback:** Express API in `server.ts` and supporting `server/` stores; this is not the production Worker runtime.

The repository currently contains migrations `0001`–`0031` (**31 migrations, 190 tables, 225 indexes, 35 triggers, 0 FK issues** in local rehearsal): `0026` (Academy storage), `0027` (AI-authored plans & private answer keys), `0028` (Academy integrity & quotas), `0029` (distributed rate limits), `0030` (Academy study-session lifecycle via row-preserving rebuild), and `0031` (realtime single-use WebSocket tickets). The production Worker routes live in `workers/src/academy.ts` and are dispatched from `workers/src/index.ts`. Their presence in Git does **not** establish which migrations are applied to remote D1. Confirm the remote migration ledger and schema with read-only checks before making any production decision.

> **Safety:** Do not run remote migrations, remote seed commands, or deployments unless the user has explicitly approved that exact operation. The separate D1 provisioning guide describes the gates. Migration `0023_remove_legacy_currencies.sql` is destructive and requires its own additional approval.

## Local development and checks

Use the package manager and scripts declared by the current `package.json`. The main CI workflow is authoritative for the current validation sequence. The repository's current verification includes the frozen Bun lockfile install, tests, lint/typecheck, build, migration rehearsal, Worker bundle validation, and Playwright desktop/mobile end-to-end tests.

Local or CI success does not prove remote D1 schema state or production deployment status.

## Worker configuration and deployment

Review `wrangler.toml` before any deployment. Confirm the Worker name, entrypoint, D1 binding and database ID, compatibility settings, and allowed origins against the intended environment.

A normal Worker deployment is a separate operation from D1 migration. Never add migration or seed commands to ordinary push/deploy automation. Do not deploy as part of documentation maintenance.

## Optional integrations and secrets

Never commit secrets or expose them through frontend `VITE_*` variables. Configure only after the integration is selected and its callback/origin settings have been verified.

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

In `wrangler.toml`, `ALLOWED_ORIGINS`, `APP_PUBLIC_URL`, `EMAIL_PROVIDER`, and `EMAIL_FROM_ADDRESS` are currently empty strings and must be explicitly populated for the target environment. The Pages same-origin proxy (`functions/api/[[path]].ts`) enforces `Cache-Control: no-store` on private and readiness prefixes including `/api/realtime/`, `/api/economy/`, `/api/ai/`, `/api/hiring/`, `/api/freelance/`, `/api/disputes`, `/api/attribution-disputes`, `/api/email/`, `/api/health`, and `/api/notices/active`.

### Enabling Durable Objects Realtime (currently disabled)

By default `REALTIME_ENABLED = "false"` and the `REALTIME_DO` binding / `[[migrations]]` block are commented out in `wrangler.toml`. Enabling production realtime requires separate approval and:
1. Applying `0031_realtime_tickets.sql` to D1 (creating `realtime_ws_tickets`).
2. Uncommenting the `REALTIME_DO` Durable Object binding (`NocturneRealtimeHubDO`) and its `[[migrations]]` tag `v1`.
3. Setting `REALTIME_ENABLED = "true"` and verifying `ALLOWED_ORIGINS`.
4. Verifying `POST /api/realtime/ticket` returns a short-lived single-use ticket and never passes session bearer tokens in query strings.

Real-money payment processing, payouts, and escrow/custody must remain disabled until a provider and operating model are explicitly selected, configured, legally reviewed, and tested. No payment operation may silently create DP or PR.

## Safe operational references

- `docs/D1_PROVISIONING_WORKFLOW.md` — remote D1 read-only inspection and separately approved migration/seed steps.
- `docs/OPERATIONS_AND_BACKUP.md` — backup, restore and release procedure.
- `docs/economy/MIGRATION_RUNBOOK.md` — economy migrations and destructive cleanup gate.
