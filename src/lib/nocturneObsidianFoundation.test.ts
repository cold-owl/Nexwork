import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  OBSIDIAN_FOUNDATION_CONSTANTS,
  generateObsidianFoundationLayout,
} from './obsidianFoundationLayout';
import { createNocturneMaterialLibrary } from '../components/world/nocturneMaterials';
import { getMasterplanLayout } from './worldCollisionRegistry';
import { MASTERPLAN_DISTRICTS, getMasterplanCenterWorld } from './nocturneMasterplan';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { createInitialPlayerState, stepPlayerPhysics, type PhysicsWorld } from './nocturnePhysics';

function withMockCanvas<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const makeContext = (canvas: { width: number; height: number }) => {
    let buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    let currentFill = 'rgb(128,128,128)';
    const grad = { addColorStop: () => {} };
    return {
      get fillStyle() { return currentFill; },
      set fillStyle(v: unknown) { if (typeof v === 'string') currentFill = v; },
      strokeStyle: '#000000',
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
      fillRect: () => {},
      clearRect: () => { buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4); },
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
        buffer = new Uint8ClampedArray(img.data);
      },
      getImageData: () => ({ width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(buffer) }),
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      save: () => {},
      restore: () => {},
    };
  };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`Unexpected element: ${tag}`);
      const c = { width: 128, height: 128, ctx: null as unknown };
      return {
        get width() { return c.width; },
        set width(v: number) { c.width = v; },
        get height() { return c.height; },
        set height(v: number) { c.height = v; },
        getContext: () => {
          if (!c.ctx) c.ctx = makeContext(c);
          return c.ctx;
        },
      };
    },
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
}

test('building materials enforce matte PBR language across day, evening, and night with zero chrome glare', () => {
  withMockCanvas(() => {
    const lib = createNocturneMaterialLibrary(4, { pbrTextureSize: 128, glassTier: 'ultra' });
    try {
      for (const tod of ['day', 'evening', 'night'] as const) {
        lib.applyTimeOfDay(tod);

        // Concrete & stone: metalness 0, high matte roughness, restrained envMapIntensity
        for (const [name, mat] of [
          ['limestone', lib.limestone],
          ['travertine', lib.travertine],
          ['basalt', lib.basalt],
          ['polishedConcrete', lib.polishedConcrete],
          ['texturedConcrete', lib.texturedConcrete],
          ['sculptedStone', lib.sculptedStone],
          ['architecturalStoneDetail', lib.architecturalStoneDetail],
        ] as const) {
          assert.equal(mat.metalness, 0.0, `${tod} ${name} metalness must be 0`);
          assert.ok(mat.roughness >= 0.88, `${tod} ${name} roughness too glossy: ${mat.roughness}`);
          assert.ok(mat.envMapIntensity <= 0.22, `${tod} ${name} envMapIntensity too high: ${mat.envMapIntensity}`);
        }

        // Ceramic & painted/composite panels: metalness <= 0.05, clearcoat 0, matte roughness
        for (const [name, mat] of [
          ['ceramicPanel', lib.ceramicPanel],
          ['compositePanel', lib.compositePanel],
          ['facadePanel', lib.facadePanel],
          ['mattePolymer', lib.mattePolymer],
          ['highDensityStructural', lib.highDensityStructural],
        ] as const) {
          assert.ok(mat.metalness <= 0.05, `${tod} ${name} metalness too high: ${mat.metalness}`);
          assert.ok(mat.roughness >= 0.90, `${tod} ${name} roughness too glossy: ${mat.roughness}`);
          assert.ok(mat.envMapIntensity <= 0.22, `${tod} ${name} envMapIntensity too high: ${mat.envMapIntensity}`);
          if (mat instanceof THREE.MeshPhysicalMaterial) {
            assert.equal(mat.clearcoat, 0.0, `${tod} ${name} must not have glossy clearcoat`);
          }
        }

        // Structural/metal details: brushed/matte, no mirror chrome
        for (const [name, mat] of [
          ['brushedSteel', lib.brushedSteel],
          ['titanium', lib.titanium],
          ['gunmetal', lib.gunmetal],
          ['anodizedAluminium', lib.anodizedAluminium],
          ['bronze', lib.bronze],
          ['darkBronzeFin', lib.darkBronzeFin],
          ['satinAluminium', lib.satinAluminium],
          ['perforatedMetal', lib.perforatedMetal],
        ] as const) {
          assert.ok(mat.roughness >= 0.56, `${tod} ${name} metal too mirror-like: ${mat.roughness}`);
          assert.ok(mat.metalness >= 0.80, `${tod} ${name} alloy metalness too low: ${mat.metalness}`);
          assert.ok(mat.envMapIntensity <= 0.40, `${tod} ${name} envMapIntensity too shiny: ${mat.envMapIntensity}`);
        }

        // Polished metal trim is a deliberate hero highlight, distinct from
        // the brushed matte structural alloys checked above.
        assert.ok(lib.polishedMetalTrim.metalness >= 0.95, 'Polished trim must remain metallic');
        assert.ok(lib.polishedMetalTrim.roughness <= 0.14, 'Polished trim must retain a polished finish');
        assert.ok(lib.polishedMetalTrim.envMapIntensity <= 0.40, 'Polished trim environment response must remain controlled');

        // Architectural glass: subdued anti-glare smoked finish
        for (const [name, mat] of [
          ['clearGlass', lib.clearGlass],
          ['smokedGlass', lib.smokedGlass],
          ['frostedGlass', lib.frostedGlass],
          ['structuralGlass', lib.structuralGlass],
          ['reflectiveGlass', lib.reflectiveGlass],
          ['smartGlass', lib.smartGlass],
          ['illuminatedGlass', lib.illuminatedGlass],
          ['layeredGlassFacade', lib.layeredGlassFacade],
        ] as const) {
          assert.ok(mat.roughness >= 0.32, `${tod} ${name} glass too mirror-like: ${mat.roughness}`);
          assert.ok(mat.clearcoat <= 0.12, `${tod} ${name} glass clearcoat too glossy: ${mat.clearcoat}`);
          assert.ok(mat.envMapIntensity <= 0.50, `${tod} ${name} glass envMapIntensity too high: ${mat.envMapIntensity}`);
        }

        // Obsidian Mirrorfield contrast: matte plates vs soft satin-black reflective hero plates
        assert.equal(lib.obsidianMatte.metalness, 0.0);
        assert.ok(lib.obsidianMatte.roughness >= 0.86);
        assert.ok(lib.obsidianMatte.envMapIntensity <= 0.2);
        assert.ok(lib.obsidianSatinReflective.envMapIntensity >= 0.38);
        assert.ok(lib.obsidianSatinReflective.envMapIntensity > lib.obsidianMatte.envMapIntensity * 2);
        assert.ok(lib.obsidianSatinReflective.roughnessMap, 'Satin obsidian must use controlled roughnessMap for blurred reflections');
      }

      // Outer tower ORM glazing must be anti-glare smoked (never mirror roughness ~26/255)
      const cityOrm = lib.cityTowerFacade.roughnessMap as THREE.CanvasTexture;
      assert.ok(cityOrm, 'cityTowerFacade must bind packed ORM map');
      assert.ok(lib.cityTowerFacade.envMapIntensity <= 0.26);
      assert.ok(lib.arcologyCladding.envMapIntensity <= 0.28);

      // Preserved water remains reflective & distinct from matte buildings
      assert.ok(lib.waterSurface.envMapIntensity >= 1.5, 'Water reflections must stay preserved');
    } finally {
      lib.dispose();
    }
  });
});

test('Obsidian Mirrorfield layout segments the 6km foundation cleanly below all preserved city surfaces', () => {
  const layout = getMasterplanLayout();
  const foundation = generateObsidianFoundationLayout({
    parks: layout.innerParks,
    roads: layout.roadSegments
      .filter((seg) => seg.kind !== 'bridge')
      .map((seg) => ({
        sx: seg.start.x,
        sz: seg.start.z,
        ex: seg.end.x,
        ez: seg.end.z,
        halfWidthM: seg.widthM * 0.5 + 4.8,
      })),
    districts: MEGABUILDING_SPECS.map((bSpec) => {
      const d = MASTERPLAN_DISTRICTS.find((md) => md.id === bSpec.districtId);
      const center = d ? getMasterplanCenterWorld(d) : { x: 0, z: 0 };
      return {
        x: center.x,
        z: center.z,
        halfW: Math.max(bSpec.widthM * 0.5 + 24, 52),
        halfD: Math.max(bSpec.depthM * 0.5 + 32, 62),
      };
    }),
  });

  const { stats } = foundation;
  assert.ok(stats.totalPlates >= 350, `Expected substantial modular plate field, got ${stats.totalPlates}`);
  assert.ok(stats.innerPlates >= 100, `Expected inner core Mirrorfield plates, got ${stats.innerPlates}`);
  assert.ok(stats.outerPlates >= 150, `Expected outer perimeter bastion plates, got ${stats.outerPlates}`);
  assert.ok(stats.mattePlates > stats.reflectivePlates, 'Most obsidian plates should remain matte');
  assert.ok(stats.reflectivePlates >= 40, 'Expected selective hero satin-black reflective plates');
  assert.ok(stats.glassInsetCount >= 10, 'Expected dark glass inset accents');
  assert.ok(stats.edgeRibCount >= 20, 'Expected structural edge ribs');
  assert.ok(stats.subBaseCount >= stats.outerPlates + 800, `Expected dense recessed shadow-gap sub-bases, got ${stats.subBaseCount}`);
  assert.ok(stats.canalBasinCount >= 32, 'Expected segmented dark canal basin floor');

  // Subtle inlay palette ratio: cyan dominant, warm secondary, violet ultra-rare
  assert.ok(stats.inlayCount > 0 && stats.inlayCount < stats.innerPlates, 'Inlays must stay restrained');
  assert.ok(stats.inlayCyanCount >= stats.inlayWarmCount);
  assert.ok(stats.inlayVioletCount <= Math.ceil(stats.inlayCount * 0.25));

  // Every single plate top Y MUST remain strictly below metroDeck (-0.76), prom (-0.74), park (-0.64), road (0.02)
  assert.ok(
    stats.maxTopY <= OBSIDIAN_FOUNDATION_CONSTANTS.maxPlateTopY,
    `Plate topY ${stats.maxTopY} exceeds safe max ${OBSIDIAN_FOUNDATION_CONSTANTS.maxPlateTopY}`,
  );
  assert.ok(stats.maxTopY < -0.76, 'Plates must stay below metroDeck');

  // No plate overlaps the Grand Ring Canal water band (1005..1062) or metroDeck (1118..1940)
  for (const p of foundation.plates) {
    const r = Math.hypot(p.x, p.z);
    if (p.zone === 'inner-core') {
      assert.ok(r < OBSIDIAN_FOUNDATION_CONSTANTS.innerMaxRadiusM, `Inner plate ${p.id} escaped canal edge at r=${r}`);
      for (const [rIn, rOut] of OBSIDIAN_FOUNDATION_CONSTANTS.promenadeRings) {
        assert.ok(!(r >= rIn && r <= rOut), `Inner plate ${p.id} overlaps promenade ring [${rIn}, ${rOut}] at r=${r}`);
      }
    } else {
      assert.ok(r >= OBSIDIAN_FOUNDATION_CONSTANTS.outerMinRadiusM, `Outer plate ${p.id} overlaps metroDeck at r=${r}`);
    }
  }
});

test('physics ground support keeps players safely grounded across Obsidian Mirrorfield seam gaps', () => {
  const world: PhysicsWorld = {
    groundY: 0,
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
  };
  // Spawn directly over an exposed inner Mirrorfield expansion seam area (e.g., r ~ 290 m, off roads/parks)
  let state = createInitialPlayerState(210, 0, 200, 0);
  for (let i = 0; i < 60; i++) {
    state = stepPlayerPhysics(
      state,
      { moveX: 0, moveZ: 1, run: false },
      world,
      1 / 60,
    );
  }
  assert.equal(state.grounded, true, 'Player must stay grounded across visual seam gaps');
  assert.ok(Math.abs(state.y - 0) < 0.05, `Player fell or hovered unexpectedly: y=${state.y}`);
});
