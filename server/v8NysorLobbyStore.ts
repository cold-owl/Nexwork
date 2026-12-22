import crypto from 'node:crypto';
import type express from 'express';
import {
  NYSOR_DIFFICULTY_META,
  NYSOR_DISCUSSION_ROOMS,
  NYSOR_LOBBY_INVARIANTS,
  NYSOR_RANK_BY_ID,
  NYSOR_RANK_TIERS,
  NYSOR_REVIEW_TIER_META,
  NYSOR_SPECIALIZATIONS,
  NYSOR_SPECIALIZATION_BY_ID,
  canCreateQuestForDifficulty,
  canDecomposeObjective,
  canPostInRoom,
  canReadRoom,
  canReviewNysorSubmission,
  computeContributorRank,
  type ComputedContributorRank,
  type NysorProgressionEntry,
  type NysorQuestDifficulty,
  type NysorRankId,
  type NysorReviewTier,
  type NysorRoomId,
  type NysorSpecializationId,
  type NysorSubmissionStatus,
} from '../src/lib/nysorLobby.ts';
import { isSafeHttpUrl } from '../src/lib/validation.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';

const VALID_SPECS = new Set<NysorSpecializationId>(NYSOR_SPECIALIZATIONS.map((s) => s.id));
const VALID_DIFFS = new Set<NysorQuestDifficulty>(['beginner', 'intermediate', 'advanced']);
const VALID_RANKS = new Set<NysorRankId>(NYSOR_RANK_TIERS.map((r) => r.id));
const VALID_REVIEW_TIERS = new Set<NysorReviewTier>(['peer_and_mod', 'domain_specialist', 'maintainer']);
const VALID_ROOMS = new Set<NysorRoomId>(NYSOR_DISCUSSION_ROOMS.map((r) => r.id));

interface QuestRecord {
  id: string;
  slug: string;
  parentQuestId: string | null;
  title: string;
  specialization: NysorSpecializationId;
  difficulty: NysorQuestDifficulty;
  targetMinRank: NysorRankId;
  targetMaxRank: NysorRankId;
  reviewTier: NysorReviewTier;
  objective: string;
  context: string;
  expectedOutcome: string;
  acceptanceCriteria: string[];
  dependencies: string[];
  subtasks: string[];
  verificationRequirements: string;
  docUrl: string | null;
  rewardPoints: number;
  status: 'open' | 'closed';
  isSample: boolean;
  createdByUserId: string;
  createdByName: string;
  createdByRank: NysorRankId;
  createdAt: string;
}

interface SubmissionRecord {
  id: string;
  questId: string;
  userId: string;
  username: string;
  displayName: string;
  summary: string;
  evidenceUrl: string;
  status: NysorSubmissionStatus;
  reviewerUserId: string | null;
  reviewerUsername: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  isSample: boolean;
}

interface DiscussionPostRecord {
  id: string;
  roomId: NysorRoomId;
  authorUserId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorRankSnapshot: NysorRankId;
  specialization: NysorSpecializationId | null;
  title: string;
  body: string;
  isSample: boolean;
  createdAt: string;
}

interface LedgerRecord extends NysorProgressionEntry {
  isSample: boolean;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanStringList(value: unknown, maxItems: number, maxItemLen: number): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => cleanText(item, maxItemLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (typeof value === 'string') {
    return value
      .split('\n')
      .map((line) => line.trim().slice(0, maxItemLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  return [];
}

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `quest-${crypto.randomBytes(3).toString('hex')}`;
}

export function registerV8NysorLobbyRoutes(
  app: express.Application,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => ReturnType<PreviewStore['resolveSession']>,
  deps?: { logAudit?: Phase26Handle['logAudit'] },
) {
  const audit = (
    actor: ReturnType<PreviewStore['resolveSession']>,
    action: string,
    targetType: string,
    targetId: string,
  ) => {
    if (!deps?.logAudit || !actor) return;
    deps.logAudit(store.toPublicUser(actor) as PublicUser, null, action, targetType, targetId);
  };

  const resolveOptionalViewer = (req: express.Request) =>
    store.resolveSession(
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined,
    );

  // Maintainer-only appointed overrides (Principal / Steward)
  const appointedRanks = new Map<string, NysorRankId>();
  const verifiedReviewCounts = new Map<string, number>();
  const ledger: LedgerRecord[] = [];
  const submissions: SubmissionRecord[] = [];
  const posts: DiscussionPostRecord[] = [];

  const elena = store.findUserByUsername('elena-vance');
  const marcus = store.findUserByUsername('marcus-chen');
  const priya = store.findUserByUsername('priya-raman');

  // Seed realistic, clearly labeled sample contributor history
  if (elena) {
    appointedRanks.set(elena.id, 'principal');
    verifiedReviewCounts.set(elena.id, 6);
    const seedElena: Array<[string, number, NysorSpecializationId, NysorQuestDifficulty, string]> = [
      ['el-g1', 260, 'graphs', 'advanced', 'Sample accepted quest: IR topological scheduler validation.'],
      ['el-d1', 180, 'dissolvers', 'intermediate', 'Sample accepted quest: Typed Dissolver lossy-cast diagnostics.'],
      ['el-g2', 140, 'graphs', 'intermediate', 'Sample accepted quest: Deterministic dependency error paths.'],
      ['el-qa1', 60, 'docs_qa', 'beginner', 'Sample accepted quest: Contributor architecture glossary.'],
    ];
    for (const [id, delta, spec, diff, reason] of seedElena) {
      ledger.push({
        id: `np-${id}`,
        userId: elena.id,
        delta,
        specialization: spec,
        difficulty: diff,
        questId: 'nq-dep-analysis-parent',
        submissionId: `ns-${id}`,
        reason,
        idempotencyKey: `nysor-quest:sample-${id}`,
        createdAt: '2026-10-12T10:00:00.000Z',
        isSample: true,
      });
    }
  }

  if (marcus) {
    verifiedReviewCounts.set(marcus.id, 2);
    const seedMarcus: Array<[string, number, NysorSpecializationId, NysorQuestDifficulty, string]> = [
      ['ma-p1', 260, 'parallel', 'advanced', 'Sample accepted quest: Taskflow fan-out contention analysis.'],
      ['ma-r1', 130, 'runtime', 'intermediate', 'Sample accepted quest: Allocation profiling baseline.'],
      ['ma-r2', 100, 'runtime', 'intermediate', 'Sample accepted quest: Memory budget constraint report.'],
      ['ma-g1', 45, 'graphs', 'beginner', 'Sample accepted quest: Minimal graph test fixture.'],
    ];
    for (const [id, delta, spec, diff, reason] of seedMarcus) {
      ledger.push({
        id: `np-${id}`,
        userId: marcus.id,
        delta,
        specialization: spec,
        difficulty: diff,
        questId: 'nq-parallel-fanout',
        submissionId: `ns-${id}`,
        reason,
        idempotencyKey: `nysor-quest:sample-${id}`,
        createdAt: '2026-10-20T14:00:00.000Z',
        isSample: true,
      });
    }
  }

  if (priya) {
    verifiedReviewCounts.set(priya.id, 0);
    const seedPriya: Array<[string, number, NysorSpecializationId, NysorQuestDifficulty, string]> = [
      ['pr-qa1', 55, 'docs_qa', 'beginner', 'Sample accepted quest: First-workflow contributor guide.'],
      ['pr-qa2', 45, 'docs_qa', 'beginner', 'Sample accepted quest: Reproduced block schema parse bug.'],
      ['pr-g1', 90, 'graphs', 'intermediate', 'Sample accepted quest: Self-loop validation check.'],
      ['pr-pk1', 60, 'packaging', 'beginner', 'Sample accepted quest: Local manifest example docs.'],
      ['pr-d1', 40, 'dissolvers', 'beginner', 'Sample accepted quest: Port contract example table.'],
    ];
    for (const [id, delta, spec, diff, reason] of seedPriya) {
      ledger.push({
        id: `np-${id}`,
        userId: priya.id,
        delta,
        specialization: spec,
        difficulty: diff,
        questId: 'nq-dep-child-docs',
        submissionId: `ns-${id}`,
        reason,
        idempotencyKey: `nysor-quest:sample-${id}`,
        createdAt: '2026-11-01T11:30:00.000Z',
        isSample: true,
      });
    }
  }

  const quests: QuestRecord[] = [
    {
      id: 'nq-dep-analysis-parent',
      slug: 'harden-dependency-cycle-analysis',
      parentQuestId: null,
      title: 'Harden Nysor dependency-cycle analysis before IR compilation',
      specialization: 'graphs',
      difficulty: 'advanced',
      targetMinRank: 'engineer',
      targetMaxRank: 'principal',
      reviewTier: 'maintainer',
      objective:
        'Eliminate ambiguous error output when complex multi-node cycles exist in Nysor external block graphs.',
      context:
        'Parent architectural objective decomposed into smaller quests so Recruits, Initiates, and Engineers can contribute meaningful pieces without needing full IR compiler familiarity up front.',
      expectedOutcome:
        'Predictable, deterministic cycle diagnostics backed by minimal fixtures, clear contributor docs, and verified unit tests.',
      acceptanceCriteria: [
        'All child quest fixtures pass consistently across debug and release builds',
        'Cycle reporting emits deterministic node ordering regardless of map iteration order',
        'Zero regressions on valid diamond DAG compilation',
      ],
      dependencies: ['Existing dependency validator in cold-owl/project-nysor'],
      subtasks: [
        'Child quest: Run existing graph fixtures & document current failure output (Recruit)',
        'Child quest: Author minimal 2-node and 3-node cycle fixture specs (Initiate)',
        'Child quest: Implement deterministic cycle path formatter (Engineer)',
      ],
      verificationRequirements:
        'Independent Steward or maintainer review with linked test output and reproducible repo branch/PR.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 220,
      status: 'open',
      isSample: true,
      createdByUserId: elena?.id ?? 'sample-architect',
      createdByName: elena?.displayName ?? 'Elena Vance',
      createdByRank: 'principal',
      createdAt: '2026-10-22T09:00:00.000Z',
    },
    {
      id: 'nq-dep-child-docs',
      slug: 'run-cycle-fixtures-record-output',
      parentQuestId: 'nq-dep-analysis-parent',
      title: 'Run graph validation fixtures and document current failure output',
      specialization: 'docs_qa',
      difficulty: 'beginner',
      targetMinRank: 'recruit',
      targetMaxRank: 'initiate',
      reviewTier: 'peer_and_mod',
      objective:
        'Help contributors see exactly how Nysor currently reports invalid graph dependencies by running starter fixtures and logging clean reproduction steps.',
      context:
        'First step under "Harden Nysor dependency-cycle analysis". No C++ compiler internals needed — ideal for a Recruit’s first accepted quest.',
      expectedOutcome:
        'A concise markdown report showing exact command, OS/compiler version, input graph, and observed output.',
      acceptanceCriteria: [
        'Includes exact environment details (OS, compiler, commit hash)',
        'Captures at least 2 valid DAG runs and 1 cyclic graph failure',
        'Notes any confusing error phrasing for maintainers',
      ],
      dependencies: [],
      subtasks: [
        'Clone cold-owl/project-nysor locally',
        'Run the dependency test case and capture console output',
        'Summarize findings cleanly with zero unverified claims',
      ],
      verificationRequirements: 'Independent peer specialist or moderator reviews the linked report or gist.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 35,
      status: 'open',
      isSample: true,
      createdByUserId: elena?.id ?? 'sample-architect',
      createdByName: elena?.displayName ?? 'Elena Vance',
      createdByRank: 'principal',
      createdAt: '2026-10-22T09:20:00.000Z',
    },
    {
      id: 'nq-dep-child-fixtures',
      slug: 'author-minimal-cycle-fixture-specs',
      parentQuestId: 'nq-dep-analysis-parent',
      title: 'Author minimal 2-node, 3-node, and disconnected cycle fixture specs',
      specialization: 'graphs',
      difficulty: 'beginner',
      targetMinRank: 'initiate',
      targetMaxRank: 'engineer',
      reviewTier: 'domain_specialist',
      objective:
        'Create small, readable graph fixture files proving edge cases around direct and indirect dependency cycles.',
      context:
        'Delegated child quest feeding directly into deterministic cycle path formatting. Builds foundational Graphs & IR skill.',
      expectedOutcome:
        '4 clean fixture definitions with short expected-diagnostic comments.',
      acceptanceCriteria: [
        'Covers self-loop, 2-node cycle, 3-node indirect cycle, and disconnected valid graph',
        'Each fixture stays under 30 lines for easy human review',
      ],
      dependencies: ['run-cycle-fixtures-record-output'],
      subtasks: [
        'Draft each fixture using existing external block naming conventions',
        'Document expected valid/invalid classification for each',
      ],
      verificationRequirements: 'Requires independent Graphs & IR Specialist (Lv. 2+) or moderator review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 50,
      status: 'open',
      isSample: true,
      createdByUserId: elena?.id ?? 'sample-architect',
      createdByName: elena?.displayName ?? 'Elena Vance',
      createdByRank: 'principal',
      createdAt: '2026-10-22T09:35:00.000Z',
    },
    {
      id: 'nq-dep-child-format',
      slug: 'deterministic-cycle-path-formatter',
      parentQuestId: 'nq-dep-analysis-parent',
      title: 'Implement deterministic cycle path formatting in graph validation',
      specialization: 'graphs',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'specialist',
      reviewTier: 'domain_specialist',
      objective:
        'Canonicalize detected cycle paths starting from the lexicographically smallest node ID so error messages never flake across runs.',
      context:
        'Core implementation slice of the parent dependency-analysis objective.',
      expectedOutcome:
        'Stable cycle string output across repeated runs and platforms, backed by unit tests.',
      acceptanceCriteria: [
        'Same graph always produces byte-identical diagnostic path',
        'Passes all new fixtures from author-minimal-cycle-fixture-specs',
        'Keeps validation complexity linear in vertices + edges',
      ],
      dependencies: ['author-minimal-cycle-fixture-specs'],
      subtasks: [
        'Rotate detected cycle vector to smallest node ID',
        'Add regression test shuffling edge insertion order',
      ],
      verificationRequirements: 'Requires independent Graphs & IR Specialist (Lv. 2+) or Steward/mod review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 110,
      status: 'open',
      isSample: true,
      createdByUserId: elena?.id ?? 'sample-architect',
      createdByName: elena?.displayName ?? 'Elena Vance',
      createdByRank: 'principal',
      createdAt: '2026-10-22T09:50:00.000Z',
    },
    {
      id: 'nq-dissolver-bridge',
      slug: 'dissolver-lossy-cast-contract',
      parentQuestId: null,
      title: 'Design explicit lossy-cast warnings for Dissolver conversion blocks',
      specialization: 'dissolvers',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'specialist',
      reviewTier: 'domain_specialist',
      objective:
        'Ensure heterogeneous port conversions never silently truncate precision without declaring an explicit warning contract.',
      context:
        'Dissolvers bridge incompatible block ports. Silent narrowing bugs are costly to trace once compiled into larger pipelines.',
      expectedOutcome:
        'Typed warning metadata plus one worked conversion example (float64 → int32).',
      acceptanceCriteria: [
        'Lists exact failure states (NaN, overflow, precision loss)',
        'Documents whether conversion blocks opt into strict-reject or warn mode',
      ],
      dependencies: [],
      subtasks: [
        'Draft warning enum / schema fields',
        'Add worked float64 → int32 table',
      ],
      verificationRequirements: 'Independent Dissolvers Specialist (Lv. 2+) or moderator review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 115,
      status: 'open',
      isSample: true,
      createdByUserId: elena?.id ?? 'sample-architect',
      createdByName: elena?.displayName ?? 'Elena Vance',
      createdByRank: 'principal',
      createdAt: '2026-10-25T15:00:00.000Z',
    },
    {
      id: 'nq-parallel-fanout',
      slug: 'taskflow-fanout-contention-study',
      parentQuestId: null,
      title: 'Profile Taskflow scheduling overhead on small fan-out graphs',
      specialization: 'parallel',
      difficulty: 'advanced',
      targetMinRank: 'specialist',
      targetMaxRank: 'principal',
      reviewTier: 'domain_specialist',
      objective:
        'Identify the graph-width threshold where parallel Taskflow execution actually beats single-threaded execution.',
      context:
        'Hardware-aware adaptation must stay grounded in real measurements rather than guessing that parallelism is always faster.',
      expectedOutcome:
        'Repeatable benchmark script and honest findings table across at least 3 graph sizes and CPU counts.',
      acceptanceCriteria: [
        'Records OS, CPU cores, RAM, compiler flags, and warm/cold variance',
        'Explicitly highlights cases where serial beats parallel',
      ],
      dependencies: [],
      subtasks: [
        'Write deterministic fan-out/fan-in benchmark driver',
        'Capture median and p95 latency across 5 runs per width',
      ],
      verificationRequirements: 'Independent Parallelism Specialist (Lv. 2+) or Steward review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 210,
      status: 'open',
      isSample: true,
      createdByUserId: marcus?.id ?? 'sample-specialist',
      createdByName: marcus?.displayName ?? 'Marcus Chen',
      createdByRank: 'specialist',
      createdAt: '2026-10-29T12:00:00.000Z',
    },
    {
      id: 'nq-packaging-manifest',
      slug: 'package-manifest-error-messages',
      parentQuestId: null,
      title: 'Write clear examples for valid and invalid local block package manifests',
      specialization: 'packaging',
      difficulty: 'beginner',
      targetMinRank: 'recruit',
      targetMaxRank: 'initiate',
      reviewTier: 'peer_and_mod',
      objective:
        'Help new module authors pass local package identity validation on the first try.',
      context:
        'Packaging errors are one of the most common early friction points. Concrete examples save everyone time.',
      expectedOutcome:
        'One valid manifest example and three annotated invalid examples showing what broke and how to fix it.',
      acceptanceCriteria: [
        'Covers missing ID, invalid version format, and undeclared port type',
        'Written in calm, beginner-friendly language',
      ],
      dependencies: [],
      subtasks: [
        'Draft valid minimal manifest example',
        'Annotate 3 common failure cases with one-line fixes',
      ],
      verificationRequirements: 'Independent peer specialist or moderator review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 40,
      status: 'open',
      isSample: true,
      createdByUserId: priya?.id ?? 'sample-engineer',
      createdByName: priya?.displayName ?? 'Priya Raman',
      createdByRank: 'engineer',
      createdAt: '2026-11-02T10:30:00.000Z',
    },
    {
      id: 'nq-runtime-memory',
      slug: 'runtime-buffer-reuse-proposal',
      parentQuestId: null,
      title: 'Evaluate scratch-buffer reuse under strict RAM budgets',
      specialization: 'runtime',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'architect',
      reviewTier: 'domain_specialist',
      objective:
        'Quantify peak-memory savings from pooling temporary buffers between non-overlapping graph stages.',
      context:
        'Supports Nysor running predictably on modest contributor laptops without assuming workstation-grade memory.',
      expectedOutcome:
        'Short design note with allocation counts before/after and trade-off analysis for thread safety.',
      acceptanceCriteria: [
        'Documents allocator contention trade-offs for parallel stages',
        'Lists explicit conditions where pooling should stay disabled',
      ],
      dependencies: [],
      subtasks: [
        'Measure baseline temporary allocations on 1 sample graph',
        'Outline safe lifetime boundaries for buffer recycling',
      ],
      verificationRequirements: 'Independent Runtime & Perf Specialist (Lv. 2+) or Steward review.',
      docUrl: NYSOR_LOBBY_INVARIANTS.externalRepoUrl,
      rewardPoints: 125,
      status: 'open',
      isSample: true,
      createdByUserId: marcus?.id ?? 'sample-specialist',
      createdByName: marcus?.displayName ?? 'Marcus Chen',
      createdByRank: 'specialist',
      createdAt: '2026-11-04T13:15:00.000Z',
    },
  ];

  // Seed transparent rank-based discussions so beginners can immediately read and learn
  posts.push(
    {
      id: 'np-post-welcome',
      roomId: 'welcome-hearth',
      authorUserId: priya?.id ?? 'sample-engineer',
      authorUsername: priya?.username ?? 'priya-raman',
      authorDisplayName: priya?.displayName ?? 'Priya Raman',
      authorRankSnapshot: 'engineer',
      specialization: 'docs_qa',
      title: 'New to Nysor? Start with the fixture-run quest — no compiler internals required',
      body:
        'If you are arriving as a Recruit, pick "Run graph validation fixtures and document current failure output". It plugs directly into our larger dependency-cycle objective, and maintainers genuinely read your notes when writing diagnostics. Ask any setup question here without hesitation.',
      isSample: true,
      createdAt: '2026-11-03T10:00:00.000Z',
    },
    {
      id: 'np-post-floor',
      roomId: 'field-engineering',
      authorUserId: marcus?.id ?? 'sample-specialist',
      authorUsername: marcus?.username ?? 'marcus-chen',
      authorDisplayName: marcus?.displayName ?? 'Marcus Chen',
      authorRankSnapshot: 'specialist',
      specialization: 'parallel',
      title: 'When does serial execution beat Taskflow on small graphs?',
      body:
        'Preliminary runs show scheduler overhead dominating below ~24 lightweight nodes on a 4-core laptop. Before optimizing anything prematurely, we want repeatable p95 data across varied CPU counts — link your hardware notes on the profiling quest if you can test.',
      isSample: true,
      createdAt: '2026-11-05T15:30:00.000Z',
    },
    {
      id: 'np-post-craft',
      roomId: 'subsystem-craft',
      authorUserId: elena?.id ?? 'sample-architect',
      authorUsername: elena?.username ?? 'elena-vance',
      authorDisplayName: elena?.displayName ?? 'Elena Vance',
      authorRankSnapshot: 'principal',
      specialization: 'dissolvers',
      title: 'Should Dissolvers default to strict-reject or explicit warnings on narrowing casts?',
      body:
        'Currently weighing developer ergonomics against silent numeric truncation. Strict-reject catches bugs immediately in CI, while warn-mode helps exploratory graph prototyping. Disagree freely — rank does not settle this trade-off; concrete failure scenarios do.',
      isSample: true,
      createdAt: '2026-11-06T09:15:00.000Z',
    },
    {
      id: 'np-post-arch',
      roomId: 'architecture-council',
      authorUserId: elena?.id ?? 'sample-architect',
      authorUsername: elena?.username ?? 'elena-vance',
      authorDisplayName: elena?.displayName ?? 'Elena Vance',
      authorRankSnapshot: 'principal',
      specialization: 'graphs',
      title: 'RFC Draft: Decomposing dependency-cycle analysis across all contributor ranks',
      body:
        'We intentionally split this objective into a Recruit documentation quest, an Initiate fixture quest, and an Engineer canonical-formatting quest. Keeping non-sensitive architecture notes readable here lets newcomers see how small pieces connect into reliable IR compilation.',
      isSample: true,
      createdAt: '2026-11-07T18:00:00.000Z',
    },
    {
      id: 'np-post-steward',
      roomId: 'steward-notes',
      authorUserId: elena?.id ?? 'sample-architect',
      authorUsername: elena?.username ?? 'elena-vance',
      authorDisplayName: elena?.displayName ?? 'Elena Vance',
      authorRankSnapshot: 'principal',
      specialization: null,
      title: 'Q4 nomination checklist for Principal review',
      body:
        'Sensitive governance thread kept outside public rooms: nominations require demonstrated cross-subsystem mentorship, consistent independent review quality, and zero self-approval shortcuts — never point totals alone.',
      isSample: true,
      createdAt: '2026-11-08T11:00:00.000Z',
    },
  );

  function getUserRank(userId: string): ComputedContributorRank {
    const entries = ledger.filter((e) => e.userId === userId);
    return computeContributorRank({
      entries,
      verifiedReviewsCount: verifiedReviewCounts.get(userId) ?? 0,
      appointedRank: appointedRanks.get(userId) ?? null,
    });
  }

  function getSpecLevel(rank: ComputedContributorRank, spec: NysorSpecializationId): number {
    return rank.specializations.find((s) => s.id === spec)?.level ?? 0;
  }

  function awardProgressionOnce(entry: Omit<LedgerRecord, 'id' | 'createdAt' | 'isSample'>): boolean {
    if (ledger.some((e) => e.idempotencyKey === entry.idempotencyKey)) return false;
    ledger.push({
      id: `np-${crypto.randomUUID()}`,
      ...entry,
      createdAt: new Date().toISOString(),
      isSample: false,
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Public metadata & invariants
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/meta', (_req, res) => {
    res.json({
      ranks: NYSOR_RANK_TIERS,
      specializations: NYSOR_SPECIALIZATIONS,
      difficulties: NYSOR_DIFFICULTY_META,
      reviewTiers: NYSOR_REVIEW_TIER_META,
      rooms: NYSOR_DISCUSSION_ROOMS,
      invariants: NYSOR_LOBBY_INVARIANTS,
      note:
        'Nysor remains an independent engineering project. Progression ranks organize mentorship and quest responsibility — they never purchase authority, guarantee an opinion is correct, or convert into Credits or automatic Professional Reputation.',
    });
  });

  // -------------------------------------------------------------------------
  // Quests catalog, hierarchy, and detail
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/quests', (req, res) => {
    const viewer = resolveOptionalViewer(req);
    const diffParam = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim().toLowerCase() : '';
    const specParam = typeof req.query.specialization === 'string' ? req.query.specialization.trim().toLowerCase() : '';
    const rankParam = typeof req.query.targetRank === 'string' ? req.query.targetRank.trim().toLowerCase() : '';
    const qParam = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const filtered = quests.filter((q) => {
      if (diffParam && diffParam !== 'all' && VALID_DIFFS.has(diffParam as NysorQuestDifficulty) && q.difficulty !== diffParam) {
        return false;
      }
      if (specParam && specParam !== 'all' && VALID_SPECS.has(specParam as NysorSpecializationId) && q.specialization !== specParam) {
        return false;
      }
      if (rankParam && rankParam !== 'all' && VALID_RANKS.has(rankParam as NysorRankId)) {
        const ord = NYSOR_RANK_BY_ID[rankParam as NysorRankId].order;
        if (ord < NYSOR_RANK_BY_ID[q.targetMinRank].order || ord > NYSOR_RANK_BY_ID[q.targetMaxRank].order) {
          return false;
        }
      }
      if (qParam) {
        const hay = `${q.title} ${q.objective} ${q.context} ${q.specialization} ${q.difficulty}`.toLowerCase();
        if (!hay.includes(qParam)) return false;
      }
      return true;
    });

    const items = filtered.map((q) => {
      const childrenCount = quests.filter((c) => c.parentQuestId === q.id).length;
      const parent = q.parentQuestId ? quests.find((p) => p.id === q.parentQuestId) : null;
      const viewerSub = viewer
        ? submissions
            .filter((s) => s.questId === q.id && s.userId === viewer.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
        : null;
      return {
        ...q,
        parentSlug: parent?.slug ?? null,
        parentTitle: parent?.title ?? null,
        childrenCount,
        viewerSubmissionStatus: viewerSub?.status ?? null,
        submissionCount: submissions.filter((s) => s.questId === q.id && !s.isSample).length,
      };
    });

    res.json({ quests: items });
  });

  app.get('/api/nysor/lobby/quests/:slug', (req, res) => {
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    const viewer = resolveOptionalViewer(req);
    const viewerRank = viewer ? getUserRank(viewer.id) : null;
    const isMod = Boolean(viewer && (viewer.platformRole === 'admin' || viewer.platformRole === 'moderator'));
    const viewerCanReviewAny = Boolean(
      viewer &&
        viewerRank &&
        (isMod ||
          viewerRank.rank.id === 'steward' ||
          (quest.reviewTier !== 'maintainer' &&
            NYSOR_RANK_BY_ID[viewerRank.rank.id].order >= NYSOR_RANK_BY_ID.specialist.order &&
            getSpecLevel(viewerRank, quest.specialization) >= 2)),
    );

    const parent = quest.parentQuestId ? quests.find((p) => p.id === quest.parentQuestId) ?? null : null;
    const children = quests.filter((c) => c.parentQuestId === quest.id);
    const visibleSubmissions = submissions
      .filter((s) => s.questId === quest.id)
      .filter((s) => viewerCanReviewAny || (viewer && s.userId === viewer.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => ({
        ...s,
        viewerCanReview:
          viewer && viewerRank
            ? canReviewNysorSubmission({
                reviewerUserId: viewer.id,
                submitterUserId: s.userId,
                questCreatorUserId: quest.createdByUserId,
                reviewerRank: viewerRank.rank.id,
                reviewerSpecLevel: getSpecLevel(viewerRank, quest.specialization),
                reviewerPlatformRole: viewer.platformRole,
                reviewTier: quest.reviewTier,
                currentStatus: s.status,
              })
            : { ok: false, reason: 'Sign in to review.' },
      }));

    res.json({
      quest,
      parent: parent ? { id: parent.id, slug: parent.slug, title: parent.title } : null,
      children,
      submissions: visibleSubmissions,
      viewerCanDecompose: Boolean(
        viewer && viewerRank && canDecomposeObjective(viewerRank.rank.id, viewer.platformRole),
      ),
    });
  });

  // -------------------------------------------------------------------------
  // Rank-gated quest creation & hierarchical decomposition
  // -------------------------------------------------------------------------
  app.post('/api/nysor/lobby/quests', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const rank = getUserRank(user.id);

    const title = cleanText(req.body?.title, 120);
    const specialization = cleanText(req.body?.specialization, 32) as NysorSpecializationId;
    const difficulty = cleanText(req.body?.difficulty, 24) as NysorQuestDifficulty;
    const targetMinRank = (cleanText(req.body?.targetMinRank, 24) || 'recruit') as NysorRankId;
    const targetMaxRank = (cleanText(req.body?.targetMaxRank, 24) || 'engineer') as NysorRankId;
    const reviewTier = (cleanText(req.body?.reviewTier, 32) || 'domain_specialist') as NysorReviewTier;
    const parentQuestId = cleanText(req.body?.parentQuestId, 120) || null;
    const objective = cleanText(req.body?.objective, 500);
    const context = cleanText(req.body?.context, 800);
    const expectedOutcome = cleanText(req.body?.expectedOutcome, 400);
    const verificationRequirements = cleanText(req.body?.verificationRequirements, 400);
    const docUrl = cleanText(req.body?.docUrl, 500) || null;
    const acceptanceCriteria = cleanStringList(req.body?.acceptanceCriteria, 8, 200);
    const dependencies = cleanStringList(req.body?.dependencies, 6, 160);
    const subtasks = cleanStringList(req.body?.subtasks, 8, 180);

    if (title.length < 8) {
      res.status(400).json({ error: 'Quest title must be at least 8 characters.' });
      return;
    }
    if (!VALID_SPECS.has(specialization)) {
      res.status(400).json({ error: 'Choose a valid Nysor specialization track.' });
      return;
    }
    if (!VALID_DIFFS.has(difficulty)) {
      res.status(400).json({ error: 'Difficulty must be beginner, intermediate, or advanced.' });
      return;
    }
    if (!VALID_RANKS.has(targetMinRank) || !VALID_RANKS.has(targetMaxRank)) {
      res.status(400).json({ error: 'Choose valid minimum and maximum target ranks.' });
      return;
    }
    if (NYSOR_RANK_BY_ID[targetMinRank].order > NYSOR_RANK_BY_ID[targetMaxRank].order) {
      res.status(400).json({ error: 'Minimum target rank cannot exceed maximum target rank.' });
      return;
    }
    if (!VALID_REVIEW_TIERS.has(reviewTier)) {
      res.status(400).json({ error: 'Invalid review tier.' });
      return;
    }
    if (objective.length < 15 || expectedOutcome.length < 10) {
      res.status(400).json({ error: 'Provide a clear engineering objective and expected outcome.' });
      return;
    }
    if (acceptanceCriteria.length < 1) {
      res.status(400).json({ error: 'Add at least one acceptance criterion.' });
      return;
    }
    if (docUrl && !isSafeHttpUrl(docUrl)) {
      res.status(400).json({ error: 'Documentation URL must start with http:// or https://.' });
      return;
    }

    // Enforce rank-gated quest authoring
    const authCheck = canCreateQuestForDifficulty(rank.rank.id, difficulty, user.platformRole);
    if (!authCheck.ok) {
      res.status(403).json({ error: authCheck.reason });
      return;
    }

    if (parentQuestId) {
      if (!canDecomposeObjective(rank.rank.id, user.platformRole)) {
        res.status(403).json({
          error: 'Decomposing complex objectives into child quests unlocks at Specialist rank.',
        });
        return;
      }
      if (!quests.some((q) => q.id === parentQuestId)) {
        res.status(404).json({ error: 'Parent objective quest not found.' });
        return;
      }
    }

    const bounds = NYSOR_DIFFICULTY_META[difficulty];
    const rawReward = Number(req.body?.rewardPoints);
    const rewardPoints = Number.isInteger(rawReward)
      ? Math.min(bounds.maxReward, Math.max(bounds.minReward, rawReward))
      : bounds.minReward;

    const baseSlug = slugifyTitle(title);
    const slug = quests.some((q) => q.slug === baseSlug)
      ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`
      : baseSlug;

    const quest: QuestRecord = {
      id: `nq-${crypto.randomUUID()}`,
      slug,
      parentQuestId,
      title,
      specialization,
      difficulty,
      targetMinRank,
      targetMaxRank,
      reviewTier,
      objective,
      context: context || 'Delegated engineering quest inside the Nysor Ranked Contributor Lobby.',
      expectedOutcome,
      acceptanceCriteria,
      dependencies,
      subtasks,
      verificationRequirements:
        verificationRequirements || NYSOR_REVIEW_TIER_META[reviewTier].description,
      docUrl,
      rewardPoints,
      status: 'open',
      isSample: false,
      createdByUserId: user.id,
      createdByName: user.displayName,
      createdByRank: rank.rank.id,
      createdAt: new Date().toISOString(),
    };
    quests.push(quest);
    audit(user, 'nysor.quest.created', 'nysor_quest', quest.id);
    res.status(201).json({ quest });
  });

  // -------------------------------------------------------------------------
  // Submissions & domain-scoped independent review
  // -------------------------------------------------------------------------
  app.post('/api/nysor/lobby/quests/:slug/submissions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    const summary = cleanText(req.body?.summary, 1200);
    const evidenceUrl = cleanText(req.body?.evidenceUrl, 500);
    if (summary.length < 15) {
      res.status(400).json({ error: 'Summarize your solution and verification steps (at least 15 characters).' });
      return;
    }
    if (!evidenceUrl || !isSafeHttpUrl(evidenceUrl)) {
      res.status(400).json({ error: 'Provide a valid http:// or https:// evidence URL.' });
      return;
    }

    const submission: SubmissionRecord = {
      id: `ns-${crypto.randomUUID()}`,
      questId: quest.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      summary,
      evidenceUrl,
      status: 'submitted',
      reviewerUserId: null,
      reviewerUsername: null,
      reviewNote: '',
      reviewedAt: null,
      createdAt: new Date().toISOString(),
      isSample: false,
    };
    submissions.push(submission);
    audit(user, 'nysor.submission.created', 'nysor_quest_submission', submission.id);
    res.status(201).json({
      submission,
      note: 'Submission recorded for independent verification. Progression points are awarded only after acceptance.',
    });
  });

  app.post('/api/nysor/lobby/submissions/:id/review', (req, res) => {
    const reviewer = requireAuth(req, res);
    if (!reviewer) return;

    const submission = submissions.find((s) => s.id === req.params.id);
    if (!submission) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    const quest = quests.find((q) => q.id === submission.questId);
    if (!quest) {
      res.status(404).json({ error: 'Associated quest not found.' });
      return;
    }

    const reviewerRank = getUserRank(reviewer.id);
    const check = canReviewNysorSubmission({
      reviewerUserId: reviewer.id,
      submitterUserId: submission.userId,
      questCreatorUserId: quest.createdByUserId,
      reviewerRank: reviewerRank.rank.id,
      reviewerSpecLevel: getSpecLevel(reviewerRank, quest.specialization),
      reviewerPlatformRole: reviewer.platformRole,
      reviewTier: quest.reviewTier,
      currentStatus: submission.status,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const decision = cleanText(req.body?.decision, 32) as NysorSubmissionStatus;
    const reviewNote = cleanText(req.body?.reviewNote, 600);
    if (decision !== 'accepted' && decision !== 'changes_requested' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be accepted, changes_requested, or rejected.' });
      return;
    }

    submission.status = decision;
    submission.reviewerUserId = reviewer.id;
    submission.reviewerUsername = reviewer.username;
    submission.reviewNote = reviewNote;
    submission.reviewedAt = new Date().toISOString();

    let pointsAwarded = 0;
    if (decision === 'accepted') {
      const awarded = awardProgressionOnce({
        userId: submission.userId,
        delta: quest.rewardPoints,
        specialization: quest.specialization,
        difficulty: quest.difficulty,
        questId: quest.id,
        submissionId: submission.id,
        reason: `Accepted Nysor quest: ${quest.title}`,
        idempotencyKey: `nysor-quest:${submission.id}`,
      });
      if (awarded) {
        pointsAwarded = quest.rewardPoints;
        verifiedReviewCounts.set(reviewer.id, (verifiedReviewCounts.get(reviewer.id) ?? 0) + 1);
      }
    }

    audit(reviewer, `nysor.submission.${decision}`, 'nysor_quest_submission', submission.id);
    res.json({ submission, pointsAwarded, submitterNewRank: getUserRank(submission.userId).rank.id });
  });

  // -------------------------------------------------------------------------
  // Personal progression, earned permissions & calm contributor roster
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const computed = getUserRank(user.id);
    const myLedger = ledger
      .filter((e) => e.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const mySubs = submissions
      .filter((s) => s.userId === user.id)
      .map((s) => ({
        ...s,
        questSlug: quests.find((q) => q.id === s.questId)?.slug ?? null,
        questTitle: quests.find((q) => q.id === s.questId)?.title ?? 'Quest',
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      rank: computed,
      permissions: {
        canCreateBeginner: canCreateQuestForDifficulty(computed.rank.id, 'beginner', user.platformRole).ok,
        canCreateIntermediate: canCreateQuestForDifficulty(computed.rank.id, 'intermediate', user.platformRole).ok,
        canCreateAdvanced: canCreateQuestForDifficulty(computed.rank.id, 'advanced', user.platformRole).ok,
        canDecompose: canDecomposeObjective(computed.rank.id, user.platformRole),
        rooms: NYSOR_DISCUSSION_ROOMS.map((room) => ({
          id: room.id,
          canRead: canReadRoom(room, computed.rank.id, user.platformRole),
          canPost: canPostInRoom(room, computed.rank.id, user.platformRole),
        })),
      },
      submissions: mySubs,
      ledger: myLedger,
      invariants: NYSOR_LOBBY_INVARIANTS,
    });
  });

  app.get('/api/nysor/lobby/roster', (_req, res) => {
    const userIds = new Set<string>(ledger.map((e) => e.userId));
    for (const uid of appointedRanks.keys()) userIds.add(uid);

    const roster = Array.from(userIds)
      .map((uid) => {
        const u = store.findUserById(uid);
        const computed = getUserRank(uid);
        const topSpecs = [...computed.specializations]
          .filter((s) => s.points > 0)
          .sort((a, b) => b.points - a.points)
          .slice(0, 2);
        return {
          userId: uid,
          username: u?.username ?? uid,
          displayName: u?.displayName ?? 'Contributor',
          rank: computed.rank.id,
          rankLabel: computed.rank.label,
          rankOrder: computed.rank.order,
          isMaintainerAppointed: computed.isMaintainerAppointed,
          acceptedQuests: computed.acceptedQuests,
          topSpecializations: topSpecs.map((s) => ({
            id: s.id,
            shortLabel: s.shortLabel,
            level: s.level,
            levelLabel: s.levelLabel,
          })),
          isSample: ledger.some((e) => e.userId === uid && e.isSample),
        };
      })
      .sort((a, b) => b.rankOrder - a.rankOrder || b.acceptedQuests - a.acceptedQuests);

    res.json({
      roster,
      note: 'Contributor lobby highlights demonstrated skills and mentorship readiness — not vanity rankings.',
    });
  });

  // -------------------------------------------------------------------------
  // Transparent rank-based discussion rooms
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/rooms', (req, res) => {
    const viewer = resolveOptionalViewer(req);
    const viewerRank = viewer ? getUserRank(viewer.id).rank.id : 'recruit';
    const role = viewer?.platformRole ?? 'user';

    res.json({
      rooms: NYSOR_DISCUSSION_ROOMS.map((room) => ({
        ...room,
        postCount: posts.filter((p) => p.roomId === room.id).length,
        viewerCanRead: canReadRoom(room, viewerRank, role),
        viewerCanPost: viewer
          ? canPostInRoom(room, viewerRank, role)
          : { ok: false, reason: 'Sign in to join discussions.' },
      })),
    });
  });

  app.get('/api/nysor/lobby/rooms/:roomId/posts', (req, res) => {
    const roomId = req.params.roomId as NysorRoomId;
    if (!VALID_ROOMS.has(roomId)) {
      res.status(404).json({ error: 'Discussion room not found.' });
      return;
    }
    const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === roomId)!;
    const viewer = resolveOptionalViewer(req);
    const viewerRank = viewer ? getUserRank(viewer.id).rank.id : 'recruit';
    const role = viewer?.platformRole ?? 'user';

    if (!canReadRoom(room, viewerRank, role)) {
      res.status(403).json({
        error: `${room.label} is restricted to Principal, Steward, or platform moderator/admin roles.`,
      });
      return;
    }

    const roomPosts = posts
      .filter((p) => p.roomId === roomId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      room,
      posts: roomPosts,
      viewerCanPost: viewer
        ? canPostInRoom(room, viewerRank, role)
        : { ok: false, reason: 'Sign in to post in this room.' },
    });
  });

  app.post('/api/nysor/lobby/rooms/:roomId/posts', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const roomId = req.params.roomId as NysorRoomId;
    if (!VALID_ROOMS.has(roomId)) {
      res.status(404).json({ error: 'Discussion room not found.' });
      return;
    }
    const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === roomId)!;
    const rank = getUserRank(user.id);
    const postCheck = canPostInRoom(room, rank.rank.id, user.platformRole);
    if (!postCheck.ok) {
      res.status(403).json({ error: postCheck.reason });
      return;
    }

    const title = cleanText(req.body?.title, 120);
    const body = cleanText(req.body?.body, 2000);
    const rawSpec = cleanText(req.body?.specialization, 32);
    const specialization = rawSpec && VALID_SPECS.has(rawSpec as NysorSpecializationId)
      ? (rawSpec as NysorSpecializationId)
      : null;

    if (title.length < 5 || body.length < 15) {
      res.status(400).json({ error: 'Enter a concise title (5+ chars) and message body (15+ chars).' });
      return;
    }

    const post: DiscussionPostRecord = {
      id: `np-post-${crypto.randomUUID()}`,
      roomId,
      authorUserId: user.id,
      authorUsername: user.username,
      authorDisplayName: user.displayName,
      authorRankSnapshot: rank.rank.id,
      specialization,
      title,
      body,
      isSample: false,
      createdAt: new Date().toISOString(),
    };
    posts.push(post);
    audit(user, 'nysor.discussion.created', 'nysor_discussion_post', post.id);
    res.status(201).json({
      post,
      specializationLabel: specialization ? NYSOR_SPECIALIZATION_BY_ID[specialization].shortLabel : null,
    });
  });
}
