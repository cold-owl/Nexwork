export interface ReadinessCheckItem {
  id: string;
  label: string;
  passed: boolean;
  optional: boolean;
  hint: string;
  targetStep?: number;
  targetTab?: 'tasks' | 'roadmap' | 'settings';
}

export interface ProjectReadinessInput {
  name: string;
  shortDescription: string;
  fullDescription: string;
  technologies: string[];
  requiredRoles: string[];
  goals: string[];
  gettingStarted: string;
  contributionGuidelines: string;
  codeOfConduct: string;
  hasRepository: boolean;
  hasInitialTask: boolean;
  hasInitialMilestone: boolean;
  maturityLevel?: 'idea' | 'active' | 'established';
}

export interface ProjectReadinessReport {
  items: ReadinessCheckItem[];
  recommendedTotal: number;
  recommendedPassed: number;
  summary: string;
}

/**
 * Evaluates collaborator readiness without blocking early-stage ideas.
 * Repository linkage is intentionally optional for Level 1 ideas.
 */
export function evaluateProjectReadiness(input: ProjectReadinessInput): ProjectReadinessReport {
  const repoOptional = !input.maturityLevel || input.maturityLevel === 'idea';

  const items: ReadinessCheckItem[] = [
    {
      id: 'purpose',
      label: 'Clear name and summary',
      passed: input.name.trim().length >= 3 && input.shortDescription.trim().length >= 12,
      optional: false,
      hint: 'Give visitors a concrete 1-sentence summary of what the project builds.',
      targetStep: 1,
      targetTab: 'settings',
    },
    {
      id: 'narrative',
      label: 'Problem and proposed approach',
      passed: input.fullDescription.trim().length >= 40,
      optional: false,
      hint: 'Explain the problem being solved and your proposed direction (at least 40 characters).',
      targetStep: 1,
      targetTab: 'settings',
    },
    {
      id: 'stack',
      label: 'Technologies or domains listed',
      passed: input.technologies.length >= 1,
      optional: false,
      hint: 'Add at least one tool, language, or broad domain so contributors can discover it.',
      targetStep: 3,
      targetTab: 'settings',
    },
    {
      id: 'roles',
      label: 'Collaborator roles specified',
      passed: input.requiredRoles.length >= 1,
      optional: false,
      hint: 'List the roles or perspectives you need (e.g., Designer, Firmware Developer, Reviewer).',
      targetStep: 4,
      targetTab: 'settings',
    },
    {
      id: 'goals',
      label: 'Initial goals defined',
      passed: input.goals.length >= 1,
      optional: false,
      hint: 'Add 1–3 concrete goals so potential teammates understand where things are heading.',
      targetStep: 5,
      targetTab: 'settings',
    },
    {
      id: 'onboarding',
      label: 'Getting started or contribution notes',
      passed:
        input.gettingStarted.trim().length >= 10 ||
        input.contributionGuidelines.trim().length >= 10,
      optional: false,
      hint: 'Tell a newcomer what to read or do first after opening the project.',
      targetStep: 5,
      targetTab: 'settings',
    },
    {
      id: 'plan',
      label: 'Starter task or initial milestone',
      passed: input.hasInitialTask || input.hasInitialMilestone,
      optional: false,
      hint: 'Create at least one open task or milestone so collaborators can contribute immediately.',
      targetStep: 5,
      targetTab: 'tasks',
    },
    {
      id: 'governance',
      label: 'Code of conduct (recommended for growing teams)',
      passed: input.codeOfConduct.trim().length >= 10,
      optional: true,
      hint: 'Set expectations for constructive, respectful reviews and discussions.',
      targetStep: 6,
      targetTab: 'settings',
    },
    {
      id: 'repository',
      label: repoOptional ? 'Repository link (optional for ideas)' : 'Repository linked',
      passed: input.hasRepository,
      optional: repoOptional,
      hint: repoOptional
        ? 'Not required to publish an idea. Link a repository later when code is ready.'
        : 'Link a source repository to help active teams review code and releases.',
      targetStep: 2,
      targetTab: 'settings',
    },
  ];

  const requiredChecks = items.filter((item) => !item.optional);
  const recommendedPassed = requiredChecks.filter((item) => item.passed).length;
  const recommendedTotal = requiredChecks.length;

  let summary = '';
  if (recommendedPassed === recommendedTotal) {
    summary = 'Strong collaborator readiness. All core onboarding details are in place.';
  } else if (recommendedPassed >= Math.ceil(recommendedTotal * 0.6)) {
    summary = 'Good start. Filling the remaining items helps potential collaborators decide how to help.';
  } else {
    summary = 'Early draft. You can still publish an idea now and fill in details with your founding team.';
  }

  return {
    items,
    recommendedTotal,
    recommendedPassed,
    summary,
  };
}
