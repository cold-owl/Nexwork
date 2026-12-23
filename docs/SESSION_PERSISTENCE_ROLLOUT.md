# Persistent browser sessions (dual transport)

Draftwork's frontend and API currently use different origins:

- Frontend: `https://draftwork-ewr.pages.dev`
- API: `https://draftwork-api.saikiadhrishit.workers.dev`

The frontend keeps bearer tokens in JavaScript memory only. That is intentional from a storage-security perspective, but a full page reload clears the token. The Worker already supports a dual transport: a Secure, HttpOnly, seven-day session cookie plus the existing in-memory bearer fallback.

## Safe rollout order

1. Deploy the Worker from this revision first. Its `wrangler.toml` sets `SESSION_TRANSPORT = "dual"`. Use the Cloudflare Worker deployment process for `draftwork-api`; do not change GitHub OAuth settings or secrets.
2. Verify `GET /api/health` reports `sessionTransport: "dual"`.
3. In Cloudflare Pages, set the production build environment variable `VITE_SESSION_TRANSPORT=dual` for `draftwork-ewr`, then trigger a production rebuild/deploy.
4. Sign in once, reload the page, and confirm the account remains signed in.
5. Verify logout clears the cookie and the session is no longer accepted. Also test a private/incognito browser and a second browser before considering rollout complete.

## Security and compatibility notes

- The cookie is HttpOnly, Secure, Path=/, and Max-Age=604800.
- Because `pages.dev` and `workers.dev` are cross-site, the current Worker emits `SameSite=None; Partitioned` (CHIPS). Browser support and third-party-cookie policies vary, so test the target browsers.
- The Worker keeps bearer fallback in dual mode. Do not switch to cookie-only as part of this rollout.
- Mutating cookie-authenticated requests must include the existing `X-Requested-With: Draftwork` header and a permitted Origin. The frontend API client already adds this header.
- If cookie restoration fails in a browser, do not disable CSRF checks or store session tokens in localStorage. Prefer moving the API to a custom domain sharing the frontend's registrable domain, then use a same-site cookie.
- Do not paste or commit Cloudflare API tokens, OAuth secrets, session tokens, or refresh tokens.

This configuration change does not itself deploy the Worker or alter the Cloudflare Pages environment. The order above is deliberate to avoid deploying a cookie-credentialed frontend against a bearer-only Worker.
