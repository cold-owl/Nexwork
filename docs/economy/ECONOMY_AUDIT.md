# Draftwork Economy Audit

**Date:** 2026-12-24  
**Scope:** Full repository audit of all existing currency, ledger, reward, spending, leaderboard, progression, and reputation systems prior to unifying spendable currency into **Draftwork Points (DP)**.  
**Production D1 modified:** **No** (read-only codebase audit only).

---

## 1. Existing Architecture Summary

| Layer | Technology | Entry Point |
|---|---|---|
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4 | `src/App.tsx` |
| Edge API | Cloudflare Workers + D1 (SQLite) | `workers/src/index.ts` |
| Local preview API | Express + in-memory store (`PreviewStore`) | `server.ts` |
| Migrations | Numbered additive SQL files (`0001`–`0021`) | `database/migrations/` |
| Migration rehearsal | Node `node:sqlite` in-memory verifier | `scripts/rehearse-migrations.mjs` |
| Provisioning | Gated Wrangler CLI orchestrator | `scripts/d1-provision.mjs` |

---

## 2. Existing Economic & Progression Ledgers

| System | Table (Migration) | Mutability Triggers | Sign Rule | Unique Guard | Purpose Today |
|---|---|---|---|---|---|
| **Draftwork Credits (DWC)** | `credit_ledger_entries` (`0013_v6_extensions_credits.sql`) | `trg_credit_ledger_no_update`, `trg_credit_ledger_no_delete` | `earn > 0`, `spend < 0`, `reversal != 0` | `idempotency_key UNIQUE` | Non-cash internal credits for tools / future compute |
| **Gaming Points (GP)** | `gaming_points_ledger` (`0014_v7_draftwork_gaming.sql`) | `trg_gaming_points_no_update`, `trg_gaming_points_no_delete` | `delta > 0` | `idempotency_key UNIQUE` | Gaming mission progression, levels, seasonal leaderboards |
| **Nysor Progression (NP)** | `nysor_progression_ledger` (`0015_v8_nysor_lobby.sql`) | `trg_nysor_prog_no_update`, `trg_nysor_prog_no_delete` | `delta > 0` | `idempotency_key UNIQUE` | Nysor contributor rank ladder (Recruit → Steward) & 6 specialization tracks |
| **Nysor Audit Trail** | `nysor_lobby_audit_events` (`0016_v9_nysor_engineering_sync.sql`) | `trg_nysor_audit_no_update`, `trg_nysor_audit_no_delete` | Append-only | PK `id` | Quest/review/room governance audit trail |
| **Professional Reputation (PR)** | `reputation_ledger` (`0021_draftwork_ecosystem.sql`) | `trg_reputation_ledger_no_update`, `trg_reputation_ledger_no_delete` | `amount != 0` (`award`/`reversal`) | `idempotency_key UNIQUE` | Verified, evidence-based professional credibility |

### Balance Cache Status
- **None** of the existing systems maintained a balance cache table; every balance query ran `SELECT * ...` or `COALESCE(SUM(...), 0)` directly against the ledger.
- **Implication:** Safe historically, but full-table scans degrade as ledger rows grow and do not enforce an atomic SQL-level nonnegative balance constraint during concurrent writes.

---

## 3. Direct Mutation Sites Identified

| File | Table Mutated | Operation |
|---|---|---|
| `workers/src/v6.ts:329` | `credit_ledger_entries` | Admin grant (`earn`) |
| `workers/src/v6.ts:366` | `credit_ledger_entries` | Admin reversal (`reversal`) |
| `workers/src/v6.ts:516` | `credit_ledger_entries` | Claim verified contribution (`earn`) |
| `workers/src/v6.ts:554` | `credit_ledger_entries` | Spend catalog item (`spend`) |
| `workers/src/v7Gaming.ts:244` | `gaming_points_ledger` | Accepted mission / team reward |
| `workers/src/v8NysorLobby.ts:750` | `nysor_progression_ledger` | Accepted quest reward |
| `workers/src/ecosystemShared.ts:157` | `reputation_ledger` | Centralized `appendReputationEntry()` (PR) |
| `server/v6Store.ts`, `server/v7GamingStore.ts`, `server/v8NysorLobbyStore.ts` | In-memory preview mirrors | Express local preview parity |

---

## 4. API Endpoints & Frontend Surfaces Audited

### Backend Endpoints
- **Credits (DWC):** `GET /api/credits/policy`, `GET /api/credits/ledger`, `GET /api/credits/verify`, `POST /api/credits/claim-contribution`, `POST /api/credits/spend`, `POST /api/credits/admin/grant`, `POST /api/credits/admin/reverse`.
- **Gaming (GP):** `GET /api/gaming/*`, `POST /api/gaming/submissions/:id/review`.
- **Nysor (NP):** `GET /api/nysor/lobby/*`, `POST /api/nysor/lobby/submissions/:id/review`.
- **Ecosystem (PR):** `/api/challenges/*`, `/api/guilds/*`, `/api/collaboration/*`, `/api/ecosystem/*`, `/api/admin/ecosystem/*`.
- **Commercial / Freelance (Real money):** `src/lib/ecoMarketplace.ts`, `workers/src/v4Marketplace.ts` (payment processing remains unconfigured).

### Frontend Components
- `src/pages/CreditsPage.tsx` (`/credits`) — DWC ledger, claim contributions, spend catalog.
- `src/pages/GamingPage.tsx` (`/gaming`) — GP balance, levels, mission rewards, leaderboards.
- `src/components/gaming/NysorLobbyPanel.tsx` (`/nysor`) — NP balance, ranks, specializations, quest rewards.
- `src/pages/EcosystemPage.tsx` (`/ecosystem`) — Separation summary card.
- `src/pages/ChallengesPage.tsx` (`/challenges`) — Challenge PR rewards & informational external bounty notes.
- `src/pages/DashboardPage.tsx`, `src/components/layout/SiteFooter.tsx`, `src/pages/AdminPage.tsx`.

---

## 5. Risks & Findings

| ID | Severity | Finding | Remediation in Unified Economy |
|---|---|---|---|
| **ECO-01** | **High** | **Concurrent spend race condition (TOCTOU)** in `workers/src/v6.ts:533–559`: reads balance in JS, validates `available + delta >= 0`, then runs an unconditional `INSERT`. Two simultaneous spends can drive balance negative. | Enforce atomic SQL balance guard in `INSERT ... SELECT ... WHERE (COALESCE(SUM(amount), 0) + ?) >= 0` plus `draftwork_points_balances` `CHECK (available_balance >= 0)` inside the centralized `dpService`. |
| **ECO-02** | **High** | **Default random idempotency key on spend** (`spend:${user.id}:${item.id}:${crypto.randomUUID()}`): retries without a caller-provided key create duplicate debits. | Support caller-supplied idempotency keys, reject malformed keys, and generate deterministic keys on client submission attempts in `WalletPage`. |
| **ECO-03** | **Medium** | **Fragmented currency identity** across DWC, GP, and NP confuses users and splits spending/earning logic. | Unify spendable currency under **Draftwork Points (DP)** while preserving GP & NP solely as read-only historical/progression metrics. |
| **ECO-04** | **Medium** | **No weekly issuance cap or fraud-signal log** across automated earn paths (`credit_ledger_entries` only had a `250/day` cap; Gaming & Nysor had no velocity caps). | Centralize `daily_cap` (150 DP) and `weekly_cap` (600 DP) plus automated `dp_fraud_signals` logging in `dpService`. |
| **ECO-05** | **Medium** | **Reward policy hardcoded across multiple files** (`ecoCredits.ts`, `gaming_missions` DB rows, `nysor_quests` DB rows). | Add `dp_reward_policies` table + `DP_REWARD_POLICY` single source of truth with admin tuning within safe min/max bounds. |
| **ECO-06** | **Low** | **No user-facing unified wallet** showing DP balance, pending rewards, refunds/reversals, legacy snapshot, and commercial boundary together. | Build `WalletPage` (`/wallet` + backward-compatible `/credits` route) and `AdminEconomyPanel`. |
| **ECO-07** | **Info** | **Scheduled/background workers:** None exist for currency issuance (no Cron Triggers mutating balances). | Verified none present; keep issuance strictly event-driven and reviewed. |
| **ECO-08** | **Info** | **Reputation isolation:** `reputation_ledger` is already immutable and separate from DWC/GP/NP. | Maintain strict table, service, and API separation; zero DP → PR conversion paths. |

---

## 6. Recommended Change Plan
1. Add strictly additive migration `0022_unified_draftwork_economy.sql` introducing `draftwork_points_ledger`, `draftwork_points_balances`, `dp_reward_policies`, `dp_spend_catalog`, `dp_pending_rewards`, `dp_legacy_migration_batches`, `dp_legacy_migration_snapshots`, `dp_fraud_signals`, and `economy_audit_log`.
2. Preserve `credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`, and `reputation_ledger` unmodified as immutable records.
3. Route all new earning, spending, refunds, reversals, and adjustments through `workers/src/dpService.ts`.
4. Gate legacy balance conversion behind an explicit dry-run snapshot and admin approval phrase because production D1 balances are not accessible from this workspace.
5. Keep real-money monetization (`premium`, `sponsored_challenges`, `hiring_tools`, `guild_teams`, `marketplace_commissions`, `premium_customization`) completely decoupled from DP and PR.
