import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MessageSquare, ThumbsUp } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { COMMUNITY_CATEGORIES, type CommunityCategory, type CommunityPost, type ProjectSummary } from '../types/domain';
import { formatRelativeDate } from '../lib/format';
import { Button } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

export default function CommunityPage() {
  const { user } = useAuth();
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

  const visiblePosts =
    activeCategory === 'all' ? posts : posts.filter((p) => p.category === activeCategory);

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
    if (!user) navigate('/login');
    else setComposerOpen((v) => !v);
  };

  return (
    <div className="max-w-[960px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Community</h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Technical questions, project updates, research notes, and open engineering conversations.
          </p>
        </div>
        <Button onClick={openComposer}>
          {composerOpen ? 'Close editor' : 'New post'}
        </Button>
      </div>

      {/* Category tabs */}
      <div className="py-4 border-b border-line overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
              activeCategory === 'all'
                ? 'bg-surface text-ink border border-line'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            All <span className="font-mono text-ink-muted ml-1">{posts.length}</span>
          </button>
          {COMMUNITY_CATEGORIES.map((cat) => {
            const count = posts.filter((p) => p.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
                  activeCategory === cat.id
                    ? 'bg-surface text-ink border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                {cat.label}
                {count > 0 ? <span className="font-mono text-ink-muted ml-1">{count}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      {actionError ? (
        <div role="alert" className="mt-4 px-4 py-2.5 border border-danger/50 bg-surface rounded-md text-xs text-danger">
          {actionError}
        </div>
      ) : null}

      {composerOpen ? (
        <form onSubmit={handlePublish} className="my-6 border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Clear, descriptive headline..."
              aria-label="Post title"
              className="sm:col-span-8 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CommunityCategory)}
              aria-label="Post category"
              className="sm:col-span-4 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            >
              {COMMUNITY_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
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
                className="w-full sm:w-auto sm:min-w-[260px] h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink-secondary"
              >
                <option value="">No linked project (optional)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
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
            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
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
          {visiblePosts.map((post) => (
            <article key={post.id} className="py-7">
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted font-mono">
                <span>{COMMUNITY_CATEGORIES.find((c) => c.id === post.category)?.label ?? post.category}</span>
                <span>&middot;</span>
                <Link to={`/u/${post.username}`} className="text-ink-secondary hover:text-ink font-sans font-medium">
                  {post.displayName}
                </Link>
                <span>&middot;</span>
                <span>{formatRelativeDate(post.createdAt)}</span>
                {post.isDemo ? (
                  <>
                    <span>&middot;</span>
                    <span>Sample data</span>
                  </>
                ) : null}
              </div>

              <h2 className="mt-2 text-lg font-semibold tracking-tight text-ink">{post.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                {post.content}
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
                <button
                  type="button"
                  onClick={() => handleReact(post.id)}
                  aria-pressed={post.viewerReacted}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition-colors cursor-pointer tabular-nums ${
                    post.viewerReacted
                      ? 'border-accent text-accent bg-accent-soft'
                      : 'border-line text-ink-secondary hover:text-ink hover:bg-surface'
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
              </div>

              {(post.comments.length > 0 || user) ? (
                <div className="mt-5 pl-4 border-l border-line space-y-3">
                  {post.comments.map((c) => (
                    <div key={c.id} className="text-sm">
                      <Link to={`/u/${c.username}`} className="font-medium text-ink hover:text-accent">
                        {c.displayName}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-ink-muted">
                        {formatRelativeDate(c.createdAt)}
                      </span>
                      <p className="mt-0.5 text-ink-secondary">{c.content}</p>
                    </div>
                  ))}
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
                        className="flex-1 h-9 px-3 text-xs bg-surface border border-line rounded-md text-ink"
                      />
                      <Button type="submit" variant="secondary" size="sm">
                        Reply
                      </Button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
