import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../services/api';

interface CollaboratorSuggestion {
  user: { id: string; username: string; displayName: string; presence: string };
  matchedTech: string[];
  matchedRoles: string[];
  reasons: string[];
}

interface LinkedSpace {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export function ProjectCollaboratorsPanel({ projectSlug }: { projectSlug: string }) {
  const [suggestions, setSuggestions] = useState<CollaboratorSuggestion[]>([]);
  const [spaces, setSpaces] = useState<LinkedSpace[]>([]);

  useEffect(() => {
    apiRequest<{ suggestions: CollaboratorSuggestion[]; linkedSpaces: LinkedSpace[] }>(
      `/api/network/projects/${projectSlug}/collaborators`,
    )
      .then((res) => {
        setSuggestions(res.suggestions);
        setSpaces(res.linkedSpaces);
      })
      .catch(() => {
        setSuggestions([]);
        setSpaces([]);
      });
  }, [projectSlug]);

  if (suggestions.length === 0 && spaces.length === 0) return null;

  return (
    <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Recommended collaborators &amp; Spaces</h3>
        <Link to="/network?tab=discover" className="text-xs text-accent hover:underline">
          Open Network
        </Link>
      </div>
      {suggestions.length > 0 ? (
        <ul className="divide-y divide-line text-xs">
          {suggestions.slice(0, 4).map((s) => (
            <li key={s.user.id} className="py-2.5 flex flex-col gap-0.5">
              <div className="flex items-center justify-between">
                <Link to={`/u/${s.user.username}`} className="font-semibold text-ink hover:text-accent">
                  {s.user.displayName} <span className="font-mono font-normal text-ink-muted">@{s.user.username}</span>
                </Link>
              </div>
              <p className="text-ink-secondary">{s.reasons.join(' ')}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {spaces.length > 0 ? (
        <div className="pt-3 border-t border-line space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">Related community Spaces</p>
          <div className="flex flex-wrap gap-2">
            {spaces.map((sp) => (
              <Link key={sp.id} to="/network?tab=spaces" className="rounded border border-line bg-canvas-subtle px-2.5 py-1 text-xs text-ink hover:border-line-strong">
                #{sp.name}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
