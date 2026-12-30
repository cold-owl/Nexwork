/**
 * NOCTURNE — Lightweight stylized ground-skimming hover vehicle.
 *
 * One local-player visual rig. It has no independent physics body, renderer,
 * scene, identity, networking presence, or collision world.
 */

import * as THREE from 'three';
import { VEHICLE_MAX_SPEED_MPS } from '../../lib/nocturnePhysics';

export interface HoverVehicleUpdate {
  x: number;
  y: number;
  z: number;
  yaw: number;
  dtSec: number;
  speedMps: number;
  lateralSpeedMps: number;
  boost: boolean;
  reducedMotion: boolean;
}

export interface HoverVehicleRig {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  setBodyVisible(visible: boolean): void;
  setTransition(progress: number | null, direction: 'to-vehicle' | 'to-character' | null): void;
  update(input: HoverVehicleUpdate): void;
  dispose(): void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createHoverVehicle(): HoverVehicleRig {
  const root = new THREE.Group();
  root.name = 'local-player-hover-vehicle';

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'hover-vehicle-body-pivot';
  root.add(bodyPivot);

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const material = <T extends THREE.Material>(value: T): T => {
    materials.push(value);
    return value;
  };
  const geometry = <T extends THREE.BufferGeometry>(value: T): T => {
    geometries.push(value);
    return value;
  };

  const hullMat = material(new THREE.MeshToonMaterial({
    color: 0x30394b,
    emissive: 0x07111d,
    emissiveIntensity: 0.35,
  }));
  const edgeMat = material(new THREE.MeshToonMaterial({ color: 0x9baec4 }));
  const canopyMat = material(new THREE.MeshStandardMaterial({
    color: 0x10283a,
    emissive: 0x0a3348,
    emissiveIntensity: 0.42,
    roughness: 0.22,
    metalness: 0.62,
  }));
  const accentMat = material(new THREE.MeshToonMaterial({ color: 0x39c8d8 }));
  const glowMat = material(new THREE.MeshBasicMaterial({
    color: 0x5be9ff,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  }));
  const lampMat = material(new THREE.MeshBasicMaterial({ color: 0xc5f7ff }));
  const darkMat = material(new THREE.MeshToonMaterial({ color: 0x131d2c }));
  const thrusterMat = material(new THREE.MeshStandardMaterial({
    color: 0x1b4053,
    emissive: 0x19b8e4,
    emissiveIntensity: 0.75,
    roughness: 0.35,
    metalness: 0.5,
  }));

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D = bodyPivot,
    name?: string,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    if (name) mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Rounded central hull; the pointed nose cap and side planes create a clear
  // forward silhouette without a heavy imported model or texture dependency.
  const hullGeo = geometry(new THREE.CapsuleGeometry(0.52, 1.55, 4, 10));
  hullGeo.rotateX(Math.PI / 2);
  const hull = addMesh(hullGeo, hullMat, bodyPivot, 'vehicle-main-hull');
  hull.scale.set(1.28, 0.45, 1.08);
  hull.position.set(0, 0.50, -0.04);

  const noseGeo = geometry(new THREE.ConeGeometry(0.48, 1.08, 8, 1));
  noseGeo.rotateX(Math.PI / 2);
  const nose = addMesh(noseGeo, edgeMat, bodyPivot, 'vehicle-nose');
  nose.scale.set(1.0, 0.72, 1.0);
  nose.position.set(0, 0.49, 1.18);

  const lowerKeel = addMesh(
    geometry(new THREE.BoxGeometry(0.76, 0.12, 2.2)),
    darkMat,
    bodyPivot,
    'vehicle-lower-keel',
  );
  lowerKeel.position.set(0, 0.25, -0.02);

  const canopy = addMesh(
    geometry(new THREE.SphereGeometry(1, 12, 8)),
    canopyMat,
    bodyPivot,
    'vehicle-cockpit-canopy',
  );
  canopy.scale.set(0.52, 0.205, 0.70);
  canopy.position.set(0, 0.86, 0.10);

  const canopyRim = addMesh(
    geometry(new THREE.TorusGeometry(0.47, 0.026, 6, 16)),
    edgeMat,
    bodyPivot,
    'vehicle-canopy-rim',
  );
  canopyRim.scale.set(1, 0.48, 1.34);
  canopyRim.position.set(0, 0.86, 0.10);

  // Swept side blades / stabilizers give the vehicle a distinctive rear profile.
  for (const side of [-1, 1] as const) {
    const blade = addMesh(
      geometry(new THREE.BoxGeometry(0.12, 0.10, 1.10)),
      edgeMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-stabilizer' : 'vehicle-right-stabilizer',
    );
    blade.position.set(side * 0.78, 0.43, -0.42);
    blade.rotation.y = side * -0.11;

    const dorsalAccent = addMesh(
      geometry(new THREE.BoxGeometry(0.055, 0.035, 0.86)),
      accentMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-side-light' : 'vehicle-right-side-light',
    );
    dorsalAccent.position.set(side * 0.72, 0.49, -0.38);

    const nozzleGeo = geometry(new THREE.CylinderGeometry(0.16, 0.19, 0.42, 9, 1));
    nozzleGeo.rotateX(Math.PI / 2);
    const nozzle = addMesh(
      nozzleGeo,
      darkMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-thruster' : 'vehicle-right-thruster',
    );
    nozzle.position.set(side * 0.48, 0.43, -1.13);

    const ring = addMesh(
      geometry(new THREE.TorusGeometry(0.155, 0.032, 6, 12)),
      thrusterMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-thruster-ring' : 'vehicle-right-thruster-ring',
    );
    ring.position.set(side * 0.48, 0.43, -1.36);

    const core = addMesh(
      geometry(new THREE.CircleGeometry(0.105, 10)),
      glowMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-thruster-core' : 'vehicle-right-thruster-core',
    );
    core.position.set(side * 0.48, 0.43, -1.382);

    const headlamp = addMesh(
      geometry(new THREE.BoxGeometry(0.16, 0.055, 0.035)),
      lampMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-headlamp' : 'vehicle-right-headlamp',
    );
    headlamp.position.set(side * 0.31, 0.52, 1.78);

    // Compact repulsor pads remain above the ground; they are visual only.
    const pad = addMesh(
      geometry(new THREE.CylinderGeometry(0.19, 0.22, 0.10, 9)),
      darkMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-repulsor' : 'vehicle-right-repulsor',
    );
    pad.position.set(side * 0.50, 0.15, -0.63);
    const padGlow = addMesh(
      geometry(new THREE.TorusGeometry(0.18, 0.025, 5, 10)),
      glowMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-repulsor-glow' : 'vehicle-right-repulsor-glow',
    );
    padGlow.rotation.x = Math.PI / 2;
    padGlow.position.set(side * 0.50, 0.12, -0.63);
  }

  const dorsal = addMesh(
    geometry(new THREE.BoxGeometry(0.22, 0.10, 0.72)),
    darkMat,
    bodyPivot,
    'vehicle-dorsal-fin',
  );
  dorsal.position.set(0, 0.83, -0.70);
  dorsal.rotation.x = -0.12;

  const dorsalLight = addMesh(
    geometry(new THREE.BoxGeometry(0.045, 0.025, 0.56)),
    accentMat,
    bodyPivot,
    'vehicle-dorsal-light',
  );
  dorsalLight.position.set(0, 0.89, -0.69);

  const trailMat = material(new THREE.MeshBasicMaterial({
    color: 0x4bdcf4,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const trailGeo = geometry(new THREE.CylinderGeometry(0.12, 0.34, 1.25, 8, 1, true));
  trailGeo.rotateX(-Math.PI / 2);
  const trails: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const trail = addMesh(
      trailGeo,
      trailMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-energy-trail' : 'vehicle-right-energy-trail',
    );
    trail.position.set(side * 0.48, 0.43, -2.02);
    trail.visible = false;
    trail.castShadow = false;
    trail.receiveShadow = false;
    trails.push(trail);
  }

  // A small deterministic point cloud gives the transformation a visible energy
  // gather/scatter moment without a post-processing dependency or unbounded particles.
  const particleCount = 28;
  const particlePositions = new Float32Array(particleCount * 3);
  const particleGeo = geometry(new THREE.BufferGeometry());
  particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  // Frustum culling uses a conservative fixed bound; particles remain inside
  // this sphere throughout the transform, so no per-frame sphere recomputation.
  particleGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.78, 0), 2.0);
  const particleMat = material(new THREE.PointsMaterial({
    color: 0x74efff,
    size: 0.075,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  }));
  const energyFragments = new THREE.Points(particleGeo, particleMat);
  energyFragments.name = 'vehicle-transformation-energy-fragments';
  root.add(energyFragments);

  // Soft underside glow is a small translucent mesh, not a post-processing pass.
  const underglow = addMesh(
    geometry(new THREE.CircleGeometry(0.95, 18)),
    glowMat,
    bodyPivot,
    'vehicle-underglow',
  );
  underglow.rotation.x = -Math.PI / 2;
  underglow.scale.set(1, 1.7, 1);
  underglow.position.set(0, 0.06, -0.05);
  underglow.castShadow = false;
  underglow.receiveShadow = false;

  let elapsed = 0;
  let disposed = false;
  let transitionProgress: number | null = null;
  let transitionDirection: 'to-vehicle' | 'to-character' | null = null;
  let cameraAllowsBody = true;

  const syncBodyVisibility = () => {
    const transitionAllowsBody =
      transitionProgress === null || !transitionDirection
        ? true
        : transitionDirection === 'to-vehicle'
          ? transitionProgress >= 0.54
          : transitionProgress <= 0.46;
    bodyPivot.visible = cameraAllowsBody && transitionAllowsBody;
  };

  return {
    root,
    setVisible(visible) {
      root.visible = visible;
    },
    setBodyVisible(visible) {
      cameraAllowsBody = visible;
      syncBodyVisibility();
    },
    setTransition(progress, direction) {
      transitionProgress = progress === null ? null : clamp(progress, 0, 1);
      transitionDirection = direction;
      syncBodyVisibility();
      particleMat.opacity =
        transitionProgress === null || !transitionDirection
          ? 0
          : Math.sin(Math.PI * transitionProgress) * 0.92;
    },
    update(input) {
      if (disposed) return;
      const dt = Number.isFinite(input.dtSec) ? Math.max(0, Math.min(0.1, input.dtSec)) : 0;
      elapsed += input.reducedMotion ? 0 : dt;
      const speedRatio = clamp(Math.abs(input.speedMps) / VEHICLE_MAX_SPEED_MPS, 0, 1.25);
      const driftRatio = clamp(input.lateralSpeedMps / 10, -1, 1);

      root.position.set(input.x, input.y, input.z);
      root.rotation.y = input.yaw;
      bodyPivot.position.y = input.reducedMotion ? 0.44 : 0.44 + Math.sin(elapsed * 5.2) * 0.022;
      bodyPivot.rotation.z = input.reducedMotion ? 0 : -driftRatio * 0.18;
      bodyPivot.rotation.x = input.reducedMotion ? 0 : -speedRatio * 0.025;

      if (transitionProgress !== null && transitionDirection) {
        for (let i = 0; i < particleCount; i++) {
          const t = i / particleCount;
          const angle = t * Math.PI * 2 + (input.reducedMotion ? 0 : elapsed * (transitionDirection === 'to-vehicle' ? 2.8 : -2.8));
          const gather = transitionDirection === 'to-vehicle' ? 1 - transitionProgress : transitionProgress;
          const radius = 0.16 + gather * (0.78 + (i % 4) * 0.07);
          const offset = i * 3;
          particlePositions[offset] = Math.cos(angle) * radius;
          particlePositions[offset + 1] = 0.78 + Math.sin(angle * 1.7) * radius * 0.42;
          particlePositions[offset + 2] = Math.sin(angle) * radius * 1.1;
        }
        particleGeo.attributes.position.needsUpdate = true;
      }

      const trailActive = !input.reducedMotion && speedRatio > 0.10;
      for (const trail of trails) {
        trail.visible = trailActive;
        trail.scale.set(1, 1, 0.20 + speedRatio * 1.15 + (input.boost ? 0.45 : 0));
      }
      trailMat.opacity = trailActive ? 0.08 + speedRatio * 0.22 + (input.boost ? 0.12 : 0) : 0;
      thrusterMat.emissiveIntensity = 0.55 + speedRatio * 1.15 + (input.boost ? 0.65 : 0);
      glowMat.opacity = 0.42 + speedRatio * 0.40 + (input.boost ? 0.18 : 0);
      canopyMat.emissiveIntensity = 0.30 + speedRatio * 0.18;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      root.clear();
    },
  };
}
