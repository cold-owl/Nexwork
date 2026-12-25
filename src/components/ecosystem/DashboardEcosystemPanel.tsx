import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../services/api';
import { Button } from '../ui/Button';

interface EcosystemOverview {
  reputationTotal: number;
  recentLedger: Array<{ id: string; category: string; amount: number; reason: string; createdAt: string }>;
  mySubmissions: Array<{ id: string; title: string; revisionNumber: number; status: string; challengeSlug: string; challengeTitle: string }>;
  myChallenges: Array<{ id: string; slug: string; title: string; status: string; rewardPoints: number; submissionsCount: number }>;
  myGuilds: Array<{ id: string; slug: string; name: string; role: string; memberCount: number }>;
  pendingGuildInvitations: Array<{ id: string; role: string; message: string; guildName: string; guildSlug: string; invitedByUsername: string }>;
  myCollabApplications: Array<{ id: string; status: string; roleTitle: string; projectSlug: string; projectName: string }>;
}

/**
 * Open hairline Dashboard panel displaying personal ecosystem activity, professional reputation
 * (strictly separate from DP and Draftwork Commerce), pending guild invitations, and quick links.
 */
export function DashboardEcosystemPanel() {
  const [data, setData] = useState<EcosystemOverview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<EcosystemOverview>('/api/ecosystem/me/overview');
      setData(res);
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleInviteRespond = async (inviteId: string, accept: boolean) => {
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/invitations/${encodeURIComponent(inviteId)}/respond`, {
        method: 'POST',
        body: JSON.stringify({ accept }),
      });
      await load();
      setNotice(accept ? 'Guild invitation accepted.' : 'Guild invitation declined.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to respond to invitation.');
    }
  };

  return (
    <section className="pt-8 border-t border-line space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">Ecosystem</p>
          <h2 className="mt-1 font-display text-xl font-semibold text-ink">Standing &amp; guilds</h2>
          <p className="mt-1 text-xs text-ink-secondary">
            Challenges, guilds, collaboration roles, and Professional Reputation (strictly separate from DP &amp; Draftwork Commerce).
          </p>
        </div>
        <nav aria-label="Ecosystem links" className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-mono">
          <Link to="/challenges" className="text-ink-secondary hover:text-accent transition-colors">Challenges</Link>
          <Link to="/guilds" className="text-ink-secondary hover:text-accent transition-colors">Guilds</Link>
          <Link to="/collaboration" className="text-ink-secondary hover:text-accent transition-colors">Open roles</Link>
          <Link to="/talent" className="text-ink-secondary hover:text-accent transition-colors">Talent hub</Link>
          <Link to="/leaderboards" className="text-ink-secondary hover:text-accent transition-colors">Leaderboards</Link>
        </nav>
      </div>

      {notice ? <p className="text-xs font-mono text-ink" role="status">{notice}</p> : null}

      {!data ? (
        <p className="text-xs text-ink-muted">
          Ecosystem activity summaries appear here once migration <span className="font-mono">0021_draftwork_ecosystem.sql</span> is active.
        </p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-5 py-5 border-y border-line">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted">Professional rep</p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink tabular-nums">{data.reputationTotal}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted">Active guilds</p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink tabular-nums">{data.myGuilds.length}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted">Submissions</p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink tabular-nums">{data.mySubmissions.length}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted">Role applications</p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink tabular-nums">{data.myCollabApplications.length}</p>
            </div>
          </div>

          {data.pendingGuildInvitations.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Pending guild invitations</h3>
              <div className="divide-y divide-line border-t border-b border-line">
                {data.pendingGuildInvitations.map((inv) => (
                  <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                    <div>
                      <Link to={`/guilds/${inv.guildSlug}`} className="font-medium text-ink hover:text-accent">
                        {inv.guildName}
                      </Link>{' '}
                      <span className="text-ink-muted">as {inv.role} · invited by @{inv.invitedByUsername}</span>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => handleInviteRespond(inv.id, true)}>Accept</Button>
                      <Button size="sm" variant="ghost" onClick={() => handleInviteRespond(inv.id, false)}>Decline</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {data.recentLedger.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Recent reputation entries</h3>
              <ul className="divide-y divide-line border-t border-b border-line text-xs">
                {data.recentLedger.slice(0, 5).map((entry) => (
                  <li key={entry.id} className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-ink-secondary truncate">{entry.reason}</span>
                    <span className="font-mono text-ink whitespace-nowrap tabular-nums">
                      {entry.amount > 0 ? `+${entry.amount}` : entry.amount} rep
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
