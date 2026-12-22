import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import {
  validateCloudGuardrails,
  type CloudProviderDescriptor,
} from '../lib/ecoCloud';
import { Button, LinkButton } from '../components/ui/Button';
import { SkeletonRow } from '../components/ui/StateViews';

interface ProvidersResponse {
  providers: CloudProviderDescriptor[];
  controlPlaneOnly: boolean;
  note: string;
}

const STATUS_LABELS: Record<CloudProviderDescriptor['status'], string> = {
  unconfigured: 'Unconfigured',
  connected: 'Env detected · adapter pending',
  deferred_licensing: 'Deferred · licensing required',
};

const METERING_LABELS: Record<
  CloudProviderDescriptor['meteringDimensions'][number],
  string
> = {
  cpu_minutes: 'CPU minutes',
  ram_gb_minutes: 'RAM GB-min',
  gpu_minutes: 'GPU minutes',
  storage_gb_days: 'Persistent storage GB-days',
  egress_gb: 'Network egress GB',
};

const PROTOCOL_LABELS: Record<CloudProviderDescriptor['accessProtocol'], string> = {
  https_ide: 'Browser IDE over HTTPS',
  https_guacamole: 'Browser desktop (Guacamole)',
  job_api: 'Isolated job API',
};

const ENVIRONMENT_PHASE_LABELS = {
  linux_dev_container: 'Phase 1 · Linux first',
  linux_desktop: 'Phase 1 · Linux first',
  cpu_compute: 'Phase 2 · External compute',
  gpu_compute: 'Phase 2 · External GPU',
  windows_workstation: 'Phase 3 · Commercial licensing',
} as const;

export default function CloudPage() {
  const { user } = useAuth();
  const [data, setData] = useState<ProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Interactive cost-guardrail planner (sent to real POST /api/cloud/workspaces endpoint)
  const [environmentKind, setEnvironmentKind] =
    useState<CloudProviderDescriptor['environmentKind']>('linux_dev_container');
  const [maxSessionMinutes, setMaxSessionMinutes] = useState(120);
  const [idleAutoShutdownMinutes, setIdleAutoShutdownMinutes] = useState(20);
  const [storageQuotaGb, setStorageQuotaGb] = useState(10);
  const [hardCreditCap, setHardCreditCap] = useState(200);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    updatePageSeo({
      title: 'Draftwork Cloud',
      description:
        'Linux-first browser development environments, remote desktops, and metered CPU/GPU compute control plane with mandatory spending limits and idle auto-shutdown.',
      path: '/cloud',
    });
  }, []);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiRequest<ProvidersResponse>('/api/cloud/providers');
      setData(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to check cloud provider status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProviders();
  }, [loadProviders]);

  const guardrailCheck = useMemo(
    () =>
      validateCloudGuardrails({
        maxSessionMinutes,
        idleAutoShutdownMinutes,
        storageQuotaGb,
        hardCreditCap,
        unlimitedPlan: false,
      }),
    [maxSessionMinutes, idleAutoShutdownMinutes, storageQuotaGb, hardCreditCap],
  );

  // Illustrative planning bounds only (not billed; no provider is connected yet)
  const estimatedPolicyRange = useMemo(() => {
    const computeRate =
      environmentKind === 'gpu_compute'
        ? 4
        : environmentKind === 'linux_desktop'
          ? 2
          : environmentKind === 'windows_workstation'
            ? 3
            : 1;
    const maxSessionUnits = Math.ceil((maxSessionMinutes / 60) * 10 * computeRate);
    const storageMonthlyUnits = storageQuotaGb * 2;
    return {
      maxSessionUnits,
      storageMonthlyUnits,
      boundedByCap: Math.min(maxSessionUnits + storageMonthlyUnits, hardCreditCap),
    };
  }, [environmentKind, maxSessionMinutes, storageQuotaGb, hardCreditCap]);

  const handleValidateAndRequest = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitMessage(null);
    if (!guardrailCheck.ok) {
      setSubmitMessage({ tone: 'warn', text: guardrailCheck.errors[0] });
      return;
    }
    if (!user) {
      setSubmitMessage({
        tone: 'info',
        text: 'Sign in to test workspace guardrail requests against the control plane.',
      });
      return;
    }
    setSubmitBusy(true);
    try {
      await apiRequest('/api/cloud/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          environmentKind,
          maxSessionMinutes,
          idleAutoShutdownMinutes,
          storageQuotaGb,
          hardCreditCap,
          unlimitedPlan: false,
        }),
      });
      setSubmitMessage({
        tone: 'info',
        text: 'Request accepted by control plane.',
      });
    } catch (err) {
      setSubmitMessage({
        tone: 'info',
        text:
          err instanceof Error
            ? err.message
            : 'Workspace provisioning is disabled until an external compute provider is connected.',
      });
    } finally {
      setSubmitBusy(false);
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16 space-y-10">
      <header className="max-w-3xl pb-8 border-b border-line">
        <p className="text-xs font-medium text-ink-muted">Infrastructure control plane</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">
          Draftwork Cloud
        </h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary max-w-[65ch]">
          Browser-based Linux development environments, remote desktops, and metered compute designed to lower hardware barriers. Control-plane metadata stays separate from compute workers, with mandatory idle shutdown and hard spending limits before any session can start.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
          <span>Unlimited plans: prohibited</span>
          <span aria-hidden="true">·</span>
          <span>Storage metered separately</span>
          <span aria-hidden="true">·</span>
          <Link to="/credits" className="text-accent hover:text-accent-hover inline-flex items-center gap-1">
            Credits ledger (DWC)
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
      </header>

      <div
        role="note"
        className="border border-line bg-canvas-subtle rounded-lg px-4 py-3.5 flex items-start gap-2.5 text-xs text-ink-secondary"
      >
        <Info className="w-4 h-4 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-ink font-medium">Control-plane preview — no live compute connected.</strong>{' '}
          {data?.note ??
            'Draftwork never simulates running containers, remote desktops, or GPU jobs. External compute providers (Coder, Apache Guacamole, or metered job runners) must be configured and approved before provisioning activates.'}
        </p>
      </div>

      {/* Live provider registry */}
      <section aria-labelledby="cloud-providers-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="cloud-providers-heading" className="text-xl font-semibold tracking-tight text-ink">
              Provider adapters
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Live readiness reported by <span className="font-mono text-xs text-ink">/api/cloud/providers</span>. Linux dev containers and Linux desktops are the first implementation targets.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={loadProviders} disabled={loading}>
            Refresh status
          </Button>
        </div>

        {loadError ? (
          <p className="text-sm text-warn border border-line rounded-lg bg-surface p-5">{loadError}</p>
        ) : loading ? (
          <div className="border border-line rounded-lg bg-surface divide-y divide-line">
            {[1, 2, 3].map((i) => (
              <div key={i} className="p-5 space-y-2">
                <SkeletonRow className="h-4 w-1/3" />
                <SkeletonRow className="h-3.5 w-2/3" />
              </div>
            ))}
          </div>
        ) : (
          <div className="border border-line rounded-lg bg-surface divide-y divide-line">
            {(data?.providers ?? []).map((provider) => (
              <article key={provider.id} className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="min-w-0 max-w-2xl space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <h3 className="text-sm font-semibold text-ink">{provider.name}</h3>
                    <span className="text-ink-muted" aria-hidden="true">·</span>
                    <span className="text-ink-muted">{ENVIRONMENT_PHASE_LABELS[provider.environmentKind]}</span>
                    <span className="text-ink-muted" aria-hidden="true">·</span>
                    <span
                      className={`font-medium ${
                        provider.status === 'connected'
                          ? 'text-ok'
                          : provider.status === 'deferred_licensing'
                            ? 'text-ink-muted'
                            : 'text-warn'
                      }`}
                    >
                      {STATUS_LABELS[provider.status]}
                    </span>
                  </div>
                  <p className="text-sm text-ink-secondary leading-relaxed">{provider.note}</p>
                  <p className="text-xs text-ink-muted">
                    Access: {PROTOCOL_LABELS[provider.accessProtocol]} · Isolation: {provider.isolationModel}
                  </p>
                  <p className="text-xs text-ink-muted">
                    Metered dimensions: {provider.meteringDimensions.map((d) => METERING_LABELS[d]).join(' · ')}
                  </p>
                </div>
                <div className="shrink-0 text-xs font-mono text-ink-muted md:text-right">
                  <p>{provider.configured ? 'configured' : 'provisioning off'}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Guardrail Policy Planner */}
      <section aria-labelledby="cloud-guardrails-heading" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-4 border-t border-line">
        <form onSubmit={handleValidateAndRequest} className="lg:col-span-7 border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 id="cloud-guardrails-heading" className="text-base font-semibold text-ink">
                Workspace policy &amp; spending limits
              </h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Every workspace request is validated server-side against hard safety limits before reaching any compute provider. Submitting here calls the real control-plane endpoint and never charges credits.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="cloud-env-kind" className="block text-xs font-medium text-ink-secondary mb-1">
              Environment type
            </label>
            <select
              id="cloud-env-kind"
              value={environmentKind}
              onChange={(e) => setEnvironmentKind(e.target.value as CloudProviderDescriptor['environmentKind'])}
              className="w-full h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
            >
              <option value="linux_dev_container">Linux development environment (Coder)</option>
              <option value="linux_desktop">Linux remote desktop (Apache Guacamole)</option>
              <option value="cpu_compute">Metered CPU batch compute</option>
              <option value="gpu_compute">Metered GPU compute</option>
              <option value="windows_workstation">Windows remote workstation (deferred licensing)</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-ink-secondary">Idle auto-shutdown (5–120 min)</span>
              <input
                type="number"
                min={5}
                max={120}
                value={idleAutoShutdownMinutes}
                onChange={(e) => setIdleAutoShutdownMinutes(Number(e.target.value))}
                className="w-full h-9 px-3 bg-canvas border border-line rounded-md text-ink tabular-nums"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-ink-secondary">Max session duration (15–720 min)</span>
              <input
                type="number"
                min={15}
                max={720}
                value={maxSessionMinutes}
                onChange={(e) => setMaxSessionMinutes(Number(e.target.value))}
                className="w-full h-9 px-3 bg-canvas border border-line rounded-md text-ink tabular-nums"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-ink-secondary">Persistent storage quota (1–100 GB)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={storageQuotaGb}
                onChange={(e) => setStorageQuotaGb(Number(e.target.value))}
                className="w-full h-9 px-3 bg-canvas border border-line rounded-md text-ink tabular-nums"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-ink-secondary">Hard spending cap (10–5,000 DWC)</span>
              <input
                type="number"
                min={10}
                max={5000}
                value={hardCreditCap}
                onChange={(e) => setHardCreditCap(Number(e.target.value))}
                className="w-full h-9 px-3 bg-canvas border border-line rounded-md text-ink tabular-nums"
              />
            </label>
          </div>

          {!guardrailCheck.ok ? (
            <ul className="text-xs text-warn space-y-1" role="alert">
              {guardrailCheck.errors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {user ? (
              <Button type="submit" size="sm" disabled={submitBusy || !guardrailCheck.ok}>
                {submitBusy ? 'Checking control plane…' : 'Test workspace request'}
              </Button>
            ) : (
              <LinkButton to="/login?next=/cloud" size="sm" variant="secondary">
                Sign in to test request
              </LinkButton>
            )}
            <span className="text-xs text-ink-muted">No charges or VMs are started while providers are unconfigured.</span>
          </div>

          {submitMessage ? (
            <p
              role="status"
              className={`text-xs pt-2 border-t border-line ${
                submitMessage.tone === 'warn' ? 'text-warn' : 'text-ink-secondary'
              }`}
            >
              {submitMessage.text}
            </p>
          ) : null}
        </form>

        <aside className="lg:col-span-5 space-y-5">
          <section className="border border-line bg-surface rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink">Transparent cost envelope (planning estimate)</h3>
            <p className="text-xs text-ink-secondary leading-relaxed">
              Final metered rates are locked only when an external compute provider is connected and approved. These illustrative bounds show how spending caps prevent surprise bills.
            </p>
            <dl className="divide-y divide-line border-t border-line text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-ink-secondary">Single max session (est.)</dt>
                <dd className="font-mono text-ink tabular-nums">~{estimatedPolicyRange.maxSessionUnits} DWC</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-ink-secondary">Persistent storage ({storageQuotaGb} GB / mo est.)</dt>
                <dd className="font-mono text-ink tabular-nums">~{estimatedPolicyRange.storageMonthlyUnits} DWC</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-ink-secondary">Hard cutoff ceiling</dt>
                <dd className="font-mono font-medium text-ink tabular-nums">{hardCreditCap} DWC</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-ink-secondary">Idle auto-shutdown</dt>
                <dd className="font-mono text-ink tabular-nums">{idleAutoShutdownMinutes} min</dd>
              </div>
            </dl>
          </section>

          <section className="border-t border-line pt-4 text-xs text-ink-secondary space-y-2 leading-relaxed">
            <h3 className="text-xs font-semibold text-ink">Safety &amp; architecture boundaries</h3>
            <p>Cloudflare Workers &amp; D1 hold control-plane state only — never arbitrary containers or untrusted user processes.</p>
            <p>Draftwork Credits (DWC) cannot create negative balances or silently spend on background jobs without explicit user approval.</p>
            <p>Windows remote workstations remain deferred until proper commercial licensing is approved.</p>
          </section>
        </aside>
      </section>
    </div>
  );
}
