/**
 * NOCTURNE — Master World Coordinate Registry, District Masterplan,
 * Infrastructure Network, Architectural Model Catalogue & Material Profiles.
 *
 * Pure TypeScript module (zero Three.js / DOM / Node imports) serving as the
 * single source of truth for world dimensions, building footprints, sub-zones,
 * road/bridge topology, catalogue dimensions, and adaptive quality profiles.
 *
 * Global Coordinate Convention:
 * - Envelope: 6,000 m (West→East, X) × 6,000 m (North→South, Z) = 36 km².
 * - Ground datum: Y = 0. Maximum hero landmark height: 180 m (outer megatowers up to 340 m).
 * - Scale: 1 Three.js world unit = 1 metre.
 * - Origin Shift: planning (3000, 3000) maps to Three.js (0, 0) so the Central
 *   Nexus rests at the floating-point sweet spot of WebGL precision.
 */

import type { WorldDistrictId } from './spatialWorld';

export const WORLD_ENVELOPE = {
  lengthM: 6000,
  widthM: 6000,
  areaKm2: 36,
  groundElevationY: 0,
  maxLandmarkHeightM: 180,
  maxMegacityTowerHeightM: 340,
  metersPerUnit: 1,
  originPlanX: 3000,
  originPlanZ: 3000,
} as const;

export interface MegacityLayerSpec {
  id: 'layer-a' | 'layer-b' | 'layer-c' | 'layer-d';
  label: string;
  innerRadiusM: number;
  outerRadiusM: number;
  description: string;
}

export const MEGACITY_LAYERS: readonly MegacityLayerSpec[] = [
  {
    id: 'layer-a',
    label: 'Core Architectural Districts',
    innerRadiusM: 0,
    outerRadiusM: 920,
    description: '9 bespoke monumental districts with open portals and matching walkable interiors.',
  },
  {
    id: 'layer-b',
    label: 'Extended Urban Sectors',
    innerRadiusM: 920,
    outerRadiusM: 1750,
    description: 'Mid-rise & high-rise terraced city blocks, parks, civic plazas, and radial boulevards.',
  },
  {
    id: 'layer-c',
    label: 'Monumental Arcology Ring',
    innerRadiusM: 1750,
    outerRadiusM: 2550,
    description: 'Towering arcologies, sky-bridges, elevated mag-lev transit ring, and observation pylons.',
  },
  {
    id: 'layer-d',
    label: 'Planetary Horizon',
    innerRadiusM: 2550,
    outerRadiusM: 3800,
    description: 'Distant skyline monolith silhouettes and sculpted basin ridges dissolving into atmospheric haze.',
  },
];

export interface OuterArcologySpec {
  id: string;
  label: string;
  angleRad: number;
  radiusM: number;
  heightM: number;
  baseRadiusM: number;
  accent: 'violet' | 'cyan' | 'amber' | 'white';
}

export const OUTER_ARCOLOGIES: readonly OuterArcologySpec[] = [
  { id: 'arc-n', label: 'Borealis Spire', angleRad: -Math.PI * 0.5, radiusM: 1960, heightM: 310, baseRadiusM: 58, accent: 'cyan' },
  { id: 'arc-nne', label: 'Solstice Monolith', angleRad: -Math.PI * 0.33, radiusM: 2080, heightM: 245, baseRadiusM: 48, accent: 'white' },
  { id: 'arc-ne', label: 'Academy Annex Tower', angleRad: -Math.PI * 0.16, radiusM: 1920, heightM: 278, baseRadiusM: 54, accent: 'violet' },
  { id: 'arc-e', label: 'Meridian Exchange Arcology', angleRad: 0.02, radiusM: 2020, heightM: 332, baseRadiusM: 64, accent: 'amber' },
  { id: 'arc-ese', label: 'Frontier Relay', angleRad: Math.PI * 0.18, radiusM: 1940, heightM: 236, baseRadiusM: 46, accent: 'violet' },
  { id: 'arc-se', label: 'Vanguard Citadel', angleRad: Math.PI * 0.34, radiusM: 2060, heightM: 288, baseRadiusM: 56, accent: 'cyan' },
  { id: 'arc-s', label: 'Southgate Pylon', angleRad: Math.PI * 0.5, radiusM: 1980, heightM: 296, baseRadiusM: 58, accent: 'white' },
  { id: 'arc-sw', label: 'Commons Terrace Spire', angleRad: Math.PI * 0.68, radiusM: 2040, heightM: 228, baseRadiusM: 50, accent: 'amber' },
  { id: 'arc-wsw', label: 'Westwind Vault', angleRad: Math.PI * 0.84, radiusM: 1960, heightM: 262, baseRadiusM: 52, accent: 'white' },
  { id: 'arc-w', label: 'Archive Crown Tower', angleRad: Math.PI, radiusM: 2000, heightM: 318, baseRadiusM: 60, accent: 'amber' },
  { id: 'arc-wnw', label: 'Helios Research Complex', angleRad: -Math.PI * 0.82, radiusM: 2080, heightM: 254, baseRadiusM: 48, accent: 'cyan' },
  { id: 'arc-nw', label: 'Aether Transit Spire', angleRad: -Math.PI * 0.66, radiusM: 1950, heightM: 274, baseRadiusM: 54, accent: 'violet' },
];

export const ELEVATED_TRANSIT_RINGS = [
  { id: 'inner-loop', radiusM: 940, elevationY: 22, widthM: 10, podCount: 8, speedRadPerSec: 0.048, direction: 1 as const, accent: 'cyan' as const },
  { id: 'outer-express', radiusM: 1560, elevationY: 36, widthM: 14, podCount: 12, speedRadPerSec: 0.036, direction: -1 as const, accent: 'violet' as const },
] as const;

export function planToWorld(planX: number, planZ: number): { x: number; z: number } {
  return {
    x: planX - WORLD_ENVELOPE.originPlanX,
    z: planZ - WORLD_ENVELOPE.originPlanZ,
  };
}

export function worldToPlan(worldX: number, worldZ: number): { x: number; z: number } {
  return {
    x: worldX + WORLD_ENVELOPE.originPlanX,
    z: worldZ + WORLD_ENVELOPE.originPlanZ,
  };
}

export type MasterplanDistrictId =
  | 'central-nexus'
  | 'project-district'
  | 'task-court'
  | 'archive'
  | 'observatory'
  | 'commons'
  | 'frontier'
  | 'exchange'
  | 'the-academy';

export interface SubComponentSpec {
  id: string;
  label: string;
  widthM: number;
  depthM: number;
  heightM: number;
  /** Offset from district center in metres (X east, Z south) */
  offsetX: number;
  offsetZ: number;
  kind: 'hall' | 'tower' | 'wing' | 'atrium' | 'territory' | 'plaza' | 'courtyard' | 'garden' | 'bridge' | 'deck' | 'dome';
  floors?: number;
  floorHeightM?: number;
}

export interface DistrictMaterialProfile {
  primaryStoneHex: number;
  secondaryMatHex: number;
  metalHex: number;
  accentMetalHex: number;
  glassHex: number;
  woodHex: number | null;
  primaryLightHex: number;
  secondaryLightHex: number;
  accentLightHex: number;
  primaryRoughness: number;
  metalness: number;
  summary: string;
}

export interface MasterplanDistrict {
  id: MasterplanDistrictId;
  code: string;
  name: string;
  route: string;
  linkedAppDistrict: WorldDistrictId;
  /** Southwest corner in masterplan metres */
  planX: number;
  planZ: number;
  widthM: number;
  depthM: number;
  principalBuilding: {
    widthM: number;
    depthM: number;
    floors: number;
    maxHeightM: number;
  };
  silhouetteStyle:
    | 'monumental-rotunda'
    | 'cantilever-campus'
    | 'layered-terraces'
    | 'clerestory-library'
    | 'spire-observatory'
    | 'timber-pavilion'
    | 'arena-citadel'
    | 'vault-hall'
    | 'university-complex';
  entranceOffset: { x: number; z: number };
  exitOffset: { x: number; z: number };
  cameraApproachOffset: { x: number; y: number; z: number };
  cameraLookOffset: { x: number; y: number; z: number };
  loadingPriority: number;
  connections: MasterplanDistrictId[];
  materials: DistrictMaterialProfile;
  components: SubComponentSpec[];
}

export const FLOOR_HEIGHT_STANDARDS_M = {
  office: 4.2,
  laboratory: 5.0,
  library: 7.0,
  lectureHall: 9.0,
  largeAtriumMin: 15,
  largeAtriumMax: 25,
  monumentalAtriumMin: 35,
  monumentalAtriumMax: 65,
  towerFloorMin: 4,
  towerFloorMax: 6,
  undergroundMin: 3.5,
  undergroundMax: 4.5,
} as const;

export const INFRASTRUCTURE_SPECS = {
  mainBoulevardWidthM: 30,
  secondaryAvenueWidthM: 18,
  districtRoadWidthM: 12,
  pedestrianPromenadeWidthM: 10,
  mainCorridorWidthM: 15,
  secondaryCorridorWidthM: 7,
  mainBridgeWidthM: 20,
  pedestrianBridgeWidthM: 8,
  monumentalStairWidthM: 15,
  mainPlaza: { widthM: 100, depthM: 80 },
  secondaryPlaza: { widthM: 60, depthM: 45 },
  smallCourtyard: { widthM: 30, depthM: 25 },
  garden: { widthM: 50, depthM: 40 },
  waterFeature: { widthM: 25, depthM: 15 },
  observationDeck: { widthM: 30, depthM: 20 },
} as const;

export interface CatalogueModelSpec {
  id: string;
  label: string;
  category: 'structural' | 'furniture' | 'human-scale' | 'environmental';
  widthM: number;
  depthM: number;
  heightM: number;
  targetTriangles: string;
}

export const ARCHITECTURAL_CATALOGUE: readonly CatalogueModelSpec[] = [
  { id: 'col-monumental', label: 'Monumental Column', category: 'structural', widthM: 3, depthM: 3, heightM: 30, targetTriangles: '2k–8k (LOD0)' },
  { id: 'col-secondary', label: 'Secondary Column', category: 'structural', widthM: 1.5, depthM: 1.5, heightM: 12, targetTriangles: '800–3k' },
  { id: 'beam-structural', label: 'Structural Beam', category: 'structural', widthM: 2, depthM: 25, heightM: 3, targetTriangles: '400–1.5k' },
  { id: 'arch-structural', label: 'Structural Arch', category: 'structural', widthM: 20, depthM: 2.4, heightM: 12, targetTriangles: '2k–8k' },
  { id: 'portal-entrance', label: 'Entrance Portal', category: 'structural', widthM: 35, depthM: 6, heightM: 28, targetTriangles: '6k–24k' },
  { id: 'door-monumental', label: 'Monumental Door', category: 'structural', widthM: 12, depthM: 0.6, heightM: 18, targetTriangles: '1k–5k' },
  { id: 'door-standard', label: 'Standard Door', category: 'structural', widthM: 1, depthM: 0.12, heightM: 2.2, targetTriangles: '200–800' },
  { id: 'facade-glass', label: 'Glass Facade Module', category: 'structural', widthM: 4, depthM: 0.35, heightM: 8, targetTriangles: '400–2k' },
  { id: 'skylight-module', label: 'Skylight Module', category: 'structural', widthM: 8, depthM: 12, heightM: 1.2, targetTriangles: '600–3k' },
  { id: 'balcony', label: 'Balcony', category: 'structural', widthM: 12, depthM: 5, heightM: 1.4, targetTriangles: '1k–4k' },
  { id: 'staircase', label: 'Monumental Staircase', category: 'structural', widthM: 15, depthM: 12, heightM: 4.5, targetTriangles: '1.5k–6k' },
  { id: 'elevator-shaft', label: 'Elevator Shaft', category: 'structural', widthM: 4, depthM: 4, heightM: 25, targetTriangles: '1.2k–4k' },
  { id: 'tower-module', label: 'Tower Module', category: 'structural', widthM: 30, depthM: 30, heightM: 15, targetTriangles: '4k–20k' },
  { id: 'roof-structure', label: 'Roof Structure', category: 'structural', widthM: 30, depthM: 20, heightM: 3.5, targetTriangles: '2k–10k' },
  { id: 'human-ref', label: 'Human Reference Character', category: 'human-scale', widthM: 0.5, depthM: 0.3, heightM: 1.75, targetTriangles: '40k–100k target / procedural proxy' },
  { id: 'desk', label: 'Desk', category: 'furniture', widthM: 1.4, depthM: 0.75, heightM: 0.75, targetTriangles: '1k–5k' },
  { id: 'table-conference', label: 'Conference Table', category: 'furniture', widthM: 4, depthM: 1.5, heightM: 0.75, targetTriangles: '2k–8k' },
  { id: 'chair', label: 'Chair', category: 'furniture', widthM: 0.5, depthM: 0.55, heightM: 0.9, targetTriangles: '1k–6k' },
  { id: 'sofa', label: 'Sofa', category: 'furniture', widthM: 2.2, depthM: 0.9, heightM: 0.85, targetTriangles: '3k–12k' },
  { id: 'bookshelf', label: 'Bookshelf', category: 'furniture', widthM: 2, depthM: 0.4, heightM: 3, targetTriangles: '1k–4k' },
  { id: 'library-shelf', label: 'Library Shelf', category: 'furniture', widthM: 1.2, depthM: 0.45, heightM: 3.5, targetTriangles: '1k–4k' },
  { id: 'terminal-info', label: 'Information Terminal', category: 'furniture', widthM: 1.2, depthM: 0.6, heightM: 1.8, targetTriangles: '1.5k–6k' },
  { id: 'console-interactive', label: 'Interactive Console', category: 'furniture', widthM: 2.5, depthM: 1.2, heightM: 2.2, targetTriangles: '2k–10k' },
  { id: 'display-large', label: 'Large Display', category: 'furniture', widthM: 5, depthM: 0.25, heightM: 3, targetTriangles: '800–3k' },
  { id: 'screen-lecture', label: 'Lecture Screen', category: 'furniture', widthM: 12, depthM: 0.3, heightM: 7, targetTriangles: '800–3k' },
  { id: 'server-rack', label: 'Server Rack', category: 'furniture', widthM: 0.6, depthM: 1.2, heightM: 2.2, targetTriangles: '1k–4k' },
  { id: 'cabinet-storage', label: 'Storage Cabinet', category: 'furniture', widthM: 1.2, depthM: 0.6, heightM: 2, targetTriangles: '600–2k' },
  { id: 'tree-large', label: 'Large Tree', category: 'environmental', widthM: 9, depthM: 9, heightM: 15, targetTriangles: '15k–100k target / instanced composite' },
  { id: 'tree-medium', label: 'Medium Tree', category: 'environmental', widthM: 6, depthM: 6, heightM: 9.5, targetTriangles: '6k–30k' },
  { id: 'tree-small', label: 'Small Tree', category: 'environmental', widthM: 3.4, depthM: 3.4, heightM: 4.5, targetTriangles: '2k–10k' },
  { id: 'shrub', label: 'Decorative Shrub', category: 'environmental', widthM: 1.4, depthM: 1.4, heightM: 1.1, targetTriangles: '500–3k' },
  { id: 'sculpture', label: 'Monumental Sculpture', category: 'environmental', widthM: 10, depthM: 10, heightM: 18, targetTriangles: '100k–500k target / composite' },
  { id: 'fountain', label: 'Water Fountain', category: 'environmental', widthM: 20, depthM: 20, heightM: 4.5, targetTriangles: '4k–16k' },
  { id: 'reflecting-pool', label: 'Reflecting Pool', category: 'environmental', widthM: 30, depthM: 20, heightM: 0.4, targetTriangles: '200–1k' },
  { id: 'boulder', label: 'Landscape Boulder', category: 'environmental', widthM: 3, depthM: 2.4, heightM: 2.1, targetTriangles: '500–3k' },
  { id: 'streetlight', label: 'Streetlight', category: 'environmental', widthM: 1.8, depthM: 0.6, heightM: 10, targetTriangles: '500–2k' },
  { id: 'light-pole', label: 'Architectural Light Pole', category: 'environmental', widthM: 1.2, depthM: 1.2, heightM: 16, targetTriangles: '800–3k' },
  { id: 'bench', label: 'Exterior Bench', category: 'environmental', widthM: 2, depthM: 0.6, heightM: 0.8, targetTriangles: '500–2k' },
  { id: 'planter', label: 'Planter', category: 'environmental', widthM: 2, depthM: 2, heightM: 1, targetTriangles: '400–2k' },
];

export const MASTERPLAN_DISTRICTS: readonly MasterplanDistrict[] = [
  {
    id: 'central-nexus',
    code: '01',
    name: 'Central Nexus',
    route: '/',
    linkedAppDistrict: 'home',
    planX: 2910,
    planZ: 2925,
    widthM: 180,
    depthM: 150,
    principalBuilding: { widthM: 140, depthM: 110, floors: 5, maxHeightM: 95 },
    silhouetteStyle: 'monumental-rotunda',
    entranceOffset: { x: 0, z: -72 },
    exitOffset: { x: 0, z: 72 },
    cameraApproachOffset: { x: 0, y: 68, z: 165 },
    cameraLookOffset: { x: 0, y: 24, z: 0 },
    loadingPriority: 100,
    connections: ['project-district', 'task-court', 'archive', 'observatory'],
    materials: {
      primaryStoneHex: 0xd8d1c5, // warm architectural limestone
      secondaryMatHex: 0x8d8f96, // architectural concrete
      metalHex: 0xc2c8d1, // brushed silver
      accentMetalHex: 0x5c606d, // gunmetal
      glassHex: 0xaabed4,
      woodHex: null,
      primaryLightHex: 0xfff5e6,
      secondaryLightHex: 0xd8e0f0,
      accentLightHex: 0x9b6ae8,
      primaryRoughness: 0.78,
      metalness: 0.22,
      summary: 'Warm limestone, architectural concrete, brushed silver, vast skylights & warm-neutral light.',
    },
    components: [
      { id: 'grand-entrance', label: 'Grand Entrance Hall', widthM: 60, depthM: 45, heightM: 45, offsetX: 0, offsetZ: -44, kind: 'hall', floors: 2 },
      { id: 'central-atrium', label: 'Central Atrium', widthM: 55, depthM: 45, heightM: 65, offsetX: 0, offsetZ: 0, kind: 'atrium', floors: 5 },
      { id: 'nav-chamber', label: 'Navigation Chamber', widthM: 35, depthM: 30, heightM: 25, offsetX: -36, offsetZ: 28, kind: 'hall', floors: 2 },
      { id: 'identity-gallery', label: 'Identity Gallery', widthM: 30, depthM: 25, heightM: 15, offsetX: 36, offsetZ: 28, kind: 'hall', floors: 1 },
      { id: 'notify-chamber', label: 'Notification Chamber', widthM: 20, depthM: 15, heightM: 12, offsetX: 48, offsetZ: -26, kind: 'wing', floors: 1 },
      { id: 'main-stair', label: 'Main Staircase Zone', widthM: 25, depthM: 20, heightM: 18, offsetX: -48, offsetZ: -26, kind: 'hall', floors: 2 },
      { id: 'east-wing', label: 'East Connecting Wing', widthM: 40, depthM: 20, heightM: 20, offsetX: 60, offsetZ: 0, kind: 'wing', floors: 2 },
      { id: 'west-wing', label: 'West Connecting Wing', widthM: 40, depthM: 20, heightM: 20, offsetX: -60, offsetZ: 0, kind: 'wing', floors: 2 },
      { id: 'north-plaza', label: 'North Entrance Plaza', widthM: 100, depthM: 65, heightM: 0.4, offsetX: 0, offsetZ: -95, kind: 'plaza' },
      { id: 'south-terrace', label: 'South Terrace', widthM: 65, depthM: 35, heightM: 0.6, offsetX: 0, offsetZ: 68, kind: 'deck' },
    ],
  },
  {
    id: 'project-district',
    code: '02',
    name: 'Project District',
    route: '/discover',
    linkedAppDistrict: 'projects',
    planX: 3150,
    planZ: 2855,
    widthM: 280,
    depthM: 220,
    principalBuilding: { widthM: 210, depthM: 150, floors: 6, maxHeightM: 110 },
    silhouetteStyle: 'cantilever-campus',
    entranceOffset: { x: -120, z: 30 },
    exitOffset: { x: 120, z: 30 },
    cameraApproachOffset: { x: -190, y: 82, z: 185 },
    cameraLookOffset: { x: 0, y: 28, z: 0 },
    loadingPriority: 92,
    connections: ['central-nexus', 'exchange', 'the-academy', 'task-court'],
    materials: {
      primaryStoneHex: 0xaab0b8, // refined architectural concrete
      secondaryMatHex: 0xc8ced6, // satin aluminium
      metalHex: 0xbac3cf, // titanium
      accentMetalHex: 0x3b4252, // anodized dark aluminium
      glassHex: 0x99b8d4,
      woodHex: null,
      primaryLightHex: 0xffffff,
      secondaryLightHex: 0xdce6f2,
      accentLightHex: 0x8ea4d2,
      primaryRoughness: 0.45,
      metalness: 0.62,
      summary: 'Satin titanium, anodized aluminium, transparent glazing, refined concrete & white architectural light.',
    },
    components: [
      { id: 'central-hall', label: 'Central Hall', widthM: 60, depthM: 50, heightM: 55, offsetX: 0, offsetZ: 0, kind: 'atrium', floors: 4 },
      { id: 'creation-pavilion', label: 'Creation Pavilion', widthM: 35, depthM: 30, heightM: 22, offsetX: -72, offsetZ: 42, kind: 'hall', floors: 2 },
      { id: 'workspace-wing', label: 'Workspace Wing', widthM: 65, depthM: 45, heightM: 30, offsetX: -62, offsetZ: -26, kind: 'wing', floors: 4 },
      { id: 'collab-wing', label: 'Collaboration Wing', widthM: 50, depthM: 35, heightM: 25, offsetX: 58, offsetZ: -32, kind: 'wing', floors: 3 },
      { id: 'exhibition-hall', label: 'Exhibition Hall', widthM: 45, depthM: 35, heightM: 28, offsetX: 64, offsetZ: 36, kind: 'hall', floors: 2 },
      { id: 'milestone-tower', label: 'Milestone Tower', widthM: 25, depthM: 25, heightM: 75, offsetX: 48, offsetZ: -6, kind: 'tower', floors: 12 },
      { id: 'project-courtyard', label: 'Project Courtyard', widthM: 85, depthM: 65, heightM: 0.4, offsetX: -4, offsetZ: 64, kind: 'courtyard' },
      { id: 'elevated-bridge', label: 'Elevated Bridge', widthM: 30, depthM: 70, heightM: 18, offsetX: -8, offsetZ: -12, kind: 'bridge' },
      { id: 'exterior-plaza', label: 'Exterior Plaza', widthM: 100, depthM: 60, heightM: 0.35, offsetX: -88, offsetZ: 74, kind: 'plaza' },
    ],
  },
  {
    id: 'task-court',
    code: '03',
    name: 'Task Court',
    route: '/dashboard',
    linkedAppDistrict: 'dashboard',
    planX: 2910,
    planZ: 3225,
    widthM: 200,
    depthM: 170,
    principalBuilding: { widthM: 145, depthM: 120, floors: 4, maxHeightM: 75 },
    silhouetteStyle: 'layered-terraces',
    entranceOffset: { x: 0, z: -80 },
    exitOffset: { x: 0, z: 80 },
    cameraApproachOffset: { x: 145, y: 66, z: 165 },
    cameraLookOffset: { x: 0, y: 18, z: 0 },
    loadingPriority: 88,
    connections: ['central-nexus', 'commons', 'frontier', 'project-district'],
    materials: {
      primaryStoneHex: 0x9fa3aa, // layered stone
      secondaryMatHex: 0x737780, // concrete
      metalHex: 0x4b515c, // exposed structural steel
      accentMetalHex: 0x8f96a3,
      glassHex: 0x94aec9,
      woodHex: null,
      primaryLightHex: 0xf7f4ef,
      secondaryLightHex: 0xcbd5e1,
      accentLightHex: 0xa78bfa,
      primaryRoughness: 0.72,
      metalness: 0.38,
      summary: 'Layered stone terraces, exposed structural metal, concrete bridges & architectural light channels.',
    },
    components: [
      { id: 'workflow-hall', label: 'Main Workflow Hall', widthM: 55, depthM: 45, heightM: 38, offsetX: 0, offsetZ: -20, kind: 'hall', floors: 3 },
      { id: 'backlog', label: 'Backlog Territory', widthM: 35, depthM: 30, heightM: 18, offsetX: -58, offsetZ: -22, kind: 'territory', floors: 2 },
      { id: 'in-progress', label: 'In Progress Territory', widthM: 35, depthM: 30, heightM: 22, offsetX: -20, offsetZ: 34, kind: 'territory', floors: 2 },
      { id: 'in-review', label: 'In Review Territory', widthM: 35, depthM: 30, heightM: 22, offsetX: 22, offsetZ: 34, kind: 'territory', floors: 2 },
      { id: 'completed', label: 'Completed Territory', widthM: 35, depthM: 30, heightM: 26, offsetX: 58, offsetZ: -22, kind: 'territory', floors: 3 },
      { id: 'assign-ws', label: 'Assignment Workspace', widthM: 35, depthM: 25, heightM: 15, offsetX: -54, offsetZ: 42, kind: 'wing', floors: 2 },
      { id: 'creation-pav', label: 'Creation Pavilion', widthM: 25, depthM: 20, heightM: 12, offsetX: 54, offsetZ: 42, kind: 'wing', floors: 1 },
      { id: 'central-courtyard', label: 'Central Courtyard', widthM: 65, depthM: 55, heightM: 0.4, offsetX: 0, offsetZ: 6, kind: 'courtyard' },
      { id: 'obs-deck', label: 'Observation Deck', widthM: 35, depthM: 20, heightM: 18, offsetX: 0, offsetZ: -60, kind: 'deck' },
    ],
  },
  {
    id: 'archive',
    code: '04',
    name: 'Archive',
    route: '/repositories',
    linkedAppDistrict: 'discover',
    planX: 2580,
    planZ: 2855,
    widthM: 190,
    depthM: 150,
    principalBuilding: { widthM: 135, depthM: 105, floors: 7, maxHeightM: 85 },
    silhouetteStyle: 'clerestory-library',
    entranceOffset: { x: 92, z: 0 },
    exitOffset: { x: 0, z: 72 },
    cameraApproachOffset: { x: -145, y: 66, z: 145 },
    cameraLookOffset: { x: 0, y: 22, z: 0 },
    loadingPriority: 74,
    connections: ['central-nexus', 'commons', 'observatory'],
    materials: {
      primaryStoneHex: 0xd6c8b2, // warm limestone
      secondaryMatHex: 0xb9aa93, // travertine
      metalHex: 0x6e563f, // dark architectural bronze
      accentMetalHex: 0x9b8265,
      glassHex: 0xbfd0df,
      woodHex: 0x6b4c35, // warm walnut timber
      primaryLightHex: 0xfff3de,
      secondaryLightHex: 0xe6dcc9,
      accentLightHex: 0xc29e68,
      primaryRoughness: 0.82,
      metalness: 0.14,
      summary: 'Warm limestone, travertine, dark bronze, walnut timber stacks & soft natural skylight.',
    },
    components: [
      { id: 'main-library', label: 'Main Library Hall', widthM: 65, depthM: 45, heightM: 55, offsetX: 0, offsetZ: -8, kind: 'hall', floors: 6 },
      { id: 'knowledge-galleries', label: 'Knowledge Galleries', widthM: 45, depthM: 35, heightM: 30, offsetX: -48, offsetZ: -12, kind: 'wing', floors: 4 },
      { id: 'reading-chamber', label: 'Reading Chamber', widthM: 30, depthM: 25, heightM: 18, offsetX: 48, offsetZ: -12, kind: 'hall', floors: 2 },
      { id: 'doc-archive', label: 'Document Archive', widthM: 35, depthM: 30, heightM: 25, offsetX: -36, offsetZ: 34, kind: 'wing', floors: 4 },
      { id: 'research-room', label: 'Research Room', widthM: 30, depthM: 25, heightM: 20, offsetX: 36, offsetZ: 34, kind: 'wing', floors: 3 },
      { id: 'digital-archive', label: 'Digital Archive Chamber', widthM: 25, depthM: 20, heightM: 18, offsetX: 0, offsetZ: -44, kind: 'wing', floors: 2 },
      { id: 'exhibition-gallery', label: 'Exhibition Gallery', widthM: 40, depthM: 25, heightM: 22, offsetX: 0, offsetZ: 38, kind: 'hall', floors: 2 },
      { id: 'exterior-garden', label: 'Exterior Garden', widthM: 60, depthM: 40, heightM: 0.4, offsetX: -62, offsetZ: 48, kind: 'garden' },
    ],
  },
  {
    id: 'observatory',
    code: '05',
    name: 'Observatory',
    route: '/discover?view=roadmap',
    linkedAppDistrict: 'discover',
    planX: 2920,
    planZ: 2375,
    widthM: 160,
    depthM: 140,
    principalBuilding: { widthM: 110, depthM: 100, floors: 5, maxHeightM: 130 },
    silhouetteStyle: 'spire-observatory',
    entranceOffset: { x: 0, z: 66 },
    exitOffset: { x: 76, z: 0 },
    cameraApproachOffset: { x: -165, y: 92, z: 165 },
    cameraLookOffset: { x: 0, y: 42, z: 0 },
    loadingPriority: 78,
    connections: ['central-nexus', 'the-academy', 'archive'],
    materials: {
      primaryStoneHex: 0xdedbd5, // pale stone
      secondaryMatHex: 0xc2c7d0, // satin silver
      metalHex: 0xd0d6de, // reflective titanium
      accentMetalHex: 0x5f6b7d,
      glassHex: 0xaed2ee,
      woodHex: null,
      primaryLightHex: 0xf7fbff,
      secondaryLightHex: 0xdce8f8,
      accentLightHex: 0xbacbe2,
      primaryRoughness: 0.34,
      metalness: 0.72,
      summary: 'Reflective titanium, structural glass, pale stone, grand skylights & white architectural light.',
    },
    components: [
      { id: 'main-obs', label: 'Main Observatory', widthM: 75, depthM: 55, heightM: 65, offsetX: 0, offsetZ: 0, kind: 'dome', floors: 4 },
      { id: 'obs-chamber', label: 'Observation Chamber', widthM: 40, depthM: 35, heightM: 35, offsetX: 0, offsetZ: 0, kind: 'atrium', floors: 3 },
      { id: 'milestone-gallery', label: 'Milestone Gallery', widthM: 35, depthM: 25, heightM: 25, offsetX: -42, offsetZ: 18, kind: 'wing', floors: 2 },
      { id: 'roadmap-chamber', label: 'Roadmap Chamber', widthM: 40, depthM: 30, heightM: 30, offsetX: 40, offsetZ: 18, kind: 'wing', floors: 3 },
      { id: 'progress-hall', label: 'Progress Hall', widthM: 35, depthM: 30, heightM: 28, offsetX: 0, offsetZ: 42, kind: 'hall', floors: 2 },
      { id: 'obs-tower', label: 'Observation Tower', widthM: 25, depthM: 25, heightM: 130, offsetX: 0, offsetZ: -24, kind: 'tower', floors: 22 },
      { id: 'elevated-deck', label: 'Elevated Deck', widthM: 30, depthM: 25, heightM: 70, offsetX: 0, offsetZ: -24, kind: 'deck' },
      { id: 'exterior-plaza', label: 'Exterior Plaza', widthM: 75, depthM: 50, heightM: 0.4, offsetX: 0, offsetZ: 56, kind: 'plaza' },
    ],
  },
  {
    id: 'commons',
    code: '06',
    name: 'Commons',
    route: '/community',
    linkedAppDistrict: 'community',
    planX: 2580,
    planZ: 3225,
    widthM: 200,
    depthM: 170,
    principalBuilding: { widthM: 150, depthM: 120, floors: 4, maxHeightM: 70 },
    silhouetteStyle: 'timber-pavilion',
    entranceOffset: { x: 96, z: 0 },
    exitOffset: { x: 0, z: -80 },
    cameraApproachOffset: { x: -155, y: 62, z: 165 },
    cameraLookOffset: { x: 0, y: 18, z: 0 },
    loadingPriority: 72,
    connections: ['archive', 'task-court'],
    materials: {
      primaryStoneHex: 0xcfc4b4, // warm stone
      secondaryMatHex: 0xa6896b, // natural wood accents
      metalHex: 0x60656d,
      accentMetalHex: 0x8d7252,
      glassHex: 0xbcd1db,
      woodHex: 0x8c6343, // natural warm timber
      primaryLightHex: 0xfff4e0,
      secondaryLightHex: 0xe6dac6,
      accentLightHex: 0x7cb387,
      primaryRoughness: 0.85,
      metalness: 0.1,
      summary: 'Warm stone, natural timber, welcoming glazing, soft neutral light & landscaped courtyards.',
    },
    components: [
      { id: 'gathering-hall', label: 'Main Gathering Hall', widthM: 60, depthM: 45, heightM: 35, offsetX: 0, offsetZ: -12, kind: 'hall', floors: 3 },
      { id: 'collab-chamber', label: 'Collaboration Chamber', widthM: 40, depthM: 30, heightM: 25, offsetX: -52, offsetZ: -16, kind: 'wing', floors: 2 },
      { id: 'meeting-pavilion', label: 'Meeting Pavilion', widthM: 30, depthM: 25, heightM: 18, offsetX: 52, offsetZ: -16, kind: 'hall', floors: 2 },
      { id: 'team-gallery', label: 'Team Gallery', widthM: 40, depthM: 30, heightM: 25, offsetX: -42, offsetZ: 34, kind: 'wing', floors: 2 },
      { id: 'community-theatre', label: 'Community Theatre', widthM: 45, depthM: 35, heightM: 28, offsetX: 42, offsetZ: 34, kind: 'dome', floors: 2 },
      { id: 'comms-hub', label: 'Communication Hub', widthM: 25, depthM: 20, heightM: 18, offsetX: 0, offsetZ: 36, kind: 'wing', floors: 2 },
      { id: 'gathering-plaza', label: 'Gathering Plaza', widthM: 85, depthM: 60, heightM: 0.4, offsetX: 0, offsetZ: 60, kind: 'plaza' },
      { id: 'garden-courtyard', label: 'Garden Courtyard', widthM: 65, depthM: 45, heightM: 0.35, offsetX: -60, offsetZ: -54, kind: 'garden' },
    ],
  },
  {
    id: 'frontier',
    code: '07',
    name: 'Frontier',
    route: '/gaming',
    linkedAppDistrict: 'gaming',
    planX: 3550,
    planZ: 3225,
    widthM: 240,
    depthM: 190,
    principalBuilding: { widthM: 180, depthM: 145, floors: 5, maxHeightM: 100 },
    silhouetteStyle: 'arena-citadel',
    entranceOffset: { x: -116, z: 0 },
    exitOffset: { x: 0, z: -90 },
    cameraApproachOffset: { x: 185, y: 84, z: 185 },
    cameraLookOffset: { x: 0, y: 28, z: 0 },
    loadingPriority: 68,
    connections: ['task-court', 'exchange'],
    materials: {
      primaryStoneHex: 0x5c6069, // sculpted dark concrete
      secondaryMatHex: 0x3b3f4a, // dark architectural metal
      metalHex: 0x454a57,
      accentMetalHex: 0x9aa3b2,
      glassHex: 0x6c809e,
      woodHex: null,
      primaryLightHex: 0xeef2f9,
      secondaryLightHex: 0xaab4cf,
      accentLightHex: 0x8b5cf6,
      primaryRoughness: 0.62,
      metalness: 0.56,
      summary: 'Dark architectural metal, sculpted concrete, dramatic cantilevers & restrained electric accents.',
    },
    components: [
      { id: 'main-arena', label: 'Main Arena', widthM: 85, depthM: 65, heightM: 55, offsetX: 0, offsetZ: 0, kind: 'dome', floors: 4 },
      { id: 'prog-hall', label: 'Progression Hall', widthM: 50, depthM: 35, heightM: 35, offsetX: -62, offsetZ: -26, kind: 'wing', floors: 3 },
      { id: 'gaming-chamber', label: 'Gaming Chamber', widthM: 40, depthM: 30, heightM: 25, offsetX: 62, offsetZ: -26, kind: 'hall', floors: 2 },
      { id: 'competition-arena', label: 'Competition Arena', widthM: 60, depthM: 45, heightM: 40, offsetX: -54, offsetZ: 42, kind: 'hall', floors: 3 },
      { id: 'nysor-tower', label: 'Nysor Progression Tower', widthM: 25, depthM: 25, heightM: 100, offsetX: 62, offsetZ: 28, kind: 'tower', floors: 18 },
      { id: 'ach-gallery', label: 'Achievement Gallery', widthM: 40, depthM: 25, heightM: 22, offsetX: 0, offsetZ: -56, kind: 'wing', floors: 2 },
      { id: 'spectator-gallery', label: 'Spectator Gallery', widthM: 45, depthM: 30, heightM: 28, offsetX: 0, offsetZ: 56, kind: 'wing', floors: 2 },
      { id: 'event-plaza', label: 'Event Plaza', widthM: 100, depthM: 70, heightM: 0.4, offsetX: -72, offsetZ: 68, kind: 'plaza' },
    ],
  },
  {
    id: 'exchange',
    code: '08',
    name: 'Exchange',
    route: '/wallet',
    linkedAppDistrict: 'wallet',
    planX: 3550,
    planZ: 2855,
    widthM: 150,
    depthM: 120,
    principalBuilding: { widthM: 110, depthM: 90, floors: 5, maxHeightM: 65 },
    silhouetteStyle: 'vault-hall',
    entranceOffset: { x: -72, z: 0 },
    exitOffset: { x: 0, z: 56 },
    cameraApproachOffset: { x: 155, y: 62, z: 145 },
    cameraLookOffset: { x: 0, y: 18, z: 0 },
    loadingPriority: 70,
    connections: ['project-district', 'frontier'],
    materials: {
      primaryStoneHex: 0xc9c6bf, // polished stone
      secondaryMatHex: 0xadb3bd, // brushed titanium
      metalHex: 0xb08f60, // refined architectural bronze
      accentMetalHex: 0x707782,
      glassHex: 0xa6bdce,
      woodHex: null,
      primaryLightHex: 0xfff8ed,
      secondaryLightHex: 0xd9e0eb,
      accentLightHex: 0xc4a168,
      primaryRoughness: 0.36,
      metalness: 0.58,
      summary: 'Polished stone, brushed titanium, architectural glass & refined bronze separating DP vs Commerce.',
    },
    components: [
      { id: 'main-exchange', label: 'Main Exchange Hall', widthM: 55, depthM: 40, heightM: 35, offsetX: 0, offsetZ: 0, kind: 'hall', floors: 4 },
      { id: 'dp-vault', label: 'DP Wallet Chamber', widthM: 30, depthM: 25, heightM: 20, offsetX: -36, offsetZ: -24, kind: 'wing', floors: 2 },
      { id: 'commerce-pavilion', label: 'Commerce Pavilion', widthM: 45, depthM: 30, heightM: 25, offsetX: 34, offsetZ: -24, kind: 'hall', floors: 2 },
      { id: 'tx-workspace', label: 'Transaction Workspace', widthM: 25, depthM: 20, heightM: 16, offsetX: -32, offsetZ: 28, kind: 'wing', floors: 2 },
      { id: 'financial-gallery', label: 'Financial Gallery', widthM: 30, depthM: 20, heightM: 18, offsetX: 32, offsetZ: 28, kind: 'wing', floors: 2 },
      { id: 'entrance-plaza', label: 'Entrance Plaza', widthM: 60, depthM: 40, heightM: 0.35, offsetX: -48, offsetZ: 42, kind: 'plaza' },
    ],
  },
  {
    id: 'the-academy',
    code: '09',
    name: 'The Academy',
    route: '/academy',
    linkedAppDistrict: 'academy',
    planX: 3200,
    planZ: 2375,
    widthM: 240,
    depthM: 180,
    principalBuilding: { widthM: 160, depthM: 120, floors: 7, maxHeightM: 120 },
    silhouetteStyle: 'university-complex',
    entranceOffset: { x: 0, z: 86 },
    exitOffset: { x: -116, z: 0 },
    cameraApproachOffset: { x: 185, y: 88, z: 195 },
    cameraLookOffset: { x: 0, y: 30, z: 0 },
    loadingPriority: 84,
    connections: ['observatory', 'project-district'],
    materials: {
      primaryStoneHex: 0xddd7cb, // light limestone
      secondaryMatHex: 0xaab0b8, // architectural concrete
      metalHex: 0xc8cfd8, // brushed aluminium
      accentMetalHex: 0x5c6370,
      glassHex: 0xaec8e0,
      woodHex: 0x8f6b47, // warm timber
      primaryLightHex: 0xfff8ef,
      secondaryLightHex: 0xdce6f7,
      accentLightHex: 0x7c8cf8,
      primaryRoughness: 0.7,
      metalness: 0.28,
      summary: 'Light limestone, architectural concrete, brushed aluminium, warm timber, glass atriums & bright skylights.',
    },
    components: [
      { id: 'grand-atrium', label: 'Grand Atrium', widthM: 55, depthM: 45, heightM: 65, offsetX: 0, offsetZ: 12, kind: 'atrium', floors: 6 },
      { id: 'language-atrium', label: 'Language Atrium', widthM: 45, depthM: 35, heightM: 35, offsetX: -54, offsetZ: 18, kind: 'dome', floors: 3 },
      { id: 'arch-hall', label: 'Architecture Hall', widthM: 55, depthM: 40, heightM: 42, offsetX: 54, offsetZ: 18, kind: 'hall', floors: 4 },
      { id: 'dev-labs', label: 'Development Laboratories', widthM: 65, depthM: 45, heightM: 30, offsetX: -56, offsetZ: -32, kind: 'wing', floors: 4 },
      { id: 'knowledge-lib', label: 'Knowledge Library', widthM: 60, depthM: 45, heightM: 48, offsetX: 0, offsetZ: -44, kind: 'hall', floors: 6 },
      { id: 'lecture-theatre', label: 'Lecture Theatre', widthM: 45, depthM: 35, heightM: 28, offsetX: 58, offsetZ: -32, kind: 'dome', floors: 2 },
      { id: 'assignments', label: 'Assignment Chambers', widthM: 45, depthM: 35, heightM: 25, offsetX: -32, offsetZ: -58, kind: 'wing', floors: 3 },
      { id: 'forum', label: 'Discussion Forum', widthM: 35, depthM: 30, heightM: 25, offsetX: 32, offsetZ: -58, kind: 'courtyard', floors: 2 },
      { id: 'ai-mentor', label: 'AI Mentor Chamber', widthM: 30, depthM: 25, heightM: 120, offsetX: 0, offsetZ: -12, kind: 'tower', floors: 18 },
      { id: 'outdoor-courtyard', label: 'Outdoor Courtyard', widthM: 80, depthM: 60, heightM: 0.4, offsetX: 0, offsetZ: 64, kind: 'courtyard' },
      { id: 'entrance-plaza', label: 'Entrance Plaza', widthM: 100, depthM: 65, heightM: 0.35, offsetX: 0, offsetZ: 88, kind: 'plaza' },
    ],
  },
];

export function getMasterplanDistrictById(id: MasterplanDistrictId): MasterplanDistrict {
  return MASTERPLAN_DISTRICTS.find((d) => d.id === id) ?? MASTERPLAN_DISTRICTS[0];
}

export function getMasterplanCenterWorld(d: MasterplanDistrict): { x: number; z: number } {
  return planToWorld(d.planX + d.widthM * 0.5, d.planZ + d.depthM * 0.5);
}

export function getMasterplanRoadSegments(): Array<{
  id: string;
  from: MasterplanDistrictId;
  to: MasterplanDistrictId;
  start: { x: number; z: number };
  end: { x: number; z: number };
  widthM: number;
  kind: 'boulevard' | 'avenue' | 'bridge';
}> {
  const seen = new Set<string>();
  const segments: Array<{
    id: string;
    from: MasterplanDistrictId;
    to: MasterplanDistrictId;
    start: { x: number; z: number };
    end: { x: number; z: number };
    widthM: number;
    kind: 'boulevard' | 'avenue' | 'bridge';
  }> = [];

  for (const a of MASTERPLAN_DISTRICTS) {
    for (const bId of a.connections) {
      const key = [a.id, bId].sort().join('::');
      if (seen.has(key)) continue;
      seen.add(key);
      const b = getMasterplanDistrictById(bId);
      const ca = getMasterplanCenterWorld(a);
      const cb = getMasterplanCenterWorld(b);
      const isMain = a.id === 'central-nexus' || b.id === 'central-nexus' || (a.id === 'observatory' && b.id === 'the-academy');
      const isBridge =
        (a.id === 'project-district' && b.id === 'the-academy') ||
        (a.id === 'task-court' && b.id === 'frontier');
      segments.push({
        id: `road:${key}`,
        from: a.id,
        to: b.id,
        start: ca,
        end: cb,
        widthM: isMain
          ? INFRASTRUCTURE_SPECS.mainBoulevardWidthM
          : isBridge
            ? INFRASTRUCTURE_SPECS.mainBridgeWidthM
            : INFRASTRUCTURE_SPECS.secondaryAvenueWidthM,
        kind: isBridge ? 'bridge' : isMain ? 'boulevard' : 'avenue',
      });
    }
  }
  return segments;
}

export type QualityProfileId = 'ultra' | 'high' | 'balanced' | 'performance' | 'mobile';
export type GpuClass = 'discrete' | 'integrated-modern' | 'integrated-low' | 'mobile-gpu' | 'software' | 'unknown';

export type QualityProfileDeviceTier =
  | 'low-end-laptop'
  | 'integrated-gpu'
  | 'mid-range-gpu'
  | 'desktop-high-end';

export interface QualityProfileConfig {
  id: QualityProfileId;
  label: string;
  deviceTierLabel: QualityProfileDeviceTier;
  immediateRadiusM: number;
  highRadiusM: number;
  mediumRadiusM: number;
  landmarkRadiusM: number;
  maxConcurrentLoads: number;
  maxConcurrentDecodes: number;
  maxResidentInteriors: number;
  interiorCacheBudgetMb: number;
  shadowMapSize: number;
  enableShadows: boolean;
  pixelRatioCap: number;
  enableAmbientAnimation: boolean;
  enableInteriorLighting: boolean;
  /** Fraction of deterministic boulevard tree instances retained at this tier. */
  treeDensityRatio: number;
  lightingComplexity: 'full' | 'standard' | 'minimal';
  drawDistance: 'far' | 'medium' | 'near';
  crowdDensity: 'high' | 'medium' | 'low' | 'off';
  /** Legacy unified streaming cache ceiling (MB); maintained for backwards compatibility. */
  cacheBudgetMb: number;
  /** Explicit CPU heap/staging memory budget (MB) for world geometry, decoded bitmaps, and cached assets. */
  cpuMemoryBudgetMb: number;
  /** Explicit GPU VRAM budget (MB) for geometry buffers, textures, materials, and render targets. */
  gpuMemoryBudgetMb: number;
  /** Dedicated GPU budget (MB) reserved for render targets (shadow maps, PMREM environment maps, lightmaps). */
  renderTargetBudgetMb: number;
}

export const QUALITY_PROFILES: Record<QualityProfileId, QualityProfileConfig> = {
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    deviceTierLabel: 'desktop-high-end',
    immediateRadiusM: 120,
    highRadiusM: 340,
    mediumRadiusM: 760,
    landmarkRadiusM: 3200,
    maxConcurrentLoads: 8,
    maxConcurrentDecodes: 4,
    maxResidentInteriors: 4,
    interiorCacheBudgetMb: 128,
    shadowMapSize: 2048,
    enableShadows: true,
    pixelRatioCap: 2.0,
    enableAmbientAnimation: true,
    enableInteriorLighting: true,
    treeDensityRatio: 1.0,
    lightingComplexity: 'full',
    drawDistance: 'far',
    crowdDensity: 'high',
    cacheBudgetMb: 512,
    cpuMemoryBudgetMb: 448,
    gpuMemoryBudgetMb: 448,
    renderTargetBudgetMb: 64,
  },
  high: {
    id: 'high',
    label: 'High',
    deviceTierLabel: 'mid-range-gpu',
    immediateRadiusM: 95,
    highRadiusM: 280,
    mediumRadiusM: 640,
    landmarkRadiusM: 2800,
    maxConcurrentLoads: 6,
    maxConcurrentDecodes: 3,
    maxResidentInteriors: 3,
    interiorCacheBudgetMb: 96,
    shadowMapSize: 2048,
    enableShadows: true,
    pixelRatioCap: 1.75,
    enableAmbientAnimation: true,
    enableInteriorLighting: true,
    treeDensityRatio: 0.85,
    lightingComplexity: 'full',
    drawDistance: 'far',
    crowdDensity: 'medium',
    cacheBudgetMb: 384,
    cpuMemoryBudgetMb: 320,
    gpuMemoryBudgetMb: 320,
    renderTargetBudgetMb: 48,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    deviceTierLabel: 'integrated-gpu',
    immediateRadiusM: 80,
    highRadiusM: 220,
    mediumRadiusM: 520,
    landmarkRadiusM: 2400,
    maxConcurrentLoads: 4,
    maxConcurrentDecodes: 2,
    maxResidentInteriors: 2,
    interiorCacheBudgetMb: 64,
    shadowMapSize: 1024,
    enableShadows: false,
    pixelRatioCap: 1.5,
    enableAmbientAnimation: true,
    enableInteriorLighting: true,
    treeDensityRatio: 0.65,
    lightingComplexity: 'standard',
    drawDistance: 'medium',
    crowdDensity: 'medium',
    cacheBudgetMb: 256,
    cpuMemoryBudgetMb: 224,
    gpuMemoryBudgetMb: 224,
    renderTargetBudgetMb: 32,
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    deviceTierLabel: 'integrated-gpu',
    immediateRadiusM: 65,
    highRadiusM: 180,
    mediumRadiusM: 420,
    landmarkRadiusM: 2000,
    maxConcurrentLoads: 3,
    maxConcurrentDecodes: 2,
    maxResidentInteriors: 1,
    interiorCacheBudgetMb: 36,
    shadowMapSize: 1024,
    enableShadows: false,
    pixelRatioCap: 1.25,
    enableAmbientAnimation: true,
    enableInteriorLighting: false,
    treeDensityRatio: 0.45,
    lightingComplexity: 'minimal',
    drawDistance: 'medium',
    crowdDensity: 'low',
    cacheBudgetMb: 192,
    cpuMemoryBudgetMb: 144,
    gpuMemoryBudgetMb: 144,
    renderTargetBudgetMb: 20,
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile',
    deviceTierLabel: 'low-end-laptop',
    immediateRadiusM: 55,
    highRadiusM: 145,
    mediumRadiusM: 340,
    landmarkRadiusM: 1800,
    maxConcurrentLoads: 2,
    maxConcurrentDecodes: 1,
    maxResidentInteriors: 1,
    interiorCacheBudgetMb: 24,
    shadowMapSize: 512,
    enableShadows: false,
    pixelRatioCap: 1.25,
    enableAmbientAnimation: false,
    enableInteriorLighting: false,
    treeDensityRatio: 0.35,
    lightingComplexity: 'minimal',
    drawDistance: 'near',
    crowdDensity: 'low',
    cacheBudgetMb: 128,
    cpuMemoryBudgetMb: 96,
    gpuMemoryBudgetMb: 96,
    renderTargetBudgetMb: 12,
  },
};

export const QUALITY_ORDER: readonly QualityProfileId[] = [
  'mobile',
  'performance',
  'balanced',
  'high',
  'ultra',
];

/**
 * Classify GPU class directly from WebGL `UNMASKED_RENDERER_WEBGL` string.
 * Never relies on viewport size or user-agent heuristics.
 */
export function classifyGpuClass(rendererName: string, isSoftwareGl: boolean): GpuClass {
  if (isSoftwareGl || /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Subzero/i.test(rendererName)) {
    return 'software';
  }
  const r = rendererName || '';
  if (/NVIDIA|GeForce|RTX|GTX|Quadro|Radeon\s+RX\s*[56789]|Radeon\s+PRO|Arc\s+A[57]\d\d/i.test(r)) {
    return 'discrete';
  }
  if (/Apple\s+M[1-9]|Iris(?:\(R\))?\s*Xe|Radeon\s+7[68]0M|Radeon\s+8[689]0M|Arc\s+Graphics/i.test(r)) {
    return 'integrated-modern';
  }
  if (/Mali|Adreno|PowerVR|Apple\s+GPU/i.test(r)) {
    return 'mobile-gpu';
  }
  if (/Intel.*(HD|UHD|Iris)|Radeon\s+Vega|AMD\s+Radeon\(TM\)\s+Graphics|Intel/i.test(r)) {
    return 'integrated-low';
  }
  return 'unknown';
}

export interface QualityCapabilityInput {
  isSoftwareGl: boolean;
  rendererName: string;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  maxTextureSize: number | null;
  saveData?: boolean;
  reducedMotion?: boolean;
  webgl2Supported?: boolean;
}

/**
 * Selects the initial quality profile from actual hardware capabilities and GPU class.
 * Intentionally independent of screen width/height so a 4K laptop with Intel UHD
 * stays on a safe budget while a compact tablet with Apple M2 gets crisp detail.
 */
export function selectInitialQualityProfile(caps: QualityCapabilityInput): QualityProfileId {
  const gpuClass = classifyGpuClass(caps.rendererName, caps.isSoftwareGl);

  if (gpuClass === 'software') return 'performance';
  if (caps.saveData) return 'mobile';

  const mem = caps.deviceMemoryGb;
  const cores = caps.hardwareConcurrency;
  const maxTex = caps.maxTextureSize;

  const constrainedHardware =
    (mem !== null && mem <= 4) ||
    (cores !== null && cores <= 4) ||
    (maxTex !== null && maxTex < 8192);

  if (gpuClass === 'mobile-gpu') {
    if (mem !== null && mem <= 4) return 'mobile';
    return constrainedHardware ? 'mobile' : 'performance';
  }

  if (gpuClass === 'integrated-low') {
    return constrainedHardware ? 'mobile' : 'performance';
  }

  if (gpuClass === 'integrated-modern') {
    if (constrainedHardware) return 'balanced';
    return mem !== null && mem >= 16 && (cores === null || cores >= 8) ? 'high' : 'balanced';
  }

  if (gpuClass === 'discrete') {
    if (constrainedHardware) return 'balanced';
    if (
      caps.webgl2Supported !== false &&
      mem !== null && mem >= 16 &&
      cores !== null && cores >= 8 &&
      maxTex !== null && maxTex >= 16384
    ) {
      return 'ultra';
    }
    return 'high';
  }

  // Unknown GPU: rely strictly on memory, CPU cores, and max texture size
  if (constrainedHardware) return 'performance';
  if (caps.webgl2Supported === false) return 'balanced';
  return 'balanced';
}

/** Hysteresis frame-time governor adjusting quality smoothly without oscillation */
export function selectNextQualityProfile(params: {
  current: QualityProfileId;
  avgFrameMs: number;
  consecutiveSlowFrames: number;
  consecutiveFastFrames: number;
  cooldownFramesRemaining?: number;
  maxProfile?: QualityProfileId;
  transitionActive?: boolean;
}): { next: QualityProfileId; resetCounters: boolean; cooldownFrames?: number } {
  const cooldown = params.cooldownFramesRemaining ?? 0;
  if (cooldown > 0) {
    return { next: params.current, resetCounters: false };
  }
  const idx = QUALITY_ORDER.indexOf(params.current);
  const maxIdx = params.maxProfile ? QUALITY_ORDER.indexOf(params.maxProfile) : QUALITY_ORDER.length - 1;
  // Freeze non-critical tier switches during active portal or camera transitions.
  const isCriticalSlowdown = params.avgFrameMs > 50 && params.consecutiveSlowFrames >= 48;
  if (params.transitionActive && !isCriticalSlowdown) {
    return { next: params.current, resetCounters: false };
  }
  // Adaptive resolution is deliberately tried first; only step down a quality tier
  // after a longer sustained slowdown, once pixel-ratio headroom has been used.
  if (params.avgFrameMs > 28 && params.consecutiveSlowFrames >= 36 && idx > 0) {
    return { next: QUALITY_ORDER[idx - 1], resetCounters: true, cooldownFrames: 90 };
  }
  // Wider deadband (< 11.5ms vs > 28ms) prevents borderline GPUs from oscillating
  if (params.avgFrameMs < 11.5 && params.consecutiveFastFrames >= 45 && idx < Math.min(maxIdx, QUALITY_ORDER.length - 1)) {
    return { next: QUALITY_ORDER[idx + 1], resetCounters: true, cooldownFrames: 60 };
  }
  return { next: params.current, resetCounters: false };
}
