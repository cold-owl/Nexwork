/**
 * Draftwork NOCTURNE — Unified Art Direction Constitution.
 *
 * Single source of truth connecting the 2D UI/CSS design system, 2.5D illustrated
 * artifacts, and the 3D WebGL megacity. Pure TypeScript (zero DOM / React / Three.js
 * imports) so renderers, material libraries, lighting rigs, signage generators,
 * HUD components, and automated unit tests consume one coherent visual language.
 *
 * Visual Language: "Architectural Sketchbook & Painted Gouache"
 * - Daytime: Warm vellum paper, fountain-ink outlines, limestone/travertine/sage/mineral pigments.
 * - Evening: Golden-hour gouache, apricot horizon wash, warm lantern pools, violet-slate shadows.
 * - Night: Twilight ink, slate-indigo skies (never pure black), crisp chalk highlights, amber beacons.
 * - Primary shading model for architectural massing and interiors: stepped 4-band
 *   cel shading (`MeshToonMaterial`) with subtle gouache Canvas2D grain & ink linework.
 * - Restrained `MeshStandardMaterial` detail accents are allowed on close-up stone/metal
 *   thresholds, portal frames, and hardware with shared procedural maps. Never apply
 *   full-strength PBR to major silhouettes or broad facade masses.
 */

import {
  DISTRICT_INK_ACCENTS,
  ILLUSTRATED_PALETTES,
  type IllustratedPalette,
} from './illustratedSpatialSystem';
import type { MasterplanDistrictId } from './nocturneMasterplan';

export type NocturneTimeOfDay = 'day' | 'evening' | 'night';

export type NocturneMaterialFamilyId =
  | 'limestone'
  | 'travertine'
  | 'concrete'
  | 'slate-metal'
  | 'brass-bronze'
  | 'timber'
  | 'illustrated-glass'
  | 'foliage'
  | 'water'
  | 'paving'
  | 'lantern-glow'
  | 'district-accent'
  | 'signage-plaque';

export interface NocturneMaterialFamilySpec {
  id: NocturneMaterialFamilyId;
  label: string;
  shader: 'MeshToonMaterial' | 'MeshBasicMaterial' | 'ShaderMaterial';
  /** Maximum emissive intensity allowed in Day / Evening / Night */
  maxEmissive: { day: number; evening: number; night: number };
  /** Whether this family uses procedural Canvas2D gouache texture maps */
  textured: boolean;
  /** Target Canvas2D resolution budget (px) */
  textureSizePx: number;
  /** Notes governing roughness, transparency, or pooling discipline */
  rule: string;
}

export const NOCTURNE_MATERIAL_FAMILIES: Record<NocturneMaterialFamilyId, NocturneMaterialFamilySpec> = {
  limestone: {
    id: 'limestone',
    label: 'Warm Carved Limestone',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Shared coursed-block gouache map with subtle ink mortar joints; primary civic cladding.',
  },
  travertine: {
    id: 'travertine',
    label: 'Honed Honey Travertine',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Warm sand-tinted masonry for archives, plazas, and welcoming interior walls/counters.',
  },
  concrete: {
    id: 'concrete',
    label: 'Architectural Blue-Slate Concrete',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Cool neutral counterpoint to warm stone; grounds courts, bridges, and studio bases.',
  },
  'slate-metal': {
    id: 'slate-metal',
    label: 'Painted Architectural Metal',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Cel-shaded painted steel/titanium/anodized trim (no PBR metalness glare).',
  },
  'brass-bronze': {
    id: 'brass-bronze',
    label: 'Burnished Drafting Brass & Bronze',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Warm ochre/bronze accents uniting signage rivets, handrails, luminaires, and bezels.',
  },
  timber: {
    id: 'timber',
    label: 'Warm Joinery Timber',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Hand-ruled plank texture for commons canopies, stairs, desks, pinboard frames, and seating.',
  },
  'illustrated-glass': {
    id: 'illustrated-glass',
    label: 'Tinted Gouache Glazing',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Translucent cel-shaded panes (opacity 0.48–0.72, depthWrite: false) with crisp mullions.',
  },
  foliage: {
    id: 'foliage',
    label: 'Sage & Moss Canopy Foliage',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Muted botanical greens with subtle per-instance tint variation; never neon lime.',
  },
  water: {
    id: 'water',
    label: 'Painted Reflecting Water',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Hand-drawn ripple gouache strokes with restrained specular highlight rings.',
  },
  paving: {
    id: 'paving',
    label: 'Drafting Vellum Ground & Paving',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Low-contrast large-format ground wash avoiding noisy wallpaper tiling at overview altitude.',
  },
  'lantern-glow': {
    id: 'lantern-glow',
    label: 'Warm Lantern & Cove Glow',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0.25, evening: 0.72, night: 0.95 },
    textured: false,
    textureSizePx: 0,
    rule: 'Restrained parchment-amber practical fixtures; brightens meaningfully at dusk and night.',
  },
  'district-accent': {
    id: 'district-accent',
    label: 'Calibrated Mineral District Accent',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0.24, evening: 0.56, night: 0.78 },
    textured: false,
    textureSizePx: 0,
    rule: 'Derived strictly from DISTRICT_INK_ACCENTS; used sparingly on crowns, inlays, and portals.',
  },
  'signage-plaque': {
    id: 'signage-plaque',
    label: 'Vellum Inscription Signage Plaque',
    shader: 'MeshToonMaterial',
    maxEmissive: { day: 0.14, evening: 0.34, night: 0.52 },
    textured: true,
    textureSizePx: 1024,
    rule: 'Parchment base, fountain-ink frame, brass corner rivets, Archivo title + JetBrains Mono subtitle.',
  },
};

export interface NocturneLightingPreset {
  mode: NocturneTimeOfDay;
  uiTheme: IllustratedPalette['mode'];
  /** 4-stop toon cel ramp (0..255) shared by every MeshToonMaterial */
  toonRampStops: readonly [number, number, number, number];
  /** Sky dome & background palette */
  backgroundHex: number;
  fogHex: number;
  fogDensity: number;
  skyZenithHex: number;
  skyMidHex: number;
  skyHorizonHex: number;
  skyCloudShadowHex: number;
  skyHorizonTintHex: number;
  skyLightFlag: number;
  /** Ground wash shader colors */
  groundBaseHex: number;
  groundMidHex: number;
  groundDeepHex: number;
  /** 3-point + hemisphere studio rig */
  keyLightHex: number;
  keyLightIntensity: number;
  keyLightPos: readonly [number, number, number];
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  fillLightHex: number;
  fillLightIntensity: number;
  rimLightHex: number;
  rimLightIntensity: number;
  hubPointIntensity: number;
  environmentIntensity: number;
  exposure: number;
  /** Ink outline & world material calibration */
  inkOutlineHex: number;
  inkLineHex: number;
  inkLineOpacity: number;
  inkLineSoftHex: number;
  inkLineSoftOpacity: number;
  terrainTintHex: number;
  parkTurfTintHex: number;
  buildingAoOpacity: number;
  buildingAoTintHex: number;
  foliageTintHex: number;
  horizonRidgeHex: number;
  distantMonolithHex: number;
  waterTintHex: number;
  limestoneTintHex: number;
  travertineTintHex: number;
  sculptedStoneTintHex: number;
  satinAluminiumTintHex: number;
  cityTowerTintHex: number;
  cityTowerEmissive: number;
  arcologyTintHex: number;
  arcologyEmissive: number;
  lanternEmissive: number;
  whiteLightEmissive: number;
  pathLightEmissive: number;
  silverLightEmissive: number;
  skylightEmissive: number;
  accentEmissive: number;
  amberEmissive: number;
  transitPodEmissive: number;
  rippleEmissive: number;
}

export const NOCTURNE_LIGHTING_PRESETS: Record<NocturneTimeOfDay, NocturneLightingPreset> = {
  day: {
    mode: 'day',
    uiTheme: 'light',
    toonRampStops: ILLUSTRATED_PALETTES.light.toonRampStops,
    backgroundHex: 0x9ac4e6,
    fogHex: 0xefe7d6,
    fogDensity: 0.00016,
    skyZenithHex: 0x5c96cf,
    skyMidHex: 0x9ac4e6,
    skyHorizonHex: 0xefe7d6,
    skyCloudShadowHex: 0x86aacd,
    skyHorizonTintHex: 0x92a8c8,
    skyLightFlag: 1.0,
    groundBaseHex: 0xede5d3,
    groundMidHex: 0xe1d6be,
    groundDeepHex: 0xd5c8ac,
    keyLightHex: ILLUSTRATED_PALETTES.light.keyLightHexInt,
    keyLightIntensity: 2.04,
    keyLightPos: [76, 98, 58],
    hemiSkyHex: 0xeef5ff,
    hemiGroundHex: 0xa6977e,
    hemiIntensity: 1.08,
    fillLightHex: ILLUSTRATED_PALETTES.light.fillLightHexInt,
    fillLightIntensity: 0.56,
    rimLightHex: ILLUSTRATED_PALETTES.light.rimLightHexInt,
    rimLightIntensity: 0.68,
    hubPointIntensity: 4,
    environmentIntensity: 0.24,
    exposure: 1.03,
    inkOutlineHex: ILLUSTRATED_PALETTES.light.outlineHexInt,
    inkLineHex: 0x221c33,
    inkLineOpacity: 0.72,
    inkLineSoftHex: 0x2a233d,
    inkLineSoftOpacity: 0.36,
    terrainTintHex: 0xf2ebdc,
    parkTurfTintHex: 0xf0f5e6,
    buildingAoOpacity: 0.42,
    buildingAoTintHex: 0xffffff,
    foliageTintHex: 0x73ab77,
    horizonRidgeHex: 0x9ab0c7,
    distantMonolithHex: 0x96a8c0,
    waterTintHex: 0xffffff,
    limestoneTintHex: 0xffffff,
    travertineTintHex: 0xffffff,
    sculptedStoneTintHex: 0xe9dfd0,
    satinAluminiumTintHex: 0xd8dfe8,
    cityTowerTintHex: 0xffffff,
    cityTowerEmissive: 0.06,
    arcologyTintHex: 0xffffff,
    arcologyEmissive: 0.08,
    lanternEmissive: 0.2,
    whiteLightEmissive: 0.16,
    pathLightEmissive: 0.16,
    silverLightEmissive: 0.14,
    skylightEmissive: 0.2,
    accentEmissive: 0.2,
    amberEmissive: 0.2,
    transitPodEmissive: 0.1,
    rippleEmissive: 0.18,
  },
  evening: {
    mode: 'evening',
    uiTheme: 'light',
    toonRampStops: [90, 148, 210, 255],
    backgroundHex: 0xd99e85,
    fogHex: 0xe9c4ab,
    fogDensity: 0.00019,
    skyZenithHex: 0x566094,
    skyMidHex: 0xb0849c,
    skyHorizonHex: 0xf2c194,
    skyCloudShadowHex: 0x876c91,
    skyHorizonTintHex: 0xcf8c76,
    skyLightFlag: 0.56,
    groundBaseHex: 0xdcc5b0,
    groundMidHex: 0xcfb49c,
    groundDeepHex: 0xc2a38a,
    keyLightHex: 0xffc07d,
    keyLightIntensity: 1.88,
    keyLightPos: [-92, 38, 64],
    hemiSkyHex: 0xffe0c4,
    hemiGroundHex: 0x765e6b,
    hemiIntensity: 1.02,
    fillLightHex: 0x99a4d6,
    fillLightIntensity: 0.54,
    rimLightHex: 0xffaa75,
    rimLightIntensity: 0.88,
    hubPointIntensity: 9,
    environmentIntensity: 0.24,
    exposure: 1.06,
    inkOutlineHex: 0x231b30,
    inkLineHex: 0x231b30,
    inkLineOpacity: 0.78,
    inkLineSoftHex: 0x302642,
    inkLineSoftOpacity: 0.44,
    terrainTintHex: 0xd6bfa8,
    parkTurfTintHex: 0xc4bf99,
    buildingAoOpacity: 0.5,
    buildingAoTintHex: 0xffe0c4,
    foliageTintHex: 0x6c966b,
    horizonRidgeHex: 0x7d83ab,
    distantMonolithHex: 0x878aa6,
    waterTintHex: 0x79a4bd,
    limestoneTintHex: 0xfce7d2,
    travertineTintHex: 0xf0d6bc,
    sculptedStoneTintHex: 0xe0c8b4,
    satinAluminiumTintHex: 0xcbc4d6,
    cityTowerTintHex: 0xf0d9cb,
    cityTowerEmissive: 0.52,
    arcologyTintHex: 0xd8d1e3,
    arcologyEmissive: 0.56,
    lanternEmissive: 0.68,
    whiteLightEmissive: 0.56,
    pathLightEmissive: 0.48,
    silverLightEmissive: 0.32,
    skylightEmissive: 0.4,
    accentEmissive: 0.52,
    amberEmissive: 0.62,
    transitPodEmissive: 0.36,
    rippleEmissive: 0.38,
  },
  night: {
    mode: 'night',
    uiTheme: 'dark',
    toonRampStops: ILLUSTRATED_PALETTES.dark.toonRampStops,
    backgroundHex: 0x19233d,
    fogHex: 0x243154,
    fogDensity: 0.00023,
    skyZenithHex: 0x101830,
    skyMidHex: 0x1e2b4d,
    skyHorizonHex: 0x2e3f69,
    skyCloudShadowHex: 0x192442,
    skyHorizonTintHex: 0x42578a,
    skyLightFlag: 0.0,
    groundBaseHex: 0x283452,
    groundMidHex: 0x314063,
    groundDeepHex: 0x3b4d75,
    keyLightHex: 0xcfdfff,
    keyLightIntensity: 1.24,
    keyLightPos: [-52, 62, -44],
    hemiSkyHex: 0x8faae3,
    hemiGroundHex: 0x2d3857,
    hemiIntensity: 0.94,
    fillLightHex: ILLUSTRATED_PALETTES.dark.fillLightHexInt,
    fillLightIntensity: 0.48,
    rimLightHex: 0xa4bef5,
    rimLightIntensity: 0.92,
    hubPointIntensity: 11,
    environmentIntensity: 0.3,
    exposure: 1.12,
    inkOutlineHex: ILLUSTRATED_PALETTES.dark.outlineHexInt,
    inkLineHex: 0x0b0d17,
    inkLineOpacity: 0.88,
    inkLineSoftHex: 0x111524,
    inkLineSoftOpacity: 0.56,
    terrainTintHex: 0x3d4e6e,
    parkTurfTintHex: 0x4a636c,
    buildingAoOpacity: 0.64,
    buildingAoTintHex: 0x8899cc,
    foliageTintHex: 0x49756d,
    horizonRidgeHex: 0x2d3a57,
    distantMonolithHex: 0x3d4d6e,
    waterTintHex: 0x5282a8,
    limestoneTintHex: 0xa4afc9,
    travertineTintHex: 0x9c9eb8,
    sculptedStoneTintHex: 0x8f99b5,
    satinAluminiumTintHex: 0x8291b0,
    cityTowerTintHex: 0xa1acc7,
    cityTowerEmissive: 0.94,
    arcologyTintHex: 0x94a4c2,
    arcologyEmissive: 0.96,
    lanternEmissive: 0.92,
    whiteLightEmissive: 0.78,
    pathLightEmissive: 0.7,
    silverLightEmissive: 0.42,
    skylightEmissive: 0.52,
    accentEmissive: 0.72,
    amberEmissive: 0.82,
    transitPodEmissive: 0.54,
    rippleEmissive: 0.5,
  },
};

export interface DistrictArtProfile {
  id: MasterplanDistrictId;
  code: string;
  label: string;
  architecturalStyle: string;
  crownMotif: string;
  signageMotif: string;
  /** Mineral pigment accent shared by 2D HUD, signage stripe, and 3D inlays (light mode) */
  accentHexLight: string;
  /** High-contrast mineral pigment accent for Twilight Ink mode */
  accentHexDark: string;
  /** Subtle architectural roof/parapet tint giving aerial district legibility */
  roofTintHex: string;
  /** Interior wall tint complementing primary stone material */
  interiorAccentHex: string;
  /** Restrained mood hint for city lighting & environmental storytelling */
  lightingMood: string;
  /** Material palette keys referencing NocturneMaterialLibrary */
  materialRoles: {
    primary: 'limestone' | 'travertine' | 'basalt' | 'satinAluminium' | 'titanium' | 'gunmetal';
    secondary: 'limestone' | 'travertine' | 'basalt' | 'polishedConcrete' | 'texturedConcrete' | 'warmTimber' | 'gunmetal';
    trim: 'brushedSteel' | 'titanium' | 'gunmetal' | 'bronze' | 'darkBronzeFin' | 'anodizedAluminium';
    fin: 'gunmetal' | 'anodizedAluminium' | 'brushedSteel' | 'bronze' | 'darkBronzeFin' | 'warmTimber' | 'titanium';
    floor: 'travertine' | 'polishedConcrete' | 'warmTimber' | 'darkHardwood' | 'basalt';
    interiorWall: 'limestone' | 'travertine' | 'texturedConcrete' | 'compositePanel' | 'satinAluminium';
  };
  /** Signature material tint for Task Court stepped terraces or sub-wings */
  subWingHexes?: readonly string[];
}

export const DISTRICT_ART_DIRECTION: Record<MasterplanDistrictId, DistrictArtProfile> = {
  'central-nexus': {
    id: 'central-nexus',
    code: '01',
    label: 'Central Nexus',
    architecturalStyle: 'Civic Rotunda & Colonnade',
    crownMotif: 'Glazed skylight drum with brass halo ring',
    signageMotif: 'Waystone compass seal',
    accentHexLight: DISTRICT_INK_ACCENTS['central-nexus'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['central-nexus'].dark,
    roofTintHex: '#59539e',
    interiorAccentHex: '#4f46b8',
    lightingMood: 'Balanced civic daylight & warm colonnade lanterns',
    materialRoles: {
      primary: 'limestone',
      secondary: 'polishedConcrete',
      trim: 'titanium',
      fin: 'gunmetal',
      floor: 'travertine',
      interiorWall: 'limestone',
    },
  },
  'project-district': {
    id: 'project-district',
    code: '02',
    label: 'Project District',
    architecturalStyle: 'Cantilevered Atelier & Tower',
    crownMotif: 'Asymmetric studio penthouse & beacon spire',
    signageMotif: 'Drafting square rule',
    accentHexLight: DISTRICT_INK_ACCENTS['project-district'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['project-district'].dark,
    roofTintHex: '#2f6f7c',
    interiorAccentHex: '#1d7887',
    lightingMood: 'Crisp studio skylight wash with mineral teal accents',
    materialRoles: {
      primary: 'satinAluminium',
      secondary: 'texturedConcrete',
      trim: 'brushedSteel',
      fin: 'anodizedAluminium',
      floor: 'polishedConcrete',
      interiorWall: 'compositePanel',
    },
  },
  'task-court': {
    id: 'task-court',
    code: '03',
    label: 'Task Court',
    architecturalStyle: 'Stepped Workflow Courtyard',
    crownMotif: 'Four cascading status terrace pavilions',
    signageMotif: 'Stepped progression bar',
    accentHexLight: DISTRICT_INK_ACCENTS['task-court'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['task-court'].dark,
    roofTintHex: '#56478c',
    interiorAccentHex: '#6448b5',
    lightingMood: 'Clear cool-slate court with muted mineral terrace bands',
    materialRoles: {
      primary: 'basalt',
      secondary: 'texturedConcrete',
      trim: 'gunmetal',
      fin: 'brushedSteel',
      floor: 'polishedConcrete',
      interiorWall: 'texturedConcrete',
    },
    // Restrained mineral pigment progression (Slate → Cobalt → Iris → Sage)
    subWingHexes: ['#647087', '#3f68a8', '#6a58a8', '#3c7a62'],
  },
  archive: {
    id: 'archive',
    code: '04',
    label: 'The Archive',
    architecturalStyle: 'Clerestory Reading Vault',
    crownMotif: 'Long lantern clerestory monitor in bronze',
    signageMotif: 'Folio spine index',
    accentHexLight: DISTRICT_INK_ACCENTS.archive.light,
    accentHexDark: DISTRICT_INK_ACCENTS.archive.dark,
    roofTintHex: '#8d5d33',
    interiorAccentHex: '#a36222',
    lightingMood: 'Amber reading-room glow against honey travertine',
    materialRoles: {
      primary: 'travertine',
      secondary: 'limestone',
      trim: 'darkBronzeFin',
      fin: 'bronze',
      floor: 'warmTimber',
      interiorWall: 'travertine',
    },
  },
  observatory: {
    id: 'observatory',
    code: '05',
    label: 'Observatory',
    architecturalStyle: 'Panoramic Signal Tower',
    crownMotif: 'Glazed observation deck & slender brass spire',
    signageMotif: 'Armillary horizon ring',
    accentHexLight: DISTRICT_INK_ACCENTS.observatory.light,
    accentHexDark: DISTRICT_INK_ACCENTS.observatory.dark,
    roofTintHex: '#355f91',
    interiorAccentHex: '#2864a8',
    lightingMood: 'High-altitude sky clarity with cobalt horizon trim',
    materialRoles: {
      primary: 'titanium',
      secondary: 'limestone',
      trim: 'brushedSteel',
      fin: 'gunmetal',
      floor: 'polishedConcrete',
      interiorWall: 'satinAluminium',
    },
  },
  commons: {
    id: 'commons',
    code: '06',
    label: 'Commons',
    architecturalStyle: 'Timber Pavilion & Gathering Hall',
    crownMotif: 'Exposed slatted timber pergola clerestory',
    signageMotif: 'Double-arch gathering threshold',
    accentHexLight: DISTRICT_INK_ACCENTS.commons.light,
    accentHexDark: DISTRICT_INK_ACCENTS.commons.dark,
    roofTintHex: '#8f5934',
    interiorAccentHex: '#995c2d',
    lightingMood: 'Warm pendant pools over oak tables & theatre proscenium',
    materialRoles: {
      primary: 'limestone',
      secondary: 'warmTimber',
      trim: 'darkBronzeFin',
      fin: 'warmTimber',
      floor: 'darkHardwood',
      interiorWall: 'travertine',
    },
  },
  frontier: {
    id: 'frontier',
    code: '07',
    label: 'Frontier',
    architecturalStyle: 'Octagonal Arena Citadel',
    crownMotif: 'Faceted octagonal drum & beacon collar',
    signageMotif: 'Faceted crest shield',
    accentHexLight: DISTRICT_INK_ACCENTS.frontier.light,
    accentHexDark: DISTRICT_INK_ACCENTS.frontier.dark,
    roofTintHex: '#4f468a',
    interiorAccentHex: '#574bb0',
    lightingMood: 'Focused slate-indigo contrast with calm indigo rim',
    materialRoles: {
      primary: 'gunmetal',
      secondary: 'basalt',
      trim: 'anodizedAluminium',
      fin: 'titanium',
      floor: 'basalt',
      interiorWall: 'compositePanel',
    },
  },
  exchange: {
    id: 'exchange',
    code: '08',
    label: 'Exchange',
    architecturalStyle: 'Civic Vault & Ledger Hall',
    crownMotif: 'Crowned bronze-corniced lantern vault',
    signageMotif: 'Twin ledger bar rule',
    accentHexLight: DISTRICT_INK_ACCENTS.exchange.light,
    accentHexDark: DISTRICT_INK_ACCENTS.exchange.dark,
    roofTintHex: '#7d6229',
    interiorAccentHex: '#8c6918',
    lightingMood: 'Measured institutional warmth separating DP & Commerce wings',
    materialRoles: {
      primary: 'travertine',
      secondary: 'gunmetal',
      trim: 'bronze',
      fin: 'darkBronzeFin',
      floor: 'polishedConcrete',
      interiorWall: 'limestone',
    },
  },
  'the-academy': {
    id: 'the-academy',
    code: '09',
    label: 'The Academy',
    architecturalStyle: 'Collegiate Quad & Bell Tower',
    crownMotif: 'Tall glazed scholar lantern & timber louver tower',
    signageMotif: 'Open folio crest',
    accentHexLight: DISTRICT_INK_ACCENTS['the-academy'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['the-academy'].dark,
    roofTintHex: '#3e4e94',
    interiorAccentHex: '#3f51b5',
    lightingMood: 'Bright collegiate study halls with warm brass reading lamps',
    materialRoles: {
      primary: 'limestone',
      secondary: 'polishedConcrete',
      trim: 'brushedSteel',
      fin: 'warmTimber',
      floor: 'travertine',
      interiorWall: 'limestone',
    },
  },
};

export const ART_DIRECTION_TYPOGRAPHY = {
  displayFamily: '"Archivo", "Manrope", system-ui, sans-serif',
  bodyFamily: '"Manrope", system-ui, -apple-system, sans-serif',
  monoFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  signageTitleWeight: 700,
  signageSubtitleWeight: 600,
} as const;

export const SIGNAGE_PLAQUE_STYLE = {
  vellumTopHex: ILLUSTRATED_PALETTES.light.paper,
  vellumBottomHex: '#ede1c9',
  inkBorderHex: ILLUSTRATED_PALETTES.light.outline,
  inkTitleHex: ILLUSTRATED_PALETTES.light.ink,
  inkSubtitleHex: ILLUSTRATED_PALETTES.light.inkSecondary,
  rivetBrassHex: '#c9834b',
  rulingLineCss: 'rgba(34, 28, 51, 0.08)',
  defaultWidthPx: 1024,
  defaultHeightPx: 148,
} as const;

/** Unified CSS accent variables generated from the canonical district palette */
export function getDistrictAccentHex(
  districtId: MasterplanDistrictId,
  mode: 'light' | 'dark' = 'light',
): string {
  const profile = DISTRICT_ART_DIRECTION[districtId];
  return mode === 'dark' ? profile.accentHexDark : profile.accentHexLight;
}

/** Resolve restrained mineral accent hex from legacy short key */
export function resolveMineralAccentHex(
  key: 'cyan' | 'blue' | 'amber' | 'white' | 'violet',
  mode: 'light' | 'dark' = 'light',
): string {
  if (mode === 'dark') {
    switch (key) {
      case 'cyan': return '#5ad0de';
      case 'blue': return '#7ab2f5';
      case 'amber': return '#f2b368';
      case 'white': return '#f5efe0';
      case 'violet': return '#98a4ff';
    }
  }
  switch (key) {
    case 'cyan': return '#1d7887';
    case 'blue': return '#2864a8';
    case 'amber': return '#a36222';
    case 'white': return '#403954';
    case 'violet': return '#4f46b8';
  }
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((ch) => ch + ch).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function computeContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

export function rgbToHsl(hex: string): { h: number; s: number; l: number } {
  const [r0, g0, b0] = hexToRgb(hex);
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }
  return { h: h * 360, s, l };
}

/** Ensures architectural pigments stay calibrated rather than cyberpunk/neon */
export function isRestrainedMineralHex(hex: string): boolean {
  const { s, l } = rgbToHsl(hex);
  // Allow neutrals, deep mineral pigments, and soft chalk dark-mode accents; reject vivid neon
  return !(s > 0.9 && l > 0.45 && l < 0.75);
}

export const ALL_MASTERPLAN_DISTRICT_IDS: readonly MasterplanDistrictId[] = [
  'central-nexus',
  'project-district',
  'task-court',
  'archive',
  'observatory',
  'commons',
  'frontier',
  'exchange',
  'the-academy',
];
