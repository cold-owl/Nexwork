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
    <section className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Engineering Topic Channels</h2>
        <span className="font-mono text-[11px] text-ink-muted">{signedIn ? `${subs.length} subscribed` : 'Sign in to subscribe'}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {COMMUNITY_TOPIC_CHANNELS.map((topic) => {
          const active = subs.includes(topic.slug);
          return (
            <button
              key={topic.slug}
              type="button"
              disabled={!signedIn}
              onClick={() => toggle(topic.slug)}
              className={`rounded-md border px-3 py-2 text-left transition-colors ${
                active ? 'border-ink bg-canvas-subtle' : 'border-line bg-canvas hover:border-line-strong'
              } disabled:opacity-75`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">{topic.label}</span>
                {active ? <span className="font-mono text-[10px] text-ink">Subscribed</span> : null}
              </div>
              <p className="mt-0.5 text-[11px] text-ink-muted line-clamp-1">{topic.description}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
