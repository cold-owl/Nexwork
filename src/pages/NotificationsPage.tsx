import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { NotificationItem } from '../types/domain';
import { formatRelativeDate } from '../lib/format';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/StateViews';

export default function NotificationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
    setItems((prev) =>
      prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
    );
  };

  const markAllRead = async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    const now = new Date().toISOString();
    setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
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

  return (
    <div className="max-w-[820px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="flex items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Notifications</h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Team invitations, assignments, replies, and approvals.
          </p>
        </div>
        {items.some((n) => !n.readAt) ? (
          <Button variant="secondary" size="sm" onClick={markAllRead}>
            Mark all read
          </Button>
        ) : null}
      </div>

      {loading ? (
        <p className="py-10 text-sm text-ink-muted">Loading notifications...</p>
      ) : items.length === 0 ? (
        <div className="py-10">
          <EmptyState title="No notifications yet" description="You are caught up across all projects." />
        </div>
      ) : (
        <div className="divide-y divide-line">
          {items.map((item) => (
            <div key={item.id} className="py-5 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono text-ink-muted">
                  <span>{item.type.replace('_', ' ')}</span>
                  <span>&middot;</span>
                  <span>{formatRelativeDate(item.createdAt)}</span>
                  {!item.readAt ? (
                    <>
                      <span>&middot;</span>
                      <span className="text-accent">Unread</span>
                    </>
                  ) : null}
                </div>
                <p className="mt-1.5 text-sm text-ink">{item.content}</p>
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
    </div>
  );
}
