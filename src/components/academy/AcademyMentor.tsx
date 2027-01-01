import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronUp, Loader2, RefreshCw, Send, Sparkles } from 'lucide-react';
import type { MentorMessageRecord } from '../../lib/academy';
import {
  MENTOR_CODE_MAX_CHARS,
  MENTOR_PROMPT_MAX_CHARS,
  MENTOR_PROMPT_MIN_CHARS,
  MENTOR_VISIBLE_WINDOW_STEP,
  resolveMentorProviderStatus,
  sliceVisibleMentorWindow,
} from '../../lib/academyMentorHistory';

const MODES = [
  { id: 'explain', label: 'Explain Concept' },
  { id: 'step_by_step', label: 'Step-by-Step' },
  { id: 'debug', label: 'Debug Code' },
  { id: 'line_by_line', label: 'Line-by-Line' },
  { id: 'hint', label: 'Give Hint' },
  { id: 'review', label: 'Review Project' },
] as const;

type MentorMode = (typeof MODES)[number]['id'];

export type MentorHistoryLoadState = 'idle' | 'loading' | 'loaded' | 'error' | 'unauthorized';

export interface AcademyMentorAskResult {
  ok: boolean;
  ignored?: boolean;
  statusNote?: string | null;
  error?: string | null;
}

interface AcademyMentorProps {
  messages: MentorMessageRecord[];
  loadState: MentorHistoryLoadState;
  loadError: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  liveConfirmed: boolean;
  lastReplyFallback: boolean;
  lastStatusNote: string | null;
  aiConfigured: boolean;
  aiProviderLabel: string;
  aiModel: string | null;
  aiEndpointWarning: string | null;
  aiDiagnosticMessage?: string | null;
  signedIn: boolean;
  activeLessonId: string | null;
  activeLessonTitle: string | null;
  onAsk: (payload: {
    mode: MentorMode;
    prompt: string;
    code?: string;
    lessonId?: string | null;
  }) => Promise<AcademyMentorAskResult>;
  onLoadOlder: () => Promise<void> | void;
  onRetryLoad: () => Promise<void> | void;
}

function formatMessageTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function AcademyMentor({
  messages,
  loadState,
  loadError,
  hasMore,
  loadingOlder,
  olderError,
  liveConfirmed,
  lastReplyFallback,
  lastStatusNote,
  aiConfigured,
  aiProviderLabel,
  aiModel,
  aiEndpointWarning,
  aiDiagnosticMessage,
  signedIn,
  activeLessonId,
  activeLessonTitle,
  onAsk,
  onLoadOlder,
  onRetryLoad,
}: AcademyMentorProps) {
  const [mode, setMode] = useState<MentorMode>('explain');
  const [prompt, setPrompt] = useState('');
  const [codeSnippet, setCodeSnippet] = useState('');
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(MENTOR_VISIBLE_WINDOW_STEP);

  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const scrollAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const prevTailIdRef = useRef<string | null>(null);

  const { visibleMessages, hiddenCount } = useMemo(
    () => sliceVisibleMentorWindow(messages, visibleLimit),
    [messages, visibleLimit],
  );

  const providerStatus = useMemo(
    () =>
      resolveMentorProviderStatus({
        aiConfigured,
        aiProviderLabel,
        aiModel,
        aiDiagnosticMessage,
        liveConfirmed,
        lastReplyFallback,
        lastStatusNote,
      }),
    [aiConfigured, aiDiagnosticMessage, aiModel, aiProviderLabel, lastReplyFallback, lastStatusNote, liveConfirmed],
  );

  const tailId = visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1].id : null;

  useLayoutEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;

    if (scrollAnchorRef.current) {
      const delta = el.scrollHeight - scrollAnchorRef.current.scrollHeight;
      el.scrollTop = scrollAnchorRef.current.scrollTop + delta;
      scrollAnchorRef.current = null;
    } else if (tailId && tailId !== prevTailIdRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevTailIdRef.current = tailId;
  }, [tailId, visibleMessages.length]);

  const handleLoadOlderClick = () => {
    const el = transcriptRef.current;
    if (el) {
      scrollAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    }
    setVisibleLimit((prev) => prev + MENTOR_VISIBLE_WINDOW_STEP);
    void onLoadOlder();
  };

  const handleShowEarlierLoaded = () => {
    const el = transcriptRef.current;
    if (el) {
      scrollAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    }
    setVisibleLimit((prev) => prev + MENTOR_VISIBLE_WINDOW_STEP);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPrompt = prompt.trim();
    if (!signedIn || trimmedPrompt.length < MENTOR_PROMPT_MIN_CHARS) return;
    if (trimmedPrompt.length > MENTOR_PROMPT_MAX_CHARS) {
      setError(`Question must be ${MENTOR_PROMPT_MAX_CHARS} characters or fewer.`);
      return;
    }
    const trimmedCode = codeSnippet.trim();
    if (trimmedCode.length > MENTOR_CODE_MAX_CHARS) {
      setError(`Code snippet must be ${MENTOR_CODE_MAX_CHARS} characters or fewer.`);
      return;
    }
    setSending(true);
    setNote(null);
    setError(null);
    try {
      const outcome = await onAsk({
        mode,
        prompt: trimmedPrompt,
        code: trimmedCode || undefined,
        lessonId: activeLessonId,
      });
      if (outcome.ignored) {
        return;
      }
      if (outcome.ok) {
        setPrompt('');
        if (outcome.statusNote) setNote(outcome.statusNote);
      } else {
        setError(outcome.error || 'Unable to reach AI Mentor right now.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Mentor right now.');
    } finally {
      setSending(false);
    }
  };

  const statusToneClass =
    providerStatus.state === 'confirmed_available'
      ? 'border-emerald-700/45 bg-emerald-700/10 text-emerald-800 dark:text-emerald-300'
      : providerStatus.state === 'configured_unconfirmed'
        ? 'border-[#7d5b3e]/45 bg-[#7d5b3e]/10 text-[#6c4b2f] dark:text-[#e3c38f]'
        : 'border-amber/55 bg-amber/10 text-amber';

  return (
    <section
      aria-label="Consultation Booth Mentor Slate"
      className="relative rounded-sm border-2 border-[#7d5b3e]/75 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 pb-6 space-y-4 shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
      data-testid="academy-mentor-chamber"
      data-provider-state={providerStatus.state}
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      {/* Carved booth header plaque */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-[#7d5b3e]/45 pb-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Sparkles className="h-4 w-4 text-accent mt-1 shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73]">
                Consultation Alcove
              </p>
              <span
                className={`border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.08em] ${statusToneClass}`}
                data-testid="mentor-provider-badge"
              >
                {providerStatus.label}
              </span>
            </div>
            <h3 className="font-display text-lg font-bold tracking-[-0.02em] text-ink">AI Mentor Chamber</h3>
            <p className="text-[11.5px] text-ink-muted max-w-[68ch]">{providerStatus.detail}</p>
          </div>
        </div>
        {activeLessonTitle && (
          <span className="border-b border-[#7d5b3e]/45 pb-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
            Desk / {activeLessonTitle}
          </span>
        )}
      </div>

      {aiEndpointWarning && aiEndpointWarning !== providerStatus.detail && (
        <p className="border-b border-amber pb-2 text-[11px] font-medium text-amber">
          {aiEndpointWarning}
        </p>
      )}

      {/* Brass rail mode switches */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b-[3px] border-[#7d5b3e]/50 pb-1">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            aria-pressed={mode === m.id}
            className={`min-h-[34px] pb-1.5 text-[11.5px] font-bold cursor-pointer border-b-2 -mb-[4px] transition-colors ${
              mode === m.id
                ? 'border-accent text-accent'
                : 'border-transparent text-ink-secondary hover:text-ink'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Pinned transcript alcove */}
      {!signedIn || loadState === 'unauthorized' ? (
        <div
          className="border-y border-[#7d5b3e]/35 bg-[var(--canvas)]/45 px-3 py-4"
          data-testid="mentor-signed-out"
        >
          <p className="text-xs leading-relaxed text-ink-secondary max-w-[60ch]">
            Sign in to view your private AI Mentor conversation history and ask questions.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {loadState === 'error' && loadError && messages.length > 0 && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-y border-danger/55 bg-danger/10 px-3 py-2 text-xs text-ink"
              data-testid="mentor-history-inline-error"
            >
              <span className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger mt-0.5" />
                <span>{loadError}</span>
              </span>
              <button
                type="button"
                onClick={() => void onRetryLoad()}
                className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-accent hover:underline cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          <div
            ref={transcriptRef}
            aria-label="Mentor conversation transcript"
            aria-live="polite"
            aria-busy={loadState === 'loading' || loadingOlder}
            className="max-h-96 overflow-y-auto divide-y divide-[#7d5b3e]/25 pr-1"
            data-testid="mentor-transcript"
          >
            {hiddenCount > 0 && (
              <div className="flex items-center justify-center py-2 bg-[var(--canvas)]/35">
                <button
                  type="button"
                  onClick={handleShowEarlierLoaded}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-accent hover:underline cursor-pointer"
                  data-testid="mentor-show-earlier-loaded"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                  Show earlier loaded messages ({hiddenCount} hidden)
                </button>
              </div>
            )}

            {hiddenCount === 0 && hasMore && (
              <div className="flex flex-col items-center justify-center gap-1.5 py-2.5 bg-[var(--canvas)]/35">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={handleLoadOlderClick}
                  className="inline-flex items-center gap-1.5 border border-[#7d5b3e]/50 bg-[var(--surface-vellum)]/80 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-ink hover:border-accent hover:text-accent disabled:opacity-55 cursor-pointer"
                  data-testid="mentor-load-older"
                >
                  {loadingOlder ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                  {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
                </button>
                {olderError && (
                  <p
                    role="alert"
                    className="flex items-center gap-2 text-[11px] text-danger"
                    data-testid="mentor-older-error"
                  >
                    <span>{olderError}</span>
                    <button
                      type="button"
                      onClick={handleLoadOlderClick}
                      className="font-bold underline cursor-pointer"
                    >
                      Retry
                    </button>
                  </p>
                )}
              </div>
            )}

            {loadState === 'loading' && messages.length === 0 ? (
              <div
                className="flex items-center gap-2 border-y border-[#7d5b3e]/35 bg-[var(--canvas)]/45 px-3 py-4 text-xs text-ink-secondary"
                data-testid="mentor-loading"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                <span>Loading your private mentor history…</span>
              </div>
            ) : loadState === 'error' && messages.length === 0 ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 border-y border-danger/55 bg-danger/10 px-3 py-4 text-xs text-ink"
                data-testid="mentor-load-error"
              >
                <span className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-danger mt-0.5" />
                  <span>{loadError || 'Could not load mentor history right now.'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void onRetryLoad()}
                  className="inline-flex items-center gap-1.5 border border-danger/50 bg-[var(--canvas)] px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-ink hover:border-danger cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            ) : visibleMessages.length === 0 ? (
              <div
                className="border-y border-[#7d5b3e]/35 bg-[var(--canvas)]/45 px-3 py-4"
                data-testid="mentor-empty"
              >
                <p className="text-xs leading-relaxed text-ink-secondary max-w-[60ch]">
                  No mentor messages yet. Ask your teacher to explain a concept, walk through code line by line, debug an error, or give a hint without spoiling the answer.
                </p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const timeLabel = formatMessageTime(msg.createdAt);
                return (
                  <article
                    key={msg.id}
                    data-testid="mentor-message"
                    data-role={msg.role}
                    data-live-ai={msg.isLiveAi ? 'true' : 'false'}
                    className={`px-3 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user' ? 'bg-accent-soft/40' : 'bg-[var(--canvas)]/55'
                    }`}
                  >
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <p
                        className={`font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] ${
                          msg.role === 'user'
                            ? 'text-accent'
                            : msg.isLiveAi
                              ? 'text-emerald-800 dark:text-emerald-300'
                              : 'text-[#7d5b3e] dark:text-[#d4ad73]'
                        }`}
                      >
                        {msg.role === 'user'
                          ? 'You'
                          : msg.isLiveAi
                            ? `Live AI · ${msg.provider}`
                            : 'Local Socratic Fallback (Not Live AI)'}
                      </p>
                      {timeLabel && (
                        <time
                          dateTime={msg.createdAt}
                          title={msg.createdAt}
                          className="font-mono text-[9.5px] text-ink-muted"
                        >
                          {timeLabel}
                        </time>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap break-words text-ink max-w-[68ch]">{msg.content}</p>
                  </article>
                );
              })
            )}
          </div>

          {messages.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-ink-muted">
              <span data-testid="mentor-message-count">
                Showing {visibleMessages.length} of {messages.length} loaded
                {hasMore ? ' · older history available' : ' · start of history reached'}
              </span>
              <span>Private to your account</span>
            </div>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 border-y border-danger/55 bg-danger/10 px-3 py-2 text-xs text-ink">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      {note && <p className="text-[11px] font-semibold text-amber">{note}</p>}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 pt-3 border-t-2 border-[#7d5b3e]/35">
        {(mode === 'debug' || mode === 'line_by_line' || mode === 'review') && (
          <div className="rounded-sm border-[3px] border-[#7d5b3e] bg-[#243d39] shadow-[inset_0_2px_10px_rgba(0,0,0,0.3)]">
            <textarea
              value={codeSnippet}
              onChange={(e) => setCodeSnippet(e.target.value)}
              maxLength={MENTOR_CODE_MAX_CHARS}
              rows={4}
              spellCheck={false}
              aria-label="Code snippet for AI Mentor review"
              placeholder="Paste code snippet on the slate for line-by-line explanation or debugging (optional)"
              className="w-full bg-transparent p-3 font-mono text-[11px] text-[#f5efe0] placeholder:text-[#b4c4be] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 border-t-[3px] border-[#8c6745] bg-[#5c432d] px-3 py-1">
              <span className="font-mono text-[9.5px] text-[#f5efe0]/80">
                {codeSnippet.length} / {MENTOR_CODE_MAX_CHARS} chars
              </span>
              <span className="flex items-center gap-2" aria-hidden="true">
                <span className="h-1 w-6 rounded-full bg-[#f5efe0]/80" />
                <span className="h-1 w-4 rounded-full bg-[#d9c3a2]/75" />
              </span>
            </div>
          </div>
        )}
        <div className="space-y-1.5">
          <div className="flex gap-3 items-center">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={MENTOR_PROMPT_MAX_CHARS}
              aria-label="Ask the AI Mentor"
              placeholder={signedIn ? 'Ask a programming or architecture question…' : 'Sign in to chat with the AI Mentor'}
              disabled={!signedIn}
              className="nocturne-field min-w-0 flex-1 py-2 text-xs text-ink placeholder:text-ink-muted disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!signedIn || sending || prompt.trim().length < MENTOR_PROMPT_MIN_CHARS}
              className="min-h-[40px] rounded inline-flex shrink-0 items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white disabled:opacity-45 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? 'Thinking…' : 'Ask'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-ink-muted">
            <span>Server-side answer keys are never included in mentor context.</span>
            <span>
              {prompt.length} / {MENTOR_PROMPT_MAX_CHARS}
            </span>
          </div>
        </div>
      </form>
    </section>
  );
}
