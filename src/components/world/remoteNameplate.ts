/**
 * NOCTURNE — Persistent Floating Player Display-Name Sprite.
 *
 * Renders camera-facing nameplates above remote players (never self, never NPCs).
 * Features:
 * - Uses displayName with @username fallback (never raw userId).
 * - Cached offscreen canvas texture — redrawn ONLY when text or availability
 *   status changes (zero per-frame canvas work or React rerenders).
 * - Smoothly fades out with distance and sits at head height (walking) or
 *   above the roof (driving vehicle).
 * - Disposes GPU textures and materials cleanly when a player leaves.
 */

import * as THREE from 'three';
import type { PresenceAvailability } from '../../lib/nocturnePersonalization';
import type { PlayerMovementForm } from '../../lib/nocturneRealtime';

export const NAMEPLATE_WALK_HEIGHT_M = 2.08;
export const NAMEPLATE_VEHICLE_HEIGHT_M = 1.92;
export const NAMEPLATE_FADE_START_M = 24;
export const NAMEPLATE_HIDE_DISTANCE_M = 58;

const AVAILABILITY_DOT_COLOR: Record<PresenceAvailability, string> = {
  available: '#34d399',
  busy: '#fb7185',
  focusing: '#a78bfa',
  away: '#fbbf24',
};

export interface RemoteNameplateHandle {
  readonly sprite: THREE.Sprite;
  updateLabel(displayName: string, username: string, availability: PresenceAvailability): void;
  updateTransform(x: number, y: number, z: number, form: PlayerMovementForm, distanceToCameraM: number): void;
  setVisible(visible: boolean): void;
  getLabelText(): string;
  dispose(): void;
}

export function resolveRemoteDisplayLabel(displayName: string, username: string): string {
  const cleanDisplay = typeof displayName === 'string' ? displayName.trim().slice(0, 28) : '';
  if (cleanDisplay.length > 0) return cleanDisplay;
  const cleanUser = typeof username === 'string' ? username.trim().replace(/^@+/, '').slice(0, 24) : '';
  if (cleanUser.length > 0) return `@${cleanUser}`;
  return 'Explorer';
}

function drawNameplateCanvas(
  canvas: HTMLCanvasElement,
  label: string,
  availability: PresenceAvailability,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.font = '600 28px "Inter", system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(label);
  const dotPad = 30;
  const padX = 22;
  const pillW = Math.min(w - 12, Math.max(120, Math.ceil(metrics.width) + dotPad + padX * 2));
  const pillH = 52;
  const px = (w - pillW) * 0.5;
  const py = (h - pillH) * 0.5;
  const r = 14;

  // Translucent dark obsidian plate matching Nocturne glass language.
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, r);
  ctx.fillStyle = 'rgba(12, 18, 30, 0.80)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.34)';
  ctx.stroke();

  // Status dot.
  ctx.beginPath();
  ctx.arc(px + 22, h * 0.5, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = AVAILABILITY_DOT_COLOR[availability] ?? AVAILABILITY_DOT_COLOR.available;
  ctx.fill();

  // Crisp readable text with subtle legibility shadow.
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(241, 247, 255, 0.96)';
  ctx.fillText(label, px + 38, h * 0.5 + 1, pillW - 56);
}

export function createRemoteNameplate(
  userId: string,
  displayName: string,
  username: string,
  availability: PresenceAvailability,
): RemoteNameplateHandle {
  const hasDom = typeof document !== 'undefined';
  const canvas = hasDom ? document.createElement('canvas') : null;
  if (canvas) {
    canvas.width = 384;
    canvas.height = 80;
  }

  let currentLabel = resolveRemoteDisplayLabel(displayName, username);
  let lastKey = '';

  const texture: THREE.Texture = canvas
    ? new THREE.CanvasTexture(canvas)
    : new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    opacity: 0.96,
  });

  const sprite = new THREE.Sprite(material);
  sprite.name = `remote-nameplate:${userId}`;
  sprite.userData.remoteUserId = userId;
  sprite.renderOrder = 10;
  sprite.center.set(0.5, 0.5);
  sprite.scale.set(2.4, 0.5, 1);

  const redraw = (nextDisplay: string, nextUser: string, nextAvail: PresenceAvailability) => {
    const label = resolveRemoteDisplayLabel(nextDisplay, nextUser);
    const key = `${label}|${nextAvail}`;
    if (key === lastKey) return;
    lastKey = key;
    currentLabel = label;
    if (canvas) {
      drawNameplateCanvas(canvas, label, nextAvail);
      texture.needsUpdate = true;
    }
  };

  redraw(displayName, username, availability);

  let disposed = false;

  return {
    sprite,
    updateLabel: (nextDisplay, nextUser, nextAvail) => {
      if (disposed) return;
      redraw(nextDisplay, nextUser, nextAvail);
    },
    updateTransform: (x, y, z, form, distanceToCameraM) => {
      if (disposed) return;
      if (distanceToCameraM >= NAMEPLATE_HIDE_DISTANCE_M) {
        sprite.visible = false;
        return;
      }
      const heightOffset = form === 'vehicle' ? NAMEPLATE_VEHICLE_HEIGHT_M : NAMEPLATE_WALK_HEIGHT_M;
      sprite.position.set(x, y + heightOffset, z);

      // Keep size comfortable across viewing distance without blowing up close-up.
      const distScale = Math.max(0.85, Math.min(1.85, distanceToCameraM / 14));
      sprite.scale.set(2.15 * distScale, 0.45 * distScale, 1);

      // Smooth fade past NAMEPLATE_FADE_START_M.
      const fadeT =
        distanceToCameraM <= NAMEPLATE_FADE_START_M
          ? 1
          : 1 - (distanceToCameraM - NAMEPLATE_FADE_START_M) / (NAMEPLATE_HIDE_DISTANCE_M - NAMEPLATE_FADE_START_M);
      material.opacity = Math.max(0, Math.min(0.96, fadeT * 0.96));
      sprite.visible = material.opacity > 0.04;
    },
    setVisible: (visible) => {
      if (disposed) return;
      sprite.visible = visible;
    },
    getLabelText: () => currentLabel,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      sprite.removeFromParent();
      material.dispose();
      texture.dispose();
    },
  };
}
