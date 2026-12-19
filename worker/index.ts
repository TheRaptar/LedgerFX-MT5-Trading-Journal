import { DurableObject } from 'cloudflare:workers';
import { initializeDatabase, tenantDbStore } from '../server/db.ts';
import { registerRoutes, securityHeaders } from '../server/routes.ts';
import { authConfigFromEnv, createGateway, type GatewayHost, type GatewayRequest } from '../server/gateway.ts';
import { initRegistrySchema, registryOps, type RegistryOpName } from '../server/registry.ts';
import { setQueueNotifier, userOps, type UserOpName } from '../server/userStore.ts';
import { wakeWorker } from '../server/wake.ts';
import { createDoDb } from './doDb.ts';
import { MiniApp } from './miniApp.ts';
import type { SyncDb } from '../server/syncDb.ts';

interface Env {
  LEDGER: DurableObjectNamespace<LedgerDO>;
  REGISTRY: DurableObjectNamespace<RegistryDO>;
  ASSETS: Fetcher;
  [key: string]: unknown;
}

function exportEnv(env: Env): void {
  // Make secrets/vars visible to shared code that reads process.env.
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && process.env[key] === undefined) process.env[key] = value;
  }
}

/** Cross-user registry: email → store, sync queue, anonymous server stats. No trading data or credentials. */
export class RegistryDO extends DurableObject<Env> {
  private readonly db: SyncDb;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = createDoDb(ctx.storage);
    ctx.blockConcurrencyWhile(async () => initRegistrySchema(this.db));
  }
  async op(name: RegistryOpName, args: unknown[]): Promise<unknown> {
    return (registryOps[name] as (...a: any[]) => unknown)(this.db, ...args);
  }
}

/**
 * One user's private journal: routes + SQLite in a Durable Object named after the user's store.
 * Single-user mode uses one instance named "primary" exactly like before.
 */
export class LedgerDO extends DurableObject<Env> {
  private readonly app: MiniApp;
  private readonly db: SyncDb;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    exportEnv(env);
    this.db = createDoDb(ctx.storage);
    ctx.blockConcurrencyWhile(async () => {
      initializeDatabase(this.db);
    });
    setQueueNotifier(async (store, accountId, due) => {
      const stub = env.REGISTRY.get(env.REGISTRY.idFromName('registry'));
      await stub.op(due ? 'queueUpsert' : 'queueRemove', due ? [store, accountId, due] : [store, accountId]);
    });
    this.app = new MiniApp((req, res, next) => securityHeaders(req, res, next));
    registerRoutes(this.app);
  }

  async fetch(request: Request): Promise<Response> {
    // Scope the database to THIS Durable Object for the whole request (instances can share an isolate).
    return tenantDbStore.run(this.db, () => this.app.handle(request));
  }

  /** Same operations the Node host runs in-process, called by the gateway over RPC. */
  async op(storeName: string, name: UserOpName, args: unknown[]): Promise<unknown> {
    // After account deletion the live instance has no tables until it is evicted; make sure a restore finds them.
    if (name === 'importAll') initializeDatabase(this.db);
    return tenantDbStore.run(this.db, () => (userOps[name] as (...a: any[]) => unknown)(this.db, { storeName }, ...args));
  }

  /** Permanently removes this user's store (account deletion). */
  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

function makeHost(env: Env): GatewayHost {
  // Stubs are created per call: Workers forbid reusing I/O objects across requests.
  const registryStub = () => env.REGISTRY.get(env.REGISTRY.idFromName('registry'));
  const legacy = typeof env.LEDGERFX_LEGACY_STORE === 'string' && env.LEDGERFX_LEGACY_STORE ? env.LEDGERFX_LEGACY_STORE : null;
  let legacyGone = false;
  const host: GatewayHost = {
    registry: (op, ...args) => registryStub().op(op, args),
    user: (store, op, ...args) => env.LEDGER.get(env.LEDGER.idFromName(store)).op(store, op, args),
    legacyStoreName: legacy,
    async legacyAdoptable() {
      if (!legacy || legacyGone) return false;
      const profile = await host.user(legacy, 'profileInfo');
      if (profile) legacyGone = true;
      return !profile;
    },
    async dropStore(store) {
      await env.LEDGER.get(env.LEDGER.idFromName(store)).destroy();
    },
    wakeWorker,
  };
  return host;
}

type Gateway = ReturnType<typeof createGateway>;
let cached: { key: string; gateway: Gateway; host: GatewayHost } | null = null;

function getGateway(env: Env): { gateway: Gateway; host: GatewayHost } | { missing: string[] } {
  const secrets = {
    CREDENTIAL_ENCRYPTION_KEY: env.CREDENTIAL_ENCRYPTION_KEY,
    SESSION_SIGNING_SECRET: env.SESSION_SIGNING_SECRET,
  } as Record<string, unknown>;
  const missing = Object.entries(secrets)
    .filter(([, v]) => typeof v !== 'string' || (v as string).length < 32)
    .map(([k]) => k);
  if (missing.length) return { missing };
  const authConfig = authConfigFromEnv(env);
  const key = JSON.stringify([env.SESSION_SIGNING_SECRET, env.WORKER_TOKEN, env.BACKUP_TOKEN,
    env.TURNSTILE_SECRET, env.REGISTER_LIMIT_PER_HOUR, env.LEDGERFX_LEGACY_STORE, authConfig]);
  if (!cached || cached.key !== key) {
    const host = makeHost(env);
    cached = {
      key,
      host,
      gateway: createGateway(host, {
        sessionSecret: String(env.SESSION_SIGNING_SECRET),
        workerToken: typeof env.WORKER_TOKEN === 'string' && env.WORKER_TOKEN ? env.WORKER_TOKEN : undefined,
        backupToken: typeof env.BACKUP_TOKEN === 'string' && env.BACKUP_TOKEN ? env.BACKUP_TOKEN : undefined,
        turnstileSecret: typeof env.TURNSTILE_SECRET === 'string' && env.TURNSTILE_SECRET ? env.TURNSTILE_SECRET : undefined,
        ...authConfig,
        registerLimitPerHour: Number(env.REGISTER_LIMIT_PER_HOUR) || undefined,
      }),
    };
  }
  return cached;
}

const jsonRes = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });

export default {
  /** Free Cloudflare cron (hourly): if any account is due, ask GitHub to start the Windows sync run. No GitHub minutes are spent when nothing is due. */
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    if (env.LEDGERFX_MULTIUSER !== '1') return;
    exportEnv(env);
    const g = getGateway(env);
    if ('missing' in g) return;
    const status = (await g.host.registry('queueCount', new Date().toISOString())) as { total: number; due: number };
    if (status.due > 0) ctx.waitUntil(wakeWorker(true));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    exportEnv(env);

    // Single-user (original) mode keeps working until LEDGERFX_MULTIUSER=1.
    if (env.LEDGERFX_MULTIUSER !== '1') {
      return env.LEDGER.get(env.LEDGER.idFromName('primary')).fetch(request);
    }

    const g = getGateway(env);
    if ('missing' in g) {
      return jsonRes(503, {
        error: `Server is not configured: set the secret(s) ${g.missing.join(', ')} (32+ random characters each). See docs/DEPLOYMENT.md.`,
      });
    }

    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const segs = url.pathname.split('/').filter(Boolean);
    let body: unknown = {};
    if ((segs[1] === 'auth' || segs[1] === 'worker') && request.method !== 'GET') {
      const text = await request.text();
      if (url.pathname === '/api/auth/oauth/apple/callback') {
        if (headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return jsonRes(415, { error: 'Invalid callback content type.' });
        if (text.length > 12 * 1024) return jsonRes(413, { error: 'Request body too large.' });
        const form = new URLSearchParams(text);
        for (const key of ['state', 'code', 'error']) if (form.getAll(key).length > 1) return jsonRes(400, { error: 'Invalid callback parameters.' });
        body = Object.fromEntries(form);
      } else {
        const limit = segs[1] === 'auth' ? 16 * 1024 : 25 * 1024 * 1024;
        if (text.length > limit) return jsonRes(413, { error: 'Request body too large.' });
        try { body = text.trim() ? JSON.parse(text) : {}; } catch { return jsonRes(400, { error: 'Invalid JSON body.' }); }
      }
    }
    const gr: GatewayRequest = {
      method: request.method, path: url.pathname, headers, body, query: url.searchParams,
      defer: (work) => ctx.waitUntil(work),
      ip: headers['cf-connecting-ip'], secure: url.protocol === 'https:',
    };

    const handled = await g.gateway.handle(gr);
    if (handled) return jsonRes(handled.status, handled.body, handled.headers);

    const target = g.gateway.route(gr);
    if ('error' in target) return jsonRes(target.error.status, target.error.body);

    // Never trust client-supplied internal headers; the DO re-checks the session token against its own table.
    const fwd = new Headers(request.headers);
    fwd.delete('x-ledgerfx-session');
    fwd.delete('x-ledgerfx-store');
    fwd.set('x-ledgerfx-store', target.storeName);
    if (target.token && !target.path.startsWith('/api/ingest')) fwd.set('x-ledgerfx-session', target.token);
    const forwardUrl = new URL(request.url);
    forwardUrl.pathname = target.path;
    const stub = env.LEDGER.get(env.LEDGER.idFromName(target.storeName));
    void ctx;
    return stub.fetch(new Request(forwardUrl.toString(), { method: request.method, headers: fwd, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body }));
  },
};
