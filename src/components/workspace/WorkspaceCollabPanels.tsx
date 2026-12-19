import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { REACTION_META, type ReactionKind } from '../../lib/phase2';
import { formatZonedDateTime } from '../../lib/phase6';
import type { PublicUser } from '../../types/domain';
import { Button } from '../ui/Button';

interface InviteItem {
  id: string;
  inviteeUsername: string;
  inviteeDisplayName: string;
  role: string;
  status: string;
  expiresAt: string;
}

export function ProjectInvitationsPanel({
  projectSlug,
  isMaintainer,
}: {
  projectSlug: string;
  isMaintainer: boolean;
}) {
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<PublicUser | null>(null);
  const [role, setRole] = useState<'contributor' | 'reviewer' | 'maintainer' | 'designer' | 'researcher'>('contributor');
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isMaintainer) return;
    try {
      const res = await apiRequest<{ invitations: InviteItem[] }>(`/api/projects/${projectSlug}/invitations`);
      setInvites(res.invitations);
    } catch {
      setInvites([]);
    }
  }, [isMaintainer, projectSlug]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!isMaintainer || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ users: PublicUser[] }>(`/api/users/search?q=${encodeURIComponent(query.trim())}`);
        setResults(res.users);
      } catch {
        setResults([]);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [isMaintainer, query]);

  if (!isMaintainer) return null;

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/projects/${projectSlug}/invitations`, {
        method: 'POST',
        body: JSON.stringify({ inviteeUserId: selectedUser.id, role, message: message.trim() }),
      });
      setSelectedUser(null);
      setQuery('');
      setMessage('');
      setFeedback('Invitation sent with 14-day expiration.');
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not send invitation.');
    }
  };

  const handleWithdraw = async (id: string) => {
    try {
      await apiRequest(`/api/projects/${projectSlug}/invitations/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not withdraw invitation.');
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Project invitations</h3>
        <span className="text-xs font-mono text-ink-muted tabular-nums">{invites.length} tracked</span>
      </div>
      <form onSubmit={handleSend} className="space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="text"
            value={selectedUser ? `${selectedUser.displayName} (@${selectedUser.username})` : query}
            onChange={(e) => {
              setSelectedUser(null);
              setQuery(e.target.value);
            }}
            placeholder="Search username or name…"
            className="sm:col-span-2 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as typeof role)}
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-sm text-ink"
          >
            <option value="contributor">Contributor</option>
            <option value="reviewer">Reviewer</option>
            <option value="designer">Designer</option>
            <option value="researcher">Researcher</option>
            <option value="maintainer">Maintainer</option>
          </select>
        </div>
        {results.length > 0 && !selectedUser ? (
          <div className="rounded-md border border-line divide-y divide-line max-h-40 overflow-y-auto">
            {results.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  setSelectedUser(u);
                  setResults([]);
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-canvas-subtle flex items-center justify-between"
              >
                <span className="text-ink font-medium">{u.displayName}</span>
                <span className="font-mono text-xs text-ink-muted">@{u.username}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Optional note for collaborator…"
            className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink placeholder:text-ink-muted"
          />
          <Button type="submit" size="sm" variant="primary" disabled={!selectedUser}>
            Send invite
          </Button>
        </div>
      </form>
      {feedback ? <p className="text-xs text-ink-secondary">{feedback}</p> : null}
      {invites.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line pt-2">
          {invites.map((inv) => (
            <li key={inv.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium text-ink">{inv.inviteeDisplayName}</span>{' '}
                <span className="font-mono text-ink-muted">@{inv.inviteeUsername}</span>
                <span className="text-ink-muted"> · {inv.role} · {inv.status}</span>
              </div>
              {inv.status === 'pending' ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => handleWithdraw(inv.id)}>
                  Withdraw
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface OnboardingItemDto {
  id: string;
  title: string;
  description: string;
  isRequired: boolean;
  completedByMe: boolean;
}

export function OnboardingChecklistPanel({
  projectSlug,
  canToggle,
  isMaintainer,
}: {
  projectSlug: string;
  canToggle: boolean;
  isMaintainer: boolean;
}) {
  const [items, setItems] = useState<OnboardingItemDto[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: OnboardingItemDto[] }>(`/api/projects/${projectSlug}/onboarding`);
      setItems(res.items);
    } catch {
      setItems([]);
    }
  }, [projectSlug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggle = async (itemId: string) => {
    if (!canToggle) return;
    try {
      await apiRequest(`/api/projects/${projectSlug}/onboarding/${itemId}/toggle`, { method: 'POST' });
      await load();
    } catch {
      // keep existing state on error
    }
  };

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await apiRequest(`/api/projects/${projectSlug}/onboarding`, {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), description: description.trim(), isRequired: false }),
      });
      setTitle('');
      setDescription('');
      await load();
    } catch {
      // ignored
    }
  };

  const doneCount = items.filter((i) => i.completedByMe).length;

  return (
    <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Contributor onboarding checklist</h3>
        <span className="text-xs font-mono text-ink-muted tabular-nums">
          {doneCount}/{items.length} done
        </span>
      </div>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={item.completedByMe}
              disabled={!canToggle}
              onChange={() => handleToggle(item.id)}
              className="mt-1 accent-ink"
              aria-label={item.title}
            />
            <div className="min-w-0">
              <p className={`text-ink ${item.completedByMe ? 'line-through text-ink-muted' : 'font-medium'}`}>
                {item.title}
                {item.isRequired ? <span className="ml-1.5 text-[11px] font-mono text-ink-muted">required</span> : null}
              </p>
              {item.description ? <p className="text-xs text-ink-muted">{item.description}</p> : null}
            </div>
          </li>
        ))}
      </ul>
      {isMaintainer ? (
        <form onSubmit={handleAdd} className="pt-2 border-t border-line grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Add checklist step…"
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short guidance…"
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
          />
          <Button type="submit" size="sm" variant="secondary">
            Add step
          </Button>
        </form>
      ) : null}
    </section>
  );
}

interface AsyncUpdateDto {
  id: string;
  username: string;
  displayName: string;
  completedSummary: string;
  workingOnSummary: string;
  blockedSummary: string;
  needsHelp: boolean;
  createdAt: string;
}

export function AsyncUpdatesPanel({
  projectSlug,
  canPost,
}: {
  projectSlug: string;
  canPost: boolean;
}) {
  const [updates, setUpdates] = useState<AsyncUpdateDto[]>([]);
  const [completedSummary, setCompletedSummary] = useState('');
  const [workingOnSummary, setWorkingOnSummary] = useState('');
  const [blockedSummary, setBlockedSummary] = useState('');
  const [needsHelp, setNeedsHelp] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ updates: AsyncUpdateDto[] }>(`/api/projects/${projectSlug}/updates`);
      setUpdates(res.updates);
    } catch {
      setUpdates([]);
    }
  }, [projectSlug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/projects/${projectSlug}/updates`, {
        method: 'POST',
        body: JSON.stringify({ completedSummary, workingOnSummary, blockedSummary, needsHelp }),
      });
      setCompletedSummary('');
      setWorkingOnSummary('');
      setBlockedSummary('');
      setNeedsHelp(false);
      await load();
    } catch {
      // silent
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
      <h3 className="text-sm font-semibold text-ink">Async team updates</h3>
      {canPost ? (
        <form onSubmit={handleSubmit} className="space-y-2 border-b border-line pb-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              value={completedSummary}
              onChange={(e) => setCompletedSummary(e.target.value)}
              placeholder="Completed…"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
            />
            <input
              type="text"
              value={workingOnSummary}
              onChange={(e) => setWorkingOnSummary(e.target.value)}
              placeholder="Working on next…"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
            />
            <input
              type="text"
              value={blockedSummary}
              onChange={(e) => setBlockedSummary(e.target.value)}
              placeholder="Blocked by…"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={needsHelp}
                onChange={(e) => setNeedsHelp(e.target.checked)}
                className="accent-ink"
              />
              Needs help / review
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Post check-in
            </Button>
          </div>
        </form>
      ) : null}
      {updates.length === 0 ? (
        <p className="text-xs text-ink-muted">No async team updates yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {updates.map((u) => (
            <li key={u.id} className="py-2.5 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">
                  {u.displayName} <span className="font-mono text-ink-muted">@{u.username}</span>
                </span>
                <span className="font-mono text-ink-muted">{formatZonedDateTime(u.createdAt)}</span>
              </div>
              {u.completedSummary ? <p className="text-ink-secondary"><strong className="text-ink">Done:</strong> {u.completedSummary}</p> : null}
              {u.workingOnSummary ? <p className="text-ink-secondary"><strong className="text-ink">Next:</strong> {u.workingOnSummary}</p> : null}
              {u.blockedSummary ? <p className="text-ink-secondary"><strong className="text-ink">Blocked:</strong> {u.blockedSummary}</p> : null}
              {u.needsHelp ? <p className="font-mono text-ink">Flagged: help needed</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DiscussionReactionsBar({
  projectSlug,
  discussionId,
  initial,
  canReact,
  onUpdated,
}: {
  projectSlug: string;
  discussionId: string;
  initial: Record<string, { count: number; mine: boolean }>;
  canReact: boolean;
  onUpdated: () => void;
}) {
  const toggle = async (reaction: ReactionKind) => {
    if (!canReact) return;
    try {
      await apiRequest(`/api/projects/${projectSlug}/discussions/${discussionId}/react`, {
        method: 'POST',
        body: JSON.stringify({ reaction }),
      });
      onUpdated();
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      {REACTION_META.map((r) => {
        const entry = initial[r.kind] ?? { count: 0, mine: false };
        return (
          <button
            key={r.kind}
            type="button"
            disabled={!canReact}
            onClick={() => toggle(r.kind)}
            className={`inline-flex items-center gap-1 text-xs font-mono transition-colors ${
              entry.mine ? 'text-ink font-semibold underline underline-offset-2' : 'text-ink-muted hover:text-ink'
            } disabled:opacity-60`}
            aria-label={`${r.label} (${entry.count})`}
          >
            <span aria-hidden="true">{r.symbol}</span>
            <span>{r.label}</span>
            <span className="tabular-nums">{entry.count}</span>
          </button>
        );
      })}
    </div>
  );
}
