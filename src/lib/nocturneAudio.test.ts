import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_MASTER_GAIN_SCALE,
  DEFAULT_AUDIO_PREFS,
  NocturneAudioEngine,
  getAudioCueCategory,
  normalizeAudioPrefs,
  parseAudioPrefs,
} from './nocturneAudio.ts';
import {
  AudioVoiceLimiter,
  INTERIOR_ACOUSTIC_PROFILES,
  computeDistanceAttenuation,
  computeDopplerRatio,
  computeFootstepVariation,
  computeListenerBasis,
  computeOutdoorSoundscapeTargets,
  computeSpatialGainWithOcclusion,
  computeVehicleAudioTargets,
  createFootstepCadenceState,
  createVehicleAudioEdgeState,
  evaluateVehicleAudioEdges,
  resolveFootstepAcousticProfile,
  stepFootstepCadence,
} from './nocturneAudioModel.ts';
import { computeEnvironmentState } from './nocturneLivingCity.ts';

test('runtime master gain matches the pure audio model target and exposes safe diagnostics', () => {
  const engine = new NocturneAudioEngine();
  const diagnostics = engine.getDiagnostics();
  assert.equal(diagnostics.supported, false);
  assert.equal(diagnostics.contextState, 'unavailable');
  assert.equal(diagnostics.enabled, true);
  assert.equal(diagnostics.targetMasterGain, DEFAULT_AUDIO_PREFS.masterVolume * AUDIO_MASTER_GAIN_SCALE);
  assert.equal(AUDIO_MASTER_GAIN_SCALE, 0.34);
  engine.dispose();
});

test('world audio is enabled by default and remains gesture-gated by the engine', () => {
  const prefs = parseAudioPrefs(null);
  assert.equal(prefs.enabled, true);
  assert.equal(prefs.masterVolume, DEFAULT_AUDIO_PREFS.masterVolume);
  assert.equal(prefs.cityAmbience, true);
  assert.equal(prefs.movementSounds, true);
  assert.equal(prefs.vehicleSounds, true);
  assert.equal(normalizeAudioPrefs({ masterVolume: 0.3 }).enabled, true);
  assert.equal(normalizeAudioPrefs({ enabled: false }).enabled, false);
});

test('legacy saved preferences remain compatible with the expanded category model', () => {
  const prefs = parseAudioPrefs(JSON.stringify({
    enabled: true,
    masterVolume: 0.7,
    cityAmbience: false,
    transitSounds: false,
    mechanicalSounds: true,
    waterSounds: false,
  }));

  assert.equal(prefs.enabled, true);
  assert.equal(prefs.masterVolume, 0.7);
  assert.equal(prefs.cityAmbience, false);
  assert.equal(prefs.transitSounds, false);
  assert.equal(prefs.waterSounds, false);
  assert.equal(prefs.movementSounds, true);
  assert.equal(prefs.vehicleSounds, true);
  assert.equal(prefs.crowdSounds, true);
  assert.equal(prefs.muted, false);
  assert.equal(prefs.ambientVolume, 1);
  assert.equal(prefs.sfxVolume, 1);
  assert.equal(prefs.vehicleVolume, 1);
});

test('audio preferences clamp volume and reject malformed values safely', () => {
  assert.equal(parseAudioPrefs('{"enabled":true,"masterVolume":4}').masterVolume, 1);
  assert.equal(parseAudioPrefs('{"enabled":true,"masterVolume":-2}').masterVolume, 0);
  assert.deepEqual(parseAudioPrefs('{bad json'), DEFAULT_AUDIO_PREFS);
  assert.deepEqual(parseAudioPrefs('null'), DEFAULT_AUDIO_PREFS);
  assert.deepEqual(normalizeAudioPrefs(null), DEFAULT_AUDIO_PREFS);
});

test('sound cues route to the correct independently controlled category', () => {
  assert.equal(getAudioCueCategory('footstep'), 'movement');
  assert.equal(getAudioCueCategory('jump'), 'movement');
  assert.equal(getAudioCueCategory('land'), 'movement');
  assert.equal(getAudioCueCategory('dash'), 'movement');
  assert.equal(getAudioCueCategory('transform'), 'movement');
  assert.equal(getAudioCueCategory('vehicle-boost'), 'vehicle');
  assert.equal(getAudioCueCategory('vehicle-brake'), 'vehicle');
  assert.equal(getAudioCueCategory('station-chime'), 'transit');
  assert.equal(getAudioCueCategory('door'), 'mechanical');
  assert.equal(getAudioCueCategory('elevator-call'), 'mechanical');
  assert.equal(getAudioCueCategory('elevator-arrive'), 'mechanical');
  assert.equal(getAudioCueCategory('door-open'), 'mechanical');
  assert.equal(getAudioCueCategory('door-close'), 'mechanical');
  assert.equal(getAudioCueCategory('portal-enter'), 'mechanical');
  assert.equal(getAudioCueCategory('portal-exit'), 'mechanical');
  assert.equal(getAudioCueCategory('interact-confirm'), 'mechanical');
  assert.equal(getAudioCueCategory('vehicle-start'), 'vehicle');
  assert.equal(getAudioCueCategory('vehicle-stop'), 'vehicle');
  assert.equal(getAudioCueCategory('water-splash'), 'water');
  assert.equal(getAudioCueCategory('bird-call'), 'city');
  assert.equal(getAudioCueCategory('traffic-pass'), 'city');
});

test('mute and grouped volume sliders normalize cleanly and silence target gain when muted', () => {
  const clamped = parseAudioPrefs(JSON.stringify({
    enabled: true,
    muted: true,
    ambientVolume: 1.8,
    sfxVolume: -0.5,
    vehicleVolume: 0.65,
  }));
  assert.equal(clamped.muted, true);
  assert.equal(clamped.ambientVolume, 1);
  assert.equal(clamped.sfxVolume, 0);
  assert.equal(clamped.vehicleVolume, 0.65);

  const engine = new NocturneAudioEngine();
  engine.setPrefs(clamped);
  assert.equal(engine.getDiagnostics().muted, true);
  assert.equal(engine.getDiagnostics().targetMasterGain, 0);
  engine.setPrefs({ ...clamped, muted: false });
  assert.equal(
    engine.getDiagnostics().targetMasterGain,
    clamped.masterVolume * AUDIO_MASTER_GAIN_SCALE,
  );
  engine.dispose();
});

test('footstep cadence triggers on real movement, varies per step, and stops when blocked or idle', () => {
  const state = createFootstepCadenceState();

  // Stationary player emits nothing even after time passes
  let out = stepFootstepCadence(state, {
    dtSec: 0.1,
    grounded: true,
    speedMps: 0,
    running: false,
    inVehicle: false,
    transforming: false,
    dashing: false,
    ridingTransitOrElevator: false,
  });
  assert.equal(out.playStep, false);
  assert.equal(out.playStop, false);

  // Walking triggers distinct alternating footsteps
  const variations = [];
  for (let i = 0; i < 40; i++) {
    out = stepFootstepCadence(state, {
      dtSec: 0.05,
      grounded: true,
      speedMps: 3.4,
      running: false,
      inVehicle: false,
      transforming: false,
      dashing: false,
      ridingTransitOrElevator: false,
    });
    if (out.playStep && out.variation) variations.push(out.variation);
  }
  assert.ok(variations.length >= 2);
  assert.notEqual(variations[0]!.foot, variations[1]!.foot);
  assert.notEqual(variations[0]!.pitchScale, variations[1]!.pitchScale);

  // Decelerating to rest emits a single stop settle cue and clears state
  const stopOut = stepFootstepCadence(state, {
    dtSec: 0.05,
    grounded: true,
    speedMps: 0,
    running: false,
    inVehicle: false,
    transforming: false,
    dashing: false,
    ridingTransitOrElevator: false,
  });
  assert.equal(stopOut.playStep, false);
  assert.equal(stopOut.playStop, true);

  // Airborne / vehicle / dashing / transit strictly block footsteps
  for (const patch of [
    { grounded: false },
    { inVehicle: true },
    { transforming: true },
    { dashing: true },
    { ridingTransitOrElevator: true },
  ]) {
    const blocked = stepFootstepCadence(state, {
      dtSec: 0.2,
      grounded: true,
      speedMps: 8,
      running: true,
      inVehicle: false,
      transforming: false,
      dashing: false,
      ridingTransitOrElevator: false,
      ...patch,
    });
    assert.equal(blocked.playStep, false);
  }

  const walkVar = computeFootstepVariation(2, false, 3.2);
  const runVar = computeFootstepVariation(2, true, 7.2);
  assert.ok(runVar.gainScale > walkVar.gainScale);
});

test('surface-dependent footstep profiles distinguish hard, metal, glass, wet, soft, asphalt, stair, and indoor wood', () => {
  const hard = resolveFootstepAcousticProfile('hard');
  const metal = resolveFootstepAcousticProfile('metal');
  const glass = resolveFootstepAcousticProfile('glass');
  const wet = resolveFootstepAcousticProfile('wet');
  const soft = resolveFootstepAcousticProfile('soft');
  const asphalt = resolveFootstepAcousticProfile('asphalt');
  const stair = resolveFootstepAcousticProfile('stair');
  const wood = resolveFootstepAcousticProfile('hard', { insideBuilding: true, districtId: 'archive' });

  assert.ok(metal.ringDurationSec > hard.ringDurationSec);
  assert.ok(glass.noiseFilterHz > metal.noiseFilterHz);
  assert.ok(wet.noiseDurationSec > hard.noiseDurationSec);
  assert.ok(soft.useBrownNoise && soft.noiseFilterHz < hard.noiseFilterHz);
  assert.notEqual(asphalt.noiseFilterHz, hard.noiseFilterHz);
  assert.notEqual(stair.ringHz, hard.ringHz);
  assert.equal(wood.useBrownNoise, true);
  assert.ok(wood.ringHz > 180 && wood.ringHz < hard.ringHz);
});

test('time-of-day outdoor soundscape crossfades birds, insects, traffic, wind, and foliage geographically', () => {
  const dayPark = computeOutdoorSoundscapeTargets({
    darknessFactor: 0,
    vegetationProximity: 1,
    trafficProximity: 0.1,
    insideBuilding: false,
    gustEnvelope: 0.6,
  });
  const nightPark = computeOutdoorSoundscapeTargets({
    darknessFactor: 1,
    vegetationProximity: 1,
    trafficProximity: 0.1,
    insideBuilding: false,
    gustEnvelope: 0.6,
  });
  const dayCity = computeOutdoorSoundscapeTargets({
    darknessFactor: 0,
    vegetationProximity: 0,
    trafficProximity: 1,
    insideBuilding: false,
    gustEnvelope: 0.6,
  });
  const insideArchive = computeOutdoorSoundscapeTargets({
    darknessFactor: 0,
    vegetationProximity: 1,
    trafficProximity: 1,
    insideBuilding: true,
    districtId: 'archive',
    gustEnvelope: 0.6,
  });

  assert.ok(dayPark.birdSpawnRatePerMin > 3);
  assert.equal(nightPark.birdSpawnRatePerMin, 0);
  assert.equal(dayPark.insectGain, 0);
  assert.ok(nightPark.insectGain > 0.01);
  assert.ok(dayPark.foliageGain > 0.04);
  assert.equal(dayCity.foliageGain, 0);
  assert.ok(dayCity.cityTrafficGain > dayPark.cityTrafficGain);
  assert.ok(dayCity.cityTrafficGain > nightPark.cityTrafficGain);
  assert.ok(insideArchive.exteriorOcclusionHz < dayCity.exteriorOcclusionHz);
  assert.ok(insideArchive.exteriorBleed < 0.2);
  assert.equal(insideArchive.birdSpawnRatePerMin, 0);
});

test('all 9 districts expose distinct interior acoustic identities', () => {
  const ids = Object.keys(INTERIOR_ACOUSTIC_PROFILES) as Array<keyof typeof INTERIOR_ACOUSTIC_PROFILES>;
  assert.equal(ids.length, 9);
  const archive = INTERIOR_ACOUSTIC_PROFILES.archive;
  const commons = INTERIOR_ACOUSTIC_PROFILES.commons;
  const observatory = INTERIOR_ACOUSTIC_PROFILES.observatory;
  assert.ok(archive.hvacGain < INTERIOR_ACOUSTIC_PROFILES['central-nexus'].hvacGain);
  assert.ok(archive.exteriorOcclusionHz < commons.exteriorOcclusionHz);
  assert.ok(commons.activityScale > archive.activityScale);
  assert.notEqual(observatory.roomToneHz, commons.roomToneHz);
});

test('hover vehicle targets and edge detector respond to idle, acceleration, boost, brake, and reverse', () => {
  const off = computeVehicleAudioTargets({ active: false, speedMps: 20 });
  assert.equal(off.masterGain, 0);
  assert.equal(off.bodyGain, 0);

  const idle = computeVehicleAudioTargets({ active: true, speedMps: 0 });
  const cruise = computeVehicleAudioTargets({ active: true, speedMps: 18, accelMps2: 5 });
  const boost = computeVehicleAudioTargets({ active: true, speedMps: 26, boost: true });
  const brake = computeVehicleAudioTargets({ active: true, speedMps: 14, braking: true });
  const rev = computeVehicleAudioTargets({ active: true, speedMps: 4, signedForwardSpeedMps: -4 });

  assert.ok(idle.idleHumGain > 0);
  assert.ok(cruise.bodyHz > idle.bodyHz);
  assert.ok(cruise.turbineGain > idle.turbineGain);
  assert.ok(boost.boostActiveGain > 0);
  assert.ok(brake.brakeGain > 0);
  assert.ok(rev.reverseGain > 0);

  const edgeState = createVehicleAudioEdgeState();
  assert.deepEqual(evaluateVehicleAudioEdges(edgeState, { active: true, speedMps: 4, boostCharging: true }, 0.1), ['boost-charge-start']);
  assert.deepEqual(evaluateVehicleAudioEdges(edgeState, { active: true, speedMps: 20, boost: true }, 0.1), ['boost-activate']);
  assert.deepEqual(evaluateVehicleAudioEdges(edgeState, { active: true, speedMps: 20, boost: false }, 0.1), ['boost-release']);
  assert.deepEqual(evaluateVehicleAudioEdges(edgeState, { active: true, speedMps: 12, braking: true }, 0.1), ['brake-start']);
});

test('spatial attenuation, doppler, listener basis, and indoor occlusion behave physically', () => {
  const near = computeDistanceAttenuation(5, 5, 140);
  const mid = computeDistanceAttenuation(40, 5, 140);
  const far = computeDistanceAttenuation(140, 5, 140);
  assert.ok(near > mid && mid > far && far === 0);

  const basis = computeListenerBasis(0, 1, 0);
  assert.ok(Math.abs(basis.forwardY - 1) < 1e-6);
  assert.equal(basis.upZ, -1);

  const listenerOut = { x: 0, y: 1.6, z: 0, forwardX: 0, forwardY: 0, forwardZ: -1, insideBuilding: false };
  const listenerIn = { ...listenerOut, insideBuilding: true };
  const outRes = computeSpatialGainWithOcclusion(listenerOut, 25, 1.6, 0, 5, 140);
  const inRes = computeSpatialGainWithOcclusion(listenerIn, 25, 1.6, 0, 5, 140, 0.25);
  assert.ok(inRes.gain < outRes.gain);
  assert.ok(inRes.cutoffHz < outRes.cutoffHz);

  const approaching = computeDopplerRatio(listenerOut, {
    id: 'p1', kind: 'pod', x: 30, y: 2, z: 0, vx: -15, vz: 0, refDistanceM: 5, maxDistanceM: 120,
  });
  const receding = computeDopplerRatio(listenerOut, {
    id: 'p2', kind: 'pod', x: 30, y: 2, z: 0, vx: 15, vz: 0, refDistanceM: 5, maxDistanceM: 120,
  });
  assert.ok(approaching > 1 && receding < 1);
});

test('voice limiter enforces per-cue cooldowns, max concurrent voices, and priority eviction', () => {
  const limiter = new AudioVoiceLimiter({
    maxConcurrentVoices: 2,
    cooldownSecByCategory: { 'bird-call': 2.0, footstep: 0.14 },
  });

  // Cooldown blocks rapid duplicate bird calls
  assert.ok(limiter.tryAcquire('bird-call', 0, 1.0, 2) !== null);
  assert.equal(limiter.tryAcquire('bird-call', 0.5, 1.0, 2), null);

  // Fill remaining slot with low-priority detail
  assert.ok(limiter.tryAcquire('ambient-detail', 0.1, 2.0, 1) !== null);
  assert.equal(limiter.getActiveCount(0.2), 2);

  // Equal/lower priority voice is dropped while full
  assert.equal(limiter.tryAcquire('traffic-pass', 0.2, 1.0, 1), null);

  // Higher-priority player footstep evicts lowest-priority ambient detail
  assert.ok(limiter.tryAcquire('footstep', 0.2, 0.3, 7) !== null);
  assert.equal(limiter.getActiveCount(0.2), 2);

  // Pruning expires finished voices cleanly
  assert.equal(limiter.getActiveCount(3.0), 0);
});

test('engine creates real-rolloff panners, handles mute/suspend/dispose, and avoids errors under a mock AudioContext', () => {
  const createdPanners: Array<{ rolloffFactor: number; distanceModel: string; refDistance: number; maxDistance: number }> = [];
  let suspended = 0;
  let resumed = 0;
  let closed = 0;

  const makeParam = (initial = 0) => ({
    value: initial,
    setTargetAtTime(v: number) { this.value = v; },
    setValueAtTime(v: number) { this.value = v; },
    exponentialRampToValueAtTime(v: number) { this.value = v; },
    linearRampToValueAtTime(v: number) { this.value = v; },
  });
  const makeNode = () => ({
    connect(target: unknown) { return target; },
    disconnect() {},
    start() {},
    stop() {},
  });

  class FakeAudioContext {
    state: AudioContextState = 'running';
    currentTime = 1.0;
    sampleRate = 48000;
    destination = {};
    listener = {
      positionX: makeParam(),
      positionY: makeParam(),
      positionZ: makeParam(),
      forwardX: makeParam(0),
      forwardY: makeParam(0),
      forwardZ: makeParam(-1),
      upX: makeParam(0),
      upY: makeParam(1),
      upZ: makeParam(0),
    };
    createGain() { return { ...makeNode(), gain: makeParam(1) }; }
    createBiquadFilter() { return { ...makeNode(), type: 'lowpass', frequency: makeParam(500), Q: makeParam(1) }; }
    createOscillator() { return { ...makeNode(), type: 'sine', frequency: makeParam(440) }; }
    createBuffer(_c: number, len: number) {
      const data = new Float32Array(len);
      return { duration: len / this.sampleRate, getChannelData: () => data };
    }
    createBufferSource() { return { ...makeNode(), buffer: null, loop: false }; }
    createStereoPanner() { return { ...makeNode(), pan: makeParam(0) }; }
    createPanner() {
      const p = {
        ...makeNode(),
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 100,
        rolloffFactor: 0,
        positionX: makeParam(),
        positionY: makeParam(),
        positionZ: makeParam(),
      };
      createdPanners.push(p);
      return p;
    }
    async suspend() { suspended += 1; this.state = 'suspended'; }
    async resume() { resumed += 1; this.state = 'running'; }
    async close() { closed += 1; this.state = 'closed'; }
  }

  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = { AudioContext: FakeAudioContext };

  try {
    const engine = new NocturneAudioEngine();
    assert.equal(engine.setPrefs(DEFAULT_AUDIO_PREFS), true);
    assert.ok(createdPanners.length >= 4, 'Expected foliage, water, maglev, and pod panners');
    for (const p of createdPanners) {
      assert.ok(p.rolloffFactor > 0, `Expected non-zero rolloffFactor, got ${p.rolloffFactor}`);
      assert.equal(p.distanceModel, 'inverse');
      assert.ok(p.maxDistance > p.refDistance);
    }

    const env = computeEnvironmentState({
      timeOfDay: 'day',
      playerDistrictId: 'commons',
      insideBuilding: false,
      crowdDensity: 'medium',
      nearestTransitDistM: 25,
      nearestFountainDistM: 12,
      ambientMotion: true,
    });
    engine.updateEnvironment(env, {
      listener: { x: 10, y: 1.6, z: 20, yaw: 0, forwardX: 0, forwardY: 0, forwardZ: -1 },
      nearestTransit: { x: 40, y: 6.5, z: 20, speedMps: 12 },
      nearestWater: { x: 18, y: 0.8, z: 25 },
      nearestPod: { x: 15, y: 1.8, z: 18, speedMps: 8 },
      nearestVegetation: { x: 12, y: 4, z: 26 },
      vegetationProximity: 0.9,
      trafficProximity: 0.3,
      interiorDistrictId: null,
      playerSpeedMps: 3,
    });
    assert.equal(engine.getDiagnostics().spatialEmitterCount, 4);

    engine.playCue('footstep', { footstepClass: 'metal', running: true, speedMps: 7 });
    engine.updateVehicleState({ active: true, speedMps: 14, accelMps2: 4 });
    engine.updateVehicleState({ active: false, speedMps: 0 });

    engine.setWorldActive(false);
    assert.equal(suspended, 1);
    engine.setWorldActive(true);
    assert.equal(resumed, 1);

    engine.setPrefs({ ...DEFAULT_AUDIO_PREFS, muted: true });
    assert.equal(engine.getDiagnostics().targetMasterGain, 0);
    assert.equal(suspended, 2, 'Muting must suspend the active AudioContext');
    engine.setWorldActive(true);
    assert.equal(resumed, 1, 'Reactivating the World must not resume audio while muted');

    engine.setPrefs({ ...DEFAULT_AUDIO_PREFS, muted: false });
    assert.equal(resumed, 2, 'Unmuting an active World should resume the AudioContext');

    engine.dispose();
    assert.equal(closed, 1);
    assert.equal(engine.getDiagnostics().contextState, 'unavailable');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});
