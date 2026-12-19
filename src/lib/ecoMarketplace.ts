/**
 * Shared marketplace, hiring pipeline, project contract, freelance service order,
 * payment-readiness, eligibility, and fraud-prevention rules.
 *
 * Keeps Employment, Project Contracts, and Freelance Services strictly distinct
 * while reusing shared user identities and organization permissions.
 */

export type EmploymentOpportunityType =
  | 'full_time'
  | 'part_time'
  | 'internship'
  | 'fixed_term_contract'
  | 'project_contract'
  | 'freelance_assignment'
  | 'research_collaboration'
  | 'mentorship_learning';

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentOpportunityType, string> = {
  full_time: 'Full-time employment',
  part_time: 'Part-time employment',
  internship: 'Internship',
  fixed_term_contract: 'Fixed-duration contract',
  project_contract: 'Project-based contract',
  freelance_assignment: 'Freelance assignment',
  research_collaboration: 'Research collaboration',
  mentorship_learning: 'Mentorship & learning',
};

export type HiringPipelineStage =
  | 'received'
  | 'under_review'
  | 'shortlisted'
  | 'interview'
  | 'assessment'
  | 'offer'
  | 'accepted'
  | 'rejected'
  | 'withdrawn';

export const HIRING_STAGE_LABELS: Record<HiringPipelineStage, string> = {
  received: 'Application received',
  under_review: 'Under review',
  shortlisted: 'Shortlisted',
  interview: 'Interview',
  assessment: 'Assessment',
  offer: 'Offer',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

const HIRING_ALLOWED_TRANSITIONS: Record<HiringPipelineStage, HiringPipelineStage[]> = {
  received: ['under_review', 'shortlisted', 'rejected', 'withdrawn'],
  under_review: ['shortlisted', 'interview', 'assessment', 'rejected', 'withdrawn'],
  shortlisted: ['interview', 'assessment', 'offer', 'rejected', 'withdrawn'],
  interview: ['assessment', 'offer', 'rejected', 'withdrawn'],
  assessment: ['interview', 'offer', 'rejected', 'withdrawn'],
  offer: ['accepted', 'rejected', 'withdrawn'],
  accepted: [],
  rejected: ['under_review'],
  withdrawn: [],
};

export function canTransitionHiringStage(
  from: HiringPipelineStage,
  to: HiringPipelineStage
): boolean {
  if (from === to) return true;
  return HIRING_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export type ServiceCategory =
  | 'web_development'
  | 'mobile_development'
  | 'python_automation'
  | 'backend_apis'
  | 'ai_ml'
  | 'ui_ux_design'
  | 'architecture_docs'
  | 'code_review_bugs'
  | 'devops_deployment'
  | 'hardware_electronics';

export const SERVICE_CATEGORY_LABELS: Record<ServiceCategory, string> = {
  web_development: 'Web & React apps',
  mobile_development: 'Android & mobile apps',
  python_automation: 'Python & automation',
  backend_apis: 'APIs & backend systems',
  ai_ml: 'AI & machine learning',
  ui_ux_design: 'UI/UX & prototypes',
  architecture_docs: 'Architecture & technical docs',
  code_review_bugs: 'Code review & bug fixes',
  devops_deployment: 'Deployment & DevOps',
  hardware_electronics: 'Electronics & hardware',
};

export type PackageTier = 'basic' | 'standard' | 'premium';

export type ServiceOrderStatus =
  | 'requested'
  | 'offer_sent'
  | 'confirmed'
  | 'requirements_submitted'
  | 'in_progress'
  | 'delivered'
  | 'revision_requested'
  | 'completed'
  | 'cancelled'
  | 'disputed';

export const ORDER_STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  requested: 'Requested',
  offer_sent: 'Custom offer sent',
  confirmed: 'Terms confirmed',
  requirements_submitted: 'Requirements submitted',
  in_progress: 'In progress',
  delivered: 'Delivered',
  revision_requested: 'Revision requested',
  completed: 'Completed',
  cancelled: 'Cancelled',
  disputed: 'Disputed',
};

const ORDER_ALLOWED_TRANSITIONS: Record<ServiceOrderStatus, ServiceOrderStatus[]> = {
  requested: ['offer_sent', 'confirmed', 'cancelled'],
  offer_sent: ['confirmed', 'cancelled'],
  confirmed: ['requirements_submitted', 'in_progress', 'cancelled'],
  requirements_submitted: ['in_progress', 'cancelled', 'disputed'],
  in_progress: ['delivered', 'cancelled', 'disputed'],
  delivered: ['revision_requested', 'completed', 'disputed'],
  revision_requested: ['delivered', 'cancelled', 'disputed'],
  completed: ['disputed'],
  cancelled: [],
  disputed: ['completed', 'cancelled'],
};

export function canTransitionOrderStatus(
  from: ServiceOrderStatus,
  to: ServiceOrderStatus
): boolean {
  if (from === to) return false;
  return ORDER_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface OrderFeeBreakdown {
  currency: string;
  subtotalCents: number;
  platformFeeCents: number;
  totalCents: number;
  sellerNetCents: number;
  feePercent: number;
}

/**
 * Computes transparent fee breakdown for display purposes only.
 * Never collects funds or stores card data in the application database.
 */
export function calculateOrderBreakdown(
  subtotalCents: number,
  currency = 'USD',
  feePercent = 0
): OrderFeeBreakdown {
  const cleanSubtotal = Math.max(0, Math.round(subtotalCents));
  const cleanFeePct = Math.max(0, Math.min(30, feePercent));
  const platformFeeCents = Math.round((cleanSubtotal * cleanFeePct) / 100);
  return {
    currency: currency.toUpperCase(),
    subtotalCents: cleanSubtotal,
    platformFeeCents,
    totalCents: cleanSubtotal,
    sellerNetCents: Math.max(0, cleanSubtotal - platformFeeCents),
    feePercent: cleanFeePct,
  };
}

export function formatMoneyCents(cents: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
  } catch {
    return `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;
  }
}

export interface PaymentAdapterStatus {
  configured: boolean;
  provider: string | null;
  mode: 'unconfigured' | 'sandbox' | 'live';
  escrowSupported: false;
  cardStorageAllowed: false;
  message: string;
}

export function validateReviewEligibility(input: {
  orderStatus: ServiceOrderStatus;
  reviewerUserId: string;
  buyerUserId: string;
  sellerUserId: string;
  existingReviewerIds: string[];
}): { ok: boolean; error?: string } {
  if (input.orderStatus !== 'completed') {
    return { ok: false, error: 'Reviews are only allowed for completed transactions.' };
  }
  if (input.buyerUserId === input.sellerUserId) {
    return { ok: false, error: 'Self-reviews are not allowed.' };
  }
  if (input.reviewerUserId !== input.buyerUserId && input.reviewerUserId !== input.sellerUserId) {
    return { ok: false, error: 'Only transaction participants can submit a review.' };
  }
  if (input.existingReviewerIds.includes(input.reviewerUserId)) {
    return { ok: false, error: 'You have already reviewed this completed order.' };
  }
  return { ok: true };
}

export function checkListingSpamSignals(title: string, description: string): string[] {
  const warnings: string[] = [];
  const text = `${title} ${description}`;
  if (/(telegram|whatsapp|dm me off platform|wire transfer|crypto only)/i.test(text)) {
    warnings.push('Avoid asking users to move transactions off-platform.');
  }
  if (title.length >= 12 && title === title.toUpperCase() && /[A-Z]/.test(title)) {
    warnings.push('Avoid all-caps service titles.');
  }
  if (/(guaranteed #1|100% pass interview|fake review)/i.test(text)) {
    warnings.push('Listing contains prohibited or misleading claims.');
  }
  return warnings;
}

export function checkMarketplaceEligibility(declaration: {
  isAdult18Plus: boolean;
  jurisdictionCountry: string;
  acceptedMarketplaceTerms: boolean;
} | null | undefined): { eligible: boolean; reason?: string } {
  if (!declaration) {
    return {
      eligible: false,
      reason: 'Confirm age eligibility (18+) and marketplace terms before entering paid contracts or service orders.',
    };
  }
  if (!declaration.isAdult18Plus) {
    return {
      eligible: false,
      reason: 'Paid marketplace transactions require legal majority (18+ in most jurisdictions). Free collaboration and learning remain available.',
    };
  }
  if (!declaration.acceptedMarketplaceTerms || !declaration.jurisdictionCountry.trim()) {
    return {
      eligible: false,
      reason: 'Specify your jurisdiction country and accept marketplace terms first.',
    };
  }
  return { eligible: true };
}
