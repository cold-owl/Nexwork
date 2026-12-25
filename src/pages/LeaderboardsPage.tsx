import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, ShieldCheck, Trophy } from 'lucide-react';
import { apiRequest } from '../services/api';
import { PROFESSIONAL_REPUTATION_RULES } from '../lib/ecosystemPlatform';
import { updatePageSeo } from '../lib/seo';
import { LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

type LeaderboardTab = 'solvers' | 'creators' | 'collaborators' | 'guilds' | 'squads';

interface UserRankRow {
  username: string;
  displayName: string;
  points: number;
  acceptedSolutions?: number;
  challengesCreated?: number;
  rolesAccepted?: number;
}

interface GuildRankRow {
  slug: string;
  name: string;
  memberCount: number;
  points: number;
}

interface SquadRankRow {
  slug: string;
  name: string;
  guildSlug: string;
  guildName: string;
  specialization: string;
  memberCount: number;
  points: number;
}

interface AchievementRow {
  key: string;
  title: string;
  description: string;
  category: string;
  bonusPoints: number;
  earnedCount: number;
}

const TABS: Array<{ id: LeaderboardTab; label: string }> = [
  { id: 'solvers', label: 'Top Solvers' },
  { id: 'creators', label: 'Top Problem Creators' },
  { id: 'collaborators', label: 'Top Collaborators' },
  { id: 'guilds', label: 'Top Guilds' },
  { id: 'squads', label: 'Top Squads' },
];

export default function LeaderboardsPage() {
  const [tab, setTab] = useState<LeaderboardTab>('solvers');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);

  const [solvers, setSolvers] = useState<UserRankRow[]>([]);
  const [creators, setCreators] = useState<UserRankRow[]>([]);
  const [collaborators, setCollaborators] = useState<UserRankRow[]>([]);
  const [guilds, setGuilds] = useState<GuildRankRow[]>([]);
  const [squads, setSquads] = useState<SquadRankRow[]>([]);
  const [achievements, setAchievements] = useState<AchievementRow[]>([]);

  useEffect(() => {
    updatePageSeo({
      title: 'Ecosystem Leaderboards & Reputation',
      description: 'Separate professional rankings for challenge solvers, problem creators, collaborators, guilds, and squads.',
    });
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      setMigrationPending(false);
      try {
        const [lb, ach] = await Promise.all([
          apiRequest<{
            solvers: UserRankRow[];
            creators: UserRankRow[];
            collaborators: UserRankRow[];
            guilds: GuildRankRow[];
            squads: SquadRankRow[];
          }>('/api/ecosystem/leaderboards'),
          apiRequest<{ achievements: AchievementRow[] }>('/api/ecosystem/achievements'),
        ]);
        if (cancelled) return;
        setSolvers(lb.solvers ?? []);
        setCreators(lb.creators ?? []);
        setCollaborators(lb.collaborators ?? []);
        setGuilds(lb.guilds ?? []);
        setSquads(lb.squads ?? []);
        setAchievements(ach.achievements ?? []);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to load leaderboards.';
        if (msg.includes('0021_draftwork_ecosystem.sql') || msg.toLowerCase().includes('migration')) {
          setMigrationPending(true);
        }
        setError(msg);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">Ecosystem · Reputation</p>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Leaderboards &amp; Recognition</h1>
          <p className="max-w-2xl text-sm text-ink-secondary leading-relaxed">
            Professional Draftwork reputation derived solely from an append-only ledger — strictly separate from Draftwork Points (DP), Draftwork Commerce, and progression XP.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton to="/gaming" variant="secondary" size="sm">Gaming Hub (XP)</LinkButton>
          <LinkButton to="/nysor" variant="secondary" size="sm">Nysor Lobby (Rank XP)</LinkButton>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-6 border-b border-line text-sm">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`pb-3 border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'border-accent-solid text-ink font-medium' : 'border-transparent text-ink-secondary hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {migrationPending ? (
        <EmptyState
          title="Reputation ledger migration not yet applied"
          description="Apply additive migration 0021_draftwork_ecosystem.sql to activate ecosystem leaderboards and achievements."
        />
      ) : error ? (
        <div className="border border-line bg-surface rounded-lg px-4 py-3 text-sm text-danger">{error}</div>
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} className="h-14" />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="lg:col-span-2 border border-line bg-surface rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line flex items-center gap-2">
              <Trophy className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-semibold text-ink">{TABS.find((t) => t.id === tab)?.label}</h2>
            </div>

            {tab === 'solvers' || tab === 'creators' || tab === 'collaborators' ? (
              (() => {
                const rows = tab === 'solvers' ? solvers : tab === 'creators' ? creators : collaborators;
                if (rows.length === 0) {
                  return <div className="p-8 text-sm text-ink-muted">No ranked entries yet. Complete challenges or collaborations to appear here.</div>;
                }
                return (
                  <div className="divide-y divide-line">
                    {rows.map((r, i) => (
                      <div key={r.username} className="px-5 py-3.5 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                          <span className="font-mono text-xs text-ink-muted w-6 tabular-nums">#{i + 1}</span>
                          <div className="min-w-0">
                            <Link to={`/u/${r.username}`} className="text-sm font-medium text-ink hover:text-accent truncate block">
                              {r.displayName} <span className="font-mono text-xs text-ink-muted">@{r.username}</span>
                            </Link>
                            <p className="text-xs text-ink-muted">
                              {tab === 'solvers'
                                ? `${r.acceptedSolutions ?? 0} accepted solution${r.acceptedSolutions === 1 ? '' : 's'}`
                                : tab === 'creators'
                                  ? `${r.challengesCreated ?? 0} published challenge${r.challengesCreated === 1 ? '' : 's'}`
                                  : `${r.rolesAccepted ?? 0} collaboration role${r.rolesAccepted === 1 ? '' : 's'} accepted`}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-sm font-medium text-ink tabular-nums whitespace-nowrap">{r.points} rep</span>
                      </div>
                    ))}
                  </div>
                );
              })()
            ) : tab === 'guilds' ? (
              guilds.length === 0 ? (
                <div className="p-8 text-sm text-ink-muted">No public guilds ranked yet.</div>
              ) : (
                <div className="divide-y divide-line">
                  {guilds.map((g, i) => (
                    <div key={g.slug} className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-4 min-w-0">
                        <span className="font-mono text-xs text-ink-muted w-6 tabular-nums">#{i + 1}</span>
                        <div>
                          <Link to={`/guilds/${g.slug}`} className="text-sm font-medium text-ink hover:text-accent">{g.name}</Link>
                          <p className="text-xs text-ink-muted">{g.memberCount} member{g.memberCount === 1 ? '' : 's'}</p>
                        </div>
                      </div>
                      <span className="font-mono text-sm font-medium text-ink tabular-nums">{g.points} rep</span>
                    </div>
                  ))}
                </div>
              )
            ) : squads.length === 0 ? (
              <div className="p-8 text-sm text-ink-muted">No squads ranked yet.</div>
            ) : (
              <div className="divide-y divide-line">
                {squads.map((s, i) => (
                  <div key={`${s.guildSlug}-${s.slug}`} className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <span className="font-mono text-xs text-ink-muted w-6 tabular-nums">#{i + 1}</span>
                      <div>
                        <Link to={`/guilds/${s.guildSlug}`} className="text-sm font-medium text-ink hover:text-accent">{s.name}</Link>
                        <p className="text-xs text-ink-muted">{s.guildName} · {s.specialization || 'General'} · {s.memberCount} member{s.memberCount === 1 ? '' : 's'}</p>
                      </div>
                    </div>
                    <span className="font-mono text-sm font-medium text-ink tabular-nums">{s.points} rep</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <aside className="space-y-6">
            <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-semibold text-ink">Reputation rules</h2>
              </div>
              <ul className="space-y-2 text-xs text-ink-secondary leading-relaxed list-disc pl-4">
                {PROFESSIONAL_REPUTATION_RULES.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </div>

            <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-ink-muted" />
                <h2 className="text-sm font-semibold text-ink">Ecosystem achievements</h2>
              </div>
              <ul className="divide-y divide-line">
                {achievements.map((a) => (
                  <li key={a.key} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-ink">{a.title}</span>
                      <span className="font-mono text-ink-muted">+{a.bonusPoints} rep</span>
                    </div>
                    <p className="text-xs text-ink-secondary">{a.description}</p>
                    <p className="text-[11px] font-mono text-ink-muted">{a.earnedCount} earned</p>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
