export type OrganizationRole = 'owner' | 'admin' | 'member';
export type OrganizationType = 'research_group' | 'student_org' | 'open_source' | 'startup' | 'engineering_team';
export type CompensationType = 'paid' | 'stipend' | 'equity' | 'unpaid_open_source' | 'academic_credit';
export type OpportunityStatus = 'draft' | 'published' | 'paused' | 'closed' | 'archived';
export type ApplicationStatus = 'submitted' | 'reviewing' | 'interview' | 'accepted' | 'declined' | 'withdrawn';

export const ORG_TYPE_LABELS: Record<OrganizationType, string> = {
  research_group: 'Research Group',
  student_org: 'Student Organization',
  open_source: 'Open-Source Community',
  startup: 'Startup',
  engineering_team: 'Engineering Team',
};

export const COMPENSATION_LABELS: Record<CompensationType, string> = {
  paid: 'Paid (transparent range)',
  stipend: 'Stipend / Grant',
  equity: 'Equity-based',
  unpaid_open_source: 'Unpaid / Open Source',
  academic_credit: 'Academic Credit',
};

export function canManageOrganization(role: OrganizationRole | null): boolean {
  return role === 'owner' || role === 'admin';
}

export function canTransferOrgOwnership(role: OrganizationRole | null): boolean {
  return role === 'owner';
}

const ALLOWED_OPP_TRANSITIONS: Record<OpportunityStatus, OpportunityStatus[]> = {
  draft: ['published', 'archived'],
  published: ['paused', 'closed', 'archived'],
  paused: ['published', 'closed', 'archived'],
  closed: ['archived', 'published'],
  archived: [],
};

export function canTransitionOpportunityStatus(from: OpportunityStatus, to: OpportunityStatus): boolean {
  if (from === to) return true;
  return ALLOWED_OPP_TRANSITIONS[from].includes(to);
}

/**
 * Computes transparent, consent-safe matching reasons between declared skills
 * and opportunity requirements. Never infers sensitive attributes.
 */
export function explainTalentMatch(input: {
  requiredSkills: string[];
  declaredSkills: string[];
  verifiedContributionCount: number;
}): { score: number; matchedSkills: string[]; explanation: string } {
  const req = input.requiredSkills.map((s) => s.trim().toLowerCase()).filter(Boolean);
  const declared = new Set(input.declaredSkills.map((s) => s.trim().toLowerCase()));
  const matched = req.filter((skill) => declared.has(skill));
  const verifiedBonus = input.verifiedContributionCount > 0 ? 1 : 0;
  const score = matched.length * 10 + verifiedBonus * 5;
  const reasons: string[] = [];
  if (matched.length > 0) {
    reasons.push(`Matches declared skills: ${matched.join(', ')}`);
  }
  if (input.verifiedContributionCount > 0) {
    reasons.push(`${input.verifiedContributionCount} verified contribution${input.verifiedContributionCount === 1 ? '' : 's'} on Draftwork`);
  } else {
    reasons.push('Skills are self-reported (no verified contributions yet)');
  }
  return {
    score,
    matchedSkills: matched,
    explanation: reasons.join(' · '),
  };
}
