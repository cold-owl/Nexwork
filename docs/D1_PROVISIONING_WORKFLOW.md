# Draftwork Remote D1 Provisioning & Migration Workflow

This guide documents the manual, approval-gated workflow for the configured remote Cloudflare D1 database. It is not a deployment workflow.

## Target identifiers

- **Database:** `draftwork-db`
- **Database ID in `wrangler.toml`:** `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **Binding:** `DB`
- **Worker:** `draftwork-api`
- **Migrations directory:** `database/migrations/`
- **Provisioning script:** `scripts/d1-provision.mjs`
- **Manual workflow:** `.github/workflows/d1-provision-once.yml`

The repository currently defines a contiguous migration sequence from `0001_initial_schema.sql` through `0033_user_personalization.sql`. The script also retains legacy baseline and v3 verification modes. Use `verify-full` for the current full-schema assertion; do not mistake the historical `verify` (19-table) or `verify-v3` modes for full-schema verification.

**Critical distinction:** CI now rehearses the complete 0001–0033 migration chain in an in-memory SQLite database and verifies the expected full schema. This is a local/CI validation only; it is not a remote D1 inspection. The remote production migration ledger and schema remain unverified until the read-only workflow is run against the actual database.

## 1. Workflow safety

`.github/workflows/d1-provision-once.yml` is triggered only by `workflow_dispatch`. It does not run on push, pull request, schedule, or ordinary Worker deployment. It serializes provisioning runs and requires Cloudflare credentials from GitHub Actions secrets.

The workflow supports these modes:

| Mode | Effect |
|---|---|
| `inspect` | Read-only remote migration/table inspection |
| `verify` | Historical initial 19-table baseline verification |
| `verify-v3` | Historical additive 0001–0010 verification |
| `plan-upgrade` | Read-only contiguous-upgrade preflight |
| `verify-full` | Read-only full 0001–0033 schema, ledger, append-only and FK verification |
| `verify-seed` | Read-only demo-seed invariant verification |
| `backup` | Exports remote D1 and uploads a short-lived (3-day) private workflow artifact; does not modify the database |
| `migrate` | Writes remote D1; requires the migration approval phrase, independent backup/restore confirmation, and (when 0023 is pending) a separate destructive cleanup phrase |
| `seed` | Writes demo data; requires its separate seed approval phrase |

## 2. Required credentials

Configure `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository Actions secrets only if and when a remote inspection or operation is authorized. The token should be restricted to the intended Cloudflare account and the minimum D1 permissions needed. Never paste credentials into chat, commit them, or expose them in logs.

## 3. Read-only assessment first

Run the workflow on `main` with:

- `mode = inspect`
- all confirmation fields blank

Then run `plan-upgrade` and `verify-full`, also with confirmation fields blank. Review the complete output and reconcile the remote `d1_migrations` ledger, table inventory, unexpected objects, and foreign-key integrity. Stop on gaps, unknown migrations, unexpected tables, partial schema, or FK violations. Do not trigger `migrate` until the remote inspection and plan have been reviewed.

Do not infer a production baseline from older operations notes that state migrations 0001–0004 were applied. That statement is historical documentation, not a current remote verification result.

## 4. Migration approval gates

Do not run `migrate` without explicit approval for the target environment and exact migration operation.

The workflow requires:

- `confirm_action = APPROVE_MIGRATE_DRAFTWORK_DB`
- If `0023_remove_legacy_currencies.sql` is pending, the separate `confirm_legacy_cleanup = APPROVE_CLEANUP_LEGACY_CURRENCIES`

Migration 0023 drops five legacy/conversion tables: `dp_legacy_migration_snapshots`, `dp_legacy_migration_batches`, `credit_ledger_entries`, `gaming_points_ledger`, and `nysor_progression_ledger`. Before allowing it, the script requires its explicit destructive approval and verifies zero rows and zero incoming foreign-key references across all five retired tables. Any failure must stop the operation for manual review.

Migrations 0022 and 0024–0025 establish/harden the current DP reward ledger and atomic reward outbox. The current CI rehearsal covers migrations 0001–0033. Migrations 0032 and 0033 add distributed sliding-window rate-limit events and account-scoped personalization storage. These local/CI results do not establish that the remote production database has applied the same migrations; none of these figures establish production state.

## 5. Backup and restore gate

Before a remote migration:

1. Run workflow mode `backup` on `main`; download the resulting 3-day workflow artifact immediately.
2. Store the export in durable, access-controlled backup storage outside this repository and outside ordinary CI artifact retention.
3. Rehearse restoring that export into an isolated D1 database and verify the restored schema/data.
4. Record the remote migration ledger and current Worker deployment identifier.
5. Confirm the backup is usable before proceeding.
6. During the later `migrate` run, enter `BACKUP_STORED_AND_RESTORE_VERIFIED` in the `confirm_backup_restore` field. The workflow rejects the migration if this exact acknowledgement is absent.
7. The `migrate` run creates a fresh short-lived export immediately before applying migrations as an additional recovery point.

The workflow artifact has only 3-day retention and is a transfer convenience, not durable storage or proof of a successful restore. Never use the temporary artifact as the only backup.

## 6. Demo seed

The `seed` mode is separate from migration and requires:

`confirm_action = APPROVE_SEED_DRAFTWORK_DB`

It verifies schema first, skips when the expected demo data is already present, stops on partial seed state, and verifies demo-data safety invariants after insertion. Do not run seed against production unless the user explicitly authorizes that exact action and the target data policy permits demo records.

## 7. Ordinary deployments

Keep Worker deployment separate:

- Do not put `wrangler d1 migrations apply` or `database/seed.sql` into ordinary push/deploy automation.
- Documentation updates and CI do not authorize a Worker deployment.
- Do not deploy or change production D1 as part of this guide's documentation work.
