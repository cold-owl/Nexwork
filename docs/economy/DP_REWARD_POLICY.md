# Draftwork Points (DP) Reward Policy

DP is an integer-only, non-cash, non-transferable in-platform points currency awarded strictly server-side after verification. Clients never supply authoritative reward amounts.

## Active Reward Policy Ranges (`dp_reward_policies`)

Configured server-side within hard `minDp` / `maxDp` guardrails defined in `src/lib/unifiedEconomy.ts`:

| Policy Key | Source System | Min DP | Max DP | Default DP | Verification Required |
|---|---|---:|---:|---:|---|
| `verified_daily_quest` | `gaming` | 5 | 10 | 8 | Yes |
| `gaming_mission` | `gaming` | 2 | 10 | 6 | Yes |
| `challenge_submission` | `challenges` | 10 | 25 | 15 | Yes |
| `challenge_solution_accepted` | `challenges` | 50 | 150 | 100 | Yes |
| `challenge_solution_exceptional` | `challenges` | 150 | 250 | 200 | Yes |
| `verified_helpful_review` | `community` | 5 | 15 | 10 | Yes |
| `nysor_contribution` | `nysor` | 10 | 50 | 25 | Yes |
| `community_contribution` | `contributions` | 5 | 25 | 15 | Yes |

## Issuance Limits (`DP_ISSUANCE_LIMITS`)

- **Daily earn cap:** `150 DP`
- **Weekly earn cap:** `600 DP`
- **Maximum single earn award:** `250 DP`
- **Policy source enforcement:** Server resolves active `dp_reward_policies` row and clamps/validates bounds before writing to `draftwork_points_ledger`.
- **Self-review prohibition:** Gaming and Nysor submission reviewers cannot review their own submissions.

## Progression vs. Currency

- **Gaming missions (`workers/src/v7Gaming.ts`):** Accepted submissions grant derived **Gaming XP** (for levels and contextual leaderboards) and invoke `tryAwardDpNonFatal` with policy key `gaming_mission`. Team awards grant DP once per team member using deterministic idempotency keys.
- **Nysor quests (`workers/src/v8NysorLobby.ts`):** Accepted quest submissions grant derived **Nysor Rank XP** (for ranks and domain specializations) and invoke `tryAwardDpNonFatal` with policy key `nysor_contribution`.

## Permitted vs. Prohibited DP Uses

- **Permitted:** Approved digital catalog items in `dp_spend_catalog` (profile customization, cosmetics, guild customization, non-financial convenience features).
- **Prohibited:** Cash redemption, INR/USD conversion, user-to-user transfers, direct DP purchases, purchasing PR, ranks, challenge victories, hiring priority, reviews, or endorsements.

## Reversals & Refunds

`draftwork_points_ledger` is append-only (SQLite triggers block `UPDATE` and `DELETE`). Corrections use compensating `reversal` or `refund` entries linked to the original ledger entry via `POST /api/admin/economy/reverse` with an audit reason recorded in `economy_audit_log`.
