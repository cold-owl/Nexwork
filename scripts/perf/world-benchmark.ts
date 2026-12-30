/**
 * Repeatable Draftwork World CPU, memory, streaming, physics, and remote-avatar benchmark.
 *
 * Run with: npx tsx scripts/perf/world-benchmark.ts
 * No machine-specific timing thresholds are enforced; use output as a repeatable baseline.
 */
import { performance } from 'node:perf_hooks';
import {
  QUALITY_ORDER,
  QUALITY_PROFILES,
  selectNextQualityProfile,
  type QualityProfileId,
} from '../../src/lib/nocturneMasterplan';
import { buildMasterPhysicsWorld } from '../../src/lib/nocturneBuildingSpecs';
import {
  createInitialPlayerState,
  stepPlayerPhysics,
} from '../../src/lib/nocturnePhysics';
import {
  createRemoteAvatarRegistry,
  stepRemoteAvatars,
  syncRemoteParticipants,
} from '../../src/lib/remoteAvatars';
import { NocturneWorldStreamer } from '../../src/lib/worldStreaming';
import { computeGovernorResolutionScale } from '../../src/components/world/engine/renderProfile';
import {
  FixedStepAccumulator,
  FrameIntervalRingBuffer,
} from '../../src/components/world/engine/worldRendering';

function measureFixedStepPhysics() {
  const { physicsWorld: world } = buildMasterPhysicsWorld();
  const accumulator = new FixedStepAccumulator();
  const cpuBuf = new FrameIntervalRingBuffer(600);
  let state = createInitialPlayerState(0, 0, 0, 0);

  const refreshRatesHz = [30, 60, 120, 144];
  const results: Array<{ hz: number; frames: number; substeps: number; p50Ms: number; p95Ms: number; avgMs: number }> = [];

  for (const hz of refreshRatesHz) {
    cpuBuf.reset();
    accumulator.reset();
    state = createInitialPlayerState(0, 0, 0, 0);
    const frameDt = 1 / hz;
    const frames = Math.min(360, hz * 3);
    let totalSubsteps = 0;

    for (let i = 0; i < frames; i++) {
      const start = performance.now();
      const stepped = accumulator.advance(frameDt);
      totalSubsteps += stepped.steps;
      for (let s = 0; s < stepped.steps; s++) {
        state = stepPlayerPhysics(
          state,
          {
            moveX: Math.sin(i * 0.05),
            moveZ: Math.cos(i * 0.05),
            run: i % 60 < 30,
            useAcceleration: true,
          },
          world,
          stepped.fixedDt,
        );
      }
      cpuBuf.record(performance.now() - start);
    }

    const stats = cpuBuf.getPercentiles();
    results.push({
      hz,
      frames,
      substeps: totalSubsteps,
      p50Ms: stats.p50Ms,
      p95Ms: stats.p95Ms,
      avgMs: stats.avgMs,
    });
  }

  return results;
}

function measureStreamingAndCache() {
  const streamer = new NocturneWorldStreamer();
  const cpuBuf = new FrameIntervalRingBuffer(240);
  const rows: Array<{
    profile: QualityProfileId;
    avgMs: number;
    p95Ms: number;
    activeCells: number;
    cachedCells: number;
    evictedTotal: number;
    residentMb: number;
    budgetMb: number;
  }> = [];

  for (const profileId of QUALITY_ORDER) {
    cpuBuf.reset();
    let evictedTotal = 0;
    let lastSnap = streamer.update({ cameraX: 0, cameraZ: 0, profileId, tick: 0 });
    for (let tick = 1; tick <= 60; tick++) {
      const angle = tick * 0.28;
      const start = performance.now();
      lastSnap = streamer.update({
        cameraX: Math.cos(angle) * 1400,
        cameraZ: Math.sin(angle) * 1400,
        velocityX: -Math.sin(angle) * 45,
        velocityZ: Math.cos(angle) * 45,
        profileId,
        tick,
      });
      cpuBuf.record(performance.now() - start);
      evictedTotal += lastSnap.evictedThisTick.length;
    }
    const stats = cpuBuf.getPercentiles();
    rows.push({
      profile: profileId,
      avgMs: stats.avgMs,
      p95Ms: stats.p95Ms,
      activeCells: lastSnap.activeCells,
      cachedCells: lastSnap.cachedCells,
      evictedTotal,
      residentMb: lastSnap.estimatedResidentMb,
      budgetMb: QUALITY_PROFILES[profileId].cacheBudgetMb,
    });
  }

  return rows;
}

function measureRemoteAvatars() {
  const crowdSizes = [32, 128, 512, 1000];
  const rows: Array<{
    peers: number;
    p50Ms: number;
    p95Ms: number;
    avgMs: number;
    visible: number;
    full: number;
    simplified: number;
    culled: number;
  }> = [];

  for (const count of crowdSizes) {
    const registry = createRemoteAvatarRegistry();
    const now0 = 1_000_000;
    const incoming = Array.from({ length: count }, (_, idx) => {
      const ring = 4 + (idx % 12) * 8;
      const angle = (idx / count) * Math.PI * 2;
      return {
        userId: `peer-${idx}`,
        username: `peer_${idx}`,
        displayName: `Peer ${idx}`,
        avatarColorHex: 0x3b82f6 + ((idx * 1337) & 0x0fffff),
        availability: 'available' as const,
        visibility: 'everyone' as const,
        statusMessage: '',
        x: Math.cos(angle) * ring,
        y: 0,
        z: Math.sin(angle) * ring,
        yaw: angle,
        districtId: 'central-nexus' as const,
        roomId: 'cn-arrival-atrium',
        roomScope: 'public:central-nexus',
        updatedAt: now0,
      };
    });
    syncRemoteParticipants(registry, incoming, { selfUserId: 'self', nowMs: now0 });
    const cpuBuf = new FrameIntervalRingBuffer(240);
    let last = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 1 / 60, { nowMs: now0 });

    for (let f = 1; f <= 180; f++) {
      const start = performance.now();
      last = stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 1 / 60, {
        nowMs: now0 + f * 16,
      });
      cpuBuf.record(performance.now() - start);
    }
    const stats = cpuBuf.getPercentiles();
    rows.push({
      peers: count,
      p50Ms: stats.p50Ms,
      p95Ms: stats.p95Ms,
      avgMs: stats.avgMs,
      visible: last.visibleCount,
      full: last.fullDetailCount,
      simplified: last.simplifiedCount,
      culled: last.culledCount,
    });
  }

  return rows;
}

function measureGovernorUnderIntegratedGpuLoad() {
  let profile: QualityProfileId = 'high';
  let scale = 1.0;
  let avgFrameMs = 16.0;
  let slowStreak = 0;
  let fastStreak = 0;
  const events: Array<{ frame: number; event: string; profile: QualityProfileId; scale: number }> = [];

  for (let frame = 1; frame <= 180; frame++) {
    // Simulate sustained 36ms wall frame time on an integrated GPU
    const measuredFrameMs = 36.0;
    avgFrameMs = avgFrameMs * 0.9 + measuredFrameMs * 0.1;
    if (avgFrameMs > 28) {
      slowStreak += 1;
      fastStreak = 0;
    } else if (avgFrameMs < 13) {
      fastStreak += 1;
      slowStreak = 0;
    }
    const res = computeGovernorResolutionScale({
      currentScale: scale,
      avgFrameMs,
      consecutiveSlowFrames: slowStreak,
      consecutiveFastFrames: fastStreak,
    });
    if (res.nextScale !== scale) {
      scale = res.nextScale;
      events.push({ frame, event: 'resolution-scale', profile, scale });
      if (res.resetCounters) {
        slowStreak = 0;
        fastStreak = 0;
      }
    } else {
      const gov = selectNextQualityProfile({
        current: profile,
        avgFrameMs,
        consecutiveSlowFrames: slowStreak,
        consecutiveFastFrames: fastStreak,
      });
      if (gov.next !== profile) {
        profile = gov.next;
        scale = 1.0;
        events.push({ frame, event: 'profile-downgrade', profile, scale });
      }
      if (gov.resetCounters) {
        slowStreak = 0;
        fastStreak = 0;
      }
    }
  }
  return { finalProfile: profile, finalScale: scale, events };
}

function reportQualityBudgets() {
  return QUALITY_ORDER.map((id) => {
    const p = QUALITY_PROFILES[id];
    const shadowBytes = p.enableShadows && p.shadowMapSize > 0 ? p.shadowMapSize * p.shadowMapSize * 4 : 0;
    return {
      profile: id,
      dprCap: p.pixelRatioCap,
      shadows: p.enableShadows,
      shadowMap: p.shadowMapSize,
      shadowMb: Math.round((shadowBytes / (1024 * 1024)) * 100) / 100,
      cacheBudgetMb: p.cacheBudgetMb,
      drawDist: p.drawDistance,
      crowd: p.crowdDensity,
    };
  });
}

console.log('=== Draftwork World Performance Benchmark (Repeatable CPU / Memory / Governor) ===');
console.log('\n[1] Quality Profile Budgets (incl. Shadow Texture Memory)');
console.table(reportQualityBudgets());

console.log('\n[2] Fixed-Step Physics (60 Hz bounded catch-up across display refresh rates)');
console.table(measureFixedStepPhysics());

console.log('\n[3] World Streaming & LRU Cache Usage (60 moving ticks)');
console.table(measureStreamingAndCache());

console.log('\n[4] Remote Avatars CPU Processing Time');
console.table(measureRemoteAvatars());

console.log('\n[5] Adaptive Governor Response (simulated sustained 36ms integrated-GPU load)');
console.log(JSON.stringify(measureGovernorUnderIntegratedGpuLoad(), null, 2));
