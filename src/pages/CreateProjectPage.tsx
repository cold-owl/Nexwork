import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Circle } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useOptionalWorld } from '../app/WorldContext';
import {
  PROJECT_CATEGORIES,
  type DifficultyLevel,
  type ProjectCategory,
  type ProjectDetail,
  type ProjectType,
} from '../types/domain';
import { PROJECT_TEMPLATES, composeProjectDescription, type ProjectTemplate } from '../lib/projectTemplates';
import { evaluateProjectReadiness } from '../lib/readiness';
import { createProjectSchema, isSafeHttpUrl } from '../lib/validation';
import { parseGithubRepoUrl } from '../lib/phase4';
import { Button, LinkButton } from '../components/ui/Button';
import { GithubRepoPicker } from '../components/github/GithubRepoPicker';

const STEPS = [
  { id: 1, label: 'Basics' },
  { id: 2, label: 'Type' },
  { id: 3, label: 'Stack' },
  { id: 4, label: 'Team' },
  { id: 5, label: 'Plan' },
  { id: 6, label: 'Review' },
];

const MATURITY_LEVELS = [
  {
    level: 'Level 1 — Idea',
    summary: 'No repository or team needed yet. Starts automatically for every new concept.',
  },
  {
    level: 'Level 2 — Active',
    summary: 'Earned as collaborators join and begin working through tasks and milestones.',
  },
  {
    level: 'Level 3 — Established',
    summary: 'Earned with guidelines, code of conduct, clear license, and reviewed contribution history.',
  },
];

export default function CreateProjectPage() {
  const { user } = useAuth();
  const world = useOptionalWorld();
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [problemStatement, setProblemStatement] = useState('');
  const [proposedSolution, setProposedSolution] = useState('');
  const [additionalContext, setAdditionalContext] = useState('');
  const [category, setCategory] = useState<ProjectCategory>('Developer tools');
  const [projectType, setProjectType] = useState<ProjectType>('new_idea');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [techInput, setTechInput] = useState('TypeScript, SQLite');
  const [rolesInput, setRolesInput] = useState('Backend Engineer, Designer');
  const [collaboratorsSought, setCollaboratorsSought] = useState(3);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intermediate');
  const [beginnersWelcome, setBeginnersWelcome] = useState(true);
  const [acceptingContributors, setAcceptingContributors] = useState(true);
  const [goalsInput, setGoalsInput] = useState('');
  const [initialMilestoneTitle, setInitialMilestoneTitle] = useState('');
  const [initialTaskTitle, setInitialTaskTitle] = useState('');
  const [gettingStarted, setGettingStarted] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'unlisted'>('public');
  const [license, setLicense] = useState('MIT');
  const [contributionGuidelines, setContributionGuidelines] = useState('');
  const [codeOfConduct, setCodeOfConduct] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewMessage, setPreviewMessage] = useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);

  const splitList = (value: string) =>
    value
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const selectedTemplate = useMemo(
    () => PROJECT_TEMPLATES.find((t) => t.id === selectedTemplateId) ?? null,
    [selectedTemplateId],
  );

  const composedFullDescription = useMemo(
    () =>
      composeProjectDescription({
        problemStatement,
        proposedSolution,
        additionalContext,
      }),
    [problemStatement, proposedSolution, additionalContext],
  );

  const readiness = useMemo(
    () =>
      evaluateProjectReadiness({
        name,
        shortDescription,
        fullDescription: composedFullDescription,
        technologies: splitList(techInput),
        requiredRoles: splitList(rolesInput),
        goals: goalsInput
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        gettingStarted,
        contributionGuidelines,
        codeOfConduct,
        hasRepository: Boolean(repositoryUrl.trim() && isSafeHttpUrl(repositoryUrl)),
        hasInitialTask: initialTaskTitle.trim().length >= 3,
        hasInitialMilestone: initialMilestoneTitle.trim().length >= 3,
        maturityLevel: 'idea',
      }),
    [
      name,
      shortDescription,
      composedFullDescription,
      techInput,
      rolesInput,
      goalsInput,
      gettingStarted,
      contributionGuidelines,
      codeOfConduct,
      repositoryUrl,
      initialTaskTitle,
      initialMilestoneTitle,
    ],
  );

  const applyTemplate = (template: ProjectTemplate) => {
    setSelectedTemplateId(template.id);
    setCategory(template.category);
    setProjectType(template.projectType);
    setDifficulty(template.difficulty);
    setTechInput(template.technologies.join(', '));
    setRolesInput(template.requiredRoles.join(', '));
    setCollaboratorsSought(template.collaboratorsSought);
    setBeginnersWelcome(template.beginnersWelcome);
    setGoalsInput(template.goals.join('\n'));
    setInitialMilestoneTitle(template.initialMilestoneTitle);
    setInitialTaskTitle(template.initialTaskTitle);
    setGettingStarted(template.gettingStarted);
    setLicense(template.license);
    setError(null);
  };

  const handleFetchGithubPreview = async () => {
    const trimmed = repositoryUrl.trim();
    if (!parseGithubRepoUrl(trimmed)) {
      setPreviewMessage({ tone: 'error', text: 'Enter a valid https://github.com/owner/repository URL first.' });
      return;
    }
    setPreviewBusy(true);
    setPreviewMessage(null);
    try {
      const data = await apiRequest<{
        fetched: boolean;
        suggestedName?: string;
        description?: string | null;
        topics?: string[];
        language?: string | null;
        license?: string | null;
        message?: string;
      }>('/api/github/import-preview', {
        method: 'POST',
        body: JSON.stringify({ repoUrl: trimmed }),
      });

      const applied: string[] = [];
      if (data.suggestedName && !name.trim()) {
        setName(data.suggestedName);
        applied.push('name');
      }
      if (data.description && !shortDescription.trim()) {
        setShortDescription(data.description.slice(0, 180));
        applied.push('short description');
      }
      if (data.license && data.license !== 'NOASSERTION' && (!license.trim() || license === 'MIT')) {
        setLicense(data.license);
        applied.push('license');
      }
      if (data.fetched) {
        const nextTech = Array.from(
          new Set([
            ...(data.language ? [data.language] : []),
            ...(Array.isArray(data.topics) ? data.topics.slice(0, 6) : []),
          ]),
        );
        if (nextTech.length > 0 && (!techInput.trim() || techInput === 'TypeScript, SQLite')) {
          setTechInput(nextTech.join(', '));
          applied.push('stack');
        }
        setProjectType('existing_repo');
        setPreviewMessage({
          tone: 'ok',
          text:
            applied.length > 0
              ? `Fetched from GitHub and filled: ${applied.join(', ')}. Review each step before publishing.`
              : 'Fetched from GitHub. Existing fields were kept as-is.',
        });
      } else {
        setPreviewMessage({
          tone: 'info',
          text: data.message ?? 'Could not fetch live repository details. You can still continue manually.',
        });
      }
    } catch (err) {
      setPreviewMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to preview GitHub repository right now.',
      });
    } finally {
      setPreviewBusy(false);
    }
  };

  const validateCurrentStep = (): boolean => {
    setError(null);
    if (step === 1) {
      if (name.trim().length < 3) {
        setError('Project name must be at least 3 characters.');
        return false;
      }
      if (shortDescription.trim().length < 12) {
        setError('Short description must be at least 12 characters.');
        return false;
      }
      if (composedFullDescription.length < 20) {
        setError('Describe the problem and proposed solution (at least 20 characters combined).');
        return false;
      }
    }
    if (step === 2 && repositoryUrl.trim() && !isSafeHttpUrl(repositoryUrl)) {
      setError('Repository URL must start with http:// or https://, or leave it blank.');
      return false;
    }
    if (step === 3 && splitList(techInput).length === 0) {
      setError('Add at least one technology or tool (or a broad topic like Documentation).');
      return false;
    }
    return true;
  };

  const handleContinue = () => {
    if (!validateCurrentStep()) return;
    setStep((s) => Math.min(6, s + 1));
  };

  const handlePublish = async (isDraft: boolean) => {
    setError(null);
    const payload = {
      name,
      shortDescription,
      fullDescription: composedFullDescription,
      category,
      projectType,
      difficulty,
      technologies: splitList(techInput),
      requiredRoles: splitList(rolesInput),
      collaboratorsSought: Number(collaboratorsSought) || 3,
      beginnersWelcome,
      acceptingContributors,
      repositoryUrl: repositoryUrl.trim() || undefined,
      goals: goalsInput
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      initialMilestoneTitle: initialMilestoneTitle.trim() || undefined,
      initialTaskTitle: initialTaskTitle.trim() || undefined,
      gettingStarted,
      visibility,
      license,
      contributionGuidelines,
      codeOfConduct,
      isDraft,
    };

    const parsed = createProjectSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field === 'name' || field === 'shortDescription' || field === 'fullDescription') setStep(1);
      else if (field === 'repositoryUrl') setStep(2);
      else if (field === 'technologies') setStep(3);
      setError(issue?.message ?? 'Please review required project fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      if (!isDraft) {
        world?.retryWorldData();
        world?.emitWorldEvent({
          type: 'project_created',
          targetId: res.project.slug,
          label: res.project.name,
        });
      }
      navigate(isDraft ? '/dashboard' : `/projects/${res.project.slug}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish project.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-[760px] mx-auto px-5 md:px-8 py-20 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Start a new project</h1>
        <p className="mt-3 text-sm md:text-base text-ink-secondary">
          Sign in or create an account to publish an idea, save drafts, and recruit collaborators. No existing GitHub repository is required.
        </p>
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left border-t border-line pt-8">
          {MATURITY_LEVELS.map((m) => (
            <div key={m.level} className="space-y-1">
              <div className="font-mono text-xs text-accent">{m.level}</div>
              <p className="text-xs text-ink-secondary leading-relaxed">{m.summary}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 flex items-center justify-center gap-3">
          <LinkButton to="/register" variant="primary" size="lg">
            Create account
          </LinkButton>
          <LinkButton to="/login" variant="secondary" size="lg">
            Sign in
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[920px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <Link to="/discover" className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to discover
          </Link>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">Create a project</h1>
          <p className="mt-2 text-sm text-ink-secondary max-w-xl">
            Start with nothing but an idea or link an existing repository later. Maturity reflects readiness and governance, never popularity.
          </p>
        </div>
        <div className="text-xs font-mono text-ink-muted tabular-nums shrink-0">
          Readiness: <span className="text-ink font-medium">{readiness.recommendedPassed}/{readiness.recommendedTotal}</span> core checks
        </div>
      </div>

      {/* Stepper */}
      <nav aria-label="Creation steps" className="mb-8 border-b border-line overflow-x-auto">
        <ol className="flex items-center gap-6 min-w-max">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = s.id < step;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(s.id);
                  }}
                  className={`relative py-3 min-h-[44px] text-xs font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                    active ? 'text-ink' : done ? 'text-ink-secondary' : 'text-ink-muted'
                  }`}
                >
                  <span className="font-mono tabular-nums">
                    {done ? <Check className="w-3.5 h-3.5 text-ok" aria-hidden="true" /> : `0${s.id}`}
                  </span>
                  {s.label}
                  {active ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" /> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="border border-line bg-surface rounded-lg p-6 md:p-8 space-y-6">
        {step === 1 ? (
          <div className="space-y-6">
            {/* Domain templates */}
            <div className="pb-6 border-b border-line">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Start from a template (optional)</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Fills suggested goals, starter task, milestone, stack, and roles. You can customize every field.
                  </p>
                </div>
                {selectedTemplate ? (
                  <button
                    type="button"
                    onClick={() => setSelectedTemplateId(null)}
                    className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Clear selection
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {PROJECT_TEMPLATES.map((tpl) => {
                  const isSelected = tpl.id === selectedTemplateId;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl)}
                      aria-pressed={isSelected}
                      className={`p-3 text-left rounded-md border transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-accent bg-accent-soft'
                          : 'border-line bg-canvas hover:border-line-strong'
                      }`}
                    >
                      <div className="text-xs font-semibold text-ink">{tpl.label}</div>
                      <div className="mt-1 text-[11px] text-ink-secondary line-clamp-2 leading-snug">
                        {tpl.summary}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-5">
              <div>
                <label htmlFor="proj-name" className="block text-sm font-medium text-ink mb-1.5">
                  Project name
                </label>
                <input
                  id="proj-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Open Wind Tunnel"
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="proj-short" className="text-sm font-medium text-ink">
                    Short description
                  </label>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {shortDescription.trim().length}/180
                  </span>
                </div>
                <input
                  id="proj-short"
                  maxLength={180}
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="One concise sentence explaining what the project builds."
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="proj-problem" className="block text-sm font-medium text-ink mb-1.5">
                    Problem statement
                  </label>
                  <textarea
                    id="proj-problem"
                    rows={4}
                    value={problemStatement}
                    onChange={(e) => setProblemStatement(e.target.value)}
                    placeholder={
                      selectedTemplate?.problemPlaceholder ??
                      'What specific gap, friction, or unanswered question does this project address?'
                    }
                    className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="proj-solution" className="block text-sm font-medium text-ink mb-1.5">
                    Proposed solution
                  </label>
                  <textarea
                    id="proj-solution"
                    rows={4}
                    value={proposedSolution}
                    onChange={(e) => setProposedSolution(e.target.value)}
                    placeholder={
                      selectedTemplate?.solutionPlaceholder ??
                      'Outline the core approach, technical direction, or deliverable you want to build.'
                    }
                    className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="proj-context" className="block text-sm font-medium text-ink mb-1.5">
                  Additional context (optional)
                </label>
                <textarea
                  id="proj-context"
                  rows={2}
                  value={additionalContext}
                  onChange={(e) => setAdditionalContext(e.target.value)}
                  placeholder="Prior work, constraints, or what kind of collaboration helps most right now."
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
                <p className="mt-1.5 text-xs text-ink-muted">
                  Problem, proposed solution, and context are saved cleanly together in your project overview.
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-6">
            <fieldset>
              <legend className="text-sm font-medium text-ink mb-3">Project type</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { id: 'new_idea', title: 'New idea', desc: 'Forming a founding team before creating a repo.' },
                  { id: 'existing_repo', title: 'Existing repository', desc: 'Active codebase looking for contributors.' },
                  { id: 'research', title: 'Research project', desc: 'Open inquiry, benchmarks, or scientific tools.' },
                  { id: 'experimental', title: 'Experimental', desc: 'Prototype exploring a new technical direction.' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProjectType(opt.id as ProjectType)}
                    className={`p-4 text-left border rounded-md transition-colors cursor-pointer ${
                      projectType === opt.id
                        ? 'border-accent bg-accent-soft'
                        : 'border-line bg-canvas hover:border-line-strong'
                    }`}
                  >
                    <div className="text-sm font-semibold text-ink">{opt.title}</div>
                    <div className="mt-1 text-xs text-ink-secondary">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </fieldset>

            <div>
              <label htmlFor="proj-repo" className="block text-sm font-medium text-ink mb-1.5">
                Repository URL (optional)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <GithubRepoPicker
                  id="proj-repo"
                  value={repositoryUrl}
                  onChange={(nextUrl) => {
                    setRepositoryUrl(nextUrl);
                    if (previewMessage) setPreviewMessage(null);
                  }}
                  onSelectRepo={() => {
                    setProjectType('existing_repo');
                  }}
                  placeholder="Select a GitHub repository (optional)…"
                  manualPlaceholder="https://github.com/org/repo"
                  className="flex-1 min-w-0"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={previewBusy || !repositoryUrl.trim()}
                  onClick={handleFetchGithubPreview}
                  className="shrink-0"
                >
                  {previewBusy ? 'Fetching…' : 'Fetch from GitHub'}
                </Button>
              </div>
              <p className="mt-1.5 text-xs text-ink-muted">
                Leave blank if you have not created a repository yet, or fetch public GitHub metadata to prefill empty fields.
              </p>
              {previewMessage ? (
                <p
                  role={previewMessage.tone === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-xs ${
                    previewMessage.tone === 'ok'
                      ? 'text-ok'
                      : previewMessage.tone === 'error'
                        ? 'text-danger'
                        : 'text-ink-secondary'
                  }`}
                >
                  {previewMessage.text}
                </p>
              ) : null}
            </div>

            <div className="border-t border-line pt-5">
              <p className="text-xs font-semibold text-ink mb-3">How maturity levels work</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {MATURITY_LEVELS.map((m) => (
                  <div key={m.level} className="space-y-1">
                    <div className="font-mono text-xs text-accent">{m.level}</div>
                    <p className="text-xs text-ink-secondary leading-relaxed">{m.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-5">
            <div>
              <label htmlFor="proj-category" className="block text-sm font-medium text-ink mb-1.5">
                Primary category
              </label>
              <select
                id="proj-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ProjectCategory)}
                className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              >
                {PROJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="proj-tech" className="block text-sm font-medium text-ink mb-1.5">
                Languages, frameworks, and tools
              </label>
              <input
                id="proj-tech"
                value={techInput}
                onChange={(e) => setTechInput(e.target.value)}
                placeholder="Rust, TypeScript, SQLite, KiCad"
                className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              />
              <p className="mt-1.5 text-xs text-ink-muted">Separate multiple technologies with commas.</p>
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-5">
            <div>
              <label htmlFor="proj-roles" className="block text-sm font-medium text-ink mb-1.5">
                Required roles
              </label>
              <input
                id="proj-roles"
                value={rolesInput}
                onChange={(e) => setRolesInput(e.target.value)}
                placeholder="Frontend Engineer, Firmware Developer, Technical Writer"
                className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="proj-count" className="block text-sm font-medium text-ink mb-1.5">
                  Collaborators sought
                </label>
                <input
                  id="proj-count"
                  type="number"
                  min={1}
                  max={50}
                  value={collaboratorsSought}
                  onChange={(e) => setCollaboratorsSought(Number(e.target.value))}
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="proj-diff" className="block text-sm font-medium text-ink mb-1.5">
                  Difficulty level
                </label>
                <select
                  id="proj-diff"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                >
                  <option value="beginner">Beginner</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                </select>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <label className="flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={beginnersWelcome}
                  onChange={(e) => setBeginnersWelcome(e.target.checked)}
                  className="accent-accent"
                />
                Beginners welcome
              </label>
              <label className="flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptingContributors}
                  onChange={(e) => setAcceptingContributors(e.target.checked)}
                  className="accent-accent"
                />
                Currently accepting contributors
              </label>
            </div>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="space-y-5">
            <div>
              <label htmlFor="proj-goals" className="block text-sm font-medium text-ink mb-1.5">
                Initial goals (one per line)
              </label>
              <textarea
                id="proj-goals"
                rows={4}
                value={goalsInput}
                onChange={(e) => setGoalsInput(e.target.value)}
                placeholder={'Finalize technical RFC\nBuild first working prototype\nWrite contributor onboarding guide'}
                className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="proj-ms" className="block text-sm font-medium text-ink mb-1.5">
                  First milestone (optional)
                </label>
                <input
                  id="proj-ms"
                  value={initialMilestoneTitle}
                  onChange={(e) => setInitialMilestoneTitle(e.target.value)}
                  placeholder="Architecture RFC & founding team"
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </div>
              <div>
                <label htmlFor="proj-task" className="block text-sm font-medium text-ink mb-1.5">
                  Starter task (optional)
                </label>
                <input
                  id="proj-task"
                  value={initialTaskTitle}
                  onChange={(e) => setInitialTaskTitle(e.target.value)}
                  placeholder="Draft initial scope document"
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </div>
            </div>
            <div>
              <label htmlFor="proj-start" className="block text-sm font-medium text-ink mb-1.5">
                Getting started note
              </label>
              <textarea
                id="proj-start"
                rows={2}
                value={gettingStarted}
                onChange={(e) => setGettingStarted(e.target.value)}
                placeholder="How should a new collaborator jump in?"
                className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
          </div>
        ) : null}

        {step === 6 ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="proj-vis" className="block text-sm font-medium text-ink mb-1.5">
                  Visibility
                </label>
                <select
                  id="proj-vis"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as 'public' | 'unlisted')}
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                >
                  <option value="public">Public (listed in Discover)</option>
                  <option value="unlisted">Unlisted (direct link only)</option>
                </select>
              </div>
              <div>
                <label htmlFor="proj-lic" className="block text-sm font-medium text-ink mb-1.5">
                  License
                </label>
                <input
                  id="proj-lic"
                  value={license}
                  onChange={(e) => setLicense(e.target.value)}
                  placeholder="MIT, Apache-2.0, GPL-3.0"
                  className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </div>
            </div>
            <div>
              <label htmlFor="proj-guide" className="block text-sm font-medium text-ink mb-1.5">
                Contribution guidelines (optional)
              </label>
              <textarea
                id="proj-guide"
                rows={2}
                value={contributionGuidelines}
                onChange={(e) => setContributionGuidelines(e.target.value)}
                placeholder="Review expectations, testing criteria, and commit style."
                className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>
            <div>
              <label htmlFor="proj-coc" className="block text-sm font-medium text-ink mb-1.5">
                Code of conduct (optional)
              </label>
              <textarea
                id="proj-coc"
                rows={2}
                value={codeOfConduct}
                onChange={(e) => setCodeOfConduct(e.target.value)}
                placeholder="Expectations for constructive and respectful collaboration."
                className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
              />
            </div>

            {/* Project readiness checker (non-blocking) */}
            <div className="border-t border-line pt-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Collaborator readiness check</h2>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {readiness.recommendedPassed}/{readiness.recommendedTotal} core details ready
                </span>
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                {readiness.summary}
              </p>
              <ul className="divide-y divide-line border-t border-line">
                {readiness.items.map((item) => (
                  <li key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {item.passed ? (
                        <Check className="w-3.5 h-3.5 text-ok mt-0.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-ink-muted mt-0.5 shrink-0" aria-hidden="true" />
                      )}
                      <div>
                        <span className={item.passed ? 'text-ink font-medium' : 'text-ink-secondary'}>
                          {item.label}
                        </span>
                        {!item.passed ? (
                          <p className="text-ink-muted mt-0.5 leading-snug">{item.hint}</p>
                        ) : null}
                      </div>
                    </div>
                    {!item.passed && item.targetStep && item.targetStep !== 6 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setStep(item.targetStep ?? 1);
                        }}
                        className="text-accent hover:underline shrink-0 cursor-pointer whitespace-nowrap"
                      >
                        Go to step {item.targetStep}
                      </button>
                    ) : (
                      <span className="font-mono text-[11px] text-ink-muted shrink-0">
                        {item.passed ? 'Ready' : item.optional ? 'Optional' : 'Missing'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-line pt-5 space-y-2 text-xs">
              <p className="font-semibold text-ink">Publish summary</p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-ink-secondary">
                <div><dt className="inline text-ink-muted">Name: </dt><dd className="inline">{name.trim() || 'Not set'}</dd></div>
                <div><dt className="inline text-ink-muted">Category: </dt><dd className="inline">{category}</dd></div>
                <div><dt className="inline text-ink-muted">Stack: </dt><dd className="inline font-mono">{splitList(techInput).join(' / ') || 'None'}</dd></div>
                <div><dt className="inline text-ink-muted">Repository: </dt><dd className="inline">{repositoryUrl.trim() ? 'Linked' : 'None yet (starts as Idea)'}</dd></div>
              </dl>
            </div>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}

        <div className="pt-4 border-t border-line flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {step > 1 ? (
              <Button variant="secondary" onClick={() => { setError(null); setStep((s) => s - 1); }}>
                <ArrowLeft className="w-4 h-4" />
                Back
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" disabled={submitting} onClick={() => handlePublish(true)}>
              Save draft
            </Button>
            {step < 6 ? (
              <Button onClick={handleContinue}>
                Continue
                <ArrowRight className="w-4 h-4" />
              </Button>
            ) : (
              <Button disabled={submitting} onClick={() => handlePublish(false)}>
                {submitting ? 'Publishing...' : 'Publish project'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
