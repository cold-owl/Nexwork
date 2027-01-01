/**
 * Draftwork NOCTURNE — Unified Art Direction Constitution.
 *
 * Single source of truth connecting the 2D UI/CSS design system, 2.5D illustrated
 * artifacts, and the 3D WebGL megacity. Pure TypeScript (zero DOM / React / Three.js
 * imports) so renderers, material libraries, lighting rigs, signage generators,
 * HUD components, and automated unit tests consume one coherent visual language.
 *
 * Visual Language: "Next-Generation Sci-Fi Megacity (PBR)"
 * - Primary shading: Physically based `MeshStandardMaterial` and `MeshPhysicalMaterial`
 *   with crisp reflections, calibrated roughness/metalness contrast, clearcoat glazing,
 *   and ACES Filmic tone mapping paired with procedural studio/sky environment lighting.
 * - Palette: Deep graphite, titanium silver, cool metallic grey, midnight blue,
 *   architectural white, and reflective glass blues.
 * - Accents: Restrained electric cyan, controlled violet, and warm architectural amber.
 * - Daytime: High-altitude crisp blue-steel daylight with sunlit titanium highlights.
 * - Evening: Cinematic cobalt-to-amber dusk with glowing curtain walls and transit rails.
 * - Night: Midnight sapphire sci-fi nocturne (never pure black) with cool lunar rim light.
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
  shader: 'MeshStandardMaterial' | 'MeshPhysicalMaterial' | 'MeshBasicMaterial' | 'ShaderMaterial';
  /** Maximum emissive intensity allowed in Day / Evening / Night */
  maxEmissive: { day: number; evening: number; night: number };
  /** Whether this family uses procedural PBR Canvas2D texture maps */
  textured: boolean;
  /** Target Canvas2D resolution budget (px) */
  textureSizePx: number;
  /** Notes governing roughness, metalness, clearcoat, or pooling discipline */
  rule: string;
}

export const NOCTURNE_MATERIAL_FAMILIES: Record<NocturneMaterialFamilyId, NocturneMaterialFamilySpec> = {
  limestone: {
    id: 'limestone',
    label: 'Satin Architectural White Composite',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Precision machined composite facade panels with micro-seams and balanced satin roughness.',
  },
  travertine: {
    id: 'travertine',
    label: 'Brushed Titanium Silver Cladding',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Cool brushed metallic silver cladding catching grazing sky and horizon reflections.',
  },
  concrete: {
    id: 'concrete',
    label: 'Deep Graphite Architectural Concrete',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'High-density slate/graphite structural concrete grounding towers, decks, and plazas.',
  },
  'slate-metal': {
    id: 'slate-metal',
    label: 'Aerospace Titanium & Brushed Steel',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'High-metalness structural alloys (0.78–0.90) with crisp specular roll-off (roughness 0.22–0.34).',
  },
  'brass-bronze': {
    id: 'brass-bronze',
    label: 'Anodized Champagne Bronze',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Warm precision metal trim for archive fins, handrails, luminaires, and beacon bezels.',
  },
  timber: {
    id: 'timber',
    label: 'Acoustic Architectural Timber',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Refined warm slatted wood accenting biophilic interiors, commons, and seating.',
  },
  'illustrated-glass': {
    id: 'illustrated-glass',
    label: 'Reflective Curtain-Wall Glass',
    shader: 'MeshPhysicalMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Clearcoated architectural blue-slate glazing (ior 1.52, clearcoat 1.0, depthWrite: false).',
  },
  foliage: {
    id: 'foliage',
    label: 'Integrated Vertical-Garden Foliage',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Rich emerald, cypress, and pine tones contrasting naturally against titanium and glass.',
  },
  water: {
    id: 'water',
    label: 'Deep Reflective Urban Water',
    shader: 'MeshPhysicalMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0.12 },
    textured: true,
    textureSizePx: 256,
    rule: 'Clearcoated deep sapphire-steel water reflecting sky gradients and canal light bands.',
  },
  paving: {
    id: 'paving',
    label: 'Honed Basalt & Slate Plaza Deck',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Low-glare engineered slate paving with precision drainage seams and subtle wet sheen.',
  },
  'lantern-glow': {
    id: 'lantern-glow',
    label: 'Architectural Linear & Cove Lighting',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0.55, evening: 0.95, night: 1.35 },
    textured: false,
    textureSizePx: 0,
    rule: 'Clean recessed architectural warm-amber & cool-white LED strips intensifying at dusk/night.',
  },
  'district-accent': {
    id: 'district-accent',
    label: 'Controlled Holographic District Accent',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0.58, evening: 1.05, night: 1.4 },
    textured: false,
    textureSizePx: 0,
    rule: 'Restrained electric cyan, violet, cobalt, and amber accents on crowns, bridges, and portals.',
  },
  'signage-plaque': {
    id: 'signage-plaque',
    label: 'Smoked Glass Holographic Signage',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0.48, evening: 0.78, night: 1.05 },
    textured: true,
    textureSizePx: 1024,
    rule: 'Smoked obsidian glass substrate, titanium frame, cyan accent rule, crisp white display type.',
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
    backgroundHex: 0x6ca4d9,
    fogHex: 0xc2daf0,
    fogDensity: 0.00021,
    skyZenithHex: 0x23599c,
    skyMidHex: 0x649fd6,
    skyHorizonHex: 0xdcebf7,
    skyCloudShadowHex: 0x7ba3c9,
    skyHorizonTintHex: 0x99c4eb,
    skyLightFlag: 1.0,
    groundBaseHex: 0x6c7582,
    groundMidHex: 0x5c6572,
    groundDeepHex: 0x4b535f,
    keyLightHex: 0xfff7ea,
    keyLightIntensity: 2.75,
    keyLightPos: [104, 126, 72],
    hemiSkyHex: 0xc2e0fc,
    hemiGroundHex: 0x5c708a,
    hemiIntensity: 1.28,
    fillLightHex: 0xa2c8f0,
    fillLightIntensity: 0.94,
    rimLightHex: 0x92ddff,
    rimLightIntensity: 1.02,
    hubPointIntensity: 12,
    environmentIntensity: 1.02,
    exposure: 1.1,
    inkOutlineHex: 0x18263b,
    inkLineHex: 0x5e82b0,
    inkLineOpacity: 0.1,
    inkLineSoftHex: 0x486790,
    inkLineSoftOpacity: 0.04,
    terrainTintHex: 0xa69c8e,
    parkTurfTintHex: 0x448f68,
    buildingAoOpacity: 0.48,
    buildingAoTintHex: 0x0e192c,
    foliageTintHex: 0x39855e,
    horizonRidgeHex: 0x7392b8,
    distantMonolithHex: 0x6583a8,
    waterTintHex: 0x4da6e0,
    limestoneTintHex: 0xdce6f2,
    travertineTintHex: 0xc6d4e6,
    sculptedStoneTintHex: 0x6b7f99,
    satinAluminiumTintHex: 0xd4d2cd,
    cityTowerTintHex: 0xffffff,
    cityTowerEmissive: 0.1,
    arcologyTintHex: 0xf4f6f8,
    arcologyEmissive: 0.12,
    lanternEmissive: 0.36,
    whiteLightEmissive: 0.4,
    pathLightEmissive: 0.36,
    silverLightEmissive: 0.3,
    skylightEmissive: 0.44,
    accentEmissive: 0.4,
    amberEmissive: 0.38,
    transitPodEmissive: 0.28,
    rippleEmissive: 0.36,
  },
  evening: {
    mode: 'evening',
    uiTheme: 'light',
    toonRampStops: [90, 148, 210, 255],
    backgroundHex: 0x262e59,
    fogHex: 0x5b547a,
    fogDensity: 0.00032,
    skyZenithHex: 0x0e1a3d,
    skyMidHex: 0x34417a,
    skyHorizonHex: 0xe08e5a,
    skyCloudShadowHex: 0x474275,
    skyHorizonTintHex: 0xd98052,
    skyLightFlag: 0.52,
    groundBaseHex: 0x1e253b,
    groundMidHex: 0x181f33,
    groundDeepHex: 0x111729,
    keyLightHex: 0xffa459,
    keyLightIntensity: 2.85,
    keyLightPos: [-132, 34, 74],
    hemiSkyHex: 0x86a0de,
    hemiGroundHex: 0x2f2538,
    hemiIntensity: 0.98,
    fillLightHex: 0x6484d1,
    fillLightIntensity: 0.72,
    rimLightHex: 0xffae66,
    rimLightIntensity: 1.32,
    hubPointIntensity: 16,
    environmentIntensity: 0.88,
    exposure: 1.1,
    inkOutlineHex: 0x0d1224,
    inkLineHex: 0x6984b3,
    inkLineOpacity: 0.13,
    inkLineSoftHex: 0x485d87,
    inkLineSoftOpacity: 0.06,
    terrainTintHex: 0x31493a,
    parkTurfTintHex: 0x264f42,
    buildingAoOpacity: 0.68,
    buildingAoTintHex: 0x090c1a,
    foliageTintHex: 0x265c47,
    horizonRidgeHex: 0x3d3f66,
    distantMonolithHex: 0x323b5e,
    waterTintHex: 0x80b2d1,
    limestoneTintHex: 0xe6e0db,
    travertineTintHex: 0xc8c7d4,
    sculptedStoneTintHex: 0x454e66,
    satinAluminiumTintHex: 0xcfc9c0,
    cityTowerTintHex: 0xf5ece2,
    cityTowerEmissive: 0.96,
    arcologyTintHex: 0xdce1e8,
    arcologyEmissive: 1.04,
    lanternEmissive: 0.9,
    whiteLightEmissive: 0.78,
    pathLightEmissive: 0.78,
    silverLightEmissive: 0.52,
    skylightEmissive: 0.82,
    accentEmissive: 0.94,
    amberEmissive: 0.94,
    transitPodEmissive: 0.68,
    rippleEmissive: 0.6,
  },
  night: {
    mode: 'night',
    uiTheme: 'dark',
    toonRampStops: ILLUSTRATED_PALETTES.dark.toonRampStops,
    backgroundHex: 0x070b21,
    fogHex: 0x16193b,
    fogDensity: 0.00036,
    skyZenithHex: 0x050819,
    skyMidHex: 0x13173a,
    skyHorizonHex: 0x2a2761,
    skyCloudShadowHex: 0x131438,
    skyHorizonTintHex: 0x423880,
    skyLightFlag: 0.0,
    groundBaseHex: 0x13182e,
    groundMidHex: 0x0e1326,
    groundDeepHex: 0x0a0e1f,
    keyLightHex: 0xc2dcff,
    keyLightIntensity: 1.85,
    keyLightPos: [-74, 86, -54],
    hemiSkyHex: 0x6c82d6,
    hemiGroundHex: 0x14152e,
    hemiIntensity: 0.92,
    fillLightHex: 0x5c64bd,
    fillLightIntensity: 0.68,
    rimLightHex: 0x5ac8f5,
    rimLightIntensity: 1.38,
    hubPointIntensity: 20,
    environmentIntensity: 0.78,
    exposure: 1.14,
    inkOutlineHex: 0x050814,
    inkLineHex: 0x446299,
    inkLineOpacity: 0.16,
    inkLineSoftHex: 0x2b3e6b,
    inkLineSoftOpacity: 0.08,
    terrainTintHex: 0x4a432b,
    parkTurfTintHex: 0x1b3d36,
    buildingAoOpacity: 0.78,
    buildingAoTintHex: 0x040714,
    foliageTintHex: 0x1b453a,
    horizonRidgeHex: 0x1c2047,
    distantMonolithHex: 0x1c224a,
    waterTintHex: 0x4f7ba8,
    limestoneTintHex: 0xb2bfd6,
    travertineTintHex: 0x94a1bd,
    sculptedStoneTintHex: 0x333c59,
    satinAluminiumTintHex: 0xa2a7b0,
    cityTowerTintHex: 0xd8dce3,
    cityTowerEmissive: 1.36,
    arcologyTintHex: 0xc2cbd6,
    arcologyEmissive: 1.42,
    lanternEmissive: 1.32,
    whiteLightEmissive: 1.08,
    pathLightEmissive: 1.06,
    silverLightEmissive: 0.72,
    skylightEmissive: 1.0,
    accentEmissive: 1.24,
    amberEmissive: 1.26,
    transitPodEmissive: 0.92,
    rippleEmissive: 0.74,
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
  /** Primary exterior composite cladding hue (dielectric architectural shell) */
  shellCladdingHex: string;
  /** Primary architectural facade panel hue (dielectric curtain/panel skin) */
  facadePanelHex: string;
  /** Interior wall tint complementing primary stone material */
  interiorAccentHex: string;
  /** Restrained mood hint for city lighting & environmental storytelling */
  lightingMood: string;
  /** Material palette keys referencing NocturneMaterialLibrary */
  materialRoles: {
    primary: 'limestone' | 'travertine' | 'basalt' | 'ceramicPanel' | 'compositePanel' | 'facadePanel' | 'satinAluminium' | 'titanium' | 'gunmetal';
    secondary: 'limestone' | 'travertine' | 'basalt' | 'polishedConcrete' | 'texturedConcrete' | 'warmTimber' | 'ceramicPanel' | 'compositePanel' | 'facadePanel' | 'gunmetal' | 'satinAluminium';
    trim: 'brushedSteel' | 'titanium' | 'gunmetal' | 'bronze' | 'darkBronzeFin' | 'anodizedAluminium';
    fin: 'gunmetal' | 'anodizedAluminium' | 'brushedSteel' | 'bronze' | 'darkBronzeFin' | 'warmTimber' | 'titanium';
    floor: 'travertine' | 'polishedConcrete' | 'warmTimber' | 'darkHardwood' | 'basalt';
    interiorWall: 'limestone' | 'travertine' | 'texturedConcrete' | 'compositePanel' | 'ceramicPanel' | 'satinAluminium';
  };
  /** Signature material tint for Task Court stepped terraces or sub-wings */
  subWingHexes?: readonly string[];
}

export const DISTRICT_ART_DIRECTION: Record<MasterplanDistrictId, DistrictArtProfile> = {
  'central-nexus': {
    id: 'central-nexus',
    code: '01',
    label: 'Central Nexus',
    architecturalStyle: 'Monumental Ivory Ceramic Spire & Titanium Exoskeleton',
    crownMotif: 'Parabolic exoskeleton arches, observation halo & beacon spire',
    signageMotif: 'Waystone compass seal',
    accentHexLight: DISTRICT_INK_ACCENTS['central-nexus'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['central-nexus'].dark,
    roofTintHex: '#353b47',
    shellCladdingHex: '#d2cabd',
    facadePanelHex: '#e6dfd3',
    interiorAccentHex: '#6366f1',
    lightingMood: 'Warm ivory architectural ceramic framed in graphite slate & selective titanium',
    materialRoles: {
      primary: 'ceramicPanel',
      secondary: 'basalt',
      trim: 'titanium',
      fin: 'gunmetal',
      floor: 'polishedConcrete',
      interiorWall: 'ceramicPanel',
    },
  },
  'project-district': {
    id: 'project-district',
    code: '02',
    label: 'Project District',
    architecturalStyle: 'Blue-Grey Slate Dual-Tower Research Atelier',
    crownMotif: 'Asymmetric glass-and-slate blades linked by glazed skybridges',
    signageMotif: 'Drafting square rule',
    accentHexLight: DISTRICT_INK_ACCENTS['project-district'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['project-district'].dark,
    roofTintHex: '#2b3c4a',
    shellCladdingHex: '#607282',
    facadePanelHex: '#8d9faf',
    interiorAccentHex: '#38d6f5',
    lightingMood: 'Muted blue-grey slate cladding with teal-tinted glazing and brushed steel trim',
    materialRoles: {
      primary: 'facadePanel',
      secondary: 'polishedConcrete',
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
    architecturalStyle: 'Biophilic Graphite Operations Ziggurat & Solar Canopy',
    crownMotif: 'Stepped planted decks under sweeping glass solar ribs',
    signageMotif: 'Stepped progression bar',
    accentHexLight: DISTRICT_INK_ACCENTS['task-court'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['task-court'].dark,
    roofTintHex: '#2f333d',
    shellCladdingHex: '#484d57',
    facadePanelHex: '#7c8491',
    interiorAccentHex: '#7e6cf0',
    lightingMood: 'Charcoal graphite structural concrete with pale slate decks & restrained violet trims',
    materialRoles: {
      primary: 'basalt',
      secondary: 'texturedConcrete',
      trim: 'titanium',
      fin: 'brushedSteel',
      floor: 'polishedConcrete',
      interiorWall: 'texturedConcrete',
    },
    subWingHexes: ['#4f5d70', '#38637d', '#5c537e', '#366858'],
  },
  archive: {
    id: 'archive',
    code: '04',
    label: 'The Archive',
    architecturalStyle: 'Sandstone & Bronze Knowledge Vault Spire',
    crownMotif: 'Ribbed bronze-and-sandstone vault & tapered signal spire',
    signageMotif: 'Folio spine index',
    accentHexLight: DISTRICT_INK_ACCENTS.archive.light,
    accentHexDark: DISTRICT_INK_ACCENTS.archive.dark,
    roofTintHex: '#4a3e33',
    shellCladdingHex: '#9e876c',
    facadePanelHex: '#bda88e',
    interiorAccentHex: '#e09b4c',
    lightingMood: 'Warm sandstone cladding with oil-rubbed bronze fins & warm amber accents',
    materialRoles: {
      primary: 'compositePanel',
      secondary: 'texturedConcrete',
      trim: 'bronze',
      fin: 'darkBronzeFin',
      floor: 'polishedConcrete',
      interiorWall: 'travertine',
    },
  },
  observatory: {
    id: 'observatory',
    code: '05',
    label: 'Observatory',
    architecturalStyle: 'Midnight-Navy Orbital Telemetry Tower',
    crownMotif: 'Cantilevered halo decks & dual-axis gyroscopic armillary rings',
    signageMotif: 'Armillary horizon ring',
    accentHexLight: DISTRICT_INK_ACCENTS.observatory.light,
    accentHexDark: DISTRICT_INK_ACCENTS.observatory.dark,
    roofTintHex: '#202d40',
    shellCladdingHex: '#33455c',
    facadePanelHex: '#6c8099',
    interiorAccentHex: '#4f9eff',
    lightingMood: 'Deep midnight-navy architectural panels with selective brushed steel & bronze rings',
    materialRoles: {
      primary: 'facadePanel',
      secondary: 'basalt',
      trim: 'brushedSteel',
      fin: 'anodizedAluminium',
      floor: 'polishedConcrete',
      interiorWall: 'ceramicPanel',
    },
  },
  commons: {
    id: 'commons',
    code: '06',
    label: 'Commons',
    architecturalStyle: 'Biophilic Timber & Ivory Conservatory Hall',
    crownMotif: 'Conservatory glass domes & botanical light spires',
    signageMotif: 'Double-arch gathering threshold',
    accentHexLight: DISTRICT_INK_ACCENTS.commons.light,
    accentHexDark: DISTRICT_INK_ACCENTS.commons.dark,
    roofTintHex: '#46544d',
    shellCladdingHex: '#dcd2c0',
    facadePanelHex: '#e8e0d2',
    interiorAccentHex: '#e69a5c',
    lightingMood: 'Warm ivory ceramic & acoustic timber framed in deep glass and selective metal ribs',
    materialRoles: {
      primary: 'ceramicPanel',
      secondary: 'warmTimber',
      trim: 'bronze',
      fin: 'warmTimber',
      floor: 'darkHardwood',
      interiorWall: 'limestone',
    },
  },
  frontier: {
    id: 'frontier',
    code: '07',
    label: 'Frontier',
    architecturalStyle: 'Obsidian-Charcoal Suspended Oculus Citadel',
    crownMotif: 'Leaning mega-buttress pylons cradling a hovering arena sky-ring',
    signageMotif: 'Faceted crest shield',
    accentHexLight: DISTRICT_INK_ACCENTS.frontier.light,
    accentHexDark: DISTRICT_INK_ACCENTS.frontier.dark,
    roofTintHex: '#252732',
    shellCladdingHex: '#383b47',
    facadePanelHex: '#55596a',
    interiorAccentHex: '#7d6ef2',
    lightingMood: 'Matte charcoal basalt & anodized obsidian with controlled violet & amber trims',
    materialRoles: {
      primary: 'basalt',
      secondary: 'texturedConcrete',
      trim: 'gunmetal',
      fin: 'anodizedAluminium',
      floor: 'basalt',
      interiorWall: 'compositePanel',
    },
  },
  exchange: {
    id: 'exchange',
    code: '08',
    label: 'Exchange',
    architecturalStyle: 'Champagne-Stone & Bronze Meridian Twin Towers',
    crownMotif: 'Paired towers linked by suspended sky-vault atrium',
    signageMotif: 'Twin ledger bar rule',
    accentHexLight: DISTRICT_INK_ACCENTS.exchange.light,
    accentHexDark: DISTRICT_INK_ACCENTS.exchange.dark,
    roofTintHex: '#38393e',
    shellCladdingHex: '#ab9c85',
    facadePanelHex: '#c9bba5',
    interiorAccentHex: '#d9a44a',
    lightingMood: 'Warm limestone-sandstone cladding contrasting dark teal glazing & champagne bronze',
    materialRoles: {
      primary: 'compositePanel',
      secondary: 'basalt',
      trim: 'bronze',
      fin: 'darkBronzeFin',
      floor: 'polishedConcrete',
      interiorWall: 'ceramicPanel',
    },
  },
  'the-academy': {
    id: 'the-academy',
    code: '09',
    label: 'The Academy',
    architecturalStyle: 'Collegiate Limestone-Cream Campus & Spire',
    crownMotif: 'Cantilevered observation discs & vaulted lab wings',
    signageMotif: 'Open folio crest',
    accentHexLight: DISTRICT_INK_ACCENTS['the-academy'].light,
    accentHexDark: DISTRICT_INK_ACCENTS['the-academy'].dark,
    roofTintHex: '#324259',
    shellCladdingHex: '#cbc2b0',
    facadePanelHex: '#e0d9ca',
    interiorAccentHex: '#5c8cff',
    lightingMood: 'Pale limestone cream & muted oxford navy-slate roofs with brushed steel louvers',
    materialRoles: {
      primary: 'limestone',
      secondary: 'polishedConcrete',
      trim: 'brushedSteel',
      fin: 'titanium',
      floor: 'polishedConcrete',
      interiorWall: 'ceramicPanel',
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
  vellumTopHex: '#0c1426',
  vellumBottomHex: '#132038',
  inkBorderHex: '#4f739e',
  inkTitleHex: '#f2f7ff',
  inkSubtitleHex: '#9ec5e3',
  rivetBrassHex: '#38d6f5',
  rulingLineCss: 'rgba(130, 185, 235, 0.14)',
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
