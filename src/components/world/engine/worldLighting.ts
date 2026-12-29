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
  const bg = isDay ? 0x9ac6e8 : isNight ? 0x19233d : 0xd99e85;
  const fog = isDay ? 0xede5d3 : isNight ? 0x243154 : 0xe9c4ab;
  const drawMult = drawDistance === 'near' ? 1.5 : drawDistance === 'medium' ? 1.15 : 1.0;

  if (targets.scene.background instanceof THREE.Color) {
    targets.scene.background.setHex(bg);
  }
  if (targets.scene.fog instanceof THREE.FogExp2) {
    targets.scene.fog.color.setHex(fog);
    targets.scene.fog.density = (isDay ? 0.00017 : isNight ? 0.00024 : 0.00020) * drawMult;
  }

  const lightFlag = isDay ? 1.0 : isNight ? 0.0 : 0.56;
  const keyX = isDay ? 76 : isNight ? -52 : -92;
  const keyY = isDay ? 96 : isNight ? 62 : 38;
  const keyZ = isDay ? 58 : isNight ? -44 : 64;

  const skyUniforms = targets.skyMaterial.uniforms;
  skyUniforms.uZenith.value.setHex(isDay ? 0x5f9bd6 : isNight ? 0x101830 : 0x5a6399);
  skyUniforms.uMid.value.setHex(isDay ? 0x9ac6e8 : isNight ? 0x1e2b4d : 0xb5869f);
  skyUniforms.uHorizon.value.setHex(isDay ? 0xede5d3 : isNight ? 0x2e3f69 : 0xf4c396);
  skyUniforms.uElectricShadow.value.setHex(isDay ? 0x84aacf : isNight ? 0x192442 : 0x8c7096);
  skyUniforms.uNeonViolet.value.setHex(isDay ? 0x7fa3c9 : isNight ? 0x42578a : 0xd48e79);
  skyUniforms.uIsLight.value = lightFlag;
  if (skyUniforms.uSunDir?.value instanceof THREE.Vector3) {
    skyUniforms.uSunDir.value.set(keyX, keyY, keyZ).normalize();
  }

  const floorUniforms = targets.liquidFloorMaterial.uniforms;
  floorUniforms.uBaseColor.value.setHex(isDay ? 0xede4d1 : isNight ? 0x283452 : 0xdcc5b0);
  floorUniforms.uMidTone.value.setHex(isDay ? 0xe0d5bd : isNight ? 0x314063 : 0xcfb49c);
  floorUniforms.uDeepGlow.value.setHex(isDay ? 0xd4c7ab : isNight ? 0x3b4d75 : 0xc2a38a);
  floorUniforms.uHorizonColor.value.setHex(isDay ? 0xede5d3 : isNight ? 0x2e3f69 : 0xf4c396);
  floorUniforms.uIsLight.value = lightFlag;

  targets.scene.environmentIntensity = isDay ? 0.28 : isNight ? 0.34 : 0.26;
  targets.renderer.toneMappingExposure = isDay ? 1.03 : isNight ? 1.12 : 1.06;

  targets.hemi.color.setHex(isDay ? 0xeef5ff : isNight ? 0x8faae3 : 0xffe0c4);
  targets.hemi.groundColor.setHex(isDay ? 0xa3957d : isNight ? 0x2d3857 : 0x78606d);
  targets.hemi.intensity = isDay ? 1.08 : isNight ? 0.92 : 1.02;

  targets.keyLight.color.setHex(isDay ? 0xfff3d4 : isNight ? 0xcfdfff : 0xffbe7a);
  targets.keyLight.intensity = isDay ? 2.02 : isNight ? 1.22 : 1.88;
  targets.keyLight.position.set(keyX, keyY, keyZ);

  targets.fillLight.color.setHex(isDay ? 0xc8e0f7 : isNight ? 0x89a6de : 0x99a4d6);
  targets.fillLight.intensity = isDay ? 0.56 : isNight ? 0.48 : 0.54;

  const targetRimIntensity = isDay ? 0.68 : isNight ? 0.92 : 0.88;
  const targetHubIntensity = isDay ? 4 : isNight ? 11 : 9;
  targets.rimLight.color.setHex(isDay ? 0xffdfa8 : isNight ? 0xa4bef5 : 0xffaa75);
  targets.rimLight.intensity = targetRimIntensity;
  targets.hubPoint.intensity = targetHubIntensity;

  targets.applyMasterplanTimeOfDay(tod);

  return { targetRimIntensity, targetHubIntensity };
}
