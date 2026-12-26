/**
 * Pure domain constants, validation helpers, lifecycle guards, reward allocation math,
 * and explainable recommendation scoring for the Draftwork Ecosystem.
 * Strictly separated from Draftwork Points (DP), Draftwork Commerce, and progression XP.
 */

export const CHALLENGE_CATEGORIES = [
  { id: 'web_development', label: 'Web development' },
  { id: 'backend', label: 'Backend' },
  { id: 'frontend', label: 'Frontend' },
  { id: 'ai_ml', label: 'AI / ML' },
  { id: 'cybersecurity', label: 'Cybersecurity' },
  { id: 'mobile_development', label: 'Mobile development' },
  { id: 'game_development', label: 'Game development' },
  { id: 'devops', label: 'DevOps' },
  { id: 'hardware_embedded', label: 'Hardware & embedded' },
  { id: 'design_ui_ux', label: 'Design & UI/UX' },
  { id: 'open_source', label: 'Open source' },
  { id: 'research', label: 'Research' },
  { id: 'other', label: 'Other' },
] as const;

export type ChallengeCategory = (typeof CHALLENGE_CATEGORIES)[number]['id'];

export const CHALLENGE_DIFFICULTIES = [
  { id: 'beginner', label: 'Beginner', suggestedMaxPoints: 150 },
  { id: 'intermediate', label: 'Intermediate', suggestedMaxPoints: 400 },
  { id: 'advanced', label: 'Advanced', suggestedMaxPoints: 1000 },
  { id: 'expert', label: 'Expert', suggestedMaxPoints: 2500 },
] as const;

export type ChallengeDifficulty = (typeof CHALLENGE_DIFFICULTIES)[number]['id'];

export type ChallengeStatus =
  | 'draft'
  | 'open'
  | 'in_progress'
  | 'review'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'disputed';

export const CHALLENGE_STATUS_LABELS: Record<ChallengeStatus, string> = {
  draft: 'Draft',
  open: 'Open',
  in_progress: 'In progress',
  review: 'Under review',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  disputed: 'Disputed',
};

export function formatChallengeCategory(category: string | null | undefined): string {
  if (!category) return 'General';
  return CHALLENGE_CATEGORIES.find((c) => c.id === category)?.label ?? category.replace(/_/g, ' ');
}

export type CollaborationType =
  | 'open_source'
  | 'learning'
  | 'startup'
  | 'research'
  | 'hackathon'
  | 'portfolio'
  | 'experimental'
  | 'commercial';

export const COLLABORATION_TYPE_LABELS: Record<CollaborationType, string> = {
  open_source: 'Open source',
  learning: 'Learning project',
  startup: 'Startup',
  research: 'Research',
  hackathon: 'Hackathon',
  portfolio: 'Portfolio project',
  experimental: 'Experimental',
  commercial: 'Commercial',
};

export const COLLABORATION_TYPES: ReadonlyArray<{ id: CollaborationType; label: string }> = (
  Object.entries(COLLABORATION_TYPE_LABELS) as Array<[CollaborationType, string]>
).map(([id, label]) => ({ id, label }));

export const COLLAB_ROLE_KINDS = [
  { id: 'frontend', label: 'Frontend' },
  { id: 'backend', label: 'Backend' },
  { id: 'fullstack', label: 'Full-stack' },
  { id: 'design', label: 'Design & UI/UX' },
  { id: 'devops', label: 'DevOps & Infra' },
  { id: 'ai_ml', label: 'AI / ML' },
  { id: 'systems', label: 'Systems & Graphics' },
  { id: 'mobile', label: 'Mobile' },
  { id: 'qa', label: 'QA & Testing' },
  { id: 'docs', label: 'Technical Writing' },
  { id: 'product', label: 'Product & Ops' },
  { id: 'research', label: 'Research' },
] as const;

export function formatCollabType(value: string | null | undefined): string {
  if (!value) return 'Open source';
  return COLLABORATION_TYPE_LABELS[value as CollaborationType] ?? value.replace(/_/g, ' ');
}

export function formatRoleKind(value: string | null | undefined): string {
  if (!value) return 'Contributor';
  return COLLAB_ROLE_KINDS.find((k) => k.id === value)?.label ?? value.replace(/_/g, ' ');
}

export type GuildRole = 'owner' | 'admin' | 'moderator' | 'recruiter' | 'member';

const GUILD_ROLE_RANK: Record<GuildRole, number> = {
  owner: 5,
  admin: 4,
  moderator: 3,
  recruiter: 2,
  member: 1,
};

export function hasGuildPermission(
  role: string | null | undefined,
  action: 'manage_guild' | 'manage_members' | 'invite' | 'moderate' | 'create_squad' | 'enter_challenge' | 'view_private',
): boolean {
  if (!role || !(role in GUILD_ROLE_RANK)) return false;
  const rank = GUILD_ROLE_RANK[role as GuildRole];
  switch (action) {
    case 'manage_guild':
      return rank >= GUILD_ROLE_RANK.admin;
    case 'manage_members':
      return rank >= GUILD_ROLE_RANK.admin;
    case 'moderate':
      return rank >= GUILD_ROLE_RANK.moderator;
    case 'invite':
      return rank >= GUILD_ROLE_RANK.recruiter;
    case 'create_squad':
      return rank >= GUILD_ROLE_RANK.admin;
    case 'enter_challenge':
      return rank >= GUILD_ROLE_RANK.moderator;
    case 'view_private':
      return rank >= GUILD_ROLE_RANK.member;
  }
}

const ALLOWED_CHALLENGE_TRANSITIONS: Record<ChallengeStatus, readonly ChallengeStatus[]> = {
  draft: ['open', 'cancelled'],
  open: ['in_progress', 'review', 'completed', 'cancelled', 'expired', 'disputed'],
  in_progress: ['review', 'completed', 'cancelled', 'expired', 'disputed'],
  review: ['in_progress', 'completed', 'cancelled', 'disputed'],
  completed: ['disputed'],
  cancelled: [],
  expired: ['review', 'cancelled'],
  disputed: ['review', 'completed', 'cancelled'],
};

export function canTransitionChallengeStatus(
  from: ChallengeStatus,
  to: ChallengeStatus,
  isAdmin = false,
): boolean {
  if (from === to) return true;
  if (isAdmin && (to === 'disputed' || to === 'cancelled' || to === 'review' || to === 'open')) {
    return true;
  }
  return ALLOWED_CHALLENGE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canCreatorSubmitToChallenge(creatorUserId: string, actorUserId: string): boolean {
  return creatorUserId !== actorUserId;
}

export interface RewardAllocationInput {
  userId?: string;
  username?: string;
  points: number;
  note?: string;
}

export function validateRewardAllocation(
  totalPoints: number,
  allocations: RewardAllocationInput[],
): { ok: true; total: number } | { ok: false; error: string } {
  if (!Number.isInteger(totalPoints) || totalPoints < 0 || totalPoints > 10000) {
    return { ok: false, error: 'Awarded points must be an integer between 0 and 10,000.' };
  }
  if (allocations.length === 0) {
    return { ok: true, total: totalPoints };
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const item of allocations) {
    const key = (item.userId || item.username || '').trim().toLowerCase();
    if (!key) return { ok: false, error: 'Every reward allocation entry must identify a user.' };
    if (seen.has(key)) return { ok: false, error: `Duplicate reward allocation for "${key}".` };
    seen.add(key);
    if (!Number.isInteger(item.points) || item.points <= 0) {
      return { ok: false, error: 'Allocated points must be positive integers.' };
    }
    sum += item.points;
  }
  if (sum !== totalPoints) {
    return {
      ok: false,
      error: `Allocation sum (${sum}) must equal total awarded points (${totalPoints}).`,
    };
  }
  return { ok: true, total: sum };
}

export function computeChallengeCategoryLabel(category: string): string {
  return CHALLENGE_CATEGORIES.find((c) => c.id === category)?.label ?? category.replace(/_/g, ' ');
}

export function normalizeSkillTokens(raw: string[] | undefined | null): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = String(item ?? '').trim().slice(0, 48);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 20) break;
  }
  return out;
}

export interface ExplainableMatch {
  score: number;
  matchedSkills: string[];
  reasons: string[];
}

export function computeExplainableSkillMatch(
  userSkills: string[],
  targetSkills: string[],
  extras: {
    availability?: string | null;
    starsCount?: number;
    rewardPoints?: number;
    verifiedCount?: number;
  } = {},
): ExplainableMatch {
  const userSet = new Map<string, string>();
  for (const s of userSkills) {
    const k = s.trim().toLowerCase();
    if (k) userSet.set(k, s.trim());
  }
  const matchedSkills: string[] = [];
  for (const ts of targetSkills) {
    const k = ts.trim().toLowerCase();
    if (k && userSet.has(k) && !matchedSkills.some((m) => m.toLowerCase() === k)) {
      matchedSkills.push(userSet.get(k) ?? ts.trim());
    }
  }
  const reasons: string[] = [];
  let score = 0;

  if (matchedSkills.length > 0) {
    score += matchedSkills.length * 25;
    reasons.push(`Matches ${matchedSkills.length} of your skills (${matchedSkills.slice(0, 3).join(', ')})`);
  }
  if (extras.availability === 'open') {
    score += 10;
    reasons.push('Currently open for new opportunities');
  }
  if (extras.verifiedCount && extras.verifiedCount > 0) {
    score += Math.min(20, extras.verifiedCount * 5);
    reasons.push(`${extras.verifiedCount} verified contribution${extras.verifiedCount === 1 ? '' : 's'}`);
  }
  if (extras.starsCount && extras.starsCount > 0) {
    score += Math.min(15, extras.starsCount * 2);
    reasons.push(`${extras.starsCount} community star${extras.starsCount === 1 ? '' : 's'}`);
  }
  if (extras.rewardPoints && extras.rewardPoints >= 200) {
    score += 5;
    reasons.push(`Offers ${extras.rewardPoints} reputation points`);
  }
  if (reasons.length === 0) {
    reasons.push('Recently active in the Draftwork community');
  }

  return { score, matchedSkills, reasons };
}

export function slugifyEcosystemTitle(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return base || 'item';
}

export function isValidOptionalHttpUrl(raw: unknown): raw is string | null | undefined {
  if (raw === undefined || raw === null || raw === '') return true;
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export const PROFESSIONAL_REPUTATION_RULES = [
  'Draftwork Professional Reputation (PR) is strictly separate from Draftwork Points (DP), Draftwork Commerce, and progression XP.',
  'Solvers earn reputation points only when a challenge creator accepts or awards a validated submission.',
  'Challenge creators earn 25 reputation points once when their published challenge receives its first accepted solution.',
  'Collaborators earn 20 reputation points when accepted onto an open project role; project owners earn 15 points when building a team.',
  'Guild founders earn 20 reputation points when establishing a persistent guild.',
  'Community stars improve discovery and never directly award reputation points.',
  'Every ledger record is append-only with idempotency protection. Fraudulent awards are reversed using an audited compensating entry.',
] as const;
