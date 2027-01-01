#!/usr/bin/env node
/**
 * Deterministic generator for Draftwork World local assets.
 *
 * Produces 100% first-party, offline-bundled assets under `public/assets/`:
 *  - Binary glTF 2.0 (.glb) landmark & room prop models with normals, UVs, PBR materials
 *  - Seamless power-of-2 architectural PNG textures (albedo + tangent-space normal map)
 *  - Compact Radiance RGBE (.hdr) twilight architectural environment map
 *  - Local copies of Three.js Draco & Basis Universal decoders (Apache-2.0, verified on disk)
 *
 * Also writes `src/lib/worldAssetChecksums.json` with exact byte lengths & SHA-256 digests
 * so `scripts/validate-world-assets.mjs` and unit tests verify integrity deterministically.
 *
 * Usage: node scripts/generate-world-assets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const MODELS_DIR = path.join(ASSETS_DIR, 'models');
const TEXTURES_DIR = path.join(ASSETS_DIR, 'textures');
const ENV_DIR = path.join(ASSETS_DIR, 'env');
const DRACO_DIR = path.join(ASSETS_DIR, 'decoders', 'draco');
const BASIS_DIR = path.join(ASSETS_DIR, 'decoders', 'basis');
const CHECKSUMS_PATH = path.join(ROOT, 'src', 'lib', 'worldAssetChecksums.json');

for (const dir of [MODELS_DIR, TEXTURES_DIR, ENV_DIR, DRACO_DIR, BASIS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

// ---------------------------------------------------------------------------
// Deterministic PRNG
// ---------------------------------------------------------------------------
function makeRng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Pure-Node PNG encoder (zlib deflate + CRC32)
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

// ---------------------------------------------------------------------------
// Seamless Architectural Textures
// ---------------------------------------------------------------------------
function generateTravertineTexture(size = 512) {
  const rng = makeRng(104729);
  const rgba = Buffer.alloc(size * size * 4);
  const rows = 8;
  const rowH = size / rows;
  const cols = 4;
  const colW = size / cols;

  // Per-block warm tint offset
  const tints = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 18);

  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y % rowH;
    const isHJoint = ly < 3 || ly === rowH - 1;
    const vein = Math.sin((y / size) * Math.PI * 16) * 5 + Math.cos((y / size) * Math.PI * 38) * 2.5;
    for (let x = 0; x < size; x++) {
      const stagger = r % 2 === 1 ? colW * 0.5 : 0;
      const sx = (x + stagger) % size;
      const c = Math.floor(sx / colW);
      const lx = sx % colW;
      const isVJoint = lx < 3;
      const grain = (rng() - 0.5) * 10;
      const pit = rng() > 0.992 ? -22 : 0;
      const wave = Math.sin(((x + y * 0.35) / size) * Math.PI * 12) * 3;
      const tint = tints[r * cols + c];
      const idx = (y * size + x) * 4;
      if (isHJoint || isVJoint) {
        rgba[idx] = clampByte(174 + grain * 0.5);
        rgba[idx + 1] = clampByte(154 + grain * 0.5);
        rgba[idx + 2] = clampByte(130 + grain * 0.5);
      } else {
        rgba[idx] = clampByte(228 + tint + vein * 0.8 + wave + grain + pit);
        rgba[idx + 1] = clampByte(209 + tint * 0.9 + vein * 0.65 + wave + grain + pit);
        rgba[idx + 2] = clampByte(178 + tint * 0.75 + vein * 0.45 + wave * 0.7 + grain + pit);
      }
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generateWarmOakTexture(size = 512) {
  const rng = makeRng(224737);
  const rgba = Buffer.alloc(size * size * 4);
  const planks = 8;
  const plankH = size / planks;
  const plankTone = Array.from({ length: planks }, () => (rng() - 0.5) * 20);
  const plankPhase = Array.from({ length: planks }, () => rng() * Math.PI * 2);

  for (let y = 0; y < size; y++) {
    const p = Math.floor(y / plankH);
    const ly = y % plankH;
    const isSeam = ly < 2 || ly === plankH - 1;
    const tone = plankTone[p];
    const phase = plankPhase[p];
    for (let x = 0; x < size; x++) {
      const endJoint = (x + p * 173) % 256 < 2;
      const nx = x / size;
      const ny = ly / plankH;
      const ring = Math.sin((ny * 14 + Math.sin(nx * Math.PI * 4 + phase) * 0.9) * Math.PI) * 9;
      const fine = Math.sin((ny * 64 + nx * 8) * Math.PI) * 3;
      const noise = (rng() - 0.5) * 6;
      const idx = (y * size + x) * 4;
      if (isSeam || endJoint) {
        rgba[idx] = clampByte(88 + noise);
        rgba[idx + 1] = clampByte(58 + noise * 0.7);
        rgba[idx + 2] = clampByte(38 + noise * 0.5);
      } else {
        rgba[idx] = clampByte(184 + tone + ring + fine + noise);
        rgba[idx + 1] = clampByte(132 + tone * 0.75 + ring * 0.72 + fine * 0.7 + noise * 0.8);
        rgba[idx + 2] = clampByte(88 + tone * 0.5 + ring * 0.45 + fine * 0.4 + noise * 0.6);
      }
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generateConcreteTexture(size = 256) {
  const rng = makeRng(350377);
  const rgba = Buffer.alloc(size * size * 4);
  const bands = 4;
  const bandH = size / bands;
  const bandShift = Array.from({ length: bands }, () => (rng() - 0.5) * 10);

  for (let y = 0; y < size; y++) {
    const b = Math.floor(y / bandH);
    const ly = y % bandH;
    const hSeam = ly < 2;
    for (let x = 0; x < size; x++) {
      const vSeam = (x + b * 64) % 128 < 2;
      const speck = (rng() - 0.5) * 12;
      const mottle = Math.sin((x / size) * Math.PI * 6 + b) * 4 + Math.cos((y / size) * Math.PI * 8) * 3;
      const idx = (y * size + x) * 4;
      const lum = hSeam || vSeam ? 152 : 196 + bandShift[b] + mottle + speck;
      rgba[idx] = clampByte(lum - 2);
      rgba[idx + 1] = clampByte(lum + 1);
      rgba[idx + 2] = clampByte(lum + 8);
      rgba[idx + 3] = 255;
    }
  }

  // Form-tie recesses
  for (let b = 0; b < bands; b++) {
    const cy = Math.floor(b * bandH + bandH * 0.5);
    for (const cxRaw of [32, 160]) {
      const cx = (cxRaw + b * 64) % size;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy <= 9) {
            const wx = (cx + dx + size) % size;
            const wy = (cy + dy + size) % size;
            const idx = (wy * size + wx) * 4;
            rgba[idx] = 102;
            rgba[idx + 1] = 106;
            rgba[idx + 2] = 118;
          }
        }
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generatePlazaTerrazzoTexture(size = 512) {
  const rng = makeRng(479909);
  const rgba = Buffer.alloc(size * size * 4);
  const tiles = 4;
  const tileSize = size / tiles;
  const tileTone = Array.from({ length: tiles * tiles }, () => (rng() - 0.5) * 10);

  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / tileSize);
    const ly = y % tileSize;
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tileSize);
      const lx = x % tileSize;
      const joint = lx < 2 || ly < 2 || lx === tileSize - 1 || ly === tileSize - 1;
      const t = tileTone[ty * tiles + tx];
      const speck = (rng() - 0.5) * 8;
      const idx = (y * size + x) * 4;
      if (joint) {
        rgba[idx] = 136;
        rgba[idx + 1] = 126;
        rgba[idx + 2] = 116;
      } else {
        rgba[idx] = clampByte(226 + t + speck);
        rgba[idx + 1] = clampByte(216 + t + speck);
        rgba[idx + 2] = clampByte(200 + t + speck * 0.9);
      }
      rgba[idx + 3] = 255;
    }
  }

  // Subtle terrazzo mineral flecks (wrap-safe)
  const fleckPalette = [
    [168, 152, 134],
    [122, 136, 152],
    [194, 158, 128],
    [245, 240, 228],
  ];
  for (let i = 0; i < 640; i++) {
    const fx = Math.floor(rng() * size);
    const fy = Math.floor(rng() * size);
    const r = rng() > 0.65 ? 2 : 1;
    const col = fleckPalette[Math.floor(rng() * fleckPalette.length)];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 0.5) {
          const wx = (fx + dx + size) % size;
          const wy = (fy + dy + size) % size;
          const idx = (wy * size + wx) * 4;
          rgba[idx] = col[0];
          rgba[idx + 1] = col[1];
          rgba[idx + 2] = col[2];
        }
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generateStoneNormalMap(size = 256) {
  const rng = makeRng(611953);
  const height = new Float32Array(size * size);
  const rows = 4;
  const rowH = size / rows;
  const cols = 2;
  const colW = size / cols;

  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y % rowH;
    const isHJoint = ly < 2 || ly >= rowH - 2;
    for (let x = 0; x < size; x++) {
      const stagger = r % 2 === 1 ? colW * 0.5 : 0;
      const sx = (x + stagger) % size;
      const lx = sx % colW;
      const isVJoint = lx < 2 || lx >= colW - 2;
      const bevelH = Math.min(ly, rowH - 1 - ly);
      const bevelV = Math.min(lx, colW - 1 - lx);
      const bevel = Math.min(1, Math.min(bevelH, bevelV) / 6);
      const micro = (rng() - 0.5) * 0.08 + Math.sin((x / size) * Math.PI * 10) * 0.03;
      height[y * size + x] = isHJoint || isVJoint ? 0.1 : 0.45 + bevel * 0.45 + micro;
    }
  }

  const sample = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  const rgba = Buffer.alloc(size * size * 4);
  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        (sample(x + 1, y - 1) + 2 * sample(x + 1, y) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x - 1, y) + sample(x - 1, y + 1))) *
        strength;
      const dy =
        (sample(x - 1, y + 1) + 2 * sample(x, y + 1) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x, y - 1) + sample(x + 1, y - 1))) *
        strength;
      const dz = 1;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(((-dx * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 1] = clampByte(((-dy * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 2] = clampByte(((dz * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

// ---------------------------------------------------------------------------
// Reusable Seamless Noise & Height-to-Normal Helpers for Packed PBR Sets
// ---------------------------------------------------------------------------
function makePeriodicGrid(rng, gridSize = 32) {
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng() - 0.5;
  return grid;
}

function samplePeriodic(grid, gridSize, u, v) {
  const gx = (((u % 1) + 1) % 1) * gridSize;
  const gy = (((v % 1) + 1) % 1) * gridSize;
  const x0 = Math.floor(gx) % gridSize;
  const y0 = Math.floor(gy) % gridSize;
  const x1 = (x0 + 1) % gridSize;
  const y1 = (y0 + 1) % gridSize;
  const fx = gx - Math.floor(gx);
  const fy = gy - Math.floor(gy);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = grid[y0 * gridSize + x0] * (1 - sx) + grid[y0 * gridSize + x1] * sx;
  const b = grid[y1 * gridSize + x0] * (1 - sx) + grid[y1 * gridSize + x1] * sx;
  return a * (1 - sy) + b * sy;
}

function encodeHeightToNormalPng(size, height, strength = 2.6) {
  const sample = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        (sample(x + 1, y - 1) + 2 * sample(x + 1, y) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x - 1, y) + sample(x - 1, y + 1))) *
        strength;
      const dy =
        (sample(x - 1, y + 1) + 2 * sample(x, y + 1) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x, y - 1) + sample(x + 1, y - 1))) *
        strength;
      const dz = 1;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(((-dx * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 1] = clampByte(((-dy * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 2] = clampByte(((dz * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

/** Packed glTF ORM texture: R = Ambient Occlusion, G = Roughness, B = Metalness (linear). */
function generateTravertineOrmTexture(size = 256) {
  const rng = makeRng(701321);
  const roughGrid = makePeriodicGrid(rng, 32);
  const aoGrid = makePeriodicGrid(rng, 16);
  const rgba = Buffer.alloc(size * size * 4);
  const rows = 8;
  const rowH = size / rows;
  const cols = 4;
  const colW = size / cols;
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y % rowH;
    const isHJoint = ly < 2 || ly === rowH - 1;
    for (let x = 0; x < size; x++) {
      const stagger = r % 2 === 1 ? colW * 0.5 : 0;
      const sx = (x + stagger) % size;
      const lx = sx % colW;
      const isVJoint = lx < 2;
      const pit = rng() > 0.992 ? 1 : 0;
      const u = x / size;
      const v = y / size;
      const nR = samplePeriodic(roughGrid, 32, u, v);
      const nA = samplePeriodic(aoGrid, 16, u, v);
      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(isHJoint || isVJoint ? 158 : pit ? 186 : 244 + nA * 22); // R: AO
      rgba[idx + 1] = clampByte(isHJoint || isVJoint ? 228 : pit ? 236 : 168 + nR * 44); // G: Roughness
      rgba[idx + 2] = 0; // B: Dielectric metalness = 0
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generateConcreteOrmTexture(size = 256) {
  const rng = makeRng(742913);
  const roughGrid = makePeriodicGrid(rng, 32);
  const aoGrid = makePeriodicGrid(rng, 16);
  const rgba = Buffer.alloc(size * size * 4);
  const bands = 4;
  const bandH = size / bands;
  for (let y = 0; y < size; y++) {
    const b = Math.floor(y / bandH);
    const ly = y % bandH;
    const hSeam = ly < 2;
    for (let x = 0; x < size; x++) {
      const vSeam = (x + b * 64) % 128 < 2;
      const u = x / size;
      const v = y / size;
      const nR = samplePeriodic(roughGrid, 32, u, v);
      const nA = samplePeriodic(aoGrid, 16, u, v);
      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(hSeam || vSeam ? 152 : 242 + nA * 24);
      rgba[idx + 1] = clampByte(hSeam || vSeam ? 238 : 204 + nR * 36);
      rgba[idx + 2] = 0;
      rgba[idx + 3] = 255;
    }
  }
  // Form-tie recess AO + rougher interior
  for (let b = 0; b < bands; b++) {
    const cy = Math.floor(b * bandH + bandH * 0.5);
    for (const cxRaw of [32, 160]) {
      const cx = (cxRaw + b * 64) % size;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy <= 9) {
            const wx = (cx + dx + size) % size;
            const wy = (cy + dy + size) % size;
            const idx = (wy * size + wx) * 4;
            rgba[idx] = 112;
            rgba[idx + 1] = 242;
            rgba[idx + 2] = 0;
          }
        }
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function generateWarmOakMaps(size = 256) {
  const rng = makeRng(812341);
  const grainGrid = makePeriodicGrid(rng, 32);
  const height = new Float32Array(size * size);
  const orm = Buffer.alloc(size * size * 4);
  const planks = 8;
  const plankH = size / planks;
  const phases = Array.from({ length: planks }, () => rng() * Math.PI * 2);

  for (let y = 0; y < size; y++) {
    const p = Math.floor(y / plankH);
    const ly = y % plankH;
    const isSeam = ly < 2 || ly >= plankH - 2;
    const phase = phases[p];
    for (let x = 0; x < size; x++) {
      const endJoint = (x + p * 173) % 128 < 2 || (x + p * 173) % 128 >= 126;
      const u = x / size;
      const ny = ly / plankH;
      const ring = Math.sin((ny * 14 + Math.sin(u * Math.PI * 4 + phase) * 0.9) * Math.PI);
      const fiber = samplePeriodic(grainGrid, 32, u * 0.5, (y / size) * 4.0);
      const seam = isSeam || endJoint;
      height[y * size + x] = seam ? 0.14 : 0.62 + ring * 0.08 + fiber * 0.06;
      const idx = (y * size + x) * 4;
      orm[idx] = clampByte(seam ? 148 : 244 + fiber * 18); // R: AO
      orm[idx + 1] = clampByte(seam ? 220 : 148 + ring * 18 + fiber * 24); // G: satin-matte wood roughness
      orm[idx + 2] = 0; // B: dielectric
      orm[idx + 3] = 255;
    }
  }
  return {
    normal: encodeHeightToNormalPng(size, height, 2.2),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateBrushedMetalMaps(size = 256) {
  const rng = makeRng(884217);
  const scratchGrid = makePeriodicGrid(rng, 32);
  const height = new Float32Array(size * size);
  const orm = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const rowStreak = (rng() - 0.5) * 0.14;
    const hSeam = y < 2 || y >= size - 2;
    for (let x = 0; x < size; x++) {
      const vSeam = x < 2 || x >= size - 2;
      const seam = hSeam || vSeam;
      const u = x / size;
      const v = y / size;
      const fine = samplePeriodic(scratchGrid, 32, u * 0.5, v * 4.0);
      const wave = Math.sin(v * Math.PI * 2 * 48) * 0.03;
      height[y * size + x] = seam ? 0.18 : 0.55 + rowStreak * 0.25 + fine * 0.08 + wave;
      const idx = (y * size + x) * 4;
      orm[idx] = clampByte(seam ? 168 : 246 + fine * 12); // R: AO
      orm[idx + 1] = clampByte(seam ? 186 : 134 + rowStreak * 120 + fine * 40); // G: calibrated ~0.525 mean
      orm[idx + 2] = clampByte(seam ? 210 : 236 + fine * 18); // B: metallic alloy
      orm[idx + 3] = 255;
    }
  }
  return {
    normal: encodeHeightToNormalPng(size, height, 2.8),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateAsphaltMaps(size = 256) {
  const rng = makeRng(931753);
  const wearGrid = makePeriodicGrid(rng, 16);
  const gritGrid = makePeriodicGrid(rng, 64);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const wear = samplePeriodic(wearGrid, 16, u, v);
      const grit = samplePeriodic(gritGrid, 64, u, v);
      const pebble = (rng() - 0.5) * 1.0;
      const tireTrack = Math.exp(-Math.pow((u - 0.28) / 0.09, 2)) + Math.exp(-Math.pow((u - 0.72) / 0.09, 2));
      const crack = Math.abs(Math.sin(v * Math.PI * 2 + wear * 1.2)) < 0.008 ? 1 : 0;
      const base = crack ? 32 : 52 + wear * 14 + grit * 20 + pebble * 16 - tireTrack * 7;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 2);
      albedo[idx + 1] = clampByte(base + 1);
      albedo[idx + 2] = clampByte(base + 6);
      albedo[idx + 3] = 255;

      height[y * size + x] = crack ? 0.12 : 0.5 + grit * 0.28 + pebble * 0.14;
      orm[idx] = clampByte(crack ? 128 : 234 + grit * 24 - Math.max(0, -pebble * 20)); // R: AO
      orm[idx + 1] = clampByte(crack ? 242 : 212 + grit * 28 - tireTrack * 34); // G: matte tarmac w/ smooth tire paths
      orm[idx + 2] = 0; // B: dielectric
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodeHeightToNormalPng(size, height, 3.0),
    orm: encodePngRgba(size, size, orm),
  };
}

function generatePerforatedGrilleAlpha(size = 256) {
  const rgba = Buffer.alloc(size * size * 4);
  const cells = 16;
  const step = size / cells;
  const holeR = step * 0.31;
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / step);
    const ly = (y % step) - step * 0.5;
    for (let x = 0; x < size; x++) {
      const stagger = row % 2 === 1 ? step * 0.5 : 0;
      const lx = ((x + stagger) % step) - step * 0.5;
      const d = Math.hypot(lx, ly);
      const border = x < 4 || x >= size - 4 || y < 4 || y >= size - 4;
      const alpha = border ? 255 : d < holeR - 1 ? 0 : d > holeR + 1 ? 255 : clampByte(((d - (holeR - 1)) / 2) * 255);
      const idx = (y * size + x) * 4;
      rgba[idx] = alpha;
      rgba[idx + 1] = alpha;
      rgba[idx + 2] = alpha;
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

// ---------------------------------------------------------------------------
// Radiance RGBE (.hdr) equirectangular environment generator (uncompressed)
// ---------------------------------------------------------------------------
function floatToRgbe(r, g, b) {
  const max = Math.max(r, g, b);
  if (max < 1e-32) return [0, 0, 0, 0];
  const e = Math.floor(Math.log2(max)) + 1;
  const scale = (Math.pow(2, -e) * 256.0);
  return [
    clampByte(r * scale),
    clampByte(g * scale),
    clampByte(b * scale),
    clampByte(e + 128),
  ];
}

function generateTwilightHdr(width = 128, height = 64) {
  const header = Buffer.from(
    `#?RADIANCE\n# Draftwork World first-party architectural skylight environment\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
    'ascii',
  );
  // Key sun/skylight direction
  const keyLen = Math.hypot(0.55, 0.62, 0.56);
  const kx = 0.55 / keyLen;
  const ky = 0.62 / keyLen;
  const kz = 0.56 / keyLen;

  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const theta = v * Math.PI; // 0 = zenith, pi = nadir
    const sinT = Math.sin(theta);
    const dy = Math.cos(theta);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const phi = (u - 0.5) * Math.PI * 2;
      const dx = sinT * Math.cos(phi);
      const dz = sinT * Math.sin(phi);

      const up = Math.max(0, dy);
      const horizon = Math.pow(1 - Math.abs(dy), 3.2);
      const ground = Math.max(0, -dy);

      // Soft twilight skylight gradient + warm architectural bounce + soft key lobe
      let r = 0.24 * up + 0.52 * horizon + 0.14 * ground + 0.08;
      let g = 0.31 * up + 0.44 * horizon + 0.12 * ground + 0.08;
      let b = 0.56 * up + 0.48 * horizon + 0.15 * ground + 0.12;

      const keyDot = Math.max(0, dx * kx + dy * ky + dz * kz);
      const keyLobe = Math.pow(keyDot, 12) * 2.8 + Math.pow(keyDot, 3) * 0.45;
      r += keyLobe * 1.05;
      g += keyLobe * 0.9;
      b += keyLobe * 0.72;

      // Subtle cool rim fill opposite key
      const rimDot = Math.max(0, -dx * kx + Math.max(0, dy) * 0.45 - dz * kz);
      const rimLobe = Math.pow(rimDot, 5) * 0.55;
      r += rimLobe * 0.65;
      g += rimLobe * 0.72;
      b += rimLobe * 1.1;

      const [rb, gb, bb, eb] = floatToRgbe(r, g, b);
      const idx = (y * width + x) * 4;
      pixels[idx] = rb;
      pixels[idx + 1] = gb;
      pixels[idx + 2] = bb;
      pixels[idx + 3] = eb;
    }
  }
  return Buffer.concat([header, pixels]);
}

// ---------------------------------------------------------------------------
// Binary glTF 2.0 (.glb) Geometry Builder
// ---------------------------------------------------------------------------
class GlbBuilder {
  constructor(name) {
    this.name = name;
    this.materials = [];
    this.meshes = [];
    this.nodes = [];
    this.accessors = [];
    this.bufferViews = [];
    this.binChunks = [];
    this.byteOffset = 0;
  }

  addMaterial({ name, color, metallic = 0.05, roughness = 0.75, emissive = null }) {
    const idx = this.materials.length;
    const mat = {
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [color[0], color[1], color[2], color[3] ?? 1],
        metallicFactor: metallic,
        roughnessFactor: roughness,
      },
    };
    if (emissive) mat.emissiveFactor = emissive;
    this.materials.push(mat);
    return idx;
  }

  _appendBuffer(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const offset = this.byteOffset;
    const viewIdx = this.bufferViews.length;
    this.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: raw.length,
      target,
    });
    this.binChunks.push(raw);
    if (pad > 0) this.binChunks.push(Buffer.alloc(pad));
    this.byteOffset += raw.length + pad;
    return viewIdx;
  }

  addPart(name, part, materialIdx, translation = [0, 0, 0]) {
    const { positions, normals, uvs, indices } = part;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (positions[i + k] < min[k]) min[k] = positions[i + k];
        if (positions[i + k] > max[k]) max[k] = positions[i + k];
      }
    }

    const posView = this._appendBuffer(new Float32Array(positions), 34962);
    const normView = this._appendBuffer(new Float32Array(normals), 34962);
    const uvView = this._appendBuffer(new Float32Array(uvs), 34962);
    const idxView = this._appendBuffer(new Uint16Array(indices), 34963);

    const posAcc = this.accessors.length;
    this.accessors.push({ bufferView: posView, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max });
    const normAcc = this.accessors.length;
    this.accessors.push({ bufferView: normView, componentType: 5126, count: normals.length / 3, type: 'VEC3' });
    const uvAcc = this.accessors.length;
    this.accessors.push({ bufferView: uvView, componentType: 5126, count: uvs.length / 2, type: 'VEC2' });
    const idxAcc = this.accessors.length;
    this.accessors.push({ bufferView: idxView, componentType: 5123, count: indices.length, type: 'SCALAR' });

    const meshIdx = this.meshes.length;
    this.meshes.push({
      name,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
          indices: idxAcc,
          material: materialIdx,
        },
      ],
    });
    const node = { name, mesh: meshIdx };
    if (translation[0] !== 0 || translation[1] !== 0 || translation[2] !== 0) {
      node.translation = translation;
    }
    this.nodes.push(node);
  }

  build() {
    const bin = Buffer.concat(this.binChunks);
    const gltf = {
      asset: {
        version: '2.0',
        generator: 'Draftwork World Local Asset Generator (first-party)',
        copyright: 'First-party project asset (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)',
      },
      scene: 0,
      scenes: [{ name: this.name, nodes: this.nodes.map((_, i) => i) }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: bin.length }],
    };
    const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
    const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
    const jsonBuf = jsonPad > 0 ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]) : jsonRaw;

    const totalLen = 12 + 8 + jsonBuf.length + 8 + bin.length;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0); // 'glTF'
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(jsonBuf.length, 0);
    jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(bin.length, 0);
    binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

    return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, bin]);
  }
}

function makeBox(w, h, d, cy = 0, cx = 0, cz = 0) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const faces = [
    { n: [0, 0, 1], v: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]] },
    { n: [0, 0, -1], v: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]] },
    { n: [1, 0, 0], v: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]] },
    { n: [-1, 0, 0], v: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]] },
    { n: [0, 1, 0], v: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]] },
    { n: [0, -1, 0], v: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]] },
  ];
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (const vert of f.v) {
      positions.push(vert[0] + cx, vert[1] + cy, vert[2] + cz);
      normals.push(f.n[0], f.n[1], f.n[2]);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return { positions, normals, uvs, indices };
}

function makePrism(rBottom, rTop, h, segments, cy = 0, rotOffset = 0) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const hh = h * 0.5;
  const slope = (rBottom - rTop) / h;

  // Side quads (flat/faceted crisp architectural look)
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2 + rotOffset;
    const a1 = ((i + 1) / segments) * Math.PI * 2 + rotOffset;
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    const ny = slope;
    const nl = Math.hypot(nx, ny, nz);
    const base = positions.length / 3;
    const x0b = Math.cos(a0) * rBottom;
    const z0b = Math.sin(a0) * rBottom;
    const x1b = Math.cos(a1) * rBottom;
    const z1b = Math.sin(a1) * rBottom;
    const x0t = Math.cos(a0) * rTop;
    const z0t = Math.sin(a0) * rTop;
    const x1t = Math.cos(a1) * rTop;
    const z1t = Math.sin(a1) * rTop;

    positions.push(x0b, -hh + cy, z0b, x1b, -hh + cy, z1b, x1t, hh + cy, z1t, x0t, hh + cy, z0t);
    for (let k = 0; k < 4; k++) normals.push(nx / nl, ny / nl, nz / nl);
    uvs.push(i / segments, 0, (i + 1) / segments, 0, (i + 1) / segments, 1, i / segments, 1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  // Top cap
  if (rTop > 1e-4) {
    const tc = positions.length / 3;
    positions.push(0, hh + cy, 0);
    normals.push(0, 1, 0);
    uvs.push(0.5, 0.5);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2 + rotOffset;
      positions.push(Math.cos(a) * rTop, hh + cy, Math.sin(a) * rTop);
      normals.push(0, 1, 0);
      uvs.push(Math.cos(a) * 0.5 + 0.5, Math.sin(a) * 0.5 + 0.5);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(tc, tc + 1 + ((i + 1) % segments), tc + 1 + i);
    }
  }

  // Bottom cap
  if (rBottom > 1e-4) {
    const bc = positions.length / 3;
    positions.push(0, -hh + cy, 0);
    normals.push(0, -1, 0);
    uvs.push(0.5, 0.5);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2 + rotOffset;
      positions.push(Math.cos(a) * rBottom, -hh + cy, Math.sin(a) * rBottom);
      normals.push(0, -1, 0);
      uvs.push(Math.cos(a) * 0.5 + 0.5, Math.sin(a) * 0.5 + 0.5);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(bc, bc + 1 + i, bc + 1 + ((i + 1) % segments));
    }
  }

  return { positions, normals, uvs, indices };
}

function makeTorus(majorR, minorR, majorSegs = 20, minorSegs = 10, cy = 0, tiltX = 0, tiltZ = 0) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const cxT = Math.cos(tiltX);
  const sxT = Math.sin(tiltX);
  const czT = Math.cos(tiltZ);
  const szT = Math.sin(tiltZ);
  const xform = (x, y, z) => {
    const y1 = y * cxT - z * sxT;
    const z1 = y * sxT + z * cxT;
    const x2 = x * czT - y1 * szT;
    const y2 = x * szT + y1 * czT;
    return [x2, y2, z1];
  };

  for (let i = 0; i <= majorSegs; i++) {
    const u = (i / majorSegs) * Math.PI * 2;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    for (let j = 0; j <= minorSegs; j++) {
      const v = (j / minorSegs) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const px = (majorR + minorR * cv) * cu;
      const py = minorR * sv;
      const pz = (majorR + minorR * cv) * su;
      const [tx, ty, tz] = xform(px, py, pz);
      const [nx, ny, nz] = xform(cv * cu, sv, cv * su);
      positions.push(tx, ty + cy, tz);
      normals.push(nx, ny, nz);
      uvs.push(i / majorSegs, j / minorSegs);
    }
  }

  const row = minorSegs + 1;
  for (let i = 0; i < majorSegs; i++) {
    for (let j = 0; j < minorSegs; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + j + 1;
      const d = i * row + j + 1;
      indices.push(a, d, b, b, d, c);
    }
  }
  return { positions, normals, uvs, indices };
}

// ---------------------------------------------------------------------------
// 6 Sculpted Draftwork World GLB Models
// ---------------------------------------------------------------------------
function buildNexusWaystoneGlb() {
  const b = new GlbBuilder('nexus-waystone');
  const travertine = b.addMaterial({ name: 'Travertine', color: [0.91, 0.84, 0.72, 1], metallic: 0.04, roughness: 0.82 });
  const slate = b.addMaterial({ name: 'Slate', color: [0.22, 0.26, 0.36, 1], metallic: 0.25, roughness: 0.56 });
  const bronze = b.addMaterial({ name: 'Bronze', color: [0.78, 0.52, 0.29, 1], metallic: 0.85, roughness: 0.28 });
  const beacon = b.addMaterial({ name: 'BeaconGlow', color: [0.98, 0.94, 0.82, 1], metallic: 0.1, roughness: 0.2, emissive: [0.58, 0.44, 0.22] });

  b.addPart('plinth-tier-1', makePrism(3.4, 3.1, 0.42, 8, 0.21, Math.PI / 8), travertine);
  b.addPart('plinth-tier-2', makePrism(2.5, 2.25, 0.46, 8, 0.65, Math.PI / 8), slate);
  b.addPart('plinth-collar', makePrism(1.65, 1.45, 0.18, 8, 0.97, Math.PI / 8), bronze);
  b.addPart('spire-shaft', makePrism(0.95, 0.42, 5.2, 6, 3.65, 0), travertine);
  b.addPart('spire-cap', makePrism(0.42, 0.02, 1.15, 6, 6.82, 0), beacon);
  b.addPart('ring-lower', makeTorus(1.82, 0.09, 24, 10, 2.85, 0.26, 0.18), bronze);
  b.addPart('ring-upper', makeTorus(1.42, 0.075, 24, 10, 4.45, -0.32, 0.24), bronze);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.addPart(`buttress-${i}`, makeBox(0.32, 2.25, 0.72, 2.0, Math.cos(a) * 1.18, Math.sin(a) * 1.18), slate);
  }
  return b.build();
}

function buildArchiveMonolithGlb() {
  const b = new GlbBuilder('archive-monolith');
  const marble = b.addMaterial({ name: 'Limestone', color: [0.92, 0.89, 0.82, 1], metallic: 0.04, roughness: 0.78 });
  const walnut = b.addMaterial({ name: 'Walnut', color: [0.36, 0.24, 0.17, 1], metallic: 0.05, roughness: 0.68 });
  const brass = b.addMaterial({ name: 'Brass', color: [0.81, 0.63, 0.32, 1], metallic: 0.88, roughness: 0.26 });

  b.addPart('base-plinth', makeBox(2.8, 0.34, 1.4, 0.17), marble);
  b.addPart('base-trim', makeBox(2.55, 0.08, 1.18, 0.38), brass);
  b.addPart('stele-body', makeBox(1.8, 3.6, 0.56, 2.22), walnut);
  b.addPart('stele-inlay', makeBox(1.22, 2.9, 0.62, 2.26), marble);
  b.addPart('stele-frame-l', makeBox(0.14, 3.7, 0.66, 2.27, -0.92, 0), brass);
  b.addPart('stele-frame-r', makeBox(0.14, 3.7, 0.66, 2.27, 0.92, 0), brass);
  b.addPart('crown-cap', makePrism(1.25, 0.92, 0.42, 4, 4.24, Math.PI / 4), marble);
  return b.build();
}

function buildObservatoryOrreryGlb() {
  const b = new GlbBuilder('observatory-orrery');
  const slate = b.addMaterial({ name: 'DarkSlate', color: [0.21, 0.25, 0.34, 1], metallic: 0.35, roughness: 0.5 });
  const brass = b.addMaterial({ name: 'Brass', color: [0.82, 0.62, 0.31, 1], metallic: 0.9, roughness: 0.24 });
  const teal = b.addMaterial({ name: 'CelestialTeal', color: [0.24, 0.62, 0.72, 1], metallic: 0.15, roughness: 0.3, emissive: [0.09, 0.24, 0.29] });

  b.addPart('pedestal-base', makePrism(1.15, 0.95, 0.36, 12, 0.18), slate);
  b.addPart('pedestal-stem', makePrism(0.28, 0.22, 1.45, 10, 1.08), brass);
  b.addPart('meridian-outer', makeTorus(1.1, 0.065, 24, 10, 2.95, 0.42, 0), brass);
  b.addPart('meridian-inner', makeTorus(0.84, 0.05, 22, 10, 2.95, -0.35, 0.55), brass);
  b.addPart('ecliptic', makeTorus(0.6, 0.04, 20, 8, 2.95, 0.18, -0.45), slate);
  b.addPart('core-globe', makePrism(0.26, 0.26, 0.52, 12, 2.95), teal);
  return b.build();
}

function buildWorkstationConsoleGlb() {
  const b = new GlbBuilder('workstation-console');
  const oak = b.addMaterial({ name: 'WarmOak', color: [0.72, 0.51, 0.34, 1], metallic: 0.03, roughness: 0.72 });
  const slate = b.addMaterial({ name: 'ConsoleSlate', color: [0.16, 0.19, 0.26, 1], metallic: 0.45, roughness: 0.42 });
  const screen = b.addMaterial({ name: 'ScreenGlass', color: [0.21, 0.38, 0.54, 1], metallic: 0.2, roughness: 0.16, emissive: [0.08, 0.16, 0.24] });
  const bronze = b.addMaterial({ name: 'BronzeTrim', color: [0.74, 0.5, 0.28, 1], metallic: 0.82, roughness: 0.3 });

  b.addPart('leg-l', makeBox(0.12, 0.74, 0.66, 0.37, -0.78, 0), slate);
  b.addPart('leg-r', makeBox(0.12, 0.74, 0.66, 0.37, 0.78, 0), slate);
  b.addPart('cross-rail', makeBox(1.5, 0.14, 0.08, 0.28, 0, -0.24), bronze);
  b.addPart('desktop', makeBox(1.9, 0.08, 0.86, 0.78, 0, 0), oak);
  b.addPart('stand', makeBox(0.16, 0.36, 0.08, 1.0, 0, -0.2), slate);
  b.addPart('display-frame', makeBox(0.92, 0.54, 0.05, 1.24, 0, -0.18), slate);
  b.addPart('display-panel', makeBox(0.84, 0.46, 0.02, 1.24, 0, -0.145), screen);
  b.addPart('keyboard', makeBox(0.52, 0.03, 0.2, 0.835, 0, 0.18), slate);
  return b.build();
}

function buildLoungePlanterGlb() {
  const b = new GlbBuilder('lounge-planter');
  const ceramic = b.addMaterial({ name: 'Ceramic', color: [0.85, 0.8, 0.72, 1], metallic: 0.05, roughness: 0.65 });
  const bronze = b.addMaterial({ name: 'BronzeRim', color: [0.76, 0.51, 0.28, 1], metallic: 0.82, roughness: 0.28 });
  const bark = b.addMaterial({ name: 'Bark', color: [0.42, 0.29, 0.2, 1], metallic: 0.0, roughness: 0.9 });
  const leafDark = b.addMaterial({ name: 'LeafDeep', color: [0.24, 0.42, 0.28, 1], metallic: 0.02, roughness: 0.82 });
  const leafBright = b.addMaterial({ name: 'LeafBright', color: [0.44, 0.63, 0.4, 1], metallic: 0.02, roughness: 0.78 });

  b.addPart('pot', makePrism(0.42, 0.54, 0.62, 12, 0.31), ceramic);
  b.addPart('rim', makePrism(0.56, 0.56, 0.07, 12, 0.62), bronze);
  b.addPart('trunk', makePrism(0.06, 0.045, 0.88, 8, 1.04), bark);
  b.addPart('canopy-core', makePrism(0.48, 0.28, 0.62, 10, 1.56), leafDark);
  b.addPart('canopy-crown', makePrism(0.32, 0.08, 0.48, 8, 1.98), leafBright);
  return b.build();
}

function buildTransitKioskGlb() {
  const b = new GlbBuilder('transit-kiosk');
  const slate = b.addMaterial({ name: 'KioskSlate', color: [0.2, 0.24, 0.32, 1], metallic: 0.48, roughness: 0.38 });
  const brass = b.addMaterial({ name: 'BrassBand', color: [0.79, 0.56, 0.31, 1], metallic: 0.85, roughness: 0.26 });
  const panel = b.addMaterial({ name: 'MapDisplay', color: [0.89, 0.86, 0.79, 1], metallic: 0.05, roughness: 0.35, emissive: [0.24, 0.22, 0.16] });
  const beacon = b.addMaterial({ name: 'WayfindingBeacon', color: [0.25, 0.66, 0.75, 1], metallic: 0.1, roughness: 0.25, emissive: [0.1, 0.34, 0.42] });

  b.addPart('base', makeBox(1.16, 0.16, 0.62, 0.08), slate);
  b.addPart('plinth-band', makeBox(1.02, 0.06, 0.5, 0.19), brass);
  b.addPart('pylon', makeBox(0.88, 2.38, 0.32, 1.41), slate);
  b.addPart('screen-front', makeBox(0.68, 1.08, 0.04, 1.52, 0, 0.17), panel);
  b.addPart('screen-back', makeBox(0.68, 1.08, 0.04, 1.52, 0, -0.17), panel);
  b.addPart('beacon-strip', makeBox(0.76, 0.12, 0.38, 2.42), beacon);
  b.addPart('cap', makeBox(0.98, 0.1, 0.44, 2.65), brass);
  return b.build();
}

// ---------------------------------------------------------------------------
// Additional Seamless 14-Family PBR Texture Set Generators (pure Node)
// ---------------------------------------------------------------------------
function encodeHeightGrayPng(size, height) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = clampByte(height[i] * 255);
    const idx = i * 4;
    rgba[idx] = v;
    rgba[idx + 1] = v;
    rgba[idx + 2] = v;
    rgba[idx + 3] = 255;
  }
  return encodePngRgba(size, size, rgba);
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
          const sx = Math.min(srcSize - 1, x * factor + dx);
          const sy = Math.min(srcSize - 1, y * factor + dy);
          const si = (sy * srcSize + sx) * 4;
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

function downsampleNormalRgba(srcSize, srcRgba, dstSize) {
  const factor = Math.max(1, Math.floor(srcSize / dstSize));
  const dst = Buffer.alloc(dstSize * dstSize * 4);
  for (let y = 0; y < dstSize; y++) {
    for (let x = 0; x < dstSize; x++) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const sx = Math.min(srcSize - 1, x * factor + dx);
          const sy = Math.min(srcSize - 1, y * factor + dy);
          const si = (sy * srcSize + sx) * 4;
          nx += (srcRgba[si] / 255) * 2 - 1;
          ny += (srcRgba[si + 1] / 255) * 2 - 1;
          nz += (srcRgba[si + 2] / 255) * 2 - 1;
        }
      }
      const invLen = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
      const di = (y * dstSize + x) * 4;
      dst[di] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      dst[di + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      dst[di + 2] = clampByte((nz * invLen * 0.5 + 0.5) * 255);
      dst[di + 3] = 255;
    }
  }
  return dst;
}

function heightToNormalRgba(size, height, strength = 2.6) {
  const sample = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        (sample(x + 1, y - 1) + 2 * sample(x + 1, y) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x - 1, y) + sample(x - 1, y + 1))) *
        strength;
      const dy =
        (sample(x - 1, y + 1) + 2 * sample(x, y + 1) + sample(x + 1, y + 1) -
          (sample(x - 1, y - 1) + 2 * sample(x, y - 1) + sample(x + 1, y - 1))) *
        strength;
      const dz = 1;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(((-dx * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 1] = clampByte(((-dy * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 2] = clampByte(((dz * invLen) * 0.5 + 0.5) * 255);
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

function decodePngRgbaUnfiltered(pngBuf) {
  const width = pngBuf.readUInt32BE(16);
  const height = pngBuf.readUInt32BE(20);
  let off = 8;
  const idatChunks = [];
  while (off < pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IDAT') idatChunks.push(pngBuf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
    if (type === 'IEND') break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, rgba };
}

function generateTitaniumMaps(size = 256) {
  const rng = makeRng(110017);
  const brush = makePeriodicGrid(rng, 32);
  const macro = makePeriodicGrid(rng, 8);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const hSeam = y < 2 || y >= size - 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const vSeam = x < 2 || x >= size - 2;
      const seam = hSeam || vSeam;
      const grain = samplePeriodic(brush, 32, u * 0.5, v * 8.0);
      const tone = samplePeriodic(macro, 8, u, v);
      const band = Math.sin(v * Math.PI * 2 * 24) * 0.015;
      const base = seam ? 168 : 216 + tone * 14 + grain * 18 + band * 120;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 4);
      albedo[idx + 1] = clampByte(base + 1);
      albedo[idx + 2] = clampByte(base + 10);
      albedo[idx + 3] = 255;
      height[y * size + x] = seam ? 0.2 : 0.62 + grain * 0.07 + band;
      orm[idx] = clampByte(seam ? 168 : 248 + grain * 8);
      orm[idx + 1] = clampByte(seam ? 162 : 76 + grain * 26 + tone * 16);
      orm[idx + 2] = clampByte(seam ? 215 : 244 + grain * 8);
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.2)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateBrushedAluminiumAlbedo(size = 256) {
  const rng = makeRng(110051);
  const brush = makePeriodicGrid(rng, 32);
  const macro = makePeriodicGrid(rng, 8);
  const albedo = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const hSeam = y < 2 || y >= size - 2;
    const streak = Math.sin(v * Math.PI * 2 * 48) * 5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const vSeam = x < 2 || x >= size - 2;
      const seam = hSeam || vSeam;
      const fine = samplePeriodic(brush, 32, u * 0.5, v * 6.0);
      const tone = samplePeriodic(macro, 8, u, v);
      const base = seam ? 162 : 210 + tone * 12 + fine * 18 + streak;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 3);
      albedo[idx + 1] = clampByte(base + 1);
      albedo[idx + 2] = clampByte(base + 7);
      albedo[idx + 3] = 255;
    }
  }
  return encodePngRgba(size, size, albedo);
}

function generateGunmetalMaps(size = 256) {
  const rng = makeRng(110119);
  const brush = makePeriodicGrid(rng, 32);
  const grit = makePeriodicGrid(rng, 64);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const tile = size / 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ly = y % tile;
    const hSeam = ly < 2 || ly >= tile - 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lx = x % tile;
      const vSeam = lx < 2 || lx >= tile - 2;
      const bevel = Math.min(1, Math.min(ly, tile - 1 - ly, lx, tile - 1 - lx) / 5);
      const seam = hSeam || vSeam;
      const b = samplePeriodic(brush, 32, u * 2.0, v * 0.5);
      const g = samplePeriodic(grit, 64, u, v);
      const base = seam ? 104 : 152 + b * 14 + g * 12;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 6);
      albedo[idx + 1] = clampByte(base);
      albedo[idx + 2] = clampByte(base + 12);
      albedo[idx + 3] = 255;
      height[y * size + x] = seam ? 0.16 : 0.48 + bevel * 0.22 + b * 0.04 + g * 0.05;
      orm[idx] = clampByte(seam ? 148 : 238 + g * 16);
      orm[idx + 1] = clampByte(seam ? 196 : 102 + g * 34 + b * 24);
      orm[idx + 2] = clampByte(seam ? 204 : 232 + g * 14);
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.5)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateCarbonCompositeMaps(size = 256) {
  const rng = makeRng(110183);
  const micro = makePeriodicGrid(rng, 32);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const cells = 16; // 2x2 diagonal twill tiles cleanly across power-of-2
  const cell = size / cells;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const cy = Math.floor(y / cell);
    const ly = (y % cell) / cell;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cx = Math.floor(x / cell);
      const lx = (x % cell) / cell;
      const phase = (cx + cy) % 4;
      const isWarp = phase < 2;
      const fiberCoord = isWarp ? lx : ly;
      const alongCoord = isWarp ? ly : lx;
      const crown = Math.sin(fiberCoord * Math.PI);
      const strand = Math.sin(alongCoord * Math.PI * 6) * 0.04;
      const sheenShift = isWarp ? 12 : -10;
      const n = samplePeriodic(micro, 32, u, v);
      const base = 114 + sheenShift + crown * 28 + strand * 40 + n * 10;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 4);
      albedo[idx + 1] = clampByte(base);
      albedo[idx + 2] = clampByte(base + 8);
      albedo[idx + 3] = 255;
      height[y * size + x] = 0.25 + crown * 0.55 + strand;
      orm[idx] = clampByte(178 + crown * 70);
      orm[idx + 1] = clampByte(isWarp ? 78 + (1 - crown) * 48 : 108 + (1 - crown) * 46);
      orm[idx + 2] = clampByte(isWarp ? 124 : 96);
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.8)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateStructuralConcreteHeight(size = 256) {
  const rng = makeRng(350377);
  const grain = makePeriodicGrid(rng, 32);
  const height = new Float32Array(size * size);
  const bands = 4;
  const bandH = size / bands;
  for (let y = 0; y < size; y++) {
    const b = Math.floor(y / bandH);
    const ly = y % bandH;
    const hSeam = ly < 2 || ly >= bandH - 2;
    const vBevelH = Math.min(ly, bandH - 1 - ly);
    for (let x = 0; x < size; x++) {
      const lx = (x + b * 64) % 128;
      const vSeam = lx < 2 || lx >= 126;
      const vBevelV = Math.min(lx, 127 - lx);
      const bevel = Math.min(1, Math.min(vBevelH, vBevelV) / 5);
      const n = samplePeriodic(grain, 32, x / size, y / size);
      height[y * size + x] = hSeam || vSeam ? 0.12 : 0.48 + bevel * 0.3 + n * 0.1;
    }
  }
  for (let b = 0; b < bands; b++) {
    const cy = Math.floor(b * bandH + bandH * 0.5);
    for (const cxRaw of [32, 160]) {
      const cx = (cxRaw + b * 64) % size;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 <= 9) {
            const wx = (cx + dx + size) % size;
            const wy = (cy + dy + size) % size;
            height[wy * size + wx] = 0.06 + (d2 / 9) * 0.12;
          }
        }
      }
    }
  }
  return encodeHeightGrayPng(size, height);
}

function generateCeramicCladdingMaps(size = 256) {
  const rng = makeRng(110237);
  const glaze = makePeriodicGrid(rng, 16);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const rows = 4;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const tileTint = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 10);
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y % rowH;
    const hJoint = ly < 2 || ly >= rowH - 2;
    for (let x = 0; x < size; x++) {
      const sx = (x + (r % 2 === 1 ? colW * 0.5 : 0)) % size;
      const c = Math.floor(sx / colW);
      const lx = sx % colW;
      const vJoint = lx < 2 || lx >= colW - 2;
      const joint = hJoint || vJoint;
      const bevel = Math.min(1, Math.min(ly, rowH - 1 - ly, lx, colW - 1 - lx) / 4);
      const g = samplePeriodic(glaze, 16, x / size, y / size);
      const t = tileTint[r * cols + c];
      const idx = (y * size + x) * 4;
      if (joint) {
        albedo[idx] = 148;
        albedo[idx + 1] = 158;
        albedo[idx + 2] = 172;
      } else {
        const v = 228 + t + g * 10;
        albedo[idx] = clampByte(v - 2);
        albedo[idx + 1] = clampByte(v + 1);
        albedo[idx + 2] = clampByte(v + 6);
      }
      albedo[idx + 3] = 255;
      height[y * size + x] = joint ? 0.14 : 0.6 + bevel * 0.25 + g * 0.03;
      orm[idx] = clampByte(joint ? 148 : 248 + g * 6);
      orm[idx + 1] = clampByte(joint ? 222 : 58 + g * 20);
      orm[idx + 2] = 0;
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.4)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateArchitecturalPanelMaps(size = 256) {
  const rng = makeRng(110311);
  const grain = makePeriodicGrid(rng, 32);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const emissive = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const tile = size / 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ly = y % tile;
    const isHChannel = ly < 3 || ly >= tile - 2;
    const isLedLine = ly === 5;
    const isLouver = ly >= tile * 0.62 && ly <= tile * 0.84 && (ly % 6 < 2);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lx = x % tile;
      const isVChannel = lx < 3 || lx >= tile - 2;
      const channel = isHChannel || isVChannel;
      const bevel = Math.min(1, Math.min(ly, tile - 1 - ly, lx, tile - 1 - lx) / 6);
      const isBolt =
        ((lx === 10 || lx === tile - 10) && (ly === 12 || ly === tile - 12));
      const g = samplePeriodic(grain, 32, u, v);
      const idx = (y * size + x) * 4;
      const base = channel ? 116 : isLouver ? 132 : isBolt ? 96 : 196 + g * 12;
      albedo[idx] = clampByte(base - 4);
      albedo[idx + 1] = clampByte(base + 2);
      albedo[idx + 2] = clampByte(base + 12);
      albedo[idx + 3] = 255;

      height[y * size + x] = channel ? 0.14 : isBolt ? 0.28 : isLouver ? 0.34 : 0.62 + bevel * 0.24 + g * 0.04;
      orm[idx] = clampByte(channel ? 136 : isLouver ? 168 : isBolt ? 150 : 244 + g * 10);
      orm[idx + 1] = clampByte(channel ? 192 : isLouver ? 174 : 108 + g * 28);
      orm[idx + 2] = clampByte(channel ? 112 : isLouver ? 186 : 198 + g * 18);
      orm[idx + 3] = 255;

      // Restrained architectural seam pin-light on upper edge only
      const glow = isLedLine && lx >= 18 && lx <= tile - 18 && (lx % 12 < 8);
      emissive[idx] = glow ? 56 : 0;
      emissive[idx + 1] = glow ? 168 : 0;
      emissive[idx + 2] = glow ? 235 : 0;
      emissive[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.7)),
    orm: encodePngRgba(size, size, orm),
    emissive: encodePngRgba(size, size, emissive),
  };
}

function generateSmartGlassMaps(size = 256) {
  const rng = makeRng(110359);
  const wave = makePeriodicGrid(rng, 16);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const emissive = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const pane = size / 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ly = y % pane;
    const hMullion = ly < 3 || ly >= pane - 3;
    const hBand = ly >= Math.floor(pane * 0.46) && ly <= Math.floor(pane * 0.54);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lx = x % pane;
      const vMullion = lx < 3 || lx >= pane - 3;
      const mullion = hMullion || vMullion;
      const trace = !mullion && ((lx % 16 === 0 && ly > 12 && ly < pane - 12) || (ly === Math.floor(pane * 0.5) && lx % 8 < 5));
      const w = samplePeriodic(wave, 16, u, v);
      const idx = (y * size + x) * 4;
      if (mullion) {
        albedo[idx] = 88;
        albedo[idx + 1] = 104;
        albedo[idx + 2] = 128;
      } else {
        albedo[idx] = clampByte(118 + w * 14 + (hBand ? 12 : 0));
        albedo[idx + 1] = clampByte(174 + w * 16 + (hBand ? 16 : 0));
        albedo[idx + 2] = clampByte(218 + w * 14 + (hBand ? 14 : 0));
      }
      albedo[idx + 3] = 255;
      height[y * size + x] = mullion ? 0.72 : 0.42 + w * 0.03;
      orm[idx] = clampByte(mullion ? 210 : 250);
      orm[idx + 1] = clampByte(mullion ? 132 : 24 + (hBand ? 12 : 0) + Math.abs(w) * 18);
      orm[idx + 2] = clampByte(mullion ? 216 : 28);
      orm[idx + 3] = 255;
      emissive[idx] = trace ? 48 : 0;
      emissive[idx + 1] = trace ? 148 : 0;
      emissive[idx + 2] = trace ? 214 : 0;
      emissive[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 1.9)),
    orm: encodePngRgba(size, size, orm),
    emissive: encodePngRgba(size, size, emissive),
  };
}

function generateReflectiveGlassMaps(size = 256) {
  const rng = makeRng(110419);
  const bow = makePeriodicGrid(rng, 8);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const pane = size / 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ly = y % pane;
    const hJoint = ly < 2 || ly >= pane - 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lx = x % pane;
      const vJoint = lx < 2 || lx >= pane - 2;
      const joint = hJoint || vJoint;
      const w = samplePeriodic(bow, 8, u, v);
      const paneTint = ((Math.floor(x / pane) + Math.floor(y / pane)) % 2) * 6;
      const idx = (y * size + x) * 4;
      if (joint) {
        albedo[idx] = 74;
        albedo[idx + 1] = 88;
        albedo[idx + 2] = 108;
      } else {
        albedo[idx] = clampByte(168 + paneTint + w * 14);
        albedo[idx + 1] = clampByte(206 + paneTint + w * 12);
        albedo[idx + 2] = clampByte(234 + paneTint + w * 10);
      }
      albedo[idx + 3] = 255;
      height[y * size + x] = joint ? 0.28 : 0.56 + w * 0.04;
      orm[idx] = clampByte(joint ? 172 : 252);
      orm[idx + 1] = clampByte(joint ? 176 : 14 + Math.abs(w) * 14);
      orm[idx + 2] = clampByte(joint ? 18 : 96 + paneTint * 2);
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 1.4)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateIndustrialFlooringMaps(size = 256) {
  const rng = makeRng(110491);
  const grit = makePeriodicGrid(rng, 32);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  const tile = size / 2;
  const studStep = tile / 8;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ly = y % tile;
    const hJoint = ly < 2 || ly >= tile - 2;
    const sy = ((ly % studStep) / studStep) - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lx = x % tile;
      const vJoint = lx < 2 || lx >= tile - 2;
      const joint = hJoint || vJoint;
      const sx = ((lx % studStep) / studStep) - 0.5;
      const d = Math.hypot(sx, sy);
      const stud = !joint && d < 0.28 ? 1 - (d / 0.28) * 0.25 : 0;
      const g = samplePeriodic(grit, 32, u, v);
      const base = joint ? 58 : 88 + stud * 22 + g * 18;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(base - 2);
      albedo[idx + 1] = clampByte(base + 3);
      albedo[idx + 2] = clampByte(base + 11);
      albedo[idx + 3] = 255;
      height[y * size + x] = joint ? 0.14 : 0.44 + stud * 0.36 + g * 0.06;
      orm[idx] = clampByte(joint ? 132 : stud > 0 ? 246 : 216 + g * 16);
      orm[idx + 1] = clampByte(joint ? 240 : stud > 0 ? 186 : 214 + g * 24);
      orm[idx + 2] = 0;
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.8)),
    orm: encodePngRgba(size, size, orm),
  };
}

function generateWaterMaps(size = 256) {
  const rng = makeRng(110567);
  const g1 = makePeriodicGrid(rng, 16);
  const g2 = makePeriodicGrid(rng, 32);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w1 = samplePeriodic(g1, 16, u, v);
      const w2 = samplePeriodic(g2, 32, u, v);
      const swell = Math.sin(u * Math.PI * 2 * 4 + v * Math.PI * 2 * 2) * 0.12
        + Math.cos(v * Math.PI * 2 * 6 - u * Math.PI * 2 * 2) * 0.09;
      const h = 0.5 + swell + w1 * 0.32 + w2 * 0.16;
      height[y * size + x] = h;
      const caustic = Math.max(0, Math.min(1, (h - 0.35) * 1.45));
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(62 + caustic * 44);
      albedo[idx + 1] = clampByte(142 + caustic * 56);
      albedo[idx + 2] = clampByte(188 + caustic * 48);
      albedo[idx + 3] = 255;
      orm[idx] = clampByte(246 + caustic * 8);
      orm[idx + 1] = clampByte(14 + (1 - caustic) * 16);
      orm[idx + 2] = clampByte(26 + caustic * 10);
      orm[idx + 3] = 255;
    }
  }
  const normalRgba = heightToNormalRgba(size, height, 2.2);
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, normalRgba),
    normalRgba,
    orm: encodePngRgba(size, size, orm),
  };
}

function generateVegetationMaps(size = 256) {
  const rng = makeRng(110629);
  const macro = makePeriodicGrid(rng, 16);
  const tuft = makePeriodicGrid(rng, 64);
  const albedo = Buffer.alloc(size * size * 4);
  const orm = Buffer.alloc(size * size * 4);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const m = samplePeriodic(macro, 16, u, v);
      const t = samplePeriodic(tuft, 64, u, v);
      const blade = Math.sin((u * 32 + t * 2.5) * Math.PI * 2) * 0.08 + Math.cos((v * 32 - m * 2.0) * Math.PI * 2) * 0.06;
      const h = Math.max(0, Math.min(1, 0.5 + m * 0.3 + t * 0.38 + blade));
      height[y * size + x] = h;
      const idx = (y * size + x) * 4;
      albedo[idx] = clampByte(86 + m * 28 + t * 34);
      albedo[idx + 1] = clampByte(136 + m * 36 + t * 44);
      albedo[idx + 2] = clampByte(96 + m * 20 + t * 26);
      albedo[idx + 3] = 255;
      orm[idx] = clampByte(168 + h * 78);
      orm[idx + 1] = clampByte(208 + (1 - h) * 34);
      orm[idx + 2] = 0;
      orm[idx + 3] = 255;
    }
  }
  return {
    albedo: encodePngRgba(size, size, albedo),
    normal: encodePngRgba(size, size, heightToNormalRgba(size, height, 2.6)),
    orm: encodePngRgba(size, size, orm),
  };
}

// ---------------------------------------------------------------------------
// Optional CLI KTX2/Basis Universal encoding (only when toktx or basisu exists)
// ---------------------------------------------------------------------------
function detectKtx2Encoder() {
  for (const bin of ['toktx', 'basisu']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Binary not installed in this environment
    }
  }
  return null;
}

const wantsKtx2 = process.argv.includes('--with-ktx2');

// ---------------------------------------------------------------------------
// Execute generation & record exact SHA-256 + byte lengths
// ---------------------------------------------------------------------------
const checksums = {};

function writeTracked(relPublicPath, buffer) {
  const absPath = path.join(ROOT, 'public', relPublicPath.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  checksums[relPublicPath] = { bytes: buffer.length, sha256 };
  console.log(`  generated ${relPublicPath} (${(buffer.length / 1024).toFixed(1)} KB, sha256:${sha256.slice(0, 12)}…)`);
}

console.log('Generating first-party Draftwork World models…');
writeTracked('/assets/models/nexus-waystone.glb', buildNexusWaystoneGlb());
writeTracked('/assets/models/archive-monolith.glb', buildArchiveMonolithGlb());
writeTracked('/assets/models/observatory-orrery.glb', buildObservatoryOrreryGlb());
writeTracked('/assets/models/workstation-console.glb', buildWorkstationConsoleGlb());
writeTracked('/assets/models/lounge-planter.glb', buildLoungePlanterGlb());
writeTracked('/assets/models/transit-kiosk.glb', buildTransitKioskGlb());

console.log('Generating seamless power-of-2 architectural textures & 14-family PBR sets…');
// Heritage / existing named architectural sets (preserved for backward compatibility)
const travertineAlbedoPng = generateTravertineTexture(512);
writeTracked('/assets/textures/travertine-albedo.png', travertineAlbedoPng);
writeTracked('/assets/textures/travertine-orm.png', generateTravertineOrmTexture(256));
const warmOakAlbedoPng = generateWarmOakTexture(512);
writeTracked('/assets/textures/warm-oak-albedo.png', warmOakAlbedoPng);
const warmOakMaps = generateWarmOakMaps(256);
writeTracked('/assets/textures/warm-oak-normal.png', warmOakMaps.normal);
writeTracked('/assets/textures/warm-oak-orm.png', warmOakMaps.orm);
const concreteAlbedoPng = generateConcreteTexture(256);
writeTracked('/assets/textures/architectural-concrete-albedo.png', concreteAlbedoPng);
writeTracked('/assets/textures/architectural-concrete-orm.png', generateConcreteOrmTexture(256));
writeTracked('/assets/textures/structural-concrete-height.png', generateStructuralConcreteHeight(256));
writeTracked('/assets/textures/plaza-terrazzo-albedo.png', generatePlazaTerrazzoTexture(512));
writeTracked('/assets/textures/stone-normal.png', generateStoneNormalMap(256));
const brushedMetalMaps = generateBrushedMetalMaps(256);
writeTracked('/assets/textures/brushed-aluminium-albedo.png', generateBrushedAluminiumAlbedo(256));
writeTracked('/assets/textures/brushed-metal-normal.png', brushedMetalMaps.normal);
writeTracked('/assets/textures/brushed-metal-orm.png', brushedMetalMaps.orm);
const asphaltMaps = generateAsphaltMaps(256);
writeTracked('/assets/textures/asphalt-albedo.png', asphaltMaps.albedo);
writeTracked('/assets/textures/asphalt-normal.png', asphaltMaps.normal);
writeTracked('/assets/textures/asphalt-orm.png', asphaltMaps.orm);
writeTracked('/assets/textures/perforated-grille-alpha.png', generatePerforatedGrilleAlpha(256));

// Complete remaining material families (14/14 families covered)
const titaniumMaps = generateTitaniumMaps(256);
writeTracked('/assets/textures/titanium-albedo.png', titaniumMaps.albedo);
writeTracked('/assets/textures/titanium-normal.png', titaniumMaps.normal);
writeTracked('/assets/textures/titanium-orm.png', titaniumMaps.orm);

const gunmetalMaps = generateGunmetalMaps(256);
writeTracked('/assets/textures/gunmetal-albedo.png', gunmetalMaps.albedo);
writeTracked('/assets/textures/gunmetal-normal.png', gunmetalMaps.normal);
writeTracked('/assets/textures/gunmetal-orm.png', gunmetalMaps.orm);

const carbonMaps = generateCarbonCompositeMaps(256);
writeTracked('/assets/textures/carbon-composite-albedo.png', carbonMaps.albedo);
writeTracked('/assets/textures/carbon-composite-normal.png', carbonMaps.normal);
writeTracked('/assets/textures/carbon-composite-orm.png', carbonMaps.orm);

const ceramicMaps = generateCeramicCladdingMaps(256);
writeTracked('/assets/textures/ceramic-cladding-albedo.png', ceramicMaps.albedo);
writeTracked('/assets/textures/ceramic-cladding-normal.png', ceramicMaps.normal);
writeTracked('/assets/textures/ceramic-cladding-orm.png', ceramicMaps.orm);

const archPanelMaps = generateArchitecturalPanelMaps(256);
writeTracked('/assets/textures/architectural-panel-albedo.png', archPanelMaps.albedo);
writeTracked('/assets/textures/architectural-panel-normal.png', archPanelMaps.normal);
writeTracked('/assets/textures/architectural-panel-orm.png', archPanelMaps.orm);
writeTracked('/assets/textures/architectural-panel-emissive.png', archPanelMaps.emissive);

const smartGlassMaps = generateSmartGlassMaps(256);
writeTracked('/assets/textures/smart-glass-albedo.png', smartGlassMaps.albedo);
writeTracked('/assets/textures/smart-glass-normal.png', smartGlassMaps.normal);
writeTracked('/assets/textures/smart-glass-orm.png', smartGlassMaps.orm);
writeTracked('/assets/textures/smart-glass-emissive.png', smartGlassMaps.emissive);

const reflectiveGlassMaps = generateReflectiveGlassMaps(256);
writeTracked('/assets/textures/reflective-glass-albedo.png', reflectiveGlassMaps.albedo);
writeTracked('/assets/textures/reflective-glass-normal.png', reflectiveGlassMaps.normal);
writeTracked('/assets/textures/reflective-glass-orm.png', reflectiveGlassMaps.orm);

const industrialFloorMaps = generateIndustrialFlooringMaps(256);
writeTracked('/assets/textures/industrial-flooring-albedo.png', industrialFloorMaps.albedo);
writeTracked('/assets/textures/industrial-flooring-normal.png', industrialFloorMaps.normal);
writeTracked('/assets/textures/industrial-flooring-orm.png', industrialFloorMaps.orm);

const waterMaps = generateWaterMaps(256);
writeTracked('/assets/textures/water-albedo.png', waterMaps.albedo);
writeTracked('/assets/textures/water-normal.png', waterMaps.normal);
writeTracked('/assets/textures/water-orm.png', waterMaps.orm);

const vegetationMaps = generateVegetationMaps(256);
writeTracked('/assets/textures/vegetation-albedo.png', vegetationMaps.albedo);
writeTracked('/assets/textures/vegetation-normal.png', vegetationMaps.normal);
writeTracked('/assets/textures/vegetation-orm.png', vegetationMaps.orm);

// Constrained-hardware 128x128 lower-resolution variants (box-filter / renormalized normals)
console.log('Generating 128x128 constrained-tier texture variants…');
const writeLowColor = (srcPng, outRel) => {
  const decoded = decodePngRgbaUnfiltered(srcPng);
  const lowRgba = downsampleRgba(decoded.width, decoded.rgba, 128);
  writeTracked(outRel, encodePngRgba(128, 128, lowRgba));
};
writeLowColor(travertineAlbedoPng, '/assets/textures/travertine-albedo-low.png');
writeLowColor(warmOakAlbedoPng, '/assets/textures/warm-oak-albedo-low.png');
writeLowColor(concreteAlbedoPng, '/assets/textures/architectural-concrete-albedo-low.png');
writeLowColor(archPanelMaps.albedo, '/assets/textures/architectural-panel-albedo-low.png');
writeLowColor(asphaltMaps.albedo, '/assets/textures/asphalt-albedo-low.png');
writeTracked('/assets/textures/water-normal-low.png', encodePngRgba(128, 128, downsampleNormalRgba(256, waterMaps.normalRgba, 128)));

if (wantsKtx2) {
  const encoder = detectKtx2Encoder();
  if (!encoder) {
    console.log('NOTE: --with-ktx2 requested, but neither toktx nor basisu is installed on PATH; skipping KTX2 encoding and keeping lossless local PNG fallbacks.');
  } else {
    console.log(`Encoding KTX2 companions using ${encoder}…`);
    for (const rel of Object.keys(checksums)) {
      if (!rel.startsWith('/assets/textures/') || !rel.endsWith('.png')) continue;
      const srcAbs = path.join(ROOT, 'public', rel.replace(/^\//, ''));
      const outRel = rel.replace(/\.png$/, '.ktx2');
      const outAbs = path.join(ROOT, 'public', outRel.replace(/^\//, ''));
      const isLinear = /-(normal|orm|height|alpha)(-low)?\.png$/i.test(rel);
      const args = encoder === 'toktx'
        ? [
            '--genmipmap',
            '--t2',
            ...(isLinear ? ['--encode', 'uastc', '--assign_oetf', 'linear'] : ['--encode', 'etc1s', '--assign_oetf', 'srgb']),
            outAbs,
            srcAbs,
          ]
        : [
            '-ktx2',
            '-mipmap',
            ...(isLinear ? ['-uastc', '-linear'] : []),
            '-output_file',
            outAbs,
            srcAbs,
          ];
      execFileSync(encoder, args, { stdio: 'inherit' });
      const buf = fs.readFileSync(outAbs);
      checksums[outRel] = { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
    }
  }
}

console.log('Generating local Radiance RGBE HDR environment…');
writeTracked('/assets/env/draftwork-twilight.hdr', generateTwilightHdr(128, 64));

console.log('Syncing verified local Three.js decoders (Apache-2.0)…');
const copyDecoder = (srcRel, destPublicRel) => {
  const srcAbs = path.join(ROOT, srcRel);
  const buf = fs.readFileSync(srcAbs);
  writeTracked(destPublicRel, buf);
};
copyDecoder('node_modules/three/examples/jsm/libs/draco/draco_decoder.wasm', '/assets/decoders/draco/draco_decoder.wasm');
copyDecoder('node_modules/three/examples/jsm/libs/draco/draco_wasm_wrapper.js', '/assets/decoders/draco/draco_wasm_wrapper.js');
copyDecoder('node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm', '/assets/decoders/basis/basis_transcoder.wasm');
copyDecoder('node_modules/three/examples/jsm/libs/basis/basis_transcoder.js', '/assets/decoders/basis/basis_transcoder.js');

fs.mkdirSync(path.dirname(CHECKSUMS_PATH), { recursive: true });
fs.writeFileSync(CHECKSUMS_PATH, `${JSON.stringify(checksums, null, 2)}\n`, 'utf8');
console.log(`\nWrote ${Object.keys(checksums).length} checksums to src/lib/worldAssetChecksums.json`);
