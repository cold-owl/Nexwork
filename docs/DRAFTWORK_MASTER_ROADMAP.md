# Draftwork 2.0 — Master Product Roadmap & Implementation Tracker

**Last updated:** 2026-12-19  
**Current phase:** Phase 0 completed · Phase 1 completed (pending external GitHub sync & browser pass)  
**Repository source of truth:** `cold-owl/Nexwork`  
**Brand config:** `src/config/brand.ts`

---

## 1. Phase 0 — Application Architecture Audit

### Verified Runtime & Infrastructure
- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (Cloudflare Pages: `https://draftwork-ewr.pages.dev`)
- **Production Backend:** Cloudflare Worker (`draftwork-api`: `https://draftwork-api.saikiadhrishit.workers.dev`)
- **Database:** Cloudflare D1 (`draftwork-db`, binding `DB`, 19 tables, 4 migrations `0001`–`0004`, 32 foreign keys, 59 indexes, 23 triggers)
- **Local / Fallback Backend:** Express + Vite middleware (`server.ts`, `server/store.ts`, `server/seedData.ts`)
- **Authentication Transport:** In-memory `Authorization: Bearer` token in production (`SESSION_TRANSPORT=bearer`); PBKDF2-SHA256 password hashing in Worker; hashed session tokens in D1; CSRF/Origin check + per-isolate rate limiting.
- **Test Baseline:** `npm run test:all` (17 TS tests + 11 D1 provision tests = 28/28 passing), `tsc --noEmit` passing, Vite build passing.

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
- Integrations (deferred): `GET /api/github/status`, `GET /api/github/callback` (explicit `501`)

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

## 3. Proposed Future Additive D1 Migrations (Not Yet Created/Applied)

Because `scripts/d1-provision.mjs` verifies the exact production 19-table / 4-migration schema (`0001`–`0004`), database changes are intentionally batched for explicit approval:
- **`0005_phase1_saved_searches_and_project_fields.sql` (proposed):**
  - `saved_searches` table (`id`, `user_id`, `label`, `query_params_json`, `created_at`) for server-persisted discovery searches (#7)
  - Optional nullable `projects.problem_statement` and `projects.proposed_solution` columns (currently structured cleanly inside `full_description`)
- **`0006_phase2_collaboration.sql` (proposed):**
  - `project_invitations`, `task_dependencies`, `task_watchers`, `discussion_reactions`, `audit_logs`
- **`0007_phase3_knowledge.sql` (proposed):**
  - `project_documents`, `project_adrs`, `project_rfcs`, `project_releases`

## 4. Synchronization Checklist (`cold-owl/Nexwork`)
- Sync `src/pages/ProjectDetailPage.tsx` and `src/components/workspace/*` (prior Workspace Upgrade + Phase 1 readiness checklist in `WorkspaceOverviewTab.tsx`).
- Sync Phase 1 files:
  - `docs/DRAFTWORK_MASTER_ROADMAP.md`
  - `src/lib/filters.ts`
  - `src/lib/projectTemplates.ts`
  - `src/lib/readiness.ts`
  - `src/lib/phase1.test.ts`
  - `src/components/projects/ProjectCard.tsx`
  - `src/pages/DiscoverPage.tsx`
  - `src/pages/CreateProjectPage.tsx`
  - `src/pages/ProfilePage.tsx`
  - `src/pages/DashboardPage.tsx`
- Keep `vite.config.ts`, `.env.example`, and `wrangler.toml` `ALLOWED_ORIGINS` aligned with production.
- No production D1 mutations, reseeds, or deployments have been executed.
