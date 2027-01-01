/**
 * NOCTURNE OBSIDIAN MIRRORFIELD — Pure Deterministic Segmented Foundation Layout.
 *
 * Pure TypeScript (zero Three.js / DOM imports) so both the 3D InstancedMesh builder
 * and Node unit tests validate exact plate clearances, elevation bounds, seam widths,
 * material distribution, and road/park/plaza/canal non-overlap guarantees.
 *
 * Replaces the former uninterrupted 6,000 × 6,000 m continuous terrain PlaneGeometry
 * with a deliberately composed multi-scale architectural foundation strictly below
 * existing surface datums (metroDeck -0.76, promenade rings -0.74, parks -0.64,
 * canal water -0.58, roads/plazas 0.00).
 */

export const OBSIDIAN_FOUNDATION_CONSTANTS = {
  /** Highest allowed top Y for any foundation plate (strictly below metroDeck -0.76 & prom -0.74). */
  maxPlateTopY: -0.80,
  /** Recessed structural shadow-gap sub-base top Y directly under expansion joints. */
  subBaseTopY: -1.10,
  /** Segmented canal basin floor top Y directly beneath translucent canal water (-0.58). */
  canalBasinTopY: -1.26,
  /** Inner exposed Mirrorfield radius inside the Grand Ring Canal inner quay (981 m). */
  innerMaxRadiusM: 980,
  /** Outer perimeter bastion inner radius (strictly outside metroDeck outer edge 1940 m). */
  outerMinRadiusM: 1940,
  /** Outer perimeter extent reaching full 6,000 × 6,000 m envelope (+/-3100 m). */
  outerMaxRadiusM: 3120,
  canalInnerR: 1005,
  canalOuterR: 1062,
  promenadeRings: [
    [492, 520],
    [742, 768],
    [964, 986],
  ] as const,
} as const;

export type ObsidianPlateKind = 'matte' | 'satin-reflective';
export type ObsidianPlateShape = 'rect-bevel' | 'chamfer-slab';
export type ObsidianInlayTone = 'cyan' | 'warm' | 'violet';

export interface ObsidianPlateSpec {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  /** Top elevation Y in meters (guaranteed <= maxPlateTopY). */
  topY: number;
  thickness: number;
  yaw: number;
  kind: ObsidianPlateKind;
  shape: ObsidianPlateShape;
  zone: 'inner-core' | 'outer-bastion';
  /** Subtle per-instance linear color shade multiplier for architectural variation. */
  shade: number;
  hasGlassInset: boolean;
  hasEdgeRibs: boolean;
}

export interface ObsidianInlaySpec {
  x: number;
  z: number;
  length: number;
  width: number;
  topY: number;
  yaw: number;
  tone: ObsidianInlayTone;
}

export interface ObsidianSubBaseSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  topY: number;
  thickness: number;
  yaw: number;
}

export interface ObsidianCanalBasinSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  topY: number;
  thickness: number;
  yaw: number;
}

export interface FoundationExclusionPark {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
}

export interface FoundationExclusionRoad {
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  halfWidthM: number;
}

export interface FoundationExclusionDistrict {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
}

export interface ObsidianFoundationLayout {
  plates: ObsidianPlateSpec[];
  subBases: ObsidianSubBaseSpec[];
  inlays: ObsidianInlaySpec[];
  canalBasinSegments: ObsidianCanalBasinSpec[];
  stats: {
    totalPlates: number;
    innerPlates: number;
    outerPlates: number;
    mattePlates: number;
    reflectivePlates: number;
    glassInsetCount: number;
    edgeRibCount: number;
    inlayCount: number;
    inlayCyanCount: number;
    inlayWarmCount: number;
    inlayVioletCount: number;
    subBaseCount: number;
    canalBasinCount: number;
    maxTopY: number;
    minTopY: number;
  };
}

function makeRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isInsidePark(
  px: number,
  pz: number,
  park: FoundationExclusionPark,
  margin: number,
): boolean {
  const dx = px - park.x;
  const dz = pz - park.z;
  const cos = Math.cos(-park.rot);
  const sin = Math.sin(-park.rot);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const rx = Math.max(1, park.rx + margin);
  const rz = Math.max(1, park.rz + margin);
  return (lx * lx) / (rx * rx) + (lz * lz) / (rz * rz) <= 1.0;
}

function pointToSegmentDistSq(
  px: number,
  pz: number,
  sx: number,
  sz: number,
  ex: number,
  ez: number,
): number {
  const vx = ex - sx;
  const vz = ez - sz;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return (px - sx) * (px - sx) + (pz - sz) * (pz - sz);
  const t = Math.max(0, Math.min(1, ((px - sx) * vx + (pz - sz) * vz) / lenSq));
  const cx = sx + t * vx;
  const cz = sz + t * vz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function isInsidePromenadeRing(r: number, pad: number): boolean {
  for (const [rIn, rOut] of OBSIDIAN_FOUNDATION_CONSTANTS.promenadeRings) {
    if (r >= rIn - pad && r <= rOut + pad) return true;
  }
  return false;
}

function isOnCardinalBoulevard(px: number, pz: number, pad: number): boolean {
  const r = Math.hypot(px, pz);
  if (r < 340) return false;
  const halfW = 17.5 + pad;
  return Math.abs(px) <= halfW || Math.abs(pz) <= halfW;
}

/**
 * Check whether a plate overlaps any preserved surface (road, park, promenade, district plaza).
 * Sub-base shadow slabs sit strictly below -1.10 so they never poke up, while top hero/reflective
 * plates test center + 4 corners against preserved footprints.
 */
function overlapsPreservedSurface(
  x: number,
  z: number,
  w: number,
  d: number,
  yaw: number,
  parks: readonly FoundationExclusionPark[],
  roads: readonly FoundationExclusionRoad[],
  districts: readonly FoundationExclusionDistrict[],
  strictMargin: number,
): boolean {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const samplePoints: Array<[number, number]> = [
    [x, z],
    [x + (-hw * cos - -hd * sin), z + (-hw * sin + -hd * cos)],
    [x + (hw * cos - -hd * sin), z + (hw * sin + -hd * cos)],
    [x + (hw * cos - hd * sin), z + (hw * sin + hd * cos)],
    [x + (-hw * cos - hd * sin), z + (-hw * sin + hd * cos)],
  ];

  // Quick check at plate center first
  const rCenter = Math.hypot(x, z);
  if (rCenter > OBSIDIAN_FOUNDATION_CONSTANTS.innerMaxRadiusM - 2) return true;

  for (const [px, pz] of samplePoints) {
    const r = Math.hypot(px, pz);
    if (isInsidePromenadeRing(r, strictMargin * 0.25)) return true;
    if (isOnCardinalBoulevard(px, pz, strictMargin)) return true;
    for (const pk of parks) {
      if (isInsidePark(px, pz, pk, strictMargin)) return true;
    }
    for (const rd of roads) {
      const dSq = pointToSegmentDistSq(px, pz, rd.sx, rd.sz, rd.ex, rd.ez);
      const limit = rd.halfWidthM + strictMargin;
      if (dSq <= limit * limit) return true;
    }
    for (const dt of districts) {
      if (Math.abs(px - dt.x) <= dt.halfW + strictMargin && Math.abs(pz - dt.z) <= dt.halfD + strictMargin) {
        return true;
      }
    }
  }
  return false;
}

export interface GenerateObsidianFoundationOptions {
  seed?: number;
  parks: readonly FoundationExclusionPark[];
  roads: readonly FoundationExclusionRoad[];
  districts: readonly FoundationExclusionDistrict[];
}

export function generateObsidianFoundationLayout(
  options: GenerateObsidianFoundationOptions,
): ObsidianFoundationLayout {
  const rng = makeRng(options.seed ?? 41891);
  const plates: ObsidianPlateSpec[] = [];
  const subBases: ObsidianSubBaseSpec[] = [];
  const inlays: ObsidianInlaySpec[] = [];
  const canalBasinSegments: ObsidianCanalBasinSpec[] = [];

  const {
    maxPlateTopY,
    subBaseTopY,
    canalBasinTopY,
    innerMaxRadiusM,
    outerMinRadiusM,
    outerMaxRadiusM,
    canalInnerR,
    canalOuterR,
  } = OBSIDIAN_FOUNDATION_CONSTANTS;

  // ── 1. Inner Mirrorfield Core (r = 0..980 m) ─────────────────────────────
  // Radial-concentric architectural bands aligned to NOCTURNE's circular masterplan,
  // giving bold macro readability from aerial view and beveled joint depth at street level.
  interface BandConfig {
    rStart: number;
    rEnd: number;
    radialDepth: number;
    arcTarget: number;
    gap: number;
    reflectiveChance: number;
    glassChance: number;
    inlayChance: number;
    chamferChance: number;
  }
  const innerBands: readonly BandConfig[] = [
    { rStart: 124, rEnd: 230, radialDepth: 26, arcTarget: 32, gap: 2.0, reflectiveChance: 0.34, glassChance: 0.24, inlayChance: 0.14, chamferChance: 0.32 },
    { rStart: 233, rEnd: 355, radialDepth: 30, arcTarget: 36, gap: 2.2, reflectiveChance: 0.28, glassChance: 0.20, inlayChance: 0.12, chamferChance: 0.36 },
    { rStart: 358, rEnd: 488, radialDepth: 32, arcTarget: 38, gap: 2.4, reflectiveChance: 0.25, glassChance: 0.18, inlayChance: 0.10, chamferChance: 0.34 },
    // Skip promenade ring [492, 520]
    { rStart: 524, rEnd: 628, radialDepth: 34, arcTarget: 42, gap: 2.4, reflectiveChance: 0.22, glassChance: 0.16, inlayChance: 0.09, chamferChance: 0.38 },
    { rStart: 632, rEnd: 738, radialDepth: 35, arcTarget: 44, gap: 2.6, reflectiveChance: 0.20, glassChance: 0.14, inlayChance: 0.08, chamferChance: 0.36 },
    // Skip promenade ring [742, 768]
    { rStart: 772, rEnd: 868, radialDepth: 32, arcTarget: 46, gap: 2.6, reflectiveChance: 0.18, glassChance: 0.12, inlayChance: 0.07, chamferChance: 0.40 },
    { rStart: 872, rEnd: 960, radialDepth: 30, arcTarget: 48, gap: 2.8, reflectiveChance: 0.16, glassChance: 0.12, inlayChance: 0.06, chamferChance: 0.35 },
  ];

  // Discrete stepped elevation tiers (all strictly <= -0.83 so they never touch prom -0.74 or metroDeck -0.76)
  const matteTiers = [-0.95, -0.92, -0.89] as const;
  const reflectiveTiers = [-0.88, -0.86, -0.84] as const;

  let plateCounter = 0;
  const tryEmitInnerPlate = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    theta: number,
    yaw: number,
    rMid: number,
    band: BandConfig,
    allowInlay: boolean,
  ) => {
    const roll = rng();
    const nearCardinal = Math.abs(Math.sin(theta * 2)) < 0.30 || rMid < 320;
    const effectiveReflective = nearCardinal
      ? band.reflectiveChance + 0.08
      : band.reflectiveChance * 0.85;
    const kind: ObsidianPlateKind = roll < effectiveReflective ? 'satin-reflective' : 'matte';
    const shape: ObsidianPlateShape = rng() < band.chamferChance ? 'chamfer-slab' : 'rect-bevel';
    const tierPool = kind === 'satin-reflective' ? reflectiveTiers : matteTiers;
    const topY = Math.min(maxPlateTopY, tierPool[Math.floor(rng() * tierPool.length)]);
    const shade = 0.84 + rng() * 0.34;
    const hasGlassInset = kind === 'matte' && w >= 20 && d >= 18 && rng() < band.glassChance;
    const hasEdgeRibs = w >= 20 && d >= 18 && rng() < 0.42;

    plates.push({
      id: `obs-in-${plateCounter++}`,
      x: cx,
      z: cz,
      w,
      d,
      topY,
      thickness: 0.44,
      yaw,
      kind,
      shape,
      zone: 'inner-core',
      shade,
      hasGlassInset,
      hasEdgeRibs,
    });

    // Restrained thin recessed architectural light inlays centered along expansion seams
    if (allowInlay && rng() < band.inlayChance) {
      const toneRoll = rng();
      const tone: ObsidianInlayTone =
        toneRoll < 0.72 ? 'cyan' : toneRoll < 0.93 ? 'warm' : 'violet';
      const seamHalf = (d + band.gap) * 0.5;
      const ix = cx + Math.cos(theta) * seamHalf;
      const iz = cz + Math.sin(theta) * seamHalf;
      inlays.push({
        x: ix,
        z: iz,
        length: Math.max(6, w * (0.42 + rng() * 0.34)),
        width: 0.34,
        topY: Math.min(maxPlateTopY - 0.08, topY - 0.06),
        yaw,
        tone,
      });
    }
  };

  for (let bIdx = 0; bIdx < innerBands.length; bIdx++) {
    const band = innerBands[bIdx];
    const rings = Math.max(1, Math.round((band.rEnd - band.rStart) / band.radialDepth));
    const stepR = (band.rEnd - band.rStart) / rings;

    for (let ri = 0; ri < rings; ri++) {
      const r0 = band.rStart + ri * stepR;
      const r1 = r0 + stepR;
      const rMid = (r0 + r1) * 0.5;
      if (rMid > innerMaxRadiusM - 10) continue;

      const circ = 2 * Math.PI * rMid;
      const sectors = Math.max(18, Math.round(circ / band.arcTarget));
      const dTheta = (Math.PI * 2) / sectors;
      // Stagger alternate rings like precision architectural masonry ashlar
      const thetaOffset = ((bIdx + ri) % 2) * (dTheta * 0.5);

      for (let si = 0; si < sectors; si++) {
        const theta = thetaOffset + si * dTheta;
        const cx = Math.cos(theta) * rMid;
        const cz = Math.sin(theta) * rMid;
        const yaw = -theta + Math.PI * 0.5;
        const arcLen = Math.max(12, rMid * dTheta - band.gap);
        const radLen = Math.max(12, stepR - band.gap);
        const wScale = 0.90 + rng() * 0.09;
        const dScale = 0.90 + rng() * 0.09;
        const w = arcLen * wScale;
        const d = radLen * dScale;

        // Recessed shadow-gap sub-base strictly at -1.10 directly beneath seam footprint
        if (rMid < innerMaxRadiusM) {
          subBases.push({
            x: cx,
            z: cz,
            w: arcLen + band.gap * 0.9,
            d: radLen + band.gap * 0.9,
            topY: subBaseTopY,
            thickness: 0.42,
            yaw,
          });
        }

        const isBlocked = overlapsPreservedSurface(
          cx,
          cz,
          w,
          d,
          yaw,
          options.parks,
          options.roads,
          options.districts,
          1.4,
        );

        if (!isBlocked) {
          tryEmitInnerPlate(cx, cz, w, d, theta, yaw, rMid, band, true);
          continue;
        }

        // Adaptive 2×2 subdivision near roads, parks, and district plazas so the Mirrorfield
        // wraps cleanly up to architectural edges instead of leaving huge blank voids.
        const subGap = band.gap * 0.72;
        const subW = (arcLen - subGap) * 0.5;
        const subD = (radLen - subGap) * 0.5;
        if (subW < 8 || subD < 8) continue;
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        for (const sx of [-0.5, 0.5]) {
          for (const sz of [-0.5, 0.5]) {
            const lx = sx * (subW + subGap);
            const lz = sz * (subD + subGap);
            const scx = cx + (lx * cos + lz * sin);
            const scz = cz + (-lx * sin + lz * cos);
            if (
              !overlapsPreservedSurface(
                scx,
                scz,
                subW,
                subD,
                yaw,
                options.parks,
                options.roads,
                options.districts,
                1.0,
              )
            ) {
              tryEmitInnerPlate(scx, scz, subW, subD, theta, yaw, Math.hypot(scx, scz), band, false);
            }
          }
        }
      }
    }
  }

  // ── 2. Inner Core Fill Sub-Base Collar beneath District Heart (r = 0..124 m) ──
  // Small segmented dark collar ring tiles around Central Nexus plinth so there's zero void under plaza edges
  for (let si = 0; si < 16; si++) {
    const theta = (si / 16) * Math.PI * 2;
    const r = 92;
    subBases.push({
      x: Math.cos(theta) * r,
      z: Math.sin(theta) * r,
      w: 58,
      d: 72,
      topY: subBaseTopY,
      thickness: 0.42,
      yaw: -theta + Math.PI * 0.5,
    });
  }

  // ── 3. Segmented Dark Canal Basin Floor (r = 1002..1065 m) ─────────────────
  // Individual curved/chorded dark basalt segments strictly under semi-transparent canalWater (-0.58)
  const canalSegCount = 48;
  const canalMidR = (canalInnerR + canalOuterR) * 0.5;
  const canalWidth = canalOuterR - canalInnerR + 12;
  const canalChordLen = (2 * Math.PI * canalMidR) / canalSegCount + 6;
  for (let i = 0; i < canalSegCount; i++) {
    const theta = (i / canalSegCount) * Math.PI * 2;
    canalBasinSegments.push({
      x: Math.cos(theta) * canalMidR,
      z: Math.sin(theta) * canalMidR,
      w: canalChordLen,
      d: canalWidth,
      topY: canalBasinTopY,
      thickness: 0.45,
      yaw: -theta + Math.PI * 0.5,
    });
  }

  // ── 4. Outer Perimeter Bastion Plates (r = 1940..3120 m) ──────────────────
  // Large-scale monumental matte-black obsidian slabs framing the outer skyline and foothills
  const outerBands = [
    { rStart: outerMinRadiusM + 4, rEnd: 2320, radialDepth: 185, arcTarget: 240, gap: 8.5, reflectiveChance: 0.14 },
    { rStart: 2326, rEnd: 2720, radialDepth: 192, arcTarget: 280, gap: 10.5, reflectiveChance: 0.08 },
    { rStart: 2728, rEnd: outerMaxRadiusM, radialDepth: 196, arcTarget: 320, gap: 12.0, reflectiveChance: 0.05 },
  ] as const;

  for (let bIdx = 0; bIdx < outerBands.length; bIdx++) {
    const band = outerBands[bIdx];
    const rings = Math.max(1, Math.round((band.rEnd - band.rStart) / band.radialDepth));
    const stepR = (band.rEnd - band.rStart) / rings;
    for (let ri = 0; ri < rings; ri++) {
      const r0 = band.rStart + ri * stepR;
      const r1 = r0 + stepR;
      const rMid = (r0 + r1) * 0.5;
      const circ = 2 * Math.PI * rMid;
      const sectors = Math.max(24, Math.round(circ / band.arcTarget));
      const dTheta = (Math.PI * 2) / sectors;
      const thetaOffset = ((bIdx + ri) % 2) * (dTheta * 0.5);

      for (let si = 0; si < sectors; si++) {
        const theta = thetaOffset + si * dTheta;
        const cx = Math.cos(theta) * rMid;
        const cz = Math.sin(theta) * rMid;
        const yaw = -theta + Math.PI * 0.5;
        const arcLen = rMid * dTheta - band.gap;
        const radLen = stepR - band.gap;

        // Recessed shadow-gap sub-base beneath every outer bastion plate
        subBases.push({
          x: cx,
          z: cz,
          w: arcLen + band.gap + 14,
          d: radLen + band.gap + 14,
          topY: subBaseTopY - 0.14,
          thickness: 0.5,
          yaw,
        });

        // Skip placing outer obsidian plates over the 4 cardinal arterial boulevard tips
        if (rMid < 2240 && isOnCardinalBoulevard(cx, cz, 8.0)) continue;

        const kind: ObsidianPlateKind = rng() < band.reflectiveChance ? 'satin-reflective' : 'matte';
        const shape: ObsidianPlateShape = rng() < 0.3 ? 'chamfer-slab' : 'rect-bevel';
        const topY = Math.min(maxPlateTopY, kind === 'satin-reflective' ? -0.88 : -0.96);
        plates.push({
          id: `obs-out-${plateCounter++}`,
          x: cx,
          z: cz,
          w: arcLen * (0.94 + rng() * 0.05),
          d: radLen * (0.94 + rng() * 0.05),
          topY,
          thickness: 0.52,
          yaw,
          kind,
          shape,
          zone: 'outer-bastion',
          shade: 0.85 + rng() * 0.25,
          hasGlassInset: false,
          hasEdgeRibs: false,
        });
      }
    }
  }

  let mattePlates = 0;
  let reflectivePlates = 0;
  let innerPlates = 0;
  let outerPlates = 0;
  let glassInsetCount = 0;
  let edgeRibCount = 0;
  let maxTopY = -Infinity;
  let minTopY = Infinity;
  for (const p of plates) {
    if (p.kind === 'matte') mattePlates += 1;
    else reflectivePlates += 1;
    if (p.zone === 'inner-core') innerPlates += 1;
    else outerPlates += 1;
    if (p.hasGlassInset) glassInsetCount += 1;
    if (p.hasEdgeRibs) edgeRibCount += 1;
    if (p.topY > maxTopY) maxTopY = p.topY;
    if (p.topY < minTopY) minTopY = p.topY;
  }

  let inlayCyanCount = 0;
  let inlayWarmCount = 0;
  let inlayVioletCount = 0;
  for (const il of inlays) {
    if (il.tone === 'cyan') inlayCyanCount += 1;
    else if (il.tone === 'warm') inlayWarmCount += 1;
    else inlayVioletCount += 1;
  }

  return {
    plates,
    subBases,
    inlays,
    canalBasinSegments,
    stats: {
      totalPlates: plates.length,
      innerPlates,
      outerPlates,
      mattePlates,
      reflectivePlates,
      glassInsetCount,
      edgeRibCount,
      inlayCount: inlays.length,
      inlayCyanCount,
      inlayWarmCount,
      inlayVioletCount,
      subBaseCount: subBases.length,
      canalBasinCount: canalBasinSegments.length,
      maxTopY,
      minTopY,
    },
  };
}

export interface ContinuousBaseSpec {
  widthM: number;
  depthM: number;
  halfWidthM: number;
  halfDepthM: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** World elevation Y of the continuous base mesh (strictly below every plate, sub-base, and canal basin). */
  elevationY: number;
  /** Lowest bottom Y among all Obsidian foundation plates, sub-bases, canal basin segments, and roads. */
  lowestStructureBottomY: number;
  /** Vertical gap (m) separating the continuous base from the lowest overlying structure bottom. */
  clearanceBelowLowestM: number;
  /** Vertical gap (m) separating the continuous base from the lowest Obsidian plate top surface. */
  clearanceBelowLowestPlateTopM: number;
}

/**
 * Compute authoritative world-space bounds and elevation for the continuous
 * `terrainGround` base plane from the actual generated Obsidian Mirrorfield
 * layout and known city road/canal/horizon datums.
 */
export function computeContinuousBaseSpec(
  layout: ObsidianFoundationLayout,
  options?: {
    /** Full width/depth of the continuous base plane (default 7200 m covers the 6000 m envelope + 3380 m horizon skirt). */
    sizeM?: number;
    /** Vertical separation below the deepest foundation bottom Y to prevent z-fighting (default 0.16 m). */
    clearanceM?: number;
  },
): ContinuousBaseSpec {
  const sizeM = Math.max(7200, options?.sizeM ?? 7200);
  const clearanceM = Math.max(0.08, options?.clearanceM ?? 0.16);
  const half = sizeM * 0.5;

  // Baseline includes boulevard sidewalk bottom (-0.96 m) and asphalt bottom (-0.94 m).
  let lowestStructureBottomY = -0.96;
  let lowestPlateTopY: number = OBSIDIAN_FOUNDATION_CONSTANTS.maxPlateTopY;

  for (const p of layout.plates) {
    const bottomY = p.topY - p.thickness;
    if (bottomY < lowestStructureBottomY) lowestStructureBottomY = bottomY;
    if (p.topY < lowestPlateTopY) lowestPlateTopY = p.topY;
  }
  for (const sb of layout.subBases) {
    const bottomY = sb.topY - sb.thickness;
    if (bottomY < lowestStructureBottomY) lowestStructureBottomY = bottomY;
  }
  for (const cb of layout.canalBasinSegments) {
    const bottomY = cb.topY - cb.thickness;
    if (bottomY < lowestStructureBottomY) lowestStructureBottomY = bottomY;
  }

  const elevationY = Math.round((lowestStructureBottomY - clearanceM) * 1000) / 1000;
  return {
    widthM: sizeM,
    depthM: sizeM,
    halfWidthM: half,
    halfDepthM: half,
    minX: -half,
    maxX: half,
    minZ: -half,
    maxZ: half,
    elevationY,
    lowestStructureBottomY: Math.round(lowestStructureBottomY * 1000) / 1000,
    clearanceBelowLowestM: Math.round((lowestStructureBottomY - elevationY) * 1000) / 1000,
    clearanceBelowLowestPlateTopM: Math.round((lowestPlateTopY - elevationY) * 1000) / 1000,
  };
}

export type BaseCoverageZone =
  | 'inner-city'
  | 'inter-plate-gap'
  | 'road-or-intersection'
  | 'park-boundary'
  | 'building-perimeter'
  | 'central-nexus-surroundings'
  | 'canal-edge'
  | 'promenade-transition'
  | 'outer-perimeter'
  | 'world-envelope-boundary';

export interface BaseCoverageSample {
  zone: BaseCoverageZone;
  label: string;
  x: number;
  z: number;
}

export interface ContinuousBaseCoverageReport {
  totalSamples: number;
  coveredSamples: number;
  uncoveredSamples: BaseCoverageSample[];
  samplesByZone: Record<BaseCoverageZone, number>;
  allPlatesAboveBase: boolean;
  allSubBasesAboveBase: boolean;
  allCanalBasinsAboveBase: boolean;
  valid: boolean;
}

/**
 * Validate that actual rendered continuous base bounds cover every required
 * megacity zone and that every overlying foundation component stays strictly
 * above the base plane (zero gaps, zero z-fighting).
 */
export function validateContinuousBaseCoverage(
  base: ContinuousBaseSpec,
  layout: ObsidianFoundationLayout,
  context: {
    parks: readonly FoundationExclusionPark[];
    roads: readonly FoundationExclusionRoad[];
    districts: readonly FoundationExclusionDistrict[];
    envelopeHalfExtentM?: number;
  },
): ContinuousBaseCoverageReport {
  const envHalf = context.envelopeHalfExtentM ?? 3000;
  const samples: BaseCoverageSample[] = [];
  const push = (zone: BaseCoverageZone, label: string, x: number, z: number) => {
    samples.push({ zone, label, x, z });
  };

  // 1. Inner city core
  push('inner-city', 'origin', 0, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    push('inner-city', `inner-r60-${i}`, Math.cos(a) * 60, Math.sin(a) * 60);
    push('inner-city', `inner-r260-${i}`, Math.cos(a) * 260, Math.sin(a) * 260);
  }

  // 2. Gaps between adjacent foundation plates (inner & outer seams)
  const innerPlates = layout.plates.filter((p) => p.zone === 'inner-core');
  const outerPlates = layout.plates.filter((p) => p.zone === 'outer-bastion');
  for (let i = 0; i < Math.min(24, innerPlates.length - 1); i++) {
    const a = innerPlates[i];
    const b = innerPlates[i + 1];
    push('inter-plate-gap', `inner-gap-${i}`, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
  }
  for (let i = 0; i < Math.min(16, outerPlates.length - 1); i++) {
    const a = outerPlates[i];
    const b = outerPlates[i + 1];
    push('inter-plate-gap', `outer-gap-${i}`, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
  }

  // 3. Roads & intersections
  for (let i = 0; i < context.roads.length; i++) {
    const rd = context.roads[i];
    push('road-or-intersection', `road-mid-${i}`, (rd.sx + rd.ex) * 0.5, (rd.sz + rd.ez) * 0.5);
    push('road-or-intersection', `road-start-${i}`, rd.sx, rd.sz);
  }
  for (const r of [420, 900, 1500, 2180]) {
    push('road-or-intersection', `cardinal-e-${r}`, r, 0);
    push('road-or-intersection', `cardinal-w-${r}`, -r, 0);
    push('road-or-intersection', `cardinal-s-${r}`, 0, r);
    push('road-or-intersection', `cardinal-n-${r}`, 0, -r);
  }

  // 4. Park boundaries
  for (let i = 0; i < context.parks.length; i++) {
    const pk = context.parks[i];
    for (let j = 0; j < 4; j++) {
      const a = pk.rot + (j * Math.PI) / 2;
      push(
        'park-boundary',
        `park-${i}-edge-${j}`,
        pk.x + Math.cos(a) * (pk.rx + 2),
        pk.z + Math.sin(a) * (pk.rz + 2),
      );
    }
  }

  // 5. Building perimeters & 6. Central Nexus surroundings
  for (let i = 0; i < context.districts.length; i++) {
    const dt = context.districts[i];
    const isNexus = Math.hypot(dt.x, dt.z) < 40;
    const zone: BaseCoverageZone = isNexus ? 'central-nexus-surroundings' : 'building-perimeter';
    push(zone, `dist-${i}-n`, dt.x, dt.z - dt.halfD - 4);
    push(zone, `dist-${i}-s`, dt.x, dt.z + dt.halfD + 4);
    push(zone, `dist-${i}-e`, dt.x + dt.halfW + 4, dt.z);
    push(zone, `dist-${i}-w`, dt.x - dt.halfW - 4, dt.z);
  }

  // 7. Canal edges
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    push('canal-edge', `canal-inner-${i}`, Math.cos(a) * (OBSIDIAN_FOUNDATION_CONSTANTS.canalInnerR - 2), Math.sin(a) * (OBSIDIAN_FOUNDATION_CONSTANTS.canalInnerR - 2));
    push('canal-edge', `canal-mid-${i}`, Math.cos(a) * 1033.5, Math.sin(a) * 1033.5);
    push('canal-edge', `canal-outer-${i}`, Math.cos(a) * (OBSIDIAN_FOUNDATION_CONSTANTS.canalOuterR + 2), Math.sin(a) * (OBSIDIAN_FOUNDATION_CONSTANTS.canalOuterR + 2));
  }

  // 8. Promenade transitions
  for (const [rIn, rOut] of OBSIDIAN_FOUNDATION_CONSTANTS.promenadeRings) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.35;
      push('promenade-transition', `prom-in-${rIn}-${i}`, Math.cos(a) * (rIn - 2), Math.sin(a) * (rIn - 2));
      push('promenade-transition', `prom-out-${rOut}-${i}`, Math.cos(a) * (rOut + 2), Math.sin(a) * (rOut + 2));
    }
  }

  // 9. Outer city perimeter
  for (const r of [1940, 2500, OBSIDIAN_FOUNDATION_CONSTANTS.outerMaxRadiusM]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      push('outer-perimeter', `outer-r${r}-${i}`, Math.cos(a) * r, Math.sin(a) * r);
    }
  }

  // 10. Full world envelope boundaries & corners
  for (const [label, x, z] of [
    ['nw-corner', -envHalf, -envHalf],
    ['ne-corner', envHalf, -envHalf],
    ['se-corner', envHalf, envHalf],
    ['sw-corner', -envHalf, envHalf],
    ['north-edge', 0, -envHalf],
    ['south-edge', 0, envHalf],
    ['west-edge', -envHalf, 0],
    ['east-edge', envHalf, 0],
    ['horizon-n', 0, -3380],
    ['horizon-s', 0, 3380],
    ['horizon-w', -3380, 0],
    ['horizon-e', 3380, 0],
  ] as const) {
    push('world-envelope-boundary', label, x, z);
  }

  const samplesByZone: Record<BaseCoverageZone, number> = {
    'inner-city': 0,
    'inter-plate-gap': 0,
    'road-or-intersection': 0,
    'park-boundary': 0,
    'building-perimeter': 0,
    'central-nexus-surroundings': 0,
    'canal-edge': 0,
    'promenade-transition': 0,
    'outer-perimeter': 0,
    'world-envelope-boundary': 0,
  };
  const uncoveredSamples: BaseCoverageSample[] = [];
  for (const s of samples) {
    samplesByZone[s.zone] += 1;
    const covered =
      s.x >= base.minX &&
      s.x <= base.maxX &&
      s.z >= base.minZ &&
      s.z <= base.maxZ;
    if (!covered) uncoveredSamples.push(s);
  }

  const allPlatesAboveBase = layout.plates.every((p) => p.topY - p.thickness > base.elevationY);
  const allSubBasesAboveBase = layout.subBases.every((sb) => sb.topY - sb.thickness > base.elevationY);
  const allCanalBasinsAboveBase = layout.canalBasinSegments.every((cb) => cb.topY - cb.thickness > base.elevationY);

  return {
    totalSamples: samples.length,
    coveredSamples: samples.length - uncoveredSamples.length,
    uncoveredSamples,
    samplesByZone,
    allPlatesAboveBase,
    allSubBasesAboveBase,
    allCanalBasinsAboveBase,
    valid:
      uncoveredSamples.length === 0 &&
      allPlatesAboveBase &&
      allSubBasesAboveBase &&
      allCanalBasinsAboveBase,
  };
}

