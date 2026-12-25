# Draftwork Economy Architecture

Draftwork operates exactly **three independent economic pillars**, with all legacy currencies (GP, NP, DWC) and conversion infrastructure retired via forward-only migration `0023_remove_legacy_currencies.sql`:

1. **Draftwork Points (DP)** — the sole spendable in-platform points currency.
2. **Professional Reputation (PR)** — an independent, evidence-based credibility ledger.
3. **Draftwork Commerce** — the real-money business layer using explicit ISO currency codes (`INR`, `USD`).

Non-currency progression systems (**Gaming XP / levels / leaderboards** and **Nysor Rank XP / specializations / ranks**) stay intact and derive strictly from verified accepted submissions rather than maintaining separate spendable currency ledgers.

## Pillar Isolation Rules

| Capability | DP | PR | Draftwork Commerce | Gaming / Nysor XP |
|---|---|---|---|---|
| Spendable in platform catalog | Yes | No | Separate real-money flows | No |
| Cash equivalent / cash-out | No | No | Yes (explicit ISO currency) | No |
| User-to-user transfers | No | No | Outside DP | No |
| Direct purchase with money | No | No | N/A | No |
| Convertible to/from another pillar | Never | Never | Never | Never |
| Determines hiring priority or authority | Never | Evidence signal only | Never | Never |

## Core Implementation Modules

- **Domain contracts & pure policy engine:** `src/lib/unifiedEconomy.ts`
- **DP, PR snapshot & Draftwork Commerce service layer:** `workers/src/dpService.ts`
- **Worker API routes:** `workers/src/economy.ts` (mounted via `workers/src/index.ts`)
- **Derived Gaming XP progression + DP award hook:** `workers/src/v7Gaming.ts`
- **Derived Nysor Rank XP progression + DP award hook:** `workers/src/v8NysorLobby.ts`
- **User Wallet UI:** `src/pages/WalletPage.tsx` (Balance & History, Spend Catalog, Earning Policy, Draftwork Commerce)
- **Admin Economy & Commerce Console:** `src/components/admin/AdminEconomyPanel.tsx` (3 tabs: Draftwork Points, Professional Reputation, Draftwork Commerce)
- **Reputation ledger & moderation reversals:** `workers/src/ecosystemHub.ts`

## Retired Systems

The following have been permanently removed from runtime code, APIs, UI, and schema (`0023_remove_legacy_currencies.sql`):

- `credit_ledger_entries` (legacy DWC ledger)
- `gaming_points_ledger` (legacy GP currency ledger)
- `nysor_progression_ledger` (legacy NP currency ledger)
- `dp_legacy_migration_batches` and `dp_legacy_migration_snapshots` (conversion audit tables)
- `src/lib/ecoCredits.ts`, `src/pages/CreditsPage.tsx`
- `/api/credits/*`, `/api/admin/economy/migration/preview`, `/api/admin/economy/migration/execute`
