import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  OBSIDIAN_FOUNDATION_CONSTANTS,
  computeContinuousBaseSpec,
  generateObsidianFoundationLayout,
  validateContinuousBaseCoverage,
  type BaseCoverageZone,
} from './obsidianFoundationLayout';
import { getMasterplanLayout } from './worldCollisionRegistry';
import { MASTERPLAN_DISTRICTS, WORLD_ENVELOPE, getMasterplanCenterWorld } from './nocturneMasterplan';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { createNocturneMaterialLibrary } from '../components/world/nocturneMaterials';
import {
  resolveLocalPlayerPresentation,
  sanitizePlayerSpawnPose,
  validatePlayerPosition,
} from './localPlayerCharacter';
import {
  createFallbackPlayerCharacter,
  createLocalPlayerCharacter,
  dedupeLocalPlayerMeshes,
} from '../components/world/localPlayerCharacterMesh';
import {
  createInitialWorldTransformationState,
  getWorldTransformationTargetForm,
  requestWorldFormToggle,
  stepWorldTransformation,
} from './worldTransformation';
import { createRemoteAvatarsLayer } from '../components/world/remoteAvatarsLayer';

function withMockCanvas<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const makeContext = (canvas: { width: number; height: number }) => {
    let buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    let currentFill = 'rgb(128,128,128)';
    const grad = { addColorStop: () => {} };
    return {
      get fillStyle() { return currentFill; },
      set fillStyle(v: unknown) { if (typeof v === 'string') currentFill = v; },
      strokeStyle: '#000000',
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
      font: '12px sans-serif',
      textAlign: 'center',
      textBaseline: 'middle',
      fillText: () => {},
      measureText: (txt: string) => ({ width: txt.length * 7 }),
      fillRect: () => {},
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
      roundRect: () => {},
      fill: () => {},
      stroke: () => {},
      save: () => {},
      restore: () => {},
    };
  };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`Unexpected element: ${tag}`);
      const c = { width: 128, height: 128, ctx: null as unknown };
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
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
}

function buildFoundationInputs() {
  const layout = getMasterplanLayout();
  const parks = layout.innerParks;
  const roads = layout.roadSegments
    .filter((seg) => seg.kind !== 'bridge')
    .map((seg) => ({
      sx: seg.start.x,
      sz: seg.start.z,
      ex: seg.end.x,
      ez: seg.end.z,
      halfWidthM: seg.widthM * 0.5 + 4.8,
    }));
  const districts = MEGABUILDING_SPECS.map((bSpec) => {
    const d = MASTERPLAN_DISTRICTS.find((md) => md.id === bSpec.districtId);
    const center = d ? getMasterplanCenterWorld(d) : { x: 0, z: 0 };
    return {
      x: center.x,
      z: center.z,
      halfW: Math.max(bSpec.widthM * 0.5 + 24, 52),
      halfD: Math.max(bSpec.depthM * 0.5 + 32, 62),
    };
  });
  return { parks, roads, districts };
}

test('1. continuous base mesh exists, uses terrainGround material, and is attached to masterplan root', () => {
  const builderSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/nocturneMasterplanBuilder.ts'),
    'utf8',
  );
  assert.equal(builderSrc.includes('terrainGroundMesh: null'), false, 'terrainGroundMesh must never be returned as null');
  assert.ok(builderSrc.includes('terrainGroundMesh: THREE.Mesh;'), 'NocturneMasterplanRuntime must type terrainGroundMesh as non-null THREE.Mesh');
  assert.ok(builderSrc.includes("terrainGroundMesh.name = 'nocturne-continuous-base-terrain'"));
  assert.ok(builderSrc.includes('new THREE.Mesh(terrainGroundGeo, mats.terrainGround)'));
  assert.ok(builderSrc.includes('root.add(terrainGroundMesh);'));
  assert.ok(builderSrc.includes('if (terrainGroundMesh.parent !== root)'));

  withMockCanvas(() => {
    const mats = createNocturneMaterialLibrary(4, { pbrTextureSize: 128, glassTier: 'ultra' });
    try {
      const foundation = generateObsidianFoundationLayout(buildFoundationInputs());
      const baseSpec = computeContinuousBaseSpec(foundation);
      const geo = new THREE.PlaneGeometry(baseSpec.widthM, baseSpec.depthM, 1, 1);
      geo.rotateX(-Math.PI * 0.5);
      const mesh = new THREE.Mesh(geo, mats.terrainGround);
      mesh.name = 'nocturne-continuous-base-terrain';
      mesh.position.set(0, baseSpec.elevationY, 0);
      const root = new THREE.Group();
      root.add(mesh);
      root.updateMatrixWorld(true);

      assert.equal(mesh.parent, root);
      assert.equal(mesh.visible, true);
      assert.equal(mesh.material, mats.terrainGround);
      geo.dispose();
    } finally {
      mats.dispose();
    }
  });
});

test('2. continuous base spans complete 6km world envelope and all 10 required visual coverage zones', () => {
  const inputs = buildFoundationInputs();
  const foundation = generateObsidianFoundationLayout(inputs);
  const baseSpec = computeContinuousBaseSpec(foundation);
  const envHalf = WORLD_ENVELOPE.widthM * 0.5;

  // Actual world-space Box3 derived from the rendered PlaneGeometry
  const geo = new THREE.PlaneGeometry(baseSpec.widthM, baseSpec.depthM, 1, 1);
  geo.rotateX(-Math.PI * 0.5);
  const mesh = new THREE.Mesh(geo);
  mesh.position.set(0, baseSpec.elevationY, 0);
  mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(mesh);
  geo.dispose();

  assert.ok(box.min.x <= -envHalf && box.max.x >= envHalf, 'Base must cover full X world envelope');
  assert.ok(box.min.z <= -envHalf && box.max.z >= envHalf, 'Base must cover full Z world envelope');
  assert.ok(box.min.x <= -OBSIDIAN_FOUNDATION_CONSTANTS.outerMaxRadiusM && box.max.x >= OBSIDIAN_FOUNDATION_CONSTANTS.outerMaxRadiusM);
  assert.ok(box.min.z <= -3380 && box.max.z >= 3380, 'Base must cover outer horizon mountain skirt radius');

  const report = validateContinuousBaseCoverage(baseSpec, foundation, {
    ...inputs,
    envelopeHalfExtentM: envHalf,
  });
  assert.equal(report.valid, true, `Uncovered samples: ${JSON.stringify(report.uncoveredSamples)}`);
  assert.equal(report.uncoveredSamples.length, 0);
  assert.equal(report.coveredSamples, report.totalSamples);

  const requiredZones: BaseCoverageZone[] = [
    'inner-city',
    'inter-plate-gap',
    'road-or-intersection',
    'park-boundary',
    'building-perimeter',
    'central-nexus-surroundings',
    'canal-edge',
    'promenade-transition',
    'outer-perimeter',
    'world-envelope-boundary',
  ];
  for (const zone of requiredZones) {
    assert.ok(report.samplesByZone[zone] > 0, `Coverage validation must test zone ${zone}`);
  }
});

test('3. Obsidian Mirrorfield plates, sub-bases, and canal basins remain strictly above continuous base', () => {
  const foundation = generateObsidianFoundationLayout(buildFoundationInputs());
  const baseSpec = computeContinuousBaseSpec(foundation);

  assert.ok(baseSpec.clearanceBelowLowestM >= 0.12, `Expected >= 0.12 m clearance below deepest foundation bottom, got ${baseSpec.clearanceBelowLowestM}`);
  for (const p of foundation.plates) {
    assert.ok(p.topY - p.thickness > baseSpec.elevationY, `Plate ${p.id} penetrates base geometry`);
    assert.ok(p.topY > baseSpec.elevationY + 0.8, `Plate ${p.id} top too close to base geometry`);
  }
  for (const sb of foundation.subBases) {
    assert.ok(sb.topY - sb.thickness > baseSpec.elevationY, 'Sub-base penetrates continuous base geometry');
  }
  for (const cb of foundation.canalBasinSegments) {
    assert.ok(cb.topY - cb.thickness > baseSpec.elevationY, 'Canal basin segment penetrates continuous base geometry');
  }
});

test('4. existing city surfaces (roads, sidewalks, promenades, metroDeck, parks, canal water) remain unobstructed', () => {
  const foundation = generateObsidianFoundationLayout(buildFoundationInputs());
  const baseSpec = computeContinuousBaseSpec(foundation);

  // Known authoritative elevations in nocturneMasterplanBuilder.ts
  const surfaceDatums = [
    { name: 'roadAsphalt-bottom', y: -0.46 - 0.96 * 0.5 },
    { name: 'sidewalkStone-bottom', y: -0.40 - 1.12 * 0.5 },
    { name: 'civicPlazaApron-bottom', y: -0.38 - 0.96 * 0.5 },
    { name: 'metroDeck', y: -0.76 },
    { name: 'promenadeRings', y: -0.74 },
    { name: 'greenbeltCorridors', y: -0.68 },
    { name: 'innerParks', y: -0.64 },
    { name: 'canalWater', y: -0.58 },
    { name: 'quay', y: -0.46 },
    { name: 'civicPlazaPromenade-top', y: 0.22 },
  ];
  for (const s of surfaceDatums) {
    assert.ok(s.y > baseSpec.elevationY, `Base plane (${baseSpec.elevationY}) must sit strictly below ${s.name} (${s.y})`);
  }
  assert.ok(foundation.stats.maxTopY <= OBSIDIAN_FOUNDATION_CONSTANTS.maxPlateTopY);
  assert.ok(foundation.stats.maxTopY < -0.76, 'Foundation plates must remain below metroDeck');
});

test('5. default valid third-person spawn displays local avatar', () => {
  const spawn = sanitizePlayerSpawnPose({ x: 0, y: 0, z: -64, yaw: 0 });
  assert.equal(validatePlayerPosition(spawn).valid, true);
  const res = resolveLocalPlayerPresentation({
    cameraMode: 'third-person',
    initialized: true,
    visualAttached: true,
    visualFailed: false,
    recovering: false,
    positionValid: true,
    isFirstPersonEyeCamera: false,
    cameraDistanceM: 4.5,
    activeTransitJourney: false,
    inSanctuaryOverview: false,
  });
  assert.deepEqual(res, { visible: true, presentationState: 'ready', reason: 'visible' });
});

test('full local avatar rig generates visible mesh geometry with valid vertex-colour buffers', () => {
  const rig = createLocalPlayerCharacter();
  try {
    assert.equal(rig.isFallback, false);
    assert.equal(rig.root.visible, true);
    assert.ok(rig.partCount >= 16, `Expected a complete stylized avatar, got ${rig.partCount} parts`);

    let meshCount = 0;
    let visibleMeshCount = 0;
    let missingVertexColorCount = 0;
    rig.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      meshCount += 1;
      if (mesh.visible) visibleMeshCount += 1;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.some((material) => material?.vertexColors)) {
        const position = mesh.geometry.getAttribute('position');
        const color = mesh.geometry.getAttribute('color');
        if (!position || !color || color.itemSize !== 3 || color.count !== position.count) {
          missingVertexColorCount += 1;
        }
      }
    });
    assert.ok(meshCount >= 16, `Expected complete avatar mesh hierarchy, got ${meshCount}`);
    assert.ok(visibleMeshCount >= 10, `Avatar has too few visible mesh parts: ${visibleMeshCount}`);
    assert.equal(missingVertexColorCount, 0);

    rig.setVisible(true);
    assert.equal(rig.isVisible(), true);
    rig.setAppearance({ ...rig.getAppearance() });
    assert.equal(rig.root.getObjectByName('player-head')?.visible, true);
    assert.equal(rig.root.getObjectByName('player-coat-torso')?.visible, true);
  } finally {
    rig.dispose();
  }
});

test('6. fallback avatar silhouette is displayed and attached after full-rig initialization failure', () => {
  const scene = new THREE.Scene();
  const fallback = createFallbackPlayerCharacter({ coatColorHex: 0x3b82f6 });
  dedupeLocalPlayerMeshes(scene, fallback.root);
  fallback.setVisible(true);

  assert.equal(fallback.isFallback, true);
  assert.equal(fallback.partCount, 2);
  assert.equal(fallback.root.parent, scene);
  assert.equal(fallback.isVisible(), true);

  let validGeoCount = 0;
  fallback.root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const pos = (obj as THREE.Mesh).geometry.getAttribute('position');
      if (pos && pos.count > 0) validGeoCount += 1;
    }
  });
  assert.equal(validGeoCount, 2);

  const pres = resolveLocalPlayerPresentation({
    cameraMode: 'third-person',
    initialized: true,
    visualAttached: fallback.root.parent === scene,
    visualFailed: true,
    recovering: false,
    positionValid: true,
    isFirstPersonEyeCamera: false,
    cameraDistanceM: 4.5,
    activeTransitJourney: false,
    inSanctuaryOverview: false,
  });
  assert.deepEqual(pres, { visible: true, presentationState: 'fallback', reason: 'fallback-silhouette' });
  fallback.dispose();
});

test('7. first-person visibility rules hide avatar only when camera is inside character', () => {
  const base = {
    cameraMode: 'first-person' as const,
    initialized: true,
    visualAttached: true,
    visualFailed: false,
    recovering: false,
    positionValid: true,
    activeTransitJourney: false,
    inSanctuaryOverview: false,
  };
  assert.deepEqual(
    resolveLocalPlayerPresentation({ ...base, isFirstPersonEyeCamera: true, cameraDistanceM: 0.1 }),
    { visible: false, presentationState: 'hidden-by-camera', reason: 'first-person-eye' },
  );
  assert.deepEqual(
    resolveLocalPlayerPresentation({ ...base, isFirstPersonEyeCamera: false, cameraDistanceM: 12 }),
    { visible: true, presentationState: 'ready', reason: 'visible' },
  );
  assert.deepEqual(
    resolveLocalPlayerPresentation({ ...base, isFirstPersonEyeCamera: false, cameraDistanceM: 0.5 }),
    { visible: false, presentationState: 'hidden-by-camera', reason: 'camera-too-close' },
  );
});

test('8. switching vehicle back to character restores avatar visibility', () => {
  let state = createInitialWorldTransformationState();
  // character -> vehicle (stepWorldTransformation clamps rawDtSec <= 0.1s)
  state = requestWorldFormToggle(state, true);
  let step = stepWorldTransformation(state, 0.05);
  for (let i = 0; i < 10 && !step.completed; i += 1) {
    step = stepWorldTransformation(step.state, 0.05);
  }
  assert.equal(step.completed, true);
  assert.equal(step.completedForm, 'vehicle');
  state = step.state;
  assert.equal(getWorldTransformationTargetForm(state), 'vehicle');

  // vehicle -> character
  state = requestWorldFormToggle(state, true);
  step = stepWorldTransformation(state, 0.05);
  for (let i = 0; i < 10 && !step.completed; i += 1) {
    step = stepWorldTransformation(step.state, 0.05);
  }
  assert.equal(step.completed, true);
  assert.equal(step.completedForm, 'character');
  state = step.state;
  assert.equal(state.form, 'character');
  assert.equal(state.transition, null);

  const pres = resolveLocalPlayerPresentation({
    cameraMode: 'third-person',
    initialized: true,
    visualAttached: true,
    visualFailed: false,
    recovering: false,
    positionValid: true,
    isFirstPersonEyeCamera: false,
    cameraDistanceM: 5.0,
    activeTransitJourney: false,
    inSanctuaryOverview: false,
  });
  const vehicleMix = getWorldTransformationTargetForm(state) === 'vehicle' ? 1 : 0;
  const charVisible = 1 - vehicleMix >= 0.5 && pres.visible;
  assert.equal(charVisible, true);
});

test('9. transit completion and cancellation restore avatar visibility and prevent stuck hidden state', () => {
  const base = {
    cameraMode: 'third-person' as const,
    initialized: true,
    visualAttached: true,
    visualFailed: false,
    recovering: false,
    positionValid: true,
    isFirstPersonEyeCamera: false,
    cameraDistanceM: 4.5,
    inSanctuaryOverview: false,
  };
  assert.deepEqual(
    resolveLocalPlayerPresentation({ ...base, activeTransitJourney: true }),
    { visible: false, presentationState: 'hidden-by-camera', reason: 'transit-journey' },
  );
  assert.deepEqual(
    resolveLocalPlayerPresentation({ ...base, activeTransitJourney: false }),
    { visible: true, presentationState: 'ready', reason: 'visible' },
  );

  const canvasSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
  assert.ok(canvasSrc.includes('const finishTransitJourney = (outcome: \'complete\' | \'cancel\') => {'));
  assert.ok(canvasSrc.includes('const cancelTransitJourney = () => finishTransitJourney(\'cancel\');'));
  assert.ok(canvasSrc.includes('cancelTransitJourney();'), 'onContextLost must cancel active transit so avatar is never stuck hidden');
  assert.ok(canvasSrc.includes('previousPlayerPhysicsState = playerState;'), 'Transit completion and spawn repair must sync interpolation state');
  assert.ok(canvasSrc.includes('const safeRenderState = validatePlayerPosition(renderState).valid ? renderState : playerState;'));
});

test('10. WebGL context restoration leaves continuous base and local avatar attached and visible', () => {
  const scene = new THREE.Scene();
  const rig = createLocalPlayerCharacter();
  dedupeLocalPlayerMeshes(scene, rig.root);
  // Simulate context loss clearing/detaching or setting recovering
  assert.equal(
    resolveLocalPlayerPresentation({
      cameraMode: 'third-person',
      initialized: true,
      visualAttached: rig.root.parent === scene,
      visualFailed: false,
      recovering: true,
      positionValid: true,
      isFirstPersonEyeCamera: false,
      cameraDistanceM: 4.5,
      activeTransitJourney: false,
      inSanctuaryOverview: false,
    }).visible,
    false,
  );
  // Simulate restore re-attaching & deduplicating
  scene.remove(rig.root);
  rig.refreshAfterContextRestore?.();
  dedupeLocalPlayerMeshes(scene, rig.root);
  assert.equal(rig.root.parent, scene);
  assert.equal(scene.children.filter((c) => c.name === 'local-player-character').length, 1);

  const after = resolveLocalPlayerPresentation({
    cameraMode: 'third-person',
    initialized: true,
    visualAttached: rig.root.parent === scene,
    visualFailed: false,
    recovering: false,
    positionValid: true,
    isFirstPersonEyeCamera: false,
    cameraDistanceM: 4.5,
    activeTransitJourney: false,
    inSanctuaryOverview: false,
  });
  assert.deepEqual(after, { visible: true, presentationState: 'ready', reason: 'visible' });
  rig.setVisible(after.visible);
  assert.equal(rig.isVisible(), true);
  rig.dispose();

  const canvasSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
  assert.ok(canvasSrc.includes('if (masterplan.terrainGroundMesh.parent !== masterplan.root)'));
  assert.ok(canvasSrc.includes('masterplan.terrainGroundMesh.visible = true;'));
  assert.ok(canvasSrc.includes('if (hoverVehicle.root.parent !== scene)'));
  assert.ok(canvasSrc.includes('syncLocalCharacter(0, playerState);'));
});

test('11. remote avatars render independently of local-player visibility', () => {
  withMockCanvas(() => {
    const scene = new THREE.Scene();
    const localRig = createLocalPlayerCharacter();
    localRig.setVisible(false); // e.g., local player hidden in 1P / transit / vehicle transition
    scene.add(localRig.root);

    const remoteLayer = createRemoteAvatarsLayer({
      getSelfUserId: () => 'local-user',
      attachWindowListener: false,
    });
    scene.add(remoteLayer.root);

    const nowMs = Date.now();
    remoteLayer.syncParticipants(
      [
        {
          userId: 'remote-peer-1',
          username: 'aria',
          displayName: 'Aria',
          avatarColorHex: 0x7c3aed,
          form: 'character',
          availability: 'available',
          visibility: 'everyone',
          inWorld: true,
          districtId: 'central-nexus',
          roomId: 'exterior:central-nexus',
          roomScope: 'public:central-nexus',
          x: 6,
          y: 0,
          z: -60,
          yaw: 0,
          updatedAt: nowMs,
        },
      ],
      nowMs,
    );
    remoteLayer.update(0.016, { x: 0, y: 1.6, z: -64 }, { nowMs });

    const snap = remoteLayer.getDebugSnapshot();
    assert.equal(localRig.isVisible(), false);
    assert.equal(snap.totalTracked, 1);
    assert.equal(snap.visibleCount, 1);
    assert.equal(snap.fullDetailCount, 1);

    const remoteRoot = remoteLayer.root.children.find((c) => c.name === 'remote-avatar:remote-peer-1');
    assert.ok(remoteRoot, 'Expected full remote avatar mesh to be created');
    assert.equal(remoteRoot.visible, true, 'Remote avatar must remain visible when local player is hidden');

    remoteLayer.dispose();
    localRig.dispose();
  });
});
