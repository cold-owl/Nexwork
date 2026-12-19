import { useEffect, useState } from 'react';
import { BRAND_CONFIG } from '../config/brand';
import { apiRequest } from '../services/api';
import type { IntegrationStatus } from '../types/domain';
import { LinkButton } from '../components/ui/Button';

export function AboutPage() {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);

  useEffect(() => {
    apiRequest<IntegrationStatus>('/api/config/integrations')
      .then(setStatus)
      .catch(() => {});
  }, []);

  return (
    <div className="max-w-[820px] mx-auto px-5 md:px-8 py-14 lg:py-20 space-y-12">
      <div>
        <p className="text-xs font-mono text-ink-muted">About {BRAND_CONFIG.name}</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink">
          A serious place to turn ideas into maintained technology.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-ink-secondary">
          {BRAND_CONFIG.name} brings together project discovery, team formation, lightweight task and milestone coordination, technical discussions, and evidence-backed contribution histories. Existing GitHub repositories are welcome — and completely optional for new ideas.
        </p>
      </div>

      <section className="border-t border-line pt-8 space-y-4">
        <h2 className="text-lg font-semibold text-ink">Infrastructure &amp; readiness</h2>
        <p className="text-sm text-ink-secondary">
          Production targets Cloudflare Workers and D1 (relational SQL). Object storage (R2), edge caching (KV), Turnstile, email delivery, GitHub OAuth, and Durable Objects remain deferred until configured. Current live environment status:
        </p>
        {status ? (
          <dl className="divide-y divide-line border-y border-line text-sm">
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">Active API runtime</dt>
              <dd className="font-mono text-xs text-ink">{status.runtime}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">Database</dt>
              <dd className="font-mono text-xs text-ink">{status.database}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">GitHub OAuth</dt>
              <dd className="font-mono text-xs text-ink">
                {status.githubOAuthConfigured ? 'Configured' : 'Not configured yet'}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">Cloudflare Turnstile</dt>
              <dd className="font-mono text-xs text-ink">
                {status.turnstileConfigured ? 'Configured' : 'Not configured yet'}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">Email verification delivery</dt>
              <dd className="font-mono text-xs text-ink">
                {status.emailDeliveryConfigured ? 'Configured' : 'Not configured yet'}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-ink-secondary">Real-time presence (Durable Objects)</dt>
              <dd className="font-mono text-xs text-ink-muted">Deferred</dd>
            </div>
          </dl>
        ) : (
          <p className="text-xs font-mono text-ink-muted">Checking backend status...</p>
        )}
      </section>

      <div className="flex gap-3">
        <LinkButton to="/discover">Explore projects</LinkButton>
        <LinkButton to="/projects/create" variant="secondary">Start a project</LinkButton>
      </div>
    </div>
  );
}

export function SimpleDocumentPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: string;
  sections: Array<{ heading: string; body: string }>;
}) {
  return (
    <div className="max-w-[760px] mx-auto px-5 md:px-8 py-14 lg:py-20 space-y-10">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary">{intro}</p>
      </div>
      <div className="space-y-8 border-t border-line pt-8">
        {sections.map((s) => (
          <section key={s.heading}>
            <h2 className="text-base font-semibold text-ink">{s.heading}</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{s.body}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
