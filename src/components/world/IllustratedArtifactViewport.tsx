import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTheme } from '../../app/ThemeContext';
import { useSpatial } from '../../app/SpatialContext';
import {
  ILLUSTRATED_PALETTES,
  dampValue,
  type ChamberArtifactSpec,
} from '../../lib/illustratedSpatialSystem';
import { createIllustratedMaterialKit } from './illustratedMaterials';
import { buildIllustratedArtifact, type BuiltIllustratedArtifact } from './illustratedArtifacts3d';
import { IllustratedSketchEmblem } from './IllustratedSketchEmblem';
import { disposeObject3D } from './engine/disposal';

export interface IllustratedArtifactViewportProps {
  spec: ChamberArtifactSpec;
  size?: number;
  className?: string;
  interactive?: boolean;
  label?: string;
}

/**
 * Interactive 2.5D illustrated WebGL viewport mounting ONE lightweight
 * transparent cel-shaded + ink-outlined 3D artifact directly inside the HUD.
 *
 * - Shares palette lighting & ink outlines with surrounding 2D sketchbook panels.
 * - Supports pointer hover lift, spring tilt parallax, and drag-to-orbit inspection.
 * - Uses WebGL2 FenceSync `afterDraw()` pacing on software WebGL (SwiftShader)
 *   so frames stay responsive and never starve the browser thread.
 * - Falls back cleanly to a hand-sketched SVG emblem if WebGL is unavailable/lost.
 */
export function IllustratedArtifactViewport({
  spec,
  size = 204,
  className = '',
  interactive = true,
  label,
}: IllustratedArtifactViewportProps) {
  const { theme } = useTheme();
  const { capabilities, tierConfig } = useSpatial();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  const specRef = useRef(spec);
  specRef.current = spec;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const reducedRef = useRef(capabilities.reducedMotion);
  reducedRef.current = capabilities.reducedMotion;
  const swRef = useRef(capabilities.isSoftwareGl);
  swRef.current = capabilities.isSoftwareGl;

  // Rebuild hook trigger when spec kind or theme changes
  const rebuildFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!tierConfig.useWebGL) {
      setFallback(true);
      return;
    }
    setFallback(false);
    const container = mountRef.current;
    if (!container) return;

    const isSw = swRef.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSw,
        powerPreference: isSw ? 'default' : 'high-performance',
      });
    } catch {
      setFallback(true);
      return;
    }

    const dpr = isSw ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(size, size, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'pan-y';
    renderer.domElement.setAttribute('data-testid', 'illustrated-3d-artifact-canvas');
    renderer.domElement.setAttribute('data-artifact-kind', specRef.current.artifactKind);

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);

    // Three-point warm-key / cool-fill / warm-rim toon illumination
    const hemi = new THREE.HemisphereLight(0xdce7ff, 0x524b6b, 0.92);
    const keyLight = new THREE.DirectionalLight(0xfff3d8, 2.05);
    keyLight.position.set(3.4, 5.2, 4.2);
    const rimLight = new THREE.DirectionalLight(0xffd29d, 0.85);
    rimLight.position.set(-3.6, 2.8, -3.5);
    scene.add(hemi, keyLight, rimLight);

    let kit = createIllustratedMaterialKit(themeRef.current);
    let activeArtifact: BuiltIllustratedArtifact | null = null;

    const applyLights = (mode: 'light' | 'dark') => {
      const pal = ILLUSTRATED_PALETTES[mode];
      keyLight.color.setHex(pal.keyLightHexInt);
      hemi.color.setHex(pal.fillLightHexInt);
      rimLight.color.setHex(pal.rimLightHexInt);
      hemi.intensity = mode === 'dark' ? 0.98 : 0.92;
      keyLight.intensity = mode === 'dark' ? 2.2 : 1.95;
    };

    const mountArtifact = () => {
      if (activeArtifact) {
        scene.remove(activeArtifact.root);
        disposeObject3D(activeArtifact.root);
        activeArtifact = null;
      }
      kit.dispose();
      kit = createIllustratedMaterialKit(themeRef.current);
      applyLights(themeRef.current);

      const s = specRef.current;
      activeArtifact = buildIllustratedArtifact(s.artifactKind, kit, s);
      activeArtifact.root.position.y = -0.82 + s.framePopY;
      scene.add(activeArtifact.root);

      camera.position.set(0, s.cameraElevation, s.cameraDistance);
      camera.lookAt(0, 0.2, 0);
      renderer.domElement.setAttribute('data-artifact-kind', s.artifactKind);
    };

    mountArtifact();
    rebuildFnRef.current = mountArtifact;

    // Interactive pointer hover + drag-to-orbit state (zero React setState inside rAF!)
    let pointerX = 0;
    let pointerY = 0;
    let smoothPX = 0;
    let smoothPY = 0;
    let hovered = false;
    let hoverBoost = 0;
    let dragActive = false;
    let lastClientX = 0;
    let dragYaw = 0;
    let userYawTarget = -0.32;

    const onPointerEnter = () => {
      hovered = true;
      scheduleRender();
    };
    const onPointerLeave = () => {
      hovered = false;
      dragActive = false;
      pointerX = 0;
      pointerY = 0;
      scheduleRender();
    };
    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      }
      if (dragActive) {
        const dx = e.clientX - lastClientX;
        lastClientX = e.clientX;
        userYawTarget += dx * 0.015;
      }
      scheduleRender();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!interactive) return;
      dragActive = true;
      lastClientX = e.clientX;
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events without pointer capture
      }
    };
    const onPointerUp = () => {
      dragActive = false;
    };
    const onContextLost = (e: Event) => {
      e.preventDefault();
      glLost = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
    };
    const onContextRestored = () => {
      if (disposed) return;
      glLost = false;
      setFallback(false);
      renderer.setSize(size, size, false);
      mountArtifact();
      swRenderedFrames = 0;
      scheduleRender();
    };

    renderer.domElement.addEventListener('pointerenter', onPointerEnter);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const gl2 = renderer.getContext() as WebGL2RenderingContext;
    const supportsFence = typeof gl2.fenceSync === 'function' && isSw;

    let disposed = false;
    let glLost = false;
    let rafId = 0;
    let timerId = 0;
    let lastTs = performance.now();
    let elapsedSec = 0;
    let swRenderedFrames = 0;

    const afterDraw = (next: (nextNow: number) => void) => {
      if (disposed) return;
      if (!supportsFence) {
        rafId = requestAnimationFrame(next);
        return;
      }
      const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        timerId = window.setTimeout(() => next(performance.now()), 48);
        return;
      }
      gl2.flush();
      const poll = () => {
        if (disposed || glLost || (typeof gl2.isContextLost === 'function' && gl2.isContextLost())) {
          try {
            gl2.deleteSync(sync);
          } catch {
            // Context already lost
          }
          return;
        }
        const status = gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
        if (status === gl2.SIGNALED || status === null) {
          gl2.deleteSync(sync);
          timerId = window.setTimeout(() => next(performance.now()), 42);
        } else {
          timerId = window.setTimeout(poll, 14);
        }
      };
      timerId = window.setTimeout(poll, 12);
    };

    const drawFrame = (now: number) => {
      if (disposed || glLost) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reduced = reducedRef.current;
      const s = specRef.current;
      if (!reduced) elapsedSec += dt;

      smoothPX = dampValue(smoothPX, reduced ? 0 : pointerX, 8, dt);
      smoothPY = dampValue(smoothPY, reduced ? 0 : pointerY, 8, dt);
      hoverBoost = dampValue(hoverBoost, hovered ? 1 : 0, 10, dt);

      if (!dragActive && !reduced) {
        userYawTarget += dt * s.idleSpinSpeed;
      }
      dragYaw = dampValue(dragYaw, userYawTarget, 9, dt);

      if (activeArtifact) {
        activeArtifact.animate(elapsedSec, reduced ? 0 : hoverBoost);
        activeArtifact.root.rotation.y = dragYaw + smoothPX * 0.28;
        activeArtifact.root.rotation.x = smoothPY * 0.14;
      }

      camera.position.set(
        smoothPX * 0.22,
        s.cameraElevation - smoothPY * 0.16,
        s.cameraDistance,
      );
      camera.lookAt(0, 0.2, 0);

      renderer.render(scene, camera);
      swRenderedFrames += 1;

      // On software WebGL, stop auto-looping after initial frames unless user hovers/drags
      if (isSw && !hovered && !dragActive && swRenderedFrames >= 3) {
        rafId = 0;
        return;
      }
      if (reduced && !hovered && !dragActive && swRenderedFrames >= 1) {
        rafId = 0;
        return;
      }
      afterDraw((nextNow) => drawFrame(nextNow));
    };

    const scheduleRender = () => {
      if (disposed || glLost) return;
      if (rafId || timerId) return;
      lastTs = performance.now();
      rafId = requestAnimationFrame((now) => {
        rafId = 0;
        drawFrame(now);
      });
    };

    // Initial render
    drawFrame(performance.now());

    return () => {
      disposed = true;
      rebuildFnRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      renderer.domElement.removeEventListener('pointerenter', onPointerEnter);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (activeArtifact) {
        scene.remove(activeArtifact.root);
        disposeObject3D(activeArtifact.root);
        activeArtifact = null;
      }
      kit.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, [interactive, size, tierConfig.useWebGL]);

  // Swap artifact cleanly inside the single existing WebGLRenderer when chamber or theme updates
  useEffect(() => {
    if (rebuildFnRef.current) {
      rebuildFnRef.current();
    }
  }, [spec.artifactKind, theme]);

  if (fallback) {
    return (
      <div
        className={`flex items-center justify-center ${className}`}
        style={{ width: size, height: size }}
        aria-label={label ?? spec.title}
      >
        <div
          className="w-4/5 h-4/5 flex items-center justify-center"
          style={{ color: spec.primaryColorHex }}
        >
          <IllustratedSketchEmblem
            kind={spec.artifactKind}
            color={spec.primaryColorHex}
            secondary={spec.secondaryColorHex}
            className="w-3/5 h-3/5"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role="img"
      aria-label={label ?? `${spec.title} interactive 3D illustration`}
      className={`select-none ${interactive ? 'cursor-grab active:cursor-grabbing' : ''} ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

export default IllustratedArtifactViewport;
