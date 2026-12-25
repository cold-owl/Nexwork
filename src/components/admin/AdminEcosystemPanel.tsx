import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';

interface EcosystemReportRow {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string;
  status: string;
  resolutionNote: string;
  reporterUsername: string;
  createdAt: string;
}

interface ReputationLedgerRow {
  id: string;
  username: string;
  entryType: string;
  category: string;
  sourceType: string;
  sourceId: string;
  amount: number;
  reason: string;
  reversesEntryId: string | null;
  createdAt: string;
}

export function AdminEcosystemPanel({ isAdmin }: { isAdmin: boolean }) {
  const [reports, setReports] = useState<EcosystemReportRow[]>([]);
  const [ledger, setLedger] = useState<ReputationLedgerRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reverseTargetId, setReverseTargetId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const repRes = await apiRequest<{ reports: EcosystemReportRow[] }>(`/api/admin/ecosystem/reports${qs}`);
      setReports(repRes.reports ?? []);
      if (isAdmin) {
        const ldgRes = await apiRequest<{ entries: ReputationLedgerRow[] }>('/api/admin/ecosystem/reputation-ledger');
        setLedger(ldgRes.entries ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ecosystem moderation queue.');
    }
  }, [isAdmin, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleReportStatus = async (reportId: string, status: 'reviewing' | 'resolved' | 'dismissed') => {
    setNotice(null);
    try {
      await apiRequest(`/api/admin/ecosystem/reports/${encodeURIComponent(reportId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
      setNotice(`Report marked ${status}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update report.');
    }
  };

  const handleReverse = async (entryId: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/admin/ecosystem/reputation/${encodeURIComponent(entryId)}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      setReverseTargetId(null);
      setReverseReason('');
      await load();
      setNotice('Compensating reversal recorded in the immutable reputation ledger.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to reverse entry.');
    }
  };

  return (
    <div className="space-y-8">
      {notice ? <div className="border border-line bg-surface rounded-md px-4 py-2.5 text-sm text-ink">{notice}</div> : null}
      {error ? <div className="border border-line bg-surface rounded-md px-4 py-2.5 text-sm text-danger">{error}</div> : null}

      <section className="border border-line bg-surface rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Ecosystem reports &amp; challenge disputes</h3>
            <p className="text-xs text-ink-muted">Challenges, submissions, rewards, guilds, opportunities, and collaboration roles.</p>
          </div>
          <select
            aria-label="Filter ecosystem reports"
            className="rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="reviewing">Reviewing</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </div>

        {reports.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">No ecosystem reports in this queue.</p>
        ) : (
          <div className="divide-y divide-line">
            {reports.map((r) => (
              <div key={r.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <p className="text-xs font-mono text-ink-muted">
                    {r.targetType} · {r.targetId} · reported by @{r.reporterUsername} · <span className="uppercase text-ink">{r.status}</span>
                  </p>
                  <p className="text-sm text-ink">{r.reason}</p>
                  {r.details ? <p className="text-xs text-ink-secondary">{r.details}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <Button size="sm" variant="secondary" onClick={() => handleReportStatus(r.id, 'reviewing')}>Reviewing</Button>
                  <Button size="sm" onClick={() => handleReportStatus(r.id, 'resolved')}>Resolve</Button>
                  <Button size="sm" variant="ghost" onClick={() => handleReportStatus(r.id, 'dismissed')}>Dismiss</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {isAdmin ? (
        <section className="border border-line bg-surface rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-line">
            <h3 className="text-sm font-semibold text-ink">Reputation ledger (append-only)</h3>
            <p className="text-xs text-ink-muted">Admin-only audited compensating reversals. Original rows are never mutated or deleted.</p>
          </div>
          {ledger.length === 0 ? (
            <p className="p-5 text-sm text-ink-muted">No reputation ledger entries recorded yet.</p>
          ) : (
            <div className="divide-y divide-line">
              {ledger.map((entry) => (
                <div key={entry.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-mono text-ink">
                        @{entry.username} · {entry.category} ·{' '}
                        <span className="font-semibold">{entry.amount > 0 ? `+${entry.amount}` : entry.amount} rep</span>
                        {' '}({entry.entryType})
                      </p>
                      <p className="text-ink-secondary">{entry.reason}</p>
                    </div>
                    {entry.entryType === 'award' ? (
                      <Button size="sm" variant="danger" onClick={() => setReverseTargetId(entry.id)}>
                        Reverse
                      </Button>
                    ) : null}
                  </div>
                  {reverseTargetId === entry.id ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-2">
                      <input
                        className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
                        placeholder="Audit reason for compensating reversal (min 8 chars)..."
                        value={reverseReason}
                        onChange={(e) => setReverseReason(e.target.value)}
                      />
                      <Button size="sm" onClick={() => handleReverse(entry.id)}>Confirm reversal</Button>
                      <Button size="sm" variant="ghost" onClick={() => setReverseTargetId(null)}>Cancel</Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
