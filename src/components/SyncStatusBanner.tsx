import React from 'react';
import { m } from 'motion/react';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import type { MT5Account } from '../shared/types.ts';
import type { WakeStatus } from '../lib/api.ts';

interface Props {
  accounts: MT5Account[];
  wake: { status: WakeStatus; at: number } | null;
  tradeCounts: Record<string, number>;
  onOpenAccounts: () => void;
}

const STEPS = ['Queued', 'Logging in', 'Importing history', 'Connected'] as const;

function stepOf(a: MT5Account): number {
  if (a.syncState === 'connected') return 3;
  if (a.syncState === 'syncing') return 2;
  if (a.syncState === 'verifying') return a.lastAttemptUtc ? 1 : 0;
  return 0;
}

function wakeNote(w: Props['wake']): string | null {
  if (!w) return null;
  switch (w.status) {
    case 'dispatched': return 'The sync worker was started. This usually takes a minute or two.';
    case 'throttled': return 'A sync worker was started a moment ago, so this account will be picked up by it.';
    default:
      return 'The worker could not be started immediately. This account will sync at the next scheduled check, within the hour.';
  }
}

/** Live progress for managed accounts that are still being verified or imported. */
export function SyncStatusBanner({ accounts, wake, tradeCounts, onOpenAccounts }: Props) {
  const active = accounts.filter((a) => a.connectionType === 'managed' && (a.syncState === 'verifying' || a.syncState === 'syncing'));
  const failed = accounts.filter((a) => a.connectionType === 'managed' && a.syncState === 'failed' && (a.consecutiveFailures ?? 0) > 0);
  if (active.length === 0 && failed.length === 0) return null;
  const recentWake = wake && Date.now() - wake.at < 15 * 60_000 ? wake : null;

  return (
    <div className="border-b border-blue-200 dark:border-blue-900/60 bg-blue-50/80 dark:bg-blue-950/30" role="status" aria-live="polite" data-testid="sync-banner">
      <div className="px-4 lg:px-8 py-3 space-y-3">
        {active.map((a) => {
          const step = stepOf(a);
          return (
            <div key={a.id} className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 min-w-[10rem]">
                <LoaderCircle className="w-4 h-4 animate-spin text-blue-500" aria-hidden="true" />
                Syncing {a.friendlyName}
              </div>
              <ol className="flex flex-wrap items-center gap-2 text-[11px]" aria-label="Sync progress">
                {STEPS.map((label, i) => (
                  <li key={label} aria-current={i === step ? 'step' : undefined} className={`flex items-center gap-1.5 ${i < step ? 'text-emerald-600 dark:text-emerald-400' : i === step ? 'text-blue-700 dark:text-blue-300 font-semibold' : 'text-slate-400'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${i <= step ? 'bg-current' : 'bg-slate-300 dark:bg-slate-600'}`} />
                    {label}
                    {i < STEPS.length - 1 && <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">/</span>}
                  </li>
                ))}
              </ol>
              <span className="text-[11px] text-slate-500">{tradeCounts[a.id] ? `${tradeCounts[a.id]} trades imported so far` : 'No trades imported yet'}</span>
            </div>
          );
        })}
        {active.length > 0 && wakeNote(recentWake) && <p className="text-[11px] text-slate-600 dark:text-slate-300">{wakeNote(recentWake)}</p>}
        {failed.map((a) => (
          <m.div key={a.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
            <CircleAlert className="w-4 h-4" aria-hidden="true" />
            <span>{a.friendlyName} could not sync{a.syncErrorDetail ? `: ${a.syncErrorDetail}` : '.'}</span>
            <button type="button" onClick={onOpenAccounts} className="underline font-medium">Open Accounts</button>
          </m.div>
        ))}
      </div>
    </div>
  );
}
