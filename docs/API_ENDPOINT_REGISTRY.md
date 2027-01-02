# Draftwork API Endpoint Registry & Runtime Parity

Machine-readable source of truth: `src/lib/apiEndpointRegistry.ts`  
Live capability introspection: `GET /api/capabilities`  
Automated verification: `src/lib/apiEndpointRegistry.test.ts` and `workers/src/phase3-parity.test.ts`

## Runtime Parity Summary

| Runtime | Entry Point | Password Hashing | Session Cookie Mode | Ecosystem & Economy |
| --- | --- | --- | --- | --- |
| Express Preview | `npm run dev` (`tsx server.ts`) / `npm start` (`node server.js` compiled via `esbuild`) | Node `crypto.scrypt` (versioned) | `HttpOnly; SameSite=Lax` (HTTP) / `HttpOnly; Secure; SameSite=None; Partitioned` (HTTPS) | Real in-memory preview adapters sharing `src/lib/ecosystemPlatform.ts` & `src/lib/unifiedEconomy.ts` |
| Cloudflare Workers + D1 | `workers/src/index.ts` | Web Crypto `PBKDF2-SHA256` (100k iterations, versioned) | `HttpOnly; Secure; SameSite=None; Partitioned` (or `lax` via `COOKIE_SAME_SITE`) | Persistent D1-backed domain handlers across migrations `0001`–`0034`; D1 batches are used for atomic multi-row writes |
| Cloudflare Pages Proxy | `functions/api/[[path]].ts` | Proxies upstream | Rewrites `draftwork_session` to first-party `HttpOnly; Secure; SameSite=Lax; Path=/` | Fail-closed: requires env `DRAFTWORK_API_ORIGIN` allowlisted in `ALLOWED_UPSTREAM_ORIGINS` (returns `503` otherwise) |

## Authentication Metadata

The registry's `auth` field describes the broad route contract, not a substitute for handler authorization:

| Value | Meaning |
| --- | --- |
| `public` | The route is intentionally callable without an authenticated account. |
| `user` | The route requires an authenticated account. |
| `mod` / `admin` | The route requires the corresponding elevated platform role. |
| `webhook` | The route authenticates a provider callback or signed webhook. |
| `mixed` | A broad route group contains both intentionally public reads and authenticated actions. Each concrete handler must enforce its own access policy and resource-level authorization. |

Do not infer that every route under a `mixed` prefix is public. Tests verify that known mixed groups are explicitly marked rather than misleadingly describing the entire prefix as public or authenticated.

## D1-Backed Domain Implementations

The Worker implementation is not limited to the core project API. Domain handlers persist their authoritative records in D1 where the required migration is present:

| Domain | Worker implementation | Schema / availability boundary |
| --- | --- | --- |
| Network | `workers/src/network.ts` | Migration `0012_v5_draftwork_network.sql`; includes profiles, discovery, connections, blocks, direct messages, Spaces, channels, events and reports. Missing schema returns an explicit `501 migration_pending` response after authorization checks. |
| Extensions and cloud-workspace metadata | `workers/src/v6.ts` | Migration `0013`; arbitrary uploaded extension code is not executed inside Draftwork Core. External compute remains unconfigured. |
| GitHub identity and ecosystem | `workers/src/github.ts`, `workers/src/githubEcosystem.ts` | OAuth and encrypted account-token persistence depend on migrations `0017`–`0020` plus provider secrets and callback configuration. |
| Community, mentorship, organizations, opportunities and automation | `workers/src/v3.ts`, `workers/src/ecosystem.ts` | D1-backed where the relevant `0008`–`0010` schema exists; legacy v3 routes deliberately return structured migration-pending responses when it does not. |
| Economy | `workers/src/economy.ts`, `workers/src/dpService.ts` | Migrations `0022`–`0025`; append-only ledger, idempotency and atomic reward/outbox safeguards. |
| Academy | `workers/src/academy.ts` | Migrations `0026`–`0030`; learner plans, progress, submissions, study sessions and quotas. AI providers and YouTube metadata remain separately configured capabilities. |
| Realtime | `workers/src/realtime.ts`, `workers/src/realtimeDo.ts` | Ticket schema `0031`; exact distributed rate-limit events `0032`. Durable Objects remain disabled until the binding and deployment migration are enabled. |
| Personalization | Authenticated route in `workers/src/index.ts` | Account-scoped persistence via migration `0033`. |

Repository implementations and migration rehearsals do not prove that a remote production D1 database has applied the relevant schema or that the deployed Worker contains the same code. Verify the remote `d1_migrations` ledger, Worker deployment and bindings independently.

## Capability-Gated & Worker-Only Integrations

These endpoints never fabricate fake success data. When unconfigured or running outside the Cloudflare Workers + D1 runtime, they return structured `503` JSON with `{ error, code, capability, configured: false }` (or `200` capability metadata on `GET /api/github/capabilities` and `GET /api/capabilities`):

- `GET /api/email/gmail/oauth/start` — Worker-only OAuth launch ticket (callback `/api/email/gmail/oauth/callback` requires migration `0018`).
- `POST /api/admin/email/test` — Requires configured `EMAIL_PROVIDER` (`gmail` or `resend`) and credentials.
- `GET/POST /api/github/{profile,repositories,activity,analytics,github-projects,notifications,organizations,import-project}` and `/api/projects/:slug/github` — Require encrypted token storage on Workers + D1 (migrations `0019`/`0020`).
- `GET /api/github/callback` — Deprecated legacy alias (explicit `501`); canonical callback is `/api/github/oauth/callback`.

## Required Environment Variables (Externalized)

No personal email addresses, staging URLs, or production hostnames are hardcoded in `wrangler.toml`, `server.ts`, `functions/api/[[path]].ts`, or `src/config/brand.ts`.

- **Worker / Express**: `ENVIRONMENT`, `ALLOWED_ORIGINS`, `APP_PUBLIC_URL`, `EMAIL_PROVIDER`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `GMAIL_REDIRECT_URI`, `GITHUB_OAUTH_CALLBACK_URI`, `TRUST_PROXY`.
- **Pages Function Proxy**: `DRAFTWORK_API_ORIGIN`, `ALLOWED_UPSTREAM_ORIGINS`, `ENVIRONMENT`.
- **Frontend Brand (optional)**: `VITE_BRAND_NAME`, `VITE_BRAND_SHORT_NAME`, `VITE_CONTACT_EMAIL`, `VITE_GITHUB_URL`.

See `.env.example` for the complete list of variable names.

## Service Worker & Offline Fallback

- Registered strictly in production builds on secure contexts (`HTTPS` or `localhost`) via `src/lib/registerServiceWorker.ts`.
- `public/sw.js` (`draftwork-shell-v3`) precaches only public offline shell assets (`/offline.html`, `/offline.css`, `/offline.js`, `/manifest.webmanifest`).
- Inline styles were moved to `public/offline.css` for strict CSP compliance.
- Requests to `/api/*`, requests bearing `Authorization` headers, and private app routes (`/admin`, `/wallet`, `/settings`, `/notifications`, `/network`, `/academy/mentor`, `/verify-email`, `/reset-password`) always bypass the service worker cache.
