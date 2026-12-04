import React, { useMemo, useState } from 'react';
import { CircleCheck, CircleDashed, ChevronDown, Search, PenLine } from 'lucide-react';
import type { ClosedTrade, UserSettings } from '../shared/types.ts';
import { formatCurrency } from '../shared/timeUtils.ts';
import { PageHeader } from '../components/fx/PageHeader.tsx';
import { REFLECTION_QUESTIONS, STATUS_LABEL, reflectionProgress, reflectionValuesOf, type ReflectionStatus } from '../shared/reflection.ts';

interface Props {
  closedTrades: ClosedTrade[];
  settings: UserSettings;
  /** Opens the trade drawer, where its questions can be viewed and completed. */
  onSelectTrade: (trade: ClosedTrade) => void;
  /** Starts the one-by-one question flow for everything still unanswered. */
  onStartQueue: () => void;
}

type Filter = 'todo' | 'done' | 'skipped' | 'all';
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'todo', label: 'To answer' },
  { key: 'done', label: 'Reflected' },
  { key: 'skipped', label: 'Skipped' },
  { key: 'all', label: 'All' },
];

const chip: Record<ReflectionStatus, string> = {
  pending: 'bg-amber-500/10 ring-amber-500/25 text-amber-700 dark:text-amber-300',
  partial: 'bg-blue-500/10 ring-blue-500/25 text-blue-700 dark:text-blue-300',
  complete: 'bg-emerald-500/10 ring-emerald-500/25 text-emerald-700 dark:text-emerald-300',
  skipped: 'bg-slate-500/10 ring-slate-500/25 text-slate-600 dark:text-slate-300',
};

export function ReflectionsView({ closedTrades, settings, onSelectTrade, onStartQueue }: Props) {
  const [filter, setFilter] = useState<Filter>('todo');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const rows = useMemo(
    () => closedTrades.map((t) => ({ t, p: reflectionProgress(t.journal) })).sort((a, b) => Date.parse(b.t.closeTimeUtc) - Date.parse(a.t.closeTimeUtc)),
    [closedTrades],
  );
  const counts = useMemo(() => {
    const c = { todo: 0, done: 0, skipped: 0, all: rows.length };
    for (const r of rows) {
      if (r.p.status === 'complete') c.done++;
      else if (r.p.status === 'skipped') c.skipped++;
      else c.todo++;
    }
    return c;
  }, [rows]);

  const shown = rows.filter(({ t, p }) => {
    if (filter === 'todo' && !(p.status === 'pending' || p.status === 'partial')) return false;
    if (filter === 'done' && p.status !== 'complete') return false;
    if (filter === 'skipped' && p.status !== 'skipped') return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      const j = t.journal;
      const hay = [t.symbol, String(t.positionId), j?.strategy, j?.rationale, j?.entryConfirmation, j?.emotions, j?.lessonsLearned, j?.mistakes, j?.notes, ...(j?.tags ?? [])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const pct = rows.length ? Math.round((counts.done / rows.length) * 100) : 0;
  const fmtDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trade Reflections"
        description="Answer a few questions about each trade while it is fresh. Unanswered ones wait here until you are ready."
      />

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-600 dark:text-slate-300">
          No trades yet. Once an MT5 account is synced, each trade appears here with its questions.
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-4 flex flex-wrap items-center gap-4">
            <div className="flex-1 min-w-[12rem]">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{counts.done} of {rows.length} trades reflected on <span className="text-slate-500 font-normal">({pct}%)</span></p>
              <div className="mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Reflection progress">
                <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-aqua-500 transition-[width] duration-500" style={{ width: `${pct}%` }} />
              </div>
            </div>
            {counts.todo > 0 && (
              <button type="button" onClick={onStartQueue} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white">
                <PenLine className="w-3.5 h-3.5" aria-hidden="true" /> Answer {Math.min(counts.todo, 10)} one by one
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label="Reflection filter" className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
              {FILTERS.map((f) => (
                <button key={f.key} role="tab" aria-selected={filter === f.key} type="button" onClick={() => setFilter(f.key)} className={`px-3 py-1.5 text-xs font-medium ${filter === f.key ? 'bg-blue-500 text-white' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
                  {f.label} <span className="opacity-70">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <div className="relative ml-auto">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search symbol, strategy, answers…" aria-label="Search reflections" className="pl-8 pr-3 py-1.5 text-xs w-64 max-w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100" />
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              {filter === 'todo' ? 'Nothing waiting. New trades will appear here after each sync.' : 'No trades match.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {shown.slice(0, 300).map(({ t, p }) => {
                const expanded = open === t.key;
                const v = reflectionValuesOf(t.journal);
                const win = t.netProfit >= 0;
                return (
                  <li key={t.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                      <div className="min-w-[10rem] flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          <span className={t.direction === 'BUY' ? 'text-blue-500' : 'text-amber-500'}>{t.direction}</span> {t.symbol}
                          <span className={`ml-2 font-mono text-xs ${win ? 'text-emerald-500' : 'text-rose-500'}`}>{formatCurrency(t.netProfit, settings, { signed: true, currencyOverride: t.accountCurrency })}</span>
                        </p>
                        <p className="text-[11px] text-slate-500">{t.accountName} · {fmtDate(t.closeTimeUtc)}{v.strategy ? ` · ${v.strategy}` : ''}</p>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full ring-1 ${chip[p.status]}`}>
                        {p.status === 'complete' ? <CircleCheck className="w-3 h-3" aria-hidden="true" /> : <CircleDashed className="w-3 h-3" aria-hidden="true" />}
                        {STATUS_LABEL[p.status]} · {p.answered}/{p.total}
                      </span>
                      {p.answered > 0 && (
                        <button type="button" onClick={() => setOpen(expanded ? null : t.key)} aria-expanded={expanded} className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:underline">
                          Answers <ChevronDown className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                        </button>
                      )}
                      <button type="button" onClick={() => onSelectTrade(t)} className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                        {p.status === 'complete' ? 'Open trade' : p.answered ? 'Continue' : 'Answer'}
                      </button>
                    </div>
                    {expanded && (
                      <dl className="px-3 pb-3 grid gap-2 sm:grid-cols-2 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
                        {REFLECTION_QUESTIONS.map((q) => {
                          const a = String(v[q.id]).trim();
                          return (
                            <div key={q.id} className={q.kind === 'text' ? 'sm:col-span-2' : ''}>
                              <dt className="text-slate-500">{q.label}</dt>
                              <dd className={`mt-0.5 whitespace-pre-wrap ${a ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 italic'}`}>{a ? (q.id === 'followedPlan' ? STATUS_PLAN[a] ?? a : a) : 'Not answered'}</dd>
                            </div>
                          );
                        })}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const STATUS_PLAN: Record<string, string> = { yes: 'Yes, I followed it', partly: 'Partly', no: 'No, I deviated' };
