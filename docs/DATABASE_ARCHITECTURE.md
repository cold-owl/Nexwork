# Draftwork Database Architecture (Cloudflare D1)

This document defines the authoritative relational schema, integrity controls, migration workflow, and operational procedures for Draftwork's **Cloudflare D1 (SQLite)** database.

- **Worker name**: `draftwork-api`
- **Worker entrypoint**: `workers/src/index.ts`
- **D1 binding name**: `DB`
- **D1 database name**: `draftwork-db`
- **D1 database ID**: `9cc4c558-81e7-4e24-bd7c-67262d55850f`
- **Migrations directory**: `database/migrations`

> **Scope and current state:** The detailed 19-table inventory below is the historical starter schema from migrations `0001`–`0004`; it is not the complete current database inventory. The repository now contains a contiguous `0001`–`0034` migration sequence. CI's in-memory rehearsal currently verifies **192 tables, 228 indexes, 35 triggers and zero foreign-key violations** across migrations `0001`–`0034`; migration `0034` adds one nullable column and does not change those object counts. These are repository/CI facts only; they do not establish the remote production D1 migration ledger, schema or deployed Worker version. Use `docs/D1_PROVISIONING_WORKFLOW.md` for current read-only inspection and approval-gated remote operations.
- **Deferred bindings**: R2, KV, and Durable Objects are intentionally omitted in this phase.
- **Preview fallback**: `server.ts`, `server/store.ts`, and `server/seedData.ts` remain untouched as the AI Studio Express preview backend.

---

## 1. Historical Starter-Schema Inventory (19 Tables — migrations 0001–0004)

### From `0001_initial_schema.sql` (14 tables)

| Table | Purpose | Key Columns & Constraints | `is_demo` |
| --- | --- | --- | --- |
| `users` | Developer accounts, profiles, roles, skills/interests JSON, email verification state. | `id` PK; `username` UNIQUE NOCASE; `email` UNIQUE NOCASE; `password_hash` nullable (`NULL` for demo accounts); `availability` CHECK (`open`/`selective`/`busy`); `platform_role` CHECK (`user`/`moderator`/`admin`); `email_verified_at` nullable; `skills_json`, `interests_json`. | Yes (`0001`) |
| `sessions` | Persistent opaque bearer/cookie sessions (raw tokens never stored). | `id` PK; `user_id` FK -> `users(id)` ON DELETE CASCADE; `token_hash` UNIQUE (SHA-256 hex); `expires_at`; `last_seen_at` (added in `0002`). | No |
| `projects` | Collaborative project metadata, visibility, draft state, and guidelines. | `id` PK; `slug` UNIQUE NOCASE; `owner_id` FK -> `users(id)` ON DELETE CASCADE; `project_type`, `maturity_level`, `difficulty`, `visibility` (`public`/`unlisted`), `accepting_contributors`, `beginners_welcome`, `is_draft`, `last_activity_at`. | Yes (`0001`) |
| `project_skills` | Normalized technologies, roles, and domains linked to each project. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `skill_name`; `kind` CHECK (`technology`/`role`/`domain`); UNIQUE (`project_id`, `skill_name`, `kind`). | Yes (`0002`) |
| `project_members` | Project ownership, team roles, and join request lifecycle. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `role` CHECK (`owner`/`maintainer`/`reviewer`/`contributor`/`designer`/`researcher`); `membership_status` CHECK (`pending`/`active`/`invited`/`declined`); UNIQUE (`project_id`, `user_id`). | Yes (`0002`) |
| `project_tasks` | Actionable project tasks with assignment, status, and priority tracking. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `creator_id` FK -> `users(id)` ON DELETE CASCADE; `assigned_user_id` FK -> `users(id)` ON DELETE SET NULL; `difficulty`, `status` (`open`/`in_progress`/`in_review`/`completed`), `priority` (`low`/`medium`/`high`), `labels_json`. | Yes (`0002`) |
| `project_milestones` | High-level project milestones and due dates. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `title`, `description`, `due_date`, `status` (`planned`/`in_progress`/`completed`). | Yes (`0002`) |
| `project_discussions` | Threaded project discussions, questions, decisions, and announcements. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `kind` (`discussion`/`question`/`decision`/`announcement`). | Yes (`0002`) |
| `discussion_comments` | Replies inside project discussions. | `id` PK; `discussion_id` FK -> `project_discussions(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `content`. | Yes (`0002`) |
| `community_posts` | Ecosystem-wide community posts optionally linked to a project. | `id` PK; `user_id` FK -> `users(id)` ON DELETE CASCADE; `project_id` FK -> `projects(id)` ON DELETE SET NULL; `category` CHECK (7 categories); `reactions_count`. | Yes (`0002`) |
| `contributions` | Contribution submissions and maintainer verification audit trail. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `reviewed_by_user_id` FK -> `users(id)` ON DELETE SET NULL; `contribution_type` CHECK (7 types); `verification_status` (`self_reported`/`automatically_verified`/`maintainer_approved`). | Yes (`0002`) |
| `notifications` | User-specific notification inbox items. | `id` PK; `user_id` FK -> `users(id)` ON DELETE CASCADE; `type` CHECK (6 types); `link_path`; `read_at`. | No |
| `bookmarks` | Saved projects per user. | `id` PK; `user_id` FK -> `users(id)` ON DELETE CASCADE; `project_id` FK -> `projects(id)` ON DELETE CASCADE; UNIQUE (`user_id`, `project_id`). | No |
| `reports` | Content moderation report queue (schema ready for moderation workflows). | `id` PK; `reporter_id` FK -> `users(id)` ON DELETE CASCADE; `reported_type` (`project`/`user`/`discussion`/`post`/`comment`); `reported_id`; `status` (`open`/`reviewing`/`resolved`/`dismissed`). | No |

### From `0002_schema_parity.sql` (4 tables)

| Table | Purpose | Key Columns & Constraints | `is_demo` |
| --- | --- | --- | --- |
| `project_activity` | Chronological activity feed per project. | `id` PK; `project_id` FK -> `projects(id)` ON DELETE CASCADE; `actor_id` FK -> `users(id)` ON DELETE CASCADE; `action`, `summary`. | Yes (`0002`) |
| `community_post_reactions` | Per-user toggleable reactions backing `community_posts.reactions_count`. | `id` PK; `post_id` FK -> `community_posts(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; UNIQUE (`post_id`, `user_id`). | Yes (`0002`) |
| `community_post_comments` | Replies on community posts. | `id` PK; `post_id` FK -> `community_posts(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `content`. | Yes (`0002`) |
| `password_reset_tokens` | Single-use hashed recovery tokens (prepared for transactional email via `RESEND_API_KEY`). | `id` PK; `user_id` FK -> `users(id)` ON DELETE CASCADE; `token_hash` UNIQUE; `expires_at`; `used_at`. | No |

### From `0004_v1_completion.sql` (1 new table + additive columns)

| Table | Purpose | Key Columns & Constraints | `is_demo` |
| --- | --- | --- | --- |
| `task_comments` | Threaded status updates and notes on project tasks. | `id` PK; `task_id` FK -> `project_tasks(id)` ON DELETE CASCADE; `user_id` FK -> `users(id)` ON DELETE CASCADE; `content`; `created_at`. | Yes (`0004`) |

Additive columns added in `0004`: `users.deactivated_at`, `projects.archived_at`, `project_members.request_message`, `project_members.request_skills`, `project_tasks.milestone_id` (`REFERENCES project_milestones(id) ON DELETE SET NULL`), `contributions.review_status` (`pending`/`approved`/`rejected`), `contributions.review_note`, `contributions.reviewed_at`.

---

## 2. Foreign-Key Relationships & Deletion Policy

Foreign keys are enabled via `PRAGMA foreign_keys = ON` in `0001_initial_schema.sql` and enforced automatically by Cloudflare D1.

- **User-owned content (`ON DELETE CASCADE`)**: `sessions`, `password_reset_tokens`, `notifications`, `bookmarks`, `reports`, `project_members`, `discussion_comments`, `community_post_reactions`, `community_post_comments`, `project_activity`, as well as `projects.owner_id`, `project_tasks.creator_id`, `project_discussions.user_id`, `community_posts.user_id`, and `contributions.user_id`.
- **Attribution preserved (`ON DELETE SET NULL`)**: `project_tasks.assigned_user_id`, `community_posts.project_id`, and `contributions.reviewed_by_user_id`.
- **Project children (`ON DELETE CASCADE`)**: `project_skills`, `project_members`, `project_tasks`, `project_milestones`, `project_discussions` (-> `discussion_comments`), `contributions`, `bookmarks`, and `project_activity`.

**Production Account Deletion Policy**: Because `projects.owner_id`, `contributions.user_id`, `project_tasks.creator_id`, and `project_discussions.user_id` cascade on hard delete in `0001`, production account removal should use **soft-deactivation and anonymization** (clearing profile fields, revoking sessions, disabling login) rather than executing `DELETE FROM users`, preserving shared project history and verified contribution audit trails.

---

## 3. Indexes

### `0001_initial_schema.sql`
- `idx_sessions_user`, `idx_sessions_expires`
- `idx_projects_category`, `idx_projects_maturity`, `idx_projects_owner`, `idx_projects_activity`
- `idx_project_skills_project`, `idx_project_skills_name`
- `idx_project_members_project`, `idx_project_members_user`
- `idx_project_tasks_project`, `idx_project_tasks_assignee`, `idx_project_tasks_status`
- `idx_project_milestones_project`
- `idx_project_discussions_project`
- `idx_discussion_comments_discussion`
- `idx_community_posts_category`, `idx_community_posts_created`
- `idx_contributions_project`, `idx_contributions_user`
- `idx_notifications_user`
- `idx_bookmarks_user`
- `idx_reports_status`

### `0002_schema_parity.sql`
- `idx_project_activity_project_created`
- `idx_community_post_reactions_post`, `idx_community_post_reactions_user`
- `idx_community_post_comments_post_created`
- `idx_password_reset_tokens_user`, `idx_password_reset_tokens_expires`
- `idx_projects_public_activity` (`is_draft, visibility, last_activity_at DESC`)
- `idx_project_members_project_status`, `idx_project_members_user_status`
- `idx_project_tasks_project_status`
- `idx_contributions_demo`, `idx_community_posts_demo`
- `idx_project_discussions_project_updated`
- `idx_discussion_comments_discussion_created`

### `0003_schema_hardening.sql`
- **FK coverage indexes (10)**: `idx_project_tasks_creator`, `idx_project_discussions_user`, `idx_discussion_comments_user`, `idx_community_posts_user`, `idx_community_posts_project`, `idx_community_post_comments_user`, `idx_contributions_reviewer`, `idx_bookmarks_project`, `idx_project_activity_actor`, `idx_reports_reporter`.
- **Composite hot-path indexes (6)**: `idx_notifications_user_read`, `idx_projects_public_category_activity`, `idx_contributions_project_created`, `idx_contributions_user_created`, `idx_project_tasks_project_updated`, `idx_project_tasks_assignee_updated`.

### `0004_v1_completion.sql`
- **Additive v1.0 indexes (6)**: `idx_task_comments_task_created`, `idx_task_comments_user`, `idx_project_tasks_milestone`, `idx_projects_archived`, `idx_users_deactivated`, `idx_reports_reporter_target`.

---

## 4. Migration History

Migrations are strictly **additive and forward-only**. Applied migrations are never rewritten.

1. **`0001_initial_schema.sql`** — Core 14 tables, `CHECK` constraints, `UNIQUE` constraints (`COLLATE NOCASE` on `username`, `email`, `slug`), foreign keys, and baseline indexes.
2. **`0002_schema_parity.sql`** — Adds 4 parity tables (`project_activity`, `community_post_reactions`, `community_post_comments`, `password_reset_tokens`), consistent `is_demo` columns across dependent tables, `sessions.last_seen_at`, composite indexes, self-approval triggers, demo account lock triggers, `contributions` UPDATE verification guard, and `is_demo` immutability triggers on `users`, `projects`, and `contributions`.
3. **`0003_schema_hardening.sql`** — Adds 10 missing FK indexes, 6 composite query/sort indexes, `trg_contributions_demo_no_real_verify_insert` (blocking verified demo contribution inserts), and `is_demo` immutability triggers across all 10 remaining `is_demo` tables.
4. **`0004_v1_completion.sql`** — Adds `task_comments`, non-destructive account deactivation (`users.deactivated_at`), project archiving (`projects.archived_at`), join request notes/skills, task-to-milestone linking (`project_tasks.milestone_id`), contribution review decision metadata (`review_status`, `review_note`, `reviewed_at`), 6 indexes, and 2 triggers (`trg_task_comments_demo_no_flip`, `trg_contributions_demo_no_review_update`).

### Later additive platform migrations (0005–0034)

The full schema extends well beyond the starter inventory above:

| Migration range | Added capability |
| --- | --- |
| `0005`–`0010` | Collaboration, project knowledge, community, mentorship, organizations, opportunities, AI/automation and administration. |
| `0011`–`0016` | Professional marketplace, Draftwork Network, extension registry, gaming, Nysor lobby and engineering synchronization. |
| `0017`–`0021` | GitHub identity/OAuth, Gmail OAuth launch tickets, GitHub ecosystem integration and the wider Draftwork ecosystem. |
| `0022`–`0025` | Unified DP/PR/Commerce schema, separately approved legacy currency cleanup, economy hardening and atomic review/reward outbox. |
| `0026`–`0028` | Persistent Academy learning data, AI-authored plans, integrity and usage quotas. |
| `0029` | Initial D1-backed distributed rate-limit bucket schema. |
| `0030` | Row-preserving Academy lesson-session lifecycle rebuild and verified video metadata. |
| `0031` | Hashed, short-lived, single-use realtime WebSocket tickets. |
| `0032` | Exact distributed sliding-window rate-limit event storage. |
| `0033` | Account-scoped personalization preferences. |
| `0034` | Optional private learner-profile snapshot on each generated Academy plan version. |

Use `scripts/d1-provision.mjs --remote --mode=verify-full` and the manual D1 provisioning workflow to inspect the full schema. The historical `verify` mode checks only the original 19-table baseline and must not be used as a full-schema release gate.

---

## 5. Demo Data Rules & Isolation

`database/seed.sql` uses `INSERT OR IGNORE` so it can be re-run safely without duplicates. Every seeded row carries `is_demo = 1`:

| Table | Seeded Rows |
| --- | --- |
| `users` | 6 (`password_hash = NULL`, `email_verified_at = NULL`) |
| `projects` | 6 |
| `project_skills` | 40 |
| `project_members` | 11 |
| `project_tasks` | 9 |
| `project_milestones` | 6 |
| `project_discussions` | 3 |
| `discussion_comments` | 3 |
| `contributions` | 4 (all `self_reported`, `reviewed_by_user_id = NULL`) |
| `community_posts` | 3 |
| `community_post_reactions` | 6 |
| `community_post_comments` | 1 |
| `project_activity` | 5 |

Database-level triggers guarantee that:
- Demo users cannot receive a `password_hash` or `email_verified_at` timestamp.
- Demo contributions (and contributions authored by demo accounts) cannot be inserted or updated to `automatically_verified` or `maintainer_approved`.
- No user (including an author or owner) can self-approve a contribution (`reviewed_by_user_id = user_id` is rejected on INSERT and UPDATE).
- `is_demo` cannot be flipped between `0` and `1` after row creation on any of the 13 `is_demo` tables.
- Real users may react to or comment on seeded demo community posts; their reaction/comment rows are stored with `is_demo = 0`.

---

## 6. Authentication & Session Storage

- **Password hashing**:
  - **Cloudflare Workers (`workers/src/crypto.ts`)**: Web Crypto `PBKDF2-SHA256`, **100,000 iterations**, versioned format (`pbkdf2-sha256$<iterations>$<saltB64>$<hashB64>`), constant-time verification, and `needsRehash()` helper.
  - **Express preview (`server/store.ts`)**: Node `crypto.scrypt`, versioned format (`scrypt$N=<N>,r=<r>,p=<p>$<salt>$<hashHex>`), with automatic legacy hash migration.
- **Session tokens**: 32-byte CSPRNG opaque tokens generated per login/register; **only the SHA-256 hex digest** is persisted in `sessions.token_hash`. Raw tokens are never stored in D1 or `localStorage`.
- **Transport & Cookie `SameSite` Behavior**:
  - Controlled by `SESSION_TRANSPORT` (`bearer`, `cookie`, or `dual`).
  - **Cloudflare Pages same-origin proxy (`functions/api/[[path]].ts`)**: Rewrites `draftwork_session` into first-party `HttpOnly; Secure; SameSite=Lax; Path=/` (stripping `Domain`, `SameSite=None`, and `Partitioned`).
  - **Direct cross-origin Worker / HTTPS Express preview (`COOKIE_SAME_SITE=none`)**: Emits `HttpOnly; Secure; SameSite=None; Partitioned` for iframe/cross-origin sessions.
  - **Local HTTP Express dev**: Emits `HttpOnly; SameSite=Lax`.
- **CSRF & CORS**: Exact origin allowlist (`ALLOWED_ORIGINS`, validated by `src/lib/runtimeConfig.ts`, no wildcards) and `X-Requested-With: Draftwork` check on cookie-authenticated mutations.
- **Reset tokens**: `password_reset_tokens` stores SHA-256 hashes only with `expires_at` and single-use `used_at`.

---

## 7. Known Trade-offs & Feature Support

- **Runtime capability parity**: Machine-readable endpoint inventory lives in `src/lib/apiEndpointRegistry.ts` and live runtime flags are served from `GET /api/capabilities` on both Express and Cloudflare Workers.
- **User skills storage**: Developer skills/interests currently live in `users.skills_json` / `users.interests_json` while project skills are normalized in `project_skills`.
- **GitHub OAuth**: Official OAuth flow uses `/api/github/oauth/start`, `/api/github/oauth/launch`, and `/api/github/oauth/callback` (when `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_TOKEN_ENCRYPTION_KEY` are configured). The legacy `/api/github/callback` route returns explicit `501`.
- **Service Worker & Offline Shell**: `public/sw.js` (registered safely in production HTTPS/localhost builds only) precaches only static offline shell assets (`/offline.html`, `/offline.css`, `/offline.js`, `/manifest.webmanifest`), enforces versioned cache cleanup, and never caches `/api/*`, authenticated requests, or private learner routes.

---

## 8. Local Development, Provisioning, Backup & Recovery

### Local D1 testing
```bash
npx wrangler d1 migrations apply draftwork-db --local
npx wrangler d1 execute draftwork-db --local --file=database/seed.sql
```

### Remote D1 (`9cc4c558-81e7-4e24-bd7c-67262d55850f`) — read-only inspection first

Do not use ad-hoc remote migration or seed commands as part of ordinary development or deployment. The current manual-only workflow and its approval gates are authoritative; see `docs/D1_PROVISIONING_WORKFLOW.md`.

The following commands are **read-only** and may be used to inspect the actual remote state:

```bash
npx wrangler d1 migrations list draftwork-db --remote
node scripts/d1-provision.mjs --remote --mode=inspect
node scripts/d1-provision.mjs --remote --mode=plan-upgrade
node scripts/d1-provision.mjs --remote --mode=verify-full
```

A write requires explicit approval for the exact environment and operation, a verified durable backup and a rehearsed restore. Use the manual `.github/workflows/d1-provision-once.yml` workflow; `migrate` and `seed` require separate approval phrases. Migration `0023_remove_legacy_currencies.sql` also requires its independent destructive-cleanup approval and verified zero-row / foreign-key preconditions. Never infer remote state from the repository's migration files or local CI rehearsal.

### Backup & Recovery
- **Point-in-time recovery (Cloudflare D1 Time Travel)**:
  ```bash
  npx wrangler d1 time-travel info draftwork-db
  npx wrangler d1 time-travel restore draftwork-db --timestamp=<ISO_TIMESTAMP>
  ```
- **Logical SQL export before risky migrations**:
  ```bash
  npx wrangler d1 export draftwork-db --remote --output=backup-$(date +%Y%m%d-%H%M%S).sql
  ```
- Never run `DROP TABLE` or rewrite applied migrations in production. Add the next unused numbered migration after the current latest migration (`0034`), rehearse it locally against seeded data, and update the full-schema verifier. For remote writes, use the manual D1 provisioning workflow only after the read-only plan, durable backup/restore rehearsal, and required approval phrases; do not invoke `wrangler d1 migrations apply --remote` as an ad-hoc release step.
