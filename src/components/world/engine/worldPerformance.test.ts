import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  QUALITY_ORDER,
  QUALITY_PROFILES,
  classifyGpuClass,
  selectInitialQualityProfile,
} from '../../../lib/nocturneMasterplan.ts';
import {
  REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS,
  createRemoteAvatarRegistry,
  stepRemoteAvatars,
  syncRemoteParticipants,
} from '../../../lib/remoteAvatars.ts';
import {
  computeGovernorResolutionScale,
  estimateGeometryBytes,
  estimateTextureBytes,
} from './renderProfile.ts';
import {
  FIXED_PHYSICS_DT_SEC,
  createGpuFencePacer,
  FixedStepAccumulator,
  FrameIntervalRingBuffer,
  shouldSuppressWorldLoop,
} from './worldRendering.ts';
import { InteriorInstanceBatcher } from '../nocturneArchitectureKit.ts';
import {
  createLocalPlayerCharacter,
  getSharedAvatarPoolStats,
} from '../localPlayerCharacterMesh.ts';
import { resolveAvatarCoatColor } from '../../../lib/localPlayerCharacter.ts';

describe('quality profiles & GPU classification', () => {
  it('classifies Intel(R) Iris(R) Xe Graphics as integrated-modern (handles (R) suffix)', () => {
    assert.equal(
      classifyGpuClass('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0)', false),
      'integrated-modern',
    );
    assert.equal(
      classifyGpuClass('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)', false),
      'integrated-low',
    );
    assert.equal(
      classifyGpuClass('ANGLE (AMD, AMD Radeon 780M Graphics Direct3D11 vs_5_0 ps_5_0)', false),
      'integrated-modern',
    );
    assert.equal(
      classifyGpuClass('ANGLE (Apple, Apple M2, OpenGL 4.1)', false),
      'integrated-modern',
    );
    assert.equal(
      classifyGpuClass('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)', false),
      'discrete',
    );
    assert.equal(
      classifyGpuClass('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)))', true),
      'software',
    );
  });

  it('selects appropriate profiles across low-end iGPU, ordinary 16GB iGPU, dedicated GPU, and saveData', () => {
    assert.equal(
      selectInitialQualityProfile({
        rendererName: 'ANGLE (Intel, Intel(R) HD Graphics 520)',
        isSoftwareGl: false,
        deviceMemoryGb: 4,
        hardwareConcurrency: 4,
        maxTextureSize: 8192,
      }),
      'mobile',
    );
    assert.equal(
      selectInitialQualityProfile({
        rendererName: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)',
        isSoftwareGl: false,
        deviceMemoryGb: 16,
        hardwareConcurrency: 8,
        maxTextureSize: 16384,
      }),
      'high',
    );
    assert.equal(
      selectInitialQualityProfile({
        rendererName: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070)',
        isSoftwareGl: false,
        deviceMemoryGb: 16,
        hardwareConcurrency: 12,
        maxTextureSize: 16384,
        webgl2Supported: true,
      }),
      'ultra',
    );
    assert.equal(
      selectInitialQualityProfile({
        rendererName: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070)',
        isSoftwareGl: false,
        deviceMemoryGb: 16,
        hardwareConcurrency: 12,
        maxTextureSize: 16384,
        saveData: true,
      }),
      'mobile',
    );
  });

  it('maintains monotonically ordered quality budgets', () => {
    for (let i = 1; i < QUALITY_ORDER.length; i++) {
      const prev = QUALITY_PROFILES[QUALITY_ORDER[i - 1]];
      const curr = QUALITY_PROFILES[QUALITY_ORDER[i]];
      assert.ok(curr.cacheBudgetMb >= prev.cacheBudgetMb);
      assert.ok(curr.interiorCacheBudgetMb >= prev.interiorCacheBudgetMb);
      assert.ok(curr.maxResidentInteriors >= prev.maxResidentInteriors);
      assert.ok(curr.pixelRatioCap >= prev.pixelRatioCap);
    }
  });
});

describe('adaptive resolution & GPU byte estimation', () => {
  it('steps resolution scale down gently under sustained load and recovers when fast', () => {
    const down = computeGovernorResolutionScale({
      currentScale: 1.0,
      avgFrameMs: 34,
      consecutiveSlowFrames: 20,
      consecutiveFastFrames: 0,
    });
    assert.equal(down.nextScale, 0.9);
    assert.equal(down.resetCounters, true);

    const floor = computeGovernorResolutionScale({
      currentScale: 0.7,
      avgFrameMs: 40,
      consecutiveSlowFrames: 30,
      consecutiveFastFrames: 0,
    });
    assert.equal(floor.nextScale, 0.7);
    assert.equal(floor.resetCounters, false);

    const up = computeGovernorResolutionScale({
      currentScale: 0.85,
      avgFrameMs: 10.5,
      consecutiveSlowFrames: 0,
      consecutiveFastFrames: 50,
    });
    assert.equal(up.nextScale, 0.9);
    assert.equal(up.resetCounters, true);
  });

  it('computes accurate mipmapped texture bytes and geometry buffer bytes', () => {
    const unmipped = estimateTextureBytes({ image: { width: 512, height: 128 }, generateMipmaps: false });
    const mipped = estimateTextureBytes({ image: { width: 512, height: 128 }, generateMipmaps: true });
    assert.equal(unmipped, 512 * 128 * 4);
    assert.equal(mipped, Math.ceil((512 * 128 * 4 * 4) / 3));

    const box = new THREE.BoxGeometry(1, 1, 1);
    const bytes = estimateGeometryBytes(box);
    assert.ok(bytes > 0);
    box.dispose();
  });
});

describe('shared avatar resource pool & disposal', () => {
  it('shares 14 geometries, 7 constant materials, and 2 textures across multiple avatars and disposes cleanly at refCount 0', () => {
    const initial = getSharedAvatarPoolStats();
    assert.equal(initial.active, false);
    assert.equal(initial.refCount, 0);

    const rigs = Array.from({ length: 12 }, (_, i) =>
      createLocalPlayerCharacter({ coatColorHex: i % 2 === 0 ? 0x60a5fa : 0xf59e0b }),
    );
    const activeStats = getSharedAvatarPoolStats();
    assert.equal(activeStats.active, true);
    assert.equal(activeStats.refCount, 12);
    assert.equal(activeStats.geometryCount, 14);
    assert.equal(activeStats.sharedMaterialCount, 7);
    assert.equal(activeStats.textureCount, 2);

    // Per-instance coat colors remain isolated despite shared geometry/materials
    assert.equal(rigs[0].getCoatColor(), resolveAvatarCoatColor(0x60a5fa));
    assert.equal(rigs[1].getCoatColor(), resolveAvatarCoatColor(0xf59e0b));
    rigs[0].setCoatColor(0x10b981);
    assert.equal(rigs[0].getCoatColor(), resolveAvatarCoatColor(0x10b981));
    assert.equal(rigs[1].getCoatColor(), resolveAvatarCoatColor(0xf59e0b));

    // Disposing 11 rigs keeps shared pool alive for the last remaining avatar
    for (let i = 0; i < 11; i++) {
      rigs[i].dispose();
    }
    const oneLeft = getSharedAvatarPoolStats();
    assert.equal(oneLeft.active, true);
    assert.equal(oneLeft.refCount, 1);

    // Disposing the final rig cleans up the entire pool; recreating reinitializes it cleanly
    rigs[11].dispose();
    const afterAll = getSharedAvatarPoolStats();
    assert.equal(afterAll.active, false);
    assert.equal(afterAll.refCount, 0);

    // Idempotent double-dispose must not decrement below 0
    rigs[11].dispose();
    assert.equal(getSharedAvatarPoolStats().refCount, 0);

    const recreated = createLocalPlayerCharacter();
    assert.equal(getSharedAvatarPoolStats().active, true);
    assert.equal(getSharedAvatarPoolStats().refCount, 1);
    recreated.dispose();
    assert.equal(getSharedAvatarPoolStats().active, false);
  });
});

describe('InteriorInstanceBatcher multi-room instancing & offsets', () => {
  it('applies floor Y offsets, batches across rooms, and reports exact instanceMatrix bytes', () => {
    const batcher = new InteriorInstanceBatcher();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const group = new THREE.Group();
    const disposables: Array<{ dispose: () => void }> = [];

    batcher.setOffsetY(0);
    batcher.addBox(box, mat, 1, 1, 1, 0, 2, 0);
    batcher.setOffsetY(5.2);
    batcher.addBox(box, mat, 1, 1, 1, 0, 2, 0);
    batcher.addBox(box, mat, 1, 1, 1, 0, 1, 0, { parentX: 3, parentY: 1, parentZ: 0 });
    batcher.setOffsetY(0);

    const stats = batcher.flushWithStats(group, disposables);
    assert.equal(stats.instanceMeshCount, 1);
    assert.equal(stats.instanceMatrixBytes, 3 * 16 * 4);
    assert.equal(disposables.length, 1);

    const im = group.children[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    im.getMatrixAt(0, m);
    pos.setFromMatrixPosition(m);
    assert.ok(Math.abs(pos.y - 2) < 1e-4);

    im.getMatrixAt(1, m);
    pos.setFromMatrixPosition(m);
    assert.ok(Math.abs(pos.y - 7.2) < 1e-4);

    im.getMatrixAt(2, m);
    pos.setFromMatrixPosition(m);
    assert.ok(Math.abs(pos.y - 7.2) < 1e-4);

    for (const d of disposables) d.dispose();
    box.dispose();
    mat.dispose();
  });
});

describe('remote avatar idle render throttling', () => {
  it('throttles stationary full-detail peers to REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS while moving peers render immediately', () => {
    const registry = createRemoteAvatarRegistry();
    const now0 = 10_000;
    syncRemoteParticipants(
      registry,
      [
        {
          userId: 'peer-1',
          username: 'peer1',
          displayName: 'Peer 1',
          avatarColorHex: 0x3b82f6,
          availability: 'available',
          visibility: 'everyone',
          statusMessage: '',
          x: 2,
          y: 0,
          z: 0,
          yaw: 0,
          districtId: 'central-nexus',
          roomId: 'cn-arrival-atrium',
          roomScope: 'public:central-nexus',
          updatedAt: now0,
        },
      ],
      { selfUserId: 'self', nowMs: now0 },
    );

    // First idle tick redraws
    const r1 = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 0.016, { nowMs: now0 });
    assert.equal(r1.fullDetailCount, 1);
    assert.equal(r1.needsRender, true);

    // Immediate next idle frame (16ms later) should NOT force a redraw
    const r2 = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 0.016, { nowMs: now0 + 16 });
    assert.equal(r2.needsRender, false);

    // After interval elapses, idle breathing tick redraws
    const r3 = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 0.016, {
      nowMs: now0 + REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS + 1,
    });
    assert.equal(r3.needsRender, true);

    // Movement triggers immediate redraw even right after an idle frame
    syncRemoteParticipants(
      registry,
      [
        {
          userId: 'peer-1',
          username: 'peer1',
          displayName: 'Peer 1',
          avatarColorHex: 0x3b82f6,
          availability: 'available',
          visibility: 'everyone',
          statusMessage: '',
          x: 5,
          y: 0,
          z: 0,
          yaw: 0,
          districtId: 'central-nexus',
          roomId: 'cn-arrival-atrium',
          roomScope: 'public:central-nexus',
          updatedAt: now0 + REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS + 10,
        },
      ],
      { selfUserId: 'self', nowMs: now0 + REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS + 10 },
    );
    const r4 = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 0.016, {
      nowMs: now0 + REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS + 16,
    });
    assert.equal(r4.needsRender, true);
  });
});

describe('GPU fence frame pacing', () => {
  it('releases an old pending fence when its continuation is replaced', () => {
    const root = globalThis as unknown as Record<string, unknown>;
    const previousWindow = root.window;
    const previousRaf = root.requestAnimationFrame;
    const previousCancelRaf = root.cancelAnimationFrame;
    const previousWebGl2 = root.WebGL2RenderingContext;

    let nextTimerId = 1;
    let nextRafId = 1;
    const timers = new Map<number, () => void>();
    const rafs = new Map<number, FrameRequestCallback>();
    class MockWebGL2Context {
      readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
      readonly SYNC_STATUS = 0x9114;
      readonly SIGNALED = 0x9119;
      readonly TIMEOUT_EXPIRED = 0x911b;
      readonly deleted: WebGLSync[] = [];
      fenceSync(): WebGLSync { return {} as WebGLSync; }
      flush(): void {}
      getSyncParameter(): number { return this.TIMEOUT_EXPIRED; }
      deleteSync(sync: WebGLSync): void { this.deleted.push(sync); }
    }

    const mockWindow = {
      setTimeout(callback: () => void) {
        const id = nextTimerId++;
        timers.set(id, callback);
        return id;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    };

    try {
      Object.defineProperty(root, 'window', { configurable: true, writable: true, value: mockWindow });
      Object.defineProperty(root, 'WebGL2RenderingContext', {
        configurable: true,
        writable: true,
        value: MockWebGL2Context,
      });
      Object.defineProperty(root, 'requestAnimationFrame', {
        configurable: true,
        writable: true,
        value: (callback: FrameRequestCallback) => {
          const id = nextRafId++;
          rafs.set(id, callback);
          return id;
        },
      });
      Object.defineProperty(root, 'cancelAnimationFrame', {
        configurable: true,
        writable: true,
        value: (id: number) => rafs.delete(id),
      });

      const gl = new MockWebGL2Context();
      const pacer = createGpuFencePacer({
        gl: gl as unknown as WebGL2RenderingContext,
        isSoftwareGl: true,
        isDisposed: () => false,
        isContextLost: () => false,
        isDocumentHidden: () => false,
      });

      pacer.afterDraw(() => {});
      assert.equal(pacer.getDiagnostics().pendingFences, 1);
      assert.equal(timers.size, 1);

      // A replacement cancels the old poll, so the old fence must be explicitly
      // released before a new continuation is installed.
      pacer.afterDraw(() => {});
      assert.equal(gl.deleted.length, 1);
      assert.equal(pacer.getDiagnostics().pendingFences, 1);
      assert.equal(timers.size, 1);

      pacer.clearScheduled();
      pacer.flushAllFences();
      assert.equal(pacer.getDiagnostics().pendingFences, 0);
      assert.equal(gl.deleted.length, 2);
      assert.equal(rafs.size, 0);
    } finally {
      for (const [key, value] of [
        ['window', previousWindow],
        ['requestAnimationFrame', previousRaf],
        ['cancelAnimationFrame', previousCancelRaf],
        ['WebGL2RenderingContext', previousWebGl2],
      ] as const) {
        if (value === undefined) delete root[key];
        else Object.defineProperty(root, key, { configurable: true, writable: true, value });
      }
    }
  });
});

describe('event-driven world loop suppression', () => {
  const base = {
    documentHidden: false,
    panelOpen: true,
    hudHidden: false,
    portalBlockingInput: false,
    isSanctuary: false,
    isHome: false,
    workspaceMode: 'destination' as const,
    viewportWidth: 1280,
    mobileMaxWidth: 767,
  };

  it('suspends when tab is hidden regardless of mode', () => {
    assert.equal(shouldSuppressWorldLoop({ ...base, documentHidden: true, panelOpen: false }), true);
    assert.equal(shouldSuppressWorldLoop({ ...base, documentHidden: true, isHome: true }), true);
  });

  it('suspends in focused workspace or mobile width when panel is open', () => {
    assert.equal(shouldSuppressWorldLoop({ ...base, workspaceMode: 'focused' }), true);
    assert.equal(shouldSuppressWorldLoop({ ...base, viewportWidth: 390 }), true);
  });

  it('stays active when exploring World, HUD is hidden, portal is active, home, or sanctuary', () => {
    assert.equal(shouldSuppressWorldLoop({ ...base, panelOpen: false, workspaceMode: 'focused' }), false);
    assert.equal(shouldSuppressWorldLoop({ ...base, hudHidden: true, workspaceMode: 'focused' }), false);
    assert.equal(shouldSuppressWorldLoop({ ...base, portalBlockingInput: true, workspaceMode: 'focused' }), false);
    assert.equal(shouldSuppressWorldLoop({ ...base, isHome: true, workspaceMode: 'focused' }), false);
    assert.equal(shouldSuppressWorldLoop({ ...base, isSanctuary: true, workspaceMode: 'focused' }), false);
    assert.equal(shouldSuppressWorldLoop(base), false);
  });
});

describe('FixedStepAccumulator', () => {
  it('produces consistent total substeps across 30/60/120/144 Hz for 1 second', () => {
    for (const hz of [30, 60, 120, 144]) {
      const acc = new FixedStepAccumulator({ fixedDt: FIXED_PHYSICS_DT_SEC });
      let steps = 0;
      for (let i = 0; i < hz; i++) {
        steps += acc.advance(1 / hz).steps;
      }
      assert.ok(steps >= 59 && steps <= 60, `Expected ~60 substeps at ${hz}Hz, got ${steps}`);
    }
  });

  it('clamps large hitches to bounded substeps (no spiral of death)', () => {
    const acc = new FixedStepAccumulator({ fixedDt: 1 / 60, maxAccumulatorSec: 0.1, maxSubsteps: 4 });
    const res = acc.advance(2.5);
    assert.equal(res.steps, 4);
    assert.ok(res.droppedSec > 2.0);
    assert.ok(res.alpha >= 0 && res.alpha <= 1);
  });

  it('resets remainder cleanly on suppression or resume', () => {
    const acc = new FixedStepAccumulator({ fixedDt: 1 / 60 });
    acc.advance(0.01);
    assert.ok(acc.remainderSec > 0);
    acc.reset();
    assert.equal(acc.remainderSec, 0);
  });
});

describe('FrameIntervalRingBuffer', () => {
  it('computes accurate avg, p50, p95, and max across ring wraparound', () => {
    const buf = new FrameIntervalRingBuffer(10);
    assert.deepEqual(buf.getPercentiles(), { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 });
    // Push 20 values so buffer wraps and retains 11..20
    for (let i = 1; i <= 20; i++) buf.record(i);
    const stats = buf.getPercentiles();
    assert.equal(stats.count, 10);
    assert.equal(stats.avgMs, 15.5);
    assert.equal(stats.p50Ms, 15);
    assert.equal(stats.p95Ms, 20);
    assert.equal(stats.maxMs, 20);
    buf.reset();
    assert.equal(buf.getPercentiles().count, 0);
  });
});
