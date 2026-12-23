import { useCallback, useEffect, useState } from 'react';
import { Ban, Eye, RotateCcw, Search, Shield, UserCheck, UserX, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';
import type {
  AccountRestrictionRow,
  AdminSessionRow,
  AdminUserDetailData,
  AdminUserRow,
} from './types';

interface AdminUsersPanelProps {
  currentUserId: string;
  isAdmin: boolean;
  onDataChanged: () => void;
}

const PAGE_SIZE = 25;

export function AdminUsersPanel({ currentUserId, isAdmin, onDataChanged }: AdminUsersPanelProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [restrictions, setRestrictions] = useState<AccountRestrictionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [restrictTarget, setRestrictTarget] = useState<AdminUserRow | null>(null);
  const [restrictReason, setRestrictReason] = useState('');
  const [restrictType, setRestrictType] = useState<'posting_paused' | 'suspended'>('posting_paused');

  const [deactivateTarget, setDeactivateTarget] = useState<AdminUserRow | null>(null);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [deactivateConfirm, setDeactivateConfirm] = useState('');

  const [inspectUserId, setInspectUserId] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectDetail, setInspectDetail] = useState<AdminUserDetailData | null>(null);
  const [inspectSessions, setInspectSessions] = useState<AdminSessionRow[]>([]);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(offset));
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
  }, [query, roleFilter, statusFilter, offset]);

  useEffect(() => {
    const timer = window.setTimeout(loadUsers, 180);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  const loadUserDetail = useCallback(
    async (userId: string) => {
      setInspectUserId(userId);
      setInspectLoading(true);
      setInspectError(null);
      try {
        const [detail, sessionRes] = await Promise.all([
          apiRequest<AdminUserDetailData>(`/api/admin/users/${encodeURIComponent(userId)}`),
          isAdmin
            ? apiRequest<{ sessions: AdminSessionRow[] }>(`/api/admin/users/${encodeURIComponent(userId)}/sessions`).catch(() => ({ sessions: [] }))
            : Promise.resolve({ sessions: [] as AdminSessionRow[] }),
        ]);
        setInspectDetail(detail);
        setInspectSessions(sessionRes.sessions ?? []);
      } catch (err) {
        setInspectError(err instanceof Error ? err.message : 'Could not load account details.');
      } finally {
        setInspectLoading(false);
      }
    },
    [isAdmin]
  );

  const activeRestrictionFor = (userId: string) =>
    restrictions.find((r) => r.userId === userId && !r.restoredAt) ?? null;

  const refreshAfterMutation = async (targetUserId?: string) => {
    await loadUsers();
    if (targetUserId && inspectUserId === targetUserId) {
      await loadUserDetail(targetUserId);
    }
    onDataChanged();
  };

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
      await refreshAfterMutation(userId);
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
      const targetId = restrictTarget.id;
      setFeedback(`Applied ${restrictType.replace('_', ' ')} restriction to @${restrictTarget.username}.`);
      setRestrictTarget(null);
      setRestrictReason('');
      await refreshAfterMutation(targetId);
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
      await refreshAfterMutation(user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore account.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeactivateSubmit = async () => {
    if (!deactivateTarget) return;
    if (deactivateConfirm !== 'DEACTIVATE') {
      setError('Type DEACTIVATE to confirm account deactivation.');
      return;
    }
    if (deactivateReason.trim().length < 8) {
      setError('Deactivation reason must be at least 8 characters.');
      return;
    }
    setBusyId(deactivateTarget.id);
    setError(null);
    setFeedback(null);
    try {
      const targetId = deactivateTarget.id;
      await apiRequest(`/api/admin/users/${encodeURIComponent(targetId)}/deactivate`, {
        method: 'POST',
        body: JSON.stringify({
          confirmation: 'DEACTIVATE',
          reason: deactivateReason.trim(),
        }),
      });
      setFeedback(`Deactivated @${deactivateTarget.username} and revoked all active sessions.`);
      setDeactivateTarget(null);
      setDeactivateReason('');
      setDeactivateConfirm('');
      await refreshAfterMutation(targetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to deactivate account.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReactivate = async (user: AdminUserRow) => {
    setBusyId(user.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(user.id)}/reactivate`, {
        method: 'POST',
      });
      setFeedback(`Reactivated @${user.username}.`);
      await refreshAfterMutation(user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reactivate account.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeSession = async (userId: string, sessionId: string) => {
    setBusyId(sessionId);
    setInspectError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/admin/users/${encodeURIComponent(userId)}/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
      setFeedback('Revoked active session.');
      await refreshAfterMutation(userId);
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Unable to revoke session.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeAllSessions = async (userId: string, username: string) => {
    setBusyId(`revoke-all:${userId}`);
    setInspectError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ revokedCount?: number }>(
        `/api/admin/users/${encodeURIComponent(userId)}/sessions/revoke-all`,
        { method: 'POST' }
      );
      setFeedback(`Revoked ${res.revokedCount ?? 0} session(s) for @${username}.`);
      await refreshAfterMutation(userId);
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Unable to revoke sessions.');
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
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
            placeholder="Search username, display name, or email…"
            aria-label="Search accounts"
            className="w-full rounded-md border border-line bg-surface pl-9 pr-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink-muted"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setOffset(0);
            }}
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
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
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

      {deactivateTarget ? (
        <div className="rounded-lg border border-danger/40 bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-danger">Deactivate @{deactivateTarget.username}</h3>
            <button
              type="button"
              onClick={() => {
                setDeactivateTarget(null);
                setDeactivateReason('');
                setDeactivateConfirm('');
              }}
              className="text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <p className="text-xs text-ink-secondary">
            Deactivating signs this user out of all active sessions immediately. Enter a reason and type{' '}
            <span className="font-mono text-ink">DEACTIVATE</span> to confirm.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              value={deactivateReason}
              onChange={(e) => setDeactivateReason(e.target.value)}
              placeholder="Reason (min 8 characters)"
              aria-label="Deactivation reason"
              className="md:col-span-2 rounded-md border border-line bg-canvas px-3 py-2 text-xs text-ink"
            />
            <input
              type="text"
              value={deactivateConfirm}
              onChange={(e) => setDeactivateConfirm(e.target.value)}
              placeholder="Type DEACTIVATE"
              aria-label="Confirm deactivation"
              className="rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink"
            />
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="danger"
              disabled={busyId === deactivateTarget.id || deactivateConfirm !== 'DEACTIVATE'}
              onClick={handleDeactivateSubmit}
            >
              {busyId === deactivateTarget.id ? 'Deactivating…' : 'Confirm deactivation'}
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
              <th className="py-2.5 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-8 px-4 text-center text-ink-muted">
                  Loading accounts…
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 px-4 text-center text-ink-muted">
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
                      {isAdmin && !isSelf && !isDemo && !u.deactivated_at ? (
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
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => loadUserDetail(u.id)}
                        >
                          <Eye className="w-3 h-3 mr-1" />
                          Inspect
                        </Button>
                        {isAdmin && !isSelf && !isDemo ? (
                          u.deactivated_at ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busyId === u.id}
                              onClick={() => handleReactivate(u)}
                            >
                              <UserCheck className="w-3 h-3 mr-1" />
                              Reactivate
                            </Button>
                          ) : (
                            <>
                              {activeRst ? (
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
                                    setDeactivateTarget(null);
                                    setRestrictTarget(u);
                                    setRestrictReason('');
                                  }}
                                >
                                  <Ban className="w-3 h-3 mr-1" />
                                  Restrict
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busyId === u.id}
                                onClick={() => {
                                  setRestrictTarget(null);
                                  setDeactivateTarget(u);
                                  setDeactivateReason('');
                                  setDeactivateConfirm('');
                                }}
                              >
                                <UserX className="w-3 h-3 mr-1" />
                                Deactivate
                              </Button>
                            </>
                          )
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {total > PAGE_SIZE ? (
        <div className="flex items-center justify-between text-xs text-ink-muted">
          <span className="font-mono tabular-nums">
            Showing {offset + 1}–{Math.min(offset + users.length, total)} of {total}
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

      {inspectUserId ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-ink/40"
            onClick={() => {
              setInspectUserId(null);
              setInspectDetail(null);
            }}
          />
          <aside
            role="dialog"
            aria-label="Account detail inspector"
            className="relative z-10 w-full max-w-lg h-full bg-surface border-l border-line overflow-y-auto p-6 space-y-6"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink truncate">
                  {inspectDetail ? inspectDetail.user.display_name : 'Account details'}
                </h2>
                {inspectDetail ? (
                  <p className="text-xs font-mono text-ink-muted truncate">
                    @{inspectDetail.user.username} · {inspectDetail.user.platform_role}
                    {inspectDetail.user.is_demo ? ' · demo' : ''}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Close account inspector"
                onClick={() => {
                  setInspectUserId(null);
                  setInspectDetail(null);
                }}
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectError ? <p role="alert" className="text-xs text-danger">{inspectError}</p> : null}

            {inspectLoading ? (
              <p className="text-xs text-ink-muted">Loading account details…</p>
            ) : inspectDetail ? (
              <>
                <section className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Profile</h3>
                  <dl className="divide-y divide-line text-xs border border-line rounded-md px-3">
                    {[
                      ['Email', inspectDetail.user.email],
                      ['Verified', inspectDetail.user.email_verified_at ? inspectDetail.user.email_verified_at.slice(0, 10) : 'no'],
                      ['Status', inspectDetail.user.deactivated_at ? `deactivated (${inspectDetail.user.deactivated_at.slice(0, 10)})` : 'active'],
                      ['Availability', inspectDetail.user.availability ?? '—'],
                      ['Joined', inspectDetail.user.created_at.slice(0, 10)],
                    ].map(([label, val]) => (
                      <div key={label} className="py-2 flex items-center justify-between gap-3">
                        <dt className="text-ink-muted">{label}</dt>
                        <dd className="font-mono text-ink text-right break-all">{val}</dd>
                      </div>
                    ))}
                  </dl>
                </section>

                <section className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Activity</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {[
                      ['Projects', inspectDetail.activity.projectsCount],
                      ['Posts', inspectDetail.activity.postsCount],
                      ['Contributions', inspectDetail.activity.contributionsCount],
                      ['Reports filed', inspectDetail.activity.reportsFiledCount],
                      ['Active sessions', inspectDetail.activity.activeSessionCount],
                    ].map(([label, val]) => (
                      <div key={String(label)} className="rounded-md border border-line p-2.5">
                        <p className="text-ink-muted">{label}</p>
                        <p className="font-mono text-base font-semibold text-ink tabular-nums">{val}</p>
                      </div>
                    ))}
                  </div>
                </section>

                {isAdmin ? (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">
                        Active sessions ({inspectSessions.length})
                      </h3>
                      {inspectSessions.length > 0 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          disabled={busyId === `revoke-all:${inspectDetail.user.id}`}
                          onClick={() => handleRevokeAllSessions(inspectDetail.user.id, inspectDetail.user.username)}
                        >
                          Revoke all sessions
                        </Button>
                      ) : null}
                    </div>
                    {inspectSessions.length === 0 ? (
                      <p className="text-xs text-ink-muted">No active sessions found.</p>
                    ) : (
                      <ul className="divide-y divide-line border border-line rounded-md text-xs">
                        {inspectSessions.map((sess) => (
                          <li key={sess.id} className="p-2.5 flex items-center justify-between gap-3">
                            <div className="min-w-0 font-mono">
                              <p className="text-ink truncate">{sess.id.slice(0, 12)}…</p>
                              <p className="text-[11px] text-ink-muted">
                                Expires {sess.expiresAt.slice(0, 10)}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyId === sess.id}
                              onClick={() => handleRevokeSession(inspectDetail.user.id, sess.id)}
                            >
                              Revoke
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : null}

                <section className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">
                    Restriction history ({inspectDetail.restrictions.length})
                  </h3>
                  {inspectDetail.restrictions.length === 0 ? (
                    <p className="text-xs text-ink-muted">No moderation restrictions recorded.</p>
                  ) : (
                    <ul className="divide-y divide-line border border-line rounded-md text-xs">
                      {inspectDetail.restrictions.map((rst) => (
                        <li key={rst.id} className="p-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2 font-mono">
                            <span className={rst.restoredAt ? 'text-ink-muted' : 'text-danger'}>
                              {rst.restrictionType}
                            </span>
                            <span className="text-ink-muted">{rst.createdAt.slice(0, 10)}</span>
                          </div>
                          <p className="text-ink-secondary">{rst.reason}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">
                    Account audit logs ({inspectDetail.auditLogs.length})
                  </h3>
                  {inspectDetail.auditLogs.length === 0 ? (
                    <p className="text-xs text-ink-muted">No audit events recorded for this account.</p>
                  ) : (
                    <ul className="divide-y divide-line border border-line rounded-md text-xs">
                      {inspectDetail.auditLogs.slice(0, 20).map((log) => (
                        <li key={log.id} className="p-2.5 flex items-center justify-between gap-2 font-mono">
                          <span className="text-ink truncate">{log.action}</span>
                          <span className="text-ink-muted shrink-0">
                            {(log.createdAt ?? log.created_at ?? '').slice(0, 10)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
