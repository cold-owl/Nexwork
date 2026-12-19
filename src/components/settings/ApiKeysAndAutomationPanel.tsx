import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { ALLOWED_API_KEY_SCOPES } from '../../lib/v3AiAutomation';
import { Button } from '../ui/Button';

interface ApiKeyItem {
  id: string;
  label: string;
  keyPrefix: string;
  scopes: string[];
  revokedAt: string | null;
  createdAt: string;
}

export function ApiKeysAndAutomationPanel() {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [label, setLabel] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['read:projects']);
  const [onceKey, setOnceKey] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<string, string> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [kRes, hRes] = await Promise.all([
      apiRequest<{ keys: ApiKeyItem[] }>('/api/api-keys').catch(() => ({ keys: [] })),
      apiRequest<Record<string, string>>('/api/integrations/health').catch(() => null),
    ]);
    setKeys(kRes.keys);
    if (hRes) setHealth(hRes);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setOnceKey(null);
    try {
      const res = await apiRequest<{ plaintextKeyOnce: string; warning: string }>('/api/api-keys', {
        method: 'POST',
        body: JSON.stringify({ label, scopes: selectedScopes }),
      });
      setOnceKey(res.plaintextKeyOnce);
      setMsg(res.warning);
      setLabel('');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'API key creation unavailable on this environment.');
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await apiRequest(`/api/api-keys/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not revoke API key.');
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink">Public API keys &amp; integration health</h2>
        <p className="text-xs text-ink-muted">Keys are SHA-256 hashed before storage. Plaintext is shown once on creation.</p>
      </div>

      <form onSubmit={handleCreate} className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key label (e.g. Local CLI)"
            className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
          />
          <Button type="submit" size="sm" variant="primary">Generate scoped key</Button>
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-ink-secondary">
          {ALLOWED_API_KEY_SCOPES.map((scope) => (
            <label key={scope} className="inline-flex items-center gap-1.5 font-mono">
              <input
                type="checkbox"
                checked={selectedScopes.includes(scope)}
                onChange={() =>
                  setSelectedScopes((prev) =>
                    prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
                  )
                }
                className="accent-ink"
              />
              {scope}
            </label>
          ))}
        </div>
      </form>

      {onceKey ? (
        <div className="rounded-md border border-line-strong bg-canvas-subtle p-3 space-y-1">
          <p className="text-xs text-ink font-medium">Copy your key now (shown once):</p>
          <p className="font-mono text-xs text-ink break-all select-all">{onceKey}</p>
        </div>
      ) : null}
      {msg ? <p className="text-xs text-ink-secondary">{msg}</p> : null}

      {keys.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line pt-2 text-xs">
          {keys.map((k) => (
            <li key={k.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-medium text-ink">{k.label}</span>{' '}
                <span className="font-mono text-ink-muted">{k.keyPrefix}…</span>
                <span className="text-ink-muted"> · {k.scopes.join(', ')}</span>
                {k.revokedAt ? <span className="ml-2 font-mono text-ink-muted">(revoked)</span> : null}
              </div>
              {!k.revokedAt ? (
                <Button size="sm" variant="ghost" onClick={() => handleRevoke(k.id)}>Revoke</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {health ? (
        <div className="pt-3 border-t border-line space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">External integrations</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs font-mono">
            {Object.entries(health).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between rounded border border-line px-2.5 py-1.5">
                <span className="text-ink-secondary truncate">{k}</span>
                <span className={v === 'configured' ? 'text-ink font-semibold' : 'text-ink-muted'}>{v}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
