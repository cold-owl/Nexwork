# Draftwork & Nysor — Ecosystem Architecture

**Status:** Architectural reference. This document distinguishes code in the repository from features verified in a deployed runtime.  
**Draftwork repository:** `cold-owl/Nexwork`  
**Nysor engine:** independent repository, `cold-owl/project-nysor`

## 1. Product boundary

Draftwork is the collaborative developer ecosystem. Nysor is an independent computational/engineering engine. Draftwork must remain useful without Nysor; Nysor must remain usable without Draftwork. Integration is optional and must not create a hard runtime dependency.

AI is optional supporting infrastructure. It must not silently publish, spend, expose private data, change permissions, or assign reputation/ratings.

## 2. Architecture and deployment evidence

- **Frontend:** React 19, Vite 8, Tailwind CSS v4, TypeScript.
- **Production API implementation:** Cloudflare Worker in `workers/src/index.ts`.
- **Database:** Cloudflare D1 through the `DB` binding.
- **Preview/local fallback:** Express in `server.ts` and the supporting `server/` stores.
- **Schema history:** forward-only migrations `0001`–`0034` in `database/migrations/`.

Local in-memory SQLite rehearsal (`npm run db:rehearse`) verifies the full 33-migration chain (**192 tables, 228 indexes, 35 triggers, 0 foreign-key issues**), including row preservation through the `0030_academy_session_lifecycle.sql` table rebuild. Local or CI rehearsal does **not** establish production D1 state.

Express preview implements `71` preview-adapter routes covering community/automation tables and economy/ecosystem flows; on the Worker, `9` legacy v3 community/automation routes explicitly return `501 pendingV3Migration`, `/api/github/callback` returns `deprecated-501`, and `/api/realtime/*` is capability-gated behind `REALTIME_ENABLED` + `REALTIME_DO` + `0031`.

**Production status is a separate question.** Do not infer remote D1 migration state, deployed Worker code, enabled routes, provider configuration, or production data from the presence of source files or passing CI. Establish those facts through read-only remote inspection and provider/runtime verification.

## 3. Product capability map

The codebase contains modules covering:

- Core identity, profiles, projects, tasks, milestones, teams, contributions, notifications and moderation.
- Collaboration/knowledge features, mentorship, organizations and opportunities.
- Professional portfolios, services and hiring workflows.
- Draftwork Network: people discovery, connections, messaging, Spaces and events.
- Extensions and creator/qualification workflows.
- Gaming missions/submissions and progression.
- Nysor quests, contributor progression and discussion/lobby features.
- GitHub account linking, repository/project links, synchronization and webhook-related flows.
- Draftwork economy and ecosystem capabilities.

This is a repository-level capability map, not a claim that every module is enabled in production. Each capability may have its own migration, configuration, external-provider, or rollout gate. Check the route handler, schema requirements, tests, bindings and deployed state before calling a capability production-live.

## 4. Trust, evidence and reputation

Keep these concepts distinct:

| Concept | Meaning | Authority |
|---|---|---|
| Qualification | Meets explicit technical, security, compatibility, licensing and provenance criteria | Automated checks plus human review where required |
| Community rating | Feedback from people with meaningful interaction | Humans, never AI-generated ratings |
| Professional Reputation (PR) | Evidence-backed professional credibility | Verified records and governed review events |
| Achievement | A specific verified milestone or artifact | Verified project/provider/moderator evidence |
| Skill evidence | Demonstrated capability tied to shipped work | Linked and reviewed artifacts |

No purchased payment, DP balance, AI output, or arbitrary universal score may grant professional reputation, qualification, or verified status. Preserve dispute, audit, and human review safeguards.

## 5. Three isolated economic pillars

Draftwork has exactly three economic pillars:

1. **Draftwork Points (DP):** the only spendable in-platform points currency.
2. **Professional Reputation (PR):** a non-spendable, non-purchasable, non-transferable professional credibility ledger.
3. **Draftwork Commerce:** separate real-money commercial transactions using explicit ISO currency codes such as INR and USD.

Gaming XP/levels/leaderboards and Nysor Rank XP/ranks/specializations are progression systems, not spendable currencies.

Hard invariants:

- DP has no cash redemption, cash-out, or user-to-user transfer.
- DP never converts to PR or money; PR never converts to DP or money.
- Money never purchases PR and a commercial payment does not silently issue DP.
- Gaming and Nysor progression never become a shadow currency.
- Legacy GP, NP and DWC currency ledgers and conversion infrastructure are retired by the intended post-migration schema.
- Payment provider, payout and escrow/custody operations remain disabled until separately selected, configured, reviewed, tested and explicitly approved.

The schema history matters: migration 0022 is additive and initially preserves legacy tables; migration 0023 destructively drops the legacy conversion/currency tables; migrations 0024 and 0025 add hardening and atomic reward-outbox guarantees; migrations 0026–0028 add persistent Academy storage, AI-authored plans, and integrity/quota protections; migration 0029 adds distributed rate-limit buckets; migration 0030 performs a row-preserving rebuild of `academy_lesson_sessions` for replay-safe heartbeats and verified video metadata; migration 0031 adds short-lived SHA-256-hashed WebSocket tickets; migration 0032 adds exact distributed sliding-window rate-limit events; migration 0033 adds account-scoped personalization storage; migration 0034 adds an optional private learner-profile snapshot to generated Academy plan versions. Do not claim migration 0034 exists in production without verifying the remote migration ledger.

See `docs/economy/ECONOMY_ARCHITECTURE.md` and `docs/economy/MIGRATION_RUNBOOK.md`.

## 6. External services and capability gates

Cloudflare Workers + D1 are the configured application runtime in the repository. Do not assume R2, KV, Durable Objects, email delivery, Turnstile, GitHub webhook delivery, external compute, payment processing, payouts or escrow are active. Verify each binding, secret, provider-side configuration and smoke test independently.

The Nysor integration remains an optional adapter boundary. Keep the engine standalone; do not describe the bridge as operational until a real Nysor runtime is connected and an end-to-end execution is verified.

## 7. User control and safety

- Experience profiles and preferences are presentation/workflow choices, not authorization grants.
- Server-side RBAC remains authoritative.
- Extensions require explicit manifests, least privilege, provenance and appropriate isolation; never execute arbitrary uploaded code inside the core Worker.
- AI actions that affect accounts, permissions, money, reputation or publication require explicit user authorization and auditability.
- Production D1 migrations, seeds, record changes, payment activation and deployments require separate explicit approval.

## 8. Incremental delivery principles

1. Verify the currently deployed Worker and remote D1 state independently.
2. Rehearse migrations on disposable SQLite and staging D1.
3. Back up production to durable external storage and rehearse restore before destructive changes.
4. Promote only after explicit approval and post-change verification.
5. Keep provider integrations disabled until their configuration, security, compliance and operational support are ready.
6. Report implementation, tested behavior, configured service, and production deployment as four separate facts.
