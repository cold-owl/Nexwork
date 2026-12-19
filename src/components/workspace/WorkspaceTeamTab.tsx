import { type FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, FileCheck2, ShieldCheck, XCircle } from 'lucide-react';
import type {
  ContributionType,
  MemberRole,
  ProjectDetail,
  ProjectMember,
} from '../../types/domain';
import { formatRelativeDate, formatShortDate, formatVerificationLabel } from '../../lib/format';
import {
  canApproveContribution,
  canRemoveMember,
  formatRoleLabel,
} from '../../lib/permissions';
import { isSafeHttpUrl } from '../../lib/validation';
import { Button } from '../ui/Button';
import {
  MemberAvatar,
  formatContributionTypeLabel,
  getRoleResponsibilityHint,
} from './workspaceTypes';
import {
  AsyncUpdatesPanel,
  OnboardingChecklistPanel,
  ProjectInvitationsPanel,
} from './WorkspaceCollabPanels';

interface WorkspaceTeamTabProps {
  project: ProjectDetail;
  activeMembers: ProjectMember[];
  currentUserId: string | null;
  platformRole: 'user' | 'moderator' | 'admin';
  isMaintainer: boolean;
  busyAction: string | null;
  onUpdateMember: (
    memberUserId: string,
    payload: { status?: 'active' | 'declined'; role?: MemberRole },
  ) => Promise<void>;
  onRemoveMember: (memberUserId: string) => Promise<void>;
  onSubmitContribution: (payload: {
    contributionType: ContributionType;
    description: string;
    evidenceUrl?: string;
  }) => Promise<boolean>;
  onReviewContribution: (
    contributionId: string,
    decision: 'approved' | 'rejected',
    reviewNote: string,
  ) => Promise<boolean>;
  onRequireSignIn: () => void;
}

function VerificationIcon({ status, reviewStatus }: { status: string; reviewStatus?: string }) {
  if (reviewStatus === 'rejected') {
    return <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'automatically_verified') {
    return <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'maintainer_approved') {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  return <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

export function WorkspaceTeamTab({
  project,
  activeMembers,
  currentUserId,
  platformRole,
  isMaintainer,
  busyAction,
  onUpdateMember,
  onRemoveMember,
  onSubmitContribution,
  onReviewContribution,
  onRequireSignIn,
}: WorkspaceTeamTabProps) {
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);
  const [contribFilter, setContribFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [contribType, setContribType] = useState<ContributionType>('task_completion');
  const [contribDesc, setContribDesc] = useState('');
  const [contribEvidence, setContribEvidence] = useState('');
  const [reviewingContribId, setReviewingContribId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const maintainers = useMemo(
    () => activeMembers.filter((m) => m.role === 'owner' || m.role === 'maintainer'),
    [activeMembers],
  );
  const specialists = useMemo(
    () => activeMembers.filter((m) => m.role !== 'owner' && m.role !== 'maintainer'),
    [activeMembers],
  );
  const pendingMembers = useMemo(
    () => (isMaintainer ? project.members.filter((m) => m.membershipStatus === 'pending') : []),
    [project.members, isMaintainer],
  );

  const filteredContributions = useMemo(() => {
    if (contribFilter === 'all') return project.contributions;
    if (contribFilter === 'pending') {
      return project.contributions.filter(
        (c) => c.verificationStatus === 'self_reported' && c.reviewStatus !== 'rejected',
      );
    }
    if (contribFilter === 'approved') {
      return project.contributions.filter(
        (c) =>
          c.verificationStatus === 'maintainer_approved' ||
          c.verificationStatus === 'automatically_verified',
      );
    }
    return project.contributions.filter((c) => c.reviewStatus === 'rejected');
  }, [project.contributions, contribFilter]);

  const handleCreateContribution = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onSubmitContribution({
      contributionType: contribType,
      description: contribDesc.trim(),
      evidenceUrl: contribEvidence.trim() || undefined,
    });
    if (ok) {
      setContribDesc('');
      setContribEvidence('');
    }
  };

  const renderMemberRow = (member: ProjectMember) => {
    const removable =
      isMaintainer &&
      canRemoveMember(project.viewerMembership, member.role, platformRole) &&
      member.userId !== currentUserId;
    const isBusy = busyAction === `member-${member.userId}`;

    return (
      <div
        key={member.id}
        className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3 min-w-0">
          <MemberAvatar name={member.displayName} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <Link
                to={`/u/${member.username}`}
                className="text-sm font-semibold text-ink hover:text-accent transition-colors"
              >
                {member.displayName}
              </Link>
              <span className="font-mono text-xs text-ink-muted">@{member.username}</span>
            </div>
            <p className="text-xs text-ink-secondary mt-0.5">
              {getRoleResponsibilityHint(member.role)}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted font-mono">
              <span>{member.skills.slice(0, 4).join(' / ') || 'General contributor'}</span>
              <span aria-hidden="true">&middot;</span>
              <span>Joined {formatShortDate(member.joinedAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 pl-13 sm:pl-0">
          {isMaintainer && member.role !== 'owner' ? (
            <select
              aria-label={`Role for ${member.displayName}`}
              value={member.role}
              disabled={isBusy}
              onChange={(e) => onUpdateMember(member.userId, { role: e.target.value as MemberRole })}
              className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink"
            >
              <option value="maintainer">Maintainer</option>
              <option value="reviewer">Reviewer</option>
              <option value="contributor">Contributor</option>
              <option value="designer">Designer</option>
              <option value="researcher">Researcher</option>
            </select>
          ) : (
            <span className="font-mono text-xs text-ink-secondary">
              {formatRoleLabel(member.role)}
            </span>
          )}

          {removable ? (
            confirmRemoveMemberId === member.userId ? (
              <span className="inline-flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onRemoveMember(member.userId);
                    setConfirmRemoveMemberId(null);
                  }}
                  className="text-danger font-medium cursor-pointer"
                >
                  Remove
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveMemberId(null)}
                  className="text-ink-muted hover:text-ink cursor-pointer"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRemoveMemberId(member.userId)}
                className="text-xs text-ink-muted hover:text-danger transition-colors cursor-pointer"
              >
                Remove
              </button>
            )
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
      {/* Team directory */}
      <div className="lg:col-span-7 space-y-10 min-w-0">
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-ink">
            Maintainers &amp; leads
            <span className="ml-2 font-mono text-xs font-normal text-ink-muted tabular-nums">
              {maintainers.length}
            </span>
          </h2>
          <div className="mt-3 border-t border-line divide-y divide-line">
            {maintainers.map(renderMemberRow)}
          </div>
        </section>

        {specialists.length > 0 ? (
          <section>
            <h2 className="text-lg font-semibold tracking-tight text-ink">
              Contributors &amp; specialists
              <span className="ml-2 font-mono text-xs font-normal text-ink-muted tabular-nums">
                {specialists.length}
              </span>
            </h2>
            <div className="mt-3 border-t border-line divide-y divide-line">
              {specialists.map(renderMemberRow)}
            </div>
          </section>
        ) : (
          <section className="border-t border-line pt-6">
            <h2 className="text-sm font-semibold text-ink">Looking for founding contributors</h2>
            <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed max-w-xl">
              {project.requiredRoles.length > 0
                ? `This project is seeking ${project.requiredRoles.join(', ')}.`
                : 'This project is open to collaborators across engineering, design, research, and documentation.'}
            </p>
          </section>
        )}

        {isMaintainer ? (
          <section className="border-t border-line pt-8">
            <h2 className="text-lg font-semibold tracking-tight text-ink">
              Pending requests
              <span className="ml-2 font-mono text-xs font-normal text-ink-muted tabular-nums">
                {pendingMembers.length}
              </span>
            </h2>
            {pendingMembers.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">No pending membership requests right now.</p>
            ) : (
              <div className="mt-3 border-t border-line divide-y divide-line">
                {pendingMembers.map((member) => {
                  const isBusy = busyAction === `member-${member.userId}`;
                  return (
                    <div
                      key={member.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <MemberAvatar name={member.displayName} size="md" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <Link
                              to={`/u/${member.username}`}
                              className="text-sm font-semibold text-ink hover:text-accent"
                            >
                              {member.displayName}
                            </Link>
                            <span className="font-mono text-xs text-ink-muted">
                              @{member.username}
                            </span>
                          </div>
                          {member.requestMessage ? (
                            <p className="mt-1 text-xs text-ink-secondary leading-relaxed max-w-md">
                              “{member.requestMessage}”
                            </p>
                          ) : null}
                          <p className="text-xs font-mono text-ink-muted mt-1">
                            {member.requestSkills || member.skills.join(' / ') || 'No skills listed'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onUpdateMember(member.userId, { status: 'active' })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={() => onUpdateMember(member.userId, { status: 'declined' })}
                        >
                          Decline
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
      </div>

      {/* Contribution ledger */}
      <div className="lg:col-span-5 space-y-6 min-w-0">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Contribution log</h2>
          <p className="mt-1 text-xs text-ink-muted leading-relaxed">
            Records clearly distinguish self-reported notes from maintainer-approved, rejected, and future GitHub-verified work.
          </p>
        </div>

        {currentUserId ? (
          <form onSubmit={handleCreateContribution} className="border border-line bg-surface rounded-lg p-5 space-y-3">
            <h3 className="text-xs font-semibold text-ink">Log a contribution</h3>
            <select
              value={contribType}
              onChange={(e) => setContribType(e.target.value as ContributionType)}
              aria-label="Contribution type"
              className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
            >
              <option value="task_completion">Task completion</option>
              <option value="pull_request">Pull request</option>
              <option value="documentation">Documentation</option>
              <option value="testing">Testing</option>
              <option value="code_review">Code review</option>
              <option value="design">Design</option>
              <option value="research">Research</option>
            </select>
            <textarea
              required
              minLength={8}
              maxLength={800}
              value={contribDesc}
              onChange={(e) => setContribDesc(e.target.value)}
              placeholder="What did you build, review, or document?"
              aria-label="Contribution description"
              rows={2}
              className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <input
              value={contribEvidence}
              onChange={(e) => setContribEvidence(e.target.value)}
              placeholder="Optional https:// evidence link"
              aria-label="Evidence URL"
              className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
            />
            <Button type="submit" size="sm" disabled={busyAction === 'create-contribution'}>
              {busyAction === 'create-contribution' ? 'Submitting...' : 'Submit as self-reported'}
            </Button>
          </form>
        ) : (
          <p className="text-xs text-ink-muted">
            <button
              type="button"
              onClick={onRequireSignIn}
              className="text-accent hover:underline cursor-pointer"
            >
              Sign in
            </button>{' '}
            to log contributions on this project.
          </p>
        )}

        {project.contributions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-canvas-subtle rounded-lg w-fit">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setContribFilter(status)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  contribFilter === status
                    ? 'bg-surface text-ink border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                {status === 'all'
                  ? 'All'
                  : status === 'pending'
                    ? 'Pending'
                    : status === 'approved'
                      ? 'Approved'
                      : 'Rejected'}
              </button>
            ))}
          </div>
        ) : null}

        <div className="border-t border-line divide-y divide-line">
          {project.contributions.length === 0 ? (
            <p className="py-5 text-sm text-ink-muted">No contribution records yet.</p>
          ) : filteredContributions.length === 0 ? (
            <p className="py-5 text-sm text-ink-muted">No contributions match this filter.</p>
          ) : (
            filteredContributions.map((record) => {
              const isRejected = record.reviewStatus === 'rejected';
              const canReview =
                currentUserId !== null &&
                record.verificationStatus === 'self_reported' &&
                !isRejected &&
                canApproveContribution(
                  project.viewerMembership,
                  currentUserId,
                  record.userId,
                  platformRole,
                );
              const isReviewing = reviewingContribId === record.id;
              const isBusy = busyAction === `review-${record.id}`;

              return (
                <div key={record.id} className="py-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <Link
                      to={`/u/${record.username}`}
                      className="font-semibold text-ink hover:text-accent"
                    >
                      {record.displayName}
                    </Link>
                    <span
                      className={`inline-flex items-center gap-1 font-mono ${
                        isRejected
                          ? 'text-danger'
                          : record.verificationStatus === 'maintainer_approved'
                            ? 'text-ok'
                            : record.verificationStatus === 'automatically_verified'
                              ? 'text-accent'
                              : 'text-ink-muted'
                      }`}
                    >
                      <VerificationIcon
                        status={record.verificationStatus}
                        reviewStatus={record.reviewStatus}
                      />
                      {isRejected ? 'Rejected' : formatVerificationLabel(record.verificationStatus)}
                    </span>
                  </div>
                  <p className="text-sm text-ink-secondary leading-relaxed">{record.description}</p>
                  {record.reviewNote ? (
                    <p className="text-xs text-ink-muted italic">
                      Review note: {record.reviewNote}
                    </p>
                  ) : null}
                  {record.evidenceUrl && isSafeHttpUrl(record.evidenceUrl) ? (
                    <a
                      href={record.evidenceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                    >
                      View evidence
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted font-mono">
                    <span>
                      {formatContributionTypeLabel(record.contributionType)}
                      {record.reviewedByName ? ` · Reviewed by ${record.reviewedByName}` : ''}
                      {record.reviewedAt ? ` · ${formatRelativeDate(record.reviewedAt)}` : ''}
                      {record.isDemo ? ' · Sample' : ''}
                    </span>
                    {canReview && !isReviewing ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewingContribId(record.id);
                          setReviewNote('');
                        }}
                        className="text-accent hover:underline cursor-pointer"
                      >
                        Review
                      </button>
                    ) : null}
                  </div>
                  {isReviewing ? (
                    <div className="pt-2 space-y-2 border-t border-line">
                      <input
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Optional note for the contributor..."
                        aria-label="Review note"
                        className="w-full h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          disabled={isBusy}
                          onClick={async () => {
                            const ok = await onReviewContribution(record.id, 'approved', reviewNote);
                            if (ok) {
                              setReviewingContribId(null);
                              setReviewNote('');
                            }
                          }}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={async () => {
                            const ok = await onReviewContribution(record.id, 'rejected', reviewNote);
                            if (ok) {
                              setReviewingContribId(null);
                              setReviewNote('');
                            }
                          }}
                        >
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          Reject
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setReviewingContribId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Phase 2 & 6: Invitations, Onboarding Checklist & Async Team Updates */}
      <div className="space-y-4 pt-2">
        <ProjectInvitationsPanel projectSlug={project.slug} isMaintainer={isMaintainer} />
        <OnboardingChecklistPanel
          projectSlug={project.slug}
          canToggle={Boolean(currentUserId)}
          isMaintainer={isMaintainer}
        />
        <AsyncUpdatesPanel
          projectSlug={project.slug}
          canPost={activeMembers.some((m) => m.userId === currentUserId)}
        />
      </div>
    </div>
  );
}
