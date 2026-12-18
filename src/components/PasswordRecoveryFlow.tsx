import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { AuthShell } from './fx/AuthShell.tsx';

type RecoveryStep = 'forgot' | 'inbox' | 'reset' | 'complete' | 'invalid';

const inputClassName =
  'w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-[15px] leading-6 text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500';
const labelClassName = 'mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200';
const primaryButtonClassName = 'auth-recovery-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-colors';

function PreviewNotice({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="mt-4 rounded-xl border border-orchid-300/25 bg-orchid-300/10 px-3.5 py-3 text-xs leading-relaxed text-slate-300"
    >
      {children}
    </div>
  );
}

function BackButton({ onClick, children = 'Back to sign in' }: { onClick: () => void; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center justify-center gap-2 text-sm text-slate-300 transition-colors hover:text-orchid-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orchid-300 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {children}
    </button>
  );
}

export function PasswordRecoveryFlow({ onBackToSignIn, onUseRecoveryCode }: { onBackToSignIn: () => void; onUseRecoveryCode: () => void }) {
  const [step, setStep] = useState<RecoveryStep>('forgot');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const passwordsDoNotMatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  function changeStep(nextStep: RecoveryStep) {
    setStep(nextStep);
    setError(null);
    setNotice(null);
  }

  function previewStep(nextStep: RecoveryStep, message: string) {
    changeStep(nextStep);
    setNotice(message);
  }

  function requestResetLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (import.meta.env.DEV) {
      previewStep('inbox', 'Development preview only — no email was sent.');
      return;
    }

    setNotice('Password recovery is not connected yet. No reset email was sent.');
  }

  function submitNewPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (newPassword.length < 10) {
      setError('Your password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (import.meta.env.DEV) {
      previewStep('complete', 'Development preview only — no password was changed.');
      return;
    }

    setNotice('Password updates are not connected yet. No password was changed.');
  }

  return (
    <AuthShell immersive ariaLabel="Password recovery" recoveryFlow>
      <div>
        {step === 'forgot' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Reset your password</h1>
            <p className="mb-2 mt-1.5 text-sm leading-relaxed text-slate-400">
              Enter your email address to request a reset link.
            </p>
            <p className="mb-5 text-sm leading-relaxed text-orchid-200/75">
              Email recovery isn&apos;t connected yet, so no email will be sent.
            </p>
            <form onSubmit={requestResetLink} className="flex flex-col gap-4">
              <div>
                <label htmlFor="recovery-email" className={labelClassName}>Email address</label>
                <input
                  id="recovery-email"
                  type="email"
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); setNotice(null); }}
                  autoComplete="email"
                  required
                  maxLength={254}
                  className={inputClassName}
                  placeholder="you@example.com"
                />
              </div>
              {notice && <PreviewNotice>{notice}</PreviewNotice>}
              <button type="submit" className={primaryButtonClassName}>
                Send reset link
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <div className="mt-5 flex flex-col items-center gap-3">
              <BackButton onClick={onBackToSignIn} />
              <button
                type="button"
                onClick={onUseRecoveryCode}
                className="text-sm text-orchid-200 transition-colors hover:text-orchid-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orchid-300 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
              >
                Use recovery code instead
              </button>
            </div>
          </>
        )}

        {step === 'inbox' && (
          <>
            <div className="mb-5 grid size-12 place-items-center rounded-2xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300">
              <CheckCircle2 className="size-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Email reset preview</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              If email recovery were connected, a reset link would be sent to{' '}
              <span className="break-all font-medium text-slate-100">{email}</span>.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              If it doesn&apos;t arrive in a few minutes, check your spam or junk folder.
            </p>
            <PreviewNotice>{notice ?? 'Development preview only — no email was sent.'}</PreviewNotice>
            <div className="mt-6 flex flex-col items-center gap-4">
              <BackButton onClick={onBackToSignIn} />
              {import.meta.env.DEV && (
                <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 border-t border-white/10 pt-4">
                  <button
                    type="button"
                    onClick={() => changeStep('reset')}
                    className="text-xs text-slate-400 underline decoration-slate-600 underline-offset-4 transition-colors hover:text-orchid-300"
                  >
                    Preview new-password screen
                  </button>
                  <button
                    type="button"
                    onClick={() => changeStep('invalid')}
                    className="text-xs text-slate-400 underline decoration-slate-600 underline-offset-4 transition-colors hover:text-orchid-300"
                  >
                    Preview expired-link screen
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {step === 'reset' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Set a new password</h1>
            <p className="mb-5 mt-1.5 text-sm leading-relaxed text-slate-400">
              Choose a new password for your Currencyfied account.
            </p>
            <form onSubmit={submitNewPassword} className="flex flex-col gap-4">
              <div>
                <label htmlFor="reset-new-password" className={labelClassName}>New password</label>
                <div className="relative">
                  <input
                    id="reset-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(event) => { setNewPassword(event.target.value); setError(null); setNotice(null); }}
                    autoComplete="new-password"
                    required
                    minLength={10}
                    aria-describedby="reset-password-hint"
                    className={`${inputClassName} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((visible) => !visible)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    aria-pressed={showNewPassword}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-orchid-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orchid-300"
                  >
                    {showNewPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                <p id="reset-password-hint" className="mt-1 text-xs leading-relaxed text-slate-400">At least 10 characters.</p>
              </div>
              <div>
                <label htmlFor="reset-confirm-password" className={labelClassName}>Confirm new password</label>
                <div className="relative">
                  <input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(event) => { setConfirmPassword(event.target.value); setError(null); setNotice(null); }}
                    autoComplete="new-password"
                    required
                    minLength={10}
                    aria-invalid={Boolean(passwordsDoNotMatch || error)}
                    aria-describedby={passwordsDoNotMatch && !error ? 'reset-confirm-error' : undefined}
                    className={`${inputClassName} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                    aria-pressed={showConfirmPassword}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-orchid-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orchid-300"
                  >
                    {showConfirmPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                {passwordsDoNotMatch && !error && (
                  <p id="reset-confirm-error" role="status" className="mt-1 text-xs text-red-300">Passwords do not match.</p>
                )}
              </div>
              {error && <p role="alert" className="rounded-lg border border-red-400/20 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-200">{error}</p>}
              {notice && <PreviewNotice>{notice}</PreviewNotice>}
              <button type="submit" className={primaryButtonClassName}>
                Reset password
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <div className="mt-5 flex flex-col items-center gap-3">
              <BackButton onClick={() => changeStep('inbox')}>Back to email preview</BackButton>
              {import.meta.env.DEV && (
                <button
                  type="button"
                  onClick={() => changeStep('invalid')}
                  className="text-xs text-slate-500 underline decoration-slate-600 underline-offset-4 hover:text-slate-300"
                >
                  Preview expired-link screen
                </button>
              )}
            </div>
          </>
        )}

        {step === 'complete' && (
          <div className="text-center">
            <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300">
              <CheckCircle2 className="size-6" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Password reset preview</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Email password recovery is not connected yet. This preview does not change your password.
            </p>
            <PreviewNotice>{notice ?? 'Development preview only — no password was changed.'}</PreviewNotice>
            <button type="button" onClick={onBackToSignIn} className={`${primaryButtonClassName} mt-6`}>
              Back to sign in
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {step === 'invalid' && (
          <>
            <div className="mb-5 grid size-12 place-items-center rounded-2xl border border-red-400/20 bg-red-400/10 text-red-300">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">This link can&apos;t be used</h1>
            <p role="alert" className="mt-2 rounded-xl border border-red-400/20 bg-red-950/25 px-3.5 py-3 text-sm leading-relaxed text-red-200">
              This password reset link is invalid or has expired. Request a new link to continue.
            </p>
            <button type="button" onClick={() => changeStep('forgot')} className={`${primaryButtonClassName} mt-6`}>
              Request a new link
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="mt-5 flex justify-center">
              <BackButton onClick={onBackToSignIn} />
            </div>
          </>
        )}
      </div>
    </AuthShell>
  );
}
