import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  NOCTURNE_MATERIAL_FAMILIES,
} from './nocturneArtDirection';
import { createHoverVehicle } from '../components/world/hoverVehicleMesh';
import { createLocalPlayerCharacter } from '../components/world/localPlayerCharacterMesh';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

test('active World builders use physically based materials for next-gen sci-fi architecture', () => {
  const pbrFiles = [
    'src/components/world/hoverVehicleMesh.ts',
    'src/components/world/localPlayerCharacterMesh.ts',
    'src/components/world/nocturneArchitectureBuilder.ts',
    'src/components/world/nocturneArchitectureKit.ts',
    'src/components/world/nocturneTransitBuilder.ts',
  ];

  for (const rel of pbrFiles) {
    const code = stripComments(read(rel));
    assert.equal(
      /new\s+THREE\.MeshToonMaterial\b/.test(code),
      false,
      `${rel} must use PBR materials instead of legacy MeshToonMaterial`,
    );
    assert.equal(
      /new\s+THREE\.Mesh(?:Standard|Physical)Material\b/.test(code),
      true,
      `${rel} must allocate PBR MeshStandardMaterial or MeshPhysicalMaterial`,
    );
  }

  const materialSource = stripComments(read('src/components/world/nocturneMaterials.ts'));
  assert.equal(
    /new\s+THREE\.MeshToonMaterial\b/.test(materialSource),
    false,
    'nocturneMaterials.ts must not use legacy MeshToonMaterial',
  );
  assert.match(materialSource, /new\s+THREE\.MeshPhysicalMaterial/);
  assert.match(materialSource, /const waterDualNormal = glassTier !== 'standard'/);
  assert.match(materialSource, /clearcoat:\s*waterDualNormal \? 1\.0 : 0\.4/);
  assert.match(materialSource, /normalMap:/);
  assert.match(materialSource, /roughnessMap:/);
  assert.match(materialSource, /metalnessMap:/);
  assert.match(materialSource, /aoMap:/);
});

test('hover vehicle and local character runtime rigs use PBR materials with clearcoat glazing', () => {
  const vehicle = createHoverVehicle();
  const character = createLocalPlayerCharacter();
  try {
    const checkRig = (root: THREE.Object3D, label: string, requireClearcoat: boolean) => {
      let pbrCount = 0;
      let clearcoatCount = 0;
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          assert.equal(
            mat instanceof THREE.MeshToonMaterial,
            false,
            `${label} mesh "${obj.name}" must not use legacy MeshToonMaterial`,
          );
          if (mat instanceof THREE.MeshStandardMaterial) {
            pbrCount += 1;
          }
          if (mat instanceof THREE.MeshPhysicalMaterial && mat.clearcoat > 0) {
            clearcoatCount += 1;
          }
        }
      });
      assert.ok(pbrCount > 0, `${label} must contain PBR MeshStandardMaterial surfaces`);
      if (requireClearcoat) {
        assert.ok(clearcoatCount > 0, `${label} must contain clearcoated MeshPhysicalMaterial hull/canopy surfaces`);
      }
    };

    checkRig(vehicle.root, 'hoverVehicle', true);
    checkRig(character.root, 'localCharacter', false);
  } finally {
    vehicle.dispose();
    character.dispose();
  }
});

test('nocturneMaterials sets NoColorSpace on linear textures and syncs time-of-day presets', () => {
  const src = read('src/components/world/nocturneMaterials.ts');
  assert.match(src, /tex\.colorSpace\s*=\s*THREE\.NoColorSpace/);
  assert.match(src, /roughnessMap/);
  assert.match(src, /p\.toonRampStops\[i\]/);
  assert.match(src, /toonGradient\.needsUpdate\s*=\s*true/);
});

test('signage plaques and interior occupancy luminaires obey NOCTURNE daylight emissive budgets', () => {
  const archSrc = read('src/components/world/nocturneArchitectureBuilder.ts');
  const signMatch = archSrc.match(/const signMat = new THREE\.MeshStandardMaterial\(\{[\s\S]*?emissiveIntensity:\s*([0-9.]+)/);
  assert.ok(signMatch, 'signMat emissiveIntensity declaration must exist');
  assert.ok(
    Number(signMatch[1]) <= NOCTURNE_MATERIAL_FAMILIES['signage-plaque'].maxEmissive.day,
    `signMat emissiveIntensity (${signMatch[1]}) exceeds signage-plaque day budget`,
  );

  const occMatch = archSrc.match(/const occMat = trackOwnedMat\(\s*new THREE\.MeshStandardMaterial\(\{[\s\S]*?emissiveIntensity:\s*([0-9.]+)/);
  assert.ok(occMatch, 'occMat emissiveIntensity declaration must exist');
  assert.ok(
    Number(occMatch[1]) <= NOCTURNE_MATERIAL_FAMILIES['lantern-glow'].maxEmissive.day,
    `occMat emissiveIntensity (${occMatch[1]}) exceeds lantern-glow day budget`,
  );

  const mpSrc = read('src/components/world/nocturneMasterplanBuilder.ts');
  assert.match(
    mpSrc,
    /const baseLantern = mats\.lightPrimaryWarm\.emissiveIntensity/,
    'occupancy lighting updater must scale from mats.lightPrimaryWarm.emissiveIntensity',
  );
  const maxDayOcc = NOCTURNE_LIGHTING_PRESETS.day.lanternEmissive * 1.05;
  assert.ok(
    maxDayOcc <= NOCTURNE_MATERIAL_FAMILIES['lantern-glow'].maxEmissive.day,
    `daytime occupancy target (${maxDayOcc}) must stay within lantern-glow day budget`,
  );
});

test('legacy createWorldPalette is unused and World React panels contain zero backdrop-blur classes', () => {
  const worldDir = path.join(ROOT, 'src/components/world');
  const entries = fs.readdirSync(worldDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const content = stripComments(fs.readFileSync(path.join(worldDir, entry.name), 'utf8'));
    if (entry.name.endsWith('.tsx')) {
      assert.equal(
        content.includes('backdrop-blur'),
        false,
        `src/components/world/${entry.name} must not apply backdrop-blur over WebGL`,
      );
    }
    if (entry.name !== 'worldMaterials.ts') {
      assert.equal(
        content.includes('createWorldPalette('),
        false,
        `src/components/world/${entry.name} must not call legacy createWorldPalette()`,
      );
    }
  }
});

test('index.css --district-* light and dark tokens stay synchronized with DISTRICT_ART_DIRECTION', () => {
  const css = read('src/index.css');
  const cssTokenMap: Record<(typeof ALL_MASTERPLAN_DISTRICT_IDS)[number], string> = {
    'central-nexus': 'nexus',
    'project-district': 'projects',
    'task-court': 'tasks',
    archive: 'archive',
    observatory: 'observatory',
    commons: 'commons',
    frontier: 'frontier',
    exchange: 'exchange',
    'the-academy': 'academy',
  };
  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    const profile = DISTRICT_ART_DIRECTION[id];
    const token = cssTokenMap[id];
    assert.ok(
      css.toLowerCase().includes(`--district-${token}: ${profile.accentHexLight.toLowerCase()}`),
      `index.css light token --district-${token} must match ${profile.accentHexLight}`,
    );
    assert.ok(
      css.toLowerCase().includes(`--district-${token}: ${profile.accentHexDark.toLowerCase()}`),
      `index.css dark token --district-${token} must match ${profile.accentHexDark}`,
    );
  }
});

test('hover vehicle extruded hull never occludes front/rear lightbars or twin thruster cores', () => {
  const rig = createHoverVehicle();
  try {
    rig.root.updateMatrixWorld(true);
    const bounds = (name: string) => {
      const obj = rig.root.getObjectByName(name);
      assert.ok(obj, `${name} must exist on hover vehicle rig`);
      return new THREE.Box3().setFromObject(obj);
    };
    const hull = bounds('vehicle-main-hull');
    const keel = bounds('vehicle-lower-keel');
    const front = bounds('vehicle-front-lightbar');
    const rear = bounds('vehicle-rear-lightbar');

    assert.ok(front.min.z > hull.max.z, 'front lightbar must clear hull nose');
    assert.ok(rear.min.z < hull.min.z, 'rear tail lightbar must sit proud of rear transom');
    assert.ok(keel.min.z > hull.min.z, 'lower keel must stay tucked forward of rear transom');

    for (const side of ['left', 'right'] as const) {
      const ring = bounds(`vehicle-${side}-thruster-ring`);
      const core = bounds(`vehicle-${side}-thruster-core`);
      assert.ok(ring.min.z < hull.min.z, `${side} thruster ring must clear rear hull transom`);
      assert.ok(core.min.z < hull.min.z, `${side} thruster core must sit unoccluded behind rear hull transom`);
    }
  } finally {
    rig.dispose();
  }
});
