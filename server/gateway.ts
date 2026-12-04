import crypto from 'node:crypto';
import { hashPassword, timingSafeStringEqual, verifyPassword } from './crypto.ts';
import type { RegistryOpName } from './registry.ts';
import { MASTER_CONSENT_TEXT, MASTER_CONSENT_VERSION, type UserOpName } from './userStore.ts';
import { searchServers, detectServer } from '../src/shared/mt5Servers.ts';

// Framework-neutral entry layer for a multi-user deployment. It owns everything that is not inside one user's
// private store: sign-up, sign-in, cookie sessions, routing a request to the right user store, and the sync
// worker API. Hosts (Node server, Cloudflare Worker) just provide `registry` and `user` call functions.

export interface GatewayRequest {
  method: string;
  path: string;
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
  /** Separate, more powerful token that only the backup job holds (export/restore of every user). Unset = backup API disabled. */
  backupToken?: string;
  turnstileSecret?: string;
  registrationOpen?: boolean;
  /** Sign-ups allowed per network address per hour (default 5). */
  registerLimitPerHour?: number;
  fetchImpl?: typeof fetch;
}

export const COOKIE_NAME = 'lfx_session';
const STORE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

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
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export function createGateway(host: GatewayHost, cfg: GatewayConfig) {
  if (!cfg.sessionSecret || cfg.sessionSecret.length < 32) {
    throw new Error('SESSION_SIGNING_SECRET must be at least 32 characters (use `openssl rand -base64 48`).');
  }
  const loginLimiter = new Limiter(5, 15 * 60_000, 15 * 60_000);
  const registerLimiter = new Limiter(cfg.registerLimitPerHour ?? 5, 60 * 60_000, 60 * 60_000);
  const workerLimiter = new Limiter(8, 10 * 60_000, 15 * 60_000);
  const recoverLimiter = new Limiter(5, 60 * 60_000, 60 * 60_000);
  const doFetch = cfg.fetchImpl ?? fetch;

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
    if (cfg.registrationOpen === false) return json(403, { error: 'Registration is closed on this server.' });
    const ipKey = `reg:${req.ip ?? 'unknown'}`;
    const wait = registerLimiter.blocked(ipKey);
    if (wait) return json(429, { error: 'Too many sign-ups from this network. Try again later.' }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
    const b = req.body ?? {};
    const email = normaliseEmail(b.email);
    const password = typeof b.password === 'string' ? b.password : '';
    const displayName = typeof b.displayName === 'string' ? b.displayName.trim().slice(0, 60) : '';
    if (!email) return json(400, { error: 'Enter a valid email address.' });
    if (password.length < 10 || password.length > 128) return json(400, { error: 'Use a password of 10 to 128 characters.' });
    if (!displayName) return json(400, { error: 'Enter the name to show in the app.' });
    if (!(await verifyTurnstile(b.turnstileToken, req.ip))) return json(400, { error: 'Human check failed. Reload and try again.' });
    registerLimiter.fail(ipKey);

    const claimLegacy = typeof b.vaultPassword === 'string' && b.vaultPassword.length > 0;
    if (claimLegacy && !(host.legacyStoreName && (await host.legacyAdoptable()))) {
      return json(400, { error: 'There is no earlier journal waiting to be claimed.' });
    }
    const userId = crypto.randomUUID();
    const storeName = claimLegacy ? host.legacyStoreName! : `u_${userId.replace(/-/g, '')}`;
    if (!(await host.registry('reserveEmail', email, userId, storeName))) {
      return json(409, { error: 'An account with this email already exists. Sign in instead.' });
    }
    try {
      let recoveryCode: string | undefined;
      if (claimLegacy) {
        const r = await host.user(storeName, 'adoptLegacy', { userId, email, displayName, password }, b.vaultPassword);
        if (!r) throw Object.assign(new Error('That is not the original journal password.'), { http: 401 });
        recoveryCode = r.recoveryCode;
      } else {
        recoveryCode = (await host.user(storeName, 'initUser', { userId, email, displayName, password })).recoveryCode;
      }
      const { token } = await host.user(storeName, 'startSession');
      return json(201, { user: { email, displayName }, recoveryCode, claimedExistingJournal: claimLegacy }, { 'Set-Cookie': makeCookie(storeName, token, req.secure) });
    } catch (err) {
      await host.registry('releaseEmail', email);
      const http = (err as { http?: number }).http;
      if (http) return json(http, { error: (err as Error).message });
      throw err;
    }
  }

  async function handleLogin(req: GatewayRequest): Promise<GatewayResponse> {
    const b = req.body ?? {};
    const email = normaliseEmail(b.email);
    const password = typeof b.password === 'string' ? b.password : '';
    const key = `login:${req.ip ?? 'unknown'}:${email ?? ''}`;
    const wait = loginLimiter.blocked(key);
    if (wait) return json(429, { error: `Too many incorrect attempts. Try again in ${Math.ceil(wait / 1000)} seconds.` }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
    const entry = email ? await host.registry('lookupEmail', email) : null;
    let ok = false;
    let displayName = '';
    if (entry) {
      const r = await host.user(entry.storeName, 'checkLogin', password);
      ok = r.ok;
      displayName = r.displayName ?? '';
    } else {
      dummyHash ??= hashPassword('ledgerfx-dummy');
      verifyPassword(password, dummyHash); // keep timing similar for unknown emails
    }
    if (!ok || !entry || !email) {
      loginLimiter.fail(key);
      return json(401, { error: 'Incorrect email or password.' });
    }
    loginLimiter.clear(key);
    const { token } = await host.user(entry.storeName, 'startSession');
    return json(200, { user: { email, displayName } }, { 'Set-Cookie': makeCookie(entry.storeName, token, req.secure) });
  }

  async function handleWorker(req: GatewayRequest, segs: string[]): Promise<GatewayResponse> {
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
      if (req.method === 'GET' && segs[3] === 'export' && segs.length === 5 && STORE_RE.test(segs[4])) {
        return json(200, await host.user(segs[4], 'exportAll'));
      }
      if (req.method === 'POST' && segs[3] === 'import' && segs.length === 5 && STORE_RE.test(segs[4])) {
        const b = req.body ?? {};
        const email = normaliseEmail(b.email);
        if (!email || typeof b.userId !== 'string' || !b.dump) return json(400, { error: 'email, userId and dump are required.' });
        if (!(await host.registry('restoreUser', email, b.userId, segs[4]))) return json(409, { error: 'That email or store already belongs to someone else.' });
        try {
          const due: Array<{ accountId: string; nextDueUtc: string }> = await host.user(segs[4], 'importAll', b.dump);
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
        if (req.method === 'GET' && action === 'status') {
          let user: unknown = null;
          if (cookie) {
            const p = await host.user(cookie.storeName, 'verifySession', cookie.token);
            if (p) user = { email: p.email, displayName: p.displayName };
          }
          return json(200, {
            multiUser: true, initialized: true, authenticated: Boolean(user), user,
            registrationOpen: cfg.registrationOpen !== false, turnstile: Boolean(cfg.turnstileSecret),
            legacyJournalAvailable: await host.legacyAdoptable(),
            masterConsent: { version: MASTER_CONSENT_VERSION, text: MASTER_CONSENT_TEXT },
          });
        }
        if (req.method === 'POST' && action === 'register') return handleRegister(req);
        if (req.method === 'POST' && action === 'login') return handleLogin(req);
        if (req.method === 'POST' && action === 'logout') {
          if (cookie) await host.user(cookie.storeName, 'endSession', cookie.token);
          return json(200, { ok: true }, { 'Set-Cookie': clearCookie(req.secure) });
        }
        if (req.method === 'POST' && action === 'recover') {
          const email = normaliseEmail(req.body?.email);
          const key = `recover:${req.ip ?? 'unknown'}`;
          if (recoverLimiter.blocked(key)) return json(429, { error: 'Too many attempts. Try again later.' });
          const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
          if (newPassword.length < 10 || newPassword.length > 128) return json(400, { error: 'Use a password of 10 to 128 characters.' });
          const entry = email ? await host.registry('lookupEmail', email) : null;
          const r = entry ? await host.user(entry.storeName, 'recover', String(req.body?.recoveryCode ?? ''), newPassword) : null;
          if (!r) { recoverLimiter.fail(key); return json(401, { error: 'Email or recovery code is not correct.' }); }
          return json(200, { recoveryCode: r.recoveryCode });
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
