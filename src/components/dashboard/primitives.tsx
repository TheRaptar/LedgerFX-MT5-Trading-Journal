import React from 'react';
import type { Freshness } from '../../shared/insights.ts';

export function useChartTheme(isDark: boolean) {
  return {
    grid: isDark ? '#1e293b' : '#e2e8f0',
    tick: isDark ? '#94a3b8' : '#64748b',
    surface: isDark ? '#0f172a' : '#ffffff',
    border: isDark ? '#334155' : '#e2e8f0',
    text: isDark ? '#f1f5f9' : '#0f172a',
    tooltip: {
      backgroundColor: isDark ? '#0f172a' : '#ffffff',
      borderColor: isDark ? '#334155' : '#e2e8f0',
      borderRadius: '8px',
      fontSize: '12px',
      color: isDark ? '#f1f5f9' : '#0f172a',
    } as React.CSSProperties,
  };
}

export const COLORS = { win: '#16a34a', loss: '#dc2626', accent: '#2563eb', amber: '#d97706' } as const;

export function Card({
  title,
  subtitle,
  action,
  className = '',
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950"
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
              active
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function StatLine({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  tone?: 'win' | 'loss' | 'neutral';
  hint?: string;
}) {
  const color =
    tone === 'win'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'loss'
        ? 'text-red-700 dark:text-red-400'
        : 'text-slate-900 dark:text-slate-100';
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
      <span className="text-xs text-slate-500 dark:text-slate-400" title={hint}>
        {label}
      </span>
      <span className={`font-mono tabular-nums text-xs font-semibold text-right ${color}`}>{value}</span>
    </div>
  );
}

export function EmptyChart({ message }: { message: string }) {
  return (
    <div className="h-48 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 text-center px-6">
      {message}
    </div>
  );
}

const FRESH_STYLE: Record<Freshness, string> = {
  live: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  recent: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  stale: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  never: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function FreshnessChip({ name, level, label }: { name: string; level: Freshness; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-full border ${FRESH_STYLE[level]}`}
      title={`${name}: last data received ${label}`}
    >
      <span
        aria-hidden="true"
        className={`w-1.5 h-1.5 rounded-full ${
          level === 'live' ? 'bg-emerald-500' : level === 'recent' ? 'bg-amber-500' : level === 'stale' ? 'bg-red-500' : 'bg-slate-400'
        }`}
      />
      <span className="truncate max-w-[140px]">{name}</span>
      <span className="opacity-75">· {label}</span>
    </span>
  );
}
