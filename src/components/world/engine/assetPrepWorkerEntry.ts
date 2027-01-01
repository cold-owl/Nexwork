/**
 * Dedicated module Web Worker entry for Draftwork World CPU asset preprocessing.
 * Strictly zero WebGL / Three.js / DOM dependencies.
 */
import {
  analyzeGeometryStatsSync,
  scorePreloadBatchSync,
  synthesizeProceduralSurfaceSync,
  type AssetPrepWorkerRequest,
  type AssetPrepWorkerResponse,
} from './assetPrepWorker';

self.onmessage = (event: MessageEvent<AssetPrepWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg.taskId !== 'number') return;

  try {
    let response: AssetPrepWorkerResponse;
    switch (msg.kind) {
      case 'score_preload': {
        const result = scorePreloadBatchSync(msg.items);
        response = { taskId: msg.taskId, ok: true, kind: 'score_preload', result };
        self.postMessage(response);
        break;
      }
      case 'synth_surface': {
        const result = synthesizeProceduralSurfaceSync(msg.spec);
        response = { taskId: msg.taskId, ok: true, kind: 'synth_surface', result };
        self.postMessage(response, {
          transfer: [
            result.heightData.buffer,
            result.normalData.buffer,
            result.ormData.buffer,
          ],
        });
        break;
      }
      case 'analyze_geometry': {
        const result = analyzeGeometryStatsSync(msg.positions, msg.indices);
        response = { taskId: msg.taskId, ok: true, kind: 'analyze_geometry', result };
        self.postMessage(response);
        break;
      }
      default: {
        self.postMessage({
          taskId: (msg as { taskId: number }).taskId,
          ok: false,
          error: 'Unknown asset prep task kind',
        } satisfies AssetPrepWorkerResponse);
      }
    }
  } catch (err) {
    self.postMessage({
      taskId: msg.taskId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies AssetPrepWorkerResponse);
  }
};
