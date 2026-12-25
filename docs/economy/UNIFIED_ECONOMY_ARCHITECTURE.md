# Unified Draftwork Economy Architecture

## 1. Three Strictly Separated Systems

Draftwork enforces a hard architectural separation between three economic domains:

1. **Draftwork Points (DP)** — the single canonical, spendable in-platform points currency.
   - Replaces DWC, GP, and NP as spendable or universal reward currencies.
   - Strictly non-cash: no INR/cash redemption, no user-to-user transfers, no direct DP purchases, no pay-to-win unlocks.
   - Stored in `draftwork_points_ledger` (append-only, protected by `trg_dp_ledger_no_update` and `trg_dp_ledger_no_delete`).
   - Materialized fast-read balance cache lives in `draftwork_points_balances` (`CHECK (available_balance >= 0)`), always recomputable from `draftwork_points_ledger`.

2. **Professional Reputation (PR)** — evidence-based credibility score.
   - Stored exclusively in `reputation_ledger` (from migration `0021_draftwork_ecosystem.sql`).
   - Completely decoupled from DP: DP cannot buy, boost, transfer, or convert into PR.
   - Adjusted only through verified work, accepted challenge outcomes, or audited compensating reversals.

3. **Real-Money Economy** — commercial revenue streams.
   - Covers memberships, sponsored challenges, hiring tools, guild subscriptions, marketplace commissions, and premium customization.
   - Payment processing remains unconfigured until a real provider is provisioned and approved. No fake checkout, escrow, or payout actions exist.

## 2. Independent Progression Tracks

- **Gaming Points (`gaming_points_ledger`)** — preserved read-only as an append-only ledger tracking Gaming levels and seasonal leaderboards. Eligible accepted missions award universal DP via `tryAwardDpNonFatal` (`policyKey: 'gaming_mission'`).
- **Nysor Progression (`nysor_progression_ledger`)** — preserved read-only as an append-only ledger tracking contributor rank (`Recruit` to `Steward`) across Nysor specializations. Eligible accepted quests award universal DP (`policyKey: 'nysor_contribution'`).
- **Legacy Draftwork Credits (`credit_ledger_entries`)** — preserved read-only for backward compatibility and historical auditing. `/credits` routes to the unified `/wallet` view in the frontend.

## 3. Centralized Service Boundary

All canonical DP writes flow through `/workers/src/dpService.ts`:

- `awardDp()` — validates active policy, clamps/enforces min–max bounds, enforces daily (150 DP) and weekly (600 DP) caps, writes burst fraud signals, appends immutable ledger entry, refreshes cached balance.
- `spendDpOnCatalogItem()` — resolves authoritative price from `dp_spend_catalog` (never trusts client amounts), blocks `requires_external_provider` items with `501`, prevents duplicate non-consumable purchases, executes an atomic SQL balance-checked insert (`INSERT ... SELECT ... WHERE (COALESCE(SUM(amount), 0) + ?) >= 0`), creates `dp_user_entitlements`, refreshes cached balance.
- `reverseDpEntry()` — appends a compensating `reversal` entry referencing `reverses_entry_id`, prevents double reversals, marks linked entitlements as `refunded`, logs to `economy_audit_log`.
- `adminAdjustDp()` — enforces bounded signed adjustments, records mandatory reason and actor in `economy_audit_log`.
- `createLegacyMigrationPreview()` & `executeLegacyMigrationBatch()` — dry-run analysis and phrase-gated (`APPROVE_EXECUTE_DP_MIGRATION`) idempotent conversion using global key `legacy-mig-v1:${userId}:${currency}`.
- `reconcileUserDpBalance()` — recomputes balance directly from `draftwork_points_ledger` and compares against `draftwork_points_balances`.

## 4. API Surface

Mounted via `/workers/src/economy.ts` (with honest `501 migration_pending` fallback in `server.ts` when local dev has no D1):

- Public: `GET /api/economy/overview`
- Authenticated user:
  - `GET /api/wallet`
  - `GET /api/wallet/transactions`
  - `GET /api/wallet/catalog`
  - `GET /api/wallet/reconcile`
  - `POST /api/wallet/spend` (requires `idempotencyKey`)
  - `POST /api/wallet/claim-contribution`
- Admin / Moderator:
  - `GET /api/admin/economy/overview`
  - `GET /api/admin/economy/policies`
  - `PATCH /api/admin/economy/policies/:key` (admin only)
  - `POST /api/admin/economy/adjust` (admin only)
  - `POST /api/admin/economy/reverse` (admin only)
  - `POST /api/admin/economy/pending/:id/review` (mod/admin, blocks self-approval)
  - `GET /api/admin/economy/reconcile`
  - `POST /api/admin/economy/migration/preview`
  - `POST /api/admin/economy/migration/execute` (admin only + confirmation phrase)

## 5. Legacy Endpoint Transition (`workers/src/v6.ts`)

Legacy `/api/credits/*` routes remain intact so existing parity tests continue passing and historical integrations do not abruptly break. All new spending, earning, and wallet UI target `/api/wallet/*` and `/wallet`. Once migration `0022` is applied remotely and legacy conversion is executed, `/api/credits/spend` should be deprecated in favor of `/api/wallet/spend`.
