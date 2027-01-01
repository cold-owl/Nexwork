/**
 * NOCTURNE — Stylized futuristic ground-skimming hover coupe.
 *
 * One local-player visual rig. It has no independent physics body, renderer,
 * scene, identity, networking presence, or collision world.
 */

import * as THREE from 'three';
import { VEHICLE_BOOST_SPEED_MPS, VEHICLE_MAX_SPEED_MPS } from '../../lib/nocturnePhysics';
import {
  DEFAULT_VEHICLE_APPEARANCE,
  sanitizeVehicleAppearance,
  type VehicleAppearance,
} from '../../lib/nocturneCustomization';

export interface HoverVehicleUpdate {
  x: number;
  y: number;
  z: number;
  yaw: number;
  dtSec: number;
  speedMps: number;
  lateralSpeedMps: number;
  boost: boolean;
  braking?: boolean;
  reversing?: boolean;
  reducedMotion: boolean;
  /** Opt-in visual speed treatment; defaults on when omitted. */
  speedEffectsEnabled?: boolean;
}

export interface HoverVehicleDebugState {
  visible: boolean;
  bodyVisible: boolean;
  cockpitVisible: boolean;
  firstPersonMode: boolean;
  transitionProgress: number | null;
  transitionDirection: 'to-vehicle' | 'to-character' | null;
}

export interface HoverVehicleRig {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  setBodyVisible(visible: boolean): void;
  setFirstPersonMode(enabled: boolean): void;
  setTransition(progress: number | null, direction: 'to-vehicle' | 'to-character' | null): void;
  setAppearance(appearance: Partial<VehicleAppearance>): void;
  getAppearance(): VehicleAppearance;
  getDebugState(): HoverVehicleDebugState;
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

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'vehicle-fp-cockpit';
  cockpitGroup.visible = false;
  root.add(cockpitGroup);

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const textures: THREE.Texture[] = [];
  const material = <T extends THREE.Material>(value: T): T => {
    materials.push(value);
    return value;
  };
  const geometry = <T extends THREE.BufferGeometry>(value: T): T => {
    geometries.push(value);
    return value;
  };

  // Clearcoated aerospace PBR materials (no toon ramp or heavy ink shading)
  const hullMat = material(new THREE.MeshPhysicalMaterial({
    color: 0x1e2c42,
    metalness: 0.78,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  }));
  const trimMat = material(new THREE.MeshStandardMaterial({
    color: 0xc2d0e0,
    metalness: 0.88,
    roughness: 0.22,
    envMapIntensity: 1.35,
  }));
  const darkMat = material(new THREE.MeshStandardMaterial({
    color: 0x121926,
    metalness: 0.45,
    roughness: 0.48,
  }));
  const canopyMat = material(new THREE.MeshPhysicalMaterial({
    color: 0x0d2842,
    metalness: 0.12,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.52,
    envMapIntensity: 1.65,
    emissive: 0x0e3d59,
    emissiveIntensity: 0.18,
  }));
  const accentMat = material(new THREE.MeshStandardMaterial({
    color: 0x38c8f0,
    emissive: 0x22c8eb,
    emissiveIntensity: 0.46,
    metalness: 0.25,
    roughness: 0.18,
  }));
  const glowMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  }));
  const boostGlowMat = material(new THREE.MeshBasicMaterial({
    color: 0x7ec8d4,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  }));
  const lampMat = material(new THREE.MeshBasicMaterial({ color: 0xeef6ff }));
  const tailMat = material(new THREE.MeshBasicMaterial({ color: 0xc9425a }));
  const thrusterMat = material(new THREE.MeshStandardMaterial({
    color: 0x28c2eb,
    emissive: 0x38d6f5,
    emissiveIntensity: 0.62,
    metalness: 0.35,
    roughness: 0.2,
  }));
  const beamMat = material(new THREE.MeshBasicMaterial({
    color: 0xdff2f5,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  const speedBarMat = material(new THREE.MeshBasicMaterial({ color: 0x5ad0de }));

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

  // Sculpted futuristic side-profile fuselage extruded laterally (X), rotated so +Z is forward.
  const chassisProfile = new THREE.Shape();
  chassisProfile.moveTo(-1.08, 0.24); // rear diffuser bottom
  chassisProfile.lineTo(1.42, 0.20);  // front splitter bottom
  chassisProfile.lineTo(1.88, 0.30);  // sharp front nose tip (+Z)
  chassisProfile.lineTo(1.68, 0.45);  // front hood bevel
  chassisProfile.lineTo(0.72, 0.58);  // windshield base
  chassisProfile.lineTo(-0.52, 0.60); // cabin beltline
  chassisProfile.lineTo(-1.14, 0.52); // rear deck tail (seats rear tail lightbar flush)
  chassisProfile.lineTo(-1.18, 0.34); // rear thruster transom (exposes twin nozzles)
  chassisProfile.closePath();

  const hullGeo = geometry(new THREE.ExtrudeGeometry(chassisProfile, {
    depth: 0.96,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
    curveSegments: 4,
  }));
  hullGeo.center();
  // Rotate profile X→+Z so nose faces +Z, width spans ±X.
  hullGeo.rotateY(-Math.PI / 2);
  const hull = addMesh(hullGeo, hullMat, bodyPivot, 'vehicle-main-hull');
  hull.position.set(0, 0.38, 0.30);

  // Lower splitter / carbon-slate keel anchoring the chassis above the hover cushion.
  const lowerKeel = addMesh(
    geometry(new THREE.BoxGeometry(1.12, 0.10, 2.75)),
    darkMat,
    bodyPivot,
    'vehicle-lower-keel',
  );
  lowerKeel.position.set(0, 0.19, 0.24);

  const frontSplitter = addMesh(
    geometry(new THREE.BoxGeometry(1.36, 0.05, 0.42)),
    darkMat,
    bodyPivot,
    'vehicle-front-splitter',
  );
  frontSplitter.position.set(0, 0.18, 1.72);

  // Sculpted fastback glass cockpit canopy with crisp brushed-metal arch frame.
  const canopyProfile = new THREE.Shape();
  canopyProfile.moveTo(-0.88, 0.0);
  canopyProfile.lineTo(0.78, 0.0);
  canopyProfile.lineTo(0.18, 0.34);
  canopyProfile.lineTo(-0.54, 0.30);
  canopyProfile.closePath();
  const canopyGeo = geometry(new THREE.ExtrudeGeometry(canopyProfile, {
    depth: 0.72,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.04,
    bevelSegments: 2,
  }));
  canopyGeo.center();
  canopyGeo.rotateY(-Math.PI / 2);
  const canopy = addMesh(canopyGeo, canopyMat, bodyPivot, 'vehicle-cockpit-canopy');
  canopy.position.set(0, 0.72, -0.02);

  const canopySpine = addMesh(
    geometry(new THREE.BoxGeometry(0.10, 0.045, 0.96)),
    trimMat,
    bodyPivot,
    'vehicle-canopy-spine',
  );
  canopySpine.position.set(0, 0.89, -0.18);
  canopySpine.rotation.x = -0.08;

  const frontHoodCrease = addMesh(
    geometry(new THREE.BoxGeometry(0.32, 0.035, 0.94)),
    trimMat,
    bodyPivot,
    'vehicle-hood-ridge',
  );
  frontHoodCrease.position.set(0, 0.56, 1.18);
  frontHoodCrease.rotation.x = 0.16;

  // Cosmetic decal & propulsion accents (zero change to authoritative collision box)
  const decalCenter = addMesh(
    geometry(new THREE.BoxGeometry(0.18, 0.025, 1.38)),
    accentMat,
    bodyPivot,
    'vehicle-decal-center',
  );
  decalCenter.position.set(0, 0.59, 0.96);
  decalCenter.rotation.x = 0.14;

  const decalChevronL = addMesh(
    geometry(new THREE.BoxGeometry(0.36, 0.025, 0.14)),
    accentMat,
    bodyPivot,
    'vehicle-decal-chevron-l',
  );
  decalChevronL.position.set(-0.24, 0.58, 1.05);
  decalChevronL.rotation.y = 0.48;
  decalChevronL.rotation.x = 0.12;

  const decalChevronR = addMesh(
    geometry(new THREE.BoxGeometry(0.36, 0.025, 0.14)),
    accentMat,
    bodyPivot,
    'vehicle-decal-chevron-r',
  );
  decalChevronR.position.set(0.24, 0.58, 1.05);
  decalChevronR.rotation.y = -0.48;
  decalChevronR.rotation.x = 0.12;

  const decalSideBandL = addMesh(
    geometry(new THREE.BoxGeometry(0.03, 0.055, 1.92)),
    accentMat,
    bodyPivot,
    'vehicle-decal-side-l',
  );
  decalSideBandL.position.set(-0.56, 0.40, 0.24);

  const decalSideBandR = addMesh(
    geometry(new THREE.BoxGeometry(0.03, 0.055, 1.92)),
    accentMat,
    bodyPivot,
    'vehicle-decal-side-r',
  );
  decalSideBandR.position.set(0.56, 0.40, 0.24);

  const propulsionFinL = addMesh(
    geometry(new THREE.BoxGeometry(0.06, 0.30, 0.62)),
    trimMat,
    bodyPivot,
    'vehicle-propulsion-fin-l',
  );
  propulsionFinL.position.set(-0.54, 0.66, -0.78);
  propulsionFinL.rotation.z = 0.24;

  const propulsionFinR = addMesh(
    geometry(new THREE.BoxGeometry(0.06, 0.30, 0.62)),
    trimMat,
    bodyPivot,
    'vehicle-propulsion-fin-r',
  );
  propulsionFinR.position.set(0.54, 0.66, -0.78);
  propulsionFinR.rotation.z = -0.24;

  const quadVaneGroup = new THREE.Group();
  quadVaneGroup.name = 'vehicle-quad-vanes';
  for (const sx of [-1, 1]) {
    const vane = addMesh(
      geometry(new THREE.BoxGeometry(0.18, 0.04, 0.46)),
      accentMat,
      quadVaneGroup,
      `vehicle-vane-${sx > 0 ? 'r' : 'l'}`,
    );
    vane.position.set(sx * 0.64, 0.24, -0.68);
  }
  bodyPivot.add(quadVaneGroup);

  let currentAppearance: VehicleAppearance = { ...DEFAULT_VEHICLE_APPEARANCE };
  const applyVehicleAppearance = (next: VehicleAppearance): void => {
    currentAppearance = next;
    hullMat.color.setHex(next.bodyColorHex);
    trimMat.color.setHex(next.trimColorHex);
    canopyMat.color.setHex(next.canopyTintHex);
    canopyMat.emissive.setHex(next.canopyTintHex);
    accentMat.color.setHex(next.emissiveColorHex);
    accentMat.emissive.setHex(next.emissiveColorHex);
    thrusterMat.color.setHex(next.emissiveColorHex);
    thrusterMat.emissive.setHex(next.emissiveColorHex);
    glowMat.color.setHex(next.underglowColorHex);
    boostGlowMat.color.setHex(next.underglowColorHex);

    decalCenter.visible = next.decalStyle === 'center-stripe';
    decalChevronL.visible = next.decalStyle === 'chevron';
    decalChevronR.visible = next.decalStyle === 'chevron';
    decalSideBandL.visible = next.decalStyle === 'side-band';
    decalSideBandR.visible = next.decalStyle === 'side-band';

    propulsionFinL.visible = next.propulsionStyle === 'vector-fin';
    propulsionFinR.visible = next.propulsionStyle === 'vector-fin';
    quadVaneGroup.visible = next.propulsionStyle === 'quad-vane';
  };
  applyVehicleAppearance(currentAppearance);

  // Front full-width DRL lightbar + recessed headlamps (+Z nose).
  const frontLightbar = addMesh(
    geometry(new THREE.BoxGeometry(1.12, 0.04, 0.05)),
    lampMat,
    bodyPivot,
    'vehicle-front-lightbar',
  );
  frontLightbar.position.set(0, 0.34, 1.94);

  // Rear full-width brake/tail lightbar (-Z stern).
  const rearTailBar = addMesh(
    geometry(new THREE.BoxGeometry(1.22, 0.045, 0.04)),
    tailMat,
    bodyPivot,
    'vehicle-rear-lightbar',
  );
  rearTailBar.position.set(0, 0.50, -1.32);

  // Sleek low rear spoiler wing mounted on twin pylons for instant front/rear read.
  const spoilerBlade = addMesh(
    geometry(new THREE.BoxGeometry(1.66, 0.048, 0.30)),
    trimMat,
    bodyPivot,
    'vehicle-rear-spoiler',
  );
  spoilerBlade.position.set(0, 0.78, -1.26);
  spoilerBlade.rotation.x = -0.09;

  // Flanking aerodynamic side pontoons, intake lights, stabilizers, thrusters, and 4 corner repulsors.
  for (const side of [-1, 1] as const) {
    const sideLabel = side < 0 ? 'left' : 'right';

    // Wide sculpted pontoon pod framing the waist & rear haunches.
    const pontoon = addMesh(
      geometry(new THREE.BoxGeometry(0.34, 0.24, 2.38)),
      trimMat,
      bodyPivot,
      `vehicle-${sideLabel}-pontoon`,
    );
    pontoon.position.set(side * 0.72, 0.33, -0.06);

    const pontoonTop = addMesh(
      geometry(new THREE.BoxGeometry(0.32, 0.07, 1.72)),
      hullMat,
      bodyPivot,
      `vehicle-${sideLabel}-pontoon-cap`,
    );
    pontoonTop.position.set(side * 0.71, 0.47, -0.22);

    const intakeLip = addMesh(
      geometry(new THREE.BoxGeometry(0.24, 0.09, 0.06)),
      accentMat,
      bodyPivot,
      `vehicle-${sideLabel}-intake-light`,
    );
    intakeLip.position.set(side * 0.72, 0.34, 1.14);

    const winglet = addMesh(
      geometry(new THREE.BoxGeometry(0.06, 0.26, 0.54)),
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-spoiler-pylon`,
    );
    winglet.position.set(side * 0.62, 0.64, -1.18);
    winglet.rotation.x = 0.26;

    const sideLight = addMesh(
      geometry(new THREE.BoxGeometry(0.04, 0.032, 1.24)),
      accentMat,
      bodyPivot,
      `vehicle-${sideLabel}-side-light`,
    );
    sideLight.position.set(side * 0.90, 0.34, -0.08);

    // Swept horizontal stabilizer fin.
    const blade = addMesh(
      geometry(new THREE.BoxGeometry(0.18, 0.06, 0.96)),
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-stabilizer`,
    );
    blade.position.set(side * 0.92, 0.38, -0.78);
    blade.rotation.y = side * -0.14;

    // Rear vector-thrust nacelle + glowing plasma core (facing -Z rear).
    const nozzleGeo = geometry(new THREE.CylinderGeometry(0.165, 0.195, 0.44, 12, 1));
    nozzleGeo.rotateX(Math.PI / 2);
    const nozzle = addMesh(
      nozzleGeo,
      darkMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster`,
    );
    nozzle.position.set(side * 0.48, 0.40, -1.14);

    const ring = addMesh(
      geometry(new THREE.TorusGeometry(0.16, 0.032, 8, 16)),
      thrusterMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster-ring`,
    );
    ring.position.set(side * 0.48, 0.40, -1.36);

    const core = addMesh(
      geometry(new THREE.CircleGeometry(0.11, 12)),
      boostGlowMat,
      bodyPivot,
      `vehicle-${sideLabel}-thruster-core`,
    );
    // Face rear (-Z) so the glowing core is visible from the chase camera instead of backface-culled.
    core.rotation.y = Math.PI;
    core.position.set(side * 0.48, 0.40, -1.382);

    // Recessed forward headlamp lens (+Z).
    const headlamp = addMesh(
      geometry(new THREE.BoxGeometry(0.24, 0.065, 0.045)),
      lampMat,
      bodyPivot,
      `vehicle-${sideLabel}-headlamp`,
    );
    headlamp.position.set(side * 0.56, 0.35, 1.88);

    // Four corner hover-repulsor pads (front + rear) visibly generating lift.
    for (const zOff of [0.88, -0.82] as const) {
      const tag = zOff > 0 ? 'front' : 'rear';
      const pad = addMesh(
        geometry(new THREE.CylinderGeometry(0.18, 0.21, 0.12, 12)),
        darkMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor`,
      );
      pad.position.set(side * 0.72, 0.16, zOff);

      const padGlow = addMesh(
        geometry(new THREE.TorusGeometry(0.165, 0.024, 6, 12)),
        glowMat,
        bodyPivot,
        `vehicle-${sideLabel}-${tag}-repulsor-glow`,
      );
      padGlow.rotation.x = Math.PI / 2;
      padGlow.position.set(side * 0.72, 0.095, zOff);
    }
  }

  // Subtle tapered dorsal shark-fin stabilizer along rear spine.
  const dorsal = addMesh(
    geometry(new THREE.BoxGeometry(0.09, 0.18, 0.64)),
    darkMat,
    bodyPivot,
    'vehicle-dorsal-fin',
  );
  dorsal.position.set(0, 0.74, -0.82);
  dorsal.rotation.x = -0.22;

  const dorsalLight = addMesh(
    geometry(new THREE.BoxGeometry(0.04, 0.03, 0.52)),
    accentMat,
    bodyPivot,
    'vehicle-dorsal-light',
  );
  dorsalLight.position.set(0, 0.83, -0.80);

  // Soft forward ground light wash cones (zero extra dynamic PointLights).
  const beamGeo = geometry(new THREE.PlaneGeometry(1.15, 4.2));
  beamGeo.rotateX(-Math.PI / 2);
  const headlightWash = addMesh(beamGeo, beamMat, root, 'vehicle-headlight-wash');
  headlightWash.position.set(0, 0.045, 3.85);
  headlightWash.castShadow = false;
  headlightWash.receiveShadow = false;

  // Nozzle-anchored tapered energy trails pointing straight aft into -Z.
  const trailMat = material(new THREE.MeshBasicMaterial({
    color: 0x5ad0de,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const trailGeo = geometry(new THREE.CylinderGeometry(0.135, 0.045, 1.25, 10, 1, true));
  trailGeo.rotateX(Math.PI / 2);
  trailGeo.translate(0, 0, -0.625);
  const trails: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const trail = addMesh(
      trailGeo,
      trailMat,
      bodyPivot,
      side < 0 ? 'vehicle-left-energy-trail' : 'vehicle-right-energy-trail',
    );
    trail.position.set(side * 0.48, 0.40, -1.36);
    trail.visible = false;
    trail.castShadow = false;
    trail.receiveShadow = false;
    trails.push(trail);
  }

  // Dedicated first-person cockpit view rig (hood nose, A-pillars, dash cowl, live speed bar).
  // Eye sits near (0, 1.18, 0) looking forward along +Z.
  const fpHood = addMesh(
    geometry(new THREE.BoxGeometry(1.16, 0.10, 1.28)),
    hullMat,
    cockpitGroup,
    'vehicle-cockpit-hood',
  );
  fpHood.position.set(0, 0.68, 1.26);
  fpHood.rotation.x = 0.12;
  fpHood.castShadow = false;

  const fpHoodCrease = addMesh(
    geometry(new THREE.BoxGeometry(0.24, 0.03, 1.12)),
    trimMat,
    cockpitGroup,
    'vehicle-cockpit-hood-ridge',
  );
  fpHoodCrease.position.set(0, 0.74, 1.24);
  fpHoodCrease.rotation.x = 0.12;
  fpHoodCrease.castShadow = false;

  const fpDashCowl = addMesh(
    geometry(new THREE.BoxGeometry(1.26, 0.14, 0.40)),
    darkMat,
    cockpitGroup,
    'vehicle-cockpit-dash',
  );
  fpDashCowl.position.set(0, 0.80, 0.72);
  fpDashCowl.castShadow = false;

  const fpSpeedTrack = addMesh(
    geometry(new THREE.BoxGeometry(0.68, 0.018, 0.03)),
    darkMat,
    cockpitGroup,
    'vehicle-cockpit-speed-track',
  );
  fpSpeedTrack.position.set(0, 0.875, 0.60);
  fpSpeedTrack.castShadow = false;

  const fpSpeedBar = addMesh(
    geometry(new THREE.BoxGeometry(0.64, 0.014, 0.024)),
    speedBarMat,
    cockpitGroup,
    'vehicle-cockpit-speed-bar',
  );
  fpSpeedBar.position.set(0, 0.878, 0.592);
  fpSpeedBar.scale.set(0.05, 1, 1);
  fpSpeedBar.castShadow = false;

  for (const side of [-1, 1] as const) {
    const label = side < 0 ? 'left' : 'right';
    const pillar = addMesh(
      geometry(new THREE.BoxGeometry(0.045, 0.68, 0.06)),
      darkMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-pillar`,
    );
    pillar.position.set(side * 0.58, 1.14, 0.66);
    pillar.rotation.z = side * 0.22;
    pillar.rotation.x = -0.36;
    pillar.castShadow = false;

    const fender = addMesh(
      geometry(new THREE.BoxGeometry(0.26, 0.08, 0.86)),
      trimMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-fender`,
    );
    fender.position.set(side * 0.68, 0.73, 1.18);
    fender.rotation.x = 0.09;
    fender.castShadow = false;

    const fenderGlow = addMesh(
      geometry(new THREE.BoxGeometry(0.04, 0.025, 0.56)),
      accentMat,
      cockpitGroup,
      `vehicle-cockpit-${label}-fender-light`,
    );
    fenderGlow.position.set(side * 0.70, 0.775, 1.32);
    fenderGlow.rotation.x = 0.09;
    fenderGlow.castShadow = false;
  }

  // Deterministic transformation energy cloud (zero post-processing dependencies).
  const particleCount = 28;
  const particlePositions = new Float32Array(particleCount * 3);
  const particleGeo = geometry(new THREE.BufferGeometry());
  particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  particleGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.78, 0), 2.2);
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

  // Grounded soft hover underglow cushion on root (stays near ground, y = 0.05).
  const underglow = addMesh(
    geometry(new THREE.CircleGeometry(1.02, 20)),
    glowMat,
    root,
    'vehicle-underglow',
  );
  underglow.rotation.x = -Math.PI / 2;
  underglow.scale.set(1.05, 1.85, 1);
  underglow.position.set(0, 0.05, 0.05);
  underglow.castShadow = false;
  underglow.receiveShadow = false;

  // Two low-cost translucent hull/canopy echoes create a restrained directional
  // speed smear without full-screen post-processing or extra render targets.
  const speedGhostNearMat = material(new THREE.MeshBasicMaterial({
    color: 0x83eaff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const speedGhostFarMat = material(new THREE.MeshBasicMaterial({
    color: 0x83eaff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const createSpeedAfterimage = (name: string, ghostMaterial: THREE.Material) => {
    const group = new THREE.Group();
    group.name = name;
    for (const sourceMesh of [hull, canopy]) {
      const ghostMesh = sourceMesh.clone();
      ghostMesh.name = name + "-" + sourceMesh.name;
      ghostMesh.material = ghostMaterial;
      ghostMesh.castShadow = false;
      ghostMesh.receiveShadow = false;
      ghostMesh.renderOrder = 3;
      group.add(ghostMesh);
    }
    group.visible = false;
    bodyPivot.add(group);
    return group;
  };
  const speedGhostNear = createSpeedAfterimage("vehicle-speed-afterimage-near", speedGhostNearMat);
  const speedGhostFar = createSpeedAfterimage("vehicle-speed-afterimage-far", speedGhostFarMat);

  let elapsed = 0;
  let disposed = false;
  let transitionProgress: number | null = null;
  let transitionDirection: 'to-vehicle' | 'to-character' | null = null;
  let cameraAllowsBody = true;
  let firstPersonMode = false;

  const syncBodyVisibility = () => {
    const transitionAllowsVehicle =
      transitionProgress === null || !transitionDirection
        ? true
        : transitionDirection === 'to-vehicle'
          ? transitionProgress >= 0.5
          : transitionProgress <= 0.5;
    const showExterior = cameraAllowsBody && !firstPersonMode && transitionAllowsVehicle;
    const showCockpit = firstPersonMode && transitionAllowsVehicle;
    bodyPivot.visible = showExterior;
    underglow.visible = showExterior;
    headlightWash.visible = showExterior || showCockpit;
    cockpitGroup.visible = showCockpit;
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
    setFirstPersonMode(enabled) {
      firstPersonMode = enabled;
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
    setAppearance(appearance) {
      if (disposed) return;
      const clean = sanitizeVehicleAppearance({ ...currentAppearance, ...appearance });
      applyVehicleAppearance(clean);
    },
    getAppearance: () => ({ ...currentAppearance }),
    getDebugState() {
      return {
        visible: root.visible,
        bodyVisible: bodyPivot.visible,
        cockpitVisible: cockpitGroup.visible,
        firstPersonMode,
        transitionProgress,
        transitionDirection,
      };
    },
    update(input) {
      if (disposed) return;
      const dt = Number.isFinite(input.dtSec) ? Math.max(0, Math.min(0.1, input.dtSec)) : 0;
      elapsed += input.reducedMotion ? 0 : dt;
      const speedRatio = clamp(Math.abs(input.speedMps) / VEHICLE_MAX_SPEED_MPS, 0, 1.4);
      const boostRatio = clamp(Math.abs(input.speedMps) / VEHICLE_BOOST_SPEED_MPS, 0, 1);
      const driftRatio = clamp(input.lateralSpeedMps / 12, -1, 1);
      const speedEffectsEnabled = input.speedEffectsEnabled !== false && !input.reducedMotion;
      const speedEffectRatio = speedEffectsEnabled
        ? clamp((Math.abs(input.speedMps) - 4) / (VEHICLE_BOOST_SPEED_MPS - 4), 0, 1)
        : 0;
      bodyPivot.scale.set(1, 1, 1 + speedEffectRatio * 0.045);
      const trailDirection = input.reversing ? 1 : -1;
      const trailDistance = 0.18 + speedEffectRatio * 0.10;
      speedGhostNear.position.z = trailDirection * trailDistance;
      speedGhostFar.position.z = trailDirection * (trailDistance + 0.24 + speedEffectRatio * 0.10);
      speedGhostNear.scale.z = 1 + speedEffectRatio * 0.08;
      speedGhostFar.scale.z = 1 + speedEffectRatio * 0.12;
      speedGhostNear.visible = speedEffectRatio > 0.05;
      speedGhostFar.visible = speedEffectRatio > 0.18;
      speedGhostNearMat.opacity = speedEffectRatio * 0.085;
      speedGhostFarMat.opacity = speedEffectRatio * 0.045;

      root.position.set(input.x, input.y, input.z);
      root.rotation.y = input.yaw;
      bodyPivot.position.y = input.reducedMotion ? 0.06 : 0.06 + Math.sin(elapsed * 5.0) * 0.024;
      bodyPivot.rotation.z = input.reducedMotion ? 0 : -driftRatio * 0.16;
      bodyPivot.rotation.x = input.reducedMotion ? 0 : -speedRatio * 0.024;

      // Cockpit subtly banks & tracks speed on the diegetic dash lightbar.
      cockpitGroup.position.y = input.reducedMotion ? 0 : Math.sin(elapsed * 5.0) * 0.008;
      cockpitGroup.rotation.z = input.reducedMotion ? 0 : -driftRatio * 0.05;
      fpSpeedBar.scale.set(Math.max(0.05, boostRatio), 1, 1);
      speedBarMat.color.setHex(input.boost ? 0xffcf6a : 0x5be9ff);

      if (transitionProgress !== null && transitionDirection) {
        for (let i = 0; i < particleCount; i++) {
          const t = i / particleCount;
          const angle = t * Math.PI * 2 + (input.reducedMotion ? 0 : elapsed * (transitionDirection === 'to-vehicle' ? 2.8 : -2.8));
          const gather = transitionDirection === 'to-vehicle' ? 1 - transitionProgress : transitionProgress;
          const radius = 0.18 + gather * (0.86 + (i % 4) * 0.08);
          const offset = i * 3;
          particlePositions[offset] = Math.cos(angle) * radius;
          particlePositions[offset + 1] = 0.78 + Math.sin(angle * 1.7) * radius * 0.42;
          particlePositions[offset + 2] = Math.sin(angle) * radius * 1.25;
        }
        particleGeo.attributes.position.needsUpdate = true;
      }

      const trailActive = !input.reducedMotion && (speedRatio > 0.06 || input.boost);
      for (const trail of trails) {
        trail.visible = trailActive;
        trail.scale.set(1, 1, 0.25 + speedRatio * 1.25 + (input.boost ? 0.65 : 0));
      }
      trailMat.color.setHex(input.boost ? 0xffffff : currentAppearance.emissiveColorHex);
      trailMat.opacity = trailActive ? 0.10 + speedRatio * 0.24 + (input.boost ? 0.16 : 0) : 0;
      thrusterMat.emissiveIntensity = 0.65 + speedRatio * 1.2 + (input.boost ? 0.85 : 0);
      boostGlowMat.color.setHex(input.boost ? 0xe0f8ff : currentAppearance.underglowColorHex);
      glowMat.opacity = 0.44 + speedRatio * 0.34 + (input.boost ? 0.18 : 0);
      canopyMat.emissiveIntensity = 0.26 + speedRatio * 0.18;
      tailMat.color.setHex(input.braking || input.reversing ? 0xff936e : 0xff3b5c);
      beamMat.opacity = 0.11 + speedRatio * 0.07 + (input.boost ? 0.06 : 0);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      root.clear();
    },
  };
}
