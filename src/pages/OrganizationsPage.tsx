import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { ORG_TYPE_LABELS, type OrganizationType } from '../lib/v3OrgsOpportunities';
import { updatePageSeo } from '../lib/seo';
import { Button } from '../components/ui/Button';

interface OrgItem {
  id: string;
  slug: string;
  name: string;
  orgType: OrganizationType;
  description: string;
  visibility: 'public' | 'private';
  onboardingGuide: string;
  memberCount?: number;
  teamCount?: number;
}

interface OrgProjectSummary {
  slug: string;
  name: string;
  shortDescription: string;
  maturity: string;
  openTasksCount: number;
  contributorsCount: number;
  archivedAt: string | null;
}

interface OrgDetail {
  organization: OrgItem;
  viewerRole: 'owner' | 'admin' | 'manager' | 'member' | 'observer' | null;
  members: Array<{ userId: string; username: string; displayName: string; role: string }>;
  teams: Array<{ id: string; name: string; description: string }>;
  announcements: Array<{ id: string; authorUsername: string; title: string; body: string; visibility: string; createdAt: string }>;
  projects?: OrgProjectSummary[];
  analytics?: {
    memberCount: number;
    teamCount: number;
    projectCount: number;
    openTasks: number;
    publishedOpportunities: number;
  };
}

export default function OrganizationsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [detail, setDetail] = useState<OrgDetail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create org form
  const [name, setName] = useState('');
  const [orgType, setOrgType] = useState<OrganizationType>('open_source');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');

  // Detail forms
  const [teamName, setTeamName] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberRole, setMemberRole] = useState<'admin' | 'manager' | 'member' | 'observer'>('member');
  const [linkProjectSlug, setLinkProjectSlug] = useState('');

  useEffect(() => {
    updatePageSeo({
      title: slug && detail ? detail.organization.name : 'Organizations',
      description: 'Research groups, student teams, startups, and open-source organizations building on Draftwork.',
      robots: slug && detail?.organization.visibility === 'private' ? 'noindex,nofollow' : 'index,follow',
    });
  }, [detail, slug]);

  const load = useCallback(async () => {
    if (slug) {
      try {
        const res = await apiRequest<OrgDetail>(`/api/organizations/${slug}`);
        setDetail(res);
      } catch (err) {
        setDetail(null);
        setNotice(err instanceof Error ? err.message : 'Organization could not be loaded.');
      }
      return;
    }
    const res = await apiRequest<{ organizations: OrgItem[] }>('/api/organizations').catch(() => ({ organizations: [] }));
    setOrgs(res.organizations);
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/organizations', {
        method: 'POST',
        body: JSON.stringify({ name, orgType, description, visibility }),
      });
      setName('');
      setDescription('');
      setNotice('Organization registered.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create organization.');
    }
  };

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    try {
      await apiRequest(`/api/organizations/${slug}/teams`, {
        method: 'POST',
        body: JSON.stringify({ name: teamName }),
      });
      setTeamName('');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create team.');
    }
  };

  const handlePostAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    try {
      await apiRequest(`/api/organizations/${slug}/announcements`, {
        method: 'POST',
        body: JSON.stringify({ title: annTitle, body: annBody, visibility: 'public' }),
      });
      setAnnTitle('');
      setAnnBody('');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not post announcement.');
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    setNotice(null);
    try {
      await apiRequest(`/api/organizations/${slug}/members`, {
        method: 'POST',
        body: JSON.stringify({ username: memberUsername, role: memberRole }),
      });
      setMemberUsername('');
      setNotice('Member added to organization.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add member.');
    }
  };

  const handleLinkProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    setNotice(null);
    try {
      await apiRequest(`/api/organizations/${slug}/projects`, {
        method: 'POST',
        body: JSON.stringify({ projectSlug: linkProjectSlug }),
      });
      setLinkProjectSlug('');
      setNotice('Project linked to organization portfolio.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not link project.');
    }
  };

  if (slug) {
    if (!detail) {
      return (
        <div className="max-w-[960px] mx-auto px-5 md:px-8 py-16 space-y-3">
          <p className="text-sm text-ink-muted">{notice ?? 'Loading organization…'}</p>
          <Link to="/organizations" className="text-xs underline text-ink">Back to organizations</Link>
        </div>
      );
    }
    const canManage = detail.viewerRole === 'owner' || detail.viewerRole === 'admin';
    const projects = detail.projects ?? [];
    const analytics = detail.analytics;
    return (
      <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-12 space-y-8">
        <div className="pb-6 border-b border-line space-y-2">
          <Link to="/organizations" className="text-xs font-mono text-ink-muted hover:text-ink">← All organizations</Link>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">{detail.organization.name}</h1>
          <p className="font-mono text-xs text-ink-muted">
            {ORG_TYPE_LABELS[detail.organization.orgType]} · {detail.organization.visibility}
            {detail.viewerRole ? ` · your role: ${detail.viewerRole}` : ''}
          </p>
          <p className="text-sm text-ink-secondary max-w-2xl">{detail.organization.description}</p>
          <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <Link to="/opportunities" className="text-accent hover:underline">
              Browse opportunities
            </Link>
            <Link to="/services" className="text-ink-secondary hover:text-ink transition-colors">
              Explore services
            </Link>
          </div>
        </div>

        {notice ? <p role="status" className="text-xs font-mono text-ink-secondary">{notice}</p> : null}

        {analytics ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              ['Members', analytics.memberCount],
              ['Teams', analytics.teamCount],
              ['Projects', analytics.projectCount],
              ['Open tasks', analytics.openTasks],
              ['Open roles', analytics.publishedOpportunities],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-lg border border-line bg-surface p-3">
                <p className="text-xs text-ink-muted">{label}</p>
                <p className="mt-1 text-xl font-semibold font-mono text-ink tabular-nums">{val}</p>
              </div>
            ))}
          </div>
        ) : null}

        <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Linked project portfolio ({projects.length})</h2>
          {projects.length === 0 ? (
            <p className="text-xs text-ink-muted">No projects linked to this organization yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {projects.map((p) => (
                <Link
                  key={p.slug}
                  to={`/projects/${p.slug}`}
                  className="rounded-md border border-line bg-canvas p-3 hover:border-line-strong transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ink">{p.name}</span>
                    <span className="font-mono text-xs text-ink-muted">{p.maturity}</span>
                  </div>
                  <p className="text-xs text-ink-secondary line-clamp-2">{p.shortDescription}</p>
                  <p className="font-mono text-xs text-ink-muted tabular-nums">
                    {p.openTasksCount} open tasks · {p.contributorsCount} contributors
                  </p>
                </Link>
              ))}
            </div>
          )}
          {canManage ? (
            <form onSubmit={handleLinkProject} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-line">
              <input
                type="text"
                required
                value={linkProjectSlug}
                onChange={(e) => setLinkProjectSlug(e.target.value)}
                placeholder="Project slug you maintain (e.g. aether-ui)"
                className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink"
              />
              <Button type="submit" size="sm" variant="secondary">Link project</Button>
            </form>
          ) : null}
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Members ({detail.members.length})</h2>
            <ul className="divide-y divide-line text-sm">
              {detail.members.map((m) => (
                <li key={m.userId} className="py-2 flex items-center justify-between">
                  <Link to={`/u/${m.username}`} className="text-ink hover:underline">{m.displayName}</Link>
                  <span className="font-mono text-xs text-ink-muted">{m.role}</span>
                </li>
              ))}
            </ul>
            {canManage ? (
              <form onSubmit={handleAddMember} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-line">
                <input
                  type="text"
                  required
                  value={memberUsername}
                  onChange={(e) => setMemberUsername(e.target.value)}
                  placeholder="Username"
                  className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-xs text-ink"
                />
                <select
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value as 'admin' | 'manager' | 'member' | 'observer')}
                  className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-ink"
                >
                  <option value="member">member</option>
                  <option value="manager">manager</option>
                  <option value="admin">admin</option>
                  <option value="observer">observer</option>
                </select>
                <Button type="submit" size="sm" variant="secondary">Add</Button>
              </form>
            ) : null}
          </section>

          <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Teams ({detail.teams.length})</h2>
            {detail.teams.length === 0 ? <p className="text-xs text-ink-muted">No teams created yet.</p> : (
              <ul className="divide-y divide-line text-sm">
                {detail.teams.map((t) => (
                  <li key={t.id} className="py-2 text-ink">{t.name}</li>
                ))}
              </ul>
            )}
            {canManage ? (
              <form onSubmit={handleCreateTeam} className="flex gap-2 pt-2 border-t border-line">
                <input type="text" required value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="New team name" className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-xs text-ink" />
                <Button type="submit" size="sm" variant="secondary">Add</Button>
              </form>
            ) : null}
          </section>
        </div>

        <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Announcements ({detail.announcements.length})</h2>
          {detail.announcements.length === 0 ? <p className="text-xs text-ink-muted">No announcements yet.</p> : (
            <ul className="divide-y divide-line space-y-2">
              {detail.announcements.map((a) => (
                <li key={a.id} className="pt-2">
                  <p className="text-sm font-medium text-ink">{a.title}</p>
                  <p className="text-xs text-ink-secondary">{a.body}</p>
                </li>
              ))}
            </ul>
          )}
          {canManage ? (
            <form onSubmit={handlePostAnnouncement} className="pt-3 border-t border-line space-y-2">
              <input type="text" required value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Announcement title" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink" />
              <textarea rows={2} required value={annBody} onChange={(e) => setAnnBody(e.target.value)} placeholder="Share an update with members…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink" />
              <Button type="submit" size="sm" variant="primary">Post announcement</Button>
            </form>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="pb-6 border-b border-line">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Organizations</h1>
        <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl">
          Dedicated homes for research labs, student clubs, open-source collectives, and engineering teams managing multi-project portfolios.
        </p>
      </div>

      {notice ? <p role="status" className="text-xs font-mono text-ink-secondary">{notice}</p> : null}

      {orgs.length === 0 ? (
        <p className="text-sm text-ink-muted">No organizations registered in this environment yet. Create the first one below.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {orgs.map((org) => (
            <Link key={org.id} to={`/organizations/${org.slug}`} className="rounded-lg border border-line bg-surface p-4 hover:border-line-strong transition-colors space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink">{org.name}</h2>
                <span className="font-mono text-xs text-ink-muted">{ORG_TYPE_LABELS[org.orgType]}</span>
              </div>
              <p className="text-xs text-ink-secondary line-clamp-2">{org.description || 'No description yet.'}</p>
              <p className="font-mono text-xs text-ink-muted tabular-nums">
                {org.memberCount ?? 0} members · {org.teamCount ?? 0} teams · {org.visibility}
              </p>
            </Link>
          ))}
        </div>
      )}

      {user ? (
        <form onSubmit={handleCreateOrg} className="max-w-xl rounded-lg border border-line bg-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Register an organization</h2>
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Organization name" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={orgType} onChange={(e) => setOrgType(e.target.value as OrganizationType)} className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
              {Object.entries(ORG_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
            <select value={visibility} onChange={(e) => setVisibility(e.target.value as 'public' | 'private')} className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
              <option value="public">Public profile</option>
              <option value="private">Private (members only)</option>
            </select>
          </div>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Mission and focus areas…" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
          <Button type="submit" size="sm" variant="primary">Create organization</Button>
        </form>
      ) : (
        <p className="text-xs text-ink-muted">Sign in to register an organization or manage team memberships.</p>
      )}
    </div>
  );
}
