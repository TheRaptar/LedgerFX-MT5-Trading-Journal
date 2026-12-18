import React, { useState } from 'react';
import { ShieldCheck, ArrowRight, Eye, EyeOff, Copy, Check, KeyRound } from 'lucide-react';
import { api, setAuthToken, type AuthStatusResponse } from '../lib/api.ts';
import { AuthShell } from './fx/AuthShell.tsx';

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
      {hint && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}

function GoogleAuthButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      disabled
      title="Google authentication is unavailable until its provider is connected."
      className="auth-provider-button w-full flex items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white/90 px-4 py-3 text-sm font-semibold text-slate-800 transition-colors dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-70"
    >
      <img src="/google-logo.svg" alt="" aria-hidden="true" width={20} height={20} />
      <span>{label}</span>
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

function EmailVerificationPreview() {
  return (
    <details className="auth-verification-preview rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/40">
      <summary className="cursor-pointer text-sm font-medium text-slate-800 dark:text-slate-200">
        <span className="ml-1">Email verification</span>
        <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">Not connected</span>
      </summary>
      <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        Verification actions are disabled until email delivery is connected.
      </p>
      <fieldset disabled className="mt-3 min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-medium text-slate-800 dark:text-slate-200">Enter the six-digit code</legend>
        <div className="grid grid-cols-6 gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <input
              key={index}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              maxLength={1}
              pattern="[0-9]"
              aria-label={`Verification digit ${index + 1}`}
              disabled
              className={`${inputCls} auth-verification-input`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-400">
            Verify email
          </button>
          <button type="button" disabled className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-400">
            Resend code
          </button>
        </div>
      </fieldset>
    </details>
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
            CurrencyFied cannot email you a reset link. If you forget your password, this code is the only way to get back in. It is shown once.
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(m: Mode) {
    setMode(m);
    setError(null);
    setNotice(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        await api.loginWithEmail(email, password);
        onAuthenticated();
      } else if (mode === 'create') {
        const r = await api.register({
          email, password, displayName,
          ...(legacyPassword ? { vaultPassword: legacyPassword } : {}),
        });
        if (r.recoveryCode) setNewCode(r.recoveryCode);
        else onAuthenticated();
      } else {
        const r = await api.recover({ email, recoveryCode: recoveryCodeInput.trim(), newPassword: password });
        setNewCode(r.recoveryCode);
        setNotice('Password changed. Here is your new recovery code; the old one no longer works.');
      }
      setPassword('');
      setLegacyPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Welcome back, trader.' : mode === 'create' ? 'Create your account' : 'Reset your password';
  const cta = mode === 'signin' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Reset password';

  return (
    <AuthShell immersive={mode === 'signin'}>
      <div>

        {newCode ? (
          <>
            {notice && <p className="text-sm text-emerald-700 dark:text-emerald-400 mb-3">{notice}</p>}
            <RecoveryCodeStep code={newCode} onDone={() => { setNewCode(null); if (mode === 'recover') switchMode('signin'); else onAuthenticated(); }} />
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-50 text-balance">{title}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
              {mode === 'create'
                ? 'Track every MT5 account in one private journal. Your data and broker logins are kept separate from every other user.'
                : mode === 'recover'
                  ? 'Enter the recovery code you saved when you created your account.'
                  : 'Track your trades. Refine your edge.'}
            </p>
            {mode !== 'recover' && (
              <div className="mb-5">
                <GoogleAuthButton label={mode === 'create' ? 'Sign up with Google' : 'Continue with Google'} />
                <AuthDivider />
              </div>
            )}
            <form onSubmit={submit} className="space-y-4">
              {mode === 'create' && (
                <Field id="lfx-name" label="Name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" required maxLength={60} />
              )}
              {mode === 'recover' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Password recovery methods">
                      <span className="rounded-full border border-orchid-300/50 bg-orchid-100/60 px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-orchid-400/40 dark:bg-orchid-400/10 dark:text-slate-100">
                        Recovery code
                      </span>
                      <button
                        type="button"
                        disabled
                        title="Email recovery is unavailable until its service is connected."
                        className="rounded-full border border-slate-300 px-3 py-1.5 text-xs text-slate-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-400"
                      >
                        Email reset link
                      </button>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Email recovery is unavailable until the email service is connected.
                    </p>
                  </div>
                )}
                <Field id="lfx-email" label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              {mode === 'recover' && (
                <Field id="lfx-code" label="Recovery code" value={recoveryCodeInput} onChange={(e) => setRecoveryCodeInput(e.target.value)} autoComplete="off" required />
              )}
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
              {mode === 'create' && status.legacyJournalAvailable && (
                <Field
                  id="lfx-legacy"
                  label="Original journal password (optional)"
                  hint="Fill this in to move the journal that already exists on this server into your new account."
                  type="password"
                  value={legacyPassword}
                  onChange={(e) => setLegacyPassword(e.target.value)}
                  autoComplete="off"
                />
              )}
              {error && (
                <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">{error}</div>
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-slate-900 text-white transition-colors disabled:opacity-60"
              >
                {busy ? 'Working...' : cta}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
            {mode === 'create' && (
              <div className="mt-4 space-y-4">
                <EmailVerificationPreview />
                <p className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400" aria-label="Legal links">
                  <a href="/terms" className="text-blue-700 underline-offset-4 hover:underline dark:text-blue-400">Terms of Service</a>
                  <span aria-hidden="true">·</span>
                  <a href="/privacy" className="text-blue-700 underline-offset-4 hover:underline dark:text-blue-400">Privacy Policy</a>
                </p>
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm">
              {mode === 'signin' ? (
                <>
                  {canRegister ? (
                    <button type="button" onClick={() => switchMode('create')} className="text-blue-700 dark:text-blue-400 hover:underline">Create an account</button>
                  ) : (<span className="text-slate-500 text-xs">Sign-ups are closed on this server.</span>)}
                  <button type="button" onClick={() => switchMode('recover')} className="text-slate-600 dark:text-slate-400 hover:underline">Forgot password?</button>
                </>
              ) : (
                <button type="button" onClick={() => switchMode('signin')} className="text-blue-700 dark:text-blue-400 hover:underline">Back to sign in</button>
              )}
            </div>
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {mode === 'signin'
                  ? 'Your data stays private. Your trades stay in your control.'
                  : 'CurrencyFied only reads your MT5 history. It never places or changes trades. Broker passwords are encrypted before they are stored.'}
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
