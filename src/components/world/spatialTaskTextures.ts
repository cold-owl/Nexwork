import * as THREE from 'three';
import { getInitialsFromName, type TaskCourtNode } from '../../lib/spatialTaskCourt';

const FACE_W = 512;
const FACE_H = 384;

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length === maxLines - 1) {
        let trimmed = word;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(`${trimmed}…`);
        return lines;
      }
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function getStatusLabel(status: string): string {
  switch (status) {
    case 'in_progress':
      return 'Active';
    case 'in_review':
      return 'In review';
    case 'completed':
      return 'Completed';
    default:
      return 'Backlog';
  }
}

function getPriorityLabel(priority: string): string {
  if (priority === 'high') return 'High';
  if (priority === 'low') return 'Low';
  return 'Medium';
}

function getPalette(status: string, priority: string, isDark: boolean) {
  if (status === 'completed') {
    return {
      bg: isDark ? '#0c0912' : '#ece9f2',
      bgBottom: isDark ? '#100c18' : '#e3deec',
      hairline: isDark ? 'rgba(216,210,226,0.16)' : 'rgba(22,13,37,0.14)',
      crest: isDark ? 'rgba(192,132,252,0.52)' : 'rgba(109,40,217,0.48)',
      title: isDark ? '#b5acc4' : '#3d334e',
      meta: isDark ? '#786e8c' : '#655a78',
      accent: isDark ? '#b490e8' : '#6d28d9',
    };
  }
  const crest =
    priority === 'high'
      ? (isDark ? '#c084fc' : '#6d28d9')
      : priority === 'low'
        ? (isDark ? 'rgba(216,210,226,0.42)' : 'rgba(22,13,37,0.34)')
        : (isDark ? '#9a6be2' : '#5b21b6');
  return {
    bg: isDark ? '#0e0916' : '#f7f5fa',
    bgBottom: isDark ? '#140e20' : '#eeeaf5',
    hairline: isDark ? 'rgba(216,210,226,0.14)' : 'rgba(22,13,37,0.12)',
    crest,
    title: isDark ? '#f2eff8' : '#120b1c',
    meta: isDark ? '#9b91b0' : '#5d5270',
    accent: crest,
  };
}

/**
 * Generates an engraved matte-obsidian face texture for each 3D Task Artifact.
 * Natural-case editorial typography, hairline dividers, zero card-box chrome or shouting caps.
 */
export function createTaskArtifactFaceTexture(
  node: TaskCourtNode,
  theme: 'dark' | 'light',
  maxAnisotropy: number,
  options: { selected?: boolean; dimmed?: boolean } = {},
): THREE.CanvasTexture {
  const isDark = theme === 'dark';
  const canvas = document.createElement('canvas');
  canvas.width = FACE_W;
  canvas.height = FACE_H;
  const ctx = canvas.getContext('2d')!;
  const p = getPalette(node.status, node.priority, isDark);

  // Matte architectural obsidian stone backing
  const grad = ctx.createLinearGradient(0, 0, 0, FACE_H);
  grad.addColorStop(0, p.bg);
  grad.addColorStop(1, p.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, FACE_W, FACE_H);

  // Razor-thin top edge inlay (no thick card stripe or heavy outer box)
  ctx.fillStyle = options.selected ? (isDark ? '#c084fc' : '#6d28d9') : p.crest;
  ctx.fillRect(0, 0, FACE_W, options.selected ? 6 : 4);

  // Quiet selection edge sheen only when selected
  if (options.selected) {
    ctx.strokeStyle = isDark ? 'rgba(192,132,252,0.72)' : 'rgba(109,40,217,0.62)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, FACE_W - 4, FACE_H - 4);
  }

  // Calm natural-case status + priority metadata
  ctx.textBaseline = 'top';
  ctx.font = '500 22px "Manrope", system-ui, sans-serif';
  ctx.fillStyle = p.meta;
  ctx.fillText(getStatusLabel(node.status), 38, 34);

  const prioText = getPriorityLabel(node.priority);
  const prioW = ctx.measureText(prioText).width;
  ctx.fillStyle = node.priority === 'high' && node.status !== 'completed' ? p.accent : p.meta;
  ctx.fillText(prioText, FACE_W - 38 - prioW, 34);

  // Subtle top hairline
  ctx.fillStyle = p.hairline;
  ctx.fillRect(38, 74, FACE_W - 76, 1.5);

  // Real task title — generous editorial leading
  ctx.font = node.status === 'completed' ? '500 34px "Manrope", system-ui, sans-serif' : '600 36px "Manrope", system-ui, sans-serif';
  ctx.fillStyle = p.title;
  const titleLines = wrapLines(ctx, node.title, FACE_W - 76, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 38, 102 + idx * 48);
  });

  // Subtle lower hairline
  ctx.fillStyle = p.hairline;
  ctx.fillRect(38, FACE_H - 86, FACE_W - 76, 1.5);

  // Footer left: honest blocker / milestone due date / link count
  ctx.font = '500 20px "JetBrains Mono", ui-monospace, monospace';
  if (node.blocked) {
    ctx.fillStyle = isDark ? '#e5869b' : '#a1324b';
    ctx.fillText(`Blocked · ${node.incompleteBlockerCount}`, 38, FACE_H - 60);
  } else if (node.status === 'completed') {
    ctx.fillStyle = p.accent;
    ctx.fillText('Resolved', 38, FACE_H - 60);
  } else if (node.milestoneDueDate) {
    ctx.fillStyle = p.meta;
    ctx.fillText(`Due ${node.milestoneDueDate}`, 38, FACE_H - 60);
  } else if (node.blockerIds.length > 0 || node.dependentIds.length > 0) {
    const linkTotal = node.blockerIds.length + node.dependentIds.length;
    ctx.fillStyle = p.meta;
    ctx.fillText(`${linkTotal} ${linkTotal === 1 ? 'link' : 'links'}`, 38, FACE_H - 60);
  } else {
    ctx.fillStyle = p.meta;
    ctx.fillText(node.milestoneTitle ? node.milestoneTitle.slice(0, 18) : 'Open', 38, FACE_H - 60);
  }

  // Footer right: clean typographic monogram (no rectangular chip box)
  const initials = getInitialsFromName(node.assignedUserName);
  const badgeText = initials || '—';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = initials ? p.title : p.meta;
  const bw = ctx.measureText(badgeText).width;
  ctx.fillText(badgeText, FACE_W - 38 - bw, FACE_H - 61);

  if (options.dimmed) {
    ctx.fillStyle = isDark ? 'rgba(6,4,10,0.68)' : 'rgba(243,241,247,0.68)';
    ctx.fillRect(0, 0, FACE_W, FACE_H);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}
