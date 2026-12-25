import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { COMMUNITY_TOPIC_CHANNELS } from '../../lib/v3CommunityMentorship';

export function CommunityTopicBar({ signedIn }: { signedIn: boolean }) {
  const [subs, setSubs] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!signedIn) return;
    try {
      const res = await apiRequest<{ topics: string[] }>('/api/community/topics/subscriptions');
      setSubs(res.topics);
    } catch {
      setSubs([]);
    }
  }, [signedIn]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (topicSlug: string) => {
    if (!signedIn) return;
    try {
      const res = await apiRequest<{ topics: string[] }>('/api/community/topics/subscriptions', {
        method: 'POST',
        body: JSON.stringify({ topicSlug }),
      });
      setSubs(res.topics);
    } catch {
      // ignore if migration pending
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-line">
        <h2 className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">Topic channels</h2>
        <span className="font-mono text-[11px] text-ink-muted">
          {signedIn ? `${subs.length} active` : 'Read-only'}
        </span>
      </div>
      <div className="divide-y divide-line">
        {COMMUNITY_TOPIC_CHANNELS.map((topic) => {
          const active = subs.includes(topic.slug);
          return (
            <button
              key={topic.slug}
              type="button"
              disabled={!signedIn}
              onClick={() => toggle(topic.slug)}
              className={`w-full py-2.5 text-left transition-colors ${
                active ? 'text-ink' : 'text-ink-secondary hover:text-ink'
              } disabled:opacity-75 cursor-pointer disabled:cursor-default`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-medium ${active ? 'text-accent' : 'text-ink'}`}>
                  {topic.label}
                </span>
                {active ? <span className="font-mono text-[10px] text-accent">Subscribed</span> : null}
              </div>
              <p className="mt-0.5 text-[11px] text-ink-muted line-clamp-1">{topic.description}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
