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
import { verifyGitHubEvidence, type GitHubVerificationResult } from './githubEvidence.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';

const VALID_SPECS = new Set<NysorSpecializationId>(NYSOR_SPECIALIZATIONS.map((s) => s.id));
const VALID_DIFFS = new Set<NysorQuestDifficulty>(['beginner', 'intermediate', 'advanced']);
const VALID_RANKS = new Set<NysorRankId>(NYSOR_RANK_TIERS.map((r) => r.id));
const VALID_REVIEW_TIERS = new Set<NysorReviewTier>(['peer_and_mod', 'domain_specialist', 'maintainer']);
const VALID_ROOMS = new Set<NysorRoomId>(NYSOR_DISCUSSION_ROOMS.map((r) => r.id));
const VALID_POST_KINDS = new Set<PostKind>(['discussion', 'help_request', 'rfc', 'experiment', 'mentorship']);

export type PostKind = 'discussion' | 'help_request' | 'rfc' | 'experiment' | 'mentorship';

/**
 * Verified read-only inspection snapshot of https://github.com/cold-owl/project-nysor
 * taken from the public GitHub REST API (not a live webhook sync).
 */
const NYSOR_REPO_SNAPSHOT = Object.freeze({
  repo: 'cold-owl/project-nysor',
  url: 'https://github.com/cold-owl/project-nysor',
  inspectedCommitSha: 'cf4309cbad54643a82b3778f2438e6b2dcc62c31',
  lastPushedAt: '2026-08-28T16:36:42Z',
  inspectedOn: '2026-12-22',
  isLiveSync: false,
  note: 'Quest file paths, CMake test targets, and open issue numbers (#22–#28) reflect a read-only public GitHub API inspection of HEAD cf4309cb. No webhook or write access to project-nysor is configured.',
  openIssues: [
    { number: 22, title: 'Define and implement initial Block representation', url: 'https://github.com/cold-owl/project-nysor/issues/22' },
    { number: 23, title: 'Implement a minimal Block Graph prototype', url: 'https://github.com/cold-owl/project-nysor/issues/23' },
    { number: 24, title: 'Implement graph validation', url: 'https://github.com/cold-owl/project-nysor/issues/24' },
    { number: 25, title: 'Prototype Graph → IR conversion', url: 'https://github.com/cold-owl/project-nysor/issues/25' },
    { number: 26, title: 'Prototype dependency-based scheduling', url: 'https://github.com/cold-owl/project-nysor/issues/26' },
    { number: 27, title: 'Investigate graph optimization opportunities', url: 'https://github.com/cold-owl/project-nysor/issues/27' },
    { number: 28, title: 'Build a tiny 2D proof of concept', url: 'https://github.com/cold-owl/project-nysor/issues/28' },
  ],
});

interface QuestClaimRecord {
  userId: string;
  username: string;
  displayName: string;
  note: string;
  claimedAt: string;
}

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
  githubIssueNumber: number | null;
  repoPaths: string[];
  cmakeTestTarget: string | null;
  rewardPoints: number;
  status: 'open' | 'closed';
  closedAt: string | null;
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
  revisionOfSubmissionId: string | null;
  githubVerification: GitHubVerificationResult | null;
  status: NysorSubmissionStatus;
  reviewerUserId: string | null;
  reviewerUsername: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  isSample: boolean;
}

interface DiscussionReplyRecord {
  id: string;
  postId: string;
  authorUserId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorRankSnapshot: NysorRankId;
  body: string;
  createdAt: string;
}

interface DiscussionPostRecord {
  id: string;
  roomId: NysorRoomId;
  authorUserId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorRankSnapshot: NysorRankId;
  specialization: NysorSpecializationId | null;
  linkedQuestId: string | null;
  postKind: PostKind;
  title: string;
  body: string;
  isSample: boolean;
  createdAt: string;
}

interface AuditEventRecord {
  id: string;
  actorUserId: string | null;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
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
  deps?: {
    logAudit?: Phase26Handle['logAudit'];
    githubVerifyImpl?: typeof verifyGitHubEvidence;
  },
) {
  const runGithubVerify = deps?.githubVerifyImpl ?? verifyGitHubEvidence;

  const auditEvents: AuditEventRecord[] = [];
  const audit = (
    actor: ReturnType<PreviewStore['resolveSession']>,
    action: string,
    targetType: string,
    targetId: string,
    detail = '',
  ) => {
    auditEvents.push({
      id: `na-${crypto.randomUUID()}`,
      actorUserId: actor?.id ?? null,
      actorLabel: actor ? `${actor.displayName} (@${actor.username})` : 'system',
      action,
      targetType,
      targetId,
      detail: detail.slice(0, 280),
      createdAt: new Date().toISOString(),
    });
    if (!deps?.logAudit || !actor) return;
    deps.logAudit(store.toPublicUser(actor) as PublicUser, null, action, targetType, targetId);
  };

  const resolveOptionalViewer = (req: express.Request) =>
    store.resolveSession(
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined,
    );

  const appointedRanks = new Map<string, NysorRankId>();
  const verifiedReviewCounts = new Map<string, number>();
  const ledger: LedgerRecord[] = [];
  const submissions: SubmissionRecord[] = [];
  const claims = new Map<string, QuestClaimRecord[]>();
  const posts: DiscussionPostRecord[] = [];
  const replies: DiscussionReplyRecord[] = [];

  const elena = store.findUserByUsername('elena-vance');
  const marcus = store.findUserByUsername('marcus-chen');
  const priya = store.findUserByUsername('priya-raman');

  // Seed clearly labeled sample contributor history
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

  // Real-repo-grounded quest hierarchy from cold-owl/project-nysor HEAD cf4309cb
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
        'Upgrade validate() and schedule_levels() in include/nysor/runtime.hpp so cyclic graphs report the exact offending cycle path deterministically instead of throwing a generic "IR contains a cyclic dependency" exception.',
      context:
        'Grounded in cold-owl/project-nysor HEAD cf4309cb: validate() currently checks only monotonic input >= node.id ("must reference an earlier node"), and schedule_levels() runs Kahn’s algorithm and throws without naming the nodes involved in the cycle. Decomposed below so Recruits, Initiates, and Engineers each own a concrete piece.',
      expectedOutcome:
        'Actionable cycle diagnostics backed by real C++ test cases, minimal JSON fixtures, and verified CMake test runs.',
      acceptanceCriteria: [
        'All 3 child quests accepted with verified test output against nysor_core_test',
        'schedule_levels() / cycle helper reports deterministic node order when scheduled != ir.instructions.size()',
        'Valid diamond DAGs and arithmetic_demo.json compile and execute with zero regressions',
      ],
      dependencies: ['GitHub issue #24 (graph validation)', 'GitHub issue #26 (dependency-based scheduling)'],
      subtasks: [
        'Child 1 (Recruit): Run nysor_core_test & nysor_graph_composition_test, document current error phrasing',
        'Child 2 (Initiate): Author minimal cyclic & disconnected graph fixtures matching tests/data conventions',
        'Child 3 (Engineer): Implement deterministic cycle-path extraction when Kahn’s algorithm stalls',
      ],
      verificationRequirements:
        'Independent Steward or maintainer review citing the PR/commit and ctest output for nysor_core_test.',
      docUrl: 'https://github.com/cold-owl/project-nysor/issues/24',
      githubIssueNumber: 24,
      repoPaths: ['include/nysor/runtime.hpp', 'tests/core_pipeline.cpp', 'tests/graph_composition.cpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 220,
      status: 'open',
      closedAt: null,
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
      title: 'Run nysor_core_test and document current validation & cycle error output',
      specialization: 'docs_qa',
      difficulty: 'beginner',
      targetMinRank: 'recruit',
      targetMaxRank: 'initiate',
      reviewTier: 'peer_and_mod',
      objective:
        'Build cold-owl/project-nysor with CMake, run nysor_core_test and nysor_graph_composition_test, and record the exact output produced for missing inputs, input >= node.id errors, and IR cycle errors.',
      context:
        'First slice under "Harden Nysor dependency-cycle analysis" (#24). Requires zero compiler internals — helps maintainers see exact diagnostic gaps from a newcomer perspective.',
      expectedOutcome:
        'Reproducible markdown report with OS, compiler version, commit SHA, exact commands, and verbatim console errors.',
      acceptanceCriteria: [
        'Includes OS, C++ compiler version, CMake version, and checked-out SHA',
        'Captures output of nysor_core_test and nysor_graph_composition_test',
        'Notes how schedule_levels() reports cyclic IR vs. validate() reporting input >= node.id',
      ],
      dependencies: [],
      subtasks: [
        'Configure with -DNYSOR_BUILD_EDITOR=OFF for fast headless build',
        'Run ctest --output-on-failure on nysor_core_test and nysor_graph_composition_test',
        'Paste verbatim error messages into a gist or draft doc PR',
      ],
      verificationRequirements: 'Independent peer specialist or moderator reviews the linked report or PR.',
      docUrl: 'https://github.com/cold-owl/project-nysor/blob/main/tests/core_pipeline.cpp',
      githubIssueNumber: 24,
      repoPaths: ['CMakeLists.txt', 'tests/core_pipeline.cpp', 'tests/graph_composition.cpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 35,
      status: 'open',
      closedAt: null,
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
      title: 'Add minimal self-loop, 2-node, and 3-node cycle test cases to tests/data',
      specialization: 'graphs',
      difficulty: 'beginner',
      targetMinRank: 'initiate',
      targetMaxRank: 'engineer',
      reviewTier: 'domain_specialist',
      objective:
        'Mirror the existing tests/data/*.json style (like invalid_port_graph.json) to add minimal cyclic and valid diamond/disconnected graph fixtures.',
      context:
        'Second slice under "Harden Nysor dependency-cycle analysis". Feeds directly into deterministic cycle-path extraction.',
      expectedOutcome:
        'Four concise JSON/C++ fixtures with clear comments stating expected valid/invalid classification.',
      acceptanceCriteria: [
        'Covers self-loop (0 → 0), 2-node cycle (0 ↔ 1), 3-node cycle (0 → 1 → 2 → 0), and valid disconnected graph',
        'Matches existing tests/data schema conventions',
      ],
      dependencies: ['run-cycle-fixtures-record-output'],
      subtasks: [
        'Inspect tests/data/invalid_port_graph.json and invalid_output_port_graph.json',
        'Author 4 minimal test fixtures under 30 lines each',
      ],
      verificationRequirements: 'Independent Graphs & IR Specialist (Lv. 2+) or moderator review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/tree/main/tests/data',
      githubIssueNumber: 24,
      repoPaths: ['tests/data/invalid_port_graph.json', 'tests/graph_composition.cpp'],
      cmakeTestTarget: 'nysor_graph_composition_test',
      rewardPoints: 50,
      status: 'open',
      closedAt: null,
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
      title: 'Extract deterministic cycle path when schedule_levels() detects a cycle',
      specialization: 'graphs',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'specialist',
      reviewTier: 'domain_specialist',
      objective:
        'Replace the generic "IR contains a cyclic dependency" message in include/nysor/runtime.hpp schedule_levels() with a deterministic cycle path rotated to the smallest NodeId.',
      context:
        'Core implementation slice under #24 and #26. Currently scheduled != ir.instructions.size() throws with zero node context.',
      expectedOutcome:
        'Canonicalized cycle path string (e.g. "0 -> 2 -> 1 -> 0") verified across edge-order permutations.',
      acceptanceCriteria: [
        'Same cyclic IR always emits byte-identical cycle description',
        'All existing tests plus new cycle fixtures pass in nysor_core_test',
        'Keeps complexity O(V + E)',
      ],
      dependencies: ['author-minimal-cycle-fixture-specs'],
      subtasks: [
        'Run DFS over nodes with remaining[id] > 0 to isolate one cycle',
        'Rotate cycle vector to smallest NodeId before formatting',
        'Add unit test asserting shuffled input edge order yields identical message',
      ],
      verificationRequirements: 'Independent Graphs & IR Specialist (Lv. 2+) or Steward/mod review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/blob/main/include/nysor/runtime.hpp',
      githubIssueNumber: 26,
      repoPaths: ['include/nysor/runtime.hpp', 'tests/core_pipeline.cpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 110,
      status: 'open',
      closedAt: null,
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
      title: 'Document explicit lossy-cast warnings on ConversionPlan / Dissolver resolution',
      specialization: 'dissolvers',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'specialist',
      reviewTier: 'domain_specialist',
      objective:
        'Extend ConversionPlan / ConversionError specs in include/nysor/conversion.hpp so narrowing or lossy Dissolver conversions cannot happen silently.',
      context:
        'In runtime.hpp, BlockKind::Dissolver currently passes through values[id] = values[instruction.inputs[0]]. conversion.hpp already models ConversionPlan, cost, and ConversionProvenance.',
      expectedOutcome:
        'Structured warning contract plus a test case inside tests/0.9/dissolver_resolution.cpp.',
      acceptanceCriteria: [
        'Lists exact failure states (NaN, overflow, precision truncation)',
        'Preserves existing nysor_09_dissolver_resolution_test passing behavior',
      ],
      dependencies: ['GitHub issue #25 (Graph → IR conversion)'],
      subtasks: [
        'Audit ConversionPlan fields in include/nysor/conversion.hpp',
        'Draft warning/strict-reject policy with one worked float64 → int32 example',
      ],
      verificationRequirements: 'Independent Dissolvers Specialist (Lv. 2+) or moderator review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/blob/main/include/nysor/conversion.hpp',
      githubIssueNumber: 25,
      repoPaths: ['include/nysor/conversion.hpp', 'src/conversion.cpp', 'tests/0.9/dissolver_resolution.cpp'],
      cmakeTestTarget: 'nysor_09_dissolver_resolution_test',
      rewardPoints: 115,
      status: 'open',
      closedAt: null,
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
      title: 'Benchmark hardcoded tf::Executor(2) vs. configurable thread counts',
      specialization: 'parallel',
      difficulty: 'advanced',
      targetMinRank: 'specialist',
      targetMaxRank: 'principal',
      reviewTier: 'domain_specialist',
      objective:
        'Measure execution latency and peak_concurrency of execute_with_taskflow_timed() when removing the hardcoded tf::Executor executor(2) limit and redundant schedule_levels(ir) check.',
      context:
        'Linked to open issue #27 ("Investigate graph optimization opportunities"). runtime.hpp currently constructs tf::Executor executor(2) on every call and recomputes schedule_levels(ir) inside execute_with_taskflow_timed().',
      expectedOutcome:
        'Repeatable benchmark comparing 1, 2, 4, and hardware_concurrency() workers across small and wide fan-out graphs.',
      acceptanceCriteria: [
        'Records OS, CPU cores, RAM, compiler flags, and median/p95 timings',
        'Explicitly highlights where serial beats parallel overhead',
      ],
      dependencies: ['GitHub issue #27 (graph optimization opportunities)'],
      subtasks: [
        'Profile repeated execute_with_taskflow_timed() runs with simulated_work',
        'Document overhead of rebuilding tf::Executor per invocation',
      ],
      verificationRequirements: 'Independent Parallelism Specialist (Lv. 2+) or Steward review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/issues/27',
      githubIssueNumber: 27,
      repoPaths: ['include/nysor/runtime.hpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 210,
      status: 'open',
      closedAt: null,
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
      title: 'Annotate valid & invalid local block package manifest examples',
      specialization: 'packaging',
      difficulty: 'beginner',
      targetMinRank: 'recruit',
      targetMaxRank: 'initiate',
      reviewTier: 'peer_and_mod',
      objective:
        'Create clear examples covering PackageRegistry / load_package() validation failures (missing fields, duplicate ports, unsupported operation) matching tests/data/*.json.',
      context:
        'Helps new block authors pass package identity validation on the first attempt without reading src/package.cpp line by line.',
      expectedOutcome:
        'One annotated valid example plus 3 common invalid manifest examples with one-line fixes.',
      acceptanceCriteria: [
        'Covers missing_fields.json, duplicate_ports.json, and unsupported_operation.json equivalents',
        'Clear, welcoming tone for first-time package authors',
      ],
      dependencies: [],
      subtasks: [
        'Compare src/package.cpp checks against existing tests/data fixtures',
        'Write concise fix notes for each validation failure',
      ],
      verificationRequirements: 'Independent peer specialist or moderator review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/blob/main/include/nysor/package.hpp',
      githubIssueNumber: 22,
      repoPaths: ['include/nysor/package.hpp', 'src/package.cpp', 'tests/package.cpp'],
      cmakeTestTarget: 'nysor_package_test',
      rewardPoints: 40,
      status: 'open',
      closedAt: null,
      isSample: true,
      createdByUserId: priya?.id ?? 'sample-engineer',
      createdByName: priya?.displayName ?? 'Priya Raman',
      createdByRank: 'engineer',
      createdAt: '2026-11-02T10:30:00.000Z',
    },
    {
      id: 'nq-runtime-memory',
      slug: 'runtime-empty-ir-guard',
      parentQuestId: null,
      title: 'Guard empty IR inputs before values.back() in execute_with_taskflow_timed()',
      specialization: 'runtime',
      difficulty: 'intermediate',
      targetMinRank: 'engineer',
      targetMaxRank: 'architect',
      reviewTier: 'domain_specialist',
      objective:
        'Prevent undefined behavior when execute_with_taskflow_timed() receives an empty IR (currently returns values.back() unconditionally) and validate safe bounds on instruction.inputs.',
      context:
        'Observed directly in include/nysor/runtime.hpp HEAD cf4309cb: callers constructing IR directly instead of through lower_to_ir() can bypass validate() and trigger UB.',
      expectedOutcome:
        'Explicit std::invalid_argument guard plus unit test in tests/core_pipeline.cpp.',
      acceptanceCriteria: [
        'Rejects empty IR cleanly before calling tf::Executor',
        'Adds regression test verifying exception message',
      ],
      dependencies: ['GitHub issue #25 (Graph → IR conversion)'],
      subtasks: [
        'Check ir.instructions.empty() before constructing Taskflow tasks',
        'Verify bounds inside instruction switch branches',
      ],
      verificationRequirements: 'Independent Runtime & Perf Specialist (Lv. 2+) or Steward review.',
      docUrl: 'https://github.com/cold-owl/project-nysor/blob/main/include/nysor/runtime.hpp',
      githubIssueNumber: 25,
      repoPaths: ['include/nysor/runtime.hpp', 'tests/core_pipeline.cpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 105,
      status: 'open',
      closedAt: null,
      isSample: true,
      createdByUserId: marcus?.id ?? 'sample-specialist',
      createdByName: marcus?.displayName ?? 'Marcus Chen',
      createdByRank: 'specialist',
      createdAt: '2026-11-04T13:15:00.000Z',
    },
  ];

  // Seed one active sample claim on the beginner fixture quest
  if (priya) {
    claims.set('nq-dep-child-docs', [
      {
        userId: priya.id,
        username: priya.username,
        displayName: priya.displayName,
        note: 'Testing GCC 13 headless build (-DNYSOR_BUILD_EDITOR=OFF)',
        claimedAt: '2026-11-05T10:00:00.000Z',
      },
    ]);
  }

  posts.push(
    {
      id: 'np-post-welcome',
      roomId: 'welcome-hearth',
      authorUserId: priya?.id ?? 'sample-engineer',
      authorUsername: priya?.username ?? 'priya-raman',
      authorDisplayName: priya?.displayName ?? 'Priya Raman',
      authorRankSnapshot: 'engineer',
      specialization: 'docs_qa',
      linkedQuestId: 'nq-dep-child-docs',
      postKind: 'mentorship',
      title: 'Start here as a Recruit: running nysor_core_test headless',
      body:
        'Pass -DNYSOR_BUILD_EDITOR=OFF to CMake so you skip ImGui/imnodes dependencies for your first build. Then run ctest --output-on-failure on nysor_core_test and paste the exact cycle/validation errors into the fixture-run quest.',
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
      linkedQuestId: 'nq-parallel-fanout',
      postKind: 'experiment',
      title: 'Executor(2) overhead shows up on tiny graphs in runtime.hpp',
      body:
        'Because execute_with_taskflow_timed() instantiates tf::Executor executor(2) per call and recomputes schedule_levels(ir) redundantly, small graphs pay noticeable startup cost. Looking for repeatable measurements across 1/2/4 cores on issue #27.',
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
      linkedQuestId: 'nq-dissolver-bridge',
      postKind: 'rfc',
      title: 'Should Dissolvers default to strict-reject or explicit warnings on narrowing casts?',
      body:
        'Currently runtime.hpp passes BlockKind::Dissolver through unchanged while conversion.hpp already tracks ConversionPlan and cost. Should narrowing casts fail CI by default or emit an opt-in warning contract? Evidence beats rank here — share concrete failure scenarios.',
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
      linkedQuestId: 'nq-dep-analysis-parent',
      postKind: 'rfc',
      title: 'RFC: Splitting cycle diagnostics (#24 / #26) across Recruit, Initiate, and Engineer',
      body:
        'Right now validate() enforces input >= node.id and schedule_levels() throws "IR contains a cyclic dependency" with no node list. Breaking this into a headless test-run report, JSON fixtures, and a canonical DFS cycle formatter keeps every step independently reviewable.',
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
      linkedQuestId: null,
      postKind: 'discussion',
      title: 'Q4 nomination checklist for Principal review',
      body:
        'Sensitive governance thread kept outside public rooms: nominations require demonstrated cross-subsystem mentorship, consistent independent review quality, and zero self-approval shortcuts — never point totals alone.',
      isSample: true,
      createdAt: '2026-11-08T11:00:00.000Z',
    },
  );

  replies.push({
    id: 'nr-sample-1',
    postId: 'np-post-welcome',
    authorUserId: elena?.id ?? 'sample-architect',
    authorUsername: elena?.username ?? 'elena-vance',
    authorDisplayName: elena?.displayName ?? 'Elena Vance',
    authorRankSnapshot: 'principal',
    body:
      'Great tip — if FetchContent is slow or offline, note the exact CMake configure line in your report so maintainers can reproduce it reliably.',
    createdAt: '2026-11-03T12:20:00.000Z',
  });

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

  function computeChildRollup(questId: string) {
    const children = quests.filter((c) => c.parentQuestId === questId);
    const completed = children.filter((child) =>
      submissions.some((s) => s.questId === child.id && s.status === 'accepted'),
    );
    return {
      childrenTotalCount: children.length,
      childrenCompletedCount: completed.length,
      objectiveReadyForClosure: children.length > 0 && completed.length === children.length,
      childrenProgressPercent:
        children.length === 0 ? 0 : Math.round((completed.length / children.length) * 100),
    };
  }

  // -------------------------------------------------------------------------
  // Public metadata & inspected repository snapshot
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/meta', (_req, res) => {
    res.json({
      ranks: NYSOR_RANK_TIERS,
      specializations: NYSOR_SPECIALIZATIONS,
      difficulties: NYSOR_DIFFICULTY_META,
      reviewTiers: NYSOR_REVIEW_TIER_META,
      rooms: NYSOR_DISCUSSION_ROOMS,
      invariants: NYSOR_LOBBY_INVARIANTS,
      repoSnapshot: NYSOR_REPO_SNAPSHOT,
      note:
        'Nysor remains an independent engineering project. Progression ranks organize mentorship and quest responsibility — they never purchase authority, guarantee an opinion is correct, or convert into Draftwork Points (DP) or automatic Professional Reputation.',
    });
  });

  app.get('/api/nysor/lobby/repo-snapshot', (_req, res) => {
    res.json(NYSOR_REPO_SNAPSHOT);
  });

  // -------------------------------------------------------------------------
  // Quests catalog, hierarchy rollup, claims, and detail
  // -------------------------------------------------------------------------
  app.get('/api/nysor/lobby/quests', (req, res) => {
    const viewer = resolveOptionalViewer(req);
    const diffParam = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim().toLowerCase() : '';
    const specParam = typeof req.query.specialization === 'string' ? req.query.specialization.trim().toLowerCase() : '';
    const rankParam = typeof req.query.targetRank === 'string' ? req.query.targetRank.trim().toLowerCase() : '';
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';
    const qParam = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const filtered = quests.filter((q) => {
      if (diffParam && diffParam !== 'all' && VALID_DIFFS.has(diffParam as NysorQuestDifficulty) && q.difficulty !== diffParam) {
        return false;
      }
      if (specParam && specParam !== 'all' && VALID_SPECS.has(specParam as NysorSpecializationId) && q.specialization !== specParam) {
        return false;
      }
      if (statusParam === 'open' || statusParam === 'closed') {
        if (q.status !== statusParam) return false;
      }
      if (rankParam && rankParam !== 'all' && VALID_RANKS.has(rankParam as NysorRankId)) {
        const ord = NYSOR_RANK_BY_ID[rankParam as NysorRankId].order;
        if (ord < NYSOR_RANK_BY_ID[q.targetMinRank].order || ord > NYSOR_RANK_BY_ID[q.targetMaxRank].order) {
          return false;
        }
      }
      if (qParam) {
        const hay = `${q.title} ${q.objective} ${q.context} ${q.specialization} ${q.difficulty} ${q.repoPaths.join(' ')} ${q.cmakeTestTarget ?? ''}`.toLowerCase();
        if (!hay.includes(qParam)) return false;
      }
      return true;
    });

    const items = filtered.map((q) => {
      const rollup = computeChildRollup(q.id);
      const parent = q.parentQuestId ? quests.find((p) => p.id === q.parentQuestId) : null;
      const questClaims = claims.get(q.id) ?? [];
      const viewerSub = viewer
        ? submissions
            .filter((s) => s.questId === q.id && s.userId === viewer.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
        : null;
      return {
        ...q,
        parentSlug: parent?.slug ?? null,
        parentTitle: parent?.title ?? null,
        childrenCount: rollup.childrenTotalCount,
        childrenCompletedCount: rollup.childrenCompletedCount,
        childrenProgressPercent: rollup.childrenProgressPercent,
        objectiveReadyForClosure: rollup.objectiveReadyForClosure,
        activeClaimsCount: questClaims.length,
        viewerClaimed: Boolean(viewer && questClaims.some((c) => c.userId === viewer.id)),
        viewerSubmissionStatus: viewerSub?.status ?? null,
        submissionCount: submissions.filter((s) => s.questId === q.id && !s.isSample).length,
      };
    });

    res.json({ quests: items, repoSnapshot: NYSOR_REPO_SNAPSHOT });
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
    const children = quests
      .filter((c) => c.parentQuestId === quest.id)
      .map((child) => ({
        ...child,
        acceptedCount: submissions.filter((s) => s.questId === child.id && s.status === 'accepted').length,
        activeClaimsCount: (claims.get(child.id) ?? []).length,
      }));
    const rollup = computeChildRollup(quest.id);
    const questClaims = claims.get(quest.id) ?? [];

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

    // Public linked discussions only (never leak steward-notes posts)
    const linkedDiscussions = posts
      .filter((p) => p.linkedQuestId === quest.id && p.roomId !== 'steward-notes')
      .map((p) => ({
        id: p.id,
        roomId: p.roomId,
        postKind: p.postKind,
        title: p.title,
        authorDisplayName: p.authorDisplayName,
        authorRankSnapshot: p.authorRankSnapshot,
        replyCount: replies.filter((r) => r.postId === p.id).length,
      }));

    const questAudit = auditEvents
      .filter((e) => e.targetId === quest.id || submissions.some((s) => s.questId === quest.id && s.id === e.targetId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);

    res.json({
      quest: {
        ...quest,
        ...rollup,
        activeClaimsCount: questClaims.length,
      },
      parent: parent ? { id: parent.id, slug: parent.slug, title: parent.title } : null,
      children,
      claims: questClaims,
      submissions: visibleSubmissions,
      linkedDiscussions,
      auditTrail: questAudit,
      viewerClaimed: Boolean(viewer && questClaims.some((c) => c.userId === viewer.id)),
      viewerCanDecompose: Boolean(
        viewer && viewerRank && canDecomposeObjective(viewerRank.rank.id, viewer.platformRole),
      ),
      viewerCanClose: Boolean(
        viewer &&
          (isMod ||
            viewerRank?.rank.id === 'steward' ||
            viewer.id === quest.createdByUserId),
      ),
    });
  });

  // -------------------------------------------------------------------------
  // Claim / participate on a quest (coordination without duplicate work)
  // -------------------------------------------------------------------------
  app.post('/api/nysor/lobby/quests/:slug/claim', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    if (quest.status !== 'open') {
      res.status(409).json({ error: 'Cannot claim a closed quest.' });
      return;
    }
    const list = claims.get(quest.id) ?? [];
    if (list.some((c) => c.userId === user.id)) {
      res.status(409).json({ error: 'You are already participating in this quest.' });
      return;
    }
    const note = cleanText(req.body?.note, 180) || 'Working on this quest';
    const claim: QuestClaimRecord = {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      note,
      claimedAt: new Date().toISOString(),
    };
    list.push(claim);
    claims.set(quest.id, list);
    audit(user, 'nysor.quest.claimed', 'nysor_quest', quest.id, note);
    res.status(201).json({ claim, claims: list });
  });

  app.delete('/api/nysor/lobby/quests/:slug/claim', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    const list = claims.get(quest.id) ?? [];
    const next = list.filter((c) => c.userId !== user.id);
    claims.set(quest.id, next);
    audit(user, 'nysor.quest.unclaimed', 'nysor_quest', quest.id);
    res.json({ ok: true, claims: next });
  });

  // -------------------------------------------------------------------------
  // Close quest / parent objective (blocks closing incomplete parents)
  // -------------------------------------------------------------------------
  app.post('/api/nysor/lobby/quests/:slug/close', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    const rank = getUserRank(user.id);
    const isAuthority =
      user.platformRole === 'admin' || user.platformRole === 'moderator' || rank.rank.id === 'steward';
    if (!isAuthority && quest.createdByUserId !== user.id) {
      res.status(403).json({ error: 'Only the quest author, a Steward, or a moderator can close this quest.' });
      return;
    }
    const rollup = computeChildRollup(quest.id);
    if (rollup.childrenTotalCount > 0 && !rollup.objectiveReadyForClosure) {
      res.status(409).json({
        error: `Cannot close parent objective yet: ${rollup.childrenCompletedCount}/${rollup.childrenTotalCount} child quests have accepted submissions.`,
      });
      return;
    }
    quest.status = 'closed';
    quest.closedAt = new Date().toISOString();
    audit(user, 'nysor.quest.closed', 'nysor_quest', quest.id, `Closed with ${rollup.childrenCompletedCount}/${rollup.childrenTotalCount} child quests accepted.`);
    res.json({ quest });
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
    const cmakeTestTarget = cleanText(req.body?.cmakeTestTarget, 80) || null;
    const rawIssue = Number(req.body?.githubIssueNumber);
    const githubIssueNumber = Number.isInteger(rawIssue) && rawIssue > 0 ? rawIssue : null;
    const repoPaths = cleanStringList(req.body?.repoPaths, 8, 120);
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
      githubIssueNumber,
      repoPaths,
      cmakeTestTarget,
      rewardPoints,
      status: 'open',
      closedAt: null,
      isSample: false,
      createdByUserId: user.id,
      createdByName: user.displayName,
      createdByRank: rank.rank.id,
      createdAt: new Date().toISOString(),
    };
    quests.push(quest);
    audit(
      user,
      parentQuestId ? 'nysor.quest.decomposed' : 'nysor.quest.created',
      'nysor_quest',
      quest.id,
      quest.title,
    );
    res.status(201).json({ quest });
  });

  // -------------------------------------------------------------------------
  // Submissions, revisions, GitHub verification & domain-scoped review
  // -------------------------------------------------------------------------
  app.post('/api/nysor/lobby/quests/:slug/submissions', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const quest = quests.find((q) => q.slug === req.params.slug);
    if (!quest) {
      res.status(404).json({ error: 'Quest not found.' });
      return;
    }
    if (quest.status !== 'open') {
      res.status(409).json({ error: 'This quest is closed to new submissions.' });
      return;
    }
    const summary = cleanText(req.body?.summary, 1200);
    const evidenceUrl = cleanText(req.body?.evidenceUrl, 500);
    const revisionOf = cleanText(req.body?.revisionOfSubmissionId, 120) || null;
    if (summary.length < 15) {
      res.status(400).json({ error: 'Summarize your solution and verification steps (at least 15 characters).' });
      return;
    }
    if (!evidenceUrl || !isSafeHttpUrl(evidenceUrl)) {
      res.status(400).json({ error: 'Provide a valid http:// or https:// evidence URL.' });
      return;
    }
    if (revisionOf) {
      const prior = submissions.find((s) => s.id === revisionOf && s.questId === quest.id && s.userId === user.id);
      if (!prior) {
        res.status(400).json({ error: 'Revision target submission not found for your account on this quest.' });
        return;
      }
    }

    // Honest SSRF-safe GitHub verification (never fabricates success on offline/404/non-GitHub URLs)
    const githubVerification = await runGithubVerify(evidenceUrl);

    const submission: SubmissionRecord = {
      id: `ns-${crypto.randomUUID()}`,
      questId: quest.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      summary,
      evidenceUrl,
      revisionOfSubmissionId: revisionOf,
      githubVerification,
      status: 'submitted',
      reviewerUserId: null,
      reviewerUsername: null,
      reviewNote: '',
      reviewedAt: null,
      createdAt: new Date().toISOString(),
      isSample: false,
    };
    submissions.push(submission);
    audit(
      user,
      revisionOf ? 'nysor.submission.revised' : 'nysor.submission.created',
      'nysor_quest_submission',
      submission.id,
      `GitHub check: ${githubVerification.status}`,
    );
    res.status(201).json({
      submission,
      note: 'Submission recorded for independent verification. Pasted URLs alone do not prove completion — progression points are awarded only after acceptance.',
    });
  });

  app.post('/api/nysor/lobby/submissions/:id/verify-github', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const submission = submissions.find((s) => s.id === req.params.id);
    if (!submission) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    const result = await runGithubVerify(submission.evidenceUrl);
    submission.githubVerification = result;
    audit(user, 'nysor.submission.github_verified', 'nysor_quest_submission', submission.id, result.summary);
    res.json({ githubVerification: result, submission });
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

    audit(
      reviewer,
      `nysor.submission.${decision}`,
      'nysor_quest_submission',
      submission.id,
      reviewNote || `Decision: ${decision}`,
    );
    res.json({
      submission,
      pointsAwarded,
      submitterNewRank: getUserRank(submission.userId).rank.id,
      parentRollup: quest.parentQuestId ? computeChildRollup(quest.parentQuestId) : null,
    });
  });

  // -------------------------------------------------------------------------
  // Personal progression, earned permissions, roster & audit history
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

  app.get('/api/nysor/lobby/audit', (_req, res) => {
    res.json({
      events: [...auditEvents].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50),
    });
  });

  // -------------------------------------------------------------------------
  // Transparent rank-based discussion rooms, quest links & replies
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

    const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim().toLowerCase() : '';
    const qFilter = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const roomPosts = posts
      .filter((p) => p.roomId === roomId)
      .filter((p) => (!kindFilter || kindFilter === 'all' ? true : p.postKind === kindFilter))
      .filter((p) => (!qFilter ? true : `${p.title} ${p.body}`.toLowerCase().includes(qFilter)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => {
        const linkedQuest = p.linkedQuestId ? quests.find((q) => q.id === p.linkedQuestId) : null;
        return {
          ...p,
          linkedQuestSlug: linkedQuest?.slug ?? null,
          linkedQuestTitle: linkedQuest?.title ?? null,
          replies: replies
            .filter((r) => r.postId === p.id)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        };
      });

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
    const rawKind = cleanText(req.body?.postKind, 24) as PostKind;
    const postKind: PostKind = VALID_POST_KINDS.has(rawKind) ? rawKind : 'discussion';
    const rawLinked = cleanText(req.body?.linkedQuestId, 120) || null;
    const linkedQuestId = rawLinked && quests.some((q) => q.id === rawLinked) ? rawLinked : null;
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
      linkedQuestId,
      postKind,
      title,
      body,
      isSample: false,
      createdAt: new Date().toISOString(),
    };
    posts.push(post);
    audit(user, 'nysor.discussion.created', 'nysor_discussion_post', post.id, `${roomId} (${postKind})`);
    res.status(201).json({
      post: { ...post, replies: [] },
      specializationLabel: specialization ? NYSOR_SPECIALIZATION_BY_ID[specialization].shortLabel : null,
    });
  });

  app.post('/api/nysor/lobby/posts/:postId/replies', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = posts.find((p) => p.id === req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Discussion thread not found.' });
      return;
    }
    const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === post.roomId)!;
    const rank = getUserRank(user.id);
    const postCheck = canPostInRoom(room, rank.rank.id, user.platformRole);
    if (!postCheck.ok) {
      res.status(403).json({ error: postCheck.reason });
      return;
    }
    const body = cleanText(req.body?.body, 1200);
    if (body.length < 4) {
      res.status(400).json({ error: 'Reply must be at least 4 characters.' });
      return;
    }
    const reply: DiscussionReplyRecord = {
      id: `nr-${crypto.randomUUID()}`,
      postId: post.id,
      authorUserId: user.id,
      authorUsername: user.username,
      authorDisplayName: user.displayName,
      authorRankSnapshot: rank.rank.id,
      body,
      createdAt: new Date().toISOString(),
    };
    replies.push(reply);
    audit(user, 'nysor.discussion.replied', 'nysor_discussion_post', post.id);
    res.status(201).json({ reply });
  });
}
