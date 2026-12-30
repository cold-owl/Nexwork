/**
 * NOCTURNE — Portal-Aware Cinematic Camera Choreography, Spline Interpolation,
 * Collision Guards & District Interior Interface Anchor Registry.
 *
 * Pure deterministic TypeScript module (zero Three.js / DOM imports) so camera
 * choreography, portal clearances, spline continuity, and interior interface
 * definitions can be verified deterministically in Node unit tests.
 */

import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  type MasterplanDistrictId,
} from './nocturneMasterplan';
import { getMegabuildingSpec } from './nocturneBuildingSpecs';

export type ChoreographyState =
  | 'explore'
  | 'approach'
  | 'enter'
  | 'reveal'
  | 'engage'
  | 'focus'
  | 'return'
  | 'exit';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PortalSpec {
  /** District-local center of doorway threshold (Y = floor level) */
  localCenter: Vec3;
  /** Unit normal vector pointing OUTWARD from the building facade */
  outwardNormal: { x: number; z: number };
  /** Clear walkable portal opening width in metres */
  widthM: number;
  /** Clear walkable portal opening height in metres */
  heightM: number;
  /** Structural depth of the entrance arch/portal tunnel in metres */
  depthM: number;
}

export type ArchitecturalInterfaceKind =
  | 'wall-display'
  | 'curved-wall'
  | 'interactive-table'
  | 'embedded-terminal'
  | 'timeline-wall'
  | 'exhibition-surface'
  | 'workflow-territory'
  | 'gallery-console'
  | 'vault-station'
  | 'learning-wing';

export interface InteriorAnchorSpec {
  id: string;
  label: string;
  subtitle: string;
  kind: ArchitecturalInterfaceKind;
  /** District-local anchor point on the architectural wall/floor/desk */
  localPos: Vec3;
  /** Ideal camera position inside the interior when engaging this anchor */
  localCamPos: Vec3;
  /** Camera look-at point when engaging this anchor */
  localLookAt: Vec3;
  /** Physical display width/height in metres (for matching 3D mount frame) */
  surfaceSizeM: { w: number; h: number };
  /** Optional route to expand into a full focused workspace */
  focusRoute?: string;
}

export interface DistrictArchitectureSpec {
  districtId: MasterplanDistrictId;
  architecturalConcept: string;
  interiorTheme: string;
  portal: PortalSpec;
  /** Local points forming the continuous approach → portal → atrium reveal path */
  exteriorApproachLocal: Vec3[];
  portalPassLocal: Vec3[];
  atriumRevealLocal: Vec3[];
  /** Look-at targets paired with the spline phases */
  exteriorLookLocal: Vec3;
  portalLookLocal: Vec3;
  atriumLookLocal: Vec3;
  /** Interior ceiling / crown height inside the hollow atrium void */
  atriumClearHeightM: number;
  /** Simple circular clearance radius around interior centerline to prevent clipping walls */
  interiorSafeRadiusM: number;
  /** District-specific interactive functional surfaces */
  anchors: InteriorAnchorSpec[];
}

export interface WorldChoreographyPath {
  districtId: MasterplanDistrictId;
  kind: 'enter' | 'exit';
  positions: Vec3[];
  lookTargets: Vec3[];
  durationSec: number;
  targetStateAfter: ChoreographyState;
}

function makePortalEntrance(
  cx: number,
  cz: number,
  nx: number,
  nz: number,
  widthM: number,
  heightM: number,
  depthM = 12,
): PortalSpec {
  const len = Math.hypot(nx, nz) || 1;
  return {
    localCenter: { x: cx, y: 0, z: cz },
    outwardNormal: { x: nx / len, z: nz / len },
    widthM,
    heightM,
    depthM,
  };
}

/** Build the camera portal from the same facade, width and height used by physics/rendering. */
function makeBuildingPortalEntrance(districtId: MasterplanDistrictId): PortalSpec {
  const building = getMegabuildingSpec(districtId);
  switch (building.entranceSide) {
    case 'north':
      return makePortalEntrance(0, -building.depthM * 0.5, 0, -1, building.doorWidthM, building.doorHeightM, 9.5);
    case 'south':
      return makePortalEntrance(0, building.depthM * 0.5, 0, 1, building.doorWidthM, building.doorHeightM, 9.5);
    case 'west':
      return makePortalEntrance(-building.widthM * 0.5, 0, -1, 0, building.doorWidthM, building.doorHeightM, 9.5);
    case 'east':
      return makePortalEntrance(building.widthM * 0.5, 0, 1, 0, building.doorWidthM, building.doorHeightM, 9.5);
  }
}

/**
 * Helper computing coherent approach → doorway pass-through → atrium reveal points
 * directly from the building's true entrance portal coordinate and outward normal.
 */
function buildCoherentWaypoints(portal: PortalSpec, atriumCenter: Vec3, approachEyeY: number, interiorEyeY: number) {
  const { localCenter: p, outwardNormal: n } = portal;
  const sideX = -n.z;
  const sideZ = n.x;
  // The camera must pass through the real 4.6 m doorway, not above its lintel.
  const portalEyeY = Math.max(1.7, Math.min(3.2, portal.heightM - 1.2));
  return {
    exteriorApproachLocal: [
      { x: p.x + n.x * 118 + sideX * 26, y: approachEyeY, z: p.z + n.z * 118 + sideZ * 26 },
      { x: p.x + n.x * 62 + sideX * 10, y: Math.max(12, approachEyeY * 0.56), z: p.z + n.z * 62 + sideZ * 10 },
      { x: p.x + n.x * 24, y: Math.min(portal.heightM - 0.3, portalEyeY + 1.0), z: p.z + n.z * 24 },
    ],
    portalPassLocal: [
      { x: p.x + n.x * (portal.depthM * 0.9), y: portalEyeY, z: p.z + n.z * (portal.depthM * 0.9) },
      { x: p.x - n.x * (portal.depthM * 0.8), y: portalEyeY, z: p.z - n.z * (portal.depthM * 0.8) },
    ],
    atriumRevealLocal: [
      { x: (p.x + atriumCenter.x) * 0.5, y: interiorEyeY, z: (p.z + atriumCenter.z) * 0.5 },
      { x: atriumCenter.x + n.x * 18, y: interiorEyeY * 1.15, z: atriumCenter.z + n.z * 18 },
    ],
  };
}

export const DISTRICT_ARCHITECTURE_SPECS: Record<MasterplanDistrictId, DistrictArchitectureSpec> = {
  'central-nexus': (() => {
    const portal = makeBuildingPortalEntrance('central-nexus');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: -26 }, 44, 11);
    return {
      districtId: 'central-nexus',
      architecturalConcept: 'Monumental limestone rotunda gateway with split structural crown rings, radial wing fins, and soaring north arrival portal.',
      interiorTheme: 'Arrival atrium with warm limestone vaults, live activity wall, identity gallery & radial navigation ring.',
      portal,
      exteriorApproachLocal: [
        { x: 24, y: 52, z: -188 },
        { x: 10, y: 28, z: -132 },
        { x: 0, y: 12, z: -102 },
      ],
      portalPassLocal: [
        { x: 0, y: 9.5, z: -86 },
        { x: 0, y: 9.5, z: -66 },
      ],
      atriumRevealLocal: wp.atriumRevealLocal,
      exteriorLookLocal: { x: 0, y: 26, z: -72 },
      portalLookLocal: { x: 0, y: 12, z: -56 },
      atriumLookLocal: { x: 0, y: 14, z: 0 },
      atriumClearHeightM: 58,
      interiorSafeRadiusM: 54,
      anchors: [
        {
          id: 'nexus-identity',
          label: 'Identity Gallery',
          subtitle: 'Signed-in profile, active role & current session state',
          kind: 'wall-display',
          localPos: { x: -24, y: 7.5, z: -68 },
          localCamPos: { x: -12, y: 7, z: -52 },
          localLookAt: { x: -24, y: 7.5, z: -68 },
          surfaceSizeM: { w: 12, h: 6.5 },
          focusRoute: '/dashboard',
        },
        {
          id: 'nexus-activity',
          label: 'World Activity & Notifications',
          subtitle: 'Live project updates, workspace counts & recent destinations',
          kind: 'curved-wall',
          localPos: { x: 0, y: 8.5, z: -64 },
          localCamPos: { x: 0, y: 7.5, z: -44 },
          localLookAt: { x: 0, y: 8.5, z: -64 },
          surfaceSizeM: { w: 16, h: 7 },
          focusRoute: '/dashboard',
        },
        {
          id: 'nexus-navigator',
          label: 'Spatial Navigation Ring',
          subtitle: 'Direct portal dispatch to all 9 monumental districts',
          kind: 'interactive-table',
          localPos: { x: 24, y: 7.5, z: -68 },
          localCamPos: { x: 12, y: 7, z: -52 },
          localLookAt: { x: 24, y: 7.5, z: -68 },
          surfaceSizeM: { w: 12, h: 6.5 },
          focusRoute: '/discover',
        },
      ],
    };
  })(),

  'project-district': (() => {
    const portal = makeBuildingPortalEntrance('project-district');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 52, 13);
    return {
      districtId: 'project-district',
      architecturalConcept: 'Asymmetric titanium cantilever campus with suspended skybridge pavilions, glass exhibition atrium, and 110 m tapered milestone tower.',
      interiorTheme: 'Suspended exhibition atrium with live project bays, milestone elevation screens & collaboration table.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 30, z: 0 },
      portalLookLocal: { x: -42, y: 12, z: 0 },
      atriumLookLocal: { x: 18, y: 16, z: -4 },
      atriumClearHeightM: 54,
      interiorSafeRadiusM: 64,
      anchors: [
        {
          id: 'proj-exhibition',
          label: 'Project Exhibition Wall',
          subtitle: 'Live directory of active projects with quick-open workspace links',
          kind: 'exhibition-surface',
          localPos: { x: -12, y: 9, z: -26 },
          localCamPos: { x: -12, y: 8.5, z: -2 },
          localLookAt: { x: -12, y: 9, z: -26 },
          surfaceSizeM: { w: 20, h: 8 },
          focusRoute: '/discover',
        },
        {
          id: 'proj-milestones',
          label: 'Milestone Tower Telemetry',
          subtitle: 'Open tasks, maturity levels & contributor distribution',
          kind: 'timeline-wall',
          localPos: { x: 26, y: 12, z: 0 },
          localCamPos: { x: 2, y: 10, z: 0 },
          localLookAt: { x: 26, y: 12, z: 0 },
          surfaceSizeM: { w: 14, h: 9 },
          focusRoute: '/discover',
        },
        {
          id: 'proj-collab',
          label: 'Collaboration Bridge Console',
          subtitle: 'Jump directly into active project sanctuary & editing controls',
          kind: 'interactive-table',
          localPos: { x: -12, y: 8, z: 24 },
          localCamPos: { x: -12, y: 8.5, z: 2 },
          localLookAt: { x: -12, y: 8, z: 24 },
          surfaceSizeM: { w: 16, h: 7 },
          focusRoute: '/discover',
        },
      ],
    };
  })(),

  'task-court': (() => {
    const portal = makeBuildingPortalEntrance('task-court');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 42, 12);
    return {
      districtId: 'task-court',
      architecturalConcept: 'Hybrid symmetrical/asymmetrical workflow citadel with four stepped architectural territories converging around a hexagonal vault void.',
      interiorTheme: 'Four distinct workflow territories (Backlog, In Progress, In Review, Completed) around a dependency conduit hub.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 20, z: 0 },
      portalLookLocal: { x: 0, y: 10, z: -20 },
      atriumLookLocal: { x: 0, y: 12, z: 6 },
      atriumClearHeightM: 42,
      interiorSafeRadiusM: 52,
      anchors: [
        {
          id: 'task-backlog',
          label: 'Backlog & In Progress Territories',
          subtitle: 'Active queue across connected projects with direct launch',
          kind: 'workflow-territory',
          localPos: { x: -24, y: 8, z: -8 },
          localCamPos: { x: -4, y: 8.5, z: 4 },
          localLookAt: { x: -24, y: 8, z: -8 },
          surfaceSizeM: { w: 16, h: 7 },
          focusRoute: '/dashboard',
        },
        {
          id: 'task-review',
          label: 'In Review & Completed Conduit',
          subtitle: 'Dependency flow status and completion workspace',
          kind: 'workflow-territory',
          localPos: { x: 24, y: 8, z: -8 },
          localCamPos: { x: 4, y: 8.5, z: 4 },
          localLookAt: { x: 24, y: 8, z: -8 },
          surfaceSizeM: { w: 16, h: 7 },
          focusRoute: '/dashboard',
        },
        {
          id: 'task-console',
          label: 'Assignment & Focus Console',
          subtitle: 'Open the interactive Spatial Task Court or Dashboard board',
          kind: 'embedded-terminal',
          localPos: { x: 0, y: 7.5, z: 22 },
          localCamPos: { x: 0, y: 8.5, z: 2 },
          localLookAt: { x: 0, y: 7.5, z: 22 },
          surfaceSizeM: { w: 14, h: 6.5 },
          focusRoute: '/dashboard',
        },
      ],
    };
  })(),

  archive: (() => {
    const portal = makeBuildingPortalEntrance('archive');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 44, 14);
    return {
      districtId: 'archive',
      architecturalConcept: 'Monumental stepped limestone library ziggurat with curved stone reading fins, bronze mezzanine rings, and glowing clerestory skylight crown.',
      interiorTheme: 'Multi-level reading galleries, warm walnut stack walls, searchable repository index & research stations.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 26, z: 0 },
      portalLookLocal: { x: 28, y: 12, z: 0 },
      atriumLookLocal: { x: -16, y: 18, z: 0 },
      atriumClearHeightM: 52,
      interiorSafeRadiusM: 48,
      anchors: [
        {
          id: 'arch-galleries',
          label: 'Knowledge & Repository Galleries',
          subtitle: 'Browse documented repositories, categories & active specs',
          kind: 'gallery-console',
          localPos: { x: -20, y: 10, z: 0 },
          localCamPos: { x: 4, y: 9.5, z: 0 },
          localLookAt: { x: -20, y: 10, z: 0 },
          surfaceSizeM: { w: 18, h: 8.5 },
          focusRoute: '/repositories',
        },
        {
          id: 'arch-reading',
          label: 'Reading Chamber & Search',
          subtitle: 'Filter project knowledge and jump straight to source documents',
          kind: 'curved-wall',
          localPos: { x: 0, y: 9, z: -22 },
          localCamPos: { x: 0, y: 9, z: 2 },
          localLookAt: { x: 0, y: 9, z: -22 },
          surfaceSizeM: { w: 16, h: 7.5 },
          focusRoute: '/repositories',
        },
        {
          id: 'arch-research',
          label: 'Research Desk Terminal',
          subtitle: 'Quick launch into Academy Knowledge Library & Repositories',
          kind: 'embedded-terminal',
          localPos: { x: 0, y: 8, z: 22 },
          localCamPos: { x: 0, y: 8.5, z: 0 },
          localLookAt: { x: 0, y: 8, z: 22 },
          surfaceSizeM: { w: 14, h: 6.5 },
          focusRoute: '/academy/library',
        },
      ],
    };
  })(),

  observatory: (() => {
    const portal = makeBuildingPortalEntrance('observatory');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 56, 16);
    return {
      districtId: 'observatory',
      architecturalConcept: '130 m tapered twisted titanium spire threaded through twin tilted gimbal rings, split glass dome cap, and cantilevered panoramic decks.',
      interiorTheme: 'Helical vertical gallery beneath the split dome with panoramic timeline walls & roadmap telemetry.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 46, z: 0 },
      portalLookLocal: { x: 0, y: 12, z: 22 },
      atriumLookLocal: { x: 0, y: 26, z: -8 },
      atriumClearHeightM: 64,
      interiorSafeRadiusM: 42,
      anchors: [
        {
          id: 'obs-timeline',
          label: 'Monumental Timeline Wall',
          subtitle: 'Project maturity progression and active milestone trajectory',
          kind: 'timeline-wall',
          localPos: { x: 0, y: 12, z: -22 },
          localCamPos: { x: 0, y: 11, z: 4 },
          localLookAt: { x: 0, y: 12, z: -22 },
          surfaceSizeM: { w: 20, h: 9 },
          focusRoute: '/dashboard',
        },
        {
          id: 'obs-roadmap',
          label: 'Roadmap & Planning Deck',
          subtitle: 'Live project counts, open task load & next priorities',
          kind: 'curved-wall',
          localPos: { x: -20, y: 10, z: 0 },
          localCamPos: { x: 4, y: 10, z: 0 },
          localLookAt: { x: -20, y: 10, z: 0 },
          surfaceSizeM: { w: 14, h: 7.5 },
          focusRoute: '/dashboard',
        },
      ],
    };
  })(),

  commons: (() => {
    const portal = makeBuildingPortalEntrance('commons');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 40, 11);
    return {
      districtId: 'commons',
      architecturalConcept: 'Sweeping organic wave-roof civic megastructure in warm travertine and timber wrapping glazed terraced pavilions and a gathering basin.',
      interiorTheme: 'Open civic forum with curved community activity wall, contributor presence table & discussion stations.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 20, z: 0 },
      portalLookLocal: { x: 30, y: 10, z: 0 },
      atriumLookLocal: { x: -12, y: 12, z: 0 },
      atriumClearHeightM: 34,
      interiorSafeRadiusM: 52,
      anchors: [
        {
          id: 'commons-feed',
          label: 'Community Activity Wall',
          subtitle: 'Latest discussions, builder updates & shared announcements',
          kind: 'curved-wall',
          localPos: { x: -22, y: 8.5, z: 0 },
          localCamPos: { x: 4, y: 8.5, z: 0 },
          localLookAt: { x: -22, y: 8.5, z: 0 },
          surfaceSizeM: { w: 20, h: 7.5 },
          focusRoute: '/community',
        },
        {
          id: 'commons-presence',
          label: 'Builder Presence Table',
          subtitle: 'Active authors and collaborators derived from live posts',
          kind: 'interactive-table',
          localPos: { x: 0, y: 7, z: -20 },
          localCamPos: { x: 0, y: 8, z: 2 },
          localLookAt: { x: 0, y: 7, z: -20 },
          surfaceSizeM: { w: 14, h: 6.5 },
          focusRoute: '/community',
        },
      ],
    };
  })(),

  frontier: (() => {
    const portal = makeBuildingPortalEntrance('frontier');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 52, 14);
    return {
      districtId: 'frontier',
      architecturalConcept: 'Monumental ribbed parabolic arena citadel framed by diagonal cantilever buttress fins, glowing crest arches, and a sculpted 100 m Nysor tower.',
      interiorTheme: 'Competition amphitheater with elevated spectator ring, Gaming XP board & Nysor progression console.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 30, z: 0 },
      portalLookLocal: { x: -38, y: 12, z: 0 },
      atriumLookLocal: { x: 14, y: 18, z: 0 },
      atriumClearHeightM: 50,
      interiorSafeRadiusM: 58,
      anchors: [
        {
          id: 'frontier-arena',
          label: 'Gaming & Leaderboard Display',
          subtitle: 'Live Gaming XP, achievements & arena status (kept separate from DP)',
          kind: 'exhibition-surface',
          localPos: { x: 24, y: 11, z: 0 },
          localCamPos: { x: -2, y: 10, z: 0 },
          localLookAt: { x: 24, y: 11, z: 0 },
          surfaceSizeM: { w: 20, h: 8.5 },
          focusRoute: '/gaming',
        },
        {
          id: 'frontier-nysor',
          label: 'Nysor Progression Tower Link',
          subtitle: 'Dedicated Nysor XP & milestone lobby access',
          kind: 'wall-display',
          localPos: { x: 0, y: 10, z: -24 },
          localCamPos: { x: 0, y: 9.5, z: 2 },
          localLookAt: { x: 0, y: 10, z: -24 },
          surfaceSizeM: { w: 16, h: 7 },
          focusRoute: '/nysor',
        },
      ],
    };
  })(),

  exchange: (() => {
    const portal = makeBuildingPortalEntrance('exchange');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 0 }, 40, 11);
    return {
      districtId: 'exchange',
      architecturalConcept: 'Faceted octagonal financial vault wrapped in a bronze-and-titanium diagrid exoskeleton, flanking split chambers separating DP Wallet from Commerce.',
      interiorTheme: 'Strictly separated dual-vault atrium: warm bronze DP Wallet wing vs cool titanium Commerce Pavilion.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 24, z: 0 },
      portalLookLocal: { x: -26, y: 10, z: 0 },
      atriumLookLocal: { x: 10, y: 12, z: 0 },
      atriumClearHeightM: 42,
      interiorSafeRadiusM: 42,
      anchors: [
        {
          id: 'exchange-dp',
          label: 'DP Wallet Chamber (Non-Cash)',
          subtitle: 'Draftwork Points ledger & issuance boundaries — never mixed with cash',
          kind: 'vault-station',
          localPos: { x: 0, y: 8.5, z: -20 },
          localCamPos: { x: 0, y: 8, z: 2 },
          localLookAt: { x: 0, y: 8.5, z: -20 },
          surfaceSizeM: { w: 15, h: 7 },
          focusRoute: '/wallet',
        },
        {
          id: 'exchange-commerce',
          label: 'Commerce Pavilion (ISO Currency)',
          subtitle: 'Separate real-currency Commerce environment & transaction view',
          kind: 'vault-station',
          localPos: { x: 0, y: 8.5, z: 20 },
          localCamPos: { x: 0, y: 8, z: -2 },
          localLookAt: { x: 0, y: 8.5, z: 20 },
          surfaceSizeM: { w: 15, h: 7 },
          focusRoute: '/wallet',
        },
      ],
    };
  })(),

  'the-academy': (() => {
    const portal = makeBuildingPortalEntrance('the-academy');
    const wp = buildCoherentWaypoints(portal, { x: 0, y: 0, z: 8 }, 54, 14);
    return {
      districtId: 'the-academy',
      architecturalConcept: 'Monumental educational megastructure uniting a double-ring oculus atrium, sweeping arched 120 m Library & Mentor spire, curved Lecture Theatre shell, and elevated Lab bridges.',
      interiorTheme: 'Multi-wing learning atrium linking Language Atrium, Architecture Hall, Coding Labs, Lecture Theatre, Library, Forum & AI Mentor.',
      portal,
      ...wp,
      exteriorLookLocal: { x: 0, y: 36, z: 0 },
      portalLookLocal: { x: 0, y: 12, z: 32 },
      atriumLookLocal: { x: 0, y: 18, z: -10 },
      atriumClearHeightM: 60,
      interiorSafeRadiusM: 62,
      anchors: [
        {
          id: 'academy-tracks',
          label: 'Language & Architecture Wings',
          subtitle: '14+ language tracks, 14 Python lessons & 22 system design blueprints',
          kind: 'learning-wing',
          localPos: { x: -28, y: 10, z: 0 },
          localCamPos: { x: -4, y: 9.5, z: 4 },
          localLookAt: { x: -28, y: 10, z: 0 },
          surfaceSizeM: { w: 18, h: 8 },
          focusRoute: '/academy/languages',
        },
        {
          id: 'academy-labs',
          label: 'Coding Laboratories & Assessments',
          subtitle: 'Interactive sandboxed JS/HTML labs, challenges & discussion forum',
          kind: 'learning-wing',
          localPos: { x: 28, y: 10, z: 0 },
          localCamPos: { x: 4, y: 9.5, z: 4 },
          localLookAt: { x: 28, y: 10, z: 0 },
          surfaceSizeM: { w: 18, h: 8 },
          focusRoute: '/academy/labs',
        },
        {
          id: 'academy-mentor',
          label: 'AI Mentor Spire Chamber',
          subtitle: 'Personal Socratic learning mentor, lecture hall & knowledge library',
          kind: 'gallery-console',
          localPos: { x: 0, y: 12, z: -28 },
          localCamPos: { x: 0, y: 10.5, z: -2 },
          localLookAt: { x: 0, y: 12, z: -28 },
          surfaceSizeM: { w: 18, h: 8.5 },
          focusRoute: '/academy/mentor',
        },
      ],
    };
  })(),
};

/** Build world-space spline waypoints for entering or exiting any district through its true portal */
export function buildDistrictChoreographyPath(
  districtId: MasterplanDistrictId,
  kind: 'enter' | 'exit',
  startPos?: Vec3,
): WorldChoreographyPath {
  const district = getMasterplanDistrictById(districtId);
  const spec = DISTRICT_ARCHITECTURE_SPECS[districtId];
  const center = getMasterplanCenterWorld(district);
  const toWorld = (v: Vec3): Vec3 => ({ x: center.x + v.x, y: v.y, z: center.z + v.z });

  if (kind === 'enter') {
    const positions = [
      ...spec.exteriorApproachLocal.map(toWorld),
      ...spec.portalPassLocal.map(toWorld),
      ...spec.atriumRevealLocal.map(toWorld),
    ];
    if (startPos) {
      const distToStart = Math.hypot(
        startPos.x - positions[0].x,
        startPos.z - positions[0].z,
      );
      if (distToStart > 12) {
        positions.unshift(startPos);
      }
    }
    const lookTargets = [
      toWorld(spec.exteriorLookLocal),
      toWorld(spec.portalLookLocal),
      toWorld(spec.atriumLookLocal),
    ];
    return {
      districtId,
      kind: 'enter',
      positions,
      lookTargets,
      durationSec: 4.2,
      targetStateAfter: 'reveal',
    };
  }

  // Exit reverses cleanly back out through the exact doorway portal to exterior overlook
  const positions = [
    ...spec.atriumRevealLocal.slice().reverse().map(toWorld),
    ...spec.portalPassLocal.slice().reverse().map(toWorld),
    ...spec.exteriorApproachLocal.slice().reverse().map(toWorld),
  ];
  if (startPos) {
    positions.unshift(startPos);
  }
  const lookTargets = [
    toWorld(spec.portalLookLocal),
    toWorld(spec.exteriorLookLocal),
    toWorld({ x: 0, y: 24, z: 0 }),
  ];
  return {
    districtId,
    kind: 'exit',
    positions,
    lookTargets,
    durationSec: 3.2,
    targetStateAfter: 'explore',
  };
}

/** Smooth cubic ease-in-out shaping natural architectural camera deceleration */
export function easeArchitectural(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Pure Catmull-Rom point evaluation across a polyline (no Three.js required) */
export function sampleSplinePolyline(points: ReadonlyArray<Vec3>, t: number): Vec3 {
  if (points.length === 0) return { x: 0, y: 0, z: 0 };
  if (points.length === 1) return { ...points[0] };
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (points.length - 1);
  const seg = Math.min(points.length - 2, Math.floor(scaled));
  const u = scaled - seg;

  const p0 = points[Math.max(0, seg - 1)];
  const p1 = points[seg];
  const p2 = points[seg + 1];
  const p3 = points[Math.min(points.length - 1, seg + 2)];

  const u2 = u * u;
  const u3 = u2 * u;

  const catmull = (a: number, b: number, c: number, d: number) =>
    0.5 *
    (2 * b +
      (-a + c) * u +
      (2 * a - 5 * b + 4 * c - d) * u2 +
      (-a + 3 * b - 3 * c + d) * u3);

  return {
    x: catmull(p0.x, p1.x, p2.x, p3.x),
    y: catmull(p0.y, p1.y, p2.y, p3.y),
    z: catmull(p0.z, p1.z, p2.z, p3.z),
  };
}

/** Return the choreography phase corresponding to normalized spline progress */
export function getChoreographyPhase(kind: 'enter' | 'exit', progress: number): ChoreographyState {
  if (kind === 'exit') {
    return progress >= 1 ? 'explore' : 'exit';
  }
  if (progress < 0.42) return 'approach';
  if (progress < 0.72) return 'enter';
  return 'reveal';
}

/** Validate whether a camera position sits inside a district's walkable portal/atrium envelope */
export function clampInsideInterior(
  districtId: MasterplanDistrictId,
  worldPos: Vec3,
): Vec3 {
  const district = getMasterplanDistrictById(districtId);
  const spec = DISTRICT_ARCHITECTURE_SPECS[districtId];
  const center = getMasterplanCenterWorld(district);
  const dx = worldPos.x - center.x;
  const dz = worldPos.z - center.z;
  const r = Math.hypot(dx, dz);
  const maxR = Math.max(8, spec.interiorSafeRadiusM - 4);
  const clampedScale = r > maxR ? maxR / r : 1;
  return {
    x: center.x + dx * clampedScale,
    y: Math.max(3.2, Math.min(spec.atriumClearHeightM - 4, worldPos.y)),
    z: center.z + dz * clampedScale,
  };
}

export function getAllArchitectureSpecs(): DistrictArchitectureSpec[] {
  return MASTERPLAN_DISTRICTS.map((d) => DISTRICT_ARCHITECTURE_SPECS[d.id]);
}
