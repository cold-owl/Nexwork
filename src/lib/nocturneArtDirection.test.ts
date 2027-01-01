import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  NOCTURNE_MATERIAL_FAMILIES,
  SIGNAGE_PLAQUE_STYLE,
  computeContrastRatio,
  getDistrictAccentHex,
  isRestrainedMineralHex,
  resolveMineralAccentHex,
} from './nocturneArtDirection';
import { ILLUSTRATED_PALETTES } from './illustratedSpatialSystem';

test('all 9 masterplan districts have unique codes, labels, and calibrated mineral pigments', () => {
  assert.equal(ALL_MASTERPLAN_DISTRICT_IDS.length, 9);

  const codes = new Set<string>();
  const lightAccents = new Set<string>();
  const labels = new Set<string>();

  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    const profile = DISTRICT_ART_DIRECTION[id];
    assert.ok(profile, `Missing art direction profile for ${id}`);
    assert.ok(!codes.has(profile.code), `Duplicate district code ${profile.code}`);
    assert.ok(!labels.has(profile.label), `Duplicate district label ${profile.label}`);
    assert.ok(!lightAccents.has(profile.accentHexLight), `Duplicate light accent ${profile.accentHexLight}`);

    codes.add(profile.code);
    labels.add(profile.label);
    lightAccents.add(profile.accentHexLight);

    assert.equal(isRestrainedMineralHex(profile.accentHexLight), true, `${id} light accent too neon: ${profile.accentHexLight}`);
    assert.equal(isRestrainedMineralHex(profile.accentHexDark), true, `${id} dark accent too neon: ${profile.accentHexDark}`);
    assert.equal(isRestrainedMineralHex(profile.roofTintHex), true, `${id} roof tint too neon: ${profile.roofTintHex}`);
    assert.equal(getDistrictAccentHex(id, 'light'), profile.accentHexLight);
    assert.equal(getDistrictAccentHex(id, 'dark'), profile.accentHexDark);

    if (profile.subWingHexes) {
      for (const hex of profile.subWingHexes) {
        assert.equal(isRestrainedMineralHex(hex), true, `${id} sub-wing hex too neon: ${hex}`);
      }
    }
  }
});

test('lighting presets cover day, evening, and night linked directly to ILLUSTRATED_PALETTES toon ramps', () => {
  assert.deepEqual(Object.keys(NOCTURNE_LIGHTING_PRESETS).sort(), ['day', 'evening', 'night']);
  assert.deepEqual(NOCTURNE_LIGHTING_PRESETS.day.toonRampStops, ILLUSTRATED_PALETTES.light.toonRampStops);
  assert.deepEqual(NOCTURNE_LIGHTING_PRESETS.night.toonRampStops, ILLUSTRATED_PALETTES.dark.toonRampStops);

  assert.equal(NOCTURNE_LIGHTING_PRESETS.day.uiTheme, 'light');
  assert.equal(NOCTURNE_LIGHTING_PRESETS.night.uiTheme, 'dark');

  // Emissive hierarchy: balanced daylight glow, richer dusk, glowing night
  assert.ok(NOCTURNE_LIGHTING_PRESETS.day.lanternEmissive < NOCTURNE_LIGHTING_PRESETS.evening.lanternEmissive);
  assert.ok(NOCTURNE_LIGHTING_PRESETS.evening.lanternEmissive < NOCTURNE_LIGHTING_PRESETS.night.lanternEmissive);
  assert.ok(NOCTURNE_LIGHTING_PRESETS.day.accentEmissive <= NOCTURNE_MATERIAL_FAMILIES['district-accent'].maxEmissive.day);
});

test('every material family uses PBR shaders and stays within sci-fi emissive discipline and texture budget', () => {
  const allowedShaders = new Set([
    'MeshStandardMaterial',
    'MeshPhysicalMaterial',
    'MeshBasicMaterial',
    'ShaderMaterial',
  ]);
  for (const spec of Object.values(NOCTURNE_MATERIAL_FAMILIES)) {
    assert.ok(spec.maxEmissive.day <= 0.75, `${spec.id} exceeds daylight emissive cap`);
    assert.ok(spec.maxEmissive.night <= 1.45, `${spec.id} exceeds night emissive cap`);
    assert.ok(allowedShaders.has(spec.shader), `${spec.id} uses unexpected shader ${spec.shader}`);
    if (spec.textured) {
      assert.ok(spec.textureSizePx >= 128 && spec.textureSizePx <= 1024, `${spec.id} texture budget out of range`);
    }
  }
});

test('signage plaques and light/dark UI palettes meet WCAG AA contrast (>= 4.5:1)', () => {
  const signageTitleContrast = computeContrastRatio(
    SIGNAGE_PLAQUE_STYLE.inkTitleHex,
    SIGNAGE_PLAQUE_STYLE.vellumTopHex,
  );
  const signageSubtitleContrast = computeContrastRatio(
    SIGNAGE_PLAQUE_STYLE.inkSubtitleHex,
    SIGNAGE_PLAQUE_STYLE.vellumBottomHex,
  );
  assert.ok(signageTitleContrast >= 4.5, `Signage title contrast too low: ${signageTitleContrast.toFixed(2)}`);
  assert.ok(signageSubtitleContrast >= 4.5, `Signage subtitle contrast too low: ${signageSubtitleContrast.toFixed(2)}`);

  for (const mode of ['light', 'dark'] as const) {
    const pal = ILLUSTRATED_PALETTES[mode];
    const bodyContrast = computeContrastRatio(pal.ink, pal.paper);
    const secondaryContrast = computeContrastRatio(pal.inkSecondary, pal.paper);
    assert.ok(bodyContrast >= 4.5, `${mode} body contrast too low: ${bodyContrast.toFixed(2)}`);
    assert.ok(secondaryContrast >= 4.5, `${mode} secondary contrast too low: ${secondaryContrast.toFixed(2)}`);
  }

  for (const key of ['cyan', 'blue', 'amber', 'white', 'violet'] as const) {
    assert.equal(isRestrainedMineralHex(resolveMineralAccentHex(key, 'light')), true);
    assert.equal(isRestrainedMineralHex(resolveMineralAccentHex(key, 'dark')), true);
  }
});
