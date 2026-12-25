# Monetization Model & Real-Money Boundary

## 1. Separation Principle

Real-money commercial revenue is strictly isolated from both Draftwork Points (DP) and Professional Reputation (PR):

- Paying money never mints DP directly.
- Paying money never raises PR, gaming level, Nysor rank, or challenge outcome.
- DP cannot be withdrawn, sold, transferred peer-to-peer, or converted into INR or any fiat currency.

## 2. Planned Commercial Revenue Streams

Defined canonically in `MONETIZATION_STREAMS` (`/src/lib/unifiedEconomy.ts`) and surfaced transparently on `/wallet` (`Commercial Plans` tab):

1. **Developer & Pro Memberships** — optional workspace tooling, enhanced storage/analytics, and workflow upgrades.
2. **Sponsored Challenges** — organizations fund real-world problem statements and verified challenge prizes via commercial agreements.
3. **Recruiter & Hiring Tools** — talent discovery filters, team pipelines, and verified hiring workflow tools (never boosts candidate PR scores).
4. **Guild & Team Subscriptions** — extended coordination, private channels, and organizational controls for active squads.
5. **Freelance Marketplace Commissions** — scoped service-order fees processed outside the DP ledger.
6. **Premium Customization** — optional non-competitive visual assets separate from DP-redeemable cosmetics.

## 3. Current Payment Provider Status

- **Status:** Unconfigured (`payment_provider_not_configured`).
- No live checkout sessions, cards, UPI flows, bank payouts, or escrow balances are active.
- Users and admins see honest status disclosures wherever commercial billing or cloud compute reservations appear.

## 4. Requirements Before Enabling Live Billing

- Select and provision an approved payment processor (e.g., Stripe or Razorpay) with server-side webhook signature verification.
- Store all secrets strictly in Worker environment secrets (never in code or client env vars).
- Maintain separate invoicing/accounting tables for real-money transactions with tax compliance review.
- Conduct legal review of Terms of Service confirming DP has no cash value or refund obligation in fiat.
