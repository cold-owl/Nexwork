import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  beginWorldPointer,
  cancelWorldPointer,
  computeVirtualJoystickVector,
  createWorldInputState,
  endWorldPointer,
  getEffectiveMovementVector,
  hasActiveWorldInput,
  invalidateWorldInput,
  isEditableElementTarget,
  pressWorldKey,
  releaseWorldKey,
  setVirtualMoveAxes,
  shouldExitPointerLockForReason,
  type WorldInputInvalidationReason,
} from './worldInputState';

describe('worldInputState', () => {
  it('tracks movement and modifier keys and prevents presses while suspended', () => {
    const state = createWorldInputState();
    assert.equal(pressWorldKey(state, 'KeyW'), true);
    assert.equal(pressWorldKey(state, 'KeyW'), false);
    assert.equal(pressWorldKey(state, 'ShiftLeft'), true);
    assert.equal(pressWorldKey(state, 'KeyX'), false);

    assert.deepEqual(getEffectiveMovementVector(state), {
      moveX: 0,
      moveZ: 1,
      holdingRun: true,
      holdingSprint: true,
      active: true,
    });
    assert.equal(pressWorldKey(state, 'ControlLeft'), false);
    assert.equal(pressWorldKey(state, 'ControlRight'), false);

    assert.equal(pressWorldKey(state, 'KeyA', { suspended: true }), false);
    assert.equal(state.keys.has('KeyA'), false);

    assert.deepEqual(getEffectiveMovementVector(state, { suspended: true }), {
      moveX: 0,
      moveZ: 0,
      holdingRun: false,
      holdingSprint: false,
      active: false,
    });

    assert.equal(releaseWorldKey(state, 'KeyW'), true);
    assert.equal(releaseWorldKey(state, 'KeyW'), false);
    assert.equal(getEffectiveMovementVector(state).moveZ, 0);

    // Arrow keys mirror WASD and overlapping keys clamp per-axis to [-1, 1]
    assert.equal(pressWorldKey(state, 'ArrowUp'), true);
    assert.equal(pressWorldKey(state, 'KeyW'), true);
    assert.equal(pressWorldKey(state, 'ArrowRight'), true);
    const arrowVec = getEffectiveMovementVector(state);
    assert.equal(arrowVec.moveZ, 1);
    assert.equal(arrowVec.moveX, 1);
    assert.equal(arrowVec.active, true);
    assert.equal(releaseWorldKey(state, 'ArrowUp'), true);
    assert.equal(releaseWorldKey(state, 'KeyW'), true);
    assert.equal(releaseWorldKey(state, 'ArrowRight'), true);
    assert.equal(getEffectiveMovementVector(state).active, false);
  });

  it('sanitizes virtual joystick axes and zeroes them when suspended', () => {
    const state = createWorldInputState();
    assert.equal(setVirtualMoveAxes(state, 2.5, -1.5), true);
    assert.equal(state.virtualMoveX, 1);
    assert.equal(state.virtualMoveZ, -1);

    assert.equal(setVirtualMoveAxes(state, Number.NaN, Number.POSITIVE_INFINITY), true);
    assert.equal(state.virtualMoveX, 0);
    assert.equal(state.virtualMoveZ, 0);

    setVirtualMoveAxes(state, 0.7, 0.4);
    assert.equal(setVirtualMoveAxes(state, 0.8, 0.9, { suspended: true }), true);
    assert.equal(state.virtualMoveX, 0);
    assert.equal(state.virtualMoveZ, 0);

    const up = computeVirtualJoystickVector(100, 50, 100, 100, 34);
    assert.equal(up.x, 0);
    assert.equal(up.z, 1);
    assert.equal(Math.round(up.py), -34);

    const right = computeVirtualJoystickVector(117, 100, 100, 100, 34);
    assert.ok(Math.abs(right.x - 0.5) < 0.001);
    assert.equal(right.z, 0);
  });

  it('manages primary pointer ownership, multi-touch cancellation, and stale pinch cleanup', () => {
    const state = createWorldInputState();
    assert.deepEqual(beginWorldPointer(state, 1, { suspended: true }), {
      accepted: false,
      isPrimary: false,
      cancelledPrimary: false,
    });

    assert.deepEqual(beginWorldPointer(state, 1), {
      accepted: true,
      isPrimary: true,
      cancelledPrimary: false,
    });
    state.pointerMoved = 2;

    // Second pointer cancels primary drag ownership cleanly
    assert.deepEqual(beginWorldPointer(state, 2), {
      accepted: true,
      isPrimary: false,
      cancelledPrimary: true,
    });
    state.pinchDist = 120;

    assert.deepEqual(endWorldPointer(state, 2), {
      wasSingleClick: false,
      remainingPointers: 1,
    });
    assert.equal(state.pinchDist, 0);

    // Re-ending pointer 1 after multi-touch must not emit a bogus single-click
    assert.deepEqual(endWorldPointer(state, 1), {
      wasSingleClick: false,
      remainingPointers: 0,
    });
    assert.equal(state.pointerDown, false);
    assert.equal(state.primaryPointerId, null);

    // Clean single tap registers properly
    beginWorldPointer(state, 7);
    state.pointerMoved = 3;
    assert.deepEqual(endWorldPointer(state, 7, 6), {
      wasSingleClick: true,
      remainingPointers: 0,
    });

    // Pointer cancel clears drag, pinch, and cursor strength
    beginWorldPointer(state, 9);
    state.pinchDist = 80;
    state.cursorTargetStrength = 1;
    assert.deepEqual(cancelWorldPointer(state, 9), {
      clearedAll: true,
      remainingPointers: 0,
    });
    assert.equal(hasActiveWorldInput(state), false);
  });

  it('clears every form of held/synthetic input deterministically for every invalidation reason', () => {
    const reasons: WorldInputInvalidationReason[] = [
      'window-blur',
      'visibility-hidden',
      'pointer-cancel',
      'pointer-lock-exit',
      'pointer-lock-error',
      'world-suspended',
      'workspace-focus',
      'route-change',
      'camera-mode-change',
      'editable-focus',
      'context-lost',
      'portal-open',
      'portal-cancel',
      'unmount',
      'manual-reset',
    ];

    for (const reason of reasons) {
      const state = createWorldInputState();
      pressWorldKey(state, 'KeyW');
      pressWorldKey(state, 'ArrowUp');
      pressWorldKey(state, 'ShiftLeft');
      setVirtualMoveAxes(state, 0.5, 0.8);
      beginWorldPointer(state, 4);
      state.pointerMoved = 14;
      state.pinchDist = 92;
      state.cursorTargetStrength = 1;
      state.pointerLocked = true;
      state.jumpPressed = true;
      state.dashPressed = true;
      state.vehicleBoostActive = true;

      const res = invalidateWorldInput(state, reason);
      assert.equal(res.hadActiveInput, true, `reason=${reason} should report active input`);
      assert.deepEqual(res.releasedPointerIds, [4]);
      assert.equal(res.shouldExitPointerLock, shouldExitPointerLockForReason(reason));
      assert.equal(state.keys.size, 0, `reason=${reason} must clear keys`);
      assert.equal(state.virtualMoveX, 0, `reason=${reason} must clear virtualMoveX`);
      assert.equal(state.virtualMoveZ, 0, `reason=${reason} must clear virtualMoveZ`);
      assert.equal(state.activePointers.size, 0, `reason=${reason} must clear activePointers`);
      assert.equal(state.primaryPointerId, null);
      assert.equal(state.pointerDown, false);
      assert.equal(state.pointerMoved, 0);
      assert.equal(state.pinchDist, 0);
      assert.equal(state.cursorTargetStrength, 0);
      const expectedLocked = reason === 'pointer-cancel';
      assert.equal(
        state.pointerLocked,
        expectedLocked,
        `reason=${reason} pointerLocked expectation mismatch`,
      );
      assert.equal(state.jumpPressed, false, `reason=${reason} must clear jumpPressed`);
      assert.equal(state.dashPressed, false, `reason=${reason} must clear dashPressed`);
      assert.equal(state.vehicleBoostActive, false, `reason=${reason} must clear vehicleBoostActive`);
      assert.equal(state.lastInvalidationReason, reason);
      assert.equal(state.invalidationCount, 1);
      assert.equal(getEffectiveMovementVector(state).active, false);
    }
  });

  it('detects editable element focus targets', () => {
    assert.equal(isEditableElementTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableElementTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableElementTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableElementTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditableElementTarget({ tagName: 'BUTTON' }), false);
    assert.equal(isEditableElementTarget(null), false);
  });

  it('keeps SpatialWorldCanvas event listener registration and disposal strictly symmetrical', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx');
    const src = fs.readFileSync(filePath, 'utf8');

    const extractCalls = (method: 'addEventListener' | 'removeEventListener') => {
      const re = new RegExp(`(\\w+)\\.${method}\\(([^,]+),\\s*([^,)]+)`, 'g');
      const entries: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(src)) !== null) {
        entries.push(`${m[1]}|${m[2].trim()}|${m[3].trim()}`);
      }
      return entries.sort();
    };

    const added = extractCalls('addEventListener');
    const removed = extractCalls('removeEventListener');
    assert.deepEqual(added, removed);

    for (const required of [
      "window|'blur'|onWindowBlur",
      "document|'visibilitychange'|onVisibilityChange",
      "document|'pointerlockchange'|onPointerLockChange",
      "document|'pointerlockerror'|onPointerLockError",
      "document|'focusin'|onFocusIn",
      "canvas|'lostpointercapture'|onLostPointerCapture",
      "canvas|'touchend'|onTouchEndOrCancel",
      "canvas|'touchcancel'|onTouchEndOrCancel",
    ]) {
      assert.ok(added.includes(required), `Missing symmetrical listener: ${required}`);
    }

    for (const reason of [
      "'window-blur'",
      "'visibility-hidden'",
      "'camera-mode-change'",
      "'world-suspended'",
      "'workspace-focus'",
      "'route-change'",
      "'editable-focus'",
      "'context-lost'",
      "'portal-open'",
      "'portal-cancel'",
      "'pointer-lock-exit'",
      "'pointer-lock-error'",
      "'unmount'",
    ]) {
      assert.ok(src.includes(`invalidateInput(${reason}`) || src.includes(`invalidateInputRef.current(${reason}`), `Missing invalidation call for ${reason}`);
    }
    assert.ok(src.includes('e.targetTouches'), 'canvas touch pinch must track targetTouches so joystick thumb never cancels look');
    assert.ok(src.includes("e.type === 'touchcancel'"), 'canvas touchcancel must invalidate input');
  });

  it('keeps SpatialWorldOverlay virtual joystick capture, blur, visibility, camera-mode, and unmount teardown symmetrical', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx');
    const src = fs.readFileSync(filePath, 'utf8');

    assert.ok(src.includes('stickPointerIdRef'), 'joystick must track owning pointerId');
    assert.ok(src.includes('onLostPointerCapture={handleStickEnd}'), 'joystick must reset on lost pointer capture');
    assert.ok(src.includes('boostPointerIdRef'), 'boost button must track owning pointerId');
    assert.ok(src.includes('resetBoost(false);'), 'overlay must reset boost on invalidation and unmount');
    const hudSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'), 'utf8');
    assert.ok(hudSrc.includes('data-testid="hud-camera-mode-toggle"'), 'HUD Controls menu must include contextual camera toggle');
    assert.ok(src.includes("window.addEventListener('blur', onBlur)"), 'overlay must reset stick on blur');
    assert.ok(src.includes("window.removeEventListener('blur', onBlur)"), 'overlay must remove blur listener on unmount');
    assert.ok(src.includes("document.addEventListener('visibilitychange', onVisibilityChange)"), 'overlay must reset stick on visibilitychange');
    assert.ok(src.includes("document.removeEventListener('visibilitychange', onVisibilityChange)"), 'overlay must remove visibilitychange listener on unmount');
    assert.ok(src.includes('resetStick(false);'), 'overlay must reset stick when hidden/inactive/unmounted');
    assert.ok(src.includes('[renderSettings.cameraMode]'), 'overlay must reset stick on camera-mode changes');
    assert.ok(src.includes('[pathname, playerForm, playerTransforming]'), 'overlay must reset stick/boost on route or form changes');
  });
});
