import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  WORLD_TEXTURE_SETS,
  checkAssetAgainstTierBudget,
  resolveTextureAssetIdForTier,
} from './worldAssetManifest.ts';
import {
  applyTextureSetToMaterial,
  computeEffectiveTextureSignature,
} from '../components/world/engine/worldAssetPipeline.ts';
import { computeGovernorResolutionScale } from '../components/world/engine/renderProfile.ts';
import { selectNextQualityProfile } from './nocturneMasterplan.ts';
import {
  FixedStepAccumulator,
  createCoalescedResizeController,
  createGpuFencePacer,
} from '../components/world/engine/worldRendering.ts';
import {
  registerDynamicCollider,
  unregisterDynamicCollider,
  type PhysicsWorld,
} from './nocturnePhysics.ts';
import { NocturneWorldStreamer } from './worldStreaming.ts';

function readWorldSource(): string {
  return fs.readFileSync(
    path.resolve('src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
}

// =========================================================================
// Quality & Texture Pipeline (1–7)
// =========================================================================

test('1-2. Adaptive resolution and lighting updates are decoupled from texture sync in SpatialWorldCanvas', () => {
  const src = readWorldSource();
  // Adaptive resolution step calls applyAdaptiveResolution directly, NOT applyQualityProfileLive
  const resStepMatch = src.match(/if \(resStep\.nextScale !== adaptiveResolutionScale\) \{[\s\S]{0,400}\}/);
  assert.ok(resStepMatch, 'Expected adaptive resolution branch');
  assert.ok(resStepMatch[0].includes('applyAdaptiveResolution(currentQualityProfile)'));
  assert.ok(!resStepMatch[0].includes('applyQualityProfileLive('));

  // Non-tier settings updates invoke applyAdaptiveResolution / applyLightingPreset independently
  const settingsMatch = src.match(/if \(s\.resolutionScale !== prevResolutionScale\) \{[\s\S]{0,360}\}/);
  assert.ok(settingsMatch, 'Expected independent resolution/lighting branches');
  assert.ok(settingsMatch[0].includes('applyAdaptiveResolution(currentQualityProfile)'));
  assert.ok(settingsMatch[0].includes('applyLightingPreset(s.timeOfDay)'));
  assert.ok(!settingsMatch[0].includes('syncForProfile'));
});

test('3. high and ultra share identical effective texture signatures so tier switches skip redundant syncs', () => {
  const highSig = computeEffectiveTextureSignature('high');
  const ultraSig = computeEffectiveTextureSignature('ultra');
  assert.equal(highSig, ultraSig);
  assert.ok(highSig.startsWith('ext:'));
});

test('4. performance tier keeps compact 128px external textures instead of stripping to procedural', () => {
  assert.equal(ASSET_TIER_BUDGETS.performance.allowExternalTextures, true);
  assert.ok(ASSET_TIER_BUDGETS.performance.maxResidentTextures >= 6);

  const concreteSet = WORLD_TEXTURE_SETS.find((s) => s.id === 'set:structural-concrete')!;
  const perfTexId = resolveTextureAssetIdForTier(concreteSet, 'albedo', 'performance');
  assert.equal(perfTexId, 'tex:concrete-architectural-low');
  const perfSpec = WORLD_LOCAL_ASSETS_BY_ID.get(perfTexId!)!;
  assert.equal(checkAssetAgainstTierBudget(perfSpec, 'performance').allowed, true);

  // 256px balanced-only travertine remains disallowed on performance
  const hiTrav = WORLD_LOCAL_ASSETS_BY_ID.get('tex:stone-travertine')!;
  assert.equal(checkAssetAgainstTierBudget(hiTrav, 'performance').allowed, false);
});

test('5-6. bindTextureSets deduplicates concurrent syncs, skips unchanged signatures, and preserves textures on failure', () => {
  const pipelineSrc = fs.readFileSync(
    path.resolve('src/components/world/engine/worldAssetPipeline.ts'),
    'utf8',
  );
  assert.ok(pipelineSrc.includes('if (activeSignature !== null && activeSignature === nextSignature)'));
  assert.ok(pipelineSrc.includes('if (inFlightPromise && inFlightSignature === nextSignature)'));
  assert.ok(pipelineSrc.includes('if (attemptedCount > 0 && succeededCount === 0)'));
  // Ensure clearApplied() is NOT called unconditionally before loading replacement textures
  const afterSettledIdx = pipelineSrc.indexOf('await Promise.allSettled(tasks);');
  const beforeSettledSlice = pipelineSrc.slice(
    pipelineSrc.indexOf('const nextRetainedList'),
    afterSettledIdx,
  );
  assert.ok(!beforeSettledSlice.includes('clearApplied()'));
});

test('7. applyTextureSetToMaterial avoids redundant material.needsUpdate when slots are unchanged and restores cleanly', () => {
  const makeTex = () => new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  const orig = makeTex();
  const albedo = makeTex();
  const normal = makeTex();
  const mat = new THREE.MeshStandardMaterial({ map: orig });
  const set = WORLD_TEXTURE_SETS.find((s) => s.id === 'set:titanium')!;

  const h1 = applyTextureSetToMaterial(mat, 'titanium', set, { albedo, normal });
  assert.equal(h1.changed, true);
  assert.equal(mat.map!.source, albedo.source);
  const boundAlbedo = mat.map;
  const boundNormal = mat.normalMap;

  // Re-applying identical maps with preserved backup reuses clones and reports changed=false
  const h2 = applyTextureSetToMaterial(mat, 'titanium', set, { albedo, normal }, {
    existingBackup: h1.backup,
  });
  assert.equal(h2.changed, false);
  assert.equal(mat.map, boundAlbedo);
  assert.equal(mat.normalMap, boundNormal);

  h2.restore();
  assert.equal(mat.map, orig);
  assert.equal(mat.normalMap, null);

  orig.dispose();
  albedo.dispose();
  normal.dispose();
  mat.dispose();
});

// =========================================================================
// District Assets & Colliders (8–12)
// =========================================================================

test('8-10,12. updateActiveDistrictAsset preserves active mesh while loading, drops stale epochs, and detaches only on empty mount', () => {
  const src = readWorldSource();
  const fnStart = src.indexOf('const updateActiveDistrictAsset =');
  const fnEnd = src.indexOf('// PMREM environment reflections', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const fnBody = src.slice(fnStart, fnEnd);

  // Replacement load starts BEFORE detaching old activeDistrictAssetRoot
  const loadIdx = fnBody.indexOf('assetPipeline.loadAsset(mount.assetId');
  const detachPrevIdx = fnBody.indexOf('localAssetAnchorGroup.remove(prevRoot)');
  assert.ok(loadIdx > 0 && detachPrevIdx > loadIdx);

  // Stale epoch rejection and failure preservation
  assert.ok(fnBody.includes('requestEpoch !== districtAssetRequestEpoch'));
  assert.ok(fnBody.includes('districtAssetStaleDropCount += 1'));
  assert.ok(fnBody.includes('districtAssetLoadFailureCount += 1'));
  assert.ok(fnBody.includes("detachActiveDistrictAsset('no-mount')"));
});

test('11. registerDynamicCollider replaces same ID cleanly without duplicate colliders', () => {
  const world: PhysicsWorld = {
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
    groundY: 0,
    revision: 0,
  };
  registerDynamicCollider(world, {
    id: 'dynamic:district-asset:archive',
    kind: 'aabb',
    collider: {
      id: 'dynamic:district-asset:archive',
      category: 'furniture',
      role: 'solid',
      minX: 0,
      maxX: 2,
      minY: 0,
      maxY: 2,
      minZ: 0,
      maxZ: 2,
    },
  });
  registerDynamicCollider(world, {
    id: 'dynamic:district-asset:archive',
    kind: 'aabb',
    collider: {
      id: 'dynamic:district-asset:archive',
      category: 'furniture',
      role: 'solid',
      minX: 1,
      maxX: 3,
      minY: 0,
      maxY: 2,
      minZ: 1,
      maxZ: 3,
    },
  });
  assert.equal(world.colliders.length, 1);
  assert.equal(world.colliders[0].minX, 1);
  assert.equal(unregisterDynamicCollider(world, 'dynamic:district-asset:archive'), true);
  assert.equal(world.colliders.length, 0);
});

// =========================================================================
// Render Loop & Scheduler (13–17)
// =========================================================================

test('13-16. createGpuFencePacer prevents duplicate RAFs, overwrites, hidden-tab schedules, and stale callbacks', () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origWindow = (globalThis as { window?: unknown }).window;

  let nextRafId = 1;
  let nextTimerId = 1;
  const rafs = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, () => void>();
  let hidden = false;
  let disposed = false;
  let lost = false;

  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafs.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafs.delete(id);
  };
  (globalThis as { window?: unknown }).window = {
    setTimeout: (fn: () => void) => {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
  };

  try {
    const pacer = createGpuFencePacer({
      gl: {} as WebGLRenderingContext,
      isSoftwareGl: false,
      isDisposed: () => disposed,
      isContextLost: () => lost,
      isDocumentHidden: () => hidden,
    });

    let calls = 0;
    const tick = () => {
      calls += 1;
    };

    // 13: Duplicate scheduleImmediate rejected
    pacer.scheduleImmediate(tick);
    pacer.scheduleImmediate(tick);
    assert.equal(rafs.size, 1);
    assert.equal(pacer.getDiagnostics().duplicateAttempts, 1);

    // 14: afterDraw cancels prior pending continuation before scheduling new one
    pacer.afterDraw(tick, 16);
    assert.equal(rafs.size, 0);
    assert.equal(timers.size, 1);
    assert.equal(pacer.getDiagnostics().cancelledCount, 1);

    // 15: Hidden tab blocks delayed callback execution
    hidden = true;
    for (const [id, fn] of [...timers.entries()]) {
      timers.delete(id);
      fn();
    }
    assert.equal(rafs.size, 0);
    assert.equal(calls, 0);

    // Resume and verify fresh scheduling succeeds cleanly
    hidden = false;
    pacer.scheduleImmediate(tick);
    assert.equal(rafs.size, 1);
    for (const [id, cb] of [...rafs.entries()]) {
      rafs.delete(id);
      cb(16);
    }
    assert.equal(calls, 1);

    // 16: Clear invalidates stale pending callbacks
    pacer.afterDraw(tick, 0);
    const staleEntry = [...rafs.entries()][0];
    pacer.clearScheduled();
    staleEntry?.[1](32);
    assert.equal(calls, 1);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

test('17. FixedStepAccumulator reset prevents hidden-tab physics catch-up spikes', () => {
  const acc = new FixedStepAccumulator();
  const spike = acc.advance(5.0);
  assert.ok(spike.steps <= acc.maxSubsteps);
  acc.reset();
  assert.equal(acc.remainderSec, 0);
  const resume = acc.advance(1 / 60);
  assert.equal(resume.steps, 1);
});

// =========================================================================
// Resize Coalescing (18–20)
// =========================================================================

test('18-20. createCoalescedResizeController coalesces rapid resizes, skips same/zero sizes, and cancels on dispose', () => {
  let nextId = 1;
  const queue = new Map<number, () => void>();
  const applied: Array<[number, number]> = [];

  const ctrl = createCoalescedResizeController({
    initialWidth: 1280,
    initialHeight: 720,
    onApply: (w, h) => applied.push([w, h]),
    scheduleRaf: (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelRaf: (id) => {
      queue.delete(id);
    },
  });

  // 18: Rapid bursts coalesce to a single apply with final size
  ctrl.request(1000, 600);
  ctrl.request(1100, 650);
  ctrl.request(1440, 900);
  assert.equal(queue.size, 1);
  assert.equal(ctrl.getDiagnostics().coalescedCount, 2);
  for (const [id, fn] of [...queue.entries()]) {
    queue.delete(id);
    fn();
  }
  assert.deepEqual(applied, [[1440, 900]]);

  // 19: Same dimensions and zero dimensions skipped
  ctrl.request(1440, 900);
  for (const [id, fn] of [...queue.entries()]) {
    queue.delete(id);
    fn();
  }
  ctrl.request(0, 500);
  assert.deepEqual(applied, [[1440, 900]]);
  assert.equal(ctrl.getDiagnostics().skippedSameSizeCount, 1);
  assert.equal(ctrl.getDiagnostics().skippedZeroSizeCount, 1);

  // 20: Dispose cancels pending RAF
  ctrl.request(800, 600);
  assert.equal(queue.size, 1);
  ctrl.dispose();
  assert.equal(queue.size, 0);
  assert.deepEqual(applied, [[1440, 900]]);
});

// =========================================================================
// Adaptive Governor & WebGL Context (21–23)
// =========================================================================

test('21-22. governor resolution and quality tier switches respect cooldowns and freeze during transitions', () => {
  const resCooldown = computeGovernorResolutionScale({
    currentScale: 1.0,
    avgFrameMs: 36,
    consecutiveSlowFrames: 25,
    consecutiveFastFrames: 0,
    cooldownFramesRemaining: 10,
  });
  assert.equal(resCooldown.nextScale, 1.0);

  const resTransitionFreeze = computeGovernorResolutionScale({
    currentScale: 1.0,
    avgFrameMs: 34,
    consecutiveSlowFrames: 20,
    consecutiveFastFrames: 0,
    transitionActive: true,
  });
  assert.equal(resTransitionFreeze.nextScale, 1.0);

  const resStep = computeGovernorResolutionScale({
    currentScale: 1.0,
    avgFrameMs: 34,
    consecutiveSlowFrames: 20,
    consecutiveFastFrames: 0,
  });
  assert.equal(resStep.nextScale, 0.9);
  assert.ok((resStep.cooldownFrames ?? 0) > 0);

  const tierFreeze = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 35,
    consecutiveSlowFrames: 40,
    consecutiveFastFrames: 0,
    transitionActive: true,
  });
  assert.equal(tierFreeze.next, 'high');

  const tierDrop = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 35,
    consecutiveSlowFrames: 40,
    consecutiveFastFrames: 0,
  });
  assert.equal(tierDrop.next, 'balanced');
  assert.ok((tierDrop.cooldownFrames ?? 0) >= 90);
});

test('23. SpatialWorldCanvas records WebGL context loss/restore diagnostics with bounded retries and single renderer instance', () => {
  const src = readWorldSource();
  assert.equal((src.match(/new THREE\.WebGLRenderer\(/g) ?? []).length, 1);
  assert.ok(src.includes('contextLossCount += 1'));
  assert.ok(src.includes('lastRestoreDurationMs'));
  assert.ok(src.includes('restoreFailureCount >= 3'));
  assert.ok(src.includes('blinkDiagnostics:'));
});

// =========================================================================
// Streaming & LOD Hysteresis (24–25)
// =========================================================================

test('24-25. streaming hysteresis prevents cell/LOD flicker and masterplan latches high-overview threshold', () => {
  const streamer = new NocturneWorldStreamer();
  const s1 = streamer.update({
    cameraX: 0,
    cameraZ: 0,
    profileId: 'balanced',
    tick: 1,
  });
  const s2 = streamer.update({
    cameraX: 6,
    cameraZ: -4,
    profileId: 'balanced',
    tick: 2,
  });
  assert.equal(
    s1.districtLods['central-nexus'].lod,
    s2.districtLods['central-nexus'].lod,
  );

  const builderSrc = fs.readFileSync(
    path.resolve('src/components/world/nocturneMasterplanBuilder.ts'),
    'utf8',
  );
  assert.ok(builderSrc.includes('lastHighOverview ? params.cameraY > 245 : params.cameraY > 275'));
});
