import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, MessageSquare, Search, Users } from 'lucide-react';
import { apiRequest } from '../services/api';
import { ProjectCard } from '../components/projects/ProjectCard';
import { Button } from '../components/ui/Button';
import type { SearchResults } from '../types/domain';

const EMPTY_RESULTS: SearchResults = {
  projects: [],
  users: [],
  discussions: [],
  communityPosts: [],
};

interface ExtensionHit {
  id: string;
  slug: string;
  name: string;
  summary: string;
  kind: string;
  latestVersion: string;
  qualificationStatus: string;
}

export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeQuery = (searchParams.get('q') ?? '').trim();

  const [draftQuery, setDraftQuery] = useState(activeQuery);
  const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);
  const [extensions, setExtensions] = useState<ExtensionHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraftQuery(activeQuery);
    if (!activeQuery) {
      setResults(EMPTY_RESULTS);
      setExtensions([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      apiRequest<SearchResults>(`/api/search?q=${encodeURIComponent(activeQuery)}`),
      apiRequest<{ extensions: ExtensionHit[] }>(`/api/extensions?q=${encodeURIComponent(activeQuery)}`).catch(() => ({ extensions: [] })),
    ])
      .then(([data, extData]) => {
        if (!cancelled) {
          setResults({
            projects: data.projects ?? [],
            users: data.users ?? [],
            discussions: data.discussions ?? [],
            communityPosts: data.communityPosts ?? [],
          });
          setExtensions(extData.extensions ?? []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Search failed.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeQuery]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draftQuery.trim();
    if (trimmed) {
      setSearchParams({ q: trimmed });
    } else {
      setSearchParams({});
    }
  };

  const communityPosts = results.communityPosts ?? [];
  const totalCount =
    results.projects.length +
    results.users.length +
    results.discussions.length +
    communityPosts.length +
    extensions.length;

  return (
    <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-12">
      <div className="max-w-[680px]">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Search</h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          Find open projects, collaborators, discussions, community posts, and extensions — or press <span className="font-mono text-xs text-ink">Ctrl/⌘K</span> from anywhere to jump directly.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
              placeholder="Search Rust, spatial engine, SQLite, design..."
              aria-label="Global search query"
              autoFocus
              className="w-full h-11 pl-10 pr-4 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <Button type="submit" size="md">
            Search
          </Button>
        </form>
      </div>

      <div className="mt-10">
        {!activeQuery ? (
          <div className="rounded-lg border border-line bg-surface p-8 text-sm text-ink-secondary">
            Enter a technology, project name, role, or topic to search across the Draftwork workspace.
          </div>
        ) : loading ? (
          <div className="space-y-4">
            <div className="h-5 w-40 rounded-md bg-surface-hover animate-pulse" />
            <div className="h-28 w-full rounded-lg bg-surface-hover animate-pulse" />
            <div className="h-28 w-full rounded-lg bg-surface-hover animate-pulse" />
          </div>
        ) : error ? (
          <div role="alert" className="rounded-lg border border-danger/30 bg-surface p-6 text-sm text-danger">
            {error}
          </div>
        ) : totalCount === 0 ? (
          <div className="rounded-lg border border-line bg-surface p-8">
            <p className="text-sm font-medium text-ink">No results for “{activeQuery}”</p>
            <p className="mt-1 text-sm text-ink-secondary">
              Try a broader technology keyword or browse open projects in Discover.
            </p>
            <Link to="/discover" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
              Explore all projects
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : (
          <div className="space-y-10">
            <p className="text-xs font-mono text-ink-muted tabular-nums">
              {totalCount} result{totalCount === 1 ? '' : 's'} for “{activeQuery}”
            </p>

            {results.projects.length > 0 ? (
              <section>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-lg font-semibold text-ink">
                    Projects <span className="text-ink-muted font-mono text-xs ml-1 tabular-nums">{results.projects.length}</span>
                  </h2>
                  <Link to={`/discover?q=${encodeURIComponent(activeQuery)}`} className="text-xs font-medium text-accent hover:underline">
                    Filter in Discover
                  </Link>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {results.projects.map((project) => (
                    <ProjectCard key={project.id} project={project} />
                  ))}
                </div>
              </section>
            ) : null}

            {results.users.length > 0 ? (
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <Users className="w-4 h-4 text-ink-muted" />
                  <h2 className="text-lg font-semibold text-ink">
                    Developers <span className="text-ink-muted font-mono text-xs ml-1 tabular-nums">{results.users.length}</span>
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {results.users.map((dev) => (
                    <Link
                      key={dev.id}
                      to={`/u/${dev.username}`}
                      className="rounded-lg border border-line bg-surface p-4 hover:border-line-strong transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-sm text-ink">{dev.displayName}</p>
                        {dev.isDemo ? (
                          <span className="font-mono text-[11px] text-ink-muted">sample</span>
                        ) : null}
                      </div>
                      <p className="font-mono text-xs text-ink-muted mt-0.5">@{dev.username}</p>
                      {dev.bio ? (
                        <p className="mt-2 text-xs text-ink-secondary line-clamp-2">{dev.bio}</p>
                      ) : null}
                      {dev.skills.length > 0 ? (
                        <p className="mt-2 font-mono text-[11px] text-ink-muted truncate">
                          {dev.skills.slice(0, 4).join(' · ')}
                        </p>
                      ) : null}
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            {results.discussions.length > 0 ? (
              <section>
                <div className="flex items-center gap-2 mb-4">
                  <MessageSquare className="w-4 h-4 text-ink-muted" />
                  <h2 className="text-lg font-semibold text-ink">
                    Project discussions{' '}
                    <span className="text-ink-muted font-mono text-xs ml-1 tabular-nums">{results.discussions.length}</span>
                  </h2>
                </div>
                <div className="divide-y divide-line border-y border-line">
                  {results.discussions.map((disc) => (
                    <Link
                      key={disc.id}
                      to={`/projects/${disc.projectSlug}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-3.5 hover:bg-surface/60 px-2 -mx-2 rounded-md transition-colors"
                    >
                      <div>
                        <p className="text-sm font-medium text-ink">{disc.title}</p>
                        <p className="text-xs text-ink-secondary mt-0.5">
                          in <span className="text-ink">{disc.projectName}</span> · {disc.kind}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-muted">
                        {new Date(disc.createdAt).toLocaleDateString()}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            {communityPosts.length > 0 ? (
              <section>
                <h2 className="text-lg font-semibold text-ink mb-4">
                  Community posts{' '}
                  <span className="text-ink-muted font-mono text-xs ml-1 tabular-nums">{communityPosts.length}</span>
                </h2>
                <div className="divide-y divide-line border-y border-line">
                  {communityPosts.map((post) => (
                    <Link
                      key={post.id}
                      to="/community"
                      className="flex flex-wrap items-center justify-between gap-2 py-3.5 hover:bg-surface/60 px-2 -mx-2 rounded-md transition-colors"
                    >
                      <div>
                        <p className="text-sm font-medium text-ink">{post.title}</p>
                        <p className="text-xs text-ink-secondary mt-0.5">
                          by {post.displayName} (@{post.username}) · {post.category.replace(/_/g, ' ')}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-muted">
                        {new Date(post.createdAt).toLocaleDateString()}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            {extensions.length > 0 ? (
              <section>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-lg font-semibold text-ink">
                    Extensions &amp; tools{' '}
                    <span className="text-ink-muted font-mono text-xs ml-1 tabular-nums">{extensions.length}</span>
                  </h2>
                  <Link to="/extensions" className="text-xs font-medium text-accent hover:underline">
                    Open registry
                  </Link>
                </div>
                <div className="divide-y divide-line border-y border-line">
                  {extensions.map((ext) => (
                    <Link
                      key={ext.id}
                      to="/extensions"
                      className="flex flex-wrap items-center justify-between gap-2 py-3.5 hover:bg-surface/60 px-2 -mx-2 rounded-md transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{ext.name}</p>
                        <p className="text-xs text-ink-secondary mt-0.5">{ext.summary}</p>
                      </div>
                      <span className="font-mono text-xs text-ink-muted whitespace-nowrap">
                        v{ext.latestVersion} · {ext.qualificationStatus}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
