import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { COLLABORATION_TYPE_LABELS } from '../lib/ecosystemPlatform';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

interface RoleRecord {
  id: string;
  projectSlug: string;
  projectName: string;
  projectMaturity: string;
  creatorUsername: string;
  title: string;
  roleCategory: string;
  collaborationType: string;
  responsibilities: string;
  requiredSkills: string[];
  experienceLevel: string;
  openingsCount: number;
  filledCount: number;
  compensationStatus: string;
  expectedDuration: string;
  status: string;
  applicationsCount: number;
}

interface MyAppRecord {
  id: string;
  roleTitle: string;
  collaborationType: string;
  projectSlug: string;
  projectName: string;
  status: string;
  reviewerNote: string;
  createdAt: string;
}

interface IncomingAppRecord {
  id: string;
  roleTitle: string;
  projectSlug: string;
  projectName: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  portfolioUrl: string | null;
  githubUrl: string | null;
  status: string;
  createdAt: string;
}

const inputCls =
  'w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none';
const labelCls = 'block text-xs font-medium text-ink-secondary mb-1.5';

export default function CollaborationPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'roles' | 'mine' | 'incoming'>('roles');
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [myApps, setMyApps] = useState<MyAppRecord[]>([]);
  const [incomingApps, setIncomingApps] = useState<IncomingAppRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);

  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [compFilter, setCompFilter] = useState('');

  // Create role form
  const [createOpen, setCreateOpen] = useState(false);
  const [projectSlug, setProjectSlug] = useState('');
  const [title, setTitle] = useState('');
  const [collabType, setCollabType] = useState('open_source');
  const [compStatus, setCompStatus] = useState('unpaid');
  const [expLevel, setExpLevel] = useState('intermediate');
  const [skills, setSkills] = useState('');
  const [responsibilities, setResponsibilities] = useState('');
  const [openingsCount, setOpeningsCount] = useState('1');
  const [duration, setDuration] = useState('');

  // Apply modal/inline state
  const [applyRoleId, setApplyRoleId] = useState<string | null>(null);
  const [coverNote, setCoverNote] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');

  useEffect(() => {
    updatePageSeo({
      title: 'Collaboration & Open Roles',
      description: 'Recruit collaborators onto existing Draftwork projects or apply to co-develop open-source, startup, and research initiatives.',
    });
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMigrationPending(false);
    try {
      if (tab === 'roles') {
        const params = new URLSearchParams();
        if (q.trim()) params.set('q', q.trim());
        if (typeFilter) params.set('type', typeFilter);
        if (compFilter) params.set('compensation', compFilter);
        const res = await apiRequest<{ roles: RoleRecord[] }>(`/api/collaboration/roles?${params.toString()}`);
        setRoles(res.roles ?? []);
      } else if (tab === 'mine' && user) {
        const res = await apiRequest<{ applications: MyAppRecord[] }>('/api/collaboration/applications/mine');
        setMyApps(res.applications ?? []);
      } else if (tab === 'incoming' && user) {
        const res = await apiRequest<{ applications: IncomingAppRecord[] }>('/api/collaboration/applications/incoming');
        setIncomingApps(res.applications ?? []);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load collaboration data.';
      if (msg.includes('0021_draftwork_ecosystem.sql') || msg.toLowerCase().includes('migration')) {
        setMigrationPending(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [compFilter, q, tab, typeFilter, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePublishRole = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/collaboration/roles', {
        method: 'POST',
        body: JSON.stringify({
          projectSlug: projectSlug.trim(),
          title,
          collaborationType: collabType,
          compensationStatus: compStatus,
          experienceLevel: expLevel,
          requiredSkills: skills.split(',').map((s) => s.trim()).filter(Boolean),
          responsibilities,
          openingsCount: Number.parseInt(openingsCount, 10) || 1,
          expectedDuration: duration,
        }),
      });
      setCreateOpen(false);
      setProjectSlug('');
      setTitle('');
      setResponsibilities('');
      setSkills('');
      await loadData();
      setNotice('Open collaboration role published.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to publish role.');
    }
  };

  const handleApply = async (e: FormEvent) => {
    e.preventDefault();
    if (!applyRoleId) return;
    setNotice(null);
    try {
      await apiRequest(`/api/collaboration/roles/${encodeURIComponent(applyRoleId)}/apply`, {
        method: 'POST',
        body: JSON.stringify({
          coverNote,
          githubUrl: githubUrl || undefined,
          portfolioUrl: portfolioUrl || undefined,
        }),
      });
      setApplyRoleId(null);
      setCoverNote('');
      setGithubUrl('');
      setPortfolioUrl('');
      await loadData();
      setNotice('Application submitted.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to submit application.');
    }
  };

  const handleReviewApp = async (appId: string, status: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/collaboration/applications/${encodeURIComponent(appId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadData();
      setNotice(status === 'accepted' ? 'Applicant accepted and added to project team.' : `Application marked ${status.replace(/_/g, ' ')}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update application.');
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">Ecosystem · Collaboration</p>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Project Collaboration &amp; Open Roles</h1>
          <p className="max-w-2xl text-sm text-ink-secondary leading-relaxed">
            Built directly on top of existing Draftwork projects. Recruit teammates with structured open roles; accepting an applicant adds them to the project team and awards collaboration reputation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton to="/discover" variant="secondary" size="sm">Browse projects</LinkButton>
          {user ? (
            <Button size="sm" onClick={() => setCreateOpen((v) => !v)}>
              <Plus className="w-4 h-4" />
              {createOpen ? 'Close form' : 'Post open role'}
            </Button>
          ) : (
            <LinkButton to="/login?next=/collaboration" size="sm">Sign in</LinkButton>
          )}
        </div>
      </div>

      {notice ? (
        <div className="border border-line bg-surface rounded-md px-4 py-2.5 text-sm text-ink">{notice}</div>
      ) : null}

      {createOpen && user ? (
        <form onSubmit={handlePublishRole} className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <h2 className="text-base font-semibold text-ink border-b border-line pb-3">Publish an open role on one of your projects</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls} htmlFor="cr-proj">Project slug or ID (must be owner or maintainer)</label>
              <input id="cr-proj" className={inputCls} required value={projectSlug} onChange={(e) => setProjectSlug(e.target.value)} placeholder="my-project-slug" />
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-title">Role title</label>
              <input id="cr-title" className={inputCls} required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Backend TypeScript Engineer" />
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-type">Collaboration type</label>
              <select id="cr-type" className={inputCls} value={collabType} onChange={(e) => setCollabType(e.target.value)}>
                {Object.entries(COLLABORATION_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-comp">Compensation</label>
              <select id="cr-comp" className={inputCls} value={compStatus} onChange={(e) => setCompStatus(e.target.value)}>
                <option value="unpaid">Unpaid / collaborative</option>
                <option value="paid">Paid</option>
                <option value="equity">Equity</option>
                <option value="volunteer">Volunteer</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-exp">Experience level</label>
              <select id="cr-exp" className={inputCls} value={expLevel} onChange={(e) => setExpLevel(e.target.value)}>
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
                <option value="lead">Lead</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-openings">Openings</label>
              <input id="cr-openings" type="number" min={1} max={50} className={inputCls} value={openingsCount} onChange={(e) => setOpeningsCount(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-skills">Required skills (comma-separated)</label>
              <input id="cr-skills" className={inputCls} value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="React, TypeScript, SQL" />
            </div>
            <div>
              <label className={labelCls} htmlFor="cr-dur">Expected duration (optional)</label>
              <input id="cr-dur" className={inputCls} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="4–6 weeks, ongoing" />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls} htmlFor="cr-resp">Responsibilities</label>
              <textarea id="cr-resp" className={`${inputCls} min-h-[84px]`} value={responsibilities} onChange={(e) => setResponsibilities(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Publish role</Button>
          </div>
        </form>
      ) : null}

      <div className="flex items-center gap-6 border-b border-line text-sm">
        <button type="button" onClick={() => setTab('roles')} className={`pb-3 border-b-2 cursor-pointer transition-colors ${tab === 'roles' ? 'border-accent-solid text-ink font-medium' : 'border-transparent text-ink-secondary hover:text-ink'}`}>
          Open roles
        </button>
        {user ? (
          <>
            <button type="button" onClick={() => setTab('mine')} className={`pb-3 border-b-2 cursor-pointer transition-colors ${tab === 'mine' ? 'border-accent-solid text-ink font-medium' : 'border-transparent text-ink-secondary hover:text-ink'}`}>
              My applications
            </button>
            <button type="button" onClick={() => setTab('incoming')} className={`pb-3 border-b-2 cursor-pointer transition-colors ${tab === 'incoming' ? 'border-accent-solid text-ink font-medium' : 'border-transparent text-ink-secondary hover:text-ink'}`}>
              Incoming reviews
            </button>
          </>
        ) : null}
      </div>

      {tab === 'roles' ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input aria-label="Search open roles" className={`${inputCls} pl-9`} placeholder="Search role, project, or skill..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select aria-label="Collaboration type" className={inputCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All collaboration types</option>
            {Object.entries(COLLABORATION_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select aria-label="Compensation filter" className={inputCls} value={compFilter} onChange={(e) => setCompFilter(e.target.value)}>
            <option value="">All compensation</option>
            <option value="paid">Paid</option>
            <option value="equity">Equity</option>
            <option value="unpaid">Unpaid</option>
            <option value="volunteer">Volunteer</option>
          </select>
        </div>
      ) : null}

      {migrationPending ? (
        <EmptyState
          title="Collaboration roles migration not yet applied"
          description="The collaboration roles schema (0021_draftwork_ecosystem.sql) has not been applied to this database environment yet."
        />
      ) : error ? (
        <div className="border border-line bg-surface rounded-lg px-4 py-3 text-sm text-danger">{error}</div>
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => <SkeletonRow key={i} className="h-28" />)}
        </div>
      ) : tab === 'roles' ? (
        roles.length === 0 ? (
          <EmptyState
            title="No open roles match these filters"
            description="Post an open role on one of your existing projects to recruit collaborators."
          />
        ) : (
          <div className="space-y-4">
            {roles.map((r) => (
              <article key={r.id} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-ink-muted">
                      <span>{COLLABORATION_TYPE_LABELS[r.collaborationType as keyof typeof COLLABORATION_TYPE_LABELS] ?? r.collaborationType}</span>
                      <span>{r.compensationStatus}</span>
                      <span>{r.experienceLevel}</span>
                      <span>{r.filledCount}/{r.openingsCount} filled</span>
                    </div>
                    <h2 className="mt-1 text-lg font-semibold text-ink">{r.title}</h2>
                    <p className="text-xs text-ink-secondary">
                      Project:{' '}
                      <Link to={`/projects/${r.projectSlug}`} className="text-accent hover:underline font-medium">
                        {r.projectName}
                      </Link>
                      {' '}· by @{r.creatorUsername}
                    </p>
                  </div>
                  {user && user.username !== r.creatorUsername ? (
                    <Button size="sm" onClick={() => setApplyRoleId(r.id)}>Apply</Button>
                  ) : !user ? (
                    <LinkButton to="/login?next=/collaboration" size="sm" variant="secondary">Sign in to apply</LinkButton>
                  ) : null}
                </div>
                {r.responsibilities ? <p className="text-sm text-ink-secondary whitespace-pre-wrap">{r.responsibilities}</p> : null}
                {r.requiredSkills.length > 0 ? (
                  <p className="text-xs font-mono text-ink-muted">Skills: {r.requiredSkills.join(' · ')}</p>
                ) : null}

                {applyRoleId === r.id ? (
                  <form onSubmit={handleApply} className="border border-line bg-canvas rounded-md p-4 space-y-3 mt-3">
                    <div>
                      <label className={labelCls}>Why you are a fit</label>
                      <textarea className={`${inputCls} min-h-[76px]`} required minLength={10} value={coverNote} onChange={(e) => setCoverNote(e.target.value)} placeholder="Share relevant experience and availability..." />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input type="url" className={inputCls} value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} placeholder="GitHub URL (optional)" />
                      <input type="url" className={inputCls} value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} placeholder="Portfolio URL (optional)" />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setApplyRoleId(null)}>Cancel</Button>
                      <Button type="submit" size="sm">Submit application</Button>
                    </div>
                  </form>
                ) : null}
              </article>
            ))}
          </div>
        )
      ) : tab === 'mine' ? (
        myApps.length === 0 ? (
          <EmptyState title="No applications yet" description="Apply to open project roles to collaborate and earn reputation points." />
        ) : (
          <div className="divide-y divide-line border border-line bg-surface rounded-lg">
            {myApps.map((a) => (
              <div key={a.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-ink">{a.roleTitle}</p>
                  <p className="text-xs text-ink-secondary">
                    <Link to={`/projects/${a.projectSlug}`} className="text-accent hover:underline">{a.projectName}</Link>
                  </p>
                  {a.reviewerNote ? <p className="text-xs text-ink-muted mt-1">{a.reviewerNote}</p> : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono uppercase text-ink">{a.status.replace(/_/g, ' ')}</span>
                  {['submitted', 'shortlisted', 'info_requested'].includes(a.status) ? (
                    <Button size="sm" variant="ghost" onClick={() => handleReviewApp(a.id, 'withdrawn')}>Withdraw</Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )
      ) : incomingApps.length === 0 ? (
        <EmptyState title="No incoming applications" description="When developers apply to your project roles, you can review them here." />
      ) : (
        <div className="space-y-3">
          {incomingApps.map((a) => (
            <div key={a.id} className="border border-line bg-surface rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-ink">
                    {a.applicantDisplayName}{' '}
                    <Link to={`/u/${a.applicantUsername}`} className="font-mono text-xs text-accent hover:underline">@{a.applicantUsername}</Link>
                  </p>
                  <p className="text-xs text-ink-muted">Applied for {a.roleTitle} on {a.projectName}</p>
                </div>
                <span className="text-xs font-mono uppercase text-ink">{a.status.replace(/_/g, ' ')}</span>
              </div>
              <p className="text-sm text-ink-secondary whitespace-pre-wrap">{a.coverNote}</p>
              {a.status !== 'accepted' && a.status !== 'rejected' && a.status !== 'withdrawn' ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => handleReviewApp(a.id, 'accepted')}>Accept onto project</Button>
                  <Button size="sm" variant="secondary" onClick={() => handleReviewApp(a.id, 'shortlisted')}>Shortlist</Button>
                  <Button size="sm" variant="ghost" onClick={() => handleReviewApp(a.id, 'info_requested')}>Request info</Button>
                  <Button size="sm" variant="danger" onClick={() => handleReviewApp(a.id, 'rejected')}>Reject</Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
