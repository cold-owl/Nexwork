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
    <div className="border-y border-line py-10 text-left sm:flex sm:items-end sm:justify-between sm:gap-8">
      <div className="max-w-lg">
        <h3 className="font-display text-base font-medium tracking-[-0.01em] text-ink">{title}</h3>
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
      className={`animate-pulse bg-surface-hover/70 ${className}`}
    />
  );
}
