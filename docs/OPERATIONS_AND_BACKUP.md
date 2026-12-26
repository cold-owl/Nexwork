# Draftwork — Operations, Backup, Migration & Release Guide

**Worker:** `draftwork-api`  
**D1 database configured in repository:** `draftwork-db` (`9cc4c558-81e7-4e24-bd7c-67262d55850f`)  
**Migration source:** `database/migrations/` (`0001`–`0026`)

## 1. State and evidence

Keep these states separate:

- **Repository state:** SQL migrations and Worker/frontend code committed to Git.
- **Local/CI state:** migration rehearsal and automated tests run against their test database/environment.
- **Remote D1 state:** the actual `d1_migrations` ledger and schema observed by a read-only remote check.
- **Deployed runtime state:** the Worker version and bindings currently serving requests.

The last documented in-memory rehearsal covered 25 migrations (175 tables, 208 indexes, 35 triggers, zero FK issues). Migration 0026 was added afterward and contributes 8 tables and 5 indexes without adding triggers. The resulting expected schema totals are therefore 183 tables, 213 indexes and 35 triggers, but the extended 26-migration chain has not yet been freshly rehearsed. These figures are repository-derived expectations, not new test results. Local rehearsal does not establish the remote D1 state.

Do not claim a production migration or deployment has occurred unless the corresponding remote operation and result have been observed.

## 2. Backup before migration

Before any staging or production migration:

1. Inspect the target's migration ledger and schema read-only.
2. Export the target D1 database to a local file.
3. Confirm the export exists, is non-empty, and contains expected schema/data.
4. Copy it to durable, access-controlled backup storage outside Git.
5. Restore it into an isolated database and verify the restored data and schema.
6. Record the target migration ledger and current Worker deployment/version identifier.

The D1 provisioning workflow's uploaded artifact is retained for 14 days. It is a temporary convenience copy, not durable backup storage and not proof of a successful restore.

## 3. Migration policy

Migrations are forward-only. Never edit an already-applied migration to change production schema history. Rehearse the complete pending sequence against a disposable database and staging D1 before production.

The current economy migration sequence is:

- `0022_unified_draftwork_economy.sql` — additive DP ledger, balance read model, policies, catalog and related controls.
- `0023_remove_legacy_currencies.sql` — destructive retirement of five legacy/conversion tables; requires separate destructive approval, zero-row checks and zero incoming foreign-key references.
- `0024_economy_hardening.sql` — additive DP idempotency, reversal/refund, entitlement and reward-outbox hardening.
- `0025_atomic_review_outbox.sql` — additive acceptance action identifiers and indexes to keep review acceptance and reward-outbox creation atomic.
- `0026_the_academy.sql` — additive persistent Academy learner profiles, lesson progress, concept mastery, submissions, mentor messages and forum tables.

See `docs/economy/MIGRATION_RUNBOOK.md` for the full preconditions and verification procedure. Never apply remote migrations without explicit approval for the exact environment and operation.

## 4. Current verification commands

Use the current package scripts and CI workflow as the source of truth. The documented local verification sequence includes:

```bash
bun install --frozen-lockfile
bun run db:rehearse
bun run test:all
bun run lint
bun run build
```

CI additionally validates the Cloudflare Worker bundle and runs Playwright desktop/mobile end-to-end coverage. Passing these checks validates the tested commit and test environment only; it does not migrate D1 or deploy a Worker.

For remote D1, use the manual-only workflow's read-only `inspect`, `plan-upgrade`, and `verify-full` modes before proposing any write.

## 5. Runtime integrations and external services

Treat each integration as configured only after checking current Worker bindings, secrets, provider-side configuration, and a successful smoke test. Never store secret values in Git or frontend environment variables.

R2, KV, Durable Objects, email delivery, Turnstile, GitHub OAuth scopes/webhooks, and payment integrations must not be described as active solely because code or setup instructions exist.

Payment provider, payout, escrow and custody operations remain disabled until separately selected, configured, reviewed, tested, and approved. Commercial payments must not issue DP or PR.

## 6. Release checklist

Before a release:

- Frozen dependency installation succeeds.
- Migration rehearsal and all automated tests pass.
- Typecheck/lint and frontend build pass.
- Worker bundle check passes.
- Playwright desktop and mobile tests pass.
- Secrets and backup exports are not committed.
- Any intended remote migration has a verified backup, staging rehearsal, explicit approval, and recorded post-migration verification.
- Any intended Worker deployment is separately approved and its deployed version is verified.

Do not combine documentation changes with a production migration, seed, payment activation, or deployment.
