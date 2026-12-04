import React, { useMemo, useState } from 'react';
import { ShieldCheck, X, Eye, EyeOff, Info } from 'lucide-react';
import { api, type PasswordType } from '../lib/api.ts';
import { detectServer, searchServers } from '../shared/mt5Servers.ts';

interface Props {
  masterConsent?: { version: string; text: string };
  onClose: () => void;
  /** Opens the CSV / collector form for accounts that cannot use managed sync. */
  onUseManual?: () => void;
  onConnected: (payload: unknown, accountId: string) => void;
}

const field =
  'w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';
const lbl = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1';

export function ConnectMt5Wizard({ masterConsent, onClose, onConnected, onUseManual }: Props) {
  const [login, setLogin] = useState('');
  const [server, setServer] = useState('');
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'live' | 'demo'>('live');
  const [passwordType, setPasswordType] = useState<PasswordType>('investor');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [once, setOnce] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const detection = useMemo(() => detectServer(server), [server]);
  const suggestions = useMemo(() => (server.trim().length >= 2 ? searchServers(server).slice(0, 6) : []), [server]);
  const showSuggestions = suggestions.length > 0 && !suggestions.some((s) => s.server.toLowerCase() === server.trim().toLowerCase());
  const isMaster = passwordType === 'master';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{3,12}$/.test(login.trim())) return setError('The MT5 login is the account number: digits only.');
    if (server.trim().length < 2) return setError('Enter the server name exactly as your broker shows it.');
    if (!password) return setError('Enter the password.');
    if (isMaster && !consent) return setError('Tick the box to confirm you understand how a Master password is handled, or switch to the Investor password.');
    setBusy(true);
    try {
      const res = await api.connectAccount({
        accountLogin: login.trim(),
        brokerServer: server.trim(),
        friendlyName: name.trim() || undefined,
        environment,
        password,
        passwordType,
        mode: isMaster && !consent ? 'once' : once ? 'once' : 'stored',
        masterConsent: isMaster ? consent : undefined,
      });
      setPassword('');
      onConnected(res, res.accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect this account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Connect an MT5 account"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">Connect an MT5 account</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl leading-relaxed">
            CurrencyFied logs in for you, reads your trade history and keeps it up to date. It only reads: it never places, changes or closes trades.
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="mt5-login" className={lbl}>MT5 login number</label>
          <input id="mt5-login" inputMode="numeric" autoComplete="off" value={login} onChange={(e) => setLogin(e.target.value)} className={`${field} font-mono`} placeholder="12345678" required />
        </div>
        <div className="relative">
          <label htmlFor="mt5-server" className={lbl}>Server</label>
          <input id="mt5-server" autoComplete="off" value={server} onChange={(e) => setServer(e.target.value)} className={`${field} font-mono`} placeholder="Start typing a broker or prop firm" required />
          {showSuggestions && (
            <ul role="listbox" aria-label="Matching servers" className="absolute z-10 left-0 right-0 mt-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
              {suggestions.map((s) => (
                <li key={s.server}>
                  <button type="button" role="option" aria-selected={false} onClick={() => setServer(s.server.replace(/ \(enter your exact server name\)$/, ''))} className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800">
                    <span className="font-mono text-slate-900 dark:text-slate-100">{s.server}</span>
                    <span className="text-slate-500 dark:text-slate-400"> · {s.firm}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {detection.guidance.length > 0 && (
        <div className="flex gap-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2.5" data-testid="server-guidance">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" aria-hidden="true" />
          <div className="space-y-1">
            {detection.profile && <p className="font-medium text-slate-800 dark:text-slate-100">Detected: {detection.profile.firm}</p>}
            {detection.guidance.map((g) => <p key={g}>{g}</p>)}
          </div>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="mt5-name" className={lbl}>Name (optional)</label>
          <input id="mt5-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={field} placeholder="Funded 100k" />
        </div>
        <div>
          <label htmlFor="mt5-env" className={lbl}>Account type</label>
          <select id="mt5-env" value={environment} onChange={(e) => setEnvironment(e.target.value as 'live' | 'demo')} className={field}>
            <option value="live">Live or funded</option>
            <option value="demo">Demo</option>
          </select>
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className={lbl}>Which password are you entering?</legend>
        <label className="flex items-start gap-2 text-sm text-slate-800 dark:text-slate-200">
          <input type="radio" name="pwtype" checked={!isMaster} onChange={() => setPasswordType('investor')} className="mt-1" />
          <span><strong className="font-medium">Investor password</strong> (recommended). Read-only, so it cannot trade even if it leaks.</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-800 dark:text-slate-200">
          <input type="radio" name="pwtype" checked={isMaster} onChange={() => setPasswordType('master')} className="mt-1" />
          <span><strong className="font-medium">Master (trading) password</strong>. Only if your broker issues no Investor password.</span>
        </label>
      </fieldset>

      {isMaster && (
        <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-3 space-y-2 text-xs text-amber-900 dark:text-amber-200" data-testid="master-consent">
          <p className="leading-relaxed">{masterConsent?.text ?? 'A Master password can place trades. CurrencyFied only reads history, but whoever holds this password could trade the account.'}</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
            <span>I understand, and I allow CurrencyFied to store this Master password encrypted to keep syncing. Without this box CurrencyFied uses it once and deletes it.</span>
          </label>
        </div>
      )}

      <div>
        <label htmlFor="mt5-pw" className={lbl}>{isMaster ? 'Master password' : 'Investor password'}</label>
        <div className="relative">
          <input id="mt5-pw" type={showPw ? 'text' : 'password'} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} pr-10`} required />
          <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500">
            {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!isMaster && (
        <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} className="mt-0.5" />
          <span>Import once, then delete the password. History will not update automatically afterwards.</span>
        </label>
      )}

      {error && <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-3 py-2.5">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          Encrypted before it is stored. You can disconnect and delete it at any time.
          {onUseManual && (
            <button type="button" onClick={onUseManual} className="ml-2 underline text-blue-700 dark:text-blue-300">Use CSV or the collector instead</button>
          )}
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200">Cancel</button>
          <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-60">
            {busy ? 'Connecting...' : 'Connect account'}
          </button>
        </div>
      </div>
    </form>
  );
}
