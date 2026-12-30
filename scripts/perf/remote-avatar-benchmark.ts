import { performance } from 'node:perf_hooks';
import {
  createRemoteAvatarRegistry,
  stepRemoteAvatars,
  syncRemoteParticipants,
} from '../../src/lib/remoteAvatars.ts';
import type { RemoteParticipant } from '../../src/lib/nocturneRealtime.ts';

const CROWD_SIZES = [32, 128, 512, 1_000] as const;
const WARMUP_FRAMES = 120;
const MEASURE_FRAMES = 360;
const FRAME_DT_SECONDS = 1 / 60;
const BUDGET = {
  maxVisible: 24,
  maxFullDetail: 12,
  simplifiedDistanceM: 120,
  maxDistanceM: 300,
};

function makeParticipant(index: number, updatedAt: number): RemoteParticipant {
  // Coprime strides deliberately scramble spatial and insertion ordering so the
  // benchmark exercises nearest-avatar selection instead of already-sorted input.
  const x = (((index * 73) % 257) - 128) * 0.38;
  const z = (((index * 151) % 263) - 131) * 0.38;
  return {
    userId: `benchmark-peer-${index}`,
    username: `peer-${index}`,
    displayName: `Benchmark Peer ${index}`,
    avatarColorHex: 0x3b82f6 + ((index % 5) * 0x020201),
    availability: 'available',
    visibility: 'everyone',
    statusMessage: '',
    districtId: 'central-nexus',
    roomId: 'cn-arrival-atrium',
    roomScope: 'public:central-nexus',
    x,
    y: 0,
    z,
    yaw: ((index * 17) % 360) * (Math.PI / 180),
    updatedAt,
  };
}

function percentile(sortedSamples: number[], ratio: number): number {
  if (sortedSamples.length === 0) return 0;
  const index = Math.min(sortedSamples.length - 1, Math.ceil(sortedSamples.length * ratio) - 1);
  return sortedSamples[index] ?? 0;
}

function benchmarkCrowd(crowdSize: number) {
  const baseTime = 1_000_000;
  const registry = createRemoteAvatarRegistry();
  const participants = Array.from({ length: crowdSize }, (_, index) =>
    makeParticipant(index, baseTime),
  );

  syncRemoteParticipants(registry, participants, {
    selfUserId: 'benchmark-self',
    nowMs: baseTime,
  });

  let frame = 0;
  let latestStats = stepRemoteAvatars(
    registry,
    { x: 0, y: 0, z: 0 },
    FRAME_DT_SECONDS,
    { nowMs: baseTime + 16, budget: BUDGET },
  );

  for (; frame < WARMUP_FRAMES; frame++) {
    latestStats = stepRemoteAvatars(
      registry,
      { x: 0, y: 0, z: 0 },
      FRAME_DT_SECONDS,
      { nowMs: baseTime + (frame + 2) * 16.67, budget: BUDGET },
    );
  }

  const samples = new Array<number>(MEASURE_FRAMES);
  for (let sample = 0; sample < MEASURE_FRAMES; sample++) {
    const start = performance.now();
    latestStats = stepRemoteAvatars(
      registry,
      { x: 0, y: 0, z: 0 },
      FRAME_DT_SECONDS,
      {
        nowMs: baseTime + (WARMUP_FRAMES + sample + 2) * 16.67,
        budget: BUDGET,
      },
    );
    samples[sample] = performance.now() - start;
  }

  const sorted = samples.slice().sort((a, b) => a - b);
  const totalMeasuredMs = samples.reduce((sum, value) => sum + value, 0);

  if (latestStats.totalCount !== crowdSize) {
    throw new Error(`Expected ${crowdSize} active peers, received ${latestStats.totalCount}`);
  }
  if (latestStats.visibleCount > BUDGET.maxVisible) {
    throw new Error(`Visible crowd budget exceeded: ${latestStats.visibleCount} > ${BUDGET.maxVisible}`);
  }

  return {
    peers: crowdSize,
    frames: MEASURE_FRAMES,
    p50Ms: Number(percentile(sorted, 0.50).toFixed(3)),
    p95Ms: Number(percentile(sorted, 0.95).toFixed(3)),
    averageMs: Number((totalMeasuredMs / samples.length).toFixed(3)),
    visible: latestStats.visibleCount,
    fullDetail: latestStats.fullDetailCount,
    simplified: latestStats.simplifiedCount,
    culled: latestStats.culledCount,
  };
}

const results = CROWD_SIZES.map(benchmarkCrowd);
console.log('Remote-avatar simulation benchmark (local CPU; lower times are better)');
console.table(results);
console.log('No machine-specific timing threshold is enforced; use these values as a repeatable baseline.');
