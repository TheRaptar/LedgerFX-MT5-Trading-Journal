import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, Mail } from 'lucide-react';
import { AuthShell } from './fx/AuthShell.tsx';

type RecoveryStep = 'forgot' | 'inbox' | 'reset' | 'complete';

const inputClassName =
  'w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-[15px] leading-6 text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500';
const labelClassName = 'mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200';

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
      className="inline-flex items-center gap-2 text-sm text-slate-300 transition-colors hover:text-orchid-300"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {children}
    </button>
  );
}

export function PasswordRecoveryFlow({
  onBackToSignIn,
  onUseRecoveryCode,
}: {
  onBackToSignIn: () => void;
  onUseRecoveryCode: () => void;
}) {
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

  function requestResetLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice('Preview only: no reset email was sent. Email delivery is not connected to this frontend.');
    setStep('inbox');
  }

  function submitNewPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (newPassword.length < 10) {
      setError('Your password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setNotice('Preview only: no password was changed. Password updates are not connected to this frontend.');
  }

  return (
    <AuthShell immersive ariaLabel="Password recovery" recoveryFlow>
      <div>
        {step === 'forgot' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Forgot your password?</h1>
            <p className="mt-1.5 mb-5 text-sm leading-relaxed text-slate-400">
              No worries. Enter your registered email address to reset your password.
            </p>
            <form onSubmit={requestResetLink} className="space-y-4">
              <div>
                <label htmlFor="recovery-email" className={labelClassName}>Email address</label>
                <input
                  id="recovery-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  required
                  maxLength={254}
                  className={inputClassName}
                  placeholder="you@example.com"
                />
              </div>
              <button type="submit" className="flex w-full items-center justify-center gap-2 px-4 py-3 text-sm font-semibold">
                Send reset link
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <PreviewNotice>
              Frontend preview only. Reset email delivery is not connected, so this page does not send an email.
            </PreviewNotice>
            <div className="mt-5 flex flex-col items-center gap-3 text-center">
              <BackButton onClick={onBackToSignIn} />
              <button
                type="button"
                onClick={onUseRecoveryCode}
                className="inline-flex items-center gap-2 text-sm text-orchid-300 transition-colors hover:text-orchid-200"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Use your recovery code instead
              </button>
            </div>
          </>
        )}

        {step === 'inbox' && (
          <>
            <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl border border-orchid-300/25 bg-orchid-300/10 text-orchid-300">
              <Mail className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Check your inbox</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              Once email delivery is connected, a reset link can be sent to <span className="font-medium text-slate-200">{email}</span>.
            </p>
            <PreviewNotice>
              {notice ?? 'No email has been sent. This is the inbox screen preview; delivery will be handled by the backend.'}
            </PreviewNotice>
            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => setNotice('No reset email was sent. Email delivery is not connected to this frontend.')}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/40 px-4 py-3 text-sm font-semibold text-slate-100 transition-colors hover:bg-slate-900"
              >
                Resend reset link
              </button>
              <button
                type="button"
                onClick={() => changeStep('forgot')}
                className="text-sm text-orchid-300 transition-colors hover:text-orchid-200"
              >
                Change email address
              </button>
              {import.meta.env.DEV && (
                <button
                  type="button"
                  onClick={() => changeStep('reset')}
                  className="mt-1 text-xs text-slate-500 underline decoration-slate-600 underline-offset-4 hover:text-slate-300"
                >
                  Preview reset password screen
                </button>
              )}
              <BackButton onClick={onBackToSignIn} />
            </div>
          </>
        )}

        {step === 'reset' && (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Reset your password</h1>
            <p className="mt-1.5 mb-5 text-sm leading-relaxed text-slate-400">
              Choose a new password for your Currencyfied account.
            </p>
            <form onSubmit={submitNewPassword} className="space-y-4">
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
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-orchid-300"
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p id="reset-password-hint" className="mt-1 text-xs leading-relaxed text-slate-500">At least 10 characters.</p>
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
                    aria-describedby={passwordsDoNotMatch ? 'reset-confirm-error' : undefined}
                    className={`${inputClassName} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-orchid-300"
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {passwordsDoNotMatch && <p id="reset-confirm-error" className="mt-1 text-xs text-red-400">Passwords do not match.</p>}
              </div>
              {error && <p role="alert" className="rounded-lg border border-red-400/20 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-300">{error}</p>}
              <button type="submit" className="flex w-full items-center justify-center gap-2 px-4 py-3 text-sm font-semibold">
                Reset password
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <PreviewNotice>
              {notice ?? 'Frontend preview only. Reset tokens are not verified and passwords are not changed here.'}
            </PreviewNotice>
            <div className="mt-5 flex flex-col items-center gap-3">
              {import.meta.env.DEV && (
                <button
                  type="button"
                  onClick={() => changeStep('complete')}
                  className="text-xs text-slate-500 underline decoration-slate-600 underline-offset-4 hover:text-slate-300"
                >
                  Preview confirmation screen
                </button>
              )}
              <BackButton onClick={() => changeStep('inbox')}>
                Back to inbox preview
              </BackButton>
            </div>
          </>
        )}

        {step === 'complete' && (
          <div className="text-center">
            <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl border border-orchid-300/25 bg-orchid-300/10 text-orchid-300">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-50 text-balance">Password reset confirmed</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              You can now sign in to Currencyfied with your new password.
            </p>
            <PreviewNotice>
              Preview state only: no password was changed. A real confirmation should appear only after the backend verifies the reset.
            </PreviewNotice>
            <button
              type="button"
              onClick={onBackToSignIn}
              className="mt-6 flex w-full items-center justify-center gap-2 px-4 py-3 text-sm font-semibold"
            >
              Return to sign in
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </AuthShell>
  );
}
