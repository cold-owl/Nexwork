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
