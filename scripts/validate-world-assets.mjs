#!/usr/bin/env node
/**
 * Automated Draftwork World Asset Pipeline Validator.
 *
 * Checks every entry in `src/lib/worldAssetManifest.ts`:
 *  1. File exists on disk under `public/` (for non-procedural assets)
 *  2. Binary format & magic header validity (GLB v2 + JSON chunk + zero external URIs, PNG IHDR pow2, HDR RADIANCE, KTX2, WASM)
 *  3. Exact SHA-256 checksum match & maxFileBytes budget compliance
 *  4. Zero untracked/orphaned files under `public/assets/`
 *  5. Zero external HTTP/HTTPS asset URLs in manifest or runtime pipeline
 *  6. Verified license metadata & on-disk evidence path for every asset (rejects unsupported CC0/public-domain claims)
 *  7. GPU memory budget compliance across all 5 quality tiers
 *
 * Usage: npx tsx scripts/validate-world-assets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  WORLD_TEXTURE_SETS,
  getTotalManifestBudgetSummary,
  hasVerifiedLicense,
  isLocalAssetPath,
  isPowerOfTwo,
} from '../src/lib/worldAssetManifest.ts';

const ROOT = process.cwd();
const PUBLIC_ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const errors = [];

function fail(msg) {
  errors.push(msg);
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Pure-Node PNG decoder supporting 8-bit RGB/RGBA with filter types 0..4. */
function decodePngPixels(buf) {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    return null;
  }
  const bpp = colorType === 6 ? 4 : 3;
  let off = 8;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
    if (type === 'IEND') break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + x];
      const left = x >= bpp ? out[outStart + x - bpp] : 0;
      const up = y > 0 ? out[outStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[outStart - stride + x - bpp] : 0;
      let decoded = val;
      if (filter === 1) decoded = (val + left) & 0xff;
      else if (filter === 2) decoded = (val + up) & 0xff;
      else if (filter === 3) decoded = (val + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) decoded = (val + paethPredictor(left, up, upLeft)) & 0xff;
      out[outStart + x] = decoded;
    }
  }
  return { width, height, bpp, data: out };
}

function validateGlb(id, buf) {
  if (buf.length < 20) return fail(`${id}: GLB too small (${buf.length} B)`);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) fail(`${id}: Invalid GLB magic (expected glTF)`);
  if (version !== 2) fail(`${id}: Invalid GLB version (${version}, expected 2)`);
  if (length !== buf.length) fail(`${id}: GLB header length (${length}) !== file size (${buf.length})`);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) fail(`${id}: First GLB chunk is not JSON`);
  try {
    const parsed = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    if (parsed?.asset?.version !== '2.0') fail(`${id}: glTF asset.version must be 2.0`);
    for (const b of parsed.buffers ?? []) {
      if (b.uri) fail(`${id}: GLB must not reference external buffer URI "${b.uri}"`);
    }
    for (const img of parsed.images ?? []) {
      if (img.uri && /^(https?:)?\/\//i.test(img.uri)) {
        fail(`${id}: GLB image references external URI "${img.uri}"`);
      }
    }
  } catch (e) {
    fail(`${id}: Invalid GLB JSON chunk (${e.message})`);
  }
}

const pngDimsById = new Map();

function validatePng(id, buf, spec) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) {
    return fail(`${id}: Invalid PNG signature`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') return fail(`${id}: PNG missing leading IHDR chunk`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  pngDimsById.set(id, { width, height });

  if (!isPowerOfTwo(width) || !isPowerOfTwo(height)) {
    fail(`${id}: PNG dimensions ${width}x${height} must be powers of 2`);
  }
  if (spec.budget.textureWidth && spec.budget.textureWidth !== width) {
    fail(`${id}: manifest textureWidth=${spec.budget.textureWidth} !== PNG width=${width}`);
  }
  if (spec.budget.textureHeight && spec.budget.textureHeight !== height) {
    fail(`${id}: manifest textureHeight=${spec.budget.textureHeight} !== PNG height=${height}`);
  }
  if (spec.budget.maxTextureDim && (width > spec.budget.maxTextureDim || height > spec.budget.maxTextureDim)) {
    fail(`${id}: PNG ${width}x${height} exceeds budget maxTextureDim=${spec.budget.maxTextureDim}`);
  }

  const baseName = path.basename(spec.localPath).toLowerCase();
  const isLinearData = /-(orm|normal|roughness|metalness|ao|bump|height|displacement|alpha)(-low)?\.png$/.test(baseName);
  const isSrgbColor = /-(albedo|emissive)(-low)?\.png$/.test(baseName);
  if (isLinearData && spec.colorSpace !== 'linear') {
    fail(`${id}: PBR data map "${baseName}" must declare colorSpace: "linear" (got "${spec.colorSpace}")`);
  }
  if (isSrgbColor && spec.colorSpace !== 'srgb') {
    fail(`${id}: PBR color map "${baseName}" must declare colorSpace: "srgb" (got "${spec.colorSpace}")`);
  }

  const decoded = decodePngPixels(buf);
  if (!decoded) return;
  const { bpp, data } = decoded;
  const pixelCount = width * height;

  // Tangent-space normal-map verification (OpenGL +Y, blue-dominant Z, unit-ish vectors)
  if (/-normal(-low)?\.png$/.test(baseName)) {
    let sumB = 0;
    let sumLen = 0;
    for (let i = 0; i < pixelCount; i++) {
      const o = i * bpp;
      const nx = (data[o] / 255) * 2 - 1;
      const ny = (data[o + 1] / 255) * 2 - 1;
      const nz = (data[o + 2] / 255) * 2 - 1;
      sumB += data[o + 2];
      sumLen += Math.hypot(nx, ny, nz);
    }
    const meanB = sumB / pixelCount;
    const meanLen = sumLen / pixelCount;
    if (meanB < 180) {
      fail(`${id}: Normal map blue channel mean=${meanB.toFixed(1)} is too low (expected tangent-space +Z > 180)`);
    }
    if (meanLen < 0.85 || meanLen > 1.15) {
      fail(`${id}: Normal map vector length mean=${meanLen.toFixed(3)} out of unit range (0.85..1.15)`);
    }
  }

  // Packed ORM channel sanity check (R=AO, G=Roughness, B=Metalness)
  if (/-orm(-low)?\.png$/.test(baseName)) {
    let sumR = 0;
    let sumG = 0;
    for (let i = 0; i < pixelCount; i++) {
      const o = i * bpp;
      sumR += data[o];
      sumG += data[o + 1];
    }
    const meanAo = sumR / pixelCount;
    const meanRough = sumG / pixelCount;
    if (meanAo < 80) fail(`${id}: ORM AO channel (R) mean=${meanAo.toFixed(1)} is crushed dark (< 80)`);
    if (meanRough < 8 || meanRough > 252) {
      fail(`${id}: ORM roughness channel (G) mean=${meanRough.toFixed(1)} out of physical range`);
    }
  }

  // Seamless wrap continuity check on base tiling albedo/normal/orm maps (skip alpha cutout, emissive, and world-space lightmap/AO atlases)
  const isLightmapAtlas = spec.category === 'lightmap';
  if (isLightmapAtlas && spec.colorSpace !== 'linear') {
    fail(`${id}: Baked lightmap "${baseName}" must declare colorSpace: "linear" (got "${spec.colorSpace}")`);
  }
  if (!isLightmapAtlas && !/-alpha(-low)?\.png$/.test(baseName) && !/-emissive(-low)?\.png$/.test(baseName)) {
    let lrDiff = 0;
    for (let y = 0; y < height; y++) {
      const a = y * width * bpp;
      const b = (y * width + (width - 1)) * bpp;
      lrDiff += (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2])) / 3;
    }
    let tbDiff = 0;
    for (let x = 0; x < width; x++) {
      const a = x * bpp;
      const b = ((height - 1) * width + x) * bpp;
      tbDiff += (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2])) / 3;
    }
    const meanLr = lrDiff / height;
    const meanTb = tbDiff / width;
    if (meanLr > 48 || meanTb > 48) {
      fail(`${id}: Seamless edge discontinuity too high (LR=${meanLr.toFixed(1)}, TB=${meanTb.toFixed(1)} > 48)`);
    }
  }
}

function validateHdr(id, buf) {
  const head = buf.subarray(0, Math.min(256, buf.length)).toString('ascii');
  if (!head.startsWith('#?RADIANCE')) fail(`${id}: Invalid HDR header (expected #?RADIANCE)`);
  if (!/FORMAT=32-bit_rle_rgbe/i.test(head)) fail(`${id}: HDR missing 32-bit_rle_rgbe format declaration`);
  if (!/-Y\s+\d+\s+\+X\s+\d+/.test(head)) fail(`${id}: HDR missing image dimension header`);
}

function validateKtx2(id, buf) {
  const sig = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 80 || !buf.subarray(0, 12).equals(sig)) {
    fail(`${id}: Invalid KTX2 identifier header`);
  }
}

function validateWasm(id, buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x0061736d) {
    fail(`${id}: Invalid WASM magic header`);
  }
}

// 1. Validate unique IDs & every manifest record
const seenIds = new Set();
const trackedFiles = new Set();

for (const spec of WORLD_LOCAL_ASSETS) {
  if (seenIds.has(spec.id)) fail(`Duplicate asset ID: ${spec.id}`);
  seenIds.add(spec.id);

  if (!isLocalAssetPath(spec.localPath)) {
    fail(`${spec.id}: localPath "${spec.localPath}" is not strictly local`);
  }
  if (!spec.proceduralFallback.trim()) {
    fail(`${spec.id}: missing proceduralFallback key`);
  }
  const lic = hasVerifiedLicense(spec.provenance);
  if (!lic.ok) fail(`${spec.id}: ${lic.reason}`);

  const evidenceAbs = path.join(ROOT, spec.provenance.evidencePath);
  if (!fs.existsSync(evidenceAbs)) {
    fail(`${spec.id}: license evidencePath missing on disk (${spec.provenance.evidencePath})`);
  }

  if (spec.localPath.startsWith('procedural://')) continue;

  const absPath = path.join(ROOT, 'public', spec.localPath.replace(/^\//, ''));
  trackedFiles.add(path.resolve(absPath));
  if (!fs.existsSync(absPath)) {
    fail(`${spec.id}: missing file on disk (${spec.localPath})`);
    continue;
  }

  const buf = fs.readFileSync(absPath);
  if (buf.length > spec.budget.maxFileBytes) {
    fail(`${spec.id}: file size ${buf.length} B exceeds maxFileBytes ${spec.budget.maxFileBytes} B`);
  }
  if (!spec.provenance.sha256) {
    fail(`${spec.id}: missing sha256 checksum in manifest`);
  } else {
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualSha !== spec.provenance.sha256) {
      fail(`${spec.id}: sha256 mismatch (manifest=${spec.provenance.sha256.slice(0, 12)}, disk=${actualSha.slice(0, 12)})`);
    }
  }

  // Optional KTX2 companion check
  if (spec.compressedVariant) {
    if (!isLocalAssetPath(spec.compressedVariant.localPath)) {
      fail(`${spec.id}: compressedVariant path "${spec.compressedVariant.localPath}" is not strictly local`);
    } else {
      const ktxAbs = path.join(ROOT, 'public', spec.compressedVariant.localPath.replace(/^\//, ''));
      trackedFiles.add(path.resolve(ktxAbs));
      if (!fs.existsSync(ktxAbs)) {
        fail(`${spec.id}: missing KTX2 companion on disk (${spec.compressedVariant.localPath})`);
      } else {
        const ktxBuf = fs.readFileSync(ktxAbs);
        validateKtx2(`${spec.id}.ktx2`, ktxBuf);
        if (spec.compressedVariant.sha256) {
          const actualKtxSha = crypto.createHash('sha256').update(ktxBuf).digest('hex');
          if (actualKtxSha !== spec.compressedVariant.sha256) {
            fail(`${spec.id}.ktx2: sha256 mismatch`);
          }
        }
      }
    }
  }

  if (spec.format === 'glb') validateGlb(spec.id, buf);
  else if (spec.format === 'png') validatePng(spec.id, buf, spec);
  else if (spec.format === 'hdr') validateHdr(spec.id, buf);
  else if (spec.format === 'ktx2') validateKtx2(spec.id, buf);
  else if (spec.format === 'wasm') validateWasm(spec.id, buf);
}

// 2. Validate matching texture sets & 100% active runtime usage
const referencedTexIds = new Set();
const REQUIRED_FAMILIES = [
  'titanium',
  'brushed-aluminium',
  'gunmetal',
  'carbon-composite',
  'structural-concrete',
  'ceramic-cladding',
  'architectural-panel',
  'smart-glass',
  'reflective-glass',
  'industrial-flooring',
  'roads-pavement',
  'water',
  'vegetation',
  'interior-architectural',
];
const seenFamilies = new Set();

for (const set of WORLD_TEXTURE_SETS) {
  seenFamilies.add(set.family);
  if (set.materialKeys.length === 0) fail(`${set.id}: must bind at least one material key`);
  for (const [slot, assetId] of Object.entries(set.maps)) {
    if (!WORLD_LOCAL_ASSETS_BY_ID.has(assetId)) {
      fail(`${set.id}: missing manifest texture "${assetId}" in slot "${slot}"`);
      continue;
    }
    referencedTexIds.add(assetId);
  }
  for (const [slot, lowId] of Object.entries(set.lowVariants ?? {})) {
    if (!WORLD_LOCAL_ASSETS_BY_ID.has(lowId)) {
      fail(`${set.id}: missing low-res variant "${lowId}" in slot "${slot}"`);
      continue;
    }
    referencedTexIds.add(lowId);
    const baseId = set.maps[slot];
    const baseDim = baseId ? pngDimsById.get(baseId) : null;
    const lowDim = pngDimsById.get(lowId);
    if (baseDim && lowDim && (lowDim.width >= baseDim.width || lowDim.height >= baseDim.height)) {
      fail(`${set.id}: low variant "${lowId}" (${lowDim.width}x${lowDim.height}) must be smaller than base "${baseId}" (${baseDim.width}x${baseDim.height})`);
    }
  }
  // Check sibling non-albedo linear maps share compatible aspect ratio
  const setDims = Object.values(set.maps)
    .map((id) => ({ id, dim: pngDimsById.get(id) }))
    .filter((entry) => Boolean(entry.dim));
  if (setDims.length >= 2) {
    const baseAspect = setDims[0].dim.width / setDims[0].dim.height;
    for (const entry of setDims.slice(1)) {
      const aspect = entry.dim.width / entry.dim.height;
      if (Math.abs(aspect - baseAspect) > 1e-4) {
        fail(`${set.id}: aspect mismatch between "${setDims[0].id}" and "${entry.id}"`);
      }
    }
  }
}

for (const fam of REQUIRED_FAMILIES) {
  if (!seenFamilies.has(fam)) {
    fail(`Missing required material family in WORLD_TEXTURE_SETS: ${fam}`);
  }
}

for (const spec of WORLD_LOCAL_ASSETS) {
  if (spec.category === 'texture' && !referencedTexIds.has(spec.id)) {
    fail(`Unused manifest texture not bound by any WORLD_TEXTURE_SETS entry: ${spec.id}`);
  }
}

// Verify SpatialWorldCanvas actively binds WORLD_TEXTURE_SETS onto live materials
const canvasSrc = fs.readFileSync(path.join(ROOT, 'src/components/world/SpatialWorldCanvas.tsx'), 'utf8');
if (!canvasSrc.includes('assetPipeline.bindTextureSets(')) {
  fail('Runtime gap: SpatialWorldCanvas.tsx does not call assetPipeline.bindTextureSets()');
}

// 3. Reject untracked/orphaned files inside public/assets/
for (const file of walkFiles(PUBLIC_ASSETS_DIR)) {
  const resolved = path.resolve(file);
  if (!trackedFiles.has(resolved)) {
    fail(`Untracked orphaned asset file under public/assets/: ${path.relative(ROOT, resolved)}`);
  }
}

// 4. Reject external URLs in manifest or runtime loader source
for (const relSrc of ['src/lib/worldAssetManifest.ts', 'src/components/world/engine/worldAssetPipeline.ts']) {
  const src = fs.readFileSync(path.join(ROOT, relSrc), 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('*') || trimmed.startsWith('//')) return;
    if (/https?:\/\//i.test(trimmed)) {
      fail(`External URL found in ${relSrc}:${idx + 1}: ${trimmed}`);
    }
  });
}

// 5. Verify aggregate GPU memory budgets across every quality tier
for (const tierId of Object.keys(ASSET_TIER_BUDGETS)) {
  const summary = getTotalManifestBudgetSummary(tierId);
  if (!summary.withinBudget) {
    fail(`Tier "${tierId}" GPU budget exceeded: ${summary.eligibleGpuBytes} > ${summary.budgetBytes}`);
  }
}

if (errors.length > 0) {
  console.error(`\nAsset validation FAILED with ${errors.length} issue(s):`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}

console.log(`✓ Validated ${WORLD_LOCAL_ASSETS.length} manifest assets (${trackedFiles.size} local files), ${WORLD_TEXTURE_SETS.length} texture sets (14/14 families), 0 unused textures, 0 orphans, 0 external URLs, all checksums/normals/ORM/seams/licenses/budgets OK.`);
