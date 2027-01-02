# Draftwork — Operations, Backup, Migration & Release Guide

**Worker:** `draftwork-api`  
**D1 database configured in repository:** `draftwork-db` (`9cc4c558-81e7-4e24-bd7c-67262d55850f`)  
**Migration source:** `database/migrations/` (`0001`–`0034`)

## 1. State and evidence

Keep these states separate:

- **Repository state:** SQL migrations and Worker/frontend code committed to Git.
- **Local/CI state:** migration rehearsal and automated tests run against their test database/environment.
- **Remote D1 state:** the actual `d1_migrations` ledger and schema observed by a read-only remote check.
- **Deployed runtime state:** the Worker version and bindings currently serving requests.

The in-memory SQLite rehearsal covers all 34 migrations and verifies the expected full schema: 192 tables, 228 indexes, 35 triggers, and zero foreign-key violations. It also checks critical migration invariants, including the row-preserving rebuild in migration 0030. This is a repository/CI validation result, separate from remote production evidence.

**Remote production D1 state (verified 2026-12-29):** migration workflow [run #32](https://github.com/cold-owl/Nexwork/actions/runs/52522857909) applied migrations `0026`–`0033` and passed full verification: 33/33 migrations as of 2026-12-29 (the last documented remote inspection, which predates migration 0034), 192/192 tables, 228/228 indexes, 35/35 triggers, valid migration ledger, and zero foreign-key violations. The subsequent read-only inspection [run #33](https://github.com/cold-owl/Nexwork/actions/runs/52525854149) reported `FULL_SCHEMA_UP_TO_DATE`, zero pending migrations, 192/192 tables inspected for row counts, and zero foreign-key violations. The pre-migration populated-table counts remained present in that inspection. Migration 0034 was added afterward; remote application is not established by this historical check.

This verifies the D1 schema and migration ledger only. It does **not** prove which Worker version is serving traffic, that optional external providers are configured, or that every live UI flow works. Record those as separate deployed-runtime and smoke-test evidence. Do not claim a production deployment unless the corresponding remote deployment result has been observed.

## 2. Backup before migration

Before any staging or production migration:

1. Inspect the target's migration ledger and schema read-only.
2. Export the target D1 database to a local file.
3. Confirm the export exists, is non-empty, and contains expected schema/data.
4. Copy it to durable, access-controlled backup storage outside Git.
5. Restore it into an isolated database and verify the restored data and schema.
6. Record the target migration ledger and current Worker deployment/version identifier.

The D1 provisioning workflow's uploaded artifact is retained for **3 days**. It is a temporary convenience copy, not durable backup storage and not proof of a successful restore.

## 3. Migration policy

Migrations are forward-only. Never edit an already-applied migration to change production schema history. Rehearse the complete pending sequence against a disposable database and staging D1 before production.

The current economy migration sequence is:

- `0022_unified_draftwork_economy.sql` — additive DP ledger, balance read model, policies, catalog and related controls.
- `0023_remove_legacy_currencies.sql` — destructive retirement of five legacy/conversion tables; requires separate destructive approval, zero-row checks and zero incoming foreign-key references.
- `0024_economy_hardening.sql` — additive DP idempotency, reversal/refund, entitlement and reward-outbox hardening.
- `0025_atomic_review_outbox.sql` — additive acceptance action identifiers and indexes to keep review acceptance and reward-outbox creation atomic.
- `0026_the_academy.sql` — additive persistent Academy learner profiles, lesson progress, concept mastery, submissions, mentor messages and forum tables.
- `0027_ai_authored_academy_plans.sql` — adds persisted, versioned AI-authored learner plans and private answer-key storage.
- `0028_academy_integrity_and_quotas.sql` — adds Academy integrity, usage-quota and reservation controls.
- `0029_distributed_rate_limits.sql` — introduces the first D1-backed distributed rate-limit bucket schema.
- `0030_academy_session_lifecycle.sql` — rebuilds Academy lesson sessions while preserving learner session data and adding verified video metadata and replay-safe lifecycle fields.
- `0031_realtime_tickets.sql` — adds short-lived, hashed, single-use realtime WebSocket tickets.
- `0032_sliding_rate_limit_events.sql` — adds exact rolling-window rate-limit events to correct fixed-window boundary behaviour.
- `0033_user_personalization.sql` — persists account-scoped Nocturne personalization preferences.
- `0034_academy_plan_profile_snapshot.sql` — adds a nullable private learner-profile snapshot to each generated Academy plan version.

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
