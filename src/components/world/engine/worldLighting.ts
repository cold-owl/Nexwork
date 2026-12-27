import * as THREE from 'three';

export type WorldTimeOfDay = 'day' | 'evening' | 'night';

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

export interface AppliedLightingState {
  targetRimIntensity: number;
  targetHubIntensity: number;
}

/**
 * Applies unified 3-point cel-shaded lighting, fog, sky dome, and courtyard
 * ground palette for Day (vellum sketchbook), Evening, or Night (twilight ink).
 */
export function applyWorldLightingPreset(
  targets: WorldLightingTargets,
  tod: WorldTimeOfDay,
  drawDistance: 'near' | 'medium' | 'far',
): AppliedLightingState {
  const isDay = tod === 'day';
  const isNight = tod === 'night';
  const bg = isDay ? 0x9bc4e6 : isNight ? 0x1b2238 : 0xdfa98c;
  const fog = isDay ? 0xefe6d2 : isNight ? 0x26304f : 0xe8cbb8;
  const drawMult = drawDistance === 'near' ? 1.55 : drawDistance === 'medium' ? 1.15 : 1.0;

  if (targets.scene.background instanceof THREE.Color) {
    targets.scene.background.setHex(bg);
  }
  if (targets.scene.fog instanceof THREE.FogExp2) {
    targets.scene.fog.color.setHex(fog);
    targets.scene.fog.density = (isDay ? 0.00018 : isNight ? 0.00026 : 0.00022) * drawMult;
  }

  const lightFlag = isDay ? 1.0 : isNight ? 0.0 : 0.6;
  const skyUniforms = targets.skyMaterial.uniforms;
  skyUniforms.uZenith.value.setHex(isDay ? 0x6ca4d9 : isNight ? 0x121930 : 0x6a6e9c);
  skyUniforms.uMid.value.setHex(isDay ? 0x9bc4e6 : isNight ? 0x202b47 : 0xb88ea3);
  skyUniforms.uHorizon.value.setHex(isDay ? 0xf2e8d4 : isNight ? 0x324066 : 0xf2c9a2);
  skyUniforms.uElectricShadow.value.setHex(isDay ? 0x8cb0d1 : isNight ? 0x1c2640 : 0x917899);
  skyUniforms.uNeonViolet.value.setHex(isDay ? 0x87a8c9 : isNight ? 0x455887 : 0xc79282);
  skyUniforms.uIsLight.value = lightFlag;

  const floorUniforms = targets.liquidFloorMaterial.uniforms;
  floorUniforms.uBaseColor.value.setHex(isDay ? 0xede4d1 : isNight ? 0x29324a : 0xdccab8);
  floorUniforms.uMidTone.value.setHex(isDay ? 0xe0d5bd : isNight ? 0x323d59 : 0xcfb9a5);
  floorUniforms.uDeepGlow.value.setHex(isDay ? 0xd4c7ab : isNight ? 0x3c4a6b : 0xc2ab97);
  floorUniforms.uHorizonColor.value.setHex(isDay ? 0xf2e8d4 : isNight ? 0x324066 : 0xf2c9a2);
  floorUniforms.uIsLight.value = lightFlag;

  targets.scene.environmentIntensity = 0.25;
  targets.renderer.toneMappingExposure = 1.0;

  targets.hemi.color.setHex(isDay ? 0xf0f6ff : isNight ? 0x8ea8db : 0xffe4cc);
  targets.hemi.groundColor.setHex(isDay ? 0x9e927c : isNight ? 0x2c344d : 0x73626b);
  targets.hemi.intensity = isDay ? 1.05 : isNight ? 0.85 : 0.98;

  targets.keyLight.color.setHex(isDay ? 0xfff5db : isNight ? 0xd4e2ff : 0xffd2a1);
  targets.keyLight.intensity = isDay ? 1.95 : isNight ? 1.15 : 1.75;
  targets.keyLight.position.set(isDay ? 72 : 48, isDay ? 98 : 54, isDay ? 56 : 42);

  targets.fillLight.color.setHex(isDay ? 0xcde2f7 : 0x8ea8db);
  targets.fillLight.intensity = isDay ? 0.55 : isNight ? 0.42 : 0.48;

  const targetRimIntensity = isDay ? 0.65 : isNight ? 0.85 : 0.8;
  const targetHubIntensity = isDay ? 4 : isNight ? 10 : 8;
  targets.rimLight.color.setHex(isDay ? 0xffdfa8 : isNight ? 0x99b3f0 : 0xffb380);
  targets.rimLight.intensity = targetRimIntensity;
  targets.hubPoint.intensity = targetHubIntensity;

  targets.applyMasterplanTimeOfDay(tod);

  return { targetRimIntensity, targetHubIntensity };
}
