import React, { useState } from 'react';
import { RefreshCw, Unplug, KeyRound, CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { MT5Account } from '../shared/types.ts';
import { describeSyncError, isSyncErrorCode } from '../shared/mt5Errors.ts';

interface Props {
  account: MT5Account;
  masterConsent?: { version: string; text: string };
  onPayload: (payload: unknown) => void;
}

const INTERVALS = [
  { m: 360, label: 'Every 6 hours' },
  { m: 720, label: 'Twice a day' },
  { m: 1440, label: 'Once a day' },
];

function when(iso?: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'unknown' : d.toLocaleString();
}

export function ManagedAccountPanel({ account, masterConsent, onPayload }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reconnect, setReconnect] = useState(false);
  const [pw, setPw] = useState('');
  const [type, setType] = useState<'investor' | 'master'>(account.passwordType ?? 'investor');
  const [consent, setConsent] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const state = account.syncState ?? 'idle';
  const code = account.syncErrorCode && isSyncErrorCode(account.syncErrorCode) ? account.syncErrorCode : null;
  const info = code ? describeSyncError(code, { passwordType: account.passwordType ?? undefined }) : null;
  const hasCreds = account.hasCredentials !== false && state !== 'disconnected';

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      onPayload(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  const badge =
    state === 'connected' ? { icon: <CircleCheck className="w-4 h-4" />, text: 'Connected', cls: 'px-3 py-1 rounded-full bg-emerald-500/10 ring-1 ring-emerald-500/25 text-emerald-700 dark:text-emerald-300' }
    : state === 'failed' ? { icon: <CircleAlert className="w-4 h-4" />, text: 'Needs attention', cls: 'px-3 py-1 rounded-full bg-rose-500/10 ring-1 ring-rose-500/25 text-rose-700 dark:text-rose-300' }
    : state === 'disconnected' ? { icon: <Unplug className="w-4 h-4" />, text: 'Disconnected', cls: 'px-3 py-1 rounded-full bg-slate-500/10 ring-1 ring-slate-500/25 text-slate-600 dark:text-slate-300' }
    : { icon: <Loader2 className="w-4 h-4 animate-spin" />, text: state === 'syncing' ? 'Syncing' : 'Verifying login', cls: 'px-3 py-1 rounded-full bg-blue-500/10 ring-1 ring-blue-500/25 text-blue-700 dark:text-blue-300' };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 p-4 space-y-3 text-xs" data-testid="managed-panel">
      {hasCreds && account.passwordType === 'investor' && account.credentialMode === 'stored' &&
        (account.liveSyncAvailable || account.liveSyncRequested) && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
          <div className="flex justify-between items-center gap-3">
            <div>
              <div className="font-semibold">Near-real-time sync</div>
              <div className="text-slate-500 dark:text-slate-400">
                {account.liveSyncState === 'active' ? 'Live session connected' :
                  account.liveSyncState === 'starting' ? 'Connecting to MT5' :
                  account.liveSyncRequested ? 'Waiting for server capacity or reconnect' : 'Off · scheduled sync continues'}
              </div>
            </div>
            <button type="button" disabled={busy !== null} className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 font-medium"
              onClick={() => run('live', () => api.setLiveSync(account.id, !account.liveSyncRequested))}>
              {account.liveSyncRequested ? 'Turn off' : 'Enable'}
            </button>
          </div>
          <p className="text-slate-500 dark:text-slate-400">Read-only, server-managed MT5. No download needed. Scheduled sync is retained if a live slot is unavailable.</p>
          {account.liveSyncLastImportUtc && <p>Last live import: {when(account.liveSyncLastImportUtc)}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 font-medium text-sm ${badge.cls}`} data-testid="sync-state">{badge.icon}{badge.text}</span>
        <span className="text-slate-500 dark:text-slate-400">
          {account.passwordType === 'master' ? 'Master password' : 'Investor password'}
          {account.credentialMode === 'once' ? ' · deleted after first import' : ''}
        </span>
      </div>

      {state === 'verifying' && <p className="text-slate-600 dark:text-slate-300">CurrencyFied is checking the login with the broker. This usually takes a few minutes.</p>}

      {info && state === 'failed' && (
        <div role="alert" className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 space-y-2" data-testid="sync-error">
          <p className="font-medium text-red-800 dark:text-red-300">{info.title}</p>
          <p className="text-red-900/90 dark:text-red-200/90 leading-relaxed">{info.cause}</p>
          <ul className="list-disc pl-4 space-y-0.5 text-red-900/90 dark:text-red-200/90">{info.fixes.map((f) => <li key={f}>{f}</li>)}</ul>
          {account.syncErrorDetail && <p className="font-mono text-[11px] text-red-800/80 dark:text-red-300/80 break-words">{account.syncErrorDetail}</p>}
        </div>
      )}

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div><dt className="text-slate-500 dark:text-slate-400">Last synced</dt><dd className="mt-0.5 text-slate-900 dark:text-slate-100">{when(account.lastSyncUtc)}</dd></div>
        <div><dt className="text-slate-500 dark:text-slate-400">Next sync</dt><dd className="mt-0.5 text-slate-900 dark:text-slate-100">{hasCreds && account.credentialMode !== 'once' ? when(account.nextSyncDueUtc) : '–'}</dd></div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400"><label htmlFor={`int-${account.id}`}>Sync schedule</label></dt>
          <dd className="mt-0.5">
            <select id={`int-${account.id}`} disabled={!hasCreds || busy !== null} value={account.syncIntervalMinutes ?? 720}
              onChange={(e) => run('interval', () => api.setSyncInterval(account.id, Number(e.target.value)))}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
              {INTERVALS.map((i) => <option key={i.m} value={i.m}>{i.label}</option>)}
            </select>
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-2">
        {hasCreds && (
          <button type="button" disabled={busy !== null} onClick={() => run('sync', () => api.syncNow(account.id))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60">
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} aria-hidden="true" />Sync now
          </button>
        )}
        <button type="button" onClick={() => setReconnect((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-900">
          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />{hasCreds ? 'Change password' : 'Reconnect'}
        </button>
        {hasCreds && (
          confirmDisconnect ? (
            <span className="inline-flex items-center gap-2">
              <span className="text-slate-600 dark:text-slate-300">Delete the stored password? Your history stays.</span>
              <button type="button" disabled={busy !== null} onClick={() => { setConfirmDisconnect(false); void run('disconnect', () => api.disconnectAccount(account.id)); }} className="px-3 py-1.5 rounded-md bg-red-600 text-white">Disconnect</button>
              <button type="button" onClick={() => setConfirmDisconnect(false)} className="px-2 py-1.5 text-slate-600 dark:text-slate-300">Keep</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmDisconnect(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-900">
              <Unplug className="w-3.5 h-3.5" aria-hidden="true" />Disconnect
            </button>
          )
        )}
      </div>

      {reconnect && (
        <form className="space-y-2 pt-1" onSubmit={(e) => {
          e.preventDefault();
          if (type === 'master' && !consent) { setError('Tick the consent box to store a Master password.'); return; }
          void run('creds', async () => { const r = await api.saveCredentials(account.id, { password: pw, passwordType: type, mode: type === 'master' && !consent ? 'once' : 'stored', masterConsent: type === 'master' ? consent : undefined }); setPw(''); setReconnect(false); return r; });
        }}>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5"><input type="radio" checked={type === 'investor'} onChange={() => setType('investor')} />Investor</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={type === 'master'} onChange={() => setType('master')} />Master</label>
          </div>
          {type === 'master' && (
            <label className="flex items-start gap-2 text-amber-900 dark:text-amber-200">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
              <span>{masterConsent?.text ?? 'A Master password can trade. I allow CurrencyFied to store it encrypted.'}</span>
            </label>
          )}
          <div className="flex gap-2">
            <input type="password" autoComplete="off" aria-label="New MT5 password" value={pw} onChange={(e) => setPw(e.target.value)} required className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
            <button type="submit" disabled={busy !== null} className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-60">Save and verify</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}

