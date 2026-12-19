import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { NotificationItem } from '../types/domain';
import { formatRelativeDate } from '../lib/format';
import { formatZonedDateTime, groupNotifications } from '../lib/phase6';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { NotificationPreferencesPanel } from '../components/settings/Phase26AppPanels';

type NotificationFilter = 'all' | 'unread';

export default function NotificationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [grouped, setGrouped] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id: string) => {
    setActionError(null);
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark notification as read.');
    }
  };

  const markAllRead = async () => {
    setActionError(null);
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark notifications as read.');
    }
  };

  if (!user) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-20">
        <EmptyState
          title="Sign in to view notifications"
          description="Invitations, task assignments, discussion replies, and contribution approvals appear here."
          action={<LinkButton to="/login">Sign in</LinkButton>}
        />
      </div>
    );
  }

  const unreadCount = items.filter((n) => !n.readAt).length;
  const visibleItems = filter === 'unread' ? items.filter((n) => !n.readAt) : items;

  return (
    <div className="max-w-[820px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Notifications</h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Team invitations, assignments, replies, and approvals.
          </p>
        </div>
        {unreadCount > 0 ? (
          <Button variant="secondary" size="sm" onClick={markAllRead}>
            Mark all read ({unreadCount})
          </Button>
        ) : null}
      </div>

      {items.length > 0 ? (
        <div className="py-4 border-b border-line flex items-center gap-1.5">
          {[
            { id: 'all' as NotificationFilter, label: 'All', count: items.length },
            { id: 'unread' as NotificationFilter, label: 'Unread', count: unreadCount },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors tabular-nums ${
                filter === tab.id
                  ? 'bg-surface text-ink border border-line'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              {tab.label} <span className="font-mono text-ink-muted ml-1">{tab.count}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setGrouped((g) => !g)}
            className="ml-auto px-3 py-1.5 text-xs font-medium rounded-md border border-line text-ink-secondary hover:text-ink cursor-pointer"
          >
            {grouped ? 'Flat list' : 'Group by type'}
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div role="alert" className="mt-4 px-4 py-2.5 border border-danger/50 bg-surface rounded-md text-xs text-danger">
          {actionError}
        </div>
      ) : null}

      {error ? (
        <div className="py-10">
          <EmptyState
            title="Could not load notifications"
            description={error}
            action={<Button variant="secondary" onClick={load}>Retry</Button>}
          />
        </div>
      ) : loading ? (
        <div className="py-8 space-y-4">
          {[1, 2, 3].map((i) => (
            <SkeletonRow key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="py-10">
          <EmptyState
            title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
            description="You are caught up across all projects."
            action={
              filter === 'unread' ? (
                <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                  Show all notifications
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="divide-y divide-line">
          {visibleItems.map((item) => (
            <div key={item.id} className="py-5 flex items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-ink-muted">
                  <span>{item.type.replace('_', ' ')}</span>
                  <span>&middot;</span>
                  <span>{formatRelativeDate(item.createdAt)}</span>
                  {!item.readAt ? (
                    <>
                      <span>&middot;</span>
                      <span className="text-accent font-medium">Unread</span>
                    </>
                  ) : null}
                </div>
                <p className={`mt-1.5 text-sm ${!item.readAt ? 'text-ink font-medium' : 'text-ink-secondary'}`}>
                  {item.content}
                </p>
                {item.linkPath ? (
                  <Link to={item.linkPath} className="mt-1 inline-block text-xs text-accent hover:underline">
                    Open related page
                  </Link>
                ) : null}
              </div>
              {!item.readAt ? (
                <Button variant="ghost" size="sm" onClick={() => markRead(item.id)}>
                  Mark read
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {grouped && visibleItems.length > 0 ? (
        <div className="mt-6 space-y-3 rounded-lg border border-line bg-surface p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Grouped summary</h2>
          <ul className="divide-y divide-line">
            {groupNotifications(visibleItems).map((bucket) => (
              <li key={bucket.key} className="py-2 flex items-center justify-between text-sm">
                <span className="font-medium text-ink">{bucket.label}</span>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {bucket.items.length} total · {bucket.unreadCount} unread
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-8">
        <NotificationPreferencesPanel />
        <p className="mt-2 text-[11px] font-mono text-ink-muted">
          Timestamps formatted in local timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'}) · e.g. {formatZonedDateTime(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}
        </p>
      </div>
    </div>
  );
}
