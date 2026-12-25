# Professional Reputation (PR)

Professional Reputation (PR) is Draftwork's independent, evidence-based credibility ledger (`reputation_ledger`). It measures demonstrated quality and reliability—never spending, popularity, or points balance.

## Independence Guarantees

- **Separate ledger:** Stored exclusively in `reputation_ledger`, never merged into `draftwork_points_ledger`.
- **No purchase path:** PR cannot be bought with DP or real money.
- **No conversion path:** PR cannot be converted into DP, INR, USD, or any other unit.
- **No commercial coupling:** Draftwork Commerce activity does not alter PR.
- **No passive farming:** Reputation changes require verified evidence (accepted challenge solutions, peer-verified collaboration, reliable delivery, reviewed achievements).

## Reversals & Auditing

- Reputational adjustments use compensating entries through the Ecosystem moderation workflow (`/api/admin/ecosystem/*`, surfaced under **Ecosystem & rep** in `/admin`).
- In `/admin` under **Economy & Commerce → Professional Reputation**, admins can inspect aggregate PR totals and recent `reputation_ledger` entries read-only alongside DP and Draftwork Commerce health without mixing the ledgers.
