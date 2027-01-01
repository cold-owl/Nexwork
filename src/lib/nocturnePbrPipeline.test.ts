import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  ARCHITECTURAL_UV_SCALE_TABLE,
  PbrResourceRegistry,
  attachDetailNormalMap,
  createNocturneMaterialLibrary,
  ensurePbrUvChannelsAndTangents,
} from '../components/world/nocturneMaterials';
import { createArchitectureKitResources } from '../components/world/nocturneArchitectureKit';
import { resolveArchitecturalGlassTier } from '../components/world/engine/renderProfile';
import { ALL_MASTERPLAN_DISTRICT_IDS } from './nocturneArtDirection';
import { classifyMaterialTextureColorSpace } from '../components/world/engine/worldAssetPipeline';
import { WORLD_LOCAL_ASSETS } from './worldAssetManifest';

/** Minimal deterministic Canvas2D shim so createNocturneMaterialLibrary() runs directly in Node tests. */
function withMockCanvas<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const makeContext = (canvas: { width: number; height: number }) => {
    let buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    let currentFill = 'rgb(128,128,128)';
    const parseColor = (style: unknown): [number, number, number] => {
      if (typeof style !== 'string') return [128, 128, 128];
      const rgb = style.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      const hex = style.match(/^#([0-9a-f]{6})$/i);
      if (hex) {
        const v = parseInt(hex[1], 16);
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
      }
      return [128, 128, 128];
    };
    const fillRectPixels = (x: number, y: number, w: number, h: number) => {
      const [r, g, b] = parseColor(currentFill);
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(canvas.width, Math.ceil(x + w));
      const y1 = Math.min(canvas.height, Math.ceil(y + h));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * canvas.width + px) * 4;
          buffer[i] = r;
          buffer[i + 1] = g;
          buffer[i + 2] = b;
          buffer[i + 3] = 255;
        }
      }
    };
    const grad = { addColorStop: () => {} };
    return {
      get fillStyle() { return currentFill; },
      set fillStyle(v: unknown) { if (typeof v === 'string') currentFill = v; },
      strokeStyle: '#000000',
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
      fillRect: fillRectPixels,
      clearRect: () => { buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4); },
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
      const c = { width: 256, height: 256, ctx: null as unknown };
      return {
        get width() { return c.width; },
        set width(v: number) { c.width = v; },
        get height() { return c.height; },
        set height(v: number) { c.height = v; },
        getContext: () => {
          if (!c.ctx) c.ctx = makeContext(c);
          return c.ctx;
        },
      };
    },
  };
  try {
    return fn();
  } finally {
    (globalThis as { document?: unknown }).document = prevDoc;
  }
}

test('PbrResourceRegistry disposes shared textures strictly when refCount reaches 0', () => {
  const reg = new PbrResourceRegistry();
  let disposedCount = 0;
  const factory = () => ({ dispose: () => { disposedCount += 1; } });

  const a = reg.acquire('shared:orm', factory);
  const b = reg.acquire('shared:orm', factory);
  assert.equal(a, b, 'Repeated acquire must return the shared instance');
  assert.equal(reg.getRefCount('shared:orm'), 2);
  assert.equal(reg.getUniqueCount(), 1);
  assert.equal(reg.getTotalRefs(), 2);

  assert.equal(reg.release('shared:orm'), false);
  assert.equal(disposedCount, 0, 'Must not dispose while refCount > 0');
  assert.equal(reg.getRefCount('shared:orm'), 1);

  assert.equal(reg.release('shared:orm'), true);
  assert.equal(disposedCount, 1, 'Must dispose exactly once when refCount reaches 0');
  assert.equal(reg.getUniqueCount(), 0);
});

test('ensurePbrUvChannelsAndTangents mirrors uv1/uv2 and preserves indexed tangent safety', () => {
  const geo = new THREE.BoxGeometry(2, 2, 2);
  assert.equal(geo.getAttribute('uv1'), undefined);
  ensurePbrUvChannelsAndTangents(geo, { computeTangents: true });
  assert.ok(geo.getAttribute('uv1'), 'uv1 must be populated from uv');
  assert.ok(geo.getAttribute('uv2'), 'uv2 must be populated from uv');
  assert.ok(geo.getAttribute('tangent'), 'indexed geometry with uv+normal should receive tangents');
  geo.dispose();
});

test('classifyMaterialTextureColorSpace distinguishes color vs linear PBR map slots', () => {
  const makeTex = () => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  const mat = new THREE.MeshPhysicalMaterial({
    map: makeTex(),
    emissiveMap: makeTex(),
    normalMap: makeTex(),
    roughnessMap: makeTex(),
    metalnessMap: makeTex(),
    aoMap: makeTex(),
    bumpMap: makeTex(),
    displacementMap: makeTex(),
    alphaMap: makeTex(),
    clearcoatRoughnessMap: makeTex(),
    clearcoatNormalMap: makeTex(),
  });
  try {
    assert.equal(classifyMaterialTextureColorSpace(mat, mat.map!), 'srgb');
    assert.equal(classifyMaterialTextureColorSpace(mat, mat.emissiveMap!), 'srgb');
    for (const tex of [
      mat.normalMap!,
      mat.roughnessMap!,
      mat.metalnessMap!,
      mat.aoMap!,
      mat.bumpMap!,
      mat.displacementMap!,
      mat.alphaMap!,
      mat.clearcoatRoughnessMap!,
      mat.clearcoatNormalMap!,
    ]) {
      assert.equal(classifyMaterialTextureColorSpace(mat, tex), 'linear');
    }
  } finally {
    mat.dispose();
  }
});

test('authoritative NOCTURNE PBR library validates packed ORM, color spaces, physical ranges, unique surface maps, and detail normals', () => {
  withMockCanvas(() => {
    const lib = createNocturneMaterialLibrary(8, { pbrTextureSize: 128 });
    try {
      const stats = lib.getMaterialFactoryStats();
      assert.ok(stats.packedOrmTextures >= 8, `Expected >= 8 packed ORM textures, got ${stats.packedOrmTextures}`);
      assert.ok(stats.detailNormalMaterials >= 3, `Expected >= 3 detail-normal hero materials, got ${stats.detailNormalMaterials}`);
      assert.ok(stats.estimatedGpuMemoryBytes > 0 && stats.estimatedGpuMemoryBytes < 16 * 1024 * 1024);

      // 1. Validate colorSpace across EVERY texture slot on EVERY material
      const checkMatColorSpaces = (name: string, mat: THREE.Material) => {
        if (!(mat instanceof THREE.MeshStandardMaterial)) return;
        for (const colorSlot of [mat.map, mat.emissiveMap]) {
          if (colorSlot) {
            assert.equal(colorSlot.colorSpace, THREE.SRGBColorSpace, `${name} color/emissive map must be sRGB`);
          }
        }
        const phys = mat as THREE.MeshPhysicalMaterial;
        for (const linearSlot of [
          mat.normalMap,
          mat.roughnessMap,
          mat.metalnessMap,
          mat.aoMap,
          mat.bumpMap,
          mat.displacementMap,
          mat.alphaMap,
          phys.clearcoatRoughnessMap,
          phys.clearcoatNormalMap,
        ]) {
          if (linearSlot) {
            assert.equal(linearSlot.colorSpace, THREE.NoColorSpace, `${name} data map must be linear (NoColorSpace)`);
          }
        }
      };

      for (const [k, v] of Object.entries(lib)) {
        if (v instanceof THREE.Material) checkMatColorSpaces(k, v);
      }
      for (const [id, m] of Object.entries(lib.districtAccents)) checkMatColorSpaces(`districtAccents.${id}`, m);
      for (const [id, m] of Object.entries(lib.districtRoofs)) checkMatColorSpaces(`districtRoofs.${id}`, m);

      // 2. Verify glTF packed ORM texture reuse (single shared texture for AO/Roughness/Metalness)
      for (const [label, mat] of [
        ['architecturalStoneDetail', lib.architecturalStoneDetail],
        ['architecturalMetalDetail', lib.architecturalMetalDetail],
        ['brushedSteel', lib.brushedSteel],
        ['titanium', lib.titanium],
        ['cityTowerFacade', lib.cityTowerFacade],
        ['arcologyCladding', lib.arcologyCladding],
      ] as const) {
        assert.ok(mat.aoMap && mat.roughnessMap && mat.metalnessMap, `${label} must bind AO, roughness, metalness`);
        assert.equal(mat.aoMap, mat.roughnessMap, `${label} must share packed ORM across AO & roughness`);
        assert.equal(mat.roughnessMap, mat.metalnessMap, `${label} must share packed ORM across roughness & metalness`);
      }

      // Check pixel channel semantics directly on stone & metal ORM buffers
      const stoneOrm = (lib.architecturalStoneDetail.roughnessMap!.image as { data: Uint8Array }).data;
      const metalOrm = (lib.architecturalMetalDetail.roughnessMap!.image as { data: Uint8Array }).data;
      let stoneMaxB = 0;
      let metalSumB = 0;
      let metalSumG = 0;
      const pxCount = stoneOrm.length / 4;
      for (let i = 0; i < stoneOrm.length; i += 4) {
        stoneMaxB = Math.max(stoneMaxB, stoneOrm[i + 2]);
        metalSumG += metalOrm[i + 1];
        metalSumB += metalOrm[i + 2];
      }
      assert.equal(stoneMaxB, 0, 'Dielectric stone ORM blue (metalness) channel must stay 0');
      assert.ok(metalSumB / pxCount > 200, 'Brushed metal ORM blue (metalness) channel must be high');
      const metalRoughMean = metalSumG / pxCount / 255;
      assert.ok(
        lib.architecturalMetalDetail.roughness * metalRoughMean >= 0.22,
        'Brushed metal effective roughness must stay satin-calibrated (not mirror chrome)',
      );

      // 3. Physically plausible dielectric vs metallic bounds
      for (const [label, mat] of [
        ['limestone', lib.limestone],
        ['travertine', lib.travertine],
        ['basalt', lib.basalt],
        ['polishedConcrete', lib.polishedConcrete],
        ['texturedConcrete', lib.texturedConcrete],
        ['sculptedStone', lib.sculptedStone],
        ['sidewalkStone', lib.sidewalkStone],
        ['warmTimber', lib.warmTimber],
        ['darkHardwood', lib.darkHardwood],
        ['roadAsphalt', lib.roadAsphalt],
        ['parkTurf', lib.parkTurf],
        ['foliageCanopy', lib.foliageCanopy],
        ['treeBark', lib.treeBark],
        ['terrainGround', lib.terrainGround],
      ] as const) {
        assert.ok(mat.metalness <= 0.06, `${label} dielectric metalness too high: ${mat.metalness}`);
      }
      for (const [label, mat] of [
        ['brushedSteel', lib.brushedSteel],
        ['titanium', lib.titanium],
        ['gunmetal', lib.gunmetal],
        ['anodizedAluminium', lib.anodizedAluminium],
        ['bronze', lib.bronze],
        ['darkBronzeFin', lib.darkBronzeFin],
        ['satinAluminium', lib.satinAluminium],
        ['perforatedMetal', lib.perforatedMetal],
      ] as const) {
        assert.ok(mat.metalness >= 0.8, `${label} metal metalness too low: ${mat.metalness}`);
      }

      // 4. Material-specific map ownership (no lazy cloning of stone onto roads, wood, turf, bark, skyscrapers)
      assert.notEqual(lib.roadAsphalt.normalMap, lib.limestone.normalMap, 'Asphalt must have its own normal map');
      assert.notEqual(lib.warmTimber.normalMap, lib.limestone.normalMap, 'Timber must have its own normal map');
      assert.notEqual(lib.parkTurf.normalMap, lib.limestone.normalMap, 'Park turf must have its own normal map');
      assert.notEqual(lib.treeBark.normalMap, lib.limestone.normalMap, 'Tree bark must have its own normal map');
      assert.notEqual(lib.cityTowerFacade.normalMap, lib.brushedSteel.normalMap, 'Skyscraper facade must have its own recessed normal map');
      assert.ok(lib.perforatedMetal.alphaMap, 'Perforated metal must bind cutout alphaMap');
      assert.ok(lib.perforatedMetal.alphaTest > 0.3, 'Perforated metal must enable alphaTest cutout');
      assert.ok(lib.architecturalStoneDetail.displacementMap, 'Hero close-up stone must bind displacementMap');
      assert.equal(lib.limestone.displacementMap, null, 'Bulk limestone must not pay displacement cost');
      assert.equal(lib.roadAsphalt.displacementMap, null, 'Road asphalt must not pay displacement cost');

      // 5. Detail normal shader patch emits valid uniforms & normal_fragment_maps hook
      const fakeShader = {
        uniforms: {} as Record<string, { value: unknown }>,
        fragmentShader: '#include <common>\nnormal = normalize( tbn * mapN );',
      };
      const detailTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
      const testMat = new THREE.MeshStandardMaterial();
      attachDetailNormalMap(testMat, detailTex, 7.5, 0.25);
      testMat.onBeforeCompile(fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
      assert.ok(fakeShader.uniforms.uDetailNormalMap, 'onBeforeCompile must declare uDetailNormalMap uniform');
      assert.match(fakeShader.fragmentShader, /uniform sampler2D uDetailNormalMap;/);
      assert.match(fakeShader.fragmentShader, /detailMapN\.xy \* \( uDetailNormalStrength \* detailFade \)/);
      testMat.dispose();
      detailTex.dispose();

      // 6. Time-of-day transitions stay physically coherent (night road slightly damper than day)
      lib.applyTimeOfDay('day');
      const dayRoadRough = lib.roadAsphalt.roughness;
      lib.applyTimeOfDay('night');
      const nightRoadRough = lib.roadAsphalt.roughness;
      assert.ok(nightRoadRough < dayRoadRough, 'Night asphalt should be slightly damper/smoother than dry day tarmac');
    } finally {
      lib.dispose();
    }
  });
});

test('worldAssetManifest enforces linear colorSpace on all ORM/normal/alpha PBR textures', () => {
  let ormCount = 0;
  for (const spec of WORLD_LOCAL_ASSETS) {
    if (spec.format !== 'png') continue;
    if (/-(orm|normal|alpha)\.png$/.test(spec.localPath)) {
      assert.equal(spec.colorSpace, 'linear', `${spec.id} must declare linear colorSpace`);
      if (spec.localPath.endsWith('-orm.png')) ormCount += 1;
    }
    if (spec.localPath.endsWith('-albedo.png')) {
      assert.equal(spec.colorSpace, 'srgb', `${spec.id} must declare srgb colorSpace`);
    }
  }
  assert.ok(ormCount >= 5, `Expected >= 5 manifest packed ORM textures, got ${ormCount}`);
});

test('futuristic architectural material catalog supports tier-aware glass, distinct PBR maps, district pools, and interior reuse', () => {
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'ultra', isSoftwareGl: false }), 'ultra');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'high', isSoftwareGl: false }), 'physical');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'balanced', isSoftwareGl: false }), 'physical');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'performance', isSoftwareGl: false }), 'standard');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'mobile', isSoftwareGl: false }), 'standard');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'ultra', isSoftwareGl: true }), 'standard');

  for (const [name, entry] of Object.entries(ARCHITECTURAL_UV_SCALE_TABLE)) {
    assert.ok(entry.metersPerTile > 0 && entry.metersPerTile <= 12, `${name} metersPerTile out of range`);
    assert.ok(entry.repeatX >= 1 && entry.repeatY >= 1, `${name} repeat must be >= 1`);
  }

  withMockCanvas(() => {
    const ultraLib = createNocturneMaterialLibrary(8, { pbrTextureSize: 256, glassTier: 'ultra' });
    const stdLib = createNocturneMaterialLibrary(2, { pbrTextureSize: 0, glassTier: 'standard' });
    const kit = createArchitectureKitResources(ultraLib);
    try {
      // Ultra tier enables selective volumetric transmission/thickness + iridescence + sheen
      assert.ok(ultraLib.layeredGlassFacade.transmission > 0.4, 'Ultra layeredGlassFacade must enable transmission');
      assert.ok(ultraLib.layeredGlassFacade.thickness > 0, 'Ultra layeredGlassFacade must set thickness');
      assert.ok(ultraLib.reflectiveGlass.iridescence > 0, 'Ultra reflectiveGlass must enable iridescence');
      assert.ok(ultraLib.upholsteryFabric.sheen > 0, 'Ultra upholsteryFabric must enable textile sheen');

      // Standard / software-GL fallback disables heavy physical features gracefully
      assert.equal(stdLib.layeredGlassFacade.transmission, 0, 'Standard fallback must disable transmission');
      assert.equal(stdLib.reflectiveGlass.iridescence, 0, 'Standard fallback must disable iridescence');
      assert.equal(stdLib.upholsteryFabric.sheen, 0, 'Standard fallback must disable sheen');

      // Every new material exists with distinct dedicated normal maps on high tier
      const distinctNormalMats = [
        ['carbonComposite', ultraLib.carbonComposite],
        ['ceramicPanel', ultraLib.ceramicPanel],
        ['compositePanel', ultraLib.compositePanel],
        ['facadePanel', ultraLib.facadePanel],
        ['mattePolymer', ultraLib.mattePolymer],
        ['highDensityStructural', ultraLib.highDensityStructural],
        ['rubberFloor', ultraLib.rubberFloor],
        ['interiorFlooring', ultraLib.interiorFlooring],
        ['ceilingAcoustic', ultraLib.ceilingAcoustic],
        ['upholsteryFabric', ultraLib.upholsteryFabric],
        ['paintedIndustrial', ultraLib.paintedIndustrial],
        ['smartGlass', ultraLib.smartGlass],
        ['illuminatedGlass', ultraLib.illuminatedGlass],
      ] as const;
      const seenNormals = new Set<THREE.Texture>();
      for (const [label, mat] of distinctNormalMats) {
        assert.ok(mat.normalMap, `${label} must bind a dedicated normal map`);
        assert.equal(mat.normalMap!.colorSpace, THREE.NoColorSpace, `${label} normalMap must be linear`);
        assert.ok(!seenNormals.has(mat.normalMap!), `${label} must not reuse another surface normalMap`);
        seenNormals.add(mat.normalMap!);
      }
      assert.ok(ultraLib.polishedMetalTrim.metalness >= 0.95 && ultraLib.polishedMetalTrim.roughness <= 0.14);
      assert.equal(ultraLib.machinedSteel, ultraLib.brushedSteel);
      assert.ok(ultraLib.illuminatedGlass.emissiveMap, 'illuminatedGlass must bind selective emissiveMap');
      assert.equal(ultraLib.illuminatedGlass.emissiveMap!.colorSpace, THREE.SRGBColorSpace);

      // Zero undefined texture properties on software-GL fallback materials
      for (const [label, mat] of [
        ['carbonComposite', stdLib.carbonComposite],
        ['ceramicPanel', stdLib.ceramicPanel],
        ['facadePanel', stdLib.facadePanel],
        ['rubberFloor', stdLib.rubberFloor],
        ['upholsteryFabric', stdLib.upholsteryFabric],
        ['smartGlass', stdLib.smartGlass],
      ] as const) {
        assert.ok(mat.map !== undefined, `${label} map must not be undefined`);
        assert.ok(mat.normalMap !== undefined, `${label} normalMap must not be undefined`);
        assert.ok(mat.roughnessMap !== undefined, `${label} roughnessMap must not be undefined`);
      }

      // Dynamic smartGlass & illuminatedGlass respond cleanly to Day / Night transitions
      ultraLib.applyTimeOfDay('day');
      const daySmartOpacity = ultraLib.smartGlass.opacity;
      const dayIllumEmissive = ultraLib.illuminatedGlass.emissiveIntensity;
      ultraLib.applyTimeOfDay('night');
      assert.ok(ultraLib.smartGlass.opacity < daySmartOpacity, 'smartGlass should lighten at night');
      assert.ok(ultraLib.illuminatedGlass.emissiveIntensity > dayIllumEmissive, 'illuminatedGlass should brighten at night');

      // Pooled district variation covers all 9 districts and shares textures without cloning VRAM
      for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
        assert.equal(ultraLib.districtCladding[id].normalMap, ultraLib.compositePanel.normalMap);
        assert.equal(ultraLib.districtFacades[id].normalMap, ultraLib.facadePanel.normalMap);
        assert.equal(ultraLib.districtUpholstery[id].normalMap, ultraLib.upholsteryFabric.normalMap);
      }

      // Interior architecture kit reuses authoritative PBR textures across all 79 interiors
      assert.equal(kit.mats.ceramic.normalMap, ultraLib.ceramicPanel.normalMap);
      assert.equal(kit.mats.upholsterySlate.normalMap, ultraLib.upholsteryFabric.normalMap);
      assert.equal(kit.mats.serverBody.normalMap, ultraLib.paintedIndustrial.normalMap);
      assert.equal(kit.mats.serverTrim.normalMap, ultraLib.carbonComposite.normalMap);
      assert.equal(kit.mats.ceilingBaffle.normalMap, ultraLib.ceilingAcoustic.normalMap);
      assert.equal(kit.mats.slateDark.normalMap, ultraLib.highDensityStructural.normalMap);
      assert.equal(kit.mats.pedestalMarble.normalMap, ultraLib.interiorFlooring.normalMap);
    } finally {
      for (const d of kit.disposables) d.dispose();
      ultraLib.dispose();
      stdLib.dispose();
    }
  });
});

