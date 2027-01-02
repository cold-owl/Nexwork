/**
 * NOCTURNE — Stylized futuristic ground-skimming hover coupe.
 *
 * One local-player visual rig. It has no independent physics body, renderer,
 * scene, identity, networking presence, or collision world.
 *
 * Lighting architecture (zero dynamic PointLights, zero post-processing/bloom):
 *  - Procedural CanvasTexture layers for chassis-shaped underglow, radial halos,
 *    dual headlight cones, and minimalist first-person cockpit instrument ticks.
 *  - Color-derived neon triad driven strictly by `VehicleAppearance`
 *    (`emissiveColorHex` and `underglowColorHex`).
 *  - Exponentially damped drive-state machine (idle / cruise / accel / high-speed
 *    / boost / decel / reverse) eliminating flicker and abrupt intensity pops.
 */

import * as THREE from 'three';
import { VEHICLE_BOOST_SPEED_MPS, VEHICLE_MAX_SPEED_MPS } from '../../lib/nocturnePhysics';
import {
  DEFAULT_VEHICLE_APPEARANCE,
  sanitizeVehicleAppearance,
  type VehicleAppearance,
} from '../../lib/nocturneCustomization';

export type HoverVehicleDriveState =
  | 'idle'
  | 'cruise'
  | 'accel'
  | 'high-speed'
  | 'boost'
  | 'decel'
  | 'reverse';

export interface HoverVehicleUpdate {
  x: number;
  y: number;
  z: number;
  yaw: number;
  dtSec: number;
  speedMps: number;
  lateralSpeedMps: number;
  boost: boolean;
  braking?: boolean;
  reversing?: boolean;
  reducedMotion: boolean;
  /** Opt-in visual speed treatment; defaults on when omitted. */
  speedEffectsEnabled?: boolean;
  /** Visual-only raised surface height (m) so exterior hull & ground glows clear raised promenades without shifting the 1P cockpit camera eye. */
  surfaceOffsetY?: number;
}

export interface HoverVehicleDebugState {
  visible: boolean;
  bodyVisible: boolean;
  cockpitVisible: boolean;
  firstPersonMode: boolean;
  transitionProgress: number | null;
  transitionDirection: 'to-vehicle' | 'to-character' | null;
  driveState: HoverVehicleDriveState;
  smoothSpeed: number;
  smoothBoost: number;
  primaryNeonHex: string;
  underglowHex: string;
  textureCount: number;
}

export interface HoverVehicleRig {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  setBodyVisible(visible: boolean): void;
  setFirstPersonMode(enabled: boolean): void;
  setTransition(progress: number | null, direction: 'to-vehicle' | 'to-character' | null): void;
  setAppearance(appearance: Partial<VehicleAppearance>): void;
  getAppearance(): VehicleAppearance;
  getDebugState(): HoverVehicleDebugState;
  update(input: HoverVehicleUpdate): void;
  refreshAfterContextRestore?(): void;
  dispose(): void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/** Tapered hover-coupe silhouette underglow with bright perimeter ring and soft outer skirt. */
function createChassisUnderglowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.48;

  // Wide soft ambient bleed under the fuselage (tapered ellipse)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(0.72, 1.0);
  const outer = ctx.createRadialGradient(0, 0, 14, 0, 0, size * 0.46);
  outer.addColorStop(0.0, 'rgba(255,255,255,0.42)');
  outer.addColorStop(0.38, 'rgba(255,255,255,0.28)');
  outer.addColorStop(0.68, 'rgba(255,255,255,0.09)');
  outer.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Chassis-shaped tapered contour glow (nose at top of texture -> +Z in world after rotation)
  const drawHullPath = (scaleX: number, scaleY: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 102 * scaleY); // nose tip
    ctx.bezierCurveTo(
      cx + 52 * scaleX, cy - 88 * scaleY,
      cx + 68 * scaleX, cy - 28 * scaleY,
      cx + 68 * scaleX, cy + 28 * scaleY,
    );
    ctx.bezierCurveTo(
      cx + 68 * scaleX, cy + 72 * scaleY,
      cx + 54 * scaleX, cy + 90 * scaleY,
      cx + 38 * scaleX, cy + 96 * scaleY,
    );
    ctx.lineTo(cx - 38 * scaleX, cy + 96 * scaleY);
    ctx.bezierCurveTo(
      cx - 54 * scaleX, cy + 90 * scaleY,
      cx - 68 * scaleX, cy + 72 * scaleY,
      cx - 68 * scaleX, cy + 28 * scaleY,
    );
    ctx.bezierCurveTo(
      cx - 68 * scaleX, cy - 28 * scaleY,
      cx - 52 * scaleX, cy - 88 * scaleY,
      cx, cy - 102 * scaleY,
    );
    ctx.closePath();
  };

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  // Soft perimeter band matching chassis silhouette
  drawHullPath(1.04, 1.0);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 22;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Focused inner rim glow
  drawHullPath(0.96, 0.96);
  ctx.strokeStyle = 'rgba(255,255,255,0.48)';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Faint longitudinal keel wash
  const keelGrad = ctx.createLinearGradient(cx, cy - 86, cx, cy + 88);
  keelGrad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  keelGrad.addColorStop(0.22, 'rgba(255,255,255,0.22)');
  keelGrad.addColorStop(0.76, 'rgba(255,255,255,0.24)');
  keelGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  drawHullPath(0.82, 0.88);
  ctx.fillStyle = keelGrad;
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Smooth Gaussian radial energy falloff for halos, repulsor pools, and exhaust glow. */
function createRadialEnergyGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const r = size * 0.5;
  const grad = ctx.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.24)');
  grad.addColorStop(0.74, 'rgba(255,255,255,0.05)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Soft dual-beam forward headlight wash fading smoothly laterally and into distance. */
function createHeadlightConeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  // Top of canvas = far end (+Z), bottom = near bumper
  const drawBeam = (baseX: number, topX: number) => {
    const grad = ctx.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.68)');
    grad.addColorStop(0.28, 'rgba(255,255,255,0.34)');
    grad.addColorStop(0.68, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(baseX - 10, h);
    ctx.lineTo(topX - 38, 0);
    ctx.lineTo(topX + 38, 0);
    ctx.lineTo(baseX + 10, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  drawBeam(w * 0.30, w * 0.24);
  drawBeam(w * 0.70, w * 0.76);

  // Soft edge feather via radial vignette
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const maskX = ctx.createLinearGradient(0, 0, w, 0);
  maskX.addColorStop(0.0, 'rgba(255,255,255,0)');
  maskX.addColorStop(0.18, 'rgba(255,255,255,1)');
  maskX.addColorStop(0.82, 'rgba(255,255,255,1)');
  maskX.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskX;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Minimalist illuminated cockpit instrument scale and ticks (zero clutter). */
function createCockpitGaugeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  // Subtle framing hairlines
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(10, 14);
  ctx.lineTo(w - 10, 14);
  ctx.moveTo(10, 50);
  ctx.lineTo(w - 10, 50);
  ctx.stroke();

  // Segmented precision ticks along the speed axis
  const ticks = 24;
  for (let i = 0; i <= ticks; i++) {
    const x = 14 + (i / ticks) * (w - 28);
    const major = i % 4 === 0;
    const mid = i % 2 === 0;
    const top = major ? 17 : mid ? 22 : 25;
    const bot = major ? 47 : mid ? 42 : 39;
    ctx.strokeStyle = major ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.36)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bot);
    ctx.stroke();
  }

  // Left & right micro chevron brackets
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, 22);
  ctx.lineTo(3, 32);
  ctx.lineTo(8, 42);
  ctx.moveTo(w - 8, 22);
  ctx.lineTo(w - 3, 32);
  ctx.lineTo(w - 8, 42);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createHoverVehicle(): HoverVehicleRig {
  const root = new THREE.Group();
  root.name = 'local-player-hover-vehicle';

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'hover-vehicle-body-pivot';
  root.add(bodyPivot);

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'vehicle-fp-cockpit';
  cockpitGroup.visible = false;
  root.add(cockpitGroup);

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const textures: THREE.Texture[] = [];
  const material = <T extends THREE.Material>(value: T): T => {
    materials.push(value);
    return value;
  };
  const geometry = <T extends THREE.BufferGeometry>(value: T): T => {
    geometries.push(value);
    return value;
  };
  const trackTex = (tex: THREE.CanvasTexture | null): THREE.CanvasTexture | null => {
    if (tex) textures.push(tex);
    return tex;
  };

  // Reusable procedural glow/instrument textures (zero external network fetches)
  const chassisGlowTex = trackTex(createChassisUnderglowTexture());
  const radialGlowTex = trackTex(createRadialEnergyGlowTexture());
  const headlightConeTex = trackTex(createHeadlightConeTexture());
  const cockpitGaugeTex = trackTex(createCockpitGaugeTexture());

  // Color triad helper objects (reused across appearance updates & animation ticks)
  const cWhite = new THREE.Color(0xffffff);
  const cAmber = new THREE.Color(0xffcf6a);
  const cPrimary = new THREE.Color();
  const cUnderglow = new THREE.Color();
  const cCore = new THREE.Color();
  const cHalo = new THREE.Color();
  const cTailIdle = new THREE.Color(0xe02c4e);
  const cTailBrake = new THREE.Color(0xff7d5c);
  const cTailReverse = new THREE.Color(0xd9eeff);
  const cTmp = new THREE.Color();

  // Clearcoated aerospace PBR materials (no toon ramp or heavy ink shading)
  const hullMat = material(new THREE.MeshPhysicalMaterial({
    color: 0x1e2c42,
    metalness: 0.78,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  }));
  const trimMat = material(new THREE.MeshStandardMaterial({
    color: 0xc2d0e0,
    metalness: 0.88,
    roughness: 0.22,
    envMapIntensity: 1.35,
  }));
  const darkMat = material(new THREE.MeshStandardMaterial({
    color: 0x121926,
    metalness: 0.45,
    roughness: 0.48,
  }));
  const canopyMat = material(new THREE.MeshPhysicalMaterial({
    color: 0x0d2842,
    metalness: 0.12,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.52,
    envMapIntensity: 1.65,
    emissive: 0x0e3d59,
    emissiveIntensity: 0.18,
  }));
  // Primary emissive neon accents (decals, intake lips, outer side channel housings)
  const accentMat = material(new THREE.MeshStandardMaterial({
    color: 0x38c8f0,
    emissive: 0x22c8eb,
    emissiveIntensity: 0.62,
    metalness: 0.22,
    roughness: 0.18,
  }));
  // Hot LED inner core strips (side channels, underbody keel strips, cockpit edge lines)
  const neonCoreMat = material(new THREE.MeshBasicMaterial({
    color: 0xaef4ff,
    toneMapped: false,
  }));
  // Crisp inner repulsor ring & underglow channel
  const glowMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    toneMapped: false,
  }));
  // Soft additive outer repulsor rings & energy cones
  const repulsorConeMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  // Ground-hugging chassis-shaped underglow wash (outer + tighter core)
  const groundPoolMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    ...(chassisGlowTex ? { map: chassisGlowTex } : {}),
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const groundCoreMat = material(new THREE.MeshBasicMaterial({
    color: 0xaef4ff,
    ...(chassisGlowTex ? { map: chassisGlowTex } : {}),
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  // Radial ground pool beneath each of the 4 corner repulsors
  const repulsorPoolMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    ...(radialGlowTex ? { map: radialGlowTex } : {}),
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const boostGlowMat = material(new THREE.MeshBasicMaterial({
    color: 0xaef4ff,
    transparent: true,
    opacity: 0.90,
    depthWrite: false,
    toneMapped: false,
  }));
  const lampMat = material(new THREE.MeshBasicMaterial({
    color: 0xf4f9ff,
    toneMapped: false,
  }));
  const headlampHaloMat = material(new THREE.MeshBasicMaterial({
    color: 0xdff2ff,
    ...(radialGlowTex ? { map: radialGlowTex } : {}),
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  const tailMat = material(new THREE.MeshBasicMaterial({
    color: 0xe02c4e,
    toneMapped: false,
  }));
  const tailHaloMat = material(new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    ...(radialGlowTex ? { map: radialGlowTex } : {}),
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  const reversePipMat = material(new THREE.MeshBasicMaterial({
    color: 0xd9eeff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    toneMapped: false,
  }));
  const thrusterMat = material(new THREE.MeshStandardMaterial({
    color: 0x28c2eb,
    emissive: 0x38d6f5,
    emissiveIntensity: 0.72,
    metalness: 0.30,
    roughness: 0.18,
  }));
  const exhaustHaloMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    ...(radialGlowTex ? { map: radialGlowTex } : {}),
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  const beamMat = material(new THREE.MeshBasicMaterial({
    color: 0xdff2f5,
    ...(headlightConeTex ? { map: headlightConeTex } : {}),
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  const speedBarMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    toneMapped: false,
  }));
  const cockpitGaugeMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    ...(cockpitGaugeTex ? { map: cockpitGaugeTex } : {}),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  const cockpitAmbientMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D = bodyPivot,
    name?: string,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    if (name) mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Sculpted futuristic side-profile fuselage extruded laterally (X), rotated so +Z is forward.
  const chassisProfile = new THREE.Shape();
  chassisProfile.moveTo(-1.08, 0.24); // rear diffuser bottom
  chassisProfile.lineTo(1.42, 0.20);  // front splitter bottom
  chassisProfile.lineTo(1.88, 0.30);  // sharp front nose tip (+Z)
  chassisProfile.lineTo(1.68, 0.45);  // front hood bevel
  chassisProfile.lineTo(0.72, 0.58);  // windshield base
  chassisProfile.lineTo(-0.52, 0.60); // cabin beltline
  chassisProfile.lineTo(-1.14, 0.52); // rear deck tail (seats rear tail lightbar flush)
  chassisProfile.lineTo(-1.18, 0.34); // rear thruster transom (exposes twin nozzles)
  chassisProfile.closePath();

  const hullGeo = geometry(new THREE.ExtrudeGeometry(chassisProfile, {
    depth: 0.96,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
    curveSegments: 4,
  }));
  hullGeo.center();
  // Rotate profile X→+Z so nose faces +Z, width spans ±X.
  hullGeo.rotateY(-Math.PI / 2);
  const hull = addMesh(hullGeo, hullMat, bodyPivot, 'vehicle-main-hull');
  hull.position.set(0, 0.38, 0.30);

  // Lower splitter / carbon-slate keel anchoring the chassis above the hover cushion.
  const lowerKeel = addMesh(
    geometry(new THREE.BoxGeometry(1.12, 0.10, 2.75)),
    darkMat,
    bodyPivot,
    'vehicle-lower-keel',
  );
  lowerKeel.position.set(0, 0.19, 0.24);

  const frontSplitter = addMesh(
    geometry(new THREE.BoxGeometry(1.36, 0.05, 0.42)),
    darkMat,
    bodyPivot,
    'vehicle-front-splitter',
  );
  frontSplitter.position.set(0, 0.18, 1.72);

  // (A) Continuous underbody neon perimeter strips hugging the keel, front splitter, & rear diffuser.
  for (const side of [-1, 1] as const) {
    const underEdge = addMesh(
      geometry(new THREE.BoxGeometry(0.036, 0.022, 2.66)),
      neonCoreMat,
      bodyPivot,
      `vehicle-${side < 0 ? 'left' : 'right'}-underbody-strip`,
    );
    underEdge.position.set(side * 0.565, 0.146, 0.24);
    underEdge.castShadow = false;
    underEdge.receiveShadow = false;
  }
  const frontUnderStrip = addMesh(
    geometry(new THREE.BoxGeometry(1.18, 0.020, 0.034)),
    neonCoreMat,
    bodyPivot,
    'vehicle-front-underbody-strip',
  );
  frontUnderStrip.position.set(0, 0.156, 1.78);
  frontUnderStrip.castShadow = false;
  frontUnderStrip.receiveShadow = false;

  const rearUnderStrip = addMesh(
    geometry(new THREE.BoxGeometry(1.06, 0.022, 0.034)),
    neonCoreMat,
    bodyPivot,
    'vehicle-rear-underbody-strip',
  );
  rearUnderStrip.position.set(0, 0.152, -1.12);
  rearUnderStrip.castShadow = false;
  rearUnderStrip.receiveShadow = false;

  // Sculpted fastback glass cockpit canopy with crisp brushed-metal arch frame.
  const canopyProfile = new THREE.Shape();
  canopyProfile.moveTo(-0.88, 0.0);
  canopyProfile.lineTo(0.78, 0.0);
  canopyProfile.lineTo(0.18, 0.34);
  canopyProfile.lineTo(-0.54, 0.30);
  canopyProfile.closePath();
  const canopyGeo = geometry(new THREE.ExtrudeGeometry(canopyProfile, {
    depth: 0.72,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.04,
    bevelSegments: 2,
  }));
  canopyGeo.center();
  canopyGeo.rotateY(-Math.PI / 2);
  const canopy = addMesh(canopyGeo, canopyMat, bodyPivot, 'vehicle-cockpit-canopy');
  canopy.position.set(0, 0.72, -0.02);

  const canopySpine = addMesh(
    geometry(new THREE.BoxGeometry(0.10, 0.045, 0.96)),
    trimMat,
    bodyPivot,
    'vehicle-canopy-spine',
  );
  canopySpine.position.set(0, 0.89, -0.18);
  canopySpine.rotation.x = -0.08;

  const frontHoodCrease = addMesh(
    geometry(new THREE.BoxGeometry(0.32, 0.035, 0.94)),
    trimMat,
    bodyPivot,
    'vehicle-hood-ridge',
  );
  frontHoodCrease.position.set(0, 0.56, 1.18);
  frontHoodCrease.rotation.x = 0.16;

  // Cosmetic decal & propulsion accents (zero change to authoritative collision box)
  const decalCenter = addMesh(
    geometry(new THREE.BoxGeometry(0.18, 0.025, 1.38)),
    accentMat,
    bodyPivot,
    'vehicle-decal-center',
  );
  decalCenter.position.set(0, 0.59, 0.96);
  decalCenter.rotation.x = 0.14;

  const decalChevronL = addMesh(
    geometry(new THREE.BoxGeometry(0.36, 0.025, 0.14)),
    accentMat,
    bodyPivot,
    'vehicle-decal-chevron-l',
  );
  decalChevronL.position.set(-0.24, 0.58, 1.05);
  decalChevronL.rotation.y = 0.48;
  decalChevronL.rotation.x = 0.12;

  const decalChevronR = addMesh(
    geometry(new THREE.BoxGeometry(0.36, 0.025, 0.14)),
    accentMat,
    bodyPivot,
    'vehicle-decal-chevron-r',
  );
  decalChevronR.position.set(0.24, 0.58, 1.05);
  decalChevronR.rotation.y = -0.48;
  decalChevronR.rotation.x = 0.12;

  const decalSideBandL = addMesh(
    geometry(new THREE.BoxGeometry(0.03, 0.055, 1.92)),
    accentMat,
    bodyPivot,
    'vehicle-decal-side-l',
  );
  decalSideBandL.position.set(-0.56, 0.40, 0.24);

  const decalSideBandR = addMesh(
    geometry(new THREE.BoxGeometry(0.03, 0.055, 1.92)),
    accentMat,
    bodyPivot,
    'vehicle-decal-side-r',
  );
  decalSideBandR.position.set(0.56, 0.40, 0.24);

  const propulsionFinL = addMesh(
    geometry(new THREE.BoxGeometry(0.06, 0.30, 0.62)),
    trimMat,
    bodyPivot,
    'vehicle-propulsion-fin-l',
  );
  propulsionFinL.position.set(-0.54, 0.66, -0.78);
  propulsionFinL.rotation.z = 0.24;

  const propulsionFinR = addMesh(
    geometry(new THREE.BoxGeometry(0.06, 0.30, 0.62)),
    trimMat,
    bodyPivot,
    'vehicle-propulsion-fin-r',
  );
  propulsionFinR.position.set(0.54, 0.66, -0.78);
  propulsionFinR.rotation.z = -0.24;

  const quadVaneGroup = new THREE.Group();
  quadVaneGroup.name = 'vehicle-quad-vanes';
  for (const sx of [-1, 1]) {
    const vane = addMesh(
      geometry(new THREE.BoxGeometry(0.18, 0.04, 0.46)),
      accentMat,
      quadVaneGroup,
      `vehicle-vane-${sx > 0 ? 'r' : 'l'}`,
    );
    vane.position.set(sx * 0.64, 0.24, -0.68);
  }
  bodyPivot.add(quadVaneGroup);

  // (D) Front full-width DRL lightbar + recessed dual headlamps with soft additive halos (+Z nose).
  const frontLightbar = addMesh(
    geometry(new THREE.BoxGeometry(1.12, 0.036, 0.048)),
    lampMat,
    bodyPivot,
    'vehicle-front-lightbar',
  );
  frontLightbar.position.set(0, 0.34, 1.94);
  frontLightbar.castShadow = false;

  const frontDrlHalo = addMesh(
    geometry(new THREE.PlaneGeometry(1.62, 0.34)),
    headlampHaloMat,
    bodyPivot,
    'vehicle-front-drl-halo',
  );
  frontDrlHalo.position.set(0, 0.34, 1.972);
  frontDrlHalo.castShadow = false;
  frontDrlHalo.receiveShadow = false;

  // (E) Rear full-width brake/tail lightbar + wide soft additive halo + subtle center reverse pip (-Z stern).
  const rearTailBar = addMesh(
    geometry(new THREE.BoxGeometry(1.26, 0.044, 0.042)),
    tailMat,
    bodyPivot,
    'vehicle-rear-lightbar',
  );
  rearTailBar.position.set(0, 0.50, -1.32);
  rearTailBar.castShadow = false;

  const rearTailHalo = addMesh(
    geometry(new THREE.PlaneGeometry(2.18, 0.48)),
    tailHaloMat,
    bodyPivot,
    'vehicle-rear-lightbar-halo',
  );
  rearTailHalo.rotation.y = Math.PI;
  rearTailHalo.position.set(0, 0.50, -1.356);
  rearTailHalo.renderOrder = 2;
  rearTailHalo.castShadow = false;
  rearTailHalo.receiveShadow = false;

  const rearReversePip = addMesh(
    geometry(new THREE.BoxGeometry(0.24, 0.028, 0.048)),
    reversePipMat,
    bodyPivot,
    'vehicle-rear-reverse-pip',
  );
  rearReversePip.position.set(0, 0.50, -1.326);
  rearReversePip.castShadow = false;

  // Sleek low rear spoiler wing mounted on twin pylons for instant front/rear read.
  const spoilerBlade = addMesh(
    geometry(new THREE.BoxGeometry(1.66, 0.048, 0.30)),
    trimMat,
    bodyPivot,
    'vehicle-rear-spoiler',
  );
  spoilerBlade.position.set(0, 0.78, -1.26);
  spoilerBlade.rotation.x = -0.09;

  // Track corner repulsor rings/cores/pools for phase-shifted pulse animation
  const repulsorInnerRings: THREE.Mesh[] = [];
  const repulsorOuterRings: THREE.Mesh[] = [];
  const repulsorPools: THREE.Mesh[] = [];
  const repulsorPoolGeo = geometry(new THREE.PlaneGeometry(1.08, 1.08));
  repulsorPoolGeo.rotateX(-Math.PI / 2);

  const exhaustHaloGeo = geometry(new THREE.PlaneGeometry(0.88, 0.88));
  const headlampHaloGeo = geometry(new THREE.PlaneGeometry(0.68, 0.44));

  // Flanking aerodynamic side pontoons, continuous neon channels, intake slashes, thrusters, & 4 corner repulsors.
  for (const side of [-1, 1] as const) {
    const sideLabel = side < 0 ? 'left' : 'right';

    // Wide sculpted pontoon pod framing the waist & rear haunches.
    const pontoon = addMesh(
      geometry(new THREE.BoxGeometry(0.34, 0.24, 2.38)),
      trimMat,
      bodyPivot,
      `vehicle-${sideLabel}-pontoon`,
    );
    pontoon.position.set(side * 0.72, 0.33, -0.06);

    const pontoonTop = addMesh(
      geometry(new THREE.BoxGeometry(0.32, 0.07, 1.72)),
      hullMat,
      bodyPivot,
      `vehicle-${sideLabel}-pontoon-cap`,
    );
    pontoonTop.position.set(side * 0.71, 0.47, -0.22);

    // Front corner intake recess + bright illuminated lip + angled intake slash.
    const intakeLip = addMesh(
      geometry(new THREE.BoxGeometry(0.24, 0.085, 0.06)),
      accentMat,
      bodyPivot,
      `vehicle-${sideLabel}-intake-light`,
    );
    intakeLip.position.set(side * 0.72, 0.34, 1.14);
    intakeLip.castShadow = false;

    const intakeCore = addMesh(
      geometry(new THREE.BoxGeometry(0.18, 0.026, 0.068)),
      neonCoreMat,
      bodyPivot,
      `vehicle-${sideLabel}-intake-core`,
    );
    intakeCore.position.set(side * 0.72, 0.34, 1.146);
    intakeCore.castShadow = false;

    const intakeSlash = addMesh(
      geometry(new THREE.BoxGeometry(0.032, 0.11, 0.036)),
      neonCoreMat,
      bodyPivot,
      `vehicle-${sideLabel}-intake-slash`,
    );
    intakeSlash.position.set(side * 0.64, 0.24, 1.80);
    intakeSlash.rotation.z = side * -0.34;
    intakeSlash.castShadow = false;

    const winglet = addMesh(
      geometry(new THREE.BoxGeometry(0.06, 0.26, 0.54)),
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-spoiler-pylon`,
    );
    winglet.position.set(side * 0.62, 0.64, -1.18);
    winglet.rotation.x = 0.26;

    // (C) Continuous symmetrical upper & lower side neon channels bridging intake (z=+1.14) to rear transom (z=-1.24).
    const sideChannelUpper = addMesh(
      geometry(new THREE.BoxGeometry(0.038, 0.044, 2.38)),
      accentMat,
      bodyPivot,
      `vehicle-${sideLabel}-side-channel-upper`,
    );
    sideChannelUpper.position.set(side * 0.892, 0.355, -0.05);
    sideChannelUpper.castShadow = false;

    const sideChannelCore = addMesh(
      geometry(new THREE.BoxGeometry(0.022, 0.018, 2.36)),
      neonCoreMat,
      bodyPivot,
      `vehicle-${sideLabel}-side-light`,
    );
    sideChannelCore.position.set(side * 0.908, 0.355, -0.05);
    sideChannelCore.castShadow = false;

    const sideChannelLower = addMesh(
      geometry(new THREE.BoxGeometry(0.028, 0.022, 2.34)),
      glowMat,
      bodyPivot,
      `vehicle-${sideLabel}-side-channel-lower`,
    );
    sideChannelLower.position.set(side * 0.892, 0.232, -0.05);
    sideChannelLower.castShadow = false;

    // Swept horizontal stabilizer fin.
    const blade = addMesh(
      geometry(new THREE.BoxGeometry(0.18, 0.06, 0.96)),
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-stabilizer`,
    );
    blade.position.set(side * 0.92, 0.38, -0.78);
    blade.rotation.y = side * -0.14;

    // (E) Rear vector-thrust nacelle + separated ring + hot plasma core + soft additive exhaust halo.
    const nozzleGeo = geometry(new THREE.CylinderGeometry(0.165, 0.195, 0.44, 12, 1));
    nozzleGeo.rotateX(Math.PI / 2);
    const nozzle = addMesh(
      nozzleGeo,
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster`,
    );
    nozzle.position.set(side * 0.48, 0.40, -1.14);

    const ring = addMesh(
      geometry(new THREE.TorusGeometry(0.16, 0.032, 8, 16)),
      thrusterMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster-ring`,
    );
    ring.position.set(side * 0.48, 0.40, -1.36);

    const core = addMesh(
      geometry(new THREE.CircleGeometry(0.115, 14)),
      boostGlowMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster-core`,
    );
    // Face rear (-Z) so the glowing core is visible from the chase camera.
    core.rotation.y = Math.PI;
    core.position.set(side * 0.48, 0.40, -1.382);
    core.castShadow = false;

    const exhaustHalo = addMesh(
      exhaustHaloGeo,
      exhaustHaloMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster-halo`,
    );
    exhaustHalo.rotation.y = Math.PI;
    exhaustHalo.position.set(side * 0.48, 0.40, -1.402);
    exhaustHalo.renderOrder = 2;
    exhaustHalo.castShadow = false;
    exhaustHalo.receiveShadow = false;

    // (D) Recessed forward dual headlamp lens + soft forward halo (+Z).
    const headlamp = addMesh(
      geometry(new THREE.BoxGeometry(0.24, 0.056, 0.044)),
      lampMat,
      bodyPivot,
      `vehicle-${sideLabel}-headlamp`,
    );
    headlamp.position.set(side * 0.56, 0.35, 1.88);
    headlamp.castShadow = false;

    const headlampHalo = addMesh(
      headlampHaloGeo,
      headlampHaloMat,
      bodyPivot,
      `vehicle-${sideLabel}-headlamp-halo`,
    );
    headlampHalo.position.set(side * 0.56, 0.35, 1.915);
    headlampHalo.castShadow = false;
    headlampHalo.receiveShadow = false;

    // (B) Four corner hover-repulsor pads with inner ring, outer energy ring, plasma core, downward cone, & ground pool.
    for (const zOff of [0.88, -0.82] as const) {
      const tag = zOff > 0 ? 'front' : 'rear';
      const pad = addMesh(
        geometry(new THREE.CylinderGeometry(0.18, 0.21, 0.12, 12)),
        darkMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor`,
      );
      pad.position.set(side * 0.72, 0.16, zOff);

      const padCore = addMesh(
        geometry(new THREE.CircleGeometry(0.115, 14)),
        neonCoreMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor-core`,
      );
      padCore.rotation.x = Math.PI / 2;
      padCore.position.set(side * 0.72, 0.098, zOff);
      padCore.castShadow = false;

      const padInnerRing = addMesh(
        geometry(new THREE.TorusGeometry(0.148, 0.020, 6, 16)),
        glowMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor-glow`,
      );
      padInnerRing.rotation.x = Math.PI / 2;
      padInnerRing.position.set(side * 0.72, 0.095, zOff);
      padInnerRing.castShadow = false;
      repulsorInnerRings.push(padInnerRing);

      const padOuterRing = addMesh(
        geometry(new THREE.TorusGeometry(0.205, 0.015, 6, 18)),
        repulsorConeMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor-outer-ring`,
      );
      padOuterRing.rotation.x = Math.PI / 2;
      padOuterRing.position.set(side * 0.72, 0.088, zOff);
      padOuterRing.castShadow = false;
      repulsorOuterRings.push(padOuterRing);

      const padCone = addMesh(
        geometry(new THREE.CylinderGeometry(0.16, 0.26, 0.12, 12, 1, true)),
        repulsorConeMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor-cone`,
      );
      padCone.position.set(side * 0.72, 0.04, zOff);
      padCone.castShadow = false;
      padCone.receiveShadow = false;

      // Ground-projected circular glow pool directly beneath each repulsor on `root`
      const pool = addMesh(
        repulsorPoolGeo,
        repulsorPoolMat,
        root,
        `vehicle-${sideLabel}-${tag}-repulsor-pool`,
      );
      pool.position.set(side * 0.72, 0.036, zOff);
      pool.renderOrder = 1;
      pool.castShadow = false;
      pool.receiveShadow = false;
      repulsorPools.push(pool);
    }
  }

  // Subtle tapered dorsal shark-fin stabilizer along rear spine.
  const dorsal = addMesh(
    geometry(new THREE.BoxGeometry(0.09, 0.18, 0.64)),
    darkMat,
    bodyPivot,
    'vehicle-dorsal-fin',
  );
  dorsal.position.set(0, 0.74, -0.82);
  dorsal.rotation.x = -0.22;

  const dorsalLight = addMesh(
    geometry(new THREE.BoxGeometry(0.038, 0.028, 0.52)),
    neonCoreMat,
    bodyPivot,
    'vehicle-dorsal-light',
  );
  dorsalLight.position.set(0, 0.83, -0.80);
  dorsalLight.castShadow = false;

  // Soft forward dual-beam ground light wash (zero extra dynamic PointLights).
  // rotateY(Math.PI) maps canvas bottom (near bumper, v=0) to -Z car edge and wide fade (v=1) forward to +Z.
  const beamGeo = geometry(new THREE.PlaneGeometry(2.35, 5.4));
  beamGeo.rotateX(-Math.PI / 2);
  beamGeo.rotateY(Math.PI);
  const headlightWash = addMesh(beamGeo, beamMat, root, 'vehicle-headlight-wash');
  headlightWash.position.set(0, 0.030, 4.45);
  headlightWash.renderOrder = 1;
  headlightWash.castShadow = false;
  headlightWash.receiveShadow = false;

  // Nozzle-anchored twin layered energy trails (bright inner core + soft outer sheath) pointing aft (-Z).
  const trailMat = material(new THREE.MeshBasicMaterial({
    color: 0xaef4ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));
  const trailOuterMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  const trailGeo = geometry(new THREE.CylinderGeometry(0.095, 0.028, 1.15, 10, 1, true));
  trailGeo.rotateX(Math.PI / 2);
  trailGeo.translate(0, 0, -0.575);

  const trailOuterGeo = geometry(new THREE.CylinderGeometry(0.165, 0.055, 1.45, 10, 1, true));
  trailOuterGeo.rotateX(Math.PI / 2);
  trailOuterGeo.translate(0, 0, -0.725);

  const trails: THREE.Mesh[] = [];
  const trailOuters: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const trail = addMesh(
      trailGeo,
      trailMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-energy-trail' : 'vehicle-right-energy-trail',
    );
    trail.position.set(side * 0.48, 0.40, -1.36);
    trail.visible = false;
    trail.castShadow = false;
    trail.receiveShadow = false;
    trails.push(trail);

    const trailOuter = addMesh(
      trailOuterGeo,
      trailOuterMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-energy-trail-outer' : 'vehicle-right-energy-trail-outer',
    );
    trailOuter.position.set(side * 0.48, 0.40, -1.36);
    trailOuter.visible = false;
    trailOuter.castShadow = false;
    trailOuter.receiveShadow = false;
    trailOuters.push(trailOuter);
  }

  // (F) Dedicated first-person cockpit view rig (unobstructed view + subtle instrument illumination).
  // Eye sits near (0, 1.18, 0) looking forward along +Z.
  const fpHood = addMesh(
    geometry(new THREE.BoxGeometry(1.16, 0.10, 1.28)),
    hullMat,
    cockpitGroup,
    'vehicle-cockpit-hood',
  );
  fpHood.position.set(0, 0.68, 1.26);
  fpHood.rotation.x = 0.12;
  fpHood.castShadow = false;

  const fpHoodCrease = addMesh(
    geometry(new THREE.BoxGeometry(0.24, 0.03, 1.12)),
    trimMat,
    cockpitGroup,
    'vehicle-cockpit-hood-ridge',
  );
  fpHoodCrease.position.set(0, 0.74, 1.24);
  fpHoodCrease.rotation.x = 0.12;
  fpHoodCrease.castShadow = false;

  const fpDashCowl = addMesh(
    geometry(new THREE.BoxGeometry(1.26, 0.14, 0.40)),
    darkMat,
    cockpitGroup,
    'vehicle-cockpit-dash',
  );
  fpDashCowl.position.set(0, 0.80, 0.72);
  fpDashCowl.castShadow = false;

  // Minimalist illuminated dash gauge scale (procedural CanvasTexture ticks)
  const fpGaugePanel = addMesh(
    geometry(new THREE.PlaneGeometry(0.66, 0.075)),
    cockpitGaugeMat,
    cockpitGroup,
    'vehicle-cockpit-gauge-panel',
  );
  fpGaugePanel.position.set(0, 0.885, 0.625);
  fpGaugePanel.rotation.y = Math.PI;
  fpGaugePanel.rotation.x = -0.24;
  fpGaugePanel.castShadow = false;
  fpGaugePanel.receiveShadow = false;

  // Front interior ambient strip under windshield cowl
  const fpCowlStrip = addMesh(
    geometry(new THREE.BoxGeometry(1.16, 0.012, 0.022)),
    cockpitAmbientMat,
    cockpitGroup,
    'vehicle-cockpit-cowl-strip',
  );
  fpCowlStrip.position.set(0, 0.872, 0.88);
  fpCowlStrip.castShadow = false;

  const fpSpeedTrack = addMesh(
    geometry(new THREE.BoxGeometry(0.68, 0.018, 0.03)),
    darkMat,
    cockpitGroup,
    'vehicle-cockpit-speed-track',
  );
  fpSpeedTrack.position.set(0, 0.875, 0.60);
  fpSpeedTrack.castShadow = false;

  const fpSpeedBar = addMesh(
    geometry(new THREE.BoxGeometry(0.64, 0.014, 0.024)),
    speedBarMat,
    cockpitGroup,
    'vehicle-cockpit-speed-bar',
  );
  fpSpeedBar.position.set(0, 0.878, 0.592);
  fpSpeedBar.scale.set(0.05, 1, 1);
  fpSpeedBar.castShadow = false;

  for (const side of [-1, 1] as const) {
    const label = side < 0 ? 'left' : 'right';
    const pillar = addMesh(
      geometry(new THREE.BoxGeometry(0.045, 0.68, 0.06)),
      darkMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-pillar`,
    );
    pillar.position.set(side * 0.58, 1.14, 0.66);
    pillar.rotation.z = side * 0.22;
    pillar.rotation.x = -0.36;
    pillar.castShadow = false;

    // Delicate inner edge accent strip framing the A-pillar
    const pillarStrip = addMesh(
      geometry(new THREE.BoxGeometry(0.012, 0.62, 0.014)),
      cockpitAmbientMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-pillar-light`,
    );
    pillarStrip.position.set(side * 0.556, 1.13, 0.642);
    pillarStrip.rotation.z = side * 0.22;
    pillarStrip.rotation.x = -0.36;
    pillarStrip.castShadow = false;

    const fender = addMesh(
      geometry(new THREE.BoxGeometry(0.26, 0.08, 0.86)),
      trimMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-fender`,
    );
    fender.position.set(side * 0.68, 0.73, 1.18);
    fender.rotation.x = 0.09;
    fender.castShadow = false;

    const fenderGlow = addMesh(
      geometry(new THREE.BoxGeometry(0.036, 0.022, 0.68)),
      neonCoreMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-fender-light`,
    );
    fenderGlow.position.set(side * 0.70, 0.775, 1.28);
    fenderGlow.rotation.x = 0.09;
    fenderGlow.castShadow = false;
  }

  // Deterministic transformation energy cloud (zero post-processing dependencies).
  const particleCount = 28;
  const particlePositions = new Float32Array(particleCount * 3);
  const particleGeo = geometry(new THREE.BufferGeometry());
  particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  particleGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.78, 0), 2.2);
  const particleMat = material(new THREE.PointsMaterial({
    color: 0x74efff,
    size: 0.075,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  }));
  const energyFragments = new THREE.Points(particleGeo, particleMat);
  energyFragments.name = 'vehicle-transformation-energy-fragments';
  root.add(energyFragments);

  // (A) Layered chassis-shaped ground underglow projection (replaces flat circle disc).
  // rotateY(Math.PI) maps canvas top (narrow nose, v=1) to +Z forward.
  const underglowGeo = geometry(new THREE.PlaneGeometry(3.05, 4.65));
  underglowGeo.rotateX(-Math.PI / 2);
  underglowGeo.rotateY(Math.PI);
  const underglow = addMesh(underglowGeo, groundPoolMat, root, 'vehicle-underglow');
  underglow.position.set(0, 0.026, 0.14);
  underglow.renderOrder = 1;
  underglow.castShadow = false;
  underglow.receiveShadow = false;

  const underglowCoreGeo = geometry(new THREE.PlaneGeometry(2.15, 3.55));
  underglowCoreGeo.rotateX(-Math.PI / 2);
  underglowCoreGeo.rotateY(Math.PI);
  const underglowCore = addMesh(underglowCoreGeo, groundCoreMat, root, 'vehicle-underglow-core');
  underglowCore.position.set(0, 0.032, 0.16);
  underglowCore.renderOrder = 1;
  underglowCore.castShadow = false;
  underglowCore.receiveShadow = false;

  // Two low-cost translucent hull/canopy echoes create a restrained directional
  // speed smear without full-screen post-processing or extra render targets.
  const speedGhostNearMat = material(new THREE.MeshBasicMaterial({
    color: 0x83eaff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const speedGhostFarMat = material(new THREE.MeshBasicMaterial({
    color: 0x83eaff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const createSpeedAfterimage = (name: string, ghostMaterial: THREE.Material) => {
    const group = new THREE.Group();
    group.name = name;
    for (const sourceMesh of [hull, canopy]) {
      const ghostMesh = sourceMesh.clone();
      ghostMesh.name = name + '-' + sourceMesh.name;
      ghostMesh.material = ghostMaterial;
      ghostMesh.castShadow = false;
      ghostMesh.receiveShadow = false;
      ghostMesh.renderOrder = 3;
      group.add(ghostMesh);
    }
    group.visible = false;
    bodyPivot.add(group);
    return group;
  };
  const speedGhostNear = createSpeedAfterimage('vehicle-speed-afterimage-near', speedGhostNearMat);
  const speedGhostFar = createSpeedAfterimage('vehicle-speed-afterimage-far', speedGhostFarMat);

  // (H) Strict appearance binding deriving full neon triad from emissiveColorHex & underglowColorHex.
  let currentAppearance: VehicleAppearance = { ...DEFAULT_VEHICLE_APPEARANCE };
  const applyVehicleAppearance = (next: VehicleAppearance): void => {
    currentAppearance = next;
    cPrimary.setHex(next.emissiveColorHex);
    cUnderglow.setHex(next.underglowColorHex);
    cCore.copy(cPrimary).lerp(cWhite, 0.56);
    cHalo.copy(cUnderglow).lerp(cPrimary, 0.28);

    hullMat.color.setHex(next.bodyColorHex);
    trimMat.color.setHex(next.trimColorHex);
    canopyMat.color.setHex(next.canopyTintHex);
    canopyMat.emissive.setHex(next.canopyTintHex);

    accentMat.color.copy(cPrimary);
    accentMat.emissive.copy(cPrimary);
    neonCoreMat.color.copy(cCore);
    thrusterMat.color.copy(cPrimary);
    thrusterMat.emissive.copy(cPrimary);
    glowMat.color.copy(cUnderglow);
    repulsorConeMat.color.copy(cHalo);
    groundPoolMat.color.copy(cUnderglow);
    groundCoreMat.color.copy(cCore);
    repulsorPoolMat.color.copy(cHalo);
    boostGlowMat.color.copy(cCore);
    exhaustHaloMat.color.copy(cHalo);
    trailMat.color.copy(cCore);
    trailOuterMat.color.copy(cHalo);
    cockpitGaugeMat.color.copy(cPrimary);
    cockpitAmbientMat.color.copy(cHalo);
    particleMat.color.copy(cCore);
    speedGhostNearMat.color.copy(cCore);
    speedGhostFarMat.color.copy(cHalo);
    // Subtle headlamp tint respecting cool-white LED legibility with faint neon character
    cTmp.copy(cPrimary).lerp(cWhite, 0.80);
    headlampHaloMat.color.copy(cTmp);
    beamMat.color.copy(cTmp);

    decalCenter.visible = next.decalStyle === 'center-stripe';
    decalChevronL.visible = next.decalStyle === 'chevron';
    decalChevronR.visible = next.decalStyle === 'chevron';
    decalSideBandL.visible = next.decalStyle === 'side-band';
    decalSideBandR.visible = next.decalStyle === 'side-band';

    propulsionFinL.visible = next.propulsionStyle === 'vector-fin';
    propulsionFinR.visible = next.propulsionStyle === 'vector-fin';
    quadVaneGroup.visible = next.propulsionStyle === 'quad-vane';
  };
  applyVehicleAppearance(currentAppearance);

  // (G) Exponentially damped runtime lighting state (zero abrupt flicker)
  let elapsed = 0;
  let disposed = false;
  let transitionProgress: number | null = null;
  let transitionDirection: 'to-vehicle' | 'to-character' | null = null;
  let cameraAllowsBody = true;
  let firstPersonMode = false;

  let prevSpeedMps = 0;
  let smoothSpeed = 0;
  let smoothBoost = 0;
  let smoothBrake = 0;
  let smoothReverse = 0;
  let smoothAccel = 0;
  let currentDriveState: HoverVehicleDriveState = 'idle';

  const syncBodyVisibility = () => {
    const transitionAllowsVehicle =
      transitionProgress === null || !transitionDirection
        ? true
        : transitionDirection === 'to-vehicle'
          ? transitionProgress >= 0.5
          : transitionProgress <= 0.5;
    const showExterior = cameraAllowsBody && !firstPersonMode && transitionAllowsVehicle;
    const showCockpit = firstPersonMode && transitionAllowsVehicle;
    bodyPivot.visible = showExterior;
    underglow.visible = showExterior;
    underglowCore.visible = showExterior;
    for (let i = 0; i < repulsorPools.length; i++) {
      repulsorPools[i].visible = showExterior;
    }
    headlightWash.visible = showExterior || showCockpit;
    cockpitGroup.visible = showCockpit;
  };

  return {
    root,
    setVisible(visible) {
      root.visible = visible;
    },
    setBodyVisible(visible) {
      cameraAllowsBody = visible;
      syncBodyVisibility();
    },
    setFirstPersonMode(enabled) {
      firstPersonMode = enabled;
      syncBodyVisibility();
    },
    setTransition(progress, direction) {
      transitionProgress = progress === null ? null : clamp(progress, 0, 1);
      transitionDirection = direction;
      syncBodyVisibility();
      particleMat.opacity =
        transitionProgress === null || !transitionDirection
          ? 0
          : Math.sin(Math.PI * transitionProgress) * 0.92;
    },
    setAppearance(appearance) {
      if (disposed) return;
      const clean = sanitizeVehicleAppearance({ ...currentAppearance, ...appearance });
      applyVehicleAppearance(clean);
    },
    getAppearance: () => ({ ...currentAppearance }),
    getDebugState() {
      return {
        visible: root.visible,
        bodyVisible: bodyPivot.visible,
        cockpitVisible: cockpitGroup.visible,
        firstPersonMode,
        transitionProgress,
        transitionDirection,
        driveState: currentDriveState,
        smoothSpeed: Math.round(smoothSpeed * 1000) / 1000,
        smoothBoost: Math.round(smoothBoost * 1000) / 1000,
        primaryNeonHex: `#${cPrimary.getHexString()}`,
        underglowHex: `#${cUnderglow.getHexString()}`,
        textureCount: textures.length,
      };
    },
    update(input) {
      if (disposed) return;
      const dt = Number.isFinite(input.dtSec) ? Math.max(0, Math.min(0.1, input.dtSec)) : 0;
      elapsed += input.reducedMotion ? 0 : dt;

      const absSpeed = Math.abs(input.speedMps);
      const speedTarget = clamp(absSpeed / VEHICLE_MAX_SPEED_MPS, 0, 1.4);
      const boostRatio = clamp(absSpeed / VEHICLE_BOOST_SPEED_MPS, 0, 1);
      const driftRatio = clamp(input.lateralSpeedMps / 12, -1, 1);
      const speedEffectsEnabled = input.speedEffectsEnabled !== false && !input.reducedMotion;
      const speedEffectRatio = speedEffectsEnabled
        ? clamp((absSpeed - 4) / (VEHICLE_BOOST_SPEED_MPS - 4), 0, 1)
        : 0;

      // Exponentially damped state signals (instant on dt=0 first render via reasonable response)
      const rawAccel = dt > 1e-4 ? clamp((absSpeed - prevSpeedMps) / (dt * 18), -1, 1) : 0;
      prevSpeedMps = absSpeed;
      smoothSpeed = dt > 0 ? damp(smoothSpeed, speedTarget, 7.5, dt) : speedTarget;
      smoothBoost = dt > 0 ? damp(smoothBoost, input.boost ? 1 : 0, 8.5, dt) : input.boost ? 1 : 0;
      smoothBrake = dt > 0 ? damp(smoothBrake, input.braking ? 1 : 0, 12.0, dt) : input.braking ? 1 : 0;
      smoothReverse = dt > 0 ? damp(smoothReverse, input.reversing ? 1 : 0, 10.0, dt) : input.reversing ? 1 : 0;
      smoothAccel = dt > 0 ? damp(smoothAccel, rawAccel, 6.0, dt) : 0;

      if (input.reversing) {
        currentDriveState = 'reverse';
      } else if (input.boost) {
        currentDriveState = 'boost';
      } else if (input.braking || smoothAccel < -0.22) {
        currentDriveState = 'decel';
      } else if (speedTarget > 0.85) {
        currentDriveState = 'high-speed';
      } else if (smoothAccel > 0.22) {
        currentDriveState = 'accel';
      } else if (speedTarget > 0.06) {
        currentDriveState = 'cruise';
      } else {
        currentDriveState = 'idle';
      }

      // Subtle continuous breathing pulse at idle/cruise (zero random flicker)
      const breath = input.reducedMotion ? 0 : Math.sin(elapsed * 2.6) * 0.045;
      const energyLevel = clamp(smoothSpeed * 0.85 + smoothBoost * 0.65 + Math.max(0, smoothAccel) * 0.18, 0, 1.6);

      bodyPivot.scale.set(1, 1, 1 + speedEffectRatio * 0.045);
      const trailDirection = input.reversing ? 1 : -1;
      const trailDistance = 0.18 + speedEffectRatio * 0.10;
      speedGhostNear.position.z = trailDirection * trailDistance;
      speedGhostFar.position.z = trailDirection * (trailDistance + 0.24 + speedEffectRatio * 0.10);
      speedGhostNear.scale.z = 1 + speedEffectRatio * 0.08;
      speedGhostFar.scale.z = 1 + speedEffectRatio * 0.12;
      speedGhostNear.visible = speedEffectRatio > 0.05;
      speedGhostFar.visible = speedEffectRatio > 0.18;
      speedGhostNearMat.opacity = speedEffectRatio * 0.085;
      speedGhostFarMat.opacity = speedEffectRatio * 0.045;

      const surfOffY = Number.isFinite(input.surfaceOffsetY) ? Math.max(0, input.surfaceOffsetY ?? 0) : 0;
      root.position.set(input.x, input.y, input.z);
      root.rotation.y = input.yaw;
      bodyPivot.position.y = surfOffY + (input.reducedMotion ? 0.105 : 0.105 + Math.sin(elapsed * 5.0) * 0.022);
      bodyPivot.rotation.z = input.reducedMotion ? 0 : -driftRatio * 0.16;
      bodyPivot.rotation.x = input.reducedMotion ? 0 : -smoothSpeed * 0.024;
      underglow.position.y = surfOffY + 0.026;
      underglowCore.position.y = surfOffY + 0.032;
      headlightWash.position.y = surfOffY + 0.030;
      for (let i = 0; i < repulsorPools.length; i++) {
        repulsorPools[i].position.y = surfOffY + 0.036;
      }

      // (F) Cockpit subtly banks & tracks damped speed/boost smoothly on the diegetic gauge.
      cockpitGroup.position.y = input.reducedMotion ? 0 : Math.sin(elapsed * 5.0) * 0.008;
      cockpitGroup.rotation.z = input.reducedMotion ? 0 : -driftRatio * 0.05;
      fpSpeedBar.scale.set(Math.max(0.05, boostRatio), 1, 1);
      // The boost state is a discrete control cue: illuminate amber on the
      // activation frame while retaining the damped fade-out after boost releases.
      speedBarMat.color.copy(cPrimary).lerp(cAmber, input.boost ? 1 : smoothBoost * 0.92);
      cockpitGaugeMat.opacity = 0.52 + smoothSpeed * 0.24 + smoothBoost * 0.18 + breath * 0.4;
      cockpitAmbientMat.opacity = 0.20 + smoothSpeed * 0.18 + smoothBoost * 0.16 + breath * 0.35;

      if (transitionProgress !== null && transitionDirection) {
        for (let i = 0; i < particleCount; i++) {
          const t = i / particleCount;
          const angle = t * Math.PI * 2 + (input.reducedMotion ? 0 : elapsed * (transitionDirection === 'to-vehicle' ? 2.8 : -2.8));
          const gather = transitionDirection === 'to-vehicle' ? 1 - transitionProgress : transitionProgress;
          const radius = 0.18 + gather * (0.86 + (i % 4) * 0.08);
          const offset = i * 3;
          particlePositions[offset] = Math.cos(angle) * radius;
          particlePositions[offset + 1] = 0.78 + Math.sin(angle * 1.7) * radius * 0.42;
          particlePositions[offset + 2] = Math.sin(angle) * radius * 1.25;
        }
        particleGeo.attributes.position.needsUpdate = true;
      }

      // (A) Ground-projected chassis underglow scales subtly with speed & boost
      groundPoolMat.opacity = clamp(0.48 + smoothSpeed * 0.22 + smoothBoost * 0.20 + breath * 0.5, 0.34, 0.88);
      groundCoreMat.opacity = clamp(0.34 + smoothSpeed * 0.20 + smoothBoost * 0.22 + breath * 0.4, 0.24, 0.78);
      underglow.scale.set(1 + smoothBoost * 0.06, 1, 1 + smoothSpeed * 0.04 + smoothBoost * 0.06);

      // (B) Phase-shifted repulsor pulse (smooth harmonic, zero flicker)
      glowMat.opacity = clamp(0.62 + smoothSpeed * 0.24 + smoothBoost * 0.18 + breath, 0.45, 1.0);
      repulsorConeMat.opacity = clamp(0.22 + smoothSpeed * 0.12 + smoothBoost * 0.18 + breath * 0.4, 0.14, 0.56);
      repulsorPoolMat.opacity = clamp(0.50 + smoothSpeed * 0.20 + smoothBoost * 0.24 + breath * 0.5, 0.36, 0.90);
      for (let i = 0; i < repulsorInnerRings.length; i++) {
        const phase = input.reducedMotion ? 0 : Math.sin(elapsed * 3.6 + i * 0.85);
        const sInner = 1.0 + phase * 0.03 + smoothBoost * 0.06;
        const sOuter = 1.0 + phase * 0.055 + smoothSpeed * 0.04 + smoothBoost * 0.10;
        repulsorInnerRings[i].scale.set(sInner, sInner, 1);
        repulsorOuterRings[i].scale.set(sOuter, sOuter, 1);
        repulsorPools[i].scale.set(1 + phase * 0.04 + smoothBoost * 0.14, 1, 1 + phase * 0.04 + smoothBoost * 0.14);
      }

      // (C) Continuous side neon channels & emissive accents breathe with drive energy
      accentMat.emissiveIntensity = 0.56 + smoothSpeed * 0.44 + smoothBoost * 0.54 + breath;
      cTmp.copy(cCore).lerp(cWhite, smoothBoost * 0.35);
      neonCoreMat.color.copy(cTmp);

      // (D) Headlights & dual-beam ground wash
      headlampHaloMat.opacity = clamp(0.56 + smoothSpeed * 0.16 + smoothBoost * 0.14 + breath * 0.3, 0.44, 0.88);
      beamMat.opacity = clamp(0.26 + smoothSpeed * 0.10 + smoothBoost * 0.10, 0.20, 0.48);

      // (E) Rear lightbar smoothly shifts between tail & brake, subtle reverse pip fades smoothly
      tailMat.color.copy(cTailIdle).lerp(cTailBrake, clamp(smoothBrake * 0.9 + (smoothAccel < -0.35 ? 0.35 : 0), 0, 1));
      tailHaloMat.color.copy(tailMat.color);
      tailHaloMat.opacity = clamp(0.50 + smoothBrake * 0.40 + (smoothAccel < -0.3 ? 0.12 : 0), 0.38, 0.94);
      reversePipMat.color.copy(cTailReverse);
      reversePipMat.opacity = smoothReverse * 0.92;

      // (E) Thruster core, halo, and twin layered trails react smoothly to speed & boost
      const trailActive = !input.reducedMotion && (smoothSpeed > 0.04 || smoothBoost > 0.04);
      const trailLenCore = 0.26 + smoothSpeed * 1.15 + smoothBoost * 0.95;
      const trailLenOuter = 0.32 + smoothSpeed * 1.28 + smoothBoost * 1.18;
      for (let i = 0; i < trails.length; i++) {
        trails[i].visible = trailActive;
        trails[i].scale.set(1 + smoothBoost * 0.18, 1 + smoothBoost * 0.18, trailLenCore);
        trailOuters[i].visible = trailActive;
        trailOuters[i].scale.set(1 + smoothBoost * 0.28, 1 + smoothBoost * 0.28, trailLenOuter);
      }
      cTmp.copy(cCore).lerp(cWhite, smoothBoost * 0.45);
      trailMat.color.copy(cTmp);
      trailMat.opacity = trailActive ? clamp(0.18 + smoothSpeed * 0.38 + smoothBoost * 0.34, 0, 0.90) : 0;
      trailOuterMat.color.copy(cHalo);
      trailOuterMat.opacity = trailActive ? clamp(0.10 + smoothSpeed * 0.20 + smoothBoost * 0.22, 0, 0.56) : 0;

      thrusterMat.emissiveIntensity = 0.72 + energyLevel * 1.2;
      boostGlowMat.color.copy(cCore).lerp(cWhite, smoothBoost * 0.42);
      exhaustHaloMat.opacity = clamp(0.50 + smoothSpeed * 0.26 + smoothBoost * 0.30 + breath * 0.5, 0.38, 0.94);
      canopyMat.emissiveIntensity = 0.24 + smoothSpeed * 0.16 + smoothBoost * 0.10;
    },
    refreshAfterContextRestore() {
      if (disposed) return;
      for (const tex of textures) {
        tex.needsUpdate = true;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      root.clear();
    },
  };
}
