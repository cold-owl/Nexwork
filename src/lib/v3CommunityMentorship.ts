export interface TopicChannel {
  slug: string;
  label: string;
  description: string;
}

export const COMMUNITY_TOPIC_CHANNELS: TopicChannel[] = [
  { slug: 'systems', label: 'Systems & Runtime', description: 'Rust, C++, compilers, databases, and performance engineering.' },
  { slug: 'web-platform', label: 'Web Platform', description: 'TypeScript, React, Workers, accessibility, and browser APIs.' },
  { slug: 'ai-ml', label: 'AI & ML Systems', description: 'Evaluation harnesses, inference, retrieval, and safety.' },
  { slug: 'hardware', label: 'Hardware & Robotics', description: 'Embedded firmware, PCB design, sensors, and control loops.' },
  { slug: 'devtools', label: 'Developer Tools', description: 'CLIs, build systems, testing, and CI/CD ergonomics.' },
  { slug: 'research', label: 'Research & Papers', description: 'Benchmarks, reproducibility, RFCs, and experimental notes.' },
];

export interface ReputationBreakdown {
  maintainerApprovedContributions: number;
  acceptedAnswers: number;
  publishedPosts: number;
  selfReportedContributions: number;
  summary: string;
}

/**
 * Computes attributable, non-gamified contributor reputation strictly from real records.
 * Never invents arbitrary points or merges self-reported claims into verified totals.
 */
export function buildReputationBreakdown(input: {
  maintainerApprovedContributions: number;
  acceptedAnswers: number;
  publishedPosts: number;
  selfReportedContributions: number;
}): ReputationBreakdown {
  const parts: string[] = [];
  if (input.maintainerApprovedContributions > 0) {
    parts.push(`${input.maintainerApprovedContributions} maintainer-approved contribution${input.maintainerApprovedContributions === 1 ? '' : 's'}`);
  }
  if (input.acceptedAnswers > 0) {
    parts.push(`${input.acceptedAnswers} accepted answer${input.acceptedAnswers === 1 ? '' : 's'}`);
  }
  if (input.publishedPosts > 0) {
    parts.push(`${input.publishedPosts} technical post${input.publishedPosts === 1 ? '' : 's'}`);
  }
  if (parts.length === 0) {
    parts.push(
      input.selfReportedContributions > 0
        ? `${input.selfReportedContributions} self-reported item${input.selfReportedContributions === 1 ? '' : 's'} awaiting review`
        : 'No attributed engineering records yet'
    );
  }
  return {
    ...input,
    summary: parts.join(' · '),
  };
}

export function normalizePostTags(raw: string, max = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of raw.split(',')) {
    const clean = piece
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export function computeLearningPlanProgress(milestones: Array<{ completed: boolean }>): number {
  if (milestones.length === 0) return 0;
  const done = milestones.filter((m) => m.completed).length;
  return Math.round((done / milestones.length) * 100);
}

export function rankRelatedPosts<T extends { id: string; category: string; title: string; content: string }>(
  target: T,
  candidates: T[],
  limit = 3
): T[] {
  const tokens = new Set(
    `${target.title} ${target.content}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4)
  );
  return candidates
    .filter((c) => c.id !== target.id)
    .map((c) => {
      let score = c.category === target.category ? 3 : 0;
      const hay = `${c.title} ${c.content}`.toLowerCase();
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 1;
      }
      return { item: c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}
