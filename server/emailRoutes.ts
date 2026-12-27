/**
 * Express preview server email status & auth recovery routes.
 *
 * Uses the exact same shared provider abstraction (src/lib/email.ts) as the
 * Cloudflare Worker so Gmail API (HTTPS) and Resend behave identically.
 *
 * IMPORTANT: By decision, NO preview or local Gmail OAuth callback route is
 * registered on Express. The Gmail OAuth callback lives exclusively on the
 * production Cloudflare Worker:
 *   https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/callback
 */
import type express from 'express';
import type { PreviewStore } from './store.ts';
import {
  buildPasswordResetEmail,
  buildVerificationEmail,
  generateOpaqueToken,
  getEmailProviderHealth,
  resolveEmailConfig,
  sendEmailWithRetry,
  sha256Hex,
  type EmailSendOptions,
} from '../src/lib/email.ts';
import { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema } from '../src/lib/validation.ts';
import { NON_ENUMERATING_RESET_MESSAGE } from '../src/lib/phase5.ts';

interface StoredEmailToken {
  userId: string;
  purpose: 'password_reset' | 'verify_email';
  expiresAtMs: number;
  usedAt: string | null;
}

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_TARGET_LIMIT_PER_HOUR = 3;
const EMAIL_TARGET_WINDOW_MS = 60 * 60 * 1000;
const MAX_TOKENS = 2000;
const MAX_QUOTA_KEYS = 2000;

export interface EmailRoutesOptions extends EmailSendOptions {
  maxTokens?: number;
}

export function registerEmailRoutes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => ReturnType<PreviewStore['resolveSession']>,
  options: EmailRoutesOptions = {},
): void {
  const tokenStore = new Map<string, StoredEmailToken>();
  const targetQuota = new Map<string, number[]>();
  const maxTokens = options.maxTokens ?? MAX_TOKENS;
  const IP_LIMIT_PER_HOUR = 15;

  const checkTargetLimit = (bucketKey: string, maxRequests = EMAIL_TARGET_LIMIT_PER_HOUR): boolean => {
    const nowMs = (options.nowMs ?? Date.now)();
    const cutoff = nowMs - EMAIL_TARGET_WINDOW_MS;
    let stamps = targetQuota.get(bucketKey);
    if (!stamps) {
      if (targetQuota.size >= MAX_QUOTA_KEYS) {
        // Evict stale quota entries first before refusing or dropping oldest
        for (const [k, v] of targetQuota) {
          if (v.every((ts) => ts <= cutoff)) targetQuota.delete(k);
        }
        if (targetQuota.size >= MAX_QUOTA_KEYS) {
          const oldest = targetQuota.keys().next().value;
          if (oldest !== undefined) targetQuota.delete(oldest);
        }
      }
      stamps = [];
      targetQuota.set(bucketKey, stamps);
    }
    const active = stamps.filter((ts) => ts > cutoff);
    if (active.length >= maxRequests) {
      targetQuota.set(bucketKey, active);
      return false;
    }
    active.push(nowMs);
    targetQuota.set(bucketKey, active);
    return true;
  };

  /**
   * Stores a new hashed token only after purging expired/used records.
   * Never evicts valid unexpired tokens belonging to other users.
   */
  const storeToken = (tokenHash: string, entry: StoredEmailToken, nowMs: number): boolean => {
    if (tokenStore.size >= maxTokens) {
      for (const [k, existing] of tokenStore) {
        if (existing.usedAt !== null || existing.expiresAtMs <= nowMs) {
          tokenStore.delete(k);
        }
      }
    }
    if (tokenStore.size >= maxTokens) {
      return false;
    }
    tokenStore.set(tokenHash, entry);
    return true;
  };

  app.get('/api/email/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getEmailProviderHealth(process.env));
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Enter a valid email.' });
      return;
    }

    const emailConfig = resolveEmailConfig(process.env);
    if (!emailConfig.configured) {
      res.json({
        accepted: true,
        emailDeliveryConfigured: false,
        emailProvider: emailConfig.provider,
        message: 'Password reset flow validated. Transactional email delivery is not configured in this preview environment.',
      });
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const clientIp = req.ip || 'unknown';
    const ipBucket = `reset-ip:${await sha256Hex(clientIp)}`;
    const accountBucket = `reset:${await sha256Hex(normalizedEmail)}`;
    const ipAllowed = checkTargetLimit(ipBucket, IP_LIMIT_PER_HOUR);
    const accountAllowed = checkTargetLimit(accountBucket, EMAIL_TARGET_LIMIT_PER_HOUR);

    if (!ipAllowed || !accountAllowed) {
      res.json({
        accepted: true,
        emailDeliveryConfigured: true,
        emailProvider: emailConfig.provider,
        message: NON_ENUMERATING_RESET_MESSAGE,
      });
      return;
    }

    const user = store.findUserByEmail(normalizedEmail);
    const rawToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(rawToken);
    const nowMs = (options.nowMs ?? Date.now)();

    if (user && !user.isDemo && !user.deactivatedAt) {
      const stored = storeToken(
        tokenHash,
        {
          userId: user.id,
          purpose: 'password_reset',
          expiresAtMs: nowMs + PASSWORD_RESET_TTL_MS,
          usedAt: null,
        },
        nowMs,
      );
      if (!stored) {
        res.status(503).json({ error: 'Password reset service is temporarily at capacity. Please try again shortly.' });
        return;
      }
      const emailContent = buildPasswordResetEmail({
        appPublicUrl: emailConfig.appPublicUrl,
        displayName: user.displayName,
        token: rawToken,
      });
      const sendRes = await sendEmailWithRetry(emailConfig, { to: user.email, ...emailContent }, options);
      if (!sendRes.ok) {
        tokenStore.delete(tokenHash);
      }
    }

    res.json({
      accepted: true,
      emailDeliveryConfigured: true,
      emailProvider: emailConfig.provider,
      message: NON_ENUMERATING_RESET_MESSAGE,
    });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reset request.' });
      return;
    }

    const tokenHash = await sha256Hex(parsed.data.token);
    const entry = tokenStore.get(tokenHash);
    const nowMs = (options.nowMs ?? Date.now)();
    if (!entry || entry.purpose !== 'password_reset' || entry.usedAt !== null || entry.expiresAtMs <= nowMs) {
      res.status(400).json({ error: 'This password reset link is invalid or has expired. Request a new link.' });
      return;
    }

    // Reserve atomically before awaiting async password hashing to block concurrent replays
    entry.usedAt = new Date(nowMs).toISOString();
    const result = await store.resetPasswordByUserId(entry.userId, parsed.data.newPassword);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, message: 'Your password has been reset. You can now sign in with your new password.' });
  });

  app.post('/api/auth/request-email-verification', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const emailConfig = resolveEmailConfig(process.env);
    if (!emailConfig.configured) {
      res.status(501).json({
        configured: false,
        provider: emailConfig.provider,
        status: 'email_unconfigured',
        error:
          'Email delivery is not configured yet. Configure Gmail API (EMAIL_PROVIDER=gmail) or Resend (RESEND_API_KEY) before requesting verification emails.',
      });
      return;
    }

    if (user.isDemo || user.deactivatedAt) {
      res.status(403).json({ error: 'Verification emails cannot be sent for this account.' });
      return;
    }
    if (user.emailVerified) {
      res.json({ ok: true, alreadyVerified: true, message: 'Your email address is already verified.' });
      return;
    }

    if (!checkTargetLimit(`verify:${user.id}`)) {
      res.setHeader('Retry-After', '3600');
      res.status(429).json({ error: 'Too many verification emails requested. Please wait before trying again.' });
      return;
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(rawToken);
    const nowMs = (options.nowMs ?? Date.now)();
    const stored = storeToken(
      tokenHash,
      {
        userId: user.id,
        purpose: 'verify_email',
        expiresAtMs: nowMs + EMAIL_VERIFY_TTL_MS,
        usedAt: null,
      },
      nowMs,
    );
    if (!stored) {
      res.status(503).json({ error: 'Verification service is temporarily at capacity. Please try again shortly.' });
      return;
    }

    const emailContent = buildVerificationEmail({
      appPublicUrl: emailConfig.appPublicUrl,
      displayName: user.displayName,
      token: rawToken,
    });
    const sendRes = await sendEmailWithRetry(emailConfig, { to: user.email, ...emailContent }, options);
    if (!sendRes.ok) {
      tokenStore.delete(tokenHash);
      res.status(502).json({ error: sendRes.error ?? 'Failed to send verification email.', provider: emailConfig.provider });
      return;
    }

    res.json({
      ok: true,
      provider: emailConfig.provider,
      message: 'Verification email sent. Check your inbox and spam folder for the single-use link.',
    });
  });

  app.post('/api/auth/verify-email', async (req, res) => {
    const parsed = verifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification request.' });
      return;
    }

    const tokenHash = await sha256Hex(parsed.data.token);
    const entry = tokenStore.get(tokenHash);
    const nowMs = (options.nowMs ?? Date.now)();
    if (!entry || entry.purpose !== 'verify_email' || entry.usedAt !== null || entry.expiresAtMs <= nowMs) {
      res.status(400).json({ error: 'This verification link is invalid or has expired. Request a new verification email.' });
      return;
    }

    const result = store.markEmailVerified(entry.userId);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    entry.usedAt = new Date(nowMs).toISOString();
    res.json({ ok: true, message: 'Your email address has been verified.' });
  });
}
