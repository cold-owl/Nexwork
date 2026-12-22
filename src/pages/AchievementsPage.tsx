import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import {
  ACHIEVEMENT_CATEGORY_LABELS,
  ACHIEVEMENT_SIGNIFICANCE_LABELS,
  emptyAchievementFacts,
  evaluateAchievements,
  type AchievementCategory,
  type AchievementFacts,
} from '../lib/ecoAchievements';
import { LinkButton } from '../components/ui/Button';
import { SkeletonRow } from '../components/ui/StateViews';

type FilterTab = 'all' | 'earned' | 'available';

export default function AchievementsPage() {
  const { user } = useAuth();
  const [facts, setFacts] = useState<AchievementFacts>(() => emptyAchievementFacts());
  const [loading, setLoading] = useState(Boolean(user));
  const [category, setCategory] = useState<'all' | AchievementCategory>('all');
  const [filter, setFilter] = useState<FilterTab>('all');

  useEffect(() => {
    updatePageSeo({
      title: 'Achievements & Progression',
      description:
        'Evidence-backed milestones recognizing real building, collaboration, learning, creation, community, and professional accomplishments on Draftwork.',
      path: '/achievements',
    });
  }, []);

  useEffect(() => {
    if (!user) {
      setFacts(emptyAchievementFacts());
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    // Query real endpoints independently; migration-gated or optional modules degrade gracefully to 0.
    Promise.all([
      apiRequest<{
        createdProjects: Array<{ memberCount?: number }>;
        joinedProjects: unknown[];
        contributions: Array<{ verificationStatus: string }>;
        upcomingMilestones?: Array<{ status: string }>;
      }>('/api/dashboard').catch(() => null),
      apiRequest<{ plans: Array<{ milestones: Array<{ completed: boolean }> }> }>('/api/mentorship/plans').catch(() => null),
      apiRequest<{ extensions: unknown[] }>('/api/extensions/me/published').catch(() => null),
      apiRequest<{ counts: { connections: number } }>('/api/network/dashboard').catch(() => null),
      apiRequest<{ stats: { completed: number } }>('/api/freelance/dashboard/seller').catch(() => null),
      apiRequest<{ portfolio: { headline?: string } }>(`/api/portfolio/${encodeURIComponent(user.username)}`).catch(() => null),
      apiRequest<{ posts: Array<{ userId: string }> }>('/api/community').catch(() => null),
    ])
      .then(([dash, learn, ext, net, seller, portfolio, community]) => {
        if (!active) return;
        const contribs = dash?.contributions ?? [];
        const verifiedCount = contribs.filter(
          (c) => c.verificationStatus === 'maintainer_approved' || c.verificationStatus === 'automatically_verified',
        ).length;
        const selfCount = contribs.filter((c) => c.verificationStatus === 'self_reported').length;
        const completedMilestones = (dash?.upcomingMilestones ?? []).filter((m) => m.status === 'completed').length;
        const plans = learn?.plans ?? [];
        const completedSteps = plans.reduce(
          (sum, p) => sum + (p.milestones ?? []).filter((m) => m.completed).length,
          0,
        );
        const myPosts = (community?.posts ?? []).filter((p) => p.userId === user.id).length;
        const createdProjects = dash?.createdProjects ?? [];
        const ledStructured =
          createdProjects.some((p) => (p.memberCount ?? 0) >= 2) || completedMilestones >= 1;

        setFacts({
          createdProjectsCount: createdProjects.length,
          joinedProjectsCount: dash?.joinedProjects?.length ?? 0,
          completedMilestonesCount: completedMilestones,
          verifiedContributionsCount: verifiedCount,
          selfReportedContributionsCount: selfCount,
          learningPlansCount: plans.length,
          completedLearningStepsCount: completedSteps,
          publishedExtensionsCount: ext?.extensions?.length ?? 0,
          communityPostsCount: myPosts,
          connectionsCount: net?.counts?.connections ?? 0,
          completedOrdersCount: seller?.stats?.completed ?? 0,
          hasPortfolioHeadline: Boolean(portfolio?.portfolio?.headline?.trim()),
          ledStructuredProject: ledStructured,
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const evaluated = useMemo(() => evaluateAchievements(facts), [facts]);
  const earnedCount = evaluated.filter((a) => a.earned).length;

  const visible = useMemo(() => {
    return evaluated.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (filter === 'earned' && !item.earned) return false;
      if (filter === 'available' && item.earned) return false;
      return true;
    });
  }, [evaluated, category, filter]);

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16">
      <header className="max-w-3xl pb-8 border-b border-line">
        <p className="text-xs font-medium text-ink-muted">Meaningful progression</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">
          Achievements
        </h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary max-w-[65ch]">
          Recognition for things you actually build, learn, ship, and contribute — never arbitrary XP or click-farming. Achievements stay separate from Draftwork Credits, community ratings, and developer reputation.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted tabular-nums">
          {user ? (
            <span className="text-ink font-medium">{earnedCount} of {evaluated.length} earned from verified records</span>
          ) : (
            <span>Catalog of {evaluated.length} evidence-backed milestones</span>
          )}
          <span aria-hidden="true">·</span>
          <Link to="/credits" className="text-accent hover:text-accent-hover inline-flex items-center gap-1">
            Credits ledger (separate)
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/ecosystem" className="text-accent hover:text-accent-hover inline-flex items-center gap-1">
            Trust &amp; rating model
          </Link>
        </div>
      </header>

      {!user ? (
        <div className="mt-8 rounded-lg border border-line bg-surface p-5 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-ink-secondary">
            Sign in to evaluate these achievements against your actual projects, contributions, learning plans, and published tools.
          </p>
          <LinkButton to="/login?next=/achievements" size="sm">Sign in</LinkButton>
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter by achievement status"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-canvas-subtle border border-line"
        >
          {(
            [
              { id: 'all', label: `All (${evaluated.length})` },
              { id: 'earned', label: `Earned (${earnedCount})` },
              { id: 'available', label: `In progress (${evaluated.length - earnedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-surface text-ink border border-line'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value as 'all' | AchievementCategory)}
          className="h-9 px-3 text-xs rounded-md border border-line bg-surface text-ink"
        >
          <option value="all">All categories</option>
          {Object.entries(ACHIEVEMENT_CATEGORY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="mt-6 divide-y divide-line border border-line rounded-lg bg-surface">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="p-5 space-y-2">
              <SkeletonRow className="h-4 w-1/3" />
              <SkeletonRow className="h-3.5 w-2/3" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <p className="mt-8 text-sm text-ink-muted">No achievements match the selected filters.</p>
      ) : (
        <div className="mt-6 divide-y divide-line border border-line rounded-lg bg-surface">
          {visible.map((item) => (
            <article
              key={item.id}
              className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4"
            >
              <div className="min-w-0 max-w-2xl">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <h2 className="text-sm font-semibold text-ink">{item.title}</h2>
                  <span className="text-ink-muted" aria-hidden="true">·</span>
                  <span className="text-ink-muted">{ACHIEVEMENT_CATEGORY_LABELS[item.category]}</span>
                  <span className="text-ink-muted" aria-hidden="true">·</span>
                  <span className="text-ink-muted">{ACHIEVEMENT_SIGNIFICANCE_LABELS[item.significance]}</span>
                  <span className="text-ink-muted" aria-hidden="true">·</span>
                  <span className={item.earned ? 'font-medium text-ok' : 'text-ink-muted'}>
                    {item.earned ? 'Earned' : user ? `${item.current} / ${item.target}` : 'Requirement'}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  {item.description}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Requirement: {item.requirement}
                  {user ? ` · Evidence: ${item.evidenceSummary}` : ''}
                </p>
              </div>
              <div className="shrink-0 md:pt-0.5">
                <Link
                  to={item.evidenceRoute}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors whitespace-nowrap"
                >
                  {item.earned ? 'View record' : 'Explore path'}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
