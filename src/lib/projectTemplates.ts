import type { DifficultyLevel, ProjectCategory, ProjectType } from '../types/domain.ts';

export interface ProjectTemplate {
  id: string;
  label: string;
  summary: string;
  category: ProjectCategory;
  projectType: ProjectType;
  difficulty: DifficultyLevel;
  technologies: string[];
  requiredRoles: string[];
  collaboratorsSought: number;
  beginnersWelcome: boolean;
  problemPlaceholder: string;
  solutionPlaceholder: string;
  goals: string[];
  initialMilestoneTitle: string;
  initialTaskTitle: string;
  gettingStarted: string;
  license: string;
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: 'ai-ml',
    label: 'AI and machine learning',
    summary: 'Datasets, evaluation harnesses, model experiments, or inference tools.',
    category: 'AI and machine learning',
    projectType: 'research',
    difficulty: 'intermediate',
    technologies: ['Python', 'PyTorch', 'Jupyter'],
    requiredRoles: ['ML Engineer', 'Data Curator', 'Evaluation Reviewer'],
    collaboratorsSought: 3,
    beginnersWelcome: false,
    problemPlaceholder: 'What limitation in current models, datasets, or evaluations are you addressing?',
    solutionPlaceholder: 'Describe your proposed architecture, benchmark methodology, or open toolset.',
    goals: [
      'Define baseline metrics and reproducible evaluation scripts',
      'Document dataset sourcing, licensing, and known limitations',
      'Publish first benchmark run with reproducible instructions',
    ],
    initialMilestoneTitle: 'Baseline benchmark & evaluation spec',
    initialTaskTitle: 'Document problem scope and baseline dataset requirements',
    gettingStarted: 'Start by reviewing the evaluation criteria in Discussions and picking an open baseline task.',
    license: 'Apache-2.0',
  },
  {
    id: 'web-dev',
    label: 'Web development',
    summary: 'Web apps, local-first tools, accessible interfaces, or browser APIs.',
    category: 'Web development',
    projectType: 'new_idea',
    difficulty: 'beginner',
    technologies: ['TypeScript', 'React', 'SQLite'],
    requiredRoles: ['Frontend Engineer', 'Backend Engineer', 'UI Designer'],
    collaboratorsSought: 3,
    beginnersWelcome: true,
    problemPlaceholder: 'What user workflow is slow, fragmented, or underserved on the web today?',
    solutionPlaceholder: 'Outline the core product experience, data model, and key user flows.',
    goals: [
      'Validate core user flows with a minimal interactive prototype',
      'Establish accessible component and responsive layout standards',
      'Ship first usable end-to-end workflow',
    ],
    initialMilestoneTitle: 'Core flow prototype',
    initialTaskTitle: 'Outline user stories and primary navigation structure',
    gettingStarted: 'Check the open starter tasks to help shape wireframes, API contracts, or initial UI views.',
    license: 'MIT',
  },
  {
    id: 'mobile-dev',
    label: 'Mobile applications',
    summary: 'Cross-platform or native iOS/Android utilities and offline-first apps.',
    category: 'Mobile applications',
    projectType: 'new_idea',
    difficulty: 'intermediate',
    technologies: ['Kotlin', 'Swift', 'TypeScript'],
    requiredRoles: ['Mobile Engineer', 'Designer', 'QA Tester'],
    collaboratorsSought: 3,
    beginnersWelcome: true,
    problemPlaceholder: 'Which mobile use case needs a faster, cleaner, or offline-capable experience?',
    solutionPlaceholder: 'Explain the target platforms, offline sync approach, and core screens.',
    goals: [
      'Finalize target platform scope and offline storage strategy',
      'Build first navigable alpha build on emulator/device',
      'Test accessibility and small-screen usability',
    ],
    initialMilestoneTitle: 'Alpha build specification',
    initialTaskTitle: 'Define minimum viable screens and offline behavior',
    gettingStarted: 'Share which platforms or devices you can test on in the Team discussion thread.',
    license: 'MIT',
  },
  {
    id: 'hardware',
    label: 'Hardware and electronics',
    summary: 'Open-source PCBs, sensors, enclosures, or firmware-hardware builds.',
    category: 'Hardware',
    projectType: 'experimental',
    difficulty: 'intermediate',
    technologies: ['KiCad', 'C++', 'ESP32'],
    requiredRoles: ['Hardware Engineer', 'Firmware Developer', 'Mechanical Designer'],
    collaboratorsSought: 3,
    beginnersWelcome: false,
    problemPlaceholder: 'What physical measurement, device, or cost barrier are you trying to solve?',
    solutionPlaceholder: 'Describe the circuit blocks, enclosure constraints, and bill of materials goals.',
    goals: [
      'Draft system block diagram and initial bill of materials',
      'Validate sensor/controller selection against power constraints',
      'Complete first rev schematic review before fabrication',
    ],
    initialMilestoneTitle: 'Rev A schematic & BOM review',
    initialTaskTitle: 'Draft functional block diagram and power budget',
    gettingStarted: 'Review the component requirements before proposing PCB layout or firmware changes.',
    license: 'CERN-OHL-P-2.0',
  },
  {
    id: 'robotics',
    label: 'Robotics',
    summary: 'Telemetry, control loops, simulation environments, or autonomous systems.',
    category: 'Robotics',
    projectType: 'experimental',
    difficulty: 'advanced',
    technologies: ['ROS 2', 'C++', 'Python'],
    requiredRoles: ['Controls Engineer', 'Simulation Engineer', 'Embedded Developer'],
    collaboratorsSought: 4,
    beginnersWelcome: false,
    problemPlaceholder: 'Which autonomy, actuation, telemetry, or reliability problem are you tackling?',
    solutionPlaceholder: 'Summarize the control pipeline, simulation setup, and safety boundaries.',
    goals: [
      'Define sensor/actuator message interfaces and safety limits',
      'Stand up repeatable simulation test scenarios',
      'Document field testing checklist and telemetry format',
    ],
    initialMilestoneTitle: 'Simulation & interface freeze',
    initialTaskTitle: 'Specify message schemas and safety fail-safes',
    gettingStarted: 'Start with the simulation tasks—no physical hardware is required to contribute early.',
    license: 'Apache-2.0',
  },
  {
    id: 'research',
    label: 'Research',
    summary: 'Open inquiry, reproducible notebooks, literature syntheses, or benchmarks.',
    category: 'Research',
    projectType: 'research',
    difficulty: 'intermediate',
    technologies: ['Python', 'LaTeX', 'Jupyter'],
    requiredRoles: ['Researcher', 'Data Analyst', 'Technical Writer'],
    collaboratorsSought: 3,
    beginnersWelcome: true,
    problemPlaceholder: 'What open question, gap in literature, or reproducibility issue motivates this work?',
    solutionPlaceholder: 'Explain the proposed methodology, hypotheses, and planned artifacts.',
    goals: [
      'Compile key prior work and clarify open research questions',
      'Agree on reproducible experiment protocol and data format',
      'Publish first open research note or replication report',
    ],
    initialMilestoneTitle: 'Literature review & protocol',
    initialTaskTitle: 'Collect foundational papers and define methodology notes',
    gettingStarted: 'Join the research question thread to suggest references or critique the draft protocol.',
    license: 'CC-BY-4.0',
  },
  {
    id: 'open-source-tools',
    label: 'Open-source tools',
    summary: 'CLIs, libraries, linters, compilers, or developer workflow utilities.',
    category: 'Developer tools',
    projectType: 'new_idea',
    difficulty: 'intermediate',
    technologies: ['TypeScript', 'Rust', 'SQLite'],
    requiredRoles: ['Systems Engineer', 'Documentation Writer', 'Tester'],
    collaboratorsSought: 3,
    beginnersWelcome: true,
    problemPlaceholder: 'What repetitive or error-prone engineering workflow needs a sharper tool?',
    solutionPlaceholder: 'Describe the CLI/API interface, zero-config defaults, and core trade-offs.',
    goals: [
      'Draft API/CLI specification and core non-goals',
      'Implement vertical slice with automated unit tests',
      'Write concise installation and usage documentation',
    ],
    initialMilestoneTitle: 'Design RFC & vertical slice',
    initialTaskTitle: 'Write minimal CLI/API contract and example usage',
    gettingStarted: 'Read the open RFC discussion and pick a scoped task labeled good-first-task.',
    license: 'MIT',
  },
  {
    id: 'games',
    label: 'Game development',
    summary: 'Engines, shaders, procedural tools, or collaborative indie prototypes.',
    category: 'Game development',
    projectType: 'new_idea',
    difficulty: 'beginner',
    technologies: ['Rust', 'WebGPU', 'Godot'],
    requiredRoles: ['Gameplay Engineer', 'Technical Artist', 'Sound Designer'],
    collaboratorsSought: 4,
    beginnersWelcome: true,
    problemPlaceholder: 'What core mechanic, engine capability, or player experience are you exploring?',
    solutionPlaceholder: 'Summarize the playable loop, technical architecture, and scope limits.',
    goals: [
      'Agree on core gameplay loop and art direction constraints',
      'Build first playable greybox prototype',
      'Run initial playtest and record feedback notes',
    ],
    initialMilestoneTitle: 'Playable greybox prototype',
    initialTaskTitle: 'Write concise one-page design and scope brief',
    gettingStarted: 'Introduce your craft (code, art, audio, or testing) and pick a scoped prototype task.',
    license: 'MIT',
  },
  {
    id: 'science-engineering',
    label: 'Science and engineering',
    summary: 'Simulations, visualization instruments, field data, or CAD utilities.',
    category: 'Research',
    projectType: 'research',
    difficulty: 'intermediate',
    technologies: ['Python', 'Rust', 'Three.js'],
    requiredRoles: ['Domain Engineer', 'Visualization Developer', 'Reviewer'],
    collaboratorsSought: 3,
    beginnersWelcome: true,
    problemPlaceholder: 'What scientific calculation, model, or visualization challenge needs better tooling?',
    solutionPlaceholder: 'Describe numerical assumptions, input/output formats, and validation checks.',
    goals: [
      'Document governing equations, units, and validation cases',
      'Implement clean reference solver or data parser',
      'Verify outputs against known analytical or field benchmarks',
    ],
    initialMilestoneTitle: 'Validation reference dataset',
    initialTaskTitle: 'Document physical units, assumptions, and reference cases',
    gettingStarted: 'Domain experts and software engineers are both welcome—start by reviewing the validation spec.',
    license: 'MIT',
  },
  {
    id: 'independent',
    label: 'Other independent project',
    summary: 'Flexible starting point for interdisciplinary or unconventional ideas.',
    category: 'Other',
    projectType: 'new_idea',
    difficulty: 'beginner',
    technologies: ['Documentation', 'TypeScript'],
    requiredRoles: ['Collaborator', 'Designer', 'Reviewer'],
    collaboratorsSought: 2,
    beginnersWelcome: true,
    problemPlaceholder: 'What problem or opportunity prompted this project?',
    solutionPlaceholder: 'How do you plan to explore or build a practical solution?',
    goals: [
      'Clarify project scope and expected outcomes',
      'Invite initial collaborators and divide first tasks',
    ],
    initialMilestoneTitle: 'Founding scope & roadmap',
    initialTaskTitle: 'Draft project objectives and contributor guide',
    gettingStarted: 'Share what caught your interest about this project and how you would like to help.',
    license: 'MIT',
  },
];

/**
 * Formats guided Problem Statement & Proposed Solution into a clean fullDescription
 * compatible with the existing D1 `projects.full_description` column.
 */
export function composeProjectDescription(input: {
  problemStatement: string;
  proposedSolution: string;
  additionalContext: string;
}): string {
  const problem = input.problemStatement.trim();
  const solution = input.proposedSolution.trim();
  const extra = input.additionalContext.trim();

  const sections: string[] = [];
  if (problem) {
    sections.push(`Problem\n${problem}`);
  }
  if (solution) {
    sections.push(`Proposed solution\n${solution}`);
  }
  if (extra) {
    sections.push(sections.length > 0 ? `Context\n${extra}` : extra);
  }
  return sections.join('\n\n').trim();
}
