import * as THREE from 'three';
import {
  NOCTURNE_LIGHTING_PRESETS,
  type NocturneTimeOfDay,
} from '../../../lib/nocturneArtDirection';

export type WorldTimeOfDay = NocturneTimeOfDay;

export interface WorldLightingTargets {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  hemi: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  hubPoint: THREE.PointLight;
  skyMaterial: THREE.ShaderMaterial;
  liquidFloorMaterial: THREE.ShaderMaterial;
  applyMasterplanTimeOfDay: (tod: WorldTimeOfDay) => void;
}

export interface WorldLightingScaleOptions {
  exposureScale?: number;
  environmentIntensityScale?: number;
}

export interface AppliedLightingState {
  targetRimIntensity: number;
  targetHubIntensity: number;
  effectiveExposure: number;
  effectiveEnvironmentIntensity: number;
}

/**
 * Applies unified physically based architectural lighting, fog, sky dome, and
 * ground palette directly from `NOCTURNE_LIGHTING_PRESETS` while preserving
 * tier-aware exposure and environment reflection scales.
 */
export function applyWorldLightingPreset(
  targets: WorldLightingTargets,
  tod: WorldTimeOfDay,
  drawDistance: 'near' | 'medium' | 'far',
  scales: WorldLightingScaleOptions = {},
): AppliedLightingState {
  const preset = NOCTURNE_LIGHTING_PRESETS[tod];
  const drawMult = drawDistance === 'near' ? 1.5 : drawDistance === 'medium' ? 1.15 : 1.0;
  const exposureScale = Number.isFinite(scales.exposureScale) ? (scales.exposureScale as number) : 1.0;
  const envScale = Number.isFinite(scales.environmentIntensityScale)
    ? (scales.environmentIntensityScale as number)
    : 1.0;

  if (targets.scene.background instanceof THREE.Color) {
    targets.scene.background.setHex(preset.backgroundHex);
  }
  if (targets.scene.fog instanceof THREE.FogExp2) {
    targets.scene.fog.color.setHex(preset.fogHex);
    targets.scene.fog.density = preset.fogDensity * drawMult;
  }

  const [keyX, keyY, keyZ] = preset.keyLightPos;

  const skyUniforms = targets.skyMaterial.uniforms;
  skyUniforms.uZenith.value.setHex(preset.skyZenithHex);
  skyUniforms.uMid.value.setHex(preset.skyMidHex);
  skyUniforms.uHorizon.value.setHex(preset.skyHorizonHex);
  skyUniforms.uElectricShadow.value.setHex(preset.skyCloudShadowHex);
  skyUniforms.uNeonViolet.value.setHex(preset.skyHorizonTintHex);
  skyUniforms.uIsLight.value = preset.skyLightFlag;
  if (skyUniforms.uSunDir?.value instanceof THREE.Vector3) {
    skyUniforms.uSunDir.value.set(keyX, keyY, keyZ).normalize();
  }
  if (skyUniforms.uMoodGlow?.value instanceof THREE.Color) {
    skyUniforms.uMoodGlow.value.setHex(preset.skyHorizonTintHex);
  }

  const floorUniforms = targets.liquidFloorMaterial.uniforms;
  floorUniforms.uBaseColor.value.setHex(preset.groundBaseHex);
  floorUniforms.uMidTone.value.setHex(preset.groundMidHex);
  floorUniforms.uDeepGlow.value.setHex(preset.groundDeepHex);
  floorUniforms.uHorizonColor.value.setHex(preset.skyHorizonHex);
  floorUniforms.uIsLight.value = preset.skyLightFlag;
  if (floorUniforms.uSunDir?.value instanceof THREE.Vector3) {
    floorUniforms.uSunDir.value.set(keyX, keyY, keyZ).normalize();
  }

  const effectiveEnvironmentIntensity = Math.max(0.25, Math.min(2.0, preset.environmentIntensity * envScale));
  const effectiveExposure = Math.max(0.75, Math.min(1.5, preset.exposure * exposureScale));
  targets.scene.environmentIntensity = effectiveEnvironmentIntensity;
  targets.renderer.toneMappingExposure = effectiveExposure;

  targets.hemi.color.setHex(preset.hemiSkyHex);
  targets.hemi.groundColor.setHex(preset.hemiGroundHex);
  targets.hemi.intensity = preset.hemiIntensity;

  targets.keyLight.color.setHex(preset.keyLightHex);
  targets.keyLight.intensity = preset.keyLightIntensity;
  targets.keyLight.position.set(keyX, keyY, keyZ);

  targets.fillLight.color.setHex(preset.fillLightHex);
  targets.fillLight.intensity = preset.fillLightIntensity;
  // Counter-balance fill light strictly opposite key azimuth for deep 3D architectural relief
  targets.fillLight.position.set(-keyX * 0.52, Math.max(36, keyY * 0.45), -keyZ * 0.48);

  targets.rimLight.color.setHex(preset.rimLightHex);
  targets.rimLight.intensity = preset.rimLightIntensity;
  targets.rimLight.position.set(-keyX * 0.65, 42, -keyZ * 0.72);

  targets.hubPoint.color.setHex(tod === 'evening' ? 0xffb36c : tod === 'night' ? 0x62b8ff : 0x56d0ff);
  targets.hubPoint.intensity = preset.hubPointIntensity;

  targets.applyMasterplanTimeOfDay(tod);

  return {
    targetRimIntensity: preset.rimLightIntensity,
    targetHubIntensity: preset.hubPointIntensity,
    effectiveExposure,
    effectiveEnvironmentIntensity,
  };
}
