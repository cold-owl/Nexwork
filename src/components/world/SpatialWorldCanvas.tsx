import { memo, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTheme } from '../../app/ThemeContext';
import { useAuthUser } from '../../app/AuthContext';
import { useWorldCanvasPersonalization } from '../../app/PersonalizationContext';
import { useSpatial } from '../../app/SpatialContext';
import { useWorldCanvas } from '../../app/WorldContext';
import {
  canTriggerWorldClick,
  classifyWorldPointerDown,
  escapeArbiter,
  resolveWorldPointerGestureMode,
  type WorldPointerCameraMode,
  isPrimaryMouseButton,
} from '../../lib/inputArbitration';
import {
  getShortcutById,
  isShortcutTargetBlocked,
  matchShortcutEvent,
} from '../../lib/worldShortcutRegistry';
import {
  applyRenderedCameraPose,
  commitDesiredPose,
  composeRenderedPose,
  createCameraOrchestratorState,
  resolveActiveCameraTransitionOwner,
  resolveCameraPoseForMode,
  resolveEffectiveFov,
  resolveFirstPersonEyePose,
  resolveResizeCameraPolicy,
  resolveThirdPersonRigPose,
  stepCameraOrchestrator,
  type CameraPose,
  type CameraTransitionOwner,
} from '../../lib/cameraOrchestrator';
import {
  computeHorizontalForward,
  createCameraViewAngles,
  stepCameraViewAngles,
  type CameraViewAngles,
} from '../../lib/characterLocomotion';
import {
  canActivateRegistryEntry,
  getRegistryEntryById,
  resolveInteractionVisualState,
} from '../../lib/spatialInteractionRegistry';
import {
  WORLD_DEFAULT_FOV,
  WORLD_DISTRICTS,
  clampPanTarget,
  findNearestDistrict,
  getCameraPoseForDistrict,
  getDistrictById,
  type WorldDistrictId,
} from '../../lib/spatialWorld';
import { getChamberById } from '../../lib/academy';
import {
  getNearestProximityPrompt,
  type ProximityPromptTarget,
} from '../../lib/nocturneAssets';
import { NOCTURNE_LIGHTING_PRESETS } from '../../lib/nocturneArtDirection';
import { resolveBakedLightmapTier } from '../../lib/nocturneBakedLighting';
import {
  computeProjectSanctuaryLayout,
  getSanctuaryCameraPose,
  type SanctuaryZoneId,
} from '../../lib/projectSanctuary';
import {
  TASK_REGION_ORDER,
  getFocusedTaskCameraPose,
  getTaskCourtOverviewCameraPose,
  type TaskRegionId,
} from '../../lib/spatialTaskCourt';
import { createWorldAtmospherePalette } from './worldMaterials';
import type { WorldEntityMeta } from './worldBuilders';
import { createSpatialTaskCourtController } from './spatialTaskBuilders';
import { SpatialLiteWorldMap } from './SpatialLiteWorldMap';
import { disposeAll } from './engine/disposal';
import {
  collectRendererMetrics,
  computeAdaptivePixelRatio,
  computeGovernorResolutionScale,
  computeSnappedShadowCenter,
  resolveArchitecturalGlassTier,
  resolveArchitecturalPbrTextureSize,
  resolveRenderTierPath,
  resolveShadowExtentForTier,
  resolveWorldGraphicsPreset,
  shouldUpdateShadowMap,
} from './engine/renderProfile';
import { applyWorldLightingPreset } from './engine/worldLighting';
import {
  createWorldEnvCache,
  releaseCanvasPointerCaptureSafely,
  releaseCanvasPointerLockSafely,
  resolvePreferredWorldProfile,
  selectHardwareWorldProfile,
} from './engine/worldSceneLifecycle';
import { createWorldAssetPipeline } from './engine/worldAssetPipeline';
import {
  CIVIC_PLAZA_LAYOUT,
  civicPlazaLocalToWorld,
  getCivicPlazaFrame,
} from '../../lib/worldGeometryManifest';
import {
  loadDiscoveredStations,
  persistDiscoveredStation,
  resolveTransitArrivalPose,
} from './engine/worldTransitRuntime';
import {
  createHighlightController,
  intersectGroundPlaneAtClientPoint,
  pickAtlasBuildingAtClientPoint,
  pickBuildingInteractableAtClientPoint,
  pickSanctuaryEntityAtClientPoint,
} from './engine/worldInteraction';
import {
  createPortalCameraSnapshot,
  pushCameraHistoryEntry,
  type CameraHistoryEntry,
} from './engine/worldCamera';
import {
  FixedStepAccumulator,
  FrameIntervalRingBuffer,
  createCoalescedResizeController,
  createGpuFencePacer,
  shouldSuppressWorldLoop,
} from './engine/worldRendering';
import { NOCTURNE_SCROLL_EVENT } from '../../lib/nocturneEvents';
import {
  getWorldDisplayById,
  getWorldDisplayForRoom,
  getWorldDisplayForUrl,
} from '../../lib/worldDisplayRegistry';
import { worldDisplayController } from '../../lib/worldDisplayController';
import {
  portalTransitionController,
  type PortalCameraPose,
} from '../../lib/portalTransitionController';
import { ADAPTIVE_BREAKPOINTS, shouldSuspendWorldInput } from '../../lib/adaptiveWorkspace';
import {
  beginWorldPointer,
  cancelWorldPointer,
  createWorldInputState,
  endWorldPointer,
  getEffectiveMovementVector,
  invalidateWorldInput,
  isEditableElementTarget,
  isWorldMovementKey,
  pressWorldKey,
  releaseWorldKey,
  setVirtualMoveAxes,
  type WorldInputInvalidationReason,
} from '../../lib/worldInputState';
import {
  computeFallbackPortalRect,
  createEmptyProjectedRect,
  fillUnitFaceCorners,
  projectWorldCornersToScreenRect,
  type ProjectedRect,
  type Vec3Like,
} from '../../lib/portalProjection';
import {
  QUALITY_ORDER,
  QUALITY_PROFILES,
  WORLD_ENVELOPE,
  classifyGpuClass,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  selectNextQualityProfile,
  type MasterplanDistrictId,
  type QualityProfileId,
} from '../../lib/nocturneMasterplan';
import { safeDisposeResource } from './engine/assetLifecycle';
import {
  DISTRICT_ARCHITECTURE_SPECS,
  buildDistrictChoreographyPath,
  clampInsideInterior,
  easeArchitectural,
  getChoreographyPhase,
  sampleSplinePolyline,
  type ChoreographyState,
  type WorldChoreographyPath,
} from '../../lib/nocturneChoreography';
import type { StreamingSnapshot } from '../../lib/worldStreaming';
import { createNocturneMaterialLibrary } from './nocturneMaterials';
import { buildNocturneMasterplan } from './nocturneMasterplanBuilder';
import {
  PLAYER_EYE_HEIGHT_M,
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  VEHICLE_MAX_SPEED_MPS,
  VEHICLE_BOOST_SPEED_MPS,
  callElevatorToFloor,
  createInitialPlayerState,
  getSurfacePhysics,
  interpolatePlayerPhysicsState,
  isColliderActive,
  queryPhysicsWorldSolids,
  registerDynamicCollider,
  stepDoors,
  stepElevators,
  stepPlayerPhysics,
  unregisterDynamicCollider,
  type DoorState,
  type PlayerPhysicsState,
} from '../../lib/nocturnePhysics';
import {
  clampThirdPersonDistance,
  createInitialThirdPersonCameraState,
  isWalkingCameraMode,
  stepThirdPersonCamera,
} from '../../lib/thirdPersonCamera';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getBuildingExteriorExitSpawnWorld,
  getPlazaSpawnWorld,
  locatePlayerInWorld,
  type WorldBuildingInteractable,
} from '../../lib/nocturneBuildingSpecs';
import {
  getBuildingRoomCameraPose,
  getConcreteNavigationRoute,
  getEndpointRoomByRoomId,
} from '../../lib/nocturneEndpointRegistry';
import { resolveMasterplanDistrictForRoute } from '../../lib/nocturneNavigation';
import {
  buildAtlasToBuildingPath, buildReturnToAtlasPath, buildReturnToBuildingPath, buildRoomEntryPath,
  canTransitionAtlasState, getAtlasBuilding, getAtlasRoom, getBuildingExteriorPose, getCityAtlasDefaultPose,
  type AtlasCameraState, type AtlasTrajectory,
} from '../../lib/nocturneAtlas';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_HOVER_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_BOARD_TRANSIT_EVENT,
  NOCTURNE_CAMERA_PRESET_EVENT,
  NOCTURNE_CAMERA_STATE_EVENT,
  NOCTURNE_CHOREOGRAPHY_EXIT_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_ELEVATOR_COMMAND_EVENT,
  NOCTURNE_INTERACT_EVENT,
  NOCTURNE_JUMP_EVENT,
  NOCTURNE_DASH_EVENT,
  NOCTURNE_TRANSFORM_EVENT,
  NOCTURNE_FORM_STATE_EVENT,
  NOCTURNE_VEHICLE_BOOST_EVENT,
  NOCTURNE_AUDIO_PREFS_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_LOCAL_MOVE_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_START_ROAM_EVENT,
  NOCTURNE_OPEN_TERMINAL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_POINTER_LOCK_EVENT,
  NOCTURNE_POINTER_LOCK_STATE_EVENT,
  NOCTURNE_APPROACH_PARTICIPANT_EVENT,
  NOCTURNE_ENTER_CAFETERIA_EVENT,
  NOCTURNE_ENTER_PARK_EVENT,
  NOCTURNE_ENTER_THEATRE_EVENT,
  NOCTURNE_OPEN_COLLAB_EVENT,
  NOCTURNE_PROXIMITY_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_STREAMING_SNAPSHOT_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  NOCTURNE_TRANSIT_SKIP_EVENT,
  NOCTURNE_TRANSIT_STATUS_EVENT,
  NOCTURNE_VIRTUAL_MOVE_EVENT,
  NOCTURNE_WORLD_LEAVE_EVENT,
  NOCTURNE_PRESENCE_CORRECTION_EVENT,
  type ApproachParticipantEventDetail,
  type AtlasCommandDetail,
  type AtlasHoverPayload,
  type AtlasStateSnapshot,
  type CameraPresetCommandDetail,
  type CameraStateSnapshot,
  type ElevatorHudState,
  type LocalMoveEventDetail,
  type NearbyInteractableSnapshot,
  type NocturneOrientationSnapshot,
  type OpenCollabEventDetail,
  type PresenceCorrectionEventDetail,
  type SpatialInteractionStateSnapshot,
  type SpatialTransitionSnapshot,
  type TransitBoardRequest,
  type TransitJourneySnapshot,
  type TransitLiveStatusSnapshot,
} from '../../lib/nocturneEvents';
import {
  DRAFTWORK_CAFETERIA_ID,
  getCafeteriaInteractableSpec,
  getCafeteriaTableById,
  getDraftworkCafeteriaSpawnWorld,
  getDraftworkCafeteriaTableGatherPoseWorld,
} from '../../lib/draftworkCafeteria';
import {
  getDraftworkParkSpawnWorld,
  getParkInteractableSpec,
  parkPlazaLocalToWorld,
} from '../../lib/draftworkPark';
import {
  COMMUNITY_THEATRE_ROOM_ID,
  COMMUNITY_THEATRE_STAGE,
  getCommunityTheatreSpawnWorld,
} from '../../lib/communityTheatre';
import { resolvePhysicalWorldLocation } from '../../lib/worldLocationIdentity';
import {
  createInitialCharacterAnimState,
  resolveLocalPlayerPresentation,
  sanitizePlayerSpawnPose,
  stepCharacterAnimation,
  validatePlayerPosition,
  type PlayerPresentationState,
} from '../../lib/localPlayerCharacter';
import {
  createFallbackPlayerCharacter,
  createLocalPlayerCharacter,
  dedupeLocalPlayerMeshes,
  type LocalPlayerCharacterRig,
} from './localPlayerCharacterMesh';
import { createHoverVehicle } from './hoverVehicleMesh';
import {
  NocturneAudioEngine,
  loadAudioPrefs,
  normalizeAudioPrefs,
  type NocturneAudioPrefs,
} from '../../lib/nocturneAudio';
import {
  createFootstepCadenceState,
  stepFootstepCadence,
} from '../../lib/nocturneAudioModel';
import { EXISTING_COMMONS_PLAZA_FEATURES } from '../../lib/draftworkPark';
import { computeEnvironmentState } from '../../lib/nocturneLivingCity';
import {
  createInitialWorldTransformationState,
  getWorldTransformationTargetForm,
  requestWorldFormToggle,
  stepWorldTransformation,
} from '../../lib/worldTransformation';
import { createRemoteAvatarsLayer } from './remoteAvatarsLayer';
import {
  HOVER_VEHICLE_HALF_LENGTH_M,
  HOVER_VEHICLE_HALF_WIDTH_M,
  HOVER_VEHICLE_HEIGHT_M,
  createDynamicCollisionScratch,
  createDynamicCollisionStats,
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  solveDynamicCollisions,
  type DynamicEntity,
} from '../../lib/dynamicCollision';
import type { AvatarAppearance, VehicleAppearance } from '../../lib/nocturneCustomization';
import {
  buildCinematicRoomEntryToHudPath,
  buildPresetTransitionPath,
  buildRoomCameraPresets,
  resolveWorldCameraPreset,
  sampleFovCurve,
  type CinematicEntryPath,
  type PresetTransitionSpec,
  type RoomCameraPresetId,
} from '../../lib/nocturneCameraPresets';
import {
  MAGLEV_LINES,
  MAGLEV_STATIONS,
  PRT_POD_STOPS,
  appendTransitPhysics,
  applyPrtPodCollisionImpact,
  buildTransitJourney,
  createInitialMaglevTrains,
  createInitialPrtPods,
  createPrtPodSimulationScratch,
  getPrtPodDiagnostics,
  getPrtPodDynamicEntities,
  getStationByDistrict,
  getStationById,
  sampleTransitJourney,
  snapshotPrtPodRenderState,
  stepMaglevTrains,
  stepPrtPods,
  type ActiveTransitJourney,
  type PrtPodObstacle,
  type PrtPodStepContext,
} from '../../lib/nocturneTransit';

export {
  NOCTURNE_CHOREOGRAPHY_EXIT_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_ELEVATOR_COMMAND_EVENT,
  NOCTURNE_INTERACT_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_POINTER_LOCK_EVENT,
  NOCTURNE_POINTER_LOCK_STATE_EVENT,
  NOCTURNE_PROXIMITY_EVENT,
  NOCTURNE_STREAMING_SNAPSHOT_EVENT,
  NOCTURNE_VIRTUAL_MOVE_EVENT,
};

function SpatialWorldCanvas() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useTheme();
  const user = useAuthUser();
  const prefs = useWorldCanvasPersonalization();
  const { preference, detectedTier, tierConfig, capabilities, reportFrameTime, renderSettings, updateRenderSettings } = useSpatial();
  const {
    activeDistrict,
    viewMode,
    workspaceMode,
    panelOpen,
    hudHidden,
    flyToDistrict,
    worldReady,
    setWorldReady,
    setWorldFallback,
    setWorldError,
    worldRetrySeq,
    setHoveredEntity,
    projects,
    posts,
    cameraResetSeq,
    activeProjectTelemetry,
    selectedDiscoverSlug,
    lastWorldEvent,
    isProjectSanctuary,
    projectSanctuaryData,
    setSanctuarySelection,
    sanctuarySelection,
    sanctuaryEditing,
    sanctuaryLabelRefs,
    focusedTaskRegion,
    setFocusedTaskRegion,
    taskCourtFilter,
    taskRegionLabelRefs,
  } = useWorldCanvas();
  const [contextLost, setContextLost] = useState(false);

  const themeRef = useRef(theme);
  const authRef = useRef(user);
  const tierRef = useRef(tierConfig);
  const detectedTierRef = useRef(detectedTier);
  const preferenceRef = useRef(preference);
  const capsRef = useRef(capabilities);
  const settingsRef = useRef(renderSettings);
  const districtRef = useRef(activeDistrict);
  const viewModeRef = useRef(viewMode);
  const workspaceModeRef = useRef(workspaceMode);
  const panelOpenRef = useRef(panelOpen);
  const hudHiddenRef = useRef(hudHidden);
  const flyToRef = useRef(flyToDistrict);
  const reportFrameRef = useRef(reportFrameTime);
  const hoverCbRef = useRef(setHoveredEntity);
  const projectsRef = useRef(projects);
  const postsRef = useRef(posts);
  const telemetryRef = useRef(activeProjectTelemetry);
  const selectedDiscoverRef = useRef(selectedDiscoverSlug);
  const isSanctuaryRef = useRef(isProjectSanctuary);
  const sanctuaryDataRef = useRef(projectSanctuaryData);
  const sanctuarySelRef = useRef(sanctuarySelection);
  const sanctuaryEditRef = useRef(sanctuaryEditing);
  const focusedRegionRef = useRef(focusedTaskRegion);
  const taskFilterRef = useRef(taskCourtFilter);
  const onSanctuarySelectRef = useRef(setSanctuarySelection);
  const onFocusRegionRef = useRef(setFocusedTaskRegion);
  const requestRenderRef = useRef<() => void>(() => {});
  const snapTargetRef = useRef<() => void>(() => {});
  const rebuildDataRef = useRef<() => void>(() => {});
  const rebuildSanctuaryRef = useRef<() => void>(() => {});
  const rebuildInteractiveSanctuaryRef = useRef<() => void>(() => {});
  const highlightSanctuaryRef = useRef<() => void>(() => {});
  const highlightDiscoverRef = useRef<(slug: string | null) => void>(() => {});
  const triggerWorldEventRef = useRef<(type: string, targetId?: string) => void>(() => {});
  const applyThemeRef = useRef<(t: 'dark' | 'light') => void>(() => {});
  const applySettingsRef = useRef<() => void>(() => {});
  const applyAvatarColorRef = useRef<(hex: number) => void>(() => {});
  const applyAvatarAppearanceRef = useRef<(appearance: AvatarAppearance) => void>(() => {});
  const applyVehicleAppearanceRef = useRef<(appearance: VehicleAppearance) => void>(() => {});
  const invalidateInputRef = useRef<(reason: WorldInputInvalidationReason) => void>(() => {});
  const syncLoopSuspensionRef = useRef<() => void>(() => {});
  const avatarColorHexRef = useRef(prefs.avatarColorHex);
  const avatarAppearanceRef = useRef(prefs.avatarAppearance);
  const vehicleAppearanceRef = useRef(prefs.vehicleAppearance);
  const vehicleSpeedEffectsRef = useRef(prefs.vehicleSpeedEffects);
  const vehicleReducedMotionRef = useRef(
    prefs.reducedMotionOverride === 'reduced' ||
    (prefs.reducedMotionOverride === 'system' && capabilities.reducedMotion),
  );

  themeRef.current = theme;
  authRef.current = user;
  tierRef.current = tierConfig;
  detectedTierRef.current = detectedTier;
  preferenceRef.current = preference;
  capsRef.current = capabilities;
  settingsRef.current = renderSettings;
  avatarColorHexRef.current = prefs.avatarColorHex;
  avatarAppearanceRef.current = prefs.avatarAppearance;
  vehicleAppearanceRef.current = prefs.vehicleAppearance;
  vehicleSpeedEffectsRef.current = prefs.vehicleSpeedEffects;
  vehicleReducedMotionRef.current =
    prefs.reducedMotionOverride === 'reduced' ||
    (prefs.reducedMotionOverride === 'system' && capabilities.reducedMotion);
  districtRef.current = activeDistrict;
  viewModeRef.current = viewMode;
  workspaceModeRef.current = workspaceMode;
  panelOpenRef.current = panelOpen;
  hudHiddenRef.current = hudHidden;
  flyToRef.current = flyToDistrict;
  reportFrameRef.current = reportFrameTime;
  hoverCbRef.current = setHoveredEntity;
  projectsRef.current = projects;
  postsRef.current = posts;
  telemetryRef.current = activeProjectTelemetry;
  selectedDiscoverRef.current = selectedDiscoverSlug;
  isSanctuaryRef.current = isProjectSanctuary;
  sanctuaryDataRef.current = projectSanctuaryData;
  sanctuarySelRef.current = sanctuarySelection;
  sanctuaryEditRef.current = sanctuaryEditing;
  focusedRegionRef.current = focusedTaskRegion;
  taskFilterRef.current = taskCourtFilter;
  onSanctuarySelectRef.current = setSanctuarySelection;
  onFocusRegionRef.current = setFocusedTaskRegion;

  const shouldUseWebGL = tierConfig.useWebGL;

  useEffect(() => {
    setWorldFallback(!shouldUseWebGL || contextLost);
    if (!shouldUseWebGL) {
      setWorldError(null);
      setWorldReady(true);
    }
  }, [shouldUseWebGL, contextLost, setWorldFallback, setWorldReady, setWorldError]);

  useEffect(() => {
    if (worldRetrySeq > 0) {
      setContextLost(false);
    }
  }, [worldRetrySeq]);

  useEffect(() => {
    applyThemeRef.current(theme);
    requestRenderRef.current();
  }, [theme]);

  useEffect(() => {
    applySettingsRef.current();
    requestRenderRef.current();
  }, [renderSettings, preference, detectedTier, tierConfig, capabilities]);

  useEffect(() => {
    applyAvatarColorRef.current(prefs.avatarColorHex);
    requestRenderRef.current();
  }, [prefs.avatarColorHex]);

  useEffect(() => {
    applyAvatarAppearanceRef.current(prefs.avatarAppearance);
    requestRenderRef.current();
  }, [prefs.avatarAppearance]);

  useEffect(() => {
    applyVehicleAppearanceRef.current(prefs.vehicleAppearance);
    requestRenderRef.current();
  }, [prefs.vehicleAppearance]);

  useEffect(() => {
    rebuildInteractiveSanctuaryRef.current();
    requestRenderRef.current();
  }, [projectSanctuaryData]);

  const prevRouteInvalidationKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const nextKey = `${activeDistrict}|${viewMode}|${projectSanctuaryData?.slug ?? ''}`;
    if (prevRouteInvalidationKeyRef.current !== null && prevRouteInvalidationKeyRef.current !== nextKey) {
      invalidateInputRef.current('route-change');
    }
    prevRouteInvalidationKeyRef.current = nextKey;
  }, [activeDistrict, viewMode, projectSanctuaryData?.slug]);

  useEffect(() => {
    snapTargetRef.current();
    requestRenderRef.current();
  }, [
    activeDistrict,
    viewMode,
    workspaceMode,
    panelOpen,
    cameraResetSeq,
    isProjectSanctuary,
    projectSanctuaryData?.slug,
    sanctuarySelection.zone,
    sanctuarySelection.entityType,
    sanctuarySelection.entityId,
    sanctuaryEditing,
    focusedTaskRegion,
    activeProjectTelemetry?.activeTab,
  ]);

  useEffect(() => {
    rebuildDataRef.current();
    requestRenderRef.current();
  }, [projects, posts]);

  useEffect(() => {
    if (projectSanctuaryData) return;
    rebuildSanctuaryRef.current();
    requestRenderRef.current();
  }, [activeProjectTelemetry, projectSanctuaryData]);

  useEffect(() => {
    highlightSanctuaryRef.current();
    requestRenderRef.current();
  }, [sanctuarySelection, focusedTaskRegion, taskCourtFilter, theme]);

  useEffect(() => {
    highlightDiscoverRef.current(selectedDiscoverSlug);
    requestRenderRef.current();
  }, [selectedDiscoverSlug]);

  useEffect(() => {
    if (!lastWorldEvent) return;
    triggerWorldEventRef.current(lastWorldEvent.type, lastWorldEvent.targetId);
    requestRenderRef.current();
  }, [lastWorldEvent]);

  useEffect(() => {
    if (!shouldUseWebGL) return;
    const container = mountRef.current;
    if (!container) return;

    const isSw = capsRef.current.isSoftwareGl;
    const initialTier = tierRef.current;
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSw && initialTier.antialias,
        powerPreference: isSw ? 'default' : 'high-performance',
        alpha: false,
      });
    } catch {
      setContextLost(true);
      setWorldFallback(true);
      setWorldError('WebGL could not start on this device. Interactive 2D map is active.');
      return;
    }

    const dpr = isSw ? 1 : Math.min(window.devicePixelRatio || 1, initialTier.maxPixelRatio);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.setAttribute('data-testid', 'draftwork-world-canvas');
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = NOCTURNE_LIGHTING_PRESETS[settingsRef.current.timeOfDay].exposure;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.enabled = false;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Audio remains opt-in. Saved preferences are loaded here, but the AudioContext
    // is only resumed/created from a real user gesture or the explicit settings toggle.
    let worldAudioPrefs: NocturneAudioPrefs = loadAudioPrefs();
    const worldAudio = new NocturneAudioEngine(worldAudioPrefs);
    let worldAudioStarted = false;
    const activateWorldAudioFromGesture = () => {
      if (!worldAudioPrefs.enabled) return;
      if (!worldAudioStarted) {
        // setPrefs reports whether the browser successfully created the context.
        // Keep this false on unsupported browsers so a later gesture can retry.
        worldAudioStarted = worldAudio.setPrefs(worldAudioPrefs);
      } else {
        worldAudio.setWorldActive(true);
      }
    };
    const onAudioPrefs = (event: Event) => {
      const detail = (event as CustomEvent<NocturneAudioPrefs>).detail;
      if (!detail) return;
      worldAudioPrefs = normalizeAudioPrefs(detail);
      worldAudioStarted = worldAudioPrefs.enabled ? worldAudio.setPrefs(worldAudioPrefs) : false;
      if (!worldAudioPrefs.enabled) {
        worldAudio.setPrefs(worldAudioPrefs);
      }
      worldAudio.setWorldActive(worldAudioPrefs.enabled && !document.hidden);
    };
    window.addEventListener(NOCTURNE_AUDIO_PREFS_EVENT, onAudioPrefs);
    // Start/resume audio from the first real interaction anywhere in the world
    // shell, not only pointer events that happen to land directly on the canvas.
    window.addEventListener('pointerdown', activateWorldAudioFromGesture);
    window.addEventListener('keydown', activateWorldAudioFromGesture);

    const commonsAudioBuilding = MEGABUILDING_SPECS.find((building) => building.districtId === 'commons');
    const audioFountainPositions = commonsAudioBuilding
      ? ([-18, 18] as const).map((poolSide) =>
          parkPlazaLocalToWorld(
            commonsAudioBuilding.worldCenterX,
            commonsAudioBuilding.worldCenterZ,
            poolSide,
            25,
          ),
        )
      : [];
    const audioVegetationPositions = commonsAudioBuilding
      ? [
          parkPlazaLocalToWorld(
            commonsAudioBuilding.worldCenterX,
            commonsAudioBuilding.worldCenterZ,
            0,
            26,
          ),
          ...EXISTING_COMMONS_PLAZA_FEATURES.planters.map((planter) =>
            parkPlazaLocalToWorld(
              commonsAudioBuilding.worldCenterX,
              commonsAudioBuilding.worldCenterZ,
              planter.x,
              planter.z,
            ),
          ),
        ]
      : [];
    const audioCameraForwardVec = new THREE.Vector3();

    const scene = new THREE.Scene();
    // Next-gen sci-fi atmospheric sky & perspective fog synced directly to canonical preset
    const initTod = settingsRef.current.timeOfDay;
    const initPreset = NOCTURNE_LIGHTING_PRESETS[initTod];
    scene.background = new THREE.Color(initPreset.backgroundHex);
    scene.fog = new THREE.FogExp2(initPreset.fogHex, initPreset.fogDensity);

    // Far plane 7,800 m encompasses full 6,000 x 6,000 m megacity & distant ridges
    const camera = new THREE.PerspectiveCamera(WORLD_DEFAULT_FOV, width / height, 0.65, 7800);
    const initialMobile = width < 960;
    const initialAtlasPose = viewModeRef.current === 'overview'
      ? getCityAtlasDefaultPose({ isMobile: initialMobile })
      : null;
    const initPose = initialAtlasPose ?? getCameraPoseForDistrict(districtRef.current, {
      isMobile: initialMobile,
      viewMode: viewModeRef.current,
      workspaceMode: workspaceModeRef.current,
      panelOpen: panelOpenRef.current,
      activeTab: telemetryRef.current?.activeTab,
    });
    const baseCameraPos = new THREE.Vector3(initPose.position.x, initPose.position.y, initPose.position.z);
    const currentTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    const desiredPos = new THREE.Vector3(initPose.position.x, initPose.position.y, initPose.position.z);
    const desiredTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    let flightTotalDist = 0;
    let targetFov = initialAtlasPose?.fov ?? WORLD_DEFAULT_FOV;
    let lastViewMode: typeof viewModeRef.current = viewModeRef.current;
    let preOverviewDistrict: WorldDistrictId | null = null;
    let preOverviewPos: THREE.Vector3 | null = null;
    let preOverviewTarget: THREE.Vector3 | null = null;

    // Single authoritative camera orchestrator separating desired, interpolated, and rendered pose
    const cameraOrch = createCameraOrchestratorState(
      settingsRef.current.cameraMode,
      {
        position: { x: initPose.position.x, y: initPose.position.y, z: initPose.position.z },
        target: { x: initPose.target.x, y: initPose.target.y, z: initPose.target.z },
        fov: targetFov,
        source: initialAtlasPose ? 'atlas-overview' : 'orbit-state',
      },
      camera.aspect,
    );
    const syncOrchToVectors = () => {
      desiredPos.set(cameraOrch.desired.position.x, cameraOrch.desired.position.y, cameraOrch.desired.position.z);
      desiredTarget.set(cameraOrch.desired.target.x, cameraOrch.desired.target.y, cameraOrch.desired.target.z);
      baseCameraPos.set(
        cameraOrch.interpolated.position.x,
        cameraOrch.interpolated.position.y,
        cameraOrch.interpolated.position.z,
      );
      currentTarget.set(
        cameraOrch.interpolated.target.x,
        cameraOrch.interpolated.target.y,
        cameraOrch.interpolated.target.z,
      );
      flightTotalDist = cameraOrch.flightTotalDist;
    };
    const commitCameraToThree = (options?: {
      quaternionOverride?: boolean;
      forceProjectionUpdate?: boolean;
    }) => {
      const useQuat = Boolean(options?.quaternionOverride ?? cameraOrch.quaternionOverride);
      if (useQuat) {
        cameraOrch.rendered.quaternion = {
          x: camera.quaternion.x,
          y: camera.quaternion.y,
          z: camera.quaternion.z,
          w: camera.quaternion.w,
        };
      }
      applyRenderedCameraPose(camera, cameraOrch.rendered, {
        quaternionOverride: useQuat,
        forceProjectionUpdate: options?.forceProjectionUpdate,
      });
    };
    const commitPoseIntent = (
      pose: CameraPose,
      options?: {
        snap?: boolean;
        quaternionOverride?: boolean;
        trackFlight?: boolean;
        commitNow?: boolean;
        forceProjectionUpdate?: boolean;
      },
    ) => {
      cameraOrch.mode = settingsRef.current.cameraMode;
      commitDesiredPose(cameraOrch, pose, options);
      targetFov = pose.fov;
      syncOrchToVectors();
      if (options?.snap || options?.commitNow) {
        composeRenderedPose(cameraOrch, {
          aspect: camera.aspect,
          idleParallaxEnabled: false,
          quaternionOverride: options?.quaternionOverride,
        });
        if (options?.commitNow) {
          commitCameraToThree({
            quaternionOverride: options?.quaternionOverride,
            forceProjectionUpdate: options?.forceProjectionUpdate,
          });
        }
      }
    };
    commitCameraToThree({ forceProjectionUpdate: true });

    const isDarkInit = themeRef.current === 'dark';
    const envCache = createWorldEnvCache(renderer);
    let envTargetTod: 'day' | 'evening' | 'night' = initTod;
    scene.environment = envCache.getOrBuild(initTod).texture;
    scene.environmentIntensity = initPreset.environmentIntensity;

    // Unified cinematic PBR 3-point lighting driven by NOCTURNE_LIGHTING_PRESETS
    const hemi = new THREE.HemisphereLight(
      initPreset.hemiSkyHex,
      initPreset.hemiGroundHex,
      initPreset.hemiIntensity,
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(initPreset.keyLightHex, initPreset.keyLightIntensity);
    const keyLightOffset = new THREE.Vector3(
      initPreset.keyLightPos[0],
      initPreset.keyLightPos[1],
      initPreset.keyLightPos[2],
    );
    keyLight.position.copy(keyLightOffset);
    let activeShadowExtent = 0;
    let lastShadowCenterX = Number.NaN;
    let lastShadowCenterZ = Number.NaN;
    let shadowDirty = true;
    let framesSinceShadowUpdate = 0;
    let shadowUpdates = 0;
    let shadowSkipped = 0;
    let governorCooldownFrames = 0;
    let governorDowngrades = 0;
    let governorUpgrades = 0;
    let governorResolutionSteps = 0;
    const syncShadowFrustumCenter = (targetX: number, targetZ: number, force = false) => {
      if (!keyLight.castShadow || activeShadowMapSize <= 0 || activeShadowExtent <= 0) return;
      const snapped = computeSnappedShadowCenter({
        targetX,
        targetZ,
        shadowExtent: activeShadowExtent,
        shadowMapSize: activeShadowMapSize,
      });
      if (!force && snapped.x === lastShadowCenterX && snapped.z === lastShadowCenterZ) return;
      lastShadowCenterX = snapped.x;
      lastShadowCenterZ = snapped.z;
      keyLight.target.position.set(snapped.x, 0, snapped.z);
      keyLight.position.set(
        snapped.x + keyLightOffset.x,
        keyLightOffset.y,
        snapped.z + keyLightOffset.z,
      );
      keyLight.target.updateMatrixWorld();
      keyLight.shadow.camera.updateMatrixWorld();
      shadowDirty = true;
    };
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      const mapSize = initialTier.tier === 'full' ? 2048 : 1024;
      keyLight.shadow.mapSize.set(mapSize, mapSize);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 220;
      const d = 76;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.00035;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight.target);
    scene.add(keyLight);

    // Cool metallic architectural fill preventing crushed shadows
    const fillLight = new THREE.DirectionalLight(initPreset.fillLightHex, initPreset.fillLightIntensity);
    fillLight.position.set(-48, 28, 32);
    scene.add(fillLight);

    // Crisp cyan/blue rim light separating glass skyscrapers from atmospheric haze
    const rimLight = new THREE.DirectionalLight(initPreset.rimLightHex, initPreset.rimLightIntensity);
    rimLight.position.set(-40, 34, -44);
    scene.add(rimLight);

    // Restrained active-zone accent point light highlighting the current landmark
    const hubPoint = new THREE.PointLight(
      initTod === 'night' ? 0x9b5de5 : initTod === 'evening' ? 0xb86de8 : 0x56d0ff,
      initPreset.hubPointIntensity,
      64,
      1.55,
    );
    hubPoint.position.set(0, 11.2, 5.5);
    scene.add(hubPoint);

    // Subtle cursor-reactive violet neon pool over the arrival plaza at night
    const cursorLight = new THREE.PointLight(isDarkInit ? 0x8b5cf6 : 0x5cc4f5, 0, 22, 1.8);
    cursorLight.position.set(0, 2.4, 0);
    scene.add(cursorLight);

    // Strictly bounded pool of 4 zero-shadow localized purple neon spill lights near key landmarks
    const neonSpillAnchors: ReadonlyArray<readonly [number, number, number, number]> = [
      [0, 32, 34, 90],     // Central Nexus crown & plaza spill
      [188, 28, -96, 85],  // Project District skybridge atrium spill
      [-188, 28, -96, 85], // Observatory halo deck spill
      [0, 26, -196, 88],   // Frontier / northern gateway spill
    ];
    const neonSpillLights: THREE.PointLight[] = neonSpillAnchors.map(([x, y, z, dist], idx) => {
      const l = new THREE.PointLight(
        idx % 2 === 0 ? 0x7c3aed : 0xa855f7,
        initTod === 'night' ? 28 : initTod === 'evening' ? 14 : 0,
        dist,
        1.6,
      );
      l.name = `nocturne-neon-spill-${idx}`;
      l.position.set(x, y, z);
      scene.add(l);
      return l;
    });
    const targetNeonSpillBaseIntensities = neonSpillLights.map((l) => l.intensity);
    const computeNeonSpillTarget = (idx: number, base: number, camX: number, camY: number, camZ: number): number => {
      if (base <= 0) return 0;
      const [ax, ay, az, dist] = neonSpillAnchors[idx];
      const d = Math.hypot(camX - ax, camY - ay, camZ - az);
      const inner = dist * 0.9;
      const outer = dist * 2.4;
      if (d <= inner) return base;
      if (d >= outer) return 0;
      const t = (d - inner) / Math.max(1, outer - inner);
      return base * (1 - t * t * (3 - 2 * t));
    };

    let targetHubIntensity = initPreset.hubPointIntensity;
    let targetRimIntensity = initPreset.rimLightIntensity;

    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 1;
    const palette = createWorldAtmospherePalette(themeRef.current);
    // Standalone atmospheric sky dome only — zero legacy sculpture meshes or unused PBR maps are built.
    const skyDomeGeo = new THREE.SphereGeometry(4600, 32, 24);
    const skyDomeMesh = new THREE.Mesh(skyDomeGeo, palette.skyMaterial);
    skyDomeMesh.name = 'nocturne-standalone-sky-dome';
    scene.add(skyDomeMesh);

    const initialGpuClass = classifyGpuClass(capsRef.current.rendererName, isSw);
    const selectCurrentHardwareWorldProfile = (): QualityProfileId =>
      selectHardwareWorldProfile(capsRef.current);
    const initialQualityProfileId: QualityProfileId = selectHardwareWorldProfile({
      ...capsRef.current,
      isSoftwareGl: isSw,
    });
    const resolvePreferredWorldProfileLocal = (autoProfile: QualityProfileId): QualityProfileId =>
      resolvePreferredWorldProfile({
        autoProfile,
        preference: preferenceRef.current,
        deviceTier: tierRef.current.tier,
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
      });
    const initialWorldQualityProfileId = resolvePreferredWorldProfileLocal(initialQualityProfileId);

    // Mount the continuous 6,000 × 6,000 m NOCTURNE megacity with 9 REAL enclosed megabuildings
    const initialGraphicsPreset = resolveWorldGraphicsPreset({
      qualityProfileId: initialWorldQualityProfileId,
      isSoftwareGl: isSw,
    });
    const architecturalPbrTextureSize = resolveArchitecturalPbrTextureSize({
      qualityProfileId: initialWorldQualityProfileId,
      isSoftwareGl: isSw,
    });
    const architecturalGlassTier = resolveArchitecturalGlassTier({
      qualityProfileId: initialWorldQualityProfileId,
      isSoftwareGl: isSw,
    });
    const masterplanMats = createNocturneMaterialLibrary(
      Math.min(maxAniso, initialGraphicsPreset.maxAnisotropyCap),
      {
        pbrTextureSize: architecturalPbrTextureSize,
        glassTier: architecturalGlassTier,
      },
    );
    masterplanMats.applyTimeOfDay(initTod);
    // Build single-source-of-truth physics world & interactable registry for all 9 buildings + physical transit network
    // before masterplan construction so tree-density tier switches sync trunk colliders automatically.
    const { physicsWorld, interactables: worldInteractables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, worldInteractables);
    const interactablesById = new Map<string, WorldBuildingInteractable>();
    for (const item of worldInteractables) {
      interactablesById.set(item.id, item);
    }

    const masterplan = buildNocturneMasterplan(masterplanMats, {
      initialProfileId: initialWorldQualityProfileId,
      skipInitialInterior: viewModeRef.current === 'overview',
      physicsWorld,
    });
    scene.add(masterplan.root);

    // Unified local-only asset pipeline (GLB/Meshopt/Draco/KTX2/PNG/HDR + LRU cache + procedural fallback)
    const assetPipeline = createWorldAssetPipeline({
      renderer,
      maxAnisotropy: maxAniso,
      initialProfileId: initialWorldQualityProfileId,
    });
    // Lifecycle flags hoisted above synchronous asset-pipeline callbacks to avoid TDZ errors
    let disposed = false;
    let glLost = false;
    let needsRender = true;
    let scheduleTickImpl: (() => void) | null = null;
    const scheduleTick = () => {
      if (disposed || glLost) return;
      scheduleTickImpl?.();
    };
    const textureSetBinding = assetPipeline.bindTextureSets(
      masterplanMats as unknown as Record<string, unknown>,
      {
        onApplied: () => {
          if (disposed) return;
          needsRender = true;
          scheduleTick();
        },
      },
    );
    void textureSetBinding.syncForProfile(initialWorldQualityProfileId);

    // Signature-gated baked static lightmap loader (never reloads on adaptive DPR/resolution changes)
    let activeBakedTier: 'high' | 'low' | 'procedural' | null = null;
    let pendingBakedTier: 'high' | 'low' | 'procedural' | null = null;
    let bakedLightmapEpoch = 0;
    let bakedLightmapLoadFailures = 0;
    let heldBakedAssetIds: string[] = [];

    const releaseHeldBakedAssets = (ids: string[]) => {
      for (const id of ids) {
        assetPipeline.releaseAsset(id);
      }
    };

    const syncBakedLightmapsForProfile = (profileId: QualityProfileId) => {
      const sel = resolveBakedLightmapTier(profileId);
      if (sel.resolutionTier === activeBakedTier || sel.resolutionTier === pendingBakedTier) {
        return;
      }
      bakedLightmapEpoch += 1;
      const reqEpoch = bakedLightmapEpoch;

      if (!sel.useExternal || !sel.groundLightmapAssetId || !sel.groundAoAssetId || !sel.facadeLightmapAssetId) {
        pendingBakedTier = null;
        const prevIds = heldBakedAssetIds;
        heldBakedAssetIds = [];
        activeBakedTier = 'procedural';
        masterplanMats.applyBakedLightmaps({ tier: 'procedural' });
        releaseHeldBakedAssets(prevIds);
        needsRender = true;
        scheduleTick();
        return;
      }

      pendingBakedTier = sel.resolutionTier;
      const reqIds = [
        sel.groundLightmapAssetId,
        sel.groundAoAssetId,
        sel.facadeLightmapAssetId,
      ] as const;

      void Promise.all([
        assetPipeline.loadAsset(reqIds[0], { retain: true }),
        assetPipeline.loadAsset(reqIds[1], { retain: true }),
        assetPipeline.loadAsset(reqIds[2], { retain: true }),
      ])
        .then(([groundLightRes, groundAoRes, facadeLightRes]) => {
          const allOk =
            groundLightRes.ok &&
            groundAoRes.ok &&
            facadeLightRes.ok &&
            groundLightRes.payload.texture &&
            groundAoRes.payload.texture &&
            facadeLightRes.payload.texture;

          if (disposed || reqEpoch !== bakedLightmapEpoch) {
            if (groundLightRes.ok) assetPipeline.releaseAsset(reqIds[0]);
            if (groundAoRes.ok) assetPipeline.releaseAsset(reqIds[1]);
            if (facadeLightRes.ok) assetPipeline.releaseAsset(reqIds[2]);
            return;
          }

          pendingBakedTier = null;
          if (!allOk) {
            bakedLightmapLoadFailures += 1;
            if (groundLightRes.ok) assetPipeline.releaseAsset(reqIds[0]);
            if (groundAoRes.ok) assetPipeline.releaseAsset(reqIds[1]);
            if (facadeLightRes.ok) assetPipeline.releaseAsset(reqIds[2]);
            return;
          }

          const prevIds = heldBakedAssetIds;
          heldBakedAssetIds = [...reqIds];
          activeBakedTier = sel.resolutionTier;
          masterplanMats.applyBakedLightmaps({
            groundLightMap: groundLightRes.payload.texture,
            groundAoMap: groundAoRes.payload.texture,
            facadeLightMap: facadeLightRes.payload.texture,
            tier: sel.resolutionTier,
          });
          releaseHeldBakedAssets(prevIds);
          needsRender = true;
          scheduleTick();
        })
        .catch(() => {
          if (!disposed && reqEpoch === bakedLightmapEpoch) {
            pendingBakedTier = null;
            bakedLightmapLoadFailures += 1;
          }
        });
    };
    syncBakedLightmapsForProfile(initialWorldQualityProfileId);

    (window as unknown as Record<string, unknown>).__draftworkAssetPipeline = () =>
      assetPipeline.getSnapshot();
    const localAssetAnchorGroup = new THREE.Group();
    localAssetAnchorGroup.name = 'draftwork-local-asset-anchors';
    scene.add(localAssetAnchorGroup);
    let lastPreloadedDistrictId: MasterplanDistrictId | null = null;
    let lastPreloadQueueKey = '';

    const districtAssetMounts: Partial<Record<MasterplanDistrictId, {
      assetId: string;
      plazaX: number;
      plazaZ: number;
      surfaceY: number;
    }>> = {
      'project-district': {
        assetId: 'model:prop-workstation-console',
        plazaX: 36,
        plazaZ: 25,
        surfaceY: 0.15,
      },
      archive: {
        assetId: 'model:landmark-archive-monolith',
        plazaX: 36,
        plazaZ: 25,
        surfaceY: 0.15,
      },
      observatory: {
        assetId: 'model:landmark-observatory-orrery',
        plazaX: 36,
        plazaZ: 25,
        surfaceY: 0.15,
      },
      commons: {
        assetId: 'model:prop-lounge-planter',
        plazaX: 34.5,
        plazaZ: 40.5,
        surfaceY: 0.15,
      },
      'the-academy': {
        assetId: 'model:prop-lounge-planter',
        plazaX: 36,
        plazaZ: 25,
        surfaceY: 0.15,
      },
    };
    let activeDistrictAssetKey: string | null = null;
    let activeDistrictAssetId: string | null = null;
    let activeDistrictAssetRoot: THREE.Group | null = null;
    let activeDistrictColliderId: string | null = null;
    let pendingDistrictAssetKey: string | null = null;
    let attemptedDistrictAssetKey: string | null = null;
    let districtAssetRequestEpoch = 0;

    const registerObjectBoxCollider = (colliderId: string, obj: THREE.Object3D, category: 'furniture' | 'pillar' = 'furniture'): void => {
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      if (box.isEmpty()) return;
      const minX = box.min.x;
      const maxX = box.max.x;
      const minY = Math.max(0, box.min.y);
      const maxY = box.max.y;
      const minZ = box.min.z;
      const maxZ = box.max.z;
      if (
        !Number.isFinite(minX) || !Number.isFinite(maxX) ||
        !Number.isFinite(minY) || !Number.isFinite(maxY) ||
        !Number.isFinite(minZ) || !Number.isFinite(maxZ) ||
        minX >= maxX || minY >= maxY || minZ >= maxZ
      ) return;
      registerDynamicCollider(physicsWorld, {
        id: colliderId,
        kind: 'aabb',
        collider: {
          id: colliderId,
          category,
          role: 'solid',
          minX,
          maxX,
          minY,
          maxY,
          minZ,
          maxZ,
        },
      });
    };

    let districtAssetAttachCount = 0;
    let districtAssetDetachCount = 0;
    let districtAssetLoadFailureCount = 0;
    let districtAssetStaleDropCount = 0;
    const blinkDiagEvents: Array<{ t: number; kind: string; detail: string }> = [];
    const pushBlinkEvent = (kind: string, detail: string) => {
      if (blinkDiagEvents.length >= 64) blinkDiagEvents.shift();
      blinkDiagEvents.push({ t: Math.round(performance.now()), kind, detail });
    };

    const detachActiveDistrictAsset = (reason: string): void => {
      if (!activeDistrictAssetRoot && !activeDistrictColliderId && !activeDistrictAssetId) return;
      const prevRoot = activeDistrictAssetRoot;
      const prevColliderId = activeDistrictColliderId;
      const prevAssetId = activeDistrictAssetId;
      const prevKey = activeDistrictAssetKey;
      activeDistrictAssetRoot = null;
      activeDistrictColliderId = null;
      activeDistrictAssetId = null;
      activeDistrictAssetKey = null;
      if (prevRoot) {
        localAssetAnchorGroup.remove(prevRoot);
        districtAssetDetachCount += 1;
      }
      if (prevColliderId) {
        unregisterDynamicCollider(physicsWorld, prevColliderId);
      }
      if (prevAssetId) {
        assetPipeline.releaseAsset(prevAssetId);
      }
      pushBlinkEvent('asset-detach', `${prevKey ?? prevAssetId ?? 'none'}:${reason}`);
    };

    const updateActiveDistrictAsset = (districtId: MasterplanDistrictId | null): void => {
      const mount = districtId ? districtAssetMounts[districtId] : undefined;
      const nextKey = mount && districtId ? `${districtId}:${mount.assetId}` : null;
      const attemptKey = nextKey ? `${nextKey}:${currentQualityProfile}` : null;
      if (
        nextKey === activeDistrictAssetKey ||
        nextKey === pendingDistrictAssetKey ||
        attemptKey === attemptedDistrictAssetKey
      ) return;

      districtAssetRequestEpoch += 1;
      const requestEpoch = districtAssetRequestEpoch;
      pendingDistrictAssetKey = null;

      // Only clear immediately when moving to a district with no mounted GLB asset.
      // When switching to or reloading a mounted asset, keep the current valid mesh
      // and collider mounted until the replacement finishes loading and swaps atomically.
      if (!mount || !districtId) {
        attemptedDistrictAssetKey = null;
        detachActiveDistrictAsset('no-mount');
        return;
      }

      pendingDistrictAssetKey = nextKey;
      const requestProfile = currentQualityProfile;
      const requestAttemptKey = `${nextKey}:${requestProfile}`;

      void assetPipeline.loadAsset(mount.assetId, { retain: true }).then((result) => {
        // A faster navigation may supersede this load. Release its reference rather
        // than attaching an old district's model to the new district.
        if (
          disposed ||
          requestEpoch !== districtAssetRequestEpoch ||
          pendingDistrictAssetKey !== nextKey
        ) {
          districtAssetStaleDropCount += 1;
          pushBlinkEvent('asset-stale-drop', requestAttemptKey);
          if (result.ok) assetPipeline.releaseAsset(mount.assetId);
          return;
        }

        pendingDistrictAssetKey = null;
        attemptedDistrictAssetKey = requestAttemptKey;
        if (!result.ok || !result.payload.object) {
          districtAssetLoadFailureCount += 1;
          pushBlinkEvent('asset-load-fail', `${requestAttemptKey}:${result.ok ? 'empty' : result.reason}`);
          return;
        }

        const building = MEGABUILDING_SPECS.find((spec) => spec.districtId === districtId);
        if (!building) {
          districtAssetLoadFailureCount += 1;
          assetPipeline.releaseAsset(mount.assetId);
          return;
        }

        // Stage replacement mesh and collider metadata before detaching the previous asset.
        const position = civicPlazaLocalToWorld(
          building,
          mount.plazaX,
          mount.plazaZ,
          mount.surfaceY,
        );
        const root = result.payload.object;
        root.name = `district-asset-${districtId}`;
        root.position.set(position.x, position.y, position.z);
        root.rotation.y =
          building.entranceSide === 'north' ? Math.PI :
          building.entranceSide === 'east' ? Math.PI * 0.5 :
          building.entranceSide === 'west' ? -Math.PI * 0.5 : 0;
        root.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });

        const prevRoot = activeDistrictAssetRoot;
        const prevColliderId = activeDistrictColliderId;
        const prevAssetId = activeDistrictAssetId;
        const prevKey = activeDistrictAssetKey;
        const colliderId = `dynamic:district-asset:${districtId}`;

        // Attach replacement and register its collider atomically (replacing same ID in place).
        localAssetAnchorGroup.add(root);
        registerObjectBoxCollider(colliderId, root, 'furniture');

        activeDistrictColliderId = colliderId;
        activeDistrictAssetKey = nextKey;
        activeDistrictAssetId = mount.assetId;
        activeDistrictAssetRoot = root;
        districtAssetAttachCount += 1;

        // Remove previous model, collider (if different ID), and ref ONLY after replacement is live.
        if (prevRoot && prevRoot !== root) {
          localAssetAnchorGroup.remove(prevRoot);
          districtAssetDetachCount += 1;
        }
        if (prevColliderId && prevColliderId !== colliderId) {
          unregisterDynamicCollider(physicsWorld, prevColliderId);
        }
        if (prevAssetId) {
          assetPipeline.releaseAsset(prevAssetId);
        }
        pushBlinkEvent(
          prevKey ? 'asset-swap' : 'asset-attach',
          `${prevKey ?? 'none'}->${nextKey}`,
        );

        needsRender = true;
        scheduleTick();
      });
    };

    // PMREM environment reflections are generated procedurally per time-of-day mood
    // via buildWorldEnvTarget(renderer, tod) so Day, Evening, and Night stay synchronized.

    // Mount sculpted local GLB landmark & wayfinding kiosk on unobstructed Central Nexus plaza spots
    const nexusSpec = MEGABUILDING_SPECS.find((b) => b.districtId === 'central-nexus');
    if (nexusSpec) {
      void assetPipeline.loadAsset('model:landmark-nexus-waystone', { retain: true }).then((res) => {
        if (disposed || !res.ok || !res.payload.object) return;
        const pos = civicPlazaLocalToWorld(nexusSpec, -36, 25, 0.14);
        const clone = res.payload.object;
        clone.position.set(pos.x, pos.y, pos.z);
        clone.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        localAssetAnchorGroup.add(clone);
        registerObjectBoxCollider('dynamic:central-nexus:waystone', clone, 'pillar');
        needsRender = true;
        scheduleTick();
      });
      void assetPipeline.loadAsset('model:prop-transit-kiosk', { retain: true }).then((res) => {
        if (disposed || !res.ok || !res.payload.object) return;
        const pos = civicPlazaLocalToWorld(nexusSpec, 13.2, 39.2, 0.06);
        const kiosk = res.payload.object;
        kiosk.position.set(pos.x, pos.y, pos.z);
        kiosk.rotation.y = Math.PI;
        localAssetAnchorGroup.add(kiosk);
        registerObjectBoxCollider('dynamic:central-nexus:transit-kiosk', kiosk, 'furniture');
        needsRender = true;
        scheduleTick();
      });
    }

    // Lazy route-based asset preloading for initial route
    void assetPipeline.preloadForRoute(
      window.location.pathname,
      resolveMasterplanDistrictForRoute(window.location.pathname, window.location.search),
    );

    // Live physical transit simulation state (4 articulated maglev trains, 7 PRT pods, active journey & discovered stations)
    const maglevTrains = createInitialMaglevTrains();
    const prtPods = createInitialPrtPods();
    snapshotPrtPodRenderState(prtPods);
    masterplan.syncTransit(maglevTrains, prtPods, 0, 1);
    let lastTransitRenderSyncAtMs = 0;
    let transitRenderSyncHz = 0;
    let lastPrtInterpolationAlpha = 1;
    let lastPrtNearbyIds: string[] = [];
    const activePrtContactIds = new Set<string>();
    let activeTransitJourney: ActiveTransitJourney | null = null;
    const discoveredStations = loadDiscoveredStations();
    const markStationDiscovered = (stationId: string) => {
      persistDiscoveredStation(discoveredStations, stationId);
    };
    let transitReturnCameraMode: 'orbit' | 'first-person' | 'third-person' | null = null;
    const startTransitJourney = (req: TransitBoardRequest) => {
      const j = buildTransitJourney(req.mode, req.fromStationId, req.toStationId);
      if (!j) return;
      activeTransitJourney = j;
      markStationDiscovered(req.fromStationId);
      if (transitReturnCameraMode === null) {
        transitReturnCameraMode = settingsRef.current.cameraMode;
      }
      settingsRef.current = { ...settingsRef.current, cameraMode: 'first-person' };
      updateRenderSettings({ cameraMode: 'first-person' });
      window.dispatchEvent(
        new CustomEvent<TransitJourneySnapshot>(NOCTURNE_TRANSIT_JOURNEY_EVENT, {
          detail: {
            active: true,
            mode: j.mode,
            lineName: j.lineName,
            fromName: j.fromName,
            toName: j.toName,
            toStationId: j.toStationId,
            progress: 0,
            etaSec: Math.ceil(j.durationSec),
          },
        }),
      );
      needsRender = true;
      scheduleTick();
    };
    const finishTransitJourney = (outcome: 'complete' | 'cancel') => {
      if (!activeTransitJourney) return;
      const j = activeTransitJourney;
      if (outcome === 'complete') {
        worldAudio.playCue('station-chime');
        markStationDiscovered(j.toStationId);
      }
      activeTransitJourney = null;
      const restoreMode: 'orbit' | 'first-person' | 'third-person' =
        transitReturnCameraMode === 'first-person' ? 'first-person' : 'third-person';
      transitReturnCameraMode = null;
      settingsRef.current = { ...settingsRef.current, cameraMode: restoreMode };
      cameraOrch.mode = restoreMode;
      if (restoreMode !== 'first-person') {
        isFirstPersonEyeCamActive = false;
      }
      updateRenderSettings({ cameraMode: restoreMode });
      if (outcome === 'complete') {
        const arrivalPose = resolveTransitArrivalPose(j);
        if (arrivalPose) {
          const safeArrival = sanitizePlayerSpawnPose(arrivalPose, initPlazaSpawn);
          resetWorldFormForArrival();
          playerState = createInitialPlayerState(safeArrival.x, safeArrival.y, safeArrival.z, safeArrival.yaw);
          previousPlayerPhysicsState = playerState;
          syncCameraViewToPlayer();
          commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
        }
      } else {
        // Ensure a cancelled or interrupted transit never leaves an invalid pose or stale interpolation.
        const safeCurrent = sanitizePlayerSpawnPose(playerState, initPlazaSpawn);
        if (!validatePlayerPosition(playerState).valid) {
          playerState = createInitialPlayerState(safeCurrent.x, safeCurrent.y, safeCurrent.z, safeCurrent.yaw);
        }
        previousPlayerPhysicsState = playerState;
        syncCameraViewToPlayer();
        commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
      }
      window.dispatchEvent(
        new CustomEvent<TransitJourneySnapshot>(NOCTURNE_TRANSIT_JOURNEY_EVENT, {
          detail: {
            active: false,
            mode: j.mode,
            lineName: j.lineName,
            fromName: j.fromName,
            toName: j.toName,
            toStationId: j.toStationId,
            progress: outcome === 'complete' ? 1 : 0,
            etaSec: 0,
          },
        }),
      );
      if (!glLost) {
        syncLocalCharacter(0, playerState);
      } else {
        updateLocalCharacterVisibility();
      }
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };
    const completeTransitJourney = () => finishTransitJourney('complete');
    const cancelTransitJourney = () => finishTransitJourney('cancel');

    // Physical human-scale player capsule spawned cleanly on the active route's civic plaza
    const initRouteDistrict = resolveMasterplanDistrictForRoute(
      window.location.pathname,
      window.location.search,
    );
    const initPlazaSpawn = sanitizePlayerSpawnPose(getPlazaSpawnWorld(initRouteDistrict));
    let playerState: PlayerPhysicsState = createInitialPlayerState(
      initPlazaSpawn.x,
      initPlazaSpawn.y,
      initPlazaSpawn.z,
      initPlazaSpawn.yaw,
    );
    // Previous fixed-step state is used for presentation interpolation only.
    let previousPlayerPhysicsState: PlayerPhysicsState = playerState;
    let playerInitialized = true;
    let playerPresentationState: PlayerPresentationState = 'initializing';
    let playerPresentationReason = 'initializing';
    let playerVisualFailed = false;
    let playerVisualInitError: string | null = null;
    let fullRigInitialized = false;
    let fallbackInitialized = false;
    let fallbackInitError: string | null = null;
    const inspectRigMeshes = (root: THREE.Object3D) => {
      root.updateWorldMatrix(true, true);
      let childMeshCount = 0;
      let visibleMeshCount = 0;
      let validGeometryCount = 0;
      let missingVertexColorCount = 0;
      root.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        childMeshCount += 1;
        let ancestorsVisible = true;
        let cur: THREE.Object3D | null = mesh;
        while (cur) {
          if (!cur.visible) {
            ancestorsVisible = false;
            break;
          }
          cur = cur.parent;
        }
        if (ancestorsVisible) visibleMeshCount += 1;
        const posAttr = mesh.geometry?.getAttribute?.('position');
        if (posAttr && posAttr.count > 0) {
          validGeometryCount += 1;
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat && (mat as THREE.Material).vertexColors && !mesh.geometry?.getAttribute?.('color')) {
            missingVertexColorCount += 1;
            break;
          }
        }
      });
      const wp = new THREE.Vector3();
      const ws = new THREE.Vector3();
      root.getWorldPosition(wp);
      root.getWorldScale(ws);
      return {
        childMeshCount,
        visibleMeshCount,
        validGeometryCount,
        missingVertexColorCount,
        worldPosition: {
          x: Math.round(wp.x * 1000) / 1000,
          y: Math.round(wp.y * 1000) / 1000,
          z: Math.round(wp.z * 1000) / 1000,
        },
        worldScale: {
          x: Math.round(ws.x * 1000) / 1000,
          y: Math.round(ws.y * 1000) / 1000,
          z: Math.round(ws.z * 1000) / 1000,
        },
      };
    };
    const dashDiagnostics = {
      activationCount: 0,
      rejectionCount: 0,
      lastActivatedAtMs: null as number | null,
      lastRejectionReason: null as string | null,
    };
    let worldFormState = createInitialWorldTransformationState();
    let transformationProgress = 0;
    let localCharacter: LocalPlayerCharacterRig;
    try {
      const candidate = createLocalPlayerCharacter({
        coatColorHex: avatarColorHexRef.current,
        appearance: avatarAppearanceRef.current,
        castShadow: renderer.shadowMap.enabled,
      });
      const stats = inspectRigMeshes(candidate.root);
      if (
        stats.childMeshCount === 0 ||
        stats.validGeometryCount === 0 ||
        stats.visibleMeshCount === 0 ||
        stats.missingVertexColorCount > 0
      ) {
        candidate.dispose();
        throw new Error(
          `Invalid full avatar rig (meshes=${stats.childMeshCount}, visibleMeshes=${stats.visibleMeshCount}, validGeo=${stats.validGeometryCount}, missingVertexColors=${stats.missingVertexColorCount})`,
        );
      }
      localCharacter = candidate;
      fullRigInitialized = true;
    } catch (err) {
      playerVisualFailed = true;
      playerVisualInitError = err instanceof Error ? err.message : String(err);
      console.error('[NOCTURNE] Local player character rig initialization failed:', err);
      const fb = createFallbackPlayerCharacter({
        coatColorHex: avatarColorHexRef.current,
        appearance: avatarAppearanceRef.current,
      });
      const fbStats = inspectRigMeshes(fb.root);
      if (fbStats.childMeshCount > 0 && fbStats.validGeometryCount > 0 && fbStats.missingVertexColorCount === 0) {
        fallbackInitialized = true;
      } else {
        fallbackInitError = `Invalid fallback avatar rig (meshes=${fbStats.childMeshCount}, validGeo=${fbStats.validGeometryCount}, missingVertexColors=${fbStats.missingVertexColorCount})`;
        console.error('[NOCTURNE] Fallback player character rig validation failed:', fallbackInitError);
      }
      localCharacter = fb;
    }
    localCharacter.root.position.set(playerState.x, playerState.y, playerState.z);
    localCharacter.root.rotation.y = playerState.yaw;
    dedupeLocalPlayerMeshes(scene, localCharacter.root);
    const hoverVehicle = createHoverVehicle();
    hoverVehicle.setAppearance(vehicleAppearanceRef.current);
    hoverVehicle.setVisible(false);
    scene.add(hoverVehicle.root);
    const resetWorldFormForArrival = () => {
      // Venue entry, transit arrival, and participant approach are character-scale
      // destinations. Restore the same player to character form before placing them.
      worldFormState = createInitialWorldTransformationState();
      transformationProgress = 0;
      hoverVehicle.setTransition(null, null);
      hoverVehicle.setFirstPersonMode(false);
      hoverVehicle.setVisible(false);
      inputState.vehicleBoostActive = false;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_FORM_STATE_EVENT, {
          detail: { form: 'character', transitioning: false },
        }),
      );
    };
    const remoteAvatars = createRemoteAvatarsLayer({
      getSelfUserId: () => (authRef.current?.id != null ? String(authRef.current.id) : null),
      onSync: () => {
        needsRender = true;
        scheduleTick();
      },
    });
    scene.add(remoteAvatars.root);
    let serverClockOffsetMs = 0;
    let networkCorrectionCount = 0;
    const dynamicCollisionStats = createDynamicCollisionStats();
    const dynamicCollisionScratch = createDynamicCollisionScratch();
    const prtSimScratch = createPrtPodSimulationScratch();
    const prtContextPeds: PrtPodObstacle[] = [];
    const prtContextVehs: PrtPodObstacle[] = [];
    const prtRemotePedPool: PrtPodObstacle[] = [];
    const prtRemoteVehPool: PrtPodObstacle[] = [];
    const prtRemotePedsCache: PrtPodObstacle[] = [];
    const prtRemoteVehsCache: PrtPodObstacle[] = [];
    const prtContextRemoteScratch: DynamicEntity[] = [];
    const prtLocalPedObstacle: PrtPodObstacle = {
      id: 'local-player',
      x: 0,
      y: 0,
      z: 0,
      radiusM: PLAYER_RADIUS_M,
      heightM: PLAYER_HEIGHT_M,
      roomScope: 'exterior',
    };
    const prtLocalVehObstacle: PrtPodObstacle = {
      id: 'local-player',
      x: 0,
      y: 0,
      z: 0,
      radiusM: Math.hypot(HOVER_VEHICLE_HALF_WIDTH_M, HOVER_VEHICLE_HALF_LENGTH_M),
      halfWidthM: HOVER_VEHICLE_HALF_WIDTH_M,
      halfLengthM: HOVER_VEHICLE_HALF_LENGTH_M,
      heightM: HOVER_VEHICLE_HEIGHT_M,
      roomScope: 'exterior',
    };
    const prtStepContextScratch: PrtPodStepContext = {
      pedestrians: prtContextPeds,
      vehicles: prtContextVehs,
      world: physicsWorld,
      scratch: prtSimScratch,
    };
    const dynamicRemoteScratch: DynamicEntity[] = [];
    const dynamicPrtScratch: DynamicEntity[] = [];
    const dynamicSolverInput: DynamicEntity[] = [];
    const stepContactPodIds = new Set<string>();
    const worldPerf = {
      fixedStepCatchupCount: 0,
      totalFixedSteps: 0,
      totalMaglevSteps: 0,
      lastMainThreadUpdateMs: 0,
      avgMainThreadUpdateMs: 0,
      mainThreadSampleCount: 0,
      lastWorldUpdateMs: 0,
      lastRenderSyncMs: 0,
      lastStreamingUpdateMs: 0,
    };
    const buildPrtPodStepContext = (
      existingLocalLoc?: ReturnType<typeof locatePlayerInWorld>,
      reuseRemotes = false,
    ): PrtPodStepContext => {
      if (!reuseRemotes) {
        prtRemotePedsCache.length = 0;
        prtRemoteVehsCache.length = 0;
        const remoteEntities = remoteAvatars.getDynamicEntities(
          playerState.x,
          playerState.z,
          180,
          prtContextRemoteScratch,
        );
        let pedIdx = 0;
        let vehIdx = 0;
        for (let i = 0; i < remoteEntities.length; i++) {
          const re = remoteEntities[i];
          if (re.roomScope !== 'exterior') continue;
          if (re.kind === 'player-vehicle') {
            let slot = prtRemoteVehPool[vehIdx];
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
              prtRemoteVehPool.push(slot);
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
            prtRemoteVehsCache.push(slot);
            vehIdx += 1;
          } else if (re.kind === 'player-ped') {
            let slot = prtRemotePedPool[pedIdx];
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
              prtRemotePedPool.push(slot);
            } else {
              slot.id = re.id;
              slot.x = re.x;
              slot.y = re.y;
              slot.z = re.z;
              slot.radiusM = re.radiusM;
              slot.heightM = re.heightM;
              slot.roomScope = 'exterior';
            }
            prtRemotePedsCache.push(slot);
            pedIdx += 1;
          }
        }
      }

      prtContextPeds.length = 0;
      prtContextVehs.length = 0;
      const localLoc = existingLocalLoc ?? locatePlayerInWorld(playerState.x, playerState.y, playerState.z);
      const localRoomScope =
        localLoc.insideBuilding && localLoc.roomId ? localLoc.roomId : 'exterior';
      if (localRoomScope === 'exterior') {
        if (worldFormState.form === 'vehicle' && !worldFormState.transition) {
          prtLocalVehObstacle.x = playerState.x;
          prtLocalVehObstacle.y = playerState.y;
          prtLocalVehObstacle.z = playerState.z;
          prtContextVehs.push(prtLocalVehObstacle);
        } else {
          prtLocalPedObstacle.x = playerState.x;
          prtLocalPedObstacle.y = playerState.y;
          prtLocalPedObstacle.z = playerState.z;
          prtContextPeds.push(prtLocalPedObstacle);
        }
      }
      for (let i = 0; i < prtRemotePedsCache.length; i++) {
        prtContextPeds.push(prtRemotePedsCache[i]);
      }
      for (let i = 0; i < prtRemoteVehsCache.length; i++) {
        prtContextVehs.push(prtRemoteVehsCache[i]);
      }
      return prtStepContextScratch;
    };
    const onServerClock = (ev: Event) => {
      const d = (ev as CustomEvent<{ offsetMs?: number }>).detail;
      if (d && typeof d.offsetMs === 'number' && Number.isFinite(d.offsetMs)) {
        serverClockOffsetMs = d.offsetMs;
      }
    };
    const onPresenceCorrection = (ev: Event) => {
      const d = (ev as CustomEvent<PresenceCorrectionEventDetail>).detail;
      if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.z)) return;
      networkCorrectionCount += 1;
      playerState = {
        ...playerState,
        x: d.x,
        y: d.y,
        z: d.z,
        yaw: Number.isFinite(d.yaw) ? d.yaw : playerState.yaw,
        vx: 0,
        vy: 0,
        vz: 0,
        speedMps: 0,
      };
      previousPlayerPhysicsState = playerState;
      needsRender = true;
    };
    window.addEventListener('nocturne:server-clock', onServerClock);
    window.addEventListener(NOCTURNE_PRESENCE_CORRECTION_EVENT, onPresenceCorrection);
    let characterAnim = createInitialCharacterAnimState();
    const footstepCadenceState = createFootstepCadenceState();
    let audioPreviousGrounded = playerState.grounded;
    let audioPreviousVy = 0;
    let audioPreviousVehicleSpeedMps = 0;
    const elevatorsPreviouslyMoving = new Set<string>();
    let vehicleAudioAccumulatorSec = 0;
    let environmentAudioAccumulatorSec = 0;
    let previousVehicleAudioActive = false;
    let isFirstPersonEyeCamActive = false;
    let isThirdPersonActive = false;
    const cameraDoorMap = new Map<string, DoorState>();
    let cameraDoorSource: DoorState[] | null = null;
    const syncCameraDoorMap = () => {
      // Door state mutates in place. Only rebuild the camera lookup when the
      // source registry changes, not on each third-person follow step.
      if (cameraDoorSource === physicsWorld.doors && cameraDoorMap.size === physicsWorld.doors.length) return;
      cameraDoorSource = physicsWorld.doors;
      cameraDoorMap.clear();
      for (const door of physicsWorld.doors) cameraDoorMap.set(door.id, door);
    };
    const isCameraColliderSolid = (c: (typeof physicsWorld.colliders)[number]) => {
      if (c.category === 'curb' || c.category === 'railing' || c.category === 'water') return false;
      return isColliderActive(c, cameraDoorMap);
    };
    syncCameraDoorMap();
    let cameraView: CameraViewAngles = createCameraViewAngles(playerState.yaw, playerState.pitch);
    const syncCameraViewToPlayer = () => {
      cameraView = createCameraViewAngles(playerState.yaw, playerState.pitch);
    };
    let thirdPersonState = createInitialThirdPersonCameraState(
      { ...playerState, yaw: cameraView.azimuthRad, pitch: cameraView.elevationRad },
      settingsRef.current.thirdPersonDistanceM,
      physicsWorld.colliders,
      { doorMap: cameraDoorMap, isColliderSolid: isCameraColliderSolid },
    );
    const commitPlayerModePose = (opts?: {
      splitDesktop?: boolean;
      insideDisplayRoom?: boolean;
      hudFov?: number | null;
      firstPersonFov?: number;
      snap?: boolean;
      commitNow?: boolean;
      forceThirdPersonSnap?: boolean;
      trackFlight?: boolean;
      syncView?: boolean;
    }) => {
      if (opts?.syncView || opts?.forceThirdPersonSnap) {
        syncCameraViewToPlayer();
      }
      if (settingsRef.current.cameraMode === 'third-person' && opts?.forceThirdPersonSnap !== false) {
        syncCameraDoorMap();
        thirdPersonState = createInitialThirdPersonCameraState(
          { ...playerState, yaw: cameraView.azimuthRad, pitch: cameraView.elevationRad },
          settingsRef.current.thirdPersonDistanceM,
          physicsWorld.colliders,
          { doorMap: cameraDoorMap, isColliderSolid: isCameraColliderSolid },
        );
      }
      const modePose = resolveCameraPoseForMode({
        mode: settingsRef.current.cameraMode,
        player: playerState,
        thirdPersonRig: thirdPersonState,
        eyeHeightM: worldFormState.form === 'vehicle' ? 1.18 : PLAYER_EYE_HEIGHT_M,
        defaultOrbitFov: WORLD_DEFAULT_FOV,
        splitDesktop: opts?.splitDesktop,
        insideDisplayRoom: opts?.insideDisplayRoom,
        hudFov: opts?.hudFov,
        firstPersonFov: opts?.firstPersonFov,
      });
      commitPoseIntent(modePose, {
        snap: opts?.snap,
        commitNow: opts?.commitNow,
        trackFlight: opts?.trackFlight,
      });
    };
    applyAvatarColorRef.current = (hex: number) => {
      localCharacter.setCoatColor(hex);
    };
    applyAvatarAppearanceRef.current = (appearance: AvatarAppearance) => {
      localCharacter.setAppearance(appearance);
    };
    applyVehicleAppearanceRef.current = (appearance: VehicleAppearance) => {
      hoverVehicle.setAppearance(appearance);
    };
    const lastPlayerDiagAttrs = new Map<string, string>();
    const setPlayerDiagAttr = (name: string, value: string) => {
      if (lastPlayerDiagAttrs.get(name) === value) return;
      lastPlayerDiagAttrs.set(name, value);
      container.setAttribute(name, value);
    };
    const updateLocalCharacterVisibility = () => {
      if (settingsRef.current.cameraMode !== 'first-person') {
        isFirstPersonEyeCamActive = false;
      }
      const posValidation = validatePlayerPosition(playerState);
      if (!posValidation.valid) {
        const safe = sanitizePlayerSpawnPose(null, initPlazaSpawn);
        playerState = createInitialPlayerState(safe.x, safe.y, safe.z, safe.yaw);
        previousPlayerPhysicsState = playerState;
        syncCameraViewToPlayer();
      }
      const visualAttached = localCharacter.root.parent === scene;
      if (!visualAttached) {
        dedupeLocalPlayerMeshes(scene, localCharacter.root);
      }
      const rawCamDistM = Math.hypot(
        camera.position.x - playerState.x,
        camera.position.y - (playerState.y + PLAYER_EYE_HEIGHT_M),
        camera.position.z - playerState.z,
      );
      const camDistM = isThirdPersonActive ? thirdPersonState.currentDistanceM : rawCamDistM;
      const inSanctuaryOverview =
        isSanctuaryRef.current &&
        viewModeRef.current === 'district' &&
        cachedSanctuaryLayout !== null;
      const targetForm = getWorldTransformationTargetForm(worldFormState);
      const vehicleMix = worldFormState.transition
        ? (worldFormState.transition.direction === 'to-vehicle' ? transformationProgress : 1 - transformationProgress)
        : targetForm === 'vehicle' ? 1 : 0;
      const characterMix = 1 - vehicleMix;
      const presentation = resolveLocalPlayerPresentation({
        cameraMode: settingsRef.current.cameraMode,
        initialized: playerInitialized,
        visualAttached: localCharacter.root.parent === scene,
        visualFailed: playerVisualFailed,
        recovering: glLost,
        positionValid: validatePlayerPosition(playerState).valid,
        isFirstPersonEyeCamera: isFirstPersonEyeCamActive,
        cameraDistanceM: camDistM,
        activeTransitJourney: Boolean(activeTransitJourney),
        inSanctuaryOverview,
      });
      playerPresentationState = presentation.presentationState;
      playerPresentationReason = presentation.reason;
      const charVisible = characterMix >= 0.5 && presentation.visible;
      localCharacter.setVisible(charVisible);
      hoverVehicle.setTransition(
        worldFormState.transition ? transformationProgress : null,
        worldFormState.transition?.direction ?? null,
      );
      // Never hide all visual evidence of the vehicle: first-person driving swaps to
      // the cockpit/hood rig while third-person renders the full exterior hover coupe.
      hoverVehicle.setVisible(Boolean(worldFormState.transition) || vehicleMix >= 0.5);
      hoverVehicle.setFirstPersonMode(isFirstPersonEyeCamActive && (worldFormState.form === 'vehicle' || Boolean(worldFormState.transition)));
      hoverVehicle.setBodyVisible(!isFirstPersonEyeCamActive);

      setPlayerDiagAttr('data-player-initialized', playerInitialized ? 'true' : 'false');
      setPlayerDiagAttr('data-player-visual-attached', localCharacter.root.parent === scene ? 'true' : 'false');
      setPlayerDiagAttr('data-player-visual-visible', charVisible ? 'true' : 'false');
      setPlayerDiagAttr('data-player-position-valid', validatePlayerPosition(playerState).valid ? 'true' : 'false');
      setPlayerDiagAttr('data-player-camera-mode', settingsRef.current.cameraMode);
      setPlayerDiagAttr('data-player-form', worldFormState.form);
      setPlayerDiagAttr('data-player-presentation-state', playerPresentationState);
    };
    let previousCharacterAnimYaw = playerState.yaw;
    const syncLocalCharacter = (
      dtSec: number,
      renderState: PlayerPhysicsState = playerState,
    ) => {
      // Resolve visibility first. Hidden character/vehicle rigs should not perform
      // procedural animation, material updates, or transform uploads every frame.
      updateLocalCharacterVisibility();
      const characterVisualActive = localCharacter.root.visible;
      const vehicleVisualActive =
        Boolean(worldFormState.transition) ||
        worldFormState.form === 'vehicle';

      const safeRenderState = validatePlayerPosition(renderState).valid ? renderState : playerState;
      localCharacter.root.position.set(safeRenderState.x, safeRenderState.y, safeRenderState.z);
      localCharacter.root.rotation.y = safeRenderState.yaw;
      const yawDeltaRaw = safeRenderState.yaw - previousCharacterAnimYaw;
      const yawDelta = ((yawDeltaRaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const turnRateRadS = dtSec > 1e-4 && Math.abs(yawDelta) < 0.45 ? yawDelta / dtSec : 0;
      previousCharacterAnimYaw = safeRenderState.yaw;
      if (characterVisualActive) {
        const next = stepCharacterAnimation(
          characterAnim,
          {
            speedMps: safeRenderState.speedMps,
            isRunning: safeRenderState.isRunning,
            grounded: safeRenderState.grounded,
            verticalVelocityMps: safeRenderState.vy,
            isDashing: safeRenderState.dashRemainingSec > 0,
            isSprinting: safeRenderState.isRunning && safeRenderState.speedMps >= 7.0,
            turnRateRadS,
            reducedMotion: capsRef.current.reducedMotion,
          },
          dtSec,
        );
        characterAnim = next.state;
        localCharacter.applyPose(next.pose);
      }

      const forward = computeHorizontalForward(safeRenderState.yaw);
      const rightX = -forward.z;
      const rightZ = forward.x;
      const lateralSpeed = safeRenderState.vx * rightX + safeRenderState.vz * rightZ;
      const vehicleAudioActive = worldFormState.form === 'vehicle' && !worldFormState.transition;

      // Keep the synthesized propulsion tone smooth at 10 Hz, and update
      // immediately when changing between character and vehicle forms.
      const vehicleMoveVecForAudio = vehicleAudioActive
        ? getEffectiveMovementVector(inputState, {
            suspended: isWorldInputSuspended() || Boolean(worldFormState.transition),
          })
        : null;
      const signedForwardSpeedForAudio =
        safeRenderState.vx * forward.x + safeRenderState.vz * forward.z;
      const vehicleBoostForAudio =
        vehicleAudioActive &&
        Boolean(
          inputState.vehicleBoostActive ||
            vehicleMoveVecForAudio?.holdingSprint ||
            safeRenderState.speedMps > VEHICLE_MAX_SPEED_MPS + 0.5,
        );
      const vehicleBrakingForAudio =
        vehicleAudioActive &&
        Boolean(vehicleMoveVecForAudio && vehicleMoveVecForAudio.moveZ < -0.05 && signedForwardSpeedForAudio > 0.5);
      const vehicleReversingForAudio =
        vehicleAudioActive && signedForwardSpeedForAudio < -0.25;

      vehicleAudioAccumulatorSec += dtSec;
      if (
        worldAudioPrefs.enabled &&
        (vehicleAudioActive !== previousVehicleAudioActive || vehicleAudioAccumulatorSec >= 0.1)
      ) {
        const audioDt = Math.max(0.016, vehicleAudioAccumulatorSec);
        const accelMps2 = vehicleAudioActive
          ? (safeRenderState.speedMps - audioPreviousVehicleSpeedMps) / audioDt
          : 0;
        audioPreviousVehicleSpeedMps = vehicleAudioActive ? safeRenderState.speedMps : 0;
        vehicleAudioAccumulatorSec %= 0.1;
        worldAudio.updateVehicleState({
          active: vehicleAudioActive,
          speedMps: safeRenderState.speedMps,
          signedForwardSpeedMps: signedForwardSpeedForAudio,
          lateralSpeedMps: lateralSpeed,
          accelMps2,
          boost: vehicleBoostForAudio,
          braking: vehicleBrakingForAudio,
          reversing: vehicleReversingForAudio,
          reducedMotion: vehicleReducedMotionRef.current,
        });
      }
      previousVehicleAudioActive = vehicleAudioActive;

      if (!vehicleAudioActive && playerState.grounded && !audioPreviousGrounded) {
        worldAudio.playCue('land', {
          impactSpeedMps: Math.abs(audioPreviousVy),
        });
      }
      audioPreviousGrounded = playerState.grounded;
      audioPreviousVy = playerState.vy;

      const stepOut = stepFootstepCadence(footstepCadenceState, {
        dtSec,
        grounded: playerState.grounded,
        speedMps: playerState.speedMps,
        running: Boolean(playerState.isRunning && playerState.speedMps >= 5.2),
        inVehicle: vehicleAudioActive,
        transforming: Boolean(worldFormState.transition),
        dashing: playerState.dashRemainingSec > 0,
        ridingTransitOrElevator: Boolean(playerState.ridingElevatorId || activeTransitJourney),
      });
      if (stepOut.playStep) {
        worldAudio.playCue('footstep', {
          footstepClass: getSurfacePhysics(playerState.groundSurface).footstepClass,
          running: Boolean(playerState.isRunning && playerState.speedMps >= 5.2),
          speedMps: playerState.speedMps,
          variation: stepOut.variation,
          insideBuilding: Boolean(activeInteriorDistrictId),
          districtId: activeInteriorDistrictId,
        });
      } else if (stepOut.playStop) {
        worldAudio.playCue('footstep-stop');
      }

      // Spatial ambience changes slowly relative to physics. Four updates per
      // second are sufficient for distance attenuation and avoid scanning all
      // stations/fountains/pods on every animation frame.
      environmentAudioAccumulatorSec += dtSec;
      if (worldAudioPrefs.enabled && environmentAudioAccumulatorSec >= 0.25) {
        environmentAudioAccumulatorSec %= 0.25;
        const environmentDistrict = activeMasterplanDistrictId ?? 'central-nexus';
        const insideBuilding = Boolean(activeInteriorDistrictId);
        camera.getWorldDirection(audioCameraForwardVec);
        const listenerX = camera.position.x;
        const listenerY = camera.position.y;
        const listenerZ = camera.position.z;

        let nearestTransitDistM = Number.POSITIVE_INFINITY;
        let nearestTransitPosition: {
          x: number;
          y?: number;
          z: number;
          speedMps?: number;
          vx?: number;
          vz?: number;
        } | null = null;
        for (const train of maglevTrains) {
          const distance = Math.hypot(train.x - listenerX, train.z - listenerZ);
          if (distance < nearestTransitDistM) {
            nearestTransitDistM = distance;
            nearestTransitPosition = {
              x: train.x,
              y: train.y,
              z: train.z,
              speedMps: train.speedMps,
              vx: Math.sin(train.yaw) * train.speedMps,
              vz: Math.cos(train.yaw) * train.speedMps,
            };
          }
        }
        for (const station of MAGLEV_STATIONS) {
          const distance = Math.hypot(station.x - listenerX, station.z - listenerZ);
          if (distance < nearestTransitDistM) {
            nearestTransitDistM = distance;
            nearestTransitPosition = { x: station.x, y: 6.5, z: station.z };
          }
        }

        let nearestPodDistM = Number.POSITIVE_INFINITY;
        let nearestPodPosition: {
          x: number;
          y?: number;
          z: number;
          speedMps?: number;
          vx?: number;
          vz?: number;
        } | null = null;
        for (const pod of prtPods) {
          const distance = Math.hypot(pod.x - listenerX, pod.z - listenerZ);
          if (distance < nearestPodDistM) {
            nearestPodDistM = distance;
            nearestPodPosition = {
              x: pod.x,
              y: pod.y + 1.2,
              z: pod.z,
              speedMps: pod.speedMps,
              vx: pod.vx ?? Math.sin(pod.yaw) * pod.speedMps,
              vz: pod.vz ?? Math.cos(pod.yaw) * pod.speedMps,
            };
          }
        }
        for (const stop of PRT_POD_STOPS) {
          const distance = Math.hypot(stop.x - listenerX, stop.z - listenerZ);
          if (distance < nearestTransitDistM) {
            nearestTransitDistM = distance;
          }
        }

        let nearestFountainDistM = Number.POSITIVE_INFINITY;
        let nearestFountainPosition: { x: number; y?: number; z: number } | null = null;
        for (const poolWorld of audioFountainPositions) {
          const distance = Math.hypot(poolWorld.x - listenerX, poolWorld.z - listenerZ);
          if (distance < nearestFountainDistM) {
            nearestFountainDistM = distance;
            nearestFountainPosition = { x: poolWorld.x, y: 0.8, z: poolWorld.z };
          }
        }

        let nearestVegDistM = Number.POSITIVE_INFINITY;
        let nearestVegPosition: { x: number; y?: number; z: number } | null = null;
        for (const vegWorld of audioVegetationPositions) {
          const distance = Math.hypot(vegWorld.x - listenerX, vegWorld.z - listenerZ);
          if (distance < nearestVegDistM) {
            nearestVegDistM = distance;
            nearestVegPosition = { x: vegWorld.x, y: 4.0, z: vegWorld.z };
          }
        }
        const vegetationProximity = Number.isFinite(nearestVegDistM)
          ? Math.max(0, Math.min(1, 1 - (nearestVegDistM - 14) / 86))
          : 0;
        const trafficProximity = Number.isFinite(nearestTransitDistM)
          ? Math.max(0, Math.min(1, 1 - (nearestTransitDistM - 18) / 160))
          : 0;

        worldAudio.updateEnvironment(
          computeEnvironmentState({
            timeOfDay: settingsRef.current.timeOfDay,
            playerDistrictId: environmentDistrict,
            insideBuilding,
            crowdDensity: settingsRef.current.crowdDensity,
            nearestTransitDistM,
            nearestFountainDistM,
            ambientMotion: settingsRef.current.ambientMotion,
          }),
          {
            listener: {
              x: listenerX,
              y: listenerY,
              z: listenerZ,
              yaw: playerState.yaw,
              forwardX: audioCameraForwardVec.x,
              forwardY: audioCameraForwardVec.y,
              forwardZ: audioCameraForwardVec.z,
            },
            nearestTransit: nearestTransitPosition,
            nearestWater: nearestFountainPosition,
            nearestPod: nearestPodPosition,
            nearestVegetation: nearestVegPosition,
            vegetationProximity,
            trafficProximity,
            interiorDistrictId: activeInteriorDistrictId,
            playerSpeedMps: playerState.speedMps,
          },
        );
      }

      if (vehicleVisualActive) {
        const vehicleMoveVec = vehicleMoveVecForAudio ?? getEffectiveMovementVector(inputState, {
          suspended: isWorldInputSuspended() || Boolean(worldFormState.transition),
        });
        const vehicleBoostLive = vehicleBoostForAudio;
        const signedForwardSpeed = signedForwardSpeedForAudio;
        // Align hover-car visual base to authoritative raised promenade/apron/road surface height (zero physics change).
        let vehicleVisualY = safeRenderState.y;
        if (safeRenderState.y < 0.08) {
          let surfaceTopY = 0.02; // roadAsphalt top (-0.46 + 0.96 * 0.5)
          const { apron, promenade } = CIVIC_PLAZA_LAYOUT;
          const promHalfW = promenade.w * 0.5;
          const promHalfD = promenade.d * 0.5;
          const apronHalfD = apron.depthM * 0.5;
          for (let i = 0; i < MEGABUILDING_SPECS.length; i++) {
            const b = MEGABUILDING_SPECS[i];
            const frame = getCivicPlazaFrame(b);
            const dx = safeRenderState.x - frame.originX;
            const dz = safeRenderState.z - frame.originZ;
            const c = Math.cos(frame.rotY);
            const s = Math.sin(frame.rotY);
            const lx = dx * c - dz * s;
            const lz = dx * s + dz * c;
            if (Math.abs(lx) <= promHalfW + 1.0 && Math.abs(lz - promenade.centerZ) <= promHalfD + 1.0) {
              surfaceTopY = promenade.centerY + promenade.h * 0.5;
              break;
            }
            const apronHalfW = (b.widthM + apron.extraWidthM) * 0.5;
            if (Math.abs(lx) <= apronHalfW + 0.5 && Math.abs(lz - apron.centerZ) <= apronHalfD + 0.5) {
              surfaceTopY = Math.max(surfaceTopY, apron.centerY + apron.heightM * 0.5);
            }
          }
          if (surfaceTopY > vehicleVisualY) vehicleVisualY = surfaceTopY;
        }
        hoverVehicle.update({
          x: safeRenderState.x,
          y: safeRenderState.y,
          surfaceOffsetY: Math.max(0, vehicleVisualY - safeRenderState.y),
          z: safeRenderState.z,
          yaw: safeRenderState.yaw,
          dtSec,
          speedMps: safeRenderState.speedMps,
          lateralSpeedMps: lateralSpeed,
          boost: vehicleBoostLive,
          braking: vehicleAudioActive && vehicleMoveVec.moveZ < -0.05 && signedForwardSpeed > 0.5,
          reversing: vehicleAudioActive && signedForwardSpeed < -0.25,
          reducedMotion: vehicleReducedMotionRef.current,
          speedEffectsEnabled: vehicleSpeedEffectsRef.current,
        });
      }
    };
    if (isWalkingCameraMode(settingsRef.current.cameraMode) && viewModeRef.current !== 'overview' && !isSanctuaryRef.current) {
      commitPlayerModePose({
        firstPersonFov: 62,
        hudFov: 62,
        snap: true,
        commitNow: true,
        forceThirdPersonSnap: true,
      });
      commitCameraToThree({ forceProjectionUpdate: true });
    }

    let lastOrientationEmit = 0;
    let currentNearbyInteractable: NearbyInteractableSnapshot | null = null;
    const centerNdc = new THREE.Vector2(0, 0);
    const interactRaycaster = new THREE.Raycaster();
    interactRaycaster.far = 5.5;

    // Streaming, portal choreography & adaptive quality governor state
    let activeMasterplanDistrictId: MasterplanDistrictId | null = null;
    let activeInteriorDistrictId: MasterplanDistrictId | null = null;
    let activeAnchorId: string | null = null;
    let masterplanRoamActive = false;
    // A W-key start from Atlas requests physical control before React's view-mode
    // refs commit; this bridges that single handoff frame without orbit-panning.
    let atlasRoamRequested = false;
    let choreographyState: ChoreographyState = 'explore';
    let activeChoreography: { path: WorldChoreographyPath; elapsedSec: number } | null = null;
    let atlasCameraState: AtlasCameraState = 'CITY_ATLAS';
    let atlasSelectedDistrictId: MasterplanDistrictId | null = null;
    let atlasHoveredDistrictId: MasterplanDistrictId | null = null;
    let atlasSelectedFloorIndex = 0;
    let atlasSelectedRoomId: string | null = null;
    let activeAtlasTrajectory: { path: AtlasTrajectory; elapsedSec: number; doorOpened: boolean; lastSnapshotAt: number } | null = null;
    // Phase 3: Unified interruptible quaternion-slerped camera presets, cinematic entry & history stack
    let activePresetTransition: { spec: PresetTransitionSpec; elapsedSec: number; startQuat: THREE.Quaternion; endQuat: THREE.Quaternion } | null = null;
    let activeCinematicEntry: { path: CinematicEntryPath; elapsedSec: number; doorOpened: boolean; lastSnapshotAt: number } | null = null;
    let activeCameraPreset: CameraStateSnapshot['activePreset'] = 'free';
    const cameraHistoryStack: CameraHistoryEntry[] = [];
    const _quatMat = new THREE.Matrix4();
    const _quatTarget = new THREE.Vector3();
    const _quatPos = new THREE.Vector3();
    const _quatUp = new THREE.Vector3(0, 1, 0);
    const _quatCur = new THREE.Quaternion();
    const _quatNext = new THREE.Quaternion();
    const highlightController = createHighlightController(() => masterplan.interactableMeshes);
    let lastCameraStateKey = '';

    const emitCameraState = (transitioning?: boolean) => {
      const inBldg = Boolean(
        activeInteriorDistrictId &&
        atlasSelectedRoomId &&
        atlasCameraState !== 'RETURN_TO_BUILDING' &&
        atlasCameraState !== 'RETURN_TO_ATLAS',
      );
      const activeRoomComp = inBldg && activeInteriorDistrictId && atlasSelectedRoomId
        ? MEGABUILDING_SPECS.find((b) => b.districtId === activeInteriorDistrictId)?.compositions.find((c) => c.roomId === atlasSelectedRoomId)
        : undefined;
      const inspLabel = activeRoomComp ? buildRoomCameraPresets(activeRoomComp).inspection.focusTargetLabel : undefined;
      const isTrans = transitioning ?? Boolean(activeAtlasTrajectory || activePresetTransition || activeCinematicEntry);
      const key = `${inBldg}|${activeInteriorDistrictId}|${atlasSelectedRoomId}|${activeCameraPreset}|${cameraHistoryStack.length > 0}|${isTrans}`;
      if (key === lastCameraStateKey) return;
      lastCameraStateKey = key;
      window.dispatchEvent(new CustomEvent<CameraStateSnapshot>(NOCTURNE_CAMERA_STATE_EVENT, {
        detail: {
          inBuilding: inBldg,
          districtId: activeInteriorDistrictId,
          roomId: atlasSelectedRoomId,
          activePreset: activeCameraPreset,
          canReturn: cameraHistoryStack.length > 0,
          transitioning: isTrans,
          inspectionLabel: inspLabel,
        },
      }));
    };

    const pushCameraHistory = () => {
      pushCameraHistoryEntry(cameraHistoryStack, {
        position: { x: baseCameraPos.x, y: baseCameraPos.y, z: baseCameraPos.z },
        target: { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z },
        fov: targetFov,
        roomId: atlasSelectedRoomId,
        districtId: activeInteriorDistrictId,
        floorY: playerState.y,
        preset: activeCameraPreset,
      });
    };

    const clearHighlight = () => highlightController.clear();
    const pulseObjectHighlight = (interactableId: string) => highlightController.pulse(interactableId);

    const startPresetTransition = (
      to: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov: number },
      presetId: RoomCameraPresetId | 'return' | 'custom',
      roomId: string | null,
      districtId: MasterplanDistrictId | null,
      floorY: number,
      saveHistory = true,
      baseDurationSec?: number,
    ) => {
      if (saveHistory) pushCameraHistory();
      activeAtlasTrajectory = null;
      activeCinematicEntry = null;
      activeChoreography = null;

      const startQuat = camera.quaternion.clone();
      _quatPos.set(to.position.x, to.position.y, to.position.z);
      _quatTarget.set(to.target.x, to.target.y, to.target.z);
      _quatMat.lookAt(_quatPos, _quatTarget, _quatUp);
      const endQuat = new THREE.Quaternion().setFromRotationMatrix(_quatMat);

      const spec = buildPresetTransitionPath(
        {
          position: { x: baseCameraPos.x, y: baseCameraPos.y, z: baseCameraPos.z },
          target: { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z },
          fov: camera.fov,
        },
        to,
        {
          presetId,
          roomId,
          districtId,
          floorY,
          reducedMotion: capsRef.current.reducedMotion,
          baseDurationSec,
        },
      );
      activePresetTransition = { spec, elapsedSec: 0, startQuat, endQuat };
      if (presetId !== 'return' && presetId !== 'custom') {
        activeCameraPreset = presetId;
      }
      targetFov = to.fov;
      emitCameraState(true);
      needsRender = true;
      scheduleTick();
    };

    const emitChoreographyState = (
      state: ChoreographyState,
      districtId: MasterplanDistrictId | null,
      anchorId: string | null = activeAnchorId,
    ) => {
      choreographyState = state;
      activeAnchorId = anchorId;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, {
          detail: { state, districtId, anchorId },
        }),
      );
      if (districtId) {
        if (state === 'approach' || state === 'enter' || state === 'exit') {
          window.dispatchEvent(
            new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
              detail: {
                type: 'environmental',
                phase: 'transitioning',
                label: getMasterplanDistrictById(districtId).name,
                toDistrictId: districtId,
                progress: state === 'approach' ? 0.35 : state === 'enter' ? 0.72 : 0.65,
              },
            }),
          );
        } else if (state === 'reveal' || state === 'engage' || state === 'focus' || state === 'explore') {
          window.dispatchEvent(
            new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
              detail: {
                type: 'environmental',
                phase: 'complete',
                label: getMasterplanDistrictById(districtId).name,
                toDistrictId: districtId,
                progress: 1,
              },
            }),
          );
        }
      }
    };

    const emitAtlasState = (
      state: AtlasCameraState,
      districtId: MasterplanDistrictId | null = atlasSelectedDistrictId,
      floorIndex = atlasSelectedFloorIndex,
      roomId: string | null = atlasSelectedRoomId,
      progress = 1,
      hoveredDistrictId: MasterplanDistrictId | null = atlasHoveredDistrictId,
    ) => {
      atlasCameraState = state;
      const building = districtId ? getAtlasBuilding(districtId) : null;
      const room = districtId && roomId ? getAtlasRoom(districtId, roomId)?.room ?? null : null;
      const uiMode: AtlasStateSnapshot['uiMode'] =
        state === 'CITY_ATLAS' || state === 'BUILDING_HOVER' ? 'CITY_ATLAS' :
        state === 'BUILDING_SELECTED' || state === 'BUILDING_APPROACH' ? 'BUILDING_APPROACH' :
        state === 'BUILDING_OVERVIEW' || state === 'FLOOR_SELECTION' || state === 'ROOM_SELECTION' ? 'BUILDING_OVERVIEW' :
        state === 'ROOM_ENTRY' ? 'ROOM_ENTRY' : state === 'FIRST_PERSON_INTERIOR' ? 'ROOM_ACTIVE' :
        state === 'RETURN_TO_ATLAS' || state === 'RETURN_TO_BUILDING' ? 'ROOM_EXIT' : 'FOCUSED_WORKSPACE';
      window.dispatchEvent(new CustomEvent<AtlasStateSnapshot>(NOCTURNE_ATLAS_STATE_EVENT, {
        detail: {
          state, uiMode, hoveredDistrictId, selectedDistrictId: districtId,
          selectedFloorIndex: floorIndex, selectedRoomId: roomId,
          activeBuildingName: building?.name ?? null, activeRoomName: room?.name ?? null, progress,
        },
      }));
    };
    if (viewModeRef.current === 'overview') emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);

    const interruptChoreography = () => {
      let interrupted = false;
      if (activeChoreography) {
        const interruptedPath = activeChoreography.path;
        activeChoreography = null;
        if (interruptedPath.kind === 'exit') {
          // An exit is an atomic location transition. Never leave the camera outside
          // while the physical player and World presence still belong to the interior.
          finishChoreographyExit(interruptedPath.districtId);
          runMasterplanStreaming(performance.now(), true);
        } else {
          emitChoreographyState(activeInteriorDistrictId ? 'reveal' : 'explore', activeMasterplanDistrictId, activeAnchorId);
        }
        interrupted = true;
      }
      if (activePresetTransition) {
        activePresetTransition = null;
        activeCameraPreset = 'free';
        interrupted = true;
      }
      if (activeCinematicEntry) {
        const door = physicsWorld.doors.find((item) => item.id === activeCinematicEntry!.path.districtId + ':door:main');
        if (door) door.manualOpen = false;
        activeCinematicEntry = null;
        activeCameraPreset = 'free';
        interrupted = true;
      }
      if (activeAtlasTrajectory) {
        const door = physicsWorld.doors.find((item) => item.id === activeAtlasTrajectory!.path.districtId + ':door:main');
        if (door) door.manualOpen = false;
        activeAtlasTrajectory = null;
        interrupted = true;
      }
      if (interrupted) {
        emitCameraState(false);
      }
    };

    const gpuClass = initialGpuClass;
    let currentQualityProfile: QualityProfileId = initialWorldQualityProfileId;
    let currentHardwareQualityProfileId = initialQualityProfileId;
    let appliedQualityPreference = preferenceRef.current;
    let appliedEffectiveTier = tierRef.current.tier;
    let appliedDetectedTier = detectedTierRef.current;
    let appliedCapabilities = capsRef.current;
    let adaptiveResolutionScale = 1.0;
    let resolutionCooldownFrames = 0;
    let contextLossCount = 0;
    let contextRestoreCount = 0;
    let restoreFailureCount = 0;
    let lastContextLostAtMs: number | null = null;
    let lastContextRestoredAtMs: number | null = null;
    let lastRestoreDurationMs: number | null = null;
    let contextLossSnapshot: {
      profile: QualityProfileId;
      width: number;
      height: number;
      pixelRatio: number;
      geometries: number;
      textures: number;
      programs: number;
    } | null = null;
    let loopSuspendCount = 0;
    let loopResumeCount = 0;
    let lastAppliedDpr = renderer.getPixelRatio();
    let lastStreamingSnapshot: StreamingSnapshot | null = null;
    let slowFrameStreak = 0;
    let fastFrameStreak = 0;
    let avgFrameMs = 16.0;
    let lastContinuousRenderTs = 0;
    let lastCpuRenderMs = 0;
    let activeShadowMapSize = 0;
    let shadowMapBytes = 0;
    let worldLoopSuspended = false;
    const wallFrameBuffer = new FrameIntervalRingBuffer(120);
    const cpuFrameBuffer = new FrameIntervalRingBuffer(120);
    const remoteAvatarCpuBuffer = new FrameIntervalRingBuffer(120);
    const physicsAccumulator = new FixedStepAccumulator();
    let lastStreamCamX = camera.position.x;
    let lastStreamCamZ = camera.position.z;
    let lastStreamTime = 0;
    let lastSnapshotEmitTime = 0;

    const runMasterplanStreaming = (nowMs: number, forceEmit = false) => {
      const elapsedSec = lastStreamTime > 0 ? Math.max(0.016, (nowMs - lastStreamTime) / 1000) : 0.1;
      const cameraVx = (camera.position.x - lastStreamCamX) / elapsedSec;
      const cameraVz = (camera.position.z - lastStreamCamZ) / elapsedSec;
      lastStreamCamX = camera.position.x;
      lastStreamCamZ = camera.position.z;
      lastStreamTime = nowMs;

      // Third-person cameras trail the player. Blend in physical player velocity,
      // especially at vehicle speeds, so the existing 4-second predictive streamer
      // starts preparing the road ahead rather than only the camera's recent path.
      const playerVelocityBlend = worldFormState.form === 'vehicle' ? 0.82 : isThirdPersonActive ? 0.28 : 0;
      const vx = cameraVx * (1 - playerVelocityBlend) + playerState.vx * playerVelocityBlend;
      const vz = cameraVz * (1 - playerVelocityBlend) + playerState.vz * playerVelocityBlend;

      const streamStart = performance.now();
      const snapshot: StreamingSnapshot = masterplan.updateStreaming({
        cameraX: camera.position.x,
        cameraZ: camera.position.z,
        cameraY: camera.position.y,
        velocityX: vx,
        velocityZ: vz,
        targetDistrictId: activeMasterplanDistrictId,
        activeInteriorDistrictId,
        profileId: currentQualityProfile,
      });
      worldPerf.lastStreamingUpdateMs = performance.now() - streamStart;
      lastStreamingSnapshot = snapshot;

      const preloadDistrictTarget = activeInteriorDistrictId ?? activeMasterplanDistrictId;
      updateActiveDistrictAsset(preloadDistrictTarget);
      if (preloadDistrictTarget && preloadDistrictTarget !== lastPreloadedDistrictId) {
        lastPreloadedDistrictId = preloadDistrictTarget;
        void assetPipeline.preloadForDistrict(preloadDistrictTarget, {
          priority: 'high',
          distanceM: snapshot.districtLods[preloadDistrictTarget]?.distanceM,
        });
      } else if (!preloadDistrictTarget) {
        lastPreloadedDistrictId = null;
      }

      const nextQueueKey = `${preloadDistrictTarget ?? 'none'}|${snapshot.preloadDistrictIds.slice(0, 3).join(',')}|${snapshot.unloadDistrictIds.join(',')}`;
      if (nextQueueKey !== lastPreloadQueueKey) {
        lastPreloadQueueKey = nextQueueKey;
        const safeSnapshot: StreamingSnapshot = {
          ...snapshot,
          unloadDistrictIds: snapshot.unloadDistrictIds.filter(
            (id) => id !== preloadDistrictTarget && id !== activeInteriorDistrictId,
          ),
        };
        void assetPipeline.preloadPredictive(safeSnapshot);
      }

      if (forceEmit || nowMs - lastSnapshotEmitTime >= 400) {
        lastSnapshotEmitTime = nowMs;
        window.dispatchEvent(new CustomEvent<StreamingSnapshot>(NOCTURNE_STREAMING_SNAPSHOT_EVENT, { detail: snapshot }));
      }
    };
    runMasterplanStreaming(performance.now(), true);

    // Standalone interactable list strictly for active Sanctuary / Task Court artifacts
    // (zero legacy sculpture interactables or hidden world meshes).
    const taskCourtInteractables: THREE.Object3D[] = [];
    const registerSanctuaryInteractable = (obj: THREE.Object3D) => {
      if (!taskCourtInteractables.includes(obj)) taskCourtInteractables.push(obj);
    };
    const unregisterSanctuaryInteractable = (obj: THREE.Object3D) => {
      const idx = taskCourtInteractables.indexOf(obj);
      if (idx >= 0) taskCourtInteractables.splice(idx, 1);
    };

    const projectPavilion = getMasterplanDistrictById('project-district');
    const projectsOriginRaw = getMasterplanCenterWorld(projectPavilion);
    const projectsOrigin = { x: projectsOriginRaw.x, y: 0, z: projectsOriginRaw.z };
    const taskCourtHitProxy = new THREE.MeshBasicMaterial({ visible: false });
    palette.disposables.push(taskCourtHitProxy);
    const taskCourt = createSpatialTaskCourtController(
      {
        obsidianMatte: masterplanMats.gunmetal,
        nightVioletMatte: masterplanMats.basalt,
        brushedSilver: masterplanMats.brushedSteel,
        silverGlow: masterplanMats.lightSecondarySilver,
        neonVioletGlow: masterplanMats.districtAccents['task-court'],
        hitProxy: taskCourtHitProxy,
        toonGradient: masterplanMats.toonGradient,
      },
      { x: projectsOrigin.x, y: 0, z: projectsOrigin.z },
      registerSanctuaryInteractable,
      unregisterSanctuaryInteractable,
      maxAniso,
    );
    taskCourt.group.position.set(projectsOrigin.x, 0, projectsOrigin.z);
    scene.add(taskCourt.group);

    let cachedSanctuaryLayout = sanctuaryDataRef.current
      ? computeProjectSanctuaryLayout(sanctuaryDataRef.current, projectsOrigin)
      : null;

    const syncInteractiveSanctuary = () => {
      cachedSanctuaryLayout = sanctuaryDataRef.current
        ? computeProjectSanctuaryLayout(sanctuaryDataRef.current, projectsOrigin)
        : null;
      taskCourt.sync(
        sanctuaryDataRef.current,
        sanctuarySelRef.current,
        focusedRegionRef.current,
        taskFilterRef.current,
        themeRef.current,
        capsRef.current.reducedMotion,
      );
    };

    if (sanctuaryDataRef.current) {
      syncInteractiveSanctuary();
    } else {
      taskCourt.sync(null, null, null, taskFilterRef.current, themeRef.current, true);
    }
    rebuildDataRef.current = () => {
      // Megacity district buildings are pure static enclosed architecture driven by the endpoint registry.
    };
    rebuildSanctuaryRef.current = () => {
      // Active project sanctuary state syncs via taskCourt without rebuilding legacy sculptures.
    };
    rebuildInteractiveSanctuaryRef.current = syncInteractiveSanctuary;
    highlightSanctuaryRef.current = () => {
      taskCourt.updateSelectionAndFilter(
        sanctuarySelRef.current,
        focusedRegionRef.current,
        taskFilterRef.current,
        themeRef.current,
      );
    };
    highlightDiscoverRef.current = () => {
      // Discover highlights run via room & workspace state rather than legacy sculpture nodes.
    };

    function placePlayerAtBuildingExterior(districtId: MasterplanDistrictId): void {
      const spawn = getBuildingExteriorExitSpawnWorld(districtId);
      const exitDoor = physicsWorld.doors.find((door) => door.id === `${districtId}:door:main`);
      if (exitDoor) exitDoor.manualOpen = false;
      resetWorldFormForArrival();
      playerState = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      syncCameraViewToPlayer();

      activeMasterplanDistrictId = districtId;
      activeInteriorDistrictId = null;
      activeAtlasTrajectory = null;
      activeCinematicEntry = null;
      activePresetTransition = null;
      activeChoreography = null;
      activeCameraPreset = 'free';
      cameraHistoryStack.length = 0;
      atlasCameraState = 'BUILDING_OVERVIEW';
      atlasSelectedDistrictId = districtId;
      atlasHoveredDistrictId = null;
      atlasSelectedFloorIndex = 0;
      atlasSelectedRoomId = null;
      masterplanRoamActive = true;
      lastOrientationEmit = 0;
    }

    function finishChoreographyExit(districtId: MasterplanDistrictId): void {
      placePlayerAtBuildingExterior(districtId);
      const nextMode = settingsRef.current.cameraMode === 'first-person' ? 'first-person' : 'third-person';
      settingsRef.current = { ...settingsRef.current, cameraMode: nextMode };
      cameraOrch.mode = nextMode;
      updateRenderSettings({ cameraMode: nextMode });
      commitPlayerModePose({
        hudFov: nextMode === 'third-person' ? 62 : 58,
        firstPersonFov: 58,
        snap: true,
        commitNow: true,
        forceThirdPersonSnap: true,
      });
      emitChoreographyState('explore', districtId, null);
      emitAtlasState('BUILDING_OVERVIEW', districtId);
      emitCameraState(false);
    }

    const renderFrame = () => {
      updateLocalCharacterVisibility();
      // Direct crisp cel-shaded render — preserves razor-sharp hand-inked edges with zero bloom haze
      renderer.render(scene, camera);
    };
    (window as unknown as Record<string, unknown>).__draftworkRendererMetrics = () =>
      collectRendererMetrics(renderer);
    (window as unknown as Record<string, unknown>).__draftworkWorldDebug = () => ({
      profile: currentQualityProfile,
      gpuClass,
      cameraMode: settingsRef.current.cameraMode,
      audio: worldAudio.getDiagnostics(),
      contextLost: glLost,
      contextRestoreCount,
      restoreFailureCount,
      renderer: collectRendererMetrics(renderer),
      lifecycle: masterplan.getLifecycleStats(),
      assets: assetPipeline.getSnapshot(),
      streaming: lastStreamingSnapshot,
      localCharacter: (() => {
        const meshStats = inspectRigMeshes(localCharacter.root);
        return {
          initialized: playerInitialized,
          fullRigInitialized,
          fallbackInitialized,
          fallbackInitError,
          initStatus: playerVisualFailed ? 'fallback' : 'ready',
          initError: playerVisualInitError,
          attached: localCharacter.root.parent === scene,
          visible: localCharacter.isVisible(),
          presentationState: playerPresentationState,
          presentationReason: playerPresentationReason,
          isFallback: Boolean(localCharacter.isFallback),
          positionValid: validatePlayerPosition(playerState).valid,
          form: worldFormState.form,
          cameraMode: settingsRef.current.cameraMode,
          duplicateMeshCount: scene.children.filter((c) => c.name === 'local-player-character').length - 1,
          mode: characterAnim.mode,
          position: {
            x: playerState.x,
            y: playerState.y,
            z: playerState.z,
          },
          yaw: playerState.yaw,
          coatColorHex: localCharacter.getCoatColor(),
          partCount: localCharacter.partCount,
          childMeshCount: meshStats.childMeshCount,
          visibleMeshCount: meshStats.visibleMeshCount,
          validGeometryCount: meshStats.validGeometryCount,
          missingVertexColorCount: meshStats.missingVertexColorCount,
          worldPosition: meshStats.worldPosition,
          worldScale: meshStats.worldScale,
        };
      })(),
      dash: {
        active: playerState.dashRemainingSec > 0,
        remainingSec: Math.round(playerState.dashRemainingSec * 1000) / 1000,
        cooldownRemainingSec: Math.round(playerState.dashCooldownRemainingSec * 1000) / 1000,
        activationCount: dashDiagnostics.activationCount,
        rejectionCount: dashDiagnostics.rejectionCount,
        lastActivatedAtMs: dashDiagnostics.lastActivatedAtMs,
        lastRejectionReason: dashDiagnostics.lastRejectionReason,
      },
      vehicle: {
        attached: hoverVehicle.root.parent === scene,
        duplicateMeshCount: scene.children.filter((c) => c.name === 'local-player-hover-vehicle').length - 1,
        form: worldFormState.form,
        transitioning: Boolean(worldFormState.transition),
        speedMps: Math.round(playerState.speedMps * 100) / 100,
        boostActive:
          worldFormState.form === 'vehicle' &&
          !worldFormState.transition &&
          (inputState.vehicleBoostActive || getEffectiveMovementVector(inputState, { suspended: false }).holdingSprint),
        ...hoverVehicle.getDebugState(),
      },
      thirdPerson: {
        active: isThirdPersonActive,
        distanceM: Math.round(thirdPersonState.currentDistanceM * 100) / 100,
        configuredDistanceM: settingsRef.current.thirdPersonDistanceM,
        obstructed: thirdPersonState.obstructed,
        safeDistanceM: Math.round(thirdPersonState.safeDistanceM * 100) / 100,
        cameraPosition: {
          x: Math.round(camera.position.x * 100) / 100,
          y: Math.round(camera.position.y * 100) / 100,
          z: Math.round(camera.position.z * 100) / 100,
        },
        cameraView: {
          azimuthRad: Math.round(cameraView.azimuthRad * 1000) / 1000,
          elevationRad: Math.round(cameraView.elevationRad * 1000) / 1000,
        },
      },
      remoteAvatars: remoteAvatars.getDebugSnapshot(),
      prtPods: getPrtPodDiagnostics(prtPods, {
        simulationHz: 60,
        renderSyncHz: Math.round(transitRenderSyncHz * 10) / 10,
        interpolationAlpha: Math.round(lastPrtInterpolationAlpha * 1000) / 1000,
        nearbyCollisionEntities: lastPrtNearbyIds,
        scratch: prtSimScratch,
      }),
      dynamicCollision: {
        ...dynamicCollisionStats,
        networkCorrectionCount,
        serverClockOffsetMs,
      },
      rendering: {
        renderTierPath: resolveRenderTierPath({
          qualityProfileId: currentQualityProfile,
          isSoftwareGl: capsRef.current.isSoftwareGl,
        }),
        glassTier: architecturalGlassTier,
        pbrTextureSize: architecturalPbrTextureSize,
        envCache: envCache.getStats(),
        cachedEnvModes: envCache.getCachedModes(),
        shadowExtent: activeShadowExtent,
        shadowCenter: Number.isFinite(lastShadowCenterX)
          ? { x: Math.round(lastShadowCenterX * 100) / 100, z: Math.round(lastShadowCenterZ * 100) / 100 }
          : null,
        materials: masterplanMats.getMaterialFactoryStats(),
        bakedLighting: {
          ...masterplanMats.getBakedLightingDiagnostics(),
          requestedTier: activeBakedTier,
          pendingTier: pendingBakedTier,
          loadFailures: bakedLightmapLoadFailures,
        },
      },
      obsidianFoundation: {
        continuousBaseTerrainRemoved: masterplan.terrainGroundMesh === null,
        groupName: masterplan.obsidianFoundation.group.name,
        attached: Boolean(masterplan.obsidianFoundation.group.parent),
        drawCallsEstimate: masterplan.obsidianFoundation.drawCallsEstimate,
        hasInvisiblePhysicsFloor: Number.isFinite(physicsWorld.groundY ?? 0),
        groundPhysicsY: physicsWorld.groundY ?? 0,
        ...masterplan.obsidianFoundation.layout.stats,
        materials: {
          matte: {
            roughness: masterplanMats.obsidianMatte.roughness,
            metalness: masterplanMats.obsidianMatte.metalness,
            envMapIntensity: masterplanMats.obsidianMatte.envMapIntensity,
            colorHex: `#${masterplanMats.obsidianMatte.color.getHexString()}`,
          },
          satinReflective: {
            roughness: masterplanMats.obsidianSatinReflective.roughness,
            metalness: masterplanMats.obsidianSatinReflective.metalness,
            clearcoat: masterplanMats.obsidianSatinReflective.clearcoat,
            envMapIntensity: masterplanMats.obsidianSatinReflective.envMapIntensity,
            colorHex: `#${masterplanMats.obsidianSatinReflective.color.getHexString()}`,
          },
          limestone: {
            roughness: masterplanMats.limestone.roughness,
            metalness: masterplanMats.limestone.metalness,
            envMapIntensity: masterplanMats.limestone.envMapIntensity,
          },
          titanium: {
            roughness: masterplanMats.titanium.roughness,
            metalness: masterplanMats.titanium.metalness,
            envMapIntensity: masterplanMats.titanium.envMapIntensity,
          },
          ceramicPanel: {
            roughness: masterplanMats.ceramicPanel.roughness,
            metalness: masterplanMats.ceramicPanel.metalness,
            envMapIntensity: masterplanMats.ceramicPanel.envMapIntensity,
          },
          clearGlass: {
            roughness: masterplanMats.clearGlass.roughness,
            metalness: masterplanMats.clearGlass.metalness,
            clearcoat: masterplanMats.clearGlass.clearcoat,
            envMapIntensity: masterplanMats.clearGlass.envMapIntensity,
          },
        },
        activeTimeOfDay: settingsRef.current.timeOfDay,
      },
      baseTerrain: {
        meshName: masterplan.terrainGroundMesh.name,
        meshAttached: Boolean(masterplan.terrainGroundMesh.parent),
        visible: masterplan.terrainGroundMesh.visible,
        continuousBaseTerrainRemoved: masterplan.terrainGroundMesh === null,
        elevationY: masterplan.continuousBaseSpec.elevationY,
        widthM: masterplan.continuousBaseSpec.widthM,
        depthM: masterplan.continuousBaseSpec.depthM,
        minX: masterplan.continuousBaseSpec.minX,
        maxX: masterplan.continuousBaseSpec.maxX,
        minZ: masterplan.continuousBaseSpec.minZ,
        maxZ: masterplan.continuousBaseSpec.maxZ,
        lowestStructureBottomY: masterplan.continuousBaseSpec.lowestStructureBottomY,
        clearanceBelowLowestM: masterplan.continuousBaseSpec.clearanceBelowLowestM,
        clearanceBelowLowestPlateTopM: masterplan.continuousBaseSpec.clearanceBelowLowestPlateTopM,
        activeTimeOfDay: settingsRef.current.timeOfDay,
      },
      perf: {
        adaptiveResolutionScale,
        avgFrameMs: Math.round(avgFrameMs * 100) / 100,
        lastCpuRenderMs: Math.round(lastCpuRenderMs * 100) / 100,
        wallFrame: wallFrameBuffer.getPercentiles(),
        cpuFrame: cpuFrameBuffer.getPercentiles(),
        remoteAvatarCpu: remoteAvatarCpuBuffer.getPercentiles(),
        shadowMapSize: activeShadowMapSize,
        shadowMapBytes,
        shadowUpdates,
        shadowSkipped,
        governor: {
          cooldownFramesRemaining: governorCooldownFrames,
          downgrades: governorDowngrades,
          upgrades: governorUpgrades,
          resolutionSteps: governorResolutionSteps,
        },
        loopSuspended: worldLoopSuspended,
        worldPerf: {
          fixedStepCatchupCount: worldPerf.fixedStepCatchupCount,
          totalFixedSteps: worldPerf.totalFixedSteps,
          totalMaglevSteps: worldPerf.totalMaglevSteps,
          lastMainThreadUpdateMs: Math.round(worldPerf.lastMainThreadUpdateMs * 1000) / 1000,
          avgMainThreadUpdateMs: Math.round(worldPerf.avgMainThreadUpdateMs * 1000) / 1000,
          lastWorldUpdateMs: Math.round(worldPerf.lastWorldUpdateMs * 1000) / 1000,
          lastRenderSyncMs: Math.round(worldPerf.lastRenderSyncMs * 1000) / 1000,
          lastStreamingUpdateMs: Math.round(worldPerf.lastStreamingUpdateMs * 1000) / 1000,
        },
      },
      blinkDiagnostics: {
        userQualityPreference: preferenceRef.current,
        effectiveQualityProfile: currentQualityProfile,
        textureBinding: textureSetBinding.getDiagnostics(),
        scheduler: {
          ...gpuPacer.getDiagnostics(),
          suspendCount: loopSuspendCount,
          resumeCount: loopResumeCount,
        },
        resize: resizeController.getDiagnostics(),
        districtAssets: {
          activeKey: activeDistrictAssetKey,
          pendingKey: pendingDistrictAssetKey,
          attachCount: districtAssetAttachCount,
          detachCount: districtAssetDetachCount,
          loadFailureCount: districtAssetLoadFailureCount,
          staleDropCount: districtAssetStaleDropCount,
        },
        context: {
          status: glLost ? (restoreFailureCount >= 3 ? 'failed' : 'lost') : 'healthy',
          lossCount: contextLossCount,
          restoreCount: contextRestoreCount,
          restoreFailureCount,
          lastLostAtMs: lastContextLostAtMs,
          lastRestoredAtMs: lastContextRestoredAtMs,
          lastRestoreDurationMs,
          lossSnapshot: contextLossSnapshot,
        },
        neonSpillIntensities: neonSpillLights.map((l) => Math.round(l.intensity * 100) / 100),
        recentEvents: blinkDiagEvents.slice(-24),
      },
    });

    const clampDrawDistance = (
      requested: 'near' | 'medium' | 'far',
      maxAllowed: 'near' | 'medium' | 'far',
    ): 'near' | 'medium' | 'far' => {
      const order: Record<'near' | 'medium' | 'far', number> = { near: 0, medium: 1, far: 2 };
      return order[requested] <= order[maxAllowed] ? requested : maxAllowed;
    };

    const clampCrowdDensity = (
      requested: 'off' | 'low' | 'medium' | 'high',
      maxAllowed: 'off' | 'low' | 'medium' | 'high',
    ): 'off' | 'low' | 'medium' | 'high' => {
      const order: Record<'off' | 'low' | 'medium' | 'high', number> = { off: 0, low: 1, medium: 2, high: 3 };
      return order[requested] <= order[maxAllowed] ? requested : maxAllowed;
    };

    const applyLightingPreset = (tod: 'day' | 'evening' | 'night') => {
      const prof = QUALITY_PROFILES[currentQualityProfile];
      const graphics = resolveWorldGraphicsPreset({
        qualityProfileId: currentQualityProfile,
        isSoftwareGl: capsRef.current.isSoftwareGl,
      });
      if (!renderer.getContext()?.isContextLost?.() && envTargetTod !== tod) {
        try {
          const nextEnv = envCache.getOrBuild(tod);
          envTargetTod = tod;
          scene.environment = nextEnv.texture;
        } catch {
          // Retain current valid PMREM target if GPU context is temporarily busy
        }
      }
      const next = applyWorldLightingPreset(
        {
          scene,
          renderer,
          hemi,
          keyLight,
          fillLight,
          rimLight,
          hubPoint,
          neonSpillLights,
          skyMaterial: palette.skyMaterial,
          liquidFloorMaterial: palette.liquidFloorMaterial,
          applyMasterplanTimeOfDay: (nextTod) => masterplanMats.applyTimeOfDay(nextTod),
        },
        tod,
        clampDrawDistance(settingsRef.current.drawDistance, prof.drawDistance),
        {
          exposureScale: graphics.exposureScale,
          environmentIntensityScale: graphics.environmentIntensityScale,
        },
      );
      keyLightOffset.copy(keyLight.position);
      syncShadowFrustumCenter(playerState.x, playerState.z, true);
      if (prof.lightingComplexity === 'minimal') {
        targetRimIntensity = next.targetRimIntensity * 0.45;
        targetHubIntensity = 0;
        const baseSpill = tod === 'night' ? 12 : tod === 'evening' ? 6 : 0;
        for (let i = 0; i < neonSpillLights.length; i++) {
          targetNeonSpillBaseIntensities[i] = baseSpill;
        }
      } else {
        targetRimIntensity = next.targetRimIntensity;
        targetHubIntensity = next.targetHubIntensity;
        const tierMult = prof.lightingComplexity === 'standard' ? 0.72 : 1.0;
        const baseSpill = (tod === 'night' ? 28 : tod === 'evening' ? 14 : 0) * tierMult;
        for (let i = 0; i < neonSpillLights.length; i++) {
          targetNeonSpillBaseIntensities[i] = baseSpill;
        }
      }
      // Keep current neonSpillLights smoothly damped toward target rather than snapping to 0.
      for (let i = 0; i < neonSpillLights.length; i++) {
        if (targetNeonSpillBaseIntensities[i] === 0 && neonSpillLights[i].intensity > 0) {
          neonSpillLights[i].intensity *= 0.85;
        }
      }
    };

    const applyAdaptiveResolution = (profileId: QualityProfileId = currentQualityProfile): boolean => {
      const prof = QUALITY_PROFILES[profileId];
      const nextDpr = computeAdaptivePixelRatio({
        isSoftwareGl: capsRef.current.isSoftwareGl,
        maxPixelRatio: Math.min(tierRef.current.maxPixelRatio, prof.pixelRatioCap),
        resolutionScale: settingsRef.current.resolutionScale * adaptiveResolutionScale,
      });
      if (Math.abs(lastAppliedDpr - nextDpr) <= 0.01 && Math.abs(renderer.getPixelRatio() - nextDpr) <= 0.01) {
        return false;
      }
      lastAppliedDpr = nextDpr;
      renderer.setPixelRatio(nextDpr);
      pushBlinkEvent('resolution', `dpr=${nextDpr.toFixed(2)} scale=${adaptiveResolutionScale.toFixed(2)}`);
      needsRender = true;
      return true;
    };

    const applyShadowConfiguration = (profileId: QualityProfileId) => {
      const prof = QUALITY_PROFILES[profileId];
      const graphics = resolveWorldGraphicsPreset({
        qualityProfileId: profileId,
        isSoftwareGl: capsRef.current.isSoftwareGl,
      });
      const nextShadowType = graphics.shadowFilter === 'pcf-soft'
        ? THREE.PCFSoftShadowMap
        : THREE.PCFShadowMap;
      if (renderer.shadowMap.type !== nextShadowType) {
        if (keyLight.shadow.map) {
          safeDisposeResource(keyLight.shadow.map);
          keyLight.shadow.map = null;
        }
        renderer.shadowMap.type = nextShadowType;
      }
      const wantShadows = !capsRef.current.isSoftwareGl && prof.enableShadows && tierRef.current.shadows;
      const shadowsChanged = renderer.shadowMap.enabled !== wantShadows || keyLight.castShadow !== wantShadows;
      renderer.shadowMap.enabled = wantShadows;
      renderer.shadowMap.autoUpdate = false;
      keyLight.castShadow = wantShadows;
      if (wantShadows) {
        shadowDirty = true;
      }
      if (!wantShadows && keyLight.shadow.map) {
        safeDisposeResource(keyLight.shadow.map);
        keyLight.shadow.map = null;
      }
      if (!wantShadows) {
        activeShadowMapSize = 0;
        activeShadowExtent = 0;
        shadowMapBytes = 0;
        lastShadowCenterX = Number.NaN;
        lastShadowCenterZ = Number.NaN;
      }
      if (wantShadows && prof.shadowMapSize > 0) {
        const nextMapSize = prof.shadowMapSize;
        activeShadowMapSize = nextMapSize;
        shadowMapBytes = nextMapSize * nextMapSize * 4;
        if (keyLight.shadow.mapSize.x !== nextMapSize || keyLight.shadow.mapSize.y !== nextMapSize) {
          keyLight.shadow.mapSize.set(nextMapSize, nextMapSize);
          if (keyLight.shadow.map) {
            safeDisposeResource(keyLight.shadow.map);
            keyLight.shadow.map = null;
          }
        }
        const shadowCamera = keyLight.shadow.camera as THREE.OrthographicCamera;
        const shadowExtent = resolveShadowExtentForTier({
          qualityProfileId: profileId,
          isSoftwareGl: capsRef.current.isSoftwareGl,
        }) || 68;
        if (activeShadowExtent !== shadowExtent || shadowsChanged) {
          activeShadowExtent = shadowExtent;
          shadowCamera.near = 10;
          shadowCamera.far = 220;
          shadowCamera.left = -shadowExtent;
          shadowCamera.right = shadowExtent;
          shadowCamera.top = shadowExtent;
          shadowCamera.bottom = -shadowExtent;
          shadowCamera.updateProjectionMatrix();
          keyLight.shadow.bias = -0.00035;
          keyLight.shadow.normalBias = 0.025;
        }
        syncShadowFrustumCenter(playerState.x, playerState.z, true);
      }
    };

    const syncTexturesForEffectiveTier = (profileId: QualityProfileId) => {
      assetPipeline.setProfile(profileId);
      void textureSetBinding.syncForProfile(profileId);
      syncBakedLightmapsForProfile(profileId);
    };

    const applyQualityProfileLive = (profileId: QualityProfileId, syncStreaming = false) => {
      syncTexturesForEffectiveTier(profileId);
      const graphics = resolveWorldGraphicsPreset({
        qualityProfileId: profileId,
        isSoftwareGl: capsRef.current.isSoftwareGl,
      });
      const nextToneMapping = graphics.toneMapping === 'aces-filmic'
        ? THREE.ACESFilmicToneMapping
        : THREE.NoToneMapping;
      if (renderer.toneMapping !== nextToneMapping) {
        renderer.toneMapping = nextToneMapping;
      }
      const activeTodPreset = NOCTURNE_LIGHTING_PRESETS[settingsRef.current.timeOfDay];
      renderer.toneMappingExposure = Math.max(
        0.75,
        Math.min(1.5, activeTodPreset.exposure * graphics.exposureScale),
      );
      scene.environmentIntensity = Math.max(
        0.2,
        Math.min(2.0, activeTodPreset.environmentIntensity * graphics.environmentIntensityScale),
      );
      applyAdaptiveResolution(profileId);
      applyShadowConfiguration(profileId);
      applyLightingPreset(settingsRef.current.timeOfDay);
      pushBlinkEvent('quality-profile', `${profileId}${syncStreaming ? ':stream' : ''}`);
      if (syncStreaming) {
        runMasterplanStreaming(performance.now(), true);
      }
    };
    applyQualityProfileLive(currentQualityProfile, false);

    const applyThemeToWorld = (next: 'dark' | 'light') => {
      palette.applyTheme(next);
      // Sync world time-of-day naturally with theme (daylight sketchbook vs twilight ink)
      applyLightingPreset(next === 'dark' ? 'night' : 'day');
    };
    applyThemeRef.current = applyThemeToWorld;

    let prevCameraMode = settingsRef.current.cameraMode;
    let prevTimeOfDay = settingsRef.current.timeOfDay;
    let prevDrawDistance = settingsRef.current.drawDistance;
    let prevResolutionScale = settingsRef.current.resolutionScale;

    const applyRenderSettingsLive = () => {
      const s = settingsRef.current;
      const nextPreference = preferenceRef.current;
      const nextEffectiveTier = tierRef.current.tier;
      const preferenceChanged = nextPreference !== appliedQualityPreference;
      const effectiveTierChanged = nextEffectiveTier !== appliedEffectiveTier;
      const detectedTierChanged = detectedTierRef.current !== appliedDetectedTier;
      const capabilitiesChanged = capsRef.current !== appliedCapabilities;
      const hardwareSelectionChanged = detectedTierChanged || capabilitiesChanged;
      const qualitySelectionChanged =
        preferenceChanged || effectiveTierChanged || hardwareSelectionChanged;

      if (qualitySelectionChanged) {
        appliedQualityPreference = nextPreference;
        appliedEffectiveTier = nextEffectiveTier;
        appliedDetectedTier = detectedTierRef.current;
        appliedCapabilities = capsRef.current;
        if (hardwareSelectionChanged) {
          currentHardwareQualityProfileId = selectCurrentHardwareWorldProfile();
        }
        const autoHardwareProfile = currentHardwareQualityProfileId;
        const preferredProfile =
          nextPreference === 'auto' && !preferenceChanged && effectiveTierChanged && !hardwareSelectionChanged
            ? nextEffectiveTier === 'balanced'
              ? 'balanced'
              : nextEffectiveTier === 'lite'
                ? 'mobile'
                : autoHardwareProfile
            : resolvePreferredWorldProfileLocal(autoHardwareProfile);
        if (preferredProfile !== currentQualityProfile) {
          currentQualityProfile = preferredProfile;
          adaptiveResolutionScale = 1.0;
          resolutionCooldownFrames = 0;
          slowFrameStreak = 0;
          fastFrameStreak = 0;
          applyQualityProfileLive(currentQualityProfile, true);
          prevTimeOfDay = s.timeOfDay;
          prevDrawDistance = s.drawDistance;
          prevResolutionScale = s.resolutionScale;
        }
      } else {
        // Keep resolution, lighting, and texture sync completely independent on non-tier setting updates.
        if (s.resolutionScale !== prevResolutionScale) {
          prevResolutionScale = s.resolutionScale;
          applyAdaptiveResolution(currentQualityProfile);
        }
        if (s.timeOfDay !== prevTimeOfDay || s.drawDistance !== prevDrawDistance) {
          prevTimeOfDay = s.timeOfDay;
          prevDrawDistance = s.drawDistance;
          applyLightingPreset(s.timeOfDay);
        }
      }

      // Clean separation between Human Walk modes (first-person / third-person) & Aerial Orbit mode
      if (s.cameraMode !== prevCameraMode) {
        prevCameraMode = s.cameraMode;
        invalidateInput('camera-mode-change');
        cameraOrch.mode = s.cameraMode;
        if (s.cameraMode === 'first-person') {
          masterplanRoamActive = true;
          activeChoreography = null;
          // Preserve the live third-person look direction when entering the eye camera.
          // Keep the grounded capsule exactly where it is; only blend the camera pose.
          playerState.yaw = cameraView.azimuthRad;
          playerState.pitch = cameraView.elevationRad;
          commitPlayerModePose({
            firstPersonFov: 62,
            snap: false,
          });
        } else if (s.cameraMode === 'third-person') {
          isFirstPersonEyeCamActive = false;
          masterplanRoamActive = true;
          activeChoreography = null;
          // Rebuild the collision-aware follow rig from the current eye orientation,
          // then let the shared camera orchestrator blend into the shoulder view.
          commitPlayerModePose({
            hudFov: 62,
            snap: false,
            forceThirdPersonSnap: true,
          });
        } else {
          isFirstPersonEyeCamActive = false;
          // Orbit/Inspection mode elevates above the player's current physical district
          commitPlayerModePose({
            snap: false,
            trackFlight: true,
          });
        }
        updateLocalCharacterVisibility();
      }
      needsRender = true;
      scheduleTick();
    };
    applySettingsRef.current = applyRenderSettingsLive;
    applyLightingPreset(initTod);

    if (!isSw) {
      renderer.compile(scene, camera);
    }

    const moodColorTmp = new THREE.Color();
    let highlightedDistrict: WorldDistrictId = districtRef.current;

    const violetSpillMix = new THREE.Color(0x7c3aed);
    const applyHighlightDistrict = (focusId: WorldDistrictId, snapMood: boolean) => {
      highlightedDistrict = focusId;
      const dMeta = getDistrictById(focusId);
      const activeTod = settingsRef.current.timeOfDay;
      moodColorTmp.setHex(dMeta.moodGlowHex);
      if (activeTod === 'night') {
        moodColorTmp.lerp(violetSpillMix, 0.68);
      } else if (activeTod === 'evening') {
        moodColorTmp.lerp(violetSpillMix, 0.36);
      }
      hubPoint.color.copy(moodColorTmp);
      hubPoint.position.set(dMeta.position.x, 8.2, dMeta.position.z + 4.5);
      if (snapMood) {
        palette.setMood(dMeta.moodSkyHex, dMeta.moodHorizonHex, dMeta.moodGlowHex, isSw ? 1.0 : 0.35);
      }
    };

    const setCameraTargetFromState = () => {
      const mobile = (container.clientWidth || window.innerWidth) < 960;
      const wMode = workspaceModeRef.current;
      const useSanctuaryPose =
        isSanctuaryRef.current &&
        viewModeRef.current === 'district' &&
        cachedSanctuaryLayout !== null;

      const inTaskCourt = useSanctuaryPose && sanctuarySelRef.current.zone === 'tasks' && !sanctuaryEditRef.current;
      const tcLayout = inTaskCourt ? taskCourt.getLayout() : null;
      const focusedTaskNode =
        inTaskCourt && sanctuarySelRef.current.entityType === 'task' && sanctuarySelRef.current.entityId && tcLayout
          ? tcLayout.nodesById[sanctuarySelRef.current.entityId] ?? null
          : null;

      // Save exploration pose when entering Atlas overview so exiting returns cleanly
      const nextViewMode = viewModeRef.current;
      if (nextViewMode === 'overview' && lastViewMode !== 'overview') {
        atlasRoamRequested = false;
        preOverviewDistrict = districtRef.current;
        preOverviewPos = baseCameraPos.clone();
        preOverviewTarget = currentTarget.clone();

        // Entering the city overview is an explicit navigation boundary. Discard stale
        // interior/approach state so the Atlas camera cannot remain trapped in a room.
        activeAtlasTrajectory = null;
        activeChoreography = null;
        activeInteriorDistrictId = null;
        activeMasterplanDistrictId = null;
        masterplanRoamActive = false;
        atlasSelectedDistrictId = null;
        atlasHoveredDistrictId = null;
        atlasSelectedFloorIndex = 0;
        atlasSelectedRoomId = null;
        atlasCameraState = 'CITY_ATLAS';
        masterplan.setBuildingHighlight(null, 'none');
        settingsRef.current = { ...settingsRef.current, cameraMode: 'orbit' };
        updateRenderSettings({ cameraMode: 'orbit' });
        emitChoreographyState('explore', null, null);
        emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);
      }
      const returningFromOverview =
        lastViewMode === 'overview' &&
        nextViewMode !== 'overview' &&
        preOverviewDistrict === districtRef.current &&
        preOverviewPos !== null &&
        preOverviewTarget !== null;
      lastViewMode = nextViewMode;

      const pose = returningFromOverview
        ? {
            position: { x: preOverviewPos!.x, y: preOverviewPos!.y, z: preOverviewPos!.z },
            target: { x: preOverviewTarget!.x, y: preOverviewTarget!.y, z: preOverviewTarget!.z },
          }
        : focusedTaskNode
          ? getFocusedTaskCameraPose(focusedTaskNode, projectsOrigin, { isMobile: mobile })
          : inTaskCourt
            ? getTaskCourtOverviewCameraPose(projectsOrigin, {
                isMobile: mobile,
                focusedRegion: focusedRegionRef.current,
              })
            : useSanctuaryPose
              ? getSanctuaryCameraPose(sanctuarySelRef.current, cachedSanctuaryLayout!, {
                  isMobile: mobile,
                  editing: sanctuaryEditRef.current,
                  origin: projectsOrigin,
                })
              : districtRef.current === 'academy' && nextViewMode === 'district'
                ? (() => {
                    const seg = window.location.pathname.split('/')[2];
                    const ch = getChamberById(seg);
                    const acadCenter = getMasterplanCenterWorld(getMasterplanDistrictById('the-academy'));
                    return {
                      position: {
                        x: acadCenter.x + ch.cameraPosOffset.x,
                        y: Math.max(2.2, ch.cameraPosOffset.y),
                        z: acadCenter.z + ch.cameraPosOffset.z,
                      },
                      target: {
                        x: acadCenter.x + ch.cameraLookOffset.x + (mobile ? 0 : 12),
                        y: Math.max(2.0, ch.cameraLookOffset.y),
                        z: acadCenter.z + ch.cameraLookOffset.z,
                      },
                    };
                  })()
                : getCameraPoseForDistrict(districtRef.current, {
                  isMobile: mobile,
                  viewMode: nextViewMode,
                  workspaceMode: wMode,
                  panelOpen: panelOpenRef.current,
                  activeTab: telemetryRef.current?.activeTab,
                });
      if (viewModeRef.current === 'overview') {
        if (atlasCameraState === 'CITY_ATLAS' || atlasCameraState === 'BUILDING_HOVER') {
          const atlasPose = getCityAtlasDefaultPose({ isMobile: mobile });
          commitPoseIntent(
            {
              position: atlasPose.position,
              target: atlasPose.target,
              fov: atlasPose.fov,
              source: 'atlas-overview',
            },
            { trackFlight: true },
          );
        } else if (atlasCameraState === 'FIRST_PERSON_INTERIOR') {
          commitPlayerModePose({
            firstPersonFov: 58,
            snap: false,
            forceThirdPersonSnap: false,
          });
        } else {
          commitPoseIntent(
            {
              position: { x: baseCameraPos.x, y: baseCameraPos.y, z: baseCameraPos.z },
              target: { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z },
              fov: targetFov,
              source: cameraOrch.activeWriter,
            },
            { snap: false },
          );
        }
      } else if (useSanctuaryPose) {
        const nextFov = focusedTaskNode ? 36 : WORLD_DEFAULT_FOV;
        const entryDist = Math.hypot(
          baseCameraPos.x - pose.position.x,
          baseCameraPos.y - Math.max(2.0, pose.position.y),
          baseCameraPos.z - pose.position.z,
        );
        const shouldSnap = entryDist > 35 || isSw || capsRef.current.reducedMotion;
        commitPoseIntent(
          {
            position: { x: pose.position.x, y: Math.max(2.0, pose.position.y), z: pose.position.z },
            target: pose.target,
            fov: nextFov,
            source: 'sanctuary',
          },
          { snap: shouldSnap, trackFlight: !shouldSnap, commitNow: shouldSnap, forceProjectionUpdate: shouldSnap },
        );
        if (shouldSnap) {
          runMasterplanStreaming(performance.now(), true);
        }
      } else if (isWalkingCameraMode(settingsRef.current.cameraMode)) {
        // In Walk modes (both first-person & third-person), route changes NEVER teleport or collapse camera mode
        masterplanRoamActive = true;
        activeChoreography = null;
        const activeDisplay = getWorldDisplayForUrl(window.location.pathname, window.location.search);
        const insideDisplayRoom =
          activeDisplay !== null && activeInteriorDistrictId === activeDisplay.districtId;
        const splitDesktop =
          !insideDisplayRoom && !mobile && wMode === 'destination' && panelOpenRef.current;
        const hudPose = insideDisplayRoom && activeDisplay
          ? resolveWorldCameraPreset(activeDisplay.districtId, activeDisplay.roomId, activeDisplay.interaction.cameraPreset)
          : null;
        commitPlayerModePose({
          splitDesktop,
          insideDisplayRoom,
          hudFov: hudPose ? hudPose.fov : null,
          firstPersonFov: 58,
          snap: false,
          forceThirdPersonSnap: false,
        });
      } else {
        commitPlayerModePose({
          snap: false,
          trackFlight: true,
        });
      }
      applyHighlightDistrict(districtRef.current, true);

      // Smoothly damp lighting & bloom targets in tick() (zero abrupt snaps)
      const dark = themeRef.current === 'dark';
      const isCalm =
        (wMode === 'focused' && !isSanctuaryRef.current && nextViewMode === 'district' && districtRef.current !== 'home') ||
        (isSanctuaryRef.current && sanctuaryEditRef.current) ||
        inTaskCourt;
      targetHubIntensity = dark ? (isCalm ? 12 : isSanctuaryRef.current ? 18 : 16) : (isCalm ? 4 : 5);
      targetRimIntensity = dark ? (isCalm ? 1.15 : isSanctuaryRef.current ? 1.55 : 1.45) : (isCalm ? 0.45 : 0.58);
    };
    snapTargetRef.current = setCameraTargetFromState;
    applyHighlightDistrict(districtRef.current, true);

    // Orbit / Pan / Zoom + cursor light + pointer parallax state
    let orbitUserActive = false;
    let lastPX = 0;
    let lastPY = 0;
    let pointerGestureCameraMode: WorldPointerCameraMode | null = null;
    let parallaxX = 0;
    let parallaxY = 0;
    let smoothPX = 0;
    let smoothPY = 0;
    let cursorTargetX = 0;
    let cursorTargetZ = 0;
    let cursorCurrentX = 0;
    let cursorCurrentZ = 0;
    let cursorCurrentStrength = 0;
    let scrollTarget = 0;
    let scrollCurrent = 0;
    let transitionVel = 0;
    let hoverPulse = 0;
    let lastHoverCheck = 0;
    let hoveredDistrictId: WorldDistrictId | null = null;
    const inputState = createWorldInputState();
    let wasWorldInputSuspended = false;
    let lastProximityId: WorldDistrictId | null = null;

    // Scratch math objects (zero allocations in animation loop)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    // Dedicated default layer-0 raycaster for interior interactables & physical world display anchors
    const interactableRaycaster = new THREE.Raycaster();
    const floorRaycaster = new THREE.Raycaster();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const groundHit = new THREE.Vector3();
    const pointerNdc = new THREE.Vector2();
    const projVec = new THREE.Vector3();
    const offsetVec = new THREE.Vector3();
    const forwardVec = new THREE.Vector3();
    const rightVec = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);
    const spherical = new THREE.Spherical();
    // Reusable zero-allocation scratch buffers for screen-space physical display projection
    const _portalUnitCorners: [Vec3Like, Vec3Like, Vec3Like, Vec3Like] = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];
    fillUnitFaceCorners(_portalUnitCorners, 0.5);
    const _portalCornerV = new THREE.Vector3();
    const _portalWorldCorners: [Vec3Like, Vec3Like, Vec3Like, Vec3Like] = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];
    const _portalViewProj = new THREE.Matrix4();
    const _portalRect = createEmptyProjectedRect();
    let portalPhaseElapsedSec = 0;
    let portalActiveTxId = 0;
    let portalLastState: string = 'idle';

    const PORTAL_EXPAND_DURATION_SEC = 0.48;
    const PORTAL_REDUCED_DURATION_SEC = 0.16;
    const PORTAL_COLLAPSE_DURATION_SEC = 0.36;

    const isWorldInputSuspended = () =>
      shouldSuspendWorldInput({
        workspaceOpen: panelOpenRef.current && !hudHiddenRef.current,
        portalActive: portalTransitionController.isBlockingWorldInput(),
        isFull3DScene: districtRef.current === 'home' || isSanctuaryRef.current,
      });

    const releasePointerLockSafely = () => {
      releaseCanvasPointerLockSafely(canvas);
      if (inputState.pointerLocked) {
        inputState.pointerLocked = false;
        window.dispatchEvent(new CustomEvent<boolean>(NOCTURNE_POINTER_LOCK_STATE_EVENT, { detail: false }));
      }
      canvas.style.cursor = 'grab';
    };

    const releaseCanvasPointerCapture = (pointerId: number) => {
      releaseCanvasPointerCaptureSafely(canvas, pointerId);
    };

    const invalidateInput = (
      reason: WorldInputInvalidationReason,
      options?: { preservePointerLock?: boolean },
    ) => {
      const wasLocked = inputState.pointerLocked || document.pointerLockElement === canvas;
      const result = invalidateWorldInput(inputState, reason, options);
      for (const pointerId of result.releasedPointerIds) {
        releaseCanvasPointerCapture(pointerId);
      }
      if (result.shouldExitPointerLock && wasLocked) {
        releasePointerLockSafely();
      } else if (wasLocked && (reason === 'pointer-lock-exit' || reason === 'pointer-lock-error')) {
        inputState.pointerLocked = false;
        window.dispatchEvent(new CustomEvent<boolean>(NOCTURNE_POINTER_LOCK_STATE_EVENT, { detail: false }));
        canvas.style.cursor = 'grab';
      } else if (result.hadActiveInput) {
        canvas.style.cursor = inputState.pointerLocked ? 'none' : 'grab';
      }
      if (result.hadActiveInput && !disposed && !glLost) {
        needsRender = true;
        scheduleTick();
      }
    };
    invalidateInputRef.current = (reason) => invalidateInput(reason);

    const captureCurrentCameraPose = (): PortalCameraPose =>
      createPortalCameraSnapshot({
        baseCameraPos,
        currentTarget,
        fov: camera.fov,
        floorY: playerState.y,
        roomId: atlasSelectedRoomId,
        activeInteriorDistrictId,
        activeMasterplanDistrictId,
        presetId: activeCameraPreset,
      });

    const projectDisplayToScreen = (
      displayId: string,
      outRect: ProjectedRect,
      allowFallback = true,
    ): ProjectedRect => {
      const rect = canvas.getBoundingClientRect();
      const vp = {
        left: rect.left,
        top: rect.top,
        width: Math.max(1, rect.width || window.innerWidth),
        height: Math.max(1, rect.height || window.innerHeight),
      };
      const handle = masterplan.displayHandles.get(displayId);
      if (!handle) {
        if (!allowFallback) {
          outRect.left = 0;
          outRect.top = 0;
          outRect.right = 0;
          outRect.bottom = 0;
          outRect.width = 0;
          outRect.height = 0;
          outRect.centerX = 0;
          outRect.centerY = 0;
          outRect.visibleCornerCount = 0;
          outRect.offscreen = true;
          outRect.behindCamera = false;
          outRect.clamped = false;
          outRect.valid = false;
          return outRect;
        }
        return computeFallbackPortalRect(vp, outRect);
      }
      handle.hitMesh.updateWorldMatrix(true, false);
      camera.updateMatrixWorld();
      const mw = handle.hitMesh.matrixWorld;
      for (let i = 0; i < 4; i++) {
        const u = _portalUnitCorners[i];
        _portalCornerV.set(u.x, u.y, u.z).applyMatrix4(mw);
        _portalWorldCorners[i].x = _portalCornerV.x;
        _portalWorldCorners[i].y = _portalCornerV.y;
        _portalWorldCorners[i].z = _portalCornerV.z;
      }
      _portalViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const projected = projectWorldCornersToScreenRect(
        _portalWorldCorners,
        _portalViewProj.elements,
        vp,
        { clampToViewport: true },
        outRect,
      );
      if (allowFallback && (!projected.valid || projected.offscreen)) {
        return computeFallbackPortalRect(vp, outRect);
      }
      return projected;
    };

    const projectDistrictLabels = () => {
      const cw = container.clientWidth || window.innerWidth;
      const ch = container.clientHeight || window.innerHeight;
      const inSanctuary =
        isSanctuaryRef.current &&
        viewModeRef.current === 'district' &&
        cachedSanctuaryLayout !== null;

      const inTaskCourtView =
        inSanctuary &&
        sanctuarySelRef.current.zone === 'tasks' &&
        !sanctuaryEditRef.current &&
        !hudHiddenRef.current;

      // Project interactive 4-region Task Court headers (zero React re-renders per frame)
      const tcLayout = taskCourt.getLayout();
      for (const rId of TASK_REGION_ORDER) {
        const rEl = taskRegionLabelRefs.current[rId];
        if (!rEl) continue;
        const rData = tcLayout?.regions.find((r) => r.id === rId);
        if (!inTaskCourtView || !rData) {
          rEl.style.opacity = '0';
          rEl.style.pointerEvents = 'none';
          continue;
        }
        projVec.set(rData.anchorWorld.x, rData.anchorWorld.y, rData.anchorWorld.z);
        projVec.project(camera);
        const inFront = projVec.z >= -1 && projVec.z <= 1;
        const sx = (projVec.x * 0.5 + 0.5) * cw;
        const sy = (-projVec.y * 0.5 + 0.5) * ch;
        const onScreen = sx > 44 && sx < cw - 44 && sy > 110 && sy < ch - 190;
        if (inFront && onScreen) {
          rEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          const isFocusedRegion = focusedRegionRef.current === rId;
          rEl.style.opacity =
            sanctuarySelRef.current.entityType === 'task'
              ? '0.42'
              : focusedRegionRef.current && !isFocusedRegion
                ? '0.52'
                : '0.96';
          rEl.style.pointerEvents = 'auto';
        } else {
          rEl.style.opacity = '0';
          rEl.style.pointerEvents = 'none';
        }
      }

      // Project interactive 3D sector anchors when inside a Project Sanctuary
      const sanctuaryZones: SanctuaryZoneId[] = ['core', 'tasks', 'roadmap', 'knowledge', 'team'];
      for (const zId of sanctuaryZones) {
        const sEl = sanctuaryLabelRefs.current[zId];
        if (!sEl) continue;
        if (!inSanctuary || hudHiddenRef.current || sanctuaryEditRef.current || inTaskCourtView) {
          sEl.style.opacity = '0';
          sEl.style.pointerEvents = 'none';
          continue;
        }
        const anchor = cachedSanctuaryLayout?.zoneAnchors.find((a) => a.zone === zId);
        if (!anchor) {
          sEl.style.opacity = '0';
          sEl.style.pointerEvents = 'none';
          continue;
        }
        const isSelectedZone = sanctuarySelRef.current.zone === zId;
        const inInspectorMode = sanctuarySelRef.current.zone !== 'core';
        // Avoid floating the active zone's own label over the background while its inspector is already open
        if (inInspectorMode && isSelectedZone) {
          sEl.style.opacity = '0';
          sEl.style.pointerEvents = 'none';
          continue;
        }
        projVec.set(anchor.worldPosition.x, anchor.worldPosition.y, anchor.worldPosition.z);
        projVec.project(camera);
        const inFront = projVec.z >= -1 && projVec.z <= 1;
        const sx = (projVec.x * 0.5 + 0.5) * cw;
        const sy = (-projVec.y * 0.5 + 0.5) * ch;
        const isInspectorOpen = inInspectorMode && cw >= 1024;
        const rightLimit = isInspectorOpen ? cw - 472 : cw - 52;
        const overlapsTitlePlate = sx < 470 && sy < 176;
        const onScreen = sx > 44 && sx < rightLimit && sy > 84 && sy < ch - 84 && !overlapsTitlePlate;
        if (inFront && onScreen) {
          sEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          sEl.style.opacity = inInspectorMode ? '0.58' : isSelectedZone ? '1' : '0.88';
          sEl.style.pointerEvents = 'auto';
        } else {
          sEl.style.opacity = '0';
          sEl.style.pointerEvents = 'none';
        }
      }

      // Legacy floating 3D district sticker labels retired; sanctuary and task-region labels above remain active.
    };

    // Frame pacing with WebGL2 FenceSync afterDraw guard for software Chromium
    let lastTime = performance.now();
    let shaderTime = 1.2;
    const gpuPacer = createGpuFencePacer({
      gl: renderer.getContext(),
      isSoftwareGl: isSw,
      isDisposed: () => disposed,
      isContextLost: () => glLost,
    });
    const isWorldSuppressed = () =>
      shouldSuppressWorldLoop({
        documentHidden: document.hidden,
        panelOpen: panelOpenRef.current,
        hudHidden: hudHiddenRef.current,
        portalBlockingInput: portalTransitionController.isBlockingWorldInput(),
        isSanctuary: isSanctuaryRef.current,
        isHome: districtRef.current === 'home',
        workspaceMode: workspaceModeRef.current,
        viewportWidth: container.clientWidth || window.innerWidth,
        mobileMaxWidth: ADAPTIVE_BREAKPOINTS.mobileMaxWidth,
      });
    const afterDraw = (next: () => void, idleDelayMs = 0) => gpuPacer.afterDraw(next, idleDelayMs);
    scheduleTickImpl = () => {
      if (disposed || glLost || isWorldSuppressed()) return;
      gpuPacer.scheduleImmediate(tick);
    };
    const syncWorldLoopSuspension = () => {
      if (disposed) return;
      if (isWorldSuppressed()) {
        if (!worldLoopSuspended) {
          worldLoopSuspended = true;
          loopSuspendCount += 1;
          pushBlinkEvent('loop-suspend', document.hidden ? 'hidden' : 'suppressed');
          gpuPacer.clearScheduled();
          gpuPacer.flushAllFences();
          physicsAccumulator.reset();
          snapshotPrtPodRenderState(prtPods);
          previousPlayerPhysicsState = playerState;
          lastContinuousRenderTs = 0;
          worldAudio.setWorldActive(false);
        }
        return;
      }
      if (worldLoopSuspended) {
        worldLoopSuspended = false;
        loopResumeCount += 1;
        pushBlinkEvent('loop-resume', 'active');
        lastTime = performance.now();
        lastContinuousRenderTs = 0;
        physicsAccumulator.reset();
        snapshotPrtPodRenderState(prtPods);
        previousPlayerPhysicsState = playerState;
        if (worldAudioStarted) worldAudio.setWorldActive(true);
        if (!glLost) {
          needsRender = true;
          scheduleTick();
        }
      }
    };
    syncLoopSuspensionRef.current = syncWorldLoopSuspension;
    worldLoopSuspended = isWorldSuppressed();

    requestRenderRef.current = () => {
      if (glLost) return;
      needsRender = true;
      if (isWorldSuppressed()) {
        syncWorldLoopSuspension();
        return;
      }
      scheduleTick();
    };

    const tick = () => {
      gpuPacer.consumeRafId();
      if (disposed || glLost) return;
      if (isWorldSuppressed()) {
        // Pure event-driven suspension: zero polling timers, zero rAF, zero draw calls.
        syncWorldLoopSuspension();
        return;
      }
      worldLoopSuspended = false;

      const now = performance.now();
      const tickStartMs = now;
      const rawDtSec = Math.min(0.25, Math.max(0.001, (now - lastTime) / 1000));
      const dt = Math.min(0.05, rawDtSec);
      lastTime = now;
      const fixedStep = physicsAccumulator.advance(rawDtSec);
      worldPerf.totalFixedSteps += fixedStep.steps;
      if (fixedStep.steps > 1) {
        worldPerf.fixedStepCatchupCount += fixedStep.steps - 1;
      }

      // Movement: true First-Person (1.72 m eye height, mouse-look, walk/sprint, virtual joystick) OR Orbit free-roam
      // Never override Project Sanctuary / Task Court camera when inside a project workspace
      const inSanctuaryCamera =
        isSanctuaryRef.current &&
        viewModeRef.current === 'district' &&
        cachedSanctuaryLayout !== null;
      if (viewModeRef.current !== 'overview') atlasRoamRequested = false;
      const isAtlasInterior = atlasCameraState === 'FIRST_PERSON_INTERIOR' && !activeAtlasTrajectory;
      const preTransitionOwner = resolveActiveCameraTransitionOwner({
        hasTransitJourney: Boolean(activeTransitJourney),
        hasCinematicEntry: Boolean(activeCinematicEntry),
        hasAtlasTrajectory: Boolean(activeAtlasTrajectory),
        hasPresetTransition: Boolean(activePresetTransition),
        hasChoreography: Boolean(activeChoreography),
      });
      const transitionBlocksPlayerCamera =
        preTransitionOwner === 'transit' ||
        preTransitionOwner === 'cinematic-entry' ||
        preTransitionOwner === 'atlas-trajectory' ||
        preTransitionOwner === 'preset-transition';
      const isFP =
        isWalkingCameraMode(settingsRef.current.cameraMode) &&
        (viewModeRef.current !== 'overview' || isAtlasInterior || atlasRoamRequested) &&
        !inSanctuaryCamera &&
        !transitionBlocksPlayerCamera;
      const isThirdPerson = isFP && settingsRef.current.cameraMode === 'third-person';
      let thirdPersonOwnsCamera = false;
      isThirdPersonActive = false;
      const inputSuspendedNow = isWorldInputSuspended();
      if (inputSuspendedNow && !wasWorldInputSuspended) {
        invalidateInput('world-suspended');
      }
      wasWorldInputSuspended = inputSuspendedNow;
      const transformationWasActive = Boolean(worldFormState.transition);
      if (transformationWasActive) {
        const transitionStep = stepWorldTransformation(worldFormState, dt);
        worldFormState = transitionStep.state;
        transformationProgress = transitionStep.progress;
        needsRender = true;
        if (transitionStep.completed && transitionStep.completedForm) {
          // Preserve the player's world position and heading. The same physical actor
          // simply changes its handling envelope; no second entity is spawned.
          playerState = {
            ...playerState,
            vx: 0,
            vy: 0,
            vz: 0,
            speedMps: 0,
            isRunning: false,
            ridingElevatorId: null,
            dashRemainingSec: 0,
            dashCooldownRemainingSec: 0,
            dashDirX: 0,
            dashDirZ: 0,
          };
          transformationProgress = 0;
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_FORM_STATE_EVENT, {
              detail: { form: transitionStep.completedForm, transitioning: false },
            }),
          );
          window.dispatchEvent(
            new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
              detail: {
                id: 'player:form',
                state: 'completed',
                label: transitionStep.completedForm === 'vehicle' ? 'Hover vehicle deployed.' : 'Character restored.',
              },
            }),
          );
        }
      }
      const effectiveMove = getEffectiveMovementVector(inputState, {
        suspended: inputSuspendedNow || transformationWasActive,
      });
      const moveX = effectiveMove.moveX;
      const moveZ = effectiveMove.moveZ;

      if (isFP) {
        const holdingSprint = effectiveMove.holdingSprint;
        const pace = holdingSprint ? 'sprint' : 'run';
        const isRunning = true;
        const vehicleMode = worldFormState.form === 'vehicle' && !transformationWasActive;
        const vehicleBoosting = vehicleMode && (holdingSprint || inputState.vehicleBoostActive);
        const vehicleSpeedLimit = vehicleBoosting ? VEHICLE_BOOST_SPEED_MPS : VEHICLE_MAX_SPEED_MPS;
        const previousPlayerYaw = playerState.yaw;
        // Fixed-timestep simulation (60 Hz) with bounded catch-up keeps jump arcs,
        // acceleration, dash bursts, PRT pods, and wall collision deterministic across 30/60/120/144 Hz monitors.
        const stepCount = fixedStep.steps;
        let dashActivatedThisFrame = false;
        if (stepCount > 0) {
          const requestedJump = inputState.jumpPressed;
          const requestedDash = inputState.dashPressed;
          const wasGroundedBeforeStep = playerState.grounded;
          const prevDashRemainingSec = playerState.dashRemainingSec;
          for (let sub = 0; sub < stepCount; sub++) {
            const beforeDashRem = playerState.dashRemainingSec;
            const beforeDashCooldown = playerState.dashCooldownRemainingSec;
            previousPlayerPhysicsState = playerState;
            playerState = stepPlayerPhysics(
              playerState,
              {
                moveX,
                moveZ,
                run: isRunning,
                pace,
                worldHalfExtentM: WORLD_ENVELOPE.lengthM * 0.5 - 80,
                referenceYaw: cameraView.azimuthRad,
                controlScheme: isThirdPerson ? 'camera-relative' : 'character-relative',
                useAcceleration: true,
                jumpPressed: sub === 0 ? requestedJump : false,
                dashPressed: sub === 0 ? requestedDash : false,
                vehicleMode,
                vehicleBoost: vehicleBoosting,
              },
              physicsWorld,
              fixedStep.fixedDt,
            );
            if (sub === 0 && requestedDash && !vehicleMode) {
              if (
                (beforeDashRem <= 0 && playerState.dashRemainingSec > 0) ||
                (beforeDashCooldown <= 0 && playerState.dashCooldownRemainingSec > 0)
              ) {
                dashActivatedThisFrame = true;
              }
            }

            // Locate player once per fixed substep and reuse for both PRT context and dynamic collision.
            const localLoc = locatePlayerInWorld(playerState.x, playerState.y, playerState.z);
            const localRoomScope =
              localLoc.insideBuilding && localLoc.roomId
                ? localLoc.roomId
                : 'exterior';
            const localDistrictId = localLoc.districtId;

            // Advance existing PRT transit pods on the same 60 Hz fixed step with world/player awareness.
            // Refresh remote obstacle cache once per frame (sub === 0) and reuse across catch-up substeps.
            stepPrtPods(prtPods, fixedStep.fixedDt, buildPrtPodStepContext(localLoc, sub > 0));

            // Resolve real dynamic collisions (local ↔ remote players/vehicles ↔ PRT transit pods)
            const remoteNearby = remoteAvatars.getDynamicEntities(
              playerState.x,
              playerState.z,
              24,
              dynamicRemoteScratch,
            );
            const prtNearby =
              localRoomScope === 'exterior'
                ? getPrtPodDynamicEntities(prtPods, playerState.x, playerState.z, 24, dynamicPrtScratch)
                : (dynamicPrtScratch.length = 0, dynamicPrtScratch);
            lastPrtNearbyIds.length = 0;
            for (let i = 0; i < prtNearby.length; i++) {
              lastPrtNearbyIds.push(prtNearby[i].id);
            }
            if (remoteNearby.length > 0 || prtNearby.length > 0) {
              const localId = 'local-player';
              const localEnt: DynamicEntity = vehicleMode
                ? createPlayerVehicleEntity({
                    id: localId,
                    source: 'local',
                    x: playerState.x,
                    y: playerState.y,
                    z: playerState.z,
                    prevX: previousPlayerPhysicsState.x,
                    prevZ: previousPlayerPhysicsState.z,
                    vx: playerState.vx,
                    vy: playerState.vy,
                    vz: playerState.vz,
                    yaw: playerState.yaw,
                    roomScope: localRoomScope,
                    districtId: localDistrictId,
                    kinematic: false,
                  })
                : createPlayerPedEntity({
                    id: localId,
                    source: 'local',
                    x: playerState.x,
                    y: playerState.y,
                    z: playerState.z,
                    prevX: previousPlayerPhysicsState.x,
                    prevZ: previousPlayerPhysicsState.z,
                    vx: playerState.vx,
                    vy: playerState.vy,
                    vz: playerState.vz,
                    yaw: playerState.yaw,
                    roomScope: localRoomScope,
                    districtId: localDistrictId,
                    kinematic: false,
                  });
              dynamicSolverInput.length = 0;
              dynamicSolverInput.push(localEnt);
              for (let i = 0; i < remoteNearby.length; i++) {
                dynamicSolverInput.push(remoteNearby[i]);
              }
              for (let i = 0; i < prtNearby.length; i++) {
                dynamicSolverInput.push(prtNearby[i]);
              }
              const dynResult = solveDynamicCollisions(
                dynamicSolverInput,
                localId,
                dynamicCollisionStats,
                2,
                dynamicCollisionScratch,
              );
              if (dynResult.events.length > 0) {
                // Only apply horizontal push when candidate position remains clear of static walls/pillars.
                const candX = playerState.x + dynResult.localDeltaX;
                const candZ = playerState.z + dynResult.localDeltaZ;
                const nearbySolids = queryPhysicsWorldSolids(
                  physicsWorld,
                  candX,
                  candZ,
                  vehicleMode ? 2.2 : 1.0,
                );
                let blockedByWall = false;
                const r = vehicleMode ? 0.85 : 0.30;
                for (let i = 0; i < nearbySolids.length; i++) {
                  const c = nearbySolids[i];
                  if (playerState.y + 1.4 <= c.minY || playerState.y >= c.maxY) continue;
                  if (candX + r > c.minX && candX - r < c.maxX && candZ + r > c.minZ && candZ - r < c.maxZ) {
                    blockedByWall = true;
                    break;
                  }
                }
                const nextX = blockedByWall ? playerState.x : candX;
                const nextZ = blockedByWall ? playerState.z : candZ;
                let nextVx = dynResult.localVx;
                let nextVz = dynResult.localVz;
                if (vehicleMode && dynResult.vehicleBrakingFactor < 1) {
                  nextVx *= dynResult.vehicleBrakingFactor;
                  nextVz *= dynResult.vehicleBrakingFactor;
                } else if (
                  !vehicleMode &&
                  !blockedByWall &&
                  Math.hypot(dynResult.pedestrianKnockbackVx, dynResult.pedestrianKnockbackVz) > 0.05
                ) {
                  nextVx = dynResult.pedestrianKnockbackVx;
                  nextVz = dynResult.pedestrianKnockbackVz;
                }
                playerState = {
                  ...playerState,
                  x: nextX,
                  z: nextZ,
                  vx: nextVx,
                  vz: nextVz,
                  speedMps: Math.hypot(nextVx, nextVz),
                };
                // Propagate controlled braking/backup onto struck PRT pods without derailing them.
                // Edge-gate resting contacts so standing against a parked pod counts once per contact episode.
                stepContactPodIds.clear();
                for (let i = 0; i < dynResult.events.length; i++) {
                  const ev = dynResult.events[i];
                  const podId = ev.entityAId.startsWith('pod-veh-')
                    ? ev.entityAId
                    : ev.entityBId.startsWith('pod-veh-')
                      ? ev.entityBId
                      : null;
                  if (podId) {
                    stepContactPodIds.add(podId);
                    let struckPodSpeed = 0;
                    for (let p = 0; p < prtPods.length; p++) {
                      if (prtPods[p].id === podId) {
                        struckPodSpeed = prtPods[p].speedMps;
                        break;
                      }
                    }
                    const isFresh = !activePrtContactIds.has(podId);
                    if (isFresh || struckPodSpeed > 0.15) {
                      applyPrtPodCollisionImpact(prtPods, podId, ev.vehicleBrakeFactor ?? 0.55, 0.05);
                    }
                  }
                }
                for (const id of activePrtContactIds) {
                  if (!stepContactPodIds.has(id)) activePrtContactIds.delete(id);
                }
                for (const id of stepContactPodIds) activePrtContactIds.add(id);
              } else {
                activePrtContactIds.clear();
              }
            } else {
              activePrtContactIds.clear();
            }
          }
          if (requestedJump && wasGroundedBeforeStep && !playerState.grounded && playerState.vy > 0) {
            worldAudio.playCue('jump');
          }
          if (requestedDash && prevDashRemainingSec <= 0 && playerState.dashRemainingSec > 0) {
            dashActivatedThisFrame = true;
          }
          if (dashActivatedThisFrame) {
            dashDiagnostics.activationCount += 1;
            dashDiagnostics.lastActivatedAtMs = Date.now();
            dashDiagnostics.lastRejectionReason = null;
            worldAudio.playCue('dash');
            window.dispatchEvent(
              new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                detail: { id: 'player:dash', state: 'activated', label: 'Dash!' },
              }),
            );
          } else if (requestedDash && vehicleMode) {
            dashDiagnostics.rejectionCount += 1;
            dashDiagnostics.lastRejectionReason = 'vehicle-mode';
          } else if (requestedDash && playerState.dashCooldownRemainingSec > 0) {
            const remaining = playerState.dashCooldownRemainingSec.toFixed(1);
            dashDiagnostics.rejectionCount += 1;
            dashDiagnostics.lastRejectionReason = 'cooldown';
            window.dispatchEvent(
              new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                detail: { id: 'player:dash', state: 'error', label: `Dash recharging (${remaining}s).` },
              }),
            );
          }
          // Ability requests are one-shot edges: consume only after a real physics substep runs.
          inputState.jumpPressed = false;
          inputState.dashPressed = false;
        }
        if (vehicleMode && stepCount > 0) {
          // Keep the camera's orbit offset while the vehicle itself steers beneath it.
          const rawYawDelta = playerState.yaw - previousPlayerYaw;
          const yawDelta = ((rawYawDelta + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          cameraView = createCameraViewAngles(cameraView.azimuthRad + yawDelta, cameraView.elevationRad);
        }
        const renderPlayerState = interpolatePlayerPhysicsState(
          previousPlayerPhysicsState,
          playerState,
          fixedStep.alpha,
        );
        const dashFovKick =
          !vehicleMode &&
          (playerState.dashRemainingSec > 0 || renderPlayerState.dashRemainingSec > 0 || dashActivatedThisFrame) &&
          !capsRef.current.reducedMotion
            ? 4.5
            : 0;
        const cameraYawOffset = Math.atan2(
          Math.sin(cameraView.azimuthRad - playerState.yaw),
          Math.cos(cameraView.azimuthRad - playerState.yaw),
        );
        const renderCameraYaw = renderPlayerState.yaw + cameraYawOffset;
        const renderCameraPlayerState: PlayerPhysicsState = {
          ...renderPlayerState,
          yaw: renderCameraYaw,
          pitch: cameraView.elevationRad,
        };
        const renderedVehicleSpeedRatio = vehicleMode
          ? Math.max(0, Math.min(1, renderPlayerState.speedMps / vehicleSpeedLimit))
          : 0;
        const renderedFov = vehicleMode
          ? Math.min(78, targetFov + renderedVehicleSpeedRatio * 11)
          : Math.min(78, targetFov + dashFovKick);
        const bob =
          !isThirdPerson &&
          renderPlayerState.grounded &&
          renderPlayerState.speedMps > 0.25 &&
          settingsRef.current.ambientMotion &&
          !capsRef.current.reducedMotion
            ? Math.sin(shaderTime * (renderPlayerState.isRunning ? 10.5 : 7.0)) * 0.026
            : 0;
        const viewW = container.clientWidth || window.innerWidth;
        const splitDesktop =
          viewW >= 960 &&
          workspaceModeRef.current === 'destination' &&
          panelOpenRef.current &&
          !activeInteriorDistrictId;
        const isStationaryAtPlaza =
          Math.hypot(moveX, moveZ) <= 0.01 &&
          playerState.grounded &&
          playerState.y < 1.2;

        if (!isThirdPerson && splitDesktop && isStationaryAtPlaza) {
          isFirstPersonEyeCamActive = false;
          const targetDistrictId =
            activeMasterplanDistrictId ??
            resolveMasterplanDistrictForRoute(window.location.pathname, window.location.search);
          const activeSpec =
            MEGABUILDING_SPECS.find((b) => b.districtId === targetDistrictId) ?? MEGABUILDING_SPECS[0];
          const sp = activeSpec.plazaSpawnLocal;
          const ox = -Math.sin(sp.yaw);
          const oz = -Math.cos(sp.yaw);
          const fx = -ox;
          const fz = -oz;
          const rx = -fz;
          const rz = fx;
          const chSweep =
            districtRef.current === 'academy'
              ? (() => {
                  const seg = window.location.pathname.split('/')[2];
                  const idx = Math.max(0, Number(getChamberById(seg).index) - 1);
                  return (idx - 4.5) * 7.5;
                })()
              : 0;
          const halfSpan = Math.abs(ox) > 0.5 ? activeSpec.widthM * 0.5 : activeSpec.depthM * 0.5;
          const camDist = halfSpan + 92;
          const sideOffset = -32 + chSweep;
          const camX = activeSpec.worldCenterX + ox * camDist + rx * sideOffset;
          const camZ = activeSpec.worldCenterZ + oz * camDist + rz * sideOffset;
          const camY = 36.0;
          const tgtX = activeSpec.worldCenterX + ox * (halfSpan * 0.2) + rx * 42;
          const tgtY = 12.0;
          const tgtZ = activeSpec.worldCenterZ + oz * (halfSpan * 0.2) + rz * 42;
          const snapSplit = Math.hypot(baseCameraPos.x - camX, baseCameraPos.y - camY, baseCameraPos.z - camZ) > 15;
          commitPoseIntent(
            {
              position: { x: camX, y: camY, z: camZ },
              target: { x: tgtX, y: tgtY, z: tgtZ },
              fov: 50,
              source: 'split-plaza',
            },
            { snap: snapSplit },
          );
          if (!snapSplit) {
            baseCameraPos.lerp(desiredPos, Math.min(1, dt * 6));
            currentTarget.lerp(desiredTarget, Math.min(1, dt * 6));
            cameraOrch.interpolated.position.x = baseCameraPos.x;
            cameraOrch.interpolated.position.y = baseCameraPos.y;
            cameraOrch.interpolated.position.z = baseCameraPos.z;
            cameraOrch.interpolated.target.x = currentTarget.x;
            cameraOrch.interpolated.target.y = currentTarget.y;
            cameraOrch.interpolated.target.z = currentTarget.z;
            if (baseCameraPos.distanceTo(desiredPos) > 0.35 || currentTarget.distanceTo(desiredTarget) > 0.35) {
              needsRender = true;
            }
          }
          flightTotalDist = 0;
          cameraOrch.flightTotalDist = 0;
        } else if (isThirdPerson) {
          isFirstPersonEyeCamActive = false;
          isThirdPersonActive = true;
          thirdPersonOwnsCamera = true;
          syncCameraDoorMap();
          thirdPersonState = stepThirdPersonCamera(
            thirdPersonState,
            {
              playerX: renderPlayerState.x,
              playerY: renderPlayerState.y,
              playerZ: renderPlayerState.z,
              playerYaw: renderCameraYaw,
              playerPitch: cameraView.elevationRad,
              configuredDistanceM: vehicleMode
                ? Math.max(settingsRef.current.thirdPersonDistanceM, 6.4)
                : settingsRef.current.thirdPersonDistanceM,
              reducedMotion: capsRef.current.reducedMotion,
              doorMap: cameraDoorMap,
              isColliderSolid: isCameraColliderSolid,
            },
            physicsWorld.colliders,
            dt,
          );
          commitPoseIntent(
            resolveThirdPersonRigPose({
              rig: thirdPersonState,
              splitDesktop,
              hudFov: vehicleMode || dashFovKick > 0 ? renderedFov : null,
            }),
            { snap: true },
          );
          if (!thirdPersonState.settled) {
            needsRender = true;
          }
        } else {
          isFirstPersonEyeCamActive = true;
          commitPoseIntent(
            resolveFirstPersonEyePose({
              player: renderCameraPlayerState,
              eyeHeightM: vehicleMode ? 1.18 : PLAYER_EYE_HEIGHT_M,
              splitDesktop,
              insideDisplayRoom: Boolean(activeInteriorDistrictId),
              baseFov: renderedFov,
              bobOffsetM: bob,
            }),
            { snap: true },
          );
        }
        if (
          Math.hypot(moveX, moveZ) > 0.01 ||
          !playerState.grounded ||
          playerState.dashRemainingSec > 0 ||
          dashActivatedThisFrame ||
          inputState.dashPressed ||
          inputState.jumpPressed ||
          (!vehicleMode && playerState.speedMps > 0.05) ||
          physicsWorld.elevators.some((e) => e.moving) ||
          (vehicleMode && playerState.speedMps > 0.05) ||
          transformationWasActive
        ) {
          interruptChoreography();
          needsRender = true;
        }
      } else {
        isFirstPersonEyeCamActive = false;
        lastPrtNearbyIds.length = 0;
        // First-/third-person calls stepPlayerPhysics, which advances these mechanisms
        // alongside capsule movement. Orbit mode has no player physics step, so it
        // advances the same mechanisms and PRT pods here instead (exactly once per fixed substep).
        const transitContext = fixedStep.steps > 0 ? buildPrtPodStepContext(undefined, false) : undefined;
        for (let sub = 0; sub < fixedStep.steps; sub++) {
          stepDoors(physicsWorld.doors, playerState.x, playerState.y, playerState.z, fixedStep.fixedDt);
          stepElevators(physicsWorld.elevators, fixedStep.fixedDt, physicsWorld.doors);
          stepPrtPods(prtPods, fixedStep.fixedDt, transitContext);
        }
        // Do not carry queued movement abilities into an aerial/transition camera mode.
        inputState.jumpPressed = false;
        inputState.dashPressed = false;
      }

      for (const elevator of physicsWorld.elevators) {
        if (elevator.moving) {
          elevatorsPreviouslyMoving.add(elevator.id);
        } else if (elevatorsPreviouslyMoving.delete(elevator.id)) {
          worldAudio.playCue('elevator-arrive');
        }
      }

      syncLocalCharacter(
        dt,
        interpolatePlayerPhysicsState(previousPlayerPhysicsState, playerState, fixedStep.alpha),
      );

      const remoteBudget =
        currentQualityProfile === 'ultra' || currentQualityProfile === 'high'
          ? { maxVisible: 24, maxFullDetail: 12, simplifiedDistanceM: 32, maxDistanceM: 140 }
          : currentQualityProfile === 'balanced'
            ? { maxVisible: 18, maxFullDetail: 8, simplifiedDistanceM: 26, maxDistanceM: 110 }
            : { maxVisible: 12, maxFullDetail: 6, simplifiedDistanceM: 22, maxDistanceM: 90 };
      const remoteStepStart = performance.now();
      const remotesNeedRender = remoteAvatars.update(dt, camera.position, {
        reducedMotion: capsRef.current.reducedMotion,
        budget: remoteBudget,
        camera,
      });
      remoteAvatarCpuBuffer.record(performance.now() - remoteStepStart);
      if (remotesNeedRender) needsRender = true;
      syncShadowFrustumCenter(playerState.x, playerState.z);

      // Keep train simulation at frame precision and sync PRT pods on EVERY rendered frame
      // with fixed-step interpolation alpha regardless of quality profile to eliminate 30 Hz judder.
      stepMaglevTrains(maglevTrains, dt);
      worldPerf.totalMaglevSteps += 1;
      worldPerf.lastWorldUpdateMs = performance.now() - tickStartMs;
      for (let p = 0; p < prtPods.length; p++) {
        const pod = prtPods[p];
        const yawDelta = Math.abs(Math.atan2(
          Math.sin(pod.yaw - (pod.prevYaw ?? pod.yaw)),
          Math.cos(pod.yaw - (pod.prevYaw ?? pod.yaw)),
        ));
        const posDelta =
          Math.abs(pod.x - (pod.prevX ?? pod.x)) + Math.abs(pod.z - (pod.prevZ ?? pod.z));
        if (pod.speedMps > 0.1 || posDelta > 1e-4 || yawDelta > 1e-4) {
          const dx = pod.x - camera.position.x;
          const dz = pod.z - camera.position.z;
          if (dx * dx + dz * dz <= 180 * 180) {
            needsRender = true;
            break;
          }
        }
      }
      lastPrtInterpolationAlpha = Math.max(0, Math.min(1, fixedStep.alpha));
      const renderSyncStartMs = performance.now();
      masterplan.syncTransit(maglevTrains, prtPods, shaderTime, lastPrtInterpolationAlpha);
      worldPerf.lastRenderSyncMs = performance.now() - renderSyncStartMs;
      if (lastTransitRenderSyncAtMs > 0) {
        const frameGapMs = now - lastTransitRenderSyncAtMs;
        if (frameGapMs > 1 && frameGapMs < 500) {
          const instHz = 1000 / frameGapMs;
          transitRenderSyncHz = transitRenderSyncHz > 0 ? transitRenderSyncHz * 0.8 + instHz * 0.2 : instHz;
        }
      }
      lastTransitRenderSyncAtMs = now;

      if (activeTransitJourney) {
        activeTransitJourney.elapsedSec += dt;
        const jp = sampleTransitJourney(activeTransitJourney);
        // Lead the maglev camera slightly ahead along the track (offsetting past any station canopy / parked nose)
        const camLeadSec = activeTransitJourney.mode === 'maglev' ? 0.55 : 0.15;
        const camSample = sampleTransitJourney({
          ...activeTransitJourney,
          elapsedSec: Math.min(activeTransitJourney.durationSec, activeTransitJourney.elapsedSec + camLeadSec),
        });
        const lookAhead = sampleTransitJourney({
          ...activeTransitJourney,
          elapsedSec: Math.min(activeTransitJourney.durationSec, activeTransitJourney.elapsedSec + camLeadSec + 0.5),
        });
        const forwardClearM = activeTransitJourney.mode === 'maglev' ? 24 : 4;
        const camX = camSample.x + Math.sin(camSample.yaw) * forwardClearM * (1 - jp.progress * 0.65);
        const camZ = camSample.z + Math.cos(camSample.yaw) * forwardClearM * (1 - jp.progress * 0.65);
        const camY = camSample.y + (activeTransitJourney.mode === 'maglev' ? 1.85 : 0);
        commitPoseIntent(
          {
            position: { x: camX, y: camY, z: camZ },
            target: {
              x: lookAhead.x + Math.sin(lookAhead.yaw) * 42,
              y: camY - 0.55,
              z: lookAhead.z + Math.cos(lookAhead.yaw) * 42,
            },
            fov: targetFov,
            source: 'transit',
          },
          { snap: true },
        );
        needsRender = true;

        if (now - lastOrientationEmit >= 120) {
          lastOrientationEmit = now;
          window.dispatchEvent(
            new CustomEvent<TransitJourneySnapshot>(NOCTURNE_TRANSIT_JOURNEY_EVENT, {
              detail: {
                active: true,
                mode: activeTransitJourney.mode,
                lineName: activeTransitJourney.lineName,
                fromName: activeTransitJourney.fromName,
                toName: activeTransitJourney.toName,
                toStationId: activeTransitJourney.toStationId,
                progress: jp.progress,
                etaSec: jp.etaSec,
              },
            }),
          );
        }

        if (jp.done) {
          completeTransitJourney();
        }
      }

      // Synchronize 3D sliding entrance doors, elevator cabs, and occupancy-responsive lighting
      masterplan.syncMechanicals(physicsWorld.doors, physicsWorld.elevators, playerState.x, playerState.z);

      // Update throttled orientation & contextual interaction snapshot (<= 8 Hz, zero 60Hz React churn)
      if (now - lastOrientationEmit >= 125) {
        lastOrientationEmit = now;
        const loc = locatePlayerInWorld(playerState.x, playerState.y, playerState.z);

        // Physical occupancy is authoritative during on-foot World exploration.
        // Keep camera/building identity synchronized even when a player enters or
        // leaves through a real door without using the scripted room-entry/exit UI.
        if (
          viewModeRef.current !== 'overview' &&
          !inSanctuaryCamera &&
          !activeAtlasTrajectory &&
          !activeCinematicEntry &&
          !activePresetTransition &&
          !activeChoreography
        ) {
          const occupiedDistrictId = loc.insideBuilding ? loc.districtId : null;
          if (occupiedDistrictId !== activeInteriorDistrictId) {
            if (occupiedDistrictId) {
              const building = getAtlasBuilding(occupiedDistrictId);
              const matchingRoom = loc.roomId ? getAtlasRoom(occupiedDistrictId, loc.roomId) : null;
              activeMasterplanDistrictId = occupiedDistrictId;
              activeInteriorDistrictId = occupiedDistrictId;
              activeAnchorId = DISTRICT_ARCHITECTURE_SPECS[occupiedDistrictId].anchors[0]?.id ?? null;
              atlasSelectedDistrictId = occupiedDistrictId;
              atlasHoveredDistrictId = null;
              atlasSelectedFloorIndex = matchingRoom?.floor.index ?? loc.floorIndex;
              atlasSelectedRoomId = matchingRoom?.room.roomId ?? building.mainEntranceRoomId;
              atlasCameraState = 'FIRST_PERSON_INTERIOR';
              activeCameraPreset = 'free';
              cameraHistoryStack.length = 0;
              masterplanRoamActive = true;
              emitAtlasState('FIRST_PERSON_INTERIOR', occupiedDistrictId, atlasSelectedFloorIndex, atlasSelectedRoomId);
            } else {
              // Crossing back outside the shell clears physical room ownership immediately.
              activeInteriorDistrictId = null;
              activeAnchorId = null;
              activeCameraPreset = 'free';
              cameraHistoryStack.length = 0;
              atlasSelectedFloorIndex = 0;
              atlasSelectedRoomId = null;
              if (loc.nearPlaza) {
                activeMasterplanDistrictId = loc.districtId;
                atlasSelectedDistrictId = loc.districtId;
                atlasCameraState = 'BUILDING_OVERVIEW';
                emitAtlasState('BUILDING_OVERVIEW', loc.districtId, 0, null);
              } else {
                activeMasterplanDistrictId = null;
                atlasSelectedDistrictId = null;
                atlasHoveredDistrictId = null;
                atlasCameraState = 'CITY_ATLAS';
                masterplan.setBuildingHighlight(null, 'none');
                emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);
              }
              masterplanRoamActive = true;
            }
            emitCameraState(false);
          }
        }

        // First try compact center-screen raycast against building interactables
        let hitInteractable: WorldBuildingInteractable | null = null;
        if (isFP && masterplan.interactableMeshes.length > 0) {
          interactRaycaster.setFromCamera(centerNdc, camera);
          const hits = interactRaycaster.intersectObjects(masterplan.interactableMeshes, false);
          if (hits.length > 0) {
            const hitId = hits[0].object.userData?.interactableId as string | undefined;
            if (hitId) {
              hitInteractable = interactablesById.get(hitId) ?? null;
            }
          }
        }
        // Fallback: closest interactable within comfortable arm/portal reach (works cleanly on mobile)
        let bestDist = Infinity;
        if (!hitInteractable) {
          for (const item of worldInteractables) {
            if (Math.abs(item.worldY - (playerState.y + 1.4)) > 2.4) continue;
            const d = Math.hypot(item.worldX - playerState.x, item.worldZ - playerState.z);
            const reach = item.kind === 'door' ? 7.5 : 4.6;
            if (d < reach && d < bestDist) {
              bestDist = d;
              hitInteractable = item;
            }
          }
        } else {
          bestDist = Math.hypot(hitInteractable.worldX - playerState.x, hitInteractable.worldZ - playerState.z);
        }

        currentNearbyInteractable = hitInteractable
          ? {
              id: hitInteractable.id,
              kind: hitInteractable.kind,
              label: hitInteractable.label,
              subtitle: hitInteractable.subtitle,
              actionLabel: hitInteractable.actionLabel,
              distanceM: Number(bestDist.toFixed(1)),
              districtId: hitInteractable.districtId,
              route: hitInteractable.route,
              roomId: hitInteractable.roomId,
              doorId: hitInteractable.doorId,
              elevatorId: hitInteractable.elevatorId,
              targetFloor: hitInteractable.targetFloor,
              stationId: hitInteractable.stationId,
              podStopId: hitInteractable.podStopId,
              destinationStationId: hitInteractable.destinationStationId,
              lineId: hitInteractable.lineId,
            }
          : null;

        // Discover nearest station when player physically visits it
        const nearSt = getStationByDistrict(loc.districtId);
        if (Math.hypot(playerState.x - nearSt.x, playerState.z - nearSt.z) < 42) {
          markStationDiscovered(nearSt.id);
        }
        window.dispatchEvent(
          new CustomEvent<TransitLiveStatusSnapshot>(NOCTURNE_TRANSIT_STATUS_EVENT, {
            detail: {
              activeStationId: nearSt.id,
              trains: maglevTrains.map((t) => {
                const line = MAGLEV_LINES.find((l) => l.id === t.lineId);
                const nextSt = getStationById(t.nextStationId);
                return {
                  trainId: t.id,
                  lineId: t.lineId,
                  lineName: line?.name ?? t.lineId,
                  nextStationId: t.nextStationId,
                  nextStationName: nextSt?.shortName ?? t.nextStationId,
                  etaSec: t.etaSec,
                  stoppedAtStationId: t.stoppedAtStationId,
                  doorsOpen: t.doorProgress > 0.5,
                };
              }),
              discoveredStationIds: [...discoveredStations],
            },
          }),
        );

        let activeElevator: ElevatorHudState | null = null;
        if (playerState.ridingElevatorId) {
          const el = physicsWorld.elevators.find((e) => e.id === playerState.ridingElevatorId);
          if (el) {
            activeElevator = {
              elevatorId: el.id,
              label: el.label,
              currentFloor: el.currentFloorIndex,
              targetFloor: el.targetFloorIndex,
              moving: el.moving,
              doorOpen: el.doorProgress > 0.72,
              floors: el.floors,
            };
          }
        }

        const distToStationM = Math.hypot(playerState.x - nearSt.x, playerState.z - nearSt.z);
        const physicalLocation = resolvePhysicalWorldLocation({
          districtId: loc.districtId,
          insideBuilding: loc.insideBuilding,
          roomId: loc.roomId,
          buildingId: loc.buildingId,
          floorIndex: loc.floorIndex,
          playerY: playerState.y,
          stationId: nearSt.id,
          distToStationM,
          nearPlaza: loc.nearPlaza,
        });

        let resolvedFloorIndex = loc.floorIndex;
        let resolvedFloorLabel = loc.floorLabel;
        let resolvedRoomName = loc.roomName;
        if (physicalLocation.locationKind === 'transit-concourse') {
          resolvedFloorIndex = -1;
          resolvedFloorLabel = 'Subway · B1';
          resolvedRoomName = 'Underground Concourse';
        } else if (physicalLocation.locationKind === 'transit-platform') {
          resolvedFloorIndex = 2;
          resolvedFloorLabel = 'Platform · L2';
          resolvedRoomName = nearSt.name;
        }

        const headingDeg = Math.round((((playerState.yaw * 180) / Math.PI) % 360 + 360) % 360);
        const snap: NocturneOrientationSnapshot = {
          cameraMode: isFP ? (isThirdPerson ? 'third-person' : 'first-person') : 'orbit',
          districtId: physicalLocation.districtId,
          districtName: loc.districtName,
          buildingId: physicalLocation.buildingId ?? null,
          buildingName: loc.buildingName,
          floorIndex: resolvedFloorIndex,
          floorLabel: resolvedFloorLabel,
          locationId: physicalLocation.locationId,
          locationKind: physicalLocation.locationKind,
          stationId: physicalLocation.stationId ?? null,
          roomName: resolvedRoomName,
          insideBuilding: loc.insideBuilding,
          grounded: playerState.grounded,
          playerX: playerState.x,
          playerY: playerState.y,
          playerZ: playerState.z,
          headingDeg,
          nearbyInteractable: currentNearbyInteractable,
          activeElevator,
          speedMps: playerState.speedMps,
          isRunning: playerState.isRunning,
          pointerLocked: inputState.pointerLocked,
        };
        window.dispatchEvent(new CustomEvent<NocturneOrientationSnapshot>(NOCTURNE_ORIENTATION_EVENT, { detail: snap }));
        window.dispatchEvent(
          new CustomEvent<LocalMoveEventDetail>(NOCTURNE_LOCAL_MOVE_EVENT, {
            detail: {
              x: playerState.x,
              y: playerState.y,
              z: playerState.z,
              yaw: playerState.yaw,
              districtId: physicalLocation.districtId,
              roomId: physicalLocation.locationId,
              locationKind: physicalLocation.locationKind,
              ...(physicalLocation.buildingId ? { buildingId: physicalLocation.buildingId } : {}),
              ...(physicalLocation.stationId ? { stationId: physicalLocation.stationId } : {}),
              form: worldFormState.form,
              vx: playerState.vx,
              vy: playerState.vy,
              vz: playerState.vz,
              vehicleSpeedMps: worldFormState.form === 'vehicle' ? playerState.speedMps : 0,
            },
          }),
        );
      }

      if (!isFP && !transitionBlocksPlayerCamera && (moveX !== 0 || moveZ !== 0)) {
        orbitUserActive = true;
        camera.getWorldDirection(forwardVec);
        forwardVec.y = 0;
        if (forwardVec.lengthSq() > 0.0001) forwardVec.normalize();
        rightVec.crossVectors(forwardVec, upVec).normalize();
        const isSprinting = effectiveMove.holdingRun;
        const speed = (masterplanRoamActive ? (isSprinting ? 140 : 62) : (isSprinting ? 40 : 22)) * dt;
        const deltaX = (forwardVec.x * moveZ + rightVec.x * moveX) * speed;
        const deltaZ = (forwardVec.z * moveZ + rightVec.z * moveX) * speed;
        let nextX: number;
        let nextZ: number;
        if (masterplanRoamActive) {
          const halfL = WORLD_ENVELOPE.lengthM * 0.5 - 80;
          const halfW = WORLD_ENVELOPE.widthM * 0.5 - 80;
          nextX = Math.max(-halfL, Math.min(halfL, desiredTarget.x + deltaX));
          nextZ = Math.max(-halfW, Math.min(halfW, desiredTarget.z + deltaZ));
        } else {
          const clamped = clampPanTarget(desiredTarget.x + deltaX, desiredTarget.z + deltaZ);
          nextX = clamped.x;
          nextZ = clamped.z;
        }
        const appliedX = nextX - desiredTarget.x;
        const appliedZ = nextZ - desiredTarget.z;
        desiredTarget.x = nextX;
        desiredTarget.z = nextZ;
        desiredPos.x += appliedX;
        desiredPos.z += appliedZ;
        flightTotalDist = 0;
        interruptChoreography();

        // Proximity reaction: illuminate the nearest destination & emit prompt when entering reach
        const near = findNearestDistrict(desiredTarget.x, desiredTarget.z);
        if (near.id !== highlightedDistrict && !hoveredDistrictId) {
          applyHighlightDistrict(near.id, false);
        }
        const prompt: ProximityPromptTarget | null = getNearestProximityPrompt(
          desiredTarget.x,
          desiredTarget.z,
          WORLD_DISTRICTS,
          districtRef.current,
        );
        const nextPromptId = prompt?.districtId ?? null;
        if (nextPromptId !== lastProximityId) {
          lastProximityId = nextPromptId;
          window.dispatchEvent(new CustomEvent<ProximityPromptTarget | null>(NOCTURNE_PROXIMITY_EVENT, { detail: prompt }));
        }
        needsRender = true;
      }

      // Single authoritative transition owner per frame — eliminates competing writers
      const transitionOwner: CameraTransitionOwner = resolveActiveCameraTransitionOwner({
        hasTransitJourney: Boolean(activeTransitJourney),
        hasCinematicEntry: Boolean(activeCinematicEntry),
        hasAtlasTrajectory: Boolean(activeAtlasTrajectory),
        hasPresetTransition: Boolean(activePresetTransition),
        hasChoreography: Boolean(activeChoreography),
      });

      // Advance continuous portal-aware spline camera choreography (interruptible anytime)
      if (transitionOwner === 'choreography' && activeChoreography) {
        const stepDt = capsRef.current.reducedMotion ? activeChoreography.path.durationSec : dt;
        activeChoreography.elapsedSec += stepDt;
        const rawT = Math.min(1, activeChoreography.elapsedSec / activeChoreography.path.durationSec);
        const easedT = easeArchitectural(rawT);
        const pos = sampleSplinePolyline(activeChoreography.path.positions, easedT);
        const tgt = sampleSplinePolyline(activeChoreography.path.lookTargets, easedT);
        commitPoseIntent(
          {
            position: { x: pos.x, y: Math.max(2.6, pos.y), z: pos.z },
            target: { x: tgt.x, y: Math.max(1.5, tgt.y), z: tgt.z },
            fov: targetFov,
            source: 'choreography',
          },
          { snap: true },
        );
        const phase = getChoreographyPhase(activeChoreography.path.kind, rawT);
        if (phase !== choreographyState) {
          emitChoreographyState(phase, activeChoreography.path.districtId, activeAnchorId);
        }
        if (rawT >= 1) {
          const finished = activeChoreography.path;
          activeChoreography = null;
          if (finished.kind === 'exit') {
            finishChoreographyExit(finished.districtId);
          } else {
            activeInteriorDistrictId = finished.districtId;
            const firstAnchor = DISTRICT_ARCHITECTURE_SPECS[finished.districtId].anchors[0]?.id ?? null;
            emitChoreographyState(finished.targetStateAfter, finished.districtId, firstAnchor);
          }
          runMasterplanStreaming(now, true);
        }
        needsRender = true;
      }

      if (transitionOwner === 'atlas-trajectory' && activeAtlasTrajectory) {
        const trajectory = activeAtlasTrajectory;
        trajectory.elapsedSec += capsRef.current.reducedMotion ? trajectory.path.durationSec : dt;
        const rawT = Math.min(1, trajectory.elapsedSec / trajectory.path.durationSec);
        const easedT = easeArchitectural(rawT);
        const pos = sampleSplinePolyline(trajectory.path.positions, easedT);
        const tgt = sampleSplinePolyline(trajectory.path.lookTargets, easedT);
        commitPoseIntent(
          {
            position: { x: pos.x, y: pos.y, z: pos.z },
            target: { x: tgt.x, y: tgt.y, z: tgt.z },
            fov: targetFov,
            source: 'atlas-trajectory',
          },
          { snap: true },
        );
        if (!trajectory.doorOpened && trajectory.path.doorOpenAtProgress !== undefined && rawT >= trajectory.path.doorOpenAtProgress) {
          const door = physicsWorld.doors.find((item) => item.id === trajectory.path.districtId + ':door:main');
          if (door) door.manualOpen = true;
          trajectory.doorOpened = true;
        }
        if (rawT >= 1) {
          const finished = trajectory.path;
          activeAtlasTrajectory = null;
          const door = physicsWorld.doors.find((item) => item.id === finished.districtId + ':door:main');
          if (door) door.manualOpen = false;
          if (finished.kind === 'approach') {
            activeMasterplanDistrictId = finished.districtId;
            activeInteriorDistrictId = null;
            masterplanRoamActive = true;
            settingsRef.current = { ...settingsRef.current, cameraMode: 'orbit' };
            cameraOrch.mode = 'orbit';
            updateRenderSettings({ cameraMode: 'orbit' });
            targetFov = getBuildingExteriorPose(finished.districtId, { isMobile: (container.clientWidth || window.innerWidth) < 960 }).fov;
            emitChoreographyState('explore', finished.districtId, null);
            emitAtlasState('BUILDING_OVERVIEW', finished.districtId);
          } else if (finished.kind === 'room-entry') {
            const arrival = finished.arrivalPlayerState;
            if (arrival) {
              resetWorldFormForArrival();
      playerState = createInitialPlayerState(arrival.x, arrival.y, arrival.z, arrival.yaw);
              syncCameraViewToPlayer();
            }
            activeMasterplanDistrictId = finished.districtId;
            activeInteriorDistrictId = finished.districtId;
            masterplanRoamActive = true;
            const nextMode = settingsRef.current.cameraMode === 'first-person' ? 'first-person' : 'third-person';
            settingsRef.current = { ...settingsRef.current, cameraMode: nextMode };
            cameraOrch.mode = nextMode;
            updateRenderSettings({ cameraMode: nextMode });
            commitPlayerModePose({
              hudFov: nextMode === 'third-person' ? 62 : 58,
              firstPersonFov: 58,
              snap: true,
              forceThirdPersonSnap: true,
            });
            activeCameraPreset = 'hud';
            emitChoreographyState('engage', finished.districtId, null);
            emitAtlasState('FIRST_PERSON_INTERIOR', finished.districtId, atlasSelectedFloorIndex, finished.roomId);
            emitCameraState(false);
          } else if (finished.kind === 'return-building') {
            placePlayerAtBuildingExterior(finished.districtId);
            activeCameraPreset = 'free';
            atlasCameraState = 'BUILDING_OVERVIEW';
            cameraHistoryStack.length = 0;
            masterplanRoamActive = true;
            settingsRef.current = { ...settingsRef.current, cameraMode: 'orbit' };
            cameraOrch.mode = 'orbit';
            updateRenderSettings({ cameraMode: 'orbit' });
            targetFov = getBuildingExteriorPose(finished.districtId, { isMobile: (container.clientWidth || window.innerWidth) < 960 }).fov;
            emitChoreographyState('explore', finished.districtId, null);
            emitAtlasState('BUILDING_OVERVIEW', finished.districtId);
            emitCameraState(false);
          } else {
            // Returning to the city atlas must not leave the physical player inside the old building.
            placePlayerAtBuildingExterior(finished.districtId);
            activeMasterplanDistrictId = null;
            activeInteriorDistrictId = null;
            atlasCameraState = 'CITY_ATLAS';
            activeCameraPreset = 'free';
            cameraHistoryStack.length = 0;
            masterplanRoamActive = false;
            settingsRef.current = { ...settingsRef.current, cameraMode: 'orbit' };
            cameraOrch.mode = 'orbit';
            updateRenderSettings({ cameraMode: 'orbit' });
            masterplan.setBuildingHighlight(null, 'none');
            atlasSelectedDistrictId = null;
            atlasHoveredDistrictId = null;
            atlasSelectedFloorIndex = 0;
            atlasSelectedRoomId = null;
            targetFov = getCityAtlasDefaultPose({ isMobile: (container.clientWidth || window.innerWidth) < 960 }).fov;
            emitChoreographyState('explore', null, null);
            emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);
            emitCameraState(false);
          }
          runMasterplanStreaming(now, true);
        } else if (now - trajectory.lastSnapshotAt > 140) {
          trajectory.lastSnapshotAt = now;
          const state = trajectory.path.kind === 'approach' ? 'BUILDING_APPROACH' :
            trajectory.path.kind === 'room-entry' ? 'ROOM_ENTRY' :
            trajectory.path.kind === 'return-building' ? 'RETURN_TO_BUILDING' : 'RETURN_TO_ATLAS';
          emitAtlasState(state, trajectory.path.districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, rawT);
        }
        needsRender = true;
      }

      // Phase 3: Smooth spline + quaternion-slerp cinematic room entry → HUD framing
      let quaternionActive = false;
      if (transitionOwner === 'cinematic-entry' && activeCinematicEntry) {
        const entry = activeCinematicEntry;
        entry.elapsedSec += capsRef.current.reducedMotion ? Math.max(1, entry.path.durationSec) : dt;
        const rawT = entry.path.durationSec <= 0 ? 1 : Math.min(1, entry.elapsedSec / entry.path.durationSec);
        const easedT = easeArchitectural(rawT);
        const pos = sampleSplinePolyline(entry.path.positions, easedT);
        const tgt = sampleSplinePolyline(entry.path.lookTargets, easedT);
        const sampledFov = sampleFovCurve(entry.path.fovStops, easedT);
        commitPoseIntent(
          {
            position: { x: pos.x, y: pos.y, z: pos.z },
            target: { x: tgt.x, y: tgt.y, z: tgt.z },
            fov: sampledFov,
            source: 'cinematic-entry',
          },
          { snap: true, quaternionOverride: true },
        );

        _quatMat.lookAt(baseCameraPos, currentTarget, _quatUp);
        _quatNext.setFromRotationMatrix(_quatMat);
        if (capsRef.current.reducedMotion || rawT >= 1) {
          camera.quaternion.copy(_quatNext);
        } else {
          camera.quaternion.slerp(_quatNext, Math.min(1, dt * 8.5));
        }
        quaternionActive = true;

        if (!entry.doorOpened && rawT >= entry.path.doorOpenAtProgress && entry.path.doorOpenAtProgress < 1) {
          const door = physicsWorld.doors.find((item) => item.id === entry.path.districtId + ':door:main');
          if (door) door.manualOpen = true;
          entry.doorOpened = true;
        }
        if (rawT >= 1) {
          const done = entry.path;
          activeCinematicEntry = null;
          const door = physicsWorld.doors.find((item) => item.id === done.districtId + ':door:main');
          if (door) door.manualOpen = false;
          const arr = done.arrivalPose;
          const yaw = Math.atan2(arr.target.x - arr.position.x, arr.target.z - arr.position.z);
          const hDist = Math.max(0.01, Math.hypot(arr.target.x - arr.position.x, arr.target.z - arr.position.z));
          resetWorldFormForArrival();
      playerState = createInitialPlayerState(arr.position.x, arr.floorY, arr.position.z, yaw);
          playerState.pitch = Math.atan2(arr.target.y - arr.position.y, hDist);
          syncCameraViewToPlayer();
          activeMasterplanDistrictId = done.districtId;
          activeInteriorDistrictId = done.districtId;
          atlasSelectedDistrictId = done.districtId;
          atlasSelectedRoomId = done.roomId;
          atlasCameraState = 'FIRST_PERSON_INTERIOR';
          activeCameraPreset = done.targetPresetId;
          masterplanRoamActive = true;
          const nextMode = settingsRef.current.cameraMode === 'first-person' ? 'first-person' : 'third-person';
          settingsRef.current = { ...settingsRef.current, cameraMode: nextMode };
          cameraOrch.mode = nextMode;
          updateRenderSettings({ cameraMode: nextMode });
          if (nextMode === 'third-person') {
            commitPlayerModePose({ hudFov: arr.fov, snap: true, forceThirdPersonSnap: true });
          } else {
            commitPoseIntent(
              {
                position: arr.position,
                target: arr.target,
                fov: arr.fov,
                source: 'cinematic-entry',
              },
              { snap: true },
            );
          }
          emitChoreographyState('engage', done.districtId, null);
          emitAtlasState('FIRST_PERSON_INTERIOR', done.districtId, atlasSelectedFloorIndex, done.roomId);
          emitCameraState(false);
          runMasterplanStreaming(now, true);
        }
        needsRender = true;
      }

      // Phase 3: Smooth interruptible quaternion-slerped preset / interaction / return transition
      if (transitionOwner === 'preset-transition' && activePresetTransition) {
        const tr = activePresetTransition;
        const stepDt = portalTransitionController.isActive() ? rawDtSec : dt;
        tr.elapsedSec += capsRef.current.reducedMotion ? Math.max(1, tr.spec.durationSec) : stepDt;
        const rawT = tr.spec.durationSec <= 0 ? 1 : Math.min(1, tr.elapsedSec / tr.spec.durationSec);
        const easedT = easeArchitectural(rawT);
        const pos = sampleSplinePolyline(tr.spec.controlPositions, easedT);
        const tgt = sampleSplinePolyline(tr.spec.controlTargets, easedT);
        const nextFov = tr.spec.from.fov + (tr.spec.to.fov - tr.spec.from.fov) * easedT;
        commitPoseIntent(
          {
            position: { x: pos.x, y: pos.y, z: pos.z },
            target: { x: tgt.x, y: tgt.y, z: tgt.z },
            fov: nextFov,
            source: 'preset-transition',
          },
          { snap: true, quaternionOverride: true },
        );
        _quatCur.slerpQuaternions(tr.startQuat, tr.endQuat, easedT);
        camera.quaternion.copy(_quatCur);
        quaternionActive = true;

        if (rawT >= 1) {
          const done = tr.spec;
          activePresetTransition = null;
          const yaw = Math.atan2(done.to.target.x - done.to.position.x, done.to.target.z - done.to.position.z);
          const hDist = Math.max(0.01, Math.hypot(done.to.target.x - done.to.position.x, done.to.target.z - done.to.position.z));
          resetWorldFormForArrival();
      playerState = createInitialPlayerState(done.to.position.x, done.floorY, done.to.position.z, yaw);
          playerState.pitch = Math.atan2(done.to.target.y - done.to.position.y, hDist);
          syncCameraViewToPlayer();
          commitPoseIntent(
            {
              position: done.to.position,
              target: done.to.target,
              fov: done.to.fov,
              source: 'preset-transition',
            },
            { snap: true },
          );
          emitCameraState(false);
        }
        needsRender = true;
      }

      // Advance active Diegetic Workspace Portal Transition inside the single render loop
      const pSnap = portalTransitionController.getSnapshot();
      if (pSnap.state !== portalLastState || pSnap.transitionId !== portalActiveTxId) {
        if (pSnap.state === 'expanding' && portalLastState !== 'expanding') {
          worldAudio.playCue('portal-enter');
        } else if (pSnap.state === 'collapsing' && portalLastState !== 'collapsing') {
          worldAudio.playCue('portal-exit');
        }
        portalLastState = pSnap.state;
        portalActiveTxId = pSnap.transitionId;
        portalPhaseElapsedSec = 0;
      }
      if (portalTransitionController.isActive() && pSnap.displayId) {
        const pRect = projectDisplayToScreen(pSnap.displayId, _portalRect);
        portalTransitionController.updateOriginRect(pSnap.transitionId, pRect);

        if (pSnap.state === 'approaching') {
          const tr = activePresetTransition;
          const approachT = tr
            ? (tr.spec.durationSec <= 0 ? 1 : Math.min(1, tr.elapsedSec / tr.spec.durationSec))
            : 1;
          portalTransitionController.updateProgress(pSnap.transitionId, approachT);
          if (approachT >= 0.72 || !tr) {
            portalTransitionController.startExpanding(pSnap.transitionId);
            portalPhaseElapsedSec = 0;
          }
        } else if (pSnap.state === 'expanding') {
          portalPhaseElapsedSec += rawDtSec;
          const dur = pSnap.reducedMotion ? PORTAL_REDUCED_DURATION_SEC : PORTAL_EXPAND_DURATION_SEC;
          const expT = Math.min(1, portalPhaseElapsedSec / dur);
          portalTransitionController.updateProgress(pSnap.transitionId, expT);
          if ((pSnap.reducedMotion && expT >= 0.1) || expT >= 0.52) {
            portalTransitionController.requestNavigation(pSnap.transitionId);
          }
          if (expT >= 1 && pSnap.routeReady) {
            portalTransitionController.completeOpen(pSnap.transitionId);
          }
        } else if (pSnap.state === 'collapsing') {
          portalPhaseElapsedSec += rawDtSec;
          const colT = Math.min(1, portalPhaseElapsedSec / PORTAL_COLLAPSE_DURATION_SEC);
          portalTransitionController.updateProgress(pSnap.transitionId, 1 - colT);
          if (colT >= 1) {
            portalTransitionController.startReturning(pSnap.transitionId);
            portalPhaseElapsedSec = 0;
          }
        } else if (pSnap.state === 'returning') {
          const tr = activePresetTransition;
          const retT = tr
            ? (tr.spec.durationSec <= 0 ? 1 : Math.min(1, tr.elapsedSec / tr.spec.durationSec))
            : 1;
          portalTransitionController.updateProgress(pSnap.transitionId, retT);
          if (retT >= 1 || !tr) {
            portalTransitionController.completeReturn(pSnap.transitionId);
          }
        }
        needsRender = true;
      }

      const hadHighlight = highlightController.getActive() !== null;
      highlightController.tick(now);
      if (hadHighlight && highlightController.getActive() === null) {
        needsRender = true;
      }

      // Sync vector edits (from orbit pointer drag / wheel / pinch / WASD pan) into orchestrator desired pose
      cameraOrch.mode = settingsRef.current.cameraMode;
      cameraOrch.desired.position.x = desiredPos.x;
      cameraOrch.desired.position.y = desiredPos.y;
      cameraOrch.desired.position.z = desiredPos.z;
      cameraOrch.desired.target.x = desiredTarget.x;
      cameraOrch.desired.target.y = desiredTarget.y;
      cameraOrch.desired.target.z = desiredTarget.z;
      cameraOrch.desired.fov = targetFov;
      cameraOrch.interpolated.position.x = baseCameraPos.x;
      cameraOrch.interpolated.position.y = baseCameraPos.y;
      cameraOrch.interpolated.position.z = baseCameraPos.z;
      cameraOrch.interpolated.target.x = currentTarget.x;
      cameraOrch.interpolated.target.y = currentTarget.y;
      cameraOrch.interpolated.target.z = currentTarget.z;
      cameraOrch.flightTotalDist = flightTotalDist;

      // Single canonical damping + floor-clamp + FOV step via cameraOrchestrator
      const posDist = baseCameraPos.distanceTo(desiredPos);
      const tgtDist = currentTarget.distanceTo(desiredTarget);
      const hasActivePath = transitionOwner !== 'none';
      const moving = posDist > 0.025 || tgtDist > 0.025 || hasActivePath;
      const activeProf = QUALITY_PROFILES[currentQualityProfile];
      const idleAnim =
        tierRef.current.idleAnimation &&
        !isSw &&
        settingsRef.current.ambientMotion &&
        activeProf.enableAmbientAnimation &&
        !capsRef.current.reducedMotion;

      const isFocusedMode =
        (workspaceModeRef.current === 'focused' &&
          viewModeRef.current === 'district' &&
          districtRef.current !== 'home') ||
        (isSanctuaryRef.current && sanctuaryEditRef.current);
      const motionScale = isFocusedMode ? 0.25 : 1.0;

      // Smoothly damp lighting & bloom intensities (zero abrupt jumps)
      const lightLerp = Math.min(1, dt * 3.5);
      if (Math.abs(hubPoint.intensity - targetHubIntensity) > 0.05) {
        hubPoint.intensity += (targetHubIntensity - hubPoint.intensity) * lightLerp;
        needsRender = true;
      }
      if (Math.abs(rimLight.intensity - targetRimIntensity) > 0.01) {
        rimLight.intensity += (targetRimIntensity - rimLight.intensity) * lightLerp;
        needsRender = true;
      }
      for (let i = 0; i < neonSpillLights.length; i++) {
        const spillTarget = computeNeonSpillTarget(
          i,
          targetNeonSpillBaseIntensities[i],
          camera.position.x,
          camera.position.y,
          camera.position.z,
        );
        if (Math.abs(neonSpillLights[i].intensity - spillTarget) > 0.08) {
          neonSpillLights[i].intensity += (spillTarget - neonSpillLights[i].intensity) * lightLerp;
        }
      }

      if (idleAnim) {
        shaderTime += dt * (isFocusedMode ? 0.35 : 0.72);
        palette.setTime(shaderTime);
        const curMeta = getDistrictById(highlightedDistrict);
        palette.setMood(curMeta.moodSkyHex, curMeta.moodHorizonHex, curMeta.moodGlowHex, Math.min(1, dt * 1.4));

        const targetPX = inputState.pointerDown || orbitUserActive ? 0 : parallaxX;
        const targetPY = inputState.pointerDown || orbitUserActive ? 0 : parallaxY;
        smoothPX += (targetPX - smoothPX) * Math.min(1, dt * 2.8);
        smoothPY += (targetPY - smoothPY) * Math.min(1, dt * 2.8);

        cursorCurrentX += (cursorTargetX - cursorCurrentX) * Math.min(1, dt * 6.0);
        cursorCurrentZ += (cursorTargetZ - cursorCurrentZ) * Math.min(1, dt * 6.0);
        cursorCurrentStrength += (inputState.cursorTargetStrength - cursorCurrentStrength) * Math.min(1, dt * 4.0);
        palette.setCursorWorld(cursorCurrentX, cursorCurrentZ, cursorCurrentStrength * motionScale);
        cursorLight.position.set(cursorCurrentX, 2.2, cursorCurrentZ);
        cursorLight.color.setHex(settingsRef.current.timeOfDay === 'day' ? 0x5cc4f5 : 0x8b5cf6);
        cursorLight.intensity = themeRef.current === 'dark' ? 6.5 * cursorCurrentStrength * motionScale : 0;

        scrollCurrent += (scrollTarget - scrollCurrent) * Math.min(1, dt * 4.5);
        const targetVel = moving ? Math.min(1, posDist / 24) : 0;
        transitionVel += (targetVel - transitionVel) * Math.min(1, dt * 6.5);
        const targetHover = hoveredDistrictId !== null ? 1.0 : 0.0;
        hoverPulse += (targetHover - hoverPulse) * Math.min(1, dt * 5.0);

        palette.setScrollInfluence(scrollCurrent * (isFocusedMode ? 0.4 : 1.0));
        palette.setTransitionPulse(transitionVel);
        palette.setHoverPulse(hoverPulse);
      }

      const orchStep = stepCameraOrchestrator(cameraOrch, {
        dt,
        reducedMotion: capsRef.current.reducedMotion,
        aspect: camera.aspect,
        dampingOwnsPosition: !thirdPersonOwnsCamera && !hasActivePath,
        idleParallaxEnabled: idleAnim,
        offsets: {
          parallaxX: smoothPX,
          parallaxY: smoothPY,
          scrollOffset: scrollCurrent,
          motionScale,
        },
        quaternionOverride: quaternionActive,
      });
      syncOrchToVectors();
      if (!thirdPersonOwnsCamera && !hasActivePath && !orchStep.moving && orbitUserActive && !inputState.pointerDown && moveX === 0 && moveZ === 0) {
        orbitUserActive = false;
      }
      if (orchStep.moving || orchStep.fovChanged) {
        needsRender = true;
      }

      // Single authoritative commit to Three.js camera transform & projection matrix
      if (idleAnim || moving || isFP || needsRender) {
        commitCameraToThree({ quaternionOverride: quaternionActive });
      }

      if (idleAnim || needsRender) {
        // Animate continuously only when ambient motion is actually enabled.
        // Otherwise still apply static crowd/draw-distance settings on the next
        // requested frame, then let the demand-rendered loop go idle.
        masterplan.animate(shaderTime, dt, {
          ambientMotion: idleAnim,
          crowdDensity: clampCrowdDensity(settingsRef.current.crowdDensity, activeProf.crowdDensity),
          drawDistance: clampDrawDistance(settingsRef.current.drawDistance, activeProf.drawDistance),
          motionScale,
          cameraY: cameraOrch.rendered.position.y,
        });
        if (idleAnim) needsRender = true;
      }

      // Advance damped spatial task artifact transitions (back-end confirmed status/completion moves)
      const tasksMoving = taskCourt.animate(dt, capsRef.current.reducedMotion);
      if (tasksMoving) needsRender = true;

      if (needsRender) {
        if (renderer.shadowMap.enabled && keyLight.castShadow) {
          const activeTierPath = resolveRenderTierPath({
            qualityProfileId: currentQualityProfile,
            isSoftwareGl: capsRef.current.isSoftwareGl,
          });
          const hasDynamicShadowMotion = moving || tasksMoving || Math.abs(playerState.speedMps) > 0.08;
          if (
            shouldUpdateShadowMap({
              shadowsEnabled: true,
              tierPath: activeTierPath,
              force: shadowDirty,
              hasDynamicShadowMotion,
              framesSinceLastUpdate: framesSinceShadowUpdate,
            })
          ) {
            renderer.shadowMap.needsUpdate = true;
            shadowDirty = false;
            framesSinceShadowUpdate = 0;
            shadowUpdates += 1;
          } else {
            framesSinceShadowUpdate += 1;
            shadowSkipped += 1;
          }
        }
        const renderStart = performance.now();
        renderFrame();
        const renderMs = performance.now() - renderStart;
        lastCpuRenderMs = renderMs;
        cpuFrameBuffer.record(renderMs);

        // Track actual continuous wall frame time so integrated GPUs (where JS submit
        // returns quickly while the GPU takes 30–50ms) still drive the adaptive governor.
        const wallFrameDtMs =
          lastContinuousRenderTs > 0 ? renderStart - lastContinuousRenderTs : 0;
        const isContinuousFrame = wallFrameDtMs > 0 && wallFrameDtMs < 200;
        lastContinuousRenderTs = renderStart;
        if (isContinuousFrame) {
          wallFrameBuffer.record(wallFrameDtMs);
        }
        const effectiveFrameMs = isContinuousFrame
          ? Math.max(renderMs, wallFrameDtMs)
          : renderMs;

        if (!isSw) {
          reportFrameRef.current(effectiveFrameMs);
          if (governorCooldownFrames > 0) governorCooldownFrames -= 1;
          if (resolutionCooldownFrames > 0) resolutionCooldownFrames -= 1;
          avgFrameMs = avgFrameMs * 0.9 + effectiveFrameMs * 0.1;
          if (avgFrameMs > 28) {
            slowFrameStreak += 1;
            fastFrameStreak = 0;
          } else if (avgFrameMs < 11.5) {
            fastFrameStreak += 1;
            slowFrameStreak = 0;
          } else {
            slowFrameStreak = Math.max(0, slowFrameStreak - 1);
            fastFrameStreak = Math.max(0, fastFrameStreak - 1);
          }
          const transitionActive =
            portalTransitionController.isActive() ||
            activeTransitJourney !== null ||
            activeAtlasTrajectory !== null ||
            activePresetTransition !== null ||
            activeCinematicEntry !== null ||
            activeChoreography !== null;
          // First step internal rendering resolution smoothly (without rebuilding textures/lighting/shadows)
          const resStep = computeGovernorResolutionScale({
            currentScale: adaptiveResolutionScale,
            avgFrameMs,
            consecutiveSlowFrames: slowFrameStreak,
            consecutiveFastFrames: fastFrameStreak,
            cooldownFramesRemaining: resolutionCooldownFrames,
            transitionActive,
          });
          if (resStep.nextScale !== adaptiveResolutionScale) {
            adaptiveResolutionScale = resStep.nextScale;
            governorResolutionSteps += 1;
            resolutionCooldownFrames = resStep.cooldownFrames ?? 24;
            applyAdaptiveResolution(currentQualityProfile);
            if (resStep.resetCounters) {
              slowFrameStreak = 0;
              fastFrameStreak = 0;
            }
          } else {
            const governed = selectNextQualityProfile({
              current: currentQualityProfile,
              avgFrameMs,
              consecutiveSlowFrames: slowFrameStreak,
              consecutiveFastFrames: fastFrameStreak,
              cooldownFramesRemaining: governorCooldownFrames,
              maxProfile: initialQualityProfileId,
              transitionActive,
            });
            if (governed.next !== currentQualityProfile) {
              const prevIdx = QUALITY_ORDER.indexOf(currentQualityProfile);
              const nextIdx = QUALITY_ORDER.indexOf(governed.next);
              if (nextIdx < prevIdx) governorDowngrades += 1;
              else governorUpgrades += 1;
              currentQualityProfile = governed.next;
              adaptiveResolutionScale = 1.0;
              resolutionCooldownFrames = 24;
              governorCooldownFrames = governed.cooldownFrames ?? 120;
              applyQualityProfileLive(currentQualityProfile, true);
            }
            if (governed.resetCounters) {
              slowFrameStreak = 0;
              fastFrameStreak = 0;
            }
          }
        }
        const camMovedDist = Math.hypot(camera.position.x - lastStreamCamX, camera.position.z - lastStreamCamZ);
        if (camMovedDist > 8 || now - lastStreamTime > 150) {
          runMasterplanStreaming(now);
        }
        projectDistrictLabels();
        needsRender = false;
      }

      const doorsAnimating = physicsWorld.doors.some((door) => {
        const playerNearDoor = Math.hypot(playerState.x - door.centerX, playerState.z - door.centerZ) <= door.autoOpenRadiusM;
        const targetOpen = door.manualOpen || playerNearDoor;
        return Math.abs(door.openProgress - (targetOpen ? 1 : 0)) > 0.01;
      });
      const elevatorsMoving = physicsWorld.elevators.some((elevator) => elevator.moving);
      const activeMotion =
        moving ||
        tasksMoving ||
        inputState.keys.size > 0 ||
        inputState.virtualMoveX !== 0 ||
        inputState.virtualMoveZ !== 0 ||
        remotesNeedRender ||
        Boolean(worldFormState.transition) ||
        !playerState.grounded ||
        playerState.dashRemainingSec > 0 ||
        playerState.speedMps > 0.05 ||
        (isThirdPersonActive && !thirdPersonState.settled) ||
        activeTransitJourney !== null ||
        activeAtlasTrajectory !== null ||
        activePresetTransition !== null ||
        activeCinematicEntry !== null ||
        portalTransitionController.isActive() ||
        doorsAnimating ||
        elevatorsMoving;
      const idleOnly = idleAnim && !activeMotion;
      const balancedIdleDelayMs = idleOnly && tierRef.current.tier === 'balanced' ? 1000 / 30 : 0;
      const mainThreadMs = performance.now() - tickStartMs;
      worldPerf.lastMainThreadUpdateMs = mainThreadMs;
      worldPerf.mainThreadSampleCount += 1;
      worldPerf.avgMainThreadUpdateMs =
        worldPerf.mainThreadSampleCount <= 1
          ? mainThreadMs
          : worldPerf.avgMainThreadUpdateMs * 0.92 + mainThreadMs * 0.08;
      if (!isWorldSuppressed() && (activeMotion || idleAnim)) {
        afterDraw(tick, balancedIdleDelayMs);
      } else {
        // Nothing needs rendering right now; reset wall timer so the next wake-up doesn't skew p95.
        lastContinuousRenderTs = 0;
      }
    };

    triggerWorldEventRef.current = (type: string, targetId?: string) => {
      const rippleNow = shaderTime - 1.2;
      if (type === 'task_completed') {
        const node = targetId ? taskCourt.getLayout()?.nodesById[targetId] : null;
        if (node) {
          palette.triggerRipple(projectsOrigin.x + node.position.x, projectsOrigin.z + node.position.z, rippleNow);
        } else {
          palette.triggerRipple(projectsOrigin.x + 14.55, projectsOrigin.z + 2.1, rippleNow);
        }
      } else if (type === 'milestone_updated' || type === 'document_opened') {
        palette.triggerRipple(projectsOrigin.x, projectsOrigin.z, rippleNow);
      } else if (type === 'project_created') {
        const dd = getDistrictById('discover');
        palette.triggerRipple(dd.position.x, dd.position.z, rippleNow);
      } else if (type === 'destination_entered') {
        const cur = getDistrictById(districtRef.current);
        palette.triggerRipple(cur.position.x, cur.position.z, rippleNow);
      }
      needsRender = true;
      scheduleTick();
    };

    // Frame active Sanctuary / Task Court immediately on mount if data is already ready
    if (isSanctuaryRef.current && cachedSanctuaryLayout !== null) {
      setCameraTargetFromState();
    } else if (viewModeRef.current === 'district') {
      const initDisplay = getWorldDisplayForUrl(window.location.pathname, window.location.search);
      const initPose = initDisplay
        ? resolveWorldCameraPreset(initDisplay.districtId, initDisplay.roomId, initDisplay.interaction.cameraPreset)
        : null;
      if (initDisplay && initPose) {
        const initYaw = Math.atan2(initPose.target.x - initPose.position.x, initPose.target.z - initPose.position.z);
        const initPitch = Math.atan2(
          initPose.target.y - initPose.position.y,
          Math.hypot(initPose.target.x - initPose.position.x, initPose.target.z - initPose.position.z),
        );
        resetWorldFormForArrival();
      playerState = createInitialPlayerState(initPose.position.x, initPose.floorY, initPose.position.z, initYaw);
        playerState.pitch = initPitch;
        syncCameraViewToPlayer();
        activeMasterplanDistrictId = initDisplay.districtId;
        activeInteriorDistrictId = initDisplay.districtId;
        atlasSelectedDistrictId = initDisplay.districtId;
        atlasSelectedFloorIndex = 0;
        atlasSelectedRoomId = initDisplay.roomId;
        atlasCameraState = 'FIRST_PERSON_INTERIOR';
        masterplanRoamActive = true;
        if (settingsRef.current.cameraMode === 'first-person') {
          commitPoseIntent(
            {
              position: initPose.position,
              target: initPose.target,
              fov: initPose.fov,
              source: 'first-person-eye',
            },
            { snap: true, commitNow: true, forceProjectionUpdate: true },
          );
        } else {
          settingsRef.current = { ...settingsRef.current, cameraMode: 'third-person' };
          cameraOrch.mode = 'third-person';
          updateRenderSettings({ cameraMode: 'third-person' });
          commitPlayerModePose({
            hudFov: initPose.fov,
            snap: true,
            commitNow: true,
            forceThirdPersonSnap: true,
          });
        }
        commitCameraToThree({ forceProjectionUpdate: true });
        activeCameraPreset = initDisplay.interaction.cameraPreset;
        emitCameraState(false);
        runMasterplanStreaming(performance.now(), true);
      }
    }

    // Initial synchronous draw so first frame is immediately populated
    renderFrame();
    projectDistrictLabels();
    setWorldReady(true);

    if (tierRef.current.idleAnimation && !isSw) {
      scheduleTick();
    }

    const canvas = renderer.domElement;

    let hoveredInteractableId: string | null = null;

    const getAtlasBuildingAtClientPoint = (clientX: number, clientY: number): MasterplanDistrictId | null =>
      pickAtlasBuildingAtClientPoint(canvas, camera, raycaster, pointerNdc, masterplan.buildingSelectionMeshes, clientX, clientY);

    const getBuildingHitAtClientPoint = (
      clientX: number,
      clientY: number,
    ): { interactable: WorldBuildingInteractable | null; displayId: string | null } =>
      pickBuildingInteractableAtClientPoint(canvas, camera, interactableRaycaster, pointerNdc, masterplan.interactableMeshes, interactablesById, clientX, clientY);

    const getEntityAtClientPoint = (clientX: number, clientY: number): WorldEntityMeta | null =>
      pickSanctuaryEntityAtClientPoint(canvas, camera, raycaster, pointerNdc, isSanctuaryRef.current, taskCourtInteractables, clientX, clientY);

    const getRemoteAvatarAtClientPoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      interactableRaycaster.setFromCamera(pointerNdc, camera);
      return remoteAvatars.pickAvatar(interactableRaycaster);
    };

    const updateCursorWorldPoint = (clientX: number, clientY: number) => {
      if (intersectGroundPlaneAtClientPoint(canvas, camera, floorRaycaster, pointerNdc, groundPlane, groundHit, clientX, clientY)) {
        cursorTargetX = Math.max(-54, Math.min(54, groundHit.x));
        cursorTargetZ = Math.max(-54, Math.min(54, groundHit.z));
        inputState.cursorTargetStrength = 1.0;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      activateWorldAudioFromGesture();
      const classification = classifyWorldPointerDown({
        pointerType: e.pointerType,
        button: e.button,
        buttons: e.buttons,
        pointerLocked: inputState.pointerLocked,
        activePointerCount: inputState.activePointers.size,
        suspended: isWorldInputSuspended(),
      });
      if (classification === 'ignore' || classification === 'pointer-lock-look') return;
      // Camera-owned transitions are short and atomic. Do not let a pointer drag
      // cancel an Atlas/interior trajectory halfway through and strand the view.
      const cameraTransitionOwnsInput = Boolean(
        activeTransitJourney ||
        activeAtlasTrajectory ||
        activeCinematicEntry ||
        activePresetTransition ||
        (activeChoreography && activeChoreography.path.kind !== 'exit')
      );
      if (cameraTransitionOwnsInput) return;
      const ptr = beginWorldPointer(inputState, e.pointerId, { suspended: isWorldInputSuspended() });
      if (!ptr.accepted) return;
      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // Capture may fail on synthetic or unsupported pointers
      }
      if (!ptr.isPrimary || classification === 'multitouch-gesture') return;
      pointerGestureCameraMode = settingsRef.current.cameraMode;
      lastPX = e.clientX;
      lastPY = e.clientY;
      interruptChoreography();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isWorldInputSuspended()) return;
      const pointerCameraMode = resolveWorldPointerGestureMode({
        pointerDown: inputState.pointerDown,
        pointerId: e.pointerId,
        primaryPointerId: inputState.primaryPointerId,
        gestureMode: pointerGestureCameraMode,
        currentMode: settingsRef.current.cameraMode,
      });
      const isFP = isWalkingCameraMode(pointerCameraMode) &&
        (viewModeRef.current !== 'overview' || (atlasCameraState === 'FIRST_PERSON_INTERIOR' && !activeAtlasTrajectory));
      if (inputState.pointerLocked) {
        if (isFP) {
          cameraView = stepCameraViewAngles(
            cameraView,
            -e.movementX * 0.0028,
            -e.movementY * 0.0024,
          );
          if (pointerCameraMode === 'first-person') {
            playerState.yaw = cameraView.azimuthRad;
            playerState.pitch = cameraView.elevationRad;
          }
        } else {
          offsetVec.copy(desiredPos).sub(desiredTarget);
          spherical.setFromVector3(offsetVec);
          spherical.theta -= e.movementX * 0.0032;
          spherical.phi = Math.max(0.22, Math.min(Math.PI * 0.47, spherical.phi - e.movementY * 0.0028));
          offsetVec.setFromSpherical(spherical);
          desiredPos.copy(desiredTarget).add(offsetVec);
        }
        flightTotalDist = 0;
        needsRender = true;
        scheduleTick();
        return;
      }

      if (
        inputState.pointerDown &&
        !inputState.multitouchActive &&
        inputState.activePointers.size === 1 &&
        inputState.primaryPointerId === e.pointerId
      ) {
        const dx = e.clientX - lastPX;
        const dy = e.clientY - lastPY;
        lastPX = e.clientX;
        lastPY = e.clientY;
        inputState.pointerMoved += Math.hypot(dx, dy);

        if (isFP) {
          cameraView = stepCameraViewAngles(
            cameraView,
            -dx * 0.0042,
            -dy * 0.0036,
          );
          if (pointerCameraMode === 'first-person') {
            playerState.yaw = cameraView.azimuthRad;
            playerState.pitch = cameraView.elevationRad;
          }
        } else {
          offsetVec.copy(desiredPos).sub(desiredTarget);
          spherical.setFromVector3(offsetVec);
          spherical.theta -= dx * 0.0055;
          spherical.phi = Math.max(0.22, Math.min(Math.PI * 0.47, spherical.phi - dy * 0.0045));
          offsetVec.setFromSpherical(spherical);
          desiredPos.copy(desiredTarget).add(offsetVec);
        }
        flightTotalDist = 0;
        needsRender = true;
        scheduleTick();
        return;
      }

      if (e.pointerType === 'mouse' && inputState.activePointers.size === 0) {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        parallaxX = (e.clientX / vw - 0.5) * 2.0;
        parallaxY = -(e.clientY / vh - 0.5) * 2.0;
        updateCursorWorldPoint(e.clientX, e.clientY);

        const now = performance.now();
        if (now - lastHoverCheck < 60) return;
        lastHoverCheck = now;
        if ((viewModeRef.current !== 'overview' && e.clientY < 56) || e.clientY > vh - 50) {
          canvas.style.cursor = 'grab';
          hoverCbRef.current(null);
          if (hoveredDistrictId !== null) {
            hoveredDistrictId = null;
            applyHighlightDistrict(districtRef.current, false);
          }
          return;
        }
        if (viewModeRef.current === 'overview') {
          const buildingSelectionStates: AtlasCameraState[] = [
            'CITY_ATLAS', 'BUILDING_HOVER', 'BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION',
          ];
          const canHoverBuilding = buildingSelectionStates.includes(atlasCameraState);
          const buildingId = canHoverBuilding
            ? getAtlasBuildingAtClientPoint(e.clientX, e.clientY)
            : null;
          if (buildingId !== atlasHoveredDistrictId) {
            if (atlasHoveredDistrictId && atlasHoveredDistrictId !== atlasSelectedDistrictId) {
              masterplan.setBuildingHighlight(atlasHoveredDistrictId, 'none');
            }
            atlasHoveredDistrictId = buildingId;
            if (buildingId) {
              masterplan.setBuildingHighlight(
                buildingId,
                buildingId === atlasSelectedDistrictId ? 'selected' : 'hover',
              );
            }
            window.dispatchEvent(new CustomEvent<AtlasHoverPayload>(NOCTURNE_ATLAS_HOVER_EVENT, {
              detail: { districtId: buildingId, x: e.clientX, y: e.clientY },
            }));
            const preserveBuildingDrawer = ['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasCameraState);
            const nextState = preserveBuildingDrawer
              ? atlasCameraState
              : buildingId ? 'BUILDING_HOVER' : 'CITY_ATLAS';
            emitAtlasState(nextState, atlasSelectedDistrictId, atlasSelectedFloorIndex, atlasSelectedRoomId, 1, buildingId);
          }
          canvas.style.cursor = buildingId ? 'pointer' : 'grab';
          hoverCbRef.current(null);
          return;
        }
        const entity = getEntityAtClientPoint(e.clientX, e.clientY);
        if (entity) {
          canvas.style.cursor = 'pointer';
          hoverCbRef.current({ ...entity, x: e.clientX, y: e.clientY });
          if (hoveredInteractableId !== null) {
            hoveredInteractableId = null;
            window.dispatchEvent(
              new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                detail: { id: '', state: 'idle', label: '' },
              }),
            );
          }
          if (entity.kind === 'district') {
            const nextHover = entity.id as WorldDistrictId;
            if (hoveredDistrictId !== nextHover) {
              hoveredDistrictId = nextHover;
              applyHighlightDistrict(nextHover, false);
            }
          }
        } else {
          const avatarHit = getRemoteAvatarAtClientPoint(e.clientX, e.clientY);
          if (avatarHit) {
            worldDisplayController.setHovered(null);
            hoverCbRef.current(null);
            if (hoveredDistrictId !== null) {
              hoveredDistrictId = null;
              applyHighlightDistrict(districtRef.current, false);
            }
            canvas.style.cursor = 'pointer';
            const avatarHoverKey = `avatar:${avatarHit.userId}`;
            if (hoveredInteractableId !== avatarHoverKey) {
              hoveredInteractableId = avatarHoverKey;
              window.dispatchEvent(
                new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                  detail: {
                    id: avatarHoverKey,
                    state: 'hover',
                    label: `View profile · ${avatarHit.displayName}`,
                  },
                }),
              );
            }
            return;
          }
          const buildingHit = !isSanctuaryRef.current
            ? getBuildingHitAtClientPoint(e.clientX, e.clientY)
            : { interactable: null, displayId: null };
          const buildingItem = buildingHit.interactable;
          worldDisplayController.setHovered(buildingHit.displayId);
          hoverCbRef.current(null);
          if (hoveredDistrictId !== null) {
            hoveredDistrictId = null;
            applyHighlightDistrict(districtRef.current, false);
          }
          if (buildingHit.displayId) {
            const displayDef = getWorldDisplayById(buildingHit.displayId);
            const allowed = Boolean(displayDef && displayDef.interaction.enabled && (!displayDef.destination.requiresAuth || authRef.current));
            canvas.style.cursor = allowed ? 'pointer' : 'not-allowed';
            if (hoveredInteractableId !== buildingHit.displayId && displayDef) {
              hoveredInteractableId = buildingHit.displayId;
              window.dispatchEvent(
                new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                  detail: {
                    id: buildingHit.displayId,
                    state: allowed ? 'hover' : 'idle',
                    label: allowed
                      ? `${displayDef.interaction.actionLabel} · ${displayDef.destination.title}`
                      : `${displayDef.destination.title} (Sign in required)`,
                  },
                }),
              );
            }
          } else if (buildingItem) {
            const regEntry = getRegistryEntryById(buildingItem.id);
            const perm = regEntry
              ? canActivateRegistryEntry(regEntry, {
                  isAuthenticated: Boolean(authRef.current),
                  platformRole: authRef.current?.platformRole,
                })
              : { allowed: true, visualState: 'idle' as const };
            const visualState = resolveInteractionVisualState({
              hovered: true,
              selected: false,
              focused: false,
              disabled: !perm.allowed,
            });
            canvas.style.cursor = perm.allowed ? 'pointer' : 'not-allowed';
            if (hoveredInteractableId !== buildingItem.id) {
              hoveredInteractableId = buildingItem.id;
              window.dispatchEvent(
                new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                  detail: {
                    id: buildingItem.id,
                    state: visualState === 'disabled' ? 'idle' : 'hover',
                    label: perm.allowed
                      ? `${buildingItem.actionLabel} · ${buildingItem.label}`
                      : perm.reason || `${buildingItem.label} (Restricted)`,
                  },
                }),
              );
            }
          } else {
            canvas.style.cursor = 'grab';
            if (hoveredInteractableId !== null) {
              hoveredInteractableId = null;
              window.dispatchEvent(
                new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                  detail: { id: '', state: 'idle', label: '' },
                }),
              );
            }
          }
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const hadMultitouch = Boolean(inputState.multitouchActive);
      const ownedGesture = inputState.primaryPointerId === e.pointerId;
      const { wasSingleClick } = endWorldPointer(inputState, e.pointerId, 6);
      if (ownedGesture) pointerGestureCameraMode = null;
      releaseCanvasPointerCapture(e.pointerId);
      if (!isPrimaryMouseButton(e.pointerType, e.button)) {
        return;
      }
      const allowClick = canTriggerWorldClick({
        wasSingleClick,
        pointerType: e.pointerType,
        button: e.button,
        pointerLocked: inputState.pointerLocked,
        multitouchOccurred: hadMultitouch,
      });
      if (allowClick && viewModeRef.current === 'overview') {
        const buildingId = getAtlasBuildingAtClientPoint(e.clientX, e.clientY);
        const canFocusAnotherBuilding = [
          'CITY_ATLAS', 'BUILDING_HOVER', 'BUILDING_SELECTED',
          'BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION',
        ].includes(atlasCameraState);
        if (
          buildingId &&
          buildingId !== atlasSelectedDistrictId &&
          canFocusAnotherBuilding &&
          canTransitionAtlasState(atlasCameraState, 'BUILDING_APPROACH')
        ) {
          window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
            detail: { type: 'select-building', districtId: buildingId },
          }));
        }
      } else if (allowClick) {
        // Trigger a luminous concentric shockwave ripple on the obsidian basin at click origin
        updateCursorWorldPoint(e.clientX, e.clientY);
        palette.triggerRipple(cursorTargetX, cursorTargetZ, shaderTime - 1.2);
        needsRender = true;
        scheduleTick();

        const entity = getEntityAtClientPoint(e.clientX, e.clientY);
        if (entity) {
          hoverCbRef.current(null);
          if (entity.kind === 'district') {
            const dMeta = getDistrictById(entity.id as WorldDistrictId);
            palette.triggerRipple(dMeta.position.x, dMeta.position.z, shaderTime - 1.2);
            flyToRef.current(entity.id as WorldDistrictId);
          } else if (entity.kind === 'project') {
            flyToRef.current('projects', { openPanel: true, routeOverride: entity.route });
          } else if (entity.kind === 'community') {
            flyToRef.current('profile', { openPanel: true, routeOverride: entity.route });
          } else if (entity.kind === 'sanctuary' && entity.zone) {
            if (entity.id.startsWith('region:')) {
              const regionId = entity.id.slice('region:'.length) as TaskRegionId;
              onFocusRegionRef.current(focusedRegionRef.current === regionId ? null : regionId);
              onSanctuarySelectRef.current({ zone: 'tasks', entityType: 'none', entityId: null });
            } else {
              if (entity.entityType === 'task') {
                onFocusRegionRef.current(null);
              }
              onSanctuarySelectRef.current({
                zone: entity.zone,
                entityType: entity.entityType ?? 'none',
                entityId: entity.entityType && entity.entityType !== 'none' ? entity.id : null,
              });
            }
          }
        } else {
          const avatarHit = getRemoteAvatarAtClientPoint(e.clientX, e.clientY);
          if (avatarHit) {
            hoverCbRef.current(null);
            window.dispatchEvent(
              new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
                detail: {
                  tab: 'people',
                  selectedUserId: avatarHit.userId,
                  selectedUsername: avatarHit.username,
                  source: 'avatar',
                },
              }),
            );
          } else if (!isSanctuaryRef.current) {
          const buildingHit = getBuildingHitAtClientPoint(e.clientX, e.clientY);
          if (buildingHit.displayId) {
            const displayDef = getWorldDisplayById(buildingHit.displayId);
            if (displayDef?.destination.requiresAuth && !authRef.current) {
              window.dispatchEvent(
                new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
                  detail: { id: displayDef.id, state: 'error', label: 'Sign in required.' },
                }),
              );
              window.dispatchEvent(
                new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
                  detail: { route: '/login', intent: 'in-app' },
                }),
              );
            } else {
              worldDisplayController.selectDisplay(buildingHit.displayId, {
                source: e.pointerType === 'touch' ? 'touch' : 'pointer',
                requestCamera: false,
              });
            }
          } else if (buildingHit.interactable) {
            activateInteractable(buildingHit.interactable);
          }
          }
        }
      }
      if (e.pointerType !== 'mouse') {
        inputState.cursorTargetStrength = 0;
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const ownedGesture = inputState.primaryPointerId === e.pointerId;
      releaseCanvasPointerCapture(e.pointerId);
      cancelWorldPointer(inputState, e.pointerId);
      if (ownedGesture) pointerGestureCameraMode = null;
    };

    const onLostPointerCapture = (e: PointerEvent) => {
      const ownedGesture = inputState.primaryPointerId === e.pointerId;
      cancelWorldPointer(inputState, e.pointerId);
      if (ownedGesture) pointerGestureCameraMode = null;
    };

    const onPointerLeave = () => {
      inputState.cursorTargetStrength = 0;
    };

    const onWheel = (e: WheelEvent) => {
      if (isWorldInputSuspended()) return;
      e.preventDefault();
      const inWalkingView = viewModeRef.current !== 'overview' || atlasCameraState === 'FIRST_PERSON_INTERIOR';
      if (settingsRef.current.cameraMode === 'first-person' && inWalkingView) return;
      if (settingsRef.current.cameraMode === 'third-person' && inWalkingView) {
        const factor = e.deltaY > 0 ? 1.08 : 0.92;
        const nextDist = clampThirdPersonDistance(settingsRef.current.thirdPersonDistanceM * factor);
        if (Math.abs(nextDist - settingsRef.current.thirdPersonDistanceM) > 0.005) {
          settingsRef.current = { ...settingsRef.current, thirdPersonDistanceM: nextDist };
          updateRenderSettings({ thirdPersonDistanceM: nextDist });
          needsRender = true;
          scheduleTick();
        }
        return;
      }
      offsetVec.copy(desiredPos).sub(desiredTarget);
      spherical.setFromVector3(offsetVec);
      const factor = e.deltaY > 0 ? 1.09 : 0.91;
      const inCityAtlas = viewModeRef.current === 'overview' &&
        (atlasCameraState === 'CITY_ATLAS' || atlasCameraState === 'BUILDING_HOVER');
      const minZoom = inCityAtlas ? 120 : 8;
      const maxZoom = inCityAtlas ? 1480 : masterplanRoamActive ? 380 : 165;
      spherical.radius = Math.max(minZoom, Math.min(maxZoom, spherical.radius * factor));
      offsetVec.setFromSpherical(spherical);
      desiredPos.copy(desiredTarget).add(offsetVec);
      flightTotalDist = 0;
      interruptChoreography();
      needsRender = true;
      scheduleTick();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isWorldInputSuspended()) {
        inputState.pinchDist = 0;
        return;
      }
      // Track only touches targeting the canvas so simultaneous virtual joystick
      // or action-button thumbs do not cancel camera look or trigger pinch zoom.
      if (e.targetTouches.length >= 2) {
        inputState.multitouchActive = true;
        inputState.pointerDown = false;
        inputState.primaryPointerId = null;
      }
      if (e.targetTouches.length === 2) {
        const t0 = e.targetTouches[0];
        const t1 = e.targetTouches[1];
        inputState.pinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isWorldInputSuspended()) {
        inputState.pinchDist = 0;
        return;
      }
      if (e.targetTouches.length === 2) {
        e.preventDefault();
        const inWalkingView = viewModeRef.current !== 'overview' || atlasCameraState === 'FIRST_PERSON_INTERIOR';
        if (settingsRef.current.cameraMode === 'first-person' && inWalkingView) return;
        const t0 = e.targetTouches[0];
        const t1 = e.targetTouches[1];
        const d = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (settingsRef.current.cameraMode === 'third-person' && inWalkingView) {
          if (inputState.pinchDist > 0 && d > 0) {
            const factor = inputState.pinchDist / d;
            const nextDist = clampThirdPersonDistance(settingsRef.current.thirdPersonDistanceM * factor);
            if (Math.abs(nextDist - settingsRef.current.thirdPersonDistanceM) > 0.005) {
              settingsRef.current = { ...settingsRef.current, thirdPersonDistanceM: nextDist };
              updateRenderSettings({ thirdPersonDistanceM: nextDist });
              needsRender = true;
              scheduleTick();
            }
          }
          inputState.pinchDist = d;
          return;
        }
        if (inputState.pinchDist > 0 && d > 0) {
          const factor = inputState.pinchDist / d;
          offsetVec.copy(desiredPos).sub(desiredTarget);
          spherical.setFromVector3(offsetVec);
          const inCityAtlas = viewModeRef.current === 'overview' &&
            (atlasCameraState === 'CITY_ATLAS' || atlasCameraState === 'BUILDING_HOVER');
          const minZoom = inCityAtlas ? 120 : 8;
          const maxZoom = inCityAtlas ? 1480 : masterplanRoamActive ? 380 : 165;
          spherical.radius = Math.max(minZoom, Math.min(maxZoom, spherical.radius * factor));
          offsetVec.setFromSpherical(spherical);
          desiredPos.copy(desiredTarget).add(offsetVec);
          flightTotalDist = 0;
          needsRender = true;
          scheduleTick();
        }
        inputState.pinchDist = d;
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.type === 'touchcancel') {
        invalidateInput('pointer-cancel');
        return;
      }
      if (e.targetTouches.length < 2) {
        inputState.pinchDist = 0;
      }
      if (e.targetTouches.length === 0) {
        inputState.multitouchActive = false;
      }
    };

    const activateInteractable = (
      target: Pick<
        NearbyInteractableSnapshot,
        'id' | 'kind' | 'label' | 'route' | 'roomId' | 'doorId' | 'elevatorId' | 'targetFloor' | 'stationId' | 'podStopId' | 'destinationStationId' | 'lineId' | 'districtId'
      >,
    ) => {
      const regEntry = getRegistryEntryById(target.id);
      if (regEntry) {
        const perm = canActivateRegistryEntry(regEntry, {
          isAuthenticated: Boolean(authRef.current),
          platformRole: authRef.current?.platformRole,
        });
        if (!perm.allowed) {
          window.dispatchEvent(
            new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
              detail: {
                id: target.id,
                state: 'error',
                label: perm.reason || 'Sign in required.',
              },
            }),
          );
          if (!authRef.current) {
            window.dispatchEvent(
              new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
                detail: { route: '/login', intent: 'in-app' },
              }),
            );
          }
          return;
        }
      }
      // Validate required targets before emitting a success state. These IDs are
      // generated from the same world registries, but can be stale during transitions.
      const maglevLineForTarget =
        target.kind === 'maglev-board' && target.stationId
          ? MAGLEV_LINES.find(
              (line) => line.id === target.lineId && line.stationIds.includes(target.stationId!),
            ) ?? MAGLEV_LINES.find((line) => line.stationIds.includes(target.stationId!))
          : null;
      const maglevNextStationId =
        target.kind === 'maglev-board' && target.stationId && maglevLineForTarget
          ? maglevLineForTarget.stationIds[
              (maglevLineForTarget.stationIds.indexOf(target.stationId) + 1) %
                maglevLineForTarget.stationIds.length
            ] ?? null
          : null;
      const routePortalRoom =
        target.kind === 'route-portal' && target.roomId
          ? getEndpointRoomByRoomId(target.roomId)
          : undefined;
      const routePortalRoute = target.roomId
        ? routePortalRoom
          ? getConcreteNavigationRoute(routePortalRoom)
          : null
        : target.route;
      let unavailableReason: string | null = null;
      const characterScaleInteraction =
        target.kind === 'elevator-call' ||
        target.kind === 'elevator-panel' ||
        target.kind === 'route-portal' ||
        target.kind === 'workstation' ||
        target.kind === 'display' ||
        target.kind === 'transit-terminal' ||
        target.kind === 'maglev-board' ||
        target.kind === 'pod-board';
      if (worldFormState.form === 'vehicle' && characterScaleInteraction) {
        unavailableReason = 'Switch back to character form before entering rooms or public transit.';
      } else if (target.kind === 'door' && (!target.doorId || !physicsWorld.doors.some((door) => door.id === target.doorId))) {
        unavailableReason = 'This door is temporarily unavailable.';
      } else if (
        target.kind === 'elevator-call' &&
        (!target.elevatorId ||
          typeof target.targetFloor !== 'number' ||
          !physicsWorld.elevators.some(
            (elevator) => elevator.id === target.elevatorId && elevator.floors.some((floor) => floor.index === target.targetFloor),
          ))
      ) {
        unavailableReason = 'This elevator stop is temporarily unavailable.';
      } else if (
        target.kind === 'elevator-panel' &&
        (!target.elevatorId ||
          !physicsWorld.elevators.some((elevator) =>
            elevator.id === target.elevatorId &&
              (target.targetFloor === undefined
                ? !elevator.moving
                : elevator.floors.some((floor) => floor.index === target.targetFloor)),
          ))
      ) {
        unavailableReason = 'This elevator panel is temporarily unavailable or still moving.';
      } else if (
        target.kind === 'route-portal' &&
        (!routePortalRoute || !routePortalRoute.startsWith('/') || routePortalRoute.startsWith('//'))
      ) {
        unavailableReason = 'This destination is temporarily unavailable.';
      } else if (
        target.kind === 'transit-terminal' &&
        (!target.stationId ||
          !getStationById(target.stationId) ||
          !MAGLEV_LINES.some((line) => line.stationIds.includes(target.stationId!)))
      ) {
        unavailableReason = 'This transit terminal is temporarily unavailable.';
      } else if (
        target.kind === 'maglev-board' &&
        (!target.stationId ||
          !getStationById(target.stationId) ||
          !maglevLineForTarget ||
          !maglevNextStationId ||
          !buildTransitJourney('maglev', target.stationId, maglevNextStationId))
      ) {
        unavailableReason = 'This Maglev platform is temporarily unavailable.';
      } else if (
        target.kind === 'pod-board' &&
        (!target.stationId ||
          !target.podStopId ||
          !target.destinationStationId ||
          !getStationById(target.stationId) ||
          !getStationById(target.destinationStationId) ||
          !PRT_POD_STOPS.some(
            (stop) =>
              stop.id === target.podStopId &&
              stop.stationId === target.stationId &&
              stop.connectedStopIds.some((destinationId) =>
                PRT_POD_STOPS.some(
                  (destination) =>
                    destination.id === destinationId && destination.stationId === target.destinationStationId,
                ),
              ),
          ) ||
          !buildTransitJourney('pod', target.stationId, target.destinationStationId))
      ) {
        unavailableReason = 'This pod route is temporarily unavailable.';
      } else if (
        (target.kind === 'workstation' || target.kind === 'display') &&
        !target.route &&
        !getWorldDisplayForRoom(atlasSelectedRoomId ?? '')
      ) {
        unavailableReason = 'This workspace destination is unavailable.';
      }

      if (unavailableReason) {
        window.dispatchEvent(
          new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
            detail: { id: target.id, state: 'error', label: unavailableReason },
          }),
        );
        return;
      }

      // Preflight custom social destinations before emitting an activation state.
      // A visible success toast must never outlive a missing pose, table, or building anchor.
      if (target.kind === 'social') {
        const commonsSpec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
        const parkInt = getParkInteractableSpec(target.id);
        const cafeInt = getCafeteriaInteractableSpec(target.id);
        const missingSocialTarget = !parkInt && !cafeInt;
        const missingParkGatherTarget = Boolean(
          parkInt &&
            ((parkInt.role === 'cafeteria-link' && !commonsSpec) ||
              (parkInt.role !== 'cafeteria-link' &&
                parkInt.role !== 'wayfinder' &&
                (!parkInt.gatherPoseLocal || !commonsSpec))),
        );
        const missingCafeGatherTarget =
          cafeInt?.role === 'table' &&
          (!cafeInt.tableId || !getCafeteriaTableById(cafeInt.tableId) || !commonsSpec);
        if (missingSocialTarget || missingParkGatherTarget || missingCafeGatherTarget) {
          window.dispatchEvent(
            new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
              detail: {
                id: target.id,
                state: 'error',
                label: missingSocialTarget
                  ? 'This interaction is no longer available. Please choose another location.'
                  : 'This gathering spot is temporarily unavailable. Please try another location.',
              },
            }),
          );
          return;
        }
      }

      window.dispatchEvent(
        new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
          detail: { id: target.id, state: 'activated', label: target.label },
        }),
      );
      if (target.kind === 'door' && target.doorId) {
        const door = physicsWorld.doors.find((d) => d.id === target.doorId);
        if (door) {
          door.manualOpen = !door.manualOpen;
          worldAudio.playCue(door.manualOpen ? 'door-open' : 'door-close');
        }
      } else if (target.kind === 'elevator-call' && target.elevatorId) {
        const el = physicsWorld.elevators.find((e) => e.id === target.elevatorId);
        if (el && typeof target.targetFloor === 'number') {
          callElevatorToFloor(el, target.targetFloor);
          worldAudio.playCue('elevator-call');
        }
      } else if (target.kind === 'elevator-panel' && target.elevatorId) {
        const elevator = physicsWorld.elevators.find((item) => item.id === target.elevatorId);
        if (elevator) {
          callElevatorToFloor(elevator, target.targetFloor ?? elevator.currentFloorIndex);
          worldAudio.playCue('elevator-call');
        }
      } else if (target.kind === 'route-portal') {
        worldAudio.playCue('nav-chime');
        if (target.roomId) {
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
              detail: { roomId: target.roomId },
            }),
          );
        } else if (routePortalRoute) {
          window.dispatchEvent(
            new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
              detail: { route: routePortalRoute, intent: 'in-app' },
            }),
          );
        }
      } else if (target.kind === 'workstation' || target.kind === 'display') {
        worldAudio.playCue('interact-confirm');
        const displayDef = atlasSelectedRoomId ? getWorldDisplayForRoom(atlasSelectedRoomId) : null;
        if (displayDef && target.kind === 'display') {
          worldDisplayController.selectDisplay(displayDef.id, {
            source: 'keyboard',
            requestCamera: false,
          });
        } else {
          pulseObjectHighlight(target.id);
          if (activeInteriorDistrictId && atlasSelectedRoomId) {
            const focusPresetId: RoomCameraPresetId = target.kind === 'display' ? 'hud' : 'workstation';
            const pose = resolveWorldCameraPreset(activeInteriorDistrictId, atlasSelectedRoomId, focusPresetId);
            if (pose) {
              startPresetTransition(
                { position: pose.position, target: pose.target, fov: pose.fov },
                focusPresetId,
                atlasSelectedRoomId,
                activeInteriorDistrictId,
                pose.floorY,
                true,
              );
            }
          }
        }
        // Labels describe opening the endpoint, not only focusing the console.
        // Displays may be owned by the display controller, but their explicit route
        // remains the authoritative fallback/navigation action.
        if (target.route && (target.kind === 'workstation' || (target.kind === 'display' && !displayDef))) {
          window.dispatchEvent(
            new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
              detail: { route: target.route, intent: 'in-app' },
            }),
          );
        }
      } else if (target.kind === 'transit-terminal' && target.stationId) {
        worldAudio.playCue('interact-confirm');
        window.dispatchEvent(new CustomEvent(NOCTURNE_OPEN_TERMINAL_EVENT, { detail: { stationId: target.stationId } }));
      } else if (target.kind === 'maglev-board' && target.stationId && maglevLineForTarget && maglevNextStationId) {
        // The preflight above verifies the next stop can form a real journey.
        worldAudio.playCue('station-chime');
        startTransitJourney({
          mode: 'maglev',
          fromStationId: target.stationId,
          toStationId: maglevNextStationId,
          lineId: maglevLineForTarget.id,
        });
      } else if (target.kind === 'pod-board' && target.stationId && target.destinationStationId) {
        worldAudio.playCue('station-chime');
        startTransitJourney({ mode: 'pod', fromStationId: target.stationId, toStationId: target.destinationStationId });
      } else if (target.kind === 'social') {
        const parkInt = getParkInteractableSpec(target.id);
        if (parkInt) {
          if (parkInt.role === 'cafeteria-link') {
            window.dispatchEvent(new CustomEvent(NOCTURNE_ENTER_CAFETERIA_EVENT));
          } else if (parkInt.role === 'wayfinder') {
            window.dispatchEvent(
              new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
                detail: {
                  tab: 'people',
                  notice: 'Viewing nearby participants in Draftwork Park.',
                },
              }),
            );
          } else {
            const commonsSpec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
            if (parkInt.gatherPoseLocal && commonsSpec) {
              const gpos = parkPlazaLocalToWorld(
                commonsSpec.worldCenterX,
                commonsSpec.worldCenterZ,
                parkInt.gatherPoseLocal.plazaX,
                parkInt.gatherPoseLocal.plazaZ,
                parkInt.gatherPoseLocal.y,
              );
              const gyaw = parkInt.gatherPoseLocal.yaw;
              resetWorldFormForArrival();
              playerState = createInitialPlayerState(gpos.x, gpos.y, gpos.z, gyaw);
              syncCameraViewToPlayer();
              masterplanRoamActive = true;
              activeMasterplanDistrictId = 'commons';
              activeInteriorDistrictId = null;
              atlasSelectedDistrictId = 'commons';
              atlasSelectedFloorIndex = 0;
              atlasSelectedRoomId = null;
              atlasCameraState = 'FIRST_PERSON_INTERIOR';
              if (settingsRef.current.cameraMode === 'third-person') {
                commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
              } else {
                commitPoseIntent(
                  {
                    position: { x: gpos.x, y: gpos.y + PLAYER_EYE_HEIGHT_M, z: gpos.z },
                    target: {
                      x: gpos.x + Math.sin(gyaw) * 8,
                      y: gpos.y + 1.35,
                      z: gpos.z + Math.cos(gyaw) * 8,
                    },
                    fov: targetFov,
                    source: 'teleport',
                  },
                  { snap: true, commitNow: true },
                );
              }
              emitAtlasState('FIRST_PERSON_INTERIOR', 'commons', 0, null, 1, null);
              emitChoreographyState('explore', 'commons', null);
              emitCameraState(false);
              runMasterplanStreaming(performance.now(), true);
              lastOrientationEmit = 0;
            }
            window.dispatchEvent(
              new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
                detail: { tab: 'room', notice: `Relaxing at ${parkInt.label} in Draftwork Park.` },
              }),
            );
          }
          needsRender = true;
          scheduleTick();
          return;
        }
        const cafeInt = getCafeteriaInteractableSpec(target.id);
        if (cafeInt?.role === 'menu') {
          window.dispatchEvent(
            new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
              detail: { tab: 'people', notice: 'Viewing nearby participants in the Draftwork Cafeteria.' },
            }),
          );
        } else if (cafeInt?.role === 'espresso') {
          window.dispatchEvent(
            new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
              detail: { tab: 'room', notice: 'Opened the Cafeteria conversation.' },
            }),
          );
        } else if (cafeInt?.role === 'table' && cafeInt.tableId) {
          const tableSpec = getCafeteriaTableById(cafeInt.tableId);
          const commonsSpec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
          if (tableSpec && commonsSpec) {
            const gpos = getDraftworkCafeteriaTableGatherPoseWorld(
              tableSpec,
              commonsSpec.worldCenterX,
              commonsSpec.worldCenterZ,
            );
            const fwd = computeHorizontalForward(gpos.yaw);
            resetWorldFormForArrival();
            playerState = createInitialPlayerState(gpos.x, gpos.y, gpos.z, gpos.yaw);
            masterplanRoamActive = true;
            activeMasterplanDistrictId = 'commons';
            activeInteriorDistrictId = 'commons';
            atlasSelectedDistrictId = 'commons';
            atlasSelectedFloorIndex = 0;
            atlasSelectedRoomId = DRAFTWORK_CAFETERIA_ID;
            atlasCameraState = 'FIRST_PERSON_INTERIOR';
            syncCameraViewToPlayer();
            if (settingsRef.current.cameraMode === 'third-person') {
              commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
            } else {
              commitPoseIntent(
                {
                  position: { x: gpos.x, y: gpos.y + PLAYER_EYE_HEIGHT_M, z: gpos.z },
                  target: {
                    x: gpos.x + fwd.x * 4,
                    y: gpos.y + 1.15,
                    z: gpos.z + fwd.z * 4,
                  },
                  fov: targetFov,
                  source: 'teleport',
                },
                { snap: true, commitNow: true },
              );
            }
            emitAtlasState('FIRST_PERSON_INTERIOR', 'commons', 0, DRAFTWORK_CAFETERIA_ID, 0, null);
            emitChoreographyState('explore', 'commons', null);
            emitCameraState(false);
            runMasterplanStreaming(performance.now(), true);
            lastOrientationEmit = 0;
          }
          window.dispatchEvent(
            new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
              detail: { tab: 'room', notice: `Gathered at ${tableSpec?.label ?? 'a table'} — say hello!` },
            }),
          );
        } else {
          window.dispatchEvent(
            new CustomEvent<OpenCollabEventDetail>(NOCTURNE_OPEN_COLLAB_EVENT, {
              detail: { tab: 'room' },
            }),
          );
        }
      }
      needsRender = true;
      scheduleTick();
    };

    const performInteract = () => {
      if (!currentNearbyInteractable) return;
      activateInteractable(currentNearbyInteractable);
    };

    const getCharacterAbilityBlockReason = (options?: { allowInterruptChoreography?: boolean }): string | null => {
      const atlasInterior = atlasCameraState === 'FIRST_PERSON_INTERIOR' && !activeAtlasTrajectory;
      const inWalkableView =
        (viewModeRef.current !== 'overview' || atlasInterior) &&
        !(isSanctuaryRef.current && viewModeRef.current === 'district');
      if (!isWalkingCameraMode(settingsRef.current.cameraMode) || !inWalkableView) {
        return 'Switch to walking mode to dash or jump.';
      }
      if (worldFormState.transition) {
        return 'Wait until the transformation finishes.';
      }
      if (worldFormState.form !== 'character') {
        return 'Exit vehicle form (V) to dash or jump.';
      }
      if (isWorldInputSuspended() || portalTransitionController.isBlockingWorldInput()) {
        return 'Close the active panel to move.';
      }
      if (activeTransitJourney) {
        return 'Finish the current transit journey first.';
      }
      if (activeCinematicEntry || activeAtlasTrajectory || activePresetTransition) {
        return 'Wait until the camera transition finishes.';
      }
      if (!options?.allowInterruptChoreography && activeChoreography) {
        return 'Wait until the current camera move finishes.';
      }
      return null;
    };

    const emitAbilityNotice = (
      id: 'player:dash' | 'player:jump',
      state: 'activated' | 'error',
      label: string,
    ) => {
      window.dispatchEvent(
        new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
          detail: { id, state, label },
        }),
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Never intercept typing inside text controls, open modal dialogs, or browser/OS modifier shortcuts.
      if (
        isShortcutTargetBlocked(e.target, { allowInEditable: false, allowInDialog: false }) ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        e.defaultPrevented
      ) {
        return;
      }
      if (matchShortcutEvent('system.escape', e, { allowRepeat: true })) return;
      if (portalTransitionController.isBlockingWorldInput() || isWorldInputSuspended()) return;
      // Keep the physical player/camera pair stable during camera-owned travel.
      // Exits are the one exception: interruptChoreography completes them atomically
      // before accepting the movement key.
      const cameraTransitionOwnsInput = Boolean(
        activeTransitJourney ||
        activeAtlasTrajectory ||
        activeCinematicEntry ||
        activePresetTransition ||
        (activeChoreography && activeChoreography.path.kind !== 'exit')
      );
      if (cameraTransitionOwnsInput) return;
      if (
        e.code === 'KeyW' &&
        viewModeRef.current === 'overview' &&
        !isSanctuaryRef.current &&
        ['CITY_ATLAS', 'BUILDING_HOVER', 'BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasCameraState)
      ) {
        e.preventDefault();
        if (e.repeat) return;
        // Enter the real plaza walk mode instead of moving the Atlas camera.
        // Preserve W as held input so forward motion begins as soon as the view
        // mode handoff commits on the next React render.
        activateWorldAudioFromGesture();
        pressWorldKey(inputState, e.code, { suspended: false });
        atlasRoamRequested = true;
        window.dispatchEvent(new CustomEvent(NOCTURNE_START_ROAM_EVENT, {
          detail: { districtId: atlasSelectedDistrictId ?? 'central-nexus' },
        }));
        scheduleTick();
        return;
      }
      if (isWorldMovementKey(e.code)) {
        if (
          e.code === 'Space' ||
          e.code === 'KeyQ' ||
          e.code === 'KeyV' ||
          e.code === 'ArrowUp' ||
          e.code === 'ArrowDown' ||
          e.code === 'ArrowLeft' ||
          e.code === 'ArrowRight'
        ) {
          e.preventDefault();
        }
        // Form switching has its own preflight. Do not cancel a choreography before
        // that preflight decides whether the requested transformation is allowed.
        const transformShortcut = getShortcutById('world.action.transform');
        if (transformShortcut?.codes?.includes(e.code)) {
          if (e.repeat) return;
          const newlyPressed = pressWorldKey(inputState, e.code, { suspended: false });
          if (newlyPressed) {
            activateWorldAudioFromGesture();
            window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT));
          }
          scheduleTick();
          return;
        }
        const jumpShortcut = getShortcutById('world.action.jump');
        const dashShortcut = getShortcutById('world.action.dash');
        const isJump = Boolean(jumpShortcut?.codes?.includes(e.code));
        const isDash = Boolean(dashShortcut?.codes?.includes(e.code));
        if (isJump || isDash) {
          if (e.repeat) return;
          const blockReason = getCharacterAbilityBlockReason({ allowInterruptChoreography: true });
          if (blockReason) {
            if (isDash) {
              dashDiagnostics.rejectionCount += 1;
              dashDiagnostics.lastRejectionReason = blockReason;
            }
            emitAbilityNotice(isDash ? 'player:dash' : 'player:jump', 'error', blockReason);
            return;
          }
          activateWorldAudioFromGesture();
          interruptChoreography();
          pressWorldKey(inputState, e.code, { suspended: false });
          if (isJump) inputState.jumpPressed = true;
          if (isDash) inputState.dashPressed = true;
          needsRender = true;
          scheduleTick();
          return;
        }
        activateWorldAudioFromGesture();
        interruptChoreography();
        pressWorldKey(inputState, e.code, { suspended: false });
        scheduleTick();
      } else if (matchShortcutEvent('world.action.interact', e)) {
        if (currentNearbyInteractable) activateWorldAudioFromGesture();
        performInteract();
      }
    };

    const unregisterCanvasPortalEscape = escapeArbiter.register({
      id: 'spatial-canvas-portal',
      priority: 'portal-transition',
      handle: () => {
        if (!portalTransitionController.isBlockingWorldInput()) return false;
        portalTransitionController.cancel('escape');
        return true;
      },
    });

    const unregisterCanvasCameraEscape = escapeArbiter.register({
      id: 'spatial-canvas-camera-transition',
      priority: 'camera-transition',
      handle: () => {
        if (isWorldInputSuspended()) return false;
        if (activeCinematicEntry || activePresetTransition) {
          interruptChoreography();
          return true;
        }
        return false;
      },
    });

    const unregisterCanvasInteriorEscape = escapeArbiter.register({
      id: 'spatial-canvas-interior-nav',
      priority: 'interior-navigation',
      handle: () => {
        if (isWorldInputSuspended()) return false;
        if (cameraHistoryStack.length > 0) {
          const prev = cameraHistoryStack.pop()!;
          activeCameraPreset = prev.preset;
          startPresetTransition(
            { position: prev.position, target: prev.target, fov: prev.fov },
            'return',
            prev.roomId,
            prev.districtId,
            prev.floorY,
            false,
          );
          return true;
        }
        if (activeInteriorDistrictId && atlasSelectedRoomId && activeCameraPreset !== 'hud') {
          const hudPose = resolveWorldCameraPreset(activeInteriorDistrictId, atlasSelectedRoomId, 'hud');
          if (hudPose) {
            startPresetTransition(
              { position: hudPose.position, target: hudPose.target, fov: hudPose.fov },
              'hud',
              atlasSelectedRoomId,
              activeInteriorDistrictId,
              hudPose.floorY,
              false,
            );
            return true;
          }
        }
        if (activeInteriorDistrictId && canTransitionAtlasState(atlasCameraState, 'RETURN_TO_BUILDING')) {
          window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
            detail: { type: 'return-building', districtId: activeInteriorDistrictId },
          }));
          return true;
        }
        return false;
      },
    });

    const unregisterCanvasBuildingEscape = escapeArbiter.register({
      id: 'spatial-canvas-building-nav',
      priority: 'building-navigation',
      handle: () => {
        if (isWorldInputSuspended()) return false;
        if (atlasSelectedDistrictId && canTransitionAtlasState(atlasCameraState, 'RETURN_TO_ATLAS')) {
          window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
            detail: { type: 'return-atlas', districtId: atlasSelectedDistrictId },
          }));
          return true;
        }
        return false;
      },
    });

    const onKeyUp = (e: KeyboardEvent) => {
      releaseWorldKey(inputState, e.code);
    };

    const onWindowBlur = () => {
      worldAudio.setWorldActive(false);
      invalidateInput('window-blur');
    };

    const onFocusIn = (e: FocusEvent) => {
      if (isEditableElementTarget(e.target as HTMLElement | null)) {
        invalidateInput('editable-focus');
      }
    };

    const onPointerLockChange = () => {
      const nextLocked = document.pointerLockElement === canvas;
      if (!nextLocked) {
        invalidateInput('pointer-lock-exit', { preservePointerLock: true });
      }
      inputState.pointerLocked = nextLocked;
      window.dispatchEvent(new CustomEvent<boolean>(NOCTURNE_POINTER_LOCK_STATE_EVENT, { detail: nextLocked }));
      canvas.style.cursor = nextLocked ? 'none' : 'grab';
    };

    const onPointerLockError = () => {
      invalidateInput('pointer-lock-error');
      window.dispatchEvent(new CustomEvent<boolean>(NOCTURNE_POINTER_LOCK_STATE_EVENT, { detail: false }));
      canvas.style.cursor = 'grab';
    };

    const onTogglePointerLock = () => {
      if (document.pointerLockElement === canvas) {
        releasePointerLockSafely();
        return;
      }
      if (isWorldInputSuspended()) return;
      try {
        const result = canvas.requestPointerLock?.() as unknown as Promise<void> | void;
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(() => {
            onPointerLockError();
          });
        }
      } catch {
        // Pointer lock may be blocked in sandboxed iframes; drag-orbit remains available.
        onPointerLockError();
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      glLost = true;
      contextLossCount += 1;
      lastContextLostAtMs = Date.now();
      const metrics = collectRendererMetrics(renderer);
      contextLossSnapshot = {
        profile: currentQualityProfile,
        width: renderer.domElement.width,
        height: renderer.domElement.height,
        pixelRatio: renderer.getPixelRatio(),
        geometries: metrics.geometries,
        textures: metrics.textures,
        programs: metrics.programs,
      };
      pushBlinkEvent(
        'webgl-context-lost',
        `profile=${currentQualityProfile} ${metrics.textures}tex ${renderer.domElement.width}x${renderer.domElement.height}`,
      );
      // A lost context invalidates its sync handles; release our JS references
      // instead of retaining stale fences until the renderer is unmounted.
      gpuPacer.flushAllFences();
      gpuPacer.clearScheduled();
      physicsAccumulator.reset();
      lastContinuousRenderTs = 0;
      renderer.renderLists.dispose();
      // Cancel any active transit journey, portal transition, camera choreography, and held input cleanly so avatar/overlays never stick on WebGL loss.
      cancelTransitJourney();
      interruptChoreography();
      invalidateInput('context-lost');
      clearHighlight();
      portalTransitionController.fail(0, 'WebGL context lost');
      worldDisplayController.clearTransientState();
      // Keep canvas mounted so webglcontextrestored can fire and recover gracefully.
      setContextLost(true);
      setWorldFallback(true);
    };

    const onContextRestored = () => {
      if (disposed) return;
      if (restoreFailureCount >= 3) {
        glLost = true;
        setContextLost(true);
        setWorldFallback(true);
        setWorldError('WebGL context could not be restored. Interactive 2D map is active.');
        return;
      }
      const restoreStartMs = performance.now();
      try {
        const restoreTod = settingsRef.current.timeOfDay;
        envCache.clear();
        if (keyLight.shadow.map) {
          safeDisposeResource(keyLight.shadow.map);
          keyLight.shadow.map = null;
        }
        const nextEnv = envCache.getOrBuild(restoreTod);
        envTargetTod = restoreTod;
        scene.environment = nextEnv.texture;
        masterplanMats.refreshTexturesAfterContextRestore();
        masterplan.refreshAfterContextRestore();
        if (masterplan.terrainGroundMesh.parent !== masterplan.root) {
          masterplan.root.add(masterplan.terrainGroundMesh);
        }
        masterplan.terrainGroundMesh.visible = true;
        if (masterplan.obsidianFoundation.group.parent !== masterplan.root) {
          masterplan.root.add(masterplan.obsidianFoundation.group);
        }
        masterplan.obsidianFoundation.group.visible = true;
        localCharacter.refreshAfterContextRestore?.();
        remoteAvatars.refreshAfterContextRestore();
        if (remoteAvatars.root.parent !== scene) {
          scene.add(remoteAvatars.root);
        }
        if (hoverVehicle.root.parent !== scene) {
          scene.add(hoverVehicle.root);
        }
        dedupeLocalPlayerMeshes(scene, localCharacter.root);
        applyQualityProfileLive(currentQualityProfile, false);
        applyLightingPreset(restoreTod);
        runMasterplanStreaming(performance.now(), true);
        if (!capsRef.current.isSoftwareGl) {
          renderer.compile(scene, camera);
        }
        contextRestoreCount += 1;
        lastContextRestoredAtMs = Date.now();
        lastRestoreDurationMs = Math.round((performance.now() - restoreStartMs) * 10) / 10;
        pushBlinkEvent('webgl-context-restored', `duration=${lastRestoreDurationMs}ms`);
        glLost = false;
        if (settingsRef.current.cameraMode !== 'first-person') {
          isFirstPersonEyeCamActive = false;
        }
        previousPlayerPhysicsState = playerState;
        snapshotPrtPodRenderState(prtPods);
        setContextLost(false);
        setWorldFallback(false);
        setWorldError(null);
        applyResizeNow(
          Math.max(1, container.clientWidth || window.innerWidth),
          Math.max(1, container.clientHeight || window.innerHeight),
        );
        syncLocalCharacter(0, playerState);
        needsRender = true;
        scheduleTick();
      } catch {
        restoreFailureCount += 1;
        lastRestoreDurationMs = Math.round((performance.now() - restoreStartMs) * 10) / 10;
        pushBlinkEvent('webgl-context-restore-fail', `attempt=${restoreFailureCount}`);
        glLost = true;
        setContextLost(true);
        setWorldFallback(true);
        if (restoreFailureCount >= 3) {
          setWorldError('WebGL context could not be restored. Interactive 2D map is active.');
        }
      }
    };

    const onWorkspaceScroll = (e: Event) => {
      const custom = e as CustomEvent<number>;
      if (typeof custom.detail === 'number') {
        scrollTarget = Math.max(0, Math.min(1, custom.detail));
        needsRender = true;
        scheduleTick();
      }
    };

    const onAcademyChamberChange = () => {
      if (districtRef.current === 'academy' && viewModeRef.current === 'district') {
        setCameraTargetFromState();
        needsRender = true;
        scheduleTick();
      }
    };

    const onAtlasCommand = (e: Event) => {
      const command = (e as CustomEvent<AtlasCommandDetail>).detail;
      if (!command) return;
      const districtId = command.districtId ?? atlasSelectedDistrictId;
      const mobile = (container.clientWidth || window.innerWidth) < 960;
      const startPos = { x: baseCameraPos.x, y: baseCameraPos.y, z: baseCameraPos.z };
      const startTarget = { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z };

      // Commands are accepted only when the explicit Atlas state machine allows the
      // transition. This prevents late clicks from replacing an in-flight camera path.
      if (activeAtlasTrajectory && command.type !== 'cancel') return;
      const targetState: Partial<Record<AtlasCommandDetail['type'], AtlasCameraState>> = {
        'select-building': 'BUILDING_APPROACH',
        'set-floor': 'FLOOR_SELECTION',
        'set-room': 'ROOM_SELECTION',
        'enter-room': 'ROOM_ENTRY',
        'return-building': 'RETURN_TO_BUILDING',
        'return-atlas': 'RETURN_TO_ATLAS',
      };
      const nextState = targetState[command.type];
      if (nextState && !canTransitionAtlasState(atlasCameraState, nextState)) return;
      if (command.type === 'select-building' && command.districtId) {
        const building = getAtlasBuilding(command.districtId);
        atlasSelectedDistrictId = building.districtId;
        atlasSelectedFloorIndex = 0;
        atlasSelectedRoomId = building.mainEntranceRoomId;
        activeInteriorDistrictId = null;
        activeAnchorId = null;
        masterplan.setBuildingHighlight(null, 'none');
        masterplan.setBuildingHighlight(building.districtId, 'selected');
        const path = buildAtlasToBuildingPath(building.districtId, startPos, startTarget, { isMobile: mobile });
        activeChoreography = null;
        activeAtlasTrajectory = { path, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
        emitAtlasState('BUILDING_APPROACH', building.districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, 0, null);
      } else if (command.type === 'set-floor' && districtId && typeof command.floorIndex === 'number') {
        const floor = getAtlasBuilding(districtId).floors.find((item) => item.index === command.floorIndex);
        if (!floor) return;
        atlasSelectedFloorIndex = floor.index;
        atlasSelectedRoomId = floor.rooms[0]?.roomId ?? null;
        emitAtlasState('FLOOR_SELECTION', districtId);
      } else if (command.type === 'set-room' && districtId && command.roomId) {
        const match = getAtlasRoom(districtId, command.roomId);
        if (!match) return;
        atlasSelectedFloorIndex = match.floor.index;
        atlasSelectedRoomId = match.room.roomId;
        emitAtlasState('ROOM_SELECTION', districtId);
      } else if (command.type === 'enter-room' && districtId) {
        const roomId = command.roomId ?? atlasSelectedRoomId ?? getAtlasBuilding(districtId).mainEntranceRoomId;
        const match = getAtlasRoom(districtId, roomId);
        if (!match) return;
        atlasSelectedFloorIndex = match.floor.index;
        atlasSelectedRoomId = match.room.roomId;
        const path = buildRoomEntryPath(districtId, match.room.roomId, startPos, startTarget);
        activeChoreography = null;
        activeAtlasTrajectory = { path, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
        emitAtlasState('ROOM_ENTRY', districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, 0, null);
      } else if (command.type === 'return-building' && districtId) {
        const path = buildReturnToBuildingPath(districtId, startPos, startTarget, { isMobile: mobile });
        activeChoreography = null;
        activePresetTransition = null;
        activeCinematicEntry = null;
        activeAtlasTrajectory = { path, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
        emitAtlasState('RETURN_TO_BUILDING', districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, 0, null);
        emitCameraState(true);
      } else if (command.type === 'return-atlas' && districtId) {
        const path = buildReturnToAtlasPath(districtId, startPos, startTarget, { isMobile: mobile });
        activeChoreography = null;
        activePresetTransition = null;
        activeCinematicEntry = null;
        activeAtlasTrajectory = { path, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
        emitAtlasState('RETURN_TO_ATLAS', districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, 0, null);
        emitCameraState(true);
      } else if (command.type === 'open-workspace') {
        const selected = districtId && atlasSelectedRoomId
          ? getAtlasRoom(districtId, atlasSelectedRoomId)
          : null;
        // Use the registry's safe concrete route for parameterized destinations;
        // never navigate to literal templates such as /projects/:slug.
        const endpoint = selected ? getEndpointRoomByRoomId(selected.room.roomId) : undefined;
        const route = endpoint
          ? getConcreteNavigationRoute(endpoint)
          : selected?.room.route;
        if (
          selected &&
          route?.startsWith('/') &&
          !route.startsWith('//') &&
          ['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasCameraState)
        ) {
          activeAtlasTrajectory = null;
          activeChoreography = null;
          masterplan.setBuildingHighlight(null, 'none');
          atlasSelectedDistrictId = null;
          atlasHoveredDistrictId = null;
          atlasSelectedRoomId = null;
          atlasSelectedFloorIndex = 0;
          atlasCameraState = 'CITY_ATLAS';
          emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);
          window.dispatchEvent(
            new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
              detail: { route, intent: 'in-app' },
            }),
          );
        }
      } else if (command.type === 'cancel') {
        if (districtId && atlasCameraState === 'ROOM_SELECTION' && canTransitionAtlasState(atlasCameraState, 'BUILDING_OVERVIEW')) {
          emitAtlasState('BUILDING_OVERVIEW', districtId);
        } else if (districtId && canTransitionAtlasState(atlasCameraState, 'RETURN_TO_ATLAS')) {
          const path = buildReturnToAtlasPath(districtId, startPos, startTarget, { isMobile: mobile });
          activeChoreography = null;
          activeAtlasTrajectory = { path, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
          emitAtlasState('RETURN_TO_ATLAS', districtId, atlasSelectedFloorIndex, atlasSelectedRoomId, 0, null);
        }
      } else return;
      flightTotalDist = 0;
      needsRender = true;
      scheduleTick();
    };

    const onMasterplanTravel = (e: Event) => {
      const custom = e as CustomEvent<{
        districtId?: MasterplanDistrictId | null;
        enter?: boolean;
        intentAlreadySet?: boolean;
        forceWalk?: boolean;
        cameraMode?: 'first-person' | 'third-person';
      }>;
      const districtId = custom.detail?.districtId ?? 'central-nexus';
      const d = getMasterplanDistrictById(districtId);
      if (!d) return;
      if (custom.detail?.forceWalk) {
        // The first movement key can arrive before React commits updated context
        // refs. Set the requested walking camera synchronously with the spawn.
        // Also advance the settings synchronizer's mode cursor so its next React
        // commit does not invalidate the W key that initiated this transition.
        const spawnCameraMode = custom.detail.cameraMode === 'third-person'
          ? 'third-person'
          : 'first-person';
        settingsRef.current = { ...settingsRef.current, cameraMode: spawnCameraMode };
        prevCameraMode = spawnCameraMode;
        cameraOrch.mode = spawnCameraMode;
        updateRenderSettings({ cameraMode: spawnCameraMode });
      }
      if (viewModeRef.current === 'overview' && !isSanctuaryRef.current) {
        atlasRoamRequested = true;
      }
      activeAtlasTrajectory = null;
      activeChoreography = null;
      atlasSelectedDistrictId = null;
      atlasHoveredDistrictId = null;
      atlasSelectedFloorIndex = 0;
      atlasSelectedRoomId = null;
      atlasCameraState = 'CITY_ATLAS';
      emitAtlasState('CITY_ATLAS', null, 0, null, 1, null);
      // Strict anti-teleportation rule: travel ALWAYS arrives OUTSIDE on the public civic plaza
      // facing the monumental entrance doors. Entry into interiors happens physically on foot!
      const spawn = getPlazaSpawnWorld(d.id);
      resetWorldFormForArrival();
      playerState = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      syncCameraViewToPlayer();
      masterplanRoamActive = true;
      activeMasterplanDistrictId = d.id;
      activeInteriorDistrictId = null;
      activeChoreography = null;
      emitChoreographyState('explore', d.id, null);

      if (isSanctuaryRef.current && viewModeRef.current === 'district') {
        lastOrientationEmit = 0;
        needsRender = true;
        scheduleTick();
        return;
      }

      if (isWalkingCameraMode(settingsRef.current.cameraMode)) {
        const mobile = (container.clientWidth || window.innerWidth) < 960;
        const splitDesktop = !mobile && workspaceModeRef.current === 'destination' && panelOpenRef.current;
        if (settingsRef.current.cameraMode === 'third-person') {
          commitPlayerModePose({
            splitDesktop,
            hudFov: splitDesktop ? 58 : 62,
            snap: true,
            commitNow: true,
            forceThirdPersonSnap: true,
          });
        } else if (splitDesktop) {
          const activeSpec =
            MEGABUILDING_SPECS.find((b) => b.districtId === d.id) ?? MEGABUILDING_SPECS[0];
          const sp = activeSpec.plazaSpawnLocal;
          const ox = -Math.sin(sp.yaw);
          const oz = -Math.cos(sp.yaw);
          const fx = -ox;
          const fz = -oz;
          const rx = -fz;
          const rz = fx;
          const chSweep =
            d.id === 'the-academy'
              ? (() => {
                  const seg = window.location.pathname.split('/')[2];
                  const idx = Math.max(0, Number(getChamberById(seg).index) - 1);
                  return (idx - 4.5) * 7.5;
                })()
              : 0;
          const halfSpan = Math.abs(ox) > 0.5 ? activeSpec.widthM * 0.5 : activeSpec.depthM * 0.5;
          const camDist = halfSpan + 92;
          const sideOffset = -32 + chSweep;
          commitPoseIntent(
            {
              position: {
                x: activeSpec.worldCenterX + ox * camDist + rx * sideOffset,
                y: 36.0,
                z: activeSpec.worldCenterZ + oz * camDist + rz * sideOffset,
              },
              target: {
                x: activeSpec.worldCenterX + ox * (halfSpan * 0.2) + rx * 42,
                y: 12.0,
                z: activeSpec.worldCenterZ + oz * (halfSpan * 0.2) + rz * 42,
              },
              fov: 50,
              source: 'split-plaza',
            },
            { snap: true, commitNow: true },
          );
        } else {
          const fx = Math.sin(playerState.yaw);
          const fz = Math.cos(playerState.yaw);
          commitPoseIntent(
            {
              position: {
                x: playerState.x - fx * 6.5,
                y: playerState.y + PLAYER_EYE_HEIGHT_M + 1.1,
                z: playerState.z - fz * 6.5,
              },
              target: {
                x: playerState.x + fx * 22,
                y: playerState.y + PLAYER_EYE_HEIGHT_M + 2.8,
                z: playerState.z + fz * 22,
              },
              fov: 58,
              source: 'first-person-eye',
            },
            { snap: true, commitNow: true },
          );
        }
      } else {
        const center = getMasterplanCenterWorld(d);
        commitPoseIntent(
          {
            position: {
              x: center.x + d.cameraApproachOffset.x,
              y: Math.max(12.0, d.cameraApproachOffset.y),
              z: center.z + d.cameraApproachOffset.z,
            },
            target: {
              x: center.x + d.cameraLookOffset.x,
              y: Math.max(4.0, d.cameraLookOffset.y),
              z: center.z + d.cameraLookOffset.z,
            },
            fov: WORLD_DEFAULT_FOV,
            source: 'orbit-state',
          },
          { trackFlight: true },
        );
      }
      runMasterplanStreaming(performance.now(), true);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const focusCameraOnRoomDisplay = (roomId: string, presetId: RoomCameraPresetId = 'hud') => {
      const displayDef = getWorldDisplayForRoom(roomId);
      const districtId = displayDef?.districtId ?? activeInteriorDistrictId;
      if (!districtId) return;
      const pose = resolveWorldCameraPreset(districtId, roomId, presetId);
      if (!pose) return;

      const targetRoom = getEndpointRoomByRoomId(roomId);
      const targetFloorIndex = targetRoom?.floorIndex ?? 0;
      atlasSelectedDistrictId = districtId;
      atlasSelectedFloorIndex = targetFloorIndex;
      atlasSelectedRoomId = roomId;
      atlasCameraState = 'FIRST_PERSON_INTERIOR';
      emitAtlasState('FIRST_PERSON_INTERIOR', districtId, targetFloorIndex, roomId);
      const preservedMode = settingsRef.current.cameraMode === 'first-person' ? 'first-person' : 'third-person';
      settingsRef.current = { ...settingsRef.current, cameraMode: preservedMode };
      cameraOrch.mode = preservedMode;
      updateRenderSettings({ cameraMode: preservedMode });
      masterplanRoamActive = true;
      activeMasterplanDistrictId = districtId;
      activeInteriorDistrictId = districtId;
      emitChoreographyState('engage', districtId, null);

      const dist = Math.hypot(
        baseCameraPos.x - pose.position.x,
        baseCameraPos.y - pose.position.y,
        baseCameraPos.z - pose.position.z,
      );
      if (preservedMode === 'first-person' && dist > 0.35 && !capsRef.current.reducedMotion && activeInteriorDistrictId === districtId) {
        startPresetTransition(
          { position: pose.position, target: pose.target, fov: pose.fov },
          presetId,
          roomId,
          districtId,
          pose.floorY,
          false,
          0.95,
        );
      } else {
        const yaw = Math.atan2(pose.target.x - pose.position.x, pose.target.z - pose.position.z);
        const pitch = Math.atan2(
          pose.target.y - pose.position.y,
          Math.hypot(pose.target.x - pose.position.x, pose.target.z - pose.position.z),
        );
        resetWorldFormForArrival();
      playerState = createInitialPlayerState(pose.position.x, pose.floorY, pose.position.z, yaw);
        playerState.pitch = pitch;
        syncCameraViewToPlayer();
        activeAtlasTrajectory = null;
        activeCinematicEntry = null;
        activePresetTransition = null;
        activeChoreography = null;
        if (preservedMode === 'third-person') {
          commitPlayerModePose({
            hudFov: pose.fov,
            snap: true,
            commitNow: true,
            forceThirdPersonSnap: true,
          });
        } else {
          commitPoseIntent(
            {
              position: pose.position,
              target: pose.target,
              fov: pose.fov,
              source: 'first-person-eye',
            },
            { snap: true, commitNow: true, forceProjectionUpdate: true },
          );
        }
        activeCameraPreset = presetId;
        emitCameraState(false);
      }
      runMasterplanStreaming(performance.now(), true);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const onCameraPreset = (e: Event) => {
      if (isWorldInputSuspended()) return;
      const detail = (e as CustomEvent<CameraPresetCommandDetail>).detail;
      if (!detail) return;
      if (detail.preset === 'exit-building') {
        clearHighlight();
        cameraHistoryStack.length = 0;
        const dId = activeInteriorDistrictId ?? atlasSelectedDistrictId;
        if (dId) {
          activeCameraPreset = 'free';
          window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
            detail: { type: 'return-building', districtId: dId },
          }));
        }
        return;
      }
      if (detail.preset === 'return') {
        if (cameraHistoryStack.length > 0) {
          const prev = cameraHistoryStack.pop()!;
          activeCameraPreset = prev.preset;
          startPresetTransition(
            { position: prev.position, target: prev.target, fov: prev.fov },
            'return',
            prev.roomId,
            prev.districtId,
            prev.floorY,
            false,
          );
        } else if (activeInteriorDistrictId && atlasSelectedRoomId) {
          const hudPose = resolveWorldCameraPreset(activeInteriorDistrictId, atlasSelectedRoomId, 'hud');
          if (hudPose) {
            startPresetTransition(
              { position: hudPose.position, target: hudPose.target, fov: hudPose.fov },
              'hud',
              atlasSelectedRoomId,
              activeInteriorDistrictId,
              hudPose.floorY,
              false,
            );
          }
        }
        return;
      }
      const targetRoomId = detail.roomId ?? atlasSelectedRoomId;
      const dId = activeInteriorDistrictId ?? atlasSelectedDistrictId;
      if (!targetRoomId || !dId) return;
      const pose = resolveWorldCameraPreset(dId, targetRoomId, detail.preset);
      if (!pose) return;
      startPresetTransition(
        { position: pose.position, target: pose.target, fov: pose.fov },
        detail.preset,
        targetRoomId,
        dId,
        pose.floorY,
        true,
      );
    };

    const onRoomTravel = (e: Event) => {
      const custom = e as CustomEvent<{
        roomId?: string;
        instant?: boolean;
        sameBuilding?: boolean;
        preserveWorkspace?: boolean;
      }>;
      const roomId = custom.detail?.roomId;
      if (!roomId) return;
      const room = getEndpointRoomByRoomId(roomId);
      if (!room) return;
      // Avoid competing camera travel while a portal transition owns this room's camera.
      const activePortal = portalTransitionController.getSnapshot();
      if (portalTransitionController.isActive() && activePortal.roomId === roomId) {
        return;
      }
      const spec = MEGABUILDING_SPECS.find((b) => b.districtId === room.districtId);
      if (!spec) return;
      clearHighlight();
      cameraHistoryStack.length = 0;
      if (activeInteriorDistrictId === spec.districtId && custom.detail?.instant) {
        // Explicit instant fast-travel may jump straight to the HUD display; normal room-to-room travel uses the atrium-aware path to 'entry'.
        focusCameraOnRoomDisplay(roomId, 'hud');
        return;
      }

      // Smooth cinematic room entry (exterior/atrium -> room entry framing; display activation stays separate)
      const cinematic = buildCinematicRoomEntryToHudPath(
        spec.districtId,
        roomId,
        { x: baseCameraPos.x, y: baseCameraPos.y, z: baseCameraPos.z },
        { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z },
        camera.fov,
        {
          reducedMotion: capsRef.current.reducedMotion || Boolean(custom.detail?.instant),
          targetPresetId: custom.detail?.instant ? 'hud' : 'entry',
        },
      );

      atlasSelectedDistrictId = spec.districtId;
      atlasSelectedFloorIndex = room.floorIndex;
      atlasSelectedRoomId = room.roomId;
      activeMasterplanDistrictId = spec.districtId;
      activeInteriorDistrictId = spec.districtId;
      masterplanRoamActive = true;
      activeAtlasTrajectory = null;
      activePresetTransition = null;
      activeChoreography = null;

      if (cinematic && cinematic.durationSec > 0) {
        atlasCameraState = 'ROOM_ENTRY';
        activeCinematicEntry = { path: cinematic, elapsedSec: 0, doorOpened: false, lastSnapshotAt: 0 };
        emitAtlasState('ROOM_ENTRY', spec.districtId, room.floorIndex, room.roomId, 0, null);
        emitChoreographyState('enter', spec.districtId, null);
        emitCameraState(true);
        runMasterplanStreaming(performance.now(), true);
        needsRender = true;
        scheduleTick();
        return;
      }

      const preservedRoomMode = settingsRef.current.cameraMode === 'first-person' ? 'first-person' : 'third-person';
      if (cinematic) {
        const arr = cinematic.arrivalPose;
        const yaw = Math.atan2(arr.target.x - arr.position.x, arr.target.z - arr.position.z);
        const horizDist = Math.max(0.01, Math.hypot(arr.target.x - arr.position.x, arr.target.z - arr.position.z));
        resetWorldFormForArrival();
      playerState = createInitialPlayerState(arr.position.x, arr.floorY, arr.position.z, yaw);
        playerState.pitch = Math.atan2(arr.target.y - arr.position.y, horizDist);
        syncCameraViewToPlayer();
        if (preservedRoomMode === 'third-person') {
          commitPlayerModePose({ hudFov: arr.fov, snap: true, commitNow: true, forceThirdPersonSnap: true });
        } else {
          commitPoseIntent(
            {
              position: arr.position,
              target: arr.target,
              fov: arr.fov,
              source: 'cinematic-entry',
            },
            { snap: true, commitNow: true },
          );
        }
        activeCameraPreset = cinematic.targetPresetId;
      } else {
        const floorStep = spec.floors[1]?.elevationY ?? 5.4;
        const floorY = spec.floors[room.floorIndex]?.elevationY ?? 0;
        const pose = getBuildingRoomCameraPose(
          room, spec.widthM, spec.depthM, spec.atriumWidthM, spec.atriumDepthM, spec.wallThicknessM, floorStep,
        );
        const worldX = spec.worldCenterX + pose.localCamOffset.x;
        const camY = floorY + PLAYER_EYE_HEIGHT_M;
        const worldZ = spec.worldCenterZ + pose.localCamOffset.z;
        const lookX = spec.worldCenterX + pose.localLookOffset.x;
        const lookY = floorY + 1.35;
        const lookZ = spec.worldCenterZ + pose.localLookOffset.z;
        const yaw = Math.atan2(lookX - worldX, lookZ - worldZ);
        resetWorldFormForArrival();
      playerState = createInitialPlayerState(worldX, floorY, worldZ, yaw);
        syncCameraViewToPlayer();
        if (preservedRoomMode === 'third-person') {
          commitPlayerModePose({ hudFov: pose.fov ?? 58, snap: true, commitNow: true, forceThirdPersonSnap: true });
        } else {
          commitPoseIntent(
            {
              position: { x: worldX, y: camY, z: worldZ },
              target: { x: lookX, y: lookY, z: lookZ },
              fov: pose.fov ?? 58,
              source: 'first-person-eye',
            },
            { snap: true, commitNow: true },
          );
        }
        activeCameraPreset = 'free';
      }

      atlasCameraState = 'FIRST_PERSON_INTERIOR';
      emitAtlasState('FIRST_PERSON_INTERIOR', spec.districtId, room.floorIndex, room.roomId);
      settingsRef.current = { ...settingsRef.current, cameraMode: preservedRoomMode };
      cameraOrch.mode = preservedRoomMode;
      updateRenderSettings({ cameraMode: preservedRoomMode });
      emitChoreographyState('engage', spec.districtId, null);
      emitCameraState(false);
      runMasterplanStreaming(performance.now(), true);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const onChoreographyExit = () => {
      const targetId = activeInteriorDistrictId ?? activeMasterplanDistrictId;
      if (!targetId) return;
      // Open the physical portal for the entire camera exit. Proximity alone is not
      // sufficient because the player capsule remains at its interior position during
      // this camera-owned transition.
      const exitDoor = physicsWorld.doors.find((door) => door.id === `${targetId}:door:main`);
      if (exitDoor) exitDoor.manualOpen = true;
      const path = buildDistrictChoreographyPath(targetId, 'exit', {
        x: baseCameraPos.x,
        y: baseCameraPos.y,
        z: baseCameraPos.z,
      });
      activeChoreography = { path, elapsedSec: 0 };
      emitChoreographyState('exit', targetId, null);
      needsRender = true;
      scheduleTick();
    };

    const onInteriorAnchor = (e: Event) => {
      const custom = e as CustomEvent<{ districtId?: MasterplanDistrictId; anchorId?: string }>;
      const targetId = custom.detail?.districtId ?? activeInteriorDistrictId;
      const anchorId = custom.detail?.anchorId;
      if (!targetId || !anchorId) return;
      const d = getMasterplanDistrictById(targetId);
      const spec = DISTRICT_ARCHITECTURE_SPECS[targetId];
      const anchor = spec.anchors.find((a) => a.id === anchorId);
      if (!anchor) return;
      const center = getMasterplanCenterWorld(d);
      const safeCam = clampInsideInterior(targetId, {
        x: center.x + anchor.localCamPos.x,
        y: anchor.localCamPos.y,
        z: center.z + anchor.localCamPos.z,
      });
      if (activeCinematicEntry) {
        const door = physicsWorld.doors.find((item) => item.id === activeCinematicEntry!.path.districtId + ':door:main');
        if (door) door.manualOpen = false;
        activeCinematicEntry = null;
      }
      if (activeAtlasTrajectory) {
        const door = physicsWorld.doors.find((item) => item.id === activeAtlasTrajectory!.path.districtId + ':door:main');
        if (door) door.manualOpen = false;
        activeAtlasTrajectory = null;
      }
      activePresetTransition = null;
      activeChoreography = null;
      pushCameraHistory();
      activeCameraPreset = 'free';
      activeInteriorDistrictId = targetId;
      activeMasterplanDistrictId = targetId;
      commitPoseIntent(
        {
          position: safeCam,
          target: {
            x: center.x + anchor.localLookAt.x,
            y: anchor.localLookAt.y,
            z: center.z + anchor.localLookAt.z,
          },
          fov: targetFov,
          source: 'teleport',
        },
        { trackFlight: true },
      );
      emitChoreographyState('engage', targetId, anchor.id);
      emitCameraState(false);
      runMasterplanStreaming(performance.now(), true);
      needsRender = true;
      scheduleTick();
    };

    const applyResizeNow = (nw: number, nh: number) => {
      if (nw <= 0 || nh <= 0) return;
      camera.aspect = nw / nh;
      const transitionOwner = resolveActiveCameraTransitionOwner({
        hasTransitJourney: Boolean(activeTransitJourney),
        hasCinematicEntry: Boolean(activeCinematicEntry),
        hasAtlasTrajectory: Boolean(activeAtlasTrajectory),
        hasPresetTransition: Boolean(activePresetTransition),
        hasChoreography: Boolean(activeChoreography),
      });
      const policy = resolveResizeCameraPolicy({
        mode: settingsRef.current.cameraMode,
        transitionOwner,
        inSanctuary: isSanctuaryRef.current && viewModeRef.current === 'district',
        inAtlasOverview: viewModeRef.current === 'overview',
      });
      // Viewport resize NEVER resets user orbit, collapses third-person into first-person,
      // or interrupts active camera transitions. Only aspect/FOV projection updates run.
      if (policy === 'fov-only') {
        cameraOrch.rendered.fov = resolveEffectiveFov(cameraOrch.interpolated.fov, camera.aspect);
        commitCameraToThree({ forceProjectionUpdate: true });
      } else {
        // Preserve the current rendered pose while updating projection through
        // the same authoritative camera commit path used everywhere else.
        commitCameraToThree({ forceProjectionUpdate: true });
      }
      renderer.setSize(nw, nh, false);
      const pSnapResize = portalTransitionController.getSnapshot();
      if (portalTransitionController.isActive() && pSnapResize.displayId) {
        portalTransitionController.updateOriginRect(
          pSnapResize.transitionId,
          projectDisplayToScreen(pSnapResize.displayId, _portalRect),
        );
      }
      pushBlinkEvent('resize', `${nw}x${nh}`);
      needsRender = true;
      syncWorldLoopSuspension();
      scheduleTick();
    };

    const resizeController = createCoalescedResizeController({
      initialWidth: width,
      initialHeight: height,
      onApply: applyResizeNow,
    });

    const onResize = () => {
      const nw = container.clientWidth || window.innerWidth;
      const nh = container.clientHeight || window.innerHeight;
      resizeController.request(nw, nh);
    };

    const onVirtualMove = (e: Event) => {
      const custom = e as CustomEvent<{ x?: number; z?: number }>;
      const changed = setVirtualMoveAxes(
        inputState,
        custom.detail?.x,
        custom.detail?.z,
        { suspended: isWorldInputSuspended() },
      );
      if (changed && (inputState.virtualMoveX !== 0 || inputState.virtualMoveZ !== 0)) {
        needsRender = true;
        scheduleTick();
      }
    };

    const onElevatorCommand = (e: Event) => {
      const custom = e as CustomEvent<{ elevatorId?: string; targetFloor?: number }>;
      const elId = custom.detail?.elevatorId;
      const targetFloor = custom.detail?.targetFloor;
      if (!elId || typeof targetFloor !== 'number') return;
      const el = physicsWorld.elevators.find((ev) => ev.id === elId);
      if (el) {
        activateWorldAudioFromGesture();
        worldAudio.playCue('elevator-call');
        callElevatorToFloor(el, targetFloor);
        needsRender = true;
        scheduleTick();
      }
    };

    const onInteractEvent = () => {
      if (currentNearbyInteractable) activateWorldAudioFromGesture();
      performInteract();
    };

    const onJumpAbility = () => {
      const blockReason = getCharacterAbilityBlockReason({ allowInterruptChoreography: true });
      if (blockReason) {
        emitAbilityNotice('player:jump', 'error', blockReason);
        return;
      }
      activateWorldAudioFromGesture();
      interruptChoreography();
      inputState.jumpPressed = true;
      needsRender = true;
      scheduleTick();
    };

    const onDashAbility = () => {
      const blockReason = getCharacterAbilityBlockReason({ allowInterruptChoreography: true });
      if (blockReason) {
        dashDiagnostics.rejectionCount += 1;
        dashDiagnostics.lastRejectionReason = blockReason;
        emitAbilityNotice('player:dash', 'error', blockReason);
        return;
      }
      activateWorldAudioFromGesture();
      interruptChoreography();
      inputState.dashPressed = true;
      needsRender = true;
      scheduleTick();
    };

    const onVehicleBoost = (e: Event) => {
      const active = (e as CustomEvent<boolean>).detail === true;
      const wasBoosting = inputState.vehicleBoostActive;
      inputState.vehicleBoostActive = active && worldFormState.form === 'vehicle' && !worldFormState.transition;
      if (inputState.vehicleBoostActive && !wasBoosting) {
        activateWorldAudioFromGesture();
        worldAudio.playCue('vehicle-boost');
      }
      if (inputState.vehicleBoostActive) {
        needsRender = true;
        scheduleTick();
      }
    };

    const onTransformForm = () => {
      if (worldFormState.transition) return;
      let unavailableReason: string | null = null;
      if (!isWalkingCameraMode(settingsRef.current.cameraMode) ||
          (viewModeRef.current === 'overview' && atlasCameraState !== 'FIRST_PERSON_INTERIOR') ||
          activeInteriorDistrictId !== null || isSanctuaryRef.current) {
        unavailableReason = 'Transform on an open street or plaza, not inside a building.';
      } else if (!playerState.grounded || Math.abs(playerState.vy) > 0.05) {
        unavailableReason = 'Land before transforming.';
      } else if (playerState.ridingElevatorId || activeTransitJourney) {
        unavailableReason = 'Finish the current transit or elevator journey first.';
      } else if (
        isWorldInputSuspended() ||
        portalTransitionController.isBlockingWorldInput() ||
        activeCinematicEntry ||
        activePresetTransition ||
        activeAtlasTrajectory ||
        activeChoreography
      ) {
        unavailableReason = 'Wait until the current World transition finishes.';
      }
      if (unavailableReason) {
        window.dispatchEvent(
          new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
            detail: { id: 'player:form', state: 'error', label: unavailableReason },
          }),
        );
        return;
      }

      const next = requestWorldFormToggle(worldFormState, capsRef.current.reducedMotion);
      if (next === worldFormState) return;
      activateWorldAudioFromGesture();
      worldAudio.playCue('transform');
      worldFormState = next;
      transformationProgress = 0;
      // Freeze the same player in place during the short transformation sequence.
      // Preserve world coordinates, yaw, pitch, district, and social location identity.
      inputState.keys.clear();
      inputState.virtualMoveX = 0;
      inputState.virtualMoveZ = 0;
      inputState.jumpPressed = false;
      inputState.dashPressed = false;
      inputState.vehicleBoostActive = false;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_FORM_STATE_EVENT, {
          detail: { form: getWorldTransformationTargetForm(next), transitioning: true },
        }),
      );
      playerState = {
        ...playerState,
        vx: 0,
        vy: 0,
        vz: 0,
        speedMps: 0,
        isRunning: false,
        dashRemainingSec: 0,
        dashCooldownRemainingSec: 0,
        dashDirX: 0,
        dashDirZ: 0,
      };
      window.dispatchEvent(
        new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
          detail: { id: 'player:form', state: 'loading', label: next.transition?.direction === 'to-vehicle' ? 'Transforming into hover vehicle…' : 'Restoring character…' },
        }),
      );
      needsRender = true;
      scheduleTick();
    };

    const onEnterCafeteria = () => {
      const spec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
      if (!spec) return;
      clearHighlight();
      cameraHistoryStack.length = 0;
      activeAtlasTrajectory = null;
      activePresetTransition = null;
      activeChoreography = null;
      activeCinematicEntry = null;
      orbitUserActive = false;

      const spawn = getDraftworkCafeteriaSpawnWorld(spec.worldCenterX, spec.worldCenterZ);
      const spawnFwd = computeHorizontalForward(spawn.yaw);
      resetWorldFormForArrival();
      playerState = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      syncCameraViewToPlayer();
      masterplanRoamActive = true;
      activeMasterplanDistrictId = 'commons';
      activeInteriorDistrictId = 'commons';
      atlasSelectedDistrictId = 'commons';
      atlasSelectedFloorIndex = 0;
      atlasSelectedRoomId = DRAFTWORK_CAFETERIA_ID;
      atlasCameraState = 'FIRST_PERSON_INTERIOR';

      const lookX = spawn.x + spawnFwd.x * 10;
      const lookZ = spawn.z + spawnFwd.z * 10 + 1.4;
      if (settingsRef.current.cameraMode === 'third-person') {
        commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
      } else {
        commitPoseIntent(
          {
            position: { x: spawn.x, y: spawn.y + PLAYER_EYE_HEIGHT_M, z: spawn.z },
            target: { x: lookX, y: spawn.y + 1.25, z: lookZ },
            fov: targetFov,
            source: 'teleport',
          },
          { snap: true, commitNow: true },
        );
      }
      runMasterplanStreaming(performance.now(), true);
      emitAtlasState('FIRST_PERSON_INTERIOR', 'commons', 0, DRAFTWORK_CAFETERIA_ID, 0, null);
      emitChoreographyState('enter', 'commons', null);
      emitCameraState(false);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const onEnterPark = () => {
      const spec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
      if (!spec) return;
      clearHighlight();
      cameraHistoryStack.length = 0;
      activeAtlasTrajectory = null;
      activePresetTransition = null;
      activeChoreography = null;
      activeCinematicEntry = null;
      orbitUserActive = false;

      const spawn = getDraftworkParkSpawnWorld(spec.worldCenterX, spec.worldCenterZ);
      resetWorldFormForArrival();
      playerState = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      syncCameraViewToPlayer();
      masterplanRoamActive = true;
      activeMasterplanDistrictId = 'commons';
      activeInteriorDistrictId = null;
      atlasSelectedDistrictId = 'commons';
      atlasSelectedFloorIndex = 0;
      atlasSelectedRoomId = null;
      atlasCameraState = 'FIRST_PERSON_INTERIOR';

      const lookX = spawn.x + Math.sin(spawn.yaw) * 28;
      const lookZ = spawn.z + Math.cos(spawn.yaw) * 28;
      if (settingsRef.current.cameraMode === 'third-person') {
        commitPlayerModePose({ hudFov: 68, snap: true, commitNow: true, forceThirdPersonSnap: true });
      } else {
        commitPoseIntent(
          {
            position: { x: spawn.x, y: spawn.y + PLAYER_EYE_HEIGHT_M, z: spawn.z },
            target: { x: lookX, y: spawn.y + 2.2, z: lookZ },
            fov: 68,
            source: 'teleport',
          },
          { snap: true, commitNow: true },
        );
      }
      runMasterplanStreaming(performance.now(), true);
      emitAtlasState('FIRST_PERSON_INTERIOR', 'commons', 0, null, 1, null);
      emitChoreographyState('explore', 'commons', null);
      emitCameraState(false);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const onEnterTheatre = () => {
      const spec = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons');
      if (!spec) return;
      clearHighlight();
      cameraHistoryStack.length = 0;
      activeAtlasTrajectory = null;
      activePresetTransition = null;
      activeChoreography = null;
      activeCinematicEntry = null;
      orbitUserActive = false;

      const spawn = getCommunityTheatreSpawnWorld(spec.worldCenterX, spec.worldCenterZ);
      resetWorldFormForArrival();
      playerState = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      syncCameraViewToPlayer();
      masterplanRoamActive = true;
      activeMasterplanDistrictId = 'commons';
      activeInteriorDistrictId = 'commons';
      atlasSelectedDistrictId = 'commons';
      atlasSelectedFloorIndex = 0;
      atlasSelectedRoomId = COMMUNITY_THEATRE_ROOM_ID;
      atlasCameraState = 'FIRST_PERSON_INTERIOR';

      const lookX = spec.worldCenterX + COMMUNITY_THEATRE_STAGE.x;
      const lookZ = spec.worldCenterZ + COMMUNITY_THEATRE_STAGE.z;
      if (settingsRef.current.cameraMode === 'third-person') {
        commitPlayerModePose({ hudFov: 66, snap: true, commitNow: true, forceThirdPersonSnap: true });
      } else {
        commitPoseIntent(
          {
            position: { x: spawn.x, y: spawn.y + PLAYER_EYE_HEIGHT_M, z: spawn.z },
            target: { x: lookX, y: spawn.y + 2.4, z: lookZ },
            fov: 66,
            source: 'teleport',
          },
          { snap: true, commitNow: true },
        );
      }
      runMasterplanStreaming(performance.now(), true);
      emitAtlasState('FIRST_PERSON_INTERIOR', 'commons', 0, COMMUNITY_THEATRE_ROOM_ID, 0, null);
      emitChoreographyState('enter', 'commons', null);
      emitCameraState(false);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    const onApproachParticipant = (e: Event) => {
      const detail = (e as CustomEvent<ApproachParticipantEventDetail>).detail;
      if (!detail || !Number.isFinite(detail.x) || !Number.isFinite(detail.z)) return;
      const targetY = Number.isFinite(detail.y) ? detail.y : 0;
      const dx = playerState.x - detail.x;
      const dz = playerState.z - detail.z;
      const dist = Math.hypot(dx, dz);
      const nx = dist > 0.01 ? dx / dist : 1;
      const nz = dist > 0.01 ? dz / dist : 0;
      const standDist = 2.2;
      const px = detail.x + nx * standDist;
      const pz = detail.z + nz * standDist;
      const yaw = Math.atan2(detail.x - px, detail.z - pz);

      activeAtlasTrajectory = null;
      activePresetTransition = null;
      activeChoreography = null;
      activeCinematicEntry = null;
      orbitUserActive = false;

      resetWorldFormForArrival();
      playerState = createInitialPlayerState(px, targetY, pz, yaw);
      syncCameraViewToPlayer();
      masterplanRoamActive = true;
      activeMasterplanDistrictId = detail.districtId;
      activeInteriorDistrictId = detail.roomId?.includes(':r:') ? detail.districtId : activeInteriorDistrictId;
      if (settingsRef.current.cameraMode === 'third-person') {
        commitPlayerModePose({ snap: true, commitNow: true, forceThirdPersonSnap: true });
      } else {
        commitPoseIntent(
          {
            position: { x: px, y: targetY + PLAYER_EYE_HEIGHT_M, z: pz },
            target: { x: detail.x, y: targetY + 1.35, z: detail.z },
            fov: targetFov,
            source: 'teleport',
          },
          { snap: true, commitNow: true },
        );
      }
      runMasterplanStreaming(performance.now(), true);
      lastOrientationEmit = 0;
      needsRender = true;
      scheduleTick();
    };

    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('lostpointercapture', onLostPointerCapture);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('resize', onResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            const rect = entry?.contentRect;
            if (!rect) return;
            resizeController.request(rect.width, rect.height);
          })
        : null;
    resizeObserver?.observe(container);
    window.addEventListener(NOCTURNE_SCROLL_EVENT, onWorkspaceScroll);
    window.addEventListener('academy:chamber-change', onAcademyChamberChange);
    window.addEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    window.addEventListener(NOCTURNE_ATLAS_COMMAND_EVENT, onAtlasCommand);
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_CAMERA_PRESET_EVENT, onCameraPreset);

    // Subscribe to unified World Display Controller + Portal Transition Controller lifecycle channels
    const unsubDisplayVisual = worldDisplayController.onVisualStateChange((displayId, state) => {
      masterplan.setDisplayVisualState(displayId, state);
      needsRender = true;
      scheduleTick();
    });
    const unsubDisplayCamera = worldDisplayController.onCameraRequest((req) => {
      // Skip duplicate camera call when a portal transition already owns this display activation
      if (portalTransitionController.isActive() || portalTransitionController.isOpen()) return;
      const pose = resolveWorldCameraPreset(req.districtId, req.roomId, req.cameraPreset);
      if (pose) {
        startPresetTransition(
          { position: pose.position, target: pose.target, fov: pose.fov },
          req.cameraPreset,
          req.roomId,
          req.districtId,
          pose.floorY,
          true,
        );
      }
    });
    const unsubDisplayOpen = worldDisplayController.onWorkspaceOpen((req) => {
      if (activeCinematicEntry) {
        worldDisplayController.cancelActivation(req.display.id);
        window.dispatchEvent(
          new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
            detail: {
              id: req.display.id,
              state: 'error',
              label: 'Wait until room entry finishes to open this display.',
            },
          }),
        );
        return;
      }
      const originPose = captureCurrentCameraPose();
      const targetPreset = resolveWorldCameraPreset(
        req.display.districtId,
        req.display.roomId,
        req.display.interaction.cameraPreset,
      );
      const targetPose: PortalCameraPose | null = targetPreset
        ? {
            position: targetPreset.position,
            target: targetPreset.target,
            fov: targetPreset.fov,
            floorY: targetPreset.floorY,
            roomId: req.display.roomId,
            districtId: req.display.districtId,
            presetId: req.display.interaction.cameraPreset,
          }
        : null;
      const originRect = projectDisplayToScreen(req.display.id, _portalRect, false);
      if (!masterplan.displayHandles.has(req.display.id) || !originRect.valid || originRect.offscreen) {
        worldDisplayController.cancelActivation(req.display.id);
        window.dispatchEvent(
          new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
            detail: {
              id: req.display.id,
              state: 'error',
              label: 'Move closer to view this display before opening it.',
            },
          }),
        );
        return;
      }
      invalidateInput('portal-open');
      const startedTxId = portalTransitionController.beginOpen({
        displayId: req.display.id,
        originRoute: `${window.location.pathname}${window.location.search}`,
        originPose,
        targetPose,
        originRect,
        reducedMotion: capsRef.current.reducedMotion,
        requirePhysicalOrigin: true,
      });
      if (startedTxId === null) {
        worldDisplayController.cancelActivation(req.display.id);
      }
      needsRender = true;
      scheduleTick();
    });
    const unsubPortalCamera = portalTransitionController.onCameraAction((act) => {
      if (act.action === 'cancel') {
        interruptChoreography();
        invalidateInput('portal-cancel');
        clearHighlight();
        if (act.targetPose) {
          startPresetTransition(
            {
              position: act.targetPose.position,
              target: act.targetPose.target,
              fov: act.targetPose.fov,
            },
            act.targetPose.presetId === 'free' ? 'return' : act.targetPose.presetId,
            act.targetPose.roomId,
            act.targetPose.districtId,
            act.targetPose.floorY,
            false,
            0.42,
          );
          if (act.targetPose.presetId === 'free') {
            activeCameraPreset = 'free';
          }
        }
        needsRender = true;
        scheduleTick();
        return;
      }
      if (act.targetPose) {
        const isReturn = act.action === 'return';
        startPresetTransition(
          {
            position: act.targetPose.position,
            target: act.targetPose.target,
            fov: act.targetPose.fov,
          },
          isReturn
            ? (act.targetPose.presetId === 'free' ? 'return' : act.targetPose.presetId)
            : act.targetPose.presetId === 'free'
              ? 'hud'
              : act.targetPose.presetId,
          act.targetPose.roomId,
          act.targetPose.districtId,
          act.targetPose.floorY,
          false,
          isReturn ? 0.56 : 0.52,
        );
        if (isReturn && act.targetPose.presetId === 'free') {
          activeCameraPreset = 'free';
        }
      }
    });
    window.addEventListener(NOCTURNE_CHOREOGRAPHY_EXIT_EVENT, onChoreographyExit);
    window.addEventListener(NOCTURNE_INTERIOR_ANCHOR_EVENT, onInteriorAnchor);
    window.addEventListener(NOCTURNE_POINTER_LOCK_EVENT, onTogglePointerLock);
    window.addEventListener(NOCTURNE_VIRTUAL_MOVE_EVENT, onVirtualMove);
    const onBoardTransit = (e: Event) => {
      const req = (e as CustomEvent<TransitBoardRequest>).detail;
      if (req) {
        activateWorldAudioFromGesture();
        startTransitJourney(req);
      }
    };
    const onSkipTransit = () => {
      completeTransitJourney();
    };

    window.addEventListener(NOCTURNE_INTERACT_EVENT, onInteractEvent);
    window.addEventListener(NOCTURNE_JUMP_EVENT, onJumpAbility);
    window.addEventListener(NOCTURNE_DASH_EVENT, onDashAbility);
    window.addEventListener(NOCTURNE_TRANSFORM_EVENT, onTransformForm);
    window.addEventListener(NOCTURNE_VEHICLE_BOOST_EVENT, onVehicleBoost);
    window.addEventListener(NOCTURNE_ENTER_CAFETERIA_EVENT, onEnterCafeteria);
    window.addEventListener(NOCTURNE_ENTER_PARK_EVENT, onEnterPark);
    window.addEventListener(NOCTURNE_ENTER_THEATRE_EVENT, onEnterTheatre);
    window.addEventListener(NOCTURNE_APPROACH_PARTICIPANT_EVENT, onApproachParticipant);
    window.addEventListener(NOCTURNE_ELEVATOR_COMMAND_EVENT, onElevatorCommand);
    window.addEventListener(NOCTURNE_BOARD_TRANSIT_EVENT, onBoardTransit);
    window.addEventListener(NOCTURNE_TRANSIT_SKIP_EVENT, onSkipTransit);
    const unsubPortalSuspend = portalTransitionController.subscribe(() => {
      syncWorldLoopSuspension();
    });
    const onVisibilityChange = () => {
      if (document.hidden) {
        // Stop the entire frame/timer chain while the browser has suspended the tab.
        // Keep needsRender set so the first visible frame catches up immediately.
        syncWorldLoopSuspension();
        invalidateInput('visibility-hidden');
        return;
      }
      syncWorldLoopSuspension();
      if (!disposed && !glLost && !isWorldSuppressed()) {
        lastTime = performance.now();
        requestRenderRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('pointerlockerror', onPointerLockError);

    return () => {
      disposed = true;
      clearHighlight();
      gpuPacer.clearScheduled();
      gpuPacer.flushAllFences();
      physicsAccumulator.reset();
      syncLoopSuspensionRef.current = () => {};
      invalidateInput('unmount');
      invalidateInputRef.current = () => {};
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('lostpointercapture', onLostPointerCapture);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEndOrCancel);
      canvas.removeEventListener('touchcancel', onTouchEndOrCancel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      resizeController.dispose();
      window.removeEventListener(NOCTURNE_SCROLL_EVENT, onWorkspaceScroll);
      window.removeEventListener('academy:chamber-change', onAcademyChamberChange);
      window.removeEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
      window.removeEventListener(NOCTURNE_ATLAS_COMMAND_EVENT, onAtlasCommand);
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_CAMERA_PRESET_EVENT, onCameraPreset);
      window.removeEventListener(NOCTURNE_CHOREOGRAPHY_EXIT_EVENT, onChoreographyExit);
      window.removeEventListener(NOCTURNE_INTERIOR_ANCHOR_EVENT, onInteriorAnchor);
      window.removeEventListener(NOCTURNE_POINTER_LOCK_EVENT, onTogglePointerLock);
      window.removeEventListener(NOCTURNE_VIRTUAL_MOVE_EVENT, onVirtualMove);
      window.removeEventListener(NOCTURNE_INTERACT_EVENT, onInteractEvent);
      window.removeEventListener(NOCTURNE_JUMP_EVENT, onJumpAbility);
      window.removeEventListener(NOCTURNE_DASH_EVENT, onDashAbility);
      window.removeEventListener(NOCTURNE_TRANSFORM_EVENT, onTransformForm);
      window.removeEventListener(NOCTURNE_VEHICLE_BOOST_EVENT, onVehicleBoost);
      window.removeEventListener(NOCTURNE_AUDIO_PREFS_EVENT, onAudioPrefs);
      window.removeEventListener('pointerdown', activateWorldAudioFromGesture);
      window.removeEventListener('keydown', activateWorldAudioFromGesture);
      window.removeEventListener(NOCTURNE_ENTER_CAFETERIA_EVENT, onEnterCafeteria);
      window.removeEventListener(NOCTURNE_ENTER_PARK_EVENT, onEnterPark);
      window.removeEventListener(NOCTURNE_ENTER_THEATRE_EVENT, onEnterTheatre);
      window.removeEventListener(NOCTURNE_APPROACH_PARTICIPANT_EVENT, onApproachParticipant);
      window.removeEventListener(NOCTURNE_ELEVATOR_COMMAND_EVENT, onElevatorCommand);
      window.removeEventListener(NOCTURNE_BOARD_TRANSIT_EVENT, onBoardTransit);
      window.removeEventListener(NOCTURNE_TRANSIT_SKIP_EVENT, onSkipTransit);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('pointerlockerror', onPointerLockError);
      unregisterCanvasPortalEscape();
      unregisterCanvasCameraEscape();
      unregisterCanvasInteriorEscape();
      unregisterCanvasBuildingEscape();
      unsubDisplayVisual();
      unsubDisplayCamera();
      unsubDisplayOpen();
      unsubPortalCamera();
      unsubPortalSuspend();
      portalTransitionController.cancel('unmount');
      worldDisplayController.clearTransientState();
      window.dispatchEvent(new CustomEvent(NOCTURNE_WORLD_LEAVE_EVENT));
      applyAvatarColorRef.current = () => {};
      applyAvatarAppearanceRef.current = () => {};
      applyVehicleAppearanceRef.current = () => {};
      window.removeEventListener('nocturne:server-clock', onServerClock);
      window.removeEventListener(NOCTURNE_PRESENCE_CORRECTION_EVENT, onPresenceCorrection);
      worldAudio.updateVehicleState({ active: false, speedMps: 0 });
      worldAudio.dispose();
      hoverVehicle.dispose();
      scene.remove(localAssetAnchorGroup);
      for (let i = 0; i < neonSpillLights.length; i++) {
        scene.remove(neonSpillLights[i]);
        neonSpillLights[i].dispose();
      }
      releaseHeldBakedAssets(heldBakedAssetIds);
      heldBakedAssetIds = [];
      textureSetBinding.dispose();
      assetPipeline.dispose();
      envCache.dispose();
      disposeAll([
        taskCourt,
        masterplan,
        masterplanMats,
        skyDomeGeo,
        remoteAvatars,
        localCharacter, ...palette.disposables,
      ]);
      renderer.renderLists.dispose();
      renderer.dispose();
      delete (window as unknown as Record<string, unknown>).__draftworkRendererMetrics;
      delete (window as unknown as Record<string, unknown>).__draftworkWorldDebug;
      delete (window as unknown as Record<string, unknown>).__draftworkAssetPipeline;
      hoverCbRef.current(null);
      window.dispatchEvent(new CustomEvent<ProximityPromptTarget | null>(NOCTURNE_PROXIMITY_EVENT, { detail: null }));
    };
  }, [shouldUseWebGL, worldRetrySeq, setWorldFallback, setWorldReady, setWorldError]);

  const worldSuspended = shouldSuspendWorldInput({
    workspaceOpen: panelOpen && !hudHidden,
    portalActive: portalTransitionController.isBlockingWorldInput(),
    isFull3DScene: activeDistrict === 'home' || isProjectSanctuary,
  });

  useEffect(() => {
    if (worldSuspended) {
      invalidateInputRef.current('world-suspended');
    } else if (workspaceMode !== 'explore' && panelOpen && !hudHidden && activeDistrict !== 'home' && !isProjectSanctuary) {
      invalidateInputRef.current('workspace-focus');
    }
    syncLoopSuspensionRef.current();
  }, [worldSuspended, workspaceMode, panelOpen, hudHidden, activeDistrict, isProjectSanctuary]);

  if (!shouldUseWebGL) {
    return (
      <div
        className="fixed inset-x-0 bottom-0 top-[44px] z-0"
        data-testid="draftwork-world-fallback"
        data-district={activeDistrict}
        data-mode={viewMode}
        data-workspace-mode={workspaceMode}
        data-world-suspended={worldSuspended ? 'true' : 'false'}
        data-project={activeProjectTelemetry?.slug ?? ''}
      >
        <SpatialLiteWorldMap />
      </div>
    );
  }

  return (
    <>
      {!worldReady && !contextLost ? (
        <div
          className="fixed inset-x-0 bottom-0 top-[44px] z-0"
          data-testid="draftwork-world-loading-map"
          data-district={activeDistrict}
          aria-hidden="false"
        >
          <SpatialLiteWorldMap interactive />
        </div>
      ) : null}
      <div
        ref={mountRef}
        tabIndex={-1}
        className={`fixed inset-0 z-0 touch-none select-none focus:outline-none transition-opacity duration-300 ${
          worldSuspended || contextLost ? 'pointer-events-none' : ''
        } ${contextLost || !worldReady ? 'opacity-0' : 'opacity-100'}`}
        data-testid="draftwork-world-root"
        data-district={activeDistrict}
        data-mode={viewMode}
        data-workspace-mode={workspaceMode}
        data-world-ready={worldReady ? 'true' : 'false'}
        data-world-suspended={worldSuspended ? 'true' : 'false'}
        data-context-lost={contextLost ? 'true' : 'false'}
        data-project={activeProjectTelemetry?.slug ?? ''}
        aria-label={`Draftwork 3D architectural world — currently at ${getDistrictById(activeDistrict).label}`}
      />
      {contextLost && (
        <div
          className="fixed inset-x-0 bottom-0 top-[44px] z-0"
          data-testid="draftwork-world-fallback"
          data-district={activeDistrict}
          data-mode={viewMode}
          data-workspace-mode={workspaceMode}
          data-world-suspended={worldSuspended ? 'true' : 'false'}
          data-project={activeProjectTelemetry?.slug ?? ''}
        >
          <SpatialLiteWorldMap interactive />
        </div>
      )}
    </>
  );
}
export default memo(SpatialWorldCanvas);
