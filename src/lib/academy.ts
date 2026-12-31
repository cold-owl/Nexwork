/**
 * THE ACADEMY — Core Curriculum, Architecture Tracks, Adaptive Learning Engine & Types.
 *
 * Pure deterministic module (zero DOM / Three.js / Node imports) shared by the
 * React UI, Express API server, and automated unit tests.
 *
 * Honesty invariants:
 * - Zero fabricated YouTube videos, creators, timestamps, or URLs.
 * - Zero fabricated community forum threads or student activity.
 * - Zero fabricated mastery scores or completed lessons.
 * - Mastery requires demonstrated assessment/exercise evidence, never mere page opens.
 */

export type AcademyChamberId =
  | 'entrance'
  | 'languages'
  | 'architecture'
  | 'labs'
  | 'library'
  | 'theatre'
  | 'assignments'
  | 'forum'
  | 'mentor'
  | 'achievements';

export interface AcademyChamberMeta {
  id: AcademyChamberId;
  index: string;
  label: string;
  shortLabel: string;
  purpose: string;
  route: string;
  architecturalIdentity: string;
  /** Local offset relative to the Academy district center in 3D space */
  localOffset: { x: number; y: number; z: number };
  /** Camera look target offset relative to the Academy district center */
  cameraLookOffset: { x: number; y: number; z: number };
  /** Camera position offset relative to the Academy district center */
  cameraPosOffset: { x: number; y: number; z: number };
}

export const ACADEMY_CHAMBERS: readonly AcademyChamberMeta[] = [
  {
    id: 'entrance',
    index: '01',
    label: 'Grand Entrance',
    shortLabel: 'Entrance',
    purpose: 'Learner identity & study plan',
    route: '/academy',
    architecturalIdentity: 'Fluted monumental colonnade welcoming learners into the central concourse',
    localOffset: { x: 0, y: 0, z: 6.2 },
    cameraLookOffset: { x: 0, y: 6.4, z: 1.0 },
    cameraPosOffset: { x: -16.5, y: 11.4, z: 22.8 },
  },
  {
    id: 'languages',
    index: '02',
    label: 'Language Atrium',
    shortLabel: 'Languages',
    purpose: '14+ programming language paths',
    route: '/academy/languages',
    architecturalIdentity: 'Skylit circular glass rotunda housing structured language curricula',
    localOffset: { x: -5.4, y: 0, z: 1.6 },
    cameraLookOffset: { x: -4.2, y: 5.5, z: 1.2 },
    cameraPosOffset: { x: -18.2, y: 10.6, z: 13.8 },
  },
  {
    id: 'architecture',
    index: '03',
    label: 'Architecture Hall',
    shortLabel: 'Architecture',
    purpose: 'System design & patterns',
    route: '/academy/architecture',
    architecturalIdentity: 'Long-span steel-truss hall with structural blueprint monoliths',
    localOffset: { x: 5.4, y: 0, z: 1.6 },
    cameraLookOffset: { x: 4.0, y: 6.0, z: 1.0 },
    cameraPosOffset: { x: 18.6, y: 11.2, z: 13.2 },
  },
  {
    id: 'labs',
    index: '04',
    label: 'Development Laboratories',
    shortLabel: 'Labs',
    purpose: 'Interactive coding workspace',
    route: '/academy/labs',
    architecturalIdentity: 'Glazed cantilever studio wing equipped for isolated code execution',
    localOffset: { x: -6.2, y: 0, z: -3.8 },
    cameraLookOffset: { x: -5.0, y: 4.8, z: -3.0 },
    cameraPosOffset: { x: -19.2, y: 10.0, z: 7.4 },
  },
  {
    id: 'library',
    index: '05',
    label: 'Knowledge Library',
    shortLabel: 'Library',
    purpose: 'Concepts, references & guides',
    route: '/academy/library',
    architecturalIdentity: 'Stepped vertical stone-and-glass stacks flooded with warm clerestory light',
    localOffset: { x: 0, y: 0, z: -5.6 },
    cameraLookOffset: { x: 0, y: 8.6, z: -4.2 },
    cameraPosOffset: { x: -14.2, y: 13.6, z: 10.2 },
  },
  {
    id: 'theatre',
    index: '06',
    label: 'Lecture Theatre',
    shortLabel: 'Theatre',
    purpose: 'Curated video lessons & notes',
    route: '/academy/theatre',
    architecturalIdentity: 'Acoustic tiered amphitheater bowl oriented around a warm projection wall',
    localOffset: { x: 6.0, y: 0, z: -3.8 },
    cameraLookOffset: { x: 4.8, y: 4.5, z: -3.2 },
    cameraPosOffset: { x: 19.2, y: 10.8, z: 6.6 },
  },
  {
    id: 'assignments',
    index: '07',
    label: 'Assignment Chambers',
    shortLabel: 'Assignments',
    purpose: 'Exercises, tests & projects',
    route: '/academy/assignments',
    architecturalIdentity: 'Twin fluted monolith bays dedicated to assessments and reviews',
    localOffset: { x: -3.2, y: 0, z: -7.0 },
    cameraLookOffset: { x: -2.8, y: 6.2, z: -5.5 },
    cameraPosOffset: { x: -14.6, y: 12.2, z: 4.2 },
  },
  {
    id: 'forum',
    index: '08',
    label: 'Discussion Forum',
    shortLabel: 'Forum',
    purpose: 'Q&A, code reviews & threads',
    route: '/academy/forum',
    architecturalIdentity: 'Open sunlit cloister courtyard for peer questions and architecture debates',
    localOffset: { x: 3.2, y: 0, z: -7.0 },
    cameraLookOffset: { x: 2.8, y: 4.2, z: -5.6 },
    cameraPosOffset: { x: 14.4, y: 10.2, z: 4.8 },
  },
  {
    id: 'mentor',
    index: '09',
    label: 'AI Mentor Chamber',
    shortLabel: 'AI Mentor',
    purpose: 'Personal adaptive AI teacher',
    route: '/academy/mentor',
    architecturalIdentity: 'Central luminous glass-and-titanium oculus sanctum rising 28m overhead',
    localOffset: { x: 0, y: 0, z: 0 },
    cameraLookOffset: { x: 0, y: 9.2, z: 0 },
    cameraPosOffset: { x: -13.6, y: 11.8, z: 16.4 },
  },
  {
    id: 'achievements',
    index: '10',
    label: 'Achievement Gallery',
    shortLabel: 'Gallery',
    purpose: 'Mastery, skill map & milestones',
    route: '/academy/achievements',
    architecturalIdentity: 'Elevated horizon colonnade displaying verified concept mastery',
    localOffset: { x: 0, y: 0, z: 3.6 },
    cameraLookOffset: { x: 0, y: 6.0, z: 2.2 },
    cameraPosOffset: { x: -15.4, y: 12.0, z: 18.6 },
  },
];

export function getChamberById(id: string | undefined): AcademyChamberMeta {
  return ACADEMY_CHAMBERS.find((c) => c.id === id) ?? ACADEMY_CHAMBERS[0];
}

export type LearningStage =
  | 'foundation'
  | 'understanding'
  | 'guided_practice'
  | 'independent_practice'
  | 'assessment'
  | 'applied_project'
  | 'mastery';

export const LEARNING_STAGE_ORDER: readonly LearningStage[] = [
  'foundation',
  'understanding',
  'guided_practice',
  'independent_practice',
  'assessment',
  'applied_project',
  'mastery',
];

export const LEARNING_STAGE_LABEL: Record<LearningStage, string> = {
  foundation: 'Foundation',
  understanding: 'Understanding',
  guided_practice: 'Guided Practice',
  independent_practice: 'Independent Practice',
  assessment: 'Assessment',
  applied_project: 'Applied Project',
  mastery: 'Mastery',
};

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';
export type ExplanationStyle = 'step_by_step' | 'visual_analogies' | 'concise_technical' | 'code_first';
export type StudyPace = 'relaxed' | 'steady' | 'intensive';
export type AssignmentKind =
  | 'coding'
  | 'debugging'
  | 'conceptual'
  | 'mcq'
  | 'code_reading'
  | 'algorithm'
  | 'architecture_design'
  | 'mini_project'
  | 'portfolio_project';

export type CodeExecutionSupport = 'browser_worker' | 'sql_preview' | 'html_preview' | 'guidance_only';

export type AcademyExerciseKind =
  | 'mcq'
  | 'coding'
  | 'conceptual'
  | 'architecture_design'
  | 'mini_project';

export interface AcademyExerciseTestCase {
  name: string;
  expression: string;
  expected: string;
  visibility?: 'public' | 'private';
}

export interface AcademyExerciseBase {
  id: string;
  title: string;
  difficulty: ExperienceLevel;
  prompt: string;
  starterCode: string;
  /** Strictly server-side for AI-authored plans; replaced with a safe hint in public projections. */
  expectedOutputHint: string;
  hints: string[];
  evaluationCriteria: string[];
  rubric?: string[];
  testCases: AcademyExerciseTestCase[];
}

export interface McqExercise extends AcademyExerciseBase {
  kind: 'mcq';
  mcqOptions: string[];
  /** Strictly server-side; stripped before sending to the browser or AI Mentor. */
  mcqAnswerIndex?: number;
  /** Strictly server-side post-attempt explanation; stripped from public lesson projections. */
  answerExplanation?: string;
}

export interface CodingExercise extends AcademyExerciseBase {
  kind: 'coding';
  language: string;
  expectedBehavior: string;
  publicTestCount?: number;
  privateTestCount?: number;
  executionMode?: 'advisory_local_only' | 'isolated_server_sandbox';
  /** Strictly server-side reference solution; stripped from public projections. */
  solution?: string;
}

export interface ConceptualExercise extends AcademyExerciseBase {
  kind: 'conceptual';
  rubric: string[];
  /** Strictly server-side expected reasoning checklist; stripped from public projections. */
  expectedReasoning?: string;
  /** Strictly server-side model answer; stripped from public projections. */
  modelAnswer?: string;
}

export interface ArchitectureDesignExercise extends AcademyExerciseBase {
  kind: 'architecture_design';
  requirements: string[];
  constraints: string[];
  rubric: string[];
  /** Strictly server-side expected design elements; stripped from public projections. */
  expectedDesignElements?: string[];
  /** Strictly server-side reference architecture; stripped from public projections. */
  solutionReference?: string;
}

export interface MiniProjectExercise extends AcademyExerciseBase {
  kind: 'mini_project';
  deliverables: string[];
  milestones: string[];
  acceptanceCriteria: string[];
  rubric: string[];
  /** Strictly server-side reference implementation; stripped from public projections. */
  referenceSolution?: string;
}

export type DiscriminatedAcademyExercise =
  | McqExercise
  | CodingExercise
  | ConceptualExercise
  | ArchitectureDesignExercise
  | MiniProjectExercise;

export interface AcademyExercise extends AcademyExerciseBase {
  kind: AssignmentKind;
  mcqOptions?: string[];
  /** Strictly server-side; stripped before sending to the browser or AI Mentor. */
  mcqAnswerIndex?: number;
  /** Strictly server-side post-attempt explanation; stripped from public lesson projections. */
  answerExplanation?: string;
  language?: string;
  expectedBehavior?: string;
  publicTestCount?: number;
  privateTestCount?: number;
  executionMode?: 'advisory_local_only' | 'isolated_server_sandbox';
  /** Strictly server-side reference solution; stripped from public projections. */
  solution?: string;
  /** Strictly server-side expected reasoning; stripped from public projections. */
  expectedReasoning?: string;
  /** Strictly server-side model answer; stripped from public projections. */
  modelAnswer?: string;
  requirements?: string[];
  constraints?: string[];
  /** Strictly server-side expected design elements; stripped from public projections. */
  expectedDesignElements?: string[];
  /** Strictly server-side reference architecture; stripped from public projections. */
  solutionReference?: string;
  deliverables?: string[];
  milestones?: string[];
  acceptanceCriteria?: string[];
  /** Strictly server-side reference project solution; stripped from public projections. */
  referenceSolution?: string;
}

export interface AcademyCheckpointQuestion {
  id: string;
  prompt: string;
  options: string[];
  /** Strictly server-side; stripped before sending to browser or AI prompts. */
  answerIndex?: number;
  /** Strictly server-side post-attempt explanation; stripped from public lesson projections. */
  explanation?: string;
}

export interface AcademyCompletionCheckpoint {
  id: string;
  title: string;
  instructions: string;
  questions: AcademyCheckpointQuestion[];
  /** Percentage threshold (e.g. 75 means at least 75% correct AND at least 2 questions when >=2 exist). */
  passingThresholdPct: number;
  /** Max consecutive failed attempts before cooldown applies. */
  maxAttemptsPerWindow: number;
  /** Cooldown duration in minutes after hitting maxAttemptsPerWindow consecutive failures. */
  retryCooldownMinutes: number;
}

export type LessonCompletionCapability = 'checkpoint' | 'legacy_mcq' | 'uncompletable_legacy';

export type AssessmentFeedbackState =
  | 'verified_completion'
  | 'advisory_feedback'
  | 'failed_checkpoint'
  | 'prerequisite_locked';

export interface AcademyCheckpointRetryState {
  locked: boolean;
  attemptsUsedInWindow: number;
  maxAttemptsPerWindow: number;
  attemptsRemaining: number;
  retryCooldownMinutes: number;
  retryAfterSeconds: number;
  nextRetryAt: string | null;
}

export interface AcademyCheckpointQuestionResult {
  questionId: string;
  selectedIndex: number;
  correct: boolean;
  explanation: string;
}

export interface AcademyCheckpointGradeResult {
  passed: boolean;
  score: number;
  rawScorePct: number;
  correctCount: number;
  totalQuestions: number;
  requiredCorrectCount: number;
  passingThresholdPct: number;
  questionResults: AcademyCheckpointQuestionResult[];
}

export interface AcademyLesson {
  id: string;
  slug: string;
  order: number;
  title: string;
  stage: LearningStage;
  difficulty: ExperienceLevel;
  estimatedMinutes: number;
  prerequisites: string[];
  objectives: string[];
  explanation: string;
  codeExample: {
    language: string;
    title: string;
    code: string;
    walkthrough: string[];
  };
  concepts: string[];
  videoSearchQuery: string;
  exercise: AcademyExercise;
  /** Separate server-verifiable completion checkpoint (required for all new v3 plans). */
  checkpoint?: AcademyCompletionCheckpoint;
  /** Publicly derived indicator of how this lesson can earn verified completion. */
  completionCapability?: LessonCompletionCapability;
}

export interface AcademyLanguageTrack {
  id: string;
  name: string;
  paradigm: string;
  difficulty: ExperienceLevel;
  summary: string;
  ecosystem: string;
  executionSupport: CodeExecutionSupport;
  executionNote: string;
  lessons: AcademyLesson[];
}

export interface AcademyGeneratedPlan {
  id: string;
  version: number;
  schemaVersion?: number;
  title: string;
  summary: string;
  targetOutcome: string;
  estimatedWeeks: number;
  createdAt: string;
  updatedAt: string;
  provider: string;
  tracks: AcademyLanguageTrack[];
}

export interface ArchitectureDiagramNode {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  layer: string;
}

export interface ArchitectureDiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface AcademyArchitectureTopic {
  id: string;
  title: string;
  category: 'paradigms' | 'patterns' | 'distributed' | 'data_apis' | 'systems' | 'platform';
  difficulty: ExperienceLevel;
  summary: string;
  whyItExists: string;
  whenToUse: string[];
  tradeOffs: { pros: string[]; cons: string[] };
  implementationSteps: string[];
  prerequisites: string[];
  practicalProject: string;
  diagram: {
    title: string;
    nodes: ArchitectureDiagramNode[];
    edges: ArchitectureDiagramEdge[];
  };
}

export interface AcademyGoalTemplate {
  id: string;
  title: string;
  summary: string;
  targetTrackIds: string[];
  architectureIds: string[];
  recommendedWeeks: number;
  defaultLevel: ExperienceLevel;
}

export interface LearnerProfile {
  userId: string;
  experienceLevel: ExperienceLevel;
  knownLanguages: string[];
  targetLanguages: string[];
  goalId: string;
  customGoal: string;
  pace: StudyPace;
  dailyMinutes: number;
  explanationStyle: ExplanationStyle;
  weakAreas: string[];
  strengths: string[];
  updatedAt: string;
}

export interface ConceptMasteryRecord {
  concept: string;
  attempts: number;
  passes: number;
  masteryScore: number; // 0..100 strictly derived from real attempts & assessments
  lastPracticedAt: string;
  needsRevision: boolean;
}

export interface LessonProgressRecord {
  lessonId: string;
  status: 'not_started' | 'in_progress' | 'completed';
  completedAt: string | null;
  timeSpentSeconds: number;
  videoCompleted: boolean;
  lastScore: number | null;
  attempts: number;
}

export interface AssignmentSubmissionRecord {
  id: string;
  userId: string;
  lessonId: string;
  exerciseId: string;
  codeOrAnswer: string;
  passed: boolean;
  score: number;
  hintsUsed: number;
  feedback: string;
  evaluatedBy: 'test_runner' | 'ai_mentor' | 'local_rubric';
  createdAt: string;
}

export interface MentorMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  lessonId: string | null;
  provider: string;
  isLiveAi: boolean;
  createdAt: string;
}

export interface AcademyForumPostRecord {
  id: string;
  authorUserId: string;
  authorName: string;
  authorUsername: string;
  isAi: boolean;
  title: string;
  body: string;
  tags: string[];
  lessonId: string | null;
  acceptedReplyId: string | null;
  replies: Array<{
    id: string;
    authorUserId: string;
    authorName: string;
    isAi: boolean;
    body: string;
    createdAt: string;
  }>;
  reportsCount: number;
  createdAt: string;
}

function makeLesson(
  trackId: string,
  order: number,
  title: string,
  stage: LearningStage,
  difficulty: ExperienceLevel,
  minutes: number,
  prereqs: string[],
  objectives: string[],
  explanation: string,
  codeLang: string,
  codeTitle: string,
  code: string,
  walkthrough: string[],
  concepts: string[],
  exercise: Omit<AcademyExercise, 'id'>,
): AcademyLesson {
  const id = `${trackId}-${String(order).padStart(2, '0')}`;
  return {
    id,
    slug: `${trackId}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
    order,
    title,
    stage,
    difficulty,
    estimatedMinutes: minutes,
    prerequisites: prereqs,
    objectives,
    explanation,
    codeExample: {
      language: codeLang,
      title: codeTitle,
      code,
      walkthrough,
    },
    concepts,
    videoSearchQuery: `${codeLang} ${title} tutorial`,
    exercise: {
      ...exercise,
      id: `${id}-ex`,
    },
  };
}

/** Complete 14-topic systematic Python curriculum */
const PYTHON_LESSONS: AcademyLesson[] = [
  makeLesson(
    'python', 1, 'Programming Fundamentals', 'foundation', 'beginner', 25, [],
    ['Understand how source code executes line by line', 'Distinguish expressions, statements, and comments', 'Print structured output clearly'],
    'Programs transform input data into predictable output by executing instructions sequentially. Python prioritizes readability, using clean indentation rather than curly braces to express structure.',
    'python', 'First readable program',
    'name = "Nocturne"\nprint(f"Welcome to {name} Academy")',
    ['Bind the string value "Nocturne" to the identifier name.', 'Use an f-string to interpolate the variable cleanly.', 'Emit the resulting line to standard output via print().'],
    ['execution-model', 'output', 'syntax'],
    {
      title: 'Explain and print a study greeting',
      kind: 'mcq',
      difficulty: 'beginner',
      prompt: 'Which Python statement prints the value of the variable `course` followed by " ready"?',
      starterCode: 'course = "Python"\n',
      expectedOutputHint: 'Python ready',
      hints: ['Use print() with an f-string starting with f".', 'Variables inside curly braces {} are evaluated before printing.'],
      evaluationCriteria: ['Selects valid Python f-string syntax'],
      testCases: [],
      mcqOptions: [
        'print("course ready")',
        'print(f"{course} ready")',
        'echo(course + " ready")',
        'console.log(`${course} ready`)',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 2, 'Variables and Data Types', 'foundation', 'beginner', 30, ['python-01'],
    ['Use int, float, str, and bool correctly', 'Check types with type()', 'Convert values safely with int(), float(), and str()'],
    'Python variables are dynamically typed references to objects. Understanding value types prevents subtle bugs like adding a string "42" to an integer 8.',
    'python', 'Typed values & conversion',
    'lessons_done = 3\nscore_avg = 91.5\nis_active = True\nlabel = f"Completed: {lessons_done} ({score_avg:.1f}%)"',
    ['Integer values count discrete items.', 'Floats store fractional averages.', 'Booleans represent logical truth states.', 'Formatting `:.1f` keeps output readable.'],
    ['variables', 'types', 'conversion'],
    {
      title: 'Type conversion pitfall',
      kind: 'mcq',
      difficulty: 'beginner',
      prompt: 'What does `int("12") + 8` evaluate to in Python?',
      starterCode: '',
      expectedOutputHint: '20',
      hints: ['int("12") converts the text string into a numeric integer before addition.'],
      evaluationCriteria: ['Understands explicit string-to-integer casting'],
      testCases: [],
      mcqOptions: ['"128"', 'TypeError', '20', '12.8'],
      mcqAnswerIndex: 2,
    },
  ),
  makeLesson(
    'python', 3, 'Conditions and Loops', 'understanding', 'beginner', 35, ['python-02'],
    ['Branch execution with if / elif / else', 'Iterate collections with for loops', 'Control repetition safely with while and break'],
    'Control flow lets software adapt to data rather than running identically every time. Prefer `for` loops over manual index counters when iterating directly over items.',
    'python', 'Filtering passing scores',
    'scores = [58, 72, 91, 64, 88]\npassed = []\nfor s in scores:\n    if s >= 70:\n        passed.append(s)\nprint(passed)',
    ['Initialize an empty list to accumulate matches.', 'Iterate each numeric score directly.', 'Guard appends with a crisp threshold condition.'],
    ['conditionals', 'loops', 'iteration'],
    {
      title: 'Count values above a threshold',
      kind: 'code_reading',
      difficulty: 'beginner',
      prompt: 'Trace `for n in range(1, 5): total += n`. What is `total` when starting from 0?',
      starterCode: 'total = 0\nfor n in range(1, 5):\n    total += n\n',
      expectedOutputHint: '10',
      hints: ['Remember that range(1, 5) excludes the upper bound 5.', 'Sum 1 + 2 + 3 + 4.'],
      evaluationCriteria: ['Reads half-open range bounds accurately'],
      testCases: [],
      mcqOptions: ['15', '10', '6', '14'],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 4, 'Functions', 'guided_practice', 'beginner', 40, ['python-03'],
    ['Decompose logic into reusable pure functions', 'Use parameters, default values, and return statements', 'Avoid hidden mutable default arguments'],
    'Functions isolate responsibility and make reasoning, testing, and reuse practical. Return values instead of printing inside computation helpers so callers stay in control.',
    'python', 'Reusable mastery calculator',
    'def mastery_ratio(passes: int, attempts: int) -> float:\n    if attempts <= 0:\n        return 0.0\n    return round(passes / attempts, 2)',
    ['Type hints document expected inputs and return type.', 'Early guard prevents division by zero.', 'Round output deterministically for clean display.'],
    ['functions', 'parameters', 'pure-functions'],
    {
      title: 'Design a pure helper function',
      kind: 'conceptual',
      difficulty: 'beginner',
      prompt: 'Why should a calculation helper return a value instead of only calling print()?',
      starterCode: '',
      expectedOutputHint: 'Callers can test, reuse, and compose returned values.',
      hints: ['Think about automated unit tests and calling one function inside another.'],
      evaluationCriteria: ['Explains composability and testability'],
      testCases: [],
      mcqOptions: [
        'print() is slower than return',
        'Returned values can be tested, stored, and composed by callers',
        'Python forbids print() inside functions',
        'return automatically caches results on disk',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 5, 'Data Structures', 'guided_practice', 'intermediate', 45, ['python-04'],
    ['Choose between list, tuple, set, and dict', 'Understand O(1) dictionary/set lookup vs O(n) list scan', 'Use comprehensions cleanly without sacrificing readability'],
    'Choosing the right data structure often matters more than micro-optimizing syntax. Dictionaries and sets give hash-based O(1) average lookup; lists preserve order; tuples express immutable records.',
    'python', 'Grouping progress with dicts',
    'completed = {"python-01", "python-02"}\nscores = {"python-01": 100, "python-02": 90}\navg = sum(scores.values()) / len(scores) if scores else 0',
    ['A set stores unique lesson IDs with fast membership checks.', 'A dict maps lesson IDs directly to scores.', 'Guarding len(scores) prevents ZeroDivisionError.'],
    ['lists', 'dicts', 'sets', 'complexity'],
    {
      title: 'Select the right structure',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'Which structure gives average O(1) lookup to check whether a user ID has already completed a lesson?',
      starterCode: '',
      expectedOutputHint: 'set or dict',
      hints: ['Hash tables avoid scanning every element linearly.'],
      evaluationCriteria: ['Distinguishes hash lookup from linear scan'],
      testCases: [],
      mcqOptions: ['list', 'tuple', 'set', 'nested list'],
      mcqAnswerIndex: 2,
    },
  ),
  makeLesson(
    'python', 6, 'Object-Oriented Programming', 'understanding', 'intermediate', 50, ['python-05'],
    ['Model cohesive entities with classes and dataclasses', 'Encapsulate invariants inside methods', 'Prefer composition over deep inheritance trees'],
    'OOP groups state and the operations that protect its invariants. Modern Python uses `@dataclass` for clean value objects and favors shallow composition over fragile inheritance hierarchies.',
    'python', 'Dataclass model with invariant',
    'from dataclasses import dataclass\n\n@dataclass\nclass Learner:\n    name: str\n    xp: int = 0\n\n    def record(self, points: int) -> None:\n        if points < 0:\n            raise ValueError("Points must be non-negative")\n        self.xp += points',
    ['@dataclass generates __init__, __repr__, and __eq__ cleanly.', 'Default field values clarify optional starting state.', 'Validation inside record() protects the invariant.'],
    ['oop', 'classes', 'encapsulation', 'composition'],
    {
      title: 'Identify encapsulation benefit',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'What is the main advantage of updating `self.xp` via a `record()` method instead of mutating it anywhere?',
      starterCode: '',
      expectedOutputHint: 'Invariants like non-negative points are enforced in one place.',
      hints: ['Consider what happens if a bug passes -50 points.'],
      evaluationCriteria: ['Connects methods to invariant enforcement'],
      testCases: [],
      mcqOptions: [
        'It makes the file longer',
        'Validation and state invariants live in one enforceable place',
        'Python cannot access attributes directly',
        'Methods run on multiple CPU cores automatically',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 7, 'Modules and Packages', 'understanding', 'intermediate', 30, ['python-06'],
    ['Organize code across modules and packages', 'Manage virtual environments and dependencies', 'Guard script entry points with if __name__ == "__main__"'],
    'Real applications split domain logic, I/O adapters, and tests into separate modules so changes stay localized and importable without side effects.',
    'python', 'Safe module entry point',
    'def compute_grade(score: int) -> str:\n    return "Pass" if score >= 70 else "Revise"\n\nif __name__ == "__main__":\n    print(compute_grade(84))',
    ['Helper functions stay importable without printing.', 'The __main__ guard executes only when run directly as a script.'],
    ['modules', 'packages', 'imports'],
    {
      title: 'Module import hygiene',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'Why is `if __name__ == "__main__":` used at the bottom of a Python module?',
      starterCode: '',
      expectedOutputHint: 'Prevents CLI side effects when imported by tests or other modules.',
      hints: ['What is `__name__` when a file is imported vs executed directly?'],
      evaluationCriteria: ['Explains import vs direct execution'],
      testCases: [],
      mcqOptions: [
        'It is required for Python syntax',
        'It prevents script code from running when the file is imported',
        'It compiles the file to C',
        'It enables async/await',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 8, 'File Handling', 'independent_practice', 'intermediate', 35, ['python-07'],
    ['Read and write UTF-8 files using pathlib and with context managers', 'Serialize structured records safely with json', 'Avoid leaking file handles on exceptions'],
    'Always open files via `with` context managers so operating-system descriptors close reliably even when errors occur midway through reading or writing.',
    'python', 'Safe JSON reading with pathlib',
    'import json\nfrom pathlib import Path\n\ndef load_plan(path: Path) -> dict:\n    with path.open("r", encoding="utf-8") as fh:\n        return json.load(fh)',
    ['pathlib.Path works consistently across OS separators.', 'The with block guarantees fh.close() executes.', 'Explicit UTF-8 avoids platform encoding drift.'],
    ['file-io', 'context-managers', 'json'],
    {
      title: 'Context manager guarantee',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'What does `with path.open(...) as fh:` guarantee if an exception is raised inside the block?',
      starterCode: '',
      expectedOutputHint: 'The file handle is closed cleanly.',
      hints: ['Think about Python __enter__ and __exit__ semantics.'],
      evaluationCriteria: ['Knows deterministic resource cleanup'],
      testCases: [],
      mcqOptions: [
        'The exception is silently ignored',
        'The file handle is automatically closed before unwinding',
        'The file is deleted from disk',
        'The operation retries infinitely',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 9, 'Error Handling', 'independent_practice', 'intermediate', 35, ['python-08'],
    ['Catch specific exceptions instead of bare except:', 'Raise contextual domain errors', 'Distinguish recoverable input errors from unexpected crashes'],
    'Swallowing all exceptions hides real bugs. Catch the narrowest expected exception type, preserve context, and fail loudly on invariant violations.',
    'python', 'Narrow exception handling',
    'def parse_age(raw: str) -> int:\n    try:\n        value = int(raw)\n    except ValueError as exc:\n        raise ValueError(f"Expected integer age, got {raw!r}") from exc\n    if value < 0:\n        raise ValueError("Age cannot be negative")\n    return value',
    ['Catch ValueError specifically rather than Exception.', 'Chain original exception context with `from exc`.', 'Validate domain bounds separately from parsing.'],
    ['exceptions', 'error-handling', 'validation'],
    {
      title: 'Avoid bare except clauses',
      kind: 'debugging',
      difficulty: 'intermediate',
      prompt: 'Why is a bare `except: pass` considered dangerous in production code?',
      starterCode: '',
      expectedOutputHint: 'It hides real bugs and even catches KeyboardInterrupt.',
      hints: ['Consider debugging a silent failure vs catching ValueError explicitly.'],
      evaluationCriteria: ['Identifies silent failure & debugging risks'],
      testCases: [],
      mcqOptions: [
        'It makes syntax highlighting break',
        'It silently swallows bugs and system exit signals, masking root causes',
        'It only works on Linux',
        'It slows down integer arithmetic',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 10, 'Testing and Debugging', 'assessment', 'intermediate', 40, ['python-09'],
    ['Write fast, isolated pytest unit tests', 'Test edge cases: empty inputs, boundaries, errors', 'Reproduce bugs deterministically before fixing them'],
    'Automated tests verify behavior under change. Structure tests using Arrange-Act-Assert and always add a regression test whenever fixing a real defect.',
    'python', 'Arrange-Act-Assert unit test',
    'def test_mastery_zero_attempts():\n    # Arrange / Act\n    result = mastery_ratio(0, 0)\n    # Assert\n    assert result == 0.0',
    ['Isolate one behavior per test.', 'Verify edge boundaries like zero attempts.', 'Keep assertions explicit and readable.'],
    ['testing', 'debugging', 'regression'],
    {
      title: 'Regression testing habit',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'What is the most reliable first step after locating a reproducible bug?',
      starterCode: '',
      expectedOutputHint: 'Write a failing test that reproduces the bug, then fix it.',
      hints: ['How do you prove the bug cannot silently return later?'],
      evaluationCriteria: ['Understands regression test workflow'],
      testCases: [],
      mcqOptions: [
        'Rewrite the entire file',
        'Write a focused test reproducing the bug, apply the fix, and verify it passes',
        'Suppress the stack trace',
        'Rename the function',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 11, 'APIs and Networking', 'independent_practice', 'intermediate', 45, ['python-10'],
    ['Make HTTP requests with explicit timeouts', 'Validate response status codes and JSON shape', 'Respect rate limits and retry safely'],
    'Network calls fail routinely. Never issue an outbound HTTP call without a timeout, validate external schemas before trusting fields, and handle 429/5xx responses gracefully.',
    'python', 'Resilient HTTP fetch pattern',
    'import urllib.request, json\n\ndef fetch_json(url: str, timeout: float = 5.0) -> dict:\n    req = urllib.request.Request(url, headers={"Accept": "application/json"})\n    with urllib.request.urlopen(req, timeout=timeout) as resp:\n        return json.loads(resp.read().decode("utf-8"))',
    ['Set a finite timeout so sockets never hang indefinitely.', 'Declare Accept: application/json explicitly.', 'Close response stream cleanly via with.'],
    ['http', 'apis', 'networking', 'timeouts'],
    {
      title: 'Defensive API design',
      kind: 'conceptual',
      difficulty: 'intermediate',
      prompt: 'Why should every outbound HTTP request specify an explicit timeout?',
      starterCode: '',
      expectedOutputHint: 'To prevent stalled upstream services from hanging workers indefinitely.',
      hints: ['What happens to your server threads if an external host stops responding?'],
      evaluationCriteria: ['Understands fault isolation via timeouts'],
      testCases: [],
      mcqOptions: [
        'Timeouts bypass TLS certificates',
        'They bound waiting time so hung external hosts do not exhaust app threads',
        'HTTP forbids requests without a timeout header',
        'They double download bandwidth',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 12, 'Databases', 'independent_practice', 'intermediate', 45, ['python-11'],
    ['Use parameterized SQL queries to prevent injection', 'Wrap multi-step writes in transactions', 'Design normalized tables with clear primary/foreign keys'],
    'Never concatenate untrusted strings into SQL. Parameterized placeholders separate query structure from user data so database drivers escape values safely.',
    'python', 'Parameterized SQLite query',
    'import sqlite3\n\ndef find_user(conn: sqlite3.Connection, email: str):\n    cur = conn.execute("SELECT id, name FROM users WHERE email = ?", (email,))\n    return cur.fetchone()',
    ['Use `?` placeholder instead of f-strings.', 'Pass parameters as a tuple.', 'Fetch the single matching row safely.'],
    ['sql', 'databases', 'transactions', 'security'],
    {
      title: 'Prevent SQL injection',
      kind: 'debugging',
      difficulty: 'intermediate',
      prompt: 'Which query safely looks up a user by untrusted `email`?',
      starterCode: '',
      expectedOutputHint: 'Parameterized query using placeholders.',
      hints: ['Never interpolate user strings directly inside SQL text.'],
      evaluationCriteria: ['Selects parameterized query'],
      testCases: [],
      mcqOptions: [
        'conn.execute(f"SELECT * FROM users WHERE email = \'{email}\'")',
        'conn.execute("SELECT * FROM users WHERE email = " + email)',
        'conn.execute("SELECT id, name FROM users WHERE email = ?", (email,))',
        'conn.execute("SELECT * FROM users WHERE email = %s" % email)',
      ],
      mcqAnswerIndex: 2,
    },
  ),
  makeLesson(
    'python', 13, 'Advanced Python', 'assessment', 'advanced', 55, ['python-12'],
    ['Write lazy generators with yield', 'Apply decorators cleanly with functools.wraps', 'Understand async/await for I/O-bound concurrency'],
    'Generators stream large datasets in constant memory, decorators compose cross-cutting behavior cleanly, and asyncio scales concurrent I/O without spawning thousands of OS threads.',
    'python', 'Memory-efficient generator',
    'def passing_only(records, threshold=70):\n    for rec in records:\n        if rec["score"] >= threshold:\n            yield rec',
    ['yield produces one item on demand without allocating an intermediate list.', 'Works seamlessly on millions of streamed rows.'],
    ['generators', 'decorators', 'async'],
    {
      title: 'Generator memory benefit',
      kind: 'conceptual',
      difficulty: 'advanced',
      prompt: 'Why use a generator (`yield`) instead of returning a list when scanning a 10 GB log file?',
      starterCode: '',
      expectedOutputHint: 'Yields one item at a time in constant memory.',
      hints: ['Compare holding 1 line vs 10 GB in RAM simultaneously.'],
      evaluationCriteria: ['Understands lazy evaluation & memory footprint'],
      testCases: [],
      mcqOptions: [
        'Generators bypass disk I/O',
        'Lazy iteration processes one record at a time without loading the whole file into memory',
        'Lists cannot store strings',
        'yield automatically runs across GPUs',
      ],
      mcqAnswerIndex: 1,
    },
  ),
  makeLesson(
    'python', 14, 'Real-World Projects', 'applied_project', 'advanced', 90, ['python-13'],
    ['Architect a small tested CLI or REST service end-to-end', 'Separate domain logic, storage, and transport layers', 'Document setup, tests, and failure modes'],
    'Combine modules, validation, persistence, HTTP boundaries, and tests into one maintainable project. Aim for crystal-clear boundaries rather than clever one-liners.',
    'python', 'Layered project layout',
    'app/\n  domain.py      # pure rules & validation\n  repository.py  # parameterized SQL storage\n  api.py         # HTTP handlers & status codes\ntests/\n  test_domain.py',
    ['Domain logic stays testable with zero database setup.', 'Repository isolates SQL details.', 'Transport handles auth, parsing, and errors.'],
    ['architecture', 'projects', 'testing'],
    {
      title: 'Capstone: Study Tracker Service',
      kind: 'mini_project',
      difficulty: 'advanced',
      prompt: 'Outline the 3 modules you would create for a CLI study tracker (domain rules, storage, CLI parser) and state one invariant enforced by the domain module.',
      starterCode: '# Modules:\n# 1. domain.py:\n# 2. storage.py:\n# 3. cli.py:\n# Invariant:\n',
      expectedOutputHint: 'Clear separation of responsibilities with one explicit invariant.',
      hints: ['Think: what breaks if a user logs -15 minutes or completes a lesson with unmet prerequisites?'],
      evaluationCriteria: ['Defines separation of concerns', 'Names at least one enforceable domain invariant'],
      testCases: [],
    },
  ),
];

function makeQuickLanguageLessons(
  trackId: string,
  langName: string,
  codeLang: string,
  helloCode: string,
  coreTopicTitle: string,
  coreExplanation: string,
  coreCode: string,
  coreConcept: string,
  jsRunnerExercise?: Omit<AcademyExercise, 'id'>,
): AcademyLesson[] {
  return [
    makeLesson(
      trackId, 1, `${langName} Foundations & Mental Model`, 'foundation', 'beginner', 25, [],
      [`Understand ${langName}'s execution model and tooling`, 'Write a clean minimal entry point', 'Distinguish compile-time vs runtime feedback'],
      `Every language emphasizes different engineering trade-offs. Start by understanding how ${langName} runs code, reports errors, and formats values before memorizing syntax.`,
      codeLang, `Minimal ${langName} entry point`, helloCode,
      [`Verify the compiler, interpreter, or runtime invokes this entry cleanly.`, `Read how ${langName} structures statements and output.`],
      [trackId, 'syntax', 'execution-model'],
      jsRunnerExercise ?? {
        title: `${langName} mental model check`,
        kind: 'conceptual',
        difficulty: 'beginner',
        prompt: `In your own words, describe one strength of ${langName} and one type of project where you would choose it.`,
        starterCode: `// Strength:\n// Best fit:\n`,
        expectedOutputHint: 'Clear trade-off statement grounded in the language paradigm.',
        hints: ['Consider performance, safety guarantees, ecosystem, and readability.'],
        evaluationCriteria: ['States concrete strength', 'Matches to suitable problem domain'],
        testCases: [],
      },
    ),
    makeLesson(
      trackId, 2, coreTopicTitle, 'guided_practice', 'intermediate', 40, [`${trackId}-01`],
      [`Apply ${coreConcept} idiomatically in ${langName}`, 'Spot common edge cases early', 'Reason about memory and correctness'],
      coreExplanation,
      codeLang, coreTopicTitle, coreCode,
      [`Read the contract and data shapes first.`, `Trace how edge cases behave without silent failure.`],
      [trackId, coreConcept],
      {
        title: `Practice ${coreConcept}`,
        kind: 'mini_project',
        difficulty: 'intermediate',
        prompt: `Adapt the ${langName} example to handle an empty or invalid input cleanly and explain why your guard works.`,
        starterCode: coreCode,
        expectedOutputHint: 'Explicit guard preventing invalid state or crashes.',
        hints: ['Check boundary values (empty collection, null/None/nil, negative numbers).'],
        evaluationCriteria: ['Handles boundary condition', 'Explains reasoning clearly'],
        testCases: [],
      },
    ),
    makeLesson(
      trackId, 3, `Testing, Debugging & Applied ${langName} Project`, 'applied_project', 'intermediate', 60, [`${trackId}-02`],
      [`Structure a small maintainable ${langName} module`, 'Verify behavior with automated tests', 'Inspect errors systematically'],
      `Apply ${langName} to a realistic small service or utility while keeping domain logic separate from I/O so every rule stays easy to test.`,
      codeLang, 'Project boundary checklist',
      `// 1. Validate inputs at the boundary\n// 2. Keep core rules pure & testable\n// 3. Log actionable errors without secrets`,
      ['Boundary validation eliminates invalid states downstream.', 'Pure logic tests run in milliseconds.'],
      [trackId, 'testing', 'architecture'],
      {
        title: `Design a ${langName} starter project`,
        kind: 'architecture_design',
        difficulty: 'intermediate',
        prompt: `Propose a small ${langName} project with its module layout, core data type, and 2 edge-case tests.`,
        starterCode: `// Project:\n// Modules:\n// Tests:\n`,
        expectedOutputHint: 'Structured plan with testable edge cases.',
        hints: ['Keep scope small enough to finish in one weekend.'],
        evaluationCriteria: ['Defines clear module boundaries', 'Lists concrete test cases'],
        testCases: [],
      },
    ),
  ];
}

export const ACADEMY_LANGUAGE_TRACKS: readonly AcademyLanguageTrack[] = [
  {
    id: 'python',
    name: 'Python',
    paradigm: 'Multi-paradigm · Dynamic',
    difficulty: 'beginner',
    summary: 'Complete 14-topic systematic path from fundamentals to APIs, databases, testing, and capstone projects.',
    ecosystem: 'Automation, data engineering, ML, web backends',
    executionSupport: 'guidance_only',
    executionNote: 'Server-side Python sandboxing is not enabled in this runtime. Use the local editor with step-by-step rubric & AI feedback, or run locally with Python 3.12+.',
    lessons: PYTHON_LESSONS,
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    paradigm: 'Multi-paradigm · Event-driven',
    difficulty: 'beginner',
    summary: 'Language of the browser and Node.js runtimes — async/await, closures, arrays, DOM, and testing.',
    ecosystem: 'Web UI, Node.js APIs, interactive graphics',
    executionSupport: 'browser_worker',
    executionNote: 'Runs in an isolated browser Web Worker sandbox with CPU timeout and no network/DOM access.',
    lessons: makeQuickLanguageLessons(
      'javascript', 'JavaScript', 'javascript',
      'function greet(name) {\n  return `Welcome, ${name}`;\n}\nreturn greet("Academy");',
      'Closures, Async & Array Pipelines',
      'JavaScript runs on a single-threaded event loop. Use pure array transforms (map/filter/reduce) and async/await with proper error handling so I/O stays responsive.',
      'function sumPassing(scores) {\n  return scores.filter((s) => s >= 70).reduce((acc, s) => acc + s, 0);\n}\nreturn sumPassing([52, 70, 88, 61, 92]);',
      'array-transforms',
      {
        title: 'Write a function returning only passing scores sum',
        kind: 'coding',
        difficulty: 'beginner',
        prompt: 'Write a function `solve(scores)` that returns the sum of numbers >= 70.',
        starterCode: 'function solve(scores) {\n  // Return sum of scores >= 70\n  return 0;\n}',
        expectedOutputHint: 'solve([50, 70, 90]) === 160',
        hints: ['Use .filter((s) => s >= 70)', 'Chain .reduce((acc, n) => acc + n, 0)'],
        evaluationCriteria: ['Returns exact sum for passing scores', 'Handles empty array'],
        testCases: [
          { name: 'Mixed scores', expression: 'solve([50, 70, 90, 69])', expected: '160' },
          { name: 'Empty array', expression: 'solve([])', expected: '0' },
          { name: 'None passing', expression: 'solve([10, 20, 69])', expected: '0' },
        ],
      },
    ),
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    paradigm: 'Typed Superset of JS',
    difficulty: 'intermediate',
    summary: 'Static structural typing, discriminated unions, generics, and type-safe API contracts.',
    ecosystem: 'Full-stack web apps, SDKs, scalable teams',
    executionSupport: 'guidance_only',
    executionNote: 'Full `tsc` execution runs during repo builds. Use the editor here for design/type modeling with rubric and AI feedback.',
    lessons: makeQuickLanguageLessons(
      'typescript', 'TypeScript', 'typescript',
      'type Result<T> = { ok: true; value: T } | { ok: false; error: string };\nconst res: Result<number> = { ok: true, value: 42 };',
      'Discriminated Unions & Exhaustiveness',
      'Model impossible states out of existence with discriminated unions. TypeScript narrows branches automatically when you inspect a literal tag field.',
      'type State =\n  | { status: "idle" }\n  | { status: "loaded"; items: string[] }\n  | { status: "error"; message: string };',
      'type-narrowing',
    ),
  },
  {
    id: 'c',
    name: 'C',
    paradigm: 'Procedural · Systems',
    difficulty: 'intermediate',
    summary: 'Memory layout, pointers, manual allocation, structs, compilation, and OS fundamentals.',
    ecosystem: 'Operating systems, kernels, embedded firmware',
    executionSupport: 'guidance_only',
    executionNote: 'Arbitrary native C compilation is intentionally isolated outside the app server. Compile locally with `gcc -Wall -Wextra -fsanitize=address`.',
    lessons: makeQuickLanguageLessons(
      'c', 'C', 'c',
      '#include <stdio.h>\nint main(void) {\n    printf("Nocturne Academy\\n");\n    return 0;\n}',
      'Pointers, Bounds & Ownership',
      'In C, pointers carry raw addresses without bounds checks. Always pass buffer lengths explicitly alongside pointers and match every allocation with a single clear owner responsible for freeing it.',
      'int sum_array(const int *arr, size_t len) {\n    int total = 0;\n    for (size_t i = 0; i < len; i++) total += arr[i];\n    return total;\n}',
      'pointers',
    ),
  },
  {
    id: 'cpp',
    name: 'C++',
    paradigm: 'Systems · RAII · Multi-paradigm',
    difficulty: 'intermediate',
    summary: 'RAII, smart pointers, STL containers, move semantics, templates, and performance engineering.',
    ecosystem: 'Game engines, graphics, compilers, databases',
    executionSupport: 'guidance_only',
    executionNote: 'Native C++ execution is disabled on the main server for safety. Build locally with `g++ -std=c++20 -Wall -Wextra`.',
    lessons: makeQuickLanguageLessons(
      'cpp', 'C++', 'cpp',
      '#include <iostream>\nint main() {\n    std::cout << "Nocturne Academy\\n";\n}',
      'RAII & Modern Value Semantics',
      'Bind resource lifetime (memory, files, locks) directly to object scope with RAII and prefer std::unique_ptr and std::vector over raw new/delete.',
      '#include <vector>\n#include <numeric>\nint total(const std::vector<int>& xs) {\n    return std::accumulate(xs.begin(), xs.end(), 0);\n}',
      'raii',
    ),
  },
  {
    id: 'java',
    name: 'Java',
    paradigm: 'Object-Oriented · JVM',
    difficulty: 'beginner',
    summary: 'Strong typing, records, collections, concurrency, JVM memory model, and enterprise services.',
    ecosystem: 'Distributed backends, Android, finance',
    executionSupport: 'guidance_only',
    executionNote: 'JVM sandbox execution is not attached. Review with tests/AI feedback or compile locally via JDK 21+.',
    lessons: makeQuickLanguageLessons(
      'java', 'Java', 'java',
      'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Nocturne Academy");\n    }\n}',
      'Records, Interfaces & Streams',
      'Modern Java pairs immutable `record` data carriers with focused interfaces and readable stream pipelines for domain modeling.',
      'public record Lesson(String id, int minutes) {}',
      'records',
    ),
  },
  {
    id: 'csharp',
    name: 'C#',
    paradigm: 'Object-Oriented · .NET',
    difficulty: 'beginner',
    summary: 'LINQ, async/await, pattern matching, nullable reference types, and ASP.NET Core APIs.',
    ecosystem: 'Cloud APIs, Unity games, desktop apps',
    executionSupport: 'guidance_only',
    executionNote: 'C# sandbox runtime is not configured in this browser environment.',
    lessons: makeQuickLanguageLessons(
      'csharp', 'C#', 'csharp',
      'Console.WriteLine("Nocturne Academy");',
      'LINQ & Nullable Safety',
      'Enable nullable reference types and compose declarative queries via LINQ to prevent null-reference surprises.',
      'var passing = scores.Where(s => s >= 70).Sum();',
      'linq',
    ),
  },
  {
    id: 'rust',
    name: 'Rust',
    paradigm: 'Systems · Ownership & Borrowing',
    difficulty: 'advanced',
    summary: 'Zero-cost abstractions, ownership, lifetimes, Result/Option error handling, and fearless concurrency.',
    ecosystem: 'Safe systems, WebAssembly, CLIs, engines',
    executionSupport: 'guidance_only',
    executionNote: 'Cargo/rustc sandboxing is not enabled on the app server. Verify locally with `cargo test`.',
    lessons: makeQuickLanguageLessons(
      'rust', 'Rust', 'rust',
      'fn main() {\n    println!("Nocturne Academy");\n}',
      'Ownership, Borrowing & Result',
      'Rust enforces memory safety at compile time: every value has a single owner, references borrow either mutably (exclusive) or immutably (shared), and recoverable errors use Result<T, E>.',
      'fn divide(a: f64, b: f64) -> Result<f64, &\'static str> {\n    if b == 0.0 { Err("division by zero") } else { Ok(a / b) }\n}',
      'ownership',
    ),
  },
  {
    id: 'go',
    name: 'Go',
    paradigm: 'Concurrent · Compiled · Simple',
    difficulty: 'intermediate',
    summary: 'Explicit error handling, small interfaces, goroutines, channels, and cloud-native services.',
    ecosystem: 'Distributed infrastructure, APIs, DevOps tooling',
    executionSupport: 'guidance_only',
    executionNote: 'Go compilation sandbox is not enabled on the app server. Run locally with `go test ./...`.',
    lessons: makeQuickLanguageLessons(
      'go', 'Go', 'go',
      'package main\nimport "fmt"\nfunc main() { fmt.Println("Nocturne Academy") }',
      'Explicit Errors & Goroutines',
      'Go favors explicit `(value, error)` returns and lightweight goroutines coordinated through `context.Context` cancellation and typed channels.',
      'func safeDiv(a, b float64) (float64, error) {\n    if b == 0 { return 0, fmt.Errorf("divide by zero") }\n    return a / b, nil\n}',
      'concurrency',
    ),
  },
  {
    id: 'php',
    name: 'PHP',
    paradigm: 'Web Scripting · Typed OOP',
    difficulty: 'beginner',
    summary: 'Modern strict-typed PHP 8, PDO prepared statements, Composer, and web MVC architecture.',
    ecosystem: 'Web applications, CMS, APIs',
    executionSupport: 'guidance_only',
    executionNote: 'PHP sandbox runtime is not attached on this server.',
    lessons: makeQuickLanguageLessons(
      'php', 'PHP', 'php',
      '<?php\ndeclare(strict_types=1);\necho "Nocturne Academy\\n";',
      'Strict Types & Prepared Statements',
      'Modern PHP 8 uses `declare(strict_types=1)` and PDO parameterized queries to keep web backends predictable and safe.',
      '$stmt = $pdo->prepare("SELECT id, name FROM users WHERE email = :email");\n$stmt->execute(["email" => $email]);',
      'pdo',
    ),
  },
  {
    id: 'sql',
    name: 'SQL',
    paradigm: 'Declarative · Relational',
    difficulty: 'beginner',
    summary: 'SELECT, JOINs, GROUP BY, indexing, transactions, query plans, and schema normalization.',
    ecosystem: 'PostgreSQL, SQLite, D1, analytics',
    executionSupport: 'guidance_only',
    executionNote: 'Interactive SQL queries run safely against real server migrations in production D1/PostgreSQL; preview uses guided query review.',
    lessons: makeQuickLanguageLessons(
      'sql', 'SQL', 'sql',
      'SELECT id, title, difficulty\nFROM academy_lessons\nWHERE difficulty = \'beginner\'\nORDER BY id ASC;',
      'Joins, Aggregations & Indexes',
      'SQL describes *what* result you want rather than *how* to loop. Match indexes to your WHERE and JOIN columns to avoid expensive full-table scans.',
      'SELECT track_id, COUNT(*) AS completed\nFROM lesson_progress\nWHERE status = \'completed\'\nGROUP BY track_id;',
      'indexing',
    ),
  },
  {
    id: 'html-css',
    name: 'HTML and CSS',
    paradigm: 'Markup · Layout & Styling',
    difficulty: 'beginner',
    summary: 'Semantic HTML, accessibility, Flexbox, CSS Grid, responsive typography, and motion preferences.',
    ecosystem: 'Web interfaces, design systems, accessibility',
    executionSupport: 'html_preview',
    executionNote: 'Safe preview renders inside a sandboxed iframe without script execution privileges.',
    lessons: makeQuickLanguageLessons(
      'html-css', 'HTML and CSS', 'html',
      '<main>\n  <h1>Nocturne Academy</h1>\n  <p>Accessible semantic structure first.</p>\n</main>',
      'Flexbox, Grid & Accessibility',
      'Build structure with semantic landmarks (`header`, `nav`, `main`, `section`) before styling with CSS Grid and Flexbox. Always check keyboard focus and contrast.',
      '.grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));\n  gap: 1.5rem;\n}',
      'layout',
    ),
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    paradigm: 'Modern JVM · Multiplatform',
    difficulty: 'intermediate',
    summary: 'Null safety, data classes, coroutines, sealed hierarchies, and Android/Compose.',
    ecosystem: 'Android, Ktor APIs, multiplatform',
    executionSupport: 'guidance_only',
    executionNote: 'Kotlin compiler sandbox is not enabled in this runtime.',
    lessons: makeQuickLanguageLessons(
      'kotlin', 'Kotlin', 'kotlin',
      'fun main() {\n    println("Nocturne Academy")\n}',
      'Null Safety & Sealed Classes',
      'Kotlin separates nullable `String?` from non-null `String` in the type system, pairing smoothly with `sealed class` state machines.',
      'data class Progress(val completed: Int, val total: Int)',
      'null-safety',
    ),
  },
  {
    id: 'swift',
    name: 'Swift',
    paradigm: 'Safe · Value-Oriented',
    difficulty: 'intermediate',
    summary: 'Optionals, structs, protocols, async/await structured concurrency, and SwiftUI.',
    ecosystem: 'iOS, macOS, Apple silicon apps',
    executionSupport: 'guidance_only',
    executionNote: 'Swift compiler sandbox is not enabled in this runtime.',
    lessons: makeQuickLanguageLessons(
      'swift', 'Swift', 'swift',
      'print("Nocturne Academy")',
      'Value Types, Protocols & Optionals',
      'Swift encourages immutable `let` bindings, value-type `struct` models, and explicit `guard let` unwrapping for safe mobile and desktop code.',
      'func percent(done: Int, total: Int) -> Int {\n    guard total > 0 else { return 0 }\n    return (done * 100) / total\n}',
      'optionals',
    ),
  },
];

function arch(
  id: string,
  title: string,
  category: AcademyArchitectureTopic['category'],
  difficulty: ExperienceLevel,
  summary: string,
  whyItExists: string,
  whenToUse: string[],
  pros: string[],
  cons: string[],
  steps: string[],
  prereqs: string[],
  project: string,
  diagramTitle: string,
  nodes: ArchitectureDiagramNode[],
  edges: ArchitectureDiagramEdge[],
): AcademyArchitectureTopic {
  return {
    id, title, category, difficulty, summary, whyItExists,
    whenToUse, tradeOffs: { pros, cons }, implementationSteps: steps,
    prerequisites: prereqs, practicalProject: project,
    diagram: { title: diagramTitle, nodes, edges },
  };
}

/** 22 Structured Software Engineering & Architecture Paths */
export const ACADEMY_ARCHITECTURE_TOPICS: readonly AcademyArchitectureTopic[] = [
  arch('procedural', 'Procedural Programming', 'paradigms', 'beginner',
    'Step-by-step routines operating on structured data.',
    'Earliest clean way to avoid spaghetti gotos by decomposing logic into named procedures.',
    ['Small CLI scripts', 'Batch ETL pipelines', 'Deterministic numeric solvers'],
    ['Minimal overhead', 'Easy linear tracing', 'Low memory abstraction cost'],
    ['Global state easily tangles as programs grow', 'Harder to swap behavior polymorphically'],
    ['Group cohesive operations into small functions', 'Pass state explicitly via parameters', 'Separate pure calculation from I/O'],
    [], 'Build a CSV grade summary CLI using only pure functions.',
    'Procedural Flow',
    [{ id: 'in', label: 'Input', x: 20, y: 50, w: 90, h: 42, layer: 'io' }, { id: 'p1', label: 'Validate', x: 150, y: 50, w: 100, h: 42, layer: 'fn' }, { id: 'p2', label: 'Compute', x: 290, y: 50, w: 100, h: 42, layer: 'fn' }, { id: 'out', label: 'Output', x: 430, y: 50, w: 90, h: 42, layer: 'io' }],
    [{ from: 'in', to: 'p1' }, { from: 'p1', to: 'p2' }, { from: 'p2', to: 'out' }]),
  arch('oop', 'Object-Oriented Programming', 'paradigms', 'beginner',
    'Model cohesive domain entities combining state and behavior.',
    'Encapsulates invariants so state changes occur only through validated operations.',
    ['Rich domain models', 'UI widget trees', 'Simulation entities'],
    ['Clear ownership of invariants', 'Expressive domain modeling'],
    ['Deep inheritance hierarchies turn brittle', 'Hidden shared mutable state'],
    ['Start with composition over inheritance', 'Keep interfaces small', 'Hide raw internal fields'],
    ['procedural'], 'Model a Library checkout system with Book, Member, and Loan invariants.',
    'Object Collaboration',
    [{ id: 'm', label: 'Member', x: 30, y: 50, w: 110, h: 44, layer: 'domain' }, { id: 'l', label: 'Loan (Invariant)', x: 200, y: 50, w: 130, h: 44, layer: 'domain' }, { id: 'b', label: 'Book', x: 390, y: 50, w: 110, h: 44, layer: 'domain' }],
    [{ from: 'm', to: 'l', label: 'opens' }, { from: 'l', to: 'b', label: 'reserves' }]),
  arch('functional', 'Functional Programming', 'paradigms', 'intermediate',
    'Pure functions, immutability, and explicit data transformations.',
    'Eliminates whole classes of concurrency and aliasing bugs by forbidding hidden mutation.',
    ['Data pipelines', 'UI state reducers', 'Pricing & billing rules'],
    ['Trivially testable', 'Predictable under concurrency', 'Easy composition'],
    ['Steep learning curve for abstract types', 'Excessive copying if naively applied'],
    ['Prefer pure functions with no hidden I/O', 'Transform immutable copies', 'Isolate side effects at edges'],
    ['procedural'], 'Implement an immutable shopping-cart reducer with discount rules.',
    'Functional Pipeline',
    [{ id: 's0', label: 'State', x: 20, y: 50, w: 90, h: 42, layer: 'data' }, { id: 'f1', label: 'filter()', x: 150, y: 50, w: 95, h: 42, layer: 'fn' }, { id: 'f2', label: 'map()', x: 285, y: 50, w: 95, h: 42, layer: 'fn' }, { id: 's1', label: 'New State', x: 420, y: 50, w: 100, h: 42, layer: 'data' }],
    [{ from: 's0', to: 'f1' }, { from: 'f1', to: 'f2' }, { from: 'f2', to: 's1' }]),
  arch('modular', 'Modular Architecture', 'patterns', 'intermediate',
    'Partition a single deployable into cohesive feature modules with narrow public APIs.',
    'Delivers strong code boundaries without distributed network overhead.',
    ['Growing startups', 'Most SaaS web platforms', 'Single-team monorepos'],
    ['Simple deployment', 'Fast refactoring', 'Strong internal boundaries'],
    ['Requires discipline to prevent cross-module leaks'],
    ['Export a single index per module', 'Ban circular imports', 'Organize by business capability'],
    ['oop'], 'Refactor a flat app into auth, billing, and learning modules.',
    'Modular Monolith',
    [{ id: 'a', label: 'Auth', x: 40, y: 24, w: 110, h: 42, layer: 'mod' }, { id: 'b', label: 'Academy', x: 210, y: 24, w: 120, h: 42, layer: 'mod' }, { id: 'c', label: 'Projects', x: 390, y: 24, w: 110, h: 42, layer: 'mod' }, { id: 'db', label: 'Shared DB', x: 200, y: 100, w: 140, h: 38, layer: 'infra' }],
    [{ from: 'a', to: 'db' }, { from: 'b', to: 'db' }, { from: 'c', to: 'db' }]),
  arch('layered', 'Layered Architecture', 'patterns', 'intermediate',
    'Separate presentation, application services, domain rules, and persistence.',
    'Prevents UI handlers from embedding raw SQL or business rules directly.',
    ['CRUD applications', 'Line-of-business REST APIs'],
    ['Immediately familiar to teams', 'Clear testing seams'],
    ['Can degrade into pass-through boilerplate if rules are trivial'],
    ['Allow dependencies only downward', 'Keep SQL in repository layer', 'Return typed DTOs across layers'],
    ['modular'], 'Build a 3-layer Notes API with controller, service, and repository.',
    'Layered Stack',
    [{ id: 'ui', label: 'HTTP / UI Layer', x: 160, y: 12, w: 210, h: 34, layer: 'ui' }, { id: 'svc', label: 'Service / Domain Layer', x: 160, y: 58, w: 210, h: 34, layer: 'domain' }, { id: 'repo', label: 'Repository / DB Layer', x: 160, y: 104, w: 210, h: 34, layer: 'infra' }],
    [{ from: 'ui', to: 'svc' }, { from: 'svc', to: 'repo' }]),
  arch('mvc-mvvm', 'MVC and MVVM', 'patterns', 'beginner',
    'Decouple data models, rendering views, and input orchestration.',
    'Prevents UI layout changes from accidentally breaking domain logic.',
    ['Web frameworks', 'Desktop & mobile UIs', 'React/SwiftUI apps'],
    ['Parallel UI/logic work', 'Testable ViewModels'],
    ['Over-abstracted for tiny static views'],
    ['Keep Views declarative', 'Place UI formatting in ViewModel/Presenter', 'Never fetch SQL inside Views'],
    ['oop'], 'Sketch an MVVM screen for lesson progress tracking.',
    'MVVM Flow',
    [{ id: 'v', label: 'View', x: 30, y: 50, w: 110, h: 44, layer: 'ui' }, { id: 'vm', label: 'ViewModel', x: 205, y: 50, w: 120, h: 44, layer: 'fn' }, { id: 'm', label: 'Model', x: 390, y: 50, w: 110, h: 44, layer: 'domain' }],
    [{ from: 'v', to: 'vm', label: 'events' }, { from: 'vm', to: 'm', label: 'reads/writes' }]),
  arch('clean-arch', 'Clean Architecture', 'patterns', 'advanced',
    'Dependency rule: all source dependencies point inward toward pure business policies.',
    'Protects core domain rules from database, framework, and vendor churn.',
    ['Long-lived complex products', 'Multi-channel apps (web + mobile + CLI)'],
    ['Framework-independent tests', 'Swappable adapters'],
    ['High initial boilerplate for simple apps'],
    ['Define Entities & Use Cases with zero framework imports', 'Inject interfaces for persistence', 'Wire concrete adapters only at main/composition root'],
    ['layered'], 'Isolate an assignment grading use case from Express and SQL.',
    'Concentric Dependencies',
    [{ id: 'ext', label: 'HTTP / DB Adapters', x: 20, y: 50, w: 135, h: 46, layer: 'infra' }, { id: 'uc', label: 'Use Cases', x: 200, y: 50, w: 115, h: 46, layer: 'fn' }, { id: 'ent', label: 'Domain Entities', x: 365, y: 50, w: 135, h: 46, layer: 'domain' }],
    [{ from: 'ext', to: 'uc', label: 'depends on' }, { from: 'uc', to: 'ent', label: 'depends on' }]),
  arch('hexagonal', 'Hexagonal Architecture', 'patterns', 'advanced',
    'Ports and Adapters separating core application from external drivers and driven services.',
    'Makes swapping AI providers, payment gateways, or storage trivial.',
    ['Apps integrating multiple third-party APIs', 'Testable microservices'],
    ['Effortless provider substitution', 'Clean test doubles'],
    ['Extra interface indirection'],
    ['Define driving & driven ports', 'Implement one adapter per external vendor', 'Run contract tests across adapters'],
    ['clean-arch'], 'Wrap an AI Mentor provider behind a single MentoringPort interface.',
    'Ports & Adapters',
    [{ id: 'in', label: 'Web / CLI', x: 20, y: 50, w: 100, h: 44, layer: 'ui' }, { id: 'core', label: 'Core + Ports', x: 190, y: 42, w: 145, h: 60, layer: 'domain' }, { id: 'out1', label: 'DB Adapter', x: 395, y: 18, w: 115, h: 38, layer: 'infra' }, { id: 'out2', label: 'AI Adapter', x: 395, y: 80, w: 115, h: 38, layer: 'infra' }],
    [{ from: 'in', to: 'core' }, { from: 'core', to: 'out1' }, { from: 'core', to: 'out2' }]),
  arch('ddd', 'Domain-Driven Design', 'patterns', 'advanced',
    'Align software structure directly with domain language and bounded contexts.',
    'Eliminates translation bugs between domain experts and engineers.',
    ['Enterprise workflows', 'Financial ledgers', 'Multi-team domains'],
    ['Ubiquitous language', 'Explicit bounded context contracts'],
    ['Requires deep domain collaboration', 'Costly for simple CRUD'],
    ['Map bounded contexts', 'Protect invariants inside Aggregates', 'Communicate across contexts via events'],
    ['clean-arch'], 'Define bounded contexts for Academy, Economy, and Project Sanctuary.',
    'Bounded Contexts',
    [{ id: 'ac', label: 'Academy Context', x: 30, y: 50, w: 135, h: 46, layer: 'domain' }, { id: 'pr', label: 'Projects Context', x: 200, y: 50, w: 135, h: 46, layer: 'domain' }, { id: 'ec', label: 'Economy Context', x: 370, y: 50, w: 135, h: 46, layer: 'domain' }],
    [{ from: 'ac', to: 'pr', label: 'events' }, { from: 'pr', to: 'ec', label: 'verified' }]),
  arch('microservices', 'Microservices', 'distributed', 'advanced',
    'Independently deployable services owning their own data and API contract.',
    'Allows large autonomous teams to scale deployment and fault isolation separately.',
    ['Large multi-team orgs', 'Distinct scaling profiles (e.g. GPU vs web)'],
    ['Independent releases', 'Polyglot flexibility'],
    ['Distributed transactions, latency, tracing, and ops cost'],
    ['Start with a modular monolith first', 'Split only at proven team/scale bottlenecks', 'Add observability & contract tests before splitting'],
    ['modular'], 'Evaluate whether an LMS should split Code Runner into a separate sandbox service.',
    'Service Topology',
    [{ id: 'gw', label: 'API Gateway', x: 20, y: 50, w: 110, h: 46, layer: 'ui' }, { id: 's1', label: 'Academy API', x: 190, y: 18, w: 125, h: 38, layer: 'fn' }, { id: 's2', label: 'Sandbox Runner', x: 190, y: 82, w: 125, h: 38, layer: 'fn' }, { id: 'db', label: 'Owned DBs', x: 385, y: 50, w: 115, h: 46, layer: 'infra' }],
    [{ from: 'gw', to: 's1' }, { from: 'gw', to: 's2' }, { from: 's1', to: 'db' }]),
  arch('event-driven', 'Event-Driven Architecture', 'distributed', 'advanced',
    'Decouple producers and consumers via immutable domain events and queues.',
    'Keeps user-facing requests fast while background work reacts reliably.',
    ['Notifications', 'Analytics pipelines', 'Async grading & webhooks'],
    ['Loose coupling', 'Natural burst buffering'],
    ['Eventual consistency', 'Requires idempotency & dead-letter handling'],
    ['Emit immutable past-tense events', 'Make consumers idempotent', 'Use an outbox table for atomic publish'],
    ['microservices'], 'Design an outbox + worker for LessonCompleted notifications.',
    'Event Flow',
    [{ id: 'p', label: 'Producer', x: 20, y: 50, w: 105, h: 44, layer: 'fn' }, { id: 'q', label: 'Event Log / Queue', x: 185, y: 50, w: 145, h: 44, layer: 'infra' }, { id: 'c1', label: 'Badges', x: 390, y: 18, w: 110, h: 36, layer: 'fn' }, { id: 'c2', label: 'Emails', x: 390, y: 82, w: 110, h: 36, layer: 'fn' }],
    [{ from: 'p', to: 'q' }, { from: 'q', to: 'c1' }, { from: 'q', to: 'c2' }]),
  arch('distributed', 'Distributed Systems', 'distributed', 'advanced',
    'Consensus, replication, latency, partial failure, and CAP/PACELC trade-offs.',
    'Networks drop packets and clocks drift; software must remain honest under partial failure.',
    ['Multi-region apps', 'Replication & caching', 'High-availability databases'],
    ['Fault tolerance', 'Horizontal throughput'],
    ['Hardest class of bugs (split brain, stale reads, race conditions)'],
    ['Assume timeouts are ambiguous', 'Use idempotency keys', 'Measure tail latency (p99), not just averages'],
    ['networking'], 'Compare strong vs eventual consistency for a leaderboard vs wallet ledger.',
    'Replicated Nodes',
    [{ id: 'l', label: 'Leader', x: 200, y: 16, w: 120, h: 38, layer: 'infra' }, { id: 'f1', label: 'Replica A', x: 75, y: 92, w: 120, h: 38, layer: 'infra' }, { id: 'f2', label: 'Replica B', x: 325, y: 92, w: 120, h: 38, layer: 'infra' }],
    [{ from: 'l', to: 'f1', label: 'replicate' }, { from: 'l', to: 'f2', label: 'replicate' }]),
  arch('rest-apis', 'REST APIs', 'data_apis', 'beginner',
    'Resource-oriented HTTP APIs with standard methods, status codes, and pagination.',
    'Universal, cache-friendly contract across browsers, mobile clients, and CLIs.',
    ['Public developer APIs', 'Standard web backends'],
    ['HTTP caching works naturally', 'Simple tooling & debugging'],
    ['Over/under-fetching on deeply nested graphs'],
    ['Use plural resource nouns', 'Return accurate 4xx/5xx status codes', 'Paginate list endpoints'],
    ['networking'], 'Specify REST endpoints for courses, lessons, and submissions.',
    'REST Request Lifecycle',
    [{ id: 'c', label: 'Client', x: 20, y: 50, w: 95, h: 42, layer: 'ui' }, { id: 'r', label: 'Validate + Auth', x: 160, y: 50, w: 130, h: 42, layer: 'fn' }, { id: 'h', label: 'Handler + JSON', x: 340, y: 50, w: 145, h: 42, layer: 'domain' }],
    [{ from: 'c', to: 'r' }, { from: 'r', to: 'h' }]),
  arch('graphql', 'GraphQL', 'data_apis', 'intermediate',
    'Typed schema allowing clients to request exact nested fields in one round-trip.',
    'Reduces waterfall fetches when diverse clients need different slices of one graph.',
    ['Mobile dashboards', 'Federated API gateways'],
    ['Exact field selection', 'Strongly typed introspection'],
    ['N+1 resolver traps', 'Complex HTTP caching & query-depth protection'],
    ['Batch lookups with DataLoader', 'Enforce query depth/cost limits', 'Keep mutations explicit'],
    ['rest-apis'], 'Design a GraphQL schema for LearnerProfile + EnrolledTracks without N+1 queries.',
    'GraphQL Resolver Tree',
    [{ id: 'q', label: 'Query', x: 25, y: 50, w: 95, h: 42, layer: 'ui' }, { id: 'e', label: 'Schema Exec', x: 175, y: 50, w: 120, h: 42, layer: 'fn' }, { id: 'dl', label: 'DataLoader Batch', x: 350, y: 50, w: 145, h: 42, layer: 'infra' }],
    [{ from: 'q', to: 'e' }, { from: 'e', to: 'dl' }]),
  arch('database-arch', 'Database Architecture', 'data_apis', 'intermediate',
    'Normalization, B-tree indexes, ACID transactions, write-ahead logs, and read replicas.',
    'Storage engines dictate correctness and query latency across the entire product.',
    ['Every persistent product', 'High-write financial or progress ledgers'],
    ['ACID guarantees prevent corrupted state'],
    ['Bad indexes silently collapse performance at scale'],
    ['Model foreign keys & unique constraints', 'Inspect EXPLAIN QUERY PLAN', 'Index filter + sort columns'],
    ['sql'], 'Design an indexed schema for Academy progress and mastery records.',
    'Storage Engine Path',
    [{ id: 'sql', label: 'SQL Query', x: 20, y: 50, w: 100, h: 42, layer: 'ui' }, { id: 'opt', label: 'Planner + B-Tree', x: 175, y: 50, w: 140, h: 42, layer: 'fn' }, { id: 'wal', label: 'WAL + Pages', x: 375, y: 50, w: 120, h: 42, layer: 'infra' }],
    [{ from: 'sql', to: 'opt' }, { from: 'opt', to: 'wal' }]),
  arch('system-design', 'System Design', 'distributed', 'advanced',
    'End-to-end capacity estimation, bottlenecks, caching, queues, and graceful degradation.',
    'Aligns requirements, traffic shape, reliability SLOs, and cost into one coherent blueprint.',
    ['Architecture reviews', 'Technical interviews', 'Greenfield platform design'],
    ['Explicit trade-offs prevent expensive rewrites'],
    ['Over-engineering speculative scale wastes months'],
    ['Clarify read/write ratio & SLOs', 'Draw data flow & storage first', 'Identify single points of failure'],
    ['database-arch', 'event-driven'], 'Design a globally distributed interactive learning platform.',
    'High-Level Architecture',
    [{ id: 'cdn', label: 'Edge / CDN', x: 20, y: 50, w: 105, h: 44, layer: 'ui' }, { id: 'api', label: 'App Servers', x: 185, y: 50, w: 115, h: 44, layer: 'fn' }, { id: 'db', label: 'SQL + Cache', x: 365, y: 50, w: 125, h: 44, layer: 'infra' }],
    [{ from: 'cdn', to: 'api' }, { from: 'api', to: 'db' }]),
  arch('security-arch', 'Security Architecture', 'platform', 'intermediate',
    'Threat modeling, least privilege, secrets hygiene, parameterization, and sandboxing.',
    'Security is a structural property, never a bolt-on checklist.',
    ['Auth flows', 'Code execution sandboxes', 'AI proxy routes'],
    ['Prevents data breaches and lateral movement'],
    ['Requires constant vigilance on trust boundaries'],
    ['Keep secrets strictly server-side', 'Validate every input schema', 'Isolate untrusted code outside the main server'],
    ['rest-apis'], 'Threat-model an AI Mentor + untrusted code runner endpoint.',
    'Trust Boundaries',
    [{ id: 'br', label: 'Browser (Untrusted)', x: 18, y: 50, w: 140, h: 44, layer: 'ui' }, { id: 'srv', label: 'Server Auth Guard', x: 198, y: 50, w: 135, h: 44, layer: 'domain' }, { id: 'ext', label: 'Secrets / AI API', x: 374, y: 50, w: 132, h: 44, layer: 'infra' }],
    [{ from: 'br', to: 'srv' }, { from: 'srv', to: 'ext' }]),
  arch('cloud-arch', 'Cloud Architecture', 'platform', 'intermediate',
    'Compute tiers, serverless/edge workers, object storage, observability, and cost guardrails.',
    'Matches workload shape to managed reliability without paying for idle hardware.',
    ['Production SaaS hosting', 'Edge-distributed apps'],
    ['Elastic scaling & managed backups'],
    ['Vendor lock-in and runaway usage bills without budgets'],
    ['Separate stateless compute from stateful DB', 'Configure health checks & alerts', 'Set explicit rate/cost caps'],
    ['system-design'], 'Plan a zero-to-100k-user Cloudflare/Container deployment topology.',
    'Cloud Topology',
    [{ id: 'edge', label: 'Edge SPA', x: 20, y: 50, w: 105, h: 42, layer: 'ui' }, { id: 'w', label: 'Workers / API', x: 185, y: 50, w: 125, h: 42, layer: 'fn' }, { id: 'st', label: 'SQL + R2 Store', x: 370, y: 50, w: 125, h: 42, layer: 'infra' }],
    [{ from: 'edge', to: 'w' }, { from: 'w', to: 'st' }]),
  arch('operating-systems', 'Operating Systems', 'systems', 'advanced',
    'Processes, threads, virtual memory, syscalls, scheduling, and filesystems.',
    'Explains why memory leaks, deadlocks, and context switches behave the way they do.',
    ['Systems programming', 'Performance tuning', 'Kernel study'],
    ['Deep intuition for runtime bottlenecks'],
    ['Complex low-level debugging'],
    ['Contrast processes vs threads', 'Trace page faults & caches', 'Use mutexes/channels with clear lock ordering'],
    ['c'], 'Design a minimal cooperative task scheduler diagram.',
    'OS Layers',
    [{ id: 'u', label: 'User Process', x: 165, y: 12, w: 200, h: 34, layer: 'ui' }, { id: 'k', label: 'Syscalls / Scheduler', x: 165, y: 58, w: 200, h: 34, layer: 'fn' }, { id: 'hw', label: 'CPU / MMU / Disk', x: 165, y: 104, w: 200, h: 34, layer: 'infra' }],
    [{ from: 'u', to: 'k' }, { from: 'k', to: 'hw' }]),
  arch('networking', 'Networking', 'systems', 'intermediate',
    'DNS, TCP/UDP, TLS handshakes, HTTP/1.1–3, CORS, and latency budgets.',
    'Every web app, RPC call, and multiplayer loop lives inside network physics.',
    ['Debugging API latency', 'Realtime apps', 'Security hardening'],
    ['Diagnoses timeouts & CORS swiftly'],
    ['Protocol nuances vary across proxies & CDNs'],
    ['Trace DNS → TCP → TLS → HTTP', 'Set keep-alive & timeouts', 'Inspect headers before guessing'],
    [], 'Trace the exact round-trips of an HTTPS API call.',
    'Protocol Stack',
    [{ id: 'dns', label: 'DNS', x: 20, y: 50, w: 80, h: 42, layer: 'ui' }, { id: 'tcp', label: 'TCP + TLS', x: 145, y: 50, w: 110, h: 42, layer: 'fn' }, { id: 'http', label: 'HTTP / JSON', x: 300, y: 50, w: 120, h: 42, layer: 'domain' }, { id: 'srv', label: 'Origin', x: 455, y: 50, w: 75, h: 42, layer: 'infra' }],
    [{ from: 'dns', to: 'tcp' }, { from: 'tcp', to: 'http' }, { from: 'http', to: 'srv' }]),
  arch('compilers', 'Compiler Design', 'systems', 'advanced',
    'Lexing, parsing, ASTs, semantic type-checking, IR optimization, and codegen.',
    'Demystifies languages, linters, formatters, and query planners.',
    ['DSLs & linters', 'Static analysis', 'Runtime engineering'],
    ['Sharp understanding of syntax & types'],
    ['Formal grammar edge cases'],
    ['Tokenize input into a stream', 'Parse tokens into an AST', 'Evaluate or lower AST to target instructions'],
    ['c', 'functional'], 'Build an arithmetic expression lexer + AST evaluator.',
    'Compiler Pipeline',
    [{ id: 'lex', label: 'Lexer', x: 18, y: 50, w: 92, h: 42, layer: 'fn' }, { id: 'par', label: 'Parser → AST', x: 148, y: 50, w: 120, h: 42, layer: 'domain' }, { id: 'ir', label: 'TypeCheck / IR', x: 306, y: 50, w: 122, h: 42, layer: 'fn' }, { id: 'cg', label: 'Codegen', x: 458, y: 50, w: 82, h: 42, layer: 'infra' }],
    [{ from: 'lex', to: 'par' }, { from: 'par', to: 'ir' }, { from: 'ir', to: 'cg' }]),
  arch('devops', 'DevOps and CI/CD', 'platform', 'intermediate',
    'Automated lint/test/build gates, reproducible deploys, rollbacks, and telemetry.',
    'Ships small safe changes continuously instead of risky manual release nights.',
    ['Every team shipping production software'],
    ['Faster feedback & safer rollbacks'],
    ['Flaky tests slow every engineer down'],
    ['Run typecheck + unit tests on every PR', 'Keep deploys immutable & rollbackable', 'Alert on real user impact'],
    ['cloud-arch'], 'Draft a 4-stage CI pipeline for a TypeScript + Express app.',
    'CI/CD Pipeline',
    [{ id: 'pr', label: 'Commit / PR', x: 16, y: 50, w: 102, h: 42, layer: 'ui' }, { id: 'ci', label: 'Lint + Tests', x: 152, y: 50, w: 112, h: 42, layer: 'fn' }, { id: 'bld', label: 'Build Artifact', x: 298, y: 50, w: 116, h: 42, layer: 'fn' }, { id: 'dep', label: 'Deploy + Health', x: 446, y: 50, w: 106, h: 42, layer: 'infra' }],
    [{ from: 'pr', to: 'ci' }, { from: 'ci', to: 'bld' }, { from: 'bld', to: 'dep' }]),
];

/** 10 Systematic Goal-Based Learning Journey Templates */
export const ACADEMY_GOAL_TEMPLATES: readonly AcademyGoalTemplate[] = [
  { id: 'python-zero', title: 'Learn Python from zero', summary: 'Complete 14-topic progression from fundamentals to APIs, databases, testing, and capstone.', targetTrackIds: ['python'], architectureIds: ['procedural', 'oop'], recommendedWeeks: 8, defaultLevel: 'beginner' },
  { id: 'fullstack-dev', title: 'Become a full-stack developer', summary: 'HTML/CSS, JavaScript, TypeScript, SQL, REST APIs, and modular web architecture.', targetTrackIds: ['html-css', 'javascript', 'typescript', 'sql'], architectureIds: ['modular', 'layered', 'rest-apis', 'database-arch'], recommendedWeeks: 14, defaultLevel: 'beginner' },
  { id: 'c-and-os', title: 'Learn C and operating systems', summary: 'Pointers, manual memory safety, syscalls, virtual memory, and scheduling.', targetTrackIds: ['c'], architectureIds: ['procedural', 'operating-systems', 'compilers'], recommendedWeeks: 10, defaultLevel: 'intermediate' },
  { id: 'software-architecture', title: 'Understand software architecture', summary: 'Clean, Hexagonal, DDD, Microservices, Event-driven, and System Design trade-offs.', targetTrackIds: ['typescript', 'sql'], architectureIds: ['modular', 'clean-arch', 'hexagonal', 'ddd', 'event-driven', 'system-design'], recommendedWeeks: 10, defaultLevel: 'intermediate' },
  { id: 'learn-rust', title: 'Learn Rust', summary: 'Ownership, borrowing, Result error handling, and fearless systems concurrency.', targetTrackIds: ['rust'], architectureIds: ['functional', 'operating-systems'], recommendedWeeks: 8, defaultLevel: 'intermediate' },
  { id: 'interviews', title: 'Prepare for programming interviews', summary: 'Core data structures, complexity reasoning, debugging, and system design blueprints.', targetTrackIds: ['python', 'javascript', 'sql'], architectureIds: ['system-design', 'database-arch', 'networking'], recommendedWeeks: 6, defaultLevel: 'intermediate' },
  { id: 'complete-web-app', title: 'Build a complete web application', summary: 'Ship an authenticated, tested full-stack app with CI/CD and security boundaries.', targetTrackIds: ['typescript', 'html-css', 'sql'], architectureIds: ['mvc-mvvm', 'rest-apis', 'security-arch', 'devops'], recommendedWeeks: 8, defaultLevel: 'intermediate' },
  { id: 'machine-learning', title: 'Understand machine learning', summary: 'Python foundations, data structures, clean testing, and scalable ML service APIs.', targetTrackIds: ['python', 'sql'], architectureIds: ['functional', 'database-arch', 'rest-apis'], recommendedWeeks: 10, defaultLevel: 'beginner' },
  { id: 'cybersecurity', title: 'Learn cybersecurity fundamentals', summary: 'Threat modeling, parameterized queries, auth boundaries, networking, and safe systems.', targetTrackIds: ['python', 'c', 'sql'], architectureIds: ['security-arch', 'networking', 'operating-systems'], recommendedWeeks: 8, defaultLevel: 'intermediate' },
  { id: 'os-and-kernels', title: 'Understand operating systems & kernels', summary: 'Deep C systems, memory hierarchies, syscalls, concurrency, and compiler toolchains.', targetTrackIds: ['c', 'rust'], architectureIds: ['operating-systems', 'compilers', 'distributed'], recommendedWeeks: 12, defaultLevel: 'advanced' },
];

export function getTrackById(id: string): AcademyLanguageTrack | undefined {
  return ACADEMY_LANGUAGE_TRACKS.find((t) => t.id === id);
}

export function getLessonById(id: string): { track: AcademyLanguageTrack; lesson: AcademyLesson } | null {
  for (const track of ACADEMY_LANGUAGE_TRACKS) {
    const lesson = track.lessons.find((l) => l.id === id);
    if (lesson) return { track, lesson };
  }
  return null;
}

export function getGoalById(id: string): AcademyGoalTemplate {
  return ACADEMY_GOAL_TEMPLATES.find((g) => g.id === id) ?? ACADEMY_GOAL_TEMPLATES[0];
}

/**
 * Pure adaptive learning engine:
 * - Respects learner's existing known languages (skips redundant beginner fundamentals when already fluent).
 * - Preserves essential prerequisites.
 * - Flags concepts with repeated mistakes (< 65% mastery after >= 1 attempt) for targeted revision.
 * - Never invents fake progress or mastery scores.
 */
export function buildAdaptiveRecommendations(params: {
  profile: LearnerProfile | null;
  progress: Record<string, LessonProgressRecord>;
  mastery: Record<string, ConceptMasteryRecord>;
}): {
  nextLesson: { track: AcademyLanguageTrack; lesson: AcademyLesson; reason: string } | null;
  revisionConcepts: ConceptMasteryRecord[];
  planLessons: Array<{ trackId: string; trackName: string; lesson: AcademyLesson; status: string; skippedAsKnown: boolean }>;
  overallCompletionPct: number;
} {
  const { profile, progress, mastery } = params;
  const goal = getGoalById(profile?.goalId ?? 'python-zero');
  const targetTracks = new Set<string>([
    ...goal.targetTrackIds,
    ...(profile?.targetLanguages ?? []),
  ]);
  const knownSet = new Set((profile?.knownLanguages ?? []).map((l) => l.toLowerCase()));
  const skipBasics =
    profile?.experienceLevel === 'advanced' ||
    profile?.experienceLevel === 'intermediate' ||
    knownSet.size > 0;

  const planLessons: Array<{
    trackId: string;
    trackName: string;
    lesson: AcademyLesson;
    status: string;
    skippedAsKnown: boolean;
  }> = [];

  for (const trackId of targetTracks) {
    const track = getTrackById(trackId);
    if (!track) continue;
    for (const lesson of track.lessons) {
      const rec = progress[lesson.id];
      const status = rec?.status ?? 'not_started';
      const isBasicDuplicate =
        skipBasics &&
        track.id !== 'python' &&
        lesson.order === 1 &&
        knownSet.has(track.id);
      planLessons.push({
        trackId: track.id,
        trackName: track.name,
        lesson,
        status,
        skippedAsKnown: isBasicDuplicate && status === 'not_started',
      });
    }
  }

  const revisionConcepts = Object.values(mastery)
    .filter((c) => c.attempts > 0 && (c.masteryScore < 65 || c.needsRevision))
    .sort((a, b) => a.masteryScore - b.masteryScore)
    .slice(0, 5);

  const completedCount = planLessons.filter((p) => p.status === 'completed').length;
  const overallCompletionPct =
    planLessons.length > 0 ? Math.round((completedCount / planLessons.length) * 100) : 0;

  // Prefer revision lesson first if a concept clearly struggles, else first uncompleted prerequisite-satisfied lesson
  let nextLesson: { track: AcademyTrackSafe; lesson: AcademyLesson; reason: string } | null = null;
  type AcademyTrackSafe = AcademyLanguageTrack;

  if (revisionConcepts.length > 0) {
    const targetConcept = revisionConcepts[0].concept;
    const match = planLessons.find(
      (p) => p.lesson.concepts.includes(targetConcept) && !p.skippedAsKnown,
    );
    if (match) {
      const t = getTrackById(match.trackId);
      if (t) {
        nextLesson = {
          track: t,
          lesson: match.lesson,
          reason: `Revisit "${targetConcept}" (${revisionConcepts[0].masteryScore}% mastery so far)`,
        };
      }
    }
  }

  if (!nextLesson) {
    for (const item of planLessons) {
      if (item.status === 'completed' || item.skippedAsKnown) continue;
      const prereqsMet = item.lesson.prerequisites.every(
        (pre) => progress[pre]?.status === 'completed',
      );
      if (prereqsMet) {
        const t = getTrackById(item.trackId);
        if (t) {
          nextLesson = {
            track: t,
            lesson: item.lesson,
            reason:
              item.status === 'in_progress'
                ? 'Continue where you left off'
                : 'Next prerequisite-ready lesson in your plan',
          };
          break;
        }
      }
    }
  }

  return { nextLesson, revisionConcepts, planLessons, overallCompletionPct };
}

/**
 * Server-validated study session constants.
 * Prevents clients from submitting arbitrarily inflated timeSpentSeconds or fake video completion.
 */
export const LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS = 90;
export const LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS = 300;
export const LESSON_SESSION_VIDEO_COMPLETION_RATIO = 0.85;

/**
 * Pure server-side elapsed-time delta validator for lesson study sessions.
 * Clamps elapsed time to actual wall-clock time since the last heartbeat, caps each
 * heartbeat at LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS, and resets/returns 0 if inactive.
 */
export function computeValidatedSessionDeltaSeconds(params: {
  lastHeartbeatIso: string;
  nowIso: string;
  active: boolean;
}): { deltaSeconds: number; inactiveExpired: boolean } {
  if (!params.active) {
    return { deltaSeconds: 0, inactiveExpired: false };
  }
  const lastMs = Date.parse(params.lastHeartbeatIso);
  const nowMs = Date.parse(params.nowIso);
  if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs) || nowMs <= lastMs) {
    return { deltaSeconds: 0, inactiveExpired: false };
  }
  const elapsedSeconds = Math.floor((nowMs - lastMs) / 1000);
  if (elapsedSeconds > LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS) {
    return { deltaSeconds: 0, inactiveExpired: true };
  }
  return {
    deltaSeconds: Math.min(elapsedSeconds, LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS),
    inactiveExpired: false,
  };
}

/**
 * Pure MCQ scoring rule:
 * - Wrong answer: passed=false, score=35 (records effort while triggering revision).
 * - Correct answer: passed=true, score=max(70, 100 - hintsUsed * 10).
 * - Out-of-range option index returns null (caller must reject with 400).
 */
export function gradeMcqSubmission(params: {
  selectedIndex: number;
  correctIndex: number;
  optionCount: number;
  hintsUsed: number;
}): { passed: boolean; score: number } | null {
  const { selectedIndex, correctIndex, optionCount, hintsUsed } = params;
  if (
    !Number.isInteger(selectedIndex) ||
    !Number.isInteger(correctIndex) ||
    !Number.isInteger(optionCount) ||
    optionCount < 2 ||
    selectedIndex < 0 ||
    selectedIndex >= optionCount ||
    correctIndex < 0 ||
    correctIndex >= optionCount
  ) {
    return null;
  }
  const safeHints = Math.max(0, Math.min(20, Math.floor(Number.isFinite(hintsUsed) ? hintsUsed : 0)));
  const passed = selectedIndex === correctIndex;
  const score = passed ? Math.max(70, 100 - safeHints * 10) : 35;
  return { passed, score };
}

/**
 * Compute deterministic concept mastery strictly from real assessment evidence.
 *
 * Mathematical formula (for each concept linked to the assessed lesson):
 *   attempts' = prev.attempts + 1
 *   passes'   = prev.passes + (passed ? 1 : 0)
 *   passRate  = (passes' / attempts') * 100
 *   score'    = attempts === 0
 *                 ? clamp(0..100, round(score))
 *                 : clamp(0..100, round(prev.masteryScore * 0.45 + score * 0.35 + passRate * 0.20))
 *   needsRevision = (!passed) || (score' < 65)
 *
 * Verified mastery threshold for Achievement Gallery medallions is score' >= 80.
 */
export function updateConceptMastery(
  existing: Record<string, ConceptMasteryRecord>,
  concepts: string[],
  passed: boolean,
  score: number,
  nowIso: string,
): Record<string, ConceptMasteryRecord> {
  const next: Record<string, ConceptMasteryRecord> = { ...existing };
  const clampedScore = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));
  for (const concept of concepts) {
    const prev = next[concept] ?? {
      concept,
      attempts: 0,
      passes: 0,
      masteryScore: 0,
      lastPracticedAt: nowIso,
      needsRevision: false,
    };
    const attempts = prev.attempts + 1;
    const passes = prev.passes + (passed ? 1 : 0);
    const passRate = (passes / attempts) * 100;
    const rawMastery = Math.round(
      prev.attempts === 0 ? clampedScore : prev.masteryScore * 0.45 + clampedScore * 0.35 + passRate * 0.2,
    );
    const masteryScore = Math.max(0, Math.min(100, rawMastery));
    next[concept] = {
      concept,
      attempts,
      passes,
      masteryScore,
      lastPracticedAt: nowIso,
      needsRevision: !passed || masteryScore < 65,
    };
  }
  return next;
}

// ---------------------------------------------------------------------------
// Shared Academy Completion & Progression Contract
// ---------------------------------------------------------------------------

export const DEFAULT_CHECKPOINT_PASSING_PCT = 75;
export const DEFAULT_CHECKPOINT_MAX_ATTEMPTS = 3;
export const DEFAULT_CHECKPOINT_COOLDOWN_MINUTES = 10;

export function getCheckpointRequiredCorrectCount(
  questionCount: number,
  passingThresholdPct: number,
): number {
  if (questionCount <= 0) return 0;
  const pct = Math.max(1, Math.min(100, passingThresholdPct));
  const rawRequired = Math.ceil((pct / 100) * questionCount);
  // Prevent a single guessable question from ever passing a multi-question checkpoint.
  if (questionCount >= 2) {
    return Math.max(2, Math.min(questionCount, rawRequired));
  }
  return Math.max(1, Math.min(questionCount, rawRequired));
}

export function resolveLessonCompletionCapability(lesson: AcademyLesson): LessonCompletionCapability {
  if (lesson.checkpoint && Array.isArray(lesson.checkpoint.questions) && lesson.checkpoint.questions.length >= 2) {
    return 'checkpoint';
  }
  if (lesson.exercise.kind === 'mcq') {
    return 'legacy_mcq';
  }
  return 'uncompletable_legacy';
}

export function lessonHasServerVerifiableCompletion(lesson: AcademyLesson): boolean {
  return resolveLessonCompletionCapability(lesson) !== 'uncompletable_legacy';
}

export function getUnmetPrerequisites(
  lesson: Pick<AcademyLesson, 'prerequisites'>,
  progress: Record<string, LessonProgressRecord>,
): string[] {
  return lesson.prerequisites.filter((prerequisiteId) => progress[prerequisiteId]?.status !== 'completed');
}

export function isLessonUnlockedByPrerequisites(
  lesson: Pick<AcademyLesson, 'prerequisites'>,
  progress: Record<string, LessonProgressRecord>,
): boolean {
  return getUnmetPrerequisites(lesson, progress).length === 0;
}

export interface CurriculumProgressSummary {
  totalPlanLessons: number;
  completedLessons: number;
  completableLessons: number;
  uncompletableLegacyLessons: number;
  overallCompletionPct: number;
  nextLesson: AcademyLesson | null;
  nextLessonReason: string | null;
}

/**
 * Single authoritative completion, progress-bar, and next-lesson recommendation calculation
 * shared by the Cloudflare Worker, Express preview adapter, AcademyPage, and Achievement Gallery.
 */
export function computeCurriculumProgressSummary(
  tracks: readonly AcademyLanguageTrack[],
  progress: Record<string, LessonProgressRecord>,
): CurriculumProgressSummary {
  const plannedLessons = tracks.flatMap((track) => track.lessons);
  const completedLessons = plannedLessons.filter((lesson) => progress[lesson.id]?.status === 'completed').length;
  const completableLessons = plannedLessons.filter(lessonHasServerVerifiableCompletion).length;
  const uncompletableLegacyLessons = plannedLessons.length - completableLessons;
  const overallCompletionPct = plannedLessons.length
    ? Math.round((completedLessons / plannedLessons.length) * 100)
    : 0;

  let nextLesson: AcademyLesson | null = null;
  let nextLessonReason: string | null = null;

  for (const lesson of plannedLessons) {
    const status = progress[lesson.id]?.status;
    if (status === 'completed') continue;
    if (!isLessonUnlockedByPrerequisites(lesson, progress)) continue;
    if (!lessonHasServerVerifiableCompletion(lesson)) continue;
    nextLesson = lesson;
    nextLessonReason =
      status === 'in_progress'
        ? 'Continue your active lesson and pass its verification checkpoint'
        : 'Next prerequisite-ready lesson in your plan';
    break;
  }

  if (!nextLesson) {
    const fallbackUnlocked = plannedLessons.find(
      (lesson) => progress[lesson.id]?.status !== 'completed' && isLessonUnlockedByPrerequisites(lesson, progress),
    );
    if (fallbackUnlocked) {
      nextLesson = fallbackUnlocked;
      nextLessonReason = 'Legacy lesson without a verification checkpoint — regenerate your plan to unlock verified completion';
    }
  }

  return {
    totalPlanLessons: plannedLessons.length,
    completedLessons,
    completableLessons,
    uncompletableLegacyLessons,
    overallCompletionPct,
    nextLesson,
    nextLessonReason,
  };
}

/**
 * Deterministic multi-question server-side checkpoint grader.
 * Rejects missing, duplicate-length mismatches, or out-of-range answer indices by returning null.
 * Does NOT execute arbitrary learner code.
 */
export function gradeCheckpointSubmission(params: {
  checkpoint: AcademyCompletionCheckpoint;
  answers: Array<{ questionId: string; selectedIndex: number }>;
  hintsUsed: number;
}): AcademyCheckpointGradeResult | null {
  const { checkpoint, answers, hintsUsed } = params;
  if (!checkpoint.questions.length) return null;
  const answerMap = new Map<string, number>();
  for (const item of answers) {
    if (!item || typeof item.questionId !== 'string' || !Number.isInteger(item.selectedIndex)) {
      return null;
    }
    if (answerMap.has(item.questionId)) return null;
    answerMap.set(item.questionId, item.selectedIndex);
  }
  if (answerMap.size !== checkpoint.questions.length) {
    return null;
  }

  let correctCount = 0;
  const questionResults: AcademyCheckpointQuestionResult[] = [];

  for (const q of checkpoint.questions) {
    if (typeof q.answerIndex !== 'number' || !Number.isInteger(q.answerIndex)) {
      return null;
    }
    const selectedIndex = answerMap.get(q.id);
    if (typeof selectedIndex !== 'number' || !Number.isInteger(selectedIndex)) {
      return null;
    }
    if (selectedIndex < 0 || selectedIndex >= q.options.length) {
      return null;
    }
    const correct = selectedIndex === q.answerIndex;
    if (correct) correctCount += 1;
    questionResults.push({
      questionId: q.id,
      selectedIndex,
      correct,
      explanation: q.explanation ?? '',
    });
  }

  const totalQuestions = checkpoint.questions.length;
  const requiredCorrectCount = getCheckpointRequiredCorrectCount(totalQuestions, checkpoint.passingThresholdPct);
  const passed = correctCount >= requiredCorrectCount;
  const rawScorePct = Math.round((correctCount / totalQuestions) * 100);
  const safeHints = Math.max(0, Math.min(20, Math.floor(Number.isFinite(hintsUsed) ? hintsUsed : 0)));
  // Apply a modest hint deduction only on passing attempts so learners are rewarded for independent mastery,
  // while never reducing a passing attempt below the passing threshold floor.
  const score = passed
    ? Math.max(checkpoint.passingThresholdPct, rawScorePct - Math.min(15, safeHints * 5))
    : rawScorePct;

  return {
    passed,
    score: Math.max(0, Math.min(100, score)),
    rawScorePct,
    correctCount,
    totalQuestions,
    requiredCorrectCount,
    passingThresholdPct: checkpoint.passingThresholdPct,
    questionResults,
  };
}

/**
 * Compute controlled retry cooldown state strictly from persisted server-side checkpoint attempts.
 * Expects attempts ordered newest-first (or sorts internally by createdAt descending).
 */
export function evaluateCheckpointRetryState(params: {
  attempts: ReadonlyArray<{ passed: boolean; createdAt: string }>;
  maxAttemptsPerWindow?: number;
  retryCooldownMinutes?: number;
  nowIso: string;
}): AcademyCheckpointRetryState {
  const maxAttemptsPerWindow = Math.max(1, Math.min(10, Math.floor(params.maxAttemptsPerWindow ?? DEFAULT_CHECKPOINT_MAX_ATTEMPTS)));
  const retryCooldownMinutes = Math.max(1, Math.min(120, Math.floor(params.retryCooldownMinutes ?? DEFAULT_CHECKPOINT_COOLDOWN_MINUTES)));
  const cooldownMs = retryCooldownMinutes * 60 * 1000;
  const nowMs = Date.parse(params.nowIso);

  const sorted = [...params.attempts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  // Count consecutive failed attempts since the most recent pass (if any).
  const consecutiveFailures: Array<{ createdAt: string; ms: number }> = [];
  for (const item of sorted) {
    if (item.passed) break;
    const ms = Date.parse(item.createdAt);
    if (Number.isFinite(ms)) consecutiveFailures.push({ createdAt: item.createdAt, ms });
  }

  if (consecutiveFailures.length === 0) {
    return {
      locked: false,
      attemptsUsedInWindow: 0,
      maxAttemptsPerWindow,
      attemptsRemaining: maxAttemptsPerWindow,
      retryCooldownMinutes,
      retryAfterSeconds: 0,
      nextRetryAt: null,
    };
  }

  // Group failures into retry windows separated by at least cooldownMs.
  // Walk newest -> oldest while gaps between consecutive failures stay within cooldownMs.
  const currentBurst: Array<{ createdAt: string; ms: number }> = [consecutiveFailures[0]];
  for (let i = 1; i < consecutiveFailures.length; i++) {
    const newer = currentBurst[currentBurst.length - 1];
    const older = consecutiveFailures[i];
    if (newer.ms - older.ms < cooldownMs) {
      currentBurst.push(older);
    } else {
      break;
    }
  }

  const latestFailureMs = currentBurst[0].ms;
  const elapsedSinceLatest = Number.isFinite(nowMs) ? Math.max(0, nowMs - latestFailureMs) : 0;

  // If the learner already waited out the cooldown after hitting the cap, open a fresh retry window.
  if (elapsedSinceLatest >= cooldownMs) {
    return {
      locked: false,
      attemptsUsedInWindow: 0,
      maxAttemptsPerWindow,
      attemptsRemaining: maxAttemptsPerWindow,
      retryCooldownMinutes,
      retryAfterSeconds: 0,
      nextRetryAt: null,
    };
  }

  const modUsed = currentBurst.length % maxAttemptsPerWindow;
  const hitCap = currentBurst.length >= maxAttemptsPerWindow && modUsed === 0;
  if (hitCap) {
    const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedSinceLatest) / 1000));
    const nextRetryAt = new Date(latestFailureMs + cooldownMs).toISOString();
    return {
      locked: true,
      attemptsUsedInWindow: maxAttemptsPerWindow,
      maxAttemptsPerWindow,
      attemptsRemaining: 0,
      retryCooldownMinutes,
      retryAfterSeconds,
      nextRetryAt,
    };
  }

  const attemptsUsedInWindow = modUsed === 0 ? maxAttemptsPerWindow : modUsed;
  return {
    locked: false,
    attemptsUsedInWindow,
    maxAttemptsPerWindow,
    attemptsRemaining: Math.max(0, maxAttemptsPerWindow - attemptsUsedInWindow),
    retryCooldownMinutes,
    retryAfterSeconds: 0,
    nextRetryAt: null,
  };
}

