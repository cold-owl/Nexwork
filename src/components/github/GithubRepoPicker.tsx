import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  Globe,
  Link2,
  Lock,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { parseGithubRepoUrl } from '../../lib/phase4';
import { apiRequest } from '../../services/api';

export interface GithubRepoOption {
  githubRepoId: string;
  fullName: string;
  owner: string;
  name: string;
  htmlUrl: string;
  description: string | null;
  defaultBranch: string;
  primaryLanguage: string | null;
  isPrivate: boolean;
  stargazersCount: number;
  linkedProject?: {
    projectId: string;
    slug: string;
    name: string;
  } | null;
}

interface ReposPayload {
  repositories: GithubRepoOption[];
  privateAccessAvailable?: boolean;
  privateAccessNotice?: string | null;
  hasMore?: boolean;
}

interface CacheEntry {
  userId: string;
  fetchedAt: number;
  repositories: GithubRepoOption[];
  privateAccessAvailable: boolean;
  privateAccessNotice: string | null;
  hasMore: boolean;
}

const CACHE_TTL_MS = 60_000;
let cachedRepos: CacheEntry | null = null;
let inflightRequest: Promise<CacheEntry> | null = null;

async function fetchUserRepos(userId: string, forceRefresh = false): Promise<CacheEntry> {
  if (!forceRefresh && cachedRepos && cachedRepos.userId === userId && Date.now() - cachedRepos.fetchedAt < CACHE_TTL_MS) {
    return cachedRepos;
  }
  if (!forceRefresh && inflightRequest) {
    return inflightRequest;
  }
  const url = forceRefresh
    ? '/api/github/repositories?per_page=100&sort=updated&refresh=1'
    : '/api/github/repositories?per_page=100&sort=updated';
  const req = apiRequest<ReposPayload>(url)
    .then((res) => {
      const entry: CacheEntry = {
        userId,
        fetchedAt: Date.now(),
        repositories: Array.isArray(res.repositories) ? res.repositories : [],
        privateAccessAvailable: res.privateAccessAvailable !== false,
        privateAccessNotice: res.privateAccessNotice ?? null,
        hasMore: Boolean(res.hasMore),
      };
      cachedRepos = entry;
      return entry;
    })
    .finally(() => {
      if (inflightRequest === req) {
        inflightRequest = null;
      }
    });
  inflightRequest = req;
  return req;
}

function normalizeRepoUrlForMatch(url: string): string {
  const parsed = parseGithubRepoUrl(url.trim());
  if (parsed) return parsed.canonicalUrl.toLowerCase();
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

export interface GithubRepoPickerProps {
  id?: string;
  value: string;
  onChange: (url: string) => void;
  onSelectRepo?: (repo: GithubRepoOption) => void;
  placeholder?: string;
  manualPlaceholder?: string;
  required?: boolean;
  allowManualUrl?: boolean;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

export function GithubRepoPicker({
  id,
  value,
  onChange,
  onSelectRepo,
  placeholder = 'Select a GitHub repository…',
  manualPlaceholder = 'https://github.com/owner/repository',
  required = false,
  allowManualUrl = true,
  disabled = false,
  compact = false,
  className = '',
}: GithubRepoPickerProps) {
  const { user } = useAuth();
  const autoId = useId();
  const controlId = id ?? autoId;
  const listboxId = `${controlId}-listbox`;

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const [repos, setRepos] = useState<GithubRepoOption[]>(() =>
    user && cachedRepos && cachedRepos.userId === user.id ? cachedRepos.repositories : [],
  );
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [privateNotice, setPrivateNotice] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const loadRepos = useCallback(
    async (forceRefresh = false) => {
      if (!user) return;
      setLoading(true);
      setLoadError(null);
      try {
        const entry = await fetchUserRepos(user.id, forceRefresh);
        setRepos(entry.repositories);
        setPrivateNotice(entry.privateAccessNotice);
        setHasMore(entry.hasMore);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not load your GitHub repositories.');
      } finally {
        setLoading(false);
      }
    },
    [user],
  );

  useEffect(() => {
    if (!user) {
      setRepos([]);
      setLoadError(null);
      return;
    }
    loadRepos(false);
  }, [user, loadRepos]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  // Focus search input when opening
  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    setQuery('');
    return undefined;
  }, [open]);

  const filteredRepos = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(needle) ||
        (r.description ?? '').toLowerCase().includes(needle) ||
        (r.primaryLanguage ?? '').toLowerCase().includes(needle),
    );
  }, [repos, query]);

  const normalizedValue = value.trim() ? normalizeRepoUrlForMatch(value) : '';
  const selectedRepo = useMemo(
    () => (normalizedValue ? repos.find((r) => normalizeRepoUrlForMatch(r.htmlUrl) === normalizedValue) ?? null : null),
    [repos, normalizedValue],
  );
  const parsedValue = useMemo(() => (value.trim() ? parseGithubRepoUrl(value.trim()) : null), [value]);

  const handleSelect = (repo: GithubRepoOption) => {
    onChange(repo.htmlUrl);
    onSelectRepo?.(repo);
    setOpen(false);
    setManualMode(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((idx) => (filteredRepos.length === 0 ? 0 : (idx + 1) % filteredRepos.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((idx) => (filteredRepos.length === 0 ? 0 : (idx - 1 + filteredRepos.length) % filteredRepos.length));
      return;
    }
    if (event.key === 'Enter' && filteredRepos[activeIndex]) {
      event.preventDefault();
      handleSelect(filteredRepos[activeIndex]);
    }
  };

  const heightCls = compact ? 'h-9 px-3 text-xs' : 'h-10 px-3 text-sm';

  // Fallback to manual URL input when signed out, GitHub repos unavailable, or user opted in
  const showManualInput = manualMode || !user || (Boolean(loadError) && repos.length === 0);

  if (showManualInput) {
    return (
      <div className={`space-y-1.5 ${className}`}>
        <div className="flex items-center gap-2">
          <input
            id={controlId}
            type="url"
            required={required}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={manualPlaceholder}
            className={`flex-1 min-w-0 nocturne-field text-ink font-mono placeholder:text-ink-muted focus:outline-none focus:border-accent ${heightCls}`}
          />
          {user && !loadError && repos.length > 0 ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setManualMode(false)}
              className="shrink-0 text-xs font-medium text-ink-secondary hover:text-ink whitespace-nowrap cursor-pointer px-1"
            >
              Use dropdown
            </button>
          ) : null}
        </div>
        {user && loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>
              Paste a URL above, or{' '}
              <Link to="/settings" className="text-ink hover:text-accent underline underline-offset-2">
                connect GitHub in Settings
              </Link>{' '}
              to pick from a dropdown.
            </span>
            <button
              type="button"
              onClick={() => {
                setManualMode(false);
                loadRepos(true);
              }}
              className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={`relative ${className}`} onKeyDown={handleKeyDown}>
      <button
        id={controlId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 bg-canvas border rounded-md text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
          open ? 'border-accent' : 'border-line hover:border-line-strong'
        } ${heightCls}`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          {selectedRepo ? (
            <>
              {selectedRepo.isPrivate ? (
                <Lock className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
              ) : (
                <Globe className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
              )}
              <span className="font-mono text-ink truncate">{selectedRepo.fullName}</span>
            </>
          ) : value.trim() ? (
            <>
              <Link2 className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
              <span className="font-mono text-ink truncate">
                {parsedValue ? `${parsedValue.owner}/${parsedValue.repo}` : value.trim()}
              </span>
            </>
          ) : (
            <span className="text-ink-muted truncate">
              {loading && repos.length === 0 ? 'Loading GitHub repositories…' : placeholder}
            </span>
          )}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {value.trim() && !disabled ? (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear selected repository"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  e.preventDefault();
                  onChange('');
                }
              }}
              className="p-0.5 text-ink-muted hover:text-ink rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          ) : null}
          <ChevronDown
            className={`w-4 h-4 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {open ? (
        <div
          className="absolute left-0 right-0 mt-1.5 z-40 rounded-md border border-line-strong bg-surface shadow-lg overflow-hidden"
        >
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-2 bg-canvas">
            <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              placeholder="Search repositories…"
              aria-label="Search GitHub repositories"
              className="flex-1 min-w-0 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => loadRepos(true)}
              disabled={loading}
              title="Refresh repositories from GitHub"
              aria-label="Refresh repositories from GitHub"
              className="p-1 text-ink-muted hover:text-ink rounded cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>

          <ul id={listboxId} role="listbox" className="max-h-64 overflow-y-auto divide-y divide-line">
            {loading && repos.length === 0 ? (
              <li className="px-3 py-4 text-xs text-ink-muted text-center">Loading your GitHub repositories…</li>
            ) : filteredRepos.length === 0 ? (
              <li className="px-3 py-4 text-xs text-ink-muted text-center">
                {repos.length === 0
                  ? 'No repositories found on your connected GitHub account.'
                  : `No repositories match “${query.trim()}”.`}
              </li>
            ) : (
              filteredRepos.map((repo, idx) => {
                const isSelected = normalizedValue === normalizeRepoUrlForMatch(repo.htmlUrl);
                const isActive = idx === activeIndex;
                return (
                  <li key={repo.githubRepoId || repo.fullName} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(repo)}
                      className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                        isActive ? 'bg-canvas' : 'bg-surface hover:bg-canvas'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          {repo.isPrivate ? (
                            <Lock className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                          ) : (
                            <Globe className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                          )}
                          <span className="font-mono text-xs font-medium text-ink truncate">{repo.fullName}</span>
                          {repo.linkedProject ? (
                            <span className="font-mono text-[10px] text-ink-muted shrink-0">· linked</span>
                          ) : null}
                        </span>
                        {isSelected ? <Check className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" /> : null}
                      </div>
                      {repo.description ? (
                        <p className="mt-0.5 text-[11px] text-ink-secondary truncate pl-4">{repo.description}</p>
                      ) : null}
                      <div className="mt-0.5 pl-4 flex items-center gap-3 text-[10px] font-mono text-ink-muted tabular-nums">
                        {repo.primaryLanguage ? <span>{repo.primaryLanguage}</span> : null}
                        <span className="inline-flex items-center gap-0.5">
                          <Star className="w-2.5 h-2.5" aria-hidden="true" /> {repo.stargazersCount}
                        </span>
                        <span>{repo.isPrivate ? 'private' : 'public'}</span>
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          <div className="border-t border-line bg-canvas px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span className="truncate">
              {hasMore ? 'Showing first 100 repos.' : `${repos.length} repo${repos.length === 1 ? '' : 's'}`}
              {privateNotice ? (
                <>
                  {' · '}
                  <Link to="/settings" className="text-ink-secondary hover:text-accent underline underline-offset-2">
                    Enable private repos
                  </Link>
                </>
              ) : null}
            </span>
            {allowManualUrl ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setManualMode(true);
                }}
                className="font-medium text-ink-secondary hover:text-ink cursor-pointer shrink-0"
              >
                Paste URL instead
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
