/**
 * Declarative modular architecture contracts for Draftwork and optional Nysor integration.
 *
 * Pure, dependency-free domain definitions encoding:
 * - Capability module registry & honest availability state
 * - Declarative Experience Profiles (never grant privileged access)
 * - Extension qualification ladder & trust boundaries
 * - Human-only community rating rubrics (separate from qualification & reputation)
 * - Dual economy separation (internal Credits vs. commercial revenue)
 * - Draftwork Cloud environment specs & cost-safety guardrails
 * - Optional independent Nysor computational engine adapter boundary
 * - AI interaction governance modes (manual / assisted / authorized_automation)
 */

export type CapabilityAvailability =
  | 'live_core'
  | 'live_migration_gated'
  | 'optional_unconfigured'
  | 'planned_infrastructure';

export type CapabilityLayer =
  | 'core'
  | 'collaboration'
  | 'discovery'
  | 'learning'
  | 'professional'
  | 'ecosystem'
  | 'infrastructure'
  | 'external_engine';

export type CapabilityId =
  | 'projects'
  | 'network'
  | 'mentorship'
  | 'organizations'
  | 'opportunities'
  | 'portfolios'
  | 'services'
  | 'extensions'
  | 'credits'
  | 'cloud'
  | 'gaming'
  | 'nysor_lobby'
  | 'ai_assistant'
  | 'nysor_engine';

export interface CapabilityModuleSpec {
  id: CapabilityId;
  name: string;
  layer: CapabilityLayer;
  summary: string;
  availability: CapabilityAvailability;
  isCore: boolean;
  defaultEnabled: boolean;
  route: string | null;
  availabilityNote: string;
  requiredMigration?: string;
}

export const CAPABILITY_REGISTRY: readonly CapabilityModuleSpec[] = Object.freeze([
  {
    id: 'projects',
    name: 'Projects & Workspaces',
    layer: 'core',
    summary: 'Turn early ideas or repositories into collaborative workspaces with tasks, milestones, discussions, and reviewed contributions.',
    availability: 'live_core',
    isCore: true,
    defaultEnabled: true,
    route: '/discover',
    availabilityNote: 'Live across Express fallback and Cloudflare Worker production baseline.',
  },
  {
    id: 'network',
    name: 'Draftwork Network',
    layer: 'collaboration',
    summary: 'Privacy-respecting people discovery, connections, direct/group messaging, topic Spaces, and community events.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/network',
    availabilityNote: 'Live locally; Worker endpoints require additive migration 0012 on production D1.',
    requiredMigration: '0012_v5_draftwork_network.sql',
  },
  {
    id: 'mentorship',
    name: 'Mentorship & Learning',
    layer: 'learning',
    summary: 'Learning plans, mentor connections, and shared technical resources tied to real project growth.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/mentorship',
    availabilityNote: 'Live locally; Worker endpoints require additive migrations 0008–0010 on production D1.',
    requiredMigration: '0008_v3_community_mentorship.sql',
  },
  {
    id: 'organizations',
    name: 'Organizations & Teams',
    layer: 'collaboration',
    summary: 'Manage teams, linked project portfolios, organizational announcements, and role-based permissions.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/organizations',
    availabilityNote: 'Live locally; Worker endpoints require additive migrations 0008–0010 on production D1.',
    requiredMigration: '0009_v3_orgs_opportunities.sql',
  },
  {
    id: 'opportunities',
    name: 'Opportunities & Talent',
    layer: 'professional',
    summary: 'Transparent roles with explicit compensation labels and strictly opt-in talent discovery grounded in shipped work.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/opportunities',
    availabilityNote: 'Live locally; Worker endpoints require additive migrations 0008–0010 on production D1.',
    requiredMigration: '0009_v3_orgs_opportunities.sql',
  },
  {
    id: 'portfolios',
    name: 'Developer Portfolios',
    layer: 'professional',
    summary: 'Evidence-backed case studies, projects, experience, education, awards, recommendations, and portable JSON export.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/dashboard',
    availabilityNote: 'Live locally (/u/:username/portfolio); Worker endpoints require additive migration 0011 on production D1.',
    requiredMigration: '0011_v4_professional_marketplace.sql',
  },
  {
    id: 'services',
    name: 'Services & Scoped Orders',
    layer: 'professional',
    summary: 'Scoped engineering, design, and review service listings with deliverables, messaging, and revision tracking.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: false,
    route: '/services',
    availabilityNote: 'Inquiry & delivery workflow live locally. Payment processing is explicitly unconfigured (no charges or payouts).',
    requiredMigration: '0011_v4_professional_marketplace.sql',
  },
  {
    id: 'extensions',
    name: 'Extensions & Tools Registry',
    layer: 'ecosystem',
    summary: 'Versioned, permission-manifested UI, workflow, integration, and Nysor-compatible tools with transparent qualification tiers.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/extensions',
    availabilityNote: 'Declarative registry, manifest validation, installs, and human ratings live locally; Worker routes require migration 0013 on production D1. No arbitrary code executes in Draftwork Core.',
    requiredMigration: '0013_v6_extensions_credits.sql',
  },
  {
    id: 'credits',
    name: 'Draftwork Points Wallet (DP)',
    layer: 'ecosystem',
    summary: 'Sole spendable in-platform points currency for non-financial customization and convenience items — strictly separate from Professional Reputation and Draftwork Commerce.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/wallet',
    availabilityNote: 'Centralized append-only DP ledger, caps, atomic spending, and reconciliation require migrations 0022–0023 on production D1.',
    requiredMigration: '0022_unified_draftwork_economy.sql',
  },
  {
    id: 'cloud',
    name: 'Draftwork Cloud',
    layer: 'infrastructure',
    summary: 'Linux-first browser development environments, remote desktops, and metered CPU/GPU compute with hard budget guards.',
    availability: 'planned_infrastructure',
    isCore: false,
    defaultEnabled: false,
    route: '/cloud',
    availabilityNote: 'Control-plane console, provider status, and cost guardrails are live at /cloud. External compute provisioning (Coder / Guacamole / GPU) is not connected yet.',
  },
  {
    id: 'ai_assistant',
    name: 'AI Assistant (Optional)',
    layer: 'ecosystem',
    summary: 'Provider-independent, optional helper for explanations, summaries, and authorized tasks. Never mandatory.',
    availability: 'optional_unconfigured',
    isCore: false,
    defaultEnabled: false,
    route: '/assistant',
    availabilityNote: 'Optional supporting tool. Execution requires server-side provider credentials and explicit user intent.',
  },
  {
    id: 'gaming',
    name: 'Draftwork Gaming Hub',
    layer: 'ecosystem',
    summary: 'Missions, collaborative team quests, seasonal events, progression, and contextual leaderboards — separate from Credits and Reputation.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: true,
    route: '/gaming',
    availabilityNote: 'Live locally; Worker routes require additive migration 0014 on production D1.',
    requiredMigration: '0014_v7_draftwork_gaming.sql',
  },
  {
    id: 'nysor_lobby',
    name: 'Nysor Ranked Contributor Lobby',
    layer: 'external_engine',
    summary: 'Optional ranked quest hierarchy (Recruit → Steward), 6 specialization tracks, and transparent discussions for cold-owl/project-nysor.',
    availability: 'live_migration_gated',
    isCore: false,
    defaultEnabled: false,
    route: '/nysor',
    availabilityNote: 'Live locally with read-only public GitHub API snapshot & evidence verifier; Worker routes require migrations 0015–0016 on production D1.',
    requiredMigration: '0015_v8_nysor_lobby.sql',
  },
  {
    id: 'nysor_engine',
    name: 'Nysor Computational Engine (Optional)',
    layer: 'external_engine',
    summary: 'Independent modular computational & engineering graph engine with Dissolvers and hardware-aware constraints.',
    availability: 'optional_unconfigured',
    isCore: false,
    defaultEnabled: false,
    route: null,
    availabilityNote: 'Independent project (cold-owl/project-nysor, HEAD cf4309cb inspected read-only). Draftwork operates fully without Nysor; no live execution runtime is bound.',
  },
]);

export type ExperienceProfileId = 'builder' | 'explorer' | 'learner' | 'organizer' | 'minimal' | 'custom';
export type DashboardFocusId = 'overview' | 'building' | 'exploring' | 'connecting' | 'learning';

export interface ExperienceProfilePreset {
  id: Exclude<ExperienceProfileId, 'custom'>;
  name: string;
  description: string;
  defaultDashboardFocus: DashboardFocusId;
  enabledCapabilities: readonly CapabilityId[];
}

export const EXPERIENCE_PROFILE_PRESETS: readonly ExperienceProfilePreset[] = Object.freeze([
  {
    id: 'builder',
    name: 'Builder',
    description: 'Prioritizes workspaces, tasks, teams, portfolios, and collaborator discovery.',
    defaultDashboardFocus: 'building',
    enabledCapabilities: ['projects', 'portfolios', 'network', 'organizations', 'opportunities'],
  },
  {
    id: 'explorer',
    name: 'Explorer',
    description: 'Prioritizes discovering ideas, people, open roles, communities, and scoped services.',
    defaultDashboardFocus: 'exploring',
    enabledCapabilities: ['projects', 'network', 'opportunities', 'services', 'portfolios'],
  },
  {
    id: 'learner',
    name: 'Learner',
    description: 'Prioritizes mentorship, learning plans, beginner-friendly projects, and peer Spaces.',
    defaultDashboardFocus: 'learning',
    enabledCapabilities: ['projects', 'mentorship', 'network', 'portfolios'],
  },
  {
    id: 'organizer',
    name: 'Organizer',
    description: 'Prioritizes organizations, team coordination, opportunity publishing, and events.',
    defaultDashboardFocus: 'connecting',
    enabledCapabilities: ['projects', 'organizations', 'opportunities', 'network', 'services'],
  },
  {
    id: 'minimal',
    name: 'Minimal Core',
    description: 'Calmest view focused solely on core projects, tasks, and contribution records.',
    defaultDashboardFocus: 'overview',
    enabledCapabilities: ['projects'],
  },
]);

export interface StoredExperiencePreference {
  profileId: ExperienceProfileId;
  enabledCapabilities: CapabilityId[];
  aiMode: AiInteractionMode;
}

export const EXPERIENCE_PROFILE_STORAGE_KEY = 'draftwork_experience_profile';

export type AiInteractionMode = 'manual' | 'assisted' | 'authorized_automation';

export const AI_INTERACTION_MODES: readonly {
  id: AiInteractionMode;
  label: string;
  description: string;
  requiresExplicitConsent: boolean;
}[] = Object.freeze([
  {
    id: 'manual',
    label: 'Manual',
    description: 'Zero AI assistance. Full navigation, collaboration, and project tools remain available.',
    requiresExplicitConsent: false,
  },
  {
    id: 'assisted',
    label: 'Assisted',
    description: 'Optional, user-triggered summaries, explanations, and drafts reviewed by a person.',
    requiresExplicitConsent: true,
  },
  {
    id: 'authorized_automation',
    label: 'Explicitly authorized automation',
    description: 'Narrow, revocable automated workflows explicitly approved by the user with audit records.',
    requiresExplicitConsent: true,
  },
]);

/**
 * Resolves a declarative Experience Profile safely:
 * - Always keeps core capabilities enabled regardless of input.
 * - Filters out unknown capability IDs.
 * - Never grants privileged roles or server permissions.
 */
export function resolveExperienceProfile(input: {
  profileId: ExperienceProfileId;
  customCapabilities?: readonly string[];
  aiMode?: AiInteractionMode;
}): {
  profileId: ExperienceProfileId;
  defaultDashboardFocus: DashboardFocusId;
  enabledCapabilities: CapabilityId[];
  aiMode: AiInteractionMode;
  grantsPrivilegedAccess: false;
} {
  const validIds = new Set<string>(CAPABILITY_REGISTRY.map((c) => c.id));
  const coreIds = CAPABILITY_REGISTRY.filter((c) => c.isCore).map((c) => c.id);
  const preset = EXPERIENCE_PROFILE_PRESETS.find((p) => p.id === input.profileId);

  const requested =
    input.profileId === 'custom'
      ? (input.customCapabilities ?? []).filter((id): id is CapabilityId => validIds.has(id))
      : [...(preset?.enabledCapabilities ?? EXPERIENCE_PROFILE_PRESETS[0].enabledCapabilities)];

  const enabled = [...new Set<CapabilityId>([...coreIds, ...requested])];
  const aiMode: AiInteractionMode =
    input.aiMode === 'assisted' || input.aiMode === 'authorized_automation'
      ? input.aiMode
      : 'manual';

  return {
    profileId: preset || input.profileId === 'custom' ? input.profileId : 'builder',
    defaultDashboardFocus: preset?.defaultDashboardFocus ?? 'overview',
    enabledCapabilities: enabled,
    aiMode,
    grantsPrivilegedAccess: false,
  };
}

export function readSavedExperiencePreference(): StoredExperiencePreference {
  const fallback: StoredExperiencePreference = {
    profileId: 'builder',
    enabledCapabilities: [...EXPERIENCE_PROFILE_PRESETS[0].enabledCapabilities],
    aiMode: 'manual',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(EXPERIENCE_PROFILE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredExperiencePreference>;
    const resolved = resolveExperienceProfile({
      profileId: parsed.profileId ?? 'builder',
      customCapabilities: parsed.enabledCapabilities,
      aiMode: parsed.aiMode,
    });
    return {
      profileId: resolved.profileId,
      enabledCapabilities: resolved.enabledCapabilities,
      aiMode: resolved.aiMode,
    };
  } catch {
    return fallback;
  }
}

export function saveExperiencePreference(pref: StoredExperiencePreference): StoredExperiencePreference {
  const resolved = resolveExperienceProfile({
    profileId: pref.profileId,
    customCapabilities: pref.enabledCapabilities,
    aiMode: pref.aiMode,
  });
  const clean: StoredExperiencePreference = {
    profileId: resolved.profileId,
    enabledCapabilities: resolved.enabledCapabilities,
    aiMode: resolved.aiMode,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(EXPERIENCE_PROFILE_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
  }
  return clean;
}

/* ---------- Qualification vs. Community Ratings vs. Reputation ---------- */

export type ExtensionQualificationStatus = 'submitted' | 'listed' | 'verified' | 'featured';

export const EXTENSION_QUALIFICATION_TIERS: readonly {
  status: ExtensionQualificationStatus;
  label: string;
  isVerified: boolean;
  requirements: string;
}[] = Object.freeze([
  {
    status: 'submitted',
    label: 'Submitted',
    isVerified: false,
    requirements: 'Manifest uploaded and awaiting baseline automated checks. Not publicly listed.',
  },
  {
    status: 'listed',
    label: 'Listed (unverified)',
    isVerified: false,
    requirements: 'Passes baseline safety and format checks. Experimental tools may publish transparently here.',
  },
  {
    status: 'verified',
    label: 'Verified',
    isVerified: true,
    requirements: 'Reviewed for compatibility, documentation, security, dependencies, licensing, maintenance, and provenance.',
  },
  {
    status: 'featured',
    label: 'Featured',
    isVerified: true,
    requirements: 'Curated highlight selected from verified extensions based on reliability and ecosystem usefulness.',
  },
]);

export type RatedEntityType =
  | 'developer'
  | 'lead_developer'
  | 'application'
  | 'project'
  | 'extension'
  | 'organization'
  | 'service_provider';

export interface EntityRatingRubric {
  entityType: RatedEntityType;
  label: string;
  dimensions: readonly string[];
  interactionPrerequisite: string;
}

export const ENTITY_RATING_RUBRICS: readonly EntityRatingRubric[] = Object.freeze([
  {
    entityType: 'developer',
    label: 'Developer',
    dimensions: ['Technical quality', 'Reliability', 'Sincerity', 'Dedication', 'Seriousness', 'Collaboration', 'Project success'],
    interactionPrerequisite: 'Shared project membership, reviewed contribution, or completed collaboration.',
  },
  {
    entityType: 'lead_developer',
    label: 'Lead developer',
    dimensions: ['Leadership', 'Decision-making', 'Accountability', 'Team management', 'Project outcomes'],
    interactionPrerequisite: 'Active or past participation on a project led by the maintainer.',
  },
  {
    entityType: 'application',
    label: 'Application',
    dimensions: ['Quality', 'Usefulness', 'Usability', 'Stability'],
    interactionPrerequisite: 'Verified usage or testing session.',
  },
  {
    entityType: 'project',
    label: 'Project',
    dimensions: ['Execution', 'Completion', 'Impact', 'Achievement of goals'],
    interactionPrerequisite: 'Contributor, reviewer, or verified evaluator.',
  },
  {
    entityType: 'extension',
    label: 'Extension',
    dimensions: ['Quality', 'Maintenance', 'Compatibility', 'Security'],
    interactionPrerequisite: 'Installed and used the extension version.',
  },
  {
    entityType: 'organization',
    label: 'Organization',
    dimensions: ['Professionalism', 'Transparency', 'Reliability', 'Treatment of contributors'],
    interactionPrerequisite: 'Member, contributor, or verified applicant/collaborator.',
  },
  {
    entityType: 'service_provider',
    label: 'Service provider',
    dimensions: ['Quality', 'Uptime', 'Support', 'Transparency'],
    interactionPrerequisite: 'Completed scoped order or verified service engagement.',
  },
]);

export function validateRatingActor(actor: {
  actorKind: 'human' | 'ai' | 'system';
  hasMeaningfulInteraction: boolean;
  isSelfRating: boolean;
}): { ok: boolean; reason?: string } {
  if (actor.actorKind !== 'human') {
    return { ok: false, reason: 'Community ratings must come from real people — AI and automated systems cannot rate entities.' };
  }
  if (actor.isSelfRating) {
    return { ok: false, reason: 'Self-ratings are not allowed.' };
  }
  if (!actor.hasMeaningfulInteraction) {
    return { ok: false, reason: 'Ratings require a meaningful interaction to prevent brigading and fake reviews.' };
  }
  return { ok: true };
}

/* ---------- Dual Economy Separation (Credits vs. Money vs. Trust) ---------- */

export type EconomyConcept =
  | 'draftwork_credits'
  | 'developer_reputation'
  | 'achievements'
  | 'skill_evidence'
  | 'marketplace_revenue'
  | 'seller_payouts';

export function isReputationPurchasable(_source: 'credits' | 'money'): false {
  return false;
}

export function isCreditDirectCashEquivalent(): false {
  return false;
}

export interface CreditLedgerEntry {
  id: string;
  userId: string;
  delta: number;
  reason: 'verified_contribution' | 'maintenance' | 'mentoring' | 'extension_release' | 'cloud_compute' | 'tool_access' | 'refund';
  referenceId: string;
  idempotencyKey: string;
  createdAt: string;
}

/* ---------- Draftwork Cloud Environment Specs (Control-Plane Contract) ---------- */

export type CloudEnvironmentKind =
  | 'linux_dev_container'
  | 'linux_desktop'
  | 'cpu_compute'
  | 'gpu_compute'
  | 'windows_workstation';

export interface CloudEnvironmentSpec {
  kind: CloudEnvironmentKind;
  label: string;
  rolloutPhase: 'first_target' | 'later_with_infra' | 'licensing_required';
  suggestedAdapter: string;
  separateStorageMetering: true;
  autoShutdownRequired: true;
  unlimitedPlanAllowed: false;
  note: string;
}

export const CLOUD_ENVIRONMENT_SPECS: readonly CloudEnvironmentSpec[] = Object.freeze([
  {
    kind: 'linux_dev_container',
    label: 'Linux development environment',
    rolloutPhase: 'first_target',
    suggestedAdapter: 'Coder',
    separateStorageMetering: true,
    autoShutdownRequired: true,
    unlimitedPlanAllowed: false,
    note: 'Browser-accessible dev container with hard idle shutdown and separate persistent storage metering.',
  },
  {
    kind: 'linux_desktop',
    label: 'Linux remote desktop',
    rolloutPhase: 'first_target',
    suggestedAdapter: 'Apache Guacamole',
    separateStorageMetering: true,
    autoShutdownRequired: true,
    unlimitedPlanAllowed: false,
    note: 'Browser remote desktop for users whose local PC cannot run heavy engineering software.',
  },
  {
    kind: 'cpu_compute',
    label: 'Metered CPU compute',
    rolloutPhase: 'later_with_infra',
    suggestedAdapter: 'External compute provider adapter',
    separateStorageMetering: true,
    autoShutdownRequired: true,
    unlimitedPlanAllowed: false,
    note: 'Explicit CPU/RAM metering outside Cloudflare Workers/D1.',
  },
  {
    kind: 'gpu_compute',
    label: 'Metered GPU compute',
    rolloutPhase: 'later_with_infra',
    suggestedAdapter: 'External GPU provider adapter',
    separateStorageMetering: true,
    autoShutdownRequired: true,
    unlimitedPlanAllowed: false,
    note: 'Separate GPU pricing with spending caps and budget alerts.',
  },
  {
    kind: 'windows_workstation',
    label: 'Windows workstation',
    rolloutPhase: 'licensing_required',
    suggestedAdapter: 'Licensed remote workstation adapter',
    separateStorageMetering: true,
    autoShutdownRequired: true,
    unlimitedPlanAllowed: false,
    note: 'Deferred until proper Windows licensing and cost controls are approved.',
  },
]);

/* ---------- Optional Independent Nysor Engine Adapter Contract ---------- */

export interface NysorAdapterStatus {
  configured: boolean;
  runtimeEndpoint: string | null;
  mode: 'unconfigured' | 'connected';
  independentOfDraftworkCore: true;
  message: string;
}

export interface NysorEngineAdapter {
  getStatus(): Promise<NysorAdapterStatus>;
}

export function createUnconfiguredNysorAdapter(): NysorEngineAdapter {
  return {
    async getStatus(): Promise<NysorAdapterStatus> {
      return {
        configured: false,
        runtimeEndpoint: null,
        mode: 'unconfigured',
        independentOfDraftworkCore: true,
        message: 'No standalone Nysor runtime is connected. Draftwork works completely without Nysor.',
      };
    },
  };
}
