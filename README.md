# Draftwork

Draftwork is a project-centred collaborative developer ecosystem for taking work from idea to team to verified contribution history:

`IDEA → PROJECT → COLLABORATORS → TEAM → DEVELOPMENT → CONTRIBUTIONS → VERIFIED EXPERIENCE`

## Architecture

- **Frontend**: React 19, Vite 8, Tailwind CSS v4, TypeScript, React Router (`src/`).
- **Production Backend**: Cloudflare Workers (`workers/src/`) + **Cloudflare D1** (`draftwork-db`, ID `9cc4c558-81e7-4e24-bd7c-67262d55850f`, binding `DB`). Worker name: `draftwork-api`.
- **Preview Fallback Backend**: Express (`server.ts`, `server/store.ts`, `server/seedData.ts`) running on port 3000 with matching API contracts, validation, and privacy checks.
- **Database Migrations**: Additive forward-only SQL migrations in `database/migrations/` (`0001`–`0004`) plus idempotent `is_demo = 1` seed data in `database/seed.sql`.

## Key Features (v1.0)

- **Accounts & Security**: Registration, login, PBKDF2-SHA256 (100,000 iterations on Workers) password hashing, hashed opaque sessions (in-memory bearer cross-origin or `HttpOnly; Secure; SameSite=None; Partitioned` cookies), change password (revokes other sessions), sign out everywhere, non-destructive account deactivation, open-redirect sanitization on `?next=`, and honest email/GitHub integration status.
- **Project Lifecycle**: Create projects without a GitHub repository (Level 1 Idea → Level 2 Active → Level 3 Established), edit metadata/guidelines/visibility/repo URL, non-destructive archive/restore, draft privacy, and owner/maintainer/member RBAC.
- **Team Collaboration**: Join requests with motivation note & skills, request withdrawal, maintainer role management & member removal (owner protected), tasks with full editing/deletion/comments/milestone links, roadmap milestones with honest linked-task progress (`X/Y completed`), discussions with edit/delete/replies, and moderation reporting with duplicate suppression.
- **Contributions**: Self-reported logging with optional evidence URL, maintainer approval or rejection with review note, strict DB triggers blocking self-approval and demo contribution verification.
- **Discovery & Workspace**: Paginated `/discover` with URL-synced multi-facet filters, global `/search` (projects, developers, discussions, community posts), `/dashboard` (pending join requests for owners & maintainers, upcoming milestones, tasks, bookmarks, contributions), `/notifications`, `/community` (category tabs, search, reactions, replies, inline edit/delete/report), and `/settings`.

## Deferred Services & Known Limits

- **R2**, **KV**, and **Durable Objects** are intentionally deferred. Production runs on Workers + D1 only.
- **Rate limiting** is currently per-isolate in memory; configure Cloudflare WAF Rate Limiting Rules before public launch.
- **GitHub OAuth**: `/api/github/status` reports configuration state and `/api/github/callback` returns `501` until OAuth credentials and callback exchange are enabled.
- **Transactional Email**: Password reset and email verification stay honestly marked unconfigured until `RESEND_API_KEY` is wired.

## Development & Verification

```bash
# Start preview dev server (Express + Vite on port 3000)
npm run dev

# Build production frontend bundle
npm run build

# Type check
npm run lint

# Run all automated test suites (lib, Worker D1, Express parity, D1 provisioning)
npm run test:all
```

## Documentation

- `docs/D1_PROVISIONING_WORKFLOW.md` — Manual, approval-gated GitHub Actions D1 provisioning sequence (including applying `0004_v1_completion.sql` on top of `0001`–`0003`).
- `docs/DATABASE_ARCHITECTURE.md` — Complete 19-table D1 schema, foreign keys, indexes, triggers, and backup/recovery commands.
- `docs/CLOUDFLARE_SETUP.md` — Cloudflare Workers deployment settings, optional secrets, and deferred bindings.

<!-- CI verification trigger: lockfile synchronization -->
