import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  resolveLocalPlayerPresentation,
  sanitizePlayerSpawnPose,
  validatePlayerPosition,
} from './localPlayerCharacter.ts';
import { createInitialPlayerState } from './nocturnePhysics.ts';
import {
  createFallbackPlayerCharacter,
  createLocalPlayerCharacter,
  dedupeLocalPlayerMeshes,
} from '../components/world/localPlayerCharacterMesh.ts';

describe('Phase 1 — Guaranteed local player spawning and visibility', () => {
  it('validates coordinates and sanitizes NaN, Infinity, and out-of-bounds spawn poses', () => {
    assert.deepEqual(validatePlayerPosition({ x: 0, y: 0, z: -64, yaw: 0 }), { valid: true, reason: null });
    assert.equal(validatePlayerPosition({ x: Number.NaN, y: 0, z: 0, yaw: 0 }).valid, false);
    assert.equal(validatePlayerPosition({ x: 0, y: Number.POSITIVE_INFINITY, z: 0, yaw: 0 }).valid, false);
    assert.equal(validatePlayerPosition({ x: 0, y: 0, z: 0, yaw: Number.NaN }).valid, false);
    assert.equal(validatePlayerPosition({ x: 50_000, y: 0, z: 0, yaw: 0 }).valid, false);

    const sanitized = sanitizePlayerSpawnPose(
      { x: Number.NaN, y: -999, z: Number.POSITIVE_INFINITY, yaw: Number.NaN },
      { x: 12, y: 1.5, z: -34, yaw: 0.7 },
    );
    assert.deepEqual(sanitized, { x: 12, y: 1.5, z: -34, yaw: 0.7 });

    const created = createInitialPlayerState(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, Number.NaN);
    assert.equal(Number.isFinite(created.x), true);
    assert.equal(Number.isFinite(created.y), true);
    assert.equal(Number.isFinite(created.z), true);
    assert.equal(Number.isFinite(created.yaw), true);
    assert.equal(validatePlayerPosition(created).valid, true);
  });

  it('always keeps third-person player visible despite stale, NaN, or tight camera distances', () => {
    const base = {
      cameraMode: 'third-person' as const,
      initialized: true,
      visualAttached: true,
      visualFailed: false,
      recovering: false,
      positionValid: true,
      isFirstPersonEyeCamera: false,
      cameraDistanceM: 4.5,
      activeTransitJourney: false,
      inSanctuaryOverview: false,
    };

    // Normal third-person -> ready & visible
    assert.deepEqual(resolveLocalPlayerPresentation(base), {
      visible: true,
      presentationState: 'ready',
      reason: 'visible',
    });

    // Stale/NaN/tiny distance MUST NOT hide a third-person player
    for (const distance of [Number.NaN, Number.POSITIVE_INFINITY, 0, 0.2, 0.89]) {
      const res = resolveLocalPlayerPresentation({ ...base, cameraDistanceM: distance });
      assert.equal(res.visible, true, `third-person must stay visible for cameraDistanceM=${distance}`);
      assert.equal(res.presentationState, 'ready');
    }

    // Even if isFirstPersonEyeCamera lags true during a mode switch, third-person wins immediately
    const race = resolveLocalPlayerPresentation({ ...base, isFirstPersonEyeCamera: true });
    assert.equal(race.visible, true);
    assert.equal(race.presentationState, 'ready');

    // Intentional camera modes hide with explicit presentation state
    assert.deepEqual(
      resolveLocalPlayerPresentation({ ...base, cameraMode: 'first-person', isFirstPersonEyeCamera: true }),
      { visible: false, presentationState: 'hidden-by-camera', reason: 'first-person-eye' },
    );
    assert.deepEqual(
      resolveLocalPlayerPresentation({ ...base, activeTransitJourney: true }),
      { visible: false, presentationState: 'hidden-by-camera', reason: 'transit-journey' },
    );
    assert.deepEqual(
      resolveLocalPlayerPresentation({ ...base, inSanctuaryOverview: true }),
      { visible: false, presentationState: 'hidden-by-camera', reason: 'sanctuary-overview' },
    );

    // Explicit initializing, recovering, and fallback states
    assert.equal(
      resolveLocalPlayerPresentation({ ...base, initialized: false }).presentationState,
      'initializing',
    );
    assert.equal(
      resolveLocalPlayerPresentation({ ...base, recovering: true }).presentationState,
      'recovering',
    );
    assert.equal(
      resolveLocalPlayerPresentation({ ...base, positionValid: false }).presentationState,
      'recovering',
    );
    assert.deepEqual(
      resolveLocalPlayerPresentation({ ...base, visualFailed: true }),
      { visible: true, presentationState: 'fallback', reason: 'fallback-silhouette' },
    );
  });

  it('builds a visible fallback silhouette and deduplicates stale player meshes cleanly', () => {
    const scene = new THREE.Scene();
    const stale1 = createFallbackPlayerCharacter();
    const stale2 = createLocalPlayerCharacter();
    scene.add(stale1.root);
    scene.add(stale2.root);

    const active = createFallbackPlayerCharacter({ coatColorHex: 0x3b82f6 });
    assert.equal(active.isFallback, true);
    assert.equal(active.partCount, 2);
    const removed = dedupeLocalPlayerMeshes(scene, active.root);
    assert.equal(removed, 2, 'dedupeLocalPlayerMeshes must remove stale duplicate roots');
    assert.equal(
      scene.children.filter((c) => c.name === 'local-player-character').length,
      1,
      'exactly one authoritative local player root may exist in the scene',
    );

    // Dispose and reconstruct cleanly without leaving stale meshes
    active.dispose();
    stale1.dispose();
    stale2.dispose();
    const reconstructed = createLocalPlayerCharacter();
    dedupeLocalPlayerMeshes(scene, reconstructed.root);
    assert.equal(scene.children.filter((c) => c.name === 'local-player-character').length, 1);
    reconstructed.dispose();
    assert.equal(scene.children.filter((c) => c.name === 'local-player-character').length, 0);
  });

  it('defaults exploration to third-person, preserves camera mode across transit, and exposes browser diagnostics', () => {
    const spatialCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/app/SpatialContext.tsx'), 'utf8');
    const transitTermSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/NocturneTransitTerminal.tsx'),
      'utf8',
    );
    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );

    assert.ok(
      spatialCtxSrc.includes("cameraMode: 'third-person',"),
      'DEFAULT_RENDER_SETTINGS.cameraMode must default to third-person',
    );
    assert.equal(
      transitTermSrc.includes("updateRenderSettings({ cameraMode: 'first-person' })"),
      false,
      'NocturneTransitTerminal must not permanently force cameraMode to first-person',
    );
    assert.ok(
      canvasSrc.includes('transitReturnCameraMode') &&
        canvasSrc.includes('createFallbackPlayerCharacter(') &&
        canvasSrc.includes('dedupeLocalPlayerMeshes(scene, localCharacter.root)') &&
        canvasSrc.includes('resolveLocalPlayerPresentation({'),
      'SpatialWorldCanvas must preserve cameraMode across transit, support fallback silhouette, dedupe player meshes, and use resolveLocalPlayerPresentation',
    );
    for (const attr of [
      'data-player-initialized',
      'data-player-visual-attached',
      'data-player-visual-visible',
      'data-player-position-valid',
      'data-player-camera-mode',
      'data-player-form',
      'data-player-presentation-state',
    ]) {
      assert.ok(canvasSrc.includes(`'${attr}'`), `SpatialWorldCanvas must expose diagnostic attribute ${attr}`);
    }
  });
});
