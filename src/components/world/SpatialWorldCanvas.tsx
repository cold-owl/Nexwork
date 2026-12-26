import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { useTheme } from '../../app/ThemeContext';
import { useSpatial } from '../../app/SpatialContext';
import { useWorld } from '../../app/WorldContext';
import {
  WORLD_DEFAULT_FOV,
  WORLD_DISTRICTS,
  clampPanTarget,
  findNearestDistrict,
  getCameraPoseForDistrict,
  getDistrictById,
  resolveCollidingLabels,
  type ProjectedLabelCandidate,
  type WorldDistrictId,
} from '../../lib/spatialWorld';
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
import { getDistrictById as getWorldDistrict } from '../../lib/spatialWorld';
import { NocturnePostShader, createWorldPalette } from './worldMaterials';
import { buildDraftworkWorld, type WorldEntityMeta } from './worldBuilders';
import { createSpatialTaskCourtController } from './spatialTaskBuilders';
import { SpatialLiteWorldMap } from './SpatialLiteWorldMap';
import { NOCTURNE_SCROLL_EVENT } from '../motion/NocturneScrollChoreography';

export interface SpatialWorldCanvasProps {
  /** DOM refs for zero-re-render 3D-projected district beacon labels */
  labelRefs: React.MutableRefObject<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>;
}

export default function SpatialWorldCanvas({ labelRefs }: SpatialWorldCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useTheme();
  const { tierConfig, capabilities, reportFrameTime } = useSpatial();
  const {
    activeDistrict,
    viewMode,
    workspaceMode,
    panelOpen,
    hudHidden,
    flyToDistrict,
    setWorldReady,
    setWorldFallback,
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
  } = useWorld();

  const [contextLost, setContextLost] = useState(false);

  const themeRef = useRef(theme);
  const tierRef = useRef(tierConfig);
  const capsRef = useRef(capabilities);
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

  themeRef.current = theme;
  tierRef.current = tierConfig;
  capsRef.current = capabilities;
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

  const shouldUseWebGL = tierConfig.useWebGL && !contextLost;

  useEffect(() => {
    setWorldFallback(!shouldUseWebGL);
    if (!shouldUseWebGL) {
      setWorldReady(true);
    }
  }, [shouldUseWebGL, setWorldFallback, setWorldReady]);

  useEffect(() => {
    applyThemeRef.current(theme);
    requestRenderRef.current();
  }, [theme]);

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
    rebuildInteractiveSanctuaryRef.current();
    requestRenderRef.current();
  }, [projectSanctuaryData]);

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
    renderer.toneMappingExposure = isSw ? 1.12 : 1.06;
    renderer.shadowMap.enabled = !isSw && initialTier.shadows;
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isDarkInit = themeRef.current === 'dark';
    const bgHex = isDarkInit ? 0x06040a : 0xf0edf5;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, isDarkInit ? 0.0072 : 0.0046);

    const camera = new THREE.PerspectiveCamera(WORLD_DEFAULT_FOV, width / height, 0.4, 280);
    const initialMobile = width < 960;
    const initPose = getCameraPoseForDistrict(districtRef.current, {
      isMobile: initialMobile,
      viewMode: viewModeRef.current,
      workspaceMode: workspaceModeRef.current,
      panelOpen: panelOpenRef.current,
      activeTab: telemetryRef.current?.activeTab,
    });
    camera.position.set(initPose.position.x, initPose.position.y, initPose.position.z);
    const baseCameraPos = camera.position.clone();
    const currentTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    const desiredPos = new THREE.Vector3(initPose.position.x, initPose.position.y, initPose.position.z);
    const desiredTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    const flightStartPos = desiredPos.clone();
    let flightTotalDist = 0;
    camera.lookAt(currentTarget);

    // PMREM environment reflections for dark obsidian, chrome & brushed silver
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.06);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = isDarkInit ? 0.48 : 0.82;
    pmrem.dispose();

    // Nocturne sculptural gallery lighting: deep void shadows + electric rim separation
    const hemi = new THREE.HemisphereLight(
      isDarkInit ? 0xb7a7db : 0xf7f5fa,
      isDarkInit ? 0x0d0716 : 0x766c8c,
      isDarkInit ? 0.46 : 1.05,
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(isDarkInit ? 0xeae5f2 : 0xfffdff, isDarkInit ? 1.75 : 1.75);
    keyLight.position.set(34, 42, 30);
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 155;
      const d = 52;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    // Controlled electric-violet back-rim separating obsidian silhouettes from the void
    const rimLight = new THREE.DirectionalLight(0xa855f7, isDarkInit ? 1.95 : 0.6);
    rimLight.position.set(-34, 24, -36);
    scene.add(rimLight);

    // Movable active-zone spotlight softly tinting surrounding obsidian geometry
    const hubPoint = new THREE.PointLight(0x7629d9, isDarkInit ? 16 : 5, 44, 1.8);
    hubPoint.position.set(0, 8.2, 4.5);
    scene.add(hubPoint);

    // Subtle cursor-reactive electric violet light floating over the obsidian basin
    const cursorLight = new THREE.PointLight(0xa855f7, 0, 22, 1.8);
    cursorLight.position.set(0, 2.2, 0);
    scene.add(cursorLight);

    let targetHubIntensity = isDarkInit ? 16 : 5;
    let targetRimIntensity = isDarkInit ? 1.95 : 0.6;
    let targetBloomStrength = isDarkInit ? 0.13 : 0.035;

    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 1;
    const palette = createWorldPalette(themeRef.current, maxAniso, isSw);
    const particleCount = isSw ? 140 : Math.round(360 * initialTier.particleFactor);
    const world = buildDraftworkWorld(palette, particleCount);
    scene.add(world.root);

    const projectsOrigin = getWorldDistrict('projects').position;
    const taskCourt = createSpatialTaskCourtController(
      palette,
      projectsOrigin,
      world.registerInteractable,
      world.unregisterInteractable,
      maxAniso,
    );
    taskCourt.group.position.set(projectsOrigin.x, projectsOrigin.y, projectsOrigin.z);
    scene.add(taskCourt.group);

    const syncDynamicData = () => {
      world.rebuildProjectNodes(
        projectsRef.current.map((p) => ({
          slug: p.slug,
          name: p.name,
          category: p.category,
          maturityLevel: p.maturityLevel,
          openTaskCount: p.openTaskCount,
          contributorCount: p.contributorCount,
        })),
      );
      if (selectedDiscoverRef.current) {
        world.highlightProjectNode(selectedDiscoverRef.current);
      }
      const uniquePeople = new Map<string, { id: string; label: string; username: string }>();
      for (const post of postsRef.current) {
        if (!uniquePeople.has(post.username)) {
          uniquePeople.set(post.username, {
            id: post.id,
            label: post.displayName,
            username: post.username,
          });
        }
      }
      world.rebuildCommunityNodes(Array.from(uniquePeople.values()));
    };
    syncDynamicData();
    let cachedSanctuaryLayout = sanctuaryDataRef.current
      ? computeProjectSanctuaryLayout(sanctuaryDataRef.current)
      : null;
    const getTaskPositionsMap = (): Record<string, { x: number; y: number; z: number }> | undefined => {
      const tcLayout = taskCourt.getLayout();
      if (!tcLayout) return undefined;
      const map: Record<string, { x: number; y: number; z: number }> = {};
      for (const n of tcLayout.nodes) {
        map[n.id] = { x: n.position.x, y: n.position.y + n.spineHeight * 0.6, z: n.position.z };
      }
      return map;
    };

    const syncInteractiveSanctuary = () => {
      cachedSanctuaryLayout = sanctuaryDataRef.current
        ? computeProjectSanctuaryLayout(sanctuaryDataRef.current)
        : null;
      taskCourt.sync(
        sanctuaryDataRef.current,
        sanctuarySelRef.current,
        focusedRegionRef.current,
        taskFilterRef.current,
        themeRef.current,
        capsRef.current.reducedMotion,
      );
      world.rebuildInteractiveProjectSanctuary(
        sanctuaryDataRef.current,
        sanctuarySelRef.current,
        getTaskPositionsMap(),
      );
    };

    if (sanctuaryDataRef.current) {
      syncInteractiveSanctuary();
    } else {
      taskCourt.sync(null, null, null, taskFilterRef.current, themeRef.current, true);
      world.rebuildActiveProjectSanctuary(telemetryRef.current);
    }
    rebuildDataRef.current = syncDynamicData;
    rebuildSanctuaryRef.current = () => {
      world.rebuildActiveProjectSanctuary(telemetryRef.current);
    };
    rebuildInteractiveSanctuaryRef.current = syncInteractiveSanctuary;
    highlightSanctuaryRef.current = () => {
      world.highlightSanctuarySelection(sanctuarySelRef.current);
      taskCourt.updateSelectionAndFilter(
        sanctuarySelRef.current,
        focusedRegionRef.current,
        taskFilterRef.current,
        themeRef.current,
      );
    };
    highlightDiscoverRef.current = (slug: string | null) => {
      world.highlightProjectNode(slug);
    };

    // Hardware-GPU selective post-processing pipeline (bypassed on SwiftShader software GL)
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let filmPass: ShaderPass | null = null;
    if (!isSw && initialTier.tier === 'full') {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(dpr);
      composer.setSize(width, height);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        isDarkInit ? 0.13 : 0.035,
        0.38,
        0.92,
      );
      composer.addPass(bloomPass);
      filmPass = new ShaderPass(NocturnePostShader);
      filmPass.uniforms.uIsLight.value = isDarkInit ? 0.0 : 1.0;
      composer.addPass(filmPass);
    }

    const renderFrame = () => {
      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    const applyThemeToWorld = (next: 'dark' | 'light') => {
      const dark = next === 'dark';
      const nextBg = dark ? 0x06040a : 0xf0edf5;
      (scene.background as THREE.Color).setHex(nextBg);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(nextBg);
        scene.fog.density = dark ? 0.0072 : 0.0046;
      }
      scene.environmentIntensity = dark ? 0.48 : 0.82;
      renderer.toneMappingExposure = dark ? (isSw ? 1.12 : 1.06) : 1.0;
      hemi.color.setHex(dark ? 0xb7a7db : 0xf7f5fa);
      hemi.groundColor.setHex(dark ? 0x0d0716 : 0x766c8c);
      hemi.intensity = dark ? 0.46 : 1.05;
      keyLight.color.setHex(dark ? 0xeae5f2 : 0xfffdff);
      keyLight.intensity = 1.75;
      targetRimIntensity = dark ? 1.95 : 0.6;
      targetHubIntensity = dark ? 16 : 5;
      targetBloomStrength = dark ? 0.13 : 0.035;
      rimLight.intensity = targetRimIntensity;
      hubPoint.intensity = targetHubIntensity;
      cursorLight.intensity = dark ? cursorCurrentStrength * 9 : 0;
      if (bloomPass) {
        bloomPass.strength = targetBloomStrength;
      }
      if (filmPass) {
        filmPass.uniforms.uIsLight.value = dark ? 0.0 : 1.0;
      }
      palette.applyTheme(next);
    };
    applyThemeRef.current = applyThemeToWorld;

    if (!isSw) {
      renderer.compile(scene, camera);
    }

    const pickRingMat = (id: WorldDistrictId) => {
      if (id === 'gaming') return palette.indigoVioletGlow;
      if (id === 'community' || id === 'projects' || id === 'wallet') return palette.highlightVioletGlow;
      if (id === 'dashboard' || id === 'profile' || id === 'settings') return palette.silverGlow;
      return palette.electricVioletGlow;
    };

    const moodColorTmp = new THREE.Color();
    let highlightedDistrict: WorldDistrictId = districtRef.current;

    const applyHighlightDistrict = (focusId: WorldDistrictId, snapMood: boolean) => {
      highlightedDistrict = focusId;
      const dMeta = getDistrictById(focusId);
      for (const d of WORLD_DISTRICTS) {
        const ring = world.beaconRings[d.id];
        if (ring) {
          ring.material = d.id === focusId ? pickRingMat(d.id) : palette.poolRing;
        }
      }
      for (const edge of world.causewayEdges) {
        const linked = edge.from === focusId || edge.to === focusId;
        edge.rail.material = linked ? palette.ribbonActive : palette.ribbonInactive;
      }
      moodColorTmp.setHex(dMeta.moodGlowHex);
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

      const pose = focusedTaskNode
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
              })
            : getCameraPoseForDistrict(districtRef.current, {
                isMobile: mobile,
                viewMode: viewModeRef.current,
                workspaceMode: wMode,
                panelOpen: panelOpenRef.current,
                activeTab: telemetryRef.current?.activeTab,
              });
      flightStartPos.copy(baseCameraPos);
      desiredPos.set(pose.position.x, pose.position.y, pose.position.z);
      desiredTarget.set(pose.target.x, pose.target.y, pose.target.z);
      flightTotalDist = flightStartPos.distanceTo(desiredPos);
      applyHighlightDistrict(districtRef.current, true);

      // Smoothly damp lighting & bloom targets in tick() (zero abrupt snaps)
      const dark = themeRef.current === 'dark';
      const isCalm =
        (wMode === 'focused' && !isSanctuaryRef.current && viewModeRef.current === 'district' && districtRef.current !== 'home') ||
        (isSanctuaryRef.current && sanctuaryEditRef.current) ||
        inTaskCourt;
      targetHubIntensity = dark ? (isCalm ? 11 : isSanctuaryRef.current ? 18 : 16) : (isCalm ? 4 : 5);
      targetRimIntensity = dark ? (isCalm ? 1.35 : isSanctuaryRef.current ? 2.1 : 1.95) : (isCalm ? 0.48 : 0.6);
      targetBloomStrength = dark ? (isCalm ? 0.08 : 0.13) : (isCalm ? 0.025 : 0.035);
    };
    snapTargetRef.current = setCameraTargetFromState;
    applyHighlightDistrict(districtRef.current, true);

    // Orbit / Pan / Zoom + cursor light + pointer parallax state
    let orbitUserActive = false;
    let pointerDown = false;
    let pointerMoved = 0;
    let lastPX = 0;
    let lastPY = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let smoothPX = 0;
    let smoothPY = 0;
    let cursorTargetX = 0;
    let cursorTargetZ = 0;
    let cursorCurrentX = 0;
    let cursorCurrentZ = 0;
    let cursorTargetStrength = 0;
    let cursorCurrentStrength = 0;
    let scrollTarget = 0;
    let scrollCurrent = 0;
    let transitionVel = 0;
    let hoverPulse = 0;
    let pinchDist = 0;
    let lastHoverCheck = 0;
    let hoveredDistrictId: WorldDistrictId | null = null;
    const activePointers = new Set<number>();
    const keys = new Set<string>();

    // Scratch math objects (zero allocations in animation loop)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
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

    const projectDistrictLabels = () => {
      const cw = container.clientWidth || window.innerWidth;
      const ch = container.clientHeight || window.innerHeight;
      const wMode = workspaceModeRef.current;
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

      const hideAll =
        hudHiddenRef.current ||
        inSanctuary ||
        (wMode === 'focused' && viewModeRef.current === 'district');

      const candidates: ProjectedLabelCandidate[] = [];
      const distMap = new Map<WorldDistrictId, number>();

      for (const d of WORLD_DISTRICTS) {
        const el = labelRefs.current[d.id];
        if (!el) continue;
        if (hideAll) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }
        projVec.set(d.position.x, d.position.y + d.labelHeight, d.position.z);
        const dist = camera.position.distanceTo(projVec);
        distMap.set(d.id, dist);
        projVec.project(camera);

        const inFront = projVec.z >= -1 && projVec.z <= 1;
        const sx = (projVec.x * 0.5 + 0.5) * cw;
        const sy = (-projVec.y * 0.5 + 0.5) * ch;
        const onScreen = sx > 52 && sx < cw - 52 && sy > 66 && sy < ch - 80;

        // In destination mode, keep neighboring landmarks visible in the upper atmospheric sightline only
        const occludedByStage =
          viewModeRef.current === 'district' && wMode === 'destination' && sy > ch * 0.4;

        const isCurrent = d.id === districtRef.current && viewModeRef.current !== 'overview';
        const show = inFront && onScreen && !occludedByStage && (!isCurrent || wMode === 'explore');

        const approxWidth = Math.max(60, d.shortLabel.length * 7.8 + 14);
        candidates.push({
          id: d.id,
          x: sx,
          y: sy,
          width: approxWidth,
          height: 24,
          priority: d.id === districtRef.current ? 1000 : Math.max(1, 200 - dist),
          visible: show,
        });
      }

      if (hideAll) return;

      const resolved = resolveCollidingLabels(candidates, { viewportHeight: ch });
      for (const d of WORLD_DISTRICTS) {
        const el = labelRefs.current[d.id];
        if (!el) continue;
        const placement = resolved[d.id];
        if (placement && placement.visible && !placement.dimmed) {
          const dist = distMap.get(d.id) ?? 40;
          el.style.transform = `translate3d(${placement.x.toFixed(1)}px, ${placement.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
          const stageFocusFade =
            wMode === 'destination' && viewModeRef.current === 'district' && d.id !== districtRef.current ? 0.54 : 1;
          const fade =
            viewModeRef.current === 'overview'
              ? 1
              : Math.max(0.36, Math.min(1, (1.3 - dist / 95) * stageFocusFade));
          el.style.opacity = fade.toFixed(2);
          el.style.pointerEvents = 'auto';
        } else {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
        }
      }
    };

    // Frame pacing with WebGL2 FenceSync afterDraw guard for software Chromium
    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let needsRender = true;
    let lastTime = performance.now();
    let shaderTime = 1.2;
    const gl = renderer.getContext();
    const isGl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

    const afterDraw = (next: () => void) => {
      if (disposed) return;
      if (!isSw) {
        rafId = requestAnimationFrame(next);
        return;
      }
      if (!isGl2) {
        timerId = window.setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(next);
        }, 80);
        return;
      }
      const gl2 = gl as WebGL2RenderingContext;
      const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl2.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl2.deleteSync(sync);
          return;
        }
        if (!sync) {
          timerId = window.setTimeout(next, 60);
          return;
        }
        const status = gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
        if (status === gl2.SIGNALED || status === null) {
          gl2.deleteSync(sync);
          timerId = window.setTimeout(() => {
            if (!disposed) rafId = requestAnimationFrame(next);
          }, 50);
        } else {
          timerId = window.setTimeout(poll, 16);
        }
      };
      timerId = window.setTimeout(poll, 16);
    };

    const scheduleTick = () => {
      if (disposed) return;
      if (rafId || timerId) return;
      rafId = requestAnimationFrame(tick);
    };

    requestRenderRef.current = () => {
      needsRender = true;
      scheduleTick();
    };

    const tick = () => {
      rafId = 0;
      timerId = 0;
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // WASD free-roam movement on the continuous obsidian basin
      let moveX = 0;
      let moveZ = 0;
      if (keys.has('KeyW')) moveZ += 1;
      if (keys.has('KeyS')) moveZ -= 1;
      if (keys.has('KeyA')) moveX -= 1;
      if (keys.has('KeyD')) moveX += 1;

      if (moveX !== 0 || moveZ !== 0) {
        orbitUserActive = true;
        camera.getWorldDirection(forwardVec);
        forwardVec.y = 0;
        if (forwardVec.lengthSq() > 0.0001) forwardVec.normalize();
        rightVec.crossVectors(forwardVec, upVec).normalize();
        const speed = 22 * dt;
        const deltaX = (forwardVec.x * moveZ + rightVec.x * moveX) * speed;
        const deltaZ = (forwardVec.z * moveZ + rightVec.z * moveX) * speed;
        const clamped = clampPanTarget(desiredTarget.x + deltaX, desiredTarget.z + deltaZ);
        const appliedX = clamped.x - desiredTarget.x;
        const appliedZ = clamped.z - desiredTarget.z;
        desiredTarget.x = clamped.x;
        desiredTarget.z = clamped.z;
        desiredPos.x += appliedX;
        desiredPos.z += appliedZ;
        flightTotalDist = 0;

        // Proximity reaction: illuminate the nearest destination while roaming
        const near = findNearestDistrict(desiredTarget.x, desiredTarget.z);
        if (near.id !== highlightedDistrict && !hoveredDistrictId) {
          applyHighlightDistrict(near.id, false);
        }
        needsRender = true;
      }

      // Exponential frame-rate-independent damping on baseCameraPos (never accumulates offsets)
      const posDist = baseCameraPos.distanceTo(desiredPos);
      const tgtDist = currentTarget.distanceTo(desiredTarget);
      const moving = posDist > 0.025 || tgtDist > 0.025;
      let arcOffsetY = 0;

      if (moving) {
        const k = capsRef.current.reducedMotion ? 1 : 1 - Math.exp(-5.4 * dt);
        baseCameraPos.lerp(desiredPos, k);
        currentTarget.lerp(desiredTarget, k);

        // Subtle arched ascent during cross-world transitions (> 14m) applied as a pure offset
        if (!capsRef.current.reducedMotion && flightTotalDist > 14) {
          const progress = Math.max(0, Math.min(1, 1 - baseCameraPos.distanceTo(desiredPos) / flightTotalDist));
          arcOffsetY = Math.sin(progress * Math.PI) * Math.min(5.5, flightTotalDist * 0.09);
        }
        needsRender = true;
      } else {
        baseCameraPos.copy(desiredPos);
        currentTarget.copy(desiredTarget);
        if (orbitUserActive && !pointerDown && moveX === 0 && moveZ === 0) {
          orbitUserActive = false;
        }
      }

      // Calm decorative intensity when working inside Focused workspace or Task Court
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
      if (bloomPass && Math.abs(bloomPass.strength - targetBloomStrength) > 0.002) {
        bloomPass.strength += (targetBloomStrength - bloomPass.strength) * lightLerp;
        needsRender = true;
      }

      // Continuous shader time accumulation (never jumps when toggling Focus)
      const idleAnim = tierRef.current.idleAnimation && !isSw;
      if (idleAnim) {
        shaderTime += dt * (isFocusedMode ? 0.35 : 0.72);
        palette.setTime(shaderTime);
        const curMeta = getDistrictById(highlightedDistrict);
        palette.setMood(curMeta.moodSkyHex, curMeta.moodHorizonHex, curMeta.moodGlowHex, Math.min(1, dt * 1.4));

        const targetPX = pointerDown || orbitUserActive ? 0 : parallaxX;
        const targetPY = pointerDown || orbitUserActive ? 0 : parallaxY;
        smoothPX += (targetPX - smoothPX) * Math.min(1, dt * 2.8);
        smoothPY += (targetPY - smoothPY) * Math.min(1, dt * 2.8);

        cursorCurrentX += (cursorTargetX - cursorCurrentX) * Math.min(1, dt * 6.0);
        cursorCurrentZ += (cursorTargetZ - cursorCurrentZ) * Math.min(1, dt * 6.0);
        cursorCurrentStrength += (cursorTargetStrength - cursorCurrentStrength) * Math.min(1, dt * 4.0);
        palette.setCursorWorld(cursorCurrentX, cursorCurrentZ, cursorCurrentStrength * motionScale);
        cursorLight.position.set(cursorCurrentX, 2.2, cursorCurrentZ);
        cursorLight.intensity = themeRef.current === 'dark' ? 9 * cursorCurrentStrength * motionScale : 0;

        scrollCurrent += (scrollTarget - scrollCurrent) * Math.min(1, dt * 4.5);
        const targetVel = moving ? Math.min(1, posDist / 24) : 0;
        transitionVel += (targetVel - transitionVel) * Math.min(1, dt * 6.5);
        const targetHover = hoveredDistrictId !== null ? 1.0 : 0.0;
        hoverPulse += (targetHover - hoverPulse) * Math.min(1, dt * 5.0);

        palette.setScrollInfluence(scrollCurrent * (isFocusedMode ? 0.4 : 1.0));
        palette.setTransitionPulse(transitionVel);
        palette.setHoverPulse(hoverPulse);
        if (filmPass) {
          filmPass.uniforms.uTime.value = shaderTime;
          filmPass.uniforms.uVelocity.value = transitionVel;
          filmPass.uniforms.uScroll.value = scrollCurrent;
        }

        // Compose final camera pose cleanly from base + damped offsets (zero end-of-flight snap)
        camera.position.set(
          baseCameraPos.x + smoothPX * 0.65 * motionScale,
          baseCameraPos.y + arcOffsetY + smoothPY * 0.35 * motionScale + scrollCurrent * 1.15 * motionScale,
          baseCameraPos.z,
        );
        camera.lookAt(currentTarget);

        for (const a of world.animated) {
          if (a.kind === 'spinY') a.obj.rotation.y += a.speed * dt * motionScale;
          else if (a.kind === 'spinX') a.obj.rotation.x += a.speed * dt * motionScale;
          else if (a.kind === 'spinZ') a.obj.rotation.z += a.speed * dt * motionScale;
          else if (a.kind === 'bob' && typeof a.baseY === 'number') {
            a.obj.position.y =
              a.baseY + Math.sin(shaderTime * a.speed + (a.phase ?? 0)) * (a.amp ?? 0.08) * motionScale;
          }
        }
        needsRender = true;
      } else if (moving) {
        camera.position.set(baseCameraPos.x, baseCameraPos.y + arcOffsetY, baseCameraPos.z);
        camera.lookAt(currentTarget);
      }

      // Advance damped spatial task artifact transitions (back-end confirmed status/completion moves)
      const tasksMoving = taskCourt.animate(dt, capsRef.current.reducedMotion);
      if (tasksMoving) needsRender = true;

      if (needsRender) {
        const renderStart = performance.now();
        renderFrame();
        const renderMs = performance.now() - renderStart;
        if (!isSw) reportFrameRef.current(renderMs);
        projectDistrictLabels();
        needsRender = false;
      }

      if (moving || tasksMoving || idleAnim || keys.size > 0) {
        afterDraw(tick);
      }
    };

    triggerWorldEventRef.current = (type: string, targetId?: string) => {
      const rippleNow = shaderTime - 1.2;
      if (type === 'task_completed') {
        const node = targetId ? taskCourt.getLayout()?.nodesById[targetId] : null;
        if (node) {
          palette.triggerRipple(projectsOrigin.x + node.position.x, projectsOrigin.z + node.position.z, rippleNow);
        } else {
          palette.triggerRipple(projectsOrigin.x + 15.6, projectsOrigin.z + 1.7, rippleNow);
        }
      } else if (type === 'milestone_updated' || type === 'document_opened') {
        const pd = getDistrictById('projects');
        palette.triggerRipple(pd.position.x, pd.position.z, rippleNow);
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

    // Initial synchronous draw so first frame is immediately populated
    renderFrame();
    projectDistrictLabels();
    setWorldReady(true);

    if (tierRef.current.idleAnimation && !isSw) {
      rafId = requestAnimationFrame(tick);
    }

    const canvas = renderer.domElement;

    const getEntityAtClientPoint = (clientX: number, clientY: number): WorldEntityMeta | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(world.interactables, false);
      if (hits.length > 0) {
        return (hits[0].object.userData?.entity as WorldEntityMeta | undefined) ?? null;
      }
      return null;
    };

    const updateCursorWorldPoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      floorRaycaster.setFromCamera(pointerNdc, camera);
      if (floorRaycaster.ray.intersectPlane(groundPlane, groundHit)) {
        cursorTargetX = Math.max(-54, Math.min(54, groundHit.x));
        cursorTargetZ = Math.max(-54, Math.min(54, groundHit.z));
        cursorTargetStrength = 1.0;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      activePointers.add(e.pointerId);
      if (activePointers.size > 1) {
        pointerDown = false;
        return;
      }
      pointerDown = true;
      pointerMoved = 0;
      lastPX = e.clientX;
      lastPY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerDown && activePointers.size === 1) {
        const dx = e.clientX - lastPX;
        const dy = e.clientY - lastPY;
        lastPX = e.clientX;
        lastPY = e.clientY;
        pointerMoved += Math.hypot(dx, dy);

        offsetVec.copy(desiredPos).sub(desiredTarget);
        spherical.setFromVector3(offsetVec);
        spherical.theta -= dx * 0.0055;
        spherical.phi = Math.max(0.22, Math.min(Math.PI * 0.47, spherical.phi - dy * 0.0045));
        offsetVec.setFromSpherical(spherical);
        desiredPos.copy(desiredTarget).add(offsetVec);
        flightTotalDist = 0;
        needsRender = true;
        scheduleTick();
        return;
      }

      if (e.pointerType === 'mouse' && activePointers.size === 0) {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        parallaxX = (e.clientX / vw - 0.5) * 2.0;
        parallaxY = -(e.clientY / vh - 0.5) * 2.0;
        updateCursorWorldPoint(e.clientX, e.clientY);

        const now = performance.now();
        if (now - lastHoverCheck < 60) return;
        lastHoverCheck = now;
        const entity = getEntityAtClientPoint(e.clientX, e.clientY);
        if (entity) {
          canvas.style.cursor = 'pointer';
          hoverCbRef.current({ ...entity, x: e.clientX, y: e.clientY });
          if (entity.kind === 'district') {
            const nextHover = entity.id as WorldDistrictId;
            if (hoveredDistrictId !== nextHover) {
              hoveredDistrictId = nextHover;
              applyHighlightDistrict(nextHover, false);
            }
          }
        } else {
          canvas.style.cursor = 'grab';
          hoverCbRef.current(null);
          if (hoveredDistrictId !== null) {
            hoveredDistrictId = null;
            applyHighlightDistrict(districtRef.current, false);
          }
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasSingleClick = pointerDown && activePointers.size === 1 && pointerMoved < 6;
      activePointers.delete(e.pointerId);
      if (wasSingleClick) {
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
        }
      }
      if (e.pointerType !== 'mouse') {
        cursorTargetStrength = 0;
      }
      if (activePointers.size === 0) {
        pointerDown = false;
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      if (activePointers.size === 0) {
        pointerDown = false;
      }
    };

    const onPointerLeave = () => {
      cursorTargetStrength = 0;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      offsetVec.copy(desiredPos).sub(desiredTarget);
      spherical.setFromVector3(offsetVec);
      const factor = e.deltaY > 0 ? 1.09 : 0.91;
      spherical.radius = Math.max(8, Math.min(110, spherical.radius * factor));
      offsetVec.setFromSpherical(spherical);
      desiredPos.copy(desiredTarget).add(offsetVec);
      flightTotalDist = 0;
      needsRender = true;
      scheduleTick();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const d = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (pinchDist > 0 && d > 0) {
          const factor = pinchDist / d;
          offsetVec.copy(desiredPos).sub(desiredTarget);
          spherical.setFromVector3(offsetVec);
          spherical.radius = Math.max(8, Math.min(110, spherical.radius * factor));
          offsetVec.setFromSpherical(spherical);
          desiredPos.copy(desiredTarget).add(offsetVec);
          flightTotalDist = 0;
          needsRender = true;
          scheduleTick();
        }
        pinchDist = d;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (editable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
        keys.add(e.code);
        scheduleTick();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
      setWorldFallback(true);
    };

    const onWorkspaceScroll = (e: Event) => {
      const custom = e as CustomEvent<number>;
      if (typeof custom.detail === 'number') {
        scrollTarget = Math.max(0, Math.min(1, custom.detail));
        needsRender = true;
        scheduleTick();
      }
    };

    const onResize = () => {
      const nw = Math.max(1, container.clientWidth || window.innerWidth);
      const nh = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false);
      if (composer) {
        composer.setSize(nw, nh);
      }
      if (bloomPass) {
        bloomPass.setSize(nw, nh);
      }
      setCameraTargetFromState();
      needsRender = true;
      scheduleTick();
    };

    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);
    window.addEventListener(NOCTURNE_SCROLL_EVENT, onWorkspaceScroll);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      window.removeEventListener(NOCTURNE_SCROLL_EVENT, onWorkspaceScroll);
      if (bloomPass) bloomPass.dispose();
      if (composer) composer.dispose();
      taskCourt.dispose();
      envTarget.dispose();
      for (const g of world.geometries) g.dispose();
      for (const d of palette.disposables) d.dispose();
      renderer.dispose();
      hoverCbRef.current(null);
    };
  }, [shouldUseWebGL, labelRefs, setWorldFallback, setWorldReady]);

  if (!shouldUseWebGL) {
    return (
      <div
        className="fixed inset-0 z-0"
        data-testid="draftwork-world-fallback"
        data-district={activeDistrict}
        data-mode={viewMode}
        data-workspace-mode={workspaceMode}
        data-project={activeProjectTelemetry?.slug ?? ''}
      >
        <SpatialLiteWorldMap />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 z-0 touch-none select-none"
      data-testid="draftwork-world-root"
      data-district={activeDistrict}
      data-mode={viewMode}
      data-workspace-mode={workspaceMode}
      data-project={activeProjectTelemetry?.slug ?? ''}
      aria-label={`Draftwork 3D architectural world — currently at ${getDistrictById(activeDistrict).label}`}
    />
  );
}
