# Cloudflare Infrastructure & Deployment Setup

Draftwork is architected to deploy on **Cloudflare Workers**, **D1**, **R2**, **KV**, **Durable Objects** (Phase 5 real-time presence), and **Turnstile**.

In the AI Studio preview environment, `server.ts` runs an Express API on port 3000 with matching route contracts and server-side validation so every interactive flow works end-to-end without requiring Cloudflare credentials during design and review.

## 1. Provision Cloudflare resources

```bash
wrangler d1 create draftwork-db
wrangler r2 bucket create draftwork-assets
wrangler kv namespace create CACHE
```

Copy the returned `database_id` and KV `id` into `wrangler.toml`.

## 2. Apply schema migrations and sample seed

```bash
wrangler d1 migrations apply draftwork-db --remote
# Optional sample dataset for staging/local verification (flagged is_demo = 1):
wrangler d1 execute draftwork-db --local --file=database/seed.sql
```

## 3. Configure server-side secrets

Never commit secrets or prefix them with `VITE_`. Set them via Wrangler (or Settings -> Secrets in preview):

```bash
wrangler secret put SESSION_SECRET
wrangler secret put TURNSTILE_SECRET_KEY
wrangler secret put GITHUB_CLIENT_ID
wrangler secret put GITHUB_CLIENT_SECRET
```

### GitHub OAuth app configuration
- **Callback URL**: `<APP_URL>/api/github/callback`
- Until configured, the platform displays an honest setup notice and remains fully usable without GitHub.

### Cloudflare Turnstile
- Register a widget in the Cloudflare dashboard and provide `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`.
- Server endpoints verify Turnstile tokens on `/api/auth/register`, `/api/auth/login`, and `/api/projects` before persisting writes when enabled.

## 4. R2 upload policy
- Validate MIME types and file sizes on the Worker before writing.
- Keep private project attachments behind signed Worker-mediated downloads; only explicitly public avatars and banners should be cached publicly.

## 5. Current prototype boundaries
- Real-time collaboration via Durable Objects (`ProjectPresenceDO`) is scaffolded as a Phase 5 stub returning `501`.
- Email verification and password recovery generate real server-side flows and show a clear delivery notice until a transactional email provider secret is configured.
