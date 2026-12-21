import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthShell } from './fx/AuthShell.tsx';

type RecoveryStep = 'forgot' | 'inbox' | 'reset' | 'complete' | 'invalid';

const inputClassName =
  'w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-[15px] leading-6 text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500';
const labelClassName = 'mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200';
const primaryButtonClassName = 'auth-recovery-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-colors disabled:opacity-60';
const linkClassName = 'inline-flex items-center justify-center gap-2 text-sm text-slate-300 transition-colors hover:text-orchid-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orchid-300';

export type EmailAuthLink = { kind: 'reset' | 'verify'; token: string };

export function readEmailAuthLink(): EmailAuthLink | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  const param = url.hash.startsWith('#reset=') ? 'reset' : url.hash.startsWith('#verify-email=') ? 'verify-email' : null;
  if (!param) return null;
  const token = new URLSearchParams(url.hash.slice(1)).get(param) ?? '';
  url.hash = '';
  window.history.replaceState(window.history.state, '', url);
  return { kind: param === 'reset' ? 'reset' : 'verify', token };
}

// Capture once before rendering so StrictMode does not consume the link during a provisional render.
export let initialEmailAuthLink = readEmailAuthLink();
export function forgetInitialEmailAuthLink() { initialEmailAuthLink = null; }

type PasswordRecoveryProps = {
  emailEnabled: boolean;
  resetToken?: string;
  onBackToSignIn: () => void;
  onResetComplete?: () => void;
  onUseRecoveryCode?: () => void;
};

export function PasswordRecoveryFlow({ emailEnabled, resetToken, onBackToSignIn, onResetComplete = onBackToSignIn, onUseRecoveryCode }: PasswordRecoveryProps) {
  const [token, setToken] = useState(resetToken);
  const [step, setStep] = useState<RecoveryStep>(resetToken === undefined ? 'forgot' : resetToken ? 'reset' : 'invalid');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function changeStep(next: RecoveryStep) {
    setError(null);
    setStep(next);
  }

  async function requestResetLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !emailEnabled) return;
    setError(null);
    setBusy(true);
    try {
      await api.forgotPassword(email.trim());
      changeStep('inbox');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a reset link. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submitNewPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token) return;
    if (newPassword.length < 10 || newPassword.length > 128) {
      setError('Use a password of 10 to 128 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setError(null);
    setBusy(true);
    try {
      await api.resetPassword(token, newPassword);
      setToken(undefined);
      setNewPassword('');
      setConfirmPassword('');
      changeStep('complete');
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 400 || status === 401 || status === 404 || status === 410) {
        setToken(undefined);
        setNewPassword('');
        setConfirmPassword('');
        changeStep('invalid');
      } else {
        setError(err instanceof Error ? err.message : 'Could not reset your password. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell immersive ariaLabel="Password recovery" recoveryFlow>
      <div>
        {step === 'forgot' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Reset your password</h1>
            <p className="mb-5 mt-1.5 text-sm leading-relaxed text-slate-400">
              {emailEnabled ? 'Enter your email address to request a reset link.' : onUseRecoveryCode ? 'Email reset is currently unavailable. Existing accounts can use their saved recovery code.' : 'Email reset is currently unavailable. Contact currencyfied@gmail.com for help.'}
            </p>
            {emailEnabled && (
              <form onSubmit={requestResetLink} className="flex flex-col gap-4">
                <div>
                  <label htmlFor="recovery-email" className={labelClassName}>Email address</label>
                  <input id="recovery-email" type="email" value={email}
                    onChange={(event) => { setEmail(event.target.value); setError(null); }}
                    autoComplete="email" required maxLength={254} className={inputClassName}
                    placeholder="you@example.com" />
                </div>
                <button type="submit" className={primaryButtonClassName} disabled={busy}>
                  {busy ? 'Requesting…' : 'Send reset link'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            )}
          </>
        )}

        {step === 'inbox' && (
          <>
            <CheckCircle2 className="mb-4 size-8 text-emerald-300" aria-hidden="true" />
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Check your inbox</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400" role="status">
              If this address is registered, check your inbox and spam folder for a reset link or instructions to verify your email first.
              Reset links expire after 20 minutes. If you’ve requested three emails in an hour, wait an hour before trying again.
            </p>
            <button type="button" className={`${linkClassName} mt-4`} onClick={() => changeStep('forgot')}>Try another address</button>
          </>
        )}

        {step === 'reset' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Choose a new password</h1>
            <p className="mb-5 mt-1.5 text-sm leading-relaxed text-slate-400">Use 10 to 128 characters. Resetting your password signs out your other sessions.</p>
            <form onSubmit={submitNewPassword} className="space-y-4">
              {([
                ['recovery-new', 'New password', newPassword, setNewPassword, showNewPassword, setShowNewPassword],
                ['recovery-confirm', 'Confirm new password', confirmPassword, setConfirmPassword, showConfirmPassword, setShowConfirmPassword],
              ] as const).map(([id, label, value, setValue, visible, setVisible]) => (
                <div key={id}>
                  <label htmlFor={id} className={labelClassName}>{label}</label>
                  <div className="relative">
                    <input id={id} type={visible ? 'text' : 'password'} value={value} autoComplete="new-password"
                      onChange={(event) => { setValue(event.target.value); setError(null); }} required minLength={10} maxLength={128}
                      className={`${inputClassName} pr-11`} />
                    <button type="button" onClick={() => setVisible(!visible)} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-100">
                      {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              ))}
              <button type="submit" className={primaryButtonClassName} disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button>
            </form>
          </>
        )}

        {step === 'invalid' && (
          <>
            <AlertCircle className="mb-4 size-8 text-orchid-300" aria-hidden="true" />
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">This reset link isn’t valid</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">It may have expired or already been used.</p>
            {emailEnabled && <button type="button" className={`${primaryButtonClassName} mt-5`} onClick={() => changeStep('forgot')}>Request a new reset link</button>}
          </>
        )}

        {step === 'complete' && (
          <>
            <h1 className="mb-4 font-display text-2xl font-semibold text-slate-50">Password changed</h1>
            <p className="mb-5 text-sm text-slate-400">Your password has been updated. Sign in with your new password.</p>
            <button type="button" className={primaryButtonClassName} onClick={onResetComplete}>Back to sign in</button>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-red-400/25 bg-red-400/10 px-3.5 py-3 text-sm text-red-200">{error}</p>
        )}
        {step !== 'complete' && (
          <div className="mt-5 flex flex-col items-center gap-3">
            <button type="button" className={linkClassName} onClick={onBackToSignIn} disabled={busy}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to sign in
            </button>
            {step !== 'reset' && onUseRecoveryCode && (
              <button type="button" className={linkClassName} onClick={onUseRecoveryCode} disabled={busy}>
                Use recovery code instead
              </button>
            )}
          </div>
        )}
      </div>
    </AuthShell>
  );
}

