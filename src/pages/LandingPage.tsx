import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Footprints, Map as MapIcon, Plus } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { WORLD_WAYSTONE_ARTIFACT } from '../lib/illustratedSpatialSystem';
import { NOCTURNE_PLACES, resolveMasterplanDistrictForRoute } from '../lib/nocturneNavigation';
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
import { IllustratedArtifactViewport } from '../components/world/IllustratedArtifactViewport';

/**
 * Unified 2.5D Illustrated Entry Folio.
 * Pairs a real rotating cel-shaded 3D Waystone emerging directly above the
 * sketchbook navigation card with fast access to every workspace and city walk.
 */
export default function LandingPage() {
  const { projects, recentProjects, enterOverview, viewMode } = useWorld();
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
  }, []);

  if (inTransit || awayFromArrival || roaming || viewMode === 'overview') {
    return null;
  }

  const scrimBg =
    theme === 'dark'
      ? 'radial-gradient(ellipse 72% 65% at 0% 100%, rgba(23,28,48,0.84) 0%, rgba(23,28,48,0.42) 48%, rgba(23,28,48,0) 80%)'
      : 'radial-gradient(ellipse 72% 65% at 0% 100%, rgba(246,239,224,0.88) 0%, rgba(246,239,224,0.46) 48%, rgba(246,239,224,0) 80%)';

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
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{ background: scrimBg }}
      />

      <section
        aria-label="Draftwork world entry"
        className="fixed left-4 right-4 sm:right-auto sm:left-7 bottom-5 sm:bottom-8 max-w-[448px] pointer-events-auto"
      >
        <div className="relative sketch-paper-bg p-5 sm:p-6 pt-6">
          {/* Real 3D cel-shaded Waystone breaking above the top-right edge of the illustrated folio */}
          <div className="hidden sm:block pointer-events-auto absolute -top-[82px] -right-[26px]">
            <IllustratedArtifactViewport
              spec={WORLD_WAYSTONE_ARTIFACT}
              size={148}
              label="Interactive 3D Draftwork Waystone"
            />
          </div>

          <p className="font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-accent">
            Central Nexus · Field Atlas
          </p>
          <h1 className="mt-1.5 pr-2 sm:pr-24 font-display text-[clamp(1.75rem,3.6vw,2.5rem)] font-bold leading-[1.03] tracking-[-0.03em] text-ink">
            Work, learn, and explore in one illustrated world.
          </h1>
          <p className="mt-2.5 text-[13px] leading-relaxed text-ink-secondary">
            Jump straight into your dashboard, projects, wallet, or the 3D Academy—or walk the city streets anytime.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <Link
              to="/academy"
              onClick={() => announceRouteTransition('/academy', 'The Academy')}
              className="h-10 px-4 sketch-btn bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold inline-flex items-center gap-2"
            >
              Open Academy
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              to="/dashboard"
              onClick={() => announceRouteTransition('/dashboard', 'Task Court')}
              className="h-10 px-4 sketch-btn bg-canvas-subtle text-ink text-xs font-bold inline-flex items-center gap-1.5"
            >
              Dashboard
            </Link>
            <Link
              to="/projects/create"
              onClick={() => announceRouteTransition('/projects/create', 'Project Foundry')}
              className="h-10 px-3 sketch-btn bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              New{projects.length > 0 ? ` (${projects.length})` : ''}
            </Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startWalk}
              className="h-8 px-3 sketch-btn bg-canvas-subtle text-ink text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Footprints className="w-3.5 h-3.5 text-accent" />
              Walk city
            </button>
            <button
              type="button"
              onClick={enterOverview}
              className="h-8 px-3 sketch-btn bg-canvas-subtle text-ink text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MapIcon className="w-3.5 h-3.5 text-accent" />
              City atlas
            </button>
          </div>

          <div className="mt-4 pt-3 border-t-2 border-[var(--sketch-outline)]/15 flex flex-wrap items-center gap-2 text-[11.5px] font-semibold">
            {latestProject ? (
              <>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-ink-muted">
                  <Clock className="w-3 h-3 text-accent" />
                  Resume
                </span>
                <Link
                  to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                  className="text-accent underline underline-offset-2 truncate max-w-[160px]"
                >
                  {latestProject.name}
                </Link>
              </>
            ) : null}
            {quickPlaces.map((place) => (
              <Link
                key={place.id}
                to={place.route}
                onClick={() => announceRouteTransition(place.route, place.label)}
                className="px-2 py-0.5 rounded-md border border-[var(--sketch-outline)]/35 bg-canvas-subtle text-ink hover:border-[var(--sketch-outline)] transition-colors"
              >
                {place.label}
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
