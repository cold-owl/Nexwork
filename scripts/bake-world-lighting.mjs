#!/usr/bin/env node
/**
 * NOCTURNE — Deterministic Static City Lighting Baker.
 *
 * Reads the AUTHORITATIVE city geometry directly from:
 *  - `src/lib/nocturneBuildingSpecs.ts` (9 hero megabuildings)
 *  - `src/lib/worldCollisionRegistry.ts` (`getMasterplanLayout()`: 309 urban blocks,
 *     13 road/bridge segments, 12 inner parks, 59 street lights, inter-tower skybridges)
 *  - `src/lib/nocturneMasterplan.ts` (elevated mag-lev transit rings, 12 outer arcologies,
 *     district plazas)
 *
 * Produces deterministic, checksummed linear PNG assets under `public/assets/lightmaps/`:
 *  - `city-ground-lightmap.png` (512x512 linear RGB) + `-low.png` (256x256)
 *      Baked hemisphere sky irradiance + warm architectural bounce + restrained violet
 *      static neon spill around plazas, bridges, gateway portals, and induction viaducts.
 *  - `city-ground-ao.png` (512x512 linear grayscale in RGBA) + `-low.png` (256x256)
 *      Baked building-to-ground contact AO, urban canyon occlusion, bridge & elevated
 *      mag-lev viaduct underpass occlusion, and canal quay recess darkening.
 *  - `architectural-facade-lightmap.png` (256x256 linear RGB) + `-low.png` (128x128)
 *      Baked vertical sky-view irradiance gradient (canyon shadow at base -> open sky
 *      at crown), ground bounce + restrained violet street bounce near base, and subtle
 *      horizontal corner/bay recess self-occlusion across U.
 *
 * Strictly zero random noise — 100% reproducible byte-for-byte.
 * Updates `src/lib/worldAssetChecksums.json` with exact byte sizes & SHA-256 digests.
 *
 * Usage: npx tsx scripts/bake-world-lighting.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  BAKED_GROUND_BOUNDS,
  BAKED_LIGHTMAP_PATHS,
  distanceToSegment2D,
  signedDistanceToObb2D,
} from '../src/lib/nocturneBakedLighting.ts';
import { MEGABUILDING_SPECS } from '../src/lib/nocturneBuildingSpecs.ts';
import {
  ELEVATED_TRANSIT_RINGS,
  OUTER_ARCOLOGIES,
} from '../src/lib/nocturneMasterplan.ts';
import { getMasterplanLayout } from '../src/lib/worldCollisionRegistry.ts';

const ROOT = process.cwd();
const LIGHTMAPS_DIR = path.join(ROOT, 'public', 'assets', 'lightmaps');
const CHECKSUMS_PATH = path.join(ROOT, 'src', 'lib', 'worldAssetChecksums.json');

fs.mkdirSync(LIGHTMAPS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Deterministic Pure-Node PNG Encoder (linear RGBA, filter 0)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function downsampleRgba(srcSize, srcRgba, dstSize) {
  const factor = Math.max(1, Math.floor(srcSize / dstSize));
  const dst = Buffer.alloc(dstSize * dstSize * 4);
  const inv = 1 / (factor * factor);
  for (let y = 0; y < dstSize; y++) {
    for (let x = 0; x < dstSize; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const si = ((y * factor + dy) * srcSize + (x * factor + dx)) * 4;
          r += srcRgba[si];
          g += srcRgba[si + 1];
          b += srcRgba[si + 2];
          a += srcRgba[si + 3];
        }
      }
      const di = (y * dstSize + x) * 4;
      dst[di] = clampByte(r * inv);
      dst[di + 1] = clampByte(g * inv);
      dst[di + 2] = clampByte(b * inv);
      dst[di + 3] = clampByte(a * inv);
    }
  }
  return dst;
}

// ---------------------------------------------------------------------------
// Build Authoritative Static Occluder & Bounce Emitter Lists
// ---------------------------------------------------------------------------
const layout = getMasterplanLayout();

const boxOccluders = [];
for (const b of MEGABUILDING_SPECS) {
  boxOccluders.push({
    x: b.worldCenterX,
    z: b.worldCenterZ,
    hw: b.widthM * 0.5,
    hd: b.depthM * 0.5,
    yaw: 0,
    height: b.shellHeightM,
    weight: 1.0,
    bounceHex: [0.36, 0.30, 0.44], // subtle warm-violet architectural plaza bounce
    isHero: true,
    aabbR: Math.hypot(b.widthM * 0.5, b.depthM * 0.5) + 120,
  });
}

for (const u of layout.urbanBlocks) {
  boxOccluders.push({
    x: u.x,
    z: u.z,
    hw: u.w * 0.5,
    hd: u.d * 0.5,
    yaw: u.yaw,
    height: u.totalHeight,
    weight: 0.92,
    bounceHex: [0.22, 0.21, 0.30],
    isHero: false,
    aabbR: Math.hypot(u.w * 0.5, u.d * 0.5) + 140,
  });
}

// 4 Cardinal Gateway Twin-Tower Sky-Arches (from nocturneMasterplanBuilder.ts: r=1142m)
for (let i = 0; i < 4; i++) {
  const a = (i / 4) * Math.PI * 2;
  const cx = Math.cos(a) * 1142;
  const cz = Math.sin(a) * 1142;
  const yaw = Math.atan2(Math.cos(a), Math.sin(a));
  boxOccluders.push({
    x: cx,
    z: cz,
    hw: 54,
    hd: 22,
    yaw,
    height: 152,
    weight: 0.95,
    bounceHex: i === 3 ? [0.22, 0.44, 0.58] : [0.46, 0.24, 0.72],
    isHero: true,
    aabbR: 165,
  });
}

// 12 Outer Arcologies
const arcOccluders = OUTER_ARCOLOGIES.map((a) => ({
  x: Math.cos(a.angleRad) * a.radiusM,
  z: Math.sin(a.angleRad) * a.radiusM,
  r: a.baseRadiusM * 1.18,
  height: a.heightM,
  accent: a.accent,
}));

// Bridge & underpass segments
const bridges = layout.roadSegments
  .filter((s) => s.kind === 'bridge')
  .map((s) => ({
    sx: s.start.x,
    sz: s.start.z,
    ex: s.end.x,
    ez: s.end.z,
    halfW: s.widthM * 0.5 + 4,
  }));

// Grand Ring Canal 4 parabolic arch bridges (r = 1005..1062)
const canalInnerR = 1005;
const canalOuterR = 1062;
const canalMidR = (canalInnerR + canalOuterR) * 0.5;
for (let i = 0; i < 4; i++) {
  const a = (i / 4) * Math.PI * 2;
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  bridges.push({
    sx: dx * (canalInnerR - 9),
    sz: dz * (canalInnerR - 9),
    ex: dx * (canalOuterR + 9),
    ez: dz * (canalOuterR + 9),
    halfW: 20,
  });
}

// Static neon spill emitters (strictly restrained architectural accents)
const spillEmitters = [];
for (const b of MEGABUILDING_SPECS) {
  spillEmitters.push({
    x: b.worldCenterX,
    z: b.worldCenterZ,
    radius: Math.max(b.widthM, b.depthM) * 1.45 + 65,
    rgb: [0.22, 0.11, 0.36], // controlled Nocturne violet plaza glow
  });
}
for (let i = 0; i < 4; i++) {
  const a = (i / 4) * Math.PI * 2;
  spillEmitters.push({
    x: Math.cos(a) * 1142,
    z: Math.sin(a) * 1142,
    radius: 170,
    rgb: i === 3 ? [0.10, 0.24, 0.34] : [0.26, 0.12, 0.42],
  });
}
for (const sl of layout.streetLights) {
  spillEmitters.push({
    x: sl.x,
    z: sl.z,
    radius: 76,
    rgb: [0.10, 0.05, 0.17],
  });
}

// Fixed 8-direction azimuth sampling for hemisphere sky visibility ray/horizon estimate
const SKY_DIRS = Array.from({ length: 8 }, (_, k) => {
  const ang = (k / 8) * Math.PI * 2;
  return [Math.cos(ang), Math.sin(ang)];
});

// ---------------------------------------------------------------------------
// 1. Bake World-Space Ground Lightmap & AO (512x512 -> 256x256)
// ---------------------------------------------------------------------------
function bakeGroundAtlases(size = 512) {
  const lightRgba = Buffer.alloc(size * size * 4);
  const aoRgba = Buffer.alloc(size * size * 4);
  const { minX, minZ, spanM } = BAKED_GROUND_BOUNDS;

  // Build coarse spatial grid (cell = 200m) for fast deterministic occluder lookup
  const cellSize = 200;
  const gridN = Math.ceil(spanM / cellSize);
  const grid = Array.from({ length: gridN * gridN }, () => []);
  for (let i = 0; i < boxOccluders.length; i++) {
    const o = boxOccluders[i];
    const minGx = Math.max(0, Math.floor((o.x - o.aabbR - minX) / cellSize));
    const maxGx = Math.min(gridN - 1, Math.floor((o.x + o.aabbR - minX) / cellSize));
    const minGz = Math.max(0, Math.floor((o.z - o.aabbR - minZ) / cellSize));
    const maxGz = Math.min(gridN - 1, Math.floor((o.z + o.aabbR - minZ) / cellSize));
    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        grid[gz * gridN + gx].push(i);
      }
    }
  }

  for (let py = 0; py < size; py++) {
    // Flip V on PNG so WebGL texture upload (flipY=true) matches uv1.y = (wz - minZ) / spanM
    const vUv = 1 - (py + 0.5) / size;
    const wz = minZ + vUv * spanM;
    const gz = Math.max(0, Math.min(gridN - 1, Math.floor((wz - minZ) / cellSize)));

    for (let px = 0; px < size; px++) {
      const uUv = (px + 0.5) / size;
      const wx = minX + uUv * spanM;
      const gx = Math.max(0, Math.min(gridN - 1, Math.floor((wx - minX) / cellSize)));
      const wr = Math.hypot(wx, wz);

      // Accumulate hemisphere blockage across 8 azimuths & contact AO from nearby structures
      let skyVis = 1.0;
      let contactOcclusion = 0.0;
      let bounceR = 0;
      let bounceG = 0;
      let bounceB = 0;
      const dirBlock = new Float32Array(8);

      const candidates = grid[gz * gridN + gx];
      for (let ci = 0; ci < candidates.length; ci++) {
        const o = boxOccluders[candidates[ci]];
        const sd = signedDistanceToObb2D(wx, wz, o.x, o.z, o.hw, o.hd, o.yaw);

        // Inside building footprint: deep contact occlusion (never pure zero black so edges stay clean)
        const falloffRange = Math.min(68, 16 + o.height * 0.28);
        if (sd <= 0) {
          contactOcclusion = Math.max(contactOcclusion, 0.72 * o.weight);
          skyVis = Math.min(skyVis, 0.30);
        } else if (sd < falloffRange) {
          const t = 1 - sd / falloffRange;
          // Crisp contact skirt close to facade, soft wide canyon dropoff further out
          const skirt = t * t * (o.isHero ? 0.62 : 0.52) * o.weight;
          const wide = Math.pow(t, 1.35) * 0.18 * Math.min(1, o.height / 80);
          contactOcclusion = Math.max(contactOcclusion, Math.min(0.76, skirt + wide));

          // Subtle architectural facade bounce near walls
          const dx = wx - o.x;
          const dz = wz - o.z;
          const dLen = Math.max(1e-4, Math.hypot(dx, dz));
          const bStr = t * t * (o.isHero ? 0.16 : 0.07);
          bounceR += o.bounceHex[0] * bStr;
          bounceG += o.bounceHex[1] * bStr;
          bounceB += o.bounceHex[2] * bStr;

          // Directional horizon angle occlusion for true urban canyon shading
          const nx = dx / dLen;
          const nz = dz / dLen;
          const elev = Math.atan2(o.height, Math.max(6, sd)) / (Math.PI * 0.5);
          for (let d = 0; d < 8; d++) {
            const align = -(SKY_DIRS[d][0] * nx + SKY_DIRS[d][1] * nz);
            if (align > 0.25) {
              const blk = elev * ((align - 0.25) / 0.75) * 0.68;
              if (blk > dirBlock[d]) dirBlock[d] = blk;
            }
          }
        }
      }

      // Outer arcology occlusion (smooth cubic falloff reaches exact 0 at outer radius)
      for (let i = 0; i < arcOccluders.length; i++) {
        const arc = arcOccluders[i];
        const dist = Math.hypot(wx - arc.x, wz - arc.z) - arc.r;
        const range = 120 + arc.height * 0.42;
        if (dist <= 0) {
          contactOcclusion = Math.max(contactOcclusion, 0.72);
          skyVis = Math.min(skyVis, 0.32);
        } else if (dist < range) {
          const t = 1 - dist / range;
          const fade = t * t * (3 - 2 * t) * t;
          contactOcclusion = Math.max(contactOcclusion, fade * 0.64);
          const elev = Math.atan2(arc.height, Math.max(12, dist)) / (Math.PI * 0.5);
          for (let d = 0; d < 8; d++) {
            const blk = elev * fade * 0.52;
            if (blk > dirBlock[d]) dirBlock[d] = blk;
          }
        }
      }

      let dirSum = 0;
      for (let d = 0; d < 8; d++) dirSum += 1 - clamp01(dirBlock[d]);
      const hemisphereVis = dirSum / 8;
      skyVis = Math.min(skyVis, hemisphereVis);

      // Elevated mag-lev transit rings cast soft continuous underpass AO bands
      for (const ring of ELEVATED_TRANSIT_RINGS) {
        const rd = Math.abs(wr - ring.radiusM);
        const halfDeck = ring.widthM * 0.8 + 14;
        if (rd < halfDeck) {
          const band = 1 - smoothstep(ring.widthM * 0.35, halfDeck, rd);
          contactOcclusion = Math.max(contactOcclusion, band * 0.42);
          // Restrained induction-rail neon bounce beneath the viaduct
          const spill = band * 0.08;
          if (ring.accent === 'violet') {
            bounceR += 0.30 * spill;
            bounceG += 0.14 * spill;
            bounceB += 0.52 * spill;
          } else {
            bounceR += 0.10 * spill;
            bounceG += 0.28 * spill;
            bounceB += 0.38 * spill;
          }
        }
      }

      // Elevated bridges & canal arch bridges cast underpass contact AO
      for (const br of bridges) {
        const bd = distanceToSegment2D(wx, wz, br.sx, br.sz, br.ex, br.ez);
        if (bd < br.halfW + 18) {
          const t = 1 - smoothstep(br.halfW * 0.6, br.halfW + 18, bd);
          contactOcclusion = Math.max(contactOcclusion, t * 0.46);
        }
      }

      // Subtle Grand Ring Canal quay wall contact darkening
      const innerQuayDist = Math.abs(wr - canalInnerR);
      const outerQuayDist = Math.abs(wr - canalOuterR);
      const quayD = Math.min(innerQuayDist, outerQuayDist);
      if (quayD < 22) {
        contactOcclusion = Math.max(contactOcclusion, (1 - quayD / 22) * 0.22);
      }

      // Final linear AO (clamped >= 0.24 to prevent dead crushed-black holes)
      const aoLinear = clamp01(1.0 - Math.min(0.76, contactOcclusion * 0.86 + (1 - skyVis) * 0.32));

      // Restrained static neon bounce around hero plazas, gateways, and street lamps
      let neonR = 0;
      let neonG = 0;
      let neonB = 0;
      for (let i = 0; i < spillEmitters.length; i++) {
        const em = spillEmitters[i];
        const d = Math.hypot(wx - em.x, wz - em.z);
        if (d < em.radius) {
          const f = 1 - d / em.radius;
          const atten = f * f;
          neonR += em.rgb[0] * atten;
          neonG += em.rgb[1] * atten;
          neonB += em.rgb[2] * atten;
        }
      }

      // Subtle park grass warmth / canal cool reflection tint
      const isCanal = wr > canalInnerR && wr < canalOuterR;
      const canalTint = isCanal ? [0.04, 0.08, 0.14] : [0, 0, 0];

      // Total baked linear diffuse irradiance: sky GI + bounce + subtle static violet neon spill
      // Scaled conservatively because Three.js r187 adds `lightMap * lightMapIntensity` directly to irradiance.
      const skyBase = 0.26 * (0.35 + 0.65 * aoLinear);
      const irR = clamp01(skyBase * 0.88 + bounceR * 0.55 + Math.min(0.32, neonR * 0.58) + canalTint[0]);
      const irG = clamp01(skyBase * 0.86 + bounceG * 0.52 + Math.min(0.18, neonG * 0.45) + canalTint[1]);
      const irB = clamp01(skyBase * 1.06 + bounceB * 0.62 + Math.min(0.42, neonB * 0.65) + canalTint[2]);

      const idx = (py * size + px) * 4;
      lightRgba[idx] = clampByte(irR * 255);
      lightRgba[idx + 1] = clampByte(irG * 255);
      lightRgba[idx + 2] = clampByte(irB * 255);
      lightRgba[idx + 3] = 255;

      const aoByte = clampByte(aoLinear * 255);
      aoRgba[idx] = aoByte;
      aoRgba[idx + 1] = aoByte;
      aoRgba[idx + 2] = aoByte;
      aoRgba[idx + 3] = 255;
    }
  }

  // Light separable box blur (radius 1) on lightmap to eliminate aliasing seams across coarse world cells
  const smoothLight = Buffer.alloc(lightRgba.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(0, Math.min(size - 1, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(size - 1, x + dx));
          const w = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          const si = (ny * size + nx) * 4;
          r += lightRgba[si] * w;
          g += lightRgba[si + 1] * w;
          b += lightRgba[si + 2] * w;
          n += w;
        }
      }
      const di = (y * size + x) * 4;
      smoothLight[di] = clampByte(r / n);
      smoothLight[di + 1] = clampByte(g / n);
      smoothLight[di + 2] = clampByte(b / n);
      smoothLight[di + 3] = 255;
    }
  }

  const lowSize = size / 2;
  return {
    groundLightHigh: encodePngRgba(size, size, smoothLight),
    groundLightLow: encodePngRgba(lowSize, lowSize, downsampleRgba(size, smoothLight, lowSize)),
    groundAoHigh: encodePngRgba(size, size, aoRgba),
    groundAoLow: encodePngRgba(lowSize, lowSize, downsampleRgba(size, aoRgba, lowSize)),
  };
}

// ---------------------------------------------------------------------------
// 2. Bake Architectural Vertical Canyon & Recess Facade Lightmap (256x256 -> 128x128)
// ---------------------------------------------------------------------------
function bakeFacadeLightmap(size = 256) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    // v = 0 at building ground base, v = 1 at open-sky roofline
    const v = 1 - (py + 0.5) / size;
    // Physically motivated urban canyon sky-view factor: deep base contact shadow -> open zenith sky
    const groundContactAo = smoothstep(0.0, 0.16, v);
    const canyonSkyFactor = 0.28 + 0.72 * Math.pow(clamp01(v), 0.72);
    const baseBounce = Math.exp(-v * 5.2) * 0.26; // subtle violet/stone street bounce near plaza level
    const horizonBounce = Math.exp(-Math.pow((v - 0.35) / 0.28, 2)) * 0.08;
    // Subtle architectural floor-slab cornice rhythm for depth without high-frequency noise
    const slabMod = 0.94 + 0.06 * Math.cos(v * Math.PI * 16);

    for (let px = 0; px < size; px++) {
      // u = 0..1 across facade face width (subtle vertical edge/corner self-occlusion)
      const u = (px + 0.5) / size;
      const edgeDist = Math.min(u, 1 - u);
      const cornerAo = 0.78 + 0.22 * smoothstep(0.0, 0.18, edgeDist);
      // Soft vertical recess shading between structural bays
      const bayRecess = 0.93 + 0.07 * Math.sin(u * Math.PI * 6) * Math.sin(u * Math.PI * 6);

      const vis = (0.34 + 0.66 * groundContactAo) * canyonSkyFactor * cornerAo * bayRecess * slabMod;
      const r = clamp01(vis * 0.34 + baseBounce * 0.42 + horizonBounce * 0.55);
      const g = clamp01(vis * 0.33 + baseBounce * 0.22 + horizonBounce * 0.46);
      const b = clamp01(vis * 0.42 + baseBounce * 0.68 + horizonBounce * 0.52);

      const idx = (py * size + px) * 4;
      rgba[idx] = clampByte(r * 255);
      rgba[idx + 1] = clampByte(g * 255);
      rgba[idx + 2] = clampByte(b * 255);
      rgba[idx + 3] = 255;
    }
  }
  const lowSize = size / 2;
  return {
    facadeHigh: encodePngRgba(size, size, rgba),
    facadeLow: encodePngRgba(lowSize, lowSize, downsampleRgba(size, rgba, lowSize)),
  };
}

// ---------------------------------------------------------------------------
// Write PNGs & Update src/lib/worldAssetChecksums.json
// ---------------------------------------------------------------------------
const t0 = Date.now();
const ground = bakeGroundAtlases(512);
const facade = bakeFacadeLightmap(256);

const outputs = [
  [BAKED_LIGHTMAP_PATHS.groundLightmapHigh, ground.groundLightHigh],
  [BAKED_LIGHTMAP_PATHS.groundLightmapLow, ground.groundLightLow],
  [BAKED_LIGHTMAP_PATHS.groundAoHigh, ground.groundAoHigh],
  [BAKED_LIGHTMAP_PATHS.groundAoLow, ground.groundAoLow],
  [BAKED_LIGHTMAP_PATHS.facadeLightmapHigh, facade.facadeHigh],
  [BAKED_LIGHTMAP_PATHS.facadeLightmapLow, facade.facadeLow],
];

const existingChecksums = fs.existsSync(CHECKSUMS_PATH)
  ? JSON.parse(fs.readFileSync(CHECKSUMS_PATH, 'utf8'))
  : {};

for (const [localPath, buf] of outputs) {
  const absPath = path.join(ROOT, 'public', localPath.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buf);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  existingChecksums[localPath] = { bytes: buf.length, sha256 };
  console.log(`  baked ${localPath} (${(buf.length / 1024).toFixed(1)} KB, sha256=${sha256.slice(0, 12)})`);
}

// Write sorted checksums deterministically
const sortedChecksums = {};
for (const key of Object.keys(existingChecksums).sort()) {
  sortedChecksums[key] = existingChecksums[key];
}
fs.writeFileSync(CHECKSUMS_PATH, `${JSON.stringify(sortedChecksums, null, 2)}\n`);

console.log(
  `✓ Baked static city lighting in ${Date.now() - t0} ms from ${boxOccluders.length} box occluders, ${arcOccluders.length} arcologies, ${ELEVATED_TRANSIT_RINGS.length} transit rings, ${bridges.length} bridges, and ${spillEmitters.length} static bounce emitters.`,
);
