import * as THREE from 'three';
import type { ChamberArtifactSpec, IllustratedArtifactKind } from '../../lib/illustratedSpatialSystem';
import type { IllustratedMaterialKit } from './illustratedMaterials';

/**
 * Composite 5–12 part cel-shaded, ink-outlined 3D illustrated artifacts.
 *
 * Every Academy chamber and the central navigation hub has its own bespoke
 * tactile miniature sculpture grounded with a radial contact shadow disc and
 * driven by subtle idle/spring animation handles.
 */

export interface BuiltIllustratedArtifact {
  root: THREE.Group;
  heroGroup: THREE.Group;
  shadowDisc: THREE.Mesh;
  animate: (timeSec: number, hoverBoost: number) => void;
}

function makeRoundedBox(w: number, h: number, d: number, r = 0.05): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.45, hh * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw, hh - cr);
  shape.quadraticCurveTo(hw, hh, hw - cr, hh);
  shape.lineTo(-hw + cr, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: true,
    bevelThickness: Math.min(0.03, r * 0.5),
    bevelSize: Math.min(0.025, r * 0.45),
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.center();
  return geo;
}

function buildBook(
  kit: IllustratedMaterialKit,
  width: number,
  height: number,
  depth: number,
  coverHex: string,
  pageHex = '#faf2df',
  stripeHex = '#e6b85c',
): THREE.Group {
  const g = new THREE.Group();
  // Bottom cover
  const bot = kit.addStylizedMesh(g, makeRoundedBox(width, height * 0.2, depth, 0.03), coverHex, { outlineThickness: 0.065 });
  bot.position.y = -height * 0.4;
  // Top cover
  const top = kit.addStylizedMesh(g, makeRoundedBox(width, height * 0.2, depth, 0.03), coverHex, { outlineThickness: 0.065 });
  top.position.y = height * 0.4;
  // Page block recessed slightly on 3 sides
  const pages = kit.addStylizedMesh(g, new THREE.BoxGeometry(width * 0.9, height * 0.62, depth * 0.92), pageHex, { outlineThickness: 0.04 });
  pages.position.set(width * 0.02, 0, 0);
  // Spine
  const spine = kit.addStylizedMesh(g, new THREE.BoxGeometry(width * 0.14, height * 0.98, depth * 1.01), coverHex, { outlineThickness: 0.055 });
  spine.position.set(-width * 0.44, 0, 0);
  // Gilt band on spine
  const band = kit.addStylizedMesh(g, new THREE.BoxGeometry(width * 0.16, height * 0.18, depth * 1.04), stripeHex, { noEdges: true, outlineThickness: 0.04 });
  band.position.set(-width * 0.44, height * 0.16, 0);
  return g;
}

function buildCompassFolio(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.38, 0.46);
  root.add(shadowDisc);

  // Angled open folio
  const folio = new THREE.Group();
  folio.position.set(0, 0.42, 0);
  folio.rotation.set(0.28, -0.22, 0.05);
  heroGroup.add(folio);

  const cover = kit.addStylizedMesh(folio, makeRoundedBox(1.92, 0.12, 1.38, 0.05), spec.primaryColorHex, { outlineThickness: 0.05 });
  cover.position.y = -0.04;

  const leftPage = kit.addStylizedMesh(folio, new THREE.BoxGeometry(0.84, 0.06, 1.18), '#faf3e3', { outlineThickness: 0.04 });
  leftPage.position.set(-0.44, 0.06, 0);
  leftPage.rotation.z = -0.06;

  const rightPage = kit.addStylizedMesh(folio, new THREE.BoxGeometry(0.84, 0.06, 1.18), '#f5ecd6', { outlineThickness: 0.04 });
  rightPage.position.set(0.44, 0.06, 0);
  rightPage.rotation.z = 0.06;

  // Bookmark ribbon
  const ribbon = kit.addStylizedMesh(folio, new THREE.BoxGeometry(0.14, 0.05, 0.56), spec.accentColorHex, { outlineThickness: 0.06 });
  ribbon.position.set(0.18, 0.11, 0.52);
  ribbon.rotation.y = 0.12;

  // Hovering brass compass rose above the folio
  const compass = new THREE.Group();
  compass.position.set(0.05, 1.28, 0.05);
  heroGroup.add(compass);

  kit.addStylizedMesh(compass, new THREE.TorusGeometry(0.56, 0.075, 10, 28), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.09 });
  const dial = kit.addStylizedMesh(compass, new THREE.CylinderGeometry(0.49, 0.49, 0.1, 20), '#faf3e3', { outlineThickness: 0.05 });
  dial.rotation.x = Math.PI * 0.5;
  const needle = new THREE.Group();
  needle.position.z = 0.07;
  compass.add(needle);
  const north = kit.addStylizedMesh(needle, new THREE.ConeGeometry(0.11, 0.36, 4), spec.accentColorHex, { outlineThickness: 0.09 });
  north.position.y = 0.18;
  const south = kit.addStylizedMesh(needle, new THREE.ConeGeometry(0.11, 0.36, 4), spec.primaryColorHex, { outlineThickness: 0.09 });
  south.rotation.z = Math.PI;
  south.position.y = -0.18;
  kit.addStylizedMesh(needle, new THREE.SphereGeometry(0.085, 12, 10), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.1 });

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.45) * spec.floatAmplitude + hover * 0.12;
      compass.position.y = 1.28 + Math.sin(t * 2.1 + 0.6) * 0.055;
      compass.rotation.z = Math.sin(t * 1.1) * 0.09;
      needle.rotation.z = Math.sin(t * 1.7) * 0.38 + hover * 0.6;
    },
  };
}

function buildGrimoireStack(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.32, 0.48);
  root.add(shadowDisc);

  const b1 = buildBook(kit, 1.56, 0.36, 1.12, spec.primaryColorHex, '#faf3e3', spec.secondaryColorHex);
  b1.position.set(0, 0.22, 0);
  b1.rotation.y = 0.12;
  heroGroup.add(b1);

  const b2 = buildBook(kit, 1.38, 0.32, 0.98, spec.secondaryColorHex, '#f6ebd5', '#faf3e3');
  b2.position.set(-0.08, 0.56, 0.05);
  b2.rotation.y = -0.28;
  heroGroup.add(b2);

  const b3 = buildBook(kit, 1.18, 0.28, 0.86, spec.accentColorHex, '#fbf6e9', spec.secondaryColorHex);
  b3.position.set(0.06, 0.94, -0.02);
  b3.rotation.y = 0.24;
  heroGroup.add(b3);

  // Floating spark diamond & bookmark charm
  const gem = kit.addStylizedMesh(heroGroup, new THREE.OctahedronGeometry(0.18, 0), '#f6d575', {
    emissive: '#e6b85c',
    emissiveIntensity: 0.32,
    outlineThickness: 0.09,
  });
  gem.position.set(0.76, 1.48, 0.35);

  const charm = kit.addStylizedMesh(heroGroup, new THREE.OctahedronGeometry(0.12, 0), '#73d4c2', {
    emissive: '#45b8a4',
    emissiveIntensity: 0.24,
    outlineThickness: 0.09,
  });
  charm.position.set(-0.74, 1.24, -0.22);

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.4) * spec.floatAmplitude + hover * 0.1;
      b3.position.y = 0.94 + Math.sin(t * 1.9 + 0.5) * 0.09 + hover * 0.08;
      b3.rotation.z = Math.sin(t * 1.1) * 0.04;
      gem.rotation.y = t * 1.4;
      gem.position.y = 1.48 + Math.sin(t * 2.3) * 0.08;
      charm.rotation.y = -t * 1.2;
      charm.position.y = 1.24 + Math.cos(t * 2.0) * 0.07;
    },
  };
}

function buildBlueprintMaquette(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.42, 0.45);
  root.add(shadowDisc);

  // Gridded plinth base
  const base = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.88, 0.2, 1.48, 0.06), '#f2e8d4', { outlineThickness: 0.04 });
  base.position.y = 0.14;

  // Tiered architectural towers
  const t1 = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.56, 1.12, 0.52), spec.primaryColorHex, { outlineThickness: 0.06 });
  t1.position.set(-0.34, 0.8, -0.18);

  const t1Roof = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.62, 0.1, 0.58), spec.secondaryColorHex, { outlineThickness: 0.05 });
  t1Roof.position.set(-0.34, 1.4, -0.18);

  const t2 = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.48, 0.72, 0.48), spec.accentColorHex, { outlineThickness: 0.06 });
  t2.position.set(0.36, 0.6, 0.18);

  const bridge = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.76, 0.12, 0.26), '#faf3e3', { outlineThickness: 0.06 });
  bridge.position.set(0.02, 0.82, 0.0);

  const dome = kit.addStylizedMesh(heroGroup, new THREE.SphereGeometry(0.24, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.09 });
  dome.position.set(0.36, 0.96, 0.18);

  // Floating brass drafting dividers above
  const dividers = new THREE.Group();
  dividers.position.set(-0.08, 1.62, 0.22);
  dividers.rotation.z = 0.22;
  heroGroup.add(dividers);

  const legL = kit.addStylizedMesh(dividers, new THREE.CylinderGeometry(0.032, 0.012, 0.86, 8), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.14 });
  legL.position.set(-0.18, -0.22, 0);
  legL.rotation.z = -0.32;
  const legR = kit.addStylizedMesh(dividers, new THREE.CylinderGeometry(0.032, 0.012, 0.86, 8), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.14 });
  legR.position.set(0.18, -0.22, 0);
  legR.rotation.z = 0.32;
  kit.addStylizedMesh(dividers, new THREE.SphereGeometry(0.1, 10, 8), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.12 }).position.y = 0.2;

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.2) * spec.floatAmplitude + hover * 0.08;
      dividers.position.y = 1.62 + Math.sin(t * 1.8) * 0.06;
      dividers.rotation.y = Math.sin(t * 0.9) * 0.35;
    },
  };
}

function buildAlchemicalTerminal(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.38, 0.48);
  root.add(shadowDisc);

  // Retro illustrated monitor casing
  const body = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.42, 1.06, 0.96, 0.12), '#e8dec9', { outlineThickness: 0.048 });
  body.position.set(-0.12, 0.78, -0.06);

  // Screen bezel & glowing screen
  const bezel = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.16, 0.78, 0.1, 0.07), spec.primaryColorHex, { outlineThickness: 0.04 });
  bezel.position.set(-0.12, 0.82, 0.42);
  const screen = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.98, 0.62, 0.04), '#303b64', {
    emissive: spec.secondaryColorHex,
    emissiveIntensity: 0.36,
    noEdges: true,
    outlineThickness: 0.02,
  });
  screen.position.set(-0.12, 0.82, 0.47);

  // Slanted keyboard wedge
  const kb = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.46, 0.16, 0.56, 0.04), '#dcd0b8', { outlineThickness: 0.05 });
  kb.position.set(-0.12, 0.16, 0.52);
  kb.rotation.x = 0.24;

  // Stylized coding flask beside terminal
  const flask = new THREE.Group();
  flask.position.set(0.92, 0.34, 0.12);
  heroGroup.add(flask);
  kit.addStylizedMesh(flask, new THREE.ConeGeometry(0.32, 0.58, 12), spec.secondaryColorHex, {
    emissive: spec.secondaryColorHex,
    emissiveIntensity: 0.25,
    noEdges: true,
    outlineThickness: 0.08,
  });
  const neck = kit.addStylizedMesh(flask, new THREE.CylinderGeometry(0.11, 0.12, 0.32, 10), '#faf3e3', { noEdges: true, outlineThickness: 0.09 });
  neck.position.y = 0.38;

  // Floating logic cube above monitor
  const cube = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.34, 0.34, 0.34), spec.accentColorHex, {
    emissive: spec.accentColorHex,
    emissiveIntensity: 0.22,
    outlineThickness: 0.08,
  });
  cube.position.set(0.62, 1.54, 0.1);

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.35) * spec.floatAmplitude + hover * 0.09;
      cube.rotation.set(t * 0.9, t * 1.25, 0.3);
      cube.position.y = 1.54 + Math.sin(t * 2.1) * 0.09 + hover * 0.08;
      flask.rotation.z = Math.sin(t * 1.6) * 0.05;
    },
  };
}

function buildArchiveShelf(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.36, 0.48);
  root.add(shadowDisc);

  // Wooden bookshelf frame
  const cabinet = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.56, 1.68, 0.72, 0.06), spec.primaryColorHex, { outlineThickness: 0.045 });
  cabinet.position.set(0, 0.88, -0.04);

  // Recessed interior shelf planks
  const plank1 = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(1.36, 0.08, 0.62), '#faf0dc', { outlineThickness: 0.03 });
  plank1.position.set(0, 0.88, 0.06);
  const plank2 = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(1.36, 0.08, 0.62), '#faf0dc', { outlineThickness: 0.03 });
  plank2.position.set(0, 0.36, 0.06);

  // Colorful upright books on upper & lower shelves
  const palette = ['#4f7a9e', '#d97742', '#5ca37d', '#c45e66', '#6b64b8', '#e2b14f'];
  for (let i = 0; i < 6; i++) {
    const h = 0.42 + (i % 3) * 0.07;
    const book = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.16, h, 0.44), palette[i % palette.length], { outlineThickness: 0.07 });
    book.position.set(-0.48 + i * 0.19, 0.92 + h * 0.5, 0.18);
    if (i === 5) book.rotation.z = -0.18;
  }
  for (let i = 0; i < 4; i++) {
    const h = 0.34 + (i % 2) * 0.08;
    const book = kit.addStylizedMesh(heroGroup, new THREE.BoxGeometry(0.18, h, 0.44), palette[(i + 2) % palette.length], { outlineThickness: 0.07 });
    book.position.set(-0.44 + i * 0.24, 0.4 + h * 0.5, 0.18);
  }

  // Brass lantern perched on top right
  const lantern = new THREE.Group();
  lantern.position.set(0.42, 1.94, 0.12);
  heroGroup.add(lantern);
  kit.addStylizedMesh(lantern, new THREE.CylinderGeometry(0.16, 0.2, 0.26, 6), spec.secondaryColorHex, {
    emissive: '#f5be54',
    emissiveIntensity: 0.55,
    outlineThickness: 0.09,
  });
  const cap = kit.addStylizedMesh(lantern, new THREE.ConeGeometry(0.24, 0.18, 6), '#4a3d33', { outlineThickness: 0.09 });
  cap.position.y = 0.2;

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.15) * spec.floatAmplitude + hover * 0.08;
      lantern.rotation.y = Math.sin(t * 1.5) * 0.25;
    },
  };
}

function buildLectureLectern(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.32, 0.48);
  root.add(shadowDisc);

  // Curved stepped amphitheatre base
  const stage = kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.88, 1.0, 0.22, 16), '#e8dec9', { outlineThickness: 0.045 });
  stage.position.y = 0.11;

  // Podium pedestal
  const ped = kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.32, 0.46, 0.96, 8), spec.primaryColorHex, { outlineThickness: 0.055 });
  ped.position.y = 0.68;

  // Angled reading desk
  const desk = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.18, 0.12, 0.72, 0.04), spec.secondaryColorHex, { outlineThickness: 0.055 });
  desk.position.set(0, 1.18, 0.05);
  desk.rotation.x = 0.32;

  // Hanging acoustic pennant banner
  const playBadge = kit.addStylizedMesh(heroGroup, new THREE.ConeGeometry(0.28, 0.42, 3), '#faf3e3', { outlineThickness: 0.07 });
  playBadge.rotation.z = -Math.PI * 0.5;
  playBadge.position.set(0.05, 0.72, 0.45);

  // Floating cinema lens / clapper cone
  const cone = kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.34, 0.14, 0.54, 12), spec.accentColorHex, {
    emissive: spec.accentColorHex,
    emissiveIntensity: 0.22,
    outlineThickness: 0.07,
  });
  cone.position.set(0, 1.72, 0.1);
  cone.rotation.z = Math.PI * 0.5;

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.4) * spec.floatAmplitude + hover * 0.09;
      cone.position.y = 1.72 + Math.sin(t * 2.0) * 0.07;
      cone.rotation.y = Math.sin(t * 1.2) * 0.4;
    },
  };
}

function buildQuestTablet(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.26, 0.46);
  root.add(shadowDisc);

  // Parchment slab
  const tablet = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.22, 1.56, 0.18, 0.08), spec.primaryColorHex, { outlineThickness: 0.05 });
  tablet.position.set(-0.08, 0.9, 0);
  tablet.rotation.set(-0.1, 0.14, -0.06);

  // Ink writing lines
  for (let i = 0; i < 4; i++) {
    const line = kit.addStylizedMesh(
      tablet,
      new THREE.BoxGeometry(i === 3 ? 0.52 : 0.78, 0.065, 0.05),
      '#473d57',
      { noEdges: true, outlineThickness: 0.02 },
    );
    line.position.set(i === 3 ? -0.13 : 0, 0.42 - i * 0.24, 0.1);
  }

  // Wax seal medallion
  const seal = kit.addStylizedMesh(tablet, new THREE.CylinderGeometry(0.24, 0.26, 0.1, 14), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.09 });
  seal.rotation.x = Math.PI * 0.5;
  seal.position.set(0.32, -0.46, 0.13);

  // Floating quill stylus
  const quill = new THREE.Group();
  quill.position.set(0.72, 1.26, 0.24);
  quill.rotation.z = -0.42;
  heroGroup.add(quill);
  kit.addStylizedMesh(quill, new THREE.CylinderGeometry(0.03, 0.01, 0.95, 6), '#faf3e3', { noEdges: true, outlineThickness: 0.14 });
  const plume = kit.addStylizedMesh(quill, new THREE.SphereGeometry(0.18, 8, 8), spec.accentColorHex, { noEdges: true, outlineThickness: 0.1 });
  plume.scale.set(0.55, 1.85, 0.35);
  plume.position.y = 0.24;

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.45) * spec.floatAmplitude + hover * 0.1;
      quill.position.y = 1.26 + Math.sin(t * 2.4) * 0.07;
      quill.rotation.z = -0.42 + Math.sin(t * 2.2) * 0.08;
    },
  };
}

function buildForumTotem(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.3, 0.46);
  root.add(shadowDisc);

  // Timber signpost base
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.42, 0.5, 0.18, 12), '#9c6644', { outlineThickness: 0.05 }).position.y = 0.09;
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.09, 0.11, 1.65, 8), '#7a4d32', { noEdges: true, outlineThickness: 0.08 }).position.y = 0.92;

  // Speech bubbles at different heights
  const b1 = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.16, 0.56, 0.24, 0.16), spec.primaryColorHex, { outlineThickness: 0.055 });
  b1.position.set(-0.26, 0.88, 0.16);
  b1.rotation.y = 0.22;

  const b2 = kit.addStylizedMesh(heroGroup, makeRoundedBox(1.06, 0.5, 0.22, 0.15), spec.secondaryColorHex, { outlineThickness: 0.055 });
  b2.position.set(0.32, 1.38, -0.05);
  b2.rotation.y = -0.26;

  // Floating reply spark
  const spark = kit.addStylizedMesh(heroGroup, new THREE.OctahedronGeometry(0.18, 0), spec.accentColorHex, {
    emissive: spec.accentColorHex,
    emissiveIntensity: 0.25,
    outlineThickness: 0.09,
  });
  spark.position.set(0, 1.94, 0);

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.5) * spec.floatAmplitude + hover * 0.1;
      b1.position.y = 0.88 + Math.sin(t * 1.9) * 0.04;
      b2.position.y = 1.38 + Math.cos(t * 1.9) * 0.04;
      spark.rotation.y = t * 1.6;
    },
  };
}

function buildMentorAstrolabe(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.24, 0.44);
  root.add(shadowDisc);

  // Automaton lantern body centered inside spinning astrolabe rings
  const coreGroup = new THREE.Group();
  coreGroup.position.y = 1.1;
  heroGroup.add(coreGroup);

  kit.addStylizedMesh(coreGroup, new THREE.SphereGeometry(0.46, 18, 14), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.075 });
  // Cream face visor
  const visor = kit.addStylizedMesh(coreGroup, makeRoundedBox(0.54, 0.28, 0.18, 0.12), '#faf3e3', { noEdges: true, outlineThickness: 0.05 });
  visor.position.set(0, 0.04, 0.39);
  // Expressive inked eyes
  const eyeGeo = new THREE.SphereGeometry(0.065, 10, 8);
  const eyeMat = kit.makeToonMat('#1d192b', { emissive: spec.accentColorHex, emissiveIntensity: 0.45 });
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.12, 0.05, 0.47);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeR.position.set(0.12, 0.05, 0.47);
  coreGroup.add(eyeL, eyeR);
  // Scholar cap
  const hat = kit.addStylizedMesh(coreGroup, new THREE.ConeGeometry(0.38, 0.56, 8), spec.secondaryColorHex, { outlineThickness: 0.07 });
  hat.position.set(0, 0.58, -0.02);
  hat.rotation.x = -0.14;

  // Dual brass astrolabe rings
  const ring1 = new THREE.Group();
  ring1.position.y = 1.1;
  heroGroup.add(ring1);
  kit.addStylizedMesh(ring1, new THREE.TorusGeometry(0.84, 0.048, 8, 32), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.12 });

  const ring2 = new THREE.Group();
  ring2.position.y = 1.1;
  ring2.rotation.x = Math.PI * 0.36;
  heroGroup.add(ring2);
  kit.addStylizedMesh(ring2, new THREE.TorusGeometry(1.0, 0.04, 8, 32), spec.accentColorHex, { noEdges: true, outlineThickness: 0.13 });

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      const bob = Math.sin(t * 1.9) * spec.floatAmplitude;
      heroGroup.position.y = bob + hover * 0.12;
      ring1.rotation.y = t * 0.72;
      ring1.rotation.x = Math.sin(t * 0.8) * 0.3;
      ring2.rotation.y = -t * 0.54;
      ring2.rotation.z = Math.cos(t * 0.7) * 0.25;
      const blink = Math.sin(t * 0.9) > 0.985 ? 0.2 : 1;
      eyeL.scale.y = blink;
      eyeR.scale.y = blink;
    },
  };
}

function buildTrophyLaurel(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.26, 0.48);
  root.add(shadowDisc);

  // Stepped pedestal
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.62, 0.72, 0.22, 8), '#4a435c', { outlineThickness: 0.05 }).position.y = 0.11;
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.46, 0.56, 0.26, 8), '#e8dec9', { outlineThickness: 0.05 }).position.y = 0.34;

  // Chalice stem & bowl
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.14, 0.22, 0.42, 10), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.09 }).position.y = 0.64;
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.56, 0.28, 0.78, 12), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.06 }).position.y = 1.22;

  // Handles
  const hL = kit.addStylizedMesh(heroGroup, new THREE.TorusGeometry(0.24, 0.055, 8, 16, Math.PI * 1.15), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.11 });
  hL.position.set(-0.5, 1.24, 0);
  hL.rotation.z = Math.PI * 0.42;
  const hR = kit.addStylizedMesh(heroGroup, new THREE.TorusGeometry(0.24, 0.055, 8, 16, Math.PI * 1.15), spec.primaryColorHex, { noEdges: true, outlineThickness: 0.11 });
  hR.position.set(0.5, 1.24, 0);
  hR.rotation.z = -Math.PI * 1.56;

  // Orbiting star gems
  const starGroup = new THREE.Group();
  starGroup.position.y = 1.48;
  heroGroup.add(starGroup);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const star = kit.addStylizedMesh(
      starGroup,
      new THREE.OctahedronGeometry(0.15, 0),
      i === 0 ? spec.secondaryColorHex : i === 1 ? spec.accentColorHex : '#f9e28b',
      { emissive: spec.primaryColorHex, emissiveIntensity: 0.24, outlineThickness: 0.09 },
    );
    star.position.set(Math.cos(angle) * 0.88, Math.sin(angle * 2) * 0.18, Math.sin(angle) * 0.88);
  }

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.5) * spec.floatAmplitude + hover * 0.11;
      starGroup.rotation.y = t * 0.9;
    },
  };
}

function buildWorldWaystone(kit: IllustratedMaterialKit, spec: ChamberArtifactSpec): BuiltIllustratedArtifact {
  const root = new THREE.Group();
  const heroGroup = new THREE.Group();
  root.add(heroGroup);

  const shadowDisc = kit.makeContactShadow(1.26, 0.44);
  root.add(shadowDisc);

  // Carved stone base
  kit.addStylizedMesh(heroGroup, new THREE.CylinderGeometry(0.62, 0.8, 0.26, 6), '#e6dcc8', { outlineThickness: 0.05 }).position.y = 0.13;

  // Floating compass crystal
  const crystal = kit.addStylizedMesh(heroGroup, new THREE.OctahedronGeometry(0.56, 0), spec.primaryColorHex, {
    emissive: spec.primaryColorHex,
    emissiveIntensity: 0.28,
    outlineThickness: 0.065,
  });
  crystal.scale.set(0.84, 1.32, 0.84);
  crystal.position.y = 1.18;

  // Outer brass orbit ring
  const ring = kit.addStylizedMesh(heroGroup, new THREE.TorusGeometry(0.86, 0.055, 8, 28), spec.secondaryColorHex, { noEdges: true, outlineThickness: 0.11 });
  ring.position.y = 1.14;
  ring.rotation.x = Math.PI * 0.34;

  // Tiny satellite beacon
  const orb = kit.addStylizedMesh(heroGroup, new THREE.OctahedronGeometry(0.14, 0), spec.accentColorHex, {
    emissive: spec.accentColorHex,
    emissiveIntensity: 0.35,
    outlineThickness: 0.1,
  });
  orb.position.set(0.86, 1.14, 0);

  return {
    root,
    heroGroup,
    shadowDisc,
    animate: (t, hover) => {
      heroGroup.position.y = Math.sin(t * 1.55) * spec.floatAmplitude + hover * 0.1;
      crystal.rotation.y = t * 0.65;
      ring.rotation.z = t * 0.45;
      orb.position.set(Math.cos(t * 1.3) * 0.88, 1.14 + Math.sin(t * 2.6) * 0.16, Math.sin(t * 1.3) * 0.88);
    },
  };
}

export function buildIllustratedArtifact(
  kind: IllustratedArtifactKind,
  kit: IllustratedMaterialKit,
  spec: ChamberArtifactSpec,
): BuiltIllustratedArtifact {
  switch (kind) {
    case 'compass-folio':
      return buildCompassFolio(kit, spec);
    case 'grimoire-stack':
      return buildGrimoireStack(kit, spec);
    case 'blueprint-maquette':
      return buildBlueprintMaquette(kit, spec);
    case 'alchemical-terminal':
      return buildAlchemicalTerminal(kit, spec);
    case 'archive-shelf':
      return buildArchiveShelf(kit, spec);
    case 'lecture-lectern':
      return buildLectureLectern(kit, spec);
    case 'quest-tablet':
      return buildQuestTablet(kit, spec);
    case 'forum-totem':
      return buildForumTotem(kit, spec);
    case 'mentor-astrolabe':
      return buildMentorAstrolabe(kit, spec);
    case 'trophy-laurel':
      return buildTrophyLaurel(kit, spec);
    case 'world-waystone':
      return buildWorldWaystone(kit, spec);
  }
}
