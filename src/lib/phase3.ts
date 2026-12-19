export type AdrStatus = 'proposed' | 'accepted' | 'deprecated' | 'superseded';
export type RfcStatus = 'draft' | 'open' | 'accepted' | 'rejected' | 'withdrawn';
export type ChangelogSource = 'manual' | 'github_release';
export type ChangelogKind = 'feature' | 'fix' | 'breaking' | 'docs' | 'maintenance' | 'release';
export type TaskTemplateCategory =
  | 'bug'
  | 'feature'
  | 'research'
  | 'design'
  | 'testing'
  | 'documentation'
  | 'maintenance';

export interface ReusableTaskTemplate {
  id: string;
  name: string;
  category: TaskTemplateCategory;
  titlePrefix: string;
  defaultDescription: string;
  defaultDifficulty: 'beginner' | 'intermediate' | 'advanced';
  defaultPriority: 'low' | 'medium' | 'high';
  defaultLabels: string[];
}

export const DEFAULT_TASK_TEMPLATES: ReusableTaskTemplate[] = [
  {
    id: 'tpl-bug',
    name: 'Bug Report',
    category: 'bug',
    titlePrefix: 'Fix: ',
    defaultDescription: '## Steps to reproduce\n- \n\n## Expected behavior\n\n## Actual behavior\n',
    defaultDifficulty: 'intermediate',
    defaultPriority: 'high',
    defaultLabels: ['bug'],
  },
  {
    id: 'tpl-feature',
    name: 'Feature Request',
    category: 'feature',
    titlePrefix: 'Feature: ',
    defaultDescription: '## Problem\n\n## Proposed approach\n\n## Acceptance criteria\n- ',
    defaultDifficulty: 'intermediate',
    defaultPriority: 'medium',
    defaultLabels: ['feature'],
  },
  {
    id: 'tpl-research',
    name: 'Research Spike',
    category: 'research',
    titlePrefix: 'Research: ',
    defaultDescription: '## Question to answer\n\n## Scope & timebox\n\n## Deliverable\n',
    defaultDifficulty: 'intermediate',
    defaultPriority: 'medium',
    defaultLabels: ['research'],
  },
  {
    id: 'tpl-design',
    name: 'Design Exploration',
    category: 'design',
    titlePrefix: 'Design: ',
    defaultDescription: '## User flow\n\n## Edge cases\n- Mobile (375px)\n- Keyboard focus\n\n## Artifacts\n',
    defaultDifficulty: 'beginner',
    defaultPriority: 'medium',
    defaultLabels: ['design'],
  },
  {
    id: 'tpl-testing',
    name: 'Testing & QA',
    category: 'testing',
    titlePrefix: 'Test: ',
    defaultDescription: '## Target area\n\n## Scenarios to verify\n- Happy path\n- Error / empty state\n',
    defaultDifficulty: 'beginner',
    defaultPriority: 'medium',
    defaultLabels: ['testing'],
  },
  {
    id: 'tpl-docs',
    name: 'Documentation',
    category: 'documentation',
    titlePrefix: 'Docs: ',
    defaultDescription: '## Audience\n\n## Section to update\n\n## Notes\n',
    defaultDifficulty: 'beginner',
    defaultPriority: 'low',
    defaultLabels: ['docs'],
  },
  {
    id: 'tpl-maint',
    name: 'Maintenance',
    category: 'maintenance',
    titlePrefix: 'Chore: ',
    defaultDescription: '## Maintenance task\n\n## Risk & rollback\n',
    defaultDifficulty: 'intermediate',
    defaultPriority: 'low',
    defaultLabels: ['maintenance'],
  },
];

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/json',
] as const;

export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MiB

export function validateAttachmentMeta(input: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  projectSlug: string;
}): { ok: true; objectKey: string; sanitizedName: string } | { ok: false; error: string } {
  const sanitizedName = input.fileName
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 96);

  if (!sanitizedName) {
    return { ok: false, error: 'Provide a valid filename.' };
  }
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(input.mimeType as (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number])) {
    return {
      ok: false,
      error: `Unsupported file type "${input.mimeType}". Allowed: PNG, JPEG, WebP, PDF, TXT, Markdown, JSON.`,
    };
  }
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return { ok: false, error: 'File must not be empty.' };
  }
  if (input.sizeBytes > MAX_ATTACHMENT_SIZE_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB upload limit.' };
  }

  const safeSlug = input.projectSlug.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48) || 'project';
  const suffix = Math.random().toString(36).slice(2, 10);
  return {
    ok: true,
    sanitizedName,
    objectKey: `projects/${safeSlug}/${Date.now()}-${suffix}-${sanitizedName}`,
  };
}

/**
 * Lightweight static syntax validator for Mermaid diagram source.
 * Checks header type, balanced brackets, and extracts node/edge preview counts.
 */
export function validateMermaidSyntax(source: string): {
  valid: boolean;
  diagramType: string | null;
  nodeCount: number;
  edgeCount: number;
  errors: string[];
  edges: Array<{ from: string; to: string; label?: string }>;
} {
  const trimmed = (source ?? '').trim();
  if (!trimmed) {
    return { valid: false, diagramType: null, nodeCount: 0, edgeCount: 0, errors: ['Diagram source is empty.'], edges: [] };
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));

  const header = lines[0] ?? '';
  const typeMatch = /^(flowchart|graph|sequenceDiagram|erDiagram|classDiagram|stateDiagram-v2|mindmap)\b/.exec(header);
  const errors: string[] = [];
  if (!typeMatch) {
    errors.push('First line must declare a Mermaid diagram type (e.g. flowchart TD, sequenceDiagram, erDiagram).');
  }

  // Block dangerous script/html directives inside diagram labels
  if (/<script|javascript:|onerror=/i.test(trimmed)) {
    errors.push('HTML scripts and javascript: links are not permitted in diagrams.');
  }

  // Balance check for (), [], {}
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set(Object.values(pairs));
  const stack: string[] = [];
  for (const ch of trimmed) {
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (closers.has(ch)) {
      if (stack.pop() !== ch) {
        errors.push(`Unbalanced bracket near "${ch}".`);
        break;
      }
    }
  }
  if (stack.length > 0 && !errors.some((e) => e.includes('Unbalanced'))) {
    errors.push(`Missing closing bracket "${stack[stack.length - 1]}".`);
  }

  const nodes = new Set<string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];
  for (const line of lines.slice(1)) {
    const arrowMatch = /^([A-Za-z0-9_]+)(?:\[[^\]]*\]|\([^)]*\))?\s*-->(?:\|([^|]*)\|)?\s*([A-Za-z0-9_]+)/.exec(line);
    if (arrowMatch) {
      nodes.add(arrowMatch[1]);
      nodes.add(arrowMatch[3]);
      edges.push({ from: arrowMatch[1], to: arrowMatch[3], label: arrowMatch[2]?.trim() || undefined });
    }
  }

  return {
    valid: errors.length === 0,
    diagramType: typeMatch ? typeMatch[1] : null,
    nodeCount: nodes.size,
    edgeCount: edges.length,
    errors,
    edges,
  };
}

export interface CalendarEventItem {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  kind: 'milestone' | 'changelog' | 'release';
  status?: string;
}

/**
 * Builds calendar events strictly from records with real stored dates.
 * Never fabricates or guesses dates for undated items.
 */
export function buildCalendarEvents(input: {
  milestones: Array<{ id: string; title: string; dueDate?: string | null; status: string }>;
  changelog?: Array<{ id: string; versionLabel: string; title: string; publishedAt?: string | null; source: ChangelogSource }>;
}): CalendarEventItem[] {
  const events: CalendarEventItem[] = [];

  for (const m of input.milestones) {
    if (m.dueDate && /^\d{4}-\d{2}-\d{2}/.test(m.dueDate)) {
      events.push({
        id: `ms-${m.id}`,
        date: m.dueDate.slice(0, 10),
        title: m.title,
        kind: 'milestone',
        status: m.status,
      });
    }
  }

  for (const c of input.changelog ?? []) {
    if (c.publishedAt && /^\d{4}-\d{2}-\d{2}/.test(c.publishedAt)) {
      events.push({
        id: `cl-${c.id}`,
        date: c.publishedAt.slice(0, 10),
        title: `${c.versionLabel} — ${c.title}`,
        kind: c.source === 'github_release' ? 'release' : 'changelog',
      });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date));
}

export const ADR_STATUS_LABELS: Record<AdrStatus, string> = {
  proposed: 'Proposed',
  accepted: 'Accepted',
  deprecated: 'Deprecated',
  superseded: 'Superseded',
};

export const RFC_STATUS_LABELS: Record<RfcStatus, string> = {
  draft: 'Draft',
  open: 'Open for review',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};
