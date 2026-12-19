import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink, MapPin } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { ContributionRecord, MemberRole, ProjectSummary, PublicUser } from '../types/domain';
import { formatRelativeDate, formatVerificationLabel, getInitials } from '../lib/format';
import { formatRoleLabel } from '../lib/permissions';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

interface ProfileResponse {
  user: PublicUser;
  projects: ProjectSummary[];
  contributions: ContributionRecord[];
  roles: Array<{ projectName: string; projectSlug: string; role: MemberRole; joinedAt: string }>;
}

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { user: authUser, refreshUser } = useAuth();
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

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
        setError(null);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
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

  if (error || !profile) {
    return (
      <div className="max-w-[1040px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Developer profile not found"
          description={error ?? 'No account matches this username.'}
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
                  <MapPin className="w-3.5 h-3.5" />
                  {profile.user.location}
                </span>
              ) : null}
              {profile.user.githubUrl ? (
                <a
                  href={profile.user.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  GitHub: {profile.user.githubUsername ?? 'Connected'}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span>GitHub not connected</span>
              )}
            </div>
          </div>
        </div>

        {isOwnProfile ? (
          <Button variant="secondary" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Cancel' : 'Edit profile'}
          </Button>
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={handleSaveProfile} className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs font-medium text-ink mb-1">Display name</label>
              <input
                id="prof-name"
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
          <div className="flex justify-end">
            <Button type="submit">Save changes</Button>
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

            {profile.contributions.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No logged contributions yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {profile.contributions.map((record) => (
                  <div key={record.id} className="py-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-ink-muted">
                        <Link to={`/projects/${record.projectSlug}`} className="font-semibold text-ink hover:text-accent">
                          {record.projectName}
                        </Link>
                        <span className="mx-2">&middot;</span>
                        <span className="font-mono">{record.contributionType.replace('_', ' ')}</span>
                      </div>
                      <span
                        className={`font-mono ${
                          record.verificationStatus === 'maintainer_approved'
                            ? 'text-ok'
                            : record.verificationStatus === 'automatically_verified'
                              ? 'text-accent'
                              : 'text-ink-muted'
                        }`}
                      >
                        {formatVerificationLabel(record.verificationStatus)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-ink-secondary">{record.description}</p>
                    <p className="mt-1.5 text-xs font-mono text-ink-muted">
                      {formatRelativeDate(record.createdAt)}
                      {record.reviewedByName ? ` · Approved by ${record.reviewedByName}` : ''}
                    </p>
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
                    <div>
                      <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                        {p.name}
                      </Link>
                      <p className="text-xs text-ink-secondary mt-0.5">{p.shortDescription}</p>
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
