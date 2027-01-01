/**
 * NOCTURNE — Validated Avatar & Hover-Vehicle Customization Schema.
 *
 * Pure deterministic TypeScript module (zero React / DOM / Three.js imports)
 * shared by the personalization persistence layer, realtime protocol
 * validators (Cloudflare DO + Express hub), 3D character/vehicle builders,
 * the live customization preview UI, and automated tests.
 *
 * Security & physics invariants:
 * - Every color must belong to a curated finite palette (or strict safe hex
 *   validator for future extensions) — client input can never inject arbitrary
 *   strings, unbounded payloads, or corrupt materials.
 * - Vehicle cosmetic choices NEVER alter the authoritative physics bounding box
 *   (`VEHICLE_HALF_WIDTH_M`, `VEHICLE_HALF_LENGTH_M`, `VEHICLE_HEIGHT_M`).
 */

export type AvatarHairStyle = 'sculpted' | 'cropped' | 'swept' | 'bob' | 'topknot';
export type AvatarOutfitStyle = 'trench' | 'blazer' | 'tactical' | 'minimal';
export type AvatarAccessoryStyle = 'none' | 'scarf' | 'satchel' | 'visor-band' | 'full-kit';
export type AvatarPresetId = 'architect' | 'courier' | 'vanguard' | 'scholar' | 'envoy' | 'nomad';

export interface AvatarAppearance {
  presetId: AvatarPresetId;
  skinToneHex: number;
  hairStyle: AvatarHairStyle;
  hairColorHex: number;
  outfitStyle: AvatarOutfitStyle;
  upperColorHex: number;
  lowerColorHex: number;
  coatColorHex: number;
  accentColorHex: number;
  footwearColorHex: number;
  accessory: AvatarAccessoryStyle;
}

export type VehiclePresetId = 'phantom' | 'solstice' | 'cobalt' | 'vanguard' | 'meridian' | 'obsidian';
export type VehiclePropulsionStyle = 'dual-ring' | 'quad-vane' | 'vector-fin';
export type VehicleDecalStyle = 'none' | 'center-stripe' | 'chevron' | 'side-band';

export interface VehicleAppearance {
  presetId: VehiclePresetId;
  bodyColorHex: number;
  trimColorHex: number;
  canopyTintHex: number;
  emissiveColorHex: number;
  underglowColorHex: number;
  propulsionStyle: VehiclePropulsionStyle;
  decalStyle: VehicleDecalStyle;
}

export interface ColorSwatch {
  label: string;
  hex: number;
}

export const AVATAR_SKIN_TONES: readonly ColorSwatch[] = Object.freeze([
  { label: 'Alabaster', hex: 0xe6d3c2 },
  { label: 'Sand', hex: 0xd8b89d },
  { label: 'Warm Honey', hex: 0xc99c7c },
  { label: 'Ochre', hex: 0xb0805c },
  { label: 'Umber', hex: 0x875c42 },
  { label: 'Espresso', hex: 0x5d3d2c },
]);

export const AVATAR_HAIR_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Obsidian', hex: 0x161922 },
  { label: 'Graphite', hex: 0x303645 },
  { label: 'Chestnut', hex: 0x4b3328 },
  { label: 'Copper', hex: 0x7a4830 },
  { label: 'Silver Mist', hex: 0x9fa7b8 },
  { label: 'Platinum', hex: 0xd3d8e2 },
  { label: 'Midnight Teal', hex: 0x24495c },
  { label: 'Violet Slate', hex: 0x4a3a66 },
]);

/** Matches legacy `AVATAR_COAT_PALETTE` plus curated modern Nocturne tones. */
export const AVATAR_COAT_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Slate', hex: 0x6d798f },
  { label: 'Steel Blue', hex: 0x58718c },
  { label: 'Muted Violet', hex: 0x7b6d8f },
  { label: 'Sage Pine', hex: 0x5c7366 },
  { label: 'Warm Stone', hex: 0x786c5f },
  { label: 'Dusk Plum', hex: 0x6e5c82 },
  { label: 'Cobalt Grey', hex: 0x516885 },
  { label: 'Bronze Umber', hex: 0x8c705a },
  { label: 'Obsidian Weave', hex: 0x252c38 },
  { label: 'Pearl Shell', hex: 0xc7ccd6 },
  { label: 'Deep Teal', hex: 0x2c5c66 },
  { label: 'Crimson Ash', hex: 0x7d3b46 },
]);

export const AVATAR_UPPER_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Carbon', hex: 0x222836 },
  { label: 'Ivory Knit', hex: 0xc8cdd8 },
  { label: 'Slate Blue', hex: 0x3e5673 },
  { label: 'Moss', hex: 0x3e5749 },
  { label: 'Plum Dusk', hex: 0x4d3c5c },
  { label: 'Warm Sand', hex: 0x9c8b78 },
  { label: 'Cerulean', hex: 0x2f6a82 },
  { label: 'Oxblood', hex: 0x662f38 },
]);

export const AVATAR_LOWER_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Nightfall', hex: 0x1e2430 },
  { label: 'Charcoal', hex: 0x2f3542 },
  { label: 'Ash Grey', hex: 0x525a69 },
  { label: 'Taupe', hex: 0x5b524a },
  { label: 'Indigo', hex: 0x2c3854 },
  { label: 'Olive Slate', hex: 0x374239 },
]);

export const AVATAR_ACCENT_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Cyan Pulse', hex: 0x48d8ff },
  { label: 'Amber Signal', hex: 0xffb454 },
  { label: 'Violet Arc', hex: 0xa78bfa },
  { label: 'Emerald', hex: 0x34d399 },
  { label: 'Coral Flame', hex: 0xff6b7a },
  { label: 'Ice White', hex: 0xe6f4ff },
]);

export const AVATAR_FOOTWEAR_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Void Black', hex: 0x141821 },
  { label: 'Graphite', hex: 0x2d3340 },
  { label: 'Stone White', hex: 0xbcc3cf },
  { label: 'Saddle', hex: 0x5a3e2e },
  { label: 'Cobalt Trim', hex: 0x2f4d6b },
]);

export const AVATAR_HAIR_STYLES: readonly { id: AvatarHairStyle; label: string }[] = Object.freeze([
  { id: 'sculpted', label: 'Sculpted' },
  { id: 'cropped', label: 'Cropped' },
  { id: 'swept', label: 'Swept' },
  { id: 'bob', label: 'Layered Bob' },
  { id: 'topknot', label: 'Topknot' },
]);

export const AVATAR_OUTFIT_STYLES: readonly { id: AvatarOutfitStyle; label: string }[] = Object.freeze([
  { id: 'trench', label: 'Tech Trench' },
  { id: 'blazer', label: 'Tailored Blazer' },
  { id: 'tactical', label: 'Field Jacket' },
  { id: 'minimal', label: 'Studio Shell' },
]);

export const AVATAR_ACCESSORY_STYLES: readonly { id: AvatarAccessoryStyle; label: string }[] = Object.freeze([
  { id: 'full-kit', label: 'Scarf + Satchel' },
  { id: 'scarf', label: 'Aero Scarf' },
  { id: 'satchel', label: 'Data Satchel' },
  { id: 'visor-band', label: 'Optic Visor' },
  { id: 'none', label: 'Minimal' },
]);

export const DEFAULT_AVATAR_APPEARANCE: AvatarAppearance = Object.freeze({
  presetId: 'architect',
  skinToneHex: 0xc99c7c,
  hairStyle: 'sculpted',
  hairColorHex: 0x161922,
  outfitStyle: 'trench',
  upperColorHex: 0x222836,
  lowerColorHex: 0x1e2430,
  coatColorHex: 0x7b6d8f,
  accentColorHex: 0x48d8ff,
  footwearColorHex: 0x141821,
  accessory: 'full-kit',
});

export const AVATAR_PRESETS: readonly { id: AvatarPresetId; label: string; appearance: AvatarAppearance }[] = Object.freeze([
  {
    id: 'architect',
    label: 'Architect',
    appearance: { ...DEFAULT_AVATAR_APPEARANCE },
  },
  {
    id: 'courier',
    label: 'Sky Courier',
    appearance: {
      presetId: 'courier',
      skinToneHex: 0xd8b89d,
      hairStyle: 'swept',
      hairColorHex: 0x4b3328,
      outfitStyle: 'tactical',
      upperColorHex: 0x222836,
      lowerColorHex: 0x2f3542,
      coatColorHex: 0x2c5c66,
      accentColorHex: 0x34d399,
      footwearColorHex: 0xbcc3cf,
      accessory: 'visor-band',
    },
  },
  {
    id: 'vanguard',
    label: 'Vanguard',
    appearance: {
      presetId: 'vanguard',
      skinToneHex: 0x875c42,
      hairStyle: 'cropped',
      hairColorHex: 0x161922,
      outfitStyle: 'tactical',
      upperColorHex: 0x222836,
      lowerColorHex: 0x1e2430,
      coatColorHex: 0x252c38,
      accentColorHex: 0xffb454,
      footwearColorHex: 0x141821,
      accessory: 'satchel',
    },
  },
  {
    id: 'scholar',
    label: 'Scholar',
    appearance: {
      presetId: 'scholar',
      skinToneHex: 0xe6d3c2,
      hairStyle: 'bob',
      hairColorHex: 0x7a4830,
      outfitStyle: 'blazer',
      upperColorHex: 0xc8cdd8,
      lowerColorHex: 0x5b524a,
      coatColorHex: 0x786c5f,
      accentColorHex: 0xa78bfa,
      footwearColorHex: 0x5a3e2e,
      accessory: 'scarf',
    },
  },
  {
    id: 'envoy',
    label: 'Envoy',
    appearance: {
      presetId: 'envoy',
      skinToneHex: 0xb0805c,
      hairStyle: 'topknot',
      hairColorHex: 0x303645,
      outfitStyle: 'minimal',
      upperColorHex: 0xc8cdd8,
      lowerColorHex: 0x2c3854,
      coatColorHex: 0xc7ccd6,
      accentColorHex: 0x48d8ff,
      footwearColorHex: 0x2f4d6b,
      accessory: 'visor-band',
    },
  },
  {
    id: 'nomad',
    label: 'Nomad',
    appearance: {
      presetId: 'nomad',
      skinToneHex: 0x5d3d2c,
      hairStyle: 'cropped',
      hairColorHex: 0xd3d8e2,
      outfitStyle: 'trench',
      upperColorHex: 0x662f38,
      lowerColorHex: 0x2f3542,
      coatColorHex: 0x7d3b46,
      accentColorHex: 0xff6b7a,
      footwearColorHex: 0x141821,
      accessory: 'full-kit',
    },
  },
]);

export const VEHICLE_BODY_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Obsidian Alloy', hex: 0x2a3345 },
  { label: 'Glacier White', hex: 0xcbd5e1 },
  { label: 'Cobalt Aero', hex: 0x1f4f7d },
  { label: 'Emerald Carbon', hex: 0x1e5749 },
  { label: 'Crimson Oxide', hex: 0x7d2638 },
  { label: 'Solar Amber', hex: 0x9b6424 },
  { label: 'Nocturne Violet', hex: 0x4b3570 },
  { label: 'Graphite Matte', hex: 0x374151 },
  { label: 'Titanium Silver', hex: 0x8b98ab },
]);

export const VEHICLE_TRIM_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Brushed Steel', hex: 0x64748b },
  { label: 'Anodized Dark', hex: 0x1e293b },
  { label: 'Champagne Gold', hex: 0xbfa065 },
  { label: 'Silver Chrome', hex: 0xbac7d6 },
  { label: 'Carbon Matte', hex: 0x272d38 },
]);

export const VEHICLE_CANOPY_TINTS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Smoked Cyan', hex: 0x0c2438 },
  { label: 'Obsidian Tint', hex: 0x0f172a },
  { label: 'Amber Glass', hex: 0x2e2112 },
  { label: 'Violet Glass', hex: 0x1e1836 },
  { label: 'Clear Ice', hex: 0x264154 },
]);

export const VEHICLE_EMISSIVE_COLORS: readonly ColorSwatch[] = Object.freeze([
  { label: 'Cyan Core', hex: 0x38bdf8 },
  { label: 'Ice White', hex: 0xe0f2fe },
  { label: 'Solar Gold', hex: 0xfbbf24 },
  { label: 'Pulse Violet', hex: 0xa78bfa },
  { label: 'Emerald Ion', hex: 0x34d399 },
  { label: 'Laser Rose', hex: 0xfb7185 },
]);

export const VEHICLE_PROPULSION_STYLES: readonly { id: VehiclePropulsionStyle; label: string }[] = Object.freeze([
  { id: 'dual-ring', label: 'Dual Ring' },
  { id: 'quad-vane', label: 'Quad Vane' },
  { id: 'vector-fin', label: 'Vector Fin' },
]);

export const VEHICLE_DECAL_STYLES: readonly { id: VehicleDecalStyle; label: string }[] = Object.freeze([
  { id: 'none', label: 'Clean Hull' },
  { id: 'center-stripe', label: 'Aero Stripe' },
  { id: 'chevron', label: 'Chevron Arc' },
  { id: 'side-band', label: 'Side Band' },
]);

export const DEFAULT_VEHICLE_APPEARANCE: VehicleAppearance = Object.freeze({
  presetId: 'phantom',
  bodyColorHex: 0x2a3345,
  trimColorHex: 0x64748b,
  canopyTintHex: 0x0c2438,
  emissiveColorHex: 0x38bdf8,
  underglowColorHex: 0x38bdf8,
  propulsionStyle: 'dual-ring',
  decalStyle: 'center-stripe',
});

export const VEHICLE_PRESETS: readonly { id: VehiclePresetId; label: string; appearance: VehicleAppearance }[] = Object.freeze([
  {
    id: 'phantom',
    label: 'Phantom',
    appearance: { ...DEFAULT_VEHICLE_APPEARANCE },
  },
  {
    id: 'solstice',
    label: 'Solstice',
    appearance: {
      presetId: 'solstice',
      bodyColorHex: 0xcbd5e1,
      trimColorHex: 0x1e293b,
      canopyTintHex: 0x0f172a,
      emissiveColorHex: 0xfbbf24,
      underglowColorHex: 0xfbbf24,
      propulsionStyle: 'vector-fin',
      decalStyle: 'center-stripe',
    },
  },
  {
    id: 'cobalt',
    label: 'Cobalt GT',
    appearance: {
      presetId: 'cobalt',
      bodyColorHex: 0x1f4f7d,
      trimColorHex: 0xbac7d6,
      canopyTintHex: 0x0c2438,
      emissiveColorHex: 0xe0f2fe,
      underglowColorHex: 0x38bdf8,
      propulsionStyle: 'quad-vane',
      decalStyle: 'side-band',
    },
  },
  {
    id: 'vanguard',
    label: 'Vanguard',
    appearance: {
      presetId: 'vanguard',
      bodyColorHex: 0x7d2638,
      trimColorHex: 0x272d38,
      canopyTintHex: 0x0f172a,
      emissiveColorHex: 0xfb7185,
      underglowColorHex: 0xfb7185,
      propulsionStyle: 'vector-fin',
      decalStyle: 'chevron',
    },
  },
  {
    id: 'meridian',
    label: 'Meridian',
    appearance: {
      presetId: 'meridian',
      bodyColorHex: 0x1e5749,
      trimColorHex: 0xbfa065,
      canopyTintHex: 0x2e2112,
      emissiveColorHex: 0x34d399,
      underglowColorHex: 0x34d399,
      propulsionStyle: 'dual-ring',
      decalStyle: 'side-band',
    },
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    appearance: {
      presetId: 'obsidian',
      bodyColorHex: 0x4b3570,
      trimColorHex: 0x1e293b,
      canopyTintHex: 0x1e1836,
      emissiveColorHex: 0xa78bfa,
      underglowColorHex: 0xa78bfa,
      propulsionStyle: 'quad-vane',
      decalStyle: 'none',
    },
  },
]);

const SKIN_SET = new Set(AVATAR_SKIN_TONES.map((s) => s.hex));
const HAIR_COLOR_SET = new Set(AVATAR_HAIR_COLORS.map((s) => s.hex));
const COAT_COLOR_SET = new Set(AVATAR_COAT_COLORS.map((s) => s.hex));
const UPPER_COLOR_SET = new Set(AVATAR_UPPER_COLORS.map((s) => s.hex));
const LOWER_COLOR_SET = new Set(AVATAR_LOWER_COLORS.map((s) => s.hex));
const ACCENT_COLOR_SET = new Set(AVATAR_ACCENT_COLORS.map((s) => s.hex));
const FOOTWEAR_COLOR_SET = new Set(AVATAR_FOOTWEAR_COLORS.map((s) => s.hex));

const HAIR_STYLE_SET = new Set<AvatarHairStyle>(AVATAR_HAIR_STYLES.map((s) => s.id));
const OUTFIT_STYLE_SET = new Set<AvatarOutfitStyle>(AVATAR_OUTFIT_STYLES.map((s) => s.id));
const ACCESSORY_SET = new Set<AvatarAccessoryStyle>(AVATAR_ACCESSORY_STYLES.map((s) => s.id));
const AVATAR_PRESET_SET = new Set<AvatarPresetId>(AVATAR_PRESETS.map((p) => p.id));

const VEHICLE_BODY_SET = new Set(VEHICLE_BODY_COLORS.map((s) => s.hex));
const VEHICLE_TRIM_SET = new Set(VEHICLE_TRIM_COLORS.map((s) => s.hex));
const VEHICLE_CANOPY_SET = new Set(VEHICLE_CANOPY_TINTS.map((s) => s.hex));
const VEHICLE_EMISSIVE_SET = new Set(VEHICLE_EMISSIVE_COLORS.map((s) => s.hex));
const VEHICLE_PROPULSION_SET = new Set<VehiclePropulsionStyle>(VEHICLE_PROPULSION_STYLES.map((s) => s.id));
const VEHICLE_DECAL_SET = new Set<VehicleDecalStyle>(VEHICLE_DECAL_STYLES.map((s) => s.id));
const VEHICLE_PRESET_SET = new Set<VehiclePresetId>(VEHICLE_PRESETS.map((p) => p.id));

function pickAllowedHex(val: unknown, allowed: Set<number>, fallback: number): number {
  return typeof val === 'number' && Number.isInteger(val) && allowed.has(val) ? val : fallback;
}

export function hexToCssColor(hex: number): string {
  const safe = Math.max(0, Math.min(0xffffff, Math.round(hex)));
  return `#${safe.toString(16).padStart(6, '0')}`;
}

export function sanitizeAvatarAppearance(
  raw: unknown,
  legacyCoatHex?: number,
): AvatarAppearance {
  const baseCoat =
    typeof legacyCoatHex === 'number' && COAT_COLOR_SET.has(legacyCoatHex)
      ? legacyCoatHex
      : DEFAULT_AVATAR_APPEARANCE.coatColorHex;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_AVATAR_APPEARANCE, coatColorHex: baseCoat };
  }
  const r = raw as Partial<AvatarAppearance>;
  const presetId =
    typeof r.presetId === 'string' && AVATAR_PRESET_SET.has(r.presetId as AvatarPresetId)
      ? (r.presetId as AvatarPresetId)
      : DEFAULT_AVATAR_APPEARANCE.presetId;

  return {
    presetId,
    skinToneHex: pickAllowedHex(r.skinToneHex, SKIN_SET, DEFAULT_AVATAR_APPEARANCE.skinToneHex),
    hairStyle:
      typeof r.hairStyle === 'string' && HAIR_STYLE_SET.has(r.hairStyle as AvatarHairStyle)
        ? (r.hairStyle as AvatarHairStyle)
        : DEFAULT_AVATAR_APPEARANCE.hairStyle,
    hairColorHex: pickAllowedHex(r.hairColorHex, HAIR_COLOR_SET, DEFAULT_AVATAR_APPEARANCE.hairColorHex),
    outfitStyle:
      typeof r.outfitStyle === 'string' && OUTFIT_STYLE_SET.has(r.outfitStyle as AvatarOutfitStyle)
        ? (r.outfitStyle as AvatarOutfitStyle)
        : DEFAULT_AVATAR_APPEARANCE.outfitStyle,
    upperColorHex: pickAllowedHex(r.upperColorHex, UPPER_COLOR_SET, DEFAULT_AVATAR_APPEARANCE.upperColorHex),
    lowerColorHex: pickAllowedHex(r.lowerColorHex, LOWER_COLOR_SET, DEFAULT_AVATAR_APPEARANCE.lowerColorHex),
    coatColorHex: pickAllowedHex(r.coatColorHex, COAT_COLOR_SET, baseCoat),
    accentColorHex: pickAllowedHex(r.accentColorHex, ACCENT_COLOR_SET, DEFAULT_AVATAR_APPEARANCE.accentColorHex),
    footwearColorHex: pickAllowedHex(r.footwearColorHex, FOOTWEAR_COLOR_SET, DEFAULT_AVATAR_APPEARANCE.footwearColorHex),
    accessory:
      typeof r.accessory === 'string' && ACCESSORY_SET.has(r.accessory as AvatarAccessoryStyle)
        ? (r.accessory as AvatarAccessoryStyle)
        : DEFAULT_AVATAR_APPEARANCE.accessory,
  };
}

export function sanitizeVehicleAppearance(raw: unknown): VehicleAppearance {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_VEHICLE_APPEARANCE };
  }
  const r = raw as Partial<VehicleAppearance>;
  const presetId =
    typeof r.presetId === 'string' && VEHICLE_PRESET_SET.has(r.presetId as VehiclePresetId)
      ? (r.presetId as VehiclePresetId)
      : DEFAULT_VEHICLE_APPEARANCE.presetId;

  return {
    presetId,
    bodyColorHex: pickAllowedHex(r.bodyColorHex, VEHICLE_BODY_SET, DEFAULT_VEHICLE_APPEARANCE.bodyColorHex),
    trimColorHex: pickAllowedHex(r.trimColorHex, VEHICLE_TRIM_SET, DEFAULT_VEHICLE_APPEARANCE.trimColorHex),
    canopyTintHex: pickAllowedHex(r.canopyTintHex, VEHICLE_CANOPY_SET, DEFAULT_VEHICLE_APPEARANCE.canopyTintHex),
    emissiveColorHex: pickAllowedHex(r.emissiveColorHex, VEHICLE_EMISSIVE_SET, DEFAULT_VEHICLE_APPEARANCE.emissiveColorHex),
    underglowColorHex: pickAllowedHex(r.underglowColorHex, VEHICLE_EMISSIVE_SET, DEFAULT_VEHICLE_APPEARANCE.underglowColorHex),
    propulsionStyle:
      typeof r.propulsionStyle === 'string' && VEHICLE_PROPULSION_SET.has(r.propulsionStyle as VehiclePropulsionStyle)
        ? (r.propulsionStyle as VehiclePropulsionStyle)
        : DEFAULT_VEHICLE_APPEARANCE.propulsionStyle,
    decalStyle:
      typeof r.decalStyle === 'string' && VEHICLE_DECAL_SET.has(r.decalStyle as VehicleDecalStyle)
        ? (r.decalStyle as VehicleDecalStyle)
        : DEFAULT_VEHICLE_APPEARANCE.decalStyle,
  };
}

export function areAvatarAppearancesEqual(a: AvatarAppearance, b: AvatarAppearance): boolean {
  return (
    a.presetId === b.presetId &&
    a.skinToneHex === b.skinToneHex &&
    a.hairStyle === b.hairStyle &&
    a.hairColorHex === b.hairColorHex &&
    a.outfitStyle === b.outfitStyle &&
    a.upperColorHex === b.upperColorHex &&
    a.lowerColorHex === b.lowerColorHex &&
    a.coatColorHex === b.coatColorHex &&
    a.accentColorHex === b.accentColorHex &&
    a.footwearColorHex === b.footwearColorHex &&
    a.accessory === b.accessory
  );
}

export function areVehicleAppearancesEqual(a: VehicleAppearance, b: VehicleAppearance): boolean {
  return (
    a.presetId === b.presetId &&
    a.bodyColorHex === b.bodyColorHex &&
    a.trimColorHex === b.trimColorHex &&
    a.canopyTintHex === b.canopyTintHex &&
    a.emissiveColorHex === b.emissiveColorHex &&
    a.underglowColorHex === b.underglowColorHex &&
    a.propulsionStyle === b.propulsionStyle &&
    a.decalStyle === b.decalStyle
  );
}

/**
 * Compact equality check for realtime snapshots/status messages so unchanged
 * appearance payloads aren't unnecessarily re-applied to Three.js materials.
 */
export function buildAvatarAppearanceKey(a: AvatarAppearance): string {
  return `${a.presetId}|${a.skinToneHex}|${a.hairStyle}|${a.hairColorHex}|${a.outfitStyle}|${a.upperColorHex}|${a.lowerColorHex}|${a.coatColorHex}|${a.accentColorHex}|${a.footwearColorHex}|${a.accessory}`;
}

export function buildVehicleAppearanceKey(v: VehicleAppearance): string {
  return `${v.presetId}|${v.bodyColorHex}|${v.trimColorHex}|${v.canopyTintHex}|${v.emissiveColorHex}|${v.underglowColorHex}|${v.propulsionStyle}|${v.decalStyle}`;
}
