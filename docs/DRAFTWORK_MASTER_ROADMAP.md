# Draftwork 2.0 — Master Product Roadmap & Implementation Tracker

**Last updated:** 2026-12-19  
**Current phase:** Phase 0 completed · Phase 1 completed (pending external GitHub sync & browser pass)  
**Repository source of truth:** `cold-owl/Nexwork`  
**Brand config:** `src/config/brand.ts`


> **Current implementation snapshot — 2026-12-29**
>
> Use this snapshot and the executable source of truth before relying on historical status rows below. Several roadmap sections describe earlier phases and have not yet been reconciled with the current Worker handlers and migration chain.
>
> - **Schema:** repository migrations are contiguous from `0001` through `0033`. CI's in-memory SQLite rehearsal validates the 33-migration chain (192 tables, 228 indexes, 35 triggers, zero foreign-key violations). This does not prove the remote production D1 ledger is current.
> - **Network:** the Cloudflare Worker implementation is D1-backed in `workers/src/network.ts`; the previous “placeholder Worker / no D1 implementation” description is obsolete. `workers/src/v5-network-worker.test.ts` covers baseline migration gating and an end-to-end D1 flow across profiles, discovery, connections, blocks, direct messages, Spaces, events and reports. Production availability still depends on the deployed Worker and remote D1 migration 0012.
> - **Endpoint inventory:** `src/lib/apiEndpointRegistry.ts` is the route-status source of truth; `workers/src/index.ts` and the domain handlers are the runtime source of truth. A registered route or local test does not establish production deployment.
> - **GitHub OAuth:** the canonical callback is `/api/github/oauth/callback`; `/api/github/callback` is a deprecated compatibility endpoint. Live OAuth still requires provider configuration and runtime verification.
> - **Recent infrastructure:** migrations `0030`–`0033` add the Academy session lifecycle rebuild, realtime tickets, distributed sliding-window rate-limit events and account-scoped personalization. Their production state must be verified remotely.
> - **Release gates:** the desktop/mobile Playwright suite, strict Worker/Pages security configuration, remote D1 schema, bindings/secrets and backup/restore are separate verification requirements. Do not treat local CI or repository contents as production evidence.
>
> The historical tracker below is retained for traceability, not as a current machine-verified backlog. Reconcile each item against current routes, migrations, tests and deployed capability status before starting duplicate implementation.

---

## 1. Phase 0 — Application Architecture Audit

### Verified Runtime & Infrastructure
- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (Cloudflare Pages; configure `APP_PUBLIC_URL` per environment)
- **Production Backend:** Cloudflare Worker (`draftwork-api`; configure `DRAFTWORK_API_ORIGIN` & `ALLOWED_UPSTREAM_ORIGINS` on Pages Functions)
- **Database:** Cloudflare D1 (`draftwork-db`, binding `DB`, additive migrations in `database/migrations/`)
- **Local / Fallback Backend:** Express + Vite middleware (`server.ts`, compiled to `server.js` via `npm run build:server` for `npm start`)
- **Authentication Transport:** Cookie session (`SameSite=Lax` via same-origin Pages proxy, `SameSite=None; Partitioned` on direct cross-origin HTTPS); PBKDF2-SHA256 password hashing in Worker and `scrypt` in Express; hashed session tokens in D1; CSRF/Origin check + rate limiting.
- **Endpoint Inventory & Capabilities:** Machine-readable registry at `src/lib/apiEndpointRegistry.ts`, live status at `GET /api/capabilities`, details in `docs/API_ENDPOINT_REGISTRY.md`.

### Active Pages & Modules
- `/` — `LandingPage.tsx` (with `HeroNetworkScene.tsx`)
- `/discover` — `DiscoverPage.tsx` + `src/lib/filters.ts` + `src/components/projects/ProjectCard.tsx`
- `/search` — `SearchPage.tsx` (`GET /api/search`)
- `/projects/create` — `CreateProjectPage.tsx` (6-step wizard, draft saving to API)
- `/projects/:slug` — `ProjectDetailPage.tsx` + 10 modular files in `src/components/workspace/` (URL-synced tabs, keyboard navigation, optimistic bookmarking, task labels CRUD, discussion filters, grouped team & contribution log, roadmap linked-task progress, filterable activity, grouped settings)
- `/community` — `CommunityPage.tsx` (categories, search, linked projects, reactions, replies, edit/delete, reporting)
- `/u/:username` — `ProfilePage.tsx` (profile edit, contribution verification filter, projects, role history)
- `/dashboard` — `DashboardPage.tsx` (metrics strip, pending requests, created/joined projects, assigned tasks, bookmarks, upcoming milestones, recent contributions, notifications)
- `/notifications` — `NotificationsPage.tsx` (All/Unread filters, mark read / read all)
- `/settings` — `SettingsPage.tsx` (email verification status, password change, logout all devices, account deactivation, integration readiness)
- `/login`, `/register`, `/forgot-password`, `/verify-email` — `AuthPages.tsx`
- `/about`, `/guidelines`, `/privacy`, `/terms`, `/contact` — `InfoPages.tsx`

### Existing Backend Endpoints (Worker & Express Parity)
- Health & config: `GET /api/health`, `GET /api/config/integrations`
- Auth: `POST /api/auth/register`, `login`, `logout`, `logout-all`, `change-password`, `deactivate`, `forgot-password`, `GET /api/auth/me`
- Search & discovery: `GET /api/search`, `GET /api/projects`
- Projects: `POST /api/projects`, `GET/PATCH /api/projects/:slug`, `POST /api/projects/:slug/archive`, `POST /api/projects/:slug/bookmark`
- Membership: `POST/DELETE /api/projects/:slug/join`, `PATCH/DELETE /api/projects/:slug/contributors/:userId`
- Tasks: `POST /api/projects/:slug/tasks`, `PATCH/DELETE /api/projects/:slug/tasks/:taskId`, `POST /api/projects/:slug/tasks/:taskId/comments`
- Milestones: `POST /api/projects/:slug/milestones`, `PATCH/DELETE /api/projects/:slug/milestones/:msId`
- Discussions: `POST /api/projects/:slug/discussions`, `PATCH/DELETE /api/projects/:slug/discussions/:id`, `POST /api/projects/:slug/discussions/:id/comments`, `DELETE .../comments/:commentId`
- Contributions: `POST /api/projects/:slug/contributions`, `POST /api/contributions/:id/review`, `POST /api/contributions/:id/approve`
- Community: `GET/POST /api/community`, `PATCH/DELETE /api/community/:id`, `POST /api/community/:id/react`, `POST /api/community/:id/comments`, `DELETE .../comments/:commentId`
- Users & Workspace: `PATCH /api/users/me`, `GET /api/users/:username`, `GET /api/dashboard`, `GET /api/notifications`, `POST /api/notifications/read-all`, `POST /api/notifications/:id/read`
- Moderation: `POST /api/reports`
- Integrations & Capabilities: `GET /api/capabilities`, `GET /api/github/status`, `GET /api/github/capabilities`, `GET /api/github/callback` (legacy `501`); unconfigured preview routes return structured `503` capability errors

### Key Gaps & Risks Identified
1. **Unconfigured external secrets on production Worker:** GitHub OAuth (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`), transactional email (`RESEND_API_KEY`), Turnstile (`TURNSTILE_SECRET_KEY`), and R2 object storage are not configured yet.
2. **D1 schema verification gate:** `scripts/d1-provision.mjs` asserts the exact 19-table / 4-migration baseline (`0001`–`0004`). Any new tables (`saved_searches`, `project_invitations`, `task_dependencies`, `project_docs`, `organizations`, etc.) must be proposed as additive migrations (`0005+`) and only applied after explicit user approval alongside updating `d1-provision.mjs` expectations.
3. **No `.git` remote inside this container:** Changes made in this workspace must be synced externally to `cold-owl/Nexwork` before Cloudflare Pages/Worker deployment.
4. **Separate Problem/Solution fields & Releases:** Current `projects` table stores narrative in `full_description` and has no `releases` table yet. In Phase 1, guided Problem Statement & Proposed Solution inputs are cleanly structured inside `fullDescription` for full backward compatibility.

---

## 2. Master Tracker — All 90 Upgrades

Status legend: **Not started** · **Existing** · **Partially implemented** · **In progress** · **Blocked** · **Completed** · **Tested**

### Domain A — Project Discovery (Phase 1)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 1 | Advanced project search | Completed | Multi-token weighted search across name, summary, category, tech, roles, owner, type, maturity. Full-text across body/problem/goals needs API extension. |
| 2 | Advanced discovery filters | Completed | Combined URL-synced filters: category, tech, role, difficulty, maturity, project type, activity status, accepting contributors, beginners welcome, no repo yet. |
| 3 | Project sorting | Completed | Supports `relevance`, `activity`, `seeking`, `newest`, `updated`, `open_tasks`, and `contributors`. |
| 4 | Skill-based project recommendations | Completed | Real matching against signed-in `user.skills` / `user.interests` with transparent reasons & explicit disclaimer. |
| 5 | Project activity indicators | Completed | Transparent classification (`Recently active`, `Currently active`, `Low activity`, `Potentially dormant`) from `lastActivityAt` with explanations. |
| 6 | Contributor demand indicators | Completed | Unfilled collaborator slots, open roles, accepting contributors & beginner-friendly cues on cards and list rows. |
| 7 | Saved searches | Partially implemented | Shareable filter links ("Share view") work live. Server-persisted saved searches await proposed additive D1 table `saved_searches` (see Section 3). |
| 8 | Personalized discovery | Completed | Toggleable "Recommended for your profile" panel on Discover when signed in with declared skills/interests. |

### Domain B — Project Creation and Identity (Phase 1 & Later)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 9 | Project creation templates | Completed | 10 domain templates (AI/ML, Web, Mobile, Hardware, Robotics, Research, Open-source tools, Games, Science & engineering, Other) seeding real structure. |
| 10 | Guided project creation | Completed | Multi-step wizard with dedicated Problem Statement & Proposed Solution inputs (structured inside `fullDescription` for schema compatibility) + draft saving. |
| 11 | Project readiness checker | Completed | Non-blocking readiness checklist in Create Project and Workspace Overview (maintainers). |
| 12 | Project version history | Not started | Requires additive `project_revisions` table + audit snapshot on `PATCH /api/projects/:slug`. |
| 13 | Project health indicator | Partially implemented | Workspace Overview shows honest maturity criteria + collaborator readiness; full qualitative health breakdown planned for Phase 3/9. |
| 14 | Project relationships | Not started | Requires additive `project_relationships` table. |
| 15 | Ownership transfer | Not started | Requires owner-confirmed transfer endpoint + audit log event. |

### Domain C — Developer Identity and Profiles (Phase 1)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 16 | Detailed developer profiles | Completed | Enhanced profile header with join date, availability context, honest GitHub link state, copyable share link. |
| 17 | Skill verification | Completed | Explicitly separates self-reported skills from evidence-backed work areas corroborated by approved/verified contributions. |
| 18 | Contribution portfolio | Completed | Portfolio section showing approved, verified, and self-reported counts plus reviewer notes. |
| 19 | Contribution timeline | Completed | Interactive filters by project, contribution category, and verification state with Reset. |
| 20 | Contribution evidence | Existing | Supports safe `http`/`https` evidence URLs (`isSafeHttpUrl`) with honest verification status; no private resources exposed. |
| 21 | Role-based experience | Completed | Summarizes real team roles held across projects with role counts and links. |
| 22 | Public developer portfolio | Partially implemented | Shareable `/u/:username` page with copy-link action; granular field-level privacy toggles require additive DB columns. |

### Domain D — Collaboration and Team Management (Phase 2)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 23 | Project invitations | Not started | Requires additive `project_invitations` table (expiry, token hash, accept/decline). |
| 24 | Application management | Existing | Join request motivation, skills, maintainer approve/decline, withdraw pending request live in Workspace Team & Dashboard. |
| 25 | Team roles and permissions | Existing | `owner`, `maintainer`, `reviewer`, `contributor`, `designer`, `researcher` enforced server-side in `permissions.ts` + Worker. |
| 26 | Advanced task assignment | Partially implemented | Assignment, reassignment, unassignment work; task ownership history requires additive audit table. |
| 27 | Task dependencies | Not started | Requires additive `task_dependencies` table + cycle prevention. |
| 28 | Task watchers | Not started | Requires additive `task_watchers` table + notification fanout. |
| 29 | Discussion mentions | Not started | Requires `@username` parsing, autocomplete endpoint, and notification creation. |
| 30 | Rich discussion editor | Not started | Needs safe Markdown renderer/sanitizer (no `dangerouslySetInnerHTML` on raw input). |
| 31 | Discussion interactions | Partially implemented | Replies, edit, delete, report work; reactions on project discussions not started. |
| 32 | Review workflows | Existing | Contribution review (`pending`/`approved`/`rejected`, review note, blocks self-approval) live in Worker & Workspace Team. |

### Domain E — GitHub and External Development Integrations (Phase 4)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 33 | GitHub OAuth | Blocked | Needs `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` + callback exchange (`/api/github/callback` currently `501`). |
| 34 | Repository linking | Partially implemented | Manual safe URL linking works; authorized GitHub API metadata fetch awaits #33. |
| 35 | Repository importing | Blocked | Depends on #33. |
| 36 | Pull request integration | Blocked | Depends on #33. |
| 37 | Commit synchronization | Blocked | Depends on #33. |
| 38 | GitHub Issues synchronization | Blocked | Depends on #33. |
| 39 | Automated contribution verification | Blocked | Depends on #33; never trusts pasted URLs alone. |
| 40 | Repository health | Blocked | Depends on #33. |

### Domain F — Notifications and Communication (Phase 6)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 41 | Central notification centre | Existing | `/notifications` lists project/team/task/discussion/approval/system items with All/Unread filters. |
| 42 | Real-time notifications | Not started | Evaluate lightweight polling vs. Durable Objects/SSE later. |
| 43 | Notification preferences | Not started | Requires additive `notification_preferences` table. |
| 44 | Email notifications | Blocked | Needs `RESEND_API_KEY` secret + sender domain verification. |
| 45 | Notification grouping | Not started | Planned for Phase 6. |

### Domain G — Trust, Security and Moderation (Phase 5)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 46 | Granular server-side authorization | Existing | Audited in Phase 0 across all Worker routes (`permissions.ts`, `verifyCsrf`, parameterized D1 queries, PBKDF2-SHA256). |
| 47 | Abuse reporting | Existing | `POST /api/reports` live for projects, discussions, posts (users/comments schema-supported). |
| 48 | Moderation dashboard | Not started | Needs admin/moderator queue UI + `GET/PATCH /api/admin/reports`. |
| 49 | Spam protection | Partially implemented | Per-isolate rate limits & Zod validation live; Cloudflare Turnstile (`TURNSTILE_SECRET_KEY`) & WAF pending. |
| 50 | Account security | Partially implemented | Password change, logout-all, deactivation live; email verification & reset delivery await `RESEND_API_KEY`. |
| 51 | Audit logs | Partially implemented | Project-level `project_activity` logs exist; platform-level security audit table not started. |
| 52 | Privacy controls | Not started | Needs granular visibility settings + data export endpoint. |

### Domain H — Personal Dashboard and Productivity (Phase 1)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 53 | Personalized dashboard | Completed | "Needs attention" summary, upcoming milestones, profile completion prompt, and skill-matched project suggestions. |
| 54 | Unified task inbox | Completed | Filter assigned tasks by project and status (`All`, `Open`, `In progress`, `In review`, `Completed`) linking to `?tab=tasks`. |
| 55 | Contribution statistics | Completed | Separate counts for maintainer-approved, automatically verified, and self-reported work. |
| 56 | Followed projects dashboard | Completed | Enriched bookmarked/followed projects with maturity, activity, open tasks, demand, and optimistic unfollow. |

### Domain I — Community and Knowledge Sharing (Phase 7)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 57 | Technical knowledge posts | Existing | `/community` supports technical posts, categories, project linking, reactions, replies, edit/delete. |
| 58 | Project showcases | Not started | Planned for Phase 7. |
| 59 | Mentorship connections | Not started | Planned for Phase 7. |
| 60 | Community learning spaces | Partially implemented | Category filtering exists; dedicated topic spaces planned for Phase 7. |

### Domain J — Engineering Knowledge and Documentation (Phase 3)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 61 | Project documentation hub | Not started | Requires additive `project_documents` table. |
| 62 | Architecture visualization | Not started | Mermaid/SVG rendering planned with #61. |
| 63 | Architecture decision records | Not started | Requires additive ADR records table (linked to discussions). |
| 64 | RFC and technical proposals | Not started | Planned for Phase 3. |
| 65 | Project changelog | Not started | Planned for Phase 3 alongside releases. |

### Domain K — Onboarding and Engineering Workflows (Phase 3)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 66 | Contributor onboarding | Partially implemented | `gettingStarted` field & early-stage guidance exist; interactive checklists planned for Phase 3. |
| 67 | Good first issue discovery | Partially implemented | Workspace Tasks supports `Available` + `beginner` + label filters; cross-project feed planned. |
| 68 | Task templates | Not started | Planned for Phase 3. |
| 69 | Project attachments | Blocked | Requires Cloudflare R2 bucket binding & upload authorization. |
| 70 | Cross-platform global search | Existing | `/search` searches projects, developers, project discussions, and community posts (`GET /api/search`). |

### Domain L — Productivity and Team Coordination (Phase 6)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 71 | Command palette | Not started | Planned for Phase 3/6. |
| 72 | Project calendar | Not started | Planned for Phase 3/6. |
| 73 | Availability and collaboration preferences | Partially implemented | `open`/`selective`/`busy` live on profiles; preferred work styles & hours not started. |
| 74 | Timezone-aware coordination | Not started | Planned for Phase 6. |
| 75 | Async team updates | Not started | Planned for Phase 6. |

### Domain M — Quality and Developer Experience (Phase 9)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 76 | Continuous integration status | Blocked | Depends on #33 (GitHub OAuth / Actions). |
| 77 | Code quality and security signals | Blocked | Depends on #33. |
| 78 | Project licensing information | Existing | Stored and displayed on creation, workspace header, overview, and settings. |
| 79 | Accessibility and localization | Partially implemented | Keyboard-accessible workspace tabs, ARIA labels, reduced-motion support, dual-theme contrast; i18n not started. |
| 80 | Advanced keyboard navigation | Partially implemented | Workspace tab arrow/Home/End navigation live; global shortcuts planned with #71. |

### Domain N — Project and Ecosystem Management (Phase 8)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 81 | Project duplication and templates | Not started | Creation templates (#9) cover new projects; cloning existing project structure planned for Phase 8. |
| 82 | Project export and backup | Not started | Planned for Phase 8. |
| 83 | Public API | Not started | Planned for Phase 8 (scoped API keys + versioning). |
| 84 | Webhooks | Not started | Requires Queue/signing/retry infra; planned for Phase 8. |
| 85 | External team integrations | Not started | Discord/Slack notifications planned for Phase 8. |

### Domain O — Organizations and Future Opportunities (Phase 8)
| # | Capability | Status | Notes / Dependencies |
|---|---|---|---|
| 86 | Organization accounts | Not started | Requires additive `organizations` & `organization_members` tables. |
| 87 | Organization project portfolios | Not started | Depends on #86. |
| 88 | Recruitment and talent discovery | Not started | Consent-based; depends on #52 & #86. |
| 89 | Hiring and opportunity management | Not started | Late-stage; requires legal/privacy review. |
| 90 | Platform analytics and operations | Not started | Privacy-conscious aggregated ops dashboard. |

---

## 3. Additive D1 Migrations (Created & Tested Locally — Awaiting Production Approval)

Applied production baseline `0001`–`0004` (19 tables) remains untouched and `scripts/d1-provision.test.mjs` passes 11/11. Three new additive migrations were created and verified in isolated SQLite (`scripts/migrations-2-6.test.mjs`, 3/3 passing):
- **`database/migrations/0005_phase2_collaboration.sql`:**
  - `project_invitations` (token_hash, role, status, expiry, partial unique active index)
  - `task_dependencies` (self-edge CHECK, same-project trigger), `task_watchers`, `task_assignment_history`
  - `discussion_reactions`, `onboarding_items`, `onboarding_progress`, `contribution_review_history`
- **`database/migrations/0006_phase3_knowledge.sql`:**
  - `project_documents`, `project_adrs`, `project_rfcs`, `project_changelog` (`manual` vs `github_release`), `task_templates`, `project_attachments` (R2 metadata only)
- **`database/migrations/0007_phase4_5_6_platform.sql`:**
  - `oauth_states`, `oauth_identities`, `github_repositories`, `github_links`, `github_webhook_deliveries`
  - `email_verification_tokens`, `audit_logs`
  - `notification_preferences` (`security_alerts` locked `CHECK (security_alerts IN (1))`), `user_coordination_preferences`, `async_team_updates`, `external_webhooks`

## 4. Phase 2–6 Implementation Status Summary
- **Phase 2 (Collaboration Infrastructure):** **Tested locally (Express) / Awaiting production approval (D1 `0005`)** — Project invitations (search, role, accept/decline/withdraw, expiry, dup prevention), task cycle detection & blocking helper, watchers, onboarding checklists, safe Markdown AST renderer + editor (`@username` mentions, zero `dangerouslySetInnerHTML`), discussion reactions.
- **Phase 3 (Engineering Knowledge & Docs):** **Tested locally (Express) / Awaiting production approval (D1 `0006`)** — Project Knowledge tab (`Docs`, `Architecture` Mermaid validator, `ADRs`, `RFCs`, `Changelog`, `Calendar` real-dates only, `Attachments` R2-ready validation), task template quick-fill, global `Cmd/Ctrl+K` Command Palette.
- **Phase 4 (GitHub Integration & Verification):** **Implemented / Blocked on credentials** — PKCE `S256` OAuth URL builder, repository URL parser/linking, HMAC-SHA256 constant-time webhook verification & delivery dedupe, honest contribution verification (pasted URLs never auto-verify). Live OAuth/API sync requires `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_WEBHOOK_SECRET`.
- **Phase 5 (Trust, Security & Safety):** **Implemented / Tested locally** — Server-side RBAC on moderation reports & audit logs (`moderator`/`admin`), single-use hashed token metadata, non-enumerating password reset copy, safe JSON user export (strips password hashes/tokens), coordination & privacy controls. Email delivery requires `RESEND_API_KEY`; bot protection requires `TURNSTILE_SECRET_KEY`.
- **Phase 6 (Notifications & Team Coordination):** **Implemented / Tested locally** — Grouped notification view toggle, notification preferences (essential security alerts locked ON), timezone-aware formatting (`Intl.DateTimeFormat`, UTC preserved), async team updates, external webhook payload builders (Discord/Slack), 60s active-tab polling architecture note.

## 5. External Configuration Blockers (Not Configured Yet)
- `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` (live GitHub OAuth & PR/issue/CI sync)
- `GITHUB_WEBHOOK_SECRET` (live GitHub webhook ingestion)
- `RESEND_API_KEY` (email verification, password recovery, email digests)
- `TURNSTILE_SECRET_KEY` / `TURNSTILE_SITE_KEY` (bot protection)
- Cloudflare R2 bucket binding `R2_BUCKET` (binary project attachments)

## 6. Synchronization Checklist (`cold-owl/Nexwork`)
- **Migrations & tests:** `database/migrations/0005_phase2_collaboration.sql`, `0006_phase3_knowledge.sql`, `0007_phase4_5_6_platform.sql`, `scripts/migrations-2-6.test.mjs`
- **Shared logic:** `src/lib/phase2.ts`–`phase6.ts`, `src/lib/phase26.test.ts` (plus Phase 1 `filters.ts`, `projectTemplates.ts`, `readiness.ts`, `phase1.test.ts`)
- **Backends:** `server/phase26Store.ts`, `server/store.ts`, `server.ts`, `workers/src/phase26.ts`, `workers/src/types.ts`, `workers/src/index.ts`, `.env.example`
- **UI:** `src/components/ui/SafeMarkdown.tsx`, `src/components/ui/CommandPalette.tsx`, `src/components/layout/AppLayout.tsx`, `src/components/workspace/workspaceTypes.tsx`, `WorkspaceCollabPanels.tsx`, `WorkspaceKnowledgeTab.tsx`, `WorkspaceTeamTab.tsx`, `WorkspaceDiscussionsTab.tsx`, `WorkspaceTasksTab.tsx`, `src/components/settings/Phase26AppPanels.tsx`, `src/pages/ProjectDetailPage.tsx`, `DashboardPage.tsx`, `NotificationsPage.tsx`, `SettingsPage.tsx`
- **Verification before deploy:** Apply `0005`–`0007` only after explicit approval & backup; run manual browser checks on desktop + 375px mobile, light/dark themes, and keyboard navigation (`Cmd/Ctrl+K`, tabs, Escape).
- No production D1 mutations, reseeds, deployments, or GitHub pushes have been executed.

---

## 7. Draftwork 3.0 Expansion — Workstreams 1–8 (Added 2026-12-19)

**Architecture & safety preserved:** Production D1 baseline (`0001`–`0004`, 19 tables) remains untouched. All new backend persistence is implemented for local Express (`server/v3Store.ts`) and paired with Cloudflare Worker routes (`workers/src/v3.ts`) that query real baseline D1 counts where available and honestly return `501 migration_pending` until migrations `0008`–`0010` are applied, or `501 unconfigured` when external provider credentials are absent.

### Workstream Status Summary
| Workstream | Status | Key Capabilities Added |
|---|---|---|
| 1. Community 2.0 | Implemented (Express tested / Worker `501` pending `0008`) | Engineering topic channels, subscriptions (`CommunityTopicBar`), bookmarks, accepted answers (post author/admin enforced), revision history, tags, attributable reputation summary. |
| 2. Mentorship & Learning Ecosystem | Implemented (Express tested / Worker `501` pending `0008`) | `/mentorship` page — mentor/learner profiles, discovery, mentorship requests/acceptance, goals, structured learning plans & resources, privacy controls. |
| 3. Organizations & Team Ecosystem | Implemented (Express tested / Worker `501` pending `0009`) | `/organizations` & `/organizations/:slug` — discovery, creation, public/private visibility, RBAC (`owner`/`admin`/`member`), teams, announcements, project portfolios. |
| 4. Opportunities & Recruitment | Implemented (Express tested / Worker `501` pending `0009`) | `/opportunities` — transparent compensation labels, status lifecycle, applications, consent-based talent discovery opt-in with transparent skill match explanations. |
| 5. AI-Assisted Engineering | Implemented / **Blocked on credentials** (`501 unconfigured`) | `/assistant` — provider-independent architecture, 20 capability definitions, privacy authorization opt-in, rate limits, review-before-publish workflow. Never fabricates AI output; requires `AI_PROVIDER` + `AI_API_KEY`. |
| 6. Automation & Integrations | Implemented (Express tested / Worker `501` pending `0010`) | Project automation rules + dry-run simulation, scoped SHA-256 hashed API keys (plaintext returned once on creation) in `SettingsPage`, integration health matrix, webhook backoff helper. |
| 7. Administration, Analytics & Governance | Implemented (Worker reads baseline D1 counts; `0010` tables pending) | `/admin` — server-protected admin overview (`platformRole === 'admin'`), privacy-conscious aggregate metrics, account restrictions, platform notices, CSP/security header assessment. |
| 8. Engineering, Design & Performance Overhaul | Completed | Updated 5-link `SiteHeader`, expanded `SiteFooter` & `CommandPalette`, `ApiError.requestId` (`X-Request-Id` header) + in-flight `GET` deduplication, SEO (`og:site_name`, Twitter meta, `WebApplication` JSON-LD, `robots.txt`, `sitemap.xml`), offline fallback (`manifest.webmanifest`, `offline.html`, safe `/sw.js` that never caches `/api/*`), i18n foundation (`src/lib/i18n.ts`), and `docs/OPERATIONS_AND_BACKUP.md`. |

### New Additive Migration Files (`0008`–`0010`, verified locally in SQLite)
- `database/migrations/0008_v3_community_mentorship.sql`
- `database/migrations/0009_v3_orgs_opportunities.sql`
- `database/migrations/0010_v3_ai_automation_admin.sql`
- Verification test: `scripts/migrations-3-0.test.mjs`

### External Blockers (Unchanged + AI)
- `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` (live AI capability execution on `/api/ai/execute`)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`
- `RESEND_API_KEY`
- `TURNSTILE_SECRET_KEY` / `TURNSTILE_SITE_KEY`
- Cloudflare R2 binding `R2_BUCKET`
- Discord / Slack / Calendar external webhooks (live delivery)

### Draftwork 3.0 Synchronization Checklist (`cold-owl/Nexwork`)
- **Migrations & tests:** `database/migrations/0008_v3_community_mentorship.sql`, `0009_v3_orgs_opportunities.sql`, `0010_v3_ai_automation_admin.sql`, `scripts/migrations-3-0.test.mjs`
- **Shared logic:** `src/lib/v3CommunityMentorship.ts`, `src/lib/v3OrgsOpportunities.ts`, `src/lib/v3AiAutomation.ts`, `src/lib/v3AdminPlatform.ts`, `src/lib/seo.ts`, `src/lib/i18n.ts`, `src/lib/v3.test.ts`
- **Backends & tests:** `server/v3Store.ts`, `server/v3.test.ts`, `server/store.ts`, `server.ts`, `workers/src/v3.ts`, `workers/src/types.ts`, `workers/src/index.ts`, `.env.example`
- **Frontend & public assets:** `src/pages/MentorshipPage.tsx`, `OrganizationsPage.tsx`, `OpportunitiesPage.tsx`, `AssistantPage.tsx`, `AdminPage.tsx`, `src/components/community/Community20Panels.tsx`, `src/components/settings/ApiKeysAndAutomationPanel.tsx`, `src/App.tsx`, `SiteHeader.tsx`, `SiteFooter.tsx`, `CommandPalette.tsx`, `CommunityPage.tsx`, `SettingsPage.tsx`, `src/services/api.ts`, `index.html`, `public/robots.txt`, `public/sitemap.xml`, `public/manifest.webmanifest`, `public/offline.html`, `public/sw.js`
- **Docs:** `docs/OPERATIONS_AND_BACKUP.md`, `docs/DRAFTWORK_MASTER_ROADMAP.md`

---

## 5. Draftwork Network (v5) — Social Discovery, Explainable Matching & Realtime Communities

**Status:** D1-backed Worker implementation and local integration coverage are present. Production D1 migration state and deployed Worker version are **unverified**; do not infer that the remote database is still at `0001`–`0004` or that migration `0012` is applied.

### Capabilities Built
- **Shared Taxonomy & Matching Engine (`src/lib/ecoNetwork.ts`):**
  - Technical interests, personal/creative interests, 12 networking goals, 8 networking modes, 8 Space types, 10 channel categories, 10 event types.
  - Transparent multi-dimensional matching (`interestSimilarity`, `skillComplementarity`, `projectRelevance`, `goalCompatibility`, `collaborationFit`) with human-readable match reasons and optional template-based conversation starters — zero opaque single compatibility score.
  - Deterministic natural-language interest extractor converting freeform descriptions into editable tags and preferences without hidden profiling or sensitive-trait inference.
  - Minor-safety direct-messaging guardrails restricting unsolicited adult-to-minor direct messaging unless an approved connection exists, and coercing `minor` accounts away from `everyone` DM permissions.
  - Honest WebRTC/Durable Objects voice & video provider abstraction (`getRealtimeVoiceStatus`) reporting `unconfigured` until real transport infrastructure (Cloudflare Calls or LiveKit + Durable Objects) is provisioned.
- **Additive D1 Migration (`database/migrations/0012_v5_draftwork_network.sql`):**
  - Strictly additive (zero `DROP TABLE` / `DROP COLUMN`). Covers `network_profiles`, `network_hidden_recommendations`, `network_match_feedback`, `network_connections`, `network_follows`, `network_blocks`, `dm_conversations`, `dm_participants`, `dm_messages` (with unique deduplication index on `client_message_id`), `dm_reactions`, `network_spaces`, `network_space_members`, `network_space_invites`, `network_channels`, `network_channel_messages`, `network_channel_reactions`, `network_events`, `network_event_registrations`, and `network_reports`.
- **Express Preview (`server/networkStore.ts`) & Cloudflare Worker D1 implementation (`workers/src/network.ts`):**
  - Parameterized D1 handlers cover profiles/privacy, discovery/matching, connections/follows/blocks, direct and group messaging, message reactions and moderation controls, Spaces/membership/invites/channels/threads, events/registrations, and safety reports.
  - Worker-side authorization covers membership, visibility, blocks, minor-safety rules and moderation. D1 persistence is exercised in `workers/src/v5-network-worker.test.ts`; baseline-only schemas receive an explicit `501 migration_pending` response after the relevant auth/RBAC checks.
  - Production readiness still requires read-only confirmation of remote migration `0012`, deployed Worker version and a credential-safe smoke test; these checks are tracked in issue #4.
- **Frontend Integration:**
  - Dedicated `/network` hub (`src/pages/NetworkPage.tsx`) with sub-navigation: Network Home, Discover People, My Network (connections/follows/blocks), Messages (1:1 & group DMs), Community Spaces (Discord-style channels & threads), Events (RSVP & timezone), and Networking Preferences.
  - Integrated into `SiteHeader` (clean 5-link bar), `SiteFooter`, `CommandPalette`, `DashboardPage`, `ProfilePage` (`NetworkProfileSection`), `ProjectDetailPage` (`ProjectCollaboratorsPanel`), and `AdminPage` (Network safety reports queue).
- **Also Wired:** `server/v4Store.ts` and `workers/src/v4.ts` (additive migration `0011_v4_professional_marketplace.sql`) are wired into `server.ts` and `workers/src/index.ts`.

### External Infrastructure Needed Before Enabling Live Capabilities
- **Voice, Video & Ephemeral Presence:** Provision Cloudflare Calls or LiveKit plus Cloudflare Durable Objects (to avoid D1 heartbeat writes and simulated audio).
- **Message Attachments:** Bind Cloudflare R2 (`R2_BUCKET`).
- **Production D1 Migrations:** Obtain explicit approval before applying `0005`–`0012` sequentially against production D1.

### Verification Snapshot
- `compile_applet` (Vite production build): Passed.
- `lint_applet` (`tsc --noEmit`): Passed (0 errors).
- `scripts/migrations-2-6.test.mjs`: 3/3 passed.
- `scripts/migrations-3-0.test.mjs`: 5/5 passed.
- `scripts/migrations-4-0.test.mjs`: 2/2 passed.
- `scripts/migrations-5-0.test.mjs`: 2/2 passed.
- `server/v5-network.test.ts` & `workers/src/v5-network-worker.test.ts`: Passed.
- `server/v3.test.ts` & `workers/src/v3-worker.test.ts`: Passed (also fixed `maturity` → `maturity_level` column name in `workers/src/v3.ts`).


