import React, { useEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import { X, ArrowRight } from 'lucide-react';
import type { ClosedTrade, TradeJournalEntry, UserSettings } from '../shared/types.ts';
import { formatCurrency } from '../shared/timeUtils.ts';
import { ReflectionQuestions } from './ReflectionQuestions.tsx';
import { reflectionProgress, reflectionValuesOf, type ReflectionValues } from '../shared/reflection.ts';

interface Props {
  trades: ClosedTrade[];
  /** How many more unanswered trades exist beyond this queue. */
  moreCount: number;
  settings: UserSettings;
  strategies: string[];
  onSave: (trade: ClosedTrade, values: ReflectionValues, dismissed: boolean) => Promise<void>;
  onClose: () => void;
  onOpenReflections: () => void;
}

/** Shown after new trades are synced: one question set per trade, answerable now or later. */
export function ReflectionPrompt({ trades, moreCount, settings, strategies, onSave, onClose, onOpenReflections }: Props) {
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<ReflectionValues>(reflectionValuesOf(trades[0]?.journal));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef<Set<string>>(new Set());
  const trade = trades[index];

  useEffect(() => {
    setValues(reflectionValuesOf(trades[index]?.journal));
    setError(null);
  }, [index, trades]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!trade) return null;
  const last = index >= trades.length - 1;
  const next = () => (last ? onClose() : setIndex((i) => i + 1));
  const hasAny = reflectionProgress({ ...(trade.journal ?? ({} as TradeJournalEntry)), ...values } as TradeJournalEntry).answered > 0;

  async function save(dismissed: boolean) {
    setSaving(true);
    setError(null);
    try {
      await onSave(trade, values, dismissed);
      done.current.add(trade.key);
      next();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const win = trade.netProfit >= 0;
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(trade.closeTimeUtc));

  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="reflect-title">
      <m.div initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.3 }} className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 p-4 sm:p-5 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="reflect-title" className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
              {trades.length === 1 ? 'A new trade was synced' : `${trades.length} new trades were synced`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Trade {index + 1} of {trades.length}. Answer now, or come back later from Reflections.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Remind me later" className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <span className={trade.direction === 'BUY' ? 'text-blue-500' : 'text-amber-500'}>{trade.direction}</span> {trade.symbol}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{trade.accountName} · closed {when}</p>
            </div>
            <p className={`font-mono text-sm font-semibold ${win ? 'text-emerald-500' : 'text-rose-500'}`}>{formatCurrency(trade.netProfit, settings, { signed: true, currencyOverride: trade.accountCurrency })}</p>
          </div>

          <ReflectionQuestions idPrefix={`prompt-${trade.key}`} values={values} onChange={(p) => setValues((v) => ({ ...v, ...p }))} strategies={strategies} autoFocusFirst />
          {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
        </div>

        <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 p-4 sm:p-5 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800">
          <div className="flex gap-1">
            <button type="button" disabled={saving} onClick={next} className="px-3 py-2 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Later</button>
            <button type="button" disabled={saving} onClick={() => void save(true)} className="px-3 py-2 text-xs font-medium rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Stop asking about this trade">Skip this trade</button>
          </div>
          <div className="flex items-center gap-2">
            {(moreCount > 0 || trades.length > 1) && (
              <button type="button" onClick={onOpenReflections} className="px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                {moreCount > 0 ? `All reflections (+${moreCount})` : 'All reflections'}
              </button>
            )}
            <button type="button" disabled={saving || !hasAny} onClick={() => void save(false)} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50">
              {saving ? 'Saving…' : last ? 'Save' : 'Save and next'} {!last && <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </m.div>
    </m.div>
  );
}
