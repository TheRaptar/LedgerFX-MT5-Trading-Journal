import React, { useEffect, useState } from 'react';
import { ShieldCheck, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { api, setAuthToken, type AuthStatusResponse, type OAuthProvider } from '../lib/api.ts';
import { AuthShell } from './fx/AuthShell.tsx';
import { PasswordRecoveryFlow } from './PasswordRecoveryFlow.tsx';
import { RecoveryCodeStep } from './RecoveryCodeStep.tsx';
import { TurnstileChallenge } from './TurnstileChallenge.tsx';

interface AuthGateProps {
  status: AuthStatusResponse;
  onAuthenticated: () => void;
  preferRecoveryCode?: boolean;
  verificationPending?: boolean;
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
          maxLength={128}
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

const OAUTH_ERRORS: Readonly<Record<string, string>> = {
  provider_unavailable: 'This sign-in provider is not available right now.',
  provider_failed: 'Could not continue with that sign-in provider. Try again.',
  account_not_found: 'No account is connected to this sign-in provider. To create one, choose Create an account.',
  email_in_use: 'There is already an account with that email. Use its original sign-in method.',
  registration_closed: 'Sign-ups are closed on this server.',
};

function readOAuthReturn() {
  if (typeof window === 'undefined') return { error: null, pending: false };
  const url = new URL(window.location.href);
  const errorCode = url.searchParams.get('authError');
  const pending = url.searchParams.get('authComplete') === '1';
  if (errorCode !== null || pending) {
    url.searchParams.delete('authError');
    url.searchParams.delete('authComplete');
    window.history.replaceState(window.history.state, '', url);
  }
  return {
    pending,
    error: errorCode === null ? null : Object.hasOwn(OAUTH_ERRORS, errorCode) ? OAUTH_ERRORS[errorCode] : OAUTH_ERRORS.provider_failed,
  };
}

let oauthReturn = readOAuthReturn();

function ProviderButton({ provider, label, onClick, disabled }: {
  provider: OAuthProvider; label: string; onClick: () => void; disabled: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="auth-provider-button w-full flex min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white/90 px-2 py-3 text-sm font-semibold text-slate-800 transition-colors dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-70"
    >
      <img className={provider === 'apple' ? 'auth-apple-mark' : undefined} src={`/${provider}-logo.svg`} alt="" aria-hidden="true" width={18} height={18} />
      <span className="min-w-0 text-center leading-tight">{label}</span>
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

function MultiUserGate({ status, onAuthenticated, preferRecoveryCode, verificationPending }: AuthGateProps) {
  const { termsUrl, privacyUrl, providers, emailRecovery = false } = status.auth ?? {};
  const canRegister = status.registrationOpen === true && Boolean(termsUrl && privacyUrl);
  const availableProviders = (['google', 'apple'] as const).filter((provider) => providers?.[provider]);
  const [mode, setMode] = useState<Mode>(preferRecoveryCode ? 'recover' : 'signin');
  const [oauthPending, setOAuthPending] = useState(oauthReturn.pending && !preferRecoveryCode && !verificationPending);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileAttempt, setTurnstileAttempt] = useState(0);
  const [registrationEmailVerification, setRegistrationEmailVerification] = useState(false);
  const [showPasswordRecovery, setShowPasswordRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [error, setError] = useState<string | null>(oauthReturn.error);
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { oauthReturn = { error: null, pending: false }; }, []);

  const readyToRegister = canRegister && termsAccepted && privacyAccepted && (!status.turnstile || Boolean(turnstileToken));

  function refreshChallenge() {
    setTurnstileToken(null);
    setTurnstileAttempt((n) => n + 1);
  }

  function switchMode(m: Mode) {
    setMode(m);
    setError(null);
    setNotice(null);
    setPassword('');
    setConfirmPassword('');
    setRecoveryCodeInput('');
    setLegacyPassword('');
    setTermsAccepted(false);
    setPrivacyAccepted(false);
    refreshChallenge();
    setShowPw(false);
    setShowConfirmPw(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (busy) return;
    if (mode === 'create' && (!readyToRegister || !termsUrl || !privacyUrl)) return;
    if (mode !== 'signin' && password !== confirmPassword) return;
    setBusy(true);
    try {
      if (mode === 'signin') {
        await api.loginWithEmail(email, password);
        onAuthenticated();
      } else if (mode === 'create') {
        const r = await api.register({
          email, displayName, password, policyAccepted: true, termsUrl: termsUrl!, privacyUrl: privacyUrl!,
          vaultPassword: legacyPassword || undefined, turnstileToken: turnstileToken ?? undefined,
        });
        setRegistrationEmailVerification(emailRecovery);
        if (r.recoveryCode) setNewCode(r.recoveryCode); else onAuthenticated();
      } else {
        const r = await api.recover({ email, recoveryCode: recoveryCodeInput.trim(), newPassword: password });
        setNewCode(r.recoveryCode);
        setNotice('Password changed. Here is your new recovery code; the old one no longer works.');
      }
      setPassword('');
      setConfirmPassword('');
      setLegacyPassword('');
      setRecoveryCodeInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      if (mode === 'create') refreshChallenge();
      setBusy(false);
    }
  }

  async function startOAuth(provider: OAuthProvider) {
    const signup = mode === 'create';
    if (busy || (signup && (!readyToRegister || !termsUrl || !privacyUrl))) return;
    setError(null);
    setBusy(true);
    try {
      const response = await api.startOAuth({
        provider, intent: signup ? 'signup' : 'signin',
        policyAccepted: signup ? true : undefined,
        termsUrl: signup ? termsUrl : undefined, privacyUrl: signup ? privacyUrl : undefined,
        turnstileToken: signup ? turnstileToken ?? undefined : undefined,
      });
      const url = new URL(response.authorizationUrl);
      const expectedOrigin = provider === 'google' ? 'https://accounts.google.com' : 'https://appleid.apple.com';
      if (url.origin !== expectedOrigin) throw new Error('Unexpected sign-in provider. Please try again.');
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect to your sign-in provider.');
      if (signup) refreshChallenge();
      setBusy(false);
    }
  }

  async function completeOAuthSignup() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await api.completeOAuthSignup();
      setOAuthPending(false);
      setMode('create');
      if (r.recoveryCode) setNewCode(r.recoveryCode); else onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish creating your account.');
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Welcome back, trader.' : mode === 'create' ? 'Create your account.' : 'Reset your password';
  const cta = mode === 'signin' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Reset password';
  const passwordsDoNotMatch = mode !== 'signin' && confirmPassword.length > 0 && password !== confirmPassword;

  if (showPasswordRecovery) {
    return (
      <PasswordRecoveryFlow
        emailEnabled={emailRecovery}
        onBackToSignIn={() => { setShowPasswordRecovery(false); switchMode('signin'); }}
        onUseRecoveryCode={() => { setShowPasswordRecovery(false); switchMode('recover'); }}
      />
    );
  }

  if (oauthPending) {
    return (
      <AuthShell immersive ariaLabel="Finish creating an account" footerInArt>
        <h1 className="font-display text-2xl font-semibold text-slate-50">Finish creating your account</h1>
        <p className="mb-5 mt-1.5 text-sm text-slate-300">Your sign-in provider is confirmed. Finish creating your CurrencyFied journal to get your recovery code.</p>
        {error && <p role="alert" className="mb-4 rounded-lg bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}
        <button type="button" disabled={busy} onClick={completeOAuthSignup} className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">
          {busy ? 'Working…' : 'Finish creating account'}
        </button>
        <button type="button" disabled={busy} className="mt-4 text-sm text-orchid-200 hover:underline" onClick={() => { setOAuthPending(false); switchMode('signin'); }}>
          Back to sign in
        </button>
      </AuthShell>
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
            <RecoveryCodeStep
              code={newCode} verificationReminder={registrationEmailVerification}
              actionLabel={mode === 'recover' ? 'Back to sign in' : undefined}
              onDone={() => { setNewCode(null); if (mode === 'recover') switchMode('signin'); else onAuthenticated(); }}
            />
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-50 text-balance">{title}</h1>
            {verificationPending && mode === 'signin' && (
              <p role="status" className="mt-3 rounded-lg bg-orchid-300/10 p-3 text-sm text-slate-100">Sign in to the account for this email link to verify the address.</p>
            )}
            {mode !== 'create' && (
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
                {mode === 'recover'
                  ? 'Enter the recovery code you saved when you created your account.'
                  : 'Track your trades. Refine your edge.'}
              </p>
            )}
            {mode === 'create' && (
              <div className="my-5 space-y-3">
                <label className="flex items-start gap-3 text-sm leading-relaxed text-slate-300">
                  <input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} disabled={busy}
                    className="mt-1 size-4 shrink-0 accent-orchid-300" />
                  <span>I agree to the <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="text-orchid-200 underline">Terms of Service</a>.</span>
                </label>
                <label className="flex items-start gap-3 text-sm leading-relaxed text-slate-300">
                  <input type="checkbox" checked={privacyAccepted} onChange={(e) => setPrivacyAccepted(e.target.checked)} disabled={busy}
                    className="mt-1 size-4 shrink-0 accent-orchid-300" />
                  <span>I accept the <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="text-orchid-200 underline">Privacy Policy</a>.</span>
                </label>
                {status.turnstile && (status.turnstileSiteKey
                  ? <TurnstileChallenge key={turnstileAttempt} siteKey={status.turnstileSiteKey} onToken={setTurnstileToken} />
                  : <p role="status" className="text-sm text-slate-300">Human verification is unavailable. Try again later.</p>)}
              </div>
            )}
            {mode !== 'recover' && availableProviders.length > 0 && (
              <div className="mb-5">
                <div className={`grid gap-3 ${availableProviders.length > 1 ? 'grid-cols-2' : ''}`}>
                  {availableProviders.map((provider) => (
                    <ProviderButton key={provider} provider={provider}
                      label={`${mode === 'create' ? 'Sign up' : 'Sign in'} with ${provider === 'google' ? 'Google' : 'Apple'}`}
                      disabled={busy || (mode === 'create' && !readyToRegister)}
                      onClick={() => { void startOAuth(provider); }} />
                  ))}
                </div>
                <AuthDivider />
              </div>
            )}
            <form onSubmit={submit} className="space-y-4">
              {mode === 'create' && (
                <Field id="lfx-name" label="Full name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" required maxLength={60} />
              )}
              <Field id="lfx-email" label={mode === 'create' ? 'Email address' : 'Email'} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={254} />
              {mode === 'recover' && (
                <Field id="lfx-code" label="Recovery code" value={recoveryCodeInput} onChange={(e) => setRecoveryCodeInput(e.target.value)} autoComplete="off" required />
              )}
              {mode !== 'signin' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <SignupPasswordField
                    id="lfx-password"
                    label={mode === 'recover' ? 'New password' : 'Password'}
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
                  <label htmlFor="lfx-password" className={labelCls}>Password</label>
                  <div className="relative">
                    <input
                      id="lfx-password"
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                      maxLength={128}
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
                </div>
              )}
              {mode === 'create' && status.legacyJournalAvailable && (
                <Field id="lfx-legacy" label="Original journal password (optional)" type="password" value={legacyPassword}
                  onChange={(e) => setLegacyPassword(e.target.value)} autoComplete="off"
                  hint="Enter this only if you’re moving an existing single-owner journal to your new account." />
              )}
              {error && error !== 'Passwords do not match.' && (
                <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">{error}</div>
              )}
              <button
                type="submit"
                disabled={busy || passwordsDoNotMatch || (mode === 'create' && !readyToRegister)}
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
                <>
                  <button type="button" onClick={() => switchMode('signin')} className="text-blue-700 dark:text-blue-400 hover:underline">Back to sign in</button>
                  {emailRecovery && <button type="button" onClick={() => setShowPasswordRecovery(true)} className="text-slate-600 dark:text-slate-400 hover:underline">Use email instead</button>}
                </>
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
