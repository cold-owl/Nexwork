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
    label: 'Matte Architectural Concrete & Stone',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Matte mineral concrete and pale stone panels (metalness 0.0, roughness 0.86–0.94, zero gloss).',
  },
  travertine: {
    id: 'travertine',
    label: 'Matte Honed Mineral Cladding',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'Low-glare matte mineral cladding catching soft diffuse directional light (metalness 0.0, roughness 0.84–0.92).',
  },
  concrete: {
    id: 'concrete',
    label: 'Deep Graphite Matte Concrete',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: true,
    textureSizePx: 256,
    rule: 'High-density matte charcoal/graphite concrete grounding towers, decks, and plazas (metalness 0.0, roughness 0.84–0.96).',
  },
  'slate-metal': {
    id: 'slate-metal',
    label: 'Brushed Matte Titanium & Structural Steel',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Restrained matte/brushed structural alloys with high roughness (0.64–0.78) and desaturated metallic sheen (no chrome).',
  },
  'brass-bronze': {
    id: 'brass-bronze',
    label: 'Brushed Muted Bronze',
    shader: 'MeshStandardMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Subdued brushed bronze trim with matte-satin roughness (0.62–0.74) for archive fins, handrails, and bezels.',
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
    label: 'Anti-Glare Smoked Architectural Glass',
    shader: 'MeshPhysicalMaterial',
    maxEmissive: { day: 0, evening: 0, night: 0 },
    textured: false,
    textureSizePx: 0,
    rule: 'Dark smoked anti-glare glazing (ior 1.52, roughness 0.34–0.52, restrained env reflections, depthWrite: false).',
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
  neonVioletEmissive: number;
  neonLavenderEmissive: number;
  amberEmissive: number;
  transitPodEmissive: number;
  rippleEmissive: number;
  skyBeamOpacity: number;
  cityWindowEmissiveHex: number;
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
    environmentIntensity: 0.78,
    exposure: 1.08,
    inkOutlineHex: 0x18263b,
    inkLineHex: 0x5e82b0,
    inkLineOpacity: 0.1,
    inkLineSoftHex: 0x486790,
    inkLineSoftOpacity: 0.04,
    terrainTintHex: 0xa0a0a0,
    parkTurfTintHex: 0x448f68,
    buildingAoOpacity: 0.48,
    buildingAoTintHex: 0x0e192c,
    foliageTintHex: 0x39855e,
    horizonRidgeHex: 0x343b46,
    distantMonolithHex: 0x2c3038,
    waterTintHex: 0x4da6e0,
    limestoneTintHex: 0xa8acb0,
    travertineTintHex: 0x93979c,
    sculptedStoneTintHex: 0x4e5259,
    satinAluminiumTintHex: 0x7b7e82,
    cityTowerTintHex: 0xccd0d6,
    cityTowerEmissive: 0.14,
    arcologyTintHex: 0xbac0c7,
    arcologyEmissive: 0.16,
    lanternEmissive: 0.36,
    whiteLightEmissive: 0.4,
    pathLightEmissive: 0.36,
    silverLightEmissive: 0.3,
    skylightEmissive: 0.44,
    accentEmissive: 0.4,
    neonVioletEmissive: 0.36,
    neonLavenderEmissive: 0.32,
    amberEmissive: 0.38,
    transitPodEmissive: 0.28,
    rippleEmissive: 0.36,
    skyBeamOpacity: 0.012,
    cityWindowEmissiveHex: 0xffffff,
  },
  evening: {
    mode: 'evening',
    uiTheme: 'light',
    toonRampStops: [90, 148, 210, 255],
    backgroundHex: 0x161430,
    fogHex: 0x2c2147,
    fogDensity: 0.00038,
    skyZenithHex: 0x090b22,
    skyMidHex: 0x201a47,
    skyHorizonHex: 0x7c4a6b,
    skyCloudShadowHex: 0x291f4d,
    skyHorizonTintHex: 0x6d28d9,
    skyLightFlag: 0.52,
    groundBaseHex: 0x101122,
    groundMidHex: 0x0c0c1c,
    groundDeepHex: 0x080814,
    keyLightHex: 0xe68a5c,
    keyLightIntensity: 2.05,
    keyLightPos: [-132, 34, 74],
    hemiSkyHex: 0x5c5296,
    hemiGroundHex: 0x1a1226,
    hemiIntensity: 0.62,
    fillLightHex: 0x4c3c8a,
    fillLightIntensity: 0.46,
    rimLightHex: 0x9b5de5,
    rimLightIntensity: 1.05,
    hubPointIntensity: 18,
    environmentIntensity: 0.44,
    exposure: 0.98,
    inkOutlineHex: 0x090a19,
    inkLineHex: 0x5b528c,
    inkLineOpacity: 0.14,
    inkLineSoftHex: 0x3b2f61,
    inkLineSoftOpacity: 0.06,
    terrainTintHex: 0x777777,
    parkTurfTintHex: 0x1e4038,
    buildingAoOpacity: 0.72,
    buildingAoTintHex: 0x070614,
    foliageTintHex: 0x1e4b3c,
    horizonRidgeHex: 0x211e2e,
    distantMonolithHex: 0x1a1826,
    waterTintHex: 0x4c5d87,
    limestoneTintHex: 0x4f4a5c,
    travertineTintHex: 0x423e4f,
    sculptedStoneTintHex: 0x2b2938,
    satinAluminiumTintHex: 0x524f60,
    cityTowerTintHex: 0x9a95a8,
    cityTowerEmissive: 0.56,
    arcologyTintHex: 0x8b869a,
    arcologyEmissive: 0.60,
    lanternEmissive: 0.37,
    whiteLightEmissive: 0.40,
    pathLightEmissive: 0.52,
    silverLightEmissive: 0.26,
    skylightEmissive: 0.38,
    accentEmissive: 0.56,
    neonVioletEmissive: 1.24,
    neonLavenderEmissive: 1.16,
    amberEmissive: 0.56,
    transitPodEmissive: 0.42,
    rippleEmissive: 0.44,
    skyBeamOpacity: 0.085,
    cityWindowEmissiveHex: 0xdcc8ff,
  },
  night: {
    mode: 'night',
    uiTheme: 'dark',
    toonRampStops: ILLUSTRATED_PALETTES.dark.toonRampStops,
    backgroundHex: 0x05040f,
    fogHex: 0x150d2b,
    fogDensity: 0.00044,
    skyZenithHex: 0x03030d,
    skyMidHex: 0x0f0a26,
    skyHorizonHex: 0x261347,
    skyCloudShadowHex: 0x120a28,
    skyHorizonTintHex: 0x5b21b6,
    skyLightFlag: 0.0,
    groundBaseHex: 0x0a0917,
    groundMidHex: 0x070612,
    groundDeepHex: 0x04030b,
    keyLightHex: 0x8d82c8,
    keyLightIntensity: 0.95,
    keyLightPos: [-74, 86, -54],
    hemiSkyHex: 0x3b2d6e,
    hemiGroundHex: 0x0d0917,
    hemiIntensity: 0.46,
    fillLightHex: 0x3a2566,
    fillLightIntensity: 0.32,
    rimLightHex: 0x9b5de5,
    rimLightIntensity: 1.22,
    hubPointIntensity: 32,
    environmentIntensity: 0.28,
    exposure: 0.93,
    inkOutlineHex: 0x04030c,
    inkLineHex: 0x4b3b80,
    inkLineOpacity: 0.17,
    inkLineSoftHex: 0x2b1e54,
    inkLineSoftOpacity: 0.09,
    terrainTintHex: 0x494949,
    parkTurfTintHex: 0x132c2a,
    buildingAoOpacity: 0.84,
    buildingAoTintHex: 0x03020a,
    foliageTintHex: 0x14332d,
    horizonRidgeHex: 0x12101d,
    distantMonolithHex: 0x100e1c,
    waterTintHex: 0x2f3b66,
    limestoneTintHex: 0x2e2b3d,
    travertineTintHex: 0x252233,
    sculptedStoneTintHex: 0x1d1b28,
    satinAluminiumTintHex: 0x333042,
    cityTowerTintHex: 0x848292,
    cityTowerEmissive: 0.52,
    arcologyTintHex: 0x767485,
    arcologyEmissive: 0.56,
    lanternEmissive: 0.39,
    whiteLightEmissive: 0.27,
    pathLightEmissive: 0.48,
    silverLightEmissive: 0.16,
    skylightEmissive: 0.25,
    accentEmissive: 0.58,
    neonVioletEmissive: 1.92,
    neonLavenderEmissive: 1.68,
    amberEmissive: 0.54,
    transitPodEmissive: 0.56,
    rippleEmissive: 0.48,
    skyBeamOpacity: 0.16,
    cityWindowEmissiveHex: 0xc2a3ff,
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
    roofTintHex: '#252830',
    shellCladdingHex: '#5c5b58',
    facadePanelHex: '#706e6a',
    interiorAccentHex: '#6366f1',
    lightingMood: 'Matte warm-graphite architectural ceramic framed in basalt & brushed titanium',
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
    roofTintHex: '#21272e',
    shellCladdingHex: '#3f4750',
    facadePanelHex: '#56606b',
    interiorAccentHex: '#38d6f5',
    lightingMood: 'Matte blue-grey slate cladding with smoked glazing and brushed dark steel trim',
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
    roofTintHex: '#22242a',
    shellCladdingHex: '#31343b',
    facadePanelHex: '#4b4f57',
    interiorAccentHex: '#7e6cf0',
    lightingMood: 'Deep charcoal matte concrete with slate decks & restrained violet trims',
    materialRoles: {
      primary: 'basalt',
      secondary: 'texturedConcrete',
      trim: 'titanium',
      fin: 'brushedSteel',
      floor: 'polishedConcrete',
      interiorWall: 'texturedConcrete',
    },
    subWingHexes: ['#3c434f', '#324854', '#464159', '#304a42'],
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
    roofTintHex: '#2d2722',
    shellCladdingHex: '#5d5347',
    facadePanelHex: '#716658',
    interiorAccentHex: '#e09b4c',
    lightingMood: 'Matte smoked sandstone cladding with muted brushed bronze fins & amber accents',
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
    roofTintHex: '#1d232e',
    shellCladdingHex: '#2b3340',
    facadePanelHex: '#434d5c',
    interiorAccentHex: '#4f9eff',
    lightingMood: 'Matte charcoal-navy architectural panels with brushed steel & dark bronze rings',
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
    roofTintHex: '#2c3330',
    shellCladdingHex: '#6a665f',
    facadePanelHex: '#7c7870',
    interiorAccentHex: '#e69a5c',
    lightingMood: 'Matte stone ceramic & dark acoustic timber with anti-glare smoked glazing',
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
    roofTintHex: '#1c1d23',
    shellCladdingHex: '#272930',
    facadePanelHex: '#3a3c45',
    interiorAccentHex: '#7d6ef2',
    lightingMood: 'Deep matte charcoal basalt & blackened stone with restrained violet & amber trims',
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
    roofTintHex: '#282729',
    shellCladdingHex: '#5b564e',
    facadePanelHex: '#6f6960',
    interiorAccentHex: '#d9a44a',
    lightingMood: 'Matte taupe-basalt cladding contrasting smoked glazing & muted bronze',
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
    roofTintHex: '#242b36',
    shellCladdingHex: '#64625c',
    facadePanelHex: '#78766f',
    interiorAccentHex: '#5c8cff',
    lightingMood: 'Matte warm-grey limestone & slate roofs with brushed muted titanium louvers',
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
