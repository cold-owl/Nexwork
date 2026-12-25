/**
 * Draftwork Gaming domain contracts.
 *
 * Pure, dependency-free rules enforcing strict separation between:
 * - Gaming XP: mission progression, levels, seasonal & contextual leaderboards ONLY
 * - Draftwork Points (DP): sole spendable in-platform currency (awarded via dpService)
 * - Professional Reputation (PR): separate verified evidence history
 * - Achievements: separate specific accomplishments
 *
 * Gaming XP is NEVER redeemable as cash, cannot be purchased, and NEVER determines reputation.
 */

export type MissionTrack = 'engineering' | 'nysor' | 'team' | 'community' | 'seasonal';
export type MissionDifficulty = 'starter' | 'intermediate' | 'advanced' | 'research';
export type SubmissionStatus = 'submitted' | 'accepted' | 'changes_requested' | 'rejected';

export const MISSION_TRACK_META: Record<
  MissionTrack,
  { label: string; description: string }
> = {
  engineering: {
    label: 'Engineering challenges',
    description: 'Scoped debugging, performance, architecture, and reliability missions.',
  },
  nysor: {
    label: 'Nysor missions',
    description: 'Independent computational graph, Dissolver, testing, and documentation challenges for cold-owl/project-nysor.',
  },
  team: {
    label: 'Team missions',
    description: 'Collaborative multi-role builds where teams divide work and submit together.',
  },
  community: {
    label: 'Community & helping',
    description: 'Mentoring newcomers, reviewing work, and sharing reproducible examples.',
  },
  seasonal: {
    label: 'Seasonal activities',
    description: 'Time-bounded build sprints and open-source contribution events.',
  },
};

export const MISSION_DIFFICULTY_META: Record<
  MissionDifficulty,
  { label: string; maxSuggestedPoints: number }
> = {
  starter: { label: 'Starter', maxSuggestedPoints: 60 },
  intermediate: { label: 'Intermediate', maxSuggestedPoints: 140 },
  advanced: { label: 'Advanced', maxSuggestedPoints: 260 },
  research: { label: 'Research', maxSuggestedPoints: 350 },
};

export const GAMING_SEPARATION_INVARIANTS = Object.freeze({
  redeemableAsCash: false as const,
  convertsToCredits: false as const,
  affectsProfessionalReputation: false as const,
  purchasableWithCredits: false as const,
  purchasableWithMoney: false as const,
  currentSeasonId: 'season-2026-q4',
  currentSeasonLabel: 'Season 2026 Q4 — Open Graph Foundations',
});

export interface GamingPointEntry {
  id: string;
  userId: string;
  delta: number;
  track: MissionTrack;
  seasonId: string;
  missionId: string;
  submissionId: string;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface PlayerProgression {
  totalPoints: number;
  seasonPoints: number;
  level: number;
  levelTitle: string;
  currentLevelMinPoints: number;
  nextLevelPoints: number;
  progressPercent: number;
  pointsByTrack: Record<MissionTrack, number>;
}

const LEVEL_THRESHOLDS: readonly { level: number; minPoints: number; title: string }[] = Object.freeze([
  { level: 1, minPoints: 0, title: 'Newcomer' },
  { level: 2, minPoints: 100, title: 'Explorer' },
  { level: 3, minPoints: 250, title: 'Contributor' },
  { level: 4, minPoints: 450, title: 'Builder' },
  { level: 5, minPoints: 750, title: 'Specialist' },
  { level: 6, minPoints: 1150, title: 'Architect' },
  { level: 7, minPoints: 1650, title: 'Maintainer' },
  { level: 8, minPoints: 2300, title: 'Fellow' },
]);

export function computePlayerProgression(
  entries: readonly GamingPointEntry[],
  seasonId = GAMING_SEPARATION_INVARIANTS.currentSeasonId,
): PlayerProgression {
  const pointsByTrack: Record<MissionTrack, number> = {
    engineering: 0,
    nysor: 0,
    team: 0,
    community: 0,
    seasonal: 0,
  };
  let totalPoints = 0;
  let seasonPoints = 0;
  const seenKeys = new Set<string>();

  for (const e of entries) {
    if (!Number.isInteger(e.delta) || e.delta <= 0) continue;
    if (seenKeys.has(e.idempotencyKey)) continue;
    seenKeys.add(e.idempotencyKey);
    totalPoints += e.delta;
    pointsByTrack[e.track] = (pointsByTrack[e.track] ?? 0) + e.delta;
    if (e.seasonId === seasonId) {
      seasonPoints += e.delta;
    }
  }

  let current = LEVEL_THRESHOLDS[0];
  let next = LEVEL_THRESHOLDS[1];
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i += 1) {
    if (totalPoints >= LEVEL_THRESHOLDS[i].minPoints) {
      current = LEVEL_THRESHOLDS[i];
      next = LEVEL_THRESHOLDS[i + 1] ?? {
        level: current.level + 1,
        minPoints: current.minPoints + 800,
        title: current.title,
      };
    }
  }

  const span = Math.max(1, next.minPoints - current.minPoints);
  const progressPercent =
    totalPoints >= next.minPoints
      ? 100
      : Math.min(100, Math.max(0, Math.round(((totalPoints - current.minPoints) / span) * 100)));

  return {
    totalPoints,
    seasonPoints,
    level: current.level,
    levelTitle: current.title,
    currentLevelMinPoints: current.minPoints,
    nextLevelPoints: next.minPoints,
    progressPercent,
    pointsByTrack,
  };
}

export interface GamingAchievement {
  id: string;
  title: string;
  requirement: string;
  earned: boolean;
  progress: string;
}

export function evaluateGamingAchievements(input: {
  acceptedSubmissions: number;
  acceptedNysorSubmissions: number;
  teamMissionsJoined: number;
  totalPoints: number;
  level: number;
}): GamingAchievement[] {
  return [
    {
      id: 'first_mission_cleared',
      title: 'First mission completed',
      requirement: 'Have 1 mission submission reviewed and accepted.',
      earned: input.acceptedSubmissions >= 1,
      progress: `${Math.min(input.acceptedSubmissions, 1)} / 1 accepted`,
    },
    {
      id: 'nysor_graph_explorer',
      title: 'Nysor mission contributor',
      requirement: 'Complete 1 accepted Nysor computational or documentation mission.',
      earned: input.acceptedNysorSubmissions >= 1,
      progress: `${Math.min(input.acceptedNysorSubmissions, 1)} / 1 Nysor missions`,
    },
    {
      id: 'team_player',
      title: 'Cooperative builder',
      requirement: 'Join at least 1 collaborative team mission.',
      earned: input.teamMissionsJoined >= 1,
      progress: `${Math.min(input.teamMissionsJoined, 1)} / 1 team missions`,
    },
    {
      id: 'season_momentum',
      title: 'Consistent challenger',
      requirement: 'Complete 3 accepted missions across any track.',
      earned: input.acceptedSubmissions >= 3,
      progress: `${Math.min(input.acceptedSubmissions, 3)} / 3 accepted`,
    },
    {
      id: 'level_three_builder',
      title: 'Reached Level 3 — Contributor',
      requirement: 'Accumulate 250 Gaming XP through verified mission completions.',
      earned: input.level >= 3,
      progress: `${input.totalPoints} / 250 XP`,
    },
  ];
}

export function canReviewMissionSubmission(input: {
  reviewerUserId: string;
  submitterUserId: string;
  reviewerRole: 'user' | 'moderator' | 'admin';
  currentStatus: SubmissionStatus;
}): { ok: boolean; reason?: string } {
  if (input.reviewerRole !== 'moderator' && input.reviewerRole !== 'admin') {
    return {
      ok: false,
      reason: 'Only moderators or administrators can verify mission submissions and award progression XP.',
    };
  }
  if (input.reviewerUserId === input.submitterUserId) {
    return { ok: false, reason: 'Reviewers cannot verify their own mission submission.' };
  }
  if (input.currentStatus === 'accepted') {
    return { ok: false, reason: 'This submission has already been accepted and rewarded.' };
  }
  return { ok: true };
}
