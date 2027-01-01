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
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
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

function validatePng(id, buf, spec) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) {
    return fail(`${id}: Invalid PNG signature`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') return fail(`${id}: PNG missing leading IHDR chunk`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!isPowerOfTwo(width) || !isPowerOfTwo(height)) {
    fail(`${id}: PNG dimensions ${width}x${height} must be powers of 2`);
  }
  if (spec.budget.maxTextureDim && (width > spec.budget.maxTextureDim || height > spec.budget.maxTextureDim)) {
    fail(`${id}: PNG ${width}x${height} exceeds budget maxTextureDim=${spec.budget.maxTextureDim}`);
  }
  const baseName = path.basename(spec.localPath).toLowerCase();
  if (/-(orm|normal|roughness|metalness|ao|bump|height|displacement|alpha)\.png$/.test(baseName) && spec.colorSpace !== 'linear') {
    fail(`${id}: PBR data map "${baseName}" must declare colorSpace: "linear" (got "${spec.colorSpace}")`);
  }
  if (/-(albedo|emissive)\.png$/.test(baseName) && spec.colorSpace !== 'srgb') {
    fail(`${id}: PBR color map "${baseName}" must declare colorSpace: "srgb" (got "${spec.colorSpace}")`);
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

  if (spec.format === 'glb') validateGlb(spec.id, buf);
  else if (spec.format === 'png') validatePng(spec.id, buf, spec);
  else if (spec.format === 'hdr') validateHdr(spec.id, buf);
  else if (spec.format === 'ktx2') validateKtx2(spec.id, buf);
  else if (spec.format === 'wasm') validateWasm(spec.id, buf);
}

// 2. Reject untracked/orphaned files inside public/assets/
for (const file of walkFiles(PUBLIC_ASSETS_DIR)) {
  const resolved = path.resolve(file);
  if (!trackedFiles.has(resolved)) {
    fail(`Untracked orphaned asset file under public/assets/: ${path.relative(ROOT, resolved)}`);
  }
}

// 3. Reject external URLs in manifest or runtime loader source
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

// 4. Verify aggregate GPU memory budgets across every quality tier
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

console.log(`✓ Validated ${WORLD_LOCAL_ASSETS.length} manifest assets (${trackedFiles.size} local files), 0 orphans, 0 external URLs, all checksums/formats/licenses/budgets OK.`);
