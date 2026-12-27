import { useState } from 'react';
import { Check, Flag, MessageSquare, Search, Sparkles } from 'lucide-react';
import type { AcademyForumPostRecord } from '../../lib/academy';

interface AcademyForumProps {
  posts: AcademyForumPostRecord[];
  signedIn: boolean;
  currentUserId: string | null;
  onSearch: (q: string) => void;
  onCreatePost: (payload: { title: string; body: string; tags: string[] }) => Promise<void>;
  onReply: (postId: string, body: string) => Promise<void>;
  onAiAssist: (postId: string) => Promise<void>;
  onAcceptReply: (postId: string, replyId: string) => Promise<void>;
  onReportPost: (postId: string, reason: string) => Promise<void>;
}

export function AcademyForum({
  posts,
  signedIn,
  currentUserId,
  onSearch,
  onCreatePost,
  onReply,
  onAiAssist,
  onAcceptReply,
  onReportPost,
}: AcademyForumProps) {
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [showComposer, setShowComposer] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const submitQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signedIn || title.trim().length < 5 || body.trim().length < 10) return;
    await onCreatePost({
      title: title.trim(),
      body: body.trim(),
      tags: tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 5),
    });
    setTitle('');
    setBody('');
    setTagsRaw('');
    setShowComposer(false);
  };

  return (
    <section
      aria-label="Commons Bulletin Board"
      className="relative space-y-4 rounded-sm border-[3px] border-[#7d5b3e]/75 bg-[#ece1c9]/55 dark:bg-[#22263a]/55 p-4 sm:p-5 shadow-[inset_0_2px_12px_rgba(34,28,51,0.1)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b-2 border-[#7d5b3e]/45">
        <div>
          <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73]">
            Commons Notice Board
          </p>
          <h3 className="font-display text-lg font-bold tracking-[-0.02em] text-ink">Discussion Forum</h3>
          <p className="text-[11.5px] text-ink-muted">
            Real learner questions and answers. AI-assisted replies are clearly labeled.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowComposer((v) => !v)}
          disabled={!signedIn}
          className="min-h-[38px] rounded bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white disabled:opacity-45 cursor-pointer"
        >
          {showComposer ? 'Close form' : signedIn ? 'Pin a Question' : 'Sign in to post'}
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-0 top-2.5 h-3.5 w-3.5 text-ink-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onSearch(e.target.value);
          }}
          placeholder="Search pinned notes or tags…"
          className="nocturne-field w-full py-2 pl-6 pr-3 text-xs text-ink placeholder:text-ink-muted"
        />
      </div>

      {showComposer && signedIn && (
        <form onSubmit={(e) => void submitQuestion(e)} className="space-y-3 rounded-[2px] border border-[#7d5b3e]/45 bg-[var(--canvas)]/85 p-4 shadow-[2px_3px_0_rgba(34,28,51,0.12)]">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Question title (min 5 chars)"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            placeholder="Describe what you tried, what happened, and what you expected (min 10 chars)"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
          <input
            type="text"
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="Tags (comma separated, e.g. python, loops)"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
          <button
            type="submit"
            className="min-h-[38px] rounded bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white cursor-pointer"
          >
            Pin Note
          </button>
        </form>
      )}

      {posts.length === 0 ? (
        <div className="relative mx-auto max-w-lg rounded-[2px] border border-[#7d5b3e]/35 bg-[var(--canvas)]/75 px-5 py-4 text-center shadow-[2px_2px_0_rgba(34,28,51,0.08)]">
          <span className="pointer-events-none absolute -top-1.5 left-1/2 -translate-x-1/2 h-3 w-3 rounded-full bg-[#c76f2d] border border-[#221c33]/40" />
          <p className="text-xs text-ink-secondary">
            No notices pinned yet. Start the first real discussion for your cohort—no synthetic posts are seeded here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <article
              key={post.id}
              className="relative space-y-3 rounded-[2px] border border-[#7d5b3e]/40 bg-[var(--canvas)]/85 p-4 pt-5 shadow-[2px_3px_0_rgba(34,28,51,0.1)]"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-1.5 left-1/2 -translate-x-1/2 h-3 w-3 rounded-full bg-[#c76f2d] border border-[#221c33]/45"
              />
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-[13px] font-bold text-ink">{post.title}</h4>
                  <p className="mt-0.5 text-[10.5px] font-mono font-semibold text-ink-muted">
                    {post.authorName} · {post.replies.length} replies
                    {post.tags.length > 0 ? ` · ${post.tags.join(', ')}` : ''}
                  </p>
                </div>
                {signedIn && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busyId === post.id}
                      onClick={() => {
                        setBusyId(post.id);
                        void onAiAssist(post.id).finally(() => setBusyId(null));
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] font-bold text-accent hover:underline cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      AI reply
                    </button>
                    <button
                      type="button"
                      onClick={() => void onReportPost(post.id, 'Flagged for moderation review')}
                      aria-label="Report question"
                      className="text-ink-muted hover:text-danger cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary max-w-[68ch]">{post.body}</p>

              {post.replies.length > 0 && (
                <div className="pl-4 divide-y divide-[#7d5b3e]/20 border-l-2 border-[#7d5b3e]/40 pt-1">
                  {post.replies.map((r) => {
                    const accepted = post.acceptedReplyId === r.id;
                    return (
                      <div key={r.id} className="py-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`font-mono text-[10px] font-bold ${accepted ? 'text-ok' : 'text-ink-muted'}`}>
                            {r.isAi ? 'AI · ' : ''}
                            {r.authorName}
                            {accepted ? ' · Accepted' : ''}
                          </span>
                          {signedIn && currentUserId === post.authorUserId && !accepted && (
                            <button
                              type="button"
                              onClick={() => void onAcceptReply(post.id, r.id)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-ok hover:underline cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              Accept
                            </button>
                          )}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-ink">{r.body}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {signedIn && (
                <div className="flex gap-3 items-center pt-1">
                  <input
                    type="text"
                    value={replyDrafts[post.id] ?? ''}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                    placeholder="Write a helpful reply slip…"
                    className="nocturne-field min-w-0 flex-1 py-1.5 text-xs text-ink placeholder:text-ink-muted"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const text = (replyDrafts[post.id] ?? '').trim();
                      if (text.length < 2) return;
                      void onReply(post.id, text).then(() => {
                        setReplyDrafts((prev) => ({ ...prev, [post.id]: '' }));
                      });
                    }}
                    className="inline-flex items-center gap-1 border-b border-[var(--sketch-outline)]/45 hover:border-accent py-1 text-[11px] font-bold text-ink hover:text-accent cursor-pointer"
                  >
                    <MessageSquare className="h-3 w-3 text-accent" />
                    Reply
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
