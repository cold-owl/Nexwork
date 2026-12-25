import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import {
  AI_INTERACTION_MODES,
  CAPABILITY_REGISTRY,
  CLOUD_ENVIRONMENT_SPECS,
  ENTITY_RATING_RUBRICS,
  EXPERIENCE_PROFILE_PRESETS,
  EXPERIENCE_PROFILE_STORAGE_KEY,
  EXTENSION_QUALIFICATION_TIERS,
  createUnconfiguredNysorAdapter,
  isCreditDirectCashEquivalent,
  isReputationPurchasable,
  readSavedExperiencePreference,
  resolveExperienceProfile,
  saveExperiencePreference,
  type AiInteractionMode,
  type CapabilityAvailability,
  type CapabilityId,
  type ExperienceProfileId,
  type NysorAdapterStatus,
  type StoredExperiencePreference,
} from '../lib/ecosystem';
import { updatePageSeo } from '../lib/seo';
import { Button } from '../components/ui/Button';

type ModuleFilter = 'all' | 'available' | 'planned';

const AVAILABILITY_LABELS: Record<CapabilityAvailability, string> = {
  live_core: 'Live core',
  live_migration_gated: 'Live locally · Worker D1 migration pending',
  optional_unconfigured: 'Optional · unconfigured',
  planned_infrastructure: 'Planned infrastructure',
};

const ROLLOUT_LABELS = {
  first_target: 'First target',
  later_with_infra: 'Later with external infra',
  licensing_required: 'Deferred · licensing required',
} as const;

const LAYER_LABELS = {
  core: 'Core',
  collaboration: 'Collaboration',
  discovery: 'Discovery',
  learning: 'Learning',
  professional: 'Professional',
  ecosystem: 'Ecosystem',
  infrastructure: 'Infrastructure',
  external_engine: 'External engine',
} as const;

function availabilityToneClass(availability: CapabilityAvailability): string {
  switch (availability) {
    case 'live_core':
      return 'text-ok';
    case 'live_migration_gated':
      return 'text-warn';
    case 'optional_unconfigured':
    case 'planned_infrastructure':
    default:
      return 'text-ink-muted';
  }
}

export default function EcosystemPage() {
  const [preference, setPreference] = useState<StoredExperiencePreference>(() =>
    readSavedExperiencePreference(),
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('all');
  const [nysorStatus, setNysorStatus] = useState<NysorAdapterStatus | null>(null);

  useEffect(() => {
    updatePageSeo({
      title: 'Ecosystem & Modularity',
      description:
        'Configure your Draftwork experience profile, inspect live and planned capability modules, and review trust, economy, and independent engine principles.',
      path: '/ecosystem',
    });
  }, []);

  useEffect(() => {
    let active = true;
    createUnconfiguredNysorAdapter()
      .getStatus()
      .then((status) => {
        if (active) setNysorStatus(status);
      })
      .catch(() => {
        if (active) setNysorStatus(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  const resolvedProfile = useMemo(
    () =>
      resolveExperienceProfile({
        profileId: preference.profileId,
        customCapabilities: preference.enabledCapabilities,
        aiMode: preference.aiMode,
      }),
    [preference],
  );

  const enabledSet = useMemo(
    () => new Set<CapabilityId>(resolvedProfile.enabledCapabilities),
    [resolvedProfile.enabledCapabilities],
  );

  const toggleableModules = useMemo(
    () =>
      CAPABILITY_REGISTRY.filter(
        (mod) =>
          !mod.isCore &&
          (mod.availability === 'live_migration_gated' || mod.availability === 'optional_unconfigured'),
      ),
    [],
  );

  const filteredModules = useMemo(() => {
    if (moduleFilter === 'available') {
      return CAPABILITY_REGISTRY.filter(
        (mod) => mod.availability === 'live_core' || mod.availability === 'live_migration_gated',
      );
    }
    if (moduleFilter === 'planned') {
      return CAPABILITY_REGISTRY.filter(
        (mod) =>
          mod.availability === 'optional_unconfigured' || mod.availability === 'planned_infrastructure',
      );
    }
    return CAPABILITY_REGISTRY;
  }, [moduleFilter]);

  const applyPreference = (next: StoredExperiencePreference, notice: string) => {
    const clean = saveExperiencePreference(next);
    setPreference(clean);
    setSavedNotice(notice);
  };

  const handleSelectPreset = (profileId: Exclude<ExperienceProfileId, 'custom'>) => {
    const preset = EXPERIENCE_PROFILE_PRESETS.find((p) => p.id === profileId);
    if (!preset) return;
    applyPreference(
      {
        profileId,
        enabledCapabilities: [...preset.enabledCapabilities],
        aiMode: preference.aiMode,
      },
      `Saved ${preset.name} profile locally.`,
    );
  };

  const handleToggleModule = (capabilityId: CapabilityId) => {
    const nextEnabled = new Set<CapabilityId>(resolvedProfile.enabledCapabilities);
    if (nextEnabled.has(capabilityId)) {
      nextEnabled.delete(capabilityId);
    } else {
      nextEnabled.add(capabilityId);
    }
    applyPreference(
      {
        profileId: 'custom',
        enabledCapabilities: [...nextEnabled],
        aiMode: preference.aiMode,
      },
      'Updated custom module preferences.',
    );
  };

  const handleSelectAiMode = (aiMode: AiInteractionMode) => {
    const label = AI_INTERACTION_MODES.find((m) => m.id === aiMode)?.label ?? aiMode;
    applyPreference(
      {
        profileId: preference.profileId,
        enabledCapabilities: [...resolvedProfile.enabledCapabilities],
        aiMode,
      },
      `AI interaction mode set to ${label}.`,
    );
  };

  const handleReset = () => {
    const builder = EXPERIENCE_PROFILE_PRESETS[0];
    applyPreference(
      {
        profileId: builder.id,
        enabledCapabilities: [...builder.enabledCapabilities],
        aiMode: 'manual',
      },
      'Reset to Builder default with manual AI mode.',
    );
  };

  const reputationPurchasable =
    isReputationPurchasable('credits') || isReputationPurchasable('money');
  const creditsCashEquivalent = isCreditDirectCashEquivalent();

  const liveCount = CAPABILITY_REGISTRY.filter(
    (m) => m.availability === 'live_core' || m.availability === 'live_migration_gated',
  ).length;
  const plannedCount = CAPABILITY_REGISTRY.length - liveCount;

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16">
      {/* Header */}
      <header className="max-w-3xl pb-8 border-b border-line">
        <p className="text-xs font-medium text-ink-muted">Ecosystem architecture</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">
          Ecosystem &amp; modularity
        </h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary max-w-[65ch]">
          Simple outside, powerful inside. Choose the capabilities you want today and leave the rest out of the way. Every optional module, AI helper, and external engine stays decoupled from core collaboration.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 font-medium text-accent hover:text-accent-hover transition-colors"
          >
            Open dashboard
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <span className="text-ink-muted tabular-nums text-xs">
            {liveCount} live modules · {plannedCount} optional or planned · Stored locally via {EXPERIENCE_PROFILE_STORAGE_KEY}
          </span>
        </div>
      </header>

      {/* Section 1: Experience Profile */}
      <section aria-labelledby="experience-profile-heading" className="py-10 border-b border-line">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 id="experience-profile-heading" className="text-xl font-semibold tracking-tight text-ink">
              01. Experience profile
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Pick a calm starting point for how Draftwork opens for you. Profiles only configure local interface defaults and default Dashboard focus — they never grant privileged roles or hide core work.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {savedNotice ? (
              <span role="status" className="inline-flex items-center gap-1.5 text-xs text-ok">
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {savedNotice}
              </span>
            ) : null}
            <Button variant="secondary" size="sm" onClick={handleReset}>
              Reset default
            </Button>
          </div>
        </div>

        {/* Preset selector */}
        <div
          role="radiogroup"
          aria-label="Choose an experience profile"
          className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
        >
          {EXPERIENCE_PROFILE_PRESETS.map((preset) => {
            const active = preference.profileId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectPreset(preset.id)}
                className={`text-left rounded-lg border p-4 transition-colors duration-150 cursor-pointer flex flex-col justify-between gap-3 ${
                  active
                    ? 'border-accent bg-accent-soft text-ink'
                    : 'border-line bg-surface hover:bg-surface-hover text-ink'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{preset.name}</span>
                    {active ? (
                      <span className="text-xs font-medium text-accent">Active</span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                    {preset.description}
                  </p>
                </div>
                <span className="text-xs text-ink-muted tabular-nums">
                  {preset.enabledCapabilities.length} modules · Focus: {preset.defaultDashboardFocus}
                </span>
              </button>
            );
          })}
        </div>

        {preference.profileId === 'custom' ? (
          <p className="mt-3 text-xs text-ink-secondary">
            Using a <span className="font-medium text-ink">Custom</span> combination ({resolvedProfile.enabledCapabilities.length} modules enabled). Select any preset above to revert to a curated profile.
          </p>
        ) : null}

        {/* Optional module preferences & AI mode */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7">
            <h3 className="text-sm font-semibold text-ink">Optional capabilities in your workspace</h3>
            <p className="mt-1 text-xs text-ink-secondary">
              Core projects, tasks, and contribution records stay enabled for every profile.
            </p>
            <div className="mt-4 divide-y divide-line border-t border-b border-line">
              {toggleableModules.map((mod) => {
                const enabled = enabledSet.has(mod.id);
                return (
                  <div key={mod.id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-medium text-ink">{mod.name}</span>
                        <span className="text-xs text-ink-muted">· {LAYER_LABELS[mod.layer]}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-secondary">{mod.summary}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={`Toggle ${mod.name}`}
                      onClick={() => handleToggleModule(mod.id)}
                      className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                        enabled
                          ? 'bg-accent-solid text-white border-transparent hover:bg-accent-solid-hover'
                          : 'bg-surface text-ink-secondary border-line-strong hover:bg-surface-hover hover:text-ink'
                      }`}
                    >
                      {enabled ? 'Enabled' : 'Hidden'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5">
            <h3 className="text-sm font-semibold text-ink">AI interaction mode</h3>
            <p className="mt-1 text-xs text-ink-secondary">
              AI is optional supporting infrastructure. Draftwork never requires it to build, collaborate, or earn trust.
            </p>
            <div
              role="radiogroup"
              aria-label="AI interaction mode"
              className="mt-4 divide-y divide-line border-t border-b border-line"
            >
              {AI_INTERACTION_MODES.map((mode) => {
                const selected = preference.aiMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectAiMode(mode.id)}
                    className={`w-full text-left py-3.5 px-3 -mx-3 rounded-md transition-colors duration-150 cursor-pointer flex items-start justify-between gap-4 ${
                      selected ? 'bg-accent-soft' : 'hover:bg-surface-hover'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-medium text-ink">{mode.label}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                        {mode.description}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 pt-0.5 whitespace-nowrap ${
                        selected ? 'text-accent' : 'text-ink-muted'
                      }`}
                    >
                      {selected ? 'Selected' : 'Select'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Capability Registry */}
      <section aria-labelledby="capabilities-heading" className="py-10 border-b border-line">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 id="capabilities-heading" className="text-xl font-semibold tracking-tight text-ink">
              02. Capability modules
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              An honest inventory of every module in the ecosystem — distinguishing core production features, locally live modules awaiting production D1 migrations, optional integrations, and planned infrastructure.
            </p>
          </div>
          <div
            role="group"
            aria-label="Filter capability modules"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-canvas-subtle border border-line"
          >
            {(
              [
                { id: 'all', label: `All (${CAPABILITY_REGISTRY.length})` },
                { id: 'available', label: `Live (${liveCount})` },
                { id: 'planned', label: `Optional & planned (${plannedCount})` },
              ] as const
            ).map((item) => {
              const active = moduleFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setModuleFilter(item.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-surface text-ink border border-line'
                      : 'text-ink-secondary hover:text-ink border border-transparent'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-6 rounded-lg border border-line bg-surface overflow-hidden divide-y divide-line">
          {filteredModules.map((mod) => {
            const enabledInProfile = enabledSet.has(mod.id);
            return (
              <div
                key={mod.id}
                className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4"
              >
                <div className="min-w-0 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h3 className="text-sm font-semibold text-ink">{mod.name}</h3>
                    <span className="text-xs text-ink-muted" aria-hidden="true">·</span>
                    <span className="text-xs text-ink-muted">{LAYER_LABELS[mod.layer]}</span>
                    <span className="text-xs text-ink-muted" aria-hidden="true">·</span>
                    <span className={`text-xs font-medium ${availabilityToneClass(mod.availability)}`}>
                      {AVAILABILITY_LABELS[mod.availability]}
                    </span>
                    {mod.isCore ? (
                      <>
                        <span className="text-xs text-ink-muted" aria-hidden="true">·</span>
                        <span className="text-xs text-ink-secondary">Always on</span>
                      </>
                    ) : enabledInProfile ? (
                      <>
                        <span className="text-xs text-ink-muted" aria-hidden="true">·</span>
                        <span className="text-xs text-accent">In profile</span>
                      </>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                    {mod.summary}
                  </p>
                  <p className="mt-1.5 text-xs text-ink-muted">
                    {mod.availabilityNote}
                    {mod.requiredMigration ? ` (${mod.requiredMigration})` : ''}
                  </p>
                </div>

                <div className="shrink-0 flex items-center md:pt-0.5">
                  {mod.route ? (
                    <Link
                      to={mod.route}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors whitespace-nowrap"
                    >
                      Open module
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  ) : (
                    <span className="text-xs text-ink-muted whitespace-nowrap">
                      Not deployed yet
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 3: Trust, Qualification & Economy */}
      <section aria-labelledby="principles-heading" className="py-10 border-b border-line">
        <h2 id="principles-heading" className="text-xl font-semibold tracking-tight text-ink">
          03. Trust, qualification &amp; economy boundaries
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary max-w-[65ch]">
          Draftwork separates objective verification, human community feedback, internal contribution credits, and real-world revenue so incentives stay transparent and hard to game.
        </p>

        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Qualification ladder */}
          <div className="lg:col-span-7">
            <h3 className="text-sm font-semibold text-ink">Extension qualification ladder</h3>
            <p className="mt-1 text-xs text-ink-secondary">
              Qualification measures baseline safety, documentation, and review status — separate from popularity or community ratings.
            </p>
            <ol className="mt-4 divide-y divide-line border-t border-b border-line">
              {EXTENSION_QUALIFICATION_TIERS.map((tier, index) => (
                <li key={tier.status} className="py-3.5 flex items-baseline gap-4">
                  <span className="font-mono text-xs text-ink-muted tabular-nums shrink-0">
                    {String(index + 1).padStart(2, '0')}.
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="text-sm font-medium text-ink">{tier.label}</span>
                      <span className="text-xs text-ink-muted">
                        · {tier.isVerified ? 'Reviewed & verified' : 'Unverified'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                      {tier.requirements}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* Three separated economic systems + independent progression tracks */}
          <div className="lg:col-span-5">
            <h3 className="text-sm font-semibold text-ink">Three separated economic systems</h3>
            <p className="mt-1 text-xs text-ink-secondary">
              DP, Professional Reputation, and real-money commerce stay strictly separated. Gaming GP and Nysor NP track progression only.
            </p>
            <dl className="mt-4 divide-y divide-line border-t border-b border-line text-sm">
              <div className="py-3">
                <dt className="font-medium text-ink">
                  <Link to="/wallet" className="hover:text-accent">Draftwork Points (DP)</Link>
                </dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  The single spendable in-platform points currency for non-financial customization and convenience items. Direct cash equivalent: {creditsCashEquivalent ? 'Yes' : 'No'}. Historical DWC balances stay preserved read-only pending approved conversion.
                </dd>
              </div>
              <div className="py-3">
                <dt className="font-medium text-ink">
                  <Link to="/achievements" className="hover:text-accent">Professional Reputation (PR)</Link>
                </dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Earned strictly from reviewed contributions, maintenance, and shipped work. Purchasable with DP or money: {reputationPurchasable ? 'Yes' : 'No'}.
                </dd>
              </div>
              <div className="py-3">
                <dt className="font-medium text-ink">
                  <Link to="/services" className="hover:text-accent">Real-money economy &amp; commercial plans</Link>
                </dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Scoped freelance orders, memberships, and sponsored challenges run strictly outside DP and PR. Payment processing and seller payouts remain unconfigured until explicitly approved.
                </dd>
              </div>
              <div className="py-3">
                <dt className="font-medium text-ink">
                  <Link to="/gaming" className="hover:text-accent">Gaming progression (GP)</Link>
                </dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Tracks levels and leaderboards in Draftwork Gaming. Eligible accepted missions also award universal DP under pilot policy.
                </dd>
              </div>
              <div className="py-3">
                <dt className="font-medium text-ink">
                  <Link to="/nysor" className="hover:text-accent">Nysor progression (NP)</Link>
                </dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  Tracks contributor rank (Recruit → Steward) across 6 Nysor specializations. Eligible accepted quests also award universal DP; maintainer authority stays separate.
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Community rating rubrics */}
        <details className="mt-8 rounded-lg border border-line bg-surface">
          <summary className="px-5 py-4 text-sm font-medium text-ink cursor-pointer select-none hover:bg-surface-hover transition-colors flex flex-wrap items-center justify-between gap-2">
            <span>Human-only community rating rubrics ({ENTITY_RATING_RUBRICS.length} entity types)</span>
            <span className="text-xs font-normal text-ink-muted">
              AI and automated systems never rate entities
            </span>
          </summary>
          <div className="px-5 pb-5 border-t border-line divide-y divide-line">
            {ENTITY_RATING_RUBRICS.map((rubric) => (
              <div key={rubric.entityType} className="py-3.5 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4">
                <div className="md:col-span-3">
                  <p className="text-sm font-medium text-ink">{rubric.label}</p>
                </div>
                <div className="md:col-span-5">
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    {rubric.dimensions.join(' · ')}
                  </p>
                </div>
                <div className="md:col-span-4">
                  <p className="text-xs leading-relaxed text-ink-muted">
                    Prerequisite: {rubric.interactionPrerequisite}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </details>
      </section>

      {/* Section 4: Draftwork Cloud & Independent Nysor Engine */}
      <section aria-labelledby="infra-heading" className="pt-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-7">
          <h2 id="infra-heading" className="text-xl font-semibold tracking-tight text-ink">
            04. Draftwork Cloud roadmap
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            Control-plane metadata stays on Workers and D1; actual environments run on separate compute providers with mandatory idle auto-shutdown, separate storage metering, and no unlimited plans.
          </p>
          <div className="mt-5 divide-y divide-line border-t border-b border-line">
            {CLOUD_ENVIRONMENT_SPECS.map((spec) => (
              <div key={spec.kind} className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="min-w-0 max-w-md">
                  <p className="text-sm font-medium text-ink">{spec.label}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">{spec.note}</p>
                </div>
                <div className="sm:text-right shrink-0 text-xs text-ink-muted">
                  <p className="font-medium text-ink-secondary">{ROLLOUT_LABELS[spec.rolloutPhase]}</p>
                  <p className="mt-0.5">{spec.suggestedAdapter}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4">
            <Link
              to="/cloud"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
            >
              Open Draftwork Cloud control plane
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5">
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            05. Nysor engine boundary
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            Nysor (<span className="font-mono text-xs text-ink">cold-owl/project-nysor</span>) is an independent modular computational and engineering graph engine — owned and developed separately from Draftwork.
          </p>
          <div className="mt-5 rounded-lg border border-line bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-ink-muted">Runtime binding</span>
              <span className="font-medium text-ink">
                {nysorStatus ? (nysorStatus.configured ? 'Connected' : 'Unconfigured') : 'Checking...'}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-ink-secondary">
              {nysorStatus?.message ??
                'No standalone Nysor runtime is connected. Draftwork works completely without Nysor.'}
            </p>
            <div className="pt-3 border-t border-line text-xs leading-relaxed text-ink-muted space-y-1.5">
              <p>Draftwork operates fully without Nysor.</p>
              <p>Nysor operates independently without Draftwork.</p>
              <p>Draftwork coordinates community, marketplace discovery, and contributor quests via optional adapters — without modifying Nysor&apos;s engine.</p>
            </div>
            <div className="pt-2">
              <Link
                to="/nysor"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
              >
                Open Nysor contributor lobby
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
