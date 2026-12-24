/**
 * Nysor Development — Ranked Contributor Lobby & Quest Hierarchy contracts.
 *
 * Pure, dependency-free domain rules defining:
 * - 7-tier general contributor rank ladder (Recruit -> Steward; Principal & Steward require maintainer authority)
 * - 6 independent specialization tracks (competency in one domain never grants authority in another)
 * - Hierarchical quest decomposition & rank-gated quest creation
 * - Anti-farming, domain-scoped review rules (no self-review, no unilateral creator approval)
 * - Transparent rank-based discussion rooms (non-sensitive knowledge stays readable to all)
 * - Strict separation from Gaming Points (GP), Draftwork Credits, real money, and Professional Reputation
 */

export type NysorRankId =
  | 'recruit'
  | 'initiate'
  | 'engineer'
  | 'specialist'
  | 'architect'
  | 'principal'
  | 'steward';

export type NysorSpecializationId =
  | 'graphs'
  | 'dissolvers'
  | 'parallel'
  | 'runtime'
  | 'packaging'
  | 'docs_qa';

export type NysorQuestDifficulty = 'beginner' | 'intermediate' | 'advanced';
export type NysorReviewTier = 'peer_and_mod' | 'domain_specialist' | 'maintainer';
export type NysorSubmissionStatus = 'submitted' | 'accepted' | 'changes_requested' | 'rejected';
export type NysorRoomId =
  | 'welcome-hearth'
  | 'field-engineering'
  | 'subsystem-craft'
  | 'architecture-council'
  | 'steward-notes';

export const NYSOR_LOBBY_INVARIANTS = Object.freeze({
  nysorIsIndependentProject: true as const,
  externalRepoUrl: 'https://github.com/cold-owl/project-nysor',
  purchasableRank: false as const,
  convertsToCredits: false as const,
  grantsAutomaticReputation: false as const,
  rankMakesOpinionCorrect: false as const,
  gamingPointsSeparateFromNysorAuthority: true as const,
});

export interface NysorRankTier {
  id: NysorRankId;
  order: number;
  label: string;
  summary: string;
  minPoints: number;
  minAcceptedQuests: number;
  minIntermediateOrHigher: number;
  minAdvanced: number;
  minVerifiedReviews: number;
  minSpecializationLevel: number;
  maintainerAppointedOnly: boolean;
  unlocks: string[];
}

export const NYSOR_RANK_TIERS: readonly NysorRankTier[] = Object.freeze([
  {
    id: 'recruit',
    order: 0,
    label: 'Recruit',
    summary: 'Starting rank for everyone entering Nysor development.',
    minPoints: 0,
    minAcceptedQuests: 0,
    minIntermediateOrHigher: 0,
    minAdvanced: 0,
    minVerifiedReviews: 0,
    minSpecializationLevel: 0,
    maintainerAppointedOnly: false,
    unlocks: ['Browse all public quests & docs', 'Claim beginner quests', 'Post in Newcomer Hearth'],
  },
  {
    id: 'initiate',
    order: 1,
    label: 'Initiate',
    summary: 'Demonstrated reliability on test runs, bug reproductions, docs, or examples.',
    minPoints: 80,
    minAcceptedQuests: 2,
    minIntermediateOrHigher: 0,
    minAdvanced: 0,
    minVerifiedReviews: 0,
    minSpecializationLevel: 1,
    maintainerAppointedOnly: false,
    unlocks: ['Post in Engineering Floor', 'Tackle guided intermediate quests'],
  },
  {
    id: 'engineer',
    order: 2,
    label: 'Engineer',
    summary: 'Ships accepted bug fixes, blocks, Dissolvers, or validation logic.',
    minPoints: 240,
    minAcceptedQuests: 5,
    minIntermediateOrHigher: 1,
    minAdvanced: 0,
    minVerifiedReviews: 0,
    minSpecializationLevel: 2,
    maintainerAppointedOnly: false,
    unlocks: [
      'Create beginner quests for Recruits & Initiates',
      'Mentor newcomers',
      'Post in Deep Subsystem Craft',
    ],
  },
  {
    id: 'specialist',
    order: 3,
    label: 'Specialist',
    summary: 'Trusted depth inside at least one technical specialization track.',
    minPoints: 520,
    minAcceptedQuests: 9,
    minIntermediateOrHigher: 3,
    minAdvanced: 0,
    minVerifiedReviews: 1,
    minSpecializationLevel: 3,
    maintainerAppointedOnly: false,
    unlocks: [
      'Create beginner & intermediate quests',
      'Decompose complex objectives into child quests',
      'Review quests inside demonstrated specialization',
    ],
  },
  {
    id: 'architect',
    order: 4,
    label: 'Architect',
    summary: 'Guides subsystem design, trade-offs, and multi-rank engineering initiatives.',
    minPoints: 950,
    minAcceptedQuests: 15,
    minIntermediateOrHigher: 5,
    minAdvanced: 1,
    minVerifiedReviews: 3,
    minSpecializationLevel: 3,
    maintainerAppointedOnly: false,
    unlocks: [
      'Create quests across all difficulties',
      'Propose architecture improvements',
      'Post in Architecture Council',
    ],
  },
  {
    id: 'principal',
    order: 5,
    label: 'Principal',
    summary: 'Cross-subsystem technical leader nominated by Nysor maintainers.',
    minPoints: 1600,
    minAcceptedQuests: 22,
    minIntermediateOrHigher: 8,
    minAdvanced: 2,
    minVerifiedReviews: 6,
    minSpecializationLevel: 4,
    maintainerAppointedOnly: true,
    unlocks: [
      'Coordinate multi-team engineering roadmaps',
      'Read & post in Steward Coordination',
    ],
  },
  {
    id: 'steward',
    order: 6,
    label: 'Steward',
    summary: 'Appointed maintainer holding final engineering and governance stewardship.',
    minPoints: 0,
    minAcceptedQuests: 0,
    minIntermediateOrHigher: 0,
    minAdvanced: 0,
    minVerifiedReviews: 0,
    minSpecializationLevel: 0,
    maintainerAppointedOnly: true,
    unlocks: ['Final maintainer review approval', 'Appoint Principal & Steward roles'],
  },
]);

export const NYSOR_RANK_BY_ID: Record<NysorRankId, NysorRankTier> = Object.fromEntries(
  NYSOR_RANK_TIERS.map((r) => [r.id, r]),
) as Record<NysorRankId, NysorRankTier>;

export interface NysorSpecializationMeta {
  id: NysorSpecializationId;
  label: string;
  shortLabel: string;
  description: string;
}

export const NYSOR_SPECIALIZATIONS: readonly NysorSpecializationMeta[] = Object.freeze([
  {
    id: 'graphs',
    label: 'Computational Graphs & IR',
    shortLabel: 'Graphs & IR',
    description: 'Dependency ordering, cycle detection, IR compilation, and graph validation.',
  },
  {
    id: 'dissolvers',
    label: 'Dissolvers & Port Contracts',
    shortLabel: 'Dissolvers',
    description: 'Heterogeneous type bridges, named I/O ports, lossy-conversion guards, and schemas.',
  },
  {
    id: 'parallel',
    label: 'Parallel Execution & Taskflow',
    shortLabel: 'Parallelism',
    description: 'Fan-out/fan-in scheduling, contention analysis, and Taskflow safety.',
  },
  {
    id: 'runtime',
    label: 'Runtime Optimization & Perf',
    shortLabel: 'Runtime & Perf',
    description: 'Memory budgets, profiling, latency benchmarks, and hardware-aware constraints.',
  },
  {
    id: 'packaging',
    label: 'Module Packaging & Tooling',
    shortLabel: 'Packaging',
    description: 'External block manifests, local package identity validation, and developer CLI.',
  },
  {
    id: 'docs_qa',
    label: 'Documentation, Examples & QA',
    shortLabel: 'Docs & QA',
    description: 'Test runs, minimal bug reproductions, newcomer walkthroughs, and reproducible examples.',
  },
]);

export const NYSOR_SPECIALIZATION_BY_ID: Record<NysorSpecializationId, NysorSpecializationMeta> =
  Object.fromEntries(NYSOR_SPECIALIZATIONS.map((s) => [s.id, s])) as Record<
    NysorSpecializationId,
    NysorSpecializationMeta
  >;

export const NYSOR_DIFFICULTY_META: Record<
  NysorQuestDifficulty,
  { label: string; minReward: number; maxReward: number; suggestedRanks: string; description: string }
> = {
  beginner: {
    label: 'Beginner',
    minReward: 20,
    maxReward: 70,
    suggestedRanks: 'Recruit – Initiate',
    description: 'Run tests, reproduce bugs, basic tests, docs, examples, simple investigations.',
  },
  intermediate: {
    label: 'Intermediate',
    minReward: 75,
    maxReward: 160,
    suggestedRanks: 'Initiate – Specialist',
    description: 'Bug fixes, computational blocks, Dissolvers, graph validation, dependency handling, modules.',
  },
  advanced: {
    label: 'Advanced',
    minReward: 165,
    maxReward: 320,
    suggestedRanks: 'Engineer – Principal',
    description: 'Execution optimization, parallel execution, runtime work, architecture, complex subsystems.',
  },
};

export const NYSOR_REVIEW_TIER_META: Record<
  NysorReviewTier,
  { label: string; description: string }
> = {
  peer_and_mod: {
    label: 'Peer specialist or moderator',
    description: 'Verified by an independent moderator, steward, or domain specialist (never self-reviewed).',
  },
  domain_specialist: {
    label: 'Domain specialist required',
    description: 'Requires an independent reviewer with Specialist-level depth (Lv. 2+) in this exact track.',
  },
  maintainer: {
    label: 'Maintainer / Steward review',
    description: 'Core architecture or runtime change requiring independent Steward or platform admin/mod approval.',
  },
};

export interface NysorRoomMeta {
  id: NysorRoomId;
  label: string;
  description: string;
  minReadRank: NysorRankId;
  minPostRank: NysorRankId;
  isPublicReadable: boolean;
}

export const NYSOR_DISCUSSION_ROOMS: readonly NysorRoomMeta[] = Object.freeze([
  {
    id: 'welcome-hearth',
    label: 'Newcomer Hearth',
    description: 'Welcoming space for setup questions, first bug reproductions, and pairing with mentors.',
    minReadRank: 'recruit',
    minPostRank: 'recruit',
    isPublicReadable: true,
  },
  {
    id: 'field-engineering',
    label: 'Engineering Floor',
    description: 'Day-to-day quest coordination, test findings, and practical implementation trade-offs.',
    minReadRank: 'recruit',
    minPostRank: 'initiate',
    isPublicReadable: true,
  },
  {
    id: 'subsystem-craft',
    label: 'Deep Subsystem Craft',
    description: 'Focused debates on graphs, Dissolvers, Taskflow scheduling, memory layouts, and packaging.',
    minReadRank: 'recruit',
    minPostRank: 'engineer',
    isPublicReadable: true,
  },
  {
    id: 'architecture-council',
    label: 'Architecture Council',
    description: 'Long-term direction and cross-subsystem RFCs. Readable to everyone for transparency & learning.',
    minReadRank: 'recruit',
    minPostRank: 'architect',
    isPublicReadable: true,
  },
  {
    id: 'steward-notes',
    label: 'Steward Coordination',
    description: 'Sensitive governance, maintainer appointments, and security triage. Restricted access.',
    minReadRank: 'principal',
    minPostRank: 'principal',
    isPublicReadable: false,
  },
]);

export interface NysorProgressionEntry {
  id: string;
  userId: string;
  delta: number;
  specialization: NysorSpecializationId;
  difficulty: NysorQuestDifficulty;
  questId: string;
  submissionId: string;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface SpecializationProgress {
  id: NysorSpecializationId;
  label: string;
  shortLabel: string;
  points: number;
  acceptedQuests: number;
  level: number; // 0..4
  levelLabel: string;
  nextLevelPoints: number;
  progressPercent: number;
}

const SPEC_THRESHOLDS = Object.freeze([
  { level: 0, min: 0, label: 'Unproven' },
  { level: 1, min: 35, label: 'Apprentice' },
  { level: 2, min: 110, label: 'Competent' },
  { level: 3, min: 240, label: 'Specialist' },
  { level: 4, min: 450, label: 'Master' },
]);

export function computeSpecializationProgress(
  entries: readonly NysorProgressionEntry[],
): SpecializationProgress[] {
  const seen = new Set<string>();
  const stats = new Map<NysorSpecializationId, { points: number; count: number }>();
  for (const spec of NYSOR_SPECIALIZATIONS) {
    stats.set(spec.id, { points: 0, count: 0 });
  }

  for (const e of entries) {
    if (!Number.isInteger(e.delta) || e.delta <= 0) continue;
    if (seen.has(e.idempotencyKey)) continue;
    seen.add(e.idempotencyKey);
    const cur = stats.get(e.specialization);
    if (cur) {
      cur.points += e.delta;
      cur.count += 1;
    }
  }

  return NYSOR_SPECIALIZATIONS.map((spec) => {
    const s = stats.get(spec.id) ?? { points: 0, count: 0 };
    let current = SPEC_THRESHOLDS[0];
    let next = SPEC_THRESHOLDS[1];
    for (let i = 0; i < SPEC_THRESHOLDS.length; i += 1) {
      if (s.points >= SPEC_THRESHOLDS[i].min) {
        current = SPEC_THRESHOLDS[i];
        next = SPEC_THRESHOLDS[i + 1] ?? { level: 4, min: current.min + 250, label: 'Master' };
      }
    }
    const span = Math.max(1, next.min - current.min);
    const progressPercent =
      s.points >= next.min
        ? 100
        : Math.min(100, Math.max(0, Math.round(((s.points - current.min) / span) * 100)));

    return {
      id: spec.id,
      label: spec.label,
      shortLabel: spec.shortLabel,
      points: s.points,
      acceptedQuests: s.count,
      level: current.level,
      levelLabel: current.label,
      nextLevelPoints: next.min,
      progressPercent,
    };
  });
}

export interface ComputedContributorRank {
  rank: NysorRankTier;
  nextRank: NysorRankTier | null;
  totalPoints: number;
  acceptedQuests: number;
  intermediateOrHigherCount: number;
  advancedCount: number;
  verifiedReviewsCount: number;
  highestSpecializationLevel: number;
  specializations: SpecializationProgress[];
  isMaintainerAppointed: boolean;
  nextRankCriteria: Array<{ label: string; current: string; target: string; met: boolean }>;
  progressPercent: number;
}

export function computeContributorRank(input: {
  entries: readonly NysorProgressionEntry[];
  verifiedReviewsCount: number;
  appointedRank?: NysorRankId | null;
}): ComputedContributorRank {
  const seen = new Set<string>();
  let totalPoints = 0;
  let acceptedQuests = 0;
  let intermediateOrHigherCount = 0;
  let advancedCount = 0;

  for (const e of input.entries) {
    if (!Number.isInteger(e.delta) || e.delta <= 0) continue;
    if (seen.has(e.idempotencyKey)) continue;
    seen.add(e.idempotencyKey);
    totalPoints += e.delta;
    acceptedQuests += 1;
    if (e.difficulty === 'intermediate' || e.difficulty === 'advanced') {
      intermediateOrHigherCount += 1;
    }
    if (e.difficulty === 'advanced') {
      advancedCount += 1;
    }
  }

  const specializations = computeSpecializationProgress(input.entries);
  const highestSpecializationLevel = specializations.reduce((max, s) => Math.max(max, s.level), 0);

  // Automatic progression caps at 'architect'. Principal & Steward ALWAYS require maintainer appointment.
  let earned: NysorRankTier = NYSOR_RANK_TIERS[0];
  for (const tier of NYSOR_RANK_TIERS) {
    if (tier.maintainerAppointedOnly) continue;
    const meetsAll =
      totalPoints >= tier.minPoints &&
      acceptedQuests >= tier.minAcceptedQuests &&
      intermediateOrHigherCount >= tier.minIntermediateOrHigher &&
      advancedCount >= tier.minAdvanced &&
      input.verifiedReviewsCount >= tier.minVerifiedReviews &&
      highestSpecializationLevel >= tier.minSpecializationLevel;
    if (meetsAll && tier.order >= earned.order) {
      earned = tier;
    }
  }

  let isMaintainerAppointed = false;
  if (input.appointedRank && NYSOR_RANK_BY_ID[input.appointedRank].order > earned.order) {
    earned = NYSOR_RANK_BY_ID[input.appointedRank];
    isMaintainerAppointed = true;
  }

  const nextRank =
    earned.order < NYSOR_RANK_TIERS.length - 1 ? NYSOR_RANK_TIERS[earned.order + 1] : null;

  const nextRankCriteria: Array<{ label: string; current: string; target: string; met: boolean }> = [];
  if (nextRank) {
    if (nextRank.minPoints > 0) {
      nextRankCriteria.push({
        label: 'Progression points',
        current: `${totalPoints} NP`,
        target: `${nextRank.minPoints} NP`,
        met: totalPoints >= nextRank.minPoints,
      });
    }
    if (nextRank.minAcceptedQuests > 0) {
      nextRankCriteria.push({
        label: 'Accepted quests',
        current: `${acceptedQuests}`,
        target: `${nextRank.minAcceptedQuests}`,
        met: acceptedQuests >= nextRank.minAcceptedQuests,
      });
    }
    if (nextRank.minIntermediateOrHigher > 0) {
      nextRankCriteria.push({
        label: 'Intermediate+ quests',
        current: `${intermediateOrHigherCount}`,
        target: `${nextRank.minIntermediateOrHigher}`,
        met: intermediateOrHigherCount >= nextRank.minIntermediateOrHigher,
      });
    }
    if (nextRank.minAdvanced > 0) {
      nextRankCriteria.push({
        label: 'Advanced quests',
        current: `${advancedCount}`,
        target: `${nextRank.minAdvanced}`,
        met: advancedCount >= nextRank.minAdvanced,
      });
    }
    if (nextRank.minVerifiedReviews > 0) {
      nextRankCriteria.push({
        label: 'Verified reviews',
        current: `${input.verifiedReviewsCount}`,
        target: `${nextRank.minVerifiedReviews}`,
        met: input.verifiedReviewsCount >= nextRank.minVerifiedReviews,
      });
    }
    if (nextRank.minSpecializationLevel > 0) {
      nextRankCriteria.push({
        label: 'Top specialization level',
        current: `Lv. ${highestSpecializationLevel}`,
        target: `Lv. ${nextRank.minSpecializationLevel}`,
        met: highestSpecializationLevel >= nextRank.minSpecializationLevel,
      });
    }
    if (nextRank.maintainerAppointedOnly) {
      nextRankCriteria.push({
        label: 'Maintainer appointment',
        current: 'Not appointed',
        target: 'Steward nomination required',
        met: false,
      });
    }
  }

  const metCount = nextRankCriteria.filter((c) => c.met).length;
  const progressPercent =
    nextRankCriteria.length === 0 ? 100 : Math.round((metCount / nextRankCriteria.length) * 100);

  return {
    rank: earned,
    nextRank,
    totalPoints,
    acceptedQuests,
    intermediateOrHigherCount,
    advancedCount,
    verifiedReviewsCount: input.verifiedReviewsCount,
    highestSpecializationLevel,
    specializations,
    isMaintainerAppointed,
    nextRankCriteria,
    progressPercent,
  };
}

export function canCreateQuestForDifficulty(
  rankId: NysorRankId,
  difficulty: NysorQuestDifficulty,
  platformRole: 'user' | 'moderator' | 'admin' = 'user',
): { ok: boolean; reason?: string } {
  if (platformRole === 'admin' || platformRole === 'moderator' || rankId === 'steward' || rankId === 'principal') {
    return { ok: true };
  }
  const order = NYSOR_RANK_BY_ID[rankId].order;
  if (difficulty === 'beginner') {
    return order >= NYSOR_RANK_BY_ID.engineer.order
      ? { ok: true }
      : { ok: false, reason: 'Reach Engineer rank to author beginner quests for Recruits and Initiates.' };
  }
  if (difficulty === 'intermediate') {
    return order >= NYSOR_RANK_BY_ID.specialist.order
      ? { ok: true }
      : { ok: false, reason: 'Reach Specialist rank to author intermediate quests.' };
  }
  return order >= NYSOR_RANK_BY_ID.architect.order
    ? { ok: true }
    : { ok: false, reason: 'Reach Architect rank to author advanced quests.' };
}

export function canDecomposeObjective(
  rankId: NysorRankId,
  platformRole: 'user' | 'moderator' | 'admin' = 'user',
): boolean {
  return (
    platformRole === 'admin' ||
    platformRole === 'moderator' ||
    NYSOR_RANK_BY_ID[rankId].order >= NYSOR_RANK_BY_ID.specialist.order
  );
}

export function canReadRoom(
  room: NysorRoomMeta,
  rankId: NysorRankId,
  platformRole: 'user' | 'moderator' | 'admin' = 'user',
): boolean {
  if (room.isPublicReadable) return true;
  if (platformRole === 'admin' || platformRole === 'moderator') return true;
  return NYSOR_RANK_BY_ID[rankId].order >= NYSOR_RANK_BY_ID[room.minReadRank].order;
}

export function canPostInRoom(
  room: NysorRoomMeta,
  rankId: NysorRankId,
  platformRole: 'user' | 'moderator' | 'admin' = 'user',
): { ok: boolean; reason?: string } {
  if (platformRole === 'admin' || platformRole === 'moderator') return { ok: true };
  const needed = NYSOR_RANK_BY_ID[room.minPostRank];
  if (NYSOR_RANK_BY_ID[rankId].order >= needed.order) return { ok: true };
  return {
    ok: false,
    reason: `Posting in ${room.label} unlocks at ${needed.label} rank. Reading remains open where non-sensitive.`,
  };
}

export function canReviewNysorSubmission(input: {
  reviewerUserId: string;
  submitterUserId: string;
  questCreatorUserId: string;
  reviewerRank: NysorRankId;
  reviewerSpecLevel: number; // demonstrated level (0..4) in the quest's exact specialization
  reviewerPlatformRole: 'user' | 'moderator' | 'admin';
  reviewTier: NysorReviewTier;
  currentStatus: NysorSubmissionStatus;
}): { ok: boolean; reason?: string } {
  if (input.currentStatus === 'accepted') {
    return { ok: false, reason: 'This submission has already been accepted and rewarded.' };
  }
  if (input.reviewerUserId === input.submitterUserId) {
    return { ok: false, reason: 'Reviewers cannot verify their own quest submission.' };
  }

  const isPlatformAuthority =
    input.reviewerPlatformRole === 'admin' ||
    input.reviewerPlatformRole === 'moderator' ||
    input.reviewerRank === 'steward';

  // Quest creator cannot unilaterally approve submissions to their own maintainer-tier quest
  if (
    input.reviewerUserId === input.questCreatorUserId &&
    input.reviewTier === 'maintainer' &&
    !isPlatformAuthority
  ) {
    return {
      ok: false,
      reason: 'Maintainer-tier quests require independent Steward or moderator approval.',
    };
  }

  if (isPlatformAuthority) {
    return { ok: true };
  }

  if (input.reviewTier === 'maintainer') {
    return {
      ok: false,
      reason: 'This quest requires a Steward or platform moderator/admin for final verification.',
    };
  }

  // Domain-scoped authority: high rank in one domain NEVER confers review authority in another.
  if (input.reviewerRank === 'recruit' || input.reviewerRank === 'initiate') {
    return {
      ok: false,
      reason: 'Reach Specialist rank (with Lv. 2+ in this specialization) or Steward/moderator role to review.',
    };
  }

  if (NYSOR_RANK_BY_ID[input.reviewerRank].order < NYSOR_RANK_BY_ID.specialist.order) {
    return {
      ok: false,
      reason: 'Peer verification requires Specialist rank or higher with competency in this domain.',
    };
  }

  if (input.reviewerSpecLevel < 2) {
    return {
      ok: false,
      reason:
        'Your rank in another track does not apply here — reach Lv. 2+ (Competent) in this quest’s specialization to review.',
    };
  }

  return { ok: true };
}

export interface NysorLobbyRoomPermission {
  id: NysorRoomId;
  canRead: boolean;
  canPost: { ok: boolean; reason?: string };
}

export interface NysorLobbyPermissions {
  canCreateBeginner: boolean;
  canCreateIntermediate: boolean;
  canCreateAdvanced: boolean;
  canDecompose: boolean;
  rooms: NysorLobbyRoomPermission[];
}

export const DENIED_LOBBY_PERMISSIONS: Readonly<NysorLobbyPermissions> = Object.freeze({
  canCreateBeginner: false,
  canCreateIntermediate: false,
  canCreateAdvanced: false,
  canDecompose: false,
  rooms: [],
});

/**
 * Strictly normalize lobby permissions from API payloads.
 * Always fails closed (false) when permissions or individual flags are missing or malformed.
 */
export function resolveLobbyPermissions(input: unknown): NysorLobbyPermissions {
  if (!input || typeof input !== 'object') {
    return {
      canCreateBeginner: false,
      canCreateIntermediate: false,
      canCreateAdvanced: false,
      canDecompose: false,
      rooms: [],
    };
  }
  const raw = input as Record<string, unknown>;
  const rawRooms = Array.isArray(raw.rooms) ? raw.rooms : [];
  const rooms: NysorLobbyRoomPermission[] = [];
  for (const item of rawRooms) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !NYSOR_DISCUSSION_ROOMS.some((m) => m.id === r.id)) continue;
    const rawCanPost = r.canPost && typeof r.canPost === 'object' ? (r.canPost as Record<string, unknown>) : null;
    rooms.push({
      id: r.id as NysorRoomId,
      canRead: r.canRead === true,
      canPost: {
        ok: rawCanPost?.ok === true,
        reason: typeof rawCanPost?.reason === 'string' ? rawCanPost.reason : undefined,
      },
    });
  }
  return {
    canCreateBeginner: raw.canCreateBeginner === true,
    canCreateIntermediate: raw.canCreateIntermediate === true,
    canCreateAdvanced: raw.canCreateAdvanced === true,
    canDecompose: raw.canDecompose === true,
    rooms,
  };
}

export function canAuthorAnyLobbyQuest(permissions: unknown): boolean {
  const p = resolveLobbyPermissions(permissions);
  return p.canCreateBeginner || p.canCreateIntermediate || p.canCreateAdvanced;
}

export function buildLobbyPermissions(
  rankId: NysorRankId,
  platformRole: 'user' | 'moderator' | 'admin' = 'user',
): NysorLobbyPermissions {
  return {
    canCreateBeginner: canCreateQuestForDifficulty(rankId, 'beginner', platformRole).ok,
    canCreateIntermediate: canCreateQuestForDifficulty(rankId, 'intermediate', platformRole).ok,
    canCreateAdvanced: canCreateQuestForDifficulty(rankId, 'advanced', platformRole).ok,
    canDecompose: canDecomposeObjective(rankId, platformRole),
    rooms: NYSOR_DISCUSSION_ROOMS.map((room) => ({
      id: room.id,
      canRead: canReadRoom(room, rankId, platformRole),
      canPost: canPostInRoom(room, rankId, platformRole),
    })),
  };
}

export function getNysorRankLabel(rankId: unknown): string {
  if (typeof rankId === 'string' && Object.prototype.hasOwnProperty.call(NYSOR_RANK_BY_ID, rankId)) {
    return NYSOR_RANK_BY_ID[rankId as NysorRankId].label;
  }
  return 'Recruit';
}

export function getNysorSpecializationMeta(specId: unknown): NysorSpecializationMeta {
  if (typeof specId === 'string' && Object.prototype.hasOwnProperty.call(NYSOR_SPECIALIZATION_BY_ID, specId)) {
    return NYSOR_SPECIALIZATION_BY_ID[specId as NysorSpecializationId];
  }
  return NYSOR_SPECIALIZATIONS[0];
}

export function normalizeLobbyStringList(value: unknown, maxItems = 8, maxLen = 200): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/\r?\n/)
      : [];
  return items
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().slice(0, maxLen))
    .filter((entry) => entry.length > 0)
    .slice(0, maxItems);
}

