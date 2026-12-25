import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { isSafeHttpUrl } from '../lib/validation';
import { formatMaturityLabel, formatShortDate, formatVerificationLabel } from '../lib/format';
import type { ContributionRecord, ProjectSummary, PublicUser } from '../types/domain';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { EcosystemSummaryBlock } from '../components/ecosystem/EcosystemSummaryBlock';

interface PortfolioSettings {
  headline: string;
  introduction: string;
  specialties: string[];
  featuredProjectSlugs: string[];
  pinnedContributionIds: string[];
  sectionOrder: string[];
  hiddenSections: string[];
  contactPreferences: 'on_platform_only' | 'email_visible' | 'paused';
  isPublic: boolean;
  updatedAt?: string;
}

interface CaseStudy {
  id: string;
  slug: string;
  title: string;
  projectSlug: string | null;
  projectContext: string;
  problemStatement: string;
  contributionSummary: string;
  individualResponsibilities: string;
  technologies: string[];
  technicalApproach: string;
  measurableOutcomes: string;
  evidenceUrls: string[];
  verificationStatus: string;
  isPublic: boolean;
  createdAt: string;
}

interface ExperienceItem {
  id: string;
  roleTitle: string;
  organizationName: string;
  employmentType: string;
  startDate: string;
  endDate: string | null;
  summary: string;
  sourceOrderId?: string;
}

interface EducationItem {
  id: string;
  institution: string;
  program: string;
  graduationYear: string | null;
  notes: string;
}

interface AwardItem {
  id: string;
  title: string;
  issuer: string;
  issuedDate: string | null;
  evidenceUrl: string | null;
  kind: 'award' | 'certification';
}

interface RecommendationItem {
  id: string;
  authorUsername: string;
  authorDisplayName: string;
  relationship: string;
  body: string;
  createdAt: string;
}

interface ServiceSummary {
  id: string;
  slug: string;
  title: string;
  category: string;
  startingPriceCents: number;
  currency: string;
  deliveryDays: number;
}

interface PortfolioResponse {
  private: false;
  user: PublicUser;
  portfolio: PortfolioSettings;
  projects: ProjectSummary[];
  roles: Array<{ projectName: string; projectSlug: string; role: string; joinedAt: string }>;
  contributions: ContributionRecord[];
  caseStudies: CaseStudy[];
  services: ServiceSummary[];
  experience: ExperienceItem[];
  education: EducationItem[];
  awards: AwardItem[];
  recommendations: RecommendationItem[];
}

function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(0)}`;
  }
}

export default function PortfolioPage() {
  const { username } = useParams<{ username: string }>();
  const { user: authUser } = useAuth();
  const [data, setData] = useState<PortfolioResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Editing toggles
  const [editingHeader, setEditingHeader] = useState(false);
  const [headline, setHeadline] = useState('');
  const [introduction, setIntroduction] = useState('');
  const [specialtiesRaw, setSpecialtiesRaw] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [contactPreferences, setContactPreferences] = useState<'on_platform_only' | 'email_visible' | 'paused'>('on_platform_only');

  // Add Case Study
  const [showAddCaseStudy, setShowAddCaseStudy] = useState(false);
  const [csTitle, setCsTitle] = useState('');
  const [csProjectSlug, setCsProjectSlug] = useState('');
  const [csProblem, setCsProblem] = useState('');
  const [csApproach, setCsApproach] = useState('');
  const [csOutcomes, setCsOutcomes] = useState('');
  const [csTechRaw, setCsTechRaw] = useState('');
  const [csEvidenceRaw, setCsEvidenceRaw] = useState('');

  // Add Experience
  const [showAddExp, setShowAddExp] = useState(false);
  const [expRole, setExpRole] = useState('');
  const [expOrg, setExpOrg] = useState('');
  const [expStart, setExpStart] = useState('');
  const [expEnd, setExpEnd] = useState('');
  const [expSummary, setExpSummary] = useState('');

  // Add Education
  const [showAddEdu, setShowAddEdu] = useState(false);
  const [eduInst, setEduInst] = useState('');
  const [eduProgram, setEduProgram] = useState('');
  const [eduYear, setEduYear] = useState('');
  const [eduNotes, setEduNotes] = useState('');

  // Add Award
  const [showAddAward, setShowAddAward] = useState(false);
  const [awdTitle, setAwdTitle] = useState('');
  const [awdIssuer, setAwdIssuer] = useState('');
  const [awdDate, setAwdDate] = useState('');
  const [awdUrl, setAwdUrl] = useState('');
  const [awdKind, setAwdKind] = useState<'award' | 'certification'>('certification');

  // Write Recommendation
  const [recRel, setRecRel] = useState('');
  const [recBody, setRecBody] = useState('');

  const isOwner = Boolean(authUser && data && authUser.id === data.user.id);

  const load = useCallback(async () => {
    if (!username) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PortfolioResponse>(`/api/portfolio/${encodeURIComponent(username)}`);
      setData(res);
      setHeadline(res.portfolio.headline);
      setIntroduction(res.portfolio.introduction);
      setSpecialtiesRaw(res.portfolio.specialties.join(', '));
      setIsPublic(res.portfolio.isPublic);
      setContactPreferences(res.portfolio.contactPreferences);
      updatePageSeo({
        title: `${res.user.displayName} — Portfolio`,
        description: res.portfolio.headline || `Evidence-backed developer portfolio for ${res.user.displayName}.`,
        robots: res.portfolio.isPublic ? 'index,follow' : 'noindex,nofollow',
      });
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : 'Unable to load developer portfolio.');
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveHeader = async (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setNotice(null);
    try {
      await apiRequest('/api/portfolio/me', {
        method: 'PUT',
        body: JSON.stringify({
          headline,
          introduction,
          specialties: specialtiesRaw.split(',').map((s) => s.trim()).filter(Boolean),
          featuredProjectSlugs: data.portfolio.featuredProjectSlugs,
          pinnedContributionIds: data.portfolio.pinnedContributionIds,
          sectionOrder: data.portfolio.sectionOrder,
          hiddenSections: data.portfolio.hiddenSections,
          contactPreferences,
          isPublic,
        }),
      });
      setEditingHeader(false);
      setNotice('Portfolio details updated.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update portfolio settings.');
    }
  };

  const handleAddCaseStudy = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/portfolio/case-studies', {
        method: 'POST',
        body: JSON.stringify({
          title: csTitle,
          projectSlug: csProjectSlug.trim() || null,
          problemStatement: csProblem,
          technicalApproach: csApproach,
          measurableOutcomes: csOutcomes,
          technologies: csTechRaw.split(',').map((s) => s.trim()).filter(Boolean),
          evidenceUrls: csEvidenceRaw.split(',').map((s) => s.trim()).filter(Boolean),
          isPublic: true,
        }),
      });
      setCsTitle('');
      setCsProjectSlug('');
      setCsProblem('');
      setCsApproach('');
      setCsOutcomes('');
      setCsTechRaw('');
      setCsEvidenceRaw('');
      setShowAddCaseStudy(false);
      setNotice('Case study added.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add case study.');
    }
  };

  const handleDelete = async (endpoint: string, label: string) => {
    setNotice(null);
    try {
      await apiRequest(endpoint, { method: 'DELETE' });
      setNotice(`${label} removed.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : `Could not remove ${label.toLowerCase()}.`);
    }
  };

  const handleAddExperience = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/portfolio/experience', {
        method: 'POST',
        body: JSON.stringify({
          roleTitle: expRole,
          organizationName: expOrg,
          startDate: expStart,
          endDate: expEnd.trim() || null,
          summary: expSummary,
        }),
      });
      setExpRole('');
      setExpOrg('');
      setExpStart('');
      setExpEnd('');
      setExpSummary('');
      setShowAddExp(false);
      setNotice('Experience entry added.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add experience entry.');
    }
  };

  const handleAddEducation = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/portfolio/education', {
        method: 'POST',
        body: JSON.stringify({
          institution: eduInst,
          program: eduProgram,
          graduationYear: eduYear.trim() || null,
          notes: eduNotes,
        }),
      });
      setEduInst('');
      setEduProgram('');
      setEduYear('');
      setEduNotes('');
      setShowAddEdu(false);
      setNotice('Education entry added.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add education entry.');
    }
  };

  const handleAddAward = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/portfolio/awards', {
        method: 'POST',
        body: JSON.stringify({
          title: awdTitle,
          issuer: awdIssuer,
          issuedDate: awdDate.trim() || null,
          evidenceUrl: awdUrl.trim() || null,
          kind: awdKind,
        }),
      });
      setAwdTitle('');
      setAwdIssuer('');
      setAwdDate('');
      setAwdUrl('');
      setShowAddAward(false);
      setNotice('Credential added.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add credential.');
    }
  };

  const handleSubmitRecommendation = async (e: FormEvent) => {
    e.preventDefault();
    if (!username) return;
    setNotice(null);
    try {
      await apiRequest(`/api/portfolio/${encodeURIComponent(username)}/recommendations`, {
        method: 'POST',
        body: JSON.stringify({ relationship: recRel, body: recBody }),
      });
      setRecRel('');
      setRecBody('');
      setNotice('Recommendation published.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not publish recommendation.');
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-14 space-y-5">
        <SkeletonRow className="h-8 w-48" />
        <SkeletonRow className="h-20 w-full" />
        <SkeletonRow className="h-44 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-20">
        <EmptyState
          title="Portfolio unavailable"
          description={error ?? 'This portfolio could not be loaded.'}
          action={
            <div className="flex items-center justify-center gap-2">
              <Button variant="secondary" onClick={load}>Retry</Button>
              {username ? <LinkButton to={`/u/${username}`}>Back to profile</LinkButton> : null}
            </div>
          }
        />
      </div>
    );
  }

  const confirmedCount = data.contributions.filter(
    (c) =>
      c.verificationStatus === 'maintainer_approved' ||
      c.verificationStatus === 'automatically_verified',
  ).length;

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-12">
      {/* Header */}
      <header className="pb-8 border-b border-line space-y-4">
        <Link
          to={`/u/${data.user.username}`}
          className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to profile (@{data.user.username})
        </Link>

        <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold tracking-tight text-ink">
              {data.user.displayName}
            </h1>
            <p className="mt-1.5 text-base text-ink-secondary">
              {data.portfolio.headline || 'Developer & builder on Draftwork'}
            </p>
            {(data.portfolio.introduction || data.user.bio) ? (
              <p className="mt-3 text-sm leading-relaxed text-ink-secondary whitespace-pre-line max-w-[68ch]">
                {data.portfolio.introduction || data.user.bio}
              </p>
            ) : null}
            {(data.portfolio.specialties.length > 0 || data.user.skills.length > 0) ? (
              <p className="mt-4 font-mono text-xs text-ink-muted">
                {(data.portfolio.specialties.length > 0
                  ? data.portfolio.specialties
                  : data.user.skills.slice(0, 8)
                ).join(' · ')}
              </p>
            ) : null}
            <p className="mt-3 font-mono text-[11px] text-ink-muted tabular-nums">
              {data.projects.length} projects &middot; {confirmedCount} verified contributions &middot; {data.caseStudies.length} case studies
              {!data.portfolio.isPublic ? ' · Private portfolio' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={`/api/portfolio/${encodeURIComponent(data.user.username)}/export`}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-line bg-surface rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export JSON
            </a>
            {isOwner ? (
              <Button variant="secondary" size="sm" onClick={() => setEditingHeader((v) => !v)}>
                {editingHeader ? 'Close editor' : 'Edit portfolio'}
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      {notice ? (
        <p role="status" className="px-4 py-2.5 border border-line-strong bg-surface rounded-md text-sm text-ink">
          {notice}
        </p>
      ) : null}

      {/* Owner header editor */}
      {isOwner && editingHeader ? (
        <form onSubmit={handleSaveHeader} className="border border-line bg-surface rounded-lg p-6 space-y-4 max-w-2xl">
          <h2 className="text-base font-semibold text-ink">Portfolio introduction &amp; privacy</h2>
          <div className="space-y-1">
            <label htmlFor="pf-headline" className="text-xs font-medium text-ink-secondary">Headline</label>
            <input
              id="pf-headline"
              type="text"
              maxLength={140}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Systems engineer building local-first developer tools"
              className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pf-intro" className="text-xs font-medium text-ink-secondary">Introduction</label>
            <textarea
              id="pf-intro"
              rows={3}
              maxLength={2000}
              value={introduction}
              onChange={(e) => setIntroduction(e.target.value)}
              placeholder="What you care about building, how you collaborate, and representative work."
              className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pf-specs" className="text-xs font-medium text-ink-secondary">Specialties (comma-separated)</label>
            <input
              id="pf-specs"
              type="text"
              value={specialtiesRaw}
              onChange={(e) => setSpecialtiesRaw(e.target.value)}
              placeholder="Distributed systems, TypeScript, Embedded Rust"
              className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="accent-accent"
              />
              Public portfolio
            </label>
            <select
              aria-label="Contact preference"
              value={contactPreferences}
              onChange={(e) => setContactPreferences(e.target.value as 'on_platform_only' | 'email_visible' | 'paused')}
              className="h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
            >
              <option value="on_platform_only">Contact: on-platform only</option>
              <option value="email_visible">Contact: email visible</option>
              <option value="paused">Contact: paused</option>
            </select>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm">Save changes</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditingHeader(false)}>Cancel</Button>
          </div>
        </form>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
        <div className="lg:col-span-8 space-y-12 min-w-0">
          {/* Case Studies */}
          <section className="space-y-4">
            <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
              <h2 className="text-lg font-semibold text-ink">Case studies</h2>
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => setShowAddCaseStudy((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add case study
                </button>
              ) : null}
            </div>

            {isOwner && showAddCaseStudy ? (
              <form onSubmit={handleAddCaseStudy} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <input required type="text" value={csTitle} onChange={(e) => setCsTitle(e.target.value)} placeholder="Case study title" className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={csProjectSlug} onChange={(e) => setCsProjectSlug(e.target.value)} placeholder="Linked Draftwork project slug (optional)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <textarea rows={2} value={csProblem} onChange={(e) => setCsProblem(e.target.value)} placeholder="Problem statement" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                <textarea rows={2} value={csApproach} onChange={(e) => setCsApproach(e.target.value)} placeholder="Technical approach & trade-offs" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                <textarea rows={2} value={csOutcomes} onChange={(e) => setCsOutcomes(e.target.value)} placeholder="Measurable outcomes" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={csTechRaw} onChange={(e) => setCsTechRaw(e.target.value)} placeholder="Technologies (comma-separated)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={csEvidenceRaw} onChange={(e) => setCsEvidenceRaw(e.target.value)} placeholder="Evidence URLs (comma-separated https links)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <div className="flex gap-2">
                  <Button type="submit" size="sm">Publish case study</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddCaseStudy(false)}>Cancel</Button>
                </div>
              </form>
            ) : null}

            {data.caseStudies.length === 0 ? (
              <p className="text-sm text-ink-muted">No written case studies published yet.</p>
            ) : (
              <div className="space-y-6">
                {data.caseStudies.map((cs) => (
                  <article key={cs.id} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-ink">{cs.title}</h3>
                        <p className="font-mono text-[11px] text-ink-muted mt-0.5">
                          {cs.verificationStatus.replace('_', ' ')}
                          {cs.technologies.length > 0 ? ` · ${cs.technologies.join(' / ')}` : ''}
                        </p>
                      </div>
                      {isOwner ? (
                        <button
                          type="button"
                          onClick={() => handleDelete(`/api/portfolio/case-studies/${cs.id}`, 'Case study')}
                          aria-label={`Delete case study ${cs.title}`}
                          className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    {cs.problemStatement ? <p className="text-sm text-ink-secondary leading-relaxed"><strong className="text-ink font-medium">Problem:</strong> {cs.problemStatement}</p> : null}
                    {cs.technicalApproach ? <p className="text-sm text-ink-secondary leading-relaxed"><strong className="text-ink font-medium">Approach:</strong> {cs.technicalApproach}</p> : null}
                    {cs.measurableOutcomes ? <p className="text-sm text-ink-secondary leading-relaxed"><strong className="text-ink font-medium">Outcome:</strong> {cs.measurableOutcomes}</p> : null}
                    <div className="flex flex-wrap items-center gap-4 text-xs pt-1">
                      {cs.projectSlug ? (
                        <Link to={`/projects/${cs.projectSlug}`} className="text-accent hover:underline font-medium">
                          View project: {cs.projectSlug}
                        </Link>
                      ) : null}
                      {cs.evidenceUrls.filter((u) => isSafeHttpUrl(u)).map((url) => (
                        <a key={url} href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink">
                          Evidence
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Projects */}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Projects</h2>
            {data.projects.length === 0 ? (
              <p className="text-sm text-ink-muted">No public projects linked yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {data.projects.map((p) => (
                  <div key={p.id} className="py-4 flex items-baseline justify-between gap-4">
                    <div className="min-w-0">
                      <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                        {p.name}
                      </Link>
                      <p className="mt-1 text-xs text-ink-secondary line-clamp-2">{p.shortDescription}</p>
                    </div>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {formatMaturityLabel(p.maturityLevel)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Experience */}
          <section className="space-y-4">
            <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
              <h2 className="text-lg font-semibold text-ink">Experience</h2>
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => setShowAddExp((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add experience
                </button>
              ) : null}
            </div>
            {isOwner && showAddExp ? (
              <form onSubmit={handleAddExperience} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required type="text" value={expRole} onChange={(e) => setExpRole(e.target.value)} placeholder="Role title" className="h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <input required type="text" value={expOrg} onChange={(e) => setExpOrg(e.target.value)} placeholder="Organization or team" className="h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <input required type="text" value={expStart} onChange={(e) => setExpStart(e.target.value)} placeholder="Start date (e.g. 2024-01)" className="h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <input type="text" value={expEnd} onChange={(e) => setExpEnd(e.target.value)} placeholder="End date (leave blank if current)" className="h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                </div>
                <textarea rows={2} value={expSummary} onChange={(e) => setExpSummary(e.target.value)} placeholder="Key responsibilities and shipped work" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                <div className="flex gap-2">
                  <Button type="submit" size="sm">Add entry</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddExp(false)}>Cancel</Button>
                </div>
              </form>
            ) : null}
            {data.experience.length === 0 ? (
              <p className="text-sm text-ink-muted">No experience entries added yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {data.experience.map((exp) => (
                  <div key={exp.id} className="py-4 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-ink">{exp.roleTitle}</p>
                      <p className="text-xs text-ink-muted mt-0.5 font-mono">
                        {exp.organizationName} &middot; {exp.startDate} – {exp.endDate || 'Present'}
                      </p>
                      {exp.summary ? <p className="mt-1.5 text-xs text-ink-secondary leading-relaxed">{exp.summary}</p> : null}
                    </div>
                    {isOwner ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(`/api/portfolio/experience/${exp.id}`, 'Experience entry')}
                        aria-label={`Delete experience ${exp.roleTitle}`}
                        className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recommendations */}
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Peer recommendations</h2>
            {data.recommendations.length === 0 ? (
              <p className="text-sm text-ink-muted">No peer recommendations yet.</p>
            ) : (
              <div className="space-y-4">
                {data.recommendations.map((rec) => (
                  <blockquote key={rec.id} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                    <p className="text-sm text-ink-secondary leading-relaxed">“{rec.body}”</p>
                    <footer className="mt-2 text-xs text-ink-muted">
                      <Link to={`/u/${rec.authorUsername}`} className="font-medium text-ink hover:text-accent">
                        {rec.authorDisplayName}
                      </Link>{' '}
                      &middot; {rec.relationship} &middot; {formatShortDate(rec.createdAt)}
                    </footer>
                  </blockquote>
                ))}
              </div>
            )}

            {authUser && !isOwner ? (
              <form onSubmit={handleSubmitRecommendation} className="border border-line bg-surface rounded-lg p-5 space-y-3 mt-4">
                <h3 className="text-sm font-semibold text-ink">Write a recommendation</h3>
                <input required type="text" value={recRel} onChange={(e) => setRecRel(e.target.value)} placeholder="Working relationship (e.g. Co-maintainer on Atlas Mesh)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <textarea required rows={3} value={recBody} onChange={(e) => setRecBody(e.target.value)} placeholder="Share specific evidence of collaboration, code quality, or problem solving…" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                <Button type="submit" size="sm" variant="secondary">Publish recommendation</Button>
              </form>
            ) : null}
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-8">
          {/* Contribution evidence */}
          <section className="border-t border-line pt-4 space-y-3">
            <h2 className="text-xs font-semibold text-ink">Verified contribution evidence</h2>
            {data.contributions.length === 0 ? (
              <p className="text-xs text-ink-muted">No recorded contributions yet.</p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {data.contributions.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <Link to={`/projects/${c.projectSlug}?tab=team`} className="font-medium text-ink hover:text-accent">
                      {c.projectName}
                    </Link>
                    <p className="font-mono text-[11px] text-ink-muted">
                      {formatVerificationLabel(c.verificationStatus)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Services offered */}
          {data.services.length > 0 ? (
            <section className="border-t border-line pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-ink">Services offered</h2>
                <Link to="/services" className="text-xs text-accent hover:underline">Marketplace</Link>
              </div>
              <ul className="space-y-3 text-xs">
                {data.services.map((svc) => (
                  <li key={svc.id}>
                    <Link to={`/services?service=${encodeURIComponent(svc.slug)}`} className="font-medium text-ink hover:text-accent">
                      {svc.title}
                    </Link>
                    <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                      From {formatMoney(svc.startingPriceCents, svc.currency)} &middot; {svc.deliveryDays}d
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Education */}
          <section className="border-t border-line pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-ink">Education</h2>
              {isOwner ? (
                <button type="button" onClick={() => setShowAddEdu((v) => !v)} className="text-xs text-accent hover:underline cursor-pointer">
                  {showAddEdu ? 'Cancel' : 'Add'}
                </button>
              ) : null}
            </div>
            {isOwner && showAddEdu ? (
              <form onSubmit={handleAddEducation} className="space-y-2">
                <input required type="text" value={eduInst} onChange={(e) => setEduInst(e.target.value)} placeholder="Institution" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input required type="text" value={eduProgram} onChange={(e) => setEduProgram(e.target.value)} placeholder="Program or degree" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input type="text" value={eduYear} onChange={(e) => setEduYear(e.target.value)} placeholder="Year (optional)" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input type="text" value={eduNotes} onChange={(e) => setEduNotes(e.target.value)} placeholder="Notes (optional)" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <Button type="submit" size="sm" variant="secondary">Save</Button>
              </form>
            ) : null}
            {data.education.length === 0 ? (
              <p className="text-xs text-ink-muted">None listed.</p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {data.education.map((edu) => (
                  <li key={edu.id} className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-ink">{edu.program}</p>
                      <p className="text-ink-muted">{edu.institution}{edu.graduationYear ? ` · ${edu.graduationYear}` : ''}</p>
                    </div>
                    {isOwner ? (
                      <button type="button" onClick={() => handleDelete(`/api/portfolio/education/${edu.id}`, 'Education entry')} aria-label={`Delete education ${edu.program}`} className="text-ink-muted hover:text-danger cursor-pointer">
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Awards & Certifications */}
          <section className="border-t border-line pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-ink">Awards &amp; certifications</h2>
              {isOwner ? (
                <button type="button" onClick={() => setShowAddAward((v) => !v)} className="text-xs text-accent hover:underline cursor-pointer">
                  {showAddAward ? 'Cancel' : 'Add'}
                </button>
              ) : null}
            </div>
            {isOwner && showAddAward ? (
              <form onSubmit={handleAddAward} className="space-y-2">
                <input required type="text" value={awdTitle} onChange={(e) => setAwdTitle(e.target.value)} placeholder="Title" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input required type="text" value={awdIssuer} onChange={(e) => setAwdIssuer(e.target.value)} placeholder="Issuer" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input type="text" value={awdDate} onChange={(e) => setAwdDate(e.target.value)} placeholder="Date (optional)" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <input type="url" value={awdUrl} onChange={(e) => setAwdUrl(e.target.value)} placeholder="Evidence URL (https://…)" className="w-full h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink" />
                <select aria-label="Credential type" value={awdKind} onChange={(e) => setAwdKind(e.target.value as 'award' | 'certification')} className="w-full h-8 px-2 text-xs bg-surface border border-line rounded-md text-ink">
                  <option value="certification">Certification</option>
                  <option value="award">Award</option>
                </select>
                <Button type="submit" size="sm" variant="secondary">Save</Button>
              </form>
            ) : null}
            {data.awards.length === 0 ? (
              <p className="text-xs text-ink-muted">None listed.</p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {data.awards.map((awd) => (
                  <li key={awd.id} className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-ink">{awd.title}</p>
                      <p className="text-ink-muted">{awd.issuer}{awd.issuedDate ? ` · ${awd.issuedDate}` : ''}</p>
                    </div>
                    {isOwner ? (
                      <button type="button" onClick={() => handleDelete(`/api/portfolio/awards/${awd.id}`, 'Credential')} aria-label={`Delete ${awd.title}`} className="text-ink-muted hover:text-danger cursor-pointer">
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      <EcosystemSummaryBlock username={data.user.username} />
    </div>
  );
}
