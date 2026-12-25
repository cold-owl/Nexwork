# Draftwork Legacy Conversion Analysis (DWC, GP, NP → DP)

**Date:** 2026-12-24  
**Baseline Rule:** `1 DWC = 1 DP` (Draftwork Credits establish the unit anchor for Draftwork Points).  
**Production Conversion Status:** **GATED — NOT EXECUTED.**

---

## 1. Explicitly Missing Production Data

This workspace does **not** have live credentials or read access to production Cloudflare D1 (`draftwork-db`). Accordingly, the following real-world inputs are **unavailable** and are **never fabricated** here:

- Actual outstanding balances across all users for `credit_ledger_entries` (DWC), `gaming_points_ledger` (GP), and `nysor_progression_ledger` (NP).
- Actual lifetime issuance, lifetime spending, and expired/reversed entry totals.
- Actual user balance distribution (median, p90, p99, whales, inactive accounts).
- Actual count and value of pending/unclaimed contributions, open gaming submissions, or open Nysor quest submissions.

**Required step before approving a live conversion:** Run `POST /api/admin/economy/migration/preview` (read-only dry run) or an approved read-only D1 export query against `draftwork-db` to capture the real snapshot.

---

## 2. Structural Comparison of Historical Units (From Codebase Policies)

| Dimension | DWC (`credit_ledger_entries`) | GP (`gaming_points_ledger`) | NP (`nysor_progression_ledger`) |
|---|---|---|---|
| **Baseline spendable unit?** | **Yes** (`tool_access` 30, `api_quota` 20, `cloud` 50) | No (progression only) | No (rank progression only) |
| **Typical single reward (from code)** | 20–40 DWC per contribution (`ecoCredits.ts`) | 10–500 GP per mission (`0014` CHECK) | 20–320 NP per quest (`0015` CHECK) |
| **Pilot DP equivalent range** | Anchor (`1 DWC = 1 DP`) | Gaming mission pilot: `2–10 DP` | Nysor contribution pilot: `10–50 DP` |
| **Implied nominal ratio vs pilot DP** | `1 : 1` | ~`1 : 0.02` to `1 : 0.15` (GP is ~7×–50× inflated vs pilot DP) | ~`1 : 0.10` to `1 : 0.25` (NP is ~4×–10× inflated vs pilot DP) |
| **Historical daily cap** | 250/day | None | None |
| **Reversible / spendable?** | Yes | No (positive-only ledger) | No (positive-only ledger) |

---

## 3. Illustrative Scenario Simulations (Hypothetical Reference Profile)

Because production totals are unavailable, the table below compares the three conversion policies on a **single hypothetical reference user** holding:
- `100 DWC`
- `500 GP` (e.g., ~5 starter/intermediate missions)
- `240 NP` (e.g., enough for Engineer rank threshold)

*(These numbers are illustrative unit tests only, NOT production D1 data.)*

| Scenario | DWC → DP | GP → DP | NP → DP | Reference User DP | Inflation Risk | Fairness Assessment |
|---|---:|---:|---:|---:|---|---|
| **1. Conservative** | `1 : 1` (`100`) | `10 : 1` (`50`) | `10 : 1` (`24`) | **174 DP** | Low | Best protection against oversupply; slightly undervalues heavy Nysor engineering quests compared to pilot rates (`10–50 DP`). |
| **2. Balanced (Recommended)** | `1 : 1` (`100`) | `20 : 1` (`25`) | `5 : 1` (`48`) | **173 DP** | **Low–Moderate** | Closely aligns GP (`2–10 DP` per mission) and NP (`10–50 DP` per quest) with the new pilot reward schedule while honoring `1 DWC = 1 DP`. |
| **3. Generous** | `1 : 1` (`100`) | `5 : 1` (`100`) | `2 : 1` (`120`) | **320 DP** | High | Over-rewards historical progression-only units relative to spendable DWC and could distort initial spend catalog scarcity. |

---

## 4. Recommended Policy (Pending Production Snapshot Verification)

- **Anchor:** `1 DWC = 1 DP` (exact 1:1 numerator/denominator).
- **Proposed Balanced starting rates (GATED until real D1 snapshot is reviewed):**
  - `GP`: `1 DP per 20 GP` (integer floor, minimum 0; progression level & historical GP ledger stay untouched).
  - `NP`: `1 DP per 5 NP` (integer floor, minimum 0; Nysor rank, specialization levels & historical NP ledger stay untouched).
- **Alternative Conservative safeguard:** If the real D1 snapshot shows high concentrated GP/NP balances (> p99), switch to `25:1` GP and `10:1` NP and/or apply a per-user one-time conversion cap reviewed by platform admins.
- **Pending obligations:** Unclaimed verified contributions before cutover are claimed directly into DP under the new canonical service (no double credit in both DWC and DP). Pending gaming/Nysor submissions reviewed after cutover record their progression event normally **and** issue their pilot DP reward once via `dpService`.
- **Rounding & auditability:** Floor integer division (`Math.floor((balance * num) / den)`). Every user conversion writes:
  - One immutable snapshot row per currency in `dp_legacy_migration_snapshots`.
  - One immutable ledger row in `draftwork_points_ledger` with `transaction_type = 'migration'`, `source_system = 'legacy_migration'`, and deterministic idempotency key `legacy-mig:${batchId}:${userId}:${currency}`.

---

## 5. Execution Gate

The migration execution endpoint (`POST /api/admin/economy/migration/execute`) is **locked by default** and refuses to run unless:
1. A read-only dry-run batch has been created via `POST /api/admin/economy/migration/preview`.
2. An authenticated `admin` verifies the snapshot totals against the live D1 export.
3. The request explicitly supplies the approval phrase `APPROVE_EXECUTE_DP_MIGRATION`.
4. Rate ratios are explicitly specified (never silently defaulted in live mode).
