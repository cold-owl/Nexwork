import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { updatePageSeo } from '../lib/seo';
import { NysorLobbyPanel } from '../components/gaming/NysorLobbyPanel';
import { SpatialStage } from '../components/spatial/SpatialStage';

const NYSOR_RANK_TIERS = [
  { stage: 0, label: 'Recruit', detail: 'Entry contributor tier — verified starter quests and codebase orientation.' },
  { stage: 1, label: 'Engineer', detail: 'Independent subsystem fixes, automated tests, and reviewable patches.' },
  { stage: 2, label: 'Lead', detail: 'Coordinates multi-part deliverables, mentoring, and delegated task reviews.' },
  { stage: 3, label: 'Architect', detail: 'Shapes core runtime interfaces, Dissolver contracts, and performance budgets.' },
  { stage: 4, label: 'Steward', detail: 'Long-term custodian overseeing roadmap integrity and release discipline.' },
] as const;

export default function NysorLobbyPage() {
  const [activeRank, setActiveRank] = useState(2);

  useEffect(() => {
    updatePageSeo({
      title: 'Nysor Ranked Contributor Lobby',
      description:
        'Progress from Recruit to Steward through real Nysor engineering quests, independent specialization tracks, hierarchical task delegation, and transparent rank-based discussions.',
      path: '/nysor',
    });
  }, []);

  const currentTier = NYSOR_RANK_TIERS[activeRank] ?? NYSOR_RANK_TIERS[0];

  return (
    <div className="min-h-full">
      <section className="relative overflow-hidden border-b border-line bg-[radial-gradient(ellipse_90%_85%_at_18%_0%,rgba(118,41,217,0.14)_0%,transparent_72%)]">
        <div className="pointer-events-none absolute inset-0 lg:left-[28%] opacity-35">
          <SpatialStage
            kind="nysor"
            frameless
            data={{ stage: activeRank, seed: 'nysor-lobby' }}
            heightClass="h-full"
          />
        </div>

        <div className="relative max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Link
              to="/gaming"
              className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted hover:text-ink transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Draftwork Gaming
            </Link>
            <span className="text-[11px] font-mono text-accent uppercase tracking-[0.16em]">
              Tier 0{activeRank + 1} / {currentTier.label}
            </span>
          </div>

          <div className="max-w-xl">
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
              Nysor sanctuary
            </h1>
            <p className="mt-3 text-sm text-ink-secondary leading-relaxed max-w-lg">
              {currentTier.detail}
            </p>
          </div>
        </div>

        {/* Interactive 5-tier open hairline rank selector strip */}
        <div className="border-t border-line overflow-x-auto">
          <div
            role="radiogroup"
            aria-label="Inspect Nysor rank elevation"
            className="max-w-[1360px] mx-auto px-5 md:px-10 flex items-stretch gap-x-8 sm:gap-x-12 min-w-[520px]"
          >
            {NYSOR_RANK_TIERS.map((tier) => {
              const selected = tier.stage === activeRank;
              return (
                <button
                  key={tier.label}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setActiveRank(tier.stage)}
                  className={`relative py-4 text-left transition-colors cursor-pointer whitespace-nowrap ${
                    selected ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary'
                  }`}
                >
                  {selected ? (
                    <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden="true" />
                  ) : null}
                  <span className={`block font-mono text-[10px] tracking-[0.14em] ${selected ? 'text-accent' : 'text-ink-muted'}`}>
                    0{tier.stage + 1}
                  </span>
                  <span className="block font-display text-sm sm:text-base font-medium mt-0.5">
                    {tier.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10">
        <NysorLobbyPanel />
      </div>
    </div>
  );
}
