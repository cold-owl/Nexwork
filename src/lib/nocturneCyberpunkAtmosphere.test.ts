import assert from 'node:assert/strict';
import test from 'node:test';
import { NOCTURNE_LIGHTING_PRESETS } from './nocturneArtDirection.ts';

function luminance(hex: number): number {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('night and evening presets are noticeably darker than day with natural dusk progression', () => {
  const { day, evening, night } = NOCTURNE_LIGHTING_PRESETS;
  assert.ok(night.exposure < evening.exposure && evening.exposure < day.exposure);
  assert.ok(night.hemiIntensity < evening.hemiIntensity && evening.hemiIntensity < day.hemiIntensity);
  assert.ok(night.fillLightIntensity < evening.fillLightIntensity && evening.fillLightIntensity < day.fillLightIntensity);
  assert.ok(night.environmentIntensity < evening.environmentIntensity && evening.environmentIntensity < day.environmentIntensity);
  assert.ok(luminance(night.backgroundHex) < luminance(evening.backgroundHex));
  assert.ok(luminance(evening.backgroundHex) < luminance(day.backgroundHex));
});

test('night white/silver/skylight/warm architectural emissives stay within cyberpunk target budgets', () => {
  const { night } = NOCTURNE_LIGHTING_PRESETS;
  assert.ok(night.whiteLightEmissive >= 0.25 && night.whiteLightEmissive <= 0.40);
  assert.ok(night.silverLightEmissive >= 0.12 && night.silverLightEmissive <= 0.25);
  assert.ok(night.skylightEmissive >= 0.20 && night.skylightEmissive <= 0.35);
  assert.ok(night.lanternEmissive >= 0.25 && night.lanternEmissive <= 0.40);
  assert.ok(night.pathLightEmissive >= 0.35 && night.pathLightEmissive <= 0.55);
  assert.ok(night.cityTowerEmissive <= 0.60);
  assert.ok(night.arcologyEmissive <= 0.65);
});

test('purple and ultraviolet neon dominate secondary accents in evening and night modes', () => {
  const { day, evening, night } = NOCTURNE_LIGHTING_PRESETS;
  assert.ok(night.neonVioletEmissive > night.accentEmissive * 1.8);
  assert.ok(night.neonLavenderEmissive > night.accentEmissive * 1.6);
  assert.ok(evening.neonVioletEmissive > evening.accentEmissive * 1.5);
  assert.ok(night.neonVioletEmissive > evening.neonVioletEmissive);
  assert.ok(evening.neonVioletEmissive > day.neonVioletEmissive);
  assert.ok(night.skyBeamOpacity > evening.skyBeamOpacity && evening.skyBeamOpacity > day.skyBeamOpacity);
});

test('night fog uses deep violet-indigo hue rather than neutral grey-white', () => {
  const fog = NOCTURNE_LIGHTING_PRESETS.night.fogHex;
  const r = (fog >> 16) & 255;
  const g = (fog >> 8) & 255;
  const b = fog & 255;
  assert.ok(b > r && r > g, `Expected dark violet-indigo fog (b > r > g), got rgb(${r},${g},${b})`);
  assert.ok(luminance(fog) < 0.12, 'Expected dark night fog, not bright haze');
});

test('neutral terrain tint values remain intact across all three presets', () => {
  assert.equal(NOCTURNE_LIGHTING_PRESETS.day.terrainTintHex, 0xa0a0a0);
  assert.equal(NOCTURNE_LIGHTING_PRESETS.evening.terrainTintHex, 0x777777);
  assert.equal(NOCTURNE_LIGHTING_PRESETS.night.terrainTintHex, 0x494949);
});
