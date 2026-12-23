import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';
import type { AdminNoticeRow } from './types';

interface AdminNoticesPanelProps {
  isAdmin: boolean;
  onDataChanged: () => void;
}

export function AdminNoticesPanel({ isAdmin, onDataChanged }: AdminNoticesPanelProps) {
  const [notices, setNotices] = useState<AdminNoticeRow[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'maintenance'>('info');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ notices: AdminNoticeRow[] }>('/api/admin/notices');
      setNotices(res.notices ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotices();
  }, [loadNotices]);

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setBusyId('create');
    try {
      await apiRequest('/api/admin/notices', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), body: body.trim(), severity }),
      });
      setTitle('');
      setBody('');
      setSeverity('info');
      setFeedback('Announcement published and active across Draftwork.');
      await loadNotices();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish announcement.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (notice: AdminNoticeRow) => {
    setBusyId(notice.id);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/notices/${encodeURIComponent(notice.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !notice.isActive }),
      });
      setFeedback(notice.isActive ? 'Announcement archived.' : 'Announcement reactivated.');
      await loadNotices();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update announcement.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (noticeId: string) => {
    setBusyId(noticeId);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/notices/${encodeURIComponent(noticeId)}`, {
        method: 'DELETE',
      });
      setFeedback('Announcement deleted.');
      await loadNotices();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete announcement.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {isAdmin ? (
        <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-ink">Publish platform announcement</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Active announcements appear as a subtle dismissible banner at the top of Draftwork.
            </p>
          </div>
          <form onSubmit={handlePublish} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                minLength={3}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Announcement title"
                className="md:col-span-2 rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as 'info' | 'warning' | 'maintenance')}
                aria-label="Announcement severity"
                className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="maintenance">Maintenance</option>
              </select>
            </div>
            <textarea
              rows={2}
              required
              minLength={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a clear message for members…"
              className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
            />
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-mono text-ink-secondary">{feedback ?? ''}</div>
              <Button type="submit" size="sm" variant="primary" disabled={busyId === 'create'}>
                {busyId === 'create' ? 'Publishing…' : 'Publish announcement'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}

      <section className="rounded-lg border border-line bg-surface overflow-hidden">
        <div className="px-5 py-3 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Announcements history</h2>
          <span className="text-xs font-mono text-ink-muted tabular-nums">{notices.length} total</span>
        </div>
        {loading ? (
          <p className="p-8 text-center text-xs text-ink-muted">Loading announcements…</p>
        ) : notices.length === 0 ? (
          <p className="p-8 text-center text-xs text-ink-muted">No announcements have been published yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {notices.map((n) => (
              <li key={n.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink">{n.title}</span>
                    <span className="text-xs font-mono text-ink-muted">
                      {n.severity} · {n.isActive ? 'active' : 'archived'}
                    </span>
                  </div>
                  <p className="text-xs text-ink-secondary">{n.body}</p>
                  <p className="text-xs font-mono text-ink-muted">
                    {n.createdByUsername ? `@${n.createdByUsername} · ` : ''}
                    {n.createdAt.slice(0, 10)}
                  </p>
                </div>
                {isAdmin ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId === n.id}
                      onClick={() => handleToggle(n)}
                    >
                      {n.isActive ? 'Archive' : 'Activate'}
                    </Button>
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() => handleDelete(n.id)}
                      aria-label={`Delete ${n.title}`}
                      className="p-1.5 rounded border border-line text-ink-muted hover:text-danger hover:border-danger/40 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
