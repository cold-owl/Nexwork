import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, Compass, Users } from 'lucide-react';
import { apiRequest } from '../services/api';
import { updatePageSeo } from '../lib/seo';
import { LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

interface RecChallenge {
  slug: string;
  title: string;
  category: string;
  difficulty: string;
  rewardPoints: number;
  score: number;
  reasons: string[];
}

interface RecGuild {
  slug: string;
  name: string;
  description: string;
  memberCount: number;
  score: number;
  reasons: string[];
}

interface RecRole {
  id: string;
  title: string;
  projectSlug: string;
  projectName: string;
  collaborationType: string;
  compensationStatus: string;
  score: number;
  reasons: string[];
}

interface RecDeveloper {
  username: string;
  displayName: string;
  availability: string;
  skills: string[];
  verifiedContributions: number;
  score: number;
  reasons: string[];
}

export default function TalentHubPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);

  const [challenges, setChallenges] = useState<RecChallenge[]>([]);
  const [guilds, setGuilds] = useState<RecGuild[]>([]);
  const [roles, setRoles] = useState<RecRole[]>([]);
  const [developers, setDevelopers] = useState<RecDeveloper[]>([]);

  useEffect(() => {
    updatePageSeo({
      title: 'Talent Marketplace & Discovery',
      description: 'Discover opted-in developers, paid opportunities, freelance services, and explainable recommendations across Draftwork.',
    });
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      setMigrationPending(false);
      try {
        const res = await apiRequest<{
          challenges: RecChallenge[];
          guilds: RecGuild[];
          roles: RecRole[];
          developers: RecDeveloper[];
        }>('/api/ecosystem/recommendations');
        if (cancelled) return;
        setChallenges(res.challenges ?? []);
        setGuilds(res.guilds ?? []);
        setRoles(res.roles ?? []);
        setDevelopers(res.developers ?? []);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to load recommendations.';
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
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">Ecosystem · Talent Marketplace</p>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Talent, Hiring &amp; Discovery</h1>
          <p className="max-w-2xl text-sm text-ink-secondary leading-relaxed">
            Unified gateway to existing opportunities, freelance services, and consent-based talent discovery with transparent skill-matching explanations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton to="/opportunities" variant="secondary" size="sm">Opportunities</LinkButton>
          <LinkButton to="/services" variant="secondary" size="sm">Services &amp; orders</LinkButton>
          <LinkButton to="/collaboration" size="sm">Open roles</LinkButton>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Link to="/opportunities" className="border border-line bg-surface rounded-lg p-5 hover:border-line-strong transition-colors space-y-2">
          <div className="flex items-center justify-between text-ink">
            <Briefcase className="w-4 h-4 text-accent" />
            <ArrowRight className="w-4 h-4 text-ink-muted" />
          </div>
          <h2 className="text-base font-semibold text-ink">Jobs &amp; Paid Opportunities</h2>
          <p className="text-sm text-ink-secondary">Browse full-time roles, contracts, and organization listings backed by the existing Opportunities pipeline.</p>
        </Link>
        <Link to="/services" className="border border-line bg-surface rounded-lg p-5 hover:border-line-strong transition-colors space-y-2">
          <div className="flex items-center justify-between text-ink">
            <Compass className="w-4 h-4 text-accent" />
            <ArrowRight className="w-4 h-4 text-ink-muted" />
          </div>
          <h2 className="text-base font-semibold text-ink">Freelance Services &amp; Contracts</h2>
          <p className="text-sm text-ink-secondary">Discover independent developer services, scoped orders, milestones, and contract workflows.</p>
        </Link>
        <Link to="/collaboration" className="border border-line bg-surface rounded-lg p-5 hover:border-line-strong transition-colors space-y-2">
          <div className="flex items-center justify-between text-ink">
            <Users className="w-4 h-4 text-accent" />
            <ArrowRight className="w-4 h-4 text-ink-muted" />
          </div>
          <h2 className="text-base font-semibold text-ink">Co-Development Roles</h2>
          <p className="text-sm text-ink-secondary">Join open-source, startup, research, and hackathon project teams looking for collaborators.</p>
        </Link>
      </div>

      {migrationPending ? (
        <EmptyState
          title="Ecosystem recommendations migration pending"
          description="Use Opportunities, Services, and Organizations above while migration 0021_draftwork_ecosystem.sql is awaiting deployment."
        />
      ) : error ? (
        <div className="border border-line bg-surface rounded-lg px-4 py-3 text-sm text-danger">{error}</div>
      ) : loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <SkeletonRow key={i} className="h-44" />)}
        </div>
      ) : (
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-ink">Discoverable developers (opt-in only)</h2>
              <Link to="/settings" className="text-xs text-accent hover:underline">Manage your visibility</Link>
            </div>
            {developers.length === 0 ? (
              <p className="text-sm text-ink-muted border border-line bg-canvas-subtle rounded-lg px-5 py-6">
                No opted-in developer profiles match yet. Members can opt into talent discovery inside Settings.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {developers.map((d) => (
                  <article key={d.username} className="border border-line bg-surface rounded-lg p-5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Link to={`/u/${d.username}`} className="font-semibold text-ink hover:text-accent">
                        {d.displayName}
                      </Link>
                      <span className="text-xs font-mono text-ink-muted">{d.availability}</span>
                    </div>
                    <p className="text-xs font-mono text-ink-muted">@{d.username} · {d.verifiedContributions} verified</p>
                    {d.skills.length > 0 ? <p className="text-xs text-ink-secondary">{d.skills.join(' · ')}</p> : null}
                    <p className="text-xs text-ink-muted border-t border-line pt-2">{d.reasons.join(' · ')}</p>
                    <div className="flex gap-3 pt-1 text-xs">
                      <Link to={`/u/${d.username}`} className="text-accent hover:underline">Profile</Link>
                      <Link to={`/portfolio/${d.username}`} className="text-ink-secondary hover:text-ink">Portfolio</Link>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Recommended challenges</h2>
                <Link to="/challenges" className="text-xs text-accent hover:underline">All</Link>
              </div>
              {challenges.length === 0 ? (
                <p className="text-xs text-ink-muted">No open challenges right now.</p>
              ) : (
                challenges.map((c) => (
                  <Link key={c.slug} to={`/challenges/${c.slug}`} className="block border border-line bg-surface rounded-lg p-4 hover:border-line-strong space-y-1">
                    <p className="text-sm font-medium text-ink">{c.title}</p>
                    <p className="text-xs font-mono text-ink-muted">{c.rewardPoints} rep · {c.difficulty}</p>
                    <p className="text-xs text-ink-secondary">{c.reasons[0]}</p>
                  </Link>
                ))
              )}
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Open collaboration roles</h2>
                <Link to="/collaboration" className="text-xs text-accent hover:underline">All</Link>
              </div>
              {roles.length === 0 ? (
                <p className="text-xs text-ink-muted">No open collaboration roles right now.</p>
              ) : (
                roles.map((r) => (
                  <Link key={r.id} to="/collaboration" className="block border border-line bg-surface rounded-lg p-4 hover:border-line-strong space-y-1">
                    <p className="text-sm font-medium text-ink">{r.title}</p>
                    <p className="text-xs font-mono text-ink-muted">{r.projectName} · {r.compensationStatus}</p>
                    <p className="text-xs text-ink-secondary">{r.reasons[0]}</p>
                  </Link>
                ))
              )}
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Recruiting guilds</h2>
                <Link to="/guilds" className="text-xs text-accent hover:underline">All</Link>
              </div>
              {guilds.length === 0 ? (
                <p className="text-xs text-ink-muted">No recruiting guilds yet.</p>
              ) : (
                guilds.map((g) => (
                  <Link key={g.slug} to={`/guilds/${g.slug}`} className="block border border-line bg-surface rounded-lg p-4 hover:border-line-strong space-y-1">
                    <p className="text-sm font-medium text-ink">{g.name}</p>
                    <p className="text-xs font-mono text-ink-muted">{g.memberCount} member{g.memberCount === 1 ? '' : 's'}</p>
                    <p className="text-xs text-ink-secondary">{g.reasons[0]}</p>
                  </Link>
                ))
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
