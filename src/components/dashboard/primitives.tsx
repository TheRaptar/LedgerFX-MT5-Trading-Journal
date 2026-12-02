import React from 'react';
import type { Freshness } from '../../shared/insights.ts';

export function useChartTheme(isDark: boolean) {
  return {
    grid: isDark ? 'rgba(140,160,230,0.12)' : 'rgba(30,50,120,0.09)',
    tick: isDark ? '#8f9bb3' : '#667290',
    surface: isDark ? '#0f1628' : '#ffffff',
    border: isDark ? '#1c2542' : '#dce2ee',
    text: isDark ? '#eaeef6' : '#0f1628',
    tooltip: {
      backgroundColor: isDark ? 'rgba(12,18,36,0.92)' : 'rgba(255,255,255,0.94)',
      borderColor: isDark ? 'rgba(140,160,230,0.25)' : 'rgba(30,50,120,0.14)',
      borderRadius: '12px',
      fontSize: '12px',
      color: isDark ? '#eaeef6' : '#0f1628',
      boxShadow: '0 12px 30px -12px rgba(10,20,60,0.45)',
      backdropFilter: 'blur(8px)',
    } as React.CSSProperties,
  };
}

export const COLORS = { win: '#10b981', loss: '#f43f5e', accent: '#4a6efb', amber: '#f59e0b', aqua: '#19bfdc' } as const;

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
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 mb-5">
        <div className="min-w-0">
          <h2 className="font-display text-[15px] font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <span aria-hidden="true" className="inline-block w-1 h-4 rounded-full bg-gradient-to-b from-blue-500 to-aqua-500" />
            {title}
          </h2>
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
      className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700/70 p-0.5 bg-slate-100/70 dark:bg-slate-950/60"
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
            className={`px-3 py-1 text-[11px] font-medium rounded-[10px] transition-all ${
              active
                ? 'bg-white dark:bg-blue-500/20 text-slate-900 dark:text-blue-100 shadow-sm ring-1 ring-slate-900/5 dark:ring-blue-400/30'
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
          level === 'live' ? 'lfx-pulse-dot text-emerald-500 bg-emerald-500' : level === 'recent' ? 'bg-amber-500' : level === 'stale' ? 'bg-red-500' : 'bg-slate-400'
        }`}
      />
      <span className="truncate max-w-[140px]">{name}</span>
      <span className="opacity-75">· {label}</span>
    </span>
  );
}
