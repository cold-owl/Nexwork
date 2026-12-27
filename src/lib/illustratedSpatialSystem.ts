/**
 * Unified 2.5D Illustrated Spatial System.
 *
 * Pure TypeScript architecture module (zero React / Three.js / DOM imports)
 * coordinating visual tokens, depth layers, camera parallax, spring damping,
 * and 3D artifact mappings shared by BOTH the 2D illustrated HUD and real
 * cel-shaded 3D WebGL objects.
 */

import type { AcademyChamberId } from './academy';
import type { MasterplanDistrictId } from './nocturneMasterplan';

export type IllustratedThemeMode = 'light' | 'dark';

export interface IllustratedPalette {
  mode: IllustratedThemeMode;
  paper: string;
  paperAlt: string;
  paperInset: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  outline: string;
  outlineSoft: string;
  shadow: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  warmHighlight: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  /** RGB integer for Three.js cel-shaded ink outline */
  outlineHexInt: number;
  /** RGB integer for Three.js warm key light */
  keyLightHexInt: number;
  /** RGB integer for Three.js cool sky fill */
  fillLightHexInt: number;
  /** RGB integer for Three.js warm rim light */
  rimLightHexInt: number;
  /** 4-stop grayscale cel ramp values (0-255) for MeshToonMaterial */
  toonRampStops: readonly [number, number, number, number];
}

export const ILLUSTRATED_PALETTES: Record<IllustratedThemeMode, IllustratedPalette> = {
  light: {
    mode: 'light',
    paper: '#fbf6eb',
    paperAlt: '#f2e8d4',
    paperInset: '#efe2c7',
    ink: '#1e1a2e',
    inkSecondary: '#403954',
    inkMuted: '#685f7d',
    outline: '#221c33',
    outlineSoft: 'rgba(34, 28, 51, 0.24)',
    shadow: '#221c33',
    accent: '#4f46b8',
    accentStrong: '#3b3394',
    accentSoft: 'rgba(79, 70, 184, 0.13)',
    warmHighlight: '#d97736',
    success: '#1c6b53',
    successSoft: 'rgba(28, 107, 83, 0.14)',
    warning: '#9c5d12',
    warningSoft: 'rgba(217, 134, 34, 0.16)',
    danger: '#a13245',
    dangerSoft: 'rgba(161, 50, 69, 0.13)',
    outlineHexInt: 0x1e1930,
    keyLightHexInt: 0xfff3d8,
    fillLightHexInt: 0xc8daf7,
    rimLightHexInt: 0xffd29d,
    toonRampStops: [96, 152, 212, 255],
  },
  dark: {
    mode: 'dark',
    paper: '#23283d',
    paperAlt: '#1b1f31',
    paperInset: '#141726',
    ink: '#f5efe0',
    inkSecondary: '#d1cab9',
    inkMuted: '#9f99ad',
    outline: '#0d0f1a',
    outlineSoft: 'rgba(245, 239, 224, 0.18)',
    shadow: '#090b14',
    accent: '#8f9bff',
    accentStrong: '#6f7cf5',
    accentSoft: 'rgba(143, 155, 255, 0.18)',
    warmHighlight: '#f2a65a',
    success: '#63d1a4',
    successSoft: 'rgba(99, 209, 164, 0.16)',
    warning: '#f5be67',
    warningSoft: 'rgba(245, 190, 103, 0.16)',
    danger: '#f28294',
    dangerSoft: 'rgba(242, 130, 148, 0.16)',
    outlineHexInt: 0x0b0d17,
    keyLightHexInt: 0xfff0cf,
    fillLightHexInt: 0x7b98d9,
    rimLightHexInt: 0xffc68c,
    toonRampStops: [84, 144, 206, 255],
  },
};

export type SpatialDepthLayerId =
  | 'world-canvas'
  | 'ambient-scrim'
  | 'hud-stage'
  | 'hud-frame'
  | 'hud-3d-artifact'
  | 'hud-chrome'
  | 'hud-drawer'
  | 'hud-modal';

export const SPATIAL_DEPTH_LAYERS: Record<SpatialDepthLayerId, { zIndex: number; parallaxScale: number }> = {
  'world-canvas': { zIndex: 0, parallaxScale: 0 },
  'ambient-scrim': { zIndex: 10, parallaxScale: 0 },
  'hud-stage': { zIndex: 20, parallaxScale: 0.2 },
  'hud-frame': { zIndex: 22, parallaxScale: 0.4 },
  'hud-3d-artifact': { zIndex: 25, parallaxScale: 1.0 },
  'hud-chrome': { zIndex: 35, parallaxScale: 0.35 },
  'hud-drawer': { zIndex: 40, parallaxScale: 0 },
  'hud-modal': { zIndex: 50, parallaxScale: 0 },
};

export type IllustratedArtifactKind =
  | 'compass-folio'
  | 'grimoire-stack'
  | 'blueprint-maquette'
  | 'alchemical-terminal'
  | 'archive-shelf'
  | 'lecture-lectern'
  | 'quest-tablet'
  | 'forum-totem'
  | 'mentor-astrolabe'
  | 'trophy-laurel'
  | 'world-waystone';

export interface ChamberArtifactSpec {
  chamberId: AcademyChamberId;
  artifactKind: IllustratedArtifactKind;
  title: string;
  tagline: string;
  primaryColorHex: string;
  secondaryColorHex: string;
  accentColorHex: string;
  cameraDistance: number;
  cameraElevation: number;
  floatAmplitude: number;
  idleSpinSpeed: number;
  /** Default vertical offset so the 3D object rises out of its illustrated frame */
  framePopY: number;
}

export const ACADEMY_CHAMBER_ARTIFACTS: Record<AcademyChamberId, ChamberArtifactSpec> = {
  entrance: {
    chamberId: 'entrance',
    artifactKind: 'compass-folio',
    title: 'Grand Compass & Study Folio',
    tagline: 'Chart your personalized curriculum path',
    primaryColorHex: '#5a63c4',
    secondaryColorHex: '#e6b85c',
    accentColorHex: '#e07a5f',
    cameraDistance: 4.5,
    cameraElevation: 1.65,
    floatAmplitude: 0.06,
    idleSpinSpeed: 0.24,
    framePopY: 0.12,
  },
  languages: {
    chamberId: 'languages',
    artifactKind: 'grimoire-stack',
    title: 'Living Language Volumes',
    tagline: 'Layered syntax, idioms, and interactive walkthroughs',
    primaryColorHex: '#3f7fb8',
    secondaryColorHex: '#d97742',
    accentColorHex: '#5ca37d',
    cameraDistance: 4.3,
    cameraElevation: 1.5,
    floatAmplitude: 0.075,
    idleSpinSpeed: 0.28,
    framePopY: 0.14,
  },
  architecture: {
    chamberId: 'architecture',
    artifactKind: 'blueprint-maquette',
    title: 'Drafting Maquette & Dividers',
    tagline: 'Inspect system layers, boundaries, and trade-offs',
    primaryColorHex: '#4f7a9e',
    secondaryColorHex: '#d9a441',
    accentColorHex: '#6a9e8f',
    cameraDistance: 4.6,
    cameraElevation: 1.9,
    floatAmplitude: 0.045,
    idleSpinSpeed: 0.22,
    framePopY: 0.1,
  },
  labs: {
    chamberId: 'labs',
    artifactKind: 'alchemical-terminal',
    title: 'Coding Workbench & Flask',
    tagline: 'Experiment safely inside sandboxed execution labs',
    primaryColorHex: '#4a558c',
    secondaryColorHex: '#57b894',
    accentColorHex: '#f0a254',
    cameraDistance: 4.5,
    cameraElevation: 1.45,
    floatAmplitude: 0.065,
    idleSpinSpeed: 0.26,
    framePopY: 0.1,
  },
  library: {
    chamberId: 'library',
    artifactKind: 'archive-shelf',
    title: 'Archive Shelf & Lantern',
    tagline: 'Browse every concept, lesson, and pattern',
    primaryColorHex: '#9c6644',
    secondaryColorHex: '#e6b85c',
    accentColorHex: '#4d7c8a',
    cameraDistance: 4.5,
    cameraElevation: 1.35,
    floatAmplitude: 0.035,
    idleSpinSpeed: 0.2,
    framePopY: 0.08,
  },
  theatre: {
    chamberId: 'theatre',
    artifactKind: 'lecture-lectern',
    title: 'Amphitheatre Lectern',
    tagline: 'Watch real tutorials linked to your active track',
    primaryColorHex: '#b35c5c',
    secondaryColorHex: '#e3b85b',
    accentColorHex: '#547aa5',
    cameraDistance: 4.6,
    cameraElevation: 1.55,
    floatAmplitude: 0.045,
    idleSpinSpeed: 0.24,
    framePopY: 0.1,
  },
  assignments: {
    chamberId: 'assignments',
    artifactKind: 'quest-tablet',
    title: 'Quest Scroll & Wax Seal',
    tagline: 'Complete graded checkpoints to earn mastery',
    primaryColorHex: '#e3c898',
    secondaryColorHex: '#b8434e',
    accentColorHex: '#4b6b9e',
    cameraDistance: 4.2,
    cameraElevation: 1.65,
    floatAmplitude: 0.06,
    idleSpinSpeed: 0.25,
    framePopY: 0.12,
  },
  forum: {
    chamberId: 'forum',
    artifactKind: 'forum-totem',
    title: 'Guild Discussion Totem',
    tagline: 'Trade hints, solutions, and peer critiques',
    primaryColorHex: '#528b8e',
    secondaryColorHex: '#e89d58',
    accentColorHex: '#7d69b8',
    cameraDistance: 4.4,
    cameraElevation: 1.45,
    floatAmplitude: 0.07,
    idleSpinSpeed: 0.3,
    framePopY: 0.12,
  },
  mentor: {
    chamberId: 'mentor',
    artifactKind: 'mentor-astrolabe',
    title: 'Socratic Mentor Automaton',
    tagline: 'Guided hints, debugging, and line-by-line review',
    primaryColorHex: '#6c63b8',
    secondaryColorHex: '#f0b85d',
    accentColorHex: '#5ec2b0',
    cameraDistance: 4.3,
    cameraElevation: 1.4,
    floatAmplitude: 0.085,
    idleSpinSpeed: 0.34,
    framePopY: 0.16,
  },
  achievements: {
    chamberId: 'achievements',
    artifactKind: 'trophy-laurel',
    title: 'Craftsman Trophy & Laurel',
    tagline: 'Verified concept mastery from real submissions',
    primaryColorHex: '#e2a93b',
    secondaryColorHex: '#5c8a6d',
    accentColorHex: '#6864b5',
    cameraDistance: 4.3,
    cameraElevation: 1.4,
    floatAmplitude: 0.065,
    idleSpinSpeed: 0.32,
    framePopY: 0.12,
  },
};

export const DISTRICT_INK_ACCENTS: Record<MasterplanDistrictId, { light: string; dark: string; glyphLabel: string }> = {
  'central-nexus': { light: '#4f46b8', dark: '#98a4ff', glyphLabel: 'Hub' },
  'project-district': { light: '#1d7887', dark: '#5ad0de', glyphLabel: 'Build' },
  'task-court': { light: '#6448b5', dark: '#b49bff', glyphLabel: 'Tasks' },
  archive: { light: '#a36222', dark: '#f2b368', glyphLabel: 'Docs' },
  observatory: { light: '#2864a8', dark: '#7ab2f5', glyphLabel: 'Plans' },
  commons: { light: '#995c2d', dark: '#f2a866', glyphLabel: 'People' },
  frontier: { light: '#574bb0', dark: '#a99cff', glyphLabel: 'Arena' },
  exchange: { light: '#8c6918', dark: '#ebd07a', glyphLabel: 'Vault' },
  'the-academy': { light: '#3f51b5', dark: '#91a4ff', glyphLabel: 'Study' },
};

export const WORLD_WAYSTONE_ARTIFACT: ChamberArtifactSpec = {
  chamberId: 'entrance',
  artifactKind: 'world-waystone',
  title: 'NOCTURNE Waystone',
  tagline: 'Navigate districts, rooms, and workspaces',
  primaryColorHex: '#5a63c4',
  secondaryColorHex: '#e6b85c',
  accentColorHex: '#5bbf9f',
  cameraDistance: 4.1,
  cameraElevation: 1.35,
  floatAmplitude: 0.075,
  idleSpinSpeed: 0.36,
  framePopY: 0.12,
};

export interface ParallaxResult {
  x: number;
  y: number;
  rotateXDeg: number;
  rotateYDeg: number;
}

/**
 * Clamp normalized pointer coordinates [-1, 1] and compute subtle 2.5D parallax
 * shared between 2D illustrated frame shadows and 3D artifact camera offsets.
 */
export function computeParallaxOffset(params: {
  pointerX: number;
  pointerY: number;
  layer: SpatialDepthLayerId;
  maxShiftPx?: number;
  maxTiltDeg?: number;
  reducedMotion?: boolean;
}): ParallaxResult {
  if (params.reducedMotion) {
    return { x: 0, y: 0, rotateXDeg: 0, rotateYDeg: 0 };
  }
  const nx = Math.max(-1, Math.min(1, Number.isFinite(params.pointerX) ? params.pointerX : 0));
  const ny = Math.max(-1, Math.min(1, Number.isFinite(params.pointerY) ? params.pointerY : 0));
  const scale = SPATIAL_DEPTH_LAYERS[params.layer].parallaxScale;
  const maxShift = params.maxShiftPx ?? 10;
  const maxTilt = params.maxTiltDeg ?? 5;
  return {
    x: nx * maxShift * scale,
    y: ny * maxShift * scale,
    rotateXDeg: -ny * maxTilt * scale,
    rotateYDeg: nx * maxTilt * scale,
  };
}

/**
 * Frame-rate-independent exponential smoothing helper for 2.5D HUD & 3D artifact motion.
 */
export function dampValue(current: number, target: number, lambda: number, dtSeconds: number): number {
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dtSeconds) ? dtSeconds : 0));
  const k = 1 - Math.exp(-Math.max(0.01, lambda) * safeDt);
  return current + (target - current) * k;
}

/**
 * Returns layout mode metrics for the unified 2.5D spatial HUD so desktop and
 * mobile screens maintain legible illustrated framing without overflow.
 */
export function resolveIllustratedLayout(viewportWidth: number, viewportHeight: number): {
  isCompact: boolean;
  artifactSizePx: number;
  topBarHeightPx: number;
  stageMaxWidthPx: number;
} {
  const w = Math.max(320, Number.isFinite(viewportWidth) ? viewportWidth : 1280);
  const h = Math.max(480, Number.isFinite(viewportHeight) ? viewportHeight : 720);
  const isCompact = w < 768;
  const topBarHeightPx = isCompact ? 52 : 56;
  const artifactSizePx = isCompact
    ? Math.max(132, Math.min(180, Math.round(w * 0.42)))
    : Math.max(188, Math.min(248, Math.round(Math.min(w * 0.19, h * 0.28))));
  const stageMaxWidthPx = isCompact ? w : Math.min(1040, Math.round(w * 0.66));
  return { isCompact, artifactSizePx, topBarHeightPx, stageMaxWidthPx };
}

export function getChamberArtifactSpec(chamberId: AcademyChamberId): ChamberArtifactSpec {
  return ACADEMY_CHAMBER_ARTIFACTS[chamberId] ?? ACADEMY_CHAMBER_ARTIFACTS.entrance;
}

export function resolveArtifactForRoute(pathname: string): ChamberArtifactSpec {
  const p = pathname.toLowerCase();
  if (p.startsWith('/academy/languages')) return ACADEMY_CHAMBER_ARTIFACTS.languages;
  if (p.startsWith('/academy/architecture')) return ACADEMY_CHAMBER_ARTIFACTS.architecture;
  if (p.startsWith('/academy/labs')) return ACADEMY_CHAMBER_ARTIFACTS.labs;
  if (p.startsWith('/academy/library')) return ACADEMY_CHAMBER_ARTIFACTS.library;
  if (p.startsWith('/academy/theatre')) return ACADEMY_CHAMBER_ARTIFACTS.theatre;
  if (p.startsWith('/academy/assignments')) return ACADEMY_CHAMBER_ARTIFACTS.assignments;
  if (p.startsWith('/academy/forum')) return ACADEMY_CHAMBER_ARTIFACTS.forum;
  if (p.startsWith('/academy/mentor')) return ACADEMY_CHAMBER_ARTIFACTS.mentor;
  if (p.startsWith('/academy/achievements')) return ACADEMY_CHAMBER_ARTIFACTS.achievements;
  if (p.startsWith('/academy')) return ACADEMY_CHAMBER_ARTIFACTS.entrance;
  return WORLD_WAYSTONE_ARTIFACT;
}

/**
 * Generates an organic slightly-imperfect hand-inked SVG border path for
 * illustrated frames (deterministic from seed so SSR/CSR & renders never jitter).
 */
export function buildSketchRectPath(width: number, height: number, inset = 2, wobble = 1.6): string {
  const w = Math.max(16, width);
  const h = Math.max(16, height);
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  return [
    `M ${x0.toFixed(1)} ${(y0 + wobble * 0.6).toFixed(1)}`,
    `Q ${mx.toFixed(1)} ${(y0 - wobble * 0.7).toFixed(1)} ${x1.toFixed(1)} ${(y0 + wobble * 0.4).toFixed(1)}`,
    `Q ${(x1 + wobble * 0.6).toFixed(1)} ${my.toFixed(1)} ${(x1 - wobble * 0.4).toFixed(1)} ${y1.toFixed(1)}`,
    `Q ${mx.toFixed(1)} ${(y1 + wobble * 0.7).toFixed(1)} ${x0.toFixed(1)} ${(y1 - wobble * 0.5).toFixed(1)}`,
    `Q ${(x0 - wobble * 0.6).toFixed(1)} ${my.toFixed(1)} ${x0.toFixed(1)} ${(y0 + wobble * 0.6).toFixed(1)}`,
    'Z',
  ].join(' ');
}
