import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  Keyboard,
  Layers,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';

const HOME_INTRO_STORAGE_KEY = 'draftwork.home-introduction.v1';

const GUIDE_STEPS = [
  {
    eyebrow: '01 · WHAT DRAFTWORK IS',
    title: 'Your work, learning and community — connected.',
    description:
      'Draftwork brings the tools and people around your work into one workspace. Plan projects, build with others, keep knowledge close, and keep learning.',
  },
  {
    eyebrow: '02 · FIND YOUR NEXT PLACE',
    title: 'Get anywhere without hunting through menus.',
    description:
      'Use universal search for a project, app, room or workstation. Or browse the Atlas when you want to understand how the workspaces fit together.',
  },
  {
    eyebrow: '03 · MAKE THE SPACE YOURS',
    title: 'Use the normal workspace or explore the World.',
    description:
      'Open a place and get straight to work. The 3D World is an optional way to move between spaces; switch perspectives or return to familiar app pages whenever you need.',
  },
] as const;

const FEATURE_GROUPS = [
  { icon: Layers, title: 'Plan & build', detail: 'Projects, tasks, roadmaps and project progress.' },
  { icon: BookOpen, title: 'Docs & Code', detail: 'Repositories, documents, notes and the knowledge library.' },
  { icon: Users, title: 'Work together', detail: 'People, shared workstations, community, conversations and events.' },
  { icon: Compass, title: 'Learn', detail: 'Academy tracks, coding labs, assignments, reference and AI Mentor.' },
  { icon: Sparkles, title: 'Track progress', detail: 'Dashboard, Gaming & Nysor progression, achievements and Wallet.' },
] as const;

function readCompleted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(HOME_INTRO_STORAGE_KEY) === 'completed';
  } catch {
    return false;
  }
}

export function HomeFirstVisitGuide({ enabled }: { enabled: boolean }) {
  const [completed, setCompleted] = useState(readCompleted);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      return;
    }
    if (!completed) setOpen(true);
  }, [enabled, completed]);

  const finish = () => {
    try {
      window.localStorage.setItem(HOME_INTRO_STORAGE_KEY, 'completed');
    } catch {
      // It remains dismissed for this mounted session if storage is unavailable.
    }
    setCompleted(true);
    setOpen(false);
    setStep(0);
  };

  if (!enabled) return null;

  if (!open) {
    return (
      <button
        type="button"
        data-testid="home-introduction-reopen"
        onClick={() => {
          setStep(0);
          setOpen(true);
        }}
        className="fixed left-4 top-[110px] sm:top-[56px] z-[55] min-h-[34px] px-2.5 inline-flex items-center gap-1.5 border border-[var(--sketch-outline)]/30 bg-canvas/95 text-ink-muted hover:text-accent hover:border-accent text-[11px] font-semibold cursor-pointer shadow-sm"
      >
        <Compass className="w-3.5 h-3.5" aria-hidden="true" />
        Getting started
      </button>
    );
  }

  const current = GUIDE_STEPS[step];
  return (
    <div
      data-testid="home-first-visit-guide"
      className="fixed inset-0 flex items-center justify-center p-4 sm:p-6 bg-[#090d18]/72"
      style={{ zIndex: 110 }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-introduction-title"
        aria-describedby="home-introduction-description"
        className="w-full max-w-[760px] max-h-[min(90vh,760px)] overflow-y-auto bg-canvas text-ink border border-[var(--sketch-outline)]/40 shadow-[0_24px_90px_rgba(0,0,0,0.35)]"
      >
        <header className="px-5 sm:px-7 pt-5 sm:pt-6 flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] font-bold tracking-[0.16em] text-accent uppercase">
              DRAFTWORK · GETTING STARTED
            </p>
            <p className="mt-1 text-[11px] text-ink-muted">
              A quick introduction · {step + 1} of {GUIDE_STEPS.length}
            </p>
          </div>
          <button
            type="button"
            onClick={finish}
            aria-label="Close introduction"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[var(--sketch-outline)]/25 text-ink-muted hover:text-ink hover:border-accent cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </header>

        <main className="px-5 sm:px-7 pt-6 pb-5" aria-live="polite">
          <p className="font-mono text-[10px] font-bold tracking-[0.12em] text-accent uppercase">
            {current.eyebrow}
          </p>
          <h1 id="home-introduction-title" className="mt-2 max-w-[19ch] font-display text-[27px] sm:text-[34px] leading-[1.08] font-bold tracking-[-0.035em]">
            {current.title}
          </h1>
          <p id="home-introduction-description" className="mt-3 max-w-[64ch] text-[13px] sm:text-sm text-ink-secondary leading-relaxed">
            {current.description}
          </p>

          {step === 0 ? (
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-x-7 gap-y-4 border-t border-[var(--sketch-outline)]/20 pt-5">
              {FEATURE_GROUPS.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div key={feature.title} className="flex items-start gap-3">
                    <span className="mt-0.5 min-w-[32px] min-h-[32px] inline-flex items-center justify-center border border-[var(--sketch-outline)]/25 text-accent">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-[12px] font-bold">{feature.title}</h2>
                      <p className="mt-0.5 text-[11.5px] text-ink-muted leading-relaxed">{feature.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {step === 1 ? (
            <div className="mt-6 border-t border-[var(--sketch-outline)]/20 pt-5 grid gap-4">
              <div className="flex items-start gap-3">
                <span className="min-w-[38px] min-h-[38px] border border-[var(--sketch-outline)]/25 inline-flex items-center justify-center text-accent">
                  <Search className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[12px] font-bold">Search first</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-muted leading-relaxed">
                    Press <kbd className="px-1.5 py-0.5 border border-[var(--sketch-outline)]/30 bg-[var(--bg-secondary)] font-mono text-[10px]">Ctrl/⌘+K</kbd> or <kbd className="px-1.5 py-0.5 border border-[var(--sketch-outline)]/30 bg-[var(--bg-secondary)] font-mono text-[10px]">/</kbd> to find places, apps and recent work.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="min-w-[38px] min-h-[38px] border border-[var(--sketch-outline)]/25 inline-flex items-center justify-center text-accent">
                  <Compass className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[12px] font-bold">Browse the Atlas</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-muted leading-relaxed">
                    Choose a building, then a floor and room. Use <strong>Spawn outside · Walk</strong> to enter its public plaza and explore physically.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="min-w-[38px] min-h-[38px] border border-[var(--sketch-outline)]/25 inline-flex items-center justify-center text-accent">
                  <Layers className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[12px] font-bold">Keep frequent places close</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-muted leading-relaxed">
                    Pin workstations you use often and switch between them from the location menu.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="mt-6 border-t border-[var(--sketch-outline)]/20 pt-5">
              <div className="flex items-start gap-3">
                <Keyboard className="w-5 h-5 mt-0.5 text-accent shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-bold">World controls</p>
                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      ['WASD', 'Move'],
                      ['E', 'Interact'],
                      ['V', 'Drive / walk'],
                      ['1', 'First-person'],
                      ['2', 'Third-person'],
                      ['3', 'Orbit'],
                    ].map(([keys, label]) => (
                      <div key={keys} className="border border-[var(--sketch-outline)]/25 px-2.5 py-2">
                        <p className="font-mono text-[11px] font-bold text-accent">{keys}</p>
                        <p className="mt-0.5 text-[10.5px] text-ink-muted">{label}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[11.5px] text-ink-muted leading-relaxed">
                    The World is optional. You can always use the top navigation and normal app pages to get work done.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </main>

        <footer className="px-5 sm:px-7 py-4 border-t border-[var(--sketch-outline)]/20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5" aria-label={`Step ${step + 1} of ${GUIDE_STEPS.length}`}>
            {GUIDE_STEPS.map((item, index) => (
              <span
                key={item.eyebrow}
                className={`h-1.5 w-6 ${index === step ? 'bg-accent' : 'bg-[var(--sketch-outline)]/20'}`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={finish}
              className="min-h-[38px] px-2.5 text-[11px] font-semibold text-ink-muted hover:text-ink cursor-pointer"
            >
              Skip intro
            </button>
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((value) => Math.max(0, value - 1))}
                className="min-h-[38px] px-3 border border-[var(--sketch-outline)]/25 text-ink hover:border-accent text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Back
              </button>
            ) : null}
            <button
              type="button"
              data-testid="home-introduction-next"
              onClick={() => (step === GUIDE_STEPS.length - 1 ? finish() : setStep((value) => value + 1))}
              className="min-h-[38px] px-4 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11.5px] font-bold cursor-pointer inline-flex items-center gap-1.5"
            >
              {step === GUIDE_STEPS.length - 1 ? 'Start exploring' : 'Next'}
              {step === GUIDE_STEPS.length - 1 ? null : <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
