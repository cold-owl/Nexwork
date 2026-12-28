# Draftwork

Draftwork is a project-centred collaborative developer ecosystem for taking work from idea to team to verified contribution history:

`IDEA → PROJECT → COLLABORATORS → TEAM → DEVELOPMENT → CONTRIBUTIONS → VERIFIED EXPERIENCE`

## Current architecture

- **Frontend:** React 19, Vite 8, Tailwind CSS v4, TypeScript, React Router (`src/`).
- **Production API runtime:** Cloudflare Workers (`workers/src/index.ts`), Worker name `draftwork-api`.
- **Database:** Cloudflare D1, database `draftwork-db`, binding `DB`, configured ID `9cc4c558-81e7-4e24-bd7c-67262d55850f`.
- **Preview/local fallback:** Express (`server.ts`, `server/store.ts` and supporting stores), normally on port 3000.
- **Realtime:** Gated behind `REALTIME_ENABLED = "false"` by default in `wrangler.toml`. Preview uses an in-process Express WebSocket hub (`preview-memory`); production uses a commented/gated Cloudflare Durable Object (`NocturneRealtimeHubDO`) paired with short-lived, single-use, SHA-256-hashed WebSocket tickets (`0031_realtime_tickets.sql`).
- **Migrations:** Forward-only SQL sequence `database/migrations/0001` through `0031` (31 migrations). Recent additions: `0026` (Academy storage), `0027` (AI-authored plans & private answer keys), `0028` (Academy integrity & quotas), `0029` (distributed rate limits), `0030` (Academy study-session lifecycle via row-preserving SQLite table rebuild), and `0031` (realtime WebSocket tickets). Local rehearsal verifies the full 31-migration chain (**190 tables, 225 indexes, 35 triggers, 0 FK issues**, row preservation across `0030`). A separate read-only inspection of production D1 is still required before promotion; local rehearsal or CI does not prove that production has applied the migrations.
- **Endpoint parity (`src/lib/apiEndpointRegistry.ts`):** 230 registered routes. Express serves `126` parity routes, `71` preview-adapters, `26` capability-gated, `4` worker-only, and `3` missing. Worker serves `180` parity routes, `35` capability-gated, `9` `not-implemented-501` (`pendingV3Migration` community/automation routes), `1` `deprecated-501` (`/api/github/callback`; canonical path is `/api/github/oauth/callback`), `1` worker-only, and `4` missing.
- **Provisioning:** `scripts/d1-provision.mjs` (synced through `0031`) and the manual-only `.github/workflows/d1-provision-once.yml` provide read-only checks and separately approved write gates.

## Product areas

The repository includes core project collaboration, community and mentorship, organizations and opportunities, professional profiles and services, the Draftwork Network, extensions, Gaming, Nysor progression/lobby features, GitHub integrations, and the unified economy. Treat feature availability as runtime- and database-dependent: code being present does not prove a production route is enabled or its schema has been applied.

## Economy invariants

Draftwork has three strictly isolated economic pillars:

- **DP (Draftwork Points):** the only spendable in-platform points currency. It is not cash, cannot be redeemed, transferred, or converted.
- **PR (Professional Reputation):** non-spendable, non-purchasable, non-transferable evidence-based credibility. It never converts to DP or money.
- **Draftwork Commerce:** separate real-money transactions denominated explicitly in supported ISO currencies such as INR and USD. A payment does not silently issue DP or PR.

Gaming XP/levels/leaderboards and Nysor Rank XP/ranks/specializations remain progression systems, not spendable currencies. Legacy GP, NP, DWC and their conversion path are retired in the current schema design. Payment provider and escrow/custody operations remain disabled until separately selected, configured, tested, and approved.

## Production safety boundary

**Do not infer production D1 state from source code, local tests, or CI migration rehearsal.** The latest documented full migration rehearsal is local/in-memory SQLite only. Verify the remote `d1_migrations` ledger and schema read-only before any production change.

Never apply remote D1 migrations, run demo seeds against production, deploy Worker code, enable payment/payout/escrow operations, or change production records without explicit approval. Migration `0023_remove_legacy_currencies.sql` is destructive and has an additional independent approval phrase plus zero-row and zero-incoming-FK preconditions.

## Development and verification

Use the package scripts defined in `package.json`; the current CI workflow is the authoritative source for the automated check sequence. Common checks include:

```bash
bun install --frozen-lockfile
bun run db:rehearse
bun run test:all
bun run lint
bun run build
```

CI also performs the Worker bundle check and Playwright desktop/mobile end-to-end tests. A passing CI run validates the tested commit and its test environment; it does not deploy the application or migrate production D1.

## Documentation

- `docs/ECOSYSTEM_ARCHITECTURE.md` — product boundaries and implementation/production status.
- `docs/economy/ECONOMY_ARCHITECTURE.md` — DP, PR, Commerce and progression invariants.
- `docs/economy/MIGRATION_RUNBOOK.md` — migration 0022–0025 safety and promotion gates.
- `docs/CLOUDFLARE_SETUP.md` — Worker configuration, integrations and deployment boundary.
- `docs/D1_PROVISIONING_WORKFLOW.md` — manual-only remote D1 inspection and approval gates.
- `docs/OPERATIONS_AND_BACKUP.md` — backup, restore, operations and release checks.
- `docs/DATABASE_ARCHITECTURE.md` — historical schema reference; verify against migrations before using it as a current inventory.
- `docs/AUTOMATED_TESTING_AND_READINESS.md` — automated validation guidance.
