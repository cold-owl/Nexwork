import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { NOCTURNE_LIGHTING_PRESETS, type NocturneTimeOfDay } from './nocturneArtDirection';
import { createNocturneMaterialLibrary } from '../components/world/nocturneMaterials';

function withMockCanvas<T>(fn: (recordedColors: string[]) => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const recordedColors: string[] = [];
  const makeContext = (canvas: { width: number; height: number }) => {
    let buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    let currentFill = 'rgb(128,128,128)';
    let currentStroke = '#000000';
    const grad = {
      addColorStop: (_stop: number, color: string) => {
        if (canvas.width === 512 && canvas.height === 512) recordedColors.push(color);
      },
    };
    return {
      get fillStyle() {
        return currentFill;
      },
      set fillStyle(v: unknown) {
        if (typeof v === 'string') {
          currentFill = v;
          if (canvas.width === 512 && canvas.height === 512) recordedColors.push(v);
        }
      },
      get strokeStyle() {
        return currentStroke;
      },
      set strokeStyle(v: unknown) {
        if (typeof v === 'string') {
          currentStroke = v;
          if (canvas.width === 512 && canvas.height === 512) recordedColors.push(v);
        }
      },
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
      fillRect: () => {},
      clearRect: () => {},
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
        buffer = new Uint8ClampedArray(img.data);
      },
      getImageData: () => ({ width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(buffer) }),
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      save: () => {},
      restore: () => {},
    };
  };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`Unexpected element: ${tag}`);
      const c = { width: 1, height: 1, getContext: () => makeContext(c) };
      return c;
    },
  };
  try {
    return fn(recordedColors);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
}

function assertNeutralHex(hex: number, label: string): void {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  assert.equal(r, g, `${label} must have R === G (got #${hex.toString(16).padStart(6, '0')})`);
  assert.equal(g, b, `${label} must have G === B (got #${hex.toString(16).padStart(6, '0')})`);
}

function assertNeutralColorString(color: string, label: string): void {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    assertNeutralHex(parseInt(hex[1], 16), `${label}: ${color}`);
    return;
  }
  const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    const [, r, g, b] = rgb.map(Number);
    assert.equal(r, g, `${label} must have R === G (got ${color})`);
    assert.equal(g, b, `${label} must have G === B (got ${color})`);
  }
}

test('NOCTURNE_LIGHTING_PRESETS terrainTintHex uses exact neutral grey values', () => {
  assert.equal(NOCTURNE_LIGHTING_PRESETS.day.terrainTintHex, 0xa0a0a0);
  assert.equal(NOCTURNE_LIGHTING_PRESETS.evening.terrainTintHex, 0x777777);
  assert.equal(NOCTURNE_LIGHTING_PRESETS.night.terrainTintHex, 0x494949);

  assertNeutralHex(NOCTURNE_LIGHTING_PRESETS.day.terrainTintHex, 'day.terrainTintHex');
  assertNeutralHex(NOCTURNE_LIGHTING_PRESETS.evening.terrainTintHex, 'evening.terrainTintHex');
  assertNeutralHex(NOCTURNE_LIGHTING_PRESETS.night.terrainTintHex, 'night.terrainTintHex');
});

test('terrainGround stays strictly neutral across TOD cycles, context restore, texture, and shader overrides', () => {
  withMockCanvas((recordedColors) => {
    const lib = createNocturneMaterialLibrary(4);
    try {
      const mat = lib.terrainGround;
      assert.equal(mat.name, 'nocturne-continuous-base-terrain-material');
      assert.equal(mat.type, 'MeshStandardMaterial');
      assert.ok(mat.map, 'terrainGround must keep its albedo texture');
      assert.equal(mat.map.colorSpace, THREE.SRGBColorSpace);
      assert.ok(mat.roughnessMap, 'terrainGround must keep its linear roughness map');
      assert.equal(mat.roughnessMap.colorSpace, THREE.NoColorSpace);

      // Verify every recorded color from the 512x512 terrain texture is strictly neutral grey
      assert.ok(recordedColors.length > 0, 'Expected recorded terrain texture colors');
      for (const c of recordedColors) {
        assertNeutralColorString(c, 'terrain texture');
      }

      // Cycle Day -> Evening -> Night -> Day and verify strict persistence
      const expected: Array<[NocturneTimeOfDay, string]> = [
        ['day', 'a0a0a0'],
        ['evening', '777777'],
        ['night', '494949'],
        ['day', 'a0a0a0'],
      ];
      for (const [mode, hexStr] of expected) {
        lib.applyTimeOfDay(mode);
        assert.equal(mat.color.getHexString(), hexStr, `${mode} tint hex mismatch`);
        assert.equal(mat.fog, false, `${mode} must disable global scene fog on terrainGround`);
        assert.equal(mat.metalness, 0.0, `${mode} must keep metalness at 0`);
        assert.equal(mat.roughness, 1.0, `${mode} must keep roughness at 1.0`);
        assert.equal(mat.envMapIntensity, 0.0, `${mode} must disable colored environment reflections`);
        const meta = mat.userData.neutralTerrainFix as {
          applied: boolean;
          mode: string;
          neutralFogEnabled: boolean;
          neutralFogHex: string;
          lightingIsolated: boolean;
          uniforms: { uTerrainFogColor: { value: THREE.Vector3 } };
        };
        assert.equal(meta.applied, true);
        assert.equal(meta.mode, mode);
        assert.equal(meta.neutralFogEnabled, true);
        assert.equal(meta.lightingIsolated, true);
        assertNeutralColorString(meta.neutralFogHex, `${mode} neutralFogHex`);
        const fc = meta.uniforms.uTerrainFogColor.value;
        assert.equal(fc.x, fc.y, `${mode} uTerrainFogColor.x must equal .y`);
        assert.equal(fc.y, fc.z, `${mode} uTerrainFogColor.y must equal .z`);
      }

      // Context restore preserves the active mode (switch to night, then restore)
      lib.applyTimeOfDay('night');
      lib.refreshTexturesAfterContextRestore();
      assert.equal(mat.color.getHexString(), '494949');
      assert.equal(mat.fog, false);
      assert.equal(mat.metalness, 0.0);
      assert.equal(mat.envMapIntensity, 0.0);

      // Verify onBeforeCompile shader patch integrates cleanly with Three.js MeshStandardMaterial chunks
      const fakeShader = {
        uniforms: {} as Record<string, { value: unknown }>,
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      };
      mat.onBeforeCompile(
        fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      assert.ok(fakeShader.uniforms.uTerrainFogColor);
      assert.ok(fakeShader.uniforms.uTerrainFogDensity);
      assert.ok(fakeShader.uniforms.uTerrainLightBoost);
      assert.match(fakeShader.vertexShader, /varying float vTerrainFogDepth;/);
      assert.match(fakeShader.vertexShader, /vTerrainFogDepth = - mvPosition\.z;/);
      assert.match(fakeShader.fragmentShader, /dot\( totalDiffuse, vec3\( 0\.2126, 0\.7152, 0\.0722 \) \)/);
      assert.match(fakeShader.fragmentShader, /mix\( gl_FragColor\.rgb, uTerrainFogColor, clamp\( terrainFogFactor, 0\.0, 1\.0 \) \)/);
    } finally {
      lib.dispose();
    }
  });
});


test('visible Obsidian Mirrorfield slabs remain neutral graphite under violet evening/night lighting', () => {
  withMockCanvas(() => {
    const lib = createNocturneMaterialLibrary(4);
    try {
      const expected: Array<[NocturneTimeOfDay, string, string, string]> = [
        ['day', '343434', '1b1b1b', '292929'],
        ['evening', '252525', '151515', '202020'],
        ['night', '191919', '101010', '171717'],
      ];
      for (const [mode, matteHex, satinHex, edgeHex] of expected) {
        lib.applyTimeOfDay(mode);
        assert.equal(lib.obsidianMatte.color.getHexString(), matteHex);
        assert.equal(lib.obsidianSatinReflective.color.getHexString(), satinHex);
        assert.equal(lib.obsidianEdgeTrim.color.getHexString(), edgeHex);
        assertNeutralHex(lib.obsidianMatte.color.getHex(), `${mode} visible matte ground`);
        assertNeutralHex(lib.obsidianSatinReflective.color.getHex(), `${mode} visible satin ground`);
        assertNeutralHex(lib.obsidianEdgeTrim.color.getHex(), `${mode} visible ground trim`);
        assert.equal(lib.obsidianMatte.userData.neutralGraphiteGroundLighting, true);
        assert.equal(lib.obsidianSatinReflective.userData.neutralGraphiteGroundLighting, true);
      }

      const materialCases = [
        {
          material: lib.obsidianMatte,
          fragmentShader: THREE.ShaderLib.standard.fragmentShader,
        },
        {
          material: lib.obsidianSatinReflective,
          fragmentShader: THREE.ShaderLib.physical.fragmentShader,
        },
      ];
      for (const entry of materialCases) {
        const shader = {
          uniforms: {} as Record<string, { value: unknown }>,
          vertexShader: THREE.ShaderLib.standard.vertexShader,
          fragmentShader: entry.fragmentShader,
        };
        entry.material.onBeforeCompile(
          shader as unknown as THREE.WebGLProgramParametersWithUniforms,
          {} as THREE.WebGLRenderer,
        );
        assert.match(shader.fragmentShader, /noxGraphiteLuminance/);
        assert.match(shader.fragmentShader, /vec3 outgoingLight = vec3\( noxGraphiteLuminance \)/);
      }
    } finally {
      lib.dispose();
    }
  });
});
