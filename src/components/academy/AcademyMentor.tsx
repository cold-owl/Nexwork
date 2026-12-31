import { useState } from 'react';
import { AlertTriangle, Send, Sparkles } from 'lucide-react';
import type { MentorMessageRecord } from '../../lib/academy';

const MODES = [
  { id: 'explain', label: 'Explain Concept' },
  { id: 'step_by_step', label: 'Step-by-Step' },
  { id: 'debug', label: 'Debug Code' },
  { id: 'line_by_line', label: 'Line-by-Line' },
  { id: 'hint', label: 'Give Hint' },
  { id: 'review', label: 'Review Project' },
] as const;

type MentorMode = (typeof MODES)[number]['id'];

export interface AcademyMentorAskResult {
  ok: boolean;
  ignored?: boolean;
  statusNote?: string | null;
  error?: string | null;
}

interface AcademyMentorProps {
  messages: MentorMessageRecord[];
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
}

export function AcademyMentor({
  messages,
  aiConfigured,
  aiProviderLabel,
  aiModel,
  aiEndpointWarning,
  aiDiagnosticMessage,
  signedIn,
  activeLessonId,
  activeLessonTitle,
  onAsk,
}: AcademyMentorProps) {
  const [mode, setMode] = useState<MentorMode>('explain');
  const [prompt, setPrompt] = useState('');
  const [codeSnippet, setCodeSnippet] = useState('');
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signedIn || prompt.trim().length < 2) return;
    setSending(true);
    setNote(null);
    setError(null);
    try {
      const outcome = await onAsk({
        mode,
        prompt: prompt.trim(),
        code: codeSnippet.trim() || undefined,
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

  return (
    <section
      aria-label="Consultation Booth Mentor Slate"
      className="relative rounded-sm border-2 border-[#7d5b3e]/75 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 space-y-4 shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      {/* Carved booth header plaque */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-[#7d5b3e]/45 pb-3">
        <div className="flex items-start gap-2.5">
          <Sparkles className="h-4 w-4 text-accent mt-1 shrink-0" />
          <div>
            <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73]">
              Consultation Alcove
            </p>
            <h3 className="font-display text-lg font-bold tracking-[-0.02em] text-ink">AI Mentor Chamber</h3>
            <p className="text-[11.5px] text-ink-muted">
              {aiConfigured
                ? `Connected: ${aiProviderLabel}${aiModel ? ` · ${aiModel}` : ''}`
                : aiDiagnosticMessage || 'Live AI mentor is not configured on the server. Offline study prompts only.'}
            </p>
          </div>
        </div>
        {activeLessonTitle && (
          <span className="border-b border-[#7d5b3e]/45 pb-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
            Desk / {activeLessonTitle}
          </span>
        )}
      </div>

      {aiEndpointWarning && (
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
      <div className="max-h-72 overflow-y-auto divide-y divide-[#7d5b3e]/25 pr-1">
        {messages.length === 0 ? (
          <div className="border-y border-[#7d5b3e]/35 bg-[var(--canvas)]/45 px-3 py-3">
            <p className="text-xs leading-relaxed text-ink-secondary max-w-[60ch]">
              Ask your teacher to explain a concept, walk through code line by line, debug an error, or give a hint without spoiling the answer.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`px-3 py-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-accent-soft/40'
                  : 'bg-[var(--canvas)]/55'
              }`}
            >
              <p className={`mb-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] ${msg.role === 'user' ? 'text-accent' : 'text-[#7d5b3e] dark:text-[#d4ad73]'}`}>
                {msg.role === 'user' ? 'You' : msg.isLiveAi ? `AI Teacher · ${msg.provider}` : 'Offline Study Prompt (Not Live AI)'}
              </p>
              <p className="whitespace-pre-wrap text-ink max-w-[68ch]">{msg.content}</p>
            </div>
          ))
        )}
      </div>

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
              rows={4}
              spellCheck={false}
              placeholder="Paste code snippet on the slate for line-by-line explanation or debugging (optional)"
              className="w-full bg-transparent p-3 font-mono text-[11px] text-[#f5efe0] placeholder:text-[#b4c4be] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2 border-t-[3px] border-[#8c6745] bg-[#5c432d] px-3 py-1">
              <span className="h-1 w-6 rounded-full bg-[#f5efe0]/80" aria-hidden="true" />
              <span className="h-1 w-4 rounded-full bg-[#d9c3a2]/75" aria-hidden="true" />
            </div>
          </div>
        )}
        <div className="flex gap-3 items-center">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={signedIn ? 'Ask a programming or architecture question…' : 'Sign in to chat with the AI Mentor'}
            disabled={!signedIn}
            className="nocturne-field min-w-0 flex-1 py-2 text-xs text-ink placeholder:text-ink-muted disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!signedIn || sending || prompt.trim().length < 2}
            className="min-h-[40px] rounded inline-flex shrink-0 items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white disabled:opacity-45 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? 'Thinking…' : 'Ask'}
          </button>
        </div>
      </form>
    </section>
  );
}
