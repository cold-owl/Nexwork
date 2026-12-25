# Unified Economy Operations Guide

## 1. Routine Admin Monitoring (`/admin` → Economy (DP))

Administrators and moderators monitor economy health from the **Economy (DP)** panel in the Admin Control Center:

- **Total DP Supply & Flow**: Track total minted DP, total spent DP, total active wallets, and net circulation.
- **Reconciliation Check**: Verify materialized balances in `draftwork_points_balances` match summed entries in `draftwork_points_ledger`. Trigger on-demand via `GET /api/admin/economy/reconcile`.
- **Open Fraud Signals**: Review burst earning alerts and cap-hit signals recorded in `dp_fraud_signals`.
- **Pending Rewards**: Approve or reject queued rewards with mandatory reviewer separation (no self-approval).

## 2. Adjusting Pilot Reward Policies

Use `PATCH /api/admin/economy/policies/:key` (admin only):
- Tune `minDp`, `maxDp`, and `active` state without redeploying code.
- Changes take effect on the next `awardDp()` call.
- Every policy change writes an immutable record to `economy_audit_log`.

## 3. Issuing Adjustments & Reversals

- **Reversal (preferred for mistakes)**: `POST /api/admin/economy/reverse` with `entryId` and `reason`. Automatically updates linked non-refunded entitlements to `refunded`.
- **Manual Adjustment**: `POST /api/admin/economy/adjust` with `userId`, signed `amount`, `reason`, and `idempotencyKey`. Avoid ad-hoc adjustments unless tied to an incident ticket.

## 4. Incident Playbook

| Symptom | First Action | Escalation |
|---|---|---|
| Balance discrepancy reported | Run `GET /api/wallet/reconcile?userId=...` and `GET /api/admin/economy/reconcile` | Recompute cache via `refreshDpBalanceCache`; investigate any non-service insert |
| Spike in `dp_fraud_signals` | Inspect offending `user_id` ledger history & submission sources | Temporarily set offending policy `active: false`, review/reverse abusive entries |
| Double-spend report | Inspect `draftwork_points_ledger` for duplicate `idempotency_key` | Unique constraint prevents duplicates; verify client sends unique keys per action |
| Migration preview looks high | Do **not** execute; re-run preview with adjusted conversion scenario | Get stakeholder sign-off before using `APPROVE_EXECUTE_DP_MIGRATION` |

## 5. Production Readiness Checklist

- [ ] `0022_unified_draftwork_economy.sql` applied to staging and verified with `bun run db:rehearse` parity.
- [ ] Remote D1 backup taken prior to applying `0022`.
- [ ] Legacy balance snapshot exported and conversion rates approved.
- [ ] Dry-run preview verified with zero unexpected anomalies.
- [ ] GitHub Actions CI passes on latest commit.
- [ ] Legal/policy confirmation that DP is non-cash and non-transferable.
