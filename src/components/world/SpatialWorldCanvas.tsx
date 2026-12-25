import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { useTheme } from '../../app/ThemeContext';
import { useSpatial } from '../../app/SpatialContext';
import { useWorld } from '../../app/WorldContext';
import {
  WORLD_DEFAULT_FOV,
  WORLD_DISTRICTS,
  clampPanTarget,
  getCameraPoseForDistrict,
  getDistrictById,
  resolveCollidingLabels,
  type ProjectedLabelCandidate,
  type WorldDistrictId,
} from '../../lib/spatialWorld';
import { createWorldPalette } from './worldMaterials';
import { buildDraftworkWorld, type WorldEntityMeta } from './worldBuilders';
import { SpatialLiteWorldMap } from './SpatialLiteWorldMap';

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
    panelOpen,
    hudHidden,
    flyToDistrict,
    setWorldReady,
    setWorldFallback,
    setHoveredEntity,
    projects,
    posts,
    cameraResetSeq,
  } = useWorld();

  const [contextLost, setContextLost] = useState(false);

  // Refs synced to latest React values so the WebGL loop never tears down
  const themeRef = useRef(theme);
  const tierRef = useRef(tierConfig);
  const capsRef = useRef(capabilities);
  const districtRef = useRef(activeDistrict);
  const viewModeRef = useRef(viewMode);
  const panelOpenRef = useRef(panelOpen);
  const hudHiddenRef = useRef(hudHidden);
  const flyToRef = useRef(flyToDistrict);
  const reportFrameRef = useRef(reportFrameTime);
  const hoverCbRef = useRef(setHoveredEntity);
  const projectsRef = useRef(projects);
  const postsRef = useRef(posts);
  const requestRenderRef = useRef<() => void>(() => {});
  const snapTargetRef = useRef<() => void>(() => {});
  const rebuildDataRef = useRef<() => void>(() => {});
  const applyThemeRef = useRef<(t: 'dark' | 'light') => void>(() => {});

  themeRef.current = theme;
  tierRef.current = tierConfig;
  capsRef.current = capabilities;
  districtRef.current = activeDistrict;
  viewModeRef.current = viewMode;
  panelOpenRef.current = panelOpen;
  hudHiddenRef.current = hudHidden;
  flyToRef.current = flyToDistrict;
  reportFrameRef.current = reportFrameTime;
  hoverCbRef.current = setHoveredEntity;
  projectsRef.current = projects;
  postsRef.current = posts;

  const shouldUseWebGL = tierConfig.useWebGL && !contextLost;

  // Report world readiness state to context
  useEffect(() => {
    setWorldFallback(!shouldUseWebGL);
    if (!shouldUseWebGL) {
      setWorldReady(true);
    }
  }, [shouldUseWebGL, setWorldFallback, setWorldReady]);

  // Apply theme changes live without recreating renderer
  useEffect(() => {
    applyThemeRef.current(theme);
    requestRenderRef.current();
  }, [theme]);

  // Smoothly fly camera when district, viewMode, panelOpen, or reset sequence changes
  useEffect(() => {
    snapTargetRef.current();
    requestRenderRef.current();
  }, [activeDistrict, viewMode, panelOpen, cameraResetSeq]);

  // Refresh dynamic real-data project monoliths & community lattice nodes
  useEffect(() => {
    rebuildDataRef.current();
    requestRenderRef.current();
  }, [projects, posts]);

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
    renderer.toneMappingExposure = isSw ? 1.08 : 1.04;
    renderer.shadowMap.enabled = !isSw && initialTier.shadows;
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isDarkInit = themeRef.current === 'dark';
    const bgHex = isDarkInit ? 0x1c2b42 : 0xe9eef4;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, isDarkInit ? 0.0092 : 0.0076);

    const camera = new THREE.PerspectiveCamera(WORLD_DEFAULT_FOV, width / height, 0.4, 260);
    const initialMobile = width < 960;
    const initPose = getCameraPoseForDistrict(districtRef.current, {
      isMobile: initialMobile,
      viewMode: viewModeRef.current,
      panelOpen: panelOpenRef.current,
    });
    camera.position.set(initPose.position.x, initPose.position.y, initPose.position.z);
    const currentTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    const desiredPos = new THREE.Vector3(initPose.position.x, initPose.position.y, initPose.position.z);
    const desiredTarget = new THREE.Vector3(initPose.target.x, initPose.target.y, initPose.target.z);
    camera.lookAt(currentTarget);

    // Environment map (PMREM RoomEnvironment) on every device for crisp obsidian/chrome reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    // Dramatic architectural lighting: low warm raking key + cool indigo sky + crisp back rim
    const hemi = new THREE.HemisphereLight(
      isDarkInit ? 0x8eaee0 : 0xf4f7fc,
      isDarkInit ? 0x0c1018 : 0x5c687c,
      isDarkInit ? 0.56 : 0.96,
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffead2, isDarkInit ? 2.85 : 2.35);
    keyLight.position.set(42, 34, 38);
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 165;
      const d = 54;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    // Cool architectural back-rim carving brushed aluminum edges cleanly from obsidian mass
    const rimLight = new THREE.DirectionalLight(0x6b9cff, isDarkInit ? 1.55 : 0.72);
    rimLight.position.set(-38, 28, -42);
    scene.add(rimLight);

    // Gentle cool atmospheric wash positioned clear of the monolith plates (no wall hotspot!)
    const hubPoint = new THREE.PointLight(0x6d9eff, isDarkInit ? 11 : 3, 28, 2.0);
    hubPoint.position.set(0, 7.6, 3.2);
    scene.add(hubPoint);

    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 1;
    const palette = createWorldPalette(themeRef.current, maxAniso, isSw);
    const particleCount = isSw ? 180 : Math.round(420 * initialTier.particleFactor);
    const world = buildDraftworkWorld(palette, particleCount);
    scene.add(world.root);

    const syncDynamicData = () => {
      world.rebuildProjectNodes(
        projectsRef.current.map((p) => ({
          slug: p.slug,
          name: p.name,
          category: p.category,
          maturityLevel: p.maturityLevel,
        })),
      );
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
    rebuildDataRef.current = syncDynamicData;

    const applyThemeToWorld = (next: 'dark' | 'light') => {
      const dark = next === 'dark';
      const nextBg = dark ? 0x1c2b42 : 0xe9eef4;
      (scene.background as THREE.Color).setHex(nextBg);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(nextBg);
        scene.fog.density = dark ? 0.0092 : 0.0076;
      }
      renderer.toneMappingExposure = dark ? (isSw ? 1.08 : 1.04) : 1.0;
      hemi.color.setHex(dark ? 0x8eaee0 : 0xf4f7fc);
      hemi.groundColor.setHex(dark ? 0x0c1018 : 0x5c687c);
      hemi.intensity = dark ? 0.56 : 0.96;
      keyLight.intensity = dark ? 2.85 : 2.35;
      rimLight.intensity = dark ? 1.55 : 0.72;
      hubPoint.intensity = dark ? 11 : 3;
      palette.applyTheme(next);
    };
    applyThemeRef.current = applyThemeToWorld;

    if (!isSw) {
      renderer.compile(scene, camera);
    }

    // Highlight active district datum ring & connected avenue slit for serene spatial wayfinding
    const updateActiveRing = () => {
      const current = districtRef.current;
      for (const d of WORLD_DISTRICTS) {
        const ring = world.beaconRings[d.id];
        if (ring) {
          ring.material = d.id === current ? palette.cobaltSlit : palette.cobaltSoft;
        }
      }
      for (const edge of world.causewayEdges) {
        const linked = edge.from === current || edge.to === current;
        edge.rail.material = linked ? palette.cobaltSlit : palette.causewayRail;
      }
    };

    const setCameraTargetFromState = () => {
      const mobile = (container.clientWidth || window.innerWidth) < 960;
      const pose = getCameraPoseForDistrict(districtRef.current, {
        isMobile: mobile,
        viewMode: viewModeRef.current,
        panelOpen: panelOpenRef.current,
      });
      desiredPos.set(pose.position.x, pose.position.y, pose.position.z);
      desiredTarget.set(pose.target.x, pose.target.y, pose.target.z);
      updateActiveRing();
    };
    snapTargetRef.current = setCameraTargetFromState;
    updateActiveRing();

    // Orbit / Pan / Zoom user controls state
    let orbitUserActive = false;
    let pointerDown = false;
    let pointerMoved = 0;
    let lastPX = 0;
    let lastPY = 0;
    let pinchDist = 0;
    let lastHoverCheck = 0;
    const activePointers = new Set<number>();
    const keys = new Set<string>();

    // Scratch math objects (zero allocations in animation loop)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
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
      const hideAll = hudHiddenRef.current;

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

        // Avoid cluttering right behind open workspace panel on desktop
        const behindPanel =
          cw >= 960 && panelOpenRef.current && viewModeRef.current === 'district' && sx > cw * 0.44;

        const isCurrent = d.id === districtRef.current && viewModeRef.current !== 'overview';
        const show = inFront && onScreen && !behindPanel && (!isCurrent || viewModeRef.current === 'explore');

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
          const fade = viewModeRef.current === 'overview' ? 1 : Math.max(0.58, Math.min(1, 1.3 - dist / 95));
          el.style.opacity = fade.toFixed(2);
          el.style.pointerEvents = 'auto';
        } else {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
        }
      }
    };

    // Frame pacing (demand-based on software WebGL, FenceSync afterDraw cooldown)
    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let needsRender = true;
    let lastTime = performance.now();
    let elapsed = 0;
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
      elapsed += dt;

      // WASD free-roam movement on the XZ plateau (ArrowLeft/Right step districts in HUD)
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
        needsRender = true;
      }

      // Exponential frame-rate-independent camera damping
      const posDistSq = camera.position.distanceToSquared(desiredPos);
      const tgtDistSq = currentTarget.distanceToSquared(desiredTarget);
      const moving = posDistSq > 0.0008 || tgtDistSq > 0.0008;

      if (moving) {
        const k = capsRef.current.reducedMotion ? 1 : 1 - Math.exp(-5.8 * dt);
        camera.position.lerp(desiredPos, k);
        currentTarget.lerp(desiredTarget, k);
        camera.lookAt(currentTarget);
        needsRender = true;
      } else if (orbitUserActive && !pointerDown && moveX === 0 && moveZ === 0) {
        orbitUserActive = false;
      }

      // Subtle living architectural animation (enabled on GPU, static when idle on software WebGL)
      const idleAnim = tierRef.current.idleAnimation && !isSw;
      if (idleAnim) {
        for (const a of world.animated) {
          if (a.kind === 'spinY') a.obj.rotation.y += a.speed * dt;
          else if (a.kind === 'spinX') a.obj.rotation.x += a.speed * dt;
          else if (a.kind === 'spinZ') a.obj.rotation.z += a.speed * dt;
          else if (a.kind === 'bob' && typeof a.baseY === 'number') {
            a.obj.position.y = a.baseY + Math.sin(elapsed * a.speed + (a.phase ?? 0)) * (a.amp ?? 0.12);
          }
        }
        needsRender = true;
      }

      if (needsRender) {
        const renderStart = performance.now();
        renderer.render(scene, camera);
        const renderMs = performance.now() - renderStart;
        if (!isSw) reportFrameRef.current(renderMs);
        projectDistrictLabels();
        needsRender = false;
      }

      if (moving || idleAnim || keys.size > 0) {
        afterDraw(tick);
      }
    };

    // Initial synchronous draw so first frame is immediately populated
    renderer.render(scene, camera);
    projectDistrictLabels();
    setWorldReady(true);

    if (tierRef.current.idleAnimation && !isSw) {
      rafId = requestAnimationFrame(tick);
    }

    // Pointer / Touch / Wheel / Raycast interaction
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

    const onPointerDown = (e: PointerEvent) => {
      activePointers.add(e.pointerId);
      if (activePointers.size > 1) {
        // Second finger down: defer to pinch zoom cleanly without fighting orbit drag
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

        // Orbit around desiredTarget
        offsetVec.copy(desiredPos).sub(desiredTarget);
        spherical.setFromVector3(offsetVec);
        spherical.theta -= dx * 0.0055;
        spherical.phi = Math.max(0.22, Math.min(Math.PI * 0.47, spherical.phi - dy * 0.0045));
        offsetVec.setFromSpherical(spherical);
        desiredPos.copy(desiredTarget).add(offsetVec);
        needsRender = true;
        scheduleTick();
        return;
      }

      // Throttled hover raycast (<= 16Hz) for desktop pointers
      if (e.pointerType === 'mouse' && activePointers.size === 0) {
        const now = performance.now();
        if (now - lastHoverCheck < 60) return;
        lastHoverCheck = now;
        const entity = getEntityAtClientPoint(e.clientX, e.clientY);
        if (entity) {
          canvas.style.cursor = 'pointer';
          hoverCbRef.current({ ...entity, x: e.clientX, y: e.clientY });
        } else {
          canvas.style.cursor = 'grab';
          hoverCbRef.current(null);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasSingleClick = pointerDown && activePointers.size === 1 && pointerMoved < 6;
      activePointers.delete(e.pointerId);
      if (wasSingleClick) {
        const entity = getEntityAtClientPoint(e.clientX, e.clientY);
        if (entity) {
          hoverCbRef.current(null);
          if (entity.kind === 'district') {
            flyToRef.current(entity.id as WorldDistrictId);
          } else if (entity.kind === 'project') {
            flyToRef.current('projects', { openPanel: true, routeOverride: entity.route });
          } else if (entity.kind === 'community') {
            flyToRef.current('profile', { openPanel: true, routeOverride: entity.route });
          }
        }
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

    const onWheel = (e: WheelEvent) => {
      // Only zoom world when user scrolls directly on the canvas (never hijacking panel scroll)
      e.preventDefault();
      offsetVec.copy(desiredPos).sub(desiredTarget);
      spherical.setFromVector3(offsetVec);
      const factor = e.deltaY > 0 ? 1.09 : 0.91;
      spherical.radius = Math.max(8, Math.min(110, spherical.radius * factor));
      offsetVec.setFromSpherical(spherical);
      desiredPos.copy(desiredTarget).add(offsetVec);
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

    const onResize = () => {
      const nw = Math.max(1, container.clientWidth || window.innerWidth);
      const nh = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false);
      setCameraTargetFromState();
      needsRender = true;
      scheduleTick();
    };

    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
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
      >
        <SpatialLiteWorldMap />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 z-0 touch-none select-none"
      data-district={activeDistrict}
      data-mode={viewMode}
      aria-label={`Draftwork 3D architectural world — currently at ${getDistrictById(activeDistrict).label}`}
    />
  );
}
