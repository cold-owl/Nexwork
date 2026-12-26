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

The repository currently defines a contiguous migration sequence from `0001_initial_schema.sql` through `0027_ai_authored_academy_plans.sql`. The script also retains legacy baseline and v3 verification modes. Use `verify-full` for the current full-schema assertion; do not mistake the historical `verify` (19-table) or `verify-v3` modes for full-schema verification.

**Critical distinction:** The documented 25-migration in-memory SQLite rehearsal predates migrations 0026 and 0027 and is not a remote D1 inspection. The updated 27-migration provisioning expectations require a fresh rehearsal. The remote production migration ledger and schema remain unverified until the read-only workflow is run against the actual database.

## 1. Workflow safety

`.github/workflows/d1-provision-once.yml` is triggered only by `workflow_dispatch`. It does not run on push, pull request, schedule, or ordinary Worker deployment. It serializes provisioning runs and requires Cloudflare credentials from GitHub Actions secrets.

The workflow supports these modes:

| Mode | Effect |
|---|---|
| `inspect` | Read-only remote migration/table inspection |
| `verify` | Historical initial 19-table baseline verification |
| `verify-v3` | Historical additive 0001–0010 verification |
| `plan-upgrade` | Read-only contiguous-upgrade preflight |
| `verify-full` | Read-only full 0001–0027 schema, ledger, append-only and FK verification |
| `verify-seed` | Read-only demo-seed invariant verification |
| `migrate` | Writes remote D1; requires the migration approval phrase and, when 0023 is pending, a separate destructive cleanup phrase |
| `seed` | Writes demo data; requires its separate seed approval phrase |

## 2. Required credentials

Configure `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository Actions secrets only if and when a remote inspection or operation is authorized. The token should be restricted to the intended Cloudflare account and the minimum D1 permissions needed. Never paste credentials into chat, commit them, or expose them in logs.

## 3. Read-only assessment first

Run the workflow on `main` with:

- `mode = inspect`
- `confirm_action` blank
- `confirm_legacy_cleanup` blank

Then run `plan-upgrade` and, where appropriate, `verify-full`. Review the complete output and reconcile the remote `d1_migrations` ledger, table inventory, unexpected objects, and foreign-key integrity. Stop on gaps, unknown migrations, unexpected tables, partial schema, or FK violations.

Do not infer a production baseline from older operations notes that state migrations 0001–0004 were applied. That statement is historical documentation, not a current remote verification result.

## 4. Migration approval gates

Do not run `migrate` without explicit approval for the target environment and exact migration operation.

The workflow requires:

- `confirm_action = APPROVE_MIGRATE_DRAFTWORK_DB`
- If `0023_remove_legacy_currencies.sql` is pending, the separate `confirm_legacy_cleanup = APPROVE_CLEANUP_LEGACY_CURRENCIES`

Migration 0023 drops five legacy/conversion tables: `dp_legacy_migration_snapshots`, `dp_legacy_migration_batches`, `credit_ledger_entries`, `gaming_points_ledger`, and `nysor_progression_ledger`. Before allowing it, the script requires its explicit destructive approval and verifies zero rows and zero incoming foreign-key references across all five retired tables. Any failure must stop the operation for manual review.

Migrations 0022 and 0024–0025 establish/harden the current DP reward ledger and atomic reward outbox. The last recorded rehearsal covered migrations 0001–0025 and reported 175 tables, 208 indexes and 35 triggers with zero FK violations. Migration 0026 adds 8 tables and 5 indexes. Migration 0027 adds the generated-plan table and 2 indexes. The updated 27-migration verifier therefore expects 184 tables, 215 indexes and 35 triggers. These updated expectations still require a fresh rehearsal; none of these local figures establish production state.

## 5. Backup and restore gate

Before a remote migration:

1. Export the remote D1 database and confirm the export is non-empty.
2. Store a copy in durable, access-controlled backup storage outside this repository.
3. Rehearse restoring the export into an isolated database and verify the restored schema/data.
4. Record the remote migration ledger and current Worker deployment identifier.
5. Confirm the backup is usable before proceeding.

The workflow's uploaded backup artifact has 14-day retention and is only a temporary convenience copy. It is not the durable backup or a proven restore.

## 6. Demo seed

The `seed` mode is separate from migration and requires:

`confirm_action = APPROVE_SEED_DRAFTWORK_DB`

It verifies schema first, skips when the expected demo data is already present, stops on partial seed state, and verifies demo-data safety invariants after insertion. Do not run seed against production unless the user explicitly authorizes that exact action and the target data policy permits demo records.

## 7. Ordinary deployments

Keep Worker deployment separate:

- Do not put `wrangler d1 migrations apply` or `database/seed.sql` into ordinary push/deploy automation.
- Documentation updates and CI do not authorize a Worker deployment.
- Do not deploy or change production D1 as part of this guide's documentation work.
