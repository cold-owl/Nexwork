import type { ReactNode } from 'react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="border-t border-b border-[var(--sketch-outline)]/28 py-9 text-left sm:flex sm:items-end sm:justify-between sm:gap-8">
      <div className="max-w-lg">
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">
          Drafting Space
        </p>
        <h3 className="mt-1 font-display text-lg font-semibold tracking-[-0.015em] text-ink">{title}</h3>
        <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">{description}</p>
      </div>
      {action ? <div className="mt-4 sm:mt-0 shrink-0">{action}</div> : null}
    </div>
  );
}

export function SkeletonRow({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`border-b border-[var(--sketch-outline)]/18 bg-[var(--sketch-outline)]/[0.06] ${className}`}
    />
  );
}
