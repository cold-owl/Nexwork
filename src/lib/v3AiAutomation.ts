import { sha256Hex } from './phase5.ts';

export interface AiCapabilitySpec {
  id: string;
  label: string;
  group: 'Project Planning' | 'Documentation & Decisions' | 'Discovery & Onboarding' | 'Review & Summaries';
  description: string;
  requiresProjectContext: boolean;
  reviewRequired: true;
  maxRequestsPerHour: number;
}

/**
 * All 20 Draftwork AI-assisted engineering capabilities.
 * Provider-independent: executes strictly server-side when AI_PROVIDER + AI_API_KEY
 * are configured and the user authorizes context transmission. Never invents output.
 */
export const AI_CAPABILITY_REGISTRY: AiCapabilitySpec[] = [
  { id: 'idea_refinement', label: 'Idea Refinement Assistant', group: 'Project Planning', description: 'Tighten scope, target users, and initial thesis.', requiresProjectContext: false, reviewRequired: true, maxRequestsPerHour: 12 },
  { id: 'problem_statement', label: 'Problem-Statement Improvement', group: 'Project Planning', description: 'Clarify the core engineering problem and constraints.', requiresProjectContext: false, reviewRequired: true, maxRequestsPerHour: 12 },
  { id: 'project_description', label: 'Project Description Drafting', group: 'Project Planning', description: 'Draft clear README-ready project summaries.', requiresProjectContext: false, reviewRequired: true, maxRequestsPerHour: 12 },
  { id: 'readiness_recs', label: 'Project Readiness Recommendations', group: 'Project Planning', description: 'Suggest missing goals, license, or starter tasks.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'task_breakdown', label: 'Task Breakdown from Goals', group: 'Project Planning', description: 'Propose scoped engineering tasks for human review.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'suggested_milestones', label: 'Suggested Milestones', group: 'Project Planning', description: 'Outline ordered milestones without inventing dates.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'suggested_roles', label: 'Skills & Contributor Roles', group: 'Project Planning', description: 'Recommend roles and skill labels needed next.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'docs_drafting', label: 'Documentation Drafting', group: 'Documentation & Decisions', description: 'Draft setup guides and API reference skeletons.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'rfc_proposal', label: 'Technical Proposal (RFC) Draft', group: 'Documentation & Decisions', description: 'Structure motivation, design, and trade-offs.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 8 },
  { id: 'architecture_explain', label: 'Architecture Explanation', group: 'Documentation & Decisions', description: 'Explain component boundaries from authorized docs.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'adr_comparison', label: 'Technical Decision Comparison', group: 'Documentation & Decisions', description: 'Compare alternatives across cost, risk, and ops.', requiresProjectContext: false, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'changelog_draft', label: 'Changelog Draft Assistant', group: 'Documentation & Decisions', description: 'Draft release notes from completed tasks.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'nl_search', label: 'Natural-Language Project Search', group: 'Discovery & Onboarding', description: 'Translate plain-English queries to structured filters.', requiresProjectContext: false, reviewRequired: true, maxRequestsPerHour: 20 },
  { id: 'match_explanation', label: 'Contributor Match Explanation', group: 'Discovery & Onboarding', description: 'Explain declared skill alignment transparently.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 15 },
  { id: 'beginner_task_explain', label: 'Beginner Task Explanation', group: 'Discovery & Onboarding', description: 'Unpack jargon and prerequisite steps for newcomers.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 15 },
  { id: 'onboarding_assistant', label: 'Contributor Onboarding Guide', group: 'Discovery & Onboarding', description: 'Tailor first-week steps from project checklist.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'discussion_summary', label: 'Discussion Summarization', group: 'Review & Summaries', description: 'Condense long threads into decisions & open questions.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'doc_summary', label: 'Long-Document Summarization', group: 'Review & Summaries', description: 'Summarize specs and RFCs into key takeaways.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 10 },
  { id: 'project_health', label: 'Project Health Insights', group: 'Review & Summaries', description: 'Highlight stale tasks, open reviews, or doc gaps.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 8 },
  { id: 'knowledge_qa', label: 'Project Knowledge Assistant', group: 'Review & Summaries', description: 'Answer questions grounded only in authorized docs.', requiresProjectContext: true, reviewRequired: true, maxRequestsPerHour: 15 },
];

export const AI_SAFEGUARDS = [
  'Never invents verified contributions, reviews, or permissions.',
  'All generated drafts require explicit human review before publishing.',
  'Private project documents are never sent to an external provider without user authorization.',
  'Rate limits and usage metering apply per account and capability.',
] as const;

export const ALLOWED_API_KEY_SCOPES = [
  'read:projects',
  'read:tasks',
  'read:community',
  'read:profile',
  'write:tasks',
  'write:docs',
] as const;

export type ApiKeyScope = (typeof ALLOWED_API_KEY_SCOPES)[number];

/**
 * Generates a scoped API key returning plaintext ONCE alongside its prefix and SHA-256 hash.
 * Only `keyPrefix` and `keyHash` should ever be stored in D1/Express.
 */
export async function generateScopedApiKey(): Promise<{
  plaintextKey: string;
  keyPrefix: string;
  keyHash: string;
}> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const plaintextKey = `dw_live_${body}`;
  const keyPrefix = plaintextKey.slice(0, 14);
  const keyHash = await sha256Hex(plaintextKey);
  return { plaintextKey, keyPrefix, keyHash };
}

export function computeWebhookBackoffSeconds(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(attempt, 8));
  return Math.min(3600, Math.pow(2, safeAttempt) * 15);
}

export function simulateAutomationDryRun(rule: {
  name: string;
  triggerEvent: string;
  actionType: string;
  isEnabled: boolean;
  requireConfirmation: boolean;
}): { wouldExecute: boolean; summary: string } {
  return {
    wouldExecute: rule.isEnabled,
    summary: rule.isEnabled
      ? `[Dry run] Rule "${rule.name}" would execute "${rule.actionType}" on "${rule.triggerEvent}"${rule.requireConfirmation ? ' after maintainer confirmation.' : ' automatically.'}`
      : `[Dry run] Rule "${rule.name}" is currently disabled and would be skipped.`,
  };
}
