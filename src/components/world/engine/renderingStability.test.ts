import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { resolveShadowFilterConfig } from './renderProfile';
import { applyTextureBudget } from './worldAssetPipeline';
import { createGpuFencePacer } from './worldRendering';

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

test('no production source file uses removed PCFSoftShadowMap or deprecated iridescenceThicknessRange', () => {
  const files = listSourceFiles(path.join(process.cwd(), 'src'));
  const offenders: string[] = [];
  for (const file of files) {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    if (/\bPCFSoftShadowMap\b/.test(code)) {
      offenders.push(`${path.relative(process.cwd(), file)} (PCFSoftShadowMap)`);
    }
    if (/\biridescenceThicknessRange\b/.test(code)) {
      offenders.push(`${path.relative(process.cwd(), file)} (iridescenceThicknessRange)`);
    }
  }
  assert.deepEqual(offenders, [], `Found deprecated/removed Three.js API usage: ${offenders.join(', ')}`);
});

test('resolveShadowFilterConfig maps legacy pcf-soft intent to PCFShadowMap with softer radius', () => {
  assert.deepEqual(resolveShadowFilterConfig('pcf-soft'), {
    shadowMapType: 'pcf',
    shadowRadius: 2.2,
  });
  assert.deepEqual(resolveShadowFilterConfig('pcf'), {
    shadowMapType: 'pcf',
    shadowRadius: 1.0,
  });
});

test('applyTextureBudget never enables generateMipmaps on CompressedTexture and guards mip filter', () => {
  const singleMip = new THREE.CompressedTexture(
    [{ data: new Uint8Array(16), width: 4, height: 4 }],
    4,
    4,
  );
  singleMip.minFilter = THREE.LinearMipmapLinearFilter;
  singleMip.generateMipmaps = true;

  applyTextureBudget(singleMip, {
    profileId: 'ultra',
    rendererMaxAnisotropy: 8,
    colorSpace: 'srgb',
    allowMipmapsOverride: true,
  });
  assert.equal(singleMip.generateMipmaps, false);
  assert.equal(singleMip.minFilter, THREE.LinearFilter);
  assert.equal(singleMip.colorSpace, THREE.SRGBColorSpace);

  const multiMip = new THREE.CompressedTexture(
    [
      { data: new Uint8Array(16), width: 4, height: 4 },
      { data: new Uint8Array(4), width: 2, height: 2 },
    ],
    4,
    4,
  );
  applyTextureBudget(multiMip, {
    profileId: 'ultra',
    rendererMaxAnisotropy: 8,
    colorSpace: 'linear',
    allowMipmapsOverride: true,
  });
  assert.equal(multiMip.generateMipmaps, false);
  assert.equal(multiMip.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(multiMip.colorSpace, THREE.NoColorSpace);
});

test('nocturneMaterials onBeforeCompile shader anchors exist in installed Three.js build', () => {
  const threePath = path.join(process.cwd(), 'node_modules/three/build/three.module.js');
  const threeSrc = fs.readFileSync(threePath, 'utf8');
  const requiredAnchors = [
    '#include <common>',
    '#include <worldpos_vertex>',
    '#include <project_vertex>',
    '#include <lights_fragment_maps>',
    '#include <aomap_fragment>',
    '#include <fog_fragment>',
    'normal = normalize( tbn * mapN );',
    'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
    'computeSpecularOcclusion',
    'clearcoatSpecularIndirect',
  ];
  for (const anchor of requiredAnchors) {
    assert.equal(
      threeSrc.includes(anchor),
      true,
      `Three.js build is missing expected shader anchor: ${anchor}`,
    );
  }
});

test('transparent water, ripple, hologram, and plinth ring materials disable depthWrite', () => {
  const matsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/world/nocturneMaterials.ts'), 'utf8');
  assert.match(matsSrc, /emissiveIntensity:\s*0\.14,\s*transparent:\s*true,\s*depthWrite:\s*false,\s*opacity:\s*0\.9/);
  assert.match(matsSrc, /metalness:\s*0\.0,\s*transparent:\s*true,\s*depthWrite:\s*false,\s*opacity:\s*0\.68/);

  const builderSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/world/nocturneMasterplanBuilder.ts'), 'utf8');
  assert.match(builderSrc, /const holoMat = new THREE\.MeshStandardMaterial\(\{[\s\S]*?transparent:\s*true,\s*depthWrite:\s*false,\s*opacity:\s*0\.9/);

  const customSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/world/CustomizationPanel.tsx'), 'utf8');
  assert.match(customSrc, /const ringMat = new THREE\.MeshBasicMaterial\(\{[\s\S]*?transparent:\s*true,\s*depthWrite:\s*false,\s*opacity:\s*0\.45/);
});

test('all WebGLRenderer hosts handle context loss/restore and dispose renderLists', () => {
  const hosts = [
    'src/components/world/SpatialWorldCanvas.tsx',
    'src/components/world/IllustratedArtifactViewport.tsx',
    'src/components/world/CustomizationPanel.tsx',
  ];
  for (const rel of hosts) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(src, /addEventListener\('webglcontextlost'/, `${rel} missing webglcontextlost listener`);
    assert.match(src, /addEventListener\('webglcontextrestored'/, `${rel} missing webglcontextrestored listener`);
    assert.match(src, /removeEventListener\('webglcontextlost'/, `${rel} missing webglcontextlost cleanup`);
    assert.match(src, /removeEventListener\('webglcontextrestored'/, `${rel} missing webglcontextrestored cleanup`);
    assert.match(src, /renderLists\.dispose\(\)/, `${rel} missing renderLists.dispose()`);
  }
  const canvasSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'), 'utf8');
  assert.match(canvasSrc, /envCache\.dropAfterContextLoss\(\)/, 'SpatialWorldCanvas should drop stale PMREM refs on context restore');
});

test('createGpuFencePacer releases pending fence and halts polling when context is lost', async () => {
  const savedWindow = (globalThis as { window?: unknown }).window;
  const savedGl2 = (globalThis as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext;
  class FakeWebGL2 {}
  let deletedCount = 0;
  let getSyncCalls = 0;
  const fakeSync = {} as WebGLSync;
  const timers: Array<() => void> = [];
  const fakeGl = Object.assign(new FakeWebGL2(), {
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    SYNC_STATUS: 2,
    SIGNALED: 3,
    fenceSync: () => fakeSync,
    flush: () => {},
    getSyncParameter: () => {
      getSyncCalls += 1;
      return 0;
    },
    deleteSync: () => {
      deletedCount += 1;
    },
    isContextLost: () => true,
  });

  (globalThis as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext = FakeWebGL2;
  (globalThis as { window?: unknown }).window = {
    setTimeout: (fn: () => void) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout: () => {},
  };

  try {
    const pacer = createGpuFencePacer({
      gl: fakeGl as unknown as WebGL2RenderingContext,
      isSoftwareGl: true,
      isDisposed: () => false,
      isContextLost: () => false,
      isDocumentHidden: () => false,
    });
    let nextCalled = false;
    pacer.afterDraw(() => {
      nextCalled = true;
    });
    assert.equal(timers.length, 1);
    timers.shift()!();
    assert.equal(deletedCount, 1);
    assert.equal(getSyncCalls, 0);
    assert.equal(nextCalled, false);
    assert.equal(pacer.getDiagnostics().pendingFences, 0);
  } finally {
    (globalThis as { window?: unknown }).window = savedWindow;
    (globalThis as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext = savedGl2;
  }
});
