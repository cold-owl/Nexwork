import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface HeroNetworkSceneProps {
  theme: 'dark' | 'light';
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function StaticNetworkFallback({ theme }: { theme: 'dark' | 'light' }) {
  const strokeMain = theme === 'dark' ? 'rgba(241,243,245,0.18)' : 'rgba(22,24,29,0.16)';
  const strokeAccent = theme === 'dark' ? '#5B8DEF' : '#2F5EBA';
  return (
    <div className="w-full h-full flex items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 600 500" className="w-full h-full max-w-[620px] opacity-80">
        <g fill="none" strokeWidth="1">
          <ellipse cx="310" cy="250" rx="190" ry="72" stroke={strokeMain} transform="rotate(-14 310 250)" />
          <ellipse cx="310" cy="250" rx="135" ry="135" stroke={strokeMain} strokeDasharray="4 6" />
          <line x1="170" y1="210" x2="295" y2="145" stroke={strokeAccent} strokeOpacity="0.65" />
          <line x1="295" y1="145" x2="435" y2="215" stroke={strokeMain} />
          <line x1="435" y1="215" x2="365" y2="335" stroke={strokeAccent} strokeOpacity="0.65" />
          <line x1="365" y1="335" x2="220" y2="310" stroke={strokeMain} />
          <line x1="220" y1="310" x2="170" y2="210" stroke={strokeMain} />
          <line x1="295" y1="145" x2="310" y2="250" stroke={strokeAccent} strokeOpacity="0.5" />
          <line x1="310" y1="250" x2="435" y2="215" stroke={strokeMain} />
          <line x1="310" y1="250" x2="220" y2="310" stroke={strokeMain} />
        </g>
        <g>
          <circle cx="310" cy="250" r="6" fill={strokeAccent} />
          <circle cx="295" cy="145" r="4" fill={strokeAccent} />
          <circle cx="435" cy="215" r="4" fill={strokeMain} />
          <circle cx="365" cy="335" r="4.5" fill={strokeAccent} />
          <circle cx="220" cy="310" r="3.5" fill={strokeMain} />
          <circle cx="170" cy="210" r="4" fill={strokeMain} />
        </g>
      </svg>
    </div>
  );
}

// Reusable math objects outside the animation loop (zero GC churn)
const _dummy = new THREE.Object3D();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export default function HeroNetworkScene({ theme }: HeroNetworkSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<'dark' | 'light'>(theme);
  const [fallback, setFallback] = useState(false);

  const materialsRef = useRef<{
    primaryNode: THREE.MeshStandardMaterial;
    accentNode: THREE.MeshStandardMaterial;
    ring: THREE.MeshStandardMaterial;
    strut: THREE.LineBasicMaterial;
    coreStrut: THREE.LineBasicMaterial;
    particles: THREE.PointsMaterial;
    scene: THREE.Scene;
    hemisphere: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    requestRender?: () => void;
  } | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    const refs = materialsRef.current;
    if (!refs) return;

    const isDark = theme === 'dark';
    refs.scene.fog = new THREE.FogExp2(isDark ? 0x101216 : 0xf6f5f2, 0.045);
    refs.primaryNode.color.setHex(isDark ? 0x9aa4b2 : 0x3b4454);
    refs.accentNode.color.setHex(isDark ? 0x5b8def : 0x2f5eba);
    refs.accentNode.emissive.setHex(isDark ? 0x284a8a : 0x17326b);
    refs.accentNode.emissiveIntensity = isDark ? 0.35 : 0.12;
    refs.ring.color.setHex(isDark ? 0x5e6776 : 0x6f7989);
    refs.strut.color.setHex(isDark ? 0x4b5563 : 0x8b95a5);
    refs.strut.opacity = isDark ? 0.38 : 0.34;
    refs.coreStrut.color.setHex(isDark ? 0x5b8def : 0x2f5eba);
    refs.coreStrut.opacity = isDark ? 0.52 : 0.42;
    refs.particles.color.setHex(isDark ? 0x94a3b8 : 0x546070);
    refs.particles.opacity = isDark ? 0.45 : 0.35;
    refs.hemisphere.intensity = isDark ? 0.9 : 1.15;
    refs.keyLight.intensity = isDark ? 1.8 : 1.6;
    refs.requestRender?.();
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallback(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isDarkInit = themeRef.current === 'dark';
    scene.fog = new THREE.FogExp2(isDarkInit ? 0x101216 : 0xf6f5f2, 0.045);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 80);
    camera.position.set(0.25, 0.55, 13.0);
    camera.lookAt(0, 0, 0);

    // Procedural studio environment for crisp anodized metal reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Three-point warm/cool studio lighting rig
    const hemisphere = new THREE.HemisphereLight(0xbcd0f0, 0x262b35, isDarkInit ? 0.9 : 1.15);
    scene.add(hemisphere);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, isDarkInit ? 1.8 : 1.6);
    keyLight.position.set(6, 7, 6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x5b8def, 1.1);
    rimLight.position.set(-7, -2, -5);
    scene.add(rimLight);

    const structureGroup = new THREE.Group();
    structureGroup.position.set(0.0, 0.1, 0);
    scene.add(structureGroup);

    // Materials with calibrated roughness/metalness contrast
    const ringMaterial = new THREE.MeshStandardMaterial({
      color: isDarkInit ? 0x5e6776 : 0x6f7989,
      metalness: 0.85,
      roughness: 0.34,
      transparent: true,
      opacity: 0.72,
    });

    const primaryNodeMaterial = new THREE.MeshStandardMaterial({
      color: isDarkInit ? 0x9aa4b2 : 0x3b4454,
      metalness: 0.7,
      roughness: 0.38,
    });

    const accentNodeMaterial = new THREE.MeshStandardMaterial({
      color: isDarkInit ? 0x5b8def : 0x2f5eba,
      metalness: 0.45,
      roughness: 0.25,
      emissive: isDarkInit ? 0x284a8a : 0x17326b,
      emissiveIntensity: isDarkInit ? 0.35 : 0.12,
    });

    // Architectural concentric calibration rings
    const outerRingGeo = new THREE.TorusGeometry(3.55, 0.014, 12, 96);
    const outerRing = new THREE.Mesh(outerRingGeo, ringMaterial);
    outerRing.rotation.x = Math.PI * 0.44;
    outerRing.rotation.y = -Math.PI * 0.12;
    structureGroup.add(outerRing);

    const innerRingGeo = new THREE.TorusGeometry(2.35, 0.012, 12, 80);
    const innerRing = new THREE.Mesh(innerRingGeo, ringMaterial);
    innerRing.rotation.x = Math.PI * 0.18;
    innerRing.rotation.z = Math.PI * 0.24;
    structureGroup.add(innerRing);

    // Composite central engineering core (multi-part architectural anchor)
    const coreGroup = new THREE.Group();
    const coreShellGeo = new THREE.OctahedronGeometry(0.42, 0);
    const coreShell = new THREE.Mesh(coreShellGeo, accentNodeMaterial);
    coreGroup.add(coreShell);

    const coreCollarGeo = new THREE.TorusGeometry(0.72, 0.018, 12, 48);
    const coreCollar = new THREE.Mesh(coreCollarGeo, ringMaterial);
    coreCollar.rotation.x = Math.PI / 2;
    coreGroup.add(coreCollar);

    const coreEdgesGeo = new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.95, 0));
    const coreStrutMat = new THREE.LineBasicMaterial({
      color: isDarkInit ? 0x5b8def : 0x2f5eba,
      transparent: true,
      opacity: isDarkInit ? 0.52 : 0.42,
    });
    const coreFrame = new THREE.LineSegments(coreEdgesGeo, coreStrutMat);
    coreGroup.add(coreFrame);
    structureGroup.add(coreGroup);

    // Deterministic node constellation on layered spherical shells
    const rand = seededRandom(202612);
    const nodeCount = 34;
    const nodePositions: THREE.Vector3[] = [];
    const accentIndices = new Set<number>([0, 4, 9, 14, 19, 24, 29]);

    for (let i = 0; i < nodeCount; i++) {
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const y = 1 - (i / (nodeCount - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i + rand() * 0.35;
      const shellRadius = i % 3 === 0 ? 1.85 + rand() * 0.4 : 2.95 + rand() * 0.7;
      nodePositions.push(
        new THREE.Vector3(
          Math.cos(theta) * radiusAtY * shellRadius,
          y * shellRadius * 0.78,
          Math.sin(theta) * radiusAtY * shellRadius,
        ),
      );
    }

    // Separate instanced meshes for neutral and accent nodes
    const neutralNodes = nodePositions.filter((_, idx) => !accentIndices.has(idx));
    const accentNodes = nodePositions.filter((_, idx) => accentIndices.has(idx));

    const nodeGeo = new THREE.OctahedronGeometry(0.085, 1);
    const neutralInstanced = new THREE.InstancedMesh(nodeGeo, primaryNodeMaterial, neutralNodes.length);
    neutralNodes.forEach((pos, i) => {
      const scale = 0.75 + rand() * 0.65;
      _dummy.position.copy(pos);
      _dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, 0);
      _dummy.scale.setScalar(scale);
      _dummy.updateMatrix();
      neutralInstanced.setMatrixAt(i, _dummy.matrix);
    });
    neutralInstanced.computeBoundingSphere();
    structureGroup.add(neutralInstanced);

    const accentNodeGeo = new THREE.IcosahedronGeometry(0.115, 0);
    const accentInstanced = new THREE.InstancedMesh(accentNodeGeo, accentNodeMaterial, accentNodes.length);
    accentNodes.forEach((pos, i) => {
      _dummy.position.copy(pos);
      _dummy.rotation.set(0.4, i * 0.5, 0);
      _dummy.scale.setScalar(0.95 + (i % 3) * 0.14);
      _dummy.updateMatrix();
      accentInstanced.setMatrixAt(i, _dummy.matrix);
    });
    accentInstanced.computeBoundingSphere();
    structureGroup.add(accentInstanced);

    // Connect nearby nodes with restrained engineering struts
    const neutralLineVerts: number[] = [];
    const accentLineVerts: number[] = [];
    for (let i = 0; i < nodePositions.length; i++) {
      _vA.copy(nodePositions[i]);
      if (accentIndices.has(i)) {
        accentLineVerts.push(0, 0, 0, _vA.x, _vA.y, _vA.z);
      }
      for (let j = i + 1; j < nodePositions.length; j++) {
        _vB.copy(nodePositions[j]);
        const dist = _vA.distanceTo(_vB);
        if (dist < 2.25) {
          if (accentIndices.has(i) || accentIndices.has(j)) {
            accentLineVerts.push(_vA.x, _vA.y, _vA.z, _vB.x, _vB.y, _vB.z);
          } else {
            neutralLineVerts.push(_vA.x, _vA.y, _vA.z, _vB.x, _vB.y, _vB.z);
          }
        }
      }
    }

    const strutGeo = new THREE.BufferGeometry();
    strutGeo.setAttribute('position', new THREE.Float32BufferAttribute(neutralLineVerts, 3));
    const strutMat = new THREE.LineBasicMaterial({
      color: isDarkInit ? 0x4b5563 : 0x8b95a5,
      transparent: true,
      opacity: isDarkInit ? 0.38 : 0.34,
    });
    structureGroup.add(new THREE.LineSegments(strutGeo, strutMat));

    const accentStrutGeo = new THREE.BufferGeometry();
    accentStrutGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentLineVerts, 3));
    structureGroup.add(new THREE.LineSegments(accentStrutGeo, coreStrutMat));

    // Restrained ambient particle field
    const particleCount = 120;
    const particlePositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const r = 3.8 + rand() * 3.4;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      particlePositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      particlePositions[i * 3 + 1] = r * Math.cos(phi) * 0.65;
      particlePositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: isDarkInit ? 0x94a3b8 : 0x546070,
      size: 0.042,
      transparent: true,
      opacity: isDarkInit ? 0.45 : 0.35,
      sizeAttenuation: true,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    structureGroup.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Pointer parallax target
    let targetPtrX = 0;
    let targetPtrY = 0;
    let currentPtrX = 0;
    let currentPtrY = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      targetPtrX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      targetPtrY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      if (reducedMotion) requestSingleRender();
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let elapsed = 0;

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
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 90);
        }
      };
      frameId = window.setTimeout(poll, 8);
    }

    function renderFrame(dt: number) {
      if (!reducedMotion) {
        elapsed += dt;
        structureGroup.rotation.y = elapsed * 0.085 + currentPtrX * 0.16;
        structureGroup.rotation.x = Math.sin(elapsed * 0.14) * 0.06 + currentPtrY * 0.1;
        coreGroup.rotation.y = -elapsed * 0.22;
        coreGroup.rotation.x = Math.sin(elapsed * 0.3) * 0.18;
        innerRing.rotation.z = Math.PI * 0.24 - elapsed * 0.05;
        particles.rotation.y = -elapsed * 0.025;
      }
      currentPtrX = THREE.MathUtils.damp(currentPtrX, targetPtrX, 3.2, dt);
      currentPtrY = THREE.MathUtils.damp(currentPtrY, targetPtrY, 3.2, dt);
      renderer.render(scene, camera);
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
        const dt = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;
        renderFrame(dt);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestSingleRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      renderFrame(dt);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    materialsRef.current = {
      primaryNode: primaryNodeMaterial,
      accentNode: accentNodeMaterial,
      ring: ringMaterial,
      strut: strutMat,
      coreStrut: coreStrutMat,
      particles: particleMat,
      scene,
      hemisphere,
      keyLight,
      requestRender: requestSingleRender,
    };

    const handleResize = () => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (reducedMotion || isSoftwareGl) requestSingleRender();
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setFallback(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    if (reducedMotion) {
      renderFrame(0.016);
    } else if (isSoftwareGl) {
      // On CPU WebGL, render one crisp frame immediately then pace gently
      renderFrame(0.016);
      afterDraw(tick);
    } else {
      tick();
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      outerRingGeo.dispose();
      innerRingGeo.dispose();
      coreShellGeo.dispose();
      coreCollarGeo.dispose();
      coreEdgesGeo.dispose();
      nodeGeo.dispose();
      accentNodeGeo.dispose();
      strutGeo.dispose();
      accentStrutGeo.dispose();
      particleGeo.dispose();
      ringMaterial.dispose();
      primaryNodeMaterial.dispose();
      accentNodeMaterial.dispose();
      strutMat.dispose();
      coreStrutMat.dispose();
      particleMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      materialsRef.current = null;
    };
  }, []);

  if (fallback) {
    return <StaticNetworkFallback theme={theme} />;
  }

  return (
    <div
      ref={containerRef}
      data-testid="hero-3d-canvas"
      className="w-full h-full relative"
      aria-hidden="true"
    />
  );
}
