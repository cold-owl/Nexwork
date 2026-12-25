import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Search, Shield, UserPlus, Users } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { hasGuildPermission } from '../lib/ecosystemPlatform';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

interface GuildRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  rules: string;
  specializations: string[];
  skills: string[];
  visibility: string;
  recruitmentStatus: string;
  ownerUserId: string;
  ownerUsername: string | null;
  memberCount: number;
  squadCount: number;
  reputationTotal: number;
  createdAt: string;
}

interface GuildMemberRow {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: string;
  status: string;
  joinMessage: string;
  joinedAt: string;
}

interface SquadRow {
  id: string;
  slug: string;
  name: string;
  specialization: string;
  description: string;
  leaderUsername: string;
  memberCount: number;
  reputationTotal: number;
}

interface GuildHistoryRow {
  id: string;
  eventType: string;
  detail: string;
  username: string;
  actorUsername: string | null;
  createdAt: string;
}

interface GuildChallengeEntryRow {
  id: string;
  challengeSlug: string;
  challengeTitle: string;
  challengeStatus: string;
  rewardPoints: number;
  squadName: string | null;
  allocationNotes: string;
}

const inputCls =
  'w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none';
const labelCls = 'block text-xs font-medium text-ink-secondary mb-1.5';

export default function GuildsPage() {
  const { slug } = useParams<{ slug?: string }>();
  return slug ? <GuildDetailView slug={slug} /> : <GuildListView />;
}

function GuildListView() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [guilds, setGuilds] = useState<GuildRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);

  const [q, setQ] = useState('');
  const [recruitment, setRecruitment] = useState('');
  const [mine, setMine] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState('');
  const [specializations, setSpecializations] = useState('');
  const [skills, setSkills] = useState('');
  const [visibility, setVisibility] = useState('public');
  const [recruitmentStatus, setRecruitmentStatus] = useState('open');

  useEffect(() => {
    updatePageSeo({
      title: 'Guilds & Squads',
      description: 'Persistent developer communities, specialized squads, and team-based challenge entries on Draftwork.',
    });
  }, []);

  const loadGuilds = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMigrationPending(false);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (recruitment) params.set('recruitment', recruitment);
    if (mine && user) params.set('mine', '1');
    try {
      const data = await apiRequest<{ guilds: GuildRecord[]; total: number }>(`/api/guilds?${params.toString()}`);
      setGuilds(data.guilds ?? []);
      setTotal(Number(data.total ?? 0));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load guilds.';
      if (msg.includes('0021_draftwork_ecosystem.sql') || msg.toLowerCase().includes('migration')) {
        setMigrationPending(true);
      }
      setError(msg);
      setGuilds([]);
    } finally {
      setLoading(false);
    }
  }, [mine, q, recruitment, user]);

  useEffect(() => {
    loadGuilds();
  }, [loadGuilds]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{ guild: GuildRecord }>('/api/guilds', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          rules,
          specializations: specializations.split(',').map((s) => s.trim()).filter(Boolean),
          skills: skills.split(',').map((s) => s.trim()).filter(Boolean),
          visibility,
          recruitmentStatus,
        }),
      });
      setCreateOpen(false);
      navigate(`/guilds/${res.guild.slug}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create guild.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">Ecosystem · Guilds</p>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Developer Guilds &amp; Squads</h1>
          <p className="max-w-2xl text-sm text-ink-secondary leading-relaxed">
            Build persistent engineering communities with structured roles, recruit specialists, organize focused squads, and compete together in challenges.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton to="/leaderboards" variant="secondary" size="sm">Guild rankings</LinkButton>
          {user ? (
            <Button size="sm" onClick={() => setCreateOpen((v) => !v)}>
              <Plus className="w-4 h-4" />
              {createOpen ? 'Close form' : 'Create guild'}
            </Button>
          ) : (
            <LinkButton to="/login?next=/guilds" size="sm">Sign in to create</LinkButton>
          )}
        </div>
      </div>

      {createOpen && user ? (
        <form onSubmit={handleCreate} className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <h2 className="text-base font-semibold text-ink border-b border-line pb-3">Establish a new guild</h2>
          {createError ? <p className="text-sm text-danger">{createError}</p> : null}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="g-name">Guild name</label>
              <input id="g-name" className={inputCls} required minLength={3} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Distributed Systems Collective" />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="g-desc">Mission &amp; description</label>
              <textarea id="g-desc" className={`${inputCls} min-h-[96px]`} required minLength={10} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What problems does your guild focus on?" />
            </div>
            <div>
              <label className={labelCls} htmlFor="g-spec">Specializations (comma-separated)</label>
              <input id="g-spec" className={inputCls} value={specializations} onChange={(e) => setSpecializations(e.target.value)} placeholder="Systems, Databases, Edge" />
            </div>
            <div>
              <label className={labelCls} htmlFor="g-skills">Core skills (comma-separated)</label>
              <input id="g-skills" className={inputCls} value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Rust, TypeScript, SQLite" />
            </div>
            <div>
              <label className={labelCls} htmlFor="g-vis">Visibility</label>
              <select id="g-vis" className={inputCls} value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                <option value="public">Public</option>
                <option value="private">Private (members only)</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="g-rec">Recruitment status</label>
              <select id="g-rec" className={inputCls} value={recruitmentStatus} onChange={(e) => setRecruitmentStatus(e.target.value)}>
                <option value="open">Open to join requests</option>
                <option value="invite_only">Invite only</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="g-rules">Community rules (optional)</label>
              <textarea id="g-rules" className={`${inputCls} min-h-[72px]`} value={rules} onChange={(e) => setRules(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={creating}>{creating ? 'Creating...' : 'Create guild'}</Button>
          </div>
        </form>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="md:col-span-2 relative">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input aria-label="Search guilds" className={`${inputCls} pl-9`} placeholder="Search guild name or specialization..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select aria-label="Recruitment filter" className={inputCls} value={recruitment} onChange={(e) => setRecruitment(e.target.value)}>
          <option value="">All recruitment states</option>
          <option value="open">Open</option>
          <option value="invite_only">Invite only</option>
          <option value="closed">Closed</option>
        </select>
        <div className="flex items-center justify-between px-1 text-xs text-ink-muted">
          {user ? (
            <label className="flex items-center gap-2 cursor-pointer text-ink-secondary">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              My guilds
            </label>
          ) : <span />}
          <span className="font-mono tabular-nums">{total} guild{total === 1 ? '' : 's'}</span>
        </div>
      </div>

      {migrationPending ? (
        <EmptyState
          title="Guilds migration not yet applied"
          description="The Guilds schema (0021_draftwork_ecosystem.sql) has not been applied to this database environment yet."
        />
      ) : error ? (
        <div className="border border-line bg-surface rounded-lg px-4 py-3 text-sm text-danger">{error}</div>
      ) : loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} className="h-44" />)}
        </div>
      ) : guilds.length === 0 ? (
        <EmptyState
          title="No guilds found"
          description="Adjust your search or establish a guild for your technical focus area."
          action={user ? <Button size="sm" onClick={() => setCreateOpen(true)}>Create guild</Button> : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {guilds.map((g) => (
            <article key={g.id} className="border border-line bg-surface rounded-lg p-5 flex flex-col justify-between gap-4 hover:border-line-strong transition-colors">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono text-ink-muted">
                  <span>{g.recruitmentStatus.replace(/_/g, ' ')}</span>
                  <span>{g.visibility}</span>
                </div>
                <Link to={`/guilds/${g.slug}`} className="block group">
                  <h2 className="text-base font-semibold text-ink group-hover:text-accent transition-colors">{g.name}</h2>
                </Link>
                <p className="text-sm text-ink-secondary line-clamp-3 leading-relaxed">{g.description}</p>
                {g.specializations.length > 0 ? (
                  <p className="text-xs font-mono text-ink-muted truncate">{g.specializations.slice(0, 4).join(' · ')}</p>
                ) : null}
              </div>
              <div className="border-t border-line pt-3 flex items-center justify-between text-xs font-mono text-ink-secondary tabular-nums">
                <span>{g.memberCount} member{g.memberCount === 1 ? '' : 's'} · {g.squadCount} squad{g.squadCount === 1 ? '' : 's'}</span>
                <span className="text-ink">{g.reputationTotal} rep</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function GuildDetailView({ slug }: { slug: string }) {
  const { user } = useAuth();
  const [guild, setGuild] = useState<GuildRecord | null>(null);
  const [viewerMembership, setViewerMembership] = useState<{ role: string; status: string } | null>(null);
  const [members, setMembers] = useState<GuildMemberRow[]>([]);
  const [squads, setSquads] = useState<SquadRow[]>([]);
  const [history, setHistory] = useState<GuildHistoryRow[]>([]);
  const [entries, setEntries] = useState<GuildChallengeEntryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [joinMessage, setJoinMessage] = useState('');
  const [inviteUsername, setInviteUsername] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [squadName, setSquadName] = useState('');
  const [squadSpec, setSquadSpec] = useState('');
  const [challengeSlug, setChallengeSlug] = useState('');
  const [entrySquadId, setEntrySquadId] = useState('');
  const [allocationNotes, setAllocationNotes] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{
        guild: GuildRecord;
        viewerMembership: { role: string; status: string } | null;
        members: GuildMemberRow[];
        squads: SquadRow[];
        history: GuildHistoryRow[];
        challengeEntries: GuildChallengeEntryRow[];
      }>(`/api/guilds/${encodeURIComponent(slug)}`);
      setGuild(data.guild);
      setViewerMembership(data.viewerMembership);
      setMembers(data.members ?? []);
      setSquads(data.squads ?? []);
      setHistory(data.history ?? []);
      setEntries(data.challengeEntries ?? []);
      updatePageSeo({ title: data.guild.name, description: data.guild.description.slice(0, 150) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load guild.');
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
        <SkeletonRow className="h-8 w-40" />
        <SkeletonRow className="h-32" />
        <SkeletonRow className="h-64" />
      </div>
    );
  }

  if (error || !guild) {
    return (
      <div className="max-w-[800px] mx-auto px-5 py-20">
        <EmptyState
          title="Guild unavailable"
          description={error ?? 'This guild may be private or no longer exists.'}
          action={<LinkButton to="/guilds" variant="secondary">Back to guilds</LinkButton>}
        />
      </div>
    );
  }

  const activeRole = viewerMembership?.status === 'active' ? viewerMembership.role : null;
  const canManageMembers = hasGuildPermission(activeRole, 'manage_members');
  const canInvite = hasGuildPermission(activeRole, 'invite');
  const canCreateSquad = hasGuildPermission(activeRole, 'create_squad');
  const canEnterChallenge = hasGuildPermission(activeRole, 'enter_challenge');

  const handleJoin = async () => {
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/join`, {
        method: 'POST',
        body: JSON.stringify({ message: joinMessage }),
      });
      setJoinMessage('');
      await loadDetail();
      setNotice('Join request submitted.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to join guild.');
    }
  };

  const handleLeave = async () => {
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/leave`, { method: 'POST' });
      await loadDetail();
      setNotice('You have left the guild.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to leave guild.');
    }
  };

  const handleMemberUpdate = async (userId: string, payload: { status?: string; role?: string }) => {
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/members/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadDetail();
      setNotice('Member updated.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update member.');
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/invitations`, {
        method: 'POST',
        body: JSON.stringify({ username: inviteUsername, role: inviteRole }),
      });
      setInviteUsername('');
      await loadDetail();
      setNotice('Invitation sent.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to invite user.');
    }
  };

  const handleCreateSquad = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/squads`, {
        method: 'POST',
        body: JSON.stringify({ name: squadName, specialization: squadSpec }),
      });
      setSquadName('');
      setSquadSpec('');
      await loadDetail();
      setNotice('Squad created.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to create squad.');
    }
  };

  const handleJoinSquad = async (squadId: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/squads/${encodeURIComponent(squadId)}/join`, {
        method: 'POST',
      });
      await loadDetail();
      setNotice('Joined squad.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to join squad.');
    }
  };

  const handleEnterChallenge = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(guild.slug)}/challenges`, {
        method: 'POST',
        body: JSON.stringify({
          challengeSlug: challengeSlug.trim(),
          squadId: entrySquadId || null,
          allocationNotes,
        }),
      });
      setChallengeSlug('');
      setAllocationNotes('');
      await loadDetail();
      setNotice('Guild entered into challenge.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to enter challenge.');
    }
  };

  return (
    <div className="max-w-[1100px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex items-center justify-between">
        <Link to="/guilds" className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
          <ArrowLeft className="w-4 h-4" />
          Back to guilds
        </Link>
        {activeRole && activeRole !== 'owner' ? (
          <Button variant="secondary" size="sm" onClick={handleLeave}>Leave guild</Button>
        ) : null}
      </div>

      {notice ? (
        <div className="border border-line bg-surface rounded-md px-4 py-2.5 text-sm text-ink">{notice}</div>
      ) : null}

      <header className="border border-line bg-surface rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-ink-muted">
          <span className="uppercase text-ink">{guild.recruitmentStatus.replace(/_/g, ' ')}</span>
          <span>{guild.visibility}</span>
          <span>{guild.memberCount} member{guild.memberCount === 1 ? '' : 's'}</span>
          <span>{guild.squadCount} squad{guild.squadCount === 1 ? '' : 's'}</span>
          <span>{guild.reputationTotal} rep</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{guild.name}</h1>
        <p className="text-sm text-ink-secondary leading-relaxed whitespace-pre-wrap">{guild.description}</p>
        {guild.rules ? (
          <div className="border-t border-line pt-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-ink-muted">Rules</h2>
            <p className="mt-1 text-sm text-ink-secondary whitespace-pre-wrap">{guild.rules}</p>
          </div>
        ) : null}
        {!viewerMembership && user && guild.recruitmentStatus === 'open' ? (
          <div className="border-t border-line pt-4 flex flex-col sm:flex-row gap-2">
            <input className={inputCls} placeholder="Optional note to guild admins..." value={joinMessage} onChange={(e) => setJoinMessage(e.target.value)} />
            <Button onClick={handleJoin}>Request to join</Button>
          </div>
        ) : viewerMembership?.status === 'pending' ? (
          <p className="text-xs font-mono text-ink-muted border-t border-line pt-3">Your join request is awaiting review.</p>
        ) : null}
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 space-y-6">
          <div className="border border-line bg-surface rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-ink-muted" />
              <h2 className="text-base font-semibold text-ink">Members ({members.length})</h2>
            </div>
            <div className="divide-y divide-line">
              {members.map((m) => (
                <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <Link to={`/u/${m.username}`} className="text-sm font-medium text-ink hover:text-accent">
                      {m.displayName} <span className="font-mono text-xs text-ink-muted">@{m.username}</span>
                    </Link>
                    <p className="text-xs font-mono text-ink-muted">{m.role} · {m.status}</p>
                    {m.joinMessage && m.status === 'pending' ? (
                      <p className="text-xs text-ink-secondary mt-0.5">{m.joinMessage}</p>
                    ) : null}
                  </div>
                  {canManageMembers && m.userId !== guild.ownerUserId ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {m.status === 'pending' ? (
                        <>
                          <Button size="sm" onClick={() => handleMemberUpdate(m.userId, { status: 'active' })}>Approve</Button>
                          <Button size="sm" variant="danger" onClick={() => handleMemberUpdate(m.userId, { status: 'rejected' })}>Reject</Button>
                        </>
                      ) : (
                        <>
                          <select
                            aria-label={`Role for ${m.username}`}
                            className="rounded border border-line bg-canvas px-2 py-1 text-xs text-ink"
                            value={m.role}
                            onChange={(e) => handleMemberUpdate(m.userId, { role: e.target.value })}
                          >
                            <option value="member">Member</option>
                            <option value="recruiter">Recruiter</option>
                            <option value="moderator">Moderator</option>
                            {activeRole === 'owner' ? <option value="admin">Admin</option> : null}
                          </select>
                          <Button size="sm" variant="ghost" onClick={() => handleMemberUpdate(m.userId, { status: 'removed' })}>Remove</Button>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="border border-line bg-surface rounded-lg p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Squads ({squads.length})</h2>
            {squads.length === 0 ? (
              <p className="text-sm text-ink-muted">No squads created yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {squads.map((sq) => (
                  <div key={sq.id} className="border border-line bg-canvas rounded-md p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink">{sq.name}</h3>
                        <p className="text-xs font-mono text-ink-muted">{sq.specialization || 'General'} · {sq.memberCount} member{sq.memberCount === 1 ? '' : 's'}</p>
                      </div>
                      <span className="text-xs font-mono text-ink">{sq.reputationTotal} rep</span>
                    </div>
                    {activeRole ? (
                      <Button size="sm" variant="secondary" onClick={() => handleJoinSquad(sq.id)}>Join squad</Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
            <h2 className="text-base font-semibold text-ink">Guild challenge entries ({entries.length})</h2>
            {entries.length === 0 ? (
              <p className="text-sm text-ink-muted">This guild has not entered any team challenges yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {entries.map((entry) => (
                  <li key={entry.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                    <div>
                      <Link to={`/challenges/${entry.challengeSlug}`} className="font-medium text-ink hover:text-accent">
                        {entry.challengeTitle}
                      </Link>
                      {entry.squadName ? <span className="text-xs text-ink-muted"> · Squad: {entry.squadName}</span> : null}
                      {entry.allocationNotes ? <p className="text-xs text-ink-secondary">{entry.allocationNotes}</p> : null}
                    </div>
                    <span className="text-xs font-mono text-ink-muted whitespace-nowrap">{entry.rewardPoints} rep</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <aside className="space-y-6">
          {canInvite ? (
            <form onSubmit={handleInvite} className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-ink-muted" />
                <h2 className="text-sm font-semibold text-ink">Invite member</h2>
              </div>
              <input className={inputCls} required placeholder="Username" value={inviteUsername} onChange={(e) => setInviteUsername(e.target.value)} />
              <select className={inputCls} value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                <option value="member">Member</option>
                <option value="recruiter">Recruiter</option>
                <option value="moderator">Moderator</option>
                {activeRole === 'owner' ? <option value="admin">Admin</option> : null}
              </select>
              <Button type="submit" size="sm" className="w-full">Send invitation</Button>
            </form>
          ) : null}

          {canCreateSquad ? (
            <form onSubmit={handleCreateSquad} className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-ink">Create squad</h2>
              <input className={inputCls} required minLength={2} placeholder="Squad name" value={squadName} onChange={(e) => setSquadName(e.target.value)} />
              <input className={inputCls} placeholder="Specialization (e.g., Security)" value={squadSpec} onChange={(e) => setSquadSpec(e.target.value)} />
              <Button type="submit" size="sm" variant="secondary" className="w-full">Create squad</Button>
            </form>
          ) : null}

          {canEnterChallenge ? (
            <form onSubmit={handleEnterChallenge} className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-ink">Enter team challenge</h2>
              <input className={inputCls} required placeholder="Challenge slug or ID" value={challengeSlug} onChange={(e) => setChallengeSlug(e.target.value)} />
              {squads.length > 0 ? (
                <select className={inputCls} value={entrySquadId} onChange={(e) => setEntrySquadId(e.target.value)}>
                  <option value="">Entire guild (no squad)</option>
                  {squads.map((sq) => <option key={sq.id} value={sq.id}>{sq.name}</option>)}
                </select>
              ) : null}
              <input className={inputCls} placeholder="Reward split note (optional)" value={allocationNotes} onChange={(e) => setAllocationNotes(e.target.value)} />
              <Button type="submit" size="sm" variant="secondary" className="w-full">Register entry</Button>
            </form>
          ) : null}

          <div className="border border-line bg-surface rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-ink-muted" />
              <h2 className="text-sm font-semibold text-ink">Membership history</h2>
            </div>
            {history.length === 0 ? (
              <p className="text-xs text-ink-muted">No recorded events yet.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {history.slice(0, 12).map((h) => (
                  <li key={h.id} className="text-ink-secondary">
                    <span className="font-mono text-ink">@{h.username}</span> {h.eventType.replace(/_/g, ' ')}
                    {h.detail ? ` — ${h.detail}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
