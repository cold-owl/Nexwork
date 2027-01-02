/**
 * Zero-allocation pooled obstacle context builder for PRT pod stepping.
 *
 * Extracted from SpatialWorldCanvas to keep hot-loop remote entity pooling and
 * local-player exterior scope filtering pure, explicit, and unit-testable.
 */
import type { DynamicEntity } from '../../../lib/dynamicCollision';
import type { PrtPodObstacle, PrtPodStepContext } from '../../../lib/nocturneTransit';

export interface PrtStepContextBuilderParams {
  world: PrtPodStepContext['world'];
  scratch: PrtPodStepContext['scratch'];
  playerRadiusM: number;
  playerHeightM: number;
  hoverVehicleHalfWidthM: number;
  hoverVehicleHalfLengthM: number;
  hoverVehicleHeightM: number;
  remoteSearchRadiusM?: number;
}

export interface PrtStepContextBuildInput {
  playerX: number;
  playerY: number;
  playerZ: number;
  localIsExterior: boolean;
  localIsVehicle: boolean;
  reuseRemotes?: boolean;
  collectRemoteEntities: (
    playerX: number,
    playerZ: number,
    radiusM: number,
    out: DynamicEntity[],
  ) => readonly DynamicEntity[];
}

export interface PrtStepContextBuilder {
  build(input: PrtStepContextBuildInput): PrtPodStepContext;
}

/**
 * Create a reusable, allocation-free builder that pools remote pedestrian and
 * vehicle obstacle slots across simulation steps.
 */
export function createPrtStepContextBuilder(
  params: PrtStepContextBuilderParams,
): PrtStepContextBuilder {
  const remoteSearchRadiusM = params.remoteSearchRadiusM ?? 180;
  const contextPeds: PrtPodObstacle[] = [];
  const contextVehs: PrtPodObstacle[] = [];
  const remotePedPool: PrtPodObstacle[] = [];
  const remoteVehPool: PrtPodObstacle[] = [];
  const remotePedsCache: PrtPodObstacle[] = [];
  const remoteVehsCache: PrtPodObstacle[] = [];
  const remoteScratch: DynamicEntity[] = [];

  const localPedObstacle: PrtPodObstacle = {
    id: 'local-player',
    x: 0,
    y: 0,
    z: 0,
    radiusM: params.playerRadiusM,
    heightM: params.playerHeightM,
    roomScope: 'exterior',
  };

  const localVehObstacle: PrtPodObstacle = {
    id: 'local-player',
    x: 0,
    y: 0,
    z: 0,
    radiusM: Math.hypot(params.hoverVehicleHalfWidthM, params.hoverVehicleHalfLengthM),
    halfWidthM: params.hoverVehicleHalfWidthM,
    halfLengthM: params.hoverVehicleHalfLengthM,
    heightM: params.hoverVehicleHeightM,
    roomScope: 'exterior',
  };

  const stepContextScratch: PrtPodStepContext = {
    pedestrians: contextPeds,
    vehicles: contextVehs,
    world: params.world,
    scratch: params.scratch,
  };

  return {
    build(input: PrtStepContextBuildInput): PrtPodStepContext {
      if (!input.reuseRemotes) {
        remotePedsCache.length = 0;
        remoteVehsCache.length = 0;
        const remoteEntities = input.collectRemoteEntities(
          input.playerX,
          input.playerZ,
          remoteSearchRadiusM,
          remoteScratch,
        );
        let pedIdx = 0;
        let vehIdx = 0;
        for (let i = 0; i < remoteEntities.length; i++) {
          const re = remoteEntities[i];
          if (re.roomScope !== 'exterior') continue;
          if (re.kind === 'player-vehicle') {
            let slot = remoteVehPool[vehIdx];
            if (!slot) {
              slot = {
                id: re.id,
                x: re.x,
                y: re.y,
                z: re.z,
                radiusM: re.radiusM,
                halfWidthM: re.halfWidthM,
                halfLengthM: re.halfLengthM,
                heightM: re.heightM,
                roomScope: 'exterior',
              };
              remoteVehPool.push(slot);
            } else {
              slot.id = re.id;
              slot.x = re.x;
              slot.y = re.y;
              slot.z = re.z;
              slot.radiusM = re.radiusM;
              slot.halfWidthM = re.halfWidthM;
              slot.halfLengthM = re.halfLengthM;
              slot.heightM = re.heightM;
              slot.roomScope = 'exterior';
            }
            remoteVehsCache.push(slot);
            vehIdx += 1;
          } else if (re.kind === 'player-ped') {
            let slot = remotePedPool[pedIdx];
            if (!slot) {
              slot = {
                id: re.id,
                x: re.x,
                y: re.y,
                z: re.z,
                radiusM: re.radiusM,
                heightM: re.heightM,
                roomScope: 'exterior',
              };
              remotePedPool.push(slot);
            } else {
              slot.id = re.id;
              slot.x = re.x;
              slot.y = re.y;
              slot.z = re.z;
              slot.radiusM = re.radiusM;
              slot.heightM = re.heightM;
              slot.roomScope = 'exterior';
            }
            remotePedsCache.push(slot);
            pedIdx += 1;
          }
        }
      }

      contextPeds.length = 0;
      contextVehs.length = 0;

      if (input.localIsExterior) {
        if (input.localIsVehicle) {
          localVehObstacle.x = input.playerX;
          localVehObstacle.y = input.playerY;
          localVehObstacle.z = input.playerZ;
          contextVehs.push(localVehObstacle);
        } else {
          localPedObstacle.x = input.playerX;
          localPedObstacle.y = input.playerY;
          localPedObstacle.z = input.playerZ;
          contextPeds.push(localPedObstacle);
        }
      }

      for (let i = 0; i < remotePedsCache.length; i++) {
        contextPeds.push(remotePedsCache[i]);
      }
      for (let i = 0; i < remoteVehsCache.length; i++) {
        contextVehs.push(remoteVehsCache[i]);
      }

      return stepContextScratch;
    },
  };
}
