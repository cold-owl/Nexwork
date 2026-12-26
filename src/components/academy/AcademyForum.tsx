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
    <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-[#f1f0f7]">Discussion Forum</h3>
          <p className="text-[11px] text-[#9da7cb]">
            Real learner questions and answers. AI-assisted replies are clearly labeled.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowComposer((v) => !v)}
          disabled={!signedIn}
          className="border border-[#c4b5fd]/60 bg-[#32295e] px-2.5 py-1.5 text-xs font-medium text-[#f1f0f7] hover:bg-[#3f3376] disabled:opacity-45"
        >
          {showComposer ? 'Close form' : signedIn ? 'Ask Question' : 'Sign in to post'}
        </button>
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#7d87ab]" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              onSearch(e.target.value);
            }}
            placeholder="Search questions or tags…"
            className="w-full border border-white/12 bg-[#0b0e1b] py-1.5 pl-8 pr-3 text-xs text-[#f1f0f7] placeholder:text-[#6f789a] focus:border-[#a78bfa] focus:outline-none"
          />
        </div>
      </div>

      {showComposer && signedIn && (
        <form onSubmit={(e) => void submitQuestion(e)} className="space-y-2 border border-white/12 bg-[#0d101f] p-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Question title (min 5 chars)"
            className="w-full border border-white/12 bg-[#14182e] px-3 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            placeholder="Describe what you tried, what happened, and what you expected (min 10 chars)"
            className="w-full border border-white/12 bg-[#14182e] px-3 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
          />
          <input
            type="text"
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="Tags (comma separated, e.g. python, loops)"
            className="w-full border border-white/12 bg-[#14182e] px-3 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
          />
          <button
            type="submit"
            className="border border-[#c4b5fd]/60 bg-[#3a2f6e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#493b88]"
          >
            Post Question
          </button>
        </form>
      )}

      {posts.length === 0 ? (
        <div className="border border-white/8 bg-[#0b0e1b] p-4 text-xs text-[#9da7cb]">
          No questions posted yet. Start the first real discussion for your cohort—no synthetic posts are seeded here.
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => (
            <article key={post.id} className="space-y-2 border border-white/10 bg-[#0d101f] p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-[#f1f0f7]">{post.title}</h4>
                  <p className="mt-0.5 text-[10px] font-mono text-[#8f99bd]">
                    {post.authorName} · {post.replies.length} replies
                    {post.tags.length > 0 ? ` · ${post.tags.join(', ')}` : ''}
                  </p>
                </div>
                {signedIn && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === post.id}
                      onClick={() => {
                        setBusyId(post.id);
                        void onAiAssist(post.id).finally(() => setBusyId(null));
                      }}
                      className="inline-flex items-center gap-1 border border-white/12 px-2 py-1 text-[10px] text-[#c4b5fd] hover:border-[#a78bfa]"
                    >
                      <Sparkles className="h-3 w-3" />
                      AI reply
                    </button>
                    <button
                      type="button"
                      onClick={() => void onReportPost(post.id, 'Flagged for moderation review')}
                      aria-label="Report question"
                      className="border border-white/10 p-1 text-[#8f99bd] hover:text-[#fca5a5]"
                    >
                      <Flag className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>

              <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#c6cde4]">{post.body}</p>

              {post.replies.length > 0 && (
                <div className="space-y-1.5 border-t border-white/10 pt-2">
                  {post.replies.map((r) => {
                    const accepted = post.acceptedReplyId === r.id;
                    return (
                      <div
                        key={r.id}
                        className={`border p-2 text-xs ${
                          accepted
                            ? 'border-[#86efac]/45 bg-[#10251c]'
                            : 'border-white/8 bg-[#121629]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-[#a7b0cf]">
                            {r.isAi ? 'AI · ' : ''}
                            {r.authorName}
                            {accepted ? ' · Accepted' : ''}
                          </span>
                          {signedIn && currentUserId === post.authorUserId && !accepted && (
                            <button
                              type="button"
                              onClick={() => void onAcceptReply(post.id, r.id)}
                              className="inline-flex items-center gap-1 text-[10px] text-[#86efac] hover:underline"
                            >
                              <Check className="h-3 w-3" />
                              Accept
                            </button>
                          )}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[#d5daf0]">{r.body}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {signedIn && (
                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={replyDrafts[post.id] ?? ''}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                    placeholder="Write a helpful reply…"
                    className="min-w-0 flex-1 border border-white/12 bg-[#14182e] px-2.5 py-1 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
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
                    className="inline-flex items-center gap-1 border border-white/15 bg-[#1b203b] px-2.5 py-1 text-[11px] text-[#f1f0f7] hover:border-[#a78bfa]"
                  >
                    <MessageSquare className="h-3 w-3" />
                    Reply
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
