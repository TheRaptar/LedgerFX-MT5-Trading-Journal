export interface ResetEmailConfig {
  apiKey: string;
  from: string;
}

const SEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 7_000;
const MAILBOX = /^[A-Z0-9!#$%&'*+/=?^_\x60{|}~.-]{1,64}@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;

export function isAuthMailbox(value: string): boolean {
  if (value.length > 254 || /[\r\n]/.test(value) || !MAILBOX.test(value)) return false;
  const local = value.split('@')[0];
  return !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}

/** Returns credentials for a verified sender mailbox and a send-only key scoped to its domain. */
export function authEmailFromEnv(env: Record<string, unknown>): ResetEmailConfig | undefined {
  const apiKey = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  const from = typeof env.RESET_EMAIL_FROM === 'string' ? env.RESET_EMAIL_FROM.trim() : '';
  if (!/^re_[A-Za-z0-9_-]+$/.test(apiKey) || !isAuthMailbox(from)) return undefined;
  return { apiKey, from };
}

/** Email password recovery is independently opt-in. */
export function resetEmailFromEnv(env: Record<string, unknown>): ResetEmailConfig | undefined {
  return env.EMAIL_RECOVERY_ENABLED === '1' ? authEmailFromEnv(env) : undefined;
}

type AuthEmailPurpose = 'reset' | 'verify' | 'recoveryVerification';

const MESSAGE = {
  reset: {
    subject: 'Reset your CurrencyFied password',
    intro: 'Open this one-time link within 20 minutes to choose a new CurrencyFied password.',
    ignore: 'If you did not request a password reset, ignore this email.',
    error: 'Password reset email could not be sent.',
  },
  recoveryVerification: {
    subject: 'Verify your email before resetting your CurrencyFied password',
    intro: 'To protect your journal, open this link in a browser where you are already signed in to CurrencyFied. Confirm your email, then request a new password reset. This verification link expires in one hour.',
    ignore: 'If you are signed out, use an existing session or a sign-in provider already linked to your account. If you did not request this message, ignore it.',
    error: 'Verification email could not be sent.',
  },
  verify: {
    subject: 'Verify your CurrencyFied email',
    intro: 'Open this one-time link to verify your email address and finish setting up your CurrencyFied account:',
    ignore: 'If you did not ask to create an account, ignore this email.',
    error: 'Verification email could not be sent.',
  },
} satisfies Record<AuthEmailPurpose, Record<string, string>>;

/** The caller must use the configured app origin, never a request-supplied Host or URL. */
async function sendAuthEmail(
  purpose: AuthEmailPurpose,
  config: ResetEmailConfig,
  email: string,
  link: string | URL,
  fetchImpl: typeof fetch,
): Promise<void> {
  const message = MESSAGE[purpose];
  const idempotencyKey = crypto.randomUUID();
  const url = new URL(link);
  if (url.protocol !== 'https:' || url.username || url.password || !isAuthMailbox(email)) {
    throw new Error(message.error);
  }
  // Reuse both the token and provider idempotency key if the first response is lost.
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    let status = 0;
    try {
      const response = await fetchImpl(SEND_URL, {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          from: 'CurrencyFied <' + config.from + '>',
          to: [email],
          subject: message.subject,
          text: message.intro + '\n\n' + url.href + '\n\n' + message.ignore,
        }),
      });
      status = response.status;
      void response.body?.cancel().catch(() => {});
      if (response.ok) {
        console.info('CurrencyFied mail accepted', purpose);
        return;
      }
    } catch {
      // Never log provider bodies, credentials, recipients or links.
    } finally {
      clearTimeout(timeout);
    }
    console.warn('CurrencyFied mail failure', purpose, status);
    if (attempt || (status && status < 500 && status !== 429 && status !== 408)) break;
    await new Promise(resolve => setTimeout(resolve, 1100));
  }
  throw new Error(message.error);
}

export function sendResetEmail(
  config: ResetEmailConfig,
  email: string,
  link: string | URL,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendAuthEmail('reset', config, email, link, fetchImpl);
}

export function sendRecoveryVerification(
  config: ResetEmailConfig, email: string, link: string | URL, fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendAuthEmail('recoveryVerification', config, email, link, fetchImpl);
}

export function sendVerificationEmail(
  config: ResetEmailConfig,
  email: string,
  link: string | URL,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendAuthEmail('verify', config, email, link, fetchImpl);
}
