# Draftwork Commerce

Draftwork Commerce is the platform's real-money business and transaction layer. It replaces all prior "Commercial Economy", "Commercial Plans", and "Monetization" naming across code, APIs, and UI.

## Currency & Payment Status

Defined in `DRAFTWORK_COMMERCE_CONFIG` (`src/lib/unifiedEconomy.ts`):

- **Brand name:** `Draftwork Commerce`
- **Default ISO currency:** `INR`
- **Supported ISO currencies:** `INR`, `USD` (formatted via `formatMoney`)
- **Payment provider configured:** `false` (no live gateway or API credentials configured in this environment)
- **Escrow enabled:** `false` (Draftwork does not hold funds or claim escrow/custody)
- **Custody enabled:** `false`

## Revenue Streams (`DRAFTWORK_COMMERCE_STREAMS`)

Seven isolated commercial streams represent planned or active real-money offerings: subscriptions, sponsorships, hiring/recruiting tools, featured listings, marketplace commissions, enterprise/team packages, and verified service agreements. None of them mint DP, sell PR, or buy rank/victory outcomes.

## Isolation from DP & PR

- Real-money commerce amounts always carry explicit ISO currency codes (`INR` or `USD`).
- DP cannot be redeemed for cash or converted into INR/USD.
- Draftwork Commerce activity never increases Professional Reputation (PR), Gaming XP, or Nysor Rank XP.
- Admin visibility lives in **Admin → Economy & Commerce → Draftwork Commerce**, returning provider state, escrow/custody flags, supported currencies, listing/order counts, and revenue stream metadata via `GET /api/admin/economy/overview`.
