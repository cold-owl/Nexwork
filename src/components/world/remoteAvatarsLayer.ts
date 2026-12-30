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

interface RemoteAvatarNode {
  userId: string;
  fullRig: LocalPlayerCharacterRig | null;
  proxyGroup: THREE.Group;
  proxyCoatMat: THREE.MeshBasicMaterial;
  coatColorHex: number;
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
  mode: string;
  distanceM: number;
  position: { x: number; y: number; z: number };
  yaw: number;
  hasFullRig: boolean;
}

export interface RemoteAvatarsDebugSnapshot {
  totalTracked: number;
  visibleCount: number;
  fullDetailCount: number;
  simplifiedCount: number;
  culledCount: number;
  allocatedFullRigs: number;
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
  pickAvatar(raycaster: THREE.Raycaster): RemoteAvatarDebugEntry | null;
  getDebugSnapshot(): RemoteAvatarsDebugSnapshot;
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
      proxyGroup,
      proxyCoatMat,
      coatColorHex: safeCoat,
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
    if (node.proxyGroup.parent) {
      node.proxyGroup.parent.remove(node.proxyGroup);
    }
    node.proxyCoatMat.dispose();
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
        node.fullRig?.setCoatColor(state.coatColorHex);
      }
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
          if (node.fullRig) {
            node.fullRig.dispose();
            node.fullRig = null;
          }
        }
        continue;
      }

      if (!node) {
        node = createProxyNode(id, state.coatColorHex);
        nodes.set(id, node);
      }
      node.lod = state.lod;

      const inFrustum =
        !useFrustum ||
        frustum.intersectsSphere(
          avatarBounds.set(avatarBounds.center.set(state.x, state.y + 0.95, state.z), 1.6),
        );

      if (state.lod === 'full') {
        if (!inFrustum) {
          node.proxyGroup.visible = false;
          if (node.fullRig) node.fullRig.setVisible(false);
          continue;
        }
        if (!node.fullRig) {
          // Reuse the authoritative local avatar model factory (shadows off for low-end GPU headroom)
          node.fullRig = createLocalPlayerCharacter({
            coatColorHex: state.coatColorHex,
            castShadow: false,
          });
          node.fullRig.root.name = `remote-avatar:${id}`;
          node.fullRig.root.traverse((obj) => {
            obj.userData.remoteUserId = id;
          });
          root.add(node.fullRig.root);
        } else if (node.fullRig.getCoatColor() !== state.coatColorHex) {
          node.fullRig.setCoatColor(state.coatColorHex);
        }
        node.proxyGroup.visible = false;
        node.fullRig.setVisible(true);
        node.fullRig.root.position.set(state.x, state.y, state.z);
        node.fullRig.root.rotation.y = state.yaw;
        if (state.lastPose) {
          node.fullRig.applyPose(state.lastPose);
        }
      } else if (state.lod === 'simplified') {
        if (node.fullRig) {
          node.fullRig.setVisible(false);
        }
        node.proxyGroup.visible = inFrustum;
        if (inFrustum) {
          node.proxyGroup.position.set(state.x, state.y, state.z);
          node.proxyGroup.rotation.y = state.yaw;
        }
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
      mode: state.anim.mode,
      distanceM: Math.round(state.distanceToViewerM * 100) / 100,
      position: {
        x: Math.round(state.x * 100) / 100,
        y: Math.round(state.y * 100) / 100,
        z: Math.round(state.z * 100) / 100,
      },
      yaw: Math.round(state.yaw * 1000) / 1000,
      hasFullRig: Boolean(node?.fullRig),
    };
  };

  const pickAvatar = (raycaster: THREE.Raycaster): RemoteAvatarDebugEntry | null => {
    if (disposed || nodes.size === 0) return null;
    const selfUserId = options.getSelfUserId();
    const targets: THREE.Object3D[] = [];
    for (const [id, node] of nodes) {
      if (selfUserId && id === selfUserId) continue;
      const state = registry.entries.get(id);
      if (!state || state.visibility === 'invisible') continue;
      if (node.lod === 'full' && node.fullRig?.root.visible) {
        targets.push(node.fullRig.root);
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
    const avatars: RemoteAvatarDebugEntry[] = [];
    for (const id of registry.entries.keys()) {
      const entry = buildEntry(id);
      if (!entry) continue;
      if (entry.hasFullRig) allocatedFullRigs += 1;
      avatars.push(entry);
    }
    return {
      totalTracked: registry.entries.size,
      visibleCount: lastStats.visibleCount,
      fullDetailCount: lastStats.fullDetailCount,
      simplifiedCount: lastStats.simplifiedCount,
      culledCount: lastStats.culledCount,
      allocatedFullRigs,
      disposed,
      avatars,
    };
  };

  return {
    root,
    syncParticipants,
    update,
    pickAvatar,
    getDebugSnapshot,
    clear,
    dispose,
  };
}
