import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Compass } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { useWorldAvailability } from '../hooks/useWorldAvailability';
import {
  DISTRICT_INK_ACCENTS,
  WORLD_WAYSTONE_ARTIFACT,
} from '../lib/illustratedSpatialSystem';
import { NOCTURNE_PLACES } from '../lib/nocturneNavigation';
import {
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  type NocturneOrientationSnapshot,
  type TransitJourneySnapshot,
} from '../lib/nocturneEvents';
import { LazyIllustratedArtifactViewport } from '../components/world/LazyIllustratedArtifactViewport';

/**
 * Central Nexus — Arrival Courtyard.
 *
 * ZERO floating hero card, ZERO boxed landing page overlay.
 * The live 2.5D/3D city owns the full 100vw canvas; only quiet architectural
 * wayfinding signposts sit cleanly along the ground horizon so users can
 * click straight into any real district or walk the courtyard.
 */
export default function LandingPage() {
  const navigate = useNavigate();
  const { recentProjects, travelToPhysicalDestination, beginInAppNavigation } = useWorld();
  const { theme } = useTheme();
  const worldAvailability = useWorldAvailability();
  const worldEligible = worldAvailability.eligible;
  const [inTransit, setInTransit] = useState(false);
  const [awayFromArrival, setAwayFromArrival] = useState(false);
  const [roaming, setRoaming] = useState(false);

  useEffect(() => {
    if (!worldEligible) return;
    const onJourney = (ev: Event) => {
      const detail = (ev as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };
    const onOrientation = (ev: Event) => {
      const detail = (ev as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (!detail) return;
      const onTransitDeck =
        detail.floorLabel.includes('Platform') || detail.floorLabel.includes('Subway');
      setAwayFromArrival(detail.districtId !== 'central-nexus' || onTransitDeck);
    };
    const onHomeRoam = (ev: Event) => {
      const active = Boolean((ev as CustomEvent<{ active?: boolean }>).detail?.active);
      setRoaming(active);
    };
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    return () => {
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    };
  }, [worldEligible]);

  const latestProject = recentProjects[0] ?? null;
  const destinations = NOCTURNE_PLACES.filter((p) => p.id !== 'central-nexus')
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code));

  if (!worldEligible) {
    const openWorkRoute = (route: string) => {
      beginInAppNavigation(route);
      navigate(route);
    };

    return (
      <div
        data-testid="mobile-work-home"
        className="min-h-full w-full bg-canvas text-ink px-4 sm:px-6 pt-8 pb-12"
      >
        <div className="max-w-2xl mx-auto flex flex-col gap-8">
          <header className="space-y-3 border-b border-[var(--sketch-outline)]/28 pb-6">
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
              Draftwork · Workspace
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.03em] leading-[1.12] text-ink">
              Build, track, and ship projects from anywhere.
            </h1>
            <p className="text-sm text-ink-secondary leading-relaxed max-w-[54ch]">
              {worldAvailability.message ??
                'All Draftwork Work tools, projects, tasks, and collaboration remain available here.'}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => openWorkRoute('/discover')}
                className="min-h-[40px] px-4 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Open Discover</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => openWorkRoute('/dashboard')}
                className="min-h-[40px] px-4 border border-[var(--sketch-outline)]/35 hover:border-accent text-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Dashboard</span>
              </button>
              {latestProject ? (
                <Link
                  to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                  onClick={() =>
                    beginInAppNavigation(`/projects/${encodeURIComponent(latestProject.slug)}`)
                  }
                  className="min-h-[40px] px-1 inline-flex items-center gap-1 text-xs font-bold text-accent hover:underline"
                >
                  <span className="truncate max-w-[200px]">Resume: {latestProject.name}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
          </header>

          <nav aria-label="Workspace sections" className="divide-y divide-line">
            {destinations.map((place) => {
              const inkHex =
                theme === 'dark'
                  ? DISTRICT_INK_ACCENTS[place.id].dark
                  : DISTRICT_INK_ACCENTS[place.id].light;
              return (
                <Link
                  key={place.id}
                  to={place.route}
                  data-testid={`district-signpost-${place.id}`}
                  data-district-id={place.id}
                  data-target-route={place.route}
                  onClick={() => beginInAppNavigation(place.route)}
                  className="group py-3.5 flex items-center justify-between gap-4 hover:text-accent transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="font-mono text-[10px] font-bold shrink-0"
                        style={{ color: inkHex }}
                        aria-hidden="true"
                      >
                        {place.code}
                      </span>
                      <span className="text-[14px] font-bold text-ink group-hover:text-accent truncate">
                        {place.label}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-6 text-xs text-ink-secondary line-clamp-2">
                      {place.purpose}
                    </p>
                  </div>
                  <ArrowUpRight
                    className="w-4 h-4 text-ink-muted group-hover:text-accent shrink-0"
                    aria-hidden="true"
                  />
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
    );
  }

  if (inTransit || awayFromArrival || roaming) {
    return null;
  }

  const travelToDistrict = (districtId: (typeof destinations)[number]['id'], route: string) => {
    travelToPhysicalDestination({
      districtId,
      route,
      mode: 'room',
    });
  };

  const groundGradient =
    theme === 'dark'
      ? 'linear-gradient(180deg, rgba(19,23,38,0) 0%, rgba(19,23,38,0.68) 65%, rgba(19,23,38,0.92) 100%)'
      : 'linear-gradient(180deg, rgba(242,232,212,0) 0%, rgba(242,232,212,0.72) 65%, rgba(242,232,212,0.94) 100%)';

  return (
    <div className="relative h-full w-full pointer-events-none flex flex-col justify-end">
      {/* Ground-level horizon gradient anchoring the open world signage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[190px]"
        style={{ background: groundGradient }}
      />

      {/* Open unboxed world waystone + architectural signpost strip along the bottom edge */}
      <section
        aria-label="Central Nexus district signposts"
        className="relative z-10 pointer-events-auto w-full px-4 sm:px-8 pb-4 sm:pb-5 pt-10 flex flex-col gap-3"
      >
        <div className="flex items-end justify-between gap-4">
          <div className="flex items-end gap-4 min-w-0">
            <div className="hidden md:block shrink-0 -mb-1">
              <LazyIllustratedArtifactViewport
                spec={WORLD_WAYSTONE_ARTIFACT}
                size={76}
                label="Interactive 3D Draftwork Waystone"
              />
            </div>
            <div className="min-w-0">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent flex items-center gap-1.5">
                <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Central Nexus · Arrival Courtyard</span>
              </p>
              <h1 className="mt-0.5 font-display text-lg sm:text-2xl font-bold tracking-[-0.025em] text-ink leading-tight">
                Select a district or walk the city.
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-bold shrink-0">
            {latestProject ? (
              <Link
                to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                className="hidden sm:inline-flex pb-0.5 border-b border-[var(--sketch-outline)]/35 hover:border-accent text-ink hover:text-accent items-center gap-1 transition-colors"
              >
                <span className="truncate max-w-[160px]">Resume: {latestProject.name}</span>
                <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setRoaming(true);
                window.dispatchEvent(
                  new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }),
                );
              }}
              className="pb-0.5 border-b-2 border-accent text-accent hover:text-ink hover:border-ink cursor-pointer transition-colors whitespace-nowrap"
            >
              Walk streets
            </button>
          </div>
        </div>

        {/* Clean single-row open destination signposts (sorted numerically 02→09) */}
        <nav
          aria-label="World districts"
          className="flex items-center gap-x-5 gap-y-2 overflow-x-auto no-scrollbar border-t border-[var(--sketch-outline)]/28 pt-2.5 pr-4"
        >
          {destinations.map((place) => {
            const inkHex =
              theme === 'dark'
                ? DISTRICT_INK_ACCENTS[place.id].dark
                : DISTRICT_INK_ACCENTS[place.id].light;
            return (
              <button
                key={place.id}
                type="button"
                data-testid={`district-signpost-${place.id}`}
                data-district-id={place.id}
                data-target-route={place.route}
                onClick={() => travelToDistrict(place.id, place.route)}
                aria-label={`Enter ${place.label} (${place.worldName})`}
                className="group shrink-0 inline-flex items-center gap-1.5 text-[12px] font-bold text-ink hover:text-accent cursor-pointer transition-colors whitespace-nowrap"
              >
                <span
                  className="font-mono text-[9.5px] font-bold"
                  style={{ color: inkHex }}
                  aria-hidden="true"
                >
                  {place.code}
                </span>
                <span>{place.label}</span>
              </button>
            );
          })}
        </nav>
      </section>
    </div>
  );
}
