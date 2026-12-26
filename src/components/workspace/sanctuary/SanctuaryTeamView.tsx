import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, UserPlus, X } from 'lucide-react';
import type { ProjectDetail, ProjectMember } from '../../../types/domain';
import type { SanctuarySelection } from '../../../lib/projectSanctuary';
import { formatShortDate } from '../../../lib/format';
import { MemberAvatar, formatTaskStatusLabel, getRoleResponsibilityHint } from '../workspaceTypes';

interface SanctuaryTeamViewProps {
  project: ProjectDetail;
  activeMembers: ProjectMember[];
  isSignedIn: boolean;
  isActiveMember: boolean;
  isPendingMember: boolean;
  selectedMember: ProjectMember | null;
  onSelect: (next: SanctuarySelection) => void;
  onRequireSignIn: () => void;
}

export function SanctuaryTeamView({
  project,
  activeMembers,
  isSignedIn,
  isActiveMember,
  isPendingMember,
  selectedMember,
  onSelect,
  onRequireSignIn,
}: SanctuaryTeamViewProps) {
  const memberConnections = useMemo(() => {
    return activeMembers.map((member, idx) => {
      const total = activeMembers.length;
      const angle =
        total <= 1
          ? -Math.PI / 2
          : total === 2
            ? idx === 0
              ? -Math.PI * 0.78
              : -Math.PI * 0.22
            : -Math.PI * 0.84 + (idx / (total - 1)) * Math.PI * 0.68;
      const cx = 390;
      const cy = 152;
      const rx = 258;
      const ry = 104;
      const x = cx + Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      const assignedTasks = project.tasks.filter((t) => t.assignedUserId === member.userId);
      return { member, x, y, assignedTasks };
    });
  }, [activeMembers, project.tasks]);

  const selectedTasks = useMemo(
    () =>
      selectedMember
        ? project.tasks.filter((t) => t.assignedUserId === selectedMember.userId)
        : [],
    [selectedMember, project.tasks],
  );

  return (
    <div className="pointer-events-none fixed inset-0 z-20" data-testid="sanctuary-team-view">
      {/* TOP-RIGHT COLLABORATION CONTEXT */}
      <div className="pointer-events-auto fixed top-[64px] right-5 sm:right-8 flex items-center gap-4 text-xs">
        <span className="font-mono text-ink-secondary tabular-nums">
          {activeMembers.length} active {activeMembers.length === 1 ? 'collaborator' : 'collaborators'}
        </span>
        {!isActiveMember && !isPendingMember ? (
          <button
            type="button"
            onClick={() => {
              if (!isSignedIn) onRequireSignIn();
              else onSelect({ zone: 'core', entityType: 'none', entityId: null });
            }}
            className="h-8 px-3 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Request to join</span>
          </button>
        ) : null}
      </div>

      {/* SELECTED COLLABORATOR FLOATING CARD (directly above constellation) */}
      {selectedMember ? (
        <section
          aria-label={selectedMember.displayName}
          data-testid="sanctuary-inspector"
          className="pointer-events-auto fixed left-4 sm:left-1/2 sm:-translate-x-1/2 right-4 sm:right-auto bottom-[268px] w-auto sm:w-[min(500px,88vw)] p-5 border border-line-strong/60 text-ink space-y-4"
          style={{ backgroundColor: 'rgba(10, 6, 17, 0.94)' }}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <MemberAvatar name={selectedMember.displayName} size="lg" />
              <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-ink truncate">
                  {selectedMember.displayName}
                </h2>
                <p className="text-xs font-mono text-ink-muted">
                  <span className="text-accent capitalize">{selectedMember.role}</span>
                  <span className="mx-1.5 opacity-40">·</span>
                  <span>@{selectedMember.username}</span>
                  <span className="mx-1.5 opacity-40">·</span>
                  <span>Joined {formatShortDate(selectedMember.joinedAt)}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSelect({ zone: 'team', entityType: 'none', entityId: null })}
              aria-label="Close collaborator detail"
              className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-ink-secondary leading-relaxed">
            {getRoleResponsibilityHint(selectedMember.role)}
          </p>

          {selectedMember.skills.length > 0 ? (
            <p className="text-[11.5px] font-mono text-ink-muted">
              {selectedMember.skills.slice(0, 6).join(' · ')}
            </p>
          ) : null}

          <div className="pt-3 border-t border-line/70 space-y-2">
            <p className="text-[11.5px] font-medium text-ink-muted">
              Assigned tasks ({selectedTasks.length})
            </p>
            {selectedTasks.length === 0 ? (
              <p className="text-xs text-ink-muted/80">No tasks currently assigned.</p>
            ) : (
              <ul className="space-y-1.5">
                {selectedTasks.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => onSelect({ zone: 'tasks', entityType: 'task', entityId: t.id })}
                      className="w-full text-left flex items-center justify-between gap-2 text-xs text-ink hover:text-accent cursor-pointer"
                    >
                      <span className="truncate">{t.title}</span>
                      <span className="font-mono text-[10.5px] text-ink-muted shrink-0">
                        {formatTaskStatusLabel(t.status)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end">
            <Link
              to={`/u/${encodeURIComponent(selectedMember.username)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-ink"
            >
              <span>View full profile</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      ) : null}

      {/* LOWER HORIZON — Radial Collaboration Constellation Map (Desktop SVG + Clean Mobile Strip) */}
      <section
        aria-label="Team collaboration map"
        className="pointer-events-auto fixed left-0 right-0 bottom-[52px] border-t border-line/70 px-5 sm:px-8 py-4"
        style={{ background: 'linear-gradient(to top, rgba(7,5,12,0.96) 0%, rgba(9,6,15,0.86) 100%)' }}
      >
        {/* Desktop relational SVG orbit map */}
        <div className="hidden md:flex justify-center max-w-[960px] mx-auto">
          <div className="relative w-full max-w-[780px] h-[190px]">
            <svg viewBox="0 0 780 190" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
              <ellipse cx="390" cy="152" rx="258" ry="104" fill="none" stroke="rgba(216,210,226,0.14)" strokeDasharray="3 5" />
              {memberConnections.map(({ member, x, y }) => {
                const active = selectedMember?.id === member.id;
                return (
                  <line
                    key={member.id}
                    x1="390"
                    y1="152"
                    x2={x}
                    y2={y}
                    stroke={active ? 'rgba(168,85,247,0.9)' : 'rgba(216,210,226,0.24)'}
                    strokeWidth={active ? 1.8 : 1}
                  />
                );
              })}
              <circle cx="390" cy="152" r="3.5" fill="rgba(168,85,247,0.85)" />
            </svg>

            {/* Center Project Hub Anchor */}
            <div className="absolute left-1/2 top-[168px] -translate-x-1/2 text-center pointer-events-none">
              <p className="font-mono text-[10.5px] text-accent whitespace-nowrap">
                {project.name}
              </p>
            </div>

            {/* Interactive Collaborator Nodes */}
            {memberConnections.map(({ member, x, y, assignedTasks }) => {
              const active = selectedMember?.id === member.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => onSelect({ zone: 'team', entityType: 'member', entityId: member.id })}
                  style={{ left: `${(x / 780) * 100}%`, top: `${(y / 190) * 100}%` }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-2 px-3 py-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-accent bg-accent/20 text-ink'
                      : 'border-line hover:border-line-strong bg-canvas/95 text-ink-secondary hover:text-ink'
                  }`}
                >
                  <MemberAvatar name={member.displayName} size="sm" />
                  <span className="text-left leading-tight">
                    <span className="block text-xs font-medium text-ink">{member.displayName}</span>
                    <span className="block font-mono text-[10px] text-ink-muted">
                      <span className="capitalize">{member.role}</span>
                      {assignedTasks.length > 0 ? ` · ${assignedTasks.length} ${assignedTasks.length === 1 ? 'task' : 'tasks'}` : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile horizontal collaborator strip */}
        <div className="flex md:hidden items-center gap-2.5 overflow-x-auto no-scrollbar py-1">
          {memberConnections.map(({ member, assignedTasks }) => {
            const active = selectedMember?.id === member.id;
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => onSelect({ zone: 'team', entityType: 'member', entityId: member.id })}
                className={`flex items-center gap-2.5 px-3 py-2 border shrink-0 cursor-pointer ${
                  active ? 'border-accent bg-accent/20' : 'border-line bg-canvas/85'
                }`}
              >
                <MemberAvatar name={member.displayName} size="sm" />
                <div className="text-left">
                  <p className="text-xs font-medium text-ink whitespace-nowrap">{member.displayName}</p>
                  <p className="font-mono text-[10px] text-ink-muted capitalize whitespace-nowrap">
                    {member.role}
                    {assignedTasks.length > 0 ? ` · ${assignedTasks.length}` : ''}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
