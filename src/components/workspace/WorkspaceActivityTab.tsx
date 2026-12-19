import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectDetail } from '../../types/domain';
import { formatRelativeDate, formatShortDate } from '../../lib/format';
import { EmptyState } from '../ui/StateViews';
import { MemberAvatar, formatActivityActionLabel } from './workspaceTypes';

export function WorkspaceActivityTab({ project }: { project: ProjectDetail }) {
  const [actionFilter, setActionFilter] = useState<string>('all');

  const actionTypes = useMemo(() => {
    const seen = new Set<string>();
    for (const item of project.activity) {
      seen.add(item.action);
    }
    return [...seen];
  }, [project.activity]);

  const filtered = useMemo(
    () =>
      actionFilter === 'all'
        ? project.activity
        : project.activity.filter((item) => item.action === actionFilter),
    [project.activity, actionFilter],
  );

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Activity timeline</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Recorded project events including team updates, tasks, milestones, discussions, and contributions.
          </p>
        </div>

        {actionTypes.length > 1 ? (
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            aria-label="Filter activity by event type"
            className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary self-start sm:self-auto"
          >
            <option value="all">All events ({project.activity.length})</option>
            {actionTypes.map((action) => (
              <option key={action} value={action}>
                {formatActivityActionLabel(action)}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {project.activity.length === 0 ? (
        <EmptyState
          title="No recorded activity yet"
          description="As the team adds tasks, creates milestones, posts discussions, and reviews contributions, events will appear here."
        />
      ) : (
        <ol className="border-t border-line divide-y divide-line">
          {filtered.map((item) => (
            <li key={item.id} className="py-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <MemberAvatar name={item.actorName} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm text-ink-secondary leading-relaxed">
                    <Link
                      to={`/u/${item.actorUsername}`}
                      className="font-medium text-ink hover:text-accent transition-colors"
                    >
                      {item.actorName}
                    </Link>{' '}
                    {item.summary}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-ink-muted">
                    {formatActivityActionLabel(item.action)} &middot; {formatShortDate(item.createdAt)}
                  </p>
                </div>
              </div>
              <time
                dateTime={item.createdAt}
                className="font-mono text-xs text-ink-muted shrink-0 tabular-nums"
              >
                {formatRelativeDate(item.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
