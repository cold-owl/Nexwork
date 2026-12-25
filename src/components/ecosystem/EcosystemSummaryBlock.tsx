import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Trophy, Users } from 'lucide-react';
import { apiRequest } from '../../services/api';

interface EcosystemUserSummary {
  username: string;
  reputation: {
    total: number;
    byCategory: Record<string, number>;
    separatedFromGamingAndNysor: boolean;
  };
  challenges: {
    createdCount: number;
    acceptedSolutionsCount: number;
    winsCount: number;
  };
  collaborationsAccepted: number;
  guilds: Array<{ slug: string; name: string; role: string }>;
  achievements: Array<{ key: string; title: string; description: string; category: string; awardedAt: string }>;
}

/**
 * Displays a user's professional Draftwork Ecosystem summary (reputation, accepted solutions,
 * guilds, and ecosystem achievements). Silently omits itself if migration 0021 is not applied.
 */
export function EcosystemSummaryBlock({ username }: { username: string }) {
  const [data, setData] = useState<EcosystemUserSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest<EcosystemUserSummary>(
          `/api/ecosystem/users/${encodeURIComponent(username)}/summary`,
        );
        if (!cancelled) setData(res);
      } catch {
        if (!cancelled) setData(null);
      }
    })();
    return () => { cancelled = true; };
  }, [username]);

  if (!data) return null;

  const hasActivity =
    data.reputation.total !== 0 ||
    data.challenges.createdCount > 0 ||
    data.challenges.acceptedSolutionsCount > 0 ||
    data.collaborationsAccepted > 0 ||
    data.guilds.length > 0 ||
    data.achievements.length > 0;

  if (!hasActivity) return null;

  return (
    <section className="border border-line bg-surface rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <Trophy className="w-4 h-4 text-accent" />
          <h2 className="text-sm font-semibold text-ink">Ecosystem reputation &amp; standing</h2>
        </div>
        <Link to="/leaderboards" className="text-xs text-accent hover:underline">
          View leaderboards
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
        <div>
          <p className="text-ink-muted">Reputation</p>
          <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{data.reputation.total}</p>
        </div>
        <div>
          <p className="text-ink-muted">Accepted solutions</p>
          <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{data.challenges.acceptedSolutionsCount}</p>
        </div>
        <div>
          <p className="text-ink-muted">Challenges created</p>
          <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{data.challenges.createdCount}</p>
        </div>
        <div>
          <p className="text-ink-muted">Roles accepted</p>
          <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{data.collaborationsAccepted}</p>
        </div>
      </div>

      {data.guilds.length > 0 ? (
        <div className="border-t border-line pt-3 space-y-2">
          <p className="text-xs text-ink-muted flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Guilds
          </p>
          <div className="flex flex-wrap gap-3 text-xs">
            {data.guilds.map((g) => (
              <Link key={g.slug} to={`/guilds/${g.slug}`} className="text-ink hover:text-accent">
                {g.name} <span className="font-mono text-ink-muted">({g.role})</span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {data.achievements.length > 0 ? (
        <div className="border-t border-line pt-3 space-y-2">
          <p className="text-xs text-ink-muted flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5" /> Achievements
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-secondary">
            {data.achievements.map((a) => (
              <span key={a.key} title={a.description}>{a.title}</span>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
