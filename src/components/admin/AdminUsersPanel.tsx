import { useCallback, useEffect, useState } from 'react';
import { Search, Shield, RotateCcw, Ban } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';
import type { AccountRestrictionRow, AdminUserRow } from './types';

interface AdminUsersPanelProps {
  currentUserId: string;
  isAdmin: boolean;
  onDataChanged: () => void;
}

export function AdminUsersPanel({ currentUserId, isAdmin, onDataChanged }: AdminUsersPanelProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [restrictions, setRestrictions] = useState<AccountRestrictionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [restrictTarget, setRestrictTarget] = useState<AdminUserRow | null>(null);
  const [restrictReason, setRestrictReason] = useState('');
  const [restrictType, setRestrictType] = useState<'posting_paused' | 'suspended'>('posting_paused');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      params.set('limit', '50');
      const res = await apiRequest<{
        users: AdminUserRow[];
        total?: number;
        restrictions?: AccountRestrictionRow[];
      }>(`/api/admin/users?${params.toString()}`);
      setUsers(res.users ?? []);
      setTotal(res.total ?? (res.users?.length ?? 0));
      setRestrictions(res.restrictions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load accounts.');
    } finally {
      setLoading(false);
    }
  }, [query, roleFilter, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(loadUsers, 180);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  const activeRestrictionFor = (userId: string) =>
    restrictions.find((r) => r.userId === userId && !r.restoredAt) ?? null;

  const handleRoleChange = async (userId: string, role: string) => {
    setBusyId(userId);
    setFeedback(null);
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      setFeedback(`Updated account role to ${role}.`);
      await loadUsers();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update account role.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestrictSubmit = async () => {
    if (!restrictTarget) return;
    if (restrictReason.trim().length < 8) {
      setError('Moderation reason must be at least 8 characters.');
      return;
    }
    setBusyId(restrictTarget.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(restrictTarget.id)}/restrict`, {
        method: 'POST',
        body: JSON.stringify({ reason: restrictReason.trim(), restrictionType: restrictType }),
      });
      setFeedback(`Applied ${restrictType.replace('_', ' ')} restriction to @${restrictTarget.username}.`);
      setRestrictTarget(null);
      setRestrictReason('');
      await loadUsers();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restrict account.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (user: AdminUserRow) => {
    setBusyId(user.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(user.id)}/restore`, {
        method: 'POST',
      });
      setFeedback(`Restored @${user.username} to full standing.`);
      await loadUsers();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore account.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search username, display name, or email…"
            aria-label="Search accounts"
            className="w-full rounded-md border border-line bg-surface pl-9 pr-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink-muted"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            aria-label="Filter by role"
            className="rounded-md border border-line bg-surface px-2.5 py-2 text-xs text-ink"
          >
            <option value="">All roles</option>
            <option value="user">Member</option>
            <option value="moderator">Moderator</option>
            <option value="admin">Admin</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by account status"
            className="rounded-md border border-line bg-surface px-2.5 py-2 text-xs text-ink"
          >
            <option value="active">Active</option>
            <option value="deactivated">Deactivated</option>
            <option value="">All statuses</option>
          </select>
          <span className="text-xs font-mono text-ink-muted tabular-nums pl-1">{total} accounts</span>
        </div>
      </div>

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {feedback ? <p role="status" className="text-xs font-mono text-ink-secondary">{feedback}</p> : null}

      {restrictTarget ? (
        <div className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">Restrict @{restrictTarget.username}</h3>
            <button
              type="button"
              onClick={() => setRestrictTarget(null)}
              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={restrictType}
              onChange={(e) => setRestrictType(e.target.value === 'suspended' ? 'suspended' : 'posting_paused')}
              aria-label="Restriction type"
              className="rounded-md border border-line bg-canvas px-2.5 py-2 text-xs text-ink"
            >
              <option value="posting_paused">Pause posting</option>
              <option value="suspended">Suspend account</option>
            </select>
            <input
              type="text"
              value={restrictReason}
              onChange={(e) => setRestrictReason(e.target.value)}
              placeholder="Moderation reason (min 8 characters)"
              className="md:col-span-3 rounded-md border border-line bg-canvas px-3 py-2 text-xs text-ink"
            />
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="danger"
              disabled={busyId === restrictTarget.id}
              onClick={handleRestrictSubmit}
            >
              {busyId === restrictTarget.id ? 'Applying…' : 'Confirm restriction'}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border border-line bg-surface overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-ink-muted font-mono">
              <th className="py-2.5 px-4">Account</th>
              <th className="py-2.5 px-3">Role</th>
              <th className="py-2.5 px-3">Standing</th>
              <th className="py-2.5 px-3">Joined</th>
              {isAdmin ? <th className="py-2.5 px-4 text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={isAdmin ? 5 : 4} className="py-8 px-4 text-center text-ink-muted">
                  Loading accounts…
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 5 : 4} className="py-8 px-4 text-center text-ink-muted">
                  No accounts match your filter.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const role = u.platform_role ?? u.platformRole ?? 'user';
                const isSelf = u.id === currentUserId;
                const activeRst = activeRestrictionFor(u.id);
                const isDemo = Boolean(u.is_demo || u.isDemo);
                const joinedRaw = u.created_at ?? u.createdAt ?? '';
                return (
                  <tr key={u.id} className="hover:bg-surface-muted/40">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-ink">{u.display_name ?? u.displayName ?? u.username}</div>
                      <div className="font-mono text-ink-muted">
                        @{u.username}
                        {u.email ? ` · ${u.email}` : ''}
                        {isDemo ? ' · demo' : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isAdmin && !isSelf && !u.deactivated_at ? (
                        <select
                          value={role}
                          disabled={busyId === u.id}
                          onChange={(e) => handleRoleChange(u.id, e.target.value)}
                          aria-label={`Role for ${u.username}`}
                          className="rounded border border-line bg-canvas px-2 py-1 font-mono text-xs text-ink"
                        >
                          <option value="user">user</option>
                          <option value="moderator">moderator</option>
                          <option value="admin">admin</option>
                        </select>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-ink-secondary">
                          {role === 'admin' ? <Shield className="w-3 h-3 text-accent" /> : null}
                          {role}
                          {isSelf ? ' (you)' : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono">
                      {u.deactivated_at ? (
                        <span className="text-ink-muted">deactivated</span>
                      ) : activeRst ? (
                        <span className="text-danger" title={activeRst.reason}>
                          {activeRst.restrictionType}
                        </span>
                      ) : (
                        <span className="text-ink-secondary">
                          active{u.email_verified_at ? ' · verified' : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-ink-muted tabular-nums">
                      {joinedRaw ? joinedRaw.slice(0, 10) : '—'}
                    </td>
                    {isAdmin ? (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {!isSelf && !u.deactivated_at ? (
                          activeRst ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busyId === u.id}
                              onClick={() => handleRestore(u)}
                            >
                              <RotateCcw className="w-3 h-3 mr-1" />
                              Restore
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyId === u.id}
                              onClick={() => {
                                setRestrictTarget(u);
                                setRestrictReason('');
                              }}
                            >
                              <Ban className="w-3 h-3 mr-1" />
                              Restrict
                            </Button>
                          )
                        ) : (
                          <span className="text-ink-muted font-mono">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
