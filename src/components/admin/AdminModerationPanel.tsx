import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';
import type { CoreReportRow, NetworkReportRow } from './types';

interface AdminModerationPanelProps {
  onDataChanged: () => void;
}

export function AdminModerationPanel({ onDataChanged }: AdminModerationPanelProps) {
  const [subTab, setSubTab] = useState<'core' | 'network' | 'marketplace'>('core');
  const [coreStatusFilter, setCoreStatusFilter] = useState<string>('');
  const [coreReports, setCoreReports] = useState<CoreReportRow[]>([]);
  const [coreTotal, setCoreTotal] = useState<number>(0);
  const [networkReports, setNetworkReports] = useState<NetworkReportRow[]>([]);
  const [disputes, setDisputes] = useState<Array<{ id: string; targetType?: string; reason?: string; status?: string; createdAt?: string }>>([]);
  const [marketplaceNote, setMarketplaceNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMarketplaceNote(null);
    try {
      const coreQuery = coreStatusFilter
        ? `/api/admin/reports?status=${encodeURIComponent(coreStatusFilter)}&limit=50`
        : '/api/admin/reports?limit=50';
      const [coreRes, netRes, dispRes] = await Promise.all([
        apiRequest<{ reports: CoreReportRow[]; total?: number }>(coreQuery).catch(() => ({ reports: [], total: 0 })),
        apiRequest<{ reports: NetworkReportRow[] }>('/api/network/admin/reports').catch(() => ({ reports: [] })),
        apiRequest<{ disputes?: Array<{ id: string; targetType?: string; reason?: string; status?: string; createdAt?: string }> }>('/api/admin/disputes').catch((err) => {
          setMarketplaceNote(err instanceof Error ? err.message : 'Marketplace dispute API unavailable in this runtime.');
          return { disputes: [] };
        }),
      ]);
      setCoreReports(coreRes.reports ?? []);
      setCoreTotal(coreRes.total ?? (coreRes.reports?.length ?? 0));
      setNetworkReports(netRes.reports ?? []);
      setDisputes(dispRes.disputes ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load moderation queues.');
    } finally {
      setLoading(false);
    }
  }, [coreStatusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateCoreStatus = async (id: string, status: 'reviewing' | 'resolved' | 'dismissed') => {
    setBusyId(id);
    setFeedback(null);
    setError(null);
    try {
      await apiRequest(`/api/admin/reports/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setFeedback(`Report updated to ${status}.`);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update report status.');
    } finally {
      setBusyId(null);
    }
  };

  const resolveNetworkReport = async (id: string, status: 'resolved' | 'dismissed') => {
    setBusyId(id);
    setFeedback(null);
    setError(null);
    try {
      await apiRequest(`/api/network/admin/reports/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          note: status === 'resolved' ? 'Resolved by platform moderator.' : 'Dismissed after review.',
        }),
      });
      setFeedback(`Network safety report ${status}.`);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resolve Network report.');
    } finally {
      setBusyId(null);
    }
  };

  const openCoreCount = coreReports.filter((r) => r.status === 'open' || r.status === 'reviewing').length;
  const openNetCount = networkReports.filter((r) => r.status === 'open' || r.status === 'reviewing').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'core' as const, label: 'Platform reports', count: openCoreCount },
            { id: 'network' as const, label: 'Network safety', count: openNetCount },
            { id: 'marketplace' as const, label: 'Marketplace disputes', count: disputes.length },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                subTab === tab.id
                  ? 'bg-surface-muted text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
              <span className="ml-1.5 font-mono tabular-nums text-ink-muted">{tab.count}</span>
            </button>
          ))}
        </div>
        {subTab === 'core' ? (
          <div className="flex items-center gap-2">
            <select
              value={coreStatusFilter}
              onChange={(e) => setCoreStatusFilter(e.target.value)}
              aria-label="Filter platform reports by status"
              className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-ink"
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="reviewing">Reviewing</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <span className="text-xs font-mono text-ink-muted tabular-nums">{coreTotal} total</span>
          </div>
        ) : null}
      </div>

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {feedback ? <p role="status" className="text-xs font-mono text-ink-secondary">{feedback}</p> : null}

      {loading ? (
        <div className="rounded-lg border border-line bg-surface p-8 text-center text-xs text-ink-muted">
          Loading moderation queues…
        </div>
      ) : subTab === 'core' ? (
        <div className="rounded-lg border border-line bg-surface overflow-hidden">
          {coreReports.length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-muted">
              {coreStatusFilter ? `No platform reports with status "${coreStatusFilter}".` : 'No platform reports submitted yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {coreReports.map((r) => {
                const targetType = r.reported_type ?? r.reportedType ?? 'item';
                const targetId = r.reported_id ?? r.reportedId ?? '—';
                const reporter = r.reporter_username ?? r.reporterUsername ?? 'anonymous';
                const created = r.created_at ?? r.createdAt ?? '';
                const isOpen = r.status === 'open' || r.status === 'reviewing';
                return (
                  <li key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1 min-w-0">
                      <div className="font-mono text-ink-muted">
                        {targetType} · {targetId} · by @{reporter}
                        {created ? ` · ${created.slice(0, 10)}` : ''}
                      </div>
                      <p className="text-sm text-ink">{r.reason}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-ink-muted pr-1">{r.status}</span>
                      {isOpen ? (
                        <>
                          {r.status === 'open' ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId === r.id}
                              onClick={() => updateCoreStatus(r.id, 'reviewing')}
                            >
                              Review
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === r.id}
                            onClick={() => updateCoreStatus(r.id, 'resolved')}
                          >
                            Resolve
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyId === r.id}
                            onClick={() => updateCoreStatus(r.id, 'dismissed')}
                          >
                            Dismiss
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : subTab === 'network' ? (
        <div className="rounded-lg border border-line bg-surface overflow-hidden">
          {networkReports.length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-muted">No Draftwork Network safety reports pending.</p>
          ) : (
            <ul className="divide-y divide-line">
              {networkReports.map((r) => (
                <li key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1 min-w-0">
                    <div className="font-mono text-ink-muted">
                      {r.targetType} · {r.targetId} · {r.createdAt.slice(0, 10)}
                    </div>
                    <p className="text-sm font-medium text-ink">{r.reason}</p>
                    {r.details ? <p className="text-ink-secondary">{r.details}</p> : null}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-ink-muted pr-1">{r.status}</span>
                    {r.status === 'open' || r.status === 'reviewing' ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyId === r.id}
                          onClick={() => resolveNetworkReport(r.id, 'resolved')}
                        >
                          Resolve
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyId === r.id}
                          onClick={() => resolveNetworkReport(r.id, 'dismissed')}
                        >
                          Dismiss
                        </Button>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface overflow-hidden">
          {marketplaceNote ? (
            <p className="p-6 text-xs text-ink-secondary">{marketplaceNote}</p>
          ) : disputes.length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-muted">No marketplace disputes currently recorded.</p>
          ) : (
            <ul className="divide-y divide-line">
              {disputes.map((d) => (
                <li key={d.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-mono text-ink-muted">{d.targetType ?? 'dispute'} · {d.id}</div>
                    <p className="text-sm text-ink mt-0.5">{d.reason ?? 'Dispute under review'}</p>
                  </div>
                  <span className="font-mono text-ink-muted">{d.status ?? 'open'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
