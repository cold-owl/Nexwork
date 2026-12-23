import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { isSafeHttpUrl } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';

interface MentorItem {
  userId: string;
  username: string;
  displayName: string;
  roleMode: string;
  declaredExpertise: string[];
  availabilityStatus: string;
  preferredCadence: string;
  maxMentees: number;
  allowContactRequests: boolean;
}

interface MentorshipReq {
  id: string;
  mentorUsername: string;
  learnerUsername: string;
  topic: string;
  goalsSummary: string;
  status: string;
  mentorId: string;
}

interface LearningPlan {
  id: string;
  title: string;
  focusArea: string;
  milestones: Array<{ id: string; title: string; completed: boolean }>;
  progressPercent: number;
}

interface ResourceItem {
  id: string;
  title: string;
  topic: string;
  resourceType: string;
  url: string;
  difficulty: string;
  summary: string;
}

export default function MentorshipPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'mentors' | 'plans' | 'resources' | 'profile'>('mentors');
  const [mentors, setMentors] = useState<MentorItem[]>([]);
  const [requests, setRequests] = useState<MentorshipReq[]>([]);
  const [plans, setPlans] = useState<LearningPlan[]>([]);
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState('all');
  const [notice, setNotice] = useState<string | null>(null);

  // Profile editor state
  const [roleMode, setRoleMode] = useState<'mentor' | 'learner' | 'both'>('both');
  const [expertiseRaw, setExpertiseRaw] = useState('');
  const [learningGoals, setLearningGoals] = useState('');
  const [availStatus, setAvailStatus] = useState<'open' | 'limited' | 'paused'>('open');
  const [allowRequests, setAllowRequests] = useState(true);

  // Request modal state
  const [targetMentor, setTargetMentor] = useState<MentorItem | null>(null);
  const [reqTopic, setReqTopic] = useState('');
  const [reqGoals, setReqGoals] = useState('');

  // Plan composer
  const [planTitle, setPlanTitle] = useState('');
  const [planFocus, setPlanFocus] = useState('');
  const [planStepsRaw, setPlanStepsRaw] = useState('');

  // Resource composer
  const [resTitle, setResTitle] = useState('');
  const [resUrl, setResUrl] = useState('');
  const [resTopic, setResTopic] = useState('web-platform');
  const [resSummary, setResSummary] = useState('');

  useEffect(() => {
    updatePageSeo({
      title: 'Mentorship & Learning',
      description: 'Discover technical mentors, track project-based learning plans, and share engineering resources on Draftwork.',
    });
  }, []);

  const loadAll = useCallback(async () => {
    const [mRes, rRes] = await Promise.all([
      apiRequest<{ mentors: MentorItem[] }>(`/api/mentorship/mentors?q=${encodeURIComponent(search)}&availability=${availability}`).catch(() => ({ mentors: [] })),
      apiRequest<{ resources: ResourceItem[] }>('/api/mentorship/resources').catch(() => ({ resources: [] })),
    ]);
    setMentors(mRes.mentors);
    setResources(rRes.resources);
    if (user) {
      const [reqRes, pRes, profRes] = await Promise.all([
        apiRequest<{ requests: MentorshipReq[] }>('/api/mentorship/requests').catch(() => ({ requests: [] })),
        apiRequest<{ plans: LearningPlan[] }>('/api/mentorship/plans').catch(() => ({ plans: [] })),
        apiRequest<{ profile: { roleMode: 'mentor' | 'learner' | 'both'; declaredExpertise: string[]; learningGoals: string; availabilityStatus: 'open' | 'limited' | 'paused'; allowContactRequests: boolean } | null }>('/api/mentorship/profile').catch(() => ({ profile: null })),
      ]);
      setRequests(reqRes.requests);
      setPlans(pRes.plans);
      if (profRes.profile) {
        setRoleMode(profRes.profile.roleMode);
        setExpertiseRaw(profRes.profile.declaredExpertise.join(', '));
        setLearningGoals(profRes.profile.learningGoals);
        setAvailStatus(profRes.profile.availabilityStatus);
        setAllowRequests(profRes.profile.allowContactRequests);
      }
    }
  }, [availability, search, user]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/mentorship/profile', {
        method: 'PUT',
        body: JSON.stringify({
          roleMode,
          declaredExpertise: expertiseRaw.split(',').map((s) => s.trim()).filter(Boolean),
          learningGoals,
          availabilityStatus: availStatus,
          allowContactRequests: allowRequests,
        }),
      });
      setNotice('Mentorship profile saved. Expertise tags are clearly labeled as self-declared.');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save mentorship profile.');
    }
  };

  const handleSendRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetMentor) return;
    try {
      await apiRequest('/api/mentorship/requests', {
        method: 'POST',
        body: JSON.stringify({ mentorId: targetMentor.userId, topic: reqTopic, goalsSummary: reqGoals }),
      });
      setTargetMentor(null);
      setReqTopic('');
      setReqGoals('');
      setNotice('Mentorship request sent.');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not send request.');
    }
  };

  const handleRespond = async (id: string, status: 'accepted' | 'declined') => {
    try {
      await apiRequest(`/api/mentorship/requests/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not respond to request.');
    }
  };

  const handleCreatePlan = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/mentorship/plans', {
        method: 'POST',
        body: JSON.stringify({
          title: planTitle,
          focusArea: planFocus,
          milestones: planStepsRaw.split('\n').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setPlanTitle('');
      setPlanFocus('');
      setPlanStepsRaw('');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create learning plan.');
    }
  };

  const handleToggleMilestone = async (planId: string, msId: string) => {
    try {
      await apiRequest(`/api/mentorship/plans/${planId}/milestones/${msId}/toggle`, { method: 'POST' });
      await loadAll();
    } catch {
      // ignore
    }
  };

  const handleAddResource = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/mentorship/resources', {
        method: 'POST',
        body: JSON.stringify({ title: resTitle, url: resUrl, topic: resTopic, summary: resSummary }),
      });
      setResTitle('');
      setResUrl('');
      setResSummary('');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add resource.');
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Mentorship &amp; Learning</h1>
          <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl">
            Connect with mentors on declared technical topics, structure learning plans around real projects, and browse curated guides.
          </p>
        </div>
        <LinkButton to="/discover?difficulty=beginner" variant="secondary" size="sm">
          Beginner-friendly projects
        </LinkButton>
      </div>

      <div className="flex items-center gap-5 overflow-x-auto border-b border-line" role="tablist" aria-label="Mentorship sections">
        {[
          { id: 'mentors' as const, label: `Mentors (${mentors.length})` },
          { id: 'plans' as const, label: `Learning Plans (${plans.length})` },
          { id: 'resources' as const, label: `Resources (${resources.length})` },
          { id: 'profile' as const, label: 'My Preferences' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`pb-2.5 text-sm whitespace-nowrap border-b-2 transition-colors ${
              tab === item.id ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {notice ? <p role="status" className="text-xs font-mono text-ink-secondary">{notice}</p> : null}

      {tab === 'mentors' ? (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by expertise or name…"
              className="flex-1 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
            />
            <select
              value={availability}
              onChange={(e) => setAvailability(e.target.value)}
              className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="all">All availability</option>
              <option value="open">Open</option>
              <option value="limited">Limited</option>
            </select>
          </div>
          <p className="text-xs text-ink-muted">Expertise tags are self-declared unless backed by verified project contributions.</p>

          {mentors.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface p-6 text-sm text-ink-muted">
              No mentors have opted in yet. Opt in under <button type="button" onClick={() => setTab('profile')} className="underline text-ink">My Preferences</button> to appear here.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {mentors.map((m) => (
                <article key={m.userId} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link to={`/u/${m.username}`} className="text-sm font-semibold text-ink hover:underline">{m.displayName}</Link>
                      <p className="font-mono text-xs text-ink-muted">@{m.username} · {m.availabilityStatus} · {m.preferredCadence}</p>
                    </div>
                    {user && user.id !== m.userId && m.allowContactRequests ? (
                      <Button size="sm" variant="secondary" onClick={() => setTargetMentor(m)}>Request</Button>
                    ) : null}
                  </div>
                  <p className="text-xs text-ink-secondary">
                    Declared expertise: {m.declaredExpertise.length > 0 ? m.declaredExpertise.join(', ') : 'None listed'}
                  </p>
                </article>
              ))}
            </div>
          )}

          {targetMentor ? (
            <form onSubmit={handleSendRequest} className="rounded-lg border border-line-strong bg-surface p-4 space-y-3">
              <h2 className="text-sm font-semibold text-ink">Request mentorship from {targetMentor.displayName}</h2>
              <input type="text" required value={reqTopic} onChange={(e) => setReqTopic(e.target.value)} placeholder="Topic (e.g. Cloudflare Workers architecture)" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <textarea rows={2} value={reqGoals} onChange={(e) => setReqGoals(e.target.value)} placeholder="What you hope to learn or build…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <div className="flex gap-2">
                <Button type="submit" size="sm" variant="primary">Send request</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setTargetMentor(null)}>Cancel</Button>
              </div>
            </form>
          ) : null}

          {requests.length > 0 ? (
            <section className="space-y-2 pt-2 border-t border-line">
              <h2 className="text-sm font-semibold text-ink">Your mentorship requests</h2>
              <ul className="divide-y divide-line">
                {requests.map((r) => (
                  <li key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      <strong className="text-ink">{r.topic}</strong> — @{r.learnerUsername} → @{r.mentorUsername} ({r.status})
                    </span>
                    {user?.id === r.mentorId && r.status === 'pending' ? (
                      <div className="flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => handleRespond(r.id, 'accepted')}>Accept</Button>
                        <Button size="sm" variant="ghost" onClick={() => handleRespond(r.id, 'declined')}>Decline</Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === 'plans' ? (
        <div className="space-y-5">
          {!user ? (
            <p className="text-sm text-ink-muted">Sign in to create and track personal learning plans.</p>
          ) : (
            <>
              <form onSubmit={handleCreatePlan} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
                <h2 className="text-sm font-semibold text-ink">Create a learning plan</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input type="text" required value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} placeholder="Plan title" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
                  <input type="text" required value={planFocus} onChange={(e) => setPlanFocus(e.target.value)} placeholder="Focus area (e.g. Systems Rust)" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
                </div>
                <textarea rows={3} value={planStepsRaw} onChange={(e) => setPlanStepsRaw(e.target.value)} placeholder="One milestone per line…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
                <Button type="submit" size="sm" variant="primary">Save learning plan</Button>
              </form>
              <div className="space-y-3">
                {plans.map((p) => (
                  <article key={p.id} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink">{p.title}</h3>
                        <p className="font-mono text-xs text-ink-muted">{p.focusArea}</p>
                      </div>
                      <span className="font-mono text-xs text-ink tabular-nums">{p.progressPercent}%</span>
                    </div>
                    <ul className="space-y-1.5 text-sm">
                      {p.milestones.map((ms) => (
                        <li key={ms.id} className="flex items-center gap-2">
                          <input type="checkbox" checked={ms.completed} onChange={() => handleToggleMilestone(p.id, ms.id)} className="accent-ink" />
                          <span className={ms.completed ? 'line-through text-ink-muted' : 'text-ink-secondary'}>{ms.title}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}

      {tab === 'resources' ? (
        <div className="space-y-5">
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {resources.map((res) => (
              <li key={res.id} className="py-3.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {isSafeHttpUrl(res.url) ? (
                    <a href={res.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-ink hover:underline">
                      {res.title}
                    </a>
                  ) : (
                    <span className="text-sm font-semibold text-ink">{res.title}</span>
                  )}
                  <span className="font-mono text-xs text-ink-muted">{res.topic} · {res.difficulty} · {res.resourceType}</span>
                </div>
                {res.summary ? <p className="text-xs text-ink-secondary">{res.summary}</p> : null}
              </li>
            ))}
          </ul>
          {user ? (
            <form onSubmit={handleAddResource} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-ink">Share a learning resource</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input type="text" required value={resTitle} onChange={(e) => setResTitle(e.target.value)} placeholder="Title" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
                <input type="url" required value={resUrl} onChange={(e) => setResUrl(e.target.value)} placeholder="https://…" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink font-mono" />
                <input type="text" value={resTopic} onChange={(e) => setResTopic(e.target.value)} placeholder="Topic slug" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              </div>
              <input type="text" value={resSummary} onChange={(e) => setResSummary(e.target.value)} placeholder="Brief description…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <Button type="submit" size="sm" variant="secondary">Add resource</Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {tab === 'profile' ? (
        !user ? (
          <p className="text-sm text-ink-muted">Sign in to configure your mentor or learner availability.</p>
        ) : (
          <form onSubmit={handleSaveProfile} className="max-w-xl rounded-lg border border-line bg-surface p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Mentorship &amp; privacy preferences</h2>
            <select value={roleMode} onChange={(e) => setRoleMode(e.target.value as typeof roleMode)} className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
              <option value="learner">Learner</option>
              <option value="mentor">Mentor</option>
              <option value="both">Both mentor and learner</option>
            </select>
            <input type="text" value={expertiseRaw} onChange={(e) => setExpertiseRaw(e.target.value)} placeholder="Declared expertise (comma-separated, e.g. Rust, SQL, UX)" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <textarea rows={2} value={learningGoals} onChange={(e) => setLearningGoals(e.target.value)} placeholder="Current learning goals…" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink" />
            <select value={availStatus} onChange={(e) => setAvailStatus(e.target.value as typeof availStatus)} className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink">
              <option value="open">Open to new requests</option>
              <option value="limited">Limited capacity</option>
              <option value="paused">Paused</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <input type="checkbox" checked={allowRequests} onChange={(e) => setAllowRequests(e.target.checked)} className="accent-ink" />
              Allow authenticated developers to send mentorship requests
            </label>
            <Button type="submit" size="sm" variant="primary">Save preferences</Button>
          </form>
        )
      ) : null}
    </div>
  );
}
