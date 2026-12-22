import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, FileCheck2, GitBranch, ShieldCheck } from 'lucide-react';
import { useTheme } from '../app/ThemeContext';
import { apiRequest } from '../services/api';
import type { CommunityPost, ProjectSummary } from '../types/domain';
import { Button, LinkButton } from '../components/ui/Button';
import { ProjectCard } from '../components/projects/ProjectCard';
import { formatRelativeDate } from '../lib/format';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

const HeroNetworkScene = lazy(() => import('../components/three/HeroNetworkScene'));

const PROGRESSION_STAGES = [
  {
    index: '01',
    title: 'Idea',
    detail: 'Share a problem statement, outline early goals, and invite collaborators before writing a line of code.',
  },
  {
    index: '02',
    title: 'Team',
    detail: 'Find engineers, designers, writers, and researchers with complementary skills and clear project roles.',
  },
  {
    index: '03',
    title: 'Development',
    detail: 'Organize work through scoped tasks, milestones, technical decisions, and optional GitHub integration.',
  },
  {
    index: '04',
    title: 'Testing',
    detail: 'Review implementations, run benchmarks, document edge cases, and validate contributions together.',
  },
  {
    index: '05',
    title: 'Release',
    detail: 'Ship reliable versions and retain an evidence-backed record of who built and verified each milestone.',
  },
];

const DISCIPLINE_ROWS = [
  {
    role: 'Systems & Backend',
    brings: 'Architecture, storage schemas, API design, fault tolerance',
    pairsWith: 'Frontend, Testing, Documentation',
  },
  {
    role: 'Frontend & Interaction',
    brings: 'Interfaces, accessibility, visualization, design systems',
    pairsWith: 'Systems, Product Design, Research',
  },
  {
    role: 'Hardware & Embedded',
    brings: 'Schematics, firmware, CAD enclosures, calibration',
    pairsWith: 'Data Tooling, Field Testing, Docs',
  },
  {
    role: 'Research & Technical Writing',
    brings: 'Evaluation harnesses, RFCs, reproducible notes, onboarding',
    pairsWith: 'Any active team or early idea',
  },
];

const MATURITY_PREVIEW = [
  {
    level: 'Level 1',
    stage: 'Idea',
    note: 'No repository required. Problem scope, starter roles, and initial questions are enough to open a project.',
  },
  {
    level: 'Level 2',
    stage: 'Active',
    note: 'Two or more contributors collaborating around assigned tasks, milestones, and active technical discussions.',
  },
  {
    level: 'Level 3',
    stage: 'Established',
    note: 'Structured governance, clear license, contribution guidelines, code of conduct, and reviewed history.',
  },
];

export default function LandingPage() {
  const { theme } = useTheme();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadPreviewData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [projRes, postRes] = await Promise.all([
        apiRequest<{ projects: ProjectSummary[] }>('/api/projects'),
        apiRequest<{ posts: CommunityPost[] }>('/api/community'),
      ]);
      setProjects(projRes.projects.slice(0, 4));
      setPosts(postRes.posts.slice(0, 3));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach the project feed right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPreviewData();
  }, [loadPreviewData]);

  return (
    <div>
      {/* Hero Section with lazy-loaded Three.js engineering structure */}
      <section className="relative overflow-hidden border-b border-line draft-grid">
        <div className="max-w-[1240px] mx-auto px-5 md:px-8 grid grid-cols-1 lg:grid-cols-12 items-center min-h-[560px] lg:min-h-[620px] gap-8 py-14 lg:py-0">
          <div className="lg:col-span-6 relative z-10 max-w-xl">
            <p className="text-xs font-mono text-ink-muted mb-5">
              Open-world developer ecosystem
            </p>
            <h1 className="text-[clamp(2.35rem,4.5vw,3.75rem)] font-semibold leading-[1.06] tracking-[-0.03em] text-ink [text-wrap:balance]">
              Good ideas deserve great collaborators.
            </h1>
            <p className="mt-5 text-[16px] md:text-[17px] leading-[1.6] text-ink-secondary max-w-[50ch]">
              Freedom to build, customize, and connect. Discover projects, learn together, find your people, and turn ideas into real technology.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <LinkButton to="/discover" variant="primary" size="lg">
                Explore projects
                <ArrowRight className="w-4 h-4" />
              </LinkButton>
              <LinkButton to="/projects/create" variant="secondary" size="lg">
                Start a project
              </LinkButton>
            </div>
            <p className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-muted">
              <span className="inline-flex items-center gap-2">
                <GitBranch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                No existing repository required to begin.
              </span>
              <span aria-hidden="true">&middot;</span>
              <Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent transition-colors">
                Find your people
              </Link>
              <span aria-hidden="true">&middot;</span>
              <Link to="/mentorship" className="text-ink-secondary hover:text-accent transition-colors">
                Learn &amp; mentor
              </Link>
            </p>
          </div>

          <div className="lg:col-span-6 relative h-[300px] sm:h-[380px] lg:h-[560px] w-full">
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center">
                  <span className="font-mono text-xs text-ink-muted">Loading scene</span>
                </div>
              }
            >
              <HeroNetworkScene theme={theme} />
            </Suspense>
          </div>
        </div>
      </section>

      {/* Section 1 — Discover possibilities */}
      <section className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-xs font-mono text-ink-muted mb-2">01. Discover possibilities</p>
            <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">
              Projects seeking builders across disciplines
            </h2>
          </div>
          <Link
            to="/discover"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:text-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            Browse all projects
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="border border-line rounded-lg p-5 space-y-3">
                <SkeletonRow className="h-44 w-full" />
                <SkeletonRow className="h-5 w-1/2" />
                <SkeletonRow className="h-4 w-full" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <EmptyState
            title="Could not load featured projects"
            description={loadError}
            action={
              <Button variant="secondary" onClick={loadPreviewData}>
                Retry
              </Button>
            }
          />
        ) : projects.length === 0 ? (
          <EmptyState
            title="No published projects yet"
            description="Be the first to publish an early idea or bring an existing repository looking for contributors."
            action={<LinkButton to="/projects/create">Start a project</LinkButton>}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {projects.map((project) => (
              <ProjectCard key={project.id} project={project} layout="grid" />
            ))}
          </div>
        )}
        {projects.some((p) => p.isDemo) ? (
          <p className="mt-4 text-xs text-ink-muted">
            Sample entries are clearly labeled to illustrate idea-stage, active, and established workspaces.
          </p>
        ) : null}
      </section>

      {/* Section 2 — From idea to reality + Workspace preview */}
      <section className="border-y border-line bg-canvas-subtle">
        <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-7">
              <p className="text-xs font-mono text-ink-muted mb-2">02. From idea to reality</p>
              <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink max-w-2xl">
                One workspace from first concept through maintained release
              </h2>
              <p className="mt-4 text-sm md:text-[15px] leading-relaxed text-ink-secondary max-w-xl">
                Maturity levels reflect real engineering readiness — clear scope, active collaboration, and governance — never popularity or follower counts.
              </p>

              <div className="mt-8 border-t border-line divide-y divide-line">
                {MATURITY_PREVIEW.map((item) => (
                  <div key={item.level} className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
                    <div className="sm:col-span-3 font-mono text-xs text-ink-muted tabular-nums">
                      <span className="text-accent font-medium">{item.level}</span>
                      <span className="mx-1.5">&middot;</span>
                      <span>{item.stage}</span>
                    </div>
                    <p className="sm:col-span-9 text-sm text-ink-secondary leading-relaxed">
                      {item.note}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Illustrative Workspace Preview Panel */}
            <div className="lg:col-span-5 border border-line bg-surface rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-line flex items-center justify-between gap-2 bg-canvas/60">
                <span className="font-mono text-xs text-ink-secondary">Workspace preview</span>
                <span className="font-mono text-[11px] text-ink-muted">Illustrative layout</span>
              </div>
              <div className="p-5 space-y-5">
                <div>
                  <p className="font-mono text-[11px] text-ink-muted">Level 1 · Idea · No repo yet</p>
                  <p className="mt-1 text-base font-semibold text-ink">Local-first Field Sensor Logger</p>
                  <p className="mt-1 text-xs text-ink-secondary leading-relaxed">
                    Open specification seeking firmware and web visualization contributors before initializing the repository.
                  </p>
                </div>

                <div className="border-t border-line pt-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink font-medium">Draft binary packet specification</span>
                    <span className="font-mono text-accent shrink-0">in review</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-secondary">Define beginner CSV export task</span>
                    <span className="font-mono text-ink-muted shrink-0">open</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-secondary">Publish contribution guidelines</span>
                    <span className="font-mono text-ok shrink-0">completed</span>
                  </div>
                </div>

                <div className="border-t border-line pt-4 flex items-start gap-2.5 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-ink font-medium">Maintainer-approved record</p>
                    <p className="text-ink-muted mt-0.5">
                      Reviewed work stays distinct from self-reported entries and future GitHub-verified commits.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-14 grid grid-cols-1 md:grid-cols-5 border-t border-line">
            {PROGRESSION_STAGES.map((stage) => (
              <div
                key={stage.index}
                className="pt-6 pb-4 md:pr-6 border-b md:border-b-0 md:border-r last:border-r-0 border-line md:pl-5 first:md:pl-0"
              >
                <span className="font-mono text-xs text-accent tabular-nums">{stage.index}</span>
                <h3 className="mt-3 text-base font-semibold text-ink">{stage.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{stage.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3 — Find your people */}
      <section className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          <div className="lg:col-span-5">
            <p className="text-xs font-mono text-ink-muted mb-2">03. Find your people</p>
            <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">
              Build with complementary skills
            </h2>
            <p className="mt-4 text-sm md:text-[15px] leading-relaxed text-ink-secondary">
              Strong engineering teams rarely consist of identical generalists. Every project lists the roles, skills, and beginner-friendly entry points it genuinely needs.
            </p>
            <div className="mt-6">
              <LinkButton to="/discover" variant="secondary" size="md">
                Filter by technology &amp; role
              </LinkButton>
            </div>
          </div>

          <div className="lg:col-span-7 border-t border-line">
            {DISCIPLINE_ROWS.map((row) => (
              <div
                key={row.role}
                className="py-5 border-b border-line grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4"
              >
                <div className="sm:col-span-4 text-sm font-semibold text-ink">{row.role}</div>
                <div className="sm:col-span-5 text-sm text-ink-secondary">{row.brings}</div>
                <div className="sm:col-span-3 text-xs font-mono text-ink-muted sm:text-right">
                  {row.pairsWith}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 4 — Contributions that matter */}
      <section className="border-y border-line bg-canvas-subtle">
        <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-xs font-mono text-ink-muted mb-2">04. Contributions that matter</p>
            <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">
              Evidence-backed records, not arbitrary developer scores
            </h2>
            <p className="mt-4 text-sm md:text-[15px] leading-relaxed text-ink-secondary">
              Self-reported entries are never presented as independently verified. Every profile clearly distinguishes how each piece of work was confirmed.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="border border-line bg-surface rounded-lg p-6">
              <FileCheck2 className="w-5 h-5 text-ink-muted" aria-hidden="true" />
              <h3 className="mt-4 text-base font-semibold text-ink">Self-reported</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Logged directly by a contributor with a description and optional link to design notes, research, or documentation.
              </p>
              <p className="mt-4 font-mono text-xs text-ink-muted">Pending independent review</p>
            </div>

            <div className="border border-line bg-surface rounded-lg p-6">
              <CheckCircle2 className="w-5 h-5 text-accent" aria-hidden="true" />
              <h3 className="mt-4 text-base font-semibold text-ink">Maintainer-approved</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Confirmed by a different active project owner or maintainer after reviewing the work. Self-approval is blocked by the server.
              </p>
              <p className="mt-4 font-mono text-xs text-accent">Reviewed by team maintainer</p>
            </div>

            <div className="border border-line bg-surface rounded-lg p-6">
              <ShieldCheck className="w-5 h-5 text-ok" aria-hidden="true" />
              <h3 className="mt-4 text-base font-semibold text-ink">Automatically verified</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Reserved for merged pull requests and commits fetched directly from connected GitHub repositories once OAuth is configured.
              </p>
              <p className="mt-4 font-mono text-xs text-ink-muted">Requires GitHub integration</p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5 — Build in public */}
      <section className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-xs font-mono text-ink-muted mb-2">05. Build in public</p>
            <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-ink">
              Recent engineering notes and discussions
            </h2>
          </div>
          <Link
            to="/community"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:text-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            Open community feed
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {loading ? (
          <div className="border-t border-line py-6 space-y-4">
            {[1, 2, 3].map((i) => (
              <SkeletonRow key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : posts.length === 0 ? (
          <EmptyState
            title="No community posts yet"
            description="Share an engineering question, research note, or early project proposal to start the conversation."
            action={<LinkButton to="/community" variant="secondary">Open community</LinkButton>}
          />
        ) : (
          <div className="border-t border-line">
            {posts.map((post) => (
              <article
                key={post.id}
                className="py-6 border-b border-line grid grid-cols-1 md:grid-cols-12 gap-4 items-start"
              >
                <div className="md:col-span-3 text-xs text-ink-muted font-mono">
                  <span>{post.category.replaceAll('_', ' ')}</span>
                  <span className="mx-2">&middot;</span>
                  <span>{formatRelativeDate(post.createdAt)}</span>
                  {post.isDemo ? <div className="mt-1">Sample data</div> : null}
                </div>
                <div className="md:col-span-9">
                  <Link
                    to="/community"
                    className="text-base font-semibold text-ink hover:text-accent transition-colors"
                  >
                    {post.title}
                  </Link>
                  <p className="mt-1.5 text-sm text-ink-secondary line-clamp-2 max-w-3xl">
                    {post.content}
                  </p>
                  <div className="mt-3 text-xs text-ink-muted">
                    <Link to={`/u/${post.username}`} className="text-ink-secondary hover:text-ink">
                      {post.displayName}
                    </Link>
                    {post.projectName && post.projectSlug ? (
                      <>
                        <span className="mx-2">&middot;</span>
                        <Link to={`/projects/${post.projectSlug}`} className="hover:text-ink">
                          {post.projectName}
                        </Link>
                      </>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Section 6 — Final CTA */}
      <section className="border-t border-line bg-canvas-subtle">
        <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-20 lg:py-24 text-center">
          <h2 className="text-2xl md:text-4xl font-semibold tracking-tight text-ink max-w-2xl mx-auto [text-wrap:balance]">
            Your next project starts with a conversation.
          </h2>
          <p className="mt-4 text-sm md:text-base text-ink-secondary max-w-xl mx-auto">
            Publish an early concept, browse active projects looking for contributors, or join a technical discussion.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <LinkButton to="/register" variant="primary" size="lg">
              Join the platform
            </LinkButton>
            <LinkButton to="/discover" variant="secondary" size="lg">
              Explore projects
            </LinkButton>
          </div>
        </div>
      </section>
    </div>
  );
}
