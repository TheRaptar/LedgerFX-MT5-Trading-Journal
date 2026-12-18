import React, { useState } from 'react';
import { ShieldCheck, ArrowRight, Eye, EyeOff, Copy, Check, KeyRound } from 'lucide-react';
import { api, setAuthToken, type AuthStatusResponse } from '../lib/api.ts';
import { AuthShell } from './fx/AuthShell.tsx';
import { PasswordRecoveryFlow } from './PasswordRecoveryFlow.tsx';

interface AuthGateProps {
  status: AuthStatusResponse;
  onAuthenticated: () => void;
}

function LegacyVaultGate({ status, onAuthenticated }: AuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = !status.initialized && !status.envProtected;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (password.length < 8) {
        setError('Please choose a vault password of at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Please enter your vault password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = isSetup ? await api.setupVault(password) : await api.login(password);
      setAuthToken(res.token);
      setPassword('');
      setConfirmPassword('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock journal.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <div>
        <div className="mb-6">
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-50 text-balance">
            {isSetup ? 'Create Your Personal Vault Password' : 'Unlock Your MT5 Trading Journal'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            {isSetup
              ? 'Set an owner password to protect your private MetaTrader 5 trade history, encrypted credentials, and daily psychology notes.'
              : 'Enter your personal vault password to access your synchronised MT5 accounts and trading analytics.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="vault-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {isSetup ? 'New Vault Password (min. 8 characters)' : 'Vault Password'}
            </label>
            <div className="relative">
              <input
                id="vault-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                required
                className="w-full px-3.5 py-3 pr-10 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-950/70 text-slate-900 dark:text-slate-100"
                placeholder={isSetup ? 'Enter a strong password' : 'Enter vault password'}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isSetup && (
            <div>
              <label
                htmlFor="vault-password-confirm"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Confirm Vault Password
              </label>
              <input
                id="vault-password-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                className="w-full px-3.5 py-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-950/70 text-slate-900 dark:text-slate-100"
                placeholder="Re-enter vault password"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-slate-900 text-white transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            <span>{submitting ? 'Verifying...' : isSetup ? 'Create Vault & Enter' : 'Unlock Journal'}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Personal-use single-owner portal. All trade history and notes are stored locally on your
              server in SQLite, MT5 read-only credentials are encrypted at rest with AES-256-GCM, and
              session tokens remain strictly in memory.
            </p>
          </div>
        </div>
      </div>
    </AuthShell>
  );
}

type Mode = 'signin' | 'create' | 'recover';

const inputCls =
  'w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-[15px] leading-6 text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500';
const labelCls = 'mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200';

function Field(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const { label, hint, id, ...rest } = props;
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <input id={id} {...rest} className={inputCls} />
      {hint && <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}

type SignupPasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  visible: boolean;
  onToggle: () => void;
  hint?: string;
  error?: string;
};

function SignupPasswordField({ id, label, value, onChange, visible, onToggle, hint, error }: SignupPasswordFieldProps) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete="new-password"
          required
          minLength={10}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`${inputCls} pr-10`}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs leading-relaxed text-red-700 dark:text-red-400">{error}</p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

function GoogleAuthButton({ label, compact = false, showComingSoon = false }: { label: string; compact?: boolean; showComingSoon?: boolean }) {
  return (
    <button
      type="button"
      disabled
      title={showComingSoon ? 'Google sign-up is not connected yet.' : 'Google authentication is unavailable until its provider is connected.'}
      className={`auth-provider-button w-full flex min-w-0 items-center justify-center rounded-xl border border-slate-300 bg-white/90 py-3 font-semibold text-slate-800 transition-colors dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-70 ${showComingSoon ? 'flex-wrap' : ''} ${compact ? 'gap-1.5 px-2 text-sm' : 'gap-3 px-4 text-sm'}`}
    >
      <img src="/google-logo.svg" alt="" aria-hidden="true" width={compact ? 18 : 20} height={compact ? 18 : 20} />
      <span className="min-w-0 text-center leading-tight">{label}</span>
      {showComingSoon && import.meta.env.PROD && (
        <span className="whitespace-nowrap rounded-full border border-orchid-300/25 bg-orchid-300/10 px-2 py-0.5 text-sm font-medium text-orchid-200">Coming soon</span>
      )}
    </button>
  );
}

function AppleAuthButton() {
  return (
    <button
      type="button"
      disabled
      title="Apple sign-up is not connected yet."
      className="auth-provider-button w-full flex min-w-0 flex-wrap items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white/90 px-2 py-3 text-sm font-semibold text-slate-800 transition-colors dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-70"
    >
      <img className="auth-apple-mark" src="/apple-logo.svg" alt="" aria-hidden="true" width={18} height={18} />
      <span className="min-w-0 text-center leading-tight">Sign up with Apple</span>
      {import.meta.env.PROD && (
        <span className="whitespace-nowrap rounded-full border border-orchid-300/25 bg-orchid-300/10 px-2 py-0.5 text-sm font-medium text-orchid-200">Coming soon</span>
      )}
    </button>
  );
}

function AuthDivider() {
  return (
    <div className="auth-divider my-4 flex items-center gap-3 text-xs text-slate-400 dark:text-slate-500" role="separator" aria-label="or continue with email">
      <span className="auth-divider-line h-px flex-1 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
      <span>or continue with email</span>
      <span className="auth-divider-line h-px flex-1 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
    </div>
  );
}

/** Shown once after sign-up or recovery. The code is the only way back in if the password is lost. */
function RecoveryCodeStep({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <KeyRound className="w-5 h-5 mt-0.5 text-blue-600 shrink-0" aria-hidden="true" />
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">Save your recovery code</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
            Currencyfied cannot email you a reset link. If you forget your password, this code is the only way to get back in. It is shown once.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <code data-testid="recovery-code" className="flex-1 select-all break-all rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-3 text-sm font-mono tracking-wide text-slate-900 dark:text-slate-100">{code}</code>
        <button
          type="button"
          onClick={() => { void navigator.clipboard?.writeText(code).then(() => setCopied(true)).catch(() => undefined); }}
          className="px-3 py-3 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Copy recovery code"
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-1" />
        I stored this code somewhere safe.
      </label>
      <button
        type="button"
        disabled={!saved}
        onClick={onDone}
        className="w-full px-4 py-3 rounded-xl text-sm font-semibold bg-slate-900 text-white disabled:opacity-50"
      >
        Continue to my journal
      </button>
    </div>
  );
}

function MultiUserGate({ status, onAuthenticated }: AuthGateProps) {
  const canRegister = status.registrationOpen !== false;
  const [mode, setMode] = useState<Mode>('signin');
  const [showPasswordRecovery, setShowPasswordRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(m: Mode) {
    setMode(m);
    setError(null);
    setNotice(null);
    setConfirmPassword('');
    setShowPw(false);
    setShowConfirmPw(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'create') {
      setError('Registration is unavailable until approved Terms of Service and Privacy Policy are published.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        await api.loginWithEmail(email, password);
        onAuthenticated();
      } else {
        const r = await api.recover({ email, recoveryCode: recoveryCodeInput.trim(), newPassword: password });
        setNewCode(r.recoveryCode);
        setNotice('Password changed. Here is your new recovery code; the old one no longer works.');
      }
      setPassword('');
      setConfirmPassword('');
      setLegacyPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Welcome back, trader.' : mode === 'create' ? 'Create your account.' : 'Reset your password';
  const cta = mode === 'signin' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Reset password';
  const passwordsDoNotMatch = mode === 'create' && confirmPassword.length > 0 && password !== confirmPassword;

  if (showPasswordRecovery) {
    return (
      <PasswordRecoveryFlow
        onBackToSignIn={() => { setShowPasswordRecovery(false); switchMode('signin'); }}
        onUseRecoveryCode={() => { setShowPasswordRecovery(false); switchMode('recover'); }}
      />
    );
  }

  return (
    <AuthShell
      immersive={mode === 'signin' || mode === 'create' || mode === 'recover'}
      ariaLabel={mode === 'create' ? 'Create an account' : mode === 'recover' ? 'Recover your account' : 'Sign in'}
      footerInArt={mode === 'create'}
    >
      <div>

        {newCode ? (
          <>
            {notice && <p className="text-sm text-emerald-700 dark:text-emerald-400 mb-3">{notice}</p>}
            <RecoveryCodeStep code={newCode} onDone={() => { setNewCode(null); if (mode === 'recover') switchMode('signin'); else onAuthenticated(); }} />
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-50 text-balance">{title}</h1>
            {mode !== 'create' && (
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
                {mode === 'recover'
                  ? 'Enter the recovery code you saved when you created your account.'
                  : 'Track your trades. Refine your edge.'}
              </p>
            )}
            {mode !== 'recover' && (
              <div className="mb-5">
                {mode === 'create' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <GoogleAuthButton label="Sign up with Google" compact showComingSoon />
                    <AppleAuthButton />
                  </div>
                ) : (
                  <GoogleAuthButton label="Google sign-in unavailable" />
                )}
                <AuthDivider />
              </div>
            )}
            <form onSubmit={submit} className="space-y-4">
              {mode === 'create' && (
                <Field id="lfx-name" label="Full name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" required maxLength={60} />
              )}
              {mode === 'recover' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Password recovery methods">
                      <span className="rounded-full border border-orchid-300/50 bg-orchid-100/60 px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-orchid-400/40 dark:bg-orchid-400/10 dark:text-slate-100">
                        Recovery code
                      </span>
                      {import.meta.env.DEV ? (
                        <button
                          type="button"
                          onClick={() => { setMode('signin'); setShowPasswordRecovery(true); }}
                          title="Development preview only. No email is sent and no password is changed."
                          className="rounded-full border border-slate-300 px-3 py-1.5 text-xs text-slate-600 transition-colors hover:border-orchid-300 hover:text-orchid-300 dark:border-slate-700 dark:text-slate-300"
                        >
                          Email reset unavailable
                        </button>
                      ) : (
                        <span
                          aria-disabled="true"
                          title="Email password recovery is not connected yet."
                          className="cursor-not-allowed rounded-full border border-slate-300 px-3 py-1.5 text-xs text-slate-500 opacity-70 dark:border-slate-700 dark:text-slate-400"
                        >
                          Email reset unavailable
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      Recovery codes work now. Email password recovery is unavailable until it is connected.
                    </p>
                  </div>
                )}
                <Field id="lfx-email" label={mode === 'create' ? 'Email address' : 'Email'} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              {mode === 'recover' && (
                <Field id="lfx-code" label="Recovery code" value={recoveryCodeInput} onChange={(e) => setRecoveryCodeInput(e.target.value)} autoComplete="off" required />
              )}
              {mode === 'create' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <SignupPasswordField
                    id="lfx-password"
                    label="Password"
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(null); }}
                    visible={showPw}
                    onToggle={() => setShowPw((value) => !value)}
                    hint="At least 10 characters."
                  />
                  <SignupPasswordField
                    id="lfx-password-confirm"
                    label="Confirm password"
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); setError(null); }}
                    visible={showConfirmPw}
                    onToggle={() => setShowConfirmPw((value) => !value)}
                    error={passwordsDoNotMatch ? 'Passwords do not match.' : undefined}
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="lfx-password" className={labelCls}>{mode === 'recover' ? 'New password' : 'Password'}</label>
                  <div className="relative">
                    <input
                      id="lfx-password"
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      required
                      minLength={mode === 'signin' ? undefined : 10}
                      className={`${inputCls} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {mode !== 'signin' && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">At least 10 characters.</p>}
                </div>
              )}
              {mode === 'create' && (
                <Field
                  id="lfx-referral"
                  label="Referral code (optional)"
                  value=""
                  disabled
                  autoComplete="off"
                  maxLength={40}
                  hint={import.meta.env.PROD ? 'Coming soon' : undefined}
                />
              )}
              {mode === 'create' && (
                <div className="space-y-2">
                  <label htmlFor="lfx-terms" className="flex items-start gap-3 text-sm leading-relaxed text-slate-300">
                    <input
                      id="lfx-terms"
                      type="checkbox"
                      disabled
                      aria-describedby="lfx-registration-availability"
                      className="mt-1 size-4 shrink-0 accent-orchid-300 disabled:opacity-70"
                    />
                    <span>
                      I agree to the{' '}
                      <span className="text-orchid-200/70">Terms of Service</span>
                      {' '}and{' '}
                      <span className="text-orchid-200/70">Privacy Policy</span>.
                    </span>
                  </label>
                  <p id="lfx-registration-availability" role="status" className="text-xs leading-relaxed text-orchid-200/75">
                    Registration opens when the approved legal policies are published.
                  </p>
                </div>
              )}
              {error && error !== 'Passwords do not match.' && (
                <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">{error}</div>
              )}
              <button
                type="submit"
                disabled={busy || mode === 'create'}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-slate-900 text-white transition-colors disabled:opacity-60"
              >
                {busy ? 'Working...' : cta}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
            <div className={`mt-5 flex flex-wrap items-center gap-2 text-sm ${mode === 'create' ? 'justify-center' : 'justify-between'}`}>
              {mode === 'signin' ? (
                <>
                  {canRegister ? (
                    <button type="button" onClick={() => switchMode('create')} className="text-blue-700 dark:text-blue-400 hover:underline">Create an account</button>
                  ) : (<span className="text-slate-500 text-xs">Sign-ups are closed on this server.</span>)}
                  <button
                    type="button"
                    onClick={() => { switchMode('signin'); setShowPasswordRecovery(true); }}
                    className="text-slate-600 dark:text-slate-400 hover:underline"
                  >
                    Forgot password?
                  </button>
                </>
              ) : mode === 'create' ? (
                <p className="text-center text-slate-400">
                  Already have an account?{' '}
                  <button type="button" onClick={() => switchMode('signin')} className="text-orchid-300 hover:underline">Sign in</button>
                </p>
              ) : (
                <button type="button" onClick={() => switchMode('signin')} className="text-blue-700 dark:text-blue-400 hover:underline">Back to sign in</button>
              )}
            </div>
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {mode === 'recover'
                  ? 'Currencyfied only reads your MT5 history. It never places or changes trades. Broker passwords are encrypted before they are stored.'
                  : 'Your data stays private. Your trades stay in your control.'}
              </p>
            </div>
          </>
        )}
      </div>
    </AuthShell>
  );
}

export function AuthGate(props: AuthGateProps) {
  return props.status.multiUser ? <MultiUserGate {...props} /> : <LegacyVaultGate {...props} />;
}
