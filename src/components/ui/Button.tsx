import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const variantClasses: Record<Variant, string> = {
  primary:
    'bg-accent-solid text-white hover:bg-accent-solid-hover border-2 border-[var(--sketch-outline)]/65 shadow-[0_2px_0_var(--sketch-shadow)] active:translate-y-[1px] active:shadow-none',
  secondary:
    'bg-transparent text-ink border-b-2 border-[var(--sketch-outline)]/45 hover:border-accent hover:text-accent rounded-none px-1',
  ghost:
    'bg-transparent text-ink-secondary hover:text-ink border border-transparent',
  danger:
    'bg-transparent text-danger border-b-2 border-danger/55 hover:border-danger rounded-none px-1',
};

const sizeClasses: Record<Size, string> = {
  sm: 'min-h-[34px] px-3 py-1.5 text-xs',
  md: 'min-h-[38px] px-4 py-2 text-sm',
  lg: 'min-h-[42px] px-5 py-2.5 text-sm',
};

export function buttonClasses(variant: Variant = 'primary', size: Size = 'md', extra = ''): string {
  return `inline-flex items-center justify-center gap-2 font-semibold rounded-[3px] tracking-[0.005em] transition-[transform,box-shadow,color,border-color,background-color] duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${extra}`;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
}) {
  return (
    <button
      type={type}
      className={buttonClasses(variant, size, className)}
      {...props}
    />
  );
}

export function LinkButton({
  to,
  variant = 'primary',
  size = 'md',
  className = '',
  children,
}: {
  to: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClasses(variant, size, className)}>
      {children}
    </Link>
  );
}
