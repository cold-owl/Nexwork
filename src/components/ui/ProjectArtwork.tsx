import { useState } from 'react';
import { Code2, Cpu, Layers, Compass, Wrench } from 'lucide-react';
import type { ProjectCategory } from '../../types/domain';
import { isSafeHttpUrl } from '../../lib/validation';

function isSafeImageSrc(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  return isSafeHttpUrl(trimmed);
}

function CategoryGlyph({ category }: { category: ProjectCategory }) {
  const cls = 'w-5 h-5 text-ink-muted';
  switch (category) {
    case 'Hardware':
    case 'Robotics':
      return <Cpu className={cls} />;
    case 'Research':
      return <Compass className={cls} />;
    case 'Developer tools':
      return <Wrench className={cls} />;
    case 'Game development':
      return <Layers className={cls} />;
    default:
      return <Code2 className={cls} />;
  }
}

/**
 * Resilient project artwork container: displays generated asset when available
 * and falls back cleanly to a bespoke architectural SVG schematic if missing or errored.
 */
export function ProjectArtwork({
  bannerUrl,
  name,
  category,
  className = 'aspect-[16/9]',
}: {
  bannerUrl: string | null;
  name: string;
  category: ProjectCategory;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (bannerUrl && isSafeImageSrc(bannerUrl) && !failed) {
    return (
      <div className={`relative overflow-hidden bg-canvas-subtle ${className}`}>
        <img
          src={bannerUrl}
          alt={`${name} visual preview`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-canvas/55 via-transparent to-transparent pointer-events-none" />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-canvas-subtle border-b border-line flex items-center justify-center ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 400 225"
        className="w-full h-full opacity-45"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <pattern id={`grid-${category.replace(/\s+/g, '-')}`} width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" strokeWidth="0.6" className="text-line-strong" />
          </pattern>
        </defs>
        <rect width="400" height="225" fill={`url(#grid-${category.replace(/\s+/g, '-')})`} />
        <line x1="72" y1="150" x2="200" y2="68" stroke="currentColor" strokeWidth="1" className="text-accent" />
        <line x1="200" y1="68" x2="328" y2="140" stroke="currentColor" strokeWidth="1" className="text-line-strong" />
        <line x1="72" y1="150" x2="328" y2="140" stroke="currentColor" strokeWidth="0.8" strokeDasharray="4 4" className="text-ink-muted" />
        <circle cx="72" cy="150" r="3.5" fill="currentColor" className="text-ink-muted" />
        <circle cx="200" cy="68" r="4.5" fill="currentColor" className="text-accent" />
        <circle cx="328" cy="140" r="3.5" fill="currentColor" className="text-ink-secondary" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
        <CategoryGlyph category={category} />
        <span className="font-mono text-[11px] text-ink-muted tracking-tight">
          {category}
        </span>
      </div>
    </div>
  );
}
