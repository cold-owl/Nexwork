import { isSafeHttpUrl } from './validation.ts';

export type ExtendedProjectRole =
  | 'owner'
  | 'maintainer'
  | 'reviewer'
  | 'contributor'
  | 'designer'
  | 'researcher'
  | 'viewer';

export type ReactionKind = 'helpful' | 'agree' | 'rocket' | 'eyes';

export interface TaskDependencyEdge {
  id: string;
  projectId: string;
  taskId: string;
  dependsOnTaskId: string;
  createdByUserId?: string | null;
  createdAt: string;
}

export interface OnboardingChecklistItem {
  id: string;
  projectId: string;
  title: string;
  description: string;
  sortOrder: number;
  isRequired: boolean;
  completedByMe?: boolean;
}

export const ROLE_LABELS: Record<ExtendedProjectRole, string> = {
  owner: 'Owner',
  maintainer: 'Maintainer',
  reviewer: 'Reviewer',
  contributor: 'Contributor',
  designer: 'Designer',
  researcher: 'Researcher',
  viewer: 'Viewer (read-only)',
};

export const ROLE_PERMISSIONS_SUMMARY: Record<ExtendedProjectRole, string[]> = {
  owner: ['Manage settings & archive', 'Invite & assign roles', 'Approve contributions', 'Manage tasks & docs'],
  maintainer: ['Invite & manage tasks', 'Approve contributions', 'Edit docs, ADRs & RFCs', 'Post announcements'],
  reviewer: ['Review contributions', 'Comment on tasks & RFCs', 'Watch tasks & react'],
  contributor: ['Create/update tasks', 'Log contributions', 'Author discussions & docs'],
  designer: ['Create/update tasks', 'Upload design metadata', 'Comment & review UX'],
  researcher: ['Author RFCs & ADRs', 'Create research tasks', 'Log research notes'],
  viewer: ['Read project workspace', 'View docs, tasks & roadmap'],
};

export const DEFAULT_ONBOARDING_ITEMS: Array<{ title: string; description: string; isRequired: boolean }> = [
  {
    title: 'Read the project overview and goals',
    description: 'Review what problem this project solves and what maturity stage it is currently in.',
    isRequired: true,
  },
  {
    title: 'Review contribution guidelines & code of conduct',
    description: 'Confirm expectations for reviews, communication, and safe collaboration.',
    isRequired: true,
  },
  {
    title: 'Introduce yourself in Discussions',
    description: 'Share the skills or questions you are bringing to the team.',
    isRequired: false,
  },
  {
    title: 'Pick or watch an open starter task',
    description: 'Find a beginner-friendly or scoped task to begin collaborating.',
    isRequired: false,
  },
];

/**
 * Returns true if adding edge `taskId -> dependsOnTaskId` would create a cycle
 * or represent an invalid self-dependency. Cross-project edges should be blocked
 * separately by verifying both task IDs belong to the same project.
 */
export function wouldCreateTaskCycle(
  existingEdges: Array<{ taskId: string; dependsOnTaskId: string }>,
  taskId: string,
  dependsOnTaskId: string
): boolean {
  if (!taskId || !dependsOnTaskId) return true;
  if (taskId === dependsOnTaskId) return true;

  const adjacency = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adjacency.get(edge.taskId) ?? [];
    list.push(edge.dependsOnTaskId);
    adjacency.set(edge.taskId, list);
  }

  // If `taskId` is reachable starting from `dependsOnTaskId`, adding `taskId -> dependsOnTaskId` creates a cycle.
  const visited = new Set<string>();
  const stack = [dependsOnTaskId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return false;
}

export function getTaskBlockingState(
  taskId: string,
  edges: Array<{ taskId: string; dependsOnTaskId: string }>,
  taskStatusById: Map<string, string>
): { blocked: boolean; blockerIds: string[]; incompleteBlockerIds: string[] } {
  const blockerIds = edges.filter((e) => e.taskId === taskId).map((e) => e.dependsOnTaskId);
  const incompleteBlockerIds = blockerIds.filter((id) => taskStatusById.get(id) !== 'completed');
  return {
    blocked: incompleteBlockerIds.length > 0,
    blockerIds,
    incompleteBlockerIds,
  };
}

/**
 * Extracts unique `@username` mentions from Markdown text while ignoring code fences
 * and email addresses.
 */
export function extractMentions(markdown: string): string[] {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  const matches = new Set<string>();
  const regex = /(^|[\s(])@([a-z0-9][a-z0-9-]{1,31})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(withoutFences)) !== null) {
    matches.add(match[2].toLowerCase());
  }
  return Array.from(matches);
}

// --- Safe Markdown AST tokenizer (zero dangerouslySetInnerHTML) ---

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string }
  | { type: 'mention'; username: string };

export type BlockToken =
  | { type: 'heading'; level: 1 | 2 | 3; inlines: InlineToken[] }
  | { type: 'paragraph'; inlines: InlineToken[] }
  | { type: 'list'; items: InlineToken[][] }
  | { type: 'blockquote'; inlines: InlineToken[] }
  | { type: 'code_block'; language: string; code: string };

export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(([^)\s]+)\)|(^|[\s(])@([a-z0-9][a-z0-9-]{1,31})\b)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    const raw = match[0];
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }

    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    } else if (raw.startsWith('[')) {
      const splitIdx = raw.indexOf('](');
      const label = raw.slice(1, splitIdx);
      const href = raw.slice(splitIdx + 2, -1).trim();
      if (isSafeHttpUrl(href) || (href.startsWith('/') && !href.startsWith('//'))) {
        tokens.push({ type: 'link', label, href });
      } else {
        // Unsafe scheme (e.g. javascript:, data:) is downgraded strictly to inert text.
        tokens.push({ type: 'text', value: label });
      }
    } else if (match[4]) {
      const prefix = match[3] ?? '';
      if (prefix) tokens.push({ type: 'text', value: prefix });
      tokens.push({ type: 'mention', username: match[4].toLowerCase() });
    } else {
      tokens.push({ type: 'text', value: raw });
    }

    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return tokens;
}

export function parseSafeMarkdown(markdown: string): BlockToken[] {
  const normalized = (markdown ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: BlockToken[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith('```')) {
      const language = line.trimStart().slice(3).trim().slice(0, 24);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code_block', language, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, inlines: parseInlineMarkdown(headingMatch[2].trim()) });
      i++;
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('> ')) {
        quoteLines.push(lines[i].trimStart().slice(2));
        i++;
      }
      blocks.push({ type: 'blockquote', inlines: parseInlineMarkdown(quoteLines.join(' ')) });
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(parseInlineMarkdown(lines[i].replace(/^\s*[-*]\s+/, '').trim()));
        i++;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trimStart().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !lines[i].trimStart().startsWith('> ') &&
      !/^\s*[-*]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', inlines: parseInlineMarkdown(paraLines.join(' ')) });
  }

  return blocks;
}

export const REACTION_META: Array<{ kind: ReactionKind; label: string; symbol: string }> = [
  { kind: 'helpful', label: 'Helpful', symbol: '▲' },
  { kind: 'agree', label: 'Agree', symbol: '✓' },
  { kind: 'rocket', label: 'Ship', symbol: '↗' },
  { kind: 'eyes', label: 'Watching', symbol: '◎' },
];
