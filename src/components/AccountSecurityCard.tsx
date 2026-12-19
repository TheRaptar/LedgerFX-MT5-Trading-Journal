import React, { useState } from 'react';
import { api } from '../lib/api.ts';

interface Props {
  user: { email: string; displayName: string; emailVerified?: boolean };
  /** Called after the session ends (password change signs every device out; deletion removes the account). */
  onSignedOut: () => void;
}

const input =
  'w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';

export function AccountSecurityCard({ user, onSignedOut }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePw, setDeletePw] = useState('');

  async function requestVerification() {
    setMsg(null);
    setBusy(true);
    try {
      await api.requestEmailVerification();
      setMsg({ kind: 'ok', text: 'Check your inbox for a verification link. If you already requested one, the earlier link may still be valid.' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not request a verification link.' });
    } finally {
      setBusy(false);
    }
  }

  async function change(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      await api.changePassword(current, next);
      setMsg({ kind: 'ok', text: 'Password changed. Sign in again with the new password.' });
      window.setTimeout(onSignedOut, 1200);
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not change the password.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      await api.deleteAccount(deletePw);
      onSignedOut();
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not delete the account.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="acct-sec" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
      <div>
        <h2 id="acct-sec" className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">Your account</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Signed in as <span className="font-medium text-slate-700 dark:text-slate-200">{user.displayName}</span> ({user.email}).</p>
      </div>

      {user.emailVerified === false && (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">Verify your email to enable email password recovery.</p>
          <button type="button" disabled={busy} onClick={() => void requestVerification()} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 disabled:opacity-60">Send verification link</button>
        </div>
      )}
      {user.emailVerified === true && <p className="text-xs text-slate-500 dark:text-slate-400">Email verified for password recovery.</p>}

      <p className="text-xs text-slate-500 dark:text-slate-400">Signed up with Google or Apple? You can set a CurrencyFied password from “Forgot password?” after signing out.</p>
      <form onSubmit={change} className="grid sm:grid-cols-2 gap-3 items-end">
        <div>
          <label htmlFor="cur-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Current password</label>
          <input id="cur-pw" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} required />
        </div>
        <div>
          <label htmlFor="new-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">New password (10+ characters)</label>
          <input id="new-pw" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} className={input} required />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60">Change password</button>
        </div>
      </form>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">Delete my account</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">Permanently deletes your trades, journal, screenshots and every stored MT5 password. This cannot be undone.</p>
        {confirmDelete ? (
          <form onSubmit={remove} className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[12rem]">
              <label htmlFor="del-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Enter your password to confirm</label>
              <input id="del-pw" type="password" autoComplete="current-password" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} className={input} required />
            </div>
            <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium rounded-md bg-red-600 hover:bg-red-700 text-white disabled:opacity-60">Delete everything</button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="px-3 py-2 text-xs text-slate-600 dark:text-slate-300">Cancel</button>
          </form>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="px-4 py-2 text-xs font-medium rounded-md border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40">Delete my account</button>
        )}
      </div>

      {msg && <p role={msg.kind === 'err' ? 'alert' : 'status'} className={`text-xs ${msg.kind === 'err' ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{msg.text}</p>}
    </section>
  );
}
