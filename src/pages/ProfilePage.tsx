import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, ExternalLink, FileCheck2, MapPin, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { ContributionRecord, MemberRole, ProjectSummary, PublicUser } from '../types/domain';
import { formatRelativeDate, formatVerificationLabel, getInitials } from '../lib/format';
import { formatRoleLabel } from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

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

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { user: authUser, refreshUser } = useAuth();
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [contribFilter, setContribFilter] = useState<ContributionFilter>('all');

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
    (c) => c.verificationStatus === 'maintainer_approved' || c.verificationStatus === 'automatically_verified',
  ).length;
  const selfReportedCount = profile.contributions.filter(
    (c) => c.verificationStatus === 'self_reported',
  ).length;

  const visibleContributions = profile.contributions.filter((c) => {
    if (contribFilter === 'confirmed') {
      return c.verificationStatus === 'maintainer_approved' || c.verificationStatus === 'automatically_verified';
    }
    if (contribFilter === 'self_reported') {
      return c.verificationStatus === 'self_reported';
    }
    return true;
  });

  return (
    <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-12">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6 pb-8 border-b border-line">
        <div className="flex items-start gap-5">
          <div className="w-16 h-16 rounded-lg bg-surface border border-line-strong flex items-center justify-center font-mono text-lg font-medium text-ink shrink-0">
            {getInitials(profile.user.displayName)}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-ink-muted">
              <span>@{profile.user.username}</span>
              <span>&middot;</span>
              <span>
                {profile.user.availability === 'open'
                  ? 'Open to collaboration'
                  : profile.user.availability === 'selective'
                    ? 'Selectively collaborating'
                    : 'Currently focused'}
              </span>
              {profile.user.isDemo ? (
                <>
                  <span>&middot;</span>
                  <span>Sample profile</span>
                </>
              ) : null}
            </div>
            <h1 className="mt-1 text-2xl md:text-3xl font-semibold tracking-tight text-ink">
              {profile.user.displayName}
            </h1>
            <p className="mt-2 text-sm text-ink-secondary max-w-xl leading-relaxed">
              {profile.user.bio || 'No bio added yet.'}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
              {profile.user.location ? (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                  {profile.user.location}
                </span>
              ) : null}
              {profile.user.githubUrl && isSafeHttpUrl(profile.user.githubUrl) ? (
                <a
                  href={profile.user.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  GitHub: {profile.user.githubUsername ?? 'Connected'}
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              ) : (
                <span>GitHub not connected (OAuth not configured yet)</span>
              )}
            </div>
          </div>
        </div>

        {isOwnProfile ? (
          <Button
            variant="secondary"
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

      {saveMessage ? (
        <p role="status" className="px-4 py-2.5 border border-line-strong bg-surface rounded-md text-sm text-ink">
          {saveMessage}
        </p>
      ) : null}

      {editing ? (
        <form onSubmit={handleSaveProfile} className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs font-medium text-ink mb-1">Display name</label>
              <input
                id="prof-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
            <div>
              <label htmlFor="prof-loc" className="block text-xs font-medium text-ink mb-1">Location</label>
              <input
                id="prof-loc"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
          </div>
          <div>
            <label htmlFor="prof-bio" className="block text-xs font-medium text-ink mb-1">Bio</label>
            <textarea
              id="prof-bio"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="prof-skills" className="block text-xs font-medium text-ink mb-1">Skills (comma-separated)</label>
              <input
                id="prof-skills"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
            <div>
              <label htmlFor="prof-avail" className="block text-xs font-medium text-ink mb-1">Availability</label>
              <select
                id="prof-avail"
                value={availability}
                onChange={(e) => setAvailability(e.target.value as 'open' | 'selective' | 'busy')}
                className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              >
                <option value="open">Open</option>
                <option value="selective">Selective</option>
                <option value="busy">Busy</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="prof-interests" className="block text-xs font-medium text-ink mb-1">Interests (comma-separated)</label>
            <input
              id="prof-interests"
              value={interestsInput}
              onChange={(e) => setInterestsInput(e.target.value)}
              className="w-full h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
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
              <h2 className="text-lg font-semibold text-ink">Contribution record</h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {approvedCount} confirmed &middot; {selfReportedCount} self-reported
              </span>
            </div>

            <p className="mt-3 text-xs text-ink-muted leading-relaxed">
              Self-reported entries are unverified claims until reviewed by a project maintainer or confirmed via future GitHub OAuth integration.
            </p>

            {profile.contributions.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all' as ContributionFilter, label: 'All', count: profile.contributions.length },
                  { id: 'confirmed' as ContributionFilter, label: 'Confirmed', count: approvedCount },
                  { id: 'self_reported' as ContributionFilter, label: 'Self-reported', count: selfReportedCount },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setContribFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors tabular-nums ${
                      contribFilter === tab.id
                        ? 'bg-surface text-ink border border-line'
                        : 'text-ink-secondary hover:text-ink border border-transparent'
                    }`}
                  >
                    {tab.label} <span className="font-mono text-ink-muted ml-1">{tab.count}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {profile.contributions.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No logged contributions yet.</p>
            ) : visibleContributions.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No contributions in this verification state.</p>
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
                        <span className="font-mono">{record.contributionType.replace('_', ' ')}</span>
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
                      {p.category}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-8">
          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Skills</h3>
            <p className="mt-2.5 font-mono text-xs text-ink-secondary leading-relaxed">
              {profile.user.skills.length > 0 ? profile.user.skills.join(' / ') : 'Not listed yet'}
            </p>
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Interests</h3>
            <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
              {profile.user.interests.length > 0 ? profile.user.interests.join(', ') : 'Not listed yet'}
            </p>
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Experience &amp; roles</h3>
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
    </div>
  );
}
