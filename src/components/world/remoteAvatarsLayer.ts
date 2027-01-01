/**
 * Dedicated Three.js remote-avatar layer for Draftwork World.
 *
 * Subscribes to `nocturne:remote-participants` dispatched by RealtimeContext,
 * reuses the local avatar model factory (`createLocalPlayerCharacter`) for near
 * avatars, swaps to a shared-geometry simplified silhouette for distant avatars,
 * enforces a strict visible performance budget, and disposes every resource cleanly.
 *
 * Zero React state updates per frame or per packet.
 */

import * as THREE from 'three';
import { CHARACTER_DIMENSIONS as DIM, resolveAvatarCoatColor } from '../../lib/localPlayerCharacter';
import { NOCTURNE_REMOTE_PARTICIPANTS_EVENT, NOCTURNE_REMOTE_POSITION_EVENT } from '../../lib/nocturneEvents';
import {
  applyRemoteAvatarPosition,
  clearRemoteAvatarRegistry,
  createRemoteAvatarRegistry,
  stepRemoteAvatars,
  syncRemoteParticipants,
  REMOTE_AVATAR_STALE_TTL_MS,
  type RemoteAvatarBudgetConfig,
  type RemoteAvatarLod,
} from '../../lib/remoteAvatars';
import type { PresencePositionUpdate } from '../../lib/nocturneRealtime';
import {
  createLocalPlayerCharacter,
  type LocalPlayerCharacterRig,
} from './localPlayerCharacterMesh';
import {
  createHoverVehicle,
  type HoverVehicleRig,
} from './hoverVehicleMesh';
import {
  createRemoteNameplate,
  type RemoteNameplateHandle,
} from './remoteNameplate';
import {
  buildAvatarAppearanceKey,
  buildVehicleAppearanceKey,
} from '../../lib/nocturneCustomization';
import {
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  type DynamicEntity,
} from '../../lib/dynamicCollision';
import type { PlayerMovementForm } from '../../lib/nocturneRealtime';

interface RemoteAvatarNode {
  userId: string;
  fullRig: LocalPlayerCharacterRig | null;
  vehicleRig: HoverVehicleRig | null;
  nameplate: RemoteNameplateHandle | null;
  proxyGroup: THREE.Group;
  proxyCoatMat: THREE.MeshBasicMaterial;
  coatColorHex: number;
  avatarKey: string;
  vehicleKey: string;
  form: PlayerMovementForm;
  lod: RemoteAvatarLod;
}

export interface RemoteAvatarsLayerOptions {
  getSelfUserId: () => string | null;
  onSync?: () => void;
  attachWindowListener?: boolean;
}

export interface RemoteAvatarDebugEntry {
  userId: string;
  username: string;
  displayName: string;
  districtId: string;
  roomId: string;
  lod: RemoteAvatarLod;
  coatColorHex: number;
  form: PlayerMovementForm;
  mode: string;
  distanceM: number;
  position: { x: number; y: number; z: number };
  yaw: number;
  hasFullRig: boolean;
  hasVehicleRig: boolean;
  nameplateVisible: boolean;
}

export interface RemoteAvatarInitError {
  userId: string;
  kind: 'avatar' | 'vehicle';
  message: string;
}

export interface RemoteAvatarsDebugSnapshot {
  totalTracked: number;
  visibleCount: number;
  fullDetailCount: number;
  simplifiedCount: number;
  culledCount: number;
  allocatedFullRigs: number;
  allocatedVehicleRigs: number;
  activeNameplates: number;
  errorCount: number;
  errors: RemoteAvatarInitError[];
  disposed: boolean;
  avatars: RemoteAvatarDebugEntry[];
}

export interface RemoteAvatarsLayer {
  readonly root: THREE.Group;
  syncParticipants(incoming: unknown, nowMs?: number): void;
  update(
    dtSec: number,
    viewerPos: { x: number; y: number; z: number },
    options?: {
      nowMs?: number;
      reducedMotion?: boolean;
      budget?: RemoteAvatarBudgetConfig;
      camera?: THREE.Camera;
    },
  ): boolean;
  getDynamicEntities(nearX: number, nearZ: number, radiusM: number, out?: DynamicEntity[]): DynamicEntity[];
  pickAvatar(raycaster: THREE.Raycaster): RemoteAvatarDebugEntry | null;
  getDebugSnapshot(): RemoteAvatarsDebugSnapshot;
  refreshAfterContextRestore(): void;
  clear(): void;
  dispose(): void;
}

export function createRemoteAvatarsLayer(options: RemoteAvatarsLayerOptions): RemoteAvatarsLayer {
  const root = new THREE.Group();
  root.name = 'remote-avatars-layer';

  const registry = createRemoteAvatarRegistry();
  const nodes = new Map<string, RemoteAvatarNode>();
  // A position packet can arrive after its snapshot but before React flushes
  // the roster event. Keep only the newest unknown-user delta until identity
  // and profile data are established by a full participant update.
  const MAX_PENDING_POSITION_UPDATES = 256;
  const pendingPositionUpdates = new Map<string, PresencePositionUpdate>();
  const rigErrors = new Map<string, RemoteAvatarInitError>();
  const failedAvatarIds = new Set<string>();
  const failedVehicleIds = new Set<string>();
  let disposed = false;

  let lastStats = {
    visibleCount: 0,
    fullDetailCount: 0,
    simplifiedCount: 0,
    culledCount: 0,
  };
  // Pre-allocated frustum culling scratch objects (zero GC churn per frame)
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const avatarBounds = new THREE.Sphere(new THREE.Vector3(), 1.6);

  // Shared lightweight geometries & materials for simplified distant silhouettes
  const proxyBodyGeo = new THREE.CapsuleGeometry(DIM.torsoBottomRadiusM * 0.95, 0.88, 3, 6);
  const proxyHeadGeo = new THREE.SphereGeometry(DIM.headRadiusM * 1.02, 7, 6);
  const proxyShadowGeo = new THREE.CircleGeometry(DIM.shadowRadiusM * 0.9, 10);
  proxyShadowGeo.rotateX(-Math.PI / 2);

  const proxyHeadMat = new THREE.MeshBasicMaterial({ color: 0x2a2438 });
  const proxyShadowMat = new THREE.MeshBasicMaterial({
    color: 0x1a142a,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const createProxyNode = (userId: string, coatColorHex: number): RemoteAvatarNode => {
    const safeCoat = resolveAvatarCoatColor(coatColorHex);
    const proxyCoatMat = new THREE.MeshBasicMaterial({ color: safeCoat });
    const proxyGroup = new THREE.Group();
    proxyGroup.name = `remote-avatar-proxy:${userId}`;
    proxyGroup.userData.remoteUserId = userId;
    proxyGroup.visible = false;

    const shadow = new THREE.Mesh(proxyShadowGeo, proxyShadowMat);
    shadow.position.y = 0.02;
    shadow.renderOrder = 1;
    shadow.userData.remoteUserId = userId;
    proxyGroup.add(shadow);

    const body = new THREE.Mesh(proxyBodyGeo, proxyCoatMat);
    body.position.y = 0.72;
    body.userData.remoteUserId = userId;
    proxyGroup.add(body);

    const head = new THREE.Mesh(proxyHeadGeo, proxyHeadMat);
    head.position.y = DIM.hipHeightM + DIM.headCenterYFromHipM;
    head.userData.remoteUserId = userId;
    proxyGroup.add(head);

    root.add(proxyGroup);

    return {
      userId,
      fullRig: null,
      vehicleRig: null,
      nameplate: null,
      proxyGroup,
      proxyCoatMat,
      coatColorHex: safeCoat,
      avatarKey: '',
      vehicleKey: '',
      form: 'character',
      lod: 'culled',
    };
  };

  const destroyNode = (userId: string): void => {
    const node = nodes.get(userId);
    if (!node) return;
    nodes.delete(userId);
    if (node.fullRig) {
      node.fullRig.dispose();
      node.fullRig = null;
    }
    if (node.vehicleRig) {
      node.vehicleRig.dispose();
      node.vehicleRig = null;
    }
    if (node.nameplate) {
      node.nameplate.dispose();
      node.nameplate = null;
    }
    if (node.proxyGroup.parent) {
      node.proxyGroup.parent.remove(node.proxyGroup);
    }
    node.proxyCoatMat.dispose();
    rigErrors.delete(`avatar:${userId}`);
    rigErrors.delete(`vehicle:${userId}`);
    failedAvatarIds.delete(userId);
    failedVehicleIds.delete(userId);
  };

  const syncParticipants = (incoming: unknown, nowMs = Date.now()): void => {
    if (disposed) return;
    const res = syncRemoteParticipants(registry, incoming, {
      selfUserId: options.getSelfUserId(),
      nowMs,
    });

    for (const [id, update] of pendingPositionUpdates) {
      const state = registry.entries.get(id);
      if (!state || nowMs - update.updatedAt > REMOTE_AVATAR_STALE_TTL_MS) {
        pendingPositionUpdates.delete(id);
        continue;
      }
      applyRemoteAvatarPosition(registry, update, { nowMs });
      pendingPositionUpdates.delete(id);
    }

    for (const id of res.removed) {
      destroyNode(id);
    }
    if (registry.entries.size === 0) {
      lastStats = {
        visibleCount: 0,
        fullDetailCount: 0,
        simplifiedCount: 0,
        culledCount: 0,
      };
    }

    for (const id of res.updated) {
      const state = registry.entries.get(id);
      const node = nodes.get(id);
      if (!state || !node) continue;
      if (node.coatColorHex !== state.coatColorHex) {
        node.coatColorHex = state.coatColorHex;
        node.proxyCoatMat.color.setHex(state.coatColorHex);
      }
      const nextAvatarKey = buildAvatarAppearanceKey(state.avatarAppearance);
      if (node.fullRig && node.avatarKey !== nextAvatarKey) {
        node.avatarKey = nextAvatarKey;
        node.fullRig.setAppearance(state.avatarAppearance);
      }
      const nextVehicleKey = buildVehicleAppearanceKey(state.vehicleAppearance);
      if (node.vehicleRig && node.vehicleKey !== nextVehicleKey) {
        node.vehicleKey = nextVehicleKey;
        node.vehicleRig.setAppearance(state.vehicleAppearance);
      }
      node.nameplate?.updateLabel(state.displayName, state.username, state.availability);
    }

    if (res.spawned.length > 0 || res.updated.length > 0 || res.removed.length > 0) {
      options.onSync?.();
    }
  };

  const update = (
    dtSec: number,
    viewerPos: { x: number; y: number; z: number },
    updateOptions?: {
      nowMs?: number;
      reducedMotion?: boolean;
      budget?: RemoteAvatarBudgetConfig;
      camera?: THREE.Camera;
    },
  ): boolean => {
    if (disposed) return false;
    const nowMs = updateOptions?.nowMs ?? Date.now();
    const res = stepRemoteAvatars(registry, viewerPos, dtSec, {
      nowMs,
      reducedMotion: updateOptions?.reducedMotion,
      budget: updateOptions?.budget,
    });

    for (const id of res.removedStale) {
      destroyNode(id);
    }

    const cam = updateOptions?.camera;
    const useFrustum = Boolean(cam && registry.entries.size > 0);
    if (useFrustum && cam) {
      cam.updateMatrixWorld();
      projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreenMatrix);
    }

    lastStats = {
      visibleCount: res.visibleCount,
      fullDetailCount: res.fullDetailCount,
      simplifiedCount: res.simplifiedCount,
      culledCount: res.culledCount,
    };

    for (const [id, state] of registry.entries) {
      let node = nodes.get(id);

      // Peers outside the LOD/distance budget need no scene node, proxy material,
      // or frustum test. Keep an existing lightweight proxy cached for peers that
      // were previously visible, but release any expensive full rig immediately.
      if (state.lod === 'culled') {
        if (node) {
          node.lod = 'culled';
          node.proxyGroup.visible = false;
          node.nameplate?.setVisible(false);
          if (node.fullRig) {
            node.fullRig.dispose();
            node.fullRig = null;
          }
          if (node.vehicleRig) {
            node.vehicleRig.dispose();
            node.vehicleRig = null;
          }
        }
        continue;
      }

      if (!node) {
        node = createProxyNode(id, state.coatColorHex);
        nodes.set(id, node);
      }
      node.lod = state.lod;
      node.form = state.form;

      const isDriving = state.form === 'vehicle';
      const inFrustum =
        !useFrustum ||
        frustum.intersectsSphere(
          avatarBounds.set(avatarBounds.center.set(state.x, state.y + 0.95, state.z), isDriving ? 2.6 : 1.6),
        );

      // Update floating camera-facing nameplate (never for self, culled, or off-screen peers)
      if (!node.nameplate) {
        node.nameplate = createRemoteNameplate(id, state.displayName, state.username, state.availability);
        root.add(node.nameplate.sprite);
      } else {
        node.nameplate.updateLabel(state.displayName, state.username, state.availability);
      }
      if (!inFrustum) {
        node.proxyGroup.visible = false;
        node.fullRig?.setVisible(false);
        node.vehicleRig?.setVisible(false);
        node.nameplate.setVisible(false);
        continue;
      }
      const distCam = cam
        ? Math.hypot(state.x - cam.position.x, state.y - cam.position.y, state.z - cam.position.z)
        : state.distanceToViewerM;
      node.nameplate.updateTransform(state.x, state.y, state.z, state.form, distCam);

      if (state.lod === 'full') {
        node.proxyGroup.visible = false;
        if (isDriving) {
          node.fullRig?.setVisible(false);
          if (!node.vehicleRig && !failedVehicleIds.has(id)) {
            try {
              const vehRig = createHoverVehicle();
              vehRig.root.name = `remote-vehicle:${id}`;
              vehRig.root.traverse((obj) => {
                obj.userData.remoteUserId = id;
              });
              vehRig.setAppearance(state.vehicleAppearance);
              node.vehicleKey = buildVehicleAppearanceKey(state.vehicleAppearance);
              root.add(vehRig.root);
              node.vehicleRig = vehRig;
              rigErrors.delete(`vehicle:${id}`);
            } catch (err) {
              failedVehicleIds.add(id);
              const message = err instanceof Error ? err.message : String(err);
              rigErrors.set(`vehicle:${id}`, { userId: id, kind: 'vehicle', message });
            }
          } else if (node.vehicleRig) {
            const vk = buildVehicleAppearanceKey(state.vehicleAppearance);
            if (node.vehicleKey !== vk) {
              node.vehicleKey = vk;
              node.vehicleRig.setAppearance(state.vehicleAppearance);
            }
          }
          if (node.vehicleRig) {
            node.vehicleRig.setVisible(true);
            node.vehicleRig.setBodyVisible(true);
            node.vehicleRig.setFirstPersonMode(false);
            node.vehicleRig.update({
              x: state.x,
              y: state.y,
              z: state.z,
              yaw: state.yaw,
              dtSec,
              speedMps: state.vehicleSpeedMps || state.derivedSpeedMps,
              lateralSpeedMps: 0,
              boost: (state.vehicleSpeedMps || state.derivedSpeedMps) > 31,
              reducedMotion: Boolean(updateOptions?.reducedMotion),
            });
          } else {
            // Preserve visibility with proxy silhouette if full vehicle rig failed to init
            node.proxyGroup.visible = true;
            node.proxyGroup.position.set(state.x, state.y, state.z);
            node.proxyGroup.rotation.y = state.yaw;
            node.proxyGroup.scale.set(1.8, 0.78, 2.4);
          }
        } else {
          node.vehicleRig?.setVisible(false);
          if (!node.fullRig && !failedAvatarIds.has(id)) {
            try {
              const avatarRig = createLocalPlayerCharacter({
                coatColorHex: state.coatColorHex,
                appearance: state.avatarAppearance,
                castShadow: false,
              });
              node.avatarKey = buildAvatarAppearanceKey(state.avatarAppearance);
              avatarRig.root.name = `remote-avatar:${id}`;
              avatarRig.root.traverse((obj) => {
                obj.userData.remoteUserId = id;
              });
              root.add(avatarRig.root);
              node.fullRig = avatarRig;
              rigErrors.delete(`avatar:${id}`);
            } catch (err) {
              failedAvatarIds.add(id);
              const message = err instanceof Error ? err.message : String(err);
              rigErrors.set(`avatar:${id}`, { userId: id, kind: 'avatar', message });
            }
          } else if (node.fullRig) {
            const ak = buildAvatarAppearanceKey(state.avatarAppearance);
            if (node.avatarKey !== ak) {
              node.avatarKey = ak;
              node.fullRig.setAppearance(state.avatarAppearance);
            }
          }
          if (node.fullRig) {
            node.fullRig.setVisible(true);
            node.fullRig.root.position.set(state.x, state.y, state.z);
            node.fullRig.root.rotation.y = state.yaw;
            if (state.lastPose) {
              node.fullRig.applyPose(state.lastPose);
            }
          } else {
            node.proxyGroup.visible = true;
            node.proxyGroup.position.set(state.x, state.y, state.z);
            node.proxyGroup.rotation.y = state.yaw;
            node.proxyGroup.scale.set(1.0, 1.0, 1.0);
          }
        }
      } else if (state.lod === 'simplified') {
        node.fullRig?.setVisible(false);
        node.vehicleRig?.setVisible(false);
        node.proxyGroup.visible = true;
        node.proxyGroup.position.set(state.x, state.y, state.z);
        node.proxyGroup.rotation.y = state.yaw;
        node.proxyGroup.scale.set(isDriving ? 1.8 : 1.0, isDriving ? 0.78 : 1.0, isDriving ? 2.4 : 1.0);
      }
    }

    return res.needsRender;
  };

  const clear = (): void => {
    pendingPositionUpdates.clear();
    const removed = clearRemoteAvatarRegistry(registry);
    for (const id of removed) {
      destroyNode(id);
    }
    for (const id of Array.from(nodes.keys())) {
      destroyNode(id);
    }
    lastStats = {
      visibleCount: 0,
      fullDetailCount: 0,
      simplifiedCount: 0,
      culledCount: 0,
    };
  };

  const onRemoteParticipantsEvent = (ev: Event): void => {
    const detail = (ev as CustomEvent<unknown>).detail;
    syncParticipants(detail, Date.now());
  };
  const onRemotePositionEvent = (ev: Event): void => {
    const detail = (ev as CustomEvent<PresencePositionUpdate>).detail;
    if (
      !detail ||
      detail.type !== 'presence:position' ||
      typeof detail.userId !== 'string' ||
      !Number.isFinite(detail.x) ||
      !Number.isFinite(detail.y) ||
      !Number.isFinite(detail.z) ||
      !Number.isFinite(detail.yaw) ||
      !Number.isFinite(detail.updatedAt)
    ) {
      return;
    }

    const nowMs = Date.now();
    if (nowMs - detail.updatedAt > REMOTE_AVATAR_STALE_TTL_MS) return;
    if (applyRemoteAvatarPosition(registry, detail, { nowMs })) {
      options.onSync?.();
      return;
    }
    const current = pendingPositionUpdates.get(detail.userId);
    if (!current || detail.updatedAt > current.updatedAt) {
      if (!current && pendingPositionUpdates.size >= MAX_PENDING_POSITION_UPDATES) {
        // Evict stale entries first, then the oldest remaining entry to bound memory.
        let oldestId: string | null = null;
        let oldestTs = Infinity;
        for (const [id, entry] of pendingPositionUpdates) {
          if (nowMs - entry.updatedAt > REMOTE_AVATAR_STALE_TTL_MS) {
            pendingPositionUpdates.delete(id);
          } else if (entry.updatedAt < oldestTs) {
            oldestTs = entry.updatedAt;
            oldestId = id;
          }
        }
        if (pendingPositionUpdates.size >= MAX_PENDING_POSITION_UPDATES && oldestId !== null) {
          pendingPositionUpdates.delete(oldestId);
        }
      }
      pendingPositionUpdates.set(detail.userId, detail);
    }
  };

  const shouldAttachListener = options.attachWindowListener !== false && typeof window !== 'undefined';
  if (shouldAttachListener) {
    window.addEventListener(NOCTURNE_REMOTE_PARTICIPANTS_EVENT, onRemoteParticipantsEvent);
    window.addEventListener(NOCTURNE_REMOTE_POSITION_EVENT, onRemotePositionEvent);
  }

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (shouldAttachListener) {
      window.removeEventListener(NOCTURNE_REMOTE_PARTICIPANTS_EVENT, onRemoteParticipantsEvent);
      window.removeEventListener(NOCTURNE_REMOTE_POSITION_EVENT, onRemotePositionEvent);
    }
    clear();
    proxyBodyGeo.dispose();
    proxyHeadGeo.dispose();
    proxyShadowGeo.dispose();
    proxyHeadMat.dispose();
    proxyShadowMat.dispose();
    if (root.parent) {
      root.parent.remove(root);
    }
  };

  const buildEntry = (id: string): RemoteAvatarDebugEntry | null => {
    const state = registry.entries.get(id);
    if (!state) return null;
    const node = nodes.get(id);
    return {
      userId: id,
      username: state.username,
      displayName: state.displayName,
      districtId: state.districtId,
      roomId: state.roomId,
      lod: state.lod,
      coatColorHex: state.coatColorHex,
      form: state.form,
      mode: state.anim.mode,
      distanceM: Math.round(state.distanceToViewerM * 100) / 100,
      position: {
        x: Math.round(state.x * 100) / 100,
        y: Math.round(state.y * 100) / 100,
        z: Math.round(state.z * 100) / 100,
      },
      yaw: Math.round(state.yaw * 1000) / 1000,
      hasFullRig: Boolean(node?.fullRig),
      hasVehicleRig: Boolean(node?.vehicleRig),
      nameplateVisible: Boolean(node?.nameplate?.sprite.visible),
    };
  };

  const getDynamicEntities = (
    nearX: number,
    nearZ: number,
    radiusM: number,
    out?: DynamicEntity[],
  ): DynamicEntity[] => {
    const target = out ?? [];
    target.length = 0;
    const rSq = radiusM * radiusM;
    const selfUserId = options.getSelfUserId();
    for (const [id, state] of registry.entries) {
      if (selfUserId && id === selfUserId) continue;
      if (state.visibility === 'invisible') continue;
      const dx = state.x - nearX;
      const dz = state.z - nearZ;
      if (dx * dx + dz * dz > rSq) continue;
      const roomScope = state.roomId && !state.roomId.startsWith('exterior') ? state.roomScope || state.roomId : 'exterior';
      if (state.form === 'vehicle') {
        target.push(
          createPlayerVehicleEntity({
            id: `remote:${id}`,
            source: 'remote',
            x: state.x,
            y: state.y,
            z: state.z,
            vx: state.velX,
            vy: state.velY,
            vz: state.velZ,
            yaw: state.yaw,
            roomScope,
            districtId: state.districtId,
            kinematic: true,
          }),
        );
      } else {
        target.push(
          createPlayerPedEntity({
            id: `remote:${id}`,
            source: 'remote',
            x: state.x,
            y: state.y,
            z: state.z,
            vx: state.velX,
            vy: state.velY,
            vz: state.velZ,
            yaw: state.yaw,
            roomScope,
            districtId: state.districtId,
            kinematic: true,
          }),
        );
      }
    }
    return target;
  };

  const pickAvatar = (raycaster: THREE.Raycaster): RemoteAvatarDebugEntry | null => {
    if (disposed || nodes.size === 0) return null;
    const selfUserId = options.getSelfUserId();
    const targets: THREE.Object3D[] = [];
    for (const [id, node] of nodes) {
      if (selfUserId && id === selfUserId) continue;
      const state = registry.entries.get(id);
      if (!state || state.visibility === 'invisible') continue;
      if (node.lod === 'full') {
        if (node.form === 'vehicle' && node.vehicleRig?.root.visible) {
          targets.push(node.vehicleRig.root);
        } else if (node.fullRig?.root.visible) {
          targets.push(node.fullRig.root);
        }
      } else if (node.lod === 'simplified' && node.proxyGroup.visible) {
        targets.push(node.proxyGroup);
      }
    }
    if (targets.length === 0) return null;
    const hits = raycaster.intersectObjects(targets, true);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        const hitUserId = cur.userData?.remoteUserId;
        if (typeof hitUserId === 'string' && hitUserId.length > 0) {
          if (selfUserId && hitUserId === selfUserId) break;
          const entry = buildEntry(hitUserId);
          if (entry && entry.lod !== 'culled') return entry;
          break;
        }
        cur = cur.parent;
      }
    }
    return null;
  };

  const getDebugSnapshot = (): RemoteAvatarsDebugSnapshot => {
    let allocatedFullRigs = 0;
    let allocatedVehicleRigs = 0;
    let activeNameplates = 0;
    const avatars: RemoteAvatarDebugEntry[] = [];
    for (const id of registry.entries.keys()) {
      const entry = buildEntry(id);
      if (!entry) continue;
      if (entry.hasFullRig) allocatedFullRigs += 1;
      if (entry.hasVehicleRig) allocatedVehicleRigs += 1;
      if (entry.nameplateVisible) activeNameplates += 1;
      avatars.push(entry);
    }
    const errors = Array.from(rigErrors.values());
    return {
      totalTracked: registry.entries.size,
      visibleCount: lastStats.visibleCount,
      fullDetailCount: lastStats.fullDetailCount,
      simplifiedCount: lastStats.simplifiedCount,
      culledCount: lastStats.culledCount,
      allocatedFullRigs,
      allocatedVehicleRigs,
      activeNameplates,
      errorCount: errors.length,
      errors,
      disposed,
      avatars,
    };
  };

  const refreshAfterContextRestore = (): void => {
    for (const node of nodes.values()) {
      node.fullRig?.refreshAfterContextRestore?.();
    }
  };

  return {
    root,
    syncParticipants,
    update,
    getDynamicEntities,
    pickAvatar,
    getDebugSnapshot,
    refreshAfterContextRestore,
    clear,
    dispose,
  };
}
