import { useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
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

interface AcademyMentorProps {
  messages: MentorMessageRecord[];
  aiConfigured: boolean;
  aiProviderLabel: string;
  aiModel: string | null;
  aiEndpointWarning: string | null;
  signedIn: boolean;
  activeLessonId: string | null;
  activeLessonTitle: string | null;
  onAsk: (payload: { mode: MentorMode; prompt: string; code?: string; lessonId?: string | null }) => Promise<string | null>;
}

export function AcademyMentor({
  messages,
  aiConfigured,
  aiProviderLabel,
  aiModel,
  aiEndpointWarning,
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signedIn || prompt.trim().length < 2) return;
    setSending(true);
    setNote(null);
    const statusNote = await onAsk({
      mode,
      prompt: prompt.trim(),
      code: codeSnippet.trim() || undefined,
      lessonId: activeLessonId,
    });
    if (statusNote) setNote(statusNote);
    setPrompt('');
    setSending(false);
  };

  return (
    <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#c4b5fd]" />
          <div>
            <h3 className="text-sm font-medium text-[#f1f0f7]">AI Mentor Chamber</h3>
            <p className="text-[11px] text-[#9da7cb]">
              {aiConfigured
                ? `Connected: ${aiProviderLabel}${aiModel ? ` · ${aiModel}` : ''}`
                : 'Local Socratic guide active (configure ACADEMY_AI_API_KEY on server for live LLM)'}
            </p>
          </div>
        </div>
        {activeLessonTitle && (
          <span className="border border-white/10 px-2 py-0.5 font-mono text-[10px] text-[#b9c1e0]">
            Context: {activeLessonTitle}
          </span>
        )}
      </div>

      {aiEndpointWarning && (
        <p className="border border-[#fbbf24]/40 bg-[#272010] px-2.5 py-2 text-[11px] text-[#fde68a]">
          {aiEndpointWarning}
        </p>
      )}

      <div className="flex flex-wrap gap-1.5">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`border px-2.5 py-1 text-[11px] transition-colors ${
              mode === m.id
                ? 'border-[#a78bfa] bg-[#2a2350] text-[#f1f0f7]'
                : 'border-white/10 bg-[#0d101f] text-[#a7b0cf] hover:border-white/25'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="max-h-72 space-y-2.5 overflow-y-auto border border-white/8 bg-[#0b0e1b] p-3">
        {messages.length === 0 ? (
          <p className="text-xs leading-relaxed text-[#9da7cb]">
            Ask your teacher to explain a concept, walk through code line by line, debug an error, or give a hint without spoiling the answer.
          </p>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`border p-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'ml-6 border-[#a78bfa]/35 bg-[#1b1f3b] text-[#f1f0f7]'
                  : 'mr-4 border-white/10 bg-[#121629] text-[#d5daf0]'
              }`}
            >
              <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-[#9da7cb]">
                {msg.role === 'user' ? 'You' : msg.isLiveAi ? `AI Teacher · ${msg.provider}` : 'Local Socratic Guide'}
              </p>
              <p className="whitespace-pre-wrap">{msg.content}</p>
            </div>
          ))
        )}
      </div>

      {note && <p className="text-[11px] text-[#e8d5a8]">{note}</p>}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
        {(mode === 'debug' || mode === 'line_by_line' || mode === 'review') && (
          <textarea
            value={codeSnippet}
            onChange={(e) => setCodeSnippet(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder="Paste code snippet for line-by-line explanation or debugging (optional)"
            className="w-full border border-white/12 bg-[#0b0e1b] p-2.5 font-mono text-[11px] text-[#f1f0f7] placeholder:text-[#6f789a] focus:border-[#a78bfa] focus:outline-none"
          />
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={signedIn ? 'Ask a programming or architecture question…' : 'Sign in to chat with the AI Mentor'}
            disabled={!signedIn}
            className="min-w-0 flex-1 border border-white/12 bg-[#0b0e1b] px-3 py-2 text-xs text-[#f1f0f7] placeholder:text-[#6f789a] focus:border-[#a78bfa] focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!signedIn || sending || prompt.trim().length < 2}
            className="inline-flex shrink-0 items-center gap-1.5 border border-[#c4b5fd]/60 bg-[#3a2f6e] px-3 py-2 text-xs font-medium text-white hover:bg-[#493b88] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? 'Thinking…' : 'Ask'}
          </button>
        </div>
      </form>
    </div>
  );
}
