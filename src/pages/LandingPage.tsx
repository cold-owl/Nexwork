import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Footprints, Map as MapIcon, Plus } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { NOCTURNE_PLACES } from '../lib/nocturneNavigation';
import { resolveMasterplanDistrictForRoute } from '../lib/nocturneNavigation';
import {
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  type NocturneOrientationSnapshot,
  type SpatialTransitionSnapshot,
  type TransitJourneySnapshot,
} from '../lib/nocturneEvents';

/**
 * Unified NOCTURNE Home Front Door.
 *
 * Uses the exact same plain-language place taxonomy (`NOCTURNE_PLACES`) as the
 * top navigation, Places drawer, and Command Palette — removing the duplicate
 * overlapping Index sheet and eliminating mixed city/app labels.
 */
export default function LandingPage() {
  const {
    projects,
    recentProjects,
    enterOverview,
    viewMode,
  } = useWorld();
  const { theme } = useTheme();
  const [inTransit, setInTransit] = useState(false);
  const [awayFromArrival, setAwayFromArrival] = useState(false);
  const [roaming, setRoaming] = useState(false);

  useEffect(() => {
    const onJourney = (ev: Event) => {
      const detail = (ev as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };
    const onOrientation = (ev: Event) => {
      const detail = (ev as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (!detail) return;
      const onTransitDeck =
        detail.floorLabel.includes('Platform') ||
        detail.floorLabel.includes('Subway');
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
  }, []);

  if (inTransit || awayFromArrival || roaming || viewMode === 'overview') {
    return null;
  }

  const scrimBg =
    theme === 'dark'
      ? 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(9,11,18,0.94) 0%, rgba(11,13,22,0.8) 38%, rgba(14,16,28,0.3) 64%, rgba(10,12,20,0) 86%)'
      : 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(243,241,247,0.96) 0%, rgba(235,232,243,0.84) 42%, rgba(226,222,238,0.34) 68%, rgba(243,241,247,0) 88%)';

  const mobileScrimBg =
    theme === 'dark'
      ? 'linear-gradient(to top, rgba(9,11,18,0.96) 0%, rgba(11,13,22,0.86) 40%, rgba(14,16,28,0.32) 62%, rgba(10,12,20,0) 80%)'
      : 'linear-gradient(to top, rgba(243,241,247,0.96) 0%, rgba(235,232,243,0.88) 40%, rgba(226,222,238,0.32) 62%, rgba(243,241,247,0) 80%)';

  const latestProject = recentProjects[0] ?? null;
  const quickPlaces = NOCTURNE_PLACES.filter((p) => p.showInQuickStrip);

  const startWalk = () => {
    setRoaming(true);
    window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
  };

  const announceRouteTransition = (route: string, label: string) => {
    const toDistrictId = resolveMasterplanDistrictForRoute(route, '');
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId: toDistrictId } }),
    );
    window.dispatchEvent(
      new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
        detail: {
          type: 'environmental',
          phase: 'transitioning',
          label,
          toDistrictId,
          progress: 0.25,
        },
      }),
    );
  };

  return (
    <div className="relative h-full w-full pointer-events-none">
      {/* Seamless atmospheric edge scrim keeping the architectural rotunda open */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 hidden sm:block"
        style={{ background: scrimBg }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 sm:hidden"
        style={{ background: mobileScrimBg }}
      />

      {/* Calm, Unified Entry Panel (Zero Boxes, Consistent Taxonomy) */}
      <section
        aria-label="Draftwork world entry"
        className="fixed left-5 right-5 sm:right-auto sm:left-8 bottom-[36px] sm:bottom-[52px] max-w-[430px] pointer-events-auto"
      >
        <p className="editorial-rise flex items-center gap-2 text-[11px] font-mono tracking-[0.08em] uppercase mb-2 text-accent">
          <span aria-hidden="true" className="w-5 h-[1px] bg-accent/70" />
          Central Nexus · Home
        </p>
        <h1 className="editorial-rise-delay-1 font-display text-[clamp(2rem,4.1vw,3.25rem)] font-semibold leading-[0.98] tracking-[-0.04em] text-ink [text-wrap:balance]">
          Work, learn, and explore in one place.
        </h1>
        <p className="editorial-rise-delay-2 mt-3 text-[13.5px] sm:text-[14.5px] leading-[1.58] text-ink-secondary max-w-[42ch]">
          Jump straight to your dashboard, projects, docs, wallet, or academy—or step outside to walk the city anytime.
        </p>

        {/* Primary fast-path workspace actions */}
        <div className="editorial-rise-delay-3 mt-6 flex flex-wrap items-center gap-4">
          <Link
            to="/dashboard"
            onClick={() => announceRouteTransition('/dashboard', 'Task Court')}
            className="h-10 px-5 bg-accent-solid hover:bg-accent-solid-hover text-[#f5f2fb] text-[13px] font-medium tracking-[-0.01em] inline-flex items-center gap-2 transition-colors"
          >
            Open dashboard
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>

          <Link
            to="/discover"
            onClick={() => announceRouteTransition('/discover', 'Project District')}
            className="h-10 px-1 text-[13px] font-medium tracking-[-0.01em] text-ink border-b border-line-strong hover:border-accent hover:text-accent inline-flex items-center gap-1.5 transition-colors"
          >
            Projects{projects.length > 0 ? ` (${projects.length})` : ''}
          </Link>

          <Link
            to="/projects/create"
            onClick={() => announceRouteTransition('/projects/create', 'Project Foundry')}
            className="h-10 px-1 text-[12.5px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </Link>
        </div>

        {/* Optional spatial exploration shortcuts */}
        <div className="editorial-rise-delay-3 mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] font-medium text-ink-secondary">
          <button
            type="button"
            onClick={startWalk}
            className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
          >
            <Footprints className="w-3.5 h-3.5 text-accent" />
            Walk city
          </button>
          <button
            type="button"
            onClick={enterOverview}
            className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
          >
            <MapIcon className="w-3.5 h-3.5 opacity-80" />
            City atlas
          </button>
        </div>

        {/* Unified plain-language quick jump row + returning user resume */}
        <div className="editorial-rise-delay-3 mt-5 pt-4 border-t border-line/60 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] font-medium">
          {latestProject ? (
            <>
              <span className="inline-flex items-center gap-1 text-ink-muted font-mono text-[10.5px] uppercase tracking-[0.06em]">
                <Clock className="w-3 h-3 text-accent" />
                Resume
              </span>
              <Link
                to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                className="text-ink hover:text-accent underline underline-offset-4 decoration-line-strong hover:decoration-accent transition-colors truncate max-w-[200px]"
              >
                {latestProject.name}
              </Link>
              <span className="text-ink-muted/50" aria-hidden="true">·</span>
            </>
          ) : null}
          {quickPlaces.map((place) => (
            <Link
              key={place.id}
              to={place.route}
              onClick={() => announceRouteTransition(place.route, place.label)}
              className="text-ink-secondary hover:text-ink transition-colors"
            >
              {place.label}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
