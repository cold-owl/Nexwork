import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ExternalLink,
  Flag,
  MessageSquare,
  Plus,
  Search,
  Star,
  Users,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import {
  CHALLENGE_CATEGORIES,
  CHALLENGE_DIFFICULTIES,
  computeChallengeCategoryLabel,
} from '../lib/ecosystemPlatform';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { GithubRepoPicker } from '../components/github/GithubRepoPicker';

interface ChallengeRecord {
  id: string;
  slug: string;
  creatorUserId: string;
  creatorUsername: string | null;
  creatorDisplayName: string | null;
  guildId: string | null;
  guildName: string | null;
  guildSlug: string | null;
  title: string;
  summary: string;
  description: string;
  category: string;
  difficulty: string;
  skills: string[];
  expectedOutcome: string;
  acceptanceCriteria: string;
  referenceLinks: string[];
  githubRepoUrl: string | null;
  githubIssueUrl: string | null;
  deadlineAt: string | null;
  rewardPoints: number;
  financialRewardNote: string;
  participationMode: string;
  visibility: string;
  status: string;
  starsCount: number;
  submissionsCount: number;
  viewerStarred: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SubmissionRecord {
  id: string;
  submitterUserId: string;
  submitterUsername: string | null;
  submitterDisplayName: string | null;
  guildName: string | null;
  squadName: string | null;
  revisionNumber: number;
  title: string;
  summary: string;
  githubRepoUrl: string | null;
  githubPrUrl: string | null;
  demoUrl: string | null;
  docsUrl: string | null;
  videoUrl: string | null;
  githubVerified: boolean;
  githubEvidenceNote: string;
  status: string;
  createdAt: string;
}

interface ReviewRecord {
  id: string;
  submissionId: string;
  reviewerUsername: string;
  reviewerDisplayName: string;
  reviewType: string;
  body: string;
  score: number | null;
  createdAt: string;
}

interface AwardRecord {
  id: string;
  submissionId: string;
  awardRank: number;
  awardedPoints: number;
  isPartial: boolean;
  allocations: Array<{ userId: string; username: string; points: number; note?: string }>;
  decisionExplanation: string;
  awardedByUsername: string;
  status: string;
  createdAt: string;
}

interface GuildEntryRecord {
  id: string;
  guildName: string;
  guildSlug: string;
  squadName: string | null;
  allocationNotes: string;
}

const inputCls =
  'w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none';
const labelCls = 'block text-xs font-medium text-ink-secondary mb-1.5';

function statusText(status: string): string {
  return status.replace(/_/g, ' ');
}

function formatDate(iso: string | null): string {
  if (!iso) return 'No deadline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'No deadline';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export default function ChallengesPage() {
  const { slug } = useParams<{ slug?: string }>();
  return slug ? <ChallengeDetailView slug={slug} /> : <ChallengeListView />;
}

function ChallengeListView() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [items, setItems] = useState<ChallengeRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);

  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [status, setStatus] = useState('');
  const [mode, setMode] = useState('');
  const [sort, setSort] = useState('stars');
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [newCategory, setNewCategory] = useState('web_development');
  const [newDifficulty, setNewDifficulty] = useState('intermediate');
  const [newMode, setNewMode] = useState('both');
  const [newVisibility, setNewVisibility] = useState('public');
  const [newRewardPoints, setNewRewardPoints] = useState('250');
  const [newFinancialNote, setNewFinancialNote] = useState('');
  const [newSkills, setNewSkills] = useState('');
  const [newExpected, setNewExpected] = useState('');
  const [newCriteria, setNewCriteria] = useState('');
  const [newRepoUrl, setNewRepoUrl] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [publishNow, setPublishNow] = useState(true);

  const limit = 18;

  useEffect(() => {
    updatePageSeo({
      title: 'Challenges',
      description: 'Solve real-world engineering problems, earn professional reputation points, and showcase accepted work.',
    });
  }, []);

  const loadChallenges = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMigrationPending(false);
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    params.set('sort', sort);
    if (q.trim()) params.set('q', q.trim());
    if (category) params.set('category', category);
    if (difficulty) params.set('difficulty', difficulty);
    if (status) params.set('status', status);
    if (mode) params.set('mode', mode);
    if (mine && user) params.set('mine', '1');
    try {
      const data = await apiRequest<{ challenges: ChallengeRecord[]; total: number }>(
        `/api/challenges?${params.toString()}`,
      );
      setItems(data.challenges ?? []);
      setTotal(Number(data.total ?? 0));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load challenges.';
      if (msg.includes('0021_draftwork_ecosystem.sql') || msg.toLowerCase().includes('migration')) {
        setMigrationPending(true);
      }
      setError(msg);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [category, difficulty, mine, mode, offset, q, sort, status, user]);

  useEffect(() => {
    loadChallenges();
  }, [loadChallenges]);

  const handleToggleStar = async (challenge: ChallengeRecord) => {
    if (!user) {
      navigate('/login?next=/challenges');
      return;
    }
    try {
      const res = await apiRequest<{ starred: boolean; starsCount: number }>(
        `/api/challenges/${encodeURIComponent(challenge.slug)}/star`,
        { method: 'POST' },
      );
      setItems((prev) =>
        prev.map((c) =>
          c.id === challenge.id ? { ...c, viewerStarred: res.starred, starsCount: res.starsCount } : c,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update star.');
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const skills = newSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiRequest<{ challenge: ChallengeRecord }>('/api/challenges', {
        method: 'POST',
        body: JSON.stringify({
          title,
          summary,
          description,
          category: newCategory,
          difficulty: newDifficulty,
          participationMode: newMode,
          visibility: newVisibility,
          rewardPoints: Number.parseInt(newRewardPoints, 10) || 100,
          financialRewardNote: newFinancialNote,
          skills,
          expectedOutcome: newExpected,
          acceptanceCriteria: newCriteria,
          githubRepoUrl: newRepoUrl || undefined,
          deadlineAt: newDeadline ? new Date(newDeadline).toISOString() : undefined,
          status: publishNow ? 'open' : 'draft',
        }),
      });
      setCreateOpen(false);
      navigate(`/challenges/${res.challenge.slug}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create challenge.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">Ecosystem · Challenges</p>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Problem Solving &amp; Challenges</h1>
          <p className="max-w-2xl text-sm text-ink-secondary leading-relaxed">
            Present real engineering problems, submit verified solutions, and earn Professional Reputation (PR) separate from Draftwork Points (DP) and Draftwork Commerce.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <LinkButton to="/leaderboards" variant="secondary" size="sm">Leaderboards</LinkButton>
          {user ? (
            <Button size="sm" onClick={() => setCreateOpen((v) => !v)}>
              <Plus className="w-4 h-4" />
              {createOpen ? 'Close form' : 'Create challenge'}
            </Button>
          ) : (
            <LinkButton to="/login?next=/challenges" size="sm">Sign in to post</LinkButton>
          )}
        </div>
      </div>

      {createOpen && user ? (
        <form onSubmit={handleCreate} className="border border-line bg-surface rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <h2 className="text-base font-semibold text-ink">Publish a new challenge</h2>
            <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={publishNow}
                onChange={(e) => setPublishNow(e.target.checked)}
                className="rounded border-line"
              />
              Open immediately (uncheck to save as draft)
            </label>
          </div>

          {createError ? (
            <p className="text-sm text-danger border border-line bg-canvas px-3 py-2 rounded-md">{createError}</p>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="ch-title">Challenge title</label>
              <input id="ch-title" className={inputCls} required minLength={5} maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Optimize SQLite read latency for paginated activity feeds" />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="ch-summary">Short summary</label>
              <input id="ch-summary" className={inputCls} maxLength={300} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="One-sentence problem overview shown in discovery listings." />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="ch-desc">Detailed problem statement</label>
              <textarea id="ch-desc" className={`${inputCls} min-h-[120px]`} required minLength={20} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe constraints, current behavior, reproduction context, and scope..." />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-cat">Category</label>
              <select id="ch-cat" className={inputCls} value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                {CHALLENGE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-diff">Difficulty</label>
              <select id="ch-diff" className={inputCls} value={newDifficulty} onChange={(e) => setNewDifficulty(e.target.value)}>
                {CHALLENGE_DIFFICULTIES.map((d) => (
                  <option key={d.id} value={d.id}>{d.label} (suggested up to {d.suggestedMaxPoints} rep)</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-mode">Participation mode</label>
              <select id="ch-mode" className={inputCls} value={newMode} onChange={(e) => setNewMode(e.target.value)}>
                <option value="both">Individual or guild/team</option>
                <option value="individual">Individual only</option>
                <option value="team">Guild / squad team only</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-vis">Visibility</label>
              <select id="ch-vis" className={inputCls} value={newVisibility} onChange={(e) => setNewVisibility(e.target.value)}>
                <option value="public">Public</option>
                <option value="private">Private (creator / guild members)</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-rep">Reputation points reward</label>
              <input id="ch-rep" type="number" min={0} max={10000} className={inputCls} value={newRewardPoints} onChange={(e) => setNewRewardPoints(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-deadline">Submission deadline (optional)</label>
              <input id="ch-deadline" type="date" className={inputCls} value={newDeadline} onChange={(e) => setNewDeadline(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-skills">Required skills (comma-separated)</label>
              <input id="ch-skills" className={inputCls} value={newSkills} onChange={(e) => setNewSkills(e.target.value)} placeholder="TypeScript, SQLite, Performance" />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-repo">Reference GitHub repo (optional)</label>
              <GithubRepoPicker
                id="ch-repo"
                value={newRepoUrl}
                onChange={setNewRepoUrl}
                compact
                placeholder="Select a GitHub repository (optional)…"
                manualPlaceholder="https://github.com/org/repo"
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-expected">Expected outcome</label>
              <textarea id="ch-expected" className={`${inputCls} min-h-[72px]`} value={newExpected} onChange={(e) => setNewExpected(e.target.value)} placeholder="Benchmarked PR or reproducible prototype." />
            </div>
            <div>
              <label className={labelCls} htmlFor="ch-criteria">Acceptance criteria</label>
              <textarea id="ch-criteria" className={`${inputCls} min-h-[72px]`} value={newCriteria} onChange={(e) => setNewCriteria(e.target.value)} placeholder="Tests pass, p95 latency reduced, clear documentation." />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="ch-fin">Optional external bounty / reward note (informational only; no platform escrow)</label>
              <input id="ch-fin" className={inputCls} value={newFinancialNote} onChange={(e) => setNewFinancialNote(e.target.value)} placeholder="e.g., Reputation only, or external open-source grant" />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={creating}>{creating ? 'Saving...' : publishNow ? 'Publish challenge' : 'Save draft'}</Button>
          </div>
        </form>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
        <div className="md:col-span-2 relative">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            aria-label="Search challenges"
            className={`${inputCls} pl-9`}
            placeholder="Search title, summary, or skill..."
            value={q}
            onChange={(e) => {
              setOffset(0);
              setQ(e.target.value);
            }}
          />
        </div>
        <select aria-label="Filter by category" className={inputCls} value={category} onChange={(e) => { setOffset(0); setCategory(e.target.value); }}>
          <option value="">All categories</option>
          {CHALLENGE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <select aria-label="Filter by difficulty" className={inputCls} value={difficulty} onChange={(e) => { setOffset(0); setDifficulty(e.target.value); }}>
          <option value="">All difficulties</option>
          {CHALLENGE_DIFFICULTIES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
        <select aria-label="Filter by status" className={inputCls} value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value); }}>
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="review">Under review</option>
          <option value="completed">Completed</option>
          <option value="disputed">Disputed</option>
        </select>
        <select aria-label="Sort challenges" className={inputCls} value={sort} onChange={(e) => { setOffset(0); setSort(e.target.value); }}>
          <option value="stars">Most starred</option>
          <option value="reward">Highest reward</option>
          <option value="newest">Newest</option>
          <option value="deadline">Upcoming deadline</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
        <div className="flex items-center gap-4">
          <select aria-label="Filter by participation mode" className="rounded border border-line bg-canvas px-2 py-1 text-xs text-ink-secondary" value={mode} onChange={(e) => { setOffset(0); setMode(e.target.value); }}>
            <option value="">Any mode</option>
            <option value="individual">Individual</option>
            <option value="team">Team / Guild</option>
            <option value="both">Individual or Team</option>
          </select>
          {user ? (
            <label className="flex items-center gap-2 cursor-pointer text-ink-secondary">
              <input type="checkbox" checked={mine} onChange={(e) => { setOffset(0); setMine(e.target.checked); }} />
              Only my challenges
            </label>
          ) : null}
        </div>
        <span className="font-mono tabular-nums">{total} challenge{total === 1 ? '' : 's'}</span>
      </div>

      {migrationPending ? (
        <EmptyState
          title="Challenges migration not yet applied"
          description="The Challenges schema (0021_draftwork_ecosystem.sql) has not been applied to this database environment yet. No placeholder records are shown."
        />
      ) : error ? (
        <div className="border border-line bg-surface rounded-lg px-4 py-3 text-sm text-danger">{error}</div>
      ) : loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} className="h-48" />)}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No challenges match these filters"
          description="Adjust your filters or publish the first problem statement for the community to solve."
          action={user ? <Button size="sm" onClick={() => setCreateOpen(true)}>Create challenge</Button> : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((c) => (
            <article key={c.id} className="border border-line bg-surface rounded-lg p-5 flex flex-col justify-between gap-4 hover:border-line-strong transition-colors">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-ink-muted">
                  <span>{computeChallengeCategoryLabel(c.category)}</span>
                  <span className="uppercase">{statusText(c.status)}</span>
                </div>
                <Link to={`/challenges/${c.slug}`} className="block group">
                  <h2 className="text-base font-semibold text-ink group-hover:text-accent transition-colors leading-snug">
                    {c.title}
                  </h2>
                </Link>
                <p className="text-sm text-ink-secondary line-clamp-3 leading-relaxed">
                  {c.summary || c.description}
                </p>
                {c.skills.length > 0 ? (
                  <p className="text-xs font-mono text-ink-muted truncate">{c.skills.slice(0, 4).join(' · ')}</p>
                ) : null}
              </div>

              <div className="border-t border-line pt-3 flex items-center justify-between gap-2 text-xs text-ink-secondary">
                <div className="space-y-0.5 font-mono tabular-nums">
                  <p className="text-ink font-medium">{c.rewardPoints} rep · {c.difficulty}</p>
                  <p className="text-ink-muted">{c.submissionsCount} submission{c.submissionsCount === 1 ? '' : 's'} · {formatDate(c.deadlineAt)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleStar(c)}
                  disabled={user?.id === c.creatorUserId}
                  title={user?.id === c.creatorUserId ? 'Creators cannot star their own challenge' : 'Star challenge'}
                  className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-xs font-mono text-ink-secondary hover:text-ink hover:border-line-strong disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Star className={`w-3.5 h-3.5 ${c.viewerStarred ? 'fill-current text-accent' : ''}`} />
                  {c.starsCount}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {total > limit ? (
        <div className="flex items-center justify-between border-t border-line pt-4">
          <Button variant="secondary" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</Button>
          <span className="text-xs font-mono text-ink-muted tabular-nums">
            Showing {offset + 1}–{Math.min(offset + limit, total)} of {total}
          </span>
          <Button variant="secondary" size="sm" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}

function ChallengeDetailView({ slug }: { slug: string }) {
  const { user } = useAuth();
  const [challenge, setChallenge] = useState<ChallengeRecord | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [awards, setAwards] = useState<AwardRecord[]>([]);
  const [guildEntries, setGuildEntries] = useState<GuildEntryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Submission state
  const [subTitle, setSubTitle] = useState('');
  const [subSummary, setSubSummary] = useState('');
  const [subRepo, setSubRepo] = useState('');
  const [subPr, setSubPr] = useState('');
  const [subDemo, setSubDemo] = useState('');
  const [subDocs, setSubDocs] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Review state
  const [reviewTextBySub, setReviewTextBySub] = useState<Record<string, string>>({});
  const [reviewTypeBySub, setReviewTypeBySub] = useState<Record<string, string>>({});

  // Award state
  const [awardTargetId, setAwardTargetId] = useState<string | null>(null);
  const [awardRank, setAwardRank] = useState('1');
  const [awardPoints, setAwardPoints] = useState('');
  const [awardExplanation, setAwardExplanation] = useState('');
  const [awardSplitRaw, setAwardSplitRaw] = useState('');
  const [markCompleted, setMarkCompleted] = useState(true);

  // Report state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{
        challenge: ChallengeRecord;
        submissions: SubmissionRecord[];
        reviews: ReviewRecord[];
        awards: AwardRecord[];
        guildEntries: GuildEntryRecord[];
      }>(`/api/challenges/${encodeURIComponent(slug)}`);
      setChallenge(data.challenge);
      setSubmissions(data.submissions ?? []);
      setReviews(data.reviews ?? []);
      setAwards(data.awards ?? []);
      setGuildEntries(data.guildEntries ?? []);
      setAwardPoints(String(data.challenge.rewardPoints));
      updatePageSeo({
        title: data.challenge.title,
        description: data.challenge.summary || data.challenge.description.slice(0, 150),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Challenge not found.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  if (loading) {
    return (
      <div className="max-w-[1100px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-8 w-48" />
        <SkeletonRow className="h-32" />
        <SkeletonRow className="h-64" />
      </div>
    );
  }

  if (error || !challenge) {
    return (
      <div className="max-w-[800px] mx-auto px-5 py-20">
        <EmptyState
          title="Unable to load challenge"
          description={error ?? 'This challenge may not exist or you may not have access.'}
          action={<LinkButton to="/challenges" variant="secondary">Back to challenges</LinkButton>}
        />
      </div>
    );
  }

  const isCreator = user?.id === challenge.creatorUserId;
  const isAdmin = user?.platformRole === 'admin';
  const isMod = user?.platformRole === 'moderator';
  const canManage = Boolean(isCreator || isAdmin || isMod);
  const canSubmit = Boolean(user && !isCreator && ['open', 'in_progress'].includes(challenge.status));

  const handleStar = async () => {
    if (!user) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ starred: boolean; starsCount: number }>(
        `/api/challenges/${encodeURIComponent(challenge.slug)}/star`,
        { method: 'POST' },
      );
      setChallenge({ ...challenge, viewerStarred: res.starred, starsCount: res.starsCount });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update star.');
    }
  };

  const handleStatusChange = async (nextStatus: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/challenges/${encodeURIComponent(challenge.slug)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadDetail();
      setNotice(`Challenge status updated to ${statusText(nextStatus)}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update status.');
    }
  };

  const handleSubmitSolution = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest(`/api/challenges/${encodeURIComponent(challenge.slug)}/submissions`, {
        method: 'POST',
        body: JSON.stringify({
          title: subTitle,
          summary: subSummary,
          githubRepoUrl: subRepo || undefined,
          githubPrUrl: subPr || undefined,
          demoUrl: subDemo || undefined,
          docsUrl: subDocs || undefined,
        }),
      });
      setSubTitle('');
      setSubSummary('');
      setSubRepo('');
      setSubPr('');
      setSubDemo('');
      setSubDocs('');
      await loadDetail();
      setNotice('Solution submitted and recorded.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostReview = async (submissionId: string) => {
    const bodyText = (reviewTextBySub[submissionId] ?? '').trim();
    const reviewType = reviewTypeBySub[submissionId] ?? 'comment';
    if (bodyText.length < 3) return;
    setNotice(null);
    try {
      await apiRequest(
        `/api/challenges/${encodeURIComponent(challenge.slug)}/submissions/${encodeURIComponent(submissionId)}/reviews`,
        {
          method: 'POST',
          body: JSON.stringify({ reviewType, body: bodyText }),
        },
      );
      setReviewTextBySub((p) => ({ ...p, [submissionId]: '' }));
      await loadDetail();
      setNotice('Review note posted.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to post review.');
    }
  };

  const handleIssueAward = async (e: FormEvent) => {
    e.preventDefault();
    if (!awardTargetId) return;
    setNotice(null);
    const totalPts = Number.parseInt(awardPoints, 10);
    const allocations = awardSplitRaw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [username, pts] = line.split(':').map((s) => s.trim());
        return { username, points: Number.parseInt(pts ?? '', 10) };
      });
    try {
      await apiRequest(`/api/challenges/${encodeURIComponent(challenge.slug)}/awards`, {
        method: 'POST',
        body: JSON.stringify({
          submissionId: awardTargetId,
          awardRank: Number.parseInt(awardRank, 10) || 1,
          awardedPoints: totalPts,
          isPartial: totalPts < challenge.rewardPoints,
          decisionExplanation: awardExplanation,
          allocations: allocations.length > 0 ? allocations : undefined,
          markCompleted,
        }),
      });
      setAwardTargetId(null);
      setAwardExplanation('');
      setAwardSplitRaw('');
      await loadDetail();
      setNotice('Award recorded in the append-only reputation ledger.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to issue award.');
    }
  };

  const handleReport = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/ecosystem/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'challenge',
          targetId: challenge.id,
          reason: reportReason,
        }),
      });
      setReportOpen(false);
      setReportReason('');
      setNotice('Dispute/report submitted for moderator review.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to submit report.');
    }
  };

  const repoHref = safeHref(challenge.githubRepoUrl);

  return (
    <div className="max-w-[1100px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/challenges" className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
          <ArrowLeft className="w-4 h-4" />
          Back to challenges
        </Link>
        <div className="flex items-center gap-2">
          {user && !isCreator ? (
            <Button variant="secondary" size="sm" onClick={handleStar}>
              <Star className={`w-3.5 h-3.5 ${challenge.viewerStarred ? 'fill-current text-accent' : ''}`} />
              {challenge.starsCount}
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-muted px-2 py-1">
              <Star className="w-3.5 h-3.5" /> {challenge.starsCount}
            </span>
          )}
          {user ? (
            <Button variant="ghost" size="sm" onClick={() => setReportOpen((v) => !v)}>
              <Flag className="w-3.5 h-3.5" />
              Report
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className="border border-line bg-surface rounded-md px-4 py-2.5 text-sm text-ink">{notice}</div>
      ) : null}

      {reportOpen ? (
        <form onSubmit={handleReport} className="border border-line bg-surface rounded-lg p-4 space-y-3">
          <label className={labelCls} htmlFor="rep-reason">Report or dispute reason</label>
          <input id="rep-reason" className={inputCls} required minLength={8} value={reportReason} onChange={(e) => setReportReason(e.target.value)} placeholder="Describe the policy violation or award dispute..." />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setReportOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Submit report</Button>
          </div>
        </form>
      ) : null}

      <header className="border border-line bg-surface rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-ink-muted">
          <span className="uppercase text-ink">{statusText(challenge.status)}</span>
          <span>{computeChallengeCategoryLabel(challenge.category)}</span>
          <span>{challenge.difficulty}</span>
          <span>Mode: {challenge.participationMode}</span>
          <span>Reward: {challenge.rewardPoints} rep</span>
          <span>Deadline: {formatDate(challenge.deadlineAt)}</span>
        </div>

        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">{challenge.title}</h1>
        {challenge.summary ? <p className="text-sm text-ink-secondary leading-relaxed">{challenge.summary}</p> : null}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4 text-xs text-ink-secondary">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Created by{' '}
              <Link to={`/u/${challenge.creatorUsername ?? ''}`} className="text-ink hover:text-accent font-medium">
                @{challenge.creatorUsername ?? 'unknown'}
              </Link>
            </span>
            {challenge.guildName && challenge.guildSlug ? (
              <span>
                Guild:{' '}
                <Link to={`/guilds/${challenge.guildSlug}`} className="text-ink hover:text-accent font-medium">
                  {challenge.guildName}
                </Link>
              </span>
            ) : null}
            {repoHref ? (
              <a href={repoHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                Reference repository <ExternalLink className="w-3 h-3" />
              </a>
            ) : null}
          </div>

          {canManage ? (
            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor="ch-status-select">Change challenge status</label>
              <select
                id="ch-status-select"
                className="rounded border border-line bg-canvas px-2.5 py-1 text-xs text-ink"
                value={challenge.status}
                onChange={(e) => handleStatusChange(e.target.value)}
              >
                <option value="draft">Draft</option>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="review">Under review</option>
                <option value="completed">Completed</option>
                <option value="disputed">Disputed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          ) : null}
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 space-y-6">
          <div className="border border-line bg-canvas-subtle rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-ink">Problem description</h2>
            <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">{challenge.description}</p>
            {challenge.expectedOutcome ? (
              <div className="pt-3 border-t border-line">
                <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Expected outcome</h3>
                <p className="mt-1.5 text-sm text-ink-secondary whitespace-pre-wrap">{challenge.expectedOutcome}</p>
              </div>
            ) : null}
            {challenge.acceptanceCriteria ? (
              <div className="pt-3 border-t border-line">
                <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Acceptance criteria</h3>
                <p className="mt-1.5 text-sm text-ink-secondary whitespace-pre-wrap">{challenge.acceptanceCriteria}</p>
              </div>
            ) : null}
          </div>

          {awards.length > 0 ? (
            <div className="border border-line bg-surface rounded-lg p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-accent" />
                <h2 className="text-base font-semibold text-ink">Awarded solutions</h2>
              </div>
              <div className="space-y-3">
                {awards.map((a) => (
                  <div key={a.id} className="border border-line bg-canvas rounded-md p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <span className="text-ink font-semibold">
                        Rank #{a.awardRank} · {a.awardedPoints} rep {a.isPartial ? '(partial)' : ''}
                      </span>
                      <span className="text-ink-muted uppercase">{a.status}</span>
                    </div>
                    <p className="text-sm text-ink-secondary">{a.decisionExplanation}</p>
                    {a.allocations.length > 0 ? (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-ink-muted">
                        {a.allocations.map((al) => (
                          <span key={al.userId}>@{al.username}: {al.points} rep</span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <section className="space-y-4">
            <h2 className="text-base font-semibold text-ink">Submissions ({submissions.length})</h2>
            {submissions.length === 0 ? (
              <EmptyState
                title="No solutions submitted yet"
                description={isCreator ? 'Community solvers can submit proposals while this challenge is open.' : 'Submit your approach, repository link, or PR to compete for reputation points.'}
              />
            ) : (
              submissions.map((sub) => {
                const subReviews = reviews.filter((r) => r.submissionId === sub.id);
                const links = [
                  { label: 'GitHub repo', url: safeHref(sub.githubRepoUrl) },
                  { label: 'Pull request', url: safeHref(sub.githubPrUrl) },
                  { label: 'Live demo', url: safeHref(sub.demoUrl) },
                  { label: 'Docs', url: safeHref(sub.docsUrl) },
                ].filter((l): l is { label: string; url: string } => Boolean(l.url));
                const canReviewSub = Boolean(user && (isCreator || isAdmin || isMod || user.id === sub.submitterUserId));

                return (
                  <article key={sub.id} className="border border-line bg-surface rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-ink-muted">
                          <span className="uppercase text-ink">{statusText(sub.status)}</span>
                          <span>Rev {sub.revisionNumber}</span>
                          <span>by @{sub.submitterUsername}</span>
                          {sub.guildName ? <span>· Guild: {sub.guildName}</span> : null}
                          {sub.squadName ? <span>· Squad: {sub.squadName}</span> : null}
                        </div>
                        <h3 className="mt-1 text-base font-semibold text-ink">{sub.title}</h3>
                      </div>
                      {(isCreator || isAdmin) && sub.submitterUserId !== challenge.creatorUserId ? (
                        <Button size="sm" variant="secondary" onClick={() => setAwardTargetId(sub.id)}>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Award
                        </Button>
                      ) : null}
                    </div>

                    <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">{sub.summary}</p>

                    {sub.githubVerified ? (
                      <p className="text-xs font-mono text-ink-muted">
                        GitHub repository verified against connected cache: {sub.githubEvidenceNote}
                      </p>
                    ) : null}

                    {links.length > 0 ? (
                      <div className="flex flex-wrap gap-3 text-xs">
                        {links.map((l) => (
                          <a key={l.label} href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                            {l.label} <ExternalLink className="w-3 h-3" />
                          </a>
                        ))}
                      </div>
                    ) : null}

                    {awardTargetId === sub.id ? (
                      <form onSubmit={handleIssueAward} className="border border-line bg-canvas rounded-md p-4 space-y-3">
                        <h4 className="text-xs font-mono uppercase tracking-wider text-ink">Issue award for this submission</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className={labelCls}>Award rank</label>
                            <input type="number" min={1} max={20} className={inputCls} value={awardRank} onChange={(e) => setAwardRank(e.target.value)} />
                          </div>
                          <div>
                            <label className={labelCls}>Points to award (max {challenge.rewardPoints} suggested)</label>
                            <input type="number" min={0} max={10000} className={inputCls} value={awardPoints} onChange={(e) => setAwardPoints(e.target.value)} />
                          </div>
                        </div>
                        <div>
                          <label className={labelCls}>Decision explanation</label>
                          <textarea className={`${inputCls} min-h-[68px]`} required minLength={10} value={awardExplanation} onChange={(e) => setAwardExplanation(e.target.value)} placeholder="Explain why this solution meets acceptance criteria." />
                        </div>
                        <div>
                          <label className={labelCls}>Optional team split (one per line: username:points, must sum to awarded points)</label>
                          <textarea className={`${inputCls} font-mono text-xs min-h-[56px]`} value={awardSplitRaw} onChange={(e) => setAwardSplitRaw(e.target.value)} placeholder={`alice:150\nbob:100`} />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                          <input type="checkbox" checked={markCompleted} onChange={(e) => setMarkCompleted(e.target.checked)} />
                          Mark challenge completed
                        </label>
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" size="sm" onClick={() => setAwardTargetId(null)}>Cancel</Button>
                          <Button type="submit" size="sm">Record award</Button>
                        </div>
                      </form>
                    ) : null}

                    {subReviews.length > 0 ? (
                      <div className="border-t border-line pt-3 space-y-2.5">
                        {subReviews.map((r) => (
                          <div key={r.id} className="text-xs border-l-2 border-line pl-3 space-y-0.5">
                            <p className="font-mono text-ink-muted">
                              @{r.reviewerUsername} · {r.reviewType.replace(/_/g, ' ')}
                              {r.score !== null ? ` · Score ${r.score}/100` : ''}
                            </p>
                            <p className="text-sm text-ink-secondary">{r.body}</p>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {canReviewSub ? (
                      <div className="border-t border-line pt-3 flex flex-col sm:flex-row gap-2">
                        <select
                          aria-label="Review type"
                          className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink sm:w-40"
                          value={reviewTypeBySub[sub.id] ?? 'comment'}
                          onChange={(e) => setReviewTypeBySub((p) => ({ ...p, [sub.id]: e.target.value }))}
                        >
                          <option value="comment">Comment</option>
                          <option value="question">Question</option>
                          {isCreator || isAdmin || isMod ? (
                            <>
                              <option value="revision_request">Request revision</option>
                              <option value="evaluation">Evaluation</option>
                            </>
                          ) : null}
                        </select>
                        <input
                          className={`${inputCls} py-1.5`}
                          placeholder="Add review note or question..."
                          value={reviewTextBySub[sub.id] ?? ''}
                          onChange={(e) => setReviewTextBySub((p) => ({ ...p, [sub.id]: e.target.value }))}
                        />
                        <Button size="sm" variant="secondary" onClick={() => handlePostReview(sub.id)}>
                          <MessageSquare className="w-3.5 h-3.5" />
                          Post
                        </Button>
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}
          </section>
        </section>

        <aside className="space-y-6">
          <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Challenge facts</h2>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Reputation reward</dt>
                <dd className="font-mono text-ink">{challenge.rewardPoints} rep</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Difficulty</dt>
                <dd className="text-ink capitalize">{challenge.difficulty}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Submissions</dt>
                <dd className="font-mono text-ink">{challenge.submissionsCount}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Deadline</dt>
                <dd className="font-mono text-ink">{formatDate(challenge.deadlineAt)}</dd>
              </div>
            </dl>
            {challenge.financialRewardNote ? (
              <p className="border-t border-line pt-3 text-xs text-ink-secondary">{challenge.financialRewardNote}</p>
            ) : null}
            {challenge.skills.length > 0 ? (
              <div className="border-t border-line pt-3">
                <p className="text-xs text-ink-muted mb-1">Skills</p>
                <p className="text-xs font-mono text-ink-secondary">{challenge.skills.join(', ')}</p>
              </div>
            ) : null}
          </div>

          {guildEntries.length > 0 ? (
            <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-ink-muted" />
                <h2 className="text-sm font-semibold text-ink">Participating guilds</h2>
              </div>
              <ul className="space-y-2 text-xs">
                {guildEntries.map((ge) => (
                  <li key={ge.id} className="border-b border-line last:border-0 pb-2 last:pb-0">
                    <Link to={`/guilds/${ge.guildSlug}`} className="font-medium text-ink hover:text-accent">
                      {ge.guildName}
                    </Link>
                    {ge.squadName ? <span className="text-ink-muted"> · Squad: {ge.squadName}</span> : null}
                    {ge.allocationNotes ? <p className="text-ink-secondary mt-0.5">{ge.allocationNotes}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {canSubmit ? (
            <form onSubmit={handleSubmitSolution} className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-ink">Submit a solution</h2>
              <div>
                <label className={labelCls} htmlFor="sub-title">Title</label>
                <input id="sub-title" className={inputCls} required minLength={4} value={subTitle} onChange={(e) => setSubTitle(e.target.value)} placeholder="Covering index & cursor query" />
              </div>
              <div>
                <label className={labelCls} htmlFor="sub-summary">Approach &amp; benchmarks</label>
                <textarea id="sub-summary" className={`${inputCls} min-h-[100px]`} required minLength={15} value={subSummary} onChange={(e) => setSubSummary(e.target.value)} placeholder="Explain your solution and reproducible results..." />
              </div>
              <div>
                <label className={labelCls} htmlFor="sub-repo">GitHub repository</label>
                <GithubRepoPicker
                  id="sub-repo"
                  value={subRepo}
                  onChange={setSubRepo}
                  compact
                  placeholder="Select a GitHub repository…"
                  manualPlaceholder="https://github.com/user/repo"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="sub-pr">GitHub PR URL (optional)</label>
                <input id="sub-pr" type="url" className={inputCls} value={subPr} onChange={(e) => setSubPr(e.target.value)} placeholder="https://github.com/org/repo/pull/12" />
              </div>
              <div>
                <label className={labelCls} htmlFor="sub-demo">Demo URL (optional)</label>
                <input id="sub-demo" type="url" className={inputCls} value={subDemo} onChange={(e) => setSubDemo(e.target.value)} />
              </div>
              <div>
                <label className={labelCls} htmlFor="sub-docs">Documentation URL (optional)</label>
                <input id="sub-docs" type="url" className={inputCls} value={subDocs} onChange={(e) => setSubDocs(e.target.value)} />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Submitting...' : 'Submit solution'}
              </Button>
            </form>
          ) : !user ? (
            <div className="border border-line bg-surface rounded-lg p-5 space-y-3 text-sm text-ink-secondary">
              <p>Sign in to submit a solution or star this challenge.</p>
              <LinkButton to={`/login?next=/challenges/${challenge.slug}`} className="w-full">Sign in</LinkButton>
            </div>
          ) : isCreator ? (
            <div className="border border-line bg-canvas-subtle rounded-lg p-4 text-xs text-ink-muted">
              Challenge creators cannot submit solutions or award points to themselves.
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
