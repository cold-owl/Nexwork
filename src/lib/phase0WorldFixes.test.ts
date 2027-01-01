import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHoverVehicle } from '../components/world/hoverVehicleMesh';

test('hover vehicle aligns thruster cores rearward, grounds underglow, anchors trails at nozzle, and swaps cleanly at 0.5', () => {
  const rig = createHoverVehicle();
  try {
    const underglow = rig.root.getObjectByName('vehicle-underglow');
    assert.ok(underglow, 'vehicle-underglow must exist');
    assert.equal(
      underglow.parent,
      rig.root,
      'underglow must be parented to root so it stays near the ground instead of floating through the hull',
    );
    assert.ok(
      underglow.position.y > 0 && underglow.position.y <= 0.1,
      `expected grounded underglow y in (0, 0.1], got ${underglow.position.y}`,
    );

    for (const side of ['left', 'right'] as const) {
      const core = rig.root.getObjectByName(`vehicle-${side}-thruster-core`);
      assert.ok(core, `vehicle-${side}-thruster-core must exist`);
      assert.ok(
        Math.abs(Math.abs(core.rotation.y) - Math.PI) < 1e-4,
        `expected ${side} thruster core rotated to face -Z (PI), got ${core.rotation.y}`,
      );

      const trail = rig.root.getObjectByName(`vehicle-${side}-energy-trail`) as {
        geometry: { boundingBox: { max: { z: number }; min: { z: number } } | null; computeBoundingBox(): void };
        position: { z: number };
      } | undefined;
      assert.ok(trail, `vehicle-${side}-energy-trail must exist`);
      trail.geometry.computeBoundingBox();
      assert.ok(trail.geometry.boundingBox, 'trail geometry must have bounding box');
      assert.ok(
        trail.geometry.boundingBox.max.z <= 1e-4,
        `trail front edge must stay at/behind nozzle (max.z <= 0), got ${trail.geometry.boundingBox.max.z}`,
      );
      assert.ok(
        trail.geometry.boundingBox.min.z < -0.5,
        `trail must extend aft into -Z, got min.z=${trail.geometry.boundingBox.min.z}`,
      );
      assert.ok(
        trail.position.z <= -1.35 && trail.position.z >= -1.42,
        `trail anchor must sit flush at rear nozzle exit, got z=${trail.position.z}`,
      );
    }

    const bodyPivot = rig.root.getObjectByName('hover-vehicle-body-pivot');
    assert.ok(bodyPivot, 'hover-vehicle-body-pivot must exist');

    // Verify seamless 0.5 handoff across progress in [0, 1] for both directions.
    for (const direction of ['to-vehicle', 'to-character'] as const) {
      for (let i = 0; i <= 100; i++) {
        const p = i / 100;
        rig.setTransition(p, direction);
        const vehicleMix = direction === 'to-vehicle' ? p : 1 - p;
        const characterMix = 1 - vehicleMix;
        const charVisible = characterMix >= 0.5;
        const vehicleBodyVisible: boolean = bodyPivot.visible;
        assert.equal(
          charVisible || vehicleBodyVisible,
          true,
          `invisible dead gap at direction=${direction} progress=${p}`,
        );
        if (underglow.visible !== vehicleBodyVisible) {
          assert.fail(`underglow visibility must match vehicle body visibility at progress=${p}`);
        }
      }
    }
  } finally {
    rig.dispose();
  }
});

test('hover vehicle materials use clearcoated aerospace PBR materials matching the sci-fi megacity', () => {
  const rig = createHoverVehicle();
  try {
    const hull = rig.root.getObjectByName('vehicle-main-hull') as {
      material: { isMeshPhysicalMaterial?: boolean; clearcoat?: number; metalness?: number };
    } | undefined;
    assert.ok(hull, 'vehicle-main-hull must exist');
    assert.equal(hull.material.isMeshPhysicalMaterial, true, 'hull must use MeshPhysicalMaterial');
    assert.ok((hull.material.clearcoat ?? 0) >= 0.9, 'hull must have clearcoat lacquer reflection');
    assert.ok((hull.material.metalness ?? 0) >= 0.7, 'hull must have metallic aerospace reflectance');
  } finally {
    rig.dispose();
  }
});

test('SpatialWorldCanvas guards Ctrl+V/Q/E/Space, allows Space/Q choreography interrupt, confirms ability audio, and removes dead gap', () => {
  const canvasPath = path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx');
  const src = fs.readFileSync(canvasPath, 'utf8');

  assert.ok(
    src.includes('isShortcutTargetBlocked(e.target, { allowInEditable: false, allowInDialog: false })') &&
      src.includes('e.metaKey ||') &&
      src.includes('e.altKey ||') &&
      src.includes('e.ctrlKey ||') &&
      src.includes('e.defaultPrevented'),
    'onKeyDown must reject editable/dialog targets and every Ctrl/Alt/Meta browser shortcut',
  );
  assert.ok(
    src.includes('getCharacterAbilityBlockReason({ allowInterruptChoreography: true })'),
    'Space and KeyQ must be able to interrupt active choreography and emit block reasons when unavailable',
  );
  assert.ok(
    src.includes('if (requestedDash && prevDashRemainingSec <= 0 && playerState.dashRemainingSec > 0)'),
    'dash audio cue must trigger only after stepPlayerPhysics accepts the dash',
  );
  assert.ok(
    src.includes('if (requestedJump && wasGroundedBeforeStep && !playerState.grounded && playerState.vy > 0)'),
    'jump audio cue must trigger only after stepPlayerPhysics accepts the jump',
  );
  assert.ok(
    src.includes('const camDistM = isThirdPersonActive ? thirdPersonState.currentDistanceM : rawCamDistM;'),
    'local character visibility must use live third-person camera distance rather than stale previous-frame camera.position',
  );
  assert.ok(
    src.includes('characterMix >= 0.5 &&') &&
      src.includes('hoverVehicle.setVisible(Boolean(worldFormState.transition) || vehicleMix >= 0.5);') &&
      src.includes('hoverVehicle.setFirstPersonMode('),
    'character/vehicle handoff threshold must match at 0.5 with zero dead gap and keep vehicle cockpit visible in first-person',
  );
  assert.ok(
    src.includes('Boolean(worldFormState.transition) ||') &&
      src.includes('!playerState.grounded ||') &&
      src.includes('playerState.dashRemainingSec > 0 ||') &&
      src.includes('playerState.speedMps > 0.05 ||'),
    'activeMotion must keep scheduling frames during transformations, jumps, dashes, and coasting even when idleAnim is disabled',
  );
});

test('active WebGL HUD and touch action overlays avoid backdrop-blur stalls', () => {
  const overlaySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'),
    'utf8',
  );
  const hudSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'),
    'utf8',
  );
  assert.equal(overlaySrc.includes('backdrop-blur'), false, 'SpatialWorldOverlay must not place backdrop-blur over WebGL');
  assert.equal(hudSrc.includes('backdrop-blur'), false, 'UniversalRoomHud must not place backdrop-blur over WebGL');
});
