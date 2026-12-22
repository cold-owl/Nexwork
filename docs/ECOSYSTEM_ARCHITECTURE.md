# Draftwork & Nysor — Ecosystem Architecture & Vision Blueprint

**Status:** Active architectural reference (guides future development; does not assert unbuilt features are deployed)  
**Repositories:**
- **Draftwork Ecosystem:** `cold-owl/Nexwork` (central brand config: `src/config/brand.ts`)
- **Nysor Engine:** `cold-owl/project-nysor` (independent modular computational & engineering engine)

---

## 1. Core Principle & Relationship

> **Draftwork is the ecosystem. Nysor is an independent computational engine.**
>
> - Draftwork **must work without Nysor**.
> - Nysor **must work without Draftwork**.
> - Neither depends on the other; their integration is deep when enabled, strictly optional, and replaceable with external alternatives.
> - **AI is optional supporting infrastructure** — never the identity of either product, never mandatory for ordinary workflows, and never an opaque judge of human character or reputation.

**Design philosophy:** Simple outside. Powerful inside. User-first. Modular. Connected. Open.

**Universal discoverability:** Everything should be easy to find, understand, and use without memorizing menus or fighting complexity. Draftwork uses a unified `Ctrl/⌘K` quick-jump palette (`CommandPalette.tsx` covering pages, projects, people, discussions, extensions, and quick actions), full-page search with extension results (`SearchPage.tsx`), quiet contextual cross-links inside workspaces (`DashboardPage.tsx`, `ProjectDetailPage.tsx`), and customizable Experience Profiles (`/ecosystem`) that prioritize preferred tools without hiding anything.

---

## 2. Current Implementation Reality vs. Production Boundary

Do not treat Express local fallback success as proof of Cloudflare Worker production readiness. Verify runtime and migration state independently.

| Layer / Capability | Local Express Fallback | Production Worker (`draftwork-api`) | Production D1 State |
|---|---|---|---|
| Core auth, users, projects, tasks, milestones, discussions, contributions, notifications, community | Live (`server/store.ts`) | Live (`workers/src/index.ts`) | Baseline `0001–0004` |
| Phase 2–6 collaboration, docs, invites, task dependencies, webhooks, security alerts | Live (`server/phase26Store.ts`) | Code present (`workers/src/phase26.ts`) | Requires migrations `0005–0007` |
| V3 mentorship, organizations, opportunities, AI abstraction, admin | Live (`server/v3Store.ts`) | Code present (`workers/src/v3.ts`) | Requires migrations `0008–0010` |
| V4 portfolios, case studies, experience, education, awards, services, orders, hiring pipeline, reputation | Live (`server/v4Store.ts`) | Migration-gated `501` (`workers/src/v4.ts`) | Requires migration `0011_v4_professional_marketplace.sql` |
| V5 Draftwork Network (people matching, connections, DMs, Spaces, events, safety reports) | Live (`server/networkStore.ts`) | Migration-gated `501` (`workers/src/network.ts`) | Requires migration `0012_v5_draftwork_network.sql` |
| GitHub OAuth callback, email delivery, Turnstile, R2 storage | Explicit `501` / unconfigured | Explicit `501` / unconfigured | Awaiting external secrets |
| Marketplace payment processing & payouts | Explicit `unconfigured` (`/api/payments/status`) | Explicit `unconfigured` | No payment provider selected/approved |
| Extensions & creators registry (manifests, permissions, installs, qualification, ratings) | Live (`server/v6Store.ts`, `/extensions`) | Migration-gated `501` (`workers/src/v6.ts`; `/meta` live) | Requires migration `0013_v6_extensions_credits.sql` |
| Draftwork Credits append-only ledger (integer math, claims, caps, verify) | Live (`server/v6Store.ts`, `/credits`) | Migration-gated `501` (`workers/src/v6.ts`; `/policy` live) | Requires migration `0013_v6_extensions_credits.sql` |
| Evidence-backed Achievements & meaningful progression (`src/lib/ecoAchievements.ts`) | Live (`/achievements`, evaluated from real API records) | Evaluates live records (gracefully skips migration-gated sources) | Pure derived evaluator — no extra table required |
| Draftwork Cloud control-plane adapter (`src/lib/ecoCloud.ts`) | Metadata & guardrails only (`501` on provision) | Metadata live (`/api/cloud/providers`); `501` on provision | External compute plane required (Coder / Guacamole) |
| Nysor engine bridge | Optional adapter contract (`src/lib/ecosystem.ts`) + `nysor_block_pack` extension type | Not implemented | Independent runtime (`cold-owl/project-nysor` not present in this workspace) |

**Hard production boundary:** Never apply D1 migrations, modify production records, reseed production D1, or activate real-money transfers without explicit approval and verification.

---

## 3. Conceptual Architecture Layers

These are responsibility boundaries — not a mandate to split into premature microservices.

### 3.1 Draftwork Core
Owns the shared foundation that stays useful even when all optional modules are disabled:
- Identity, authentication, sessions, and server-side RBAC authorization
- Developer profiles & privacy preferences
- Projects, tasks, milestones, discussions, teams, join requests, and contribution reviews
- Organizations & team permissions
- Notifications & moderation/safety reports
- Evidence-backed contribution and achievement verification tiers
- Shared API contracts & audit logging

### 3.2 Capability Modules (`src/lib/ecosystem.ts`)
Self-contained capabilities with explicit declarations (`id`, `layer`, `availability`, `isCore`, `requiredPermissions`, `route`):
- `projects` (core) — idea-to-maintained-project workspaces
- `network` — people discovery, connections, DMs, Spaces, events
- `mentorship` — learning plans, mentor matching, shared resources
- `organizations` — teams, linked projects, announcements, roles
- `opportunities` — transparent roles, opt-in talent discovery, applications
- `portfolios` — evidence-backed case studies, experience, education, awards, JSON export
- `services` — scoped freelance inquiries, deliverables, orders, reviews (payments decoupled)
- `extensions` — discoverable modular tools & workflows (planned)
- `credits` — non-cash contribution economy ledger (planned)
- `cloud` — Linux-first remote dev environments & compute adapter (planned)
- `ai_assistant` — optional provider-independent assistance (`manual` / `assisted` / `authorized_automation`)
- `nysor_engine` — optional bridge to standalone Nysor computational engine

### 3.3 Declarative Experience Profiles
Experience Profiles let users shape the calm open-world interface without locking anyone into permanent categories:
- `builder` (default) — focuses on projects, tasks, milestones, and portfolios
- `explorer` — focuses on discovering projects, people, opportunities, and services
- `learner` — focuses on mentorship, learning plans, beginner-welcome projects, and knowledge
- `organizer` — focuses on organizations, teams, opportunities, and community Spaces
- `minimal` — strips optional modules to pure core building workflows

**Safety invariants:**
- Core modules (`identity`, `projects`, `notifications`) can never be disabled by a profile.
- Profiles are purely **declarative UI & workflow preferences** (`localStorage` today; optional `user_ui_preferences` table later).
- A profile **never** grants privileged scopes, bypasses server RBAC, or executes arbitrary code.

---

## 4. Strict Trust, Qualification & Rating Separation

Draftwork rejects arbitrary universal rankings and AI-assigned personal scores. Five distinct concepts must remain separate in schema, API, and UI:

| Concept | Definition | Source of Truth | Purchasable? |
|---|---|---|---|
| **Qualification** | Meets explicit objective criteria (docs, security, compatibility, license, maintenance, provenance) | Structured checks / reviewer sign-off | No |
| **Community Rating** | Multi-dimensional feedback on lived experience | **Real people** with meaningful interaction (never AI) | No |
| **Reputation** | Accumulated, category-separated evidence and trust (`src/lib/ecoProviders.ts`) | Verified contributions, approved reviews, outcomes | No |
| **Achievement** | Specific meaningful milestone or external verified artifact | Project completion, provider API, moderator review | No |
| **Skill Evidence** | Demonstrated capability tied to shipped work | Linked PRs, approved tasks, case studies | No |

### 4.1 Community Rating Rubrics (Human-Only)
Defined in `ENTITY_RATING_RUBRICS` (`src/lib/ecosystem.ts`):
- **Developer:** Technical quality, Reliability, Sincerity, Dedication, Seriousness, Collaboration, Project success
- **Lead Developer:** Leadership, Decision-making, Accountability, Team management, Project outcomes
- **Application:** Quality, Usefulness, Usability, Stability
- **Project:** Execution, Completion, Impact, Achievement of goals
- **Extension:** Quality, Maintenance, Compatibility, Security
- **Organization:** Professionalism, Transparency, Reliability, Treatment of contributors
- **Service Provider:** Quality, Uptime, Support, Transparency

Safeguards required before shipping write endpoints: verified interaction prerequisite, anti-brigading rate limits, response/rebuttal mechanism, dispute resolution, and forgiveness/decay so a single failed project never permanently brands a sincere contributor.

### 4.2 Extension Qualification Ladder & Security
Statuses remain strictly distinct:
1. `submitted` — uploaded manifest awaiting automated checks (not publicly listed)
2. `listed` — meets baseline safety/format checks; clearly marked **unverified / experimental**
3. `verified` — passed compatibility, documentation, licensing, provenance, and security review
4. `featured` — curated editorial selection from verified extensions

**Trust boundaries:** UI-only extensions must run isolated from privileged APIs/tokens. Server-side or infrastructure extensions require explicit capability manifests, signed provenance, pinned versions, and separate execution sandboxes. Never execute arbitrary uploaded code inside Draftwork Core or Worker isolates.

---

## 5. Dual Economic Architecture (Credits vs. Money)

Two connected economic loops sharing identity, strictly separated in accounting:

| Ledger | Purpose | Constraints |
|---|---|---|
| **Draftwork Credits** (Contribution Economy) | Internal platform value earned through verified contributions, maintenance, mentoring, challenges, and resources; spent on compute, environments, extensions, and API usage | Non-cash, anti-farming provenance, idempotent ledger entries, expiration/refund policies, never modifiable via frontend state |
| **Commercial Revenue & Payouts** (Creator Economy) | Real-money payments for legitimate services, tools, and compute plans | Requires approved external payment provider, legal majority/eligibility (`checkMarketplaceEligibility`), KYC/payout compliance, zero card storage in D1 |

**Invariants:**
- Credits can **never** purchase developer reputation, qualification status, or verified badges.
- Real-money payments remain disabled (`configured: false`) until an authorized provider is selected, approved, and configured.

---

## 6. Draftwork Cloud Architecture Plan

To remove hardware barriers without overloading Cloudflare's edge runtime:
- **Control Plane (NOT compute):** Cloudflare Workers + D1 store metadata, quotas, workspace state, provider bindings, and audit logs.
- **Compute & Workspace Plane (external providers):**
  - **First target:** Browser-based **Linux development environments** (e.g. Coder) and **Linux desktops** (e.g. Apache Guacamole).
  - **Later targets:** CPU/GPU compute adapters and properly licensed Windows workstations.
- **Required cost & safety controls before launch:**
  - Per-workspace spending limits & automatic idle shutdown
  - Separate metered pricing for CPU/RAM, GPU, persistent storage, and network egress
  - No "unlimited" compute plans; no surprise negative balances
  - Strong tenant isolation and explicit session expiration

---

## 7. Nysor Independent Engine Boundary (`cold-owl/project-nysor`)

The existing C++ prototype in `cold-owl/project-nysor` provides composable block graphs, external block definitions, dependency validation, IR compilation, Taskflow parallel execution, local package identity validation, named I/O ports, heterogeneous conversion blocks (**Dissolvers**), and an optional visual graph editor.

**Evolution strategy:**
- Keep Nysor standalone with its own runtime, modules, and execution API.
- Generalize from game-engine roots into modular computational & engineering workflows without overstating current maturity.
- Hardware-aware adaptation uses **explicit developer-defined constraints** (CPU/RAM/GPU/OS budgets and acceptable quality tradeoffs) — never claimed as magic automatic compatibility.
- Draftwork integrates Nysor through an optional adapter interface (`NysorEngineAdapter` in `src/lib/ecosystem.ts`):
  - Discover Nysor-compatible packages/modules
  - Connect projects to optional execution graphs
  - Route authorized Draftwork Cloud compute jobs when configured
  - Report execution status and artifacts honestly (`unconfigured` when no Nysor runtime is bound)

---

## 8. AI Interaction Governance

Three explicit user-controlled levels (`AI_INTERACTION_MODES`):
1. **Manual** — zero AI calls; full platform navigation and workflows remain complete.
2. **Assisted** — user-initiated explanations, summaries, discovery help, and drafts requiring human review.
3. **Explicitly Authorized Automation** — narrowly scoped, revocable actions explicitly approved by the user with audit logging.

AI must **never** silently install software, spend credits, expose private records, change permissions, publish content, or assign human reputation/ratings.

---

## 9. Recommended Incremental Rollout Sequence

1. **Stabilize & verify deployed core:** Run real browser QA across mobile/tablet/desktop light & dark themes on Dashboard, Workspace Focus Mode, Portfolio, and Services.
2. **Close existing V4/V5 production parity (requires approval):** Review and test `0005–0012` migrations on staging D1 before approving production rollout.
3. **Complete V4 applicant & hiring workflows:** Add applicant "My applications" inbox, order post-completion review form, seller eligibility declaration UI, and hiring pipeline frontend.
4. **Declarative Extension Registry (implemented locally):** Migration `0013_v6_extensions_credits.sql`, Express routes (`server/v6Store.ts`), Worker parity (`workers/src/v6.ts`), and `/extensions` UI are live locally with strict manifest validation, trust boundaries, creator draft submission, moderator/admin verification ladder, pinned installs, and human-only ratings.
5. **Append-only Draftwork Credits ledger (implemented locally):** Included in migration `0013` with SQLite `BEFORE UPDATE`/`BEFORE DELETE` immutability triggers, integer-only derived balances, idempotency enforcement, daily earn cap, verified-contribution claim flow, and `/credits` UI. Production rollout awaits migration approval.
6. **Pilot Draftwork Cloud (Linux dev containers only):** Provider-independent control-plane contracts (`src/lib/ecoCloud.ts`) and `/api/cloud/providers` status endpoint are ready; integrate Coder or Apache Guacamole behind hard idle timeouts and budget caps once an external compute plane is authorized.
7. **Pilot optional Nysor bridge:** Connect a standalone `cold-owl/project-nysor` worker instance to the optional `NysorEngineAdapter` contract without coupling Draftwork Core (note: the separate `project-nysor` repository must be checked out independently to evolve its C++ runtime).
8. **Draftwork Gaming Hub (implemented locally):** First-class `/gaming` tab and additive migration `0014_v7_draftwork_gaming.sql` (strictly append-only `gaming_points_ledger` with immutability triggers, Express `server/v7GamingStore.ts`, Worker parity `workers/src/v7Gaming.ts`). Provides engineering, collaborative team, community, seasonal, and independent `cold-owl/project-nysor` contribution missions with moderator-only review and contextual leaderboards. Gaming Points are strictly separated from Draftwork Credits, real money, and Professional Reputation. Production rollout awaits migration approval.
9. **Nysor Ranked Contributor Lobby & Quest Hierarchy (implemented locally):** Accessible via `/gaming?tab=lobby` and `/nysor`, backed by additive migration `0015_v8_nysor_lobby.sql` (append-only `nysor_progression_ledger` with immutability triggers), Express `server/v8NysorLobbyStore.ts`, and Worker parity `workers/src/v8NysorLobby.ts`. Defines 7 ranks (Recruit → Steward; Principal/Steward require maintainer appointment), 6 isolated specialization tracks, parent/child quest decomposition, domain-scoped independent reviews, and transparent rank-based discussion rooms (non-sensitive rooms stay readable to all). Production rollout awaits migration approval.
10. **Nysor Engineering Sync & Honest GitHub Evidence Verification (implemented locally):** Additive migration `0016_v9_nysor_engineering_sync.sql` plus SSRF-safe `server/githubEvidence.ts` (strictly allow-listing `api.github.com`). Grounds quests directly in `cold-owl/project-nysor` **HEAD `cf4309cb`** (pushed `2026-08-28`, open issues `#22–#28`, `include/nysor/runtime.hpp`, `include/nysor/conversion.hpp`, `include/nysor/package.hpp`, CMake test targets `nysor_core_test`, `nysor_graph_composition_test`, `nysor_09_dissolver_resolution_test`, `nysor_package_test`). Adds quest claims/participation, parent-objective progress rollups & closure guard (`409` while child quests remain unaccepted), revision resubmissions, linked discussion replies & post kinds (`help_request`, `rfc`, `experiment`, `mentorship`), and an append-only lobby audit trail (`nysor_lobby_audit_events`).

---

## 10. Durable Engineering Record & Remaining Gaps (Audited 2026-12-22)

### Verified Live vs. Migration-Gated vs. Blocked

| Ecosystem Area | Status | Notes / Blockers |
|---|---|---|
| Core identity, auth, projects, tasks, milestones, discussions, contributions, notifications, community | **Live (local + Worker)** | Baseline D1 migrations `0001–0004` |
| Phase 2–6 collaboration, docs, invites, task dependencies, webhooks, security alerts | **Live locally / Migration-gated** | Worker code ready; awaits staging & approval for `0005–0007` |
| V3 mentorship, organizations, opportunities (incl. applicant inbox & withdrawal), AI abstraction, admin | **Live locally / Migration-gated** | Worker enforces `401` before `501` (`0008–0010`); `/opportunities` now includes **My applications** inbox and withdrawal |
| V4 portfolios, case studies, services, eligibility declaration, orders, hiring pipeline | **Live locally / Migration-gated** | `/services` now includes seller eligibility declaration UI and fixed `unavailable` availability option; Worker awaits `0011`; payments explicitly `unconfigured` |
| V5 Draftwork Network (matching, connections, DMs, Spaces, events) | **Live locally / Migration-gated** | Worker returns `501 migration_pending` until `0012` |
| V6 Extensions Registry & append-only Credits Ledger | **Real D1 SQL parity ready / Production migration pending** | `workers/src/v6.ts` executes full parameterized D1 SQL once `0013` is applied (tested via `workers/src/d1-parity.test.ts`); returns `401`/`403` then `501` on baseline `0001–0004` |
| Achievements & meaningful progression | **Live derived evaluator** | Evaluates real API records gracefully across available modules |
| Draftwork Gaming Hub (`/gaming`) | **Real D1 SQL parity ready / Production migration pending** | `workers/src/v7Gaming.ts` executes full parameterized D1 SQL once `0014` is applied (anti-self-review, mod-only GP minting, leaderboards); returns `501` on unmigrated baseline |
| Nysor Ranked Contributor Lobby & Engineering Sync (`/gaming?tab=lobby`, `/nysor`) | **Real D1 SQL parity ready / Production migration pending** | `workers/src/v8NysorLobby.ts` executes full parameterized D1 SQL once `0015–0016` are applied (claims, rollups, `409` closure guard, domain-scoped reviews, replies, audit trail); returns `501` on unmigrated baseline |
| Draftwork Cloud (`/cloud` control-plane console) | **Control-plane UI live / Compute unconfigured** | Live `/api/cloud/providers` status and server-validated cost guardrails (`501 provider_unconfigured` on provision); external compute plane (Coder / Guacamole) not connected yet |
| Ecosystem & Modularity Hub (`/ecosystem`) | **Live (local + Worker)** | Displays all 5 separated progression/credit/trust systems + commercial revenue, Experience Profiles, 7 human-only rating rubrics, `/cloud`, and Nysor engine boundary |
| Migration rehearsal (`npm run db:rehearse`) | **Verified (in-memory SQLite)** | Rehearses full chain `0001–0016` with strict additivity checks, FK integrity check, and live `UPDATE`/`DELETE` immutability trigger probes; never touches production D1 |
| AI Assistant | **Optional / Unconfigured** | Never mandatory; requires server-side provider secret |
| GitHub OAuth write/webhook sync, Email (Resend), Turnstile, R2 | **Explicitly unconfigured** | Requires external secrets (`GITHUB_CLIENT_ID`/`SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `R2_BUCKET`). Public read-only GitHub API evidence verifier works without secrets |
| Visual browser QA | **Blocked in container** | No Chromium/Playwright binary installed locally; run real browser QA before public release |

### Scope Boundary Note
- **Draftwork development** owns the ecosystem, collaboration tools, contributor lobby, marketplace discovery, credits ledger, and Cloud control plane inside `cold-owl/Nexwork`.
- **Nysor engine development** remains completely separate inside `cold-owl/project-nysor` (never modified by Draftwork work; integrated strictly via optional adapters and read-only public GitHub snapshots).

### Recommended Next Priorities (Exact Remaining Blockers)
1. **Remote staging D1 rollout & approval (`0005–0016`):** Rehearsal script (`npm run db:rehearse`) and real-SQLite Worker parity tests pass locally; apply additive migrations to a remote Cloudflare staging D1 database and approve production rollout separately.
2. **Real browser QA pass:** Run responsive light/dark QA across `/cloud`, `/services`, `/opportunities`, `/gaming`, `/nysor`, `/extensions`, `/credits`, `/achievements`, and `/ecosystem` (blocked in this container because no Chromium binary is installed).
3. **External secrets & integrations:** Configure `GITHUB_CLIENT_ID`/`SECRET`, optional read-only `GITHUB_TOKEN`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `R2_BUCKET`, and optional AI provider secrets via `wrangler secret put` when approved.
4. **In-repo Nysor C++ PRs (separate repository owner):** Handled independently inside `cold-owl/project-nysor`.
5. **External payment & compute approvals (deferred):** Keep marketplace payouts and Draftwork Cloud compute provisioning disabled until legal eligibility, provider selection, and budget guardrails are formally approved.
