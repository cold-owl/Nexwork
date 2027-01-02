import { memo, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Compass, LayoutGrid, RefreshCw } from 'lucide-react';
import { useWorldLanding } from '../app/WorldContext';
import { useSpatialPresentation } from '../app/SpatialContext';
import { useTheme } from '../app/ThemeContext';
import { useWorldAvailability } from '../hooks/useWorldAvailability';
import {
  DISTRICT_INK_ACCENTS,
  WORLD_WAYSTONE_ARTIFACT,
} from '../lib/illustratedSpatialSystem';
import { NOCTURNE_PLACES } from '../lib/nocturneNavigation';
import { isWalkingCameraMode } from '../lib/thirdPersonCamera';
import { NOCTURNE_HOME_ROAM_EVENT } from '../lib/nocturneEvents';
import {
  deriveWorldLifecycle,
  getWorldArrivalSnapshot,
  publishArrivalHomeRoam,
  shouldHideLandingSignposts,
  subscribeWorldArrival,
  type WorldArrivalSnapshot,
} from '../lib/worldArrivalState';
import { LazyIllustratedArtifactViewport } from '../components/world/LazyIllustratedArtifactViewport';

/**
 * Central Nexus — Arrival Courtyard.
 *
 * Rehydrates synchronously from the authoritative `worldArrivalState` store so
 * transient orientation/transit/home-roam events fired prior to mount (or across
 * Browser Back/Forward) never leave the start screen blank or stale.
 *
 * Integrated unboxed horizon strip — zero floating modal card over the World.
 */
function LandingPage() {
  const navigate = useNavigate();
  const {
    recentProjects,
    lastWorkRoute,
    worldReady,
    worldFallback,
    worldError,
    retryWorld3D,
    travelToPhysicalDestination,
    beginInAppNavigation,
  } = useWorldLanding();
  const { renderSettings, updateRenderSettings } = useSpatialPresentation();
  const { theme } = useTheme();
  const worldAvailability = useWorldAvailability();
  const full3DEligible = worldAvailability.full3DEligible;

  // Authoritative initial rehydration — never starts stale from missed events.
  const [arrival, setArrival] = useState<WorldArrivalSnapshot>(() =>
    getWorldArrivalSnapshot(),
  );

  useEffect(() => {
    setArrival(getWorldArrivalSnapshot());
    return subscribeWorldArrival(setArrival);
  }, []);

  // Preserve authoritative roaming/transit/location state across LandingPage remounts.
  // Explicit home-return actions in WorldContext reset this store before navigation.
  // Mounting this view must never cancel a live exploration session.

  const lifecycle = deriveWorldLifecycle({
    full3DEligible,
    worldReady,
    worldFallback,
    worldError,
  });
  const showDesktopFallbackControls = full3DEligible && (lifecycle === 'fallback' || lifecycle === 'error');

  const hideSignposts = shouldHideLandingSignposts({
    lifecycle,
    inTransit: arrival.inTransit,
    awayFromArrival: arrival.awayFromArrival,
    homeRoam: arrival.homeRoam,
    full3DEligible,
  });

  // Once the 3D World is ready, the City Atlas HUD is the single source of
  // arrival navigation. Keeping this legacy signpost strip underneath it caused
  // overlapping CTAs and two competing ways to select the same destinations.
  if (full3DEligible && lifecycle === 'ready') {
    return null;
  }

  if (hideSignposts) {
    return null;
  }

  const latestProject = recentProjects[0] ?? null;
  const destinations = NOCTURNE_PLACES.filter((p) => p.id !== 'central-nexus')
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code));

  const travelToDistrict = (districtId: (typeof destinations)[number]['id'], route: string) => {
    publishArrivalHomeRoam(false);
    travelToPhysicalDestination({
      districtId,
      route,
      mode: 'room',
    });
  };

  const openDiscoverWork = () => {
    beginInAppNavigation('/discover');
    navigate('/discover');
  };

  const openWorkstations = () => {
    window.dispatchEvent(new CustomEvent('draftwork:open-locations'));
  };

  const groundGradient =
    theme === 'dark'
      ? 'linear-gradient(180deg, rgba(19,23,38,0) 0%, rgba(19,23,38,0.8) 55%, rgba(19,23,38,0.95) 100%)'
      : 'linear-gradient(180deg, rgba(242,232,212,0) 0%, rgba(242,232,212,0.84) 55%, rgba(242,232,212,0.96) 100%)';

  const eyebrowLabel = !full3DEligible
    ? 'Central Nexus · Map'
    : lifecycle === 'loading'
      ? 'Central Nexus · Preparing 3D view'
      : lifecycle === 'error'
        ? 'Central Nexus · 2D map active'
        : lifecycle === 'fallback'
          ? 'Central Nexus · 2D map'
          : 'Central Nexus · Arrival Courtyard';

  const headingLabel = full3DEligible && !showDesktopFallbackControls
    ? 'Select a district or walk the city.'
    : 'Explore a district.';

  const resumeRoute = latestProject
    ? `/projects/${encodeURIComponent(latestProject.slug)}`
    : lastWorkRoute && lastWorkRoute !== '/'
      ? lastWorkRoute
      : null;
  const resumeLabel = latestProject
    ? `Resume: ${latestProject.name}`
    : 'Resume work';

  return (
    <div
      data-testid={full3DEligible && !showDesktopFallbackControls ? undefined : 'mobile-world-home'}
      data-world-lifecycle={lifecycle}
      className="relative h-full w-full pointer-events-none flex flex-col justify-end"
    >
      {/* Ground-level horizon gradient anchoring the open world signage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[200px]"
        style={{ background: groundGradient }}
      />

      {/* Integrated unboxed architectural signpost strip along the bottom edge */}
      <section
        aria-label="Central Nexus district signposts"
        className="relative z-10 pointer-events-auto w-full px-4 sm:px-8 pb-4 sm:pb-5 pt-10 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
          <div className="flex items-end gap-4 min-w-0">
            <div className="hidden md:block shrink-0 -mb-1">
              <LazyIllustratedArtifactViewport
                spec={WORLD_WAYSTONE_ARTIFACT}
                size={72}
                label="Interactive 3D Draftwork Waystone"
                deferWebGL={full3DEligible && lifecycle === 'loading'}
              />
            </div>
            <div className="min-w-0">
              <p
                data-testid="world-arrival-status"
                className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent flex items-center gap-1.5"
              >
                <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{eyebrowLabel}</span>
              </p>
              <h1 className="mt-0.5 font-display text-lg sm:text-2xl font-bold tracking-[-0.025em] text-ink leading-tight">
                {headingLabel}
              </h1>
              {worldError && showDesktopFallbackControls ? (
                <p
                  role="status"
                  data-testid="world-error-message"
                  className="mt-1 text-xs text-ink-secondary max-w-[46ch]"
                >
                  {worldError}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs font-bold shrink-0">
            {resumeRoute ? (
              <Link
                to={resumeRoute}
                data-testid="landing-resume-link"
                onClick={() => beginInAppNavigation(resumeRoute)}
                className="hidden sm:inline-flex min-h-[36px] pb-0.5 border-b border-[var(--sketch-outline)]/35 hover:border-accent text-ink hover:text-accent items-center gap-1 transition-colors"
              >
                <span className="truncate max-w-[168px]">{resumeLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
            ) : null}

            <button
              type="button"
              data-testid="landing-workstations-button"
              onClick={openWorkstations}
              className="hidden sm:inline-flex min-h-[36px] pb-0.5 border-b border-[var(--sketch-outline)]/35 hover:border-accent text-ink hover:text-accent items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Workstations</span>
            </button>

            {showDesktopFallbackControls ? (
              <>
                <button
                  type="button"
                  data-testid="world-retry-3d-button"
                  onClick={retryWorld3D}
                  className="min-h-[36px] px-2.5 border border-[var(--sketch-outline)]/35 bg-canvas/90 hover:bg-accent-soft text-ink text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Retry 3D</span>
                </button>
                <button
                  type="button"
                  data-testid="mobile-open-work-button"
                  onClick={openDiscoverWork}
                  className="min-h-[36px] px-3 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <span>Open Work</span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              </>
            ) : full3DEligible ? (
              <button
                type="button"
                data-testid="walk-the-streets-button"
                onClick={() => {
                  publishArrivalHomeRoam(true);
                  if (!isWalkingCameraMode(renderSettings.cameraMode)) {
                    updateRenderSettings({ cameraMode: 'third-person' });
                  }
                  window.dispatchEvent(
                    new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }),
                  );
                  travelToPhysicalDestination({
                    districtId: 'central-nexus',
                    route: '/',
                    mode: 'plaza',
                    syncRoute: false,
                  });
                }}
                className="min-h-[36px] pb-0.5 border-b-2 border-accent text-accent hover:text-ink hover:border-ink cursor-pointer transition-colors whitespace-nowrap"
              >
                Walk streets
              </button>
            ) : (
              <button
                type="button"
                data-testid="mobile-open-work-button"
                onClick={openDiscoverWork}
                className="min-h-[40px] px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
              >
                <span>Open Work</span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Clean single-row open destination signposts (sorted numerically 02→09) */}
        <nav
          aria-label="World districts"
          data-testid="landing-districts-nav"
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
                className="group shrink-0 min-h-[36px] inline-flex items-center gap-1.5 text-[12.5px] font-bold text-ink hover:text-accent cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span
                  className="font-mono text-[10px] font-bold"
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
export default memo(LandingPage);
