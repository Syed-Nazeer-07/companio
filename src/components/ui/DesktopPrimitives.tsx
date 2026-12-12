import React from 'react';
import { Loader2 } from 'lucide-react';

export const PageHeader: React.FC<{
  title: string;
  description?: string;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[var(--studio-border)] pb-4">
    <div className="min-w-0">
      <h2 className="font-display text-2xl font-semibold tracking-tight text-[var(--studio-ink)]">
        {title}
      </h2>
      {description && (
        <p className="mt-1 text-sm text-[var(--studio-muted)] max-w-2xl">
          {description}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {actions}
      </div>
    )}
  </div>
);

export const SectionCard: React.FC<{
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}> = ({ title, description, icon, action, children, className = '', bodyClassName = '' }) => (
  <section
    className={`rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] shadow-[var(--studio-shadow)] ${className}`}
  >
    {(title || description || action) && (
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--studio-border)] px-5 py-3.5">
        <div className="flex items-start gap-2.5 min-w-0">
          {icon && (
            <span className="mt-0.5 shrink-0 text-[var(--studio-accent)]">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            {title && (
              <h3 className="text-sm font-semibold text-[var(--studio-ink)] leading-snug">
                {title}
              </h3>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-[var(--studio-muted)] leading-relaxed">
                {description}
              </p>
            )}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    )}
    <div className={`p-5 ${bodyClassName}`}>{children}</div>
  </section>
);

export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const STATUS_STYLES: Record<StatusTone, string> = {
  neutral: 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)] border-[var(--studio-border)]',
  accent: 'bg-[var(--studio-accent-soft)] text-[var(--studio-accent)] border-[var(--studio-accent-border)]',
  success: 'bg-[var(--studio-success-soft)] text-[var(--studio-success)] border-transparent',
  warning: 'bg-[var(--studio-warning-soft)] text-[var(--studio-warning)] border-transparent',
  danger: 'bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)] border-[var(--studio-vermilion-border)]'
};

export const StatusPill: React.FC<{
  tone?: StatusTone;
  children: React.ReactNode;
  className?: string;
}> = ({ tone = 'neutral', children, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight ${STATUS_STYLES[tone]} ${className}`}
  >
    {children}
  </span>
);

export const ActionButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'sm' | 'md';
    loading?: boolean;
  }
> = ({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}) => {
  const sizeClass = size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-xs';
  const variantClass =
    variant === 'primary'
      ? 'bg-[var(--studio-accent)] hover:bg-[var(--studio-accent-hover)] text-[var(--studio-accent-ink)] border-transparent font-semibold'
      : variant === 'danger'
        ? 'bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)] border-[var(--studio-vermilion-border)] hover:opacity-90 font-medium'
        : variant === 'ghost'
          ? 'bg-transparent text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)] border-transparent font-medium'
          : 'bg-[var(--studio-surface-2)] hover:bg-[var(--studio-surface-3)] text-[var(--studio-ink)] border-[var(--studio-border)] font-medium';

  return (
    <button
      type={rest.type || 'button'}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${variantClass} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
      {children}
    </button>
  );
};

export const FieldRow: React.FC<{
  label: string;
  description?: string;
  control: React.ReactNode;
  className?: string;
}> = ({ label, description, control, className = '' }) => (
  <div className={`flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between py-2.5 ${className}`}>
    <div className="min-w-0 pr-4">
      <div className="text-xs font-semibold text-[var(--studio-ink)]">{label}</div>
      {description && (
        <p className="mt-0.5 text-xs text-[var(--studio-muted)] leading-relaxed">
          {description}
        </p>
      )}
    </div>
    <div className="shrink-0">{control}</div>
  </div>
);

export const TabSkeleton: React.FC<{ label?: string }> = ({ label = 'Loading section…' }) => (
  <div className="space-y-4 py-2" aria-busy="true" aria-label={label}>
    <div className="h-8 w-56 rounded-lg bg-[var(--studio-surface-2)] animate-pulse" />
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="h-44 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] animate-pulse" />
      <div className="h-44 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] animate-pulse" />
    </div>
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="rounded-xl border border-dashed border-[var(--studio-border-strong)] bg-[var(--studio-surface-2)]/60 px-6 py-8 text-center">
    {icon && (
      <div className="mx-auto mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--studio-surface)] text-[var(--studio-muted)] border border-[var(--studio-border)]">
        {icon}
      </div>
    )}
    <div className="text-sm font-semibold text-[var(--studio-ink)]">{title}</div>
    {description && (
      <p className="mx-auto mt-1 max-w-md text-xs text-[var(--studio-muted)] leading-relaxed">
        {description}
      </p>
    )}
    {action && <div className="mt-3.5">{action}</div>}
  </div>
);
