import * as THREE from 'three';
import {
  generateObsidianFoundationLayout,
  type FoundationExclusionDistrict,
  type FoundationExclusionPark,
  type FoundationExclusionRoad,
  type ObsidianFoundationLayout,
  type ObsidianPlateSpec,
} from '../../lib/obsidianFoundationLayout';
import type { NocturneMaterialLibrary } from './nocturneMaterials';

export interface BuiltObsidianFoundation {
  group: THREE.Group;
  layout: ObsidianFoundationLayout;
  drawCallsEstimate: number;
  dispose: () => void;
}

/**
 * Shared unit beveled slab geometry (centered horizontally, top at y = 0, bottom at y = -1).
 * 45° perimeter bevel catches low-angle skylight & dusk rim highlights along expansion seams.
 */
function createBeveledUnitSlabGeometry(): THREE.BufferGeometry {
  const half = 0.478;
  const shape = new THREE.Shape();
  shape.moveTo(-half, -half);
  shape.lineTo(half, -half);
  shape.lineTo(half, half);
  shape.lineTo(-half, half);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.86,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.022,
    bevelSegments: 1,
    curveSegments: 1,
  });
  // Extrude is along +Z (0..0.86 with bevels -0.14..1.00). Rotate so top face lies at y = 0.
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, -0.14, 0);
  // Normalize UVs across top footprint (-0.5..0.5 -> 0..1)
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) + 0.5, pos.getZ(i) + 0.5);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Shared unit chamfered octagonal architectural plate geometry (top at y = 0, bottom at y = -1).
 * Breaks up pure rectilinear tiling with deliberate brutalist/futuristic corner chamfers.
 */
function createChamferedUnitSlabGeometry(): THREE.BufferGeometry {
  const half = 0.478;
  const c = 0.11;
  const shape = new THREE.Shape();
  shape.moveTo(-half + c, -half);
  shape.lineTo(half - c, -half);
  shape.lineTo(half, -half + c);
  shape.lineTo(half, half - c);
  shape.lineTo(half - c, half);
  shape.lineTo(-half + c, half);
  shape.lineTo(-half, half - c);
  shape.lineTo(-half, -half + c);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.86,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.022,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, -0.14, 0);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) + 0.5, pos.getZ(i) + 0.5);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function populatePlateInstancedMesh(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: readonly ObsidianPlateSpec[],
): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  im.name = name;
  im.receiveShadow = true;
  im.castShadow = false;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    dummy.position.set(p.x, p.topY, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(p.w, p.thickness, p.d);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
    color.setRGB(p.shade, p.shade, p.shade);
    im.setColorAt(i, color);
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere();
  return im;
}

/**
 * Build the instanced, frustum-culled NOCTURNE OBSIDIAN MIRRORFIELD architectural foundation.
 * Replaces the former 6,000 × 6,000 m continuous terrain PlaneGeometry with ~11 batched draw calls.
 */
export function buildObsidianMirrorfield(
  params: {
    parks: readonly FoundationExclusionPark[];
    roads: readonly FoundationExclusionRoad[];
    districts: readonly FoundationExclusionDistrict[];
  },
  mats: NocturneMaterialLibrary,
): BuiltObsidianFoundation {
  const layout = generateObsidianFoundationLayout(params);
  const group = new THREE.Group();
  group.name = 'nocturne-obsidian-mirrorfield';

  const ownedGeos: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };

  const rectBevelGeo = track(createBeveledUnitSlabGeometry());
  const chamferGeo = track(createChamferedUnitSlabGeometry());
  const unitBox = track(new THREE.BoxGeometry(1, 1, 1));
  let drawCallsEstimate = 0;

  // Partition hero & outer plates into 4 compact InstancedMesh batches by (material × shape)
  const matteRect: ObsidianPlateSpec[] = [];
  const matteChamfer: ObsidianPlateSpec[] = [];
  const satinRect: ObsidianPlateSpec[] = [];
  const satinChamfer: ObsidianPlateSpec[] = [];
  const glassInsetPlates: ObsidianPlateSpec[] = [];
  const edgeRibPlates: ObsidianPlateSpec[] = [];

  for (const p of layout.plates) {
    if (p.kind === 'matte') {
      if (p.shape === 'rect-bevel') matteRect.push(p);
      else matteChamfer.push(p);
    } else {
      if (p.shape === 'rect-bevel') satinRect.push(p);
      else satinChamfer.push(p);
    }
    if (p.hasGlassInset) glassInsetPlates.push(p);
    if (p.hasEdgeRibs) edgeRibPlates.push(p);
  }

  if (matteRect.length > 0) {
    group.add(populatePlateInstancedMesh('obsidian-plates-matte-rect', rectBevelGeo, mats.obsidianMatte, matteRect));
    drawCallsEstimate += 1;
  }
  if (matteChamfer.length > 0) {
    group.add(populatePlateInstancedMesh('obsidian-plates-matte-chamfer', chamferGeo, mats.obsidianMatte, matteChamfer));
    drawCallsEstimate += 1;
  }
  if (satinRect.length > 0) {
    group.add(populatePlateInstancedMesh('obsidian-plates-satin-rect', rectBevelGeo, mats.obsidianSatinReflective, satinRect));
    drawCallsEstimate += 1;
  }
  if (satinChamfer.length > 0) {
    group.add(populatePlateInstancedMesh('obsidian-plates-satin-chamfer', chamferGeo, mats.obsidianSatinReflective, satinChamfer));
    drawCallsEstimate += 1;
  }

  const dummy = new THREE.Object3D();

  // Dark recessed smoked glass insets framed inside selected matte obsidian plates
  if (glassInsetPlates.length > 0) {
    const glassIm = new THREE.InstancedMesh(unitBox, mats.obsidianGlassInset, glassInsetPlates.length);
    glassIm.name = 'obsidian-glass-insets';
    glassIm.receiveShadow = true;
    for (let i = 0; i < glassInsetPlates.length; i++) {
      const p = glassInsetPlates[i];
      dummy.position.set(p.x, p.topY + 0.004, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.w * 0.54, 0.024, p.d * 0.22);
      dummy.updateMatrix();
      glassIm.setMatrixAt(i, dummy.matrix);
    }
    glassIm.instanceMatrix.needsUpdate = true;
    glassIm.computeBoundingSphere();
    group.add(glassIm);
    drawCallsEstimate += 1;
  }

  // Structural brushed-charcoal edge ribs flanking selected plates for architectural articulation
  if (edgeRibPlates.length > 0) {
    const ribIm = new THREE.InstancedMesh(unitBox, mats.obsidianEdgeTrim, edgeRibPlates.length * 2);
    ribIm.name = 'obsidian-structural-edge-ribs';
    ribIm.receiveShadow = true;
    let cursor = 0;
    for (let i = 0; i < edgeRibPlates.length; i++) {
      const p = edgeRibPlates[i];
      const cos = Math.cos(p.yaw);
      const sin = Math.sin(p.yaw);
      const offZ = p.d * 0.43;
      for (const side of [-1, 1]) {
        const lx = 0;
        const lz = side * offZ;
        dummy.position.set(p.x + (lx * cos + lz * sin), p.topY + 0.002, p.z + (-lx * sin + lz * cos));
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.w * 0.80, 0.032, 0.44);
        dummy.updateMatrix();
        ribIm.setMatrixAt(cursor++, dummy.matrix);
      }
    }
    ribIm.instanceMatrix.needsUpdate = true;
    ribIm.computeBoundingSphere();
    group.add(ribIm);
    drawCallsEstimate += 1;
  }

  // Segmented recessed dark sub-base blocks directly under expansion seams (prevents sky bleed)
  if (layout.subBases.length > 0) {
    const subIm = new THREE.InstancedMesh(unitBox, mats.obsidianSubBase, layout.subBases.length);
    subIm.name = 'obsidian-expansion-seam-sub-bases';
    subIm.receiveShadow = false;
    for (let i = 0; i < layout.subBases.length; i++) {
      const sb = layout.subBases[i];
      dummy.position.set(sb.x, sb.topY - sb.thickness * 0.5, sb.z);
      dummy.rotation.set(0, sb.yaw, 0);
      dummy.scale.set(sb.w, sb.thickness, sb.d);
      dummy.updateMatrix();
      subIm.setMatrixAt(i, dummy.matrix);
    }
    subIm.instanceMatrix.needsUpdate = true;
    subIm.computeBoundingSphere();
    group.add(subIm);
    drawCallsEstimate += 1;
  }

  // Segmented dark basalt canal basin floor beneath semi-transparent Grand Ring Canal water
  if (layout.canalBasinSegments.length > 0) {
    const basinIm = new THREE.InstancedMesh(unitBox, mats.obsidianSubBase, layout.canalBasinSegments.length);
    basinIm.name = 'obsidian-canal-basin-segments';
    for (let i = 0; i < layout.canalBasinSegments.length; i++) {
      const cb = layout.canalBasinSegments[i];
      dummy.position.set(cb.x, cb.topY - cb.thickness * 0.5, cb.z);
      dummy.rotation.set(0, cb.yaw, 0);
      dummy.scale.set(cb.w, cb.thickness, cb.d);
      dummy.updateMatrix();
      basinIm.setMatrixAt(i, dummy.matrix);
    }
    basinIm.instanceMatrix.needsUpdate = true;
    basinIm.computeBoundingSphere();
    group.add(basinIm);
    drawCallsEstimate += 1;
  }

  // Ultra-restrained architectural seam inlays (sparse cyan, occasional warm white, rare violet)
  const addInlayBatch = (tone: 'cyan' | 'warm' | 'violet', mat: THREE.Material) => {
    const subset = layout.inlays.filter((il) => il.tone === tone);
    if (subset.length === 0) return;
    const im = new THREE.InstancedMesh(unitBox, mat, subset.length);
    im.name = `obsidian-inlays-${tone}`;
    for (let i = 0; i < subset.length; i++) {
      const il = subset[i];
      dummy.position.set(il.x, il.topY, il.z);
      dummy.rotation.set(0, il.yaw, 0);
      dummy.scale.set(il.length, 0.05, il.width);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
    drawCallsEstimate += 1;
  };
  addInlayBatch('cyan', mats.obsidianInlayCyan);
  addInlayBatch('warm', mats.obsidianInlayWarm);
  addInlayBatch('violet', mats.obsidianInlayViolet);

  return {
    group,
    layout,
    drawCallsEstimate,
    dispose: () => {
      for (const g of ownedGeos) g.dispose();
    },
  };
}
