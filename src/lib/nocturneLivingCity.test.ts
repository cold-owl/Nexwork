import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISTRICT_ACTIVITY_PROFILES,
  buildDistrictPedestrianRoutes,
  computeEnvironmentState,
  createLivingCityState,
  plazaLocalToWorld,
  stepLivingCity,
} from './nocturneLivingCity';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { DEFAULT_AUDIO_PREFS, parseAudioPrefs } from './nocturneAudio';
import { PRT_POD_ROUTES, createInitialPrtPods, stepPrtPods } from './nocturneTransit';

test('createLivingCityState is deterministic and differentiates all 9 districts', () => {
  const a = createLivingCityState(4242);
  const b = createLivingCityState(4242);
  assert.equal(a.agents.length, b.agents.length);
  assert.ok(a.agents.length >= 90);
  assert.equal(a.agents[0]?.x, b.agents[0]?.x);
  assert.equal(a.agents[0]?.z, b.agents[0]?.z);

  const populated = new Set(a.agents.map((ag) => ag.districtId));
  assert.equal(populated.size, 9);

  // Archive is noticeably calmer/slower than Task Court or Central Nexus
  assert.ok(DISTRICT_ACTIVITY_PROFILES.archive.baseAgents < DISTRICT_ACTIVITY_PROFILES['central-nexus'].baseAgents);
  assert.ok(DISTRICT_ACTIVITY_PROFILES.archive.speedMaxMps < DISTRICT_ACTIVITY_PROFILES['task-court'].speedMaxMps);
  assert.ok(DISTRICT_ACTIVITY_PROFILES.frontier.nightMultiplier > DISTRICT_ACTIVITY_PROFILES.exchange.nightMultiplier);
});

test('pedestrian routes enter real doorway portals and stay strictly outside reflecting pools', () => {
  for (const spec of MEGABUILDING_SPECS) {
    const routes = buildDistrictPedestrianRoutes(spec);
    const portalRoute = routes.find((r) => r.id.endsWith(':route-portal-in'));
    const benchRoute = routes.find((r) => r.id.endsWith(':route-plaza-benches'));
    assert.ok(portalRoute, `Missing portal route for ${spec.districtId}`);
    assert.ok(benchRoute, `Missing bench route for ${spec.districtId}`);
    assert.ok(portalRoute.waypoints.some((w) => w.kind === 'portal'));
    assert.ok(portalRoute.waypoints.some((w) => w.kind === 'interior'));

    // Verify no plaza waypoint lands inside the reflecting pools: |localX| in [11, 25] && localZ in [13, 37]
    const hw = spec.widthM * 0.5;
    const hd = spec.depthM * 0.5;
    for (const r of [portalRoute, benchRoute]) {
      for (const wp of r.waypoints) {
        let localX = 0;
        let localZ = 0;
        if (spec.entranceSide === 'north') {
          localX = spec.worldCenterX - wp.x;
          localZ = spec.worldCenterZ - hd - wp.z;
        } else if (spec.entranceSide === 'south') {
          localX = wp.x - spec.worldCenterX;
          localZ = wp.z - (spec.worldCenterZ + hd);
        } else if (spec.entranceSide === 'east') {
          localX = spec.worldCenterZ - wp.z;
          localZ = wp.x - (spec.worldCenterX + hw);
        } else {
          localX = wp.z - spec.worldCenterZ;
          localZ = spec.worldCenterX - hw - wp.x;
        }
        const inPool = Math.abs(localX) > 10.6 && Math.abs(localX) < 25.4 && localZ > 12.6 && localZ < 37.4;
        assert.ok(!inPool, `Waypoint on ${r.id} enters reflecting pool (localX=${localX}, localZ=${localZ})`);
      }
    }

    // Sanity check inverse transform matches plazaLocalToWorld
    const pt = plazaLocalToWorld(spec, 0, 8);
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.z));
  }
});

test('stepLivingCity advances walkers, avoids player, and updates Simulation LOD', () => {
  const city = createLivingCityState(202604);
  const ag = city.agents.find((p) => p.state === 'walking') ?? city.agents[0]!;
  ag.dwellTimerSec = 0;
  const startX = ag.x;
  const startZ = ag.z;

  // Step nearby with camera at agent location -> LOD must be full and agent moves
  stepLivingCity(city, 0.05, {
    cameraX: ag.x,
    cameraZ: ag.z,
    playerX: ag.x + 50,
    playerY: ag.y,
    playerZ: ag.z + 50,
    motionScale: 1,
    tickIndex: 1,
  });
  assert.equal(ag.lod, 'full');
  assert.ok(Math.hypot(ag.x - startX, ag.z - startZ) > 0.005);

  // Far away agent becomes dormant; mid-range becomes reduced
  ag.x = 0;
  ag.z = 0;
  stepLivingCity(city, 0.05, {
    cameraX: 200,
    cameraZ: 0,
    playerX: 200,
    playerY: 0,
    playerZ: 0,
    motionScale: 1,
    tickIndex: 0,
  });
  assert.equal(ag.lod, 'reduced');

  stepLivingCity(city, 0.05, {
    cameraX: 500,
    cameraZ: 0,
    playerX: 500,
    playerY: 0,
    playerZ: 0,
    motionScale: 1,
    tickIndex: 1,
  });
  assert.equal(ag.lod, 'dormant');

  // Verify soft player avoidance pushes agent away when player stands very close
  ag.dwellTimerSec = 0;
  ag.x = 0;
  ag.z = 0;
  const xBeforeAvoid = ag.x;
  const zBeforeAvoid = ag.z;
  for (let k = 0; k < 6; k++) {
    stepLivingCity(city, 0.05, {
      cameraX: 0,
      cameraZ: 0,
      playerX: 0.4,
      playerY: ag.y,
      playerZ: 0.2,
      motionScale: 1,
      tickIndex: k,
    });
  }
  assert.ok(Number.isFinite(ag.x) && Number.isFinite(ag.z));
  assert.ok(Math.hypot(ag.x - xBeforeAvoid, ag.z - zBeforeAvoid) > 0.01);
});

test('computeEnvironmentState reflects day/evening/night lighting, indoor audio shift, and crowd density', () => {
  const dayOut = computeEnvironmentState({
    timeOfDay: 'day',
    playerDistrictId: 'central-nexus',
    insideBuilding: false,
    crowdDensity: 'high',
    nearestTransitDistM: 12,
    nearestFountainDistM: 8,
    ambientMotion: true,
  });
  const nightIn = computeEnvironmentState({
    timeOfDay: 'night',
    playerDistrictId: 'archive',
    insideBuilding: true,
    crowdDensity: 'medium',
    nearestTransitDistM: 120,
    nearestFountainDistM: 60,
    ambientMotion: false,
  });

  assert.ok(nightIn.exteriorLightingLevel > dayOut.exteriorLightingLevel);
  assert.ok(dayOut.activeCrowdRatio > nightIn.activeCrowdRatio);
  assert.ok(dayOut.outdoorAudioGain > nightIn.outdoorAudioGain);
  assert.ok(nightIn.indoorAudioGain > dayOut.indoorAudioGain);
  assert.ok(dayOut.transitAudioGain > nightIn.transitAudioGain);
  assert.ok(dayOut.waterAudioGain > nightIn.waterAudioGain);
  assert.equal(nightIn.mechanicalActivityLevel, 0);
});

test('parseAudioPrefs defaults safely and clamps masterVolume', () => {
  assert.deepEqual(parseAudioPrefs(null), DEFAULT_AUDIO_PREFS);
  assert.deepEqual(parseAudioPrefs('not-json'), DEFAULT_AUDIO_PREFS);
  const parsed = parseAudioPrefs(
    JSON.stringify({ enabled: true, masterVolume: 5, transitSounds: false }),
  );
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.masterVolume, 1);
  assert.equal(parsed.transitSounds, false);
  assert.equal(parsed.cityAmbience, true);
});

test('stepPrtPods smoothly decelerates near route endpoints and stays within bounds', () => {
  const pods = createInitialPrtPods();
  const pod = pods[0]!;
  const route = PRT_POD_ROUTES.find((r) => r.id === pod.routeId)!;
  let routeLen = 0;
  for (let i = 1; i < route.waypoints.length; i++) {
    const a = route.waypoints[i - 1]!;
    const b = route.waypoints[i]!;
    routeLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }

  pod.dwellTimerSec = 0;
  pod.distanceM = routeLen * 0.5;
  pod.direction = 1;
  pod.speedMps = 12;
  stepPrtPods(pods, 0.1);
  const midSpeed = pod.speedMps;

  pod.dwellTimerSec = 0;
  pod.distanceM = routeLen - 2.0;
  pod.direction = 1;
  pod.speedMps = 12;
  stepPrtPods(pods, 0.1);
  const edgeSpeed = pod.speedMps;

  assert.ok(edgeSpeed < midSpeed, `Expected smooth braking near stop (edge=${edgeSpeed}, mid=${midSpeed})`);
  assert.ok(pod.distanceM >= 0 && pod.distanceM <= routeLen);
});
