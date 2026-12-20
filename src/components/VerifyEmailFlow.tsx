import { useState } from 'react';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthShell } from './fx/AuthShell.tsx';

export function VerifyEmailFlow({ token, onExit, onSignInAgain }: {
  token: string; onExit: () => void; onSignInAgain: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [needSignIn, setNeedSignIn] = useState(false);
  const [invalid, setInvalid] = useState(!token);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    setError(null);
    setBusy(true);
    try {
      await api.verifyEmail(token);
      setVerified(true);
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 401 || status === 403) setNeedSignIn(true);
      else if (status === 400 || status === 404 || status === 410) setInvalid(true);
      else setError(err instanceof Error ? err.message : 'Could not verify your email. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell immersive ariaLabel="Email verification" recoveryFlow>
      {verified
        ? <CheckCircle2 className="mb-4 size-8 text-emerald-300" aria-hidden="true" />
        : <MailCheck className="mb-4 size-8 text-orchid-300" aria-hidden="true" />}
      <h1 className="font-display text-2xl font-semibold text-slate-50">{verified ? 'Email verified' : 'Verify your email'}</h1>
      <p role="status" className="mb-5 mt-1.5 text-sm leading-relaxed text-slate-400">
        {verified ? 'You can now use this address to recover your account.' :
          needSignIn ? 'Sign in to the account that requested this link, then try again.' :
          invalid ? 'This link has expired or is invalid. Return to your account to request a new one.' :
          'Confirm your email address so you can use it to recover your account.'}
      </p>
      {error && <p role="alert" className="mb-4 text-sm text-red-300">{error}</p>}
      {needSignIn && <button type="button" onClick={onSignInAgain} className="auth-recovery-primary w-full rounded-xl px-4 py-3 text-sm font-semibold">Sign in to the right account</button>}
      {!invalid && !verified && !needSignIn && (
        <button type="button" disabled={busy} onClick={verify} className="auth-recovery-primary w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60">
          {busy ? 'Verifying…' : 'Verify email'}
        </button>
      )}
      <button type="button" disabled={busy} onClick={onExit} className="mt-4 text-sm text-orchid-200 hover:underline">
        {verified ? 'Continue to my journal' : 'Back to my journal'}
      </button>
    </AuthShell>
  );
}


/** New email-only accounts must verify the address before creating or reading journal data. */
export function VerifyEmailPrompt({ email, onSignOut, onRefresh, emailEnabled }: {
  email: string; onSignOut: () => void; onRefresh: () => void; emailEnabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function resend() {
    setBusy(true); setError(''); setNotice('');
    try {
      await api.requestEmailVerification();
      setNotice('Check your inbox and spam folder for the verification link. If a link is already active, use that link.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a verification email.');
    } finally { setBusy(false); }
  }
  return (
    <AuthShell immersive ariaLabel="Verify your email" recoveryFlow>
      <MailCheck className="mb-4 size-8 text-orchid-300" aria-hidden="true" />
      <h1 className="font-display text-2xl font-semibold text-slate-50">Check your email</h1>
      <p className="mt-2 mb-5 text-sm text-slate-400">Verify {email} using the one-time link in your inbox before opening your journal.</p>
      {!emailEnabled && <p role="alert" className="mb-4 text-sm text-red-300">Email delivery is unavailable. Contact currencyfied@gmail.com for help.</p>}
      {notice && <p role="status" className="mb-4 text-sm text-slate-300">{notice}</p>}
      {error && <p role="alert" className="mb-4 text-sm text-red-300">{error}</p>}
      <button type="button" disabled={!emailEnabled || busy} onClick={() => void resend()} className="auth-recovery-primary w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60">
        {busy ? 'Requesting…' : 'Resend verification email'}
      </button>
      <div className="mt-4 flex justify-between gap-3 text-sm text-orchid-200">
        <button type="button" onClick={onRefresh} className="hover:underline">I verified my email</button>
        <button type="button" onClick={onSignOut} className="hover:underline">Sign out</button>
      </div>
    </AuthShell>
  );
}
