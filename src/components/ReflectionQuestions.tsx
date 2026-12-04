import React from 'react';
import { FEELINGS, REFLECTION_QUESTIONS, type ReflectionField, type ReflectionValues } from '../shared/reflection.ts';

const field =
  'w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';

const PLAN: Array<{ v: 'yes' | 'partly' | 'no'; label: string }> = [
  { v: 'yes', label: 'Yes' },
  { v: 'partly', label: 'Partly' },
  { v: 'no', label: 'No' },
];

interface Props {
  idPrefix: string;
  values: ReflectionValues;
  onChange: (patch: Partial<ReflectionValues>) => void;
  strategies: string[];
  autoFocusFirst?: boolean;
}

/** The post-trade questions as a form. Used in the trade drawer, the after-sync prompt and the Reflections page. */
export function ReflectionQuestions({ idPrefix, values, onChange, strategies, autoFocusFirst }: Props) {
  return (
    <div className="space-y-4">
      {REFLECTION_QUESTIONS.map((q, i) => {
        const id = `${idPrefix}-${q.id}`;
        const answered = String(values[q.id]).trim() !== '';
        return (
          <div key={q.id}>
            <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-sm font-medium text-slate-800 dark:text-slate-100 mb-1">
              <span>{q.label}</span>
              {answered && <span className="text-[11px] font-normal text-emerald-600 dark:text-emerald-400" aria-hidden="true">answered</span>}
            </label>
            {q.kind === 'text' && (
              <textarea id={id} rows={2} value={values[q.id]} onChange={(e) => onChange({ [q.id]: e.target.value } as Partial<ReflectionValues>)} placeholder={q.hint} autoFocus={autoFocusFirst && i === 0} className={field} maxLength={4000} />
            )}
            {q.kind === 'strategy' && (
              <>
                <input id={id} list={`${idPrefix}-strategies`} value={values.strategy} onChange={(e) => onChange({ strategy: e.target.value })} placeholder={q.hint} className={field} maxLength={120} />
                <datalist id={`${idPrefix}-strategies`}>{strategies.map((s) => <option key={s} value={s} />)}</datalist>
              </>
            )}
            {q.kind === 'plan' && (
              <div role="radiogroup" aria-labelledby={id} className="flex gap-2" id={id}>
                {PLAN.map((p) => (
                  <button
                    key={p.v}
                    type="button"
                    role="radio"
                    aria-checked={values.followedPlan === p.v}
                    onClick={() => onChange({ followedPlan: values.followedPlan === p.v ? '' : p.v })}
                    className={`px-4 py-1.5 text-xs font-medium rounded-md border ${values.followedPlan === p.v ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            {q.kind === 'feeling' && (
              <>
                <div className="flex flex-wrap gap-1.5 mb-2" aria-label="Quick feelings">
                  {FEELINGS.map((f) => {
                    const on = values.emotions.toLowerCase().includes(f.toLowerCase());
                    return (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          if (on) return;
                          onChange({ emotions: values.emotions.trim() ? `${values.emotions.trim()}, ${f}` : f });
                        }}
                        className={`px-2.5 py-1 text-[11px] rounded-full border ${on ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                      >
                        {f}
                      </button>
                    );
                  })}
                </div>
                <input id={id} value={values.emotions} onChange={(e) => onChange({ emotions: e.target.value })} placeholder={q.hint} className={field} maxLength={400} />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export type { ReflectionField };
