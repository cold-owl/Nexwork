import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Flag, MessageSquare, Pencil, Search, ThumbsUp, Trash2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useSpatial } from '../app/SpatialContext';
import { useOptionalWorld } from '../app/WorldContext';
import { COMMUNITY_CATEGORIES, type CommunityCategory, type CommunityPost, type ProjectSummary } from '../types/domain';
import { formatRelativeDate } from '../lib/format';
import { Button } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { CommunityTopicBar } from '../components/community/Community20Panels';
import { SpatialStage } from '../components/spatial/SpatialStage';

export default function CommunityPage() {
  const { user } = useAuth();
  const { tierConfig } = useSpatial();
  const world = useOptionalWorld();
  const showInlineStage = !world || !tierConfig.useWebGL;
  const navigate = useNavigate();

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<CommunityCategory | 'all'>('all');
  const [composerOpen, setComposerOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<CommunityCategory>('technical');
  const [projectId, setProjectId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<CommunityCategory>('technical');
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<string | null>(null);
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);

  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiRequest<{ posts: CommunityPost[] }>('/api/community');
      setPosts(res.posts);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load community posts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPosts();
  }, [loadPosts, user]);

  useEffect(() => {
    if (!composerOpen || projects.length > 0) return;
    apiRequest<{ projects: ProjectSummary[] }>('/api/projects')
      .then((res) => setProjects(res.projects))
      .catch(() => {
        // Optional project linking stays empty if unavailable
      });
  }, [composerOpen, projects.length]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visiblePosts = posts.filter((p) => {
    if (activeCategory !== 'all' && p.category !== activeCategory) return false;
    if (!normalizedQuery) return true;
    return (
      p.title.toLowerCase().includes(normalizedQuery) ||
      p.content.toLowerCase().includes(normalizedQuery) ||
      p.displayName.toLowerCase().includes(normalizedQuery) ||
      (p.projectName?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  });

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!user) {
      navigate('/login');
      return;
    }
    setPublishing(true);
    try {
      const res = await apiRequest<{ post: CommunityPost }>('/api/community', {
        method: 'POST',
        body: JSON.stringify({
          title,
          content,
          category,
          projectId: projectId || null,
        }),
      });
      setPosts((prev) => [res.post, ...prev]);
      setTitle('');
      setContent('');
      setProjectId('');
      setComposerOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setPublishing(false);
    }
  };

  const handleReact = async (postId: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    setActionError(null);
    try {
      const res = await apiRequest<{ post: CommunityPost }>(`/api/community/${postId}/react`, {
        method: 'POST',
      });
      setPosts((prev) => prev.map((p) => (p.id === postId ? res.post : p)));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update reaction.');
    }
  };

  const handleReply = async (postId: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    const text = (replyDrafts[postId] ?? '').trim();
    if (text.length < 2) {
      setActionError('Reply must be at least 2 characters.');
      return;
    }
    setActionError(null);
    try {
      const res = await apiRequest<{ post: CommunityPost }>(`/api/community/${postId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
      setPosts((prev) => prev.map((p) => (p.id === postId ? res.post : p)));
      setReplyDrafts((prev) => ({ ...prev, [postId]: '' }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not post reply.');
    }
  };

  const openComposer = () => {
    if (!user) navigate('/login?next=/community');
    else setComposerOpen((v) => !v);
  };

  const flashStatus = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice((cur) => (cur === msg ? null : cur)), 4000);
  };

  const startEditPost = (post: CommunityPost) => {
    setEditingPostId(post.id);
    setEditTitle(post.title);
    setEditContent(post.content);
    setEditCategory(post.category);
    setActionError(null);
  };

  const handleSavePostEdit = async (e: FormEvent, postId: string) => {
    e.preventDefault();
    setActionError(null);
    try {
      const res = await apiRequest<{ post: CommunityPost }>(`/api/community/${postId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle,
          content: editContent,
          category: editCategory,
        }),
      });
      setPosts((prev) => prev.map((p) => (p.id === postId ? res.post : p)));
      setEditingPostId(null);
      flashStatus('Post updated.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update post.');
    }
  };

  const handleDeletePost = async (postId: string) => {
    setActionError(null);
    try {
      await apiRequest(`/api/community/${postId}`, { method: 'DELETE' });
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setConfirmDeletePostId(null);
      flashStatus('Post deleted.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete post.');
    }
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    setActionError(null);
    try {
      await apiRequest(`/api/community/${postId}/comments/${commentId}`, { method: 'DELETE' });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, comments: p.comments.filter((c) => c.id !== commentId) } : p,
        ),
      );
      setConfirmDeleteCommentId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete reply.');
    }
  };

  const handleSubmitReport = async (e: FormEvent, postId: string) => {
    e.preventDefault();
    if (!user) {
      navigate('/login?next=/community');
      return;
    }
    setActionError(null);
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'post',
          targetId: postId,
          reason: reportReason.trim(),
        }),
      });
      setReportingPostId(null);
      setReportReason('');
      flashStatus('Report submitted for moderation review.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not submit report.');
    }
  };

  return (
    <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-14">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        {/* Sticky Left Column: Masthead + Frameless 3D Constellation + Vertical Topic Rail */}
        <aside className="lg:col-span-4 lg:sticky lg:top-8 space-y-6">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.16em] text-amber">
              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-amber" />
              Dispatches
            </p>
            <h1 className="mt-2 font-display text-4xl font-semibold tracking-[-0.03em] leading-[1.0] text-ink">
              Community
            </h1>
            <p className="mt-3 text-sm text-ink-secondary leading-relaxed">
              Technical questions, project notes, architecture logs, and open engineering conversations.
            </p>
            <div className="mt-5">
              <Button onClick={openComposer}>
                {composerOpen ? 'Close editor' : 'New dispatch'}
              </Button>
            </div>
          </div>

          {showInlineStage ? (
            <div className="border-y border-line py-2">
              <SpatialStage
                kind="community"
                frameless
                data={{
                  seed: `community:${activeCategory}`,
                  primaryCount: visiblePosts.length,
                  activeLabel: activeCategory,
                }}
                caption={`${visiblePosts.length} active ${visiblePosts.length === 1 ? 'thread' : 'threads'} · ${activeCategory}`}
                heightClass="h-[220px] lg:h-[240px]"
              />
            </div>
          ) : null}

          <CommunityTopicBar signedIn={Boolean(user)} />
        </aside>

        {/* Right Column: Hairline Filter Rail + Open Dispatch Feed */}
        <div className="lg:col-span-8 min-w-0">
          <div className="pb-4 border-b border-line space-y-3">
            <div className="overflow-x-auto">
              <div className="flex items-center gap-x-4 gap-y-2 min-w-max">
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className={`relative pb-2 text-[11px] font-mono uppercase tracking-[0.08em] transition-colors cursor-pointer tabular-nums ${
                    activeCategory === 'all'
                      ? 'text-ink'
                      : 'text-ink-muted hover:text-ink-secondary'
                  }`}
                >
                  All <span className="ml-1 text-ink-muted">{posts.length}</span>
                  {activeCategory === 'all' ? (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-amber" aria-hidden="true" />
                  ) : null}
                </button>
                {COMMUNITY_CATEGORIES.map((cat) => {
                  const count = posts.filter((p) => p.category === cat.id).length;
                  const isActive = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(cat.id)}
                      className={`relative pb-2 text-[11px] font-mono uppercase tracking-[0.08em] transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                        isActive ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary'
                      }`}
                    >
                      {cat.label}
                      {count > 0 ? <span className="ml-1 text-ink-muted">{count}</span> : null}
                      {isActive ? (
                        <span className="absolute inset-x-0 bottom-0 h-[2px] bg-amber" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="relative max-w-xs">
              <label htmlFor="community-search" className="sr-only">
                Search community posts
              </label>
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-0 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                id="community-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter threads..."
                className="w-full h-8 pl-5 pr-2 text-xs bg-transparent border-0 text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </div>
          </div>

      {statusNotice ? (
        <div role="status" className="mt-4 pl-4 py-1.5 border-l-2 border-accent text-xs text-ink">
          {statusNotice}
        </div>
      ) : null}

      {actionError ? (
        <div role="alert" className="mt-4 pl-4 py-1.5 border-l-2 border-danger text-xs text-danger">
          {actionError}
        </div>
      ) : null}

      {composerOpen ? (
        <form onSubmit={handlePublish} className="my-6 border-y border-line py-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Clear, descriptive headline..."
              aria-label="Post title"
              className="sm:col-span-8 h-10 text-sm nocturne-field"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CommunityCategory)}
              aria-label="Post category"
              className="sm:col-span-4 h-10 text-sm nocturne-field"
            >
              {COMMUNITY_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id} className="bg-canvas text-ink">
                  {cat.label}
                </option>
              ))}
            </select>
          </div>
          {projects.length > 0 ? (
            <div>
              <label htmlFor="community-project" className="sr-only">
                Link related project (optional)
              </label>
              <select
                id="community-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full sm:w-auto sm:min-w-[260px] h-9 text-xs nocturne-field"
              >
                <option value="" className="bg-canvas text-ink">No linked project (optional)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id} className="bg-canvas text-ink">
                    Project: {p.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <textarea
            required
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Share context, findings, or the specific question you want feedback on."
            aria-label="Post content"
            className="w-full py-2 text-sm nocturne-field resize-y"
          />
          {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setComposerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={publishing}>
              {publishing ? 'Publishing...' : 'Publish post'}
            </Button>
          </div>
        </form>
      ) : null}

      {loadError ? (
        <div className="py-10">
          <EmptyState
            title="Could not load community feed"
            description={loadError}
            action={<Button variant="secondary" onClick={loadPosts}>Retry</Button>}
          />
        </div>
      ) : loading ? (
        <div className="py-8 space-y-4">
          {[1, 2, 3].map((i) => (
            <SkeletonRow key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : visiblePosts.length === 0 ? (
        <div className="py-10">
          <EmptyState
            title="No posts in this category yet"
            description="Start a technical conversation or switch to another category."
            action={
              <Button variant="secondary" onClick={openComposer}>
                New post
              </Button>
            }
          />
        </div>
      ) : (
        <div className="divide-y divide-line">
          {visiblePosts.map((post) => {
            const isAuthorOrAdmin = user && (user.id === post.userId || user.platformRole === 'admin');
            const isEditing = editingPostId === post.id;
            return (
            <article key={post.id} data-nocturne-row className="py-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-muted font-mono">
                  <span
                    aria-hidden="true"
                    className="w-6 h-6 rounded-full bg-amber/15 border border-amber/35 text-amber text-[10px] font-display font-semibold inline-flex items-center justify-center shrink-0"
                  >
                    {(post.displayName || post.username || 'D')
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase() ?? '')
                      .join('')}
                  </span>
                  <Link to={`/u/${post.username}`} className="text-ink hover:text-amber font-sans font-medium transition-colors">
                    {post.displayName}
                  </Link>
                  <span>&middot;</span>
                  <span className="text-amber/85">{COMMUNITY_CATEGORIES.find((c) => c.id === post.category)?.label ?? post.category}</span>
                  <span>&middot;</span>
                  <span>{formatRelativeDate(post.createdAt)}</span>
                  {post.isDemo ? (
                    <>
                      <span>&middot;</span>
                      <span>Sample data</span>
                    </>
                  ) : null}
                </div>
                {isAuthorOrAdmin && !isEditing ? (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => startEditPost(post)}
                      className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      Edit
                    </button>
                    {confirmDeletePostId === post.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          className="text-danger font-medium cursor-pointer"
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePostId(null)}
                          className="text-ink-muted hover:text-ink cursor-pointer"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePostId(post.id)}
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        Delete
                      </button>
                    )}
                  </div>
                ) : null}
              </div>

              {isEditing ? (
                <form onSubmit={(e) => handleSavePostEdit(e, post.id)} className="mt-4 space-y-4 border-l-2 border-accent pl-4 py-1">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                    <input
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      aria-label="Edit post title"
                      className="sm:col-span-8 h-9 text-sm nocturne-field"
                    />
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value as CommunityCategory)}
                      aria-label="Edit post category"
                      className="sm:col-span-4 h-9 text-xs nocturne-field"
                    >
                      {COMMUNITY_CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id} className="bg-canvas text-ink">
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    required
                    rows={3}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    aria-label="Edit post content"
                    className="w-full py-2 text-sm nocturne-field resize-y"
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setEditingPostId(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm">
                      Save changes
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <h2 className="mt-2 font-display text-xl font-semibold tracking-tight text-ink">{post.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                    {post.content}
                  </p>
                </>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-5 text-xs text-ink-muted">
                <button
                  type="button"
                  onClick={() => handleReact(post.id)}
                  aria-pressed={post.viewerReacted}
                  className={`inline-flex items-center gap-1.5 py-0.5 transition-colors cursor-pointer tabular-nums ${
                    post.viewerReacted
                      ? 'text-amber font-medium'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                  {post.reactionsCount}
                </button>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  {post.comments.length} {post.comments.length === 1 ? 'reply' : 'replies'}
                </span>
                {post.projectName && post.projectSlug ? (
                  <Link to={`/projects/${post.projectSlug}`} className="text-accent hover:underline">
                    {post.projectName}
                  </Link>
                ) : null}
                {user && user.id !== post.userId ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReportingPostId((cur) => (cur === post.id ? null : post.id));
                      setReportReason('');
                    }}
                    className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <Flag className="w-3 h-3" aria-hidden="true" />
                    Report
                  </button>
                ) : null}
              </div>

              {reportingPostId === post.id ? (
                <form
                  onSubmit={(e) => handleSubmitReport(e, post.id)}
                  className="mt-4 max-w-xl border-l-2 border-danger pl-4 py-1 flex flex-col sm:flex-row gap-3 items-start sm:items-end"
                >
                  <input
                    required
                    minLength={10}
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Briefly describe the issue (min. 10 characters)..."
                    aria-label="Report reason"
                    className="flex-1 w-full h-9 text-xs nocturne-field"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <Button type="submit" size="sm">
                      Submit report
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setReportingPostId(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : null}

              {(post.comments.length > 0 || user) ? (
                <div className="mt-5 pl-4 border-l border-line space-y-3">
                  {post.comments.map((c) => {
                    const canDelComment = user && (user.id === c.userId || user.platformRole === 'admin');
                    return (
                    <div key={c.id} className="text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <Link to={`/u/${c.username}`} className="font-medium text-ink hover:text-accent">
                            {c.displayName}
                          </Link>
                          <span className="ml-2 font-mono text-xs text-ink-muted">
                            {formatRelativeDate(c.createdAt)}
                          </span>
                        </div>
                        {canDelComment ? (
                          confirmDeleteCommentId === c.id ? (
                            <span className="text-xs flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteComment(post.id, c.id)}
                                className="text-danger cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCommentId(null)}
                                className="text-ink-muted cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCommentId(c.id)}
                              className="text-xs text-ink-muted hover:text-danger cursor-pointer"
                            >
                              Delete
                            </button>
                          )
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-ink-secondary">{c.content}</p>
                    </div>
                    );
                  })}
                  {user ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleReply(post.id);
                      }}
                      className="flex gap-2 pt-1 max-w-xl"
                    >
                      <input
                        value={replyDrafts[post.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                        }
                        placeholder="Add a constructive reply..."
                        aria-label={`Reply to ${post.title}`}
                        className="flex-1 h-9 text-xs nocturne-field"
                      />
                      <Button type="submit" variant="secondary" size="sm">
                        Reply
                      </Button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </article>
            );
          })}
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
