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
      bgTop: isDark ? '#110f1a' : '#efecf5',
      bgBot: isDark ? '#0b0a12' : '#e4dfed',
      hairline: isDark ? 'rgba(216,210,226,0.12)' : 'rgba(22,13,37,0.12)',
      border: isDark ? 'rgba(180,168,204,0.18)' : 'rgba(22,13,37,0.16)',
      accent: isDark ? '#9e88c2' : '#6d28d9',
      title: isDark ? '#bfb8cf' : '#3d334e',
      meta: isDark ? '#827996' : '#655a78',
    };
  }
  const accent =
    priority === 'high'
      ? (isDark ? '#c084fc' : '#6d28d9')
      : priority === 'low'
        ? (isDark ? '#70b7cf' : '#0e7490')
        : (isDark ? '#9d76de' : '#5b21b6');
  return {
    bgTop: isDark ? '#161322' : '#f8f6fc',
    bgBot: isDark ? '#0e0b16' : '#ede8f5',
    hairline: isDark ? 'rgba(216,210,226,0.12)' : 'rgba(22,13,37,0.12)',
    border: isDark ? 'rgba(210,198,232,0.18)' : 'rgba(22,13,37,0.14)',
    accent,
    title: isDark ? '#f4f2f9' : '#120b1c',
    meta: isDark ? '#a096b5' : '#5d5270',
  };
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Generates an engraved matte-slate display face texture for each sculpted 3D Task Artifact.
 * Soft rounded inset bezel line, refined dot accent, natural-case typography, zero harsh white top bars.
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

  // Matte architectural obsidian/slate vertical gradient
  const grad = ctx.createLinearGradient(0, 0, 0, FACE_H);
  grad.addColorStop(0, p.bgTop);
  grad.addColorStop(1, p.bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, FACE_W, FACE_H);

  // Soft inset rounded bezel hairline
  drawRoundedRect(ctx, 14, 14, FACE_W - 28, FACE_H - 28, 20);
  ctx.strokeStyle = options.selected
    ? (isDark ? 'rgba(192,132,252,0.85)' : 'rgba(109,40,217,0.72)')
    : p.border;
  ctx.lineWidth = options.selected ? 3 : 1.5;
  ctx.stroke();

  // Subtle status dot + tracked metadata label
  ctx.beginPath();
  ctx.arc(46, 52, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = options.selected ? (isDark ? '#c084fc' : '#6d28d9') : p.accent;
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.font = '500 21px "Manrope", system-ui, sans-serif';
  ctx.fillStyle = p.meta;
  ctx.fillText(getStatusLabel(node.status), 64, 52);

  // Priority label right-aligned (quiet accent for high priority)
  const prioText = getPriorityLabel(node.priority);
  const prioW = ctx.measureText(prioText).width;
  ctx.fillStyle = node.priority === 'high' && node.status !== 'completed' ? p.accent : p.meta;
  ctx.fillText(prioText, FACE_W - 42 - prioW, 52);

  // Delicate top divider rule
  ctx.fillStyle = p.hairline;
  ctx.fillRect(40, 82, FACE_W - 80, 1);

  // Real task title — generous editorial leading
  ctx.textBaseline = 'top';
  ctx.font = node.status === 'completed'
    ? '500 33px "Manrope", system-ui, sans-serif'
    : '600 35px "Manrope", system-ui, sans-serif';
  ctx.fillStyle = p.title;
  const titleLines = wrapLines(ctx, node.title, FACE_W - 84, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 42, 108 + idx * 46);
  });

  // Delicate lower divider rule
  ctx.fillStyle = p.hairline;
  ctx.fillRect(40, FACE_H - 82, FACE_W - 80, 1);

  // Footer left: honest blocker / milestone due date / link count
  ctx.textBaseline = 'middle';
  ctx.font = '500 19px "JetBrains Mono", ui-monospace, monospace';
  const footerY = FACE_H - 50;
  if (node.blocked) {
    ctx.fillStyle = isDark ? '#e5869b' : '#a1324b';
    ctx.fillText(`Blocked · ${node.incompleteBlockerCount}`, 42, footerY);
  } else if (node.status === 'completed') {
    ctx.fillStyle = p.accent;
    ctx.fillText('Resolved', 42, footerY);
  } else if (node.milestoneDueDate) {
    ctx.fillStyle = p.meta;
    ctx.fillText(`Due ${node.milestoneDueDate}`, 42, footerY);
  } else if (node.blockerIds.length > 0 || node.dependentIds.length > 0) {
    const linkTotal = node.blockerIds.length + node.dependentIds.length;
    ctx.fillStyle = p.meta;
    ctx.fillText(`${linkTotal} ${linkTotal === 1 ? 'link' : 'links'}`, 42, footerY);
  } else {
    ctx.fillStyle = p.meta;
    ctx.fillText(node.milestoneTitle ? node.milestoneTitle.slice(0, 18) : 'Open', 42, footerY);
  }

  // Footer right: subtle ringed monogram medallion
  const initials = getInitialsFromName(node.assignedUserName);
  const badgeText = initials || '—';
  const cx = FACE_W - 58;
  ctx.beginPath();
  ctx.arc(cx, footerY, 18, 0, Math.PI * 2);
  ctx.strokeStyle = initials ? p.border : p.hairline;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = '600 16px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = initials ? p.title : p.meta;
  const bw = ctx.measureText(badgeText).width;
  ctx.fillText(badgeText, cx - bw * 0.5, footerY + 1);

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
