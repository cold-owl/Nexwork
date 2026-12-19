import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import type { DiscussionKind, ProjectDetail } from '../../types/domain';
import { apiRequest } from '../../services/api';
import { formatRelativeDate } from '../../lib/format';
import { canEditContent } from '../../lib/permissions';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/StateViews';
import { RichMarkdownEditor, SafeMarkdown } from '../ui/SafeMarkdown';
import { DiscussionReactionsBar } from './WorkspaceCollabPanels';
import { MemberAvatar, formatDiscussionKindLabel } from './workspaceTypes';

interface WorkspaceDiscussionsTabProps {
  project: ProjectDetail;
  currentUserId: string | null;
  platformRole: 'user' | 'moderator' | 'admin';
  busyAction: string | null;
  onCreateDiscussion: (payload: {
    title: string;
    content: string;
    kind: DiscussionKind;
  }) => Promise<boolean>;
  onUpdateDiscussion: (
    discussionId: string,
    payload: { title: string; content: string; kind: DiscussionKind },
  ) => Promise<boolean>;
  onDeleteDiscussion: (discussionId: string) => Promise<void>;
  onReply: (discussionId: string, content: string) => Promise<boolean>;
  onDeleteComment: (discussionId: string, commentId: string) => Promise<void>;
  onReportDiscussion: (e: FormEvent, discussionId: string, reason: string, onDone: () => void) => void;
  onRequireSignIn: () => void;
}

const KIND_FILTERS: Array<{ id: 'all' | DiscussionKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'discussion', label: 'Discussions' },
  { id: 'question', label: 'Questions' },
  { id: 'decision', label: 'Decisions' },
  { id: 'announcement', label: 'Announcements' },
];

export function WorkspaceDiscussionsTab({
  project,
  currentUserId,
  platformRole,
  busyAction,
  onCreateDiscussion,
  onUpdateDiscussion,
  onDeleteDiscussion,
  onReply,
  onDeleteComment,
  onReportDiscussion,
  onRequireSignIn,
}: WorkspaceDiscussionsTabProps) {
  const [kindFilter, setKindFilter] = useState<'all' | DiscussionKind>('all');
  const [composeOpen, setComposeOpen] = useState(false);
  const [discTitle, setDiscTitle] = useState('');
  const [discContent, setDiscContent] = useState('');
  const [discKind, setDiscKind] = useState<DiscussionKind>('discussion');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editKind, setEditKind] = useState<DiscussionKind>('discussion');

  const [confirmDeleteDiscId, setConfirmDeleteDiscId] = useState<string | null>(null);
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);
  const [reportingDiscId, setReportingDiscId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [reactionsByDisc, setReactionsByDisc] = useState<
    Record<string, Record<string, { count: number; mine: boolean }>>
  >({});

  const loadReactions = useCallback(async () => {
    try {
      const res = await apiRequest<{
        reactions: Record<string, Record<string, { count: number; mine: boolean }>>;
      }>(`/api/projects/${project.slug}/discussions/reactions`);
      setReactionsByDisc(res.reactions);
    } catch {
      // reactions unavailable when additive migration is pending
    }
  }, [project.slug]);

  useEffect(() => {
    loadReactions();
  }, [loadReactions]);

  const filteredDiscussions = useMemo(
    () =>
      kindFilter === 'all'
        ? project.discussions
        : project.discussions.filter((d) => d.kind === kindFilter),
    [project.discussions, kindFilter],
  );

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onCreateDiscussion({
      title: discTitle.trim(),
      content: discContent.trim(),
      kind: discKind,
    });
    if (ok) {
      setDiscTitle('');
      setDiscContent('');
      setComposeOpen(false);
    }
  };

  const handleSubmitEdit = async (e: FormEvent, discussionId: string) => {
    e.preventDefault();
    const ok = await onUpdateDiscussion(discussionId, {
      title: editTitle.trim(),
      content: editContent.trim(),
      kind: editKind,
    });
    if (ok) {
      setEditingId(null);
    }
  };

  const handleSubmitReply = async (e: FormEvent, discussionId: string) => {
    e.preventDefault();
    const content = (replyDrafts[discussionId] ?? '').trim();
    if (content.length < 2) return;
    const ok = await onReply(discussionId, content);
    if (ok) {
      setReplyDrafts((prev) => ({ ...prev, [discussionId]: '' }));
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Discussions</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Ask technical questions, record architectural decisions, and share updates with collaborators.
          </p>
        </div>

        {currentUserId ? (
          <Button
            size="sm"
            variant={composeOpen ? 'secondary' : 'primary'}
            onClick={() => setComposeOpen((v) => !v)}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {composeOpen ? 'Close composer' : 'Start discussion'}
          </Button>
        ) : (
          <button
            type="button"
            onClick={onRequireSignIn}
            className="text-xs font-medium text-accent hover:underline cursor-pointer self-start sm:self-auto"
          >
            Sign in to post or reply
          </button>
        )}
      </div>

      {currentUserId && composeOpen ? (
        <form onSubmit={handleSubmitCreate} className="border border-line bg-surface rounded-lg p-5 space-y-3.5">
          <h3 className="text-sm font-semibold text-ink">New discussion thread</h3>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              required
              minLength={4}
              maxLength={140}
              value={discTitle}
              onChange={(e) => setDiscTitle(e.target.value)}
              placeholder="Question, technical trade-off, or update..."
              aria-label="Discussion title"
              className="md:col-span-8 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <select
              value={discKind}
              onChange={(e) => setDiscKind(e.target.value as DiscussionKind)}
              aria-label="Discussion type"
              className="md:col-span-4 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            >
              <option value="discussion">Discussion</option>
              <option value="question">Question</option>
              <option value="decision">Technical decision</option>
              <option value="announcement">Announcement</option>
            </select>
          </div>
          <RichMarkdownEditor
            value={discContent}
            onChange={setDiscContent}
            placeholder="Share context, trade-offs, and @username mentions..."
            rows={4}
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setComposeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busyAction === 'create-discussion'}>
              {busyAction === 'create-discussion' ? 'Posting...' : 'Post discussion'}
            </Button>
          </div>
        </form>
      ) : null}

      {project.discussions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 p-1 bg-canvas-subtle rounded-lg w-fit max-w-full overflow-x-auto">
          {KIND_FILTERS.map((f) => {
            const cnt =
              f.id === 'all'
                ? project.discussions.length
                : project.discussions.filter((d) => d.kind === f.id).length;
            const active = kindFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  active
                    ? 'bg-surface text-ink border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                {f.label} <span className="font-mono text-ink-muted ml-1">{cnt}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {project.discussions.length === 0 ? (
        <EmptyState
          title="No discussions yet"
          description="Open the first thread to ask a question, propose an approach, or introduce yourself to the project."
          action={
            currentUserId ? (
              <Button size="sm" onClick={() => setComposeOpen(true)}>
                Start the first discussion
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={onRequireSignIn}>
                Sign in to start a discussion
              </Button>
            )
          }
        />
      ) : filteredDiscussions.length === 0 ? (
        <EmptyState
          title="No threads in this category"
          description="Switch back to All to read other project conversations."
          action={
            <Button size="sm" variant="secondary" onClick={() => setKindFilter('all')}>
              Show all discussions
            </Button>
          }
        />
      ) : (
        <div className="space-y-5">
          {filteredDiscussions.map((disc) => {
            const canModify =
              currentUserId !== null &&
              canEditContent(disc.userId, currentUserId, project.viewerMembership, platformRole);
            const isEditing = editingId === disc.id;
            const discBusy = busyAction === `disc-${disc.id}`;

            return (
              <article key={disc.id} className="border border-line bg-surface rounded-lg p-5 md:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MemberAvatar name={disc.displayName} size="sm" />
                    <div className="min-w-0 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <Link
                          to={`/u/${disc.username}`}
                          className="font-medium text-ink hover:text-accent transition-colors"
                        >
                          {disc.displayName}
                        </Link>
                        <span className="font-mono text-ink-muted">@{disc.username}</span>
                      </div>
                      <div className="font-mono text-ink-muted mt-0.5">
                        {formatDiscussionKindLabel(disc.kind)} &middot; {formatRelativeDate(disc.createdAt)}
                        {disc.updatedAt !== disc.createdAt ? ` · edited` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs shrink-0">
                    <span className="inline-flex items-center gap-1 font-mono text-ink-muted tabular-nums">
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      {disc.comments.length}
                    </span>

                    {canModify && !isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(disc.id);
                            setEditTitle(disc.title);
                            setEditContent(disc.content);
                            setEditKind(disc.kind);
                          }}
                          className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                          Edit
                        </button>
                        {confirmDeleteDiscId === disc.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={discBusy}
                              onClick={async () => {
                                await onDeleteDiscussion(disc.id);
                                setConfirmDeleteDiscId(null);
                              }}
                              className="text-danger font-medium cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDiscId(null)}
                              className="text-ink-muted hover:text-ink cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteDiscId(disc.id)}
                            className="inline-flex items-center gap-1 text-ink-muted hover:text-danger cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            Delete
                          </button>
                        )}
                      </>
                    ) : null}

                    {currentUserId && currentUserId !== disc.userId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReportingDiscId((cur) => (cur === disc.id ? null : disc.id));
                          setReportReason('');
                        }}
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                      >
                        <Flag className="w-3 h-3" aria-hidden="true" />
                        Report
                      </button>
                    ) : null}
                  </div>
                </div>

                {isEditing ? (
                  <form onSubmit={(e) => handleSubmitEdit(e, disc.id)} className="mt-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <input
                        required
                        minLength={4}
                        maxLength={140}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Edit discussion title"
                        className="md:col-span-8 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                      />
                      <select
                        value={editKind}
                        onChange={(e) => setEditKind(e.target.value as DiscussionKind)}
                        aria-label="Edit discussion kind"
                        className="md:col-span-4 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                      >
                        <option value="discussion">Discussion</option>
                        <option value="question">Question</option>
                        <option value="decision">Technical decision</option>
                        <option value="announcement">Announcement</option>
                      </select>
                    </div>
                    <textarea
                      required
                      minLength={10}
                      maxLength={3000}
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      aria-label="Edit discussion content"
                      className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                    />
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={discBusy}>
                        {discBusy ? 'Saving...' : 'Save changes'}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <h3 className="mt-4 text-base font-semibold tracking-tight text-ink">
                      {disc.title}
                    </h3>
                    <div className="mt-2 max-w-[72ch]">
                      <SafeMarkdown content={disc.content} />
                    </div>
                    <DiscussionReactionsBar
                      projectSlug={project.slug}
                      discussionId={disc.id}
                      initial={reactionsByDisc[disc.id] ?? {}}
                      canReact={Boolean(currentUserId)}
                      onUpdated={loadReactions}
                    />
                  </>
                )}

                {reportingDiscId === disc.id ? (
                  <form
                    onSubmit={(e) =>
                      onReportDiscussion(e, disc.id, reportReason, () => {
                        setReportingDiscId(null);
                        setReportReason('');
                      })
                    }
                    className="mt-4 max-w-xl flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      required
                      minLength={8}
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      placeholder="Reason for report (min. 8 characters)"
                      aria-label="Discussion report reason"
                      className="flex-1 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                    />
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={busyAction === `report-disc-${disc.id}`}>
                        Submit
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setReportingDiscId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : null}

                {/* Replies */}
                <div className="mt-5 pt-4 border-t border-line space-y-3.5">
                  {disc.comments.map((comment) => {
                    const canDel =
                      currentUserId !== null &&
                      canEditContent(comment.userId, currentUserId, project.viewerMembership, platformRole);
                    return (
                      <div key={comment.id} className="flex items-start gap-2.5 text-sm">
                        <MemberAvatar name={comment.displayName} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-baseline gap-x-2">
                              <Link
                                to={`/u/${comment.username}`}
                                className="font-medium text-ink hover:text-accent transition-colors"
                              >
                                {comment.displayName}
                              </Link>
                              <span className="text-xs font-mono text-ink-muted">
                                {formatRelativeDate(comment.createdAt)}
                              </span>
                            </div>
                            {canDel ? (
                              confirmDeleteCommentId === comment.id ? (
                                <span className="text-xs flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await onDeleteComment(disc.id, comment.id);
                                      setConfirmDeleteCommentId(null);
                                    }}
                                    className="text-danger cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCommentId(null)}
                                    className="text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCommentId(comment.id)}
                                  className="text-xs text-ink-muted hover:text-danger cursor-pointer shrink-0"
                                >
                                  Delete
                                </button>
                              )
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-ink-secondary leading-relaxed">{comment.content}</p>
                        </div>
                      </div>
                    );
                  })}

                  {currentUserId ? (
                    <form
                      onSubmit={(e) => handleSubmitReply(e, disc.id)}
                      className="flex gap-2 pt-1"
                    >
                      <input
                        value={replyDrafts[disc.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [disc.id]: e.target.value }))
                        }
                        placeholder="Write a reply..."
                        aria-label={`Reply to ${disc.title}`}
                        className="flex-1 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        size="sm"
                        disabled={busyAction === `reply-${disc.id}`}
                      >
                        {busyAction === `reply-${disc.id}` ? 'Sending...' : 'Reply'}
                      </Button>
                    </form>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
