import * as THREE from 'three';
import type { RoomCompositionSpec } from '../../lib/nocturneRoomComposition';
import type {
  WorldDisplayDefinition,
  WorldDisplayPreviewType,
} from '../../lib/worldDisplayRegistry';
import type { WorldDisplayInteractionState } from '../../lib/worldDisplayController';
import type { NocturneMaterialLibrary } from './nocturneMaterials';

export interface DisplayKitContext {
  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  mats: {
    slateDark: THREE.Material;
    pedestalMarble: THREE.Material;
    displayScreen: THREE.Material;
    pinPaper: THREE.Material;
    ceilingBaffle: THREE.Material;
    lampShade: THREE.Material;
  };
  disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture>;
  getBezelMat: (tone: string) => THREE.Material;
  getAccentMat: (hex: string) => THREE.Material;
  addStaticPart?: (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    opts?: {
      parentX?: number;
      parentY?: number;
      parentZ?: number;
      parentRotY?: number;
      castShadow?: boolean;
      receiveShadow?: boolean;
    },
  ) => void;
}

export interface BuiltWorldDisplayHandle {
  displayId: string;
  roomId: string;
  hitMesh: THREE.Mesh;
  accentMat: THREE.MeshBasicMaterial;
  indicatorMat: THREE.MeshBasicMaterial;
  baseAccentHex: string;
  baseEmissiveColor: THREE.Color;
  hoverColor: THREE.Color;
  selectedColor: THREE.Color;
  disabledColor: THREE.Color;
}

function addPart(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  castShadow = false,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/**
 * Renders restrained geometric preview motifs directly inside the recessed display frame.
 * Zero CanvasTextures, zero screenshots, zero duplicated React route trees, zero rounded cards.
 */
function buildPreviewMotif(
  addStatic: (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => void,
  addDynamic: (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => void,
  ctx: DisplayKitContext,
  lib: NocturneMaterialLibrary,
  previewType: WorldDisplayPreviewType,
  bw: number,
  bh: number,
  darkSubstrate: boolean,
  accentMat: THREE.Material,
  trimMat: THREE.Material,
): void {
  const cardMat = darkSubstrate ? ctx.mats.slateDark : ctx.mats.pedestalMarble;
  const lineMat = darkSubstrate ? ctx.mats.ceilingBaffle : ctx.mats.slateDark;
  const box = ctx.unitBox;
  const addPart = (
    _ignored: unknown,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => {
    if (mat === accentMat) {
      addDynamic(geo, mat, w, h, d, x, y, z);
    } else {
      addStatic(geo, mat, w, h, d, x, y, z);
    }
  };
  const hg = null;

  // Shared thin top architectural datum bar across every motif
  addPart(hg, box, lib.bronze, bw * 0.92, 0.032, 0.018, 0, bh * 0.34, 0.004);
  addPart(hg, box, accentMat, bw * 0.24, 0.055, 0.022, -bw * 0.34, bh * 0.41, 0.008);
  addPart(hg, box, trimMat, bw * 0.1, 0.04, 0.02, bw * 0.4, bh * 0.41, 0.006);

  switch (previewType) {
    case 'kanban': {
      const cols = 4;
      const colW = bw * 0.2;
      const gap = bw * 0.028;
      const startX = -((cols - 1) * (colW + gap)) * 0.5;
      for (let c = 0; c < cols; c++) {
        const cx = startX + c * (colW + gap);
        addPart(hg, box, cardMat, colW, bh * 0.62, 0.016, cx, -bh * 0.04, 0.003);
        addPart(hg, box, c === 1 ? accentMat : lib.bronze, colW * 0.78, 0.04, 0.02, cx, bh * 0.22, 0.007);
        const rows = 2 + (c % 2);
        for (let r = 0; r < rows; r++) {
          addPart(hg, box, lineMat, colW * 0.76, 0.06, 0.02, cx, bh * 0.08 - r * 0.16 * bh, 0.007);
        }
      }
      return;
    }
    case 'telemetry': {
      // Wide metric strip + multi-bar graph + side status column
      addPart(hg, box, cardMat, bw * 0.62, bh * 0.56, 0.016, -bw * 0.14, -bh * 0.05, 0.003);
      addPart(hg, box, cardMat, bw * 0.26, bh * 0.56, 0.016, bw * 0.33, -bh * 0.05, 0.003);
      const bars = 7;
      for (let i = 0; i < bars; i++) {
        const hFrac = 0.12 + ((i * 37) % 10) * 0.038;
        const bx = -bw * 0.38 + i * (bw * 0.08);
        addPart(
          hg,
          box,
          i === bars - 2 ? accentMat : lineMat,
          bw * 0.048,
          bh * hFrac,
          0.022,
          bx,
          -bh * 0.28 + bh * hFrac * 0.5,
          0.008,
        );
      }
      for (let s = 0; s < 3; s++) {
        addPart(hg, box, s === 0 ? accentMat : lib.bronze, bw * 0.18, 0.045, 0.022, bw * 0.33, bh * 0.12 - s * 0.16 * bh, 0.008);
      }
      return;
    }
    case 'timeline': {
      // Horizontal horizon axis with staggered milestone blocks
      addPart(hg, box, accentMat, bw * 0.88, 0.038, 0.022, 0, 0, 0.008);
      const marks = 5;
      for (let i = 0; i < marks; i++) {
        const mx = -bw * 0.36 + i * (bw * 0.18);
        const dir = i % 2 === 0 ? 1 : -1;
        addPart(hg, box, lib.bronze, 0.03, bh * 0.16, 0.02, mx, dir * bh * 0.09, 0.007);
        addPart(hg, box, cardMat, bw * 0.14, bh * 0.14, 0.018, mx, dir * bh * 0.21, 0.006);
      }
      return;
    }
    case 'ledger': {
      // Crisp tabular ledger rows representing isolated economy registries
      for (let r = 0; r < 5; r++) {
        const ry = bh * 0.2 - r * (bh * 0.12);
        addPart(hg, box, cardMat, bw * 0.88, bh * 0.08, 0.016, 0, ry, 0.003);
        addPart(hg, box, r === 0 ? accentMat : lib.bronze, bw * 0.16, 0.028, 0.022, -bw * 0.33, ry, 0.008);
        addPart(hg, box, lineMat, bw * 0.28, 0.022, 0.02, 0, ry, 0.008);
        addPart(hg, box, r === 0 ? accentMat : lineMat, bw * 0.14, 0.026, 0.022, bw * 0.34, ry, 0.008);
      }
      return;
    }
    case 'arena': {
      // Symmetrical competitive bracket & ranking podium bars
      addPart(hg, box, cardMat, bw * 0.26, bh * 0.56, 0.016, -bw * 0.31, -bh * 0.04, 0.003);
      addPart(hg, box, cardMat, bw * 0.26, bh * 0.56, 0.016, bw * 0.31, -bh * 0.04, 0.003);
      addPart(hg, box, accentMat, bw * 0.14, bh * 0.42, 0.022, 0, -bh * 0.11, 0.009);
      addPart(hg, box, lib.bronze, bw * 0.1, bh * 0.28, 0.02, -bw * 0.12, -bh * 0.18, 0.007);
      addPart(hg, box, trimMat, bw * 0.1, bh * 0.2, 0.02, bw * 0.12, -bh * 0.22, 0.007);
      return;
    }
    case 'curriculum': {
      // Tiered syllabus rail & central presentation plane
      addPart(hg, box, cardMat, bw * 0.22, bh * 0.58, 0.016, -bw * 0.34, -bh * 0.04, 0.003);
      addPart(hg, box, cardMat, bw * 0.62, bh * 0.58, 0.016, bw * 0.12, -bh * 0.04, 0.003);
      addPart(hg, box, accentMat, bw * 0.42, bh * 0.06, 0.022, bw * 0.04, bh * 0.12, 0.008);
      for (let i = 0; i < 4; i++) {
        addPart(hg, box, i === 0 ? accentMat : lineMat, bw * 0.15, 0.032, 0.02, -bw * 0.34, bh * 0.16 - i * bh * 0.12, 0.008);
      }
      addPart(hg, box, lineMat, bw * 0.48, 0.028, 0.02, bw * 0.07, -bh * 0.04, 0.008);
      addPart(hg, box, lineMat, bw * 0.38, 0.028, 0.02, bw * 0.02, -bh * 0.16, 0.008);
      return;
    }
    case 'editorial': {
      // Architectural broadsheet two-column reading layout
      addPart(hg, box, cardMat, bw * 0.42, bh * 0.58, 0.016, -bw * 0.23, -bh * 0.04, 0.003);
      addPart(hg, box, cardMat, bw * 0.42, bh * 0.58, 0.016, bw * 0.23, -bh * 0.04, 0.003);
      for (let l = 0; l < 4; l++) {
        const ly = bh * 0.14 - l * bh * 0.11;
        addPart(hg, box, l === 0 ? accentMat : lineMat, bw * 0.32, 0.026, 0.02, -bw * 0.23, ly, 0.008);
        addPart(hg, box, lineMat, bw * (0.28 + (l % 2) * 0.05), 0.026, 0.02, bw * 0.23, ly, 0.008);
      }
      return;
    }
    case 'forum': {
      // Horizontal threaded conversation bands
      for (let i = 0; i < 4; i++) {
        const indent = i % 2 === 1 ? bw * 0.06 : 0;
        const fy = bh * 0.18 - i * bh * 0.15;
        addPart(hg, box, cardMat, bw * 0.84 - indent, bh * 0.1, 0.016, indent * 0.5, fy, 0.003);
        addPart(hg, box, i === 0 ? accentMat : lib.bronze, 0.045, bh * 0.1, 0.022, -bw * 0.4 + indent, fy, 0.008);
        addPart(hg, box, lineMat, bw * 0.5, 0.026, 0.02, -bw * 0.06 + indent * 0.5, fy, 0.008);
      }
      return;
    }
    case 'auth':
    case 'settings': {
      // Focused central terminal aperture & clean horizontal control rules
      addPart(hg, box, cardMat, bw * 0.52, bh * 0.56, 0.018, 0, -bh * 0.04, 0.003);
      addPart(hg, box, accentMat, bw * 0.34, 0.045, 0.022, 0, bh * 0.14, 0.008);
      addPart(hg, box, lineMat, bw * 0.34, 0.032, 0.022, 0, bh * 0.02, 0.008);
      addPart(hg, box, lineMat, bw * 0.34, 0.032, 0.022, 0, -bh * 0.1, 0.008);
      addPart(hg, box, accentMat, bw * 0.18, 0.055, 0.024, 0, -bh * 0.22, 0.009);
      return;
    }
    default: {
      // 'directory': left nav rail + header band + 3 sharp architectural tiles
      addPart(hg, box, cardMat, bw * 0.16, bh * 0.62, 0.016, -bw * 0.37, -bh * 0.05, 0.003);
      addPart(hg, box, accentMat, bw * 0.11, 0.045, 0.022, -bw * 0.37, bh * 0.14, 0.008);
      addPart(hg, box, lib.bronze, bw * 0.1, 0.035, 0.022, -bw * 0.37, bh * 0.03, 0.008);
      addPart(hg, box, lib.bronze, bw * 0.1, 0.035, 0.022, -bw * 0.37, -bh * 0.08, 0.008);
      addPart(hg, box, cardMat, bw * 0.68, bh * 0.15, 0.016, bw * 0.1, bh * 0.16, 0.003);
      addPart(hg, box, accentMat, bw * 0.22, 0.042, 0.022, -bw * 0.1, bh * 0.16, 0.008);
      for (let c = 0; c < 3; c++) {
        const cx = -bw * 0.13 + c * (bw * 0.23);
        addPart(hg, box, cardMat, bw * 0.2, bh * 0.4, 0.016, cx, -bh * 0.17, 0.003);
        addPart(hg, box, c === 0 ? accentMat : lib.bronze, bw * 0.14, 0.032, 0.022, cx - bw * 0.01, -bh * 0.03, 0.008);
        addPart(hg, box, lineMat, bw * 0.15, 0.024, 0.02, cx, -bh * 0.14, 0.008);
        addPart(hg, box, lineMat, bw * 0.11, 0.024, 0.02, cx - bw * 0.02, -bh * 0.22, 0.008);
      }
    }
  }
}

/**
 * Builds one physical architectural display anchor driven by the unified `WorldDisplayDefinition`.
 * Reuses shared unit geometries & cached materials; disposes its per-display accent materials cleanly.
 */
export function buildWorldDisplayAnchor(
  parent: THREE.Group,
  ctx: DisplayKitContext,
  lib: NocturneMaterialLibrary,
  comp: RoomCompositionSpec,
  display: WorldDisplayDefinition,
  wsTargetId: string,
  interactableMeshes: THREE.Mesh[],
): BuiltWorldDisplayHandle {
  const flY = comp.dimensions.floorY;
  const hg = new THREE.Group();
  hg.name = display.id;
  hg.position.set(
    comp.hudMount.localCenter.x,
    comp.hudMount.localCenter.y - flY,
    comp.hudMount.localCenter.z,
  );
  hg.rotation.y = comp.hudMount.rotationY;

  const bw = comp.hudMount.widthM;
  const bh = comp.hudMount.heightM;
  const trimMat = ctx.getBezelMat(display.appearance.bezelTone);
  const screenBgMat = display.appearance.darkSubstrate
    ? ctx.mats.displayScreen
    : ctx.mats.pinPaper;

  // Dedicated per-display emissive accent & status indicator materials for crisp hover/select feedback
  const baseEmissiveColor = new THREE.Color(display.appearance.accent);
  const hoverColor = baseEmissiveColor.clone().lerp(new THREE.Color('#ffffff'), 0.35);
  const selectedColor = new THREE.Color('#ffffff');
  const disabledColor = new THREE.Color('#64748b');

  const accentMat = new THREE.MeshBasicMaterial({ color: baseEmissiveColor });
  const indicatorMat = new THREE.MeshBasicMaterial({ color: baseEmissiveColor });
  ctx.disposables.push(accentMat, indicatorMat);

  // Frame proportions vary distinctly by displayType (architectural, not generic boxes)
  const dt = display.appearance.displayType;
  const bt = dt === 'ops-telemetry' || dt === 'arena-board' ? 0.16 : dt === 'gallery-panel' ? 0.095 : 0.12;
  const depth = dt === 'vault-slate' ? 0.22 : dt === 'gallery-panel' ? 0.11 : 0.15;

  const anchorParent = {
    parentX: comp.hudMount.localCenter.x,
    parentY: comp.hudMount.localCenter.y - flY,
    parentZ: comp.hudMount.localCenter.z,
    parentRotY: comp.hudMount.rotationY,
    castShadow: false,
    receiveShadow: true,
  };
  const addStatic = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => {
    if (ctx.addStaticPart) {
      ctx.addStaticPart(geo, mat, w, h, d, x, y, z, anchorParent);
    } else {
      addPart(hg, geo, mat, w, h, d, x, y, z);
    }
  };
  const addDynamic = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => {
    addPart(hg, geo, mat, w, h, d, x, y, z);
  };

  // Perimeter bezel frame
  addStatic(ctx.unitBox, trimMat, bw + bt * 2, bt, depth, 0, bh * 0.5 + bt * 0.5, -0.02);
  addStatic(ctx.unitBox, trimMat, bw + bt * 2, bt, depth, 0, -(bh * 0.5 + bt * 0.5), -0.02);
  addStatic(ctx.unitBox, trimMat, bt, bh, depth, -(bw * 0.5 + bt * 0.5), 0, -0.02);
  addStatic(ctx.unitBox, trimMat, bt, bh, depth, bw * 0.5 + bt * 0.5, 0, -0.02);

  const isFreestandingAtrium =
    display.roomId === 'cn-arrival-atrium' || display.roomId === 'ac-entrance';
  if (isFreestandingAtrium) {
    // Grounded architectural pedestal legs & clean finished rear backing panel (no floating screen or bare cleats)
    const displayBottomY = comp.hudMount.localCenter.y - flY - (bh * 0.5 + bt);
    const legH = Math.max(0.2, displayBottomY);
    const legSpanX = Math.max(0.8, bw * 0.36);
    for (const side of [-1, 1]) {
      addStatic(ctx.unitBox, trimMat, 0.22, legH, 0.28, side * legSpanX, -(bh * 0.5 + bt) - legH * 0.5, -0.04);
      addStatic(ctx.unitBox, lib.bronze, 0.42, 0.08, 0.48, side * legSpanX, -(comp.hudMount.localCenter.y - flY) + 0.04, -0.04);
    }
    // Clean rear architectural enclosure panel so the back side reads intentionally from the entrance doorway
    addStatic(ctx.unitBox, trimMat, bw + bt * 1.4, bh + bt * 1.4, 0.08, 0, 0, -depth * 0.5 - 0.04);
    addStatic(ctx.unitBox, lib.bronze, bw * 0.82, 0.08, 0.04, 0, bh * 0.22, -depth * 0.5 - 0.09);
    addStatic(ctx.unitBox, lib.bronze, bw * 0.82, 0.08, 0.04, 0, -bh * 0.22, -depth * 0.5 - 0.09);
  } else {
    // Structural rear cleats anchoring wall-mounted frame flush into wall
    for (const [cx, cy] of [
      [-bw * 0.38, bh * 0.34],
      [bw * 0.38, bh * 0.34],
      [-bw * 0.38, -bh * 0.34],
      [bw * 0.38, -bh * 0.34],
    ] as const) {
      addStatic(ctx.unitBox, trimMat, 0.14, 0.22, 0.18, cx, cy, -0.14);
    }
  }

  // Display-type architectural accents
  if (dt === 'gallery-panel' || dt === 'monument-wall') {
    // Slender top cornice overhang + bronze bottom sill ledge
    addStatic(ctx.unitBox, lib.bronze, bw + bt * 2.6, 0.06, 0.26, 0, bh * 0.5 + bt + 0.04, 0.04);
    addStatic(ctx.unitBox, trimMat, bw + bt * 2.4, 0.08, 0.22, 0, -(bh * 0.5 + bt + 0.03), 0.03);
  } else if (dt === 'ops-telemetry' || dt === 'arena-board') {
    // Flanking vertical side light ears framing high-priority telemetry & arena screens
    for (const s of [-1, 1]) {
      addDynamic(ctx.unitBox, accentMat, 0.045, bh * 0.62, 0.04, s * (bw * 0.5 + bt + 0.05), 0, 0.03);
    }
  } else if (dt === 'academy-lectern') {
    // Warm timber lower chalk rail anchoring lecture & studio screens
    addStatic(ctx.unitBox, lib.warmTimber, bw + bt * 2.2, 0.08, 0.24, 0, -(bh * 0.5 + bt + 0.02), 0.06);
  } else if (dt === 'archive-folio') {
    // Twin brass bookmark vertical fins flanking walnut folio frame
    for (const s of [-1, 1]) {
      addStatic(ctx.unitBox, lib.bronze, 0.06, bh + bt * 2, 0.18, s * (bw * 0.5 + bt + 0.03), 0, 0.01);
    }
  }

  // Restrained upper emissive accent rail + right-hand status affordance beacon
  addDynamic(ctx.unitBox, accentMat, bw + bt * 2, 0.045, 0.055, 0, bh * 0.5 + bt + 0.025, 0.028);
  addDynamic(ctx.unitCyl, indicatorMat, 0.09, 0.03, 0.09, bw * 0.5 - 0.18, -(bh * 0.5 + bt * 0.5), 0.065);

  // Subtle top-left architectural sector nameplate backing strip seated flush onto the upper rail
  addStatic(ctx.unitBox, lib.bronze, Math.min(1.8, bw * 0.3), 0.12, 0.04, -bw * 0.34, bh * 0.5 + bt + 0.095, 0.015);

  // Recessed interactive display hit plane — ONLY this mesh triggers world-display selection
  const hitMesh = addPart(hg, ctx.unitBox, screenBgMat, bw, bh, 0.04, 0, 0, -0.025, false);
  hitMesh.name = `${display.id}:screen`;
  hitMesh.userData = {
    interactableId: wsTargetId,
    worldDisplayId: display.id,
    worldDisplayRoomId: display.roomId,
    worldDisplayRoute: display.destination.concreteRoute,
    interactionKind: 'world-display',
  };

  buildPreviewMotif(
    addStatic,
    addDynamic,
    ctx,
    lib,
    display.appearance.previewType,
    bw,
    bh,
    display.appearance.darkSubstrate,
    accentMat,
    trimMat,
  );

  interactableMeshes.push(hitMesh);
  parent.add(hg);

  return {
    displayId: display.id,
    roomId: display.roomId,
    hitMesh,
    accentMat,
    indicatorMat,
    baseAccentHex: display.appearance.accent,
    baseEmissiveColor,
    hoverColor,
    selectedColor,
    disabledColor,
  };
}

/** Update subtle emissive accent & indicator feedback with zero mesh rebuilds or GC churn. */
export function applyDisplayVisualState(
  handle: BuiltWorldDisplayHandle,
  state: WorldDisplayInteractionState,
): void {
  switch (state) {
    case 'disabled':
      handle.accentMat.color.copy(handle.disabledColor);
      handle.indicatorMat.color.copy(handle.disabledColor);
      break;
    case 'selected':
    case 'activating':
      handle.accentMat.color.copy(handle.selectedColor);
      handle.indicatorMat.color.copy(handle.selectedColor);
      break;
    case 'hover':
    case 'focus':
      handle.accentMat.color.copy(handle.hoverColor);
      handle.indicatorMat.color.copy(handle.selectedColor);
      break;
    default:
      handle.accentMat.color.copy(handle.baseEmissiveColor);
      handle.indicatorMat.color.copy(handle.baseEmissiveColor);
      break;
  }
}
