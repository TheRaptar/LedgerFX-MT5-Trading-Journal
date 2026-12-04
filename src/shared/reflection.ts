import type { ClosedTrade, TradeJournalEntry } from './types.ts';

export type ReflectionField = 'rationale' | 'strategy' | 'entryConfirmation' | 'followedPlan' | 'emotions' | 'lessonsLearned' | 'mistakes';

export interface ReflectionQuestion {
  id: ReflectionField;
  label: string;
  hint: string;
  kind: 'text' | 'strategy' | 'plan' | 'feeling';
}

/** The post-trade questions, in the order they are asked. Answers live in the trade's journal entry. */
export const REFLECTION_QUESTIONS: ReflectionQuestion[] = [
  { id: 'rationale', label: 'Why did you enter this trade?', hint: 'The setup, structure or catalyst that made you click.', kind: 'text' },
  { id: 'strategy', label: 'What was your trading strategy?', hint: 'Pick a setup you use, or type your own.', kind: 'strategy' },
  { id: 'entryConfirmation', label: 'What was your entry confirmation?', hint: 'The signal, candle or level that confirmed it.', kind: 'text' },
  { id: 'followedPlan', label: 'Did you follow your trading plan?', hint: 'Be honest: this is only for you.', kind: 'plan' },
  { id: 'emotions', label: 'How were you feeling before entering?', hint: 'Calm, rushed, confident, revenge-trading…', kind: 'feeling' },
  { id: 'lessonsLearned', label: 'What did you learn from this trade?', hint: 'The one thing worth remembering next time.', kind: 'text' },
  { id: 'mistakes', label: 'What could you have done differently?', hint: 'Entry, size, stop, exit, patience…', kind: 'text' },
];

export const FEELINGS = ['Calm', 'Confident', 'Focused', 'Neutral', 'Anxious', 'Impatient', 'FOMO', 'Frustrated', 'Overconfident'];

export type ReflectionValues = Record<Exclude<ReflectionField, 'followedPlan'>, string> & { followedPlan: '' | 'yes' | 'partly' | 'no' };

export const emptyReflection = (): ReflectionValues => ({
  rationale: '', strategy: '', entryConfirmation: '', followedPlan: '', emotions: '', lessonsLearned: '', mistakes: '',
});

export function reflectionValuesOf(j: TradeJournalEntry | null | undefined): ReflectionValues {
  return {
    rationale: j?.rationale ?? '',
    strategy: j?.strategy ?? '',
    entryConfirmation: j?.entryConfirmation ?? '',
    followedPlan: j?.followedPlan ?? '',
    emotions: j?.emotions ?? '',
    lessonsLearned: j?.lessonsLearned ?? '',
    mistakes: j?.mistakes ?? '',
  };
}

export type ReflectionStatus = 'pending' | 'partial' | 'complete' | 'skipped';

export interface ReflectionProgress {
  answered: number;
  total: number;
  missing: ReflectionField[];
  status: ReflectionStatus;
}

export function reflectionProgress(j: TradeJournalEntry | null | undefined): ReflectionProgress {
  const v = reflectionValuesOf(j);
  const missing = REFLECTION_QUESTIONS.filter((q) => !String(v[q.id]).trim()).map((q) => q.id);
  const answered = REFLECTION_QUESTIONS.length - missing.length;
  const status: ReflectionStatus = missing.length === 0 ? 'complete' : answered > 0 ? 'partial' : j?.reflectionDismissed ? 'skipped' : 'pending';
  return { answered, total: REFLECTION_QUESTIONS.length, missing, status };
}

export const STATUS_LABEL: Record<ReflectionStatus, string> = {
  pending: 'Not answered',
  partial: 'In progress',
  complete: 'Reflected',
  skipped: 'Skipped',
};

/** Trades still waiting for answers (never started, or partly answered), newest close first. Skipped ones are excluded. */
export function pendingTrades(trades: ClosedTrade[]): ClosedTrade[] {
  return trades
    .filter((t) => {
      const s = reflectionProgress(t.journal).status;
      return s === 'pending' || s === 'partial';
    })
    .sort((a, b) => Date.parse(b.closeTimeUtc) - Date.parse(a.closeTimeUtc));
}

/**
 * Trades worth interrupting the user about: closed recently and not yet answered. A first import of years of
 * history must not open hundreds of prompts, so older trades only show up in the Reflections page.
 */
export function recentUnanswered(trades: ClosedTrade[], now = Date.now(), days = 14): ClosedTrade[] {
  const cutoff = now - days * 86_400_000;
  return pendingTrades(trades).filter((t) => Date.parse(t.closeTimeUtc) >= cutoff && reflectionProgress(t.journal).status === 'pending');
}
