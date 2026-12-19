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
          invalid ? 'This link has expired or is invalid. You can request a new one in Settings.' :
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
