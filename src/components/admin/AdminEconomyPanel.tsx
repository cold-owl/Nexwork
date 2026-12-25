import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { formatDp } from '../../lib/unifiedEconomy';
import { Button } from '../ui/Button';

interface AdminEconomyOverview {
  totals: {
    activeWallets: number;
    totalEntries: number;
    totalEarned: number;
    totalSpent: number;
    totalMigrated: number;
    netSupply: number;
  };
  policies: Array<{
    key: string;
    label: string;
    sourceSystem: string;
    minDp: number;
    maxDp: number;
    defaultDp: number;
    dailyCap: number;
    weeklyCap: number;
    active: boolean;
  }>;
  fraudSignals: Array<{
    id: string;
    user_id: string;
    signal_type: string;
    severity: string;
    source_system: string;
    detail: string;
    created_at: string;
  }>;
  migrationBatches: Array<{
    id: string;
    mode: string;
    status: string;
    users_snapshotted: number;
    total_dp_projected: number;
    total_dp_migrated: number;
    created_at: string;
  }>;
}

export function AdminEconomyPanel({ isAdmin }: { isAdmin: boolean }) {
  const [data, setData] = useState<AdminEconomyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);

  const [adjUsername, setAdjUsername] = useState('');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [previewScenario, setPreviewScenario] = useState<'conservative' | 'balanced' | 'generous'>('balanced');

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdminEconomyOverview>('/api/admin/economy/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unified economy admin requires migration 0022.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/admin/economy/adjust', {
        method: 'POST',
        body: JSON.stringify({
          username: adjUsername.trim(),
          amount: Number.parseInt(adjAmount, 10),
          reason: adjReason.trim(),
          idempotencyKey: `adm-adj:${adjUsername.trim()}:${Date.now()}`,
        }),
      });
      setNotice(`Recorded audited DP adjustment for @${adjUsername.trim()}.`);
      setAdjUsername('');
      setAdjAmount('');
      setAdjReason('');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const handleReconcile = async () => {
    setReconcileResult(null);
    try {
      const res = await apiRequest<{ checkedUsers: number; driftCount: number; allInSync: boolean }>(
        '/api/admin/economy/reconcile',
      );
      setReconcileResult(
        res.allInSync
          ? `All ${res.checkedUsers} wallet(s) reconciled with 0 drift.`
          : `Drift detected on ${res.driftCount} of ${res.checkedUsers} wallet(s).`,
      );
    } catch (err) {
      setReconcileResult(err instanceof Error ? err.message : 'Reconciliation unavailable.');
    }
  };

  const handlePreviewMigration = async () => {
    setNotice(null);
    try {
      const res = await apiRequest<{ batchId: string; usersSnapshotted: number; totals: { projectedTotalDp: number } }>(
        '/api/admin/economy/migration/preview',
        {
          method: 'POST',
          body: JSON.stringify({ scenarioId: previewScenario }),
        },
      );
      setNotice(
        `Dry-run preview ${res.batchId} saved (${res.usersSnapshotted} user(s), projected ${formatDp(res.totals.projectedTotalDp)}). Live execution remains gated.`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Preview failed.');
    }
  };

  if (!isAdmin) {
    return (
      <div className="rounded-lg border border-line bg-surface p-6 text-sm text-ink-secondary">
        Administrator privileges are required to manage the unified Draftwork Points economy.
      </div>
    );
  }

  if (loading) return <p className="text-sm text-ink-muted">Loading unified economy controls…</p>;
  if (error) {
    return (
      <div className="rounded-lg border border-line bg-surface p-6 space-y-2">
        <h2 className="text-sm font-semibold text-ink">Unified economy awaiting migration 0022</h2>
        <p className="text-xs text-ink-secondary">{error}</p>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      {notice ? (
        <div className="rounded-md border border-line-strong bg-surface px-4 py-2.5 text-xs text-ink">{notice}</div>
      ) : null}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          ['Active wallets', data.totals.activeWallets.toLocaleString()],
          ['Total DP earned', formatDp(data.totals.totalEarned)],
          ['Total DP spent', formatDp(data.totals.totalSpent)],
          ['Legacy migrated', formatDp(data.totals.totalMigrated)],
          ['Net circulating DP', formatDp(data.totals.netSupply)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-md border border-line bg-surface p-4">
            <p className="text-[11px] text-ink-muted">{label}</p>
            <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" onClick={handleReconcile}>
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Reconcile all wallets
        </Button>
        {reconcileResult ? <span className="text-xs font-mono text-ink-secondary">{reconcileResult}</span> : null}
      </div>

      <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
        <h3 className="text-sm font-semibold text-ink">Audited DP adjustment</h3>
        <form onSubmit={handleAdjust} className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input
            required
            placeholder="username"
            value={adjUsername}
            onChange={(e) => setAdjUsername(e.target.value)}
            className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink font-mono"
          />
          <input
            required
            type="number"
            placeholder="+/- DP amount"
            value={adjAmount}
            onChange={(e) => setAdjAmount(e.target.value)}
            className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink font-mono"
          />
          <input
            required
            minLength={8}
            placeholder="Audit reason (min 8 chars)"
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
            className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink"
          />
          <Button type="submit" size="sm" variant="primary">Apply adjustment</Button>
        </form>
      </section>

      <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
        <h3 className="text-sm font-semibold text-ink">Gated legacy conversion preview (read-only)</h3>
        <p className="text-xs text-ink-secondary">
          Snapshots legacy DWC, GP, and NP balances without altering any user DP balance. Live execution requires an explicit server-side approval phrase.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={previewScenario}
            onChange={(e) => setPreviewScenario(e.target.value as 'conservative' | 'balanced' | 'generous')}
            className="h-9 px-2.5 text-xs rounded-md border border-line bg-canvas text-ink"
          >
            <option value="conservative">Conservative (DWC 1:1, GP 10:1, NP 10:1)</option>
            <option value="balanced">Balanced (DWC 1:1, GP 20:1, NP 5:1)</option>
            <option value="generous">Generous (DWC 1:1, GP 5:1, NP 2:1)</option>
          </select>
          <Button size="sm" variant="secondary" onClick={handlePreviewMigration}>
            Run dry-run snapshot
          </Button>
        </div>
        {data.migrationBatches.length > 0 ? (
          <div className="divide-y divide-line border-t border-line pt-2 text-xs font-mono">
            {data.migrationBatches.slice(0, 5).map((b) => (
              <div key={b.id} className="py-2 flex flex-wrap justify-between gap-2 text-ink-secondary">
                <span>{b.id} · {b.mode} · {b.status}</span>
                <span>{b.users_snapshotted} users · proj {formatDp(b.total_dp_projected)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
        <h3 className="text-sm font-semibold text-ink inline-flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4 text-ink-muted" aria-hidden="true" />
          Open anti-farming &amp; fraud signals ({data.fraudSignals.length})
        </h3>
        {data.fraudSignals.length === 0 ? (
          <p className="text-xs text-ink-muted">No open fraud signals.</p>
        ) : (
          <div className="divide-y divide-line text-xs">
            {data.fraudSignals.map((f) => (
              <div key={f.id} className="py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-ink">{f.signal_type} ({f.severity}) — {f.detail}</span>
                <span className="font-mono text-ink-muted">{f.source_system}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
