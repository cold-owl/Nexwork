import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ESCAPE_PRIORITY_ORDER,
  canTriggerWorldClick,
  classifyWorldPointerDown,
  createEscapeArbiter,
  isEditableEscapeTarget,
  isExpandedAriaControlTarget,
  isPrimaryMouseButton,
  resolveWorldPointerGestureMode,
  resolveEscapeDispatch,
} from './inputArbitration';
import {
  beginWorldPointer,
  createWorldInputState,
  endWorldPointer,
  invalidateWorldInput,
} from './worldInputState';

describe('inputArbitration — Escape priority & single-action guarantee', () => {
  it('orders Escape tiers strictly from modal-dialog down to world-exit', () => {
    assert.deepEqual(ESCAPE_PRIORITY_ORDER, [
      'modal-dialog',
      'command-palette',
      'hud-control',
      'portal-transition',
      'camera-transition',
      'workspace-panel',
      'interior-navigation',
      'building-navigation',
      'world-exit',
    ]);
  });

  it('executes strictly one winning handler per Escape press even when every tier is active', () => {
    const calls: string[] = [];
    const entries = [...ESCAPE_PRIORITY_ORDER].reverse().map((priority, i) => ({
      id: `tier-${priority}`,
      priority,
      seq: i + 1,
      handle: () => {
        calls.push(priority);
        return true;
      },
    }));

    const result = resolveEscapeDispatch(entries, { key: 'Escape', code: 'Escape' });
    assert.equal(result.claimed, true);
    assert.equal(result.priority, 'modal-dialog');
    assert.equal(result.handlerId, 'tier-modal-dialog');
    assert.equal(result.shouldPreventDefault, true);
    assert.equal(result.shouldStopPropagation, true);
    assert.deepEqual(calls, ['modal-dialog']);
  });

  it('cascades sequentially across separate key presses as higher tiers unregister', () => {
    const arbiter = createEscapeArbiter();
    const log: string[] = [];
    const removeFns: Record<string, () => void> = {};

    for (const priority of ESCAPE_PRIORITY_ORDER) {
      removeFns[priority] = arbiter.register({
        id: priority,
        priority,
        handle: () => {
          log.push(priority);
          removeFns[priority]();
          return true;
        },
      });
    }

    for (let i = 0; i < ESCAPE_PRIORITY_ORDER.length; i += 1) {
      const res = arbiter.dispatch({ key: 'Escape', code: 'Escape' });
      assert.equal(res.claimed, true);
      assert.equal(res.priority, ESCAPE_PRIORITY_ORDER[i]);
    }
    assert.deepEqual(log, [...ESCAPE_PRIORITY_ORDER]);

    const finalRes = arbiter.dispatch({ key: 'Escape', code: 'Escape' });
    assert.equal(finalRes.claimed, false);
    assert.equal(finalRes.shouldPreventDefault, false);
    assert.equal(finalRes.shouldStopPropagation, false);
  });

  it('uses LIFO ordering for nested handlers of equal priority', () => {
    const arbiter = createEscapeArbiter();
    const log: string[] = [];
    arbiter.register({
      id: 'outer-dialog',
      priority: 'modal-dialog',
      isModalDialog: true,
      handle: () => {
        log.push('outer');
        return true;
      },
    });
    const unregInner = arbiter.register({
      id: 'inner-dialog',
      priority: 'modal-dialog',
      isModalDialog: true,
      handle: () => {
        log.push('inner');
        return true;
      },
    });

    arbiter.dispatch({ key: 'Escape' });
    assert.deepEqual(log, ['inner']);
    unregInner();
    arbiter.dispatch({ key: 'Escape' });
    assert.deepEqual(log, ['inner', 'outer']);
  });

  it('yields cleanly when a higher-priority handler declines (returns false) and does not consume when all decline', () => {
    const arbiter = createEscapeArbiter();
    const called: string[] = [];

    arbiter.register({
      id: 'declining-portal',
      priority: 'portal-transition',
      handle: () => {
        called.push('portal');
        return false;
      },
    });
    arbiter.register({
      id: 'claiming-camera',
      priority: 'camera-transition',
      handle: () => {
        called.push('camera');
        return true;
      },
    });

    const claimedRes = arbiter.dispatch({ key: 'Escape' });
    assert.deepEqual(called, ['portal', 'camera']);
    assert.equal(claimedRes.handlerId, 'claiming-camera');
    assert.equal(claimedRes.shouldPreventDefault, true);

    arbiter.clear();
    arbiter.register({
      id: 'declining-only',
      priority: 'world-exit',
      handle: () => false,
    });
    const unclaimedRes = arbiter.dispatch({ key: 'Escape' });
    assert.equal(unclaimedRes.claimed, false);
    assert.equal(unclaimedRes.shouldPreventDefault, false);
    assert.equal(unclaimedRes.shouldStopPropagation, false);
  });

  it('ignores non-Escape keys, defaultPrevented events, and key-repeat events', () => {
    const arbiter = createEscapeArbiter();
    let count = 0;
    arbiter.register({
      id: 'world-exit',
      priority: 'world-exit',
      handle: () => {
        count += 1;
        return true;
      },
    });

    assert.equal(arbiter.dispatch({ key: 'Enter' }).ignoredReason, 'not-escape');
    assert.equal(arbiter.dispatch({ key: 'Escape', defaultPrevented: true }).ignoredReason, 'default-prevented');
    assert.equal(arbiter.dispatch({ key: 'Escape', repeat: true }).ignoredReason, 'repeat');
    assert.equal(count, 0);
  });

  it('preserves native Escape behavior in editable fields and expanded ARIA controls', () => {
    assert.equal(isEditableEscapeTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableEscapeTarget({ tagName: 'TEXTAREA' }), true);
    assert.equal(isEditableEscapeTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableEscapeTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditableEscapeTarget({ tagName: 'BUTTON' }), false);

    assert.equal(
      isExpandedAriaControlTarget({
        getAttribute: (name) => (name === 'role' ? 'combobox' : name === 'aria-expanded' ? 'true' : null),
      }),
      true,
    );
    assert.equal(
      isExpandedAriaControlTarget({
        getAttribute: () => null,
        closest: (selector) => (selector.includes('listbox') ? {} : null),
      }),
      true,
    );

    const arbiter = createEscapeArbiter();
    let navCalled = false;
    let paletteCalled = false;
    arbiter.register({
      id: 'spatial-nav',
      priority: 'interior-navigation',
      handle: () => {
        navCalled = true;
        return true;
      },
    });
    const unregPalette = arbiter.register({
      id: 'palette',
      priority: 'command-palette',
      allowInEditable: true,
      handle: () => {
        paletteCalled = true;
        return true;
      },
    });

    // When palette is open, Escape inside its own search input closes the palette (not nav)
    const paletteRes = arbiter.dispatch({ key: 'Escape', isEditable: true });
    assert.equal(paletteRes.handlerId, 'palette');
    assert.equal(paletteCalled, true);
    assert.equal(navCalled, false);

    // When palette is closed, Escape inside a normal input stays completely unclaimed
    unregPalette();
    const inputRes = arbiter.dispatch({ key: 'Escape', isEditable: true });
    assert.equal(inputRes.claimed, false);
    assert.equal(inputRes.shouldPreventDefault, false);
    assert.equal(navCalled, false);

    // Expanded combobox blocks lower-priority spatial navigation
    const ariaRes = arbiter.dispatch({ key: 'Escape', hasExpandedControl: true });
    assert.equal(ariaRes.claimed, false);
    assert.equal(navCalled, false);

    // Self-owning command-palette / search combobox closes cleanly even when aria-expanded="true"
    let searchClosed = false;
    arbiter.register({
      id: 'topbar-search-combobox',
      priority: 'command-palette',
      allowInEditable: true,
      handle: () => {
        searchClosed = true;
        return true;
      },
    });
    const searchRes = arbiter.dispatch({ key: 'Escape', isEditable: true, hasExpandedControl: true });
    assert.equal(searchRes.claimed, true);
    assert.equal(searchRes.handlerId, 'topbar-search-combobox');
    assert.equal(searchClosed, true);
    assert.equal(navCalled, false);
  });

  it('prevents lower-priority handlers from firing when an external dialog is open', () => {
    const arbiter = createEscapeArbiter();
    let navCalled = false;
    arbiter.register({
      id: 'interior-nav',
      priority: 'interior-navigation',
      handle: () => {
        navCalled = true;
        return true;
      },
    });

    const res = arbiter.dispatch({ key: 'Escape', hasExternalDialog: true });
    assert.equal(res.claimed, false);
    assert.equal(navCalled, false);
  });
});

describe('inputArbitration — Pointer button, drag, pointer-lock & multitouch separation', () => {
  it('keeps camera mode stable for the active pointer gesture', () => {
    const thirdPersonGesture = {
      pointerDown: true,
      pointerId: 7,
      primaryPointerId: 7,
      gestureMode: 'third-person' as const,
      currentMode: 'first-person' as const,
    };
    assert.equal(resolveWorldPointerGestureMode(thirdPersonGesture), 'third-person');

    // A non-owning pointer must not inherit the primary pointer's camera mode.
    assert.equal(
      resolveWorldPointerGestureMode({ ...thirdPersonGesture, pointerId: 8 }),
      'first-person',
    );

    // Once the gesture ends or input is invalidated, use the live camera mode again.
    assert.equal(
      resolveWorldPointerGestureMode({ ...thirdPersonGesture, pointerDown: false }),
      'first-person',
    );
    assert.equal(
      resolveWorldPointerGestureMode({ ...thirdPersonGesture, gestureMode: null }),
      'first-person',
    );
  });

  it('restricts mouse down and click activation strictly to the primary pointer button (button === 0)', () => {
    assert.equal(isPrimaryMouseButton('mouse', 0), true);
    assert.equal(isPrimaryMouseButton('mouse', 1), false);
    assert.equal(isPrimaryMouseButton('mouse', 2), false);
    assert.equal(isPrimaryMouseButton('mouse', 3), false);
    assert.equal(isPrimaryMouseButton('touch', 0), true);

    assert.equal(
      classifyWorldPointerDown({
        pointerType: 'mouse',
        button: 0,
        pointerLocked: false,
        activePointerCount: 0,
        suspended: false,
      }),
      'primary-interaction',
    );
    assert.equal(
      classifyWorldPointerDown({
        pointerType: 'mouse',
        button: 2,
        pointerLocked: false,
        activePointerCount: 0,
        suspended: false,
      }),
      'ignore',
    );
    assert.equal(
      classifyWorldPointerDown({
        pointerType: 'mouse',
        button: 1,
        pointerLocked: false,
        activePointerCount: 0,
        suspended: false,
      }),
      'ignore',
    );
    assert.equal(
      classifyWorldPointerDown({
        pointerType: 'mouse',
        button: 0,
        pointerLocked: true,
        activePointerCount: 0,
        suspended: false,
      }),
      'pointer-lock-look',
    );
    assert.equal(
      classifyWorldPointerDown({
        pointerType: 'touch',
        button: 0,
        pointerLocked: false,
        activePointerCount: 1,
        suspended: false,
      }),
      'multitouch-gesture',
    );
  });

  it('never fires world clicks after secondary buttons, pointer-lock look, drag moves, or multitouch pinches', () => {
    assert.equal(
      canTriggerWorldClick({
        wasSingleClick: true,
        pointerType: 'mouse',
        button: 0,
        pointerLocked: false,
        multitouchOccurred: false,
      }),
      true,
    );
    assert.equal(
      canTriggerWorldClick({
        wasSingleClick: true,
        pointerType: 'mouse',
        button: 2,
        pointerLocked: false,
        multitouchOccurred: false,
      }),
      false,
    );
    assert.equal(
      canTriggerWorldClick({
        wasSingleClick: true,
        pointerType: 'mouse',
        button: 0,
        pointerLocked: true,
        multitouchOccurred: false,
      }),
      false,
    );
    assert.equal(
      canTriggerWorldClick({
        wasSingleClick: true,
        pointerType: 'touch',
        button: 0,
        pointerLocked: false,
        multitouchOccurred: true,
      }),
      false,
    );
    assert.equal(
      canTriggerWorldClick({
        wasSingleClick: false,
        pointerType: 'mouse',
        button: 0,
        pointerLocked: false,
        multitouchOccurred: false,
      }),
      false,
    );
  });

  it('keeps multitouchActive latched in WorldInputState until all fingers lift', () => {
    const state = createWorldInputState();
    assert.equal(beginWorldPointer(state, 1).isPrimary, true);
    assert.equal(beginWorldPointer(state, 2).cancelledPrimary, true);
    assert.equal(state.multitouchActive, true);

    const firstLift = endWorldPointer(state, 1);
    assert.equal(firstLift.wasSingleClick, false);
    assert.equal(state.multitouchActive, true);

    const secondLift = endWorldPointer(state, 2);
    assert.equal(secondLift.wasSingleClick, false);
    assert.equal(state.multitouchActive, false);

    // Subsequent single tap works normally
    beginWorldPointer(state, 3);
    assert.equal(endWorldPointer(state, 3).wasSingleClick, true);

    // Invalidation resets multitouchActive cleanly
    beginWorldPointer(state, 4);
    beginWorldPointer(state, 5);
    assert.equal(state.multitouchActive, true);
    invalidateWorldInput(state, 'window-blur');
    assert.equal(state.multitouchActive, false);
  });

  it('verifies world overlays and panels delegate Escape through escapeArbiter instead of duplicate raw listeners', () => {
    const files = [
      'src/components/world/SpatialWorldCanvas.tsx',
      'src/components/world/IllustratedSpatialHud.tsx',
      'src/components/world/CommunityTheatrePanel.tsx',
      'src/components/world/HiringHallPanel.tsx',
      'src/components/world/NocturneCollaborationPanel.tsx',
      'src/components/world/NocturneTransitTerminal.tsx',
      'src/components/world/UniversalRoomHud.tsx',
      'src/components/world/AdaptiveWorkspaceHost.tsx',
      'src/components/world/UnifiedTopBar.tsx',
      'src/components/ui/CommandPalette.tsx',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      assert.ok(src.includes('escapeArbiter.register'), `${rel} must register with escapeArbiter`);
    }
    const overlaySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'),
      'utf8',
    );
    assert.ok(overlaySrc.includes('escapeArbiter.register'));
    assert.ok(overlaySrc.includes('escapeArbiter.dispatchKeyboardEvent'));
  });
});
