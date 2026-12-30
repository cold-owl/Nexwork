import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Coffee,
  FilePlus2,
  Inbox,
  Search,
  Shield,
  Sparkles,
  Trees,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useWorld } from '../../app/WorldContext';
import { apiRequest } from '../../services/api';
import { escapeArbiter } from '../../lib/inputArbitration';
import {
  COMPENSATION_LABELS,
  ORG_TYPE_LABELS,
  type CompensationType,
} from '../../lib/v3OrgsOpportunities';
import {
  NOCTURNE_ENTER_CAFETERIA_EVENT,
  NOCTURNE_ENTER_PARK_EVENT,
  NOCTURNE_OPEN_SQUAD_STATION_EVENT,
} from '../../lib/nocturneEvents';
import {
  HIRING_HALL_SPACES,
  buildOpportunityApplyPayload,
  buildOpportunityCreatePayload,
  buildOrganizationRoute,
  buildPortfolioRoute,
  buildProfileRoute,
  buildProjectWorkspaceRoute,
  extractOpportunitySkills,
  filterOpportunities,
  filterOrganizations,
  filterTalent,
  type HiringHallTab,
  type HiringManagedOpportunityRecord,
  type HiringMyApplicationRecord,
  type HiringOpportunityRecord,
  type HiringOrganizationDetail,
  type HiringOrganizationRecord,
  type HiringTalentRecord,
} from '../../lib/hiringHall';

interface HiringHallPanelProps {
  open: boolean;
  onClose: () => void;
  initialTab?: HiringHallTab;
  initialNotice?: string | null;
}

const inputCls =
  'w-full border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none';

export default function HiringHallPanel({
  open,
  onClose,
  initialTab,
  initialNotice,
}: HiringHallPanelProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { beginInAppNavigation, travelToPhysicalDestination } = useWorld();

  const [tab, setTab] = useState<HiringHallTab>(initialTab ?? 'opportunities');
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [opportunities, setOpportunities] = useState<HiringOpportunityRecord[]>([]);
  const [talent, setTalent] = useState<HiringTalentRecord[]>([]);
  const [organizations, setOrganizations] = useState<HiringOrganizationRecord[]>([]);
  const [myApps, setMyApps] = useState<HiringMyApplicationRecord[]>([]);
  const [managedOpps, setManagedOpps] = useState<HiringManagedOpportunityRecord[]>([]);

  // Filters
  const [query, setQuery] = useState('');
  const [compFilter, setCompFilter] = useState<string>('all');
  const [orgTypeFilter, setOrgTypeFilter] = useState<string>('all');
  const [skillFilter, setSkillFilter] = useState('');

  // Talent consent state (real GET/PUT /api/talent/preferences)
  const [discoverable, setDiscoverable] = useState(false);
  const [desiredRolesRaw, setDesiredRolesRaw] = useState('');

  // Organization detail expansion (real GET /api/organizations/:slug)
  const [expandedOrgSlug, setExpandedOrgSlug] = useState<string | null>(null);
  const [orgDetails, setOrgDetails] = useState<Record<string, HiringOrganizationDetail>>({});

  // Opportunity application form state (real POST /api/opportunities/:id/apply)
  const [applyOppId, setApplyOppId] = useState<string | null>(null);
  const [coverNote, setCoverNote] = useState('');
  const [evidenceSummary, setEvidenceSummary] = useState('');

  // Post opportunity form state (real POST /api/opportunities)
  const [postTitle, setPostTitle] = useState('');
  const [postRoleTitle, setPostRoleTitle] = useState('');
  const [postCompType, setPostCompType] = useState<CompensationType>('paid');
  const [postCompSummary, setPostCompSummary] = useState('');
  const [postProjectSlug, setPostProjectSlug] = useState('');
  const [postOrgId, setPostOrgId] = useState('');
  const [postSkillsRaw, setPostSkillsRaw] = useState('');
  const [postDescription, setPostDescription] = useState('');
  const [postStatus, setPostStatus] = useState<'published' | 'draft'>('published');

  useEffect(() => {
    if (!open) return;
    if (initialTab) setTab(initialTab);
    if (initialNotice) setNotice(initialNotice);
  }, [open, initialTab, initialNotice]);

  useEffect(() => {
    if (!open) return;
    return escapeArbiter.register({
      id: 'hiring-hall-panel',
      priority: 'modal-dialog',
      isModalDialog: true,
      allowInEditable: true,
      handle: () => {
        onClose();
        return true;
      },
    });
  }, [open, onClose]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'opportunities') {
        const res = await apiRequest<{ opportunities: HiringOpportunityRecord[] }>(
          `/api/opportunities?compensation=${encodeURIComponent(compFilter)}`,
        );
        setOpportunities(res.opportunities ?? []);
      } else if (tab === 'talent') {
        if (!user) {
          setTalent([]);
        } else {
          const [tRes, prefRes] = await Promise.all([
            apiRequest<{ developers: HiringTalentRecord[] }>(
              `/api/talent/discover?skill=${encodeURIComponent(skillFilter || query)}`,
            ),
            apiRequest<{
              preferences: { discoverable: boolean; desiredRoles: string[] };
            }>('/api/talent/preferences'),
          ]);
          setTalent(tRes.developers ?? []);
          setDiscoverable(Boolean(prefRes.preferences?.discoverable));
          setDesiredRolesRaw((prefRes.preferences?.desiredRoles ?? []).join(', '));
        }
      } else if (tab === 'organizations') {
        const res = await apiRequest<{ organizations: HiringOrganizationRecord[] }>(
          '/api/organizations',
        );
        setOrganizations(res.organizations ?? []);
      } else if (tab === 'post') {
        const res = await apiRequest<{ organizations: HiringOrganizationRecord[] }>(
          '/api/organizations',
        ).catch(() => ({ organizations: [] as HiringOrganizationRecord[] }));
        setOrganizations(res.organizations ?? []);
      } else if (tab === 'applications') {
        if (!user) {
          setMyApps([]);
          setManagedOpps([]);
        } else {
          const [myRes, managedRes] = await Promise.all([
            apiRequest<{ applications: HiringMyApplicationRecord[] }>(
              '/api/opportunities/applications/mine',
            ),
            apiRequest<{ opportunities: HiringManagedOpportunityRecord[] }>(
              '/api/opportunities/mine',
            ),
          ]);
          setMyApps(myRes.applications ?? []);
          setManagedOpps(managedRes.opportunities ?? []);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Hiring Hall data.');
    } finally {
      setLoading(false);
    }
  }, [tab, compFilter, skillFilter, query, user]);

  useEffect(() => {
    if (!open) return;
    void loadData();
  }, [open, loadData]);

  const topSkills = useMemo(() => extractOpportunitySkills(opportunities, 10), [opportunities]);

  const filteredOpps = useMemo(
    () => filterOpportunities(opportunities, { query, compensation: compFilter, skill: skillFilter }),
    [opportunities, query, compFilter, skillFilter],
  );

  const filteredTalent = useMemo(
    () => filterTalent(talent, { query, skill: skillFilter }),
    [talent, query, skillFilter],
  );

  const filteredOrgs = useMemo(
    () => filterOrganizations(organizations, { query, orgType: orgTypeFilter }),
    [organizations, query, orgTypeFilter],
  );

  const openRoute = useCallback(
    (route: string) => {
      beginInAppNavigation();
      navigate(route);
      onClose();
    },
    [beginInAppNavigation, navigate, onClose],
  );

  const requireAuth = useCallback(() => {
    openRoute('/login');
  }, [openRoute]);

  const handleTravelSpace = useCallback(
    (roomId: string, districtId: (typeof HIRING_HALL_SPACES)[number]['districtId'], nextTab: HiringHallTab) => {
      const space = HIRING_HALL_SPACES.find((s) => s.roomId === roomId);
      setTab(nextTab);
      setQuery('');
      setSkillFilter('');
      travelToPhysicalDestination({
        districtId,
        buildingId: `bldg-${districtId}`,
        roomId,
        route: space?.route ?? '/opportunities',
        mode: 'room',
      });
      onClose();
    },
    [onClose, travelToPhysicalDestination],
  );

  const handleToggleOrgDetail = useCallback(
    async (slug: string) => {
      if (expandedOrgSlug === slug) {
        setExpandedOrgSlug(null);
        return;
      }
      setExpandedOrgSlug(slug);
      if (orgDetails[slug]) return;
      try {
        const detail = await apiRequest<HiringOrganizationDetail>(
          `/api/organizations/${encodeURIComponent(slug)}`,
        );
        setOrgDetails((prev) => ({ ...prev, [slug]: detail }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load organization details.');
      }
    },
    [expandedOrgSlug, orgDetails],
  );

  const handleApplyOpportunity = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return requireAuth();
    if (!applyOppId) return;
    const { payload, error: validationErr } = buildOpportunityApplyPayload(
      coverNote,
      evidenceSummary,
    );
    if (!payload) {
      setError(validationErr);
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/opportunities/${encodeURIComponent(applyOppId)}/apply`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setApplyOppId(null);
      setCoverNote('');
      setEvidenceSummary('');
      setNotice('Application submitted. Track status in Applications.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveConsent = async () => {
    if (!user) return requireAuth();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/talent/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          discoverable,
          desiredRoles: desiredRolesRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setNotice(
        discoverable
          ? 'You opted into talent discovery.'
          : 'You are hidden from talent discovery.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update discoverability.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishOpportunity = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return requireAuth();
    const { payload, error: validationErr } = buildOpportunityCreatePayload({
      title: postTitle,
      roleTitle: postRoleTitle,
      compensationType: postCompType,
      compensationSummary: postCompSummary,
      description: postDescription,
      skillsRaw: postSkillsRaw,
      projectSlug: postProjectSlug,
      organizationId: postOrgId,
      status: postStatus,
    });
    if (!payload) {
      setError(validationErr);
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/opportunities', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPostTitle('');
      setPostRoleTitle('');
      setPostCompSummary('');
      setPostProjectSlug('');
      setPostOrgId('');
      setPostSkillsRaw('');
      setPostDescription('');
      setNotice(
        postStatus === 'draft'
          ? 'Opportunity saved as draft in Applications → Manage postings.'
          : 'Opportunity published to Hiring Hall and Opportunities board.',
      );
      setTab(postStatus === 'draft' ? 'applications' : 'opportunities');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post opportunity.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawApp = async (oppId: string, appId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(
        `/api/opportunities/${encodeURIComponent(oppId)}/applications/${encodeURIComponent(appId)}`,
        { method: 'DELETE' },
      );
      setNotice('Application withdrawn.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw application.');
    }
  };

  const handleOppStatus = async (oppId: string, status: 'published' | 'paused' | 'closed') => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/opportunities/${encodeURIComponent(oppId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(`Opportunity marked as ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update opportunity status.');
    }
  };

  const handleReviewApp = async (
    oppId: string,
    appId: string,
    status: 'shortlisted' | 'accepted' | 'rejected',
  ) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ joinedProjectSlug?: string | null }>(
        `/api/opportunities/${encodeURIComponent(oppId)}/applications/${encodeURIComponent(appId)}/review`,
        { method: 'POST', body: JSON.stringify({ status }) },
      );
      setNotice(
        res.joinedProjectSlug
          ? `Applicant accepted and joined project ${res.joinedProjectSlug}.`
          : `Application marked as ${status}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not review application.');
    }
  };

  if (!open) return null;

  const tabs: ReadonlyArray<{ id: HiringHallTab; label: string; icon: typeof Briefcase }> = [
    { id: 'opportunities', label: 'Roles', icon: Briefcase },
    { id: 'talent', label: 'Talent', icon: Sparkles },
    { id: 'organizations', label: 'Orgs', icon: Building2 },
    { id: 'post', label: 'Post Role', icon: FilePlus2 },
    { id: 'applications', label: 'Apps', icon: Inbox },
  ];

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        data-testid="hiring-hall-panel"
        role="complementary"
        aria-label="Hiring Hall — opportunities, opted-in talent, and organizations"
        className="fixed top-[44px] right-0 bottom-0 z-50 w-full max-w-[460px] bg-surface border-l border-line shadow-2xl flex flex-col"
      >
      {/* Header */}
      <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Briefcase className="w-4 h-4 text-accent shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ink leading-tight">Hiring Hall</div>
            <div className="font-mono text-[10px] text-ink-muted truncate">
              Commons &amp; Project District · Real Draftwork hiring
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Hiring Hall"
          className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Quick-travel room strip */}
      <div className="px-4 py-2 border-b border-line bg-canvas/40 flex flex-wrap items-center gap-1.5 shrink-0">
        {HIRING_HALL_SPACES.slice(0, 3).map((space) => {
          const shortLabel =
            space.roomId === 'cm-opportunities-board'
              ? 'Opportunities'
              : space.roomId === 'cm-talent-gallery'
                ? 'Talent'
                : 'Orgs';
          return (
            <button
              key={space.roomId}
              type="button"
              onClick={() => handleTravelSpace(space.roomId, space.districtId, space.defaultTab)}
              className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
              title={`${space.label} — ${space.purpose}`}
            >
              {shortLabel}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            onClose();
            window.dispatchEvent(new CustomEvent(NOCTURNE_OPEN_SQUAD_STATION_EVENT, { detail: { tab: 'roles' } }));
          }}
          className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
        >
          <Shield className="w-2.5 h-2.5 text-amber-500" />
          <span>Squads</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_CAFETERIA_EVENT));
          }}
          className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
        >
          <Coffee className="w-2.5 h-2.5 text-amber-500" />
          <span>Cafeteria</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_PARK_EVENT));
          }}
          className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
        >
          <Trees className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
          <span>Park</span>
        </button>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Hiring Hall sections"
        className="px-4 border-b border-line flex items-center gap-3.5 overflow-x-auto shrink-0"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={`py-2.5 text-[11px] border-b-2 whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                active
                  ? 'border-accent-solid text-ink font-semibold'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Search & filter bar */}
      {tab === 'opportunities' || (tab === 'talent' && user) || tab === 'organizations' ? (
        <div className="px-4 py-2.5 border-b border-line space-y-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === 'opportunities'
                  ? 'Search roles, skills, or project slugs...'
                  : tab === 'talent'
                    ? 'Search opted-in developers, skills, or desired roles...'
                    : 'Search organizations or mission keywords...'
              }
              className="w-full pl-8 pr-2.5 py-1.5 border border-line bg-canvas text-xs text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none"
            />
          </div>
          {tab === 'opportunities' ? (
            <div className="space-y-1.5">
              <select
                aria-label="Filter opportunities by compensation type"
                value={compFilter}
                onChange={(e) => setCompFilter(e.target.value)}
                className={inputCls}
              >
                <option value="all">All compensation types</option>
                {Object.entries(COMPENSATION_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              {topSkills.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setSkillFilter('')}
                    className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                      !skillFilter ? 'border-accent text-ink bg-canvas' : 'border-line text-ink-muted hover:text-ink'
                    }`}
                  >
                    All skills
                  </button>
                  {topSkills.map((sk) => (
                    <button
                      key={sk}
                      type="button"
                      onClick={() => setSkillFilter((prev) => (prev === sk ? '' : sk))}
                      className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                        skillFilter === sk ? 'border-accent text-ink bg-canvas' : 'border-line text-ink-muted hover:text-ink'
                      }`}
                    >
                      {sk}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {tab === 'organizations' ? (
            <select
              aria-label="Filter organizations by type"
              value={orgTypeFilter}
              onChange={(e) => setOrgTypeFilter(e.target.value)}
              className={inputCls}
            >
              <option value="all">All organization types</option>
              {Object.entries(ORG_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}

      {/* Feedback banners */}
      {notice ? (
        <div
          role="status"
          className="mx-4 mt-2.5 px-3 py-2 border border-emerald-600/40 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice" className="cursor-pointer">
            <X className="w-3 h-3" />
          </button>
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="mx-4 mt-2.5 px-3 py-2 border border-danger/50 bg-danger/10 text-[11px] text-danger flex items-center justify-between gap-2 shrink-0"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="cursor-pointer">
            <X className="w-3 h-3" />
          </button>
        </div>
      ) : null}

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" role="tabpanel">
        {loading ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 border border-line bg-canvas/50 animate-pulse" />
            ))}
          </div>
        ) : tab === 'opportunities' ? (
          filteredOpps.length === 0 ? (
            <div className="p-5 border border-line bg-canvas/40 text-center space-y-2">
              <div className="text-xs font-medium text-ink">No published opportunities yet</div>
              <p className="text-[11px] text-ink-secondary">
                Transparent paid, stipend, equity, and open-source roles posted by projects and organizations appear here.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('post')}
                  className="h-7 px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11px] font-medium cursor-pointer"
                >
                  Post an opportunity
                </button>
                <button
                  type="button"
                  onClick={() => openRoute('/opportunities')}
                  className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                >
                  Open Opportunities page
                </button>
              </div>
            </div>
          ) : (
            filteredOpps.map((opp) => {
              const applying = applyOppId === opp.id;
              const projRoute = buildProjectWorkspaceRoute(opp.projectSlug);
              return (
                <article key={opp.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">{opp.title}</div>
                      <div className="text-[10.5px] text-ink-muted">
                        {opp.roleTitle} · {COMPENSATION_LABELS[opp.compensationType]}
                        {opp.compensationSummary ? ` · ${opp.compensationSummary}` : ''}
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-ink-secondary line-clamp-3">{opp.description}</p>
                  {opp.requiredSkills.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {opp.requiredSkills.map((sk) => (
                        <span
                          key={sk}
                          className="px-1.5 py-0.5 text-[10px] border border-line bg-surface text-ink-secondary"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) return requireAuth();
                        setApplyOppId(applying ? null : opp.id);
                      }}
                      className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium cursor-pointer"
                    >
                      {applying ? 'Cancel' : 'Apply for role'}
                    </button>
                    {projRoute ? (
                      <button
                        type="button"
                        onClick={() => openRoute(projRoute)}
                        className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Project workspace</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    ) : null}
                  </div>
                  {applying ? (
                    <form onSubmit={handleApplyOpportunity} className="pt-2 border-t border-line space-y-2">
                      <textarea
                        required
                        rows={3}
                        value={coverNote}
                        onChange={(e) => setCoverNote(e.target.value)}
                        placeholder="Cover note (at least 10 characters) describing relevant work..."
                        className={inputCls}
                      />
                      <input
                        type="text"
                        value={evidenceSummary}
                        onChange={(e) => setEvidenceSummary(e.target.value)}
                        placeholder="Optional evidence / Draftwork portfolio link"
                        className={inputCls}
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="h-7 px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium cursor-pointer"
                      >
                        {submitting ? 'Submitting...' : 'Submit application'}
                      </button>
                    </form>
                  ) : null}
                </article>
              );
            })
          )
        ) : tab === 'talent' ? (
          !user ? (
            <div className="p-5 border border-line bg-canvas/40 text-center space-y-2.5">
              <div className="text-xs font-semibold text-ink">Opt-in talent discovery</div>
              <p className="text-[11px] text-ink-secondary leading-relaxed">
                Draftwork only shares developer profiles with explicit discoverability consent. Sign in to browse opted-in candidates, view verified portfolios, or manage your own visibility.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={requireAuth}
                  className="h-8 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer"
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => openRoute('/talent')}
                  className="h-8 px-3.5 border border-line hover:border-accent text-xs font-medium text-ink cursor-pointer"
                >
                  Open Talent Hub
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Discoverability consent bar */}
              <div className="border border-line bg-canvas/40 p-3 space-y-2">
                <div className="text-[11px] font-semibold text-ink">Your discoverability consent</div>
                <label className="flex items-start gap-2 text-[11px] text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={discoverable}
                    onChange={(e) => setDiscoverable(e.target.checked)}
                    className="mt-0.5 accent-accent-solid cursor-pointer"
                  />
                  <span>Allow signed-in teams and organizations to discover my public profile and portfolio</span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={desiredRolesRaw}
                    onChange={(e) => setDesiredRolesRaw(e.target.value)}
                    placeholder="Desired roles (comma-separated)"
                    className={inputCls}
                  />
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSaveConsent}
                    className="px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink shrink-0 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              {filteredTalent.length === 0 ? (
                <div className="p-5 border border-line bg-canvas/40 text-center space-y-2">
                  <div className="text-xs font-medium text-ink">No matching opted-in talent</div>
                  <p className="text-[11px] text-ink-secondary">
                    Developers appear here only after opting into talent discovery above or inside Settings.
                  </p>
                  <button
                    type="button"
                    onClick={() => openRoute('/talent')}
                    className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                  >
                    Open Talent Hub
                  </button>
                </div>
              ) : (
                filteredTalent.map((dev) => {
                  const profileRoute = buildProfileRoute(dev.username);
                  const portfolioRoute = buildPortfolioRoute(dev.username);
                  return (
                    <article key={dev.username} className="border border-line bg-canvas/40 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink truncate">
                            {dev.displayName}
                          </div>
                          <div className="font-mono text-[10px] text-ink-muted">
                            @{dev.username}
                            {dev.availability ? ` · ${dev.availability}` : ''}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-ink-muted tabular-nums shrink-0">
                          {dev.verifiedContributions} verified
                        </span>
                      </div>
                      {dev.skills.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {dev.skills.map((sk) => (
                            <span
                              key={sk}
                              className="px-1.5 py-0.5 text-[10px] border border-line bg-surface text-ink-secondary"
                            >
                              {sk}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {dev.desiredRoles.length > 0 ? (
                        <div className="text-[10.5px] text-ink-muted">
                          Seeking: {dev.desiredRoles.join(', ')}
                        </div>
                      ) : null}
                      <p className="text-[10.5px] text-ink-secondary">{dev.matchExplanation}</p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {profileRoute ? (
                          <button
                            type="button"
                            onClick={() => openRoute(profileRoute)}
                            className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Profile</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        ) : null}
                        {portfolioRoute ? (
                          <button
                            type="button"
                            onClick={() => openRoute(portfolioRoute)}
                            className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Portfolio</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )
        ) : tab === 'organizations' ? (
          filteredOrgs.length === 0 ? (
            <div className="p-5 border border-line bg-canvas/40 text-center space-y-2">
              <div className="text-xs font-medium text-ink">No matching organizations</div>
              <p className="text-[11px] text-ink-secondary">
                Research groups, open-source collectives, student orgs, and engineering teams registered in Draftwork appear here.
              </p>
              <button
                type="button"
                onClick={() => openRoute('/organizations')}
                className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
              >
                Open Organizations page
              </button>
            </div>
          ) : (
            filteredOrgs.map((org) => {
              const expanded = expandedOrgSlug === org.slug;
              const detail = orgDetails[org.slug];
              const orgRoute = buildOrganizationRoute(org.slug);
              return (
                <article key={org.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink truncate">{org.name}</div>
                      <div className="font-mono text-[10px] text-ink-muted">
                        {ORG_TYPE_LABELS[org.orgType]} · {org.visibility}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-ink-muted tabular-nums shrink-0">
                      {org.memberCount ?? 0} {(org.memberCount ?? 0) === 1 ? 'member' : 'members'}
                    </span>
                  </div>
                  {org.description ? (
                    <p className="text-[11px] text-ink-secondary line-clamp-2">{org.description}</p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {orgRoute ? (
                      <button
                        type="button"
                        onClick={() => openRoute(orgRoute)}
                        className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open organization</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleToggleOrgDetail(org.slug)}
                      className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{expanded ? 'Hide details' : 'Details'}</span>
                      {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  </div>
                  {expanded ? (
                    <div className="pt-2 border-t border-line space-y-1.5 text-[11px]">
                      {!detail ? (
                        <div className="text-ink-muted">Loading details...</div>
                      ) : (
                        <>
                          {detail.analytics ? (
                            <div className="font-mono text-[10px] text-ink-muted">
                              {detail.analytics.projectCount} projects · {detail.analytics.teamCount} teams ·{' '}
                              {detail.analytics.publishedOpportunities} open roles
                            </div>
                          ) : null}
                          {detail.projects && detail.projects.length > 0 ? (
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                                Linked projects
                              </div>
                              {detail.projects.map((p) => {
                                const pr = buildProjectWorkspaceRoute(p.slug);
                                return (
                                  <button
                                    key={p.slug}
                                    type="button"
                                    onClick={() => pr && openRoute(pr)}
                                    className="w-full text-left px-2 py-1 border border-line bg-surface hover:border-accent flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <span className="font-medium text-ink truncate">{p.name}</span>
                                    <span className="font-mono text-[10px] text-ink-muted shrink-0">
                                      {p.maturity}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })
          )
        ) : tab === 'post' ? (
          !user ? (
            <div className="p-5 border border-line bg-canvas/40 text-center space-y-2.5">
              <div className="text-xs font-semibold text-ink">Sign in to post an opportunity</div>
              <p className="text-[11px] text-ink-secondary leading-relaxed">
                Signed-in users can publish independent opportunities. Linking a project requires owner/maintainer access, and linking an organization requires owner/admin permission.
              </p>
              <button
                type="button"
                onClick={requireAuth}
                className="h-8 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handlePublishOpportunity} className="space-y-2.5">
              <p className="text-[11px] text-ink-secondary">
                Posts directly to Draftwork&apos;s Opportunities API. Project-linked roles require owner/maintainer access; org-linked roles require owner/admin access.
              </p>
              <input
                type="text"
                required
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                placeholder="Opportunity title (min 3 characters)"
                className={inputCls}
              />
              <input
                type="text"
                required
                value={postRoleTitle}
                onChange={(e) => setPostRoleTitle(e.target.value)}
                placeholder="Role title (e.g. Systems Maintainer)"
                className={inputCls}
              />
              <select
                aria-label="Compensation type"
                value={postCompType}
                onChange={(e) => setPostCompType(e.target.value as CompensationType)}
                className={inputCls}
              >
                {Object.entries(COMPENSATION_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={postCompSummary}
                onChange={(e) => setPostCompSummary(e.target.value)}
                placeholder="Transparent compensation note (e.g. $4,000 stipend / unpaid OSS)"
                className={inputCls}
              />
              <input
                type="text"
                value={postProjectSlug}
                onChange={(e) => setPostProjectSlug(e.target.value)}
                placeholder="Optional project slug you maintain"
                className={inputCls}
              />
              {organizations.length > 0 ? (
                <select
                  aria-label="Optional linked organization"
                  value={postOrgId}
                  onChange={(e) => setPostOrgId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">No linked organization</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} ({ORG_TYPE_LABELS[org.orgType]})
                    </option>
                  ))}
                </select>
              ) : null}
              <input
                type="text"
                value={postSkillsRaw}
                onChange={(e) => setPostSkillsRaw(e.target.value)}
                placeholder="Required skills (comma-separated, max 12)"
                className={inputCls}
              />
              <textarea
                required
                rows={4}
                value={postDescription}
                onChange={(e) => setPostDescription(e.target.value)}
                placeholder="Responsibilities, expectations, and scope (min 15 characters)..."
                className={inputCls}
              />
              <div className="flex items-center gap-2">
                <select
                  aria-label="Initial listing status"
                  value={postStatus}
                  onChange={(e) => setPostStatus(e.target.value as 'published' | 'draft')}
                  className="border border-line bg-canvas px-2 py-1.5 text-xs text-ink focus:border-accent-solid focus:outline-none"
                >
                  <option value="published">Publish now</option>
                  <option value="draft">Save draft</option>
                </select>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 h-8 px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer"
                >
                  {submitting ? 'Saving...' : postStatus === 'draft' ? 'Save draft' : 'Publish opportunity'}
                </button>
              </div>
            </form>
          )
        ) : !user ? (
          <div className="p-5 border border-line bg-canvas/40 text-center space-y-2.5">
            <div className="text-xs font-semibold text-ink">Sign in to manage applications</div>
            <p className="text-[11px] text-ink-secondary">
              Track your submitted applications, withdraw pending ones, or review applicants on opportunities you own or manage.
            </p>
            <button
              type="button"
              onClick={requireAuth}
              className="h-8 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer"
            >
              Sign in
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <section className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                My applications ({myApps.length})
              </div>
              {myApps.length === 0 ? (
                <div className="p-3 border border-line bg-canvas/40 text-[11px] text-ink-muted">
                  You have not applied to any opportunities yet.
                </div>
              ) : (
                myApps.map((app) => {
                  const pr = buildProjectWorkspaceRoute(app.projectSlug);
                  return (
                    <div key={app.id} className="border border-line bg-canvas/40 p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink truncate">
                            {app.opportunityTitle}
                          </div>
                          <div className="font-mono text-[10px] text-ink-muted capitalize">
                            {app.roleTitle} · {app.status}
                          </div>
                        </div>
                        {app.status === 'submitted' || app.status === 'shortlisted' ? (
                          <button
                            type="button"
                            onClick={() => void handleWithdrawApp(app.opportunityId, app.id)}
                            className="px-2 py-0.5 border border-line hover:border-danger text-[10px] text-ink-secondary hover:text-danger cursor-pointer shrink-0"
                          >
                            Withdraw
                          </button>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-ink-secondary">{app.coverNote}</p>
                      {app.reviewerFeedback ? (
                        <p className="text-[10.5px] text-ink bg-surface border border-line px-2 py-1">
                          Feedback: {app.reviewerFeedback}
                        </p>
                      ) : null}
                      {pr ? (
                        <button
                          type="button"
                          onClick={() => openRoute(pr)}
                          className="text-[10.5px] text-accent hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <span>Linked project</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </section>

            <section className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Manage my postings ({managedOpps.length})
              </div>
              {managedOpps.length === 0 ? (
                <div className="p-3 border border-line bg-canvas/40 text-[11px] text-ink-muted">
                  You have not posted any opportunities yet.
                </div>
              ) : (
                managedOpps.map((opp) => (
                  <div key={opp.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">{opp.title}</div>
                        <div className="font-mono text-[10px] text-ink-muted">
                          {opp.status} · {opp.applicantCount}{' '}
                          {opp.applicantCount === 1 ? 'applicant' : 'applicants'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {opp.status !== 'published' && opp.status !== 'closed' ? (
                          <button
                            type="button"
                            onClick={() => void handleOppStatus(opp.id, 'published')}
                            className="px-1.5 py-0.5 border border-line hover:border-accent text-[10px] cursor-pointer"
                          >
                            Publish
                          </button>
                        ) : null}
                        {opp.status === 'published' ? (
                          <button
                            type="button"
                            onClick={() => void handleOppStatus(opp.id, 'paused')}
                            className="px-1.5 py-0.5 border border-line hover:border-accent text-[10px] cursor-pointer"
                          >
                            Pause
                          </button>
                        ) : null}
                        {opp.status !== 'closed' ? (
                          <button
                            type="button"
                            onClick={() => void handleOppStatus(opp.id, 'closed')}
                            className="px-1.5 py-0.5 border border-line hover:border-danger text-[10px] cursor-pointer"
                          >
                            Close
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {opp.applications.length === 0 ? (
                      <div className="text-[10.5px] text-ink-muted">No applications received yet.</div>
                    ) : (
                      <div className="space-y-1.5 pt-1 border-t border-line">
                        {opp.applications.map((app) => {
                          const pf = buildPortfolioRoute(app.applicantUsername);
                          return (
                            <div key={app.id} className="p-2 border border-line bg-surface space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-medium text-ink">
                                  {app.applicantDisplayName}{' '}
                                  <span className="font-mono text-[10px] text-ink-muted">
                                    (@{app.applicantUsername}) · {app.status}
                                  </span>
                                </span>
                                {pf ? (
                                  <button
                                    type="button"
                                    onClick={() => openRoute(pf)}
                                    className="text-[10px] text-accent hover:underline cursor-pointer shrink-0"
                                  >
                                    Portfolio
                                  </button>
                                ) : null}
                              </div>
                              <p className="text-[10.5px] text-ink-secondary">{app.coverNote}</p>
                              <div className="flex gap-1 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => void handleReviewApp(opp.id, app.id, 'shortlisted')}
                                  className="px-2 py-0.5 border border-line hover:border-accent text-[10px] cursor-pointer"
                                >
                                  Shortlist
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleReviewApp(opp.id, app.id, 'accepted')}
                                  className="px-2 py-0.5 bg-accent-solid text-white text-[10px] cursor-pointer"
                                >
                                  Accept
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleReviewApp(opp.id, app.id, 'rejected')}
                                  className="px-2 py-0.5 border border-line hover:border-danger text-[10px] cursor-pointer"
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>
        )}
      </div>

      {/* Footer direct links to full Work interfaces */}
      <div className="px-4 py-2.5 border-t border-line bg-canvas/50 flex items-center justify-between gap-2 text-[10.5px] shrink-0">
        <button
          type="button"
          onClick={() => openRoute('/opportunities')}
          className="text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
        >
          <span>Opportunities</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => openRoute('/talent')}
          className="text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
        >
          <span>Talent Hub</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => openRoute('/organizations')}
          className="text-ink-secondary hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
        >
          <span>Organizations</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
      </div>
      </aside>
    </>
  );
}
