import { type FormEvent, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  ExternalLink,
  MessageSquare,
  Share2,
  UserPlus,
  X,
} from 'lucide-react';
import type { ProjectDetail, ProjectMember } from '../../../types/domain';
import type { SanctuarySelection } from '../../../lib/projectSanctuary';
import { formatRelativeDate, formatShortDate } from '../../../lib/format';
import { formatActivityActionLabel, formatMilestoneStatusLabel } from '../workspaceTypes';
import { safeHref } from '../../../lib/security/safeExternalUrl';
import { Button } from '../../ui/Button';

interface SanctuaryCoreViewProps {
  project: ProjectDetail;
  docsCount: number;
  activeMembers: ProjectMember[];
  isSignedIn: boolean;
  isActiveMember: boolean;
  isPendingMember: boolean;
  busyAction: string | null;
  onSelect: (next: SanctuarySelection) => void;
  onBookmark: () => void;
  onShare: () => void;
  onJoinSubmit: (message: string, skills: string) => Promise<boolean>;
  onWithdrawJoin: () => Promise<void>;
  onRequireSignIn: () => void;
}

export function SanctuaryCoreView({
  project,
  docsCount,
  activeMembers,
  isSignedIn,
  isActiveMember,
  isPendingMember,
  busyAction,
  onSelect,
  onBookmark,
  onShare,
  onJoinSubmit,
  onWithdrawJoin,
  onRequireSignIn,
}: SanctuaryCoreViewProps) {
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMsg, setJoinMsg] = useState('');
  const [joinSkills, setJoinSkills] = useState('');

  const tasksCompleted = project.tasks.filter((t) => t.status === 'completed').length;
  const tasksTotal = project.tasks.length;
  const progressPct = tasksTotal > 0 ? Math.round((tasksCompleted / tasksTotal) * 100) : 0;
  const activeMilestones = project.milestones.filter((m) => m.status !== 'completed').slice(0, 2);
  const displayMilestones = activeMilestones.length > 0 ? activeMilestones : project.milestones.slice(0, 2);
  const recentActivity = project.activity.slice(0, 3);
  const openTasksCount = project.tasks.filter((t) => t.status === 'open').length;
  const healthLabel =
    project.archivedAt
      ? 'Archived'
      : project.acceptingContributors
        ? 'Accepting contributors'
        : 'Focused team';

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between lg:block"
      data-testid="sanctuary-core-view"
    >
      {/* Subtle unboxed atmospheric vignettes keep open typography legible over distant 3D highways */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 left-0 w-[min(460px,92vw)]"
        style={{ background: 'linear-gradient(to right, rgba(6,4,10,0.78) 0%, rgba(6,4,10,0.34) 58%, transparent 100%)' }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:block fixed inset-y-0 right-0 w-[380px]"
        style={{ background: 'linear-gradient(to left, rgba(6,4,10,0.84) 0%, rgba(6,4,10,0.42) 56%, transparent 100%)' }}
      />

      {/* LEFT HORIZON — Sculptural Identity Masthead (unboxed, breathing around 3D monument) */}
      <section
        aria-label="Project identity"
        className="pointer-events-none fixed top-[96px] sm:top-[104px] left-5 sm:left-10 right-5 sm:right-auto max-w-[360px] space-y-4"
      >
        <div className="space-y-2">
          <p
            className="text-xs text-ink-muted tracking-[0.02em]"
            style={{ textShadow: '0 1px 12px rgba(6,4,10,0.96)' }}
          >
            <span className="capitalize text-accent">{project.maturityLevel}</span>
            <span className="mx-2 opacity-40" aria-hidden="true">·</span>
            <span>{project.category}</span>
            <span className="mx-2 opacity-40" aria-hidden="true">·</span>
            <span>{healthLabel}</span>
          </p>

          <h1
            className="font-display font-semibold text-ink tracking-[-0.032em] leading-[1.03] [text-wrap:balance]"
            style={{
              fontSize: 'clamp(2.05rem, 3.6vw, 3.35rem)',
              textShadow: '0 3px 28px rgba(6,4,10,0.95)',
            }}
          >
            {project.name}
          </h1>

          {project.shortDescription ? (
            <p
              className="text-sm leading-relaxed text-ink-secondary max-w-[330px]"
              style={{ textShadow: '0 1px 16px rgba(6,4,10,0.95)' }}
            >
              {project.shortDescription}
            </p>
          ) : null}
        </div>

        {/* Clean single-line action row directly in space */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-3 pt-1">
          {!isActiveMember && !isPendingMember ? (
            <button
              type="button"
              onClick={() => {
                if (!isSignedIn) onRequireSignIn();
                else setJoinOpen((v) => !v);
              }}
              className="h-9 px-4 inline-flex items-center gap-2 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Join project</span>
            </button>
          ) : isPendingMember ? (
            <button
              type="button"
              onClick={onWithdrawJoin}
              disabled={busyAction === 'withdraw'}
              className="h-9 px-3 text-xs font-medium text-ink-secondary hover:text-ink border-b border-line-strong cursor-pointer whitespace-nowrap shrink-0"
            >
              Request pending · Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSelect({ zone: 'tasks', entityType: 'none', entityId: null })}
              className="h-9 px-4 inline-flex items-center gap-2 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Open tasks</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onBookmark}
            disabled={busyAction === 'bookmark'}
            aria-label={project.isBookmarked ? 'Remove bookmark' : 'Bookmark project'}
            className={`h-9 px-2 inline-flex items-center gap-1.5 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              project.isBookmarked ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Bookmark
              className="w-3.5 h-3.5"
              aria-hidden="true"
              fill={project.isBookmarked ? 'currentColor' : 'none'}
            />
            <span className="hidden sm:inline">{project.isBookmarked ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={onShare}
            aria-label="Share project link"
            className="h-9 px-2 inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>

        {/* Inline join form anchored cleanly beneath masthead */}
        {joinOpen ? (
          <form
            onSubmit={async (e: FormEvent) => {
              e.preventDefault();
              const ok = await onJoinSubmit(joinMsg, joinSkills);
              if (ok) {
                setJoinOpen(false);
                setJoinMsg('');
                setJoinSkills('');
              }
            }}
            className="pointer-events-auto mt-3 p-4 border border-line space-y-2.5 max-w-[330px]"
            style={{ backgroundColor: 'rgba(10, 6, 17, 0.94)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink">Request to join team</span>
              <button
                type="button"
                onClick={() => setJoinOpen(false)}
                aria-label="Close join form"
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              value={joinSkills}
              onChange={(e) => setJoinSkills(e.target.value)}
              placeholder="Skills (e.g. TypeScript, WebGL, Docs)"
              className="w-full h-9 px-2.5 text-xs bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
            <textarea
              value={joinMsg}
              onChange={(e) => setJoinMsg(e.target.value)}
              placeholder="How you would like to contribute..."
              rows={2}
              className="w-full p-2.5 text-xs bg-canvas border border-line text-ink resize-none focus:outline-none focus:border-accent"
            />
            <Button type="submit" size="sm" variant="primary" disabled={busyAction === 'join'}>
              Send request
            </Button>
          </form>
        ) : null}

        {/* Technologies inline metadata — zero pills */}
        {project.technologies.length > 0 ? (
          <p
            className="hidden sm:block pt-2 text-[11.5px] font-mono text-ink-muted/85"
            style={{ textShadow: '0 1px 10px rgba(6,4,10,0.96)' }}
          >
            {project.technologies.slice(0, 5).join(' · ')}
          </p>
        ) : null}
      </section>

      {/* RIGHT HORIZON — Unboxed Living Status, Milestones, Activity & Resources */}
      <aside
        aria-label="Project live summary"
        className="pointer-events-none hidden lg:flex fixed top-[104px] right-10 w-[268px] flex-col gap-7 text-right"
      >
        {/* Real Completion Readout — monumental numeral directly over open space */}
        <div className="pointer-events-auto space-y-2">
          <button
            type="button"
            onClick={() => onSelect({ zone: 'tasks', entityType: 'none', entityId: null })}
            className="group inline-flex flex-col items-end cursor-pointer"
          >
            <span
              className="font-display text-5xl font-semibold tracking-[-0.04em] text-ink tabular-nums leading-none group-hover:text-accent transition-colors"
              style={{ textShadow: '0 2px 22px rgba(6,4,10,0.96)' }}
            >
              {progressPct}%
            </span>
            <span
              className="mt-2 text-xs text-ink-secondary tabular-nums"
              style={{ textShadow: '0 1px 10px rgba(6,4,10,0.96)' }}
            >
              {tasksCompleted} of {tasksTotal} tasks completed
              {openTasksCount > 0 ? ` · ${openTasksCount} open` : ''}
            </span>
          </button>
          <div className="w-full h-[2px] bg-line/70 overflow-hidden" aria-hidden="true">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Active Milestones — direct jumps to 3D Roadmap arches */}
        {displayMilestones.length > 0 ? (
          <div className="pointer-events-auto space-y-2">
            <p
              className="text-[11px] font-medium text-ink-muted"
              style={{ textShadow: '0 1px 10px rgba(6,4,10,0.96)' }}
            >
              Milestones
            </p>
            <ul className="space-y-2.5">
              {displayMilestones.map((ms) => (
                <li key={ms.id}>
                  <button
                    type="button"
                    onClick={() => onSelect({ zone: 'roadmap', entityType: 'milestone', entityId: ms.id })}
                    className="group text-right w-full cursor-pointer"
                  >
                    <p
                      className="text-[13px] font-medium text-ink group-hover:text-accent transition-colors leading-snug"
                      style={{ textShadow: '0 1px 12px rgba(6,4,10,0.96)' }}
                    >
                      {ms.title}
                    </p>
                    <p
                      className="text-[11px] font-mono text-ink-muted mt-0.5 tabular-nums"
                      style={{ textShadow: '0 1px 10px rgba(6,4,10,0.96)' }}
                    >
                      {formatMilestoneStatusLabel(ms.status)}
                      {ms.dueDate ? ` · ${formatShortDate(ms.dueDate)}` : ''}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Recent Real Activity */}
        {recentActivity.length > 0 ? (
          <div className="pointer-events-auto space-y-2">
            <button
              type="button"
              onClick={() => onSelect({ zone: 'activity', entityType: 'none', entityId: null })}
              className="text-[11px] font-medium text-ink-muted hover:text-ink transition-colors cursor-pointer"
              style={{ textShadow: '0 1px 10px rgba(6,4,10,0.96)' }}
            >
              Recent activity
            </button>
            <ul className="space-y-2">
              {recentActivity.map((entry) => (
                <li
                  key={entry.id}
                  className="text-[11.5px] leading-snug text-ink-secondary"
                  style={{ textShadow: '0 1px 12px rgba(6,4,10,0.96)' }}
                >
                  <span>{formatActivityActionLabel(entry.action)}</span>
                  <span className="ml-1.5 font-mono text-[10.5px] text-ink-muted tabular-nums">
                    {formatRelativeDate(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Project Resources — direct spatial jumps */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5 pt-2 border-t border-line/60">
          <button
            type="button"
            onClick={() => onSelect({ zone: 'knowledge', entityType: 'none', entityId: null })}
            className="inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-accent transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Documentation · {docsCount}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelect({ zone: 'discussions', entityType: 'none', entityId: null })}
            className="inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-accent transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Discussions · {project.discussions.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelect({ zone: 'team', entityType: 'none', entityId: null })}
            className="text-xs text-ink-secondary hover:text-accent transition-colors cursor-pointer tabular-nums"
          >
            {activeMembers.length} {activeMembers.length === 1 ? 'collaborator' : 'collaborators'}
          </button>
          {safeHref(project.repositoryUrl) ? (
            <a
              href={safeHref(project.repositoryUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-accent transition-colors"
            >
              <span>Source repository</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
