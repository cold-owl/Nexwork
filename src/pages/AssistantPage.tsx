import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { AI_CAPABILITY_REGISTRY, AI_SAFEGUARDS, type AiCapabilitySpec } from '../lib/v3AiAutomation';
import { updatePageSeo } from '../lib/seo';
import { Button } from '../components/ui/Button';
import { SafeMarkdown } from '../components/ui/SafeMarkdown';

const MAX_PROMPT_LENGTH = 12000;

const EXAMPLE_PROMPTS: Record<AiCapabilitySpec['group'], string> = {
  'Project Planning': 'We are building an open-source CLI that validates SQLite migrations in CI before deploy. Help tighten our initial scope and propose 3 starter milestones.',
  'Documentation & Decisions': 'Compare using SQLite/D1 versus hosted PostgreSQL for an early-stage developer collaboration tool with under 5,000 monthly active users.',
  'Discovery & Onboarding': 'Translate: "Find beginner-friendly TypeScript or Rust developer tools projects actively accepting contributors this month."',
  'Review & Summaries': 'Summarize the key architectural trade-offs and open questions from this RFC draft:\n\n[Paste draft text here]',
};

interface AiStatusResponse {
  configured: boolean;
  provider: string | null;
  model: string | null;
  message: string;
}

interface AiExecuteResponse {
  configured: boolean;
  status: string;
  provider: string;
  model: string;
  taskId: string;
  taskLabel: string;
  output: string;
  reviewRequired: boolean;
  generatedAt: string;
}

export default function AssistantPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [selected, setSelected] = useState<AiCapabilitySpec>(AI_CAPABILITY_REGISTRY[0]);
  const [promptText, setPromptText] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [projectSlug, setProjectSlug] = useState('');
  const [result, setResult] = useState<AiExecuteResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    updatePageSeo({
      title: 'AI Engineering Assistant',
      description: 'Optional, provider-independent engineering assistance with privacy guardrails and human review.',
    });
    apiRequest<AiStatusResponse>('/api/ai/status').then(setStatus).catch(() => null);
  }, []);

  const groups = ['Project Planning', 'Documentation & Decisions', 'Discovery & Onboarding', 'Review & Summaries'] as const;

  const handleRun = async () => {
    if (!user) {
      setErrorMessage('Sign in to invoke AI capabilities.');
      return;
    }
    if (promptText.trim().length < 3) {
      setErrorMessage('Enter a prompt of at least 3 characters.');
      return;
    }
    if (selected.requiresProjectContext && !projectSlug.trim()) {
      setErrorMessage('This capability requires a project slug before it can run.');
      return;
    }
    if (selected.requiresProjectContext && !authorized) {
      setErrorMessage('Authorize sharing the selected project context before running this capability.');
      return;
    }
    setRunning(true);
    setErrorMessage(null);
    setResult(null);
    setCopied(false);
    try {
      const response = await apiRequest<AiExecuteResponse>('/api/ai/execute', {
        method: 'POST',
        body: JSON.stringify({
          taskId: selected.id,
          prompt: promptText.trim(),
          includePrivateContext: selected.requiresProjectContext,
          authorizedByUser: selected.requiresProjectContext && authorized,
          projectSlug: selected.requiresProjectContext ? projectSlug.trim() : undefined,
        }),
      });
      setResult(response);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleCopy = async () => {
    if (!result?.output) return;
    try {
      await navigator.clipboard.writeText(result.output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="pb-6 border-b border-line space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">AI Engineering Assistant</h1>
        <p className="text-sm text-ink-secondary max-w-2xl">
          Optional provider-independent workspace covering 20 engineering workflows. All drafts require human review and no responses are fabricated when a provider is unconfigured.
        </p>
        <p className="font-mono text-xs text-ink-muted">
          Status: {status?.configured ? `Configured (${status.provider}${status.model ? ` · ${status.model}` : ''})` : 'Not configured'} — {status?.message ?? 'Checking server configuration…'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-4">
          {groups.map((group) => (
            <section key={group} className="space-y-1.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">{group}</h2>
              <div className="rounded-lg border border-line bg-surface divide-y divide-line">
                {AI_CAPABILITY_REGISTRY.filter((c) => c.group === group).map((cap) => (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => {
                      setSelected(cap);
                      setAuthorized(false);
                      setProjectSlug('');
                      setErrorMessage(null);
                      setResult(null);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left transition-colors ${
                      selected.id === cap.id ? 'bg-canvas-subtle' : 'hover:bg-canvas-subtle'
                    }`}
                  >
                    <p className="text-sm font-medium text-ink">{cap.label}</p>
                    <p className="text-xs text-ink-muted">{cap.description}</p>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="lg:col-span-7 space-y-5">
          <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-ink">{selected.label}</h2>
              <p className="text-xs text-ink-secondary">{selected.description}</p>
              <p className="font-mono text-[11px] text-ink-muted">
                Rate limit: {selected.maxRequestsPerHour}/hr · Human review required before publish
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-ink-muted">Tip: press Ctrl/⌘ + Enter to run.</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setPromptText(EXAMPLE_PROMPTS[selected.group]);
                      setErrorMessage(null);
                    }}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    Insert example
                  </button>
                  {promptText ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPromptText('');
                        setResult(null);
                        setErrorMessage(null);
                      }}
                      className="text-ink-muted hover:text-ink cursor-pointer"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
              <textarea
                rows={5}
                maxLength={MAX_PROMPT_LENGTH}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !running) {
                    e.preventDefault();
                    void handleRun();
                  }
                }}
                placeholder="Describe your goal, draft text, or question for review…"
                className="w-full rounded-md border border-line bg-canvas p-3 text-sm text-ink placeholder:text-ink-muted"
              />
              <div className="flex justify-end font-mono text-[11px] text-ink-muted tabular-nums">
                {promptText.length.toLocaleString()} / {MAX_PROMPT_LENGTH.toLocaleString()}
              </div>
            </div>
            {selected.requiresProjectContext ? (
              <div className="space-y-2 rounded-md border border-line bg-canvas-subtle p-3 text-xs text-ink-secondary">
                <p className="font-medium text-ink">Project context is required for this capability.</p>
                <p>Only the selected project's summary, description, getting-started guide, recent tasks and milestones are sent. Membership is verified by the server.</p>
                <input
                  type="text"
                  value={projectSlug}
                  onChange={(e) => {
                    setProjectSlug(e.target.value);
                    setAuthorized(false);
                  }}
                  placeholder="Required project slug"
                  className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-mono text-ink placeholder:text-ink-muted"
                  aria-label="Required project slug"
                />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="accent-ink" />
                  I authorize sending this project's selected context to the configured server-side AI provider
                </label>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="primary" size="sm" disabled={running || !user || (selected.requiresProjectContext && (!projectSlug.trim() || !authorized))} onClick={handleRun}>
                {running ? 'Generating…' : 'Run capability'}
              </Button>
              {!user ? (
                <span className="text-xs text-ink-secondary">
                  <Link to="/login?next=/assistant" className="text-accent hover:underline font-medium">
                    Sign in
                  </Link>{' '}
                  to run AI capabilities.
                </span>
              ) : null}
            </div>
            {errorMessage ? (
              <div role="alert" className="rounded-md border border-danger/30 bg-canvas-subtle p-3 text-xs font-mono text-danger">
                {errorMessage}
              </div>
            ) : null}
            {result ? (
              <div className="rounded-md border border-line bg-canvas p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
                  <p className="font-mono text-[11px] text-ink-muted">
                    {result.taskLabel} · {result.model} · Draft (human review required)
                  </p>
                  <Button type="button" variant="secondary" size="sm" onClick={handleCopy}>
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <SafeMarkdown content={result.output} />
              </div>
            ) : null}
          </section>

          <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Mandatory Safeguards</h2>
            <ul className="space-y-1.5 text-xs text-ink-secondary">
              {AI_SAFEGUARDS.map((rule) => (
                <li key={rule}>• {rule}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
