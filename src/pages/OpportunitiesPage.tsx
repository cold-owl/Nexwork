import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { COMPENSATION_LABELS, type CompensationType } from '../lib/v3OrgsOpportunities';
import { updatePageSeo } from '../lib/seo';
import { Button } from '../components/ui/Button';

interface OpportunityItem {
  id: string;
  title: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  description: string;
  requiredSkills: string[];
  projectSlug: string | null;
  status: string;
  deadlineDate: string | null;
}

interface TalentItem {
  username: string;
  displayName: string;
  skills: string[];
  desiredRoles: string[];
  verifiedContributions: number;
  matchExplanation: string;
}

interface ApplicationItem {
  id: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  status: string;
}

interface ManagedOpportunityItem extends OpportunityItem {
  applicantCount: number;
  applications: ApplicationItem[];
}

interface MyApplicationItem {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  projectSlug: string | null;
  opportunityStatus: string;
  coverNote: string;
  status: string;
  reviewerFeedback: string;
  updatedAt: string;
}

export default function OpportunitiesPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'board' | 'talent' | 'post' | 'applications' | 'manage'>('board');
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [managed, setManaged] = useState<ManagedOpportunityItem[]>([]);
  const [myApplications, setMyApplications] = useState<MyApplicationItem[]>([]);
  const [compFilter, setCompFilter] = useState('all');
  const [talent, setTalent] = useState<TalentItem[]>([]);
  const [skillQuery, setSkillQuery] = useState('');
  const [discoverable, setDiscoverable] = useState(false);
  const [desiredRolesRaw, setDesiredRolesRaw] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  // Create opportunity state
  const [title, setTitle] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [compensationType, setCompensationType] = useState<CompensationType>('unpaid_open_source');
  const [compensationSummary, setCompensationSummary] = useState('');
  const [description, setDescription] = useState('');
  const [skillsRaw, setSkillsRaw] = useState('');
  const [projectSlug, setProjectSlug] = useState('');

  // Apply modal
  const [applyTarget, setApplyTarget] = useState<OpportunityItem | null>(null);
  const [coverNote, setCoverNote] = useState('');

  useEffect(() => {
    updatePageSeo({
      title: 'Opportunities & Talent Discovery',
      description: 'Explore transparent paid and open-source collaboration opportunities and consent-based talent discovery.',
    });
  }, []);

  const load = useCallback(async () => {
    const res = await apiRequest<{ opportunities: OpportunityItem[] }>(`/api/opportunities?compensation=${compFilter}`).catch(() => ({ opportunities: [] }));
    setOpportunities(res.opportunities);
    if (user) {
      const [tRes, prefRes, mineRes, myAppsRes] = await Promise.all([
        apiRequest<{ developers: TalentItem[] }>(`/api/talent/discover?skill=${encodeURIComponent(skillQuery)}`).catch(() => ({ developers: [] })),
        apiRequest<{ preferences: { discoverable: boolean; desiredRoles: string[] } }>('/api/talent/preferences').catch(() => ({ preferences: { discoverable: false, desiredRoles: [] } })),
        apiRequest<{ opportunities: ManagedOpportunityItem[] }>('/api/opportunities/mine').catch(() => ({ opportunities: [] })),
        apiRequest<{ applications: MyApplicationItem[] }>('/api/opportunities/applications/mine').catch(() => ({ applications: [] })),
      ]);
      setTalent(tRes.developers);
      setDiscoverable(prefRes.preferences.discoverable);
      setDesiredRolesRaw(prefRes.preferences.desiredRoles.join(', '));
      setManaged(mineRes.opportunities);
      setMyApplications(myAppsRes.applications);
    } else {
      setManaged([]);
      setMyApplications([]);
    }
  }, [compFilter, skillQuery, user]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          title,
          roleTitle,
          compensationType,
          compensationSummary,
          description,
          requiredSkills: skillsRaw.split(',').map((s) => s.trim()).filter(Boolean),
          projectSlug: projectSlug.trim() || null,
          status: 'published',
        }),
      });
      setTitle('');
      setRoleTitle('');
      setCompensationSummary('');
      setDescription('');
      setSkillsRaw('');
      setProjectSlug('');
      setNotice('Opportunity published.');
      setTab('board');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not publish opportunity.');
    }
  };

  const handleStatusChange = async (oppId: string, status: 'published' | 'paused' | 'closed') => {
    setNotice(null);
    try {
      await apiRequest(`/api/opportunities/${oppId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(`Opportunity marked as ${status}.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update opportunity status.');
    }
  };

  const handleReviewApp = async (oppId: string, appId: string, status: 'shortlisted' | 'accepted' | 'rejected') => {
    setNotice(null);
    try {
      const res = await apiRequest<{ joinedProjectSlug?: string | null }>(
        `/api/opportunities/${oppId}/applications/${appId}/review`,
        { method: 'POST', body: JSON.stringify({ status }) }
      );
      setNotice(
        res.joinedProjectSlug
          ? `Applicant accepted and added to project ${res.joinedProjectSlug}.`
          : `Application marked as ${status}.`
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not review application.');
    }
  };

  const handleApply = async (e: FormEvent) => {
    e.preventDefault();
    if (!applyTarget) return;
    try {
      await apiRequest(`/api/opportunities/${applyTarget.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ coverNote }),
      });
      setApplyTarget(null);
      setCoverNote('');
      setNotice('Application submitted. Track status in My applications.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not submit application.');
    }
  };

  const handleWithdraw = async (oppId: string, appId: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/opportunities/${oppId}/applications/${appId}`, {
        method: 'DELETE',
      });
      setNotice('Application withdrawn.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not withdraw application.');
    }
  };

  const handleSaveConsent = async () => {
    try {
      await apiRequest('/api/talent/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          discoverable,
          desiredRoles: desiredRolesRaw.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setNotice(discoverable ? 'You opted into talent discovery.' : 'You are hidden from talent discovery.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update discoverability.');
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="pb-6 border-b border-line">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Opportunities</h1>
        <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl">
          Transparent collaboration roles with explicit compensation labels and strictly opt-in talent discovery grounded in verifiable work.
        </p>
        <nav aria-label="Discovery sections" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <Link to="/discover" className="text-ink-secondary hover:text-accent transition-colors">Projects</Link>
          <span aria-hidden="true" className="text-ink-muted">&middot;</span>
          <Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent transition-colors">People</Link>
          <span aria-hidden="true" className="text-ink-muted">&middot;</span>
          <span className="font-medium text-ink">Opportunities</span>
          <span aria-hidden="true" className="text-ink-muted">&middot;</span>
          <Link to="/services" className="text-ink-secondary hover:text-accent transition-colors">Services</Link>
        </nav>
      </div>

      <div className="flex items-center gap-5 overflow-x-auto border-b border-line" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'board'} onClick={() => setTab('board')} className={`pb-2.5 text-sm border-b-2 whitespace-nowrap ${tab === 'board' ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'}`}>
          Open Roles ({opportunities.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'talent'} onClick={() => setTab('talent')} className={`pb-2.5 text-sm border-b-2 whitespace-nowrap ${tab === 'talent' ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'}`}>
          Talent Discovery (Opt-In)
        </button>
        <button type="button" role="tab" aria-selected={tab === 'post'} onClick={() => setTab('post')} className={`pb-2.5 text-sm border-b-2 whitespace-nowrap ${tab === 'post' ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'}`}>
          Post Opportunity
        </button>
        {user ? (
          <button type="button" role="tab" aria-selected={tab === 'applications'} onClick={() => setTab('applications')} className={`pb-2.5 text-sm border-b-2 whitespace-nowrap ${tab === 'applications' ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'}`}>
            My applications ({myApplications.length})
          </button>
        ) : null}
        {user ? (
          <button type="button" role="tab" aria-selected={tab === 'manage'} onClick={() => setTab('manage')} className={`pb-2.5 text-sm border-b-2 whitespace-nowrap ${tab === 'manage' ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'}`}>
            Manage my postings ({managed.length})
          </button>
        ) : null}
      </div>

      {notice ? <p role="status" className="text-xs font-mono text-ink-secondary">{notice}</p> : null}

      {tab === 'board' ? (
        <div className="space-y-4">
          <select aria-label="Filter opportunities by compensation type" value={compFilter} onChange={(e) => setCompFilter(e.target.value)} className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-ink">
            <option value="all">All compensation types</option>
            {Object.entries(COMPENSATION_LABELS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
          {opportunities.length === 0 ? (
            <p className="text-sm text-ink-muted">No published opportunities match this filter yet.</p>
          ) : (
            <div className="space-y-3">
              {opportunities.map((opp) => (
                <article key={opp.id} className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-ink">{opp.title}</h2>
                      <p className="font-mono text-xs text-ink-muted">
                        {opp.roleTitle} · {COMPENSATION_LABELS[opp.compensationType]}
                        {opp.compensationSummary ? ` · ${opp.compensationSummary}` : ''}
                      </p>
                    </div>
                    {user ? <Button size="sm" variant="secondary" onClick={() => setApplyTarget(opp)}>Apply</Button> : null}
                  </div>
                  <p className="text-sm text-ink-secondary">{opp.description}</p>
                  {opp.projectSlug ? (
                    <p className="text-xs">
                      Linked project:{' '}
                      <Link to={`/projects/${opp.projectSlug}`} className="font-mono underline text-ink">
                        {opp.projectSlug}
                      </Link>
                    </p>
                  ) : null}
                  {opp.requiredSkills.length > 0 ? (
                    <p className="font-mono text-xs text-ink-muted">Skills: {opp.requiredSkills.join(', ')}</p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
          {applyTarget ? (
            <form onSubmit={handleApply} className="rounded-lg border border-line-strong bg-surface p-4 space-y-3">
              <h3 className="text-sm font-semibold text-ink">Apply for {applyTarget.title}</h3>
              <textarea required rows={3} value={coverNote} onChange={(e) => setCoverNote(e.target.value)} placeholder="Share relevant experience and linked Draftwork contributions…" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
              <div className="flex gap-2">
                <Button type="submit" size="sm" variant="primary">Submit application</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setApplyTarget(null)}>Cancel</Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {tab === 'talent' ? (
        !user ? (
          <p className="text-sm text-ink-muted">Sign in to manage your discoverability consent and browse opted-in developers.</p>
        ) : (
          <div className="space-y-5">
            <section className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-ink">Your discoverability consent</h2>
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input type="checkbox" checked={discoverable} onChange={(e) => setDiscoverable(e.target.checked)} className="accent-ink" />
                Allow signed-in project owners and organizations to discover my public profile
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input type="text" value={desiredRolesRaw} onChange={(e) => setDesiredRolesRaw(e.target.value)} placeholder="Desired roles (comma-separated)" className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink" />
                <Button size="sm" variant="secondary" onClick={handleSaveConsent}>Save consent</Button>
              </div>
            </section>
            <input type="search" value={skillQuery} onChange={(e) => setSkillQuery(e.target.value)} placeholder="Filter opted-in talent by skill (comma-separated)…" className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink" />
            {talent.length === 0 ? (
              <p className="text-sm text-ink-muted">No developers have opted into talent discovery yet.</p>
            ) : (
              <div className="space-y-3">
                {talent.map((dev) => (
                  <article key={dev.username} className="rounded-lg border border-line bg-surface p-4 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <Link to={`/u/${dev.username}`} className="text-sm font-semibold text-ink hover:underline">{dev.displayName} (@{dev.username})</Link>
                        <Link to={`/u/${dev.username}/portfolio`} className="text-xs text-accent hover:underline">Portfolio</Link>
                      </div>
                      <span className="font-mono text-xs text-ink-muted tabular-nums">{dev.verifiedContributions} verified</span>
                    </div>
                    <p className="text-xs text-ink-secondary">{dev.matchExplanation}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )
      ) : null}

      {tab === 'post' ? (
        !user ? (
          <p className="text-sm text-ink-muted">Sign in to post collaboration opportunities.</p>
        ) : (
          <form onSubmit={handlePublish} className="max-w-xl rounded-lg border border-line bg-surface p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Publish an opportunity</h2>
            <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Opportunity title" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <input type="text" required value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder="Role title (e.g. Systems Maintainer)" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <select value={compensationType} onChange={(e) => setCompensationType(e.target.value as CompensationType)} className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
              {Object.entries(COMPENSATION_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
            <input type="text" value={compensationSummary} onChange={(e) => setCompensationSummary(e.target.value)} placeholder="Transparent compensation note (e.g. $4,000 stipend / unpaid OSS)" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <input type="text" value={projectSlug} onChange={(e) => setProjectSlug(e.target.value)} placeholder="Optional project slug you maintain (auto-adds accepted applicants)" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <input type="text" value={skillsRaw} onChange={(e) => setSkillsRaw(e.target.value)} placeholder="Required skills (comma-separated)" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <textarea required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Responsibilities and scope…" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <Button type="submit" size="sm" variant="primary">Publish opportunity</Button>
          </form>
        )
      ) : null}

      {tab === 'applications' && user ? (
        <div className="space-y-4">
          {myApplications.length === 0 ? (
            <p className="text-sm text-ink-muted">You have not applied to any opportunities yet.</p>
          ) : (
            <div className="divide-y divide-line border border-line rounded-lg bg-surface">
              {myApplications.map((app) => (
                <article key={app.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <h2 className="text-sm font-semibold text-ink">{app.opportunityTitle}</h2>
                      <span aria-hidden="true" className="text-ink-muted">·</span>
                      <span className="font-mono text-ink-muted capitalize">{app.status}</span>
                    </div>
                    <p className="font-mono text-xs text-ink-muted">
                      {app.roleTitle} · {COMPENSATION_LABELS[app.compensationType]}
                      {app.compensationSummary ? ` · ${app.compensationSummary}` : ''}
                    </p>
                    <p className="text-xs text-ink-secondary">{app.coverNote}</p>
                    {app.reviewerFeedback ? (
                      <p className="text-xs text-ink bg-canvas-subtle rounded-md px-3 py-2 mt-1.5">
                        <span className="font-medium">Reviewer note:</span> {app.reviewerFeedback}
                      </p>
                    ) : null}
                    {app.projectSlug ? (
                      <p className="text-xs">
                        Linked project:{' '}
                        <Link to={`/projects/${app.projectSlug}`} className="font-mono text-accent hover:underline">
                          {app.projectSlug}
                        </Link>
                      </p>
                    ) : null}
                  </div>
                  {app.status === 'submitted' || app.status === 'shortlisted' ? (
                    <Button size="sm" variant="ghost" onClick={() => handleWithdraw(app.opportunityId, app.id)}>
                      Withdraw
                    </Button>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'manage' && user ? (
        <div className="space-y-4">
          {managed.length === 0 ? (
            <p className="text-sm text-ink-muted">You have not posted any opportunities yet.</p>
          ) : (
            managed.map((opp) => (
              <article key={opp.id} className="rounded-lg border border-line bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-ink">{opp.title}</h2>
                    <p className="font-mono text-xs text-ink-muted">
                      Status: {opp.status} · {opp.applicantCount} applicants
                      {opp.projectSlug ? ` · project: ${opp.projectSlug}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {opp.status !== 'published' && opp.status !== 'closed' ? (
                      <Button size="sm" variant="secondary" onClick={() => handleStatusChange(opp.id, 'published')}>Publish</Button>
                    ) : null}
                    {opp.status === 'published' ? (
                      <Button size="sm" variant="secondary" onClick={() => handleStatusChange(opp.id, 'paused')}>Pause</Button>
                    ) : null}
                    {opp.status !== 'closed' ? (
                      <Button size="sm" variant="ghost" onClick={() => handleStatusChange(opp.id, 'closed')}>Close</Button>
                    ) : null}
                  </div>
                </div>
                {opp.applications.length === 0 ? (
                  <p className="text-xs text-ink-muted">No applications received yet.</p>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {opp.applications.map((app) => (
                      <li key={app.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <p className="text-xs text-ink">
                            <Link to={`/u/${app.applicantUsername}`} className="font-semibold hover:underline">{app.applicantDisplayName}</Link>{' '}
                            <span className="font-mono text-ink-muted">(@{app.applicantUsername}) · {app.status}</span>{' '}
                            <Link to={`/u/${app.applicantUsername}/portfolio`} className="text-accent hover:underline">Portfolio</Link>
                          </p>
                          <p className="text-xs text-ink-secondary">{app.coverNote}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          <Button size="sm" variant="secondary" onClick={() => handleReviewApp(opp.id, app.id, 'shortlisted')}>Shortlist</Button>
                          <Button size="sm" variant="primary" onClick={() => handleReviewApp(opp.id, app.id, 'accepted')}>Accept</Button>
                          <Button size="sm" variant="ghost" onClick={() => handleReviewApp(opp.id, app.id, 'rejected')}>Reject</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
