import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../services/api';
import { Button, LinkButton } from '../ui/Button';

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
 * Compact Dashboard panel displaying personal ecosystem activity, professional reputation
 * (strictly separate from DP and Draftwork Commerce), pending guild invitations, and quick navigation.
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
    <section className="border border-line bg-surface rounded-lg p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Ecosystem activity</h2>
          <p className="text-xs text-ink-secondary">
            Challenges, guilds, collaboration roles, and Professional Reputation (strictly separate from DP &amp; Draftwork Commerce).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton to="/challenges" variant="secondary" size="sm">Challenges</LinkButton>
          <LinkButton to="/guilds" variant="secondary" size="sm">Guilds</LinkButton>
          <LinkButton to="/collaboration" variant="secondary" size="sm">Open roles</LinkButton>
          <LinkButton to="/talent" variant="secondary" size="sm">Talent hub</LinkButton>
          <LinkButton to="/leaderboards" variant="secondary" size="sm">Leaderboards</LinkButton>
        </div>
      </div>

      {notice ? <p className="text-xs text-ink">{notice}</p> : null}

      {!data ? (
        <p className="text-xs text-ink-muted">
          Ecosystem activity summaries appear here once migration <span className="font-mono">0021_draftwork_ecosystem.sql</span> is active.
        </p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            <div className="border border-line bg-canvas rounded-md p-3.5">
              <p className="text-ink-muted">Professional rep</p>
              <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{data.reputationTotal}</p>
            </div>
            <div className="border border-line bg-canvas rounded-md p-3.5">
              <p className="text-ink-muted">Active guilds</p>
              <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{data.myGuilds.length}</p>
            </div>
            <div className="border border-line bg-canvas rounded-md p-3.5">
              <p className="text-ink-muted">Submissions</p>
              <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{data.mySubmissions.length}</p>
            </div>
            <div className="border border-line bg-canvas rounded-md p-3.5">
              <p className="text-ink-muted">Role applications</p>
              <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">{data.myCollabApplications.length}</p>
            </div>
          </div>

          {data.pendingGuildInvitations.length > 0 ? (
            <div className="space-y-2 border-t border-line pt-4">
              <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Pending guild invitations</h3>
              {data.pendingGuildInvitations.map((inv) => (
                <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 border border-line bg-canvas rounded-md px-3.5 py-2.5 text-xs">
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
          ) : null}

          {data.recentLedger.length > 0 ? (
            <div className="space-y-2 border-t border-line pt-4">
              <h3 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Recent reputation entries</h3>
              <ul className="divide-y divide-line text-xs">
                {data.recentLedger.slice(0, 5).map((entry) => (
                  <li key={entry.id} className="py-2 flex items-center justify-between gap-3">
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
