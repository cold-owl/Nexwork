import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Briefcase,
  Check,
  Coffee,
  FolderKanban,
  Search,
  Shield,
  Trees,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useWorld } from '../../app/WorldContext';
import { apiRequest } from '../../services/api';
import { COLLABORATION_TYPE_LABELS, hasGuildPermission } from '../../lib/ecosystemPlatform';
import type { ProjectSummary } from '../../types/domain';
import {
  NOCTURNE_ENTER_CAFETERIA_EVENT,
  NOCTURNE_ENTER_PARK_EVENT,
  NOCTURNE_OPEN_HIRING_HALL_EVENT,
} from '../../lib/nocturneEvents';
import {
  SQUAD_STATION_SPACES,
  buildGuildDetailRoute,
  buildGuildInvitePayload,
  buildProjectJoinPayload,
  buildProjectWorkspaceRoute,
  buildRoleApplyPayload,
  extractUniqueSkills,
  filterRecruitingProjects,
  filterSquadGuilds,
  filterSquadRoles,
  type SquadGuildDetailResponse,
  type SquadGuildRecord,
  type SquadIncomingApplication,
  type SquadMyApplication,
  type SquadRoleRecord,
  type SquadStationTab,
} from '../../lib/squadStation';

interface SquadStationPanelProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SquadStationTab;
  initialNotice?: string | null;
}

const inputCls =
  'w-full border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none';

export default function SquadStationPanel({
  open,
  onClose,
  initialTab,
  initialNotice,
}: SquadStationPanelProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { beginInAppNavigation, travelToPhysicalDestination } = useWorld();

  const [tab, setTab] = useState<SquadStationTab>(initialTab ?? 'roles');
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [roles, setRoles] = useState<SquadRoleRecord[]>([]);
  const [guilds, setGuilds] = useState<SquadGuildRecord[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [myApps, setMyApps] = useState<SquadMyApplication[]>([]);
  const [incomingApps, setIncomingApps] = useState<SquadIncomingApplication[]>([]);

  const [query, setQuery] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [onlyOpenGuilds, setOnlyOpenGuilds] = useState(false);
  const [onlyAcceptingProjects, setOnlyAcceptingProjects] = useState(true);

  // Role application state (real POST /api/collaboration/roles/:roleId/apply)
  const [applyRoleId, setApplyRoleId] = useState<string | null>(null);
  const [coverNote, setCoverNote] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Project join state (real POST /api/projects/:slug/join)
  const [joinProjectSlug, setJoinProjectSlug] = useState<string | null>(null);
  const [joinNote, setJoinNote] = useState('');
  const [joinSkills, setJoinSkills] = useState('');

  // Guild detail & squad/invite state (real GET /api/guilds/:slug + POST join/invite)
  const [expandedGuildSlug, setExpandedGuildSlug] = useState<string | null>(null);
  const [guildDetails, setGuildDetails] = useState<Record<string, SquadGuildDetailResponse>>({});
  const [inviteUsername, setInviteUsername] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [inviteGuildSlug, setInviteGuildSlug] = useState('');

  useEffect(() => {
    if (!open) return;
    if (initialTab) setTab(initialTab);
    if (initialNotice) setNotice(initialNotice);
  }, [open, initialTab, initialNotice]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'roles') {
        const res = await apiRequest<{ roles: SquadRoleRecord[] }>('/api/collaboration/roles');
        setRoles(res.roles ?? []);
      } else if (tab === 'guilds') {
        const res = await apiRequest<{ guilds: SquadGuildRecord[] }>('/api/guilds');
        const list = res.guilds ?? [];
        setGuilds(list);
        if (user && !inviteGuildSlug) {
          const owned = list.find((g) => g.ownerUserId === user.id);
          if (owned) setInviteGuildSlug(owned.slug);
        }
      } else if (tab === 'projects') {
        const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
        setProjects(res.projects ?? []);
      } else if (tab === 'manage' && user) {
        const [mineRes, incRes, guildsRes] = await Promise.all([
          apiRequest<{ applications: SquadMyApplication[] }>('/api/collaboration/applications/mine'),
          apiRequest<{ applications: SquadIncomingApplication[] }>('/api/collaboration/applications/incoming'),
          apiRequest<{ guilds: SquadGuildRecord[] }>('/api/guilds?mine=1'),
        ]);
        setMyApps(mineRes.applications ?? []);
        setIncomingApps(incRes.applications ?? []);
        const mineGuilds = guildsRes.guilds ?? [];
        setGuilds(mineGuilds);
        if (!inviteGuildSlug && mineGuilds.length > 0) {
          setInviteGuildSlug(mineGuilds[0].slug);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Squad Station data.');
    } finally {
      setLoading(false);
    }
  }, [inviteGuildSlug, tab, user]);

  useEffect(() => {
    if (!open) return;
    void loadData();
  }, [loadData, open]);

  const loadGuildDetail = async (slug: string) => {
    if (expandedGuildSlug === slug) {
      setExpandedGuildSlug(null);
      return;
    }
    setExpandedGuildSlug(slug);
    if (guildDetails[slug]) return;
    try {
      const detail = await apiRequest<SquadGuildDetailResponse>(
        `/api/guilds/${encodeURIComponent(slug)}`,
      );
      setGuildDetails((prev) => ({ ...prev, [slug]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load guild details.');
    }
  };

  const openRoute = (route: string) => {
    beginInAppNavigation(route);
    navigate(route);
    onClose();
  };

  const openProjectWorkspace = (slug: string) => {
    const route = buildProjectWorkspaceRoute(slug);
    if (!route) return;
    openRoute(route);
  };

  const requireAuth = () => {
    onClose();
    navigate('/login');
  };

  const handleApplyRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return requireAuth();
    if (!applyRoleId) return;
    const payload = buildRoleApplyPayload({ coverNote, githubUrl, portfolioUrl });
    if (!payload) {
      setError('Add a short cover note before applying.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/collaboration/roles/${encodeURIComponent(applyRoleId)}/apply`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setApplyRoleId(null);
      setCoverNote('');
      setGithubUrl('');
      setPortfolioUrl('');
      setNotice('Application submitted to the project team.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return requireAuth();
    if (!joinProjectSlug) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ status: string }>(
        `/api/projects/${encodeURIComponent(joinProjectSlug)}/join`,
        {
          method: 'POST',
          body: JSON.stringify(buildProjectJoinPayload(joinNote, joinSkills)),
        },
      );
      setJoinProjectSlug(null);
      setJoinNote('');
      setJoinSkills('');
      setNotice(
        res.status === 'active'
          ? 'You are already an active team member.'
          : 'Join request sent to project maintainers.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send join request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinGuild = async (slug: string) => {
    if (!user) return requireAuth();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(slug)}/join`, {
        method: 'POST',
        body: JSON.stringify({ message: 'Joining from Squad Station.' }),
      });
      const detail = await apiRequest<SquadGuildDetailResponse>(
        `/api/guilds/${encodeURIComponent(slug)}`,
      );
      setGuildDetails((prev) => ({ ...prev, [slug]: detail }));
      setNotice('Guild join request submitted.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join guild.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSquad = async (guildSlug: string, squadId: string) => {
    if (!user) return requireAuth();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(
        `/api/guilds/${encodeURIComponent(guildSlug)}/squads/${encodeURIComponent(squadId)}/join`,
        { method: 'POST' },
      );
      const detail = await apiRequest<SquadGuildDetailResponse>(
        `/api/guilds/${encodeURIComponent(guildSlug)}`,
      );
      setGuildDetails((prev) => ({ ...prev, [guildSlug]: detail }));
      setNotice('Joined squad.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join squad.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInviteCollaborator = async (e: FormEvent, slug: string) => {
    e.preventDefault();
    if (!user) return requireAuth();
    const payload = buildGuildInvitePayload(inviteUsername, inviteRole);
    if (!payload) {
      setError('Enter a valid Draftwork username to invite.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/guilds/${encodeURIComponent(slug)}/invitations`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setInviteUsername('');
      setNotice(`Invitation sent to @${payload.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewApplication = async (appId: string, status: 'accepted' | 'rejected') => {
    if (!user) return requireAuth();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/collaboration/applications/${encodeURIComponent(appId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(
        status === 'accepted'
          ? 'Applicant accepted and added to the real project team.'
          : 'Application declined.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVisitSpace = (roomId: string) => {
    const space = SQUAD_STATION_SPACES.find((s) => s.roomId === roomId);
    if (!space) return;
    travelToPhysicalDestination({
      districtId: space.districtId,
      buildingId: `bldg-${space.districtId}`,
      roomId: space.roomId,
      route: space.route,
      mode: 'room',
    });
    onClose();
  };

  const topSkills = useMemo(() => extractUniqueSkills(roles, 8), [roles]);
  const filteredRoles = useMemo(
    () => filterSquadRoles(roles, { query, skill: skillFilter }),
    [query, roles, skillFilter],
  );
  const filteredGuilds = useMemo(
    () => filterSquadGuilds(guilds, { query, onlyOpen: onlyOpenGuilds }),
    [guilds, onlyOpenGuilds, query],
  );
  const filteredProjects = useMemo(
    () => filterRecruitingProjects(projects, { query, onlyAccepting: onlyAcceptingProjects }),
    [onlyAcceptingProjects, projects, query],
  );

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="complementary"
        aria-label="Squad Station — find teams and collaborators"
        data-testid="squad-station-panel"
        className="fixed top-[44px] right-0 bottom-0 z-50 w-full max-w-[460px] bg-surface border-l border-line shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-4 h-4 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-ink truncate">Squad Station</div>
              <div className="font-mono text-[10px] text-ink-muted truncate">
                Project District &amp; Commons · Real Draftwork teams
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            aria-label="Close Squad Station"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Physical spaces quick-travel strip */}
        <div className="px-4 py-2 border-b border-line bg-canvas/40 flex flex-wrap items-center gap-1.5 shrink-0">
          {SQUAD_STATION_SPACES.slice(0, 3).map((sp) => (
            <button
              key={sp.roomId}
              type="button"
              onClick={() => handleVisitSpace(sp.roomId)}
              className="h-6 px-2 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
            >
              {sp.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_OPEN_HIRING_HALL_EVENT, { detail: { tab: 'opportunities' } }));
              onClose();
            }}
            className="h-6 px-2 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Briefcase className="w-3 h-3 text-accent" />
            <span>Hiring Hall</span>
          </button>
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_CAFETERIA_EVENT));
              onClose();
            }}
            className="h-6 px-2 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Coffee className="w-3 h-3 text-amber-500" />
            <span>Cafeteria</span>
          </button>
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_PARK_EVENT));
              onClose();
            }}
            className="h-6 px-2 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <Trees className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            <span>Park</span>
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 border-b border-line flex items-center gap-4 shrink-0" role="tablist">
          {(
            [
              { id: 'roles', label: 'Open Roles', icon: Briefcase },
              { id: 'guilds', label: 'Guilds & Squads', icon: Users },
              { id: 'projects', label: 'Projects', icon: FolderKanban },
              { id: 'manage', label: 'Applications', icon: UserPlus },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                  setNotice(null);
                }}
                className={`relative py-2.5 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  tab === t.id ? 'text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{t.label}</span>
                {tab === t.id ? (
                  <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Search / Filter bar for discovery tabs */}
        {tab !== 'manage' ? (
          <div className="px-4 py-2.5 border-b border-line space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  tab === 'roles'
                    ? 'Search roles, projects, or skills...'
                    : tab === 'guilds'
                      ? 'Search guilds, skills, or specializations...'
                      : 'Search projects, stacks, or needed roles...'
                }
                className="w-full pl-8 pr-2.5 py-1.5 border border-line bg-canvas text-xs text-ink placeholder:text-ink-muted focus:border-accent-solid focus:outline-none"
              />
            </div>
            {tab === 'roles' && topSkills.length > 0 ? (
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
            {tab === 'guilds' ? (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyOpenGuilds}
                  onChange={(e) => setOnlyOpenGuilds(e.target.checked)}
                  className="accent-accent-solid cursor-pointer"
                />
                <span>Open for recruitment only</span>
              </label>
            ) : null}
            {tab === 'projects' ? (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyAcceptingProjects}
                  onChange={(e) => setOnlyAcceptingProjects(e.target.checked)}
                  className="accent-accent-solid cursor-pointer"
                />
                <span>Accepting contributors only</span>
              </label>
            ) : null}
          </div>
        ) : null}

        {/* Status feedback banners */}
        {notice ? (
          <div className="mx-4 mt-2.5 px-3 py-2 border border-emerald-600/40 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {notice}
            </span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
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
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : null}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {loading ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-20 border border-line bg-canvas/50 animate-pulse" />
              ))}
            </div>
          ) : tab === 'roles' ? (
            filteredRoles.length === 0 ? (
              <div className="p-5 border border-line bg-canvas/40 space-y-2 text-center">
                <div className="text-xs font-medium text-ink">No matching open roles yet</div>
                <p className="text-[11px] text-ink-secondary">
                  Publish a collaboration role on an existing project or browse active projects seeking contributors.
                </p>
                <div className="pt-1 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openRoute('/collaboration')}
                    className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                  >
                    Open Collaboration page
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('projects')}
                    className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
                  >
                    Browse projects
                  </button>
                </div>
              </div>
            ) : (
              filteredRoles.map((role) => {
                const seatsLeft = Math.max(0, role.openingsCount - role.filledCount);
                const applying = applyRoleId === role.id;
                const joining = joinProjectSlug === role.projectSlug;
                return (
                  <div key={role.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink">{role.title}</div>
                        <div className="text-[11px] text-ink-secondary">
                          {role.projectName} · @{role.creatorUsername}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-ink-muted shrink-0">
                        {seatsLeft} open
                      </span>
                    </div>
                    <div className="text-[10.5px] text-ink-muted">
                      {COLLABORATION_TYPE_LABELS[role.collaborationType as keyof typeof COLLABORATION_TYPE_LABELS] ?? role.collaborationType.replace(/_/g, ' ')}
                      {' · '}
                      {role.experienceLevel}
                      {role.expectedDuration ? ` · ${role.expectedDuration}` : ''}
                    </div>
                    {role.requiredSkills.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {role.requiredSkills.map((s) => (
                          <span key={s} className="px-1.5 py-0.5 text-[10px] border border-line bg-surface text-ink-secondary">
                            {s}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openProjectWorkspace(role.projectSlug)}
                        className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open workspace</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!user) return requireAuth();
                          setJoinProjectSlug(null);
                          setApplyRoleId(applying ? null : role.id);
                        }}
                        className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium cursor-pointer"
                      >
                        Apply for role
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!user) return requireAuth();
                          setApplyRoleId(null);
                          setJoinProjectSlug(joining ? null : role.projectSlug);
                        }}
                        className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        Join team
                      </button>
                    </div>
                    {applying ? (
                      <form onSubmit={handleApplyRole} className="pt-2 border-t border-line space-y-2">
                        <textarea
                          rows={2}
                          value={coverNote}
                          onChange={(e) => setCoverNote(e.target.value)}
                          placeholder="Share how you'd like to contribute..."
                          className={inputCls}
                          required
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="url"
                            value={githubUrl}
                            onChange={(e) => setGithubUrl(e.target.value)}
                            placeholder="GitHub URL (optional)"
                            className={inputCls}
                          />
                          <input
                            type="url"
                            value={portfolioUrl}
                            onChange={(e) => setPortfolioUrl(e.target.value)}
                            placeholder="Portfolio URL (optional)"
                            className={inputCls}
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="h-7 px-3 bg-accent-solid text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                        >
                          Submit application
                        </button>
                      </form>
                    ) : null}
                    {joining ? (
                      <form onSubmit={handleJoinProject} className="pt-2 border-t border-line space-y-2">
                        <input
                          type="text"
                          value={joinNote}
                          onChange={(e) => setJoinNote(e.target.value)}
                          placeholder="Short intro message to maintainers"
                          className={inputCls}
                        />
                        <input
                          type="text"
                          value={joinSkills}
                          onChange={(e) => setJoinSkills(e.target.value)}
                          placeholder="Relevant skills (comma-separated)"
                          className={inputCls}
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="h-7 px-3 bg-accent-solid text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                        >
                          Send join request
                        </button>
                      </form>
                    ) : null}
                  </div>
                );
              })
            )
          ) : tab === 'guilds' ? (
            filteredGuilds.length === 0 ? (
              <div className="p-5 border border-line bg-canvas/40 space-y-2 text-center">
                <div className="text-xs font-medium text-ink">No matching guilds found</div>
                <p className="text-[11px] text-ink-secondary">
                  Create or browse persistent developer guilds and specialized squads on the Guilds page.
                </p>
                <button
                  type="button"
                  onClick={() => openRoute('/guilds')}
                  className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                >
                  Open Guilds page
                </button>
              </div>
            ) : (
              filteredGuilds.map((g) => {
                const detail = guildDetails[g.slug];
                const isExpanded = expandedGuildSlug === g.slug;
                const activeRole =
                  detail?.viewerMembership?.status === 'active'
                    ? detail.viewerMembership.role
                    : null;
                const canInvite = hasGuildPermission(activeRole, 'invite');
                const guildRoute = buildGuildDetailRoute(g.slug);
                return (
                  <div key={g.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink">{g.name}</div>
                        <div className="text-[10.5px] text-ink-muted">
                          {g.memberCount} members · {g.squadCount} squads · {g.recruitmentStatus}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadGuildDetail(g.slug)}
                        className="h-6 px-2 border border-line hover:border-accent text-[10.5px] text-ink-secondary hover:text-ink cursor-pointer shrink-0"
                      >
                        {isExpanded ? 'Hide' : 'Squads'}
                      </button>
                    </div>
                    <p className="text-[11px] text-ink-secondary line-clamp-2">{g.description}</p>
                    {g.skills.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {g.skills.slice(0, 6).map((s) => (
                          <span key={s} className="px-1.5 py-0.5 text-[10px] border border-line bg-surface text-ink-secondary">
                            {s}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleJoinGuild(g.slug)}
                        disabled={submitting}
                        className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium disabled:opacity-50 cursor-pointer"
                      >
                        Join guild
                      </button>
                      {guildRoute ? (
                        <button
                          type="button"
                          onClick={() => openRoute(guildRoute)}
                          className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Open guild</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      ) : null}
                    </div>
                    {isExpanded && detail ? (
                      <div className="pt-2 border-t border-line space-y-2">
                        <div className="text-[10.5px] font-medium text-ink">Squads</div>
                        {detail.squads.length === 0 ? (
                          <div className="text-[10.5px] text-ink-muted">No squads created in this guild yet.</div>
                        ) : (
                          detail.squads.map((sq) => (
                            <div key={sq.id} className="flex items-center justify-between gap-2 p-2 border border-line bg-surface">
                              <div className="min-w-0">
                                <div className="text-[11px] font-medium text-ink truncate">{sq.name}</div>
                                <div className="text-[10px] text-ink-muted truncate">
                                  {sq.specialization || 'General'} · {sq.memberCount} members
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleJoinSquad(g.slug, sq.id)}
                                disabled={submitting}
                                className="h-6 px-2 border border-line hover:border-accent text-[10px] font-medium text-ink cursor-pointer shrink-0"
                              >
                                Join squad
                              </button>
                            </div>
                          ))
                        )}
                        {canInvite ? (
                          <form onSubmit={(e) => void handleInviteCollaborator(e, g.slug)} className="pt-1.5 flex gap-1.5">
                            <input
                              type="text"
                              value={inviteUsername}
                              onChange={(e) => setInviteUsername(e.target.value)}
                              placeholder="Invite @username"
                              className={inputCls}
                            />
                            <select
                              value={inviteRole}
                              onChange={(e) => setInviteRole(e.target.value)}
                              className="border border-line bg-canvas px-1.5 text-[11px] text-ink"
                            >
                              <option value="member">member</option>
                              <option value="scout">scout</option>
                              <option value="officer">officer</option>
                            </select>
                            <button
                              type="submit"
                              disabled={submitting}
                              className="px-2.5 bg-accent-solid text-white text-[10.5px] font-medium cursor-pointer shrink-0"
                            >
                              Invite
                            </button>
                          </form>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )
          ) : tab === 'projects' ? (
            filteredProjects.length === 0 ? (
              <div className="p-5 border border-line bg-canvas/40 text-center space-y-2">
                <div className="text-xs font-medium text-ink">No matching projects</div>
                <button
                  type="button"
                  onClick={() => openRoute('/discover')}
                  className="h-7 px-3 border border-line hover:border-accent text-[11px] font-medium text-ink cursor-pointer"
                >
                  Open Project Discovery
                </button>
              </div>
            ) : (
              filteredProjects.map((p) => {
                const joining = joinProjectSlug === p.slug;
                return (
                  <div key={p.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">{p.name}</div>
                        <div className="text-[10.5px] text-ink-muted">
                          @{p.ownerUsername} · {p.contributorCount} {p.contributorCount === 1 ? 'member' : 'members'} · {p.openTaskCount} open {p.openTaskCount === 1 ? 'task' : 'tasks'}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-ink-muted shrink-0">
                        {p.maturityLevel}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-secondary line-clamp-2">{p.shortDescription}</p>
                    {p.requiredRoles.length > 0 || p.technologies.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {p.requiredRoles.slice(0, 3).map((r) => (
                          <span key={`role-${r}`} className="px-1.5 py-0.5 text-[10px] border border-amber-500/40 bg-amber-500/10 text-ink">
                            {r}
                          </span>
                        ))}
                        {p.technologies.slice(0, 4).map((t) => (
                          <span key={`tech-${t}`} className="px-1.5 py-0.5 text-[10px] border border-line bg-surface text-ink-secondary">
                            {t}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openProjectWorkspace(p.slug)}
                        className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open workspace</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      {p.acceptingContributors ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) return requireAuth();
                            setJoinProjectSlug(joining ? null : p.slug);
                          }}
                          className="h-7 px-2.5 border border-line hover:border-accent text-[10.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
                        >
                          Join team
                        </button>
                      ) : null}
                    </div>
                    {joining ? (
                      <form onSubmit={handleJoinProject} className="pt-2 border-t border-line space-y-2">
                        <input
                          type="text"
                          value={joinNote}
                          onChange={(e) => setJoinNote(e.target.value)}
                          placeholder="Short intro message to project owner"
                          className={inputCls}
                        />
                        <input
                          type="text"
                          value={joinSkills}
                          onChange={(e) => setJoinSkills(e.target.value)}
                          placeholder="Skills (comma-separated)"
                          className={inputCls}
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="h-7 px-3 bg-accent-solid text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                        >
                          Send join request
                        </button>
                      </form>
                    ) : null}
                  </div>
                );
              })
            )
          ) : !user ? (
            <div className="p-5 border border-line bg-canvas/40 space-y-3 text-center">
              <div className="text-xs font-semibold text-ink">Sign in to manage applications &amp; invites</div>
              <p className="text-[11px] text-ink-secondary">
                Accept applicants into your real project teams, track your role applications, and invite collaborators to your guilds.
              </p>
              <button
                type="button"
                onClick={requireAuth}
                className="h-8 px-4 bg-accent-solid text-white text-xs font-medium cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Quick Guild Collaborator Invite */}
              {guilds.length > 0 ? (
                <form
                  onSubmit={(e) => void handleInviteCollaborator(e, inviteGuildSlug || guilds[0].slug)}
                  className="border border-line bg-canvas/40 p-3 space-y-2"
                >
                  <div className="text-xs font-semibold text-ink">Invite collaborator to a guild</div>
                  <select
                    value={inviteGuildSlug || guilds[0].slug}
                    onChange={(e) => setInviteGuildSlug(e.target.value)}
                    className={inputCls}
                  >
                    {guilds.map((g) => (
                      <option key={g.id} value={g.slug}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={inviteUsername}
                      onChange={(e) => setInviteUsername(e.target.value)}
                      placeholder="@username"
                      className={inputCls}
                    />
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value)}
                      className="border border-line bg-canvas px-1.5 text-[11px] text-ink"
                    >
                      <option value="member">member</option>
                      <option value="scout">scout</option>
                      <option value="officer">officer</option>
                    </select>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-3 bg-accent-solid text-white text-[11px] font-medium cursor-pointer shrink-0"
                    >
                      Invite
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Incoming applications for project owners */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-ink uppercase tracking-wide">
                  Incoming applications ({incomingApps.length})
                </div>
                {incomingApps.length === 0 ? (
                  <div className="p-3 border border-line bg-canvas/40 text-[11px] text-ink-muted">
                    No incoming applications for your projects yet.
                  </div>
                ) : (
                  incomingApps.map((app) => (
                    <div key={app.id} className="border border-line bg-canvas/40 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-medium text-ink">
                            {app.applicantDisplayName} (@{app.applicantUsername})
                          </div>
                          <div className="text-[10.5px] text-ink-muted">
                            {app.roleTitle} · {app.projectName}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-ink-muted">{app.status}</span>
                      </div>
                      {app.coverNote ? (
                        <p className="text-[11px] text-ink-secondary">{app.coverNote}</p>
                      ) : null}
                      <div className="flex items-center gap-1.5">
                        {app.status === 'pending' || app.status === 'shortlisted' ? (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleReviewApplication(app.id, 'accepted')}
                              className="h-7 px-2.5 bg-accent-solid text-white text-[10.5px] font-medium cursor-pointer"
                            >
                              Accept to team
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleReviewApplication(app.id, 'rejected')}
                              className="h-7 px-2.5 border border-line text-[10.5px] text-ink-secondary hover:text-ink cursor-pointer"
                            >
                              Decline
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => openProjectWorkspace(app.projectSlug)}
                          className="h-7 px-2.5 border border-line text-[10.5px] text-ink-secondary hover:text-ink cursor-pointer"
                        >
                          Project
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* My submitted applications */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-ink uppercase tracking-wide">
                  My applications ({myApps.length})
                </div>
                {myApps.length === 0 ? (
                  <div className="p-3 border border-line bg-canvas/40 text-[11px] text-ink-muted">
                    You have not applied to any collaboration roles yet.
                  </div>
                ) : (
                  myApps.map((app) => (
                    <div key={app.id} className="border border-line bg-canvas/40 p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-ink truncate">{app.roleTitle}</div>
                        <div className="text-[10px] text-ink-muted truncate">{app.projectName}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[10px] text-ink-muted">{app.status}</span>
                        <button
                          type="button"
                          onClick={() => openProjectWorkspace(app.projectSlug)}
                          className="text-[10.5px] text-accent hover:underline cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer links straight to full canonical Draftwork pages */}
        <div className="px-4 py-2.5 border-t border-line bg-canvas/50 flex items-center justify-between gap-2 shrink-0 text-[10.5px]">
          <button
            type="button"
            onClick={() => openRoute('/collaboration')}
            className="text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Full Collaboration page</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => openRoute('/guilds')}
            className="text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Full Guilds page</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </aside>
    </>
  );
}
