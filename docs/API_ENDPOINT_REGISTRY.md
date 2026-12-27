# Draftwork API Endpoint Registry & Runtime Parity

Machine-readable source of truth: `src/lib/apiEndpointRegistry.ts`  
Live capability introspection: `GET /api/capabilities`  
Automated verification: `src/lib/apiEndpointRegistry.test.ts` and `workers/src/phase3-parity.test.ts`

## Runtime Parity Summary

| Runtime | Entry Point | Password Hashing | Session Cookie Mode | Ecosystem & Economy |
| --- | --- | --- | --- | --- |
| Express Preview | `npm run dev` (`tsx server.ts`) / `npm start` (`node server.js` compiled via `esbuild`) | Node `crypto.scrypt` (versioned) | `HttpOnly; SameSite=Lax` (HTTP) / `HttpOnly; Secure; SameSite=None; Partitioned` (HTTPS) | Real in-memory preview adapters sharing `src/lib/ecosystemPlatform.ts` & `src/lib/unifiedEconomy.ts` |
| Cloudflare Workers + D1 | `workers/src/index.ts` | Web Crypto `PBKDF2-SHA256` (100k iterations, versioned) | `HttpOnly; Secure; SameSite=None; Partitioned` (or `lax` via `COOKIE_SAME_SITE`) | Persistent D1 tables (migrations `0021`–`0025`) with atomic `db.batch()` & conditional SQL guards |
| Cloudflare Pages Proxy | `functions/api/[[path]].ts` | Proxies upstream | Rewrites `draftwork_session` to first-party `HttpOnly; Secure; SameSite=Lax; Path=/` | Fail-closed: requires env `DRAFTWORK_API_ORIGIN` allowlisted in `ALLOWED_UPSTREAM_ORIGINS` (returns `503` otherwise) |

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
- `public/sw.js` (`draftwork-shell-v2`) precaches only public offline shell assets (`/offline.html`, `/offline.css`, `/offline.js`, `/manifest.webmanifest`).
- Inline styles were moved to `public/offline.css` for strict CSP compliance.
- Requests to `/api/*`, requests bearing `Authorization` headers, and private app routes (`/admin`, `/wallet`, `/settings`, `/notifications`, `/network`, `/academy/mentor`, `/verify-email`, `/reset-password`) always bypass the service worker cache.
