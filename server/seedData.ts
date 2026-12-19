import type {
  CommunityCategory,
  ContributionReviewStatus,
  ContributionType,
  DifficultyLevel,
  DiscussionKind,
  MaturityLevel,
  MemberRole,
  MembershipStatus,
  MilestoneStatus,
  NotificationType,
  PlatformRole,
  ProjectCategory,
  ProjectType,
  ReportTargetType,
  TaskPriority,
  TaskStatus,
  VerificationStatus,
} from '../src/types/domain.ts';

export interface StoredUser {
  id: string;
  username: string;
  email: string;
  passwordHash: string | null;
  displayName: string;
  bio: string;
  location: string;
  avatarUrl: string | null;
  githubUsername: string | null;
  githubUrl: string | null;
  availability: 'open' | 'selective' | 'busy';
  platformRole: PlatformRole;
  skills: string[];
  interests: string[];
  emailVerified: boolean;
  isDemo: boolean;
  deactivatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
}

export interface StoredProject {
  id: string;
  slug: string;
  ownerId: string;
  name: string;
  shortDescription: string;
  fullDescription: string;
  category: ProjectCategory;
  projectType: ProjectType;
  maturityLevel: MaturityLevel;
  difficulty: DifficultyLevel;
  visibility: 'public' | 'unlisted';
  license: string;
  acceptingContributors: boolean;
  beginnersWelcome: boolean;
  collaboratorsSought: number;
  repositoryUrl: string | null;
  gettingStarted: string;
  goals: string[];
  contributionGuidelines: string;
  codeOfConduct: string;
  bannerUrl: string | null;
  technologies: string[];
  requiredRoles: string[];
  isDraft: boolean;
  isDemo: boolean;
  archivedAt?: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMember {
  id: string;
  projectId: string;
  userId: string;
  role: MemberRole;
  membershipStatus: MembershipStatus;
  requestMessage?: string;
  requestSkills?: string;
  joinedAt: string;
}

export interface StoredTask {
  id: string;
  projectId: string;
  creatorId: string;
  assignedUserId: string | null;
  milestoneId?: string | null;
  title: string;
  description: string;
  difficulty: DifficultyLevel;
  status: TaskStatus;
  priority: TaskPriority;
  labels: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredTaskComment {
  id: string;
  taskId: string;
  userId: string;
  content: string;
  createdAt: string;
}

export interface StoredReport {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  createdAt: string;
}

export interface StoredMilestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  dueDate: string | null;
  status: MilestoneStatus;
}

export interface StoredComment {
  id: string;
  discussionId: string;
  userId: string;
  content: string;
  createdAt: string;
}

export interface StoredDiscussion {
  id: string;
  projectId: string;
  userId: string;
  title: string;
  content: string;
  kind: DiscussionKind;
  createdAt: string;
  updatedAt: string;
}

export interface StoredContribution {
  id: string;
  projectId: string;
  userId: string;
  contributionType: ContributionType;
  description: string;
  evidenceUrl: string | null;
  verificationStatus: VerificationStatus;
  reviewedByUserId: string | null;
  reviewStatus?: ContributionReviewStatus;
  reviewNote?: string;
  reviewedAt?: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface StoredCommunityPost {
  id: string;
  userId: string;
  projectId: string | null;
  category: CommunityCategory;
  title: string;
  content: string;
  reactedUserIds: string[];
  comments: Array<{
    id: string;
    userId: string;
    content: string;
    createdAt: string;
  }>;
  isDemo: boolean;
  createdAt: string;
}

export interface StoredNotification {
  id: string;
  userId: string;
  type: NotificationType;
  content: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface StoredBookmark {
  id: string;
  userId: string;
  projectId: string;
  createdAt: string;
}

export interface StoredActivity {
  id: string;
  projectId: string;
  actorId: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface SeedDatabase {
  users: StoredUser[];
  sessions: StoredSession[];
  projects: StoredProject[];
  members: StoredMember[];
  tasks: StoredTask[];
  taskComments: StoredTaskComment[];
  milestones: StoredMilestone[];
  discussions: StoredDiscussion[];
  comments: StoredComment[];
  contributions: StoredContribution[];
  communityPosts: StoredCommunityPost[];
  notifications: StoredNotification[];
  bookmarks: StoredBookmark[];
  reports: StoredReport[];
  activity: StoredActivity[];
}

export function createSeedDatabase(): SeedDatabase {
  return {
    users: [
      {
        id: 'u-elena',
        username: 'elena-vance',
        email: 'elena@example.invalid',
        passwordHash: null,
        displayName: 'Elena Vance',
        bio: 'Systems and graphics engineer focused on deterministic simulations and WebGPU rendering pipelines.',
        location: 'Zurich',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'open',
        platformRole: 'user',
        skills: ['Rust', 'WebGPU', 'TypeScript', 'C++'],
        interests: ['Game Engines', 'Spatial Computing', 'Compilers'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-09-12T10:00:00Z',
        updatedAt: '2026-12-10T14:20:00Z',
      },
      {
        id: 'u-marcus',
        username: 'marcus-chen',
        email: 'marcus@example.invalid',
        passwordHash: null,
        displayName: 'Marcus Chen',
        bio: 'Distributed systems engineer building fault-tolerant tooling and reproducible cluster benchmarks.',
        location: 'Toronto',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'open',
        platformRole: 'user',
        skills: ['Go', 'Rust', 'Distributed Systems', 'SQLite'],
        interests: ['Consensus Protocols', 'Observability', 'Storage Engines'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-09-18T11:30:00Z',
        updatedAt: '2026-12-14T09:15:00Z',
      },
      {
        id: 'u-nadia',
        username: 'nadia-okafor',
        email: 'nadia@example.invalid',
        passwordHash: null,
        displayName: 'Nadia Okafor',
        bio: 'Embedded firmware engineer and PCB designer building low-power field telemetry hardware.',
        location: 'Lagos',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'selective',
        platformRole: 'user',
        skills: ['C', 'Embedded Rust', 'KiCad', 'Signal Processing'],
        interests: ['Open Hardware', 'Robotics', 'Environmental Monitoring'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-10-02T08:00:00Z',
        updatedAt: '2026-12-12T16:40:00Z',
      },
      {
        id: 'u-tomas',
        username: 'tomas-lind',
        email: 'tomas@example.invalid',
        passwordHash: null,
        displayName: 'Tomas Lind',
        bio: 'Computational scientist visualizing fluid dynamics and geophysical elevation datasets on the web.',
        location: 'Stockholm',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'open',
        platformRole: 'user',
        skills: ['Python', 'GLSL', 'Three.js', 'NumPy'],
        interests: ['Scientific Visualization', 'Geophysics', 'Cartography'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-10-14T15:00:00Z',
        updatedAt: '2026-12-16T11:05:00Z',
      },
      {
        id: 'u-priya',
        username: 'priya-raman',
        email: 'priya@example.invalid',
        passwordHash: null,
        displayName: 'Priya Raman',
        bio: 'ML evaluation engineer researching grounded citation retrieval and reproducible benchmark suites.',
        location: 'Bengaluru',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'open',
        platformRole: 'user',
        skills: ['Python', 'PyTorch', 'TypeScript', 'Evaluation'],
        interests: ['Information Retrieval', 'Research Tools', 'Accessibility'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-10-25T13:00:00Z',
        updatedAt: '2026-12-15T12:00:00Z',
      },
      {
        id: 'u-jonas',
        username: 'jonas-beck',
        email: 'jonas@example.invalid',
        passwordHash: null,
        displayName: 'Jonas Beck',
        bio: 'Tooling engineer focused on fast terminal interfaces, schema migration workflows, and documentation DX.',
        location: 'Berlin',
        avatarUrl: null,
        githubUsername: null,
        githubUrl: null,
        availability: 'selective',
        platformRole: 'user',
        skills: ['TypeScript', 'Node.js', 'CLI Design', 'Testing'],
        interests: ['Developer Tools', 'Databases', 'Static Analysis'],
        emailVerified: true,
        isDemo: true,
        createdAt: '2026-11-01T09:00:00Z',
        updatedAt: '2026-12-18T06:30:00Z',
      },
    ],
    sessions: [],
    projects: [
      {
        id: 'p-kestrel-engine',
        slug: 'kestrel-spatial-engine',
        ownerId: 'u-elena',
        name: 'Kestrel Spatial Engine',
        shortDescription: 'Modular, data-oriented 3D terrain and physics engine written in Rust with WebGPU bindings.',
        fullDescription:
          'Kestrel explores deterministic fixed-timestep simulation and zero-allocation scene graphs for engineering simulations and independent tooling. Our goal is a compact runtime with readable internals that contributors can learn from without wading through legacy abstractions.',
        category: 'Game development',
        projectType: 'existing_repo',
        maturityLevel: 'established',
        difficulty: 'intermediate',
        visibility: 'public',
        license: 'Apache-2.0',
        acceptingContributors: true,
        beginnersWelcome: true,
        collaboratorsSought: 4,
        repositoryUrl: null,
        gettingStarted:
          'Review the architecture overview in Discussions, inspect the deterministic replay RFC, and pick up an open task labeled beginner or shader.',
        goals: [
          'Stabilize WebGPU shader hot-reload pipeline across desktop browsers',
          'Publish deterministic binary replay format specification v1',
          'Expand terrain LOD streaming benchmarks and contributor docs',
        ],
        contributionGuidelines:
          'Every change affecting simulation timing must include a deterministic regression test. Open a discussion before adding new crate dependencies.',
        codeOfConduct:
          'Critique code and architectural trade-offs directly while treating every contributor with respect and patience.',
        bannerUrl: '/src/assets/images/project_game_engine_1797659979318.jpg',
        technologies: ['Rust', 'WebGPU', 'TypeScript', 'WGSL'],
        requiredRoles: ['Graphics Engineer', 'Technical Writer', 'QA Contributor'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-18T17:40:00Z',
        createdAt: '2026-09-20T12:00:00Z',
        updatedAt: '2026-12-18T17:40:00Z',
      },
      {
        id: 'p-quorum-lab',
        slug: 'quorum-consensus-lab',
        ownerId: 'u-marcus',
        name: 'Quorum Consensus Lab',
        shortDescription: 'Interactive fault-injection workbench for experimenting with Raft, Paxos, and CRDT state replication.',
        fullDescription:
          'Quorum turns distributed consensus failure modes into repeatable experiments. Contributors build deterministic network partition schedules, trace viewers, and clear explanations so students and systems engineers can inspect every election timeout and log compaction step.',
        category: 'Systems programming',
        projectType: 'existing_repo',
        maturityLevel: 'active',
        difficulty: 'advanced',
        visibility: 'public',
        license: 'MIT',
        acceptingContributors: true,
        beginnersWelcome: false,
        collaboratorsSought: 3,
        repositoryUrl: null,
        gettingStarted:
          'Read the simulator determinism invariants before editing packet scheduling. Post benchmark ideas in Technical Decisions.',
        goals: [
          'Model asymmetric packet loss and clock skew schedules',
          'Add step-through CRDT causal tree inspector',
          'Export reproducible trace bundles for classroom demos',
        ],
        contributionGuidelines:
          'Use deterministic PRNG seeds in all fault scenarios so failing schedules can always be replayed locally.',
        codeOfConduct: 'Share reproducible evidence and keep review feedback constructive and concrete.',
        bannerUrl: '/src/assets/images/project_distributed_lab_1797659980948.jpg',
        technologies: ['Go', 'Rust', 'TypeScript', 'SQLite'],
        requiredRoles: ['Systems Engineer', 'UI Engineer'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-17T21:15:00Z',
        createdAt: '2026-10-08T10:00:00Z',
        updatedAt: '2026-12-17T21:15:00Z',
      },
      {
        id: 'p-open-field',
        slug: 'open-field-telemetry',
        ownerId: 'u-nadia',
        name: 'Open Field Telemetry',
        shortDescription: 'CNC-enclosure sensor node and low-power firmware stack for solar air-quality and vibration logging.',
        fullDescription:
          'An open-hardware monitoring node designed to survive dust, heat, and intermittent connectivity without proprietary cloud lock-in. Includes KiCad schematics, machined aluminum enclosure CAD, and embedded Rust firmware with ring-buffer SD logging.',
        category: 'Hardware',
        projectType: 'existing_repo',
        maturityLevel: 'active',
        difficulty: 'intermediate',
        visibility: 'public',
        license: 'CERN-OHL-P-2.0',
        acceptingContributors: true,
        beginnersWelcome: true,
        collaboratorsSought: 3,
        repositoryUrl: null,
        gettingStarted:
          'Check hardware revision 0.4 notes and pick a calibration script, enclosure tolerance review, or documentation task.',
        goals: [
          'Lower deep-sleep current draw below 18 uA across sensor bus',
          'Validate thermal drift correction against reference station logs',
          'Publish step-by-step field assembly guide with bill of materials',
        ],
        contributionGuidelines:
          'Hardware revisions require clear part substitutions for regionally available components.',
        codeOfConduct: 'Credit prior schematics and document safety checks for lithium battery packs.',
        bannerUrl: '/src/assets/images/project_robotics_telemetry_1797659979683.jpg',
        technologies: ['Embedded Rust', 'C', 'KiCad', 'Python'],
        requiredRoles: ['Firmware Engineer', 'Mechanical Designer', 'Documentation Lead'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-16T14:25:00Z',
        createdAt: '2026-10-21T09:00:00Z',
        updatedAt: '2026-12-16T14:25:00Z',
      },
      {
        id: 'p-contour-atlas',
        slug: 'contour-fluid-atlas',
        ownerId: 'u-tomas',
        name: 'Contour Fluid Atlas',
        shortDescription: 'Browser-native layered elevation and streamline renderer for public geophysical and ocean datasets.',
        fullDescription:
          'Currently in the Idea stage with early shader prototypes and sample bathymetry notes. Looking for collaborators with numerical methods, geospatial data engineering, or accessible scientific visualization experience to form the founding team.',
        category: 'Research',
        projectType: 'new_idea',
        maturityLevel: 'idea',
        difficulty: 'intermediate',
        visibility: 'public',
        license: 'MIT',
        acceptingContributors: true,
        beginnersWelcome: true,
        collaboratorsSought: 5,
        repositoryUrl: null,
        gettingStarted:
          'No repository required to join the initial design discussions. Introduce your background and which dataset or rendering layer interests you.',
        goals: [
          'Specify progressive elevation tile format for low-bandwidth devices',
          'Prototype Runge-Kutta streamline integration in WebGL2',
          'Design colorblind-safe contour palettes for both light and dark modes',
        ],
        contributionGuidelines: 'Cite public dataset licenses and preserve attribution metadata.',
        codeOfConduct: 'Welcome newcomers from scientific and engineering backgrounds alike.',
        bannerUrl: '/src/assets/images/project_scientific_viz_1797659980894.jpg',
        technologies: ['Three.js', 'GLSL', 'TypeScript', 'Python'],
        requiredRoles: ['Data Engineer', 'Visualization Designer', 'Frontend Engineer'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-18T11:10:00Z',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-18T11:10:00Z',
      },
      {
        id: 'p-citebench',
        slug: 'citebench-research-notebook',
        ownerId: 'u-priya',
        name: 'CiteBench Research Notebook',
        shortDescription: 'Local-first literature synthesis workbench that tracks exact page-level citations for ML research teams.',
        fullDescription:
          'Built to reduce unsupported claims in literature reviews. CiteBench links research notes directly to parsed PDF spans and offers reproducible evaluation harnesses for testing retrieval pipelines without vendor lock-in.',
        category: 'AI and machine learning',
        projectType: 'research',
        maturityLevel: 'idea',
        difficulty: 'beginner',
        visibility: 'public',
        license: 'MIT',
        acceptingContributors: true,
        beginnersWelcome: true,
        collaboratorsSought: 4,
        repositoryUrl: null,
        gettingStarted:
          'Start with the evaluation schema discussion and suggest sample papers or citation edge cases.',
        goals: [
          'Define open JSON schema for passage-level citation anchors',
          'Build accessible side-by-side PDF excerpt comparator',
          'Compare dense vs lexical baseline recall on public corpora',
        ],
        contributionGuidelines: 'Report dataset splits, seeds, and exact prompt templates for any benchmark run.',
        codeOfConduct: 'Keep research discussions open, reproducible, and free from hype.',
        bannerUrl: null,
        technologies: ['Python', 'PyTorch', 'TypeScript', 'SQLite'],
        requiredRoles: ['ML Researcher', 'Frontend Engineer', 'Accessibility Reviewer'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-15T19:05:00Z',
        createdAt: '2026-11-22T15:00:00Z',
        updatedAt: '2026-12-15T19:05:00Z',
      },
      {
        id: 'p-patchwork-cli',
        slug: 'patchwork-schema-toolkit',
        ownerId: 'u-jonas',
        name: 'Patchwork Schema Toolkit',
        shortDescription: 'Zero-config SQL migration linter and diff inspector tailored for SQLite and Cloudflare D1 workflows.',
        fullDescription:
          'Catches destructive column drops, missing foreign-key indexes, and unindexed LIKE scans before migrations reach staging. Runs locally in CI and formats actionable plain-language reports.',
        category: 'Developer tools',
        projectType: 'experimental',
        maturityLevel: 'active',
        difficulty: 'beginner',
        visibility: 'public',
        license: 'Apache-2.0',
        acceptingContributors: true,
        beginnersWelcome: true,
        collaboratorsSought: 2,
        repositoryUrl: null,
        gettingStarted:
          'Run the fixture suite and propose a new SQLite safety rule via the Discussions tab.',
        goals: [
          'Add D1-specific pragma and table-rebuild safety checks',
          'Support machine-readable SARIF output for CI pipelines',
          'Expand migration fixture coverage to 40 real-world cases',
        ],
        contributionGuidelines: 'Every new lint rule must include both passing and failing SQL fixture files.',
        codeOfConduct: 'Direct, helpful code reviews welcoming first-time open-source contributors.',
        bannerUrl: null,
        technologies: ['TypeScript', 'Node.js', 'SQLite', 'Cloudflare D1'],
        requiredRoles: ['CLI Engineer', 'SQLite Specialist'],
        isDraft: false,
        isDemo: true,
        lastActivityAt: '2026-12-18T07:50:00Z',
        createdAt: '2026-11-10T08:00:00Z',
        updatedAt: '2026-12-18T07:50:00Z',
      },
    ],
    members: [
      { id: 'm-1', projectId: 'p-kestrel-engine', userId: 'u-elena', role: 'owner', membershipStatus: 'active', joinedAt: '2026-09-20T12:00:00Z' },
      { id: 'm-2', projectId: 'p-kestrel-engine', userId: 'u-tomas', role: 'maintainer', membershipStatus: 'active', joinedAt: '2026-10-01T10:00:00Z' },
      { id: 'm-3', projectId: 'p-kestrel-engine', userId: 'u-marcus', role: 'reviewer', membershipStatus: 'active', joinedAt: '2026-10-18T14:00:00Z' },
      { id: 'm-4', projectId: 'p-quorum-lab', userId: 'u-marcus', role: 'owner', membershipStatus: 'active', joinedAt: '2026-10-08T10:00:00Z' },
      { id: 'm-5', projectId: 'p-quorum-lab', userId: 'u-jonas', role: 'contributor', membershipStatus: 'active', joinedAt: '2026-10-29T16:00:00Z' },
      { id: 'm-6', projectId: 'p-open-field', userId: 'u-nadia', role: 'owner', membershipStatus: 'active', joinedAt: '2026-10-21T09:00:00Z' },
      { id: 'm-7', projectId: 'p-open-field', userId: 'u-elena', role: 'contributor', membershipStatus: 'active', joinedAt: '2026-11-05T11:00:00Z' },
      { id: 'm-8', projectId: 'p-contour-atlas', userId: 'u-tomas', role: 'owner', membershipStatus: 'active', joinedAt: '2026-12-01T10:00:00Z' },
      { id: 'm-9', projectId: 'p-citebench', userId: 'u-priya', role: 'owner', membershipStatus: 'active', joinedAt: '2026-11-22T15:00:00Z' },
      { id: 'm-10', projectId: 'p-patchwork-cli', userId: 'u-jonas', role: 'owner', membershipStatus: 'active', joinedAt: '2026-11-10T08:00:00Z' },
      { id: 'm-11', projectId: 'p-patchwork-cli', userId: 'u-marcus', role: 'reviewer', membershipStatus: 'active', joinedAt: '2026-11-28T13:00:00Z' },
    ],
    tasks: [
      {
        id: 't-1',
        projectId: 'p-kestrel-engine',
        creatorId: 'u-elena',
        assignedUserId: 'u-tomas',
        title: 'Profile terrain chunk remesh latency under software WebGL',
        description: 'Record frame times across 4x4 and 8x8 tile grids and propose budget caps for low-end laptops.',
        difficulty: 'intermediate',
        status: 'in_progress',
        priority: 'high',
        labels: ['rendering', 'performance'],
        createdAt: '2026-12-08T10:00:00Z',
        updatedAt: '2026-12-16T09:00:00Z',
      },
      {
        id: 't-2',
        projectId: 'p-kestrel-engine',
        creatorId: 'u-elena',
        assignedUserId: null,
        title: 'Document deterministic fixed-timestep accumulator loop',
        description: 'Write a concise onboarding guide explaining interpolation alpha and replay checkpoints.',
        difficulty: 'beginner',
        status: 'open',
        priority: 'medium',
        labels: ['docs', 'good-first-task'],
        createdAt: '2026-12-11T12:00:00Z',
        updatedAt: '2026-12-11T12:00:00Z',
      },
      {
        id: 't-3',
        projectId: 'p-kestrel-engine',
        creatorId: 'u-tomas',
        assignedUserId: 'u-marcus',
        title: 'Review binary replay checksum verification edge cases',
        description: 'Ensure truncated replay files return structured error diagnostics rather than panicking.',
        difficulty: 'intermediate',
        status: 'in_review',
        priority: 'high',
        labels: ['reliability', 'testing'],
        createdAt: '2026-12-13T14:00:00Z',
        updatedAt: '2026-12-17T18:00:00Z',
      },
      {
        id: 't-4',
        projectId: 'p-quorum-lab',
        creatorId: 'u-marcus',
        assignedUserId: 'u-jonas',
        title: 'Export fault-injection timeline as JSON trace bundle',
        description: 'Allow instructors to save and share exact packet drop sequences with students.',
        difficulty: 'intermediate',
        status: 'in_progress',
        priority: 'medium',
        labels: ['tooling', 'traces'],
        createdAt: '2026-12-10T09:00:00Z',
        updatedAt: '2026-12-15T16:00:00Z',
      },
      {
        id: 't-5',
        projectId: 'p-quorum-lab',
        creatorId: 'u-marcus',
        assignedUserId: null,
        title: 'Add asymmetric partition preset for 5-node Raft cluster',
        description: 'Simulate one follower isolated from leader while still exchanging votes with two peers.',
        difficulty: 'advanced',
        status: 'open',
        priority: 'high',
        labels: ['raft', 'simulation'],
        createdAt: '2026-12-14T11:30:00Z',
        updatedAt: '2026-12-14T11:30:00Z',
      },
      {
        id: 't-6',
        projectId: 'p-open-field',
        creatorId: 'u-nadia',
        assignedUserId: null,
        title: 'Draft enclosure gasket tolerance notes for rev 0.4',
        description: 'Compare EPDM vs silicone compression ratios for outdoor dust ingress testing.',
        difficulty: 'beginner',
        status: 'open',
        priority: 'medium',
        labels: ['mechanical', 'docs'],
        createdAt: '2026-12-09T15:00:00Z',
        updatedAt: '2026-12-09T15:00:00Z',
      },
      {
        id: 't-7',
        projectId: 'p-contour-atlas',
        creatorId: 'u-tomas',
        assignedUserId: null,
        title: 'Evaluate compact binary format for bathymetry slices',
        description: 'Benchmark quantized int16 elevation tiles against PNG heightmaps in browser memory.',
        difficulty: 'intermediate',
        status: 'open',
        priority: 'high',
        labels: ['research', 'data-format'],
        createdAt: '2026-12-15T10:00:00Z',
        updatedAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 't-8',
        projectId: 'p-patchwork-cli',
        creatorId: 'u-jonas',
        assignedUserId: null,
        title: 'Add lint rule detecting missing foreign-key indexes',
        description: 'Flag CREATE TABLE statements declaring FOREIGN KEY columns without a supporting index.',
        difficulty: 'beginner',
        status: 'open',
        priority: 'medium',
        labels: ['sqlite', 'good-first-task'],
        createdAt: '2026-12-16T08:00:00Z',
        updatedAt: '2026-12-16T08:00:00Z',
      },
      {
        id: 't-9',
        projectId: 'p-citebench',
        creatorId: 'u-priya',
        assignedUserId: null,
        title: 'Propose accessible keyboard shortcuts for excerpt review',
        description: 'Support j/k stepping through citation anchors with clear focus indicator states.',
        difficulty: 'beginner',
        status: 'open',
        priority: 'low',
        labels: ['accessibility', 'ui'],
        createdAt: '2026-12-12T17:00:00Z',
        updatedAt: '2026-12-12T17:00:00Z',
      },
    ],
    milestones: [
      { id: 'ms-1', projectId: 'p-kestrel-engine', title: 'Deterministic replay v1', description: 'Binary snapshot format with checksum validation and playback CLI.', dueDate: '2026-11-30', status: 'completed' },
      { id: 'ms-2', projectId: 'p-kestrel-engine', title: 'WebGPU shader pipeline', description: 'Stable terrain and lighting shader hot-reload across desktop engines.', dueDate: '2027-02-15', status: 'in_progress' },
      { id: 'ms-3', projectId: 'p-quorum-lab', title: 'Reproducible trace format', description: 'Portable JSON format capturing node events, ticks, and partition changes.', dueDate: '2027-01-20', status: 'in_progress' },
      { id: 'ms-4', projectId: 'p-open-field', title: 'Hardware revision 0.4 field trial', description: 'Six-week rooftop enclosure test under solar charge cycling.', dueDate: '2027-03-01', status: 'planned' },
      { id: 'ms-5', projectId: 'p-contour-atlas', title: 'Founding team & technical RFC', description: 'Assemble 3–4 core collaborators and finalize tile streaming approach.', dueDate: '2027-01-31', status: 'in_progress' },
      { id: 'ms-6', projectId: 'p-patchwork-cli', title: 'D1 rule pack v0.2', description: 'Complete SQLite foreign-key and unsafe table-rebuild lint rules.', dueDate: '2027-01-28', status: 'in_progress' },
    ],
    discussions: [
      {
        id: 'd-1',
        projectId: 'p-kestrel-engine',
        userId: 'u-elena',
        title: 'Should terrain chunk meshes use 16-bit or 32-bit indices?',
        content:
          'At 65x65 vertices per chunk, uint16 fits comfortably and cuts index buffer bandwidth in half. Before locking the format for replay v1, are there any edge cases where contributors expect denser chunks?',
        kind: 'decision',
        createdAt: '2026-12-14T10:00:00Z',
        updatedAt: '2026-12-16T12:30:00Z',
      },
      {
        id: 'd-2',
        projectId: 'p-contour-atlas',
        userId: 'u-tomas',
        title: 'Founding collaborator call: data engineering and cartography',
        content:
          'I have early GLSL streamline prototypes running locally, no public repository yet. Looking for people interested in defining clean bathymetry data loaders and accessible contour ramps together.',
        kind: 'announcement',
        createdAt: '2026-12-03T14:00:00Z',
        updatedAt: '2026-12-10T09:20:00Z',
      },
      {
        id: 'd-3',
        projectId: 'p-quorum-lab',
        userId: 'u-marcus',
        title: 'Deterministic virtual clock API feedback',
        content:
          'We want student-authored protocol adapters to be testable without sleep timers. Does exposing a single step(deltaMs) callback cover both Raft and gossip protocols cleanly?',
        kind: 'question',
        createdAt: '2026-12-15T16:10:00Z',
        updatedAt: '2026-12-17T08:45:00Z',
      },
    ],
    comments: [
      {
        id: 'c-1',
        discussionId: 'd-1',
        userId: 'u-tomas',
        content: 'uint16 keeps tile streaming light on integrated GPUs. We can allow chunk subdivision if any future dataset needs higher density.',
        createdAt: '2026-12-15T09:00:00Z',
      },
      {
        id: 'c-2',
        discussionId: 'd-1',
        userId: 'u-marcus',
        content: 'Agreed — keeping the wire format simple and adding a magic version byte gives us room to extend later without premature complexity.',
        createdAt: '2026-12-16T12:30:00Z',
      },
      {
        id: 'c-3',
        discussionId: 'd-3',
        userId: 'u-jonas',
        content: 'Yes, returning pending outbound messages from step() also lets the trace exporter record exact causal order automatically.',
        createdAt: '2026-12-17T08:45:00Z',
      },
    ],
    contributions: [
      {
        id: 'con-1',
        projectId: 'p-kestrel-engine',
        userId: 'u-tomas',
        contributionType: 'testing',
        description: 'Added cross-browser software-WebGL terrain frame timing benchmark harness and summary notes.',
        evidenceUrl: null,
        verificationStatus: 'maintainer_approved',
        reviewedByUserId: 'u-elena',
        isDemo: true,
        createdAt: '2026-12-12T15:00:00Z',
      },
      {
        id: 'con-2',
        projectId: 'p-kestrel-engine',
        userId: 'u-marcus',
        contributionType: 'code_review',
        description: 'Reviewed deterministic replay framing parser and flagged integer overflow on malformed header lengths.',
        evidenceUrl: null,
        verificationStatus: 'maintainer_approved',
        reviewedByUserId: 'u-elena',
        isDemo: true,
        createdAt: '2026-12-16T17:20:00Z',
      },
      {
        id: 'con-3',
        projectId: 'p-open-field',
        userId: 'u-elena',
        contributionType: 'documentation',
        description: 'Reorganized firmware flashing guide with reproducible checksum verification instructions.',
        evidenceUrl: null,
        verificationStatus: 'self_reported',
        reviewedByUserId: null,
        isDemo: true,
        createdAt: '2026-12-14T11:10:00Z',
      },
      {
        id: 'con-4',
        projectId: 'p-quorum-lab',
        userId: 'u-jonas',
        contributionType: 'task_completion',
        description: 'Implemented structured JSON trace schema validation for Raft election replay bundles.',
        evidenceUrl: null,
        verificationStatus: 'maintainer_approved',
        reviewedByUserId: 'u-marcus',
        isDemo: true,
        createdAt: '2026-12-15T20:00:00Z',
      },
    ],
    communityPosts: [
      {
        id: 'cp-1',
        userId: 'u-elena',
        projectId: 'p-kestrel-engine',
        category: 'technical',
        title: 'Why we moved from arbitrary scores to evidence-backed contribution logs',
        content:
          'Single-number developer scores reward volume over engineering judgment. On Kestrel we have had far better onboarding since labeling reviews, benchmarks, documentation, and code changes distinctly — and requiring maintainer confirmation before marking work verified.',
        reactedUserIds: ['u-marcus', 'u-tomas', 'u-priya'],
        comments: [
          {
            id: 'cpc-1',
            userId: 'u-priya',
            content: 'Separating self-reported notes from maintainer-approved work makes it much easier for reviewers and newcomers alike to see what actually shipped.',
            createdAt: '2026-12-17T14:20:00Z',
          },
        ],
        isDemo: true,
        createdAt: '2026-12-17T12:00:00Z',
      },
      {
        id: 'cp-2',
        userId: 'u-tomas',
        projectId: 'p-contour-atlas',
        category: 'ideas',
        title: 'Starting a browser-based fluid and elevation atlas — looking for two co-builders',
        content:
          'I want to build an open teaching atlas for ocean currents and bathymetry that degrades gracefully on modest laptops. No repo yet — just a design note and early shader experiments. Happy to pair with someone interested in data tiling or accessible palette design.',
        reactedUserIds: ['u-elena', 'u-nadia'],
        comments: [],
        isDemo: true,
        createdAt: '2026-12-16T09:40:00Z',
      },
      {
        id: 'cp-3',
        userId: 'u-jonas',
        projectId: 'p-patchwork-cli',
        category: 'show_and_tell',
        title: 'First draft of our SQLite / D1 migration safety checklist',
        content:
          'Sharing the rule set we are encoding in Patchwork: check foreign-key index coverage, prevent unguarded table rebuilds, and flag missing uniqueness constraints on join tables. Feedback on edge cases welcome.',
        reactedUserIds: ['u-marcus'],
        comments: [],
        isDemo: true,
        createdAt: '2026-12-15T16:15:00Z',
      },
    ],
    notifications: [],
    bookmarks: [],
    taskComments: [],
    reports: [],
    activity: [
      { id: 'act-1', projectId: 'p-kestrel-engine', actorId: 'u-marcus', action: 'reviewed', summary: 'Reviewed replay checksum verification edge cases', createdAt: '2026-12-17T18:00:00Z' },
      { id: 'act-2', projectId: 'p-kestrel-engine', actorId: 'u-elena', action: 'approved', summary: 'Approved testing benchmark contribution by Tomas Lind', createdAt: '2026-12-16T17:20:00Z' },
      { id: 'act-3', projectId: 'p-quorum-lab', actorId: 'u-jonas', action: 'commented', summary: 'Replied to deterministic virtual clock API discussion', createdAt: '2026-12-17T08:45:00Z' },
      { id: 'act-4', projectId: 'p-open-field', actorId: 'u-elena', action: 'submitted', summary: 'Logged self-reported documentation contribution', createdAt: '2026-12-14T11:10:00Z' },
      { id: 'act-5', projectId: 'p-contour-atlas', actorId: 'u-tomas', action: 'created', summary: 'Published idea project looking for founding collaborators', createdAt: '2026-12-01T10:00:00Z' },
    ],
  };
}
