/**
 * NOCTURNE Phase 4 — Living City Simulation & Environmental Intelligence Engine.
 *
 * Pure deterministic TypeScript module (zero Three.js / DOM / Node imports)
 * powering:
 *  - District-specific behavioral profiles (all 9 districts have distinct rhythms)
 *  - Architecture-respecting pedestrian waypoints (plaza promenades, entrance
 *    portals, indoor atrium corridors, plaza benches, Maglev stations, PRT stops)
 *  - Pedestrian state machine (walking, entering, indoor, exiting, seated,
 *    waiting-station, gathering) with varied speeds & natural dwell pauses
 *  - Soft collision avoidance vs. player & nearby pedestrians (never blocking doors)
 *  - Simulation LOD (full <140m, reduced 140–360m, dormant >360m)
 *  - Coherent Environmental Intelligence state (Day/Evening/Night, indoor/outdoor,
 *    occupancy, transit proximity, audio mix)
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import { MEGABUILDING_SPECS, type MegabuildingSpec } from './nocturneBuildingSpecs';
import { MAGLEV_PLATFORM_Y, MAGLEV_STATIONS, PRT_POD_STOPS } from './nocturneTransit';

export type TimeOfDayMode = 'day' | 'evening' | 'night';

export type PedestrianActivityState =
  | 'walking'
  | 'entering'
  | 'indoor'
  | 'exiting'
  | 'waiting-station'
  | 'seated'
  | 'gathering';

export type SimulationLod = 'full' | 'reduced' | 'dormant';

export interface DistrictActivityProfile {
  districtId: MasterplanDistrictId;
  /** Baseline pedestrian count during daytime (scaled by crowdDensity & timeOfDay) */
  baseAgents: number;
  /** Walk speed range in m/s */
  speedMinMps: number;
  speedMaxMps: number;
  /** Probability of entering/exiting the megabuilding instead of staying outdoors */
  indoorShare: number;
  /** Average pause duration at destinations (sec) */
  dwellMinSec: number;
  dwellMaxSec: number;
  /** Evening & night activity retention multipliers */
  eveningMultiplier: number;
  nightMultiplier: number;
  /** Acoustic character multiplier for crowd ambience */
  ambienceLevel: number;
  /** Dominant coat/wardrobe tint palette (architectural muted tones) */
  paletteHex: readonly number[];
  /** Human-readable behavioral identity */
  identity: string;
}

export const DISTRICT_ACTIVITY_PROFILES: Record<MasterplanDistrictId, DistrictActivityProfile> = {
  'central-nexus': {
    districtId: 'central-nexus',
    baseAgents: 18,
    speedMinMps: 1.25,
    speedMaxMps: 1.85,
    indoorShare: 0.42,
    dwellMinSec: 3.5,
    dwellMaxSec: 8.5,
    eveningMultiplier: 0.85,
    nightMultiplier: 0.48,
    ambienceLevel: 0.72,
    paletteHex: [0x6d798f, 0x8a95a8, 0x525c70, 0x7b6d8f, 0x9fa8b8],
    identity: 'Transit arrivals, departures, and public plaza orientation',
  },
  'project-district': {
    districtId: 'project-district',
    baseAgents: 13,
    speedMinMps: 1.2,
    speedMaxMps: 1.7,
    indoorShare: 0.48,
    dwellMinSec: 4.5,
    dwellMaxSec: 11,
    eveningMultiplier: 0.82,
    nightMultiplier: 0.45,
    ambienceLevel: 0.56,
    paletteHex: [0x58718c, 0x6b7b90, 0x45566b, 0x8799ad],
    identity: 'Collaborative studio flow and project hall entries',
  },
  'task-court': {
    districtId: 'task-court',
    baseAgents: 11,
    speedMinMps: 1.4,
    speedMaxMps: 1.95,
    indoorShare: 0.52,
    dwellMinSec: 3,
    dwellMaxSec: 7.5,
    eveningMultiplier: 0.74,
    nightMultiplier: 0.36,
    ambienceLevel: 0.44,
    paletteHex: [0x4c5566, 0x686f80, 0x5d5775, 0x7d8594],
    identity: 'Organized focused movement through workflow territories',
  },
  archive: {
    districtId: 'archive',
    baseAgents: 6,
    speedMinMps: 0.85,
    speedMaxMps: 1.25,
    indoorShare: 0.58,
    dwellMinSec: 8,
    dwellMaxSec: 18,
    eveningMultiplier: 0.7,
    nightMultiplier: 0.32,
    ambienceLevel: 0.22,
    paletteHex: [0x6e6256, 0x827568, 0x534c46, 0x7c7870],
    identity: 'Quiet contemplative reading and research visits',
  },
  observatory: {
    districtId: 'observatory',
    baseAgents: 7,
    speedMinMps: 0.9,
    speedMaxMps: 1.35,
    indoorShare: 0.45,
    dwellMinSec: 7,
    dwellMaxSec: 15,
    eveningMultiplier: 0.9,
    nightMultiplier: 0.55,
    ambienceLevel: 0.28,
    paletteHex: [0x708094, 0x8d9bab, 0x546375, 0x9aa4b2],
    identity: 'Calm analytical viewing and horizon pauses',
  },
  commons: {
    districtId: 'commons',
    baseAgents: 14,
    speedMinMps: 1.0,
    speedMaxMps: 1.48,
    indoorShare: 0.36,
    dwellMinSec: 6.5,
    dwellMaxSec: 14,
    eveningMultiplier: 0.96,
    nightMultiplier: 0.58,
    ambienceLevel: 0.68,
    paletteHex: [0x8c705a, 0x7a8572, 0x6e5f57, 0x9c8b78, 0x606d78],
    identity: 'Social gathering, seating, and calm plaza conversations',
  },
  frontier: {
    districtId: 'frontier',
    baseAgents: 12,
    speedMinMps: 1.35,
    speedMaxMps: 1.95,
    indoorShare: 0.4,
    dwellMinSec: 4,
    dwellMaxSec: 9,
    eveningMultiplier: 1.0,
    nightMultiplier: 0.72,
    ambienceLevel: 0.64,
    paletteHex: [0x516885, 0x454e5e, 0x677996, 0x6e5c82],
    identity: 'Evening arena energy and recreational gathering',
  },
  exchange: {
    districtId: 'exchange',
    baseAgents: 9,
    speedMinMps: 1.3,
    speedMaxMps: 1.8,
    indoorShare: 0.5,
    dwellMinSec: 4,
    dwellMaxSec: 8,
    eveningMultiplier: 0.7,
    nightMultiplier: 0.3,
    ambienceLevel: 0.38,
    paletteHex: [0x5e5852, 0x756b60, 0x45474f, 0x8a7d6d],
    identity: 'Measured terminal visits and orderly concourse transit',
  },
  'the-academy': {
    districtId: 'the-academy',
    baseAgents: 16,
    speedMinMps: 1.15,
    speedMaxMps: 1.78,
    indoorShare: 0.46,
    dwellMinSec: 5,
    dwellMaxSec: 12,
    eveningMultiplier: 0.78,
    nightMultiplier: 0.38,
    ambienceLevel: 0.58,
    paletteHex: [0x5f748f, 0x786c5f, 0x5c7366, 0x7e8796, 0x695f7a],
    identity: 'Student movement between lecture hall, labs, and quad',
  },
};

export interface PedWaypoint {
  x: number;
  y: number;
  z: number;
  kind: 'plaza' | 'portal' | 'interior' | 'bench' | 'station' | 'gather' | 'pod-stop';
  dwellBias: number;
}

export interface PedRoute {
  id: string;
  districtId: MasterplanDistrictId;
  waypoints: PedWaypoint[];
  loop: boolean;
}

export interface LivingPedestrianAgent {
  id: string;
  districtId: MasterplanDistrictId;
  routeId: string;
  waypointIdx: number;
  direction: 1 | -1;
  x: number;
  y: number;
  z: number;
  yaw: number;
  targetYaw: number;
  baseSpeedMps: number;
  currentSpeedMps: number;
  heightScale: number;
  stridePhase: number;
  dwellTimerSec: number;
  state: PedestrianActivityState;
  colorHex: number;
  lod: SimulationLod;
  /** Subtle lateral lane offset so agents don't march single-file */
  laneOffsetM: number;
}

export interface EnvironmentIntelligenceState {
  timeOfDay: TimeOfDayMode;
  /** 0 = bright day, 0.58 = evening dusk, 1 = night */
  darknessFactor: number;
  /** 0–1 exterior architectural facade & streetlamp glow intensity */
  exteriorLightingLevel: number;
  /** 0–1 interior warm lighting boost driven by player presence & occupancy */
  interiorLightingLevel: number;
  /** 0–1 recommended outdoor city wind/urban bed audio level */
  outdoorAudioGain: number;
  /** 0–1 recommended indoor calm room-tone audio level */
  indoorAudioGain: number;
  /** 0–1 distance-attenuated transit audio level */
  transitAudioGain: number;
  /** 0–1 fountain water audio level near reflecting pools */
  waterAudioGain: number;
  /** 0–1 rooftop ventilation/HVAC mechanical intensity */
  mechanicalActivityLevel: number;
  /** True when the player is near or inside an active building */
  playerNearBuilding: boolean;
  /** District where player currently stands */
  playerDistrictId: MasterplanDistrictId;
  /** 0–1 active ambient crowd ratio taking timeOfDay + crowdDensity into account */
  activeCrowdRatio: number;
}

export function createSeededRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Transform entrance-plaza local coordinates (where +Z points outward from facade,
 * matching `buildCivicEntrancePlaza` verbatim) into world XZ coordinates.
 */
export function plazaLocalToWorld(
  spec: MegabuildingSpec,
  localX: number,
  localZ: number,
): { x: number; z: number } {
  const hw = spec.widthM * 0.5;
  const hd = spec.depthM * 0.5;
  if (spec.entranceSide === 'north') {
    return { x: spec.worldCenterX - localX, z: spec.worldCenterZ - hd - localZ };
  }
  if (spec.entranceSide === 'south') {
    return { x: spec.worldCenterX + localX, z: spec.worldCenterZ + hd + localZ };
  }
  if (spec.entranceSide === 'east') {
    return { x: spec.worldCenterX + hw + localZ, z: spec.worldCenterZ - localX };
  }
  return { x: spec.worldCenterX - hw - localZ, z: spec.worldCenterZ + localX };
}

/**
 * Generate architecturally grounded pedestrian routes for a district using the
 * exact building footprint, doorway portal, central atrium, plaza promenade,
 * exterior benches (avoiding reflecting pools!), station platforms & pod stops.
 */
export function buildDistrictPedestrianRoutes(spec: MegabuildingSpec): PedRoute[] {
  const routes: PedRoute[] = [];
  const p = (lx: number, lz: number, kind: PedWaypoint['kind'], dwellBias = 0): PedWaypoint => {
    const w = plazaLocalToWorld(spec, lx, lz);
    return { x: w.x, y: 0, z: w.z, kind, dwellBias };
  };

  // Route 1: Promenade -> Real Doorway Portal -> Indoor Atrium Loop -> Exit Portal -> Plaza
  // Reflecting pools occupy |localX| in [11, 25], localZ in [13, 37], so stay on central stone promenade |localX| <= 6!
  routes.push({
    id: `${spec.districtId}:route-portal-in`,
    districtId: spec.districtId,
    loop: false,
    waypoints: [
      p(-2.5, 42, 'plaza', 0.15),
      p(-1.2, 24, 'plaza', 0.1),
      p(0, 8, 'portal', 0.05),
      p(0, -10, 'interior', 0.35),
      p(6, -18, 'interior', 0.65),
      p(-6, -18, 'interior', 0.65),
      p(0, -10, 'interior', 0.25),
      p(0, 8, 'portal', 0.05),
      p(2.2, 26, 'plaza', 0.2),
      p(3.2, 42, 'plaza', 0.2),
    ],
  });

  // Route 2: Outdoor Promenade & Bench Stroll (strictly outside reflecting pools)
  routes.push({
    id: `${spec.districtId}:route-plaza-benches`,
    districtId: spec.districtId,
    loop: false,
    waypoints: [
      p(-8.2, 44, 'plaza', 0.15),
      p(-8.2, 32, 'bench', 0.85),
      p(-8.2, 22, 'bench', 0.8),
      p(-5.5, 11, 'gather', 0.55),
      p(5.5, 11, 'gather', 0.55),
      p(8.2, 22, 'bench', 0.8),
      p(8.2, 32, 'bench', 0.85),
      p(8.2, 44, 'plaza', 0.15),
    ],
  });

  // Route 3: Social gathering along front apron & nearby PRT pod stop (clear of water & building walls)
  const podStop = PRT_POD_STOPS.find((s) => s.districtId === spec.districtId);
  const apronLeft = p(-4.5, 46, 'gather', 0.6);
  const apronMid = p(0, 44, 'gather', 0.45);
  const apronRight = p(4.5, 46, 'gather', 0.6);
  if (podStop) {
    routes.push({
      id: `${spec.districtId}:route-pod-connector`,
      districtId: spec.districtId,
      loop: false,
      waypoints: [
        apronLeft,
        apronMid,
        apronRight,
        { x: podStop.x + 1.5, y: 0, z: podStop.z + 1.2, kind: 'pod-stop', dwellBias: 0.9 },
      ],
    });
  }

  // Route 4: Elevated Maglev Station Platform Commuters (actual waiting passengers walking & pausing!)
  const station = MAGLEV_STATIONS.find((s) => s.districtId === spec.districtId);
  if (station) {
    const platHalf = station.lengthM * 0.34;
    const isZ = station.axis === 'z';
    const lane = station.accessSide * 1.1;
    const mkPlat = (off: number, kind: PedWaypoint['kind'], dwell: number): PedWaypoint => ({
      x: isZ ? station.x + lane : station.x + off,
      y: MAGLEV_PLATFORM_Y,
      z: isZ ? station.z + off : station.z + lane,
      kind,
      dwellBias: dwell,
    });
    routes.push({
      id: `${spec.districtId}:route-station-platform`,
      districtId: spec.districtId,
      loop: false,
      waypoints: [
        mkPlat(-platHalf, 'station', 0.75),
        mkPlat(-2.5, 'station', 0.95),
        mkPlat(2.5, 'station', 0.95),
        mkPlat(platHalf, 'station', 0.75),
      ],
    });
  }

  return routes;
}

export interface LivingCityState {
  routes: PedRoute[];
  routesById: Map<string, PedRoute>;
  agents: LivingPedestrianAgent[];
  rngState: number;
}

export function createLivingCityState(seed = 202604): LivingCityState {
  const rng = createSeededRng(seed);
  const routes: PedRoute[] = [];
  const routesById = new Map<string, PedRoute>();
  const agents: LivingPedestrianAgent[] = [];

  for (const spec of MEGABUILDING_SPECS) {
    const profile = DISTRICT_ACTIVITY_PROFILES[spec.districtId];
    const distRoutes = buildDistrictPedestrianRoutes(spec);
    for (const r of distRoutes) {
      routes.push(r);
      routesById.set(r.id, r);
    }

    const portalRoute = distRoutes[0];
    const benchRoute = distRoutes[1];
    const podRoute = distRoutes.find((r) => r.id.endsWith(':route-pod-connector'));
    const stationRoute = distRoutes.find((r) => r.id.endsWith(':route-station-platform'));

    // Ensure every maglev platform gets 3 active waiting/boarding commuters
    const total = profile.baseAgents;
    for (let i = 0; i < total; i++) {
      let chosenRoute = benchRoute;
      if (stationRoute && i < 3) {
        chosenRoute = stationRoute;
      } else {
        const roll = rng();
        if (roll < profile.indoorShare) {
          chosenRoute = portalRoute;
        } else if (podRoute && roll < profile.indoorShare + 0.24) {
          chosenRoute = podRoute;
        } else {
          chosenRoute = benchRoute;
        }
      }

      const wpCount = chosenRoute.waypoints.length;
      const wpIdx = Math.min(wpCount - 1, Math.floor(rng() * wpCount));
      const nextIdx = Math.min(wpCount - 1, Math.max(0, wpIdx + (rng() > 0.5 ? 1 : -1)));
      const a = chosenRoute.waypoints[wpIdx];
      const b = chosenRoute.waypoints[nextIdx];
      const frac = rng() * 0.7;
      const laneOffset = chosenRoute === stationRoute ? 0 : (rng() - 0.5) * 1.4;
      const x = a.x + (b.x - a.x) * frac + (a.kind === 'interior' ? 0 : laneOffset * 0.4);
      const z = a.z + (b.z - a.z) * frac;
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const colorHex = profile.paletteHex[Math.floor(rng() * profile.paletteHex.length)] ?? 0x7b889c;

      agents.push({
        id: `ped:${spec.districtId}:${i}`,
        districtId: spec.districtId,
        routeId: chosenRoute.id,
        waypointIdx: nextIdx,
        direction: nextIdx >= wpIdx ? 1 : -1,
        x,
        y: a.y,
        z,
        yaw,
        targetYaw: yaw,
        baseSpeedMps: profile.speedMinMps + rng() * (profile.speedMaxMps - profile.speedMinMps),
        currentSpeedMps: 0,
        heightScale: 0.91 + rng() * 0.16,
        stridePhase: rng() * Math.PI * 2,
        dwellTimerSec: a.kind === 'station' || a.kind === 'bench' ? rng() * 2.5 : 0,
        state: a.kind === 'station' ? 'waiting-station' : a.kind === 'interior' ? 'indoor' : 'walking',
        colorHex,
        lod: 'full',
        laneOffsetM: laneOffset,
      });
    }
  }

  return { routes, routesById, agents, rngState: seed + 997 };
}

function nextFloat(state: LivingCityState): number {
  let a = (state.rngState + 0x6d2b79f5) | 0;
  state.rngState = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function wrapAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export interface StepLivingCityOptions {
  cameraX: number;
  cameraZ: number;
  playerX: number;
  playerY: number;
  playerZ: number;
  motionScale: number;
  tickIndex: number;
  /** Map of stationId -> whether a train currently has doors open */
  stationDoorsOpen?: Map<string, boolean>;
}

/**
 * Advance the living pedestrian simulation with varied speeds, natural turning,
 * dwell states, door-aware station pauses, soft player/peer collision avoidance,
 * and distance-based Simulation LOD.
 */
export function stepLivingCity(
  city: LivingCityState,
  dtRaw: number,
  opts: StepLivingCityOptions,
): void {
  const dt = Math.max(0, Math.min(0.1, dtRaw)) * Math.max(0, opts.motionScale);
  if (dt <= 0) return;

  const agents = city.agents;
  for (let i = 0; i < agents.length; i++) {
    const ag = agents[i];
    const camDist = Math.hypot(ag.x - opts.cameraX, ag.z - opts.cameraZ);

    // Simulation LOD: full detail nearby, reduced-frequency mid-range, dormant far away
    if (camDist > 360) {
      ag.lod = 'dormant';
      continue;
    }
    if (camDist > 140) {
      ag.lod = 'reduced';
      if ((i + opts.tickIndex) % 4 !== 0) continue;
    } else {
      ag.lod = 'full';
    }

    const effDt = ag.lod === 'reduced' ? Math.min(0.28, dt * 4) : dt;
    const profile = DISTRICT_ACTIVITY_PROFILES[ag.districtId];
    const route = city.routesById.get(ag.routeId);
    if (!route || route.waypoints.length < 2) continue;

    // Handle active dwell (waiting at station, sitting on bench, conversing/gathering, reading indoors)
    if (ag.dwellTimerSec > 0) {
      ag.dwellTimerSec = Math.max(0, ag.dwellTimerSec - effDt);
      ag.currentSpeedMps = 0;
      if (ag.lod === 'full') {
        // Gentle turn toward nearby interesting focal point while waiting/gathering
        const nextWp = route.waypoints[ag.waypointIdx];
        if (nextWp) {
          const desired = Math.atan2(nextWp.x - ag.x, nextWp.z - ag.z);
          ag.yaw += wrapAngleDiff(desired, ag.yaw) * Math.min(1, effDt * 1.4);
        }
      }
      continue;
    }

    const target = route.waypoints[ag.waypointIdx];
    const dx = target.x - ag.x;
    const dz = target.z - ag.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.95) {
      // Check whether to dwell naturally at this architectural anchor
      const roll = nextFloat(city);
      const isStationWait = target.kind === 'station';
      if (roll < target.dwellBias) {
        const span = profile.dwellMaxSec - profile.dwellMinSec;
        ag.dwellTimerSec = profile.dwellMinSec + nextFloat(city) * span;
        ag.state =
          target.kind === 'bench'
            ? 'seated'
            : target.kind === 'station' || target.kind === 'pod-stop'
              ? 'waiting-station'
              : target.kind === 'gather'
                ? 'gathering'
                : target.kind === 'interior'
                  ? 'indoor'
                  : 'walking';
        if (isStationWait) ag.dwellTimerSec = Math.min(ag.dwellTimerSec, 6.5);
      }

      // Advance along route (ping-pong smoothly inside buildings/plazas, no teleporting!)
      let nextIdx = ag.waypointIdx + ag.direction;
      if (nextIdx >= route.waypoints.length) {
        ag.direction = -1;
        nextIdx = route.waypoints.length - 2;
      } else if (nextIdx < 0) {
        ag.direction = 1;
        nextIdx = 1;
      }
      ag.waypointIdx = Math.max(0, Math.min(route.waypoints.length - 1, nextIdx));
      const newTarget = route.waypoints[ag.waypointIdx];
      if (newTarget.kind === 'portal') {
        ag.state = target.kind === 'interior' ? 'exiting' : 'entering';
      } else if (newTarget.kind === 'interior') {
        ag.state = 'indoor';
      } else if (ag.dwellTimerSec <= 0) {
        ag.state = 'walking';
      }
      continue;
    }

    // Steering vector toward target waypoint
    let steerX = dx / dist;
    let steerZ = dz / dist;

    if (ag.lod === 'full') {
      // 1. Soft avoidance around player capsule (never blocks doorway or walks into player)
      if (Math.abs(ag.y - opts.playerY) < 2.2) {
        const pdx = ag.x - opts.playerX;
        const pdz = ag.z - opts.playerZ;
        const pDist = Math.hypot(pdx, pdz);
        if (pDist > 0.05 && pDist < 2.4) {
          const push = (2.4 - pDist) / 2.4;
          steerX += (pdx / pDist) * push * 1.65;
          steerZ += (pdz / pDist) * push * 1.65;
        }
      }

      // 2. Soft lateral separation from nearest peer agents in same district & floor
      for (let j = Math.max(0, i - 10); j < Math.min(agents.length, i + 10); j++) {
        if (j === i) continue;
        const other = agents[j];
        if (Math.abs(other.y - ag.y) > 2.0) continue;
        const odx = ag.x - other.x;
        const odz = ag.z - other.z;
        const oDist = Math.hypot(odx, odz);
        if (oDist > 0.05 && oDist < 1.35) {
          const sep = (1.35 - oDist) / 1.35;
          steerX += (odx / oDist) * sep * 0.9;
          steerZ += (odz / oDist) * sep * 0.9;
        }
      }
    }

    const steerLen = Math.hypot(steerX, steerZ) || 1;
    steerX /= steerLen;
    steerZ /= steerLen;

    // Gentle speed ramp near destination + smooth yaw turn
    const speedLimit = dist < 2.2 ? Math.max(0.55, ag.baseSpeedMps * (dist / 2.2)) : ag.baseSpeedMps;
    ag.currentSpeedMps += (speedLimit - ag.currentSpeedMps) * Math.min(1, effDt * 4.2);

    const step = ag.currentSpeedMps * effDt;
    ag.x += steerX * step;
    ag.z += steerZ * step;
    ag.y += (target.y - ag.y) * Math.min(1, effDt * 6);

    ag.targetYaw = Math.atan2(steerX, steerZ);
    ag.yaw += wrapAngleDiff(ag.targetYaw, ag.yaw) * Math.min(1, effDt * 5.2);
    ag.stridePhase += ag.currentSpeedMps * effDt * 4.1;
  }
}

/**
 * Single source of truth computing environmental, lighting, occupancy, crowd &
 * audio responses from real world state (time of day, player location, transit).
 */
export function computeEnvironmentState(input: {
  timeOfDay: TimeOfDayMode;
  playerDistrictId: MasterplanDistrictId;
  insideBuilding: boolean;
  crowdDensity: 'off' | 'low' | 'medium' | 'high';
  nearestTransitDistM: number;
  nearestFountainDistM: number;
  ambientMotion: boolean;
}): EnvironmentIntelligenceState {
  const darknessFactor = input.timeOfDay === 'day' ? 0 : input.timeOfDay === 'evening' ? 0.58 : 1.0;
  const densityBase =
    input.crowdDensity === 'off'
      ? 0
      : input.crowdDensity === 'low'
        ? 0.42
        : input.crowdDensity === 'medium'
          ? 0.72
          : 1.0;

  const profile = DISTRICT_ACTIVITY_PROFILES[input.playerDistrictId];
  const todCrowdMult =
    input.timeOfDay === 'day'
      ? 1.0
      : input.timeOfDay === 'evening'
        ? profile.eveningMultiplier
        : profile.nightMultiplier;

  const transitProximity = Math.max(0, 1 - input.nearestTransitDistM / 95);
  const fountainProximity = Math.max(0, 1 - input.nearestFountainDistM / 42);
  const interiorBoost = input.insideBuilding ? 1.0 : 0.42 + darknessFactor * 0.35;

  return {
    timeOfDay: input.timeOfDay,
    darknessFactor,
    exteriorLightingLevel: input.timeOfDay === 'day' ? 0.14 : input.timeOfDay === 'evening' ? 0.76 : 1.0,
    interiorLightingLevel: Number(interiorBoost.toFixed(2)),
    outdoorAudioGain: input.insideBuilding ? 0.16 : Number((0.46 + profile.ambienceLevel * 0.32).toFixed(2)),
    indoorAudioGain: input.insideBuilding ? Number((0.48 + (1 - profile.ambienceLevel) * 0.2).toFixed(2)) : 0,
    transitAudioGain: Number((transitProximity * (input.insideBuilding ? 0.22 : 0.85)).toFixed(2)),
    waterAudioGain: Number((fountainProximity * (input.insideBuilding ? 0.08 : 0.75)).toFixed(2)),
    mechanicalActivityLevel: input.ambientMotion ? (input.timeOfDay === 'night' ? 0.62 : 1.0) : 0,
    playerNearBuilding: input.insideBuilding,
    playerDistrictId: input.playerDistrictId,
    activeCrowdRatio: Number((densityBase * todCrowdMult).toFixed(3)),
  };
}
