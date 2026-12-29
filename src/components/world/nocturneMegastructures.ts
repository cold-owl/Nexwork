import * as THREE from 'three';
import type { MasterplanDistrict, MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  DISTRICT_ARCHITECTURE_SPECS,
  type InteriorAnchorSpec,
  type PortalSpec,
} from '../../lib/nocturneChoreography';
import type { NocturneMaterialLibrary } from './nocturneMaterials';

export interface ElevatorCabHandle {
  cab: THREE.Object3D;
  minY: number;
  maxY: number;
  speed: number;
  phase: number;
}

export interface RotorHandle {
  obj: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  speed: number;
}

export interface FountainHandle {
  ripple: THREE.Object3D;
  phase: number;
}

export interface SculptedDistrictParts {
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod3Group: THREE.Group;
  interiorGroup: THREE.Group;
  elevators: ElevatorCabHandle[];
  rotors: RotorHandle[];
  fountains: FountainHandle[];
}

function trackGeo<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

/** Build a true open walkable architectural portal arch aligned to PortalSpec */
function buildMonumentalPortal(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  portal: PortalSpec,
  stoneMat: THREE.Material,
  metalMat: THREE.Material,
  trimMat: THREE.Material,
  glowMat: THREE.Material,
) {
  const group = new THREE.Group();
  group.position.set(portal.localCenter.x, 0, portal.localCenter.z);
  const yaw = Math.atan2(portal.outwardNormal.x, portal.outwardNormal.z);
  group.rotation.y = yaw;

  const halfW = portal.widthM * 0.5;
  const h = portal.heightM;
  const outerHalfW = halfW + 10;
  const outerH = h + 14;
  const depth = portal.depthM;

  // Extruded U-arch shape with a REAL open walkable cutout in the middle!
  const shape = new THREE.Shape();
  shape.moveTo(-outerHalfW, 0);
  shape.lineTo(outerHalfW, 0);
  shape.lineTo(outerHalfW, outerH * 0.72);
  shape.quadraticCurveTo(outerHalfW, outerH, outerHalfW * 0.55, outerH);
  shape.lineTo(-outerHalfW * 0.55, outerH);
  shape.quadraticCurveTo(-outerHalfW, outerH, -outerHalfW, outerH * 0.72);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-halfW, -0.1);
  hole.lineTo(halfW, -0.1);
  hole.lineTo(halfW, h * 0.72);
  hole.quadraticCurveTo(halfW, h, 0, h * 1.06);
  hole.quadraticCurveTo(-halfW, h, -halfW, h * 0.72);
  hole.closePath();
  shape.holes.push(hole);

  const archGeo = trackGeo(
    geos,
    new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.7,
      bevelSize: 0.55,
      bevelSegments: 2,
      curveSegments: 20,
    }),
  );
  archGeo.translate(0, 0, -depth * 0.5);
  const archMesh = new THREE.Mesh(archGeo, stoneMat);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  group.add(archMesh);

  // Outer sculpted metallic rib collar framing the portal silhouette
  const ribCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-halfW - 1.2, 0, depth * 0.52),
    new THREE.Vector3(-halfW - 1.2, h * 0.74, depth * 0.52),
    new THREE.Vector3(0, h * 1.08, depth * 0.58),
    new THREE.Vector3(halfW + 1.2, h * 0.74, depth * 0.52),
    new THREE.Vector3(halfW + 1.2, 0, depth * 0.52),
  ]);
  const ribMesh = new THREE.Mesh(
    trackGeo(geos, new THREE.TubeGeometry(ribCurve, 28, 0.75, 8, false)),
    metalMat,
  );
  group.add(ribMesh);

  // Recessed warm/cool soffit light band along the inner doorway ceiling
  const lightCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-halfW * 0.92, h * 0.68, 0),
    new THREE.Vector3(0, h * 1.01, 0),
    new THREE.Vector3(halfW * 0.92, h * 0.68, 0),
  ]);
  const lightStrip = new THREE.Mesh(
    trackGeo(geos, new THREE.TubeGeometry(lightCurve, 22, 0.28, 6, false)),
    glowMat,
  );
  group.add(lightStrip);

  // Threshold plinth runway leading cleanly through the open doorway
  const floorMatMesh = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(portal.widthM + 8, 0.36, depth + 22)),
    trimMat,
  );
  floorMatMesh.position.set(0, 0.18, 2);
  floorMatMesh.receiveShadow = true;
  group.add(floorMatMesh);

  parent.add(group);
}

/** Architectural recessed mount framing each functional React/HTML interior anchor */
function buildAnchorMounts(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  anchors: ReadonlyArray<InteriorAnchorSpec>,
  frameMat: THREE.Material,
  backingMat: THREE.Material,
  glowMat: THREE.Material,
) {
  for (const a of anchors) {
    const g = new THREE.Group();
    g.position.set(a.localPos.x, a.localPos.y, a.localPos.z);
    g.lookAt(a.localCamPos.x, a.localPos.y, a.localCamPos.z);

    const w = a.surfaceSizeM.w;
    const h = a.surfaceSizeM.h;

    const frame = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w + 1.1, h + 1.1, 0.55)), frameMat);
    const backing = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w, h, 0.22)), backingMat);
    backing.position.z = 0.22;
    const topStrip = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w + 0.6, 0.18, 0.26)), glowMat);
    topStrip.position.set(0, h * 0.5 + 0.36, 0.3);
    const botStrip = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w + 0.6, 0.18, 0.26)), glowMat);
    botStrip.position.set(0, -h * 0.5 - 0.36, 0.3);

    // Structural stanchion columns grounding the wall/table display to the floor
    const stanchionH = Math.max(1, a.localPos.y - h * 0.5);
    const sGeo = trackGeo(geos, new THREE.BoxGeometry(0.55, stanchionH, 0.45));
    const sL = new THREE.Mesh(sGeo, frameMat);
    sL.position.set(-w * 0.36, -h * 0.5 - stanchionH * 0.5, 0);
    const sR = new THREE.Mesh(sGeo, frameMat);
    sR.position.set(w * 0.36, -h * 0.5 - stanchionH * 0.5, 0);

    g.add(frame, backing, topStrip, botStrip, sL, sR);
    parent.add(g);
  }
}

/** Shared monumental curved atrium staircase rising from Y=0 to upper mezzanine */
function buildCurvedStair(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  radius: number,
  startAngle: number,
  sweep: number,
  riseH: number,
  steps: number,
  stepMat: THREE.Material,
  railMat: THREE.Material,
) {
  const stepGeo = trackGeo(geos, new THREE.BoxGeometry(4.2, 0.36, 1.35));
  const inst = new THREE.InstancedMesh(stepGeo, stepMat, steps);
  const dummy = new THREE.Object3D();
  const railPts: THREE.Vector3[] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / Math.max(1, steps - 1);
    const ang = startAngle + sweep * t;
    const x = Math.cos(ang) * radius;
    const z = Math.sin(ang) * radius;
    const y = 0.25 + t * riseH;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, -ang, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    if (i % 2 === 0 || i === steps - 1) {
      railPts.push(new THREE.Vector3(Math.cos(ang) * (radius - 2.0), y + 1.05, Math.sin(ang) * (radius - 2.0)));
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  parent.add(inst);
  if (railPts.length >= 2) {
    const rail = new THREE.Mesh(
      trackGeo(geos, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 24, 0.14, 6, false)),
      railMat,
    );
    parent.add(rail);
  }
}

/** Instanced parametric curved ribs radiating around circular or elliptical atriums */
function buildRadialFins(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  count: number,
  radiusBottom: number,
  radiusTop: number,
  height: number,
  mat: THREE.Material,
  finThickness = 0.85,
  finDepth = 3.6,
  twistRad = 0,
  skipAngleRange?: { center: number; halfWidth: number },
) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    if (skipAngleRange) {
      const diff = Math.abs(Math.atan2(Math.sin(a - skipAngleRange.center), Math.cos(a - skipAngleRange.center)));
      if (diff < skipAngleRange.halfWidth) continue;
    }
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * radiusBottom, 0, Math.sin(a) * radiusBottom),
      new THREE.Vector3(
        Math.cos(a + twistRad * 0.45) * ((radiusBottom + radiusTop) * 0.56),
        height * 0.48,
        Math.sin(a + twistRad * 0.45) * ((radiusBottom + radiusTop) * 0.56),
      ),
      new THREE.Vector3(
        Math.cos(a + twistRad) * radiusTop,
        height,
        Math.sin(a + twistRad) * radiusTop,
      ),
    ]);
    const mesh = new THREE.Mesh(
      trackGeo(geos, new THREE.TubeGeometry(curve, 14, finThickness * 0.5, 6, false)),
      mat,
    );
    mesh.scale.set(1, 1, 1);
    void finDepth;
    parent.add(mesh);
  }
}

/** Build twisted tapered sculptural tower geometry */
function buildTwistedTower(
  height: number,
  rBottom: number,
  rTop: number,
  radialSegments: number,
  heightSegments: number,
  twistRad: number,
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, height, radialSegments, heightSegments, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + height * 0.5;
    const t = Math.max(0, Math.min(1, y / height));
    const ang = t * twistRad;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const scale = 1 - 0.14 * Math.sin(t * Math.PI);
    pos.setX(i, (x * c - z * s) * scale);
    pos.setZ(i, (x * s + z * c) * scale);
  }
  geo.translate(0, height * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/** 1.75 m human reference silhouettes inside interior spaces */
function buildHumans(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  bodyMat: THREE.Material,
  headMat: THREE.Material,
  coords: Array<[number, number, number]>,
) {
  const bodyGeo = trackGeo(geos, new THREE.CylinderGeometry(0.18, 0.22, 1.38, 8));
  const headGeo = trackGeo(geos, new THREE.SphereGeometry(0.13, 8, 6));
  for (const [x, y, z] of coords) {
    const b = new THREE.Mesh(bodyGeo, bodyMat);
    b.position.set(x, y + 0.69, z);
    const h = new THREE.Mesh(headGeo, headMat);
    h.position.set(x, y + 1.56, z);
    parent.add(b, h);
  }
}

/** Build a working glazed vertical elevator shaft with an illuminated moving cab */
function buildGlassElevator(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  elevators: ElevatorCabHandle[],
  x: number,
  z: number,
  height: number,
  frameMat: THREE.Material,
  glassMat: THREE.Material,
  glowMat: THREE.Material,
  phase = 0,
) {
  const shaft = new THREE.Group();
  shaft.position.set(x, 0, z);

  // Structural corner mullions
  const colGeo = trackGeo(geos, new THREE.BoxGeometry(0.32, height, 0.32));
  for (const sx of [-1.8, 1.8]) {
    for (const sz of [-1.8, 1.8]) {
      const col = new THREE.Mesh(colGeo, frameMat);
      col.position.set(sx, height * 0.5, sz);
      shaft.add(col);
    }
  }
  const glassWall = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(3.4, height, 3.4)),
    glassMat,
  );
  glassWall.position.y = height * 0.5;
  shaft.add(glassWall);

  // Moving illuminated cab
  const cabGroup = new THREE.Group();
  const cabBody = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(2.8, 3.1, 2.8)),
    frameMat,
  );
  const cabTrimTop = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(2.96, 0.2, 2.96)),
    glowMat,
  );
  cabTrimTop.position.y = 1.6;
  const cabTrimBot = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(2.96, 0.2, 2.96)),
    glowMat,
  );
  cabTrimBot.position.y = -1.6;
  cabGroup.add(cabBody, cabTrimTop, cabTrimBot);
  cabGroup.position.y = 2.0;
  shaft.add(cabGroup);

  parent.add(shaft);
  elevators.push({ cab: cabGroup, minY: 2.0, maxY: Math.max(8, height - 3.0), speed: 0.22, phase });
}

/** Build a stone-rimmed plaza reflecting fountain with an animated expanding ripple ring */
function buildReflectingFountain(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  fountains: FountainHandle[],
  x: number,
  z: number,
  radius: number,
  rimMat: THREE.Material,
  waterMat: THREE.Material,
  rippleMat: THREE.Material,
  accentMat: THREE.Material,
  phase = 0,
) {
  const g = new THREE.Group();
  g.position.set(x, 0.16, z);
  const rim = new THREE.Mesh(
    trackGeo(geos, new THREE.TorusGeometry(radius, 0.8, 8, 32)),
    rimMat,
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.4;
  const water = new THREE.Mesh(
    trackGeo(geos, new THREE.CylinderGeometry(radius - 0.3, radius - 0.3, 0.36, 32)),
    waterMat,
  );
  water.position.y = 0.28;
  const jetCol = new THREE.Mesh(
    trackGeo(geos, new THREE.CylinderGeometry(0.45, 0.9, 3.2, 10)),
    accentMat,
  );
  jetCol.position.y = 1.8;
  const ripple = new THREE.Mesh(
    trackGeo(geos, new THREE.RingGeometry(radius * 0.18, radius * 0.26, 32)),
    rippleMat,
  );
  ripple.rotation.x = -Math.PI / 2;
  ripple.position.y = 0.52;
  g.add(rim, water, jetCol, ripple);
  parent.add(g);
  fountains.push({ ripple, phase });
}

/** Build a hollowed octagonal/circular ring mezzanine floor */
function buildMezzanineRing(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  innerR: number,
  outerR: number,
  y: number,
  thickness: number,
  floorMat: THREE.Material,
  edgeLightMat?: THREE.Material,
  segments = 32,
) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = trackGeo(
    geos,
    new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: segments }),
  );
  geo.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(geo, floorMat);
  mesh.position.y = y + thickness * 0.5;
  mesh.receiveShadow = true;
  parent.add(mesh);

  if (edgeLightMat) {
    const edge = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(innerR + 0.3, 0.16, 6, segments)), edgeLightMat);
    edge.rotation.x = Math.PI / 2;
    edge.position.y = y;
    parent.add(edge);
  }
}

/** Sweeping extruded wave-arch shell for Commons / Frontier / Academy halls */
function buildWaveShell(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  spanW: number,
  archH: number,
  lengthD: number,
  thickness: number,
  mat: THREE.Material,
) {
  const shape = new THREE.Shape();
  const half = spanW * 0.5;
  shape.moveTo(-half, 0);
  shape.bezierCurveTo(-half * 0.85, archH * 1.15, -half * 0.25, archH * 0.9, 0, archH);
  shape.bezierCurveTo(half * 0.25, archH * 0.9, half * 0.85, archH * 1.15, half, 0);
  shape.lineTo(half - thickness, 0);
  shape.bezierCurveTo(
    (half - thickness) * 0.8,
    archH * 0.96,
    half * 0.22,
    archH * 0.72,
    0,
    archH - thickness,
  );
  shape.bezierCurveTo(
    -half * 0.22,
    archH * 0.72,
    -(half - thickness) * 0.8,
    archH * 0.96,
    -(half - thickness),
    0,
  );
  shape.closePath();

  const geo = trackGeo(
    geos,
    new THREE.ExtrudeGeometry(shape, { depth: lengthD, bevelEnabled: true, bevelThickness: 0.4, bevelSize: 0.3, bevelSegments: 1, curveSegments: 24 }),
  );
  geo.translate(0, 0, -lengthD * 0.5);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Construct a completely unique, non-boxy futuristic megastructure for each of the
 * 9 masterplan districts, complete with real open entrance portal & hollow matching interior.
 */
export function buildSculptedDistrictArchitecture(
  d: MasterplanDistrict,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
): SculptedDistrictParts {
  const spec = DISTRICT_ARCHITECTURE_SPECS[d.id];
  const lod0Group = new THREE.Group();
  const lod1Group = new THREE.Group();
  const lod3Group = new THREE.Group();
  const interiorGroup = new THREE.Group();
  const elevators: ElevatorCabHandle[] = [];
  const rotors: RotorHandle[] = [];
  const fountains: FountainHandle[] = [];

  // Common district ground apron at Y = 0 (skip inner hub circle for Central Nexus so zero overlap)
  if (d.id !== 'central-nexus') {
    const apron = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(Math.max(d.widthM, d.depthM) * 0.52, Math.max(d.widthM, d.depthM) * 0.54, 0.32, 32)),
      mats.sidewalkStone,
    );
    apron.position.y = 0.14;
    apron.receiveShadow = true;
    lod3Group.add(apron);
  } else {
    buildMezzanineRing(lod3Group, geos, 62, 102, 0.15, 0.3, mats.limestone, undefined, 48);
  }

  switch (d.id) {
    /* ── 01 CENTRAL NEXUS — Monumental Limestone Rotunda & Split Crown Rings ── */
    case 'central-nexus': {
      // Sweeping outer colonnade arcs clearing r >= 64m (inner hub stays 100% unobstructed)
      for (const ang of [Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.25, -Math.PI * 0.75]) {
        const wing = new THREE.Mesh(
          trackGeo(geos, new THREE.TorusGeometry(82, 4.2, 10, 18, Math.PI * 0.28)),
          mats.limestone,
        );
        wing.rotation.x = Math.PI / 2;
        wing.rotation.z = ang;
        wing.position.y = 32;
        lod3Group.add(wing);
      }
      // Sculptural split crown halo floating on radial pylons
      const crownLow = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(74, 2.2, 10, 56)), mats.brushedSteel);
      crownLow.rotation.x = Math.PI / 2;
      crownLow.position.y = 58;
      const crownTop = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(64, 1.4, 8, 56)), mats.interiorCoveWash);
      crownTop.rotation.x = Math.PI / 2;
      crownTop.position.y = 63;
      const crownTilted = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(78, 1.1, 8, 56)), mats.satinAluminium);
      crownTilted.rotation.set(Math.PI / 2 + 0.16, 0, 0.12);
      crownTilted.position.y = 70;
      const crownCyan = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(75.5, 0.42, 6, 56)), mats.neonCyan);
      crownCyan.rotation.x = Math.PI / 2;
      crownCyan.position.y = 58;
      lod3Group.add(crownLow, crownTop, crownTilted, crownCyan);
      rotors.push({ obj: crownTilted, axis: 'z', speed: 0.08 });

      // Sweeping structural exoskeleton arches springing from r=90 to crown r=74
      buildRadialFins(lod1Group, geos, 16, 92, 74, 59, mats.limestone, 2.4, 4, 0.12, {
        center: -Math.PI * 0.5,
        halfWidth: 0.28,
      });
      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.limestone, mats.brushedSteel, mats.texturedConcrete, mats.lightPrimaryWarm);
      buildMezzanineRing(interiorGroup, geos, 62, 86, 18, 1.8, mats.polishedConcrete, mats.interiorCoveWash, 48);
      buildGlassElevator(interiorGroup, geos, elevators, -68, -28, 42, mats.brushedSteel, mats.structuralGlass, mats.neonCyan, 0.4);
      buildGlassElevator(interiorGroup, geos, elevators, 68, -28, 42, mats.brushedSteel, mats.structuralGlass, mats.lightAccentViolet, 1.9);
      buildReflectingFountain(lod0Group, geos, fountains, -28, -96, 8.5, mats.limestone, mats.waterSurface, mats.fountainRipple, mats.neonCyan, 0);
      buildReflectingFountain(lod0Group, geos, fountains, 28, -96, 8.5, mats.limestone, mats.waterSurface, mats.fountainRipple, mats.lightAccentViolet, 1.6);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.brushedSteel, mats.interiorDisplayBacking, mats.lightPrimaryWarm);
      buildHumans(interiorGroup, geos, mats.gunmetal, mats.lightPrimaryWarm, [[-12, 0.3, -52], [4, 0.3, -46], [14, 0.3, -54]]);
      break;
    }

    /* ── 02 PROJECT DISTRICT — Interlocking Titanium Cantilevers & Milestone Spire ── */
    case 'project-district': {
      // Iconic tapered twisted milestone tower (110 m)
      const spire = new THREE.Mesh(trackGeo(geos, buildTwistedTower(110, 18, 8.5, 10, 16, Math.PI * 0.42)), mats.titanium);
      spire.position.set(44, 0, -14);
      spire.castShadow = true;
      lod3Group.add(spire);
      const spireCrown = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(13, 0.9, 8, 24)), mats.lightPrimaryWhite);
      spireCrown.rotation.x = Math.PI / 2;
      spireCrown.position.set(44, 104, -14);
      lod3Group.add(spireCrown);

      // Dramatic cantilevered horizontal sky-bar hovering on sculptural V-piers
      const cantShape = new THREE.Shape();
      cantShape.moveTo(-88, -16);
      cantShape.lineTo(74, -22);
      cantShape.lineTo(86, 0);
      cantShape.lineTo(66, 22);
      cantShape.lineTo(-76, 18);
      cantShape.closePath();
      const cantGeo = trackGeo(geos, new THREE.ExtrudeGeometry(cantShape, { depth: 18, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1.0, bevelSegments: 2 }));
      cantGeo.rotateX(Math.PI / 2);
      const cantMesh = new THREE.Mesh(cantGeo, mats.satinAluminium);
      cantMesh.position.set(0, 54, -8);
      cantMesh.castShadow = true;
      lod3Group.add(cantMesh);

      // Sculptural glass exhibition atrium drum with open western portal mouth
      const drumShell = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(52, 62, 42, 24, 1, true, Math.PI * 0.78, Math.PI * 1.44)),
        mats.structuralGlass,
      );
      drumShell.position.y = 21;
      lod3Group.add(drumShell);

      // Curved structural skybridges & diagonal ribs
      buildRadialFins(lod1Group, geos, 14, 64, 48, 46, mats.anodizedAluminium, 2.0, 3, 0.25, {
        center: Math.PI,
        halfWidth: 0.36,
      });
      const skyBridgeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-42, 22, -32),
        new THREE.Vector3(0, 26, -8),
        new THREE.Vector3(44, 30, -14),
      ]);
      lod1Group.add(new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(skyBridgeCurve, 24, 3.2, 8, false)), mats.brushedSteel));

      // Monumental open west entrance portal
      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.polishedConcrete, mats.titanium, mats.texturedConcrete, mats.neonCyan);

      // Matching hollow interior mezzanine galleries, glass elevator & curved staircase
      buildMezzanineRing(interiorGroup, geos, 28, 48, 16, 1.5, mats.polishedConcrete, mats.lightPrimaryWhite, 32);
      buildMezzanineRing(interiorGroup, geos, 32, 46, 30, 1.4, mats.satinAluminium, mats.neonCyan, 32);
      buildCurvedStair(interiorGroup, geos, 36, 0.3, 1.4, 16, 28, mats.brushedSteel, mats.neonCyan);
      buildGlassElevator(interiorGroup, geos, elevators, 38, -14, 48, mats.titanium, mats.structuralGlass, mats.neonCyan, 0.8);
      buildReflectingFountain(lod0Group, geos, fountains, -98, 18, 9.5, mats.polishedConcrete, mats.waterSurface, mats.fountainRipple, mats.neonBlue, 0.5);
      // Interior central sculptural table pedestal
      const hubDesk = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(8.5, 6.2, 1.4, 12)), mats.anodizedAluminium);
      hubDesk.position.set(0, 0.85, 0);
      interiorGroup.add(hubDesk);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.titanium, mats.interiorDisplayBacking, mats.neonCyan);
      buildHumans(interiorGroup, geos, mats.gunmetal, mats.lightPrimaryWhite, [[-10, 0.2, -6], [6, 0.2, 4], [-22, 0.2, 8]]);
      break;
    }

    /* ── 03 TASK COURT — Hybrid Hexagonal Citadel with 4 Distinct Workflow Territories ── */
    case 'task-court': {
      // Four distinct stepped terraced angular territories around a central vaulted workflow hub
      const territoryColors = [mats.sculptedStone, mats.texturedConcrete, mats.anodizedAluminium, mats.brushedSteel];
      const territoryOffsets: Array<[number, number, number, number]> = [
        [-42, -16, 26, 0.25],
        [-28, 30, 32, -0.18],
        [28, 30, 38, 0.22],
        [42, -16, 48, -0.2],
      ];
      territoryOffsets.forEach(([tx, tz, th, rot], idx) => {
        const terrGeo = trackGeo(geos, new THREE.CylinderGeometry(18, 24, th, 6));
        const terr = new THREE.Mesh(terrGeo, territoryColors[idx]);
        terr.position.set(tx, th * 0.5, tz);
        terr.rotation.y = rot;
        terr.castShadow = true;
        lod3Group.add(terr);

        // Elevated angled roof fin crowning each territory
        const fin = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(20, 12, 3.2, 6)), mats.gunmetal);
        fin.position.set(tx, th + 1.6, tz);
        fin.rotation.set(0.08 * (idx % 2 === 0 ? 1 : -1), rot, 0.1 * (idx < 2 ? -1 : 1));
        lod1Group.add(fin);

        // Conduit arch bridge connecting each territory into the central hexagonal atrium
        const bridgeCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(tx * 0.85, 11, tz * 0.85),
          new THREE.Vector3(tx * 0.45, 14, tz * 0.45),
          new THREE.Vector3(0, 12, 0),
        ]);
        lod1Group.add(
          new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(bridgeCurve, 16, 1.4, 6, false)), idx === 3 ? mats.lightAccentViolet : mats.lightSecondarySilver),
        );
      });

      // Central soaring open hexagonal workflow crown (75m apex)
      const crownRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(30, 2.2, 6, 6)), mats.gunmetal);
      crownRing.rotation.x = Math.PI / 2;
      crownRing.position.y = 42;
      const apex = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(3.5, 14, 34, 6)), mats.brushedSteel);
      apex.position.y = 58;
      lod3Group.add(crownRing, apex);

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.sculptedStone, mats.gunmetal, mats.texturedConcrete, mats.lightSecondarySilver);
      buildMezzanineRing(interiorGroup, geos, 22, 38, 12, 1.4, mats.texturedConcrete, mats.lightSecondarySilver, 6);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.gunmetal, mats.interiorDisplayBacking, mats.lightSecondarySilver);
      buildHumans(interiorGroup, geos, mats.gunmetal, mats.lightSecondarySilver, [[-12, 0.2, 2], [12, 0.2, 2], [0, 0.2, 10]]);
      break;
    }

    /* ── 04 ARCHIVE — Stepped Limestone Library Ziggurat & Bronze Reading Vault ── */
    case 'archive': {
      // Sculpted stepped elliptical stone tiers with recessed bronze glazing fins
      const tiers: Array<[number, number, number]> = [
        [52, 18, 9],
        [44, 18, 27],
        [36, 18, 45],
        [28, 16, 62],
      ];
      tiers.forEach(([r, h, y], idx) => {
        const ring = new THREE.Mesh(
          trackGeo(geos, new THREE.CylinderGeometry(r - 2.5, r, h - 2.5, 24, 1, true, idx === 0 ? Math.PI * 0.72 : 0, idx === 0 ? Math.PI * 1.56 : Math.PI * 2)),
          idx % 2 === 0 ? mats.limestone : mats.travertine,
        );
        ring.position.y = y;
        lod3Group.add(ring);

        const cornice = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(r, 1.2, 8, 32)), mats.darkBronzeFin);
        cornice.rotation.x = Math.PI / 2;
        cornice.position.y = y + h * 0.5 - 1.2;
        lod1Group.add(cornice);
      });

      // Glowing clerestory lantern dome crowning the 85m knowledge vault
      const lathePts = [
        new THREE.Vector2(0, 85),
        new THREE.Vector2(10, 82),
        new THREE.Vector2(20, 76),
        new THREE.Vector2(26, 70),
      ];
      const roof = new THREE.Mesh(trackGeo(geos, new THREE.LatheGeometry(lathePts, 28)), mats.frostedGlass);
      lod3Group.add(roof);
      const lantern = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(8, 11, 8, 16)), mats.lightPrimaryWarm);
      lantern.position.y = 81;
      lod3Group.add(lantern);

      buildRadialFins(lod1Group, geos, 20, 54, 30, 70, mats.darkBronzeFin, 1.5, 3, 0, {
        center: 0,
        halfWidth: 0.34,
      });

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.limestone, mats.darkBronzeFin, mats.warmTimber, mats.lightPrimaryWarm);
      buildMezzanineRing(interiorGroup, geos, 24, 42, 14, 1.6, mats.warmTimber, mats.interiorCoveWash, 28);
      buildMezzanineRing(interiorGroup, geos, 22, 38, 28, 1.4, mats.travertine, mats.lightPrimaryWarm, 28);
      buildCurvedStair(interiorGroup, geos, 30, 2.2, 1.6, 14, 24, mats.warmTimber, mats.darkBronzeFin);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.darkBronzeFin, mats.interiorDisplayBacking, mats.lightPrimaryWarm);
      buildHumans(interiorGroup, geos, mats.darkBronzeFin, mats.lightPrimaryWarm, [[-6, 0.2, -10], [8, 0.2, 6]]);
      break;
    }

    /* ── 05 OBSERVATORY — 130 m Twisted Titanium Spire & Twin Gimbal Rings ── */
    case 'observatory': {
      // Iconic twisted tapered spire soaring to 130m
      const spire = new THREE.Mesh(trackGeo(geos, buildTwistedTower(130, 16, 4.2, 16, 20, Math.PI * 0.72)), mats.titanium);
      spire.position.set(0, 0, -18);
      spire.castShadow = true;
      lod3Group.add(spire);

      // Twin monumental tilted orbital gimbal rings surrounding the upper dome
      const g1 = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(42, 2.1, 10, 48)), mats.brushedSteel);
      g1.position.set(0, 62, 0);
      g1.rotation.set(0.55, 0.32, 0);
      const g2 = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(34, 1.6, 10, 48)), mats.neonCyan);
      g2.position.set(0, 62, 0);
      g2.rotation.set(-0.48, 0.7, 0.3);
      lod3Group.add(g1, g2);
      rotors.push({ obj: g1, axis: 'y', speed: 0.14 });
      rotors.push({ obj: g2, axis: 'x', speed: -0.22 });

      // Split sculptural geodesic base dome (open south portal side)
      const dome = new THREE.Mesh(
        trackGeo(geos, new THREE.SphereGeometry(42, 28, 16, Math.PI * 0.22, Math.PI * 1.56, 0, Math.PI * 0.55)),
        mats.structuralGlass,
      );
      dome.position.y = 22;
      dome.rotation.y = Math.PI * 0.5;
      lod3Group.add(dome);

      // Panoramic cantilevered deck ring at Y = 72m
      const deck = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(22, 3.2, 6, 32)), mats.satinAluminium);
      deck.rotation.x = Math.PI / 2;
      deck.position.set(0, 72, -18);
      lod1Group.add(deck);

      buildRadialFins(lod1Group, geos, 12, 46, 32, 52, mats.brushedSteel, 1.6, 2.8, 0.38, {
        center: Math.PI * 0.5,
        halfWidth: 0.36,
      });

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.polishedConcrete, mats.titanium, mats.satinAluminium, mats.neonCyan);
      buildMezzanineRing(interiorGroup, geos, 18, 34, 16, 1.2, mats.satinAluminium, mats.neonCyan, 32);
      buildCurvedStair(interiorGroup, geos, 26, -0.5, 2.2, 16, 30, mats.brushedSteel, mats.lightPrimaryWhite);
      buildGlassElevator(interiorGroup, geos, elevators, 0, -14, 68, mats.titanium, mats.structuralGlass, mats.neonCyan, 0.2);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.brushedSteel, mats.interiorDisplayBacking, mats.lightPrimaryWhite);
      buildHumans(interiorGroup, geos, mats.gunmetal, mats.lightPrimaryWhite, [[0, 0.2, 2], [-8, 0.2, -6]]);
      break;
    }

    /* ── 06 COMMONS — Sweeping Organic Wave-Roof Civic Pavilion in Warm Timber ── */
    case 'commons': {
      // Twin intersecting sweeping wave-arch shells creating an inviting monumental canopy
      const waveA = buildWaveShell(lod3Group, geos, 118, 38, 74, 4.2, mats.warmTimber);
      waveA.rotation.y = 0;
      const waveB = buildWaveShell(lod1Group, geos, 96, 32, 62, 3.4, mats.travertine);
      waveB.rotation.y = Math.PI * 0.22;
      waveB.position.y = 0.2;

      // Sculptural skylight spine glowing down the center of the roof canopy
      const spineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-42, 28, 0),
        new THREE.Vector3(0, 39, 0),
        new THREE.Vector3(42, 28, 0),
      ]);
      lod3Group.add(new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(spineCurve, 22, 1.2, 8, false)), mats.interiorCoveWash));

      // Landscaped circular courtyard reflecting basin outside portal
      const basin = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(18, 19, 0.5, 28)), mats.waterSurface);
      basin.position.set(82, 0.42, 24);
      lod0Group.add(basin);

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.travertine, mats.darkHardwood, mats.warmTimber, mats.lightPrimaryWarm);
      buildMezzanineRing(interiorGroup, geos, 22, 36, 11, 1.2, mats.warmTimber, mats.interiorCoveWash, 28);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.darkHardwood, mats.interiorDisplayBacking, mats.lightPrimaryWarm);
      buildHumans(interiorGroup, geos, mats.darkHardwood, mats.lightPrimaryWarm, [[-6, 0.2, 0], [4, 0.2, -8], [10, 0.2, 8]]);
      break;
    }

    /* ── 07 FRONTIER — Ribbed Parabolic Arena Citadel & 100 m Nysor Beacon Tower ── */
    case 'frontier': {
      // Sculpted parabolic stadium bowl shell
      const bowlPts = [
        new THREE.Vector2(38, 0),
        new THREE.Vector2(56, 14),
        new THREE.Vector2(66, 34),
        new THREE.Vector2(58, 52),
        new THREE.Vector2(34, 58),
      ];
      const bowl = new THREE.Mesh(
        trackGeo(geos, new THREE.LatheGeometry(bowlPts, 28, Math.PI * 0.18, Math.PI * 1.64)),
        mats.compositePanel,
      );
      bowl.rotation.y = Math.PI * 0.5;
      lod3Group.add(bowl);

      // Sweeping diagonal buttress crest arches leaping over the arena roof
      for (const tilt of [-0.28, 0.28]) {
        const arch = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-64, 0, -28),
          new THREE.Vector3(-22, 62, 0),
          new THREE.Vector3(22, 62, 0),
          new THREE.Vector3(64, 0, 28),
        ]);
        const rib = new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(arch, 28, 2.2, 8, false)), mats.gunmetal);
        rib.rotation.y = tilt;
        lod3Group.add(rib);
      }

      // Dramatic cantilevered 100 m Nysor Progression Tower
      const nysor = new THREE.Mesh(trackGeo(geos, buildTwistedTower(100, 14, 7.5, 6, 14, -Math.PI * 0.35)), mats.basalt);
      nysor.position.set(58, 0, 26);
      lod3Group.add(nysor);
      const nysorLight = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(11, 0.85, 8, 24)), mats.lightAccentViolet);
      nysorLight.rotation.x = Math.PI / 2;
      nysorLight.position.set(58, 94, 26);
      lod3Group.add(nysorLight);

      // Spectator luminous crest ring inside roof oculus
      const oculus = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(34, 1.1, 8, 36)), mats.lightAccentViolet);
      oculus.rotation.x = Math.PI / 2;
      oculus.position.y = 56;
      lod1Group.add(oculus);

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.basalt, mats.anodizedAluminium, mats.compositePanel, mats.lightAccentViolet);
      buildMezzanineRing(interiorGroup, geos, 28, 46, 16, 1.5, mats.compositePanel, mats.lightAccentViolet, 24);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.anodizedAluminium, mats.interiorDisplayBacking, mats.lightAccentViolet);
      buildHumans(interiorGroup, geos, mats.anodizedAluminium, mats.lightPrimaryWhite, [[0, 0.2, 0], [10, 0.2, -10]]);
      break;
    }

    /* ── 08 EXCHANGE — Faceted Octagonal Vault & Bronze Diagrid Exoskeleton ── */
    case 'exchange': {
      // Split dual-wing vaulted hall clearly distinguishing DP Wallet (north bronze) & Commerce (south titanium)
      const octBody = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(36, 40, 48, 8, 1, true)),
        mats.structuralGlass,
      );
      octBody.position.y = 24;
      lod3Group.add(octBody);

      // Bronze diagrid structural crown & ribs
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        if (Math.abs(Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI))) < 0.35) continue;
        const diag = new THREE.CatmullRomCurve3([
          new THREE.Vector3(Math.cos(a) * 44, 0, Math.sin(a) * 44),
          new THREE.Vector3(Math.cos(a + 0.38) * 39, 30, Math.sin(a + 0.38) * 39),
          new THREE.Vector3(Math.cos(a + 0.76) * 28, 56, Math.sin(a + 0.76) * 28),
        ]);
        lod1Group.add(new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(diag, 16, 1.25, 6, false)), mats.bronze));
      }
      const vaultCap = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(16, 30, 14, 8)), mats.titanium);
      vaultCap.position.y = 55;
      lod3Group.add(vaultCap);

      // Visually separated DP Vault wing (north, warm bronze) vs Commerce wing (south, satin aluminium)
      const dpWing = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(14, 17, 26, 8)), mats.darkBronzeFin);
      dpWing.position.set(0, 13, -38);
      const commWing = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(14, 17, 26, 8)), mats.satinAluminium);
      commWing.position.set(0, 13, 38);
      lod3Group.add(dpWing, commWing);

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.polishedConcrete, mats.bronze, mats.titanium, mats.lightPrimaryWarm);
      buildMezzanineRing(interiorGroup, geos, 20, 32, 14, 1.3, mats.polishedConcrete, mats.bronze, 8);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.bronze, mats.interiorDisplayBacking, mats.lightPrimaryWarm);
      buildHumans(interiorGroup, geos, mats.bronze, mats.lightPrimaryWarm, [[0, 0.2, -10], [0, 0.2, 10]]);
      break;
    }

    /* ── 09 THE ACADEMY — Oculus Campus Atrium, 120 m Mentor Spire & Curved Wings ── */
    case 'the-academy': {
      // Sculptural double-ring oculus atrium crown (64m high)
      const oculusOuter = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(42, 3.2, 10, 48)), mats.limestone);
      oculusOuter.rotation.x = Math.PI / 2;
      oculusOuter.position.set(0, 52, 10);
      const oculusInner = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(30, 1.5, 8, 48)), mats.lightSkylight);
      oculusInner.rotation.x = Math.PI / 2;
      oculusInner.position.set(0, 55, 10);
      lod3Group.add(oculusOuter, oculusInner);

      // Towering 120 m AI Mentor & Knowledge Library tapered spire
      const mentorSpire = new THREE.Mesh(trackGeo(geos, buildTwistedTower(120, 17, 6.8, 12, 18, Math.PI * 0.32)), mats.limestone);
      mentorSpire.position.set(0, 0, -40);
      mentorSpire.castShadow = true;
      lod3Group.add(mentorSpire);
      const spireHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(15, 1.0, 8, 32)), mats.lightSkylight);
      spireHalo.rotation.x = Math.PI / 2;
      spireHalo.position.set(0, 106, -40);
      lod3Group.add(spireHalo);

      // Curved sweeping radial learning wings (Language Atrium West, Architecture Hall East)
      const leftShell = buildWaveShell(lod1Group, geos, 56, 28, 44, 2.8, mats.limestone);
      leftShell.position.set(-54, 0, 4);
      leftShell.rotation.y = Math.PI * 0.42;

      const rightShell = buildWaveShell(lod1Group, geos, 56, 30, 44, 2.8, mats.satinAluminium);
      rightShell.position.set(54, 0, 4);
      rightShell.rotation.y = -Math.PI * 0.42;

      // Suspended glass skybridges linking wings to central atrium
      for (const sx of [-1, 1]) {
        const bridge = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx * 44, 20, 4),
          new THREE.Vector3(sx * 24, 22, 8),
          new THREE.Vector3(0, 20, -18),
        ]);
        lod1Group.add(new THREE.Mesh(trackGeo(geos, new THREE.TubeGeometry(bridge, 18, 2.2, 8, false)), mats.structuralGlass));
      }

      // Open parametric atrium colonnade fins skipping the South entrance portal
      buildRadialFins(lod1Group, geos, 18, 56, 40, 52, mats.brushedSteel, 1.8, 3, 0.14, {
        center: Math.PI * 0.5,
        halfWidth: 0.34,
      });

      buildMonumentalPortal(lod0Group, geos, spec.portal, mats.limestone, mats.brushedSteel, mats.warmTimber, mats.lightSkylight);
      buildMezzanineRing(interiorGroup, geos, 26, 46, 16, 1.5, mats.warmTimber, mats.lightSkylight, 36);
      buildMezzanineRing(interiorGroup, geos, 30, 44, 30, 1.4, mats.limestone, mats.neonBlue, 36);
      buildCurvedStair(interiorGroup, geos, 36, -0.6, 1.5, 16, 28, mats.warmTimber, mats.brushedSteel);
      buildGlassElevator(interiorGroup, geos, elevators, -24, -22, 44, mats.brushedSteel, mats.structuralGlass, mats.neonBlue, 1.1);
      buildGlassElevator(interiorGroup, geos, elevators, 24, -22, 44, mats.brushedSteel, mats.structuralGlass, mats.lightSkylight, 2.4);
      buildReflectingFountain(lod0Group, geos, fountains, 0, 96, 11.5, mats.limestone, mats.waterSurface, mats.fountainRipple, mats.neonBlue, 0.9);
      buildAnchorMounts(interiorGroup, geos, spec.anchors, mats.brushedSteel, mats.interiorDisplayBacking, mats.lightSkylight);
      buildHumans(interiorGroup, geos, mats.darkHardwood, mats.lightSkylight, [[-14, 0.2, 4], [14, 0.2, 4], [0, 0.2, -12]]);
      break;
    }
  }

  // Add subtle animated courtyard fountain in Commons & working elevators in Archive & Exchange
  if (d.id === 'commons') {
    buildReflectingFountain(lod0Group, geos, fountains, 82, 24, 13.5, mats.travertine, mats.waterSurface, mats.fountainRipple, mats.neonAmber, 1.3);
  }
  if (d.id === 'archive') {
    buildGlassElevator(interiorGroup, geos, elevators, -16, -24, 52, mats.darkBronzeFin, mats.structuralGlass, mats.neonAmber, 0.6);
  }
  if (d.id === 'exchange') {
    buildGlassElevator(interiorGroup, geos, elevators, 24, 0, 38, mats.bronze, mats.structuralGlass, mats.neonAmber, 1.7);
  }

  return { lod0Group, lod1Group, lod3Group, interiorGroup, elevators, rotors, fountains };
}
