import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, CheckCircle2, ExternalLink, FileCheck2, Link2, MapPin, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useSpatial } from '../app/SpatialContext';
import { useOptionalWorld } from '../app/WorldContext';
import type {
  ContributionRecord,
  ContributionType,
  MemberRole,
  ProjectSummary,
  PublicUser,
} from '../types/domain';
import {
  formatMaturityLabel,
  formatRelativeDate,
  formatShortDate,
  formatVerificationLabel,
  getInitials,
} from '../lib/format';
import { formatRoleLabel } from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { NetworkProfileSection } from '../components/network/NetworkProfileSection';
import { EcosystemSummaryBlock } from '../components/ecosystem/EcosystemSummaryBlock';
import { SpatialStage } from '../components/spatial/SpatialStage';

interface ProfileResponse {
  user: PublicUser;
  projects: ProjectSummary[];
  contributions: ContributionRecord[];
  roles: Array<{ projectName: string; projectSlug: string; role: MemberRole; joinedAt: string }>;
}

type ContributionFilter = 'all' | 'confirmed' | 'self_reported';

function VerificationIcon({ status }: { status: string }) {
  if (status === 'automatically_verified') {
    return <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'maintainer_approved') {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  return <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

function formatContributionType(type: ContributionType): string {
  switch (type) {
    case 'pull_request':
      return 'Pull request';
    case 'task_completion':
      return 'Task completion';
    case 'code_review':
      return 'Code review';
    case 'documentation':
      return 'Documentation';
    case 'testing':
      return 'Testing';
    case 'design':
      return 'Design';
    case 'research':
      return 'Research';
  }
}

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { user: authUser, refreshUser } = useAuth();
  const { tierConfig } = useSpatial();
  const world = useOptionalWorld();
  const showInlineStage = !world || !tierConfig.useWebGL;
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [ghAvatarError, setGhAvatarError] = useState(false);
  const [ghRefreshing, setGhRefreshing] = useState(false);

  const [contribFilter, setContribFilter] = useState<ContributionFilter>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<ContributionType | 'all'>('all');

  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [availability, setAvailability] = useState<'open' | 'selective' | 'busy'>('open');
  const [skillsInput, setSkillsInput] = useState('');
  const [interestsInput, setInterestsInput] = useState('');

  useEffect(() => {
    if (!username) return;
    let active = true;
    setLoading(true);
    setSaveError(null);
    setSaveMessage(null);
    setContribFilter('all');
    setProjectFilter('all');
    setTypeFilter('all');
    apiRequest<ProfileResponse>(`/api/users/${username}`)
      .then((res) => {
        if (!active) return;
        setProfile(res);
        setDisplayName(res.user.displayName);
        setBio(res.user.bio);
        setLocation(res.user.location);
        setAvailability(res.user.availability);
        setSkillsInput(res.user.skills.join(', '));
        setInterestsInput(res.user.interests.join(', '));
        setLoadError(null);
      })
      .catch((err: Error) => {
        if (active) setLoadError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveMessage(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          bio,
          location,
          availability,
          skills: skillsInput.split(',').map((s) => s.trim()).filter(Boolean),
          interests: interestsInput.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setProfile((prev) => (prev ? { ...prev, user: res.user } : prev));
      refreshUser(res.user);
      setEditing(false);
      setSaveMessage('Profile updated.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyProfileLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setSaveError('Could not copy link automatically. Copy the URL from your browser address bar.');
    }
  };

  const handleRefreshGithub = async () => {
    setGhRefreshing(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const res = await apiRequest<{
        profile: { login: string; profileUrl: string; avatarUrl: string | null; githubUserId: string };
      }>('/api/github/profile?refresh=1');
      setGhAvatarError(false);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                githubUsername: res.profile.login,
                githubUrl: res.profile.profileUrl,
                githubAvatarUrl: res.profile.avatarUrl,
                githubUserId: res.profile.githubUserId,
                githubConnected: true,
              },
            }
          : prev,
      );
      if (authUser && profile && authUser.id === profile.user.id) {
        refreshUser({
          ...authUser,
          githubUsername: res.profile.login,
          githubUrl: res.profile.profileUrl,
          githubAvatarUrl: res.profile.avatarUrl,
          githubUserId: res.profile.githubUserId,
          githubConnected: true,
        });
      }
      setSaveMessage(`Refreshed GitHub identity (@${res.profile.login}).`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to refresh GitHub profile.');
    } finally {
      setGhRefreshing(false);
    }
  };

  const contributionProjects = useMemo(() => {
    if (!profile) return [];
    const map = new Map<string, string>();
    for (const c of profile.contributions) {
      map.set(c.projectSlug, c.projectName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [profile]);

  const contributionTypes = useMemo(() => {
    if (!profile) return [];
    return [...new Set(profile.contributions.map((c) => c.contributionType))];
  }, [profile]);

  const verifiedWorkAreas = useMemo(() => {
    if (!profile) return [];
    const counts = new Map<ContributionType, number>();
    for (const c of profile.contributions) {
      if (
        c.verificationStatus === 'maintainer_approved' ||
        c.verificationStatus === 'automatically_verified'
      ) {
        counts.set(c.contributionType, (counts.get(c.contributionType) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [profile]);

  const roleSummary = useMemo(() => {
    if (!profile) return [];
    const counts = new Map<MemberRole, number>();
    for (const r of profile.roles) {
      counts.set(r.role, (counts.get(r.role) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [profile]);

  if (loading) {
    return (
      <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-24 w-full" />
        <SkeletonRow className="h-48 w-full" />
      </div>
    );
  }

  if (loadError || !profile) {
    return (
      <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Developer profile not found"
          description={loadError ?? 'No account matches this username.'}
          action={<LinkButton to="/discover">Explore projects</LinkButton>}
        />
      </div>
    );
  }

  const isOwnProfile = authUser?.id === profile.user.id;
  const approvedCount = profile.contributions.filter(
    (c) => c.verificationStatus === 'maintainer_approved',
  ).length;
  const autoVerifiedCount = profile.contributions.filter(
    (c) => c.verificationStatus === 'automatically_verified',
  ).length;
  const confirmedCount = approvedCount + autoVerifiedCount;
  const selfReportedCount = profile.contributions.filter(
    (c) => c.verificationStatus === 'self_reported',
  ).length;

  const hasExtraFilter = projectFilter !== 'all' || typeFilter !== 'all';
  const visibleContributions = profile.contributions.filter((c) => {
    if (contribFilter === 'confirmed') {
      if (
        c.verificationStatus !== 'maintainer_approved' &&
        c.verificationStatus !== 'automatically_verified'
      ) {
        return false;
      }
    } else if (contribFilter === 'self_reported') {
      if (c.verificationStatus !== 'self_reported') return false;
    }
    if (projectFilter !== 'all' && c.projectSlug !== projectFilter) return false;
    if (typeFilter !== 'all' && c.contributionType !== typeFilter) return false;
    return true;
  });

  return (
    <div className="min-h-full">
      {/* Open NOCTURNE identity masthead */}
      <section className="relative overflow-hidden border-b border-line bg-[radial-gradient(ellipse_90%_85%_at_18%_0%,rgba(118,41,217,0.14)_0%,transparent_72%)]">
        <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className={`${showInlineStage ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-6`}>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">
              <span className="text-accent">05 / Identity</span>
              <span>·</span>
              <span>@{profile.user.username}</span>
              <span>·</span>
              <span>
                {profile.user.availability === 'open'
                  ? 'Open to collaboration'
                  : profile.user.availability === 'selective'
                    ? 'Selectively collaborating'
                    : 'Currently focused'}
              </span>
              {profile.user.isDemo ? (
                <>
                  <span>·</span>
                  <span>Sample profile</span>
                </>
              ) : null}
            </div>

            <div className="flex items-start gap-5">
              {profile.user.githubAvatarUrl && isSafeHttpUrl(profile.user.githubAvatarUrl) && !ghAvatarError ? (
                <img
                  src={profile.user.githubAvatarUrl}
                  alt={`${profile.user.displayName} avatar`}
                  onError={() => setGhAvatarError(true)}
                  className="w-16 h-16 sm:w-20 sm:h-20 object-cover shrink-0 border-l-2 border-accent"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 border-l-2 border-accent pl-3 flex items-center justify-center font-display text-2xl font-medium text-ink shrink-0">
                  {getInitials(profile.user.displayName)}
                </div>
              )}

              <div className="min-w-0">
                <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[1.0] text-ink">
                  {profile.user.displayName}
                </h1>
                <p className="mt-3 text-sm sm:text-base text-ink-secondary max-w-xl leading-relaxed">
                  {profile.user.bio || 'No bio added yet.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-line">
              <div className="flex flex-wrap items-center gap-4 text-xs text-ink-muted">
                <span>Joined {formatShortDate(profile.user.createdAt)}</span>
                {profile.user.location ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    {profile.user.location}
                  </span>
                ) : null}
                {profile.user.githubUrl && isSafeHttpUrl(profile.user.githubUrl) ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <a
                      href={profile.user.githubUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
                    >
                      GitHub: @{profile.user.githubUsername ?? 'connected'}
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                    {profile.user.githubConnected ? (
                      <span className="font-mono text-[11px] text-ok">
                        Connected{profile.user.githubUserId ? ` · ID ${profile.user.githubUserId}` : ''}
                      </span>
                    ) : null}
                    {isOwnProfile ? (
                      <button
                        type="button"
                        disabled={ghRefreshing}
                        onClick={handleRefreshGithub}
                        className="inline-flex items-center gap-1 text-[11px] text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${ghRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                        {ghRefreshing ? 'Refreshing...' : 'Refresh from GitHub'}
                      </button>
                    ) : null}
                  </span>
                ) : isOwnProfile ? (
                  <Link to="/settings#github" className="text-ink-secondary hover:text-accent">
                    Connect GitHub in Settings
                  </Link>
                ) : (
                  <span>GitHub not linked</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <LinkButton to={`/u/${profile.user.username}/portfolio`} variant="secondary" size="sm">
                  Portfolio
                </LinkButton>
                <Button variant="secondary" size="sm" onClick={handleCopyProfileLink}>
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-ok" aria-hidden="true" /> : <Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  {copiedLink ? 'Link copied' : 'Share profile'}
                </Button>
                {isOwnProfile ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSaveError(null);
                      setSaveMessage(null);
                      setEditing((v) => !v);
                    }}
                  >
                    {editing ? 'Cancel' : 'Edit profile'}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {showInlineStage ? (
            <div className="lg:col-span-4 w-full">
              <SpatialStage
                kind="profile"
                frameless
                data={{
                  seed: profile.user.username,
                  primaryCount: profile.user.skills.length,
                  secondaryCount: profile.contributions.filter(
                    (c) => c.verificationStatus === 'maintainer_approved' || c.verificationStatus === 'automatically_verified',
                  ).length,
                }}
                caption={`${profile.user.skills.length} skills · ${profile.contributions.length} records`}
                heightClass="h-[250px] lg:h-[290px]"
              />
            </div>
          ) : null}
        </div>
      </section>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-12 space-y-12">

      {saveMessage ? (
        <p role="status" className="pl-4 py-1.5 border-l-2 border-accent text-sm text-ink">
          {saveMessage}
        </p>
      ) : null}

      {editing ? (
        <form onSubmit={handleSaveProfile} className="border-y border-line py-7 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <label htmlFor="prof-name" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Display name</label>
              <input
                id="prof-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-9 text-sm nocturne-field"
              />
            </div>
            <div>
              <label htmlFor="prof-loc" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Location</label>
              <input
                id="prof-loc"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full h-9 text-sm nocturne-field"
              />
            </div>
          </div>
          <div>
            <label htmlFor="prof-bio" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Bio</label>
            <textarea
              id="prof-bio"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full py-2 text-sm nocturne-field resize-y"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div className="sm:col-span-2">
              <label htmlFor="prof-skills" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Skills (comma-separated, self-reported)</label>
              <input
                id="prof-skills"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                className="w-full h-9 text-sm nocturne-field"
              />
            </div>
            <div>
              <label htmlFor="prof-avail" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Availability</label>
              <select
                id="prof-avail"
                value={availability}
                onChange={(e) => setAvailability(e.target.value as 'open' | 'selective' | 'busy')}
                className="w-full h-9 text-sm nocturne-field"
              >
                <option value="open" className="bg-canvas text-ink">Open</option>
                <option value="selective" className="bg-canvas text-ink">Selective</option>
                <option value="busy" className="bg-canvas text-ink">Busy</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="prof-interests" className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Interests (comma-separated)</label>
            <input
              id="prof-interests"
              value={interestsInput}
              onChange={(e) => setInterestsInput(e.target.value)}
              className="w-full h-9 text-sm nocturne-field"
            />
          </div>
          {saveError ? (
            <p role="alert" className="text-xs text-danger">
              {saveError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save changes'}
            </Button>
          </div>
        </form>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-8 space-y-10">
          {/* Contributions */}
          <section>
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-line">
              <h2 className="text-lg font-semibold text-ink">Contribution portfolio &amp; timeline</h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {approvedCount} approved &middot; {autoVerifiedCount} verified &middot; {selfReportedCount} self-reported
              </span>
            </div>

            <p className="mt-3 text-xs text-ink-muted leading-relaxed">
              Self-reported entries are unverified claims until approved by a project maintainer or confirmed through linked GitHub activity.
            </p>

            {profile.contributions.length > 0 ? (
              <div className="mt-5 border-b border-line flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  {[
                    { id: 'all' as ContributionFilter, label: 'All', count: profile.contributions.length },
                    { id: 'confirmed' as ContributionFilter, label: 'Confirmed', count: confirmedCount },
                    { id: 'self_reported' as ContributionFilter, label: 'Self-reported', count: selfReportedCount },
                  ].map((tab) => {
                    const active = contribFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setContribFilter(tab.id)}
                        className={`relative pb-2.5 text-xs font-mono uppercase tracking-[0.08em] cursor-pointer transition-colors tabular-nums ${
                          active ? 'text-ink font-medium' : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {tab.label} <span className="text-ink-muted ml-1">{tab.count}</span>
                        {active ? (
                          <span className="absolute inset-x-0 -bottom-px h-[2px] bg-accent" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-4 pb-2">
                  {contributionProjects.length > 1 ? (
                    <select
                      aria-label="Filter contributions by project"
                      value={projectFilter}
                      onChange={(e) => setProjectFilter(e.target.value)}
                      className="h-8 text-xs nocturne-field"
                    >
                      <option value="all" className="bg-canvas text-ink">All projects</option>
                      {contributionProjects.map(([slug, name]) => (
                        <option key={slug} value={slug} className="bg-canvas text-ink">
                          {name}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {contributionTypes.length > 1 ? (
                    <select
                      aria-label="Filter contributions by category"
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value as ContributionType | 'all')}
                      className="h-8 text-xs nocturne-field"
                    >
                      <option value="all" className="bg-canvas text-ink">All types</option>
                      {contributionTypes.map((type) => (
                        <option key={type} value={type} className="bg-canvas text-ink">
                          {formatContributionType(type)}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {hasExtraFilter || contribFilter !== 'all' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setContribFilter('all');
                        setProjectFilter('all');
                        setTypeFilter('all');
                      }}
                      className="text-xs font-mono text-accent hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {profile.contributions.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No logged contributions yet.</p>
            ) : visibleContributions.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No contributions match the active filters.</p>
            ) : (
              <div className="mt-2 divide-y divide-line">
                {visibleContributions.map((record) => (
                  <div key={record.id} className="py-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-ink-muted">
                        <Link to={`/projects/${record.projectSlug}`} className="font-semibold text-ink hover:text-accent">
                          {record.projectName}
                        </Link>
                        <span className="mx-2">&middot;</span>
                        <span className="font-mono">{formatContributionType(record.contributionType)}</span>
                        {record.isDemo ? (
                          <>
                            <span className="mx-2">&middot;</span>
                            <span>Sample</span>
                          </>
                        ) : null}
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-mono ${
                          record.verificationStatus === 'maintainer_approved'
                            ? 'text-ok'
                            : record.verificationStatus === 'automatically_verified'
                              ? 'text-accent'
                              : 'text-ink-muted'
                        }`}
                      >
                        <VerificationIcon status={record.verificationStatus} />
                        {formatVerificationLabel(record.verificationStatus)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-ink-secondary">{record.description}</p>
                    {record.reviewNote ? (
                      <p className="mt-1.5 text-xs text-ink-muted">
                        Reviewer note: {record.reviewNote}
                      </p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-ink-muted">
                      <span>{formatRelativeDate(record.createdAt)}</span>
                      {record.reviewedByName ? <span>Approved by {record.reviewedByName}</span> : null}
                      {record.evidenceUrl && isSafeHttpUrl(record.evidenceUrl) ? (
                        <a
                          href={record.evidenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-sans text-accent hover:underline"
                        >
                          View evidence
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Projects */}
          <section>
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Projects</h2>
            {profile.projects.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">Not participating in any published projects yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {profile.projects.map((p) => (
                  <div key={p.id} className="py-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                        {p.name}
                      </Link>
                      <p className="text-xs text-ink-secondary mt-0.5 line-clamp-1">{p.shortDescription}</p>
                    </div>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {formatMaturityLabel(p.maturityLevel)} &middot; {p.category}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-8">
          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Self-reported skills</h3>
            <p className="mt-1 text-[11px] text-ink-muted">
              Listed by the member; not independently verified.
            </p>
            <p className="mt-2.5 font-mono text-xs text-ink-secondary leading-relaxed">
              {profile.user.skills.length > 0 ? profile.user.skills.join(' / ') : 'Not listed yet'}
            </p>
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Evidence-backed work areas</h3>
            {verifiedWorkAreas.length === 0 ? (
              <p className="mt-2 text-xs text-ink-muted leading-relaxed">
                No maintainer-approved or automatically verified contributions yet.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-1.5 text-xs tabular-nums">
                {verifiedWorkAreas.map(([type, count]) => (
                  <li key={type} className="flex items-center justify-between text-ink-secondary">
                    <span>{formatContributionType(type)}</span>
                    <span className="font-mono text-ok">{count} confirmed</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Interests</h3>
            <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
              {profile.user.interests.length > 0 ? profile.user.interests.join(', ') : 'Not listed yet'}
            </p>
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Role-based experience</h3>
            {roleSummary.length > 0 ? (
              <p className="mt-2 font-mono text-[11px] text-ink-muted">
                {roleSummary.map(([role, count]) => `${formatRoleLabel(role)} (${count})`).join(' · ')}
              </p>
            ) : null}
            {profile.roles.length === 0 ? (
              <p className="mt-2.5 text-xs text-ink-muted">No active team roles yet.</p>
            ) : (
              <ul className="mt-3 space-y-2.5 text-sm">
                {profile.roles.map((r) => (
                  <li key={`${r.projectSlug}-${r.role}`} className="flex items-baseline justify-between gap-3">
                    <Link to={`/projects/${r.projectSlug}`} className="text-ink-secondary hover:text-ink truncate">
                      {r.projectName}
                    </Link>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {formatRoleLabel(r.role)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <EcosystemSummaryBlock username={profile.user.username} />
      <NetworkProfileSection username={profile.user.username} displayName={profile.user.displayName} />
      </div>
    </div>
  );
}
