# Draftwork Points (DP) Pilot Reward Policy

All reward policies are stored in `dp_reward_policies` (migration `0022_unified_draftwork_economy.sql`) and mirrored in `src/lib/unifiedEconomy.ts` (`DP_REWARD_POLICY`). Administrators can adjust bounds within safe guardrails via `PATCH /api/admin/economy/policies/:key`.

## 1. Active Pilot Reward Ranges

| Policy Key | Trigger | Min DP | Max DP | Default / Mapping |
|---|---|---:|---:|---|
| `verified_daily_quest` | Verified daily quest completion | 5 | 10 | 8 DP default |
| `gaming_mission` | Accepted gaming mission submission | 2 | 10 | `starter`: 4, `intermediate`: 6, `advanced`: 8, `research`: 10 |
| `challenge_submission` | Qualified challenge submission | 10 | 25 | 15 DP default |
| `challenge_solution_accepted` | Accepted challenge solution (non-1st) | 50 | 150 | 100 DP default |
| `challenge_solution_exceptional` | Exceptional / rank 1 solution | 150 | 250 | 200 DP default |
| `verified_helpful_review` | Verified helpful peer review | 5 | 15 | 10 DP default |
| `nysor_contribution` | Accepted Nysor quest submission | 10 | 50 | `beginner`: 12, `intermediate`: 25, `advanced`: 45 |
| `community_contribution` | Claimed verified community contribution | 5 | 25 | `pull_request`/`research`/`design`: 25, `task_completion`: 20, `code_review`/`documentation`/`testing`: 15, other: 10 |

## 2. Issuance Caps

Configured in `DP_ISSUANCE_LIMITS`:

- **Daily cap**: `150 DP` per user per rolling 24 hours across `earn` entries.
- **Weekly cap**: `600 DP` per user per rolling 7 days across `earn` entries.
- Exceeding either cap rejects or holds the reward from being minted and avoids runaway inflation.

## 3. Approved Spending Catalog (`dp_spend_catalog`)

| Item ID | Category | Cost (DP) | Type | Status |
|---|---|---:|---|---|
| `profile_accent_pack` | `profile_customization` | 40 | Non-consumable | `ledger_active` |
| `profile_showcase_slot` | `profile_customization` | 60 | Consumable | `ledger_active` |
| `guild_banner_cosmetic` | `guild_customization` | 80 | Consumable | `ledger_active` |
| `workspace_tooling_bundle` | `convenience` | 30 | Consumable | `ledger_active` |
| `webhook_quota_pack` | `convenience` | 20 | Consumable | `ledger_active` |
| `cloud_compute_reservation` | `digital_item` | 50 | Consumable | `requires_external_provider` (blocked with `501`) |

## 4. Explicitly Prohibited Uses

DP may **never** be used for:

- Purchasing or inflating Professional Reputation (PR)
- Advancing Gaming levels or Nysor contributor ranks
- Buying challenge victories or review scores
- Purchasing hiring priority or recruiter endorsements
- Cash redemption, INR conversion, or user-to-user transfers
- Direct DP purchase with real money
