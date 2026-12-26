import * as THREE from 'three';
import type { MegabuildingSpec } from '../../lib/nocturneBuildingSpecs';
import type { NocturneMaterialLibrary } from './nocturneMaterials';

/**
 * NOCTURNE — 5-Stage Architectural Builder for Real Enclosed Multi-Floor Megabuildings.
 *
 * Every building is generated directly from `MegabuildingSpec` (single source of truth
 * shared with `nocturnePhysics.ts`):
 *  Stage 1: Primary enclosed structural massing (walls, real doorway portals, floor slabs, roof parapet)
 *  Stage 2: Structural frame (columns, pilasters, spandrel beams, entrance portico canopy)
 *  Stage 3: Facade systems (recessed glazed window bands, fins/louvers, mechanical crown, silhouette tower/dome)
 *  Stage 4: Real multi-floor interiors (atrium railings, partitions, stepped stairs, elevator shaft & cab,
 *           sliding double doors, furniture, bookshelves, interactive stations, warm cove illumination)
 *  Stage 5: Restrained cool architectural neon accent lines (never defining structural silhouette)
 */

export interface SlidingDoorRig {
  doorId: string;
  leftLeaf: THREE.Object3D;
  rightLeaf: THREE.Object3D;
  baseLeftX: number;
  baseLeftZ: number;
  baseRightX: number;
  baseRightZ: number;
  slideAxis: 'x' | 'z';
  halfTravelM: number;
}

export interface ElevatorRig {
  elevatorId: string;
  cabGroup: THREE.Group;
  doorLeft: THREE.Mesh;
  doorRight: THREE.Mesh;
}

export interface BuiltMegabuilding {
  districtId: MegabuildingSpec['districtId'];
  root: THREE.Group;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod3Group: THREE.Group;
  interiorGroup: THREE.Group;
  doorRig: SlidingDoorRig;
  elevatorRig: ElevatorRig;
  interactableMeshes: THREE.Mesh[];
  occupancyMats: THREE.MeshStandardMaterial[];
}

function trackGeo<T extends THREE.BufferGeometry>(geos: THREE.BufferGeometry[], g: T): T {
  geos.push(g);
  return g;
}

function addBox(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w, h, d)), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

function pickPalette(spec: MegabuildingSpec, mats: NocturneMaterialLibrary) {
  const accentMat =
    spec.accentKey === 'cyan'
      ? mats.neonCyan
      : spec.accentKey === 'blue'
        ? mats.neonBlue
        : spec.accentKey === 'amber'
          ? mats.neonAmber
          : spec.accentKey === 'white'
            ? mats.lightPrimaryWhite
            : mats.lightAccentViolet;

  switch (spec.style) {
    case 'rotunda-civic':
      return {
        primary: mats.limestone,
        secondary: mats.polishedConcrete,
        trim: mats.titanium,
        fin: mats.gunmetal,
        floorMat: mats.travertine,
        interiorWall: mats.limestone,
        accent: accentMat,
      };
    case 'cantilever-studio':
      return {
        primary: mats.satinAluminium,
        secondary: mats.texturedConcrete,
        trim: mats.brushedSteel,
        fin: mats.anodizedAluminium,
        floorMat: mats.polishedConcrete,
        interiorWall: mats.compositePanel,
        accent: accentMat,
      };
    case 'terraced-court':
      return {
        primary: mats.basalt,
        secondary: mats.texturedConcrete,
        trim: mats.gunmetal,
        fin: mats.brushedSteel,
        floorMat: mats.polishedConcrete,
        interiorWall: mats.texturedConcrete,
        accent: accentMat,
      };
    case 'clerestory-archive':
      return {
        primary: mats.travertine,
        secondary: mats.limestone,
        trim: mats.darkBronzeFin,
        fin: mats.bronze,
        floorMat: mats.warmTimber,
        interiorWall: mats.travertine,
        accent: accentMat,
      };
    case 'panoramic-observatory':
      return {
        primary: mats.titanium,
        secondary: mats.limestone,
        trim: mats.brushedSteel,
        fin: mats.gunmetal,
        floorMat: mats.polishedConcrete,
        interiorWall: mats.satinAluminium,
        accent: accentMat,
      };
    case 'timber-commons':
      return {
        primary: mats.limestone,
        secondary: mats.warmTimber,
        trim: mats.darkBronzeFin,
        fin: mats.warmTimber,
        floorMat: mats.darkHardwood,
        interiorWall: mats.travertine,
        accent: accentMat,
      };
    case 'arena-frontier':
      return {
        primary: mats.gunmetal,
        secondary: mats.basalt,
        trim: mats.anodizedAluminium,
        fin: mats.titanium,
        floorMat: mats.basalt,
        interiorWall: mats.compositePanel,
        accent: accentMat,
      };
    case 'vault-exchange':
      return {
        primary: mats.travertine,
        secondary: mats.gunmetal,
        trim: mats.bronze,
        fin: mats.darkBronzeFin,
        floorMat: mats.polishedConcrete,
        interiorWall: mats.limestone,
        accent: accentMat,
      };
    case 'academy-quad':
      return {
        primary: mats.limestone,
        secondary: mats.satinAluminium,
        trim: mats.brushedSteel,
        fin: mats.warmTimber,
        floorMat: mats.travertine,
        interiorWall: mats.limestone,
        accent: accentMat,
      };
  }
}

/** Generate a crisp brushed-anodized architectural signage plate texture for entrances & directory stations */
function makeSignageTexture(title: string, subtitle: string, accentCss: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Subtle brushed-anodized dark slate gradient (avoids stark pitch-black sticker look)
  const bg = ctx.createLinearGradient(0, 0, 0, c.height);
  bg.addColorStop(0, '#1c2330');
  bg.addColorStop(0.5, '#131924');
  bg.addColorStop(1, '#0e131c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle horizontal brushed-metal sheen lines
  ctx.fillStyle = 'rgba(255, 255, 255, 0.022)';
  for (let y = 4; y < c.height; y += 6) {
    ctx.fillRect(0, y, c.width, 1);
  }

  // Fine inset metallic border bevel
  ctx.strokeStyle = 'rgba(210, 224, 242, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, c.width - 20, c.height - 20);

  // Restrained accent vertical keyline & fine bottom hairline
  ctx.fillStyle = accentCss;
  ctx.fillRect(10, 10, 5, c.height - 20);
  ctx.globalAlpha = 0.72;
  ctx.fillRect(10, c.height - 13, c.width - 20, 2);
  ctx.globalAlpha = 1;

  // Dynamic font fit so long titles retain generous horizontal breathing room
  const upperTitle = title.toUpperCase();
  const maxTextW = c.width - 96;
  let titlePx = 38;
  ctx.font = `600 ${titlePx}px Inter, system-ui, sans-serif`;
  while (titlePx > 24 && ctx.measureText(upperTitle).width > maxTextW) {
    titlePx -= 2;
    ctx.font = `600 ${titlePx}px Inter, system-ui, sans-serif`;
  }
  ctx.fillStyle = '#edf2f8';
  ctx.textBaseline = 'middle';
  ctx.fillText(upperTitle, 42, 50);

  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillStyle = '#9aaec8';
  ctx.fillText(subtitle.toUpperCase(), 42, 88);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function buildEnclosedMegabuilding(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
): BuiltMegabuilding {
  const root = new THREE.Group();
  root.position.set(spec.worldCenterX, 0, spec.worldCenterZ);
  root.name = `megabuilding-${spec.districtId}`;

  const lod3Group = new THREE.Group(); // Primary structural silhouette & exterior shell
  const lod1Group = new THREE.Group(); // Detailed facade fins, louvers, spandrels, portico, signage
  const lod0Group = new THREE.Group(); // Fine roofline mechanical detail, entrance frames, accent strips
  const interiorGroup = new THREE.Group(); // Real multi-floor interior architecture & furniture
  const interactableMeshes: THREE.Mesh[] = [];
  const occupancyMats: THREE.MeshStandardMaterial[] = [];

  const pal = pickPalette(spec, mats);
  const w = spec.widthM;
  const d = spec.depthM;
  const hw = w * 0.5;
  const hd = d * 0.5;
  const h = spec.shellHeightM;
  const accentHex =
    spec.accentKey === 'cyan'
      ? '#22d3ee'
      : spec.accentKey === 'blue'
        ? '#3b82f6'
        : spec.accentKey === 'amber'
          ? '#f59e0b'
          : spec.accentKey === 'white'
            ? '#e2e8f0'
            : '#a855f7';

  // ── STAGE 1: Primary Enclosed Shell, Doorway Cutout, Floor Slabs & Roof Parapet ──
  for (const ws of spec.walls) {
    if (ws.kind === 'exterior') {
      const mat = ws.glazed ? pal.primary : pal.secondary;
      addBox(lod3Group, geos, ws.w, ws.h, ws.d, mat, ws.x, ws.y, ws.z, true, true);
    } else if (ws.kind === 'slab') {
      // Ground & upper balcony floor slabs match physics bounds verbatim
      addBox(lod3Group, geos, ws.w, ws.h, ws.d, pal.floorMat, ws.x, ws.y, ws.z, false, true);
    } else if (ws.kind === 'pillar') {
      addBox(interiorGroup, geos, ws.w, ws.h, ws.d, pal.trim, ws.x, ws.y, ws.z, true, true);
    } else if (ws.kind === 'partition') {
      addBox(interiorGroup, geos, ws.w, ws.h, ws.d, pal.interiorWall, ws.x, ws.y, ws.z, true, true);
    } else if (ws.kind === 'railing') {
      // Glass balustrade panel + brushed metal top handrail
      addBox(interiorGroup, geos, ws.w, ws.h - 0.12, ws.d * 0.45, mats.clearGlass, ws.x, ws.y - 0.06, ws.z, false, false);
      addBox(interiorGroup, geos, ws.w, 0.1, Math.max(0.14, ws.d * 0.8), pal.trim, ws.x, ws.y + ws.h * 0.5 - 0.05, ws.z, false, true);
    }
  }

  // Deep monumental roof perimeter slab framing a central sunlit glass atrium skylight
  const roofThick = 1.6;
  const roofY = h + roofThick * 0.5;
  const skyW = spec.atriumWidthM + 4;
  const skyD = spec.atriumDepthM + 4;
  const sideRoofW = (w - skyW) * 0.5 + 1.4;
  const sideRoofD = (d - skyD) * 0.5 + 1.4;

  // 4 solid perimeter roof decks with generous overhang eaves
  addBox(lod3Group, geos, w + 4.4, roofThick, sideRoofD + 1.2, pal.secondary, 0, roofY, -(skyD * 0.5 + sideRoofD * 0.5), true, true);
  addBox(lod3Group, geos, w + 4.4, roofThick, sideRoofD + 1.2, pal.secondary, 0, roofY, skyD * 0.5 + sideRoofD * 0.5, true, true);
  addBox(lod3Group, geos, sideRoofW + 1.2, roofThick, skyD, pal.secondary, -(skyW * 0.5 + sideRoofW * 0.5), roofY, 0, true, true);
  addBox(lod3Group, geos, sideRoofW + 1.2, roofThick, skyD, pal.secondary, skyW * 0.5 + sideRoofW * 0.5, roofY, 0, true, true);

  // Atrium skylight glazing & structural steel ribs letting daylight illuminate interiors
  const skylight = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(skyW, 0.25, skyD)),
    mats.structuralGlass,
  );
  skylight.position.set(0, h + 1.2, 0);
  lod3Group.add(skylight);

  for (let rx = -skyW * 0.5 + 4; rx < skyW * 0.5; rx += 6) {
    addBox(lod1Group, geos, 0.45, 0.9, skyD + 0.4, pal.fin, rx, h + 1.0, 0, true, false);
  }
  for (let rz = -skyD * 0.5 + 4; rz < skyD * 0.5; rz += 6) {
    addBox(lod1Group, geos, skyW + 0.4, 0.7, 0.4, pal.fin, 0, h + 1.0, rz, true, false);
  }

  // Deep exterior stepped parapet crown fascia
  addBox(lod3Group, geos, w + 5.2, 1.8, 1.8, pal.trim, 0, h + 2.2, -(hd + 1.8), true, true);
  addBox(lod3Group, geos, w + 5.2, 1.8, 1.8, pal.trim, 0, h + 2.2, hd + 1.8, true, true);
  addBox(lod3Group, geos, 1.8, 1.8, d + 5.2, pal.trim, -(hw + 1.8), h + 2.2, 0, true, true);
  addBox(lod3Group, geos, 1.8, 1.8, d + 5.2, pal.trim, hw + 1.8, h + 2.2, 0, true, true);

  // Ground plinth podium ring elevating exterior base cleanly against street plaza
  addBox(lod3Group, geos, w + 12, 0.36, d + 12, mats.sidewalkStone, 0, -0.22, 0, false, true);

  // ── STAGE 2 & 3: Structural Frame, Spandrels, Recessed Glazing, Vertical Fins & Distinct Crown ──
  const buildFacadeDressing = (side: 'north' | 'south' | 'east' | 'west') => {
    const isH = side === 'north' || side === 'south';
    const span = isH ? w : d;
    const isEntrance = side === spec.entranceSide;
    const outward = side === 'north' || side === 'west' ? -1 : 1;
    const facePos = isH ? outward * (hd + 0.9) : outward * (hw + 0.9);
    const finSpacing = 6.5;
    const finCount = Math.floor(span / finSpacing);

    // Horizontal floor-plate spandrel bands + recessed glazed window ribbons matching exact floor levels
    for (const fl of spec.floors) {
      const spY = fl.elevationY === 0 ? 0.35 : fl.elevationY - 0.15;
      if (isH) {
        addBox(lod1Group, geos, span + 1.8, 0.72, 0.9, pal.trim, 0, spY, facePos, true, true);
      } else {
        addBox(lod1Group, geos, 0.9, 0.72, span + 1.8, pal.trim, facePos, spY, 0, true, true);
      }

      // Recessed glazed ribbon band spanning each story (split cleanly around the ground entrance door)
      const floorH = spec.floors[1] ? spec.floors[1].elevationY : 5.2;
      const winH = Math.max(2.6, floorH - 1.5);
      const winY = fl.elevationY + 0.8 + winH * 0.5;
      const winOffset = facePos + outward * 0.12;
      const shouldSplitDoor = isEntrance && fl.index === 0;

      if (!shouldSplitDoor) {
        if (isH) {
          addBox(lod1Group, geos, span - 3.6, winH, 0.18, mats.smokedGlass, 0, winY, winOffset, false, false);
        } else {
          addBox(lod1Group, geos, 0.18, winH, span - 3.6, mats.smokedGlass, winOffset, winY, 0, false, false);
        }
      } else {
        const wingW = (span - spec.doorWidthM - 6.0) * 0.5;
        for (const sgn of [-1, 1]) {
          const off = sgn * (spec.doorWidthM * 0.5 + 1.8 + wingW * 0.5);
          if (isH) {
            addBox(lod1Group, geos, wingW, winH, 0.18, mats.smokedGlass, off, winY, winOffset, false, false);
          } else {
            addBox(lod1Group, geos, 0.18, winH, wingW, mats.smokedGlass, winOffset, winY, off, false, false);
          }
        }
      }
    }

    // Vertical architectural fins / pilasters giving depth, shadow rhythm, and zero flat-box appearance
    for (let i = 0; i <= finCount; i++) {
      const u = -span * 0.5 + (i / finCount) * span;
      if (isEntrance && Math.abs(u) < spec.doorWidthM * 0.5 + 2.2) continue;
      const isCorner = i === 0 || i === finCount;
      const fw = isCorner ? 2.4 : 0.72;
      const fd = isCorner ? 2.4 : 1.35;
      if (isH) {
        addBox(lod1Group, geos, fw, h + 1.2, fd, isCorner ? pal.secondary : pal.fin, u, h * 0.5 + 0.3, facePos + outward * (fd * 0.35), true, true);
      } else {
        addBox(lod1Group, geos, fd, h + 1.2, fw, isCorner ? pal.secondary : pal.fin, facePos + outward * (fd * 0.35), h * 0.5 + 0.3, u, true, true);
      }
    }
  };
  buildFacadeDressing('north');
  buildFacadeDressing('south');
  buildFacadeDressing('east');
  buildFacadeDressing('west');

  // Monumental Cantilevered Entrance Portico Canopy, Flared Piers & Illuminated Signage
  const isEntH = spec.entranceSide === 'north' || spec.entranceSide === 'south';
  const entOut = spec.entranceSide === 'north' || spec.entranceSide === 'west' ? -1 : 1;
  const porticoDepth = 9.5;
  const porticoWidth = spec.doorWidthM + 10.5;
  const porticoH = spec.doorHeightM + 3.4;
  const porticoGroup = new THREE.Group();
  if (spec.entranceSide === 'north') {
    porticoGroup.position.set(0, 0, -hd);
    porticoGroup.rotation.y = Math.PI; // local +Z faces outward toward plaza
  } else if (spec.entranceSide === 'south') {
    porticoGroup.position.set(0, 0, hd);
    porticoGroup.rotation.y = 0;
  } else if (spec.entranceSide === 'east') {
    porticoGroup.position.set(hw, 0, 0);
    porticoGroup.rotation.y = Math.PI * 0.5;
  } else {
    porticoGroup.position.set(-hw, 0, 0);
    porticoGroup.rotation.y = -Math.PI * 0.5;
  }
  // Overhanging multi-layered portico roof canopy with fascia drip trim
  addBox(porticoGroup, geos, porticoWidth, 1.38, porticoDepth, pal.secondary, 0, porticoH + 0.54, porticoDepth * 0.5, true, true);
  addBox(porticoGroup, geos, porticoWidth + 0.28, 0.16, porticoDepth + 0.24, pal.trim, 0, porticoH + 1.28, porticoDepth * 0.5, true, true);
  addBox(porticoGroup, geos, porticoWidth + 0.16, 0.12, porticoDepth + 0.12, pal.fin, 0, porticoH - 0.16, porticoDepth * 0.5, false, true);

  // Dark anodized recessed soffit with transverse architectural coffer ribs & dual linear cove lights
  addBox(porticoGroup, geos, porticoWidth - 1.2, 0.08, porticoDepth - 1.0, pal.fin, 0, porticoH - 0.21, porticoDepth * 0.5, false, true);
  const ribCount = 5;
  for (let ri = 0; ri < ribCount; ri++) {
    const rx = -porticoWidth * 0.36 + (ri / (ribCount - 1)) * (porticoWidth * 0.72);
    addBox(porticoGroup, geos, 0.22, 0.16, porticoDepth - 1.3, pal.trim, rx, porticoH - 0.26, porticoDepth * 0.5, false, false);
  }
  for (const lz of [porticoDepth * 0.34, porticoDepth * 0.68]) {
    addBox(porticoGroup, geos, porticoWidth - 3.0, 0.07, 0.24, mats.lightPrimaryWarm, 0, porticoH - 0.25, lz, false, false);
  }

  // Twin flanking monumental entrance piers with stepped stone plinths, metallic reveal grooves & tapered cylindrical luminaires
  for (const sgn of [-1, 1]) {
    const pierX = sgn * (porticoWidth * 0.5 - 1.1);
    addBox(porticoGroup, geos, 1.56, porticoH + 0.08, 1.56, pal.trim, pierX, porticoH * 0.5, porticoDepth - 1.1, true, true);
    // Stepped plinth base & brushed-metal collar
    addBox(porticoGroup, geos, 2.24, 0.52, 2.24, pal.secondary, pierX, 0.26, porticoDepth - 1.1, true, true);
    addBox(porticoGroup, geos, 1.88, 0.14, 1.88, pal.fin, pierX, 0.58, porticoDepth - 1.1, true, false);
    // Outer vertical architectural reveal groove
    addBox(porticoGroup, geos, 0.16, porticoH - 1.2, 0.12, pal.fin, pierX, porticoH * 0.5 + 0.22, porticoDepth - 0.3, false, false);
    addBox(porticoGroup, geos, 0.06, porticoH - 1.8, 0.05, pal.accent, pierX, porticoH * 0.5 + 0.22, porticoDepth - 0.24, false, false);

    // Tapered cylindrical brushed-gunmetal architectural bollard luminaire with louvered warm-indirect diffuser ring
    const bolX = sgn * (spec.doorWidthM * 0.5 + 2.05);
    const bolZ = porticoDepth + 5.6;
    const bolBase = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.19, 0.23, 0.1, 16)), pal.secondary);
    bolBase.position.set(bolX, 0.05, bolZ);
    bolBase.receiveShadow = true;
    porticoGroup.add(bolBase);

    const bolStem = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.105, 0.145, 0.88, 16)), pal.fin);
    bolStem.position.set(bolX, 0.54, bolZ);
    bolStem.castShadow = true;
    bolStem.receiveShadow = true;
    porticoGroup.add(bolStem);

    const bolDiffuser = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.092, 0.092, 0.12, 16)), mats.lightPrimaryWarm);
    bolDiffuser.position.set(bolX, 1.03, bolZ);
    porticoGroup.add(bolDiffuser);

    const bolAccentRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(0.112, 0.012, 8, 20)), pal.accent);
    bolAccentRing.rotation.x = Math.PI / 2;
    bolAccentRing.position.set(bolX, 0.96, bolZ);
    porticoGroup.add(bolAccentRing);

    const bolCap = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.14, 0.16, 0.09, 16)), pal.trim);
    bolCap.position.set(bolX, 1.13, bolZ);
    bolCap.castShadow = true;
    porticoGroup.add(bolCap);
  }

  // Recessed beveled metallic fascia housing + physical entrance signage plate
  const signW = Math.min(porticoWidth - 3.8, 13.6);
  const signH = 1.48;
  const signY = porticoH + 0.54;
  const signZ = porticoDepth + 0.11;
  // Backing plate & perimeter machined bezel frame
  addBox(porticoGroup, geos, signW + 0.36, signH + 0.24, 0.18, pal.trim, 0, signY, signZ - 0.05, true, false);
  addBox(porticoGroup, geos, signW + 0.44, 0.08, 0.24, pal.fin, 0, signY + signH * 0.5 + 0.1, signZ - 0.01, false, false);
  addBox(porticoGroup, geos, signW + 0.44, 0.08, 0.24, pal.fin, 0, signY - signH * 0.5 - 0.1, signZ - 0.01, false, false);
  addBox(porticoGroup, geos, 0.1, signH + 0.24, 0.24, pal.fin, -signW * 0.5 - 0.17, signY, signZ - 0.01, false, false);
  addBox(porticoGroup, geos, 0.1, signH + 0.24, 0.24, pal.fin, signW * 0.5 + 0.17, signY, signZ - 0.01, false, false);

  const signTex = makeSignageTexture(spec.name, `L1–L${spec.floors.length} · PUBLIC ENTRY`, accentHex);
  disposables.push(signTex);
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.42,
    metalness: 0.25,
    emissive: new THREE.Color('#dbe7f8'),
    emissiveMap: signTex,
    emissiveIntensity: 0.48,
  });
  disposables.push(signMat);
  const signMesh = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(signW, signH)), signMat);
  signMesh.position.set(0, signY, signZ + 0.045);
  porticoGroup.add(signMesh);

  // Subtle single hairline accent strip tucked along upper canopy cornice edge
  addBox(porticoGroup, geos, porticoWidth + 0.22, 0.08, 0.12, pal.accent, 0, porticoH + 1.38, porticoDepth + 0.08, false, false);
  lod1Group.add(porticoGroup);

  // Distinct Architectural Crown Silhouettes per District (Mechanical Floors, Rotundas, Towers, Domes)
  if (spec.style === 'rotunda-civic') {
    // Grounded circular masonry plinth ring anchoring the glass skylight drum cleanly to the roof deck
    const drumBase = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(18.6, 19.4, 2.2, 32)), pal.secondary);
    drumBase.position.set(0, h + 1.6, 0);
    lod3Group.add(drumBase);
    const drum = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(17.2, 18.0, 7.6, 32, 1, true)),
      mats.structuralGlass,
    );
    drum.position.set(0, h + 6.4, 0);
    lod3Group.add(drum);
    // 16 vertical architectural steel mullions connecting drum base to crown ring
    for (let mi = 0; mi < 16; mi++) {
      const a = (mi / 16) * Math.PI * 2;
      const mul = addBox(lod1Group, geos, 0.48, 8.0, 0.72, pal.fin, Math.cos(a) * 17.6, h + 6.4, Math.sin(a) * 17.6, true, false);
      mul.rotation.y = -a;
    }
    const ringTop = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(17.4, 0.85, 10, 48)), pal.trim);
    ringTop.rotation.x = Math.PI / 2;
    ringTop.position.set(0, h + 10.4, 0);
    lod3Group.add(ringTop);
    const accentCrown = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(18.1, 0.16, 6, 48)), pal.accent);
    accentCrown.rotation.x = Math.PI / 2;
    accentCrown.position.set(0, h + 10.4, 0);
    lod0Group.add(accentCrown);
  } else if (spec.style === 'cantilever-studio') {
    addBox(lod3Group, geos, w * 0.42, 7.5, d * 0.72, pal.secondary, -w * 0.24, h + 5.2, -4, true, true);
    addBox(lod1Group, geos, w * 0.36, 5.2, 0.25, mats.smokedGlass, -w * 0.24, h + 5.2, d * 0.36 - 4, false, false);
    addBox(lod3Group, geos, 14, 34, 14, pal.primary, w * 0.34, h + 17, -d * 0.22, true, true);
    addBox(lod0Group, geos, 14.6, 0.3, 14.6, pal.accent, w * 0.34, h + 33.4, -d * 0.22, false, false);
  } else if (spec.style === 'terraced-court') {
    // 4 territory identity pylons mounted along the rooftop terrace
    const terrColors = [0x64748b, 0x3b82f6, 0x8b5cf6, 0x10b981];
    terrColors.forEach((hex, idx) => {
      const tx = -24 + idx * 16;
      addBox(lod3Group, geos, 10, 6.5 + idx * 1.6, 12, pal.secondary, tx, h + 3.2 + idx * 0.8, -12, true, true);
      const tMat = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.75, roughness: 0.3 });
      disposables.push(tMat);
      addBox(lod0Group, geos, 9.6, 0.28, 0.35, tMat, tx, h + 6.6 + idx * 1.6, -5.9, false, false);
    });
  } else if (spec.style === 'clerestory-archive') {
    addBox(lod3Group, geos, w * 0.65, 8.2, d * 0.4, pal.primary, 0, h + 5.4, 0, true, true);
    addBox(lod1Group, geos, w * 0.62, 4.4, 0.25, mats.clearGlass, 0, h + 5.6, d * 0.2 + 0.1, false, false);
    addBox(lod1Group, geos, w * 0.62, 4.4, 0.25, mats.clearGlass, 0, h + 5.6, -d * 0.2 - 0.1, false, false);
  } else if (spec.style === 'panoramic-observatory') {
    const towerH = 44;
    addBox(lod3Group, geos, 18, towerH, 18, pal.primary, 0, h + towerH * 0.5, -d * 0.2, true, true);
    const obsDeck = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(16, 13, 6.5, 24)), mats.structuralGlass);
    obsDeck.position.set(0, h + towerH + 2, -d * 0.2);
    lod3Group.add(obsDeck);
    const spire = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.3, 1.4, 24, 12)), pal.trim);
    spire.position.set(0, h + towerH + 17, -d * 0.2);
    lod1Group.add(spire);
    const deckRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(16.3, 0.2, 6, 36)), pal.accent);
    deckRing.rotation.x = Math.PI / 2;
    deckRing.position.set(0, h + towerH + 5.2, -d * 0.2);
    lod0Group.add(deckRing);
  } else if (spec.style === 'timber-commons') {
    addBox(lod3Group, geos, w * 0.72, 4.8, d * 0.45, mats.warmTimber, 0, h + 3.6, 0, true, true);
    for (let x = -w * 0.32; x <= w * 0.32; x += 4) {
      addBox(lod1Group, geos, 0.38, 6.2, 0.9, mats.warmTimber, x, h + 4.2, d * 0.24, true, false);
    }
  } else if (spec.style === 'arena-frontier') {
    // Angled armored stadium collar
    const collar = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(28, 34, 9, 8)), pal.secondary);
    collar.position.set(0, h + 5.2, 0);
    lod3Group.add(collar);
    const arenaBeacon = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(28.4, 0.25, 6, 8)), pal.accent);
    arenaBeacon.rotation.x = Math.PI / 2;
    arenaBeacon.position.set(0, h + 9.4, 0);
    lod0Group.add(arenaBeacon);
  } else if (spec.style === 'vault-exchange') {
    addBox(lod3Group, geos, w * 0.56, 7.2, d * 0.5, pal.primary, 0, h + 4.8, 0, true, true);
    addBox(lod1Group, geos, w * 0.58, 0.9, d * 0.52, pal.trim, 0, h + 8.6, 0, true, true);
    addBox(lod0Group, geos, w * 0.58, 0.22, 0.22, pal.accent, 0, h + 8.9, d * 0.26 + 0.1, false, false);
  } else if (spec.style === 'academy-quad') {
    // Iconic Academic Mentor Tower overlooking the quad
    addBox(lod3Group, geos, 16, 38, 16, pal.primary, 0, h + 19, -d * 0.26, true, true);
    addBox(lod1Group, geos, 17, 1.4, 17, pal.trim, 0, h + 38.4, -d * 0.26, true, true);
    addBox(lod1Group, geos, 12, 8.5, 0.3, mats.clearGlass, 0, h + 30, -d * 0.26 + 8.1, false, false);
    addBox(lod0Group, geos, 17.2, 0.26, 17.2, pal.accent, 0, h + 38.6, -d * 0.26, false, false);
  }

  // Stage 5: Restrained crisp roofline edge accent strips (disabled completely in daylight tone)
  addBox(lod0Group, geos, w + 5.0, 0.22, 0.22, pal.accent, 0, h + 2.9, -(hd + 2.7), false, false);
  addBox(lod0Group, geos, w + 5.0, 0.22, 0.22, pal.accent, 0, h + 2.9, hd + 2.7, false, false);
  addBox(lod0Group, geos, 0.22, 0.22, d + 5.0, pal.accent, -(hw + 2.7), h + 2.9, 0, false, false);
  addBox(lod0Group, geos, 0.22, 0.22, d + 5.0, pal.accent, hw + 2.7, h + 2.9, 0, false, false);

  // ── STAGE 4: Sliding Monumental Double Entrance Doors ──
  const leafW = spec.doorWidthM * 0.5;
  const leafH = spec.doorHeightM;
  const dLocalX = spec.entranceSide === 'west' ? -hw : spec.entranceSide === 'east' ? hw : 0;
  const dLocalZ = spec.entranceSide === 'north' ? -hd : spec.entranceSide === 'south' ? hd : 0;
  const makeDoorLeaf = () => {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(
      trackGeo(geos, new THREE.BoxGeometry(isEntH ? leafW : 0.14, leafH, isEntH ? 0.14 : leafW)),
      mats.clearGlass,
    );
    const frameTop = new THREE.Mesh(
      trackGeo(geos, new THREE.BoxGeometry(isEntH ? leafW : 0.24, 0.22, isEntH ? 0.24 : leafW)),
      pal.fin,
    );
    frameTop.position.y = leafH * 0.5 - 0.11;
    const frameBot = frameTop.clone();
    frameBot.position.y = -leafH * 0.5 + 0.11;
    const handleBar = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(0.032, 0.032, 1.48, 12)),
      pal.trim,
    );
    handleBar.position.set(isEntH ? 0 : 0.16, -0.45, isEntH ? 0.16 : 0);
    const handleBarBack = handleBar.clone();
    handleBarBack.position.set(isEntH ? 0 : -0.16, -0.45, isEntH ? -0.16 : 0);
    const mountTop = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(0.02, 0.02, 0.34, 8)),
      pal.fin,
    );
    mountTop.rotation.z = isEntH ? 0 : Math.PI * 0.5;
    mountTop.rotation.x = isEntH ? Math.PI * 0.5 : 0;
    mountTop.position.y = 0.08;
    const mountBot = mountTop.clone();
    mountBot.position.y = -0.98;
    g.add(glass, frameTop, frameBot, handleBar, handleBarBack, mountTop, mountBot);
    return g;
  };
  const leftLeaf = makeDoorLeaf();
  const rightLeaf = makeDoorLeaf();
  const baseLeftX = dLocalX + (isEntH ? -leafW * 0.5 : 0);
  const baseLeftZ = dLocalZ + (isEntH ? 0 : -leafW * 0.5);
  const baseRightX = dLocalX + (isEntH ? leafW * 0.5 : 0);
  const baseRightZ = dLocalZ + (isEntH ? 0 : leafW * 0.5);
  leftLeaf.position.set(baseLeftX, leafH * 0.5, baseLeftZ);
  rightLeaf.position.set(baseRightX, leafH * 0.5, baseRightZ);
  lod0Group.add(leftLeaf, rightLeaf);

  // Register door hit collider proxy for raycasting
  const doorHitProxy = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(isEntH ? spec.doorWidthM : 0.6, leafH, isEntH ? 0.6 : spec.doorWidthM)),
    mats.clearGlass,
  );
  doorHitProxy.visible = false;
  doorHitProxy.position.set(dLocalX, leafH * 0.5, dLocalZ);
  doorHitProxy.userData = { interactableId: `${spec.districtId}:int:door` };
  lod0Group.add(doorHitProxy);
  interactableMeshes.push(doorHitProxy);

  // ── STAGE 4: Open-Riser Cantilevered Feature Staircase (reveals full sunlit atrium!) ──
  for (const s of spec.stairs) {
    const fromY = spec.floors[s.fromFloor]?.elevationY ?? 0;
    const toY = spec.floors[s.toFloor]?.elevationY ?? 5.2;
    const rise = toY - fromY;
    const run = s.maxZ - s.minZ;
    const stairW = s.maxX - s.minX;
    const cx = (s.minX + s.maxX) * 0.5;
    const stepCount = 16;
    const stepRise = rise / stepCount;
    const stepRun = run / stepCount;

    // Floating architectural timber/stone treads with open risers so sightlines pass right through into atrium
    for (let i = 0; i < stepCount; i++) {
      const zCenter = s.maxZ - (i + 0.5) * stepRun;
      const topY = fromY + (i + 1) * stepRise;
      addBox(interiorGroup, geos, stairW, 0.16, stepRun * 0.9, mats.warmTimber, cx, topY - 0.08, zCenter, true, true);
    }

    // Twin angled structural dark-steel stringers & sleek handrails
    const slopeLen = Math.hypot(run, rise);
    const slopeAng = Math.atan2(rise, run);
    for (const side of [-1, 1]) {
      const sx = cx + side * (stairW * 0.5 + 0.16);
      const stringer = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(0.24, 0.42, slopeLen)), pal.fin);
      stringer.position.set(sx, (fromY + toY) * 0.5 - 0.14, (s.minZ + s.maxZ) * 0.5);
      stringer.rotation.x = slopeAng;
      interiorGroup.add(stringer);

      const rail = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(0.12, 0.09, slopeLen)), pal.trim);
      rail.position.set(sx, (fromY + toY) * 0.5 + 1.0, (s.minZ + s.maxZ) * 0.5);
      rail.rotation.x = slopeAng;
      interiorGroup.add(rail);
    }
  }

  // ── STAGE 4: Working Enclosed Glass Elevator Shaft, Moving Cab & Floor Call Buttons ──
  const el = spec.elevator;
  const elCx = (el.localMinX + el.localMaxX) * 0.5;
  const elCz = (el.localMinZ + el.localMaxZ) * 0.5;
  const elW = el.localMaxX - el.localMinX;
  const elD = el.localMaxZ - el.localMinZ;

  // Transparent panoramic west glass shaft strip + structural corner posts
  for (const dx of [-elW * 0.5, elW * 0.5]) {
    for (const dz of [-elD * 0.5, elD * 0.5]) {
      addBox(interiorGroup, geos, 0.24, h, 0.24, pal.fin, elCx + dx, h * 0.5, elCz + dz, false, true);
    }
  }
  const cabGroup = new THREE.Group();
  cabGroup.position.set(elCx, 0, elCz);
  // Cab floor, canopy ceiling, rear glass wall, side panels & soft interior light
  addBox(cabGroup, geos, elW - 0.35, 0.22, elD - 0.35, pal.floorMat, 0, 0.11, 0, false, true);
  addBox(cabGroup, geos, elW - 0.35, 0.26, elD - 0.35, pal.trim, 0, 2.85, 0, false, false);
  addBox(cabGroup, geos, elW - 0.6, 0.08, elD - 0.6, mats.lightPrimaryWarm, 0, 2.68, 0, false, false);
  addBox(cabGroup, geos, 0.12, 2.6, elD - 0.4, mats.clearGlass, elW * 0.5 - 0.22, 1.45, 0, false, false);
  addBox(cabGroup, geos, elW - 0.4, 2.6, 0.12, mats.clearGlass, 0, 1.45, -elD * 0.5 + 0.22, false, false);
  addBox(cabGroup, geos, elW - 0.4, 2.6, 0.12, mats.clearGlass, 0, 1.45, elD * 0.5 - 0.22, false, false);
  // Sliding elevator cab doors on the west side
  const elDoorGeo = trackGeo(geos, new THREE.BoxGeometry(0.1, 2.45, (elD - 0.6) * 0.5));
  const doorLeft = new THREE.Mesh(elDoorGeo, pal.trim);
  doorLeft.position.set(-elW * 0.5 + 0.22, 1.38, -(elD - 0.6) * 0.25);
  const doorRight = new THREE.Mesh(elDoorGeo, pal.trim);
  doorRight.position.set(-elW * 0.5 + 0.22, 1.38, (elD - 0.6) * 0.25);
  cabGroup.add(doorLeft, doorRight);
  interiorGroup.add(cabGroup);

  // Call button pedestals on every floor directly outside elevator entrance
  for (const fl of spec.floors) {
    const callBtn = addBox(
      interiorGroup,
      geos,
      0.26,
      0.56,
      0.22,
      pal.fin,
      el.localMinX - 0.55,
      fl.elevationY + 1.25,
      elCz + 1.85,
      false,
      false,
    );
    callBtn.userData = { interactableId: `${spec.districtId}:int:el-call-${fl.index}` };
    interactableMeshes.push(callBtn);
    addBox(interiorGroup, geos, 0.14, 0.14, 0.26, pal.accent, el.localMinX - 0.55, fl.elevationY + 1.35, elCz + 1.85, false, false);
  }

  // ── STAGE 4: Interior Furniture, Workstations, Bookshelves & Warm Ceiling Cove Lighting ──
  const occMat = new THREE.MeshStandardMaterial({
    color: 0xf7ecda,
    emissive: 0xffdfad,
    emissiveIntensity: 0.72,
    roughness: 0.4,
  });
  disposables.push(occMat);
  occupancyMats.push(occMat);

  // Suspended atrium & corridor ceiling light baffles illuminating EVERY floor cleanly
  for (const fl of spec.floors) {
    const floorStep = spec.floors[1]?.elevationY ?? 5.2;
    const ceilY = fl.elevationY + floorStep - 0.56;
    addBox(interiorGroup, geos, 18, 0.12, 1.2, occMat, -hw * 0.58, ceilY, -hd * 0.55, false, false);
    addBox(interiorGroup, geos, 18, 0.12, 1.2, occMat, hw * 0.58, ceilY, -hd * 0.55, false, false);
    addBox(interiorGroup, geos, 18, 0.12, 1.2, occMat, -hw * 0.58, ceilY, hd * 0.55, false, false);
    addBox(interiorGroup, geos, 18, 0.12, 1.2, occMat, hw * 0.58, ceilY, hd * 0.55, false, false);

    // Elevator lobby floor indicator placard
    const elSignTex = makeSignageTexture(`L${fl.index + 1}`, spec.name.split(' ')[0] ?? 'Floor', accentHex);
    disposables.push(elSignTex);
    const elSignMat = new THREE.MeshBasicMaterial({ map: elSignTex });
    disposables.push(elSignMat);
    const elPlaque = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(2.2, 0.62)), elSignMat);
    elPlaque.position.set(el.localMinX - 0.08, fl.elevationY + 2.95, elCz);
    elPlaque.rotation.y = -Math.PI * 0.5;
    interiorGroup.add(elPlaque);
  }

  // Render dedicated room plaques, portal header accent strips & threshold inlays for every endpoint room
  for (const rm of spec.rooms) {
    if (!rm.endpointId) continue;
    const flY = spec.floors[rm.floorIndex]?.elevationY ?? 0;
    const rW = rm.maxX - rm.minX;
    const rD = rm.maxZ - rm.minZ;
    const rCx = (rm.minX + rm.maxX) * 0.5;
    const rCz = (rm.minZ + rm.maxZ) * 0.5;
    const roomAccentHex = rm.accentHex ?? accentHex;

    // Subtle colored architectural inlay band identifying the room's purpose
    const inlayMat = new THREE.MeshStandardMaterial({
      color: roomAccentHex,
      emissive: roomAccentHex,
      emissiveIntensity: 0.36,
      roughness: 0.42,
      metalness: 0.25,
    });
    disposables.push(inlayMat);

    // Mount crisp room placard above doorway facing into the central corridor/atrium
    if (rW >= 6.5) {
      const signW = Math.min(rW - 1.4, 6.4);
      const signH = 0.82;
      const roomTex = makeSignageTexture(
        rm.name,
        `${spec.floors[rm.floorIndex]?.label ?? `L${rm.floorIndex + 1}`} · ${rm.workstationLabel ?? 'Station'}`,
        roomAccentHex,
      );
      disposables.push(roomTex);
      const roomSignMat = new THREE.MeshBasicMaterial({ map: roomTex });
      disposables.push(roomSignMat);
      const signPlane = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(signW, signH)), roomSignMat);
      const signY = flY + 3.72;
      const portalZ = rm.doorFacing === 'south' ? rm.maxZ - 0.14 : rm.minZ + 0.14;
      if (rm.doorFacing === 'south') {
        signPlane.position.set(rCx, signY, portalZ);
        signPlane.rotation.y = 0; // faces +Z into atrium
      } else {
        signPlane.position.set(rCx, signY, portalZ);
        signPlane.rotation.y = Math.PI; // faces -Z into atrium
      }
      interiorGroup.add(signPlane);

      // Subtle architectural lintel accent hairline & threshold inlay strip marking room entrance
      const portalAccentW = Math.min(rW * 0.52, 5.4);
      addBox(interiorGroup, geos, portalAccentW, 0.08, 0.14, inlayMat, rCx, flY + 3.24, rm.doorFacing === 'south' ? rm.maxZ - 0.24 : rm.minZ + 0.24, false, false);
      const stripZ = rm.doorFacing === 'south' ? rm.maxZ - 0.35 : rm.minZ + 0.35;
      addBox(interiorGroup, geos, portalAccentW, 0.03, 0.16, inlayMat, rCx, flY + 0.015, stripZ, false, false);
    } else if (rD >= 6.5) {
      addBox(interiorGroup, geos, 0.16, 0.03, Math.min(rD * 0.35, 3.2), inlayMat, rCx, flY + 0.015, rCz, false, false);
    }
  }

  for (const f of spec.furniture) {
    const flY = spec.floors[f.floorIndex]?.elevationY ?? 0;
    const roomPrefix = f.id.split(':')[0];
    const matchingInt = spec.interactables.find((i) => i.roomId === roomPrefix);
    const wsTargetId = matchingInt?.id ?? `${spec.districtId}:int:ws-primary`;

    if (f.kind === 'console') {
      const base = addBox(interiorGroup, geos, f.w, f.h - 0.18, f.d, pal.fin, f.x, flY + (f.h - 0.18) * 0.5, f.z, true, true);
      addBox(interiorGroup, geos, f.w + 0.14, 0.1, f.d + 0.14, pal.trim, f.x, flY + f.h - 0.1, f.z, false, true);
      const screen = addBox(interiorGroup, geos, f.w * 0.72, 0.62, 0.08, mats.interiorDisplayBacking, f.x, flY + f.h + 0.34, f.z, false, false);
      addBox(interiorGroup, geos, f.w * 0.68, 0.06, 0.1, pal.accent, f.x, flY + f.h + 0.04, f.z + 0.02, false, false);
      base.userData = { interactableId: wsTargetId };
      screen.userData = { interactableId: wsTargetId };
      interactableMeshes.push(base, screen);
    } else if (f.kind === 'kiosk') {
      const body = addBox(interiorGroup, geos, f.w * 0.7, f.h, f.d * 0.65, pal.fin, f.x, flY + f.h * 0.5, f.z, true, true);
      const glassPanel = addBox(interiorGroup, geos, f.w * 0.58, 0.68, 0.08, mats.interiorDisplayBacking, f.x, flY + f.h + 0.25, f.z, false, false);
      addBox(interiorGroup, geos, f.w * 0.74, 0.08, f.d * 0.7, pal.accent, f.x, flY + f.h + 0.04, f.z, false, false);
      body.userData = { interactableId: wsTargetId };
      glassPanel.userData = { interactableId: wsTargetId };
      interactableMeshes.push(body, glassPanel);
    } else if (f.kind === 'counter') {
      const counter = addBox(interiorGroup, geos, f.w, f.h - 0.12, f.d, pal.secondary, f.x, flY + (f.h - 0.12) * 0.5, f.z, true, true);
      addBox(interiorGroup, geos, f.w + 0.18, 0.12, f.d + 0.22, pal.trim, f.x, flY + f.h - 0.06, f.z, false, true);
      addBox(interiorGroup, geos, f.w * 0.9, 0.05, 0.08, pal.accent, f.x, flY + f.h * 0.62, f.z + f.d * 0.5 + 0.03, false, false);
      counter.userData = { interactableId: wsTargetId };
      interactableMeshes.push(counter);
    } else if (f.kind === 'desk' || f.kind === 'table') {
      const top = addBox(interiorGroup, geos, f.w, 0.12, f.d, mats.warmTimber, f.x, flY + f.h - 0.06, f.z, true, true);
      for (const sx of [-1, 1]) {
        addBox(interiorGroup, geos, 0.18, f.h - 0.12, f.d - 0.2, pal.fin, f.x + sx * (f.w * 0.5 - 0.25), flY + (f.h - 0.12) * 0.5, f.z, true, true);
      }
      const mon = addBox(interiorGroup, geos, Math.min(1.1, f.w * 0.35), 0.5, 0.06, mats.interiorDisplayBacking, f.x, flY + f.h + 0.32, f.z - 0.25, false, false);
      top.userData = { interactableId: wsTargetId };
      mon.userData = { interactableId: wsTargetId };
      interactableMeshes.push(top, mon);
    } else if (f.kind === 'bench') {
      addBox(interiorGroup, geos, f.w, 0.12, f.d, mats.warmTimber, f.x, flY + f.h - 0.06, f.z, true, true);
      addBox(interiorGroup, geos, f.w - 0.16, f.h - 0.12, f.d - 0.4, pal.fin, f.x, flY + (f.h - 0.12) * 0.5, f.z, true, true);
    } else if (f.kind === 'bookshelf') {
      addBox(interiorGroup, geos, f.w, f.h, f.d, mats.darkHardwood, f.x, flY + f.h * 0.5, f.z, true, true);
      for (let sy = 0.6; sy < f.h - 0.3; sy += 0.65) {
        addBox(interiorGroup, geos, f.w + 0.06, 0.06, f.d - 0.1, mats.warmTimber, f.x, flY + sy, f.z, false, false);
      }
    }
  }

  root.add(lod3Group, lod1Group, lod0Group, interiorGroup);
  void entOut;

  return {
    districtId: spec.districtId,
    root,
    lod0Group,
    lod1Group,
    lod3Group,
    interiorGroup,
    doorRig: {
      doorId: `${spec.districtId}:door:main`,
      leftLeaf,
      rightLeaf,
      baseLeftX,
      baseLeftZ,
      baseRightX,
      baseRightZ,
      slideAxis: isEntH ? 'x' : 'z',
      halfTravelM: leafW - 0.35,
    },
    elevatorRig: {
      elevatorId: spec.elevator.id,
      cabGroup,
      doorLeft,
      doorRight,
    },
    interactableMeshes,
    occupancyMats,
  };
}
