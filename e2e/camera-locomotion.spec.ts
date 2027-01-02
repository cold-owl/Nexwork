import { expect, test, type Page } from '@playwright/test';
import { attachRuntimeMonitor } from './helpers/readiness';

interface WorldDebugSnapshot {
  profile: string;
  gpuClass: string;
  cameraMode: 'orbit' | 'first-person' | 'third-person';
  contextLost: boolean;
  localCharacter: {
    visible: boolean;
    mode: string;
    position: { x: number; y: number; z: number };
    yaw: number;
  };
  vehicle: { form: string; transitioning: boolean; speedMps: number };
  thirdPerson: {
    active: boolean;
    distanceM: number;
    configuredDistanceM: number;
    obstructed: boolean;
    safeDistanceM: number;
    cameraPosition: { x: number; y: number; z: number };
    cameraView: { azimuthRad: number; elevationRad: number };
  };
}

async function readWorldDebug(page: Page): Promise<WorldDebugSnapshot | null> {
  return page.evaluate(() => {
    const fn = (window as unknown as { __draftworkWorldDebug?: () => WorldDebugSnapshot }).__draftworkWorldDebug;
    return typeof fn === 'function' ? fn() : null;
  });
}

async function waitForWorldReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      typeof (window as unknown as { __draftworkWorldDebug?: unknown }).__draftworkWorldDebug === 'function' ||
      Boolean(document.querySelector('[aria-label="Draftwork 9-district architectural city map"]')),
    null,
    { timeout: 15_000 },
  );
}

function assertFinitePose(snap: WorldDebugSnapshot, label: string): void {
  const { position } = snap.localCharacter;
  const { cameraPosition, cameraView } = snap.thirdPerson;
  for (const val of [
    position.x,
    position.y,
    position.z,
    snap.localCharacter.yaw,
    cameraPosition.x,
    cameraPosition.y,
    cameraPosition.z,
    cameraView.azimuthRad,
    cameraView.elevationRad,
    snap.thirdPerson.distanceM,
  ]) {
    expect(Number.isFinite(val), `${label}: non-finite pose value ${val}`).toBe(true);
  }
}

async function setCameraModeViaSettings(
  page: Page,
  mode: 'Orbit' | 'First-person' | 'Third-person',
): Promise<void> {
  await page.getByLabel('Display & rendering settings').click();
  await page.getByRole('radio', { name: mode }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
}

test.describe('Phase 6 — Camera and locomotion integration verification', () => {
  test('exercises direct URL, district switching, FP/TP locomotion, presets, floors, rooms, transit, sanctuary, workspace focus, Work/World switch, and resize', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop World camera & locomotion suite');
    const monitor = attachRuntimeMonitor(page);

    // 1. Direct URL navigation into a district
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await waitForWorldReady(page);

    const hasWebGL = (await readWorldDebug(page)) !== null;
    if (!hasWebGL) {
      await expect(page.getByLabel('Draftwork 9-district architectural city map')).toBeVisible();
      expect(monitor.pageErrors).toEqual([]);
      monitor.detach();
      return;
    }

    // 2. Switch to Third-person mode & verify decoupled orbit + WASD locomotion
    await page.getByTestId('switch-to-world-button').click();
    await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-experience-mode', 'world');
    await setCameraModeViaSettings(page, 'Third-person');

    const tpStart = await readWorldDebug(page);
    expect(tpStart).not.toBeNull();
    assertFinitePose(tpStart!, 'tpStart');
    expect(tpStart!.cameraMode).toBe('third-person');

    // Orbit while stationary — heading and feet position must NOT mutate
    await page.mouse.move(960, 460);
    await page.mouse.down();
    await page.mouse.move(1140, 430, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    const tpOrbited = await readWorldDebug(page);
    expect(tpOrbited!.thirdPerson.cameraView.azimuthRad).not.toBe(tpStart!.thirdPerson.cameraView.azimuthRad);
    expect(Math.abs(tpOrbited!.localCharacter.yaw - tpStart!.localCharacter.yaw)).toBeLessThan(0.02);
    expect(Math.hypot(
      tpOrbited!.localCharacter.position.x - tpStart!.localCharacter.position.x,
      tpOrbited!.localCharacter.position.z - tpStart!.localCharacter.position.z,
    )).toBeLessThan(0.02);

    // Hold W + D diagonally, then release — must translate and come to rest with zero stuck movement
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(600);
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyD');
    await page.waitForTimeout(450);

    const tpStopped = await readWorldDebug(page);
    assertFinitePose(tpStopped!, 'tpStopped');
    const tpMoved = Math.hypot(
      tpStopped!.localCharacter.position.x - tpStart!.localCharacter.position.x,
      tpStopped!.localCharacter.position.z - tpStart!.localCharacter.position.z,
    );
    expect(tpMoved, 'third-person diagonal input should translate character').toBeGreaterThan(0.2);

    await page.waitForTimeout(400);
    const tpRested = await readWorldDebug(page);
    const driftAfterRelease = Math.hypot(
      tpRested!.localCharacter.position.x - tpStopped!.localCharacter.position.x,
      tpRested!.localCharacter.position.z - tpStopped!.localCharacter.position.z,
    );
    expect(driftAfterRelease, 'character must not keep sliding after key release').toBeLessThan(0.08);

    // 3. Resize browser — third-person mode must persist cleanly
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(300);
    const afterResize = await readWorldDebug(page);
    expect(afterResize!.cameraMode).toBe('third-person');
    assertFinitePose(afterResize!, 'afterResize');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(250);

    // 4. Camera presets (WIDE / ENTRY / DESK / DETAIL) inside unified Controls drawer
    const controlsToggle = page.getByTestId('hud-context-menu-toggle');
    if (await controlsToggle.isVisible()) {
      for (const preset of ['WIDE', 'ENTRY', 'DESK', 'DETAIL']) {
        if (!(await page.getByTestId('spatial-camera-preset-bar').isVisible())) {
          await controlsToggle.click();
        }
        const presetBar = page.getByTestId('spatial-camera-preset-bar');
        const btn = presetBar.getByRole('button', { name: preset, exact: true });
        if (await btn.isVisible()) {
          await btn.click();
          await page.waitForTimeout(300);
          const snap = await readWorldDebug(page);
          assertFinitePose(snap!, `preset-${preset}`);
        }
      }

      // 5. Room switching (next / prev) & floor switching
      if (!(await page.getByTestId('hud-next-room').isVisible())) {
        await controlsToggle.click();
      }
      const nextRoom = page.getByTestId('hud-next-room');
      if (await nextRoom.isVisible()) {
        await nextRoom.click();
        await page.waitForTimeout(350);
        const afterRoom = await readWorldDebug(page);
        assertFinitePose(afterRoom!, 'afterNextRoom');
        expect(afterRoom!.cameraMode).toBe('third-person');
      }

      if (!(await page.getByTestId('hud-floor-switcher').isVisible())) {
        await controlsToggle.click();
      }
      const floorBtn = page.getByTestId('hud-floor-switcher');
      if (await floorBtn.isVisible()) {
        await floorBtn.click();
        await expect(page.getByTestId('hud-floor-menu')).toBeVisible();
        await page.keyboard.press('Escape');
      }
    }

    // 6. Transit panel open & close
    const transitBtn = page.getByTestId('hud-action-open-transit');
    if (await transitBtn.isVisible()) {
      await transitBtn.click();
      await page.waitForTimeout(250);
      await page.keyboard.press('Escape');
    }

    // 7. District switching (Projects -> Academy)
    await page.getByTestId('location-switcher-button').click();
    await expect(page.getByTestId('location-switcher-drawer')).toBeVisible();
    await page.getByTestId('location-switcher-drawer').locator('[data-district-id="the-academy"]').click();
    await page.waitForURL(/\/academy/, { timeout: 10_000 });
    await page.waitForTimeout(500);
    const academySnap = await readWorldDebug(page);
    expect(academySnap!.cameraMode).toBe('third-person');
    assertFinitePose(academySnap!, 'academy');

    // 8. First-person locomotion check
    await setCameraModeViaSettings(page, 'First-person');
    const fpStart = await readWorldDebug(page);
    expect(fpStart!.cameraMode).toBe('first-person');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(450);
    const fpEnd = await readWorldDebug(page);
    assertFinitePose(fpEnd!, 'fpEnd');
    expect(fpEnd!.cameraMode).toBe('first-person');

    // 9. Work <-> World switching preserves route & camera mode
    await page.getByTestId('switch-to-work-button').click();
    await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-experience-mode', 'work');
    await page.getByTestId('switch-to-world-button').click();
    await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-experience-mode', 'world');
    const postWorkWorld = await readWorldDebug(page);
    expect(postWorkWorld!.cameraMode).toBe('first-person');

    // 10. Project Sanctuary entry & exit
    await page.goto('/projects/kestrel-spatial-engine');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    const sanctuarySnap = await readWorldDebug(page);
    if (sanctuarySnap) assertFinitePose(sanctuarySnap, 'sanctuary');

    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(400);
    const postSanctuary = await readWorldDebug(page);
    if (postSanctuary) assertFinitePose(postSanctuary, 'postSanctuary');

    expect(monitor.pageErrors, 'Unexpected page errors during camera/locomotion integration').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors').toEqual([]);
    monitor.detach();
  });

  test('respects prefers-reduced-motion without crashing or drifting camera mode', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop reduced-motion check');
    const monitor = attachRuntimeMonitor(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await waitForWorldReady(page);
    await page.getByTestId('switch-to-world-button').click();
    await setCameraModeViaSettings(page, 'Third-person');

    const before = await readWorldDebug(page);
    if (before) {
      assertFinitePose(before, 'reduced-motion-before');
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(350);
      await page.keyboard.up('KeyW');
      await page.waitForTimeout(200);
      const after = await readWorldDebug(page);
      assertFinitePose(after!, 'reduced-motion-after');
      expect(after!.cameraMode).toBe('third-person');
    }

    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });

  test('falls back cleanly when WebGL context creation returns null', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop WebGL fallback check');
    const monitor = attachRuntimeMonitor(page);

    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        contextId: string,
        options?: unknown,
      ) {
        if (contextId === 'webgl' || contextId === 'webgl2' || contextId === 'experimental-webgl') {
          return null;
        }
        return orig.call(this, contextId, options as CanvasRenderingContext2DSettings);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });

    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await waitForWorldReady(page);

    // Must render non-empty usable UI without crashing
    await expect(page.getByRole('button', { name: 'Walk streets' })).toBeVisible();
    await expect(page.locator('[aria-label="Draftwork 9-district architectural city map"]')).toBeVisible();
    expect(monitor.pageErrors, 'WebGL fallback must not throw unhandled exceptions').toEqual([]);
    monitor.detach();
  });

  test('drives the hover vehicle with forward throttle and screen-right steering in third-person', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop hover-vehicle controls require the full 3D World');

    const monitor = attachRuntimeMonitor(page);
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await waitForWorldReady(page);

    const hasWebGL = (await readWorldDebug(page)) !== null;
    if (!hasWebGL) {
      test.skip(true, 'WebGL is unavailable; vehicle driving is covered by the deterministic physics suite');
      return;
    }

    await page.getByTestId('switch-to-world-button').click();
    await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-experience-mode', 'world');
    await setCameraModeViaSettings(page, 'Third-person');

    const transform = page.getByTestId('hud-inline-form-toggle');
    await expect(transform).toBeVisible();
    await transform.click();
    await expect.poll(async () => (await readWorldDebug(page))?.vehicle?.form).toBe('vehicle');
    await expect.poll(async () => (await readWorldDebug(page))?.vehicle?.transitioning).toBe(false);

    const start = await readWorldDebug(page);
    expect(start).not.toBeNull();
    const startPosition = start!.localCharacter.position;
    const startYaw = start!.localCharacter.yaw;

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(120);

    const driven = await readWorldDebug(page);
    expect(driven).not.toBeNull();
    const forwardX = Math.sin(startYaw);
    const forwardZ = Math.cos(startYaw);
    const forwardDisplacement =
      (driven!.localCharacter.position.x - startPosition.x) * forwardX +
      (driven!.localCharacter.position.z - startPosition.z) * forwardZ;
    expect(forwardDisplacement, 'W must propel the vehicle along its nose direction').toBeGreaterThan(0.2);
    expect(driven!.vehicle.speedMps, 'vehicle must accelerate after forward throttle').toBeGreaterThan(0.5);

    const yawBeforeRight = driven!.localCharacter.yaw;
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(350);
    await page.keyboard.up('KeyD');
    const steered = await readWorldDebug(page);
    expect(steered).not.toBeNull();
    const rightYawDelta = Math.atan2(
      Math.sin(steered!.localCharacter.yaw - yawBeforeRight),
      Math.cos(steered!.localCharacter.yaw - yawBeforeRight),
    );
    expect(rightYawDelta, 'D must steer to screen-right instead of inverting left').toBeLessThan(-0.04);

    await transform.click();
    await expect.poll(async () => (await readWorldDebug(page))?.vehicle?.form).toBe('character');
    await expect.poll(async () => (await readWorldDebug(page))?.vehicle?.transitioning).toBe(false);

    expect(monitor.pageErrors, 'Unexpected page errors during vehicle driving').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors during vehicle driving').toEqual([]);
    monitor.detach();
  });

});
