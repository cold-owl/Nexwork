import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AUDIO_PREFS,
  getAudioCueCategory,
  normalizeAudioPrefs,
  parseAudioPrefs,
} from './nocturneAudio.ts';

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
});
