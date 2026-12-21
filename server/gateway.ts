import crypto from 'node:crypto';
import { hashPassword, timingSafeStringEqual, verifyPassword } from './crypto.ts';
import { oauthAuthorizationUrl, exchangeOAuthCode, type OAuthClient, type OAuthProvider } from './oauth.ts';
import { isAuthMailbox, resetEmailFromEnv, sendRecoveryVerification, sendResetEmail, sendVerificationEmail, type ResetEmailConfig } from './resetEmail.ts';
import type { RegistryOpName } from './registry.ts';
import { MASTER_CONSENT_TEXT, MASTER_CONSENT_VERSION, type UserOpName } from './userStore.ts';
import { searchServers, detectServer } from '../src/shared/mt5Servers.ts';

// Framework-neutral entry layer for a multi-user deployment. It owns everything that is not inside one user's
// private store: sign-up, sign-in, cookie sessions, routing a request to the right user store, and the sync
// worker API. Hosts (Node server, Cloudflare Worker) just provide `registry` and `user` call functions.

export interface GatewayRequest {
  method: string;
  path: string;
  query?: URLSearchParams;
  defer?: (work: Promise<unknown>) => void;
  headers: Record<string, string | undefined>;
  body: any;
  ip?: string;
  secure: boolean;
}
export interface GatewayResponse { status: number; body: unknown; headers?: Record<string, string> }

export interface GatewayHost {
  registry(op: RegistryOpName, ...args: any[]): Promise<any>;
  user(storeName: string, op: UserOpName, ...args: any[]): Promise<any>;
  /** Best effort: ask the sync worker to run now (e.g. GitHub workflow_dispatch). */
  wakeWorker?(): Promise<unknown>;
  /** Store that holds the original single-owner journal (also where old collector URLs without a store keep pointing). */
  legacyStoreName: string | null;
  /** True while that journal has not yet been claimed by a user account. */
  legacyAdoptable(): Promise<boolean>;
  /** Called when a user deletes their account so the host can drop the physical store. */
  dropStore?(storeName: string): Promise<void>;
}

export interface GatewayConfig {
  sessionSecret: string;
  workerToken?: string;
  liveHostToken?: string;
  liveMaxSessions?: number;
  /** Separate, more powerful token that only the backup job holds (export/restore of every user). Unset = backup API disabled. */
  backupToken?: string;
  turnstileSecret?: string;
  turnstileSiteKey?: string;
  registrationOpen?: boolean;
  termsUrl?: string;
  privacyUrl?: string;
  publicAppOrigin?: string;
  oauth?: Partial<Record<OAuthProvider, OAuthClient>>;
  resetEmail?: ResetEmailConfig;
  emailOnlyRecovery?: boolean;
  /** Sign-ups allowed per network address per hour (default 5). */
  registerLimitPerHour?: number;
  fetchImpl?: typeof fetch;
}

function httpsUrl(raw: unknown, originOnly = false): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (originOnly && u.pathname !== '/')) return undefined;
    return originOnly ? u.origin : u.href;
  } catch { return undefined; }
}

export function authConfigFromEnv(env: Record<string, unknown>) {
  const str = (key: string) => typeof env[key] === 'string' ? (env[key] as string).trim() || undefined : undefined;
  const oauth: Partial<Record<OAuthProvider, OAuthClient>> = {};
  for (const provider of ['google', 'apple'] as const) {
    const id = str(`${provider.toUpperCase()}_OAUTH_CLIENT_ID`);
    const secret = str(`${provider.toUpperCase()}_OAUTH_CLIENT_SECRET`);
    if (id && secret) oauth[provider] = { clientId: id, clientSecret: secret };
  }
  return {
    liveHostToken: env.LIVE_SYNC_ENABLED === 'true' ? str('LIVE_SYNC_HOST_TOKEN') : undefined,
    liveMaxSessions: Number(env.LIVE_SYNC_MAX_SESSIONS) || 1,
    registrationOpen: env.REGISTRATION_OPEN === 'true',
    termsUrl: str('AUTH_TERMS_URL'),
    privacyUrl: str('AUTH_PRIVACY_URL'),
    publicAppOrigin: str('PUBLIC_APP_ORIGIN'),
    turnstileSiteKey: str('TURNSTILE_SITE_KEY'),
    oauth,
    resetEmail: resetEmailFromEnv(env),
    emailOnlyRecovery: env.EMAIL_ONLY_RECOVERY_ENABLED === '1' ||
      (env.EMAIL_ONLY_RECOVERY_ENABLED === 'when-configured' &&
        Boolean(httpsUrl(str('PUBLIC_APP_ORIGIN'), true) && resetEmailFromEnv(env))),
  };
}

export const COOKIE_NAME = 'lfx_session';
const STORE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const FLOW_COOKIE = '__Host-lfx_oauth';
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const FLOW_TTL = 10 * 60_000;
const HOUR = 60 * 60_000;
const randomSecret = () => crypto.randomBytes(32).toString('base64url');
const digest = (value: string) => crypto.createHash('sha256').update(value).digest('base64url');
type ProviderFlow = { provider: OAuthProvider; intent: 'signin' | 'signup'; nonce: string; verifier: string; policyId: string };
type PendingSignup = { identity: string; email: string; policyId: string; provider: OAuthProvider; emailVerified: boolean };
type EmailPurpose = 'reset' | 'verify';


class Limiter {
  private hits = new Map<string, { n: number; until: number; windowStart: number }>();
  constructor(private max: number, private windowMs: number, private lockMs: number) {}
  blocked(key: string): number {
    const e = this.hits.get(key);
    return e && e.until > Date.now() ? e.until - Date.now() : 0;
  }
  fail(key: string): void {
    const now = Date.now();
    const e = this.hits.get(key) ?? { n: 0, until: 0, windowStart: now };
    if (now - e.windowStart > this.windowMs) { e.n = 0; e.windowStart = now; }
    e.n += 1;
    if (e.n >= this.max) e.until = now + this.lockMs;
    this.hits.set(key, e);
    if (this.hits.size > 5000) this.hits.clear();
  }
  clear(key: string): void { this.hits.delete(key); }
}

let dummyHash: string | null = null;
const json = (status: number, body: unknown, headers?: Record<string, string>): GatewayResponse => ({ status, body, headers });

export function normaliseEmail(raw: unknown): string | null {
  const e = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return isAuthMailbox(e) ? e : null;
}

export function createGateway(host: GatewayHost, cfg: GatewayConfig) {
  if (!cfg.sessionSecret || cfg.sessionSecret.length < 32) {
    throw new Error('SESSION_SIGNING_SECRET must be at least 32 characters (use `openssl rand -base64 48`).');
  }
  const loginLimiter = new Limiter(5, 15 * 60_000, 15 * 60_000);
  const workerLimiter = new Limiter(8, 10 * 60_000, 15 * 60_000);
  const recoverLimiter = new Limiter(5, 60 * 60_000, 60 * 60_000);
  const doFetch = cfg.fetchImpl ?? fetch;
  const termsUrl = httpsUrl(cfg.termsUrl);
  const privacyUrl = httpsUrl(cfg.privacyUrl);
  const policy = termsUrl && privacyUrl && termsUrl !== privacyUrl ? { termsUrl, privacyUrl } : undefined;
  const registrationOpen = cfg.registrationOpen === true && Boolean(policy) &&
    Boolean(cfg.turnstileSecret) === Boolean(cfg.turnstileSiteKey) &&
    (!cfg.emailOnlyRecovery || Boolean(httpsUrl(cfg.publicAppOrigin, true) && cfg.resetEmail));
  const policyId = policy ? digest(JSON.stringify(policy)) : '';
  const appOrigin = httpsUrl(cfg.publicAppOrigin, true);
  const providers = appOrigin ? cfg.oauth ?? {} : {};
  const emailConfig = appOrigin ? cfg.resetEmail : undefined;
  // Enable only after real sender delivery and a legacy-account readiness audit.
  // Losing mail credentials closes new signups rather than silently restoring codes.
  const emailOnlyRecovery = cfg.emailOnlyRecovery === true;
  const rate = (kind: string, value: string, max: number, ms = HOUR): Promise<boolean> =>
    host.registry('authQuota', kind + ':' + digest(value), max, ms);
  const validPassword = (pw: unknown): pw is string => typeof pw === 'string' && pw.length >= 10 && pw.length <= 128;
  const acceptedPolicy = (body: any) => policy && body?.policyAccepted === true &&
    body.termsUrl === policy.termsUrl && body.privacyUrl === policy.privacyUrl;
  const callbackUri = (provider: OAuthProvider) => `${appOrigin}/api/auth/oauth/${provider}/callback`;
  const flowCookie = (secret: string) =>
    `${FLOW_COOKIE}=${secret}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${FLOW_TTL / 1000}`;
  const cookieValue = (headers: GatewayRequest['headers'], name: string): string | undefined => {
    const values = (headers.cookie ?? '').split(';').map((item) => item.trim()).filter((item) => item.startsWith(name + '='));
    return values.length === 1 ? values[0].slice(name.length + 1) : undefined;
  };
  const providerFor = (raw: unknown): OAuthProvider | undefined => raw === 'google' || raw === 'apple' ? raw : undefined;
  const signed = (data: string): string => crypto.createHmac('sha256', cfg.sessionSecret).update(data).digest('base64url');
  const emailToken = (purpose: EmailPurpose, store: string): string => {
    const data = `${store}.${randomSecret()}`;
    return `${data}.${signed(`email|${purpose}|${data}`)}`;
  };
  function verifiedEmailToken(purpose: EmailPurpose, token: unknown): { store: string; hash: string } | null {
    if (typeof token !== 'string' || token.length > 168) return null;
    const parts = token.split('.');
    const [store, value, mac] = parts;
    if (parts.length !== 3 || !STORE_RE.test(store) || !SECRET_RE.test(value) ||
      !SECRET_RE.test(mac) || !timingSafeStringEqual(mac, signed(`email|${purpose}|${store}.${value}`))) return null;
    return { store, hash: digest(token) };
  }
  function redirectAuth(result = '', headers: Record<string, string> = {}): GatewayResponse {
    return json(303, {}, { Location: '/' + result, 'Referrer-Policy': 'no-referrer', ...headers });
  }
  function emailWork(req: GatewayRequest, purpose: EmailPurpose, email: string, store: string, recoveryVerification = false): Promise<boolean> {
    if (!emailConfig || !appOrigin || !req.secure) return Promise.resolve(false);
    const token = emailToken(purpose, store);
    const hash = digest(token);
    const url = new URL(appOrigin);
    url.hash = `${purpose === 'reset' ? 'reset' : 'verify-email'}=${token}`;
    return (async () => {
      if (!await host.user(store, 'issueAuthToken', purpose, hash, Date.now() + (purpose === 'reset' ? 20 * 60_000 : HOUR))) {
        // Older unverified journals require proof of an authenticated session as well as the mailbox.
        if (purpose === 'reset') return emailWork(req, 'verify', email, store, true);
        return false;
      }
      try {
        if (purpose === 'reset') await sendResetEmail(emailConfig, email, url, doFetch);
        else if (recoveryVerification) await sendRecoveryVerification(emailConfig, email, url, doFetch);
        else await sendVerificationEmail(emailConfig, email, url, doFetch);
        return true;
      } catch {
        await host.user(store, 'discardAuthToken', purpose, hash);
        // Do not put user identifiers, links, or provider error bodies in logs.
        console.error('CurrencyFied could not deliver an authentication email.');
        return false;
      }
    })().catch(() => {
      console.error('CurrencyFied could not process an authentication email.');
      return false;
    });
  }
  const enqueueEmail = (req: GatewayRequest, purpose: EmailPurpose, email: string, store: string) => {
    const work = emailWork(req, purpose, email, store).then(() => {});
    req.defer?.(work);
  };

  const sign = (storeName: string) =>
    crypto.createHmac('sha256', cfg.sessionSecret).update(`store|${storeName}`).digest('base64url').slice(0, 27);

  function makeCookie(storeName: string, token: string, secure: boolean, maxAgeSec = 30 * 24 * 3600): string {
    const value = `${storeName}.${token}.${sign(storeName)}`;
    return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
  }
  const clearCookie = (secure: boolean) => `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;

  function parseCookie(headers: Record<string, string | undefined>): { storeName: string; token: string } | null {
    const raw = headers['cookie'] ?? '';
    const m = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${COOKIE_NAME}=`));
    if (!m) return null;
    const parts = m.slice(COOKIE_NAME.length + 1).split('.');
    if (parts.length !== 3) return null;
    const [storeName, token, sig] = parts;
    if (!STORE_RE.test(storeName) || !token || !timingSafeStringEqual(sig, sign(storeName))) return null;
    return { storeName, token };
  }

  function bearer(headers: Record<string, string | undefined>): string | null {
    const h = headers['authorization'];
    return h && h.startsWith('Bearer ') ? h.slice(7).trim() || null : null;
  }

  async function verifyTurnstile(token: unknown, ip?: string): Promise<boolean> {
    if (!cfg.turnstileSecret) return true;
    if (typeof token !== 'string' || !token) return false;
    try {
      const form = new URLSearchParams({ secret: cfg.turnstileSecret, response: token });
      if (ip) form.set('remoteip', ip);
      const r = await doFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
      return ((await r.json()) as { success?: boolean }).success === true;
    } catch {
      return false;
    }
  }

  const workerAuthorised = (req: GatewayRequest, kind: 'sync' | 'backup' = 'sync'): boolean => {
    const t = bearer(req.headers);
    const expected = kind === 'backup' ? cfg.backupToken : cfg.workerToken;
    return Boolean(expected && t && timingSafeStringEqual(t, expected));
  };

  async function applyQueue(storeName: string, accountId: string, queue: any) {
    if (queue?.action === 'upsert') await host.registry('queueUpsert', storeName, accountId, queue.nextDueUtc);
    else await host.registry('queueRemove', storeName, accountId);
  }

  async function handleRegister(req: GatewayRequest): Promise<GatewayResponse> {
    if (!registrationOpen) return json(403, { error: 'Registration is closed until approved policies are published.' });
    const b = req.body ?? {};
    if (!acceptedPolicy(b)) return json(400, { error: 'Review and accept the current Terms of Service and Privacy Policy.' });
    const email = normaliseEmail(b.email);
    const password = typeof b.password === 'string' ? b.password : '';
    const displayName = typeof b.displayName === 'string' ? b.displayName.trim().slice(0, 60) : '';
    if (!email) return json(400, { error: 'Enter a valid email address.' });
    if (!validPassword(password)) return json(400, { error: 'Use a password of 10 to 128 characters.' });
    if (!displayName) return json(400, { error: 'Enter the name to show in the app.' });
    if (!(await verifyTurnstile(b.turnstileToken, req.ip))) return json(400, { error: 'Human check failed. Reload and try again.' });
    if (!await rate('register', req.ip ?? 'unknown', cfg.registerLimitPerHour ?? 5)) return json(429, { error: 'Too many sign-ups from this network. Try again later.' });

    const claimLegacy = typeof b.vaultPassword === 'string' && b.vaultPassword.length > 0;
    if (emailOnlyRecovery && claimLegacy) return json(400,{error:'Original journal migration is an operator-only process.'});
    if (emailOnlyRecovery && !req.secure) return json(403,{error:'Use the secure HTTPS signup page.'});
    if (claimLegacy && !(host.legacyStoreName && (await host.legacyAdoptable()))) {
      return json(400, { error: 'There is no earlier journal waiting to be claimed.' });
    }
    const userId = crypto.randomUUID();
    const storeName = claimLegacy ? host.legacyStoreName! : `u_${userId.replace(/-/g, '')}`;
    if (!(await host.registry('reserveEmail', email, userId, storeName))) {
      return json(409, { error: 'An account with this email already exists. Sign in instead.' });
    }
    let recoveryCode: string | undefined;
    try {
      if (claimLegacy) {
        const r = await host.user(storeName, 'adoptLegacy', { userId, email, displayName, password, policy }, b.vaultPassword);
        if (!r) throw Object.assign(new Error('That is not the original journal password.'), { http: 401 });
        recoveryCode = r.recoveryCode;
      } else {
        recoveryCode = (await host.user(storeName, 'initUser', { userId, email, displayName, password, policy, emailOnlyRecovery })).recoveryCode;
      }
    } catch (err) {
      await host.registry('releaseEmail', email);
      const http = (err as { http?: number }).http;
      if (http) return json(http, { error: (err as Error).message });
      if (!claimLegacy) await host.dropStore?.(storeName);
      throw err;
    }
    const { token } = await host.user(storeName, 'startSession');
    enqueueEmail(req, 'verify', email, storeName);
    return json(201, { user: { email, displayName }, recoveryCode, claimedExistingJournal: claimLegacy }, { 'Set-Cookie': makeCookie(storeName, token, req.secure) });
  }

  async function handleOAuthStart(req: GatewayRequest): Promise<GatewayResponse> {
    const provider = providerFor(req.body?.provider);
    const client = provider ? providers[provider] : undefined;
    const intent = req.body?.intent;
    if (!req.secure || !provider || !client) return json(503, { error: 'This sign-in provider is not configured on this site.' });
    if (intent !== 'signin' && intent !== 'signup') return json(400, { error: 'Choose whether to sign in or sign up.' });
    if (intent === 'signup') {
      if (!registrationOpen) return json(403, { error: 'Registration is closed until approved policies are published.' });
      if (!acceptedPolicy(req.body)) return json(400, { error: 'Review and accept the current Terms of Service and Privacy Policy.' });
      if (!await verifyTurnstile(req.body?.turnstileToken, req.ip)) return json(400, { error: 'Human check failed. Reload and try again.' });
      if (!await rate('register', req.ip ?? 'unknown', cfg.registerLimitPerHour ?? 5)) return json(429, { error: 'Too many sign-ups from this network. Try again later.' });
    } else if (!await rate('oauth-start', req.ip ?? 'unknown', 30, 15 * 60_000)) {
      return json(429, { error: 'Too many sign-in attempts. Try again later.' });
    }
    const state = randomSecret();
    const browser = randomSecret();
    const flow: ProviderFlow = { provider, intent, nonce: randomSecret(), verifier: randomSecret(), policyId: intent === 'signup' ? policyId : '' };
    await host.registry('putAuthChallenge', digest(`${browser}.${state}`), 'oauth', JSON.stringify(flow), FLOW_TTL);
    return json(200, { authorizationUrl: oauthAuthorizationUrl(provider, client, callbackUri(provider), { ...flow, state }) }, { 'Set-Cookie': flowCookie(browser) });
  }

  async function handleOAuthCallback(req: GatewayRequest, provider: OAuthProvider): Promise<GatewayResponse> {
    const client = providers[provider];
    if (!req.secure || !client) return redirectAuth('?authError=provider_unavailable');
    const browser = cookieValue(req.headers, FLOW_COOKIE);
    const form = provider === 'apple' ? req.body : Object.fromEntries(req.query ?? new URLSearchParams());
    if (provider === 'google' && ['code', 'state', 'error'].some((name) => (req.query?.getAll(name).length ?? 0) > 1)) return redirectAuth('?authError=provider_failed');
    const { code, state, error } = form ?? {};
    if (!browser || !SECRET_RE.test(browser) || typeof state !== 'string' || !SECRET_RE.test(state)) return redirectAuth('?authError=provider_failed');
    const raw = await host.registry('takeAuthChallenge', digest(`${browser}.${state}`), 'oauth');
    if (!raw || error || typeof code !== 'string' || !code || code.length > 4096) return redirectAuth('?authError=provider_failed');
    const flow = JSON.parse(raw) as ProviderFlow;
    if (flow.provider !== provider) return redirectAuth('?authError=provider_failed');
    let result: Awaited<ReturnType<typeof exchangeOAuthCode>>;
    try {
      result = await exchangeOAuthCode(provider, client, callbackUri(provider), { ...flow, code }, doFetch);
    } catch {
      return redirectAuth('?authError=provider_failed');
    }
    const identity = digest(JSON.stringify([provider, client.clientId, result.subject]));
    const store = await host.registry('lookupOAuth', identity);
    if (store) {
      if (await host.user(store, 'oauthIdentity') !== identity) return redirectAuth('?authError=provider_failed');
      const { token } = await host.user(store, 'startSession');
      return redirectAuth('', { 'Set-Cookie': makeCookie(store, token, req.secure) });
    }
    if (flow.intent !== 'signup') return redirectAuth('?authError=account_not_found');
    if (!registrationOpen || flow.policyId !== policyId) return redirectAuth('?authError=registration_closed');
    const email = normaliseEmail(result.email);
    if (!email) return redirectAuth('?authError=provider_failed');
    if (await host.registry('lookupEmail', email)) return redirectAuth('?authError=email_in_use');
    const complete = randomSecret();
    // Google only asserts current mailbox ownership for Gmail or a managed Workspace domain.
    const pending: PendingSignup = { identity, email, provider, policyId, emailVerified: result.emailAuthoritative === true };
    await host.registry('putAuthChallenge', digest(complete), 'oauth-complete', JSON.stringify(pending), FLOW_TTL);
    return redirectAuth('?authComplete=1', { 'Set-Cookie': flowCookie(complete) });
  }

  async function completeOAuthSignup(req: GatewayRequest): Promise<GatewayResponse> {
    if (!req.secure || !registrationOpen) return json(403, { error: 'Registration is closed until approved policies are published.' });
    const browser = cookieValue(req.headers, FLOW_COOKIE);
    const pendingRaw = browser && SECRET_RE.test(browser) ? await host.registry('takeAuthChallenge', digest(browser), 'oauth-complete') : null;
    const pending = pendingRaw ? JSON.parse(pendingRaw) as PendingSignup : null;
    if (!pending || !providers[pending.provider] || pending.policyId !== policyId) return json(400, { error: 'This sign-up has expired. Start again.' });
    const { identity, email, emailVerified } = pending;
    const userId = crypto.randomUUID();
    const store = `u_${userId.replace(/-/g, '')}`;
    if (!await host.registry('reserveOAuth', email, userId, store, identity)) return json(409, { error: 'That account already exists. Sign in instead.' });
    const displayName = email.split('@')[0].slice(0, 60);
    let recoveryCode: string | undefined;
    try {
      ({ recoveryCode } = await host.user(store, 'initUser', {
        userId, email, displayName, password: randomSecret(), policy, oauthIdentity: identity, emailVerified, emailOnlyRecovery,
      }));
    } catch (err) {
      await host.registry('removeUser', store);
      await host.dropStore?.(store);
      throw err;
    }
    const { token } = await host.user(store, 'startSession');
    if (!emailVerified) enqueueEmail(req, 'verify', email, store);
    return json(201, { user: { email, displayName, emailVerified }, recoveryCode, claimedExistingJournal: false },
      { 'Set-Cookie': makeCookie(store, token, req.secure) });
  }

  async function handleLogin(req: GatewayRequest): Promise<GatewayResponse> {
    const b = req.body ?? {};
    const email = normaliseEmail(b.email);
    const password = typeof b.password === 'string' ? b.password : '';
    const key = `login:${req.ip ?? 'unknown'}:${email ?? ''}`;
    const wait = loginLimiter.blocked(key);
    if (wait) return json(429, { error: `Too many incorrect attempts. Try again in ${Math.ceil(wait / 1000)} seconds.` }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
    const entry = email ? await host.registry('lookupEmail', email) : null;
    const validLength = password.length <= 128;
    const session = entry && validLength ? await host.user(entry.storeName, 'loginWithPassword', password) : null;
    if (!entry && validLength) {
      dummyHash ??= hashPassword('ledgerfx-dummy');
      verifyPassword(password, dummyHash); // keep timing similar for unknown emails
    }
    if (!session || !entry || !email) {
      loginLimiter.fail(key);
      return json(401, { error: 'Incorrect email or password.' });
    }
    loginLimiter.clear(key);
    return json(200, { user: { email, displayName: session.displayName } }, { 'Set-Cookie': makeCookie(entry.storeName, session.token, req.secure) });
  }

  // The Oracle admission token is distinct from the scheduled worker/backup token.
  // Each terminal receives a separate, short-lived capability for ONE user's ONE account.
  const liveHostToken = cfg.liveHostToken && SECRET_RE.test(cfg.liveHostToken) &&
    ![cfg.workerToken,cfg.backupToken,cfg.sessionSecret].includes(cfg.liveHostToken) ? cfg.liveHostToken : undefined;
  const liveCapacity = Math.max(1, Math.min(4, Math.floor(cfg.liveMaxSessions || 1)));
  const LIVE_LEASE_MS = 180_000;
  const ACCOUNT_RE = /^[a-zA-Z0-9_-]{1,100}$/;
  async function handleLiveWorker(req: GatewayRequest, segs: string[]): Promise<GatewayResponse> {
    if (!liveHostToken) return json(503,{error:'Live-sync pilot is not enabled.'});
    if (req.method !== 'POST') return json(404,{error:'Not found.'});
    const key = `worker:live:${req.ip ?? 'unknown'}`;
    if (workerLimiter.blocked(key)) return json(429,{error:'Too many failed live session attempts.'});
    const token = bearer(req.headers);
    const reject = () => { workerLimiter.fail(key); return json(401,{error:'Invalid or expired live session token.'}); };
    if (!token || !SECRET_RE.test(token)) return reject();
    const action = segs[3];
    const now = Date.now();
    if (action === 'claim' && segs.length === 4) {
      if (!timingSafeStringEqual(token,liveHostToken)) return reject();
      workerLimiter.clear(key);
      const sessionToken = randomSecret(), hash = digest(sessionToken), expires = now + LIVE_LEASE_MS;
      const entry = await host.registry('liveClaim',hash,liveCapacity,now,expires);
      if (!entry) return json(200,{job:null});
      let job;
      try {
        job = await host.user(entry.storeName,'liveGrant',entry.accountId,entry.generation,hash,expires);
      } catch {
        // Expiry safely releases capacity if a tenant or registry is temporarily unavailable.
        return json(503,{error:'Live session admission unavailable.'});
      }
      if (!job) {
        await host.registry('liveRelease',entry.storeName,entry.accountId,hash,now,entry.generation);
        return json(200,{job:null});
      }
      return json(200,{job:{...job,sessionToken,leaseSeconds:LIVE_LEASE_MS/1000}});
    }
    const store = segs[4], account = segs[5];
    if (!store || !account || !STORE_RE.test(store) || !ACCOUNT_RE.test(account)) return json(404,{error:'Not found.'});
    const hash = digest(token);
    const generation = await host.registry('liveCheck',store,account,hash,now);
    // Release is also allowed for a revoked capability, but only with the host token in addition.
    if (action === 'release' && segs.length === 6) {
      const hostToken = req.headers['x-currencyfied-live-host'];
      if (!hostToken || !timingSafeStringEqual(hostToken,liveHostToken)) return json(401,{error:'Invalid host token.'});
      if (await host.registry('lookupStore',store)) await host.user(store,'liveRelease',account,hash);
      await host.registry('liveRelease',store,account,hash,now);
      return json(200,{ok:true});
    }
    if (!generation) return reject();
    workerLimiter.clear(key);
    if (action === 'renew' && segs.length === 6) {
      const hostToken = req.headers['x-currencyfied-live-host'];
      if (!hostToken || !timingSafeStringEqual(hostToken,liveHostToken)) return json(401,{error:'Invalid host token.'});
      const expires = now + LIVE_LEASE_MS;
      if (!await host.user(store,'liveRenew',account,generation,hash,now,expires,req.body?.healthy===true) ||
          !await host.registry('liveRenew',store,account,hash,generation,now,expires)) {
        return json(409,{error:'Live session revoked.'});
      }
      return json(200,{ok:true,leaseSeconds:LIVE_LEASE_MS/1000});
    }
    if (action === 'ingest' && (segs.length === 6 || segs.length === 7 && segs[6] === 'candles')) {
      const outcome = await host.user(store,'liveIngest',account,generation,hash,segs.length===7,req.body);
      return outcome.ok ? json(200,outcome.result) : json(outcome.status,{error:outcome.error});
    }
    return json(404,{error:'Not found.'});
  }

  async function handleWorker(req: GatewayRequest, segs: string[]): Promise<GatewayResponse> {
    if (segs[2] === 'live') return handleLiveWorker(req,segs);
    const kind = segs[2] === 'backup' ? 'backup' : 'sync';
    if (kind === 'backup' ? !cfg.backupToken : !cfg.workerToken) {
      return json(503, { error: kind === 'backup' ? 'The backup API is not enabled on this server (set BACKUP_TOKEN).' : 'Sync worker API is not enabled on this server.' });
    }
    const key = `worker:${kind}:${req.ip ?? 'unknown'}`;
    const wait = workerLimiter.blocked(key);
    if (wait) return json(429, { error: 'Too many failed worker attempts.' });
    if (!workerAuthorised(req, kind)) {
      workerLimiter.fail(key);
      return json(401, { error: 'Invalid worker token.' });
    }
    workerLimiter.clear(key);
    const now = new Date().toISOString();

    if (req.method === 'POST' && segs[2] === 'claim' && segs.length === 3) {
      const max = Number(req.body?.max) || 10;
      const entries: Array<{ storeName: string; accountId: string }> = await host.registry('queueClaim', now, max, 25);
      const jobs: unknown[] = [];
      for (const e of entries) {
        try {
          const job = await host.user(e.storeName, 'releaseCredentials', e.accountId, now);
          if (job) jobs.push(job);
          else await host.registry('queueRemove', e.storeName, e.accountId);
        } catch {
          // One broken account never blocks the others; it is simply skipped and retried after its lease expires.
        }
      }
      return json(200, { jobs, serverTime: now, leaseMinutes: 25 });
    }

    if (req.method === 'POST' && segs[2] === 'ingest' && segs.length === 5) {
      const [storeName, accountId] = [segs[3], segs[4]];
      if (!STORE_RE.test(storeName)) return json(400, { error: 'Bad store name.' });
      const outcome = await host.user(storeName, 'ingest', accountId, req.body);
      return outcome.ok ? json(200, outcome.result) : json(outcome.status, { error: outcome.error });
    }

    if (req.method === 'POST' && segs[2] === 'ingest' && segs.length === 6 && segs[5] === 'candles') {
      const [storeName, accountId] = [segs[3], segs[4]];
      if (!STORE_RE.test(storeName)) return json(400, { error: 'Bad store name.' });
      const outcome = await host.user(storeName, 'ingestCandles', accountId, req.body);
      return outcome.ok ? json(200, outcome.result) : json(outcome.status, { error: outcome.error });
    }

    if (req.method === 'POST' && segs[2] === 'report' && segs.length === 3) {
      const b = req.body ?? {};
      if (!STORE_RE.test(String(b.storeName ?? '')) || typeof b.accountId !== 'string') return json(400, { error: 'storeName and accountId are required.' });
      const r = await host.user(b.storeName, 'recordSyncResult', {
        accountId: b.accountId, ok: b.ok === true, errorCode: b.errorCode, mt5Code: typeof b.mt5Code === 'number' ? b.mt5Code : undefined,
        terminalLog: typeof b.terminalLog === 'string' ? b.terminalLog.slice(0, 4000) : undefined, detail: b.detail,
      });
      await applyQueue(b.storeName, b.accountId, r.queue);
      if (r.serverSuccess) await host.registry('noteServerSuccess', r.serverSuccess.server, r.serverSuccess.investor);
      return json(200, { ok: true });
    }

    // ---- operator backup / restore (used by the scheduled backup job; the dump contains encrypted credentials) ----
    if (segs[2] === 'backup') {
      if (req.method === 'GET' && segs[3] === 'users' && segs.length === 4) return json(200, { users: await host.registry('listUsers') });
      if (req.method === 'GET' && segs[3] === 'email-recovery-readiness' && segs.length === 4) {
        const offset = Number(req.query?.get('offset') ?? '0');
        if (!Number.isSafeInteger(offset) || offset < 0) return json(400,{error:'Invalid offset.'});
        const users: Array<{ storeName: string }> = await host.registry('listUsers');
        const page = users.slice(offset,offset+20);
        let unverifiedLegacy = 0, awaitingVerification = 0, unreadable = 0, verifiedWithCodes = 0;
        for (const entry of page) {
          try {
            const p = await host.user(entry.storeName,'profileInfo');
            if (!p) unreadable++;
            else if (!p.emailVerified && p.hasRecoveryCode) unverifiedLegacy++;
            else if (!p.emailVerified) awaitingVerification++;
            else if (p.hasRecoveryCode) verifiedWithCodes++;
          } catch { unreadable++; }
        }
        const nextOffset = offset+page.length < users.length ? offset+page.length : null;
        return json(200,{total:users.length,checked:page.length,unverifiedLegacy,awaitingVerification,verifiedWithCodes,unreadable,nextOffset});
      }

      if (req.method === 'GET' && segs[3] === 'export' && segs.length === 5 && STORE_RE.test(segs[4])) {
        return json(200, await host.user(segs[4], 'exportAll'));
      }
      if (req.method === 'POST' && segs[3] === 'import' && segs.length === 5 && STORE_RE.test(segs[4])) {
        const b = req.body ?? {};
        const email = normaliseEmail(b.email);
        if (!email || typeof b.userId !== 'string' || !b.dump) return json(400, { error: 'email, userId and dump are required.' });
        if (!(await host.registry('restoreUser', email, b.userId, segs[4]))) return json(409, { error: 'That email or store already belongs to someone else.' });
        try {
          const identity = b.dump?.tables?.user_auth_meta?.[0]?.oauth_identity ?? null;
          if (identity !== null && (typeof identity !== 'string' || !SECRET_RE.test(identity))) {
            return json(400, { error: 'Invalid provider account in backup.' });
          }
          const existing = identity ? await host.registry('lookupOAuth', identity) : null;
          if (existing && existing !== segs[4]) return json(409, { error: 'That provider identity belongs to a different store.' });
          const due: Array<{ accountId: string; nextDueUtc: string }> = await host.user(segs[4], 'importAll', b.dump);
          if (!await host.registry('restoreOAuth', segs[4], await host.user(segs[4], 'oauthIdentity'))) {
            return json(409, { error: 'That provider identity belongs to a different store.' });
          }
          for (const d of due) await host.registry('queueUpsert', segs[4], d.accountId, d.nextDueUtc);
          return json(200, { ok: true, accountsQueued: due.length });
        } catch (err) {
          return json(400, { error: err instanceof Error ? err.message : 'Restore failed.' });
        }
      }
      return json(404, { error: 'Not found.' });
    }

    if (req.method === 'GET' && segs[2] === 'status' && segs.length === 3) {
      return json(200, await host.registry('queueCount', now));
    }
    return json(404, { error: 'Not found.' });
  }

  return {
    parseCookie,
    sign,

    /** Handles gateway-owned routes. Returns null when the request belongs to a user's data API. */
    async handle(req: GatewayRequest): Promise<GatewayResponse | null> {
      const segs = req.path.split('/').filter(Boolean);
      if (segs[0] !== 'api') return null;
      const cookie = parseCookie(req.headers);

      if (segs[1] === 'worker') return handleWorker(req, segs);

      if (segs[1] === 'auth') {
        const action = segs[2];
        // Apple's callback is the only cross-origin POST: it is bound to a one-use form state and browser cookie.
        if (action === 'oauth' && segs.length === 5 && segs[4] === 'callback') {
          const p = providerFor(segs[3]);
          if ((p === 'google' && req.method === 'GET') || (p === 'apple' && req.method === 'POST')) return handleOAuthCallback(req, p);
          return json(404, { error: 'Not found.' });
        }
        if (req.method === 'POST' && (req.headers['x-ledgerfx-csrf'] !== '1' ||
            (req.headers.origin && appOrigin && req.headers.origin !== appOrigin))) {
          return json(403, { error: 'Request must come from the app.' });
        }
        if (req.method === 'POST' && action === 'live-sync' && segs.length === 3) {
          const profile = cookie && await host.user(cookie.storeName,'verifySession',cookie.token);
          if (!cookie || !profile) return json(401,{error:'Please sign in again.'});
          if (profile.emailVerificationRequired) return json(403,{error:'Verify your email first.'});
          const b = req.body ?? {};
          if (typeof b.accountId !== 'string' || !ACCOUNT_RE.test(b.accountId) || typeof b.enabled !== 'boolean') return json(400,{error:'Account ID and enabled are required.'});
          if (b.enabled && !liveHostToken) return json(503,{error:'Automatic sync is unavailable. Use Sync now.'});
          const result = await host.user(cookie.storeName,'setLiveSync',b.accountId,b.enabled);
          if (!result) return json(400,{error:'Live sync requires a stored Investor password.'});
          await host.registry('liveRequest',cookie.storeName,b.accountId,result.generation);
          return json(200,{ok:true});
        }
        if (req.method === 'GET' && action === 'status' && segs.length === 3) {
          let user: unknown = null;
          if (cookie) {
            const p = await host.user(cookie.storeName, 'verifySession', cookie.token);
            if (p && emailOnlyRecovery && p.emailVerified && p.hasRecoveryCode) await host.user(cookie.storeName, 'retireRecoveryCode');
            if (p) user = { email: p.email, displayName: p.displayName, emailVerified: emailConfig && req.secure ? p.emailVerified : undefined, emailVerificationRequired: p.emailVerificationRequired === true };
          }
          return json(200, {
            multiUser: true, initialized: true, authenticated: Boolean(user), user,
            registrationOpen, turnstile: Boolean(cfg.turnstileSecret), turnstileSiteKey: cfg.turnstileSiteKey,
            auth: {
              termsUrl, privacyUrl, emailRecovery: Boolean(emailConfig && req.secure), emailOnlyRecovery,
              providers: {
                google: providers.google && req.secure ? true : undefined,
                apple: providers.apple && req.secure ? true : undefined,
              },
            },
            legacyJournalAvailable: false,
            masterConsent: { version: MASTER_CONSENT_VERSION, text: MASTER_CONSENT_TEXT },
          });
        }
        if (req.method === 'POST' && action === 'oauth' && segs.length === 4) {
          if (segs[3] === 'start') return handleOAuthStart(req);
          if (segs[3] === 'complete') return completeOAuthSignup(req);
        }
        if (segs.length !== 3) return json(404, { error: 'Not found.' });
        if (req.method === 'POST' && action === 'forgot-password') {
          if (!emailConfig || !req.secure) return json(503, { error: emailOnlyRecovery
            ? 'Email recovery is temporarily unavailable. Contact CurrencyFied support.'
            : 'Email recovery is not configured. Existing accounts can use a saved recovery code.' });
          const email = normaliseEmail(req.body?.email);
          if (!email) return json(400, { error: 'Enter a valid email address.' });
          const work = (async () => {
            if (!await rate('forgot-ip', req.ip ?? 'unknown', 12) || !await rate('forgot-email', email, 3)) {
              console.info('CurrencyFied recovery limited');
              return;
            }
            const entry = await host.registry('lookupEmail', email);
            if (entry) await emailWork(req, 'reset', email, entry.storeName);
            else console.info('CurrencyFied recovery unavailable');
          })().catch(() => console.error('CurrencyFied could not process a password reset request.'));
          req.defer?.(work);
          return json(200, { ok: true });
        }
        if (req.method === 'POST' && action === 'reset-password') {
          if (!emailConfig || !req.secure) return json(503, { error: emailOnlyRecovery
            ? 'Email recovery is temporarily unavailable. Contact CurrencyFied support.'
            : 'Email recovery is not configured. Existing accounts can use a saved recovery code.' });
          const next = req.body?.newPassword;
          if (!validPassword(next)) return json(400, { error: 'Use a password of 10 to 128 characters.' });
          const t = verifiedEmailToken('reset', req.body?.token);
          const reset = t && await host.registry('lookupStore', t.store) && await host.user(t.store, 'resetWithEmail', t.hash, next);
          if (!reset) return json(400, { error: 'This reset link is invalid or has expired. Request a new one.' });
          return json(200, { ok: true },
            cookie?.storeName === t?.store ? { 'Set-Cookie': clearCookie(req.secure) } : undefined);
        }
        if (req.method === 'POST' && action === 'request-email-verification') {
          if (!emailConfig || !req.secure) return json(503, { error: 'Email verification is not configured.' });
          const p = cookie ? await host.user(cookie.storeName, 'verifySession', cookie.token) : null;
          if (!p || !cookie) return json(401, { error: 'Sign in again to verify your email.' });
          if (!p.emailVerified) {
            if (!await rate('verify-email', cookie.storeName, 5)) return json(429, { error: 'Too many verification requests. Try again later.' });
            if (!await emailWork(req, 'verify', p.email, cookie.storeName))
              return json(502, { error: 'We could not send your verification email. Please try again later.' });
          }
          return json(200, { ok: true });
        }
        if (req.method === 'POST' && action === 'verify-email') {
          if (!emailConfig || !req.secure) return json(503, { error: 'Email verification is not configured.' });
          const t = verifiedEmailToken('verify', req.body?.token);
          if (!t) return json(400, { error: 'This verification link is invalid or has expired.' });
          if (!cookie || t.store !== cookie.storeName || !await host.user(cookie.storeName, 'verifySession', cookie.token)) {
            return json(401, { error: 'Sign in to the account that requested this link, then try again.' });
          }
          if (!await host.user(t.store, 'verifyEmail', t.hash, cookie.token, emailOnlyRecovery)) return json(400, { error: 'This verification link is invalid or has expired.' });
          return json(200, { ok: true });
        }
        if (req.method === 'POST' && action === 'register') return handleRegister(req);
        if (req.method === 'POST' && action === 'login') return handleLogin(req);
        if (req.method === 'POST' && action === 'logout') {
          if (cookie) await host.user(cookie.storeName, 'endSession', cookie.token);
          return json(200, { ok: true }, { 'Set-Cookie': clearCookie(req.secure) });
        }
        if (req.method === 'POST' && action === 'recover') {
          if (emailOnlyRecovery) return json(410,{error:'Recovery codes have been retired. Request an email reset link.'});
          const email = normaliseEmail(req.body?.email);
          const key = `recover:${req.ip ?? 'unknown'}`;
          if (recoverLimiter.blocked(key)) return json(429, { error: 'Too many attempts. Try again later.' });
          const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
          if (newPassword.length < 10 || newPassword.length > 128) return json(400, { error: 'Use a password of 10 to 128 characters.' });
          const entry = email ? await host.registry('lookupEmail', email) : null;
          const recoveryCode = req.body?.recoveryCode;
          const r = entry && typeof recoveryCode === 'string' && recoveryCode.length <= 40
            ? await host.user(entry.storeName, 'recover', recoveryCode, newPassword) : null;
          if (!r) { recoverLimiter.fail(key); return json(401, { error: 'Email or recovery code is not correct.' }); }
          return json(200, { recoveryCode: r.recoveryCode },
            cookie?.storeName === entry?.storeName && cookie ? { 'Set-Cookie': clearCookie(req.secure) } : undefined);
        }
        if (req.method === 'POST' && (action === 'change-password' || action === 'delete-account')) {
          if (!cookie || !(await host.user(cookie.storeName, 'verifySession', cookie.token))) return json(401, { error: 'Please sign in again.' });
          const b = req.body ?? {};
          if (action === 'change-password') {
            const next = typeof b.newPassword === 'string' ? b.newPassword : '';
            if (next.length < 10 || next.length > 128) return json(400, { error: 'Use a password of 10 to 128 characters.' });
            const ok = await host.user(cookie.storeName, 'changePassword', String(b.currentPassword ?? ''), next);
            return ok ? json(200, { ok: true }, { 'Set-Cookie': clearCookie(req.secure) }) : json(403, { error: 'Current password is not correct.' });
          }
          const ok = await host.user(cookie.storeName, 'wipeUser', String(b.password ?? ''));
          if (!ok) return json(403, { error: 'Password is not correct.' });
          await host.registry('removeUser', cookie.storeName);
          await host.dropStore?.(cookie.storeName);
          return json(200, { ok: true }, { 'Set-Cookie': clearCookie(req.secure) });
        }
        return json(404, { error: 'Not found.' });
      }

      return null;
    },

    /**
     * Decides which user store a data-API request belongs to and what path it should be forwarded as.
     * `null` means the request is not authenticated for any store.
     */
    route(req: GatewayRequest): { storeName: string; path: string; token: string | null } | { error: GatewayResponse } {
      const segs = req.path.split('/').filter(Boolean);
      // Collector push: /api/ingest/:storeName/:accountId (new) or /api/ingest/:accountId (legacy store only)
      if (segs[1] === 'ingest') {
        if (segs.length === 4 && STORE_RE.test(segs[2])) return { storeName: segs[2], path: `/api/ingest/${segs[3]}`, token: bearer(req.headers) };
        if (segs.length === 3 && host.legacyStoreName) return { storeName: host.legacyStoreName, path: req.path, token: bearer(req.headers) };
        return { error: json(404, { error: 'Unknown collector endpoint.' }) };
      }
      const cookie = parseCookie(req.headers);
      if (cookie) {
        // Cookie-authenticated writes need the custom header so a cross-site form cannot act as the user.
        if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-ledgerfx-csrf'] !== '1') {
          return { error: json(403, { error: 'Missing CSRF header.' }) };
        }
        return { storeName: cookie.storeName, path: req.path, token: cookie.token };
      }
      return { error: json(401, { error: 'Authentication required. Please sign in.' }) };
    },
  };
}


