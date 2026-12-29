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
import {
  CHARACTER_DIMENSIONS as DIM,
  resolveAvatarCoatColor,
  shadeHexColor,
  type CharacterPose,
} from '../../lib/localPlayerCharacter';

export interface LocalPlayerCharacterRig {
  readonly root: THREE.Group;
  readonly partCount: number;
  setCoatColor(hex: number): void;
  getCoatColor(): number;
  setVisible(visible: boolean): void;
  isVisible(): boolean;
  applyPose(pose: CharacterPose): void;
  dispose(): void;
}

export interface CreateLocalPlayerCharacterOptions {
  coatColorHex?: number;
  castShadow?: boolean;
}

function createToonRampTexture(): THREE.DataTexture {
  const levels = new Uint8Array([112, 162, 214, 255]);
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

export function createLocalPlayerCharacter(
  options: CreateLocalPlayerCharacterOptions = {},
): LocalPlayerCharacterRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  let currentCoatHex = resolveAvatarCoatColor(options.coatColorHex);
  let disposed = false;
  let partCount = 0;

  const toonRamp = trackTex(createToonRampTexture());
  const shadowTex = trackTex(createContactShadowTexture());

  // Materials (shared across parts, varied visual finish between coat, trim, skin, visor)
  const coatMat = trackMat(
    new THREE.MeshToonMaterial({
      color: currentCoatHex,
      gradientMap: toonRamp,
    }),
  );
  const coatTrimMat = trackMat(
    new THREE.MeshToonMaterial({
      color: shadeHexColor(currentCoatHex, 0.72),
      gradientMap: toonRamp,
    }),
  );
  const lapelMat = trackMat(
    new THREE.MeshToonMaterial({
      color: 0xf1eadc,
      gradientMap: toonRamp,
    }),
  );
  const trouserMat = trackMat(
    new THREE.MeshToonMaterial({
      color: 0x2c273d,
      gradientMap: toonRamp,
    }),
  );
  const skinMat = trackMat(
    new THREE.MeshToonMaterial({
      color: 0xe6c4aa,
      gradientMap: toonRamp,
    }),
  );
  const inkMat = trackMat(
    new THREE.MeshToonMaterial({
      color: 0x1f1930,
      gradientMap: toonRamp,
    }),
  );
  const satchelMat = trackMat(
    new THREE.MeshToonMaterial({
      color: 0x8b674d,
      gradientMap: toonRamp,
    }),
  );
  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x98b7e8,
      emissive: 0x45629a,
      emissiveIntensity: 0.35,
      roughness: 0.22,
      metalness: 0.45,
    }),
  );
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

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
  const shadowGeo = trackGeo(new THREE.CircleGeometry(DIM.shadowRadiusM, 18));
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = makeMesh('player-contact-shadow', shadowGeo, shadowMat, false);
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
  const torsoGeo = trackGeo(
    new THREE.CylinderGeometry(
      DIM.torsoTopRadiusM,
      DIM.torsoBottomRadiusM,
      DIM.torsoHeightM,
      10,
      1,
    ),
  );
  const torsoMesh = makeMesh('player-coat-torso', torsoGeo, coatMat);
  torsoMesh.position.y = DIM.torsoHeightM * 0.5;
  torsoMesh.scale.set(1.08, 1, 0.78);
  torsoPivot.add(torsoMesh);

  // 2. Inner lapel / shirt front accent (clear forward facing cue on +Z)
  const lapelGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.42, 0.04));
  const lapelMesh = makeMesh('player-coat-lapel', lapelGeo, lapelMat, false);
  lapelMesh.position.set(0, 0.30, 0.145);
  torsoPivot.add(lapelMesh);

  // 3. Articulated rear coat tail / skirt
  const coatTailPivot = new THREE.Group();
  coatTailPivot.name = 'player-coat-tail-pivot';
  coatTailPivot.position.set(0, 0.04, -0.05);
  torsoPivot.add(coatTailPivot);

  const coatTailGeo = trackGeo(new THREE.BoxGeometry(0.36, DIM.coatTailHeightM, 0.08));
  const coatTailMesh = makeMesh('player-coat-tail', coatTailGeo, coatTrimMat);
  coatTailMesh.position.set(0, -DIM.coatTailHeightM * 0.46, -0.05);
  coatTailPivot.add(coatTailMesh);

  // 4. Collar / scarf wrap + dynamic trailing scarf tail
  const collarGeo = trackGeo(new THREE.TorusGeometry(0.14, 0.042, 6, 12));
  collarGeo.rotateX(Math.PI / 2);
  const collarMesh = makeMesh('player-scarf-collar', collarGeo, coatTrimMat);
  collarMesh.position.set(0, DIM.neckYFromHipM - 0.02, 0);
  torsoPivot.add(collarMesh);

  const scarfTailPivot = new THREE.Group();
  scarfTailPivot.name = 'player-scarf-tail-pivot';
  scarfTailPivot.position.set(0.06, DIM.neckYFromHipM - 0.03, -0.13);
  torsoPivot.add(scarfTailPivot);

  const scarfTailGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.28, 0.026));
  const scarfTailMesh = makeMesh('player-scarf-tail', scarfTailGeo, coatTrimMat, false);
  scarfTailMesh.position.set(0, -0.13, -0.02);
  scarfTailPivot.add(scarfTailMesh);

  // 5. Crossbody messenger satchel (asymmetric silhouette & back/side read)
  const satchelGeo = trackGeo(new THREE.BoxGeometry(0.10, 0.19, 0.17));
  const satchelMesh = makeMesh('player-satchel', satchelGeo, satchelMat);
  satchelMesh.position.set(-0.21, 0.08, -0.03);
  satchelMesh.rotation.z = 0.08;
  torsoPivot.add(satchelMesh);

  // 6. Head assembly (neck + stylized head + hair cap + front visor)
  const headPivot = new THREE.Group();
  headPivot.name = 'player-head-pivot';
  headPivot.position.set(0, DIM.neckYFromHipM, 0);
  torsoPivot.add(headPivot);

  const headGeo = trackGeo(new THREE.SphereGeometry(DIM.headRadiusM, 12, 10));
  const headMesh = makeMesh('player-head', headGeo, skinMat);
  headMesh.position.y = DIM.headCenterYFromHipM - DIM.neckYFromHipM;
  headPivot.add(headMesh);

  const hairGeo = trackGeo(
    new THREE.SphereGeometry(DIM.headRadiusM * 1.07, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
  );
  const hairMesh = makeMesh('player-hair-cap', hairGeo, inkMat, false);
  hairMesh.position.set(0, DIM.headCenterYFromHipM - DIM.neckYFromHipM + 0.015, -0.012);
  hairMesh.rotation.x = -0.22;
  headPivot.add(hairMesh);

  // Directional optical brow/visor facing +Z
  const visorGeo = trackGeo(new THREE.BoxGeometry(0.19, 0.044, 0.055));
  const visorMesh = makeMesh('player-visor', visorGeo, visorMat, false);
  visorMesh.position.set(0, DIM.headCenterYFromHipM - DIM.neckYFromHipM + 0.015, DIM.headRadiusM - 0.012);
  headPivot.add(visorMesh);

  // 7–8. Left & Right Arms (shared geometries for lightweight draw/memory footprint)
  const armSleeveGeo = trackGeo(new THREE.CapsuleGeometry(0.056, 0.34, 4, 8));
  const handGeo = trackGeo(new THREE.SphereGeometry(0.046, 8, 6));

  const createArm = (side: -1 | 1, label: string): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = label;
    pivot.position.set(side * DIM.shoulderOffsetXM, DIM.shoulderYFromHipM, 0);

    const sleeve = makeMesh(`${label}-sleeve`, armSleeveGeo, coatMat);
    sleeve.position.y = -0.22;
    pivot.add(sleeve);

    const hand = makeMesh(`${label}-hand`, handGeo, skinMat, false);
    hand.position.y = -0.45;
    pivot.add(hand);

    torsoPivot.add(pivot);
    return pivot;
  };

  const leftArmPivot = createArm(1, 'player-arm-left');
  const rightArmPivot = createArm(-1, 'player-arm-right');

  // 9–10. Left & Right Legs (trouser + boot resting flush on y = 0)
  const legGeo = trackGeo(new THREE.CylinderGeometry(0.072, 0.060, 0.66, 8));
  const bootGeo = trackGeo(new THREE.BoxGeometry(0.125, 0.11, 0.23));

  const createLeg = (side: -1 | 1, label: string): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = label;
    pivot.position.set(side * 0.105, 0, 0);

    const leg = makeMesh(`${label}-trouser`, legGeo, trouserMat);
    leg.position.y = -0.36;
    pivot.add(leg);

    const boot = makeMesh(`${label}-boot`, bootGeo, inkMat);
    // Boot bottom sits strictly at -hipHeightM (= world y = 0 in neutral pose)
    boot.position.set(0, -DIM.hipHeightM + 0.055, 0.042);
    pivot.add(boot);

    bodyPivot.add(pivot);
    return pivot;
  };

  const leftLegPivot = createLeg(1, 'player-leg-left');
  const rightLegPivot = createLeg(-1, 'player-leg-right');

  const setCoatColor = (hex: number): void => {
    if (disposed) return;
    const next = resolveAvatarCoatColor(hex);
    if (next === currentCoatHex) return;
    currentCoatHex = next;
    coatMat.color.setHex(next);
    coatTrimMat.color.setHex(shadeHexColor(next, 0.72));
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
    const disposedSet = new Set<{ dispose: () => void }>();
    for (const g of geometries) {
      if (!disposedSet.has(g)) {
        disposedSet.add(g);
        g.dispose();
      }
    }
    for (const m of materials) {
      if (!disposedSet.has(m)) {
        disposedSet.add(m);
        m.dispose();
      }
    }
    for (const t of textures) {
      if (!disposedSet.has(t)) {
        disposedSet.add(t);
        t.dispose();
      }
    }
  };

  return {
    root,
    partCount,
    setCoatColor,
    getCoatColor: () => currentCoatHex,
    setVisible: (visible: boolean) => {
      root.visible = visible;
    },
    isVisible: () => root.visible,
    applyPose,
    dispose,
  };
}
