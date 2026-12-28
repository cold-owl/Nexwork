import crypto from 'node:crypto';
import type express from 'express';
import { z } from 'zod';
import {
  buildProviderProfileUrl,
  buildUnifiedReputation,
  canUserSetVerificationStatus,
  EXTERNAL_PROVIDER_REGISTRY,
  findProviderSpec,
  VERIFICATION_TIER_META,
  type AchievementVerificationStatus,
} from '../src/lib/ecoProviders.ts';
import {
  calculateOrderBreakdown,
  canTransitionHiringStage,
  canTransitionOrderStatus,
  checkListingSpamSignals,
  checkMarketplaceEligibility,
  EMPLOYMENT_TYPE_LABELS,
  HIRING_STAGE_LABELS,
  SERVICE_CATEGORY_LABELS,
  validateReviewEligibility,
  type EmploymentOpportunityType,
  type HiringPipelineStage,
  type PackageTier,
  type PaymentAdapterStatus,
  type ServiceCategory,
  type ServiceOrderStatus,
} from '../src/lib/ecoMarketplace.ts';
import { isSafeHttpUrl } from '../src/lib/validation.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';

// --- Records ---
interface PortfolioProfile {
  userId: string;
  headline: string;
  introduction: string;
  specialties: string[];
  featuredProjectSlugs: string[];
  pinnedContributionIds: string[];
  sectionOrder: string[];
  hiddenSections: string[];
  contactPreferences: 'on_platform_only' | 'email_visible' | 'paused';
  isPublic: boolean;
  updatedAt: string;
}

interface CaseStudyRecord {
  id: string;
  userId: string;
  slug: string;
  title: string;
  projectSlug: string | null;
  projectContext: string;
  problemStatement: string;
  contributionSummary: string;
  individualResponsibilities: string;
  technologies: string[];
  technicalApproach: string;
  measurableOutcomes: string;
  collaborators: string[];
  evidenceUrls: string[];
  mediaUrls: string[];
  verificationStatus: AchievementVerificationStatus;
  isPublic: boolean;
  isFeatured: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ExperienceRecord {
  id: string;
  userId: string;
  roleTitle: string;
  organizationName: string;
  employmentType: string;
  startDate: string;
  endDate: string | null;
  summary: string;
  isPublic: boolean;
  sourceOrderId?: string;
}

interface EducationRecord {
  id: string;
  userId: string;
  institution: string;
  program: string;
  graduationYear: string | null;
  notes: string;
  isPublic: boolean;
}

interface AwardRecord {
  id: string;
  userId: string;
  title: string;
  issuer: string;
  issuedDate: string | null;
  evidenceUrl: string | null;
  kind: 'award' | 'certification';
  isPublic: boolean;
}

interface RecommendationRecord {
  id: string;
  recipientUserId: string;
  authorUserId: string;
  authorUsername: string;
  authorDisplayName: string;
  relationship: string;
  body: string;
  isPublic: boolean;
  createdAt: string;
}

interface ProviderConnection {
  id: string;
  userId: string;
  providerId: string;
  externalHandle: string;
  profileUrl: string;
  integrationMode: string;
  connectionStatus: 'connected' | 'sync_error' | 'disconnected';
  grantedScopes: string[];
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ExternalAchievement {
  id: string;
  userId: string;
  connectionId: string | null;
  providerId: string;
  externalId: string | null;
  externalHandle: string;
  title: string;
  metricLabel: string;
  metricValue: string;
  awardOrRank: string | null;
  evidenceUrl: string | null;
  verificationStatus: AchievementVerificationStatus;
  verificationMethod: string;
  isPublic: boolean;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RecruiterAccessControl {
  userId: string;
  discoverableToRecruiters: boolean;
  allowContactRequests: boolean;
  allowedSections: string[];
  preferredOpportunityTypes: EmploymentOpportunityType[];
  updatedAt: string;
}

interface HiringJobRecord {
  id: string;
  ownerUserId: string;
  organizationName: string;
  title: string;
  opportunityType: EmploymentOpportunityType;
  location: string;
  remoteEligible: boolean;
  compensationSummary: string;
  description: string;
  requiredSkills: string[];
  status: 'open' | 'paused' | 'closed';
  createdAt: string;
}

interface HiringApplicationRecord {
  id: string;
  jobId: string;
  applicantUserId: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  stage: HiringPipelineStage;
  createdAt: string;
  updatedAt: string;
}

interface HiringShortlistRecord {
  id: string;
  orgKey: string;
  candidateUserId: string;
  listName: string;
  addedByUserId: string;
  createdAt: string;
}

interface HiringPrivateNote {
  id: string;
  orgKey: string;
  applicationId: string;
  authorUserId: string;
  authorUsername: string;
  noteBody: string;
  createdAt: string;
}

interface RecruiterBlockRecord {
  id: string;
  developerUserId: string;
  blockedUsername: string;
  reason: string;
  createdAt: string;
}

interface ProjectContractRecord {
  id: string;
  clientUserId: string;
  clientUsername: string;
  clientDisplayName: string;
  projectSlug: string | null;
  title: string;
  scopeSummary: string;
  deliverables: string[];
  requiredSkills: string[];
  budgetCents: number;
  currency: string;
  durationLabel: string;
  status: 'open' | 'awarded' | 'in_progress' | 'completed' | 'cancelled';
  awardedUserId: string | null;
  milestones: Array<{
    id: string;
    title: string;
    deliverableNote: string;
    amountCents: number;
    status: 'planned' | 'in_progress' | 'submitted' | 'approved';
  }>;
  applications: Array<{
    id: string;
    applicantUserId: string;
    applicantUsername: string;
    proposal: string;
    proposedBudgetCents: number;
    status: 'submitted' | 'accepted' | 'rejected';
    createdAt: string;
  }>;
  createdAt: string;
}

interface SellerProfileRecord {
  userId: string;
  headline: string;
  specializations: string[];
  availabilityStatus: 'available' | 'limited' | 'unavailable';
  typicalResponseHours: number;
  deliveryPreferences: string;
  isActive: boolean;
  updatedAt: string;
}

interface ServicePackageRecord {
  tier: PackageTier;
  title: string;
  description: string;
  deliverables: string[];
  priceCents: number;
  deliveryDays: number;
  revisionsIncluded: number;
}

interface ServiceListingRecord {
  id: string;
  slug: string;
  sellerUserId: string;
  sellerUsername: string;
  sellerDisplayName: string;
  title: string;
  category: ServiceCategory;
  description: string;
  deliverables: string[];
  technologies: string[];
  tags: string[];
  portfolioProjectSlugs: string[];
  buyerRequirements: string;
  startingPriceCents: number;
  currency: string;
  deliveryDays: number;
  revisionsIncluded: number;
  packages: ServicePackageRecord[];
  faqs: Array<{ question: string; answer: string }>;
  status: 'draft' | 'published' | 'paused' | 'archived';
  isFeatured: boolean;
  spamWarnings: string[];
  createdAt: string;
  updatedAt: string;
}

interface ServiceOrderRecord {
  id: string;
  serviceId: string | null;
  serviceSlug: string | null;
  packageTier: PackageTier | 'custom';
  buyerUserId: string;
  buyerUsername: string;
  buyerDisplayName: string;
  sellerUserId: string;
  sellerUsername: string;
  sellerDisplayName: string;
  title: string;
  scopeSummary: string;
  buyerRequirements: string;
  priceCents: number;
  currency: string;
  deliveryDays: number;
  revisionsAllowed: number;
  revisionsUsed: number;
  status: ServiceOrderStatus;
  deliveryNote: string;
  deliveryEvidenceUrl: string | null;
  messages: Array<{ id: string; senderUserId: string; senderUsername: string; body: string; createdAt: string }>;
  deliveries: Array<{ id: string; summary: string; evidenceUrl: string | null; roundNumber: number; createdAt: string }>;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ServiceReviewRecord {
  id: string;
  orderId: string;
  serviceId: string | null;
  reviewerUserId: string;
  reviewerUsername: string;
  subjectUserId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

interface EligibilityDeclaration {
  userId: string;
  isAdult18Plus: boolean;
  jurisdictionCountry: string;
  acceptedMarketplaceTerms: boolean;
  declaredAt: string;
}

interface MarketplaceDispute {
  id: string;
  orderId: string | null;
  serviceId: string | null;
  reporterUserId: string;
  reporterUsername: string;
  targetType: 'order' | 'service' | 'buyer' | 'seller' | 'opportunity' | 'achievement' | 'impersonation';
  reason: string;
  evidenceUrl: string | null;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  resolutionNote: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface AttributionDispute {
  id: string;
  requesterUserId: string;
  requesterUsername: string;
  subjectType: 'contribution' | 'case_study' | 'external_achievement' | 'project_role';
  subjectId: string;
  explanation: string;
  evidenceUrl: string | null;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  createdAt: string;
}

function slugify(value: string, fallback = 'item'): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || `${fallback}-${Date.now()}`;
}

function safeUrlList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.map((v) => String(v ?? '').trim()).filter((v) => isSafeHttpUrl(v)).slice(0, 8);
}

const DEFAULT_SECTION_ORDER = [
  'case_studies',
  'projects',
  'contributions',
  'achievements',
  'services',
  'experience',
  'education',
  'awards',
  'recommendations',
];

function getPaymentStatus(): PaymentAdapterStatus {
  const configured = Boolean(process.env.PAYMENT_PROVIDER_KEY);
  return {
    configured,
    provider: configured ? process.env.PAYMENT_PROVIDER ?? 'configured' : null,
    mode: configured ? 'sandbox' : 'unconfigured',
    escrowSupported: false,
    cardStorageAllowed: false,
    message: configured
      ? 'Payment provider sandbox credentials detected. Card details are never stored in Draftwork.'
      : 'No marketplace payment provider is configured yet. Real charges and payouts are disabled until a provider is selected, approved, and configured.',
  };
}

/**
 * Fetches official Codeforces public API user info (with strict timeout).
 * Returns null safely if offline or handle not found — never fabricates data.
 */
async function fetchOfficialCodeforcesProfile(
  handle: string
): Promise<{ rating?: number; maxRating?: number; rank?: string; handle: string } | { error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://codeforces.com/api/user.info?handles=${encodeURIComponent(handle)}`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { error: `Codeforces API responded HTTP ${res.status}.` };
    const json = (await res.json()) as { status?: string; result?: Array<Record<string, unknown>>; comment?: string };
    if (json.status !== 'OK' || !Array.isArray(json.result) || json.result.length === 0) {
      return { error: json.comment ?? 'Handle not found on Codeforces.' };
    }
    const row = json.result[0];
    return {
      handle: String(row.handle ?? handle),
      rating: typeof row.rating === 'number' ? row.rating : undefined,
      maxRating: typeof row.maxRating === 'number' ? row.maxRating : undefined,
      rank: typeof row.rank === 'string' ? row.rank : undefined,
    };
  } catch {
    return { error: 'Codeforces API unreachable right now; saved as publicly linked without fabrication.' };
  } finally {
    clearTimeout(timer);
  }
}

export function registerV4Routes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => PublicUser | null,
  hooks?: { logAudit?: Phase26Handle['logAudit'] }
): void {
  const audit = (
    actor: PublicUser | null,
    projectId: string | null,
    action: string,
    targetType: string,
    targetId: string
  ) => {
    hooks?.logAudit?.(actor, projectId, action, targetType, targetId);
  };

  const isAdminOrMod = (user: PublicUser) => user.platformRole === 'admin' || user.platformRole === 'moderator';

  const resolveViewer = (req: express.Request) =>
    store.resolveSession(req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim());

  // In-memory preview stores mirroring migration 0011
  const portfolios = new Map<string, PortfolioProfile>();
  const caseStudies: CaseStudyRecord[] = [];
  const experiences: ExperienceRecord[] = [];
  const educations: EducationRecord[] = [];
  const awards: AwardRecord[] = [];
  const recommendations: RecommendationRecord[] = [];

  const providerConnections: ProviderConnection[] = [];
  const externalAchievements: ExternalAchievement[] = [];

  const recruiterControls = new Map<string, RecruiterAccessControl>();
  const hiringJobs: HiringJobRecord[] = [];
  const hiringApps: HiringApplicationRecord[] = [];
  const hiringShortlists: HiringShortlistRecord[] = [];
  const hiringNotes: HiringPrivateNote[] = [];
  const recruiterBlocks: RecruiterBlockRecord[] = [];

  const contracts: ProjectContractRecord[] = [];

  const sellerProfiles = new Map<string, SellerProfileRecord>();
  const services: ServiceListingRecord[] = [];
  const savedServices = new Map<string, Set<string>>(); // userId -> Set<serviceId>
  const orders: ServiceOrderRecord[] = [];
  const serviceReviews: ServiceReviewRecord[] = [];

  const eligibilities = new Map<string, EligibilityDeclaration>();
  const disputes: MarketplaceDispute[] = [];
  const attributionDisputes: AttributionDispute[] = [];

  const getOrInitPortfolio = (userId: string): PortfolioProfile =>
    portfolios.get(userId) ?? {
      userId,
      headline: '',
      introduction: '',
      specialties: [],
      featuredProjectSlugs: [],
      pinnedContributionIds: [],
      sectionOrder: [...DEFAULT_SECTION_ORDER],
      hiddenSections: [],
      contactPreferences: 'on_platform_only',
      isPublic: true,
      updatedAt: new Date().toISOString(),
    };

  // --- META & PAYMENTS STATUS ---
  app.get('/api/marketplace/meta', (_req, res) => {
    res.json({
      employmentTypes: EMPLOYMENT_TYPE_LABELS,
      hiringStages: HIRING_STAGE_LABELS,
      serviceCategories: SERVICE_CATEGORY_LABELS,
    });
  });

  app.get('/api/payments/status', (_req, res) => {
    res.json(getPaymentStatus());
  });

  app.get('/api/payments/orders/:orderId/summary', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = orders.find((o) => o.id === req.params.orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.buyerUserId !== user.id && order.sellerUserId !== user.id && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only order participants can inspect payment summaries.' });
      return;
    }
    res.json({
      paymentStatus: 'not_collected',
      payoutStatus: 'not_applicable',
      isTestTransaction: true,
      adapter: getPaymentStatus(),
      breakdown: calculateOrderBreakdown(order.priceCents, order.currency, 0),
    });
  });

  // --- ELIGIBILITY ---
  app.get('/api/eligibility/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ declaration: eligibilities.get(user.id) ?? null });
  });

  app.put('/api/eligibility/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const isAdult18Plus = Boolean(req.body?.isAdult18Plus);
    const jurisdictionCountry = String(req.body?.jurisdictionCountry ?? '').trim().slice(0, 64);
    const acceptedMarketplaceTerms = Boolean(req.body?.acceptedMarketplaceTerms);
    const decl: EligibilityDeclaration = {
      userId: user.id,
      isAdult18Plus,
      jurisdictionCountry,
      acceptedMarketplaceTerms,
      declaredAt: new Date().toISOString(),
    };
    eligibilities.set(user.id, decl);
    audit(user, null, 'marketplace.eligibility_updated', 'user', user.id);
    res.json({ declaration: decl, check: checkMarketplaceEligibility(decl) });
  });

  // --- WORKSTREAM 1: ADVANCED PORTFOLIOS & CASE STUDIES ---
  app.get('/api/portfolio/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      portfolio: getOrInitPortfolio(user.id),
      caseStudies: caseStudies.filter((c) => c.userId === user.id),
      experience: experiences.filter((e) => e.userId === user.id),
      education: educations.filter((e) => e.userId === user.id),
      awards: awards.filter((a) => a.userId === user.id),
      recommendations: recommendations.filter((r) => r.recipientUserId === user.id),
    });
  });

  app.put('/api/portfolio/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      headline: z.string().trim().max(140).default(''),
      introduction: z.string().trim().max(2000).default(''),
      specialties: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      featuredProjectSlugs: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
      pinnedContributionIds: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
      sectionOrder: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
      hiddenSections: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      contactPreferences: z.enum(['on_platform_only', 'email_visible', 'paused']).default('on_platform_only'),
      isPublic: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid portfolio settings.' });
      return;
    }
    const profile: PortfolioProfile = {
      userId: user.id,
      headline: parsed.data.headline,
      introduction: parsed.data.introduction,
      specialties: parsed.data.specialties,
      featuredProjectSlugs: parsed.data.featuredProjectSlugs,
      pinnedContributionIds: parsed.data.pinnedContributionIds,
      sectionOrder: parsed.data.sectionOrder?.length ? parsed.data.sectionOrder : [...DEFAULT_SECTION_ORDER],
      hiddenSections: parsed.data.hiddenSections,
      contactPreferences: parsed.data.contactPreferences,
      isPublic: parsed.data.isPublic,
      updatedAt: new Date().toISOString(),
    };
    portfolios.set(user.id, profile);
    res.json({ portfolio: profile });
  });

  app.post('/api/portfolio/case-studies', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      title: z.string().trim().min(3).max(120),
      projectSlug: z.string().trim().nullable().optional(),
      projectContext: z.string().trim().max(1500).default(''),
      problemStatement: z.string().trim().max(1500).default(''),
      contributionSummary: z.string().trim().max(1500).default(''),
      individualResponsibilities: z.string().trim().max(1500).default(''),
      technologies: z.array(z.string().trim().min(1).max(32)).max(16).default([]),
      technicalApproach: z.string().trim().max(2500).default(''),
      measurableOutcomes: z.string().trim().max(1500).default(''),
      collaborators: z.array(z.string().trim().min(1).max(60)).max(16).default([]),
      evidenceUrls: z.array(z.string()).max(8).default([]),
      mediaUrls: z.array(z.string()).max(8).default([]),
      isPublic: z.boolean().default(true),
      isFeatured: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid case study.' });
      return;
    }
    const baseSlug = slugify(parsed.data.title, 'case-study');
    const slug = caseStudies.some((c) => c.userId === user.id && c.slug === baseSlug)
      ? `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`
      : baseSlug;
    const safeEvidence = safeUrlList(parsed.data.evidenceUrls);
    const now = new Date().toISOString();
    const record: CaseStudyRecord = {
      id: `cs-${crypto.randomUUID()}`,
      userId: user.id,
      slug,
      title: parsed.data.title,
      projectSlug: parsed.data.projectSlug || null,
      projectContext: parsed.data.projectContext,
      problemStatement: parsed.data.problemStatement,
      contributionSummary: parsed.data.contributionSummary,
      individualResponsibilities: parsed.data.individualResponsibilities,
      technologies: parsed.data.technologies,
      technicalApproach: parsed.data.technicalApproach,
      measurableOutcomes: parsed.data.measurableOutcomes,
      collaborators: parsed.data.collaborators,
      evidenceUrls: safeEvidence,
      mediaUrls: safeUrlList(parsed.data.mediaUrls),
      verificationStatus: safeEvidence.length > 0 ? 'publicly_linked' : 'self_reported',
      isPublic: parsed.data.isPublic,
      isFeatured: parsed.data.isFeatured,
      createdAt: now,
      updatedAt: now,
    };
    caseStudies.unshift(record);
    audit(user, null, 'portfolio.case_study_created', 'case_study', record.id);
    res.status(201).json({ caseStudy: record });
  });

  app.delete('/api/portfolio/case-studies/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = caseStudies.findIndex((c) => c.id === req.params.id && c.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Case study not found.' });
      return;
    }
    caseStudies.splice(idx, 1);
    res.json({ ok: true });
  });

  app.post('/api/portfolio/experience', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const roleTitle = String(req.body?.roleTitle ?? '').trim();
    const organizationName = String(req.body?.organizationName ?? '').trim();
    const startDate = String(req.body?.startDate ?? '').trim();
    if (roleTitle.length < 2 || organizationName.length < 2 || !startDate) {
      res.status(400).json({ error: 'Provide role title, organization name, and start date.' });
      return;
    }
    const record: ExperienceRecord = {
      id: `exp-${crypto.randomUUID()}`,
      userId: user.id,
      roleTitle,
      organizationName,
      employmentType: String(req.body?.employmentType ?? 'full_time'),
      startDate,
      endDate: req.body?.endDate ? String(req.body.endDate).trim() : null,
      summary: String(req.body?.summary ?? '').trim().slice(0, 1000),
      isPublic: req.body?.isPublic !== false,
    };
    experiences.unshift(record);
    res.status(201).json({ experience: record });
  });

  app.delete('/api/portfolio/experience/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = experiences.findIndex((e) => e.id === req.params.id && e.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Experience entry not found.' });
      return;
    }
    experiences.splice(idx, 1);
    res.json({ ok: true });
  });

  app.post('/api/portfolio/education', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const institution = String(req.body?.institution ?? '').trim();
    const program = String(req.body?.program ?? '').trim();
    if (institution.length < 2 || program.length < 2) {
      res.status(400).json({ error: 'Provide institution and program.' });
      return;
    }
    const record: EducationRecord = {
      id: `edu-${crypto.randomUUID()}`,
      userId: user.id,
      institution,
      program,
      graduationYear: req.body?.graduationYear ? String(req.body.graduationYear).trim().slice(0, 12) : null,
      notes: String(req.body?.notes ?? '').trim().slice(0, 500),
      isPublic: req.body?.isPublic !== false,
    };
    educations.unshift(record);
    res.status(201).json({ education: record });
  });

  app.delete('/api/portfolio/education/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = educations.findIndex((e) => e.id === req.params.id && e.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Education entry not found.' });
      return;
    }
    educations.splice(idx, 1);
    res.json({ ok: true });
  });

  app.post('/api/portfolio/awards', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const title = String(req.body?.title ?? '').trim();
    const issuer = String(req.body?.issuer ?? '').trim();
    const rawUrl = req.body?.evidenceUrl ? String(req.body.evidenceUrl).trim() : '';
    if (title.length < 2 || issuer.length < 2) {
      res.status(400).json({ error: 'Provide title and issuer.' });
      return;
    }
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Evidence URL must use http or https.' });
      return;
    }
    const record: AwardRecord = {
      id: `awd-${crypto.randomUUID()}`,
      userId: user.id,
      title,
      issuer,
      issuedDate: req.body?.issuedDate ? String(req.body.issuedDate).trim().slice(0, 24) : null,
      evidenceUrl: rawUrl || null,
      kind: req.body?.kind === 'certification' ? 'certification' : 'award',
      isPublic: req.body?.isPublic !== false,
    };
    awards.unshift(record);
    res.status(201).json({ award: record });
  });

  app.delete('/api/portfolio/awards/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = awards.findIndex((a) => a.id === req.params.id && a.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Award entry not found.' });
      return;
    }
    awards.splice(idx, 1);
    res.json({ ok: true });
  });

  app.post('/api/portfolio/:username/recommendations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    if (target.id === user.id) {
      res.status(400).json({ error: 'Self-recommendations are not allowed.' });
      return;
    }
    const relationship = String(req.body?.relationship ?? '').trim().slice(0, 80);
    const body = String(req.body?.body ?? '').trim().slice(0, 1200);
    if (relationship.length < 3 || body.length < 15) {
      res.status(400).json({ error: 'Describe your working relationship and provide a meaningful recommendation.' });
      return;
    }
    const record: RecommendationRecord = {
      id: `rec-${crypto.randomUUID()}`,
      recipientUserId: target.id,
      authorUserId: user.id,
      authorUsername: user.username,
      authorDisplayName: user.displayName,
      relationship,
      body,
      isPublic: true,
      createdAt: new Date().toISOString(),
    };
    recommendations.unshift(record);
    store.pushNotification(target.id, 'system', `${user.displayName} left a recommendation on your portfolio.`, `/portfolio/${target.username}`);
    res.status(201).json({ recommendation: record });
  });

  const buildPublicPortfolioPayload = (username: string, viewerId: string | null) => {
    const profileData = store.getUserProfileData(username);
    if (!profileData) return null;
    const targetId = profileData.user.id;
    const pf = getOrInitPortfolio(targetId);
    const isOwner = viewerId === targetId;
    if (!pf.isPublic && !isOwner) {
      return { private: true as const };
    }
    const hidden = isOwner ? new Set<string>() : new Set(pf.hiddenSections);
    const userCaseStudies = caseStudies.filter((c) => c.userId === targetId && (isOwner || c.isPublic));
    const userAchievements = externalAchievements.filter((a) => a.userId === targetId && (isOwner || a.isPublic));
    const userServices = services.filter((s) => s.sellerUserId === targetId && s.status === 'published');
    const userExperience = experiences.filter((e) => e.userId === targetId && (isOwner || e.isPublic));
    const userEducation = educations.filter((e) => e.userId === targetId && (isOwner || e.isPublic));
    const userAwards = awards.filter((a) => a.userId === targetId && (isOwner || a.isPublic));
    const userRecs = recommendations.filter((r) => r.recipientUserId === targetId && (isOwner || r.isPublic));

    return {
      private: false as const,
      user: profileData.user,
      portfolio: pf,
      projects: hidden.has('projects') ? [] : profileData.projects,
      roles: profileData.roles,
      contributions: hidden.has('contributions') ? [] : profileData.contributions,
      caseStudies: hidden.has('case_studies') ? [] : userCaseStudies,
      achievements: hidden.has('achievements') ? [] : userAchievements,
      services: hidden.has('services') ? [] : userServices,
      experience: hidden.has('experience') ? [] : userExperience,
      education: hidden.has('education') ? [] : userEducation,
      awards: hidden.has('awards') ? [] : userAwards,
      recommendations: hidden.has('recommendations') ? [] : userRecs,
    };
  };

  app.get('/api/portfolio/:username', (req, res) => {
    const viewer = resolveViewer(req);
    const payload = buildPublicPortfolioPayload(req.params.username, viewer?.id ?? null);
    if (!payload) {
      res.status(404).json({ error: 'Developer portfolio not found.' });
      return;
    }
    if (payload.private) {
      res.status(403).json({ error: 'This developer portfolio is private.' });
      return;
    }
    res.json(payload);
  });

  app.get('/api/portfolio/:username/export', (req, res) => {
    const viewer = resolveViewer(req);
    const payload = buildPublicPortfolioPayload(req.params.username, viewer?.id ?? null);
    if (!payload) {
      res.status(404).json({ error: 'Developer portfolio not found.' });
      return;
    }
    if (payload.private) {
      res.status(403).json({ error: 'This developer portfolio is private.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${payload.user.username}-portfolio.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      source: 'Draftwork',
      ...payload,
    });
  });

  app.get('/api/case-studies/:username/:slug', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    const viewer = resolveViewer(req);
    const cs = caseStudies.find((c) => c.userId === target.id && c.slug === req.params.slug);
    if (!cs || (!cs.isPublic && viewer?.id !== target.id)) {
      res.status(404).json({ error: 'Case study not found.' });
      return;
    }
    res.json({ caseStudy: cs, author: store.toPublicUser(target) });
  });

  // --- WORKSTREAM 2: EXTERNAL ACHIEVEMENTS & PROVIDER CONNECTIONS ---
  app.get('/api/achievements/providers', (_req, res) => {
    res.json({
      providers: EXTERNAL_PROVIDER_REGISTRY.map((p) => ({
        ...p,
        credentialsConfigured:
          p.requiredEnvVars.length === 0 || p.requiredEnvVars.every((key) => Boolean(process.env[key])),
      })),
      verificationTiers: VERIFICATION_TIER_META,
    });
  });

  app.get('/api/achievements/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      connections: providerConnections.filter((c) => c.userId === user.id),
      achievements: externalAchievements.filter((a) => a.userId === user.id),
    });
  });

  app.get('/api/achievements/user/:username', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    res.json({
      achievements: externalAchievements.filter((a) => a.userId === target.id && a.isPublic),
    });
  });

  app.post('/api/achievements/connect', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const providerId = String(req.body?.providerId ?? '').trim().toLowerCase();
    const externalHandle = String(req.body?.externalHandle ?? '').trim().replace(/^@+/, '');
    const spec = findProviderSpec(providerId);
    if (!spec) {
      res.status(400).json({ error: 'Unsupported achievement provider.' });
      return;
    }
    const profileUrl = buildProviderProfileUrl(providerId, externalHandle);
    if (!profileUrl) {
      res.status(400).json({ error: 'Enter a valid username or handle (letters, numbers, dot, underscore, hyphen).' });
      return;
    }

    const now = new Date().toISOString();
    let conn = providerConnections.find((c) => c.userId === user.id && c.providerId === providerId);
    if (!conn) {
      conn = {
        id: `pconn-${crypto.randomUUID()}`,
        userId: user.id,
        providerId,
        externalHandle,
        profileUrl,
        integrationMode: spec.integrationMode,
        connectionStatus: 'connected',
        grantedScopes: spec.integrationMode === 'oauth_supported' ? ['read:public_profile'] : [],
        lastSyncedAt: null,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
      providerConnections.unshift(conn);
    } else {
      conn.externalHandle = externalHandle;
      conn.profileUrl = profileUrl;
      conn.connectionStatus = 'connected';
      conn.lastError = null;
      conn.updatedAt = now;
    }

    let syncedAchievements: ExternalAchievement[] = [];
    // Real official public API sync strictly for Codeforces (zero scraping, zero fabrication)
    if (providerId === 'codeforces') {
      const cf = await fetchOfficialCodeforcesProfile(externalHandle);
      if ('error' in cf) {
        conn.lastError = cf.error;
      } else {
        conn.lastSyncedAt = now;
        const extId = `cf-rating-${cf.handle.toLowerCase()}`;
        const existingIdx = externalAchievements.findIndex(
          (a) => a.userId === user.id && a.providerId === 'codeforces' && a.externalId === extId
        );
        const ach: ExternalAchievement = {
          id: existingIdx >= 0 ? externalAchievements[existingIdx].id : `ach-${crypto.randomUUID()}`,
          userId: user.id,
          connectionId: conn.id,
          providerId: 'codeforces',
          externalId: extId,
          externalHandle: cf.handle,
          title: 'Codeforces Rating Profile',
          metricLabel: 'Current rating',
          metricValue: cf.rating !== undefined ? String(cf.rating) : 'Unrated',
          awardOrRank: cf.rank ?? null,
          evidenceUrl: profileUrl,
          verificationStatus: 'provider_verified',
          verificationMethod: 'codeforces_official_public_api',
          isPublic: true,
          lastSyncedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        if (existingIdx >= 0) externalAchievements[existingIdx] = ach;
        else externalAchievements.unshift(ach);
        syncedAchievements = [ach];
      }
    } else {
      // Honest non-scraped publicly_linked connection entry
      const extId = `profile-${externalHandle.toLowerCase()}`;
      const existingIdx = externalAchievements.findIndex(
        (a) => a.userId === user.id && a.providerId === providerId && a.externalId === extId
      );
      if (existingIdx === -1) {
        const ach: ExternalAchievement = {
          id: `ach-${crypto.randomUUID()}`,
          userId: user.id,
          connectionId: conn.id,
          providerId,
          externalId: extId,
          externalHandle,
          title: `${spec.name} Public Profile`,
          metricLabel: 'Profile link',
          metricValue: `@${externalHandle}`,
          awardOrRank: null,
          evidenceUrl: profileUrl,
          verificationStatus: 'publicly_linked',
          verificationMethod: 'public_profile_link',
          isPublic: true,
          lastSyncedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        externalAchievements.unshift(ach);
        syncedAchievements = [ach];
      }
    }

    audit(user, null, 'achievement.provider_connected', 'provider_connection', conn.id);
    res.status(201).json({ connection: conn, syncedAchievements, restrictionNote: spec.restrictionNote });
  });

  app.post('/api/achievements/connections/:id/sync', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const conn = providerConnections.find((c) => c.id === req.params.id && c.userId === user.id);
    if (!conn) {
      res.status(404).json({ error: 'Provider connection not found.' });
      return;
    }
    const spec = findProviderSpec(conn.providerId);
    if (conn.providerId === 'codeforces') {
      const cf = await fetchOfficialCodeforcesProfile(conn.externalHandle);
      const now = new Date().toISOString();
      if ('error' in cf) {
        conn.lastError = cf.error;
        conn.connectionStatus = 'sync_error';
        conn.updatedAt = now;
        res.status(502).json({ error: cf.error, connection: conn });
        return;
      }
      conn.lastSyncedAt = now;
      conn.lastError = null;
      conn.connectionStatus = 'connected';
      conn.updatedAt = now;
      const extId = `cf-rating-${cf.handle.toLowerCase()}`;
      const existing = externalAchievements.find(
        (a) => a.userId === user.id && a.providerId === 'codeforces' && a.externalId === extId
      );
      if (existing) {
        existing.metricValue = cf.rating !== undefined ? String(cf.rating) : 'Unrated';
        existing.awardOrRank = cf.rank ?? null;
        existing.verificationStatus = 'provider_verified';
        existing.lastSyncedAt = now;
        existing.updatedAt = now;
      }
      res.json({ connection: conn, synced: true });
      return;
    }
    res.status(501).json({
      error: spec?.restrictionNote ?? 'Automated synchronization is not enabled for this provider.',
      status: 'sync_unavailable',
    });
  });

  app.delete('/api/achievements/connections/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = providerConnections.findIndex((c) => c.id === req.params.id && c.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Provider connection not found.' });
      return;
    }
    const [removed] = providerConnections.splice(idx, 1);
    // Cascade delete all synchronized achievements belonging to this connection
    let deletedAchievements = 0;
    for (let i = externalAchievements.length - 1; i >= 0; i--) {
      if (externalAchievements[i].connectionId === removed.id && externalAchievements[i].userId === user.id) {
        externalAchievements.splice(i, 1);
        deletedAchievements++;
      }
    }
    audit(user, null, 'achievement.provider_disconnected', 'provider_connection', removed.id);
    res.json({ ok: true, deletedAchievements });
  });

  app.post('/api/achievements', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const providerId = String(req.body?.providerId ?? '').trim().toLowerCase();
    const spec = findProviderSpec(providerId);
    if (!spec) {
      res.status(400).json({ error: 'Select a valid provider from the registry.' });
      return;
    }
    const title = String(req.body?.title ?? '').trim();
    const externalHandle = String(req.body?.externalHandle ?? '').trim();
    const metricLabel = String(req.body?.metricLabel ?? '').trim().slice(0, 60);
    const metricValue = String(req.body?.metricValue ?? '').trim().slice(0, 80);
    const rawUrl = req.body?.evidenceUrl ? String(req.body.evidenceUrl).trim() : '';
    const requestedStatus = (req.body?.verificationStatus ?? (rawUrl ? 'publicly_linked' : 'self_reported')) as AchievementVerificationStatus;

    if (!canUserSetVerificationStatus(requestedStatus)) {
      res.status(403).json({ error: 'Users cannot self-assign provider_verified or evidence_verified status.' });
      return;
    }
    if (title.length < 3 || !externalHandle) {
      res.status(400).json({ error: 'Provide an achievement title and username/handle.' });
      return;
    }
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Evidence URL must use http or https.' });
      return;
    }
    const now = new Date().toISOString();
    const ach: ExternalAchievement = {
      id: `ach-${crypto.randomUUID()}`,
      userId: user.id,
      connectionId: null,
      providerId,
      externalId: `manual-${crypto.randomUUID().slice(0, 8)}`,
      externalHandle,
      title,
      metricLabel,
      metricValue,
      awardOrRank: req.body?.awardOrRank ? String(req.body.awardOrRank).trim().slice(0, 60) : null,
      evidenceUrl: rawUrl || null,
      verificationStatus: rawUrl ? 'publicly_linked' : 'self_reported',
      verificationMethod: 'user_submitted',
      isPublic: req.body?.isPublic !== false,
      lastSyncedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    externalAchievements.unshift(ach);
    res.status(201).json({ achievement: ach });
  });

  app.patch('/api/achievements/:id/visibility', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ach = externalAchievements.find((a) => a.id === req.params.id && a.userId === user.id);
    if (!ach) {
      res.status(404).json({ error: 'Achievement not found.' });
      return;
    }
    ach.isPublic = Boolean(req.body?.isPublic);
    ach.updatedAt = new Date().toISOString();
    res.json({ achievement: ach });
  });

  app.get('/api/admin/achievements/pending', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    res.json({
      achievements: externalAchievements.filter(
        (a) => a.verificationStatus === 'publicly_linked' || a.verificationStatus === 'self_reported'
      ),
    });
  });

  app.post('/api/admin/achievements/:id/verify', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    const ach = externalAchievements.find((a) => a.id === req.params.id);
    if (!ach) {
      res.status(404).json({ error: 'Achievement not found.' });
      return;
    }
    if (!ach.evidenceUrl) {
      res.status(400).json({ error: 'An evidence URL is required before marking an achievement evidence-verified.' });
      return;
    }
    ach.verificationStatus = 'evidence_verified';
    ach.verificationMethod = `moderator_review:${user.username}`;
    ach.updatedAt = new Date().toISOString();
    audit(user, null, 'admin.achievement_evidence_verified', 'external_achievement', ach.id);
    res.json({ achievement: ach });
  });

  // --- WORKSTREAM 3: COMPANY TALENT DISCOVERY & HIRING ---
  app.get('/api/hiring/privacy', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      controls: recruiterControls.get(user.id) ?? {
        userId: user.id,
        discoverableToRecruiters: false,
        allowContactRequests: true,
        allowedSections: ['portfolio', 'projects', 'contributions', 'achievements', 'services'],
        preferredOpportunityTypes: [],
        updatedAt: new Date().toISOString(),
      },
    });
  });

  app.put('/api/hiring/privacy', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const controls: RecruiterAccessControl = {
      userId: user.id,
      discoverableToRecruiters: Boolean(req.body?.discoverableToRecruiters),
      allowContactRequests: req.body?.allowContactRequests !== false,
      allowedSections: Array.isArray(req.body?.allowedSections)
        ? req.body.allowedSections.map(String).slice(0, 10)
        : ['portfolio', 'projects', 'contributions', 'achievements', 'services'],
      preferredOpportunityTypes: Array.isArray(req.body?.preferredOpportunityTypes)
        ? req.body.preferredOpportunityTypes.filter((t: string) => t in EMPLOYMENT_TYPE_LABELS)
        : [],
      updatedAt: new Date().toISOString(),
    };
    recruiterControls.set(user.id, controls);
    res.json({ controls });
  });

  app.get('/api/hiring/blocked-recruiters', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ blocks: recruiterBlocks.filter((b) => b.developerUserId === user.id) });
  });

  app.post('/api/hiring/blocked-recruiters', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    if (!username || username === user.username) {
      res.status(400).json({ error: 'Provide another account username to block.' });
      return;
    }
    const existing = recruiterBlocks.find((b) => b.developerUserId === user.id && b.blockedUsername === username);
    if (existing) {
      res.json({ block: existing });
      return;
    }
    const record: RecruiterBlockRecord = {
      id: `rblk-${crypto.randomUUID()}`,
      developerUserId: user.id,
      blockedUsername: username,
      reason: String(req.body?.reason ?? '').trim().slice(0, 300),
      createdAt: new Date().toISOString(),
    };
    recruiterBlocks.unshift(record);
    res.status(201).json({ block: record });
  });

  app.delete('/api/hiring/blocked-recruiters/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = recruiterBlocks.findIndex((b) => b.id === req.params.id && b.developerUserId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Block record not found.' });
      return;
    }
    recruiterBlocks.splice(idx, 1);
    res.json({ ok: true });
  });

  app.get('/api/hiring/jobs', (req, res) => {
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : 'all';
    const items = hiringJobs
      .filter((j) => j.status === 'open')
      .filter((j) => typeFilter === 'all' || j.opportunityType === typeFilter);
    res.json({ jobs: items });
  });

  app.post('/api/hiring/jobs', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      organizationName: z.string().trim().min(2).max(80),
      title: z.string().trim().min(3).max(120),
      opportunityType: z.enum([
        'full_time',
        'part_time',
        'internship',
        'fixed_term_contract',
        'project_contract',
        'freelance_assignment',
        'research_collaboration',
        'mentorship_learning',
      ]),
      location: z.string().trim().max(80).default('Remote'),
      remoteEligible: z.boolean().default(true),
      compensationSummary: z.string().trim().max(160).default(''),
      description: z.string().trim().min(15).max(3000),
      requiredSkills: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid job listing.' });
      return;
    }
    const job: HiringJobRecord = {
      id: `job-${crypto.randomUUID()}`,
      ownerUserId: user.id,
      ...parsed.data,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    hiringJobs.unshift(job);
    audit(user, null, 'hiring.job_posted', 'hiring_job', job.id);
    res.status(201).json({ job });
  });

  app.post('/api/hiring/jobs/:id/apply', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const job = hiringJobs.find((j) => j.id === req.params.id && j.status === 'open');
    if (!job) {
      res.status(404).json({ error: 'Job posting is not open for applications.' });
      return;
    }
    if (hiringApps.some((a) => a.jobId === job.id && a.applicantUserId === user.id)) {
      res.status(409).json({ error: 'You already applied to this position.' });
      return;
    }
    const coverNote = String(req.body?.coverNote ?? '').trim();
    if (coverNote.length < 10) {
      res.status(400).json({ error: 'Include a brief cover note (min 10 characters).' });
      return;
    }
    const now = new Date().toISOString();
    const appRec: HiringApplicationRecord = {
      id: `happ-${crypto.randomUUID()}`,
      jobId: job.id,
      applicantUserId: user.id,
      applicantUsername: user.username,
      applicantDisplayName: user.displayName,
      coverNote,
      stage: 'received',
      createdAt: now,
      updatedAt: now,
    };
    hiringApps.unshift(appRec);
    store.pushNotification(job.ownerUserId, 'system', `${user.displayName} applied to "${job.title}".`, '/hiring');
    res.status(201).json({ application: appRec });
  });

  app.get('/api/hiring/pipeline', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ownedJobIds = new Set(hiringJobs.filter((j) => j.ownerUserId === user.id).map((j) => j.id));
    const managedApps = hiringApps.filter((a) => ownedJobIds.has(a.jobId));
    const myApps = hiringApps.filter((a) => a.applicantUserId === user.id);
    res.json({
      myJobs: hiringJobs.filter((j) => j.ownerUserId === user.id),
      incomingApplications: managedApps,
      myApplications: myApps,
    });
  });

  app.post('/api/hiring/pipeline/:appId/stage', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const appRec = hiringApps.find((a) => a.id === req.params.appId);
    if (!appRec) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const job = hiringJobs.find((j) => j.id === appRec.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const nextStage = req.body?.stage as HiringPipelineStage;
    if (!(nextStage in HIRING_STAGE_LABELS)) {
      res.status(400).json({ error: 'Invalid pipeline stage.' });
      return;
    }
    // Applicants may only withdraw their own application
    if (nextStage === 'withdrawn' && appRec.applicantUserId === user.id) {
      appRec.stage = 'withdrawn';
      appRec.updatedAt = new Date().toISOString();
      res.json({ application: appRec });
      return;
    }
    if (job.ownerUserId !== user.id && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the hiring team can advance candidates in this pipeline.' });
      return;
    }
    if (!canTransitionHiringStage(appRec.stage, nextStage)) {
      res.status(409).json({ error: `Cannot move application from ${appRec.stage} to ${nextStage}.` });
      return;
    }
    appRec.stage = nextStage;
    appRec.updatedAt = new Date().toISOString();
    store.pushNotification(
      appRec.applicantUserId,
      'system',
      `Your application for "${job.title}" moved to ${HIRING_STAGE_LABELS[nextStage]}.`,
      '/hiring'
    );
    audit(user, null, `hiring.stage_${nextStage}`, 'hiring_application', appRec.id);
    res.json({ application: appRec });
  });

  app.get('/api/hiring/pipeline/:appId/notes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const appRec = hiringApps.find((a) => a.id === req.params.appId);
    if (!appRec) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const job = hiringJobs.find((j) => j.id === appRec.jobId);
    // Private recruiter notes are strictly inaccessible to applicants and other organizations
    if (!job || job.ownerUserId !== user.id) {
      res.status(403).json({ error: 'Private recruiter notes are only accessible to the hiring organization.' });
      return;
    }
    res.json({
      notes: hiringNotes.filter((n) => n.applicationId === appRec.id && n.orgKey === job.ownerUserId),
    });
  });

  app.post('/api/hiring/pipeline/:appId/notes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const appRec = hiringApps.find((a) => a.id === req.params.appId);
    if (!appRec) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const job = hiringJobs.find((j) => j.id === appRec.jobId);
    if (!job || job.ownerUserId !== user.id) {
      res.status(403).json({ error: 'Only the hiring team can record private recruiter notes.' });
      return;
    }
    const noteBody = String(req.body?.noteBody ?? '').trim().slice(0, 1500);
    if (noteBody.length < 3) {
      res.status(400).json({ error: 'Write a short internal note.' });
      return;
    }
    const note: HiringPrivateNote = {
      id: `hnote-${crypto.randomUUID()}`,
      orgKey: job.ownerUserId,
      applicationId: appRec.id,
      authorUserId: user.id,
      authorUsername: user.username,
      noteBody,
      createdAt: new Date().toISOString(),
    };
    hiringNotes.unshift(note);
    res.status(201).json({ note });
  });

  app.get('/api/hiring/talent', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const skillQuery = typeof req.query.skill === 'string'
      ? req.query.skill.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const verifiedOnly = req.query.verifiedOnly === 'true';

    const candidates = Array.from(recruiterControls.values())
      .filter((ctrl) => ctrl.discoverableToRecruiters)
      .filter(
        (ctrl) =>
          !recruiterBlocks.some(
            (b) => b.developerUserId === ctrl.userId && b.blockedUsername === user.username.toLowerCase()
          )
      )
      .map((ctrl) => {
        const dev = store.findUserById(ctrl.userId);
        if (!dev || dev.deactivatedAt) return null;
        const pf = getOrInitPortfolio(dev.id);
        if (!pf.isPublic) return null;
        const counts = store.getUserContributionCounts(dev.id);
        const verifiedAchievements = externalAchievements.filter(
          (a) =>
            a.userId === dev.id &&
            a.isPublic &&
            (a.verificationStatus === 'provider_verified' || a.verificationStatus === 'evidence_verified')
        );
        if (verifiedOnly && counts.maintainerApproved === 0 && verifiedAchievements.length === 0) return null;

        const devSkills = dev.skills.map((s) => s.toLowerCase());
        const matchedSkills = skillQuery.filter((sq) => devSkills.some((ds) => ds.includes(sq)));
        if (skillQuery.length > 0 && matchedSkills.length === 0) return null;

        const activeServicesCount = services.filter((s) => s.sellerUserId === dev.id && s.status === 'published').length;
        const reasons: string[] = [];
        if (matchedSkills.length > 0) reasons.push(`Matches skills: ${matchedSkills.join(', ')}`);
        if (counts.maintainerApproved > 0) reasons.push(`${counts.maintainerApproved} maintainer-approved contribution(s)`);
        if (verifiedAchievements.length > 0) reasons.push(`${verifiedAchievements.length} verified external achievement(s)`);
        if (activeServicesCount > 0) reasons.push(`Offers ${activeServicesCount} freelance service(s)`);

        return {
          username: dev.username,
          displayName: dev.displayName,
          headline: pf.headline,
          skills: dev.skills,
          availability: dev.availability,
          verifiedContributions: counts.maintainerApproved,
          verifiedExternalAchievements: verifiedAchievements.length,
          activeServicesCount,
          matchExplanation: reasons.length > 0 ? reasons.join(' · ') : 'Opted into recruiter discovery',
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    res.json({
      candidates,
      note: 'Only public, opt-in developers who have not blocked your account appear here.',
    });
  });

  app.get('/api/hiring/shortlists', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ shortlists: hiringShortlists.filter((s) => s.orgKey === user.id) });
  });

  app.post('/api/hiring/shortlists', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const candidateUsername = String(req.body?.candidateUsername ?? '').trim().toLowerCase();
    const listName = String(req.body?.listName ?? 'General').trim().slice(0, 60);
    const target = store.findUserByUsername(candidateUsername);
    if (!target) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }
    const ctrl = recruiterControls.get(target.id);
    if (!ctrl?.discoverableToRecruiters) {
      res.status(403).json({ error: 'Candidate has not opted into recruiter discovery.' });
      return;
    }
    const existing = hiringShortlists.find(
      (s) => s.orgKey === user.id && s.candidateUserId === target.id && s.listName === listName
    );
    if (existing) {
      res.json({ shortlist: existing });
      return;
    }
    const rec: HiringShortlistRecord = {
      id: `hsl-${crypto.randomUUID()}`,
      orgKey: user.id,
      candidateUserId: target.id,
      listName,
      addedByUserId: user.id,
      createdAt: new Date().toISOString(),
    };
    hiringShortlists.unshift(rec);
    res.status(201).json({ shortlist: rec });
  });

  // --- WORKSTREAM 5B: DISTINCT PROJECT CONTRACTS ---
  app.get('/api/contracts', (_req, res) => {
    res.json({ contracts });
  });

  app.post('/api/contracts', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const elig = checkMarketplaceEligibility(eligibilities.get(user.id));
    if (!elig.eligible) {
      res.status(403).json({ error: elig.reason, code: 'eligibility_required' });
      return;
    }
    const schema = z.object({
      title: z.string().trim().min(4).max(120),
      scopeSummary: z.string().trim().min(15).max(3000),
      deliverables: z.array(z.string().trim().min(2).max(160)).max(12).default([]),
      requiredSkills: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
      budgetCents: z.number().int().min(0).max(100_000_000),
      currency: z.string().trim().min(3).max(3).default('USD'),
      durationLabel: z.string().trim().max(60).default('4 weeks'),
      projectSlug: z.string().trim().nullable().optional(),
      milestones: z
        .array(z.object({ title: z.string().trim().min(2).max(120), amountCents: z.number().int().min(0), deliverableNote: z.string().max(300).default('') }))
        .max(10)
        .default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid project contract.' });
      return;
    }
    const contract: ProjectContractRecord = {
      id: `ctr-${crypto.randomUUID()}`,
      clientUserId: user.id,
      clientUsername: user.username,
      clientDisplayName: user.displayName,
      projectSlug: parsed.data.projectSlug || null,
      title: parsed.data.title,
      scopeSummary: parsed.data.scopeSummary,
      deliverables: parsed.data.deliverables,
      requiredSkills: parsed.data.requiredSkills,
      budgetCents: parsed.data.budgetCents,
      currency: parsed.data.currency.toUpperCase(),
      durationLabel: parsed.data.durationLabel,
      status: 'open',
      awardedUserId: null,
      milestones: parsed.data.milestones.map((m) => ({
        id: `cms-${crypto.randomUUID()}`,
        title: m.title,
        deliverableNote: m.deliverableNote,
        amountCents: m.amountCents,
        status: 'planned',
      })),
      applications: [],
      createdAt: new Date().toISOString(),
    };
    contracts.unshift(contract);
    audit(user, null, 'contract.created', 'project_contract', contract.id);
    res.status(201).json({ contract });
  });

  app.post('/api/contracts/:id/apply', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const contract = contracts.find((c) => c.id === req.params.id && c.status === 'open');
    if (!contract) {
      res.status(404).json({ error: 'Project contract is not open for proposals.' });
      return;
    }
    if (contract.clientUserId === user.id) {
      res.status(400).json({ error: 'You cannot apply to your own contract.' });
      return;
    }
    const elig = checkMarketplaceEligibility(eligibilities.get(user.id));
    if (!elig.eligible) {
      res.status(403).json({ error: elig.reason, code: 'eligibility_required' });
      return;
    }
    if (contract.applications.some((a) => a.applicantUserId === user.id)) {
      res.status(409).json({ error: 'You already submitted a proposal.' });
      return;
    }
    const proposal = String(req.body?.proposal ?? '').trim();
    if (proposal.length < 15) {
      res.status(400).json({ error: 'Provide a detailed proposal (min 15 characters).' });
      return;
    }
    const appRec = {
      id: `capp-${crypto.randomUUID()}`,
      applicantUserId: user.id,
      applicantUsername: user.username,
      proposal,
      proposedBudgetCents: Math.max(0, Number(req.body?.proposedBudgetCents ?? contract.budgetCents)),
      status: 'submitted' as const,
      createdAt: new Date().toISOString(),
    };
    contract.applications.unshift(appRec);
    store.pushNotification(contract.clientUserId, 'system', `${user.displayName} sent a proposal for contract "${contract.title}".`, '/contracts');
    res.status(201).json({ application: appRec });
  });

  // --- WORKSTREAM 4: FREELANCE SERVICES MARKETPLACE ---
  app.get('/api/freelance/seller-profile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ profile: sellerProfiles.get(user.id) ?? null });
  });

  app.put('/api/freelance/seller-profile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const record: SellerProfileRecord = {
      userId: user.id,
      headline: String(req.body?.headline ?? '').trim().slice(0, 120),
      specializations: Array.isArray(req.body?.specializations)
        ? req.body.specializations.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 10)
        : [],
      availabilityStatus: ['available', 'limited', 'unavailable'].includes(req.body?.availabilityStatus)
        ? req.body.availabilityStatus
        : 'available',
      typicalResponseHours: Math.max(1, Math.min(168, Number(req.body?.typicalResponseHours ?? 24))),
      deliveryPreferences: String(req.body?.deliveryPreferences ?? '').trim().slice(0, 400),
      isActive: req.body?.isActive !== false,
      updatedAt: new Date().toISOString(),
    };
    sellerProfiles.set(user.id, record);
    res.json({ profile: record });
  });

  const enrichService = (s: ServiceListingRecord) => {
    const revs = serviceReviews.filter((r) => r.serviceId === s.id);
    const avg = revs.length > 0 ? revs.reduce((acc, r) => acc + r.rating, 0) / revs.length : null;
    const sellerProfile = sellerProfiles.get(s.sellerUserId);
    return {
      ...s,
      reviewCount: revs.length,
      averageRating: avg,
      sellerAvailability: sellerProfile?.availabilityStatus ?? 'available',
    };
  };

  app.get('/api/freelance/services', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const tech = typeof req.query.tech === 'string' ? req.query.tech.trim().toLowerCase() : '';
    const maxPrice = typeof req.query.maxPriceCents === 'string' ? Number(req.query.maxPriceCents) : Infinity;
    const maxDays = typeof req.query.maxDeliveryDays === 'string' ? Number(req.query.maxDeliveryDays) : Infinity;
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'recent';

    let list = services
      .filter((s) => s.status === 'published')
      .filter((s) => category === 'all' || s.category === category)
      .filter((s) => !tech || s.technologies.some((t) => t.toLowerCase().includes(tech)))
      .filter((s) => !Number.isFinite(maxPrice) || s.startingPriceCents <= maxPrice)
      .filter((s) => !Number.isFinite(maxDays) || s.deliveryDays <= maxDays)
      .filter((s) => !q || `${s.title} ${s.description} ${s.tags.join(' ')} ${s.technologies.join(' ')}`.toLowerCase().includes(q))
      .map(enrichService);

    if (sort === 'price_asc') list = list.sort((a, b) => a.startingPriceCents - b.startingPriceCents);
    else if (sort === 'delivery_asc') list = list.sort((a, b) => a.deliveryDays - b.deliveryDays);
    else if (sort === 'rating') list = list.sort((a, b) => (b.averageRating ?? 0) - (a.averageRating ?? 0));

    res.json({ services: list });
  });

  app.get('/api/freelance/services/:slug', (req, res) => {
    const svc = services.find((s) => s.slug === req.params.slug);
    if (!svc) {
      res.status(404).json({ error: 'Service listing not found.' });
      return;
    }
    const viewer = resolveViewer(req);
    if (svc.status !== 'published' && viewer?.id !== svc.sellerUserId) {
      res.status(404).json({ error: 'Service listing not found.' });
      return;
    }
    res.json({
      service: enrichService(svc),
      reviews: serviceReviews.filter((r) => r.serviceId === svc.id),
      isSaved: viewer ? (savedServices.get(viewer.id)?.has(svc.id) ?? false) : false,
    });
  });

  app.post('/api/freelance/services', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      title: z.string().trim().min(5).max(120),
      category: z.enum([
        'web_development',
        'mobile_development',
        'python_automation',
        'backend_apis',
        'ai_ml',
        'ui_ux_design',
        'architecture_docs',
        'code_review_bugs',
        'devops_deployment',
        'hardware_electronics',
      ]),
      description: z.string().trim().min(20).max(4000),
      deliverables: z.array(z.string().trim().min(2).max(160)).max(12).default([]),
      technologies: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
      tags: z.array(z.string().trim().min(1).max(24)).max(10).default([]),
      portfolioProjectSlugs: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
      buyerRequirements: z.string().trim().max(1000).default(''),
      startingPriceCents: z.number().int().min(500).max(50_000_000),
      currency: z.string().trim().min(3).max(3).default('USD'),
      deliveryDays: z.number().int().min(1).max(365).default(7),
      revisionsIncluded: z.number().int().min(0).max(20).default(2),
      packages: z
        .array(
          z.object({
            tier: z.enum(['basic', 'standard', 'premium']),
            title: z.string().trim().min(2).max(60),
            description: z.string().trim().max(300).default(''),
            deliverables: z.array(z.string().trim()).max(8).default([]),
            priceCents: z.number().int().min(500),
            deliveryDays: z.number().int().min(1).max(365),
            revisionsIncluded: z.number().int().min(0).max(20),
          })
        )
        .max(3)
        .optional(),
      faqs: z.array(z.object({ question: z.string().trim().min(3).max(160), answer: z.string().trim().min(3).max(600) })).max(8).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid service listing.' });
      return;
    }
    const spamWarnings = checkListingSpamSignals(parsed.data.title, parsed.data.description);
    const baseSlug = slugify(parsed.data.title, 'service');
    const slug = services.some((s) => s.slug === baseSlug) ? `${baseSlug}-${Math.random().toString(36).slice(2, 6)}` : baseSlug;
    const defaultPackages: ServicePackageRecord[] = parsed.data.packages?.length
      ? parsed.data.packages
      : [
          {
            tier: 'basic',
            title: 'Basic',
            description: 'Focused starter deliverable.',
            deliverables: parsed.data.deliverables.slice(0, 2),
            priceCents: parsed.data.startingPriceCents,
            deliveryDays: parsed.data.deliveryDays,
            revisionsIncluded: parsed.data.revisionsIncluded,
          },
          {
            tier: 'standard',
            title: 'Standard',
            description: 'Expanded scope with testing and documentation.',
            deliverables: parsed.data.deliverables,
            priceCents: Math.round(parsed.data.startingPriceCents * 1.8),
            deliveryDays: Math.min(365, parsed.data.deliveryDays + 3),
            revisionsIncluded: parsed.data.revisionsIncluded + 1,
          },
          {
            tier: 'premium',
            title: 'Premium',
            description: 'Complete end-to-end delivery with follow-up support.',
            deliverables: [...parsed.data.deliverables, 'Post-delivery walkthrough & handoff'],
            priceCents: Math.round(parsed.data.startingPriceCents * 2.8),
            deliveryDays: Math.min(365, parsed.data.deliveryDays + 7),
            revisionsIncluded: parsed.data.revisionsIncluded + 2,
          },
        ];

    const now = new Date().toISOString();
    const svc: ServiceListingRecord = {
      id: `svc-${crypto.randomUUID()}`,
      slug,
      sellerUserId: user.id,
      sellerUsername: user.username,
      sellerDisplayName: user.displayName,
      title: parsed.data.title,
      category: parsed.data.category,
      description: parsed.data.description,
      deliverables: parsed.data.deliverables,
      technologies: parsed.data.technologies,
      tags: parsed.data.tags,
      portfolioProjectSlugs: parsed.data.portfolioProjectSlugs,
      buyerRequirements: parsed.data.buyerRequirements,
      startingPriceCents: parsed.data.startingPriceCents,
      currency: parsed.data.currency.toUpperCase(),
      deliveryDays: parsed.data.deliveryDays,
      revisionsIncluded: parsed.data.revisionsIncluded,
      packages: defaultPackages,
      faqs: parsed.data.faqs,
      status: 'published',
      isFeatured: false,
      spamWarnings,
      createdAt: now,
      updatedAt: now,
    };
    services.unshift(svc);
    audit(user, null, 'freelance.service_published', 'service_listing', svc.id);
    res.status(201).json({ service: enrichService(svc), spamWarnings });
  });

  app.post('/api/freelance/services/:slug/save', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const svc = services.find((s) => s.slug === req.params.slug);
    if (!svc) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const set = savedServices.get(user.id) ?? new Set<string>();
    let saved = false;
    if (set.has(svc.id)) set.delete(svc.id);
    else {
      set.add(svc.id);
      saved = true;
    }
    savedServices.set(user.id, set);
    res.json({ saved });
  });

  app.get('/api/freelance/dashboard/seller', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const myServices = services.filter((s) => s.sellerUserId === user.id).map(enrichService);
    const myOrders = orders.filter((o) => o.sellerUserId === user.id);
    const myReviews = serviceReviews.filter((r) => r.subjectUserId === user.id);
    res.json({
      sellerProfile: sellerProfiles.get(user.id) ?? null,
      services: myServices,
      orders: myOrders,
      reviews: myReviews,
      paymentAdapter: getPaymentStatus(),
      stats: {
        activeGigs: myServices.filter((s) => s.status === 'published').length,
        pendingRequests: myOrders.filter((o) => o.status === 'requested').length,
        inProgress: myOrders.filter((o) => ['confirmed', 'requirements_submitted', 'in_progress', 'revision_requested'].includes(o.status)).length,
        completed: myOrders.filter((o) => o.status === 'completed').length,
      },
    });
  });

  app.get('/api/freelance/dashboard/buyer', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const savedIds = savedServices.get(user.id) ?? new Set<string>();
    res.json({
      orders: orders.filter((o) => o.buyerUserId === user.id),
      savedServices: services.filter((s) => savedIds.has(s.id)).map(enrichService),
      reviewsGiven: serviceReviews.filter((r) => r.reviewerUserId === user.id),
      disputes: disputes.filter((d) => d.reporterUserId === user.id),
    });
  });

  app.post('/api/freelance/orders', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const elig = checkMarketplaceEligibility(eligibilities.get(user.id));
    if (!elig.eligible) {
      res.status(403).json({ error: elig.reason, code: 'eligibility_required' });
      return;
    }
    const serviceSlug = String(req.body?.serviceSlug ?? '').trim();
    const svc = services.find((s) => s.slug === serviceSlug && s.status === 'published');
    if (!svc) {
      res.status(404).json({ error: 'Published service listing not found.' });
      return;
    }
    if (svc.sellerUserId === user.id) {
      res.status(400).json({ error: 'You cannot order your own service.' });
      return;
    }
    const tier = (['basic', 'standard', 'premium', 'custom'].includes(req.body?.packageTier)
      ? req.body.packageTier
      : 'basic') as PackageTier | 'custom';
    const pkg = svc.packages.find((p) => p.tier === tier) ?? svc.packages[0];
    const now = new Date().toISOString();
    const order: ServiceOrderRecord = {
      id: `ord-${crypto.randomUUID()}`,
      serviceId: svc.id,
      serviceSlug: svc.slug,
      packageTier: tier,
      buyerUserId: user.id,
      buyerUsername: user.username,
      buyerDisplayName: user.displayName,
      sellerUserId: svc.sellerUserId,
      sellerUsername: svc.sellerUsername,
      sellerDisplayName: svc.sellerDisplayName,
      title: svc.title,
      scopeSummary: String(req.body?.scopeSummary ?? pkg?.description ?? svc.title).trim().slice(0, 1500),
      buyerRequirements: String(req.body?.buyerRequirements ?? '').trim().slice(0, 2000),
      priceCents: tier === 'custom' ? Math.max(500, Number(req.body?.customPriceCents ?? pkg?.priceCents ?? svc.startingPriceCents)) : (pkg?.priceCents ?? svc.startingPriceCents),
      currency: svc.currency,
      deliveryDays: pkg?.deliveryDays ?? svc.deliveryDays,
      revisionsAllowed: pkg?.revisionsIncluded ?? svc.revisionsIncluded,
      revisionsUsed: 0,
      status: 'requested',
      deliveryNote: '',
      deliveryEvidenceUrl: null,
      messages: [],
      deliveries: [],
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    orders.unshift(order);
    store.pushNotification(svc.sellerUserId, 'system', `${user.displayName} requested "${svc.title}" (${tier}).`, '/orders');
    audit(user, null, 'freelance.order_requested', 'service_order', order.id);
    res.status(201).json({ order, paymentBreakdown: calculateOrderBreakdown(order.priceCents, order.currency, 0) });
  });

  app.get('/api/freelance/orders/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.buyerUserId !== user.id && order.sellerUserId !== user.id && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only order participants can view this order.' });
      return;
    }
    res.json({
      order,
      reviews: serviceReviews.filter((r) => r.orderId === order.id),
      paymentBreakdown: calculateOrderBreakdown(order.priceCents, order.currency, 0),
    });
  });

  app.post('/api/freelance/orders/:id/transition', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const isBuyer = order.buyerUserId === user.id;
    const isSeller = order.sellerUserId === user.id;
    if (!isBuyer && !isSeller && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only order participants can update this order.' });
      return;
    }
    const nextStatus = req.body?.status as ServiceOrderStatus;
    if (!canTransitionOrderStatus(order.status, nextStatus)) {
      res.status(409).json({ error: `Cannot transition order from ${order.status} to ${nextStatus}.` });
      return;
    }

    // Role checks per transition
    if (['offer_sent', 'in_progress', 'delivered'].includes(nextStatus) && !isSeller && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the seller can perform this transition.' });
      return;
    }
    if (['requirements_submitted', 'revision_requested', 'completed'].includes(nextStatus) && !isBuyer && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the buyer can perform this transition.' });
      return;
    }

    const now = new Date().toISOString();
    if (nextStatus === 'delivered') {
      const summary = String(req.body?.deliveryNote ?? '').trim().slice(0, 1500);
      const evidenceUrl = req.body?.evidenceUrl ? String(req.body.evidenceUrl).trim() : '';
      if (evidenceUrl && !isSafeHttpUrl(evidenceUrl)) {
        res.status(400).json({ error: 'Delivery evidence URL must use http or https.' });
        return;
      }
      order.deliveryNote = summary;
      order.deliveryEvidenceUrl = evidenceUrl || null;
      order.deliveries.unshift({
        id: `del-${crypto.randomUUID()}`,
        summary: summary || 'Work delivered.',
        evidenceUrl: evidenceUrl || null,
        roundNumber: order.deliveries.length + 1,
        createdAt: now,
      });
    }
    if (nextStatus === 'revision_requested') {
      if (order.revisionsUsed >= order.revisionsAllowed) {
        res.status(409).json({ error: 'Included revision rounds are exhausted. Open a dispute or negotiate a custom offer.' });
        return;
      }
      order.revisionsUsed += 1;
    }
    if (nextStatus === 'requirements_submitted' && req.body?.buyerRequirements) {
      order.buyerRequirements = String(req.body.buyerRequirements).trim().slice(0, 2000);
    }
    if (nextStatus === 'completed') {
      order.completedAt = now;
      // Cross-platform integration: automatically append verified work-history entry on seller portfolio
      if (!experiences.some((e) => e.sourceOrderId === order.id)) {
        experiences.unshift({
          id: `exp-${crypto.randomUUID()}`,
          userId: order.sellerUserId,
          roleTitle: `Freelance Specialist — ${order.title}`,
          organizationName: `Draftwork Marketplace (Client: @${order.buyerUsername})`,
          employmentType: 'freelance_assignment',
          startDate: order.createdAt.slice(0, 10),
          endDate: now.slice(0, 10),
          summary: `Completed fixed-scope order (${order.packageTier} tier).`,
          isPublic: true,
          sourceOrderId: order.id,
        });
      }
    }

    order.status = nextStatus;
    order.updatedAt = now;
    const recipient = isBuyer ? order.sellerUserId : order.buyerUserId;
    store.pushNotification(recipient, 'system', `Order "${order.title}" updated to ${nextStatus.replace('_', ' ')}.`, '/orders');
    audit(user, null, `freelance.order_${nextStatus}`, 'service_order', order.id);
    res.json({ order });
  });

  app.post('/api/freelance/orders/:id/messages', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.buyerUserId !== user.id && order.sellerUserId !== user.id) {
      res.status(403).json({ error: 'Only order participants can send messages.' });
      return;
    }
    const body = String(req.body?.body ?? '').trim().slice(0, 2000);
    if (!body) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    const msg = {
      id: `omsg-${crypto.randomUUID()}`,
      senderUserId: user.id,
      senderUsername: user.username,
      body,
      createdAt: new Date().toISOString(),
    };
    order.messages.push(msg);
    order.updatedAt = msg.createdAt;
    res.status(201).json({ message: msg });
  });

  app.post('/api/freelance/orders/:id/review', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const existingIds = serviceReviews.filter((r) => r.orderId === order.id).map((r) => r.reviewerUserId);
    const check = validateReviewEligibility({
      orderStatus: order.status,
      reviewerUserId: user.id,
      buyerUserId: order.buyerUserId,
      sellerUserId: order.sellerUserId,
      existingReviewerIds: existingIds,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }
    const rating = Math.round(Number(req.body?.rating));
    const comment = String(req.body?.comment ?? '').trim().slice(0, 1000);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5 || comment.length < 8) {
      res.status(400).json({ error: 'Provide a rating (1–5) and a brief review comment (min 8 characters).' });
      return;
    }
    const subjectUserId = user.id === order.buyerUserId ? order.sellerUserId : order.buyerUserId;
    const review: ServiceReviewRecord = {
      id: `rev-${crypto.randomUUID()}`,
      orderId: order.id,
      serviceId: order.serviceId,
      reviewerUserId: user.id,
      reviewerUsername: user.username,
      subjectUserId,
      rating,
      comment,
      createdAt: new Date().toISOString(),
    };
    serviceReviews.unshift(review);
    audit(user, null, 'freelance.review_submitted', 'service_review', review.id);
    res.status(201).json({ review });
  });

  // --- WORKSTREAM 7: UNIFIED MULTIDIMENSIONAL REPUTATION ---
  app.get('/api/reputation/:username', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    const counts = store.getUserContributionCounts(target.id);
    const userExt = externalAchievements.filter((a) => a.userId === target.id && a.isPublic);
    const userExtVerified = userExt.filter(
      (a) => a.verificationStatus === 'provider_verified' || a.verificationStatus === 'evidence_verified'
    );
    const completedOrders = orders.filter((o) => o.sellerUserId === target.id && o.status === 'completed');
    const clientReviews = serviceReviews.filter((r) => r.subjectUserId === target.id);
    const avgRating =
      clientReviews.length > 0
        ? clientReviews.reduce((sum, r) => sum + r.rating, 0) / clientReviews.length
        : null;
    const profileData = store.getUserProfileData(target.username);
    const autoGithub =
      profileData?.contributions.filter((c) => c.verificationStatus === 'automatically_verified').length ?? 0;

    res.json({
      username: target.username,
      ...buildUnifiedReputation({
        draftworkContributions: counts.maintainerApproved + counts.selfReported,
        maintainerApproved: counts.maintainerApproved,
        autoVerifiedGithub: autoGithub,
        externalAchievementsTotal: userExt.length,
        externalAchievementsVerified: userExtVerified.length,
        completedFreelanceOrders: completedOrders.length,
        verifiedClientReviews: clientReviews.length,
        averageServiceRating: avgRating,
        mentorshipSessionsOrAccepted: 0,
        communityPosts: counts.publishedPosts,
        publishedCaseStudies: caseStudies.filter((c) => c.userId === target.id && c.isPublic).length,
        awardsCount: awards.filter((a) => a.userId === target.id && a.isPublic).length,
      }),
    });
  });

  // --- WORKSTREAM 8: DISPUTES & ATTRIBUTION CORRECTIONS ---
  app.post('/api/disputes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const targetType = req.body?.targetType;
    if (!['order', 'service', 'buyer', 'seller', 'opportunity', 'achievement', 'impersonation'].includes(targetType)) {
      res.status(400).json({ error: 'Invalid dispute target type.' });
      return;
    }
    const reason = String(req.body?.reason ?? '').trim().slice(0, 1500);
    const rawUrl = req.body?.evidenceUrl ? String(req.body.evidenceUrl).trim() : '';
    if (reason.length < 10) {
      res.status(400).json({ error: 'Describe the issue clearly (min 10 characters).' });
      return;
    }
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Evidence URL must use http or https.' });
      return;
    }
    const dispute: MarketplaceDispute = {
      id: `dsp-${crypto.randomUUID()}`,
      orderId: req.body?.orderId ? String(req.body.orderId) : null,
      serviceId: req.body?.serviceId ? String(req.body.serviceId) : null,
      reporterUserId: user.id,
      reporterUsername: user.username,
      targetType,
      reason,
      evidenceUrl: rawUrl || null,
      status: 'open',
      resolutionNote: '',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    disputes.unshift(dispute);
    audit(user, null, 'marketplace.dispute_opened', 'dispute', dispute.id);
    res.status(201).json({ dispute });
  });

  app.get('/api/disputes/mine', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ disputes: disputes.filter((d) => d.reporterUserId === user.id) });
  });

  app.get('/api/admin/disputes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    res.json({ disputes, attributionDisputes });
  });

  app.post('/api/admin/disputes/:id/resolve', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    const d = disputes.find((item) => item.id === req.params.id);
    if (!d) {
      res.status(404).json({ error: 'Dispute not found.' });
      return;
    }
    d.status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    d.resolutionNote = String(req.body?.resolutionNote ?? '').trim().slice(0, 1000);
    d.resolvedAt = new Date().toISOString();
    audit(user, null, `admin.dispute_${d.status}`, 'dispute', d.id);
    res.json({ dispute: d });
  });

  app.post('/api/attribution-disputes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const subjectType = req.body?.subjectType;
    if (!['contribution', 'case_study', 'external_achievement', 'project_role'].includes(subjectType)) {
      res.status(400).json({ error: 'Invalid attribution subject type.' });
      return;
    }
    const subjectId = String(req.body?.subjectId ?? '').trim();
    const explanation = String(req.body?.explanation ?? '').trim().slice(0, 1500);
    if (!subjectId || explanation.length < 10) {
      res.status(400).json({ error: 'Specify the record ID and explain the attribution correction requested.' });
      return;
    }
    const record: AttributionDispute = {
      id: `adsp-${crypto.randomUUID()}`,
      requesterUserId: user.id,
      requesterUsername: user.username,
      subjectType,
      subjectId,
      explanation,
      evidenceUrl: req.body?.evidenceUrl && isSafeHttpUrl(String(req.body.evidenceUrl)) ? String(req.body.evidenceUrl) : null,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    attributionDisputes.unshift(record);
    audit(user, null, 'reputation.attribution_dispute_opened', 'attribution_dispute', record.id);
    res.status(201).json({ attributionDispute: record });
  });

  app.get('/api/admin/attribution-disputes', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    res.json({ attributionDisputes });
  });
}
