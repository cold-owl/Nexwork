import { type FormEvent, useEffect, useState } from 'react';
import { Archive, RotateCcw } from 'lucide-react';
import {
  PROJECT_CATEGORIES,
  type DifficultyLevel,
  type ProjectCategory,
  type ProjectDetail,
  type ProjectType,
} from '../../types/domain';
import { Button } from '../ui/Button';

export interface ProjectSettingsPayload {
  name: string;
  shortDescription: string;
  fullDescription: string;
  category: ProjectCategory;
  projectType: ProjectType;
  difficulty: DifficultyLevel;
  visibility: 'public' | 'unlisted';
  license: string;
  repositoryUrl: string | null;
  technologies: string[];
  requiredRoles: string[];
  goals: string[];
  gettingStarted: string;
  contributionGuidelines: string;
  codeOfConduct: string;
  collaboratorsSought: number;
  beginnersWelcome: boolean;
  acceptingContributors: boolean;
  isDraft: boolean;
}

interface WorkspaceSettingsTabProps {
  project: ProjectDetail;
  canArchive: boolean;
  busyAction: string | null;
  notice: { kind: 'status' | 'error'; text: string } | null;
  onSaveSettings: (payload: ProjectSettingsPayload) => Promise<void>;
  onToggleArchive: () => Promise<void>;
}

export function WorkspaceSettingsTab({
  project,
  canArchive,
  busyAction,
  notice,
  onSaveSettings,
  onToggleArchive,
}: WorkspaceSettingsTabProps) {
  const [cfgName, setCfgName] = useState(project.name);
  const [cfgShortDesc, setCfgShortDesc] = useState(project.shortDescription);
  const [cfgFullDesc, setCfgFullDesc] = useState(project.fullDescription);
  const [cfgCategory, setCfgCategory] = useState<ProjectCategory>(project.category);
  const [cfgType, setCfgType] = useState<ProjectType>(project.projectType);
  const [cfgDifficulty, setCfgDifficulty] = useState<DifficultyLevel>(project.difficulty);
  const [cfgVisibility, setCfgVisibility] = useState<'public' | 'unlisted'>(project.visibility);
  const [cfgLicense, setCfgLicense] = useState(project.license);
  const [cfgRepoUrl, setCfgRepoUrl] = useState(project.repositoryUrl ?? '');
  const [cfgTech, setCfgTech] = useState(project.technologies.join(', '));
  const [cfgRoles, setCfgRoles] = useState(project.requiredRoles.join(', '));
  const [cfgGoals, setCfgGoals] = useState(project.goals.join('\n'));
  const [cfgGettingStarted, setCfgGettingStarted] = useState(project.gettingStarted ?? '');
  const [cfgGuidelines, setCfgGuidelines] = useState(project.contributionGuidelines ?? '');
  const [cfgCodeOfConduct, setCfgCodeOfConduct] = useState(project.codeOfConduct ?? '');
  const [cfgCollaboratorsSought, setCfgCollaboratorsSought] = useState(project.collaboratorsSought);
  const [cfgBeginnersWelcome, setCfgBeginnersWelcome] = useState(project.beginnersWelcome);
  const [cfgAccepting, setCfgAccepting] = useState(project.acceptingContributors);
  const [cfgIsDraft, setCfgIsDraft] = useState(project.isDraft);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    setCfgName(project.name);
    setCfgShortDesc(project.shortDescription);
    setCfgFullDesc(project.fullDescription);
    setCfgCategory(project.category);
    setCfgType(project.projectType);
    setCfgDifficulty(project.difficulty);
    setCfgVisibility(project.visibility);
    setCfgLicense(project.license);
    setCfgRepoUrl(project.repositoryUrl ?? '');
    setCfgTech(project.technologies.join(', '));
    setCfgRoles(project.requiredRoles.join(', '));
    setCfgGoals(project.goals.join('\n'));
    setCfgGettingStarted(project.gettingStarted ?? '');
    setCfgGuidelines(project.contributionGuidelines ?? '');
    setCfgCodeOfConduct(project.codeOfConduct ?? '');
    setCfgCollaboratorsSought(project.collaboratorsSought);
    setCfgBeginnersWelcome(project.beginnersWelcome);
    setCfgAccepting(project.acceptingContributors);
    setCfgIsDraft(project.isDraft);
  }, [project]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      name: cfgName.trim(),
      shortDescription: cfgShortDesc.trim(),
      fullDescription: cfgFullDesc.trim(),
      category: cfgCategory,
      projectType: cfgType,
      difficulty: cfgDifficulty,
      visibility: cfgVisibility,
      license: cfgLicense.trim() || 'MIT',
      repositoryUrl: cfgRepoUrl.trim() || null,
      technologies: cfgTech.split(',').map((s) => s.trim()).filter(Boolean),
      requiredRoles: cfgRoles.split(',').map((s) => s.trim()).filter(Boolean),
      goals: cfgGoals.split('\n').map((s) => s.trim()).filter(Boolean),
      gettingStarted: cfgGettingStarted.trim(),
      contributionGuidelines: cfgGuidelines.trim(),
      codeOfConduct: cfgCodeOfConduct.trim(),
      collaboratorsSought: Number(cfgCollaboratorsSought) || 4,
      beginnersWelcome: cfgBeginnersWelcome,
      acceptingContributors: cfgAccepting,
      isDraft: cfgIsDraft,
    });
  };

  return (
    <div className="max-w-3xl space-y-10">
      <form onSubmit={handleSubmit} className="space-y-8">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Project settings</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Update project details, governance, visibility, or link a repository URL as the project evolves.
          </p>
        </div>

        {/* Basics */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-line">
          <h3 className="sm:col-span-2 text-xs font-semibold text-ink pt-2">Basics &amp; narrative</h3>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-name" className="block text-xs font-medium text-ink mb-1.5">
              Project name
            </label>
            <input
              id="cfg-name"
              required
              minLength={3}
              maxLength={80}
              value={cfgName}
              onChange={(e) => setCfgName(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-short" className="block text-xs font-medium text-ink mb-1.5">
              Short summary
            </label>
            <input
              id="cfg-short"
              required
              minLength={12}
              maxLength={180}
              value={cfgShortDesc}
              onChange={(e) => setCfgShortDesc(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-full" className="block text-xs font-medium text-ink mb-1.5">
              Full description
            </label>
            <textarea
              id="cfg-full"
              required
              minLength={20}
              maxLength={4000}
              rows={5}
              value={cfgFullDesc}
              onChange={(e) => setCfgFullDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-goals" className="block text-xs font-medium text-ink mb-1.5">
              Goals (one per line)
            </label>
            <textarea
              id="cfg-goals"
              rows={3}
              value={cfgGoals}
              onChange={(e) => setCfgGoals(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
        </section>

        {/* Classification & stack */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-line">
          <h3 className="sm:col-span-2 text-xs font-semibold text-ink">Classification &amp; stack</h3>
          <div>
            <label htmlFor="cfg-cat" className="block text-xs font-medium text-ink mb-1.5">
              Category
            </label>
            <select
              id="cfg-cat"
              value={cfgCategory}
              onChange={(e) => setCfgCategory(e.target.value as ProjectCategory)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            >
              {PROJECT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="cfg-type" className="block text-xs font-medium text-ink mb-1.5">
              Project type
            </label>
            <select
              id="cfg-type"
              value={cfgType}
              onChange={(e) => setCfgType(e.target.value as ProjectType)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            >
              <option value="new_idea">New idea (no repo required)</option>
              <option value="existing_repo">Existing repository</option>
              <option value="research">Research</option>
              <option value="experimental">Experimental</option>
            </select>
          </div>
          <div>
            <label htmlFor="cfg-diff" className="block text-xs font-medium text-ink mb-1.5">
              Difficulty
            </label>
            <select
              id="cfg-diff"
              value={cfgDifficulty}
              onChange={(e) => setCfgDifficulty(e.target.value as DifficultyLevel)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            >
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
          </div>
          <div>
            <label htmlFor="cfg-vis" className="block text-xs font-medium text-ink mb-1.5">
              Visibility
            </label>
            <select
              id="cfg-vis"
              value={cfgVisibility}
              onChange={(e) => setCfgVisibility(e.target.value as 'public' | 'unlisted')}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            >
              <option value="public">Public (listed in Discover)</option>
              <option value="unlisted">Unlisted (direct link only)</option>
            </select>
          </div>
          <div>
            <label htmlFor="cfg-license" className="block text-xs font-medium text-ink mb-1.5">
              License
            </label>
            <input
              id="cfg-license"
              value={cfgLicense}
              onChange={(e) => setCfgLicense(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink font-mono"
            />
          </div>
          <div>
            <label htmlFor="cfg-sought" className="block text-xs font-medium text-ink mb-1.5">
              Team size sought
            </label>
            <input
              id="cfg-sought"
              type="number"
              min={1}
              max={50}
              value={cfgCollaboratorsSought}
              onChange={(e) => setCfgCollaboratorsSought(Number(e.target.value))}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink font-mono tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-repo" className="block text-xs font-medium text-ink mb-1.5">
              Repository URL (optional)
            </label>
            <input
              id="cfg-repo"
              type="url"
              value={cfgRepoUrl}
              onChange={(e) => setCfgRepoUrl(e.target.value)}
              placeholder="https://github.com/org/repo"
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div>
            <label htmlFor="cfg-tech" className="block text-xs font-medium text-ink mb-1.5">
              Technologies (comma-separated)
            </label>
            <input
              id="cfg-tech"
              value={cfgTech}
              onChange={(e) => setCfgTech(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div>
            <label htmlFor="cfg-roles" className="block text-xs font-medium text-ink mb-1.5">
              Roles needed (comma-separated)
            </label>
            <input
              id="cfg-roles"
              value={cfgRoles}
              onChange={(e) => setCfgRoles(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
        </section>

        {/* Governance */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-line">
          <h3 className="sm:col-span-2 text-xs font-semibold text-ink">Onboarding &amp; governance</h3>
          <div className="sm:col-span-2">
            <label htmlFor="cfg-start" className="block text-xs font-medium text-ink mb-1.5">
              Getting started instructions
            </label>
            <textarea
              id="cfg-start"
              rows={2}
              value={cfgGettingStarted}
              onChange={(e) => setCfgGettingStarted(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div>
            <label htmlFor="cfg-guidelines" className="block text-xs font-medium text-ink mb-1.5">
              Contribution guidelines
            </label>
            <textarea
              id="cfg-guidelines"
              rows={3}
              value={cfgGuidelines}
              onChange={(e) => setCfgGuidelines(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
          <div>
            <label htmlFor="cfg-coc" className="block text-xs font-medium text-ink mb-1.5">
              Code of conduct
            </label>
            <textarea
              id="cfg-coc"
              rows={3}
              value={cfgCodeOfConduct}
              onChange={(e) => setCfgCodeOfConduct(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-surface border border-line rounded-md text-ink"
            />
          </div>
        </section>

        {/* Flags */}
        <section className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-4 border-t border-line">
          <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={cfgAccepting}
              onChange={(e) => setCfgAccepting(e.target.checked)}
              className="rounded border-line-strong accent-accent"
            />
            Accepting contributors
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={cfgBeginnersWelcome}
              onChange={(e) => setCfgBeginnersWelcome(e.target.checked)}
              className="rounded border-line-strong accent-accent"
            />
            Beginners welcome
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={cfgIsDraft}
              onChange={(e) => setCfgIsDraft(e.target.checked)}
              className="rounded border-line-strong accent-accent"
            />
            Save as private draft
          </label>
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busyAction === 'save-settings'}>
            {busyAction === 'save-settings' ? 'Saving...' : 'Save changes'}
          </Button>
          {notice ? (
            <span
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={`text-xs ${notice.kind === 'error' ? 'text-danger' : 'text-ink-secondary'}`}
            >
              {notice.text}
            </span>
          ) : null}
        </div>
      </form>

      {canArchive ? (
        <section className="pt-8 border-t border-line space-y-3">
          <h3 className="text-base font-semibold text-ink">
            {project.archivedAt ? 'Restore project' : 'Archive project'}
          </h3>
          <p className="text-sm text-ink-secondary max-w-xl leading-relaxed">
            {project.archivedAt
              ? 'Restoring returns this project to public discovery if visibility is public and draft is unchecked.'
              : 'Archiving hides this project from public discovery, search, and public profile contribution lists without deleting history.'}
          </p>
          {confirmArchive ? (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={busyAction === 'archive'}
                onClick={async () => {
                  await onToggleArchive();
                  setConfirmArchive(false);
                }}
              >
                {busyAction === 'archive'
                  ? 'Updating...'
                  : project.archivedAt
                    ? 'Confirm restore'
                    : 'Confirm archive'}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmArchive(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setConfirmArchive(true)}>
              {project.archivedAt ? (
                <>
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  Restore project
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" aria-hidden="true" />
                  Archive project
                </>
              )}
            </Button>
          )}
        </section>
      ) : null}
    </div>
  );
}
