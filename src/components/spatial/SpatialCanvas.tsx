import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { SpatialSceneData, SpatialSceneKind, TierRenderConfig } from '../../lib/spatialEngine';
import { createSpatialPalette, type SpatialPalette } from './spatialMaterials';
import {
  buildCommunityNetwork,
  buildDashboardSculpture,
  buildDiscoverField,
  buildProfileIdentity,
  buildProjectEnvironment,
  type BuiltSpatialScene,
} from './buildersPrimary';
import {
  buildGamingArena,
  buildNysorWorld,
  buildSettingsControl,
  buildWalletVault,
} from './buildersEcosystem';

interface SpatialCanvasProps {
  kind: SpatialSceneKind;
  theme: 'dark' | 'light';
  tierConfig: TierRenderConfig;
  isSoftwareGl: boolean;
  data: SpatialSceneData;
  onContextLost: () => void;
  onFrameTime?: (frameMs: number) => void;
}

function buildSceneByKind(
  kind: SpatialSceneKind,
  palette: SpatialPalette,
  tierConfig: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  switch (kind) {
    case 'dashboard':
      return buildDashboardSculpture(palette, tierConfig, data);
    case 'projects':
      return buildProjectEnvironment(palette, tierConfig, data);
    case 'discover':
      return buildDiscoverField(palette, tierConfig, data);
    case 'community':
      return buildCommunityNetwork(palette, tierConfig, data);
    case 'profile':
      return buildProfileIdentity(palette, tierConfig, data);
    case 'wallet':
      return buildWalletVault(palette, tierConfig, data);
    case 'gaming':
      return buildGamingArena(palette, tierConfig, data);
    case 'nysor':
      return buildNysorWorld(palette, tierConfig, data);
    case 'settings':
      return buildSettingsControl(palette, tierConfig, data);
  }
}

export default function SpatialCanvas({
  kind,
  theme,
  tierConfig,
  isSoftwareGl,
  data,
  onContextLost,
  onFrameTime,
}: SpatialCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef(theme);
  const paletteRef = useRef<SpatialPalette | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const lightsRef = useRef<{ hemi: THREE.HemisphereLight; key: THREE.DirectionalLight; rim: THREE.DirectionalLight } | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const onContextLostRef = useRef(onContextLost);
  const onFrameTimeRef = useRef(onFrameTime);

  onContextLostRef.current = onContextLost;
  onFrameTimeRef.current = onFrameTime;

  // Live theme sync without tearing down WebGL context
  useEffect(() => {
    themeRef.current = theme;
    const isDark = theme === 'dark';
    if (paletteRef.current) paletteRef.current.applyTheme(theme);
    if (sceneRef.current) {
      sceneRef.current.fog = new THREE.FogExp2(isDark ? 0x0a0c10 : 0xe9edf3, 0.048);
    }
    if (lightsRef.current) {
      lightsRef.current.hemi.intensity = isDark ? 0.95 : 1.25;
      lightsRef.current.key.intensity = isDark ? 2.1 : 1.75;
      lightsRef.current.rim.intensity = isDark ? 1.35 : 0.7;
    }
    requestRenderRef.current?.();
  }, [theme]);

  // Serialize key scene data props so unrelated object identity never rebuilds geometry
  const dataKey = JSON.stringify({
    p: data.primaryCount ?? 0,
    s: data.secondaryCount ?? 0,
    t: data.tertiaryCount ?? 0,
    st: data.stage ?? 0,
    sd: data.seed ?? '',
    pr: data.previewTier ?? '',
    ft: data.focusTarget ?? '',
    si: data.selectedIndex ?? -1,
    ec: data.economy ?? null,
    nl: data.nodes?.length ?? 0,
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: tierConfig.antialias,
        alpha: true,
        powerPreference: tierConfig.tier === 'full' ? 'high-performance' : 'default',
      });
    } catch {
      onContextLostRef.current();
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tierConfig.maxPixelRatio));
    renderer.shadowMap.enabled = tierConfig.shadows;
    if (tierConfig.shadows) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 200);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const isDarkInit = themeRef.current === 'dark';
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(isDarkInit ? 0x0a0c10 : 0xe9edf3, 0.048);
    sceneRef.current = scene;

    // Studio environment reflections (PMREM + RoomEnvironment) on every WebGL device
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = tierConfig.enableEnvMap ? pmrem.fromScene(new RoomEnvironment(), 0.04) : null;
    if (envTarget) scene.environment = envTarget.texture;
    pmrem.dispose();

    // Warm/cool 3-point architectural lighting rig
    const hemi = new THREE.HemisphereLight(0xaec8f2, 0x1a1f2a, isDarkInit ? 0.95 : 1.25);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1df, isDarkInit ? 2.1 : 1.75);
    key.position.set(5.5, 7.5, 5.5);
    if (tierConfig.shadows) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 20;
      key.shadow.camera.left = -4.5;
      key.shadow.camera.right = 4.5;
      key.shadow.camera.top = 4.5;
      key.shadow.camera.bottom = -4.5;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x5e96ff, isDarkInit ? 1.35 : 0.7);
    rim.position.set(-6.5, 1.5, -5.0);
    scene.add(rim);
    lightsRef.current = { hemi, key, rim };

    const palette = createSpatialPalette(themeRef.current, isSoftwareGl);
    paletteRef.current = palette;

    const built = buildSceneByKind(kind, palette, tierConfig, data);
    scene.add(built.root);

    const camera = new THREE.PerspectiveCamera(built.fov, width / height, 0.1, 60);
    camera.position.set(...built.cameraPos);
    camera.lookAt(...built.cameraTarget);

    if (!isSoftwareGl && tierConfig.tier === 'full') {
      renderer.compile(scene, camera);
    }

    // Pointer parallax (desktop / full tier only — never intercepts touch scrolling)
    let targetPtrX = 0;
    let targetPtrY = 0;
    let currentPtrX = 0;
    let currentPtrY = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (!tierConfig.pointerParallax) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      targetPtrX = THREE.MathUtils.clamp(((e.clientX - rect.left) / rect.width - 0.5) * 2, -1, 1);
      targetPtrY = THREE.MathUtils.clamp(((e.clientY - rect.top) / rect.height - 0.5) * 2, -1, 1);
      if (!tierConfig.idleAnimation) requestSingleRender();
    };
    if (tierConfig.pointerParallax) {
      container.addEventListener('pointermove', onPointerMove, { passive: true });
    }

    // Lifecycle & visibility pause guards
    let disposed = false;
    let isVisible = true;
    let isTabActive = !document.hidden;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let elapsed = 0;
    let lastTime = performance.now();

    const shouldAnimate = () => tierConfig.idleAnimation && isVisible && isTabActive && !disposed;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 100);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 95);
        }
      };
      frameId = window.setTimeout(poll, 8);
    }

    function drawFrame(dt: number) {
      currentPtrX = THREE.MathUtils.damp(currentPtrX, targetPtrX, 4.0, dt);
      currentPtrY = THREE.MathUtils.damp(currentPtrY, targetPtrY, 4.0, dt);
      built.animate(elapsed, dt, currentPtrX, currentPtrY);
      const t0 = performance.now();
      renderer.render(scene, camera);
      const frameCost = performance.now() - t0;
      if (!isSoftwareGl && elapsed > 0.5) {
        onFrameTimeRef.current?.(frameCost);
      }
    }

    function requestSingleRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.08);
        lastTime = now;
        drawFrame(dt);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestSingleRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }
    requestRenderRef.current = requestSingleRender;

    function tick() {
      if (!shouldAnimate()) {
        frameId = 0;
        return;
      }
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;
      elapsed += dt;
      drawFrame(dt);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    const startOrStopLoop = () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      frameId = 0;
      if (shouldAnimate()) {
        lastTime = performance.now();
        tick();
      } else if (isVisible && isTabActive && !disposed) {
        requestSingleRender();
      }
    };

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries.some((entry) => entry.isIntersecting);
        startOrStopLoop();
      },
      { threshold: 0.05 },
    );
    intersectionObserver.observe(container);

    const onVisibilityChange = () => {
      isTabActive = !document.hidden;
      startOrStopLoop();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = Math.max(container.clientWidth, 240);
      const h = Math.max(container.clientHeight, 200);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (!shouldAnimate()) requestSingleRender();
    });
    resizeObserver.observe(container);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      onContextLostRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    // Draw first crisp frame immediately
    drawFrame(0.016);
    if (shouldAnimate()) {
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      container.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

      built.geometries.forEach((g) => g.dispose());
      palette.disposables.forEach((d) => d.dispose());
      envTarget?.dispose();
      renderer.dispose();
      // Proactively release WebGL context so mobile browsers never exhaust context slots during SPA navigation
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      paletteRef.current = null;
      sceneRef.current = null;
      lightsRef.current = null;
      requestRenderRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, tierConfig.tier, tierConfig.shadows, tierConfig.antialias, tierConfig.maxPixelRatio, tierConfig.idleAnimation, tierConfig.pointerParallax, isSoftwareGl, dataKey]);

  return (
    <div
      ref={mountRef}
      data-testid={`spatial-canvas-${kind}`}
      className="w-full h-full spatial-touch-safe"
      aria-hidden="true"
    />
  );
}
