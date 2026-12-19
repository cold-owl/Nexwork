# Draftwork — Operations, Backup, Migration & Security Guide

**Last updated:** 2026-12-19  
**Production frontend:** Cloudflare Pages (`https://draftwork-ewr.pages.dev`)  
**Production API:** Cloudflare Worker (`draftwork-api`: `https://draftwork-api.saikiadhrishit.workers.dev`)  
**Production database:** Cloudflare D1 (`draftwork-db`, binding `DB`)

---

## 1. Current Database Baseline

- **Applied in production:** Migrations `0001`–`0004` (19 tables).
- **Created & verified locally (NOT applied to production yet):**
  - `0005_phase2_collaboration.sql` (invitations, task dependencies, watchers, assignment history, discussion reactions, onboarding, review history)
  - `0006_phase3_knowledge.sql` (documents, ADRs, RFCs, changelog, task templates, R2 attachment metadata)
  - `0007_phase4_5_6_platform.sql` (OAuth states/identities, GitHub repos/links/webhooks, email verification tokens, audit logs, notification/coordination preferences, async updates, external webhooks)
  - `0008_v3_community_mentorship.sql` (topic subscriptions, bookmarks, post revisions, accepted answers, post tags, mentorship profiles/requests/goals/sessions, learning plans/resources)
  - `0009_v3_orgs_opportunities.sql` (organizations, org members/teams/announcements/projects, opportunities, applications, consent-based talent discovery)
  - `0010_v3_ai_automation_admin.sql` (AI usage logs, project automations/executions, hashed API keys, platform notices, account restrictions, search analytics events)

---

## 2. Backup & Recovery Procedure

Before applying any additive migration (`0005`–`0010`) to production:

1. Export a full logical backup of D1:
   ```bash
   wrangler d1 export draftwork-db --remote --output=backups/draftwork-pre-v3-$(date +%Y%m%d).sql
   ```
2. Verify the exported SQL file is non-empty and contains expected table definitions.
3. Keep backups outside the Git repository (never commit production data dumps).
4. Record the current Worker version ID before deploying:
   ```bash
   wrangler deployments list
   ```
5. Recovery drill: verify D1 Time Travel restore point or test restoring the export into a temporary local SQLite database:
   ```bash
   sqlite3 /tmp/restore-check.db < backups/draftwork-pre-v3-YYYYMMDD.sql
   ```

---

## 3. Validating & Applying Migrations `0005`–`0010`

1. Run local migration verification tests first:
   ```bash
   node --test scripts/migrations-2-6.test.mjs
   node --test scripts/migrations-3-0.test.mjs
   node --test scripts/d1-provision.test.mjs
   ```
2. Apply migrations sequentially against a **staging** D1 database first, never directly to production without staging verification.
3. Only after explicit approval and verified backup, apply to production via Wrangler:
   ```bash
   wrangler d1 migrations apply draftwork-db --remote
   ```
4. Update `scripts/d1-provision.mjs` baseline table/migration assertions **in the same approved change** once `0005`–`0010` are applied in production.

---

## 4. Content Security Policy (CSP) Rollout Guide

Start with `Content-Security-Policy-Report-Only` on Cloudflare Pages (`_headers`) before enforcing:

```text
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
font-src 'self' https://fonts.gstatic.com;
img-src 'self' data: https:;
connect-src 'self' https://draftwork-api.saikiadhrishit.workers.dev;
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
```

Verify zero legitimate browser violations (especially Three.js canvas, fonts, and API fetches) before switching from Report-Only to enforced mode. Note: Vite dev / preview hosts differ from production Pages.

Additional baseline security headers recommended on Pages:
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`

---

## 5. Secrets & External Integrations Checklist

Configure secrets via `wrangler secret put` (never commit values to `wrangler.toml` or `.env`):
- `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` (optional; AI endpoints honestly return `501` unconfigured when absent)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`
- `RESEND_API_KEY`
- `TURNSTILE_SECRET_KEY` (with public `TURNSTILE_SITE_KEY` on frontend if enabled)
- `R2_BUCKET` binding in `wrangler.toml` for binary attachments

---

## 6. PWA & Offline Fallback Note

- `/manifest.webmanifest`, `/offline.html`, and `/sw.js` are provided as a safe offline-fallback foundation.
- **No `/api/*` responses or authenticated user data are ever cached** by `/sw.js`.
- Binary app icons (`192x192`, `512x512`) and service-worker registration in `src/main.tsx` are intentionally deferred until brand icon assets are approved so installability prompts remain honest.

---

## 7. Local Developer Setup & Pre-Deploy Checklist

```bash
npm install
npm run lint          # tsc --noEmit
npm run test:all      # unit tests + D1 provision baseline tests
node --test scripts/migrations-2-6.test.mjs
node --test scripts/migrations-3-0.test.mjs
npx tsx --test server/v3.test.ts
npm run build         # Vite production build
```

Verify before syncing `cold-owl/Nexwork` and deploying:
- All automated checks above pass.
- Manual desktop + 375px mobile checks in light and dark themes.
- Keyboard checks (`Cmd/Ctrl+K` Command Palette, `Escape`, workspace tabs).
- No secrets or local backups are committed.
