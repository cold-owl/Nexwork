/**
 * Lightweight stylized modular Three.js local player character for Draftwork World.
 *
 * Matches NOCTURNE's cel-shaded architectural aesthetic (4-band MeshToonMaterial,
 * crisp ink trim, zero external files, zero complex skeletons).
 *
 * Hierarchy (bottom-center pivot at y = 0, facing +Z to align with playerState.yaw):
 *   root
 *   ├── contactShadow (soft radial decal at y = 0.02, zero Z-fighting)
 *   └── bodyPivot (y = hipHeightM)
 *       ├── torso (tailored coat chest + lapel accent + satchel)
 *       │   ├── coatTail (flares backward during walk/run)
 *       │   ├── scarfCollar + scarfTail (dynamic trail)
 *       │   ├── headPivot (head + hair cap + directional front visor)
 *       │   ├── leftArmPivot (sleeve + cuff + hand)
 *       │   └── rightArmPivot (sleeve + cuff + hand)
 *       ├── leftLegPivot (trouser + boot, flush at y = 0)
 *       └── rightLegPivot (trouser + boot, flush at y = 0)
 */

import * as THREE from 'three';
import { NOCTURNE_LIGHTING_PRESETS } from '../../lib/nocturneArtDirection';
import {
  CHARACTER_DIMENSIONS as DIM,
  resolveAvatarCoatColor,
  shadeHexColor,
  type CharacterPose,
} from '../../lib/localPlayerCharacter';

import {
  DEFAULT_AVATAR_APPEARANCE,
  sanitizeAvatarAppearance,
  type AvatarAppearance,
} from '../../lib/nocturneCustomization';

export interface LocalPlayerCharacterRig {
  readonly root: THREE.Group;
  readonly partCount: number;
  readonly isFallback?: boolean;
  setCoatColor(hex: number): void;
  getCoatColor(): number;
  setAppearance(appearance: Partial<AvatarAppearance>): void;
  getAppearance(): AvatarAppearance;
  setVisible(visible: boolean): void;
  isVisible(): boolean;
  applyPose(pose: CharacterPose): void;
  refreshAfterContextRestore?(): void;
  dispose(): void;
}

export interface CreateLocalPlayerCharacterOptions {
  coatColorHex?: number;
  appearance?: Partial<AvatarAppearance>;
  castShadow?: boolean;
}

function createToonRampTexture(): THREE.DataTexture {
  const levels = new Uint8Array(NOCTURNE_LIGHTING_PRESETS.day.toonRampStops);
  const tex = new THREE.DataTexture(levels, levels.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture | THREE.DataTexture {
  if (typeof document !== 'undefined') {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(26, 20, 42, 0.50)');
      grad.addColorStop(0.55, 'rgba(26, 20, 42, 0.24)');
      grad.addColorStop(1, 'rgba(26, 20, 42, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const fallback = new Uint8Array([0, 0, 0, 128]);
  const tex = new THREE.DataTexture(fallback, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

interface SharedAvatarAssetPool {
  refCount: number;
  toonRamp: THREE.DataTexture;
  shadowTex: THREE.CanvasTexture | THREE.DataTexture;
  lapelMat: THREE.MeshStandardMaterial;
  trouserMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  inkMat: THREE.MeshStandardMaterial;
  satchelMat: THREE.MeshStandardMaterial;
  visorMat: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  geos: {
    shadow: THREE.BufferGeometry;
    torso: THREE.BufferGeometry;
    lapel: THREE.BufferGeometry;
    coatTail: THREE.BufferGeometry;
    collar: THREE.BufferGeometry;
    scarfTail: THREE.BufferGeometry;
    satchel: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    hair: THREE.BufferGeometry;
    visor: THREE.BufferGeometry;
    armSleeve: THREE.BufferGeometry;
    hand: THREE.BufferGeometry;
    leg: THREE.BufferGeometry;
    boot: THREE.BufferGeometry;
  };
  allDisposables: Array<{ dispose: () => void }>;
}

let sharedAvatarPool: SharedAvatarAssetPool | null = null;

/** Bake subtle vertical ambient-occlusion gradient into vertex colors (zero extra textures or draw calls) */
function applyVerticalAoVertexColors(
  geo: THREE.BufferGeometry,
  bottomShade: number,
  topShade: number,
): void {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const pos = geo.getAttribute('position');
  if (!bb || !pos) return;
  const span = Math.max(1e-4, bb.max.y - bb.min.y);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - bb.min.y) / span));
    const shade = bottomShade + (topShade - bottomShade) * t;
    // Very slight warm-top / cool-bottom tint enhances figure readability in both day and night lighting
    colors[i * 3] = Math.min(1.06, shade * (0.98 + t * 0.03));
    colors[i * 3 + 1] = Math.min(1.06, shade * (0.98 + t * 0.02));
    colors[i * 3 + 2] = Math.min(1.06, shade * (1.02 - t * 0.02));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Repair vertex-colour buffers before a rig is attached to the renderer.
 * A single malformed pooled geometry must not invalidate the whole player avatar.
 * Missing values are white so the material's authored base colour is preserved.
 */
function ensureAvatarVertexColorAttributes(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some((material) => material?.vertexColors)) return;

    const position = mesh.geometry.getAttribute('position');
    if (!position || position.count <= 0) return;
    const current = mesh.geometry.getAttribute('color');
    if (current && current.itemSize === 3 && current.count === position.count) return;

    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i += 1) {
      if (current && current.itemSize >= 3 && i < current.count) {
        colors[i * 3] = current.getX(i);
        colors[i * 3 + 1] = current.getY(i);
        colors[i * 3 + 2] = current.getZ(i);
      } else {
        colors[i * 3] = 1;
        colors[i * 3 + 1] = 1;
        colors[i * 3 + 2] = 1;
      }
    }
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  });
}

function acquireSharedAvatarPool(): SharedAvatarAssetPool {
  if (sharedAvatarPool) {
    sharedAvatarPool.refCount += 1;
    return sharedAvatarPool;
  }
  const allDisposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(r: T): T => {
    allDisposables.push(r);
    return r;
  };

  const toonRamp = track(createToonRampTexture());
  const shadowTex = track(createContactShadowTexture());

  const lapelMat = track(new THREE.MeshStandardMaterial({ color: 0xe6eef8, roughness: 0.42, metalness: 0.18 }));
  const trouserMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e2536, roughness: 0.58, metalness: 0.16, vertexColors: true }),
  );
  const skinMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe0bca0, roughness: 0.62, metalness: 0.0, vertexColors: true }),
  );
  const inkMat = track(new THREE.MeshStandardMaterial({ color: 0x151b29, roughness: 0.45, metalness: 0.25 }));
  const satchelMat = track(new THREE.MeshStandardMaterial({ color: 0x2c374b, roughness: 0.4, metalness: 0.52 }));
  const visorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x5cc4f5,
      emissive: 0x22c8eb,
      emissiveIntensity: 0.44,
      metalness: 0.85,
      roughness: 0.14,
    }),
  );
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const shadow = track(new THREE.CircleGeometry(DIM.shadowRadiusM, 18));
  shadow.rotateX(-Math.PI / 2);
  const torso = track(
    new THREE.CylinderGeometry(DIM.torsoTopRadiusM, DIM.torsoBottomRadiusM, DIM.torsoHeightM, 10, 1),
  );
  applyVerticalAoVertexColors(torso, 0.78, 1.04);
  const lapel = track(new THREE.BoxGeometry(0.11, 0.42, 0.04));
  const coatTail = track(new THREE.BoxGeometry(0.36, DIM.coatTailHeightM, 0.08));
  applyVerticalAoVertexColors(coatTail, 0.72, 0.94);
  const collar = track(new THREE.TorusGeometry(0.14, 0.042, 6, 12));
  collar.rotateX(Math.PI / 2);
  applyVerticalAoVertexColors(collar, 0.84, 1.04);
  const scarfTail = track(new THREE.BoxGeometry(0.085, 0.28, 0.026));
  applyVerticalAoVertexColors(scarfTail, 0.76, 1.02);
  const satchel = track(new THREE.BoxGeometry(0.10, 0.19, 0.17));
  const head = track(new THREE.SphereGeometry(DIM.headRadiusM, 12, 10));
  applyVerticalAoVertexColors(head, 0.85, 1.04);
  const hair = track(
    new THREE.SphereGeometry(DIM.headRadiusM * 1.07, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
  );
  const visor = track(new THREE.BoxGeometry(0.19, 0.044, 0.055));
  const armSleeve = track(new THREE.CapsuleGeometry(0.056, 0.34, 4, 8));
  applyVerticalAoVertexColors(armSleeve, 0.80, 1.03);
  const hand = track(new THREE.SphereGeometry(0.046, 8, 6));
  applyVerticalAoVertexColors(hand, 0.88, 1.02);
  const leg = track(new THREE.CylinderGeometry(0.072, 0.060, 0.66, 8));
  applyVerticalAoVertexColors(leg, 0.74, 0.98);
  const boot = track(new THREE.BoxGeometry(0.125, 0.11, 0.23));

  sharedAvatarPool = {
    refCount: 1,
    toonRamp,
    shadowTex,
    lapelMat,
    trouserMat,
    skinMat,
    inkMat,
    satchelMat,
    visorMat,
    shadowMat,
    geos: {
      shadow,
      torso,
      lapel,
      coatTail,
      collar,
      scarfTail,
      satchel,
      head,
      hair,
      visor,
      armSleeve,
      hand,
      leg,
      boot,
    },
    allDisposables,
  };
  return sharedAvatarPool;
}

function releaseSharedAvatarPool(pool: SharedAvatarAssetPool): void {
  if (sharedAvatarPool !== pool) return;
  pool.refCount -= 1;
  if (pool.refCount <= 0) {
    for (const d of pool.allDisposables) d.dispose();
    sharedAvatarPool = null;
  }
}

export function getSharedAvatarPoolStats(): {
  active: boolean;
  refCount: number;
  geometryCount: number;
  sharedMaterialCount: number;
  textureCount: number;
} {
  if (!sharedAvatarPool) {
    return { active: false, refCount: 0, geometryCount: 0, sharedMaterialCount: 0, textureCount: 0 };
  }
  return {
    active: true,
    refCount: sharedAvatarPool.refCount,
    geometryCount: Object.keys(sharedAvatarPool.geos).length,
    sharedMaterialCount: 7,
    textureCount: 2,
  };
}

export function createLocalPlayerCharacter(
  options: CreateLocalPlayerCharacterOptions = {},
): LocalPlayerCharacterRig {
  const pool = acquireSharedAvatarPool();
  const { geos, shadowMat } = pool;

  let currentAppearance: AvatarAppearance = sanitizeAvatarAppearance(
    options.appearance,
    options.coatColorHex ?? DEFAULT_AVATAR_APPEARANCE.coatColorHex,
  );
  let currentCoatHex = resolveAvatarCoatColor(currentAppearance.coatColorHex);
  let disposed = false;
  let partCount = 0;

  // Per-instance mutable PBR materials so each player displays unique customized colors
  // while still sharing 100% of pooled BufferGeometries & textures.
  const coatMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.coatColorHex,
    roughness: 0.46,
    metalness: 0.22,
    vertexColors: true,
  });
  const coatTrimMat = new THREE.MeshStandardMaterial({
    color: shadeHexColor(currentAppearance.coatColorHex, 0.72),
    roughness: 0.34,
    metalness: 0.48,
    vertexColors: true,
  });
  const upperMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.upperColorHex,
    roughness: 0.48,
    metalness: 0.14,
  });
  const trouserMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.lowerColorHex,
    roughness: 0.58,
    metalness: 0.16,
    vertexColors: true,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.skinToneHex,
    roughness: 0.62,
    metalness: 0.0,
    vertexColors: true,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.hairColorHex,
    roughness: 0.52,
    metalness: 0.14,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.footwearColorHex,
    roughness: 0.42,
    metalness: 0.28,
  });
  const satchelMat = new THREE.MeshStandardMaterial({
    color: shadeHexColor(currentAppearance.upperColorHex, 0.85),
    roughness: 0.4,
    metalness: 0.46,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: currentAppearance.accentColorHex,
    emissive: currentAppearance.accentColorHex,
    emissiveIntensity: 0.48,
    metalness: 0.85,
    roughness: 0.14,
  });
  const lapelMat = upperMat;
  const inkMat = bootMat;
  const instanceMats = [
    coatMat,
    coatTrimMat,
    upperMat,
    trouserMat,
    skinMat,
    hairMat,
    bootMat,
    satchelMat,
    visorMat,
  ];

  const castShadow = Boolean(options.castShadow);
  const makeMesh = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    enableShadow = castShadow,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = enableShadow;
    mesh.receiveShadow = false;
    partCount += 1;
    return mesh;
  };

  // Root group — pivot sits strictly bottom-center at y = 0 (player feet)
  const root = new THREE.Group();
  root.name = 'local-player-character';

  // Soft grounded contact shadow disc (prevents floating visual read)
  const contactShadow = makeMesh('player-contact-shadow', geos.shadow, shadowMat, false);
  contactShadow.position.y = 0.02;
  contactShadow.renderOrder = 1;
  root.add(contactShadow);

  // Body pivot at hip height for bob/lean/sway
  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'player-body-pivot';
  bodyPivot.position.y = DIM.hipHeightM;
  root.add(bodyPivot);

  // Torso pivot (for lean & counter-twist relative to hips)
  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'player-torso-pivot';
  bodyPivot.add(torsoPivot);

  // 1. Primary silhouette: tailored long coat torso
  const torsoMesh = makeMesh('player-coat-torso', geos.torso, coatMat);
  torsoMesh.position.y = DIM.torsoHeightM * 0.5;
  torsoMesh.scale.set(1.08, 1, 0.78);
  torsoPivot.add(torsoMesh);

  // 2. Inner lapel / shirt front accent (clear forward facing cue on +Z)
  const lapelMesh = makeMesh('player-coat-lapel', geos.lapel, lapelMat, false);
  lapelMesh.position.set(0, 0.30, 0.145);
  torsoPivot.add(lapelMesh);

  // 3. Articulated rear coat tail / skirt
  const coatTailPivot = new THREE.Group();
  coatTailPivot.name = 'player-coat-tail-pivot';
  coatTailPivot.position.set(0, 0.04, -0.05);
  torsoPivot.add(coatTailPivot);

  const coatTailMesh = makeMesh('player-coat-tail', geos.coatTail, coatTrimMat);
  coatTailMesh.position.set(0, -DIM.coatTailHeightM * 0.46, -0.05);
  coatTailPivot.add(coatTailMesh);

  // 4. Collar / scarf wrap + dynamic trailing scarf tail
  const collarMesh = makeMesh('player-scarf-collar', geos.collar, coatTrimMat);
  collarMesh.position.set(0, DIM.neckYFromHipM - 0.02, 0);
  torsoPivot.add(collarMesh);

  const scarfTailPivot = new THREE.Group();
  scarfTailPivot.name = 'player-scarf-tail-pivot';
  scarfTailPivot.position.set(0.06, DIM.neckYFromHipM - 0.03, -0.13);
  torsoPivot.add(scarfTailPivot);

  const scarfTailMesh = makeMesh('player-scarf-tail', geos.scarfTail, coatTrimMat, false);
  scarfTailMesh.position.set(0, -0.13, -0.02);
  scarfTailPivot.add(scarfTailMesh);

  // 5. Crossbody messenger satchel (asymmetric silhouette & back/side read)
  const satchelMesh = makeMesh('player-satchel', geos.satchel, satchelMat);
  satchelMesh.position.set(-0.21, 0.08, -0.03);
  satchelMesh.rotation.z = 0.08;
  torsoPivot.add(satchelMesh);

  // 6. Head assembly (neck + stylized head + hair cap + front visor)
  const headPivot = new THREE.Group();
  headPivot.name = 'player-head-pivot';
  headPivot.position.set(0, DIM.neckYFromHipM, 0);
  torsoPivot.add(headPivot);

  const headMesh = makeMesh('player-head', geos.head, skinMat);
  headMesh.position.y = DIM.headCenterYFromHipM - DIM.neckYFromHipM;
  headPivot.add(headMesh);

  const hairMesh = makeMesh('player-hair-cap', geos.hair, hairMat, false);
  hairMesh.position.set(0, DIM.headCenterYFromHipM - DIM.neckYFromHipM + 0.015, -0.012);
  hairMesh.rotation.x = -0.22;
  headPivot.add(hairMesh);

  // Subtle hair silhouette variant accent (reuses head/coatTail geometry, zero new buffers)
  const hairAccent = makeMesh('player-hair-accent', geos.hand, hairMat, false);
  hairAccent.position.set(0, DIM.headCenterYFromHipM - DIM.neckYFromHipM + DIM.headRadiusM * 0.92, -DIM.headRadiusM * 0.65);
  hairAccent.scale.set(1.1, 1.0, 1.1);
  headPivot.add(hairAccent);

  // Directional optical brow/visor facing +Z
  const visorMesh = makeMesh('player-visor', geos.visor, visorMat, false);
  visorMesh.position.set(0, DIM.headCenterYFromHipM - DIM.neckYFromHipM + 0.015, DIM.headRadiusM - 0.012);
  headPivot.add(visorMesh);

  // 7–8. Left & Right Arms (shared pooled geometries for lightweight draw/memory footprint)
  const createArm = (side: -1 | 1, label: string): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = label;
    pivot.position.set(side * DIM.shoulderOffsetXM, DIM.shoulderYFromHipM, 0);

    const sleeve = makeMesh(`${label}-sleeve`, geos.armSleeve, coatMat);
    sleeve.position.y = -0.22;
    pivot.add(sleeve);

    const hand = makeMesh(`${label}-hand`, geos.hand, skinMat, false);
    hand.position.y = -0.45;
    pivot.add(hand);

    torsoPivot.add(pivot);
    return pivot;
  };

  const leftArmPivot = createArm(1, 'player-arm-left');
  const rightArmPivot = createArm(-1, 'player-arm-right');

  // 9–10. Left & Right Legs (trouser + boot resting flush on y = 0)
  const createLeg = (side: -1 | 1, label: string): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = label;
    pivot.position.set(side * 0.105, 0, 0);

    const leg = makeMesh(`${label}-trouser`, geos.leg, trouserMat);
    leg.position.y = -0.36;
    pivot.add(leg);

    const boot = makeMesh(`${label}-boot`, geos.boot, inkMat);
    // Boot bottom sits strictly at -hipHeightM (= world y = 0 in neutral pose)
    boot.position.set(0, -DIM.hipHeightM + 0.055, 0.042);
    pivot.add(boot);

    bodyPivot.add(pivot);
    return pivot;
  };

  const leftLegPivot = createLeg(1, 'player-leg-left');
  const rightLegPivot = createLeg(-1, 'player-leg-right');

  const applyAppearanceState = (next: AvatarAppearance): void => {
    currentAppearance = next;
    currentCoatHex = next.coatColorHex;

    coatMat.color.setHex(next.coatColorHex);
    coatTrimMat.color.setHex(shadeHexColor(next.coatColorHex, 0.72));
    upperMat.color.setHex(next.upperColorHex);
    trouserMat.color.setHex(next.lowerColorHex);
    skinMat.color.setHex(next.skinToneHex);
    hairMat.color.setHex(next.hairColorHex);
    bootMat.color.setHex(next.footwearColorHex);
    satchelMat.color.setHex(shadeHexColor(next.upperColorHex, 0.85));
    visorMat.color.setHex(next.accentColorHex);
    visorMat.emissive.setHex(next.accentColorHex);

    // Hair silhouette style
    if (next.hairStyle === 'cropped') {
      hairMesh.scale.set(0.96, 0.84, 0.96);
      hairMesh.rotation.x = -0.14;
      hairAccent.visible = false;
    } else if (next.hairStyle === 'swept') {
      hairMesh.scale.set(1.04, 1.05, 1.12);
      hairMesh.rotation.x = -0.34;
      hairAccent.visible = false;
    } else if (next.hairStyle === 'bob') {
      hairMesh.scale.set(1.08, 1.28, 1.08);
      hairMesh.rotation.x = -0.18;
      hairAccent.visible = false;
    } else if (next.hairStyle === 'topknot') {
      hairMesh.scale.set(1.0, 0.95, 1.0);
      hairMesh.rotation.x = -0.22;
      hairAccent.visible = true;
    } else {
      hairMesh.scale.set(1.0, 1.0, 1.0);
      hairMesh.rotation.x = -0.22;
      hairAccent.visible = false;
    }

    // Outfit style adjustments
    if (next.outfitStyle === 'blazer') {
      coatTailPivot.visible = true;
      coatTailMesh.scale.set(0.96, 0.62, 0.95);
      torsoMesh.scale.set(1.05, 1.0, 0.76);
    } else if (next.outfitStyle === 'tactical') {
      coatTailPivot.visible = true;
      coatTailMesh.scale.set(1.04, 0.44, 1.1);
      torsoMesh.scale.set(1.14, 1.0, 0.84);
    } else if (next.outfitStyle === 'minimal') {
      coatTailPivot.visible = false;
      torsoMesh.scale.set(1.02, 1.0, 0.74);
    } else {
      coatTailPivot.visible = true;
      coatTailMesh.scale.set(1.0, 1.0, 1.0);
      torsoMesh.scale.set(1.08, 1.0, 0.78);
    }

    // Accessories
    const hasScarf = next.accessory === 'scarf' || next.accessory === 'full-kit';
    const hasSatchel = next.accessory === 'satchel' || next.accessory === 'full-kit';
    const hasVisor = next.accessory === 'visor-band' || next.accessory === 'full-kit';
    collarMesh.visible = true;
    scarfTailPivot.visible = hasScarf;
    satchelMesh.visible = hasSatchel;
    visorMesh.scale.set(hasVisor ? 1.14 : 0.96, hasVisor ? 1.15 : 0.88, 1.0);
    visorMat.emissiveIntensity = hasVisor ? 0.65 : 0.28;
  };

  applyAppearanceState(currentAppearance);
  ensureAvatarVertexColorAttributes(root);

  const setCoatColor = (hex: number): void => {
    if (disposed) return;
    const next = resolveAvatarCoatColor(hex);
    if (next === currentCoatHex) return;
    applyAppearanceState({ ...currentAppearance, coatColorHex: next });
  };

  const setAppearance = (appearance: Partial<AvatarAppearance>): void => {
    if (disposed) return;
    const clean = sanitizeAvatarAppearance({ ...currentAppearance, ...appearance }, currentCoatHex);
    applyAppearanceState(clean);
  };

  const applyPose = (pose: CharacterPose): void => {
    if (disposed) return;
    bodyPivot.position.y = DIM.hipHeightM + pose.bodyBobY;
    bodyPivot.rotation.z = pose.hipSwayZ;

    torsoPivot.rotation.x = pose.bodyLeanX;
    torsoPivot.rotation.y = pose.bodyTwistY;
    headPivot.rotation.x = pose.headPitchX;

    leftLegPivot.rotation.x = pose.leftLegX;
    rightLegPivot.rotation.x = pose.rightLegX;

    leftArmPivot.rotation.x = pose.leftArmX;
    leftArmPivot.rotation.z = pose.leftArmZ;
    rightArmPivot.rotation.x = pose.rightArmX;
    rightArmPivot.rotation.z = pose.rightArmZ;

    coatTailPivot.rotation.x = pose.coatFlareX;
    scarfTailPivot.rotation.x = pose.scarfTrailX;

    contactShadow.scale.set(pose.shadowScale, 1, pose.shadowScale);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (root.parent) {
      root.parent.remove(root);
    }
    for (const mat of instanceMats) mat.dispose();
    releaseSharedAvatarPool(pool);
  };

  return {
    root,
    partCount,
    isFallback: false,
    setCoatColor,
    getCoatColor: () => currentCoatHex,
    setAppearance,
    getAppearance: () => ({ ...currentAppearance }),
    setVisible: (visible: boolean) => {
      root.visible = visible;
    },
    isVisible: () => root.visible,
    applyPose,
    refreshAfterContextRestore: () => {
      if (disposed) return;
      pool.shadowTex.needsUpdate = true;
      pool.toonRamp.needsUpdate = true;
    },
    dispose,
  };
}

/**
 * Ultra-lightweight visible fallback silhouette used only when the full modular
 * rig fails to initialize. Uses zero textures and zero complex materials so the
 * local player position is never left empty.
 */
export function createFallbackPlayerCharacter(
  options: CreateLocalPlayerCharacterOptions = {},
): LocalPlayerCharacterRig {
  let currentCoatHex = resolveAvatarCoatColor(options.coatColorHex);
  let disposed = false;

  const root = new THREE.Group();
  root.name = 'local-player-character';
  root.userData.isFallback = true;

  const bodyGeo = new THREE.CapsuleGeometry(0.24, 0.78, 4, 8);
  const headGeo = new THREE.SphereGeometry(0.16, 8, 6);
  const bodyMat = new THREE.MeshBasicMaterial({ color: currentCoatHex });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xeac8ae });

  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'player-fallback-body';
  bodyMesh.position.y = 0.63;
  root.add(bodyMesh);

  const headMesh = new THREE.Mesh(headGeo, headMat);
  headMesh.name = 'player-fallback-head';
  headMesh.position.y = 1.44;
  root.add(headMesh);

  return {
    root,
    partCount: 2,
    isFallback: true,
    setCoatColor(hex: number) {
      if (disposed) return;
      const next = resolveAvatarCoatColor(hex);
      currentCoatHex = next;
      bodyMat.color.setHex(next);
    },
    getCoatColor: () => currentCoatHex,
    setAppearance(appearance: Partial<AvatarAppearance>) {
      if (disposed) return;
      if (typeof appearance.coatColorHex === 'number') {
        const next = resolveAvatarCoatColor(appearance.coatColorHex);
        currentCoatHex = next;
        bodyMat.color.setHex(next);
      }
      if (typeof appearance.skinToneHex === 'number') {
        headMat.color.setHex(appearance.skinToneHex);
      }
    },
    getAppearance: () => ({ ...DEFAULT_AVATAR_APPEARANCE, coatColorHex: currentCoatHex }),
    setVisible(visible: boolean) {
      root.visible = visible;
    },
    isVisible: () => root.visible,
    applyPose(pose: CharacterPose) {
      if (disposed) return;
      bodyMesh.position.y = 0.63 + pose.bodyBobY;
      headMesh.position.y = 1.44 + pose.bodyBobY;
    },
    refreshAfterContextRestore: () => {},
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      bodyGeo.dispose();
      headGeo.dispose();
      bodyMat.dispose();
      headMat.dispose();
      root.clear();
    },
  };
}

/**
 * Remove any stale duplicate local-player-character roots from a scene while
 * keeping the single authoritative activeRoot attached.
 */
export function dedupeLocalPlayerMeshes(
  scene: THREE.Scene,
  activeRoot: THREE.Object3D,
): number {
  const stale: THREE.Object3D[] = [];
  for (const child of scene.children) {
    if (child.name === 'local-player-character' && child !== activeRoot) {
      stale.push(child);
    }
  }
  for (const obj of stale) {
    scene.remove(obj);
  }
  if (activeRoot.parent !== scene) {
    scene.add(activeRoot);
  }
  return stale.length;
}
