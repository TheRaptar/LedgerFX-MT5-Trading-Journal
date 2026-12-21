export interface ResetEmailConfig {
  apiKey: string;
  from: string;
}

const SEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 5_000;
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

type AuthEmailPurpose = 'reset' | 'verify';

const MESSAGE = {
  reset: {
    subject: 'Reset your CurrencyFied password',
    intro: 'Open this one-time link to choose a new CurrencyFied password:',
    ignore: 'If you did not request a password reset, ignore this email.',
    error: 'Password reset email could not be sent.',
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
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || url.username || url.password || !isAuthMailbox(email)) {
      throw new Error(message.error);
    }
    const response = await fetchImpl(SEND_URL, {
      method: 'POST',
      // Reject 3xx through response.ok. Never forward the API key to a redirect.
      redirect: 'manual',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'CurrencyFied <' + config.from + '>',
        to: [email],
        subject: message.subject,
        text: message.intro + '\n\n' + url.href + '\n\n' + message.ignore,
      }),
    });
    // Do not read or log the provider response: it may include recipient data.
    void response.body?.cancel().catch(() => {});
    if (!response.ok) throw new Error(message.error);
  } catch {
    // Never propagate provider errors that might contain recipient data, a link, or credentials.
    throw new Error(message.error);
  } finally {
    clearTimeout(timeout);
  }
}

export function sendResetEmail(
  config: ResetEmailConfig,
  email: string,
  link: string | URL,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendAuthEmail('reset', config, email, link, fetchImpl);
}

export function sendVerificationEmail(
  config: ResetEmailConfig,
  email: string,
  link: string | URL,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendAuthEmail('verify', config, email, link, fetchImpl);
}
