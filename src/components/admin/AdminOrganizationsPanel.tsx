import { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';
import type { AdminOrganizationRow } from './types';

const PAGE_SIZE = 25;

export function AdminOrganizationsPanel() {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [organizations, setOrganizations] = useState<AdminOrganizationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(offset));
      const res = await apiRequest<{
        organizations: AdminOrganizationRow[];
        total?: number;
      }>(`/api/admin/organizations?${params.toString()}`);
      setOrganizations(res.organizations ?? []);
      setTotal(res.total ?? (res.organizations?.length ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load organizations.');
    } finally {
      setLoading(false);
    }
  }, [query, offset]);

  useEffect(() => {
    const timer = window.setTimeout(loadOrganizations, 180);
    return () => window.clearTimeout(timer);
  }, [loadOrganizations]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    setOffset(0);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder="Search organization name or slug…"
            aria-label="Search organizations"
            className="w-full rounded-md border border-line bg-surface pl-9 pr-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink-muted"
          />
        </div>
        <span className="text-xs font-mono text-ink-muted tabular-nums">{total} organizations</span>
      </div>

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}

      <div className="rounded-lg border border-line bg-surface overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-ink-muted font-mono">
              <th className="py-2.5 px-4">Organization</th>
              <th className="py-2.5 px-3">Type</th>
              <th className="py-2.5 px-3 text-right">Members</th>
              <th className="py-2.5 px-3 text-right">Teams</th>
              <th className="py-2.5 px-3 text-right">Projects</th>
              <th className="py-2.5 px-4 text-right">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-8 px-4 text-center text-ink-muted">
                  Loading organizations…
                </td>
              </tr>
            ) : organizations.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 px-4 text-center text-ink-muted">
                  No organizations match your search.
                </td>
              </tr>
            ) : (
              organizations.map((org) => (
                <tr key={org.id} className="hover:bg-surface-muted/40">
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-ink">{org.name}</div>
                    <div className="font-mono text-ink-muted">/{org.slug}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-ink-secondary whitespace-nowrap">
                    {org.orgType.replace(/_/g, ' ')}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tabular-nums">{org.memberCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tabular-nums">{org.teamCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tabular-nums">{org.projectCount}</td>
                  <td className="py-2.5 px-4 text-right font-mono text-ink-muted whitespace-nowrap tabular-nums">
                    {org.createdAt ? org.createdAt.slice(0, 10) : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > PAGE_SIZE ? (
        <div className="flex items-center justify-between text-xs text-ink-muted">
          <span className="font-mono tabular-nums">
            Showing {offset + 1}–{Math.min(offset + organizations.length, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            >
              Previous
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={offset + PAGE_SIZE >= total || loading}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
